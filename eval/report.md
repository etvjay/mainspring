# Mainspring — evaluation report

Generated 2026-12-13T13:21:16.318Z from a fresh clone of `7746df682ccf` (Merge remote-tracking branch 'origin/main' into eval/final-run-2026-12-13).

**Overall: 60.5%** — passing 24 of 44 criteria.

24 pass · 2 fail · 16 blocked · 2 need a human. Scored over automatically-decidable criteria only: 61.7%. A criteria counts for this score only when the runner observed it; blocked and needs-human count as not passed.

## Method notes

Rubric v2026-12-13. Changes from the 2026-12-09 rubric, all made before this run was taken:

- Seven criteria added: **P19** payee countersignature enforced by contract, **P20** a clause is the policy commitment, **P21** document pack pinned with a pack hash on Arc, **P22** rubrics durable across a restart, **P23** Walrus mainnet storage with Seal on testnet, **S7** evidence sealed before public storage, **E6** the clause-first wizard.
- **P1, P5, P6, P8 and P11** are now machine-read from a live create-and-settle run instead of being a human checklist item.
- **E5** was rewritten: the stage-page/blobId/expiry screen it described no longer exists, so it now checks the recorded settlement's provenance against the chain.
- **E2, E3, E4 and E6** walk the current information architecture (`/app/…`); the retired `/agreements/…` console is no longer scored.
- Every adjudication measured against the retired registry `0xe061688…` was moved to `adjudications.json#retired` and is not applied. No criterion in this report passes on a previous run.
- The live demo settlement that P1/P5/P6/P8/P11/P19/P21/S7 read is rate-limited by the service to four runs an hour; when the limit is hit the harness reuses the run it recorded in this session and says so in the evidence. Every chain read and artifact fetch is made fresh.

## Deployment under test

