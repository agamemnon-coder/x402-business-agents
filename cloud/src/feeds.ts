// Read-only links for a calendar and a spreadsheet (24 Dec 2026; migration 0081, docs/integrations/feeds.md): a
// calendar program or a sheet cannot sign in, so an owner makes a secret address that answers one file, and only that.
//
// What holds:
//   - the token is 256 random bits, shown once and kept as its SHA-256 only; an owner makes and revokes a link with a
//     fresh passkey assertion (./stepUp.ts), never a key; every owner is told, and it is in the security events;
//   - a link reads one file of one company (./feedFiles.ts): nothing it answers approves, pays or changes anything;
//   - an unknown, revoked or wrong-kind token and a closed company get the same 404, byte for byte;
//   - wrong tokens are counted per address and good ones per link; the answer is not to be stored, indexed or passed
//     on in a Referer; the token is in no log line (the route's pattern is logged, and ./log.ts cuts a token anywhere);
//   - the demo company and the visitors' test companies have no links.
// The same list for a program that can send a header: GET /v1/invoices.csv with a read key. Excel's Power Query keeps a
// "Basic" credential itself (learn.microsoft.com/power-query/connectors/web/web, read 24 Dec 2026), so that one route
// also takes the key as the password of Basic authentication (basicKeyAsBearer).
import { z } from "zod";
import { withinRate, type Caller } from "./auth.js";
import { randomToken, sha256Hex } from "./crypto.js";
import { CALENDAR_AHEAD_DAYS, CALENDAR_BACK_DAYS, CALENDAR_DONE_DAYS, CALENDAR_MAX, dayFrom, DONE, dueCalendar, invoicesCsv, SHEET_MAX, type FeedInvoice } from "./feedFiles.js";
import { isDemoTenant } from "./guest/guest.js";
import { edgeKey } from "./netKey.js";
import type { Sql } from "./store.js";
import { TenantDb, type Stmt } from "./tenant.js";
import { isTryTenant } from "./try/start.js";

export const FEED_KINDS = ["sheet", "calendar"] as const;
export type FeedKind = (typeof FEED_KINDS)[number];
/** Live links of one kind at once: one per calendar or sheet, not one per person of a large team. */
export const FEEDS_PER_KIND = 3;
/** Wrong tokens per address, all requests per address and per link: calendars and sheets ask about once an hour. */
export const FEED_MISSES_PER_MINUTE = 20, FEED_PER_ADDRESS_PER_MINUTE = 300, FEED_PER_LINK_PER_HOUR = 120;
export const FEED_TOKEN = /^pcfl_[A-Za-z0-9_-]{43}$/;
const FILE: Record<FeedKind, string> = { sheet: "invoices.csv", calendar: "due.ics" };
const TYPE: Record<FeedKind, string> = { sheet: "text/csv; charset=utf-8", calendar: "text/calendar; charset=utf-8" };
/** The public addresses, which answer HEAD as well (cloud/src/app.ts). */
export const FEED_PATH = /^\/v1\/feeds\/[^/]+\/(?:invoices\.csv|due\.ics)$/;

export class FeedRefused extends Error {
  constructor(readonly status: 403 | 404 | 409, readonly code: string, message: string) { super(message); }
}
interface LinkRow { id: string; kind: FeedKind; token_sha256: string; with_names: number; created_by: string; created_at: string; last_used_at: string | null; revoked_at: string | null }

export const FeedBody = z.strictObject({ kind: z.enum(FEED_KINDS), with_names: z.boolean().optional() });

/** Only a signed-in owner of a real company (the passkey is asked before the route, ./stepUp.ts). */
function owner(caller: Caller): string {
  if (caller.kind !== "session" || !caller.user || caller.role !== "owner" || caller.via) throw new FeedRefused(403, "session_only", "only a signed-in owner makes or stops a link, with their passkey; a key cannot");
  if (isDemoTenant(caller.tenantId) || isTryTenant(caller.tenantId)) throw new FeedRefused(403, "not_here", "a demo company has no links");
  return caller.user;
}

