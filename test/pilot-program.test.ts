// The pilot programme (12 Dec 2026; cloud/src/pilotProgram.ts): 100 generated invoices over 30 days for a pilot company,
// deterministic from its id, released into the normal intake path by the scheduled job; the pace (real time, 10x, now)
// set by a signed-in owner or CFO only; the drip stops at Claude's 100 reads; time saved measured by Purser's own clock
// against an assumption labelled as one. Refusals: a key, another role, a company that is not a pilot, a bad pace, a
// second start, a pace before the start. Tenant isolation: one company's programme is never another's.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isTestIban } from "../src/config/testIbans.js";
import { claimRead } from "../cloud/src/pilotReads.js";
import { ASSUMPTION_LABEL, dueCount, PILOT_DAYS, pilotClock, planOf, RELEASE_IN_REQUEST, releaseDue, runPilotDrip, scheduleOf } from "../cloud/src/pilotProgram.js";
import { sandboxTreasury } from "../cloud/src/pilotTreasury.js";
import { addPerson, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const DAY = 86_400_000;

describe("the schedule and the plan", () => {
  it("are 100 invoices over 30 days, the first at once, the same for the same company and another for another", () => {
    const s = scheduleOf("t_one");
    expect(s).toHaveLength(100);
    expect(s[0]).toBe(0);
    for (let i = 1; i < 100; i++) expect(s[i]!).toBeGreaterThan(s[i - 1]!);
    expect(s[99]!).toBeLessThan(PILOT_DAYS * DAY);
    expect(scheduleOf("t_one")).toEqual(s);
    expect(scheduleOf("t_two")).not.toEqual(s);
    const plan = planOf("t_one", "2026-12-12", "Pilot Co");
    expect(plan).toHaveLength(100);
    expect(planOf("t_one", "2026-12-12", "Pilot Co")).toEqual(plan);
    expect(new Set(plan.map((p) => p.key)).size).toBe(100);
    // A mixed week and a month end with a fraud week's cases at every tenth place; test IBANs only.
    expect(plan.filter((p) => p.fraud).length).toBeGreaterThanOrEqual(10);
    for (const k of [9, 19, 29]) expect(plan[k]!.key).toContain("fraud_week");
    for (const p of plan) expect(isTestIban(p.supplier.iban), p.key).toBe(true);
    // Each one dated by the day it is due: the last ones were issued weeks after the first.
    expect(plan[99]!.issueDate > plan[1]!.issueDate).toBe(true);
  });

  it("runs on a virtual clock: real time, 10x, and now (everything); a change of pace never goes back", () => {
    const at = "2026-12-12T10:00:00.000Z", t0 = Date.parse(at);
    const p = { started_at: at, pace: "realtime" as const, clock_ms: 0, clock_at: at };
    expect(pilotClock(p, new Date(t0 + DAY))).toBe(DAY);
    expect(pilotClock({ ...p, pace: "10x" }, new Date(t0 + DAY))).toBe(10 * DAY);
    expect(pilotClock({ ...p, pace: "10x" }, new Date(t0 + 5 * DAY))).toBe(PILOT_DAYS * DAY);
    expect(pilotClock({ ...p, pace: "now" }, new Date(t0))).toBe(PILOT_DAYS * DAY);
    // Two days at 10x, then back to real time: 20 days passed and the clock goes on from there.
    expect(pilotClock({ started_at: at, pace: "realtime", clock_ms: 20 * DAY, clock_at: new Date(t0 + 2 * DAY).toISOString() }, new Date(t0 + 3 * DAY))).toBe(21 * DAY);
    expect(dueCount(scheduleOf("t_one"), 0)).toBe(1);
    expect(dueCount(scheduleOf("t_one"), PILOT_DAYS * DAY)).toBe(100);
  });
});

describe("the pilot programme in Purser Cloud", () => {
  let c: TestCloud;
  let P: TestTenant;
  let Q: TestTenant;
  let O: TestTenant;
  beforeAll(async () => {
    c = testCloud({ engine: true });
    P = await c.tenant("pilot-co", { pilot: true });
    Q = await c.tenant("pilot-two", { pilot: true });
    O = await c.tenant("ordinary-co");
  }, 120_000);
  afterAll(() => c.close());

  it("shows a pilot company its programme before the start, with Claude off here and what the operator sets (names, no value)", async () => {
    const r = await c.req("GET", "/v1/pilot/program", { key: P.key });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ pilot: true, started: false, total: 100, released: 0, test_money: true });
    const claude = r.json.claude as { on: boolean; operator_sets: string[]; reads: { used: number; allowance: number } };
    expect(claude.on).toBe(false);
    expect(claude.operator_sets.join(" ")).toMatch(/ENGINE_CLAUDE=on/);
    expect(claude.operator_sets.join(" ")).toMatch(/KIT11_ANTHROPIC_API_KEY/);
    expect(claude.reads).toMatchObject({ used: 0, allowance: 100 });
    expect((r.json.timeline as unknown[]).length).toBe(30);
    expect((await c.req("GET", "/v1/pilot/program", { key: O.key })).json).toMatchObject({ pilot: false, started: false });
  });

  it("refuses the start to a key, to another role, and to a company that is not a pilot; nothing is started", async () => {
    const key = await c.req("POST", "/v1/pilot/program/start", { key: P.key, body: {} });
    expect(key.status).toBe(403);
    expect(key.json.code).toBe("pilot_role");
    for (const role of ["accountant", "clerk", "viewer"] as const) {
      const who = await addPerson(c, "pilot-co", P.session, role);
      const r = await c.req("POST", "/v1/pilot/program/start", { key: who.session, body: {} });
      expect(r.status, role).toBe(403);
      expect(r.json.code, role).toBe("pilot_role");
    }
    const other = await c.req("POST", "/v1/pilot/program/start", { key: O.session, body: {} });
    expect(other.status).toBe(403);
    expect(other.json.code).toBe("not_pilot");
    expect((await c.req("GET", "/v1/pilot/program", { key: P.key })).json.started).toBe(false);
    expect(await c.env.sql.first("SELECT tenant_id FROM pilot_program WHERE tenant_id = ?", [O.id])).toBeNull();
  });

  it("refuses a pace that is not one of real time, 10x and now, and a pace before the start", async () => {
    for (const body of [{ pace: "fast" }, { pace: "100x" }, {}, { pace: "now", extra: 1 }]) {
      const r = await c.req("POST", "/v1/pilot/program/pace", { key: P.session, body });
      expect(r.status, JSON.stringify(body)).toBe(400);
    }
    const early = await c.req("POST", "/v1/pilot/program/pace", { key: P.session, body: { pace: "10x" } });
    expect(early.status).toBe(409);
    expect(early.json.code).toBe("pilot_not_started");
    expect((await c.req("POST", "/v1/pilot/program/start", { key: P.session, body: { pace: "now" } })).status).toBe(400);
  });

  it("starts for the owner: the first invoice goes into the inbox at once, through the normal intake path; a second start is refused", async () => {
    const r = await c.req("POST", "/v1/pilot/program/start", { key: P.session, body: { pace: "realtime" } });
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ started: true, pace: "realtime", released: 1, pilot_day: 1 });
    const rel = r.json.releases as { seq: number; invoice_id: string | null; scenario: string }[];
    expect(rel).toHaveLength(1);
    expect(rel[0]!.invoice_id).toMatch(/^AP-/);
    // Counted against the monthly quota like any invoice, as generated.
    expect((await c.req("GET", "/v1/usage", { key: P.key })).json.by_channel).toMatchObject({ generated: 1 });
    const items = (await c.req("GET", "/v1/engine/invoices", { key: P.key })).json.items as { id: string; status: string }[];
    expect(items.find((x) => x.id === rel[0]!.invoice_id)?.status).toMatch(/^(?!paid$)/);
    const again = await c.req("POST", "/v1/pilot/program/start", { key: P.session, body: {} });
    expect(again.status).toBe(409);
    expect(again.json.code).toBe("pilot_started");
  });

  it("lets the CFO set the pace; 'now' releases the rest (a few at once, the others on the scheduled runs)", async () => {
    const cfo = await addPerson(c, "pilot-co", P.session, "cfo");
    const r = await c.req("POST", "/v1/pilot/program/pace", { key: cfo.session, body: { pace: "now" } });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ pace: "now", released: 1 + RELEASE_IN_REQUEST, due_now: 100 });
    // The scheduled job: at most 20 a company a run; one claim per invoice, so a run never releases one twice.
    const run = await runPilotDrip({ sql: c.env.sql, engine: c.env.engine! }, c.clock.now);
    expect(run.released).toBe(20);
    const seqs = (await c.env.sql.all<{ seq: number }>("SELECT seq FROM pilot_releases WHERE tenant_id = ? ORDER BY seq", [P.id])).map((x) => x.seq);
    expect(seqs).toEqual(Array.from({ length: 26 }, (_, i) => i));
    // Another company's programme is not touched: it never started.
    expect(await c.env.sql.first("SELECT tenant_id FROM pilot_releases WHERE tenant_id = ?", [Q.id])).toBeNull();
    expect((await c.req("GET", "/v1/pilot/program", { key: Q.key })).json).toMatchObject({ started: false, released: 0 });
  }, 120_000);

  it("goes on after a month's invoice quota was the stop, and every company looked at goes to the back of the line", async () => {
    await c.env.sql.run("UPDATE pilot_program SET stopped = 'invoice_quota', updated_at = '2026-01-01T00:00:00.000Z' WHERE tenant_id = ?", [P.id]);
    const run = await runPilotDrip({ sql: c.env.sql, engine: c.env.engine! }, c.clock.now);
    expect(run).toMatchObject({ companies: 1 });
    expect(run.released).toBeGreaterThan(0);
    // Nothing due: looked at, and behind the others next time, so two hundred quiet ones never keep the rest waiting.
    const total = (await c.env.sql.first<{ released: number }>("SELECT released FROM pilot_program WHERE tenant_id = ?", [P.id]))!.released;
    await c.env.sql.run("UPDATE pilot_program SET pace = 'realtime', clock_ms = 0, clock_at = ?, updated_at = '2026-01-01T00:00:00.000Z' WHERE tenant_id = ?", [c.clock.now.toISOString(), P.id]);
    expect(await runPilotDrip({ sql: c.env.sql, engine: c.env.engine! }, c.clock.now)).toEqual({ companies: 1, released: 0 });
    expect(await c.env.sql.first("SELECT released, updated_at FROM pilot_program WHERE tenant_id = ?", [P.id])).toEqual({ released: total, updated_at: c.clock.now.toISOString() });
    await c.env.sql.run("UPDATE pilot_program SET pace = 'now' WHERE tenant_id = ?", [P.id]);
  }, 120_000);

  it("shows time saved measured by Purser's clock against an assumption labelled as one, and the cases it stopped", async () => {
    const r = await c.req("GET", "/v1/pilot/program", { key: P.key });
    const T = r.json.time_saved as { invoices_handled: number; measured: { invoices: number; median_ms: number | null }; assumption: { manual_minutes_per_invoice: number; label: string }; minutes_saved: number | null };
    expect(T.invoices_handled).toBeGreaterThanOrEqual(20);
    expect(T.measured.invoices).toBeGreaterThan(0);
    expect(T.measured.median_ms).not.toBeNull();
    expect(T.assumption).toMatchObject({ manual_minutes_per_invoice: 12, label: ASSUMPTION_LABEL });
    expect(ASSUMPTION_LABEL).toBe("assumption, change it");
    expect(T.minutes_saved).toBeGreaterThan(0);
    const S = r.json.stopped_cases as { total: number; fraud_sent: number; fraud_held: number };
    expect(S.fraud_sent).toBeGreaterThan(0);
    expect(S.total).toBeGreaterThan(0);
    // The baseline is editable by an owner or the CFO, held to 1 to 240 minutes; an accountant may not.
    expect((await c.req("POST", "/v1/pilot/program/assumption", { key: P.session, body: { manual_minutes: 0 } })).status).toBe(400);
    expect((await c.req("POST", "/v1/pilot/program/assumption", { key: P.session, body: { manual_minutes: "12" } })).status).toBe(400);
    const acc = await addPerson(c, "pilot-co", P.session, "accountant", "Second accountant");
    expect((await c.req("POST", "/v1/pilot/program/assumption", { key: acc.session, body: { manual_minutes: 20 } })).json.code).toBe("pilot_role");
    const set = await c.req("POST", "/v1/pilot/program/assumption", { key: P.session, body: { manual_minutes: 20 } });
    expect(set.status).toBe(200);
    expect((set.json.time_saved as typeof T).assumption.manual_minutes_per_invoice).toBe(20);
  });

  it("stops the drip once Claude's 100 reads are used: nothing more is released for that company, another's is untouched", async () => {
    for (let i = 0; i < 100; i++) await claimRead(c.env.sql, P.id, i.toString(16).padStart(16, "f"), c.clock.now);
    const before = (await c.env.sql.first<{ released: number }>("SELECT released FROM pilot_program WHERE tenant_id = ?", [P.id]))!.released;
    const out = await releaseDue({ sql: c.env.sql, engine: c.env.engine! }, P.id, c.clock.now);
    expect(out).toEqual({ released: 0, stopped: "claude_allowance" });
    expect((await c.env.sql.first<{ released: number }>("SELECT released FROM pilot_program WHERE tenant_id = ?", [P.id]))!.released).toBe(before);
    const v = await c.req("GET", "/v1/pilot/program", { key: P.key });
    expect(v.json.stopped).toBe("claude_allowance");
    expect(String(v.json.stopped_words)).toMatch(/Claude's pilot allowance of 100 reads is used/);
    expect((v.json.claude as { reads: { used: number } }).reads.used).toBe(100);
    // The other pilot's count and programme are its own.
    expect(((await c.req("GET", "/v1/pilot/program", { key: Q.key })).json.claude as { reads: { used: number } }).reads.used).toBe(0);
    const q = await c.req("POST", "/v1/pilot/program/start", { key: Q.session, body: { pace: "10x" } });
    expect(q.status).toBe(201);
    expect(q.json).toMatchObject({ released: 1, stopped: null });
  });

  it("a month's quota stops the drip for that month only: the new month's first run releases again", async () => {
    const N = await c.tenant("pilot-quota", { pilot: true }), deps = { sql: c.env.sql, engine: c.env.engine! };
    const state = () => c.env.sql.first<{ released: number; stopped: string | null }>("SELECT released, stopped FROM pilot_program WHERE tenant_id = ?", [N.id]);
    expect((await c.req("POST", "/v1/pilot/program/start", { key: N.session, body: { pace: "realtime" } })).status).toBe(201);
    const month = c.clock.now.toISOString().slice(0, 7), end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 1) - 300_000), next = new Date(end.getTime() + 600_000);
    // The month's practice invoices are used up; the company's window is long enough to reach the next month.
    await c.env.sql.run("INSERT INTO intake_counts (tenant_id, month, channel, n, updated_at) VALUES (?, ?, 'generated', 100000, ?) ON CONFLICT (tenant_id, month, channel) DO UPDATE SET n = 100000", [N.id, month, end.toISOString()]);
    await c.env.sql.run("UPDATE pilot_window SET ends_at = ? WHERE tenant_id = ?", [new Date(next.getTime() + 5 * DAY).toISOString(), N.id]);
    const before = (await state())!.released;
    await runPilotDrip(deps, end);
    await runPilotDrip(deps, end);
    expect(await state()).toEqual({ released: before, stopped: "invoice_quota" });
    await runPilotDrip(deps, next);
    const after = (await state())!;
    expect(after.released).toBeGreaterThan(before);
    expect(after.stopped).toBeNull();
  }, 120_000);

  it("shows a sandbox company its cash from the cloud's own records (the engine's test money and the invoices not yet paid)", async () => {
    const r = await c.req("GET", "/v1/treasury", { key: P.key });
    expect(r.status).toBe(200);
    expect(r.json.source).toBe("engine");
    const T = r.json.treasury as { money: string; cash: { currency: string; cents: number }[]; forecast: { weeks: unknown[] }; fx: { proposals: unknown[] } };
    expect(T.money).toBe("test money (Airwallex sandbox)");
    expect(T.cash.length).toBeGreaterThan(0);
    expect(T.forecast.weeks).toHaveLength(13);
    expect(T.fx.proposals).toEqual([]);
    // An ordinary company without a runner's push: as before, nothing.
    expect((await c.req("GET", "/v1/treasury", { key: O.key })).json.treasury).toBeNull();
  });
});

