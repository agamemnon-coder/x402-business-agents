// A pilot company's onboarding (docs/pilot/onboarding-checklist.md) read from its own records: which steps the records
// show done, which are open, and which no record here can show (an agreement signed, a call held). Breaks if a step
// is shown done without its record, if another company's records count, or if the person names in the records leak.
import { describe, expect, it } from "vitest";
import { sqliteSql } from "../cloud/src/node.js";
import { pilotProgress } from "../cloud/src/pilotProgress.js";
import { ensureSchema } from "../cloud/src/app.js";
import { setCompanyMode, SPEND_TABLE } from "../cloud/src/pilot.js";
import { ADMIN_TOKEN, testCloud } from "./support/cloud.js";
import { recordTestKyb } from "./support/pilotKyb.js";

const NOW = new Date("2026-12-11T20:00:00Z");
let n = 0;
async function event(sql: ReturnType<typeof sqliteSql>, tenant: string, kind: string, detail: Record<string, string> = {}) {
  await sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, ?, ?, ?)", [tenant, `se_${++n}`, `2026-12-11T1${n % 10}:00:00.000Z`, kind, "u_owner", JSON.stringify(detail)]);
}

describe("a pilot company's onboarding progress", () => {
  it("shows each step from its record, and the steps no record here shows as such", async () => {
    const sql = sqliteSql(":memory:");
    await ensureSchema(sql);
    const s0 = await pilotProgress(sql, "t_pilot");
    expect(s0.steps.map((s) => [s.n, s.state])).toEqual([[1, "outside"], [2, "open"], [3, "open"], [4, "open"], [5, "open"], [6, "open"], [7, "open"], [8, "open"], [9, "open"], [10, "open"], [11, "open"]]);
    await recordTestKyb(sql, "t_pilot", NOW);
    await setCompanyMode(sql, "t_pilot", { sandbox: true, pilot: true }, "u_admin", NOW);
    await event(sql, "t_pilot", "approval_key.added", { person: "u_owner" });
    await event(sql, "t_pilot", "approval_key.pq_bound", { person: "u_owner" });
    await event(sql, "t_pilot", "change.confirmed");
    await event(sql, "t_pilot", "supplier_contact.added");
    await event(sql, "t_pilot", "payment.cancelled");
    await event(sql, "t_pilot", "emergency_stop.on");
    await event(sql, "t_other", "approval_key.added", { person: "u_cfo" });
    await event(sql, "t_other", "callback.recorded");
    const s1 = await pilotProgress(sql, "t_pilot");
    const state = Object.fromEntries(s1.steps.map((s) => [s.n, s.state]));
    expect(state).toMatchObject({ 3: "done", 4: "done", 5: "open", 6: "open", 7: "done", 8: "done", 11: "open" });
    expect(s1.steps.find((s) => s.n === 11)!.missing).toEqual(["callback.recorded"]);
    expect(s1).toMatchObject({ done: 4, shown_here: 10 });
    expect(JSON.stringify(s1)).not.toMatch(/u_owner|u_cfo/);
  });

  it("a second approver is a second person with an approval key, not the same person twice", async () => {
    const sql = sqliteSql(":memory:");
    await ensureSchema(sql);
    await event(sql, "t_pilot", "approval_key.added", { person: "u_owner" });
    await event(sql, "t_pilot", "approval_key.added", { person: "u_owner" });
    expect((await pilotProgress(sql, "t_pilot")).steps.find((s) => s.n === 6)!.state).toBe("open");
    await event(sql, "t_pilot", "approval_key.added", { person: "u_cfo" });
    expect((await pilotProgress(sql, "t_pilot")).steps.find((s) => s.n === 6)!.state).toBe("done");
  });

  it("the policy counts when the CFO signs it with the passkey (policy.signed); invoices and payments count from their own rows", async () => {
    const sql = sqliteSql(":memory:");
    await ensureSchema(sql);
    await event(sql, "t_pilot", "policy.signed");
    await sql.run("INSERT INTO intake_counts (tenant_id, month, channel, n, updated_at) VALUES (?, ?, ?, ?, ?)", ["t_pilot", "2026-12", "upload", 3, "2026-12-11T10:00:00.000Z"]);
    await sql.run("INSERT INTO intake_counts (tenant_id, month, channel, n, updated_at) VALUES (?, ?, ?, ?, ?)", ["t_other", "2026-12", "upload", 9, "2026-12-11T10:00:00.000Z"]);
    const p = await pilotProgress(sql, "t_pilot");
    const state = Object.fromEntries(p.steps.map((s) => [s.n, s.state]));
    expect(state).toMatchObject({ 7: "done", 9: "done", 10: "open" });
    expect((await pilotProgress(sql, "t_none")).steps.find((s) => s.n === 9)!.state).toBe("open");
    await sql.exec(SPEND_TABLE);
    await sql.run("INSERT INTO awx_act_spend (key, tenant, day, kind, currency, cents, at) VALUES (?, ?, ?, ?, ?, ?, ?)", ["k1", "t_pilot", "2026-12-11", "transfer", "EUR", 120000, "2026-12-11T11:00:00.000Z"]);
    expect((await pilotProgress(sql, "t_pilot")).steps.find((s) => s.n === 10)!.state).toBe("done");
    // Another company's payment, or a conversion, is no payment of this company's.
    await sql.run("INSERT INTO awx_act_spend (key, tenant, day, kind, currency, cents, at) VALUES (?, ?, ?, ?, ?, ?, ?)", ["k2", "t_other", "2026-12-11", "transfer", "EUR", 5000, "2026-12-11T11:00:00.000Z"]);
    await sql.run("INSERT INTO awx_act_spend (key, tenant, day, kind, currency, cents, at) VALUES (?, ?, ?, ?, ?, ?, ?)", ["k3", "t_conv", "2026-12-11", "conversion", "EUR", 5000, "2026-12-11T11:00:00.000Z"]);
    expect((await pilotProgress(sql, "t_none")).steps.find((s) => s.n === 10)!.state).toBe("open");
    expect((await pilotProgress(sql, "t_conv")).steps.find((s) => s.n === 10)!.state).toBe("open");
  });

  it("the operator's view of one company needs a platform admin; the company's own key or owner is refused", async () => {
    const c = testCloud();
    try {
      const A = await c.tenant("alpha");
      for (const key of [A.key, A.session]) expect([401, 403]).toContain((await c.req("GET", `/v1/admin/tenants/${A.id}/pilot/progress`, { key })).status);
      const ok = await c.req("GET", `/v1/admin/tenants/${A.id}/pilot/progress`, { key: ADMIN_TOKEN });
      expect(ok.status).toBe(200);
      expect((ok.json.steps as unknown[]).length).toBe(11);
      expect((await c.req("GET", "/v1/pilot/progress", { key: A.session })).status).toBe(200);
    } finally { c.close(); }
  });
});
