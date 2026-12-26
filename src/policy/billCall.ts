// A note of a call about the account on one bill (24 Dec 2026, the pilot's own bills). A bill is held because its account
// is not the one Purser knows. Someone calls the supplier on a number the company already had, and what was said is kept:
// "yes, that is our account", "no, that is not ours", or nobody answered.
//
// It is a note and nothing else. It is not the call-back (./callbackVerify.ts): it stands in a table of its own, a passkey
// signs it under a tag of its own, and nothing that decides a payment reads this file: not the checks, the holds, the
// payees, the approvals or the execution guard (test/cloud-bill-call.test.ts holds each of them to that). So a "yes" said here
// pays nothing, ends no hold and is no step towards either: when the company pays for real, the supplier is called again,
// and that call is the call-back. A "no" is named first on every bill that asks for the same account, whoever sends it.
//
// The number is one of the supplier's contacts on file (supplier_contacts, added by an owner, never from a bill or a mail):
// one from before the first bill of this supplier with this account came, or one put on file since with where else it was
// found, that no bill with this account prints. One that may not be used is not stored for this call (billNumberRefusal). The note keeps the account as its SHA-256 and last four digits, the contact by its id, and no name: who called
// is read from the passkey.
//
// A "no" noted by mistake can be withdrawn by another owner than the one who noted it, with a passkey over a statement of
// its own. The note stays, both are shown, and the "no" is back as soon as the withdrawal's own signature stops standing.

import { createHash } from "node:crypto";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { z } from "zod";
import { apInvoice, type ApInvoiceRow } from "../ap/store.js";
import { ibanSha } from "../agents/invoice.js";
import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { holdWays } from "../lib/holdClear.js";
import { personName } from "../lib/personName.js";
import { passkeyById } from "../passkey/ledger.js";
import { stoppedModelRefusal } from "../passkey/modelStatus.js";
import { sealRefusal } from "../passkey/seal.js";
import { assertionSha256, verifyStoredSignature } from "../passkey/storedSignature.js";
import { contactRefusal, ensureCallbackTables, namesTheBill, normaliseContact, STATEMENT_TTL_MS, type ContactRow } from "./callbackVerify.js";
import { prints, printedWith } from "./printedContacts.js";
import { sameSigner, signerOf } from "./samePeople.js";

export const BILL_CALL_TAG = "purser/bill-call/v1";
export const BILL_CALL_WITHDRAW_TAG = "purser/bill-call-withdraw/v1";
/** What a person may note, and only these: no free text. */
export const BILL_CALL_OUTCOMES = ["THEIRS", "NOT_THEIRS", "NO_ANSWER"] as const;
export type BillCallOutcome = (typeof BILL_CALL_OUTCOMES)[number];

const TABLE = `
CREATE TABLE IF NOT EXISTS bill_calls (
  note_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  invoice_id TEXT NOT NULL,
  doc_sha256 TEXT NOT NULL,
  vendor TEXT NOT NULL,
  account_sha256 TEXT NOT NULL,
  account_last4 TEXT NOT NULL,
  contact_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('THEIRS', 'NOT_THEIRS', 'NO_ANSWER')),
  recorded_at TEXT NOT NULL,
  credential_id TEXT NOT NULL,
  statement_sha256 TEXT NOT NULL,
  assertion_sha256 TEXT NOT NULL UNIQUE,
  signed_sha256 TEXT NOT NULL UNIQUE,
  assertion_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS bill_calls_account ON bill_calls (account_sha256);
CREATE TABLE IF NOT EXISTS bill_call_withdrawals (
  withdrawal_id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  credential_id TEXT NOT NULL,
  statement_sha256 TEXT NOT NULL,
  assertion_sha256 TEXT NOT NULL UNIQUE,
  signed_sha256 TEXT NOT NULL UNIQUE,
  assertion_json TEXT NOT NULL
);`;
export function ensureBillCallTable(db: DB): void { db.exec(TABLE); }

