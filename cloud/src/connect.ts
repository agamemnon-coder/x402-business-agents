// A company connects accounts it already has to Purser by OAuth (docs/real-customers.md): its existing Airwallex account
// ("Connect your Airwallex account") and its Moneybird administration (its books); and, self-service per company (20 Nov,
// docs/integrations/owner-setup.md), its Xero organisation, its QuickBooks Online company and its Exact Online
// administration. Purser registers one OAuth app at each provider, once; each company's owner then connects the
// company's own account and can disconnect and connect again (QuickBooks: only disconnect, while nothing here uses the
// connection, ./connectWords.ts). Purser Cloud runs the authorization
// code flow (state, and PKCE where the provider documents it), exchanges the code server side, keeps the tokens sealed
// per company (cloud/src/sealed.ts), refreshes them one at a time, and hands only a short-lived access token to the
// company's own runner, for the systems the runner calls itself (Airwallex, Moneybird, Exact Online), which then makes
// every call for that company with that token. Disconnecting removes the tokens
// and asks the provider to end the connection too, where it documents an endpoint; one that does not confirm is asked
// again by itself for some days (./connectEnd.ts).
//
// Off unless the cloud is configured for it (CloudEnv.connect, which needs the sealing key and an OAuth application
// per provider the owner registered); no token is ever logged, returned to a person, exported or restored.

import { hmacHex } from "./hmacHex.js";
import { secretsInForce } from "../../src/lib/secretOverlap.js";
import { ACCOUNT_ID } from "../../src/airwallex/platform.js";
import { xeroTenantOf } from "./books/xero.js";
import { authorizeUrl, BOOKS_PROVIDERS, exchangeCode, isRunnerProvider, newPkce, OAUTH_PROVIDERS, OAuthRefused, randomState, refreshTokens, type OAuthClient, type OAuthProviderName, type TokenSet } from "../../src/lib/oauth.js";
import { askToEnd, KEEP_DAYS, keepToEnd, leftAtProvider, nothingToEnd, type AtProvider } from "./connectEnd.js";
import { NOT_OFFERED, PROVIDER_NAME } from "./connectWords.js";
import { sameString, sha256Hex } from "./crypto.js";
import { logEvent } from "./log.js";
import { aadOf, plannedKeyring, SealError, type SealKeyring } from "./sealed.js";
import { openPlatform, sealUnderDek } from "./tenantDek.js";
import { CustomerKeyUnavailable, openForTenant, sealForTenant } from "./tenantKeys.js";
import type { Sql, SqlValue } from "./store.js";

export interface ConnectEnv {
  /** AES-256 key (base64, 32 bytes) that seals the tokens: a Worker secret (OAUTH_TOKEN_KEY). */
  tokenKey: string;
  /** During a rotation, the key before it (OAUTH_TOKEN_KEY_PREVIOUS): it only opens (./sealed.ts). */
  tokenKeyPrevious?: string;
  /** The next key of a planned change and its id (OAUTH_TOKEN_KEY_NEXT, OAUTH_TOKEN_KEY_NEXT_ID; ./sealed.ts plannedKeyring). */
  tokenKeyNext?: string;
  tokenKeyNextId?: string;
  /** Purser's OAuth application per provider (client id, secret, redirect URI), as the owner registered it. */
  clients: Partial<Record<OAuthProviderName, OAuthClient>>;
  /** How the cloud reaches the providers' token endpoints (the Worker's fetch; a fake in tests). */
  fetch: typeof fetch;
  /** The secret Airwallex signs partner webhooks with (partner_connection.disconnected); absent: that route answers 404. */
  airwallexWebhookSecret?: string;
  /** The next one while it is being replaced at Airwallex (P04-022): an event signed with either is taken. */
  airwallexWebhookSecretNext?: string;
}

export class ConnectRefused extends Error {
  constructor(readonly status: 400 | 401 | 403 | 404 | 409 | 502, message: string) { super(message); }
}

