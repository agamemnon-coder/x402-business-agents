// The soak of the local Purser Cloud (npm run cloud:soak, test/support/cloudSoak.ts) in small: two companies, two of
// everything at once. And its judge: a payment made twice, another company's row and a changed log are each named, so a
// clean run means something.
import { describe, expect, it } from "vitest";
import { foreign, runCloudSoak, soakFaults } from "./support/cloudSoak.js";

describe("a crowd on one cloud", () => {
  it("pays every invoice once, shows no company another's row, and every chain verifies; what is wrong in the records is named", async () => {
    const named: Record<string, string[]> = {};
    const r = await runCloudSoak({ companies: 2, invoices: 2, rounds: 1 }, () => undefined, async ({ sql, firms, bank }) => {
      const [a, b] = firms as [typeof firms[number], typeof firms[number]], look = () => soakFaults(sql, firms, bank);
      named.clean = await look();
      bank.push({ ...bank.find((t) => t.slug === a.slug)! }); named.twice = await look(); bank.pop();
      const inv = (await sql.first<{ id: string; invoice_no: string }>("SELECT id, invoice_no FROM invoices WHERE tenant_id = ? LIMIT 1", [a.id]))!;
      await sql.run("UPDATE invoices SET invoice_no = ? WHERE tenant_id = ? AND id = ?", [`${b.mark}-00001`, a.id, inv.id]); named.crossed = await look();
      await sql.run("UPDATE invoices SET invoice_no = ? WHERE tenant_id = ? AND id = ?", [inv.invoice_no, a.id, inv.id]);
      await sql.run("UPDATE audit_rows SET subject = 'changed' WHERE tenant_id = ? AND seq = 3", [b.id]); named.log = await look();
    });
    expect(r.faults).toEqual([]);
    expect({ invoices: r.invoices, paid: r.paid, bank: r.bank_transfers }).toEqual({ invoices: 4, paid: 4, bank: 4 });
    // The second of two was refused each time: the same payment, and the same signature.
    expect(r.refused_second).toMatchObject({ "the same payment: 409": 4, "the same signature: already": 4 });
    expect(r.other_company_asked).toBe(12);
    expect(named.clean).toEqual([]);
    expect(named.twice!.join("\n")).toMatch(/soak-sk001x: SK001X-0000\d was paid 2 times at the bank/);
    expect(named.crossed).toEqual(["soak-sk001x: a row of SK002X stands in its invoices"]);
    expect(named.log!.join("\n")).toMatch(/^soak-sk002x: the hosted copy's audit chain/);
  }, 120_000);
  it("reads another company's mark in any text, and its own is no fault", () => {
    expect(foreign('{"slug":"soak-sk002x","no":"SK002X-00001"}', "SK002X")).toBeNull();
    expect(foreign('{"no":"SK002X-00001","of":"sk003x-00001"}', "SK002X")).toBe("SK003X");
  });
});
