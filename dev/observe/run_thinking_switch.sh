#!/usr/bin/env bash
# Observation: does Pi 1.8.0 send model A's thinking to model B after a switch,
# and does a model change take effect at the next LLM call?
# Needs: Ollama on the host (qwen3:8b, qwen3:1.7b), the image routed-harness-pi:1.8.0,
# and proxy.py running on the host:  python3 dev/observe/proxy.py --log traces/observations/<name>.jsonl
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d)"
run() {
  docker run --rm --add-host=host.docker.internal:host-gateway \
    -v "$WORK:/work" -v "$ROOT/dev/observe/models.json:/home/node/.pi/agent/models.json:ro" \
    routed-harness-pi:1.8.0 pi -p --no-tools --no-extensions --no-skills --no-context-files \
    --session-dir /work/sessions "$@"
}
echo "== call 1: qwen3:8b, thinking on, new session"
run --model ollama/qwen3:8b --thinking medium "What is 17 times 23? Think it through, then give only the number."
echo "== call 2: same session, switched to qwen3:1.7b"
run -c --model ollama/qwen3:1.7b --thinking medium "Add 5 to your last answer. Give only the number."
echo "== call 3 (control): same session, back on qwen3:8b"
run -c --model ollama/qwen3:8b --thinking medium "Subtract 2 from your last answer. Give only the number."
cp -r "$WORK/sessions" "$ROOT/traces/observations/sessions-$(date +%Y%m%d-%H%M%S)" 2>/dev/null || true
echo "session files copied to traces/observations/"
