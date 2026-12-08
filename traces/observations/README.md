# Observation 1: thinking blocks across a model switch in Pi 1.8.0 (9 Dec 2026)

**Setup.** Pi 1.8.0 (`@earendil-works/pi-coding-agent`, image `routed-harness-pi:1.8.0`, Node 22.23.5) in Docker; local Ollama on the host serving `qwen3:8b` and `qwen3:1.7b` through its OpenAI-compatible endpoint, both declared `reasoning: true` in `dev/observe/models.json`. A logging proxy (`dev/observe/proxy.py`) sat between Pi and Ollama and wrote every raw request and response to `thinking-switch-20261209.jsonl`. Script: `dev/observe/run_thinking_switch.sh`. Pi ran with `--no-tools --no-extensions --no-skills --no-context-files`, thinking `medium`, one session continued with `-c` across three invocations. Session files: `sessions-20261209-010654/`.

| Call | `--model` | Prompt | Answer |
|---|---|---|---|
| 1 | qwen3:8b | What is 17 times 23? | 391 |
| 2 | qwen3:1.7b | Add 5 to your last answer. | 396 |
| 3 | qwen3:8b | Subtract 2 from your last answer. | 394 |

**What the requests contained** (from the proxy log):
1. Call 2 (to qwen3:1.7b) carried the earlier assistant turn as `"391"` with **no `reasoning` field**: qwen3:8b's thinking was not sent to the new model.
2. Call 3 (back to qwen3:8b) carried qwen3:8b's own earlier turn **with its `reasoning` field restored** ("Okay, let's calculate 17 times 23 …"), and qwen3:1.7b's turn `"396"` without reasoning.
3. Each request's `model` field was the model named for that call: the change took effect at the next LLM call (tested across separate `pi -p -c` invocations; not yet tested for a change made by an extension mid-run).
4. The system prompt was identical on all three calls (1,538 characters), so the prefix was stable.
5. Ollama reported `usage.prompt_tokens_details.cached_tokens: 0` on every call, although prompt processing took 2,288 ms on call 1 and 501 ms on call 2 (a different model, so not a cache hit) and 2,398 ms on call 3. The local endpoint never reports cached tokens.

**Conclusions used elsewhere.**
- Pi keeps each model's thinking and sends it only back to the same model; a switch drops the previous model's reasoning from what the new model sees, and switching back restores it. (DESIGN.md §6; world description.)
- A usage meter or trace that relies on `cached_tokens` reads zero for every local call in my pool, whatever the real reuse. (I4; PREDICTIONS.md I4; KNOWN_GAPS.md.)
- Requirement 9 is answered for CLI-level switches only; the mid-run extension test is still to do.
