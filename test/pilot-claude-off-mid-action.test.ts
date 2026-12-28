// Money-path review, 22 Dec 2026: a company that turns Claude off in the middle of an action. cloud/src/pilotProgram.ts
// setClaude promises that no invoice text of the company goes to Anthropic once it is off, and the choice was asked only
// when the action began: the Checker's, the Coder's and the Payer's next turns, the second reading and a retry after a
// wait were still sent. Now it is asked before every call, in the one fetch every call of the engine passes
// (src/lib/aiChain.ts aiFetch, `stop`). The whole wiring is run (cloud/src/engine/tryClaude.ts) on a stand-in for the
// network's fetch: nothing leaves the process.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureSchema } from "../cloud/src/app.js";
import { tryClaudeAccess } from "../cloud/src/engine/tryClaude.js";
import { sqliteSql } from "../cloud/src/node.js";
import { claudeReadsUsed, COMPANY_OFF } from "../cloud/src/pilotReads.js";
import { negotiateClaudeOf } from "../cloud/src/try/negotiateRoutes.js";
import { d1Sql, type Sql } from "../cloud/src/store.js";
import { useDocStore } from "../src/ap/docStore.js";
import { ApReadingSchema, parseApFallback } from "../src/ap/reading.js";
import { openDb } from "../src/db/open.js";
import { actionBudget } from "../src/engine/budget.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { aiFetch, aiStopped, aiUnavailable, breakerState, resetAiBreakers } from "../src/lib/aiChain.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

// These tests are about the chain once a fallback is on: as if the register held its whole row. That it is refused while it
// does not is test/fallback-recorded.test.ts.
vi.mock("../src/compliance/recordedServices.js", () => ({ fallbackRecorded: () => true }));

const T = "t_pilot_off";
type Req = { model: string; tools?: { name: string }[]; messages: { role: string; content: unknown }[]; output_config?: { format?: { schema?: { properties?: Record<string, unknown> } } } };
type Block = Record<string, unknown> & { type: string };

/** What Claude answers: the inbox's questions in the shape asked, and each agent by the tools it is handed. */
function answer(r: Req): Block[] {
  const use = (name: string, input: unknown): Block => ({ type: "tool_use", id: `tu_${name}_${r.messages.length}`, name, input });
  const tools = new Set((r.tools ?? []).map((t) => t.name));
  const first = !r.messages.some((m) => m.role === "assistant");
  if (tools.has("decide")) return [first ? use("supplier_on_file", {}) : use("decide", { action: "ask_cfo", reason: "Bergtex is on file; above the limit, the CFO decides.", findings: [] })];
  if (tools.has("code_invoice")) return [first ? use("invoice_lines", {}) : use("code_invoice", { lines: [{ line_no: 1, account: "6200", vat_code: null, cost_centre: null }], reason: "Goods from Bergtex, as before." })];
  if (tools.has("propose_payment")) return [first ? use("supplier_rails", {}) : use("propose_payment", { rail: "bank_swift", pay_on: new Date().toISOString().slice(0, 10), pay_currency: "EUR", reason: "Pay today from EUR." })];
  const keys = Object.keys(r.output_config?.format?.schema?.properties ?? {});
  return [{ type: "text", text: JSON.stringify(keys.includes("kind") ? { kind: "invoice" } : keys.includes("iban") ? parseApFallback(EN) : { note: "" }) }];
}

