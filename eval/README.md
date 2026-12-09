# Mainspring evaluation harness

Scores the deployed Mainspring build against `criteria.json` and emits evidence, not opinion.

```
eval/
├── criteria.json         the 33 criteria (copied from the Captain's eval/criteria.json)
├── src/index.ts          runner: live flow -> per-group checks -> report.json + report.md
├── src/e2e.ts            the live two-stage agreement on Arc testnet (no browser)
├── src/checks/           protocol, security, experience, reproducibility
├── src/browser/
│   ├── run-site.ts       Chromium checks for E3/E4 (axe, 390/1440px)
│   ├── run-browser.ts    Chromium suite for E1/E2/E5 (this harness's own wallet, mock build, stage audit)
│   ├── wallet.ts         injected EIP-1193 provider; keys stay in Node, signing and broadcast do not
│   ├── mirror.ts         serves the published bundle (hash-checked) with a full runtime-config
│   ├── cycle.ts          E1: one continuous session through draft -> register -> open -> seal -> attest -> withdraw
│   ├── simulated.ts      E2: builds the console with VITE_API_MODE=mock and audits every sample surface
│   └── evidence.ts       E5: stage evidence card vs `stages()` over RPC
├── artifacts/            screenshots from the last run (git-ignored)
├── report.json           machine-readable result of the last run
└── report.md             the same result with the evidence that decided each verdict
```

## Run it

```bash
cd eval
pnpm install
pnpm browsers                  # playwright install chromium (pinned by pnpm-lock.yaml)
pnpm eval                      # full run: chain, API, site, browser (~20-30 min)
pnpm eval --skip-e2e           # no chain writes; flow-dependent criteria become blocked
pnpm eval --skip-browser       # no Chromium
pnpm eval:browser              # just E1/E2/E5, writing eval/runs/browser.json
```

Prerequisites, all of which the runner detects and reports as `blocked` rather than skipping:

- `pnpm`, `node >= 24` (`.nvmrc`)
- `forge`, `slither`, `semgrep`, `gitleaks` on `PATH` for the security group
- `docker` for the Postgres migration check
- Chromium for the browser group: `pnpm browsers` (or `pnpm exec playwright install chromium`)

## What it points at

By default it reads the deployment handoff the Captain keeps on the crew drive:

| Variable | Default | Purpose |
| --- | --- | --- |
| `EVAL_HANDOFF` | `~/.capy/drive/captain-captain/handoffs/chain.json` | chain, registry, API base, tokens |
| `EVAL_KEYS` | `~/.capy/drive/captain-captain/handoffs/demo-keys.json` | disposable payer/payee/verifier keys for the live flow |
| `EVAL_SITE` | `https://etvjay.github.io/mainspring/` | the console under test |
| `EVAL_SKIP_SUI` | unset | set to `1` to skip Sui event observation |

With no key file the harness still runs every non-writing check and reports the flow-dependent
criteria as `blocked`. It never invents a pass.

## Verdicts

- `pass` — the runner observed it in this run. The evidence block shows the command and its output.
- `fail` — it was observed not to hold.
- `blocked` — it could not be observed (missing tool, missing faucet, service asleep). Never a pass.
- `needs-human` — the criterion is not auto-decidable. It is listed in the checklist at the end of
  `report.md` with the exact screen to look at, is excluded from `autoScore`, and counts as not
  passed in the headline score.

## The browser suite (E1, E2, E5)

These three used to be `blocked` or `needs-human` because a person had to watch a browser. They are
now settled by `src/browser/run-browser.ts`, which runs headless.

**E1 — the whole cycle in one browser session.** The console signs through wagmi's injected
connector, so the suite injects an EIP-1193 provider into `window.ethereum`. Every request is
forwarded over a Playwright binding to this Node process, where the demo keys already are: the page
never holds a private key. `eth_sendTransaction` signs with viem and broadcasts to the Arc RPC;
`eth_signTypedData_v4` signs the EIP-712 attestation; reads are proxied to the RPC. The persona is
switched by changing the active account and emitting `accountsChanged`, exactly as a wallet with
several accounts behaves. The suite records which JSON-RPC methods the console actually asked for,
so the list is discovered rather than assumed.

The session drafts a two-stage agreement at 0.1 + 0.1 USDC, checks the payer can cover it, then
registers and funds escrow, opens the stage as the contractor, seals and attaches evidence,
evaluates and attests as the verifier, and withdraws as the contractor. Each step asserts the
rendered state *and* the chain: `agreements()`, `stages()`, `pendingWithdrawals()` and the
`ExecutionReceipt` log, with the tx hashes in the evidence.

**Why the suite serves the bundle locally.** The published `runtime-config.json` carries only
`apiBase`, `publicToken`, `demoToken` and `demoAgreementId` — no party or verifier token — so the
live console cannot call `/evaluate` at all. The bundle reads its configuration at run time
(`runtime-config` wins over build-time values, by design), so the suite downloads the published files
verbatim, verifies the entry bundle's sha256 against a second download, and serves those same bytes
next to a `runtime-config.json` that adds the deployment's party and verifier tokens from the
handoff. Nothing in the JavaScript is rewritten; the hash comparison is in the evidence of every
browser criterion. If Pages serves a different bundle while the run is in flight, E1 is `blocked`
with both hashes rather than scored.

**E2 — every simulated surface is labelled.** The published build is live and sample data is opt-in
by name, so the suite builds the console with `VITE_API_MODE=mock` into `eval/runs/mock-build`,
serves it, and walks the dashboard/book, agreement detail, stage workbench, evidence route and a
receipts page. Each surface must render a sample value *and* a visible marker saying the data is
simulated; a surface that presents invented amounts as live is named in the failure.

**E5 — evidence risk is visible.** On a stage that has evidence, the suite asserts the blobId, the
expiry line and a countdown are on screen, that the blobId is the one the index holds, that the
indexed commitment is the hash `stages()` returns, and that the displayed expiry agrees with
`stages().evidenceExpiresAt` within one epoch.

Screenshots go to `eval/artifacts/` and stay out of git. The suite needs no display server, so CI can
run it as-is.

## Scoring

Each group's weight is fixed (protocol 40, security 25, experience 20, reproducibility 15) and each
criterion inside a group carries an equal share of it:

```
group score      = passing weight in the group / the group's weight
overall score    = sum(group score x group weight) / 100
auto score       = the same arithmetic over automatically-decidable criteria only
```

`report.md` prints the arithmetic with the numbers substituted.

## Rules the harness keeps

- It never edits product code. A failing criterion is reported, not repaired.
- It never trusts a fixture or a prior report for anything it can observe live.
- Security checks run the repository's own gates (`make audit-slither`, `make audit-semgrep`,
  `gitleaks`, `pnpm audit`, `scripts/check-licenses.mjs`), not a lighter scan.
- The live flow spends testnet USDC (0.02 escrow plus gas) from disposable demo actors; it asserts
  the spend before it sends anything and needs no funded key of its own. E1 spends 0.2 USDC of
  escrow plus gas, and refuses to start if the payer cannot cover it.
- Secrets are redacted from every evidence block before they reach the report. The wallet bridge
  never puts a private key in the page, and the mirrored `runtime-config.json` is written under
  `eval/.cache/` (git-ignored), not into the repository.
