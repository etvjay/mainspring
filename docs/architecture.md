# Architecture

Each flow below is the one the code actually runs; the entry point is the HTTP route named in
the diagram title.

## Evidence write (`POST /api/agreements/:id/milestones/:m/evidence`)

```mermaid
sequenceDiagram
    autonumber
    participant C as Contractor
    participant API as Backend API
    participant Seal as Seal key servers
    participant W as Walrus (upload relay)
    participant Arc as Arc registry

    C->>API: manifest (deliverables, metrics)
    API->>API: evidenceHash = keccak256(manifest)
    API->>Seal: encrypt(data, packageId, id = agreement commitment)
    Seal-->>API: ciphertext (+480 B per MB measured)
    API->>W: writeBlob(ciphertext, epochs = termEpochs)
    W-->>API: blobId, Blob objectId, endEpoch
    API->>API: evidenceExpiresAt = endEpoch timestamp
    API->>Arc: submitMilestone(agreementId, m, evidenceHash, evidenceExpiresAt)
    Arc-->>API: MilestoneSubmitted (actionSequence += 1)
    API-->>C: blobId, commitment, tx
```

## Verification (`POST /api/agreements/:id/milestones/:m/verify`)

```mermaid
sequenceDiagram
    autonumber
    participant V as Verifier (per-principal SealClient)
    participant W as Walrus aggregator
    participant Seal as Seal key servers
    participant Arc as Arc registry
    participant Sub as Subscriber

    V->>W: GET /v1/blobs/{blobId}
    W-->>V: ciphertext
    V->>Seal: decrypt(sessionKey, PTB calling seal_approve(id, policy))
    Seal-->>V: plaintext (policy checks id == commitment and membership)
    V->>V: keccak256(manifest) == onchain evidenceHash?
    V->>V: evaluateRule(agreement.rule, manifest)
    V->>Arc: nextSequence(agreementId)
    V->>Arc: attest(eventId, ..., actionSequence, signature)
    Arc-->>V: ExecutionReceipt
    Arc-->>Sub: log ExecutionReceipt
```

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
