# 0005 — `milestoneId` is retained in the frozen schema only

**Status:** accepted

## Context

The protocol was first built against milestone agreements, and that vocabulary reached the parts of
the interface that are now frozen: the EIP-712 `EventAttestation` struct, the Walrus manifest
`schemaVersion` 1, and the on-chain event field names. The product is the **Reactive Event
Protocol**; milestone agreements are application #1, one policy among many, not the protocol's
boundary.

Renaming the frozen pieces would invalidate every signature the frontend and verifier produce, and
would silently change a frozen interface — exactly what a versioned spec exists to prevent.

## Decision

- The contract is `ReactiveEventRegistry`, the EIP-712 domain is `ReactiveEventProtocol` v1, and
  every internal noun is protocol-neutral: agreements, stages, evidence, attestations, receipts.
- `milestoneId` stays in the frozen `EventAttestation` type and in manifest `schemaVersion` 1, where
  it means **the stage identifier**. `docs/spec.md` says so explicitly.
- Anything new — routes, fields, tables, ADRs, UI copy — uses stage/evidence vocabulary. The
  Milestone* names in `packages/shared` survive as historical aliases only.

## Consequences

- The frontend and verifier keep signing the same bytes; no re-signing, no fixture churn.
- The protocol boundary is no longer implied by its own identifiers: a single-stage invoice and a
  two-stage milestone split are both just policies, proven by
  `testTwoPoliciesCoexistInOneDeployment`.
- A future `schemaVersion 2` (or an `EventAttestation` v2 type) is where a rename could land, and it
  must ship as a new version rather than an edit.
