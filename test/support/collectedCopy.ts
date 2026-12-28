// A second copy of a bill whose mail says the supplier collects it itself, and a person's release of that copy: the way a
// payment that may be at the bank already comes to stand on a signature given before the release (src/policy/debitHold.ts
// signedBeforeRelease). The rows are what src/ap/inbox.ts writes for them.
import { audit } from "../../src/audit/log.js";
import type { DB } from "../../src/db/open.js";
import { noteCollects } from "../../src/policy/debitHold.js";

/** The copy arrives with its notice, and a person releases it. `at`: when; by default a second from now, after any signature given until now. */
export function collectedThenReleased(db: DB, bill: { invoice_no: string; vendor: string }, at = new Date(Date.now() + 1000)): void {
  const id = "AP-COPY", ts = at.toISOString();
  db.prepare("INSERT INTO ap_documents (sha256, filename, mime, bytes, path, source, meta_json, text_chars, received_at) VALUES (?, 'copy.pdf', 'application/pdf', 1, '/dev/null', 'upload', '{}', 10, ?)").run(`doc-${id}`, ts);
  db.prepare(`INSERT INTO ap_invoices (id, doc_sha256, doc_kind, classified_by, vendor, invoice_no, issue_date, due_date, currency, subtotal, tax, total, iban_last4, bic, reading_json, read_by, gl_account, gl_rule, cost_centre, status, findings_json, proposal_id, received_at, updated_at, period)
    VALUES (?, ?, 'invoice', 'test', ?, ?, '2026-12-01', '2026-12-10', 'EUR', '100.00', '0.00', '100.00', '3000', 'COBADEFFXXX', '{}', 'test', '6900', 'test', '', 'blocked', '[]', NULL, ?, ?, '2026-12')`).run(id, `doc-${id}`, bill.vendor, bill.invoice_no, ts, ts);
  noteCollects(db, `doc-${id}`, { from: "mail", says: "we collect this amount by direct debit" }, "<copy@example.test>", at);
  audit(db, "human", "ap.words_released", id, { by: "Carla CFO", note: "called the supplier: they do not collect it", findings: ["direct_debit"] }, at);
}
