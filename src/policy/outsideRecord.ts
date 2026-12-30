// Whether a payment may have reached the bank (src/policy/saga.ts closes a stuck resume only when it cannot have; the
// sanctions gate in src/policy/approvals.ts beginExecution lets a FAILED re-run with such a record look up and adopt).
// Reads only; on its own so both import it without importing each other.
import type { DB } from "../db/open.js";
import { sentUnread } from "../payouts/sentBeforeRestore.js";

const hasTable = (db: DB, name: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);

/**
 * Anything that says this payment may have reached the bank: a money step (STARTED before each outside call), a
 * payout row under its request id, a conversion or a quote used under its conversion's request id, or a line of a batch
 * (an Airwallex batch transfer writes its lines' payout rows and sends them with no step of the line's own; money-path
 * review of 18 Dec). Terms that cannot be read count as a record: nothing is closed on a guess.
 */
export function outsideRecord(db: DB, proposalId: string): boolean {
  if (db.prepare("SELECT 1 FROM money_steps WHERE action_id = ? LIMIT 1").get(proposalId)) return true;
  if (hasTable(db, "batch_lines") && db.prepare("SELECT 1 FROM batch_lines WHERE proposal_id = ? LIMIT 1").get(proposalId)) return true;
  let t: { transfer_request_id?: unknown; conversion?: { request_id?: unknown } | null };
  try {
    t = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string }).terms_json) as typeof t;
  } catch { return true; }
  if (typeof t.transfer_request_id !== "string") return true;
  if (hasTable(db, "transfers") && db.prepare("SELECT 1 FROM transfers WHERE request_id = ?").get(t.transfer_request_id)) return true;
  const conv = t.conversion?.request_id;
  if (conv !== undefined && typeof conv !== "string") return true;
  if (typeof conv === "string") {
    if (hasTable(db, "fx_conversions") && db.prepare("SELECT 1 FROM fx_conversions WHERE request_id = ?").get(conv)) return true;
    if (hasTable(db, "fx_quotes") && db.prepare("SELECT 1 FROM fx_quotes WHERE used_by_conversion = ?").get(conv)) return true;
  }
  return false;
}

/** On the started step of a conversion that no run has sent yet (./conversions.ts conversionNotSent). */
export const NOT_SENT = JSON.stringify({ not_sent: true });
/** Whether a conversion's step says that nothing was converted (./conversions.ts recordNothingConverted). */
export const saysNothing = (detail: string | null): boolean => { try { return typeof (JSON.parse(detail ?? "null") as { nothing_converted?: unknown } | null)?.nothing_converted === "string"; } catch { return false; } };

/**
 * Whether the ledger knows that no bank has, or may have, anything of this payment that is not on record here, though a step of
 * it began. Its payout's row is always written before the payout is sent, so a started step without that row sent nothing; and
 * its conversion is recorded, or its step says that none was sent. Anything else is not known: a line of a batch without a step
 * of its own, or a payment the host says went out before this ledger was put back.
 */
export function nothingUnanswered(db: DB, proposalId: string): boolean {
  if (!outsideRecord(db, proposalId)) return true;
  if (sentUnread(db, proposalId)) return false;
  if (db.prepare("SELECT 1 FROM transfers WHERE approval_sha256 = (SELECT terms_sha256 FROM proposals WHERE proposal_id = ?)").get(proposalId)) return false;
  const steps = db.prepare(`SELECT step, status, detail_json AS detail, EXISTS (SELECT 1 FROM fx_conversions f WHERE f.request_id = m.key) AS converted
    FROM money_steps m WHERE action_id = ?`).all(proposalId) as { step: string; status: string; detail: string | null; converted: number }[];
  return steps.length > 0 && steps.every((s) => (s.step === "transfer" && s.status === "STARTED")
    || (s.step === "conversion" && (s.converted === 1 || (s.status === "STARTED" && (s.detail === NOT_SENT || saysNothing(s.detail))))));
}
