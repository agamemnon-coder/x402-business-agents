// A company's connected folders and mailboxes (docs/integrations/bills-from-folders.md): signing in at the provider,
// keeping its tokens sealed for this company, choosing the one folder, and disconnecting. The same rules as the other
// connections (../connect.ts): the state is good once, for ten minutes, for the owner who started it; tokens are sealed
// under the company's key and never logged, returned, exported or restored. What reads the folder is ./look.ts.

import type { BillSource } from "../../../src/lib/billOrigin.js";
import { newPkce, OAuthRefused, randomState } from "../../../src/lib/oauth.js";
import { WorkplaceError } from "../../../src/workplace/http.js";
import { NotAFolder, type FolderChoice, type ListedFile, type ReadCall } from "../../../src/workplace/listing.js";
import { exchangeWorkplaceCode, refreshWorkplaceTokens, workplaceAuthorizeUrl, type WorkplaceTokens } from "../../../src/workplace/oauth.js";
import { hmacB64u, randomToken, sha256Hex } from "../crypto.js";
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
export type Problem = "provider" | "sign_in" | "access" | "folder_gone" | "folder_full" | "agreement" | "quota" | "storage" | "daily" | "filing";

export interface SourceRow {
  tenant_id: string; provider: BillSource; id: string; status: "connected" | "again"; scope: string; account_sha256: string; account_key: string | null;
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

/** The invoices a row names, as it keeps them. */
export function idsOf(json: string): string[] { try { const v = JSON.parse(json) as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; } }
/**
 * A mail of which some bills are in and some are not, in plain words (the Dutch: bsNoted in ../consoleSources.ts). `not`
 * is null when a try ended without an answer: then nobody knows about the rest, and it says so. `yet`: Purser still tries.
 */
export function partWords(bills: number, not: number | null, yet: boolean): string {
  const rest = not === null ? "; Purser does not know about the rest" : not > 0 ? `, ${not} ${not === 1 ? "is" : "are"} not${yet ? " yet" : ""}` : "";
  return `${bills} ${bills === 1 ? "bill is" : "bills are"} in${rest}`;
}

// ---- What the page shows -----------------------------------------------------------------------------------------------

export async function sourcesView(sql: Sql, tenantId: string, env: SourcesEnv | undefined): Promise<Record<string, unknown>> {
  const t = new TenantDb(sql, tenantId);
  const rows = await sql.all<SourceRow>("SELECT * FROM bill_sources WHERE tenant_id = ?", [tenantId]);
  const sources = [];
  for (const p of Object.keys(SOURCES) as BillSource[]) {
    const r = rows.find((x) => x.provider === p), available = !!env?.apps[p];
    if (!r) { sources.push({ provider: p, name: SOURCES[p].name, available, status: "off" }); continue; }
    const files = await t.select<{ id: string; name: string; state: string; note: string | null; invoice_id: string | null; invoice_ids_json: string; not_in: number | null; seen_at: string; again: number }>("bill_source_files", { provider: p }, { order: ["seen_at"], desc: true, limit: FILES_SHOWN });
    sources.push({
      provider: p, name: SOURCES[p].name, available, status: r.status, folder: r.folder_name, connected_at: r.connected_at, connected_by: r.connected_by,
      last_look_at: r.last_look_at, problem: r.status === "again" ? "sign_in" : r.problem, taken: r.taken, refused: r.refused,
      files: files.map((f) => ({ f, ids: idsOf(f.invoice_ids_json) })).map(({ f, ids }) => ({
        name: f.name, state: f.state, note: f.state === "taking" && ids.length ? partWords(ids.length, f.not_in, true) : f.note, invoice_id: f.invoice_id, invoice_ids: ids, bills_not_in: f.not_in, seen_at: f.seen_at, ...(f.state === "refused" && f.again ? { again: f.id } : {}) })),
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

const aad = (tenantId: string, p: BillSource, field: "access" | "refresh") => aadOf(tenantId, p, field);

// ---- Ending the access at the provider ---------------------------------------------------------------------------------
//
// Google's revocation ends the person's whole grant of Purser's app, for Drive and Gmail alike and in every company they
// signed in for. So it is asked for only when no other row, of any company, still holds a token of that account. The
// check answers this code yes or no and nothing of it is said to anyone: a company only reads that Purser holds no access
// any more, and how to remove Purser at the provider itself. Whatever cannot be told apart counts as in use.

/** A keyed hash of the provider's account, the same in every company; the part before the colon names the key it was made with. */
async function accountKey(env: SourcesEnv, p: BillSource, wide: string | null): Promise<string | null> {
  if (SOURCES[p].app === "microsoft" || !wide) return null;
  const secret = `bill-source-account|${env.tokenKey}`;
  // The key's name, not a part of the hash: the hash itself stays whole.
  const name = (await sha256Hex(secret)).slice(0, 12);
  return `${name}:${await hmacB64u(secret, `${SOURCES[p].app}|${wide}`)}`;
}
/**
 * A row without that hash, or with one made with an older key, keeps every grant of the provider in use. The account is
 * not kept, so changing the key cannot make the hash again; the provider is asked once more when a token is renewed.
 */
async function nameAccount(sql: Sql, env: SourcesEnv, r: SourceRow, t: WorkplaceTokens): Promise<void> {
  if (SOURCES[r.provider].app === "microsoft" || r.account_key?.startsWith((await accountKey(env, r.provider, "-"))!.slice(0, 13))) return;
  try {
    const key = await accountKey(env, r.provider, (await SOURCES[r.provider].account({ token: async () => t.accessToken, fetch: env.fetch }, t)).wide);
    if (key) await sql.run("UPDATE bill_sources SET account_key = ? WHERE tenant_id = ? AND provider = ? AND id = ?", [key, r.tenant_id, r.provider, r.id]);
  } catch { /* at the next renewal */ }
}
async function stillUsed(sql: Sql, p: BillSource, key: string | null): Promise<boolean> {
  const same = (Object.keys(SOURCES) as BillSource[]).filter((x) => SOURCES[x].app === SOURCES[p].app), of = `provider IN (${same.map(() => "?").join(", ")}) AND refresh_sealed IS NOT NULL`;
  if (!key) return !!(await sql.first(`SELECT 1 AS x FROM bill_sources WHERE ${of} LIMIT 1`, same));
  return !!(await sql.first(`SELECT 1 AS x FROM bill_sources WHERE ${of} AND (account_key IS NULL OR account_key = ? OR substr(account_key, 1, 13) <> ?) LIMIT 1`, [...same, key, key.slice(0, 13)]));
}

/** A connection's tokens, opened just before its row goes, so its access can be ended at the provider after. Held in memory only. */
export interface Held { provider: BillSource; folder: string | null; key: string | null; access: string | null; refresh: string | null }
/** What a company holds, or what one person connected for it. Never throws: a token that does not open is left to end by itself. */
export async function heldGrants(sql: Sql, env: SourcesEnv | undefined, tenantId: string, connectedBy?: string): Promise<Held[]> {
  const rows = await sql.all<SourceRow>(`SELECT * FROM bill_sources WHERE tenant_id = ? AND refresh_sealed IS NOT NULL${connectedBy === undefined ? "" : " AND connected_by = ?"}`, connectedBy === undefined ? [tenantId] : [tenantId, connectedBy]);
  const open = async (r: SourceRow, sealed: string | null, field: "access" | "refresh") => (env && sealed ? unseal(sql, env, tenantId, sealed, aad(tenantId, r.provider, field)).catch(() => null) : null);
  return Promise.all(rows.map(async (r) => ({ provider: r.provider, folder: r.folder_name, key: r.account_key, access: await open(r, r.access_sealed, "access"), refresh: await open(r, r.refresh_sealed, "refresh") })));
}
/** Ends the access at the provider, best effort, once the rows are gone. True when the provider took it for every one. */
export async function letGo(sql: Sql, env: SourcesEnv | undefined, held: readonly Held[]): Promise<boolean> {
  let all = held.length > 0;
  for (const h of held) {
    try { all = !!env && !(await stillUsed(sql, h.provider, h.key)) && (await revokeAt(env, h.provider, h)) && all; } catch { all = false; }
  }
  return all;
}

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
  // Not kept: ended at the provider too, unless a standing connection may use the same grant. The account comes first, so
  // that can be told; a sign-in that gave no right to ask it counts as anyone's.
  const who = await SOURCES[p].account({ token: async () => t.accessToken, fetch: env.fetch }, t).catch(() => null), key = await accountKey(env, p, who?.wide ?? null);
  const drop = async (code: string, words: string): Promise<never> => { await letGo(sql, env, [{ provider: p, folder: null, key, access: t.accessToken, refresh: t.refreshToken }]); throw new SourcesRefused(409, code, words); };
  if (!granted(p, t.scope)) return drop("scope", `${name} did not give the right to read; nothing is stored. Start again and leave the box for reading ticked`);
  if (!t.refreshToken) return drop("no_refresh", `${name} gave access for a short time only; nothing is stored. Start again`);
  if (!who) return drop("account", `${name} did not say which account was connected; nothing is stored`);
  const accountSha = await sha256Hex(`${p}|${who.id}`), iso = now.toISOString();
  const was = await sourceRow(sql, tenantId, p), kept = !!was?.folder_ref && was.account_sha256 === accountSha;
  const before = was ? await heldGrants(sql, env, tenantId).then((l) => l.filter((h) => h.provider === p)) : [];
  const v = [randomToken(12), t.scope, accountSha, key, await seal(sql, env, tenantId, t.accessToken, aad(tenantId, p, "access")), t.expiresIn ? now.getTime() + t.expiresIn * 1000 : null, await seal(sql, env, tenantId, t.refreshToken, aad(tenantId, p, "refresh"))];
  // Whether this owner still has access, and the company is open, is in the write itself: the provider took its time, and
  // whoever was deactivated, given another role or erased meanwhile (../people.ts, ../privacy.ts) connects nothing.
  const { changes } = await sql.run(`INSERT INTO bill_sources (tenant_id, provider, id, status, scope, account_sha256, account_key, access_sealed, access_expires_at, refresh_sealed, connected_by, connected_at, updated_at)
    SELECT ?, ?, ?, 'connected', ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.tenant_id = ? AND u.id = ? AND u.role = 'owner' AND u.erased_at IS NULL AND t.closed_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM people_access pa WHERE pa.tenant_id = ? AND pa.user_id = ? AND pa.deactivated_at IS NOT NULL)
    ON CONFLICT (tenant_id, provider) DO UPDATE SET id = excluded.id, status = 'connected', scope = excluded.scope, account_key = excluded.account_key, access_sealed = excluded.access_sealed, access_expires_at = excluded.access_expires_at,
      refresh_sealed = excluded.refresh_sealed, refreshing_until = 0, connected_by = excluded.connected_by, connected_at = excluded.connected_at, updated_at = excluded.updated_at,
      folder_ref = CASE WHEN bill_sources.account_sha256 = excluded.account_sha256 THEN bill_sources.folder_ref END,
      folder_name = CASE WHEN bill_sources.account_sha256 = excluded.account_sha256 THEN bill_sources.folder_name END,
      baseline_json = CASE WHEN bill_sources.account_sha256 = excluded.account_sha256 THEN bill_sources.baseline_json ELSE '[]' END,
      account_sha256 = excluded.account_sha256, settled = NULL, next_look_at = 0, looking_until = 0, failures = 0, problem = NULL, told = NULL`,
  [tenantId, p, ...v, userId, iso, iso, tenantId, userId, tenantId, userId]);
  if (changes !== 1) return drop("not_owner", "only an owner who still has access connects a folder or mailbox; nothing is stored");
  // The sign-in this one replaces, of another account: its access ends too, unless something still stands on it.
  await letGo(sql, env, before);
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
  await nameAccount(sql, env, r, t);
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

/** "Try again" on a file Purser gave up on: taken in at the next look, with its tries at nothing. Only such a file. */
export async function retryFile(sql: Sql, tenantId: string, p: BillSource, file: string, now: Date): Promise<void> {
  const r = await connected(sql, tenantId, p);
  const done = await sql.run("UPDATE bill_source_files SET state = 'taking', attempts = 0, misses = 0, retry_at = 0, again = 0, note = NULL WHERE tenant_id = ? AND provider = ? AND id = ? AND state = 'refused' AND again = 1", [tenantId, p, file]);
  if (done.changes !== 1) throw new SourcesRefused(409, "no_retry", "this file is not one Purser can try again");
  await sql.run("UPDATE bill_sources SET settled = NULL, next_look_at = 0, refused = MAX(0, refused - 1), updated_at = ? WHERE tenant_id = ? AND provider = ? AND id = ?", [now.toISOString(), tenantId, p, r.id]);
}

/** Disconnects: the connection and its tokens go at once, whatever the provider answers. What was filed stays filed. */
export async function disconnectSource(sql: Sql, tenantId: string, p: BillSource, env: SourcesEnv | undefined, now: Date): Promise<{ disconnected: boolean }> {
  const r = await sourceRow(sql, tenantId, p);
  await sql.run("DELETE FROM bill_source_states WHERE tenant_id = ? AND provider = ?", [tenantId, p]);
  if (!r) return { disconnected: false };
  const held = (await heldGrants(sql, env, tenantId)).filter((h) => h.provider === p);
  await sql.run("DELETE FROM bill_sources WHERE tenant_id = ? AND provider = ?", [tenantId, p]);
  // Whether it was ended there stays in the log: not ended would hint that someone else's connection uses the account.
  const revoked = await letGo(sql, env, held);
  logEvent("info", "bill_source_disconnected", { tenant: tenantId, provider: p, revoked }, now);
  return { disconnected: true };
}
