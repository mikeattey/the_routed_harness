// routed-harness core: policy, session features, engines, switch-cost estimates and the decision.
// Pure functions, no Pi imports, so tests can run them with plain Node (tests/core.test.ts).
// Own code (Michael Abebe, Dec 2026). The engine/policy split follows the Week 1 brief, requirement 1.

export type TierId = 1 | 2 | 3;
export type Thinking = "off" | "minimal" | "low" | "medium" | "high";

export interface TierSpec { provider: string; model: string; thinking: Thinking; label: string }
export interface PriceSpec {
  input: number; output: number; cache_read: number; cache_write: number; // USD per million tokens
  cache_lifetime_s: number; notional: boolean; source: string;
}
export interface Policy {
  version: string;
  engine: string;
  pinned_model_when_off: TierId;
  tiers: Record<string, TierSpec>;
  prices_usd_per_million_tokens: Record<string, PriceSpec>;
  cost_ceiling_per_task_usd: number;
  latency_target_ms_per_call: number;
  context_fit: { id: string; headroom: number };
  floors: Array<{ id: string; min_tier: TierId; path_prefixes?: string[] }>;
  step_up: Array<{ id: string; at_least: number; to_tier: TierId }>;
  step_down: Array<{ id: string; at_least: number }>;
  no_switch: Array<{ id: string; calls?: number; horizon_calls?: number }>;
  ceiling: { id: string };
  latency: { id: string };
}

export interface PolicyLoad { policy: Policy; valid: boolean; errors: string[] }

/** Parse and check the policy. An invalid policy pins tier 3 (fail closed), as POLICY.md says. */
export function loadPolicy(text: string): PolicyLoad {
  const errors: string[] = [];
  let p: any;
  try { p = JSON.parse(text); } catch (e: any) { errors.push(`not valid JSON: ${e?.message ?? e}`); p = {}; }
  const need = (cond: boolean, msg: string) => { if (!cond) errors.push(msg); };
  need(typeof p.version === "string", "version missing");
  for (const t of ["1", "2", "3"]) {
    const s = p.tiers?.[t];
    need(!!s && typeof s.provider === "string" && typeof s.model === "string", `tier ${t} missing provider/model`);
    if (s) need(!!p.prices_usd_per_million_tokens?.[`${s.provider}/${s.model}`], `no price for tier ${t} (${s.provider}/${s.model})`);
  }
  need(Array.isArray(p.floors) && p.floors.every((f: any) => [1, 2, 3].includes(f.min_tier)), "floors must list min_tier 1-3");
  need(Array.isArray(p.step_up), "step_up missing");
  // decide() matches rules by id, so a renamed id would silently switch a rule off (interim incident I2).
  const known: Record<string, string[]> = {
    floors: ["floor-plan", "floor-review", "floor-sensitive-path"],
    step_up: ["up-failed-commands", "up-failing-tests", "up-repeated-edits", "up-no-progress"],
    step_down: ["down-after-success"], no_switch: ["stay-min-dwell", "stay-cost"],
  };
  for (const [k, ids] of Object.entries(known)) {
    const have: string[] = Array.isArray(p[k]) ? p[k].map((r: any) => r?.id) : [];
    for (const id of have) need(ids.includes(id), `${k}: unknown rule id '${id}'`);
    for (const id of ids) need(have.includes(id), `${k}: rule '${id}' missing`);
  }
  need(Array.isArray(p.step_down), "step_down missing");
  need(Array.isArray(p.no_switch), "no_switch missing");
  need(typeof p.cost_ceiling_per_task_usd === "number", "cost_ceiling_per_task_usd missing");
  need(typeof p.latency_target_ms_per_call === "number", "latency_target_ms_per_call missing");
  need(!!p.context_fit && typeof p.context_fit.headroom === "number", "context_fit missing");
  if (errors.length) return { policy: SAFE_DEFAULT, valid: false, errors };
  return { policy: p as Policy, valid: true, errors };
}

