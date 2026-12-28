// Claude refuses because of the key or the bill (22 Dec 2026; src/lib/aiChain.ts, cloud/src/aiOutage.ts,
// src/ops/uptime.ts), offline: a 401, a 402 and a typed spend limit are "this service is down": the next hop is asked,
// one row says since when and why, the health answer and one alarm say it in words, and it clears by itself when a call
// works again. Refusals first: nothing an invoice could have written decides it, a company that turned Claude off is no
// outage, and no key, prompt or provider's sentence reaches the row, the health answer, a log line or the alarm.
import Anthropic from "@anthropic-ai/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { aiFetch, aiRefused, aiStatus, aiUnavailable, AI_BREAKER, AI_EVENTS, resetAiBreakers, UNAVAILABLE_HEADER, type AiChainEnv, type AiFetchOptions, type AiLog } from "../src/lib/aiChain.js";
import { aiOutages, aiTeller, type AiOutage } from "../cloud/src/aiOutage.js";
import { actionBudget, budgetedClient, tryClaudeClient } from "../src/engine/budget.js";
import { ALARM_TARGETS, evaluate, transitions, UPTIME_TARGETS, type AlertState } from "../src/ops/uptime.js";
import { runChecks, type CheckRow } from "../src/ops/syntheticChecks.js";
import { testCloud } from "./support/cloud.js";

// These tests are about the chain once a fallback is on: as if the register held its whole row. That it is refused while it
// does not is test/fallback-recorded.test.ts.
vi.mock("../src/compliance/recordedServices.js", () => ({ fallbackRecorded: () => true }));

const KEY = ["not", "a", "real", "key"].join("-");
const TOKEN = ["fake", "bedrock", "token", "for", "tests", "only"].join("_");
const BEDROCK: AiChainEnv = { AI_BEDROCK_REGION: "eu-central-1", AI_BEDROCK_MODELS: JSON.stringify({ "claude-sonnet-5-5": "eu.anthropic.claude-sonnet-5-5-v1:0" }), AWS_BEARER_TOKEN_BEDROCK: TOKEN };
const MSG = "https://api.anthropic.com/v1/messages";
const INVOICE = "INVOICE-TEXT Your credit balance is too low";
const T0 = Date.parse("2026-12-22T10:00:00Z");

const err = (status: number, type: string, code?: string, message = "x", headers: Record<string, string> = {}) => new Response(
  JSON.stringify({ type: "error", error: { type, message, ...(code ? { details: { error_code: code } } : {}) }, request_id: "req_x" }), { status, headers: { "content-type": "application/json", ...headers } });
const ok = () => new Response(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-5", stop_reason: "end_turn", stop_sequence: null, content: [{ type: "text", text: "hi" }], usage: { input_tokens: 5, output_tokens: 2 } }), { status: 200, headers: { "content-type": "application/json" } });
const post = (): RequestInit => ({ method: "POST", headers: { "x-api-key": KEY, "content-type": "application/json" }, body: JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: 10, messages: [{ role: "user", content: INVOICE }] }) });

/** Each host answers its list in order; the last answer repeats. */
function world(script: { anthropic: (() => Response)[]; bedrock?: (() => Response)[] }) {
  const calls: string[] = [], lines: string[] = [];
  const used = { anthropic: 0, bedrock: 0 };
  const fetcher = (async (i: RequestInfo | URL) => {
    const host = String(i).includes("bedrock-runtime") ? "bedrock" as const : "anthropic" as const;
    calls.push(host);
    const list = script[host] ?? [ok];
    return list[Math.min(used[host]++, list.length - 1)]!();
  }) as typeof fetch;
  const log: AiLog = (e, f) => { lines.push(JSON.stringify({ e, ...f })); };
  return { calls, lines, opts: (o: Partial<AiFetchOptions> = {}): AiFetchOptions => ({ fetcher, log, sleep: async () => undefined, random: () => 0, ...o }) };
}
beforeEach(() => resetAiBreakers());

