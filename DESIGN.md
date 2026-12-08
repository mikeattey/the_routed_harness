# Design: routed-harness (draft 0.1, 9 Dec 2026)

Status: design only. No plugin code exists yet; this is what the code will implement by Saturday. Items marked TBD are not decided or not measured.

## 1. Pool and tiers

| Tier | Model | Provider | Effort | Price (input / output) |
|---|---|---|---|---|
| 1 | qwen3:8b | local Ollama (in the dev container's host) | thinking off | notional (ASSUMPTION, see KNOWN_GAPS.md) |
| 2 | qwen3:8b | local Ollama | thinking on | notional, same as tier 1 per token |
| 3 | Claude Sonnet (exact id TBD) | Anthropic via OpenRouter | default | OpenRouter price sheet, read at run start |

Tiers 1 and 2 differ in reasoning effort, not model, so a 1 <-> 2 step does not change which cache the next call can read. Tier 3 is the only billed tier and the only one with a billed prompt cache.

## 2. Engines and their shared interface

`suggest(features) -> {tier, effort, confidence (0..1), reason}`. An engine only advises; the policy layer decides.

- **Engine R (rules, no LLM).** Session features: path of the files in play (payments/, auth/), sub-task kind (review, plan, edit, summarise), failed commands in the last N calls, failing tests, same file region edited repeatedly, turns without progress, prefix size.
- **Engine C (Arch-Router-1.5B on Ollama).** Katanemo's open-weight routing model, run locally. It is given one plain-language description per route, written from POLICY.md (for example "review or plan of a change under payments/ or auth/"), plus the recent conversation, and returns the best-matching route name; the plugin maps routes to tiers and turns the model's output score into a confidence. Fallback if it cannot run or its licence does not fit: qwen3:1.7b with a fixed prompt returning JSON. Same interface; swappable by one line in the policy file (`engine:`). Licence and model card to be checked before install.

Jev is not used (the existing pi-jev routers let the engine decide directly, which breaks policy-separate-from-engine).

## 3. Policy layer (POLICY.md, plugin/policy.yaml)

Applied after the engine, in this order: (1) floor clamp: review and plan sub-tasks and any change under payments/ or auth/ never go below tier 3, whatever the engine or the task text says; (2) step-up rules; (3) step-down rules; (4) no-switch rule from the switch-cost estimate; (5) cost ceiling per task. Every fallback after a provider error goes through the same clamp (incident I1 is the failure when it does not). The policy file is validated against a schema at load: an unknown or missing key stops the plugin and pins tier 3 (fail closed; incident I2 is the failure when it does not).

## 4. Levels of routing and the context each gets

| Level | When it decides | Context the work receives | What it costs |
|---|---|---|---|
| Per call | before each LLM call in a session (`before_provider_request`) | Pi's own context, untouched | a switch to or from tier 3 pays a cold prefix (below) |
| Sub-task | when work is handed to a fresh context (review, plan, summarise) | a written spec: goal, files and line ranges, constraints, what the parent already ruled out; not the full history | the spec's tokens only; always a cold cache, so the cheapest moment to choose a tier |

## 5. Switch-cost model (logged before every switch)

For the next call with a prefix of P tokens and the provider's input price p (per token):
- cache warm if the last call on that model was less than its cache lifetime ago (Anthropic via OpenRouter: 5 minutes by default);
- stay (warm) = P x p x r, with read multiplier r = 0.1 for Claude via OpenRouter;
- switch to a billed model = P x p' x w, with write multiplier w = 1.25 (5-minute cache) on the new model's price p';
- switch to the local tiers = notional price only, no billed cache.
The plugin logs both estimates; after the call it logs the provider-reported cached and uncached tokens (OpenRouter Chat Completions: `usage.prompt_tokens_details.cached_tokens`, `cache_write_tokens`) so the estimate can be checked. Rule: do not leave a warm tier-3 cache unless the engine's confidence is high and the session is likely to stay on the new tier long enough to repay the write. Cheap moments to switch: cold cache (idle > lifetime), right after a compaction, at the start of a sub-task.

## 6. What a switch loses, and compaction

- Pi drops another model's thinking blocks after a model switch and restores a model's own thinking when switching back (observed 9 Dec, traces/observations/README.md). So a switch away and back costs the new model the old reasoning, not the old model.
- Providers format tools and reasoning differently; the plugin does not rewrite them.
- Pi's compaction replaces history with a summary; the plugin treats it as a cache reset (stay estimate = cold) and does not add or reorder anything at the front of the request, because any byte changed near the front is a cache miss (incident I3).

## 7. Engineer control and records

`/route` explains the last decisions in plain words; an end-of-task receipt gives model mix, cost, cache hit rate and the estimated cost of staying pinned to configuration A's model (labelled estimate); `/route off` pins tier 3 and stops routing. Every decision is one JSONL line in traces/: engine inputs and output, rule fired, stay and switch estimates, reported usage, task outcome.

## 8. Does a model change take effect at the next LLM call?

Partly answered (requirement 9): across separate `pi -p -c` invocations, the request's `model` changed at the very next call (Observation 1, proxy log). Still to test: a change made by an extension in the middle of one run, with the same logging proxy showing which model served each call.
