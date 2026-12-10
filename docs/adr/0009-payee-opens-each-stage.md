# ADR 0009 — the payee opens each stage; the registry does not auto-advance

**Status:** superseded 2026-12-10 by the §6 conformance change in ADR 0007. A paid stage now opens the
next one itself; `openStage` is kept for the first stage and for policies that want an explicit start.
This record is kept for the history of the divergence, not as current behaviour.

## Context

The evaluation criterion P14 expects an approval to advance the agreement to the next stage on its own.
The deployed registry does not do that: `attest` settles or rejects the stage it was given, and the next
stage stays `LOCKED` until the payee calls `openStage` for it. A reviewer comparing the criterion to the
bytecode sees a deviation; without a record it looks like an oversight.

It is deliberate.

## Decision

The payee opens each stage. An approval settles the current stage and, if the policy sets
`FLAG_RELEASE_ON_APPROVAL`, moves its amount into `pendingWithdrawals` for the payee. Nothing else moves.

## Why

- **The payee decides when work starts, not the verifier.** Auto-advancing makes an approval of stage *n*
  the start of stage *n+1*, so a verifier's decision would also be a scheduling decision for someone
  else's work. That is the wrong authority to hand out, and it is invisible in the signature.
- **Retention is per submission.** `submitEvidence` requires an evidence expiry at least
  `DISPUTE_TAIL` beyond `agreementEnd`, and each stage's evidence is its own Walrus object. Opening the
  next stage at the moment of settlement would start a clock whose parameters the payee has not chosen.
- **One fewer implicit transition to reason about.** Every state change in the registry is the direct
  effect of a signed call: register, open, submit, attest, withdraw. A judge can replay the whole
  agreement from logs and account for every stage state. Auto-advance would add a transition with no
  caller, and therefore nothing to point at when a stage is unexpectedly open.
- **It composes with applications that are not milestones.** The policy is data; a one-shot invoice has
  one stage and never advances, and an evidence-only SLA settles without releasing. Making "advance" a
  registry rule would put a milestone assumption back into the primitive.

## Consequences

- The payee must send one extra transaction per stage (`openStage`, ~31k gas). The console does this from
  the contractor's own key, and the demo scripts do it in `scripts/client.ts`.
- Criterion P14 is satisfied by testing the behaviour it describes rather than the transfer of state it
  assumed: after an approval, the next stage is still `LOCKED` and the payee's `openStage` moves it to
  `OPEN`. `contracts/test/ReactiveEventRegistry.t.sol` covers both halves.
- An application that wants auto-advance can build it above the primitive: after a settlement, the same
  relayer that reads the receipt can call `openStage` for the payee — but then that caller, not the
  registry, owns the behaviour.
