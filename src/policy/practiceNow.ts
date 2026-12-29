// The practice payment that goes out at once (22 Dec 2026). A pilot's first payment is one Purser made up itself: a
// practice invoice of a made-up supplier with a published test IBAN, paid by the simulated bank. Waiting ten minutes for
// it protects nobody and hides what Purser does, so this one payment does not wait. Everything else does.
//
// What decides is Purser's own record, never a name, a text, a label, a field of a request, an agent or a model: the
// engine writes PRACTICE_MADE in the hash-chained audit log when it makes the document itself (src/engine/host.ts
// fileSandbox), with the document's full SHA-256, and PRACTICE_PLANNED when it plans that invoice's payment at the
// simulated bank, with the terms' SHA-256. A document somebody uploaded first is not one Purser made.
//
// Since 29 Dec 2026 (the owner: "sign once and done, Purser does the rest") the same holds for every single payment of an
// invoice in a sandbox company at the made-up bank, also of an invoice a pilot handed in: TEST_PLANNED, written by the engine
// alone when it plans one there (src/engine/host.ts), with the terms' SHA-256 and the bank. Such a company has test accounts
// only and stays a sandbox (cloud/src/pilot.ts), so nothing real could be called back in the wait. These keep their
// wait: a window the CFO chose, a payment in a batch, an invoice that was ever held, cleared or corrected, a payment whose
// terms have no euro value, and every payment once a second person holds an approval key. The count of three and the amount
// below are for a company that is no sandbox, or a payment without that record.
//
// Asked in one place, cancelWindowOf (./cooldown.ts), which the execution guard reads too, and again each time from the
// rows as they are then. Any doubt is the ordinary wait: nothing here refuses, approves or pays. The CFO's passkey over
// the exact terms and every check of the execution guard stay as they are, and the rail refuses to send such a payment
// to Airwallex (cloud/src/engine/awxWire.ts companyStop).

import { accountMark, sameAccount } from "../db/accountMark.js";
import { DocUnopenable } from "../db/ledgerSeal.js";
import { ledgerInvoiceNo } from "../ap/ledgerKey.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { PRACTICE_NOW_MAX_CENTS } from "../config/practice.js";
import { termsHash, type Terms } from "../lib/terms.js";
import { CLOUD_COMPANY_DEFAULTS, SYSTEM_DEFAULT_EVENT } from "./companyDefaults.js";
import { COOLDOWN_KEY } from "./cooldownRule.js";
import { peopleWithKeys } from "./testSupplier.js";
import { CLEARED_FINDING } from "../lib/holdClear.js";
import { haltWords } from "./emergencyStop.js";

export const PRACTICE_MADE = "practice.made";
export const PRACTICE_PLANNED = "practice.planned";
/** A sandbox company's payment planned at the made-up bank: written by the engine, never by a page, an agent or a model. */
export const TEST_PLANNED = "practice.test_planned";
/** At most EUR 2,500.00 each (src/config/practice.ts), and three for the life of a company: enough to see it work, and no more. */
export { PRACTICE_NOW_MAX_CENTS };
export const PRACTICE_NOW_MAX_PAYMENTS = 3;

/** What the engine wrote of a document it made: the full SHA-256 and what it printed on it. */
export interface PracticeDoc { doc_sha256: string; vendor: string; invoice_no: string; amount: string; currency: string; iban_sha256: string }
/** What an approval's audit row records of it. */
export interface PracticeNow { terms_sha256: string; doc_sha256: string; invoice_id: string }

const SHA = /^[0-9a-f]{64}$/;
export const cents = (v: unknown): number | null => (typeof v === "string" && /^\d{1,9}\.\d{2}$/.test(v) ? Number(v.replace(".", "")) : null);

/** The one audit row of an event about a subject, or null: none, unreadable, or more than one (then nobody knows which is true). */
export function only(db: DB, event: string, subject: string): Record<string, unknown> | null {
  const rows = db.prepare("SELECT payload_json FROM audit_log WHERE event = ? AND subject = ? LIMIT 2").all(event, subject) as { payload_json: string }[];
  if (rows.length !== 1) return null;
  const v: unknown = JSON.parse(rows[0]!.payload_json);
  return typeof v === "object" && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null;
}

/**
 * A person ended a hold on it (src/ap/holdClearance.ts, and the older ways in src/ap/inbox.ts) or corrected what was read
 * of it (src/ap/correct.ts): then it is no longer only what Purser made and checked, so it keeps the wait. From the
 * finding, whatever its level or whether it was let go since, and from the audit log, which a later check does not rewrite.
 */
