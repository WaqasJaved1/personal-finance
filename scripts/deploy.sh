#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if ! command -v docker >/dev/null 2>&1; then
  if [[ -x /Applications/Docker.app/Contents/Resources/bin/docker ]]; then
    export PATH="/Applications/Docker.app/Contents/Resources/bin:$PATH"
  else
    printf '%s\n' 'Docker is required. Install and start Docker Desktop, then retry.' >&2
    exit 1
  fi
fi

docker info >/dev/null
docker compose -f compose.yaml -f compose.app.yaml config --quiet
docker compose -f compose.yaml -f compose.app.yaml build --pull
docker compose -f compose.yaml -f compose.app.yaml up --detach --wait --wait-timeout 180

printf '%s\n' 'Deployment is healthy: http://localhost:8080'
