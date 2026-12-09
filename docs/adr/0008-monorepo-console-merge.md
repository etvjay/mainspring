# ADR 0008: one monorepo for the protocol and the console

Status: accepted (2026-12-09)

## Context

The console grew in its own repository with its own `packages/shared` copy. The backend shipped a
second copy of the same constants and types plus a newer API (the service stopped signing). Two
lockfiles, two sets of chain constants and two EIP-712 type tables is exactly the drift the protocol
cannot afford: a console that reconstructs a typehash by hand reverts every attestation.

## Decision

The console now lives at `frontend/` in this repository. Its full git history is recorded as a merge
parent, so `git log --follow` and blame survive.

- `packages/shared` is **authoritative and stays the backend's copy**. The console's copy was not
  imported. Console-only names (`ARC`, `WALRUS`, `DEPLOYED_REGISTRY`, `REGISTRY_ENV_VAR`,
  `registryFromEnv`, `explorerTxUrl`, `attestationTypedData`, `FLAG_RELEASE_ON_APPROVAL`,
  `EVENT_ATTESTATION_*`) are **derived aliases** over the existing constants, so there is one value
  per fact. A `./abis` subpath export points at the same generated ABI.
- `MilestoneState` keeps the backend's six values (`LOCKED | OPEN | SUBMITTED | SETTLED | REJECTED |
  PAID`); the console's four-state union was widened and its state maps extended rather than
  shrinking the backend vocabulary.
- Lint is scoped per package: **biome** covers `backend/`, `packages/` and `scripts/`; the console's
  **eslint + prettier** config stays and runs over `frontend/src`. Biome 1.9 has no React-hooks or
  jsx-a11y rules, and reformatting 70 console files would bury the integration diff.
- One `pnpm-lock.yaml`, produced by one `pnpm install` against the merged manifests.

## Unified dependency versions

| Package | Chosen | Why |
| --- | --- | --- |
| `typescript` | **5.9.3** | `frontend/tsconfig.node.json` uses `erasableSyntaxOnly`, which needs ≥5.8; the backend builds unchanged on 5.9.3. |
| `@types/node` | **26.6.11** | The root and console already pinned 26.x; the backend's 24.19.4 was the older outlier. |
| `vitest` | **5.1.2** | The backend's suites (including the Postgres integration file) are on 5.x; the console's tests use only stable `vitest/config` and `describe/it/expect` APIs. |
| `viem` | **2.58.10** | Identical on both sides once the console's `^2.58.10` range is pinned to the exact backend version. |

## Consequences

`make verify` and `make audit` cover the merged tree, including `vite build`. The console's API client
targets the current route table (`draft`, `evidence/upload`, `milestones/:id/commit`,
`.../evaluate`); the removed signing routes (`/sign`, `/open`, `/verify`, `/simulate`, `/decision`,
`/withdraw`, `POST .../milestones/:m/evidence`) are not called anywhere in `frontend/`.
