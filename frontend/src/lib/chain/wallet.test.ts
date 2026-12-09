import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The regression this file guards: the injected-wallet branch used to build its writer from
 * `getConnectorClient`, whose return value is a viem *base* client. A base client reads but has no
 * `sendTransaction`, so every wallet transaction died before the wallet saw an `eth_sendTransaction`
 * and `VITE_DEMO_*` build-time keys hid it. These tests fail if the wallet path regresses to a base
 * client, and they pin the two failures the person has to be able to read.
 */

const baseClient = {
  chain: { id: 5042002 },
  account: { address: "0x0ac6611F00000000000000000000000000000f3d99" },
  request: vi.fn(),
  getChainId: vi.fn(),
  // Deliberately absent, exactly like a viem base client: no sendTransaction, no signTypedData.
};

const walletSend = vi.fn();

vi.mock("@wagmi/core", () => ({
  getWalletClient: vi.fn(),
  getConnectorClient: vi.fn(async () => baseClient),
  getChainId: vi.fn(() => 5042002),
  switchChain: vi.fn(async () => ({ id: 5042002 })),
}));

vi.mock("viem", async (importOriginal) => {
  const actual = await importOriginal<typeof import("viem")>();
  return {
    ...actual,
    createPublicClient: vi.fn(() => ({
      estimateGas: vi.fn(async () => 21_000n),
      waitForTransactionReceipt: vi.fn(async () => ({ status: "success" })),
      readContract: vi.fn(),
    })),
  };
});

const wagmi = await import("@wagmi/core");
const { approveUsdc } = await import("./registry");
const { WALLET_REJECTED, WALLET_WRONG_NETWORK, injectedWalletClient } = await import("./wallet");
const { wagmiConfig } = await import("./arc");

const ACCOUNT = "0x0ac6611F00000000000000000000000000000f3d99" as const;

describe("the injected wallet client", () => {
  beforeEach(() => {
    walletSend.mockReset();
    walletSend.mockResolvedValue("0x" + "ab".repeat(32));
    vi.mocked(wagmi.getChainId).mockReturnValue(5042002);
    vi.mocked(wagmi.getWalletClient).mockResolvedValue({
      account: { address: ACCOUNT },
      chain: { id: 5042002 },
      sendTransaction: walletSend,
    } as never);
    vi.mocked(wagmi.switchChain).mockReset();
  });

  it("is a wallet client even though the connector only offers a base client", async () => {
    const client = await injectedWalletClient(wagmiConfig, ACCOUNT);
    expect(typeof client.sendTransaction).toBe("function");
    expect(wagmi.getWalletClient).toHaveBeenCalled();
  });

  it("broadcasts through wallet actions, not the connector's base client", async () => {
    const sent = await approveUsdc(1_000_000n, ACCOUNT);
    expect(walletSend).toHaveBeenCalledTimes(1);
    expect(sent.simulated).toBe(false);
    expect(sent.signer.source).toBe("wallet");
    // The base client has no sendTransaction at all; if the branch used its own .request(),
    // this call would never have reached a wallet action.
    expect(baseClient.request).not.toHaveBeenCalled();
    const call = walletSend.mock.calls[0]![0] as { account: string; chain: { id: number }; to: string };
    expect(call.account).toBe(ACCOUNT);
    expect(call.chain.id).toBe(5042002);
  });

  it("asks the wallet to switch when it is on another network", async () => {
    vi.mocked(wagmi.getChainId).mockReturnValue(1);
    await injectedWalletClient(wagmiConfig, ACCOUNT);
    expect(wagmi.switchChain).toHaveBeenCalledWith(expect.anything(), { chainId: 5042002 });
  });

  it("explains a rejected prompt instead of leaking the provider error", async () => {
    walletSend.mockRejectedValue(Object.assign(new Error("User rejected the request."), { code: 4001 }));
    await expect(approveUsdc(1_000_000n, ACCOUNT)).rejects.toThrow(WALLET_REJECTED);
  });

  it("explains a wallet that will not move to Arc", async () => {
    vi.mocked(wagmi.getChainId).mockReturnValue(1);
    vi.mocked(wagmi.switchChain).mockRejectedValue(
      Object.assign(new Error("Unrecognized chain ID. Try adding the chain first."), { code: 4902 }),
    );
    await expect(injectedWalletClient(wagmiConfig, ACCOUNT)).rejects.toThrow(WALLET_WRONG_NETWORK);
  });

  it("refuses a client that cannot send, rather than failing later on undefined", async () => {
    vi.mocked(wagmi.getWalletClient).mockResolvedValue(baseClient as never);
    await expect(injectedWalletClient(wagmiConfig, ACCOUNT)).rejects.toThrow(/cannot send transactions/);
  });
});
