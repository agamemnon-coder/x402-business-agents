// Whose Teams account is whose in Purser (./teams.ts; the design: infra/azure/services/teams.md). A person ties their work account
// once, from Purser, after a fresh passkey check: Microsoft signs them in, in that same browser, and the ID token says which account it is.
// Nothing that starts in Teams can tie anything, so nobody can send an owner a link that ties the owner's payments to their own Teams.
//
// A tie only lets that account read (./teamsView.ts). It is asked again at every read and before every message: the person is there, is
// still an owner or the CFO, the company is open, and the 90 days are not over. No token of Microsoft's is kept.
import { z } from "zod";
import { newPkce, randomState } from "../../../src/lib/oauth.js";
import { clean, readCapped } from "../../../src/workplace/http.js";
import { microsoft } from "../../../src/workplace/oauth.js";
import { ConnectRefused } from "../../src/connect.js";
import { randomToken, sha256Hex } from "../../src/crypto.js";
import { logEvent } from "../../src/log.js";
import { OidcRefused, verifyIdToken } from "../../src/oidc.js";
import { fieldKeyring } from "../../src/sealedFields.js";
import type { Role } from "../../src/auth.js";
import { aadOf } from "../../src/sealed.js";
import type { Sql } from "../../src/store.js";
import { openPlatform, sealUnderDek } from "../../src/tenantDek.js";
import { openForTenant, sealForTenant } from "../../src/tenantKeys.js";
import type { TokenSource } from "../managedIdentity.js";
import type { Fetch } from "./m365Graph.js";
import { GUID } from "./m365Settings.js";
import type { TeamsSettings } from "./teamsSettings.js";
import type { TabPerson } from "./teamsToken.js";
import { say } from "./teamsWords.js";

export const TIE_TABLES = [
  "CREATE TABLE IF NOT EXISTS teams_ties (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, directory TEXT NOT NULL, person TEXT NOT NULL, name_sealed TEXT, tied_at TEXT NOT NULL, until INTEGER NOT NULL, asks_only INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, user_id), UNIQUE (directory, person)) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS teams_states (state_sha256 TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, nonce TEXT NOT NULL, verifier_sealed TEXT NOT NULL, expires_at INTEGER NOT NULL) WITHOUT ROWID",
];
/** A tie is made anew, with the passkey, after this long. */
export const TIE_DAYS = 90;
const DAY = 86_400_000, STATE_TTL_MS = 10 * 60_000;
/** How long before its end the person is told, in Teams itself (./teamsNotices.ts). */
export const TIE_ENDS_SOON_MS = 7 * DAY;
/** The roles that may tie: who signs, and who manages the company. */
export const MAY_TIE = ["owner", "cfo"] as const;
export type TieRole = (typeof MAY_TIE)[number];
export const mayRead = (role: string | undefined): boolean => (MAY_TIE as readonly string[]).includes(role ?? "");

export interface Tied { tenant_id: string; user_id: string; role: TieRole; lang: "en" | "nl"; until: number; directory: string; person: string }
/** Somebody of any role who may ask a colleague for their key (./teamsCall.ts), and nothing more. */
export interface Asker { tenant_id: string; user_id: string; role: Role; /** 1: tied to ask only, so no amount is asked or read there. */ asks_only?: number }
export interface TieView { /** Tied to ask for a key only: it shows nothing of the company. */ asks_only: boolean; user: string; name: string; account: string | null; tied_at: string; until: string }

/** Everything a tie takes to be one but its days, in one place: its person is there, and still has a passkey of the time of the tie (after a recovery
 *  with new ones only, whoever holds the old laptop and its Teams sees nothing any more); LIVE: those too. Whoever is not in that answer has none. */
