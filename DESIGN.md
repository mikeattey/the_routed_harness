# Design: routed-harness (plugin 1.0.0, policy 1.3.0, 12 Dec 2026)

Pi 1.8.0 (`pi --version`: 1.8.0) and Harbor 0.28.0 (`harbor --version`: 0.28.0). Code: `plugin/index.ts` connects the plugin to Pi; `plugin/src/core.ts` holds the logic, with no Pi imports, so it can be unit-tested.

## 1. Pool and tiers

| Tier | Model | Effort | Notional price per M tokens (in / out / cache read) |
|---|---|---|---|
| 1 | qwen3:8b with a 16k context, on local Ollama | thinking off | 0.083 / 0.122 / no cache |
| 2 | the same model | thinking medium | the same |
| 3 | `gemini-3.5-flash-lite` through a Google AI Studio free key | medium | 0.30 / 2.50 / 0.03 |

Every price is notional: none of these models bills us. The prices are OpenRouter's for the same or nearest model (qwen3.5-9b stands in for qwen3:8b). Tier 3 changed twice for quota reasons: Claude Sonnet 5.5 (HTTP 402, `runs/tuning/tune-best-1`), then Nemotron 3 Ultra free (OpenRouter's 50-requests-a-day cap, `runs/heldout-429/`), then Gemini 3.5 Flash Lite. Tiers 1 and 2 are the same model with different reasoning effort, so moving between them does not change which cache the next call reads.

## 2. Engines behind one interface

`Engine.suggest(features, text) -> {tier, thinking?, confidence, reason, engine}` (core.ts). An engine only advises; `decide()` applies the policy afterwards.

- **Rules (no LLM).** Uses session features taken from Pi's messages: failed commands in a row, a failing test after an edit, the same file edited again, turns without progress, successes in a row, sensitive paths touched, the last tools used, and an estimated prompt size.
- **Arch-Router-1.5B on Ollama.** Receives three plain-language routes (`hard_debugging` → 3, `code_edit` → 2, `simple_lookup` → 1) and the last user text. If the answer has no route, or the model does not respond within 15 seconds, it falls back to the rules engine and the record names the fallback.

Switching engines means changing `engine` in policy.json or setting `ROUTED_ENGINE`. No policy rule changes. The held-out runs use `rules`.

## 3. Policy layer (POLICY.md, `decide()`)

