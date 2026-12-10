# Policies: prose compiled to a signed rubric

An agreement is written in prose. A registry settles a `bytes32`. This document describes the
thing in between: how a sentence becomes a clause a machine can check, what the compiler is allowed
to decide, and where the model is trusted and where it is not.

The one-line version: **the model proposes; the parties agree; the chain freezes; the verifier
executes a deterministic rubric.** Non-determinism is allowed while authoring a rubric. It is not
allowed while settling against one.

---

## 1. What a rubric is

A rubric is an ordered list of clauses. Each clause carries:

| Field | Meaning |
| --- | --- |
| `id` | `c1`, `c2`, … — stable, and used in every verdict |
| `source` | **The exact sentence of the agreement the clause came from.** Provenance, not decoration |
| `kind` | `mechanical`, `sourced`, `judgement` or `acceptance` (below) |
| `check` | The kind-specific content that gets evaluated |
| `threshold` | How many of the clause's own obligations must hold |
| `evidence` | Required file types (extensions) and event types |

A rubric is committed by `rubricHash` (`packages/shared/src/policy.ts`): keccak-256 over a canonical
JSON preimage with sorted keys and a domain tag (`ReactiveEventProtocol/policy-rubric/v1`). That hash
is not new to the chain — it is exactly the `policyHash` the registry already stores at
registration, which is what makes the rubric enforceable rather than advisory.

Two consequences follow from hashing the canonical form:

- **Key order does not matter.** Two services that build the same rubric in a different order commit
  to the same value.
- **Any edit after signing changes the hash.** A verifier holding a rubric recomputes its hash and
  compares it to the commitment the chain holds; a mismatch is refused before a single clause is
  evaluated. This is the property the dispute window rests on: a party cannot quietly widen or
  narrow what was agreed.

## 2. The clause taxonomy

### `mechanical` — arithmetic over a named value

```json
{ "predicate": { "path": "metrics.testsPassing", "op": ">=", "value": 40 } }
```

The value is read from the decrypted evidence manifest by dotted path. Operators are deliberately
few: `<`, `<=`, `==`, `!=`, `>=`, `>`, `includes`, `exists`, `not-empty`. An unknown operator, a
missing value, or a value that cannot be read as a number **fails**. A rubric the verifier cannot
evaluate must never settle a stage.

Settled by: arithmetic. No judgement, no model, no clock.

### `sourced` — a fact a third party signed

```json
{
  "eventType": "release.published",
  "sourceId": "github:etvjay/mainspring",
  "assert": [
    { "path": "repository", "op": "==", "value": "etvjay/mainspring" },
    { "path": "tag", "op": "includes", "value": "v1.4.0" },
    { "path": "workflowConclusion", "op": "==", "value": "success" }
  ]
}
```

The stage must deliver a `SourcedEnvelope` (an event with `sourceKind: webhook`) from the named
producer. Before any claim in it is read, the verifier:

1. recomputes the event's commitment from its own identity and claims, and refuses a body that does
   not match it;
2. looks the producer up in a **closed** list of trusted producers and their shared secrets — a
   producer with no entry is not a source;
3. recomputes the HMAC-SHA256 proof over the canonical preimage and compares it in constant time.

Only then are the `assert` predicates evaluated against the claims. **An event whose proof does not
verify fails the clause closed**: it is treated as absent, never as true. That is the difference
between "the payee says a release exists" and "the release exists".

Settled by: the producer's signature. No live GitHub account is needed — the test signs webhook
payloads with an HMAC and the verifier recomputes it, which is what a real webhook does.

### `judgement` — a quote per named risk

```json
{
  "question": "Do the handover notes address each named risk?",
  "bar": "One verbatim quote from the notes per named risk.",
  "risks": ["vendor lock-in", "migration downtime", "secret rotation"]
}
```

The rubric freezes the question, the bar and the list of risks **before work begins**. At settlement
the evidence declares one citation per risk — the risk, a quote, and the location it came from — and
the verifier re-finds the quote at that location in the evidence. A quote that is not literally
present is not a citation, however well-intentioned. A risk with no verifiable quote fails the
clause, and the verdict names which risks went unanswered.

Note what this does and does not do. The verifier decides *presence and provenance*, not
*persuasiveness*. Whether a quote actually addresses the risk is a human or model judgement — and it
is performed while authoring or submitting, never at settlement, and it is frozen into the signed
rubric and the sealed evidence.

Settled by: the cited passage. Deterministically, given the evidence.

### `acceptance` — the parties' own sign-off

```json
{ "by": "client" }
```

Nothing to check. The clause passes only when an acceptance record for that party exists in the
evidence. **Absent acceptance is a failure, not a pass** — silence never settles a stage.

