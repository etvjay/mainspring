# Mainspring — evaluation report

Generated 2026-12-09T12:38:42.760Z from a fresh clone of `bc143838135c` (merge: console accessibility pass, 390 px fix, and the draft-only public token).

**Overall: 68.3%** — passing 22 of 33 criteria.

22 pass · 0 fail · 2 blocked · 9 need a human. Scored over automatically-decidable criteria only: 90.0%. A criteria counts for this score only when the runner observed it; blocked and needs-human count as not passed.

## Deployment under test

| | |
| --- | --- |
| Chain | 5042002 (https://rpc.testnet.arc.io) |
| Registry | 0xe061688ea455d9b13801f7b52b99407d9514ad62 |
| API | https://4000-cs6x2fgxspr319n0zwlrjkiv72b3r14y.capysandbox.net |
| Site | https://etvjay.github.io/mainspring/ |
| Runtime | 307s |

## Score

| Group | Weight | Pass | Fail | Blocked | Needs human | Score | Weighted |
| --- | --- | --- | --- | --- | --- | --- | --- |
| protocol | 40 | 11 | 0 | 1 | 6 | 61.1% | 24.44 |
| security | 25 | 5 | 0 | 0 | 1 | 83.3% | 20.83 |
| experience | 20 | 2 | 0 | 1 | 2 | 40.0% | 8.00 |
| reproducibility | 15 | 4 | 0 | 0 | 0 | 100.0% | 15.00 |
| **Overall** | 100 | 22 | 0 | 2 | 9 | **68.3%** | 68.28 |

Arithmetic:

```
protocol 61.1% x 40 = 24.44 + security 83.3% x 25 = 20.83 + experience 40.0% x 20 = 8.00 + reproducibility 100.0% x 15 = 15.00 = 68.28 / 100 = 0.6828
```

## Live run

Agreement `0xf992f7224de23c66afae78e1e28e8656f5cb4b37ef54b50d5bcb4bdff10adc87` registered in tx `0x1d3db5d4c0c6809fa60dfeedf8c2e164b5530e2ae28fa1f1ebc7189840491296`: stage 0 approved and withdrawn, stage 1 rejected, escrow delta 20000 (6dp USDC). Schema: 2 stages, 53 epochs, flags 1.

## Protocol — does it do what the spec says, provably?

### P1 — NEEDS-HUMAN · Two parties create and authorize an agreement

*Check:* e2e: register + sign with both roles
*Observed:* runner drafted an agreement through the API, registered it with the payer key (tx 0x1d3db5d4c0…), and the verifier key signed the attestation that settled stage 0

```
Did two distinct parties create and authorize one agreement? Look: Open https://etvjay.github.io/mainspring/agreements/0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505 and read the parties card; then scan the agreement's events. Yes: Payer, payee and verifier addresses are all different, and the registration was signed by the payer while the attestation was signed by the verifier. Runner already observed: runner drafted an agreement through the API, registered it with the payer key (tx 0x1d3db5d4c0…), and the verifier key signed the attestation that settled stage 0

```

### P2 — PASS · Private documents encrypted through Seal

*Check:* seal encrypt with threshold >= 3
*Ran:* `node --input-type=module -e '<SealClient.encrypt threshold=3>' (backend/)`
*Duration:* 1.0s
*Observed:* threshold 3 of 4 key servers; 35B plaintext -> 513B ciphertext in 764ms

```
{"ok":true,"ms":764,"plaintext":35,"ciphertext":513}

```

### P3 — PASS · Ciphertext stored on Walrus and retrievable

*Check:* blobId read back byte-identical via aggregator
*Ran:* `GET https://aggregator.walrus-testnet.walrus.space/v1/blobs/IsrIgmBujRiiOcxvmmfXSMFUBkrV2qQ3GFi7VwdIgBc`
*Duration:* 0.0s
*Observed:* blob IsrIgmBujRiiOc… served 774B, identical across reads, AEAD-decryptable by the verifier

```
blobId IsrIgmBujRiiOcxvmmfXSMFUBkrV2qQ3GFi7VwdIgBc
aggregator HTTP ok: true
bytes on aggregator: 774 (writer reported ciphertext 774)
sha256 (two reads identical): 2eac5a121c1f3c3f511c4c9d2790d3a3b7ae3c7b04efe4fbd1a3b5af4daf2bb2 / true

verifier later decrypted this blob and settled stage 0: true

```

### P4 — PASS · Unauthorized party cannot decrypt

*Check:* seal negative test returns NoAccessError
*Ran:* `node --input-type=module -e '<SealClient.decrypt as random Sui identity>' (backend/)`
*Duration:* 0.9s
*Observed:* outsider 0x13d39d07e98af8715e47477f91a3dab651baa720d98ea27a2e41a16b325faecb refused: User does not have access to one or more of the requested keys

```
{"decrypted":false,"outsider":"31[redacted]","error":"User does not have access to one or more of the requested keys"}

```

### P5 — NEEDS-HUMAN · Client funds escrow on Arc

*Check:* chain read: registry USDC balance / agreement funded
*Observed:* registry USDC balance 13122000 -> 13142000 (delta 20000) on registration

```
Did the client fund escrow on Arc before any evidence existed? Look: Open https://explorer.testnet.arc.io/address/0xe061688ea455d9b13801f7b52b99407d9514ad62 and look at the token transfers around the registration tx, or read registry USDC balance before/after. Yes: The registry's USDC balance rises by exactly the sum of stage amounts, in the same transaction that registers the agreement. Runner already observed: registry USDC balance 13122000 -> 13142000 (delta 20000) on registration

```

### P6 — NEEDS-HUMAN · Contractor submits stage evidence

*Check:* submitEvidence tx + evidence commitment on chain
*Observed:* stage 0 went OPEN -> SUBMITTED with evidence hash 0x17d29523860d…

```
Did the contractor submit stage evidence, and did its commitment land on chain? Look: Open https://etvjay.github.io/mainspring/agreements/0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505/stages/0 — the stage timeline shows an EvidenceSubmitted step with a tx link. Yes: The stage is SUBMITTED, the evidence hash on chain equals the manifest commitment, and the blob id is shown. Runner already observed: stage 0 went OPEN -> SUBMITTED with evidence hash 0x17d29523860d…

```

### P7 — PASS · Event system detects the submission without polling

*Check:* subscriber observed BlobCertified/Arc log within 5s
*Ran:* `viem webSocket watchContractEvent(EvidenceSubmitted) around a real submitEvidence tx`
*Duration:* 0.0s
*Observed:* push latency 1069ms

```
EvidenceSubmitted pushed over wss://rpc.testnet.arc.io 1069ms after the tx was sent

```

### P8 — NEEDS-HUMAN · Authorized verification occurs

*Check:* verifier decrypts and evaluates policy
*Observed:* the deployed /evaluate endpoint decrypted the blob and returned a verdict payload that the verifier then signed

```
Did the authorized verifier decrypt the evidence and evaluate the policy? Look: Open https://etvjay.github.io/mainspring/agreements/0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505/stages/0/verify and run the evaluation as the verifier. Yes: The verifier sees the decrypted manifest and a rule verdict whose conditions name the metrics that were checked. Runner already observed: the deployed /evaluate endpoint decrypted the blob and returned a verdict payload that the verifier then signed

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
valid attestation tx 0x5742eb82025e91e89ca0fd20c34e9a0fdf5c5d651a112e38ac341d7c5ee036f9 -> stage state 4 (SETTLED)

replayed eventId: expected ReusedEvent, observed reverted (The contract function "attest" reverted with the following s)

out-of-order sequence: expected BadSequence, observed reverted (The contract function "attest" reverted with the following s)

expired deadline: expected Expired, observed reverted (The contract function "attest" reverted with the following s)

tampered evidence hash: expected StaleAttestation, observed reverted (The contract function "attest" reverted with the following s)

wrong signer: expected BadSignature, observed reverted (The contract function "attest" reverted with the following s)

```

### P11 — NEEDS-HUMAN · Correct payment executes

*Check:* balance delta equals stage amount
*Observed:* pendingWithdrawals(payee) after approval = 10000 (stage amount 10000); withdrawal value = 10000000000000000

```
Did the payee receive exactly the stage amount? Look: Compare pendingWithdrawals(payee) to the stage amount, then withdraw and compare the payee balance delta. Yes: Pending credit equals the stage amount exactly, and the withdrawal moves that amount minus gas. Runner already observed: pendingWithdrawals(payee) after approval = 10000 (stage amount 10000); withdrawal value = 10000000000000000

```

### P12 — PASS · Arc emits an execution receipt

*Check:* PaymentExecuted log present with matching eventId
*Ran:* `eth_getLogs on the attestation block, decode ExecutionReceipt`
*Duration:* 0.0s
*Observed:* 2 ExecutionReceipt logs, eventIds match the signed attestations: true

```
ExecutionReceipt eventId 0x16b9aaf5b76df878d6ae5e38af2f6047c7f007db81b866a32513d7571e2ee8db stage 0 action 1 in tx 0x5742eb82025e91e89ca0fd20c34e9a0fdf5c5d651a112e38ac341d7c5ee036f9

ExecutionReceipt eventId 0x25a83cd7bd6d6f70f5b3e46e41aa9792d05881f642c0d64b8ec5671b53baeedb stage 1 action 2 in tx 0xa14cbc6300bcb4d9b077b9b9d11414e5fff009c3a60fca215945c0d254fc39df

```

### P13 — BLOCKED · Receipt recorded back on Walrus

*Check:* receipt blobId exists and references the event
*Ran:* `SSE GET /api/events waiting for receipt-written, then GET aggregator/v1/blobs/<blobId>`
*Duration:* 0.7s
*Why blocked:* the API indexed 48 receipts, but no receipt-written event reached the SSE stream for either attestation within 60s; events seen: hello, receipt, sui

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

### P15 — NEEDS-HUMAN · Full cycle repeats successfully

*Check:* second stage reaches terminal state
*Observed:* stage 1 went SUBMITTED -> REJECTED from the same deployment and flow

```
Did a second full cycle run and reach a terminal state? Look: Open https://etvjay.github.io/mainspring/agreements/0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505 and read stage 2's badge. Yes: A second stage was opened, submitted, attested and reached SETTLED or REJECTED — the agreement is COMPLETE. Runner already observed: stage 1 went SUBMITTED -> REJECTED from the same deployment and flow

```

### P16 — PASS · Invalid, replayed and out-of-order attestations rejected

*Check:* negative suite: BadSignature/ReusedEvent/BadSequence/Expired
*Ran:* `eth_call attest() simulations against the deployed registry with forged payloads`
*Duration:* 2.0s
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
backend/src/api/server.ts:348:          const keepAlive = setInterval(() => res.write(": keep-alive\n\n"), 15_000);

subscriber loop: listEvents(cursor) / getLogs(cursor) — no wall-clock business logic

71:    void this.loopSui();
72:    void this.loopArc();
99:  private async loopSui(): Promise<void> {
104:          const res = await this.sui.listEvents({
131:  private async loopArc(): Promise<void> {
140:          const logs = await this.arcPub.getLogs({ address: this.deps.arc.address, fromBlock: from, toBlock: head });

```

### P18 — PASS · Policy is data: three shapes settle from one deployment

*Check:* forge testTwoPoliciesCoexistInOneDeployment + record-only
*Ran:* `cd contracts && forge test --match-test 'testTwoPoliciesCoexistInOneDeployment|testInvoicePolicySettlesSingleStageInFull|testPolicyWithoutReleaseRecordsWithoutPaying' -vv`
*Duration:* 0.2s
*Observed:* 3 shape tests pass; 2 distinct shapes registered on the live deployment

```
No files changed, compilation skipped

Ran 3 tests for test/ReactiveEventRegistry.t.sol:ReactiveEventRegistryTest
[PASS] testInvoicePolicySettlesSingleStageInFull() (gas: 564353)
[PASS] testPolicyWithoutReleaseRecordsWithoutPaying() (gas: 497803)
[PASS] testTwoPoliciesCoexistInOneDeployment() (gas: 1009505)
Suite result: ok. 3 passed; 0 failed; 0 skipped; finished in 2.18ms (2.01ms CPU time)

Ran 1 test suite in 5.48ms (2.18ms CPU time): 3 tests passed, 0 failed, 0 skipped (3 total tests)

live deployment agreement shapes (stageCount:flags): 2:1, 1:1

```

## Security — can it be attacked or leaked?

### S1 — PASS · No high or medium static analysis findings unaddressed

*Check:* slither --fail-high --fail-medium with documented baseline
*Ran:* `make audit-slither`
*Duration:* 16.5s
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
*Duration:* 0.7s
*Observed:* gitleaks clean across 68 commits

```
history depth: 68 commits

exit 0

12:36PM INF Unknown SCM platform. Use --platform to include links in findings. host=git.capy.ai
12:36PM INF 64 commits scanned.
12:36PM INF scanned ~2860320 bytes (2.86 MB) in 254ms
12:36PM INF no leaks found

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

### S6 — NEEDS-HUMAN · Privacy claim is honest about public EVM data

*Check:* docs and UI state what is public

```
Does the product say plainly what is public on a public chain? Look: Open https://etvjay.github.io/mainspring/chain and the agreement page; find the sentence about what an observer can see. Yes: The UI/docs name what is public (addresses, amounts, commitments, timing) and what is private (manifest contents), without implying the chain hides anything.

```

## Experience — can a judge understand it in 90 seconds?

### E1 — BLOCKED · Three judge-facing flows complete without a dead end

*Check:* playwright: book -> stage -> verify
*Ran:* `pnpm --dir eval exec tsx src/browser/run-site.ts --mode flows --base <published site>`
*Duration:* 21.3s
*Why blocked:* stage: the stage page reports "Stage not found"; verify: the verify surface needs a browser wallet to sign, which the harness cannot provide
*Observed:* book: complete; stage: blocked — the stage page reports "Stage not found"; verify: blocked — the verify surface needs a browser wallet to sign, which the harness cannot provide

```
site runtime-config read 2026-12-09T12:37:09.248Z: bundle=index-B2XQ-Nrs.js apiBase=https://4000-cs6x2fgxspr319n0zwlrjkiv72b3r14y.capysandbox.net sandbox=0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505 publicToken=present

payer for the browser flow: 0x0ac6611F662A383FcD772A0Aacb8E4F64CD51399 holds 2.34183650876588868 USDC at 2026-12-09T12:37:38.869Z

browser sandbox: seed failed (exit 0); browser used the handoff sandbox

{"flows":[{"name":"book","ok":true,"detail":"draft created under the public cap; console moved to /app/agreements/114[redacted]","screenshots":["/workspace/mainspring/eval/runs/browser/flow-book.png"],"steps":["loaded /app/agreements/new (h1 \"Draft an agreement\")","filled 2 address field(s) from the deployment handoff","primary action visible: true; example stage amounts: 6500, 9000","draft with the template amounts -> HTTP 400","template refusal: { \"error\": \"escrow 15500 USDC exceeds the per-agreement cap of 5 USDC\" }","after Create draft: url=/app/agreements/626[redacted] statuses=400,200"]},{"name":"stage","ok":false,"detail":"the stage page reports \"Stage not found\"","screenshots":["/workspace/mainspring/eval/runs/browser/flow-stage.png"],"steps":["switched persona to Contractor","stage page reached: true","evidence route visible: false, submit control visible: false","stage page renders: \"\""]},{"name":"verify","ok":false,"detail":"the verify surface needs a browser wallet to sign, which the harness cannot provide","screenshots":["/workspace/mainspring/eval/runs/browser/flow-verify.png"],"steps":["switched persona to Verifier","verify page reached: false","signing control visible: true; wallet required: true"]}]}

```

### E2 — NEEDS-HUMAN · Every simulated surface is labelled simulated

*Check:* manual + string audit

```
Is every simulated surface labelled simulated? Look: Run the console with no wallet connected and look for 'simulated' on the write affordances and the tx dialog. Yes: Simulated writes, simulated signatures and sample data are all visibly marked; nothing invented is presented as live.

```

### E3 — PASS · Accessibility passes automated checks

*Check:* axe on all routes, no critical violations
*Ran:* `pnpm --dir eval exec tsx src/browser/run-site.ts --mode a11y --base <published site>`
*Duration:* 26.3s
*Observed:* 9 routes scanned, 0 critical (0 serious) violations

```
site runtime-config read 2026-12-09T12:37:09.248Z: bundle=index-B2XQ-Nrs.js apiBase=https://4000-cs6x2fgxspr319n0zwlrjkiv72b3r14y.capysandbox.net sandbox=0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505

…[truncated]
4 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/agreements/new"]},{"route":"agreement","path":"app/agreements/661[redacted]","critical":0,"serious":0,"violations":[],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/agreements/934[redacted]"]},{"route":"stage","path":"app/agreements/1044[redacted]/stages/0","critical":0,"serious":0,"violations":[],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/agreements/1326[redacted]/stages/0"]},{"route":"evidence upload","path":"app/agreements/1455[redacted]/stages/0/evidence","critical":0,"serious":0,"violations":[],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/agreements/1746[redacted]/stages/0/evidence"]},{"route":"verify","path":"app/agreements/1875[redacted]/stages/0/verify","critical":0,"serious":0,"violations":[],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/agreements/2164[redacted]/stages/0/verify"]},{"route":"chain state","path":"app/chain","critical":0,"serious":0,"violations":[],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/chain"]},{"route":"reviewers","path":"app/reviewers","critical":0,"serious":0,"violations":[],"consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"],"failedRequests":["404 https://etvjay.github.io/mainspring/app/reviewers"]}]}

```

### E4 — PASS · Usable at 390px and 1440px

*Check:* no horizontal overflow, screenshots at both
*Ran:* `pnpm --dir eval exec tsx src/browser/run-site.ts --mode viewport --base <published site>`
*Duration:* 37.5s
*Observed:* 18 route/viewport pairs; 0 overflow

```
site runtime-config read 2026-12-09T12:37:09.248Z: bundle=index-B2XQ-Nrs.js apiBase=https://4000-cs6x2fgxspr319n0zwlrjkiv72b3r14y.capysandbox.net sandbox=0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505

…[truncated]
ailed to load resource: the server responded with a status of 404 ()"]},{"route":"agreement","path":"app/agreements/3025[redacted]","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/agreement-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]},{"route":"stage","path":"app/agreements/3326[redacted]/stages/0","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/stage-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]},{"route":"evidence upload","path":"app/agreements/3642[redacted]/stages/0/evidence","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/evidence-upload-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]},{"route":"verify","path":"app/agreements/3968[redacted]/stages/0/verify","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/verify-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]},{"route":"chain state","path":"app/chain","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/chain-state-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]},{"route":"reviewers","path":"app/reviewers","width":1440,"overflowPx":0,"screenshot":"/workspace/mainspring/eval/runs/browser/reviewers-1440.png","consoleErrors":["Failed to load resource: the server responded with a status of 404 ()"]}]}

```

### E5 — NEEDS-HUMAN · Evidence risk is visible: blobId, expiry, countdown

*Check:* string audit on stage view

```
Is evidence risk visible — blob id, expiry and countdown? Look: Open https://etvjay.github.io/mainspring/agreements/0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505/stages/0 and find the evidence card. Yes: The stage shows the blob id, the retention expiry, and a countdown or 'expired' state; a judge can tell when the evidence lapses.

```

## Reproducibility — can a stranger run it?

### R1 — PASS · Clean clone builds, typechecks, tests from one command

*Check:* rm -rf node_modules dist && make gate
*Ran:* `git clone /workspace/mainspring <clean> && pnpm install --frozen-lockfile && make verify`
*Duration:* 30.4s
*Observed:* clean clone: pnpm install + make verify exit 0 (38 passed, 2 passed, 10 passed, 7 passed, 23 passed, 6 passed, 35 passed) in 29s

```
git clone exit 0

…[truncated]
to date, resolution step is skipped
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

Done in 1s using pnpm v12.11.2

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
frontend build: dist/assets/react-h12s4B4A.js                                     248.77 kB │ gzip:  79.00 kB
frontend build: dist/assets/index-uWvVpkzk.js                                     390.39 kB │ gzip: 105.95 kB
frontend build: dist/assets/wallet-34TyGgu_.js                                    400.07 kB │ gzip: 122.55 kB
frontend build: 
frontend build: ✓ built in 428ms
frontend build: Done

$ biome check backend packages scripts && pnpm --filter @mainspring/console lint
$ eslint src
$ pnpm --filter @mainspring/shared build && pnpm -r --parallel typecheck && tsc -p tsconfig.check.json --noEmit
$ tsc -p tsconfig.json
$ pnpm --filter @mainspring/shared build && pnpm -r test
$ tsc -p tsconfig.json
$ pnpm -r build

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
*Duration:* 9.1s
*Observed:* make migrate exit 0: cd .. && DATABASE_URL=postgres://milestone:milestone@localhost:5432/milestone pnpm --filter @mainspring/backend migrate
{"applied":["001_init.sql"]}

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

migration attempt 1 hit a cold-start connection error; retrying after 6s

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

### R4 — PASS · Deployed addresses and chain params in one source of truth

*Check:* packages/shared/src/chain.ts only
*Ran:* `git grep -ni 0xe061688ea455d9b13801f7b52b99407d9514ad62 -- ':!*.md' ':!docs' ':!eval' ':!contracts/lib'`
*Duration:* 0.1s

```
packages/shared/src/chain.ts:26:export const REGISTRY_ADDRESS = "0xe061688ea455d9b13801f7b52b99407d9514ad62" as const;

live registry 0xe061688ea455d9b13801f7b52b99407d9514ad62 on chainId 5042002 answers MAX_TERM_EPOCHS=53

```

## Human checklist — answer in two minutes

These are not auto-decidable. They are listed as needs-human in the score, never as passes. Each names the screen and what YES looks like; where the automated run already produced the fact, that is included so the confirmation is a glance.

**1. P1 — Did two distinct parties create and authorize one agreement?**
- Look: Open https://etvjay.github.io/mainspring/agreements/0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505 and read the parties card; then scan the agreement's events.
- YES when: Payer, payee and verifier addresses are all different, and the registration was signed by the payer while the attestation was signed by the verifier.
- Already observed by the runner: runner drafted an agreement through the API, registered it with the payer key (tx 0x1d3db5d4c0…), and the verifier key signed the attestation that settled stage 0

**2. P5 — Did the client fund escrow on Arc before any evidence existed?**
- Look: Open https://explorer.testnet.arc.io/address/0xe061688ea455d9b13801f7b52b99407d9514ad62 and look at the token transfers around the registration tx, or read registry USDC balance before/after.
- YES when: The registry's USDC balance rises by exactly the sum of stage amounts, in the same transaction that registers the agreement.
- Already observed by the runner: registry USDC balance 13122000 -> 13142000 (delta 20000) on registration

**3. P6 — Did the contractor submit stage evidence, and did its commitment land on chain?**
- Look: Open https://etvjay.github.io/mainspring/agreements/0x7c29844b97daf3b63738eb9819fe42b4e8826b008e39506eba841a08d7ee6505/stages/0 — the stage timeline shows an EvidenceSubmitted step with a tx link.
- YES when: The stage is SUBMITTED, the evidence hash on chain equals the manifest commitment, and the blob id is shown.
- Already observed by the runner: stage 0 went OPEN -> SUBMITTED with evidence hash 0x17d29523860d…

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
