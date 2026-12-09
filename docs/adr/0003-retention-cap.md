# 0003 — Cap retention at 53 Walrus epochs and enforce the dispute tail

**Status:** accepted

## Context

Walrus storage is paid up front for a fixed number of epochs. Evidence that silently expires before
a dispute can be arbitrated is worthless, and evidence written for an arbitrarily long term makes
per-milestone cost unpredictable and can hit the network's maximum.

## Decision

- Agreement terms are capped at **53 epochs** (≈742 days mainnet). `RETENTION.maxTermEpochs` in
  `@milestone/shared` is the single source of truth, and `MilestoneRegistry` rejects a registration
  beyond it.
- A milestone submission must declare an expiry at least **30 days after the agreement ends**
  (the dispute tail). The registry rejects shorter declarations on chain, so a misbehaving backend
  cannot under-buy retention.
- Retention is bought at write time; there is no renewal cron. Renewal is documented as a protocol
  extension, not implemented here.

## Consequences

- Every epoch the protocol spends is spent deliberately, and the cost per milestone is bounded.
- A protocol that needs longer-lived evidence must add an explicit renewal transaction (paying for
  blobs before `endEpoch`), which is a product decision, not a background job.
- The demo's first blob was bought for epochs 606→659 with `endEpoch` 611 on the receipt blob,
  matching the cap and the tail rule.
