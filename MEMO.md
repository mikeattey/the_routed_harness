# Memo: should we turn on per-call model routing for the coding agent?

To: VP Engineering · From: Michael · 12 Dec 2026 · DRAFT (figures marked ⟨RESULTS⟩ are filled in from RESULTS.md)

## Recommendation

**Do not turn it on.** In these tests the router made results worse, not cheaper. Keep every task on one model
for now. The routing code does what its policy says; the policy's step-down to the cheap local model is what
failed, in 4 of 5 tasks. Revisit only after four fixes, then run an opt-in pilot: (1) no step-down to the local
model during coding work, or only for read-only steps; (2) handle Google's rule that rejects a conversation once
another model has made tool calls in it; (3) an output cap and thinking off on the local model, with a latency
limit that works before a model has been measured; (4) a stronger top model (about $0.70 per task with Claude
Sonnet 5.5 at our token usage).

## What we tested

Three setups on five real bug-fix tasks from open-source projects (SWE-rebench, held out from tuning):
A = always the hosted model (Gemini 3.5 Flash Lite), B = always a free local model (qwen3 8B),
Best = the plugin choosing per call. One run each, capped at 40 model calls, on a laptop.

## What it saved and what it cost

- No setup fixed a task end to end (A ⟨RESULTS⟩, B 0/5, Best 0/5). The models were the cheapest available, so
  this test cannot say how the router does with strong models.
- **Best did worse than A.** It passed fewer target tests (0 of 34, against A's ⟨RESULTS⟩). In 4 of 5 tasks the
  run ended after the router moved to the local model: one call ran 31 minutes, the model quit early, or Google
  rejected the request when the router moved back.
- **No real saving.** Best looked cheaper on those four tasks only because the runs ended early. On the one task
  it finished normally, it cost more than A ($0.190 against $0.121, at list prices we assumed because nothing was billed).

## What engineers see

Nothing changes in how they work. The agent may change model between steps. `/route` explains the last
decisions in plain words (which model, why, what staying would have cost), and a receipt at the end of each
task lists models used, switches and estimated cost. Sensitive paths (payments/, auth/) always use the
strongest model.

## How to turn it off

- One session: type `/route off` (pins one model; `/route on` resumes).
- One machine: start Pi with `ROUTED_OFF=1`, or remove the `routed-harness` extension folder.
- Everyone: remove the extension from the shared Pi setup. Nothing else depends on it.

Details: RESULTS.md, CLAIMS.md, KNOWN_GAPS.md, FAILURES.md.
