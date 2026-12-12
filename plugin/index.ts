// routed-harness: a Pi 1.8.0 extension that routes each LLM call (and each sub-task) to a model tier.
// Own code (Michael Abebe, Dec 2026). Uses Pi's virtual-model API (docs/virtual-models.md); the
// shape of route() follows Pi's jev-router.ts example (MIT), but the routing logic is ours.
//
// Select it with:  pi --model routed/auto
// Commands:        /route          explain the latest decisions
//                  /route off      pin one model (policy: pinned_model_when_off) and stop routing
//                  /route on       resume routing
//                  /route receipt  write and show the end-of-task receipt
// Env:             ROUTED_ENGINE=rules|arch_router   swap the engine without touching the policy
//                  ROUTED_TRACE_DIR=<dir>            where traces and receipts go
//                  ROUTED_OFF=1                      start with routing off
//                  OLLAMA_URL=http://host:11434      for engine C (Arch-Router)

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import {
  archRouterEngine, costOfUsage, decide, estimateTier, extractFeatures, loadPolicy, price, round6, rulesEngine, tierKey,
  type CacheState, type Decision, type Engine, type Features, type Policy, type RouterState, type TierId,
} from "./src/core.ts";

const PLUGIN_VERSION = "1.0.0";

function pluginDir(): string {
  const candidates = [
    process.env.ROUTED_HARNESS_DIR,
    typeof __dirname !== "undefined" ? __dirname : undefined,
    process.env.PI_CODING_AGENT_DIR ? path.join(process.env.PI_CODING_AGENT_DIR, "extensions", "routed-harness") : undefined,
    path.join(os.homedir(), ".pi", "agent", "extensions", "routed-harness"),
  ].filter(Boolean) as string[];
  return candidates.find((d) => fs.existsSync(path.join(d, "policy.json"))) ?? candidates[0];
}

