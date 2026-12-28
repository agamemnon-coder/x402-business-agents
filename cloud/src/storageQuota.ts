// A storage quota per company for files uploaded through the API (ASVS 4.0.3 V12.1.3): the runner's pushed documents
// (POST /v1/sync) and the invoices uploaded to the company's engine (POST /v1/engine/documents). Each upload reserves
// its bytes and one file in one statement that only adds while the total stays within the quota, so two uploads at once
// cannot both pass the last free bytes; an upload that ends up storing nothing (refused, a duplicate) gives them back.
// Inbound e-mail has its own daily quota (cloud/src/mail.ts), and what is kept of it counts here too (mailRoom).
//
// And a ceiling for every company together (25 Dec 2026, P18-022). Without the DOCS bucket all files stand in the one D1
// database that also holds the sessions, approvals and books, and a D1 database stops at a fixed size
// (developers.cloudflare.com/d1/platform/limits): a handful of companies at their own quota, or strangers mailing files
// for weeks, would have stopped every company's writes. Files stop before that, and the operator hears it earlier.
// The hands-on demo's companies, which anyone can start, have a small part of it, so they never use up a company's.
// Nothing here runs at import.
import { bump } from "./auth.js";
import { logEvent } from "./log.js";
import { mailEndsTable } from "./mailEndsTable.js";
import { oncePerDb } from "./oncePerDb.js";
import { recordSecurityEvent } from "./securityLog.js";
import type { Sql, SqlValue } from "./store.js";

export interface StorageQuota { bytes: number; files: number }
/** Per company: 2 GiB and 20,000 files, far above a small company's invoices (16 MB each at most). */
export const DEFAULT_STORAGE_QUOTA: StorageQuota = { bytes: 2 * 1024 ** 3, files: 20_000 };

/** One company of the hands-on demo or a trial (try_companies), which anyone can start: a few practice invoices, gone after a day or so. */
export const DEMO_STORAGE_QUOTA: StorageQuota = { bytes: 40 * 1024 ** 2, files: 200 };
/** For all companies together: every byte of files, and of those the part of the demo's companies (try_companies). */
export interface PlatformStorage { bytes: number; demoBytes: number }
/** 5 GiB of files is about 7 GB in D1 (base64 text), of the 10 GB one database may have on the paid plan; the rows need the rest. */
export const DEFAULT_PLATFORM_STORAGE: PlatformStorage = { bytes: 5 * 1024 ** 3, demoBytes: 1024 ** 3 };
/** The Worker's var STORAGE_PLATFORM_MB: the ceiling in MB (a smaller plan, or files in a bucket); the demo's part stays a fifth. */
export function platformStorageOf(mb: string | undefined): PlatformStorage {
  if (mb === undefined || !/^[1-9]\d{0,8}$/.test(mb)) return DEFAULT_PLATFORM_STORAGE;
  const bytes = Number(mb) * 1024 ** 2;
  return { bytes, demoBytes: Math.floor(bytes / 5) };
}
/** From here on the operator hears that the files near their ceiling, once a day. */
const NEAR = 0.8;

/** Also cloud/migrations/0008_storage_quota.sql (test/cloud-asvs-controls.test.ts holds the two equal). */
export const STORAGE_QUOTA_SCHEMA = "CREATE TABLE IF NOT EXISTS storage_use (tenant_id TEXT PRIMARY KEY, bytes INTEGER NOT NULL, files INTEGER NOT NULL, updated_at TEXT NOT NULL)";

export class QuotaExceeded extends Error {
  readonly status: 413 | 503 = 413;
  constructor(message: string) { super(message); }
}
/** The ceiling of every company together: not this company's doing, and worth sending again later. */
export class PlatformStorageFull extends QuotaExceeded {
  override readonly status = 503;
  constructor() { super("Purser cannot store more files right now; nothing was stored. Purser is told of it. Try again later."); }
}

const table = oncePerDb([STORAGE_QUOTA_SCHEMA]);

const DEMO = "tenant_id IN (SELECT tenant_id FROM try_companies)";
/** The e-mail that is kept, up to its last bracket: a message deleted later (./mailEnds.ts) keeps its row, and its bytes are gone. */
const MAIL = "(SELECT COALESCE(SUM(size), 0) FROM inbound_mail m WHERE NOT EXISTS (SELECT 1 FROM mail_ends e WHERE e.tenant_id = m.tenant_id AND e.mail_id = m.id AND e.deleted_at IS NOT NULL)";
/** Every byte of files: uploads as reserved, and the e-mail that is kept. */
const ALL = `((SELECT COALESCE(SUM(bytes), 0) FROM storage_use) + ${MAIL}))`;
const DEMOS = `((SELECT COALESCE(SUM(bytes), 0) FROM storage_use WHERE ${DEMO}) + ${MAIL} AND ${DEMO}))`;
/** Room for `bytes` more under the platform's ceiling, and for a demo company under the demo's part. */
const platformRoom = (demo: boolean, bytes: number, p: PlatformStorage): { sql: string; params: SqlValue[] } => ({
  sql: `${ALL} + ? <= ?${demo ? ` AND ${DEMOS} + ? <= ?` : ""}`,
  params: [bytes, p.bytes, ...(demo ? [bytes, p.demoBytes] : [])],
});
const isDemo = async (sql: Sql, tenantId: string): Promise<boolean> => !!(await sql.first("SELECT 1 AS n FROM try_companies WHERE tenant_id = ?", [tenantId]));
/** The company's own quota: a demo company's is the smaller one. */
const ownQuota = (demo: boolean, q: StorageQuota): StorageQuota => (demo ? { bytes: Math.min(q.bytes, DEMO_STORAGE_QUOTA.bytes), files: Math.min(q.files, DEMO_STORAGE_QUOTA.files) } : q);