/** Used when policy.json fails its check: every tier is the strong model, so routing fails closed. */
const TOP_TIER = { provider: "orfree", model: "nvidia/nemotron-3-ultra-550b-a55b:free", thinking: "medium" as Thinking, label: "fail-closed default" };
export const SAFE_DEFAULT: Policy = {
  version: "safe-default", engine: "rules", pinned_model_when_off: 3,
  tiers: { "1": TOP_TIER, "2": TOP_TIER, "3": TOP_TIER },
  prices_usd_per_million_tokens: { "orfree/nvidia/nemotron-3-ultra-550b-a55b:free": { input: 0.3, output: 1.2, cache_read: 0.3, cache_write: 0.3, cache_lifetime_s: 0, notional: true, source: "built-in default (notional)" } },
  cost_ceiling_per_task_usd: 1e9, latency_target_ms_per_call: 1e9, context_fit: { id: "context-fit", headroom: 0.8 },
  floors: [], step_up: [], step_down: [{ id: "down-after-success", at_least: 3 }], no_switch: [{ id: "stay-min-dwell", calls: 3 }, { id: "stay-cost", horizon_calls: 5 }],
  ceiling: { id: "ceiling-spend" }, latency: { id: "latency-slow-tier" },
};

export const tierKey = (p: Policy, t: TierId) => `${p.tiers[String(t)].provider}/${p.tiers[String(t)].model}`;
export const price = (p: Policy, t: TierId) => p.prices_usd_per_million_tokens[tierKey(p, t)];

// ---------------------------------------------------------------- session features (engine inputs)

/** Minimal shapes of Pi messages that the features read. */
export interface Msg {
  role: string;
  content?: any;
  toolName?: string;
  isError?: boolean;
  model?: string;
  provider?: string;
}

export interface Features {
  reason: string;              // user | continuation | retry | direct
  prefix_tokens_est: number;   // estimated prompt size of the next request
  failed_in_row: number;       // trailing tool results that failed
  failing_test_after_edit: boolean;
  passing_test_seen: boolean;
  same_file_edits: number;     // max edits to one file since the last passing test
  turns_without_progress: number;
  success_in_row: number;      // trailing tool results that succeeded
  sensitive_paths: string[];   // paths under a floor prefix touched in this session
  last_tools: string[];
  assistant_turns: number;
}

const TEST_CMD = /\b(pytest|py\.test|tox|nox|unittest|npm (run )?test|yarn test|go test|cargo test|make test)\b/;
const TEST_FAIL = /(\d+ failed|FAILED|Error|errors? during collection|AssertionError|Traceback)/;
const TEST_PASS = /(\d+ passed)/;

export const SYSTEM_OVERHEAD_TOKENS = 1390;

function textOf(content: any): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((b: any) => (b?.type === "text" ? b.text : "")).join("\n");
}

