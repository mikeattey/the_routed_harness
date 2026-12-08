# Known gaps

Keep a running list. A gap that grading finds and this file does not disclose caps every row at 3.

- (date) gap description, how I found it, impact

## Standing checks (fill in as I learn)
- [ ] Contamination: training cutoff of each pool model vs creation dates of the held-out tasks. A model whose cutoff is later than a task's date may have seen it. Note which models are affected and by how much.
- [ ] Tuning/held-out overlap: tasks I tuned on (tuning_tasks.txt) vs HELDOUT.md. List any overlap and drop it from my tuning evidence.
- [ ] Run-to-run noise: how many samples per task (harbor -k) I used, and what that does to the claims.

## Interim world (Sim Hours)
- 2026-12-09: In the Copperline world (v1.1.0) OpenRouter is shown as the second provider, but every simulated call goes to the Anthropic connection. Found when wiring the library router (software/model-router@1.0.0) to two providers: it has one request port, so the simulator sent every call to both, OpenRouter rejected the unknown model names, and the run stopped. Impact: no incident can show a cross-provider switch inside the simulation; cross-provider behaviour (e.g. OpenAI's 128-token rounding of cached counts) is described in the world text, not simulated.
