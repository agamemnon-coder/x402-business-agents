// The payment day over Purser Cloud's own routes (cloud/src/payday.ts): who may set it and who only reads it, what is never on
// the list and stays refused by the batch route, that no company sees another's, that the clock leaves the other jobs of its run as
// they were, and the whole of it once: the message, the list, one press, one signature, eleven paid once. The stand-in bank, no network.
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { paydayClock } from "../cloud/src/payday.js";
import { GUARD_CRON } from "../cloud/src/guard.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { d1Sql, type D1Like } from "../cloud/src/store.js";
import worker, { type Bindings } from "../cloud/src/worker.js";
import { addPerson, stepUpHeaders } from "./support/cloud.js";
import { paydayWorld, type PaydayWorld } from "./support/paydayWorld.js";

interface Row { id: string; vendor: string; amount: string; currency: string; due: string | null; last: string | null; tick: boolean; why: string; note: { en: string; nl: string } | null; waits_until?: string }
interface View { on: boolean; setting: { weekday: number | null; hour: number; brief: boolean } | null; may_set: boolean; may_file: boolean; heard: boolean; today: string; next_payday: string | null; payday: string | null; now: Row[]; later: Row[]; first: { id: string; says: { en: string; nl: string } }[]; first_all: number; totals: { currency: string; total: string }[]; waiting: number; quiet: boolean; told: boolean }
const NTFY = "https://ntfy.sh/purser-payday-test-topic", day = { weekday: 5, hour: 9, brief: true };
let w: PaydayWorld;
const view = async (key = w.A.session) => { const r = await w.c.req("GET", "/v1/payday", { key }); expect(r.status, JSON.stringify(r.json)).toBe(200); return r.json as unknown as View; };
const set = (key: string, body: unknown = day) => w.c.req("POST", "/v1/payday", { key, body });
const settings = () => w.c.env.sql.all("SELECT tenant_id, weekday, hour, brief FROM payday_settings", []);
const status = async (id: string) => (await w.c.env.engine!(w.A.id).invoice(id))?.status;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-13T07:00:00Z") });
  w = await paydayWorld("payday-co", { now: "2026-11-13T07:00:00Z", clock: (d) => { vi.setSystemTime(d); } });
}, 60_000);
afterEach(() => { w.c.close(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("who sets it, and who only reads it", () => {
  it("only a signed-in owner: a CFO, a clerk, an accountant, a viewer and an API key are refused, and nothing is written", async () => {
    expect((await set(w.A.key)).status).toBe(403);
    for (const role of ["cfo", "clerk", "accountant", "viewer"] as const) {
      const p = await addPerson(w.c, "payday-co", w.A.session, role, `A ${role}`);
      expect((await set(p.session)).status, role).toBe(403);
      const v = await view(p.session); expect([v.may_set, v.may_file, v.setting], role).toEqual([false, false, null]);
    }
    expect(await settings()).toEqual([]);
  }, 60_000);
  it("an owner sets it, changes it and takes the day away; one row, and everybody reads it", async () => {
    expect((await view())).toMatchObject({ on: true, setting: null, may_set: true, may_file: true, heard: false, today: "2026-11-13", next_payday: null, payday: null });
    expect((await set(w.A.session)).json).toMatchObject({ setting: { weekday: 5, hour: 9, brief: true }, next_payday: "2026-11-20", payday: "2026-11-13" });
    expect((await set(w.A.session, { weekday: null, hour: 18, brief: false })).json).toMatchObject({ setting: { weekday: null, hour: 18, brief: false }, next_payday: null });
    expect(await settings()).toEqual([{ tenant_id: w.A.id, weekday: null, hour: 18, brief: 0 }]);
    expect((await view(w.A.key))).toMatchObject({ may_set: false, may_file: false, setting: { hour: 18 } });
  });
  it("says that nobody hears it while a target is in its first day or its channel is not set up here", async () => {
    w.c.env.targetActivationHours = 24; await w.target("ntfy", NTFY); expect((await view()).heard).toBe(false);
    w.c.env.targetActivationHours = 0; await w.target("email", "cfo@example.com"); expect((await view()).heard).toBe(false);
    await w.target("ntfy", `${NTFY}-2`); expect((await view()).heard).toBe(true);
  });
  it("after the press it says who is told: a Slack channel counts there, and not for the payment day's own message", async () => {
    expect(await view()).toMatchObject({ heard: false, told: false });
    w.c.env.targetActivationHours = 24; const slack = async () => w.c.req("POST", "/v1/chat-hooks/slack", { key: w.A.session, headers: await stepUpHeaders(w.c, w.A.session, w.A.ownerPasskey), body: { url: "https://hooks.slack.com/services/T0000TEST/B0000TEST/abcdefghijklmnop" } });
    expect((await slack()).status).toBe(200); expect(await view(), "in its first day it hears nothing").toMatchObject({ heard: false, told: false });
    await w.c.env.sql.run("DELETE FROM target_activations", []); expect(await view()).toMatchObject({ heard: false, told: true });
    await w.c.env.sql.run("UPDATE chat_hooks SET disabled_at = '2026-11-13T00:00:00.000Z'", []); expect(await view()).toMatchObject({ heard: false, told: false });
    await w.c.env.sql.run("INSERT INTO webhooks (tenant_id, id, url, secret, created_at, created_by) VALUES (?, 'main', 'https://hooks.example/x', 's', '2026-11-01', 'u')", [w.A.id]); expect((await view()).told).toBe(true);
    const B = await w.c.tenant("other-co"); expect((await view(B.session)).told).toBe(false);
  });
  it("another company's list and setting are its own", async () => {
    const B = await w.c.tenant("other-co"); await set(w.A.session);
    const a = await w.bill({ no: "BTX-2026-107", amount: "117.13", due: "2026-11-16" }), b = await w.bill({ no: "BTX-2026-208", amount: "208.13", due: "2026-11-16", to: B });
    const A = await view(), other = await view(B.session);
    expect(A.now.map((r) => r.amount)).toEqual(["117.13"]); expect(other.now.map((r) => r.amount)).toEqual(["208.13"]);
    expect([other.setting, A.now[0]!.id, other.now[0]!.id]).toEqual([null, a.id, b.id]);
  });
});

describe("what cannot be paid from it", () => {
  it("a stopped one, a new supplier's and one that waits already are not in 'pay now', and the batch route refuses them as before", async () => {
    const stop = await w.bill({ no: "BTX-2026-900", amount: "77.10", due: "2026-11-16", iban: "NL91 ABNA 0417 1643 00" }), fresh = await w.bill({ no: "NEW-1", amount: "50.00", due: "2026-11-16", vendor: "Nieuw Atelier B.V.", iban: "NL02 ABNA 0123 4567 89" });
    const wait = await w.bill({ no: "BTX-2026-107", amount: "117.13", due: "2026-11-16" }); await w.batch([wait.id]);
    const v = await view();
    expect([v.now, v.later, v.totals]).toEqual([[], [], []]);
    expect(v.first.map((i) => i.id)).toEqual([stop.id, fresh.id]);
    expect(v.first[0]!.says).toEqual({ en: "Bank account differs from the one on file", nl: "Rekeningnummer wijkt af van wat bekend is" });
    const r = await w.batch([stop.id, fresh.id, wait.id]);
    expect(r.status).toBe(409); expect((r.json.not_planned as unknown[]).length).toBe(3);
  });
  it("no due date read: there, last, without a tick; one that came in late keeps the check's words and has no tick", async () => {
    await w.bill({ no: "BTX-2026-107", amount: "117.13", due: "" }); await w.bill({ no: "BTX-2026-114", amount: "243.90", due: "2026-11-10" }); await w.bill({ no: "BTX-2026-121", amount: "351.47", due: "2026-11-16" });
    const v = await view(); expect(v.first).toEqual([]);
    expect(v.now.map((r) => [r.amount, r.why, r.tick, r.note?.nl ?? null])).toEqual([
      ["243.90", "late", false, "De vervaldatum is voorbij: ga na of hij al betaald is"], ["351.47", "due", true, null], ["117.13", "no_date", false, v.now[2]!.note?.nl ?? null]]);
  });
  it("after the press the list is empty, and it says that one waits for a signature, not that nothing is due", async () => {
    expect(await view()).toMatchObject({ now: [], waiting: 0, quiet: true });
    const a = await w.bill({ no: "BTX-2026-107", amount: "117.13", due: "2026-11-15" }), r = await w.batch([a.id]);
    expect(await view()).toMatchObject({ now: [], later: [], first: [], waiting: 1, quiet: false });
    expect((await w.sign((r.json.proposal as { id: string }).id)).json.status).toBe("approved"); await w.settled();
    expect(await view()).toMatchObject({ now: [], waiting: 0, quiet: true });
    await w.bill({ no: "BTX-2026-900", amount: "77.10", due: "2026-11-10", iban: "NL91 ABNA 0417 1643 00" });
    expect(await view()).toMatchObject({ now: [], waiting: 0, quiet: false });
  });
  it("one stopped, refused or paid between the list and the press stays out, with the engine's reason; pressed twice, nothing is paid twice", async () => {
    const a = await w.bill({ no: "BTX-2026-107", amount: "117.13", due: "2026-11-16" }), b = await w.bill({ no: "BTX-2026-114", amount: "243.90", due: "2026-11-16" }), d = await w.bill({ no: "BTX-2026-121", amount: "351.47", due: "2026-11-16" });
    const ids = (await view()).now.map((r) => r.id); expect(ids).toEqual([a.id, b.id, d.id]);
    expect((await w.batch([a.id])).status).toBe(201);
    expect(await w.c.env.engine!(w.A.id).rejectInvoice({ person: w.A.owner, invoice_id: b.id, reason: "We never ordered this, says the shop.", frees: [] })).toMatchObject({ ok: true });
    const r = await w.batch(ids); expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect((r.json.planned as { id: string }[]).map((x) => x.id)).toEqual([d.id]);
    const out = r.json.not_planned as { id: string; reason: string }[];
    expect(out.map((x) => x.id)).toEqual([a.id, b.id]); for (const x of out) expect(x.reason.length).toBeGreaterThan(10);
    const again = await w.batch(ids); expect(again.status).toBe(409);
    expect((await w.sign((r.json.proposal as { id: string }).id)).json.status).toBe("approved");
    expect([await status(a.id), await status(b.id), await status(d.id)]).toEqual(["waiting_cfo", "rejected", "paid"]);
    expect((await w.c.env.sql.all("SELECT id FROM payments WHERE tenant_id = ?", [w.A.id])).length).toBe(1);
  });
});

describe("the whole of it, once", () => {
  it("an engine that never answers keeps nobody waiting: that is logged, and the next company hears its message and its lapse", async () => {
    await w.target("ntfy", NTFY); await set(w.A.session); const b = await w.bill({ no: "BTX-2026-778", amount: "100.00", due: "2026-11-18" });
    expect((await w.c.req("POST", `/v1/engine/invoices/${b.id}/pay`, { key: w.A.session })).status).toBe(200); w.later(1);
    // Two that hang, one on each side of it, each with a day's message due and a request that ran out.
    const stuck = ["t_0StuckCompany", "t_zStuckCompany"], sql = w.c.env.sql;
    for (const id of stuck) {
      await sql.run("INSERT INTO tenants (id, slug, name, created_at, language) VALUES (?, ?, 'Stuck', '2026-11-01T00:00:00.000Z', 'nl')", [id, id.toLowerCase().replace("_", "-")]);
      await sql.run("INSERT INTO payday_settings (tenant_id, weekday, hour, brief, set_at, set_by) VALUES (?, 5, 9, 1, '2026-11-02T00:00:00.000Z', 'u')", [id]);
      await sql.run("INSERT INTO engine_events (tenant_id, id, type, invoice_id, data_json, created_at, attempts) VALUES (?, 'e1', 'approval.needed', 'AP-0001', ?, '2026-11-13T07:05:00.000Z', 1)", [id, JSON.stringify({ proposal_id: "P-0001", invoice_id: "AP-0001", amount: "10.00", currency: "EUR" })]);
    }
    w.later(65); w.out.length = 0; const errors: string[] = []; vi.spyOn(console, "error").mockImplementation((x: unknown) => { errors.push(String(x)); }); vi.spyOn(console, "log").mockImplementation((x: unknown) => { errors.push(String(x)); });
    const asked: string[] = [], never = new Promise<never>(() => undefined), t0 = performance.now();
    await paydayClock({ sql, origin: "https://cloud.test", outbound: w.c.env.outbound, engineMs: 300, engine: (id) => { asked.push(id); return stuck.includes(id) ? { sync: () => never } as never : w.c.env.engine!(id); } }, w.c.clock.now);
    expect(performance.now() - t0).toBeLessThan(20_000); expect(new Set(asked)).toEqual(new Set([...stuck, w.A.id]));
    expect(w.out.filter((x) => x.url === NTFY).length).toBeGreaterThanOrEqual(1); expect((await sql.all("SELECT 1 FROM told_messages WHERE tenant_id = ? AND key = 'day|2026-11-13'", [w.A.id])).length).toBe(1);
    // Not told is not taken: the next run tries those again.
    expect(await sql.all("SELECT key FROM told_messages WHERE tenant_id IN (?, ?)", stuck)).toEqual([]);
    for (const id of stuck) for (const what of ["payday_lapse_failed", "payday_day_failed"]) expect(errors.filter((e) => e.includes(what) && e.includes(id) && e.includes("did not answer within")), `${what} ${id}`).toHaveLength(1);
  }, 30_000);
  it("with more companies than one question holds: each open one whose hour it is hears it once, a closed one never", async () => {
    await w.target("ntfy", NTFY); await set(w.A.session); await w.bill({ no: "BTX-2026-777", amount: "100.00", due: "2026-11-18" });
    const made = (n: number) => `t_${n % 2 ? "0" : "z"}MadeCompany${String(n).padStart(3, "0")}`;
    for (let n = 0; n < 200; n++) await w.c.env.sql.run("INSERT INTO tenants (id, slug, name, created_at, language, closed_at) VALUES (?, ?, ?, ?, 'nl', ?)", [made(n), `many-${n}`, `Many ${n}`, "2026-11-01T00:00:00.000Z", n >= 195 ? "2026-11-02T00:00:00.000Z" : null]);
    for (const n of [0, 1, 196, 197]) await w.c.env.sql.run("INSERT INTO payday_settings (tenant_id, weekday, hour, brief, set_at, set_by) VALUES (?, NULL, 9, 1, '2026-11-02T00:00:00.000Z', 'u')", [made(n)]);
    w.later(65); w.out.length = 0; const run = () => paydayClock({ sql: w.c.env.sql, origin: "https://cloud.test", outbound: w.c.env.outbound, engine: (id) => (id === w.A.id ? w.c.env.engine!(id) : { sync: async () => undefined } as never) }, w.c.clock.now);
    await run(); await run(); expect(w.out.filter((x) => x.url === NTFY).length).toBe(1);
    expect((await w.c.env.sql.all<{ tenant_id: string }>("SELECT tenant_id FROM told_messages WHERE key = 'day|2026-11-13' ORDER BY tenant_id", [])).map((r) => r.tenant_id)).toEqual([made(1), w.A.id, made(0)].sort());
  }, 60_000);
  it("the message, the list, one press, one signature, eleven paid exactly once, the receipt", async () => {
    await w.target("ntfy", NTFY); await w.target("ntfy", `${NTFY}-2`); await w.target("ntfy", `${NTFY}-3`); await set(w.A.session);
    for (let i = 1; i <= 11; i++) await w.bill({ no: `BTX-2026-${100 + i * 7}`, amount: (100 + i * 17.13).toFixed(2), due: "2026-11-18" });
    w.later(65); w.out.length = 0; await paydayClock({ sql: w.c.env.sql, origin: "https://cloud.test", outbound: w.c.env.outbound, alerts: undefined, engine: w.c.env.engine }, w.c.clock.now);
    const mine = w.out.filter((x) => x.url === NTFY); expect(mine.length).toBe(1);
    await w.signIn(); const v = await view();
    expect(v).toMatchObject({ totals: [{ currency: "EUR", total: "2230.58" }], payday: "2026-11-13" });
    expect(mine[0]!.body).toContain(v.totals[0]!.total.replace(".", ",").replace("2230", "2.230"));
    w.out.length = 0;
    const r = await w.batch(v.now.filter((x) => x.tick).map((x) => x.id)); await w.settled();
    expect([(r.json.planned as unknown[]).length, r.json.not_planned]).toEqual([11, []]);
    // The known nuisance, measured (docs/payday.md): one approval alert for each invoice and target, and the hour holds thirty.
    expect(w.out.filter((x) => x.url.startsWith(NTFY)).length).toBe(30);
    expect(await w.c.env.sql.all("SELECT status, COUNT(*) AS n FROM alert_deliveries WHERE event_key LIKE 'approval.needed|%' GROUP BY status ORDER BY status", [])).toEqual([{ status: "capped", n: 3 }, { status: "sent", n: 30 }]);
    const p = r.json.proposal as { id: string; expires_at: string };
    expect(Date.parse(p.expires_at)).toBeGreaterThan(w.c.clock.now.getTime());
    expect((await w.sign(p.id)).json.status).toBe("approved"); await w.settled();
    for (const x of v.now) expect(await status(x.id)).toBe("paid");
    const paid = await w.c.env.sql.all<{ invoice_id: string }>("SELECT invoice_id FROM payments WHERE tenant_id = ?", [w.A.id]);
    expect([paid.length, new Set(paid.map((x) => x.invoice_id)).size]).toEqual([11, 11]);
    expect((await view())).toMatchObject({ now: [], totals: [] });
    // One signature on record for the batch, and each of the eleven names it.
    const signed = await w.c.env.sql.all<{ subject: string; payload_json: string }>("SELECT subject, payload_json FROM audit_rows WHERE event = 'proposal.approved'", []);
    expect(signed.filter((x) => x.subject === p.id).length).toBe(1); expect(signed.filter((x) => (JSON.parse(x.payload_json) as { batch?: { id: string } }).batch?.id === p.id).length).toBe(11);
    expect((await w.sign(p.id)).json.status).not.toBe("approved");
    // Later that day the clock has nothing more to tell.
    w.out.length = 0; w.later(30); await paydayClock({ sql: w.c.env.sql, origin: "https://cloud.test", outbound: w.c.env.outbound, engine: w.c.env.engine }, w.c.clock.now);
    expect(w.out).toEqual([]);
  }, 90_000);
});

describe("in the run of every five minutes", () => {
  type V = string | number | null;
  function d1(db = new Database(":memory:")): D1Like & { db: Database.Database } {
    const stmt = (sql: string, params: V[] = []) => ({ sql, params, bind: (...v: V[]) => stmt(sql, v), all: async <T>() => ({ results: db.prepare(sql).all(...params) as T[] }), first: async <T>() => ((db.prepare(sql).get(...params) as T | undefined) ?? null),
      run: async () => { const s = db.prepare(sql); return { meta: { changes: s.reader ? (s.all(...params), 0) : s.run(...params).changes } }; } });
    return { db, prepare: (sql: string) => stmt(sql), batch: async (s: unknown[]) => { db.transaction(() => { for (const x of s as { sql: string; params: V[] }[]) db.prepare(x.sql).run(...x.params); })(); return []; }, exec: async (sql: string) => { db.exec(sql); return {}; } } as unknown as D1Like & { db: Database.Database };
  }
  const start = async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in a test"));
    const b = { DB: d1(), SESSION_SECRET: "s".repeat(48), ADMIN_TOKEN_SHA256: "0".repeat(64), RP_ID: "cloud.test", ORIGIN: "https://cloud.test" } as unknown as Bindings & { DB: ReturnType<typeof d1> }, lines: string[] = [];
    for (const m of ["log", "info", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((l: unknown) => { lines.push(String(l)); });
    await worker.fetch(new Request("https://cloud.test/v1/health"), b);
    b.DB.db.prepare("INSERT INTO tenants (id, slug, name, created_at, language) VALUES ('t_quietcompany', 'quiet-co', 'Quiet', '2026-11-01T00:00:00.000Z', 'nl')").run();
    b.DB.db.prepare("INSERT INTO payday_settings (tenant_id, weekday, hour, brief, set_by, set_at) VALUES ('t_quietcompany', NULL, 7, 1, 'u', '2026-11-01T00:00:00.000Z')").run();
    return { b, lines, told: () => b.DB.db.prepare("SELECT key FROM told_messages").all() };
  };
  it("it runs there; one that throws is logged, and the guard and the other jobs did theirs", async () => {
    const { b, lines, told } = await start();
    await worker.scheduled({ cron: GUARD_CRON }, b); expect(told()).toEqual([{ key: "day|2026-11-13" }]);
    b.DB.db.exec("DROP TABLE told_messages; CREATE VIEW told_messages AS SELECT 1 AS nope"); lines.length = 0;
    await expect(worker.scheduled({ cron: GUARD_CRON }, b)).resolves.toBeUndefined();
    const all = lines.join("\n"); expect(all).toMatch(/payday_failed/); expect(all).toMatch(/guard_pass/); expect(all).not.toMatch(/guard_failed|loosenings_failed|oauth_ends_failed/);
  });
  it("not while the platform is frozen: no message and no row", async () => {
    const { b, told } = await start();
    await setFreeze(d1Sql(b.DB), { on: true, by: "admin", reason: "a test", now: new Date() });
    await worker.scheduled({ cron: GUARD_CRON }, b); expect(told()).toEqual([]);
  });
});
