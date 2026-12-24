// A company's connected folders and mailboxes (docs/integrations/bills-from-folders.md): signing in at the provider,
// keeping its tokens sealed for this company, choosing the one folder, and disconnecting. The same rules as the other
// connections (../connect.ts): the state is good once, for ten minutes, for the owner who started it; tokens are sealed
// under the company's key and never logged, returned, exported or restored. What reads the folder is ./look.ts.

import type { BillSource } from "../../../src/lib/billOrigin.js";
import { newPkce, OAuthRefused, randomState } from "../../../src/lib/oauth.js";
import { WorkplaceError } from "../../../src/workplace/http.js";
import { NotAFolder, type FolderChoice, type ListedFile, type ReadCall } from "../../../src/workplace/listing.js";
import { exchangeWorkplaceCode, refreshWorkplaceTokens, workplaceAuthorizeUrl, type WorkplaceTokens } from "../../../src/workplace/oauth.js";
import { randomToken, sha256Hex } from "../crypto.js";
import { isDemoTenant } from "../guest/guest.js";
import { logEvent } from "../log.js";
import { aadOf, SealError, sealKeyring, type SealKeyring } from "../sealed.js";
import type { Sql } from "../store.js";
import { TenantDb } from "../tenant.js";
import { openPlatform, sealUnderDek } from "../tenantDek.js";
import { CustomerKeyUnavailable, openForTenant, sealForTenant } from "../tenantKeys.js";
import { isTryTenant } from "../try/start.js";
import { granted, oauthOf, revokeAt, SOURCES, type SourcesEnv } from "./providers.js";

export class SourcesRefused extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409 | 429 | 502, readonly code: string, message: string) { super(message); this.name = "SourcesRefused"; }
}

/** Why a folder is not being read now, one word each; the console says it in both languages (../consoleSources.ts). */
export type Problem = "provider" | "sign_in" | "access" | "folder_gone" | "folder_full" | "agreement" | "quota" | "storage" | "filing";

export interface SourceRow {
  tenant_id: string; provider: BillSource; id: string; status: "connected" | "again"; scope: string; account_sha256: string;
  access_sealed: string | null; access_expires_at: number | null; refresh_sealed: string | null; refreshing_until: number;
  connected_by: string; connected_at: string; updated_at: string; folder_ref: string | null; folder_name: string | null; baseline_json: string;
  settled: string | null; last_look_at: string | null; next_look_at: number; looking_until: number; failures: number; problem: Problem | null; told: string | null;
  taken: number; refused: number;
}

const STATE_TTL_MS = 10 * 60_000, FRESH_MS = 60_000, REFRESH_LOCK_MS = 30_000;
const FILES_SHOWN = 20;

const ringOf = (env: SourcesEnv): Promise<SealKeyring> => sealKeyring(env.tokenKey, env.tokenKeyPrevious ?? null);
const keyWords = (e: unknown): never => {
  if (e instanceof CustomerKeyUnavailable) throw new SourcesRefused(409, "customer_key_unavailable", "the company's own key refuses Purser, so the connection cannot be kept or opened");
  if (e instanceof SealError) throw new SourcesRefused(409, "sealing_key_unavailable", "the stored connection does not open for this company; an owner connects it again");
  throw e;
};
const seal = async (sql: Sql, env: SourcesEnv, tenantId: string, plain: string, aad: string) => { const ring = await ringOf(env); return sealForTenant(tenantId, "oauth", plain, aad, () => sealUnderDek(sql, ring, tenantId, "oauth", plain, aad)).catch(keyWords); };
const unseal = async (sql: Sql, env: SourcesEnv, tenantId: string, sealed: string, aad: string) => { const ring = await ringOf(env); return openForTenant(tenantId, "oauth", sealed, aad, () => openPlatform(sql, ring, tenantId, "oauth", sealed, aad)).catch(keyWords); };

export const sourceRow = (sql: Sql, tenantId: string, provider: BillSource) => sql.first<SourceRow>("SELECT * FROM bill_sources WHERE tenant_id = ? AND provider = ?", [tenantId, provider]);
const appOf = (env: SourcesEnv, p: BillSource) => {
  const app = env.apps[p];
  if (!app) throw new SourcesRefused(404, "not_available", `connecting ${SOURCES[p].name} is not available yet`);
  return { ...app.client, redirectUri: app.redirectUri };
};
/** The demo and a visitor's test company hold no real records, and no real mailbox may be connected to them. */
function realCompany(tenantId: string): void {
  if (isDemoTenant(tenantId) || isTryTenant(tenantId)) throw new SourcesRefused(403, "test_company", "a test company connects no folder or mailbox");
}