Settled by: the parties.

## 3. What the compiler may and may not infer

`POST /api/policies/compile` takes the agreement prose (and optional attachments) and returns a
proposal: clauses with per-clause provenance, a `policyHash`, a `clarify` list and a `refused` list.
The compiler is a seam (`PolicyCompiler` in `backend/src/policy/compile.ts`). Two implementations
ship:

- `DeterministicCompiler` (`deterministic-stub/1`), rule-based, no network, and the one the tests and
  the testnet proof run on. It understands the shapes it was built for and asks a question rather
  than guessing at anything else.
- `OpenAiCompatibleCompiler` (`model:<name>`), used only when `POLICY_COMPILER_API_KEY` and
  `POLICY_COMPILER_MODEL` are set.

**Neither is trusted.** Every proposal passes a gate the compiler cannot reach:

| The compiler may | The compiler may not |
| --- | --- |
| Choose which sentences become clauses | Invent a sentence — an ungrounded `source` is refused, not repaired |
| Classify a clause into one of the four kinds | Choose a kind its `check` does not support — the taxonomy is validated |
| Propose the thresholds, risks and assertions | Emit a rubric while any sentence is ambiguous — it must ask instead |
| Ask a clarifying question about a sentence | Drop an obligation and still return a rubric — the run is refused |

Two failure modes are worth stating plainly:

- **Ungrounded clause → the whole run is refused.** A rubric that silently omitted a clause its
  agreement contains would settle a *smaller* agreement than the parties made. Worse than no rubric.
- **Ambiguous prose → `clarify`, never a guess.** "Satisfactory", "reasonable", "timely" and similar
  wording becomes a question the parties answer before signing. The response has no `policyHash`
  until those answers come back through a recompile.

Every `CompileResult` also reports `uncovered`: sentences no clause claims. That is not an error —
not every sentence is a check — but it is the list a careful reader should look at before signing.

### 3.1 The schema is enforced in code

`backend/src/policy/schema.ts` is the single validator. It is run on the deterministic stub's output
and on the model's, so there is one definition of a valid proposal, not a prompt and a hope. A clause
is refused when:

| Defect | Example |
| --- | --- |
| Unknown kind | `"kind": "vibes"` |
| Missing source | no `source` field |
| Source not a verbatim sentence of the agreement | a paraphrased or invented sentence |
| Threshold outside the bounds its kind settles | `threshold: 2` on a `mechanical` clause |
| Check reads a value the evidence cannot supply | `metrics.timeMachines`, a non-numeric `>=`, a nested claims path |
| Duplicate or malformed clause id | two `c1`s |

Absent optional fields are canonicalised, not guessed: an absent `id` is assigned from the clause's
position, an absent threshold is the clause's own default (one obligation, or one per named risk for
a `judgement`), and absent evidence means no required files or events. None of those adds a fact the
agreement did not state.

A model reply gets **one repair attempt**: the validation errors are quoted back to it in the next
turn. A second failure returns a proposal carrying `errors`, and the gate refuses the whole compile
with no `policyHash`. A reply wrapped in a markdown fence, or preceded by a sentence of preamble, is
unwrapped before parsing; a reply that is not JSON is a refusal, never an empty rubric.

### 3.2 Ambiguity has a shape

A `clarify` item carries the sentence, the exact `phrase` inside it that admits more than one
reading, and one question. A question about a phrase the sentence does not contain is refused, as is
a question that does not quote that phrase. When any `clarify` item survives, the status is
`needs_clarification` and the response has no `policyHash`: a rubric with an open question is not
signable.

### 3.3 The writing discipline

Every human-facing string the compiler generates (a judgement question, an acceptance bar, a
clarifying question, a refusal reason) is checked by `backend/src/policy/wording.ts` and asserted in
the tests: no hedging or filler, no vague qualifiers, no anonymous actors such as "the system" or
"the parties", no em dashes, one idea per sentence, no marketing adjectives. A quoted phrase is
exempt, because asking what "reasonable" means is the point. The same rules are sections 5 and 6 of
the system prompt, so the model is told what the gate enforces.

### 3.4 The renderer

`renderRubric(rubric, { agreementId, compiler, model })` in `packages/shared/src/rubric.ts` returns:

- `markdown`: a document a person can read and sign. The header names the agreement, the rubric hash,
  the compiler and the model; each clause shows its id, the sentence it came from quoted verbatim,
  what settles it, the threshold and the evidence required.
- `digest`: a line-oriented plain-text form used as the signature preimage, with no timestamps and no
  locale-dependent formatting.
- `digestHash`: keccak-256 of the digest, so a signature over the text also binds its hash.

