/**
 * A real EIP-1193 wallet, injected before the page's first script.
 *
 * The page gets an ordinary provider: `window.ethereum` plus an EIP-6963 announcement, which is
 * exactly what a browser extension installs. Every request crosses a Playwright binding into this
 * Node process, where the keys are, and is answered there: reads are proxied to the chain's RPC,
 * `eth_sendTransaction` signs with viem and broadcasts the raw transaction, and the two signature
 * methods sign with the same key. Nothing about a signature, a broadcast or a receipt is simulated.
 *
 * The private keys never enter the page: it only ever holds the address it is speaking as.
 */
import type { BrowserContext, Page } from "playwright";
import { type Address, type Hex, createPublicClient, http, parseGwei } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

export interface ChainSpec {
  chainId: number;
  name: string;
  rpc: string;
  explorer: string;
  /** Arc names its native token USDC; 18 decimals on the EVM side whatever the ERC-20 is. */
  currency: { name: string; symbol: string; decimals: number };
}

export interface WalletCall {
  at: string;
  method: string;
  summary: string;
  ok: boolean;
  ms: number;
  result?: string;
  error?: string;
}

export interface WalletBridge {
  /** The address the page sees right now. */
  readonly address: Address;
  /** The chain the wallet is answering on right now. */
  readonly chainId: number;
  /** Every provider request the page made, in order. */
  readonly calls: WalletCall[];
  /** Transactions this wallet signed and broadcast. */
  readonly sent: Array<{ hash: Hex; chainId: number; to: Address | null; selector: string; status: string }>;
  /** Speak as another account, emitting `accountsChanged` the way a wallet does. */
  become(address: Address): Promise<void>;
  /** Switch chains without the page asking, emitting `chainChanged`. */
  setChain(chainId: number): Promise<void>;
  install(context: BrowserContext, page: Page): Promise<void>;
  attach(page: Page): Promise<void>;
}

const PROXIED_READS = new Set([
  "eth_blockNumber",
  "eth_call",
  "eth_estimateGas",
  "eth_feeHistory",
  "eth_gasPrice",
  "eth_getCode",
  "eth_getLogs",
  "eth_getTransactionByHash",
  "eth_getTransactionCount",
  "eth_getTransactionReceipt",
  "eth_maxPriorityFeePerGas",
]);

/** The provider the page sees. Serialised into `addInitScript`, so it must be self-contained. */
const PAGE_PROVIDER = (options: {
  chains: Array<{ chainIdHex: string; name: string; rpc: string; explorer: string; currency: { name: string; symbol: string; decimals: number } }>;
  startChain: string;
  startAccount: string;
  name: string;
}) => {
  type Listener = (...args: unknown[]) => void;
  const listeners = new Map<string, Set<Listener>>();
  const emit = (event: string, ...args: unknown[]) => {
    for (const listener of listeners.get(event) ?? []) {
      try {
        listener(...args);
      } catch {
        /* a page listener that throws must not break the wallet */
      }
    }
  };
  const state = { chainId: options.startChain, address: options.startAccount };

  const call = async (method: string, params: unknown) => {
    const reply = (await (
      window as unknown as { __walletRpc: (body: unknown) => Promise<unknown> }
    ).__walletRpc({ method, params })) as { result?: unknown; error?: { code: number; message: string } };
    if (reply.error) {
      throw Object.assign(new Error(reply.error.message), { code: reply.error.code });
    }
    return reply.result;
  };

  const provider = {
    isMetaMask: true,
    isMainspringTestWallet: true,
    get chainId() {
      return state.chainId;
    },
    get selectedAddress() {
      return state.address;
    },
    async request(payload: { method: string; params?: unknown }) {
      const result = await call(payload.method, payload.params ?? []);
      // The wallet owns chain and account state; keep the page's synchronous view in step with it.
      if (payload.method === "wallet_switchEthereumChain") state.chainId = String((payload.params as [{ chainId: string }])[0].chainId);
      return result;
    },
    on(event: string, listener: Listener) {
      const set = listeners.get(event) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(event, set);
      return provider;
    },
    removeListener(event: string, listener: Listener) {
      listeners.get(event)?.delete(listener);
      return provider;
    },
    /** Injected hooks the harness calls from outside the page. */
    __mainspring: {
      setAccount(next: string) {
        state.address = next;
        emit("accountsChanged", [next]);
      },
      setChain(next: string) {
        state.chainId = next;
        emit("chainChanged", next);
      },
      disconnect() {
        state.address = "";
        emit("accountsChanged", []);
      },
    },
  };

  const target = window as unknown as {
    ethereum?: unknown;
    __mainspringProvider?: unknown;
    dispatchEvent: (event: Event) => boolean;
  };
  target.ethereum = provider;
  target.__mainspringProvider = provider;

  const announce = () => {
    const detail = {
      info: {
        uuid: `mainspring-e2e-${options.name}`,
        name: options.name,
        icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=",
        rdns: "xyz.mainspring.e2e",
      },
      provider,
    };
    window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
  };
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
};

