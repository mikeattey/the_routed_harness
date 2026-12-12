#!/usr/bin/env python3
"""Explain decision records in plain words: which model ran, why, what staying would have cost.

Usage: python3 scripts/explain_record.py <decisions-*.jsonl> [seq ...]   (no seq: every decision)
Reads only the trace file; every number printed is a field of that record.
"""
import json
import sys


def explain(r: dict) -> str:
    e, p, c, est, a = r["engine"], r["policy"], r["chosen"], r.get("estimate") or {}, r.get("actual") or {}
    out = [f"#{r['seq']} ({r.get('level', 'call')}, reason {r['reason']}, {r['ts']})"]
    out.append(f"  Ran: tier {c['tier']} = {c['model']} (thinking {c['thinking']})"
               + (f"; dispatched {a.get('dispatched_model')}, matches decision: {a.get('model_matches_decision')}" if a else ""))
    out.append(f"  Engine {e['name']} advised tier {e['output']['tier']} (confidence {e['output']['confidence']}): {e['output']['reason']}")
    out.append(f"  Rule that decided: {p['rule_fired']}; rules considered: {', '.join(p['rules_considered']) or 'none'}; floor tier {p['floor']}"
               + ("" if p.get("valid", True) else " [POLICY INVALID: pinned]"))
    f = e.get("input") or {}
    sig = {k: f.get(k) for k in ("failed_in_row", "failing_test_after_edit", "same_file_edits", "turns_without_progress", "success_in_row", "sensitive_paths", "last_tools") if f.get(k)}
    if sig:
        out.append(f"  Signals: {sig}")
    st, sw = est.get("stay"), est.get("switch")
    if st:
        out.append(f"  Staying on {st['model']}: next call ${st['next_call_usd']} ({'warm' if st['warm'] else 'cold'} cache, "
                   f"{st['cached_tokens']} cached / {st['uncached_tokens']} uncached tokens), {est.get('horizon_calls')} calls ${st['horizon_usd']}")
    if sw:
        out.append(f"  Switching to {sw['model']}: next call ${sw['next_call_usd']} ({'warm' if sw['warm'] else 'cold'}), "
                   f"{est.get('horizon_calls')} calls ${sw['horizon_usd']}")
    if r.get("switched"):
        out.append(f"  Switched from {r.get('previous_model')}; lost: {r.get('what_switch_loses')}")
    if a.get("usage"):
        u = a["usage"]
        out.append(f"  Reported usage: {u['input']} input, {u['cache_read']} cache read, {u['output']} output; "
                   f"cost ${a.get('cost_usd_at_policy_prices')} at policy prices (notional={est.get('prices_notional')}); "
                   f"estimate error ${a.get('estimate_error_usd')}; {a.get('duration_ms')} ms; stop {a.get('stop_reason')}")
    if r.get("spec"):
        out.append(f"  Sub-task spec ({r.get('spec_chars')} chars): {r['spec'][:300]!r}")
    return "\n".join(out)


def main() -> None:
    path, seqs = sys.argv[1], {int(s) for s in sys.argv[2:]}
    for line in open(path):
        r = json.loads(line)
        if r.get("type") == "decision" and (not seqs or r["seq"] in seqs):
            print(explain(r) + "\n")


if __name__ == "__main__":
    main()
