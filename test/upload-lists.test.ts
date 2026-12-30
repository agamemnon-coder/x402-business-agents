// An invoice somebody just handed in has its own page at once, whoever handed it in: the page that takes one's own PDF (#/own)
// leads on to it with one press, and the lists read the cloud's copy (cloud/src/engine/routes.ts, POST /v1/engine/documents).
import { afterAll, describe, expect, it } from "vitest";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud } from "./support/cloud.js";

const TEXT = (n: number) => `Waterland Loodgieters B.V.\nHavenweg 1\nInvoice number: WL-2026-04${n}\nInvoice date: 2026-12-03\nDue date: 2026-12-31\nSubtotal: EUR 453.50\nVAT 21%: EUR 95.24\nTotal: EUR 548.74\nIBAN: NL91 ABNA 0417 1643 00`;
const c = testCloud({ engine: true });
afterAll(() => { c.close(); });

describe("an invoice that was just handed in", () => {
  it("is on its own page and in the list right after the upload, without anybody asking for a sync", async () => {
    const t = await c.tenant("upload-lists", { sandbox: true });
    for (const key of [t.session, t.key]) {
      const n = key === t.session ? 18 : 19;
      const up = await c.req("POST", "/v1/engine/documents", { key, body: { filename: "own.pdf", mime: "application/pdf", base64: Buffer.from(await pdfOf(TEXT(n))).toString("base64") } });
      expect(up.status, JSON.stringify(up.json)).toBe(200); expect(up.json.error).toBeUndefined();
      const id = (up.json.invoice as { id: string }).id, page = await c.req("GET", `/v1/invoices/${id}`, { key: t.session });
      expect([page.status, (page.json.invoice as { invoice_no?: string } | undefined)?.invoice_no ?? page.json.invoice_no]).toEqual([200, `WL-2026-04${n}`]);
      expect(((await c.req("GET", "/v1/invoices", { key: t.session })).json.items as { id: string }[]).map((x) => x.id)).toContain(id);
    }
  }, 60_000);
});
