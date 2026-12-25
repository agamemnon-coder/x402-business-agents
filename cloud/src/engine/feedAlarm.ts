// The engine's feed of the read model, watched (24 Dec 2026). A feed that is refused was shown only in the sync's own
// answer and the day's digest: the company's pages stood still and nobody was told. Now, around every feed:
//
//   refused   the read model is not this engine's (src/engine/feed.ts FeedRefused), or it refused a batch for good;
//   changed   the feed went through, but a row the pages show is not the row the engine wrote (looked at once a day).
//
// Either way every owner is told the same day, once, and again after a week while it lasts (never once per pass), and the
// platform sees it: a tamper alarm in the security log and `books` in GET /v1/admin/companies. It only tells: it changes
// no row, and the feed answers as it did. The way back is the platform's (./booksRepair.ts).
import type { DB } from "../../../src/db/open.js";
import { FeedRefused, holdsHead } from "../../../src/engine/feed.js";
import { logEvent } from "../log.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "../ownerNotice.js";
import { recordSecurityEvent } from "../securityLog.js";
import type { Sql } from "../store.js";
import { SyncRefused } from "../sync.js";
import type { TenantDb } from "../tenant.js";
import { compareBooks } from "./booksRepair.js";
import { feedAlarmsTable as table, feedHead, type FeedAlarmReason } from "./feedMark.js";

/** While it lasts, the owners are told again after this long. */
const AGAIN_MS = 7 * 86_400_000;
/** How long one pass has the telling to itself. */
const LEASE_MS = 5 * 60_000;

/** Nothing is wrong any more. After a repair (`again`) a new alarm is told at once, also on the same day. */
export async function clearFeedAlarm(sql: Sql, tenantId: string, again = false): Promise<void> {
  await table(sql);
  await sql.run(`UPDATE engine_feed_alarms SET reason = NULL, detail = NULL, since = NULL${again ? ", told_at = NULL, told_reason = NULL, telling_at = NULL, checked_on = NULL" : ""} WHERE tenant_id = ?`, [tenantId]);
}

/** Raises the alarm: noted at every pass, told by the one pass that takes the telling. */
export async function raiseFeedAlarm(sql: Sql, notice: Omit<OwnerNoticeEnv, "sql"> | undefined, tenantId: string, a: { reason: FeedAlarmReason; detail: string }, now: Date): Promise<boolean> {
  await table(sql);
  const iso = now.toISOString(), day = iso.slice(0, 10);
  await sql.run(`INSERT INTO engine_feed_alarms (tenant_id, reason, detail, since, last_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (tenant_id) DO UPDATE SET since = COALESCE(engine_feed_alarms.since, excluded.since), reason = excluded.reason, detail = excluded.detail, last_at = excluded.last_at`,
  [tenantId, a.reason, a.detail.slice(0, 300), iso, iso]);
  // Told already for this one, or today for one before it: not again until a week has passed, unless a feed that only
  // found rows changed is now refused. One pass takes the telling, for five minutes: a pass that ends before it has told
  // leaves it to the next.
  const lease = new Date(now.getTime() - LEASE_MS).toISOString(), week = new Date(now.getTime() - AGAIN_MS).toISOString();
  const took = await sql.run(`UPDATE engine_feed_alarms SET telling_at = ? WHERE tenant_id = ? AND (telling_at IS NULL OR telling_at <= ?)
    AND (told_at IS NULL OR told_at < ? OR (told_at < since AND substr(told_at, 1, 10) < ?) OR (reason = 'refused' AND told_reason = 'changed'))`, [iso, tenantId, lease, week, day]);
  if (took.changes !== 1) return false;
  await recordSecurityEvent(sql, { kind: "tamper.alarm", tenant: tenantId, actor: "purser", detail: { what: `engine_feed_${a.reason}`, why: a.detail.slice(0, 200) } }, now);
  const told = await tellEveryOwner({ sql, ...notice }, tenantId, { kind: `books.feed_${a.reason}`, actor: "purser", hook: `books.feed_${a.reason}`, detail: { why: a.detail.slice(0, 300) } }, now);
  // Not even written where the owners read it: the next pass tells.
  await sql.run(`UPDATE engine_feed_alarms SET telling_at = NULL${told.recorded ? ", told_at = ?, told_reason = ?" : ""} WHERE tenant_id = ? AND telling_at = ?`, [...(told.recorded ? [iso, a.reason] : []), tenantId, iso]);
  return true;
}

/** A refusal that trying again does not mend, in words; null for one that may pass by itself (a race, a lost connection). */
function lasting(e: unknown): string | null {
  if (e instanceof FeedRefused) return e.message;
  if (e instanceof SyncRefused && (e.tamper || e.status === 422)) return e.message;
  return e instanceof Error && e.name === "ZodError" ? "a row the engine wrote is not in the read model's form" : null;
}

const count = (db: DB, t: string) => (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t) ? (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n : 0);

/** The feed with its alarm. What the alarm itself cannot do is logged and never changes what the feed answers. */
export function watchedFeed(o: { feed: (db: DB, now: Date) => Promise<unknown>; tenant: TenantDb; sql: Sql; /** The alarm's days. */ clock: () => Date; notice?: Omit<OwnerNoticeEnv, "sql"> | undefined }): (db: DB, now: Date) => Promise<unknown> {
  const id = o.tenant.tenantId;
  const quietly = async (fn: () => Promise<unknown>) => {
    try { await fn(); } catch (e) { logEvent("error", "feed_alarm_failed", { tenant: id, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }
  };
  return async (db, now) => {
    let out: unknown;
    try { out = await o.feed(db, now); } catch (e) {
      const why = lasting(e);
      // A company whose runner writes the books and whose engine holds nothing of its own misses nothing.
      if (why && count(db, "ap_invoices") + count(db, "transfers") > 0) await quietly(() => raiseFeedAlarm(o.sql, o.notice, id, { reason: "refused", detail: why }, o.clock()));
      throw e;
    }
    // A visitor's test company lives an hour and has no owner to tell.
    if (!id.startsWith("t_try_")) await quietly(async () => {
      await table(o.sql);
      const row = await o.sql.first<{ reason: string | null; checked_on: string | null }>("SELECT reason, checked_on FROM engine_feed_alarms WHERE tenant_id = ?", [id]);
      const day = o.clock().toISOString().slice(0, 10);
      if (row?.checked_on === day && !row.reason) return;
      // An older copy of the ledger that still fits the books is fed as before, but no repair can be made from it: the platform hears it, once a day.
      const stood = row?.checked_on === day ? null : await feedHead(o.sql, id);
      if (stood && !holdsHead(db, stood)) await recordSecurityEvent(o.sql, { kind: "tamper.alarm", tenant: id, actor: "purser", detail: { what: "engine_ledger_older", why: `it no longer holds audit row ${stood.audit_seq} or ledger entry ${stood.entry_id} it once fed from` } }, o.clock());
      const wrong = (await compareBooks(db, o.tenant, now)).wrong;
      if (wrong.length) await raiseFeedAlarm(o.sql, o.notice, id, { reason: "changed", detail: `${wrong.length} row(s) differ from what the engine wrote: ${wrong.slice(0, 5).map((w) => `${w.kind} ${w.id}`).join(", ")}` }, o.clock());
      else if (row?.reason) await clearFeedAlarm(o.sql, id);
      await o.sql.run("INSERT INTO engine_feed_alarms (tenant_id, checked_on) VALUES (?, ?) ON CONFLICT (tenant_id) DO UPDATE SET checked_on = excluded.checked_on", [id, day]);
    });
    return out;
  };
}