const PERSON_FINDINGS: ReadonlySet<unknown> = new Set([CLEARED_FINDING, "corrected"]);
const personActed = (db: DB, invoiceId: string, findingsJson: string): boolean =>
  (JSON.parse(findingsJson) as { code?: unknown }[]).some((f) => PERSON_FINDINGS.has(f.code))
  || !!db.prepare("SELECT 1 FROM audit_log WHERE subject = ? AND event IN ('ap.corrected', 'ap.hold_cleared', 'ap.duplicate_cleared', 'ap.clone_released', 'ap.words_released') LIMIT 1").get(invoiceId)
  || pairAnswered(db, invoiceId);

/**
 * An answer about a pair is about both, and its row in the log is about the one the person acted on: the other is named
 * in it (`other`, `twins`). The pair's own rows count too, from either side; a correction deletes those, never the log.
 * Throws on a row that does not say which invoices it is about: then nobody knows, and every caller lets it wait.
 */
function pairAnswered(db: DB, invoiceId: string): boolean {
  if (db.prepare("SELECT 1 FROM ap_duplicate_clearances WHERE invoice_id = ? OR twin_id = ? LIMIT 1").get(invoiceId, invoiceId)) return true;
  const rows = db.prepare("SELECT event, payload_json FROM audit_log WHERE event IN ('ap.clone_released', 'ap.duplicate_cleared', 'ap.hold_cleared')").all() as { event: string; payload_json: string }[];
  return rows.some((r) => {
    const v = JSON.parse(r.payload_json) as { other?: unknown; twins?: unknown };
    // A cleared hold names other invoices only when it was for a possible copy.
    const named = r.event === "ap.clone_released" ? [v.other] : r.event === "ap.hold_cleared" && v.twins === undefined ? [] : v.twins;
    if (!Array.isArray(named) || !named.every((x) => typeof x === "string")) throw new Error(`${r.event} does not say which invoices it is about`);
    return named.includes(invoiceId);
  });
}

/**
 * Ever held, whoever or whatever ended it (22 Dec 2026, money-path review): a match that goes away because the other
 * invoice was rejected or corrected is an answer about that one, and this one was held all the same. One rule for every
 * way out, from this invoice's own rows: how it came in (ap.received; again when it was read again), every change of its
 * status since (ap.status, src/ap/store.ts setStatus writes them all), and a hold on its payment, released or not
 * (./cloneHold.ts), or one that came too late because the payment was under way. Anything but ready, waiting for the
 * signature or paid counts as held. Throws when nobody can say how it came in: then every caller lets it wait.
 */
const NEVER_HELD: ReadonlySet<unknown> = new Set(["ready", "waiting_cfo", "paid"]);
function everHeld(db: DB, invoiceId: string, newSupplier = false): boolean {
  const rows = db.prepare("SELECT event, payload_json FROM audit_log WHERE subject = ? AND event IN ('ap.received', 'ap.status', 'ap.clone_not_held')").all(invoiceId) as { event: string; payload_json: string }[];
  if (!rows.some((r) => r.event === "ap.received")) throw new Error(`no row says how ${invoiceId} came in`);
  const held = rows.some((r) => {
    const v = JSON.parse(r.payload_json) as { status?: unknown; from?: unknown; to?: unknown; findings?: unknown };
    // newSupplier: it came in waiting for its supplier and for nothing else, and left that wait; being new is no hold.
    const onlyNew = newSupplier && (r.event === "ap.status" || (Array.isArray(v.findings) && (v.findings as { code?: unknown; level?: unknown }[]).every((f) => f.code === "new_supplier" || f.level === "info" || f.level === "warn")));
    return r.event === "ap.clone_not_held" || !(r.event === "ap.received" ? [v.status] : [v.from, v.to]).every((s, k) => NEVER_HELD.has(s) || (onlyNew && s === "needs_vendor" && k === 0));
  });
  return held || (cloneHoldsKept(db) && !!db.prepare("SELECT 1 FROM ap_clone_holds WHERE invoice_id = ? LIMIT 1").get(invoiceId));
}
/** Whether a payee's account is the one a practice document printed; where it cannot be told, it is not: the payment then waits its usual time. */
const accountIs = (db: DB, stored: string, sha: string): boolean => { try { return sameAccount(db, stored, sha); } catch (e) { if (e instanceof DocUnopenable) return false; throw e; } };

/** The table is there once a first hold was placed (./cloneHold.ts ensureCloneHoldTables). */
const cloneHoldsKept = (db: DB): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_clone_holds'").get();

