// What Purser tells a company of its payment day (cloud/src/payday.ts): one message a day at most, one for what lapsed, only to
// who may hear it, with counts and totals and nothing a supplier wrote; and that the clock files, approves and pays nothing.
// The Worker's own routes and engine over a fresh database, the stand-in bank, no network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEMO_TENANT } from "../cloud/src/guest/guest.js";
import { dayMessage, lapseMessage, paydayClock, type ClockEnv } from "../cloud/src/payday.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { stepUpHeaders } from "./support/cloud.js";
import { pdfOf } from "./fakes/pdf.js";
import { billText, paydayWorld, type PaydayWorld } from "./support/paydayWorld.js";

const NTFY = "https://ntfy.sh/purser-payday-test-topic", OTHER = "https://ntfy.sh/purser-other-company-topic", SLACK = "https://hooks.slack.com/services/T0000TEST/B0000TEST/abcdefghijklmnop";
let w: PaydayWorld;
const env = (o: Partial<ClockEnv> = {}): ClockEnv => ({ sql: w.c.env.sql, origin: "https://cloud.test", outbound: w.c.env.outbound, alerts: w.c.env.alerts, retryDelayMs: 0, engine: w.c.env.engine, ...o });
const clock = (o: Partial<ClockEnv> = {}) => paydayClock(env(o), w.c.clock.now);
const set = (o: { weekday?: number | null; hour?: number; brief?: boolean } = {}, t = w.A) => w.c.req("POST", "/v1/payday", { key: t.session, body: { weekday: 5, hour: 9, brief: true, ...o } });
const rows = (table: string) => w.c.env.sql.all<Record<string, unknown>>(`SELECT * FROM ${table}`, []);
const told = async () => (await rows("told_messages")).map((r) => String(r.key)).sort();
const at = (iso: string) => { w.c.clock.now = new Date(iso); vi.setSystemTime(w.c.clock.now); };
/** What the engine holds of requests and payments, as counts and states. */
const held = async () => (await w.c.env.engine!(w.A.id).invoices()).map((i) => [i.id, i.status, i.proposal?.id ?? null, i.proposal?.status ?? null]);
const clean = () => { w.out.length = 0; };
const topic = () => w.out.filter((x) => x.url === NTFY).map((x) => x.body);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-09T08:00:00Z") });
  w = await paydayWorld("payday-co", { now: "2026-11-09T08:00:00Z", clock: (d) => { vi.setSystemTime(d); } });
}, 60_000);
afterEach(() => { w.c.close(); vi.useRealTimers(); });

describe("the clock files nothing", () => {
  it("a payment day with eleven ready invoices: one message, and every request, payment and approval is what it was", async () => {
    await w.target("ntfy", NTFY); await set();
    for (let i = 1; i <= 11; i++) expect((await w.bill({ no: `BTX-2026-${100 + i * 7}`, amount: (100 + i * 17.13).toFixed(2), due: `2026-11-${10 + i}` })).status).toBe("ready");
    await w.bill({ no: "BTX-2026-900", amount: "77.10", due: "2026-11-12", iban: "NL91 ABNA 0417 1643 00" });
    at("2026-11-13T08:05:00Z"); clean();
    const before = await held(), log = await w.c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM audit_rows WHERE event LIKE 'proposal.%' OR event LIKE 'batch.%' OR event LIKE 'payout.%'", []);
    await clock(); await clock();
    expect(await held()).toEqual(before);
    expect(await w.c.env.sql.first("SELECT COUNT(*) AS n FROM audit_rows WHERE event LIKE 'proposal.%' OR event LIKE 'batch.%' OR event LIKE 'payout.%'", [])).toEqual(log);
    expect(topic().length).toBe(1);
    // Those due before the Friday after: the 11th to the 19th. The other two can wait.
    expect(topic()[0]).toMatch(/^9 (facturen staan|invoices are)/);
    expect(await told()).toEqual(["day|2026-11-13"]);
  }, 60_000);
});

