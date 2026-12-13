#!/usr/bin/env bash
# Deploy the registry to Arc mainnet (chain 5042). Nothing here spends until every check passes and
# the operator acknowledges the spend in the environment.
#
#   ./scripts/deploy-arc-mainnet.sh --dry-run        # estimate only, no transaction
#   DEPLOYER_KEY_FILE=/secure/arc-mainnet.key ./scripts/deploy-arc-mainnet.sh --dry-run
#   DEPLOYER_KEY_FILE=/secure/arc-mainnet.key I_UNDERSTAND_MAINNET_SPEND=1 \
#     ./scripts/deploy-arc-mainnet.sh
#
# The script prints the exact env to set afterwards (REGISTRY_ADDRESS, ARC_RPC, ARC_EXPLORER, chain id).
set -euo pipefail

cd "$(dirname "$0")/.."

if [ -z "${DEPLOYER_KEY_FILE:-}" ]; then
  echo "DEPLOYER_KEY_FILE is required: a funded Arc mainnet key. Nothing was sent." >&2
  exit 2
fi

echo "Arc mainnet registry deploy. RPC: https://rpc.mainnet.arc.io (chain 5042)." >&2
echo "This sends a real transaction paying real USDC gas. A dry run sends nothing." >&2

pnpm --filter @mainspring/backend deploy:arc -- --network mainnet "$@"
