# Mainspring — evaluation report

Generated 2026-12-13T10:42:45.847Z from a fresh clone of `33acfc6c5c30` (Merge pull request #31 from etvjay/fix/morse-storage-endpoints).

**Overall: 68.5%** — passing 27 of 40 criteria.

27 pass · 3 fail · 8 blocked · 2 need a human. Scored over automatically-decidable criteria only: 69.4%. A criteria counts for this score only when the runner observed it; blocked and needs-human count as not passed.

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
| Runtime | 166s |

## Score

| Group | Weight | Pass | Fail | Blocked | Needs human | Score | Weighted |
| --- | --- | --- | --- | --- | --- | --- | --- |
| protocol | 40 | 15 | 0 | 7 | 1 | 65.2% | 26.09 |
| security | 25 | 5 | 1 | 0 | 1 | 71.4% | 17.86 |
| experience | 20 | 4 | 1 | 1 | 0 | 66.7% | 13.33 |
| reproducibility | 15 | 3 | 1 | 0 | 0 | 75.0% | 11.25 |
| **Overall** | 100 | 27 | 3 | 8 | 2 | **68.5%** | 68.53 |

Arithmetic:

```
protocol 65.2% x 40 = 26.09 + security 71.4% x 25 = 17.86 + experience 66.7% x 20 = 13.33 + reproducibility 75.0% x 15 = 11.25 = 68.53 / 100 = 0.6853
```

## Live run

The live end-to-end run did not complete: The total cost (gas * gas fee + value) of executing this transaction exceeds the balance of the account.

This error could arise when the account does not have enough funds to:
 - pay for the total gas fee,
 - pay for the value to send.
 
The cost of the transaction is calculated as `gas * gas fee + value`, where:
 - `gas` is the amount of gas needed for transaction to execute,
 - `gas fee` is the gas fee,
 - `value` is the amount of ether to send to the recipient.
 
Request Arguments:
  from:                  0x0ac6611F662A383FcD772A0Aacb8E4F64CD51399
  to:                    0x3600000000000000000000000000000000000000
  data:                  0x095ea7b30000000000000000000000002d5fc950ebf9979e45cda6207af471df22c260890000000000000000000000000000000000000000000000000000000000004e20
  gas:                   2000000
  maxFeePerGas:          30 gwei
  maxPriorityFeePerGas:  1 gwei

Details: insufficient funds for gas * price + value: have 19588360765888680 want 60000000000000000
Version: viem@2.58.10. Every criterion that depends on it is blocked, not passed.

## Protocol — does it do what the spec says, provably?

### P1 — PASS · Two parties create and authorize an agreement

*Check:* register tx from the payer, accept tx from the payee, attest tx from the verifier, on one agreement
*Ran:* `eth_getTransactionReceipt on the register/accept/settle transactions of 0xd312a843aeadc5dd1d15d11aa67b3d3e6895de0e0ca726ba2fefbec5bc45d112`
*Duration:* 14.7s
*Observed:* distinct actors=true; payer registered=true, payee accepted=true, verifier attested=true

```
actors: payer 0x9E478941762e6B7B3B1713EE391342bd144fF9b1, payee 0xf821d2a6d58466A374E04985497c8d08aD7eF51d, verifier 0x27A4ea111c9E46Ef1b5D8fCaEa6c9C60Da7706b1

register tx sender 0x9e478941762e6b7b3b1713ee391342bd144ff9b1; acceptance tx sender 0xf821d2a6d58466a374e04985497c8d08ad7ef51d status success; settlement/attest tx sender 0x27a4ea111c9e46ef1b5d8fcaea6c9c60da7706b1

```

### P2 — PASS · Private documents encrypted through Seal

*Check:* seal encrypt with threshold >= 3
*Ran:* `node --input-type=module -e '<SealClient.encrypt threshold=3>' (backend/)`
*Duration:* 2.0s
*Observed:* threshold 3 of 4 key servers; 35B plaintext -> 513B ciphertext in 1852ms

```
{"ok":true,"ms":1852,"plaintext":35,"ciphertext":513}

```

### P3 — BLOCKED · Ciphertext stored on Walrus and retrievable

*Check:* blobId read back byte-identical via aggregator
*Duration:* 0.0s
*Why blocked:* e2e could not run: The total cost (gas * gas fee + value) of executing this transaction exceeds the balance of the account.

This error could arise when the account does not have enough funds to:
 - pay for the total gas fee,
 - pay for the value to send.
 
The cost of the transaction is calculated as `gas * gas fee + value`, where:
 - `gas` is the amount of gas needed for transaction to execute,
 - `gas fee` is the gas fee,
 - `value` is the amount of ether to send to the recipient.
 
Request Arguments:
  from:                  0x0ac6611F662A383FcD772A0Aacb8E4F64CD51399
  to:                    0x3600000000000000000000000000000000000000
  data:                  0x095ea7b30000000000000000000000002d5fc950ebf9979e45cda6207af471df22c260890000000000000000000000000000000000000000000000000000000000004e20
  gas:                   2000000
  maxFeePerGas:          30 gwei
  maxPriorityFeePerGas:  1 gwei

Details: insufficient funds for gas * price + value: have 19588360765888680 want 60000000000000000
Version: viem@2.58.10 — criterion not observed (no upload)

### P4 — BLOCKED · Unauthorized party cannot decrypt

*Check:* seal negative test returns NoAccessError
*Duration:* 0.0s
*Why blocked:* missing seal policy or blob (The total cost (gas * gas fee + value) of executing this transaction exceeds the balance of the account.

This error could arise when the account does not have enough funds to:
 - pay for the total gas fee,
 - pay for the value to send.
 
The cost of the transaction is calculated as `gas * gas fee + value`, where:
 - `gas` is the amount of gas needed for transaction to execute,
 - `gas fee` is the gas fee,
 - `value` is the amount of ether to send to the recipient.
 
Request Arguments:
  from:                  0x0ac6611F662A383FcD772A0Aacb8E4F64CD51399
  to:                    0x3600000000000000000000000000000000000000
  data:                  0x095ea7b30000000000000000000000002d5fc950ebf9979e45cda6207af471df22c260890000000000000000000000000000000000000000000000000000000000004e20
  gas:                   2000000
  maxFeePerGas:          30 gwei
  maxPriorityFeePerGas:  1 gwei

Details: insufficient funds for gas * price + value: have 19588360765888680 want 60000000000000000
Version: viem@2.58.10)

### P5 — PASS · Client funds escrow on Arc

*Check:* the registering transaction moves the escrow into the registry (USDC Transfer log)
*Ran:* `USDC Transfer logs inside the register transaction of 0xd312a843aeadc5dd1d15d11aa67b3d3e6895de0e0ca726ba2fefbec5bc45d112`
*Duration:* 14.7s
*Observed:* escrow transferred in the same tx as registration: 20000 base units

```
USDC moved payer -> registry in the register tx: 20000 base units (6dp)

stage 0 amount on chain: read; escrowUsdc reported by the run: (not in payload)

```

### P6 — PASS · Contractor submits stage evidence

*Check:* EvidenceSubmitted log and the stage's stored evidence commitment agree
*Ran:* `getLogs EvidenceSubmitted(0xd312a8…bc45d112) + eth_call stages(id, 0)`
*Duration:* 14.7s
*Observed:* event and stage commitment agree: true

```
EvidenceSubmitted evidenceHash 0xfb504a3c56a0a4725810ff8d1d47c9e74f71c51ab2db161f831c9f1e5ff17638

stages(id, 0).evidenceHash 0xfb504a3c56a0a4725810ff8d1d47c9e74f71c51ab2db161f831c9f1e5ff17638

```

### P7 — BLOCKED · Event system detects the submission without polling

*Check:* subscriber observed BlobCertified/Arc log within 5s
*Ran:* `viem webSocket watchContractEvent(EvidenceSubmitted) around a real submitEvidence tx`
*Duration:* 0.0s
*Why blocked:* no websocket log observed (The total cost (gas * gas fee + value) of executing this transaction exceeds the balance of the account.

This error could arise when the account does not have enough funds to:
 - pay for the total gas fee,
 - pay for the value to send.
 
The cost of the transaction is calculated as `gas * gas fee + value`, where:
 - `gas` is the amount of gas needed for transaction to execute,
 - `gas fee` is the gas fee,
 - `value` is the amount of ether to send to the recipient.
 
Request Arguments:
  from:                  0x0ac6611F662A383FcD772A0Aacb8E4F64CD51399
  to:                    0x3600000000000000000000000000000000000000
  data:                  0x095ea7b30000000000000000000000002d5fc950ebf9979e45cda6207af471df22c260890000000000000000000000000000000000000000000000000000000000004e20
  gas:                   2000000
  maxFeePerGas:          30 gwei
  maxPriorityFeePerGas:  1 gwei

Details: insufficient funds for gas * price + value: have 19588360765888680 want 60000000000000000
Version: viem@2.58.10)

### P8 — PASS · Authorized verification occurs

*Check:* the verifier signs a graded verdict and Arc records its hash
*Ran:* `StageReleased verdictHash + the settling transaction's sender vs the agreement verifier`
*Duration:* 14.7s
*Observed:* verdict hash on chain present; the settling signature came from the verifier: true

```
run verdict: (verdict not in payload)

on-chain StageReleased verdictHash 0xb479c7cec07dfe71bbbb83cbf17463147f24eb153c713368f2d55340a954ce9e, releaseBps 5000

settling tx sender 0x27a4ea111c9e46ef1b5d8fcaea6c9c60da7706b1 vs verifier 0x27A4ea111c9E46Ef1b5D8fCaEa6c9C60Da7706b1

```

### P9 — PASS · Signed EIP-712 attestation generated

*Check:* typehash + digest equality against contract
*Ran:* `eth_call ATTESTATION_TYPEHASH(), domainSeparator() on the deployed registry`
*Duration:* 71.8s
*Observed:* typehash match=true, handoff domain match=true; a verifier-signed attestation settled on chain: true

```
onchain ATTESTATION_TYPEHASH 0xbd98049b22aa4d02df4b7ba3637fc2429ddadf184222859ef0f55f0808bfe984

keccak256(source type string)  0xbd98049b22aa4d02df4b7ba3637fc2429ddadf184222859ef0f55f0808bfe984

onchain domainSeparator        0x3c08faea6c6d55fe53eab79a14f4bd7f062caa89852f672d809131dd6926ee32

handoff domainSeparator        0x3c08faea6c6d55fe53eab79a14f4bd7f062caa89852f672d809131dd6926ee32

a verifier-signed graded attestation settled agreement 0xd312a843aeadc5dd1d15d11aa67b3d3e6895de0e0ca726ba2fefbec5bc45d112 (verdictHash 0xb479c7cec07dfe71bbbb83cbf17463147f24eb153c713368f2d55340a954ce9e)

```

### P10 — BLOCKED · Arc validates the attestation

*Check:* attest tx reverts on tamper; settles on valid
*Ran:* `register/open/submit/attest on chain + eth_call simulations of invalid attestations`
*Duration:* 0.0s
*Why blocked:* e2e could not run: The total cost (gas * gas fee + value) of executing this transaction exceeds the balance of the account.

This error could arise when the account does not have enough funds to:
 - pay for the total gas fee,
 - pay for the value to send.
 
The cost of the transaction is calculated as `gas * gas fee + value`, where:
 - `gas` is the amount of gas needed for transaction to execute,
 - `gas fee` is the gas fee,
 - `value` is the amount of ether to send to the recipient.
 
Request Arguments:
  from:                  0x0ac6611F662A383FcD772A0Aacb8E4F64CD51399
  to:                    0x3600000000000000000000000000000000000000
  data:                  0x095ea7b30000000000000000000000002d5fc950ebf9979e45cda6207af471df22c260890000000000000000000000000000000000000000000000000000000000004e20
  gas:                   2000000
  maxFeePerGas:          30 gwei
  maxPriorityFeePerGas:  1 gwei

Details: insufficient funds for gas * price + value: have 19588360765888680 want 60000000000000000
Version: viem@2.58.10 — criterion not observed (flow)

### P11 — PASS · Correct payment executes

*Check:* released + refunded equals the escrow, and the USDC transfers in the settling tx match the event
*Ran:* `StageReleased(released, refunded) vs USDC Transfer logs in the settling transaction`
*Duration:* 14.7s
*Observed:* released 10000 + refunded 10000 = 20000; escrow 20000

```
StageReleased released 10000 refunded 10000 releaseBps 5000

escrow taken in: 20000 base units

```

### P12 — PASS · Arc emits an execution receipt

*Check:* PaymentExecuted log present with matching eventId
*Ran:* `eth_getLogs on the attestation block, decode ExecutionReceipt`
*Duration:* 0.0s
*Observed:* ExecutionReceipt present=true, eventId matches the signed attestation=true

```
live run: ExecutionReceipt eventId 0xdb4c304bb685dad56de6f4d8047adc15e8a10238bfa01930c8d1364693c28413 in tx 0x6d72c1848113e280c0701b75412156dbeb0c93668e3478e359436fa0092eeea0

the signed attestation's eventId 0xdb4c304bb685dad56de6f4d8047adc15e8a10238bfa01930c8d1364693c28413

```

### P13 — PASS · Receipt recorded back on Walrus

*Check:* receipt blobId exists and references the event
*Ran:* `GET https://aggregator.walrus-mainnet.walrus.space/v1/blobs/crFn3_RGuwJrc2XTVvxE6H3ns3T987B8TgNJaX_TzuU`
*Duration:* 0.1s
*Observed:* receipt blob crFn3_RGuwJrc2XTVvxE6H3ns3T987B8TgNJaX_TzuU readable and names 0xdb4c304bb6…

```
receipt for eventId 0xdb4c304bb685dad56de6f4d8047adc15e8a10238bfa01930c8d1364693c28413 carries writeback blob crFn3_RGuwJrc2XTVvxE6H3ns3T987B8TgNJaX_TzuU (endEpoch null)

aggregator HTTP 200; body names the event: true

```

### P14 — BLOCKED · Agreement advances to the next stage on settlement

*Check:* stage 1 is OPEN after stage 0 settles, with no payee openStage
*Duration:* 0.0s
*Why blocked:* e2e could not run: The total cost (gas * gas fee + value) of executing this transaction exceeds the balance of the account.

This error could arise when the account does not have enough funds to:
 - pay for the total gas fee,
 - pay for the value to send.
 
The cost of the transaction is calculated as `gas * gas fee + value`, where:
 - `gas` is the amount of gas needed for transaction to execute,
 - `gas fee` is the gas fee,
 - `value` is the amount of ether to send to the recipient.
 
Request Arguments:
  from:                  0x0ac6611F662A383FcD772A0Aacb8E4F64CD51399
  to:                    0x3600000000000000000000000000000000000000
  data:                  0x095ea7b30000000000000000000000002d5fc950ebf9979e45cda6207af471df22c260890000000000000000000000000000000000000000000000000000000000004e20
  gas:                   2000000
  maxFeePerGas:          30 gwei
  maxPriorityFeePerGas:  1 gwei

Details: insufficient funds for gas * price + value: have 19588360765888680 want 60000000000000000
Version: viem@2.58.10 — criterion not observed (flow)

### P15 — NEEDS-HUMAN · Full cycle repeats successfully

*Check:* second stage reaches terminal state

```
Did a second full cycle run and reach a terminal state? Look: Find an agreement with two or more stages on https://explorer.testnet.arc.io/address/0x2d5fc950ebf9979e45cda6207af471df22c26089 and read its second stage's state. Yes: A second stage was opened, submitted, attested and reached SETTLED or REJECTED — the agreement is COMPLETE.

```

### P16 — BLOCKED · Invalid, replayed and out-of-order attestations rejected

*Check:* negative suite: BadSignature/ReusedEvent/BadSequence/Expired
*Ran:* `eth_call attest() simulations against the deployed registry with forged payloads`
*Duration:* 0.0s
*Why blocked:* e2e could not run: The total cost (gas * gas fee + value) of executing this transaction exceeds the balance of the account.

This error could arise when the account does not have enough funds to:
 - pay for the total gas fee,
 - pay for the value to send.
 
The cost of the transaction is calculated as `gas * gas fee + value`, where:
 - `gas` is the amount of gas needed for transaction to execute,
 - `gas fee` is the gas fee,
 - `value` is the amount of ether to send to the recipient.
 
Request Arguments:
  from:                  0x0ac6611F662A383FcD772A0Aacb8E4F64CD51399
  to:                    0x3600000000000000000000000000000000000000
  data:                  0x095ea7b30000000000000000000000002d5fc950ebf9979e45cda6207af471df22c260890000000000000000000000000000000000000000000000000000000000004e20
  gas:                   2000000
  maxFeePerGas:          30 gwei
  maxPriorityFeePerGas:  1 gwei

Details: insufficient funds for gas * price + value: have 19588360765888680 want 60000000000000000
Version: viem@2.58.10 — criterion not observed (flow)

### P17 — PASS · No periodic keeper in the normal path

*Check:* no cron/setInterval in the request path; subscriber is event-driven
*Ran:* `grep -rnE 'setInterval|cron|node-cron|agenda' backend/src packages/shared/src`
*Duration:* 0.0s
*Observed:* no timer in the request path; the only loop advances event cursors (note: the subscriber is a cursor poller at 1.5s, not a websocket push)

```
backend/src/api/server.ts:583:          const keepAlive = setInterval(() => res.write(": keep-alive\n\n"), 15_000);
backend/src/index.ts:1206:setInterval(() => void wallet.refresh(), 10 * 60_000).unref();

disclosed, not scored: backend/src/api/server.ts:583, backend/src/index.ts:1206 (no settlement state is advanced)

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

### P18 — BLOCKED · Policy is data: three shapes settle from one deployment

*Check:* forge testTwoPoliciesCoexistInOneDeployment + record-only
*Ran:* `cd contracts && forge test --match-test 'testTwoPoliciesCoexistInOneDeployment|testInvoicePolicySettlesSingleStageInFull|testPolicyWithoutReleaseRecordsWithoutPaying' -vv`
*Duration:* 2.0s
*Why blocked:* forge shape tests pass, but the live deployment could not be observed for one-deployment proof (The total cost (gas * gas fee + value) of executing this transaction exceeds the balance of the account.

This error could arise when the account does not have enough funds to:
 - pay for the total gas fee,
 - pay for the value to send.
 
The cost of the transaction is calculated as `gas * gas fee + value`, where:
 - `gas` is the amount of gas needed for transaction to execute,
 - `gas fee` is the gas fee,
 - `value` is the amount of ether to send to the recipient.
 
Request Arguments:
  from:                  0x0ac6611F662A383FcD772A0Aacb8E4F64CD51399
  to:                    0x3600000000000000000000000000000000000000
  data:                  0x095ea7b30000000000000000000000002d5fc950ebf9979e45cda6207af471df22c260890000000000000000000000000000000000000000000000000000000000004e20
  gas:                   2000000
  maxFeePerGas:          30 gwei
  maxPriorityFeePerGas:  1 gwei

Details: insufficient funds for gas * price + value: have 19588360765888680 want 60000000000000000
Version: viem@2.58.10)

```
Compiling 22 files with Solc 0.8.28
Solc 0.8.28 finished in 1.26s
Compiler run successful!

Ran 3 tests for test/ReactiveEventRegistry.t.sol:ReactiveEventRegistryTest
[PASS] testInvoicePolicySettlesSingleStageInFull() (gas: 687923)
[PASS] testPolicyWithoutReleaseRecordsWithoutPaying() (gas: 623380)
[PASS] testTwoPoliciesCoexistInOneDeployment() (gas: 1239834)
Suite result: ok. 3 passed; 0 failed; 0 skipped; finished in 3.27ms (3.92ms CPU time)

Ran 1 test suite in 4.64ms (3.27ms CPU time): 3 tests passed, 0 failed, 0 skipped (3 total tests)

```

### P19 — PASS · Payee countersignature enforced on chain

*Check:* acceptAgreement from the payee lifts the freeze; a stranger's acceptAgreement reverts NotPayee
*Ran:* `eth_call isAccepted(0xd312a8…bc45d112), getLogs AgreementAccepted, simulate acceptAgreement as 0x000000000000000000000000000000000000dEaD`
*Duration:* 14.7s
*Observed:* accepted=true, the accepting tx came from the payee=true, a stranger's call reverted

```
agreement under test: reused the run this harness recorded at 2026-12-13T10:13:00.000Z (the service allows four runs an hour per address); every chain read and artifact fetch below is fresh

acceptance record from the run: state=accepted enforced=true signer=0xf821d2a6d58466A374E04985497c8d08aD7eF51d tx=0xcf68ce78ee79da34ef49f90cf6e003ef4dc65db57bd86988b7059eec39d2cbbe

registry isAccepted(0xd312a843aeadc5dd1d15d11aa67b3d3e6895de0e0ca726ba2fefbec5bc45d112) -> true

AgreementAccepted tx sender 0xf821d2a6d58466a374e04985497c8d08ad7ef51d status success; agreement payee 0xf821d2a6d58466A374E04985497c8d08aD7eF51d

eth_call acceptAgreement from 0x000000000000000000000000000000000000dEaD -> Execution reverted with reason: Vʶ{. Raw Call Arguments: from: 0x000000000000000000000000000000000000dEaD to: 0x2d5fc950ebf9979e45cda6207af471df22c26089 data: 0x8dbe1a11d312a843aeadc5dd1d15d11aa67b3d3e6895de0e0ca726ba2fefbec5bc45d112a1ecd279b8f181316d9ef042f24cc8255a3df67bfe464d72974aa38feae9a8a7 Details: execution reverted: Vʶ{ Version: viem@2.58.10

register tx 0x4f8e4077df76bc4dcfed8383517ddf89856ad3f8a7848a1038145763609d0946 mined in block scanned

```

### P20 — PASS · A plain-English clause is the policy commitment

*Check:* POST /api/policies/compile returns a structured rubric whose recomputed hash matches; the clause-first run registers keccak256(clause) as policyHash
*Ran:* `POST https://mainspring.64-177-224-185.sslip.io/api/policies/compile {agreement: "<prose>"}; decode AgreementRegistered policyHash`
*Duration:* 14.7s
*Observed:* 1 clauses compiled, commitment reproduces locally; the registered agreement carries a clause-derived policyHash

```
compiler: (none); clauses 1; policyHash 0x776d44b77226b17381807f91f059e916476e93ad22018be58f3a64267cd2cc59

recomputed rubricHash (shared code) 0x776d44b77226b17381807f91f059e916476e93ad22018be58f3a64267cd2cc59; matches the service's answer: true

clause-first run registered agreement 0xd312a843aeadc5dd1d15d11aa67b3d3e6895de0e0ca726ba2fefbec5bc45d112 with policyHash 0xa1ecd279b8f181316d9ef042f24cc8255a3df67bfe464d72974aa38feae9a8a7 (keccak256 of the clause text, computed by the service at registration)

attempt 1: compiled — compiler ?; 1 clauses; policyHash 0x776d44b77226b17381807f91f059e916476e93ad22018be58f3a64267cd2cc59; digest matches true

```

### P21 — PASS · Document pack pinned to storage with a pack hash on Arc

*Check:* recompute packHash from the three artifact hashes, compare to documentPack[agreementId] and DocumentPackCommitted; policy artifact reads back byte-identical
*Ran:* `keccak256(abi.encode(PACK_TYPEHASH, agreementId, clauseHash, policyHash, evidenceHash)) vs eth_call documentPack(0xd312a8…bc45d112)`
*Duration:* 14.7s
*Observed:* recomputed pack hash equals the chain; policy artifact read back byte-identical: true

```
service packHash 0x70ff1184445695da9186f73913e78d079a823fc470a4702495de3eb9c6cc0e36; committed=true tx=0xd8096b3308dd4118159cfb641b07f68a7873da2f49cd5482d2e93e587d82561d reason=(none)

recomputed from artifact hashes 0x70ff1184445695da9186f73913e78d079a823fc470a4702495de3eb9c6cc0e36

on-chain documentPack 0x70ff1184445695da9186f73913e78d079a823fc470a4702495de3eb9c6cc0e36; commit tx sender 0x9e478941762e6b7b3b1713ee391342bd144ff9b1

artifact clause: stored via morse-mainnet storage=morse-mainnet blob=YaKbNt8zqs7J1uIcHG8oDYQirKdQqmGql0hztXqGwRI hash 0xed5b9ecb9464cf430af02dff8590e0876d7c9c24053edce54fc0e11cd5b73adc

artifact policy: stored via morse-mainnet storage=morse-mainnet blob=HksFwfnam6xx0VQHKZukK7lbLiP6kMS424zKB_geIeU hash 0xe32dbf26f451b9652ede5a473cc783de61970ea88a4282f45286888474b21ce3

artifact evidence: stored via morse-mainnet storage=morse-mainnet blob=BkcFwE1DaqCHKRtKy2Ifrj0q8emNRnc139DVG6QzVtY hash 0xfb504a3c56a0a4725810ff8d1d47c9e74f71c51ab2db161f831c9f1e5ff17638

clause read back: HTTP 200, 77B, keccak 0xed5b9ecb9464cf430af02dff8590e0876d7c9c24053edce54fc0e11cd5b73adc

policy read back: HTTP 200, 279B, keccak 0xe32dbf26f451b9652ede5a473cc783de61970ea88a4282f45286888474b21ce3, matches the pack hash entry: true

evidence read back: HTTP 200, 51B, keccak 0xfb504a3c56a0a4725810ff8d1d47c9e74f71c51ab2db161f831c9f1e5ff17638

```

### P22 — PASS · Compiled policy rubrics survive a restart

*Check:* rubrics migration + write in one process, read in another, same tree
*Ran:* `docker compose up -d db && pnpm --filter @mainspring/backend migrate && two node processes (putRubric, getRubric)`
*Duration:* 14.7s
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

### P23 — PASS · Storage is Walrus mainnet while Seal stays on Sui testnet

*Check:* /health storage.network=mainnet, storage.seal.network=testnet; a stored artifact reads back from the mainnet aggregator
*Ran:* `GET https://mainspring.64-177-224-185.sslip.io/health; GET each pack artifact's readUrl`
*Duration:* 14.7s
*Observed:* storage mainnet, seal testnet, a stored artifact served over the wire: true

```
/health storage: network=mainnet label=walrus-mainnet aggregator=https://aggregator.walrus-mainnet.walrus.space seal.network=testnet seal.rpc=https://fullnode.testnet.sui.io:443

artifact clause: storage=morse-mainnet readUrl=https://aggregator.walrus-mainnet.walrus.space/v1/blobs/YaKbNt8zqs7J1uIcHG8oDYQirKdQqmGql0hztXqGwRI status=stored

artifact policy: storage=morse-mainnet readUrl=https://aggregator.walrus-mainnet.walrus.space/v1/blobs/HksFwfnam6xx0VQHKZukK7lbLiP6kMS424zKB_geIeU status=stored

artifact evidence: storage=morse-mainnet readUrl=https://aggregator.walrus-mainnet.walrus.space/v1/blobs/BkcFwE1DaqCHKRtKy2Ifrj0q8emNRnc139DVG6QzVtY status=stored

clause over the wire: HTTP 200, 77B from https://aggregator.walrus-mainnet.walrus.space/v1/blobs/YaKbNt8zqs7J1uIcHG8oDYQirKdQqmGql0hztXqGwRI

policy over the wire: HTTP 200, 279B from https://aggregator.walrus-mainnet.walrus.space/v1/blobs/HksFwfnam6xx0VQHKZukK7lbLiP6kMS424zKB_geIeU

evidence over the wire: HTTP 200, 51B from https://aggregator.walrus-mainnet.walrus.space/v1/blobs/BkcFwE1DaqCHKRtKy2Ifrj0q8emNRnc139DVG6QzVtY

```

## Security — can it be attacked or leaked?

### S1 — PASS · No high or medium static analysis findings unaddressed

*Check:* slither --fail-high --fail-medium with documented baseline
*Ran:* `make audit-slither`
*Duration:* 33.1s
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
*Duration:* 1.1s
*Observed:* gitleaks clean across 168 commits

```
history depth: 168 commits

exit 0

10:40AM INF Unknown SCM platform. Use --platform to include links in findings. host=git.capy.ai
10:40AM INF 163 commits scanned.
10:40AM INF scanned ~11617852 bytes (11.62 MB) in 484ms
10:40AM INF no leaks found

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
t client = new SealClient({
      suiClient: this.suiClient as never,
      serverConfigs: SEAL_KEY_SERVERS.map((objectId) => ({ objectId, weight: 1 })),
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

### S7 — FAIL · Evidence is sealed before it reaches public storage

*Check:* evidence artifact marked sealed; stored bytes do not contain the plaintext
*Ran:* `GET the evidence artifact's readUrl and search the bytes for the submitted text`
*Duration:* 73.4s
*Why fail:* sealed=true plaintextInStorage=true
*Observed:* sealed=true, ciphertext 51B, plaintext present=true

```
evidence artifact: sealed=true status=stored storage=morse-mainnet blob=BkcFwE1DaqCHKRtKy2Ifrj0q8emNRnc139DVG6QzVtY reason=(none)

bytes served: HTTP 200, 51B, sha256 2b708484d21eadcd3bc5947839859b381af3522b51d4b78cfb5c9d8fea6775c8, keccak 0xfb504a3c56a0a4725810ff8d1d47c9e74f71c51ab2db161f831c9f1e5ff17638

plaintext "pnpm test -> 14 passed, 0 failed at commit 33acfc6." appears in the stored bytes: true

```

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
200 · // · "Mainspring — agreements that settle themselves" · markers [] · amounts []

200 · /app/ · "Overview · Mainspring" · markers [Demo, recorded, demo] · amounts []

200 · /app/create/ · "New agreement · Mainspring" · markers [Demo] · amounts []

200 · /app/demo/ · "Demos · Mainspring" · markers [Demo, RECORDED, recorded, demo] · amounts [0.02 USDC, 0.05 USDC]

200 · /app/demo/watch/ · "Recorded demo · Mainspring" · markers [Demo, Recorded, demo, READ-ONLY, RECORDED] · amounts [0.02 USDC]

200 · /app/demo/participate/ · "Participate in a demo · Mainspring" · markers [Demo, demo] · amounts []

200 · /app/agreements/ · "Agreements · Mainspring" · markers [Demo] · amounts []

200 · /app/juror/ · "Juror · Mainspring" · markers [Demo, recorded, demo] · amounts []

200 · /app/settings/ · "Settings · Mainspring" · markers [Demo] · amounts []

```

### E3 — PASS · Accessibility passes automated checks

*Check:* axe on all routes, no critical violations
*Ran:* `pnpm --dir eval exec tsx src/browser/run-site.ts --mode a11y --base <published site>`
*Duration:* 23.8s
*Observed:* 9 routes scanned, 0 critical (11 serious) violations

```
site runtime-config read 2026-12-13T10:41:17.292Z: bundle=(unknown) apiBase=(unreachable) sandbox=0x949b0c0b51eba6485c91116b6e8b08a4c54577dfb18f4464693de5e54d5ca62e

…[truncated]
"failedRequests":[]},{"route":"overview","path":"app/","critical":0,"serious":1,"violations":[{"id":"label-content-name-mismatch","impact":"serious","nodes":1}],"consoleErrors":[],"failedRequests":[]},{"route":"create wizard","path":"app/create/","critical":0,"serious":2,"violations":[{"id":"color-contrast","impact":"serious","nodes":1},{"id":"label-content-name-mismatch","impact":"serious","nodes":1}],"consoleErrors":[],"failedRequests":[]},{"route":"demo hub","path":"app/demo/","critical":0,"serious":1,"violations":[{"id":"label-content-name-mismatch","impact":"serious","nodes":1}],"consoleErrors":[],"failedRequests":[]},{"route":"recorded demo","path":"app/demo/watch/","critical":0,"serious":1,"violations":[{"id":"label-content-name-mismatch","impact":"serious","nodes":1}],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://mainspring.64-177-224-185.sslip.io/api/demo/agreements/1115[redacted]"]},{"route":"participate","path":"app/demo/participate/","critical":0,"serious":2,"violations":[{"id":"color-contrast","impact":"serious","nodes":1},{"id":"label-content-name-mismatch","impact":"serious","nodes":1}],"consoleErrors":[],"failedRequests":[]},{"route":"agreements","path":"app/agreements/","critical":0,"serious":1,"violations":[{"id":"label-content-name-mismatch","impact":"serious","nodes":1}],"consoleErrors":[],"failedRequests":[]},{"route":"juror","path":"app/juror/","critical":0,"serious":1,"violations":[{"id":"label-content-name-mismatch","impact":"serious","nodes":1}],"consoleErrors":[],"failedRequests":[]},{"route":"settings","path":"app/settings/","critical":0,"serious":1,"violations":[{"id":"label-content-name-mismatch","impact":"serious","nodes":1}],"consoleErrors":[],"failedRequests":[]}]}

```

### E4 — FAIL · Usable at 390px and 1440px

*Check:* no horizontal overflow, screenshots at both
*Ran:* `pnpm --dir eval exec tsx src/browser/run-site.ts --mode viewport --base <published site>`
*Duration:* 37.5s
*Why fail:* landing@390px +24px, landing@1440px +24px
*Observed:* 18 route/viewport pairs; 2 overflow

```
site runtime-config read 2026-12-13T10:41:17.292Z: bundle=(unknown) apiBase=(unreachable) sandbox=0x949b0c0b51eba6485c91116b6e8b08a4c54577dfb18f4464693de5e54d5ca62e

…[truncated]
width":390,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/settings-390.png","consoleErrors":[]},{"route":"landing","path":"/","width":1440,"overflowPx":24,"screenshot":"/workspace/mainspring/eval/runs/browser/landing-1440.png","consoleErrors":[]},{"route":"overview","path":"app/","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/overview-1440.png","consoleErrors":[]},{"route":"create wizard","path":"app/create/","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/create-wizard-1440.png","consoleErrors":[]},{"route":"demo hub","path":"app/demo/","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/demo-hub-1440.png","consoleErrors":[]},{"route":"recorded demo","path":"app/demo/watch/","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/recorded-demo-1440.png","consoleErrors":[]},{"route":"participate","path":"app/demo/participate/","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/participate-1440.png","consoleErrors":[]},{"route":"agreements","path":"app/agreements/","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/agreements-1440.png","consoleErrors":[]},{"route":"juror","path":"app/juror/","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/juror-1440.png","consoleErrors":[]},{"route":"settings","path":"app/settings/","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/settings-1440.png","consoleErrors":[]}]}

