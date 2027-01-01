// The bank held a transfer that the ledger's row did not: another id, or a row closed meanwhile (transfer.row_conflict, an
// alarm of the executors), one that shows up under a payout closed as never sent (transfer.found_after_close), or a line
// of the own bank's statement that names a file an owner threw away (bank_statement.after_thrown_away). That money may have left, whatever the row says now, so a bill with such a row is never
// offered, planned or paid again by itself (24 December); a person checks it.

import type { DB } from "../db/open.js";

/** The alarms that say so, as SQL. */
export const CONFLICT_EVENTS = "('transfer.row_conflict', 'transfer.found_after_close', 'bank_statement.after_thrown_away')";

export const rowConflict = (db: DB, requestId: string): boolean =>
  !!db.prepare(`SELECT 1 FROM audit_log WHERE event IN ${CONFLICT_EVENTS} AND json_extract(payload_json, '$.request_id') = ?`).get(requestId);

/**
 * The transfers that the bank turned out to have and no payout row here is for, as the log last has them, until each ended there: one that is paid
 * can still come back, so it is read until `paidSince`. They belong to no payment that is followed, so nothing else reads them again.
 */
export function foundTransfers(db: DB, paidSince: string): { transfer_id: string; request_id: string; status: string | null }[] {
  return db.prepare(`WITH found AS (SELECT subject AS transfer_id, json_extract(payload_json, '$.request_id') AS request_id, MAX(seq) AS seq FROM audit_log
      WHERE event IN ('transfer.row_conflict', 'transfer.found_after_close') AND subject IS NOT NULL GROUP BY subject),
    said AS (SELECT f.transfer_id, f.request_id, (SELECT MAX(a.seq) FROM audit_log a WHERE a.subject = f.transfer_id AND (a.event = 'transfer.status' OR a.seq = f.seq)) AS seq FROM found f
      WHERE f.request_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM transfers t WHERE t.transfer_id = f.transfer_id))
    SELECT s.transfer_id, s.request_id, json_extract(a.payload_json, '$.status') AS status FROM said s JOIN audit_log a ON a.seq = s.seq
    WHERE COALESCE(json_extract(a.payload_json, '$.status'), '') NOT IN ('FAILED', 'CANCELLED') AND (json_extract(a.payload_json, '$.status') IS NOT 'PAID' OR a.ts >= ?) ORDER BY s.seq`).all(paidSince) as { transfer_id: string; request_id: string; status: string | null }[];
}

/** Whether this ledger has any such alarm at all. */
export const anyConflict = (db: DB): boolean => !!db.prepare(`SELECT 1 FROM audit_log WHERE event IN ${CONFLICT_EVENTS} LIMIT 1`).get();
