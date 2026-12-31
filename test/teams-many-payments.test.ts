// More payments than Purser looks through (31 Dec 2026): the morning's message gave the sum of a part as the sum of all (cloud/node-host/azure/teamsNotices.ts).
import { expect, it } from "vitest";
import { stepUpHeaders, testCloud } from "./support/cloud.js";
import { FakeTeams, invoice, tie, withTeams, wordsOf } from "./support/fakeTeams.js";

it("of more payments than it looked through, the morning's message gives no sum and says that there are more; of two it gives the sum", async () => {
  for (const many of [2_100, 2]) {
    const c = testCloud(); c.clock.now = new Date("2026-11-10T08:30:00Z");
    const ms = await new FakeTeams().init(), t = await withTeams(c, ms), A = await c.tenant("many");
    try {
      await tie(c, ms, A); await c.req("POST", "/v1/teams/notices", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { on: true } });
      await invoice(c, A.id, "AP-0", { due: "2026-12-01" });
      const row = (await c.env.sql.first<Record<string, unknown>>("SELECT * FROM invoices WHERE tenant_id = ?", [A.id]))!, keys = Object.keys(row);
      for (let i = 1; i < many; i += 300) await c.env.sql.batch(Array.from({ length: Math.min(300, many - i) }, (_, k) => ({ sql: `INSERT INTO invoices (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`, params: keys.map((x) => (x === "id" ? `AP-${i + k}` : x === "invoice_no" ? `N-${i + k}` : row[x])) as never[] })));
      c.clock.now = new Date("2026-11-11T07:00:00Z"); const n = ms.messages.length; await t.round();
      const said = wordsOf(ms.messages.slice(n)[0]!);
      if (many > 2) { expect(said).toContain("In Purser staan ze allemaal"); expect(said).not.toContain("€"); } else { expect(said).toContain("€"); expect(said).not.toContain("In Purser staan ze allemaal"); }
    } finally { t.off(); c.close(); }
  }
}, 60_000);
