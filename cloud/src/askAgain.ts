// When a public list is asked for (26 Dec 2026): the one claim of ./keyModels.ts (the FIDO Alliance's) and
// ./sanctionsRenewal.ts (the EU's), on the one row each keeps of how its last attempt went.
//
//   once a day     by the daily job, or the hourly one of purser-try, `everyMs` after the last attempt.
//   again          after AGAIN_MS, when the last attempt ended without a file: the site was down, too slow or busy, or the
//                  attempt itself never finished. A site that said how long to wait (Retry-After) is given that time, a day
//                  at most. The daily cron runs once, so on Purser Cloud the five-minute one takes these ("again").
//   never sooner   after a file that was read and refused (its signature, its age, its size, its host): that is an alarm, and
//                  the same file refused eight times a day would tell nobody more.
//
// AGAIN_MS between any two attempts is also the cap: never two at once, never more than eight in 24 hours.
import type { Sql } from "./store.js";

export const AGAIN_MS = 3 * 3_600_000;
const DAY_MS = 24 * 3_600_000;
/** An attempt dated further ahead than this was written by a wrong clock: it holds no later one back. */
export const AHEAD_MAX_MS = 3_600_000;

/** The time a busy site names in Retry-After (seconds, or a date), as a time from `now` on, a day at most; null when it names none. */
export function retryAfter(res: Response, now: Date): string | null {
  const said = res.headers.get("retry-after")?.trim() ?? "";
  const at = /^\d{1,10}$/.test(said) ? now.getTime() + Number(said) * 1000 : / GMT$/.test(said) ? Date.parse(said) : NaN;
  return at > now.getTime() ? new Date(Math.min(at, now.getTime() + DAY_MS)).toISOString() : null;
}

/** A row's code: the word, and for a site that named a time, that time after it ("busy 2026-12-26T09:00:00.000Z"). */
export const codeFor = (code: string, until: string | null | undefined): string => (until ? `${code} ${until}` : code);
export const wordOf = (code: string | null | undefined): string | null => code?.split(" ")[0] ?? null;

/**
 * Claims the next attempt: true when it is due and this call has it. The row says 'running' from then on, and keeps since
 * when it goes wrong. `how` "again" (the five-minute cron): only an attempt that got no file, or one a whole day old, so
 * the day's own attempt stays with the daily job; without a row it does nothing. One row read when nothing is due.
 */
export async function claimAttempt(sql: Sql, table: "key_models" | "sanctions_renewal", now: Date, everyMs: number, how: "daily" | "again"): Promise<boolean> {
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString(), at = now.toISOString();
  const set = `SET tried_at = ?, state = 'running',
      code = CASE WHEN ${table}.state = 'running' THEN COALESCE(${table}.code, 'unfinished') ELSE ${table}.code END,
      failing_since = CASE WHEN ${table}.state = 'running' THEN COALESCE(${table}.failing_since, ${table}.tried_at) ELSE ${table}.failing_since END`;
  const due = `(${table}.tried_at > ? OR ((COALESCE(${table}.code, '') NOT LIKE 'busy %' OR substr(${table}.code, 6) <= ?)
      AND (${table}.tried_at <= ? OR (${table}.tried_at <= ? AND (${table}.state = 'running' OR ${table}.code IN ('source_down', 'unfinished') OR ${table}.code LIKE 'busy%')))))`;
  const when = [ago(-AHEAD_MAX_MS), at, ago(how === "again" ? DAY_MS : everyMs), ago(AGAIN_MS)];
  const r = how === "again"
    ? await sql.run(`UPDATE ${table} ${set} WHERE ${table}.id = 'current' AND ${due}`, [at, ...when])
    : await sql.run(`INSERT INTO ${table} (id, tried_at, state) VALUES ('current', ?, 'running') ON CONFLICT(id) DO UPDATE ${set} WHERE ${due}`, [at, at, ...when]);
  return r.changes === 1;
}
