# 0002 — One `SealClient` per principal, never shared

**Status:** accepted

## Context

`SealClient` caches the derived symmetric key for a `(package, id)` pair after the first successful
`seal_approve`. The backend decrypts on behalf of two different principals: the contractor reading
their own evidence and the verifier reading evidence to attest on it. A single process could hold a
single client and both would "work" — which is the problem: the second principal would inherit the
first principal's key without ever proving access itself.

## Decision

Every principal gets its own `SealClient`, constructed from that principal's `SuiClient` and
signer. There is no process-wide singleton, and no code path reuses a client across identities.

## Consequences

- Access control is always exercised: a removed verifier cannot keep decrypting because a stale key
  is sitting in a shared cache.
- Measured honestly: the first decrypt on a fresh client costs ~570 ms (the PTB round trip through
  `seal_approve`); a repeat decrypt on the same client is ~103 ms. Funding a new client per request
  would be wasteful, so one client lives as long as one principal does.
- Regression-tested: queuing A's decrypt and then B's on one client must fail for B. The test in
  `backend/test/guards.test.ts` pins that, so the "optimisation" cannot be reintroduced quietly.
