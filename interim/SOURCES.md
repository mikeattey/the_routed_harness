# Sources

For each mechanism the incidents rest on: where it is documented, by alias, or where I observed it. Full references at the end. "Own design" means the behaviour is a property of my plugin as written in DESIGN.md and POLICY.md, which is what the incident tests.

## By incident

| Incident | Mechanism | Source |
|---|---|---|
| I1 fallback-below-floor (plugin) | After a provider 429 the plugin retries on another model; if the fallback skips the floor clamp, review/plan sub-tasks land on the economy tier. | Own design (DESIGN.md §3: every fallback must pass the floor clamp). Floors that task text cannot lower: Week 1 brief, requirement 1. Rate limits on hosted keys and free tiers: OpenRouter limits (Gateway free-tier limits). |
| I2 floor-not-read (plugin) | The policy file is separate from the engine; renaming a key the plugin reads leaves the floor unset and the plugin falls back to its default tier. | Own design (DESIGN.md §3: schema-checked policy, fail closed). Policy separate from engine, in one readable file: Week 1 brief, requirement 1. |
| I3 prompt-prefix-churn (Pi) | Provider caches match only an identical prefix; a header that changes on every request at the top of the prompt makes every call a cache miss, billed at full input price (plus write cost on Anthropic models). | Prompt caching prices A (prefix match, read 0.1x, 5-minute write 1.25x, 1-hour write 2x); OpenRouter prompt caching (cache_control needed for Claude, read 0.1x, write 1.25x / 2x); Pi extensions (`before_provider_request` lets an extension rewrite the request; any byte changed near the front is a cache miss, per the Week 1 brief). |
| I4 usage-fields-renamed (provider) | The same cached-token count is reported under different field names on different endpoints; a meter that reads one name sees zero on the other and overstates spend. | OpenRouter usage accounting (Chat Completions: `usage.prompt_tokens_details.cached_tokens`, `cache_write_tokens`; Anthropic-style Messages names `cache_read_input_tokens` / `cache_creation_input_tokens`; usage always included); OpenRouter API versioning (single `v1`, no version pinning, breaking changes announced in the changelog); Prompt caching prices B (OpenAI reports `cached_tokens`, rounded down to a multiple of 128); **observed** (Observation 1): the local Ollama endpoint reports the same field as 0 on every call. |

## Behaviour of Pi relied on in the world and DESIGN.md

| Behaviour | Source |
|---|---|
| After a model switch Pi drops thinking blocks from a different model, and restores a model's own thinking when switching back | Pi docs (kickoff notes, 8 Dec); **observed** 9 Dec (Observation 1) |
| Compaction summaries omit thinking blocks; a compaction resets the cache | Pi docs; Week 1 brief, requirement 5 |
| An extension can change model and thinking level and register models | Pi extensions |

## Observed in my own runs

- **Observation 1 (9 Dec 2026), Pi 1.8.0 in Docker with local qwen3:8b and qwen3:1.7b:** after switching from qwen3:8b to qwen3:1.7b, Pi sent the earlier assistant turn without its `reasoning`; switching back to qwen3:8b restored qwen3:8b's own reasoning. Each call's `model` field changed at the very next call. Ollama's usage reported `prompt_tokens_details.cached_tokens: 0` on every call. Write-up: `traces/observations/README.md`; raw requests and responses: `traces/observations/thinking-switch-20261209.jsonl`; script: `dev/observe/run_thinking_switch.sh`.
- Used by: the world description (what a switch loses), I4 (the same cached-token field reads zero on part of the pool), DESIGN.md §6 and §8.

## Discrepancy noted

Prompt caching prices A gives a cache read of 0.05x on Sonnet 5.5 and Opus 5.5; OpenRouter's prompt-caching page states 0.1x for Anthropic reads. The world says "a tenth of input or less" for that reason; the plugin will price reads from what OpenRouter reports, and the difference is listed in KNOWN_GAPS.md.

## Full references

- **Prompt caching prices A:** Anthropic, *Prompt caching*, Claude developer documentation (as linked in the Week 1 brief; read via kickoff notes, 8 Dec 2026).
- **Prompt caching prices B:** OpenAI, *Prompt caching*, API documentation (as linked in the Week 1 brief; read via kickoff notes, 8 Dec 2026).
- **Pi extensions:** Pi, *Extension API* (model selection, thinking level, `before_provider_request`), @earendil-works/pi-coding-agent 1.8.0 documentation, as linked in the Week 1 brief.
- **OpenRouter prompt caching:** https://openrouter.ai/docs/features/prompt-caching (read 9 Dec 2026).
- **OpenRouter usage accounting:** https://openrouter.ai/docs/use-cases/usage-accounting (read 9 Dec 2026).
- **OpenRouter API versioning:** https://openrouter.ai/docs/api_reference/versioning.md (read 9 Dec 2026).
- **Gateway free-tier limits:** as named in the Week 1 brief (free-tier rate limits on hosted gateways). Not opened yet.
- **Week 1 brief:** TRP2 Week 1: The Routed Harness, tenx module page (read 9 Dec 2026); requirements 1, 3 and 5.
