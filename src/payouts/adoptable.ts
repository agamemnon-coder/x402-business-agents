// Which payout row an Airwallex payout.transfer.* webhook may be adopted into by its request_id (open item D of
// docs/security/approval-resilience.md). Kept apart from the adoption itself (./webhookAdopt.ts), which calls Airwallex,
// so the webhook's synchronous check (src/policy/airwallexEvents.ts) imports no executor.

import type { DB } from "../db/open.js";

/** Written by a webhook that names the request_id of a payout row never answered: Airwallex is to be read for it. */
export const ADOPT_REQUESTED = "transfer.adopt_requested";
/** Written when Airwallex's transfer under that request_id is not this payout: nothing is adopted, a person checks it. */
export const ADOPT_REFUSED = "transfer.adopt_refused";

export interface AdoptableRow {
  request_id: string;
  invoice_no: string;
  approval_sha256: string;
  proposal_id: string;
  kind: "invoice_payment" | "supplier_payment";
}

/**
 * The payout row under this request_id in this company's ledger, if a webhook may have it looked up for adoption: still
 * SUBMITTING with no transfer id (the create's answer was lost, or the process died before it was written), and written
 * by exactly one invoice or supplier payment whose signed terms name this request_id and whose hash the row carries.
 * Anything else (no such row, a row closed or already holding a transfer, a replacement, two proposals
 * under one id) is null: the webhook stays checked as before. A line of a batch
 * is such a payment too: whether its batch is one transfer at Airwallex is ../policy/awxBatchLink.ts's to say.
 */
export function adoptableRow(db: DB, requestId: string): AdoptableRow | null {
  const row = db.prepare("SELECT request_id, invoice_no, status, transfer_id, approval_sha256 FROM transfers WHERE request_id = ?").get(requestId) as
    { request_id: string; invoice_no: string; status: string; transfer_id: string | null; approval_sha256: string } | undefined;
  if (!row || row.status !== "SUBMITTING" || row.transfer_id !== null) return null;
  const ps = db.prepare(`SELECT proposal_id, kind FROM proposals WHERE kind IN ('invoice_payment', 'supplier_payment')
    AND json_extract(terms_json, '$.transfer_request_id') = ? AND terms_sha256 = ?`).all(requestId, row.approval_sha256) as { proposal_id: string; kind: AdoptableRow["kind"] }[];
  if (ps.length !== 1) return null;
  return { request_id: row.request_id, invoice_no: row.invoice_no, approval_sha256: row.approval_sha256, proposal_id: ps[0]!.proposal_id, kind: ps[0]!.kind };
}

/** Whether an adoption under this request_id was refused before: it is not asked again, a person decides. */
export const adoptionRefused = (db: DB, requestId: string): boolean =>
  !!db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ?").get(ADOPT_REFUSED, requestId);
