// The bank held a transfer that the ledger's row did not: another id, or a row closed meanwhile (transfer.row_conflict, an
// alarm of the executors), or one that shows up under a payout closed as never sent (transfer.found_after_close). That money may have left, whatever the row says now, so a bill with such a row is never
// offered, planned or paid again by itself (24 December); a person checks it.

import type { DB } from "../db/open.js";

export const rowConflict = (db: DB, requestId: string): boolean =>
  !!db.prepare("SELECT 1 FROM audit_log WHERE event IN ('transfer.row_conflict', 'transfer.found_after_close') AND json_extract(payload_json, '$.request_id') = ?").get(requestId);
