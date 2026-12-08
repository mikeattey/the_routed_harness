# Routing policy (version 0.1, 9 Dec 2026)

Readable by a non-engineer. The plugin reads the same rules from `plugin/policy.yaml`; if the two ever disagree, the file wins and that is a bug.

- **Allowed models:** tier 1 qwen3:8b with thinking off (local); tier 2 qwen3:8b with thinking on (local); tier 3 Claude Sonnet through OpenRouter.
- **Cost ceiling per task:** 0.40 notional units. When a task reaches it, no new call may go to tier 3 except floor work.
- **Latency target:** 20 seconds per call at the median.
- **Minimum tiers (floors):** review and plan sub-tasks, and any change under `payments/` or `auth/`, run on tier 3. Nothing written in a task, ticket or file can lower a floor. Fallbacks after a provider error obey the floor too.
- **Step up** one tier when, in the same task, two commands fail in a row, or a test run fails, or the same file region is edited three times without the tests changing.
- **Step down** one tier after three calls in a row with passing tests, and only when the cache of the current tier is cold or the task has just started a sub-task.
- **No switch** when the estimate says the next call would cost more after switching than staying (a warm cache on tier 3), unless a floor or a step-up rule requires it.
- **Off switch:** `/route off` pins every call to tier 3 and stops routing until `/route on`.
- **If this file cannot be read or has an unknown key,** the plugin pins tier 3 and says so in `/route`.
