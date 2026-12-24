// "Do not pay this", and taking a request back, before anybody signed (docs/withdraw.md, 24 Dec 2026). Beside
// cancelApproved (./approvals.ts), which is for a payment that is signed. It only ever closes: it approves nothing,
// sends nothing, and frees no other bill. Every question is asked again inside the one immediate transaction that
// writes, so of a signature and a withdraw exactly one wins, and what loses is refused with the reason.
//
// The caller (src/engine/host.ts, from the route) has proven the person: their own passkey session, their user id, and
// whether they may say no (the CFO, or an owner). Who filed it is read here, from the ledger.

import type { Finding } from "../ap/checkerCore.js";
import { keepCheckAgain } from "../ap/notRead.js";
import { apInvoice, apInvoices, setStatus, type ApInvoiceRow } from "../ap/store.js";
import { cleanText } from "../ap/reading.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { filerOf } from "../engine/filedBy.js";
import { pastExpiry, transition, type ProposalRow } from "./approvals.js";
import { BATCH_KIND, batchLinesOf, openBatchOf } from "./batchLines.js";
import { paidInvoices } from "./paidInvoices.js";
import { REOPENED, SAID_NO, saidNoStands, TAKEN_BACK, WITHDRAWN, withdrawnOf, type WithdrawAs } from "./saidNo.js";

export interface Withdrawer {
  as: WithdrawAs;
  /** The person's name, as the audit log and the pages show it. */
  by: string;
  by_id: string;
  /** Whether this person may say no: the CFO, or an owner. */
  may_refuse: boolean;
  /** Their own words. Untrusted text: kept in the proposal.withdrawn row and nowhere else. */
  reason?: string;
}
export type WithdrawRefused = "not_found" | "not_a_payment" | "not_yours" | "not_allowed" | "signed" | "under_way" | "over" | "first_signature" | "may_have_left" | "in_batch";
export type Withdrawn =
  | { ok: true; again: boolean; as: WithdrawAs; by: string; at: string; withdrawn: string[]; bills: string[] }
  | { ok: false; code: WithdrawRefused; reason: string };

const REASON_MAX = 300;
const HELD: ReadonlySet<string> = new Set(["needs_review", "blocked", "needs_vendor"]);
/** Holds a bill that was opened again until a check over its own document has finished; that check does not find it again. */
const REOPENED_FINDING = "reopened";
const uncheckedSince = (inv: ApInvoiceRow): boolean => HELD.has(inv.status) && inv.findings.some((f) => f.code === REOPENED_FINDING);
/** The payments a person withdraws: an invoice's on any rail, a file for the own bank, and a batch of them. */
const KINDS: ReadonlySet<string> = new Set(["invoice_payment", "supplier_payment", "bank_file_payment", BATCH_KIND]);

const has = (db: DB, table: string): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
const no = (code: WithdrawRefused, reason: string) => ({ ok: false as const, code, reason: `${reason}. Nothing changed` });

/** What says that something of this payment may have reached a bank, in words; null: nothing does. Unread terms count. */
function mayHaveLeft(db: DB, p: ProposalRow): string | null {
  const one = (sql: string, ...a: string[]) => !!db.prepare(sql).get(...a);
  if (one("SELECT 1 FROM money_steps WHERE action_id = ? LIMIT 1", p.proposal_id)) return "a step of it at the bank was begun";
  if (one("SELECT 1 FROM payout_reservations WHERE proposal_id = ? AND status = 'HELD' LIMIT 1", p.proposal_id)) return "money is set aside for it";
  if (one("SELECT 1 FROM bank_files WHERE proposal_id = ? LIMIT 1", p.proposal_id)) return "a file for your bank was made of it";
  let t: { transfer_request_id?: unknown; conversion?: { request_id?: unknown } | null };
  try { t = JSON.parse(p.terms_json) as typeof t; } catch { return "its terms cannot be read"; }
  if (typeof t.transfer_request_id === "string" && one("SELECT 1 FROM transfers WHERE request_id = ? OR replaces_request_id = ? LIMIT 1", t.transfer_request_id, t.transfer_request_id)) return "a transfer is on record for it";
  const fx = t.conversion?.request_id;
  if (typeof fx === "string" && (one("SELECT 1 FROM fx_conversions WHERE request_id = ? LIMIT 1", fx) || one("SELECT 1 FROM fx_quotes WHERE used_by_conversion = ? LIMIT 1", fx))) return "money was converted for it";
  return null;
}

