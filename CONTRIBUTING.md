# Contributing

Thanks for looking at Mainspring. Read [README.md](README.md) and [docs/architecture.md](docs/architecture.md)
first: the deployed bytecode is the normative interface, and the prose is descriptive where they differ.

## Build and verify from a clean clone

```bash
git clone https://github.com/etvjay/mainspring.git && cd mainspring
pnpm install --frozen-lockfile   # Node 24 (.nvmrc), pnpm 12.11.2 (packageManager)
pnpm -w build
pnpm -w typecheck
pnpm -w test
pnpm -w lint
```

The contracts are a Foundry project and need `forge` on `PATH`:

```bash
pnpm -w contracts:test           # cd contracts && forge fmt --check && forge test -vvv
```

Two aggregate gates run everything above. `make verify` is correctness; `make audit` is the security gate
(slither, semgrep, gitleaks, `pnpm audit`, licences, pinned versions, coverage). A change is ready only when
both pass on your machine, not just in CI.

## The one rule for a claim

A criterion, a check, or an "it works" passes **only with the read that settled it**: command output, a
transaction hash, a status code, a file and line. A green check proves the code compiles and its guards
fire; it does not prove the feature does what the brief asked, so say which behaviour you observed and how.
If a result is unverified, write "unverified" rather than a verdict.

## Keys

Keys never land in commits, logs, PR bodies or reports. CI reads its verifier keys from repository secrets;
locally use `.env` or a key file (both gitignored), and write down only public addresses, hashes and
transaction ids. Never weaken a guard — stage state, `actionSequence`, policy-hash equality and signature
recovery exist because acting wrongly on chain cannot be undone. Scope is Arc **testnet** (chain 5042002);
a mainnet (5042) deploy needs an explicit decision from the owner.
