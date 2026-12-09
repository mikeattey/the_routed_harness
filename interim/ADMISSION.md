# Admission results

Paste each scenario's automatic Admission check result from Sim Hours (Import & check).

| Scenario | Version | Admitted? | Date | Notes |
|---|---|---|---|---|
| I2 floor-not-read | 1.0.2 | **admitted** | 9 Dec 2026 | Admitted on world 1.5.0 (1.0.1 had been admitted on 1.4.0 earlier the same day). |
| I1 fallback-below-floor | 1.0.2 | failed | 9 Dec 2026 | `oracle_did_not_repair`: no action in the world repairs the fallback, so the fix check (router below_floor = 0) fails after the oracle run. Kept as written work. |
| I3 prompt-prefix-churn | 1.0.2 | pending | | Expected to fail like I1: no action repairs the Pi prefix change. |
| I4 usage-fields-renamed | 1.0.4 | **admitted** | 9 Dec 2026 | 1.0.3 failed `symptom_not_in_evidence`: the meter's cached-share metric and log read the same with and without the fault. 1.0.4 uses the provider status dashboard (shows api v2 instead of v1) as diagnostic evidence. |
| I5 off-switch-dead-letter | 1.0.0 | **admitted** | 9 Dec 2026 | Plugin control worker release fails on older commands; fix = roll back route-control, re-drive dead commands; fix check store_no_dead. |

## World
- v1.0.0 saved 8 Dec 2026 as draft `software/michael-abebe2-copperline-routing` v1.0.0 (written as `software/copperline-routing`; Sim Hours adds the handle)
- World hash: sha256:fa195463048e69be9c6c404e4cc5b535cd1ce58ea2df7ee00c139812322c93e4
- Healthy-day simulation (seed 7, 12 min): 0 provider 429s, 0 fallbacks, review/plan 100% on premium tier
- v1.1.0 saved 9 Dec 2026 (adds OpenRouter as second provider). Hash sha256:c65913c157e1df99714472cba89c82e89be4e9a48b55311010e828c88eea9670. All four scenarios pin 1.1.0.
- v1.2.0 saved 9 Dec 2026 (pool = OpenRouter + local Ollama, replacing Anthropic). Hash sha256:198b7dac473cf832f50c21c0a64cb179a855d2cf846fcf66f6a517b3937702ba. All four scenarios pin 1.2.0.
- v1.3.0 saved 9 Dec 2026 (pool = qwen3-8b local, tiers 1-2 by thinking off/on, + claude-sonnet-5-5 via OpenRouter, tier 3). Hash sha256:f80b77c03c86f03d41fde285e4bde90401756b099bc30d2c5d8a648bf3a48d1b. All four scenarios pin 1.3.0.
- v1.4.0 saved 9 Dec 2026 via the project page's Upload package (zip): adds route-control worker, route-commands queue, route-receipts outbox, routing-switch and premium-freeze gates, POLICY.md and runbook docs. Saved with the four scenarios as drafts (each 1.0.0).

## Admission log (what happened, 8-9 Dec 2026)
- 8 Dec night to 9 Dec ~13:00: MCP `scenario_check` returned `admission_busy`; project-page Check returned HTTP 504; the site was unreachable around 02:30. Nothing could be admitted.
- 9 Dec ~13:10: Admission ran again. I2 1.0.0 failed `no_symptom_checks` (no fix check to observe drift): until that day's platform update there was no check type for library (composed) components.
- 9 Dec: the updated authoring skill added `component_state` checks and `component.act` effects. Each incident got a fix check on its root-cause component; I2 and I4 got real fixes. I2 1.0.1 admitted.
- 9 Dec: I1 1.0.1 failed `oracle_did_not_repair`: Admission requires the perfect solve to repair the system, and no library action fixes a fallback that ignores the floor (I3 has the same limit). Decision: add I5, built on the plugin's control worker, which has built-in rollback and redrive actions.
- 9 Dec: added I5 on world 1.5.0 (command queue with retries, control release r1). Saving a new world version reset every scenario to "re-check needed"; all five re-saved against 1.5.0 and re-queued (queue ~45 min).
- 9 Dec ~16:48: queue barely moving (I4 #23 -> #22 in ~15 min; I5 #61; I2 #84). Asked staff on Slack. Staff reply: they are working on the queue and face compute capacity constraints from the volume of checks; an update within two hours on whether the submission deadline will be extended.
- 9 Dec ~17:10: I2 1.0.2 and I5 1.0.0 admitted (2 of 3). I4 1.0.3 failed symptom_not_in_evidence; fixed in 1.0.4.
- 9 Dec ~18:20: I4 1.0.4 admitted. Project checklist all green: 3 of 3 admitted, 3 sealed halves complete; Submit enabled.