interface Row {
  note_id: string; tenant_id: string; invoice_id: string; doc_sha256: string; vendor: string; account_sha256: string; account_last4: string; contact_id: string;
  outcome: BillCallOutcome; recorded_at: string; credential_id: string; statement_sha256: string; assertion_sha256: string; signed_sha256: string; assertion_json: string;
}
const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const last4 = (iban: string) => iban.replace(/\s+/g, "").slice(-4);
const ibanOf = (inv: ApInvoiceRow): string | null => (typeof inv.reading.iban === "string" && inv.reading.iban.replace(/\s+/g, "").length >= 8 ? inv.reading.iban : null);

/** Why no call can be noted for this bill, or null: only one that is held for its account, with the account read. */
export function billRefusal(inv: ApInvoiceRow): string | null {
  if (inv.status === "paid" || inv.status === "rejected") return `${inv.id} is ${inv.status}: there is nothing left to call about`;
  if (!ibanOf(inv)) return `no bank account was read on ${inv.id}`;
  if (holdWays(inv.findings).next !== "callback") return `${inv.id} is not held for its bank account`;
  return null;
}

interface WithdrawalRow { withdrawal_id: string; note_id: string; recorded_at: string; credential_id: string; statement_sha256: string; assertion_sha256: string; signed_sha256: string; assertion_json: string }

/**
 * Why this number may not be called about this bill, or null. One from before the first bill
 * of this supplier with this account came is the supplier's own, also
 * where the bill prints it. One put on file since counts only with the place it was found, which is no bill and no mail,
 * and never when a bill with this account prints it: that number reaches whoever wrote the bill.
 */
export function billContactRefusal(db: DB, inv: ApInvoiceRow, c: ContactRow): string | null {
  const iban = ibanOf(inv);
  if (!iban) return `no bank account was read on ${inv.id}`;
  if (c.kind !== "phone") return "an e-mail is no call: whoever wrote the bill may answer it";
  const accountSha256 = ibanSha(iban), printed = printedWith(db, { source: inv.id, vendor: inv.vendor, accountSha256 });
  // Measured from the first bill that asked for this account, not from this one: a number put on file between the two came after the account did.
  const first = printed.reduce((x, p) => (Date.parse(p.at) < Date.parse(x.at) ? p : x), { id: inv.id, at: inv.received_at });
  const before = Date.parse(c.added_at) < Date.parse(first.at);
  if (!before) {
    if (!c.source_ref || namesTheBill(c.source_ref, false)) return `contact ${c.contact_id} was put on file after ${first.id} came, without a place it was found other than the bill or a mail`;
    const on = printed.find((p) => prints(p, c));
    if (on) return `contact ${c.contact_id} was put on file after ${first.id} came and is printed on ${on.id} or in its mail, or may be: that number reaches whoever wrote the bill`;
  }
  return contactRefusal(c, {
    vendor: inv.vendor, accountSha256, accountLast4: last4(iban), changeRef: inv.id, requestedAt: first.at, source: inv.id, arrivedWith: "", printed,
    ...(before ? {} : { found: { askedAt: first.at, contacts: [c.contact_id] } }),
  });
}

/** Why a number somebody types for a call about this bill is not put on file, or null: asked before anything is stored. */
export function billNumberRefusal(db: DB, inv: ApInvoiceRow, n: { vendor: string; kind: string; value: string; source_ref: string | null }, now = new Date()): string | null {
  const why = billRefusal(inv);
  if (why) return why;
  if (n.kind !== "phone") return "an e-mail is no call: whoever wrote the bill may answer it";
  return billContactRefusal(db, inv, {
    contact_id: "this number", vendor: n.vendor, kind: "phone", value: n.value, value_norm: normaliseContact("phone", n.value), source: "master_data", source_ref: n.source_ref?.trim() || null, added_by: "human", added_at: now.toISOString(), status: "ACTIVE",
  });
}

