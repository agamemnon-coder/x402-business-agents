// The sweep (the hands-on deployment's scheduled job, hourly): every visitor's company past its 24 hours is wiped, at
// most 50 a run. Its engine forgets everything (its ledger, documents and simulated bank), its rows leave every tenant
// table of the cloud, its documents and archive leave the document store (t/<id>/), and the company is marked swept,
// so its visitor token and any session it gave answer 410 from then on. Address salts older than 48 hours are deleted,
// and feedback older than 180 days (30 Nov; ./feedback.ts pruneFeedback).
//
// A company whose engine will not wipe is logged and left for the next run; the others are swept all the same.
import type { EngineApi } from "../engine/api.js";
import { logEvent } from "../log.js";
import { shredFileKeys } from "../sealedFiles.js";
import type { Blobs, Sql } from "../store.js";
import { TENANT_TABLES } from "../tenant.js";
import { pruneFeedback } from "./feedback.js";
import { dropOldSalts } from "./start.js";
import { EDGE_TENANT_TABLES, LAZY_TENANT_TABLES, legalHold, PURGE_ACCESS_TABLES, PURGE_BY_TENANT_COLUMN } from "../privacy.js";

/**
 * Why a test company's data must be kept (re-review, 22 Dec 2026), or null: "legal_hold" when a hold stands on it (POST
 * /v1/admin/tenants/{id}/legal-hold promises no one's data is erased while it stands), "hold_unreadable" when whether one
 * stands cannot be read (fail closed: kept). Asked just before every wipe, by the sweep and by "Delete now" (./pilotFive.ts).
 */
export async function keptByHold(sql: Sql, id: string): Promise<"legal_hold" | "hold_unreadable" | null> {
  try { return (await legalHold(sql, id)) !== null ? "legal_hold" : null; } catch { return "hold_unreadable"; }
}

/**
 * Tables beside the tenant tables that hold a test company's rows, deleted with it (each on its own: a database may not
 * have one yet). The pilot in 5 minutes' (./pilotFive.ts) rows too, its shared report included: a report's link ends
 * with its trial (pruneReports deletes one whose own end passed first).
 */
// 22 Dec 2026 (review a6246): the monthly report, its mail switch, the models seen and the bank files' record
// (filed_payouts: ids, a hash, times) go with a swept trial too.
// And every other table a real company's purge empties (../privacy.ts), the uploads' counts among them: "the engine and
// every row go" (docs/privacy/retention.md). test/pilot-five.test.ts reads the whole database after it. Each table once.
const SIDE_TABLES = [...new Set<string>(["engine_placements", "engine_checkpoint_resets", "engine_checkpoint_keys", "target_activations", "company_modes", "company_claude", ...LAZY_TENANT_TABLES, ...EDGE_TENANT_TABLES, ...PURGE_ACCESS_TABLES])];

/**
 * One test company erased: its documents and archive out of the document store, its rows out of every tenant table and
 * the side tables, then the company marked swept (its visitor token and any session answer 410 from then on). The engine
 * is wiped before (by the caller). Throws when a delete fails, before the mark, so a later sweep finishes it.
 */
export async function wipeTryCompany(a: { sql: Sql; blobs: Blobs; id: string; now: Date }): Promise<void> {
  const { sql, blobs, id, now } = a;
  // The keys of its files first (../sealedFiles.ts): from here on no copy of one opens.
  await shredFileKeys(sql, id);
  for (const key of await blobs.list(`t/${id}/`)) await blobs.delete(key);
  for (const key of await blobs.list(`exports/${id}/`)) await blobs.delete(key);
  await sql.batch([
    ...TENANT_TABLES.filter((t) => t !== "users").map((t) => ({ sql: `DELETE FROM ${t} WHERE tenant_id = ?`, params: [id] })),
    { sql: "DELETE FROM challenges WHERE tenant_id = ?", params: [id] },
    { sql: "DELETE FROM users WHERE tenant_id = ?", params: [id] },
  ]);
  // The security review's tables (30 Nov), on a database that may not have them yet: the engine's placement, its
  // checkpoint resets and keys, and any waiting alert target; each one on its own. Only a table that does not exist yet
  // is passed by; any other failure stops here, before the company is marked swept, so the next sweep tries again
  // (money-path review, M3).
  for (const table of [...new Set([...SIDE_TABLES, ...PURGE_BY_TENANT_COLUMN])]) {
    try { await sql.run(`DELETE FROM ${table} WHERE ${(PURGE_BY_TENANT_COLUMN as readonly string[]).includes(table) ? "tenant" : "tenant_id"} = ?`, [id]); } catch (e) {
      if (!/no such table/i.test(e instanceof Error ? e.message : String(e))) throw e;
    }
  }
  // Last: marked swept. Until here every step may be run again.
  await sql.batch([
    { sql: "UPDATE tenants SET name = '[swept]', closed_at = ? WHERE id = ?", params: [now.toISOString(), id] },
    { sql: "UPDATE try_companies SET wiped_at = ? WHERE tenant_id = ?", params: [now.toISOString(), id] },
  ]);
}