/** A file's own id here: which provider, which file, which version of it. Another version is another file. */
export const fileId = (p: BillSource, f: Pick<ListedFile, "id" | "version">): Promise<string> => sha256Hex(`${p}|${f.id}|${f.version}`);

// ---- What the page shows -----------------------------------------------------------------------------------------------

export async function sourcesView(sql: Sql, tenantId: string, env: SourcesEnv | undefined): Promise<Record<string, unknown>> {
  const t = new TenantDb(sql, tenantId);
  const rows = await sql.all<SourceRow>("SELECT * FROM bill_sources WHERE tenant_id = ?", [tenantId]);
  const sources = [];
  for (const p of Object.keys(SOURCES) as BillSource[]) {
    const r = rows.find((x) => x.provider === p), available = !!env?.apps[p];
    if (!r) { sources.push({ provider: p, name: SOURCES[p].name, available, status: "off" }); continue; }
    const files = await t.select<{ name: string; state: string; note: string | null; invoice_id: string | null; seen_at: string }>("bill_source_files", { provider: p }, { order: ["seen_at"], desc: true, limit: FILES_SHOWN });
    sources.push({
      provider: p, name: SOURCES[p].name, available, status: r.status, folder: r.folder_name, connected_at: r.connected_at, connected_by: r.connected_by,
      last_look_at: r.last_look_at, problem: r.status === "again" ? "sign_in" : r.problem, taken: r.taken, refused: r.refused,
      files: files.map((f) => ({ name: f.name, state: f.state, note: f.note, invoice_id: f.invoice_id, seen_at: f.seen_at })),
    });
  }
  return { switched_on: Object.keys(env?.apps ?? {}).length > 0, sources };
}

// ---- Signing in --------------------------------------------------------------------------------------------------------

export async function startSource(sql: Sql, tenantId: string, userId: string, p: BillSource, env: SourcesEnv, now: Date): Promise<{ url: string; expires_at: string }> {
  realCompany(tenantId);
  const client = appOf(env, p), state = randomState(), pkce = await newPkce(), hash = await sha256Hex(state);
  await sql.run("DELETE FROM bill_source_states WHERE expires_at < ?", [now.getTime()]);
  await sql.run("DELETE FROM bill_source_states WHERE tenant_id = ? AND provider = ? AND user_id = ?", [tenantId, p, userId]);
  await sql.run("INSERT INTO bill_source_states (state_sha256, tenant_id, provider, user_id, verifier_sealed, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
    [hash, tenantId, p, userId, await seal(sql, env, tenantId, pkce.verifier, aadOf(tenantId, `sources:${p}`, `verifier:${hash}`)), now.getTime() + STATE_TTL_MS]);
  return { url: workplaceAuthorizeUrl(oauthOf(env, p), client, { scopes: SOURCES[p].scopes, state, challenge: pkce.challenge, offline: true }), expires_at: new Date(now.getTime() + STATE_TTL_MS).toISOString() };
}

/** Google's revocation ends the whole grant of Purser's app for that person: not while the other Google source stands. */
const besideGoogle = async (sql: Sql, tenantId: string, p: BillSource): Promise<boolean> =>
  SOURCES[p].app === "google" && !!(await sql.first("SELECT 1 AS x FROM bill_sources WHERE tenant_id = ? AND provider = ?", [tenantId, p === "gmail" ? "gdrive" : "gmail"]));

const aad = (tenantId: string, p: BillSource, field: "access" | "refresh") => aadOf(tenantId, p, field);

/**
 * Finishes a connection. The state must be one this owner started, for this company and provider, within ten minutes;
 * it is spent before anything else. A folder chosen before stays when the same account signs in again; with another
 * account it is chosen anew.
 */
