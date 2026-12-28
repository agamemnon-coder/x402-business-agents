// "Already paid another way" (24 Dec 2026): a person closes a bill the company paid by card, by direct debit or from its
// own bank. Purser never pays it, the books keep it as a settled cost, and a later copy is still held as a double of it.
//
// One record per bill (ap_paid_elsewhere). While it is open, the invoice reads as paid_elsewhere (src/ap/store.ts): its
// checks do not run again, no status can be set on it, and the execution guard refuses any payment of the same bill
// (src/policy/paidOutside.ts). It is never "paid": that word stays for a payment Purser made and the bank confirmed.
//
// Closing is refused once a payment of the bill is filed, signed, under way or made, and for a bill that looks like a copy
// of another one here (closing the copy would leave the other payable). Only a person closes or opens again; both are
// recorded with who and when. Opening it again pays nothing: the bill goes through every check as it stands.

import { audit, type Actor } from "../audit/log.js";
import { ibanSha } from "../agents/invoice.js";
import { accountMark, storeAccount } from "../db/accountMark.js";
import type { DB } from "../db/open.js";
import { openCloneHolds } from "../policy/cloneHold.js";
import { PAID_HOW, paidElsewhereOf, paymentNaming, type PaidElsewhere, type PaidHow } from "../policy/paidOutside.js";
import { payableAccount, type ApStatus } from "./checkerCore.js";
import { realIbanOf } from "./holdClearance.js";
import { recheck } from "./inbox.js";
import { handledInLedger } from "./ledgerKey.js";
import { apInvoice, setStatus, type ApInvoiceRow } from "./store.js";

type RecheckDeps = Parameters<typeof recheck>[1];

/** The states a bill may be closed from: never one filed for the CFO, paid or rejected. */
export const CLOSABLE: ReadonlySet<ApStatus> = new Set<ApStatus>(["blocked", "needs_review", "needs_vendor", "ready"]);