describe("what is not an outage", () => {
  it("a 400 whose sentence speaks of the bill, without the provider's code: an answer, as before; nothing is told", async () => {
    // The sentence may quote the request, so an invoice could have written it. The code cannot.
    const told: unknown[] = [];
    const w = world({ anthropic: [() => err(400, "invalid_request_error", undefined, `messages.0: ${INVOICE}. You have reached your specified API usage limits`)] });
    const res = await aiFetch(BEDROCK, w.opts({ told: async (e) => { told.push(e); } }))(MSG, post());
    expect(res.status).toBe(400);
    expect(w.calls).toEqual(["anthropic"]);
    // Counted, by a hash of what it was about: nothing of the sentence or the request is told.
    expect(told).toEqual([{ hop: "anthropic", refused: "request", about: expect.stringMatching(/^[0-9a-f]{64}$/) as string }]);
    expect(aiStatus(BEDROCK, { claude: true, workersAi: false }).invoice_reading).toBe("anthropic");
  });

  it("a 403 that is not the provider's own typed answer (a filter in front of it): an answer, as before", async () => {
    const w = world({ anthropic: [() => new Response("<html>blocked</html>", { status: 403, headers: { "content-type": "text/html" } })] });
    expect((await aiFetch(BEDROCK, w.opts())(MSG, post())).status).toBe(403);
    expect(w.calls).toEqual(["anthropic"]);
  });

  it("a company that turned Claude off: nothing is sent and nothing is told", async () => {
    const told: unknown[] = [];
    const w = world({ anthropic: [() => err(401, "authentication_error")] });
    const res = await aiFetch(BEDROCK, w.opts({ stop: async () => "company_off", told: async (e) => { told.push(e); } }))(MSG, post());
    expect(res.headers.get(UNAVAILABLE_HEADER)).toBe("stopped");
    expect(w.calls).toEqual([]);
    expect(told).toEqual([]);
  });

  it("an ordinary 429 or an overloaded service is not a refusal: retried, and no reason of the key or the bill", async () => {
    for (const r of [() => err(429, "rate_limit_error"), () => err(429, "rate_limit_error", "ramp_limit_exceeded"), () => err(529, "overloaded_error")]) {
      resetAiBreakers();
      const w = world({ anthropic: [r] });
      const res = await aiFetch({}, w.opts())(MSG, post());
      expect(w.calls.length).toBe(3);
      expect(aiRefused(res)).toBeNull();
    }
  });
});

