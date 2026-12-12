# The juror: natural-language clauses, graded verdicts

Some clauses cannot be compiled into a predicate. "20 tubers of normal marketable size", "a website
good enough to launch", "did the agent do the task well" are the agreement. For those, the decision
*is* natural-language reasoning over the evidence — so the service runs a juror instead of a rule
engine, and settles a **fraction** of the milestone rather than a boolean.

The juror lives in `backend/src/juror/` and is reached through
`POST /api/agreements/:id/milestones/:m/adjudicate`. It never signs, never writes to a chain and never
moves money: it returns a verdict and the exact payload the verifier's own key signs.

## The verdict

```json
{
  "decision": "release_full | release_partial | reject",
  "releaseBps": 0,
  "rationale": "…",
  "citations": [{ "evidenceRef": "attachment:delivery.txt", "excerpt": "…" }],
  "confidence": 0.0,
  "model": "model:…",
  "modelVersion": "…",
  "promptVersion": "juror/1",
  "adjudicatedAt": "2026-12-12T06:00:00.000Z"
}
```

| Field | Meaning |
|---|---|
| `decision` | `release_full` every material requirement met; `release_partial` some met; `reject` none met or the evidence is insufficient. |
| `releaseBps` | Basis points released: 10000 full, 1..9999 partial, 0 reject. |
| `rationale` | What the evidence satisfies and what it does not. On a refusal: "insufficient evidence: …". |
| `citations` | One or more `{evidenceRef, excerpt}`; the excerpt is copied verbatim from that item's text. |
| `confidence` | The juror's confidence in *this verdict*, 0..1. |
| `model`, `modelVersion` | The configured model id and the id the endpoint reported serving. Stamped by the service, never by the model. |
| `promptVersion` | `PROMPT_VERSION` in `prompt.ts`. Bumped with any change to the prompt. |
| `adjudicatedAt` | Server clock at the verdict. |

## Grounding invariants

A model reply is a proposal. **`verdict.ts` refuses it** unless all of these hold. A refusal becomes
`reject` at 0 bps with the reason `insufficient evidence` — never a guessed release.

1. **Schema.** Exactly `decision`, `releaseBps`, `rationale`, `citations`, `confidence`. An unknown
   field, a missing field, a non-integer `releaseBps` or a `confidence` outside 0..1 is malformed.
2. **Decision arithmetic.** `release_full` requires 10000, `reject` requires 0, `release_partial`
   requires 1..9999. A model that says `release_full` and 9500 has contradicted itself and is refused,
   not reinterpreted.
3. **Citation grounding.** Every `evidenceRef` must be one of the items the juror was shown. Every
   `excerpt` must be literally present in that item's text (whitespace-insensitive). A citation that
   fails is discarded; at least one verified **text** citation must survive — a URL is a pointer, not
   evidence.
4. **One repair, then refusal.** A reply that fails the gate gets exactly one retry with its own
   defects quoted back. A second failure is refused. There is no sampling loop.
5. **An outage is not a verdict.** An unreachable or 404 model is a `502`, never a `reject`, because a
   rejection settles the milestone at 0 bps for a reason nobody can appeal.

Every refusal is recorded in `grounding.problems` beside the verdict, so a reader can see the refusal
was earned.

## Attestation mapping

The mapping is total and deterministic:

| decision | EIP-712 struct | `action` | `releaseBps` |
|---|---|---|---|
| `release_full` | `GradedEventAttestation` | `APPROVE` (1) | 10000 |
| `release_partial` | `GradedEventAttestation` | `APPROVE` (1) | the verdict's number, 1..9999 |
| `reject` | `GradedEventAttestation` | `REJECT` (2) | 0 |

`GradedEventAttestation` is the v1.1 `EventAttestation` plus two fields:

```
GradedEventAttestation(bytes32 eventId,bytes32 agreementId,uint32 milestoneId,uint8 action,
  bytes32 evidenceHash,bytes32 policyHash,uint32 policyVersion,uint64 actionSequence,
  uint64 deadline,uint16 releaseBps,bytes32 verdictHash)
```

`releaseBps` and `verdictHash` are **inside** the signed struct on purpose. A signature covering only
the boolean action could be replayed with a different fraction — a `release_full` attestation
submitted as 0 bps, or a 4000 bps one as 10000. `verdictHash` is `keccak256` of the committed
reasoning artifact, so the rationale that produced a fraction is recoverable after the money moves.

