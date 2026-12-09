#!/bin/sh
# Container entrypoint: migrate first, then exec the service so PID 1 is the API itself and signals
# (SIGTERM from `docker stop`, `compose down`) reach it directly. A migration failure exits non-zero and
# `restart: unless-stopped` surfaces it in a crash loop rather than serving against a stale schema.
set -eu

# Key files are mounted, not baked in; a mount that the container user cannot read is the most common
# first-deploy failure, so say why instead of failing later inside the wallet call.
if [ -n "${SUI_KEY_FILE:-}" ] && [ ! -r "${SUI_KEY_FILE}" ]; then
  echo "{\"entrypoint\":\"cannot read SUI_KEY_FILE ${SUI_KEY_FILE} as uid $(id -u); chown it to that uid and chmod 0400\"}" >&2
  exit 78
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo '{"entrypoint":"no DATABASE_URL; serving with the JSON store under DATA_DIR"}' >&2
else
  echo '{"entrypoint":"migrating"}' >&2
  node dist/migrate.js
fi

echo '{"entrypoint":"starting api"}' >&2
exec node dist/index.js
