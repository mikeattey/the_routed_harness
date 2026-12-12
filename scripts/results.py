#!/usr/bin/env python3
"""Build RESULTS.md from the Harbor run files. Every figure comes from a file under runs/.

Usage: python3 scripts/results.py [--runs runs/heldout] [--out RESULTS.md] [--copy-traces]

For every held-out id (HELDOUT.md) and configuration (A, B, best) it reads the newest trial in
runs/heldout/<config>-<id>/:
  - verifier/report.json      -> resolved, fail_to_pass_ok, pass_to_pass_ok, and the per-test
                                 statuses, counted as partial credit (target tests passed, existing tests kept)
  - result.json               -> exception, agent time
  - agent/pi/sessions/*.jsonl -> per-call usage (input, cache read, output) and model
  - agent/routed/*.jsonl      -> (best only) decisions, switches, model_matches_decision, estimate errors
Cost is recomputed from per-call usage at plugin/policy.json prices (all NOTIONAL), the same
formula as costOfUsage() in plugin/src/core.ts, so all three configurations are priced alike.
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import re
import shutil
import statistics

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIGS = ["A", "B", "best"]


def heldout_ids() -> list[str]:
    text = open(os.path.join(ROOT, "HELDOUT.md")).read()
    seen: list[str] = []
    for m in re.findall(r"[A-Za-z0-9_.-]+__[A-Za-z0-9_.-]+", text):
        if m not in seen:
            seen.append(m)
    return seen


def load_prices() -> dict:
    return json.load(open(os.path.join(ROOT, "plugin", "policy.json")))["prices_usd_per_million_tokens"]


def cost(prices: dict, key: str, u: dict) -> float:
    p = prices.get(key)
    if not p:
        return 0.0
    return (u.get("input", 0) * p["input"] + u.get("cacheRead", 0) * p["cache_read"]
            + u.get("cacheWrite", 0) * p["cache_write"] + u.get("output", 0) * p["output"]) / 1e6


def newest_trial(job_dir: str) -> str | None:
    trials = [d for d in glob.glob(os.path.join(job_dir, "*")) if os.path.isdir(d)]
    return max(trials, key=os.path.getmtime) if trials else None


def read_trial(trial: str, prices: dict) -> dict:
    r: dict = {"trial": os.path.relpath(trial, ROOT)}
    res = json.load(open(os.path.join(trial, "result.json")))
    exc = res.get("exception_info")
    r["exception"] = (exc.get("exception_type") or str(exc)[:60]) if isinstance(exc, dict) else (str(exc)[:60] if exc else None)
    ae = res.get("agent_execution") or {}
    if ae.get("started_at") and ae.get("finished_at"):
        from datetime import datetime
        f = lambda s: datetime.fromisoformat(s.replace("Z", "+00:00"))
        r["agent_min"] = round((f(ae["finished_at"]) - f(ae["started_at"])).total_seconds() / 60, 1)
    rep = os.path.join(trial, "verifier", "report.json")
    if os.path.exists(rep):
        v = json.load(open(rep))
        r["resolved"] = bool(v.get("resolved"))
        r["f2p_ok"], r["p2p_ok"] = v.get("fail_to_pass_ok"), v.get("pass_to_pass_ok")
        # Partial credit: how many of the task's target tests (fail_to_pass) now pass, and how many
        # of the existing tests (pass_to_pass) still pass. Secondary signal; "resolved" stays the outcome.
        for k, name in (("fail_to_pass", "f2p"), ("pass_to_pass", "p2p")):
            tests = v.get(k) if isinstance(v.get(k), dict) else {}
            r[f"{name}_passed"] = sum(1 for st in tests.values() if st == "PASSED")
            r[f"{name}_total"] = len(tests)
    else:
        rw = (res.get("verifier_result") or {}).get("rewards", {}).get("reward")
        r["resolved"] = rw == 1.0 if rw is not None else None
    calls = inp = cr = out = errors = 0
    c = 0.0
    mix: dict[str, int] = {}
    for sf in glob.glob(os.path.join(trial, "agent", "pi", "sessions", "*.jsonl")):
        for line in open(sf):
            e = json.loads(line)
            m = e.get("message") or {}
            if m.get("role") != "assistant":
                continue
            u = m.get("usage") or {}
            key = f"{m.get('provider')}/{m.get('model')}"
            calls += 1
            inp += u.get("input", 0); cr += u.get("cacheRead", 0); out += u.get("output", 0)
            c += cost(prices, key, u)
            mix[key] = mix.get(key, 0) + 1
            if m.get("stopReason") == "error":
                errors += 1
    r.update(calls=calls, input=inp, cache_read=cr, output=out, cost=c, mix=mix, provider_errors=errors)
    dec = glob.glob(os.path.join(trial, "agent", "routed", "decisions-*.jsonl"))
    if dec:
        recs = [json.loads(l) for f in dec for l in open(f)]
        d = [x for x in recs if x.get("type") == "decision"]
        r["decisions"] = len(d)
        r["switches"] = sum(1 for x in d if x.get("switched"))
        acted = [x for x in d if x.get("actual")]
        r["matches"] = f"{sum(1 for x in acted if x['actual'].get('model_matches_decision'))}/{len(acted)}"
        errs = [abs(x["actual"]["estimate_error_usd"]) for x in acted if x["actual"].get("estimate_error_usd") is not None]
        r["est_err_median"] = statistics.median(errs) if errs else None
        rules: dict[str, int] = {}
        for x in d:
            k = x["policy"]["rule_fired"]
            rules[k] = rules.get(k, 0) + 1
        r["rules"] = rules
        r["subtasks"] = sum(1 for x in d if x.get("level") == "subtask")
        r["trace_files"] = [os.path.relpath(f, ROOT) for f in dec]
    rc = sorted(glob.glob(os.path.join(trial, "agent", "routed", "receipt-*.json")))
    if rc:
        rec = json.load(open(rc[-1]))  # the plugin's own end-of-task receipt
        r["receipt"] = {k: rec.get(k) for k in ("calls", "switches", "cost_usd_at_policy_prices", "cache_hit_rate",
                                                 "estimated_cost_if_pinned_to_A_usd", "estimate_label")}
        r["receipt_file"] = os.path.relpath(rc[-1], ROOT)
    return r


def short(key: str) -> str:
    return "qwen" if "qwen" in key else ("gemini" if "gemini" in key else ("nemotron" if "nemotron" in key else key))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", default=os.path.join(ROOT, "runs", "heldout"))
    ap.add_argument("--out", default=os.path.join(ROOT, "RESULTS.md"))
    ap.add_argument("--ids", nargs="*", help="task ids (default: HELDOUT.md)")
    ap.add_argument("--copy-traces", action="store_true", help="copy Best decision records into traces/heldout/<id>/")
    a = ap.parse_args()
    prices = load_prices()
    ids = a.ids or heldout_ids()
    rows: dict[tuple[str, str], dict | None] = {}
    for cfg in CONFIGS:
        for i in ids:
            t = newest_trial(os.path.join(a.runs, f"{cfg}-{i}"))
            rows[(cfg, i)] = read_trial(t, prices) if t and os.path.exists(os.path.join(t, "result.json")) else None
            if a.copy_traces and cfg == "best" and rows[(cfg, i)]:
                dst = os.path.join(ROOT, "traces", "heldout", i)
                os.makedirs(dst, exist_ok=True)
                for f in glob.glob(os.path.join(t, "agent", "routed", "*")):
                    shutil.copy2(f, dst)

    L = ["# Results (held-out tasks)", "",
         "Generated by `scripts/results.py` from `runs/heldout/`. Do not edit by hand. One sample per task and configuration.",
         "Costs are **notional**: no model here bills us. They are recomputed from each call's reported usage at `plugin/policy.json` prices (KNOWN_GAPS.md).",
         "A = Gemini 3.5 Flash Lite only; B = local qwen3:8b, thinking off; best = the routed plugin.", "",
         "| Config | Task | Resolved | Target tests passed (fail→pass) | Existing tests kept (pass→pass) | Calls | Input / cache read / output tokens | Cost (notional $) | Model mix | Switches | Model as decided | Agent min | Run file |",
         "|---|---|---|---|---|---|---|---|---|---|---|---|---|"]
    summary = {}
    for cfg in CONFIGS:
        passed = cost_sum = ran = f2p_p = f2p_t = broke = 0
        for i in ids:
            r = rows[(cfg, i)]
            if r is None:
                L.append(f"| {cfg} | {i} | not run | | | | | | | | | | none |")
                continue
            ran += 1
            passed += 1 if r.get("resolved") else 0
            cost_sum += r["cost"]
            if "f2p_total" in r:
                f2p_p += r["f2p_passed"]; f2p_t += r["f2p_total"]
                broke += 1 if r["p2p_passed"] < r["p2p_total"] else 0
            res = {True: "**yes**", False: "no", None: "no result"}[r.get("resolved")]
            if r.get("exception"):
                res += f" ({r['exception']})"
            f2p = f"{r['f2p_passed']}/{r['f2p_total']}" if "f2p_total" in r else "no report"
            p2p = f"{r['p2p_passed']}/{r['p2p_total']}" if "p2p_total" in r else "no report"
            mix = ", ".join(f"{short(k)} {v}" for k, v in sorted(r["mix"].items())) or "none"
            if r["provider_errors"]:
                mix += f"; {r['provider_errors']} provider error(s)"
            L.append(f"| {cfg} | {i} | {res} | {f2p} | {p2p} | {r['calls']} | {r['input']:,} / {r['cache_read']:,} / {r['output']:,} | "
                     f"{r['cost']:.4f} | {mix} | {r.get('switches', '')} | {r.get('matches', '')} | {r.get('agent_min', '')} | `{r['trial']}` |")
        summary[cfg] = (ran, passed, cost_sum, f2p_p, f2p_t, broke)
    L += ["", "| Config | Tasks run | Resolved | Target tests passed, all tasks (partial credit) | Runs that broke an existing test | Total cost (notional $) | Cost per resolved task |",
          "|---|---|---|---|---|---|---|"]
    for cfg, (ran, passed, c, fp_, ft_, br) in summary.items():
        L.append(f"| {cfg} | {ran}/{len(ids)} | {passed}/{len(ids)} | {fp_}/{ft_} | {br}/{ran} | {c:.4f} | "
                 f"{(f'{c / passed:.4f}' if passed else 'n/a (none resolved)')} |")
    L += ["", "Partial credit is a secondary signal, not the benchmark outcome: target tests differ in difficulty, and "
          "passing some of them is not a fix. It is read from the same `verifier/report.json` files as Resolved."]

    worse = []
    for i in ids:
        ra, rb = rows[("A", i)], rows[("best", i)]
        if not ra or not rb:
            continue
        if ra.get("resolved") and not rb.get("resolved"):
            worse.append(f"- {i}: A resolved it, Best did not.")
        elif (not ra.get("resolved") and not rb.get("resolved") and "f2p_total" in ra and "f2p_total" in rb
              and rb["f2p_passed"] < ra["f2p_passed"]):
            worse.append(f"- {i}: neither resolved, but Best passed fewer target tests than A "
                         f"({rb['f2p_passed']}/{rb['f2p_total']} vs {ra['f2p_passed']}/{ra['f2p_total']}).")
        elif ra.get("resolved") == rb.get("resolved") and rb["cost"] > ra["cost"]:
            worse.append(f"- {i}: same outcome, but Best cost more than A ({rb['cost']:.4f} vs {ra['cost']:.4f}).")
    L += ["", "## Where Best did worse than A", ""] + (worse or ["- None found in these runs."])
    L += ["", "## Best: the plugin's receipts", "",
          "From each Best run's `agent/routed/receipt-*.json`, written by the plugin at the end of the task. "
          "\"Pinned-A estimate\" is the plugin's ESTIMATE of the same token counts priced on configuration A's model; "
          "\"A actual\" is the real A run on the same task (different tokens, different path).", "",
          "| Task | Calls | Switches | Sub-tasks | Cache hit rate | Best cost (notional $) | Pinned-A estimate ($) | Best vs estimate | A actual ($) | Receipt |",
          "|---|---|---|---|---|---|---|---|---|---|"]
    for i in ids:
        r = rows[("best", i)]
        if not r or not r.get("receipt"):
            L.append(f"| {i} | | | | | | | | | none |"); continue
        rc_ = r["receipt"]; ra = rows[("A", i)]
        est = rc_.get("estimated_cost_if_pinned_to_A_usd") or 0; bc = rc_.get("cost_usd_at_policy_prices") or 0
        vs = (f"{(bc - est) / est * 100:+.0f}%" if est else "n/a")
        a_cost = f"{ra['cost']:.4f}" if ra else "not run"
        L.append(f"| {i} | {rc_.get('calls')} | {rc_.get('switches')} | {r.get('subtasks', 0)} | {rc_.get('cache_hit_rate', 0):.0%} | "
                 f"{bc:.4f} | {est:.4f} | {vs} | {a_cost} | `{r['receipt_file']}` |")
    L += ["", "## Best: rules fired, per task", ""]
    for i in ids:
        r = rows[("best", i)]
        if r and r.get("rules"):
            err = f"${r['est_err_median']:.6f}" if r.get("est_err_median") is not None else "n/a"
            L.append(f"- {i}: " + ", ".join(f"{k} {v}" for k, v in sorted(r["rules"].items(), key=lambda kv: -kv[1]))
                     + f"; sub-tasks {r['subtasks']}; median |estimate error| {err}")
    open(a.out, "w").write("\n".join(L) + "\n")
    print(f"wrote {a.out}")


if __name__ == "__main__":
    main()
