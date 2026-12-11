# Automated verifier

The subscriber closes the read side of the loop; this closes the write side. A GitHub Action runs the
repository's own tests, commits the evidence those tests produced, evaluates the agreement's policy
against it, and submits the attestation with the verifier's key. No operator signs anything.

```
tests → manifest (files, hashes, metrics) → Seal → Walrus → submitEvidence (contractor key)
      → decrypt + rule (Seal identity) → sign EventAttestation (verifier key) → attest → SETTLED/REJECTED
```

Everything below was executed on Arc testnet and Walrus testnet; the transaction chain is at the end.

## The two keys, and what each may do

| Role | Address | Holds | May do |
| --- | --- | --- | --- |
| Verifier | `0xD1A521f4FD67d3Fc5b1D10a8bcf405E19C9e15bD` | `MAINSPRING_VERIFIER_KEY` (Arc) | Sign `EventAttestation` for an agreement it is named on. Nothing else — it cannot commit evidence, open a stage, or move funds. |
| Contractor | `0x0163A6CaBf8a1Cff60c1bEfBD2b23A193399b6D5` | `MAINSPRING_CONTRACTOR_KEY` (Arc) | Open the stage, commit the evidence commitment, withdraw a settled stage. |

The payer of the CI attesting agreement is `0x0ac6611F662A383FcD772A0Aacb8E4F64CD51399` (not a
workflow secret: it funded the escrow once, at registration). The registrar of the workflow is the
contractor, because committing evidence is the contractor's act, not the verifier's.

These are the addresses in the live descriptor. Earlier rounds of this document named
`0xf8B339…`/`0x20346CA…`, which belong to the superseded `0xe061…` deployment and were never the keys
the repository secrets hold.

Three identities share the job because the protocol splits them: the Seal reader decrypts (a Sui
identity), the contractor commits, the verifier attests. A single key holding all three would make the
"no operator" claim meaningless.

## Secrets

Set as repository secrets; the workflow fails closed before any test runs if one is missing, and no
step prints a key.

| Secret | What it is |
| --- | --- |
| `MAINSPRING_VERIFIER_KEY` | 0x-prefixed 32-byte EVM key for the verifier address above. |
| `MAINSPRING_CONTRACTOR_KEY` | 0x-prefixed 32-byte EVM key for the contractor address above. |
| `MAINSPRING_SUI_WRITER_KEY` | Bech32 `suiprivkey1…` Sui key that seals/reads the evidence and (optionally) pays Walrus. |

Optional repository variables: `ARC_RPC` (default `https://rpc.testnet.arc.io`),
`MAINSPRING_WALRUS_UPLOAD` (`publisher` default, or `sdk`), `WALRUS_PUBLISHER`.

The Sui writer is already the creator of both Seal policy objects, and the Move policy adds its creator
to the member set, so it can read back what it sealed. It is the service's reader identity, not a party
key: it never signs an Arc transaction.

## Funding

- **Verifier**: a little testnet USDC for gas only. The proof runs cost ~0.01 USDC per attestation.
  Fund it from any funded Arc testnet wallet; 0.05 USDC is plenty for dozens of runs.
- **Contractor**: gas for `submitEvidence` (~0.01 USDC) plus the withdrawal it will receive.
- **Payer**: the escrow itself, 0.05–0.10 USDC for the proof agreement.
- **Sui writer**: SUI for gas to create a Seal policy object. If `MAINSPRING_WALRUS_UPLOAD=sdk`, it also
  needs WAL for storage; with `publisher` (the default) it needs no WAL, but the publisher owns the Blob
  object, so retention cannot be extended or deleted by us. That trade-off is deliberate for CI and is
  the wrong choice for an agreement whose evidence must outlive the agreement.

## What the workflow refuses to do

Each refusal exits with code 3 and prints a JSON object `{"refused": "<code>", "message": "…"}`. Nothing
is signed, submitted or uploaded when a refusal fires before the commit step.

| Code | Refusal |
| --- | --- |
| `missing_secrets` | A required key is absent. Nothing is attempted. |
| `bad_secret` | A key is present but not the expected shape. |
| `signer_not_verifier` | `MAINSPRING_VERIFIER_KEY` is not the agreement's verifier. |
| `registrar_not_contractor` | `MAINSPRING_CONTRACTOR_KEY` is not the agreement's contractor. |
| `policy_document_mismatch` | The pinned `policy.hash` does not commit to the rule in the config. |
| `policy_hash_mismatch` | The chain carries a different policy hash. |
| `policy_version_mismatch` | The chain carries a different policy version. |
| `agreement_inactive` | The registry has no active agreement under that id. |
| `stage_not_open` | The stage is LOCKED (or does not exist): the contractor opens stages, not the verifier. |
| `evidence_unavailable` | The stage is SUBMITTED but this run has no blob id to read (`--resume-blob`). |
| `evidence_hash_mismatch` | The decrypted manifest does not hash to the chain commitment, or the payload would sign another hash. |
| `retention_too_short` | The blob would lapse before `agreementEnd + DISPUTE_TAIL`. |
| `sequence_moved` | `actionSequence` changed between evaluation and signing; re-run re-reads it. |
| `deadline_passed` | The payload's deadline is not in the future. |
| `signature_recovered_elsewhere` | The signature this run produced does not recover to the verifier. |

