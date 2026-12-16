#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

compose=(docker compose -f compose.yaml -f compose.app.yaml)
if [[ $# -eq 1 && "${1:-}" == "--lan" ]]; then
  compose+=(-f compose.lan.yaml)
elif [[ $# -ne 0 ]]; then
  printf '%s\n' 'Usage: bash scripts/deploy.sh [--lan]' >&2
  exit 2
fi

if ! command -v docker >/dev/null 2>&1; then
  if [[ -x /Applications/Docker.app/Contents/Resources/bin/docker ]]; then
    export PATH="/Applications/Docker.app/Contents/Resources/bin:$PATH"
  else
    printf '%s\n' 'Docker is required. Install and start Docker Desktop, then retry.' >&2
    exit 1
  fi
fi

docker info >/dev/null
"${compose[@]}" config --quiet
"${compose[@]}" build --pull
"${compose[@]}" up --detach --wait --wait-timeout 180

printf '%s\n' 'Deployment is healthy: http://localhost:8080'
if [[ "${1:-}" == "--lan" ]]; then
  printf '%s\n' 'Trusted-LAN access is also enabled at the configured LAN_BIND_ADDRESS on port 8080.'
fi
