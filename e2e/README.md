# `e2e`: the browser run, with a real wallet

This package drives the built site in a real Chromium against a real chain. The wallet is not a mock
of our own code: it is an EIP-1193 provider installed before the page's first script, announcing
itself over EIP-6963, and backed by genuine private keys that sign genuine transactions with viem.
Every hash in a run's `run.json` is a broadcast transaction the Arc RPC accepted.

```
e2e/
  src/wallet.ts       the injected provider and the Node-side signer behind it
  src/serve.ts        a static server for web/dist (deep links fall back to 404.html, as Pages does)
  src/run.ts          the flow: connect, switch, register, countersign, settle
  src/mainnet-plan.ts the read-only mainnet plan: chain wiring, registry ABI, cost at today's gas price
```

## What the wallet implements

The page only ever holds an address. Every request crosses a Playwright binding into Node, where the
keys are, and is answered there:

| Method | What it does |
| --- | --- |
| `eth_requestAccounts`, `eth_accounts` | Returns the active account; `eth_requestAccounts` is the only one that would prompt |
| `eth_chainId`, `net_version` | The chain the wallet is currently on |
| `wallet_switchEthereumChain` | Switches between Arc mainnet (5042) and Arc testnet (5042002); any other chain is refused with 4902, the code wallets use for "unknown chain" |
| `wallet_addEthereumChain` | Accepts only the chains this wallet was configured with |
| `eth_sendTransaction` | Estimates gas, signs with viem and broadcasts the raw transaction |
| `personal_sign`, `eth_sign`, `eth_signTypedData(_v4)` | Signs with the active account, EIP-191 or EIP-712 |
| `eth_getBalance` and the usual reads | Proxied to the active chain's RPC |
| `accountsChanged`, `chainChanged` | Emitted when the harness switches the account or the chain, as a wallet does |

Anything else is refused with 4200 rather than answered with a guess.

## Running it

Two testnet keys are enough. The payer is the visitor's wallet; the counterparty signs the agreement
from the same browser after a role switch.

```bash
pnpm --dir web build          # the site the run drives (web/dist)
pnpm --dir e2e install        # playwright + viem for the harness
pnpm --dir e2e browsers       # one Chromium download

PAYER_KEY=0x… PAYEE_KEY=0x… pnpm --dir e2e e2e
```

Keys come from `PAYER_KEY` / `PAYEE_KEY`, or from files named by `E2E_PAYER_KEY_FILE` /
`E2E_PAYEE_KEY_FILE`. **Keys never live in this repository**, and nothing here writes one down.

| Variable | Default | Meaning |
| --- | --- | --- |
| `E2E_VIEWPORTS` | `1440x960,390x844` | One full run per viewport |
| `E2E_ESCROW` | `0.01` | Escrow in USDC (the service caps a demo run at 0.05) |
| `E2E_API_BASE` | the live service | The API the site talks to; set it to drive a local instance |
| `E2E_SITE_DIST` | `web/dist` | The build to serve |
| `E2E_SITE_BASE` | `/` | Sub-path, if the build used `SITE_BASE` |
| `E2E_OUT` | `artifacts/<timestamp>` | Where screenshots and `run.json` go |
| `E2E_SIGN_AGREEMENT` | unset | Skip the wizard and countersign this already-registered agreement (the share-link half alone) |
| `E2E_SETTLE_TIMEOUT_MS` | `240000` | How long to wait for the service to grade and settle |

A run writes one screenshot per step per viewport, plus `run.json`:

```json
{
  "runs": [{
    "viewport": "1440x960",
    "agreementId": "0x…",
    "steps": [{ "step": "countersigned", "screenshot": "…", "note": "0x… · Recorded." }],
    "walletCalls": [{ "method": "eth_sendTransaction", "ok": true, "summary": "to 0x… data 0x8dbe1a11 value 0" }],
    "transactions": [{ "hash": "0x…", "chainId": 5042002, "to": "0x…", "selector": "0x8dbe1a11" }],
    "acceptance": { "state": "accepted", "txHash": "0x…" },
    "settlement": { "settled": true, "releaseBps": 8000, "split": { "releasedUsdc": "…" } }
  }],
  "walletMethodsUsed": ["eth_requestAccounts", "eth_chainId", "wallet_switchEthereumChain", "eth_sendTransaction"]
}
```

`walletMethodsUsed` is worth reading on its own: it is the set of EIP-1193 methods the site actually
calls, observed rather than assumed.

## The settle step

The site's create flow stops after the counterparty signs. Whether the run then settles depends on who
the counterparty is: the service only performs the payee-only steps (opening the stage, submitting the
evidence) when the payee is the service's own demo key. With any other payee the run ends with
`awaitingPayeeAction: true`, and the harness records that as the outcome rather than a failure.

## The mainnet plan

```bash
E2E_MAINNET_WALLET=0x… pnpm --dir e2e plan:mainnet
```

Read-only by construction: it holds no mainnet key, refuses to sign, and writes
`artifacts/mainnet-plan/plan.json`. It reports the chain the provider answers on, the deployer's
balance through `eth_getBalance`, the registry's ABI surface (both EIP-712 typehashes, the USDC
address, the domain separator) and the cost of one agreement at the gas price mainnet is quoting,
using `gasUsed` measured from real receipts for each call.

This harness is not run by CI: it needs funded keys and a live service. Run it by hand, and treat its
`run.json` as the evidence for any claim about the wallet path.
