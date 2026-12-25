// Refused e-mail is not kept (24 Dec 2026): anyone can send to a company's address, and what brought no invoice in (junk,
// no readable document, past the pilot's quota) is no record of the books. 30 days after it came in the daily job
// (./worker.ts) deletes the message and its row; until then its owner can still see why it was refused. An e-mail that is
// waiting or that brought an invoice is never touched here, nor anything of a company under a legal hold or one that
// left: its records stay as they were until its purge day (./privacy.ts).

import type { Blobs, Sql } from "./store.js";

export const REFUSED_MAIL_DAYS = 30;
/** At most this many a run, the oldest first; the rest follow the next day. */
const PER_RUN = 2_000;

const MAY = "status = 'refused' AND received_at < ? AND tenant_id IN (SELECT id FROM tenants WHERE closed_at IS NULL) AND tenant_id NOT IN (SELECT tenant_id FROM legal_holds)";

export async function sweepRefusedMail(sql: Sql, blobs: Blobs, now: Date, perRun = PER_RUN): Promise<{ deleted: number; more: boolean }> {
  const before = new Date(now.getTime() - REFUSED_MAIL_DAYS * 86_400_000).toISOString();
  const rows = await sql.all<{ tenant_id: string; id: string; blob_key: string }>(`SELECT tenant_id, id, blob_key FROM inbound_mail WHERE ${MAY} ORDER BY received_at LIMIT ?`, [before, perRun + 1]);
  let deleted = 0;
  for (const r of rows.slice(0, perRun)) {
    // Asked again for each: a hold set while this runs still counts. The message goes before its row, so a run that stops
    // between the two takes it again; until the row is gone the same message sent once more is "already received".
    if (!(await sql.first(`SELECT 1 AS n FROM inbound_mail WHERE tenant_id = ? AND id = ? AND ${MAY}`, [r.tenant_id, r.id, before]))) continue;
    // Only the company's own mail, whatever the row says.
    if (r.blob_key.startsWith(`t/${r.tenant_id}/mail/`)) await blobs.delete(r.blob_key);
    await sql.run("DELETE FROM inbound_mail WHERE tenant_id = ? AND id = ? AND status = 'refused'", [r.tenant_id, r.id]);
    deleted++;
  }
  return { deleted, more: rows.length > perRun };
}
