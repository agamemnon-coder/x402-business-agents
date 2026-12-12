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
