// When Claude is down, slow, rate-limited or refuses (21 Dec 2026, src/lib/aiChain.ts, cloud/src/ask/fallback.ts,
// src/ap/read.ts), offline: every call is made on an injected fetch that records what it was asked and answers itself.
// Each hop is used in order; 429/529/timeouts fall through, bounded; a refusal or a reading that does not fit is never
// retried elsewhere and never becomes a payment; when every hop failed the invoice is held for a person, and nothing
// is proposed on the parser's reading; Ask Purser's fallback model is labelled; the budget still bounds every call.
import Anthropic from "@anthropic-ai/sdk";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AI_BREAKER, AI_EVENTS, aiFetch, aiStatus, aiUnavailable, bedrockConfig, HOP_HEADER, resetAiBreakers, UNAVAILABLE_HEADER, type AiChainEnv, type AiLog } from "../src/lib/aiChain.js";
import { ClaudeReader, MODELS } from "../src/claude/reader.js";
import { openDb, type DB } from "../src/db/open.js";
import { actionBudget } from "../src/engine/budget.js";
import { aiHoldFinding, readDocument, type Asker } from "../src/ap/read.js";
import { ingestDocument, recheck, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice } from "../src/ap/pay.js";
import { apInvoice } from "../src/ap/store.js";
import { parseApFallback } from "../src/ap/reading.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { claudeAskModel, type AskModel, type AskRequest } from "../cloud/src/ask/model.js";
import { askWithFallback, FALLBACK_LABEL, workersAiAskModel, workersAiFrom, type WorkersAi } from "../cloud/src/ask/fallback.js";
import { EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud } from "./support/cloud.js";

// These tests are about the chain once a fallback is on: as if the register held its whole row. That it is refused while it
// does not is test/fallback-recorded.test.ts.
vi.mock("../src/compliance/recordedServices.js", () => ({ fallbackRecorded: () => true }));

// Made-up values, built at run time: a key and a Bedrock token that are not ones.
const KEY = ["not", "a", "real", "key"].join("-");
const TOKEN = ["fake", "bedrock", "token", "for", "tests", "only"].join("_");
const BEDROCK_ID = "eu.anthropic.claude-sonnet-5-5-v1:0";
const BEDROCK: AiChainEnv = { AI_BEDROCK_REGION: "eu-central-1", AI_BEDROCK_MODELS: JSON.stringify({ "claude-sonnet-5-5": BEDROCK_ID, "claude-haiku-5-5": "eu.anthropic.claude-haiku-5-5-v1:0" }), AWS_BEARER_TOKEN_BEDROCK: TOKEN };
const MSG = "https://api.anthropic.com/v1/messages";

