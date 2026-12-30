// The end of a connection at its provider (30 Dec 2026). Disconnecting ends the connection in Purser at once; the provider
// is then asked to end it too (RFC 7009, where it documents an endpoint). When it does not confirm, the token that asks is
// kept for KEEP_DAYS, sealed for this one use, and asked with again by itself (the Worker's cron) until the provider
// confirms or the days are over; then it is deleted. What is left to do stands on the accounts page until then.
//
// Xero is asked in another way: revoking a token there removes every connection of the person who gave it, and a bookkeeper
// connects several companies with one login. So only this organisation's connection is ended (./books/xero.ts
// endXeroConnection), and the token is revoked only when Xero says that this login has no other left. While it does not say,
// nothing is revoked, and the page says how a person removes the app.
//
// Nothing else can use what is kept: it is in a table of its own that no other code reads, and it is sealed with a field
// name of its own ("revoke"), so put back in a connection it does not open as that connection's token (./sealed.ts aadOf).
import { OAUTH_PROVIDERS, OAuthRefused, refreshTokens, revokeToken, type OAuthProviderName } from "../../src/lib/oauth.js";
import { endXeroConnection } from "./books/xero.js";
import { ringOf, seal, unseal, type ConnectEnv } from "./connect.js";
import { logEvent } from "./log.js";
import { aadOf } from "./sealed.js";
import type { Sql, SqlValue } from "./store.js";

/** How long Purser goes on asking a provider that does not confirm. */
export const KEEP_DAYS = 7;
/** How long the page goes on saying what a person still has to do at the provider themselves. */
export const SAY_DAYS = 90;
const DAY_MS = 86_400_000, FIRST_MS = 5 * 60_000;
/** Rows one run asks for: each may take a provider's full time-out. */
const A_RUN = 10;
/** The next try: after 5 minutes, then four times as long each time, once a day at most. */
const nextAfter = (tries: number) => Math.min(FIRST_MS * 4 ** tries, DAY_MS);

interface Kept { tenant_id: string; provider: OAuthProviderName; account_ref: string | null; token_sealed: string; tries: number; next_at: number; keep_until: number; since: string }
type Stmt = { sql: string; params: SqlValue[] };

/** The row that keeps what is needed to ask again; without a token (it did not open) only that a person has to do it. */
export async function keepToEnd(sql: Sql, env: ConnectEnv, tenantId: string, provider: OAuthProviderName, account: string | null, token: string | null, now: Date): Promise<Stmt> {
  const sealed = token === null ? null : await ringOf(env).then((ring) => seal(sql, ring, tenantId, token, aadOf(tenantId, provider, "revoke"))).catch(() => null);
  const iso = now.toISOString();
  return {
    sql: `INSERT INTO oauth_revocations (tenant_id, provider, account_ref, token_sealed, tries, next_at, keep_until, since, given_up_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)
      ON CONFLICT (tenant_id, provider) DO UPDATE SET account_ref = excluded.account_ref, token_sealed = excluded.token_sealed, tries = 0, next_at = excluded.next_at, keep_until = excluded.keep_until, since = excluded.since, given_up_at = excluded.given_up_at`,
    params: [tenantId, provider, account, sealed, now.getTime() + FIRST_MS, now.getTime() + KEEP_DAYS * DAY_MS, iso, sealed === null ? iso : null],
  };
}

/** Nothing is left to end: the provider confirmed, or the company connected again (asking now could end the new connection too). */
export const nothingToEnd = (sql: Sql, tenantId: string, provider: OAuthProviderName) => sql.run("DELETE FROM oauth_revocations WHERE tenant_id = ? AND provider = ?", [tenantId, provider]);

/** What is left to do at the provider: null when nothing is. `until`: how long Purser itself goes on asking. */
export interface AtProvider { state: "trying" | "given_up" | "by_hand"; since: string; until: string | null }
export async function leftAtProvider(sql: Sql, tenantId: string, provider: OAuthProviderName, ended: { reason: string | null; at: string } | null, now: Date): Promise<AtProvider | null> {
  const r = await sql.first<{ since: string; keep_until: number; given_up_at: string | null }>("SELECT since, keep_until, given_up_at FROM oauth_revocations WHERE tenant_id = ? AND provider = ?", [tenantId, provider]);
  if (r) return r.given_up_at === null ? { state: "trying", since: r.since, until: new Date(r.keep_until).toISOString() } : { state: "given_up", since: r.since, until: null };
  // A provider without a way for an app to end it: only a person can, and the page says so for a while.
  if (ended?.reason === "owner" && !OAUTH_PROVIDERS[provider].revokeUrl && now.getTime() - Date.parse(ended.at) < SAY_DAYS * DAY_MS) return { state: "by_hand", since: ended.at, until: null };
  return null;
}

/**
 * The cron's step, company by company, each statement bound to the one it is about (money-path rule 4): asks again where it
 * is time, one row at a time and each claimed first, so two runs never ask with the same token at once. A row past its days
 * loses its token; what it says goes SAY_DAYS later. A provider that does not answer is asked no more in this run. A closed
 * company's too; one that was erased has no row left (./privacy.ts PURGE_ACCESS_TABLES). Only ends connections, so it also runs during the platform freeze.
 */