/** Why this one payment, or a batch's own proposal, may not be withdrawn now, or null. */
function refusal(db: DB, p: ProposalRow, now: Date): { ok: false; code: WithdrawRefused; reason: string } | null {
  const id = p.proposal_id;
  if (p.status === "APPROVED") return no("signed", `${id} is signed already. Cancel it instead, while it has not been sent`);
  if (p.status === "EXECUTING" || p.status === "EXECUTED") return no("under_way", `${id} was signed and is on its way or paid. It cannot be taken back here: ask your bank or the supplier`);
  if (p.status === "FAILED") return no("under_way", `${id} was signed, and it did not go through. Open the payment to see what can be done with it`);
  if (p.status !== "PENDING_APPROVAL") return no("over", `${id} does not wait for a signature any more (${p.status.toLowerCase().replace(/_/g, " ")}). There is nothing to stop`);
  if (pastExpiry(db, p, now)) return no("over", `the time to sign ${id} ran out. There is nothing to stop`);
  const ends = `It ends by itself on ${p.expires_at.slice(0, 16).replace("T", " ")} UTC`;
  if (db.prepare("SELECT 1 FROM approvals WHERE proposal_id = ? LIMIT 1").get(id)) return no("signed", `${id} has a decision on record already`);
  if (db.prepare("SELECT 1 FROM cosignatures WHERE proposal_id = ? LIMIT 1").get(id)) return no("first_signature", `one person signed ${id} already. It is not paid when the second person does not sign. ${ends}`);
  if (has(db, "second_factors") && db.prepare("SELECT 1 FROM second_factors WHERE proposal_id = ? LIMIT 1").get(id)) return no("first_signature", `the first key of two signed ${id} already. It is not paid when the second key does not sign. ${ends}`);
  const left = mayHaveLeft(db, p);
  return left ? no("may_have_left", `${id}: ${left}, so nobody can say that nothing left. Look it up at the bank first`) : null;
}

const row = (db: DB, id: string) => db.prepare("SELECT * FROM proposals WHERE proposal_id = ?").get(id) as ProposalRow | undefined;

/** Whether this person may ask it at all, before anything is said about the payment's state. */
function whoRefusal(db: DB, p: ProposalRow, who: Withdrawer): { ok: false; code: WithdrawRefused; reason: string } | null {
  let kind = p.kind;
  try { kind = String((JSON.parse(p.terms_json) as { kind?: unknown }).kind ?? p.kind); } catch { /* the column's kind; the terms are refused below */ }
  if (!KINDS.has(kind) || !KINDS.has(p.kind)) return no("not_a_payment", `${p.proposal_id} is a ${kind.replace(/_/g, " ")}: only a payment is withdrawn this way`);
  if (who.as === "no") return who.may_refuse && who.by_id ? null : no("not_allowed", "only the CFO or an owner says that a payment is not made");
  const filer = filerOf(db, p.proposal_id);
  if (filer && filer === who.by_id) return null;
  return no("not_yours", filer ? "only the person who filed this request takes it back. The CFO or an owner can say no to it" : "nobody's own request: a key or Purser filed it, or it is from before requests kept who filed them. The CFO or an owner can say no to it");
}

/** What this person could do with it now, as the page asks before it draws a button: null for what they may do, else why not. */
export function mayWithdraw(db: DB, proposalId: string, who: Pick<Withdrawer, "by_id" | "may_refuse">, now = new Date()): Record<WithdrawAs, string | null> {
  const asked = (as: WithdrawAs): string | null => {
    const p = row(db, proposalId);
    if (!p) return "no such payment";
    const out = whoRefusal(db, p, { as, by: "", ...who }) ?? wholeRefusal(db, p, now);
    return out ? out.reason : null;
  };
  return { take_back: asked("take_back"), no: asked("no") };
}

