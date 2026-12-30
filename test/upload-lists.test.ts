// An invoice of one's own that was just handed in (#/own) has its own page at once: the end of that screen leads on to it with one
// press, and the page and the lists read the cloud's copy, which a sync feeds (cloud/src/consoleOwn.ts ownListed).
import { afterAll, describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud } from "./support/cloud.js";

const TEXT = "Waterland Loodgieters B.V.\nHavenweg 1\nInvoice number: WL-2026-0418\nInvoice date: 2026-12-03\nDue date: 2026-12-31\nSubtotal: EUR 453.50\nVAT 21%: EUR 95.24\nTotal: EUR 548.74\nIBAN: NL91 ABNA 0417 1643 00";
const c = testCloud({ engine: true });
afterAll(() => { c.close(); });

describe("an invoice of one's own that was just handed in", () => {
  it("is on its own page and in the list once the screen has asked for it, and not before", async () => {
    const t = await c.tenant("upload-lists", { sandbox: true }), key = t.session;
    const up = await c.req("POST", "/v1/engine/documents", { key, body: { filename: "own.pdf", mime: "application/pdf", base64: Buffer.from(await pdfOf(TEXT)).toString("base64") } });
    expect(up.status, JSON.stringify(up.json)).toBe(200);
    const id = (up.json.invoice as { id: string }).id;
    expect((await c.req("GET", `/v1/invoices/${id}`, { key })).status).toBe(404);
    expect((await c.req("POST", "/v1/engine/sync", { key })).status).toBe(200);
    expect((await c.req("GET", `/v1/invoices/${id}`, { key })).status).toBe(200);
    expect(((await c.req("GET", "/v1/invoices", { key })).json.items as { id: string }[]).map((x) => x.id)).toContain(id);
  }, 60_000);

  it("the screen asks for that before it says that the file is in", () => {
    const page = consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "" });
    const own = page.slice(page.indexOf("const ownListed="), page.indexOf("const ownRun="));
    expect(own).toContain("engineCall('/v1/engine/sync',{method:'POST'})");
    expect(page).toMatch(/engineCall\('\/v1\/engine\/documents',[^;]*\);await ownListed\(\);return r/);
  });
});
