// Purser Cloud's security event log (ASVS 4.0.3 V7.1.3, V7.1.4, V7.2.1, V7.2.2, V8.1.4, V11.1.8): one append-only D1
// table across the whole cloud, beside the per-company security_events the owners read. Each event is also a log line
// ("security.<kind>"). Authentication failures and successes, refusals, rate-limit hits, the platform admin's actions,
// key and policy changes, webhook signature failures and tamper alarms: who (a key id, a user id, "platform:<admin key
// id>"), from where (the address cut to its network), which route, what status; never a secret, never a body.
//
// Append-only in the database itself: a trigger refuses every UPDATE, and a DELETE of a row less than a year old. A row
// is never written by anything but recordSecurityEvent.
//
// Rows stay a year, so what anyone can cause is capped for all strangers together (24 Dec 2026, STRANGER_KINDS): a caller
// nobody knows, one who only names a company (its own pool: a flood at one company hides nothing of another's), the /try
// test companies anyone may start and the demo company anyone may read. A company's own people, keys and runners, its
// payments and every alarm are never under that cap. What is left out is said: one log.suppressed row when it starts, one
// a day with how many and the first few of them, and an alarm when shared rows are used up. What a protection reads is
// never cut: events that name a company are counted by the minute (missedEvents) for Sentinel Guard (./guard.ts) and the
// company's own signals (./securitySignals.ts). A planted honeytoken (HONEYTOKEN_IDS) has rows and an alarm of its own.
//
// Alarms: each event adds to a counter per rule and window (src/lib/securityEvents.ts); the event that reaches a rule's
// threshold writes one "alarm.raised" row and an error log line. GET /v1/health shows how many alarms were raised in the
// last 24 hours (a count, no company, no address), so an uptime monitor can watch it; the platform admin reads the rows
// with GET /v1/admin/security-log. Writing an event never fails the request it is about.
import { firstDay, noteAlarmPush } from "./alarmPush.js";
import { oncePerDb } from "./oncePerDb.js";
import { bump } from "./auth.js";
import { logEvent } from "./log.js";
import type { Sql } from "./store.js";
import { alarmRules, cleanDetail, DEFAULT_ALARM_RULES, STRANGER_KINDS, STRANGER_NETWORK_ROWS_PER_HOUR, STRANGER_RESERVED_PER_HOUR, STRANGER_SHARED_PER_DAY, STRANGER_SHARED_PER_HOUR, truncatedIp, windowStart, type AlarmRule, type SecurityKind } from "../../src/lib/securityEvents.js";

/** How long a row is kept at least: the trigger refuses to delete a younger one. */
export const SECURITY_LOG_KEEP_DAYS = 365;
/** Rows per kind and network per minute (strangers: STRANGER_ROWS_PER_HOUR); past it the event is still counted toward its alarm, not written again. */
export const SECURITY_LOG_ROWS_PER_MINUTE = 30;

/** Kinds of a /try test company's and the demo company's own use that are capped too: anyone can enter them. Payments and changes are not. */
const TRY_KINDS: ReadonlySet<SecurityKind> = new Set([...STRANGER_KINDS, "auth.success", "data.access", "data.export"]);
/** What is done about a payment, a payment stop or a limit, by whoever is signed in. */
const ABOUT_PAYMENTS = /^(POST|PUT|PATCH|DELETE) \/v1\/(engine|agents)\//;
const HOUR_SEC = 3600, DAY_SEC = 86_400;
const DEMO_TENANT = "t_demo_company"; // ./guest/guest.ts DEMO_TENANT, which imports more than a log should
/** Counters of what was left out: kept by the daily purge of old counters (./privacy.ts) until tellSuppressed has told them. */
export const DROPPED_COUNTERS = ["seclog-dropped", "seclog-droppee"] as const; // from, and up to (not with)
const DROPPED = "seclog-dropped:", DROPPED_WHAT = "seclog-dropped-what:", MISSED = "seclog-missed:";
/** How many different events left out in a day are named in its log.suppressed row. */
const NAMED_PER_DAY = 10;