export async function finishSource(sql: Sql, tenantId: string, userId: string, p: BillSource, env: SourcesEnv, a: { code: string; state: string }, now: Date): Promise<{ folder_kept: boolean }> {
  realCompany(tenantId);
  const client = appOf(env, p), hash = await sha256Hex(a.state);
  const st = await sql.first<{ tenant_id: string; provider: string; user_id: string; verifier_sealed: string; expires_at: number }>("SELECT tenant_id, provider, user_id, verifier_sealed, expires_at FROM bill_source_states WHERE state_sha256 = ?", [hash]);
  const spent = st ? (await sql.run("DELETE FROM bill_source_states WHERE state_sha256 = ?", [hash])).changes : 0;
  if (!st || spent !== 1 || st.tenant_id !== tenantId || st.provider !== p || st.user_id !== userId || st.expires_at < now.getTime()) {
    throw new SourcesRefused(400, "state", "this sign-in is not one you started here, or it expired; start again");
  }
  const verifier = await unseal(sql, env, tenantId, st.verifier_sealed, aadOf(tenantId, `sources:${p}`, `verifier:${hash}`));
  const name = SOURCES[p].name;
  let t: WorkplaceTokens;
  try { t = await exchangeWorkplaceCode(env.fetch, oauthOf(env, p), client, a.code, verifier); } catch (e) {
    logEvent("warn", "bill_source_exchange_failed", { tenant: tenantId, provider: p, ...(e instanceof OAuthRefused ? { status: e.status, code: e.code } : {}) }, now);
    throw new SourcesRefused(502, "exchange", `${name} did not accept the sign-in; nothing is stored, and you can try again`);
  }
  const drop = async (code: string, words: string): Promise<never> => { if (!(await besideGoogle(sql, tenantId, p))) await revokeAt(env, p, { access: t.accessToken, refresh: t.refreshToken }); throw new SourcesRefused(409, code, words); };
  if (!granted(p, t.scope)) return drop("scope", `${name} did not give the right to read; nothing is stored. Start again and leave the box for reading ticked`);
  if (!t.refreshToken) return drop("no_refresh", `${name} gave access for a short time only; nothing is stored. Start again`);
  let account: string;
  try { account = p === "dropbox" && t.accountId ? t.accountId : await SOURCES[p].account({ token: async () => t.accessToken, fetch: env.fetch }); } catch {
    return drop("account", `${name} did not say which account was connected; nothing is stored`);
  }
  const accountSha = await sha256Hex(`${p}|${account}`), iso = now.toISOString();
  const was = await sourceRow(sql, tenantId, p), kept = !!was?.folder_ref && was.account_sha256 === accountSha;
  const v = [randomToken(12), t.scope, accountSha, await seal(sql, env, tenantId, t.accessToken, aad(tenantId, p, "access")), t.expiresIn ? now.getTime() + t.expiresIn * 1000 : null, await seal(sql, env, tenantId, t.refreshToken, aad(tenantId, p, "refresh"))];
  await sql.run(`INSERT INTO bill_sources (tenant_id, provider, id, status, scope, account_sha256, access_sealed, access_expires_at, refresh_sealed, connected_by, connected_at, updated_at)
    VALUES (?, ?, ?, 'connected', ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (tenant_id, provider) DO UPDATE SET id = excluded.id, status = 'connected', scope = excluded.scope, access_sealed = excluded.access_sealed, access_expires_at = excluded.access_expires_at,
      refresh_sealed = excluded.refresh_sealed, refreshing_until = 0, connected_by = excluded.connected_by, connected_at = excluded.connected_at, updated_at = excluded.updated_at,
      folder_ref = CASE WHEN bill_sources.account_sha256 = excluded.account_sha256 THEN bill_sources.folder_ref END,
      folder_name = CASE WHEN bill_sources.account_sha256 = excluded.account_sha256 THEN bill_sources.folder_name END,
      baseline_json = CASE WHEN bill_sources.account_sha256 = excluded.account_sha256 THEN bill_sources.baseline_json ELSE '[]' END,
      account_sha256 = excluded.account_sha256, settled = NULL, next_look_at = 0, looking_until = 0, failures = 0, problem = NULL, told = NULL`,
  [tenantId, p, ...v, userId, iso, iso]);
  logEvent("info", "bill_source_connected", { tenant: tenantId, provider: p }, now);
  return { folder_kept: kept };
}

// ---- The access token --------------------------------------------------------------------------------------------------

/** The provider no longer takes the grant: the company signs in again. The folder and what was seen stay. */
export async function endGrant(sql: Sql, r: Pick<SourceRow, "tenant_id" | "provider" | "id">, now: Date): Promise<void> {
  await sql.run("UPDATE bill_sources SET status = 'again', access_sealed = NULL, access_expires_at = NULL, refresh_sealed = NULL, refreshing_until = 0, updated_at = ? WHERE tenant_id = ? AND provider = ? AND id = ?", [now.toISOString(), r.tenant_id, r.provider, r.id]);
  logEvent("warn", "bill_source_sign_in_again", { tenant: r.tenant_id, provider: r.provider }, now);
}

