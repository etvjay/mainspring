# Clause — private milestone agreements

Milestone escrow where **evidence is encrypted with Seal, stored on Walrus, and paid for on Arc**. This repository holds the frontend console built against the frozen protocol API and the shared protocol definitions every workspace consumes.

```
frontend/         React + TypeScript + Vite console (shadcn-style UI, Tailwind v4, wagmi + viem)
packages/shared/  the only home for Arc params, EIP-712 types, registry ABI and event schemas
renders/          screenshots of each route (generated, not tracked)
```

## Run it

```bash
pnpm install
pnpm --filter @clause/frontend dev     # http://localhost:5173
```

The console boots in `mock` mode: a typed in-memory API client exercises the whole state machine with seeded agreements. Point it at the protocol backend with:

```bash
cp frontend/.env.example frontend/.env.local
# VITE_API_MODE=http
# VITE_API_BASE_URL=http://localhost:8787
# VITE_ARC_REGISTRY_ADDRESS=0x…   (deployed ArcMilestoneRegistry)
```

`VITE_ARC_REGISTRY_ADDRESS` is the **only** place a contract address enters the app. When it is unset the console still reads the live Arc chain (block height, gas price, balance) and signs EIP-712 payloads, but registry writes are simulated and labelled as such in the UI.

## Routes

| Route | Persona | What it does |
| --- | --- | --- |
| `/` | all | Agreement book: escrow held, milestones in review, evidence at risk, live event stream, retention watch |
| `/agreements/new` | client | Draft scope, counterparties, milestones, retention |
| `/agreements/:id` | all | Milestone timeline, parties, escrow ledger, chain footprint, event feed |
| `/agreements/:id/milestones/:mid` | all | Milestone workbench: state stepper, evidence, attestation, release tx |
| `/agreements/:id/milestones/:mid/evidence` | contractor | Seal + Walrus upload with retention budgeting and expiry countdown |
| `/agreements/:id/milestones/:mid/verify` | verifier | Decrypt preview, approve/reject, EIP-712 signature, settlement |
| `/chain` | all | Live Arc RPC health, wallet, registry surface, real-vs-simulated panel |

## API boundary

`frontend/src/lib/api/index.ts` exports one `ApiClient`. `http.ts` implements it against the frozen backend (`/agreements`, `/agreements/:id`, `/milestones/:id/evidence`, `/milestones/:id/submit`, `/events` SSE, `/attestations/:eventId`, plus `/agreements/:id/sign`, `/milestones/:id/decision`, `/walrus/clock`). `mock/client.ts` implements the same surface in memory. Components never import a fixture.

## Gates

```bash
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w build
```

Node 24.22.x and pnpm 12 are pinned by `.nvmrc` / `.tool-versions`.
