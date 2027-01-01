// An invoice that is paid by itself (1 Jan 2027; docs/security/payment-controls.md "5. Paid by itself"): it came in with the
// mail, the CFO's own signed rule allows it, and nobody has to press "Pay". Everything here can only say no: what it lets
// through goes to the very same propose() a person's "Pay" goes to (./host.ts), with every check that one makes, and the
// payment is made by code only where code would have paid it alone for a person too (src/ap/pay.ts payAlone, unchanged).
//
//   asked   selfPayRefusal: one answer, the first reason it is not; what cannot be read is "not_known"
//   once    an invoice is tried one time in its life: SELF_PAY_STARTED is written before anything is planned, and it holds
//           its place in the day's number and sum. A stop after that leaves the invoice as it is; nothing tries it again
//   told    SELF_PAID names the payment, written in the transaction in which code approves it; SELF_PAY_WAITS says why not
//
// Nothing here is reached by a key, an agent, a tool or a model: the only caller is cloud/src/selfPayRun.ts, after the mail
// was filed (test/self-pay-rule.test.ts reads the source).
import { workedOn } from "../ap/caseLedger.js";
import { readByCodeToo } from "../ap/ownReading.js";
import { apInvoice, type ApInvoiceRow } from "../ap/store.js";
import { limitRule, payableAccount } from "../ap/checkerCore.js";
import { sameAccount } from "../db/accountMark.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { businessDay } from "../lib/businessDay.js";
import { ibanSha } from "../lib/ibanSha.js";
import { aloneLimitInForce } from "../policy/aloneLimit.js";
import { sameName } from "../policy/fraudCore.js";
import { practiceLimitInForce } from "../policy/practiceAlone.js";
import { only, PRACTICE_MADE } from "../policy/practiceNow.js";
import { aloneAgentPaused, halt } from "../policy/rules.js";
import { selfPayInForce, type SelfPayInForce } from "../policy/selfPayInForce.js";
import { payoutUnderWay } from "../policy/signedApproval.js";
import { plainCents } from "../policy/withinLimit.js";

/** Why an invoice waits, in one word; the sentence for a person is the page's (cloud/src/selfPayView.ts). */
export type SelfPayWhy = "off" | "not_signed" | "source" | "sender" | "sender_new" | "supplier" | "finding" | "over_limit" | "day_cap" | "same_bill" | "stopped" | "several_in_mail" | "not_payable" | "not_known" | "own_domain" | "own_reading";
export type SelfPayAnswer = { outcome: "paid" | "sent"; proposal_id: string } | { outcome: "waits"; why: SelfPayWhy; proposal_id?: string; /** Code approved this payment and it may still be made, so nobody tries again and its place in the day is not free. */ may_still_pay?: true };
/** Where the rule stands: on and since when it is signed, and how much of today is used. */
export interface SelfPayState { on: boolean; signed: string | null; today: number; most_a_day: number; today_cents: number; each_cents: number; day_cents: number; /** The ledger says a rule and no signature stands behind it. */ unsigned: boolean; /** The business day `today` counts. */ day: string; /** Of one invoice that was asked about: why it would wait, or null. */ refused?: SelfPayWhy | null; /** The company's own mail domain, where the signed rule names one. */ own?: string }

export const SELF_PAY_STARTED = "ap.self_pay_started", SELF_PAID = "ap.self_paid", SELF_PAY_WAITS = "ap.self_pay_waits";
/** An invoice is tried right after it came in. One that has been here longer waits for a person, whoever asks. */
export const SELF_PAY_FRESH_MS = 60 * 60_000;

/** What the engine knows of an invoice beside its row, and what it answers itself. */
export interface SelfPayAsk {
  db: DB; now: Date;
  /** A sandbox company's engine: only there counts an invoice that Purser made itself. */
  sandbox: boolean;
  /** Nothing stops or questions a payment of it now (./host.ts mayPay: the supplier and its account, the call-back, a freeze, a twin, a line of the bank's). */
  mayPay(inv: ApInvoiceRow): boolean;
  /** Another invoice, or a line of the bank's statement, may be this very bill. */
  maybeTwice(inv: ApInvoiceRow): boolean;
}

