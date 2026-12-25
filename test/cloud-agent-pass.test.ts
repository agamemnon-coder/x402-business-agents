// Purser's spend counter for agent passports in Purser Cloud (cloud/src/agentPass.ts, cloud/src/tenant.ts
// reserveAgentSpend): one transaction per reservation, the limits as the tables' own CHECKs, Purser's own clock.
import { describe, expect, it } from "vitest";
import { sqliteSql } from "../cloud/src/node.js";
import { SCHEMA } from "../cloud/src/schema.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { d1Reserver } from "../cloud/src/agentPass.js";

const SHA = "ab".repeat(32), OTHER = "cd".repeat(32);
async function setup() {
  const sql = sqliteSql();
  await sql.exec(SCHEMA);
  // Each company's passports, live: the counter reserves only under a passport that is not revoked.
  for (const t of ["t_company_a", "t_company_b"]) for (const [id, sha] of [["ap_counter0001", SHA], ["ap_counter0002", OTHER]] as const)
    await sql.run("INSERT INTO agent_passports (tenant_id, passport_id, sha256, agent_id, body_json, company_sig_json, cfo_sig_json, issued_at, issued_by) VALUES (?, ?, ?, 'sourcing', '{}', '{}', '{}', '2026-12-01T00:00:00.000Z', 'u_cfo')", [t, id, sha]);
  return { sql, a: new TenantDb(sql, "t_company_a"), b: new TenantDb(sql, "t_company_b") };
}
const ask = (amount: number, nonce: string, sha = SHA, day = 100_000, month = 400_000) => ({ passport_sha256: sha, nonce, amount_cents: amount, at: new Date("2026-01-01T00:00:00.000Z"), per_day_cents: day, per_month_cents: month });
const clock = (iso: string) => () => new Date(iso);

