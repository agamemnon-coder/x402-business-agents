// A hold on an invoice that another supplier's invoice copies (round 7, second review B3; docs/security/fraud-defense.md
// "6. The same invoice under another supplier"). The Checker's code findings hold the invoice that arrives second
// (src/ap/checkerCore.ts) and the inbox checks the other one again (src/ap/inbox.ts); but an invoice already filed for
// payment (waiting for the CFO, or approved and not yet sent) is past those checks. So the inbox records a hold on that
// invoice here, and:
//
//   - the execution guard (src/policy/approvals.ts beginExecution) refuses any payment of it, a batch line included,
//     signed or not, while the hold stands; so does code's approval within the limit (approveWithinLimit);
//   - the CFO's approval screen shows the match (src/relay/state.ts warnings);
//   - a payment under way or failed (EXECUTING, FAILED) is held too (joined review of 22 Dec, finding 19): nothing new is
//     sent, while a payout that may be at the bank is still looked up and adopted, never cancelled blind, never paid
//     twice (src/policy/letGo.ts, and the executors right before each create). One sent (EXECUTED) is left alone: the
//     match is audited (ap.clone_not_held) and a person follows it up.
//
// A hold ends only by a person: the other invoice rejected (src/ap/pay.ts rejectApInvoice, or the CFO's rejection), or
// the pair released by a person's recorded word (src/ap/inbox.ts releaseCloneMatch). It only refuses; it never pays.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { batchLinesOf } from "./batchLines.js";

export const CLONE_HOLD_TABLES = `
CREATE TABLE IF NOT EXISTS ap_clone_holds (
  hold_id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL,
  other_invoice_id TEXT NOT NULL,
  proposal_id TEXT,
  created_at TEXT NOT NULL,
  released_at TEXT,
  released_by TEXT,
  release_how TEXT
);
CREATE INDEX IF NOT EXISTS ap_clone_holds_invoice ON ap_clone_holds (invoice_id, released_at);`;
export function ensureCloneHoldTables(db: DB): void { db.exec(CLONE_HOLD_TABLES); }

/** The execution guard's refusal, as recorded (src/policy/blocked.ts classifies it as clone_hold). */
export const CLONE_HELD = "held as a possible invoice clone";

export interface CloneHold { hold_id: string; invoice_id: string; other_invoice_id: string; proposal_id: string | null; created_at: string }

const has = (db: DB): boolean => {
  try { return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ap_clone_holds'").get(); } catch { return false; }
};

/** The open holds on an invoice. */
export function openCloneHolds(db: DB, invoiceId: string): CloneHold[] {
  if (!has(db)) return [];
  return db.prepare("SELECT hold_id, invoice_id, other_invoice_id, proposal_id, created_at FROM ap_clone_holds WHERE invoice_id = ? AND released_at IS NULL ORDER BY created_at, hold_id").all(invoiceId) as CloneHold[];
}

/**
 * The payment states a hold can still stop something in: every one but EXECUTED and REJECTED. A payment that expired,
 * was closed or replaced but is not yet synced back to its invoice is held too (third review F6), so the invoice does
 * not come back ready; so is one that runs or failed (22 Dec, finding 19), whose next send is a new one.
 */
const HOLDABLE: ReadonlySet<string> = new Set(["PENDING_APPROVAL", "APPROVED", "EXECUTING", "FAILED", "EXPIRED", "NEEDS_REAPPROVAL", "SUPERSEDED"]);

/**
 * Records that `invoiceId` (filed for payment as `proposalId`) has the same number and total as another supplier's
 * invoice `otherInvoiceId`. Held while its payment is not over (HOLDABLE); left alone, and audited, once it was sent. Returns what it did. Idempotent per pair.
 */
export function placeCloneHold(db: DB, a: { invoiceId: string; otherInvoiceId: string; proposalId: string | null }, now = new Date()): "held" | "under_way" | "already" {
  ensureCloneHoldTables(db);
  if (openCloneHolds(db, a.invoiceId).some((h) => h.other_invoice_id === a.otherInvoiceId)) return "already";
  const p = a.proposalId ? (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(a.proposalId) as { status: string } | undefined) : undefined;
  if (p && !HOLDABLE.has(p.status)) {
    audit(db, "system", "ap.clone_not_held", a.invoiceId, { invoice_id: a.invoiceId, other_invoice_id: a.otherInvoiceId, proposal_id: a.proposalId, proposal_status: p.status, why: "its payment was sent or is over: it is never cancelled blind; a person follows it up" }, now);
    return "under_way";
  }
  const n = (db.prepare("SELECT COUNT(*) AS n FROM ap_clone_holds").get() as { n: number }).n;
  const id = `CH-${String(n + 1).padStart(4, "0")}`;
  db.transaction(() => {
    db.prepare("INSERT INTO ap_clone_holds (hold_id, invoice_id, other_invoice_id, proposal_id, created_at) VALUES (?, ?, ?, ?, ?)").run(id, a.invoiceId, a.otherInvoiceId, a.proposalId, now.toISOString());
    audit(db, "system", "ap.clone_held", id, { invoice_id: a.invoiceId, other_invoice_id: a.otherInvoiceId, proposal_id: a.proposalId }, now);
  }).immediate();
  return "held";
}

/** The open holds that name this invoice as the other one: those a rejection of it would end. */
export function holdsNaming(db: DB, invoiceId: string): CloneHold[] {
  if (!has(db)) return [];
  return db.prepare("SELECT hold_id, invoice_id, other_invoice_id, proposal_id, created_at FROM ap_clone_holds WHERE other_invoice_id = ? AND released_at IS NULL ORDER BY created_at, hold_id").all(invoiceId) as CloneHold[];
}

/**
 * Ends the open holds between two invoices (both ways), or every hold naming `invoiceId` when no other is given,
 * recorded with who and how. Returns the holds it ended: the caller asks the CFO to sign again where a signature was
 * given before the match was known (src/ap/inbox.ts), and checks the held invoices again.
 */
export function releaseCloneHolds(db: DB, a: { invoiceId: string; otherInvoiceId?: string; by: string; how: string }, now = new Date()): CloneHold[] {
  if (!has(db)) return [];
  const rows = a.otherInvoiceId
    ? db.prepare("SELECT hold_id, invoice_id, other_invoice_id, proposal_id, created_at FROM ap_clone_holds WHERE released_at IS NULL AND ((invoice_id = ? AND other_invoice_id = ?) OR (invoice_id = ? AND other_invoice_id = ?))").all(a.invoiceId, a.otherInvoiceId, a.otherInvoiceId, a.invoiceId) as CloneHold[]
    : holdsNaming(db, a.invoiceId);
  for (const r of rows) {
    db.prepare("UPDATE ap_clone_holds SET released_at = ?, released_by = ?, release_how = ? WHERE hold_id = ? AND released_at IS NULL").run(now.toISOString(), a.by.slice(0, 100), a.how.slice(0, 300), r.hold_id);
    audit(db, "human", "ap.clone_hold_released", r.hold_id, { by: a.by.slice(0, 100), how: a.how.slice(0, 300) }, now);
  }
  return rows;
}

/** The terms of a proposal and of each line of a batch, as stored. */
function termsOf(db: DB, proposalId: string): Record<string, unknown>[] {
  const p = db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string } | undefined;
  if (!p) return [];
  let t: Record<string, unknown>;
  try { t = JSON.parse(p.terms_json) as Record<string, unknown>; } catch { return []; }
  const lines = Array.isArray(t.lines) ? (t.lines as { terms?: Record<string, unknown> }[]).map((l) => l.terms ?? {}) : [];
  return [t, ...lines];
}

