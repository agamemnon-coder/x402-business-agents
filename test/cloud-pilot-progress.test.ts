// A pilot company's onboarding (docs/pilot/onboarding-checklist.md) read from its own records: which steps the records
// show done, which are open, and which no record here can show (an agreement signed, a call held). Breaks if a step
// is shown done without its record, if another company's records count, or if the person names in the records leak.
import { describe, expect, it } from "vitest";
import { sqliteSql } from "../cloud/src/node.js";
import { pilotProgress } from "../cloud/src/pilotProgress.js";
import { ensureSchema } from "../cloud/src/app.js";
import { setCompanyMode } from "../cloud/src/pilot.js";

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
    expect(s0.steps.map((s) => [s.n, s.state])).toEqual([[1, "outside"], [2, "outside"], [3, "open"], [4, "open"], [5, "open"], [6, "open"], [7, "open"], [8, "outside"], [9, "outside"], [10, "open"]]);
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
    expect(state).toMatchObject({ 3: "done", 4: "done", 5: "open", 6: "done", 7: "done", 10: "open" });
    expect(s1.steps.find((s) => s.n === 10)!.missing).toEqual(["callback.recorded"]);
    expect(s1).toMatchObject({ done: 4, shown_here: 6 });
    expect(JSON.stringify(s1)).not.toMatch(/u_owner|u_cfo/);
  });

  it("a second approver is a second person with an approval key, not the same person twice", async () => {
    const sql = sqliteSql(":memory:");
    await ensureSchema(sql);
    await event(sql, "t_pilot", "approval_key.added", { person: "u_owner" });
    await event(sql, "t_pilot", "approval_key.added", { person: "u_owner" });
    expect((await pilotProgress(sql, "t_pilot")).steps.find((s) => s.n === 5)!.state).toBe("open");
    await event(sql, "t_pilot", "approval_key.added", { person: "u_cfo" });
    expect((await pilotProgress(sql, "t_pilot")).steps.find((s) => s.n === 5)!.state).toBe("done");
  });
});
