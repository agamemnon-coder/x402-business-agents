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
import { PAID_HOW, paidElsewhereOf, paymentsNaming, type PaidElsewhere, type PaidHow } from "../policy/paidOutside.js";
import { payableAccount, statusOf, type ApStatus } from "./checkerCore.js";
import { realIbanOf } from "./holdClearance.js";
import { recheck } from "./inbox.js";
import { livePayoutOfBill } from "../agents/euroBill.js";
import { billRequestIds, IN_UNKNOWN_BATCH, notedBatches } from "../payouts/openBatches.js";
import { type DeletedReads, sayDraftDeleted } from "../payouts/draftDeleted.js";
import { payoutRequestId } from "../payouts/requestId.js";
import { OUT_BEFORE_RESTORE, SENT_BEFORE_RESTORE } from "../payouts/sentBeforeRestore.js";
import { expireDue, signedExpiry } from "../policy/approvals.js";
import { secureTimes } from "../time/secureClock.js";
import { handledInLedger, ledgerInvoiceNo } from "./ledgerKey.js";
import { apInvoice, setStatus, type ApInvoiceRow } from "./store.js";

type RecheckDeps = Parameters<typeof recheck>[1];

/** The states a bill may be closed from: never one that is paid or rejected, and one filed for the CFO only when it stands stopped for good (stoppedForGood). */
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

/** Its payout was sent and never answered: no transfer of it is known, and the hourly look-up goes on asking for it. */
const unanswered = (r: { status: string; transfer_id: string | null } | undefined): boolean => r?.status === "SUBMITTING" && r.transfer_id === null;
const liveOf = (db: DB, inv: ApInvoiceRow) => livePayoutOfBill(db, ledgerInvoiceNo(inv.invoice_no, inv.vendor), { vendor: inv.vendor, accountSha256: billRecord(db, inv).account_sha256 });

/**
 * A bill that Purser will not send, and that may have been paid (1 Jan 2027): its payout never got an answer, a batch at Airwallex that this ledger does
 * not hold has it (src/payouts/openBatches.ts), or it was sent before this ledger was put back. Such a payment may be one that nobody can cancel, so its
 * bill would wait for ever: a person may close it. Null: this one is so, and nothing of it can run any more. Words: it is so, but a payment of it runs, or was signed
 * and is inside its time. Undefined: it is not so, and the usual rules count. It changes nothing of the payout: its row and its request id
 * stay, it is still looked up, and it is still told that Purser may have paid it.
 */
function stoppedForGood(db: DB, inv: ApInvoiceRow, now: Date): string | null | undefined {
  const live = liveOf(db, inv); if (live && !unanswered(live)) return undefined;
  const requests = new Set([...(inv.proposal_id ? [inv.proposal_id] : []), ...paymentsNaming(db, billRecord(db, inv), now).map((p) => p.proposal_id)]);
  // And the batch each was signed in: a line runs with it.
  for (const id of [...requests]) for (const b of db.prepare("SELECT batch_id FROM batch_lines WHERE proposal_id = ?").all(id) as { batch_id: string }[]) requests.add(b.batch_id);
  const all = [...requests].flatMap((id) => (db.prepare("SELECT proposal_id, status, terms_json, expires_at FROM proposals WHERE proposal_id = ?").get(id) as { proposal_id: string; status: string; terms_json: string; expires_at: string } | undefined) ?? []);
  const rids = all.flatMap((p) => { const r = (JSON.parse(p.terms_json) as { transfer_request_id?: unknown }).transfer_request_id; return typeof r === "string" ? [{ id: p.proposal_id, rid: r }] : []; });
  const bill = { invoice_no: ledgerInvoiceNo(inv.invoice_no, inv.vendor), vendor: inv.vendor }, before = db.prepare(`SELECT 1 FROM audit_log WHERE event IN ('${SENT_BEFORE_RESTORE}', '${OUT_BEFORE_RESTORE}') AND subject = ?`), row = db.prepare("SELECT 1 FROM transfers WHERE request_id = ?");
  if (!unanswered(live) && !rids.some((r) => notedBatches(db, billRequestIds(db, bill, r.rid)).length > 0 || before.get(r.id) && !row.get(r.rid))) return undefined;
  // On the earlier of the clocks: no time ends early.
  const at = secureTimes(db, now).waiting.getTime(), signed = db.prepare("SELECT 1 FROM approvals WHERE proposal_id = @id AND decision = 'APPROVED' UNION ALL SELECT 1 FROM audit_log WHERE event = 'proposal.cosigned' AND subject = @id LIMIT 1");
  for (const p of all) {
    if (p.status === "EXECUTING") return `${inv.id}: its payment ${p.proposal_id} is running now: look again when it is done`;
    if (["PENDING_APPROVAL", "APPROVED", "FAILED"].includes(p.status) && signed.get({ id: p.proposal_id }) && Date.parse(signedExpiry(p)) > at) return `${inv.id}: its payment ${p.proposal_id} was signed and its time runs until ${signedExpiry(p).slice(0, 16).replace("T", " ")} UTC: close the bill after that, or cancel the payment first if it can be cancelled`;
  }
  return null;
}