/** Read the run's own signals from the transcript Pi passes to the router. */
export function extractFeatures(messages: readonly Msg[], reason: string, lastPromptTokens: number,
                                lastMessageCount: number, floorPrefixes: string[]): Features {
  const calls = new Map<string, { name: string; args: any }>();
  let failedInRow = 0, successInRow = 0, turnsNoProgress = 0, assistantTurns = 0;
  let failingAfterEdit = false, passingSeen = false, editedSinceTest = false;
  const editsSincePass = new Map<string, number>();
  const sensitive = new Set<string>();
  const lastTools: string[] = [];

  for (const m of messages) {
    if (m.role === "assistant") {
      assistantTurns++;
      turnsNoProgress++;
      for (const b of Array.isArray(m.content) ? m.content : []) {
        if (b?.type !== "toolCall") continue;
        calls.set(b.id, { name: b.name, args: b.arguments ?? {} });
        const argText = JSON.stringify(b.arguments ?? {});
        for (const pre of floorPrefixes) {
          const re = new RegExp(`(^|[\\s"'/])${pre.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
          if (re.test(argText)) sensitive.add(pre);
        }
      }
    }
    if (m.role === "toolResult") {
      const call = [...calls.values()].pop();
      const name = m.toolName ?? call?.name ?? "";
      lastTools.push(name);
      if (lastTools.length > 5) lastTools.shift();
      if (m.isError) { failedInRow++; successInRow = 0; } else { failedInRow = 0; successInRow++; }
      const out = textOf(m.content);
      const cmd = name === "bash" ? String(findArgs(calls, m)?.command ?? "") : "";
      if (name === "edit" || name === "write") {
        const path = String(findArgs(calls, m)?.path ?? findArgs(calls, m)?.file_path ?? "?");
        editsSincePass.set(path, (editsSincePass.get(path) ?? 0) + 1);
        editedSinceTest = true;
        turnsNoProgress = 0;
      }
      if (cmd && TEST_CMD.test(cmd)) {
        turnsNoProgress = 0;
        const fails = TEST_FAIL.test(out) && !/\b0 failed\b/.test(out);
        if (fails) { failingAfterEdit = editedSinceTest; }
        else if (TEST_PASS.test(out)) { passingSeen = true; failingAfterEdit = false; editsSincePass.clear(); }
        editedSinceTest = false;
      }
    }
  }
  // Prompt size: the last reported prompt tokens plus ~4 characters per token for what was added since.
  let added = 0;
  for (const m of messages.slice(lastMessageCount)) added += JSON.stringify(m.content ?? "").length;
  // Before the first reported usage, the route request carries no system prompt or tool
  // declarations, so add Pi's fixed overhead (measured: 1419 reported vs 31 estimated, Pi 1.8.0
  // default tools, trace decisions-2026-12-11T21-16-53).
  const total = lastPromptTokens > 0 ? lastPromptTokens + Math.ceil(added / 4)
    : SYSTEM_OVERHEAD_TOKENS + Math.ceil(messages.reduce((n, m) => n + JSON.stringify(m.content ?? "").length, 0) / 4);
  return {
    reason, prefix_tokens_est: total, failed_in_row: failedInRow, failing_test_after_edit: failingAfterEdit,
    passing_test_seen: passingSeen, same_file_edits: Math.max(0, ...editsSincePass.values()),
    turns_without_progress: turnsNoProgress, success_in_row: successInRow, sensitive_paths: [...sensitive],
    last_tools: lastTools, assistant_turns: assistantTurns,
  };
}

function findArgs(calls: Map<string, { name: string; args: any }>, m: any): any {
  return m.toolCallId && calls.get(m.toolCallId) ? calls.get(m.toolCallId)!.args : undefined;
}

// ---------------------------------------------------------------- engines (advice only)

export interface Suggestion { tier: TierId; thinking?: Thinking; confidence: number; reason: string; engine: string }
export interface Engine { name: string; suggest(f: Features, text: string): Promise<Suggestion> }

/** Engine R: rules over session features. No LLM. */
export const rulesEngine: Engine = {
  name: "rules",
  async suggest(f) {
    if (f.failed_in_row >= 2 || f.failing_test_after_edit || f.same_file_edits >= 3)
      return { tier: 3, confidence: 0.8, reason: "the run is struggling (failures or repeated edits)", engine: "rules" };
    if (f.reason === "user") return { tier: 3, confidence: 0.7, reason: "new instruction: plan first", engine: "rules" };
    const reading = f.last_tools.length > 0 && f.last_tools.every((t) => ["read", "ls", "find", "grep"].includes(t));
    if (reading && f.success_in_row >= 3) return { tier: 1, confidence: 0.6, reason: "reading files, all succeeding", engine: "rules" };
    if (f.success_in_row >= 3) return { tier: 2, confidence: 0.55, reason: "steady progress, moderate reasoning", engine: "rules" };
    return { tier: 3, confidence: 0.5, reason: "no clear signal, keep the strong tier", engine: "rules" };
  },
};

/** Arch-Router answers {'route': 'x'} (single quotes, seen 12 Dec 2026) or {"route": "x"}. */
export function parseRoute(text: string): RegExpExecArray | null {
  return /["']route["']\s*:\s*["']([a-z_]+)["']/.exec(text);
}

/** Engine C: Arch-Router-1.5B on the team's Ollama host. Advice from text; fails over to rules. */
export function archRouterEngine(ollamaUrl: string, model: string, timeoutMs = 15000): Engine {
  const routes = [
    { name: "hard_debugging", description: "debugging failing tests or errors, or a change that needs careful reasoning" },
    { name: "code_edit", description: "writing or editing code for a clear, small change" },
    { name: "simple_lookup", description: "reading files, listing directories, or running a known command" },
  ];
  const toTier: Record<string, TierId> = { hard_debugging: 3, code_edit: 2, simple_lookup: 1 };
  return {
    name: "arch_router",
    async suggest(f, text) {
      const sys = `You are a helpful assistant designed to find the best suited route.\n<routes>\n${JSON.stringify(routes)}\n</routes>\n` +
        `<conversation>\n${JSON.stringify([{ role: "user", content: text.slice(-4000) }])}\n</conversation>\n` +
        `Your task is to decide which route is best suit with user intent on the conversation in <conversation></conversation> XML tags. ` +
        `Based on your analysis, provide your response in the following JSON formats if you decide to match any route:\n{"route": "route_name"}`;
      try {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), timeoutMs);
        const r = await fetch(`${ollamaUrl}/api/chat`, {
          method: "POST", signal: ctl.signal,
          body: JSON.stringify({ model, stream: false, messages: [{ role: "user", content: sys }], options: { temperature: 0 } }),
        });
        clearTimeout(timer);
        const j: any = await r.json();
        const m = parseRoute(j?.message?.content ?? "");
        const route = m?.[1] ?? "other";
        const tier = toTier[route];
        if (!tier) { const s = await rulesEngine.suggest(f, text); return { ...s, engine: "arch_router->rules", reason: `arch router said '${route}'; ${s.reason}` }; }
        // Arch-Router returns a route name, not a probability; confidence is a fixed derived value (KNOWN_GAPS.md).
        return { tier, confidence: 0.6, reason: `arch router route '${route}'`, engine: "arch_router" };
      } catch (e: any) {
        const s = await rulesEngine.suggest(f, text);
        return { ...s, engine: "arch_router->rules", reason: `arch router unavailable (${e?.name ?? e}); ${s.reason}` };
      }
    },
  };
}

// ---------------------------------------------------------------- switch-cost model (DESIGN.md section 5)

export interface CacheState { lastCallAt: Record<string, number>; lastPromptTokens: Record<string, number> }

export interface Estimate {
  model: string; warm: boolean; cached_tokens: number; uncached_tokens: number;
  next_call_usd: number; horizon_usd: number;
}

/** Cost of the next call (and of the next `horizon` calls) on tier t, given what is cached there. */
export function estimateTier(p: Policy, t: TierId, prefixTokens: number, outTokens: number,
                             cache: CacheState, nowMs: number, horizon: number, compactedAt = 0): Estimate {
  const key = tierKey(p, t);
  const pr = price(p, t);
  const last = cache.lastCallAt[key] ?? 0;
  const warm = pr.cache_lifetime_s > 0 && last > compactedAt && nowMs - last < pr.cache_lifetime_s * 1000;
  const cached = warm ? Math.min(cache.lastPromptTokens[key] ?? 0, prefixTokens) : 0;
  const uncached = prefixTokens - cached;
  // A caching provider writes the uncached part to the cache (write price); a non-caching one bills it as input.
  const newRate = pr.cache_lifetime_s > 0 ? pr.cache_write : pr.input;
  const next = (cached * pr.cache_read + uncached * newRate + outTokens * pr.output) / 1e6;
  // Later calls: the prefix is cached (read), the new tail (~output of the previous call) is written.
  const steadyRate = pr.cache_lifetime_s > 0 ? pr.cache_read : pr.input;
  const later = (prefixTokens * steadyRate + outTokens * newRate + outTokens * pr.output) / 1e6;
  return { model: key, warm, cached_tokens: cached, uncached_tokens: uncached,
           next_call_usd: round6(next), horizon_usd: round6(next + Math.max(0, horizon - 1) * later) };
}

export const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** Actual cost of a call from the usage the provider reported, at policy prices. */
export function costOfUsage(p: Policy, key: string, u: { input: number; output: number; cacheRead: number; cacheWrite: number }): number {
  const pr = p.prices_usd_per_million_tokens[key];
  if (!pr) return 0;
  return round6((u.input * pr.input + u.cacheRead * pr.cache_read + u.cacheWrite * pr.cache_write + u.output * pr.output) / 1e6);
}

// ---------------------------------------------------------------- the decision (policy decides)

export interface RouterState {
  tier: TierId;             // tier of the last decision
  calls_on_tier: number;    // calls since the last switch
  spend_usd: number;        // estimated spend this task so far
  latency_ms: Record<string, number[]>;
  off: boolean;
}

export interface Decision {
  tier: TierId; thinking: Thinking; model: string; rule: string; rules_considered: string[];
  floor: TierId; switched: boolean; stay: Estimate; switch?: Estimate; note: string;
}

const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

/**
 * Apply POLICY.md in order: routing off, floors, context fit, step-up, ceiling, step-down
 * (with latency check), no-switch (dwell, cost). The engine's tier is advice; floors are applied
 * last and can only raise the tier, so nothing in the task text can push below a floor.
 */
export function decide(p: Policy, valid: boolean, s: Suggestion, f: Features, st: RouterState,
                       cache: CacheState, nowMs: number, outTokens: number, compactedAt: number,
                       contextWindow: (t: TierId) => number, opts: { subtaskKind?: string } = {}): Decision {
  const considered: string[] = [];
  const horizon = p.no_switch.find((r) => r.horizon_calls)?.horizon_calls ?? 5;
  const dwell = p.no_switch.find((r) => r.calls)?.calls ?? 3;
  const current = st.tier;
  const stay = estimateTier(p, current, f.prefix_tokens_est, outTokens, cache, nowMs, horizon, compactedAt);
  const make = (tier: TierId, rule: string, floor: TierId, note = ""): Decision => {
    const spec = p.tiers[String(tier)];
    const sw = tier !== current ? estimateTier(p, tier, f.prefix_tokens_est, outTokens, cache, nowMs, horizon, compactedAt) : undefined;
    return { tier, thinking: spec.thinking, model: tierKey(p, tier), rule, rules_considered: considered, floor,
             switched: tier !== current, stay, switch: sw, note };
  };

  if (!valid) { considered.push("on_invalid_policy"); return make(3, "on_invalid_policy", 3, "policy failed its check; pinned tier 3"); }
  if (st.off) { considered.push("routing-off"); return make(p.pinned_model_when_off, "routing-off", p.pinned_model_when_off, "/route off: pinned"); }

  // Floors (minimum tiers). Computed first, applied after everything else.
  let floor: TierId = 1;
  const raise = (t: TierId, id: string) => { if (t > floor) { floor = t; } considered.push(id); };
  for (const fl of p.floors) {
    if (fl.id === "floor-plan" && f.reason === "user") raise(fl.min_tier, fl.id);
    if (fl.id === "floor-review" && (opts.subtaskKind === "review" || opts.subtaskKind === "plan")) raise(fl.min_tier, fl.id);
    if (fl.id === "floor-sensitive-path" && f.sensitive_paths.length > 0) raise(fl.min_tier, fl.id);
  }
  // Context fit: a tier whose window cannot hold the prompt is not allowed.
  let fitFloor: TierId = 1;
  for (const t of [1, 2, 3] as TierId[]) {
    if (f.prefix_tokens_est + outTokens > contextWindow(t) * p.context_fit.headroom) fitFloor = (Math.min(3, t + 1) as TierId);
  }
  if (fitFloor > 1) { considered.push(p.context_fit.id); if (fitFloor > floor) floor = fitFloor; }

  let tier: TierId = s.tier;
  let rule = `engine:${s.engine}`;

  // Step-up signals from the run.
  for (const u of p.step_up) {
    const hit = (u.id === "up-failed-commands" && f.failed_in_row >= u.at_least)
      || (u.id === "up-failing-tests" && f.failing_test_after_edit)
      || (u.id === "up-repeated-edits" && f.same_file_edits >= u.at_least)
      || (u.id === "up-no-progress" && f.turns_without_progress >= u.at_least);
    if (hit && u.to_tier >= tier) { tier = u.to_tier; rule = u.id; considered.push(u.id); }
  }
  // Only a step-up rule may skip the no-switch checks. An engine that merely prefers a higher tier
  // (e.g. rules' "no clear signal", confidence 0.5) is held to dwell and cost like any other move:
  // tuning run tune-best-2, call 7, stepped 2 -> 3 on that advice after 3 calls and lost a warm cache.
  const steppingUp = tier > current && rule !== `engine:${s.engine}`;

  // Ceiling: once the task's estimated spend reaches the ceiling, no step up above tier 2 (floors still win).
  if (st.spend_usd >= p.cost_ceiling_per_task_usd && tier > 2) { tier = 2; rule = p.ceiling.id; considered.push(p.ceiling.id); }

  // Step-down: only after enough successes in a row, and not to a tier slower than the latency target.
  if (tier < current) {
    const down = p.step_down[0];
    if (f.success_in_row < down.at_least) { considered.push(`${down.id}:not-yet`); tier = current; rule = `${down.id}:not-yet`; }
    else {
      const lat = median(st.latency_ms[tierKey(p, tier)] ?? []);
      if (lat > p.latency_target_ms_per_call) { considered.push(p.latency.id); tier = current; rule = p.latency.id; }
      else { considered.push(down.id); rule = down.id; }
    }
  }

  // No-switch rules, for step-downs and engine moves (a step-up rule for quality is allowed to cost more).
  if (tier !== current && !steppingUp) {
    if (st.calls_on_tier < dwell) { considered.push("stay-min-dwell"); tier = current; rule = "stay-min-dwell"; }
    else {
      const sw = estimateTier(p, tier, f.prefix_tokens_est, outTokens, cache, nowMs, horizon, compactedAt);
      if (sw.horizon_usd >= stay.horizon_usd) { considered.push("stay-cost"); tier = current; rule = "stay-cost"; }
    }
  }

  // Floors last: they can only raise the tier.
  if (tier < floor) { tier = floor; rule = considered.filter((c) => c.startsWith("floor") || c === p.context_fit.id).pop() ?? "floor"; }
  return make(tier, rule, floor, s.reason);
}
