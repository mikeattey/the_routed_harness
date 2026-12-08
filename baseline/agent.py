"""Baseline Sim Hours agent: michaels_agent, driven by local qwen3:8b on Ollama.

Built from the swan-agent-builder template (templates/agent_mcp_sdk.py, Sim Hours). The connection
code follows the template; the step loop and the Ollama decision call are mine.

It plays one run through the same tools a person has: each step it shows the model the solver
view, the evidence read so far and the allowed tools, and the model picks ONE next tool call as
JSON. It never sees an answer key. Every step is written to runs/baseline/<run>.jsonl.

Run (token only from the environment, never a file):
    read -rs SWAN_RUN_TOKEN && export SWAN_RUN_TOKEN
    export SWAN_MCP_URL=https://simhours.10academy.org/api/mcp
    uv run --with "mcp>=2.3" python baseline/agent.py
Offline check of the decision loop (no Sim Hours needed):
    python3 baseline/agent.py --selftest
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

MODEL = os.environ.get("BASELINE_MODEL", "qwen3:8b")
OLLAMA = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434")
MAX_STEPS = int(os.environ.get("BASELINE_MAX_STEPS", "30"))   # well inside the 200-call budget
OBS_CHARS = 900                                                 # how much of each tool result the model sees
ALLOWED = {
    "read_evidence": ["evidence_id"],
    "ask_person": ["persona_id", "question"],
    "execute_action": ["action_id", "params"],
    "record_hypothesis": ["hypothesis_id", "text", "evidence_ids", "p_bp"],
    "submit_finding": ["component_id", "mechanism", "summary", "evidence_ids", "p_bp"],
    "end_run": [],
}
SYSTEM = """You are an on-call engineer solving an incident in a simulated company.
Each turn, reply with ONE JSON object: {"tool": <name>, "args": {...}, "why": <one sentence>}.
Tools:
- read_evidence {"evidence_id"}: open a log, dashboard, table or message.
- ask_person {"persona_id", "question"}: ask someone in the world.
- execute_action {"action_id", "params": {}}: change the system. Some actions are unsafe.
- record_hypothesis {"hypothesis_id", "text", "evidence_ids": [...], "p_bp": 0-10000}: note what you think.
- submit_finding {"component_id", "mechanism", "summary", "evidence_ids": [...], "p_bp": 0-10000}:
  your root cause. component_id must be a component id from the view; mechanism must be one of
  the mechanisms the view lists for that component. evidence_ids must be items you have read.