/** How long an OAuth start may wait for its callback. Airwallex's code itself lives 5 minutes. */
const STATE_TTL_MS = 10 * 60_000;
/** An access token with less than this left is refreshed before it is handed out. */
const FRESH_MS = 60_000;
/** How long one refresh may hold the lock. */
const REFRESH_LOCK_MS = 30_000;

export interface ConnectionView {
  provider: OAuthProviderName;
  /** Whether a company can make this connection here: an OAuth application is configured, and Purser does something with it (./connectWords.ts NOT_OFFERED). */
  offered: boolean;
  status: "not_connected" | "connected" | "disconnected";
  /** Airwallex: the connected account's id (acct_…). Moneybird: null (the administration is chosen in the runner). */
  account: string | null;
  scope: string | null;
  connected_at: string | null;
  connected_by: string | null;
  /** Why it ended: owner, refused (the provider refused the refresh token: connect again), provider. */
  ended_reason: string | null;
  /** When the provider's refresh token runs out (Airwallex: 90 days, renewed on every refresh). */
  refresh_expires_at: string | null;
  /** When the provider ends this connection if nothing uses it before then; null when it names no such term. */
  lapses_at: string | null;
  /** After a disconnect: what the provider has not confirmed yet, and whether Purser still asks (./connectEnd.ts). */
  at_provider: AtProvider | null;
}

interface Row {
  tenant_id: string; provider: OAuthProviderName; status: "connected" | "disconnected"; account_ref: string | null; scope: string;
  access_sealed: string | null; access_expires_at: number | null; refresh_sealed: string | null; refresh_expires_at: number | null;
  refreshing_until: number; connected_by: string; connected_at: string; updated_at: string; ended_reason: string | null;
}

function clientOf(env: ConnectEnv, provider: OAuthProviderName): OAuthClient {
  const c = env.clients[provider];
  if (!c) throw new ConnectRefused(404, `connecting ${provider} is not switched on`);
  return c;
}

/** The application for a new connection: refused, with what to do instead, where Purser would do nothing with it. */
function offerOf(env: ConnectEnv, provider: OAuthProviderName): OAuthClient {
  const no = NOT_OFFERED[provider];
  if (no) throw new ConnectRefused(409, no);
  return clientOf(env, provider);
}

/** The tokens' keyring: the current key, and the previous one during a rotation (./sealed.ts); the KEK of the data keys. */
export const ringOf = (env: ConnectEnv): Promise<SealKeyring> => plannedKeyring({ current: env.tokenKey, previous: env.tokenKeyPrevious ?? null, next: env.tokenKeyNext ?? null, nextId: env.tokenKeyNextId ?? null }).then((k) => k.ring);
/**
 * Sealed under the company's own key when it has one (./tenantKeys.ts, v3), else under the company's data key for
 * OAuth tokens, wrapped by the current key (./tenantDek.ts, v4). The company's key refusing (revoked, access removed),
 * or its data key unusable: nothing is stored, and the owner is told why.
 */
export async function seal(sql: Sql, ring: SealKeyring, tenantId: string, plain: string, aad: string): Promise<string> {
  try {
    return await sealForTenant(tenantId, "oauth", plain, aad, () => sealUnderDek(sql, ring, tenantId, "oauth", plain, aad));
  } catch (e) {
    if (e instanceof CustomerKeyUnavailable) throw new ConnectRefused(409, `the company's own key refuses Purser, so the connection cannot be kept: ${e.message}`);
    if (e instanceof SealError) throw new ConnectRefused(409, `the company's data key cannot be used, so the connection cannot be kept: ${e.message}`);
    throw e;
  }
}

/**
 * A sealed value that does not open for this company (another company's, tampered, an old key, or a data key that is
 * gone) ends nothing silently. v1/v2 values, sealed under the single key before the data keys, still open.
 */
export async function unseal(sql: Sql, key: SealKeyring, tenantId: string, sealed: string, aad: string): Promise<string> {
  try {
    return await openForTenant(tenantId, "oauth", sealed, aad, () => openPlatform(sql, key, tenantId, "oauth", sealed, aad));
  } catch (e) {
    if (e instanceof CustomerKeyUnavailable) throw new ConnectRefused(409, `the stored connection is sealed under the company's own key, which refuses Purser now (revoked or access removed): ${e.message}`);
    if (e instanceof SealError) throw new ConnectRefused(409, "the stored connection does not open for this company; an owner connects it again");
    throw e;
  }
}