export interface WithdrawOptions { /** What is withdrawn: this payment, or the open batch it is a line of. */ proposal: string; payments: number; /** Whether a signed-in person is on record as who filed it: not for a key, Purser itself, or a request from before that was kept. */ filer_known: boolean; /** Null: may, now. Else why not. */ take_back: string | null; no: string | null }
/** The same for whatever is signed as one with it: a line of an open batch is withdrawn with its batch. Null for no such proposal. */
export function withdrawOptions(db: DB, proposalId: string, who: Pick<Withdrawer, "by_id" | "may_refuse">, now = new Date()): WithdrawOptions | null {
  if (!row(db, proposalId)) return null;
  const proposal = openBatchOf(db, proposalId) ?? proposalId;
  return { proposal, payments: Math.max(1, row(db, proposal)?.kind === BATCH_KIND ? batchLinesOf(db, proposal).length : 1), filer_known: !!filerOf(db, proposal), ...mayWithdraw(db, proposal, who, now) };
}

/** The refusal for the payment itself and, of a batch, for any of its lines. */
function wholeRefusal(db: DB, p: ProposalRow, now: Date): { ok: false; code: WithdrawRefused; reason: string } | null {
  const own = refusal(db, p, now);
  if (own) return own;
  const batch = openBatchOf(db, p.proposal_id);
  if (batch) return no("in_batch", `${p.proposal_id} is in batch ${batch}, which is signed as one. Say it of the batch`);
  if (p.kind !== BATCH_KIND) return null;
  const lines = batchLinesOf(db, p.proposal_id);
  if (!lines.length) return no("may_have_left", `${p.proposal_id}: its lines cannot be read`);
  for (const l of lines) {
    const x = row(db, l.proposal_id), why = x ? refusal(db, x, now) : no("may_have_left", `${l.proposal_id}, a line of it, is not in the ledger`);
    if (why) return why;
  }
  return null;
}

/**
 * The inbox's bill a payment was filed for. The link is written a moment after the proposal (src/ap/pay.ts), so when the
 * process stopped in between, the bill is the one with the supplier, number, total and currency in the proposal's terms.
 * Never one held as a copy of another invoice: nobody filed that one, and closed it would stand in the genuine bill's
 * way. More than one left: none, and the record says so. A batch has no bill of its own, only its lines have.
 */
function billsOf(db: DB, p: ProposalRow): { bills: string[]; unsure: boolean } {
  if (p.kind === BATCH_KIND) return { bills: [], unsure: false };
  const linked = db.prepare("SELECT id FROM ap_invoices WHERE proposal_id = ? AND status = 'waiting_cfo' ORDER BY id").all(p.proposal_id) as { id: string }[];
  if (linked.length) return { bills: linked.map((x) => x.id), unsure: false };
  const paid = paidInvoices(db, p.proposal_id), terms = JSON.parse(p.terms_json) as { amount?: unknown; currency?: unknown };
  const named = (["ready", "needs_review", "blocked", "needs_vendor"] as const).flatMap((status) => apInvoices(db, { status }))
    .filter((x) => x.total === terms.amount && x.currency === terms.currency && paid.names(x.invoice_no, x.vendor))
    .filter((x) => !x.findings.some((f) => (f.code === "duplicate" || f.code === "possible_duplicate") && !!f.of));
  return named.length === 1 ? { bills: [named[0]!.id], unsure: false } : { bills: [], unsure: named.length > 1 };
}

/**
 * A person closes a payment nobody signed yet: `take_back` by the one who filed it (NEEDS_REAPPROVAL; its bill is given
 * back by syncPayments, with the holds that stand), `no` by the CFO or an owner (REJECTED; its bill is closed here, in
 * the same transaction, until a person opens it again). A batch goes with all its lines or not at all. Asked again, it
 * answers what was done and writes nothing.
 */