/** Written by the engine when it made the document itself and read back exactly what it printed. */
export function recordPracticeMade(db: DB, invoiceId: string, d: PracticeDoc, now: Date): void {
  audit(db, "system", PRACTICE_MADE, invoiceId, { ...d }, now);
}

/**
 * The payment of an invoice Purser made, on its own and as it was made: what is true before anyone planned a bank for it.
 * `invoiceId`: the invoice, while its payment is being filed and the two are not linked yet (src/ap/pay.ts payAlone).
 */
export function practiceOf(db: DB, proposalId: string, invoiceId?: string): PracticeNow | null {
  const p = db.prepare("SELECT kind, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string; terms_json: string; terms_sha256: string } | undefined;
  if (!p || p.kind !== "invoice_payment") return null;
  const t = JSON.parse(p.terms_json) as Terms & Record<string, unknown>;
  if (t.kind !== "invoice_payment" || termsHash(t) !== p.terms_sha256) return null;
  const amount = cents(t.amount);
  if (t.currency !== "EUR" || amount === null || amount <= 0 || amount > PRACTICE_NOW_MAX_CENTS) return null;
  if (db.prepare("SELECT 1 FROM batch_lines WHERE proposal_id = ? LIMIT 1").get(proposalId)) return null;
  const bills = db.prepare("SELECT id, doc_sha256, vendor, invoice_no, total, currency, findings_json FROM ap_invoices WHERE proposal_id = ? OR id = ? LIMIT 2").all(proposalId, invoiceId ?? "") as { id: string; doc_sha256: string; vendor: string; invoice_no: string; total: string; currency: string; findings_json: string }[];
  if (bills.length !== 1 || (invoiceId !== undefined && bills[0]!.id !== invoiceId) || personActed(db, bills[0]!.id, bills[0]!.findings_json) || everHeld(db, bills[0]!.id)) return null;
  const inv = bills[0]!, made = only(db, PRACTICE_MADE, inv.id);
  if (!made || !SHA.test(String(made.doc_sha256)) || made.doc_sha256 !== inv.doc_sha256) return null;
  // The invoice as it stands and the terms both still say what Purser printed.
  if (made.vendor !== inv.vendor || made.invoice_no !== inv.invoice_no || made.amount !== inv.total || made.currency !== inv.currency) return null;
  if (t.vendor !== made.vendor || t.invoice_no !== ledgerInvoiceNo(inv.invoice_no, inv.vendor) || t.reference !== made.invoice_no || t.amount !== made.amount || t.currency !== made.currency) return null;
  const payee = db.prepare("SELECT iban_sha256 FROM beneficiaries WHERE beneficiary_id = ?").get(String(t.beneficiary_id)) as { iban_sha256: string } | undefined;
  if (!payee || !SHA.test(String(made.iban_sha256)) || !accountIs(db, payee.iban_sha256, String(made.iban_sha256))) return null;
  return { terms_sha256: p.terms_sha256, doc_sha256: inv.doc_sha256, invoice_id: inv.id };
}

/**
 * Written by the engine right after it planned a payment, when `bank` (what its rail says, of the plan and of the payee)
 * is the simulated one and the payment is of an invoice Purser made. True when it was written.
 */
export function recordPracticePlanned(db: DB, proposalId: string, bank: string | null, now: Date, invoiceId?: string): boolean {
  if (bank !== "simulated") return false;
  try {
    const x = practiceOf(db, proposalId, invoiceId);
    if (!x) return false;
    // Written once: a payment asked about for the practice limit first (./practiceAlone.ts) has its row already.
    if (db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ? LIMIT 1").get(PRACTICE_PLANNED, proposalId)) {
      const has = only(db, PRACTICE_PLANNED, proposalId);
      return has?.bank === bank && has.terms_sha256 === x.terms_sha256 && has.doc_sha256 === x.doc_sha256 && has.invoice_id === x.invoice_id;
    }
    audit(db, "system", PRACTICE_PLANNED, proposalId, { ...x, bank }, now);
    return true;
  } catch { return false; }
}

/** Purser's own default window, and nobody's choice: a window the CFO set, or a value nobody can account for, is never passed over. */
function ownDefaultWindow(db: DB): boolean {
  const value = CLOUD_COMPANY_DEFAULTS.values[COOLDOWN_KEY];
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(COOLDOWN_KEY) as { value: string } | undefined;
  if (!value || row?.value !== value || db.prepare("SELECT 1 FROM audit_log WHERE event = 'policy.changed' AND subject = ? LIMIT 1").get(COOLDOWN_KEY)) return false;
  const d = only(db, SYSTEM_DEFAULT_EVENT, COOLDOWN_KEY);
  return d?.value === value;
}

/** Whether anything goes out at once in this company: its window is Purser's own default, and nobody else holds an approval key. A second person keeps the time to cancel. */
const atOnceHere = (db: DB): boolean => ownDefaultWindow(db) && peopleWithKeys(db) <= 1;

/** Everything that holds for the plan itself and the company; null: it waits. */
function planned(db: DB, proposalId: string): PracticeNow | null {
  const x = practiceOf(db, proposalId);
  if (!x || !atOnceHere(db)) return null;
  const plan = only(db, PRACTICE_PLANNED, proposalId);
  return plan && plan.bank === "simulated" && plan.terms_sha256 === x.terms_sha256 && plan.doc_sha256 === x.doc_sha256 && plan.invoice_id === x.invoice_id ? x : null;
}

/** How an invoice's payment is filed: by its route, SWIFT or a local transfer (src/ap/pay.ts). */
const INVOICE_PAYMENTS: ReadonlySet<string> = new Set(["invoice_payment", "supplier_payment"]);
/**
 * Euros, or pounds bought with euros: the terms then name both amounts, and the signature is over them. Without a conversion
 * (pounds on the balance, a dollar payment) the terms have no euro value, so two people sign (./fourEyes.ts) and it waits.
 */
const fromEuros = (c: unknown): boolean => typeof c === "object" && c !== null && (c as { sell_currency?: unknown }).sell_currency === "EUR";
/** The payment of one invoice, on its own, whose terms are the ones on record; null for anything else. */
function singlePayment(db: DB, proposalId: string, invoiceId?: string): PracticeNow | null {
  const p = db.prepare("SELECT kind, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string; terms_json: string; terms_sha256: string } | undefined;
  if (!p || !INVOICE_PAYMENTS.has(p.kind)) return null;
  const t = JSON.parse(p.terms_json) as Terms & Record<string, unknown>, amount = cents(t.amount);
  if (t.kind !== p.kind || termsHash(t) !== p.terms_sha256 || !(t.currency === "EUR" || (t.currency === "GBP" && fromEuros(t.conversion))) || amount === null || amount <= 0) return null;
  if (db.prepare("SELECT 1 FROM batch_lines WHERE proposal_id = ? LIMIT 1").get(proposalId)) return null;
  const bills = db.prepare("SELECT id, doc_sha256, findings_json FROM ap_invoices WHERE proposal_id = ? OR id = ? LIMIT 2").all(proposalId, invoiceId ?? "") as { id: string; doc_sha256: string; findings_json: string }[];
  if (bills.length !== 1 || (invoiceId !== undefined && bills[0]!.id !== invoiceId) || !SHA.test(bills[0]!.doc_sha256)) return null;
  // One that was held, cleared or corrected keeps its wait, whoever signs it: that is what the wait is for.
  if (personActed(db, bills[0]!.id, bills[0]!.findings_json) || everHeld(db, bills[0]!.id, true)) return null;
  return { terms_sha256: p.terms_sha256, doc_sha256: bills[0]!.doc_sha256, invoice_id: bills[0]!.id };
}

/**
 * Written by the engine of a sandbox company right after it planned a payment at the made-up bank (`bank`: what its rail says
 * of the plan and of the payee). `account`: whether the payee's account is a published test account. True when it stands.
 */
export function recordTestPlanned(db: DB, proposalId: string, w: { sandbox: boolean; bank: string | null; account: boolean }, now: Date, invoiceId?: string): boolean {
  if (!w.sandbox || w.bank !== "simulated" || !w.account) return false;
  try {
    const x = singlePayment(db, proposalId, invoiceId);
    if (!x) return false;
    if (db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ? LIMIT 1").get(TEST_PLANNED, proposalId)) return testPlanned(db, proposalId) !== null;
    audit(db, "system", TEST_PLANNED, proposalId, { ...x, bank: w.bank }, now);
    return true;
  } catch { return false; }
}

/** The one record there is, about exactly these terms at the made-up bank, where payments may go out at once (atOnceHere). */
function testPlanned(db: DB, proposalId: string): PracticeNow | null {
  const x = singlePayment(db, proposalId), plan = x ? only(db, TEST_PLANNED, proposalId) : null;
  return x && plan && plan.bank === "simulated" && plan.terms_sha256 === x.terms_sha256 && plan.doc_sha256 === x.doc_sha256 && plan.invoice_id === x.invoice_id && atOnceHere(db) ? x : null;
}

/** How many approvals before audit row `before` went out at once (all of them when absent). */
const spent = (db: DB, before = Number.MAX_SAFE_INTEGER): number =>
  (db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'proposal.approved' AND seq < ? AND json_extract(payload_json, '$.practice_now') IS NOT NULL").get(before) as { n: number }).n;

/**
 * Whether this payment goes out at once when it is signed now: what the page says before the signature, and what the
 * approval records. Not while payments are stopped: then it waits like any other, and is paid once the stop is lifted.
 */
export function practiceNowIfSigned(db: DB, proposalId: string, now: Date): PracticeNow | null {
  try {
    if (haltWords(db, now)) return null;
    const test = testPlanned(db, proposalId);
    if (test) return test;
    const x = planned(db, proposalId);
    return x && spent(db) < PRACTICE_NOW_MAX_PAYMENTS ? x : null;
  } catch { return null; }
}

/** Whether an approval that recorded `said` in its audit row `seq` still goes out at once, from the rows as they are now. */
export function practiceNowStands(db: DB, proposalId: string, said: unknown, seq: number): boolean {
  try {
    const s = said as Partial<PracticeNow> | null | undefined, test = s ? testPlanned(db, proposalId) : null, x = test ?? (s ? planned(db, proposalId) : null);
    if (!s || !x || s.terms_sha256 !== x.terms_sha256 || s.doc_sha256 !== x.doc_sha256 || s.invoice_id !== x.invoice_id) return false;
    const a = db.prepare("SELECT method, approved_sha256 FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(proposalId) as { method: string; approved_sha256: string } | undefined;
    return a?.method === "passkey" && a.approved_sha256 === x.terms_sha256 && (test !== null || spent(db, seq) < PRACTICE_NOW_MAX_PAYMENTS);
  } catch { return false; }
}

/**
 * The practice invoices a new pilot's first signature can pay at once, oldest first, one already put to it before the
 * others: where the pages send somebody who has not seen it work yet, and only that. It decides nothing: what goes out
 * at once is asked again when the payment is planned, signed and paid. None once one did, or while none would.
 * `bankOf`: the bank a payment to this payee would be planned at.
 */
export function practiceFirst(db: DB, now: Date, bankOf: (beneficiaryId: string) => string | null): string[] {
  try {
    if (haltWords(db, now) || !atOnceHere(db) || spent(db) > 0) return [];
    const rows = db.prepare(`SELECT i.id, i.status, i.proposal_id, i.doc_sha256, i.total, i.currency, i.findings_json FROM ap_invoices i JOIN audit_log a ON a.subject = i.id AND a.event = ?
      WHERE i.status IN ('waiting_cfo', 'ready') ORDER BY i.status = 'ready', a.seq LIMIT 100`).all(PRACTICE_MADE) as { id: string; status: string; proposal_id: string | null; doc_sha256: string; total: string; currency: string; findings_json: string }[];
    return rows.filter((i) => {
      if (personActed(db, i.id, i.findings_json) || everHeld(db, i.id)) return false;
      if (i.status === "waiting_cfo") return i.proposal_id !== null && practiceNowIfSigned(db, i.proposal_id, now) !== null;
      const made = only(db, PRACTICE_MADE, i.id), amount = cents(i.total);
      if (!made || made.doc_sha256 !== i.doc_sha256 || i.currency !== "EUR" || amount === null || amount <= 0 || amount > PRACTICE_NOW_MAX_CENTS) return false;
      const payee = db.prepare("SELECT beneficiary_id FROM beneficiaries WHERE iban_sha256 = ?").all(accountMark(db, String(made.iban_sha256))) as { beneficiary_id: string }[];
      return payee.length > 0 && payee.every((b) => bankOf(b.beneficiary_id) === "simulated");
    }).map((i) => i.id);
  } catch { return []; }
}

/** The payment whose create carries this request id was signed as one that goes out at once: the made-up bank only. */
export function practiceRequest(db: DB, requestId: string): boolean {
  return !!db.prepare(`SELECT 1 FROM proposals p JOIN audit_log a ON a.subject = p.proposal_id AND a.event = 'proposal.approved'
    WHERE (json_extract(p.terms_json, '$.transfer_request_id') = ? OR json_extract(p.terms_json, '$.conversion.request_id') = ?)
      AND json_extract(a.payload_json, '$.practice_now') IS NOT NULL LIMIT 1`).get(requestId, requestId);
}