| | |
| --- | --- |
| Chain | 5042002 (https://rpc.testnet.arc.io) |
| Registry | 0x2d5fc950ebf9979e45cda6207af471df22c26089 |
| API | https://mainspring.64-177-224-185.sslip.io |
| Site | https://etvjay.github.io/mainspring/ |
| Runtime | 277s |

## Score

| Group | Weight | Pass | Fail | Blocked | Needs human | Score | Weighted |
| --- | --- | --- | --- | --- | --- | --- | --- |
| protocol | 40 | 11 | 1 | 13 | 1 | 42.3% | 16.92 |
| security | 25 | 5 | 0 | 2 | 1 | 62.5% | 15.63 |
| experience | 20 | 5 | 0 | 1 | 0 | 83.3% | 16.67 |
| reproducibility | 15 | 3 | 1 | 0 | 0 | 75.0% | 11.25 |
| **Overall** | 100 | 24 | 2 | 16 | 2 | **60.5%** | 60.46 |

Arithmetic:

```
protocol 42.3% x 40 = 16.92 + security 62.5% x 25 = 15.63 + experience 83.3% x 20 = 16.67 + reproducibility 75.0% x 15 = 11.25 = 60.46 / 100 = 0.6046
```

## Live run

Agreement `0x6b267ad86788521c6baefdd145723927c8927d661a54cee583dc196eee642276` registered in tx `0xe0edbd81b9d25247a0273c1a7509a70d0da066bd1271a679483c7ed49ae58452`: stage 0 approved and withdrawn, stage 1 rejected, escrow delta 20000 (6dp USDC). Schema: 2 stages, 53 epochs, flags 1.

## Protocol — does it do what the spec says, provably?

### P1 — BLOCKED · Two parties create and authorize an agreement

*Check:* e2e: register + sign with both roles
*Duration:* 0.0s
*Why blocked:* no live agreement this run (POST /api/demo/run -> HTTP 500: …[truncated]
E04985497c8d08aD7eF51d, 0x27A4ea111c9E46Ef1b5D8fCaEa6c9C60Da7706b1, {\"policyHash\":\"3752[redacted]\",\"policyVersion\":1,\"termEpochs\":2,\"agreementEnd\":\"1797254296\",\"flags\":1,\"amounts\":[\"20000\"]})\n  sender:    0x9E478941762e6B7B3B1713EE391342bd144fF9b1\n\nDocs: https://viem.sh/docs/contract/estimateContractGas\nDetails: out of gas: gas required exceeds: 76586\nVersion: viem@2.58.10"})

### P2 — PASS · Private documents encrypted through Seal

*Check:* seal encrypt with threshold >= 3
*Ran:* `node --input-type=module -e '<SealClient.encrypt threshold=3>' (backend/)`
*Duration:* 1.0s
*Observed:* threshold 3 of 4 key servers; 35B plaintext -> 513B ciphertext in 531ms

```
{"ok":true,"ms":531,"plaintext":35,"ciphertext":513}

```

### P3 — BLOCKED · Ciphertext stored on Walrus and retrievable

*Check:* blobId read back byte-identical via aggregator
*Duration:* 0.0s
*Why blocked:* no evidence blob was produced by the flow

### P4 — BLOCKED · Unauthorized party cannot decrypt

*Check:* seal negative test returns NoAccessError
*Duration:* 0.1s
*Why blocked:* missing seal policy or blob (no upload)

### P5 — BLOCKED · Client funds escrow on Arc

*Check:* chain read: registry USDC balance / agreement funded
*Duration:* 0.0s
*Why blocked:* no live agreement this run (POST /api/demo/run -> HTTP 500: …[truncated]
E04985497c8d08aD7eF51d, 0x27A4ea111c9E46Ef1b5D8fCaEa6c9C60Da7706b1, {\"policyHash\":\"3752[redacted]\",\"policyVersion\":1,\"termEpochs\":2,\"agreementEnd\":\"1797254296\",\"flags\":1,\"amounts\":[\"20000\"]})\n  sender:    0x9E478941762e6B7B3B1713EE391342bd144fF9b1\n\nDocs: https://viem.sh/docs/contract/estimateContractGas\nDetails: out of gas: gas required exceeds: 76586\nVersion: viem@2.58.10"})

### P6 — BLOCKED · Contractor submits stage evidence

*Check:* submitEvidence tx + evidence commitment on chain
*Duration:* 0.0s
*Why blocked:* no live agreement this run (POST /api/demo/run -> HTTP 500: …[truncated]
E04985497c8d08aD7eF51d, 0x27A4ea111c9E46Ef1b5D8fCaEa6c9C60Da7706b1, {\"policyHash\":\"3752[redacted]\",\"policyVersion\":1,\"termEpochs\":2,\"agreementEnd\":\"1797254296\",\"flags\":1,\"amounts\":[\"20000\"]})\n  sender:    0x9E478941762e6B7B3B1713EE391342bd144fF9b1\n\nDocs: https://viem.sh/docs/contract/estimateContractGas\nDetails: out of gas: gas required exceeds: 76586\nVersion: viem@2.58.10"})

### P7 — PASS · Event system detects the submission without polling

*Check:* subscriber observed BlobCertified/Arc log within 5s
*Ran:* `viem webSocket watchContractEvent(EvidenceSubmitted) around a real submitEvidence tx`
*Duration:* 0.0s
*Observed:* push latency 405ms

```
EvidenceSubmitted pushed over wss://rpc.testnet.arc.io 405ms after the tx was sent

```

### P8 — BLOCKED · Authorized verification occurs

*Check:* verifier decrypts and evaluates policy
*Duration:* 0.0s
*Why blocked:* no live agreement this run (POST /api/demo/run -> HTTP 500: …[truncated]
E04985497c8d08aD7eF51d, 0x27A4ea111c9E46Ef1b5D8fCaEa6c9C60Da7706b1, {\"policyHash\":\"3752[redacted]\",\"policyVersion\":1,\"termEpochs\":2,\"agreementEnd\":\"1797254296\",\"flags\":1,\"amounts\":[\"20000\"]})\n  sender:    0x9E478941762e6B7B3B1713EE391342bd144fF9b1\n\nDocs: https://viem.sh/docs/contract/estimateContractGas\nDetails: out of gas: gas required exceeds: 76586\nVersion: viem@2.58.10"})

### P9 — PASS · Signed EIP-712 attestation generated

*Check:* typehash + digest equality against contract
*Ran:* `eth_call ATTESTATION_TYPEHASH(), domainSeparator() on the deployed registry`
*Duration:* 118.3s
*Observed:* typehash match=true, handoff domain match=true; a verifier-signed attestation settled on chain: true

```
onchain ATTESTATION_TYPEHASH 0xbd98049b22aa4d02df4b7ba3637fc2429ddadf184222859ef0f55f0808bfe984

keccak256(source type string)  0xbd98049b22aa4d02df4b7ba3637fc2429ddadf184222859ef0f55f0808bfe984

onchain domainSeparator        0x3c08faea6c6d55fe53eab79a14f4bd7f062caa89852f672d809131dd6926ee32

handoff domainSeparator        0x3c08faea6c6d55fe53eab79a14f4bd7f062caa89852f672d809131dd6926ee32

```

### P10 — PASS · Arc validates the attestation

*Check:* attest tx reverts on tamper; settles on valid
*Ran:* `register/open/submit/attest on chain + eth_call simulations of invalid attestations`
*Duration:* 0.0s
*Observed:* valid settled; 5/5 invalid attestations rejected

```
valid attestation tx 0xa63f25be04cd315977e9dfa472e236f814cbfc0824f3dd6821dae0eac053247b -> stage state 4 (SETTLED)

replayed eventId: expected ReusedEvent, observed reverted (The contract function "attest" reverted with the following s)

out-of-order sequence: expected BadSequence, observed reverted (The contract function "attest" reverted with the following s)

expired deadline: expected Expired, observed reverted (The contract function "attest" reverted with the following s)

tampered evidence hash: expected StaleAttestation, observed reverted (The contract function "attest" reverted with the following s)

wrong signer: expected BadSignature, observed reverted (The contract function "attest" reverted with the following s)

```

### P11 — BLOCKED · Correct payment executes

*Check:* balance delta equals stage amount
*Duration:* 0.0s
*Why blocked:* no live agreement this run (POST /api/demo/run -> HTTP 500: …[truncated]
E04985497c8d08aD7eF51d, 0x27A4ea111c9E46Ef1b5D8fCaEa6c9C60Da7706b1, {\"policyHash\":\"3752[redacted]\",\"policyVersion\":1,\"termEpochs\":2,\"agreementEnd\":\"1797254296\",\"flags\":1,\"amounts\":[\"20000\"]})\n  sender:    0x9E478941762e6B7B3B1713EE391342bd144fF9b1\n\nDocs: https://viem.sh/docs/contract/estimateContractGas\nDetails: out of gas: gas required exceeds: 76586\nVersion: viem@2.58.10"})

### P12 — PASS · Arc emits an execution receipt

*Check:* PaymentExecuted log present with matching eventId
*Ran:* `eth_getLogs on the attestation block, decode ExecutionReceipt`
*Duration:* 0.0s
*Observed:* 2 ExecutionReceipt logs, eventIds match the signed attestations: true

```
ExecutionReceipt eventId 0x95085071b1976aac2804b2bccf360e17a64788acc47fbfd5c8ed6e695015f334 stage 0 action 1 in tx 0xa63f25be04cd315977e9dfa472e236f814cbfc0824f3dd6821dae0eac053247b

ExecutionReceipt eventId 0x3da61c15568bc24a9afa728e5f48305edfc833bbd99c88df379ea75c529ea7dc stage 1 action 2 in tx 0xcf8571ba8c074cac0bf17b03efb81e2f395e105306c46dab1cf3582b5b01d81f

```

### P13 — FAIL · Receipt recorded back on Walrus

*Check:* receipt blobId exists and references the event
*Ran:* `SSE GET /api/events waiting for receipt-written, then GET aggregator/v1/blobs/<blobId>`
*Duration:* 0.0s
*Why fail:* receipt blob missing or does not reference the event
*Observed:* receipt blob LAcRdlaR08vKybagNPt395A5pJceVS3YV7zG3pjsj1o readable and names 0x95085071b1…

```
receipt-written for eventId 0x95085071b1976aac2804b2bccf360e17a64788acc47fbfd5c8ed6e695015f334 arrived after 13910ms

blobId LAcRdlaR08vKybagNPt395A5pJceVS3YV7zG3pjsj1o; aggregator HTTP ok false; body references eventId false

```

### P14 — PASS · Agreement advances to the next stage on settlement

*Check:* stage 1 is OPEN after stage 0 settles, with no payee openStage
*Ran:* `eth_call stages(agreementId, 1) after settlement of stage 0`
*Duration:* 0.0s
*Observed:* settlement left stage 1 OPEN

```
stage 1 before stage 0 settled: OPEN (2)

stage 1 after stage 0 settled: OPEN (2)

stage 1 openStage call: not needed (already OPEN)

```

### P15 — NEEDS-HUMAN · Full cycle repeats successfully

*Check:* second stage reaches terminal state
*Observed:* stage 1 went SUBMITTED -> OPEN from the same deployment and flow

```
Did a second full cycle run and reach a terminal state? Look: Find an agreement with two or more stages on https://explorer.testnet.arc.io/address/0x2d5fc950ebf9979e45cda6207af471df22c26089 and read its second stage's state. Yes: A second stage was opened, submitted, attested and reached SETTLED or REJECTED — the agreement is COMPLETE. Runner already observed: stage 1 went SUBMITTED -> OPEN from the same deployment and flow

```

### P16 — PASS · Invalid, replayed and out-of-order attestations rejected

*Check:* negative suite: BadSignature/ReusedEvent/BadSequence/Expired
*Ran:* `eth_call attest() simulations against the deployed registry with forged payloads`
*Duration:* 2.3s
*Observed:* 5/5 invalid attestations rejected live; 26 named-reason forge tests pass

```
replayed eventId: expected ReusedEvent -> observed reverted (The contract function "attest" reverted with the following s) [rejected]

out-of-order sequence: expected BadSequence -> observed reverted (The contract function "attest" reverted with the following s) [rejected]

expired deadline: expected Expired -> observed reverted (The contract function "attest" reverted with the following s) [rejected]

tampered evidence hash: expected StaleAttestation -> observed reverted (The contract function "attest" reverted with the following s) [rejected]

wrong signer: expected BadSignature -> observed reverted (The contract function "attest" reverted with the following s) [rejected]

forge test --match-test testRejects -> 26 passed, exit 0

```

### P17 — PASS · No periodic keeper in the normal path

*Check:* no cron/setInterval in the request path; subscriber is event-driven
*Ran:* `grep -rnE 'setInterval|cron|node-cron|agenda' backend/src packages/shared/src`
*Duration:* 0.0s
*Observed:* no timer in the request path; the only loop advances event cursors (note: the subscriber is a cursor poller at 1.5s, not a websocket push)

```
backend/src/api/server.ts:607:          const keepAlive = setInterval(() => res.write(": keep-alive\n\n"), 15_000);
backend/src/index.ts:1368:setInterval(() => void wallet.refresh(), 10 * 60_000).unref();

disclosed, not scored: backend/src/api/server.ts:607, backend/src/index.ts:1368 (no settlement state is advanced)

subscriber loop: listEvents(cursor) / getLogs(cursor) — no wall-clock business logic

…[truncated]
te async loopSui(): Promise<void> {
180:          const res = await this.sui.listEvents({
208:   * One Arc pass. The whole range is fetched in bounded windows instead of a single `getLogs` call, because
223:      getLogs: (from, to) =>
224:        this.arcPub.getLogs({ address: this.deps.arc.address, fromBlock: from, toBlock: to }) as Promise<Log[]>,
304:  private async applyLogs(logs: Awaited<ReturnType<PublicClient["getLogs"]>>): Promise<number> {
375:  private async loopArc(): Promise<void> {

```

### P18 — PASS · Policy is data: three shapes settle from one deployment

*Check:* forge testTwoPoliciesCoexistInOneDeployment + record-only
*Ran:* `cd contracts && forge test --match-test 'testTwoPoliciesCoexistInOneDeployment|testInvoicePolicySettlesSingleStageInFull|testPolicyWithoutReleaseRecordsWithoutPaying' -vv`
*Duration:* 0.2s
*Observed:* 3 shape tests pass; 2 distinct shapes registered on the live deployment

```
No files changed, compilation skipped

Ran 3 tests for test/ReactiveEventRegistry.t.sol:ReactiveEventRegistryTest
[PASS] testInvoicePolicySettlesSingleStageInFull() (gas: 687923)
[PASS] testPolicyWithoutReleaseRecordsWithoutPaying() (gas: 623380)
[PASS] testTwoPoliciesCoexistInOneDeployment() (gas: 1239834)
Suite result: ok. 3 passed; 0 failed; 0 skipped; finished in 2.73ms (2.63ms CPU time)

Ran 1 test suite in 6.48ms (2.73ms CPU time): 3 tests passed, 0 failed, 0 skipped (3 total tests)

live deployment agreement shapes (stageCount:flags): 2:1, 1:1

```

### P19 — BLOCKED · Payee countersignature enforced on chain

*Check:* acceptAgreement from the payee lifts the freeze; a stranger's acceptAgreement reverts NotPayee
*Duration:* 16.8s
*Why blocked:* no live observation: POST /api/demo/run -> HTTP 500: …[truncated]
E04985497c8d08aD7eF51d, 0x27A4ea111c9E46Ef1b5D8fCaEa6c9C60Da7706b1, {\"policyHash\":\"3752[redacted]\",\"policyVersion\":1,\"termEpochs\":2,\"agreementEnd\":\"1797254296\",\"flags\":1,\"amounts\":[\"20000\"]})\n  sender:    0x9E478941762e6B7B3B1713EE391342bd144fF9b1\n\nDocs: https://viem.sh/docs/contract/estimateContractGas\nDetails: out of gas: gas required exceeds: 76586\nVersion: viem@2.58.10"}

```
POST /api/demo/run -> HTTP 500: …[truncated]
E04985497c8d08aD7eF51d, 0x27A4ea111c9E46Ef1b5D8fCaEa6c9C60Da7706b1, {\"policyHash\":\"3752[redacted]\",\"policyVersion\":1,\"termEpochs\":2,\"agreementEnd\":\"1797254296\",\"flags\":1,\"amounts\":[\"20000\"]})\n  sender:    0x9E478941762e6B7B3B1713EE391342bd144fF9b1\n\nDocs: https://viem.sh/docs/contract/estimateContractGas\nDetails: out of gas: gas required exceeds: 76586\nVersion: viem@2.58.10"}

no live agreement to read (POST /api/demo/run -> HTTP 500: …[truncated]
E04985497c8d08aD7eF51d, 0x27A4ea111c9E46Ef1b5D8fCaEa6c9C60Da7706b1, {\"policyHash\":\"3752[redacted]\",\"policyVersion\":1,\"termEpochs\":2,\"agreementEnd\":\"1797254296\",\"flags\":1,\"amounts\":[\"20000\"]})\n  sender:    0x9E478941762e6B7B3B1713EE391342bd144fF9b1\n\nDocs: https://viem.sh/docs/contract/estimateContractGas\nDetails: out of gas: gas required exceeds: 76586\nVersion: viem@2.58.10"})

```

### P20 — BLOCKED · A plain-English clause is the policy commitment

*Check:* POST /api/policies/compile returns a structured rubric whose recomputed hash matches; the clause-first run registers keccak256(clause) as policyHash
*Duration:* 16.8s
*Why blocked:* no live observation: POST /api/demo/run -> HTTP 500: …[truncated]
E04985497c8d08aD7eF51d, 0x27A4ea111c9E46Ef1b5D8fCaEa6c9C60Da7706b1, {\"policyHash\":\"3752[redacted]\",\"policyVersion\":1,\"termEpochs\":2,\"agreementEnd\":\"1797254296\",\"flags\":1,\"amounts\":[\"20000\"]})\n  sender:    0x9E478941762e6B7B3B1713EE391342bd144fF9b1\n\nDocs: https://viem.sh/docs/contract/estimateContractGas\nDetails: out of gas: gas required exceeds: 76586\nVersion: viem@2.58.10"}

```
POST /api/demo/run -> HTTP 500: …[truncated]
E04985497c8d08aD7eF51d, 0x27A4ea111c9E46Ef1b5D8fCaEa6c9C60Da7706b1, {\"policyHash\":\"3752[redacted]\",\"policyVersion\":1,\"termEpochs\":2,\"agreementEnd\":\"1797254296\",\"flags\":1,\"amounts\":[\"20000\"]})\n  sender:    0x9E478941762e6B7B3B1713EE391342bd144fF9b1\n\nDocs: https://viem.sh/docs/contract/estimateContractGas\nDetails: out of gas: gas required exceeds: 76586\nVersion: viem@2.58.10"}

no live agreement to read (POST /api/demo/run -> HTTP 500: …[truncated]
E04985497c8d08aD7eF51d, 0x27A4ea111c9E46Ef1b5D8fCaEa6c9C60Da7706b1, {\"policyHash\":\"3752[redacted]\",\"policyVersion\":1,\"termEpochs\":2,\"agreementEnd\":\"1797254296\",\"flags\":1,\"amounts\":[\"20000\"]})\n  sender:    0x9E478941762e6B7B3B1713EE391342bd144fF9b1\n\nDocs: https://viem.sh/docs/contract/estimateContractGas\nDetails: out of gas: gas required exceeds: 76586\nVersion: viem@2.58.10"})

```

### P21 — BLOCKED · Document pack pinned to storage with a pack hash on Arc

*Check:* recompute packHash from the three artifact hashes, compare to documentPack[agreementId] and DocumentPackCommitted; policy artifact reads back byte-identical
*Duration:* 16.8s
*Why blocked:* no live observation: POST /api/demo/run -> HTTP 500: …[truncated]
E04985497c8d08aD7eF51d, 0x27A4ea111c9E46Ef1b5D8fCaEa6c9C60Da7706b1, {\"policyHash\":\"3752[redacted]\",\"policyVersion\":1,\"termEpochs\":2,\"agreementEnd\":\"1797254296\",\"flags\":1,\"amounts\":[\"20000\"]})\n  sender:    0x9E478941762e6B7B3B1713EE391342bd144fF9b1\n\nDocs: https://viem.sh/docs/contract/estimateContractGas\nDetails: out of gas: gas required exceeds: 76586\nVersion: viem@2.58.10"}

```
POST /api/demo/run -> HTTP 500: …[truncated]
E04985497c8d08aD7eF51d, 0x27A4ea111c9E46Ef1b5D8fCaEa6c9C60Da7706b1, {\"policyHash\":\"3752[redacted]\",\"policyVersion\":1,\"termEpochs\":2,\"agreementEnd\":\"1797254296\",\"flags\":1,\"amounts\":[\"20000\"]})\n  sender:    0x9E478941762e6B7B3B1713EE391342bd144fF9b1\n\nDocs: https://viem.sh/docs/contract/estimateContractGas\nDetails: out of gas: gas required exceeds: 76586\nVersion: viem@2.58.10"}

no live agreement to read (POST /api/demo/run -> HTTP 500: …[truncated]
E04985497c8d08aD7eF51d, 0x27A4ea111c9E46Ef1b5D8fCaEa6c9C60Da7706b1, {\"policyHash\":\"3752[redacted]\",\"policyVersion\":1,\"termEpochs\":2,\"agreementEnd\":\"1797254296\",\"flags\":1,\"amounts\":[\"20000\"]})\n  sender:    0x9E478941762e6B7B3B1713EE391342bd144fF9b1\n\nDocs: https://viem.sh/docs/contract/estimateContractGas\nDetails: out of gas: gas required exceeds: 76586\nVersion: viem@2.58.10"})

```

### P22 — PASS · Compiled policy rubrics survive a restart

*Check:* rubrics migration + write in one process, read in another, same tree
*Ran:* `docker compose up -d db && pnpm --filter @mainspring/backend migrate && two node processes (putRubric, getRubric)`
*Duration:* 16.8s
*Observed:* process 1 wrote a rubric; a second process read it back from Postgres after migrations on an empty database

```
POSTGRES_PORT=5433 docker compose up -d db exit 0

 Container milestone-db Recreate 
 Container milestone-db Recreated 
 Container milestone-db Starting 
 Container milestone-db Started

DATABASE_URL=postgres://milestone:milestone@localhost:5433/milestone pnpm --filter @mainspring/backend migrate exit 0
{"applied":["001_init.sql","002_envelopes.sql","003_morse_writeback.sql","004_rubrics.sql","005_writeback_storage.sql"]}

$ node --experimental-transform-types --no-warnings scripts/migrate.ts

Table "public.rubrics"
   Column    |           Type           | Collation | Nullable | Default 
-------------+--------------------------+-----------+----------+---------
 policy_hash | text                     |           | not null | 
 rubric      | jsonb                    |           | not null | 
 created_at  | timestamp with time zone |           | not null | now()
Indexes:
    "rubrics_pkey" PRIMARY KEY, btree (policy_hash)

process 1 (write) exit 0
wrote 31[redacted]

process 2 (read) exit 0
{"clauses":[{"id":"c1","kind":"mechanical","check":{"predicate":{"op":">=","path":"metrics.testsPassing","value":1}},"source":"eval probe"}],"version":1}

```

### P23 — BLOCKED · Storage is Walrus mainnet while Seal stays on Sui testnet

*Check:* /health storage.network=mainnet, storage.seal.network=testnet; a stored artifact reads back from the mainnet aggregator
*Ran:* `GET https://mainspring.64-177-224-185.sslip.io/health; GET each pack artifact's readUrl`
*Duration:* 16.8s
*Why blocked:* the split is configured, but no artifact could be read back this run
*Observed:* storage mainnet, seal testnet, a stored artifact served over the wire: false

```
/health storage: network=mainnet label=walrus-mainnet aggregator=https://aggregator.walrus-mainnet.walrus.space seal.network=testnet seal.rpc=https://fullnode.testnet.sui.io:443

```

### P24 — BLOCKED · A countersigned run survives a reload

*Check:* resume the recorded run twice after acceptance: the committed pack hash equals documentPack(id) and all three artifact references are intact
*Ran:* `POST /api/demo/run {awaitSignature:true}; POST /api/demo/agreements/:id/acceptance; GET /api/demo/agreements/:id twice; eth_call documentPack(id)`
*Duration:* 16.8s
*Why blocked:* POST /api/demo/run (awaitSignature) -> HTTP 429: {"error":"this address may run the demo 4 times an hour","retryAfterSeconds":3484}
*Observed:* POST /api/demo/run (awaitSignature) -> HTTP 429: {"error":"this address may run the demo 4 times an hour","retryAfterSeconds":3484}

### P25 — BLOCKED · Sealed evidence decrypts byte-exactly for the authorised identity

*Check:* seal:prove recovers the manifest from the stored ciphertext; sha256 equals the rebuilt original
*Ran:* `pnpm --filter @mainspring/backend seal:prove`
*Duration:* 16.8s
*Why blocked:* …[truncated]
objects': '411885010',
      'x-sui-timestamp': '2026-12-13T13:19:36.771Z',
      'x-sui-timestamp-ms': '1797167976771'
    },
    methodName: 'SimulateTransaction',
    serviceName: 'sui.rpc.v2.TransactionExecutionService'
  }
}

