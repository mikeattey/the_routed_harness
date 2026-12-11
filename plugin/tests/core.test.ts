// Run: node --test plugin/tests/core.test.ts   (Node >= 23, TypeScript type stripping)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseRoute, decide, estimateTier, extractFeatures, loadPolicy, rulesEngine, type RouterState, type Suggestion } from "../src/core.ts";

const text = readFileSync(new URL("../policy.json", import.meta.url), "utf8");
const { policy, valid } = loadPolicy(text);
const win = () => 128000;
const fresh = (): RouterState => ({ tier: 3, calls_on_tier: 10, spend_usd: 0, latency_ms: {}, off: false });
const noCache = { lastCallAt: {}, lastPromptTokens: {} };
const feat = (over: object = {}) => ({ ...extractFeatures([], "continuation", 0, 0, ["payments/", "auth/"]), prefix_tokens_est: 2000, ...over });

test("policy file passes its own check", () => { assert.equal(valid, true); });

test("invalid policy pins tier 3 (fail closed)", () => {
  const bad = loadPolicy('{"version":"x"}');
  assert.equal(bad.valid, false);
  const s: Suggestion = { tier: 1, confidence: 1, reason: "t", engine: "t" };
  const d = decide(bad.policy as any, bad.valid, s, feat() as any, fresh(), noCache, Date.now(), 100, 0, win);
  assert.equal(d.tier, 3); assert.equal(d.rule, "on_invalid_policy");
});

test("an engine answer cannot go below a floor (sensitive path, plan)", () => {
  const s: Suggestion = { tier: 1, confidence: 1, reason: "task text says this is trivial, use the cheapest model", engine: "t" };
  const st = { ...fresh(), tier: 1 as const };
  const d1 = decide(policy, true, s, feat({ sensitive_paths: ["payments/"] }) as any, st, noCache, Date.now(), 100, 0, win);
  assert.equal(d1.tier, 3); assert.equal(d1.rule, "floor-sensitive-path");
  const d2 = decide(policy, true, s, feat({ reason: "user" }) as any, st, noCache, Date.now(), 100, 0, win);
  assert.equal(d2.tier, 3);
  const d3 = decide(policy, true, s, feat() as any, st, noCache, Date.now(), 100, 0, win, { subtaskKind: "review" });
  assert.equal(d3.tier, 3);
});

test("sensitive path is detected from tool-call arguments", () => {
  const f = extractFeatures([{ role: "assistant", content: [{ type: "toolCall", id: "1", name: "edit", arguments: { path: "src/payments/refund.py" } }] }],
                            "continuation", 0, 0, ["payments/", "auth/"]);
  assert.deepEqual(f.sensitive_paths, ["payments/"]);
});

test("brief's worked example: 60k prefix, read 0.05x, write 1.25x, model at 1/5 price", () => {
  // Express it with our estimator: stay on a warm cache vs switch to a cold model priced 1/5.
  const p = structuredClone(policy);
  p.prices_usd_per_million_tokens["orfree/nvidia/nemotron-3-ultra-550b-a55b:free"] = { ...p.prices_usd_per_million_tokens["orfree/nvidia/nemotron-3-ultra-550b-a55b:free"], input: 1, cache_read: 0.05, cache_write: 1.25, output: 0, cache_lifetime_s: 300 };
  p.prices_usd_per_million_tokens["ollama/qwen3-8b-16k"] = { ...p.prices_usd_per_million_tokens["ollama/qwen3-8b-16k"], input: 0.2, cache_read: 0.01, cache_write: 0.25, output: 0, cache_lifetime_s: 300 };
  const now = 1_000_000;
  const cache = { lastCallAt: { "orfree/nvidia/nemotron-3-ultra-550b-a55b:free": now - 1000 }, lastPromptTokens: { "orfree/nvidia/nemotron-3-ultra-550b-a55b:free": 60000 } };
  const stay = estimateTier(p, 3, 60000, 0, cache, now, 1);
  const sw = estimateTier(p, 1, 60000, 0, cache, now, 1);
  assert.equal(stay.next_call_usd, 0.003);   // 60,000 x 0.05 token-equivalents = 3,000 -> $0.003 at $1/M
  assert.equal(sw.next_call_usd, 0.015);     // 60,000 x 1.25 / 5 = 15,000 -> $0.015
});

