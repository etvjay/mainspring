# Content storage through Morse

The two things this service stores are published on Walrus **through Morse** — a CMS/storage kit for
Walrus — rather than as bare blobs:

- the **sealed evidence document** for a milestone, keyed `agreementId:stageId`, in an `evidence`
  collection; and
- the **execution receipt** for each Arc event, keyed by its `eventId`, in a `receipts` collection.

Each is a Morse **entry**: a publication → collection → entry → revision → Walrus blob, so the stored
content is addressable as content, not only as a content hash. This satisfies the Arc + Walrus
Challenge requirement to store content on Walrus through Morse.

## Morse runs on the storage network

A Morse publication exists on exactly one chain, so the store talks to whatever node that chain is:
`network`, `rpcUrl`, `relay`, `aggregator` and `timeoutMs` come from the **storage** config
(`STORAGE_NETWORK`, `STORAGE_SUI_RPC`, `STORAGE_RELAY`, `STORAGE_AGGREGATOR`, `STORAGE_WRITE_TIMEOUT_MS`),
never from the Seal client's testnet ones. A pair whose network and RPC host disagree is refused at boot:
that mismatch used to surface as `Object 0x2134d52… not found` on the first write, which names neither
the network nor the setting that was wrong.

The service is configured for a **mainnet** publication. `MORSE_NETWORK` must name the network the
publication was created on; when it disagrees with `STORAGE_NETWORK` the store stays off with one boot
warning and receipts fall back to the raw Walrus blob path, which labels them `walrus-mainnet` rather
than claiming a Morse entry that did not run.

## What goes through Morse

| Content | Morse call | Collection | Key |
| --- | --- | --- | --- |
| **Sealed evidence ciphertext** (the content the challenge names) | `addEntryFromBytes(..., bytes: ciphertext, contentType: "application/octet-stream")` | `evidence` | `agreementId:stageId` |
| **Execution receipts** — append-only writeback chain | `addEntryFromBytes(..., bytes: receipt JSON, contentType: "application/json")` | `receipts` | Arc `eventId` |

Both are entries, because an entry holds arbitrary bytes (`bytes: Uint8Array` in `addEntryFromBytes`),
so binary ciphertext is a first-class payload — Morse's entry API is not JSON-only. The evidence body is
the **Seal ciphertext exactly as produced**: Morse's own file encryption is not used, because the blob is
already sealed under the agreement's policy and its `sealId`; wrapping it again would break the verifier's
decryption path. Morse is the Walrus write path here, and the registry's commitment is still
`evidenceHash = keccak256(manifest)`.

The evidence collection is created with `storageMode: "blob"`, matching the standalone Walrus Blob each
entry uploads (a `quilt` collection would need quilt patches instead).

## The path one entry takes

```mermaid
sequenceDiagram
    autonumber
    participant C as Caller
    participant M as MorseStore
    participant SDK as morse-sdk
    participant Walrus as Walrus (upload relay)
    participant Sui as Sui (Morse contracts)

    C->>M: publishEvidence / write(receipt)
    M->>SDK: addEntryFromBytes(name, bytes, contentType)
    SDK->>Sui: register_blob
    SDK->>Walrus: upload slivers
    SDK->>Sui: certify_blob + add_entry_to_collection
    SDK-->>M: entryId, revisionId, blobId, blobObjectId, digest
    M-->>C: MorseWrite
    Note over M,C: evidence also reads the Blob object back with<br/>getBlobObject() for registeredEpoch/endEpoch
```

### Evidence

`POST /api/evidence/upload` seals the manifest, publishes the ciphertext as a Morse entry, and returns
the commitment the payee signs. The response keeps `blobIds`/`walrus` and adds `via: "morse"` and
`morse: { entryId, revisionId, collection, publicationId, txDigest }`.

`addEntryFromBytes` reports the Blob **object id** but not its storage epochs, and the registry's
`evidenceExpiresAt` is computed from them (`evidenceExpirySeconds`). So the service reads the Blob object
back with `WalrusClient.getBlobObject(blobObjectId)` and uses `registered_epoch` / `storage.end_epoch` —
the same numbers the old raw-write path returned. If the read reports no epochs the upload fails loudly
rather than guessing a retention window.

### Receipts

The writeback record keeps the **blob id** and adds the **Morse entry id** (with the publication,
collection, revision and transaction digest). `GET /api/receipts` returns both, so a reader can tell
which path produced each record.

## Configuration

`MORSE_PUBLICATION_ID` **and** `MORSE_PUBLISHER_CAP_ID` turn Morse on. Set either without the other and
the service logs a warning at boot and keeps receipts on the raw Walrus path — a half-config is never
silently treated as configured. `GET /health` reports `morse.enabled` and the live path.

