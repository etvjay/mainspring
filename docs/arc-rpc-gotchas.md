# Arc RPC gotchas that cost us a demo

## `eth_fillTransaction` drops `from`, so a locally-signed call simulates as `address(0)`

**Symptom.** A write the console signed with the payee's own key never reached the chain. The UI showed
an undecoded custom error; the identical call sent by a script from the same key succeeded.

**What actually happened.** viem's `prepareTransactionRequest` filled the transaction through Arc's
`eth_fillTransaction` with `from: 0x0163A6CaBf8a1Cff60c1bEfBD2b23A193399b6D5` in the parameters. Arc's
node answers:

```json
{"code":3,"message":"execution reverted","data":"0x56cab67b"}
```

`0x56cab67b` is `NotPayee()` in `ReactiveEventRegistry`. The registry only lets the payee open a stage,
and the node's fill path simulates without the caller — the contract sees `msg.sender == address(0)` and
reverts before a signature is ever produced.

**Fix.** Supply an explicit `gas`, which makes viem skip the fill entirely. Estimate against the real
sender and send with margin:

```ts
const data = encodeFunctionData({ abi, functionName, args });
const estimate = await publicClient.estimateGas({ account, to, data });
const gas = estimate + estimate / 5n + 20_000n;
await wallet.sendTransaction({ account, to, data, gas });
```

The same applies to any call the registry gates on the caller: `openStage`, `submitEvidence`,
`withdraw` (`NotPayee`), `attest` (`NotVerifier`), and `registerAgreement` (payer balance / allowance).

**Second-order symptom worth recognising.** When the simulated sender is not the one the registry
expects, the selector comes back in the revert *string* as well, so a decoder that only reads
`error.data` shows something like `Execution reverted with reason: Vʶ{` — that string is the four bytes of
`0x56cab67b` rendered as characters. Read `error.data` first, decode with the contract ABI, and keep a
selector table (`0x8523b62a BadState()`, `0x56cab67b NotPayee()`, `0x24663556 NotVerifier()`,
`0x953c25a0 BadPolicy()`, `0x1f2a2005 ZeroAmount()`, `0x30cd7471 NotOwner()`) for the cases the node
returns as a reason string.

**How to confirm a revert without guessing.** Replay the exact call with `eth_call` from the intended
sender and read `error.data`:

```bash
cast call 0xda9B33c3122f706EEc69c804ad920736C4499CBf "openStage(bytes32,uint32)" \
  0x7c29…6505 0 --from 0x0163A6CaBf8a1Cff60c1bEfBD2b23A193399b6D5 --rpc-url https://rpc.testnet.arc.io
```
