# The Routed Harness (TRP2 Week 1)

A Pi plugin that chooses a model before every LLM call. It weighs each switch against the prompt cache, records why it chose, and explains itself to the engineer through `/route` and a receipt at the end of each task.

## What I built, in one page

**How a call is routed.** The plugin registers a virtual model, `routed/auto`. Before every LLM call Pi asks it which real model to use:
1. **Features:** `plugin/src/core.ts` reads the session: request reason, failures in a row, a failing test after an edit, repeated edits to one file, successes in a row, last tools, sensitive paths, and an estimate of the prompt size.
2. **Engine (advice only):** the rules engine (no LLM) suggests a tier, thinking level and confidence. A second engine, Arch-Router-1.5B on Ollama, can be swapped in with `ROUTED_ENGINE=arch_router` without touching the policy.
3. **Policy (decides):** `decide()` applies `plugin/policy.json` (version 1.3.0) in a fixed order: floors (plan, sensitive paths) → context fit → step-up (failed commands, failing tests, repeated edits, no progress) → cost ceiling → step-down (needs 3 successes, latency check) → no-switch (minimum 3 calls on a tier, and switch only if cheaper over the next 5 calls) → floors again, which can only raise the tier.
4. **Switch cost:** `estimateTier()` prices the next call and the next five on each tier from the prompt size, what the provider has cached, and the policy's prices. DESIGN.md §5 derives the break-even point.
5. **Record:** every decision is written to `decisions-*.jsonl`: features, the engine's advice, the rule that fired, stay and switch estimates, what a switch loses, and after the call the model Pi actually sent and the usage it reported. `scripts/explain_record.py` prints records in plain words.
6. **Engineer view:** `/route` explains recent decisions; `/route off` pins one model and `/route on` resumes; a receipt at the end of each task gives the model mix, cost, cache hit rate and an estimate (labelled) of the cost if pinned to configuration A. A `subtask` tool runs a piece of work in a fresh context from a written spec, routed by the same policy.

**Tiers (policy 1.3.0):** 1 = local qwen3:8b, thinking off; 2 = local qwen3:8b, thinking medium; 3 = Gemini 3.5 Flash Lite, thinking medium. Prices are notional (nothing here is billed; KNOWN_GAPS.md).

**What happened on the five held-out tasks** (RESULTS.md, generated from `runs/heldout/`): A resolved 1 of 5, B 0, Best 0. In 4 of 5 Best runs a step-down to the local model ended the run (FAILURES.md U4–U6). MEMO.md recommends not turning routing on until four fixes are made.

## Versions (recorded 12 Dec 2026)
- Pi: `pi --version` → **1.8.0** (`@earendil-works/pi-coding-agent`), installed in each task container with `npm install -g --ignore-scripts @earendil-works/pi-coding-agent@1.8.0`.
- Harbor: `harbor --version` → **0.28.0** (`uv tool install --python 3.12 harbor`).
- Agent adapter: `harbor_ext/routed_pi.py:RoutedPi`, a subclass of Harbor's built-in `pi` adapter (`harbor/agents/installed/pi.py`). It adds the three configurations, uploads the plugin into the task container, and installs Node 22 from a tarball on the host (`dev/cache/`, git-ignored) instead of cloning nvm.
- Ollama 0.40.21, serving `qwen3-8b-16k` (qwen3:8b with a 16k context). Docker 29.6.2. SWE-rebench images run under x86 emulation on an arm64 Mac.

## Install the plugin into Pi (one command)
```bash
scripts/install.sh            # copies plugin/ into ~/.pi/agent/extensions/routed-harness and writes models.json
GEMINI_API_KEY=... pi --provider routed --model auto
```
To install somewhere else, give a different Pi agent directory: `scripts/install.sh /path/to/agent-dir`. Inside Pi, use `/route`, `/route off`, `/route on` and `/route receipt`. Start with `ROUTED_OFF=1` to begin with routing off.