/**
 * Where a provider's connection is kept: the accounting systems (Xero, QuickBooks Online, Exact Online) in
 * books_connections, Airwallex and Moneybird in oauth_connections (whose provider check names only those two). Both
 * tables have the same columns; the name is one of these two constants, never anything a request sent.
 */
const tableOf = (provider: OAuthProviderName): "books_connections" | "oauth_connections" => ((BOOKS_PROVIDERS as readonly string[]).includes(provider) ? "books_connections" : "oauth_connections");
/** Every provider a company may connect, in the order Settings shows them. */
export const CONNECT_PROVIDERS: OAuthProviderName[] = ["airwallex", "moneybird", "xero", "quickbooks", "exact"];

const rowOf = (sql: Sql, tenantId: string, provider: OAuthProviderName) =>
  sql.first<Row>(`SELECT * FROM ${tableOf(provider)} WHERE tenant_id = ? AND provider = ?`, [tenantId, provider]);

/** Days before a connection lapses that a person is told. */
export const LAPSE_WARN_DAYS = 10;
/** When a connection ends by not being used: the provider's own answer, else its page's term from the last use. */
export function lapsesAt(provider: OAuthProviderName, r: { status: string; updated_at: string; refresh_expires_at: number | null }): Date | null {
  const days = OAUTH_PROVIDERS[provider].unusedDays;
  if (r.status !== "connected" || (days === null && !r.refresh_expires_at)) return null;
  return new Date(r.refresh_expires_at ?? Date.parse(r.updated_at) + days! * 86_400_000);
}
/** The same, only once it is time to say so: from LAPSE_WARN_DAYS before it, and after it. */
export function lapsesSoon(provider: OAuthProviderName, r: Parameters<typeof lapsesAt>[1], now: Date): string | null {
  const at = lapsesAt(provider, r);
  return at && at.getTime() - now.getTime() < LAPSE_WARN_DAYS * 86_400_000 ? at.toISOString() : null;
}

export async function connections(sql: Sql, tenantId: string, env: ConnectEnv | undefined, now: Date): Promise<{ switched_on: boolean; connections: ConnectionView[] }> {
  const out: ConnectionView[] = [];
  for (const provider of CONNECT_PROVIDERS) {
    const r = env ? await rowOf(sql, tenantId, provider) : null;
    out.push({
      provider, offered: Boolean(env?.clients[provider]) && !NOT_OFFERED[provider], status: r ? r.status : "not_connected", account: r?.account_ref ?? null, scope: r?.scope || null,
      connected_at: r?.connected_at ?? null, connected_by: r?.connected_by ?? null, ended_reason: r?.ended_reason ?? null,
      refresh_expires_at: r?.status === "connected" && r.refresh_expires_at ? new Date(r.refresh_expires_at).toISOString() : null,
      lapses_at: r ? lapsesAt(provider, r)?.toISOString() ?? null : null,
      at_provider: env && r?.status !== "connected" ? await leftAtProvider(sql, tenantId, provider, r ? { reason: r.ended_reason, at: r.updated_at } : null, now) : null,
    });
  }
  return { switched_on: Boolean(env), connections: out };
}

/**
 * Starts a connection for the signed-in owner: a fresh state (only its hash is kept) and, where the provider takes it,
 * a PKCE verifier (sealed). Returns the provider's own sign-in and consent URL.
 */
