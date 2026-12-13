# Mainspring

Agreements that have to be judged, settled in USDC on Arc, evidenced on Walrus.

A payer writes a clause in plain language and locks USDC against it on Arc. The payee countersigns the terms. The payee submits evidence. A language model reads the clause and the evidence and returns a graded verdict with the text it relied on. A verifier signs that verdict. The registry releases a share of the escrow that matches the grade, so a partial delivery pays partially.

> Write the clause. Let the evidence move the money.

**Chain:** Arc testnet `5042002` and Arc mainnet `5042`
**Site:** https://etvjay.github.io/mainspring/
**App:** https://etvjay.github.io/mainspring/app/
**API health:** https://mainspring.64-177-224-185.sslip.io/health
**Mainnet API health:** https://mainnet.mainspring.64-177-224-185.sslip.io/health — reports `network: mainnet`, chain `5042` and registry `0x1ec189ca82232dd60c6f4bb44d7d331db1a5b7b7`

The site at https://mainspring-protocol.vercel.app switches between testnet and mainnet in the top bar; the mainnet option reads the mainnet service. The demo runner stays testnet-only by design, so "participate" is a testnet affordance, and live creation on mainnet is funded by the visitor's own wallet.

## What is built and what is not

Built, and exercised on a live chain:

- **The countersignature, enforced by the contract.** `openStage` reverts `NotAccepted` until the payee calls `acceptAgreement` with the terms hash the payer registered.
- **The document pack.** The clause, the compiled policy and the evidence are stored on Walrus, hashed individually, folded into one pack hash, and that hash is committed on Arc.
- **Morse on Sui mainnet.** Its `evidence` and `receipts` collections hold the three artifacts and the receipt chain, under publication `0x900ef48fd3584180e1e8ef5c184648788108f78e83c8e7c19c0cdfcb4ec6566d`.
- **The Arc mainnet registry and one executed mainnet settlement.** Registry `0x1ec189ca…b7b7`, chain `5042`. Agreement `0x9816c037…38fead` was countersigned, judged and settled: `0.0085` USDC to the payee, `0.0015` back to the payer, at `8500` basis points.
- **The juror.** A model grades the evidence against the clause and returns `release_full`, `release_partial` or `reject`, with a citation copied from the evidence. The verdict hash is signed into the attestation.
- **The verifier.** It decrypts the evidence when the path seals, checks the policy hash and the evidence hash, and signs the EIP-712 graded attestation.

Not built, or not shown:

- **Seal runs on Sui testnet only.** There is no Sui mainnet key server in this build.
- **No quorum.** The registry accepts exactly one signature, from the verifier named on the agreement.
- **Drafting stops when the service wallet runs out of testnet SUI.** Every draft creates a Seal policy object on Sui testnet. The public demo creates no policy object, so it keeps running.

Next, in order, none of it built: a Sui mainnet Seal key server; and 2-of-3 verifier authority, which needs a contract change because the registry accepts exactly one signature. The reasons are in [docs/MAINNET.md](docs/MAINNET.md) and [docs/AUTOMATED-VERIFIER.md](docs/AUTOMATED-VERIFIER.md).

## Judge it in two minutes

Without keys:

- Open the recorded demo at https://etvjay.github.io/mainspring/app/demo/ or run a new one at https://etvjay.github.io/mainspring/app/.
- Read the live service and the chain:

```bash
curl -fsS https://mainspring.64-177-224-185.sslip.io/health | head -c 300
# "ok": true ... "chainId": 5042002 ... "registry": "0x2d5fc950ebf9979e45cda6207af471df22c26089"
```

```bash
curl -s -X POST https://rpc.testnet.arc.io \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_getTransactionReceipt","params":["0x32f2081a6c8ecaad12ee6e7400d92f3bf71c7145d2e2258cd574cb9dbeb32154"]}' \
  | grep -o '"status":"[^"]*"'
# "status":"0x1"
```