/**
 * The held invoices a proposal pays: linked to it (its own invoice, or each line's of a batch), or named in its signed
 * terms by the invoice's number and supplier (third review F6: a bank file payment is filed from the ledger and never
 * linked to the inbox invoice). The number as the inbox files it ("BTX-2026-21 · Bergtex Textil GmbH") or bare.
 */
function heldInvoicesOf(db: DB, proposalId: string): CloneHold[] {
  const holds = db.prepare("SELECT h.hold_id, h.invoice_id, h.other_invoice_id, h.proposal_id, h.created_at, a.invoice_no, a.vendor, a.proposal_id AS linked FROM ap_clone_holds h LEFT JOIN ap_invoices a ON a.id = h.invoice_id WHERE h.released_at IS NULL ORDER BY h.created_at, h.hold_id").all() as (CloneHold & { invoice_no: string | null; vendor: string | null; linked: string | null })[];
  if (!holds.length) return [];
  let lines: string[];
  try { lines = batchLinesOf(db, proposalId).map((l) => l.proposal_id); } catch { lines = []; }
  const ids = new Set([proposalId, ...lines]);
  const named = [...ids].flatMap((id) => termsOf(db, id));
  const same = (a: unknown, b: string | null) => typeof a === "string" && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
  return holds.filter((h) => (h.linked !== null && ids.has(h.linked)) || (h.proposal_id !== null && ids.has(h.proposal_id))
    || named.some((t) => {
      const vendor = t.vendor ?? (t.creditor as { name?: unknown } | undefined)?.name ?? t.beneficiary_name;
      const no = typeof t.invoice_no === "string" ? t.invoice_no : "";
      return same(vendor, h.vendor) && !!h.invoice_no && (same(no, h.invoice_no) || same(no, `${h.invoice_no.trim()} · ${(h.vendor ?? "").trim()}`));
    }));
}

/** Why this proposal may not run (or be approved by code) while an invoice it pays is held as a possible clone, or null. */
export function cloneHoldRefusal(db: DB, proposalId: string): string | null {
  if (!has(db)) return null;
  let h: CloneHold | undefined;
  // Fail closed: a hold table that is there but cannot be read refuses, it never lets a payment through.
  try { h = heldInvoicesOf(db, proposalId)[0]; } catch (e) { return `${CLONE_HELD}: the holds cannot be read (${(e as Error).message.slice(0, 120)}); nothing is paid until a person looks`; }
  if (!h) return null;
  return `${CLONE_HELD} (${h.hold_id}): invoice ${h.invoice_id} has the same number and total as another supplier's invoice ${h.other_invoice_id}; one may be a copy of the other under another name and account. Nothing is paid, signed or not, until a person decides: rejects one, or releases the pair after checking with both suppliers on contacts already on file`;
}

/** The words the CFO's signing page shows for a held payment: plain, the two invoices named after them. */
export const CLONE_WARNING = "Another invoice has the same number and total. Check both before you sign.";

/** What the CFO's approval screen shows for this proposal: the match, in plain words (empty when none). */
export function cloneHoldWarnings(db: DB, proposalId: string): string[] {
  if (!has(db)) return [];
  let holds: CloneHold[];
  try { holds = heldInvoicesOf(db, proposalId); } catch { return [`${CLONE_WARNING} (the holds cannot be read)`]; }
  return holds.length ? [`${CLONE_WARNING} (${[...new Set(holds.flatMap((h) => [h.invoice_id, h.other_invoice_id]))].join(", ")})`] : [];
}