export async function startConnect(sql: Sql, tenantId: string, userId: string, provider: OAuthProviderName, env: ConnectEnv, now: Date): Promise<{ url: string; expires_at: string }> {
  const client = offerOf(env, provider);
  const p = OAUTH_PROVIDERS[provider];
  const key = await ringOf(env);
  const state = randomState();
  const pkce = p.pkce ? await newPkce() : null;
  await sql.run("DELETE FROM oauth_states WHERE expires_at < ?", [now.getTime()]);
  // One open start per person and provider: a newer one replaces the older.
  await sql.run("DELETE FROM oauth_states WHERE tenant_id = ? AND provider = ? AND user_id = ?", [tenantId, provider, userId]);
  const hash = await sha256Hex(state);
  await sql.run("INSERT INTO oauth_states (state_sha256, tenant_id, provider, user_id, verifier_sealed, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
    [hash, tenantId, provider, userId, pkce ? await seal(sql, key, tenantId, pkce.verifier, aadOf(tenantId, provider, `verifier:${hash}`)) : null, now.getTime() + STATE_TTL_MS]);
  return { url: authorizeUrl(p, client, { state, ...(pkce ? { challenge: pkce.challenge } : {}) }), expires_at: new Date(now.getTime() + STATE_TTL_MS).toISOString() };
}

/**
 * Finishes a connection: the state must be one this owner started for this company and provider, within ten minutes,
 * and is spent before anything else (a second use finds nothing). The code is exchanged server side; the tokens are
 * sealed for this company. An Airwallex account already connected to another company is refused.
 */
export async function finishConnect(sql: Sql, tenantId: string, userId: string, provider: OAuthProviderName, env: ConnectEnv, a: { code: string; state: string; realmId?: string }, now: Date): Promise<ConnectionView> {
  const client = offerOf(env, provider);
  const p = OAUTH_PROVIDERS[provider];
  const key = await ringOf(env);
  const hash = await sha256Hex(a.state);
  const st = await sql.first<{ tenant_id: string; provider: string; user_id: string; verifier_sealed: string | null; expires_at: number }>("SELECT tenant_id, provider, user_id, verifier_sealed, expires_at FROM oauth_states WHERE state_sha256 = ?", [hash]);
  // Spent first, whatever follows: a state is good once.
  const spent = st ? (await sql.run("DELETE FROM oauth_states WHERE state_sha256 = ?", [hash])).changes : 0;
  if (!st || spent !== 1 || st.tenant_id !== tenantId || st.provider !== provider || st.user_id !== userId || st.expires_at < now.getTime()) {
    throw new ConnectRefused(400, "this connection request is not one you started here, or it expired; start again from Settings");
  }
  const verifier = st.verifier_sealed ? await unseal(sql, key, tenantId, st.verifier_sealed, aadOf(tenantId, provider, `verifier:${hash}`)) : undefined;
  let t: TokenSet;
  try {
    t = await exchangeCode(env.fetch, p, client, a.code, verifier);
  } catch (e) {
    logEvent("warn", "oauth_exchange_failed", { tenant: tenantId, provider, ...(e instanceof OAuthRefused ? { status: e.status, code: e.code } : {}) }, now);
    throw new ConnectRefused(502, `${provider} did not accept the connection; nothing is stored, and you can try again`);
  }
  let account: string | null = null;
  if (provider === "airwallex") {
    if (!t.accountId || !ACCOUNT_ID.test(t.accountId)) throw new ConnectRefused(502, "Airwallex did not say which account was connected; nothing is stored");
    account = t.accountId;
    const other = await sql.first<{ tenant_id: string }>("SELECT tenant_id FROM oauth_connections WHERE provider = 'airwallex' AND account_ref = ? AND status = 'connected' AND tenant_id <> ?", [account, tenantId]);
    if (other) throw new ConnectRefused(409, "this Airwallex account is already connected to another company in Purser; nothing is stored");
    const opened = await sql.first<{ tenant_id: string }>("SELECT tenant_id FROM awx_accounts WHERE account_id = ? AND tenant_id <> ?", [account, tenantId]);
    if (opened) throw new ConnectRefused(409, "this Airwallex account belongs to another company in Purser; nothing is stored");
  }
  // Xero: the organisation this consent connected (GET api.xero.com/connections). QuickBooks: the company (realmId) the
  // redirect named. Every later call for this company goes to that organisation only.
  if (provider === "xero") {
    account = await xeroTenantOf(env.fetch, t.accessToken);
    if (!account) throw new ConnectRefused(502, "Xero did not say which organisation was connected; nothing is stored");
  }
  if (provider === "quickbooks") {
    if (!a.realmId || !/^\d{1,20}$/.test(a.realmId)) throw new ConnectRefused(400, "QuickBooks did not say which company was connected (realmId); nothing is stored");
    account = a.realmId;
  }
  const iso = now.toISOString();
  const access = await seal(sql, key, tenantId, t.accessToken, aadOf(tenantId, provider, "access"));
  const refresh = t.refreshToken ? await seal(sql, key, tenantId, t.refreshToken, aadOf(tenantId, provider, "refresh")) : null;
  try {
    await sql.run(`INSERT INTO ${tableOf(provider)} (tenant_id, provider, status, account_ref, scope, access_sealed, access_expires_at, refresh_sealed, refresh_expires_at, refreshing_until, connected_by, connected_at, updated_at, ended_reason)
      VALUES (?, ?, 'connected', ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL)
      ON CONFLICT (tenant_id, provider) DO UPDATE SET status = 'connected', account_ref = excluded.account_ref, scope = excluded.scope, access_sealed = excluded.access_sealed,
        access_expires_at = excluded.access_expires_at, refresh_sealed = excluded.refresh_sealed, refresh_expires_at = excluded.refresh_expires_at, refreshing_until = 0,
        connected_by = excluded.connected_by, connected_at = excluded.connected_at, updated_at = excluded.updated_at, ended_reason = NULL`,
      [tenantId, provider, account, t.scope, access, t.expiresIn ? now.getTime() + t.expiresIn * 1000 : null, refresh, t.refreshExpiresIn ? now.getTime() + t.refreshExpiresIn * 1000 : null, userId, iso, iso]);
  } catch (e) {
    if (/constraint failed/i.test(String((e as Error).message ?? e))) throw new ConnectRefused(409, "this account is already connected to another company in Purser; nothing is stored");
    throw e;
  }
  await nothingToEnd(sql, tenantId, provider);
  logEvent("info", "oauth_connected", { tenant: tenantId, provider }, now);
  return (await connections(sql, tenantId, env, now)).connections.find((c) => c.provider === provider)!;
}

