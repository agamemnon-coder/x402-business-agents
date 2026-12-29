// The out-of-band call-back (src/policy/callbackVerify.ts, docs/security/fraud-defense.md "1. The call-back") as a
// company's engine answers it to Purser Cloud (cloud/src/engine/routes.ts): which new or changed payee accounts wait for
// a call-back, the open tasks with the contact to call (from the master data as it stood before the change), and the
// change behind each account. Only reads, and the one thing an engine adds of its own: a record of every call-back
// assertion it took, by what the passkey signed, so no assertion counts twice (a NO_ANSWER included, which the library
// keeps in the audit log only). Opening a task, adding a contact and recording an outcome are the library's functions,
// called by the engine host (src/engine/host.ts) inside its action queue. Nothing here approves or pays anything.

import { DocUnopenable } from "../db/ledgerSeal.js";
import { openColumn, type SealedColumn } from "../db/sealedColumns.js";
import { createHash } from "node:crypto";
import { ibanSha } from "../agents/invoice.js";
import type { DB } from "../db/open.js";
import { ensurePayeeCoolingTables, type CoolingRow } from "../policy/payeeCooling.js";
import { practicePayee } from "../policy/testSupplier.js";
import {
  addedAfter, CALLBACK_OUTCOMES, callbackOn, changeToVerify, ensureCallbackTables, finderWithOthers, outcomesFor, phoneFor, printedOn, recordedDenial, standingConfirmation, unreachableFor,
  type CallbackOutcome, type CallbackTask, type ChangeToVerify, type ContactRow,
} from "../policy/callbackVerify.js";
import { apInvoices, type ApInvoiceRow } from "../ap/store.js";
import { type AccountDenied, accountDenied, BILL_CALL_OUTCOMES, billCallNotes, billContacts, billRefusal, ensureBillCallTable, type BillCallNote, type BillCallOutcome } from "../policy/billCall.js";

/** A contact as the person sees it: the value is the company's own master data, shown to the person who calls. */
export interface ContactView { contact_id: string; vendor: string; kind: "phone" | "email"; value: string; source: string; source_ref: string | null; added_at: string; status: string; /** The bill of this account that prints this contact too, when it was put on file after that bill came: a thief's bill prints the thief's number. */ printed_on?: string; /** Then, for a supplier already on file: the yes is someone else's than that of the person who put it there (there is someone else). */ other_person?: true; /** The bill of this account that came before this contact was put on file. */ added_after?: string }
/** An open or closed call-back task with what the person needs: whom to call, on which contact, for which account. */
export interface CallbackTaskView {
  task_id: string; vendor: string; account: string; account_last4: string; change_ref: string; requested_at: string; opened_at: string;
  status: CallbackTask["status"]; outcome: CallbackOutcome | null; recorded_at: string | null; person: string | null; contact: ContactView | null;
  /** What may be recorded for this contact: every outcome for a phone number, all but the "yes" for an e-mail address. */
  outcomes: CallbackOutcome[];
}
/** A new or changed account with no call open or confirmed: the phone number to call, or how a person finds one. */
export interface CallbackWaiting {
  account_id: string; vendor: string; account: string; account_last4: string; reason: CoolingRow["reason"]; change_ref: string; requested_at: string;
  contact: ContactView | null; no_contact: string | null; denied: string | null;
  /** The numbers a signed call for this account could not reach: passed over, and another may be put on file; each may be tried again by its id. */
  unreachable?: ContactView[];
  /** A "yes" that came by e-mail, from before 22 Dec 2026: it no longer counts, call them. */
  by_email?: true;
}
export interface CallbackQueue {
  /** payee.callback_verify: on, every payment to these accounts is refused until a CONFIRMED call-back stands. */
  on: boolean;
  outcomes: readonly CallbackOutcome[];
  tasks: CallbackTaskView[];
  waiting: CallbackWaiting[];
  done: CallbackTaskView[];
  contacts: ContactView[];
}

/** How a person finds a number the bill did not bring (the console says it in both languages: src/ui/i18n.ts cs.cb.find). */
const FIND_A_NUMBER = "find one yourself (an old contract, an earlier paid invoice, the company register, a website whose address you type in yourself), never from this invoice or its e-mail, and put it on file with where you found it";

const ACCOUNT_ID = /^C-\d{4,9}$/;
export const isAccountId = (s: string): boolean => ACCOUNT_ID.test(s);

