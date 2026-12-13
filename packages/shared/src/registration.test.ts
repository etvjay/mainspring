import { decodeFunctionData } from "viem";
import { describe, expect, it } from "vitest";
import { REACTIVE_EVENT_REGISTRY_ABI } from "./abis/ReactiveEventRegistry.ts";
import { APPROVE_SELECTOR, REGISTER_AGREEMENT_SELECTOR, registrationCalls } from "./registration.ts";

const REGISTRY = "0x1ec189ca82232dd60c6f4bb44d7d331db1a5b7b7" as const;
const USDC = "0x3600000000000000000000000000000000000000" as const;
const AGREEMENT = `0x${"a".repeat(64)}` as const;
const PAYEE = "0x0163A6CaBf8a1Cff60c1bEfBD2b23A193399b6D5" as const;
const VERIFIER = "0xD1A521f4FD67d3Fc5b1D10a8bcf405E19C9e15bD" as const;

const calls = registrationCalls({
  registry: REGISTRY,
  usdc: USDC,
  agreementId: AGREEMENT,
  payee: PAYEE,
  verifier: VERIFIER,
  policy: {
    policyHash: `0x${"b".repeat(64)}`,
    policyVersion: 1,
    termEpochs: 2,
    agreementEnd: 1_800_000_000n,
    flags: 1,
    amounts: [20_000n],
  },
  total: 20_000n,
});

describe("the payer's registration calls", () => {
  it("targets the registry and the six-decimal USDC predeploy", () => {
    expect(calls.approve.to).toBe(USDC);
    expect(calls.register.to).toBe(REGISTRY);
  });

  it("uses the selectors the contract and cast produce", () => {
    expect(calls.approve.data.slice(0, 10)).toBe(APPROVE_SELECTOR);
    expect(calls.register.data.slice(0, 10)).toBe(REGISTER_AGREEMENT_SELECTOR);
  });

  it("approves exactly the escrow total to the registry", () => {
    const decoded = decodeFunctionData({
      abi: [
        {
          name: "approve",
          type: "function",
          stateMutability: "nonpayable",
          inputs: [
            { name: "spender", type: "address" },
            { name: "amount", type: "uint256" },
          ],
          outputs: [{ name: "", type: "bool" }],
        },
      ],
      data: calls.approve.data,
    });
    expect(String(decoded.args[0]).toLowerCase()).toBe(REGISTRY.toLowerCase());
    expect(decoded.args[1]).toBe(20_000n);
  });

  it("carries the policy the contract expects, including the dynamic amounts array", () => {
    const decoded = decodeFunctionData({
      abi: REACTIVE_EVENT_REGISTRY_ABI,
      data: calls.register.data,
    });
    expect(decoded.functionName).toBe("registerAgreement");
    const [agreementId, payee, verifier, policy] = decoded.args as [
      string,
      string,
      string,
      { policyVersion: number; termEpochs: number; agreementEnd: bigint; flags: number; amounts: bigint[] },
    ];
    expect(agreementId).toBe(AGREEMENT);
    expect(payee).toBe(PAYEE);
    expect(verifier).toBe(VERIFIER);
    expect(policy.policyVersion).toBe(1);
    expect(policy.termEpochs).toBe(2);
    expect(policy.agreementEnd).toBe(1_800_000_000n);
    expect(policy.flags).toBe(1);
    expect(policy.amounts).toEqual([20_000n]);
  });
});