const PASSKEY = "EXISTS (SELECT 1 FROM credentials c WHERE c.tenant_id = x.tenant_id AND c.user_id = x.user_id AND c.created_at <= x.tied_at)";
const PERSON = `SELECT x.tenant_id, x.user_id, x.directory, x.person, x.until, u.role, COALESCE(u.language, t.language) AS lang FROM teams_ties x
  JOIN tenants t ON t.id = x.tenant_id AND t.closed_at IS NULL
  JOIN users u ON u.tenant_id = x.tenant_id AND u.id = x.user_id AND u.erased_at IS NULL AND u.role IN ('owner', 'cfo')
  WHERE x.asks_only = 0 AND NOT EXISTS (SELECT 1 FROM people_access p WHERE p.tenant_id = x.tenant_id AND p.user_id = x.user_id AND p.deactivated_at IS NOT NULL)`, STANDS = `${PERSON}
    AND ${PASSKEY}`, LIVE = `${STANDS} AND x.until > ?`,
  /** Every tie that is one, also of somebody who ties to ask only. Who becomes an owner or the CFO later reads nothing more by it: that takes a tie of its own, with the passkey. */
  ASKS = `SELECT x.tenant_id, x.user_id, x.directory, x.person, x.asks_only, u.role FROM teams_ties x JOIN tenants t ON t.id = x.tenant_id AND t.closed_at IS NULL JOIN users u ON u.tenant_id = x.tenant_id AND u.id = x.user_id AND u.erased_at IS NULL
  WHERE (x.asks_only = 1 OR u.role IN ('owner', 'cfo')) AND NOT EXISTS (SELECT 1 FROM people_access p WHERE p.tenant_id = x.tenant_id AND p.user_id = x.user_id AND p.deactivated_at IS NOT NULL) AND ${PASSKEY} AND x.until > ?`;

export interface TieDeps { sql: Sql; settings: TeamsSettings; origin: string; fetch: Fetch; now: () => Date; proof: TokenSource | null; /** Told of each tie that ended without anybody being asked, once: its days are over, or the passkeys of its time are gone. */ ended?: (t: { tenant_id: string; user_id: string }, why: "days" | "passkey") => Promise<void> }

export class Ties {
  constructor(private readonly d: TieDeps) {
    if ("identity" in d.settings.proof && !d.proof) throw new Error("the Teams app is set up with a managed identity, and none was given");
  }
  private get redirectUri(): string { return `${this.d.origin}/v1/teams/callback`; }

  private async ring() {
    const ring = await fieldKeyring();
    if (!ring) throw new ConnectRefused(409, say("no_key"));
    return ring;
  }
  private async seal(tenantId: string, what: string, plain: string): Promise<string> {
    const ring = await this.ring(), aad = aadOf(tenantId, "teams", what);
    return sealForTenant(tenantId, "oauth", plain, aad, () => sealUnderDek(this.d.sql, ring, tenantId, "oauth", plain, aad));
  }
  private async open(tenantId: string, what: string, sealed: string): Promise<string> {
    const ring = await this.ring(), aad = aadOf(tenantId, "teams", what);
    return openForTenant(tenantId, "oauth", sealed, aad, () => openPlatform(this.d.sql, ring, tenantId, "oauth", sealed, aad));
  }

  /** The person in Purser this Teams account is tied to, now; null: nobody. */
  of(who: TabPerson): Promise<Tied | null> { return this.d.sql.first<Tied>(`${LIVE} AND x.directory = ? AND x.person = ?`, [this.d.now().getTime(), who.directory, who.person]); }
  ofUser(tenantId: string, userId: string): Promise<Tied | null> { return this.d.sql.first<Tied>(`${LIVE} AND x.tenant_id = ? AND x.user_id = ?`, [this.d.now().getTime(), tenantId, userId]); }

  /** Who may ask a colleague for their key with this account. */
  asker(who: TabPerson): Promise<Asker | null> { return this.d.sql.first<Asker>(`${ASKS} AND x.directory = ? AND x.person = ?`, [this.d.now().getTime(), who.directory, who.person]); }

  /** The company's ties, for its owners; or one person's own. */
  async list(tenantId: string, userId?: string): Promise<TieView[]> {
    const rows = await this.d.sql.all<{ user_id: string; display_name: string; name_sealed: string | null; tied_at: string; until: number; asks_only: number }>(`SELECT x.user_id, x.asks_only, u.display_name, x.name_sealed, x.tied_at, x.until FROM teams_ties x JOIN users u ON u.tenant_id = x.tenant_id AND u.id = x.user_id WHERE x.tenant_id = ?${userId ? " AND x.user_id = ?" : ""} ORDER BY x.tied_at`, [tenantId, ...(userId ? [userId] : [])]);
    // An account whose name does not open now is no reason to show nothing: the row can still be ended.
    return Promise.all(rows.map(async (r) => ({ asks_only: r.asks_only === 1, user: r.user_id, name: r.display_name, account: r.name_sealed ? await this.open(tenantId, `name:${r.user_id}`, r.name_sealed).catch(() => null) : null, tied_at: r.tied_at, until: new Date(r.until).toISOString() })));
  }