/** Whose share of the capped rows an event takes: "" for all strangers, a company only named, "try", "demo", or a planted
 * honeytoken's own. Null: not capped. */
function strangerPool(e: SecurityEvent): string | null {
  // An event marked as no alarm's, of no known caller, is a /try company's own session that ended (./securityAudit.ts).
  const open = e.tenant?.startsWith("t_try_") || (!e.actor && typeof e.detail?.alarm === "string") ? "try"
    // The demo company's guests and its public key are known callers, but anyone can be one; so is a guest signing in.
    : e.tenant === DEMO_TENANT || (e.kind === "auth.success" && !e.actor) ? "demo" : null;
  // What is done about a payment in a test company has a share of its own: other test companies cannot hide it.
  if (open === "try" && e.tenant && e.actor && ABOUT_PAYMENTS.test(e.route ?? "")) return TRY_KINDS.has(e.kind) ? e.tenant : null;
  if (open) return TRY_KINDS.has(e.kind) ? open : null;
  // The actor is set only once a caller is verified (./app.ts route); a refused sign-in has the company it named, no actor.
  if (e.actor || !STRANGER_KINDS.has(e.kind)) return null;
  return e.planted ? `honey:${e.planted}` : e.tenant ?? "";
}

const byWhom = (pool: string): Record<string, string> => pool === "try" ? { by: "test companies" } : pool === "demo" ? { by: "demo visitors" }
  : { by: "strangers", ...(pool.startsWith("honey:") ? { honeytoken_id: pool.slice(6) } : {}) };
const companyOf = (pool: string): string | null => (pool.startsWith("t_") ? pool : null);

/** Whether a stranger's event still gets its row. Its network's count goes first, so one network
 * cannot use up what is shared; once the shared rows are used up, only a network without a row that day gets one, from
 * what is kept for that, and an alarm says so. No counter is made for a network that gets no row then. */
async function strangerRow(sql: Sql, e: SecurityEvent, pool: string, ip: string, now: Date, rules: AlarmRule[]): Promise<boolean> {
  const hour = windowStart(now, HOUR_SEC), day = windowStart(now, DAY_SEC), of = `${e.kind}:${pool}`;
  const all = `seclog-all:${of}`, byDay = `seclog-day:${of}`, seen = `seclog-seen:${of}:${ip}`;
  let row: boolean;
  if ((await used(sql, all, hour)) < STRANGER_SHARED_PER_HOUR && (await used(sql, byDay, day)) < STRANGER_SHARED_PER_DAY) {
    row = (await bump(sql, `seclog-net:${of}:${ip}`, hour, 1)) <= STRANGER_NETWORK_ROWS_PER_HOUR
      && (await bump(sql, all, hour, 1)) <= STRANGER_SHARED_PER_HOUR && (await bump(sql, byDay, day, 1)) <= STRANGER_SHARED_PER_DAY;
  } else {
    row = !(await used(sql, seen, day)) && (await bump(sql, `seclog-kept:${of}`, hour, 1)) <= STRANGER_RESERVED_PER_HOUR;
    // Not for what visitors of the test companies and the demo read: that fills on an ordinary day.
    if (pool !== "try" && pool !== "demo") await countAlarms(sql, "log.suppressed", now, rules, of, { of: e.kind, ...byWhom(pool), ...(companyOf(pool) ? { tenant: companyOf(pool)! } : {}) });
  }
  if (row) { await bump(sql, seen, day, 1); return true; }
  // Kept under the day's end: told once that day is over (tellSuppressed).
  const over = day + DAY_SEC;
  const n = e.times ?? 1;
  if ((await bump(sql, `${DROPPED}${of}`, over, n)) === n) await suppressedRow(sql, pool, { of: e.kind, ...byWhom(pool), from: now.toISOString() }, now);
  if ((await used(sql, `seclog-named:${of}`, day)) < NAMED_PER_DAY) {
    const id = e.detail?.key_id ?? e.detail?.honeytoken_id;
    const what = `${DROPPED_WHAT}${of}:${[ip, (e.route ?? "").slice(0, 120), typeof id === "string" ? id.slice(0, 40) : ""].filter(Boolean).join(" ")}`;
    if (!(await used(sql, what, over)) && (await bump(sql, `seclog-named:${of}`, day, 1)) <= NAMED_PER_DAY) await bump(sql, what, over, 1);
  }
  if (companyOf(pool)) await countMissed(sql, pool, e, now);
  return false;
}