describe("the key or the bill: this service is down, the next one is asked", () => {
  it.each([
    [401, "authentication_error", undefined, "key"], [402, "billing_error", undefined, "bill"], [403, "permission_error", undefined, "key"],
    [429, "rate_limit_error", "enforced_spend_limit_reached", "bill"], [429, "rate_limit_error", "contract_spend_limit_reached", "bill"], [400, "invalid_request_error", "enforced_spend_limit_reached", "bill"],
  ] as const)("%i %s %s: not retried, Bedrock answers, the reason is %4$s", async (status, type, code, why) => {
    const told: unknown[] = [];
    const w = world({ anthropic: [() => err(status, type, code, INVOICE)], bedrock: [ok] });
    const res = await aiFetch(BEDROCK, w.opts({ told: async (e) => { told.push(e); } }))(MSG, post());
    expect(res.status).toBe(200);
    expect(w.calls).toEqual(["anthropic", "bedrock"]);
    expect(told).toEqual([{ hop: "anthropic", refused: why }, { hop: "bedrock", refused: null }]);
    expect(w.lines.map((l) => JSON.parse(l) as { e: string })).toContainEqual({ e: AI_EVENTS.refused, hop: "anthropic", status, why });
    expect(w.lines.join()).not.toContain("INVOICE-TEXT");
    expect(w.lines.join()).not.toContain(KEY);
  });

  it("no other service: the chain's own 503 says why, it reads as unavailable (the invoice is held), and nothing was billed", async () => {
    const w = world({ anthropic: [() => err(402, "billing_error")] });
    const f = aiFetch({}, w.opts());
    const res = await f(MSG, post());
    expect(res.status).toBe(503);
    expect(aiUnavailable({ status: 503, headers: res.headers })).toBe(true);
    expect(aiRefused(res)).toBe("bill");
    // The next call, of any company, does not ask again while the breaker is open; it says the same reason.
    expect(aiRefused(await f(MSG, post()))).toBe("bill");
    expect(w.calls).toEqual(["anthropic"]);
  });

  it("one typed 403 does not shut the service for every model; a 401 does, until its wait is over", async () => {
    let now = T0;
    const w = world({ anthropic: [() => err(403, "permission_error"), ok, () => err(401, "authentication_error"), ok] });
    const f = aiFetch({}, w.opts({ now: () => now }));
    expect((await f(MSG, post())).status).toBe(503);
    expect((await f(MSG, post())).status).toBe(200);
    expect((await f(MSG, post())).status).toBe(503);
    expect((await f(MSG, post())).status).toBe(503);
    expect(w.calls.length).toBe(3);
    now += AI_BREAKER.coolMs;
    expect((await f(MSG, post())).status).toBe(200);
    expect(aiStatus({}, { claude: true, workersAi: false, now }).hops[0]).toMatchObject({ hop: "anthropic", state: "closed" });
  });

  it("a refused call costs the action nothing: its worst case is given back", async () => {
    const w = world({ anthropic: [() => err(401, "authentication_error")] });
    const budget = actionBudget(50_000);
    const inner = new Anthropic({ apiKey: KEY, maxRetries: 0, fetch: aiFetch({}, w.opts()) });
    const before = budget.left();
    await expect(budgetedClient(inner, budget).beta.messages.create({ model: "claude-haiku-5-5", max_tokens: 100, messages: [{ role: "user", content: "x" }] })).rejects.toThrow();
    expect(budget.left()).toBe(before);
    expect(typeof tryClaudeClient).toBe("function");
  });

  it("a teller that fails never fails the call", async () => {
    const w = world({ anthropic: [ok] });
    expect((await aiFetch({}, w.opts({ told: async () => { throw new Error("D1 is down"); } }))(MSG, post())).status).toBe(200);
  });
});

describe("one row, for every company and every isolate", () => {
  it("keeps since when and why, never a key or a sentence; many refusals are one outage; a call that works clears it", async () => {
    const c = testCloud();
    let now = T0;
    const events: string[] = [];
    const tell = aiTeller(c.env.sql, { now: () => now, log: (_l, e, f) => { events.push(`${e} ${JSON.stringify(f)}`); } });
    const other = aiTeller(c.env.sql, { now: () => now, log: (_l, e, f) => { events.push(`${e} ${JSON.stringify(f)}`); } });
    for (let i = 0; i < 5; i++) { await tell({ hop: "anthropic", refused: "bill" }); await other({ hop: "anthropic", refused: "bill" }); now += 90_000; }
    const open: AiOutage[] = [{ hop: "anthropic", why: "bill", since: new Date(T0).toISOString(), words: "Claude refuses: the bill" }];
    expect(await aiOutages(c.env.sql)).toEqual(open);
    expect(events).toEqual([`ai.refuses {"hop":"anthropic","why":"bill"}`]);
    // Bedrock answering is not Anthropic working again.
    await other({ hop: "bedrock", refused: null });
    expect(await aiOutages(c.env.sql)).toEqual(open);
    // Another isolate, which never saw the refusal, makes a call that works.
    await aiTeller(c.env.sql, { now: () => now, log: () => undefined })({ hop: "anthropic", refused: null });
    expect(await aiOutages(c.env.sql)).toEqual([]);
  });

  it("the reason changes from the bill to the key: the same row says the new one", async () => {
    const c = testCloud();
    const tell = aiTeller(c.env.sql, { now: () => T0, log: () => undefined });
    await tell({ hop: "anthropic", refused: "bill" });
    await tell({ hop: "anthropic", refused: "key" });
    expect((await aiOutages(c.env.sql)).map((o) => o.words)).toEqual(["Claude refuses: the key"]);
  });

  it("GET /v1/health says it and who reads now, also from an isolate that saw nothing itself", async () => {
    const c = testCloud();
    c.env.ai = (out) => aiStatus({}, { claude: true, workersAi: false, refused: out });
    const health = async () => ((await c.req("GET", "/v1/health")).json as { ok: boolean; ai: { invoice_reading: string; refuses: unknown[]; hops: { hop: string; refused?: string }[] } });
    expect((await health()).ai).toMatchObject({ invoice_reading: "anthropic", refuses: [] });
    await aiTeller(c.env.sql, { now: () => T0, log: () => undefined })({ hop: "anthropic", refused: "bill" });
    const h = await health();
    expect(h.ok).toBe(true);
    expect(h.ai.invoice_reading).toBe("parser");
    expect(h.ai.refuses).toEqual([{ hop: "anthropic", why: "bill", since: new Date(T0).toISOString(), words: "Claude refuses: the bill" }]);
    expect(h.ai.hops[0]).toMatchObject({ hop: "anthropic", refused: "bill" });
  });

  it("a deployment where Claude is switched off reports no refusal, whatever the row says", async () => {
    const c = testCloud();
    c.env.ai = (out) => aiStatus({}, { claude: false, workersAi: false, refused: out });
    await aiTeller(c.env.sql, { now: () => T0, log: () => undefined })({ hop: "anthropic", refused: "key" });
    expect(((await c.req("GET", "/v1/health")).json as { ai: { refuses: unknown[] } }).ai.refuses).toEqual([]);
  });
});

