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
//               One the bank does not have is closed as never sent, under the rules of ./neverSent.ts, so its bill is not
//               locked for good; a transfer that shows up under a closed one in the week after is flagged, for a person.
//   under way   (a transfer id, not final: PROCESSING, SENT, ...) counted, whatever its proposal says, so the hourly alarm
//               stays on; the engine then follows its payments (src/payouts/follow.ts), which reads how each one ended.
//   found       a transfer under a closed payout, or another one than the row's (./rowConflict.ts): read until it ended at the bank, and its
//               status written down, so that nobody is told for ever that the bill may have been paid. Nothing else comes of it.
//   PAID        compared with Airwallex's status, amount, currency and payee (src/finance/reconcileTransfers.ts compareTransfers); one that
//               Airwallex has as FAILED or CANCELLED gets the transfer.recheck_requested row (askRecheck), once, so the
//               follow-up records the return. A difference is recorded once while it stays the same.
//
// Reads only: the rail here is the two GETs of AdoptRail, so nothing can be sent. (The engine first has the drafts of batches
// that are never submitted deleted, by a rail of their own: src/executors/batchDrafts.ts.) A company with no such payout is not
// read at all, and nothing is written when Airwallex agrees.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { closeAnswered, recordExceptions, SAME_STANDING_MS } from "../finance/exceptions.js";
import { askRecheck, compareTransfers, SIGNED_PAYEE, type Difference, type PayoutRow } from "../finance/reconcileTransfers.js";
import { adoptionRefused } from "./adoptable.js";
import { closeIfNeverSent, closedLately } from "./neverSent.js";
import { foundTransfers } from "./rowConflict.js";
import { recordFoundAfterClose } from "./requestId.js";
import { changedAtBank, flagged } from "./atBank.js";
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
  /** How many payouts are under way at the bank (a transfer id, not final): the caller follows its payments for them. */
  following: number;
  /** The paid payouts the follow-up is asked to read again (transfer.recheck_requested written now). */
  asked: string[];
  differences: Difference[];
  /** The payouts closed now as never sent, and the closed ones under which the bank turned out to hold a transfer. */
  closed: string[];
  found_after_close: string[];
  /** The transfers found before whose status at the bank is another one now. */
  found_read?: string[];
  /** Why nothing was read, when Airwallex may not be used now. */
  skipped?: string;
}

/** The payouts the reconciliation reads now: closed as never sent within a week, SUBMITTING with no transfer id (unless refused before), under way with one, and PAID within RECONCILE_PAID_DAYS. */
export function openPayouts(db: DB, now: Date, include: PayoutFilter): PayoutRow[] {
  const since = new Date(now.getTime() - RECONCILE_PAID_DAYS * 24 * 3600_000).toISOString();
  const rows = db.prepare(`SELECT request_id, transfer_id, invoice_no, amount, currency, status, failure_type, updated_at, ${SIGNED_PAYEE} FROM transfers
    WHERE (status = 'SUBMITTING' AND transfer_id IS NULL) OR (transfer_id IS NOT NULL AND status NOT IN ('PAID', 'FAILED', 'CANCELLED')) OR (status = 'PAID' AND transfer_id IS NOT NULL AND updated_at >= ?) ORDER BY rowid`).all(since) as PayoutRow[];
  rows.push(...closedLately(db, now));
  // One edited at Airwallex is read on until it ends there; one whose own row or terms are wrong is a person's.
  // One refused before waits for a person (src/payouts/webhookAdopt.ts): not read again, and no alarm for it.
  return rows.filter((r) => include(r) && !(r.transfer_id === null && adoptionRefused(db, r.request_id))
    && !(r.transfer_id !== null && r.status !== "PAID" && flagged(db, r.transfer_id) && !changedAtBank(db, r.transfer_id)));
}

/** The transfers found at the bank that no payout here is for (./rowConflict.ts foundTransfers), which are read until they ended there. */
export const foundOpen = (db: DB, now: Date, include: PayoutFilter) => foundTransfers(db, new Date(now.getTime() - RECONCILE_PAID_DAYS * 24 * 3600_000).toISOString()).filter((f) => include(f));

/** Each is read, and its status written down when it is another one. Only that: the alarm stands, and the bill stays with a person. */
async function readFound(db: DB, rail: AdoptRail, now: Date, include: PayoutFilter): Promise<string[]> {
  const moved: string[] = [];
  for (const f of foundOpen(db, now, include)) {
    const tr = await rail.getTransfer(f.transfer_id).catch(() => undefined); // no answer says nothing: asked again in an hour
    if (tr && tr.id === f.transfer_id && tr.requestId === f.request_id && tr.status !== f.status) { audit(db, "awx-executor", "transfer.status", tr.id, { status: tr.status, request_id: f.request_id, read: "read again at Airwallex: no payout of this ledger is for it" }, now); moved.push(tr.id); }
  }
  return moved;
}

