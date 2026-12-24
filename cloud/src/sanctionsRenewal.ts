// The sanctions list renews itself (24 Dec 2026; docs/security/sanctions-screening.md "It renews itself"). Until then the
// list went stale after 7 days, for every company at once, unless a person updated, merged and deployed. Now the daily
// job fetches the EU's own file and stores it when it passes the same checks (./sanctionsFetch.ts). This file keeps the
// one row that says how that went, and answers it on GET /v1/health.
//
//   once a day    a row is claimed before the fetch: the hourly cron of purser-try, or two versions of the Worker at once,
//                 make one attempt in RENEW_EVERY_MS.
//   it failed     nothing about the list changes: not its text, not its date. The 7 days (sanctions.max_age_days) run on,
//                 and payments above the limit are held on day 7 as before. The owner's alarm reads this row (src/ops/uptime.ts).
//   it died       the row says 'running' first, so an attempt that ran the Worker out of memory or time is seen too.
//
// What each renewal stored is kept eight years, so the list a payment was screened against can be shown later:
// ./sanctionsHistory.ts. The row holds no company's data (one public list for all), so no query here carries a tenant id.
import type { RenewalCode, TwoWords } from "../../src/compliance/sanctions/renewalWords.js";
import { isRenewalCode, RENEWAL_WHY } from "../../src/compliance/sanctions/renewalWords.js";
import { logEvent } from "./log.js";
import { oncePerDb } from "./oncePerDb.js";
import type { Outbound } from "./monitor.js";
import type { FetchOptions } from "./sanctionsFetch.js";
import type { StoredListMeta } from "./sanctionsList.js";
import type { Sql } from "./store.js";

export const SANCTIONS_RENEWAL_TABLE = `CREATE TABLE IF NOT EXISTS sanctions_renewal (id TEXT PRIMARY KEY CHECK (id = 'current'), tried_at TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('running', 'renewed', 'failed')), code TEXT, failing_since TEXT, renewed_at TEXT)`;
const table = oncePerDb([SANCTIONS_RENEWAL_TABLE]);

/** One attempt a day: a little under 24 hours, so a cron that starts a minute early is not skipped. */
export const RENEW_EVERY_MS = 20 * 3_600_000;
/** An attempt that has said nothing for this long died. */
const RUNNING_MAX_MS = 15 * 60_000;
/** Without any attempt for this long, the daily job itself does not run (or waits for the platform freeze). */
const TRIED_MAX_MS = 48 * 3_600_000;

/** Why the list was not renewed: nothing about the list in force changed. */
export class RenewalRefused extends Error {
  constructor(readonly code: RenewalCode, message: string) { super(`${message}; the list in force stays`); this.name = "RenewalRefused"; }
}

interface Row { tried_at: string; state: "running" | "renewed" | "failed"; code: string | null; failing_since: string | null; renewed_at: string | null }

/**
 * The daily attempt. Null: one was made less than RENEW_EVERY_MS ago. Otherwise the list in force after a renewal, or the
 * code of why not (never thrown for a source that is down or refused: the row and the log say it).
 */
export async function renewSanctionsList(sql: Sql, fetchFn: Outbound, now: Date, o: FetchOptions = {}): Promise<{ renewed: StoredListMeta } | { failed: RenewalCode } | null> {
  await table(sql);
  const at = now.toISOString();
  const claim = await sql.run(`INSERT INTO sanctions_renewal (id, tried_at, state) VALUES ('current', ?, 'running')
    ON CONFLICT(id) DO UPDATE SET tried_at = excluded.tried_at, state = 'running',
      code = CASE WHEN sanctions_renewal.state = 'running' THEN COALESCE(sanctions_renewal.code, 'unfinished') ELSE sanctions_renewal.code END,
      failing_since = CASE WHEN sanctions_renewal.state = 'running' THEN COALESCE(sanctions_renewal.failing_since, sanctions_renewal.tried_at) ELSE sanctions_renewal.failing_since END
    WHERE sanctions_renewal.tried_at <= ?`, [at, new Date(now.getTime() - RENEW_EVERY_MS).toISOString()]);
  if (claim.changes !== 1) return null;
  try {
    const { fetchAndStore } = await import("./sanctionsFetch.js");
    const { meta, source, gone } = await fetchAndStore(sql, fetchFn, now, o);
    await sql.run("UPDATE sanctions_renewal SET state = 'renewed', code = NULL, failing_since = NULL, renewed_at = ? WHERE id = 'current' AND tried_at = ?", [at, at]);
    logEvent("info", "sanctions_list_renewed", { version: meta.version, sha256: meta.sha256.slice(0, 16), entries: meta.entries, source: source.url, source_sha256: source.sha256, source_bytes: source.bytes, source_generated_at: source.generated_at, fetched_at: source.fetched_at, gone_entries: gone.entries, gone_names: gone.names });
    return { renewed: meta };
  } catch (e) {
    const code: RenewalCode = e instanceof RenewalRefused ? e.code : "not_stored";
    logEvent("error", "sanctions_list_not_renewed", { code, error: (e instanceof Error ? e.message : String(e)).slice(0, 300) });
    await sql.run("UPDATE sanctions_renewal SET state = 'failed', code = ?, failing_since = COALESCE(failing_since, ?) WHERE id = 'current' AND tried_at = ?", [code, at, at]);
    return { failed: code };
  }
}

export interface RenewalHealth { ok: boolean; code: RenewalCode | null; tried_at: string | null; failing_since: string | null; renewed_at: string | null; words: TwoWords }

/** How the renewal stands, for GET /v1/health: this code's own words, never the source's answer. */
export async function renewalHealth(sql: Sql, now: Date): Promise<RenewalHealth> {
  let r: Row | null;
  try {
    await table(sql);
    r = await sql.first<Row>("SELECT tried_at, state, code, failing_since, renewed_at FROM sanctions_renewal WHERE id = 'current'");
  } catch {
    // The database did not say: that is no attempt that failed, and no job that did not run.
    return { ok: false, code: "unread", tried_at: null, failing_since: null, renewed_at: null, words: RENEWAL_WHY.unread };
  }
  const since = r ? now.getTime() - Date.parse(r.tried_at) : Infinity;
  const code: RenewalCode | null = !r || since > TRIED_MAX_MS ? "not_tried"
    : r.state === "running" && since > RUNNING_MAX_MS ? "unfinished"
      : r.failing_since || r.state === "failed" ? (isRenewalCode(r.code) ? r.code : "unfinished") : null;
  return {
    ok: code === null, code, tried_at: r?.tried_at ?? null, failing_since: r?.failing_since ?? null, renewed_at: r?.renewed_at ?? null,
    words: code ? RENEWAL_WHY[code] : { en: "The list renews itself every day.", nl: "De lijst vernieuwt zichzelf elke dag." },
  };
}
