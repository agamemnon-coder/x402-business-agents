// The note on a first bill with another EU country's VAT (src/ap/vatExpected.ts) is for a company that Purser knows to be Dutch: what its identity check says
// (cloud/src/pilotKyb.ts), as the engine is told when it opens (cloud/src/engine/openable.ts). A company elsewhere, or one nobody checked, gets no note.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { kybOf } from "../cloud/src/pilotKyb.js";
import { openableCompany } from "../cloud/src/engine/openable.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud;
beforeAll(() => { c = testCloud({ engine: true }); });
afterAll(() => c.close());
const codes = async (t: TestTenant): Promise<string[]> => {
  const r = await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "b.pdf", base64: Buffer.from(await pdfOf(EN)).toString("base64") } });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return (r.json.invoice as { findings: { code: string }[] }).findings.map((f) => f.code);
};
const home = async (id: string): Promise<string | null> => (await openableCompany(c.env.sql, id, c.clock.now)).country;

describe("where the company itself is", () => {
  it("a German company with an ordinary German bill, and one without an identity check, get no note", async () => {
    const german = await c.tenant("vat-de", { pilot: true, country: "DE" }), plain = await c.tenant("vat-none", { sandbox: true });
    expect([await home(german.id), await home(plain.id)]).toEqual(["DE", null]);
    expect(await codes(german)).not.toContain("vat_not_expected"); expect(await codes(plain)).not.toContain("vat_not_expected");
  });
  it("an identity check that does not open says nothing, and keeps no engine shut", async () => {
    const t = await c.tenant("vat-shut", { pilot: true });
    await c.env.sql.run("UPDATE pilot_kyb SET country = 'sealed:v1:broken' WHERE tenant_id = ?", [t.id]);
    expect(await home(t.id)).toBeNull();
  });
  it("a Dutch company gets it, and only for itself", async () => {
    const dutch = await c.tenant("vat-nl", { pilot: true });
    expect((await kybOf(c.env.sql, dutch.id))?.country).toBe("NL"); expect(await home(dutch.id)).toBe("NL"); expect(await codes(dutch)).toContain("vat_not_expected");
  });
});
