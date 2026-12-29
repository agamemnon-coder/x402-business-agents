// Out-of-band verification of bank-detail changes (docs/security/fraud-defense.md, "1. The call-back"). The classic
// supplier fraud, now written by a model in the supplier's voice: an invoice or an email says the bank details changed,
// and the same message carries a phone number "for questions". A call to that number reaches the fraudster. So a new
// payee account, or a payee's changed account, is verified on a channel the change did not arrive on:
//
//   1. a call-back task for a person, with a contact from the supplier master data as it stood BEFORE the change was
//      requested (supplier_contacts, added by a person, never by an agent, never from an invoice or an email). A contact
//      added after the request, one whose source is the document the change came with, or one whose number or address
//      appears in that document's text is refused: it may be the fraudster's;
//      Since 22 Dec 2026 only a phone number confirms: whoever took over the mailbox answers its mail. An e-mail may
//      bring a "no" or no answer. A supplier with no number from before the change is held until a person puts one they
//      found themselves on file (addFoundPhone). One the bill or its mail prints too (./printedContacts.ts) counts only
//      when they say, asked a second time, that they found it elsewhere. Since 24 Dec 2026 the "yes" is, for every
//      number, someone else's than whose word put it on file, where the company has someone else who could call
//      (finderRefusal);
//   2. the person calls, and records the outcome with their passkey: one of a fixed set of reason codes, no free text.
//      The passkey signs SHA-256("purser/callback/v1" || outcome_sha256), where outcome_sha256 is SHA-256 of the
//      canonical statement (the task, the supplier, the account's hash, the contact's hash, the code, the time). Under
//      its own tag, so no approval, confirmation or sign-in assertion is ever a call-back, and no call-back an approval;
//   3. until a CONFIRMED outcome stands, the execution guard (src/policy/approvals.ts beginExecution) refuses every
//      payment to that account, at any amount, re-verifying the stored assertion over the recomputed statement with
//      the passkey as enrolled (and still active). A DENIED outcome holds the account whatever the policy says.
//
// payee.callback_verify ("on") turns the hold on; off loosens (src/policy/fraudDefenseRule.ts). On by default for a real
// company (Purser Cloud's default, src/policy/companyDefaults.ts), off for the public demo (X-PLAN-062). It pairs
// with the micro-verification (src/policy/payeeCooling.ts): the same call on the same known contact is where the payee
// reads back the one-cent code, and the cooling-off still applies on its own terms. Nothing here approves anything.

import { practicePayee } from "./testSupplier.js";
import { INVOICES_STAY } from "../lib/personSearch.js";
import { accountMark, plainAccountSha, storeAccount } from "../db/accountMark.js";
import { isAccountFingerprint } from "../lib/accountForm.js";
import { DocUnopenable } from "../db/ledgerSeal.js";
import { openColumn } from "../db/sealedColumns.js";
import { createHash } from "node:crypto";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { z } from "zod";
import { audit, type Actor } from "../audit/log.js";
import { readTranscription } from "../db/ledgerSeal.js";
import type { DB } from "../db/open.js";
import { ibanSha } from "../agents/invoice.js";
import { personName } from "../lib/personName.js";
import { passkeyById } from "../passkey/ledger.js";
import { stoppedModelRefusal } from "../passkey/modelStatus.js";
import { sealRefusal } from "../passkey/seal.js";
import { assertionSha256, verifyStoredSignature } from "../passkey/storedSignature.js";
import { BATCH_KIND } from "./batchLines.js";
import { CALLBACK_KEY } from "./fraudDefenseRule.js";
import { paymentOf, PAYMENT_KINDS } from "./paymentOf.js";
import { onlyPrinted, prints, printedWith, withoutPrinted, type OnBill, type Printed } from "./printedContacts.js";
import { sameSigner, signerOf, type Signer } from "./samePeople.js";

export { CALLBACK_KEY };
export const CALLBACK_TAG = "purser/callback/v1";
/** How every refusal for want of a call-back begins. */
export const CALLBACK_REFUSED = "call-back";
/** How long a statement handed out to be signed stays good, and how far a recorded time may be from Purser's clock. */
export const STATEMENT_TTL_MS = 15 * 60_000;

/** Where a contact in the master data came from: a person's own records, never the document that asks for a change. */
export const CONTACT_SOURCES = ["master_data", "contract", "onboarding_call", "prior_correspondence"] as const;
/**
 * The outcomes a person may record, and only these (no free text: a model's words never reach the record as a reason).
 * Only CONFIRMED_ON_KNOWN_CONTACT lifts the hold, and only a phone call may bring it; NO_ANSWER leaves it as it is; the rest close the task as failed.
 */
export const CALLBACK_OUTCOMES = ["CONFIRMED_ON_KNOWN_CONTACT", "NO_ANSWER", "DENIED_BY_SUPPLIER", "DETAILS_DIFFER", "CONTACT_UNREACHABLE"] as const;
export type CallbackOutcome = (typeof CALLBACK_OUTCOMES)[number];

export const CALLBACK_TABLES = `
CREATE TABLE IF NOT EXISTS supplier_contacts (
  contact_id TEXT PRIMARY KEY,
  vendor TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('phone', 'email')),
  value TEXT NOT NULL,
  value_norm TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('master_data', 'contract', 'onboarding_call', 'prior_correspondence')),
  source_ref TEXT,
  added_by TEXT NOT NULL,
  added_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'RETIRED'))
);
CREATE TABLE IF NOT EXISTS callback_tasks (
  task_id TEXT PRIMARY KEY,
  vendor TEXT NOT NULL,
  account_sha256 TEXT NOT NULL,
  account_last4 TEXT NOT NULL,
  change_ref TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  contact_id TEXT NOT NULL REFERENCES supplier_contacts(contact_id),
  opened_by TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'CONFIRMED', 'FAILED')),
  outcome TEXT,
  recorded_at TEXT,
  outcome_sha256 TEXT,
  credential_id TEXT,
  person TEXT,
  assertion_sha256 TEXT UNIQUE,
  assertion_json TEXT
);
CREATE INDEX IF NOT EXISTS callback_tasks_account ON callback_tasks (vendor, account_sha256);
CREATE TABLE IF NOT EXISTS callback_restarts (
  vendor TEXT NOT NULL,
  account_sha256 TEXT NOT NULL,
  at TEXT NOT NULL,
  contact_id TEXT NOT NULL REFERENCES supplier_contacts(contact_id),
  finder TEXT,
  PRIMARY KEY (vendor, account_sha256, at)
);`;
export function ensureCallbackTables(db: DB): void { db.exec(CALLBACK_TABLES); }

export interface ContactRow { contact_id: string; vendor: string; kind: "phone" | "email"; value: string; value_norm: string; source: string; source_ref: string | null; added_by: string; added_at: string; status: string }
export interface CallbackTask {
  task_id: string; vendor: string; account_sha256: string; account_last4: string; change_ref: string; requested_at: string; contact_id: string;
  opened_by: string; opened_at: string; status: "OPEN" | "CONFIRMED" | "FAILED"; outcome: CallbackOutcome | null; recorded_at: string | null;
  outcome_sha256: string | null; credential_id: string | null; person: string | null; assertion_sha256: string | null; assertion_json: string | null;
}