## Idempotency

Read `actionSequence` and the stage state before doing anything; act only from `OPEN`/`SUBMITTED`.

- A second run on a `SETTLED` or `REJECTED` stage exits `outcome: "noop"` with zero transactions and exit
  code 0. Proven on chain (see run 2 below).
- The registry enforces the rest: `eventUsed[eventId]`, `actionSeq == actionSequence + 1`, and the stage
  must still be `SUBMITTED`. A concurrent or double run reverts rather than double-attesting.
- The manifest is built from the commit, not from the clock: `submittedAt` is the commit timestamp and the
  file list is sorted, so the same commit hashes identically and a re-run cannot claim different evidence.

## Dry run

`workflow_dispatch` takes `dry_run: true`, which passes `--dry-run`:

- builds the manifest from the test reports, evaluates the rule, and prints the payload and its digest;
- with evidence already committed it decrypts the real ciphertext and checks the real commitment;
- uploads nothing, signs nothing, submits nothing (`txs: []`, no `signature` field).

## The honest limitation

**One CI-held key is a single point of trust.** The verifier key lives in a repository secret; whoever can
read that secret can attest anything the registry will accept. The policy hash guard binds the *rule*, not
the *operator*: it proves the decision used the declared policy, not that a human or a quorum agreed with
the outcome. CI is a machine that a compromised token can drive.

The next step, not built here, is 2-of-3 verifier authority: the CI signer, a named reviewer, and the
owner, with the registry accepting an attestation only when two of the three have signed the same
`EventAttestation`. That needs a contract change the current registry does not have (it accepts exactly
one signature from `agreement.verifier`), so it is a v2 design and a redeploy — not something this
workflow can bolt on. Until then, treat the verifier address as a trusted oracle and say so.

A second limitation: with `MAINSPRING_WALRUS_UPLOAD=publisher`, the publisher owns the Blob object, so
retention is not ours to extend. With `sdk`, the writer key owns it but CI must hold WAL.

**A third: settlement credits, it does not transfer.** `attest` with `ACTION_APPROVE` sets the stage
`SETTLED` and, when `FLAG_RELEASE_ON_APPROVAL` is set, adds the stage amount to
`pendingWithdrawals[payee]`. It moves no tokens. The payee calls `withdraw()` separately, and only that
call executes `usdc.transfer`. This is deliberate — a pull-payment pattern, so a reverting or
gas-hungry payee cannot block the attestation that everyone else is waiting on — but it means "the
stage settled on its own" and "the payee got paid on its own" are different sentences. This workflow
makes the first true and leaves the second to the payee. Automating it would mean a keeper holding the
payee's key, which is a different trust decision, not a missing feature.

## Running it

```bash
# Local, identical to CI apart from the runner:
export MAINSPRING_VERIFIER_KEY=… MAINSPRING_CONTRACTOR_KEY=… MAINSPRING_SUI_WRITER_KEY=…
node --experimental-transform-types scripts/auto-verify/cli.ts \
  --config scripts/auto-verify/agreements/arc-testnet.json \
  --forge-report "$TMP/forge.json" \
  --vitest-report "$TMP/vitest-backend.json" \
  --vitest-report "$TMP/vitest-shared.json" \
  --vitest-report "$TMP/vitest-console.json" \
  --dry-run          # drop for the real run
```

`--forge-report` / `--vitest-report` are repeated flags; the manifest sums them into
`metrics.testsPassing`, which is the metric the policy rule reads. If the tests fail, the test step fails
the job before the verifier runs, so a red build can never carry a green attestation.

## Rejections are attested, not swallowed

The action is `rule.approved ? APPROVE : REJECT`; a failing rule produces a `REJECTED` attestation on
chain, not silence. The workflow exits 0 with `action: 2`, because recording the verdict *is* the job;
the test step is what goes red when the code is wrong.

## The historical proof (superseded registry)

This section records the runs that established the pipeline locally against the **superseded**
registry `0xe061688ea455d9b13801f7b52b99407d9514ad62`. Kept because the accept and reject paths were
both proved here, and the transaction trail is the evidence. The live registry is
`0xda9B33c3122f706EEc69c804ad920736C4499CBf` and the current proof is the unattended run above.

**Agreement A** `0xd7833822befe585dd4f0920e8f067b73c8bd8275500ea78efbcbb06e8beecc3e` — two stages of
0.05 USDC, rule `metrics.testsPassing >= 1`, `termEpochs` 41. Seal policy object
`0x1b431133a8a296f6e59de3f951ba976b7ce7d5a5b75cfcba75192fb0d64dffd5`.

