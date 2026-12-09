#!/usr/bin/env bash
# Smoke test for a live deployment: the three things that break silently.
#
#   1. liveness          /health answers and the subscriber is running without errors
#   2. reads work        an agreement list comes back with a shape, not an empty 200
#   3. writes work       a draft is created through the public/party token and then discarded
#
# Usage:
#   BASE=https://api.example.com PUBLIC_TOKEN=pub_… deploy/scripts/smoke.sh
#   BASE=https://api.example.com API_TOKEN_PARTY=… deploy/scripts/smoke.sh   # party token instead
#   BASE=https://api.example.com deploy/scripts/smoke.sh                     # read-only
#
# Exits non-zero on the first failure, printing the response that decided it.
set -euo pipefail

BASE="${BASE:-http://127.0.0.1:4000}"
BASE="${BASE%/}"
PARTY="${API_TOKEN_PARTY:-}"
PUBLIC="${PUBLIC_TOKEN:-${API_TOKEN_PUBLIC:-}}"
fail() { echo "FAIL: $1" >&2; [ $# -gt 1 ] && printf '%s\n' "$2" | head -c 600 >&2 && echo >&2; exit 1; }

echo "→ health $BASE/health"
health="$(curl -fsS "$BASE/health")" || fail "health endpoint unreachable"
printf '%s' "$health" | python3 -c '
import json, sys
d = json.load(sys.stdin)
assert d.get("ok") is True, d
sub = d.get("subscriber") or {}
assert sub.get("running") is True, sub
assert not sub.get("errors"), sub
chain = d.get("chainId"); reg = d.get("registry"); rc = sub.get("receipts")
print("  ok chain=%s registry=%s receipts=%s" % (chain, reg, rc))
' || fail "health payload unexpected" "$health"

echo "→ read $BASE/api/agreements"
agreements="$(curl -fsS "$BASE/api/agreements")" || fail "agreement list unreachable"
printf '%s' "$agreements" | python3 -c '
import json, sys
d = json.load(sys.stdin)
items = d.get("agreements") if isinstance(d, dict) else d
assert isinstance(items, list), type(d)
print(f"  ok {len(items)} agreements")
' || fail "agreement list shape unexpected" "$agreements"

if [ -z "$PUBLIC$PARTY" ]; then
  echo "→ draft skipped (no PUBLIC_TOKEN or API_TOKEN_PARTY)"
  echo "PASS (read-only)"
  exit 0
fi

echo "→ draft $BASE/api/agreements/draft"
token="${PUBLIC:-$PARTY}"
# The draft needs a payer (and takes contractor/verifier) unless the deployment supplies defaults.
body="$(PAYER="${PAYER_ADDRESS:-}" CONTRACTOR="${CONTRACTOR_ADDRESS:-}" VERIFIER="${VERIFIER_ADDRESS:-}" python3 -c '
import json, os
body = {"title": "smoke test", "amounts": ["0.01"], "releaseOnApproval": True, "termEpochs": 53, "agreementEndDays": 10}
for key, env in (("payer", "PAYER"), ("contractor", "CONTRACTOR"), ("verifier", "VERIFIER")):
    if os.environ.get(env):
        body[key] = os.environ[env]
print(json.dumps(body))
')"
draft="$(curl -fsS -X POST "$BASE/api/agreements/draft" -H "content-type: application/json" -H "x-api-token: $token" -d "$body")" \
  || fail "draft rejected with the ${PUBLIC:+public}${PUBLIC:-party} token" "$draft"
printf '%s' "$draft" | python3 -c '
import json, sys
d = json.load(sys.stdin)
a = d.get("artifacts") or d.get("agreement") or d
ident = a.get("agreementId") or a.get("id")
assert ident, d
print(f"  ok drafted {ident}")
' || fail "draft payload unexpected" "$draft"

echo "PASS: liveness, reads and the draft path all work against $BASE"