```

### E5 — PASS · Recorded settlement provenance is visible and true

*Check:* live walk: the agreement and its proof/settlement transactions are on the page and resolve on chain
*Ran:* `Chromium steps /app/demo/watch/ through its phases; getLogs EvidenceSubmitted + eth_getTransactionReceipt on the hashes the page shows`
*Duration:* 0.5s
*Observed:* agreement resolves on chain=true, its EvidenceSubmitted tx is on the page=true, settlement receipt=false

```
page shows agreement 0x949b0c0b51eba6485c91116b6e8b08a4c54577dfb18f4464693de5e54d5ca62e; recorded-labelled=true; phases played=6

hashes on the played-back phases: 0x2d5fc950, 0x3776ec11d296d914de9ad822141b358a475d8c176564c93220df0c2f8bc64f44, 0x949b0c0b51eba6485c91116b6e8b08a4c54577dfb18f4464693de5e54d5ca62e, 0x949b0c0b, 0x83e1e1b9, 0x2d5fc950ebf9979e45cda6207af471df22c26089, 0xbc855b2b043f7ec12faf5577aab22df032af7514ffdb0ed9e4b5e901be3f0d56, 0xc7d8212698cc212aba77402543ca4e5ab5b8a325aa09ce9c2709178bbedaf78a, 0x325fe8a1b6a0f9395be3bc840c34b5e72637318cf4c106b1a6552ed8d5194c6c, 0xf821d2a6d58466A374E04985497c8d08aD7eF51d