export function createWallet(options: {
  chains: ChainSpec[];
  startChain: number;
  accounts: Map<Address, { key: Hex; role: string }>;
  startAccount: Address;
  walletName?: string;
}): WalletBridge {
  const signers = new Map<string, { account: PrivateKeyAccount; key: Hex; role: string }>();
  for (const [address, entry] of options.accounts) {
    signers.set(address.toLowerCase(), { account: privateKeyToAccount(entry.key), key: entry.key, role: entry.role });
  }
  const chains = new Map(options.chains.map((chain) => [chain.chainId, chain]));
  const clients = new Map(
    options.chains.map((chain) => [
      chain.chainId,
      createPublicClient({
        chain: {
          id: chain.chainId,
          name: chain.name,
          nativeCurrency: chain.currency,
          rpcUrls: { default: { http: [chain.rpc] } },
        },
        transport: http(chain.rpc, { timeout: 30_000 }),
      }),
    ]),
  );

  let activeAddress = options.startAccount;
  let activeChain = options.startChain;
  let page: Page | null = null;
  const calls: WalletCall[] = [];
  const sent: WalletBridge["sent"] = [];

  const rpc = async (chainId: number, method: string, params: unknown[]): Promise<unknown> => {
    const chain = chains.get(chainId);
    if (!chain) throw Object.assign(new Error(`chain ${chainId} is not configured in this wallet`), { code: 4901 });
    const response = await fetch(chain.rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await response.json()) as { result?: unknown; error?: { code: number; message: string } };
    if (body.error) throw Object.assign(new Error(body.error.message), { code: body.error.code });
    return body.result;
  };

  const signer = () => {
    const entry = signers.get(activeAddress.toLowerCase());
    if (!entry) throw Object.assign(new Error(`the wallet holds no key for ${activeAddress}`), { code: 4100 });
    return entry;
  };

  const sendTransaction = async (tx: Record<string, unknown>): Promise<Hex> => {
    const entry = signer();
    const from = String(tx.from ?? entry.account.address).toLowerCase();
    if (from !== entry.account.address.toLowerCase()) {
      throw Object.assign(new Error(`the wallet is speaking as ${entry.account.address}, not ${from}`), { code: 4100 });
    }
    const client = clients.get(activeChain);
    if (!client) throw Object.assign(new Error(`chain ${activeChain} is not configured`), { code: 4901 });
    const value = tx.value ? BigInt(tx.value as string) : 0n;
    const data = (tx.data ?? "0x") as Hex;
    const to = tx.to ? (tx.to as Address) : null;
    // A dapp that does not estimate gas gets the wallet's own estimate, padded the way a wallet pads.
    const gas = tx.gas
      ? BigInt(tx.gas as string)
      : await client
          .estimateGas({ account: entry.account.address, to: to ?? undefined, data, value })
          .then((estimate) => (estimate * 130n) / 100n + 20_000n);
    const price = BigInt(String(await rpc(activeChain, "eth_gasPrice", [])));
    const maxFeePerGas = tx.maxFeePerGas ? BigInt(tx.maxFeePerGas as string) : (price * 150n) / 100n;
    const maxPriorityFeePerGas = tx.maxPriorityFeePerGas
      ? BigInt(tx.maxPriorityFeePerGas as string)
      : parseGwei("1");
    const nonce = tx.nonce
      ? Number(tx.nonce)
      : Number(await rpc(activeChain, "eth_getTransactionCount", [entry.account.address, "pending"]));
    const chain = chains.get(activeChain);
    const signed = await entry.account.signTransaction({
      chainId: activeChain,
      nonce,
      to,
      data,
      value,
      gas,
      maxFeePerGas,
      maxPriorityFeePerGas,
    });
    const hash = (await rpc(activeChain, "eth_sendRawTransaction", [signed])) as Hex;
    const record = { hash, chainId: activeChain, to, selector: data.slice(0, 10), status: "broadcast" };
    sent.push(record);
    return hash;
  };

  const summary = (method: string, params: unknown): string => {
    if (method === "eth_sendTransaction" && Array.isArray(params)) {
      const tx = params[0] as Record<string, string>;
      return `to ${tx?.to ?? "?"} data ${String(tx?.data ?? "0x").slice(0, 10)} value ${tx?.value ?? "0"}`;
    }
    if (method === "wallet_switchEthereumChain" && Array.isArray(params)) {
      return `to ${(params[0] as { chainId?: string })?.chainId ?? "?"}`;
    }
    if (Array.isArray(params) && params.length > 0) return JSON.stringify(params).slice(0, 120);
    return "";
  };

  const handle = async (method: string, params: unknown[]): Promise<unknown> => {
    switch (method) {
      case "eth_requestAccounts":
      case "eth_accounts":
        return [activeAddress];
      case "eth_chainId":
        return `0x${activeChain.toString(16)}`;
      case "net_version":
        return String(activeChain);
      case "wallet_switchEthereumChain": {
        const wanted = Number((params[0] as { chainId?: string })?.chainId ?? "");
        if (!chains.has(wanted)) {
          throw Object.assign(new Error("Unrecognized chain ID. Try adding the chain first."), { code: 4902 });
        }
        activeChain = wanted;
        return null;
      }
      case "wallet_addEthereumChain": {
        const requested = (params[0] ?? {}) as { chainId?: string };
        const wanted = Number(requested.chainId ?? "");
        if (!chains.has(wanted)) {
          throw Object.assign(new Error("this wallet only knows the chains it was configured with"), { code: 4901 });
        }
        return null;
      }
      case "eth_sendTransaction":
        return sendTransaction((params[0] ?? {}) as Record<string, unknown>);
      case "personal_sign": {
        const [first, second] = params as [string, string];
        // EIP-1474 allows either order; an address is 20 bytes and a message usually is not.
        const message = first.toLowerCase() === activeAddress.toLowerCase() ? second : first;
        return signer().account.signMessage({ message: { raw: message as Hex } });
      }
      case "eth_sign":
        return signer().account.signMessage({ message: { raw: params[1] as Hex } });
      case "eth_signTypedData_v4":
      case "eth_signTypedData": {
        const payload = (typeof params[1] === "string" ? JSON.parse(params[1]) : params[1]) as {
          domain: Record<string, unknown>;
          types: Record<string, Array<{ name: string; type: string }>>;
          primaryType: string;
          message: Record<string, unknown>;
        };
        const { EIP712Domain: _omit, ...types } = payload.types;
        return signer().account.signTypedData({
          domain: payload.domain,
          types,
          primaryType: payload.primaryType,
          message: payload.message,
        } as Parameters<PrivateKeyAccount["signTypedData"]>[0]);
      }
      default:
        if (PROXIED_READS.has(method)) return rpc(activeChain, method, params);
        if (method === "eth_getBalance") {
          const [who, tag] = params as [string, string];
          return rpc(activeChain, "eth_getBalance", [who, tag ?? "latest"]);
        }
        throw Object.assign(new Error(`this wallet does not implement ${method}`), { code: 4200 });
    }
  };

  return {
    get address() {
      return activeAddress;
    },
    get chainId() {
      return activeChain;
    },
    calls,
    sent,
    async become(address: Address) {
      if (!signers.has(address.toLowerCase())) throw new Error(`no key for ${address}`);
      activeAddress = address;
      if (page) {
        await page.evaluate((next) => {
          const injected = (window as unknown as { __mainspringProvider?: { __mainspring: { setAccount: (value: string) => void } } })
            .__mainspringProvider;
          injected?.__mainspring.setAccount(next);
        }, address);
        await page.waitForTimeout(150);
      }
    },
    async setChain(chainId: number) {
      if (!chains.has(chainId)) throw new Error(`chain ${chainId} is not configured in this wallet`);
      activeChain = chainId;
      if (page) {
        await page.evaluate((next) => {
          const injected = (window as unknown as { __mainspringProvider?: { __mainspring: { setChain: (value: string) => void } } })
            .__mainspringProvider;
          injected?.__mainspring.setChain(next);
        }, `0x${chainId.toString(16)}`);
        await page.waitForTimeout(150);
      }
    },
    async install(context: BrowserContext, nextPage: Page) {
      page = nextPage;
      await context.exposeBinding("__walletRpc", async (_source, body: { method: string; params: unknown[] }) => {
        const startedAt = Date.now();
        const call: WalletCall = {
          at: new Date().toISOString(),
          method: body.method,
          summary: summary(body.method, body.params ?? []),
          ok: true,
          ms: 0,
        };
        try {
          const result = await handle(body.method, (body.params ?? []) as unknown[]);
          call.ms = Date.now() - startedAt;
          call.result = Array.isArray(result) ? result.join(",") : String(result).slice(0, 80);
          calls.push(call);
          return { result };
        } catch (error) {
          const typed = error as Error & { code?: number; shortMessage?: string };
          call.ok = false;
          call.ms = Date.now() - startedAt;
          call.error = `${typed.code ?? -32603}: ${typed.shortMessage ?? typed.message}`;
          calls.push(call);
          return { error: { code: typed.code ?? -32603, message: typed.shortMessage ?? typed.message } };
        }
      });
      await context.addInitScript({
        content: `(${PAGE_PROVIDER.toString()})(${JSON.stringify({
          chains: options.chains.map((chain) => ({
            chainIdHex: `0x${chain.chainId.toString(16)}`,
            name: chain.name,
            rpc: chain.rpc,
            explorer: chain.explorer,
            currency: chain.currency,
          })),
          startChain: `0x${options.startChain.toString(16)}`,
          startAccount: options.startAccount,
          name: options.walletName ?? "Mainspring test wallet",
        })});`,
      });
    },
    async attach(nextPage: Page) {
      page = nextPage;
    },
  };
}