/**
 * This company's token for this provider: the sealed one while it lasts, else refreshed, one at a time, and sealed at
 * once. `renew`: the provider refused the one in hand. A dead grant ends in status "again" and WorkplaceError "auth".
 */
export async function sourceToken(sql: Sql, env: SourcesEnv, tenantId: string, p: BillSource, id: string, now: Date, renew = false): Promise<string> {
  const client = appOf(env, p), r = await sourceRow(sql, tenantId, p);
  if (!r || r.id !== id) throw new SourcesRefused(409, "changed", "the connection changed meanwhile");
  if (r.status !== "connected" || !r.access_sealed || !r.refresh_sealed) throw new WorkplaceError("auth", "the provider asks you to sign in again");
  if (!renew && (r.access_expires_at === null || r.access_expires_at - now.getTime() > FRESH_MS)) return unseal(sql, env, tenantId, r.access_sealed, aad(tenantId, p, "access"));
  const mine = now.getTime() + REFRESH_LOCK_MS;
  const lock = await sql.run("UPDATE bill_sources SET refreshing_until = ? WHERE tenant_id = ? AND provider = ? AND id = ? AND status = 'connected' AND refreshing_until < ? AND access_sealed = ?", [mine, tenantId, p, id, now.getTime(), r.access_sealed]);
  if (lock.changes !== 1) throw new WorkplaceError("network", "the token is being refreshed right now");
  let t: WorkplaceTokens;
  try {
    t = await refreshWorkplaceTokens(env.fetch, oauthOf(env, p), client, await unseal(sql, env, tenantId, r.refresh_sealed, aad(tenantId, p, "refresh")), SOURCES[p].app === "microsoft" ? SOURCES[p].scopes : undefined);
  } catch (e) {
    await sql.run("UPDATE bill_sources SET refreshing_until = 0 WHERE tenant_id = ? AND provider = ? AND refreshing_until = ?", [tenantId, p, mine]);
    if (e instanceof OAuthRefused && e.permanent) { await endGrant(sql, r, now); throw new WorkplaceError("auth", "the provider asks you to sign in again"); }
    // Purser's own app refused, no answer, 429 or 5xx: the company's tokens are kept.
    if (e instanceof OAuthRefused) { logEvent(e.status >= 400 && e.status < 500 && e.status !== 429 ? "error" : "warn", "bill_source_refresh_failed", { tenant: tenantId, provider: p, status: e.status, code: e.code }, now); throw new WorkplaceError("network", "the provider did not renew the sign-in now"); }
    throw e;
  }
  const saved = await sql.run("UPDATE bill_sources SET access_sealed = ?, access_expires_at = ?, refresh_sealed = ?, refreshing_until = 0, updated_at = ? WHERE tenant_id = ? AND provider = ? AND id = ? AND refreshing_until = ?",
    [await seal(sql, env, tenantId, t.accessToken, aad(tenantId, p, "access")), t.expiresIn ? now.getTime() + t.expiresIn * 1000 : null, t.refreshToken ? await seal(sql, env, tenantId, t.refreshToken, aad(tenantId, p, "refresh")) : r.refresh_sealed, now.toISOString(), tenantId, p, id, mine]);
  if (saved.changes !== 1) throw new SourcesRefused(409, "changed", "the connection changed meanwhile");
  return t.accessToken;
}

/** Runs `work` with this company's token; a token the provider refuses is renewed once, and refused again it is dead. */
export async function withToken<T>(sql: Sql, env: SourcesEnv, r: Pick<SourceRow, "tenant_id" | "provider" | "id">, now: Date, work: (o: ReadCall) => Promise<T>): Promise<T> {
  const call = async (renew: boolean) => { const token = await sourceToken(sql, env, r.tenant_id, r.provider, r.id, now, renew); return work({ token: async () => token, fetch: env.fetch }); };
  const refused = (e: unknown) => e instanceof WorkplaceError && e.kind === "auth" && e.status === 401;
  try { return await call(false); } catch (e) {
    if (!refused(e)) throw e;
    try { return await call(true); } catch (again) { if (refused(again)) await endGrant(sql, r, now); throw again; }
  }
}

// ---- The folder --------------------------------------------------------------------------------------------------------

