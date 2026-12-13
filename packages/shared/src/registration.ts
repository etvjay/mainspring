/**
 * The two calls a payer's wallet sends to register an agreement.
 *
 * The service builds them so the browser never encodes ABI by hand: the page only forwards `data` to
 * `eth_sendTransaction`. The selectors are pinned in a test against `cast sig`, so a change in the ABI
 * cannot silently make the page send nothing.
 */
import { type Abi, encodeFunctionData } from "viem";
import { REACTIVE_EVENT_REGISTRY_ABI } from "./abis/ReactiveEventRegistry.ts";

export const APPROVE_SELECTOR = "0x095ea7b3";
export const REGISTER_AGREEMENT_SELECTOR = "0xa149c2c5";

const ERC20_APPROVE_ABI = [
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
] as const;

export interface RegistrationPolicy {
  policyHash: `0x${string}`;
  policyVersion: number;
  termEpochs: number;
  agreementEnd: bigint;
  flags: number;
  amounts: bigint[];
}

export interface RegistrationCalls {
  approve: { to: `0x${string}`; data: `0x${string}` };
  register: { to: `0x${string}`; data: `0x${string}` };
}

export function registrationCalls(args: {
  registry: `0x${string}`;
  usdc: `0x${string}`;
  agreementId: `0x${string}`;
  payee: `0x${string}`;
  verifier: `0x${string}`;
  policy: RegistrationPolicy;
  total: bigint;
}): RegistrationCalls {
  return {
    approve: {
      to: args.usdc,
      data: encodeFunctionData({
        abi: ERC20_APPROVE_ABI as unknown as Abi,
        functionName: "approve",
        args: [args.registry, args.total],
      }),
    },
    register: {
      to: args.registry,
      data: encodeFunctionData({
        abi: REACTIVE_EVENT_REGISTRY_ABI as unknown as Abi,
        functionName: "registerAgreement",
        args: [args.agreementId, args.payee, args.verifier, args.policy],
      }),
    },
  };
}
