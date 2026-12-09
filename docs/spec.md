# Walrus × Seal × Arc Reactive Event Protocol — spec v0.2 (frozen)

Private milestone agreements, settled in USDC on Arc, evidenced on Wallas and encrypted with Seal.

1. **Agreement.** A client escrows USDC on Arc against an agreement that names a contractor, a
   verifier, a policy hash/version, a milestone count, a per-milestone amount and an end date.
2. **Evidence.** For each milestone the contractor submits a manifest. The manifest is encrypted
   client-side with Seal (threshold key servers; access policy in a Sui Move `seal_approve`),
   stored on Walrus, and only its commitment — `keccak256(manifest)` — plus the blob's declared
   expiry are written to Arc.
3. **Verification.** A subscriber watches Sui (`BlobRegistered` / `BlobCertified`) and Arc logs.
   On submission, the verifier decrypts the evidence with Seal, evaluates the agreement's rule,
   and signs an EIP-712 `EventAttestation` with APPROVE (1) or REJECT (2).
4. **Settlement.** Arc verifies the signature, the authorized verifier, agreement ACTIVE state,
   milestone SUBMITTED state, evidence commitment, policy hash and version, action sequence, unused
   eventId and validity window, then releases escrow (pull payment) and emits an execution receipt.
5. **Writeback.** The subscriber writes that receipt back to Walrus as the next record in an
   append-only chain, keyed on the Arc `eventId`.
6. **No cron in the normal path.** Retention is bought at write time (capped at 53 Walrus epochs);
   renewals are a documented protocol extension, not a background job.

Frozen constraints:

- Retention term ≤ 53 Walrus epochs (mainnet ≈ 742 days).
- Evidence expiry ≥ agreement end + 30 days (dispute tail), enforced on chain.
- One Seal policy package (shared), one `EvidencePolicy` object per agreement.
- One `SealClient` per principal.
- `actionSequence` is read from the chain by the signer, never assumed.
