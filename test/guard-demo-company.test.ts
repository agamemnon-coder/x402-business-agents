// The guard's five-minute pass leaves the demo company alone (cloud/src/guard.ts activeTenants; 27 Dec 2026): it has no
// engine, and looking at it opened an empty one that raised an alarm, which made it active for the next pass, and so on.
import { afterAll, expect, it } from "vitest";
import { activeTenants, guardCron } from "../cloud/src/guard.js";
import { DEMO_TENANT } from "../cloud/src/guest/guest.js";
import { ensureSchema } from "../cloud/src/app.js";
import { testCloud } from "./support/cloud.js";

const c = testCloud(); afterAll(() => c.close());

it("does not open the demo's engine, and still looks at a company", async () => {
  await ensureSchema(c.env.sql);
  const at = c.clock.now.toISOString(), opened: string[] = [];
  for (const t of [DEMO_TENANT, "t_realcompany"]) await c.env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, 'integrity.alarm', 'purser', '{}')", [t, `se_${t}`, at]);
  expect(await activeTenants(c.env.sql, c.clock.now)).toEqual(["t_realcompany"]);
  await guardCron({ sql: c.env.sql, retryDelayMs: 0, engine: ((t: string) => { opened.push(t); throw new Error("not in this test"); }) as never }, c.clock.now);
  expect(opened).not.toContain(DEMO_TENANT);
});
