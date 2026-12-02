// A payout whose answer was lost, adopted when Airwallex's webhook names its request_id (open item D of
// docs/security/approval-resilience.md, case 10). Airwallex made the transfer, but the payout row stayed SUBMITTING
// with no transfer id (the answer to the create was lost, or the process died before writing it). Airwallex's
// payout.transfer.* webhook carries the transfer's request_id; src/policy/airwallexEvents.ts matches it against this
// company's SUBMITTING rows and records that a look-up is due (transfer.adopt_requested). The webhook only asks.
//
// Here each due look-up is made the way the executor makes it after an ambiguous answer (src/executors/invoicePayment.ts
// submitTransfer; src/executors/supplierPayment.ts submit): Airwallex is read by the request_id (strict: an unfiltered
// list is an error, never "nothing"), the payee is read back by the transfer's id, and the transfer is adopted only if it
// is exactly this payout (request_id, amount, currency, and a payee that, when stated, is ours), from the signed terms
// as they still hash to the approval. The transfer id the webhook named must be the one Airwallex holds.
//   Exactly once: the row is written only by a compare-and-set (SUBMITTING, no transfer id), in one transaction with
//   its transfer.adopted row; the executors write transfer.adopted only when their own write changed the row. A
//   replayed webhook, a second drain, or the executor's resume or retry racing this one finds the row taken.
//   Not this payout: nothing is written, transfer.adopt_refused is recorded once, the webhook's record turns into a
//   disagreement (the airwallex_disagrees alarm on /health), and it is not asked again: a person checks it, as the
//   executor's own mismatch stops for one.
// Nothing here sends, approves or finishes a payment: the proposal is finished by the runner's resume or a retry, which
// find the transfer id on the row and send nothing.

import type { PayoutRail, Transfer } from "../airwallex/port.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { auditAdopted, isThisInvoicePayout, withPayee } from "../executors/invoicePayment.js";
import { isThis as isThisSupplierPayout } from "../executors/supplierPayment.js";
import type { InvoicePaymentTerms } from "../agents/euroBill.js";
import { fromCents } from "../lib/money.js";
import { signedTerms } from "../policy/approvals.js";
import type { SupplierPaymentTerms } from "./plan.js";
import { ADOPT_REFUSED, ADOPT_REQUESTED, adoptableRow, adoptionRefused, type AdoptableRow } from "./adoptable.js";

/** The reads an adoption needs: both are GETs, so the runner's read-only key serves. */
export type AdoptRail = Pick<PayoutRail, "findTransferByRequestIdStrict" | "getTransfer">;

export type Adoption =
  | { request_id: string; outcome: "adopted"; transfer_id: string }
  | { request_id: string; outcome: "already"; transfer_id: string }
  | { request_id: string; outcome: "not_found" }
  | { request_id: string; outcome: "lookup_failed"; reason: string }
  | { request_id: string; outcome: "refused"; reason: string };

/**
 * Makes every look-up a webhook asked for whose payout row is still SUBMITTING with no transfer id, oldest first. A row
 * resolved meanwhile (adopted, closed) or refused before is skipped. Not found yet, or a look-up that failed, stays due
 * for the next drain. Never throws for one row: each outcome is returned.
 */
export async function adoptRequested(db: DB, rail: AdoptRail, now = new Date()): Promise<Adoption[]> {
  const due = db.prepare("SELECT subject AS request_id FROM audit_log WHERE event = ? AND subject IS NOT NULL GROUP BY subject ORDER BY MIN(seq)").all(ADOPT_REQUESTED) as { request_id: string }[];
  const out: Adoption[] = [];
  for (const { request_id } of due) {
    if (adoptionRefused(db, request_id)) continue;
    const open = adoptableRow(db, request_id);
    if (!open) continue;
    out.push(await adoptOne(db, rail, open, now));
  }
  return out;
}

/**
 * The same look-up and compare-and-set for one payout row, asked by the reconciliation instead of a webhook (Purser
 * Cloud's engine, src/payouts/reconcileOpen.ts): null when the row may not be adopted (no longer SUBMITTING with no
 * transfer id, a replacement or batch line, refused before). The transfer.adopted row says which asked (via).
 */
export async function adoptByRequestId(db: DB, rail: AdoptRail, requestId: string, now = new Date(), via: AdoptVia = "reconciliation"): Promise<Adoption | null> {
  if (adoptionRefused(db, requestId)) return null;
  const open = adoptableRow(db, requestId);
  return open ? adoptOne(db, rail, open, now, via) : null;
}

/** Who asked for the look-up: Airwallex's webhook (the runner), or the reconciliation (Purser Cloud's engine). */
export type AdoptVia = "webhook" | "reconciliation";

/** The transfer ids the webhooks named under this request_id (their own word, checked against Airwallex's). */
function namedIds(db: DB, requestId: string): string[] {
  return (db.prepare("SELECT DISTINCT json_extract(payload_json, '$.transfer_id') AS id FROM audit_log WHERE event = ? AND subject = ?").all(ADOPT_REQUESTED, requestId) as { id: string | null }[])
    .map((r) => r.id).filter((id): id is string => typeof id === "string" && id.length > 0);
}

