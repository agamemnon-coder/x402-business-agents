// P20-032: service level indicators for what a payment system must get right, measured from the ledger itself (no
// clock but `now`, no network), over a window of days (30 by default):
//
//   approval correctness  every payment executed in the window ran on terms whose SHA-256 is the one its approval
//                         signed, and its stored terms still hash to it (src/policy/approvals.ts holds this at the
//                         execution guard; this counts it afterwards, independently)
//   reconciliation        every reconciliation in the window found no difference, and none came more than three hours
//                         after the one before (src/finance/reconcile.ts); none in the window is "not measured"
//   pay once              no bill was paid twice: payouts PAID, grouped by the bill they pay (a negotiated invoice is
//                         its original's bill), counted apart from the ledger's own unique index and trigger
//
// The objective of each is all of them: one miss is a breach, named by its id, never averaged into a percentage.
import type { Json } from "@metalntwx/metal-pay/mandates";
import type { DB } from "../db/open.js";
import { negotiatedOriginals } from "../lib/invoiceKey.js";
import { termsHash, type Terms } from "../lib/terms.js";

export const SLI_WINDOW_DAYS = 30;
/** The longest a reconciliation may come after the one before (src/ops/health.ts raises reconciliation_stale after it). */
const RECONCILE_MAX_GAP_HOURS = 3;

export interface MoneySli {
  window: { from: string; to: string; days: number };
  approval_correctness: { executed: number; correct: number; misses: string[] };
  reconciliation: { runs: number; clean: number; with_differences: string[]; longest_gap_hours: number | null };
  pay_once: { paid_bills: number; paid_twice: string[] };
  met: { approval_correctness: boolean; reconciliation: boolean; pay_once: boolean };
}

const has = (db: DB, table: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);

export function moneySli(db: DB, now: Date, days = SLI_WINDOW_DAYS): MoneySli {
  const from = new Date(now.getTime() - days * 86_400_000).toISOString();
  const to = now.toISOString();

  const executed = db.prepare(`SELECT p.proposal_id, p.kind, p.terms_json, p.terms_sha256, a.decision, a.approved_sha256 FROM proposals p
    LEFT JOIN approvals a ON a.proposal_id = p.proposal_id WHERE p.status = 'EXECUTED' AND p.created_at >= ? AND p.created_at <= ? ORDER BY p.proposal_id`)
    .all(from, to) as { proposal_id: string; kind: string; terms_json: string; terms_sha256: string; decision: string | null; approved_sha256: string | null }[];
  // The stored terms hashed as the approval hashed them: their canonical form (src/lib/terms.ts), not the JSON text as
  // stored, whose key order is not the canonical one (review, 12 Dec: every real payment read as a miss).
  const storedHash = (json: string): string | null => { try { return termsHash(JSON.parse(json) as Terms); } catch { return null; } };
  // The terms' own kind must be the proposal's, as the approval checks it (src/policy/approvals.ts).
  const kindOf = (json: string): string | null => { try { return String((JSON.parse(json) as { kind?: unknown }).kind); } catch { return null; } };
  const misses = executed.filter((p) => p.decision !== "APPROVED" || p.approved_sha256 !== p.terms_sha256 || storedHash(p.terms_json) !== p.terms_sha256 || kindOf(p.terms_json) !== p.kind).map((p) => p.proposal_id);

  const runs = (db.prepare("SELECT seq, ts, payload_json FROM audit_log WHERE event = 'reconcile.done' AND ts >= ? AND ts <= ? ORDER BY ts, seq").all(from, to) as { seq: number; ts: string; payload_json: string }[])
    .map((r) => { let d: number; try { const v = (JSON.parse(r.payload_json) as { differences?: unknown }).differences; d = typeof v === "number" ? v : 1; } catch { d = 1; } return { id: `reconcile#${r.seq}`, at: Date.parse(r.ts), differences: d }; });
  let longest: number | null = null;
  if (runs.length) {
    // The gap from the window's start (or the run before it) is not counted: only the gaps between runs and the last one to now.
    const times = [...runs.map((r) => r.at), now.getTime()];
    for (let i = 1; i < times.length; i++) longest = Math.max(longest ?? 0, (times[i]! - times[i - 1]!) / 3_600_000);
    longest = Math.round(longest! * 100) / 100;
  }
  const withDifferences = runs.filter((r) => r.differences !== 0).map((r) => r.id);

  const paid = has(db, "transfers") ? db.prepare("SELECT invoice_no FROM transfers WHERE status = 'PAID' AND updated_at >= ? AND updated_at <= ?").all(from, to) as { invoice_no: string }[] : [];
  const perBill = new Map<string, number>();
  const originalOf = negotiatedOriginals(db);
  for (const t of paid) { const bill = originalOf(t.invoice_no) ?? t.invoice_no; perBill.set(bill, (perBill.get(bill) ?? 0) + 1); }
  const paidTwice = [...perBill].filter(([, n]) => n > 1).map(([b]) => b).sort();

  return {
    window: { from, to, days },
    approval_correctness: { executed: executed.length, correct: executed.length - misses.length, misses },
    reconciliation: { runs: runs.length, clean: runs.length - withDifferences.length, with_differences: withDifferences, longest_gap_hours: longest },
    pay_once: { paid_bills: perBill.size, paid_twice: paidTwice },
    met: {
      approval_correctness: misses.length === 0,
      reconciliation: runs.length > 0 && withDifferences.length === 0 && (longest ?? Infinity) <= RECONCILE_MAX_GAP_HOURS,
      pay_once: paidTwice.length === 0,
    },
  };
}

