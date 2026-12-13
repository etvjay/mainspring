# Mainspring

**Mainspring** is the product; **Reactive Event Protocol** is the formal name of the protocol it
implements, and the deployed EIP-712 domain is `ReactiveEventProtocol` v1. Those three names are
deliberately different things — the product can be rebranded without touching signed bytes — so do
not "fix" any of them to match the others. The protocol definition lives in
[docs/spec.md](docs/spec.md) and the naming history in
[docs/adr/0005-milestone-naming.md](docs/adr/0005-milestone-naming.md).

Mainspring runs the Reactive Event Protocol: private agreements whose stages advance on verifiable evidence,
settled in USDC on **Arc**, evidenced on **Walrus**, encrypted with **Seal**. Spec v0.2 is frozen in
[docs/spec.md](docs/spec.md); flows and the protocol/application split are in
[docs/architecture.md](docs/architecture.md).

Deployed registries: **`0x1ec189ca82232dd60c6f4bb44d7d331db1a5b7b7`** on Arc mainnet (chainId 5042)
and **`0x2d5fc950ebf9979e45cda6207af471df22c26089`** on Arc testnet (chainId 5042002), both
`ReactiveEventRegistry`, EIP-712 domain `ReactiveEventProtocol` v1. Mainnet is not a testnet fork: the
same bytecode, the same countersignature and graded settlement. What each leg runs on, the exact env for
a mainnet service and the two remaining Seal items are in [docs/MAINNET.md](docs/MAINNET.md).

Two-stage milestone split payments and a single-stage invoice have both settled against it, and the spec §6 conformance
(rejection reopens, payment opens the next stage, completion is observable) is proved on chain.
Previous deployment: `0xe061688ea455d9b13801f7b52b99407d9514ad62` (v1.1).

Milestone agreements are application #1 on the protocol, and the `milestoneId` field name is
frozen in the attestation and manifest schemas: it means the stage identifier.

## Layout

```
contracts/            Foundry project, solc 0.8.28 pinned (ReactiveEventRegistry + 43 tests)
packages/shared/      chain constants, EIP-712 types, events, generated ABIs, retention limits
backend/              HTTP API, Arc/Seal/Walrus clients, verifier rules, stores, migrations
web/                  @mainspring/site — the Astro 5 + Tailwind v4 landing page (static, no API)
legacy/frontend/      @mainspring/console, archived: the React console, no longer built or linted
  scripts/            seed, demo (two stages), demo:invoice (one stage), deploy-arc, migrate, check-domain
  test/               rules, store, guard unit tests + Postgres integration suite
infra/                docker-compose Postgres + Makefile
docs/                 spec, architecture, ADRs, POLICY.md (prose → signed rubric)
```

## Requirements

- Node 24.22+ (`.nvmrc`), pnpm 12.11.2 (`packageManager`)
- Foundry (`forge`) for the contracts package
- Docker + compose only for the Postgres path

## Install and verify

```bash
pnpm install
pnpm -w build
pnpm -w typecheck
pnpm -w test          # shared 55 + backend 94 (4 Postgres tests skip without DATABASE_URL)
pnpm -w lint          # biome over backend/packages/scripts
pnpm -w contracts:test   # cd contracts && forge fmt --check && forge test -vvv
```

With a database:

```bash
cd infra && cp .env.example .env && make db-up
make migrate DATABASE_URL=postgres://milestone:milestone@localhost:5432/milestone
make integration DATABASE_URL=postgres://milestone:milestone@localhost:5432/milestone
```

## Run

```bash
cp .env.example .env      # optional; every value has a default
pnpm seed                 # writes data/keys.json and funds the actors on Arc
pnpm demo                 # two stages: approve one, reject one, withdraw
pnpm demo:invoice         # one-shot invoice that settles in full, plus a record-only policy
pnpm dev                  # API on :4000, GET /api/docs for the route table
```

## Site

`web/` is `@mainspring/site`: the static landing page. Astro 5 with Tailwind v4 `@theme` tokens,
GSAP 3.14 + ScrollTrigger, Splitting.js and Lenis 1.3 for the motion, and a 2D canvas dot-matrix
hemisphere as the hero backdrop. Copy lives in `src/content/copy.ts`; the reveal engine is
`src/scripts/motion.ts`.

```bash
cd web && pnpm install && pnpm build     # static dist/ — no server, no API, no keys
pnpm dev:site                            # http://localhost:4321
```

`web/` carries its own `pnpm-lock.yaml` and is its own workspace root, so the protocol's `pnpm -w`
gates and its `pnpm audit` never see the site's dependency tree. CI builds it in the `site` job.

## Archived console

`legacy/frontend/` holds the React 19 + Vite console that used to live at `frontend/`. It is kept for
its history and its transaction-signing code, but it is out of the pnpm workspace, out of the biome and
TypeScript configs, and out of CI — it no longer builds or lints. It reads the API (GET is open) and
signs every party transaction itself; the service never holds an Arc key.

