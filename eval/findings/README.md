# Findings the browser suite produced

`console-wallet-injected-provider.patch` — the published console cannot send a transaction from an
injected wallet. `src/lib/chain/registry.ts` builds its signer with `getConnectorClient`, which
returns a viem **base** client: it reads, but it has no wallet actions, so the call site's
`wallet.sendTransaction(...)` throws `r.sendTransaction is not a function` and no `eth_sendTransaction`
ever reaches the wallet. Every earlier demo run was saved by `VITE_DEMO_*` build-time keys, which
take the local-key branch before the injected one is touched.

Apply with `git apply eval/findings/console-wallet-injected-provider.patch` from the repository
root, rebuild the console, and redeploy. With that one hunk in place the same browser suite completes
the whole cycle: draft, approve + register, open, seal and submit evidence, sign the EIP-712
attestation, settle, withdraw and read the receipt. This harness deliberately does not edit product
code, so the patch ships here instead of in the tree.