describe("Purser's agent spend counter in D1", () => {
  it("reserves within the day and month, to the limit exactly, and says what is left", async () => {
    const { a } = await setup(), r = d1Reserver(a, clock("2026-12-12T12:00:00.000Z"));
    expect(await r(ask(60_000, "n1"))).toEqual({ result: "reserved", left_today_cents: 40_000, left_month_cents: 340_000 });
    expect(await r(ask(40_000, "n2"))).toEqual({ result: "reserved", left_today_cents: 0, left_month_cents: 300_000 });
  });

  it("one cent over the day, or over the month on another day, reserves nothing: not the nonce, not the other total", async () => {
    const { a, sql } = await setup(), r = d1Reserver(a, clock("2026-12-12T12:00:00.000Z"));
    await r(ask(99_999, "n1"));
    expect(await r(ask(2, "n2"))).toEqual({ result: "over_day" });
    expect(await r(ask(1, "n2"))).toMatchObject({ result: "reserved", left_today_cents: 0 });
    const m = await sql.first<{ cents: number }>("SELECT cents FROM agent_spend_months WHERE tenant_id = ? AND passport_sha256 = ?", ["t_company_a", SHA]);
    expect(m?.cents).toBe(100_000);
    for (const d of ["13", "14", "15"]) expect(await d1Reserver(a, clock(`2026-12-${d}T12:00:00.000Z`))(ask(100_000, `m${d}`))).toMatchObject({ result: "reserved" });
    expect(await d1Reserver(a, clock("2026-12-16T12:00:00.000Z"))(ask(1, "m16"))).toEqual({ result: "over_month" });
    expect(await d1Reserver(a, clock("2027-01-01T00:00:00.000Z"))(ask(1, "jan"))).toMatchObject({ result: "reserved", left_month_cents: 399_999 });
    expect(await sql.first("SELECT nonce FROM agent_spend_nonces WHERE tenant_id = ? AND nonce IN ('n2x', 'm16')", ["t_company_a"])).toBeNull();
  });

  it("a nonce is reserved once: the second is replayed and adds nothing", async () => {
    const { a } = await setup(), r = d1Reserver(a, clock("2026-12-12T12:00:00.000Z"));
    await r(ask(10_000, "same"));
    expect(await r(ask(10_000, "same"))).toEqual({ result: "replayed" });
    expect(await r(ask(1, "next"))).toMatchObject({ left_today_cents: 89_999 });
  });

  it("many requests at once: the total never passes the limit", async () => {
    const { a, sql } = await setup(), r = d1Reserver(a, clock("2026-12-12T12:00:00.000Z"));
    const out = await Promise.all(Array.from({ length: 25 }, (_, i) => r(ask(7_000, `c${i}`))));
    expect(out.filter((x) => x.result === "reserved")).toHaveLength(14);
    expect(out.filter((x) => x.result === "over_day")).toHaveLength(11);
    expect((await sql.first<{ cents: number }>("SELECT cents FROM agent_spend_days WHERE tenant_id = ?", ["t_company_a"]))?.cents).toBe(98_000);
  });

  it("buckets by Purser's clock, never the receiver's time; refuses a clock that is not a time", async () => {
    const { a } = await setup(), r = d1Reserver(a, clock("2026-12-12T12:00:00.000Z"));
    await r(ask(100_000, "x1"));
    expect(await r({ ...ask(1, "x2"), at: new Date("2030-05-05T00:00:00.000Z") })).toEqual({ result: "over_day" });
    await expect(d1Reserver(a, () => new Date(Number.NaN))(ask(1, "x3"))).rejects.toThrow(/clock/);
  });

  it("one company's count is its own; another passport's is its own", async () => {
    const { a, b } = await setup(), at = clock("2026-12-12T12:00:00.000Z");
    await d1Reserver(a, at)(ask(100_000, "z1"));
    expect(await d1Reserver(b, at)(ask(100_000, "z1"))).toMatchObject({ result: "reserved" });
    expect(await d1Reserver(a, at)(ask(100_000, "z2", OTHER))).toMatchObject({ result: "reserved" });
  });

  it("a passport revoked, or never issued, reserves nothing: the check is inside the same transaction", async () => {
    const { a, sql } = await setup(), r = d1Reserver(a, clock("2026-12-12T12:00:00.000Z"));
    await sql.run("UPDATE agent_passports SET revoked_at = '2026-12-12T11:00:00.000Z' WHERE tenant_id = ? AND sha256 = ?", ["t_company_a", SHA]);
    expect(await r(ask(1, "r1"))).toEqual({ result: "revoked" });
    expect(await r(ask(1, "r2", "ef".repeat(32)))).toEqual({ result: "revoked" });
    expect(await sql.first("SELECT 1 FROM agent_spend_days WHERE tenant_id = ?", ["t_company_a"])).toBeNull();
    const spend = (passport_sha256: string, nonce: string, request_sha256?: string) => a.reserveAgentNonce({ passport_sha256, nonce, amount_cents: 1, at: "2026-12-12T12:00:00.000Z", ...(request_sha256 ? { request_sha256 } : {}) });
    const asked = "ab".repeat(32), ask1 = (status: string) => sql.run("INSERT OR REPLACE INTO agent_spend_asks (tenant_id, id, passport_sha256, request_sha256, request_json, payee, amount_cents, currency, reason, status, asked_at) VALUES ('t_company_a', 'ask_1', ?, ?, '{}', 'p', 1, 'EUR', 'r', ?, 'x')", [OTHER, asked, status]);
    // The CFO's approval, looked at in the same statement: none, or one taken back meanwhile, reserves nothing.
    expect(await spend(OTHER, "r4")).toBe("revoked");
    await ask1("waiting");
    expect(await spend(OTHER, "r4", asked)).toBe("revoked");
    await ask1("approved");
    expect(await spend(SHA, "r3", asked)).toBe("revoked");
    expect(await spend(OTHER, "r4", asked)).toBe("reserved");
    expect(await spend(OTHER, "r4", asked)).toBe("replayed");
  });

  it("refuses what it cannot mean, before the database", async () => {
    const { a } = await setup(), r = d1Reserver(a, clock("2026-12-12T12:00:00.000Z"));
    for (const bad of [ask(0, "b1"), ask(1.5, "b2"), ask(1, "b3", "zz"), ask(1, "b4", SHA, 0)]) await expect(r(bad)).rejects.toThrow();
  });
});