The second command reads the settlement of the run described under [the paper trail](#the-paper-trail). Neither command needs a key, a wallet or an account.

## The problem

Escrow alone settles what can be counted. Most work that has to be judged is not countable: a design is good enough, a site is ready, an agent did the task well. Two parties can agree on a clause and still disagree on whether it was met.

The choices today are poor. A single operator can hold the money and decide, which makes the operator the judge and the counterparty. A court can decide, months later and at a cost larger than most agreements. An all or nothing escrow turns every partial delivery into a dispute.

Mainspring separates the decision from the money. The registry holds the escrow and enforces the state machine. A model produces a grade and the text it relied on. A verifier signs that grade. The chain pays the share the grade names. A rejected stage reopens so the payee can submit again, and an approved stage pays a fraction instead of forcing the whole amount one way.

## How it works

```mermaid
flowchart LR
  Clause["Clause in plain language"] --> Policy["Compiled policy<br/>clauses, kind, threshold, policy hash"]
  Policy --> Registry["ReactiveEventRegistry on Arc<br/>escrow, stages, deadlines"]
  Registry --> Evidence["Payee evidence<br/>manifest hash committed"]
  Evidence --> Juror["Juror<br/>graded verdict with citations"]
  Juror --> Verifier["Verifier<br/>signs the grade"]
  Verifier --> Settle["Registry settles<br/>releaseBps of the stage"]
  Settle --> Withdraw["Payee and payer withdraw<br/>pull payments"]
```

Where each artifact lives:

```mermaid
flowchart TD
  Arc["Arc 5042 and 5042002<br/>parties, amounts, policy hash,<br/>evidence hash, pack hash,<br/>verdict hash, stage state, escrow"]
  Walrus["Walrus mainnet<br/>clause, policy, evidence, receipts"]
  Morse["Morse on Sui mainnet<br/>publication, collection, entry, revision"]
  Seal["Seal on Sui testnet<br/>policy package and key servers"]
  Arc -. "commitments only" .-> Walrus
  Walrus --> Morse
  Morse -. "sealed path only" .-> Seal
```

The registry never stores the documents. It stores their hashes, so a reader can check a document without the chain holding it. The evidence commitment is `keccak256(manifest)`. The pack commitment folds the three artifact hashes into one value. The verdict hash is inside the signed attestation, so a signature over a full release cannot be replayed with a partial one.

## What each layer does

| Layer | Scope | Limit |
| --- | --- | --- |
| **Arc** | Holds the escrow, the stage state machine (`LOCKED → OPEN → SUBMITTED → SETTLED/REJECTED`), the policy commitment, the evidence commitment, the pack hash, the action sequence and the deadline. Rejects a signature from anyone but the named verifier. | Public. Anyone can read the parties, every amount, every commitment and every withdrawal. Settlement credits a pending balance; the payee calls `withdraw()` to move USDC. |
| **Walrus** | Stores the clause, the compiled policy, the evidence and each execution receipt as content addressed bytes. Retention is bought at write time and must outlast the agreement by 30 days. | A blob is public unless it was sealed first. The publisher or writer owns the Blob object, so retention is not always ours to extend. |
| **Morse** | Gives the stored content an addressable path: publication, collection, entry, revision. All three pack artifacts and the receipt chain are entries in one mainnet publication. | An indexing layer, not access control. An entry is as public as the blob under it. |
| **Seal** | Threshold encryption with a Sui Move `seal_approve` policy. One policy package serves every agreement; each agreement gets its own policy object whose id is the agreement commitment. | Testnet only here. The package and the four key servers are testnet objects. A mainnet key server needs a commercial credential this project does not hold. |
| **Juror** | Reads the clause and the evidence and proposes a graded verdict: 10000 basis points for a full release, 1 to 9999 for a partial one, 0 for a rejection. Every citation must be a literal quote from an item it was shown. | One model (`zai-org/GLM-5.3-Flash`). A schema and citation gate can refuse a malformed answer, but they cannot prove the grade is right. |
| **Verifier** | Decrypts the evidence on the sealed path, checks `keccak256(manifest)` against the chain, evaluates the policy and signs the graded EIP-712 attestation. | A trusted signer. Whoever holds the verifier key can attest anything the registry will accept. |

## The paper trail

### The document pack invariant

Every agreement has a document pack of three artifacts: the clause, the compiled policy and the evidence. Each artifact is hashed; the three hashes fold into one pack hash; and the registry stores that pack hash. An agreement without a pack is not a settled agreement, and by this rule cannot be: the pack is what a reader walks from the chain to the documents.

The executed mainnet agreement carries one:

| Item | Value | Network |
| --- | --- | --- |
| Agreement | `0x9816c037bb8ec5777238186ec517692bdce9fae8b8bbc7f85e9668f99238fead` | Arc mainnet |
| Clause | Morse entry 68, blob `lR8i-ISBrsk7mPtFfOXdHpMekBI-Lz9lRc4WstQ82_w` | Walrus mainnet, indexed by Morse on Sui mainnet |
| Compiled policy | Morse entry 69, blob `WiualhCjw2Vyje-zq1VMrl5GxlwjyMTbHKeAJzZSR-o` | same |
| Evidence | Morse entry 70, blob `03DIyHosQL3ngC-dUKaf49qGxhxs36zSohbPi7WSiKo` | same |
| Pack hash | `0x31ba5f2b902fbe5f06e10839ece3063a238418126fc294b994d3e83ff1ba3cc1` | committed on Arc mainnet |
| Pack commit | tx `0xb1eaa6fbec17960d8274f5b7e8cba66f5661df7a38b83a841498eeb5eacdb6a7`, block `36150072` | Arc mainnet |
| Morse publication | `0x900ef48fd3584180e1e8ef5c184648788108f78e83c8e7c19c0cdfcb4ec6566d`, collection `evidence` | Sui mainnet |

### A testnet run

One agreement, run on Arc testnet while this README was written. Every value below was read from that run's response and then checked against Arc or the mainnet aggregator.

| Item | Value |
| --- | --- |
| Registry | `0x2d5fc950ebf9979e45cda6207af471df22c26089` |
| Agreement | `0xad7f1d1119f81b2f1710f24e8dd452f84955374bbb973f137ac680fe50ae3585` |
| Policy hash, also the terms hash the payee signed | `0x6f7dd2ae20e5fce81fb67e9d97fbb7925082244483cbfa2b9c9978378e02d746` |
| Countersignature tx | `0x6d1f88178887d94b143dcccd642b04a61dc4b6dd12f617e6e56911a0659fba8f` |
| Pack hash | `0x333db138db12f1cc8a5b34c00e7a705b45873b66aa8f3ada87709b9edc1d786e` |
| Pack commit tx | `0x29c26bd784c136ff2b06f882f7847e20e06fa7628f0c3bc29fd4c870569bc6d6` |
| Settlement tx | `0x32f2081a6c8ecaad12ee6e7400d92f3bf71c7145d2e2258cd574cb9dbeb32154` |
| Verdict hash | `0xb01c7280105fd941c876b4eb54e92f954c8cdf8df7d677b21b94dbaa813015bf` |

The three artifacts, each read back with HTTP 200 from `aggregator.walrus-mainnet.walrus.space`:

| Artifact | Blob id | `keccak256` of the bytes |
| --- | --- | --- |
| Clause | `3-EHLntMNTbO5ALYU5nIObAtb2bSWD0elJuDiMrGulE` | `0x8c61d86690fcd61edc28be092cdddd371bde87281616751f5fc6f789dc3d06c1` |
| Compiled policy | `XdnyRC6QhBhGFRMSBmkI1u67Z8Y9n2XyoRopGTbmXro` | `0x3f5bbf2a80f9900dca7c4eead97e631bb6e4d0dd8117b6c2b8411586c0800568` |
| Evidence | `alCwZ3n9CaGtaHJSmWOh8AILeIdCA1xkTElUnH34bIw` | `0xd69ddcefa531bd6a7e6d3f00c9c3927eec337613994c91def5aabc857ac759d3` |

Read any one at `https://aggregator.walrus-mainnet.walrus.space/v1/blobs/<blob id>`.

The evidence blob is plaintext: this demo run creates no Seal policy object, so its artifact reports `sealed: false` with that reason.

The pack hash is recomputable anywhere:

```text
packHash = keccak256(abi.encode(
  keccak256("Mainspring/DocumentPack(bytes32 agreementId,bytes32 clauseHash,bytes32 policyHash,bytes32 evidenceHash)"),
  agreementId,
  keccak256(clause bytes),
  keccak256(policy bytes),
  keccak256(evidence bytes)))
```

I recomputed it from the three downloaded blobs and got `0x333db138…1d786e`, the value in the `DocumentPackCommitted` log of the commit transaction.

The settlement's `StageReleased` log carries `12000` released units, `8000` refunded units and `6000` basis points, followed by the verdict hash. The two withdrawals followed: `0xcd5a0a10f0994f844ba3dee7b6fd3bcaaaef807a69ef680923ac89e0a8a35289` to the payee and `0x4c95bd9658cac8f303ae8f1f41ad2d0c597a684dab48b344acb2ccdce64a68f3` to the payer, both status `0x1`.

## The contracts

| Network | Registry | What it exposes |
| --- | --- | --- |
| Arc testnet, chain `5042002` | `0x2d5fc950ebf9979e45cda6207af471df22c26089` | `registerAgreement`, `acceptAgreement`, `openStage`, `submitEvidence`, `commitDocumentPack`, `attestGraded`, `withdraw`, plus the reads used above: `agreements`, `documentPack`, `pendingWithdrawals`. |
| Arc mainnet, chain `5042` | `0x1ec189ca82232dd60c6f4bb44d7d331db1a5b7b7` | The same source and the same interface. Deployed at transaction `0xe05ce593c263aee62ceda0d6ecb302a62ad6a21a106591132cc61d223b0b6f91`, block `36131197`, `2,048,392` gas at `20` gwei. Bytecode is `9,211` bytes and contains the `acceptAgreement` (`8dbe1a11`), `commitDocumentPack` (`79e09a2a`) and `attestGraded` (`80accb1b`) selectors. |

The source is [contracts/src/ReactiveEventRegistry.sol](contracts/src/ReactiveEventRegistry.sol). The EIP-712 domain is `ReactiveEventProtocol` version `1`, with the verifying contract set to the registry.

## One full loop

The public demo runs the whole loop on Arc testnet with the service's funded actors. It is rate limited to four runs per IP per hour and two concurrent runs, with an escrow of at most `0.05` USDC.

```bash
curl -sS -X POST https://mainspring.64-177-224-185.sslip.io/api/demo/run \
  -H 'content-type: application/json' \
  -d '{"clause":"The contractor delivers a 1024 by 1024 app icon as an SVG. If the icon arrives as a raster image, the escrow is released at 6000 basis points and the rest returned to the payer.","evidence":"Delivered app-icon-1024.png, a raster export from the vector master. No SVG icon was supplied.","releaseAmountUsdc":"0.02"}'
```

It returns `agreementId`, `runId`, the graded `verdict`, the `pack` with its three blob ids and commit transaction, and a `steps` list in which every step carries its transaction hash. The run above took about 90 seconds and produced agreement `0xad7f1d11…ae3585` and settlement `0x32f2081a…b32154`.

A two-stage split also runs locally, with your own keys. It exercises the rule engine rather than the juror:

```bash
pnpm seed     # writes data/keys.json and funds the actors on Arc testnet
pnpm demo     # two stages: approve one, reject one, withdraw
```

`pnpm seed` needs `DEPLOYER_KEY_FILE` pointing at a funded Arc testnet key.

The one mainnet settlement was sent by the owner with real USDC:

| Step | Transaction | Read |
| --- | --- | --- |
| Approve USDC | `0x5f557477acdf79673292284800b225053dc9adf6e5e5398c9b9f6e1196bf71f1` | status `0x1`, block `36136188` |
| Register, `0.01` USDC escrow | `0xfe0788a7322d4c82f298cd062fe1d19d32dd6204d42e8c07add71d1d6dd9d44e` | status `0x1`, block `36136189`, `217,205` gas |
| Payee countersign | `0x641f8dfd7bdd35c3d3ffd6ba28dc9b2942e4f481339b9a0c74fbcfc700203fd2` | status `0x1`, block `36136198`, from the payee |
| Open stage 0 | `0x37fd7080d8a32aa3cd07062df4def5753df844a3467ee898f049e54ab2c0e5b3` | status `0x1`, block `36136200` |
| Settle, `8500` bps | `0xd24523b309aafafcff3285cdc6e8243b058708318939a03098775ff5c329e7f5` | status `0x1`, block `36136466`, `179,064` gas, `8500 / 1500 / 8500` in the `StageReleased` data |

`pendingWithdrawals` on the mainnet registry reads `0.0085` USDC for the payee `0xc42b6d78…e9b3` and `0.0015` USDC for the payer `0x06Abee6A…7cEA`.

## Verify it yourself

Node 24.22 or newer, pnpm 12.11.2, Foundry, and Docker only for the Postgres tests.

```bash
pnpm install
make verify        # contracts, deploy env, network sync, lint, typecheck, test, build
pnpm test          # 74 shared, 295 backend, 4 Postgres tests skipped without DATABASE_URL
cd web && pnpm install && pnpm build && pnpm test    # 13 pages, 80 tests
cd contracts && forge test                           # 81 tests in 4 suites
```

`make verify` exited `0` on this tree at `7e0feee` on 2026-12-13. The CI `audit` job runs `make audit`: slither, semgrep, gitleaks, the dependency audit, licences, pins and coverage. It passes on this tree. I did not run that gate locally.

- The backend tests pin the EIP-712 type hashes, the policy evaluation rules, the spend guards, the demo ledger and the receipt chain.
- `backend/test/deployed.test.ts` reads the live testnet registry and compares its `ATTESTATION_TYPEHASH()`, `domainSeparator()` and retention bounds with the source constants, so a rebuild cannot drift from what is deployed without failing.
- The Foundry suite covers the lifecycle, the negative paths (wrong signer, stale evidence, stale policy version, short expiry, too many stages) and graded settlement encoding.
- The site tests cover the wallet state machine, the network switch and the share link.

The evaluation harness is in `eval/`:

```bash
cd eval
pnpm install
pnpm browsers
pnpm eval          # chain, API, site and browser checks, about 20 to 30 minutes
```

It writes `eval/report.json` and `eval/report.md`, and a criterion passes only when the run observed it. The committed report on `main` is stale: it is dated 2026-12-09, scores `83.8%` against the retired registry `0xe061688e`. A later run, `68.5%` over 40 criteria against the live registry, is on branch `eval/final-run-2026-12-13` at `33acfc6`, not on `main`. I did not rerun the harness.

## Install and run

```bash
git clone https://github.com/etvjay/mainspring.git
cd mainspring
pnpm install
cp .env.example .env      # every value has a default except the keys
pnpm -w build
pnpm dev                  # API on :4000, GET /api/docs for the route table
```

The site is a separate static build:

```bash
cd web && pnpm install && pnpm dev     # http://localhost:4321
```

With Postgres:

```bash
cd infra
cp .env.example .env
make db-up
make migrate
make integration
```

The production stack is `deploy/docker-compose.prod.yml`: the API, Postgres 16 and Caddy with automatic TLS. `deploy/DEPLOY.md` has the key handling and the host setup. The two secrets are the party key files (`DEPLOYER_KEY_FILE`, `SUI_KEY_FILE`), and neither is in the repository.

The demo runs on Arc testnet with funded demo actors. The payer, payee and verifier in the public run above are service-held keys, not a visitor's wallet. On testnet the escrow comes from those actors, and the visitor watches the run and the resulting chain state.

## What is not shown

- **Seal is not on mainnet.** The policy package `0x9b5adb9c…e2af0` and its four key servers are Sui testnet objects. A mainnet agreement commits to Arc mainnet and writes its ciphertext to Walrus mainnet, but sealing still runs against the testnet policy. A Sui mainnet key server needs a commercial credential this project does not hold.
- **The escrow in the public demo is not a visitor's.** The payer `0x9E478941…f9b1` and the payee `0xf821d2a6…f51d` are funded by us. The run proves the protocol, not that a stranger can fund their own agreement in the browser.
- **The trust model is one signer and one model.** The registry accepts exactly one signature, from `agreement.verifier`. On testnet that is `0x27A4ea11…06b1`. The juror behind it is a single hosted model. There is no 2-of-3, no independent reviewer and no quorum. Whoever holds the verifier key can attest a grade the registry will accept.
- **The juror's grade is not reproducible.** Temperature is pinned at `0`, but the model is hosted and does not promise the same answer twice. Two runs of the same clause and evidence can grade differently. The verdict hash commits to the verdict of that run; it does not make the function repeatable.
- **The public demo stores evidence as plaintext.** Its artifacts say `sealed: false` with the reason: the demo path creates no Seal policy object. The sealed path exists in the service and in the CI verifier, but the public run does not exercise it.
- **The demo endpoint is rate limited.** Four runs per IP per rolling hour, two concurrent, escrow capped at `0.05` USDC. When the limit is reached the app falls back to recorded runs.
- **The client is one implementation with no audit.** No third party has reviewed the registry, the service or the Move policy. The repository's own tests and the eval harness are the only checks, and they were written by the same people who wrote the code.
- **The mainnet service has no demo path.** A mainnet API answers `/health` on chain `5042`, but the demo runner is testnet-only by design: a mainnet agreement is created and funded from the visitor's own wallet, not from keys the service holds.

## Architecture in the repo

```text
contracts/      Foundry project. ReactiveEventRegistry.sol and 81 tests.
backend/        HTTP API, Arc and Walrus clients, Seal, Morse, the juror, the verifier, stores, migrations.
web/            Astro static site and in-app shell. Its own pnpm workspace and lockfile.
packages/       shared/ holds chain constants, EIP-712 types, ABIs and retention limits.
                seal-policy/ is the Sui Move access policy.
eval/           The scoring harness: criteria, live checks, browser checks, report.
e2e/            A Playwright harness that drives the built site against a live chain.
deploy/         Dockerfile, production compose, Caddy, systemd unit, smoke script.
infra/          Postgres compose file and Make targets for migrate and integration.
legacy/         The archived React console. Not built, not linted, not in CI.
```

## Documentation

| Topic | Document |
| --- | --- |
| The protocol, frozen at v0.2 | [docs/spec.md](docs/spec.md) |
| Protocol and application boundaries | [docs/architecture.md](docs/architecture.md) |
| How prose becomes a signed rubric | [docs/POLICY.md](docs/POLICY.md) |
| The juror, its verdict and its grounding gate | [docs/JUROR.md](docs/JUROR.md) |
| The verifier and its honest limitation | [docs/AUTOMATED-VERIFIER.md](docs/AUTOMATED-VERIFIER.md) |
| What runs on testnet and what on mainnet | [docs/MAINNET.md](docs/MAINNET.md) |
| Storage through Morse | [docs/MORSE-STORAGE.md](docs/MORSE-STORAGE.md) |
| Deploying the service | [docs/DEPLOY.md](docs/DEPLOY.md) |
| Arc RPC behaviour that costs a day | [docs/arc-rpc-gotchas.md](docs/arc-rpc-gotchas.md) |
| Every interface decision | [docs/adr/](docs/adr/) |
| How the eval scores a build | [eval/README.md](eval/README.md) |

## Originality

The first commit in this repository is dated 2026-12-09, five days before this README. The registry, the service, the site, the juror and the eval in `contracts/`, `backend/`, `web/`, `packages/` and `eval/` were written during that period.

The libraries were not: Arc and its USDC gas token, Walrus, Sui, Seal, Morse, Foundry, viem, Astro, Playwright and the hosted language model are used as published.

Most commits carry a `Co-authored-by: capy-ai[bot]` trailer. The owner set the design and approved each release and each mainnet transaction.

## Licence

MIT. See [LICENSE](LICENSE).

## A note on names and history

The contract is `ReactiveEventRegistry`, and the protocol it implements is the Reactive Event Protocol. Mainspring is the product.

The first build was a `MilestoneRegistry` for milestone agreements. The frozen interface still carries that vocabulary: the EIP-712 attestation has a `milestoneId` field, and the manifest schema has the same name. It means the stage identifier, as [ADR 0005](docs/adr/0005-milestone-naming.md) records. Renaming it would invalidate every signature already produced.

Two registries have been replaced on testnet. `0xe061688ea455d9b13801f7b52b99407d9514ad62` was the first, and `0xda9B33c3122f706EEc69c804ad920736C4499CBf` was the intermediate one. The live testnet registry is `0x2d5fc950ebf9979e45cda6207af471df22c26089`, and the live mainnet registry is `0x1ec189ca82232dd60c6f4bb44d7d331db1a5b7b7`.