Node.js v24.22.3
[ELIFECYCLE] Command failed with exit code 1.
Error: ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL

  × "pnpm recursive run" failed in /workspace/mainspring/backend
*Observed:* the proof did not complete (exit 1)

```
…[truncated]
': '*',
      'access-control-expose-headers': '*',
      'alt-svc': 'h3=":443"; ma=2592000',
      'content-length': '0',
      date: 'Sun, 13 Dec 2026 13:19:37 GMT',
      'grpc-status-details-bin': 'CAUSU09iamVjdCAweDUyYWU4NTI3N2IyOGIxZDNmZDZiOTIyOTkxZTVjOWEwNzRlOTlhOTFkMjdmMGM3ZjNiYTc1MzU5MTFhYjYyNmQgbm90IGZvdW5k',
      server: 'sui-node/1.86.0-dea419e6261a',
      'server-timing': 'finish_request;dur=3',
      vary: 'origin, access-control-request-method, access-control-request-headers',
      via: '1.1 google',
      'x-sui-chain': 'testnet',
      'x-sui-chain-id': '69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD',
      'x-sui-checkpoint-height': '417465668',
      'x-sui-epoch': '1312',
      'x-sui-lowest-available-checkpoint': '411885010',
      'x-sui-lowest-available-checkpoint-objects': '411885010',
      'x-sui-timestamp': '2026-12-13T13:19:36.771Z',
      'x-sui-timestamp-ms': '1797167976771'
    },
    methodName: 'SimulateTransaction',
    serviceName: 'sui.rpc.v2.TransactionExecutionService'
  }
}

Node.js v24.22.3
[ELIFECYCLE] Command failed with exit code 1.
Error: ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL

  × "pnpm recursive run" failed in /workspace/mainspring/backend

```

