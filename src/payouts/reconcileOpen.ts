// Purser Cloud's engine reconciles its open payouts (docs/security/approval-resilience.md, items D and E in the Cloud).
// The Cloud receives no Airwallex transfer webhook for a company, so neither ask of the runner's (a webhook naming a
// request_id, a webhook saying a paid payout failed) ever reaches its engine. Instead the company's Durable Object runs
// this from its alarm, hourly, while the company has a payout at Airwallex that is SUBMITTING or was PAID within the last
// RECONCILE_PAID_DAYS (cloud/src/engine/object.ts), inside the engine's action queue (src/engine/host.ts reconcile):
//
//   SUBMITTING  looked up by its request_id and adopted through the runner's adoption (src/payouts/webhookAdopt.ts):
//               only if it is exactly this payout under the signed terms, by the compare-and-set on the row, so exactly
//               once whoever gets there first (the resume, a retry, this); anything else is refused once and flagged
//               (transfer.adopt_refused, airwallex.disagrees) and not asked again. A row that may not be adopted (a
//               replacement or a batch line) is looked up and flagged as the runner's reconciliation flags it.
//   PAID        compared with Airwallex's status and amount (src/finance/reconcileTransfers.ts compareTransfers); one that
//               Airwallex has as FAILED or CANCELLED gets the transfer.recheck_requested row (askRecheck), once, so the
//               follow-up records the return. A difference is recorded once while it stays the same.
//
// Reads only: the rail here is the two GETs of AdoptRail, so nothing can be sent. A company with no such payout is not
// read at all, and nothing is written when Airwallex agrees.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { askRecheck, compareTransfers, type Difference, type PayoutRow } from "../finance/reconcileTransfers.js";
import { adoptionRefused } from "./adoptable.js";
import { adoptByRequestId, type AdoptRail, type Adoption } from "./webhookAdopt.js";

/** A payout PAID within this many days is compared with Airwallex for a late return (FAILED or CANCELLED after PAID). */
export const RECONCILE_PAID_DAYS = 7;

/** Which payout rows the caller's bank holds (Purser Cloud: those at Airwallex, never the simulated bank's). */
export type PayoutFilter = (row: { request_id: string; transfer_id: string | null }) => boolean;

export interface OpenReconciliation {
  /** How many payouts were read. */
  checked: number;
  /** Each SUBMITTING row looked up for adoption, and what came of it. */
  adopted: Adoption[];
  /** The paid payouts the follow-up is asked to read again (transfer.recheck_requested written now). */
  asked: string[];
  differences: Difference[];
  /** Why nothing was read, when Airwallex may not be used now. */
  skipped?: string;
}

/** The payouts the reconciliation reads now: SUBMITTING with no transfer id (unless refused before), and PAID within RECONCILE_PAID_DAYS. */
export function openPayouts(db: DB, now: Date, include: PayoutFilter): PayoutRow[] {
  const since = new Date(now.getTime() - RECONCILE_PAID_DAYS * 24 * 3600_000).toISOString();
  const rows = db.prepare(`SELECT request_id, transfer_id, invoice_no, amount, status, failure_type, updated_at FROM transfers
    WHERE (status = 'SUBMITTING' AND transfer_id IS NULL) OR (status = 'PAID' AND transfer_id IS NOT NULL AND updated_at >= ?) ORDER BY rowid`).all(since) as PayoutRow[];
  // One refused before waits for a person (src/payouts/webhookAdopt.ts): not read again, and no alarm for it.
  return rows.filter((r) => include(r) && !(r.status === "SUBMITTING" && adoptionRefused(db, r.request_id)));
}

export async function reconcileOpenPayouts(db: DB, rail: AdoptRail, now: Date, include: PayoutFilter): Promise<OpenReconciliation> {
  const rows = openPayouts(db, now, include);
  const adopted: Adoption[] = [];
  const flagged: PayoutRow[] = [];
  let checked = 0;
  for (const r of rows.filter((x) => x.status === "SUBMITTING")) {
    const a = await adoptByRequestId(db, rail, r.request_id, now, "reconciliation");
    if (a) { checked++; adopted.push(a); } else if (!adoptionRefused(db, r.request_id)) flagged.push(r);
  }
  const paid = rows.filter((x) => x.status === "PAID");
  if (!paid.length && !flagged.length) return { checked, adopted, asked: [], differences: [] };
  const cmp = await compareTransfers({
    transfer: async (id) => { const t = await rail.getTransfer(id); return { status: t.status, amountCents: t.amountCents, currency: t.currency }; },
    transferByRequestId: async (id) => { const t = await rail.findTransferByRequestIdStrict(id); return t && { id: t.id, status: t.status, amountCents: t.amountCents, currency: t.currency }; },
  }, { withId: paid, open: flagged }, { readFailure: "difference" });
  checked += cmp.checked;
  let asked: string[] = [];
  db.transaction(() => {
    for (const d of cmp.differences) if (!sameAsLast(db, d)) audit(db, "system", "reconcile.difference", d.ref, { ...d, by: "engine" }, now);
    asked = askRecheck(db, cmp.returned, now);
  }).immediate();
  return { checked, adopted, asked, differences: cmp.differences };
}


/** The last difference recorded for this payout says the same: it is not recorded again each hour. */
function sameAsLast(db: DB, d: Difference): boolean {
  const last = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'reconcile.difference' AND subject = ? ORDER BY seq DESC LIMIT 1").get(d.ref) as { payload_json: string } | undefined;
  if (!last) return false;
  const p = JSON.parse(last.payload_json) as Partial<Difference>;
  return p.ledger === d.ledger && p.outside === d.outside;
}