const used = async (sql: Sql, bucket: string, win: number): Promise<number> =>
  (await sql.first<{ count: number }>("SELECT count FROM rate_hits WHERE bucket = ? AND window_start = ?", [bucket, win]))?.count ?? 0;

const SUPPRESSED_ROW = "INSERT INTO security_log (at, kind, tenant_id, actor, ip, route, status, detail_json)";
const suppressedRow = (sql: Sql, pool: string, detail: Record<string, string | number>, now: Date): Promise<unknown> =>
  sql.run(`${SUPPRESSED_ROW} VALUES (?, 'log.suppressed', ?, 'security-log', 'unknown', NULL, NULL, ?)`, [now.toISOString(), companyOf(pool), JSON.stringify(detail)]);

/** An event left out that names a company, counted by the minute; with its passkey, when that passkey is the company's. */
async function countMissed(sql: Sql, tenant: string, e: SecurityEvent, now: Date): Promise<void> {
  const id = e.detail?.credential_id;
  const own = typeof id === "string" && !!(await sql.first("SELECT 1 AS x FROM credentials WHERE tenant_id = ? AND substr(credential_id, 1, 12) = ? LIMIT 1", [tenant, id.slice(0, 12)]));
  await bump(sql, `${MISSED}${tenant}:${e.kind}:${own ? id.slice(0, 12) : ""}`, windowStart(now, 60), 1);
}

export interface Missed { at: string; kind: string; credential: string | null; n: number }
/** The events naming this company that got no row, by minute, kind and passkey, newest first: about the last day's (./privacy.ts drops older counters). */
export async function missedEvents(sql: Sql, tenant: string, since: string): Promise<Missed[]> {
  const rows = await sql.all<{ bucket: string; window_start: number; count: number }>("SELECT bucket, window_start, count FROM rate_hits WHERE bucket >= ? AND bucket < ? AND window_start >= ? ORDER BY window_start DESC, bucket LIMIT 5000",
    [`${MISSED}${tenant}:`, `${MISSED}${tenant};`, windowStart(new Date(since), 60)]);
  return rows.map((r) => {
    const [kind = "", credential = ""] = r.bucket.slice(MISSED.length + tenant.length + 1).split(":");
    return { at: new Date(r.window_start * 1000).toISOString(), kind, credential: credential || null, n: r.count };
  });
}

/** One row for each kind of which rows were left out on a day that is over: how many, and the first few. The row and its
 * counter's end are one transaction, so a day is told once and never lost; one that fails is told by the next job. */
async function tellSuppressed(sql: Sql, now: Date): Promise<void> {
  const rows = await sql.all<{ bucket: string; window_start: number }>("SELECT bucket, window_start FROM rate_hits WHERE bucket >= ? AND bucket < 'seclog-dropped;' AND window_start <= ?", [DROPPED, Math.floor(now.getTime() / 1000)]);
  for (const { bucket, window_start: over } of rows) {
    const what = bucket.slice(DROPPED.length), [of = "", ...rest] = what.split(":"), pool = rest.join(":");
    const detail = { of, ...byWhom(pool), day: new Date((over - DAY_SEC) * 1000).toISOString().slice(0, 10) };
    const names = `${DROPPED_WHAT}${what}:`, named = [names, `${DROPPED_WHAT}${what};`, over];
    try {
      await sql.batch([
        { sql: `${SUPPRESSED_ROW} SELECT ?, 'log.suppressed', ?, 'security-log', 'unknown', NULL, NULL, json_set(?, '$.suppressed', count, '$.first', (SELECT group_concat(substr(bucket, ?), '; ') FROM rate_hits WHERE bucket >= ? AND bucket < ? AND window_start = ?)) FROM rate_hits WHERE bucket = ? AND window_start = ?`,
          params: [now.toISOString(), companyOf(pool), JSON.stringify(detail), names.length + 1, ...named, bucket, over] },
        { sql: "DELETE FROM rate_hits WHERE bucket >= ? AND bucket < ? AND window_start = ?", params: named },
        { sql: "DELETE FROM rate_hits WHERE bucket = ? AND window_start = ?", params: [bucket, over] },
      ]);
    } catch (x) {
      logEvent("error", "security_log_suppressed_untold", { of, day: detail.day, error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }, now);
    }
  }
}

