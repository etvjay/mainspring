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
| Verifier | `0xf8B339cD19c96a14371Ae6469Ff4dEF49B6E970D` | `MAINSPRING_VERIFIER_KEY` (Arc) | Sign `EventAttestation` for this agreement. Nothing else — it cannot commit evidence, open a stage, or move funds. |
| Contractor | `0x20346CA16072E8CDC2b22054bbf9813e9d597f02` | `MAINSPRING_CONTRACTOR_KEY` (Arc) | Open the stage, commit the evidence commitment, withdraw a settled stage. |

The payer of the proof agreement is `0x4671d7f3925f28b723C45c5d2a454aaa226Da7D8` (not a workflow
secret: it funded the escrow once, at registration). The registrar of the workflow is the contractor,
because committing evidence is the contractor's act, not the verifier's.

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

## The testnet proof

Registry `0xe061688ea455d9b13801f7b52b99407d9514ad62` (chain 5042002). Two agreements, same keys.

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

## What still needs a real runner

The workflow file itself was not executed on GitHub Actions from this machine: the YAML parses, the CLI it
calls runs end to end against testnet, and the test commands are the ones the repo already uses, but the
runner-specific parts are unverified — secret injection, `$RUNNER_TEMP` paths, the `inputs.*` expressions,
the artifact upload, and the step summary. The first real `workflow_dispatch` is the test of those.
