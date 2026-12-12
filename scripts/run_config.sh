#!/usr/bin/env bash
# Run one configuration (A, B or best) through Harbor on a list of SWE-rebench task ids.
# Usage: scripts/run_config.sh <A|B|best> <ids-file|id...> [-- extra harbor args]
#   scripts/run_config.sh best HELDOUT.md          # ids are read from lines like "- <id>" or bare ids
#   scripts/run_config.sh B olofk__fusesoc-724 -- --agent-timeout-multiplier 0.4
# Every config is capped at MAX_TURNS model turns (default 40; free-tier quota).
# Output: runs/heldout/<config>-<id>/ (or $OUT). Needs GEMINI_API_KEY for A and best (.env is loaded if present).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
V="$1"; shift
case "$V" in A) M="google/gemini-3.5-flash-lite";; B) M="ollama/qwen3-8b-16k";; best) M="routed/auto";;
  *) echo "config must be A, B or best" >&2; exit 2;; esac
IDS=(); EXTRA=()
while [ $# -gt 0 ]; do
  if [ "$1" = "--" ]; then shift; EXTRA=("$@"); break; fi
  if [ -f "$1" ]; then while read -r id; do IDS+=("$id"); done < <(grep -oE '[A-Za-z0-9_.-]+__[A-Za-z0-9_.-]+' "$1" | awk '!seen[$0]++')
  else IDS+=("$1"); fi; shift
done
[ -f .env ] && { set -a; . ./.env; set +a; }
OUT="${OUT:-runs/heldout}"
for ID in "${IDS[@]}"; do
  echo "== $V $ID $(date)"
  # Use the task already cached by Harbor (no registry lookup, so a DNS blip cannot fail the run).
  LOCAL=$(ls -d "$HOME/.cache/harbor/tasks/packages/swe-rebench/$ID"/*/ 2>/dev/null | head -1)
  if [ -n "$LOCAL" ]; then TASK=(-p "$LOCAL"); else TASK=(-t "swe-rebench/$ID"); fi
  PYTHONPATH=. harbor run "${TASK[@]}" -a harbor_ext.routed_pi:RoutedPi --ak version=1.8.0 --ak variant="$V" --ak max_turns="${MAX_TURNS:-40}" -m "$M" \
    --allow-agent-host host.docker.internal --agent-setup-timeout-multiplier 3 -n 1 -o "$OUT" --job-name "$V-$ID" -y ${EXTRA[@]+"${EXTRA[@]}"}
done