/** Counts an event toward its alarms; `key` counts it apart from others of its kind, `about` is said in the alarm. */
async function countAlarms(sql: Sql, kind: SecurityKind, now: Date, rules: AlarmRule[], key = "", about: Record<string, string> = {}, times = 1): Promise<void> {
  for (const rule of rules.filter((r) => r.kinds.includes(kind))) {
    const win = windowStart(now, rule.windowSec);
    const n = await bump(sql, `secalarm:${rule.name}${key && `:${key}`}`, win, times);
    if (n < rule.threshold || n - times >= rule.threshold) continue;
    const alarm = { rule: rule.name, threshold: rule.threshold, window_sec: rule.windowSec, window_start: new Date(win * 1000).toISOString(), ...about };
    logEvent("error", "security.alarm", alarm, now);
    await sql.run("INSERT INTO security_log (at, kind, tenant_id, actor, ip, route, status, detail_json) VALUES (?, 'alarm.raised', NULL, 'security-log', ?, NULL, NULL, ?)", [now.toISOString(), "unknown", JSON.stringify(alarm)]);
  }
}

/** The table, its index and the two triggers that keep it append-only: one statement each (also cloud/migrations/0006_security_log.sql). */
export const SECURITY_LOG_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS security_log (seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, tenant_id TEXT, actor TEXT, ip TEXT NOT NULL, route TEXT, status INTEGER, detail_json TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS security_log_by_kind ON security_log (kind, at)",
  "CREATE TRIGGER IF NOT EXISTS security_log_no_update BEFORE UPDATE ON security_log BEGIN SELECT RAISE(ABORT, 'security_log is append-only'); END",
  `CREATE TRIGGER IF NOT EXISTS security_log_keep BEFORE DELETE ON security_log WHEN OLD.at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-${SECURITY_LOG_KEEP_DAYS} days') BEGIN SELECT RAISE(ABORT, 'security_log rows are kept a year'); END`,
];

export const securityLogTable = oncePerDb(SECURITY_LOG_SCHEMA);

export interface SecurityEvent {
  kind: SecurityKind;
  tenant?: string | null;
  /** Who: a key id, a user id, "platform:<admin key id>", "anonymous". Never a token. */
  actor?: string | null;
  /** The caller's full address: only its network is kept. */
  ip?: string | null;
  route?: string | null;
  status?: number | null;
  detail?: Record<string, unknown>;
  /** Recorded, with its alarm, but no push to the platform owner's phone (./alarmPush.ts). Not kept. */
  quiet?: boolean;
  /** How many of them this one stands for (refusedAtEdge): that many count toward the alarm. Absent: one. */
  times?: number;
  /** The id of a honeytoken the operator planted (HONEYTOKEN_IDS), when that is what was used. */
  planted?: string;
}

/** What this isolate turned away at the address limit and has not written yet, per database. */
const atEdge = new WeakMap<Sql, { minute: number; step: number; waiting: number; written: number }>();
/** Until one isolate has written this many in a minute (the alarm's own threshold), at most 15 wait uncounted. */
const EDGE_EXACT = 200, EDGE_STEP = 16;

/**
 * One request Cloudflare's address limit turned away: counted here, and written for 1, 2, 4, 8 and then every 16 of
 * them at once, and past the alarm's threshold for twice as many each time: a flood of 5,000 a minute is some twenty
 * events, not 5,000 (24 Dec 2026), and 200 across a few isolates still raise the alarm. Answers how many to write now, or
 * 0. What still waits goes with the next one within the minute or the one after; older ones are not counted into a later
 * alarm window (each has its own log line).
 */
