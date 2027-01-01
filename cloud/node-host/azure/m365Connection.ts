// A company's connection with Microsoft 365 (./m365.ts): an owner signs in at Microsoft with a work account and allows Purser
// the least each part needs. The authorization code flow with PKCE, a state that is good once and only for the owner who
// started it, and an ID token that is checked, as Purser's other connections do it (../../src/connect.ts, ../../src/oidc.ts).
//   https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow (read 29 Dec 2026)
//
// The tokens are sealed under the company's own data key, bound to the company and to what they are, as every other
// connection's (../../src/tenantDek.ts); they are opened for one run and kept nowhere else. No answer of the API, no log and
// no error holds one. A refresh writes only when the row is the one it began with, so one that lands after the owner
// disconnected brings nothing back.
import { z } from "zod";
import { newPkce, randomState } from "../../../src/lib/oauth.js";
import { clean } from "../../../src/workplace/http.js";
import { microsoft } from "../../../src/workplace/oauth.js";
import { ConnectRefused } from "../../src/connect.js";
import { randomToken, sha256Hex } from "../../src/crypto.js";
import { logEvent } from "../../src/log.js";
import { OidcRefused, verifyIdToken } from "../../src/oidc.js";
import { fieldKeyring } from "../../src/sealedFields.js";
import { aadOf } from "../../src/sealed.js";
import type { Sql } from "../../src/store.js";
import { openPlatform, sealUnderDek } from "../../src/tenantDek.js";
import { openForTenant, sealForTenant } from "../../src/tenantKeys.js";
import type { TokenSource } from "../managedIdentity.js";
import type { Fetch } from "./m365Graph.js";
import { GUID, type M365Settings } from "./m365Settings.js";
import { say } from "./m365Words.js";

/** What an owner may switch on, and the one right each asks for. All delegated: never more than the person who signs in has. */
export const PARTS = {
  mail: "https://graph.microsoft.com/Mail.Read",
  onedrive: "https://graph.microsoft.com/Files.ReadWrite.AppFolder",
  sharepoint: "https://graph.microsoft.com/Sites.Selected",
  // For the label on the mail and nothing else (./m365Labels.ts). Asked for apart; the right to send mail never is.
  labels: "https://graph.microsoft.com/Mail.ReadWrite",
} as const;
export type Part = keyof typeof PARTS;
export const isPart = (s: string): s is Part => Object.hasOwn(PARTS, s);
/** Who signed in, by an ID token; and a refresh token, or the connection would end within the hour. */
const ALWAYS = ["openid", "profile", "offline_access"];

export const CONNECTION_TABLES = [
  `CREATE TABLE IF NOT EXISTS m365_connections (tenant_id TEXT PRIMARY KEY, status TEXT NOT NULL CHECK (status IN ('connected', 'disconnected')), directory TEXT NOT NULL, person TEXT NOT NULL, name_sealed TEXT,
    parts TEXT NOT NULL, access_sealed TEXT, access_expires_at INTEGER, refresh_sealed TEXT, connected_by TEXT NOT NULL, connected_at TEXT NOT NULL, version TEXT NOT NULL, ended_reason TEXT) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS m365_states (state_sha256 TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, parts TEXT NOT NULL, nonce TEXT NOT NULL, verifier_sealed TEXT NOT NULL, expires_at INTEGER NOT NULL) WITHOUT ROWID`,
];

const STATE_TTL_MS = 10 * 60_000, FRESH_MS = 5 * 60_000, TOKEN_TIMEOUT_MS = 20_000;
/** Why a connection ended: an owner did it; Microsoft takes the token no more; the person whose account it is left the company in Purser. */
export type EndedBy = "owner" | "refused" | "person_left";
/** Microsoft's words for "this person must sign in again": the token is dead, or a new rule of theirs asks for the person. */
const DEAD = new Set(["invalid_grant", "interaction_required", "consent_required", "login_required"]);

