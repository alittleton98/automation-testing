#!/usr/bin/env bash
# Builds and starts everything in Docker, and waits until it is healthy. Run it again after a pull.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] || cp .env.example .env
docker compose --env-file .env -f infra/docker-compose.yml up -d --build --wait
