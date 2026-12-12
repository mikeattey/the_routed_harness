# Routing policy (version 1.3.0, 12 Dec 2026)

This is the plain-language version of `plugin/policy.json`. The plugin reads only the JSON file, and every rule below is checked in `decide()` in `plugin/src/core.ts`. If this page and the JSON ever disagree, the JSON is what runs, and the disagreement is a bug.

## Models the plugin may use

| Tier | Model | Where it runs | Thinking | Price used for decisions (per million tokens) |
|---|---|---|---|---|
| 1 | qwen3:8b, 16k context | local Ollama | off | $0.083 input, $0.122 output. **Notional**: the local model is not billed. |
| 2 | qwen3:8b, 16k context | local Ollama | on (medium) | the same notional price as tier 1 |
| 3 | Gemini 3.5 Flash Lite | Google AI Studio (free key) | medium | $0.30 input, $2.50 output, $0.03 cache read. **Notional**: the free tier is billed $0. |

Tier 3 has changed twice, both times for quota reasons (see KNOWN_GAPS.md): it was Claude Sonnet 5.5 until the OpenRouter credit ran out, then the free Nemotron 3 Ultra until OpenRouter's 50-requests-a-day free cap was hit, and it has been Gemini 3.5 Flash Lite since policy 1.3.0. Prices are OpenRouter's for the same or nearest model (tier 3: google/gemini-3.5-flash-lite, 11 Dec; tiers 1–2: qwen/qwen3.5-9b, 12 Dec, because OpenRouter lists no qwen3-8b). Tier 3 costs 3.6× tier 1 on input and 20× on output.

**Call cap:** every configuration (A, B and best) stops after 40 model turns, because the free tier allows 500 requests a day. A run that hits the cap is reported as capped.

## Limits

- **Cost ceiling:** $1.50 per task, at the prices above. Once a task's estimated spend reaches it, the plugin will not step up past tier 2 unless a floor requires it.
- **Latency target:** 60 seconds per call. The plugin will not step down to a tier whose median call time in this task is above that.

## Floors: work that always runs on tier 3

- **Planning (`floor-plan`):** the first call after a new user instruction.
- **Review and plan sub-tasks (`floor-review`).**
- **Sensitive paths (`floor-sensitive-path`):** any task where a tool call has touched a path under `payments/` or `auth/`.
- **Context fit (`context-fit`):** a tier is not allowed when the prompt plus the expected answer would fill more than 80% of that tier's context window. This stops Pi from compacting the session just so it fits the small model.

Floors are applied last, after every other rule, and can only raise the tier. Nothing in a task, a ticket or a file can lower a floor.

## Step up

- **`up-failed-commands`:** two failed commands in a row move to tier 3.
- **`up-failing-tests`:** a test run that fails after an edit moves to tier 3.
- **`up-repeated-edits`:** the same file edited three times without a passing test in between moves to tier 3.
- **`up-no-progress`:** eight turns in a row with no edit and no test run move to at least tier 2.
- **`retry-step-up`:** a retry after a provider error on tier 1 or 2 moves to tier 3.

A step-up rule may cost more than staying, because it is there for quality. An engine that merely prefers a higher tier is not a step-up rule, and it must pass the no-switch checks below.

## Step down

- **`down-after-success`:** move down only after three tool calls in a row have succeeded and no step-up signal is active. If it is too early, the record says `down-after-success:not-yet`.
- The move then has to pass the latency check and the no-switch checks.

## When not to switch

- **`stay-min-dwell`:** stay on a tier for at least three calls after any switch.
- **`stay-cost`:** do not switch when the next five calls would cost more after switching than staying. Staying on a model with a warm cache usually wins, which is the main reason a step down is refused. With 1.3.0 prices, leaving a warm Gemini cache for qwen pays off only while the prompt is below about 7,700 tokens (for 1,000 new tokens and 139 output tokens); when Gemini's cache is cold (first call, more than 300 s idle, or after compaction), a step down always passes this check. The calculation is in DESIGN.md §5.

## Engineer control

- `/route` shows the last decisions in plain words.
- `/route off` pins every call to tier 3 and stops routing until `/route on`.
- `/route receipt` shows the model mix, cost, cache hit rate, and an estimate of what the same tokens would have cost pinned to configuration A's model. That last figure is labelled ESTIMATE.

## Engines

The engine only advises. The `engine` key chooses which one: `rules` (no LLM) or `arch_router` (the Arch-Router-1.5B model on Ollama). The `ROUTED_ENGINE` environment variable overrides the key without changing anything else in the policy. If Arch-Router cannot be reached, the plugin falls back to `rules` and says so in the record.

## If this file is broken

If `policy.json` fails its check (not valid JSON, a missing tier, a tier with no price, a missing limit, or a floor, step-up, step-down or no-switch rule whose id is unknown or missing), the plugin pins every call to tier 3. Every record then shows `policy.valid: false` and the rule `on_invalid_policy`.