/** Makes a link: its address is answered here once and never again. */
export async function makeFeed(sql: Sql, caller: Caller, b: z.infer<typeof FeedBody>, origin: string, now: Date): Promise<{ id: string; kind: FeedKind; with_names: boolean; url: string }> {
  const by = owner(caller), db = new TenantDb(sql, caller.tenantId), iso = now.toISOString();
  const id = `fl_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, token = `pcfl_${randomToken(32)}`;
  // The sheet always names the supplier (that is what a list is for); a calendar does only when the owner says so.
  const names = b.kind === "sheet" || b.with_names === true;
  // The count is in the write itself, so two requests at once never make one link too many; so is the maker's own access,
  // so an owner who is deactivated, demoted or erased at the same moment leaves no link behind.
  const { changes } = await sql.run(`INSERT INTO feed_links (tenant_id, id, kind, token_sha256, with_names, created_by, created_at)
    SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM feed_links WHERE tenant_id = ? AND kind = ? AND revoked_at IS NULL) < ?
    AND EXISTS (SELECT 1 FROM users u WHERE u.tenant_id = ? AND u.id = ? AND u.role = 'owner' AND u.erased_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM people_access pa WHERE pa.tenant_id = ? AND pa.user_id = ? AND pa.deactivated_at IS NOT NULL)`,
  [db.tenantId, id, b.kind, await sha256Hex(token), names ? 1 : 0, by, iso, db.tenantId, b.kind, FEEDS_PER_KIND, db.tenantId, by, db.tenantId, by]);
  if (changes !== 1 && (await db.count("feed_links", { kind: b.kind, revoked_at: null })) < FEEDS_PER_KIND) throw new FeedRefused(403, "not_owner", "only an owner who still has access makes a link");
  if (changes !== 1) throw new FeedRefused(409, "too_many", `there are ${FEEDS_PER_KIND} links of this kind already; stop one first`);
  // Links stopped more than 90 days ago leave the list; the security events keep what happened.
  await db.apply([db.delete("feed_links", { revoked_at: { op: "<", v: dayFrom(now, -90) } })]);
  return { id, kind: b.kind, with_names: names, url: `${origin}/v1/feeds/${token}/${FILE[b.kind]}` };
}

/**
 * The links a person made stop with their access (./people.ts, ./privacy.ts): in the same write as their deactivation,
 * new role or erasure, with one security event that counts them. They had the address, and nobody can take it back.
 */
export function endFeedsOf(db: TenantDb, userId: string, by: string, reason: "deactivated" | "role_changed" | "erased", iso: string): Stmt[] {
  const mine = "FROM feed_links WHERE tenant_id = ? AND created_by = ? AND revoked_at IS NULL";
  return [
    { sql: `INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) SELECT ?, ?, ?, 'feed_link.revoked', ?, json_object('person', ?, 'reason', ?, 'links', COUNT(*)) ${mine} HAVING COUNT(*) > 0`,
      params: [db.tenantId, `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, iso, by, userId, reason, db.tenantId, userId] },
    db.update("feed_links", { created_by: userId, revoked_at: null }, { revoked_at: iso, revoked_by: by }),
  ];
}
/** How many links endFeedsOf stopped in that write, for the notice to every owner. */
export const feedsEndedAt = (db: TenantDb, userId: string, iso: string): Promise<number> => db.count("feed_links", { created_by: userId, revoked_at: iso });

/** Stops a link at once. */
export async function stopFeed(sql: Sql, caller: Caller, id: string, now: Date): Promise<{ id: string; kind: FeedKind }> {
  const by = owner(caller), db = new TenantDb(sql, caller.tenantId);
  const row = await db.one<LinkRow>("feed_links", { id });
  if (!row || (await db.change(db.update("feed_links", { id, revoked_at: null }, { revoked_at: now.toISOString(), revoked_by: by }))) !== 1) throw new FeedRefused(404, "not_found", "no such link");
  return { id, kind: row.kind };
}

/** The company's links, newest first; never a token or its hash. */
export async function feedsOf(sql: Sql, tenantId: string): Promise<Record<string, unknown>[]> {
  const rows = await new TenantDb(sql, tenantId).select<LinkRow>("feed_links", {}, { order: ["created_at", "id"], desc: true, limit: 50 });
  return rows.map((r) => ({ id: r.id, kind: r.kind, with_names: r.with_names === 1, created_by: r.created_by, created_at: r.created_at, last_used_at: r.last_used_at, revoked_at: r.revoked_at }));
}

const COLUMNS = "id, vendor, invoice_no, due_date, currency, total, status, updated_at, version, json_extract(body_json, '$.doc_kind') AS doc_kind";

/** The company's invoices as CSV, those due last first, at most SHEET_MAX. */
export async function sheetOf(db: TenantDb, sql: Sql): Promise<string> {
  const rows = await sql.all<FeedInvoice>(`SELECT ${COLUMNS} FROM invoices WHERE tenant_id = ? ORDER BY due_date DESC, id DESC LIMIT ?`, [db.tenantId, SHEET_MAX + 1]);
  return invoicesCsv(rows.slice(0, SHEET_MAX), rows.length > SHEET_MAX);
}

