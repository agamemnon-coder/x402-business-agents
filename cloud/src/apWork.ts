// The AP clerk's exceptions queue (30 November; docs/security/roles.md): the engine's held invoices with their reason
// codes, and the work people did on them, kept in the cloud's own table (invoice_work). Three kinds of work:
//   - note: a line for the next person;
//   - callback_requested: someone should ring the supplier back on a number already on file;
//   - callback_confirmed: the bank details were confirmed on such a call. It records who and when, and that the number
//     was one on file, by its contact's id (the engine checked it: src/engine/callbacks.ts phoneOnFileFor); the number
//     itself is never asked for nor stored. A record from before 24 Dec 2026 was not checked, and says so. It approves nothing and changes no invoice: a
//     held invoice is released or paid only as before (the CFO's passkey, a payee change the CFO signs).
// Nothing here moves money, signs anything or reaches the bank.

import { AuthError, type Caller } from "./auth.js";
import { randomToken } from "./crypto.js";
import type { TenantDb } from "./tenant.js";
import type { InvoiceView } from "./engine/api.js";

/** The statuses of an invoice the engine holds back (src/ap/checkerCore.ts ApStatus): what the queue lists. */
export const HELD_STATUSES = ["blocked", "needs_review", "needs_vendor"] as const;
export type WorkKind = "note" | "callback_requested" | "callback_confirmed";
export const NOTE_MAX = 500;

/** "on file": the engine found the supplier's number there when it was recorded; "not checked": an older record, on the person's word. */
export type NumberUsed = "on file" | "not checked";
const CONTACT_ID = /^K-\d{4,9}$/;
/** What a call-back's record says of the number: its text column holds the contact's id and never a person's words. */
const numberOf = (text: string | null): { text: null; number_used: NumberUsed; contact?: string } =>
  text && CONTACT_ID.test(text) ? { text: null, number_used: "on file", contact: text } : { text: null, number_used: "not checked" };

interface WorkRow { id: string; invoice_id: string; kind: WorkKind; by_user: string; at: string; text: string | null }
export interface WorkItem { kind: WorkKind; by: string; at: string; text: string | null; number_used?: NumberUsed; /** The number on file then, by its contact's id: whether that is the one they rang is the person's word. */ contact?: string }

export interface ExceptionItem {
  id: string; vendor: string; invoice_no: string; currency: string; total: string; due_date: string; status: string; status_words: string;
  /** The checks' finding codes that hold it (possible_fraud, new_supplier, duplicate, ...), in the order found. */
  reasons: string[];
  /** Whether a finding concerns the supplier's bank details (a changed or unknown account): a call-back is the way. */
  bank_details: boolean;
  work: WorkItem[];
  /** The last call-back recorded, or null. Never an approval. */
  callback: { by: string; at: string; number_used: NumberUsed } | null;
}

/** Finding codes that concern the account an invoice asks to be paid to. */
export const BANK_CODES = new Set(["possible_fraud", "new_supplier", "bank_details_changed", "bank_change_language", "bic_unclear", "bank_details_invalid", "iban_invalid", "no_bank_details", "account_currency", "account_denied", "earlier_account_unread"]);

export const isHeld = (inv: Pick<InvoiceView, "status">): boolean => (HELD_STATUSES as readonly string[]).includes(inv.status);

/** The signed-in person behind a call: the clerk's work names a person, so a key is refused whatever its scopes. */
export function workPerson(c: Caller): string {
  if (c.kind !== "session" || !c.user) throw new AuthError(403, "only a signed-in person works a held invoice; a key cannot");
  return c.user;
}

/** Records one piece of work on an invoice; answers what was recorded. */
export async function recordWork(db: TenantDb, caller: Caller, invoiceId: string, kind: WorkKind, text: string | null, now: Date): Promise<WorkItem> {
  const user = workPerson(caller);
  const at = now.toISOString();
  // The invoice's count first, so work recorded in the same millisecond still lists in the order it was done.
  const n = await db.count("invoice_work", { invoice_id: invoiceId });
  const id = `w_${String(n + 1).padStart(6, "0")}_${randomToken(6).replace(/[^A-Za-z0-9]/g, "x")}`;
  await db.apply([db.callerGuard(caller, at), db.insert("invoice_work", { id, invoice_id: invoiceId, kind, by_user: user, at, text })]);
  return { kind, by: await nameOf(db, user), at, text, ...(kind === "callback_confirmed" ? numberOf(text) : {}) };
}

async function nameOf(db: TenantDb, user: string): Promise<string> {
  const p = await db.one<{ display_name: string; erased_at: string | null }>("users", { id: user });
  return !p ? "a person no longer here" : p.erased_at ? "an erased person" : p.display_name;
}

/** The queue: every held invoice, oldest due first, with its reason codes and the work on it. */
export async function exceptions(db: TenantDb, invoices: InvoiceView[]): Promise<ExceptionItem[]> {
  const held = invoices.filter(isHeld).sort((a, b) => (a.due_date || "9999").localeCompare(b.due_date || "9999") || a.id.localeCompare(b.id));
  const rows = held.length ? await db.select<WorkRow>("invoice_work", {}, { order: ["at", "id"] }) : [];
  const names = new Map<string, string>();
  for (const u of new Set(rows.map((r) => r.by_user))) names.set(u, await nameOf(db, u));
  return held.map((inv) => {
    const work = rows.filter((r) => r.invoice_id === inv.id).map((r): WorkItem => ({ kind: r.kind, by: names.get(r.by_user)!, at: r.at, text: r.text, ...(r.kind === "callback_confirmed" ? numberOf(r.text) : {}) }));
    const last = work.filter((w) => w.kind === "callback_confirmed").at(-1);
    const reasons = [...new Set(inv.findings.map((f) => f.code))];
    return {
      id: inv.id, vendor: inv.vendor, invoice_no: inv.invoice_no, currency: inv.currency, total: inv.total, due_date: inv.due_date, status: inv.status, status_words: inv.status_words,
      reasons, bank_details: reasons.some((r) => BANK_CODES.has(r)), work, callback: last ? { by: last.by, at: last.at, number_used: last.number_used! } : null,
    };
  });
}
