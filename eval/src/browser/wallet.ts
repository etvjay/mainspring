/**
 * The browser wallet E1 needs. The console signs through wagmi's injected connector, which means
 * `window.ethereum` must answer EIP-1193. This module injects a provider into the page and forwards
 * every request over a Playwright binding to this Node process, where the demo keys already are.
 *
 * The private keys never enter the page: the page only ever holds the active address. Transactions
 * are signed with viem here and broadcast straight to the Arc RPC, so nothing about the signature
 * or the broadcast is simulated.
 */
import type { BrowserContext, Page } from "playwright";
import { createPublicClient, http, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

export interface Actor {
  address: Address;
  key: Hex;
}

export type Persona = "payer" | "payee" | "verifier";

export interface WalletBridge {
  /** The address the page sees. */
  address: Address;
  /** Every JSON-RPC method the console asked the wallet for, in order, de-duplicated. */
  methods: string[];
  /** Hashes the browser broadcast during this session, with the calldata selector. */
  sent: Array<{ hash: Hex; to: Address; selector: string }>;
  switchTo(persona: Persona): Promise<Address>;
  install(context: BrowserContext, page: Page): Promise<void>;
  /** Detach the binding and restore the page state. */
  dispose(): Promise<void>;
}

const PROXIED = new Set([
  "eth_blockNumber",
  "eth_call",
  "eth_chainId",
  "eth_estimateGas",
  "eth_feeHistory",
  "eth_gasPrice",
  "eth_getBalance",
  "eth_getBlockByNumber",
  "eth_getCode",
  "eth_getLogs",
  "eth_getTransactionByHash",
  "eth_getTransactionCount",
  "eth_getTransactionReceipt",
  "eth_maxPriorityFeePerGas",
  "net_version",
  "web3_clientVersion",
]);

const INIT_SCRIPT = (chainIdHex: string) => {
  type Listener = (...args: unknown[]) => void;
  const listeners = new Map<string, Set<Listener>>();
  let active: string | null = null;

  const emit = (event: string, ...args: unknown[]) => {
    for (const listener of listeners.get(event) ?? []) {
      try {
        listener(...args);
      } catch {
        /* a dapp listener that throws must not break the provider */
      }
    }
  };

  const provider = {
    isMetaMask: true,
    isEvalHarness: true,
    chainId: chainIdHex,
    selectedAddress: null as string | null,
    async request(payload: { method: string; params?: unknown[] }) {
      const reply = await (window as unknown as { __evalWalletRequest: (body: unknown) => Promise<unknown> }).
        __evalWalletRequest({ method: payload.method, params: payload.params ?? [] });
      const body = reply as { result?: unknown; error?: { code: number; message: string } };
      if (body.error) {
        const error = new Error(body.error.message) as Error & { code?: number };
        error.code = body.error.code;
        throw error;
      }
      return body.result;
    },
    on(event: string, listener: Listener) {
      const set = listeners.get(event) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(event, set);
    },
    removeListener(event: string, listener: Listener) {
      listeners.get(event)?.delete(listener);
    },
    once(event: string, listener: Listener) {
      const onceListener: Listener = (...args) => {
        provider.removeListener(event, onceListener);
        listener(...args);
      };
      provider.on(event, onceListener);
    },
    enable() {
      return provider.request({ method: "eth_requestAccounts" });
    },
    /** Called from the harness after a persona switch. */
    __evalSetAccount(next: string) {
      active = next;
      provider.selectedAddress = next;
      emit("accountsChanged", [next]);
    },
    __evalEmit(event: string, ...args: unknown[]) {
      emit(event, ...args);
    },
  };

  (window as unknown as { ethereum?: unknown }).ethereum = provider;
};

export function createWallet(rpc: string, chainId: number, actors: Record<Persona, Actor>): WalletBridge {
  const accounts: Record<Persona, PrivateKeyAccount> = {
    payer: privateKeyToAccount(actors.payer.key),
    payee: privateKeyToAccount(actors.payee.key),
    verifier: privateKeyToAccount(actors.verifier.key),
  };
  const client: PublicClient = createPublicClient({
    chain: {
      id: chainId,
      name: "Arc",
      nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
      rpcUrls: { default: { http: [rpc] } },
    },
    transport: http(rpc, { timeout: 30_000 }),
  });

  let active: Persona = "payer";
  let page: Page | null = null;
  const methods: string[] = [];
  const sent: WalletBridge["sent"] = [];
  /**
   * The next nonce to hand out per address. A real wallet serialises its own sends; this bridge used
   * to ask the node for `pending` on every call, and the console books an `approve` and a `register`
   * back to back, so the second read could still report the first tx's nonce and the node rejected
   * the register with "Nonce provided for the transaction is lower than the current nonce of the
   * account" — a wallet bug that read as a product failure.
   */
  const nextNonce = new Map<string, number>();

  const rpcCall = async (method: string, params: unknown[]): Promise<unknown> => {
    const response = await fetch(rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await response.json()) as { result?: unknown; error?: { code: number; message: string } };
    if (body.error) {
      const error = new Error(body.error.message) as Error & { code?: number };
      error.code = body.error.code;
      throw error;
    }
    return body.result;
  };

  const sendTransaction = async (tx: Record<string, unknown>): Promise<Hex> => {
    const account = accounts[active];
    const from = String(tx.from ?? account.address).toLowerCase();
    if (from !== account.address.toLowerCase()) {
      throw Object.assign(new Error(`the browser wallet holds ${account.address}, not ${from}`), { code: 4100 });
    }
    const nonceKey = account.address.toLowerCase();
    const rpcNonce = Number(await rpcCall("eth_getTransactionCount", [account.address, "pending"]));
    const nonce = tx.nonce !== undefined ? Number(tx.nonce) : Math.max(rpcNonce, nextNonce.get(nonceKey) ?? 0);
    const gas = tx.gas ? BigInt(tx.gas as string) : ((await client.estimateGas({ account, to: tx.to as Address, data: tx.data as Hex, value: tx.value ? BigInt(tx.value as string) : 0n })) * 125n) / 100n;
    const gasPrice = String(await rpcCall("eth_gasPrice", []));
    const fee = tx.maxFeePerGas ? BigInt(tx.maxFeePerGas as string) : (BigInt(gasPrice) * 150n) / 100n;
    const priority = tx.maxPriorityFeePerGas ? BigInt(tx.maxPriorityFeePerGas as string) : 1_000_000_000n;
    const signed = await account.signTransaction({
      chainId,
      nonce,
      to: tx.to as Address,
      data: (tx.data ?? "0x") as Hex,
      value: tx.value ? BigInt(tx.value as string) : 0n,
      gas,
      maxFeePerGas: fee,
      maxPriorityFeePerGas: priority,
    });
    const hash = (await rpcCall("eth_sendRawTransaction", [signed])) as Hex;
    nextNonce.set(nonceKey, nonce + 1);
    const data = String(tx.data ?? "0x");
    sent.push({ hash, to: tx.to as Address, selector: data.slice(0, 10) });
    return hash;
  };

  const signTypedData = async (address: string, typed: unknown): Promise<Hex> => {
    const account = accounts[active];
    if (String(address).toLowerCase() !== account.address.toLowerCase()) {
      throw Object.assign(new Error(`the browser wallet holds ${account.address}, not ${address}`), { code: 4100 });
    }
    const payload = (typeof typed === "string" ? JSON.parse(typed) : typed) as {
      domain: Record<string, unknown>;
      types: Record<string, Array<{ name: string; type: string }>>;
      primaryType: string;
      message: Record<string, unknown>;
    };
    const typedData = {
      domain: {
        name: String(payload.domain.name),
        version: String(payload.domain.version),
        chainId: Number(payload.domain.chainId),
        verifyingContract: payload.domain.verifyingContract as Address,
      },
      types: payload.types,
      primaryType: payload.primaryType,
      message: payload.message,
    } as Parameters<PrivateKeyAccount["signTypedData"]>[0];
    return account.signTypedData(typedData);
  };

  const handle = async (method: string, params: unknown[]): Promise<unknown> => {
    if (!methods.includes(method)) methods.push(method);
    switch (method) {
      case "eth_requestAccounts":
      case "eth_accounts":
        return [accounts[active].address];
      case "eth_chainId":
        return `0x${chainId.toString(16)}`;
      case "net_version":
        return String(chainId);
      case "wallet_switchEthereumChain": {
        const wanted = String((params[0] as { chainId?: string })?.chainId ?? "");
        if (Number(wanted) !== chainId) {
          throw Object.assign(new Error("Unrecognized chain ID. Try adding the chain first."), { code: 4902 });
        }
        page?.evaluate((hex) => (window as unknown as { ethereum: { chainId: string } }).ethereum.chainId = hex, wanted).catch(() => undefined);
        return null;
      }
      case "wallet_addEthereumChain":
      case "wallet_watchAsset":
        return null;
      case "wallet_getCapabilities":
        return {};
      case "eth_sendTransaction":
        return sendTransaction((params[0] ?? {}) as Record<string, unknown>);
      case "eth_signTypedData_v4":
        return signTypedData(String(params[0]), params[1]);
      case "eth_signTypedData":
      case "eth_sign":
      case "personal_sign": {
        const raw = String(params[0]).startsWith("0x") && String(params[0]).length >= 42 ? params[1] : params[0];
        return accounts[active].signMessage({ message: { raw: raw as Hex } });
      }
      case "eth_getTransactionByHash":
        return client.getTransaction({ hash: params[0] as Hex }).catch(() => null);
      case "eth_feeHistory":
        return rpcCall("eth_feeHistory", params);
      default:
        if (PROXIED.has(method)) return rpcCall(method, params);
        throw Object.assign(new Error(`the eval wallet does not implement ${method}`), { code: 4200 });
    }
  };

  return {
    get address() {
      return accounts[active].address;
    },
    methods,
    sent,
    async switchTo(persona: Persona) {
      active = persona;
      const address = accounts[persona].address;
      if (page) {
        await page.evaluate((next) => {
          const ethereum = (window as unknown as { ethereum?: { __evalSetAccount?: (value: string) => void } }).ethereum;
          ethereum?.__evalSetAccount?.(next);
        }, address);
        await page.waitForTimeout(250);
      }
      return address;
    },
    async install(context: BrowserContext, nextPage: Page) {
      page = nextPage;
      await context.exposeBinding("__evalWalletRequest", async (_source, body: { method: string; params: unknown[] }) => {
        try {
          return { result: await handle(body.method, body.params ?? []) };
        } catch (error) {
          const typed = error as Error & { code?: number; shortMessage?: string };
          return { error: { code: typed.code ?? -32603, message: typed.shortMessage ?? typed.message } };
        }
      });
      // tsx (esbuild, keepNames) injects `__name(...)` calls into functions we hand to
      // Playwright, which then run in a page realm that never defined the helper. One inert
      // global makes both our init script and any later page.evaluate callback work.
      await context.addInitScript({ content: "globalThis.__name = globalThis.__name || function (f) { return f; };" });
      await context.addInitScript({ content: `(${INIT_SCRIPT.toString()})(${JSON.stringify(`0x${chainId.toString(16)}`)});` });
    },
    async dispose() {
      page = null;
    },
  };
}