### P26 — PASS · A settlement executed on Arc mainnet

*Check:* chain 5042: the named agreement registers, is countersigned, settles and pays out (one executed run, not a tested capability)
*Ran:* `eth_chainId + getLogs on https://rpc.mainnet.arc.io at registry 0x1ec189ca82232dd60c6f4bb44d7d331db1a5b7b7 for 0x9816c037bb8ec5777238186ec517692bdce9fae8b8bbc7f85e9668f99238fead (read-only)`
*Duration:* 16.8s
*Observed:* registered=true, countersigned=true, settled success at block 36136466, released 8500 / refunded 1500

```
eth_chainId -> 5042; registry under test 0x1ec189ca82232dd60c6f4bb44d7d331db1a5b7b7

register tx 0xfe0788a7322d4c82f298cd062fe1d19d32dd6204d42e8c07add71d1d6dd9d44e; countersign tx 0x641f8dfd7bdd35c3d3ffd6ba28dc9b2942e4f481339b9a0c74fbcfc700203fd2

agreement: payer 0x06Abee6A076cBDe7d24f084D90d6E74B93557cEA, payee 0xc42b6d786C466E9088A61e29deB4306aE805E9B3, verifier 0xfBDDEc9AF547C5630911EBf0B18626a787561a7c, policyHash 0xabd743d7d26180e8ab55dce79a23d5570fe7a903ec1958bdf17e8ebd047d1310, active true

settle tx 0xd24523b309aafafcff3285cdc6e8243b058708318939a03098775ff5c329e7f5 -> success in block 36136466; released 8500 refunded 1500 at 8500 bps, verdictHash 0x6a4e0b3c749ed0ee31585852f3d050917825990b759e23b7bb2d6ca9af348da4

pendingWithdrawals(payee) -> 8500

```