/** Tells the platform's operator, once a day, that the files near their ceiling or passed it. Never throws. */
async function tellOperator(sql: Sql, now: Date, p: PlatformStorage, refused: boolean): Promise<void> {
  try {
    const used = Number((await sql.first<{ n: number }>(`SELECT ${ALL} AS n`))?.n ?? 0);
    if (used < p.bytes * NEAR) return;
    const day = Math.floor(now.getTime() / 86_400_000) * 86_400;
    if ((await bump(sql, `storage-platform-told:${refused ? "full" : "near"}`, day, 1)) !== 1) return;
    logEvent("error", "storage.platform_near_full", { used_mb: Math.floor(used / 1024 ** 2), most_mb: Math.floor(p.bytes / 1024 ** 2), refused }, now);
    await recordSecurityEvent(sql, { kind: "integrity.alarm", detail: { what: "storage_platform_near_full", used_mb: Math.floor(used / 1024 ** 2), most_mb: Math.floor(p.bytes / 1024 ** 2), refused: refused ? "yes" : "no" } }, now);
  } catch (e) { logEvent("error", "storage.platform_untold", { error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now); }
}

/**
 * Reserves `bytes` and `files` for one company, or throws QuotaExceeded (PlatformStorageFull when it is every company
 * together) and reserves nothing. Returns the function that gives the reservation back (for an upload that stored
 * nothing in the end).
 */
export async function reserveStorage(sql: Sql, tenantId: string, bytes: number, files: number, now: Date, most: StorageQuota = DEFAULT_STORAGE_QUOTA, platform: PlatformStorage = DEFAULT_PLATFORM_STORAGE): Promise<() => Promise<void>> {
  const release = async () => {
    await sql.run("UPDATE storage_use SET bytes = MAX(0, bytes - ?), files = MAX(0, files - ?), updated_at = ? WHERE tenant_id = ?", [bytes, files, now.toISOString(), tenantId]);
  };
  if (bytes <= 0 && files <= 0) return async () => undefined;
  await table(sql); await mailEndsTable(sql);
  const demo = await isDemo(sql, tenantId), quota = ownQuota(demo, most);
  const over = () => new QuotaExceeded(`this company's file storage is full (${quota.files} files, ${Math.floor(quota.bytes / 1024 ** 2)} MB at most); nothing was stored`);
  if (bytes > quota.bytes || files > quota.files) throw over();
  const room = platformRoom(demo, bytes, platform);
  // Both ceilings in the one statement that adds: companies uploading at once cannot pass the last free bytes together.
  const row = await sql.first<{ bytes: number }>(
    `INSERT INTO storage_use (tenant_id, bytes, files, updated_at) SELECT ?, ?, ?, ? WHERE ${room.sql} ON CONFLICT(tenant_id) DO UPDATE SET bytes = bytes + excluded.bytes, files = files + excluded.files, updated_at = excluded.updated_at WHERE storage_use.bytes + excluded.bytes <= ? AND storage_use.files + excluded.files <= ? RETURNING bytes`,
    [tenantId, bytes, files, now.toISOString(), ...room.params, quota.bytes, quota.files]);
  if (!row) {
    const own = await storageUse(sql, tenantId);
    if (own.bytes + bytes > quota.bytes || own.files + files > quota.files) throw over();
    await tellOperator(sql, now, platform, true);
    throw new PlatformStorageFull();
  }
  await tellOperator(sql, now, platform, false);
  return release;
}

/**
 * Whether an e-mail of `bytes` may still be kept for the company: under its own quota (its uploads and its kept mail
 * together) and under the platform's ceiling. The message's row is what counts it afterwards, so nothing is reserved; how
 * far deliveries at once can go past it is held by the address's daily quota (cloud/src/mail.ts).
 */
export async function mailRoom(sql: Sql, tenantId: string, bytes: number, now: Date, most: StorageQuota = DEFAULT_STORAGE_QUOTA, platform: PlatformStorage = DEFAULT_PLATFORM_STORAGE): Promise<boolean> {
  await table(sql); await mailEndsTable(sql);
  const demo = await isDemo(sql, tenantId), quota = ownQuota(demo, most), room = platformRoom(demo, bytes, platform);
  const r = await sql.first<{ own: number; free: number }>(
    `SELECT (SELECT COALESCE(SUM(bytes), 0) FROM storage_use WHERE tenant_id = ?) + ${MAIL} AND m.tenant_id = ?) AS own, CASE WHEN ${room.sql} THEN 1 ELSE 0 END AS free`,
    [tenantId, tenantId, ...room.params]);
  const free = Number(r?.free ?? 0) === 1;
  await tellOperator(sql, now, platform, !free);
  return free && Number(r?.own ?? Infinity) + bytes <= quota.bytes;
}

/** What a company has used, for its status. */
export async function storageUse(sql: Sql, tenantId: string): Promise<{ bytes: number; files: number }> {
  await table(sql);
  return (await sql.first<{ bytes: number; files: number }>("SELECT bytes, files FROM storage_use WHERE tenant_id = ?", [tenantId])) ?? { bytes: 0, files: 0 };
}
