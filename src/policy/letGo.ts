// The invoice behind a payment, asked again before any send (joined review of 22 Dec 2026, findings 18 and 19). A
// payment that failed keeps its CFO signature until it expires, so "try again" could pay an invoice that was let go
// since: rejected by a person, or given back to be filed again. The execution guard (src/policy/approvals.ts
// beginExecution) and the executors, right before a create at the bank, refuse it here, beside the hold on a possible
// copy of another supplier's invoice (src/policy/cloneHold.ts). It only refuses; it never pays, and never closes a
// payout that may be at the bank: that one is still looked up by its request id and adopted.

import type { DB } from "../db/open.js";
import { CLONE_HELD, cloneHoldRefusal } from "./cloneHold.js";
import { negotiatedOriginal, sameBill, type LedgerParty } from "../lib/invoiceKey.js";
import { FILE_GIVEN_BACK } from "../lib/ownBankWords.js";
import { directDebitRefusal } from "./debitHold.js";

/** The audit row of a failed payment let through to look up and adopt only, though its invoice is held or let go. */
export const CLONE_LOOKUP_ONLY = "clone.lookup_only";

const has = (db: DB, table: string): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);

/**
 * The inbox invoices this proposal was filed for: linked to it now, or once (the ap.status row that filed it names the
 * proposal, src/ap/store.ts). Never matched by number and supplier: a payment is refused only for its own invoice.
 */
function invoicesOf(db: DB, proposalId: string): { id: string; status: string; proposal_id: string | null }[] {
  return db.prepare(`SELECT id, status, proposal_id FROM ap_invoices WHERE proposal_id = @p
    OR id IN (SELECT subject FROM audit_log WHERE event = 'ap.status' AND json_extract(payload_json, '$.proposal_id') = @p) ORDER BY id`).all({ p: proposalId }) as { id: string; status: string; proposal_id: string | null }[];
}

/**
 * Why this bill is not paid again, or null (24 Dec 2026): an owner recorded that the bank had nothing of an earlier file
 * of it, and gave the bill back (src/payouts/ownBank.ts givesBack), and the bank's statement shows that file after all.
 * A line an owner answered "did not pay" does not count, unless one said "it paid" about it: "paid" once said stands.
 */
function earlierFileRefusal(db: DB, proposalId: string): string | null {
  if (!has(db, "bank_statement_entries")) return null;
  const shown = db.prepare(`SELECT DISTINCT t.invoice_no AS no, b.proposal_id AS old FROM transfers t JOIN bank_files b ON b.request_id = t.request_id JOIN bank_statement_entries e ON e.request_id = t.request_id AND e.credit_debit = 'DBIT'
    WHERE t.status = 'CANCELLED' AND t.failure_type = ?
      AND (NOT EXISTS (SELECT 1 FROM bank_statement_clears c WHERE c.entry_key = e.entry_key AND c.answer = 'not_paid')
        OR EXISTS (SELECT 1 FROM bank_statement_clears c WHERE c.entry_key = e.entry_key AND c.answer = 'paid'))`).all(FILE_GIVEN_BACK) as { no: string; old: string }[];
  if (!shown.length) return null;
  const p = db.prepare("SELECT json_extract(terms_json, '$.invoice_no') AS no, json_extract(terms_json, '$.vendor') AS vendor FROM proposals WHERE proposal_id = ?").get(proposalId) as { no: string | null; vendor: string | null } | undefined;
  if (!p?.no) return null;
  const party = (no: string): LedgerParty => {
    const i = db.prepare("SELECT vendor, iban_sha256 FROM invoices WHERE invoice_no = ?").get(no) as { vendor: string; iban_sha256: string } | undefined;
    return i ? { vendor: i.vendor, accountSha256: i.iban_sha256 } : {};
  };
  const mine = { no: p.no, party: { ...party(p.no), ...(p.vendor ? { vendor: p.vendor } : {}) }, original: negotiatedOriginal(db, p.no) };
  const r = shown.find((x) => sameBill({ no: x.no, party: party(x.no), original: negotiatedOriginal(db, x.no) }, mine));
  return r ? `your bank's statement shows an earlier file of this bill (${r.old}), which an owner had recorded as unknown to the bank: nothing is sent, so it is not paid twice` : null;
}

/**
 * Why nothing may be sent for this proposal because of the invoice it pays, or null: held as a possible copy, rejected,
 * or no longer waiting for this payment. `replacement`: also when another supplier's invoice, not rejected, was found
 * to copy it after it was sent: no hold stands on a payment that was executed, and a replacement is a new send.
 */
export function invoiceRefusal(db: DB, proposalId: string, opts: { replacement?: boolean } = {}): string | null {
  const clone = cloneHoldRefusal(db, proposalId);
  if (clone) return clone;
  // A bill the supplier collects itself is paid nothing until a person releases exactly that (./debitHold.ts), whatever filed it.
  const debit = directDebitRefusal(db, proposalId);
  if (debit) return debit;
  const earlier = earlierFileRefusal(db, proposalId);
  if (earlier) return earlier;
  if (!has(db, "ap_invoices")) return null;
  // Fail closed: invoices that are there but cannot be read refuse, as an unreadable hold does.
  try {
    for (const i of invoicesOf(db, proposalId)) {
      if (i.status === "rejected") return `invoice ${i.id} was rejected; nothing is sent for it, whoever signed`;
      if (i.proposal_id !== proposalId) return `invoice ${i.id} no longer waits for this payment (${i.proposal_id ? `it is filed as ${i.proposal_id}` : "it was given back to be filed again"}); nothing is sent on the old signature`;
      if (!opts.replacement) continue;
      const copy = db.prepare(`SELECT a.id FROM ap_invoices a, json_each(a.findings_json) f WHERE a.id <> @id AND a.status <> 'rejected'
        AND json_extract(f.value, '$.other_supplier') = 1 AND json_extract(f.value, '$.of') = @id ORDER BY a.id LIMIT 1`).get({ id: i.id }) as { id: string } | undefined;
      if (copy) return `${CLONE_HELD}: invoice ${i.id} has the same number and total as another supplier's invoice ${copy.id}; nothing is sent again until a person decides`;
    }
  } catch (e) {
    return `the invoice this payment is for cannot be read (${(e as Error).message.slice(0, 120)}); nothing is sent until a person looks`;
  }
  return null;
}
