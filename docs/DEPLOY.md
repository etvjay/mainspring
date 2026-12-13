# Deploying Mainspring

The service is one stateless Node process plus Postgres and a Walrus/Sui wallet it owns. It answers
`/health`, indexes Arc, and writes receipt blobs. The React console that used to be published alongside
it is archived at `legacy/frontend/`; the landing site in `web/` is a static Astro build with no API
dependency.

Everything here was exercised in this repository: `deploy/Dockerfile` builds and runs healthy as uid 1000,
`deploy/docker-compose.prod.yml` brings up Postgres, migrates (`{"migrated":["001_init.sql"]}`) and serves,
and `deploy/scripts/smoke.sh` passes liveness, reads and draft against both.

```
deploy/
  Dockerfile                  multi-stage, non-root, production deps only, healthcheck
  docker-compose.prod.yml     api + postgres 16 + caddy (TLS), restart: unless-stopped
  Caddyfile                   automatic TLS, SSE-aware proxying
  .env.example                every variable, no values
  systemd/mainspring.service  supervisor for the non-Docker path
  scripts/entrypoint.sh       migrate, then exec the API
  scripts/smoke.sh            /health, one read, one draft
```

## Key handling (read this before the first deploy)

The service owns exactly two pieces of secret material and nothing else:

