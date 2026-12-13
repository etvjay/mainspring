# Networks: what is live, what needs a key, what Seal can do

Mainspring addresses three chains. They move independently, so this page records what each leg is on,
with the read that settled it, and the exact command that changes it.

## Today

| Leg | Testnet | Mainnet | Read |
| --- | --- | --- | --- |
| Arc registry | `0x2d5fc950ebf9979e45cda6207af471df22c26089` | `0x1ec189ca82232dd60c6f4bb44d7d331db1a5b7b7` | mainnet bytecode 9211 bytes, contains `acceptAgreement` (8dbe1a11), `commitDocumentPack` (79e09a2a), `attestGraded` (80accb1b) |
| Arc RPC | `https://rpc.testnet.arc.io` | `https://rpc.mainnet.arc.io` | `eth_chainId` returns `0x4cef52` (5042002) and `0x13b2` (5042) |
| Walrus storage | `aggregator.walrus-testnet.walrus.space` | `aggregator.walrus-mainnet.walrus.space` | live `/health` reports `storage.network: mainnet` |
| Morse | not provisioned | publication `0x900ef48fd3584180e1e8ef5c184648788108f78e83c8e7c19c0cdfcb4ec6566d` | live `/health` reports `morse.network: mainnet` |
| Seal | package `0x9b5adb9c0d9ec20944014ebdf07eb7915a1471122c7a2c5b41574c2ce54e2af0`, four key servers, 3 of 4 | **not published, no key server** | `packages/shared/src/network.ts` records `mainnet.seal.available: false` |

The mainnet registry was deployed by the owner:

- transaction `0xe05ce593c263aee62ceda0d6ecb302a62ad6a21a106591132cc61d223b0b6f91`
- block `36131197`, gas used `2048392`, effective gas price `20` gwei, fee `0.04096784` USDC
  (read from `eth_getTransactionReceipt` on mainnet; an earlier report said `0.0000512`, which is this
  figure with the decimal misplaced)
- deployer `0x06Abee6A076cBDe7d24f084D90d6E74B93557cEA`, which held `0.079` USDC after the deploy

The same contract source backs both registries, so the countersignature, the document pack commitment
and graded settlement behave the same on both.

## The switch

The site and the in app shell carry a two-state control, testnet and mainnet. Testnet is the default.
The choice is one stored value; it drives:

- the API base (`PUBLIC_API_BASE` for testnet, `PUBLIC_API_BASE_MAINNET` for mainnet)
- every explorer link and the chain chip
- the chain the wallet control expects and switches to
- the wizard's funding check and its copy

Choosing mainnet states the consequences in the control and on the settings page: real USDC from the
visitor's own wallet, real SUI and WAL for storage, no faucet, and no demo wallet. When no mainnet
service is configured in the build, the page says that instead of falling back to testnet.

Seal is not on mainnet yet. On a mainnet agreement the clause and policy commit to Arc mainnet and the
ciphertext is written to Walrus mainnet, but sealing runs against the testnet policy package and its
testnet key servers. Do not read that as Seal on mainnet.

## Running a mainnet API

The service resolves `NETWORK=mainnet` to the compiled registry above. This is the environment a
mainnet API needs; only values that are not secrets are shown.

```bash
NETWORK=mainnet
ARC_NETWORK=mainnet
ARC_RPC=https://rpc.mainnet.arc.io
ARC_EXPLORER=https://explorer.arc.io
REGISTRY_ADDRESS=0x1ec189ca82232dd60c6f4bb44d7d331db1a5b7b7
DEMO_REGISTRY_ADDRESS=0x1ec189ca82232dd60c6f4bb44d7d331db1a5b7b7
# Seal stays on Sui testnet. Leaving this out makes the boot fail with the exact reason, because a
# mainnet Seal leg with no mainnet package would otherwise pretend.
SEAL_NETWORK=testnet
SEAL_PACKAGE_ID=0x9b5adb9c0d9ec20944014ebdf07eb7915a1471122c7a2c5b41574c2ce54e2af0
STORAGE_NETWORK=mainnet
STORAGE_SUI_RPC=https://fullnode.mainnet.sui.io:443
STORAGE_AGGREGATOR=https://aggregator.walrus-mainnet.walrus.space
STORAGE_RELAY=https://upload-relay.mainnet.walrus.space
MORSE_NETWORK=mainnet
MORSE_PUBLICATION_ID=0x900ef48fd3584180e1e8ef5c184648788108f78e83c8e7c19c0cdfcb4ec6566d
```

At boot the service reads `eth_chainId` from `ARC_RPC` and `eth_getCode` for the registry. A wrong chain
or a codeless registry is fatal. An unreachable RPC is a warning, so a network blip does not stop the
service.

The demo runner stays testnet only. A mainnet agreement is registered by the visitor's own wallet:
the service drafts, returns the approval and registration calldata, the wallet sends both, and
`POST /api/agreements/:id/registered` records the transaction after reading its receipt and the
registry's own `agreements(id)` entry.

## Deploying the registry again

```bash
# Estimate only. Reads the chain, verifies chain 5042, prints gas and worst-case fee. Sends nothing.
DEPLOYER_KEY_FILE=/secure/arc-mainnet.key ./scripts/deploy-arc-mainnet.sh --dry-run

# Send, with the funded key and the spend acknowledged in the environment.
DEPLOYER_KEY_FILE=/secure/arc-mainnet.key I_UNDERSTAND_MAINNET_SPEND=1 \
  ./scripts/deploy-arc-mainnet.sh
```

The script refuses a key file it cannot read, a chain id that is not 5042, a balance under the
worst-case fee, and a mainnet send without `I_UNDERSTAND_MAINNET_SPEND=1`. It writes
`data/deployment.mainnet.json` and prints the env to set. The measured mainnet deployment cost
`0.04096784` USDC. A dry run against mainnet with a throwaway key read chain 5042, estimated `2065816`
gas and printed a worst case of `0.12694896` USDC at the script's 30 gwei and doubled gas; nothing was
sent.

## Seal on Sui mainnet

```bash
# Estimate only. Publishes a copy with the named address reset to 0x0; nothing is sent.
SUI_KEY_FILE=/secure/sui-mainnet.key ./scripts/publish-seal-mainnet.sh --dry-run
```

Two blockers, in order:

1. **Cost.** A Sui package publish measured about `1.03` SUI on testnet during the December spike.
   The script refuses to send above `0.3` SUI without `I_UNDERSTAND_MAINNET_SPEND=1`. The storage writer
   holds `1.513415722` SUI and `28.736420351` WAL on Sui mainnet, read from the live `/health` storage
   wallet, so the funding exists but the spend needs the owner's word. **Unverified:** the exact mainnet
   publish cost, because no dry run has been executed against Sui mainnet.
2. **A mainnet key server.** No Sui mainnet Seal key server is configured or verified here. The four
   object ids in this repository are testnet objects. Until a mainnet key server exists,
   `mainnet.seal.available` stays false and the API refuses `SEAL_NETWORK=mainnet` with the reason.

After publishing, set `SEAL_PACKAGE_ID` to the printed package id, `SEAL_KEY_SERVERS` to the comma
separated mainnet key server object ids, and `SEAL_NETWORK=mainnet`. The network check refuses a testnet
key server in that pairing.

## What is not proved

- No mainnet transaction has been sent by this thread. The registry deployment is the owner's, read back
  by bytecode.
- No mainnet API is deployed from this repository yet. The switch and the wallet funded registration are
  in code and covered by unit tests, not by a live mainnet settlement.
- The mainnet Seal publish is not run. Its cost and key server are the two open items above.