| Step | Transaction |
| --- | --- |
| approve | `0x6d983654aeca7a50822c44b07de4d0476f9225520bb6f9de14b6289d4b3eee82` |
| register | `0x15b101f2f2a34e9af247836bc2d24b24d4081621c22b3e37560b78706d2bfcd4` |
| open stage 0 | `0x79a79d6f4220be88e48e4e7f0c5fccc91c8fa8aaa1bb5628c00e9eebed904cfc` |
| submit evidence 0 (automated) | `0x5f823da67dfc1aa90a0688a4858dc948ed33a6cd5dedeb534796fb82f3dadc33` |
| attest 0 → SETTLED (automated) | `0xf93d15190e6d1d31ba46b116de3f121a0cab990311caacc5edd8ee3c586d68e1` |
| withdraw | `0x144eceea7e422e9a2eb1bcd83755f6695ff9f91914c11f3879553ad46be57d13` |
| open stage 1 | `0x768b7e2f401ad0cdabc07609cd84dc162310a4aa663652c6a17f788568d4ca59` |
| submit evidence 1 (automated) | `0x7064ec42592af8b84fc3e8ec7a963d00ad53bbba2199adfb1b9fe7d26f05908f` |
| attest 1 → SETTLED (automated) | `0x90baeb4a5826227006468621f51f31c14d776298d9d12ab6c9a7f21a59f00762` |
| withdraw | `0x084a8b3984d2e3f8f3d413cab8d8b6c51e493e817349a8e9e440f3a3fe8eaf29` |

Evidence blobs: `Kag0kOnV6jIEX_nVSnWDclOOX-URglfuMHpblyoQXLc` (stage 0),
`UiwZ9hlHpEOEyfyJBHExiYzL04oHpIPE80GpK8iL77c` (stage 1). Commitments
`0x41eda082…c09d9` and `0xcf16e53d…a6eab`.

**Agreement B** `0x639f93f078d9445558727868abe1262c4a4e83da68fbd80ff12b0a6b41c8fea1` — one stage of
0.05 USDC, rule `metrics.filesHashed >= 100000` (the real evidence hashes 61 files, so the rule fails
honestly). Seal policy object `0xb2cb83f974cf9aaec04556393346f7ed3f4d798200033e1ceb3b301b8bde7969`.

| Step | Transaction |
| --- | --- |
| approve | `0xc7ecdc66ea6de84184683c251b6266b3fae64fef8e1cb3de7c873fa10f7428f1` |
| register | `0x898b80843e6ad2a3f4223acd0efe55827cb93109c7ee5771d07cbe350b12eb58` |
| open stage 0 | `0xdf6bf0917539f434a64aee7b9cffe8d15c9d3dab30e66efdeadd87b446dfce5c` |
| submit evidence (automated) | `0xcaa569edc0b067d34c4f6218d0a62dbae30edf6ea89a8bcc6e5f7e7d1f3c1cb9` |
| attest REJECT → REJECTED (automated) | `0x47d55aee0fd03ecdcc45a687422f3966d1f01966f9637a2205e910194592e22b` |

**The second run** of Agreement A, unchanged commit, printed `outcome: "noop"`, `reason: "stage 0 is
already SETTLED"`, `txs: []`, exit 0. The second run of Agreement B did the same with `REJECTED`.

Spend: 0.15 USDC of escrow (0.10 withdrawn back to the contractor, 0.05 still escrowed in the rejected
agreement) plus ~0.08 USDC of gas across both agreements. Well inside the 1.0 USDC cap.

## The unattended run, on a real runner

The section that used to sit here said the workflow had never run on GitHub Actions. It has now run
four times, and two of those were green.

**The first real attestation with no operator.** PR #7 repointed the descriptor at a freshly
provisioned agreement on the live registry, so the verifier named in the config is the address the
repository secret holds. Merging it pushed to `main`, which fired `verify` with `dry_run` false.

| | |
| --- | --- |
| run | `48877059641` on `c0ebfd3` |
| agreement | `0xa760a78b39f70901b6a7de52293214c8ed23b17927078a376543246bbad1eef5` |
| evidence → Walrus | blob `AkaBMDltHznLvPyRAd0cSWNYhWtenWkcXFjcFnR4BOs`, 12,122 B, expiry 1800566095 |
| submitEvidence | `0xf339bbbf150f296c30ad7b08320cfdea56dd92934c720453d16b278e62a04648` |
| evaluate | `approved: true`, `testsPassing: 324` |
| attest | `0x848c83bd00464d311821df3ad79c93732b41677c5c2dacefbc2ecb30b884f5a2`, action 1, sequence 2 |
| result | outcome `attested`, stage 0 `SETTLED`, `pendingWithdrawals[contractor]` = 0.01 USDC |

No human invoked a key for that run. The subscriber then indexed the `ExecutionReceipt` at
`21:15:16Z` — after the `21:15:14Z` attestation — and wrote receipt blob
`pA9QI38TcA1T0dscsV60CqrpshVuVNbBvr2FFz1MCVI` (endEpoch 613), so the read side of the loop closed
on its own too.

**What is still not automated.** The trigger is `push: [main]`, not a schedule: there is no `cron`
anywhere in this repository, so a commit starts a run rather than a clock. And settlement *credits*
the contractor; the transfer needs a separate `withdraw()` call (see "The honest limitation" below).