/** Why this bill cannot be closed as paid another way now, in words for a person, or null. */
export function closeRefusal(db: DB, inv: ApInvoiceRow, now = new Date()): string | null {
  if (inv.doc_kind !== "invoice") return `${inv.id} is not an invoice: only a bill can be paid another way`;
  const stopped = inv.status === "waiting_cfo" || CLOSABLE.has(inv.status) ? stoppedForGood(db, inv, now) : undefined;
  if (stopped) return stopped;
  if (inv.status === "waiting_cfo" && stopped === undefined) return `${inv.id} waits for the CFO: approve or reject its payment first`;
  if (inv.status === "paid") return `${inv.id} was paid by Purser already`;
  if (inv.status === "rejected") return `${inv.id} was rejected already`;
  if (!CLOSABLE.has(inv.status) && inv.status !== "waiting_cfo") return `${inv.id} is ${inv.status.replace(/_/g, " ")} already`;
  const copy = looksLikeCopy(db, inv);
  if (copy) return `${inv.id} looks like a copy of ${copy}: decide on the copy first, then close the bill that was paid`;
  if (stopped === null) return null;
  const [other] = paymentsNaming(db, billRecord(db, inv), now);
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
  // Closed while it waited for a request whose time is over: that one says so first, and is no other payment of the bill.
  expireDue(db, now);
  await recheck(db, deps, [id]);
  const inv = apInvoice(db, id)!;
  if (!inv.proposal_id) return inv;
  // Its own payout, without an answer still, reads to the checks as a payment of a copy. It is this bill's: it waits for that answer again and is followed
  // as before. What else holds it stays. With no payout of its own the request is over, and the bill may be filed anew.
  const own = liveOf(db, inv), mine = unanswered(own) && own!.request_id === (db.prepare("SELECT json_extract(terms_json, '$.transfer_request_id') AS r FROM proposals WHERE proposal_id = ?").get(inv.proposal_id) as { r: string | null } | undefined)?.r;
  if (!mine) return inv.status === "ready" ? setStatus(db, id, "ready", "system", { proposal_id: null }, now) : inv;
  const says = handledInLedger(db, inv.invoice_no, inv.vendor, now, billRecord(db, inv).account_sha256), findings = inv.findings.filter((f) => !(f.code === "duplicate" && !f.of && !f.twin_of && says !== null && f.detail.startsWith(says)));
  return setStatus(db, id, statusOf(findings) === "ready" ? "waiting_cfo" : statusOf(findings), "system", { findings, reason: `${inv.proposal_id} may have been paid: it waits until the bank says so` }, now);
}