const realDay = (d: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

/** Whether Purser could still pay this bill: not once it is paid, paid another way or rejected, nor a sandbox company's with a real account. */
function couldBePaid(db: DB, id: string): boolean {
  const o = apInvoice(db, id);
  return !o || !(o.status === "paid" || o.status === "paid_elsewhere" || o.status === "rejected" || realIbanOf(o.findings));
}

/**
 * The bill this one looks like a copy of (closing the copy would leave that one payable), or null. One that only has the
 * same total under another number (a monthly bill) is in the way only while Purser could still pay the other.
 */
function looksLikeCopy(db: DB, inv: ApInvoiceRow): string | null {
  const twin = inv.findings.find((f) => f.level !== "warn" && (f.code === "duplicate" || f.other_supplier === true || (f.code === "possible_duplicate" && (!f.twin_of || couldBePaid(db, f.twin_of)))));
  const held = openCloneHolds(db, inv.id)[0];
  return twin || held ? (twin?.of ?? twin?.twin_of ?? held?.other_invoice_id) || "a bill that is handled already" : null;
}

/** Why this bill cannot be closed as paid another way now, in words for a person, or null. */
export function closeRefusal(db: DB, inv: ApInvoiceRow, now = new Date()): string | null {
  if (inv.doc_kind !== "invoice") return `${inv.id} is not an invoice: only a bill can be paid another way`;
  if (inv.status === "waiting_cfo") return `${inv.id} waits for the CFO: approve or reject its payment first`;
  if (inv.status === "paid") return `${inv.id} was paid by Purser already`;
  if (inv.status === "rejected") return `${inv.id} was rejected already`;
  if (!CLOSABLE.has(inv.status)) return `${inv.id} is ${inv.status.replace(/_/g, " ")} already`;
  const copy = looksLikeCopy(db, inv);
  if (copy) return `${inv.id} looks like a copy of ${copy}: decide on the copy first, then close the bill that was paid`;
  const other = paymentNaming(db, billRecord(db, inv), now);
  if (other) return `${inv.id} has a payment already (${other.proposal_id}, ${other.status.replace(/_/g, " ").toLowerCase()}): it is not closed as paid another way`;
  const handled = inv.invoice_no ? handledInLedger(db, inv.invoice_no, inv.vendor, now, billRecord(db, inv).account_sha256) : null;
  return handled ? `${inv.id}: ${handled}; it is not closed as paid another way` : null;
}

function billRecord(db: DB, inv: ApInvoiceRow): Pick<PaidElsewhere, "invoice_no" | "original_no" | "vendor" | "account_sha256"> {
  const account = payableAccount(inv.reading);
  const agreed = db.prepare("SELECT json_extract(payload_json, '$.original_invoice_no') AS original FROM audit_log WHERE subject = ? AND event = 'ap.negotiated' ORDER BY seq DESC LIMIT 1").get(inv.id) as { original: unknown } | undefined;
  return { invoice_no: inv.invoice_no, original_no: typeof agreed?.original === "string" && agreed.original ? agreed.original : null, vendor: inv.vendor, account_sha256: account ? accountMark(db, ibanSha(account)) : null };
}

/** A person closes a bill as already paid another way. Closed already: that record stands (`already`). */
export function closePaidElsewhere(db: DB, id: string, a: { by: string; actor: Actor; how: PaidHow; paidOn: string | null }, now = new Date()): { invoice: ApInvoiceRow; already: boolean } {
  const by = a.by.trim().slice(0, 100);
  if (a.actor !== "human" || !by) throw new Error("only a person says a bill was paid another way; an agent cannot");
  if (!PAID_HOW.includes(a.how)) throw new Error(`say how it was paid: ${PAID_HOW.join(", ")}`);
  // Not a day to come. The company's own day may be ahead of UTC by two hours (Dutch summer time).
  if (a.paidOn !== null && (!realDay(a.paidOn) || a.paidOn > new Date(now.getTime() + 2 * 3_600_000).toISOString().slice(0, 10))) throw new Error("the day it was paid is a real day, today or earlier; leave it empty when it is not known");
  return db.transaction(() => {
    const inv = apInvoice(db, id);
    if (!inv) throw new Error(`no payables invoice ${id}`);
    if (paidElsewhereOf(db, id)) return { invoice: inv, already: true };
    const no = closeRefusal(db, inv, now);
    if (no) throw new Error(no);
    // The row says blocked first: what does not know the record reads a bill nothing pays.
    if (inv.status !== "blocked") setStatus(db, id, "blocked", "human", { reason: "a person said it was already paid another way" }, now);
    const r = billRecord(db, inv);
    db.prepare("INSERT INTO ap_paid_elsewhere (invoice_id, how, paid_on, invoice_no, original_no, vendor, account_sha256, was, closed_by, closed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, a.how, a.paidOn, r.invoice_no, r.original_no, r.vendor, r.account_sha256 && storeAccount(db, ibanSha(payableAccount(inv.reading)!)), inv.status, by, now.toISOString());
    audit(db, "human", "ap.paid_elsewhere", id, { by, how: a.how, paid_on: a.paidOn, was: inv.status }, now);
    return { invoice: apInvoice(db, id)!, already: false };
  }).immediate();
}

/** A person opens a closed bill again, with why. The record is kept; the bill goes through every check as it stands now. */
export async function reopenPaidElsewhere(db: DB, deps: RecheckDeps, id: string, a: { by: string; actor: Actor; note: string }): Promise<ApInvoiceRow> {
  const by = a.by.trim().slice(0, 100);
  const note = a.note.trim().slice(0, 300);
  if (a.actor !== "human" || !by) throw new Error("only a person opens a closed bill again; an agent cannot");
  if (!note) throw new Error("say why: the reason is kept with the invoice");
  const now = (deps.now ?? (() => new Date()))();
  db.transaction(() => {
    const r = paidElsewhereOf(db, id);
    if (!r) throw new Error(`${id} is not closed as paid another way`);
    db.prepare("UPDATE ap_paid_elsewhere SET reopened_by = ?, reopen_note = ?, reopened_at = ? WHERE invoice_id = ? AND reopened_at IS NULL").run(by, note, now.toISOString(), id);
    audit(db, "human", "ap.paid_elsewhere_reopened", id, { by, note, how: r.how }, now);
  }).immediate();
  await recheck(db, deps, [id]);
  return apInvoice(db, id)!;
}

// --- what a page shows, and the two acts of a person -----------------------------------------------------------------

/** On an invoice: how it was closed, and whether it can be closed now. */
export interface OutsideView {
  closed: { how: PaidHow; paid_on: string | null; at: string } | null;
  /** Whether "Already paid another way" is offered. The act itself asks every refusal again (closeRefusal). */
  can_close: boolean;
}

/** Null when none of it applies: a bill filed for the CFO, paid or rejected, or a copy of another. */
export function outsideView(db: DB, inv: ApInvoiceRow): OutsideView | null {
  if (inv.doc_kind !== "invoice") return null;
  const r = inv.status === "paid_elsewhere" ? paidElsewhereOf(db, inv.id) : null;
  const can_close = CLOSABLE.has(inv.status) && !looksLikeCopy(db, inv);
  if (!r && !can_close) return null;
  return { closed: r ? { how: r.how, paid_on: r.paid_on, at: r.closed_at } : null, can_close };
}

/** One act of a signed-in person (`person`: their id in the cloud): the routes that call it admit nobody else. */
export type OutsideAct = { person: string; invoice_id: string } & (
  | { act: "close"; how: PaidHow; paid_on: string | null }
  | { act: "reopen"; note: string });
export type OutsideResult = { ok: true; invoice: ApInvoiceRow; already: boolean } | { ok: false; code: "not_found" | "refused"; reason: string };

export async function actOutside(db: DB, deps: RecheckDeps, a: OutsideAct): Promise<OutsideResult> {
  const now = (deps.now ?? (() => new Date()))();
  const inv = apInvoice(db, a.invoice_id);
  if (!inv) return { ok: false, code: "not_found", reason: "no such invoice in this company" };
  const who = { by: a.person, actor: "human" as const };
  try {
    if (a.act === "close") return { ok: true, ...closePaidElsewhere(db, inv.id, { ...who, how: a.how, paidOn: a.paid_on }, now) };
    return { ok: true, already: false, invoice: await reopenPaidElsewhere(db, deps, inv.id, { ...who, note: a.note }) };
  } catch (e) {
    return { ok: false, code: "refused", reason: e instanceof Error ? e.message : String(e) };
  }
}