## Run a configuration through Harbor on task ids (one command)
```bash
scripts/run_config.sh best HELDOUT.md      # or A, B; or list ids instead of a file
```
- **A:** Pi pinned to tier 3 (`google/gemini-3.5-flash-lite`), no plugin.
- **B:** Pi pinned to tier 1 (local qwen3:8b, thinking off), no plugin.
- **best:** Pi with this plugin, on the model `routed/auto`.

Every configuration is capped at 40 model turns (`MAX_TURNS`, default 40) because of free-tier quota. A and Best run with a request throttle (12 requests and 120,000 estimated input tokens per minute) and extra retries, to stay inside Gemini's free-tier limits.

Results go to `runs/heldout/<config>-<id>/`. Each trial folder holds the test report (`verifier/report.json`), the usage Pi reported (`result.json`, `agent/pi/sessions/`) and, for Best, the decision records and receipt (`agent/routed/decisions-*.jsonl`, `receipt-*.json`). The script loads `.env` for `GEMINI_API_KEY` (template in `.env.example`). Ollama must be running on the host, because the containers reach it at `host.docker.internal:11434`.

Build the results table: `python3 scripts/results.py --copy-traces` (writes RESULTS.md and copies Best's records to `traces/heldout/`).

Tests: `node --test plugin/tests/core.test.ts` (Node 22.19 or later; 12 tests).

## Layout
| Path | Purpose |
|---|---|
| plugin/index.ts | Connects the plugin to Pi: virtual model `routed/auto`, decision records, `subtask` tool, `/route`, receipt |
| plugin/src/core.ts | Policy check, features, the two engines, switch-cost estimate, `decide()` |
| plugin/policy.json | The policy the code reads (version 1.3.0); POLICY.md is the same policy in plain words |
| plugin/tests/core.test.ts | Unit tests: floors, fail-closed policy check, switch-cost example, compaction, step-up/down, thrash fix, context fit, off switch, Arch-Router parsing |
| harbor_ext/ | The Harbor agent (`routed_pi.py`: RoutedPi, throttle and retry settings) and `models_config.py` (models.json for Pi) |
| scripts/ | install.sh, run_config.sh, results.py, explain_record.py |
| DESIGN.md, POLICY.md | Design (incl. switch-cost model and break-even) and policy |
| HELDOUT.md | The shared held-out task ids, unchanged |
| runs/heldout | Harbor output for every held-out run; runs/heldout-* keep runs lost to network or quota, and superseded runs |
| runs/tuning | Tuning runs (only on olofk__fusesoc-724) |
| traces/ | Best decision records (`heldout/`), the engine swap test (`engine-swap/`), the runaway call evidence (`runaway-tier2/`) |
| RESULTS.md, FAILURES.md, CLAIMS.md, KNOWN_GAPS.md, MEMO.md | Final write-up |
| PREDICTIONS.md, interim/ | Interim submission (unchanged since the interim) |

## Credits, and what is mine
- **Mine:** everything in `plugin/`, `harbor_ext/` and `scripts/`: the routing plugin, policy, switch-cost model, decision records, `/route` and receipt, the Harbor agent with its install, throttle and retry settings, the results and explainer scripts, and all documents. Written with an AI coding assistant (Claude Code) under my direction; the git history shows each change.
- **Pi** (`@earendil-works/pi-coding-agent`): used as installed, not copied into this repo. The virtual-model and extension APIs follow Pi's documentation.
- **Harbor:** `RoutedPi` subclasses Harbor's `Pi` adapter and reuses its trajectory parsing, log filter (`_PI_LOG_FILTER`) and max-turns extension (`_write_max_turns_extension`, used for the 40-turn cap). The shell command in `RoutedPi.run` follows the shape of `Pi.run`.
- **Node.js** 22.24.0 (linux-x64 tarball from nodejs.org) is uploaded into each task container; it is not in the repo.
- **Arch-Router-1.5B** (katanemo/Arch-Router-1.5B.gguf, Q4_K_M) is the optional second engine. Katanemo Models are licensed under the DigitalOcean Community License, Copyright 2026 DigitalOcean, LLC. All Rights Reserved. Built with DigitalOcean. Used for non-commercial coursework; the model file is not redistributed. Its route prompt follows the format on the model card.
- No code from pi-jev-router is used.
