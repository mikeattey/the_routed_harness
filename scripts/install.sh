#!/usr/bin/env bash
# Install the routed-harness plugin into a Pi 1.8.0 agent directory.
# Usage: scripts/install.sh [PI_AGENT_DIR]   (default: $PI_CODING_AGENT_DIR or ~/.pi/agent)
# Writes models.json with the Ollama (tiers 1-2) and OpenRouter free (tier 3) providers.
# Needs: pi 1.8.0 (npm install -g --ignore-scripts @earendil-works/pi-coding-agent@1.8.0),
#        Ollama serving qwen3-8b-16k, and OPENROUTER_API_KEY in the environment at run time.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${1:-${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}}"
PY="${PYTHON:-python3}"
mkdir -p "$DEST/extensions/routed-harness"
cp -R "$ROOT/plugin/index.ts" "$ROOT/plugin/policy.json" "$ROOT/plugin/src" "$DEST/extensions/routed-harness/"
if [ -f "$DEST/models.json" ]; then cp "$DEST/models.json" "$DEST/models.json.bak"; echo "backed up existing models.json"; fi
OLLAMA_BASE_URL="${OLLAMA_BASE_URL:-http://localhost:11434/v1}" PYTHONPATH="$ROOT" "$PY" - "$DEST/models.json" <<'PY'
import json, os, sys, importlib.util
spec = importlib.util.spec_from_file_location("m", os.path.join(os.environ["PYTHONPATH"], "harbor_ext", "models_config.py"))
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
json.dump(m.models_json(os.environ["OLLAMA_BASE_URL"]), open(sys.argv[1], "w"), indent=2)
PY
echo "installed into $DEST; run: pi --provider routed --model auto"
