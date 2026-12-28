// The Airwallex transfers part of the reconciliation (finance item 5), apart from the rest of it so that Purser Cloud's
// engine runs the same comparison (src/payouts/reconcileOpen.ts) without the runner's other sources (deposits,
// Airwallex's ledger, cards, Metal), which only the runner has. src/finance/reconcile.ts runs it for every row; the
// Cloud's engine for its open payouts at Airwallex only.
//   compareTransfers  reads only (GETs): each row with a transfer id against Airwallex's status, amount, currency and payee; each row
//                     without one looked up by its request_id (strict: a look-up that cannot be confirmed is a difference,
//                     never "no transfer"). Writes nothing.
//   askRecheck        open item E of docs/security/approval-resilience.md: a payout the ledger has as PAID that Airwallex
//                     has as FAILED or CANCELLED gets the same transfer.recheck_requested row the webhook writes, once
//                     while it waits, so the next follow-up (src/payouts/follow.ts) reads Airwallex and records the return.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { fromCents, toCents } from "../lib/money.js";
import { RECHECK_EVENT, recheckDue } from "../payouts/follow.js";

/** A payout row as the reconciliation compares it (the transfers table). */
export interface PayoutRow { request_id: string; transfer_id: string | null; invoice_no: string; amount: string; currency: string; status: string; failure_type: string | null; updated_at: string; payee?: string | null }

/** A difference between the ledger and the outside system, as the reconciliation records it (reconcile.difference). */
export interface Difference {
  area: "airwallex transfer" | "airwallex ledger" | "card" | "metal";
  ref: string;
  ledger: string;
  outside: string;
}

/** A payout the ledger has as PAID that Airwallex has as FAILED or CANCELLED: a late return, to be read again. */
export interface Returned { transfer_id: string; invoice_no: string; status: string }

export interface TransferSources {
  /** Airwallex's view of a transfer. */
  transfer: (id: string) => Promise<{ status: string; amountCents: number; currency: string; beneficiaryId?: string | null }>;
  /** Airwallex's transfer under a request_id, if it holds one. */
  transferByRequestId?: (requestId: string) => Promise<{ id: string; status: string; amountCents: number; currency: string } | undefined>;
}

/** The beneficiary in the terms this payout was sent for, by their hash (a replacement carries the same). */
export const SIGNED_PAYEE = "(SELECT json_extract(p.terms_json, '$.beneficiary_id') FROM proposals p WHERE p.terms_sha256 = transfers.approval_sha256 LIMIT 1) AS payee";

/** The rows the runner's reconciliation compares: every row with a transfer id; every one without, SUBMITTING or closed within `since`. */
export function transferRows(db: DB, since: string): { withId: PayoutRow[]; open: PayoutRow[] } {
  const withId = db.prepare(`SELECT request_id, transfer_id, invoice_no, amount, currency, status, failure_type, updated_at, ${SIGNED_PAYEE} FROM transfers WHERE transfer_id IS NOT NULL`).all() as PayoutRow[];
  const open = (db.prepare("SELECT request_id, transfer_id, invoice_no, amount, currency, status, failure_type, updated_at FROM transfers WHERE transfer_id IS NULL AND status IN ('SUBMITTING', 'CANCELLED')").all() as PayoutRow[])
    .filter((r) => r.status === "SUBMITTING" || Date.parse(r.updated_at) >= Date.parse(since));
  return { withId, open };
}

/**
 * Reads only: each row with a transfer id against Airwallex's status and amount, each row without one by its request_id.
 * readFailure "throw" (the runner, as before): a transfer that cannot be read stops the run. "difference" (the Cloud's
 * engine): it is a difference for that row, and the other rows are still compared.
 */
export async function compareTransfers(src: TransferSources, rows: { withId: PayoutRow[]; open: PayoutRow[] }, o: { readFailure?: "throw" | "difference" } = {}): Promise<{ checked: number; differences: Difference[]; returned: Returned[] }> {
  const differences: Difference[] = [];
  const returned: Returned[] = [];
  let checked = 0;
  for (const r of rows.withId) {
    checked++;
    let t: Awaited<ReturnType<TransferSources["transfer"]>>;
    try {
      t = await src.transfer(r.transfer_id!);
    } catch (e) {
      if (o.readFailure !== "difference") throw e;
      differences.push({ area: "airwallex transfer", ref: r.transfer_id!, ledger: `${r.currency} ${r.amount}, ${r.status}`, outside: `could not be read: ${(e as Error).message.slice(0, 160)}` });
      continue;
    }
    const elsewhere = !!r.payee && t.beneficiaryId != null && t.beneficiaryId !== r.payee;
    if (t.amountCents !== toCents(r.amount) || t.currency !== r.currency || t.status !== r.status || elsewhere) {
      differences.push({ area: "airwallex transfer", ref: r.transfer_id!, ledger: `${r.currency} ${r.amount}, ${r.status}${elsewhere ? `, payee ${r.payee}` : ""}`, outside: `${t.currency} ${fromCents(t.amountCents)}, ${t.status}${elsewhere ? `, payee ${t.beneficiaryId}` : ""}` });
    }
    if (r.status === "PAID" && (t.status === "FAILED" || t.status === "CANCELLED")) returned.push({ transfer_id: r.transfer_id!, invoice_no: r.invoice_no, status: t.status });
  }
  if (src.transferByRequestId) {
    for (const r of rows.open) {
      checked++;
      let t: Awaited<ReturnType<NonNullable<TransferSources["transferByRequestId"]>>>;
      try {
        t = await src.transferByRequestId(r.request_id);
      } catch (e) {
        // A look-up that cannot be confirmed (an unfiltered list, has_more, an error) is never read as "no transfer".
        differences.push({ area: "airwallex transfer", ref: r.request_id, ledger: `no transfer for invoice ${r.invoice_no} (${r.currency} ${r.amount}, ${r.status})`, outside: `the look-up by request_id could not be confirmed: ${(e as Error).message.slice(0, 160)}` });
        continue;
      }
      if (t) {
        differences.push({
          area: "airwallex transfer", ref: r.request_id,
          ledger: `no transfer for invoice ${r.invoice_no} (${r.currency} ${r.amount}, ${r.status === "SUBMITTING" ? "never answered" : r.failure_type === "closed_unsent" ? "closed by the CFO as never sent" : "closed as refused at create"})`,
          outside: `transfer ${t.id}: ${t.currency} ${fromCents(t.amountCents)}, ${t.status}`,
        });
      }
    }
  }
  return { checked, differences, returned };
}

/**
 * The webhook's ask, written once for each late return (inside the caller's transaction): not while an earlier ask (a
 * reconciliation's, or a webhook's) still waits for its read, and not once the follow-up has read it (the ledger then
 * holds Airwallex's status and differs no more). Returns the transfer ids it asked for.
 */
export function askRecheck(db: DB, returned: Returned[], now: Date): string[] {
  const asked: string[] = [];
  for (const r of returned) {
    const still = db.prepare("SELECT status FROM transfers WHERE transfer_id = ?").get(r.transfer_id) as { status: string } | undefined;
    if (still?.status !== "PAID" || recheckDue(db, r.transfer_id)) continue;
    audit(db, "system", RECHECK_EVENT, r.transfer_id, { invoice_no: r.invoice_no, airwallex_status: r.status, by: "reconciliation", why: "a payout the ledger has as PAID is FAILED or CANCELLED at Airwallex (its webhook did not arrive); Airwallex is asked again" }, now);
    asked.push(r.transfer_id);
  }
  return asked;
}
