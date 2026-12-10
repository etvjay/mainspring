# 0007 — Interface v1.1: what the deployed contract actually answers

**Status:** accepted, 2026-12-09; amended 2026-12-10 for spec conformance (see "Conformance change"
below). The deployed bytecode is the normative interface; the spec prose is descriptive wherever the
two diverge.

Verified source: **`ReactiveEventRegistry` at `0xda9B33c3122f706EEc69c804ad920736C4499CBf`** on Arc
testnet (chainId 5042002), deployed from commit **`9648b73`** (the §6 conformance change below), tx
`0x6db59301816f0a72446116e5af5c93ba6f92f44a39702d6d005b71e1c151c56c`, block 76,575,833, 1,518,135
gas. Sourcify reports `exact_match` for creation and runtime and the Arc explorer mirrors it
(`is_verified: true`, solc `v0.8.28+commit.7893614a`, optimizer on, 200 runs, constructor arg
`0x3600000000000000000000000000000000000000`). Domain separator for this deployment:
`0x67b1dd4f84789823210f724cdba612f67573d5adeeb4b16dae8feb92075b494b` (the typehash is unchanged).

Previous v1.1 deployment, kept as the record of what shipped before the conformance change:
`0xe061688ea455d9b13801f7b52b99407d9514ad62`, commit `672e6d6`, tx
`0x4546cda573b32bd9703172d7a3616aa44e25853ab4c6ead2f9491b80b769efba`, block 76,385,499, 1,345,668
gas.

**Deprecated:** `0x962e621945ba4c0108194be7b4c320be0a84628a` was deployed from commit `0c52611`,
before canonical-signature enforcement existed. It never held real value, so nothing was migrated.
The rule that came out of it: whatever is deployed must be the commit that verifies, and a security
fix landing after a deployment is a redeploy trigger, not a note.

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
| 6 | states `LOCKED, OPEN, SUBMITTED, PAID, REJECTED` | `NONE, LOCKED, OPEN, SUBMITTED, SETTLED, REJECTED` | `PAID` implies payment-on-approval, which v1.1 does not assume; `REJECTED` is reserved and never assigned (see conformance change) |
| 7 | functions `openMilestone` / `submitMilestone` | `openStage` / `submitEvidence` | Protocol vocabulary; the JSON field remains `milestoneId` |
| 8 | `attest(eventId, agreementId, milestoneId, action, evidenceHash, actionSequence, deadline, sig)` | `attest(Attestation att, bytes signature)` with `Attestation { eventId, agreementId, milestoneId, action, evidenceHash, actionSequence, deadline }` | Eight positional args overflowed the stack; the struct is the same signed payload |
| 9 | — | `MAX_STAGES = 64`, `MAX_TERM_EPOCHS = 53`, `DISPUTE_TAIL = 30 days` | Bounds on what a registration can ask for |
| 10 | — | signatures must be canonical (low-s, `v ∈ {27,28}`) | One digest, one valid encoding; malleability cannot mint a second attestation |

## Conformance change, 2026-12-10 — §6 state machine restored

