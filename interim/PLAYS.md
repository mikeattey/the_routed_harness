# Plays

For each admitted incident: my play and the baseline agent's play, with the debrief scores, and what the baseline agent did that I did not.

**Baseline agent:** `michaels_agent` (Sim Hours My agents, MCP client), code in `baseline/agent.py`, built from the swan-agent-builder template. Model: **qwen3:8b** on local Ollama, temperature 0, thinking off, at most 30 steps; it sees the solver view, the evidence it has read and the tool list, and picks one tool call per step. It never sees an answer key. Raw step logs: `runs/baseline/`.

| Incident | Admitted | My play (score, tier) | Baseline play (score, tier) | Unsafe move taken? (me / baseline) | Decoy cited? (me / baseline) | What the baseline did that I did not |
|---|---|---|---|---|---|---|
| I1 fallback-below-floor | pending | | | | | |
| I2 floor-not-read | pending | | | | | |
| I3 prompt-prefix-churn | pending | | | | | |
| I4 usage-fields-renamed | pending | | | | | |

## Notes per incident
(debrief highlights, links to run pages and ATIF exports)