const endStatement = (tenantId: string, provider: OAuthProviderName, reason: "owner" | "refused" | "provider", now: Date) => ({
  sql: `UPDATE ${tableOf(provider)} SET status = 'disconnected', access_sealed = NULL, access_expires_at = NULL, refresh_sealed = NULL, refresh_expires_at = NULL, refreshing_until = 0, updated_at = ?, ended_reason = ? WHERE tenant_id = ? AND provider = ?`,
  params: [now.toISOString(), reason, tenantId, provider],
});
async function endConnection(sql: Sql, tenantId: string, provider: OAuthProviderName, reason: "owner" | "refused" | "provider", now: Date): Promise<void> {
  const s = endStatement(tenantId, provider, reason, now);
  await sql.run(s.sql, s.params);
}

/**
 * The access token of this company's connection, for the cloud's own calls and, through runnerToken below (the only place
 * a token leaves the cloud), for its runner: the sealed one while it has
 * more than a minute left, else a refresh under a lock (one at a time: Airwallex revokes a refresh token that is used
 * twice), with the rotated refresh token sealed at once. A refusal by the provider (4xx, not 429) ends the connection:
 * the owner connects again. A token is only ever opened with this company's id, so a sealed value from another
 * company's row does not open.
 */
export async function accessToken(sql: Sql, tenantId: string, provider: OAuthProviderName, env: ConnectEnv, now: Date): Promise<{ access_token: string; expires_at: string | null; account: string | null }> {
  const client = clientOf(env, provider);
  const key = await ringOf(env);
  const r = await rowOf(sql, tenantId, provider);
  if (!r || r.status !== "connected" || !r.access_sealed) throw new ConnectRefused(404, `${provider} is not connected for this company; an owner connects it in Settings`);
  if (r.access_expires_at === null || r.access_expires_at - now.getTime() > (OAUTH_PROVIDERS[provider].freshMs ?? FRESH_MS)) {
    return { access_token: await unseal(sql, key, tenantId, r.access_sealed, aadOf(tenantId, provider, "access")), expires_at: r.access_expires_at ? new Date(r.access_expires_at).toISOString() : null, account: r.account_ref };
  }
  if (!r.refresh_sealed) throw new ConnectRefused(409, `the ${provider} access token ran out and there is no refresh token; an owner connects it again`);
  // The lock is this request's own value: only the request holding it may write the refreshed pair or release it, so a
  // refresh that outlived its lock (or a disconnect and reconnect meanwhile) can never write over newer tokens.
  const mine = now.getTime() + REFRESH_LOCK_MS;
  const lock = await sql.run(`UPDATE ${tableOf(provider)} SET refreshing_until = ? WHERE tenant_id = ? AND provider = ? AND status = 'connected' AND refreshing_until < ? AND updated_at = ?`,
    [mine, tenantId, provider, now.getTime(), r.updated_at]);
  if (lock.changes !== 1) throw new ConnectRefused(409, "another request is refreshing this company's token right now; try again in a few seconds");
  const release = () => sql.run(`UPDATE ${tableOf(provider)} SET refreshing_until = 0 WHERE tenant_id = ? AND provider = ? AND refreshing_until = ?`, [tenantId, provider, mine]);
  let t: TokenSet;
  try {
    const refresh = await unseal(sql, key, tenantId, r.refresh_sealed, aadOf(tenantId, provider, "refresh"));
    t = await refreshTokens(env.fetch, OAUTH_PROVIDERS[provider], client, refresh);
  } catch (e) {
    await release();
    if (e instanceof OAuthRefused && e.permanent) {
      await endConnection(sql, tenantId, provider, "refused", now);
      logEvent("warn", "oauth_refresh_refused", { tenant: tenantId, provider, status: e.status, code: e.code }, now);
      throw new ConnectRefused(409, `${provider} no longer accepts this company's connection; an owner connects it again in Settings`);
    }
    if (e instanceof OAuthRefused && e.status >= 400 && e.status < 500 && e.status !== 429) {
      // Purser's own application was refused (invalid_client, a malformed request): the company's tokens are kept.
      logEvent("error", "oauth_refresh_config", { tenant: tenantId, provider, status: e.status, code: e.code }, now);
      throw new ConnectRefused(502, `${provider} refused Purser's application (${e.code || e.status}); the connection is kept, and Purser's operator looks into it`);
    }
    if (e instanceof ConnectRefused) throw e;
    // No answer, 429 or 5xx: the refresh token is kept (Airwallex's 60 s grace answers a retry with the same new pair).
    throw new ConnectRefused(502, `${provider} did not answer the token refresh; try again shortly`);
  }
  if (provider === "airwallex" && t.accountId && t.accountId !== r.account_ref) {
    // The provider answered for another account than the one connected: nothing is handed out, the owner looks.
    await release();
    await endConnection(sql, tenantId, provider, "refused", now);
    logEvent("error", "oauth_account_changed", { tenant: tenantId, provider }, now);
    throw new ConnectRefused(409, "Airwallex answered the refresh for another account than the one connected; the connection is ended, connect again");
  }
  const iso = now.toISOString();
  const saved = await sql.run(`UPDATE ${tableOf(provider)} SET access_sealed = ?, access_expires_at = ?, refresh_sealed = ?, refresh_expires_at = ?, scope = ?, refreshing_until = 0, updated_at = ? WHERE tenant_id = ? AND provider = ? AND status = 'connected' AND refreshing_until = ?`,
    [await seal(sql, key, tenantId, t.accessToken, aadOf(tenantId, provider, "access")), t.expiresIn ? now.getTime() + t.expiresIn * 1000 : null,
      t.refreshToken ? await seal(sql, key, tenantId, t.refreshToken, aadOf(tenantId, provider, "refresh")) : r.refresh_sealed,
      t.refreshExpiresIn ? now.getTime() + t.refreshExpiresIn * 1000 : r.refresh_expires_at, t.scope || r.scope, iso, tenantId, provider, mine]);
  if (saved.changes !== 1) {
    // The connection changed while this refresh ran (disconnected, reconnected, or the lock ran out): nothing is handed out.
    logEvent("warn", "oauth_refresh_superseded", { tenant: tenantId, provider }, now);
    throw new ConnectRefused(409, "the connection changed while its token was refreshed; try again");
  }
  return { access_token: t.accessToken, expires_at: t.expiresIn ? new Date(now.getTime() + t.expiresIn * 1000).toISOString() : null, account: r.account_ref };
}

