// A supplier's agent in a test (test/a2a-*.test.ts): its test data (published test IBANs), its invoices, and the key an
// owner makes for it.
import { stepUpHeaders, type TestCloud, type TestTenant } from "./cloud.js";

export const STOCKLINE = { name: "Stockline Data GmbH", iban: "DE02120300000000202051", bic: "BYLADEM1001", street: "Datenallee 12", city: "10115 Berlin", language: "en" as const };
export const testInvoice = (no: string, o: Record<string, unknown> = {}) => ({
  supplier: STOCKLINE, invoice_no: no, issue_date: "2026-11-02", due_date: "2026-12-02",
  lines: [{ description: "Stock data licence, monthly", quantity: 1, unit_price: "890.00" }], vat_rate: 0, vat_case: "reverse_charge", ...o,
});
export async function supplierKey(c: TestCloud, t: TestTenant, name: string): Promise<string> {
  const r = await c.req("POST", "/v1/a2a/counterparties", { key: t.session, body: { supplier_name: name }, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) });
  if (r.status !== 201) throw new Error(JSON.stringify(r.json));
  return r.json.api_key as string;
}