interface Started { invoice_id: string; cents: number }
/** What was started on this day and did not end in "it waits". One cut off in between counts: it may have been paid. */
function startedOn(db: DB, day: string, but?: string): Started[] {
  const rows = db.prepare("SELECT subject AS invoice_id, json_extract(payload_json, '$.cents') AS cents FROM audit_log WHERE event = ? AND json_extract(payload_json, '$.day') = ?").all(SELF_PAY_STARTED, day) as Started[];
  const over = db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ? LIMIT 1");
  return rows.filter((r) => r.invoice_id !== but && !over.get(SELF_PAY_WAITS, r.invoice_id));
}
const sum = (rows: readonly Started[]): number => rows.reduce((n, r) => n + (Number.isSafeInteger(r.cents) ? r.cents : Number.MAX_SAFE_INTEGER / 1000), 0);
const said = (db: DB, event: string, invoiceId: string): boolean => !!db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ? LIMIT 1").get(event, invoiceId);

export function selfPayState(db: DB, now: Date): SelfPayState {
  const f = selfPayInForce(db), day = businessDay(now), used = startedOn(db, day);
  return { on: f.rule !== null, signed: f.signed?.at ?? null, today: used.length, most_a_day: f.rule?.a_day ?? 0, today_cents: sum(used), each_cents: f.rule?.each_cents ?? 0, day_cents: f.rule?.day_cents ?? 0, unsigned: f.unsigned, day, ...(f.rule?.own ? { own: f.rule.own } : {}) };
}

/**
 * Why this invoice is not paid by itself now, or null. `started`: it was started a moment ago, and is asked once more right
 * before its payment is planned: a rule taken back, a stop or a freeze in between counts.
 */
export function selfPayRefusal(a: SelfPayAsk, invoiceId: string, started = false): SelfPayWhy | null {
  try {
    const f = selfPayInForce(a.db);
    return refusal(a, f, invoiceId, started);
  } catch { return "not_known"; }
}

function refusal(a: SelfPayAsk, f: SelfPayInForce, id: string, started: boolean): SelfPayWhy | null {
  const { db, now } = a;
  if (!f.rule) return f.unsigned ? "not_signed" : "off";
  if (started ? !said(db, SELF_PAY_STARTED, id) || said(db, SELF_PAID, id) || said(db, SELF_PAY_WAITS, id) : said(db, SELF_PAY_STARTED, id)) return "not_known";
  const inv = apInvoice(db, id);
  if (!inv || inv.unopened) return "not_known";
  if (halt(db, now) || aloneAgentPaused(db)) return "stopped";
  // Held, or its supplier is not on file: the invoice's own page says which.
  if (inv.status === "needs_vendor") return "supplier";
  if (inv.doc_kind !== "invoice" || inv.currency !== "EUR") return "not_payable";
  if (inv.status === "needs_review" || inv.status === "blocked") return "finding";
  const made = madeHere(a, inv), came = made === "ok" ? inv.received_at : made ? null : mailOf(db, inv.doc_sha256)?.arrived;
  // Only what came by the mail's own way in has a time of its own: a mail somebody saved and handed in has none.
  if (!came) return "source";
  const arrived = Date.parse(came), age = now.getTime() - arrived;
  if (inv.status !== "ready" || inv.proposal_id || !(age >= -60_000 && age <= SELF_PAY_FRESH_MS)) return "not_payable";
  // The rule is for what comes in after it was signed.
  if (!(arrived >= Date.parse(f.signed!.at))) return "off";

  const from = made ?? cameByMail(db, inv);
  if (from !== "ok") return from;

  // Any word of a check, also one that only warns: a person reads it first. So is a page that was read as a picture.
  if (inv.findings.length || db.prepare("SELECT 1 FROM ap_scan_readings WHERE invoice_id = ? LIMIT 1").get(id)) return "finding";
  // The Caseworker looked at it, or a person said which order it is for (../ap/caseLedger.ts): whatever became of that, a person presses Pay.
  if (workedOn(db, id)) return "finding";
  // What only a model says of it is not enough to pay it with nobody looking: Purser's own rules have to read the same (../ap/ownReading.ts).
  if (!readByCodeToo(db, inv.doc_sha256, inv)) return "own_reading";
  if (a.maybeTwice(inv)) return "same_bill";
  // It says that it corrects or takes the place of another bill (../lib/replacesWords.ts): that one may be paid, and then this whole amount is not owed.
  if (db.prepare("SELECT 1 FROM ap_documents WHERE sha256 = ? AND json_extract(meta_json, '$.says_it_replaces') IS NOT NULL").get(inv.doc_sha256)) return "same_bill";
  if (!onFile(db, inv) || !a.mayPay(inv)) return "supplier";

  // The CFO's own limit to pay without a signature; in a sandbox company the practice limit, for what Purser made itself, where
  // the CFO never decided about a limit. A default that nobody signed is none of the two.
  const own = aloneLimitInForce(db), limit = own ? (own.source.kind === "signed" ? own : null) : made === "ok" ? practiceLimitInForce(db) : null;
  const cents = plainCents(inv.total);
  if (!limit || limitRule(limit, inv.currency, inv.total).rule !== null || cents === null || cents <= 0 || cents > f.rule.each_cents) return "over_limit";

  const today = startedOn(db, businessDay(now), id);
  return today.length + 1 > f.rule.a_day || sum(today) + cents > f.rule.day_cents ? "day_cap" : null;
}

