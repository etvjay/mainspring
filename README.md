# Mainspring

**Reactive Event Protocol**: agreements whose stages are settled by attested events, with evidence encrypted by Seal, stored on Walrus, and receipts written on Arc. Private milestone agreements are the first application, not the product. This repository holds the console built against the protocol API and the shared protocol definitions every workspace consumes.

```
frontend/         React + TypeScript + Vite console (shadcn-style UI, Tailwind v4, wagmi + viem)
packages/shared/  the only home for Arc params, EIP-712 types, registry ABI and event schemas
renders/          screenshots of each route (generated, not tracked)
```

## Run it

```bash
pnpm install
pnpm --filter @mainspring/console dev     # http://localhost:5173
```

Mainspring is the product name. The EIP-712 domain is the protocol's formal identifier (`ReactiveEventProtocol`, version 1, chainId 5042002) and does not change with marketing. The product name itself is one constant, `frontend/src/lib/brand.ts`.

The console boots in `mock` mode: a typed in-memory API client exercises the whole state machine with seeded agreements. Point it at the protocol backend with:

```bash
cp frontend/.env.example frontend/.env.local
# VITE_API_MODE=http
# VITE_API_BASE_URL=http://localhost:8787
# VITE_ARC_REGISTRY_ADDRESS=0x…   (deployed ReactiveEventRegistry)
```

`VITE_ARC_REGISTRY_ADDRESS` is the **only** place a contract address enters the app. When it is unset the console still reads the live Arc chain (block height, gas price, balance) and signs EIP-712 payloads, but registry writes are simulated and labelled as such in the UI.

## Routes

| Route | Persona | What it does |
| --- | --- | --- |
| `/` | all | Agreement book: value held, stages in review, evidence at risk, live protocol events, retention watch |
| `/agreements/new` | client | Draft scope, counterparties, milestones, retention |
| `/agreements/:id` | all | Stage timeline (N stages, data-driven), parties, ledger, chain footprint, event feed with commitments and receipts |
| `/agreements/:id/stages/:stageId` | all | Stage workbench: lifecycle stepper, evidence, attestation, receipt |
| `/agreements/:id/stages/:stageId/evidence` | contractor | Seal + Walrus upload with retention budgeting and expiry countdown |
| `/agreements/:id/stages/:stageId/verify` | verifier | Decrypt preview, approve/reject, EIP-712 signature, settlement |
| `/chain` | all | Live Arc RPC health, wallet, registry surface, real-vs-simulated panel |

## Protocol vocabulary

The registry sees five primitives: **agreement**, **stage**, **evidence commitment**, **attestation**, **receipt**. The schema field is still `milestoneId` (the first application is milestone agreements), so the API types and ABI keep that word while every user-facing label says *stage*. The agreement view renders however many stages the agreement defines — one invoice stage and a twelve-stage programme both work with no code change.

## API boundary

`frontend/src/lib/api/index.ts` exports one `ApiClient`. `http.ts` implements it against the frozen backend (`/agreements`, `/agreements/:id`, `/milestones/:id/evidence`, `/milestones/:id/submit`, `/events` SSE, `/attestations/:eventId`, plus `/agreements/:id/sign`, `/milestones/:id/decision`, `/walrus/clock`). `mock/client.ts` implements the same surface in memory. Components never import a fixture.

## Swapping in the real ABI

`packages/shared/src/abis/registry.ts` is provisional until the contracts thread drops forge output:

```bash
pnpm --filter @mainspring/shared import-abi ~/.capy/drive/captain-captain/handoffs/registry-abi.json
pnpm -w typecheck && pnpm -w test
```

The importer refuses an ABI that is missing any function the console calls, so a rename fails loudly
instead of silently producing an empty call.

## Gates

```bash
pnpm -w lint && pnpm -w typecheck && pnpm -w test && pnpm -w build
```

Node 24.22.x and pnpm 12 are pinned by `.nvmrc` / `.tool-versions`.
