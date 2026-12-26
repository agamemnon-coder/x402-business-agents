// How a company's people, keys and agents normally act, as Sentinel Guard keeps it (25 Dec 2026, P20-010;
// src/guard/behaviour.ts holds the rules): one short row for each, counts of days and nothing of a single act, written
// over once a day from the company's own rows (invariant 4: each query names the company). It goes with the company, a
// person's with their erasure, and it is in the company's export and in the person's own file (./privacy.ts). No model sees it.

import { AUDIT_EVENTS, actOfAudit, actOfLog, BASELINE_DAYS, LOG_KINDS, makeBaselines, readBaseline, type ActIn, type Baseline } from "../../src/guard/behaviour.js";
import { auditRowEvents, securityLogEvent } from "../../src/guard/events.js";
import { oncePerDb } from "./oncePerDb.js";
import { securityLogTable } from "./securityLog.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

export const BASELINE_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS guard_baselines (tenant_id TEXT NOT NULL, who TEXT NOT NULL, made_at TEXT NOT NULL, baseline_json TEXT NOT NULL, PRIMARY KEY (tenant_id, who))",
];
export const baselineTable = oncePerDb(BASELINE_SCHEMA);

/** What these payments take out, in euros, from the company's own ledger rows; one whose row does not say is left out. */
export async function amountsOf(sql: Sql, tenantId: string, proposals: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>(), ids = [...new Set(proposals)], db = new TenantDb(sql, tenantId);
  try {
    for (let i = 0; i < ids.length; i += 60) {
      for (const r of await db.select<{ subject: string; payload_json: string }>("audit_rows", { event: "proposal.created", subject: { in: ids.slice(i, i + 60) } })) {
        const e = auditRowEvents(tenantId, { seq: 0, ts: "2026-01-01T00:00:00.000Z", actor: "system", event: "proposal.created", ...r })[0];
        if (e?.eur !== undefined) out.set(r.subject, e.eur);
      }
    }
  } catch { /* no synced rows: no amount is known */ }
  return out;
}

/** Most rows of one sort a baseline is made from; past it the oldest days are left out, so there is less to judge by, never something false. */
export const BASELINE_ROWS_MAX = 20_000;
/** The rows of the security log that count, as groups: one for each who, act, country and hour, never the single row. */
const LOG_GROUPS = `SELECT actor, kind, CASE WHEN route LIKE '%/approve' THEN '/approve' ELSE '' END AS route, substr(at, 1, 13) AS hour, json_extract(detail_json, '$.country') AS geo
  FROM security_log WHERE tenant_id = ? AND kind IN (${LOG_KINDS.map(() => "?").join(", ")}) AND at >= ? AND at < ? AND actor IS NOT NULL GROUP BY 1, 2, 3, 4, 5 ORDER BY hour DESC LIMIT ?`;

/**
 * This company's baselines, made anew when they are a day old, from its own rows of BASELINE_DAYS days without the newest
 * day. What was kept before is written over; somebody who did nothing in all that time has none any more.
 */
