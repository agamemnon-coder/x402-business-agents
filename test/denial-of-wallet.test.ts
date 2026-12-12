// Denial of wallet, end to end (P18-022): an attacker who floods Purser Cloud with work that costs money (Claude calls
// from many addresses, all at once, each spending its whole ceiling) or fills a company's file storage, against the
// real reservation code over one database. Breaks if any cap is passed by any amount at any point (the pool's day, an
// address, a company, all time, the actions in flight), if another company's storage or spend is touched, or if the
// next day's budget lets the all-time cap be passed.
import { describe, expect, it } from "vitest";
import { ensureSchema } from "../cloud/src/app.js";
import { sqliteSql } from "../cloud/src/node.js";
import { d1Spend } from "../cloud/src/engine/spend.js";
import { QuotaExceeded, reserveStorage, storageUse } from "../cloud/src/storageQuota.js";
import type { Sql } from "../cloud/src/store.js";

const DAY1 = new Date("2026-12-12T10:00:00Z");
const DAY2 = new Date("2026-12-13T10:00:00Z");
const CAPS = { claude: "on", cap_action_micros: 200_000, cap_company_micros: 50_000_000, cap_addr_micros: 600_000, cap_day_micros_public: 5_000_000, cap_all_micros: 8_000_000, max_inflight: 6 };
const spent = async (sql: Sql) => Object.fromEntries((await sql.all<{ scope: string; micros: number }>("SELECT scope, micros FROM try_spend")).map((r) => [r.scope, r.micros]));
async function fresh(): Promise<Sql> { const sql = sqliteSql(); await ensureSchema(sql); return sql; }

/** One attacker request: reserve, then spend the whole ceiling (the worst case), as fast as the attacker can. */
async function attack(sql: Sql, address: string, now: Date): Promise<string> {
  const r = await d1Spend(sql, CAPS, { tenantId: "t_try_public", pool: "public", address }, () => now).reserve();
  if (!r.ok) return r.reason;
  await r.reservation.settle(r.reservation.micros);
  return "spent";
}

describe("denial of wallet", () => {
  it("a flood of Claude calls from 300 addresses, 50 at once, never passes a cap; the next day the all-time cap still holds", async () => {
    const sql = await fresh();
    const reasons: Record<string, number> = {};
    for (let wave = 0; wave < 20; wave++) {
      const out = await Promise.all(Array.from({ length: 50 }, (_, i) => attack(sql, `addr-${(wave * 50 + i) % 300}`, DAY1)));
      for (const o of out) reasons[o] = (reasons[o] ?? 0) + 1;
      const s = await spent(sql);
      expect(s["day:public:2026-12-12"] ?? 0).toBeLessThanOrEqual(CAPS.cap_day_micros_public);
      expect(s.all ?? 0).toBeLessThanOrEqual(CAPS.cap_all_micros);
      for (const [k, v] of Object.entries(s)) if (k.startsWith("addr:")) expect(v, k).toBeLessThanOrEqual(CAPS.cap_addr_micros);
    }
    expect(reasons.spent! * CAPS.cap_action_micros).toBeLessThanOrEqual(CAPS.cap_day_micros_public);
    expect(reasons.pool_day_cap).toBeGreaterThan(0);
    // The next day the pool's day budget is new, but all time is not: the flood stops at the all-time cap.
    for (let wave = 0; wave < 20; wave++) await Promise.all(Array.from({ length: 50 }, (_, i) => attack(sql, `addr-b${wave * 50 + i}`, DAY2)));
    const s = await spent(sql);
    expect(s.all).toBeLessThanOrEqual(CAPS.cap_all_micros);
    expect(s["day:public:2026-12-13"]! + s["day:public:2026-12-12"]!).toBe(s.all);
    // Nothing is left in flight to be counted later.
    expect(await sql.all("SELECT id FROM try_resv WHERE state = 'open'")).toEqual([]);
  });

  it("one address alone is stopped at its own cap, leaving the pool to everyone else", async () => {
    const sql = await fresh();
    const out = await Promise.all(Array.from({ length: 40 }, () => attack(sql, "one-address", DAY1)));
    expect(out.filter((o) => o === "spent").length * CAPS.cap_action_micros).toBeLessThanOrEqual(CAPS.cap_addr_micros);
    expect(await attack(sql, "someone-else", DAY1)).toBe("spent");
  });

  it("uploads that would fill a company's storage, 200 at once, stop at the quota; another company is untouched", async () => {
    const sql = await fresh();
    const quota = { bytes: 50 * 1024 * 1024, files: 1_000 };
    const results = await Promise.allSettled(Array.from({ length: 200 }, () => reserveStorage(sql, "t_victim", 1024 * 1024, 1, DAY1, quota)));
    const stored = results.filter((r) => r.status === "fulfilled").length;
    expect(stored).toBe(50);
    expect(results.filter((r) => r.status === "rejected").every((r) => (r as PromiseRejectedResult).reason instanceof QuotaExceeded)).toBe(true);
    expect(await storageUse(sql, "t_victim")).toEqual({ bytes: 50 * 1024 * 1024, files: 50 });
    // Another company stores as before.
    await reserveStorage(sql, "t_other", 1024, 1, DAY1, quota);
    expect(await storageUse(sql, "t_other")).toEqual({ bytes: 1024, files: 1 });
  });
});