Spec v0.2 §6 defines `SUBMITTED → OPEN` on a valid `REJECT` ("the rejection is preserved in the event
history. The contractor can submit new evidence") and `LOCKED → OPEN` when "the preceding milestone is
paid". The first deployment did neither: a rejection set a terminal `REJECTED` state that trapped the
stage's escrow, and the next stage waited for a payee-signed `openStage`. That diverged from the frozen
spec in a way that broke the product, so the contract was corrected and redeployed:

- **`attest` with `REJECT`** returns the stage to `OPEN`, clears the refused evidence fields, and emits
  `StageRejected(agreementId, stageId, eventId, evidenceHash, evidenceExpiresAt, actionSequence, timestamp)`.
  The refusal is in the event history, not in a terminal state. `REJECTED` (state code 5) stays in the
  enum so consumers keep decoding agreements on earlier deployments, but this contract never assigns it.
- **`attest` with `APPROVE`** settles the stage, credits the payee when the policy sets
  `FLAG_RELEASE_ON_APPROVAL`, and opens exactly the next stage when it is still `LOCKED`, emitting
  `StageOpened`. `openStage` remains for the first stage (and for any policy that wants an explicit
  start), but a paid stage never needs a second transaction to unlock the next one.
- **Completion is observable**: `completedAt(agreementId)` returns the unix second the last stage settled
  (0 until then), `settledStages(agreementId)` counts settlements, and `AgreementCompleted(agreementId,
  timestamp)` is emitted once when the last stage settles. Both are new public getters; the `Agreement`
  struct and every existing getter keep their shape and indices.
- The EIP-712 domain and `EventAttestation` struct are unchanged, so `ATTESTATION_TYPEHASH` and the
  digest preimage are byte-identical to v1.1.

The previous deployment `0xe061688ea455d9b13801f7b52b99407d9514ad62` remains the record of what v1.1
shipped and is not deleted from this ADR.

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
Domain separator for the v1.1 deployment was `0xe7384632236095ecfe1b0a25254ece8c3ae069960faf00d7defd3d882a4f31f5`.

`milestoneId` is the **stage identifier**. The name is frozen in the signed payload; see ADR 0005.

## Consequences

- The frontend reads the ABI and the type strings from `handoffs/registry-abi.json` and
  `handoffs/eip712.json`, and `GET /api/docs` serves the same values — never retyped.
- `backend/test/deployed.test.ts` reads `ATTESTATION_TYPEHASH()` and `domainSeparator()` from the
  deployed contract and compares them to the source constants, so a rebuild cannot drift silently.
- The deployed bytecode is normative. Where this table and `docs/spec.md` disagree, this table wins.

## Amendment, 2026-12-10 — the event envelope (spec v0.2 §5) is no longer missing

§5 froze an 18-field envelope with nine event types and seven rules, and described it as "the common
interface for all future applications, including SLAs, invoices, proof of payables and external event
sources". None of it existed: the registry emits five purpose-specific events, and the backend derived
`eventId` as `keccak256("${agreementId}:${milestoneId}:${Date.now()}")` — a nonce, not a commitment.

The envelope now exists in `packages/shared/src/envelope.ts` and is written, read and verified by the
backend. **The contract did not change.** Nothing below touches the signed payload, the domain or the
state machine; `eventId` remains an opaque `bytes32` the registry only uses as a replay flag.

### Where each of the nine types comes from

| Envelope `eventType` | Chain fact | Note |
| --- | --- | --- |
| `AGREEMENT_CREATED` | `AgreementRegistered` | First of the three facts that log carries |
| `AGREEMENT_SIGNED` | `AgreementRegistered` | The payer's transaction is the consent; see "under-specified" below |
| `AGREEMENT_FUNDED` | `AgreementRegistered` | `totalEscrow` moved in the same transaction |
| `AGREEMENT_ADVANCED` | `StageOpened` | Emitted by `openStage` and by the auto-open on payment |
| `MILESTONE_SUBMITTED` | `EvidenceSubmitted` | Carries `evidenceCommitment` and the chain `actionSequence` |
| `MILESTONE_REJECTED` | `StageRejected` | `ExecutionReceipt(action=2)` in the same tx is not a second refusal |
| `MILESTONE_VERIFIED` | `ExecutionReceipt(action=1)` | Carries the attested `eventId` |
| `PAYMENT_EXECUTED` | `ExecutionReceipt(action=1)` | Derived fact: emitted only when `FLAG_RELEASE_ON_APPROVAL` is set. The transfer itself is the payee's `withdraw()`, whose `Withdrawal(to,amount)` log names no agreement — see under-specified |
| `AGREEMENT_COMPLETED` | `AgreementCompleted` | Emitted once, when the last stage settles |

### What the chain cannot supply, and where it comes from instead

The envelope has 18 fields; the registry logs carry 7 of them. Everything else is derived off-chain
and the split is deliberate:

- `eventSequence`, `previousEventId`, `occurredAt`, `observedAt`, `visibility` are **computed** by
  the fold in `backend/src/events/envelope-history.ts` from chain order and block time.
- `policyHash`, `policyVersion` come from the `AgreementRegistered` log and are carried forward.
- `evidenceRefs` is empty for chain-sourced records: the chain commits to `keccak256(manifest)` and
  deliberately does not carry the Walrus blob id (a blob id is not a commitment). The blob ids live
  on the agreement record; a reader who wants them joins on `evidenceCommitment`.
- `sourceProof` is `arc:<chainId>:<txHash>:<logIndex>` for a chain fact — the coordinates a third
  party needs to fetch and re-decode the log themselves.

### What this changes for a verifier

`eventId` is now a commitment to the event's own fields and to the history before it:

```
keccak256(canonical-json{schemaVersion, agreementId, milestoneId, eventType, actionSequence,
           evidenceCommitment, previousEventId, policyHash, policyVersion,
           domain: "ReactiveEventProtocol/event-envelope/v1"})
```

The signature (and every other observation-local field) is excluded, exactly as §5 rule 7 requires, so
the id can be derived *before* it is signed — which is what makes it usable as the attestation's
`eventId`. The consequence worth stating: the same logical event on the same chain now hashes
identically for every observer, and the registry's `eventUsed` flag is therefore a commitment check
rather than a nonce check. A third party holding the record recomputes the id with `computeEventId`
and compares.

### Consequence: the console and the backend share one implementation

`packages/shared` is the only definition. The console must not re-implement `canonicalJson` or
`computeEventId`; a second implementation is a second hashing scheme, and the ids would silently fork.