export function refusedAtEdge(sql: Sql, now: Date): number {
  const minute = Math.floor(now.getTime() / 60_000);
  const s = atEdge.get(sql) ?? { minute, step: 1, waiting: 0, written: 0 };
  atEdge.set(sql, s);
  if (s.minute !== minute) Object.assign(s, { minute, step: 1, written: 0, waiting: minute - s.minute > 1 ? 0 : s.waiting });
  if (++s.waiting < s.step) return 0;
  const n = s.waiting;
  s.written += n;
  Object.assign(s, { waiting: 0, step: s.written < EDGE_EXACT ? Math.min(s.step * 2, EDGE_STEP) : s.step * 2 });
  return n;
}

/** Writes one event (and its alarm, when it crosses a threshold). Never throws: a log that fails is logged, nothing more. */
export async function recordSecurityEvent(sql: Sql, e: SecurityEvent, now: Date, rules: AlarmRule[] = DEFAULT_ALARM_RULES): Promise<void> {
  const ip = truncatedIp(e.ip);
  const times = e.times ?? 1;
  const detail = cleanDetail(times > 1 ? { times, ...e.detail } : e.detail);
  const iso = now.toISOString();
  const warn = e.kind.endsWith("failure") || e.kind === "access.denied" || e.kind === "rate.limited";
  logEvent(e.kind === "tamper.alarm" ? "error" : warn ? "warn" : "info", `security.${e.kind}`, { tenant: e.tenant ?? null, actor: e.actor ?? null, ip, route: e.route ?? null, status: e.status ?? null, ...detail }, now);
  try {
    await securityLogTable(sql);
    const minute = Math.floor(now.getTime() / 60_000) * 60;
    const pool = strangerPool(e);
    // A known caller's count is their company's own: a stranger on the same network cannot use it up.
    const mine = e.actor ? `:${e.tenant ?? ""}` : "";
    if (pool === null ? (await bump(sql, `seclog:${e.kind}:${ip}${mine}`, minute, 1)) <= SECURITY_LOG_ROWS_PER_MINUTE : await strangerRow(sql, e, pool, ip, now, rules)) {
      await sql.run("INSERT INTO security_log (at, kind, tenant_id, actor, ip, route, status, detail_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [iso, e.kind, e.tenant ?? null, (e.actor ?? "").slice(0, 80) || null, ip, (e.route ?? "").slice(0, 120) || null, e.status ?? null, JSON.stringify(detail)]);
    }
    // A honeytoken's alarm names it; a planted one is counted on its own, so no other can have raised its alarm already.
    const honey: Record<string, string> = typeof detail.honeytoken_id === "string" ? { honeytoken_id: detail.honeytoken_id } : {};
    // What a new or a sandbox company does and no protection failed at is in the log above, and is no alarm of /v1/health either (./alarmPush.ts startsAfresh; 29 Dec 2026: each pilot's first payment turned it red for a day).
    if (!(await firstDay(sql, e, now))) await countAlarms(sql, e.kind, now, rules, e.planted ?? "", e.planted ? { ...honey, planted: "yes" } : honey, times);
  } catch (x) {
    logEvent("error", "security_log_failed", { kind: e.kind, error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }, now);
  }
  // The platform owner's phone, for the loud rules only (./alarmPush.ts); on its own, so a row that failed never keeps it back.
  await noteAlarmPush(sql, e, now, rules);
}

// Standing findings (22 Dec 2026): the same integrity finding of the same company, found again on every engine start
// (ten smoke-test companies whose records a replaced checkpoint key had signed: about 1,000 alarms a day since 5 Dec),
// drowned any real alarm. One finding is the company, its kind ("what") and every detail that names it (the checkpoint
// n and id, the key log's head): recorded and raised when it first appears, then at most once a day while it stands.
// Never quieter than that: a new company, a new kind or any changed detail is a new finding and alarms at once; the
// engine refuses exactly as before (the caller decides that, not this); a database that does not answer is told, as a
// fresh alarm, never skipped. Each start that finds it again is counted (seen) and logged; the health stays false while
// it stands; the platform admin's log marks a daily repeat as standing, apart from new ones.
export const SECURITY_FINDINGS_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS security_findings (tenant_id TEXT NOT NULL, what TEXT NOT NULL, fingerprint TEXT NOT NULL, first_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, last_raised_at TEXT, seen INTEGER NOT NULL DEFAULT 0, raised INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, what, fingerprint))",
  "CREATE INDEX IF NOT EXISTS security_findings_by_seen ON security_findings (last_seen_at)",
];
const findingsTable = oncePerDb(SECURITY_FINDINGS_SCHEMA);
/** A standing finding is raised again once this long has passed since it was last raised. */
export const STANDING_REPEAT_MS = 24 * 3_600_000;
/** One not found for this long no longer stands (the window readSecurityLog lists the standing ones in). */
const STANDING_GONE_MS = 7 * STANDING_REPEAT_MS;

