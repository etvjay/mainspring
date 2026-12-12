# Receipt storage through Morse

Execution receipts are stored on Walrus **through Morse** — a CMS/storage kit for Walrus — rather than
as bare blobs. A receipt is published as an **entry** in a Morse publication's collection, so the audit
trail is addressable content (a publication, a collection, an entry, a revision, and the Walrus blob
under it), not only a content hash.

This satisfies the Arc + Walrus Challenge requirement to store content on Walrus through Morse.

## What goes through Morse

| Content | Path | Code |
| --- | --- | --- |
| **Execution receipts** — the append-only writeback chain keyed by Arc `eventId` | Morse entry (`application/json`) | `backend/src/morse/store.ts`, called from `backend/src/events/receipt-writeback.ts` |
| Sealed evidence ciphertext | raw Walrus blob | `backend/src/index.ts` (`uploadEvidence`) → `WalrusStore` |

Only the receipt audit trail moved. Evidence ciphertext is Seal-encrypted ciphertext whose commitment
the registry checks on chain; it stays a raw blob because its consumer reads bytes, not content. The
receipt path is the one the challenge names, and it is now Morse by default.

## The path one receipt takes

```mermaid
sequenceDiagram
    autonumber
    participant Arc as Arc subscriber
    participant WB as receipt-writeback
    participant M as MorseStore
    participant SDK as morse-sdk
    participant Walrus as Walrus (upload relay)
    participant Sui as Sui (Morse contracts)

    Arc->>WB: receipt (eventId, agreementId, …)
    WB->>M: write(receipt)  (bounded retries)
    M->>SDK: addEntryFromBytes(name = eventId, bytes = receipt JSON)
    SDK->>Sui: register_blob
    SDK->>Walrus: upload slivers
    SDK->>Sui: certify_blob + add_entry_to_collection
    SDK-->>M: entryId, revisionId, blobId, blobObjectId, digest
    M-->>WB: MorseWrite
    WB->>WB: record {blobId, via: "morse", morse: {entryId, …}}
```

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
| `MORSE_COLLECTION` | `receipts` | Collection within the publication. |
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
`PublisherCap` (if it holds none for that publication), and creates the collection (if absent). It is
idempotent, prints the ids as the env lines to paste into `deploy/.env`, and signs with the writer key
already on the box — no key is passed on a flag or printed. `MORSE_ALLOW_MAINNET=1` is required to run it
against Morse mainnet, which spends real SUI and WAL.

## Failure behaviour

The receipt write is the one place the service spends a wallet it owns, so it keeps the old contract:

- **bounded retries** with backoff, then a recorded error; the subscriber keeps indexing.
- **never rejects** — a failed write is a reported condition, not a crash.
- **idempotent** on the Arc `eventId`: the writeback record short-circuits a second write.
- **honest fallback** — with `MORSE_FALLBACK_RAW_WALRUS=1` an exhausted Morse write falls back to the
  raw Walrus blob and the record says `via: "walrus"`, so a fallback is visible and never passed off as
  a Morse entry.

## Verification status

Build, typecheck and the mocked-adapter unit tests (`backend/test/morse-store.test.ts`) pass. The live
upload is **unverified**: Walrus testnet writes were down network-wide when this landed (relay timeout and
direct fan-out node failures, reproduced with the Morse CLI and the raw SDK). The Morse SDK read path was
checked live against Sui testnet with the repo's `@mysten/sui` 3.1.2 — `morseConfig`, `SuiGrpcClient` and
`RpcPublicationReader.listPublicationsOwnedBy` returned a real, empty page. To prove a real receipt entry
once Walrus testnet recovers:

```bash
make morse-provision                                   # prints the ids; put them in deploy/.env
# restart the API with MORSE_PUBLICATION_ID and MORSE_PUBLISHER_CAP_ID set, then:
curl -fsS "$BASE/health" | jq '.morse'
# after the next Arc receipt, read it back:
curl -fsS "$BASE/api/receipts" | jq '.events[] | select(.writeback.via=="morse") | .writeback'
```

## SDK compatibility note

`@arcadiasystems/morse-sdk@0.11.0` declares peer ranges `@mysten/sui >=2.38 <2.39` and
`@mysten/walrus >=1.2.37 <1.2.38`; this workspace runs `@mysten/sui` 3.1.2 and `@mysten/walrus` 2.0.5. The
surface the SDK uses (`WalrusClient`, `writeBlobFlow.encode/executeRegister/upload`, `UserAbortError`,
gRPC clients) still exists in 2.0.5, the repo typechecks against the published SDK types, and the live
read probe above ran through it. `pnpm` reports the peer ranges as unmet; a live entry write is the
remaining check that the upload path is compatible too.
