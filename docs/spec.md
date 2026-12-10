# Reactive Event Protocol — spec v0.2 (frozen)

Private agreements whose stages advance on verifiable evidence, settled in USDC on Arc, evidenced
on Walrus, encrypted with Seal.

1. **Agreement.** A payer escrows USDC on Arc against an agreement: a payee, a verifier, a policy,
   a per-stage set of amounts and an end date. The **policy is data supplied at registration** — its
   commitment (`policyHash`), its version, the stage count (one amount per stage) and whether an
   approval releases money. Nothing in the registry assumes a stage count, equal amounts, two
   parties or payment on approval.
2. **Evidence.** For each stage the payee submits a manifest. The manifest is encrypted client-side
   with Seal (threshold key servers; access policy in a Sui Move `seal_approve`), stored on Walrus,
   and only its commitment — `keccak256(manifest)` — plus the blob's declared expiry are written to
   Arc.
3. **Verification.** A subscriber watches Sui (`BlobRegistered` / `BlobCertified`) and Arc logs. On
   submission, the verifier decrypts the evidence with Seal, evaluates the agreement's rule, and
   signs an EIP-712 `EventAttestation` with APPROVE (1) or REJECT (2).
4. **Settlement.** Arc verifies the signature, the authorized verifier, agreement ACTIVE state,
   stage SUBMITTED state, evidence commitment, policy hash and version, action sequence, unused
   eventId and validity window, then either releases that stage's escrow to the payee (pull
   payment, when the policy sets `FLAG_RELEASE_ON_APPROVAL`) or only records the decision, and emits
   an execution receipt.
5. **Writeback.** The subscriber writes that receipt back to Walrus as the next record in an
   append-only chain, keyed on the Arc `eventId`.
6. **State machine.** `LOCKED → OPEN` when the agreement becomes active for the first stage or when
   the preceding stage is paid; `OPEN → SUBMITTED` on evidence; `SUBMITTED → SETTLED` on `APPROVE`,
   which pays the stage when the policy releases on approval and opens the next stage; `SUBMITTED →
   OPEN` on `REJECT`, with the refusal preserved as a `StageRejected` event so the payee can submit
   new evidence. When the last stage settles the agreement records `completedAt` and emits
   `AgreementCompleted`.
7. **No cron in the normal path.** Retention is bought at write time (capped at 53 Walrus epochs);
   renewals are a documented protocol extension, not a background job.

Frozen interfaces (do not change without a spec version bump):

- **EIP-712 domain: `ReactiveEventProtocol`, version `1`, chainId 5042002, verifyingContract = the
  deployed registry.**
- `EventAttestation(bytes32 eventId,bytes32 agreementId,uint32 milestoneId,uint8 action,bytes32
  evidenceHash,bytes32 policyHash,uint32 policyVersion,uint64 actionSequence,uint64 deadline)`.
  `milestoneId` is the **stage identifier**; the name is historical (see
  [ADR 0005](adr/0005-milestone-naming.md)).
- Manifest `schemaVersion` 1 with the `milestoneId` field, for the same reason.

Frozen constraints:

- Retention term ≤ 53 Walrus epochs (mainnet ≈ 742 days).
- Evidence expiry ≥ agreement end + 30 days (dispute tail), enforced on chain.
- One Seal policy package (shared), one `EvidencePolicy` object per agreement.
- One `SealClient` per principal.
- `actionSequence` is read from the chain by the signer, never assumed.

## §5 — the event envelope, as implemented

This section was written as a freeze; until 2026-12-10 it described something that did not exist.
It now does. The normative type is `packages/shared/src/envelope.ts`; this section says what the
implementation does and — honestly — where it cannot reach the spec's intent.

### The 18 fields and where each comes from

| Field | Source | Notes |
| --- | --- | --- |
| `schemaVersion` | constant `1` | Bumped only by a spec version bump |
| `eventId` | computed | `keccak256` of the canonical committed fields, signature excluded (rule 7) |
| `agreementId` | chain | `bytes32` commitment, the first indexed topic on every registry event |
| `milestoneId` | chain | Stage identifier; `null` on agreement-level events |
| `eventType` | chain | One of the nine below |
| `eventSequence` | computed | 1-based, contiguous per agreement, in chain order |
| `actionSequence` | chain | The registry's `actionSequence` where the fact is an attestation, else `null` |
| `previousEventId` | computed | The prior record's id; `null` only at `eventSequence` 1 |
| `occurredAt` | chain | Block timestamp, ISO-8601 UTC |
| `observedAt` | local | This observer's clock; never in the id |
| `sourceKind` | computed | `chain` for every record the fold produces |
| `sourceId` | chain | The transaction hash |
| `sourceProof` | computed | `arc:<chainId>:<txHash>:<logIndex>` |
| `evidenceCommitment` | chain | `keccak256(manifest)` as the chain holds it, or `null` |
| `evidenceRefs` | off-chain | Empty for chain records: a blob id is not a commitment (see below) |
| `policyHash` | chain | Carried forward from `AgreementRegistered` |
| `policyVersion` | chain | Carried forward from `AgreementRegistered` |
| `visibility` | computed | `public` — every fact here is already on a public chain |

