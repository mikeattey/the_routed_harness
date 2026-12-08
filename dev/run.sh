#!/usr/bin/env bash
# Run Pi in a throwaway container against the local Ollama on the Mac.
# Mounts: a scratch workdir, the plugin dir (as a Pi extension), traces, and models.json.
# No provider keys or home-directory files are mounted.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$ROOT/dev/scratch" "$ROOT/traces"
docker run --rm -it \
  --add-host=host.docker.internal:host-gateway \
  -v "$ROOT/dev/scratch:/work" \
  -v "$ROOT/dev/pi-config/models.json:/home/node/.pi/agent/models.json:ro" \
  -v "$ROOT/plugin:/home/node/.pi/agent/extensions/routed-harness:ro" \
  -v "$ROOT/traces:/traces" \
  routed-harness-pi:1.8.0 "${@:-pi}"
