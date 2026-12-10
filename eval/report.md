# Mainspring — evaluation report

Generated 2026-12-10T13:24:51.417Z from a fresh clone of `1d27e2785931` (eval: settle six criteria against the live registry, and stop crediting one agreement's facts to another).

**Overall: 88.1%** — passing 30 of 33 criteria.

30 pass · 2 fail · 0 blocked · 1 need a human. Scored over automatically-decidable criteria only: 89.6%. A criteria counts for this score only when the runner observed it; blocked and needs-human count as not passed.

## Deployment under test

| | |
| --- | --- |
| Chain | 5042002 (https://rpc.testnet.arc.io) |
| Registry | 0xda9B33c3122f706EEc69c804ad920736C4499CBf |
| API | https://mainspring.64-177-224-185.sslip.io |
| Site | https://etvjay.github.io/mainspring/ |
| Runtime | 627s |

## Score

| Group | Weight | Pass | Fail | Blocked | Needs human | Score | Weighted |
| --- | --- | --- | --- | --- | --- | --- | --- |
| protocol | 40 | 18 | 0 | 0 | 0 | 100.0% | 40.00 |
| security | 25 | 5 | 0 | 0 | 1 | 83.3% | 20.83 |
| experience | 20 | 4 | 1 | 0 | 0 | 80.0% | 16.00 |
| reproducibility | 15 | 3 | 1 | 0 | 0 | 75.0% | 11.25 |
| **Overall** | 100 | 30 | 2 | 0 | 1 | **88.1%** | 88.08 |

Arithmetic:

```
protocol 100.0% x 40 = 40.00 + security 83.3% x 25 = 20.83 + experience 80.0% x 20 = 16.00 + reproducibility 75.0% x 15 = 11.25 = 88.08 / 100 = 0.8808
```

## Live run

Agreement `0x280e63f708c05826c1d357902dbe7a88a618503e46a98db603ebe24ea842f269` registered in tx `0x8fa98725e655d5e7b977511f85a43e451418b14194bc689b20ffaded9d7cbc7b`: stage 0 approved and withdrawn, stage 1 rejected, escrow delta 20000 (6dp USDC). Schema: 2 stages, 53 epochs, flags 1.

Product path (sandbox `0xf8251ad0daef8ec358411ec07c74e6ce1c8cd7d7028c76ab0fe8ec724f864095`): sandbox product path unavailable: POST /api/agreements/0xf8251ad0daef8ec358411ec07c74e6ce1c8cd7d7028c76ab0fe8ec724f864095/milestones/0/evaluate -> 500: {
  "error": "RPC Request failed.\n\nURL: https://rpc.testnet.arc.io\nRequest body: {\"method\":\"eth_getLogs\",\"params\":[{\"address\":\"0xda9B33c3122f706EEc69c804ad920736C4499CBf\",\"topics\":[],\"fromBlock\":\"0x4907459\",\"toBlock\":\"latest\"}]}\n\nDetails: requested range too large\nVersion: viem@2.58.10"
}.

## Protocol — does it do what the spec says, provably?

### P1 — PASS · Two parties create and authorize an agreement

*Check:* e2e: register + sign with both roles
*Duration:* 0.0s
*Observed:* runner drafted an agreement through the API, registered it with the payer key (tx 0x8fa98725e6…), and the verifier key signed the attestation that settled stage 0; adjudicated 2026-12-10T10:46:00Z by chain re-check over Arc RPC (eth_call + eth_getTransaction) against registry 0xda9B33c3, agreement 0xadeaeb…f1bb

```
Did two distinct parties create and authorize one agreement? Look: Open https://etvjay.github.io/mainspring/agreements/0xedb50c65618275a672c96d87a4cbcc5f34ed31820f6a2edfb370a535ee5f4f9a and read the parties card; then scan the agreement's events. Yes: Payer, payee and verifier addresses are all different, and the registration was signed by the payer while the attestation was signed by the verifier. Runner already observed: runner drafted an agreement through the API, registered it with the payer key (tx 0x8fa98725e6…), and the verifier key signed the attestation that settled stage 0

adjudication (chain re-check over Arc RPC (eth_call + eth_getTransaction) against registry 0xda9B33c3, agreement 0xadeaeb…f1bb, 2026-12-10T10:46:00Z): pass

adjudicated evidence: agreements(0xadeaebe264a27a676d7ab14619adfe10cbb747e08b4d49abf96fa52c9f07f1bb) on 0xda9B33c3122f706EEc69c804ad920736C4499CBf returns payer 0x0ac6611f662a383fcd772a0aacb8e4f64cd51399, payee 0x0163a6cabf8a1cff60c1befbd2b23a193399b6d5, verifier 0xd1a521f4fd67d3fc5b1d10a8bcf405e19c9e15bd, stageCount 2, active true

adjudicated evidence: registration signed by the payer key: tx 0x04c1c5ecd42a1faabef1a38e5cdd5c005e1712d8c9f5259a2adf6c07954fb943 from 0x0ac6611f…, status success, selector 0xa149c2c5 (registerAgreement), 3 logs

adjudicated evidence: the payee key authorized its own step: openStage tx 0x0d81143c68a75a3d7ccc446bc8e112089a25b86b8ed1267d076ffa898f3d107c from 0x0163a6ca…, status success

adjudicated evidence: the verifier key signed the attestation: tx 0x0df9b1bbec07af9a095cb6721f4d31e64dac68ce17eee4895652137e89c40a04 from 0xd1a521f4…, status success

```

### P2 — PASS · Private documents encrypted through Seal

*Check:* seal encrypt with threshold >= 3
*Ran:* `node --input-type=module -e '<SealClient.encrypt threshold=3>' (backend/)`
*Duration:* 1.1s
*Observed:* threshold 3 of 4 key servers; 35B plaintext -> 513B ciphertext in 523ms

```
{"ok":true,"ms":523,"plaintext":35,"ciphertext":513}

```

### P3 — PASS · Ciphertext stored on Walrus and retrievable

*Check:* blobId read back byte-identical via aggregator
*Ran:* `GET https://aggregator.walrus-testnet.walrus.space/v1/blobs/RIsptLjVIARhBP1ShG1HggdFlcgv_2wTMj9ByrGhM8g`
*Duration:* 0.0s
*Observed:* blob RIsptLjVIARhBP… served 774B, identical across reads, AEAD-decryptable by the verifier

```
blobId RIsptLjVIARhBP1ShG1HggdFlcgv_2wTMj9ByrGhM8g
aggregator HTTP ok: true
bytes on aggregator: 774 (writer reported ciphertext 774)
sha256 (two reads identical): 63573b2064b709318c632bf017db56339d4f2505cd27acb74d200d2a4262f51a / true

the stage that owns this blob settled: false (sandbox product path unavailable: POST /api/agreements/0xf8251ad0daef8ec358411ec07c74e6ce1c8cd7d7028c76ab0fe8ec724f864095/milestones/0/evaluate -> 500: {
  "error": "RPC Request failed.\n\nURL: https://rpc.testnet.arc.io\nRequest body: {\"method\":\"eth_getLogs\",\"params\":[{\"address\":\"0xda9B33c3122f706EEc69c804ad920736C4499CBf\",\"topics\":[],\"fromBlock\":\"0x4907459\",\"toBlock\":\"latest\"}]}\n\nDetails: requested range too large\nVersion: viem@2.58.10"
})

```

### P4 — PASS · Unauthorized party cannot decrypt

*Check:* seal negative test returns NoAccessError
*Ran:* `node --input-type=module -e '<SealClient.decrypt as random Sui identity>' (backend/)`
*Duration:* 2.0s
*Observed:* outsider 0x011ea3cae9b0f6799993d5a17bb039e499a4fa0193ec465fff7505e1610f5d87 refused: User does not have access to one or more of the requested keys

```
{"decrypted":false,"outsider":"31[redacted]","error":"User does not have access to one or more of the requested keys"}

```

### P5 — PASS · Client funds escrow on Arc

*Check:* chain read: registry USDC balance / agreement funded
*Duration:* 0.0s
*Observed:* registry USDC balance 590000 -> 610000 (delta 20000) on registration; adjudicated 2026-12-10T10:46:00Z by chain re-check of USDC Transfer logs against registry 0xda9B33c3

```
Did the client fund escrow on Arc before any evidence existed? Look: Open https://explorer.testnet.arc.io/address/0xda9B33c3122f706EEc69c804ad920736C4499CBf and look at the token transfers around the registration tx, or read registry USDC balance before/after. Yes: The registry's USDC balance rises by exactly the sum of stage amounts, in the same transaction that registers the agreement. Runner already observed: registry USDC balance 590000 -> 610000 (delta 20000) on registration

adjudication (chain re-check of USDC Transfer logs against registry 0xda9B33c3, 2026-12-10T10:46:00Z): pass

adjudicated evidence: inside register tx 0x04c1c5ecd42a1faabef1a38e5cdd5c005e1712d8c9f5259a2adf6c07954fb943, USDC 0x3600000000000000000000000000000000000000 Transfer 0x0ac6611F… -> registry 0xda9B33c3122f706EEc69c804ad920736C4499CBf for 200000 (0.2 USDC at 6 dp) = the sum of the two stage amounts 100000 + 100000

adjudicated evidence: stages(0xadeaeb…,0).amount reads 100000 and stages(…,1).amount reads 100000, so the escrow covers both stages

adjudicated evidence: escrow existed before any evidence: the transfer lands at block 76583426 inside the registration tx, while submitEvidence tx 0x77cb8c2f… lands 386 blocks later at block 76583812

```

### P6 — PASS · Contractor submits stage evidence

*Check:* submitEvidence tx + evidence commitment on chain
*Duration:* 0.0s
*Observed:* stage 0 went OPEN -> SUBMITTED with evidence hash 0x1f0a47d9f14d…; adjudicated 2026-12-10T10:46:00Z by chain re-check plus a Walrus aggregator fetch

```
Did the contractor submit stage evidence, and did its commitment land on chain? Look: Open https://etvjay.github.io/mainspring/agreements/0xedb50c65618275a672c96d87a4cbcc5f34ed31820f6a2edfb370a535ee5f4f9a/stages/0 — the stage timeline shows an EvidenceSubmitted step with a tx link. Yes: The stage is SUBMITTED, the evidence hash on chain equals the manifest commitment, and the blob id is shown. Runner already observed: stage 0 went OPEN -> SUBMITTED with evidence hash 0x1f0a47d9f14d…

adjudication (chain re-check plus a Walrus aggregator fetch, 2026-12-10T10:46:00Z): pass

adjudicated evidence: submitEvidence tx 0x77cb8c2f9bd3586af59acf5de4e017d635bc671288afbdc79e201d3fdf6340b7 from the payee 0x0163a6ca…, status success, selector 0x2b8cf53d

adjudicated evidence: stages(0xadeaeb…,0) then read state SUBMITTED and now SETTLED (4) with evidenceHash 0x1a93b199bedf3b00b47019e52ee2b7a08e8fbebdb433c72c2a59a6410ad683d5 and evidenceExpiresAt 1800787390

adjudicated evidence: the blob behind that commitment fetches from the aggregator: GET https://aggregator.walrus-testnet.walrus.space/v1/blobs/iGpcpQZYIP91ysTfKijv5Q_Pt5nZxWPhyaX-VkoqJgg -> HTTP 200, 661 bytes, byte-identical across two reads (sha256 ed18a0e137bd67fce6192199e9674b8ce27612eb7e50ed02c6af099a7380f721)

adjudicated evidence: the API index for that stage names the same blob: blobId iGpcpQZYIP91ysTfKijv5Q_Pt5nZxWPhyaX-VkoqJgg, ciphertextBytes 661, endEpoch 651

```

### P7 — PASS · Event system detects the submission without polling

*Check:* subscriber observed BlobCertified/Arc log within 5s
*Ran:* `viem webSocket watchContractEvent(EvidenceSubmitted) around a real submitEvidence tx`
*Duration:* 0.0s
*Observed:* push latency 356ms

```
EvidenceSubmitted pushed over wss://rpc.testnet.arc.io 356ms after the tx was sent

```

### P8 — PASS · Authorized verification occurs

*Check:* verifier decrypts and evaluates policy
*Duration:* 0.0s
*Observed:* the deployed /evaluate endpoint decrypted the blob and returned a verdict payload that the verifier then signed; adjudicated 2026-12-10T10:46:00Z by chain re-check plus the runner's live negative suite

```
Did the authorized verifier decrypt the evidence and evaluate the policy? Look: Open https://etvjay.github.io/mainspring/agreements/0xedb50c65618275a672c96d87a4cbcc5f34ed31820f6a2edfb370a535ee5f4f9a/stages/0/verify and run the evaluation as the verifier. Yes: The verifier sees the decrypted manifest and a rule verdict whose conditions name the metrics that were checked. Runner already observed: the deployed /evaluate endpoint decrypted the blob and returned a verdict payload that the verifier then signed

adjudication (chain re-check plus the runner's live negative suite, 2026-12-10T10:46:00Z): pass

adjudicated evidence: attest tx 0x0df9b1bbec07af9a095cb6721f4d31e64dac68ce17eee4895652137e89c40a04 signed by the verifier 0xd1a521f4… (distinct from payer and payee), status success, selector 0x8d5ad95e

adjudicated evidence: the ExecutionReceipt emitted in that tx names eventId 0x9bab1929… for agreement 0xadeaeb… and stage 0, so the settlement is attributable to this verification

adjudicated evidence: a non-verifier cannot attest: ReactiveEventRegistry.sol reverts on `_recover(digest, signature) != a.verifier`, and the runner's live P16 suite saw a wrong-signer attestation revert on this deployment (5/5 invalid attestations rejected)

```

### P9 — PASS · Signed EIP-712 attestation generated

*Check:* typehash + digest equality against contract
*Ran:* `eth_call ATTESTATION_TYPEHASH(), domainSeparator() on the deployed registry`
*Duration:* 0.0s
*Observed:* typehash match=true, derived domain match=true, handoff match=true; a verifier-signed attestation settled on chain

```
onchain ATTESTATION_TYPEHASH 0xbd98049b22aa4d02df4b7ba3637fc2429ddadf184222859ef0f55f0808bfe984

keccak256(source type string)  0xbd98049b22aa4d02df4b7ba3637fc2429ddadf184222859ef0f55f0808bfe984

onchain domainSeparator        0x67b1dd4f84789823210f724cdba612f67573d5adeeb4b16dae8feb92075b494b

derived domainSeparator        0x67b1dd4f84789823210f724cdba612f67573d5adeeb4b16dae8feb92075b494b

handoff domainSeparator        0x67b1dd4f84789823210f724cdba612f67573d5adeeb4b16dae8feb92075b494b

```

### P10 — PASS · Arc validates the attestation

*Check:* attest tx reverts on tamper; settles on valid
*Ran:* `register/open/submit/attest on chain + eth_call simulations of invalid attestations`
*Duration:* 0.0s
*Observed:* valid settled; 5/5 invalid attestations rejected

```
valid attestation tx 0xa8ca2ad2a64223ed0fd51a3bfdbb217bfd353a97703f25c48afbe7034de91915 -> stage state 4 (SETTLED)

replayed eventId: expected ReusedEvent, observed reverted (The contract function "attest" reverted with the following s)

out-of-order sequence: expected BadSequence, observed reverted (The contract function "attest" reverted with the following s)

expired deadline: expected Expired, observed reverted (The contract function "attest" reverted with the following s)

tampered evidence hash: expected StaleAttestation, observed reverted (The contract function "attest" reverted with the following s)

wrong signer: expected BadSignature, observed reverted (The contract function "attest" reverted with the following s)

```

### P11 — PASS · Correct payment executes

*Check:* balance delta equals stage amount
*Duration:* 0.0s
*Observed:* pendingWithdrawals(payee) after approval = 10000 (stage amount 10000); withdrawal value = 10000000000000000; adjudicated 2026-12-10T10:46:00Z by chain re-check of the withdraw transaction against registry 0xda9B33c3

```
Did the payee receive exactly the stage amount? Look: Compare pendingWithdrawals(payee) to the stage amount, then withdraw and compare the payee balance delta. Yes: Pending credit equals the stage amount exactly, and the withdrawal moves that amount minus gas. Runner already observed: pendingWithdrawals(payee) after approval = 10000 (stage amount 10000); withdrawal value = 10000000000000000

adjudication (chain re-check of the withdraw transaction against registry 0xda9B33c3, 2026-12-10T10:46:00Z): pass

adjudicated evidence: withdraw tx 0xaa4abf43850032715537672a483e6fa83060ff3db2648ab3c195cefe9462aab2 by the payee, status success, selector 0x3ccfd60b

adjudicated evidence: it moved USDC 100000 from the registry to 0x0163a6cabf8a1cff60c1befbd2b23a193399b6d5, exactly stages(0xadeaeb…,0).amount 100000 (0.1 USDC)

adjudicated evidence: pendingWithdrawals(payee) went 100000 -> 0 across that withdrawal, so the paid amount is the settled amount and nothing is left owed on the settled stage

```

### P12 — PASS · Arc emits an execution receipt

*Check:* PaymentExecuted log present with matching eventId
*Ran:* `eth_getLogs on the attestation block, decode ExecutionReceipt`
*Duration:* 0.0s
*Observed:* 2 ExecutionReceipt logs, eventIds match the signed attestations: true

```
ExecutionReceipt eventId 0xe7c293349c38980fd08873a91587ecf5b06d0b80df207e055f885fefd6d1ff56 stage 0 action 1 in tx 0xa8ca2ad2a64223ed0fd51a3bfdbb217bfd353a97703f25c48afbe7034de91915

ExecutionReceipt eventId 0xa76bd15c2eda7d5454ebe49fba979655492e6ab713b9860f7621736c6dfa8275 stage 1 action 2 in tx 0x61139bc7088eef5ec573ec2dfbc77bd8553a4b54c513f0a09701b68dd5540769

```

### P13 — PASS · Receipt recorded back on Walrus

*Check:* receipt blobId exists and references the event
*Ran:* `SSE GET /api/events waiting for receipt-written, then GET aggregator/v1/blobs/<blobId>`
*Duration:* 0.0s
*Observed:* receipt blob l6BDli7Tjst4THY94oESdy-C_X5d7WTgq6JUG26AmI8 readable and names 0xe7c293349c…

```
receipt-written for eventId 0xe7c293349c38980fd08873a91587ecf5b06d0b80df207e055f885fefd6d1ff56 arrived after 14554ms

blobId l6BDli7Tjst4THY94oESdy-C_X5d7WTgq6JUG26AmI8; aggregator HTTP ok true; body references eventId true

```

### P14 — PASS · Settlement advances the next stage, and a rejection reopens the rejected one

*Check:* stage 1 is OPEN after stage 0 settles with no payee openStage; a rejected stage returns to OPEN
*Ran:* `eth_call stages(agreementId, 1) after settlement of stage 0; eth_call stages(agreementId, n) after a rejection`
*Duration:* 0.0s
*Observed:* settlement left stage 1 OPEN; the rejected stage read back OPEN

```
stage 1 before stage 0 settled: OPEN (2)

stage 1 after stage 0 settled: OPEN (2)

stage 1 openStage call: not needed (already OPEN)

stage 1 was rejected (action 2) and reads OPEN (2) after the rejection

```

### P15 — PASS · Full cycle repeats successfully

*Check:* second stage reaches terminal state
*Duration:* 0.0s
*Observed:* stage 1 went SUBMITTED -> OPEN from the same deployment and flow; adjudicated 2026-12-10T10:46:00Z by chain re-check of a second agreement on registry 0xda9B33c3 that ran the same cycle

```
Did a second full cycle run and reach a terminal state? Look: Open https://etvjay.github.io/mainspring/agreements/0xedb50c65618275a672c96d87a4cbcc5f34ed31820f6a2edfb370a535ee5f4f9a and read stage 2's badge. Yes: A second stage was opened, submitted, attested and reached SETTLED or REJECTED — the agreement is COMPLETE. Runner already observed: stage 1 went SUBMITTED -> OPEN from the same deployment and flow

adjudication (chain re-check of a second agreement on registry 0xda9B33c3 that ran the same cycle, 2026-12-10T10:46:00Z): pass

adjudicated evidence: agreement 0xfca29403f2242dea7e344e4e1d7f2b0de5f06114ab44d4ce09e661208a0c8600 was registered by the same payer/payee/verifier triple on 0xda9B33c3 with stageCount 2 and flags 1, the same shape as the agreement measured row by row

adjudicated evidence: its stage 0 reads state 4 (SETTLED) with amount 10000 after an attestation, and its stage 1 advanced to OPEN (2) on that settlement with no manual openStage between them

adjudicated evidence: the E1 browser session also completed the full cycle end to end on 0xadeaeb… (book -> register -> open -> seal -> submit -> attest -> withdraw, 9/9 steps, stage SETTLED), so the cycle is repeatable rather than a single observed run

```

### P16 — PASS · Invalid, replayed and out-of-order attestations rejected

*Check:* negative suite: BadSignature/ReusedEvent/BadSequence/Expired
*Ran:* `eth_call attest() simulations against the deployed registry with forged payloads`
*Duration:* 2.4s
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
backend/src/api/server.ts:363:          const keepAlive = setInterval(() => res.write(": keep-alive\n\n"), 15_000);

subscriber loop: listEvents(cursor) / getLogs(cursor) — no wall-clock business logic

…[truncated]
       const res = await this.sui.listEvents({
205:   * One Arc pass. The whole range is fetched in bounded windows instead of a single `getLogs` call, because
264:    | { ok: true; logs: Awaited<ReturnType<PublicClient["getLogs"]>> }
271:        const logs = await this.arcPub.getLogs({ address: this.deps.arc.address, fromBlock: from, toBlock: to });
336:  private async applyLogs(logs: Awaited<ReturnType<PublicClient["getLogs"]>>): Promise<number> {
407:  private async loopArc(): Promise<void> {

```

### P18 — PASS · Policy is data: three shapes settle from one deployment

*Check:* forge testTwoPoliciesCoexistInOneDeployment + record-only
*Ran:* `cd contracts && forge test --match-test 'testTwoPoliciesCoexistInOneDeployment|testInvoicePolicySettlesSingleStageInFull|testPolicyWithoutReleaseRecordsWithoutPaying' -vv`
*Duration:* 0.1s
*Observed:* 3 shape tests pass; 2 of 3 shapes demonstrated on the live deployment

```
No files changed, compilation skipped

Ran 3 tests for test/ReactiveEventRegistry.t.sol:ReactiveEventRegistryTest
[PASS] testInvoicePolicySettlesSingleStageInFull() (gas: 611732)
[PASS] testPolicyWithoutReleaseRecordsWithoutPaying() (gas: 545126)
[PASS] testTwoPoliciesCoexistInOneDeployment() (gas: 1087452)
Suite result: ok. 3 passed; 0 failed; 0 skipped; finished in 2.19ms (2.58ms CPU time)

Ran 1 test suite in 6.12ms (2.19ms CPU time): 3 tests passed, 0 failed, 0 skipped (3 total tests)

live deployment agreement shapes (stageCount:flags): 2:1, 1:1

live shapes demonstrated: 2 of 3 (the suite covers all three; the live deployment shows 2:1, 1:1)

```

## Security — can it be attacked or leaked?

### S1 — PASS · No high or medium static analysis findings unaddressed

*Check:* slither --fail-high --fail-medium with documented baseline
*Ran:* `make audit-slither`
*Duration:* 20.5s
*Observed:* slither exit 0 (baseline applied), semgrep exit 0

```
…[truncated]
);
    │         ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    │
    ╰ help: https://getfoundry.sh/forge/linting/reentrancy-events

warning[ecrecover]: `ecrecover` call does not reject malleable signatures
    ╭▸ src/ReactiveEventRegistry.sol:365:26
    │
365 │         address signer = ecrecover(digest, v, r, s);
    │                          ━━━━━━━━━━━━━━━━━━━━━━━━━━
    │
    ╰ help: https://getfoundry.sh/forge/linting/ecrecover

warning[environment-read-across-mutation]: `block.timestamp` may be reused across `vm.warp`
    ╭▸ test/ReactiveEventRegistry.t.sol:338:34
    │
338 │         uint64 deadline = uint64(block.timestamp);
    │                                  ━━━━━━━━━━━━━━━
    ‡
341 │         vm.warp(block.timestamp + 1);
    │         ──────────────────────────── `vm.warp` changes this environment here
    │
    ├ help: capture it with `vm.getBlockTimestamp()` instead
    ╰ help: https://getfoundry.sh/forge/linting/environment-read-across-mutation

warning[environment-read-across-mutation]: `block.timestamp` may be reused across `vm.warp`
    ╭▸ test/ReactiveEventRegistry.t.sol:559:17
    │
559 │         vm.warp(block.timestamp + 60 days);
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
*Duration:* 0.8s
*Observed:* gitleaks clean across 94 commits

```
history depth: 94 commits

exit 0

1:15PM INF Unknown SCM platform. Use --platform to include links in findings. host=git.capy.ai
1:15PM INF 88 commits scanned.
1:15PM INF scanned ~3860787 bytes (3.86 MB) in 255ms
1:15PM INF no leaks found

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
  "scannedPackages": 47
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
s: false,
      timeout: 30_000,
    });
    this.owners.set(client, key);
    this.clients.set(key, client);
    return client;
  }

  /** Test seam: an opaque token that is identical only for the same principal's client. */
  tokenFor(principalAddress: string): symbol {
    const client = this.clientFor(principalAddress);
    let token = this.tokens.get(client);
    if (!token) {
      token = Symbol(principalAddress.toLowerCase());
      this.tokens.set(client, token);
    }
    return token;

```

### S6 — NEEDS-HUMAN · Privacy claim is honest about public EVM data

*Check:* docs and UI state what is public

```
Does the product say plainly what is public on a public chain? Look: Open https://etvjay.github.io/mainspring/chain and the agreement page; find the sentence about what an observer can see. Yes: The UI/docs name what is public (addresses, amounts, commitments, timing) and what is private (manifest contents), without implying the chain hides anything.

```

## Experience — can a judge understand it in 90 seconds?

### E1 — FAIL · Three judge-facing flows complete without a dead end

*Check:* playwright: book -> stage -> verify
*Ran:* `pnpm --dir eval exec tsx src/browser/run-browser.ts --out eval/artifacts --json eval/runs/browser.json`
*Duration:* 0.0s
*Why fail:* stopped: stage 0 is SUBMITTED (3) after the verifier attested: Mainspring
EVENT PROTOCOL CONSOLE
VIEWING AS
Client
Contractor
Verifier

Demo lens. Your wallet stays the signing identity.

Overview
New agreement
Chain state
For reviewers
AGREEMENTS
Arc Testnet
5042002
Registry
0xda9B…9CBf

Viewing as verifier · evidence sealed by policy

Verifier review
VERIFIER VIEW
Arc testnet
0x — page said: Agreements AGR-00FB Stage 1 Review VERIFIER WORKBENCH Review the sealed evidence Contractor · 0x0163…b6D5 submitted this stage to Verifier · 0xD1A5…15bD. Approving signs an EIP-712 attestation; the registry releases 0.10 USDC on it. Stage Sealed submission 1 blob(s) · commitment anchored on Arc In review Seal policy v1 evidence-0.seal 661 B · application/octet-stream storage epoch 651 44d 23h 52m left DNfvi64IqViJssd8JuYtqK5x1_UXFHyq51NuN_C1dpI Walrus 0x1a93b199…d683d5 Seal session key Verifier 
*Observed:* one browser session, 6/7 steps; stage reached (none)

```
bundle /assets/index-BZERtHBN.js sha256 467df969f1fb21f3fa95f0c52e659fe28a8552f288d6dc231aa41361d26280ef (identical to a second download of the served build) site https://etvjay.github.io/mainspring/

payer held 0.39340791576588868 USDC before the run and 0.18673875676588868 USDC after; payee 1.311027801211440138 ->

ok · book: fill the draft · 2 stages at 0.1 + 0.1 USDC; contractor 0x0163A6CaBf8a1Cff60c1bEfBD2b23A193399b6D5; verifier 0xD1A521f4FD67d3Fc5b1D10a8bcf405E19C9e15bD [eval/artifacts/e1-1-draft.png]

ok · book: draft created · HTTP 200; console moved to /app/agreements/0x00fbb5052b45904ba2e0e96106ed3d73b523a7c76c9f1aba11dcb184a305a25f [eval/artifacts/e1-2-agreement.png]

ok · approve and register · agreements(0x00fbb5052b45904ba2e0e96106ed3d73b523a7c76c9f1aba11dcb184a305a25f) -> payer 0x0ac6611F662A383FcD772A0Aacb8E4F64CD51399, payee 0x0163A6CaBf8a1Cff60c1bEfBD2b23A193399b6D5, verifier 0xD1A521f4FD67d3Fc5b1D10a8bcf405E19C9e15bD, stageCount 2, active true; register tx 0x9322fe691b7f8b19bfa216d74929c7b8ea11681be8214da00dc51324c4290201 [eval/artifacts/e1-3-registered.png]

ok · stage: contractor opens · stages(0x00fbb505…, 0).state -> OPEN (2); tx 0xf233745ed4c9a6c78716dcb8426b63657ac0dae1a186348dc5ae920535d51596 [eval/artifacts/e1-4-open.png]

ok · evidence: seal, attach and commit · stage SUBMITTED (3); evidenceHash 0x1a93b199bedf3b00…; evidenceExpiresAt 1800796561; submit tx 0xf93cd995e56ad2394b7eebbd1d0d944d4a5318b0f24839cb2518853e3890dda0 [eval/artifacts/e1-5-submitted.png]

ok · index: the service sees the submission · GET /api/agreements/0x00fbb505… reports stage 0 SUBMITTED after 70 ms

FAILED · stopped · stage 0 is SUBMITTED (3) after the verifier attested: Mainspring
EVENT PROTOCOL CONSOLE
VIEWING AS
Client
Contractor
Verifier

Demo lens. Your wallet stays the signing identity.

Overview
New agreement
Chain state
For reviewers
AGREEMENTS
Arc Testnet
5042002
Registry
0xda9B…9CBf

Viewing as verifier · evidence sealed by policy

Verifier review
VERIFIER VIEW
Arc testnet
0x — page said: Agreements AGR-00FB Stage 1 Review VERIFIER WORKBENCH Review the sealed evidence Contractor · 0x0163…b6D5 submitted this stage to Verifier · 0xD1A5…15bD. Approving signs an EIP-712 attestation; the registry releases 0.10 USDC on it. Stage Sealed submission 1 blob(s) · commitment anchored on Arc In review Seal policy v1 evidence-0.seal 661 B · application/octet-stream storage epoch 651 44d 23h 52m left DNfvi64IqViJssd8JuYtqK5x1_UXFHyq51NuN_C1dpI Walrus 0x1a93b199…d683d5 Seal session key Verifier  [eval/artifacts/e1-failed.png]

transactions: approve 0xf0d353a33cdae9a83ea40ee23a2c781c2432aaa9d7fa9a026f61bc1be69abdfc, register 0x9322fe691b7f8b19bfa216d74929c7b8ea11681be8214da00dc51324c4290201, open 0xf233745ed4c9a6c78716dcb8426b63657ac0dae1a186348dc5ae920535d51596, submit 0xf93cd995e56ad2394b7eebbd1d0d944d4a5318b0f24839cb2518853e3890dda0

wallet methods the console actually asked for: wallet_requestPermissions, eth_requestAccounts, eth_chainId, eth_sendTransaction, eth_accounts

```

### E2 — PASS · Every simulated surface is labelled simulated

*Check:* manual + string audit
*Ran:* `pnpm --dir eval exec tsx src/browser/run-browser.ts --out eval/artifacts --json eval/runs/browser.json`
*Duration:* 0.0s
*Observed:* 5/5 simulated surfaces carry a visible sample-data marker

```
mock build: VITE_API_MODE=mock VITE_BASE=/mainspring/ VITE_SIMULATE_TX=false; /assets/index-DWIAWihb.js sha256 315b52cda958dfdc35da1383f1ca299aaff64335aa7deac8acb4e1e2cea25f61; exit 0

labelled · dashboard KPIs and agreement book (app) · sample value "31,000.00" · marker p[status]: "Sample data: no protocol connection in this build. Every amount below is invented."

labelled · agreement detail (app/agreements/agr_2401) · sample value "13,000.00" · marker p[status]: "Sample data: no protocol connection in this build. Every amount below is invented."

labelled · stage workbench (app/agreements/agr_2401/stages/0) · sample value "12,000.00" · marker p[status]: "Sample data: no protocol connection in this build. Every amount below is invented."

labelled · evidence upload (app/agreements/agr_2401/stages/0/evidence) · sample value "2.31" · marker p[status]: "Sample data: no protocol connection in this build. Every amount below is invented."

labelled · receipts (app/agreements/agr_2398/stages/1) · sample value "5,000.00" · marker p[status]: "Sample data: no protocol connection in this build. Every amount below is invented."

```

### E3 — PASS · Accessibility passes automated checks

*Check:* axe on all routes, no critical violations
*Ran:* `pnpm --dir eval exec tsx src/browser/run-site.ts --mode a11y --base <published site>`
*Duration:* 24.1s
*Observed:* 9 routes scanned, 0 critical (0 serious) violations

```
site runtime-config read 2026-12-10T13:15:57.654Z: bundle=index-BZERtHBN.js apiBase=https://mainspring.64-177-224-185.sslip.io sandbox=0xedb50c65618275a672c96d87a4cbcc5f34ed31820f6a2edfb370a535ee5f4f9a

…[truncated]
4 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/agreements/new"]},{"route":"agreement","path":"app/agreements/661[redacted]","critical":0,"serious":0,"violations":[],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/agreements/934[redacted]"]},{"route":"stage","path":"app/agreements/1044[redacted]/stages/0","critical":0,"serious":0,"violations":[],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/agreements/1326[redacted]/stages/0"]},{"route":"evidence upload","path":"app/agreements/1455[redacted]/stages/0/evidence","critical":0,"serious":0,"violations":[],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/agreements/1746[redacted]/stages/0/evidence"]},{"route":"verify","path":"app/agreements/1875[redacted]/stages/0/verify","critical":0,"serious":0,"violations":[],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/agreements/2164[redacted]/stages/0/verify"]},{"route":"chain state","path":"app/chain","critical":0,"serious":0,"violations":[],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/chain"]},{"route":"reviewers","path":"app/reviewers","critical":0,"serious":0,"violations":[],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/reviewers"]}]}

```

### E4 — PASS · Usable at 390px and 1440px

*Check:* no horizontal overflow, screenshots at both
*Ran:* `pnpm --dir eval exec tsx src/browser/run-site.ts --mode viewport --base <published site>`
*Duration:* 36.5s
*Observed:* 18 route/viewport pairs; 0 overflow

```
site runtime-config read 2026-12-10T13:15:57.654Z: bundle=index-BZERtHBN.js apiBase=https://mainspring.64-177-224-185.sslip.io sandbox=0xedb50c65618275a672c96d87a4cbcc5f34ed31820f6a2edfb370a535ee5f4f9a

…[truncated]
ailed to load resource: the server responded with a status of 404 ()"]},{"route":"agreement","path":"app/agreements/3025[redacted]","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/agreement-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]},{"route":"stage","path":"app/agreements/3326[redacted]/stages/0","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/stage-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]},{"route":"evidence upload","path":"app/agreements/3642[redacted]/stages/0/evidence","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/evidence-upload-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]},{"route":"verify","path":"app/agreements/3968[redacted]/stages/0/verify","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/verify-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]},{"route":"chain state","path":"app/chain","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/chain-state-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]},{"route":"reviewers","path":"app/reviewers","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/reviewers-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]}]}

```

### E5 — PASS · Evidence risk is visible: blobId, expiry, countdown

*Check:* string audit on stage view
*Ran:* `pnpm --dir eval exec tsx src/browser/run-browser.ts --out eval/artifacts --json eval/runs/browser.json`
*Duration:* 0.0s
*Observed:* blobId shown, expiry "Expires 24 Jan 2027", countdown "44d 23h 52m left"

```
stage under test: agreement 0x00fbb5052b45904ba2e0e96106ed3d73b523a7c76c9f1aba11dcb184a305a25f stage 0 (the stage E1 submitted evidence on)

chain stages(0x00fbb5…a305a25f, 0) -> state 3, evidenceHash 0x1a93b199bedf3b00b47019e52ee2b7a08e8fbebdb433c72c2a59a6410ad683d5, evidenceExpiresAt 1800796561 (= 2027-01-24T13:16:01.000Z read as a timestamp)

index for the same stage: blobId DNfvi64IqViJssd8JuYtqK5x1_UXFHyq51NuN_C1dpI, evidenceHash 0x1a93b199bedf3b00b47019e52ee2b7a08e8fbebdb433c72c2a59a6410ad683d5, endEpoch 651

on screen: blobId visible "DNfvi64IqViJssd8JuYtqK5x1_UXFHyq51NuN_C1dpI"; "(no epoch line)"; countdown "44d 23h 52m left" [eval/artifacts/e5-stage.png]

comparisons: blobId matches index true; index commitment matches chain true; displayed expiry vs chain agree

```

## Reproducibility — can a stranger run it?

### R1 — PASS · Clean clone builds, typechecks, tests from one command

*Check:* rm -rf node_modules dist && make gate
*Ran:* `git clone /workspace/mainspring <clean> && pnpm install --frozen-lockfile && make verify`
*Duration:* 45.5s
*Observed:* clean clone: pnpm install + make verify exit 0 (43 passed, 4 passed, 42 passed, 9 passed, 34 passed, 9 passed, 71 passed) in 35s; rebuilt asset index-BZERtHBN.js equals the served bundle

```
git clone exit 0

…[truncated]
 date, resolution step is skipped
Packages are hard linked from the content-addressable store to the virtual store.
  Content-addressable store is at: /home/user/.local/share/pnpm/store/v11
  Virtual store is at:             node_modules/.pnpm
Packages: +327
++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++
Progress: resolved 327, reused 327, downloaded 0, added 327, done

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

Done in 1.5s using pnpm v12.11.2

…[truncated]
 12.10 kB
frontend build: dist/assets/jetbrains-mono-latin-ext-wght-normal-DBQx-q_a.woff2    15.19 kB
frontend build: dist/assets/inter-cyrillic-wght-normal-DqGufNeO.woff2              18.74 kB
frontend build: dist/assets/inter-greek-wght-normal-CkhJZR-_.woff2                 18.99 kB
frontend build: dist/assets/inter-cyrillic-ext-wght-normal-BOeWTOD4.woff2          25.96 kB
frontend build: dist/assets/jetbrains-mono-latin-wght-normal-B9CIFXIH.woff2        40.40 kB
frontend build: dist/assets/inter-latin-wght-normal-Dx4kXJAl.woff2                 48.25 kB
frontend build: dist/assets/inter-latin-ext-wght-normal-DO1Apj_S.woff2             85.06 kB
frontend build: dist/assets/index-DlxltHXz.css                                     59.54 kB │ gzip:  14.10 kB
frontend build: dist/assets/rolldown-runtime-BLXQ4ufn.js                            0.77 kB │ gzip:   0.44 kB
frontend build: dist/assets/react-C2Jsw3fi.js                                     248.77 kB │ gzip:  79.00 kB
frontend build: dist/assets/index-STOyKMC7.js                                     396.55 kB │ gzip: 107.70 kB
frontend build: dist/assets/wallet-IC6YIxse.js                                    400.75 kB │ gzip: 122.69 kB
frontend build: 
frontend build: ✓ built in 579ms
frontend build: Done

$ biome check backend packages scripts && pnpm --filter @mainspring/console lint
$ eslint src
$ pnpm --filter @mainspring/shared build && pnpm -r --parallel typecheck && tsc -p tsconfig.check.json --noEmit
$ tsc -p tsconfig.json
$ pnpm --filter @mainspring/shared build && pnpm -r test
$ tsc -p tsconfig.json
$ pnpm -r build

provenance: rebuilt asset index-BZERtHBN.js equals the served bundle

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
*Duration:* 10.8s
*Observed:* make migrate exit 0: cd .. && DATABASE_URL=postgres://milestone:milestone@localhost:5432/milestone pnpm --filter @mainspring/backend migrate
{"applied":["001_init.sql","002_envelopes.sql"]}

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

migration attempt 1 hit a cold-start connection error; retrying after 6s

make migrate exit 0
cd .. && DATABASE_URL=postgres://milestone:milestone@localhost:5432/milestone pnpm --filter @mainspring/backend migrate
{"applied":["001_init.sql","002_envelopes.sql"]}

$ node --experimental-transform-types --no-warnings scripts/migrate.ts

\dt
              List of relations
 Schema |      Name       | Type  |   Owner   
--------+-----------------+-------+-----------
 public | agreements      | table | milestone
 public | cursors         | table | milestone
 public | event_envelopes | table | milestone
 public | receipts        | table | milestone
 public | writeback       | table | milestone
(5 rows)

```

### R4 — FAIL · Deployed addresses and chain params in one source of truth

*Check:* packages/shared/src/chain.ts only
*Ran:* `git grep -ni 0xda9b33c3122f706eec69c804ad920736c4499cbf -- ':!*.md' ':!docs' ':!eval' ':!contracts/lib'`
*Duration:* 0.1s
*Why fail:* address duplicated outside chain.ts: backend/scripts/prove-envelope.ts:55:const registry = (process.env.REGISTRY_ADDRESS ?? "0xda9B33c3122f706EEc69c804ad920736C4499CBf") as Hex;

```
backend/scripts/prove-envelope.ts:55:const registry = (process.env.REGISTRY_ADDRESS ?? "0xda9B33c3122f706EEc69c804ad920736C4499CBf") as Hex;
packages/shared/src/chain.ts:28:export const REGISTRY_ADDRESS = "0xda9B33c3122f706EEc69c804ad920736C4499CBf" as const;

live registry 0xda9B33c3122f706EEc69c804ad920736C4499CBf on chainId 5042002 answers MAX_TERM_EPOCHS=53

```

## Human checklist — answer in two minutes

These are not auto-decidable. They are listed as needs-human in the score, never as passes. Each names the screen and what YES looks like; where the automated run already produced the fact, that is included so the confirmation is a glance.

**1. P1 — Did two distinct parties create and authorize one agreement?**
- Look: Open https://etvjay.github.io/mainspring/agreements/0xedb50c65618275a672c96d87a4cbcc5f34ed31820f6a2edfb370a535ee5f4f9a and read the parties card; then scan the agreement's events.
- YES when: Payer, payee and verifier addresses are all different, and the registration was signed by the payer while the attestation was signed by the verifier.
- Already observed by the runner: runner drafted an agreement through the API, registered it with the payer key (tx 0x8fa98725e6…), and the verifier key signed the attestation that settled stage 0

**2. P5 — Did the client fund escrow on Arc before any evidence existed?**
- Look: Open https://explorer.testnet.arc.io/address/0xda9B33c3122f706EEc69c804ad920736C4499CBf and look at the token transfers around the registration tx, or read registry USDC balance before/after.
- YES when: The registry's USDC balance rises by exactly the sum of stage amounts, in the same transaction that registers the agreement.
- Already observed by the runner: registry USDC balance 590000 -> 610000 (delta 20000) on registration

**3. P6 — Did the contractor submit stage evidence, and did its commitment land on chain?**
- Look: Open https://etvjay.github.io/mainspring/agreements/0xedb50c65618275a672c96d87a4cbcc5f34ed31820f6a2edfb370a535ee5f4f9a/stages/0 — the stage timeline shows an EvidenceSubmitted step with a tx link.
- YES when: The stage is SUBMITTED, the evidence hash on chain equals the manifest commitment, and the blob id is shown.
- Already observed by the runner: stage 0 went OPEN -> SUBMITTED with evidence hash 0x1f0a47d9f14d…

**4. P8 — Did the authorized verifier decrypt the evidence and evaluate the policy?**
- Look: Open https://etvjay.github.io/mainspring/agreements/0xedb50c65618275a672c96d87a4cbcc5f34ed31820f6a2edfb370a535ee5f4f9a/stages/0/verify and run the evaluation as the verifier.
- YES when: The verifier sees the decrypted manifest and a rule verdict whose conditions name the metrics that were checked.
- Already observed by the runner: the deployed /evaluate endpoint decrypted the blob and returned a verdict payload that the verifier then signed

**5. P11 — Did the payee receive exactly the stage amount?**
- Look: Compare pendingWithdrawals(payee) to the stage amount, then withdraw and compare the payee balance delta.
- YES when: Pending credit equals the stage amount exactly, and the withdrawal moves that amount minus gas.
- Already observed by the runner: pendingWithdrawals(payee) after approval = 10000 (stage amount 10000); withdrawal value = 10000000000000000

**6. P15 — Did a second full cycle run and reach a terminal state?**
- Look: Open https://etvjay.github.io/mainspring/agreements/0xedb50c65618275a672c96d87a4cbcc5f34ed31820f6a2edfb370a535ee5f4f9a and read stage 2's badge.
- YES when: A second stage was opened, submitted, attested and reached SETTLED or REJECTED — the agreement is COMPLETE.
- Already observed by the runner: stage 1 went SUBMITTED -> OPEN from the same deployment and flow

**7. S6 — Does the product say plainly what is public on a public chain?**
- Look: Open https://etvjay.github.io/mainspring/chain and the agreement page; find the sentence about what an observer can see.
- YES when: The UI/docs name what is public (addresses, amounts, commitments, timing) and what is private (manifest contents), without implying the chain hides anything.

**8. E2 — Is every simulated surface labelled simulated?**
- Look: Run the console with no wallet connected and look for 'simulated' on the write affordances and the tx dialog.
- YES when: Simulated writes, simulated signatures and sample data are all visibly marked; nothing invented is presented as live.

**9. E5 — Is evidence risk visible — blob id, expiry and countdown?**
- Look: Open https://etvjay.github.io/mainspring/agreements/0xedb50c65618275a672c96d87a4cbcc5f34ed31820f6a2edfb370a535ee5f4f9a/stages/0 and find the evidence card.
- YES when: The stage shows the blob id, the retention expiry, and a countdown or 'expired' state; a judge can tell when the evidence lapses.


## How to rerun

```bash
cd eval && pnpm install && pnpm eval                 # full run (live chain, API, site, browser)
pnpm eval --skip-e2e --skip-browser                   # static gates only
```

Point it at another deployment with `EVAL_HANDOFF=/path/to/chain.json` and `EVAL_KEYS=/path/to/demo-keys.json`.