### Canonical serialisation

Sorted keys, no whitespace, integers only, `null` preserved, arrays in writer order. The exact
preimage of an id is:

```
{"actionSequence":…,"agreementId":…,"domain":"ReactiveEventProtocol/event-envelope/v1",
 "eventType":…,"evidenceCommitment":…,"milestoneId":…,"policyHash":…,"policyVersion":…,
 "previousEventId":…,"schemaVersion":…}
```

`domain` separates this scheme from any other hash over the same fields. `evidenceRefs` is excluded
because its contents are not on chain; `occurredAt` because it is the block's clock rather than the
writer's; `sourceProof` because it carries the signature, which rule 7 excludes.

### The seven rules, one by one

1. **One envelope shape for every event.** Satisfied. All nine types are `EventEnvelope`; there is no
   second shape. Verified by `packages/shared/src/envelope.test.ts` ("the nine event types").
2. **`eventSequence` is monotonic per agreement.** Satisfied. The fold assigns `1..n` in chain order
   and the store refuses a record whose sequence is not `head + 1`.
3. **`previousEventId` chains each record to its predecessor.** Satisfied. The id commits to
   `previousEventId`, so the id itself is a hash of the whole history before it.
4. **`eventId` is unique and replay-refused.** Satisfied. The id is a primary key in both stores, and
   the registry's `eventUsed` flag refuses a resubmitted attestation on chain as before.
5. **Evidence is committed, not carried.** Satisfied. `evidenceCommitment` is on chain; the ciphertext
   stays on Walrus; `evidenceRefs` is empty rather than inventing a locator the chain never held.
6. **`occurredAt` is source time, `observedAt` is observation time.** Satisfied. Only `occurredAt`
   participates in ordering and display; `observedAt` is excluded from the id, which is why two
   observers derive the same id.
7. **Ids are computed deterministically from the canonical fields, signature excluded.** Satisfied —
   this is the rule the build used to violate, and it is now the store's write precondition.

### What the spec does not specify, found by implementing it

These are recorded rather than papered over. None blocks conformance; each is a decision a reader
deserves to see.

- **`AGREEMENT_SIGNED` has no distinct chain fact.** The registry records one `AgreementRegistered`
  event; there is no separate signing step. The envelope emits `AGREEMENT_CREATED`, `AGREEMENT_SIGNED`
  and `AGREEMENT_FUNDED` from that one log, in that order. That is a faithful reading — the payer's
  transaction *is* the signature and *is* the funding — but it means `AGREEMENT_SIGNED` carries no
  signature of its own.
- **`PAYMENT_EXECUTED` is a derived fact.** The registry credits an internal `pendingWithdrawals`
  balance on approval and the payee withdraws separately. `Withdrawal(to, amount)` names no agreement,
  so the actual token movement cannot be attributed to one on chain. The envelope records the
  *settlement* (the credit) at `ExecutionReceipt(action=1)`; the transfer is out of scope.
- **`evidenceRefs` cannot be filled from chain.** The spec lists the field but the chain commits only
  `keccak256(manifest)`. Fabricating a blob reference from the index would make the envelope claim
  something the chain does not, so the field is `[]` for chain records and the agreement record keeps
  the blob ids.
- **`visibility` has no enforcement point.** The field is recorded (`public` for everything the chain
  emits, which is public by definition) but nothing in the protocol enforces a non-public value,
  because nothing in the protocol encrypts envelopes. Sealing evidence is enforced; sealing events is
  not implemented and is not claimed.
- **The spec never says what happens to a chain re-org.** The fold is by `(blockNumber, logIndex)`,
  and a re-org that replaced a log with a different one would produce a different id for the same
  position. Nothing here detects that; the JSON/Postgres store would need a rollback rule. Recorded
  as an open question, not a satisfied rule.