export async function reconcileOpenPayouts(db: DB, rail: AdoptRail, now: Date, include: PayoutFilter): Promise<OpenReconciliation> {
  const closed: string[] = [], found_after_close: string[] = [];
  const found_read = await readFound(db, rail, now, include);
  // The lines of a refused batch were at Airwallex or nowhere. They are looked up when this runs, and are no open payout for which it has to run
  // (openPayouts): a company's sandbox is not kept from a new start by them.
  for (const r of [...closedLately(db, now).filter(include), ...closedLately(db, now, "READ_BACK_DIFFERS")]) {
    // A look-up that fails says nothing: asked again in an hour.
    const tr = await rail.findTransferByRequestIdStrict(r.request_id).catch(() => undefined);
    if (tr) { recordFoundAfterClose(db, r, tr, now); found_after_close.push(r.request_id); }
  }
  const rows = openPayouts(db, now, include).filter((r) => r.status !== "CANCELLED");
  const adopted: Adoption[] = [];
  const flagged: PayoutRow[] = [];
  let checked = 0;
  for (const r of rows.filter((x) => x.transfer_id === null)) {
    const a = await adoptByRequestId(db, rail, r.request_id, now, "reconciliation");
    if (a) {
      checked++; adopted.push(a);
      if (a.outcome === "not_found" && await closeIfNeverSent(db, rail, r.request_id, now)) closed.push(r.request_id);
    } else if (!adoptionRefused(db, r.request_id)) flagged.push(r);
  }
  // Each difference waits for a person with a day of its own (P25-027), these two with the compared ones below.
  const found: Difference[] = [
    ...adopted.flatMap((a) => (a.outcome === "refused" ? [{ area: "airwallex transfer" as const, ref: a.request_id, ledger: "sent, the answer never came", outside: `not taken over: ${a.reason}` }] : [])),
    ...found_after_close.map((id) => ({ area: "airwallex transfer" as const, ref: id, ledger: "closed as never sent", outside: "the bank holds a transfer for it" })),
  ];
  const paid = rows.filter((x) => x.status === "PAID");
  const following = rows.filter((x) => x.transfer_id !== null && x.status !== "PAID").length;
  if (!paid.length && !flagged.length) { if (found.length) recordExceptions(db, found, now, { standingMs: SAME_STANDING_MS }); return { checked, adopted, following, asked: [], differences: [], closed, found_after_close, ...(found_read.length ? { found_read } : {}) }; }
  const cmp = await compareTransfers({
    transfer: async (id) => { const t = await rail.getTransfer(id); return { status: t.status, amountCents: t.amountCents, currency: t.currency, beneficiaryId: t.beneficiaryId ?? null }; },
    transferByRequestId: async (id) => { const t = await rail.findTransferByRequestIdStrict(id); return t && { id: t.id, status: t.status, amountCents: t.amountCents, currency: t.currency }; },
  }, { withId: paid, open: flagged }, { readFailure: "difference" });
  checked += cmp.checked;
  let asked: string[] = [];
  found.push(...cmp.differences);
  recordExceptions(db, found, now, { standingMs: SAME_STANDING_MS });
  const other = new Set(cmp.differences.map((d) => d.ref));
  closeAnswered(db, "airwallex transfer", [...paid.map((r) => r.transfer_id!), ...flagged.map((r) => r.request_id)].filter((ref) => !other.has(ref)), now);
  db.transaction(() => {
    for (const d of cmp.differences) if (!sameAsLast(db, d)) audit(db, "system", "reconcile.difference", d.ref, { ...d, by: "engine" }, now);
    asked = askRecheck(db, cmp.returned, now);
  }).immediate();
  return { checked, adopted, following, asked, differences: cmp.differences, closed, found_after_close, ...(found_read.length ? { found_read } : {}) };
}


/** The last difference recorded for this payout says the same: it is not recorded again each hour. */
function sameAsLast(db: DB, d: Difference): boolean {
  const last = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'reconcile.difference' AND subject = ? ORDER BY seq DESC LIMIT 1").get(d.ref) as { payload_json: string } | undefined;
  if (!last) return false;
  const p = JSON.parse(last.payload_json) as Partial<Difference>;
  return p.ledger === d.ledger && p.outside === d.outside;
}