/** The numbers that may be called about this bill, those from before it first. */
export function billContacts(db: DB, inv: ApInvoiceRow): ContactRow[] {
  ensureCallbackTables(db);
  return (db.prepare("SELECT * FROM supplier_contacts WHERE vendor = ? AND kind = 'phone' AND status = 'ACTIVE' ORDER BY added_at, contact_id").all(inv.vendor) as ContactRow[])
    .filter((c) => billContactRefusal(db, inv, c) === null);
}

interface Signable { statement: Record<string, string>; statement_sha256: string; challenge: string }
function signable(tag: string, statement: Record<string, string>): Signable {
  const h = sha256(JSON.stringify(statement, Object.keys(statement).sort()));
  return { statement, statement_sha256: h, challenge: createHash("sha256").update(tag).update(Buffer.from(h, "hex")).digest("base64url") };
}

/** The statement a person's passkey signs: canonical JSON, keys sorted, nothing free-form in it. */
export function billCallStatement(b: Pick<Row, "tenant_id" | "invoice_id" | "doc_sha256" | "vendor" | "account_sha256">, c: Pick<ContactRow, "contact_id" | "value_norm">, outcome: BillCallOutcome, recordedAt: string): Signable {
  const statement: Record<string, string> = {
    scheme: BILL_CALL_TAG, tenant_id: b.tenant_id, invoice_id: b.invoice_id, doc_sha256: b.doc_sha256, vendor: b.vendor, account_sha256: b.account_sha256,
    contact_id: c.contact_id, contact_sha256: sha256(c.value_norm), outcome, recorded_at: recordedAt,
  };
  return signable(BILL_CALL_TAG, statement);
}
/** What another owner's passkey signs to withdraw one note: the note by its id and by the hash of what was signed for it. */
export function withdrawStatement(n: Pick<Row, "tenant_id" | "note_id" | "statement_sha256" | "vendor" | "account_sha256">, recordedAt: string): Signable {
  return signable(BILL_CALL_WITHDRAW_TAG, { scheme: BILL_CALL_WITHDRAW_TAG, tenant_id: n.tenant_id, note_id: n.note_id, note_sha256: n.statement_sha256, vendor: n.vendor, account_sha256: n.account_sha256, recorded_at: recordedAt });
}

const billOf = (db: DB, tenant: string, id: string): { inv: ApInvoiceRow; bill: Pick<Row, "tenant_id" | "invoice_id" | "doc_sha256" | "vendor" | "account_sha256"> } => {
  const inv = apInvoice(db, id);
  if (!inv) throw new Error(`no invoice ${id.slice(0, 20)}`);
  const why = billRefusal(inv);
  if (why) throw new Error(why);
  return { inv, bill: { tenant_id: tenant, invoice_id: inv.id, doc_sha256: inv.doc_sha256, vendor: inv.vendor, account_sha256: ibanSha(ibanOf(inv)!) } };
};
const contactOf = (db: DB, id: string) => db.prepare("SELECT * FROM supplier_contacts WHERE contact_id = ?").get(id) as ContactRow | undefined;
const callable = (db: DB, inv: ApInvoiceRow, id: string): ContactRow => {
  ensureCallbackTables(db);
  const c = contactOf(db, id);
  if (!c) throw new Error(`no contact ${id.slice(0, 20)}`);
  const why = billContactRefusal(db, inv, c);
  if (why) throw new Error(why);
  return c;
};

/** What to sign now, for this bill, this number and this outcome. */
export function billCallToSign(db: DB, a: { tenant: string; invoiceId: string; contactId: string; outcome: string }, now = new Date()): Signable {
  const { inv, bill } = billOf(db, a.tenant, a.invoiceId);
  return billCallStatement(bill, callable(db, inv, a.contactId), z.enum(BILL_CALL_OUTCOMES).parse(a.outcome), now.toISOString());
}

