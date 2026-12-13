#!/usr/bin/env bash
# Publish packages/seal-policy to Sui mainnet and print the package id to set as SEAL_PACKAGE_ID.
#
# This spends real SUI. It always estimates first and refuses to send when the estimated cost is above
# SEAL_MAX_SPEND_MIST (default 0.3 SUI) unless I_UNDERSTAND_MAINNET_SPEND=1. It publishes a copy with
# the named address reset to 0x0, so the repository's testnet package address is never overwritten.
#
#   SUI_KEY_FILE=/secure/mainnet.key ./scripts/publish-seal-mainnet.sh --dry-run
#   SUI_KEY_FILE=/secure/mainnet.key I_UNDERSTAND_MAINNET_SPEND=1 ./scripts/publish-seal-mainnet.sh
#
# After it prints a package id, a mainnet Seal key server object id is still required:
#   SEAL_PACKAGE_ID=0x... SEAL_KEY_SERVERS=0x... SEAL_NETWORK=mainnet NETWORK=mainnet
set -euo pipefail

cd "$(dirname "$0")/.."

SUI="${SUI:-sui}"
KEY_FILE="${SUI_KEY_FILE:-}"
GAS_BUDGET="${SEAL_GAS_BUDGET_MIST:-2000000000}"
MAX_SPEND="${SEAL_MAX_SPEND_MIST:-300000000}"
DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

if [ -z "$KEY_FILE" ] || [ ! -r "$KEY_FILE" ]; then
  echo "SUI_KEY_FILE is required and must be readable; it is the funded Sui mainnet writer key" >&2
  exit 2
fi
if ! command -v "$SUI" >/dev/null 2>&1; then
  echo "the sui CLI is not on PATH; install mainnet-v1.86.0 (the Move.toml framework pin) first" >&2
  exit 2
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cp -R packages/seal-policy "$WORK/seal-policy"
rm -rf "$WORK/seal-policy/build"
# A named address of 0x0 lets the publish assign the new package id instead of pinning the testnet one.
sed -i.bak 's/^seal_policy = .*/seal_policy = "0x0"/' "$WORK/seal-policy/Move.toml"

# A private keystore for this run only. The key file is read, never copied into the repository.
KEYSTORE="$WORK/keystore"
mkdir -p "$KEYSTORE"
"$SUI" keytool import "$(tr -d '\n' < "$KEY_FILE")" ed25519 --keystore-path "$KEYSTORE" --json >/dev/null
cat > "$WORK/client.yaml" <<EOF
keystore:
  File: $KEYSTORE
envs:
  mainnet:
    alias: mainnet
    rpc: "https://fullnode.mainnet.sui.io:443"
active_env: mainnet
active_address: "$("$SUI" keytool list --keystore-path "$KEYSTORE" --json | python3 -c 'import json,sys; print(json.load(sys.stdin)[0]["suiAddress"])')"
EOF

run() {
  "$SUI" client --client.config "$WORK/client.yaml" "$@"
}

echo "Estimating the Sui mainnet publish (no transaction is sent in this step)..." >&2
ESTIMATE_JSON="$(run publish "$WORK/seal-policy" --dry-run --gas-budget "$GAS_BUDGET" --json)"
COST_MIST="$(printf '%s' "$ESTIMATE_JSON" | python3 -c '
import json,sys
doc=json.load(sys.stdin)
effects=doc.get("effects") or doc.get("Effects") or {}
used=effects.get("gasUsed") or effects.get("gas_used") or {}
total=sum(int(used.get(k,0) or 0) for k in ("computationCost","storageCost","nonRefundableStorageFee"))
print(total)
')"
echo "Estimated publish cost: ${COST_MIST} MIST on Sui mainnet" >&2

if [ "$DRY_RUN" = "1" ]; then
  printf '%s\n' "$ESTIMATE_JSON"
  exit 0
fi
if [ "$COST_MIST" -gt "$MAX_SPEND" ] && [ "${I_UNDERSTAND_MAINNET_SPEND:-}" != "1" ]; then
  echo "estimated ${COST_MIST} MIST is above the ${MAX_SPEND} MIST cap; set I_UNDERSTAND_MAINNET_SPEND=1 to send" >&2
  exit 3
fi

echo "Publishing to Sui mainnet. This spends real SUI." >&2
run publish "$WORK/seal-policy" --gas-budget "$GAS_BUDGET" --json
