/** EIP-712 type definitions for the Arc attestation. Shared by backend, tests and frontend. */
export const ATTESTATION_TYPES = {
  EventAttestation: [
    { name: "eventId", type: "bytes32" },
    { name: "agreementId", type: "bytes32" },
    { name: "milestoneId", type: "uint32" },
    { name: "action", type: "uint8" },
    { name: "evidenceHash", type: "bytes32" },
    { name: "policyHash", type: "bytes32" },
    { name: "policyVersion", type: "uint32" },
    { name: "actionSequence", type: "uint64" },
    { name: "deadline", type: "uint64" },
  ],
};
/** What the parties sign off-chain before the agreement is registered and funded. */
export const AGREEMENT_TERMS_TYPES = {
  AgreementTerms: [
    { name: "title", type: "string" },
    { name: "agreementId", type: "bytes32" },
    { name: "payer", type: "address" },
    { name: "payee", type: "address" },
    { name: "verifier", type: "address" },
    { name: "policyHash", type: "bytes32" },
    { name: "policyVersion", type: "uint32" },
    { name: "stageCount", type: "uint32" },
    { name: "amountsHash", type: "bytes32" },
    { name: "agreementEnd", type: "uint64" },
  ],
};
export const ACTION = { APPROVE: 1, REJECT: 2 };
export const ATTESTATION_TYPE_STRING =
  "EventAttestation(bytes32 eventId,bytes32 agreementId,uint32 milestoneId,uint8 action,bytes32 evidenceHash,bytes32 policyHash,uint32 policyVersion,uint64 actionSequence,uint64 deadline)";
//# sourceMappingURL=eip712.js.map
