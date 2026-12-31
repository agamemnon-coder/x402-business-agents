// The bank held a transfer that the ledger's row did not: another id, or a row closed meanwhile (transfer.row_conflict, an
// alarm of the executors), one that shows up under a payout closed as never sent (transfer.found_after_close), or a line
// of the own bank's statement that names a file an owner threw away (bank_statement.after_thrown_away). That money may have left, whatever the row says now, so a bill with such a row is never
// offered, planned or paid again by itself (24 December); a person checks it.

import type { DB } from "../db/open.js";

/** The alarms that say so, as SQL. */
export const CONFLICT_EVENTS = "('transfer.row_conflict', 'transfer.found_after_close', 'bank_statement.after_thrown_away')";

export const rowConflict = (db: DB, requestId: string): boolean =>
  !!db.prepare(`SELECT 1 FROM audit_log WHERE event IN ${CONFLICT_EVENTS} AND json_extract(payload_json, '$.request_id') = ?`).get(requestId);

/** Whether this ledger has any such alarm at all. */
export const anyConflict = (db: DB): boolean => !!db.prepare(`SELECT 1 FROM audit_log WHERE event IN ${CONFLICT_EVENTS} LIMIT 1`).get();

/** The payouts with such an alarm, by request id: for a whole list, read once. */
export const conflictRequests = (db: DB): Set<string> => new Set((db.prepare(`SELECT DISTINCT json_extract(payload_json, '$.request_id') AS id FROM audit_log WHERE event IN ${CONFLICT_EVENTS}`).all() as { id: unknown }[]).flatMap((r) => (typeof r.id === "string" ? [r.id] : [])));

/** Payouts of a bill that the bank holds and this ledger has no row for (transfer.ledger_behind, ./requestId.ts), unless the bank said that it ended with nothing out: the newest word on each. */
export function heldUnknown(db: DB): { request_id: string; approval_sha256: string; status: string; at: string }[] {
  const out = new Map<string, { request_id: string; approval_sha256: string; status: string; at: string }>();
  for (const r of db.prepare("SELECT ts, json_extract(payload_json, '$.later') AS later, json_extract(payload_json, '$.approval_sha256') AS sha, json_extract(payload_json, '$.status') AS status FROM audit_log WHERE event = 'transfer.ledger_behind' ORDER BY seq").all() as { ts: string; later: unknown; sha: unknown; status: unknown }[])
    if (typeof r.later === "string" && typeof r.sha === "string") out.set(r.later, { request_id: r.later, approval_sha256: r.sha, status: String(r.status), at: r.ts });
  return [...out.values()].filter((x) => !["FAILED", "CANCELLED"].includes(x.status) && !db.prepare("SELECT 1 FROM transfers WHERE request_id = ?").get(x.request_id));
}
