# Mainspring evaluation harness

Scores the deployed Mainspring build against `criteria.json` and emits evidence, not opinion.

```
eval/
├── criteria.json     the 33 criteria (copied from the Captain's eval/criteria.json)
├── src/index.ts      runner: live flow -> per-group checks -> report.json + report.md
├── src/e2e.ts        the live two-stage agreement on Arc testnet
├── src/checks/       protocol, security, experience, reproducibility
├── src/browser/      Chromium checks (axe, 390/1440px, judge flows)
├── report.json       machine-readable result of the last run
└── report.md         the same result with the evidence that decided each verdict
```

## Run it

```bash
cd eval
pnpm install
pnpm eval                      # full run: chain, API, site, browser (~15-25 min)
pnpm eval --skip-e2e           # no chain writes; flow-dependent criteria become blocked
pnpm eval --skip-browser       # no Chromium
```

Prerequisites, all of which the runner detects and reports as `blocked` rather than skipping:

- `pnpm`, `node >= 24` (`.nvmrc`)
- `forge`, `slither`, `semgrep`, `gitleaks` on `PATH` for the security group
- `docker` for the Postgres migration check
- Chromium for the browser group: `pnpm exec playwright install chromium`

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
  the spend before it sends anything and needs no funded key of its own.
- Secrets are redacted from every evidence block before they reach the report.
