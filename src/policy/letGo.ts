// The invoice behind a payment, asked again before any send (joined review of 22 Dec 2026, findings 18 and 19). A
// payment that failed keeps its CFO signature until it expires, so "try again" could pay an invoice that was let go
// since: rejected by a person, or given back to be filed again. The execution guard (src/policy/approvals.ts
// beginExecution) and the executors, right before a create at the bank, refuse it here, beside the hold on a possible
// copy of another supplier's invoice (src/policy/cloneHold.ts). It only refuses; it never pays, and never closes a
// payout that may be at the bank: that one is still looked up by its request id and adopted.

import type { DB } from "../db/open.js";
import { CLONE_HELD, cloneHoldRefusal } from "./cloneHold.js";
import { negotiatedOriginal, negotiatedOriginals, sameBill, type LedgerParty } from "../lib/invoiceKey.js";
import { FILE_GIVEN_BACK } from "../lib/ownBankWords.js";
import { directDebitRefusal } from "./debitHold.js";
import { conflictForBill } from "../agents/euroBill.js";
import { familyConflict, invoicesOf, thrownFileLike } from "../ap/billFamily.js";
import { apInvoice } from "../ap/store.js";
import { CONFLICT_EVENTS } from "../payouts/rowConflict.js";
import { outsideRefusal } from "./paidOutside.js";

/** The audit row of a failed payment let through to look up and adopt only, though its invoice is held or let go. */
export const CLONE_LOOKUP_ONLY = "clone.lookup_only";

const has = (db: DB, table: string): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);

/**
 * Why this bill is not paid again, or null (24 Dec 2026): an owner recorded that the bank had nothing of an earlier file
 * of it, and gave the bill back (src/payouts/ownBank.ts givesBack), and the bank's statement shows that file after all.
 * A line an owner answered "did not pay" before the bill was given back does not count, unless one said "it paid" about it:
 * "paid" once said stands. A line that came after takes no answer (src/payouts/ownBank.ts openFlags), and closes the bill
 * before this is asked (conflictElsewhere).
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
  const originalOf = negotiatedOriginals(db);
  const r = shown.find((x) => sameBill({ no: x.no, party: party(x.no), original: originalOf(x.no) }, mine));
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
  // A bill a person closed as paid another way is paid nothing until a person opens it again (./paidOutside.ts), whatever filed it.
  const outside = outsideRefusal(db, proposalId);
  if (outside) return outside;
  const elsewhere = conflictElsewhere(db, proposalId);
  if (elsewhere) return `the bank held a payment of this bill under ${elsewhere} that is not on record, so nothing more is paid for it; a person checks it at the bank`;
  const earlier = earlierFileRefusal(db, proposalId);
  if (earlier) return earlier;
  if (!has(db, "ap_invoices")) return null;
  // Fail closed: invoices that are there but cannot be read refuse, as an unreadable hold does.
  try {
    for (const i of invoicesOf(db, proposalId)) {
      if (i.status === "rejected") return `invoice ${i.id} was rejected; nothing is sent for it, whoever signed`;
      if (i.proposal_id !== proposalId) return `invoice ${i.id} no longer waits for this payment (${i.proposal_id ? `it is filed as ${i.proposal_id}` : "it was given back to be filed again"}); nothing is sent on the old signature`;
      // A file of the same amount to the same account was thrown away, and the bank said after this was planned that it had paid
      // it: whoever signed may have signed what they had on screen, without that word. A new payment says so, and is signed
      // with that known.
      const bill = apInvoice(db, i.id), like = bill ? thrownFileLike(db, { ...bill, iban: bill.unopened ? undefined : bill.reading.iban }) : null;
      if (like?.named != null && !db.prepare("SELECT 1 FROM audit_log WHERE event = 'proposal.created' AND subject = ? AND seq > ?").get(proposalId, like.named)) {
        const out = db.prepare("SELECT 1 FROM bank_files WHERE proposal_id = ?").get(proposalId);
        return `your bank's statement shows since this was prepared that a file of this same amount to this same account (${like.proposal_id}), thrown away as never uploaded, was paid after all: ${out ? "check first whether this payment's own file was uploaded, then " : ""}check that this is another bill, cancel this payment, and sign a new one`;
      }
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

/** Another payout of this payment's bill, whatever that bill was called (src/ap/billFamily.ts), under which the bank held money that is not on record. */
function conflictElsewhere(db: DB, proposalId: string): string | null {
  const p = db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string } | undefined;
  const t = p ? JSON.parse(p.terms_json) as { invoice_no?: unknown; vendor?: string; transfer_request_id?: string; negotiation?: { original_invoice_no?: string } } : null;
  if (!t || typeof t.invoice_no !== "string") return null;
  // Nearly always there is none at all: then nothing else is read.
  if (!db.prepare(`SELECT 1 FROM audit_log WHERE event IN ${CONFLICT_EVENTS} LIMIT 1`).get()) return null;
  const own = t.transfer_request_id, vendor = t.vendor ?? "", original = t.negotiation?.original_invoice_no;
  return conflictForBill(db, t.invoice_no, vendor, own) ?? (original ? conflictForBill(db, original, vendor, own) : undefined)
    ?? (has(db, "ap_invoices") ? familyConflict(db, invoicesOf(db, proposalId).map((i) => i.id), own) : null);
}