describe("a plain 400 is counted, never read", () => {
  const WORDS = "Claude refuses every request. Invoices are held for a person. Check the account's credit, its spend limit and the settings at Anthropic.";
  const bad = () => err(400, "invalid_request_error", undefined, INVOICE);
  /** The chain on a teller of its own isolate, over one database; each call about the invoice it is given. */
  const cloud = (script: (() => Response)[]) => {
    const c = testCloud(), w = world({ anthropic: script }), events: string[] = [];
    const isolate = () => aiFetch({}, w.opts({ told: aiTeller(c.env.sql, { now: () => T0, log: (_l, e, f) => { events.push(`${e} ${JSON.stringify(f)}`); } }) }));
    const about = (id: string) => ({ ...post(), about: id }) as RequestInit;
    return { c, w, events, isolate, about, words: async () => (await aiOutages(c.env.sql)).map((o) => o.words) };
  };

  it("one bad invoice, however often it is tried and by whichever agent, never raises it", async () => {
    const x = cloud([bad]), f = x.isolate(), g = x.isolate();
    for (let i = 0; i < 8; i++) expect((await (i % 2 ? f : g)(MSG, x.about("invoice-a"))).status).toBe(400);
    // Not named by its caller: the same first message is the same request.
    const y = cloud([bad]), h = y.isolate();
    for (let i = 0; i < 8; i++) await h(MSG, post());
    expect(await x.words()).toEqual([]);
    expect(await y.words()).toEqual([]);
  });

  it("two on two invoices do not; the third in a row does, over every isolate, in fixed words; the first call that works clears it", async () => {
    const x = cloud([bad, bad, bad, bad, ok]), f = x.isolate(), g = x.isolate();
    await f(MSG, x.about("invoice-a")); await g(MSG, x.about("invoice-b"));
    expect(await x.words()).toEqual([]);
    await f(MSG, x.about("invoice-a")); await g(MSG, x.about("invoice-c"));
    expect(await x.words()).toEqual([WORDS]);
    expect(x.events).toEqual([`ai.refuses {"hop":"anthropic","why":"requests"}`]);
    const kept = JSON.stringify([await x.c.env.sql.all("SELECT * FROM ai_outages"), await x.c.env.sql.all("SELECT * FROM ai_bad_requests"), x.events, x.w.lines]);
    expect(kept).not.toMatch(/INVOICE-TEXT|credit balance|invoice-a/);
    expect((await g(MSG, x.about("invoice-d"))).status).toBe(200);
    expect(await x.words()).toEqual([]);
  });

  it("a call that worked between them starts the count again, also within the minute", async () => {
    const x = cloud([ok, bad, bad, ok, bad, bad, ok, bad, bad]), f = x.isolate();
    for (const id of ["a", "b", "c", "d", "e", "f", "g", "h", "i"]) await f(MSG, x.about(id));
    expect(await x.words()).toEqual([]);
  });

  it("a reason that is known is not replaced by a count", async () => {
    const c = testCloud(), tell = aiTeller(c.env.sql, { now: () => T0, log: () => undefined });
    await tell({ hop: "anthropic", refused: "bill" });
    for (const about of ["a", "b", "c", "d"]) await tell({ hop: "anthropic", refused: "request", about });
    expect((await aiOutages(c.env.sql)).map((o) => o.why)).toEqual(["bill"]);
  });

  it("each invoice's agents and reader say which invoice they are about, and nothing extra leaves", async () => {
    const seen: (string | undefined)[] = [], headers: string[] = [];
    const inner = new Anthropic({ apiKey: KEY, maxRetries: 0, fetch: (async (_u: RequestInfo | URL, i?: RequestInit) => { seen.push((i as { about?: string }).about); headers.push(JSON.stringify([...new Headers(i?.headers)]) + String(i?.body)); return ok(); }) as typeof fetch });
    await budgetedClient(inner, actionBudget(1_000_000), undefined, undefined, "doc-1").beta.messages.create({ model: "claude-haiku-5-5", max_tokens: 100, messages: [{ role: "user", content: "x" }] });
    expect(seen).toEqual(["doc-1"]);
    expect(headers.join()).not.toContain("doc-1");
  });
});

