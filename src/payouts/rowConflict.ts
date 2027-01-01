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
