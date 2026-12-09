/**
 * ReactiveEventRegistry surface. Provisional until `forge build` regenerates it:
 * contracts/scripts/export-abi.mjs writes the canonical JSON into this folder and
 * this module re-exports it. Nothing outside packages/shared imports an ABI.
 *
 * EIP-712 domain: { name: "ReactiveEventRegistry", version: "1", chainId: 5042002 }.
 * The registry treats every agreement as a list of stages. The schema field is
 * still `milestoneId` (the first application is milestone agreements), so ABI
 * names keep that word; the console calls it a stage.
 */
export const reactiveEventRegistryAbi = [
  {
    type: "function",
    name: "createAgreement",
    stateMutability: "nonpayable",
    inputs: [
      { name: "agreementId", type: "bytes32" },
      { name: "contractor", type: "address" },
      { name: "verifier", type: "address" },
      { name: "totalAmount", type: "uint256" },
      { name: "evidencePolicyId", type: "bytes32" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "signAgreement",
    stateMutability: "nonpayable",
    inputs: [{ name: "agreementId", type: "bytes32" }],
    outputs: [],
  },
  {
    type: "function",
    name: "fundAgreement",
    stateMutability: "payable",
    inputs: [{ name: "agreementId", type: "bytes32" }],
    outputs: [],
  },
  {
    type: "function",
    name: "submitMilestone",
    stateMutability: "nonpayable",
    inputs: [
      { name: "agreementId", type: "bytes32" },
      { name: "milestoneId", type: "bytes32" },
      { name: "evidenceCommitment", type: "bytes32" },
      { name: "evidenceExpiryEpoch", type: "uint64" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "verifyMilestone",
    stateMutability: "nonpayable",
    inputs: [
      { name: "agreementId", type: "bytes32" },
      { name: "milestoneId", type: "bytes32" },
      { name: "attestationSignature", type: "bytes" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "rejectMilestone",
    stateMutability: "nonpayable",
    inputs: [
      { name: "agreementId", type: "bytes32" },
      { name: "milestoneId", type: "bytes32" },
      { name: "reason", type: "string" },
      { name: "attestationSignature", type: "bytes" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "agreementState",
    stateMutability: "view",
    inputs: [{ name: "agreementId", type: "bytes32" }],
    outputs: [{ name: "", type: "uint8" }],
  },
  {
    type: "function",
    name: "milestoneState",
    stateMutability: "view",
    inputs: [
      { name: "agreementId", type: "bytes32" },
      { name: "milestoneId", type: "bytes32" },
    ],
    outputs: [{ name: "", type: "uint8" }],
  },
  { type: "event", name: "AgreementCreated", inputs: [] },
  { type: "event", name: "AgreementSigned", inputs: [] },
  { type: "event", name: "AgreementFunded", inputs: [] },
  { type: "event", name: "MilestoneSubmitted", inputs: [] },
  { type: "event", name: "MilestoneVerified", inputs: [] },
  { type: "event", name: "MilestoneRejected", inputs: [] },
  { type: "event", name: "PaymentExecuted", inputs: [] },
  { type: "event", name: "AgreementAdvanced", inputs: [] },
  { type: "event", name: "AgreementCompleted", inputs: [] },
] as const;