interface Row {
  tenant_id: string; status: "connected" | "disconnected"; directory: string; person: string; name_sealed: string | null; parts: string; access_sealed: string | null;
  access_expires_at: number | null; refresh_sealed: string | null; connected_by: string; connected_at: string; version: string; ended_reason: EndedBy | null;
}
export interface ConnectionView { status: "not_connected" | "connected" | "disconnected"; account: string | null; parts: Part[]; connected_at: string | null; ended_reason: EndedBy | null }

const TokenAnswer = z.object({ access_token: z.string().min(1).max(16_384), refresh_token: z.string().min(1).max(16_384), expires_in: z.number().positive().max(86_400 * 2), scope: z.string().max(4_000), id_token: z.string().min(1).max(16_384).optional() });
type Tokens = z.infer<typeof TokenAnswer>;
class TokenRefused extends Error { constructor(readonly status: number, readonly code: string) { super(`the token request: ${status}${code ? ` ${code}` : ""}`); } }

export interface ConnectionDeps {
  sql: Sql; settings: M365Settings; origin: string; fetch: Fetch; now: () => Date;
  /** The managed identity's token that Microsoft takes as proof, where the settings name one instead of a secret. */
  proof: TokenSource | null;
  /** An owner has to hear of it: the connection ended without anybody asking. */
  ended?: (tenantId: string, reason: EndedBy) => Promise<void>;
}

const partsOf = (s: string): Part[] => s.split(" ").filter(isPart);
/** "https://graph.microsoft.com/Mail.Read" and "mail.read" are the same right: Microsoft answers either way. */
const short = (scope: string): string => scope.slice(scope.lastIndexOf("/") + 1).toLowerCase();

export class Connections {
  private readonly refreshing = new Map<string, Promise<string>>();
  constructor(private readonly d: ConnectionDeps) {
    if ("identity" in d.settings.proof && !d.proof) throw new Error("Microsoft 365 is set up with a managed identity, and none was given");
  }

  private get redirectUri(): string { return `${this.d.origin}/v1/m365/callback`; }
  /** For every company there is; ./m365.ts asks each of them in turn. */
  async connected(): Promise<string[]> {
    return (await this.d.sql.all<{ tenant_id: string }>("SELECT c.tenant_id FROM m365_connections c JOIN tenants t ON t.id = c.tenant_id WHERE c.status = 'connected' AND t.closed_at IS NULL ORDER BY c.tenant_id")).map((r) => r.tenant_id);
  }
  private row(tenantId: string): Promise<Row | null> { return this.d.sql.first<Row>("SELECT * FROM m365_connections WHERE tenant_id = ?", [tenantId]); }

  private async ring() {
    const ring = await fieldKeyring();
    if (!ring) throw new ConnectRefused(409, say("no_key"));
    return ring;
  }
  private async seal(tenantId: string, what: string, plain: string): Promise<string> {
    const ring = await this.ring(), aad = aadOf(tenantId, "microsoft365", what);
    return sealForTenant(tenantId, "oauth", plain, aad, () => sealUnderDek(this.d.sql, ring, tenantId, "oauth", plain, aad));
  }
  private async open(tenantId: string, what: string, sealed: string): Promise<string> {
    const ring = await this.ring(), aad = aadOf(tenantId, "microsoft365", what);
    return openForTenant(tenantId, "oauth", sealed, aad, () => openPlatform(this.d.sql, ring, tenantId, "oauth", sealed, aad));
  }

  async view(tenantId: string): Promise<ConnectionView> {
    const r = await this.row(tenantId);
    if (!r) return { status: "not_connected", account: null, parts: [], connected_at: null, ended_reason: null };
    // Whose account it is, for the page; one that does not open now is no reason to show nothing.
    const account = r.status === "connected" && r.name_sealed ? await this.open(tenantId, "name", r.name_sealed).catch(() => null) : null;
    return { status: r.status, account, parts: r.status === "connected" ? partsOf(r.parts) : [], connected_at: r.connected_at, ended_reason: r.ended_reason };
  }