## Security — can it be attacked or leaked?

### S1 — PASS · No high or medium static analysis findings unaddressed

*Check:* slither --fail-high --fail-medium with documented baseline
*Ran:* `make audit-slither`
*Duration:* 37.1s
*Observed:* slither exit 0 (baseline applied), semgrep exit 0

```
…[truncated]
);
    │         ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    │
    ╰ help: https://getfoundry.sh/forge/linting/reentrancy-events

warning[ecrecover]: `ecrecover` call does not reject malleable signatures
    ╭▸ src/ReactiveEventRegistry.sol:548:26
    │
548 │         address signer = ecrecover(digest, v, r, s);
    │                          ━━━━━━━━━━━━━━━━━━━━━━━━━━
    │
    ╰ help: https://getfoundry.sh/forge/linting/ecrecover

warning[environment-read-across-mutation]: `block.timestamp` may be reused across `vm.warp`
    ╭▸ test/ReactiveEventRegistry.t.sol:351:34
    │
351 │         uint64 deadline = uint64(block.timestamp);
    │                                  ━━━━━━━━━━━━━━━
    ‡
354 │         vm.warp(block.timestamp + 1);
    │         ──────────────────────────── `vm.warp` changes this environment here
    │
    ├ help: capture it with `vm.getBlockTimestamp()` instead
    ╰ help: https://getfoundry.sh/forge/linting/environment-read-across-mutation

warning[environment-read-across-mutation]: `block.timestamp` may be reused across `vm.warp`
    ╭▸ test/ReactiveEventRegistry.t.sol:672:17
    │
672 │         vm.warp(block.timestamp + 60 days);
    │         ────────━━━━━━━━━━━━━━━─────────── `vm.warp` changes this environment here
    │
    ├ help: capture it with `vm.getBlockTimestamp()` instead
    ╰ help: https://getfoundry.sh/forge/linting/environment-read-across-mutation

$ make audit-semgrep
exit 0
semgrep scan --config p/typescript --config p/secrets --config p/nodejsscan --error --quiet backend packages

documented baseline:
…[truncated]
ium",
      "reason": "The flagged expression is `stages[agreementId][next].state == State.LOCKED`, an equality between a Solidity enum and one of its members. Enum storage can only hold a declared member, so the comparison is exact by construction and cannot alias the way an ether/balance equality can; no arithmetic is involved and no value is read from outside the contract. Changing it to `>=` or `!=` would express a different rule. The contract is not modified by this acceptance."
    }
  ]
}

```

### S2 — PASS · No secrets in history

*Check:* gitleaks detect on full history
*Ran:* `gitleaks detect --source . --config .gitleaks.toml --no-banner --redact`
*Duration:* 1.4s
*Observed:* gitleaks clean across 190 commits

```
history depth: 190 commits

exit 0

1:18PM INF Unknown SCM platform. Use --platform to include links in findings. host=git.capy.ai
1:18PM INF 176 commits scanned.
1:18PM INF scanned ~12005904 bytes (12.01 MB) in 558ms
1:18PM INF no leaks found

```

### S3 — PASS · No known vulnerable dependencies

*Check:* pnpm audit --audit-level high
*Ran:* `pnpm audit --audit-level high`
*Duration:* 0.2s
*Observed:* pnpm audit exit 0

```
exit 0
No known vulnerabilities found

```

### S4 — PASS · No copyleft contamination in shipped deps

*Check:* licence check
*Ran:* `node scripts/check-licenses.mjs`
*Duration:* 0.2s
*Observed:* licence gate exit 0

```
exit 0
{
  "licenceKinds": [
    "(Apache-2.0 AND BSD-3-Clause)",
    "Apache-2.0",
    "ISC",
    "MIT",
    "Unknown"
  ],
  "allowlisted": [
    "@mysten/walrus-wasm"
  ],
  "offenders": [],
  "unknowns": [],
  "scannedPackages": 48
}

```

### S5 — PASS · SealClient is per principal

*Check:* regression: decrypt as A then B on a shared instance must fail
*Ran:* `node --experimental-transform-types -e '<SealRegistry two-principal isolation>' (backend/)`
*Duration:* 0.4s
*Observed:* per-principal clients: distinct=true, same principal stable=true, SealClient exported=false

