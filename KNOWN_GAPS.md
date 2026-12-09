# Known gaps

Keep a running list. A gap that grading finds and this file does not disclose caps every row at 3.

- (date) gap description, how I found it, impact

## Standing checks (fill in as I learn)
- [ ] Contamination: training cutoff of each pool model vs creation dates of the held-out tasks. A model whose cutoff is later than a task's date may have seen it. Note which models are affected and by how much.
- [ ] Tuning/held-out overlap: tasks I tuned on (tuning_tasks.txt) vs HELDOUT.md. List any overlap and drop it from my tuning evidence.
- [ ] Run-to-run noise: how many samples per task (harbor -k) I used, and what that does to the claims.

## Interim world (Sim Hours)
- 2026-12-09: In the Copperline world (v1.2.0) the pool is OpenRouter (hosted tiers) plus the team's Ollama host, but every simulated call goes to the OpenRouter connection; the Ollama host carries no simulated traffic. Found when wiring the library router (software/model-router@1.0.0) to two providers: it has one request port, so the simulator sent every call to both, the second provider rejected the unknown model names, and the run stopped. Impact: no incident can show a cross-provider switch inside the simulation; cross-provider behaviour is described in the world text, not simulated.
- 2026-12-09: Local models cost $0 per token, so the brief's "most expensive at least 3x the cheapest" rule and cost per passed task need a notional price for qwen3:8b. That price is an ASSUMPTION, not given by the brief (see CLAIMS.md when written); question raised with Yabebal.
- 2026-12-09: Until the 9 Dec platform update, scenario actions could not call a composed component's own actions and no check could read its state, so Admission failed with no_symptom_checks. The update added component_state checks and component.act effects; every incident now has a fix check on its root-cause component, and I2 and I4 have real fixes (set_plugin_field, pin_api_version). I1 and I3 have no in-world fix: their checks watch the symptom only, and fixed weight is 0.
- 2026-12-09: In the simulation the provider component labels the endpoint change as an API version (v1, v2; its log says "API v2 is now the default version for this account"). OpenRouter has no pinnable versions; in I4, v1 stands for the Anthropic-style Messages endpoint and v2 for Chat Completions.
- 2026-12-09: Cache read price for Claude Sonnet: Prompt caching prices A says 0.05x on Sonnet 5.5; OpenRouter's prompt-caching page says 0.1x for Anthropic reads. The plugin will price reads from OpenRouter-reported usage and cost; the world text says "a tenth of input or less". Impact: switch-cost estimates for tier 3 may be off by up to 2x on the read side until checked against real usage.
- 2026-12-09: PREDICTIONS.md was written from the design (DESIGN.md 0.1) before any plugin code or tuning run existed.
- 2026-12-09: Engine C (Arch-Router-1.5B) is under the Katanemo/DigitalOcean Community License: non-commercial use only without a separate licence. Fine for this coursework; Copperline adopting it commercially would need a licence from DigitalOcean. Its output is a route name, not a calibrated probability, so the engine's "confidence" is derived and unproven.
- 2026-12-09: Admission requires that the oracle repairs the incident (fix checks pass after the perfect solve). The library components offer no repair for I1 (fallback ignores the floor) or I3 (Pi prefix change), so those two cannot be admitted as written; they stay in the repo as written work and are not counted. I5 was added so three incidents can be admitted.
