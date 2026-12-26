// The money SLIs in Purser Cloud (P20-032; cloud/src/edge/autopilot.ts checkMoneySlo): measured each night from the company's
// own ledger, by the real engine; a miss is an alarm in that company's log that night, once a day while it stands and at once
// when another payment joins it, never in another company's log and never with a supplier's words in it. No network.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MoneySli } from "../src/ops/moneySli.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { checkMoneySlo, runAutopilot } from "../cloud/src/edge/autopilot.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

const NIGHT = new Date("2026-11-20T03:17:00Z"), at = (h: number) => new Date(NIGHT.getTime() + h * 3_600_000);
const slo = (o: { misses?: string[]; twice?: string[]; differences?: string[] } = {}): MoneySli => ({
  window: { from: "", to: "", days: 30 }, approval_correctness: { executed: 9, correct: 9 - (o.misses?.length ?? 0), misses: o.misses ?? [] },
  reconciliation: { runs: 0, clean: 0, with_differences: o.differences ?? [], longest_gap_hours: null }, pay_once: { paid_bills: 9, paid_twice: o.twice ?? [] },
  met: { approval_correctness: !o.misses?.length, reconciliation: false, pay_once: !o.twice?.length },
});

describe("the nightly measurement", () => {
  let c: TestCloud;
  beforeEach(() => { c = testCloud({ engine: true }); });
  afterEach(() => c.close());
  const alarms = async (id: string) => (await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_log WHERE tenant_id = ? AND kind = 'integrity.alarm' ORDER BY at", [id]).catch(() => [])).map((r) => JSON.parse(r.detail_json) as { what: string; count: number });
  const check = (id: string, s: MoneySli, now: Date) => checkMoneySlo(c.env.sql, id, { moneySlo: async () => s }, now);

  it("the real engine of a company with nothing wrong: measured, no alarm, and the night's digest is written", async () => {
    const t = await c.tenant("northwind");
    expect((await c.req("POST", "/v1/engine/documents", { key: t.key, body: { filename: "a.pdf", mime: "application/pdf", base64: Buffer.from(await pdfOf(EN)).toString("base64") } })).status).toBe(200);
    let asked = 0;
    const engine = (id: string): EngineApi => new Proxy(c.env.engine!(id), { get: (e, m) => (m === "moneySlo" ? (d?: number) => { asked++; return e.moneySlo(d); } : e[m as keyof EngineApi]) });
    expect((await runAutopilot(c.env.sql, engine, { now: NIGHT })).done).toEqual([t.id]);
    expect(asked).toBe(1);
    expect(await alarms(t.id)).toEqual([]);
  }, 60_000);

  it("a miss is an alarm that night, with a count and no supplier's words; the other company hears nothing", async () => {
    const a = await c.tenant("northwind"), b = await c.tenant("bravo");
    expect(await check(a.id, slo({ misses: ["P-0001"], twice: ["INV-7 · Bergtex Textil"], differences: ["reconcile#4"] }), NIGHT)).toEqual(["approval", "paid_twice", "reconciliation"]);
    const got = await alarms(a.id);
    expect(got.map((x) => [x.what, x.count])).toEqual([["money_slo_approval", 1], ["money_slo_paid_twice", 1], ["money_slo_reconciliation", 1]]);
    expect(JSON.stringify(got)).not.toContain("Bergtex");
    expect(await check(b.id, slo(), NIGHT)).toEqual([]);
    expect(await alarms(b.id)).toEqual([]);
  });

  it("the same miss is said again once a day, not every run; one more payment is a new alarm at once", async () => {
    const t = await c.tenant("northwind");
    await check(t.id, slo({ misses: ["P-0001"] }), NIGHT);
    await check(t.id, slo({ misses: ["P-0001"] }), at(1));
    expect(await alarms(t.id)).toHaveLength(1);
    await check(t.id, slo({ misses: ["P-0002", "P-0001"] }), at(2));
    expect((await alarms(t.id)).map((x) => x.count)).toEqual([1, 2]);
    await check(t.id, slo({ misses: ["P-0001", "P-0002"] }), at(27));
    expect(await alarms(t.id)).toHaveLength(3);
  });

  it("a measurement that fails is logged and costs the company nothing else", async () => {
    const t = await c.tenant("northwind");
    await c.req("POST", "/v1/engine/documents", { key: t.key, body: { filename: "a.pdf", mime: "application/pdf", base64: Buffer.from(await pdfOf(EN)).toString("base64") } });
    const engine = (id: string): EngineApi => new Proxy(c.env.engine!(id), { get: (e, m) => (m === "moneySlo" ? () => Promise.reject(new Error("ledger away")) : e[m as keyof EngineApi]) });
    expect((await runAutopilot(c.env.sql, engine, { now: NIGHT })).done).toEqual([t.id]);
    expect(await alarms(t.id)).toEqual([]);
  }, 60_000);

  it("the platform's health says whether every company was measured these two nights and met, as a yes or a no, never whose or how many", async () => {
    const health = async (h: number) => { c.clock.now = at(h); return (await c.req("GET", "/v1/health")).json.money as unknown; };
    expect(await health(0)).toEqual({ ok: null, measured: null });
    const a = await c.tenant("northwind"), b = await c.tenant("bravo");
    await c.env.sql.run("INSERT OR IGNORE INTO engine_companies (tenant_id, first_at) VALUES (?, ?), (?, ?)", [a.id, at(-1).toISOString(), b.id, at(-1).toISOString()]);
    let missed: string | null = null, away: string | null = null;
    const engine = (id: string): EngineApi => new Proxy(c.env.engine!(id), { get: (e, m) => (m === "moneySlo" ? async () => { if (id === away) throw new Error("away"); return slo(id === missed ? { twice: ["INV-7"] } : {}); } : e[m as keyof EngineApi]) });
    await runAutopilot(c.env.sql, engine, { now: at(24) });
    // The clock of the check, not of the run's own machine: both nights fall within the window.
    await c.env.sql.run("UPDATE autopilot_runs SET finished_at = ?", [at(24).toISOString()]);
    // A company of the last two days has had no night yet and counts from its third.
    expect(await health(25)).toEqual({ ok: null, measured: null });
    expect(await health(60)).toEqual({ ok: true, measured: true });
    // No night since: said, though nothing was found wrong.
    expect(await health(73)).toEqual({ ok: false, measured: false });
    missed = b.id;
    await runAutopilot(c.env.sql, engine, { now: at(72) });
    await c.env.sql.run("UPDATE autopilot_runs SET finished_at = ? WHERE day = ?", [at(72).toISOString(), at(72).toISOString().slice(0, 10)]);
    expect(await health(73)).toEqual({ ok: false, measured: true });
    missed = null; away = a.id;
    await runAutopilot(c.env.sql, engine, { now: at(125) });
    await c.env.sql.run("UPDATE autopilot_runs SET finished_at = ? WHERE day = ?", [at(125).toISOString(), at(125).toISOString().slice(0, 10)]);
    expect(await health(126)).toEqual({ ok: false, measured: false });
  }, 60_000);
});