export interface Finding {
  tenant: string;
  /** Its kind: the event detail's "what" (audit_anchor_unsigned, keylog_bad_head, ...). */
  what: string;
  /** Everything that names this finding: any change in it is a new finding (n, checkpoint id, the key log's head). */
  key: Record<string, string | number | null>;
  event: SecurityEvent;
}

/** One finding: raised (with its event and alarm) the first time and once a day after; counted and logged otherwise. Never throws. */
export async function recordFinding(sql: Sql, f: Finding, now: Date, rules: AlarmRule[] = DEFAULT_ALARM_RULES): Promise<{ raised: boolean; standing: boolean }> {
  const iso = now.toISOString();
  let claimed: { first_at: string; seen: number; raised: number } | null, back = false;
  try {
    // SHA-256 of every detail that names it, whole (a stored head is long): one byte changed is another finding.
    const canon = JSON.stringify(Object.keys(f.key).sort().map((k) => [k, f.key[k] ?? null]));
    const fingerprint = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canon)))].map((b) => b.toString(16).padStart(2, "0")).join("");
    await findingsTable(sql);
    // Not found for a week and found again: it was over, so this is a new alarm, not a repeat (24 Dec 2026).
    const before = await sql.first<{ last_seen_at: string }>("SELECT last_seen_at FROM security_findings WHERE tenant_id = ? AND what = ? AND fingerprint = ?", [f.tenant, f.what, fingerprint]);
    back = !!before && now.getTime() - Date.parse(before.last_seen_at) > STANDING_GONE_MS;
    await sql.run(`INSERT INTO security_findings (tenant_id, what, fingerprint, first_at, last_seen_at, last_raised_at, seen, raised) VALUES (?, ?, ?, ?, ?, NULL, 1, 0)
      ON CONFLICT(tenant_id, what, fingerprint) DO UPDATE SET last_seen_at = excluded.last_seen_at, seen = security_findings.seen + 1`, [f.tenant, f.what, fingerprint, iso, iso]);
    // The raise is claimed in one conditional write: of two starts at the same moment, one raises.
    const cutoff = new Date(now.getTime() - STANDING_REPEAT_MS).toISOString();
    const won = (await sql.run("UPDATE security_findings SET last_raised_at = ?, raised = raised + 1 WHERE tenant_id = ? AND what = ? AND fingerprint = ? AND (last_raised_at IS NULL OR last_raised_at <= ?)",
      [iso, f.tenant, f.what, fingerprint, cutoff])).changes === 1;
    const row = await sql.first<{ first_at: string; seen: number; raised: number }>("SELECT first_at, seen, raised FROM security_findings WHERE tenant_id = ? AND what = ? AND fingerprint = ?", [f.tenant, f.what, fingerprint]);
    if (!row) throw new Error("the finding was not kept");
    if (!won) {
      logEvent("warn", "security.finding_standing", { tenant: f.tenant, what: f.what, since: row.first_at, seen: row.seen }, now);
      return { raised: false, standing: true };
    }
    claimed = row;
  } catch (x) {
    // The database did not answer: told as a fresh alarm, never skipped.
    logEvent("error", "security_finding_unchecked", { tenant: f.tenant, what: f.what, error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }, now);
    claimed = null;
  }
  const standing = !!claimed && claimed.raised > 1 && !back;
  const detail = { ...(f.event.detail ?? {}), standing, ...(claimed ? { first_at: claimed.first_at, seen: claimed.seen } : {}) };
  await recordSecurityEvent(sql, { ...f.event, detail }, now, rules);
  return { raised: true, standing };
}

