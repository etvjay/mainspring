# Seal access policy (Sui Move)

The on-chain half of evidence confidentiality. Every ciphertext is sealed under this package plus a
per-agreement `EvidencePolicy` object; Seal key servers run `seal_approve` and release key shares only
if it aborts nothing. This directory is the auditable source for that check.

## Deployed package

| | |
| --- | --- |
| Package id | `0x9b5adb9c0d9ec20944014ebdf07eb7915a1471122c7a2c5b41574c2ce54e2af0` |
| Network | Sui **testnet** |
| Module | `policy` (the package's only module) |
| Version | `1` — never upgraded and never upgradable: Seal's encrypt path rejects non-v1 packages |
| Published | 2026-12-09T05:48:46Z in tx `34Ma8vLwQW4tfyGmdBc6kyuYDeb4X2pyGr3TbCgd7dW3` |
| Module bytecode | 777 bytes, sha256 `2c63a1548b1d7a0853344d0366aa36d2d6e38e8f54bc339dcc92d4b66d5e69db` |

The default in `backend/src/config.ts` (`SEAL_PACKAGE_ID`) points at this id.

## Provenance

This source is **the deployed original, not a re-implementation** — and that is a checked claim, not
a recollection.

- It was not in the repository's history (`git log --all` over the repo and every handoff bundle on
  the crew drive has no `.move` file, ever), and no `Move.toml` existed anywhere on the build machine.
  The service only referenced the package id.
- The module text was recovered from the 2026-12-09 spike report
  (`walrus-seal-arc-spike.md` §1.1), which quotes the published v2 source verbatim.
- The text was then **verified against the chain**: `sui move build` (Sui CLI `1.86.0`) with the
  published address pinned in `Move.toml` produces a module whose bytes are identical to the
  `policy` module stored at the package id above — same 777-byte length, same sha256
  (`2c63a1…69db`). `scripts/check-seal-policy.mjs` re-runs that comparison against Sui testnet.

Because the bytecode is equal, this source compiles to the artifact that is actually gating
decryption. What it does **not** prove: that the recovered text is character-for-character the
author's file (comments and formatting may differ), nor that any other compiler version reproduces
the same bytes — only `1.86.0` was tested.

```bash
cd packages/seal-policy
sui move build && sui move test    # or: make policy, from the repo root
```

`Move.toml` pins the Sui framework to `testnet-v1.86.0` and the package address to the published id
rather than `0x0`, so a build is byte-comparable with the chain. Building for a fresh publish means
setting the address back to `0x0` and letting the publisher substitute it.

## What the guard enforces

```move
public struct EvidencePolicy has key {
    id: UID,
    commitment: vector<u8>,   // the agreement commitment: the Seal identity, 32 bytes
    creator: address,         // the only address that may add or remove members
    members: vector<address>, // who may decrypt
}
```

| Function | Visibility | Caller | Effect |
| --- | --- | --- | --- |
| `new_policy(commitment, members, ctx)` | `public` | backend writer key | Asserts the commitment is 32 bytes, appends the caller to `members`, shares the object |
| `add_member(policy, who, ctx)` | `entry` | creator only | Idempotent add |
| `remove_member(policy, who, ctx)` | `entry` | creator only | Removes if present |
| `seal_approve(id, policy, ctx)` | `entry` | any (Seal runs it) | Asserts `id == policy.commitment` **and** `sender ∈ members` |

Abort codes: `1 ENoAccess` (caller not a member), `2 EWrongIdentity` (identity ≠ commitment, or a
commitment that is not 32 bytes), `3 ENotCreator` (membership edited by someone other than the
creator). The creator is appended to `members` inside `new_policy`, which is why the writer key can
always decrypt what it sealed.

Both assertions matter: the identity binding stops a member from using their access to a *different*
agreement's ciphertext, and the membership check stops anyone else from using this agreement's.

Call sites the ABI must keep matching:

- `backend/src/seal/policy.ts` — `policy::new_policy(commitment: vector<u8>, members: vector<address>)`
- `backend/src/seal/principal.ts` — `policy::seal_approve(id: vector<u8>, policy: &EvidencePolicy)`
- `eval/src/checks/protocol.ts` — same `seal_approve` shape, built as a PTB kind

## Tests

`tests/policy_tests.move` — four cases: a member with the right identity is approved; a member with
the wrong identity aborts `EWrongIdentity`; a non-member with the right identity aborts `ENoAccess`;
a commitment that is not 32 bytes aborts at registration. The tests are **new additions**; the
published package was built from `sources/policy.move` alone, and test-only code cannot affect the
module bytes above.