| Material | What it is | Where it goes | Permissions |
| --- | --- | --- | --- |
| `sui.key` | Ed25519 secret key (bech32 `suiprivkey1…`) of the Walrus writer / Seal reader. Pays storage and gas on Sui. | Mounted read-only at `SUI_KEY_FILE` (compose default `/run/secrets/sui.key`). Also the file `DATA_DIR/sui.key` if you use the JSON store. | Owned by uid **1000** (the container's `node` user), mode `0400`. `sudo chown 1000:1000 … && sudo chmod 400 …` |
| `keys.json` | Party **addresses** only (`client`, `contractor`, `verifier`) for labelling and console prefill. | Mounted read-only next to the above, or set `PAYER_ADDRESS`/`PAYEE_ADDRESS`/`VERIFIER_ADDRESS`. | mode `0400` |

Rules that keep it that way:

- The image contains no key and no token: `.dockerignore` excludes `deploy/secrets/`, `deploy/.env` and
  `data/`, and `deploy/.env` is gitignored. Verify with `docker run --rm mainspring-api:latest ls /app` —
  you should see `dist`, `migrations`, `node_modules`, `package.json` and nothing else.
- The API token for the **party** role is a bearer credential, not a key: the party signs its own Arc
  transactions in the browser. The service cannot move funds.
- `API_TOKEN_DEMO` and `API_TOKEN_PUBLIC` are public **by design** — they ship inside the console bundle,
  so treat them as disposable and rotate by editing `.env` and restarting. Both are rate-limited and
  scoped (demo: one sandbox agreement; public: drafting only, 5 USDC cap).
- Rotating the Sui key means a new writer address with no blob history: it needs SUI and WAL. **There is no
  programmatic faucet any more** — `requestSuiFromFaucetV3` answers "CI compatibility is disabled" — so SUI
  arrives through <https://faucet.sui.io/?network=testnet> and a captcha a person solves. Then swap SUI for
  WAL inside the running container (`node ops/fund-writer.mjs 0.2`, below). One receipt costs
  **18,319,392 WAL units (~0.0183 WAL)** and ~0.0002 SUI in gas; one draft costs **3,576,400 MIST
  (~0.0036 SUI)**, measured over 50 consecutive drafts.
- **Every secret path is asserted to be a regular file at startup.** A missing bind-mount source is not an
  error to Docker: it creates an empty *directory* at the mount target, and the API then dies with
  `EISDIR: illegal operation on a directory, read`. The process now refuses to start with the path, the
  reason and the fix in one line (see the first-deploy section below).

## Path 1 — VPS with docker compose (most control, ~$5–15/month)

Any 2 GB Linux box works (Hetzner CX22 ≈ €4/month, DigitalOcean 2 GB ≈ $12/month, plus ~$10/year for a
domain). One host, one TLS terminator, one database volume.

```bash
# on a fresh Ubuntu 24.04 host, as a sudoer
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER && newgrp docker

git clone https://github.com/etvjay/mainspring.git /opt/mainspring && cd /opt/mainspring
cp deploy/.env.example deploy/.env

# secrets: never in git, never in the image
sudo mkdir -p deploy/secrets
sudo install -m 0400 -o 1000 -g 1000 /path/to/sui.key      deploy/secrets/sui.key
sudo install -m 0400 -o 1000 -g 1000 /path/to/keys.json    deploy/secrets/keys.json

# fill in deploy/.env: POSTGRES_PASSWORD, API_TOKEN_PARTY, API_TOKEN_VERIFIER,
# API_TOKEN_PUBLIC, API_DOMAIN (DNS A record already pointing here), PAYER/PAYEE/VERIFIER_ADDRESS
openssl rand -hex 16   # one per token

docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env up -d --build
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env logs -f api

# verify the three silent failures
BASE=https://$API_DOMAIN PUBLIC_TOKEN=$API_TOKEN_PUBLIC deploy/scripts/smoke.sh
```

Postgres data lives in the named volume `db-data`; the JSON store, if used, in `api-data`. Back them up
with `docker run --rm -v mainspring_db-data:/d -v $PWD:/out alpine tar czf /out/db.tgz -C /d .`.

Point the console at it: in the static build, `runtime-config.json` sits next to `index.html`:

```json
{
  "apiBase": "https://api.example.com",
  "publicToken": "pub_…",
  "demoToken": "demo…",
  "demoAgreementId": "0x…"
}
```

`apiBase` is read at run time (`lib/runtime-config.ts → apiBase()`), for every request and for the SSE
stream, so one build serves any host and moving the API needs no rebuild.
`legacy/frontend/scripts/deploy-pages.mjs` and `legacy/frontend/scripts/sync-runtime-config.mjs` wrote
that row from `handoffs/chain.json` when the console was the published artefact. The archived console is
no longer part of the workspace, so that path only applies if the console is restored.

### The policy compiler is optional and off unless you set it

`deploy/docker-compose.prod.yml` forwards `POLICY_COMPILER_API_KEY`, `POLICY_COMPILER_MODEL` and
`POLICY_COMPILER_BASE_URL` from `deploy/.env`, and the host override adds nothing: there is one copy of the
list, in the base file. With the key and the model set, `POST /api/policies/compile` asks that model; with
either of them empty the service stays on the deterministic stub. Nothing fails either way, so read the
answer instead of assuming it:

```bash
docker compose -f deploy/docker-compose.prod.yml exec api \
  curl -fsS http://127.0.0.1:4000/health | grep -o '"compiler":{[^}]*}'
# {"compiler":{"id":"model:zai-org/GLM-5.3-Flash","kind":"model","model":"zai-org/GLM-5.3-Flash"}}
# {"compiler":{"id":"deterministic-stub/1","kind":"deterministic","model":null}}
```

The key and the base URL are never echoed back. A model path that stops working (wrong id, revoked key)
turns into a refused compile with the reason, not a silent fall back to the stub, so a `"model"` health line
is the only proof that the key is live.

### The storage leg is Walrus mainnet; Seal stays on Sui testnet

Two Sui clients, two networks, on purpose:

- **Seal** (`SUI_RPC`, `SEAL_PACKAGE_ID`) stays on **Sui testnet**. The policy package is a testnet
  package and `seal_approve` runs there, so encryption and decryption cannot leave it.
- **Storage** (`STORAGE_*`) writes to **Walrus mainnet**: the document pack (clause, policy, evidence),
  the sealed evidence ciphertext, and the execution-receipt write-back. It has its own node, aggregator,
  key and timeout.

`STORAGE_NETWORK=mainnet` is the default. `STORAGE_NETWORK=testnet` restores the old single-network
behaviour exactly — testnet relay, testnet aggregator, the same writer key — which is what to set to run
against a testnet-only Walrus. A value that is neither is refused at boot rather than guessed.

Mainnet writes go through the **mainnet upload relay** (`STORAGE_RELAY`, 10.2s for a small blob,
measured 2026-12-13). `STORAGE_RELAY=` empty switches to direct-to-storage-node writes, which measured
27.8s and failed on one shard set where the relay succeeded. `STORAGE_WRITE_TIMEOUT_MS` defaults to 180s
and one demo pack artifact may take `STORAGE_STEP_TIMEOUT_MS` (120s) before it is reported `pending` with
its reason.

The writer needs **WAL on mainnet** for the epochs and **SUI** for gas — the testnet faucet does not fund
it, and `STORAGE_KEY_FILE` names a different key file when the mainnet writer is not the Seal identity.
Read what the service actually does rather than what the env file says:

```bash
curl -fsS http://127.0.0.1:4000/health | jq '.storage'
# {"network":"mainnet","label":"walrus-mainnet","rpc":"https://fullnode.mainnet.sui.io:443",
#  "aggregator":"https://aggregator.walrus-mainnet.walrus.space","relay":"https://upload-relay.mainnet.walrus.space",
#  "address":"0x325f…4c6c","seal":{"network":"testnet","rpc":"https://fullnode.testnet.sui.io:443"}, …}
```

Every stored artifact records where it landed: `storage: "walrus-mainnet"`, its `blobId`, and the
`readUrl` that serves it back from the mainnet aggregator. Morse publishes into a publication on the
storage network and uses that leg's node, relay and aggregator (`/health.morse` reports them); with no
publication configured, receipts stay raw Walrus blobs and are labelled `walrus-mainnet`, never reported
as Morse entries.

### If the host already runs a reverse proxy

Most VPS images ship Caddy or nginx (or a panel) on :80/:443. Then the bundled Caddy has nowhere to bind and
the API is unreachable from outside. Use the override instead of editing the base file:

```bash
docker compose -f deploy/docker-compose.prod.yml -f deploy/docker-compose.host.yml \
  --env-file deploy/.env up -d --build
```

It publishes the API on `127.0.0.1:8787` (override with `API_HOST_PORT`) and parks the bundled Caddy behind
the `bundled-proxy` profile. Point the host proxy at `http://127.0.0.1:8787`, forwarding the same path, and
copy the `/api/events` settings out of `deploy/Caddyfile` — buffering off, no read timeout — or the console's
live feed drops every thirty seconds. Copy the `/api/evidence/upload` setting too: that route returns only
after a Walrus registration, upload and certification, so its response budget must exceed
`WALRUS_WRITE_TIMEOUT_MS × WALRUS_WRITE_ATTEMPTS` (540s with the defaults). nginx's equivalent is
`proxy_read_timeout 540s;` on the same location.

## Path 2 — Fly.io (~$2–6/month for the machine + volume)

```bash
fly launch --no-deploy --name mainspring-api --region fra   # keep the generated fly.toml
fly postgres create --name mainspring-db --region fra
fly postgres attach mainspring-db --app mainspring-api      # sets DATABASE_URL

fly secrets set API_TOKEN_PARTY=… API_TOKEN_VERIFIER=… API_TOKEN_PUBLIC=… API_TOKEN_DEMO=…
fly secrets set SUI_KEY_FILE=/run/secrets/sui.key PAYER_ADDRESS=0x… PAYEE_ADDRESS=0x… VERIFIER_ADDRESS=0x…

fly volumes create mainspring_data --size 1 --region fra    # for DATA_DIR=/data
# mount it in fly.toml:
#   [mounts]
#     source = "mainspring_data"
#     destination = "/data"
# the Sui key goes in as a file, not a secret value:
cat sui.key | fly ssh console -C "mkdir -p /run/secrets && cat > /run/secrets/sui.key && chmod 400 /run/secrets/sui.key"

fly deploy --build-arg NODE_VERSION=24.22.0
fly scale count 1 && fly logs
BASE=https://mainspring-api.fly.dev deploy/scripts/smoke.sh
```

Fly sets `PORT`; the container honours it. Keep **one** machine: the subscriber keeps cursors in the
database, and two writers would double-write receipts (idempotent, but wasteful). TLS and the domain come
from `fly certs add api.example.com`.

## Path 3 — Render (~$7–13/month)

1. **Postgres**: New → Postgres, smallest paid plan (the free tier expires after 30 days). Copy the
   *Internal* connection string.
2. **Web service**: New → Web Service → your repo, Runtime **Docker**, Dockerfile path
   `deploy/Dockerfile`, Health Check Path `/health`, plan Starter.
3. Environment: `DATABASE_URL` (from step 1), `API_TOKEN_PARTY`, `API_TOKEN_VERIFIER`,
   `API_TOKEN_PUBLIC`, `API_TOKEN_DEMO`, `PAYER_ADDRESS`/`PAYEE_ADDRESS`/`VERIFIER_ADDRESS`,
   `DATA_DIR=/var/data`.
4. **Disk**: add a 1 GB disk mounted at `/var/data` (the JSON store and the key file live there if you do
   not use a secret mount).
5. **Secret file**: Render has no file secrets; either paste the key at `/var/data/sui.key` through the
   one-off `render ssh` shell, or set `SUI_KEY_FILE=/var/data/sui.key` and `chmod 400` it there.
6. Deploy, then `BASE=https://mainspring-api.onrender.com deploy/scripts/smoke.sh`.

Render restarts a failed service automatically and keeps the disk across deploys.

## The console build: its environment is part of its hash

The console build is reproducible, but the hash identifies a build **and its configuration**: Vite inlines
every `VITE_*` value at build time, so the same source compiled with a different API base or registry
address is a different asset. Record the four values below with the hash, or a mismatch cannot be told
apart from a different configuration.

From a clean clone (archived console; it is not in the pnpm workspace, so install it on its own):

```bash
git clone https://github.com/etvjay/mainspring.git && cd mainspring
cd legacy/frontend
VITE_BASE=/mainspring/ \
VITE_API_MODE=http \
VITE_ARC_REGISTRY_ADDRESS=0xda9B33c3122f706EEc69c804ad920736C4499CBf \
VITE_SIMULATE_TX=false \
pnpm build
sha256sum dist/assets/index-*.js
```

On `main` at `915b338` this yields `dist/assets/index-C5gOuold.js`:

```
60bb58d521e16501345f9a1390a51d022960f42697cd6e638cd9f3cbf9d3e716  dist/assets/index-C5gOuold.js
```

`VITE_API_BASE` is deliberately **not** in that list. The API URL travels in `runtime-config.json` (above),
so one build serves any host. Baking an API base into the bundle is a different build: with
`VITE_API_BASE=http://localhost:8787` added, the same source at `915b338` emits `index-BWj_cnrB.js`
(`dd90f2ac88251d6a04fbd838ec3b53a40c79202e4cc6f5c74cba52ae95715828`) and the API URL is frozen into it.
So a hash that differs from the one above is a difference in configuration or in the source, never build
nondeterminism: check the four values first, then the commit.

## Supervisor

- **Docker**: `restart: unless-stopped` on all three services, healthchecks on all three, log rotation
  (`max-size: 10m`, 3–5 files). A crash loops with backoff; a crash loop is visible in `compose ps`.
- **Systemd** (no Docker): `deploy/systemd/mainspring.service` — `Restart=always`, `RestartSec=3`,
  `StartLimitBurst=5` per five minutes, `ExecStartPre` runs the migration, and the unit is hardened
  (`ProtectSystem=strict`, `NoNewPrivileges`, `StateDirectory=mainspring`, `UMask=0077`).

```bash
sudo install -D -m 0644 deploy/systemd/mainspring.service /etc/systemd/system/mainspring.service
sudo useradd --system --home /opt/mainspring --shell /usr/sbin/nologin mainspring
sudo install -d -m 0700 -o mainspring -g mainspring /etc/mainspring /var/lib/mainspring
sudo install -m 0600 -o mainspring -g mainspring deploy/.env /etc/mainspring/env
sudo systemctl daemon-reload && sudo systemctl enable --now mainspring
journalctl -u mainspring -f
```

## Operating it after the first boot

Four things that will happen and what to do, in the order you will meet them.

**Fund the Sui writer before the first evidence upload.** The service boots and answers `/health` with an
empty wallet, then evidence uploads fail. Costs measured on this deployment: an evidence blob written for
`termEpochs` (53) needs **~194 M WAL units plus ~0.002 SUI of gas**; a receipt blob (5 epochs, ~250 bytes)
needs **18.3 M WAL + ~0.0002 SUI**. One evidence upload is about ten receipts — budget WAL by uploads, not by
flows, and keep a day's worth ahead.

**Funding is a person with a captcha, not a script.** The Sui faucet's programmatic path is gone:
`requestSuiFromFaucetV3` now answers `CI compatibility is disabled`. SUI therefore comes from
<https://faucet.sui.io/?network=testnet> typed in by a human, or from any other funded Sui address. That
makes a dry wallet a scheduling problem, so `/health` reports it instead of leaving it to the next 500:

```bash
curl -fsS "$API/health" | jq .wallet
# {"address":"0x325f…4c6c","sui":{"mist":"1768133945","sui":"1.768133945"},
#  "wal":{"units":"2522866905","wal":"2.522866905"},"draftGasBudgetMist":"20000000",
#  "warnings":[],"cached":false}
```

`warnings` carries `SUI_LOW` under 0.1 SUI (≈28 drafts of headroom), `WAL_LOW` under 200 M WAL units (one
53-epoch evidence blob is ~194 M), and `BALANCES_UNAVAILABLE` when the RPC cannot be read — an unknown
funding state is never reported as healthy. The same warning is written to the log at boot and every
10 minutes, so `docker compose logs api | grep walletWarning` finds a drying wallet on a host nobody is
watching. Balances are cached for 30 seconds so `/health` stays cheap.

Then swap SUI for WAL inside the running container:

```bash
docker compose -f deploy/docker-compose.prod.yml exec api node ops/fund-writer.mjs 0.2
# {"writer":"0x325f…4c6c","before":{…}} {"digest":"FkmyM23V…","status":{"success":true}}
# {"writer":"0x325f…4c6c","after":{"sui":"1251061199","wal":"1066359856"}}
```

The script exists because the obvious call does not work first time: `wal_exchange::exchange_all_for_wal`
returns a `Coin<WAL>` that must be transferred back to the sender or the PTB fails resolution with
`UnusedValueWithoutDrop`, and the shared `Exchange` object is non-generic — passing a type argument gives
`VMVerificationOrDeserializationError`.

**A draft pays Sui gas, and the budget is set near the measured cost.** Creating the per-agreement Seal
policy object is the one Sui transaction the API sends for a draft. It was budgeted at 80,000,000 MIST
(0.08 SUI) — 22x what it costs — and the node refuses to select gas when the budget exceeds the balance, so a
writer holding 0.0608 SUI could not draft at all:

```
Unable to perform gas selection due to insufficient SUI balance … required budget 80000000
```

50 consecutive drafts from the writer each consumed **3,576,400 MIST** (1,000,000 computation at a 1000 MIST
gas price, 2,576,400 storage, no rebate). The budget is now **20,000,000 MIST (0.02 SUI)**, 5.6x the measured
cost: enough that a draft cannot fail on gas if the reference gas price rises ~19x, low enough that a
thinly-funded writer can still draft. Override it with `DRAFT_GAS_BUDGET_MIST`; anything at or below 2x the
measured cost (7,152,800 MIST) is refused and the default is used instead. When the balance is anyway short,
the draft answers **503** with the numbers instead of a raw SDK string:

```json
{
  "error": "the Sui writer 0x325f…4c6c holds 0.011 SUI but a draft needs a gas budget of 0.02 SUI (short by 0.009 SUI); fund it at https://faucet.sui.io/?network=testnet",
  "code": "SUI_GAS_SHORTFALL",
  "address": "0x325f…4c6c",
  "balanceMist": "11000000",
  "requiredMist": "20000000",
  "shortfallMist": "9000000",
  "fix": "send SUI to 0x325f…4c6c on Sui testnet (https://faucet.sui.io/?network=testnet); the faucet needs a person for its captcha"
}
```

**Take the WAL coin type from a coin object, not from memory.** The balance query and the PTB both need the
exact type string, and it differs per network:
`0x8270feb7375eee355e64fdb69c50abb6b5f9393a722883c1cf45f8e26048810a::wal::WAL` on testnet. Get it from any
coin the writer owns rather than retyping it:

```bash
url -s "$SUI_RPC" -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"suix_getAllCoins","params":["<writer-address>",null,5]}'
```

**After an aborted `balance::split`, restart the process.** A `MoveAbort … balance::split (abort code 2)`
means the client tried to split more WAL than a single coin held — usually a stale coin reference from a
previous failed write. The write path keeps the process up (guarded, see below), but the client's coin view
can stay stale, so `docker compose restart api` (or `systemctl restart mainspring`) clears it. If it recurs,
top up and restart rather than retrying by hand.

**A failed receipt writeback is retried for you.** The subscriber keeps a queue of receipts with no
`writeback` and re-attempts them on start and every 60 s, idempotent on the Arc eventId and bounded per pass.
`GET /api/receipts` reports `written` against `count`, and `/health` carries `pendingWritebacks`,
`writebackRetries` and `guards`, so a queue that cannot drain is a number you can see instead of a silent
gap. Nothing needs restarting for it.

## The one thing most likely to break on first deploy

**The Sui key file is unreadable inside the container.** Every host mounts it differently and the process
runs as uid 1000, so a `0600` file owned by root or by your login user fails with
`EACCES: permission denied, open '/run/secrets/sui.key'`. The entrypoint now fails fast with that message
and exit code 78 rather than starting a service that cannot write receipts:

```
{"entrypoint":"cannot read SUI_KEY_FILE /run/secrets/sui.key as uid 1000; chown it to that uid and chmod 0400"}
```

Fix: `sudo chown 1000:1000 FILE && sudo chmod 400 FILE`. On Render and Fly, write the key through the
platform shell as the runtime user.

**The Sui key path is a directory, not a file.** Standing the stack up from a worktree that had no
`deploy/secrets/` made Docker create `deploy/secrets/sui.key` as an empty directory on the host, mounted it
at `/run/secrets/sui.key`, and the API died reading it:

```
EISDIR: illegal operation on a directory, read
```

Docker creates a bind-mount target when the source path does not exist, and a directory is what it creates.
The service now checks `SUI_KEY_FILE` (and the fallback `DATA_DIR/keys.json` / `DATA_DIR/sui.key`) before
reading it, and exits 1 with the path, the cause and the fix instead of an `EISDIR` stack:

```
/run/secrets/sui.key (SUI_KEY_FILE) is a directory, not a file, so the Sui key that writes evidence to
Walrus and decrypts it for evaluation cannot be read. Docker creates an empty directory at a bind-mount
target when the host path does not exist — an absent secret file, not a broken key. Fix: create the host
file behind this mount (for the compose stack: sudo install -m 0400 -o 1000 -g 1000 ./secrets/sui.key
deploy/secrets/sui.key), remove the empty directory inside the container with docker compose down, then
start again
```

The guard lives in `backend/src/startup/secret-files.ts`; `backend/test/secret-files.test.ts` covers the
directory, the missing file and a symlinked key.

Second most likely: TLS proxying that buffers, which kills the SSE feed the console keeps open —
`deploy/Caddyfile` sets `flush_interval -1` and no read timeout on `/api/events` for exactly that reason;
copy those two lines into any other proxy.

## Evidence expiry is unix seconds, and the readers tolerate the old milliseconds

`ReactiveEventRegistry.submitEvidence` takes `uint64 evidenceExpiresAt` and rejects a value with
`evidenceExpiresAt <= block.timestamp || evidenceExpiresAt < agreementEnd + DISPUTE_TAIL`
(`EvidenceExpiryTooShort`). It is a **unix-seconds** timestamp, not a date string and not milliseconds.

Until 2026-12-09 this service wrote `Date.now() + epochs * 86_400 * 1000` — milliseconds. A millisecond
value is ~1000x the block clock, so it satisfied both checks and made the retention floor unenforceable:
the record outlived every retention rule the contract means to impose. The service now writes seconds
(`backend/src/evidence/retention.ts`, guarded by `assertUnixSeconds`) and
`backend/test/evidence-expiry.test.ts` fails if the unit drifts back.

Existing rows in the store and the agreements already on chain still hold millisecond values. Chain
history is not rewritten. Readers normalise instead, through `toUnixSeconds` in `@mainspring/shared`:

| Value | Probability |
| --- | --- |
| `>= 1e11` (year 5138 in seconds; 1973 in milliseconds) | milliseconds, divided by 1000 |
| `< 1e11` | seconds, used as-is |

So: the console counts down to `stages().evidenceExpiresAt` in seconds and only shows the normalised
value; the API maps milestone rows through the same helper. If you ever see a `evidenceExpiresAt` above
`1e11` on a *new* submission, the write path regressed — check the log line from `assertUnixSeconds`.

## A long-lived writer process and Walrus coin discovery

Observed on 2026-12-09 against the long-running demo API: `POST /api/evidence/upload` failed with
`Transaction resolution failed: MoveAbort in 7th command, abort code: 2, in
0x2::balance::split (instruction 10)` while the writer address held **1.01 WAL across three coin
objects** plus 1.36 SUI — 50x what a receipt costs. The same code, in a freshly started process with a
different Sui key, wrote the identical blob against the same agreement and returned
`evidenceExpiresAt` 1800641678. The write path was not at fault; the process's view of the writer's
coins was.

The Walrus client discovers WAL coins per upload, and object versions change every time a coin is
split, merged or spent. A process that has been up for hours can be looking at coin ids that no longer
exist in that form. The operational rule that follows:

- **Restart the API after funding the writer** (a WAL transfer, `walrus get-wal`, or a SUI top-up) and
  after any failed upload that aborted inside `balance::split`.
- Confirm the writer's coins from chain before blaming the process:
  `sui client balance <writer> --coin-type <wal>::WAL --with-coins --json`, and take the coin type from
  the coin object (`0x8270…48810a::wal::WAL` on testnet) rather than from a snippet — a mistyped
  suffix reports zero for a funded address.
- A restart is a fix, not a workaround: the store is the source of truth, the subscriber resumes from
  its cursors, and nothing about an upload is cached across requests.

## The Walrus write timeout is the upload relay's, not the storage nodes'

On 2026-12-11 the deployed API's writes died at ~32.6s with `The operation was aborted due to timeout`,
which read as our own code failing and was not: a standalone `writeBlob` script with the same key and
endpoints aborted at the same millisecond. `@mysten/walrus@2.0.5` gives the upload relay client a 30s
per-request timeout of its own (`dist/upload-relay/client.mjs`, `timeout ?? 3e4`) and passes the
`uploadRelay` object straight into that client, so `uploadRelay.timeout` is the knob.
`storageNodeClientOptions.timeout` looks like it and is not: it governs direct-to-storage-node requests,
which the relay path never makes. The relay client also only relabels `AbortError`, while
`AbortSignal.timeout` rejects with `TimeoutError`, which is why the message is the bare DOMException.

What the service now sets, all optional:

| Variable | Default | Meaning |
|---|---|---|
| `WALRUS_WRITE_TIMEOUT_MS` | `240000` | Per-request timeout for the relay and storage node clients |
| `WALRUS_WRITE_ATTEMPTS` | `2` | Attempts per evidence write; a retry resumes the registered blob, so it costs no second registration |
| `WALRUS_WRITE_BACKOFF_MS` | `2000` | First backoff, doubled per retry |
| `WALRUS_FALLBACK_PUBLISHER` | off | On `1`, a failed relay write falls back to a public testnet publisher |
| `WALRUS_PUBLISHER` | `https://publisher.walrus-testnet.walrus.space` | The publisher the fallback uses |

The fallback sends `send_object_to=<writer>`, so the Blob object still lands on the writer, but the
publisher signs the registration and pays for it. A write that arrives that way is logged and reported as
`via: "publisher"`. There is no public publisher on mainnet, so this is a demo-path setting, not a
production one.

## Content is stored through Morse

The sealed evidence and the execution receipts are published as Morse entries (a publication →
collection → entry) rather than bare Walrus blobs: evidence in the `evidence` collection, keyed
`agreementId:stageId`; receipts in `receipts`, keyed by the Arc `eventId`. Each evidence response carries
`via` and the Morse `entryId` beside the blob id; each receipt writeback carries the entry id beside the
blob id.

Create the publication, publisher cap and both collections with `make morse-provision`, then set
`MORSE_PUBLICATION_ID` and `MORSE_PUBLISHER_CAP_ID` in `deploy/.env`. Leaving both empty keeps receipt
writeback on the raw Walrus path and evidence on the raw blob path. The writes still use the relay
settings above. See [MORSE-STORAGE.md](MORSE-STORAGE.md) for the env table, the failure behaviour, and the
exact commands that prove a live entry once Walrus testnet writes recover.

## What it costs

| Path | Compute | Database | Storage/volume | Roughly per month |
| --- | --- | --- | --- | --- |
| VPS + compose | €4–12 (2 GB) | on the same box | included | **$5–15** + domain |
| Fly.io | ~$2–5 (shared 1×, 512 MB–1 GB) | Fly Postgres ~$0–7 (or Supabase free) | $0.15/GB-volume | **$2–12** |
| Render | $7 (Starter) | $6 (Basic) or free 30 days | $0.25/GB disk | **$7–13** |

Prices move; treat these as the shape, not a quote. All three paths keep Sui gas and Walrus storage
separate from hosting: a receipt costs ~0.0183 WAL + ~0.0002 SUI, so a few USDC of SUI covers hundreds of
judging runs.

## Backups and monitoring (as deployed)

Two jobs on the host, both installed under `/etc/cron.d` and both exercised, not just written.

**Backup — `/usr/local/bin/mainspring-backup`, nightly 03:17 UTC.** Writes
`/srv/backups/state-<stamp>.json.gz` and `/srv/backups/mainspring-<stamp>.sql.gz`, keeps 14 days.

The JSON file is the one that matters right now, and that is a finding rather than a preference: the
server constructs `new Store()` in `backend/src/index.ts` unconditionally, so `DATABASE_URL` being set
does **not** move it onto `PgStore`. Every agreement, receipt, writeback and envelope lives in
`/data/state.json`. Postgres has the right schema and zero rows. Both are dumped — the `pg_dump` so a
restore path exists the day the server starts using `PgStore`, the JSON so today's data is actually
recoverable. Verified by gunzipping the dump and re-parsing it: 44 agreements, 55 events, 55
writebacks.

**Watchdog — `/usr/local/bin/mainspring-watchdog`, every 5 minutes.** Alerts on: API unreachable or
`ok != true`, any unhandled rejection or uncaught exception, `subscriber.errors > 0`,
`chainLogs.failures > 0`, subscriber not running, an Arc cursor more than ~3000 blocks behind head, a
container not `healthy`, and disk at or above 85%. Appends to `/var/log/mainspring-watchdog.log` and
exits non-zero on an alert.

Both failure modes were verified by feeding the checker synthetic `/health` payloads: subscriber
errors and a stalled cursor each produce an `ALERT` line and exit 1, a healthy payload produces no line
and exits 0.

**What this does not do.** The watchdog runs on the box it watches, so it cannot notice the host being
down. That needs an external uptime check, which is not installed: the honest state is "alerts on
every condition except the host existing".

**Disk.** The host runs at 82% with mainspring contributing ~5 MB; the pressure is other workloads on
the same box (`/srv/shrincs-golf-droid` 8.6 GB, `/srv/commit-golf-droid` 8.0 GB). Docker build cache
was pruned to make headroom. A re-run of `docker builder prune -af` is the recurring fix.
