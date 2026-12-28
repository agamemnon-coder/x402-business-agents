// Which bill of the inbox a payment belongs to (24 Dec 2026). What counts as a bill: src/lib/isBill.ts.

import type { DB } from "../db/open.js";
import { isBill } from "../lib/isBill.js";
import { ledgerInvoiceNo } from "./ledgerKey.js";
import type { ApInvoiceRow } from "./store.js";

/**
 * The inbox invoice behind each number of the payment ledger ("BTX-2026-21 · Bergtex Textil GmbH", ./ledgerKey.ts). A copy
 * carries the same number as the invoice it repeats: the paid one stands, then one filed for payment, then a bill; a
 * rejected or blocked row, or a reminder, only when there is no other. Among equals the first that came in.
 */
export function byLedgerNo(invoices: readonly ApInvoiceRow[]): Map<string, ApInvoiceRow> {
  const stopped = (i: ApInvoiceRow) => i.status === "rejected" || i.status === "blocked";
  const rank = (i: ApInvoiceRow) => (i.status === "paid" ? 3 : stopped(i) || !isBill(i) ? 0 : i.proposal_id ? 2 : 1);
  const out = new Map<string, ApInvoiceRow>();
  for (const i of invoices) {
    const no = ledgerInvoiceNo(i.invoice_no, i.vendor), held = out.get(no);
    if (!held || rank(i) > rank(held)) out.set(no, i);
  }
  return out;
}

/**
 * The inbox invoice a payout belongs to: the one its signed terms were filed for, read from the proposal those terms are
 * and the invoice that proposal was filed for (its row, or the audit log once the row was given back). Two bills may carry
 * one number, so the number (byLedgerNo) decides only where no such filing is on record.
 */
export function billOfPayout(db: DB, invoices: readonly ApInvoiceRow[]): (payout: { invoice_no: string; approval_sha256: string }) => ApInvoiceRow | undefined {
  const byNo = byLedgerNo(invoices), byId = new Map(invoices.map((i) => [i.id, i])), byProposal = new Map(invoices.filter((i) => i.proposal_id).map((i) => [i.proposal_id!, i]));
  const signed = db.prepare("SELECT proposal_id FROM proposals WHERE terms_sha256 = ?");
  let log: Map<string, string> | null = null; // read once, and only when a row was given back
  const filedFor = (proposal: string) => (log ??= new Map((db.prepare("SELECT json_extract(payload_json, '$.proposal_id') AS p, subject FROM audit_log WHERE event = 'ap.status' AND json_extract(payload_json, '$.proposal_id') IS NOT NULL ORDER BY seq").all() as { p: string; subject: string }[]).map((r) => [r.p, r.subject]))).get(proposal) ?? "";
  return (payout) => {
    const p = signed.get(payout.approval_sha256) as { proposal_id: string } | undefined;
    const on = p && (byProposal.get(p.proposal_id) ?? byId.get(filedFor(p.proposal_id)));
    return on ?? byNo.get(payout.invoice_no);
  };
}
