// Claude's money and turns are one pool for the whole deployment (24 Dec 2026): a visitor of the public chat or the demo
// could use up all of it, and a company's own reading and its own questions then went without. A part is kept for the
// companies: anonymous work stops before it. The totals the owner set are the same as before.
// Breaks if visitors can take the companies' part, if a company cannot use it, or if anyone passes a total.
import { describe, expect, it } from "vitest";
import { ensureSchema } from "../cloud/src/app.js";
import { ASK_ACTION_MICROS, askDayOpen, reserveAnswer } from "../cloud/src/ask/limits.js";
import { d1Spend } from "../cloud/src/engine/spend.js";
import { sqliteSql } from "../cloud/src/node.js";

const T0 = new Date("2026-12-24T10:00:00Z");
const DAY = "2026-12-24";
const fresh = async () => { const sql = sqliteSql(); await ensureSchema(sql); return sql; };
const ON = { claude: "on", cap_action_micros: 100_000, cap_company_micros: 50_000_000, cap_addr_micros: 50_000_000, cap_day_micros_public: 50_000_000, cap_day_micros_pilot: 50_000_000, cap_all_micros: 1_000_000, max_inflight: 4 };
const visitor = (n = 0) => ({ tenantId: `t_try_${n}`, pool: "public", address: `h${n}` });
const pilot = { tenantId: "t_pilot", pool: "pilot", address: null };
/** Reserves and settles at the full amount until refused; what was spent and why it stopped. */
const drain = async (reserve: () => Promise<{ ok: true; reservation: { micros: number; settle(n: number): Promise<void> } } | { ok: false; reason: string }>) => {
  let spent = 0;
  for (let i = 0; i < 100; i++) {
    const r = await reserve();
    if (!r.ok) return { spent, reason: r.reason };
    spent += r.reservation.micros;
    await r.reservation.settle(r.reservation.micros);
  }
  throw new Error("never refused");
};
const ASK = Object.fromEntries(Object.entries({ claude: "on", ask: "on", cap_day_micros_ask: ASK_ACTION_MICROS * 8, cap_ask_addr_micros: 200_000, cap_all_micros: 90_000_000, max_inflight: 4, ask_per_day: 3 }).map(([k, v]) => [k, String(v)]));

