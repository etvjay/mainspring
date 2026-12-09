# 0001 — One shared Seal policy package, one policy object per agreement

**Status:** accepted

## Context

Seal decryption is gated by a Sui Move function (`seal_approve`) that must be able to prove the
caller may read a given ciphertext. The obvious per-tenant designs are (a) publish one Move package
per agreement, or (b) publish one package and create a per-agreement object inside it.

## Decision

Publish a single policy package (`0x9b5a…2af0`) and create one `EvidencePolicy` object per
agreement (`0x27bc…ae16` for the demo agreement). Encryption names the package plus the object's
`id`; `seal_approve` asserts both that the requested `id` equals the agreement commitment and that
the caller is on that object's allowlist.

## Consequences

- Package publish costs ~1.04 SUI each; a package per agreement would make onboarding an agreement
  more expensive than the evidence it stores. Publishing once keeps per-agreement cost to one
  object creation.
- The package must never be upgraded: Seal's encrypt path rejects non-v1 packages, so an upgrade
  would silently break every existing ciphertext. Treat the published bytecode as immutable.
- The allowlist lives in mutable per-agreement state, so adding a verifier later is an object
  update, not a redeploy.