describe("the sandbox treasury", () => {
  it("takes each unpaid invoice's total on its due date and refuses balances that are not amounts", () => {
    const now = new Date("2026-12-12T10:00:00Z");
    const inv = (id: string, status: string, total: string, due: string) => ({ id, status, total, due_date: due, currency: "EUR", status_words: "", payable: false, vendor: "V", invoice_no: "1", read_by: "parser", findings: [], doc_sha256: "x", proposal: null });
    const t = sandboxTreasury({ EUR: "1000.00" }, [inv("AP-1", "ready", "300.00", "2026-12-14"), inv("AP-2", "paid", "999.00", "2026-12-14"), inv("AP-3", "needs_review", "900.00", "2026-12-30"), inv("AP-4", "ready", "5.00", "2027-06-30")], now)!;
    const cur = (t.forecast as { currencies: { currency: string; out_cents: number; closing_cents: number; below_floor_weeks: number[] }[] }).currencies[0]!;
    expect(cur).toMatchObject({ currency: "EUR", out_cents: 120_000, closing_cents: -20_000 });
    expect(cur.below_floor_weeks.length).toBeGreaterThan(0);
    expect((t.forecast as { excluded: { ref: string }[] }).excluded.map((x) => x.ref)).toEqual(["AP-4"]);
    expect(sandboxTreasury({ EUR: "lots" }, [], now)).toBeNull();
  });
  it("a held invoice (fraud, a real IBAN) is never an outflow: it is listed as excluded, and not counted as a payment", () => {
    const now = new Date("2026-12-12T10:00:00Z");
    const inv = (id: string, status: string, total: string) => ({ id, status, total, due_date: "2026-12-14", currency: "EUR", status_words: "", payable: false, vendor: "V", invoice_no: "1", read_by: "parser", findings: [], doc_sha256: "x", proposal: null });
    const t = sandboxTreasury({ EUR: "1000.00" }, [inv("AP-1", "ready", "300.00"), inv("AP-9", "blocked", "50000.00")], now)!;
    const cur = (t.forecast as { currencies: { out_cents: number }[] }).currencies[0]!;
    expect(cur.out_cents).toBe(30_000);
    expect((t.forecast as { excluded: { ref: string; why: string }[] }).excluded).toEqual([expect.objectContaining({ ref: "AP-9", why: expect.stringMatching(/not counted as a payment/) })]);
  });
});