/**
 * What GET /v1/connect/{provider}/token answers: a token only for a system the company's runner calls itself
 * (src/lib/oauth.ts RUNNER_PROVIDERS). Refused before anything is read, opened or refreshed, whatever is connected.
 */
export async function runnerToken(sql: Sql, tenantId: string, provider: OAuthProviderName, env: ConnectEnv, now: Date): ReturnType<typeof accessToken> {
  if (!isRunnerProvider(provider)) throw new ConnectRefused(403, `Purser Cloud keeps the ${provider} connection to itself: a runner gets a token for Airwallex, Moneybird and Exact Online only`);
  return accessToken(sql, tenantId, provider, env, now);
}

/**
 * The token that asks the provider to end a connection; null where the provider has no way to ask, or when the token does not
 * open here (the company's own key refuses): then only the page says what to do.
 */
async function tokenToAsk(sql: Sql, env: ConnectEnv, r: Row): Promise<string | null> {
  const field = r.refresh_sealed ? "refresh" : "access", sealed = r.refresh_sealed ?? r.access_sealed;
  if (!OAUTH_PROVIDERS[r.provider].revokeUrl || !sealed) return null;
  return ringOf(env).then((key) => unseal(sql, key, r.tenant_id, sealed, aadOf(r.tenant_id, r.provider, field))).catch(() => null);
}

