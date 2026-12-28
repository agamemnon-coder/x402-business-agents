// What a sign-in or a connection leaves behind when nobody finishes it (24 Dec 2026, the auditor's visit: GDPR Art.
// 5(1)(e)): a state, a nonce, a verifier, a code, a consent form. Each is good for minutes and was deleted only when the
// next person started the same thing, so on a quiet day it stayed. The daily job (./worker.ts) now takes all of them.
import type { Sql } from "./store.js";

/** Each table and its expiry in milliseconds. A row lives an hour past it: a used code still answers "used", not "unknown". */
export const SPENT_TABLES = ["oidc_states", "oauth_states", "oauth_codes", "oauth_consents"] as const;
export const SPENT_KEEP_MS = 3_600_000;

/** Deletes every row past its time, in every company; returns how many. One table that fails never keeps the others. */
export async function pruneSpentStates(sql: Sql, now: Date): Promise<number> {
  let n = 0;
  const failed: string[] = [];
  for (const t of SPENT_TABLES) {
    try { n += (await sql.run(`DELETE FROM ${t} WHERE expires_at < ?`, [now.getTime() - SPENT_KEEP_MS])).changes; } catch (e) {
      failed.push(`${t}: ${e instanceof Error ? e.message.slice(0, 120) : "unknown"}`);
    }
  }
  if (failed.length) throw new Error(failed.join("; "));
  return n;
}