  async start(tenantId: string, userId: string): Promise<{ url: string; expires_at: string }> {
    const now = this.d.now().getTime(), state = randomState(), nonce = randomToken(), pkce = await newPkce(), hash = await sha256Hex(state);
    await this.d.sql.run("DELETE FROM teams_states WHERE expires_at < ? OR (tenant_id = ? AND user_id = ?)", [now, tenantId, userId]);
    await this.d.sql.run("INSERT INTO teams_states (state_sha256, tenant_id, user_id, nonce, verifier_sealed, expires_at) VALUES (?, ?, ?, ?, ?, ?)", [hash, tenantId, userId, nonce, await this.seal(tenantId, `verifier:${hash}`, pkce.verifier), now + STATE_TTL_MS]);
    // Who it is, and no more: no right at Microsoft Graph, and no refresh token.
    const q = new URLSearchParams({ client_id: this.d.settings.clientId, response_type: "code", response_mode: "query", redirect_uri: this.redirectUri, scope: "openid profile", state, nonce, prompt: "select_account", code_challenge: pkce.challenge, code_challenge_method: "S256" });
    return { url: `${microsoft(this.d.settings.tenant).authorizeUrl}?${q.toString()}`, expires_at: new Date(now + STATE_TTL_MS).toISOString() };
  }

  /** `gone`: what hangs on the account that was tied before. It goes in the same step as the tie to another one, and stays with the same one. */
  async finish(tenantId: string, userId: string, code: string, state: string, gone: { sql: string; params: string[] }[], asksOnly = false): Promise<void> {
    const now = this.d.now(), hash = await sha256Hex(state), { sql } = this.d;
    const st = await sql.first<{ tenant_id: string; user_id: string; nonce: string; verifier_sealed: string; expires_at: number }>("SELECT * FROM teams_states WHERE state_sha256 = ?", [hash]);
    // Spent first, whatever follows: a state is good once.
    const spent = st ? (await sql.run("DELETE FROM teams_states WHERE state_sha256 = ?", [hash])).changes : 0;
    if (!st || spent !== 1 || st.tenant_id !== tenantId || st.user_id !== userId || st.expires_at < now.getTime()) throw new ConnectRefused(400, say("no_state"));
    const idToken = await this.idToken(tenantId, code, await this.open(tenantId, `verifier:${hash}`, st.verifier_sealed));
    let claims: Record<string, unknown>;
    try { claims = await verifyIdToken(this.d.fetch as typeof fetch, "microsoft", { clientId: this.d.settings.clientId, tenant: this.d.settings.tenant }, idToken, st.nonce, now); } catch (e) {
      if (!(e instanceof OidcRefused)) throw e;
      logEvent("warn", "teams_identity_refused", { tenant: tenantId, status: e.status }, now);
      throw new ConnectRefused(502, say("who"));
    }
    const directory = String(claims.tid ?? "").toLowerCase(), person = String(claims.oid ?? "").toLowerCase();
    if (directory !== this.d.settings.tenant || !GUID.test(person)) throw new ConnectRefused(502, say("who"));
    const name = clean(typeof claims.preferred_username === "string" ? claims.preferred_username : "", 200);
    // One that is no tie any more (its person left, its days are over) does not stand in the way of a new one.
    await this.sweep();
    const other = await sql.first("SELECT 1 FROM teams_ties WHERE directory = ? AND person = ? AND NOT (tenant_id = ? AND user_id = ?)", [directory, person, tenantId, userId]);
    if (other) throw new ConnectRefused(409, say("tied_elsewhere"));
    const was = await sql.first<{ directory: string; person: string }>("SELECT directory, person FROM teams_ties WHERE tenant_id = ? AND user_id = ?", [tenantId, userId]), same = was?.directory === directory && was.person === person;
    try {
      await sql.batch([...(same ? [] : gone), { sql: `INSERT INTO teams_ties (tenant_id, user_id, directory, person, name_sealed, tied_at, until, asks_only) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (tenant_id, user_id) DO UPDATE SET directory = excluded.directory, person = excluded.person, name_sealed = excluded.name_sealed, tied_at = excluded.tied_at, until = excluded.until, asks_only = excluded.asks_only`,
        params: [tenantId, userId, directory, person, name ? await this.seal(tenantId, `name:${userId}`, name) : null, now.toISOString(), now.getTime() + TIE_DAYS * DAY, asksOnly ? 1 : 0] }]);
    } catch (e) {
      // Two at the same moment: the table takes one.
      if (/UNIQUE/i.test(e instanceof Error ? e.message : "")) throw new ConnectRefused(409, say("tied_elsewhere"));
      throw e;
    }
    logEvent("info", "teams_tied", { tenant: tenantId }, now);
  }

