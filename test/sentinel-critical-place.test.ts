// A critical alarm has a place of its own (cloud/src/alerts.ts dispatchGuardAlert): other guard messages that used up the
// hour's cap of a company's alert targets do not keep it from them. Breaks if every severity shares one cap.
import { afterAll, beforeAll, expect, it } from "vitest";
import { ALERTS_PER_HOUR } from "../cloud/src/alerts.js";
import { withinRate } from "../cloud/src/auth.js";
import { cloudPort, guardCron } from "../cloud/src/guard.js";
import type { GuardFinding } from "../src/guard/types.js";
import { stepUpHeaders, testCloud, type TestCloud } from "./support/cloud.js";

let c: TestCloud;
beforeAll(() => {
  c = testCloud({ engine: true, tryIt: {} }); c.env.retryDelayMs = 0; c.env.outbound = async () => new Response("{}", { status: 200 });
  c.env.alerts = { email: { name: "stand-in", send: async () => ({ ok: true, status: 200, retryable: false, providerRef: "em_1" }) }, testMoney: true };
});
afterAll(() => c.close());

it("a flood of other messages never uses up a critical one's place; a high one waits with the rest", async () => {
  const t = await c.tenant("floodco"), n = c.clock.now;
  expect((await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { channel: "email", target: "alerts@example.com" } })).status).toBe(201);
  for (let i = 0; i < ALERTS_PER_HOUR; i++) await withinRate(c.env.sql, `guard:${t.id}`, n, { windowSec: 3600, max: ALERTS_PER_HOUR });
  await guardCron({ sql: c.env.sql, engine: c.env.engine }, n); // makes the guard's tables
  const port = cloudPort({ sql: c.env.sql, outbound: c.env.outbound, alerts: c.env.alerts, retryDelayMs: 0 }, () => c.clock.now);
  const tell = async (id: string, severity: GuardFinding["severity"]) => {
    const f: GuardFinding = { id, kind: "signed-terms-tamper", tenant: t.id, severity, at: n.toISOString(), subject: {}, count: 1, evidence: [], summary: "s", synthetic: false };
    await port.alertOwners(t.id, { action: "alert_owners", tenant: t.id, target: t.id, finding: id, why: "w", from: "detector" }, [f]);
    return (await c.env.sql.all<{ status: string }>("SELECT status FROM alert_deliveries WHERE tenant_id = ? AND event_key LIKE 'guard.alert|%' ORDER BY rowid DESC LIMIT 1", [t.id]))[0]?.status;
  };
  expect(await tell("x:1", "high")).toBe("capped");
  expect(await tell("x:2", "critical")).toBe("sent");
});
