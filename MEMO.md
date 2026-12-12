# Memo: should we turn on per-call model routing for the coding agent?

To: VP Engineering · From: Michael · 12 Dec 2026 · DRAFT (figures marked ⟨RESULTS⟩ are filled in from RESULTS.md)

## Recommendation

**Do not turn it on for everyone yet.** Run a two-week opt-in pilot after two fixes: a latency rule that also works before a model has been measured
(never route to a model whose recent calls broke the 60-second target) and an output cap on the cheap local
model. The routing itself works as designed; what these tests could not show is that it keeps answer quality,
and one cheap-model call cost 31 minutes.

## What we tested

Three setups on five real bug-fix tasks from open-source projects (SWE-rebench, held out from tuning):
A = always the hosted model (Gemini 3.5 Flash Lite), B = always a free local model (qwen3 8B),
Best = the plugin choosing per call. One run each, capped at 40 model calls, on a laptop.

## What it saved and what it cost

- No setup fixed a task end to end (A ⟨RESULTS⟩, B 0/5, Best ⟨RESULTS⟩). The models were the cheapest available;
  this is a limit of the test, not proof the plugin hurts quality.
- Partial progress (target tests passing): A ⟨RESULTS⟩, B 0/34, Best ⟨RESULTS⟩.
- Cost per task, at list prices we assumed because nothing was billed: A ⟨RESULTS⟩, Best ⟨RESULTS⟩.
  Savings per task are fractions of a cent at these model prices; with a premium model they would scale with its price.
- Plainly: **Best did worse than A.** It passed fewer target tests than A (0 of 34, against A's ⟨RESULTS⟩). Its lower cost on
  four tasks came from runs that ended early when the cheap model failed, not from savings. On the one task it
  finished normally, it cost more than A ($0.190 against $0.121).
- Time: Best was slower whenever it moved to the local model. Worst case, one call ran 31 minutes.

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
