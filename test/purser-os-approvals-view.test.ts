// The Approvals app shows what Purser Cloud's pending_approvals says, field by field; missing is missing, never zeros.
import { describe, expect, it } from "vitest";
import { cloudWaiting } from "../appliance/workstation/src/approvalsView.js";

const H = "cloud.example.test";
describe("cloudWaiting", () => {
  it("maps Cloud's invoices (vendor, total, due_date, proposal_id) and its open proposals (terms_sha256)", () => {
    const w = cloudWaiting({ invoices: [{ id: "INV-1", vendor: "Acme GmbH", invoice_no: "A-7", currency: "EUR", total: "1250.00", due_date: "2026-12-20", proposal_id: "P-1", approve_in: `https://${H}/#/invoices` }], proposals: [{ id: "P-2", kind: "card_limit", filed_at: "2026-12-12T09:00:00Z", filed_by: "Payer", terms_sha256: "a".repeat(64), approve_in: `https://${H}/#/overview` }] }, H);
    expect(w[0]).toMatchObject({ proposal_id: "P-1", kind: "invoice", payee: "Acme GmbH", amount: "1250.00", currency: "EUR", due: "2026-12-20", terms_sha256: null, approve_in: `https://${H}/#/invoices` });
    expect(w[1]).toMatchObject({ proposal_id: "P-2", kind: "proposal", payee: null, amount: null, terms_sha256: "a".repeat(64), approve_in: `https://${H}/#/overview` });
  });
  it("refuses a link to another host, a malformed amount, currency or hash; an entry it cannot read is counted, never dropped", () => {
    const w = cloudWaiting({ invoices: [{ id: "I", total: "1e9; drop", currency: "euro", approve_in: "https://evil.example/#/invoices", vendor: "x".repeat(500) }, "nonsense", { no_id: 1 }], proposals: [{ id: "P", terms_sha256: "zz" }] }, H);
    expect(w).toHaveLength(4);
    expect(w[0]).toMatchObject({ proposal_id: "I", amount: null, currency: null, approve_in: null, payee: null, due: null });
    expect(w[1]).toMatchObject({ proposal_id: "unreadable-1", amount: null, terms_sha256: null });
    expect(w[2]!.proposal_id).toBe("unreadable-2");
    expect(w[3]).toMatchObject({ proposal_id: "P", kind: "proposal", terms_sha256: null });
  });
  it("an answer that is not Cloud's shape throws (the app shows the error, not 'nothing waiting')", () => {
    expect(() => cloudWaiting({ invoices: "x" }, H)).toThrow();
    expect(() => cloudWaiting({}, H)).toThrow();
    expect(() => cloudWaiting(null, H)).toThrow();
  });
});