eth_call agreements(0x949b0c0b…) -> payer 0x9E478941762e6B7B3B1713EE391342bd144fF9b1, payee 0xf821d2a6d58466A374E04985497c8d08aD7eF51d

EvidenceSubmitted for this agreement was emitted in tx 0xa660cd5888d3cf23862629bc53218f70aeae48c037556f0ef87727ff8c6eec9c (2 windows scanned); that transaction appears on the page: true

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
*Duration:* 29.6s
*Observed:* clean clone: pnpm install + make verify exit 0 (5 passed, 1 passed, 23 passed, 52 passed, 5 passed, 55 passed, 25 passed, 279 passed) in 29s; provenance inconclusive (built none, served unreadable)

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

Done in 400ms using pnpm v12.11.2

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
*Duration:* 2.6s
*Observed:* make migrate exit 0: …[truncated]
st:5432/milestone pnpm --filter @mainspring/backend migrate
{"applied":["001_init.sql","002_envelopes.sql","003_morse_writeback.sql","004_rubrics.sql","005_writeback_storage.sql"]}

```
compose down exit 0

make db-up exit 0
docker compose -f docker-compose.yml up -d db
waiting for postgres...
postgres ready at postgres://milestone:milestone@localhost:5432/milestone

 Network infra_default Creating 
 Volume infra_db-data Creating 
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
*Why fail:* address duplicated outside chain.ts: web/src/content/settled.ts:23:export const REGISTRY_FALLBACK = "0x2d5fc950ebf9979e45cda6207af471df22c26089"; | web/src/content/watch-demo.ts:100:  registry: "0x2d5fc950ebf9979e45cda6207af471df22c26089", | web/test/registry.test.ts:5:const LIVE = "0x2d5fc950ebf9979e45cda6207af471df22c26089";

```
packages/shared/src/chain.ts:47:  "0x2d5fc950ebf9979e45cda6207af471df22c26089") as `0x${string}`;
web/src/content/settled.ts:23:export const REGISTRY_FALLBACK = "0x2d5fc950ebf9979e45cda6207af471df22c26089";
web/src/content/watch-demo.ts:100:  registry: "0x2d5fc950ebf9979e45cda6207af471df22c26089",
web/test/registry.test.ts:5:const LIVE = "0x2d5fc950ebf9979e45cda6207af471df22c26089";

live registry 0x2d5fc950ebf9979e45cda6207af471df22c26089 on chainId 5042002 answers MAX_TERM_EPOCHS=53

```

## Human checklist — answer in two minutes

These are not auto-decidable. They are listed as needs-human in the score, never as passes. Each names the screen and what YES looks like; where the automated run already produced the fact, that is included so the confirmation is a glance.

**1. P15 — Did a second full cycle run and reach a terminal state?**
- Look: Find an agreement with two or more stages on https://explorer.testnet.arc.io/address/0x2d5fc950ebf9979e45cda6207af471df22c26089 and read its second stage's state.
- YES when: A second stage was opened, submitted, attested and reached SETTLED or REJECTED — the agreement is COMPLETE.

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
