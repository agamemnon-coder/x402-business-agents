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
import { createHash } from "node:crypto";
import type { DB } from "../db/open.js";
import { negotiatedOriginal } from "../lib/invoiceKey.js";

export const SLI_WINDOW_DAYS = 30;
/** The longest a reconciliation may come after the one before (src/ops/health.ts raises reconciliation_stale after it). */
const RECONCILE_MAX_GAP_HOURS = 3;

interface MoneySli {
  window: { from: string; to: string; days: number };
  approval_correctness: { executed: number; correct: number; misses: string[] };
  reconciliation: { runs: number; clean: number; with_differences: string[]; longest_gap_hours: number | null };
  pay_once: { paid_bills: number; paid_twice: string[] };
  met: { approval_correctness: boolean; reconciliation: boolean; pay_once: boolean };
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const has = (db: DB, table: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);

export function moneySli(db: DB, now: Date, days = SLI_WINDOW_DAYS): MoneySli {
  const from = new Date(now.getTime() - days * 86_400_000).toISOString();
  const to = now.toISOString();

  const executed = db.prepare(`SELECT p.proposal_id, p.terms_json, p.terms_sha256, a.decision, a.approved_sha256 FROM proposals p
    LEFT JOIN approvals a ON a.proposal_id = p.proposal_id WHERE p.status = 'EXECUTED' AND p.created_at >= ? AND p.created_at <= ? ORDER BY p.proposal_id`)
    .all(from, to) as { proposal_id: string; terms_json: string; terms_sha256: string; decision: string | null; approved_sha256: string | null }[];
  const misses = executed.filter((p) => p.decision !== "APPROVED" || p.approved_sha256 !== p.terms_sha256 || sha256(p.terms_json) !== p.terms_sha256).map((p) => p.proposal_id);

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
  for (const t of paid) { const bill = negotiatedOriginal(db, t.invoice_no) ?? t.invoice_no; perBill.set(bill, (perBill.get(bill) ?? 0) + 1); }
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