/** An invoice Purser made itself for a sandbox company, by its own record and the document's hash; null: it is none of those. */
function madeHere(a: SelfPayAsk, inv: ApInvoiceRow): "ok" | "source" | null {
  if (!a.db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ? LIMIT 1").get(PRACTICE_MADE, inv.id)) return null;
  const made = only(a.db, PRACTICE_MADE, inv.id);
  return a.sandbox && made && made.doc_sha256 === inv.doc_sha256 && made.vendor === inv.vendor && made.invoice_no === inv.invoice_no && made.amount === inv.total && made.currency === inv.currency ? "ok" : "source";
}

interface Mailed { source: string; address: string | null; auth: string | null; key: string | null; arrived: string | null }
const MAILED = "d.source, json_extract(d.meta_json, '$.from_address') AS address, json_extract(d.meta_json, '$.sender_auth') AS auth, json_extract(d.meta_json, '$.read_key') AS key, json_extract(d.meta_json, '$.arrived_at') AS arrived";
const mailOf = (db: DB, sha: string): Mailed | undefined => db.prepare(`SELECT ${MAILED} FROM ap_documents d WHERE d.sha256 = ?`).get(sha) as Mailed | undefined;

/** It came alone in a mail that is shown to be from its sender, and that address mailed an invoice of this very supplier and account that was paid. */
function cameByMail(db: DB, inv: ApInvoiceRow): "ok" | SelfPayWhy {
  const d = mailOf(db, inv.doc_sha256);
  if (d?.source !== "email" || !d.arrived) return "source";
  if (!d.key) return "not_known";
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM ap_documents WHERE json_extract(meta_json, '$.read_key') = ?").get(d.key) as { n: number };
  if (n !== 1) return "several_in_mail";
  const from = d.address ?? "", account = payableAccount(inv.reading);
  if (!d.auth?.startsWith("pass ") || !from) return "sender";
  if (!account) return "supplier";
  const before = db.prepare(`SELECT i.id, ${MAILED} FROM ap_documents d JOIN ap_invoices i ON i.doc_sha256 = d.sha256 WHERE i.status = 'paid' AND i.id <> ? AND d.source = 'email' AND json_extract(d.meta_json, '$.from_address') = ?`).all(inv.id, from) as ({ id: string } & Mailed)[];
  return before.some((r) => {
    // As this one: by the mail's own way in, its sender shown, from this very address.
    if (!r.arrived || !r.auth?.startsWith("pass ") || r.address !== from) return false;
    const was = apInvoice(db, r.id);
    return !!was && !was.unopened && sameName(was.vendor, inv.vendor) && payableAccount(was.reading) === account;
  }) ? "ok" : "sender_new";
}

/** Exactly one payee stands under this name, and it has this very account. */
function onFile(db: DB, inv: ApInvoiceRow): boolean {
  const rows = db.prepare("SELECT iban_sha256 FROM beneficiaries WHERE status = 'ACTIVE' AND lower(name) = lower(?)").all(inv.vendor.trim()) as { iban_sha256: string }[];
  return rows.length === 1 && !!inv.reading.iban && sameAccount(db, rows[0]!.iban_sha256, ibanSha(inv.reading.iban));
}

/** Written before anything is planned: from here on this invoice is never tried again, and it has its place in the day. */
export function startSelfPay(db: DB, invoiceId: string, now: Date): void {
  const f = selfPayInForce(db), inv = apInvoice(db, invoiceId), cents = plainCents(inv?.total ?? "");
  if (!f.rule || !f.signed || !inv || cents === null) throw new Error(`${invoiceId} is not started: the rule does not stand`);
  audit(db, "system", SELF_PAY_STARTED, invoiceId, { day: businessDay(now), amount: inv.total, cents, rule: f.value, signed_at: f.signed.at, signed_by: f.signed.proposal_id }, now);
}
/** Code approved its payment within the limit, by this rule: written in that very transaction (src/ap/pay.ts startedItself). */
export function noteSelfPaid(db: DB, invoiceId: string, proposalId: string, now: Date): void {
  const s = db.prepare("SELECT json_extract(payload_json, '$.signed_at') AS at, json_extract(payload_json, '$.rule') AS rule FROM audit_log WHERE event = ? AND subject = ? ORDER BY seq DESC LIMIT 1").get(SELF_PAY_STARTED, invoiceId) as { at: string; rule: string } | undefined;
  audit(db, "system", SELF_PAID, invoiceId, { proposal_id: proposalId, signed_at: s?.at ?? null, rule: s?.rule ?? null }, now);
}
/** It was started and waits after all: its place in the day is free again. */
export function noteSelfWaits(db: DB, invoiceId: string, why: SelfPayWhy, proposalId: string | null, now: Date): void {
  audit(db, "system", SELF_PAY_WAITS, invoiceId, { why, proposal_id: proposalId }, now);
}

/** The payment that the rule started for this invoice and code approved, or null. */
export const selfPaidBy = (db: DB, invoiceId: string): string | null =>
  (db.prepare("SELECT json_extract(payload_json, '$.proposal_id') AS p FROM audit_log WHERE event = ? AND subject = ? ORDER BY seq DESC LIMIT 1").get(SELF_PAID, invoiceId) as { p: string } | undefined)?.p ?? null;

/** "Paid by itself", for the invoice's page: when it was started and when the rule was signed. Null for every other payment. */
export function selfPaidView(db: DB, inv: { id: string; proposal_id: string | null }): { at: string; signed_at: string } | null {
  if (!inv.proposal_id) return null;
  const r = db.prepare("SELECT ts, json_extract(payload_json, '$.proposal_id') AS p, json_extract(payload_json, '$.signed_at') AS signed_at FROM audit_log WHERE event = ? AND subject = ? ORDER BY seq DESC LIMIT 1").get(SELF_PAID, inv.id) as { ts: string; p: string; signed_at: string | null } | undefined;
  return r && r.p === inv.proposal_id && r.signed_at ? { at: r.ts, signed_at: r.signed_at } : null;
}

/** Whether this payment was started by the rule: also where a stop came before its invoice was linked to it. */
export const startedItself = (db: DB, proposalId: string): boolean =>
  !!db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND json_extract(payload_json, '$.proposal_id') = ? LIMIT 1").get(SELF_PAID, proposalId);
/** A payment that is approved, runs or has a payout may still pay: nobody says of it that it waits for another try, and it keeps its place. */
export const mayStillPay = (db: DB, proposalId: string): boolean =>
  payoutUnderWay(db, proposalId) !== null || ["APPROVED", "EXECUTING", "EXECUTED"].includes((db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(proposalId) as { status: string } | undefined)?.status ?? "");

/** What code's or an agent's "not alone" means here (src/ap/pay.ts AloneDeclined). */
export const whyDeclined = (by: string | undefined): SelfPayWhy =>
  by === undefined || by === "limit" || by === "structuring" || by === "mandate" || by === "token" ? "over_limit" : by === "cap" ? "day_cap" : by === "guard" ? "stopped" : by === "clone" ? "same_bill" : "finding";