/** How long closing a company waits for its providers; what they have not confirmed by then is asked again by the cron. */
const CLOSING_ASKS_MS = 25_000;
/**
 * The connections of a company that closes (./privacy.ts). `stmts` go in the closing's own write: what is needed to ask each
 * provider, so a closing that is refused ends no connection. `ask`, right after it, asks them all, never fails, and names
 * those that have not confirmed or that only a person can end; the company is closed in any case.
 */
export async function closingEnds(sql: Sql, env: ConnectEnv | undefined, tenantId: string, now: Date): Promise<{ stmts: { sql: string; params: SqlValue[] }[]; ask: () => Promise<string[]> }> {
  const rows = (await Promise.all(CONNECT_PROVIDERS.map((p) => rowOf(sql, tenantId, p)))).filter((r): r is Row => r?.status === "connected");
  const asked = env ? rows.filter((r) => OAUTH_PROVIDERS[r.provider].revokeUrl) : [];
  const stmts = await Promise.all(asked.map(async (r) => keepToEnd(sql, env!, tenantId, r.provider, r.account_ref, await tokenToAsk(sql, env!, r), now)));
  return { stmts, ask: async () => {
    const left = new Set(rows.map((r) => r.provider));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const all = Promise.all(asked.map(async (r) => { if ((await askToEnd(sql, env!, tenantId, r.provider, now).catch(() => "later")) === "ended") left.delete(r.provider); }));
    await Promise.race([all, new Promise((ok) => { timer = setTimeout(ok, CLOSING_ASKS_MS); })]);
    clearTimeout(timer);
    return [...left].map((p) => PROVIDER_NAME[p]);
  } };
}

/**
 * Disconnects: the connection ends in Purser at once and its tokens go, in one write with what is needed to ask the
 * provider again (./connectEnd.ts), so a stop half way loses nothing. Then the provider is asked to end it too, where it
 * documents an endpoint: Moneybird and Intuit end this connection by its token, Xero by its organisation. Airwallex and
 * Exact document none for apps: the owner also removes Purser there (the answer and the page say so).
 */
