# Console architecture

```mermaid
flowchart LR
  UI[routes + components] --> Q[react-query hooks]
  Q --> API[ApiClient]
  API --> M[mock client]
  API --> H[http client]
  H --> BE[(protocol API)]
  UI --> W[wagmi / viem]
  W --> R[(ReactiveEventRegistry)]
  UI --> S[SSE /events]
  SH[packages/shared] --> UI
  SH --> API
```

## State ownership

- **Chain** owns money and finality: agreement state, milestone state, evidence commitment + expiry, attestation verdict. The console reads it live and writes through the user's wallet.
- **Protocol API** owns the index and the evidence manifest: agreement rows, milestone detail, event timeline, attestations, Walrus clock.
- **Browser** owns plaintext: files are encrypted client-side before upload; the console never posts plaintext.

## Protocol primitives

The console is built around the five primitives, not around a payment story:

| Primitive | Owner | Rendered in |
| --- | --- | --- |
| Agreement | registry | book, agreement header, chain panel |
| Stage | registry | stage timeline, stepper, workbench |
| Evidence commitment | registry (hash), Walrus (bytes) | evidence rows, event cards, attestation payload |
| Attestation | verifier signature, registry verifies | review panel, attestation card, event cards |
| Receipt | registry events + indexer | event cards, settlement rows, chain panel |

Agreements render `milestones` from the API as an ordered, arbitrary-length stage list; nothing in the UI assumes a count or a two-party shape.

## Status vocabulary

Agreement `DRAFT → ACTIVE → COMPLETED`. Milestone `LOCKED → OPEN → SUBMITTED → PAID`, with `SUBMITTED → OPEN` on rejection. Every screen renders that vocabulary directly — no local re-naming.

## Real vs simulated

| Surface | Source |
| --- | --- |
| Chain id, block, gas price, balance | live JSON-RPC on `https://rpc.testnet.arc.io` |
| EIP-712 digest and wallet signature | `hashTypedData` + wallet |
| Registry writes | live when `VITE_ARC_REGISTRY_ADDRESS` is set, simulated until then |
| Agreement index, evidence manifest | protocol API (`http`) or the typed mock |
