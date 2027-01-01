// The pilot walk, 22 Dec 2026, item 3: nothing Purser misread could be corrected, and a photo it could not read had no
// next step. A person corrects what was read, before anything is filed for payment:
//
//   - Only a person. An agent, a tool or a model is refused and that is on the record.
//   - Never once the terms wait for a signature, a payment is under way or was sent, or the invoice is paid or rejected.
//   - The file never changes, nor its hash, nor what its own lines say. What was read stays beside what the person made
//     of it: the ledger's ap_corrections (added to, never rewritten) and the audit log (ap.corrected), with who and when.
//   - Every check runs again on the new values (src/ap/inbox.ts recheck). A correction clears no hold by itself: the
//     invoice waits for a person (finding "corrected"), what the values first read were held for as a copy, a refused
//     invoice or another account is still held whichever field was corrected, and another account is a changed account
//     (withCorrection below). An owner's passkey over exactly those fields ends that hold (src/lib/holdClear.ts), and the
//     payment then always takes the CFO's own signature. What people said or began on the old values ends with them: their word that it is no copy,
//     and a new supplier asked for with the old name or account. One already before the CFO is decided there first.
//
// This file: the refusals, the record, and what the checks add for a corrected invoice.
import { accountMark } from "../db/accountMark.js";
import { DocUnopenable } from "../db/ledgerSeal.js";
import { openColumn, sealColumn } from "../db/sealedColumns.js";
import { ibanSha } from "../agents/invoice.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { pastExpiry } from "../policy/approvals.js";
import { signedBatchOf } from "../policy/cooldown.js";
import { sameName } from "../policy/fraudCore.js";
import { suppliersOnFile } from "./bank.js";
import { CorrectionSchema, type CorrectionFields } from "../lib/correctionFields.js";
import { asHeld, endClearance } from "./holdClearance.js";
import { ORDER_CLOSED } from "./purchaseOrders.js";
import { accountOfReading, payableAccount, type ApStatus, type Finding } from "./checkerCore.js";
import { cleanText, ibanValid, realDate, type ApReading } from "./reading.js";
import { apInvoice, setStatus, type ApInvoiceRow } from "./store.js";

/** The fields in the order they are always named, with their words. */
const NAMES = {
  vendor: "the supplier", invoice_no: "the invoice number", issue_date: "the invoice date", due_date: "the due date", currency: "the currency", subtotal: "the amount before VAT",
  tax: "the VAT", total: "the total", iban: "the bank account", bic: "the BIC", reference: "the payment reference", credit_note: "that it is a credit note", credits_invoice_no: "the invoice it credits",
} as const;
export type CorrectedField = keyof typeof NAMES;
const ORDER = Object.keys(NAMES) as CorrectedField[];
/** The fields by which an invoice is told from another. */
const IDENTITY: readonly CorrectedField[] = ["vendor", "invoice_no", "currency", "total", "iban"];

/** A reading as a correction keeps it: the fields, the kind of document, and the invoice a credit note credits. */
interface Kept { kind: string; reading: ApReading; credits_no: string | null }
const keptOf = (i: ApInvoiceRow): Kept => ({ kind: i.doc_kind, reading: i.reading, credits_no: i.credits_no ?? null });
const value = (k: Kept, f: CorrectedField): string =>
  f === "credit_note" ? (k.kind === "credit_note" ? "yes" : "") : f === "credits_invoice_no" ? k.credits_no ?? "" : k.reading[f];
/** An account as the log and the pages show it: its last four characters. */
const shown = (f: CorrectedField, v: string) => (f === "iban" && v ? `…${v.slice(-4)}` : v);
/** Two accounts that end in the same four characters are told apart in words; the pages have them in Dutch (finding.corrected_earlier, ph.corrected_earlier, consoleFix.ts). */
export const DIFFERS_EARLIER = " (differs earlier in the number)";
const endsAlike = (read: string, now: string): boolean => !!read && !!now && read !== now && read.slice(-4) === now.slice(-4);

