#!/usr/bin/env bash
# Stops everything. The database's volume stays.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] || cp .env.example .env
docker compose --env-file .env -f infra/docker-compose.yml down