async function world() {
  const sql: Sql = process.env.CLOUD_DB === "d1" && globalThis.__cloudD1 ? d1Sql(globalThis.__cloudD1.next()) : sqliteSql();
  await ensureSchema(sql);
  await sql.run("INSERT INTO company_modes (tenant_id, id, sandbox, pilot, invoice_quota, set_at, set_by) VALUES (?, 'main', 1, 1, 100, ?, 'test')", [T, new Date().toISOString()]);
  const off = () => sql.run("INSERT INTO company_claude (tenant_id, claude, set_by, set_at) VALUES (?, 'off', 'u_owner', ?) ON CONFLICT(tenant_id) DO UPDATE SET claude = excluded.claude", [T, new Date().toISOString()]);
  const net = { sent: [] as Req[], onCall: async (_n: number): Promise<Response | void> => undefined };
  vi.stubGlobal("fetch", (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init!.body)) as Req;
    net.sent.push(body);
    const instead = await net.onCall(net.sent.length);
    if (instead) return instead;
    const content = answer(body);
    return new Response(JSON.stringify({ id: `msg_${net.sent.length}`, type: "message", role: "assistant", model: body.model, stop_sequence: null, content,
      stop_reason: content[0]!.type === "tool_use" ? "tool_use" : "end_turn", usage: { input_tokens: 1000, output_tokens: 50, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }),
    { status: 200, headers: { "content-type": "application/json", "request-id": `req_${net.sent.length}` } });
  }) as typeof fetch);
  const access = tryClaudeAccess({ ENGINE_CLAUDE: "on", KIT11_ANTHROPIC_API_KEY: "test-key-not-a-secret" }, sql, T)!;
  const db = openDb(":memory:");
  const docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } };
  const bank = standInBank(store);
  const host = new EngineHost({
    db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), claude: access,
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Pilot Co", lang: "en" }, vault: null, feed: null,
  });
  await host.seed();
  const upload = async () => (await host.upload({ bytes: await pdfOf(EN), filename: "a.pdf" })).invoice!;
  const rows = (event: string) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as Record<string, unknown>);
  const open = async () => Number((await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM try_resv WHERE state = 'open' AND tenant_id = ?", [T]))!.n);
  const spent = async () => Number((await sql.first<{ micros: number }>("SELECT micros FROM try_spend WHERE scope = ?", [`co:${T}`]))?.micros ?? 0);
  return { sql, access, host, db, net, off, upload, rows, open, spent };
}

beforeEach(() => resetAiBreakers());
afterEach(() => { vi.unstubAllGlobals(); resetAiBreakers(); });

describe("Claude turned off in the middle of an action", { timeout: 60_000 }, () => {
  it("an upload: whichever call it is turned off during, no call after it is sent, and code goes on", async () => {
    const all = await world();
    await all.upload();
    const calls = all.net.sent.length;
    // The classifier, the reader, then the Checker's and the Coder's turns: the case is only worth its name with several.
    expect(calls).toBeGreaterThanOrEqual(5);
    const full = await all.spent();
    for (let k = 1; k < calls; k++) {
      const w = await world();
      const after: number[] = [];
      let isOff = false;
      w.net.onCall = async (n) => { if (isOff) after.push(n); if (n === k) { await w.off(); isOff = true; } };
      const inv = await w.upload();
      // The advisory note is asked for behind the answer (28 Dec 2026): the turn is closed once that is over too.
      await w.host.notesSettled();
      expect(after, `off during call ${k} of ${calls}`).toEqual([]);
      // Filed all the same, by Purser's code, and not as "the AI did not answer": the company chose this.
      expect(inv.invoice_no).toBe("BTX-2026-21");
      expect(w.rows("claude.fallback").filter((r) => r.held)).toEqual([]);
      expect(inv.status).toBe("ready");
      // The turn is closed and pays only for what was sent.
      expect(await w.open()).toBe(0);
      expect(await w.spent()).toBeLessThan(full);
    }
  });

  it("turned off before the first call of the action was sent: nothing is sent, nothing is spent, and the invoice is marked as read without AI", async () => {
    const w = await world();
    // The reservation is granted with Claude on; the choice is made right after, before the first call.
    const got = await w.access.reserve({ task: "engine.upload:00000000000000aa" });
    if (!got.ok) throw new Error(got.reason);
    await w.off();
    const budget = actionBudget(got.reservation.micros);
    const read = await w.access.reader(w.db, budget).ask({ task: "ap.read:x", role: "act", actor: "treasury", schema: ApReadingSchema, instruction: "Read this invoice.", document: EN }, () => parseApFallback(EN));
    expect(read).toMatchObject({ source: "fallback" });
    expect(read).not.toHaveProperty("held");
    await expect(w.access.agents!(budget)!.beta.messages.create({ model: "claude-haiku-5-5", max_tokens: 100, messages: [{ role: "user", content: "hello" }] })).rejects.toThrow(/company_off/);
    expect(w.net.sent).toEqual([]);
    expect(budget.left()).toBe(got.reservation.micros);
    expect(w.rows("claude.capped")).toMatchObject([{ reason: "company_off" }]);
    await got.reservation.settle(got.reservation.micros - budget.left());
    expect(await w.spent()).toBe(0);
    expect(await claudeReadsUsed(w.sql, T)).toBe(0);
    expect(await w.sql.all("SELECT reader, reason FROM claude_reads WHERE tenant_id = ?", [T])).toEqual([{ reader: "parser", reason: COMPANY_OFF }]);
  });

  it("the Payer's next turn is not sent either", async () => {
    const w = await world();
    const inv = await w.upload();
    const before = w.net.sent.length;
    w.net.onCall = async (n) => { if (n === before + 1) await w.off(); };
    await w.host.propose(inv.id);
    expect(w.net.sent.length).toBe(before + 1);
  });

  // The classifier and the reader are asked side by side, so a second call may have left before the choice was made:
  // what counts is what leaves after it.
  it("while a call waits to be tried again (529): the second try is not sent", async () => {
    const w = await world();
    const after: number[] = [];
    let isOff = false;
    w.net.onCall = async (n) => { if (isOff) after.push(n); if (n === 1) { await w.off(); isOff = true; return new Response("{}", { status: 529 }); } };
    const inv = await w.upload();
    expect(after).toEqual([]);
    expect(isOff).toBe(true);
    expect(inv.status).toBe("ready");
  });

  it("a choice that cannot be read counts as off", async () => {
    const w = await world();
    const after: number[] = [];
    let gone = false;
    w.net.onCall = async (n) => { if (gone) after.push(n); if (n === 1) { await w.sql.run("ALTER TABLE company_claude RENAME TO company_claude_gone"); gone = true; } };
    await w.upload();
    expect(after).toEqual([]);
    expect(gone).toBe(true);
  });

  it("the negotiation asks before every turn too", async () => {
    const w = await world();
    let sent = 0;
    const fetcher = (async () => {
      sent++;
      return new Response(JSON.stringify({ content: [{ type: "text", text: JSON.stringify({ message: "ok", amount: "100.00", pay_by: "2026-12-31", iban: "", accept: false }) }], usage: { input_tokens: 1, output_tokens: 1 } }));
    }) as typeof fetch;
    const speak = negotiateClaudeOf(w.sql, "on", "test-key-not-a-secret", aiFetch({}, { fetcher }))!(T)!.speak(actionBudget(1_000_000));
    await speak("sourcing", "s", "p");
    expect(sent).toBe(1);
    await w.off();
    await expect(speak("supplier", "s", "p")).rejects.toThrow();
    expect(sent).toBe(1);
  });
});

describe("the one place every call passes (aiFetch, stop)", () => {
  const post = (url = "https://api.anthropic.com/v1/messages") => [url, { method: "POST", body: JSON.stringify({ model: "claude-haiku-5-5", messages: [] }) }] as const;
  const BEDROCK = { AI_BEDROCK_REGION: "eu-central-1", AI_BEDROCK_MODELS: JSON.stringify({ "claude-haiku-5-5": "eu.anthropic.claude-haiku-test-v1:0" }), AWS_BEARER_TOKEN_BEDROCK: "test-token-not-a-secret-000" };

  it("asked before the first try, before each try after a wait, and before the next hop; other requests too", async () => {
    const urls: string[] = [];
    let status = 529, off = false;
    const make = (offAfter: number) => aiFetch(BEDROCK, { log: () => undefined, random: () => 0, sleep: async () => undefined, stop: async () => (off || urls.length >= offAfter ? "company_off" : null),
      fetcher: (async (u: RequestInfo | URL) => { urls.push(String(u)); return new Response("{}", { status }); }) as typeof fetch });
    for (const n of [0, 1, 2, 3, 4]) {
      urls.length = 0; resetAiBreakers();
      const res = await make(n)(...post());
      expect(urls).toHaveLength(n);
      expect(aiStopped({ status: res.status, headers: res.headers })).toBe(true);
      expect(aiUnavailable({ status: res.status, headers: res.headers })).toBe(false);
      expect(res.headers.get("x-should-retry")).toBe("false");
    }
    // Counting tokens sends the text as well.
    urls.length = 0; status = 200; off = true;
    expect(aiStopped({ headers: (await make(9)(...post("https://api.anthropic.com/v1/messages/count_tokens"))).headers })).toBe(true);
    expect(urls).toEqual([]);
    // One caller's own `stop`, given with the call: the Worker's shared chain serves many companies (Ask Purser, the negotiation).
    off = false;
    const shared = aiFetch({}, { fetcher: (async (u: RequestInfo | URL) => { urls.push(String(u)); return new Response("{}", { status: 200 }); }) as typeof fetch });
    const [u, init] = post();
    expect(aiStopped({ headers: (await shared(u, { ...init, stop: async () => "company_off" } as RequestInit)).headers })).toBe(true);
    expect(urls).toEqual([]);
    expect((await shared(u, { ...init, stop: async () => null } as RequestInit)).status).toBe(200);
    // A company's choice is no failure of the hop.
    expect(breakerState("anthropic", Date.now())).toBe("closed");
  });

  it("a caller that gave up while its choice was asked: nothing leaves", async () => {
    let sent = 0;
    const ctl = new AbortController();
    const [u, init] = post();
    const f = aiFetch({}, { fetcher: (async () => { sent++; return new Response("{}", { status: 200 }); }) as typeof fetch, stop: async () => { ctl.abort(); return null; } });
    await expect(f(u, { ...init, signal: ctl.signal })).rejects.toThrow();
    expect(sent).toBe(0);
  });

  it("a choice that cannot be asked stops the call; no `stop`, and nothing changes", async () => {
    let sent = 0;
    const fetcher = (async () => { sent++; return new Response("{}", { status: 200 }); }) as typeof fetch;
    expect(aiStopped({ headers: (await aiFetch({}, { fetcher, stop: async () => { throw new Error("D1 is down"); } })(...post())).headers })).toBe(true);
    expect(sent).toBe(0);
    expect((await aiFetch({}, { fetcher })(...post())).status).toBe(200);
    expect(sent).toBe(1);
  });
});