/** A provider's refusal in the words a person can act on; never its own text. */
function said(p: BillSource, e: unknown): never {
  const name = SOURCES[p].name;
  if (!(e instanceof WorkplaceError)) throw e;
  if (e instanceof NotAFolder) throw new SourcesRefused(400, "folder", e.message);
  if (e.kind === "too_large") throw new SourcesRefused(409, "folder_full", `${e.message}; make a folder for new bills and choose that one`);
  if (e.kind === "not_found") throw new SourcesRefused(404, "folder_gone", "that folder is not there any more; choose another");
  if (e.kind === "auth" && e.status === 403) throw new SourcesRefused(409, "access", `${name} does not let this account read there${p === "sharepoint" ? "; your administrator gives Purser access to the site first" : ""}`);
  if (e.kind === "auth") throw new SourcesRefused(409, "sign_in", `${name} asks you to sign in again`);
  throw new SourcesRefused(502, "provider", `${name} did not answer; try again shortly`);
}
async function connected(sql: Sql, tenantId: string, p: BillSource): Promise<SourceRow> {
  const r = await sourceRow(sql, tenantId, p);
  if (!r) throw new SourcesRefused(404, "not_connected", `${SOURCES[p].name} is not connected`);
  return r;
}

export async function folderChoices(sql: Sql, tenantId: string, p: BillSource, env: SourcesEnv, a: { inside: string | null; link: string | null }, now: Date): Promise<FolderChoice[]> {
  const r = await connected(sql, tenantId, p);
  return withToken(sql, env, r, now, (o) => SOURCES[p].choices(o, a)).catch((e) => said(p, e));
}

/**
 * Chooses the one folder. What stands in it now is remembered and left alone, unless the owner says to take it in too;
 * only what comes after is a new bill.
 */
export async function chooseFolder(sql: Sql, tenantId: string, p: BillSource, env: SourcesEnv, a: { ref: string; alsoExisting: boolean }, now: Date): Promise<{ folder: string; standing: number }> {
  const r = await connected(sql, tenantId, p);
  const { folder, files } = await withToken(sql, env, r, now, async (o) => { const f = await SOURCES[p].folder(o, a.ref); return { folder: f, files: await SOURCES[p].list(o, f.ref) }; }).catch((e) => said(p, e));
  const baseline = a.alsoExisting ? [] : await Promise.all(files.map(async (f) => (await fileId(p, f)).slice(0, 16)));
  const done = await sql.run("UPDATE bill_sources SET folder_ref = ?, folder_name = ?, baseline_json = ?, settled = NULL, next_look_at = 0, looking_until = 0, failures = 0, problem = NULL, told = NULL, updated_at = ? WHERE tenant_id = ? AND provider = ? AND id = ? AND status = 'connected'",
    [folder.ref, folder.name.slice(0, 200), JSON.stringify(baseline), now.toISOString(), tenantId, p, r.id]);
  if (done.changes !== 1) throw new SourcesRefused(409, "changed", "the connection changed meanwhile; look again");
  logEvent("info", "bill_source_folder", { tenant: tenantId, provider: p, standing: files.length }, now);
  return { folder: folder.name, standing: files.length };
}

/** Disconnects: the connection and its tokens go at once, whatever the provider answers. What was filed stays filed. */
export async function disconnectSource(sql: Sql, tenantId: string, p: BillSource, env: SourcesEnv | undefined, now: Date): Promise<{ disconnected: boolean; revoked_at_provider: boolean }> {
  const r = await sourceRow(sql, tenantId, p);
  await sql.run("DELETE FROM bill_source_states WHERE tenant_id = ? AND provider = ?", [tenantId, p]);
  if (!r) return { disconnected: false, revoked_at_provider: false };
  await sql.run("DELETE FROM bill_sources WHERE tenant_id = ? AND provider = ?", [tenantId, p]);
  let revoked = false;
  if (env) {
    const open = async (sealed: string | null, field: "access" | "refresh") => (sealed ? unseal(sql, env, tenantId, sealed, aad(tenantId, p, field)).catch(() => null) : null);
    if (!(await besideGoogle(sql, tenantId, p))) revoked = await revokeAt(env, p, { access: await open(r.access_sealed, "access"), refresh: await open(r.refresh_sealed, "refresh") });
  }
  logEvent("info", "bill_source_disconnected", { tenant: tenantId, provider: p, revoked }, now);
  return { disconnected: true, revoked_at_provider: revoked };
}
