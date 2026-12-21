// A hold on an invoice that another supplier's invoice copies (round 7, second review B3; docs/security/fraud-defense.md
// "6. The same invoice under another supplier"). The Checker's code findings hold the invoice that arrives second
// (src/ap/checkerCore.ts) and the inbox checks the other one again (src/ap/inbox.ts); but an invoice already filed for
// payment (waiting for the CFO, or approved and not yet sent) is past those checks. So the inbox records a hold on that
// invoice here, and:
//
//   - the execution guard (src/policy/approvals.ts beginExecution) refuses any payment of it, a batch line included,
//     signed or not, while the hold stands; so does code's approval within the limit (approveWithinLimit);
//   - the CFO's approval screen shows the match (src/relay/state.ts warnings);
//   - a payment already under way (EXECUTING, EXECUTED, or FAILED with a payout that may be live) is left alone: never
//     cancelled blind, never paid twice. The match is audited (ap.clone_not_held) and a person follows it up.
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

/** The payment states in which nothing has been sent yet: a hold stops them. */
const NOT_SENT: ReadonlySet<string> = new Set(["PENDING_APPROVAL", "APPROVED"]);

/**
 * Records that `invoiceId` (filed for payment as `proposalId`) has the same number and total as another supplier's
 * invoice `otherInvoiceId`. Held when its payment is waiting for the CFO or approved and not begun; left alone, and
 * audited, when it is under way or over. Returns what it did. Idempotent per pair.
 */
export function placeCloneHold(db: DB, a: { invoiceId: string; otherInvoiceId: string; proposalId: string | null }, now = new Date()): "held" | "under_way" | "already" {
  ensureCloneHoldTables(db);
  if (openCloneHolds(db, a.invoiceId).some((h) => h.other_invoice_id === a.otherInvoiceId)) return "already";
  const p = a.proposalId ? (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(a.proposalId) as { status: string } | undefined) : undefined;
  if (p && !NOT_SENT.has(p.status)) {
    audit(db, "system", "ap.clone_not_held", a.invoiceId, { invoice_id: a.invoiceId, other_invoice_id: a.otherInvoiceId, proposal_id: a.proposalId, proposal_status: p.status, why: "its payment is under way or over: it is never cancelled blind; a person follows it up" }, now);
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

/** Ends the open holds between two invoices (both ways), recorded with who and how. Returns how many ended. */
export function releaseCloneHolds(db: DB, a: { invoiceId: string; otherInvoiceId?: string; by: string; how: string }, now = new Date()): number {
  if (!has(db)) return 0;
  const rows = a.otherInvoiceId
    ? db.prepare("SELECT hold_id FROM ap_clone_holds WHERE released_at IS NULL AND ((invoice_id = ? AND other_invoice_id = ?) OR (invoice_id = ? AND other_invoice_id = ?))").all(a.invoiceId, a.otherInvoiceId, a.otherInvoiceId, a.invoiceId) as { hold_id: string }[]
    : db.prepare("SELECT hold_id FROM ap_clone_holds WHERE released_at IS NULL AND other_invoice_id = ?").all(a.invoiceId) as { hold_id: string }[];
  for (const r of rows) {
    db.prepare("UPDATE ap_clone_holds SET released_at = ?, released_by = ?, release_how = ? WHERE hold_id = ? AND released_at IS NULL").run(now.toISOString(), a.by.slice(0, 100), a.how.slice(0, 300), r.hold_id);
    audit(db, "human", "ap.clone_hold_released", r.hold_id, { by: a.by.slice(0, 100), how: a.how.slice(0, 300) }, now);
  }
  return rows.length;
}

/** The invoices a proposal pays: its own invoice, or each line's of a batch. */
function invoicesOf(db: DB, proposalId: string): string[] {
  const of = (pid: string): string[] => {
    try { return (db.prepare("SELECT id FROM ap_invoices WHERE proposal_id = ?").all(pid) as { id: string }[]).map((r) => r.id); } catch { return []; }
  };
  let lines: string[] = [];
  try { lines = batchLinesOf(db, proposalId).map((l) => l.proposal_id); } catch { lines = []; }
  return [...of(proposalId), ...lines.flatMap(of)];
}

/** Why this proposal may not run (or be approved by code) while an invoice it pays is held as a possible clone, or null. */
export function cloneHoldRefusal(db: DB, proposalId: string): string | null {
  if (!has(db)) return null;
  for (const inv of invoicesOf(db, proposalId)) {
    const h = openCloneHolds(db, inv)[0];
    if (h) return `${CLONE_HELD} (${h.hold_id}): invoice ${inv} has the same number and total as another supplier's invoice ${h.other_invoice_id}; one may be a copy of the other under another name and account. Nothing is paid, signed or not, until a person decides: rejects one, or releases the pair after checking with both suppliers on contacts already on file`;
  }
  return null;
}

/** What the CFO's approval screen shows for this proposal: the match, in words (empty when none). */
export function cloneHoldWarnings(db: DB, proposalId: string): string[] {
  const why = cloneHoldRefusal(db, proposalId);
  return why ? [why] : [];
}
