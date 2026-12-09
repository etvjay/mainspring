# milestone-protocol

Private milestone agreements, settled in USDC on **Arc**, evidenced on **Walrus**, encrypted with
**Seal**. Spec v0.2 is frozen in [docs/spec.md](docs/spec.md); the flows are in
[docs/architecture.md](docs/architecture.md).

The registry is deployed and a two-milestone demo (one approved, one rejected, escrow withdrawn)
has run end to end against Arc testnet and Walrus testnet —
`MilestoneRegistry` at `0x1da07c87501230e642cacb7ff8758f12fc4d52ed`.

## Layout

```
contracts/            Foundry project, solc 0.8.28 pinned (MilestoneRegistry.sol + 13 tests)
packages/shared/      chain constants, EIP-712 types, events, generated ABIs, retention limits
backend/              Hono HTTP API, Arc/Seal/Walrus clients, verifier rules, stores, migrations
  scripts/            seed, demo, deploy-arc, migrate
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
pnpm -w test          # 14 pass, 4 Postgres tests skip without DATABASE_URL
pnpm -w lint          # biome
pnpm -w contracts:test   # cd contracts && forge fmt --check && forge test -vvv
```

With a database:

```bash
cd infra && cp .env.example .env && make db-up
make migrate DATABASE_URL=postgres://milestone:milestone@localhost:5432/milestone
make integration DATABASE_URL=postgres://milestone:milestone@localhost:5432/milestone
```

or straight from the root:

```bash
export DATABASE_URL=postgres://milestone:milestone@localhost:5432/milestone
pnpm --filter @milestone/backend migrate
pnpm -w test:integration
```

## Run

```bash
cp .env.example .env      # optional; every value has a default
pnpm seed                 # writes data/keys.json and funds the actors on Arc
pnpm demo                 # two milestones: approve one, reject one, withdraw
pnpm dev                  # API on :4000, GET / and /api/docs for the route table
```

`pnpm seed` and `pnpm demo` need `DEPLOYER_KEY_FILE` (default `../.key`) and `SUI_KEY_FILE`
(default `../.sui-key`) pointing at funded testnet keys.

## Deploy the registry

```bash
DEPLOYER_KEY_FILE=../.key pnpm deploy:arc   # writes data/deployment.json
```

The deploy script estimates gas and sends `estimate * 2 + 100k`; Arc's `eth_estimateGas`
under-reports this registry badly (1,137,527 estimated vs 1,242,951 used, +9%), so the multiplier
is a safety margin rather than an optimisation.

## HTTP API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | liveness, subscriber cursors, lag, error count |
| GET | `/api/agreements` | agreements with milestone states |
| POST | `/api/agreements` | register an agreement (escrow) on Arc |
| GET | `/api/agreements/:id` | one agreement |
| POST | `/api/agreements/:id/milestones/:m/open` | contractor opens a milestone |
| POST | `/api/agreements/:id/milestones/:m/evidence` | encrypt → Walrus → commit hash on Arc |
| POST | `/api/agreements/:id/milestones/:m/simulate` | dry-run the verifier rule |
| POST | `/api/agreements/:id/milestones/:m/verify` | decrypt → evaluate → attest on Arc |
| POST | `/api/agreements/:id/withdraw` | contractor pulls released escrow |
| GET | `/api/receipts` | append-only receipt chain (head, count, entries) |
| GET | `/api/receipts/:eventId` | one receipt by Arc eventId |
| GET | `/api/events` | SSE stream: agreement, receipt, sui, receipt-written |

## Operational notes

- **Seal**: one policy package serves every agreement; each agreement gets its own policy object
  (`seal_approve` asserts `id == agreement commitment` **and** membership). One `SealClient` per
  principal, always — a shared client leaks a decryption key across identities
  ([ADR 0002](docs/adr/0002-sealclient-per-principal.md)).
- **Retention**: bought at write time, capped at 53 Walrus epochs (≈742 days); evidence must
  expire at least 30 days after the agreement ends ([ADR 0003](docs/adr/0003-retention-cap.md)).
  Renewal is a protocol extension, not a cron in this codebase.
- **Replay**: the verifier reads `actionSequence` from the chain before signing
  ([ADR 0004](docs/adr/0004-action-sequence.md)); the store treats receipt writeback as idempotent.
- Testnet only. Keys live outside the repo (`DEPLOYER_KEY_FILE`, `SUI_KEY_FILE`) and
  `data/keys.json` is git-ignored.