export default function (pi: ExtensionAPI) {
  const dir = pluginDir();
  const policyText = fs.readFileSync(path.join(dir, "policy.json"), "utf8");
  const { policy, valid, errors } = loadPolicy(policyText);
  const engineName = process.env.ROUTED_ENGINE || policy.engine || "rules";
  const ollamaUrl = process.env.OLLAMA_URL || "http://host.docker.internal:11434";
  const engine: Engine = engineName === "arch_router"
    ? archRouterEngine(ollamaUrl, process.env.ARCH_ROUTER_MODEL || "hf.co/katanemo/Arch-Router-1.5B.gguf:Q4_K_M")
    : rulesEngine;
  const traceDir = process.env.ROUTED_TRACE_DIR || path.join(os.homedir(), ".pi", "routed-harness", "traces");
  fs.mkdirSync(traceDir, { recursive: true });
  const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}`;
  const traceFile = path.join(traceDir, `decisions-${runId}.jsonl`);
  const write = (rec: object) => fs.appendFileSync(traceFile, JSON.stringify(rec) + "\n");

  const st: RouterState = { tier: 3, calls_on_tier: 0, spend_usd: 0, latency_ms: {}, off: process.env.ROUTED_OFF === "1" };
  const cache: CacheState = { lastCallAt: {}, lastPromptTokens: {} };
  let compactedAt = 0;
  let lastPromptTokens = 0, lastMessageCount = 0, routedMessageCount = 0, seq = 0, firstCall = true;
  const outputs: number[] = [];
  const pending: any[] = [];      // decisions waiting for the provider's usage
  const done: any[] = [];         // completed decision records (for /route and the receipt)
  const floorPrefixes = policy.floors.flatMap((f) => f.path_prefixes ?? []);

  const expectedOutput = () => (outputs.length ? Math.round(outputs.reduce((a, b) => a + b, 0) / outputs.length) : 400);

  const modelFor = (ctx: any, t: TierId) => {
    const spec = policy.tiers[String(t)];
    const m = ctx.modelRegistry.find(spec.provider, spec.model);
    if (!m) throw new Error(`routed-harness: model ${spec.provider}/${spec.model} (tier ${t}) is not in Pi's catalog`);
    return m;
  };
  const windowOf = (ctx: any) => (t: TierId) => {
    try { return modelFor(ctx, t).contextWindow || 128000; } catch { return 0; }
  };

  // ------------------------------------------------------------------ plugin loaded (requirement 9)
  pi.on("session_start", async (event: any) => {
    let piVersion = "unknown";
    try { piVersion = execFileSync("pi", ["--version"], { timeout: 5000 }).toString().trim(); } catch { /* not on PATH */ }
    write({
      type: "plugin_loaded", ts: new Date().toISOString(), plugin: "routed-harness", plugin_version: PLUGIN_VERSION,
      pi_version: piVersion, policy_version: policy.version, policy_valid: valid, policy_errors: errors, engine: engine.name,
      routing_off: st.off, trace_file: traceFile, harbor: !!process.env.ROUTED_HARBOR_RUN, harbor_config: process.env.ROUTED_HARBOR_CONFIG ?? null,
      session_reason: event?.reason ?? null, cwd: process.cwd(),
    });
  });

  pi.on("session_compact", async (event: any) => {
    compactedAt = Date.now();
    lastPromptTokens = 0;
    write({ type: "compaction", ts: new Date().toISOString(), reason: event?.reason ?? null,
            note: "compaction replaces history with a summary: every provider cache for this session is now cold" });
  });

  // ------------------------------------------------------------------ level 1: between LLM calls
  pi.registerVirtualModel<{ tier: TierId }>({
    provider: "routed",
    id: "auto",
    name: "Routed (routed-harness)",
    thinkingLevels: ["medium"],
    contextWindow: 128000,
    maxTokens: 16384,
    async route(request: any, ctx: any) {
      const t0 = Date.now();
      const messages = request.messages as any[];
      if (request.reason === "direct") {
        // Outside the agent loop (e.g. a compaction summary): use the strong tier, it has the window for it.
        const d = { tier: 3 as TierId };
        write({ type: "direct_call", ts: new Date().toISOString(), tier: 3, model: tierKey(policy, 3), note: "request outside the agent loop" });
        return { model: modelFor(ctx, d.tier), thinkingLevel: policy.tiers["3"].thinking };
      }
      const f: Features = extractFeatures(messages, request.reason, lastPromptTokens, lastMessageCount, floorPrefixes);
      routedMessageCount = messages.length;
      const lastUser = [...messages].reverse().find((m) => m.role === "user");
      const text = typeof lastUser?.content === "string" ? lastUser.content : JSON.stringify(lastUser?.content ?? "");
      const s = await engine.suggest(f, text);
      let d: Decision = decide(policy, valid, s, f, st, cache, Date.now(), expectedOutput(), compactedAt, windowOf(ctx));
      // A retry after a provider error on the cheap tier steps up (floors still hold); otherwise keep the failed model.
      if (request.reason === "retry" && request.failed) {
        const failedKey = `${request.failed.model.provider}/${request.failed.model.id}`;
        if (failedKey !== tierKey(policy, 3) && d.tier < 3) d = { ...d, tier: 3, model: tierKey(policy, 3), thinking: policy.tiers["3"].thinking, rule: "retry-step-up", switched: st.tier !== 3 };
      }
      if (firstCall) { d = { ...d, switched: false }; firstCall = false; }
      // What the switch loses: Pi drops thinking blocks that another model wrote (observed 9 Dec, Observation 1).
      const targetModel = policy.tiers[String(d.tier)].model;
      const lostThinking = d.switched ? messages.filter((m) => m.role === "assistant" && m.model !== targetModel)
        .reduce((n, m) => n + (Array.isArray(m.content) ? m.content.filter((b: any) => b?.type === "thinking").length : 0), 0) : 0;
      if (d.switched) { st.calls_on_tier = 0; }
      st.tier = d.tier;
      st.calls_on_tier++;
      seq++;
      pending.push({
        type: "decision", seq, level: "call", ts: new Date().toISOString(), reason: request.reason,
        engine: { name: s.engine, input: f, output: { tier: s.tier, confidence: s.confidence, reason: s.reason }, latency_ms: Date.now() - t0 },
        policy: { version: policy.version, valid, rule_fired: d.rule, rules_considered: d.rules_considered, floor: d.floor },
        chosen: { tier: d.tier, model: d.model, thinking: d.thinking },
        previous_model: request.previous ? `${request.previous.model.provider}/${request.previous.model.id}` : null,
        switched: d.switched,
        estimate: { prefix_tokens: f.prefix_tokens_est, expected_output_tokens: expectedOutput(), stay: d.stay, switch: d.switch ?? null,
                    horizon_calls: policy.no_switch.find((r) => r.horizon_calls)?.horizon_calls ?? 5,
                    prices_notional: price(policy, d.tier).notional },
        what_switch_loses: d.switched ? { provider_cache: !d.switch?.warm, thinking_blocks_dropped_by_pi: lostThinking } : null,
        cache_cold_since_compaction: compactedAt > 0,
      });
      return { model: modelFor(ctx, d.tier), thinkingLevel: d.thinking as any, state: { tier: d.tier } };
    },
  } as any);

  // After each response: log what the provider reported, so the estimate can be checked.
  pi.on("message_end", async (event: any) => {
    const m = event?.message;
    if (!m || m.role !== "assistant") return;
    const rec = pending.shift();
    if (!rec) return;
    const u = m.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    const key = `${m.provider}/${m.model}`;
    const prompt = (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
    const cost = costOfUsage(policy, key, u);
    cache.lastCallAt[key] = Date.now();
    cache.lastPromptTokens[key] = prompt;
    lastPromptTokens = prompt + (u.output ?? 0);
    lastMessageCount = routedMessageCount; // next estimate: reported size plus messages added after this request
    if (u.output) outputs.push(u.output);
    st.spend_usd = round6(st.spend_usd + cost);
    (st.latency_ms[key] ??= []).push(m.durationMs ?? 0);
    rec.actual = {
      dispatched_model: key, model_matches_decision: key === rec.chosen.model, stop_reason: m.stopReason,
      usage: { input: u.input, cache_read: u.cacheRead, cache_write: u.cacheWrite, output: u.output, reasoning: u.reasoning ?? null },
      cost_usd_at_policy_prices: cost, pi_reported_cost_usd: u.cost?.total ?? null, duration_ms: m.durationMs ?? null,
      estimate_error_usd: rec.switched && rec.estimate.switch ? round6(cost - rec.estimate.switch.next_call_usd) : round6(cost - rec.estimate.stay.next_call_usd),
    };
    rec.spend_so_far_usd = st.spend_usd;
    rec.outcome = null; // filled from the Harbor verifier result by scripts/join_outcomes.py
    write(rec);
    done.push(rec);
  });

  // ------------------------------------------------------------------ level 2: sub-tasks with a written spec
  pi.registerTool({
    name: "subtask",
    label: "Sub-task",
    description: "Hand a focused piece of work (review, plan, summarise, explore) to a fresh context with a written spec. " +
      "The sub-task sees only the spec, not the conversation. Returns its answer as text.",
    promptSnippet: "Hand a review or plan to a fresh context with a written spec",
    promptGuidelines: [
      "Use subtask with kind=review before finishing, giving the diff, the files and what you already ruled out, to get an independent check.",
    ],
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["review", "plan", "summarise", "explore"] },
        goal: { type: "string", description: "What the sub-task must produce" },
        context: { type: "string", description: "Everything it needs: diff, file excerpts with paths and line ranges" },
        constraints: { type: "string", description: "Rules it must follow" },
        ruled_out: { type: "string", description: "What the parent already tried or ruled out" },
      },
      required: ["kind", "goal", "context"],
    } as any,
    async execute(_id: string, params: any, signal: any, _onUpdate: any, ctx: any) {
      const spec = `# Sub-task: ${params.kind}\n\n## Goal\n${params.goal}\n\n## Context\n${params.context}\n\n` +
        `## Constraints\n${params.constraints ?? "none given"}\n\n## Already ruled out\n${params.ruled_out ?? "nothing"}\n`;
      const f: Features = extractFeatures([{ role: "user", content: spec }], "user", 0, 0, floorPrefixes);
      const s = await engine.suggest(f, spec);
      const subState: RouterState = { ...st, calls_on_tier: 99 };
      // A fresh context is a cold cache: the cheapest moment to choose a tier.
      const d = decide(policy, valid, s, f, subState, { lastCallAt: {}, lastPromptTokens: {} }, Date.now(), expectedOutput(), compactedAt,
                       windowOf(ctx), { subtaskKind: params.kind });
      const model = modelFor(ctx, d.tier);
      const t0 = Date.now();
      const reply: any = await ctx.modelRegistry.complete(model, {
        systemPrompt: "You are a focused sub-agent. Answer only from the spec you are given. Be concise and specific.",
        messages: [{ role: "user", content: spec, timestamp: Date.now() }],
      }, { signal });
      const u = reply?.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
      const key = `${reply?.provider}/${reply?.model}`;
      const cost = costOfUsage(policy, key, u);
      st.spend_usd = round6(st.spend_usd + cost);
      seq++;
      const rec = {
        type: "decision", seq, level: "subtask", ts: new Date().toISOString(), reason: `subtask:${params.kind}`,
        spec_chars: spec.length, spec,
        engine: { name: s.engine, input: f, output: { tier: s.tier, confidence: s.confidence, reason: s.reason } },
        policy: { version: policy.version, valid, rule_fired: d.rule, rules_considered: d.rules_considered, floor: d.floor },
        chosen: { tier: d.tier, model: d.model, thinking: d.thinking }, switched: false,
        estimate: { prefix_tokens: f.prefix_tokens_est, stay: d.stay, switch: null, note: "fresh context: cold cache on every tier" },
        actual: { dispatched_model: key, model_matches_decision: key === d.model,
                  usage: { input: u.input, cache_read: u.cacheRead, cache_write: u.cacheWrite, output: u.output },
                  cost_usd_at_policy_prices: cost, duration_ms: Date.now() - t0 },
        spend_so_far_usd: st.spend_usd, outcome: null,
      };
      write(rec);
      done.push(rec);
      const text = (reply?.content ?? []).filter((b: any) => b?.type === "text").map((b: any) => b.text).join("\n");
      return { content: [{ type: "text", text: text || "(no answer)" }], details: { tier: d.tier, model: d.model, cost_usd: cost } };
    },
  } as any);

  // ------------------------------------------------------------------ engineer: /route, /route off, receipt
  const explain = (n = 5) => done.slice(-n).map((r) =>
    `#${r.seq} ${r.level} -> tier ${r.chosen.tier} (${r.chosen.model}) because ${r.policy.rule_fired}` +
    ` [engine ${r.engine.name}: ${r.engine.output.reason}]` +
    (r.switched ? `; switched: next call est. $${r.estimate.switch?.next_call_usd} vs stay $${r.estimate.stay.next_call_usd}` : `; stay est. $${r.estimate.stay.next_call_usd}`) +
    (r.actual ? `; actual $${r.actual.cost_usd_at_policy_prices}` : "")).join("\n") || "no decisions yet";

  const receipt = () => {
    const calls = done.filter((r) => r.actual);
    const mix: Record<string, number> = {};
    let cost = 0, read = 0, prompt = 0, pinnedA = 0, prevPrompt = 0;
    const a = price(policy, 3);
    for (const r of calls) {
      mix[r.actual.dispatched_model] = (mix[r.actual.dispatched_model] ?? 0) + 1;
      cost += r.actual.cost_usd_at_policy_prices;
      const u = r.actual.usage;
      const p = (u.input ?? 0) + (u.cache_read ?? 0) + (u.cache_write ?? 0);
      read += u.cache_read ?? 0; prompt += p;
      // ESTIMATE: the same call on configuration A's model, prefix of the previous call cached, the rest written.
      const cached = Math.min(prevPrompt, p);
      pinnedA += (cached * a.cache_read + (p - cached) * a.cache_write + (u.output ?? 0) * a.output) / 1e6;
      prevPrompt = p + (u.output ?? 0);
    }
    const rec = {
      type: "receipt", ts: new Date().toISOString(), calls: calls.length,
      switches: calls.filter((r) => r.switched).length, model_mix: mix, cost_usd_at_policy_prices: round6(cost),
      cache_hit_rate: prompt ? round6(read / prompt) : 0,
      estimated_cost_if_pinned_to_A_usd: round6(pinnedA), estimate_label: "ESTIMATE: same token counts priced on configuration A's model",
      notional_prices: Object.entries(policy.prices_usd_per_million_tokens).filter(([, v]) => v.notional).map(([k]) => k),
      routing_off: st.off,
    };
    fs.writeFileSync(path.join(traceDir, `receipt-${runId}.json`), JSON.stringify(rec, null, 2));
    return rec;
  };

  pi.registerCommand("route", {
    description: "Explain the latest routing decisions; '/route off' pins one model, '/route on' resumes, '/route receipt'",
    handler: async (args: string, ctx: any) => {
      const a = (args ?? "").trim();
      if (a === "off") { st.off = true; write({ type: "routing_off", ts: new Date().toISOString(), pinned_tier: policy.pinned_model_when_off });
        ctx.ui.notify(`routing off: every call now goes to tier ${policy.pinned_model_when_off} (${tierKey(policy, policy.pinned_model_when_off)})`, "info"); return; }
      if (a === "on") { st.off = false; write({ type: "routing_on", ts: new Date().toISOString() }); ctx.ui.notify("routing on", "info"); return; }
      if (a === "receipt") { ctx.ui.notify(JSON.stringify(receipt(), null, 2), "info"); return; }
      ctx.ui.notify(explain(), "info");
    },
  } as any);

  pi.on("agent_settled", async () => { write(receipt()); });
}