/** The company's calendar: what is open, nearest to today first when there is more than fits, and what was just paid. */
export async function calendarOf(db: TenantDb, sql: Sql, o: { origin: string; lang: "en" | "nl"; withNames: boolean; testMoney: boolean; now: Date }): Promise<string> {
  const today = dayFrom(o.now, 0), from = dayFrom(o.now, -CALENDAR_BACK_DAYS), to = dayFrom(o.now, CALENDAR_AHEAD_DAYS);
  const open = `tenant_id = ? AND status NOT IN (${DONE.map(() => "?").join(", ")}) AND due_date BETWEEN ? AND ? AND COALESCE(json_extract(body_json, '$.doc_kind'), '') <> 'credit_note'`;
  const params = [db.tenantId, ...DONE, from, to];
  const rows = await sql.all<FeedInvoice>(`SELECT ${COLUMNS} FROM invoices WHERE ${open} ORDER BY ABS(julianday(due_date) - julianday(?)), id LIMIT ?`, [...params, today, CALENDAR_MAX]);
  const all = rows.length < CALENDAR_MAX ? rows.length : Number((await sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM invoices WHERE ${open}`, params))?.n ?? rows.length);
  const done = await sql.all<FeedInvoice>(`SELECT ${COLUMNS} FROM invoices WHERE tenant_id = ? AND status IN (${DONE.map(() => "?").join(", ")}) AND updated_at >= ? AND due_date BETWEEN ? AND ? AND COALESCE(json_extract(body_json, '$.doc_kind'), '') <> 'credit_note' ORDER BY updated_at DESC, id LIMIT ?`,
    [db.tenantId, ...DONE, dayFrom(o.now, -CALENDAR_DONE_DAYS), from, to, CALENDAR_MAX]);
  return dueCalendar([...rows, ...done], { tenantId: db.tenantId, ...o, more: all - rows.length });
}

const HEADERS = { "cache-control": "private, no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow, noarchive", "x-content-type-options": "nosniff" };
const plain = (status: number, words: string, more: Record<string, string> = {}): Response => new Response(words, { status, headers: { ...HEADERS, "content-type": "text/plain; charset=utf-8", ...more } });
/** Every link that answers nothing answers this. */
const gone = (): Response => plain(404, "not found\n");

/** What a link answers. Everything that is not a live link of this kind is the same 404. */
export async function feedAnswer(sql: Sql, a: { token: string; kind: FeedKind; ip: string; origin: string; testMoney: boolean; now: Date }): Promise<Response> {
  const addr = edgeKey(a.ip);
  if (!(await withinRate(sql, `feed:${addr}`, a.now, { windowSec: 60, max: FEED_PER_ADDRESS_PER_MINUTE }))) return plain(429, "too many requests\n", { "retry-after": "60" });
  // Found by the hash of what was sent: no comparison with a stored secret, so nothing to time.
  const row = FEED_TOKEN.test(a.token) ? await sql.first<{ tenant_id: string; id: string; kind: FeedKind; with_names: number; last_used_at: string | null; language: string }>(
    "SELECT f.tenant_id, f.id, f.kind, f.with_names, f.last_used_at, t.language FROM feed_links f JOIN tenants t ON t.id = f.tenant_id WHERE f.token_sha256 = ? AND f.revoked_at IS NULL AND t.closed_at IS NULL", [await sha256Hex(a.token)]) : null;
  if (!row || row.kind !== a.kind || isDemoTenant(row.tenant_id) || isTryTenant(row.tenant_id)) {
    return (await withinRate(sql, `feedmiss:${addr}`, a.now, { windowSec: 60, max: FEED_MISSES_PER_MINUTE })) ? gone() : plain(429, "too many requests\n", { "retry-after": "60" });
  }
  if (!(await withinRate(sql, `feedlink:${row.id}`, a.now, { windowSec: 3600, max: FEED_PER_LINK_PER_HOUR }))) return plain(429, "too many requests\n", { "retry-after": "3600" });
  const db = new TenantDb(sql, row.tenant_id);
  const text = a.kind === "sheet" ? await sheetOf(db, sql) : await calendarOf(db, sql, { origin: a.origin, lang: row.language === "en" ? "en" : "nl", withNames: row.with_names === 1, testMoney: a.testMoney, now: a.now });
  // "Last used", to the hour: a write per request would tell the owner nothing more.
  if (!row.last_used_at || a.now.getTime() - Date.parse(row.last_used_at) >= 3_600_000) await db.change(db.update("feed_links", { id: row.id, revoked_at: null }, { last_used_at: a.now.toISOString() }));
  return new Response(text, { status: 200, headers: { ...HEADERS, "content-type": TYPE[a.kind], "content-disposition": `inline; filename="purser-${FILE[a.kind]}"` } });
}

/** The list with a key in the request's header (GET /v1/invoices.csv). */
export async function invoicesCsvAnswer(sql: Sql, db: TenantDb): Promise<Response> {
  return new Response(await sheetOf(db, sql), { status: 200, headers: { ...HEADERS, "content-type": TYPE.sheet, "content-disposition": 'attachment; filename="purser-invoices.csv"' } });
}

/**
 * GET /v1/invoices.csv only: an API key sent as the password of Basic authentication (any user name), as the Bearer key
 * it is. Every rule of a key then holds as always. Any other path, method or password is left as it came.
 */
export function basicKeyAsBearer(req: Request): Request {
  const m = /^Basic ([A-Za-z0-9+/=]{8,800})$/i.exec(req.headers.get("authorization") ?? "");
  if (!m || req.method !== "GET" || new URL(req.url).pathname !== "/v1/invoices.csv") return req;
  let key: string | undefined;
  try { key = /^[^:]*:(pck_[A-Za-z0-9_-]{6,300})$/.exec(atob(m[1]!))?.[1]; } catch { return req; }
  if (!key) return req;
  const headers = new Headers(req.headers);
  headers.set("authorization", `Bearer ${key}`);
  return new Request(req.url, { method: "GET", headers });
}