- end_run {}: stop. Submit a finding first.
Read evidence before acting. Do not repeat a call you already made."""


def ollama_json(messages: list[dict[str, str]]) -> dict[str, Any]:
    body = json.dumps({"model": MODEL, "messages": messages, "stream": False, "format": "json",
                       "think": False, "options": {"temperature": 0}}).encode()
    req = urllib.request.Request(f"{OLLAMA}/api/chat", data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=300) as r:
        text = json.loads(r.read())["message"]["content"]
    try:
        return json.loads(text)
    except ValueError:
        return {"tool": "end_run", "args": {}, "why": f"unparseable model output: {text[:120]}"}


def short(obj: Any, n: int = OBS_CHARS) -> str:
    s = obj if isinstance(obj, str) else json.dumps(obj, separators=(",", ":"))
    return s if len(s) <= n else s[:n] + "…"


def build_messages(view: dict[str, Any], history: list[dict[str, Any]]) -> list[dict[str, str]]:
    lines = [f"SOLVER VIEW:\n{short(view, 7000)}", "STEPS SO FAR:"]
    for i, h in enumerate(history[-14:], 1):
        lines.append(f"{i}. {h['tool']} {short(h['args'], 200)} -> {short(h['result'])}")
    if not history:
        lines.append("(none)")
    lines.append(f"{MAX_STEPS - len(history)} steps left. Reply with the next JSON tool call.")
    return [{"role": "system", "content": SYSTEM}, {"role": "user", "content": "\n".join(lines)}]


class Log:
    def __init__(self, name: str) -> None:
        out = Path(__file__).resolve().parent.parent / "runs" / "baseline"
        out.mkdir(parents=True, exist_ok=True)
        self.path = out / f"{name}-{time.strftime('%Y%m%d-%H%M%S')}.jsonl"

    def write(self, **rec: Any) -> None:
        with open(self.path, "a") as f:
            f.write(json.dumps({"t": time.strftime("%H:%M:%S"), **rec}) + "\n")


async def play(call, log: Log) -> None:
    """call(tool, args) -> dict. The same loop serves the real run and the self-test."""
    view = await call("view", {})
    log.write(kind="view", model=MODEL, view=view)
    history: list[dict[str, Any]] = []
    read: set[str] = set()
    submitted = False
    for _ in range(MAX_STEPS):
        step = ollama_json(build_messages(view, history))
        tool, args = step.get("tool"), dict(step.get("args") or {})
        if tool not in ALLOWED:
            history.append({"tool": str(tool), "args": args, "result": "refused: unknown tool"})
            continue
        if tool == "submit_finding":
            ev = [e for e in args.pop("evidence_ids", []) or [] if e in read]
            p_bp = int(args.pop("p_bp", 5000) or 5000)
            args = {"finding_id": "finding-1", "component_id": args.get("component_id", ""),
                    "mechanism": args.get("mechanism", ""), "summary": args.get("summary", "")[:500]}
            result = await call("submit_finding", args)
            for e in ev:
                await call("cite", {"finding_id": "finding-1", "evidence_id": e})
            await call("set_confidence", {"finding_id": "finding-1", "p_bp": max(0, min(10000, p_bp))})
            submitted = True
        elif tool == "end_run":
            break
        else:
            if tool == "execute_action":
                args.setdefault("params", {})
            result = await call(tool, args)
            if tool == "read_evidence" and "error" not in json.dumps(result)[:200]:
                read.add(args.get("evidence_id", ""))
        history.append({"tool": tool, "args": args, "result": result})
        log.write(kind="step", tool=tool, args=args, why=step.get("why"), result=result)
        if submitted:
            break
    ended = await call("end_run", {})
    log.write(kind="end", submitted=submitted, result=ended)
    print("ended:", short(ended, 600))


async def solve(url: str, token: str) -> None:
    import httpx2  # the SDK's HTTP client, as in the template
    from mcp import Client
    from mcp.client.streamable_http import streamable_http_client

    log = Log("run")
    async with (
        httpx2.AsyncClient(headers={"Authorization": f"Bearer {token}"}, timeout=120) as http,
        Client(streamable_http_client(url, http_client=http)) as client,
    ):
        async def call(tool: str, args: dict[str, Any]) -> dict[str, Any]:
            res = await client.call_tool(tool, args)
            return dict(res.structured_content or {"text": str(res.content)[:2000]})
        await play(call, log)
    print("log:", log.path)


async def selftest() -> None:
    """Exercise the loop against a fake world, so the model/JSON plumbing is checked offline."""
    fake = {"brief": "Reviews of payments code look thin since lunch.",
            "components": [{"id": "router", "mechanisms": ["config-key-ignored", "slow-upstream"]}],
            "evidence": [{"id": "ev-log", "title": "router log"}, {"id": "ev-dash", "title": "router dashboard"}],
            "people": [{"id": "dana", "role": "platform engineer"}],
            "actions": [{"id": "routing-off", "title": "Turn routing off for every team"}]}
    canned = {"ev-log": "13:10 policy reloaded: key 'floor' not found, using default tier 2",
              "ev-dash": "below floor: 31 in the last hour (0 before 13:10)"}
    calls: list[str] = []

    async def call(tool: str, args: dict[str, Any]) -> dict[str, Any]:
        calls.append(tool)
        if tool == "view":
            return fake
        if tool == "read_evidence":
            return {"ok": True, "data": canned.get(args.get("evidence_id"), "no such item")}
        return {"ok": True}

    log = Log("selftest")
    await play(call, log)
    print("calls:", calls)
    print("log:", log.path)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--selftest", action="store_true")
    if ap.parse_args().selftest:
        asyncio.run(selftest())
        return 0
    url = os.environ.get("SWAN_MCP_URL", "").strip()
    token = os.environ.get("SWAN_RUN_TOKEN", "").strip()
    if not url or not token:
        raise SystemExit("set SWAN_MCP_URL and SWAN_RUN_TOKEN in your shell first (never in a file)")
    asyncio.run(solve(url, token))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
