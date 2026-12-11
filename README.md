# The Routed Harness (TRP2 Week 1)

A Pi plugin that chooses a model before every LLM call. It weighs each switch against the prompt cache, records why it chose, and explains itself to the engineer through `/route` and a receipt at the end of each task.

## Versions (recorded 12 Dec 2026)
- Pi: `pi --version` → **1.8.0** (`@earendil-works/pi-coding-agent`). Pinned everywhere with `--ak version=1.8.0`.
- Harbor: `harbor --version` → **0.28.0** (`uv tool install --python 3.12 harbor`).
- Agent adapter: `harbor_ext/routed_pi.py:RoutedPi`, a subclass of Harbor's built-in `pi` adapter (`harbor/agents/installed/pi.py`). It adds the three configurations and uploads the plugin into the task container.
- Ollama 0.40.21, serving `qwen3-8b-16k` (qwen3:8b with a 16k context). Docker 29.6.2.

## Install the plugin into Pi (one command)
```bash
scripts/install.sh            # copies plugin/ into ~/.pi/agent/extensions/routed-harness and writes models.json
OPENROUTER_API_KEY=... pi --provider routed --model auto
```
To install somewhere else, give a different Pi agent directory: `scripts/install.sh /path/to/agent-dir`. Inside Pi, use `/route`, `/route off`, `/route on` and `/route receipt`.

## Run a configuration through Harbor on task ids (one command)
```bash
scripts/run_config.sh best HELDOUT.md      # or A, B; or list ids instead of a file
```
- **A:** Pi pinned to tier 3 (`nvidia/nemotron-3-ultra-550b-a55b:free` on OpenRouter), no plugin.
- **B:** Pi pinned to tier 1 (local qwen3:8b, thinking off), no plugin.
- **best:** Pi with this plugin, on the model `routed/auto`.

Results go to `runs/heldout/<config>-<id>/`. Each trial folder holds the test report (`verifier/report.json`), the usage Pi reported (`result.json`, `agent/pi/sessions/`) and, for Best, the decision records and receipt (`agent/routed/decisions-*.jsonl`, `receipt-*.json`). The script loads `.env` for `OPENROUTER_API_KEY`. Ollama must be running on the host, because the containers reach it at `host.docker.internal:11434`.

Tests: `node --test plugin/tests/core.test.ts` (Node 22.19 or later).

## Layout
| Path | Purpose |
|---|---|
| plugin/index.ts | Connects the plugin to Pi: virtual model `routed/auto`, decision records, `subtask` tool, `/route`, receipt |
| plugin/src/core.ts | Policy check, features, the two engines, switch-cost estimate, `decide()` |
| plugin/policy.json | The policy the code reads (version 1.2.0); POLICY.md is the same policy in plain words |
| harbor_ext/ | The Harbor agent (RoutedPi) and models.json |
| scripts/ | install.sh, run_config.sh, results.py |
| DESIGN.md, POLICY.md | Design (2 pages) and policy |
| HELDOUT.md | The shared held-out task ids, unchanged |
| runs/heldout, runs/tuning | Harbor output for every run (tuning only on olofk__fusesoc-724) |
| traces/ | Decision records for Best (copied from runs/), plus earlier observations |
| RESULTS.md, FAILURES.md, CLAIMS.md, KNOWN_GAPS.md, MEMO.md | Final write-up |
| PREDICTIONS.md, interim/ | Interim submission (unchanged since the interim) |

## Credits, and what is mine
- **Mine:** everything in `plugin/`, `harbor_ext/` and `scripts/`, and the policy and documents.
- **Pi** (`@earendil-works/pi-coding-agent`): used as installed, not copied into this repo. The virtual-model and extension APIs follow Pi's documentation.
- **Harbor:** `RoutedPi` subclasses Harbor's `Pi` adapter and reuses its install, trajectory parsing and log filter (`_PI_LOG_FILTER`). The shell command in `RoutedPi.run` follows the shape of `Pi.run`.
- **Arch-Router-1.5B** (katanemo/Arch-Router-1.5B.gguf, Q4_K_M) is the optional second engine. Katanemo Models are licensed under the DigitalOcean Community License, Copyright 2026 DigitalOcean, LLC. All Rights Reserved. Built with DigitalOcean. Used for non-commercial coursework; the model file is not redistributed. Its route prompt follows the format on the model card.
- No code from pi-jev-router is used.
