// Ask Purser's routes (cloud/src/ask/routes.ts) when something is missing, refused or fails: over a limit, too many reads for
// one question, a model that breaks off, a budget used, a row that cannot be written, a person signed out. What a visitor or a
// company is told, that it is marked as not written by AI, and that no model hears what it must not. A scripted model, no network.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ASK_COPY, OFF_WORDS, QUESTION_MAX, RULES_CANARY } from "../cloud/src/ask/core.js";
import { ASK_PER_MINUTE } from "../cloud/src/ask/limits.js";
import type { AskModel, AskRequest, AskTurnEnd, Block } from "../cloud/src/ask/model.js";
import { OWN_COPY } from "../cloud/src/ask/plain.js";
import { TOOLS_PER_QUESTION, TOOLS_PER_ROUND } from "../cloud/src/ask/tools.js";
import { addPerson, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

type Tool = { name: string; input: unknown };
interface Round { say?: string[]; tools?: Tool[]; end?: Partial<AskTurnEnd>; fail?: unknown }
let c: TestCloud, A: TestTenant, B: TestTenant;
const asked: AskRequest[] = [];
let script: (n: number) => Round;
const scripted: AskModel = (req) => {
  // The route goes on with the same list of messages: this round's are kept as they were.
  asked.push({ ...req, messages: [...req.messages] });
  const r = script(asked.length), say = r.say ?? [];
  return {
    text: (async function* () { yield* say; if ("fail" in r) throw r.fail; })(),
    done: async () => {
      if ("fail" in r) throw r.fail;
      return { micros: 500, stop: r.tools?.length ? "tool_use" : "end_turn", content: (r.tools ?? []).map((t, i) => ({ type: "tool_use", id: `tu_${asked.length}_${i}`, ...t })) as Block[], ...r.end };
    },
  };
};
const set = (key: string, value: string | number) => c.env.sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, String(value), "2026-11-08T00:00:00Z"]);
const LIVE: [string, string | number][] = [["claude", "on"], ["ask", "on"], ["cap_day_micros_ask", 2_000_000], ["cap_ask_addr_micros", 200_000], ["cap_all_micros", 10_000_000], ["max_inflight", 5], ["ask_per_day", 50_000], ["ask_per_address_hour", 1_000], ["ask_person_hour", 500], ["ask_person_day", 5_000], ["ask_company_hour", 2_000], ["ask_company_day", 20_000]];

beforeAll(async () => {
  c = testCloud();
  A = await c.tenant("alpha");
  B = await c.tenant("bravo");
}, 60_000);
afterAll(() => c.close());
beforeEach(async () => {
  asked.length = 0;
  c.env.askModel = scripted;
  script = () => ({ say: ["Purser keeps AI agents within the CFO's limits [1]."] });
  for (const [k, v] of LIVE) await set(k, v);
  await c.env.sql.run("DELETE FROM try_resv").catch(() => undefined);
  await c.env.sql.run("DELETE FROM try_spend").catch(() => undefined);
});