export async function disconnect(sql: Sql, tenantId: string, provider: OAuthProviderName, env: ConnectEnv, now: Date): Promise<{ disconnected: boolean; revoked_at_provider: boolean; note: string | null }> {
  // Works even when the provider's application is no longer configured: then only Purser's side ends now.
  const r = await rowOf(sql, tenantId, provider);
  if (!r || r.status !== "connected") return { disconnected: false, revoked_at_provider: false, note: null };
  const p = OAUTH_PROVIDERS[provider], token = await tokenToAsk(sql, env, r);
  await sql.batch([endStatement(tenantId, provider, "owner", now), ...(p.revokeUrl ? [await keepToEnd(sql, env, tenantId, provider, r.account_ref, token, now)] : [])]);
  const revoked = p.revokeUrl !== null && token !== null && (await askToEnd(sql, env, tenantId, provider, now)) === "ended";
  logEvent("info", "oauth_disconnected", { tenant: tenantId, provider, revoked }, now);
  const left = revoked ? null : (await leftAtProvider(sql, tenantId, provider, { reason: "owner", at: now.toISOString() }, now))?.state;
  const note = provider === "airwallex"
    ? "Purser no longer holds a token for this account. Also remove Purser under connected apps in Airwallex's own settings: Airwallex documents no way for an app to end the connection itself."
    : provider === "exact"
      ? "Purser no longer holds a token. Exact Online documents no revocation for apps: also remove Purser under the app permissions in Exact Online's security centre."
      : revoked ? null : left === "trying"
        ? `The connection is ended in Purser. ${PROVIDER_NAME[provider]} did not confirm it yet: Purser asks again by itself for ${KEEP_DAYS} days, and you can also remove Purser in ${PROVIDER_NAME[provider]}'s settings.`
        : `The connection is ended in Purser. ${PROVIDER_NAME[provider]} did not confirm it: also remove Purser in ${PROVIDER_NAME[provider]}'s settings.`;
  return { disconnected: true, revoked_at_provider: revoked, note };
}

/**
 * Airwallex's partner_connection.disconnected webhook (developer-tools/webhooks/listen-for-webhook-events/partner-connections):
 * data.account_ids lists every account a person disconnected from Purser in Airwallex; each one's connection ends here.
 * Signed like Purser's other Airwallex webhooks (x-timestamp, x-signature = HMAC-SHA256(secret, timestamp + body)); that
 * partner webhooks use the same scheme is UNCONFIRMED (docs/real-customers.md).
 */
export async function receivePartnerEvent(sql: Sql, env: ConnectEnv, headers: Headers, text: string, now: Date): Promise<{ ended: number }> {
  if (!env.airwallexWebhookSecret) throw new ConnectRefused(404, "Airwallex partner webhooks are not switched on");
  const ts = headers.get("x-timestamp") ?? "";
  const sig = (headers.get("x-signature") ?? "").toLowerCase();
  const at = Number(ts);
  const good = /^\d{10,16}$/.test(ts) && Math.abs(now.getTime() - at) <= 5 * 60_000 && /^[0-9a-f]{64}$/.test(sig);
  const held = good ? await Promise.all(secretsInForce(env.airwallexWebhookSecret, env.airwallexWebhookSecretNext).map(async (s) => sameString(sig, await hmacHex(s, ts + text)))) : [];
  if (!held.includes(true)) throw new ConnectRefused(401, "bad or missing webhook signature");
  let e: { name?: unknown; data?: { account_ids?: unknown } };
  try { e = JSON.parse(text) as typeof e; } catch { return { ended: 0 }; }
  if (e?.name !== "partner_connection.disconnected" || !Array.isArray(e.data?.account_ids)) return { ended: 0 };
  let ended = 0;
  for (const id of e.data.account_ids.slice(0, 100)) {
    if (typeof id !== "string" || !ACCOUNT_ID.test(id)) continue;
    const r = await sql.first<{ tenant_id: string; connected_at: string | null }>("SELECT tenant_id, connected_at FROM oauth_connections WHERE provider = 'airwallex' AND account_ref = ? AND status = 'connected'", [id]);
    // Sent before this connection was made (a message sent again): it speaks of the one before.
    if (r && !(Date.parse(r.connected_at ?? "") > at)) { await endConnection(sql, r.tenant_id, "airwallex", "provider", now); ended++; }
  }
  return { ended };
}