  /** Microsoft's own page for the owner to sign in and allow: what is there already, and `parts`. */
  async start(tenantId: string, userId: string, parts: readonly Part[]): Promise<{ url: string; expires_at: string }> {
    const now = this.d.now().getTime(), had = await this.row(tenantId);
    const all = [...new Set([...(had?.status === "connected" ? partsOf(had.parts) : []), ...parts])].sort();
    if (!all.length) throw new ConnectRefused(400, say("not_allowed"));
    const state = randomState(), nonce = randomToken(), pkce = await newPkce(), hash = await sha256Hex(state);
    await this.d.sql.run("DELETE FROM m365_states WHERE expires_at < ? OR (tenant_id = ? AND user_id = ?)", [now, tenantId, userId]);
    await this.d.sql.run("INSERT INTO m365_states (state_sha256, tenant_id, user_id, parts, nonce, verifier_sealed, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [hash, tenantId, userId, all.join(" "), nonce, await this.seal(tenantId, `verifier:${hash}`, pkce.verifier), now + STATE_TTL_MS]);
    const q = new URLSearchParams({ client_id: this.d.settings.clientId, response_type: "code", response_mode: "query", redirect_uri: this.redirectUri, scope: [...ALWAYS, ...all.map((p) => PARTS[p])].join(" "), state, nonce,
      // Chosen each time: the mailbox with the invoices is often not the account the browser is signed in with.
      prompt: "select_account", code_challenge: pkce.challenge, code_challenge_method: "S256" });
    return { url: `${microsoft(this.d.settings.tenant).authorizeUrl}?${q.toString()}`, expires_at: new Date(now + STATE_TTL_MS).toISOString() };
  }

  /** `other`: another Microsoft account than before, so what was chosen in the old one names nothing here. */
  async finish(tenantId: string, userId: string, code: string, state: string): Promise<{ other: boolean }> {
    const now = this.d.now(), hash = await sha256Hex(state);
    const st = await this.d.sql.first<{ tenant_id: string; user_id: string; parts: string; nonce: string; verifier_sealed: string; expires_at: number }>("SELECT * FROM m365_states WHERE state_sha256 = ?", [hash]);
    // Spent first, whatever follows: a state is good once.
    const spent = st ? (await this.d.sql.run("DELETE FROM m365_states WHERE state_sha256 = ?", [hash])).changes : 0;
    if (!st || spent !== 1 || st.tenant_id !== tenantId || st.user_id !== userId || st.expires_at < now.getTime()) throw new ConnectRefused(400, say("no_state"));
    const parts = partsOf(st.parts), verifier = await this.open(tenantId, `verifier:${hash}`, st.verifier_sealed);
    let t: Tokens;
    try { t = await this.ask({ grant_type: "authorization_code", code, redirect_uri: this.redirectUri, code_verifier: verifier }); } catch (e) {
      logEvent("warn", "m365_exchange_failed", { tenant: tenantId, ...(e instanceof TokenRefused ? { status: e.status, code: e.code } : {}) }, now);
      throw new ConnectRefused(502, say("not_accepted"));
    }
    const granted = new Set(t.scope.split(/\s+/).map(short));
    if (!parts.every((p) => granted.has(short(PARTS[p])))) throw new ConnectRefused(409, say("not_all"));
    let claims: Record<string, unknown>;
    try { claims = await verifyIdToken(this.d.fetch as typeof fetch, "microsoft", { clientId: this.d.settings.clientId, tenant: this.d.settings.tenant }, t.id_token ?? "", st.nonce, now); } catch (e) {
      if (!(e instanceof OidcRefused)) throw e;
      logEvent("warn", "m365_identity_refused", { tenant: tenantId, status: e.status }, now);
      throw new ConnectRefused(502, say("who"));
    }
    const directory = String(claims.tid ?? "").toLowerCase(), person = String(claims.oid ?? "").toLowerCase();
    if (!GUID.test(directory) || !GUID.test(person)) throw new ConnectRefused(502, say("who"));
    const name = clean(typeof claims.preferred_username === "string" ? claims.preferred_username : "", 200) || "a Microsoft 365 account";
    const had = await this.row(tenantId), iso = now.toISOString();
    await this.d.sql.run(`INSERT INTO m365_connections (tenant_id, status, directory, person, name_sealed, parts, access_sealed, access_expires_at, refresh_sealed, connected_by, connected_at, version, ended_reason)
      VALUES (?, 'connected', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT (tenant_id) DO UPDATE SET status = 'connected', directory = excluded.directory, person = excluded.person, name_sealed = excluded.name_sealed, parts = excluded.parts, access_sealed = excluded.access_sealed,
        access_expires_at = excluded.access_expires_at, refresh_sealed = excluded.refresh_sealed, connected_by = excluded.connected_by, connected_at = excluded.connected_at, version = excluded.version, ended_reason = NULL`,
      [tenantId, directory, person, await this.seal(tenantId, "name", name), parts.join(" "), await this.seal(tenantId, "access", t.access_token), now.getTime() + t.expires_in * 1000, await this.seal(tenantId, "refresh", t.refresh_token), userId, iso, randomToken(12)]);
    logEvent("info", "m365_connected", { tenant: tenantId, parts: parts.join(",") }, now);
    return { other: !had || had.directory !== directory || had.person !== person };
  }

  /** The tokens go at once. False: there was no connection. */
  async end(tenantId: string, reason: EndedBy, version?: string): Promise<boolean> {
    const done = await this.d.sql.run(`UPDATE m365_connections SET status = 'disconnected', name_sealed = NULL, access_sealed = NULL, access_expires_at = NULL, refresh_sealed = NULL, ended_reason = ?, version = ? WHERE tenant_id = ? AND status = 'connected'${version ? " AND version = ?" : ""}`,
      [reason, randomToken(12), tenantId, ...(version ? [version] : [])]);
    if (done.changes !== 1) return false;
    logEvent(reason === "owner" ? "info" : "warn", "m365_disconnected", { tenant: tenantId, reason }, this.d.now());
    if (reason !== "owner") await this.d.ended?.(tenantId, reason);
    return true;
  }

  /**
   * One thing less: the token with the right goes at once, and the next is asked of Microsoft without it. What the person once
   * allowed there stays in their list at Microsoft until they take it away; Purser holds no token with it. A refresh
   * that is under way began with the version before, so it brings nothing back.
   */
  async drop(tenantId: string, part: Part): Promise<void> {
    const r = await this.row(tenantId), had = r ? partsOf(r.parts) : [], left = had.filter((p) => p !== part);
    if (r?.status !== "connected" || left.length === had.length || !left.length) return;
    await this.d.sql.run("UPDATE m365_connections SET parts = ?, access_sealed = ?, access_expires_at = 0, version = ? WHERE tenant_id = ? AND status = 'connected' AND version = ?", [left.join(" "), await this.seal(tenantId, "access", "none"), randomToken(12), tenantId, r.version]);
    if ((await this.row(tenantId))?.parts.split(" ").includes(part)) return this.drop(tenantId, part);
  }

  /** Whether it still stands: asked again between two things a run does, so a disconnected one stops in the middle of it. */
  async stands(tenantId: string, part: Part): Promise<boolean> {
    const r = await this.d.sql.first<{ parts: string }>("SELECT c.parts FROM m365_connections c JOIN tenants t ON t.id = c.tenant_id WHERE c.tenant_id = ? AND c.status = 'connected' AND t.closed_at IS NULL", [tenantId]);
    return !!r && partsOf(r.parts).includes(part);
  }

  /** A token that is good for five minutes more; null: there is no connection. One refresh at a time for each company. */
  async token(tenantId: string, o: { anew?: boolean } = {}): Promise<string | null> {
    const r = await this.row(tenantId);
    if (r?.status !== "connected" || !r.access_sealed || !r.refresh_sealed) return null;
    // Whoever connected it left the company, in Purser: it is their mailbox, so it ends with them.
    const who = await this.d.sql.first<{ gone: number }>("SELECT (u.erased_at IS NOT NULL OR EXISTS (SELECT 1 FROM people_access p WHERE p.tenant_id = u.tenant_id AND p.user_id = u.id AND p.deactivated_at IS NOT NULL)) AS gone FROM users u WHERE u.tenant_id = ? AND u.id = ?", [tenantId, r.connected_by]);
    if (!who || who.gone) { await this.end(tenantId, "person_left", r.version); return null; }
    if (!o.anew && r.access_expires_at !== null && r.access_expires_at - this.d.now().getTime() > FRESH_MS) return this.open(tenantId, "access", r.access_sealed);
    const going = this.refreshing.get(tenantId);
    if (going) return going;
    const run = this.refresh(r).finally(() => { this.refreshing.delete(tenantId); });
    this.refreshing.set(tenantId, run);
    return run;
  }

  private async refresh(r: Row): Promise<string> {
    const { tenant_id: tenantId } = r, parts = partsOf(r.parts);
    let t: Tokens;
    try {
      t = await this.ask({ grant_type: "refresh_token", refresh_token: await this.open(tenantId, "refresh", r.refresh_sealed!), scope: [...ALWAYS, ...parts.map((p) => PARTS[p])].join(" ") });
    } catch (e) {
      if (e instanceof TokenRefused && DEAD.has(e.code)) {
        await this.end(tenantId, "refused", r.version);
        throw new ConnectRefused(409, say("ended"));
      }
      // Purser's own registration was refused, or nobody answered: the company's tokens are kept.
      if (e instanceof TokenRefused) { logEvent("error", "m365_refresh_failed", { tenant: tenantId, status: e.status, code: e.code }, this.d.now()); throw new ConnectRefused(502, say("no_token")); }
      throw e;
    }
    const name = r.name_sealed ? await this.open(tenantId, "name", r.name_sealed).catch(() => null) : null;
    // The name is sealed again too: everything here then hangs on the company's newest data key (../../src/tenantDek.ts).
    const saved = await this.d.sql.run("UPDATE m365_connections SET access_sealed = ?, access_expires_at = ?, refresh_sealed = ?, name_sealed = ?, version = ? WHERE tenant_id = ? AND status = 'connected' AND version = ?",
      [await this.seal(tenantId, "access", t.access_token), this.d.now().getTime() + t.expires_in * 1000, await this.seal(tenantId, "refresh", t.refresh_token), name === null ? r.name_sealed : await this.seal(tenantId, "name", name), randomToken(12), tenantId, r.version]);
    if (saved.changes !== 1) throw new ConnectRefused(409, say("changed"));
    return t.access_token;
  }

  /** A token request, with the proof that it is Purser's registration that asks. */
  private async ask(form: Record<string, string>): Promise<Tokens> {
    const { proof, clientId, tenant } = this.d.settings;
    const mine: Record<string, string> = "secret" in proof ? { client_secret: proof.secret } : { client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer", client_assertion: await this.d.proof!.get() };
    let r: Response, text: string;
    try {
      r = await this.d.fetch(microsoft(tenant).tokenUrl, { method: "POST", redirect: "error", signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS), headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams({ client_id: clientId, ...mine, ...form }).toString() });
      text = (await r.text()).slice(0, 128 * 1024);
    } catch { throw new TokenRefused(0, "no_answer"); }
    let raw: unknown = null;
    try { raw = JSON.parse(text); } catch { /* said below */ }
    if (!r.ok) {
      const code = (raw as { error?: unknown } | null)?.error;
      // Our own proof was not taken: the next attempt asks the identity for a new one.
      if (code === "invalid_client") this.d.proof?.forget();
      throw new TokenRefused(r.status, typeof code === "string" && /^[a-z_]{1,40}$/.test(code) ? code : "");
    }
    const p = TokenAnswer.safeParse(raw);
    if (!p.success) throw new TokenRefused(r.status, "unexpected_answer");
    return p.data;
  }
}