/**
 * Shared trial reports past their end (./pilotFive.ts): deleted, except a company's under a legal hold (its link was
 * revoked, its report kept). The holds unreadable: the whole delete fails and nothing is deleted (fail closed).
 */
async function pruneReports(sql: Sql, now: Date): Promise<number> {
  try { return (await sql.run("DELETE FROM pilot_five_reports WHERE expires_at <= ? AND tenant_id NOT IN (SELECT tenant_id FROM legal_holds)", [now.toISOString()])).changes; } catch (e) {
    // Logged without an id of a person or a report's content: the store's own words only, cut short.
    logEvent("error", "try_report_prune_failed", { error: (e instanceof Error ? e.message : String(e)).slice(0, 200) }, now);
    return 0;
  }
}

export const SWEEP_BATCH = 50;

export async function sweepTry(a: {
  sql: Sql; blobs: Blobs; engine?: (tenantId: string) => Pick<EngineApi, "wipe">; now: Date; batch?: number;
  /** Lane A's spend ledger: reservations older than 10 minutes settled at their full amount (cloud/src/engine/spend.ts). */
  settle?: (sql: Sql, now: Date) => Promise<unknown>;
}): Promise<{ swept: string[]; salts_dropped: number; feedback_dropped: number }> {
  const { sql, blobs, now } = a;
  // A company under a legal hold is passed by (and asked again just before its wipe below): its data is kept until the
  // hold is released, and the next sweep erases it then.
  const due = await sql.all<{ tenant_id: string }>("SELECT tenant_id FROM try_companies WHERE wiped_at IS NULL AND expires_at <= ? AND tenant_id NOT IN (SELECT tenant_id FROM legal_holds) ORDER BY sweep_tries, expires_at LIMIT ?", [now.toISOString(), a.batch ?? SWEEP_BATCH]);
  const swept: string[] = [];
  for (const { tenant_id: id } of due) {
    if (await keptByHold(sql, id)) { logEvent("info", "try_sweep_legal_hold", { tenant: id }, now); continue; }
    if (a.engine) {
      try { await a.engine(id).wipe(); } catch (e) {
        logEvent("error", "try_sweep_wipe_failed", { tenant: id, error: e instanceof Error ? e.message : String(e) }, now);
        await sql.run("UPDATE try_companies SET sweep_tries = sweep_tries + 1 WHERE tenant_id = ?", [id]);
        continue;
      }
    }
    try {
      if (await keptByHold(sql, id)) { logEvent("info", "try_sweep_legal_hold", { tenant: id }, now); continue; }
      await wipeTryCompany({ sql, blobs, id, now });
      swept.push(id);
    } catch (e) {
      logEvent("error", "try_sweep_failed", { tenant: id, error: e instanceof Error ? e.message : String(e) }, now);
    }
  }
  const salts = await dropOldSalts(sql, now);
  await pruneReports(sql, now);
  // Feedback past its 180 days; a failure here is logged and never keeps the settlement below from running.
  let feedback = 0;
  try { feedback = await pruneFeedback(sql, now); } catch (e) { logEvent("error", "try_feedback_prune_failed", { error: e instanceof Error ? e.message : String(e) }, now); }
  if (a.settle) {
    try { await a.settle(sql, now); } catch (e) { logEvent("error", "try_sweep_settle_failed", { error: e instanceof Error ? e.message : String(e) }, now); }
  }
  return { swept, salts_dropped: salts, feedback_dropped: feedback };
}