/** Why nothing but a call confirms an account, as every refusal says it. */
const CALL_THEM = "an e-mail never confirms a bank account: call the supplier on a phone number from before the change. An e-mail can come from the fraudster";
/** The outcomes that may be recorded for a contact: an e-mail may bring a "no" or no answer, never a "yes" (22 Dec 2026). */
export const outcomesFor = (kind: ContactRow["kind"] | undefined): CallbackOutcome[] => CALLBACK_OUTCOMES.filter((o) => kind === "phone" || o !== "CONFIRMED_ON_KNOWN_CONTACT");

const HEX64 = /^[0-9a-f]{64}$/;
const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const setting = (db: DB, key: string): string => {
  try { return (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? ""; } catch { return ""; }
};
export const callbackOn = (db: DB): boolean => setting(db, CALLBACK_KEY) === "on";

/** A phone number as its digits (the last nine, so +49 30 … and 030 … are one number); an address in lower case. */
export function normaliseContact(kind: "phone" | "email", value: string): string {
  if (kind === "email") return value.trim().toLowerCase();
  const digits = value.replace(/\D/g, "");
  return digits.slice(-9);
}

/**
 * A phone number's whole digits where its country is written (+31 … or 0031 …), or null where it is not (0113 …).
 * Two numbers that share their last nine digits are one person's only when neither names a country or both name the
 * same one (review a6246, 22 Dec): +31 113 555 0142 and +32 113 555 0142 are two people; +31 (0)113 555 0142 is the
 * first of them.
 */
export function wholeNumber(value: string): string | null {
  // "+31 (0)113 …" is "+31 113 …": the trunk zero written in brackets after the country code is not dialled.
  const v = value.trim().replace(/^(\+|00)\s*(\d{1,3})\s*\(\s*0\s*\)/, "$1$2");
  if (v.startsWith("+")) return v.replace(/\D/g, "");
  if (v.startsWith("00")) return v.replace(/\D/g, "").slice(2);
  return null;
}
const samePerson = (a: Pick<ContactRow, "kind" | "value">, b: Pick<ContactRow, "kind" | "value">): boolean => {
  if (a.kind !== "phone") return true;
  const x = wholeNumber(a.value), y = wholeNumber(b.value);
  return x === null || y === null || x === y;
};

/** Whether a document's text carries this contact: the phone's digits in any spacing, or the address. */
export function textCarries(text: string, c: Pick<ContactRow, "kind" | "value_norm">): boolean {
  if (!text || !c.value_norm) return false;
  if (c.kind === "email") return text.toLowerCase().includes(c.value_norm);
  return text.replace(/\D/g, "").includes(c.value_norm);
}

// --- the master data -----------------------------------------------------------------------------------------------

const ContactSchema = z.object({
  vendor: z.string().trim().min(2).max(200),
  kind: z.enum(["phone", "email"]),
  value: z.string().trim().min(5).max(200),
  source: z.enum(CONTACT_SOURCES),
  sourceRef: z.string().trim().max(120).nullable().default(null),
}).superRefine((c, ctx) => {
  if (c.kind === "phone" && !/^\+?[0-9 ()./-]{6,30}$/.test(c.value)) ctx.addIssue({ code: "custom", message: "not a phone number" });
  if (c.kind === "email" && !/^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i.test(c.value)) ctx.addIssue({ code: "custom", message: "not an email address" });
});

/**
 * Adds a contact to a supplier's master data. Only a person does this, from the company's own records (a contract, the
 * onboarding call, earlier correspondence): an agent, a tool or a model never does, since the text it reads is the
 * supplier's (or the fraudster's). The source is one of fixed codes; "invoice" and "email" are not among them.
 * `by`: the signed-in person's id where Purser Cloud names them (cloud/src/engine/routes.ts), in the audit row.
 */
export function addSupplierContact(db: DB, input: unknown, actor: Actor, now = new Date(), by?: string): ContactRow {
  ensureCallbackTables(db);
  if (actor !== "human") {
    audit(db, "system", "callback.refused", "supplier_contacts", { actor: String(actor).slice(0, 40), why: "only a person adds a supplier contact" }, now);
    throw new Error(`only a person adds a contact to the supplier master data; ${String(actor)} cannot`);
  }
  const c = ContactSchema.parse(input);
  const n = (db.prepare("SELECT COUNT(*) AS n FROM supplier_contacts").get() as { n: number }).n;
  const row: ContactRow = { contact_id: `K-${String(n + 1).padStart(4, "0")}`, vendor: c.vendor, kind: c.kind, value: c.value, value_norm: normaliseContact(c.kind, c.value), source: c.source, source_ref: c.sourceRef, added_by: "human", added_at: now.toISOString(), status: "ACTIVE" };
  db.transaction(() => {
    db.prepare("INSERT INTO supplier_contacts (contact_id, vendor, kind, value, value_norm, source, source_ref, added_by, added_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')")
      .run(row.contact_id, row.vendor, row.kind, row.value, row.value_norm, row.source, row.source_ref, row.added_by, row.added_at);
    // The contact's value is not logged: its hash and kind are enough to show which one was used.
    audit(db, "human", "callback.contact_added", row.contact_id, { vendor: row.vendor, kind: row.kind, source: row.source, value_sha256: sha256(row.value_norm), ...(by ? { by: by.slice(0, 120) } : {}) }, now);
  }).immediate();
  return row;
}

// --- the task ------------------------------------------------------------------------------------------------------

/** What a change is, for its call-back: whose, which account, when it was requested, and what it arrived with. */
export interface ChangeToVerify {
  vendor: string;
  accountSha256: string;
  accountLast4: string;
  /** The change's own id (a payee change B-…, or a payee_add proposal P-…). */
  changeRef: string;
  /** When the change was requested: the master data counts as it stood before this. */
  requestedAt: string;
  /** The document or message the change came with (an invoice number, AP-…, or a document hash), or null. */
  source: string | null;
  /** The text it came with that has no arrival time of its own (a bill read outside the inbox): what it names is never a known contact. An inbox document's text is in `printed`, with its time. */
  arrivedWith: string;
  /** What the documents that carry this account print (./printedContacts.ts): a number copied from one is not a known one. */
  printed?: Printed[];
  /** A supplier with no account before this one. */
  newSupplier?: boolean;
  /** Set once a person put a number they found themselves on file (addFoundPhone): when the change was first requested, and those numbers. `requestedAt` is then the latest of them. */
  found?: { askedAt: string; contacts: string[] };
}

const rowsOf = (db: DB, sql: string, ...a: unknown[]): Record<string, string | null>[] => { try { return db.prepare(sql).all(...a) as Record<string, string | null>[]; } catch { return []; } };
/** What was read of a bill outside the inbox: kept with no time of arrival. */
const extractedText = (db: DB, source: string | null): string => (source ? rowsOf(db, "SELECT invoice_no, extracted_json FROM invoices WHERE invoice_no = ? OR doc_sha256 = ?", source, source).map((r) => (r.extracted_json ? openColumn(db, "invoices.extracted_json", r.invoice_no!, r.extracted_json) : "")).join("\n") : "");

/** The text Purser holds of the document a change came with: the invoice's reading, findings and scan transcription, or its extraction. */
export function textOfSource(db: DB, source: string | null): string {
  if (!source) return "";
  const parts: string[] = [];
  const q = (sql: string, ...a: unknown[]) => rowsOf(db, sql, ...a);
  for (const r of q("SELECT id, reading_json, findings_json, review_note FROM ap_invoices WHERE id = ? OR invoice_no = ? OR doc_sha256 = ?", source, source, source)) parts.push(r.reading_json ? openColumn(db, "ap_invoices.reading_json", r.id!, r.reading_json) : "", r.findings_json ?? "", r.review_note ?? "");
  // Round 7: a scan's transcription too (the text of its pages, as Purser read them), where one is kept.
  // Kept encrypted and it does not open: it throws, and the change is not verified (a contact named in it could not be seen).
  for (const r of q("SELECT s.doc_sha256, s.transcription FROM ap_scan_readings s JOIN ap_invoices i ON i.id = s.invoice_id WHERE i.id = ? OR i.invoice_no = ? OR i.doc_sha256 = ?", source, source, source)) parts.push(readTranscription(db, { doc_sha256: r.doc_sha256 ?? "", transcription: r.transcription ?? null }) ?? "");
  parts.push(extractedText(db, source));
  for (const r of q("SELECT meta_json FROM ap_documents WHERE sha256 = ?", source)) parts.push(withoutPrinted(r.meta_json ?? null));
  return parts.join("\n");
}

/** A payee change (src/policy/payeeChange.ts) as a change to verify. */
export function changeOfPayeeChange(db: DB, changeId: string): ChangeToVerify {
  const r = db.prepare("SELECT vendor, new_iban, source, created_at FROM payee_changes WHERE change_id = ?").get(changeId) as { vendor: string; new_iban: string; source: string | null; created_at: string } | undefined;
  if (!r) throw new Error(`no payee change ${changeId}`);
  const iban = openColumn(db, "payee_changes.new_iban", changeId, r.new_iban);
  return changeToVerify(db, { vendor: r.vendor, accountSha256: ibanSha(iban), accountLast4: iban.slice(-4), changeRef: changeId, requestedAt: r.created_at, source: r.source });
}

/** A change with what Purser holds of it: its text, what its documents print, and the numbers a person found for it since. */
export function changeToVerify(db: DB, c: Omit<ChangeToVerify, "arrivedWith" | "printed" | "found">): ChangeToVerify {
  let again: { at: string; contact_id: string }[] = [];
  const account = accountMark(db, c.accountSha256);
  try { again = db.prepare("SELECT at, contact_id FROM callback_restarts WHERE vendor = ? AND account_sha256 = ? AND at > ? ORDER BY at").all(c.vendor, account, c.requestedAt) as typeof again; } catch { /* no number was ever put on file this way */ }
  return {
    // 22 Dec 2026 (the review): a scan's transcription and an inbox bill's reading are printed texts like its page, so a
    // number on file before they came stays the supplier's own.
    ...c, arrivedWith: extractedText(db, c.source), printed: printedWith(db, c),
    ...(again.length ? { requestedAt: again.at(-1)!.at, found: { askedAt: c.requestedAt, contacts: again.map((r) => r.contact_id) } } : {}),
  };
}

/** Why this contact may not be used to verify this change, or null. */
export function contactRefusal(c: ContactRow, change: ChangeToVerify): string | null {
  if (c.vendor !== change.vendor) return `contact ${c.contact_id} is ${c.vendor}'s, not ${change.vendor}'s`;
  if (c.status !== "ACTIVE") return `contact ${c.contact_id} is retired`;
  const asked = change.found?.askedAt ?? change.requestedAt;
  if (Date.parse(c.added_at) >= Date.parse(asked) && !change.found?.contacts.includes(c.contact_id)) return `contact ${c.contact_id} was added at ${c.added_at}, after the change was requested (${asked}): only the master data as it stood before the change counts`;
  if (change.source && c.source_ref && c.source_ref.trim().toLowerCase() === change.source.trim().toLowerCase()) return `contact ${c.contact_id} was taken from ${change.source}, the document the change came with`;
  if (textCarries(change.arrivedWith, c)) return `contact ${c.contact_id} appears in the document the change came with (${change.source ?? "its text"}): a number or address from the same invoice or email may be the fraudster's`;
  // 22 Dec 2026: put on file after a document with this account came, and printed on it. A new supplier's own number is
  // often on its first bill too: there it counts when the record says where else it was found. A supplier already on file
  // prints its own number on its bills as well: there it counts only as one an owner found for this very account and was
  // asked about twice (addFoundPhone), an earlier bill being such a place.
  const on = onTheBill(c, change);
  if (!on || (c.source_ref && !namesTheBill(c.source_ref, change.newSupplier === true) && (change.newSupplier || change.found?.contacts.includes(c.contact_id)))) return null;
  if (on.how === "unread") return `Purser could not read ${on.id}, so whether it prints contact ${c.contact_id}, put on file after it came, is not known: a person calls the supplier on a contact from before it, or one found somewhere else than on this bill or in an e-mail`;
  if (on.how === "unknown") return `${on.id} holds more numbers than Purser can check, so whether it prints contact ${c.contact_id}, put on file after it came, is not known: a person calls the supplier on a contact from before it`;
  return `contact ${c.contact_id} is printed on ${on.id} or in the mail it came with, and was put on file after that: a number from the bill reaches whoever wrote the bill; say where else you found it, not on ${change.newSupplier ? "the" : "this"} invoice or in an e-mail`;
}

/** The first document with this account that came before the contact was put on file and prints it, or may. */
function onTheBill(c: ContactRow, change: ChangeToVerify): { id: string; how: OnBill } | null {
  for (const p of change.printed ?? []) {
    const how = Date.parse(c.added_at) >= Date.parse(p.at) ? prints(p, c) : null;
    if (how) return { id: p.id, how };
  }
  return null;
}
/**
 * The bill this contact is also printed on, for whoever calls it (22 Dec 2026): a supplier's own number often is, and
 * a thief's bill prints the thief's. Null for one on file before the bill came, and for one no bill prints. A bill Purser could not read counts as one that may.
 */
export const printedOn = (c: ContactRow, change: ChangeToVerify): string | null => onTheBill(c, change)?.id ?? null;

/**
 * The bill with this account that came before the contact was put on file (24 Dec 2026), or null. For a new supplier the
 * change is its filing, after the bill, so a number added in between still counts: whoever calls is told. Not for a
 * number a person found for this very account: its own step asks where it was found.
 */
export const addedAfter = (c: ContactRow, change: ChangeToVerify): string | null =>
  change.found?.contacts.includes(c.contact_id) ? null : (change.printed ?? []).find((p) => Date.parse(c.added_at) >= Date.parse(p.at))?.id ?? null;

/** Words for a mail, and for a bill, in the languages Purser reads; and for one of an earlier time. */
const A_MAIL = /\b(?:e-?mails?|mails?|mailtje|courriels?|mel)\b/;
const A_BILL = /\b(?:invoices?|bills?|factu(?:ur|ren)|facturen|notas?|rekening(?:en)?|rechnung(?:en)?|factures?)\b/;
const EARLIER = /\b(?:earlier|older|old|previous|prior|eerdere?|oude?|vorige|vroegere|fruhere[nrs]?|alte[nrs]?|vorherige[nrs]?|anciennes?|precedentes?|anterieures?)\b/;
/**
 * Whether the place a number was found is the bill, or a mail (22 Dec 2026, the review): that is no other place. An
 * earlier bill is one for a supplier on file before (`earlierToo` false); a new one has none, and a mail never is.
 */
export function namesTheBill(where: string, earlierToo = true): boolean {
  const s = where.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();
  return A_MAIL.test(s) || (A_BILL.test(s) && (earlierToo || !EARLIER.test(s)));
}

/** The supplier's contacts, a phone number first, then the oldest first. */
const contactsFor = (db: DB, vendor: string): ContactRow[] => db.prepare("SELECT * FROM supplier_contacts WHERE vendor = ? ORDER BY kind = 'phone' DESC, added_at, contact_id").all(vendor) as ContactRow[];

/**
 * The contacts a person called for this very account and could not reach: a closed task whose signed outcome says so and
 * still verifies, as a confirmation does. A row that does not verify changes nothing (the contact stays the one to call).
 */
export function unreachableFor(db: DB, vendor: string, accountSha256: string): Set<string> {
  return new Set(tasksOf(db, vendor, accountSha256).filter((t) => t.status === "FAILED" && t.outcome === "CONTACT_UNREACHABLE" && storedProblem(db, t) === null).map((t) => t.contact_id));
}

/**
 * The phone number to call for this account, or null: the one a person found last, then those from before the change,
 * the oldest first. One that a signed call for this account could not reach is passed over (22 Dec 2026, the review): a
 * wrong or dead number never stands in the way of a right one.
 */
export function phoneFor(db: DB, change: ChangeToVerify): ContactRow | null {
  const dead = unreachableFor(db, change.vendor, change.accountSha256), found = change.found?.contacts ?? [];
  return contactsFor(db, change.vendor).filter((c) => c.kind === "phone" && !dead.has(c.contact_id) && contactRefusal(c, change) === null)
    .sort((a, b) => found.indexOf(b.contact_id) - found.indexOf(a.contact_id))[0] ?? null;
}

/** A refusal a person can answer: the number is on the supplier's own bill too, and they say they found it elsewhere. */
export class PrintedOnBill extends Error {
  readonly code = "printed_on_bill" as const;
  constructor(readonly printed_on: string, readonly how: OnBill = "yes") {
    super(`${how === "unread" ? `Purser could not read ${printed_on}, so this number may be printed on it` : how === "yes" ? `this number is also printed on ${printed_on} or in the mail it came with` : `${printed_on} holds more numbers than Purser can check, so this number may be printed on it too`}. A thief's bill prints the thief's number: put it on file only if you found it somewhere else yourself`);
    this.name = "PrintedOnBill";
  }
}

/**
 * A phone number a person found themselves for a supplier with none on file from before the change (22 Dec 2026): put on
 * file with where it was found, and the account's check starts again from there, so this one number counts and no other
 * put on file since. A second one may follow when the first turns out wrong. Refused while a number from before the
 * change is there to call (until a signed call to it for this account ended in CONTACT_UNREACHABLE), for a place that is
 * the bill or a mail, and for an account the supplier denied. A supplier's own number is often on its bill too: the person
 * is told so first (PrintedOnBill), and it is taken only when they say again that they found it elsewhere (`printed`). It
 * confirms nothing: the call, signed with a passkey, still has to be made, and for a supplier already on file by someone
 * else where there is one (finderRefusal).
 */
export function addFoundPhone(db: DB, change: ChangeToVerify, input: { value: string; where: string; printed?: boolean }, actor: Actor, now = new Date(), by?: string): ContactRow {
  ensureCallbackTables(db);
  const refuse: (why: string, e?: Error) => never = (why, e) => {
    audit(db, "system", "callback.refused", change.changeRef, { why: why.slice(0, 300), ...(by ? { by: by.slice(0, 120) } : {}) }, now);
    throw e ?? new Error(why);
  };
  if (actor !== "human") refuse(`only a person puts a number they found on file; ${String(actor).slice(0, 40)} cannot`);
  const where = z.string().trim().min(3, "say where you found the number").max(120).parse(input.where);
  const asked = change.found?.askedAt ?? change.requestedAt;
  const before: ChangeToVerify = { ...change, requestedAt: asked, found: undefined };
  const known = phoneFor(db, before);
  if (known) refuse(`${known.contact_id} is a phone number of ${change.vendor} from before the change: call that one`);
  if (recordedDenial(db, change.vendor, change.accountSha256)) refuse(`${change.vendor} said on a known contact that this account is not theirs: nothing is paid to it`);
  const elsewhere = deniedByAnother(db, change.vendor, change.accountSha256);
  if (elsewhere) refuse(`this account was denied by ${elsewhere.vendor} in call-back ${elsewhere.task_id}: nothing is paid to it under another name`);
  if (change.source && where.toLowerCase().includes(change.source.trim().toLowerCase())) refuse(`a number from ${change.source} may be the fraudster's: find it somewhere else`);
  const trial: ContactRow = { contact_id: "this number", vendor: change.vendor, kind: "phone", value: input.value, value_norm: normaliseContact("phone", input.value), source: "master_data", source_ref: where, added_by: "human", added_at: now.toISOString(), status: "ACTIVE" };
  const why = contactRefusal(trial, { ...change, found: { askedAt: asked, contacts: [trial.contact_id] } });
  if (why) refuse(why);
  if (namesTheBill(where, false)) refuse("a number from the invoice or an e-mail may be the fraudster's: find it somewhere else (an old contract, the company register), and say where");
  const seen = onTheBill(trial, change), on = seen?.id ?? null;
  if (seen && input.printed !== true) { const e = new PrintedOnBill(seen.id, seen.how); refuse(e.message, e); }
  // The numbers from before the change that a signed call could not reach: why another one is taken.
  const dead = unreachableFor(db, change.vendor, change.accountSha256);
  const unreachable = contactsFor(db, change.vendor).filter((c) => c.kind === "phone" && dead.has(c.contact_id) && contactRefusal(c, before) === null).map((c) => c.contact_id);
  return db.transaction(() => {
    const account = storeAccount(db, change.accountSha256);
    const c = addSupplierContact(db, { vendor: change.vendor, kind: "phone", value: input.value, source: "master_data", sourceRef: where }, actor, now, by);
    // Two in one millisecond are two: the later one is a millisecond later, so it is the one called.
    const last = (db.prepare("SELECT MAX(at) AS at FROM callback_restarts WHERE vendor = ? AND account_sha256 = ?").get(change.vendor, account) as { at: string | null }).at;
    const at = new Date(Math.max(now.getTime(), last ? Date.parse(last) : 0) + 1).toISOString();
    // For a supplier already on file, whose bill prints the number: kept whose word it is that it was found elsewhere.
    const finder = on && !change.newSupplier && by ? by : null;
    db.prepare("INSERT INTO callback_restarts (vendor, account_sha256, at, contact_id, finder) VALUES (?, ?, ?, ?, ?)").run(change.vendor, account, at, c.contact_id, finder);
    audit(db, "human", "callback.restarted", change.changeRef, { vendor: change.vendor, account_last4: change.accountLast4, contact_id: c.contact_id, asked_at: asked, at, ...(on ? { printed_on: on } : {}), ...(unreachable.length ? { unreachable: unreachable.join(" ") } : {}), ...(by ? { by: by.slice(0, 120) } : {}) }, now);
    return c;
  }).immediate();
}

/**
 * The account of the person who put this contact on file (24 Dec 2026: every contact's, not only one a bill prints), or
 * null: none on record (the runner's own command names nobody). Read from the audit row its adding wrote in the same
 * transaction, so a contact from before this rule is held to it too.
 */
function finderOf(db: DB, t: { vendor: string; account_sha256: string; contact_id: string }): string | null {
  const added = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'callback.contact_added' AND subject = ? ORDER BY seq DESC LIMIT 1").get(t.contact_id) as { payload_json: string } | undefined;
  try {
    const by = added ? (JSON.parse(added.payload_json) as { by?: unknown }).by : null;
    if (typeof by === "string" && by) return by;
  } catch { /* not readable: the restart's own record below */ }
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'callback_restarts'").get()) return null;
  return (db.prepare("SELECT finder FROM callback_restarts WHERE vendor = ? AND account_sha256 = ? AND contact_id = ?").get(t.vendor, accountMark(db, t.account_sha256), t.contact_id) as { finder: string | null } | undefined)?.finder ?? null;
}
/**
 * That person, where the company had someone else at that moment who could make the call: another account with an active
 * approval passkey, under another name (./samePeople.ts); without `at`, now. Null in a firm of one: there the owner's own call counts.
 * Who joins later changes nothing about a "yes" recorded before.
 */
export function finderWithOthers(db: DB, t: { vendor: string; account_sha256: string; contact_id: string }, at?: string): { is: (credentialId: string) => boolean } | null {
  const finder = finderOf(db, t);
  if (!finder) return null;
  const keys = (db.prepare("SELECT credential_id, label, status, enrolled_at FROM passkeys").all() as { credential_id: string; label: string; status: string; enrolled_at: string }[]).map((k) => ({ ...k, who: signerOf(db, k.credential_id, k.label) }));
  const own = keys.filter((k) => k.who.account === finder);
  const is = (who: Signer) => who.account === null || who.account === finder || own.some((k) => sameSigner(k.who, who));
  if (!keys.some((k) => k.status === "ACTIVE" && (at === undefined || Date.parse(k.enrolled_at) <= Date.parse(at)) && !is(k.who))) return null;
  return { is: (id) => { const k = keys.find((x) => x.credential_id === id); return !k || is(k.who); } };
}
/** Why this key's "yes" does not count for this call, or null: one person's word is not both where the number came from and what was said on it. */
export function finderRefusal(db: DB, t: { vendor: string; account_sha256: string; contact_id: string }, credentialId: string, at: string): string | null {
  return finderWithOthers(db, t, at)?.is(credentialId) ? "the number called was put on file by the same person: someone else in the company calls it and records the yes" : null;
}

const task = (db: DB, id: string): CallbackTask => {
  ensureCallbackTables(db);
  const r = db.prepare("SELECT * FROM callback_tasks WHERE task_id = ?").get(id) as CallbackTask | undefined;
  if (!r) throw new Error(`no call-back task ${id}`);
  return r;
};
export const callbackTask = task;

/**
 * Opens a call-back task for a person. Anyone may open one (it changes nothing); the contact is one from the master
 * data before the change: the one named (refused with the reason when it does not qualify), else the phone number
 * phoneFor gives, else the oldest e-mail address (which can bring a "no", never a "yes").
 * `person`: the signed-in person's id where Purser Cloud names them, in the audit row.
 */
export function openCallbackTask(db: DB, change: ChangeToVerify, by: Actor, now = new Date(), contactId?: string, person?: string): CallbackTask & { contact: Pick<ContactRow, "kind" | "value" | "source"> } {
  ensureCallbackTables(db);
  if (!isAccountFingerprint(change.accountSha256)) throw new Error("the account to verify is named by its SHA-256, or by this ledger's mark of it");
  let chosen: ContactRow | undefined;
  if (contactId) {
    const c = db.prepare("SELECT * FROM supplier_contacts WHERE contact_id = ?").get(contactId) as ContactRow | undefined;
    if (!c) throw new Error(`no contact ${contactId}`);
    const why = contactRefusal(c, change);
    if (why) {
      audit(db, "system", "callback.refused", change.changeRef, { contact_id: c.contact_id, why: why.slice(0, 300) }, now);
      throw new Error(`${why}; no call-back task was opened`);
    }
    chosen = c;
  } else {
    chosen = phoneFor(db, change) ?? contactsFor(db, change.vendor).find((c) => c.kind === "email" && contactRefusal(c, change) === null);
    if (!chosen) {
      const dead = unreachableFor(db, change.vendor, change.accountSha256).size > 0;
      audit(db, "system", "callback.refused", change.changeRef, { why: dead ? "every number on file could not be reached" : "no contact on file from before the change" }, now);
      if (dead) throw new Error(`the number on file for ${change.vendor} could not be reached: find another one yourself and put it on file, or name the number to call it again`);
      throw new Error(`${change.vendor} has no contact in the master data from before ${change.changeRef} was requested that the change did not bring with it; a person adds one from the company's own records (a contract, the onboarding call), never from the invoice or email`);
    }
  }
  const printed = printedOn(chosen, change);
  const n = (db.prepare("SELECT COUNT(*) AS n FROM callback_tasks").get() as { n: number }).n;
  const id = `CB-${String(n + 1).padStart(4, "0")}`;
  db.transaction(() => {
    db.prepare("INSERT INTO callback_tasks (task_id, vendor, account_sha256, account_last4, change_ref, requested_at, contact_id, opened_by, opened_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN')")
      .run(id, change.vendor, storeAccount(db, change.accountSha256), change.accountLast4, change.changeRef, change.requestedAt, chosen!.contact_id, String(by), now.toISOString());
    audit(db, by, "callback.opened", id, { vendor: change.vendor, change_ref: change.changeRef, account_last4: change.accountLast4, contact_id: chosen!.contact_id, ...(printed ? { printed_on: printed } : {}), ...(person ? { by: person.slice(0, 120) } : {}) }, now);
  }).immediate();
  return { ...task(db, id), contact: { kind: chosen.kind, value: chosen.value, source: chosen.source } };
}

// --- a supplier's contact person: their own data, and its erasure (22 Dec 2026, governance) ------------------------

/**
 * A contact person: every row on file with the same number or address (any supplier; a phone number and an e-mail
 * address are separate rows, each exported and erased on its own), the call-backs naming them, and the invoices whose
 * text as Purser read it carries them (`found_in`: the reading, the extraction, a scan's transcription, opened where it
 * is encrypted). Those invoices are bookkeeping: an erasure leaves them (`stays`).
 */
export interface ContactPerson {
  contacts: { contact_id: string; vendor: string; kind: string; value: string; source: string; source_ref: string | null; added_at: string; status: string }[];
  callbacks: { task_id: string; vendor: string; status: string; outcome: string | null; opened_at: string; recorded_at: string | null }[];
  found_in: string[];
  /** True when the look stopped at FOUND_MAX invoices: more may carry the contact. */
  found_stopped: boolean;
  /** Invoices whose encrypted text did not open here: whether they carry the contact is not known. */
  not_opened: string[];
  stays: string[];
}

/** What an erasure leaves of a contact person, said with each export and erasure. */
export const CONTACT_STAYS = [
  INVOICES_STAY.en,
  "The invoices that carry the number or address (found_in): they are bookkeeping, kept as long as the books are kept; the number in them is not erased. The document itself is encrypted with the company's own key; the text read from it (the invoice's reading) is not.",
  "The e-mails that brought invoices: kept as received with the books, encrypted with the company's own key. This look does not open them, so one of them may still name the person as its sender.",
  "The audit row of each contact's addition (callback.contact_added) keeps a plain SHA-256 of the number's last nine digits or of the address: part of the hash chain, and a number that short can be guessed back from its hash.",
  "A verified payee change (payee.change_verified) keeps the sentence the person said on the call, also in the terms an owner signed.",
] as const;

const FOUND_MAX = 200;
/** The invoices whose text carries this contact, and those whose encrypted text did not open. */
function documentsCarrying(db: DB, rows: Pick<ContactRow, "kind" | "value_norm">[]): { found_in: string[]; found_stopped: boolean; not_opened: string[] } {
  const live = rows.filter((r) => !r.value_norm.startsWith("erased:"));
  const found_in: string[] = [], not_opened: string[] = [];
  if (!live.length) return { found_in, found_stopped: false, not_opened };
  let ids: string[] = [];
  try { ids = (db.prepare("SELECT id FROM ap_invoices ORDER BY id").all() as { id: string }[]).map((r) => r.id); } catch { /* no invoices yet */ }
  for (const id of ids) {
    if (found_in.length >= FOUND_MAX) return { found_in, found_stopped: true, not_opened };
    let text: string;
    try { text = textOfSource(db, id); } catch { not_opened.push(id); continue; }
    // What the page and its mail print (24 Dec 2026): textOfSource leaves it out, since a call-back judges it by its own
    // time of arrival. A person who asks where their address stands is told of it all the same.
    const page = rowsOf(db, "SELECT d.meta_json FROM ap_documents d JOIN ap_invoices i ON i.doc_sha256 = d.sha256 WHERE i.id = ?", id).map((r) => onlyPrinted(r.meta_json ?? null));
    if (live.some((r) => textCarries(text, r) || page.some((p) => (r.kind === "email" ? p.addresses.split(" ").includes(r.value_norm) : p.digits.includes(r.value_norm))))) found_in.push(id);
  }
  return { found_in, found_stopped: false, not_opened };
}

export function contactPerson(db: DB, contactId: string): ContactPerson | null {
  ensureCallbackTables(db);
  const c = contactOf(db, contactId);
  if (!c) return null;
  const rows = (db.prepare("SELECT * FROM supplier_contacts WHERE kind = ? AND value_norm = ? ORDER BY added_at, contact_id").all(c.kind, c.value_norm) as ContactRow[])
    .filter((r) => r.contact_id === c.contact_id || samePerson(c, r));
  const ids = rows.map((r) => r.contact_id);
  const tasks = db.prepare(`SELECT task_id, vendor, status, outcome, opened_at, recorded_at FROM callback_tasks WHERE contact_id IN (${ids.map(() => "?").join(", ")}) ORDER BY opened_at, task_id`).all(...ids) as ContactPerson["callbacks"];
  return { contacts: rows.map((r) => ({ contact_id: r.contact_id, vendor: r.vendor, kind: r.kind, value: r.value, source: r.source, source_ref: r.source_ref, added_at: r.added_at, status: r.status })), callbacks: tasks, ...documentsCarrying(db, rows), stays: [...CONTACT_STAYS] };
}

export type ContactErasure = { ok: true; erased: string[]; found_in: string[]; found_stopped: boolean; not_opened: string[]; stays: string[] } | { ok: false; code: "not_found" | "kept" | "which"; reason: string };

/**
 * Erases a contact person: every row with their number or address, in place (the value gone, the row kept retired, so
 * no contact id is ever given again). Refused while a call-back names them: its outcome, signed with a passkey, covers
 * the hash of that number, and the execution guard checks it again before every payment to that account; such a row is
 * kept with the books. Their hash in the audit log (callback.contact_added) is part of the chain and stays, and so do
 * the invoices that carry the number (bookkeeping): the answer names them (found_in) and says what stays.
 */
export function eraseContactPerson(db: DB, contactId: string, by: string, now = new Date()): ContactErasure {
  const p = contactPerson(db, contactId);
  if (!p) return { ok: false, code: "not_found", reason: `no contact ${contactId}` };
  // A number written without its country, on file beside the same digits with two countries: whose it is cannot be
  // told, so nothing is erased until the owner names one (review a6246).
  const countries = [...new Set(p.contacts.map((x) => (x.kind === "phone" && x.value !== "[erased]" ? wholeNumber(x.value) : null)).filter((x): x is string => !!x))];
  if (countries.length > 1) return { ok: false, code: "which", reason: `which one? this number is on file with ${countries.length} countries (${p.contacts.filter((x) => x.value !== "[erased]" && wholeNumber(x.value)).map((x) => x.contact_id).join(", ")}): erase the contact whose country is written, so nothing of another person is erased` };
  if (p.callbacks.length) return { ok: false, code: "kept", reason: `kept: ${p.callbacks.length === 1 ? "a call-back names" : `${p.callbacks.length} call-backs name`} this contact (${p.callbacks.map((t) => t.task_id).join(", ")}); its outcome, signed with a passkey, covers the hash of this number or address and is checked again before every payment to that account, so it is kept with the books` };
  const ids = p.contacts.map((c) => c.contact_id);
  db.transaction(() => {
    for (const id of ids) db.prepare("UPDATE supplier_contacts SET value = '[erased]', value_norm = ?, source_ref = NULL, status = 'RETIRED' WHERE contact_id = ?").run(`erased:${id}`, id);
    audit(db, "human", "callback.contact_erased", ids[0]!, { contacts: ids.join(" "), by: by.slice(0, 120) }, now);
  }).immediate();
  return { ok: true, erased: ids, found_in: p.found_in, found_stopped: p.found_stopped, not_opened: p.not_opened, stays: p.stays };
}

// --- the outcome, signed -------------------------------------------------------------------------------------------

/** The statement a person's passkey signs: canonical JSON, keys sorted, nothing free-form in it. */
export function callbackStatement(t: Pick<CallbackTask, "task_id" | "vendor" | "account_sha256" | "change_ref">, contact: Pick<ContactRow, "contact_id" | "value_norm">, outcome: CallbackOutcome, recordedAt: string): { statement: Record<string, string>; outcome_sha256: string; challenge: string } {
  const statement: Record<string, string> = {
    scheme: CALLBACK_TAG, task_id: t.task_id, vendor: t.vendor, account_sha256: t.account_sha256, change_ref: t.change_ref,
    contact_id: contact.contact_id, contact_sha256: sha256(contact.value_norm), outcome, recorded_at: recordedAt,
  };
  const canonical = JSON.stringify(statement, Object.keys(statement).sort());
  const outcomeSha = sha256(canonical);
  return { statement, outcome_sha256: outcomeSha, challenge: callbackChallenge(outcomeSha) };
}

/** What the passkey signs for an outcome: SHA-256(tag || the statement's 32-byte hash), base64url. */
export function callbackChallenge(outcomeSha256: string): string {
  if (!HEX64.test(outcomeSha256)) throw new Error("an outcome hash is 64 lowercase hex characters");
  return createHash("sha256").update(CALLBACK_TAG).update(Buffer.from(outcomeSha256, "hex")).digest("base64url");
}

const contactOf = (db: DB, id: string) => db.prepare("SELECT * FROM supplier_contacts WHERE contact_id = ?").get(id) as ContactRow | undefined;

/** The statement to sign for this task and outcome now (shown to the person with the contact to call). */
export function statementToSign(db: DB, taskId: string, outcome: CallbackOutcome, now = new Date()): ReturnType<typeof callbackStatement> {
  const t = task(db, taskId);
  const c = contactOf(db, t.contact_id);
  if (!c) throw new Error(`${taskId}'s contact is gone`);
  if (outcome === "CONFIRMED_ON_KNOWN_CONTACT" && c.kind !== "phone") throw new Error(CALL_THEM);
  return callbackStatement({ ...t, account_sha256: plainAccountSha(db, t.account_sha256) }, c, z.enum(CALLBACK_OUTCOMES).parse(outcome), now.toISOString());
}

const AssertionSchema = z.object({
  id: z.string().min(1).max(1024), rawId: z.string().min(1).max(1024), type: z.literal("public-key"),
  response: z.object({ clientDataJSON: z.string().max(8192), authenticatorData: z.string().max(8192), signature: z.string().max(8192), userHandle: z.string().max(1024).optional() }),
  clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
  authenticatorAttachment: z.string().optional(),
});
const RecordSchema = z.object({
  taskId: z.string().regex(/^CB-\d{4,9}$/),
  outcome: z.enum(CALLBACK_OUTCOMES),
  recordedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
  response: AssertionSchema,
}).strict();

/** Why a stored or offered assertion does not stand for this task's outcome, or the person it names. `stored`: it was recorded at `recordedAt`; else it is offered now. */
function assertionProblem(db: DB, t: CallbackTask, outcome: CallbackOutcome, recordedAt: string, response: AuthenticationResponseJSON, live: boolean, stored = false): { problem: string } | { person: string; outcome_sha256: string } {
  const c = contactOf(db, t.contact_id);
  if (!c) return { problem: "the task's contact is gone" };
  if (outcome === "CONFIRMED_ON_KNOWN_CONTACT") {
    // 22 Dec 2026: a "yes" is a phone call's, when it is recorded and again just before every payment, so an older one
    // that came by e-mail no longer counts. The number is told by its digits, which the signature covers, not only by its
    // kind, which it does not.
    if (c.kind !== "phone" || !/^\d{6,9}$/.test(c.value_norm)) return { problem: CALL_THEM };
    if (!(Date.parse(c.added_at) < Date.parse(t.requested_at))) return { problem: "the phone number called was put on file after the change was requested" };
  }
  const pk = passkeyById(db, response.id);
  if (!pk) return { problem: "the outcome was not signed with an enrolled passkey" };
  // Asked when it is recorded and again just before every payment, as all of this is.
  const finder = outcome === "CONFIRMED_ON_KNOWN_CONTACT" ? finderRefusal(db, t, pk.credential_id, recordedAt) : null;
  if (finder) return { problem: finder };
  if (live && pk.status !== "ACTIVE") return { problem: "the passkey that recorded the outcome was revoked" };
  const sealed = sealRefusal(db, pk);
  if (sealed) return { problem: sealed };
  // A key of a model reported unsafe says "yes" to no account; a "no" only ever holds, so it may. What it said before stands (src/passkey/modelStatus.ts).
  const unsafe = outcome === "CONFIRMED_ON_KNOWN_CONTACT" ? stoppedModelRefusal(db, pk.aaguid, stored ? recordedAt : undefined) : null;
  if (unsafe) return { problem: unsafe };
  // What is signed names the account by its plain SHA-256, in every ledger and since the first call-back: the bytes of a
  // recorded one never change. A mark whose hash does not come back exactly leaves the call-back unproven.
  let account: string;
  try { account = plainAccountSha(db, t.account_sha256); } catch (e) {
    if (!(e instanceof DocUnopenable)) throw e;
    return { problem: `the account the outcome was signed for cannot be read now (${e.message})` };
  }
  const s = callbackStatement({ ...t, account_sha256: account }, c, outcome, recordedAt);
  const v = verifyStoredSignature(response, s.outcome_sha256, { credential_id: pk.credential_id, public_key: pk.public_key, rp_id: pk.rp_id, origin: pk.origin }, { exact: s.challenge });
  return v.ok ? { person: personName(pk.label), outcome_sha256: s.outcome_sha256 } : { problem: v.reason };
}

/**
 * A person records the call-back's outcome with their passkey: a fixed code, the time the statement was made for, and
 * the assertion over it. An agent, a tool or a model never records one (refused and recorded); free text is refused by
 * the schema; an assertion over another statement, task or outcome does not verify.
 */
export function recordCallbackOutcome(db: DB, input: unknown, actor: Actor, now = new Date()): CallbackTask {
  ensureCallbackTables(db);
  if (actor !== "human") {
    const id = typeof (input as { taskId?: unknown })?.taskId === "string" ? String((input as { taskId: string }).taskId).slice(0, 20) : "unknown";
    audit(db, "system", "callback.refused", id, { actor: String(actor).slice(0, 40), why: "only a person records a call-back" }, now);
    throw new Error(`only a person records a call-back, with their passkey; ${String(actor)} cannot`);
  }
  const r = RecordSchema.parse(input);
  const response = r.response as unknown as AuthenticationResponseJSON;
  const t = task(db, r.taskId);
  if (t.status !== "OPEN") throw new Error(`${t.task_id} is ${t.status.toLowerCase()}; a recorded outcome is not changed (open a new task)`);
  const age = now.getTime() - Date.parse(r.recordedAt);
  if (age > STATEMENT_TTL_MS || age < -60_000) throw new Error(`the statement was made for ${r.recordedAt}; sign a fresh one`);
  const sha = assertionSha256(response);
  if (db.prepare("SELECT 1 FROM callback_tasks WHERE assertion_sha256 = ?").get(sha)) throw new Error("this assertion was already recorded: a call-back is never replayed");
  const v = assertionProblem(db, t, r.outcome, r.recordedAt, response, true);
  if ("problem" in v) {
    audit(db, "system", "callback.refused", t.task_id, { why: v.problem.slice(0, 300) }, now);
    throw new Error(`call-back outcome refused: ${v.problem}`);
  }
  // NO_ANSWER is an attempt: recorded in the audit log, the task stays open and the hold with it.
  if (r.outcome === "NO_ANSWER") {
    audit(db, "human", "callback.no_answer", t.task_id, { person: v.person, outcome_sha256: v.outcome_sha256, assertion_sha256: sha }, now);
    return task(db, t.task_id);
  }
  const status = r.outcome === "CONFIRMED_ON_KNOWN_CONTACT" ? "CONFIRMED" : "FAILED";
  db.transaction(() => {
    const u = db.prepare("UPDATE callback_tasks SET status = ?, outcome = ?, recorded_at = ?, outcome_sha256 = ?, credential_id = ?, person = ?, assertion_sha256 = ?, assertion_json = ? WHERE task_id = ? AND status = 'OPEN'")
      .run(status, r.outcome, r.recordedAt, v.outcome_sha256, response.id, v.person, sha, JSON.stringify(response), t.task_id);
    if (u.changes !== 1) throw new Error(`${t.task_id} is no longer open`);
    audit(db, "human", status === "CONFIRMED" ? "callback.confirmed" : "callback.failed", t.task_id, { vendor: t.vendor, account_last4: t.account_last4, outcome: r.outcome, person: v.person, outcome_sha256: v.outcome_sha256 }, now);
  }).immediate();
  return task(db, t.task_id);
}

// --- the execution guard -------------------------------------------------------------------------------------------

/** The account a payment's beneficiary is, as a payee change or a new payee recorded it (payee_cooling), or null. */
function accountOf(db: DB, beneficiaryId: string | undefined): { vendor: string; account_sha256: string; account_last4: string } | null {
  if (!beneficiaryId) return null;
  try {
    return (db.prepare("SELECT vendor, account_sha256, account_last4 FROM payee_cooling WHERE beneficiary_id = ?").get(beneficiaryId) as { vendor: string; account_sha256: string; account_last4: string } | undefined) ?? null;
  } catch { return null; }
}

/** The account's call-back tasks, oldest first (none when the tables are not there). */
function tasksOf(db: DB, vendor: string, accountSha256: string): CallbackTask[] {
  const account = accountMark(db, accountSha256);
  try { return db.prepare("SELECT * FROM callback_tasks WHERE vendor = ? AND account_sha256 = ? ORDER BY opened_at, task_id").all(vendor, account) as CallbackTask[]; } catch { return []; }
}

/** The outcomes that close a task as a denial: the supplier said, on its own known contact, that the change is not its. */
const DENIALS: ReadonlySet<string> = new Set(["DENIED_BY_SUPPLIER", "DETAILS_DIFFER"]);

/**
 * The account's recorded denial, or null. Every FAILED task with a denial counts, the first and any later one, and it
 * counts whether or not its assertion still verifies (fail closed: a denial only ever holds, so a key revoked or a
 * person erased since, whose seal no longer matches, never lifts it).
 */
export function recordedDenial(db: DB, vendor: string, accountSha256: string): CallbackTask | null {
  return tasksOf(db, vendor, accountSha256).find((x) => x.status === "FAILED" && !!x.outcome && DENIALS.has(x.outcome)) ?? null;
}

/**
 * The denial of this account by another supplier, or null (24 Dec 2026): a supplier who said on its own known number that
 * an account is not its own named a fraudster's account, whichever name the next request puts on it. Only
 * DENIED_BY_SUPPLIER counts across names; "the details differ" (a typing slip in one supplier's own request) does not.
 * A ledger that never had a call-back has no such table, so nobody was denied; any other failed look-up throws: no
 * account is put on file while nobody knows whether it was denied.
 */
export function deniedByAnother(db: DB, vendor: string, accountSha256: string): CallbackTask | null {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'callback_tasks'").get()) return null;
  return (db.prepare("SELECT * FROM callback_tasks WHERE account_sha256 = ? AND vendor <> ? AND status = 'FAILED' AND outcome = 'DENIED_BY_SUPPLIER' ORDER BY recorded_at, task_id LIMIT 1").get(accountMark(db, accountSha256), vendor) as CallbackTask | undefined) ?? null;
}

/**
 * Whether a CONFIRMED call-back still stands for the account: its stored assertion unchanged, by a passkey enrolled and
 * still active, over the statement recomputed now. `task`: the one that stands; else `problem`: why the first one
 * recorded does not (null: none was recorded).
 */
export function standingConfirmation(db: DB, vendor: string, accountSha256: string): { task: CallbackTask } | { problem: string | null } {
  let problem: string | null = null;
  for (const x of tasksOf(db, vendor, accountSha256).filter((y) => y.status === "CONFIRMED")) {
    const why = storedProblem(db, x);
    if (why === null) return { task: x };
    problem ??= why;
  }
  return { problem };
}

/** Why a closed task's recorded outcome does not stand now, or null: its assertion unchanged, by a key still active, over the statement recomputed. */
function storedProblem(db: DB, x: CallbackTask): string | null {
  let resp: AuthenticationResponseJSON;
  try { resp = JSON.parse(x.assertion_json ?? "") as AuthenticationResponseJSON; } catch { return `${x.task_id}'s stored assertion cannot be read`; }
  if (assertionSha256(resp) !== x.assertion_sha256 || resp.id !== x.credential_id) return `${x.task_id}'s stored assertion was changed`;
  const v = assertionProblem(db, x, x.outcome!, x.recorded_at!, resp, true, true);
  if ("problem" in v) return `${x.task_id}: ${v.problem}`;
  return v.outcome_sha256 === x.outcome_sha256 ? null : `${x.task_id}: the stored outcome hash is not its statement's`;
}

function lineRefusal(db: DB, kind: string, terms: Record<string, unknown>, on: boolean): string | null {
  if (!PAYMENT_KINDS.has(kind)) return null;
  const t = paymentOf(kind, terms);
  if (!t) return null;
  const acct = accountOf(db, t.beneficiary_id);
  if (!acct) return null;
  // A supplier who said on its own known number that it changed nothing: held, whatever the policy and whatever followed.
  const denied = recordedDenial(db, acct.vendor, acct.account_sha256);
  if (denied) return `${CALLBACK_REFUSED}: ${acct.vendor} answered ${denied.outcome} on its known contact (${denied.task_id}) for the account …${acct.account_last4}; nothing is paid to it`;
  if (!on) return null;
  // A practice supplier of a sandbox company (./testSupplier.ts): a published test account, so there is nobody to call.
  if (typeof t.beneficiary_id === "string" && practicePayee(db, t.beneficiary_id)) return null;
  const standing = standingConfirmation(db, acct.vendor, acct.account_sha256);
  if ("task" in standing) return null;
  const problem = standing.problem;
  return `${CALLBACK_REFUSED}: ${acct.vendor}'s account …${acct.account_last4} is new or changed and ${problem ? `no recorded call-back verifies (${problem})` : "has no call-back confirmed on a known contact"}; a person calls the supplier on a contact from before the change and records it with their passkey; nothing is paid before then (an agent or a model cannot record it)`;
}

/** The execution guard's check: a payment, or any line of a batch, to an account whose call-back does not stand. */
export function callbackRefusal(db: DB, terms: Record<string, unknown>): string | null {
  let has: boolean;
  try { has = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'callback_tasks'").get(); } catch { has = false; }
  const on = callbackOn(db);
  if (!on && !has) return null;
  const kind = String(terms.kind ?? "");
  if (kind === BATCH_KIND) {
    const lines = Array.isArray(terms.lines) ? (terms.lines as { kind?: unknown; terms?: Record<string, unknown> }[]) : [];
    for (const l of lines) {
      const why = lineRefusal(db, String(l.kind), { ...(l.terms ?? {}), kind: String(l.kind) }, on);
      if (why) return why;
    }
    return null;
  }
  return lineRefusal(db, kind, terms, on);
}
