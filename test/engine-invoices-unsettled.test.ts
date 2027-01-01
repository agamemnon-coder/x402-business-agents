// GET /v1/engine/invoices, which Welcome draws, says of each open invoice which of its payments may be out, as GET
// /v1/invoices does. Without it the page says "Unknown. Look at the bank" of a payment that was never sent.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

interface Item { id: string; status: string; unsettled?: { proposal_id: string; why: string }[] }
let c: TestCloud, t: TestTenant;
beforeAll(async () => {
  // One day for the cloud and its engine. Not today's: a pilot company is refused once the committed sanctions list is seven days old.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T09:00:00Z") }); c = testCloud({ engine: true }); c.clock.now = new Date(); t = await c.tenant("unsettled-co", { pilot: true });
  await c.req("POST", "/v1/sandbox/generate", { key: t.session, body: { pack: "mixed", n: 8, seed: "unsettled" } });
  await c.req("POST", "/v1/engine/sync", { key: t.session });
}, 60_000);
afterAll(() => { c.close(); vi.useRealTimers(); });
const read = async (path: string) => (await c.req("GET", path, { key: t.session })).json.items as Item[];

describe("the engine's invoices say what may be out", () => {
  it("nothing was sent: an empty answer for each, also for one that waits for a signature", async () => {
    const ready = (await read("/v1/engine/invoices")).find((i) => i.status === "ready")!;
    expect((await c.req("POST", `/v1/engine/invoices/${ready.id}/pay`, { key: t.session, body: {} })).status).toBe(200);
    await c.req("POST", "/v1/engine/sync", { key: t.session });
    const items = await read("/v1/engine/invoices"), one = items.find((i) => i.id === ready.id)!;
    expect(one.status).toBe("waiting_cfo"); expect(one.unsettled).toEqual([]);
    for (const i of items) expect(i.unsettled, i.id).toEqual(i.status === "paid" ? undefined : []);
  });
  it("a payment that began and has no answer is named, here as on the company's list", async () => {
    const one = (await read("/v1/engine/invoices")).find((i) => i.status === "waiting_cfo")! as Item & { proposal: { id: string } };
    const at = await c.env.sql.first<{ n: number }>("SELECT MAX(seq) AS n FROM audit_rows WHERE tenant_id = ?", [t.id]);
    await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'system', 'proposal.executing', ?, '{}', '0', 'x')", [t.id, (at?.n ?? 0) + 1, new Date().toISOString(), one.proposal.id]);
    const want = [{ proposal_id: one.proposal.id, why: "sent" }];
    for (const path of ["/v1/engine/invoices", "/v1/invoices"]) expect((await read(path)).find((i) => i.id === one.id)!.unsettled, path).toEqual(want);
  });
});