| Variable | Default | Meaning |
| --- | --- | --- |
| `MORSE_NETWORK` | `testnet` | Sui/Morse network. Mainnet is never used here. |
| `MORSE_PUBLICATION_ID` | — | Publication the receipts live under. |
| `MORSE_PUBLISHER_CAP_ID` | — | The `PublisherCap` that grants this writer write access. |
| `MORSE_COLLECTION` | `receipts` | Receipt collection within the publication. |
| `MORSE_EVIDENCE_COLLECTION` | `evidence` | Evidence collection within the publication. |
| `MORSE_RELAY_TIP_MAX_MIST` | `100000000` | Upload-relay tip cap per entry. |
| `MORSE_FALLBACK_RAW_WALRUS` | `0` | `1` lets an exhausted Morse write fall back to the raw Walrus blob. |

The Walrus write under each entry uses the existing relay settings: `WALRUS_RELAY`,
`WALRUS_WRITE_TIMEOUT_MS`, `WALRUS_WRITE_ATTEMPTS` and `WALRUS_WRITE_BACKOFF_MS`. A Morse entry is one
`addEntryFromBytes` call, which is register → upload → certify+add-entry in two Sui transactions.

## Provisioning

```bash
make morse-provision                 # DATA_DIR/sui.key
SUI_KEY_FILE=../.sui-key make morse-provision
```

The helper creates the publication (if the writer does not already own one with the slug), issues a
`PublisherCap` (if it holds none for that publication), and creates both collections (receipts and
evidence, if absent). It is idempotent, prints the ids as the env lines to paste into `deploy/.env`, and
signs with the writer key already on the box — no key is passed on a flag or printed.
`MORSE_ALLOW_MAINNET=1` is required to run it against Morse mainnet, which spends real SUI and WAL.

## Failure behaviour

The **receipt** write is the one place the service spends a wallet it owns, so it keeps the old contract:

- **bounded retries** with backoff, then a recorded error; the subscriber keeps indexing.
- **never rejects** — a failed write is a reported condition, not a crash.
- **idempotent** on the Arc `eventId`: the writeback record short-circuits a second write.
- **honest fallback** — with `MORSE_FALLBACK_RAW_WALRUS=1` an exhausted Morse write falls back to the
  raw Walrus blob and the record says `via: "walrus"`, so a fallback is visible and never passed off as
  a Morse entry.

The **evidence** write is a request path, not a background loop: a failed Morse publish (or a failed
epoch read) surfaces as the upload's error, so the payee never signs a commitment for evidence that is
not stored. There is no silent fallback for evidence — if Morse is configured it is the path.

## Verification status

Build, typecheck and the mocked-adapter unit tests (`backend/test/morse-store.test.ts`) pass. The live
upload is **unverified**: Walrus testnet writes were down network-wide when this landed (relay timeout and
direct fan-out node failures, reproduced with the Morse CLI and the raw SDK). The Morse SDK read path was
checked live against Sui testnet with the repo's `@mysten/sui` 3.1.2 — `morseConfig`, `SuiGrpcClient` and
`RpcPublicationReader.listPublicationsOwnedBy` returned a real, empty page. To prove a real entry once
Walrus testnet recovers:

```bash
make morse-provision                                   # prints the ids; put them in deploy/.env
# restart the API with MORSE_PUBLICATION_ID and MORSE_PUBLISHER_CAP_ID set, then:
curl -fsS "$BASE/health" | jq '.morse'
# evidence: upload one milestone's evidence, then read the response's morse block
curl -fsS -X POST "$BASE/api/evidence/upload" -H 'content-type: application/json' -d '…' | jq '{via, morse, blobIds}'
# receipts: after the next Arc receipt
curl -fsS "$BASE/api/receipts" | jq '.events[] | select(.writeback.via=="morse") | .writeback'
```

## SDK compatibility note

`@arcadiasystems/morse-sdk@0.11.0` declares peer ranges `@mysten/sui >=2.38 <2.39` and
`@mysten/walrus >=1.2.37 <1.2.38`; this workspace runs `@mysten/sui` 3.1.2 and `@mysten/walrus` 2.0.5. The
surface the SDK uses (`WalrusClient`, `writeBlobFlow.encode/executeRegister/upload`, `UserAbortError`,
gRPC clients) still exists in 2.0.5, the repo typechecks against the published SDK types, and the live
read probe above ran through it. `pnpm` reports the peer ranges as unmet; a live entry write is the
remaining check that the upload path is compatible too.
