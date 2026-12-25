// A person's active sessions (ASVS 4.0.3 V3.3.4): each passkey sign-in is recorded (when it began, until when (its idle
// end, moved on by each request: touchSession), the
// browser's user agent cut short and the network it came from, never the token), its id travels inside the signed
// session token, and a session whose row is ended or missing stops working at once (./auth.ts fromSession). The person
// lists them (GET /v1/sessions) and ends any one (DELETE /v1/sessions/{id}); sign-out ends them all, as before.
// The demo's guest and the hands-on demo's visitor sessions carry no id and are not listed. Nothing runs at import.
import { oncePerDb } from "./oncePerDb.js";
import type { Sql } from "./store.js";
import { randomToken } from "./crypto.js";
import { truncatedIp } from "../../src/lib/securityEvents.js";
import { idleWithin, securityChoicesTable } from "./securityChoices.js";

/** Also cloud/migrations/0011_sessions.sql (test/cloud-sessions.test.ts holds the two equal). */
export const SESSIONS_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, user_agent TEXT NOT NULL, ip TEXT NOT NULL, ended_at TEXT)",
  "CREATE INDEX IF NOT EXISTS sessions_by_user ON sessions (tenant_id, user_id, expires_at)",
];

const table = oncePerDb(SESSIONS_SCHEMA);
/** Makes the table where it is not there yet (an offboarding deletes a company's rows from it in one batch). */
export const ensureSessionsTable = (sql: Sql): Promise<void> => table(sql);

/** Records a new session; returns its id (for the token). */
export async function recordSession(sql: Sql, a: { tenantId: string; userId: string; userAgent: string | null; ip: string | null; now: Date; expiresAt: Date }): Promise<string> {
  await table(sql);
  const id = `ses_${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}`;
  const ua = (a.userAgent ?? "").replace(/[^\x20-\x7e]/g, "").slice(0, 160) || "unknown";
  await sql.run("INSERT INTO sessions (id, tenant_id, user_id, created_at, expires_at, user_agent, ip, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)",
    [id, a.tenantId, a.userId, a.now.toISOString(), a.expiresAt.toISOString(), ua, truncatedIp(a.ip)]);
  return id;
}

/** A session's idle end is written at most once a minute: a request a minute later than the last write moves it. */
export const SLIDE_STEP_MS = 60_000;

/**
 * A session's use (12 Dec 2026, ./auth.ts SESSION_IDLE_MS): "ended" when it is not live for this person (ended or
 * missing), "idle" when it sat idle past its row's expires_at (its idle end) or reached its absolute end. Live, and `slide`, its idle end moves to `idleMs` from now,
 * never past `absoluteEnd` (the token's own end); written only when it moves by SLIDE_STEP_MS or more, and only while
 * the row is still live (a sign-out at the same moment wins). Answers when it ends if nothing more happens. The company
 * may have made `idleMs` shorter for everyone (./securityChoices.ts), read here with the row itself.
 */
export async function touchSession(sql: Sql, a: { id: string; tenantId: string; userId: string; now: Date; idleMs: number; absoluteEnd: number; slide: boolean }): Promise<{ endsAt: number } | "ended" | "idle"> {
  await table(sql);
  await securityChoicesTable(sql);
  const r = await sql.first<{ ended_at: string | null; expires_at: string; idle: number | null }>("SELECT s.ended_at, s.expires_at, (SELECT c.idle_minutes FROM security_choices c WHERE c.tenant_id = s.tenant_id AND c.id = 'main') AS idle FROM sessions s WHERE s.id = ? AND s.tenant_id = ? AND s.user_id = ?", [a.id, a.tenantId, a.userId]);
  const now = a.now.getTime();
  const idleEnd = r ? Date.parse(r.expires_at) : NaN;
  if (!r || r.ended_at || !Number.isFinite(idleEnd)) return "ended";
  if (idleEnd <= now || a.absoluteEnd <= now) return "idle";
  const next = Math.min(a.absoluteEnd, now + idleWithin(a.idleMs, r.idle));
  // Where the company made it shorter its end also comes forward: a request under way at that moment may have written the longer one.
  if (!a.slide || (next - idleEnd < SLIDE_STEP_MS && !(r.idle && idleEnd - next >= SLIDE_STEP_MS))) return { endsAt: Math.min(idleEnd, a.absoluteEnd) };
  const iso = a.now.toISOString();
  const moved = await sql.run("UPDATE sessions SET expires_at = ? WHERE id = ? AND tenant_id = ? AND user_id = ? AND ended_at IS NULL AND expires_at > ?", [new Date(next).toISOString(), a.id, a.tenantId, a.userId, iso]);
  return moved.changes === 1 ? { endsAt: next } : "ended";
}

/** The person's live sessions, newest first (at most 50). */
export async function listSessions(sql: Sql, tenantId: string, userId: string, now: Date, current: string | null): Promise<{ id: string; created_at: string; expires_at: string; user_agent: string; ip: string; current: boolean }[]> {
  await table(sql);
  const rows = await sql.all<{ id: string; created_at: string; expires_at: string; user_agent: string; ip: string }>(
    "SELECT id, created_at, expires_at, user_agent, ip FROM sessions WHERE tenant_id = ? AND user_id = ? AND ended_at IS NULL AND expires_at > ? ORDER BY created_at DESC, id LIMIT 50", [tenantId, userId, now.toISOString()]);
  return rows.map((r) => ({ ...r, current: r.id === current }));
}

/** Ends one of the person's sessions; false when there is no such live session of theirs. */
export async function endSession(sql: Sql, tenantId: string, userId: string, id: string, now: Date): Promise<boolean> {
  await table(sql);
  return (await sql.run("UPDATE sessions SET ended_at = ? WHERE id = ? AND tenant_id = ? AND user_id = ? AND ended_at IS NULL", [now.toISOString(), id, tenantId, userId])).changes === 1;
}

/** Ends all of a person's sessions (sign-out, erasure): their tokens already stop through session_gen; this clears the list. */
export async function endAllSessions(sql: Sql, tenantId: string, userId: string, now: Date): Promise<void> {
  await table(sql);
  await sql.run("UPDATE sessions SET ended_at = ? WHERE tenant_id = ? AND user_id = ? AND ended_at IS NULL", [now.toISOString(), tenantId, userId]);
}

/** How long a session's row stays after it expired (./yourData.ts says the same, from here). */
export const SESSION_ROW_KEEP_MS = 86_400_000;
/** Rows a day past their expiry go (the daily job). */
export async function pruneSessions(sql: Sql, now: Date): Promise<number> {
  await table(sql);
  return (await sql.run("DELETE FROM sessions WHERE expires_at < ?", [new Date(now.getTime() - SESSION_ROW_KEEP_MS).toISOString()])).changes;
}
