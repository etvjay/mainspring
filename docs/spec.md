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