/** `change`: the change it is called for (in `db`), so the person is told when that change's own bill prints the number too, and who may then confirm it. */
export const contactView = (c: ContactRow, change?: ChangeToVerify, db?: DB): ContactView => {
  const on = change && c.vendor === change.vendor ? printedOn(c, change) : null;
  const after = change && c.vendor === change.vendor ? addedAfter(c, change) : null;
  const other = change && db && c.vendor === change.vendor && finderWithOthers(db, { vendor: c.vendor, account_sha256: change.accountSha256, contact_id: c.contact_id }) !== null;
  return { contact_id: c.contact_id, vendor: c.vendor, kind: c.kind, value: c.value, source: c.source, source_ref: c.source_ref, added_at: c.added_at, status: c.status, ...(on ? { printed_on: on } : {}), ...(after ? { added_after: after } : {}), ...(other ? { other_person: true as const } : {}) };
};
const view = (c: ContactRow | undefined, change?: ChangeToVerify, db?: DB): ContactView | null => c ? contactView(c, change, db) : null;

/** An IBAN as the CFO sees it in the terms (src/payouts/routes.ts maskAccount): enough to recognise, not to reuse. */
export function maskedAccount(iban: string | null | undefined, last4: string): string {
  const i = (iban ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return i.length >= 8 ? `IBAN ${i.slice(0, 4)}…${i.slice(-4)}` : `account …${last4}`;
}

/** The change that made an account a payee's (a payee change B-…, or a new supplier N-…), as the call-back verifies it. */
export function changeOfAccount(db: DB, row: CoolingRow): ChangeToVerify & { account: string } {
  // For the page only: one that does not open is shown by its last four, and the queue stays readable.
  const shown = (column: SealedColumn, id: string, iban: string): string => {
    try { return maskedAccount(openColumn(db, column, id, iban), row.account_last4); } catch (e) { if (!(e instanceof DocUnopenable)) throw e; return maskedAccount(null, row.account_last4); }
  };
  const pc = (() => { try { return db.prepare("SELECT change_id, vendor, new_iban, source, created_at FROM payee_changes WHERE proposal_id = ?").get(row.source_proposal_id) as { change_id: string; vendor: string; new_iban: string; source: string | null; created_at: string } | undefined; } catch { return undefined; } })();
  if (pc) {
    return { ...changeToVerify(db, { vendor: pc.vendor, accountSha256: row.account_sha256, accountLast4: row.account_last4, changeRef: pc.change_id, requestedAt: pc.created_at, source: pc.source }), account: shown("payee_changes.new_iban", pc.change_id, pc.new_iban) };
  }
  const pa = (() => { try { return db.prepare("SELECT add_id, iban, source, created_at FROM payee_adds WHERE proposal_id = ?").get(row.source_proposal_id) as { add_id: string; iban: string; source: string | null; created_at: string } | undefined; } catch { return undefined; } })();
  if (pa) return { ...changeToVerify(db, { vendor: row.vendor, accountSha256: row.account_sha256, accountLast4: row.account_last4, changeRef: pa.add_id, requestedAt: pa.created_at, source: pa.source, newSupplier: row.reason === "new_payee" }), account: shown("payee_adds.iban", pa.add_id, pa.iban) };
  // No request on record (cannot happen for a change Purser made): the account's own start, and nothing it came with.
  return { ...changeToVerify(db, { vendor: row.vendor, accountSha256: row.account_sha256, accountLast4: row.account_last4, changeRef: row.source_proposal_id, requestedAt: row.started_at, source: null }), account: maskedAccount(null, row.account_last4) };
}

/** The accounts a change made that are still payees (their beneficiary active). */
function accounts(db: DB): CoolingRow[] {
  ensurePayeeCoolingTables(db);
  return db.prepare("SELECT c.* FROM payee_cooling c LEFT JOIN beneficiaries b ON b.beneficiary_id = c.beneficiary_id WHERE COALESCE(b.status, 'ACTIVE') = 'ACTIVE' ORDER BY c.started_at, c.cooling_id").all() as CoolingRow[];
}

export function accountById(db: DB, id: string): CoolingRow | null {
  if (!isAccountId(id)) return null;
  ensurePayeeCoolingTables(db);
  return (db.prepare("SELECT * FROM payee_cooling WHERE cooling_id = ?").get(id) as CoolingRow | undefined) ?? null;
}

/**
 * The phone number on file a call-back about this bill can have been made to, by its contact's id: one the master data
 * held before the bill came and not taken from it (../policy/callbackVerify.ts phoneFor). Null: there is none, so nobody rang a number "on file".
 */
export function phoneOnFileFor(db: DB, invoiceId: string): string | null {
  ensureCallbackTables(db);
  const i = db.prepare("SELECT vendor, received_at, reading_json FROM ap_invoices WHERE id = ?").get(invoiceId) as { vendor: string; received_at: string; reading_json: string | null } | undefined;
  if (!i) return null;
  // What was read of the bill does not open now: whether a number came with it cannot be told, so none is said to be on file.
  let read = "{}";
  try { if (i.reading_json) read = openColumn(db, "ap_invoices.reading_json", invoiceId, i.reading_json); } catch (e) { if (e instanceof DocUnopenable) return null; throw e; }
  const iban = (() => { try { const v = (JSON.parse(read) as { iban?: unknown } | null)?.iban; return typeof v === "string" ? v.replace(/\s/g, "") : ""; } catch { return ""; } })();
  const { found: _later, ...change } = changeToVerify(db, { vendor: i.vendor, accountSha256: iban ? ibanSha(iban) : "", accountLast4: iban.slice(-4), changeRef: invoiceId, requestedAt: i.received_at, source: invoiceId });
  // A number a person found later serves the signed call-back of its own account; it was not "on file" when this bill came.
  return phoneFor(db, { ...change, requestedAt: i.received_at })?.contact_id ?? null;
}

const contactsOf = (db: DB): ContactRow[] => db.prepare("SELECT * FROM supplier_contacts ORDER BY vendor, added_at, contact_id").all() as ContactRow[];

type Change = ChangeToVerify & { account: string };
function taskView(db: DB, t: CallbackTask, changes: Map<string, Change>): CallbackTaskView {
  const change = changes.get(`${t.vendor}\u0000${t.account_sha256}`);
  const c = db.prepare("SELECT * FROM supplier_contacts WHERE contact_id = ?").get(t.contact_id) as ContactRow | undefined;
  return {
    task_id: t.task_id, vendor: t.vendor, account: change?.account ?? maskedAccount(null, t.account_last4), account_last4: t.account_last4,
    change_ref: t.change_ref, requested_at: t.requested_at, opened_at: t.opened_at, status: t.status, outcome: t.outcome, recorded_at: t.recorded_at, person: t.person, contact: view(c, change, db), outcomes: outcomesFor(c?.kind),
  };
}

/** The call-back queue of this company: what waits for a person, the open tasks, the latest closed ones, the contacts. */
export function callbackQueue(db: DB): CallbackQueue {
  ensureCallbackTables(db);
  const all = contactsOf(db);
  const tasks = db.prepare("SELECT * FROM callback_tasks ORDER BY opened_at, task_id").all() as CallbackTask[];
  const changes = new Map<string, Change>();
  const waiting: CallbackWaiting[] = [];
  /** E-mail questions of an account a call has confirmed since: nothing is left to do for them. */
  const settled = new Set<string>();
  for (const row of accounts(db)) {
    const change = changeOfAccount(db, row);
    changes.set(`${row.vendor}\u0000${row.account_sha256}`, change);
    const mine = tasks.filter((t) => t.vendor === row.vendor && t.account_sha256 === row.account_sha256);
    const kindOf = (t: CallbackTask) => all.find((c) => c.contact_id === t.contact_id)?.kind;
    // Waiting: no call open, and no CONFIRMED one that still stands (one whose key was revoked since does not, nor one
    // that came by e-mail). An open question by e-mail keeps it here: only a call can confirm it.
    if ("task" in standingConfirmation(db, row.vendor, row.account_sha256)) { for (const t of mine) if (t.status === "OPEN" && kindOf(t) === "email") settled.add(t.task_id); continue; }
    if (mine.some((t) => t.status === "OPEN" && kindOf(t) === "phone")) continue;
    // A sandbox company's test supplier: nobody is behind a published test account, so nobody is asked to ring (../policy/callbackVerify.ts).
    if (practicePayee(db, row.beneficiary_id)) continue;
    const denied = recordedDenial(db, row.vendor, row.account_sha256);
    const chosen = phoneFor(db, change) ?? undefined;
    const dead = unreachableFor(db, row.vendor, row.account_sha256), unreachable = all.filter((c) => c.kind === "phone" && c.status === "ACTIVE" && dead.has(c.contact_id)).map((c) => contactView(c, change));
    const no = chosen ? null : `${row.vendor} ${unreachable.length ? "could not be reached on the number on file" : `has no phone number on file from before ${change.changeRef}`}: ${FIND_A_NUMBER}`;
    waiting.push({
      account_id: row.cooling_id, vendor: row.vendor, account: change.account, account_last4: row.account_last4, reason: row.reason, change_ref: change.changeRef, requested_at: change.requestedAt,
      contact: view(chosen, change, db), no_contact: no, denied: denied ? `${denied.task_id}: ${denied.outcome}` : null,
      ...(unreachable.length ? { unreachable } : {}),
      ...(mine.some((t) => t.status === "CONFIRMED" && kindOf(t) === "email") ? { by_email: true as const } : {}),
    });
  }
  return {
    on: callbackOn(db), outcomes: CALLBACK_OUTCOMES,
    tasks: tasks.filter((t) => t.status === "OPEN" && !settled.has(t.task_id)).map((t) => taskView(db, t, changes)),
    waiting,
    done: tasks.filter((t) => t.status !== "OPEN").reverse().slice(0, 20).map((t) => taskView(db, t, changes)),
    contacts: all.map((c) => view(c)!),
  };
}

/** One task as the person sees it, or null. */
export function callbackTaskView(db: DB, taskId: string): CallbackTaskView | null {
  ensureCallbackTables(db);
  const t = db.prepare("SELECT * FROM callback_tasks WHERE task_id = ?").get(taskId) as CallbackTask | undefined;
  if (!t) return null;
  const changes = new Map<string, Change>();
  for (const row of accounts(db)) if (row.vendor === t.vendor && row.account_sha256 === t.account_sha256) changes.set(`${row.vendor}\u0000${row.account_sha256}`, changeOfAccount(db, row));
  return taskView(db, t, changes);
}

// --- every call-back assertion the engine took, by what the passkey signed -----------------------------------------

const ASSERTIONS = "CREATE TABLE IF NOT EXISTS engine_callback_assertions (signed_sha256 TEXT PRIMARY KEY, task_id TEXT NOT NULL, outcome TEXT NOT NULL, at TEXT NOT NULL)";

/**
 * What a call-back assertion signed: SHA-256 of its client data and authenticator data, as bytes. The signature is not
 * part of it (an ECDSA signature can be re-encoded into another valid one); the client data carries the challenge, so
 * one statement, one key's one ceremony, one record.
 */
export function signedSha256(credential: unknown): string | null {
  const r = (credential as { response?: { clientDataJSON?: unknown; authenticatorData?: unknown } } | null)?.response;
  if (!r || typeof r.clientDataJSON !== "string" || typeof r.authenticatorData !== "string") return null;
  if (!/^[A-Za-z0-9_-]+$/.test(r.clientDataJSON) || !/^[A-Za-z0-9_-]+$/.test(r.authenticatorData)) return null;
  return createHash("sha256").update(Buffer.from(r.clientDataJSON, "base64url")).update("\u0000").update(Buffer.from(r.authenticatorData, "base64url")).digest("hex");
}

export function assertionTaken(db: DB, signed: string): boolean {
  db.exec(ASSERTIONS);
  return !!db.prepare("SELECT 1 FROM engine_callback_assertions WHERE signed_sha256 = ?").get(signed);
}

export function takeAssertion(db: DB, signed: string, taskId: string, outcome: string, now: Date): void {
  db.exec(ASSERTIONS);
  db.prepare("INSERT INTO engine_callback_assertions (signed_sha256, task_id, outcome, at) VALUES (?, ?, ?, ?)").run(signed, taskId, outcome, now.toISOString());
}

// --- a note of a call about a held bill (src/policy/billCall.ts): it pays nothing and ends no hold ------------------

/** A held bill whose account somebody should call about: the numbers they may call, and what was noted so far. */
export interface BillCallView {
  invoice_id: string; invoice_no: string; vendor: string; account_last4: string; received_at: string;
  contacts: ContactView[]; notes: BillCallNote[]; denied: AccountDenied | null;
}
export interface BillCalls { outcomes: readonly BillCallOutcome[]; bills: BillCallView[] }
export function billCallView(db: DB, inv: ApInvoiceRow): BillCallView {
  return {
    invoice_id: inv.id, invoice_no: inv.invoice_no, vendor: inv.vendor, account_last4: String(inv.reading.iban ?? "").replace(/\s+/g, "").slice(-4), received_at: inv.received_at,
    contacts: billContacts(db, inv).map((c) => contactView(c)), notes: billCallNotes(db, inv), denied: accountDenied(db, inv),
  };
}
/** One bill as somebody should call about it, or null when there is nothing to call about: its own page asks for it, however many are held. */
export function billCallOf(db: DB, inv: ApInvoiceRow): BillCallView | null {
  ensureCallbackTables(db);
  ensureBillCallTable(db);
  return billRefusal(inv) === null ? billCallView(db, inv) : null;
}
/** The bills held for their account, the oldest first, at most 100. */
export function billCalls(db: DB): BillCalls {
  ensureCallbackTables(db);
  ensureBillCallTable(db);
  return { outcomes: BILL_CALL_OUTCOMES, bills: apInvoices(db).filter((i) => billRefusal(i) === null).slice(0, 100).map((i) => billCallView(db, i)) };
}