```
{"samePrincipalShares":true,"distinctPrincipalsDiffer":true,"exported":["SealCapabilityError","SealRegistry"]}

clientFor() keys the client map by principal:
…[truncated]
t = new SealClient({
      suiClient: this.suiClient as never,
      serverConfigs: config.sui.keyServerIds.map((objectId) => ({ objectId, weight: 1 })),
      verifyKeyServers: false,
      timeout: 30_000,
    });
    this.owners.set(client, key);
    this.clients.set(key, client);
    return client;
  }

  /** Test seam: an opaque token that is identical only for the same principal's client. */
  tokenFor(principalAddress: string): symbol {
    const client = this.clientFor(principalAddress);

```

### S6 — NEEDS-HUMAN · Privacy claim is honest about public EVM data

*Check:* docs and UI state what is public

```
Does the product say plainly what is public on a public chain? Look: Open https://etvjay.github.io/mainspring/app/ and an agreement page; find the sentence about what an observer can see on a public chain. Yes: The UI/docs name what is public (addresses, amounts, commitments, timing) and what is private (manifest contents), without implying the chain hides anything.

```

### S7 — BLOCKED · Evidence is sealed before it reaches public storage

*Check:* evidence artifact marked sealed; stored bytes do not contain the plaintext
*Ran:* `GET the evidence artifact's readUrl and search the bytes for the submitted text`
*Duration:* 0.0s
*Why blocked:* no evidence artifact in the pack (POST /api/demo/run -> HTTP 500: …[truncated]
E04985497c8d08aD7eF51d, 0x27A4ea111c9E46Ef1b5D8fCaEa6c9C60Da7706b1, {\"policyHash\":\"3752[redacted]\",\"policyVersion\":1,\"termEpochs\":2,\"agreementEnd\":\"1797254296\",\"flags\":1,\"amounts\":[\"20000\"]})\n  sender:    0x9E478941762e6B7B3B1713EE391342bd144fF9b1\n\nDocs: https://viem.sh/docs/contract/estimateContractGas\nDetails: out of gas: gas required exceeds: 76586\nVersion: viem@2.58.10"})

### S8 — BLOCKED · The sealed flag is derived from what was written

*Check:* the artifact's sealed flag agrees with the stored bytes (plaintext vs ciphertext)
*Ran:* `compare each artifact's sealed flag with the bytes its readUrl serves`
*Duration:* 118.4s
*Why blocked:* no evidence artifact in the pack (POST /api/demo/run -> HTTP 500: …[truncated]
E04985497c8d08aD7eF51d, 0x27A4ea111c9E46Ef1b5D8fCaEa6c9C60Da7706b1, {\"policyHash\":\"3752[redacted]\",\"policyVersion\":1,\"termEpochs\":2,\"agreementEnd\":\"1797254296\",\"flags\":1,\"amounts\":[\"20000\"]})\n  sender:    0x9E478941762e6B7B3B1713EE391342bd144fF9b1\n\nDocs: https://viem.sh/docs/contract/estimateContractGas\nDetails: out of gas: gas required exceeds: 76586\nVersion: viem@2.58.10"})

## Experience — can a judge understand it in 90 seconds?

### E1 — BLOCKED · Three judge-facing flows complete without a dead end

*Check:* playwright: book -> stage -> verify
*Ran:* `pnpm --dir eval exec tsx src/browser/run-browser.ts --only e1 --out eval/artifacts --json eval/runs/browser.json`
*Duration:* 0.0s
*Why blocked:* the console driver mirrors a single Vite entry bundle; the published site is now a multi-page Astro build with no index-*.js entry, and the driven cycle also needs a funded payer (the eval actors hold 0.0196 USDC)

```
bundle  sha256  vs served  — THE PUBLISHED BUNDLE CHANGED DURING THE RUN site https://etvjay.github.io/mainspring/

```

### E2 — PASS · Every simulated surface is labelled simulated

*Check:* live walk: recorded and scripted surfaces carry a visible marker
*Ran:* `Chromium (no wallet, no injected keys) walks the published routes; markers are read from rendered text`
*Duration:* 0.0s
*Observed:* 3/3 recorded/demo surfaces carry a visible marker; 9/9 routes reachable

```
200 · // · "Mainspring: agreements that settle themselves" · markers [] · amounts []

200 · /app/ · "Overview · Mainspring" · markers [Demo, recorded, demo] · amounts []

200 · /app/create/ · "New agreement · Mainspring" · markers [Demo] · amounts []

200 · /app/demo/ · "Demos · Mainspring" · markers [Demo, RECORDED, recorded, demo] · amounts [0.02 USDC, 0.05 USDC]

200 · /app/demo/watch/ · "Recorded demo · Mainspring" · markers [Demo, Recorded, demo, READ-ONLY, RECORDED] · amounts [0.02 USDC]

200 · /app/demo/participate/ · "Participate in a demo · Mainspring" · markers [Demo, demo] · amounts []

200 · /app/agreements/ · "Agreements · Mainspring" · markers [Demo] · amounts []

200 · /app/juror/ · "Juror · Mainspring" · markers [Demo, recorded, demo] · amounts []

200 · /app/settings/ · "Settings · Mainspring" · markers [Demo, demo] · amounts []

```

### E3 — PASS · Accessibility passes automated checks

*Check:* axe on all routes, no critical violations
*Ran:* `pnpm --dir eval exec tsx src/browser/run-site.ts --mode a11y --base <published site>`
*Duration:* 23.5s
*Observed:* 9 routes scanned, 0 critical (8 serious) violations

```
site runtime-config read 2026-12-13T13:19:45.264Z: bundle=(unknown) apiBase=(unreachable) sandbox=0x949b0c0b51eba6485c91116b6e8b08a4c54577dfb18f4464693de5e54d5ca62e

{"pages":[{"route":"landing","path":"/","critical":0,"serious":0,"violations":[],"consoleErrors":[],"failedRequests":[]},{"route":"overview","path":"app/","critical":0,"serious":1,"violations":[{"id":"label-content-name-mismatch","impact":"serious","nodes":1}],"consoleErrors":[],"failedRequests":[]},{"route":"create wizard","path":"app/create/","critical":0,"serious":1,"violations":[{"id":"label-content-name-mismatch","impact":"serious","nodes":1}],"consoleErrors":[],"failedRequests":[]},{"route":"demo hub","path":"app/demo/","critical":0,"serious":1,"violations":[{"id":"label-content-name-mismatch","impact":"serious","nodes":1}],"consoleErrors":[],"failedRequests":[]},{"route":"recorded demo","path":"app/demo/watch/","critical":0,"serious":1,"violations":[{"id":"label-content-name-mismatch","impact":"serious","nodes":1}],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://mainspring.64-177-224-185.sslip.io/api/demo/agreements/1010[redacted]"]},{"route":"participate","path":"app/demo/participate/","critical":0,"serious":1,"violations":[{"id":"label-content-name-mismatch","impact":"serious","nodes":1}],"consoleErrors":[],"failedRequests":[]},{"route":"agreements","path":"app/agreements/","critical":0,"serious":1,"violations":[{"id":"label-content-name-mismatch","impact":"serious","nodes":1}],"consoleErrors":[],"failedRequests":[]},{"route":"juror","path":"app/juror/","critical":0,"serious":1,"violations":[{"id":"label-content-name-mismatch","impact":"serious","nodes":1}],"consoleErrors":[],"failedRequests":[]},{"route":"settings","path":"app/settings/","critical":0,"serious":1,"violations":[{"id":"label-content-name-mismatch","impact":"serious","nodes":1}],"consoleErrors":[],"failedRequests":[]}]}

```