Same rubric and context produce byte-identical output. `POST /api/policies/compile` returns
`rendered` when the caller supplies an `agreementId` (a 32-byte hex string); without one there is no
agreement to name, so no document is produced.

### 3.5 Which compiler is live

`GET /health` reports `compiler: { id, kind, model }`. `kind` is `model` when
`POLICY_COMPILER_API_KEY` and `POLICY_COMPILER_MODEL` are both set, and `deterministic` otherwise.
The model id is reported exactly as configured, slash and case included. A 404 from the endpoint is
reported as a wrong model id, with the id in the message. The key and the base URL are never
returned.

## 4. Where the model's output is and is not trusted

| Stage | Model involvement | Why it is safe |
| --- | --- | --- |
| Compiling prose → clauses | Allowed and expected | Output is a proposal gated by grounding, classification and ambiguity; the parties sign the result |
| Choosing citations for a judgement clause | May assist while assembling evidence | Every quote is re-found verbatim in the evidence at settlement |
| **Deciding a verdict** | **None** | `evaluateRubric` is a pure function of (rubric, evidence, secrets) |

The chain never sees the model. What the chain sees is one EIP-712 `EventAttestation` whose
`policyHash` is the rubric's hash. The model's effect on an outcome is limited to what it authored
*before* the rubric was signed.

## 5. Per-clause verdicts and the chain record

The chain record does not change. One attestation signature, the frozen `EventAttestation` struct,
exactly as before — `packages/shared/src/eip712.ts` and `contracts/src/ReactiveEventRegistry.sol`
are untouched.

The per-clause detail lives in a **sealed verdict document** (`VerdictDocument`):

```json
{
  "schemaVersion": 1,
  "agreementId": "0x…",
  "milestoneId": 0,
  "policyHash": "0x…",
  "rubricHash": "0x…",
  "model": "deterministic-stub/1",
  "evaluatedAt": "…",
  "approved": false,
  "clauses": [
    { "clauseId": "c1", "kind": "sourced", "verdict": "PASS", "met": 1, "threshold": 1, "reason": "…" },
    { "clauseId": "c2", "kind": "judgement", "verdict": "FAIL", "met": 1, "threshold": 3,
      "reason": "no verifiable quote for: migration downtime, secret rotation",
      "citations": [{ "risk": "vendor lock-in", "quote": "…", "location": "deliverables[0]#0-84" }],
      "unaddressedRisks": ["migration downtime", "secret rotation"] }
  ]
}
```

Its hash (`verdictDocumentHash`, domain-tagged, over the document's own fields) is returned by
`POST …/evaluate` alongside `rubricHash` and the model identifier. A reader can recompute the hash
from the document and check it against what was published; nothing in it depends on trusting this
service.

## 6. Honest limits

These are the limits of the design, not of the implementation, and they are the reason the protocol
has a dispute window at all.

- **A judgement clause can be wrong.** The verifier proves a quote exists where the evidence says it
  does; it cannot prove the quote is a good answer to the question. The protections are the frozen
  rubric (the question, bar and risks were signed before work began), the citations (each is
  located, so a dispute is about specific words), the sealed evidence (the quote was committed
  before evaluation) and the dispute window.
- **A `sourced` clause is only as good as its producer.** The verifier trusts a closed list of
  producer secrets. If a producer's secret leaks, that producer's events can be forged. The
  mitigation is scope: a producer id names one repository or one system, and a secret for one
  cannot produce an event for another inside the rubric.
- **The compiler is a reader, not a lawyer.** It can classify a sentence wrongly. The refusal and
  clarification paths exist to make that visible *before* signing; nothing makes it impossible.
  Review the `uncovered` list.
- **`acceptance` clauses are a human switch.** The protocol can record that a party accepted; it
  cannot make the acceptance wise.
- **The compiler is unproven against a live model here.** No model key was available in this build,
  so `OpenAiCompatibleCompiler` is implemented behind the same interface and gated identically, but
  it was not exercised against a live endpoint. The deterministic compiler, the gate, the evaluator
  and the on-chain settlement are all proven; live compilation is not.
- **Only two clause kinds are proven end to end on chain** (`sourced` and `judgement`).
  `mechanical` and `acceptance` are covered by unit tests and share the same evaluation path, but
  the testnet agreement exercised the first two.

## 7. Reproducing

```bash
pnpm --filter @mainspring/backend exec vitest run test/policy.test.ts   # 20 tests
pnpm --filter @mainspring/shared test                                   # 13 rubric tests
```

The proof on Arc testnet (`backend/scripts/prove-policy.ts`) compiles a real two-clause agreement,
registers it with the compiled `policyHash`, uploads evidence containing a signed webhook and one
citation per risk, and settles it through a sourced clause and a judgement clause.