/** An amount as a person types it ("1.234,56", "€ 120", "99,5") as two decimals; null when it is none, or could be two. */
export function typedAmount(typed: string): string | null {
  const t = typed.replace(/^[\s\p{Sc}]*(?:[A-Za-z]{3}\s)?[\s\p{Sc}]*|[\s\p{Sc}]+$/gu, "").replace(/[\s\u00a0\u202f'\u2019]/g, " ");
  const m = /^(\d{1,3}(?:([., ])\d{3})(?:\2\d{3})*|\d{1,12})(?:([.,])(\d{1,2}))?$/.exec(t);
  // "1.234" may be a thousand or one and a bit: asked again, never guessed.
  if (!m || (m[2] && m[2] === m[3]) || (m[2] && m[2] !== " " && !m[3] && m[1]!.length <= 7)) return null;
  const whole = m[1]!.replace(/[., ]/g, "").replace(/^0+(?=\d)/, "");
  return whole.length > 12 ? null : `${whole}.${(m[4] ?? "").padEnd(2, "0")}`;
}

/** The new reading from what was typed; throws, in words, on the first value that is none. */
function made(was: Kept, f: CorrectionFields): Kept {
  const kind = f.credit_note || was.kind === "credit_note" ? "credit_note" : was.kind === "unread" ? "invoice" : was.kind;
  const r: ApReading = { ...was.reading };
  const need = (what: string, v: string, max: number) => { const s = cleanText(v, max); if (!s) throw new Error(`${what} is empty`); return s; };
  if (f.vendor !== undefined) r.vendor = need(NAMES.vendor, f.vendor, 120);
  if (f.invoice_no !== undefined) {
    const no = need(NAMES.invoice_no, f.invoice_no, 80);
    if (!/[\p{L}\p{N}]/u.test(no)) throw new Error("the invoice number has no letter or digit in it");
    // The payment reference follows the number where it was the number; one of its own stays.
    if (!r.reference || r.reference === r.invoice_no) r.reference = no;
    r.invoice_no = no;
  }
  if (f.reference !== undefined) r.reference = need(NAMES.reference, f.reference, 140);
  for (const k of ["issue_date", "due_date"] as const) {
    if (f[k] === undefined) continue;
    const d = f[k].trim();
    if (d && !realDate(d)) throw new Error(`${NAMES[k]} ${JSON.stringify(cleanText(d, 20))} is no calendar date (year-month-day)`);
    r[k] = d;
  }
  if (f.currency !== undefined) {
    const c = f.currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(c)) throw new Error("the currency is three letters, for example EUR");
    r.currency = c;
  }
  for (const k of ["subtotal", "tax", "total"] as const) {
    if (f[k] === undefined) continue;
    let typed = f[k].trim().replace(/^[\u2212\u2013]/, "-");
    if (!typed && k !== "total") { r[k] = ""; continue; }
    if (typed.startsWith("-")) {
      if (kind !== "credit_note") throw new Error(`${NAMES[k]} has a minus: only a credit note takes one`);
      typed = typed.slice(1);
    }
    const a = typedAmount(typed);
    if (a === null) throw new Error(`${NAMES[k]} ${JSON.stringify(cleanText(typed, 40))} is not one amount: type it with two decimals, for example 1234.56`);
    if (k === "total" && a === "0.00") throw new Error("the total is nothing");
    r[k] = a;
  }
  const bic = f.bic?.replace(/\s+/g, "").toUpperCase();
  if (f.iban !== undefined) {
    const iban = f.iban.replace(/\s+/g, "").toUpperCase();
    if (!ibanValid(iban)) throw new Error("the account is no IBAN: its length or its check digits are wrong");
    // Another account is another bank: what was read about the old one does not go with it.
    if (iban !== r.iban) Object.assign(r, { iban, account_number: "", routing_type: "", routing_value: "", bank_country: iban.slice(0, 2), bic: "" });
  }
  if (bic !== undefined) {
    if (bic && !/^[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(bic)) throw new Error("the BIC is 8 or 11 letters and digits, for example INGBNL2A");
    r.bic = bic;
  }
  const credits = f.credits_invoice_no !== undefined ? cleanText(f.credits_invoice_no, 80) : was.credits_no ?? "";
  if (credits && kind !== "credit_note") throw new Error("only a credit note credits another invoice");
  if (was.kind === "unread") for (const k of ["vendor", "invoice_no", "currency", "total"] as const) if (!r[k]) throw new Error(`type ${NAMES[k]} too: Purser could not read it`);
  return { kind, reading: r, credits_no: credits || null };
}

/** Where a proposal of it is over and nothing went out: only then may what it was filed on be corrected. */
const OVER = new Set(["REJECTED", "EXPIRED", "SUPERSEDED"]);

/** A new supplier from this invoice that the CFO is deciding on, approved, or that may still run on what was signed. */
const ADDING = "SELECT a.add_id, p.status, p.expires_at FROM payee_adds a JOIN proposals p ON p.proposal_id = a.proposal_id WHERE a.source = ? AND a.status = 'PROPOSED' AND p.status IN ('PENDING_APPROVAL', 'APPROVED', 'EXECUTING', 'FAILED')";

/** What a person does first, where that makes it correctable again: cancel a signed payment that has not left, or reject a new supplier. */
export type CorrectFirst = "cancel_payment" | "reject_supplier";

/**
 * Whether this invoice can be corrected: why not, in words (null: it can), and what makes it possible, if anything does.
 * A payment that still waits for its signature has no such step: rejecting it closes the invoice (src/ap/pay.ts syncPayments).
 */
export function correctionState(db: DB, inv: ApInvoiceRow, now: Date): { why: string | null; first: CorrectFirst | null } {
  const no = (why: string, first: CorrectFirst | null = null) => ({ why, first });
  if (inv.status === "waiting_cfo") return cancellable(db, inv)
    ? no(`${inv.id} is signed and waits to be sent: cancel the payment first`, "cancel_payment")
    : no(`${inv.id} waits for a signature or for the bank: what is signed is never changed, and rejecting it closes this invoice`);
  if (inv.status === "paid" || inv.status === "rejected") return no(`${inv.id} is ${inv.status}: it is closed`);
  if (inv.status === "paid_elsewhere") return no(`${inv.id} is closed as paid another way: open it again first`);
  if (!["invoice", "credit_note", "reminder", "unread"].includes(inv.doc_kind)) return no(`${inv.id} is no invoice or credit note, so there is nothing of it to correct`);
  const p = inv.proposal_id ? (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(inv.proposal_id) as { status: string } | undefined) : undefined;
  if (p && !OVER.has(p.status)) return no(["EXECUTING", "EXECUTED", "FAILED"].includes(p.status) ? `a payment of ${inv.id} was sent: what it was paid on is never changed` : `${inv.id} is filed for payment: what is being signed is never changed`);
  // A file of it was made and thrown away (src/payouts/thrownAway.ts) or given back (src/payouts/ownBank.ts givesBack): it may still turn up at the bank under what it was made on.
  if (db.prepare(`SELECT 1 FROM audit_log a JOIN proposals p ON p.proposal_id = json_extract(a.payload_json, '$.proposal_id') JOIN transfers t ON t.request_id = json_extract(p.terms_json, '$.transfer_request_id')
    WHERE a.event = 'ap.status' AND a.subject = ? AND t.status = 'CANCELLED' AND t.failure_type IN ('file_thrown_away', 'bank_file_given_back') LIMIT 1`).get(inv.id)) return no(`a file for your own bank was made of ${inv.id} and given back or thrown away: what it was made on is never changed. If it was read wrongly, reject it and upload it again`);
  // One whose time ran out unsigned can never be signed any more, also before the engine marked it so.
  const add = (db.prepare(ADDING).all(inv.id) as { add_id: string; status: string; expires_at: string }[]).find((x) => x.status !== "PENDING_APPROVAL" || !pastExpiry(db, x, now));
  if (add) return add.status === "PENDING_APPROVAL" ? no(`the new supplier of ${inv.id} (${add.add_id}) waits for a signature with the name and account as they were read; the CFO rejects it first`, "reject_supplier") : no(`the new supplier of ${inv.id} (${add.add_id}) was approved with the name and account as they were read, so they are not changed here`);
  return { why: null, first: null };
}

/** Why this invoice cannot be corrected (any more), in words; null: it can. */
export const correctionRefused = (db: DB, inv: ApInvoiceRow, now: Date): string | null => correctionState(db, inv, now).why;

/** Signed, and nothing of it sent or running, alone or in its batch: it can still be cancelled (src/policy/approvals.ts cancelApproved). */
function cancellable(db: DB, inv: ApInvoiceRow): boolean {
  const at = (id: string) => (db.prepare("SELECT status, json_extract(terms_json, '$.transfer_request_id') AS request_id FROM proposals WHERE proposal_id = ?").get(id) as { status: string; request_id: string | null } | undefined);
  const p = inv.proposal_id ? at(inv.proposal_id) : undefined;
  if (p?.status !== "APPROVED") return false;
  if (p.request_id && db.prepare("SELECT 1 FROM transfers WHERE request_id = ?").get(p.request_id)) return false;
  const batch = signedBatchOf(db, inv.proposal_id!);
  return !batch || ["APPROVED", "FAILED"].includes(at(batch)?.status ?? "");
}

/**
 * Stores what a person made of the reading and puts the invoice before a person at once, in one step; throws on a
 * refusal, with nothing changed. Whatever a person said of the invoice as it was (no copy of another, or a passkey on what
 * held it) ends in the same step, on both sides of a pair. Answers the other invoices of those pairs: the caller runs every
 * check again on this one and on them (src/ap/inbox.ts correctReading).
 */
export function storeCorrection(db: DB, id: string, a: { by: string; actor: string; user?: string; note?: string; fields: CorrectionFields }, now: Date): string[] {
  const no: (why: string) => never = (why) => { audit(db, "system", "ap.correction_refused", id.slice(0, 40), { by: a.by.slice(0, 100), actor: a.actor.slice(0, 40), reason: why.slice(0, 300) }, now); throw new Error(why); };
  if (a.actor !== "human") return no("only a person corrects what was read; an agent cannot");
  const by = a.by.trim();
  if (!by || by.length > 100) return no("say which person corrects it (at most 100 characters)");
  const fits = CorrectionSchema.safeParse(a.fields);
  if (!fits.success) return no("a correction names only the invoice's own fields, each as text");
  return db.transaction((): string[] => {
    const inv = apInvoice(db, id);
    if (!inv) throw new Error(`no invoice ${id}`);
    const closed = correctionRefused(db, inv, now);
    if (closed) throw new Error(closed);
    const was = keptOf(inv), next = made(was, fits.data);
    const changed = ORDER.filter((k) => value(was, k) !== value(next, k));
    if (!changed.length) throw new Error("nothing was changed: these are the values as they stand");
    const n = (db.prepare("SELECT COUNT(*) AS n FROM ap_corrections WHERE invoice_id = ?").get(id) as { n: number }).n + 1;
    db.prepare("INSERT INTO ap_corrections (invoice_id, n, by_person, note, at, before_json, after_json, changed_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, n, by, (a.note ?? "").trim().slice(0, 500), now.toISOString(), sealColumn(db, "ap_corrections.before_json", [id, n], JSON.stringify(flat(was))), sealColumn(db, "ap_corrections.after_json", [id, n], JSON.stringify({ ...flat(next), typed: ORDER.filter((k) => fits.data[k] !== undefined) })), JSON.stringify(changed));
    const r = next.reading;
    // A credit note a person accepted was accepted for the amount it had: that word does not carry over to another.
    db.prepare(`UPDATE ap_invoices SET doc_kind = ?, vendor = ?, invoice_no = ?, issue_date = ?, due_date = ?, currency = ?, subtotal = ?, tax = ?, total = ?, iban_last4 = ?, bic = ?, reading_json = ?, credits_no = ?,
      read_by = CASE WHEN doc_kind = 'unread' THEN 'person' ELSE read_by END, credit_accepted_at = NULL, credit_accepted_by = NULL, review_note = NULL, review_by = NULL, updated_at = ? WHERE id = ?`)
      .run(next.kind, r.vendor, r.invoice_no, r.issue_date, r.due_date, r.currency, r.subtotal, r.tax, r.total, r.iban.slice(-4), r.bic, sealColumn(db, "ap_invoices.reading_json", id, JSON.stringify(r)), next.credits_no, now.toISOString(), id);
    // What it drew on a purchase order is drawn again on the corrected values, when it is checked (src/ap/purchaseOrders.ts).
    db.prepare("DELETE FROM purchase_order_invoices WHERE invoice_id = ?").run(id);
    // A person said it is no copy of another as both stood then: that word ends, on both sides, and the pair is asked about again.
    const pairs = (db.prepare("SELECT twin_id AS id FROM ap_duplicate_clearances WHERE invoice_id = ? UNION SELECT invoice_id FROM ap_duplicate_clearances WHERE twin_id = ?").all(id, id) as { id: string }[]).map((x) => x.id);
    db.prepare("DELETE FROM ap_duplicate_clearances WHERE invoice_id = ? OR twin_id = ?").run(id, id);
    // And a passkey on what held it, or on what held the other one: ended here, on both sides, not at some next check.
    endClearance(db, inv, "a person corrected what was read", now);
    for (const other of pairs) {
      const o = apInvoice(db, other);
      if (!o) continue;
      const ended = endClearance(db, o, `${id}, the invoice it was compared with, was corrected`, now);
      // Ready on that word, it is held from this moment: nothing of it is paid before the checks have looked again.
      if (o.status === "ready" || (ended && (o.status === "needs_vendor" || o.status === "needs_review"))) setStatus(db, other, "needs_review", "system", { findings: ended ?? o.findings, reason: `${id}, the invoice it was compared with, was corrected: checked again` }, now);
      // Before the CFO, what is being signed stays as it is; what held it is a hold again, for when that request ends unsigned.
      else if (ended && o.status === "waiting_cfo") db.prepare("UPDATE ap_invoices SET findings_json = ? WHERE id = ?").run(JSON.stringify(ended), other);
    }
    // A new supplier asked for with what was read and not filed yet is asked for again: it is never filed with the old name or account.
    for (const add of db.prepare("SELECT add_id, vendor, status FROM payee_adds WHERE source = ? AND status IN ('REQUESTED', 'VERIFIED')").all(id) as { add_id: string; vendor: string; status: string }[]) {
      db.prepare("UPDATE payee_adds SET status = 'CLOSED' WHERE add_id = ?").run(add.add_id);
      audit(db, "human", "payee.add_closed", add.add_id, { vendor: add.vendor, was: add.status.toLowerCase(), invoice_id: id, by, reason: "a person corrected the invoice it was asked for from" }, now);
    }
    audit(db, "human", "ap.corrected", id, { by, ...(a.user ? { user: a.user.slice(0, 100) } : {}), n, fields: changed.map((k) => ({ field: k, from: shown(k, value(was, k)).slice(0, 200), to: shown(k, value(next, k)).slice(0, 200) })), doc_sha256: inv.doc_sha256, ...(was.kind === "unread" ? { typed: true } : {}), ...(asHeld(inv.findings).some((f) => f.level === "review" && (f.code === "amount_not_expected" || f.code === ORDER_CLOSED)) ? { waited_for_order: true } : {}), ...(pairs.length ? { clearances_ended: pairs } : {}) }, now);
    // Before a person from this moment, whatever the checks take: nothing of it is payable meanwhile.
    const c = correctionOf(db, id)!;
    const status: ApStatus = inv.status === "blocked" ? "blocked" : "needs_review";
    setStatus(db, id, status, "system", { findings: [...asHeld(inv.findings).filter((f) => f.code !== "corrected" && f.code !== "no_text"), correctedFinding(c)], reason: "a person corrected what was read" }, now);
    return pairs;
  })();
}
/** As the ledger keeps it: the fields themselves, with the kind and the credited invoice beside them. */
const flat = (k: Kept) => ({ ...k.reading, doc_kind: k.kind, credits_no: k.credits_no });
const unflat = (json: string): Kept => { const { doc_kind, credits_no, typed: _typed, ...reading } = JSON.parse(json) as ApReading & { doc_kind: string; credits_no: string | null; typed?: unknown }; return { kind: doc_kind, reading: reading as ApReading, credits_no }; };

/** The corrected invoice this one was compared with, when a person's word on the pair ended with that correction; null: none. */
export const comparedWithCorrected = (db: DB, id: string): string | null =>
  (db.prepare("SELECT a.subject AS id FROM audit_log a, json_each(a.payload_json, '$.clearances_ended') j WHERE a.event = 'ap.corrected' AND j.value = ? ORDER BY a.seq DESC LIMIT 1").get(id) as { id: string } | undefined)?.id ?? null;

/** An invoice's corrections, read together: what was read first, which fields people changed, and who when. */
export interface Correction {
  n: number;
  /** What was read before anybody corrected it. */
  first: Kept;
  now: Kept;
  /** As it stood after each correction but the last one. */
  between: Kept[];
  /** The document could not be read: a person typed it. */
  unread: boolean;
  changed: CorrectedField[];
  times: { by: string; at: string }[];
  /** The payment reference as it stands was typed by a person: it did not only go along with a corrected invoice number. */
  typedReference: boolean;
  /** When it last became another invoice by its number, supplier, account or amount; null: never. */
  identityAt: string | null;
}
const hasTable = (db: DB) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_corrections'").get();
/** The fields the person sent, beside the reading they made: a field can change with another one. */
const typedIn = (r: Stored): string[] => (JSON.parse(r.after_json) as { typed?: string[] }).typed ?? [];
interface Stored { invoice_id: string; n: number; by_person: string; at: string; before_json: string; after_json: string; changed_json: string }
function together(rows: Stored[]): Correction {
  const all = rows.map((r) => ({ ...r, changed: JSON.parse(r.changed_json) as CorrectedField[] }));
  const first = unflat(rows[0]!.before_json);
  return {
    n: rows.length, first, now: unflat(rows.at(-1)!.after_json), between: rows.slice(0, -1).map((r) => unflat(r.after_json)), unread: first.kind === "unread", changed: ORDER.filter((k) => all.some((r) => r.changed.includes(k))),
    times: rows.map((r) => ({ by: r.by_person, at: r.at })), typedReference: all.filter((r) => r.changed.includes("reference")).slice(-1).some((r) => typedIn(r).includes("reference")), identityAt: all.filter((r) => r.changed.some((k) => IDENTITY.includes(k))).at(-1)?.at ?? null,
  };
}

/** Whether a person ever corrected this invoice: nothing is opened for it, so it answers without the key too. */
export const wasCorrected = (db: DB, id: string): boolean => hasTable(db) && !!db.prepare("SELECT 1 FROM ap_corrections WHERE invoice_id = ?").get(id);

/** Throws where a correction does not open. The invoice is `unopened` then (./store.ts): ask that first. */
export function correctionOf(db: DB, id: string): Correction | null {
  if (!hasTable(db)) return null;
  const rows = (db.prepare("SELECT * FROM ap_corrections WHERE invoice_id = ? ORDER BY n").all(id) as Stored[]).map((r) => opened(db, r));
  return rows.length ? together(rows) : null;
}

const opened = (db: DB, r: Stored): Stored => ({ ...r,
  before_json: openColumn(db, "ap_corrections.before_json", [r.invoice_id, r.n], r.before_json), after_json: openColumn(db, "ap_corrections.after_json", [r.invoice_id, r.n], r.after_json) });

/** What is still known of an invoice whose corrections do not open now, for the checks of other invoices. */
export interface Remains {
  /** As Correction has them. */
  identityAt: string | null;
  unread: boolean;
  /** Every field a person changed. */
  changed: CorrectedField[];
  /** The number, supplier, amount and currency as first read, where a person changed them; null: changed, and what was read is not to be read anywhere now. */
  first: Partial<Record<"vendor" | "invoice_no" | "currency" | "total", string | null>>;
}

/**
 * 24 Dec 2026: which fields were changed and when stands readable beside the correction, and what each was read as in the
 * audit log (ap.corrected, written with it). So another copy of the document is still found by what it was first read as.
 */
export function remainsOf(db: DB, id: string): Remains {
  const rows = (db.prepare("SELECT n, at, changed_json FROM ap_corrections WHERE invoice_id = ? ORDER BY n").all(id) as { n: number; at: string; changed_json: string }[]).map((r) => ({ ...r, changed: JSON.parse(r.changed_json) as CorrectedField[] }));
  const log = new Map((db.prepare("SELECT payload_json FROM audit_log WHERE subject = ? AND event = 'ap.corrected' ORDER BY seq").all(id) as { payload_json: string }[])
    .map((x) => JSON.parse(x.payload_json) as { n?: unknown; typed?: unknown; fields?: unknown }).map((p) => [p.n, p] as const));
  const first: Remains["first"] = {};
  for (const k of ["vendor", "invoice_no", "currency", "total"] as const) {
    const at = rows.find((r) => r.changed.includes(k));
    if (!at) continue;
    const said = log.get(at.n)?.fields, from = (Array.isArray(said) ? said as ({ field?: unknown; from?: unknown } | null)[] : []).find((f) => f?.field === k)?.from;
    // The log keeps at most 200 characters of a value: one that long may be cut, so it is not known.
    first[k] = typeof from === "string" && from.length < 200 ? from : null;
  }
  return { identityAt: rows.filter((r) => r.changed.some((k) => IDENTITY.includes(k))).at(-1)?.at ?? null, unread: log.get(rows[0]?.n)?.typed === true, changed: ORDER.filter((k) => rows.some((r) => r.changed.includes(k))), first };
}

/** Every corrected invoice of the ledger, by its id; null for one whose corrections do not open now (remainsOf says what is left of it). */
export function corrections(db: DB): Map<string, Correction | null> {
  const by = new Map<string, Stored[]>();
  if (hasTable(db)) for (const r of db.prepare("SELECT * FROM ap_corrections ORDER BY invoice_id, n").all() as Stored[]) by.set(r.invoice_id, [...(by.get(r.invoice_id) ?? []), r]);
  return new Map([...by].map(([id, rows]) => {
    try { return [id, together(rows.map((r) => opened(db, r)))]; } catch (e) { if (e instanceof DocUnopenable) return [id, null]; throw e; }
  }));
}

/** What the page and the CFO's approval show: each field a person changed, as it was read and as it is now, and who corrected it when. */
export const correctionView = (c: Correction): { fields: { field: CorrectedField; read: string; now: string }[]; times: { by: string; at: string }[] } => ({
  // An account with no IBAN was read as its number: that is what the typed one stands in for.
  fields: c.changed.map((k) => {
    const read = value(c.first, k) || (k === "iban" ? c.first.reading.account_number : ""), now = value(c.now, k);
    return { field: k, read: shown(k, read), now: `${shown(k, now)}${k === "iban" && endsAlike(read, now) ? DIFFERS_EARLIER : ""}` };
  }), times: c.times,
});

/**
 * One value inside the hold's words: text and nothing else. No control or direction signs, no quotation mark that could
 * end its own, at most 140 characters.
 */
const quoted = (v: string): string => { const x = cleanText(v, 140).replace(/[\u201c\u201d]/g, '"'); return x ? `\u201c${x}\u201d` : "nothing"; };
/** A field in the hold's words ("supplier"); the pages have each in Dutch under it (src/ui/i18n.ts finding.corrected_f.*). */
const inWords = (k: CorrectedField): string => NAMES[k].replace(/^(?:that it is a|the) /, "");

/**
 * The hold of a corrected invoice: each field as it was read and as it is now, an account by its last four characters.
 * The same words on every check of the same correction, and other words after another one: a person's word that they
 * looked is bound to them. The Dutch pages read the fields out of this text (src/ui/i18n.ts fixedNl), so its form is fixed.
 */
export function correctedFinding(c: Correction): Finding {
  const head = c.unread ? "Purser could not read this document, and a person typed what is on it" : "a person changed what was read";
  const each = correctionView(c).fields.map((x) => `${inWords(x.field)}: read ${quoted(x.read)}, now ${quoted(x.now)}`).join("; ");
  return { code: "corrected", level: "review", detail: `${head}: ${each}${c.n > 1 ? ` (${c.n} corrections)` : ""}. What was read stays beside it. A person compares it with the document before anything is paid` };
}

/** What the first reading was held for that no correction of it ends. */
const STAYS = new Set(["duplicate", "possible_duplicate", "rejected_before", "negotiated_before", "payee_blocked", "rejected_renumbered", "credited_by_note", "account_denied", "account_denied_before"]);
/** The signals of a suspected fraud that are about the account and its holder, not only about how the supplier is written. */
const ACCOUNT_SIGNALS = new Set(["bank_details_changed", "account_name_mismatch"]);
const aboutAccount = (f: Finding) => (f.code === "possible_fraud" && !!f.signals?.some((s) => ACCOUNT_SIGNALS.has(s.code))) || (f.code === "bank_details_changed" && f.level === "review");

/**
 * The account a reading asks for, whatever its currency: how it is paid depends on the currency, whose it is does not. One
 * account is one, however it is written: a sort code with a number, or the IBAN of the same.
 */
const accountIn = (r: ApReading): string => accountOfReading(r) ?? (r.iban || r.account_number).replace(/\s+/g, "").toUpperCase();
/** Whether it asks for the very account the document was read to ask for: a person changed what stands around it, not the account. */
const asksAsRead = (c: Correction): boolean => !!accountIn(c.now.reading) && accountIn(c.now.reading) === accountIn(c.first.reading);

/**
 * A reading as its account can be checked: in a currency nothing can be paid in, or with none, the checks say nothing of
 * the account, and what is not checked is not cleared. Then the currency the invoice has now is taken.
 */
const checkable = (c: Correction, r: ApReading): ApReading => (payableAccount(r) ? r : { ...r, currency: c.now.reading.currency });

/** What was first read, for the checks: as it was read, and once more where its account could not be checked then. */
export function firstRead(c: Correction): ApReading[] {
  if (c.unread) return [];
  const r = checkable(c, c.first.reading);
  return r.currency === c.first.reading.currency ? [c.first.reading] : [c.first.reading, r];
}

/**
 * Every earlier version a person made of it that asked for the very account it asks for now: what the checks said of the
 * account then is not over because the name above it, the currency or any other field was typed again (withCorrection,
 * `typed`). Each version is checked, none left out for looking like another: a field that seems not to matter here may
 * decide a check. Only under the supplier the document itself gave with that account does what was typed in between not
 * count: it stands as it was read, and is checked as such.
 */
export function typedWithThisAccount(c: Correction): ApReading[] {
  const account = accountIn(c.now.reading);
  if (!account || (asksAsRead(c) && c.now.reading.vendor === c.first.reading.vendor)) return [];
  const versions = c.between.map((k) => k.reading).filter((r) => accountIn(r) === account).flatMap((r) => [r, checkable(c, r)]);
  return [...new Map(versions.map((r) => [JSON.stringify(r), r])).values()];
}

/**
 * What the checks add to a corrected invoice's own findings. `before`: code's checks on the values first read (none for
 * a document nobody could read). A copy stays a copy under another number: with the same total as the invoice it was
 * read as it stays blocked, with another a person looks. An account a person typed is a changed account: on hold until
 * that supplier has it on file, by the supplier's own approval and call-back. And an account that was wrong for the
 * supplier first read stays wrong whichever field was corrected: another supplier's name over it is what a fraud would
 * type. Only a name that was wrong may end, since its account is then compared with the file under the right name.
 * `typed`: code's checks on what people made of it earlier with the account it has now (typedWithThisAccount): an account
 * that was blocked stays blocked while it is the one to be paid; typing the account on file ends it. For the account the
 * document itself asks for, a version counts unless it was only the name of the supplier it has now, typed wrong.
 *
 * Not done yet: a first-read copy names the invoice it is of (`of`), not always the pair a person can clear (`twin_of`);
 * the words an agent held it for before the correction are in the audit log only.
 */
export function withCorrection(db: DB, inv: ApInvoiceRow, c: Correction, findings: readonly Finding[], before: readonly Finding[], typed: readonly Finding[] = []): Finding[] {
  const out = [...findings];
  const has = (f: Finding) => out.some((x) => x.code === f.code && (x.of ?? x.twin_of) === (f.of ?? f.twin_of));
  for (const f of before) {
    if (!STAYS.has(f.code) || has(f)) continue;
    const other = f.code === "duplicate" && f.of ? apInvoice(db, f.of) : null;
    const { twin_of, ...rest } = f;
    if (f.code === "duplicate" && other && other.total !== inv.total) {
      if (!out.some((x) => x.of === f.of && x.code === "possible_duplicate")) out.push({ ...rest, code: "possible_duplicate", level: "review", detail: `as it was first read, this is ${other.id}, invoice ${other.invoice_no} from ${other.vendor}: a person checks that it is another invoice` });
    } else out.push({ ...rest, ...(twin_of ? { twin_of } : {}), detail: `as it was first read: ${f.detail}` });
  }
  // Told once where the corrected values say the very same.
  for (const f of before) if (aboutAccount(f) && !out.some((x) => x.code === f.code && x.detail === f.detail)) out.push({ ...f, detail: `as it was first read: ${f.detail}` });
  const account = payableAccount(inv.reading), sha = account ? accountMark(db, ibanSha(account)) : null;
  const onFile = !!sha && suppliersOnFile(db).some((s) => s.iban_sha256 === sha && sameName(s.name, inv.vendor));
  const read = asksAsRead(c);
  for (const f of typed) {
    if (read && f.signals?.some((x) => x.code === "lookalike_vendor" && !!x.on_file && sameName(x.on_file, inv.vendor)) && !f.signals.some((x) => x.code === "bank_details_changed")) continue;
    // A name typed wrong over the supplier's own account on file was only a wrong name.
    if (!aboutAccount(f) && (onFile || (f.code !== "possible_fraud" && f.code !== "payee_blocked"))) continue;
    if (!out.some((x) => x.code === f.code && x.level === f.level)) out.push({ ...f, detail: `as a person typed it before, with this account: ${f.detail}` });
  }
  if (c.changed.includes("iban")) {
    // The account the document itself asks for is still in the document: what was wrong with it is not over because another was typed.
    for (const f of before) if (f.code === "possible_fraud" && !out.some((x) => x.code === "possible_fraud")) out.push({ ...f, detail: `as it was first read: ${f.detail}` });
    const had = c.first.reading.iban || c.first.reading.account_number;
    out.push({ code: "bank_details_changed", level: onFile ? "warn" : "wait", detail: `a person typed the account ending ${inv.reading.iban.slice(-4)}${had ? ` over the one read, ending ${had.slice(-4)}${endsAlike(had, inv.reading.iban) ? DIFFERS_EARLIER : ""}` : ", where none was read"}${onFile ? "; it is this supplier's account on file" : ": a changed account. A person calls the supplier back on a number already on file, and the CFO approves the account, before anything is paid"}` });
  }
  if (inv.doc_kind === "credit_note" && !out.some((x) => x.code === "credit_note")) out.push({ code: "credit_note", level: "review", detail: "a credit note: nothing is paid; a person sets it against this supplier's next invoice" });
  out.push(correctedFinding(c));
  return out;
}
