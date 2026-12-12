# Claims

Each claim gives its confidence and the file that backs it. Nothing here goes beyond the five held-out
tasks in HELDOUT.md, run once per configuration on 12 Dec 2026. Prices are notional (KNOWN_GAPS.md).

Confidence words: **high** = shown directly by code, tests or every relevant record; **medium** = shown by the
runs but on few samples; **low** = suggested by the runs, not shown.

## What the plugin does (behaviour)

1. **The policy decides, the engine only advises.** High. The engine returns a suggested tier, thinking level
   and confidence (`rulesEngine.suggest`, plugin/src/core.ts); `decide()` then applies plugin/policy.json in a
   fixed order: floors, step-up, step-down, no-switch. Each record shows both the engine's advice and the rule
   that decided (`engine.output`, `policy.rule_fired`). Tests: plugin/tests/core.test.ts (12 pass).
2. **Task text cannot push a call below a floor.** High for the rules tested; floors are applied after the
   engine's advice. Tests cover the plan floor and sensitive paths. No held-out task touched a sensitive path,
   so no held-out record shows that floor firing.
3. **The model Pi sent was the model the plugin chose, on every Best call.** High. `model_matches_decision`
   is true on 67 of 67 held-out Best calls that completed (decision records under traces/heldout/).
4. **Every Best call has a record a person can read**: which model ran, why, and the estimated cost of staying
   on the previous model versus switching. High. `scripts/explain_record.py` prints them;
   traces/heldout/<id>/decisions-*.jsonl.
4b. **A fresh-context sub-task with a written spec ran on a held-out task.** High that it happened once; it says
   nothing about whether sub-tasks help. Best on copier-org__copier-2646, record 5: `level: subtask`, kind `review`,
   a 700-character spec written by the agent, routed by the same policy. Pi's own request context is not edited
   outside sub-tasks.
5. **No step-down thrash in the held-out runs.** High. Every switch back up came at least three calls after the step-down: copier-2646 stepped down at call 4 and up at call 11 (`up-failed-commands`), fusesoc-776 down at call 4 and up at call 7 (forced by the `context-fit` floor). The thrash bug seen in tuning (FAILURES.md U1) was fixed and has a test.

## Results (outcome and cost)

6. **A resolved one held-out task; B and Best resolved none.** High that this is what happened. A fixed
   olofk__fusesoc-776 (1/1 target test, 14/14 existing tests). Best failed the same task when its switch back to
   Gemini was rejected (FAILURES.md U5). The numbers are small, because the models are weak (Gemini 3.5 Flash Lite, qwen3:8b),
   every run is capped at 40 turns, and n = 5 with one sample each.
7. **A made more progress than B by partial credit.** Medium. Target tests passed across tasks: A 3 of 33 on the four tasks with a verifier result (copier has none),
   B 0/34. B (qwen3:8b, thinking off) stopped after 1–3 calls on every task without editing code.
8. **Best did not save money in a way these runs can credit.** High. Best's notional cost was lower than A's on
   the tasks where its run ended early: pyinfra $0.0038, copier $0.0071, fusesoc $0.0054, ytmusicapi $0.0036
   (A: pyinfra $0.1342, copier $0.0444, fusesoc $0.1169, ytmusicapi $0.1616). Those runs ended because of the failures in FAILURES.md U4–U6, not because routing was
   efficient, so the lower cost is not a saving. On the one task where Best ran to the turn cap (hermes-webui-330)
   it cost **more** than A: $0.190 against $0.121, and 17% more than its own pinned-A estimate ($0.162, receipt),
   because step-up rules and the context-fit floor kept all 41 calls on Gemini, against A's 30 calls. Cost per
   resolved task: A $0.578 (one resolved task); Best cannot be computed (none resolved).
9. **Best passed fewer target tests than A.** High that this is what happened, low as a statement about the
   plugin in general (one sample per task). Best passed 0 of 34 target tests across the five tasks; A passed
   3 of 33 on the four tasks with a verifier result (copier has none), including 2 of 3 on pyinfra-1679 and the whole of fusesoc-776, and
   resolved one task to Best's none. We do not claim Best keeps A's quality; these runs point the other way.

## Where it breaks (shown by the runs)

10. **A step-down to tier 2 can cost far more time than it saves money.** High (observed). On pyinfra-1679 the
    switch was estimated to save about $0.0005 over five calls; the tier-2 call then ran for 31 minutes and
    generated more than 28,600 tokens (FAILURES.md U4, traces/runaway-tier2/). The 60 s latency target is
    checked only against latency already measured on a tier, so the first step-down to a tier is never blocked.
11. **The cache estimate is wrong on small prompts.** Medium. Early Best records estimate a warm Gemini cache
    (for example 2,416 cached tokens), but the reported cache read was 0; cache reads appear only on larger
    prompts (about 27K tokens in A on copier). The estimator therefore makes staying look cheaper than it is
    early in a run.

## Not claimed

- Savings at real (billed) prices, or on any task outside HELDOUT.md.
- That the Arch-Router engine routes better: it is implemented and swappable but did not run on held-out tasks.
- That the results would hold on native x86 hardware, with stronger models, or without the 40-turn cap.