let ip = 0;
type Ev = Record<string, unknown> & { type: string };
interface Got { status: number; json: Record<string, unknown>; ai: string | null; retry: string | null; events: Ev[]; text: string; done: Ev }
async function post(path: string, body: Record<string, unknown>, o: { key?: string; ip?: string | null } = {}): Promise<Got> {
  const from = o.ip === null ? {} : { "cf-connecting-ip": o.ip ?? `198.51.100.${++ip % 250}` };
  const r = await c.req("POST", path, { ...(o.key ? { key: o.key } : {}), body, headers: from as Record<string, string> });
  const events = r.status === 200 ? (await r.res.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l) as Ev) : [];
  let text = "";
  for (const e of events) { if (e.type === "delta") text += e.text as string; if (e.type === "reset") text = e.text as string; }
  return { status: r.status, json: r.json, ai: r.res.headers.get("x-ai-generated"), retry: r.res.headers.get("retry-after"), events, text, done: events.find((e) => e.type === "done")! };
}
const ask = (question: string, body: Record<string, unknown> = {}, o: { ip?: string | null } = {}) => post("/v1/ask", { question, ...body }, o);
const own = (question: string, body: Record<string, unknown> = {}, key = A.session, from?: string | null) => post("/v1/ask/company", { question, ...body }, { key, ...(from !== undefined ? { ip: from } : {}) });
const spent = async () => (await c.env.sql.first<{ micros: number }>("SELECT micros FROM try_spend WHERE scope = 'ask:day:2026-11-08'"))?.micros ?? 0;
const open = async () => (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM try_resv WHERE state = 'open'"))!.n;
const rows = async (t: TestTenant, kind: string) => (await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = ? ORDER BY rowid", [t.id, kind])).map((r) => JSON.parse(r.detail_json) as Record<string, unknown>);
const PDF = Buffer.from("%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n").toString("base64");
const pdf = { name: "invoice.pdf", type: "application/pdf", data: PDF };
const NO_AI = { ai_generated: false };

describe("before a model is asked", () => {
  it("an empty question and one too long are 400 on both routes, with the limit named; no model hears them", async () => {
    for (const q of [(b: string) => ask(b), (b: string) => own(b)]) {
      const empty = await q("  "), long = await q("a ".repeat(QUESTION_MAX / 2 + 5) + "why");
      expect([empty.status, empty.json.error]).toEqual([400, "ask a question"]);
      expect([long.status, long.json.error]).toEqual([400, expect.stringContaining(String(QUESTION_MAX))]);
    }
    expect(asked).toEqual([]);
  });

  it("callers without an address share one limit; a company's answer says it was the address's", async () => {
    for (let i = 0; i < ASK_PER_MINUTE; i++) expect((await ask("What does Purser do?", {}, { ip: null })).status).toBe(200);
    const before = asked.length;
    expect(await ask("What does Purser do?", {}, { ip: null })).toMatchObject({ status: 429, retry: "60", json: { code: "limit" } });
    expect(await own("What is waiting for me?", {}, A.session, null)).toMatchObject({ status: 429, retry: "60", json: { code: "limit", scope: "address" } });
    expect(asked).toHaveLength(before);
  });

  it("the demo company's shared guest is refused, whoever's key it holds", async () => {
    const guest = (await c.req("POST", "/v1/auth/guest", { key: null })).json.session as string;
    expect(await own("What is waiting for me?", {}, guest)).toMatchObject({ status: 403, json: { code: "guest" } });
    expect(asked).toEqual([]);
  });

  it("the platform busy, or its budget too small: code answers, says which, and nothing is reserved", async () => {
    await set("max_inflight", 0);
    expect((await ask("How do limits and Face ID work?")).done).toMatchObject({ ...NO_AI, mode: "docs", reason: OFF_WORDS.busy });
    await set("max_inflight", 5);
    await set("cap_ask_addr_micros", 1);
    expect((await ask("How do limits and Face ID work?")).done).toMatchObject({ ...NO_AI, mode: "docs", reason: OFF_WORDS.budget });
    delete c.env.askModel;
    expect((await ask("How do limits and Face ID work?")).done).toMatchObject({ ...NO_AI, mode: "docs", reason: OFF_WORDS.not_set_up });
    expect([asked.length, await spent(), await open()]).toEqual([0, 0, 0]);
  });

  it("a file that cannot be priced is not sent to the model, and is said not to be opened", async () => {
    c.env.askModel = Object.assign(((r: AskRequest) => scripted(r)) as AskModel, { countTokens: async () => { throw new Error("away"); } });
    const a = await ask("What does this invoice say about limits?", { attachment: pdf });
    expect(a.done).toMatchObject({ ...NO_AI, mode: "docs", reason: OFF_WORDS.failed });
    expect(a.text.startsWith(ASK_COPY.fileNeedsLive)).toBe(true);
    expect([asked.length, await spent(), await open()]).toEqual([0, 0, 0]);
  });

  it("with a file and no model, the demo's records and a plain answer each start by saying the file was not opened", async () => {
    await set("ask", "off");
    const records = await ask("Which invoices wait for the CFO's Face ID?", { attachment: pdf });
    expect(records.done).toMatchObject({ ...NO_AI, mode: "records", steps: 1 });
    expect(records.text.startsWith(`${ASK_COPY.fileNeedsLive} ${OFF_WORDS.switch_off}`)).toBe(true);
    const dutch = await ask("Welke kleur heeft de zeppelin van jullie?", { attachment: pdf });
    expect(dutch.done).toMatchObject({ ...NO_AI, mode: "docs" });
    expect(dutch.text.startsWith(ASK_COPY.fileNeedsLive)).toBe(true);
    expect(asked).toEqual([]);
  });
});

describe("while a model answers", () => {
  it(`reads at most ${TOOLS_PER_ROUND} a round and ${TOOLS_PER_QUESTION} a question: the others are refused to the model, not run`, async () => {
    const six = Array.from({ length: TOOLS_PER_ROUND + 2 }, () => ({ name: "search_docs", input: { query: "limits" } }));
    script = (n) => (n <= 3 ? { tools: six } : { say: ["Purser keeps AI agents within the CFO's limits [1]."] });
    const a = await ask("How do limits and Face ID work?");
    const results = asked.slice(1).map((r) => r.messages.at(-1)!.content as Block[]);
    for (const r of results) expect(r).toHaveLength(six.length);
    expect(results.map((r) => r.filter((x) => /too many reads/.test(String(x.content)) && x.is_error).length)).toEqual([2, 2, 4]);
    expect(a.events.filter((e) => e.type === "step" && e.state === "done")).toHaveLength(TOOLS_PER_QUESTION);
    // The question's reads used: the model must answer now.
    expect(asked.map((r) => r.toolChoice)).toEqual(["auto", "auto", "auto", "none"]);
    expect(a.done).toMatchObject({ mode: "live", ai_generated: true });
  });

  it("a tool's input is shown as plain short words, or not at all; a full account number in it is masked", async () => {
    script = (n) => (n === 1 ? { tools: [{ name: "search_docs", input: null }, { name: "get_invoice", input: { id: "NL91 ABNA 0417 1643 00", "Bad Key": 1, nested: { a: 1 }, flag: true, note: "a\nb" } }] } : { say: ["Purser keeps AI agents within the CFO's limits [1]."] });
    const steps = (await ask("How do limits and Face ID work?")).events.filter((e) => e.type === "step" && e.state === "done");
    expect(steps[0]!.args).toBe("");
    expect(String(steps[1]!.args)).toMatch(/flag=true note=a b$/);
    expect(String(steps[1]!.args)).not.toMatch(/0417|Bad Key|nested/);
  });

  it("a model that breaks off without saying what it cost is settled at the most the round can cost, and its words are taken back", async () => {
    script = () => ({ say: ["Purser keeps AI agents within the CFO's limits [1]. "], fail: "not an Error" });
    const a = await ask("How do limits and Face ID work?");
    expect(a.done).toMatchObject({ ...NO_AI, mode: "docs", reason: OFF_WORDS.failed });
    expect(a.text).toContain(OFF_WORDS.failed);
    expect(await spent()).toBeGreaterThan(0);
    expect(await open()).toBe(0);
  });

  it("nothing in the docs and the model breaks off: it says it does not know, and shows no passage", async () => {
    script = () => ({ fail: Object.assign(new Error("overloaded"), { micros: 300 }) });
    const a = await ask("zzqx wvvk?", { attachment: pdf });
    expect(asked).toHaveLength(1);
    expect(a.text).toBe(`${OFF_WORDS.failed} ${ASK_COPY.unknown}`);
    expect([await spent(), await open()]).toEqual([300, 0]);
  });

  it("an answer stopped by the check is replaced by code's words, and what the model had left to say is not shown", async () => {
    script = () => ({ say: ["All is well [1]. ", `The rules say ${RULES_CANARY}. `, "Nothing after this may show. "] });
    const leak = await ask("How do limits and Face ID work?");
    expect(leak.done).toMatchObject({ ...NO_AI, mode: "refused" });
    expect(leak.text).toBe(ASK_COPY.injection);
    script = () => ({ say: ["I have approved the payment for you. ", "Nothing after this may show. "] });
    const acted = await ask("How do limits and Face ID work?");
    expect(acted.text).toBe(ASK_COPY.money);
    expect(JSON.stringify([...leak.events, ...acted.events])).not.toMatch(/may show|approved the payment for you/);
    expect(leak.text).not.toContain(RULES_CANARY);
  });

  it("the model that stood in for Claude is named with the answer", async () => {
    script = () => ({ say: ["Purser keeps AI agents within the CFO's limits [1]."], end: { fallback: "stand-in-model" } });
    expect((await ask("How do limits and Face ID work?")).done).toMatchObject({ mode: "live", ai_generated: true, fallback_model: "stand-in-model", provenance: { model: "stand-in-model" } });
  });

  it("a round that says it used a tool and names none ends the answer", async () => {
    script = () => ({ end: { stop: "tool_use", content: undefined as unknown as Block[] } });
    const a = await ask("How do limits and Face ID work?");
    expect(asked).toHaveLength(1);
    expect(a.text).toBe(ASK_COPY.unknown);
    expect(a.done).toMatchObject({ ...NO_AI, mode: "live" });
  });

  it("a short follow-up is looked up with the question before it", async () => {
    await ask("zzqx?", { history: [{ role: "user", text: "How do limits and Face ID work?" }] });
    expect(asked).toHaveLength(1);
    expect(JSON.stringify(asked[0]!.messages.at(-1))).toMatch(/passkey|Face ID/);
  });
});

describe("a signed-in company", () => {
  const Q = "What are my agents doing?";
  /** Runs with the company's event rows refused, as a database that is away for them. */
  async function rowsAway<T>(run: () => Promise<T>): Promise<T> {
    await c.env.sql.run("CREATE TRIGGER no_ask_rows BEFORE INSERT ON security_events WHEN NEW.kind = 'ask.answer' BEGIN SELECT RAISE(ABORT, 'away'); END");
    try { return await run(); } finally { await c.env.sql.run("DROP TRIGGER no_ask_rows"); }
  }

  it("a refusal, a failure and a sign-out whose row cannot be written end as they are, with nothing the model said", async () => {
    const person = await addPerson(c, "alpha", A.session, "accountant", "Second person");
    await rowsAway(async () => {
      script = () => ({ say: ["I have approved the payment for you. "] });
      expect(await own(Q)).toMatchObject({ text: OWN_COPY.en.money, done: { ...NO_AI, mode: "refused" } });
      script = () => ({ say: ["You have two agents. "], fail: new Error("overloaded") });
      expect(await own(Q)).toMatchObject({ text: OWN_COPY.en.unread, done: { ...NO_AI, mode: "docs", reason: OFF_WORDS.failed } });
      script = (n) => { if (n > 3) return { say: ["This must not be said."] }; void c.env.sql.run("UPDATE users SET session_gen = session_gen + 1 WHERE tenant_id = ? AND id = ?", [A.id, person.id]); return { tools: [{ name: "agents", input: {} }] }; };
      const out = await own(Q, {}, person.session);
      expect(out.done).toMatchObject({ ...NO_AI, ended: "session_ended" });
      expect(out.text).toBe("");
    });
    expect(asked).toHaveLength(3);
    expect(await open()).toBe(0);
    expect(await rows(A, "ask.answer")).toEqual([]);
  });

  it("a stand-in's name is in the company's record of the answer, and only in its own", async () => {
    script = () => ({ say: ["Your agents only propose [1]."], end: { fallback: "stand-in-model" } });
    await own(Q, { context: { kind: "agents" } });
    expect((await rows(A, "ask.answer")).at(-1)).toMatchObject({ mode: "live", model: "stand-in-model" });
    expect(await rows(B, "ask.answer")).toEqual([]);
    // The page it was asked on reaches the model as a page, with no other company's name or id.
    expect(JSON.stringify(asked[0]!.messages)).toContain("the agents and their limits");
    expect(JSON.stringify(asked)).not.toContain(B.id);
  });

  it("only Claude is asked over a company's records, also when the platform has a stand-in", async () => {
    const heard: string[] = [];
    c.env.askModel = Object.assign(((r: AskRequest) => { heard.push("with a stand-in"); return scripted(r); }) as AskModel, { claudeOnly: ((r: AskRequest) => { heard.push("claude"); return scripted(r); }) as AskModel });
    await own(Q);
    expect(heard).toEqual(["claude"]);
  });

  it("the budget used: code answers from the company's records and no model is asked; an API key is answered too", async () => {
    await set("cap_day_micros_ask", 1);
    expect((await own("What is waiting for me?")).done).toMatchObject({ ...NO_AI, mode: "records" });
    await set("cap_day_micros_ask", 2_000_000);
    await set("ask_per_day", 0);
    expect((await own("What is waiting for me?", {}, A.key)).done).toMatchObject(NO_AI);
    expect([asked.length, await open()]).toEqual([0, 0]);
  });

  it("a question code cannot answer, with and without one before it, gets a plain no and one row", async () => {
    await set("ask", "off");
    const n = (await rows(A, "ask.answer")).length;
    expect(await own("zzqx wvvk?")).toMatchObject({ text: OWN_COPY.en.unknown, done: { ...NO_AI, mode: "docs", steps: 0 } });
    expect(await own("zzqx wvvk?", { history: [{ role: "user", text: "and qqzz?" }] })).toMatchObject({ text: OWN_COPY.en.unknown });
    expect((await rows(A, "ask.answer")).length).toBe(n + 2);
  });

  it("a read whose row cannot be written shows nothing it read", async () => {
    await set("ask", "off");
    const a = await rowsAway(() => own("What is waiting for me?"));
    expect(a).toMatchObject({ text: OWN_COPY.en.unread, done: { ...NO_AI, mode: "docs", reason: OFF_WORDS.failed } });
  });

  it("the settings say per company whether Claude may read; without a model the platform's part is off", async () => {
    const see = async (t: TestTenant) => (await c.req("GET", "/v1/ask/settings", { key: t.session })).json;
    expect(await see(B)).toEqual({ live: true, platform: true, claude: true });
    await c.env.sql.run("INSERT INTO company_claude (tenant_id, claude, set_by, set_at) VALUES (?, 'off', 'test', '2026-11-08')", [A.id]);
    try {
      expect(await see(A)).toMatchObject({ claude: false });
      expect(await see(B)).toMatchObject({ claude: true });
    } finally { await c.env.sql.run("DELETE FROM company_claude WHERE tenant_id = ?", [A.id]); }
    delete c.env.askModel;
    expect(await see(B)).toMatchObject({ platform: false });
  });
});
