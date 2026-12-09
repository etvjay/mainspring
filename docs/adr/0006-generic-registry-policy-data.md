# 0006 — The registry is generic: the policy travels as registration data

**Status:** accepted

## Context

The first registry baked the application into the protocol: a fixed milestone count, a uniform
`amountPerMilestone`, a `contractor` role and an unconditional "approval pays". That made the
milestone split-payment flow the protocol's identity — an SLA or a one-shot invoice would have
needed a new deployment, and a deploy costs ~0.025 USDC plus everyone's integration work.

## Decision

`registerAgreement(agreementId, payee, verifier, policy)` takes the policy as data:

```
Policy { bytes32 policyHash; uint32 policyVersion; uint32 termEpochs;
         uint64 agreementEnd; uint8 flags; uint256[] amounts; }
```

- `amounts.length` is the stage count and `amounts[i]` is stage `i`'s escrow. No count limit is
  assumed beyond a sanity cap (`MAX_STAGES = 64`), and amounts need not be equal.
- `FLAG_RELEASE_ON_APPROVAL` decides whether an APPROVE releases that stage's amount or only records
  the decision (SETTLED with no payout).
- `policyHash` + `policyVersion` are what the attestation commits to, so the off-chain rule that
  produced a decision is pinned in the signed payload.
- Roles are reduced to what escrow actually needs: a payer (the caller), a payee and a verifier.

## Consequences

- One deployment serves every agreement shape: `testTwoPoliciesCoexistInOneDeployment` settles a
  two-stage split payment and a single-stage invoice side by side, and
  `testPolicyWithoutReleaseRecordsWithoutPaying` proves approval can record without moving money.
- Registration gas rose with the dynamic array (215,444 → 262,146 for two stages) — the price of
  not hard-coding the shape.
- The application's semantics now live in the rule document and the policy commitment, which is
  where a protocol consumer (or an auditor) should look for them.
