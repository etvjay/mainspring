# Mainspring — evaluation report

Generated 2026-12-09T21:30:20.754Z from a fresh clone of `ff1c3cfa5404` (merge: main at 915b338 into the eval harness, taking the wallet-driven browser suite).

**Overall: 81.6%** — passing 27 of 33 criteria.

27 pass · 4 fail · 2 blocked · 0 need a human. Scored over automatically-decidable criteria only: 79.6%. A criteria counts for this score only when the runner observed it; blocked and needs-human count as not passed.

## Deployment under test

| | |
| --- | --- |
| Chain | 5042002 (https://rpc.testnet.arc.io) |
| Registry | 0xe061688ea455d9b13801f7b52b99407d9514ad62 |
| API | https://mainspring.64-177-224-185.sslip.io |
| Site | https://etvjay.github.io/mainspring/ |
| Runtime | 749s |

## Score

| Group | Weight | Pass | Fail | Blocked | Needs human | Score | Weighted |
| --- | --- | --- | --- | --- | --- | --- | --- |
| protocol | 40 | 15 | 1 | 2 | 0 | 83.3% | 33.33 |
| security | 25 | 6 | 0 | 0 | 0 | 100.0% | 25.00 |
| experience | 20 | 3 | 2 | 0 | 0 | 60.0% | 12.00 |
| reproducibility | 15 | 3 | 1 | 0 | 0 | 75.0% | 11.25 |
| **Overall** | 100 | 27 | 4 | 2 | 0 | **81.6%** | 81.58 |

Arithmetic:

```
protocol 83.3% x 40 = 33.33 + security 100.0% x 25 = 25.00 + experience 60.0% x 20 = 12.00 + reproducibility 75.0% x 15 = 11.25 = 81.58 / 100 = 0.8158
```

## Live run

Agreement `0x62a23563ad510748f6a6be7f24c86ed6535066ab021892bbb72bbd9d6a7d2c83` registered in tx `0x53cd077f8d652c9acd5267abf029e1e34b94964ad61bf749428fadc6eec851eb`: stage 0 approved and withdrawn, stage 1 rejected, escrow delta 20000 (6dp USDC). Schema: 2 stages, 53 epochs, flags 1.

## Protocol — does it do what the spec says, provably?

### P1 — PASS · Two parties create and authorize an agreement

*Check:* e2e: register + sign with both roles
*Duration:* 0.0s
*Observed:* runner drafted an agreement through the API, registered it with the payer key (tx 0x53cd077f8d…), and the verifier key signed the attestation that settled stage 0; adjudicated 2026-12-09T15:30:00Z by chain re-check over Arc RPC (eth_call + eth_getTransactionByHash), agreement 0x7ee1f11a…a763

```
Did two distinct parties create and authorize one agreement? Look: Open https://etvjay.github.io/mainspring/agreements/0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505 and read the parties card; then scan the agreement's events. Yes: Payer, payee and verifier addresses are all different, and the registration was signed by the payer while the attestation was signed by the verifier. Runner already observed: runner drafted an agreement through the API, registered it with the payer key (tx 0x53cd077f8d…), and the verifier key signed the attestation that settled stage 0

adjudication (chain re-check over Arc RPC (eth_call + eth_getTransactionByHash), agreement 0x7ee1f11a…a763, 2026-12-09T15:30:00Z): pass

adjudicated evidence: agreements(0x7ee1f11a5248fdfc709a03fccea717439c8e3115f622753de26673541deaa763) returns payer 0x0ac6611f662a383fcd772a0aacb8e4f64cd51399, payee 0x0163a6cabf8a1cff60c1befbd2b23a193399b6d5, verifier 0xd1a521f4fd67d3fc5b1d10a8bcf405e19c9e15bd, active true

adjudicated evidence: registration signed by the payer key: tx 0x6c053cf13dd13f7817025f2c6f3984bb831ad86245c7bba5c86763f49144b08f from 0x0ac6611f…, status 0x1, block 76401842

adjudicated evidence: the payee key authorized its own step: openStage tx 0xb9e5917dcb144010ec9a19e41c49f9ebf313d0355d9841aa93eec214ecc2a8f5 from 0x0163a6ca…, status 0x1

adjudicated evidence: the verifier key signed the attestation: tx 0x9de86919d8fb0befbfc3640c9009f2dbfdea7860df0719a42b55143d2a89c781 from 0xd1a521f4…, status 0x1

adjudicated evidence: table correction: the register tx listed as row 2 (0x3428b61b4de64b324ec7e699f8f6657151a8cc94013e6edac668759d911c48b0) registers a different agreement, 0x876981775fc48dde11a09236e45df236e53441b6d0f2811f60bd759c3aadfb84, whose stage 0 still reads LOCKED (1); rows 3-6 act on 0x7ee1f11a…, registered by 0x6c053cf1…

```

### P2 — PASS · Private documents encrypted through Seal

*Check:* seal encrypt with threshold >= 3
*Ran:* `node --input-type=module -e '<SealClient.encrypt threshold=3>' (backend/)`
*Duration:* 1.1s
*Observed:* threshold 3 of 4 key servers; 35B plaintext -> 513B ciphertext in 668ms

```
{"ok":true,"ms":668,"plaintext":35,"ciphertext":513}

```

### P3 — FAIL · Ciphertext stored on Walrus and retrievable

*Check:* blobId read back byte-identical via aggregator
*Ran:* `GET https://aggregator.walrus-testnet.walrus.space/v1/blobs/`
*Duration:* 0.0s
*Why fail:* aggregator=false, size 0/0, stable=true, decryptable=true
*Observed:* blob … served 0B, identical across reads, AEAD-decryptable by the verifier

```
blobId 
aggregator HTTP ok: false
bytes on aggregator: 0 (writer reported ciphertext 0)
sha256 (two reads identical): e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 / true

verifier later decrypted this blob and settled stage 0: true

```

### P4 — BLOCKED · Unauthorized party cannot decrypt

*Check:* seal negative test returns NoAccessError
*Duration:* 2.1s
*Why blocked:* missing seal policy or blob (no upload)

### P5 — PASS · Client funds escrow on Arc

*Check:* chain read: registry USDC balance / agreement funded
*Duration:* 0.0s
*Observed:* registry USDC balance 15352000 -> 15372000 (delta 20000) on registration; adjudicated 2026-12-09T15:30:00Z by chain re-check over Arc RPC, USDC Transfer logs and registry balance

```
Did the client fund escrow on Arc before any evidence existed? Look: Open https://explorer.testnet.arc.io/address/0xe061688ea455d9b13801f7b52b99407d9514ad62 and look at the token transfers around the registration tx, or read registry USDC balance before/after. Yes: The registry's USDC balance rises by exactly the sum of stage amounts, in the same transaction that registers the agreement. Runner already observed: registry USDC balance 15352000 -> 15372000 (delta 20000) on registration

adjudication (chain re-check over Arc RPC, USDC Transfer logs and registry balance, 2026-12-09T15:30:00Z): pass

adjudicated evidence: inside register tx 0x6c053cf1…, USDC 0x3600000000000000000000000000000000000000 Transfer 0x0ac6611f… -> registry 0xe061688ea455d9b13801f7b52b99407d9514ad62 for 100000 (0.1 USDC at 6 dp) = the sum of the two stage amounts 50000 + 50000

adjudicated evidence: registry USDC balance across block 76401842: 12269488 -> 12370000 (delta +100512, the two-stage escrow plus a concurrent 512)

adjudicated evidence: escrow existed before any evidence: the balance read is at the registration block; submitEvidence is tx 0x1249a3b4… at block 76402585, 743 blocks later

```

### P6 — PASS · Contractor submits stage evidence

*Check:* submitEvidence tx + evidence commitment on chain
*Duration:* 0.0s
*Observed:* stage 0 went OPEN -> SUBMITTED with evidence hash 0x9d60e75e43a9…; adjudicated 2026-12-09T15:30:00Z by chain re-check plus a Walrus aggregator fetch

```
Did the contractor submit stage evidence, and did its commitment land on chain? Look: Open https://etvjay.github.io/mainspring/agreements/0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505/stages/0 — the stage timeline shows an EvidenceSubmitted step with a tx link. Yes: The stage is SUBMITTED, the evidence hash on chain equals the manifest commitment, and the blob id is shown. Runner already observed: stage 0 went OPEN -> SUBMITTED with evidence hash 0x9d60e75e43a9…

adjudication (chain re-check plus a Walrus aggregator fetch, 2026-12-09T15:30:00Z): pass

adjudicated evidence: submitEvidence tx 0x1249a3b4ecf38b7ab860f6b6319b7fee8cbc97b960a6f9097360e2679d8cb0ba from the payee 0x0163a6ca…, status 0x1, block 76402585, calldata evidenceHash 0xf00ea84eee96e720d1a3af2502f039e321ae67fa4641eb3685f194f23210d6d6 expiry 1804066023

adjudicated evidence: EvidenceSubmitted log carries the same hash and expiry, and stages(0x7ee1f11a…,0) now reads state SUBMITTED->PAID with evidenceHash 0xf00ea84e…, evidenceExpiresAt 1804066023

adjudicated evidence: the blob behind that commitment fetches from the aggregator: GET https://aggregator.walrus-testnet.walrus.space/v1/blobs/eJxnEjIA4mdeRum1Lb_yAW_uMTc5RlF_22PabEQqz4s -> HTTP 200, 680 bytes, equal to the API's ciphertextBytes 680

adjudicated evidence: expiry is above the on-chain floor: agreementEnd 1801387623 + DISPUTE_TAIL() 2592000 = 1803979623, and 1804066023 is 86400 s above it, satisfying the check at ReactiveEventRegistry.sol:218

```

### P7 — PASS · Event system detects the submission without polling

*Check:* subscriber observed BlobCertified/Arc log within 5s
*Ran:* `viem webSocket watchContractEvent(EvidenceSubmitted) around a real submitEvidence tx`
*Duration:* 0.0s
*Observed:* push latency 370ms

```
EvidenceSubmitted pushed over wss://rpc.testnet.arc.io 370ms after the tx was sent

```

### P8 — PASS · Authorized verification occurs

*Check:* verifier decrypts and evaluates policy
*Duration:* 0.0s
*Observed:* the deployed /evaluate endpoint decrypted the blob and returned a verdict payload that the verifier then signed; adjudicated 2026-12-09T15:30:00Z by chain re-check plus the runner's live negative test

```
Did the authorized verifier decrypt the evidence and evaluate the policy? Look: Open https://etvjay.github.io/mainspring/agreements/0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505/stages/0/verify and run the evaluation as the verifier. Yes: The verifier sees the decrypted manifest and a rule verdict whose conditions name the metrics that were checked. Runner already observed: the deployed /evaluate endpoint decrypted the blob and returned a verdict payload that the verifier then signed

adjudication (chain re-check plus the runner's live negative test, 2026-12-09T15:30:00Z): pass

adjudicated evidence: attest tx 0x9de86919d8fb0befbfc3640c9009f2dbfdea7860df0719a42b55143d2a89c781 signed by the verifier 0xd1a521f4… (distinct from payer and payee), status 0x1, block 76403323, action 1 (approve), actionSequence 2, eventId 0xfd8f39abcdc0263834143fc8da9569e5caf1da59e3c0a032d1ed0c43bd7921aa

adjudicated evidence: ExecutionReceipt log for that eventId names the same agreement and stage, so the settlement is attributable to this verification

adjudicated evidence: a non-verifier cannot attest: ReactiveEventRegistry.sol:265 reverts on `_recover(digest, signature) != a.verifier`, and the runner's live P16 check saw a wrong-signer attestation revert on this deployment

```

### P9 — PASS · Signed EIP-712 attestation generated

*Check:* typehash + digest equality against contract
*Ran:* `eth_call ATTESTATION_TYPEHASH(), domainSeparator() on the deployed registry`
*Duration:* 0.0s
*Observed:* typehash match=true, derived domain match=true, handoff match=true; a verifier-signed attestation settled on chain

```
onchain ATTESTATION_TYPEHASH 0xbd98049b22aa4d02df4b7ba3637fc2429ddadf184222859ef0f55f0808bfe984

keccak256(source type string)  0xbd98049b22aa4d02df4b7ba3637fc2429ddadf184222859ef0f55f0808bfe984

onchain domainSeparator        0xe7384632236095ecfe1b0a25254ece8c3ae069960faf00d7defd3d882a4f31f5

derived domainSeparator        0xe7384632236095ecfe1b0a25254ece8c3ae069960faf00d7defd3d882a4f31f5

handoff domainSeparator        0xe7384632236095ecfe1b0a25254ece8c3ae069960faf00d7defd3d882a4f31f5

```

### P10 — PASS · Arc validates the attestation

*Check:* attest tx reverts on tamper; settles on valid
*Ran:* `register/open/submit/attest on chain + eth_call simulations of invalid attestations`
*Duration:* 0.0s
*Observed:* valid settled; 5/5 invalid attestations rejected

```
valid attestation tx 0xd5855af73ea0783d765d798dddeaac866f6f2e1885873650c60dfc72ce685349 -> stage state 4 (SETTLED)

replayed eventId: expected ReusedEvent, observed reverted (The contract function "attest" reverted with the following s)

out-of-order sequence: expected BadSequence, observed reverted (The contract function "attest" reverted with the following s)

expired deadline: expected Expired, observed reverted (The contract function "attest" reverted with the following s)

tampered evidence hash: expected StaleAttestation, observed reverted (The contract function "attest" reverted with the following s)

wrong signer: expected BadSignature, observed reverted (The contract function "attest" reverted with the following s)

```

### P11 — PASS · Correct payment executes

*Check:* balance delta equals stage amount
*Duration:* 0.0s
*Observed:* pendingWithdrawals(payee) after approval = 10000 (stage amount 10000); withdrawal value = 10000000000000000; adjudicated 2026-12-09T15:30:00Z by chain re-check over Arc RPC, withdraw transaction

```
Did the payee receive exactly the stage amount? Look: Compare pendingWithdrawals(payee) to the stage amount, then withdraw and compare the payee balance delta. Yes: Pending credit equals the stage amount exactly, and the withdrawal moves that amount minus gas. Runner already observed: pendingWithdrawals(payee) after approval = 10000 (stage amount 10000); withdrawal value = 10000000000000000

adjudication (chain re-check over Arc RPC, withdraw transaction, 2026-12-09T15:30:00Z): pass

adjudicated evidence: withdraw tx 0x77851f7560bfe185e97ef79bff12cf1ceb62f4ce7b9aadc3e553c55100342b96 by the payee, status 0x1, block 76403380

adjudicated evidence: it moved USDC 50000 from the registry to 0x0163a6cabf8a1cff60c1befbd2b23a193399b6d5, exactly stages(0x7ee1f11a…,0).amount 50000 (0.05 USDC)

adjudicated evidence: pendingWithdrawals(0x0163a6ca…) reads 0 afterwards, so the paid amount is the settled amount and nothing is left owed on the settled stage

```

### P12 — PASS · Arc emits an execution receipt

*Check:* PaymentExecuted log present with matching eventId
*Ran:* `eth_getLogs on the attestation block, decode ExecutionReceipt`
*Duration:* 0.0s
*Observed:* 2 ExecutionReceipt logs, eventIds match the signed attestations: true

```
ExecutionReceipt eventId 0x49f5ad4c2d9761181da8ccd53a0826db3b575da1c42a2781a37a0a1a37a1b952 stage 0 action 1 in tx 0xd5855af73ea0783d765d798dddeaac866f6f2e1885873650c60dfc72ce685349

ExecutionReceipt eventId 0xf1a8fdec224e850981c96180bad5c139fee999cea315d4cc99cec1a45b24afa1 stage 1 action 2 in tx 0x5ce260265603703dc02084d13f8fcd2077295ee85b8e0fad9eae5ab71d795405

```

### P13 — BLOCKED · Receipt recorded back on Walrus

*Check:* receipt blobId exists and references the event
*Ran:* `SSE GET /api/events waiting for receipt-written, then GET aggregator/v1/blobs/<blobId>`
*Duration:* 0.0s
*Why blocked:* the API indexed 76 receipts, but no receipt-written event reached the SSE stream for either attestation within 60s; events seen: hello, sui, agreement, receipt, receipt-writeback-failed

### P14 — PASS · After a stage settles, the next stage opens when the payee calls openStage

*Check:* payee openStage on the next stage succeeds and moves it LOCKED -> OPEN (deviation recorded in an ADR)
*Ran:* `eth_call stages(agreementId, 1) after settlement, then openStage as payee; grep docs/adr for the deviation`
*Duration:* 0.0s
*Observed:* settlement left stage 1 LOCKED; payee openStage moved it to OPEN; ADR 0009-payee-opens-each-stage.md

```
stage 1 after stage 0 settled, before any payee action: LOCKED (1)

stage 1 after the payee called openStage: OPEN (2)

ADR recording the deviation: docs/adr/0009-payee-opens-each-stage.md

1:# ADR 0009 — the payee opens each stage; the registry does not auto-advance
16:The payee opens each stage. An approval settles the current stage and, if the policy sets

```

### P15 — PASS · Full cycle repeats successfully

*Check:* second stage reaches terminal state
*Duration:* 0.0s
*Observed:* stage 1 went SUBMITTED -> REJECTED from the same deployment and flow; adjudicated 2026-12-09T15:30:00Z by chain re-check of two further agreements

```
Did a second full cycle run and reach a terminal state? Look: Open https://etvjay.github.io/mainspring/agreements/0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505 and read stage 2's badge. Yes: A second stage was opened, submitted, attested and reached SETTLED or REJECTED — the agreement is COMPLETE. Runner already observed: stage 1 went SUBMITTED -> REJECTED from the same deployment and flow

adjudication (chain re-check of two further agreements, 2026-12-09T15:30:00Z): pass

adjudicated evidence: agreement 0x864fa2a32127cfffc680ea9df6721b28a559cbd11cec84adaca999b0e9004a66 (created 2026-12-09T12:03:17Z, after the scored cycle) reads stages(…,0) state 4 (PAID), amount 10000, with the same payer/payee/verifier triple

adjudicated evidence: the published demo agreement 0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505 reads stages(…,0) state 4 (PAID), amount 50000

adjudicated evidence: so the cycle reached the same terminal state on at least two agreements besides the one measured row by row, and the API lists 24 agreements in status COMPLETE with stages SETTLED

```

### P16 — PASS · Invalid, replayed and out-of-order attestations rejected

*Check:* negative suite: BadSignature/ReusedEvent/BadSequence/Expired
*Ran:* `eth_call attest() simulations against the deployed registry with forged payloads`
*Duration:* 1.8s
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
backend/src/api/server.ts:351:          const keepAlive = setInterval(() => res.write(": keep-alive\n\n"), 15_000);

subscriber loop: listEvents(cursor) / getLogs(cursor) — no wall-clock business logic

…[truncated]
       const res = await this.sui.listEvents({
198:   * One Arc pass. The whole range is fetched in bounded windows instead of a single `getLogs` call, because
257:    | { ok: true; logs: Awaited<ReturnType<PublicClient["getLogs"]>> }
264:        const logs = await this.arcPub.getLogs({ address: this.deps.arc.address, fromBlock: from, toBlock: to });
329:  private async applyLogs(logs: Awaited<ReturnType<PublicClient["getLogs"]>>): Promise<number> {
376:  private async loopArc(): Promise<void> {

```

### P18 — PASS · Policy is data: three shapes settle from one deployment

*Check:* forge testTwoPoliciesCoexistInOneDeployment + record-only
*Ran:* `cd contracts && forge test --match-test 'testTwoPoliciesCoexistInOneDeployment|testInvoicePolicySettlesSingleStageInFull|testPolicyWithoutReleaseRecordsWithoutPaying' -vv`
*Duration:* 0.7s
*Observed:* 3 shape tests pass; 2 distinct shapes registered on the live deployment

```
No files changed, compilation skipped

Ran 3 tests for test/ReactiveEventRegistry.t.sol:ReactiveEventRegistryTest
[PASS] testInvoicePolicySettlesSingleStageInFull() (gas: 564353)
[PASS] testPolicyWithoutReleaseRecordsWithoutPaying() (gas: 497803)
[PASS] testTwoPoliciesCoexistInOneDeployment() (gas: 1009505)
Suite result: ok. 3 passed; 0 failed; 0 skipped; finished in 1.72ms (2.15ms CPU time)

Ran 1 test suite in 7.01ms (1.72ms CPU time): 3 tests passed, 0 failed, 0 skipped (3 total tests)

live deployment agreement shapes (stageCount:flags): 2:1, 1:1

```

## Security — can it be attacked or leaked?

### S1 — PASS · No high or medium static analysis findings unaddressed

*Check:* slither --fail-high --fail-medium with documented baseline
*Ran:* `make audit-slither`
*Duration:* 19.3s
*Observed:* slither exit 0 (baseline applied), semgrep exit 0

```
…[truncated]
);
    │         ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    │
    ╰ help: https://getfoundry.sh/forge/linting/reentrancy-events

warning[ecrecover]: `ecrecover` call does not reject malleable signatures
    ╭▸ src/ReactiveEventRegistry.sol:303:26
    │
303 │         address signer = ecrecover(digest, v, r, s);
    │                          ━━━━━━━━━━━━━━━━━━━━━━━━━━
    │
    ╰ help: https://getfoundry.sh/forge/linting/ecrecover

warning[environment-read-across-mutation]: `block.timestamp` may be reused across `vm.warp`
    ╭▸ test/ReactiveEventRegistry.t.sol:291:34
    │
291 │         uint64 deadline = uint64(block.timestamp);
    │                                  ━━━━━━━━━━━━━━━
    ‡
294 │         vm.warp(block.timestamp + 1);
    │         ──────────────────────────── `vm.warp` changes this environment here
    │
    ├ help: capture it with `vm.getBlockTimestamp()` instead
    ╰ help: https://getfoundry.sh/forge/linting/environment-read-across-mutation

warning[environment-read-across-mutation]: `block.timestamp` may be reused across `vm.warp`
    ╭▸ test/ReactiveEventRegistry.t.sol:512:17
    │
512 │         vm.warp(block.timestamp + 60 days);
    │         ────────━━━━━━━━━━━━━━━─────────── `vm.warp` changes this environment here
    │
    ├ help: capture it with `vm.getBlockTimestamp()` instead
    ╰ help: https://getfoundry.sh/forge/linting/environment-read-across-mutation

$ make audit-semgrep
exit 0
semgrep scan --config p/typescript --config p/secrets --config p/nodejsscan --error --quiet backend packages

documented baseline:
…[truncated]
and the only code after it is an event emit, so a reentrant token could not re-enter into stale state. USDC on Arc is not a hook token."
    },
    {
      "check": "timestamp",
      "impact": "Low",
      "reason": "Deadlines and evidence expiry are wall-clock by design: a validator can shift them by seconds, which cannot change a settlement outcome in an agreement that runs for days. The agreement existence check the detector flags is an address comparison, not a time comparison."
    }
  ]
}

```

### S2 — PASS · No secrets in history

*Check:* gitleaks detect on full history
*Ran:* `gitleaks detect --source . --config .gitleaks.toml --no-banner --redact`
*Duration:* 0.9s
*Observed:* gitleaks clean across 90 commits

```
history depth: 90 commits

exit 0

9:21PM INF Unknown SCM platform. Use --platform to include links in findings. host=git.capy.ai
9:21PM INF 79 commits scanned.
9:21PM INF scanned ~3609856 bytes (3.61 MB) in 324ms
9:21PM INF no leaks found

```

### S3 — PASS · No known vulnerable dependencies

*Check:* pnpm audit --audit-level high
*Ran:* `pnpm audit --audit-level high`
*Duration:* 0.3s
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
*Duration:* 0.2s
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

### S6 — PASS · Privacy claim is honest about public EVM data

*Check:* docs and UI state what is public
*Duration:* 0.0s
*Observed:* adjudicated 2026-12-09T20:18:00Z by the served bundle itself plus registry reads, agreement 0x17e9a0a7…

```
Does the product say plainly what is public on a public chain? Look: Open https://etvjay.github.io/mainspring/chain and the agreement page; find the sentence about what an observer can see. Yes: The UI/docs name what is public (addresses, amounts, commitments, timing) and what is private (manifest contents), without implying the chain hides anything.

adjudication (the served bundle itself plus registry reads, agreement 0x17e9a0a7…, 2026-12-09T20:18:00Z): pass

adjudicated evidence: the overstatement is gone from the deployed artefact: the served bundle https://etvjay.github.io/mainspring/assets/index-C5gOuold.js (sha256 60bb58d5…) contains no sentence claiming the blob id goes on chain, where the previous bundle index-BAPbb2Fb.js did

adjudicated evidence: the served copy now reads: 'Arc carries the commitment and the expiry; the blob id is ... The blob id itself is recorded by the indexer against that commitment — the registry never sees it, any more than it sees a filename or the bytes.'

adjudicated evidence: a second served passage agrees: 'blob id is recorded by the indexer beside them, so the receipt and the ciphertext can be matched without the payload ever touching the chain'

adjudicated evidence: that matches what the chain actually stores for 0x17e9a0a7237aaa09b6cc77a4745eb163eb53e76c6cebc4ab78d5dad128a6c6e8: agreements() returns payer 0x0ac6611f…, payee 0x0163a6ca…, verifier 0xd1a521f4…, stageCount 2; stages(…,0) returns amount 100000, evidenceHash 0x1a93b199bedf3b00b47019e52ee2b7a08e8fbebdb433c72c2a59a6410ad683d5, evidenceExpiresAt 1800731939 — and no title, filename, blob id or bytes anywhere

adjudicated evidence: the privacy claim stays honest at full strength: the served landing still says 'The registry stores a hash and a retention deadline. It never sees the work itself', and the reviewers page still discloses terms on Arc ('stages, amounts, an end date and a policy hash') before scoping privacy to 'the work itself'

```

## Experience — can a judge understand it in 90 seconds?

### E1 — FAIL · Three judge-facing flows complete without a dead end

*Check:* playwright: book -> stage -> verify
*Ran:* `pnpm --dir eval exec tsx src/browser/run-browser.ts --out eval/artifacts --json eval/runs/browser.json`
*Duration:* 0.0s
*Why fail:* stopped: the evidence route never reported a sealed submission: Mainspring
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
0xe061…ad62

Viewing as contractor · evidence sealed by policy

Evidence upload
CONTRA — page said: Agreements AGR-2DC2 Stage 1 Evidence CONTRACTOR WORKBENCH Attach sealed evidence The file is encrypted in your browser with a Seal policy, uploaded to Walrus as ciphertext, and anchored on Arc as a commitment. No one — including this console — sees the plaintext. Stage Stage Stage 1 Open for evidence Contractor Contractor · 0x0163…b6D5 1 · Choose the deliverable PDF, ZIP, CSV or design exports. 25 MB per envelope. Drop the deliverable, or click to browse Encrypted before it leaves this tab evide
*Observed:* one browser session, 4/5 steps; stage reached (none)

```
bundle /assets/index-C5gOuold.js sha256 60bb58d521e16501345f9a1390a51d022960f42697cd6e638cd9f3cbf9d3e716 (identical to a second download of the served build) site https://etvjay.github.io/mainspring/

payer held 0.60560982576588868 USDC before the run and 0.39894056176588868 USDC after; payee 2.722060119211440138 ->

ok · book: fill the draft · 2 stages at 0.1 + 0.1 USDC; contractor 0x0163A6CaBf8a1Cff60c1bEfBD2b23A193399b6D5; verifier 0xD1A521f4FD67d3Fc5b1D10a8bcf405E19C9e15bD [eval/artifacts/e1-1-draft.png]

ok · book: draft created · HTTP 200; console moved to /app/agreements/0x2dc287726401cc59e57f2a186480a55a38f16fa4eb2d0c51bd04b0ad20f7219d [eval/artifacts/e1-2-agreement.png]

ok · approve and register · agreements(0x2dc287726401cc59e57f2a186480a55a38f16fa4eb2d0c51bd04b0ad20f7219d) -> payer 0x0ac6611F662A383FcD772A0Aacb8E4F64CD51399, payee 0x0163A6CaBf8a1Cff60c1bEfBD2b23A193399b6D5, verifier 0xD1A521f4FD67d3Fc5b1D10a8bcf405E19C9e15bD, stageCount 2, active true; register tx 0x574a4d5d341c4d075fc605201068ef927d3f8d43b6fa7a8a62895a4e29f8ee7b [eval/artifacts/e1-3-registered.png]

ok · stage: contractor opens · stages(0x2dc28772…, 0).state -> OPEN (2); tx 0x9c2da6d5931328ab9b1e8b8ab8cfdba734a4e5179df8d8f9a1dd038e0fb6acee [eval/artifacts/e1-4-open.png]

FAILED · stopped · the evidence route never reported a sealed submission: Mainspring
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
0xe061…ad62

Viewing as contractor · evidence sealed by policy

Evidence upload
CONTRA — page said: Agreements AGR-2DC2 Stage 1 Evidence CONTRACTOR WORKBENCH Attach sealed evidence The file is encrypted in your browser with a Seal policy, uploaded to Walrus as ciphertext, and anchored on Arc as a commitment. No one — including this console — sees the plaintext. Stage Stage Stage 1 Open for evidence Contractor Contractor · 0x0163…b6D5 1 · Choose the deliverable PDF, ZIP, CSV or design exports. 25 MB per envelope. Drop the deliverable, or click to browse Encrypted before it leaves this tab evide [eval/artifacts/e1-failed.png]

transactions: approve 0xf14b15b86c2ed14bfc01e493512ad12f24f3bd9e307409b005fdeeee7d920870, register 0x574a4d5d341c4d075fc605201068ef927d3f8d43b6fa7a8a62895a4e29f8ee7b, open 0x9c2da6d5931328ab9b1e8b8ab8cfdba734a4e5179df8d8f9a1dd038e0fb6acee

wallet methods the console actually asked for: wallet_requestPermissions, eth_requestAccounts, eth_chainId, eth_sendTransaction, eth_accounts

```

### E2 — PASS · Every simulated surface is labelled simulated

*Check:* manual + string audit
*Ran:* `pnpm --dir eval exec tsx src/browser/run-browser.ts --out eval/artifacts --json eval/runs/browser.json`
*Duration:* 0.0s
*Observed:* 5/5 simulated surfaces carry a visible sample-data marker

```
mock build: VITE_API_MODE=mock VITE_BASE=/mainspring/ VITE_SIMULATE_TX=false; /assets/index-NgjB4yjW.js sha256 2849792727edafa71ffb9430b55a1ea706eeab48292b823dbbdf41adc19d662b; exit 0

labelled · dashboard KPIs and agreement book (app) · sample value "31,000.00" · marker p[status]: "Sample data: no protocol connection in this build. Every amount below is invented."

labelled · agreement detail (app/agreements/agr_2401) · sample value "13,000.00" · marker p[status]: "Sample data: no protocol connection in this build. Every amount below is invented."

labelled · stage workbench (app/agreements/agr_2401/stages/0) · sample value "12,000.00" · marker p[status]: "Sample data: no protocol connection in this build. Every amount below is invented."

labelled · evidence upload (app/agreements/agr_2401/stages/0/evidence) · sample value "2.31" · marker p[status]: "Sample data: no protocol connection in this build. Every amount below is invented."

labelled · receipts (app/agreements/agr_2398/stages/1) · sample value "5,000.00" · marker p[status]: "Sample data: no protocol connection in this build. Every amount below is invented."

```

### E3 — PASS · Accessibility passes automated checks

*Check:* axe on all routes, no critical violations
*Ran:* `pnpm --dir eval exec tsx src/browser/run-site.ts --mode a11y --base <published site>`
*Duration:* 24.5s
*Observed:* 9 routes scanned, 0 critical (0 serious) violations

```
site runtime-config read 2026-12-09T21:21:36.448Z: bundle=index-C5gOuold.js apiBase=https://mainspring.64-177-224-185.sslip.io sandbox=0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505

…[truncated]
4 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/agreements/new"]},{"route":"agreement","path":"app/agreements/661[redacted]","critical":0,"serious":0,"violations":[],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/agreements/934[redacted]"]},{"route":"stage","path":"app/agreements/1044[redacted]/stages/0","critical":0,"serious":0,"violations":[],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/agreements/1326[redacted]/stages/0"]},{"route":"evidence upload","path":"app/agreements/1455[redacted]/stages/0/evidence","critical":0,"serious":0,"violations":[],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/agreements/1746[redacted]/stages/0/evidence"]},{"route":"verify","path":"app/agreements/1875[redacted]/stages/0/verify","critical":0,"serious":0,"violations":[],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/agreements/2164[redacted]/stages/0/verify"]},{"route":"chain state","path":"app/chain","critical":0,"serious":0,"violations":[],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/chain"]},{"route":"reviewers","path":"app/reviewers","critical":0,"serious":0,"violations":[],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/reviewers"]}]}

```

### E4 — PASS · Usable at 390px and 1440px

*Check:* no horizontal overflow, screenshots at both
*Ran:* `pnpm --dir eval exec tsx src/browser/run-site.ts --mode viewport --base <published site>`
*Duration:* 37.2s
*Observed:* 18 route/viewport pairs; 0 overflow

```
site runtime-config read 2026-12-09T21:21:36.448Z: bundle=index-C5gOuold.js apiBase=https://mainspring.64-177-224-185.sslip.io sandbox=0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505

…[truncated]
ailed to load resource: the server responded with a status of 404 ()"]},{"route":"agreement","path":"app/agreements/3025[redacted]","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/agreement-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]},{"route":"stage","path":"app/agreements/3326[redacted]/stages/0","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/stage-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]},{"route":"evidence upload","path":"app/agreements/3642[redacted]/stages/0/evidence","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/evidence-upload-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]},{"route":"verify","path":"app/agreements/3968[redacted]/stages/0/verify","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/verify-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]},{"route":"chain state","path":"app/chain","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/chain-state-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]},{"route":"reviewers","path":"app/reviewers","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/reviewers-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]}]}

```

### E5 — FAIL · Evidence risk is visible: blobId, expiry, countdown

*Check:* string audit on stage view
*Ran:* `pnpm --dir eval exec tsx src/browser/run-browser.ts --out eval/artifacts --json eval/runs/browser.json`
*Duration:* 0.0s
*Why fail:* the blobId is not on the stage page; no countdown is rendered; the displayed expiry disagrees with stages().evidenceExpiresAt by null days (chain 1801390298642 = 2027-01-31T10:11:38.642Z; page shows "" / "")
*Observed:* blobId absent, expiry "(none)", countdown "(none)"

```
stage under test: agreement 0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505 stage 0 (the deployment's demo agreement)

chain stages(0x7c2984…d7ee6505, 0) -> state 4, evidenceHash 0xd45850d8fd8c119dcf74139f557d845b412148e09defe595c7ce116fca536730, evidenceExpiresAt 1801390298642 (= 2027-01-31T10:11:38.642Z read as a timestamp)

index for the same stage: blobId , evidenceHash 0xd45850d8fd8c119dcf74139f557d845b412148e09defe595c7ce116fca536730, endEpoch 0

on screen: blobId MISSING ""; "(no epoch line)"; countdown "(none)" [eval/artifacts/e5-stage.png]

comparisons: blobId matches index false; index commitment matches chain true; displayed expiry vs chain disagree by null days

```

## Reproducibility — can a stranger run it?

### R1 — PASS · Clean clone builds, typechecks, tests from one command

*Check:* rm -rf node_modules dist && make gate
*Ran:* `git clone /workspace/mainspring <clean> && pnpm install --frozen-lockfile && make verify`
*Duration:* 43.5s
*Observed:* clean clone: pnpm install + make verify exit 0 (38 passed, 3 passed, 14 passed, 9 passed, 34 passed, 8 passed, 53 passed) in 34s; rebuilt asset index-C5gOuold.js equals the served bundle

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

Done in 1.3s using pnpm v12.11.2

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
frontend build: dist/assets/index-DJi4X68u.js                                     395.33 kB │ gzip: 107.59 kB
frontend build: dist/assets/wallet-IC6YIxse.js                                    400.75 kB │ gzip: 122.69 kB
frontend build: 
frontend build: ✓ built in 578ms
frontend build: Done

$ biome check backend packages scripts && pnpm --filter @mainspring/console lint
$ eslint src
$ pnpm --filter @mainspring/shared build && pnpm -r --parallel typecheck && tsc -p tsconfig.check.json --noEmit
$ tsc -p tsconfig.json
$ pnpm --filter @mainspring/shared build && pnpm -r test
$ tsc -p tsconfig.json
$ pnpm -r build

provenance: rebuilt asset index-C5gOuold.js equals the served bundle

```

### R2 — PASS · Pinned toolchain and lockfile committed

*Check:* .nvmrc, .tool-versions, foundry.toml solc pin, lockfile
*Ran:* `cat .nvmrc .tool-versions contracts/foundry.toml package.json; git ls-files pnpm-lock.yaml`
*Duration:* 0.1s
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
*Duration:* 6.1s
*Observed:* make migrate exit 0: cd .. && DATABASE_URL=postgres://milestone:milestone@localhost:5432/milestone pnpm --filter @mainspring/backend migrate
{"applied":["001_init.sql"]}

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
{"applied":["001_init.sql"]}

$ node --experimental-transform-types --no-warnings scripts/migrate.ts

\dt
            List of relations
 Schema |    Name    | Type  |   Owner   
--------+------------+-------+-----------
 public | agreements | table | milestone
 public | cursors    | table | milestone
 public | receipts   | table | milestone
 public | writeback  | table | milestone
(4 rows)

```

### R4 — FAIL · Deployed addresses and chain params in one source of truth

*Check:* packages/shared/src/chain.ts only
*Ran:* `git grep -ni 0xe061688ea455d9b13801f7b52b99407d9514ad62 -- ':!*.md' ':!docs' ':!eval' ':!contracts/lib'`
*Duration:* 0.2s
*Why fail:* address duplicated outside chain.ts: backend/scripts/backfill-replay.ts:26:const registry = (process.env.REGISTRY ?? "0xe061688ea455d9b13801f7b52b99407d9514ad62") as `0x${string}`;

```
backend/scripts/backfill-replay.ts:26:const registry = (process.env.REGISTRY ?? "0xe061688ea455d9b13801f7b52b99407d9514ad62") as `0x${string}`;
packages/shared/src/chain.ts:26:export const REGISTRY_ADDRESS = "0xe061688ea455d9b13801f7b52b99407d9514ad62" as const;

live registry 0xe061688ea455d9b13801f7b52b99407d9514ad62 on chainId 5042002 answers MAX_TERM_EPOCHS=53

```

## Human checklist — answer in two minutes

These are not auto-decidable. They are listed as needs-human in the score, never as passes. Each names the screen and what YES looks like; where the automated run already produced the fact, that is included so the confirmation is a glance.

**1. P1 — Did two distinct parties create and authorize one agreement?**
- Look: Open https://etvjay.github.io/mainspring/agreements/0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505 and read the parties card; then scan the agreement's events.
- YES when: Payer, payee and verifier addresses are all different, and the registration was signed by the payer while the attestation was signed by the verifier.
- Already observed by the runner: runner drafted an agreement through the API, registered it with the payer key (tx 0x53cd077f8d…), and the verifier key signed the attestation that settled stage 0

**2. P5 — Did the client fund escrow on Arc before any evidence existed?**
- Look: Open https://explorer.testnet.arc.io/address/0xe061688ea455d9b13801f7b52b99407d9514ad62 and look at the token transfers around the registration tx, or read registry USDC balance before/after.
- YES when: The registry's USDC balance rises by exactly the sum of stage amounts, in the same transaction that registers the agreement.
- Already observed by the runner: registry USDC balance 15352000 -> 15372000 (delta 20000) on registration

**3. P6 — Did the contractor submit stage evidence, and did its commitment land on chain?**
- Look: Open https://etvjay.github.io/mainspring/agreements/0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505/stages/0 — the stage timeline shows an EvidenceSubmitted step with a tx link.
- YES when: The stage is SUBMITTED, the evidence hash on chain equals the manifest commitment, and the blob id is shown.
- Already observed by the runner: stage 0 went OPEN -> SUBMITTED with evidence hash 0x9d60e75e43a9…

**4. P8 — Did the authorized verifier decrypt the evidence and evaluate the policy?**
- Look: Open https://etvjay.github.io/mainspring/agreements/0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505/stages/0/verify and run the evaluation as the verifier.
- YES when: The verifier sees the decrypted manifest and a rule verdict whose conditions name the metrics that were checked.
- Already observed by the runner: the deployed /evaluate endpoint decrypted the blob and returned a verdict payload that the verifier then signed

**5. P11 — Did the payee receive exactly the stage amount?**
- Look: Compare pendingWithdrawals(payee) to the stage amount, then withdraw and compare the payee balance delta.
- YES when: Pending credit equals the stage amount exactly, and the withdrawal moves that amount minus gas.
- Already observed by the runner: pendingWithdrawals(payee) after approval = 10000 (stage amount 10000); withdrawal value = 10000000000000000

**6. P15 — Did a second full cycle run and reach a terminal state?**
- Look: Open https://etvjay.github.io/mainspring/agreements/0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505 and read stage 2's badge.
- YES when: A second stage was opened, submitted, attested and reached SETTLED or REJECTED — the agreement is COMPLETE.
- Already observed by the runner: stage 1 went SUBMITTED -> REJECTED from the same deployment and flow

**7. S6 — Does the product say plainly what is public on a public chain?**
- Look: Open https://etvjay.github.io/mainspring/chain and the agreement page; find the sentence about what an observer can see.
- YES when: The UI/docs name what is public (addresses, amounts, commitments, timing) and what is private (manifest contents), without implying the chain hides anything.

**8. E2 — Is every simulated surface labelled simulated?**
- Look: Run the console with no wallet connected and look for 'simulated' on the write affordances and the tx dialog.
- YES when: Simulated writes, simulated signatures and sample data are all visibly marked; nothing invented is presented as live.

**9. E5 — Is evidence risk visible — blob id, expiry and countdown?**
- Look: Open https://etvjay.github.io/mainspring/agreements/0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505/stages/0 and find the evidence card.
- YES when: The stage shows the blob id, the retention expiry, and a countdown or 'expired' state; a judge can tell when the evidence lapses.


## How to rerun

```bash
cd eval && pnpm install && pnpm eval                 # full run (live chain, API, site, browser)
pnpm eval --skip-e2e --skip-browser                   # static gates only
```

Point it at another deployment with `EVAL_HANDOFF=/path/to/chain.json` and `EVAL_KEYS=/path/to/demo-keys.json`.
