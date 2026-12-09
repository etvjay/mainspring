# 0004 — Signer reads `actionSequence` from the chain, never assumes it

**Status:** accepted

## Context

`EventAttestation` carries a monotonic `actionSequence` per agreement so a replayed or stale
attestation cannot settle twice. The value must match the registry's current sequence for the
agreement at execution time. Two ways to produce it: the backend keeps its own counter, or it asks
the chain what the counter is.

## Decision

The verifier calls `nextSequence(agreementId)` immediately before signing, and passes the value it
read. The signing helper never defaults the field and never accepts a cached one.
The gas-safety multiplier lives next to it as a second guard: every write sends
`estimate * 2 + 100k` (deploy) or its per-call equivalent, because Arc's `eth_estimateGas`
under-reports this registry by ~9% and a tight gas limit produces a revert that burns the fee
without advancing state.

## Consequences

- Attestations cannot be pre-signed in a batch and replayed later; each signature is bound to the
  chain state it was produced against.
- One extra `eth_call` per attestation (~free on Arc testnet, sub-millisecond against the local
  node), in exchange for removing a whole class of replay and reorg bugs.
- If the sequence moves between read and submit (a competing verifier), the registry rejects the
  attestation with `SequenceMismatch` and the backend re-reads and re-signs; that path is covered
  by `SequenceMismatch` in `MilestoneRegistry.t.sol`.