describe("the console's Pilot programme page", () => {
  it("is at #/pilot with the counter, the drip, the pace, time saved (the assumption said as one) and the links, in English and Dutch", async () => {
    const { consolePage } = await import("../cloud/src/console.js");
    const { t } = await import("../src/ui/i18n.js");
    const html = consolePage("n0nce", { origin: "https://x.test", rpId: "x.test", mailDomain: "", engine: true });
    expect(html).toContain("'/pilot':pilotView");
    expect(html).toContain("api('/v1/pilot/program')");
    expect(html).toContain("'/v1/pilot/program/pace'");
    expect(html).toContain("'/v1/pilot/program/assumption'");
    expect(html).toContain("role','progressbar'");
    // Nothing on the page approves or pays.
    const page = html.slice(html.indexOf("async function pilotView"), html.indexOf("async function pilotView") + 8000);
    expect(page).not.toMatch(/\/approve|navigator\.credentials/);
    for (const k of ["cs.pp.h", "cs.pp.used_up", "cs.pp.saved_lede", "cs.pp.l_vat", "cs.pp.l_cash"] as const) {
      expect(t("en", k)).not.toBe(k);
      expect(t("nl", k)).not.toBe(k);
    }
    expect(t("en", "cs.pp.used_up")).toMatch(/Claude's pilot allowance of 100 reads is used/);
    expect(t("en", "cs.pp.saved_lede")).toMatch(/assumption/);
  });
});
