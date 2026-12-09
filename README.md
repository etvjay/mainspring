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

Deployed registry: **`ReactiveEventRegistry` at `0xe061688ea455d9b13801f7b52b99407d9514ad62`** on
Arc testnet (chainId 5042002), EIP-712 domain `ReactiveEventProtocol` v1. Two-stage milestone
split payments and a single-stage invoice have both settled against it.

Milestone agreements are application #1 on the protocol, and the `milestoneId` field name is
frozen in the attestation and manifest schemas: it means the stage identifier.

## Layout

```
contracts/            Foundry project, solc 0.8.28 pinned (ReactiveEventRegistry + 38 tests)
packages/shared/      chain constants, EIP-712 types, events, generated ABIs, retention limits
backend/              HTTP API, Arc/Seal/Walrus clients, verifier rules, stores, migrations
frontend/             @mainspring/console — React 19 + Vite + Tailwind, signs every party write
  scripts/            seed, demo (two stages), demo:invoice (one stage), deploy-arc, migrate, check-domain
  test/               rules, store, guard unit tests + Postgres integration suite
infra/                docker-compose Postgres + Makefile
docs/                 spec, architecture, ADRs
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
pnpm -w test          # shared 10 + console 14 + backend 31 (4 Postgres tests skip without DATABASE_URL)
pnpm -w lint          # biome over backend/packages, eslint over frontend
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

## Console

`frontend/` is `@mainspring/console`: a React 19 + Vite console for the protocol. It reads the API
(GET is open) and signs every party transaction itself — `approve` + `registerAgreement` as the payer,
`openStage`/`submitEvidence`/`withdraw` as the payee, and the `EventAttestation` as the verifier.
The service never holds an Arc key.

```bash
pnpm dev:console                       # http://localhost:5173
node frontend/scripts/sync-runtime-config.mjs   # writes gitignored frontend/public/runtime-config.json
pnpm --filter @mainspring/console build         # tsc -b && vite build
```

`VITE_API_MODE=mock` runs the offline demo with the same shapes; `http` talks to the backend. Role
tokens are read at runtime from `frontend/public/runtime-config.json` (`partyToken`, `verifierToken`,
`apiBase`) so a build can move between deployments without recompiling or embedding a secret.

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

## HTTP API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | liveness, subscriber cursors, lag, error count |
| GET | `/api/agreements` | agreements with stage states |
| POST | `/api/agreements/draft` | policy data, Seal policy object and the exact artifacts + `AgreementTerms` typed data the payer signs; nothing is registered |
| POST | `/api/evidence/upload` | seal `{agreementId, milestoneId, manifest}`, write to Walrus, return `{blobIds, evidenceHash, evidenceExpiresAt, expectedSigner}` |
| POST | `/api/milestones/<agreementId>:<stage>/commit` | verify the payee sent `{txHash}` and index the stage |
| POST | `/api/agreements/:id/milestones/:m/evaluate` | decrypt, run the rule, return `{approved, action, attestation, typedData, expectedSigner}`; the verifier signs |
| GET | `/api/walrus/clock` | Walrus epoch clock: epoch, bounds, seconds left, retention limits |
| GET | `/api/receipts` | append-only receipt chain (head, count, entries) |
| GET | `/api/receipts/:eventId` | one receipt by Arc eventId |
| GET | `/api/events` | SSE stream: agreement, receipt, sui, receipt-written |

The `:m` in a milestone path is the stage identifier; the field name is frozen by spec v0.2.

## Auth, roles and spend guards

The API signs with server-held keys, so every **mutation** (`POST`) needs an `x-api-token` header.
Two tokens split the authority so a caller that can register escrow cannot also attest:

| Token env | May call |
| --- | --- |
| `API_TOKEN_PARTY` | `POST /api/agreements/draft`, `POST /api/evidence/upload`, `POST /api/milestones/:id/commit` |
| `API_TOKEN_VERIFIER` | `POST /api/agreements/:id/milestones/:m/evaluate` |
| `API_TOKEN` | development only: grants both roles |

`GET` requests are open. A wrong role gets `403 {"error":"this route needs the verifier token"}`, a
missing token gets `401`. Two spend guards run before any transaction is built: escrow must be at most
5 USDC per agreement and no more than the payer's on-chain balance, and one withdrawal is capped at
10 USDC. For anything behind a public URL:

```bash
API_TOKEN_PARTY=$(openssl rand -hex 16) API_TOKEN_VERIFIER=$(openssl rand -hex 16) PORT=4000 pnpm dev
curl -X POST localhost:4000/api/agreements -H "x-api-token: $API_TOKEN_PARTY" ...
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
- Testnet only. Keys live outside the repo (`DEPLOYER_KEY_FILE`, `SUI_KEY_FILE`) and
  `data/keys.json` is git-ignored.