export async function endLeftConnections(sql: Sql, env: ConnectEnv | undefined, now: Date): Promise<{ asked: number; ended: number; given_up: number }> {
  const out = { asked: 0, ended: 0, given_up: 0 }, ms = now.getTime(), said = new Date(ms - SAY_DAYS * DAY_MS).toISOString(), due: Kept[] = [];
  for (const { id } of await sql.all<{ id: string }>("SELECT id FROM tenants WHERE name NOT IN ('[purged]', '[swept]') ORDER BY id")) {
    for (const r of await sql.all<Omit<Kept, "token_sealed"> & { token_sealed: string | null; given_up_at: string | null }>("SELECT tenant_id, provider, account_ref, token_sealed, tries, next_at, keep_until, since, given_up_at FROM oauth_revocations WHERE tenant_id = ?", [id])) {
      if (r.token_sealed === null) { if (r.given_up_at !== null && r.given_up_at < said) await sql.run("DELETE FROM oauth_revocations WHERE tenant_id = ? AND provider = ? AND given_up_at < ?", [id, r.provider, said]); }
      else if (r.keep_until <= ms) out.given_up += (await sql.run("UPDATE oauth_revocations SET token_sealed = NULL, given_up_at = ? WHERE tenant_id = ? AND provider = ? AND token_sealed IS NOT NULL AND keep_until <= ?", [now.toISOString(), id, r.provider, ms])).changes;
      else if (r.next_at <= ms) due.push({ ...r, token_sealed: r.token_sealed });
    }
  }
  if (!env) return out;
  const away = new Set<string>();
  for (const r of due.sort((x, y) => x.next_at - y.next_at).slice(0, A_RUN)) {
    if (away.has(r.provider)) continue;
    // Not while the company makes this connection again: asking now could end the new one.
    const claimed = await sql.run(`UPDATE oauth_revocations SET tries = tries + 1, next_at = ? WHERE tenant_id = ? AND provider = ? AND next_at = ? AND token_sealed = ?
      AND NOT EXISTS (SELECT 1 FROM oauth_states s WHERE s.tenant_id = oauth_revocations.tenant_id AND s.provider = oauth_revocations.provider AND s.expires_at > ?)`,
    [ms + nextAfter(r.tries + 1), r.tenant_id, r.provider, r.next_at, r.token_sealed, ms]);
    if (claimed.changes !== 1) continue;
    out.asked++;
    const how = await askToEnd(sql, env, r.tenant_id, r.provider, now), done = how === "ended";
    if (done) out.ended++; else if (how === "never") out.given_up++; else away.add(r.provider);
    logEvent(done ? "info" : "warn", "oauth_end_asked_again", { tenant: r.tenant_id, provider: r.provider, done, tries: r.tries + 1 }, now);
  }
  return out;
}

/**
 * Asks the provider with what is kept, and writes down what came of it. "ended": it confirmed, and the row is gone. "later": no
 * confirmation; the row stands and is asked with again. "never": the token is dead there or does not open, so no more asking
 * helps; it goes, and the page says what a person can do. Used by the disconnect itself and by the cron.
 */
export async function askToEnd(sql: Sql, env: ConnectEnv, tenantId: string, provider: OAuthProviderName, now: Date): Promise<"ended" | "later" | "never"> {
  const p = OAUTH_PROVIDERS[provider], client = env.clients[provider], aad = aadOf(tenantId, provider, "revoke");
  const kept = await sql.first<Pick<Kept, "account_ref"> & { token_sealed: string | null }>("SELECT account_ref, token_sealed FROM oauth_revocations WHERE tenant_id = ? AND provider = ?", [tenantId, provider]);
  if (!kept?.token_sealed) return "never";
  if (!client) return "later";
  try {
    const ring = await ringOf(env);
    let token = await unseal(sql, ring, tenantId, kept.token_sealed, aad), done = false;
    if (provider === "xero") {
      const t = await refreshTokens(env.fetch, p, client, token);
      // Xero gives a new refresh token with each use and ends the one before half an hour later: kept before anything else.
      token = t.refreshToken ?? token;
      await sql.run("UPDATE oauth_revocations SET token_sealed = ? WHERE tenant_id = ? AND provider = ? AND token_sealed = ?", [await seal(sql, ring, tenantId, token, aad), tenantId, provider, kept.token_sealed]);
      const left = kept.account_ref ? await endXeroConnection(env.fetch, t.accessToken, kept.account_ref) : null;
      done = left === "others" || (left === "last" && await revokeToken(env.fetch, p, client, token));
    } else done = await revokeToken(env.fetch, p, client, token);
    if (!done) return "later";
    await nothingToEnd(sql, tenantId, provider);
    return "ended";
  } catch (e) {
    if (!(e instanceof OAuthRefused && e.permanent)) return "later";
    await sql.run("UPDATE oauth_revocations SET token_sealed = NULL, given_up_at = ? WHERE tenant_id = ? AND provider = ? AND token_sealed IS NOT NULL", [now.toISOString(), tenantId, provider]);
    return "never";
  }
}