  /** False: there was none. */
  async end(tenantId: string, userId: string): Promise<boolean> {
    return (await this.d.sql.run("DELETE FROM teams_ties WHERE tenant_id = ? AND user_id = ?", [tenantId, userId])).changes === 1;
  }
  /** Rows that are no tie any more go for good: a person taken back later, or made owner again, ties again with the passkey. */
  async sweep(): Promise<void> {
    const now = this.d.now().getTime();
    // Ended by nobody, so nobody knows: the one end that has to be said.
    for (const t of await this.d.sql.all<{ tenant_id: string; user_id: string }>(`${STANDS} AND x.until <= ?`, [now])) {
      if ((await this.d.sql.run("DELETE FROM teams_ties WHERE tenant_id = ? AND user_id = ? AND until <= ?", [t.tenant_id, t.user_id, now])).changes === 1) await this.d.ended?.(t, "days");
    }
    // A new laptop: the passkeys of its time are gone and the person is still there. Its messages would stop without a word.
    for (const t of await this.d.sql.all<{ tenant_id: string; user_id: string }>(`${PERSON} AND NOT ${PASSKEY}`)) {
      if ((await this.d.sql.run("DELETE FROM teams_ties WHERE tenant_id = ? AND user_id = ? AND NOT EXISTS (SELECT 1 FROM credentials c WHERE c.tenant_id = teams_ties.tenant_id AND c.user_id = teams_ties.user_id AND c.created_at <= teams_ties.tied_at)", [t.tenant_id, t.user_id])).changes === 1) await this.d.ended?.(t, "passkey");
    }
    await this.d.sql.run(`DELETE FROM teams_ties WHERE NOT EXISTS (SELECT 1 FROM (${ASKS}) l WHERE l.tenant_id = teams_ties.tenant_id AND l.user_id = teams_ties.user_id)`, [now]);
    await this.d.sql.run("DELETE FROM teams_states WHERE expires_at < ?", [now]);
  }

  private async idToken(tenantId: string, code: string, verifier: string): Promise<string> {
    let status = 0;
    try {
      const r = await this.d.fetch(microsoft(this.d.settings.tenant).tokenUrl, { method: "POST", redirect: "error", signal: AbortSignal.timeout(20_000), headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({ client_id: this.d.settings.clientId, ...(await proofOf(this.d)), grant_type: "authorization_code", code, redirect_uri: this.redirectUri, code_verifier: verifier }).toString() });
      ({ status } = r);
      const a = z.object({ id_token: z.string().min(1).max(16_384) }).safeParse(JSON.parse(new TextDecoder().decode(await readCapped(r, 128 * 1024, "Entra"))));
      // The access token beside it is not looked at and not kept.
      if (r.ok && a.success) return a.data.id_token;
      if (status === 401) this.d.proof?.forget();
    } catch { /* said below, without Microsoft's words */ }
    logEvent("warn", "teams_exchange_failed", { tenant: tenantId, status }, this.d.now());
    throw new ConnectRefused(502, say("not_accepted"));
  }
}

/** What shows Microsoft that it is Purser's registration that asks: the secret, or the managed identity's token. */
export async function proofOf(d: { settings: TeamsSettings; proof: TokenSource | null }): Promise<Record<string, string>> {
  const { proof } = d.settings;
  return "secret" in proof ? { client_secret: proof.secret } : { client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer", client_assertion: await d.proof!.get() };
}