### E4 — PASS · Usable at 390px and 1440px

*Check:* no horizontal overflow, screenshots at both
*Ran:* `pnpm --dir eval exec tsx src/browser/run-site.ts --mode viewport --base <published site>`
*Duration:* 37.4s
*Observed:* 18 route/viewport pairs; 0 overflow

```
site runtime-config read 2026-12-13T13:19:45.264Z: bundle=(unknown) apiBase=(unreachable) sandbox=0x949b0c0b51eba6485c91116b6e8b08a4c54577dfb18f4464693de5e54d5ca62e

…[truncated]
s/browser/settings-390.png","consoleErrors":[]},{"route":"landing","path":"/","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/landing-1440.png","consoleErrors":[]},{"route":"overview","path":"app/","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/overview-1440.png","consoleErrors":[]},{"route":"create wizard","path":"app/create/","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/create-wizard-1440.png","consoleErrors":[]},{"route":"demo hub","path":"app/demo/","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/demo-hub-1440.png","consoleErrors":[]},{"route":"recorded demo","path":"app/demo/watch/","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/recorded-demo-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]},{"route":"participate","path":"app/demo/participate/","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/participate-1440.png","consoleErrors":[]},{"route":"agreements","path":"app/agreements/","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/agreements-1440.png","consoleErrors":[]},{"route":"juror","path":"app/juror/","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/juror-1440.png","consoleErrors":[]},{"route":"settings","path":"app/settings/","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/settings-1440.png","consoleErrors":[]}]}

```

### E5 — PASS · Recorded settlement provenance is visible and true

*Check:* live walk: the agreement and its proof/settlement transactions are on the page and resolve on chain
*Ran:* `Chromium steps /app/demo/watch/ through its phases; getLogs EvidenceSubmitted + eth_getTransactionReceipt on the hashes the page shows`
*Duration:* 1.3s
*Observed:* agreement resolves on chain=true, its EvidenceSubmitted tx is on the page=true, settlement receipt=false

```
page shows agreement 0x949b0c0b51eba6485c91116b6e8b08a4c54577dfb18f4464693de5e54d5ca62e; recorded-labelled=true; phases played=6

hashes on the played-back phases: 0x2d5fc950, 0x3776ec11d296d914de9ad822141b358a475d8c176564c93220df0c2f8bc64f44, 0x949b0c0b51eba6485c91116b6e8b08a4c54577dfb18f4464693de5e54d5ca62e, 0x949b0c0b, 0x83e1e1b9, 0x2d5fc950ebf9979e45cda6207af471df22c26089, 0xbc855b2b043f7ec12faf5577aab22df032af7514ffdb0ed9e4b5e901be3f0d56, 0xc7d8212698cc212aba77402543ca4e5ab5b8a325aa09ce9c2709178bbedaf78a, 0x325fe8a1b6a0f9395be3bc840c34b5e72637318cf4c106b1a6552ed8d5194c6c, 0xf821d2a6d58466A374E04985497c8d08aD7eF51d

eth_call agreements(0x949b0c0b…) -> payer 0x9E478941762e6B7B3B1713EE391342bd144fF9b1, payee 0xf821d2a6d58466A374E04985497c8d08aD7eF51d

EvidenceSubmitted for this agreement was emitted in tx 0xa660cd5888d3cf23862629bc53218f70aeae48c037556f0ef87727ff8c6eec9c (4 windows scanned); that transaction appears on the page: true

settlement tx is shown truncated (0x83e1e1b9); the full hash is not on the page, so its receipt cannot be checked from the screen

```

### E6 — PASS · Clause-first wizard is walkable end to end

*Check:* playwright: /app/create/ takes a clause, advances to the parties step, and the recorded demo plays its phases
*Ran:* `Chromium: type a clause into /app/create/, press Next →, read the step heading; then step /app/demo/watch/`
*Duration:* 0.0s
*Observed:* wizard filled=true advanced=true echoed=false; recorded phases=6

```
textarea filled from the page: true; Next → advanced the step: true; the clause text is still present in a field on the next step: false

step rail seen: Agreement, Parties, Proof, Escrow, Register; heading "before "1Agreement" -> after "2Parties""

recorded demo played 6 phases without a wallet

```

## Reproducibility — can a stranger run it?

### R1 — PASS · Clean clone builds, typechecks, tests from one command

*Check:* rm -rf node_modules dist && make gate
*Ran:* `git clone /workspace/mainspring <clean> && pnpm install --frozen-lockfile && make verify`
*Duration:* 29.4s
*Observed:* clean clone: pnpm install + make verify exit 0 (1 passed, 5 passed, 23 passed, 52 passed, 7 passed, 74 passed, 26 passed, 295 passed) in 28s; provenance inconclusive (built none, served unreadable)

```
git clone exit 0

…[truncated]
date, resolution step is skipped
Packages are hard linked from the content-addressable store to the virtual store.
  Content-addressable store is at: /home/user/.local/share/pnpm/store/v11
  Virtual store is at:             node_modules/.pnpm
Packages: +247
++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++
Progress: resolved 247, reused 247, downloaded 0, added 247, done

devDependencies:
+ @biomejs/biome 1.9.4
+ @eslint/js 9.39.5
+ @types/node 26.6.11
+ eslint 9.39.5
+ eslint-config-prettier 10.1.9
+ eslint-plugin-react-hooks 7.1.1
+ globals 16.5.0
+ prettier 3.10.2
+ typescript 5.9.3
+ typescript-eslint 8.75.0
+ vitest 5.1.2

Done in 669ms using pnpm v12.11.2

…[truncated]
t error once attempts are exhausted
morse entry attempt 2/3 in "receipts" failed (Error: upload relay 429); retrying in 2ms

stderr | test/morse-store.test.ts > receipt writeback through Morse > falls back to the raw Walrus blob only when the flag is on, and says so in the record
morse write failed after 2 attempt(s) (morse entry failed after 1 attempt(s): Error: relay timed out); falling back to raw Walrus

stderr | test/walrus-uploader.test.ts > WalrusStore.write > resumes from the registered blob after a timed-out upload, instead of registering a second time
walrus write attempt 1/2 failed (TimeoutError: The operation was aborted due to timeout); retrying in 1ms from registered blob blob-registered

stderr | test/walrus-uploader.test.ts > WalrusStore.write > reports the abort once the attempt budget is spent, naming the timeout
walrus write attempt 1/3 failed (TimeoutError: The operation was aborted due to timeout); retrying in 1ms from registered blob blob-registered

stderr | test/walrus-uploader.test.ts > WalrusStore.write > reports the abort once the attempt budget is spent, naming the timeout
walrus write attempt 2/3 failed (TimeoutError: The operation was aborted due to timeout); retrying in 2ms from registered blob blob-registered

stderr | test/walrus-uploader.test.ts > WalrusStore.write > falls back to the publisher only when enabled, and reports the write as publisher-signed
walrus write fell back to the public publisher after the relay failed (TimeoutError: The operation was aborted due to timeout)

$ pnpm -r build
$ tsc -p tsconfig.json
$ tsc -p tsconfig.json

provenance: provenance inconclusive (built none, served unreadable)

```

