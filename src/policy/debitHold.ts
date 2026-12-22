// The hold on a bill the supplier collects itself (22 Dec 2026; the words are read in ./directDebit.ts). The inbox's
// checks hold such a bill for a person (src/ap/checkerCore.ts, finding direct_debit). This file keeps that hold where it
// can be walked around:
//
//   - what says so may stand outside the PDF: the mail it came with, or the code of its e-invoice. Both are kept with
//     the document (ap_documents.meta_json), so every later check finds them again;
//   - a bill may be past the inbox's checks when the notice arrives (waiting for the CFO, or signed and not yet sent), and
//     a payment filed from the ledger (a bank file, a line of a batch) never names the inbox's invoice. So the execution
//     guard (src/policy/approvals.ts beginExecution) and code's approval within the limit ask here, for every payment.
//
// Only a person takes it off, with a reason (src/ap/inbox.ts releaseFlaggedWords), and only a release that names
// direct_debit counts: one given earlier for other words does not. Nothing here pays, approves or rejects anything.

import type { DB } from "../db/open.js";
import { paidInvoices, type PaidInvoices } from "./paidInvoices.js";
import { DIRECT_DEBIT_SAYS, type Collects } from "./directDebit.js";

const META = { mail: "collects_mail", einvoice: "collects_code" } as const;

/** The same as a new document's record starts with it. */
export const collectsMeta = (all: readonly Collects[]): Record<string, string> => Object.fromEntries(all.map((c) => [META[c.from], c.says.slice(0, 200)]));

/** Keeps with a filed document that its mail, or its e-invoice code, says the supplier collects. True when that is new. */
export function noteCollects(db: DB, docSha: string, c: Collects): boolean {
  const row = db.prepare("SELECT meta_json FROM ap_documents WHERE sha256 = ?").get(docSha) as { meta_json: string | null } | undefined;
  if (!row) return false;
  let meta: Record<string, unknown>;
  try { meta = JSON.parse(row.meta_json || "{}") as Record<string, unknown>; } catch { meta = {}; }
  if (typeof meta[META[c.from]] === "string") return false;
  meta[META[c.from]] = c.says.slice(0, 200);
  db.prepare("UPDATE ap_documents SET meta_json = ? WHERE sha256 = ?").run(JSON.stringify(meta), docSha);
  return true;
}

const collectsIn = (metaJson: string | null | undefined): Collects | null => {
  let meta: Record<string, unknown>;
  try { meta = JSON.parse(metaJson || "{}") as Record<string, unknown>; } catch { return null; }
  for (const from of ["einvoice", "mail"] as const) { const says = meta[META[from]]; if (typeof says === "string" && says) return { from, says }; }
  return null;
};

/** What is kept with a document that says the supplier collects, or null. */
export function collectsOf(db: DB, docSha: string): Collects | null {
  const row = db.prepare("SELECT meta_json FROM ap_documents WHERE sha256 = ?").get(docSha) as { meta_json: string | null } | undefined;
  return collectsIn(row?.meta_json);
}

/** The latest release by a person that names direct_debit, or null. */
export function debitRelease(db: DB, invoiceId: string): { by: string; note: string; at: string } | null {
  const row = db.prepare("SELECT ts, payload_json FROM audit_log WHERE subject = ? AND event = 'ap.words_released' AND actor = 'human' AND EXISTS (SELECT 1 FROM json_each(payload_json, '$.findings') WHERE value = 'direct_debit') ORDER BY seq DESC LIMIT 1").get(invoiceId) as { ts: string; payload_json: string } | undefined;
  if (!row) return null;
  const p = JSON.parse(row.payload_json) as { by?: unknown; note?: unknown };
  return typeof p.by === "string" && typeof p.note === "string" ? { by: p.by, note: p.note, at: row.ts } : null;
}

interface Held { id: string; status: string; invoice_no: string | null; vendor: string | null; linked: string | null }

/** The bills known to be collected by their supplier that no person released. */
function heldBills(db: DB): Held[] {
  // A ledger without an inbox (a runner that only pays) has no bills to hold.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_invoices'").get()) return [];
  const rows = db.prepare(`SELECT a.id, a.status, a.invoice_no, a.vendor, a.proposal_id AS linked FROM ap_invoices a LEFT JOIN ap_documents d ON d.sha256 = a.doc_sha256
    WHERE instr(a.findings_json, '"direct_debit"') > 0 OR instr(d.meta_json, '"collects_') > 0 ORDER BY a.id`).all() as Held[];
  return rows.filter((r) => !debitRelease(db, r.id));
}

/** Whether this inbox invoice is one its supplier collects, with no person's release. */
export const debitHeld = (db: DB, invoiceId: string): boolean => heldBills(db).some((h) => h.id === invoiceId);

/**
 * The held bills a proposal pays: linked to it, or named in its terms by number and supplier. One a person marked as not
 * to be paid still holds a payment that names no inbox invoice (a bank file of the same bill); a payment of another
 * inbox invoice that took its number (the supplier's corrected bill) is that invoice's own, checked by itself.
 */
function heldOf(db: DB, proposalId: string): Held[] {
  const held = heldBills(db);
  if (!held.length) return [];
  const paid: PaidInvoices = paidInvoices(db, proposalId);
  const own = !!db.prepare(`SELECT 1 FROM ap_invoices WHERE proposal_id IN (SELECT value FROM json_each(?)) LIMIT 1`).get(JSON.stringify([...paid.ids]));
  return held.filter((h) => (h.linked !== null && paid.ids.has(h.linked)) || (paid.names(h.invoice_no, h.vendor) && (h.status !== "rejected" || !own)));
}

/** Why this proposal may not run (or be approved by code) while a bill it pays is collected by its supplier, or null. */
export function directDebitRefusal(db: DB, proposalId: string): string | null {
  let h: Held | undefined;
  // Fail closed: records that are there but cannot be read refuse, they never let a payment through.
  try { h = heldOf(db, proposalId)[0]; } catch (e) { return `whether the supplier collects this bill itself cannot be read (${(e as Error).message.slice(0, 120)}); nothing is paid until a person looks`; }
  return h ? `${DIRECT_DEBIT_SAYS} Invoice ${h.id} says so. Nothing is paid, signed or not, until a person releases it with a reason` : null;
}

/** What the CFO's approval screen shows for this proposal (empty when nothing). */
export function directDebitWarnings(db: DB, proposalId: string): string[] {
  try { const h = heldOf(db, proposalId); return h.length ? [`${DIRECT_DEBIT_SAYS} (${h.map((x) => x.id).join(", ")})`] : []; } catch { return [`${DIRECT_DEBIT_SAYS} (the record cannot be read)`]; }
}
