# Every gate in one place. `make audit` is the security gate; `make verify` is correctness.
SHELL := /bin/bash
# forge and pipx-installed scanners (slither, semgrep) are not on the default PATH.
export PATH := $(HOME)/.foundry/bin:$(HOME)/.local/bin:$(PATH)
PNPM := pnpm
FORGE := forge
SEMGREP_CONFIGS := --config p/typescript --config p/secrets --config p/nodejsscan

.PHONY: install verify contracts policy morse-provision deploy-env audit audit-slither audit-semgrep audit-secrets audit-deps audit-licences audit-pins audit-coverage

install:
	$(PNPM) install --frozen-lockfile

verify: contracts deploy-env
	node --experimental-transform-types scripts/sync-networks.mjs --check
	$(PNPM) -w lint
	$(PNPM) -w typecheck
	$(PNPM) -w test
	$(PNPM) -w build

contracts:
	cd contracts && $(FORGE) fmt --check && $(FORGE) test

## The Seal policy source must keep compiling to the bytecode deployed on Sui testnet.
policy:
	cd packages/seal-policy && sui move test && sui move build
	node scripts/check-seal-policy.mjs

## Create the Morse publication, publisher cap and receipt collection, then print the ids to put in
## deploy/.env. Signs with DATA_DIR/sui.key or SUI_KEY_FILE; re-running it is safe.
morse-provision:
	$(PNPM) --filter @mainspring/backend morse:provision

## The optional policy compiler must be forwarded by the deploy file, not by a hand edit on the host.
deploy-env:
	node scripts/check-deploy-env.mjs

## Security gate. Each target fails loudly; nothing here is advisory-only.
audit: audit-slither audit-semgrep audit-secrets audit-deps audit-licences audit-pins audit-coverage

audit-slither:
	cd contracts && $(FORGE) build >/dev/null && node ../scripts/audit-slither.mjs

audit-semgrep:
	semgrep scan $(SEMGREP_CONFIGS) --error --quiet backend packages

audit-secrets:
	gitleaks detect --source . --config .gitleaks.toml --no-banner --redact

audit-deps:
	$(PNPM) audit --audit-level high

audit-licences:
	node scripts/check-licenses.mjs

audit-pins:
	node scripts/check-pins.mjs

audit-coverage:
	node scripts/audit-coverage.mjs