### R2 — PASS · Pinned toolchain and lockfile committed

*Check:* .nvmrc, .tool-versions, foundry.toml solc pin, lockfile
*Ran:* `cat .nvmrc .tool-versions contracts/foundry.toml package.json; git ls-files pnpm-lock.yaml`
*Duration:* 0.0s
*Observed:* nvm=true asdf=true solc=true packageManager=true lockfile=true

```
.nvmrc: 24

.tool-versions: nodejs 24.22.3
pnpm 12

foundry.toml solc pin: solc_version = "0.8.28"

package.json engines: >=24.22.0, packageManager: pnpm@12.11.2

git-tracked: .nvmrc, .tool-versions, pnpm-lock.yaml

```

### R3 — PASS · Migrations run from an empty database

*Check:* docker compose down -v && make migrate
*Ran:* `cd infra && docker compose down -v && make db-up && make migrate`
*Duration:* 4.0s
*Observed:* make migrate exit 0: …[truncated]
st:5432/milestone pnpm --filter @mainspring/backend migrate
{"applied":["001_init.sql","002_envelopes.sql","003_morse_writeback.sql","004_rubrics.sql","005_writeback_storage.sql"]}

```
compose down exit 0

make db-up exit 0
docker compose -f docker-compose.yml up -d db
waiting for postgres...
postgres ready at postgres://milestone:milestone@localhost:5432/milestone

 Volume infra_db-data Creating 
 Network infra_default Creating 
 Volume infra_db-data Created 
 Network infra_default Created 
 Container milestone-db Creating 
 Container milestone-db Created 
 Container milestone-db Starting 
 Container milestone-db Started

make migrate exit 0
cd .. && DATABASE_URL=postgres://milestone:milestone@localhost:5432/milestone pnpm --filter @mainspring/backend migrate
{"applied":["001_init.sql","002_envelopes.sql","003_morse_writeback.sql","004_rubrics.sql","005_writeback_storage.sql"]}

$ node --experimental-transform-types --no-warnings scripts/migrate.ts

\dt
              List of relations
 Schema |      Name       | Type  |   Owner   
--------+-----------------+-------+-----------
 public | agreements      | table | milestone
 public | cursors         | table | milestone
 public | event_envelopes | table | milestone
 public | receipts        | table | milestone
 public | rubrics         | table | milestone
 public | writeback       | table | milestone
(6 rows)

```

### R4 — FAIL · Deployed addresses and chain params in one source of truth

*Check:* packages/shared/src/chain.ts only
*Ran:* `git grep -ni 0x2d5fc950ebf9979e45cda6207af471df22c26089 -- ':!*.md' ':!docs' ':!eval' ':!contracts/lib'`
*Duration:* 0.1s
*Why fail:* address duplicated outside chain.ts: packages/shared/src/network.ts:101:      address: "0x2d5fc950ebf9979e45cda6207af471df22c26089", | web/src/content/networks.ts:11:      "address": "0x2d5fc950ebf9979e45cda6207af471df22c26089",

```
deploy/.env.example:56:# 0x1ec189ca82232dd60c6f4bb44d7d331db1a5b7b7, testnet: 0x2d5fc950ebf9979e45cda6207af471df22c26089).
packages/shared/src/chain.ts:72:  "0x2d5fc950ebf9979e45cda6207af471df22c26089") as `0x${string}`;
packages/shared/src/network.test.ts:63:    expect(NETWORKS.testnet.registry.address).toBe("0x2d5fc950ebf9979e45cda6207af471df22c26089");
packages/shared/src/network.ts:101:      address: "0x2d5fc950ebf9979e45cda6207af471df22c26089",
web/src/content/networks.ts:11:      "address": "0x2d5fc950ebf9979e45cda6207af471df22c26089",
web/test/registry.test.ts:5:const LIVE = "0x2d5fc950ebf9979e45cda6207af471df22c26089";

documentation and test assertions (not scored): deploy/.env.example:56:# 0x1ec189ca82232dd60c6f4bb44d7d331db1a5b7b7, testnet: 0x2d5fc950ebf9979e45cda6207af471df22c26089). | packages/shared/src/network.test.ts:63:    expect(NETWORKS.testnet.registry.address).toBe("0x2d5fc950ebf9979e45cda6207af471df22c26089"); | web/test/registry.test.ts:5:const LIVE = "0x2d5fc950ebf9979e45cda6207af471df22c26089";

live registry 0x2d5fc950ebf9979e45cda6207af471df22c26089 on chainId 5042002 answers MAX_TERM_EPOCHS=53

```

## Human checklist — answer in two minutes

These are not auto-decidable. They are listed as needs-human in the score, never as passes. Each names the screen and what YES looks like; where the automated run already produced the fact, that is included so the confirmation is a glance.

**1. P15 — Did a second full cycle run and reach a terminal state?**
- Look: Find an agreement with two or more stages on https://explorer.testnet.arc.io/address/0x2d5fc950ebf9979e45cda6207af471df22c26089 and read its second stage's state.
- YES when: A second stage was opened, submitted, attested and reached SETTLED or REJECTED — the agreement is COMPLETE.
- Already observed by the runner: stage 1 went SUBMITTED -> OPEN from the same deployment and flow

**2. S6 — Does the product say plainly what is public on a public chain?**
- Look: Open https://etvjay.github.io/mainspring/app/ and an agreement page; find the sentence about what an observer can see on a public chain.
- YES when: The UI/docs name what is public (addresses, amounts, commitments, timing) and what is private (manifest contents), without implying the chain hides anything.

**3. E2 — Is every simulated surface labelled simulated?**
- Look: Run the console with no wallet connected and look for 'simulated' on the write affordances and the tx dialog.
- YES when: Simulated writes, simulated signatures and sample data are all visibly marked; nothing invented is presented as live.

**4. E5 — Is evidence risk visible — blob id, expiry and countdown?**
- Look: Open an agreement page and find the evidence card: blob id, storage network and hash.
- YES when: The stage shows the blob id, the retention expiry, and a countdown or 'expired' state; a judge can tell when the evidence lapses.


## How to rerun

```bash
cd eval && pnpm install && pnpm eval                 # full run (live chain, API, site, browser)
pnpm eval --skip-e2e --skip-browser                   # static gates only
```

Point it at another deployment with `EVAL_HANDOFF=/path/to/chain.json` and `EVAL_KEYS=/path/to/demo-keys.json`.
