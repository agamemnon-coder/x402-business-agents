// What a person said of a payment before anybody signed it, read back from the audit log (docs/withdraw.md): "do not pay
// this", or the request taken back. Written only by ./withdraw.ts. Read here by the checks, the holds, the pages and the
// reports. The person's own words (the reason) are never read here: nobody downstream, and no model, gets them from this.

import type { DB } from "../db/open.js";
import { billsNamed, paidInvoices } from "./paidInvoices.js";

export const WITHDRAWN = "proposal.withdrawn";
/** On the bill. The latest of the three says how it stands. */
export const SAID_NO = "ap.said_no", TAKEN_BACK = "ap.taken_back", REOPENED = "ap.reopened";
const MARKS = [SAID_NO, TAKEN_BACK, REOPENED];
const SLOTS = MARKS.map(() => "?").join(", ");

export type WithdrawAs = "take_back" | "no";
export interface BillMark { event: string; at: string; by: string; proposal_id: string | null }

/** The latest thing a person said of this bill, or null. */
export function billMark(db: DB, invoiceId: string): BillMark | null {
  const r = db.prepare(`SELECT event, ts, payload_json FROM audit_log WHERE subject = ? AND event IN (${SLOTS}) ORDER BY seq DESC LIMIT 1`).get(invoiceId, ...MARKS) as { event: string; ts: string; payload_json: string } | undefined;
  if (!r) return null;
  const p = JSON.parse(r.payload_json) as { by?: unknown; proposal_id?: unknown };
  return { event: r.event, at: r.ts, by: typeof p.by === "string" ? p.by : "", proposal_id: typeof p.proposal_id === "string" ? p.proposal_id : null };
}

/**
 * Whether this bill is closed because a person said not to pay it. It counts as an open bill wherever copies are looked
 * for: a copy of it is a copy, and nothing it held is set free. An ordinary rejection is not this.
 */
export const saidNoStands = (db: DB, inv: { id: string; status: string }): boolean => inv.status === "rejected" && billMark(db, inv.id)?.event === SAID_NO;

/** Closed and no longer in the way of another bill: rejected, unless it is a "do not pay this" that stands. */
export const outOfTheWay = (db: DB, inv: { id: string; status: string }): boolean => inv.status === "rejected" && !saidNoStands(db, inv);

export interface WithdrawnView { as: WithdrawAs; by: string; at: string; proposal_id: string | null; /** Closed by it now, so the CFO or an owner can open it again. */ closed: boolean }
/** What the pages say of it while it is what last happened to this bill's payment: not once it was filed again or opened. */
export function withdrawnView(db: DB, inv: { id: string; status: string }): WithdrawnView | null {
  const m = billMark(db, inv.id);
  if (!m || m.event === REOPENED || inv.status === "waiting_cfo" || inv.status === "paid") return null;
  // A no is told while it stands; a request taken back is told until somebody rejects the bill for good.
  if ((m.event === SAID_NO) !== (inv.status === "rejected")) return null;
  return { as: m.event === SAID_NO ? "no" : "take_back", by: m.by, at: m.at, proposal_id: m.proposal_id, closed: m.event === SAID_NO };
}

/** Why code does not pay such a bill alone. */
export const WITHDRAWN_BEFORE = "a person took this bill's payment back, or said not to pay it, before: the CFO signs it";

/** Whether a person ever took this bill's payment back or said no to it: code never pays it alone after that. */
export const everWithdrawn = (db: DB, invoiceId: string): boolean => !!db.prepare("SELECT 1 FROM audit_log WHERE subject = ? AND event IN (?, ?) LIMIT 1").get(invoiceId, SAID_NO, TAKEN_BACK);

/** The same for the bill a proposal pays: by its link, and by the supplier and number in its terms, since the bill is linked only once code decided. Throws where the records cannot be read. */
export function paysWithdrawnBill(db: DB, proposalId: string): boolean {
  const bills = db.prepare("SELECT id, invoice_no, vendor, proposal_id FROM ap_invoices WHERE id IN (SELECT subject FROM audit_log WHERE event IN (?, ?))").all(SAID_NO, TAKEN_BACK) as { id: string; invoice_no: string | null; vendor: string | null; proposal_id: string | null }[];
  // And the withdrawn payments' own terms: a bill that was never linked to its payment may carry no mark (./withdraw.ts billsOf).
  const terms = (db.prepare("SELECT terms_json FROM proposals WHERE proposal_id IN (SELECT subject FROM audit_log WHERE event = ?)").all(WITHDRAWN) as { terms_json: string }[]).flatMap((x) => billsNamed(x.terms_json));
  if (!bills.length && !terms.length) return false;
  const paid = paidInvoices(db, proposalId);
  return bills.some((b) => (b.proposal_id !== null && paid.ids.has(b.proposal_id)) || paid.names(b.invoice_no, b.vendor)) || terms.some((b) => paid.names(b.no, b.vendor));
}

export interface WithdrawnBy { as: WithdrawAs; by: string; at: string; batch: string | null }

/** Who withdrew this proposal, when and as what; null when nobody did. */
export function withdrawnOf(db: DB, proposalId: string): WithdrawnBy | null {
  const r = db.prepare("SELECT ts, payload_json FROM audit_log WHERE event = ? AND subject = ? ORDER BY seq LIMIT 1").get(WITHDRAWN, proposalId) as { ts: string; payload_json: string } | undefined;
  if (!r) return null;
  const p = JSON.parse(r.payload_json) as { as?: unknown; by?: unknown; batch?: unknown };
  return { as: p.as === "no" ? "no" : "take_back", by: typeof p.by === "string" ? p.by : "", at: r.ts, batch: typeof (p.batch as { id?: unknown } | undefined)?.id === "string" ? (p.batch as { id: string }).id : null };
}

/** The same as a sentence for whoever came too late, or null. */
export function withdrawnWords(db: DB, proposalId: string): string | null {
  const w = withdrawnOf(db, proposalId);
  if (!w) return null;
  const who = w.by || (w.as === "no" ? "A person" : "The person who filed it"), day = `${w.at.slice(0, 10)} at ${w.at.slice(11, 16)} UTC`;
  return `${proposalId} no longer waits: ${who} ${w.as === "no" ? "said no to it" : "took it back"} on ${day}. Nothing was approved and nothing is paid on it`;
}