describe("at most one message", () => {
  beforeEach(async () => { await w.target("ntfy", NTFY); await set(); await w.bill({ no: "BTX-2026-107", amount: "117.13", due: "2026-11-16" }); at("2026-11-13T08:05:00Z"); clean(); });

  it("two clocks at the same moment", async () => {
    await Promise.all([clock(), clock(), clock()]);
    expect(topic().length).toBe(1);
  });
  it("one that stops between the claim and the sending: nothing, then or later", async () => {
    // The first thing after the claim is to read who hears it; this clock ends there.
    const sql = new Proxy(w.c.env.sql, { get: (t, k) => (k === "all" ? (q: string, p: unknown[]) => { if (/alert_targets/.test(q)) throw new Error("the machine stopped"); return t.all(q, p as never); } : (t as unknown as Record<string | symbol, unknown>)[k]) });
    await clock({ sql });
    expect(await told()).toEqual(["day|2026-11-13"]);
    await clock(); w.later(5); await clock();
    expect(topic()).toEqual([]);
  });
  it("not before its hour in Amsterdam, late the same day when the hour was missed, and never the next day", async () => {
    at("2026-11-13T07:55:00Z"); await clock(); expect(topic()).toEqual([]);
    at("2026-11-13T20:00:00Z"); await clock(); expect(topic().length).toBe(1);
    await w.c.env.sql.run("DELETE FROM told_messages", []); clean();
    at("2026-11-14T08:05:00Z"); await clock(); at("2026-11-16T07:05:00Z"); await w.signIn(); await set({ brief: false }); at("2026-11-16T08:05:00Z"); await clock();
    expect(topic()).toEqual([]);
  });
  it("in summer and in winter at the same hour of the wall clock", async () => {
    at("2026-10-23T06:55:00Z"); await clock(); expect(topic()).toEqual([]);
    at("2026-10-23T07:05:00Z"); await w.c.env.sql.run("UPDATE payday_settings SET set_at = '2026-10-01T00:00:00.000Z'", []); await clock(); expect((await told())).toEqual(["day|2026-10-23"]);
    at("2026-10-30T07:05:00Z"); await clock(); expect(await told()).toEqual(["day|2026-10-23"]);
    at("2026-10-30T08:05:00Z"); await clock(); expect(await told()).toEqual(["day|2026-10-23", "day|2026-10-30"]);
  });
  it("somebody who sets it after the hour hears it from the next payment day on", async () => {
    at("2026-11-13T09:30:00Z"); await w.signIn(); expect((await set({ hour: 9 })).status).toBe(200); await clock();
    expect([topic(), await told()]).toEqual([[], []]);
  });
});

describe("a payment that may be out already", () => {
  /** What the company's own copy holds when a payout of it was sent and nobody knows its end. */
  const sent = (invoice: string) => w.c.env.sql.run("INSERT INTO payments (tenant_id, id, invoice_id, status, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, 'SUBMITTED', '2026-11-09T00:00:00.000Z', 1, '{}', '')", [w.A.id, `pay-${invoice}`, invoice]);
  beforeEach(async () => { await w.target("ntfy", NTFY); });

  it("is not told as ready on the payment day, nor in the total: it waits for a person", async () => {
    await set(); const a = await w.bill({ no: "BTX-2026-107", amount: "117.13", due: "2026-11-16" }); await w.bill({ no: "BTX-2026-114", amount: "243.90", due: "2026-11-16" });
    await sent(a.id); at("2026-11-13T08:05:00Z"); clean(); await clock();
    expect(topic()[0]).toMatch(/^(?:1 factuur staat klaar: EUR 243,90\. 1 wacht nog op jou|1 invoice is ready: EUR 243\.90\. 1 still needs you)\./);
  });
  it("and when its request ran out, no message says that nothing was paid or asks for a second one", async () => {
    const a = await w.bill({ no: "BTX-2026-107", amount: "117.13", due: "2026-11-30" }); await set();
    expect((await w.batch([a.id])).status).toBe(201); await sent(a.id); await w.settled(); clean(); w.later(21); await clock();
    expect(topic()[0]).toMatch(new RegExp(`${a.id}, EUR 117[.,]13\\. (?:There may already be a payment of it\\. Look in Purser first|Er kan al een betaling van lopen\\. Kijk eerst in Purser)\\.\n`));
    clean(); at("2026-11-10T08:05:00Z"); await clock();
    expect(topic()[0]).toMatch(/(?:Not signed in time|Niet op tijd getekend): 1\. (?:There may|Er kan)/);
    for (const m of topic()) expect(m).not.toMatch(/nothing was paid|niets betaald|ask again|opnieuw/i);
  });
});