## Deploy the registry

```bash
DEPLOYER_KEY_FILE=../.key pnpm deploy:arc            # writes data/deployment.json
node backend/scripts/check-domain.ts                  # asserts the onchain domainSeparator
```

The deploy script estimates gas and sends `estimate * 2 + 100k`; Arc's `eth_estimateGas`
under-reports this registry by ~9% (1,137,527 estimated vs 1,242,951 used on the first build,
1,335,512 used once the policy data became dynamic).

## Verification and security gates

The deployed bytecode is **source-verified**: Sourcify reports `exact_match` for creation and
runtime, and the Arc explorer mirrors it (`is_verified: true`, solc `v0.8.28+commit.7893614a`,
optimizer on, 200 runs). The deployed interface differs from the spec prose in ten documented ways —
see [ADR 0007](docs/adr/0007-interface-v1.1.md), which also states that the deployed bytecode is the
normative interface and the prose is descriptive where they diverge.

```bash
make verify   # contracts fmt+test, lint, typecheck, test, build
make audit    # slither, semgrep, gitleaks, pnpm audit, licences, pins, coverage
```

`backend/test/deployed.test.ts` reads `ATTESTATION_TYPEHASH()`, `domainSeparator()` and the
retention bounds from the live contract and compares them to the source constants, so a rebuild
cannot drift from what is deployed without failing a test.

**What is public on Arc.** Arc is a public EVM chain and the registry hides nothing on it: anyone with a
block explorer can read the payer, payee, verifier and registry addresses; the per-stage USDC amounts
and every withdrawal; the policy hash and policy version; each evidence commitment
(`keccak256(manifest)`); the action sequence; the deadlines; and every transaction hash. What is private
is the manifest's *contents* — evidence is sealed with Seal and stored on Walrus as ciphertext, and only
a party the policy authorizes can decrypt it. The commitment proves the evidence existed without
publishing it: that is the whole privacy claim, and the archived console states the same on `/chain` and
on every agreement page.

## Policies: prose to a signed rubric

