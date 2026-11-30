#!/usr/bin/env bash
# The api (3001) and the web (3000) in watch mode, in memory.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d node_modules ] || pnpm install
export API_URL="http://localhost:3001"
exec pnpm --parallel --filter @outcome/api --filter @outcome/web dev