const Signed = {
  tenant: z.string().min(1).max(120), invoiceId: z.string().min(1).max(40),
  recordedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
  response: z.object({
    id: z.string().min(1).max(1024), rawId: z.string().min(1).max(1024), type: z.literal("public-key"),
    response: z.object({ clientDataJSON: z.string().max(8192), authenticatorData: z.string().max(8192), signature: z.string().max(8192), userHandle: z.string().max(1024).optional() }),
    clientExtensionResults: z.record(z.string(), z.unknown()).default({}), authenticatorAttachment: z.string().optional(),
  }),
};
const RecordSchema = z.object({ ...Signed, contactId: z.string().regex(/^K-\d{4,9}$/), outcome: z.enum(BILL_CALL_OUTCOMES) }).strict();
const WithdrawSchema = z.object({ ...Signed, noteId: z.string().regex(/^BC-\d{4,9}$/) }).strict();

/** Why this assertion does not stand for this statement, or null: an enrolled passkey, still active, over exactly it. */
function signatureProblem(db: DB, s: Signable, response: AuthenticationResponseJSON): string | null {
  const pk = passkeyById(db, response.id);
  if (!pk) return "the note was not signed with an enrolled passkey";
  if (pk.status !== "ACTIVE") return "the passkey that signed the note was revoked";
  const sealed = sealRefusal(db, pk);
  if (sealed) return sealed;
  const v = verifyStoredSignature(response, s.statement_sha256, { credential_id: pk.credential_id, public_key: pk.public_key, rp_id: pk.rp_id, origin: pk.origin }, { exact: s.challenge });
  return v.ok ? null : v.reason;
}

/** Why this key may not say so now: one of a model reported unsafe notes no "yes" and takes no "no" back (src/passkey/modelStatus.ts). What it signed before stands. */
const unsafeKey = (db: DB, keyId: string): string | null => stoppedModelRefusal(db, passkeyById(db, keyId)?.aaguid);

/**
 * A person notes what the supplier said, with their passkey over the statement recomputed here. An agent, a tool or a
 * model never does. `signed`: SHA-256 of what the ceremony signed (src/engine/callbacks.ts signedSha256), so the same
 * ceremony is never taken twice, however its signature is written. It changes this table and the audit log, nothing else.
 */