The order is fixed:
1. an invalid policy or `/route off` pins a tier;
2. floors and context fit are computed;
3. the engine's tier is taken;
4. step-up rules apply;
5. the cost ceiling applies;
6. step-down checks run (enough successes, and the target tier's latency);
7. no-switch checks run (dwell, then cost);
8. **floors are applied last** and can only raise the tier.

Only a step-up rule skips the no-switch checks. An engine that merely prefers a higher tier does not, because that caused thrash in tuning (§8). The policy check rejects unknown or missing rule ids, because `decide()` matches rules by id.

## 4. Routing levels and the context each gets

| Level | Where | What the model receives |
|---|---|---|
| Per call | `pi.registerVirtualModel({provider:"routed", id:"auto"}).route()` runs before every LLM request in the agent loop | Pi's own context, unchanged. The plugin only chooses the model and thinking level. |
| Sub-task | the `subtask` tool (kind: review, plan, summarise or explore) | a fresh context holding only a written spec: goal, context, constraints, what was already ruled out. The full spec text is stored in the trace record. |
| Direct | Pi's own requests outside the loop (such as a compaction summary) | sent to tier 3, which has the window for them; logged as `direct_call` |

The plugin never rewrites a request outside a sub-task.

## 5. Switch-cost model (`estimateTier`)

For a prompt of P tokens and expected output O (the mean output of earlier calls; 400 before the first):
- **Prompt size.** Before any usage has been reported, P = 1,390 (measured overhead of Pi's system prompt and tool definitions) + message characters ÷ 4. After that, P = the last reported prompt tokens + new characters ÷ 4.
- **Warm cache.** A tier is warm if it was last called less than its cache lifetime ago and after the last compaction (Gemini: 300 s, an assumption; Ollama: no cache priced).
- **Next call.** next = cached × read price + uncached × (write price if the provider caches, otherwise input price) + O × output price.
- **Horizon.** horizon = next + 4 × (P × steady rate + O × write rate + O × output price). The comparison runs over 5 calls, because a switch is only worth it if it pays back over the calls that follow.

Every decision record holds `estimate.stay`, `estimate.switch` (when the tier changes) and the reported usage after the call (`actual.usage`, `cost_usd_at_policy_prices`, `estimate_error_usd`), so each estimate can be checked against what happened. In practice, a step down from a warm tier 3 to qwen pays mainly on output: a Gemini cache read costs 0.03 against qwen's 0.083 uncached input, but Gemini output costs 2.50 against qwen's 0.122.

**Break-even (policy 1.3.0 prices, 5-call horizon).** Let Δ be the part of the prompt Gemini has not cached. Putting the prices into the formulas above (all in $ per million tokens):
- stay on a warm Gemini cache: 0.15·P + 0.27·Δ + 13.70·O
- switch to qwen (no cache priced): 0.415·P + 0.942·O

Switching to qwen is cheaper only while **P < (0.27·Δ + 12.758·O) ÷ 0.265**. For a typical call (Δ = 1,000 new tokens, O = 139) that is **about 7,700 prompt tokens**; above it, `stay-cost` refuses the step down. When Gemini's cache is **cold** (Δ = P: first call, more than 300 s since the last Gemini call, or after compaction) the inequality always holds, so a cold cache is always a moment where a step down is allowed on cost. Checked against held-out records:
- Best pyinfra-1679, call 4: P = 7,948, Δ = 3,459, O = 129 → break-even 9,735 tokens; the formulas give stay $0.003893 and switch $0.003420, the exact values in the record; the plugin switched (FAILURES.md U4).
- Best hermes-webui-330, call 4: P = 21,683, Δ = 13,599, O = 139 → break-even 20,548 tokens; stay $0.008828 as recorded; `stay-cost` refused the step down.

Gap: when `stay-cost` refuses a switch, the record keeps `estimate.switch: null`. `decide()` computes the switch estimate but only stores it when the tier changes (KNOWN_GAPS.md).

## 6. What a switch loses, and compaction

- **Provider cache.** The new model starts cold. Recorded as `what_switch_loses.provider_cache`.
- **Thinking blocks.** Pi drops thinking blocks written by another model after a switch (seen 9 Dec, `traces/observations`). Recorded as `thinking_blocks_dropped_by_pi`, with a count.
- **Speed.** In the tuning run, qwen calls under x86 emulation took 31–65 seconds against 2–9 seconds for Nemotron, the tier 3 at the time (`tune-best-2`, calls 4–6). The latency rule stops step-downs once qwen's median passes 60 seconds.
- **Compaction.** `session_compact` sets `compactedAt` and resets the prompt-size baseline, so every tier is treated as cold. A `compaction` record is written.

## 7. Engineer control and records

- `/route` explains the last decisions in plain words.
- `/route off` and `/route on` pin tier 3 or resume routing.
- `/route receipt`, and the receipt written when the agent finishes (`receipt-*.json`), give the model mix, cost at policy prices, cache hit rate, and the ESTIMATE of the same tokens priced on configuration A's model.
- Every decision is one JSONL line in `decisions-*.jsonl`, holding the engine's input and output, the rule fired, the rules considered, the floor, the chosen model, the stay and switch estimates, what the switch loses, and the reported usage. Harbor runs write these to `agent/routed/` inside each trial folder.

## 8. Does a model change take effect at the next LLM call?

Yes. Because routing is a virtual model, the choice is made inside the request itself rather than by changing settings for later. After each call, the `message_end` event's `model` and `provider` are compared with the decision (`actual.model_matches_decision`). In `runs/tuning/tune-best-2`, all 30 calls matched, including the switches at call 4 (tier 3 → 2) and call 7 (tier 2 → 3). The same check runs on every held-out Best call, and RESULTS.md reports the match rate.

**Tuning changes** (only the tuning task, `olofk__fusesoc-724`, was used):
- The first-call overhead of 1,390 tokens was added.
- The thrash fix was added: before it, call 7 moved back to tier 3 on weak engine advice after 3 calls on tier 2 and lost a warm cache.
- The Nemotron cache price was added, after the free variant reported cache reads.
- Policy 1.3.0 moved tier 3 to Gemini and capped every configuration at 40 model turns (free-tier quota).
