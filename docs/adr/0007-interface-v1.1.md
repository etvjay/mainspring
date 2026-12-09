# 0007 — Interface v1.1: what the deployed contract actually answers

**Status:** accepted, 2026-12-09. The deployed bytecode is the normative interface; the spec prose is
descriptive wherever the two diverge.

Verified source: `ReactiveEventRegistry` at `0x962e621945ba4c0108194be7b4c320be0a84628a` on Arc
testnet (chainId 5042002), Sourcify `exact_match` for creation and runtime, mirrored into the Arc
explorer (`is_verified: true`, solc `v0.8.28+commit.7893614a`, optimizer on, 200 runs, constructor
arg `0x3600000000000000000000000000000000000000`).

## Why v1.1 exists

Spec v0.2 §7 describes a milestone registry. The deployed contract is the protocol-neutral
`ReactiveEventRegistry` with the policy supplied as registration data (ADR 0006) and the product
renamed to Mainspring while the domain stayed `ReactiveEventProtocol` (ADR 0005). Everything below is
a deliberate difference between the prose and the chain.

| # | Spec v0.2 §7 says | Deployed contract does | Why |
| --- | --- | --- | --- |
| 1 | `MilestoneRegistry` | `ReactiveEventRegistry` | Name the protocol, not the first application (guardrail 1) |
| 2 | domain name `ArcMilestoneRegistry` (as first deployed) | `ReactiveEventProtocol`, version `1` | Frozen protocol identifier, independent of the product name |
| 3 | `registerAgreement(..., uint32 milestoneCount, uint128 amountPerMilestone, ...)` | `registerAgreement(bytes32 agreementId, address payee, address verifier, Policy policy)` with `Policy { policyHash, policyVersion, termEpochs, agreementEnd, flags, uint256[] amounts }` | Stage count and per-stage amounts are data, so an SLA or invoice needs no redeploy |
| 4 | approval always releases escrow | release is policy-controlled: `flags & FLAG_RELEASE_ON_APPROVAL` | A verification-only agreement must be expressible |
| 5 | roles: client/contractor/verifier | `payer` (msg.sender at registration), `payee`, `verifier` | Escrow needs a payer and a payee; "contractor" is application vocabulary |
| 6 | states `LOCKED, OPEN, SUBMITTED, PAID, REJECTED` | `NONE, LOCKED, OPEN, SUBMITTED, SETTLED, REJECTED` | `PAID` implies payment-on-approval, which v1.1 does not assume |
| 7 | functions `openMilestone` / `submitMilestone` | `openStage` / `submitEvidence` | Protocol vocabulary; the JSON field remains `milestoneId` |
| 8 | `attest(eventId, agreementId, milestoneId, action, evidenceHash, actionSequence, deadline, sig)` | `attest(Attestation att, bytes signature)` with `Attestation { eventId, agreementId, milestoneId, action, evidenceHash, actionSequence, deadline }` | Eight positional args overflowed the stack; the struct is the same signed payload |
| 9 | — | `MAX_STAGES = 64`, `MAX_TERM_EPOCHS = 53`, `DISPUTE_TAIL = 30 days` | Bounds on what a registration can ask for |
| 10 | — | signatures must be canonical (low-s, `v ∈ {27,28}`) | One digest, one valid encoding; malleability cannot mint a second attestation |

## The exact on-chain type strings

```
EventAttestation(bytes32 eventId,bytes32 agreementId,uint32 milestoneId,uint8 action,bytes32 evidenceHash,bytes32 policyHash,uint32 policyVersion,uint64 actionSequence,uint64 deadline)
AgreementTerms(string title,bytes32 agreementId,address payer,address payee,address verifier,bytes32 policyHash,uint32 policyVersion,uint32 stageCount,bytes32 amountsHash,uint64 agreementEnd)
EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)
```

Hashes, in order:
`0xbd98049b22aa4d02df4b7ba3637fc2429ddadf184222859ef0f55f0808bfe984`,
`0xea5b4f10a95fe65661c73de97a56cb81020ac8dac43cf70d9353d6063af6d2c0`,
`0x8b73c3c69bb8fe3d512ecc4cf759cc79239f7b179b0ffacaa9a75d522b39400f`.
Domain separator for this deployment: `0xe42f22c8db623f58e729045ad193393072fc60cc6ce7db37052362e58c1bddff`.

`milestoneId` is the **stage identifier**. The name is frozen in the signed payload; see ADR 0005.

## Consequences

- The frontend reads the ABI and the type strings from `handoffs/registry-abi.json` and
  `handoffs/eip712.json`, and `GET /api/docs` serves the same values — never retyped.
- `backend/test/deployed.test.ts` reads `ATTESTATION_TYPEHASH()` and `domainSeparator()` from the
  deployed contract and compares them to the source constants, so a rebuild cannot drift silently.
- The deployed bytecode is normative. Where this table and `docs/spec.md` disagree, this table wins.
