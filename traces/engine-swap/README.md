# Engine swap check (12 Dec 2026, local, not a held-out run)

Same plugin and same rules as policy.json 1.2.0, with `ROUTED_ENGINE=arch_router` set in the environment.
**Test-only change:** tier 3 pointed at local qwen3-8b-16k (thinking high), so the run was free.
Task: a two-line `calc.py` with a wrong `add()`, in Pi 1.8.0 (routed-harness-pi image), print mode.

What it shows:
- The engine was swapped with no change to any policy rule: `engine.name` is `arch_router` on every record.
- Arch-Router's advice is overridden by policy rules applied after it:
  - call 1: `floor-plan` holds tier 3;
  - call 3: `up-failed-commands`;
  - calls 4 onward: `up-repeated-edits`;
  - from call 26: `context-fit`.
- Stopped by hand after 26 calls: the local model kept editing the same file in a loop.
- Before the parseRoute fix (bcf1bb6), every record read `arch_router->rules` ("arch router said 'other'"); see FAILURES.md U2.