export function recordBillCall(db: DB, input: unknown, signed: string, actor: Actor, now = new Date()): string {
  ensureBillCallTable(db);
  if (actor !== "human") {
    audit(db, "system", "bill_call.refused", "bill_calls", { actor: String(actor).slice(0, 40), why: "only a person notes a call" }, now);
    throw new Error(`only a person notes a call, with their passkey; ${String(actor).slice(0, 40)} cannot`);
  }
  const r = RecordSchema.parse(input);
  const response = r.response as unknown as AuthenticationResponseJSON;
  const refuse = (why: string): never => { audit(db, "system", "bill_call.refused", r.invoiceId, { why: why.slice(0, 300) }, now); throw new Error(why); };
  const age = now.getTime() - Date.parse(r.recordedAt);
  if (age > STATEMENT_TTL_MS || age < -60_000) refuse(`the statement was made for ${r.recordedAt}; sign a fresh one`);
  let s: Signable, bill: ReturnType<typeof billOf>;
  try { bill = billOf(db, r.tenant, r.invoiceId); s = billCallStatement(bill.bill, callable(db, bill.inv, r.contactId), r.outcome, r.recordedAt); } catch (e) { return refuse((e as Error).message); }
  const sha = assertionSha256(response);
  if (db.prepare("SELECT 1 FROM bill_calls WHERE assertion_sha256 = ? OR signed_sha256 = ?").get(sha, signed)) refuse("this signature was already used: a note is never written twice with one");
  const problem = signatureProblem(db, s, response) ?? (r.outcome === "THEIRS" ? unsafeKey(db, response.id) : null);
  if (problem) refuse(problem);
  return db.transaction(() => {
    const n = (db.prepare("SELECT COUNT(*) AS n FROM bill_calls").get() as { n: number }).n, id = `BC-${String(n + 1).padStart(4, "0")}`, end = last4(ibanOf(bill.inv)!);
    db.prepare("INSERT INTO bill_calls (note_id, tenant_id, invoice_id, doc_sha256, vendor, account_sha256, account_last4, contact_id, outcome, recorded_at, credential_id, statement_sha256, assertion_sha256, signed_sha256, assertion_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, r.tenant, bill.bill.invoice_id, bill.bill.doc_sha256, bill.bill.vendor, bill.bill.account_sha256, end, r.contactId, r.outcome, r.recordedAt, response.id, s.statement_sha256, sha, signed, JSON.stringify(response));
    audit(db, "human", "bill_call.noted", id, { invoice: r.invoiceId, vendor: bill.bill.vendor, account_last4: end, outcome: r.outcome, contact_id: r.contactId, person: personOf(db, response.id), statement_sha256: s.statement_sha256, assertion_sha256: sha }, now);
    return id;
  }).immediate();
}

const personOf = (db: DB, credentialId: string): string | null => { const pk = passkeyById(db, credentialId); return pk ? personName(pk.label) : null; };
const noteRow = (db: DB, id: string) => db.prepare("SELECT * FROM bill_calls WHERE note_id = ?").get(id) as Row | undefined;

/** The note an owner may withdraw from the page of this bill, or why not: a "no" about the very account the bill asks for, not withdrawn already. */
function withdrawable(db: DB, a: { invoiceId: string; noteId: string }): Row {
  ensureBillCallTable(db);
  const inv = apInvoice(db, a.invoiceId), iban = inv && ibanOf(inv), n = noteRow(db, a.noteId);
  if (!inv) throw new Error(`no invoice ${a.invoiceId.slice(0, 20)}`);
  if (!n || !iban || n.account_sha256 !== ibanSha(iban)) throw new Error(`no note ${a.noteId.slice(0, 20)} about the account on ${inv.id}`);
  if (n.outcome !== "NOT_THEIRS") throw new Error("only a \"this is not our account\" is withdrawn: any other note holds nothing back");
  if (withdrawalOf(db, n)?.stands) throw new Error(`${n.note_id} was withdrawn already`);
  return n;
}
/** Why this key may not withdraw this note, or null: another person's than the one who noted it, and both must be known. */
function ownNote(db: DB, n: Row, credentialId: string, asked = true): string | null {
  const noter = passkeyById(db, n.credential_id), pk = passkeyById(db, credentialId);
  if (!noter || !pk) return "who noted this cannot be told any more, so nobody can show they are someone else";
  // A person erased since keeps no name to compare: they may be the one who asks now. Asked when it is withdrawn only.
  if (asked && [noter, pk].some((k) => k.label === "[erased]")) return "who noted this was erased since, so nobody can show they are someone else";
  return sameSigner(signerOf(db, n.credential_id, noter.label), signerOf(db, credentialId, pk.label)) ? "whoever noted this does not withdraw it: another owner does" : null;
}

/** What to sign now to withdraw this note; `credentialId`: a key of the person who asks, so the noter is told before Face ID. */
export function withdrawToSign(db: DB, a: { invoiceId: string; noteId: string; credentialId: string }, now = new Date()): Signable {
  const n = withdrawable(db, a), why = ownNote(db, n, a.credentialId);
  if (why) throw new Error(why);
  return withdrawStatement(n, now.toISOString());
}

/**
 * Another owner withdraws a "this is not our account" that was noted by mistake, with their passkey over a statement of
 * its own (the caller checks that they are an owner: cloud/src/engine/routes.ts). The note is kept and shown with it. It
 * ends a warning and nothing else: the bill is held as it was, and a denial on a call-back is not a note and stays.
 */
export function recordWithdrawal(db: DB, input: unknown, signed: string, actor: Actor, now = new Date()): string {
  ensureBillCallTable(db);
  if (actor !== "human") {
    audit(db, "system", "bill_call.refused", "bill_call_withdrawals", { actor: String(actor).slice(0, 40), why: "only a person withdraws a note" }, now);
    throw new Error(`only a person withdraws a note, with their passkey; ${String(actor).slice(0, 40)} cannot`);
  }
  const r = WithdrawSchema.parse(input), response = r.response as unknown as AuthenticationResponseJSON;
  const refuse = (why: string): never => { audit(db, "system", "bill_call.refused", r.noteId, { why: why.slice(0, 300) }, now); throw new Error(why); };
  const age = now.getTime() - Date.parse(r.recordedAt);
  if (age > STATEMENT_TTL_MS || age < -60_000) refuse(`the statement was made for ${r.recordedAt}; sign a fresh one`);
  let n: Row;
  try { n = withdrawable(db, r); } catch (e) { return refuse((e as Error).message); }
  if (n.tenant_id !== r.tenant) refuse(`no note ${r.noteId} in this company`);
  const sha = assertionSha256(response);
  if (db.prepare("SELECT 1 FROM bill_call_withdrawals WHERE assertion_sha256 = ? OR signed_sha256 = ?").get(sha, signed)) refuse("this signature was already used");
  const s = withdrawStatement(n, r.recordedAt), problem = signatureProblem(db, s, response) ?? unsafeKey(db, response.id) ?? ownNote(db, n, response.id);
  if (problem) refuse(problem);
  return db.transaction(() => {
    const count = (db.prepare("SELECT COUNT(*) AS n FROM bill_call_withdrawals").get() as { n: number }).n, id = `BW-${String(count + 1).padStart(4, "0")}`;
    db.prepare("INSERT INTO bill_call_withdrawals (withdrawal_id, note_id, recorded_at, credential_id, statement_sha256, assertion_sha256, signed_sha256, assertion_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, n.note_id, r.recordedAt, response.id, s.statement_sha256, sha, signed, JSON.stringify(response));
    audit(db, "human", "bill_call.withdrawn", n.note_id, { withdrawal: id, vendor: n.vendor, account_last4: n.account_last4, person: personOf(db, response.id), noted_by: personOf(db, n.credential_id), statement_sha256: s.statement_sha256, assertion_sha256: sha }, now);
    return id;
  }).immediate();
}

export interface Withdrawal { at: string; person: string | null; stands: boolean }
/** The withdrawal of a note, one that stands before one that does not: still signed by an active key of someone else than the noter. */
function withdrawalOf(db: DB, n: Row): Withdrawal | null {
  const all = (db.prepare("SELECT * FROM bill_call_withdrawals WHERE note_id = ? ORDER BY recorded_at DESC, withdrawal_id DESC").all(n.note_id) as WithdrawalRow[]).map((w) => {
    let stands = false;
    try {
      const resp = JSON.parse(w.assertion_json) as AuthenticationResponseJSON, s = withdrawStatement(n, w.recorded_at);
      stands = resp.id === w.credential_id && assertionSha256(resp) === w.assertion_sha256 && s.statement_sha256 === w.statement_sha256 && signatureProblem(db, s, resp) === null && ownNote(db, n, w.credential_id, false) === null;
    } catch { /* it cannot be read: it does not stand */ }
    return { at: w.recorded_at, person: personOf(db, w.credential_id), stands };
  });
  return all.find((w) => w.stands) ?? all[0] ?? null;
}

/**
 * One note as a person sees it. `stands`: its signature still verifies over the statement recomputed now.
 * `contact_erased`: the person called was erased from the contacts since, and the statement covers the hash of their
 * number, so the signature can no longer be checked: that is no sign that anything was changed.
 */
export interface BillCallNote { note_id: string; invoice_id: string; vendor: string; account_last4: string; contact_id: string; outcome: BillCallOutcome; recorded_at: string; person: string | null; stands: boolean; contact_erased?: true; withdrawn?: Withdrawal }

function noteView(db: DB, r: Row): BillCallNote {
  const c = contactOf(db, r.contact_id), erased = !!c && c.value_norm.startsWith("erased:"), withdrawn = r.outcome === "NOT_THEIRS" ? withdrawalOf(db, r) : null;
  let stands = false;
  try {
    const resp = JSON.parse(r.assertion_json) as AuthenticationResponseJSON;
    if (c && !erased && resp.id === r.credential_id && assertionSha256(resp) === r.assertion_sha256) {
      const s = billCallStatement(r, c, r.outcome, r.recorded_at);
      stands = s.statement_sha256 === r.statement_sha256 && signatureProblem(db, s, resp) === null;
    }
  } catch { /* it cannot be read: it does not stand */ }
  return {
    note_id: r.note_id, invoice_id: r.invoice_id, vendor: r.vendor, account_last4: r.account_last4, contact_id: r.contact_id, outcome: r.outcome, recorded_at: r.recorded_at, person: personOf(db, r.credential_id), stands,
    ...(erased ? { contact_erased: true as const } : {}), ...(withdrawn ? { withdrawn } : {}),
  };
}
const kept = (db: DB): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bill_calls'").get();

/** The notes for the very account this bill asks for, the latest first: one for another account of the supplier is not among them. */
export function billCallNotes(db: DB, inv: ApInvoiceRow): BillCallNote[] {
  const iban = ibanOf(inv);
  if (!iban || !kept(db)) return [];
  ensureBillCallTable(db);
  return (db.prepare("SELECT * FROM bill_calls WHERE account_sha256 = ? AND vendor = ? ORDER BY recorded_at DESC, note_id DESC").all(ibanSha(iban), inv.vendor) as Row[]).map((r) => noteView(db, r));
}

/** Somebody said the account on a bill is not theirs: whose words, when, on which bill, and who noted it. `withdrawn`: every such note was withdrawn since; this is the last of them. */
export interface AccountDenied { note_id: string; vendor: string; at: string; invoice_id: string; person: string | null; withdrawn?: { at: string; person: string | null } }

/**
 * The first time somebody said the account on this bill is not theirs, whoever sends the bill now, or null. It counts
 * whether or not its signature still verifies: a "no" only ever warns, so a key revoked since never hides it. One that
 * another owner withdrew no longer warns, for as long as that withdrawal stands; it is still told.
 */
export function accountDenied(db: DB, inv: ApInvoiceRow): AccountDenied | null {
  const iban = ibanOf(inv);
  if (!iban || !kept(db)) return null;
  ensureBillCallTable(db);
  const all = (db.prepare("SELECT * FROM bill_calls WHERE account_sha256 = ? AND outcome = 'NOT_THEIRS' ORDER BY recorded_at, note_id").all(ibanSha(iban)) as Row[]).map((r) => ({ r, w: withdrawalOf(db, r) }));
  const x = all.find((y) => !y.w?.stands) ?? all.at(-1);
  if (!x) return null;
  return { note_id: x.r.note_id, vendor: x.r.vendor, at: x.r.recorded_at, invoice_id: x.r.invoice_id, person: personOf(db, x.r.credential_id), ...(x.w?.stands ? { withdrawn: { at: x.w.at, person: x.w.person } } : {}) };
}

/** What an erasure of a contact person leaves of the calls that name them (src/engine/host.ts), said with their export and the erasure. */
export const BILL_CALL_STAYS = "The notes of calls about a held bill that name this contact (bill_calls): kept with the books by the contact's id, with no name and no number in them. The signature under each covers a hash of the number, so after an erasure it can no longer be checked, and the page says that the contact was erased.";

/** The notes that name one of these contacts: part of that person's own data (src/engine/host.ts callbackContactExport). */
export function billCallsNaming(db: DB, contactIds: readonly string[]): { note_id: string; vendor: string; outcome: string; recorded_at: string }[] {
  if (!contactIds.length || !kept(db)) return [];
  return db.prepare(`SELECT note_id, vendor, outcome, recorded_at FROM bill_calls WHERE contact_id IN (${contactIds.map(() => "?").join(", ")}) ORDER BY recorded_at, note_id`).all(...contactIds) as { note_id: string; vendor: string; outcome: string; recorded_at: string }[];
}