/** The findings found again in the last `hours`: they stand, and the health says so. */
export async function standingFindings(sql: Sql, now: Date, hours = 24): Promise<{ tenant_id: string; what: string; first_at: string; last_seen_at: string; last_raised_at: string | null; seen: number; raised: number }[]> {
  await findingsTable(sql);
  const since = new Date(now.getTime() - hours * 3_600_000).toISOString();
  return sql.all("SELECT tenant_id, what, first_at, last_seen_at, last_raised_at, seen, raised FROM security_findings WHERE last_seen_at > ? ORDER BY first_at", [since]);
}

/** Alarms raised in the last `hours`, in all and per rule: for /v1/health (counts only). */
export async function securityAlarms(sql: Sql, now: Date, hours = 24): Promise<{ last_24h: number; rules: Record<string, number> }> {
  await securityLogTable(sql);
  const since = new Date(now.getTime() - hours * 3_600_000).toISOString();
  const rows = await sql.all<{ detail_json: string }>("SELECT detail_json FROM security_log WHERE kind = 'alarm.raised' AND at > ? ORDER BY seq", [since]);
  const rules: Record<string, number> = {};
  for (const r of rows) { const name = String((JSON.parse(r.detail_json) as { rule?: string }).rule ?? "unknown"); rules[name] = (rules[name] ?? 0) + 1; }
  return { last_24h: rows.length, rules };
}

/** The log for the platform admin, newest first: by kind and since a time, at most 500 rows. */
export async function readSecurityLog(sql: Sql, q: { kind?: string | null; since?: string | null; limit?: number }, now: Date = new Date()): Promise<{ items: Record<string, unknown>[]; standing: Awaited<ReturnType<typeof standingFindings>> }> {
  await securityLogTable(sql);
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (q.kind) { where.push("kind = ?"); params.push(q.kind); }
  if (q.since) { where.push("at >= ?"); params.push(q.since); }
  const rows = await sql.all<{ seq: number; at: string; kind: string; tenant_id: string | null; actor: string | null; ip: string; route: string | null; status: number | null; detail_json: string }>(
    `SELECT seq, at, kind, tenant_id, actor, ip, route, status, detail_json FROM security_log${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY seq DESC LIMIT ?`,
    [...params, Math.min(500, Math.max(1, q.limit ?? 100))]);
  // A standing finding's daily repeat is marked, and the findings that stand are listed on their own: a new one shows in one look.
  return {
    items: rows.map(({ detail_json, ...r }) => { const detail = JSON.parse(detail_json) as Record<string, unknown>; return { ...r, standing: detail.standing === true, detail }; }),
    standing: await standingFindings(sql, now, 24 * 7),
  };
}

/** Rows past their year go (the daily job). The trigger refuses any younger one, whatever asks. */
export async function pruneSecurityLog(sql: Sql, now: Date): Promise<number> {
  await securityLogTable(sql);
  // Never in the way of the year's prune below.
  try { await tellSuppressed(sql, now); } catch (x) { logEvent("error", "security_log_suppressed_untold", { error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }, now); }
  const before = new Date(now.getTime() - (SECURITY_LOG_KEEP_DAYS + 1) * 86_400_000).toISOString();
  // A finding not found again for as long goes too; one that still stands is seen on every start, so it stays.
  await findingsTable(sql);
  await sql.run("DELETE FROM security_findings WHERE last_seen_at < ?", [before]);
  return (await sql.run("DELETE FROM security_log WHERE at < ?", [before])).changes;
}

export { alarmRules };