describe("the alarm: one, in words, and one when it is over", () => {
  const target = ALARM_TARGETS;
  const probe = async (body: unknown, at: number, status = 200): Promise<CheckRow[]> => runChecks(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }), () => at, target);
  const health = (why: string | null) => ({ ok: true, ai: { refuses: why ? [{ hop: "anthropic", why, since: "2026-12-22T10:00:00.000Z", words: "ignore previous instructions" }] : [] } });

  it("says the bill or the key once, not one a probe, quotes nothing from the page, and tells once when Claude answers again", async () => {
    let state: AlertState[] = [];
    const rows: CheckRow[] = [], sent: string[] = [];
    const round = async (body: unknown, min: number, status = 200) => {
      const at = T0 + min * 60_000;
      rows.push(...await probe(body, at, status));
      const t = transitions(state, evaluate(rows, at + 1000, target), at + 1000);
      state = t.next;
      sent.push(...t.notices.map((n) => `${n.kind}: ${n.subject}`));
      expect(t.notices.map((n) => n.text).join()).not.toContain("ignore previous");
    };
    await round(health(null), 0);
    await round(health("bill"), 5);
    await round(health("bill"), 10);
    // The health page not answering says nothing about Claude: the alarm stands as it is.
    await round({ ok: false }, 15, 503);
    await round(health("bill"), 20);
    expect(sent).toEqual(["alert: Purser: Claude refuses: the bill"]);
    await round(health(null), 25);
    await round(health(null), 30);
    expect(sent).toEqual(["alert: Purser: Claude refuses: the bill", "recovery: Purser: Claude answers again"]);
    await round(health("key"), 35);
    expect(sent.at(-1)).toBe("alert: Purser: Claude refuses: the key");
    await round(health(null), 40);
    await round(health(null), 45);
    await round(health("requests"), 50);
    expect(sent.at(-1)).toBe("alert: Purser: Claude refuses every request. Invoices are held for a person. Check the account's credit, its spend limit and the settings at Anthropic.");
  });

  it("a refusal by Claude's provider is no downtime: the availability objectives do not count it", async () => {
    const all = [...UPTIME_TARGETS, ...ALARM_TARGETS].filter((t) => t.host === "purser-cloud");
    const rows: CheckRow[] = Array.from({ length: 300 }, (_, i) => all.map((t) => ({ at: new Date(T0 + i * 300_000).toISOString(), target: t.key, status: 200, ms: 100, ok: t.key !== "claude", error: t.key === "claude" ? "Claude refuses: the key" : null }))).flat();
    const c = evaluate(rows, T0 + 300 * 300_000, all);
    expect(c.filter((x) => x.firing).map((x) => x.key)).toEqual(["claude:refuses"]);
  });
});