/** The request ids that this bill's payments carry or may carry: of each that names it, and of the next one. */
function requestIdsOf(db: DB, inv: ApInvoiceRow, now: Date): string[] {
  const bill = { invoice_no: ledgerInvoiceNo(inv.invoice_no, inv.vendor), vendor: inv.vendor };
  const asked = [...(inv.proposal_id ? [inv.proposal_id] : []), ...paymentsNaming(db, billRecord(db, inv), now).map((p) => p.proposal_id)].flatMap((id) => (db.prepare("SELECT json_extract(terms_json, '$.transfer_request_id') AS r FROM proposals WHERE proposal_id = ?").get(id) as { r: string | null } | undefined)?.r ?? []);
  return [...new Set([payoutRequestId(db, bill), ...asked].flatMap((r) => billRequestIds(db, bill, r)))];
}
/** The batches at Airwallex that hold this bill back, which this ledger does not have: an owner may say of one that it was a draft, deleted there (src/payouts/draftDeleted.ts). */
function heldBatches(db: DB, inv: ApInvoiceRow, now: Date): string[] {
  if (!inv.invoice_no || inv.doc_kind !== "invoice" || !db.prepare("SELECT 1 FROM audit_log WHERE event = ? LIMIT 1").get(IN_UNKNOWN_BATCH)) return [];
  return [...new Set(notedBatches(db, requestIdsOf(db, inv, now)).map((n) => n.batchId))];
}

// --- what a page shows, and the acts of a person -----------------------------------------------------------------

/** On an invoice: how it was closed, and whether it can be closed now. */
export interface OutsideView {
  closed: { how: PaidHow; paid_on: string | null; at: string } | null;
  /** Whether "Already paid another way" is offered. The act itself asks every refusal again (closeRefusal). */
  can_close: boolean;
  /** The batches at Airwallex that hold it back and that this ledger does not have: of each an owner may say that it was a draft, deleted there. Absent: none. */
  drafts?: string[];
}

/** Null when none of it applies: a bill filed for the CFO that is not stopped for good or held back by such a batch, paid or rejected, or a copy of another. */
export function outsideView(db: DB, inv: ApInvoiceRow, now = new Date()): OutsideView | null {
  if (inv.doc_kind !== "invoice") return null;
  const r = inv.status === "paid_elsewhere" ? paidElsewhereOf(db, inv.id) : null;
  const can_close = (CLOSABLE.has(inv.status) || inv.status === "waiting_cfo" && stoppedForGood(db, inv, now) === null) && !looksLikeCopy(db, inv);
  const drafts = inv.status === "paid" || inv.status === "rejected" ? [] : heldBatches(db, inv, now);
  if (!r && !can_close && !drafts.length) return null;
  return { closed: r ? { how: r.how, paid_on: r.paid_on, at: r.closed_at } : null, can_close, ...(drafts.length ? { drafts } : {}) };
}

/** One act of a signed-in person (`person`: their id in the cloud): the routes that call it admit nobody else. */
export type OutsideAct = { person: string; invoice_id: string } & (
  | { act: "close"; how: PaidHow; paid_on: string | null }
  | { act: "reopen"; note: string }
  /** An owner only: the route says so (cloud/src/engine/outsideRoutes.ts). */
  | { act: "draft_deleted"; batch_id: string });
export type OutsideResult = { ok: true; invoice: ApInvoiceRow; already: boolean } | { ok: false; code: "not_found" | "refused"; reason: string };

/** `reads`: what is asked of Airwallex for "this draft was deleted"; without it that is refused. */
export async function actOutside(db: DB, deps: RecheckDeps, a: OutsideAct, reads: DeletedReads | null = null): Promise<OutsideResult> {
  const now = (deps.now ?? (() => new Date()))();
  const inv = apInvoice(db, a.invoice_id);
  if (!inv) return { ok: false, code: "not_found", reason: "no such invoice in this company" };
  const who = { by: a.person, actor: "human" as const };
  try {
    if (a.act === "close") return { ok: true, ...closePaidElsewhere(db, inv.id, { ...who, how: a.how, paidOn: a.paid_on }, now) };
    if (a.act === "draft_deleted") return { ok: true, already: await sayDraftDeleted(db, reads, { invoiceId: inv.id, ids: requestIdsOf(db, inv, now), batchId: a.batch_id, ...who }, now) === 0, invoice: apInvoice(db, inv.id)! };
    return { ok: true, already: false, invoice: await reopenPaidElsewhere(db, deps, inv.id, { ...who, note: a.note }) };
  } catch (e) {
    return { ok: false, code: "refused", reason: e instanceof Error ? e.message : String(e) };
  }
}