async function adoptOne(db: DB, rail: AdoptRail, open: AdoptableRow, now: Date, via: AdoptVia = "webhook"): Promise<Adoption> {
  const request_id = open.request_id;
  const named = namedIds(db, request_id);
  // The terms the CFO signed, only while they still hash to the approval (as the execution guard checks).
  const signed = signedTerms<InvoicePaymentTerms | SupplierPaymentTerms>(db, open.proposal_id);
  if (!signed.ok) return refuse(db, open, named, null, `${signed.reason}; nothing is adopted`, now);
  if (signed.sha256 !== open.approval_sha256) return refuse(db, open, named, null, `the payout row carries another approval hash than ${open.proposal_id}'s; nothing is adopted`, now);
  // The kind the CFO signed (inside the hashed terms), not the column beside it.
  const terms = signed.terms;
  if (terms.kind !== open.kind) return refuse(db, open, named, null, `${open.proposal_id}'s signed terms are a ${String(terms.kind)}, not a ${open.kind}; nothing is adopted`, now);
  let found: Transfer | undefined;
  try {
    found = await rail.findTransferByRequestIdStrict(request_id);
    if (found) found = await withPayee(rail, found);
  } catch (e) {
    return { request_id, outcome: "lookup_failed", reason: (e as Error).message.slice(0, 200) };
  }
  if (!found) return { request_id, outcome: "not_found" };
  const mine = terms.kind === "invoice_payment" ? isThisInvoicePayout(found, terms, signed.sha256) : isThisSupplierPayout(found, terms);
  if (!mine) {
    return refuse(db, open, named, found, `Airwallex holds transfer ${found.id} under ${request_id} (${found.currency} ${fromCents(found.amountCents)}${found.beneficiaryId ? `, payee ${found.beneficiaryId}` : ""}), which is not this payout; nothing is adopted, a person checks it`, now);
  }
  const other = named.find((id) => id !== found.id);
  if (other) return refuse(db, open, named, found, `the webhook named transfer ${other} under ${request_id}, but Airwallex holds ${found.id} under it; nothing is adopted, a person checks it`, now);

  const tr = found;
  return db.transaction((): Adoption => {
    // The compare-and-set: only a row still SUBMITTING with no transfer id takes it.
    const w = db.prepare("UPDATE transfers SET transfer_id = ?, status = ?, updated_at = ? WHERE request_id = ? AND status = 'SUBMITTING' AND transfer_id IS NULL")
      .run(tr.id, tr.status, now.toISOString(), request_id);
    if (w.changes === 1) {
      if (terms.kind === "invoice_payment") auditAdopted(db, terms, tr, signed.sha256, { via });
      else {
        const t = terms;
        audit(db, "awx-executor", "transfer.adopted", tr.id, { request_id, amount: `${t.currency} ${t.amount}`, our_beneficiary_id: t.beneficiary_id, payee_confirmed: tr.beneficiaryId != null, status: tr.status, approval_sha256: signed.sha256, via });
      }
      db.prepare("UPDATE airwallex_events SET agrees = 1, outcome = ? WHERE object = 'transfer' AND object_id = ? AND agrees IS NULL")
        .run(`payout for ${open.invoice_no} is ${tr.status} at Airwallex: adopted by its request_id after Airwallex was read`, tr.id);
      return { request_id, outcome: "adopted", transfer_id: tr.id };
    }
    // Taken meanwhile: by the executor's own adoption (the same transfer), or closed or given another id (never overwritten).
    const row = db.prepare("SELECT transfer_id, status FROM transfers WHERE request_id = ?").get(request_id) as { transfer_id: string | null; status: string } | undefined;
    if (row?.transfer_id === tr.id) return { request_id, outcome: "already", transfer_id: tr.id };
    audit(db, "awx-executor", "transfer.row_conflict", tr.id, { request_id, amount: `${tr.currency} ${fromCents(tr.amountCents)}`, row_status: row?.status ?? null, row_transfer_id: row?.transfer_id ?? null, status: tr.status, approval_sha256: signed.sha256, via }, now);
    return refuse(db, open, named, tr, `Airwallex holds transfer ${tr.id} (${tr.status}) under ${request_id}, but the ledger's payout row is now ${row?.status ?? "missing"}${row?.transfer_id ? ` with ${row.transfer_id}` : ""}; nothing is written, a person checks it`, now);
  }).immediate();
}

/** Nothing adopted: recorded once, and the webhooks about it turn into a disagreement (an alarm on /health for a day). */
function refuse(db: DB, open: AdoptableRow, named: string[], found: Transfer | null, reason: string, now: Date): Adoption {
  db.transaction(() => {
    audit(db, "awx-executor", ADOPT_REFUSED, open.request_id, {
      request_id: open.request_id, invoice_no: open.invoice_no, proposal_id: open.proposal_id, named_transfer_ids: named,
      airwallex_transfer: found ? { id: found.id, status: found.status, amount: `${found.currency} ${fromCents(found.amountCents)}`, beneficiary_id: found.beneficiaryId ?? null } : null, reason,
    }, now);
    const ids = [...new Set([...named, ...(found ? [found.id] : [])])];
    if (ids.length) {
      db.prepare(`UPDATE airwallex_events SET agrees = 0, outcome = ? WHERE object = 'transfer' AND object_id IN (${ids.map(() => "?").join(", ")})`).run(`payout for ${open.invoice_no}, never answered: ${reason}`.slice(0, 500), ...ids);
    }
    audit(db, "system", "airwallex.disagrees", open.request_id, { event: "payout.transfer (by request_id)", object: "transfer", outcome: reason }, now);
  }).immediate();
  return { request_id: open.request_id, outcome: "refused", reason };
}