`GRADED_ATTESTATION_TYPEHASH` is pinned in `juror/attest.ts`. **The graded registry does not exist
yet**: `main`'s `ReactiveEventRegistry` has no `attestGraded` and no `releaseBps`. Until that lands,
the route also returns `baseTypedData` — the frozen v1.1 struct over the same nine base fields, the
same shape `/evaluate` returns and a v1.1 registry accepts.

## Request and response

```http
POST /api/agreements/:id/milestones/:m/adjudicate          (verifier token)
POST /api/agreements/:id/milestones/:m/adjudicate?appeal=1 (verifier token)
```

```json
{
  "clause": "The payee delivers at least 20 tubers of normal marketable size.",
  "gradingScale": "Release in proportion to the tubers actually delivered.",
  "context": "Second milestone of a three-milestone farming agreement.",
  "evidence": [{ "ref": "attachment:delivery.txt", "text": "…", "mime": "text/plain" }]
}
```

The milestone must be `SUBMITTED` (stage state 3). The committed evidence manifest is decrypted and
checked against its Arc commitment — the same read `/evaluate` performs — and evidence refs are
resolved against it:

| ref | text |
|---|---|
| `manifest` | the decrypted manifest, JSON, rendered by the service |
| `metric:<key>` | a manifest metric, stringified by the service |
| `deliverable:<index>` | a manifest deliverable, by index |
| `attachment:<name>` | an attachment the manifest names; **its text is supplied by the caller** and reported as `source: "supplied"` |

A ref outside that set is refused with `422`. The v1 manifest carries attachment *names*, not bodies,
so an attachment excerpt proves the text was in what the juror was shown, not that the blob says it —
the response labels the difference.

The response mirrors `/evaluate`:

```json
{
  "milestoneId": 2,
  "verdict": { … },
  "grounding": { "status": "grounded", "problems": [], "attempts": 1 },
  "content": { "json": "…", "hash": "0x…", "contentType": "application/json" },
  "attestationPayload": { "*": "base fields + releaseBps + verdictHash" },
  "typedData": { "domain": "…", "types": "…", "primaryType": "GradedEventAttestation", "message": "…", "digest": "0x…" },
  "baseTypedData": { "primaryType": "EventAttestation", "digest": "0x…" },
  "expectedSigner": "0x…",
  "sign": { "network": "arc-testnet", "chainId": 5042002, "to": "0x…" }
}
```

`content.hash` is `keccak256` of `content.json` — the canonical (sorted-key, fractional-number-allowed)
JSON of the input fingerprint, verdict and grounding report. Store the bytes (the Morse evidence path
holds binary entries), and put the hash in `verdictHash`; the reasoning then travels with the money.

## The appeal seam

`?appeal=1` runs a second adjudication with `strict: true` — the same clause, a conservative addendum
to the prompt that requires each requirement to be quoted on its own and prefers the lower release.
`JUROR_APPEAL_MODEL` names a second model for that pass; with none set the same model re-reads under
the strict prompt. The response then carries both:

```json
{ "verdict": {…}, "appeal": { "verdict": {…}, "disagrees": true } }
```

`attestationPayload` / `typedData` describe the **primary** verdict. Only one of the two verdicts can
be attested for the event id in the response; nothing here decides which. That arbitration — who
resolves a disagreement, and what a split does to the escrow — is deliberately unbuilt.

## Configuration

| Variable | Meaning |
|---|---|
| `JUROR_API_KEY` / `JUROR_BASE_URL` / `JUROR_MODEL` | Override for the juror. Fall back to `POLICY_COMPILER_*`. |
| `JUROR_APPEAL_MODEL` | Optional second model for the strict appeal pass. |

Temperature is pinned at 0; `response_format` is `json_object`. `/health` reports
`juror: { configured, model, promptVersion, appealModel }` — never the key or the base URL. With no
key and no model the route answers `503` naming the variables to set.

## Not built

- Arbitration between a primary and an appeal verdict.
- Fetching attachment bodies from their blobs (the v1 manifest does not carry per-attachment blob ids).
- The graded contract itself (`attestGraded`, partial release), which is a separate change.