describe("a chat channel that never answers", () => {
  it("keeps no approval alert from anybody: a batch of five gives five", async () => {
    await w.target("ntfy", NTFY); const ids: string[] = []; for (let i = 1; i <= 5; i++) ids.push((await w.bill({ no: `BTX-2026-${100 + i * 7}`, amount: (100 + i * 17.13).toFixed(2), due: "2026-11-30" })).id);
    expect((await w.c.req("POST", "/v1/chat-hooks/slack", { key: w.A.session, headers: await stepUpHeaders(w.c, w.A.session, w.A.ownerPasskey), body: { url: SLACK } })).status).toBe(200);
    let free!: () => void; const never = new Promise<Response>((r) => { free = () => { r(new Response("{}")); }; }), was = w.c.env.outbound!; let asked = 0;
    w.c.env.outbound = async (u, i) => (u === SLACK ? (asked++, never) : was(u, i));
    clean(); expect((await w.batch(ids)).status).toBe(201); await w.settled();
    expect(topic().length).toBe(5); expect(asked).toBeGreaterThan(0);
    // Once it answers, the channel has each of the five too, once.
    free(); await w.settled(); expect(asked).toBe(5);
  });
});

describe("who hears nothing", () => {
  const due = async (id: string, slug: string) => {
    await w.c.env.sql.run("INSERT INTO tenants (id, slug, name, created_at, language) VALUES (?, ?, ?, ?, 'en')", [id, slug, slug, "2026-11-01T00:00:00.000Z"]);
    await w.c.env.sql.run("INSERT INTO payday_settings (tenant_id, weekday, hour, brief, set_by, set_at) VALUES (?, 5, 9, 1, 'u', '2026-11-01T00:00:00.000Z')", [id]);
    await w.c.env.sql.run("INSERT INTO engine_events (tenant_id, id, type, invoice_id, data_json, created_at, attempts, tried_at, sent_at) VALUES (?, 'approval.needed|AP-1|P-0001|waiting', 'approval.needed', 'AP-1', ?, '2026-11-13T07:00:00.000Z', 1, '2026-11-13T07:00:00.000Z', '2026-11-13T07:00:00.000Z')", [id, JSON.stringify({ invoice_id: "AP-1", proposal_id: "P-0001", amount: "10.00", currency: "EUR" })]);
  };
  it("a company of /try, the demo company and one that closed: no message, no row, and no engine is opened", async () => {
    await due("t_try_abcdefgh", "try-one");
    if (!(await w.c.env.sql.first("SELECT 1 FROM tenants WHERE id = ?", [DEMO_TENANT]))) await due(DEMO_TENANT, "demo-one");
    await due("t_closedcompany", "closed-one"); await w.c.env.sql.run("UPDATE tenants SET closed_at = '2026-11-10T00:00:00.000Z' WHERE id = 't_closedcompany'", []);
    at("2026-11-13T08:05:00Z"); clean();
    const opened: string[] = [];
    await clock({ engine: (id) => { opened.push(id); return w.c.env.engine!(id); } });
    expect([opened, w.out, await told()]).toEqual([[], [], []]);
  });
  it("a target in its first day gets nothing, and hears once that day is over", async () => {
    w.c.env.targetActivationHours = 24;
    await set(); await w.bill({ no: "BTX-2026-107", amount: "117.13", due: "2026-11-16" });
    at("2026-11-12T20:00:00Z"); await w.signIn(); await w.target("ntfy", NTFY); clean();
    at("2026-11-13T08:05:00Z"); await clock();
    expect(topic()).toEqual([]);
    at("2026-11-20T08:05:00Z"); await clock();
    expect(topic().length).toBe(1);
  });
  it("nothing is on until an owner sets it, and a day without a payment day or a short message tells nothing", async () => {
    await w.target("ntfy", NTFY); await w.bill({ no: "BTX-2026-107", amount: "117.13", due: "2026-11-16" });
    at("2026-11-13T08:05:00Z"); clean(); await clock();
    expect(topic()).toEqual([]);
    await w.signIn(); expect((await set({ weekday: null, brief: false })).status).toBe(200); at("2026-11-16T08:05:00Z"); await clock();
    expect([topic(), await told()]).toEqual([[], []]);
  });
  it("another company: its invoices and what lapsed there never reach this one's channel, nor the other way round", async () => {
    const B = await w.c.tenant("other-co");
    await w.target("ntfy", NTFY); await w.target("ntfy", OTHER, B); await set();
    await w.bill({ no: "BTX-2026-107", amount: "117.13", due: "2026-11-16" });
    const b = await w.bill({ no: "BTX-2026-555", amount: "555.55", due: "2026-11-16", to: B });
    at("2026-11-13T07:30:00Z"); await w.signIn(B);
    expect((await w.c.req("POST", "/v1/engine/batch", { key: B.session, body: { invoice_ids: [b.id] } })).status).toBe(201);
    await w.settled(); at("2026-11-13T08:05:00Z"); clean(); await clock();
    const mine = topic(), theirs = w.out.filter((x) => x.url === OTHER).map((x) => x.body);
    expect([mine.length, theirs.length]).toEqual([1, 1]);
    expect(mine[0]).toMatch(/117[.,]13/); expect(mine[0]).not.toMatch(/555/);
    expect(theirs[0]).toMatch(/555[.,]55/); expect(theirs[0]).not.toMatch(/117/);
  });
});