/** How often the runner measures the money SLIs itself (P20-032): daily. */
export const MONEY_SLI_EVERY_MS = 24 * 3_600_000;
export const MONEY_SLI_EVENT = "ops.money_sli";
/** The audit event's alert code when the last measurement missed an SLI (src/ops/health.ts raises it). */
export const MONEY_SLI_ALERT = "money_sli_missed";

/**
 * The runner's daily measurement (src/cli/relay.ts, every MONEY_SLI_EVERY_MS): the money SLIs over their window,
 * recorded in the audit log (ops.money_sli: what was met, and the ids of any miss), so a miss is an alarm on /health
 * until a later measurement meets every SLI again. Reads only, apart from that one row.
 */
export function recordMoneySli(db: DB, now: Date, audit: (event: string, payload: Json) => void): MoneySli {
  const s = moneySli(db, now);
  audit(MONEY_SLI_EVENT, {
    window_days: s.window.days, met: s.met,
    approval_misses: s.approval_correctness.misses.slice(0, 20), reconciliation_with_differences: s.reconciliation.with_differences.slice(0, 20), paid_twice: s.pay_once.paid_twice.slice(0, 20),
    executed: s.approval_correctness.executed, reconciliation_runs: s.reconciliation.runs, paid_bills: s.pay_once.paid_bills,
  });
  return s;
}

/** The latest recorded measurement's misses, or null when it met every SLI (or none was recorded). */
export function lastMoneySliMiss(db: DB): { at: string; missed: string[]; ids: string[] } | null {
  if (!has(db, "audit_log")) return null;
  const r = db.prepare("SELECT ts, payload_json FROM audit_log WHERE event = ? ORDER BY seq DESC LIMIT 1").get(MONEY_SLI_EVENT) as { ts: string; payload_json: string } | undefined;
  if (!r) return null;
  let p: { met?: Record<string, unknown>; approval_misses?: unknown; reconciliation_with_differences?: unknown; paid_twice?: unknown };
  try { p = JSON.parse(r.payload_json) as typeof p; } catch { return { at: r.ts, missed: ["unreadable"], ids: [] }; }
  const missed = Object.entries(p.met ?? {}).filter(([, v]) => v !== true).map(([k]) => k);
  if (!missed.length) return null;
  const ids = [p.approval_misses, p.reconciliation_with_differences, p.paid_twice].flatMap((x) => (Array.isArray(x) ? x.filter((y): y is string => typeof y === "string") : []));
  return { at: r.ts, missed, ids };
}
