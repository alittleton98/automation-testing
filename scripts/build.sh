#!/usr/bin/env bash
# Builds for running without Docker (systemd, or scripts/start.sh).
set -euo pipefail
cd "$(dirname "$0")/.."
pnpm install --frozen-lockfile
NEXT_TELEMETRY_DISABLED=1 pnpm --filter @outcome/web build
# Next leaves these two out of the standalone folder.
cp -r apps/web/.next/static apps/web/.next/standalone/apps/web/.next/
cp -r apps/web/public apps/web/.next/standalone/apps/web/