export function withdrawPending(db: DB, proposalId: string, who: Withdrawer, now = new Date()): Withdrawn {
  return db.transaction((): Withdrawn => {
    const p = row(db, proposalId);
    if (!p) return no("not_found", `no payment ${proposalId}`);
    const notThem = whoRefusal(db, p, who);
    if (notThem) return notThem;
    const before = withdrawnOf(db, proposalId);
    if (before) return { ok: true, again: true, as: before.as, by: before.by, at: before.at, withdrawn: [proposalId], bills: [] };
    const why = wholeRefusal(db, p, now);
    if (why) return why;
    const ids = [proposalId, ...(p.kind === BATCH_KIND ? batchLinesOf(db, proposalId).map((l) => l.proposal_id) : [])];
    const by = cleanText(who.by, 120), reason = cleanText(who.reason ?? "", REASON_MAX) || null, bills: string[] = [];
    for (const id of ids) {
      transition(db, id, "PENDING_APPROVAL", who.as === "no" ? "REJECTED" : "NEEDS_REAPPROVAL");
      const { bills: mine, unsure } = billsOf(db, row(db, id)!);
      audit(db, "human", WITHDRAWN, id, { terms_sha256: row(db, id)!.terms_sha256, as: who.as, by, by_id: who.by_id, how: "signed in with their own passkey; nobody had signed the payment", reason, bills: mine, ...(id !== proposalId ? { batch: { id: proposalId } } : {}),
        next: id === proposalId && p.kind === BATCH_KIND ? "nothing is paid; each line has its own row" : unsure ? "nothing is paid; more than one invoice in the inbox could be its own, so none was closed: a person looks" : !mine.length ? "nothing is paid; no invoice in the inbox belongs to it" : who.as === "no" ? "nothing is paid; the bill stays closed until a person opens it again" : "nothing is paid on these terms; filed again, it is a new proposal with a new signature" }, now);
      for (const bill of mine) {
        // The reason here is code's own: a check quotes it (src/ap/checkerCore.ts rejected_before), and a model reads that.
        if (who.as === "no") setStatus(db, bill, "rejected", "human", { proposal_id: id, reason: `a person said not to pay it, before ${id} was signed` }, now);
        // The note written while it waited for the CFO says nothing true of it now (as src/ap/pay.ts clearStaleNote).
        if (who.as === "no") db.prepare("UPDATE ap_invoices SET review_note = NULL, review_by = NULL WHERE id = ?").run(bill);
        audit(db, "human", who.as === "no" ? SAID_NO : TAKEN_BACK, bill, { proposal_id: id, by, by_id: who.by_id }, now);
        bills.push(bill);
      }
    }
    return { ok: true, again: false, as: who.as, by, at: now.toISOString(), withdrawn: ids, bills };
  }).immediate();
}

/**
 * The CFO or an owner opens a bill again that a person said no to. Only that: one an owner rejected with a passkey, or
 * one closed by a negotiation or a reset, stays closed. It files nothing and clears nothing: the bill is held, by a
 * finding only a finished check takes away, until the checks ran over it again (the caller does, src/engine/host.ts).
 * When they could not, the engine's alarm tries again by itself (src/ap/notRead.ts), and this may be asked again.
 */
export function reopenBill(db: DB, invoiceId: string, who: { by: string; by_id: string }, now = new Date()): { ok: true; again: boolean } | { ok: false; code: "not_found" | "not_said_no"; reason: string } {
  return db.transaction((): { ok: true; again: boolean } | { ok: false; code: "not_found" | "not_said_no"; reason: string } => {
    const inv = apInvoice(db, invoiceId);
    if (!inv) return { ok: false, code: "not_found", reason: `no invoice ${invoiceId}` };
    if (uncheckedSince(inv)) {
      keepCheckAgain(db, inv, 0, now);
      return { ok: true, again: true };
    }
    if (!saidNoStands(db, inv)) return { ok: false, code: "not_said_no", reason: `${invoiceId} is not closed by a "do not pay this", so it is not opened here. Nothing changed` };
    const held: Finding = { code: REOPENED_FINDING, level: "review", detail: "a person opened it again, and it is not checked yet; nothing is paid until it is" };
    keepCheckAgain(db, setStatus(db, invoiceId, "needs_review", "human", { proposal_id: null, findings: [held, ...inv.findings], reason: "a person opened it again; it is checked from the start" }, now), 0, now);
    audit(db, "human", REOPENED, invoiceId, { by: cleanText(who.by, 120), by_id: who.by_id }, now);
    return { ok: true, again: false };
  }).immediate();
}
