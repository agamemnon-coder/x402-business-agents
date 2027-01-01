// The Caseworker in Purser Cloud (docs/casework.md): what it worked out is on the invoice, in the list and on Home's copy, for this company
// alone; the one new press, "this is order PO-118", has the rights of the other presses on an order; and an invoice it looked at is never
// paid by the self-pay rule, whatever becomes of it. Through the cloud's own routes and mail handling, on the made-up bank; no network.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SESSION_WRITE_ROUTES } from "../cloud/src/stepUp.js";
import type { InvoiceView } from "../cloud/src/engine/api.js";
import { CASE_MADE } from "../src/ap/caseLedger.js";
import { EN_HOME as EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { selfPayCloud, selfPayWorld } from "./support/selfPayWorld.js";

const BERGTEX = "Bergtex Textil GmbH";
const until = async <T>(read: () => Promise<T | null | undefined | false>): Promise<T> => { for (let n = 0; n < 400; n++) { const v = await read(); if (v) return v; await new Promise((r) => setTimeout(r, 15)); } throw new Error("it did not come"); };
let c: TestCloud | null = null;
afterEach(() => { c?.close(); c = null; });

describe("in the cloud", { timeout: 60_000 }, () => {
  const order = (t: TestTenant, path: string, body: unknown, key = t.session) => c!.req("POST", `/v1/engine/purchase-orders${path}`, { key, body });
  const all = async (t: TestTenant) => (await c!.req("GET", "/v1/engine/invoices", { key: t.session })).json.items as InvoiceView[];
  const upload = async (t: TestTenant, text: string) => ((await c!.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "b.pdf", base64: Buffer.from(await pdfOf(text)).toString("base64") } })).json as unknown as { invoice: InvoiceView }).invoice.id;

  it("linking is refused to a key, a reader, another company and for another company's order; the clerk may", async () => {
    c = testCloud({ engine: true }); const A = await c.tenant("northwind"), B = await c.tenant("southwind");
    const viewer = await addPerson(c, "northwind", A.session, "viewer"), clerk = await addPerson(c, "northwind", A.session, "clerk", "Clara");
    await order(A, "", { po_no: "PO-4471", vendor: BERGTEX, currency: "EUR", amount: "1850.00" }); await order(B, "", { po_no: "PO-7", vendor: BERGTEX, currency: "EUR", amount: "1850.00" });
    const id = await upload(A, EN), body = { invoice_id: id, po_no: "PO-4471" };
    expect(SESSION_WRITE_ROUTES.has("POST /v1/engine/purchase-orders/link")).toBe(true);
    for (const key of [A.key, viewer.session]) expect((await order(A, "/link", body, key)).status).toBe(403);
    expect((await c.req("POST", "/v1/engine/purchase-orders/link", { body })).status).toBe(401);
    expect(await order(B, "/link", body)).toMatchObject({ status: 409, json: { error: `no invoice ${id}` } });
    expect((await order(A, "/link", { invoice_id: id, po_no: "PO-7" })).status).toBe(409);
    for (const bad of [{ po_no: "PO-4471" }, { ...body, person: "u_other" }, { ...body, amount: "1.00" }]) expect((await order(A, "/link", bad)).status, JSON.stringify(bad)).toBe(400);
    const seen = await until(async () => (await all(A)).find((i) => i.id === id)?.case);
    expect(seen).toMatchObject({ step: "link_order", why: "amount", by: "code", act: { do: "link", po_no: "PO-4471" } });
    // The company's own copy, which the lists and Home read, has its sentence and not the mail; the other company has nothing.
    const row = await until(async () => { const r = (await c!.req("GET", `/v1/invoices/${id}`, { key: viewer.session })).json as { case?: Record<string, unknown> }; return r.case; });
    expect(Object.keys(row).sort()).toEqual(["by", "says", "step"]); expect(await all(B)).toEqual([]);
    expect((await order(A, "/link", body, clerk.session)).status).toBe(200);
    expect((await all(A)).find((i) => i.id === id)!.findings.find((f) => f.code === "amount_not_expected")!.message).toMatch(/PO-4471, nothing received yet/);
    // Taken back with the same rights, and by nobody else.
    for (const key of [A.key, viewer.session]) expect((await order(A, "/unlink", { invoice_id: id }, key)).status).toBe(403);
    expect((await order(B, "/unlink", { invoice_id: id })).status).toBe(409); expect((await order(A, "/unlink", { invoice_id: id, po_no: "PO-4471" })).status).toBe(400);
    expect((await order(A, "/unlink", { invoice_id: id }, clerk.session)).status).toBe(200); expect(SESSION_WRITE_ROUTES.has("POST /v1/engine/purchase-orders/unlink")).toBe(true);
  });
});

describe("the self-pay rule after the Caseworker", () => {
  const s = selfPayCloud();
  beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], now: s.clock.now }); }); afterAll(() => { vi.useRealTimers(); s.close(); });
  vi.setConfig({ testTimeout: 110_000, hookTimeout: 60_000 });
  it("an invoice it looked at is not paid by itself, though nothing holds it any more; one it never saw still is", async () => {
    const w = await selfPayWorld(s, "zelf", { alone: "5000.00" }), was = w.payouts(), key = w.t.session;
    const order = (path: string, body: unknown) => s.req("POST", `/v1/engine/purchase-orders${path}`, { key, body });
    await order("", { po_no: "PO-118", vendor: BERGTEX, currency: "EUR", amount: "131.20" }); await order("/receipt", { po_no: "PO-118", amount: "131.20" });
    await w.mail({ bills: [{ no: "CW-1", total: "131.20" }] });
    const id = (await w.invoice("CW-1")).id; expect(await w.row("CW-1")).toMatchObject({ outcome: "waits", why: "finding" });
    await until(async () => w.rows(CASE_MADE).find((r) => r.subject === id));
    expect((await w.invoice("CW-1")).case).toMatchObject({ step: "link_order" });
    expect((await order("/link", { invoice_id: id, po_no: "PO-118" })).json.checked_again).toEqual([{ id, status: "ready" }]);
    // Ready, fresh, from a known sender, within every limit: and still nobody but a person starts it.
    expect(await w.invoice("CW-1")).toMatchObject({ status: "ready", findings: [] });
    expect((await w.engine().selfPayState(id)).refused).toBe("finding"); expect(await w.engine().selfPay(id)).toEqual({ outcome: "waits", why: "finding" }); expect(w.payouts()).toBe(was);
    await order("/close", { po_no: "PO-118" }); await w.mail({ bills: [{ no: "CW-2", total: "142.00" }] });
    expect(await w.row("CW-2")).toMatchObject({ outcome: "paid" }); expect(w.payouts()).toBe(was + 1);
  });
});