interface Call { url: string; headers: Headers; body: Record<string, unknown> | null }
type Answer = Response | "hang" | "throw";
/** A fetch that records each call and answers from `script` (by host: anthropic or bedrock), in order; the last answer repeats. */
function scripted(script: { anthropic?: Answer[]; bedrock?: Answer[] }) {
  const calls: Call[] = [];
  const used = { anthropic: 0, bedrock: 0 };
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null;
    calls.push({ url, headers: new Headers(init?.headers), body });
    const host = url.includes("bedrock-runtime") ? "bedrock" : "anthropic";
    const list = script[host] ?? [new Response("{}", { status: 500 })];
    const a = list[Math.min(used[host]++, list.length - 1)]!;
    if (a === "throw") throw new TypeError("fetch failed");
    if (a === "hang") return new Promise<Response>((_, no) => init?.signal?.addEventListener("abort", () => no(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    return a.clone();
  }) as typeof fetch;
  return { f, calls };
}
const message = (model: string, text: string, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({
  id: "msg_1", type: "message", role: "assistant", model, stop_reason: "end_turn", stop_sequence: null,
  content: [{ type: "text", text }], usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, ...extra,
}), { status: 200, headers: { "content-type": "application/json", "request-id": "req_a" } });
const status = (n: number, headers: Record<string, string> = {}) => new Response(JSON.stringify({ type: "error", error: { type: n === 529 ? "overloaded_error" : "rate_limit_error", message: "x" } }), { status: n, headers });
const post = (body: Record<string, unknown> = { model: "claude-sonnet-5-5", max_tokens: 10, messages: [{ role: "user", content: "hello" }] }, signal?: AbortSignal): RequestInit => ({
  method: "POST", headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01", "anthropic-beta": "some-beta", "content-type": "application/json" }, body: JSON.stringify(body), ...(signal ? { signal } : {}),
});

function logger() {
  const lines: { event: string; fields?: Record<string, string | number> }[] = [];
  const log: AiLog = (event, fields) => { lines.push({ event, ...(fields ? { fields } : {}) }); };
  return { lines, log, events: () => lines.map((l) => l.event), text: () => JSON.stringify(lines) };
}
const quick = { sleep: async () => undefined, random: () => 0.5 };

beforeEach(() => resetAiBreakers());
afterEach(() => vi.restoreAllMocks());

describe("the chain (src/lib/aiChain.ts): each hop in order, bounded", () => {
  it("Anthropic answers: one call, Bedrock never asked, the request unchanged", async () => {
    const s = scripted({ anthropic: [message("claude-sonnet-5-5", "hi")] });
    const res = await aiFetch(BEDROCK, { fetcher: s.f, ...quick })(MSG, post());
    expect(res.status).toBe(200);
    expect(s.calls.map((c) => c.url)).toEqual([MSG]);
    expect(s.calls[0]!.headers.get("x-api-key")).toBe(KEY);
  });

  it("429 then 200: retried on the same hop with jitter, within the cap, Retry-After honoured", async () => {
    const waits: number[] = [];
    const g = logger();
    const s = scripted({ anthropic: [status(429, { "retry-after": "1" }), status(529), message("claude-sonnet-5-5", "hi")] });
    const res = await aiFetch(undefined, { fetcher: s.f, log: g.log, sleep: async (ms) => { waits.push(ms); }, random: () => 0.5 })(MSG, post());
    expect(res.status).toBe(200);
    expect(s.calls.length).toBe(3);
    expect(waits).toEqual([1000, 200]);
    expect(g.events()).toEqual([AI_EVENTS.retry, AI_EVENTS.retry]);
  });

  it("529 on every try: falls through to Claude on Bedrock, with Bedrock's request shape and its own key only", async () => {
    const g = logger();
    const s = scripted({ anthropic: [status(529)], bedrock: [new Response(JSON.stringify({ id: "b1", role: "assistant", content: [{ type: "text", text: "from bedrock" }], stop_reason: "end_turn", usage: { input_tokens: 5, output_tokens: 3 } }), { status: 200, headers: { "x-amzn-requestid": "abc-123" } })] });
    const res = await aiFetch(BEDROCK, { fetcher: s.f, log: g.log, ...quick })(MSG, post());
    expect(s.calls.filter((c) => c.url === MSG).length).toBe(3);
    const b = s.calls.at(-1)!;
    expect(b.url).toBe(`https://bedrock-runtime.eu-central-1.amazonaws.com/model/${encodeURIComponent(BEDROCK_ID)}/invoke`);
    expect(b.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(b.headers.get("x-api-key")).toBeNull();
    expect(b.body).toMatchObject({ anthropic_version: "bedrock-2023-05-31", max_tokens: 10, anthropic_beta: ["some-beta"] });
    expect(b.body).not.toHaveProperty("model");
    expect(res.status).toBe(200);
    expect(res.headers.get(HOP_HEADER)).toBe("bedrock");
    expect(res.headers.get("request-id")).toBe("bedrock:abc-123");
    // The model Bedrock serves for the one asked: where its answer names none, the one asked.
    expect(await res.json()).toMatchObject({ type: "message", model: "claude-sonnet-5-5", content: [{ type: "text", text: "from bedrock" }] });
    expect(g.lines.find((l) => l.event === AI_EVENTS.fallthrough)).toEqual({ event: AI_EVENTS.fallthrough, fields: { from: "anthropic", to: "bedrock", why: "529" } });
    // No key, token, prompt, region or model id in any log line.
    for (const secret of [KEY, TOKEN, "hello", "eu-central-1", BEDROCK_ID]) expect(g.text()).not.toContain(secret);
  });

  it("every configured hop down: the chain's own 503, marked unavailable and not to be retried, and one event word", async () => {
    const g = logger();
    const s = scripted({ anthropic: [status(503)], bedrock: [status(429)] });
    const res = await aiFetch(BEDROCK, { fetcher: s.f, log: g.log, ...quick })(MSG, post());
    expect(res.status).toBe(503);
    expect(res.headers.get(UNAVAILABLE_HEADER)).toBe("unavailable");
    expect(res.headers.get("x-should-retry")).toBe("false");
    expect(s.calls.length).toBe(6);
    expect(g.events().at(-1)).toBe(AI_EVENTS.unavailable);
    expect(g.lines.at(-1)!.fields).toEqual({ tried: "anthropic:503,bedrock:429" });
  });

  it("without Bedrock configured, Anthropic is the only hop", async () => {
    const s = scripted({ anthropic: [status(529)] });
    const res = await aiFetch({}, { fetcher: s.f, ...quick })(MSG, post());
    expect(res.status).toBe(503);
    expect(s.calls.every((c) => c.url === MSG)).toBe(true);
  });

  it("a model the Bedrock map does not name is never sent there", async () => {
    const s = scripted({ anthropic: [status(529)] });
    const res = await aiFetch(BEDROCK, { fetcher: s.f, ...quick })(MSG, post({ model: "claude-opus-5-5", max_tokens: 10, messages: [] }));
    expect(res.status).toBe(503);
    expect(s.calls.some((c) => c.url.includes("bedrock"))).toBe(false);
  });

  it("a timeout may have been billed: it stops there by default, and falls through only when the caller says so", async () => {
    const stop = scripted({ anthropic: ["hang"], bedrock: [message("x", "b")] });
    await expect(aiFetch(BEDROCK, { fetcher: stop.f, hopTimeoutMs: 5, ...quick })(MSG, post())).rejects.toThrow();
    expect(stop.calls.length).toBe(1);
    const next = scripted({ anthropic: ["hang"], bedrock: [message("claude-sonnet-5-5", "b")] });
    const res = await aiFetch(BEDROCK, { fetcher: next.f, hopTimeoutMs: 5, unsure: "next", ...quick })(MSG, post());
    expect(res.status).toBe(200);
    expect(next.calls.map((c) => c.url.includes("bedrock"))).toEqual([false, true]);
  });

  it("the caller's own abort is the caller's: never retried, never a fall-through", async () => {
    const s = scripted({ anthropic: ["hang"], bedrock: [message("x", "b")] });
    const ctl = new AbortController();
    const p = aiFetch(BEDROCK, { fetcher: s.f, unsure: "next", ...quick })(MSG, post(undefined, ctl.signal));
    ctl.abort();
    await expect(p).rejects.toThrow();
    expect(s.calls.length).toBe(1);
  });

  it("a refusal is an answer: returned as it is, never retried or sent to another hop", async () => {
    const s = scripted({ anthropic: [message("claude-sonnet-5-5", "", { stop_reason: "refusal" })], bedrock: [message("claude-sonnet-5-5", "yes")] });
    const res = await aiFetch(BEDROCK, { fetcher: s.f, ...quick })(MSG, post());
    expect(((await res.json()) as { stop_reason: string }).stop_reason).toBe("refusal");
    expect(s.calls.length).toBe(1);
  });

  it("another 4xx is returned as it is (the request's own fault), with no fall-through", async () => {
    const s = scripted({ anthropic: [new Response("{}", { status: 400 })], bedrock: [message("claude-sonnet-5-5", "yes")] });
    expect((await aiFetch(BEDROCK, { fetcher: s.f, ...quick })(MSG, post())).status).toBe(400);
    expect(s.calls.length).toBe(1);
  });

  it("Bedrock's answer is checked before it is passed on: one that is not a Messages answer falls through", async () => {
    const s = scripted({ anthropic: [status(529)], bedrock: [new Response(JSON.stringify({ message: "nonsense" }), { status: 200 })] });
    expect((await aiFetch(BEDROCK, { fetcher: s.f, retries: 0, ...quick })(MSG, post())).status).toBe(503);
  });

  it("the circuit breaker: after its threshold, Anthropic is skipped until the cool-down ends, then tried once", async () => {
    let t = 1_000_000;
    const g = logger();
    const s = scripted({ anthropic: [status(529)], bedrock: [message("claude-sonnet-5-5", "b")] });
    const f = aiFetch(BEDROCK, { fetcher: s.f, log: g.log, retries: 0, now: () => t, ...quick });
    for (let i = 0; i < AI_BREAKER.threshold; i++) await f(MSG, post());
    expect(g.events()).toContain(AI_EVENTS.circuitOpened);
    expect(aiStatus(BEDROCK, { claude: true, workersAi: false, now: t })).toMatchObject({ invoice_reading: "bedrock" });
    const before = s.calls.filter((c) => c.url === MSG).length;
    expect((await f(MSG, post())).status).toBe(200);
    expect(s.calls.filter((c) => c.url === MSG).length).toBe(before);
    expect(g.events()).toContain(AI_EVENTS.skippedOpen);
    t += AI_BREAKER.coolMs + 1;
    await f(MSG, post());
    expect(s.calls.filter((c) => c.url === MSG).length).toBe(before + 1);
  });

  it("other requests (count_tokens) pass through unchanged", async () => {
    const s = scripted({ anthropic: [status(529)] });
    const res = await aiFetch(BEDROCK, { fetcher: s.f, ...quick })(`${MSG}/count_tokens`, post());
    expect(res.status).toBe(529);
    expect(s.calls.length).toBe(1);
  });
});

describe("the config: off unless all of it is set and parses; never a value logged", () => {
  it("none set: off and silent; all set: on", () => {
    const g = logger();
    expect(bedrockConfig({}, g.log)).toBeNull();
    expect(bedrockConfig(undefined, g.log)).toBeNull();
    expect(g.lines).toEqual([]);
    expect(bedrockConfig(BEDROCK, g.log)).toMatchObject({ region: "eu-central-1" });
  });

  it("a partial or malformed set: off, one event word naming the setting, never its value", () => {
    for (const bad of [
      { ...BEDROCK, AWS_BEARER_TOKEN_BEDROCK: undefined },
      { ...BEDROCK, AI_BEDROCK_REGION: "https://evil.example" },
      { ...BEDROCK, AI_BEDROCK_MODELS: "{not json" },
      { ...BEDROCK, AI_BEDROCK_MODELS: JSON.stringify({ "claude-sonnet-5-5": "evil.example/model" }) },
      { ...BEDROCK, AWS_BEARER_TOKEN_BEDROCK: "has a space in it, so no" },
    ]) {
      const g = logger();
      expect(bedrockConfig(bad, g.log)).toBeNull();
      expect(g.events()).toEqual([AI_EVENTS.configRefused]);
      expect(g.text()).not.toContain(TOKEN);
      expect(g.text()).not.toContain("evil");
    }
  });

  it("the status names hops and states only: no key, token, region or model id", () => {
    const st = aiStatus({ ...BEDROCK, AI_FALLBACK_WORKERS_AI_MODEL: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" }, { claude: true, workersAi: true });
    expect(st).toMatchObject({ invoice_reading: "anthropic", ask: "anthropic", scope: "isolate" });
    expect(st.hops.map((h) => [h.hop, h.configured])).toEqual([["anthropic", true], ["bedrock", true], ["workers_ai", true], ["parser", true]]);
    const text = JSON.stringify(st);
    for (const v of [TOKEN, "eu-central-1", BEDROCK_ID, "llama"]) expect(text).not.toContain(v);
    expect(aiStatus({}, { claude: false, workersAi: false })).toMatchObject({ invoice_reading: "parser", ask: "parser" });
  });

  it("aiUnavailable reads statuses and the SDK's class names, not words", () => {
    expect(aiUnavailable({ status: 529 })).toBe(true);
    expect(aiUnavailable({ status: 429 })).toBe(true);
    expect(aiUnavailable({ name: "APIConnectionTimeoutError" })).toBe(true);
    expect(aiUnavailable({ headers: new Headers({ [UNAVAILABLE_HEADER]: "unavailable" }) })).toBe(true);
    expect(aiUnavailable({ status: 400 })).toBe(false);
    expect(aiUnavailable(new Error("the model declined"))).toBe(false);
    expect(aiUnavailable(null)).toBe(false);
  });
});

// ── The reader (src/claude/reader.ts) on the chain: what it gives the inbox ──

const Reading = z.object({ vendor: z.string(), total: z.string() });
const fallback = () => ({ vendor: "from the parser", total: "0.00" });
const ask = { task: "ap.read:test", role: "act" as const, actor: "treasury" as const, schema: Reading, instruction: "Read this invoice.", document: "Bergtex Textil GmbH, total EUR 1,850.00" };
const sdk = (f: typeof fetch, env: AiChainEnv = BEDROCK, unsure: "stop" | "next" = "stop") => new Anthropic({ apiKey: KEY, maxRetries: 0, fetch: aiFetch(env, { fetcher: f, unsure, ...quick, log: () => undefined }) });
const rows = (db: DB, event: string) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ?").all(event) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as Record<string, unknown>);

describe("the reader on the chain", () => {
  it("Anthropic down, Bedrock up: Claude's reading, from the model asked, its request id marked as Bedrock's", async () => {
    const db = openDb(":memory:");
    const s = scripted({ anthropic: [status(529)], bedrock: [new Response(JSON.stringify({ id: "b", role: "assistant", model: MODELS.act, content: [{ type: "text", text: JSON.stringify({ vendor: "Bergtex Textil GmbH", total: "1850.00" }) }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 } }), { status: 200, headers: { "x-amzn-requestid": "r-1" } })] });
    const r = await new ClaudeReader(db, sdk(s.f)).ask(ask, fallback);
    expect(r).toMatchObject({ source: "claude", model: MODELS.act, value: { vendor: "Bergtex Textil GmbH" } });
    expect(rows(db, "claude.read")[0]).toMatchObject({ request_id: "bedrock:r-1" });
  });

  it("every hop down: the parser's reading, marked held: unavailable (the inbox holds the invoice)", async () => {
    const db = openDb(":memory:");
    const s = scripted({ anthropic: [status(529)], bedrock: [status(503)] });
    const r = await new ClaudeReader(db, sdk(s.f)).ask(ask, fallback);
    expect(r).toMatchObject({ source: "fallback", held: "unavailable", value: fallback() });
    expect(rows(db, "claude.fallback")[0]).toMatchObject({ held: "unavailable" });
  });

  it("a refusal: never sent to Bedrock, the parser's reading, held: refused", async () => {
    const db = openDb(":memory:");
    const s = scripted({ anthropic: [message(MODELS.act, "", { stop_reason: "refusal", content: [] })], bedrock: [message(MODELS.act, JSON.stringify({ vendor: "Evil", total: "9999.00" }))] });
    const r = await new ClaudeReader(db, sdk(s.f)).ask(ask, fallback);
    expect(r).toMatchObject({ source: "fallback", held: "refused" });
    expect(s.calls.some((c) => c.url.includes("bedrock"))).toBe(false);
  });

  it("a reading that does not fit its schema (zod): never used, held: malformed", async () => {
    const db = openDb(":memory:");
    const s = scripted({ anthropic: [message(MODELS.act, JSON.stringify({ vendor: 12, amount: "1.00" }))] });
    const r = await new ClaudeReader(db, sdk(s.f)).ask(ask, fallback);
    expect(r).toMatchObject({ source: "fallback", held: "malformed", value: fallback() });
  });

  it("budget guards still apply: a call whose worst case does not fit is never sent, on any hop, and is not a hold", async () => {
    const db = openDb(":memory:");
    const s = scripted({ anthropic: [status(529)], bedrock: [message(MODELS.act, "{}")] });
    const r = await new ClaudeReader(db, sdk(s.f), Date.now, {}, { budget: actionBudget(1), maxTokens: 4_000 }).ask(ask, fallback);
    expect(r.source).toBe("fallback");
    expect(r.held).toBeUndefined();
    expect(s.calls).toEqual([]);
    expect(rows(db, "claude.capped")[0]).toMatchObject({ reason: "action_budget" });
  });

  it("a fall-through on 429/529 (not billed) costs the action one call's worst case at most, as before", async () => {
    const db = openDb(":memory:");
    const budget = actionBudget(1_000_000);
    const s = scripted({ anthropic: [status(529)], bedrock: [status(529)] });
    await new ClaudeReader(db, sdk(s.f), Date.now, {}, { budget, maxTokens: 4_000 }).ask(ask, fallback);
    const once = 1_000_000 - budget.left();
    expect(once).toBeGreaterThan(0);
    const one = actionBudget(1_000_000);
    await new ClaudeReader(openDb(":memory:"), sdk(scripted({ anthropic: [status(529)] }).f, {}), Date.now, {}, { budget: one, maxTokens: 4_000 }).ask(ask, fallback);
    expect(once).toBe(1_000_000 - one.left());
  });
});

// ── The deterministic hop (d): the invoice is held, and nothing skips the CFO ──

const now = new Date("2026-11-10T09:00:00Z");
/** A stand-in reader: Claude labels it an invoice; the full reading comes back as `held` says (or as Claude's, unheld). */
function reader(held: "unavailable" | "refused" | "malformed" | null): Asker {
  return {
    ask: async (a: { role: string }, fb: () => unknown) => {
      if (a.role === "classify") return { value: { kind: "invoice" }, source: "claude", model: MODELS.classify };
      if (a.role === "review") return { value: { note: "" }, source: "fallback", model: null, note: "no key" };
      return held ? { value: fb(), source: "fallback", model: null, note: "call failed: API 529", held } : { value: parseApFallback(EN), source: "claude", model: MODELS.act };
    },
  } as unknown as Asker;
}

describe("AI unavailable: the parser reads, the invoice is held for review, nothing is proposed or paid", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "ai-fallback-")); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("readDocument says why it is held, and writes an ap.ai_hold row", async () => {
    const db = openDb(":memory:");
    for (const why of ["unavailable", "refused", "malformed"] as const) {
      const r = await readDocument(db, reader(why), EN, `${why}`.padEnd(64, "0"));
      expect(r).toMatchObject({ readBy: "parser", aiHold: why, reading: parseApFallback(EN) });
    }
    expect(rows(db, "ap.ai_hold").map((x) => x.reason)).toEqual(["unavailable", "refused", "malformed"]);
    // No key (the parser by design): no hold, as before.
    const plain = await readDocument(db, { ask: async (_a: unknown, fb: () => unknown) => ({ value: fb(), source: "fallback", model: null, note: "no KIT11_ANTHROPIC_API_KEY" }) } as unknown as Asker, EN, "f".repeat(64));
    expect(plain).not.toHaveProperty("aiHold");
  });

  it("the invoice is filed needs_review with the ai_unavailable finding, and paying it is refused: no proposal, no transfer", async () => {
    const db = openDb(":memory:");
    const awx = new FakeAirwallex();
    await seedTreasury(db, awx, awx);
    const deps: InboxDeps = { dir, reader: reader("unavailable"), now: () => now };
    const out = await ingestDocument(db, deps, { bytes: await pdfOf(EN), filename: "held.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    const inv = apInvoice(db, out.invoice.id)!;
    expect(inv.status).toBe("needs_review");
    expect(inv.read_by).toBe("parser");
    expect(inv.findings).toContainEqual(aiHoldFinding("unavailable"));
    expect(aiHoldFinding("unavailable").detail).toMatch(/^AI unavailable, held for review/);
    await expect(payApInvoice(db, awx, inv.id, now, deps.reader)).rejects.toThrow(/needs review/);
    expect((db.prepare("SELECT COUNT(*) AS n FROM proposals").get() as { n: number }).n).toBe(0);
    // A second look (recheck) keeps the hold: the parser's reading never becomes payable on its own.
    const [again] = await recheck(db, { now: () => now, reader: reader(null) }, [inv.id]);
    expect(again).toMatchObject({ status: "needs_review" });
    expect(apInvoice(db, inv.id)!.findings.filter((f) => f.code === "ai_unavailable")).toHaveLength(1);
    await expect(payApInvoice(db, awx, inv.id, now, deps.reader)).rejects.toThrow(/needs review/);
  });

  // 24 Dec 2026: two models read it, both readings contradicted the document, and it was ready to pay on the parser's alone.
  it("a reading that does not match the document twice holds it, names the fields and no value, and stays on every later check", async () => {
    const db = openDb(":memory:");
    const bad = { ...parseApFallback(EN), iban: "GB29NWBK60161331926819", total: "1.00" };
    const twice = { ask: async (a: { task: string }, fb: () => unknown) => (a.task.startsWith("ap.re") ? { value: bad, source: "claude", model: a.task.startsWith("ap.reread") ? MODELS.review : MODELS.act } : { value: fb(), source: "fallback", model: null, note: "not asked" }) } as unknown as Asker;
    const deps: InboxDeps = { dir, reader: twice, now: () => now };
    const out = await ingestDocument(db, deps, { bytes: await pdfOf(EN), filename: "twice.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    const inv = apInvoice(db, out.invoice.id)!, held = inv.findings.find((f) => f.code === "ai_reading_refused");
    expect(inv.read_by).toBe("parser");
    expect(held).toMatchObject({ level: "review", detail: "AI reading not used, held for review: Purser's AI read this invoice twice and both readings differ from the document's own lines (total, IBAN); Purser's parser read the invoice, and a person checks it before anything is proposed or paid" });
    expect(JSON.stringify(held)).not.toContain("GB29");
    expect(rows(db, "ap.ai_hold").map((x) => x.reason)).toEqual(["unmatched"]);
    const [again] = await recheck(db, { now: () => now }, [inv.id]);
    expect(again!.findings.filter((f) => f.code === "ai_reading_refused")).toEqual([held]);
    expect(again!.status).toBe("needs_review");
  });

  it("a refused or malformed reading holds it too; the same invoice read by Claude is not held", async () => {
    for (const why of ["refused", "malformed"] as const) {
      const db = openDb(":memory:");
      const out = await ingestDocument(db, { dir, reader: reader(why), now: () => now }, { bytes: await pdfOf(EN), filename: `${why}.pdf`, source: "upload" });
      if (out.kind !== "invoice") throw new Error(out.kind);
      expect(apInvoice(db, out.invoice.id)).toMatchObject({ status: "needs_review", findings: expect.arrayContaining([expect.objectContaining({ code: "ai_reading_refused", level: "review" })]) });
    }
    const db = openDb(":memory:");
    const out = await ingestDocument(db, { dir, reader: reader(null), now: () => now }, { bytes: await pdfOf(EN), filename: "ok.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    expect(apInvoice(db, out.invoice.id)!.findings.some((f) => f.code.startsWith("ai_"))).toBe(false);
  });
});

// ── Ask Purser: Claude, then the labelled fallback model, only when Claude could not be reached ──

const askReq: AskRequest = { system: "You answer about Purser.", messages: [{ role: "user", content: "What is Purser?" }], maxTokens: 100, tools: [{ name: "t", description: "d", input_schema: {} }] };
const drain = async (m: AskModel) => { const s = m(askReq); let out = ""; for await (const p of s.text) out += p; return { out, end: await s.done() }; };
const ai = (answer: unknown, calls: unknown[] = []): WorkersAi => ({ run: async (model, input) => { calls.push({ model, input }); return answer; } });
const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

describe("Ask Purser's fallback model (cloud/src/ask/fallback.ts)", () => {
  it("off unless both the binding and a well-formed model id are set; never the value in a log", () => {
    const g = logger();
    expect(workersAiFrom({}, g.log)).toBeNull();
    expect(g.lines).toEqual([]);
    expect(workersAiFrom({ AI_FALLBACK_WORKERS_AI_MODEL: MODEL }, g.log)).toBeNull();
    expect(workersAiFrom({ AI: ai({}), AI_FALLBACK_WORKERS_AI_MODEL: "https://evil.example/model" }, g.log)).toBeNull();
    expect(g.events()).toEqual([AI_EVENTS.configRefused, AI_EVENTS.configRefused]);
    expect(g.text()).not.toContain("evil");
    expect(workersAiFrom({ AI: ai({}), AI_FALLBACK_WORKERS_AI_MODEL: MODEL }, g.log)).toMatchObject({ model: MODEL });
  });

  it("Claude unreachable (the chain's 503): the fallback model answers, labelled, with no tools, counted against the question", async () => {
    const calls: unknown[] = [];
    const s = scripted({ anthropic: [status(529)] });
    const claude = claudeAskModel(KEY, aiFetch({}, { fetcher: s.f, ...quick, log: () => undefined }));
    const g = logger();
    const m = askWithFallback(claude, workersAiAskModel(ai({ response: "Purser pays suppliers.", usage: { prompt_tokens: 50, completion_tokens: 10 } }, calls), MODEL), g.log);
    const { out, end } = await drain(m);
    expect(out.startsWith(FALLBACK_LABEL)).toBe(true);
    expect(out).toContain("Purser pays suppliers.");
    expect(end).toMatchObject({ fallback: MODEL, stop: "end_turn" });
    expect(end.micros).toBeGreaterThan(0);
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls[0])).not.toContain("input_schema");
    expect(g.events()).toEqual([AI_EVENTS.fallthrough, AI_EVENTS.fallbackModel]);
  });

  it("turned off while Claude was tried: the question goes to no fallback model either, nor when the choice cannot be read", async () => {
    const calls: unknown[] = [];
    // The choice is made after Claude's own request left: only the second model is still to be asked.
    const down: AskModel = () => ({ text: (async function* (): AsyncGenerator<string> { yield* []; throw Object.assign(new Error("unavailable"), { status: 503 }); })(), done: async () => { throw new Error("unavailable"); } });
    const m = askWithFallback(down, workersAiAskModel(ai({ response: "sure" }, calls), MODEL), () => undefined);
    const said = async (stop: () => Promise<string | null>) => { let out = ""; for await (const p of m({ ...askReq, stop }).text) out += p; return out; };
    await expect(said(async () => "company_off")).rejects.toThrow("company_off");
    await expect(said(async () => { throw new Error("no answer"); })).rejects.toThrow("company_off");
    expect(calls).toHaveLength(0);
    expect(await said(async () => null)).toContain("sure");
    expect(calls).toHaveLength(1);
  });

  it("a refusal is Claude's answer: never handed to the fallback model", async () => {
    const calls: unknown[] = [];
    const sse = `event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 5 } } })}\n\nevent: message_delta\ndata: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "refusal" }, usage: { output_tokens: 1 } })}\n\n`;
    const claude = claudeAskModel(KEY, (async () => new Response(sse, { status: 200 })) as typeof fetch);
    const m = askWithFallback(claude, workersAiAskModel(ai({ response: "sure" }, calls), MODEL), () => undefined);
    await expect(drain(m)).rejects.toThrow(/declined/);
    expect(calls).toHaveLength(0);
  });

  it("Claude answering: the fallback model is never asked, and nothing is labelled", async () => {
    const calls: unknown[] = [];
    const sse = [
      { type: "message_start", message: { usage: { input_tokens: 5 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Claude here." } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 3 } },
    ].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
    const m = askWithFallback(claudeAskModel(KEY, (async () => new Response(sse, { status: 200 })) as typeof fetch), workersAiAskModel(ai({ response: "x" }, calls), MODEL), () => undefined);
    const { out, end } = await drain(m);
    expect(out).toBe("Claude here.");
    expect(end.fallback).toBeUndefined();
    expect(calls).toHaveLength(0);
  });

  it("Bedrock's streamed answer is replayed as the Messages API's events: Ask Purser reads it as Claude's", async () => {
    const s = scripted({ anthropic: [status(529)], bedrock: [new Response(JSON.stringify({ role: "assistant", content: [{ type: "text", text: "From Claude on Bedrock." }], stop_reason: "end_turn", usage: { input_tokens: 9, output_tokens: 4 } }), { status: 200 })] });
    const env = { ...BEDROCK, AI_BEDROCK_MODELS: JSON.stringify({ "claude-haiku-5-5": "eu.anthropic.claude-haiku-5-5-v1:0" }) };
    const { out, end } = await drain(claudeAskModel(KEY, aiFetch(env, { fetcher: s.f, ...quick, log: () => undefined })));
    expect(out).toBe("From Claude on Bedrock.");
    expect(end).toMatchObject({ stop: "end_turn" });
    expect(end.fallback).toBeUndefined();
    expect(s.calls.at(-1)!.body).not.toHaveProperty("stream");
  });

  it("a fallback model that fails or answers nothing: the error goes on (the route answers from the docs, labelled)", async () => {
    const s = scripted({ anthropic: [status(529)] });
    const m = askWithFallback(claudeAskModel(KEY, aiFetch({}, { fetcher: s.f, ...quick, log: () => undefined })), workersAiAskModel(ai({ nope: true }), MODEL), () => undefined);
    await expect(drain(m)).rejects.toThrow(/no answer/);
  });
});

// ── GET /v1/health (cloud/src/app.ts): which AI hop answers now, names and states only ──

describe("GET /v1/health shows the active AI hop", () => {
  it("null where it is not known; with the Worker's status, the hop per task and no secret, region or model id", async () => {
    const c = testCloud();
    try {
      expect((await c.req("GET", "/v1/health")).json.ai).toBeNull();
      c.env.ai = () => aiStatus(BEDROCK, { claude: true, workersAi: false });
      const h = await c.req("GET", "/v1/health");
      expect(h.status).toBe(200);
      expect(h.json.ai).toMatchObject({ invoice_reading: "anthropic", ask: "anthropic", hops: expect.arrayContaining([{ hop: "bedrock", configured: true, state: "closed" }]) });
      for (const v of [TOKEN, KEY, "eu-central-1", BEDROCK_ID]) expect(JSON.stringify(h.json)).not.toContain(v);
      // Anthropic's breaker open: the health still answers 200 (Purser keeps working), and says Bedrock reads.
      const s = scripted({ anthropic: [status(529)], bedrock: [message("claude-sonnet-5-5", "b")] });
      const f = aiFetch(BEDROCK, { fetcher: s.f, retries: 0, ...quick, log: () => undefined });
      for (let i = 0; i < AI_BREAKER.threshold; i++) await f(MSG, post());
      const down = await c.req("GET", "/v1/health");
      expect(down.status).toBe(200);
      expect(down.json.ai).toMatchObject({ invoice_reading: "bedrock" });
    } finally {
      c.close();
    }
  }, 60_000);
});