describe("a part of Claude's money and turns that visitors cannot take", () => {
  it("visitors used up their part of all time: a pilot's reading still gets its place, and the total still refuses", async () => {
    const sql = await fresh();
    const demo = await drain(() => d1Spend(sql, ON, visitor(), () => T0).reserve());
    expect(demo).toEqual({ spent: 750_000, reason: "all_time_cap" });
    const own = await drain(() => d1Spend(sql, ON, pilot, () => T0).reserve());
    expect(own).toEqual({ spent: 250_000, reason: "all_time_cap" });
    expect(await sql.first("SELECT micros FROM try_spend WHERE scope = 'all'")).toEqual({ micros: 1_000_000 });
  });

  it("what companies spent does not come off the visitors' part, nor may both together pass the total", async () => {
    const sql = await fresh();
    const p = await d1Spend(sql, { ...ON, cap_action_micros: 200_000 }, pilot, () => T0).reserve();
    if (!p.ok) throw new Error(p.reason);
    await p.reservation.settle(200_000);
    expect((await drain(() => d1Spend(sql, ON, visitor(), () => T0).reserve())).spent).toBe(750_000);
    expect((await drain(() => d1Spend(sql, ON, pilot, () => T0).reserve())).spent).toBe(50_000);
  });

  it("what was spent before these counters existed is nobody's: visitors may use three quarters of what is left, a company the rest", async () => {
    for (const [before, visitors, companies] of [[800_000, 150_000, 50_000], [0, 750_000, 250_000]] as const) {
      const sql = await fresh();
      await sql.run("INSERT INTO try_spend (scope, micros) VALUES ('all', ?)", [before]);
      expect(await drain(() => d1Spend(sql, ON, visitor(), () => T0).reserve())).toEqual({ spent: visitors, reason: "all_time_cap" });
      expect(await drain(() => d1Spend(sql, ON, pilot, () => T0).reserve())).toEqual({ spent: companies, reason: "all_time_cap" });
      expect(await sql.first("SELECT micros FROM try_spend WHERE scope = 'all'")).toEqual({ micros: 1_000_000 });
    }
  });

  it("the chat's visitors and the demo's share one part, and nothing left before is nothing left now", async () => {
    const sql = await fresh(), s = { ...ASK, cap_all_micros: String(ASK_ACTION_MICROS * 10) };
    await sql.run("INSERT INTO try_spend (scope, micros) VALUES ('all', ?)", [ASK_ACTION_MICROS * 2]);
    let n = 0;
    expect(await drain(() => reserveAnswer(sql, s, `203.0.113.${n++}`, T0))).toEqual({ spent: ASK_ACTION_MICROS * 6, reason: "budget" });
    expect(await d1Spend(sql, { ...ON, cap_all_micros: ASK_ACTION_MICROS * 10 }, visitor(), () => T0).reserve()).toEqual({ ok: false, reason: "all_time_cap" });
    const full = await fresh();
    await full.run("INSERT INTO try_spend (scope, micros) VALUES ('all', 1000000)", []);
    for (const who of [visitor(), pilot]) expect(await d1Spend(full, ON, who, () => T0).reserve()).toEqual({ ok: false, reason: "all_time_cap" });
  });

  it("visitors hold every turn they may: a pilot's reading still gets one, and the total number of turns stays", async () => {
    const sql = await fresh();
    for (let i = 0; i < 3; i++) expect((await d1Spend(sql, ON, visitor(i), () => T0).reserve()).ok).toBe(true);
    expect(await d1Spend(sql, ON, visitor(9), () => T0).reserve()).toEqual({ ok: false, reason: "busy" });
    expect(await d1Spend(sql, ON, { tenantId: "t_trial", pool: "trial", address: "h8" }, () => T0).reserve()).not.toMatchObject({ ok: true });
    expect((await d1Spend(sql, ON, pilot, () => T0).reserve()).ok).toBe(true);
    expect(await d1Spend(sql, ON, pilot, () => T0).reserve()).toEqual({ ok: false, reason: "busy" });
  });

  it("the public chat used up its day: a company's question is still answered, up to the day's total", async () => {
    const sql = await fresh();
    let n = 0;
    const open = await drain(() => reserveAnswer(sql, { ...ASK, cap_ask_addr_micros: "200000" }, `203.0.113.${n++}`, T0));
    expect(open).toEqual({ spent: ASK_ACTION_MICROS * 6, reason: "budget" });
    const own = await drain(() => reserveAnswer(sql, ASK, `198.51.100.${n++}`, T0, ASK_ACTION_MICROS, "company"));
    expect(own).toEqual({ spent: ASK_ACTION_MICROS * 2, reason: "budget" });
    expect(await sql.first("SELECT micros FROM try_spend WHERE scope = ?", [`ask:day:${DAY}`])).toEqual({ micros: ASK_ACTION_MICROS * 8 });
  });

  it("the public chat's turns and its number of questions a day leave a company's own", async () => {
    const sql = await fresh();
    for (let i = 0; i < 3; i++) expect((await reserveAnswer(sql, ASK, `203.0.113.${i}`, T0)).ok).toBe(true);
    expect(await reserveAnswer(sql, ASK, "203.0.113.9", T0)).toEqual({ ok: false, reason: "busy" });
    expect((await reserveAnswer(sql, ASK, "198.51.100.1", T0, ASK_ACTION_MICROS, "company")).ok).toBe(true);
    for (let i = 0; i < 3; i++) expect(await askDayOpen(sql, ASK, T0)).toBe(true);
    expect(await askDayOpen(sql, ASK, T0)).toBe(false);
    expect(await askDayOpen(sql, ASK, T0, "company")).toBe(true);
  });
});
