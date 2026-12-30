// A credit note that names a bill whose payment is filed already (30 Dec 2026). The inbox's checks hold a bill that waits
// there (src/ap/fraudChecks.ts credited_by_note); one that is before the CFO is past them, so it is asked for here:
//
//   - the approval page says it before the signature, in the finding's own words. The signed terms do not change: the CFO
//     decides whether the full amount is still owed;
//   - code never approves a payment of a bill that a credit note names, also not once an owner carried on with it, and an
//     approval code gave before the note came sends nothing new (./approvals.ts, ./signedApproval.ts).
//
// Once the request ends without a payment, the bill is held again (src/ap/pay.ts syncPayments).
import { creditFindings, openCredits } from "../ap/fraudFacts.js";
import type { Finding } from "../ap/checkerCore.js";
import type { DB } from "../db/open.js";
import { paidInvoices } from "./paidInvoices.js";

interface Bill { id: string; invoice_no: string; vendor: string; linked: string | null; findings_json: string }

/** The bills a proposal pays, by its own link or by the number and supplier in its terms; none where no credit note is on file. */
function billsOf(db: DB, proposalId: string): Bill[] {
  // A ledger without an inbox (a runner that only pays) has no credit notes.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_invoices'").get() || !db.prepare("SELECT 1 FROM ap_invoices WHERE doc_kind = 'credit_note' LIMIT 1").get()) return [];
  const paid = paidInvoices(db, proposalId);
  return (db.prepare("SELECT id, invoice_no, vendor, proposal_id AS linked, findings_json FROM ap_invoices WHERE doc_kind = 'invoice' ORDER BY received_at, id").all() as Bill[])
    .filter((b) => (b.linked !== null && paid.ids.has(b.linked)) || paid.names(b.invoice_no, b.vendor));
}

/** What whoever signs reads of the credit notes that name this payment's bill, unless an owner carried on with that very note already. */
export const creditWarnings = (db: DB, proposalId: string): Finding[] =>
  billsOf(db, proposalId).flatMap((b) => openCredits(db, { id: b.id, findings: JSON.parse(b.findings_json) as Finding[] }));

/** Why code does not pay this bill alone, or null. Fails closed: records that cannot be read refuse. */
export function creditedAloneRefusal(db: DB, proposalId: string): string | null {
  try {
    const f = billsOf(db, proposalId).flatMap((b) => creditFindings(db, b.id))[0];
    return f ? `credit note ${f.of} names this bill, so a person signs it: code does not pay it alone` : null;
  } catch (e) { return `whether a credit note names this bill cannot be read (${(e as Error).message.slice(0, 120)}): a person signs it`; }
}