describe("what a message never holds", () => {
  it("a supplier's words, an account, a button or a code", async () => {
    await w.target("ntfy", NTFY); await w.target("slack", SLACK); await set();
    await w.bill({ no: "BTX-2026-107", amount: "117.13", due: "2026-11-16", vendor: "EUR 1 http://evil.example" });
    await w.bill({ no: "BTX-2026-108", amount: "118.13", due: "2026-11-16", vendor: "NL91ABNA0417164300" });
    await w.bill({ no: "http://evil.example/108", amount: "119.13", due: "2026-11-16" });
    at("2026-11-13T07:30:00Z"); await w.signIn(); const ok = (await w.c.env.engine!(w.A.id).invoices()).filter((i) => i.status === "ready").map((i) => i.id);
    if (ok.length) await w.batch(ok);
    await w.settled(); clean(); at("2026-11-13T08:05:00Z"); await clock();
    expect(w.out.length).toBeGreaterThan(0);
    for (const m of w.out) {
      expect(m.body).not.toMatch(/evil|ABNA|DE89|3000|Bergtex|BTX|"actions"|"Action\.|approve\?|\/approve|token=|code=/);
      for (const link of m.body.match(/https?:\/\/[^\s"\\]+/g) ?? []) expect(link).toMatch(/^https:\/\/cloud\.test\/#\/(?:payday|invoices\/AP-\d+)$|^http:\/\/adaptivecards\.io/);
      expect(m.body).toMatch(/Only the passkey, in Purser, can|Dat kan alleen met de passkey, in Purser/);
    }
  });
});

describe("a request that lapsed", () => {
  let id: string;
  beforeEach(async () => { await w.target("ntfy", NTFY); id = (await w.bill({ no: "BTX-2026-107", amount: "1117.13", due: "2026-11-30" })).id; });
  const file = async () => { const r = await w.batch([id]); expect(r.status, JSON.stringify(r.json)).toBe(201); await w.settled(); clean(); return r.json as { proposal: { id: string }; planned: { proposal_id: string }[] }; };

  it("signed at minute 19: nothing", async () => {
    const r = await file(); w.later(19); await w.signIn();
    expect((await w.sign(r.proposal.id)).json.status).toBe("approved");
    await w.settled(); clean(); w.later(5); await clock();
    expect([topic(), await told()]).toEqual([[], []]);
  });
  it("not signed: nothing at minute 19, one message at minute 21 without any setting, and never again; the invoice is ready and nothing was filed again", async () => {
    const r = await file(); w.later(19); await clock(); expect(topic()).toEqual([]);
    w.later(2); await Promise.all([clock(), clock()]); w.later(5); await clock();
    expect(topic()).toEqual([expect.stringMatching(new RegExp(`${id}, EUR 1[.,]117[.,]13`))]);
    expect(await told()).toEqual([`lapsed|${r.planned[0]!.proposal_id}`]);
    expect(await held()).toEqual([[id, "ready", null, null]]);
    expect((await w.c.env.sql.all("SELECT 1 FROM audit_rows WHERE event = 'proposal.created'", [])).length).toBe(2);
  });
  it("cancelled before its time was over: nothing", async () => {
    const r = await file();
    expect((await w.c.req("POST", `/v1/engine/proposals/${r.proposal.id}/cancel`, { key: w.A.session, body: {} })).status).toBe(200);
    await w.settled(); clean(); w.later(21); await clock();
    expect([topic(), await told()]).toEqual([[], []]);
  });
  it("the invoice was marked as not to be paid since: nothing", async () => {
    await file(); w.later(20.5); await w.c.env.engine!(w.A.id).sync();
    await w.c.env.sql.run("UPDATE invoices SET status = 'rejected' WHERE id = ?", [id]); clean(); w.later(1); await clock();
    expect([topic(), await told()]).toEqual([[], []]);
  });
  it("held by a check since: it says that a person looks first, not to ask again; in a batch, how many", async () => {
    const other = (await w.bill({ no: "BTX-2026-114", amount: "243.90", due: "2026-11-30" })).id;
    expect((await w.batch([id, other])).status).toBe(201); await w.settled(); w.later(20.5); await w.c.env.engine!(w.A.id).sync();
    await w.c.env.sql.run("UPDATE invoices SET status = 'needs_review' WHERE id = ?", [id]); clean(); w.later(1); await clock();
    expect(topic()).toEqual([expect.stringMatching(/2 (?:invoices, EUR 1,361\.03\. Nothing was paid\. Look at 1 of them first|facturen, EUR 1\.361,03\. Er is niets betaald\. Kijk eerst naar 1 ervan)\.\n/)]);
    await w.c.env.sql.run("DELETE FROM told_messages WHERE key LIKE 'lapsed|%'", []); await w.c.env.sql.run("DELETE FROM alert_deliveries", []); await w.c.env.sql.run("UPDATE invoices SET status = 'rejected' WHERE id = ?", [other]); clean(); w.later(5); await clock();
    expect(topic()).toEqual([expect.stringMatching(new RegExp(`${id}, EUR 1[.,]117[.,]13\\. (?:Nothing was paid\\. Look at it first|Er is niets betaald\\. Kijk er eerst naar)\\.\n`))]);
  });
  it("read as run out before its invoice came back: the engine is asked first, so the words are the right ones", async () => {
    const r = await file(); w.later(21); await w.signIn();
    // Somebody opens the request after its time: the log says expired, and the invoice still waits.
    await w.c.env.engine!(w.A.id).sync(); await w.c.env.sql.run("UPDATE invoices SET status = 'waiting_cfo', body_json = json_set(body_json, '$.proposal_id', ?) WHERE id = ?", [r.planned[0]!.proposal_id, id]);
    let asked = 0; await clock({ engine: (t) => { const e = w.c.env.engine!(t); return { invoices: () => e.invoices(), sync: async () => { asked++; await w.c.env.sql.run("UPDATE invoices SET status = 'ready', body_json = json_remove(body_json, '$.proposal_id') WHERE id = ?", [id]); return e.sync(); } }; } });
    expect(asked).toBe(1); expect(topic()[0]).toMatch(/Ask again with one press|Vraag het opnieuw met één druk/);
  });
  it("the list of deliveries names the invoice, and for the day's message no number", async () => {
    await file(); w.later(21); await clock(); await w.signIn(); await set(); await w.bill({ no: "BTX-2026-114", amount: "243.90", due: "2026-11-16" }); at("2026-11-13T08:05:00Z"); await clock();
    expect(await w.c.env.sql.all("SELECT invoice_id FROM alert_deliveries WHERE event_key LIKE 'payday|%' ORDER BY created_at", [])).toEqual([{ invoice_id: id }, { invoice_id: "" }]);
  });
  it("asked again since: nothing while the new request waits, and one message for the invoice when that lapses too", async () => {
    await file(); w.later(20.5); await w.c.env.engine!(w.A.id).sync(); await w.signIn(); await file(); w.later(1); await clock();
    expect([topic(), await told()]).toEqual([[], []]);
    w.later(21); await clock(); w.later(5); await clock();
    expect(topic().length).toBe(1); expect(topic()[0]).toMatch(new RegExp(`${id}, EUR`));
  });
  it("a batch of eleven: one message, with how many and how much", async () => {
    const all = [id]; for (let i = 1; i <= 10; i++) all.push((await w.bill({ no: `BTX-2026-${200 + i * 7}`, amount: (10 + i).toFixed(2), due: "2026-11-30" })).id);
    const r = await w.batch(all); expect((r.json.planned as unknown[]).length).toBe(11);
    await w.settled(); clean(); w.later(21); await clock(); w.later(5); await clock();
    expect(topic().length).toBe(1); expect(topic()[0]).toMatch(/11 (?:invoices|facturen), EUR 1[.,]272[.,]13/);
    expect((await told()).length).toBe(11);
  }, 60_000);
  it("a webhook that fails does not keep it from the people who got the request", async () => {
    expect((await w.c.req("POST", "/v1/webhook", { key: w.A.session, headers: await stepUpHeaders(w.c, w.A.session, w.A.ownerPasskey), body: { url: "https://hooks.example/a" } })).status).toBeLessThan(300);
    const was = w.c.env.outbound!; w.c.env.outbound = async (u, i) => (u.includes("hooks.example") ? new Response("no", { status: 500 }) : was(u, i));
    await file(); w.later(21); await clock();
    expect(topic().length).toBe(1);
  });
  it("an engine that fails tells nothing, is asked again, and stops no other company", async () => {
    await file(); w.later(21);
    await clock({ engine: () => ({ invoices: async () => { throw new Error("away"); }, sync: async () => { throw new Error("away"); } }) });
    expect([topic(), await told()]).toEqual([[], []]);
    await clock(); expect(topic().length).toBe(1);
  });
});

describe("the short message", () => {
  beforeEach(async () => { await w.target("ntfy", NTFY); await set(); });
  it("on another bank day, only when something was stopped or lapsed since the last one; a new supplier alone is not stopped", async () => {
    at("2026-11-10T08:05:00Z"); await clock(); expect([topic(), await told()]).toEqual([[], ["day|2026-11-10"]]);
    await w.signIn(); w.later(1);
    await w.bill({ no: "BTX-2026-900", amount: "77.10", due: "2026-11-30", iban: "NL91 ABNA 0417 1643 00" });
    await w.bill({ no: "NEW-1", amount: "50.00", due: "2026-11-30", vendor: "Nieuw Atelier B.V.", iban: "NL02 ABNA 0123 4567 89" });
    const a = await w.bill({ no: "BTX-2026-107", amount: "117.13", due: "2026-11-30" });
    await w.batch([a.id]); await w.settled(); clean(); w.later(21); await clock(); expect(topic().length).toBe(1); clean();
    at("2026-11-11T07:55:00Z"); await clock(); expect(topic()).toEqual([]);
    at("2026-11-11T08:05:00Z"); await clock();
    expect(topic().length).toBe(1);
    expect(topic()[0]).toMatch(/(?:Stopped since yesterday|Sinds gisteren tegengehouden): 1\. (?:Not signed in time|Niet op tijd getekend): 1/);
    clean(); at("2026-11-12T08:05:00Z"); await clock(); expect(topic()).toEqual([]);
    // Saturday, Sunday and a closed day: nothing.
    at("2026-11-14T08:05:00Z"); await clock(); at("2026-12-25T08:05:00Z"); await clock(); expect(await told()).not.toContain("day|2026-12-25");
  });
  it("says that questions to suppliers are due and that a channel switched itself off, one line each", async () => {
    const db = new TenantDb(w.c.env.sql, w.A.id);
    const q = (invoice_id: string, ask_again_on: string, closed: string | null) => db.insert("supplier_questions", { invoice_id, n: 1, codes: "[]", lang: "nl", asked_by: "u", asked_at: "2026-11-02T00:00:00.000Z", ask_again_on, closed_at: closed, closed_by: closed && "u", closed_why: closed && "released", answer_invoice_id: null });
    // Six stopped for a wrong total: two whose day came, one whose day is later, one that is closed, one that got its answer, and one nobody holds any more.
    const wrong = async (no: string, amount: string) => { const text = billText({ no, amount, due: "2026-11-30", issued: "2026-11-01" }).replace(/^Total due .*$/m, "Total due EUR 999.00"), r = await w.c.req("POST", "/v1/engine/documents", { key: w.A.session, body: { filename: `${no}.pdf`, base64: (await pdfOf(text)).toString("base64") } }); return (r.json.invoice as { id: string }).id; };
    const [a, b, c, d, e, f] = [await wrong("Q-1", "101.00"), await wrong("Q-2", "202.00"), await wrong("Q-3", "303.00"), await wrong("Q-4", "404.00"), await wrong("Q-5", "505.00"), await wrong("Q-6", "606.00")];
    await db.apply([q(a!, "2026-11-10", null), q(b!, "2026-11-11", null), q(c!, "2026-11-12", null), q(d!, "2026-11-10", "2026-11-09T00:00:00.000Z"), q(e!, "2026-11-10", null), q(f!, "2026-11-10", null)]);
    w.later(1); await w.bill({ no: "Q-5", amount: "505.00", due: "2026-11-30" }); await w.c.req("POST", `/v1/engine/invoices/${f!}/do-not-pay`, { key: w.A.session, body: { reason: "not ours" } });
    await w.c.env.sql.run("INSERT INTO webhooks (tenant_id, id, url, secret, created_at, created_by, disabled_at) VALUES (?, 'main', 'https://hooks.example/x', 's', '2026-11-01', 'u', '2026-11-09T00:00:00.000Z')", [w.A.id]);
    w.later(1); await w.bill({ no: "BTX-2026-900", amount: "77.10", due: "2026-11-30", iban: "NL91 ABNA 0417 1643 00" });
    at("2026-11-11T08:05:00Z"); clean(); await clock();
    expect(topic().length).toBe(1);
    expect(topic()[0]).toMatch(/(?:Time to ask a supplier again|Tijd om een leverancier opnieuw te vragen): 2\./);
    expect(topic()[0]).toMatch(/(?:webhook|kanaal).*(?:switched itself off|zichzelf uitgezet)/i);
  });
});

describe("a week of sixty made-up invoices", () => {
  it("nothing that was stopped or ran out stays untold, and no day has two messages", async () => {
    await w.target("ntfy", NTFY); await set(); w.later(1);
    const days = ["2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-16"];
    let n = 0, stopped = 0, lapsed = 0, saidStopped = 0, saidLapsed = 0; const perDay: string[] = [];
    const number = (re: RegExp, s: string) => Number(re.exec(s)?.[1] ?? 0);
    for (const [d, day] of days.entries()) {
      at(`${day}T08:${d ? "05" : "02"}:00Z`); clean(); await clock(); w.later(5); await clock();
      const said = topic(); perDay.push(`${day} ${said.length}`); expect(said.length).toBeLessThanOrEqual(1);
      const held = number(/(\d+) (?:still need|wacht)/, said[0] ?? "");
      // On the payment day the message counts everything that still stands stopped, the days before included.
      saidStopped = held ? held : saidStopped + number(/(?:Stopped since \w+|tegengehouden): (\d+)/, said[0] ?? "");
      if (d === 5) break;
      at(`${day}T10:00:00Z`); await w.signIn();
      const ready: string[] = [];
      for (let i = 0; i < 12; i++) { n++; const wrong = i % 6 === 5, b = await w.bill({ no: `WK-${1000 + n * 7}`, amount: (20 + n * 3.37).toFixed(2), due: `2026-12-${String(1 + (n % 20)).padStart(2, "0")}`, ...(wrong ? { iban: "NL91 ABNA 0417 1643 00" } : {}) }); if (b.status === "ready") ready.push(b.id); else stopped++; }
      // Somebody asks for two payments, and nobody signs one of them.
      const a = await w.batch(ready.slice(0, 1)), z = await w.batch(ready.slice(1, 2)); expect([a.status, z.status]).toEqual([201, 201]);
      expect((await w.sign((a.json.proposal as { id: string }).id)).json.status).toBe("approved"); lapsed++;
      await w.settled(); clean(); w.later(21); await clock(); w.later(5); await clock();
      saidLapsed += topic().length;
    }
    console.log(`WEEK invoices ${n}, stopped ${stopped}, ran out ${lapsed}; told by a message before: 0 and 0; now: ${saidStopped} and ${saidLapsed}; untold now: ${stopped - saidStopped + lapsed - saidLapsed}; day messages: ${perDay.join(", ")}`);
    expect([n, saidStopped, saidLapsed]).toEqual([60, stopped, lapsed]);
  }, 110_000);
});

describe("the words", () => {
  const o = { link: "https://cloud.test/#/payday", test: true };
  it("Dutch and English, one line for the money, and the last line of each", () => {
    const nl = dayMessage("nl", { ...o, payday: true, ready: 11, totals: [{ currency: "EUR", total: "14220.50" }], held: 2, stopped: 0, lapsed: 0, fresh: 0, since: "2026-11-12", today: "2026-11-13", questions: 0, off: false })!;
    expect(nl.subject).toBe("[TESTGELD] Purser: betaaldag");
    expect(nl.text).toBe("11 facturen staan klaar: EUR 14.220,50. 2 wachten nog op jou.\nBekijk ze in Purser: https://cloud.test/#/payday\nDit bericht keurt niets goed. Dat kan alleen met de passkey, in Purser.");
    const en = dayMessage("en", { ...o, test: false, payday: true, ready: 1, totals: [{ currency: "EUR", total: "14220.50" }, { currency: "USD", total: "0.10" }], held: 1, stopped: 0, lapsed: 0, fresh: 0, since: "2026-11-12", today: "2026-11-13", questions: 0, off: false })!;
    expect(en.subject).toBe("Purser: payment day");
    expect(en.text.split("\n")[0]).toBe("1 invoice is ready: EUR 14,220.50 and USD 0.10. 1 still needs you.");
    const short = dayMessage("nl", { ...o, payday: false, ready: 0, totals: [], held: 5, stopped: 2, lapsed: 1, fresh: 1, since: "2026-11-13", today: "2026-11-16", questions: 0, off: false })!;
    expect(short.text.split("\n")[0]).toBe("Sinds vrijdag tegengehouden: 2. Niet op tijd getekend: 1, er is niets betaald. Nieuwe leverancier: 1.");
    expect(lapseMessage("nl", { ...o, id: "AP-1021", n: 1, totals: [{ currency: "EUR", total: "1850.00" }] }).text.split("\n")[0]).toBe("Niet op tijd getekend: AP-1021, EUR 1.850,00. Er is niets betaald. Vraag het opnieuw met één druk.");
    expect(lapseMessage("en", { ...o, id: "AP-1021", n: 1, totals: [{ currency: "EUR", total: "1850.00" }] }).text.split("\n")[0]).toBe("Not signed in time: AP-1021, EUR 1,850.00. Nothing was paid. Ask again with one press.");
    const lapse = { ...o, id: "AP-1021", n: 1, totals: [{ currency: "EUR", total: "1850.00" }] }, first = (m: { text: string }) => m.text.split("\n")[0];
    expect(first(lapseMessage("nl", { ...lapse, look: 1 }))).toBe("Niet op tijd getekend: AP-1021, EUR 1.850,00. Er is niets betaald. Kijk er eerst naar.");
    expect(first(lapseMessage("en", { ...lapse, look: 1 }))).toBe("Not signed in time: AP-1021, EUR 1,850.00. Nothing was paid. Look at it first.");
    expect(first(lapseMessage("nl", { ...lapse, n: 3, look: 1, unsure: 1 }))).toBe("Niet op tijd getekend: 3 facturen, EUR 1.850,00. Van 1 ervan kan al een betaling lopen. Kijk eerst in Purser.");
    expect(first(lapseMessage("en", { ...lapse, n: 3, look: 1, unsure: 1 }))).toBe("Not signed in time: 3 invoices, EUR 1,850.00. There may already be a payment of 1 of them. Look in Purser first.");
    for (const m of [nl, en, short]) expect(`${m.subject}${m.text}`).not.toMatch(/—|–|undefined|\{|\bbank\b/);
  });
  it("a day with nothing in it is no message", () => {
    const none = { ...o, ready: 0, totals: [], held: 0, stopped: 0, lapsed: 0, fresh: 3, since: "2026-11-12", today: "2026-11-13", questions: 4, off: true };
    expect(dayMessage("nl", { ...none, payday: false })).toBeNull(); expect(dayMessage("en", { ...none, payday: true })).toBeNull();
  });
});
