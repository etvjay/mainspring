# Architecture

## What is protocol and what is application

The registry and backend implement the **Reactive Event Protocol**; the demo runs the milestone
split-payment **application** on top of it.

| Concern | Layer | Where |
| --- | --- | --- |
| Escrow, stage state machine (`LOCKED → OPEN → SUBMITTED → SETTLED/REJECTED`) | protocol | `contracts/src/ReactiveEventRegistry.sol` |
| Attestation envelope: EIP-712 `EventAttestation`, verifier authorization, `eventId` replay guard, `actionSequence`, deadline | protocol | contract `attest()` + `packages/shared/src/eip712.ts` |
| Policy commitment (`policyHash`, `policyVersion`) carried in the signed payload | protocol | contract `registerAgreement()`, spec §7 |
| Evidence envelope: commitment on chain, sealed ciphertext stored as a Morse entry on Walrus, Seal identity = agreement commitment, declared expiry ≥ end + 30 days | protocol | contract `submitEvidence()`, `backend/src/evidence/manifest.ts`, `backend/src/morse/store.ts` |
| Execution receipt + append-only writeback chain keyed on `eventId`, stored as a Morse entry on Walrus (blob id + entry id) | protocol | `backend/src/events/subscriber.ts`, `backend/src/morse/store.ts`, `GET /api/receipts` |
| Seal access policy (one package, one object per agreement, `seal_approve` asserts `id` and membership) | protocol | `packages/seal-policy/` — Sui Move, deployed at `0x9b5a…2af0` |
| Stage count, per-stage amounts, whether approval releases money | **data** | registration `Policy` argument |
| Two-milestone split payment, "tests passing ≥ 10" rule, deliverables list, demo copy | **application** | `backend/scripts/demo.ts`, `rule` field |

Adding an SLA, an invoice, or a five-stage construction contract is a registration, not a deploy:
the V0 contract takes the stage count and amounts as data and can record a decision without moving
money.

## Evidence write (`POST /api/evidence/upload`, then the payee's own `submitEvidence`)

```mermaid
sequenceDiagram
    autonumber
    participant C as Payee (own key)
    participant API as Protocol service (no Arc key)
    participant Seal as Seal key servers
    participant W as Walrus via Morse (upload relay)
    participant Arc as ReactiveEventRegistry

    C->>API: POST /api/evidence/upload {agreementId, milestoneId, manifest}
    API->>API: evidenceHash = keccak256(manifest)
    API->>Seal: encrypt(data, packageId, id = agreement commitment)
    Seal-->>API: ciphertext (+480 B per MB measured)
    API->>W: addEntryFromBytes(name = agreementId:stageId, bytes = ciphertext)
    W-->>API: entryId, revisionId, blobId, Blob objectId
    API->>API: getBlobObject(blobObjectId) -> registeredEpoch, endEpoch
    API-->>C: {blobIds, evidenceHash, evidenceExpiresAt, morse, expectedSigner = payee}
    C->>Arc: submitEvidence(agreementId, stageId, evidenceHash, evidenceExpiresAt)
    Arc-->>Arc: EvidenceSubmitted (actionSequence += 1)
    C->>API: POST /api/milestones/:milestoneId/commit {txHash}
    Note over C,API: milestoneId is the "agreementId:stage" pair, URL-encoded
    API->>Arc: read the tx back, check sender == payee
    Note over API,Arc: the subscriber also indexes EvidenceSubmitted from logs,<br/>so the commit call is only a fast path
```

The service seals and publishes; the commitment is the payee's signature. If the service is
compromised it can publish evidence, but it cannot commit a stage.

## Verification (`POST /api/agreements/:id/milestones/:m/evaluate`, then the verifier's own `attest`)

```mermaid
sequenceDiagram
    autonumber
    participant V as Verifier (own key, per-principal SealClient)
    participant API as Protocol service
    participant W as Walrus aggregator
    participant Seal as Seal key servers
    participant Arc as ReactiveEventRegistry
    participant Sub as Subscriber

    V->>API: POST .../evaluate
    API->>W: GET /v1/blobs/{blobId}
    W-->>API: ciphertext
    API->>Seal: decrypt(sessionKey, PTB calling seal_approve(id, policy))
    Seal-->>API: plaintext (policy checks id == commitment and membership)
    API->>API: keccak256(manifest) == onchain evidenceHash?
    API->>API: evaluateRule(agreement.rule, manifest)
    API->>Arc: nextSequence(agreementId)
    API-->>V: {approved, action, rule, attestation, typedData, expectedSigner = verifier}
    V->>V: signTypedData(EventAttestation) with its own key
    V->>Arc: attest({eventId, ..., actionSequence, deadline}, signature)
    Arc-->>V: ExecutionReceipt
    Arc-->>Sub: log ExecutionReceipt -> milestone state in the index
```

The service decides nothing and signs nothing: it decrypts, evaluates and hands back the exact payload.
Only the verifier's key can turn that payload into a receipt, which is what makes the authority split
real rather than token-deep. A verifier-can't-reach route cannot mint a signature because no such route
exists any more.

## Receipt writeback (`GET /api/receipts`)

```mermaid
sequenceDiagram
    autonumber
    participant Sub as Subscriber
    participant Arc as Arc (poll getLogs from cursor)
    participant Store as Store (Postgres | JSON)
    participant W as Walrus

    Sub->>Arc: getLogs(cursor.blockNumber + 1 .. head)
    Arc-->>Sub: ExecutionReceipt logs
    Sub->>Store: appendReceipt(eventId) — idempotent, ON CONFLICT DO NOTHING
    Sub->>Store: hasWriteback(eventId)?
    alt not written
        Sub->>W: writeBlob({type: execution-receipt, receipt})
        W-->>Sub: blobId
        Sub->>Store: setWriteback(eventId, blobId)
    end
    Sub->>Store: setCursors(arc.blockNumber = head)
```

Cursor and idempotency rules:

- Sui cursor: `(checkpoint, eventIndex)` plus the resume token returned by `listEvents`.
- Arc cursor: `(chainId, blockNumber, logIndex)`.
- The receipt chain is keyed on the Arc `eventId`; a replayed delivery is a no-op at the store.