A policy can be written as prose and compiled into a rubric of checkable clauses — `mechanical`
(arithmetic), `sourced` (a signed external event), `judgement` (a verbatim quote per named risk) and
`acceptance` (the parties' own sign-off). The rubric's canonical hash **is** the `policyHash` the
registry stores, so a verifier can prove it settled the rubric the parties signed.

```bash
curl -X POST localhost:4000/api/policies/compile -H 'content-type: application/json' \
  -d '{"agreement":"The client releases payment when v1.4.0 ships in etvjay/mainspring with a green workflow."}'
```

The compiler proposes; a schema and grounding gate it cannot reach decide. A clause citing a sentence
the agreement does not contain, reading a value the evidence cannot supply, or carrying a threshold
its kind cannot settle is refused, and the compile returns no `policyHash`. Ambiguous prose produces
a `clarify` question that quotes the phrase at issue rather than a guess. Supply an `agreementId` and
the response also carries `rendered`: a markdown rubric a person can read and sign, plus a stable
plain-text digest for the signature preimage. `/health` reports which compiler is active.

The model is configured at runtime (`POLICY_COMPILER_API_KEY`, `POLICY_COMPILER_BASE_URL`,
`POLICY_COMPILER_MODEL`); with no key the deterministic compiler runs and the API says so. Full
taxonomy, schema, trust boundaries and honest limits: [docs/POLICY.md](docs/POLICY.md).

## HTTP API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | liveness, subscriber cursors, lag, error count, and `chainLogs` — the last block range the RPC refused, with its bounds |
| GET | `/api/agreements` | agreements with stage states |
| POST | `/api/policies/compile` | compile agreement prose into a policy rubric: clauses with the exact sentence each came from, `policyHash`, `clarify` for ambiguous prose, `refused` for clauses that fail the schema or grounding gate, and with `agreementId` a rendered markdown rubric plus its digest. Nothing is signed |
| POST | `/api/agreements/draft` | create the Seal policy and return the registration artifacts + `AgreementTerms` typed data; nothing is sent. Supply `rubric` to register a compiled policy: its hash becomes `policyHash` |
| POST | `/api/agreements` | deprecated alias of `/draft` (same body, `legacy` flag in the response) |
| GET | `/api/agreements/:id` | one agreement: policy, stages, evidence |
| POST | `/api/evidence/upload` | seal → Walrus → return `{blobIds, evidenceHash, evidenceExpiresAt}` for the payee to commit |
| POST | `/api/milestones/:id/commit` | record the payee's `submitEvidence` tx (`:id` = `<agreementId>:<stage>`) |
| POST | `/api/agreements/:id/milestones/:m/evaluate` | decrypt → evaluate → return per-clause verdicts, the sealed verdict document hash, and the exact attestation payload |
| GET | `/api/walrus/clock` | Walrus epoch clock: epoch, bounds, seconds left, retention limits |
| GET | `/api/receipts` | append-only receipt chain (head, count, entries) |
| GET | `/api/receipts/:eventId` | one receipt by Arc eventId |
| GET | `/api/events` | SSE stream: agreement, receipt, sui, receipt-written |

The `:m` in a milestone path is the stage identifier; the field name is frozen by spec v0.2.

## Arc RPC gotchas

Signing locally means *you* populate the transaction. Arc's `eth_fillTransaction` simulates without the
caller, so a fill-based path sees `msg.sender == address(0)` and the registry reverts `NotPayee()`
(`0x56cab67b`) before anything is signed. Always set an explicit `gas` on registry writes; details and
the selector table are in [docs/arc-rpc-gotchas.md](docs/arc-rpc-gotchas.md).

## Signing model: the service signs nothing

Every signature belongs to the party whose decision it is. The service holds **no Arc key**:

| Step | Who signs | What the service does |
| --- | --- | --- |
| Register + fund escrow | the payer's wallet (`approve` + `registerAgreement`) | `POST /api/agreements/draft` creates the Seal policy and returns the registration artifacts and the `AgreementTerms` typed data |
| Open a stage, submit evidence, withdraw | the payee's wallet | `POST /api/evidence/upload` seals the bytes and publishes the ciphertext to Walrus, returning the commitment to sign |
| Attest approve/reject | the verifier's wallet | `POST /api/agreements/:id/milestones/:m/evaluate` decrypts, runs the rule and returns the exact `EventAttestation` payload and digest |

The write side can also run with no operator at all: [`.github/workflows/verify.yml`](.github/workflows/verify.yml)
runs the tests, commits their evidence and attests, with the keys held as repository secrets. Read
[docs/AUTOMATED-VERIFIER.md](docs/AUTOMATED-VERIFIER.md) before trusting it — it states plainly which key
is a single point of trust.

The API learns what happened from chain logs (it indexes `AgreementRegistered`, `StageOpened`,
`EvidenceSubmitted`, `ExecutionReceipt` and `Withdrawal`), so no route can produce a signature that the
chain would not otherwise see. Removed for good, not token-gated: `/sign`, `/open`, `/verify`,
`/simulate`, `/decision`, `/withdraw`.

## Auth: tokens narrow what a caller can reach

| Token env | May call |
| --- | --- |
| `API_TOKEN_PARTY` | `POST /api/agreements/draft`, `POST /api/evidence/upload`, `POST /api/milestones/:id/commit` |
| `API_TOKEN_VERIFIER` | `POST /api/agreements/:id/milestones/:m/evaluate` |
| `API_TOKEN_DEMO` + `DEMO_AGREEMENT_ID` | evidence upload and commit, for that one agreement only, rate limited per IP (`DEMO_RATE_LIMIT`, default 12/min) |
| `API_TOKEN` | development only: grants both real roles |

`GET` requests are open. Wrong role: `403 {"error":"this route needs the verifier token"}`. Missing
token: `401`. The demo token is public by design (the archived console shipped it so a judge could run the
flow) and disposable: it cannot register, withdraw or reach a verifier route, it is pinned to one
sandbox agreement, and every use logs a line with `"demo":true`. Two spend guards still run on the
service side of a draft: escrow of at most 5 USDC per agreement and never more than the payer's
on-chain balance; the client-side withdrawal preflight uses the same 10 USDC cap.

```bash
API_TOKEN_PARTY=$(openssl rand -hex 16) API_TOKEN_VERIFIER=$(openssl rand -hex 16) PORT=4000 pnpm dev
curl -X POST localhost:4000/api/agreements/draft -H "x-api-token: $API_TOKEN_PARTY" ...
```

Every request is logged as one JSON line (method, path, status, caller, mutation), so "who triggered
that attestation" is answerable after the fact.

## Operational notes

- **Seal**: one policy package serves every agreement; each agreement gets its own policy object
  (`seal_approve` asserts `id == agreement commitment` **and** membership). One `SealClient` per
  principal, always ([ADR 0002](docs/adr/0002-sealclient-per-principal.md)).
- **Retention**: bought at write time, capped at 53 Walrus epochs (≈742 days); evidence must expire
  at least 30 days after the agreement ends ([ADR 0003](docs/adr/0003-retention-cap.md)).
- **Replay**: the verifier reads `actionSequence` from the chain before signing
  ([ADR 0004](docs/adr/0004-action-sequence.md)).
- **Policy is data** ([ADR 0006](docs/adr/0006-generic-registry-policy-data.md)): stage count,
  per-stage amounts and `FLAG_RELEASE_ON_APPROVAL` come from registration, so an SLA or invoice
  needs no redeploy.
- **Unattended attestation**: runs from CI, idempotent on stage state, refused when the chain's policy
  hash or version differs from the one the run declares. See
  [docs/AUTOMATED-VERIFIER.md](docs/AUTOMATED-VERIFIER.md).
- Testnet only. Keys live outside the repo (`DEPLOYER_KEY_FILE`, `SUI_KEY_FILE`) and
  `data/keys.json` is git-ignored.
