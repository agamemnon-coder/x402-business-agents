// One company never sees another's money at the shared Airwallex sandbox (invariant 4; security review, 16 Dec 2026).
// Every company's Airwallex actions are counted in one table of the cloud (awx_act_spend), because the deployment's
// daily cap is across all companies. That sum is the guard's own business: it decides a payment's fate, and is never
// handed to a company. Before this review GET /v1/engine/airwallex answered caps.global_used_cents (what every company
// together moved at the sandbox today), and a refusal over the global cap said the same figure in its words (kept in the
// company's notes). A pilot company polling it saw each other pilot's payment, its amount and when, as the difference.
// Now a company sees its own use and the caps; never what the others moved.
import { describe, expect, it } from "vitest";
import { cloudGuard, SPEND_TABLE } from "../cloud/src/engine/awxGuard.js";
import { sqliteSql } from "../cloud/src/node.js";
import { checkSwitch } from "../cloud/src/try/switches.js";
import { testCloud } from "./support/cloud.js";

const OTHERS_CENTS = 123_457; // another company's payment today: EUR 1,234.57, a figure no answer to this company may carry

async function guardDb() {
  const sql = sqliteSql(":memory:");
  await sql.exec("CREATE TABLE try_switches (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT)");
  // The companies the guard acts for (since 22 Dec 2026 it reads each one's closed mark before anything is sent).
  await sql.exec("CREATE TABLE tenants (id TEXT PRIMARY KEY, closed_at TEXT)");
  for (const id of ["t_mine", "t_other"]) await sql.run("INSERT INTO tenants (id) VALUES (?)", [id]);
  const set = (k: string, v: string) => sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, '') ON CONFLICT(key) DO UPDATE SET value = excluded.value", [k, checkSwitch(k, v)]);
  await set("awx_act", "on"); await set("awx_act_company_cents_day", "200000"); await set("awx_act_global_cents_day", "200000");
  return sql;
}

describe("the guard never hands a company what the other companies moved", () => {
  it("caps() carries this company's use and the caps, never the sum across companies", async () => {
    const sql = await guardDb();
    const other = cloudGuard({ sql, tenantId: "t_other", gateway: true, cacheMs: 0 });
    const mine = cloudGuard({ sql, tenantId: "t_mine", gateway: true, cacheMs: 0 });
    await other.spend({ key: "r1", kind: "transfer", currency: "EUR", cents: OTHERS_CENTS });
    await mine.spend({ key: "r1", kind: "transfer", currency: "EUR", cents: 1_000 });
    const caps = await mine.caps();
    expect(caps).toMatchObject({ company_cents_day: 200_000, global_cents_day: 200_000, company_used_cents: 1_000 });
    expect(caps).not.toHaveProperty("global_used_cents");
    expect(JSON.stringify(caps)).not.toContain(String(OTHERS_CENTS + 1_000));
    sql.close();
  });

  it("a refusal over the cap across all companies names the cap, never what the others moved", async () => {
    const sql = await guardDb();
    const other = cloudGuard({ sql, tenantId: "t_other", gateway: true, cacheMs: 0 });
    const mine = cloudGuard({ sql, tenantId: "t_mine", gateway: true, cacheMs: 0 });
    await other.spend({ key: "r1", kind: "transfer", currency: "EUR", cents: OTHERS_CENTS });
    const refused = await mine.spend({ key: "r1", kind: "transfer", currency: "EUR", cents: 100_000 }).then(() => null, (e: unknown) => e as Error);
    expect(refused?.message).toMatch(/daily cap for Airwallex actions across all companies is 2000\.00/);
    expect(refused?.message).not.toContain("1234.57");
    expect(refused?.message).not.toMatch(/is used today/);
    // Nothing was spoken for: the refusal wrote no row for this company.
    expect((await mine.caps()).company_used_cents).toBe(0);
    sql.close();
  });
});

describe("GET /v1/engine/airwallex: a pilot company reads its own Airwallex use only", () => {
  it("answers without the sum of every company's payments at the shared sandbox", async () => {
    const c = testCloud({ engine: true });
    try {
      const a = await c.tenant("pilot-a", { pilot: true });
      const b = await c.tenant("pilot-b", { pilot: true });
      const sql = c.env.sql;
      await sql.exec(SPEND_TABLE);
      for (const [k, v] of [["awx_act", "on"], ["awx_act_company_cents_day", "200000"], ["awx_act_global_cents_day", "2000000"]] as const) {
        await sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, '') ON CONFLICT(key) DO UPDATE SET value = excluded.value", [k, checkSwitch(k, v)]);
      }
      // Pilot B paid a supplier at the shared Airwallex sandbox today (as its guard records it; the guard's day is the
      // wall clock's, cloud/src/engine/node.ts).
      const day = new Date().toISOString().slice(0, 10);
      await sql.run("INSERT INTO awx_act_spend (key, tenant, day, kind, currency, cents, at) VALUES (?, ?, ?, 'transfer', 'EUR', ?, ?)", [`${b.id}:req-b-1`, b.id, day, OTHERS_CENTS, c.clock.now.toISOString()]);
      const r = await c.req("GET", "/v1/engine/airwallex", { key: a.key });
      expect(r.status).toBe(200);
      const caps = r.json.caps as Record<string, unknown>;
      expect(caps).toMatchObject({ company_used_cents: 0, company_cents_day: 200_000, global_cents_day: 2_000_000 });
      expect(caps).not.toHaveProperty("global_used_cents");
      expect(JSON.stringify(r.json)).not.toContain(String(OTHERS_CENTS));
      // B itself still reads its own use.
      const own = await c.req("GET", "/v1/engine/airwallex", { key: b.key });
      expect((own.json.caps as Record<string, unknown>).company_used_cents).toBe(OTHERS_CENTS);
    } finally {
      c.close();
    }
  }, 60_000);
});
