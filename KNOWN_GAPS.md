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
- 2026-12-09: Scenario actions cannot call a composed component's own actions (component.action and nine other spellings were refused as effect_unknown by Import & check). The scenarios' levers are therefore the two built-in gates (routing off, premium freeze); the real fixes (point the plugin at the renamed policy key, change the usage format, undo the Pi build) are named by the responder in the finding, not executed. fixed weight is 0 in every rubric.