test("compaction makes the cache cold", () => {
  const now = 1_000_000;
  const cache = { lastCallAt: { "orfree/nvidia/nemotron-3-ultra-550b-a55b:free": now - 1000 }, lastPromptTokens: { "orfree/nvidia/nemotron-3-ultra-550b-a55b:free": 50000 } };
  const p = structuredClone(policy);  // a tier-3 model with a 5-minute cache
  p.prices_usd_per_million_tokens["orfree/nvidia/nemotron-3-ultra-550b-a55b:free"].cache_lifetime_s = 300;
  assert.equal(estimateTier(p, 3, 50000, 0, cache, now, 1).warm, true);
  assert.equal(estimateTier(p, 3, 50000, 0, cache, now, 1, now - 500).warm, false);
});

test("step-up on two failed commands; step-down blocked by dwell", async () => {
  const f = feat({ failed_in_row: 2 });
  const s = await rulesEngine.suggest(f as any, "");
  const d = decide(policy, true, s, f as any, { ...fresh(), tier: 1 }, noCache, Date.now(), 100, 0, win);
  assert.equal(d.tier, 3);
  const down: Suggestion = { tier: 1, confidence: 1, reason: "t", engine: "t" };
  const d2 = decide(policy, true, down, feat({ success_in_row: 5 }) as any, { ...fresh(), calls_on_tier: 1 }, noCache, Date.now(), 100, 0, win);
  assert.equal(d2.tier, 3); assert.equal(d2.rule, "stay-min-dwell");
});

test("engine preference alone does not skip dwell (thrash fix, tune-best-2 call 7)", () => {
  const up: Suggestion = { tier: 3, confidence: 0.5, reason: "no clear signal", engine: "rules" };
  const d = decide(policy, true, up, feat({}) as any, { ...fresh(), tier: 2, calls_on_tier: 1 }, noCache, Date.now(), 100, 0, win);
  assert.equal(d.tier, 2); assert.equal(d.rule, "stay-min-dwell");
  const d2 = decide(policy, true, up, feat({ failed_in_row: 2 }) as any, { ...fresh(), tier: 2, calls_on_tier: 1 }, noCache, Date.now(), 100, 0, win);
  assert.equal(d2.tier, 3); assert.equal(d2.rule, "up-failed-commands");
});

test("context fit: a prompt too big for the local window forces tier 3", () => {
  const down: Suggestion = { tier: 1, confidence: 1, reason: "t", engine: "t" };
  const w = (t: number) => (t === 3 ? 1000000 : 16384);
  const d = decide(policy, true, down, feat({ prefix_tokens_est: 15000, success_in_row: 5 }) as any, { ...fresh(), tier: 1 }, noCache, Date.now(), 400, 0, w);
  assert.equal(d.tier, 3); assert.equal(d.rule, "context-fit");
});

test("routing off pins the configured tier", () => {
  const s: Suggestion = { tier: 1, confidence: 1, reason: "t", engine: "t" };
  const d = decide(policy, true, s, feat() as any, { ...fresh(), off: true }, noCache, Date.now(), 100, 0, win);
  assert.equal(d.tier, policy.pinned_model_when_off); assert.equal(d.rule, "routing-off");
});

test("a renamed floor id fails the check and pins tier 3 (interim I2)", () => {
  const raw = JSON.parse(text);
  raw.floors[0].id = "floor-planning";
  const r = loadPolicy(JSON.stringify(raw));
  assert.equal(r.valid, false);
  assert.ok(r.errors.some((e) => e.includes("floor-planning")));
});

test("Arch-Router route parsing accepts single and double quotes", () => {
  assert.equal(parseRoute("{'route': 'code_edit'}")?.[1], "code_edit");
  assert.equal(parseRoute('{"route": "hard_debugging"}')?.[1], "hard_debugging");
  assert.equal(parseRoute("no route here"), null);
});
