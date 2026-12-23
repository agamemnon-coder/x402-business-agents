// A company's own money SLIs in Purser Cloud (X-PLAN-103, GET /v1/engine/slo; src/ops/moneySli.ts): measured from the
// company's engine ledger, its own only. Breaks if the view is not the company's, if a bad window is taken, or if the
// route writes anything.
import { describe, expect, it } from "vitest";
import { testCloud } from "./support/cloud.js";

describe("GET /v1/engine/slo", () => {
  it("answers the company's money SLIs over its window; a bad window is 400", async () => {
    const c = testCloud({ engine: true });
    try {
      const north = await c.tenant("north");
      const r = await c.req("GET", "/v1/engine/slo", { key: north.key });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json).toMatchObject({ window: { days: 30 }, approval_correctness: { executed: 0, correct: 0, misses: [] }, pay_once: { paid_twice: [] }, met: { approval_correctness: true, pay_once: true } });
      // No reconciliation in the window is not measured, never met (docs/ops/slo.md).
      expect((r.json.met as { reconciliation: boolean }).reconciliation).toBe(false);
      expect((await c.req("GET", "/v1/engine/slo?days=7", { key: north.key })).json).toMatchObject({ window: { days: 7 } });
      for (const q of ["0", "367", "x", "-1"]) expect((await c.req("GET", `/v1/engine/slo?days=${q}`, { key: north.key })).status, q).toBe(400);
      expect((await c.req("GET", "/v1/engine/slo")).status).toBe(401);
    } finally { c.close(); }
  });
});

describe("the SLO view is the company's own (money-path review)", () => {
  it("a payment one company executed counts in its own view, never in another company's", async () => {
    const { vi } = await import("vitest");
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-11-10T09:00:00Z"));
    try {
      const { mkdtempSync, rmSync } = await import("node:fs");
      const { tmpdir } = await import("node:os");
      const { join } = await import("node:path");
      const { ensureSchema } = await import("../cloud/src/app.js");
      const { nodeEngines } = await import("../cloud/src/engine/node.js");
      const { dirBlobs, sqliteSql } = await import("../cloud/src/node.js");
      const { TEST_CLOUD_DEFAULTS } = await import("./support/cloud.js");
      const { FakeAuthenticator } = await import("../src/redteam/authenticator.js");
      const { EN } = await import("./fakes/apInvoices.js");
      const { pdfOf } = await import("./fakes/pdf.js");
      const RP = "cloud.test", ORIGIN = `https://${RP}`;
      const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "slo-"));
      const sql = sqliteSql(":memory:");
      await ensureSchema(sql);
      for (const id of ["t_sloa0001", "t_slob0001"]) await sql.run("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, ?, 'en', '2026-11-01')", [id, id.replace(/_/g, "-"), `${id} BV`]);
      const engines = nodeEngines({ sql, blobs: dirBlobs(join(dir, "blobs")), rpId: RP, origin: ORIGIN, companyDefaults: TEST_CLOUD_DEFAULTS, now: () => new Date("2026-11-10T09:00:00Z") });
      const a = engines("t_sloa0001"), b = engines("t_slob0001");
      const up = await a.upload({ bytes: await pdfOf(EN), filename: "bergtex.pdf" });
      const phone = new FakeAuthenticator();
      const st = await a.passkeyStart();
      expect((await a.passkeyFinish({ code: st.code, credential: phone.register({ challenge: st.challenge, origin: ORIGIN, rpId: RP }), label: "Carla", person: "u_carla" })).ok).toBe(true);
      const p = await a.propose(up.invoice!.id);
      if (!p.ok) throw new Error(p.reason);
      const t = (await a.terms(p.proposal.id))!;
      const credential = phone.sign({ challenge: p.proposal.challenge, origin: ORIGIN, rpId: RP, counter: 1 });
      await a.approve({ proposal_id: p.proposal.id, terms_sha256: p.proposal.terms_sha256, credential, person: "u_carla", hold: true });
      await a.paySigned(p.proposal.id, t.terms as unknown as Record<string, unknown>, credential);
      expect((await a.moneySlo()).approval_correctness).toMatchObject({ executed: 1, correct: 1, misses: [] });
      expect((await b.moneySlo()).approval_correctness).toMatchObject({ executed: 0, correct: 0, misses: [] });
      sql.close();
      rmSync(dir, { recursive: true, force: true });
    } finally { vi.useRealTimers(); }
  }, 60_000);
});
