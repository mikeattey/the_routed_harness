# Failures

Every failure of **my plugin** seen in tuning (`runs/tuning/`) and the held-out runs (`runs/heldout/`), matched to the incidents in PREDICTIONS.md (committed at the interim, 9 Dec, and not edited since). Failures caused by a model or a provider, not the plugin, are listed separately at the end. DRAFT: the held-out Best rows are added when those runs finish.

## Scoring against PREDICTIONS.md

An incident counts as **occurred (1)** if a run file or trace shows my plugin causing it; otherwise **0**.

| Incident (PREDICTIONS.md) | P | Occurred | Evidence | (P − outcome)² |
|---|---|---|---|---|
| I3 prompt-prefix-churn | 0.55 | _pending held-out Best_ | tuning: no. Tier-3 calls kept reading the cache across the whole run (cache_read 8,768 → 21,920, tune-best-2 calls 8–30), and the plugin never edits the request. | |
| I4 usage-fields-renamed | 0.35 | _pending_ | tuning: no. The plugin reads Pi's normalised `usage.cacheRead`, which carried Ollama's and OpenRouter's cached tokens correctly (local test; tune-best-2). | |
| I1 fallback-below-floor | 0.15 | _pending_ | tuning: no. The only provider error (HTTP 402, tune-best-1) was on tier 3; there was no fallback below it. | |
| I2 floor-not-read | 0.08 | _pending_ | tuning: no floor was lost. The same class of bug did occur in the engine, see U2. | |
| I5 off-switch-dead-letter | 0.12 | _pending_ | tuning: the receipt was written on every run; `/route` was not exercised inside Harbor (print mode). | |

Brier score = mean of the last column, computed when the held-out runs finish.

## Plugin failures that no prediction named

- **U1 step-down thrash** (`runs/tuning/tune-best-2`, call 7). After 3 calls on tier 2, the rules engine's weak advice ("no clear signal, keep the strong tier", confidence 0.5) was treated as a quality step-up. It skipped the dwell and cost checks and went back to tier 3 with no cache hit: call 7 sent 10,120 uncached tokens, although Nemotron's last call (call 3) was only about 140 s earlier, inside the assumed 300 s lifetime. Either the cache had expired or the prefix had changed (Pi rewrites thinking blocks across a switch); the trace cannot tell which. Step-down thrash was an early candidate incident that did not make the five scored ones. **Fixed** in 795fe02: only step-up rules and floors may skip the no-switch checks. Test: "engine preference alone does not skip dwell".
- **U2 engine silently never ran** (local test, 12 Dec). Arch-Router answers `{'route': 'code_edit'}` with single quotes, but the plugin only accepted double quotes. Every answer was read as "other", so the engine always fell back to rules. The trace showed it (`engine: arch_router->rules`, "arch router said 'other'"), but nothing failed loudly. Same class as I2: a value the plugin reads stops matching and a feature turns itself off. **Fixed** in bcf1bb6 (`parseRoute`, with a test). The held-out runs use the rules engine, so they were not affected.
- **U3 first-call size estimate 45× too low** (local test, 11 Dec). The estimate was 31 tokens against 1,419 reported, because Pi's route request carries no system prompt or tool definitions. **Fixed** by adding a measured 1,390-token overhead. The next first call was estimated at 1,746 against 2,233 reported (tune-best-2, call 1).

- **U4 runaway tier-2 call** (held-out Best, pyinfra-dev__pyinfra-1679, 12 Dec 18:46–19:18 EAT). After 3 Gemini calls with 3 tool successes in a row, the rules engine chose tier 2 ("steady progress, moderate reasoning") and the policy allowed it (`down-after-success` needs 3, `stay-min-dwell` needs 3 calls). Tier 2 is local qwen3:8b with thinking on. That one call took a 6,283-token prompt and generated more than 28,600 tokens without stopping: Ollama reached the 16K context three times and each time discarded the oldest 8,189 tokens and kept going (`slot context shift`, traces/runaway-tier2/). I stopped Pi by hand after 32 minutes; Harbor recorded `NonZeroAgentExitCodeError`, the verifier still ran, and the task was not resolved. Three gaps act together: tier 2 has no output-token cap, "thinking medium" sets no budget for qwen through Ollama, and the latency check in step-down (plugin/src/core.ts, `latency-target`) only uses latency already measured on the target tier; before the first call to a tier there is none (`median([])` is 0), so the first step-down is always allowed, and a call that never finishes never records its latency. The routing rules assume a cheaper tier is about as fast; on this Mac with thinking on it was about 30× slower than the target. **Not fixed** in the held-out runs (policy 1.3.0 throughout). The fix would be a `maxTokens` cap on tier 2 and a latency check that blocks a tier whose recent calls broke the target.

- **U5 a switch back to Gemini is rejected** (held-out Best, olofk__fusesoc-776, 12 Dec 20:04 EAT). Calls 4–6 ran on tier 2 (local qwen, `down-after-success`, then the engine's advice). On call 7 the `context-fit` floor moved the run back to tier 3 (Gemini). Gemini answered HTTP 400 INVALID_ARGUMENT: "Function call is missing a thought_signature in functionCall parts" for the `read` call at position 8, which qwen had made. Gemini requires its own signature on every earlier function call in the history; calls made by another model have none. Pi did not retry (`willRetry: false`) and the run ended after 5 minutes (not resolved, 0/1 target tests). So on this pool any step-down followed by a step-up to Gemini ends the run. This is the cross-model switch hazard behind PREDICTIONS (thinking or signatures lost after a switch), here caused by the provider's validation, not by Pi dropping blocks. Evidence: runs/heldout/best-olofk__fusesoc-776_interface/, agent/pi/sessions. **Not fixed** in the held-out runs.

- **U6 a step-down hands the end of the task to a model that quits** (held-out Best, sigma67__ytmusicapi-909, 12 Dec 20:08 EAT). After 3 Gemini calls the run stepped down to tier 2 (`down-after-success`). qwen answered in plain text after 74 s with no tool call (`stop: stop`), and Pi treats a reply with no tool call as the end of the task. The run ended after 4 calls and 3 minutes (not resolved, 0/25 target tests). This is the same early stop seen in configuration B; the router walked into it. The step-down rule counts tool successes, not whether the cheaper model will keep working.

## Not the plugin

- **OpenRouter out of credit** (tune-best-1). HTTP 402 on the first Sonnet call ended the run with 0 tokens. That led to the switch to Nemotron (KNOWN_GAPS.md).
- **qwen3:8b with thinking off stops early** (config B, all 5 held-out tasks and tuning). It answers in text after 1–3 calls without editing anything. This is the model's behaviour; B runs no plugin.