export async function baselinesOf(sql: Sql, tenantId: string, now: Date): Promise<Map<string, Baseline>> {
  await baselineTable(sql);
  // The security log outlives a purged company: nothing is counted from it again.
  if (!(await sql.first("SELECT 1 AS here FROM tenants WHERE id = ? AND name <> '[purged]'", [tenantId]))) return new Map();
  const read = async () => (await sql.all<{ who: string; made_at: string; baseline_json: string }>("SELECT who, made_at, baseline_json FROM guard_baselines WHERE tenant_id = ?", [tenantId]));
  let rows = await read();
  // The time of the last making is a row of its own, so a company with nobody to judge is not counted again in every pass.
  const made = rows.find((r) => r.who === MADE)?.made_at;
  if (!made || Date.parse(made) <= now.getTime() - 86_400_000) {
    const until = new Date(now.getTime() - 86_400_000).toISOString(), since = new Date(now.getTime() - (BASELINE_DAYS + 1) * 86_400_000).toISOString(), acts: ActIn[] = [];
    await securityLogTable(sql);
    const at = (hour: string) => `${hour}:00:00.000Z`;
    for (const r of await sql.all<{ actor: string; kind: string; route: string; hour: string; geo: string | null }>(LOG_GROUPS, [tenantId, ...LOG_KINDS, since, until, BASELINE_ROWS_MAX])) {
      const e = securityLogEvent(tenantId, { seq: 1, at: at(r.hour), kind: r.kind, detail_json: JSON.stringify({ country: r.geo }), route: r.route, actor: r.actor }), act = actOfLog(r.kind, r.route, r.actor.startsWith("k"));
      if (e?.who && act) acts.push({ who: e.who, act, at: e.at, geo: e.geo });
    }
    const signed = await sql.all<{ actor: string; at: string; proposal: string }>("SELECT actor, at, json_extract(detail_json, '$.proposal') AS proposal FROM security_log WHERE tenant_id = ? AND kind = 'passkey.success' AND at >= ? AND at < ? AND json_extract(detail_json, '$.proposal') IS NOT NULL ORDER BY at DESC LIMIT 2000", [tenantId, since, until]);
    const eur = await amountsOf(sql, tenantId, signed.map((r) => r.proposal));
    for (const r of signed) { const x = eur.get(r.proposal); if (x !== undefined) acts.push({ who: r.actor, act: "approve", at: r.at, eur: x }); }
    try {
      for (const r of (await new TenantDb(sql, tenantId).upTo<{ seq: number; ts: string; actor: string; event: string; subject: string | null; payload_json: string }>("audit_rows", { event: { in: [...AUDIT_EVENTS] }, ts: { op: ">=", v: since } }, { order: ["seq"], desc: true, max: BASELINE_ROWS_MAX })).rows) {
        if (r.ts >= until || !actOfAudit(r.event)) continue;
        for (const e of auditRowEvents(tenantId, r)) if (e.who && e.act && !e.who.startsWith("passkey:")) acts.push({ who: e.who, act: e.act, at: e.at, eur: e.eur ?? null });
      }
    } catch { /* no synced rows */ }
    // Somebody who was erased or left has none, though the security log still knows their id.
    const here = new Set((await sql.all<{ id: string }>("SELECT u.id FROM users u LEFT JOIN people_access pa ON pa.tenant_id = u.tenant_id AND pa.user_id = u.id WHERE u.tenant_id = ? AND u.erased_at IS NULL AND pa.deactivated_at IS NULL", [tenantId])).map((u) => u.id));
    const iso = now.toISOString(), fresh = [...makeBaselines(acts)].filter(([who]) => !who.startsWith("u_") || here.has(who)).slice(0, 200);
    await sql.batch([{ sql: "DELETE FROM guard_baselines WHERE tenant_id = ?", params: [tenantId] },
      ...[...fresh, [MADE, null] as const].map(([who, b]) => ({ // Not for somebody erased, or a company purged, while this was counted.
        sql: `INSERT INTO guard_baselines (tenant_id, who, made_at, baseline_json) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM tenants WHERE id = ? AND name <> '[purged]')
          AND NOT EXISTS (SELECT 1 FROM users WHERE tenant_id = ? AND id = ? AND erased_at IS NOT NULL)`, params: [tenantId, who, iso, JSON.stringify(b), tenantId, tenantId, who] }))]);
    rows = await read();
  }
  return new Map(rows.flatMap((r) => { const b = r.who === MADE ? null : readBaseline(r.baseline_json); return b ? [[r.who, b] as const] : []; }));
}
/** The row that says when a company's baselines were last made: a word no person, key or agent can be called (src/guard/types.ts toGuardEvent). */
const MADE = "#made";
/** Baselines not made again for this long belong to a company where nothing happens any more: deleted by the daily job. */
export async function pruneBaselines(sql: Sql, now: Date): Promise<number> {
  await baselineTable(sql);
  return (await sql.run("DELETE FROM guard_baselines WHERE made_at < ?", [new Date(now.getTime() - BASELINE_DAYS * 86_400_000).toISOString()])).changes;
}
