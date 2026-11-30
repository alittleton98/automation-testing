#!/usr/bin/env bash
# Runs the built app in the foreground, all three processes; Ctrl-C stops them. Run scripts/build.sh first.
# With no DATABASE_URL and AUTH_DATABASE_URL everything is kept in memory and is gone when it stops.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -f .env ]; then set -a; . ./.env; set +a; fi
API_PORT="${API_PORT:-3001}"
export NODE_ENV=production API_URL="http://127.0.0.1:$API_PORT"
(cd apps/api && PORT="$API_PORT" HOST=127.0.0.1 exec node --import tsx/esm src/server.ts) &
(cd apps/api && exec node --import tsx/esm src/scheduler.ts) &
(cd apps/web/.next/standalone && PORT="${WEB_PORT:-3000}" HOSTNAME="${BIND_ADDR:-0.0.0.0}" exec node apps/web/server.js) &
trap 'trap - EXIT INT TERM; kill $(jobs -p) 2>/dev/null || true; wait' EXIT INT TERM
wait -n
echo "One process stopped, so the others are stopped too." >&2
exit 1
