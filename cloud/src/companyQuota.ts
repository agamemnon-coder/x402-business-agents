// How many people, invites and keys one company makes in a day, and has at all (P11-050; 26 Dec 2026). A stolen owner session
// that got past its passkey check, or a script gone wrong, must not fill a company with people and keys, nor send invites by the
// hundred in Purser's name. The numbers are far above what a company of a hundred people does on its busiest day. Counted from the
// company's own rows, so a request that failed counts nothing and the same person invited again is still one person.
//
// Past a number: 429 with the plain reason and the day it opens again. The platform may give one company more for some days
// (POST /v1/admin/tenants/{id}/quota). An owner who gets their access back with a recovery key, and a new company's first
// owner, are never held up by it. Making a company itself stays the operator's.
import { bump, type Caller } from "./auth.js";
import { oncePerDb } from "./oncePerDb.js";
import type { Sql } from "./store.js";

export const QUOTA = { people_day: 20, people: 250, invited_day: 20, invites_person_day: 10, keys_day: 30, keys: 100 } as const;
export const QUOTA_TIMES_MAX = 10, QUOTA_DAYS_MAX = 30;
/** Also in cloud/migrations/0157_quotas_and_bound_keys.sql and 0001_init.sql. */
export const COMPANY_QUOTAS_SCHEMA = "CREATE TABLE IF NOT EXISTS company_quotas (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), times INTEGER NOT NULL CHECK (times BETWEEN 2 AND 10), until TEXT NOT NULL, set_by TEXT NOT NULL, set_at TEXT NOT NULL, reason TEXT NOT NULL, PRIMARY KEY (tenant_id, id))";
const table = oncePerDb([COMPANY_QUOTAS_SCHEMA]);

/** Every route that makes a key. */
export const KEY_ROUTES: ReadonlySet<string> = new Set(["POST /v1/keys", "POST /v1/claude/connectors", "POST /v1/a2a/counterparties", "POST /v1/security/posture-keys", "POST /v1/security/auditor-keys", "POST /v1/security/flow-keys", "POST /v1/security/device-attest-keys", "POST /v1/security/device-read-keys"]);
const PEOPLE_ROUTE = "POST /v1/users", INVITE_ROUTE = "POST /v1/users/{id}/enrolment";

export async function setQuota(sql: Sql, a: { tenantId: string; times: number; days: number; reason: string; by: string; now: Date }): Promise<{ times: number; until: string }> {
  await table(sql);
  const until = new Date(a.now.getTime() + a.days * 86_400_000).toISOString();
  await sql.run("INSERT INTO company_quotas (tenant_id, id, times, until, set_by, set_at, reason) VALUES (?, 'main', ?, ?, ?, ?, ?) ON CONFLICT(tenant_id, id) DO UPDATE SET times = excluded.times, until = excluded.until, set_by = excluded.set_by, set_at = excluded.set_at, reason = excluded.reason", [a.tenantId, a.times, until, a.by, a.now.toISOString(), a.reason]);
  return { times: a.times, until };
}

/**
 * Why this request is one too many, in words, or null. The rows are counted before this one is written, so requests sent at
 * once all saw room (28 Dec 2026): of one minute's, no more than three times a day's number get this far, those that fail counted too. Each caller has its own count: one key's requests never keep an owner from adding somebody.
 */
export async function quotaRefusal(sql: Sql, c: Pick<Caller, "tenantId" | "purpose"> & { principal?: string }, route: string, params: readonly string[], now: Date): Promise<string | null> {
  const why = await rowsRefusal(sql, c, route, params, now);
  if (why || (route !== PEOPLE_ROUTE && !KEY_ROUTES.has(route)) || c.purpose === "recovery" || c.purpose === "first-owner") return why;
  const [what, most] = route === PEOPLE_ROUTE ? ["people", QUOTA.people_day] : ["keys", QUOTA.keys_day], minute = Math.floor(now.getTime() / 60_000) * 60;
  return (await bump(sql, `quota-${what}:${c.tenantId}:${c.principal ?? ""}`, minute, 1)) > 3 * most * ((await timesOf(sql, c.tenantId, now)) ?? 1) ? `your company made many ${what} at once; wait a minute and go on` : null;
}
const timesOf = async (sql: Sql, tenantId: string, now: Date): Promise<number | undefined> => (await sql.first<{ times: number }>("SELECT times FROM company_quotas WHERE tenant_id = ? AND id = 'main' AND until > ?", [tenantId, now.toISOString()]))?.times;
async function rowsRefusal(sql: Sql, c: Pick<Caller, "tenantId" | "purpose">, route: string, params: readonly string[], now: Date): Promise<string | null> {
  if ((route !== PEOPLE_ROUTE && route !== INVITE_ROUTE && !KEY_ROUTES.has(route)) || c.purpose === "recovery" || c.purpose === "first-owner") return null;
  await table(sql);
  const day = `${now.toISOString().slice(0, 10)}T00:00:00.000Z`, again = new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10), T = c.tenantId;
  const times = (await timesOf(sql, T, now)) ?? 1;
  const count = async (q: string, p: (string | number)[]): Promise<number> => (await sql.first<{ n: number }>(q, p))?.n ?? 0;
  const tomorrow = (what: string): string => `your company made ${what} today, which is the most in one day. You can go on from ${again} (UTC). Do you need more now? Ask Purser`;
  if (route === PEOPLE_ROUTE) {
    if (await count("SELECT COUNT(*) AS n FROM users WHERE tenant_id = ? AND created_at >= ?", [T, day]) >= QUOTA.people_day * times) return tomorrow(`${QUOTA.people_day * times} people`);
    return await count("SELECT COUNT(*) AS n FROM users WHERE tenant_id = ? AND erased_at IS NULL", [T]) >= QUOTA.people * times ? `your company has ${QUOTA.people * times} people here, which is the most. Remove somebody who left, or ask Purser` : null;
  }
  if (route === INVITE_ROUTE) {
    const who = params[0] ?? "";
    if (await count("SELECT COUNT(*) AS n FROM enrolments WHERE tenant_id = ? AND user_id = ? AND created_at >= ?", [T, who, day]) >= QUOTA.invites_person_day * times) return `this person got ${QUOTA.invites_person_day * times} invites today, which is the most in one day. The last one still works for half an hour after it was made. You can make another from ${again} (UTC)`;
    return await count("SELECT COUNT(DISTINCT user_id) AS n FROM enrolments WHERE tenant_id = ? AND user_id <> ? AND created_at >= ?", [T, who, day]) >= QUOTA.invited_day * times ? tomorrow(`invites for ${QUOTA.invited_day * times} people`) : null;
  }
  if (await count("SELECT COUNT(*) AS n FROM api_keys WHERE tenant_id = ? AND created_at >= ?", [T, day]) >= QUOTA.keys_day * times) return tomorrow(`${QUOTA.keys_day * times} keys`);
  return await count("SELECT COUNT(*) AS n FROM api_keys WHERE tenant_id = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)", [T, now.toISOString()]) >= QUOTA.keys * times ? `your company has ${QUOTA.keys * times} keys that work, which is the most. Stop the ones nobody uses in Settings, API keys` : null;
}
