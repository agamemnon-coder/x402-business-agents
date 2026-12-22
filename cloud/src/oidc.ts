// Sign in with Google, Microsoft, GitHub or Apple for Purser Cloud, per person and per company (20 Nov; GitHub, the
// invite and the sign-in without a company's address, 21 Dec 2026).
//
// A person LINKS their own identity to their own membership in one of two ways:
//   link     while signed in with their passkey (a fresh passkey check): Settings;
//   invite   with an owner's invite, whose one-time secret proves the membership. The invite is spent by it, and the
//            page that finished gets a fresh one-time secret, good no longer than the invite was, to make the person's
//            passkey with. Whoever uses an invite first has it; its link works for no one after that.
// After that they can sign in to that company with it. Such a sign-in is READ ONLY: it never gives owner rights, never
// replaces the passkey, and approving money still takes the CFO's passkey over the exact terms. The person's own passkey
// raises it to a passkey session (POST /v1/auth/step-up, ./auth.ts raisedSession). A link is the provider's issuer and
// subject (its stable id for the person), never an e-mail match: an address someone controls elsewhere signs no one in.
//
// A sign-in may leave the company out: the identity, once the provider proved it, is looked up in every company it is
// linked in. One: that company. Several: 409 choose_company with those companies (the person's own), and they pick.
//
// GitHub is OAuth 2.0, not OpenID Connect: there is no ID token. The code is exchanged with the client secret and the
// PKCE verifier, and the person is GitHub's numeric user id (GET /user, `id`: it never changes; a login can be renamed
// and taken over, so it is only shown). No scope is asked for, and the access token is dropped after that one read.
//
// The flow is the authorization code flow with state and nonce, and PKCE (S256) where the provider documents it (Google,
// Microsoft; Apple documents no PKCE for its REST flow, so its code is bound by state, nonce and its client secret). The
// state is good once, for ten minutes, and only in the browser that started it (the hash of a browser secret the console
// keeps in its tab). A sign-in's state is sealed and stored nowhere; a link's and an invite's are rows. The ID token is checked here: RS256 only, the signature against the provider's JWKS (fetched on
// first use and cached, never at module load), the issuer, the audience, the expiry, the issue time and the nonce.
//
// How long ago the person signed in to the provider (max_age, auth_time; ASVS V3.6.1): Apple always says. Google says
// only for an app that is verified and has "Session age claims" switched on, Microsoft only when auth_time is added as an
// optional claim (both read 21 Dec 2026): without it neither sends auth_time, and refusing for that refused every real
// sign-in. So: a stated auth_time that is too old is always refused; one left out by Google or Microsoft is accepted
// with a token issued in the last minutes. The session is read only either way.
//
// Providers, from their documentation (read 20 Nov 2026):
//   Google     accounts.google.com/o/oauth2/v2/auth, oauth2.googleapis.com/token, www.googleapis.com/oauth2/v3/certs,
//              issuer https://accounts.google.com (or accounts.google.com).
//   Microsoft  login.microsoftonline.com/{tenant}/oauth2/v2.0/{authorize,token}, …/discovery/v2.0/keys; tenant "common",
//              "organizations" or a directory id; the issuer is https://login.microsoftonline.com/{tid}/v2.0 for the
//              token's own tid (checked to be a directory id, and the configured one when one is configured).
//   GitHub     github.com/login/oauth/{authorize,access_token}, api.github.com/user.
//   Apple      appleid.apple.com/auth/{authorize,token,keys}, issuer https://appleid.apple.com; with a scope Apple answers
//              by form_post (a POST to the redirect URI); the client secret is an ES256 JWT Purser signs with the Sign
//              in with Apple key (a Worker secret), five minutes long, made for each token request.
// Off unless the cloud has a client for the provider (OIDC_GOOGLE_*, OIDC_MICROSOFT_*, OIDC_GITHUB_*, OIDC_APPLE_*; cloud/src/worker.ts).

import { fromB64, hmacB64u, randomToken, sameString, sha256Hex, toB64u } from "./crypto.js";
import { egressAllowed } from "./egress.js";
import { logEvent } from "./log.js";
import type { Sql } from "./store.js";
import { isDeactivated } from "./people.js";
import { ensureSessionsTable } from "./sessions.js";
import { TenantDb, WriteConflict, type Stmt } from "./tenant.js";

export const IDPS = ["google", "microsoft", "github", "apple"] as const;
export type IdpName = (typeof IDPS)[number];
export const isIdp = (s: string): s is IdpName => (IDPS as readonly string[]).includes(s);

export interface IdpClient {
  clientId: string;
  /** Google and Microsoft: the client secret. Apple: none (the secret is a JWT made from `apple`). */
  clientSecret?: string;
  /** Microsoft: "common" (default), "organizations" or a directory (tenant) id. */
  tenant?: string;
  /** Apple: the team id, the Sign in with Apple key's id and its private key (PKCS#8 PEM, from the .p8 file). */
  apple?: { teamId: string; keyId: string; privateKeyPem: string };
  /**
   * Microsoft, X-PLAN-008 (D36): the certificate credential registered on the app registration, for private_key_jwt.
   * Its SHA-256 thumbprint (x5t#S256, base64url of SHA-256 over the certificate's DER) and its RSA private key (PKCS#8
   * PEM). Set, the token request carries a signed client assertion and never the client secret.
   */
  certificate?: { thumbprintS256: string; privateKeyPem: string };
}

export interface OidcEnv {
  clients: Partial<Record<IdpName, IdpClient>>;
  /** How the cloud reaches the providers' token and JWKS endpoints (the Worker's fetch; a stand-in in tests). */
  fetch: typeof fetch;
}

/**
 * Why a sign-in or a link was refused, for the console's own words (each also carries a plain sentence):
 *   provider_off     not configured in this cloud (the console shows no button for it)
 *   start_lost       not started in this browser, already used, or older than ten minutes
 *   provider_refused the provider did not accept the code, or its answer does not check
 *   provider_down    the provider did not answer
 *   bad_token        the ID token failed a check
 *   not_linked       the account is real, and linked to no one here
 *   no_access        the person was removed or deactivated
 *   linked_elsewhere the account is linked to another person in this company
 *   wrong_person     a link finished by someone other than who started it
 *   choose_company   the account is linked in several companies
 *   invite_spent     the invite was used, replaced or expired meanwhile
 *   busy             too many starts are open
 */
export type OidcCode = "provider_off" | "start_lost" | "provider_refused" | "provider_down" | "bad_token" | "not_linked" | "no_access" | "linked_elsewhere" | "wrong_person" | "choose_company" | "invite_spent" | "busy" | "replaces_link";
export class OidcRefused extends Error {
  constructor(readonly status: 400 | 401 | 403 | 404 | 409 | 502, message: string, readonly code: OidcCode = status === 401 ? "bad_token" : status === 404 ? "provider_off" : "provider_refused",
    /** choose_company only: the companies this proven identity is linked in. */
    readonly companies?: { tenant: string; company: string }[]) { super(message); }
}

const STATE_TTL_MS = 10 * 60_000;
const SKEW_MS = 60_000;
/**
 * ASVS V3.6.1 (Level 3): the longest a provider's sign-in may be old, asked of it (max_age, OpenID Connect Core 1.0
 * section 3.1.2.1) and checked in the ID token's auth_time, which a provider must return when max_age is asked. A person
 * who signed in to Google, Microsoft, GitHub or Apple longer ago than this is asked by the provider to sign in again.
 */
export const MAX_AUTH_AGE_S = 600;
const MS_CONSUMERS = "9188040d-6c67-4c5b-b112-36a304b66dad";
/** GitHub's answer to who signed in, and the issuer its links are kept under (an ID token would name one; GitHub has none). */
const GITHUB_USER = "https://api.github.com/user";
export const GITHUB_ISSUER = "https://github.com";
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface Idp {
  authorize: string; token: string; jwks: string; scope: string; pkce: boolean; formPost: boolean;
  /** OAuth 2.0 without an ID token: who signed in is read from the provider's API (GitHub). */
  userApi?: string;
  /** The provider sends auth_time whenever max_age is asked (Apple). Google and Microsoft only when the app is set up for it. */
  saysAuthTime: boolean;
  issuerOk(iss: string, claims: Record<string, unknown>): boolean;
}

export function idpOf(name: IdpName, c: IdpClient): Idp {
  if (name === "google") return {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", jwks: "https://www.googleapis.com/oauth2/v3/certs",
    scope: "openid email", pkce: true, formPost: false, saysAuthTime: false, issuerOk: (iss) => iss === "https://accounts.google.com" || iss === "accounts.google.com",
  };
  if (name === "microsoft") {
    const tenant = c.tenant || "common";
    if (tenant !== "common" && tenant !== "organizations" && !GUID.test(tenant)) throw new OidcRefused(404, "the Microsoft sign-in is set up with an unknown tenant");
    const base = `https://login.microsoftonline.com/${tenant}`;
    return {
      authorize: `${base}/oauth2/v2.0/authorize`, token: `${base}/oauth2/v2.0/token`, jwks: `${base}/discovery/v2.0/keys`,
      scope: "openid email profile", pkce: true, formPost: false, saysAuthTime: false,
      issuerOk: (iss, claims) => {
        const tid = typeof claims.tid === "string" ? claims.tid : "";
        if (!GUID.test(tid) || iss !== `https://login.microsoftonline.com/${tid}/v2.0`) return false;
        if (GUID.test(tenant)) return tid === tenant;
        return tenant === "organizations" ? tid !== MS_CONSUMERS : true;
      },
    };
  }
  if (name === "github") return {
    authorize: "https://github.com/login/oauth/authorize", token: "https://github.com/login/oauth/access_token", jwks: "", userApi: GITHUB_USER,
    scope: "", pkce: true, formPost: false, saysAuthTime: false, issuerOk: () => false,
  };
  return {
    authorize: "https://appleid.apple.com/auth/authorize", token: "https://appleid.apple.com/auth/token", jwks: "https://appleid.apple.com/auth/keys",
    scope: "email", pkce: false, formPost: true, saysAuthTime: true, issuerOk: (iss) => iss === "https://appleid.apple.com",
  };
}

/** The redirect URI each provider is registered with: one per provider, for linking and signing in alike. */
export const redirectUriOf = (origin: string, p: IdpName) => `${origin.replace(/\/$/, "")}/v1/auth/oidc/${p}/callback`;

function clientOf(env: OidcEnv | undefined, p: IdpName): IdpClient {
  const c = env?.clients[p];
  if (!c) throw new OidcRefused(404, `signing in with ${p} is not switched on in this cloud`, "provider_off");
  return c;
}

export const offered = (env: OidcEnv | undefined): IdpName[] => IDPS.filter((p) => Boolean(env?.clients[p]));

const b64uText = (s: string) => toB64u(new TextEncoder().encode(s));

/**
 * Starts a link (a signed-in person, for their own membership) or the acceptance of an invite (whoever holds its secret).
 * Answers the provider's URL and the browser secret the console keeps in its tab until it finishes. Each start is a row
 * for ten minutes, a few at once per person, so nobody else's starts can use up theirs.
 */
export async function startOidc(sql: Sql, env: OidcEnv | undefined, a: Start): Promise<Started> {
  const { client, idp } = providerFor(env, a.provider);
  const ms = a.now.getTime();
  const state = randomToken(32), nonce = randomToken(24), browser = randomToken(32);
  const verifier = idp.pkce ? randomToken(32) : null;
  await sql.run("DELETE FROM oidc_states WHERE expires_at < ?", [ms]);
  const open = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM oidc_states WHERE tenant_id = ? AND user_id = ? AND purpose = ?", [a.tenantId, a.userId, a.purpose]))?.n ?? 0;
  if (open >= OPEN_STARTS) throw new OidcRefused(409, "too many sign-ins are open at once; try again in a few minutes", "busy");
  await sql.run("INSERT INTO oidc_states (state_sha256, purpose, tenant_id, user_id, enrolment_id, provider, nonce, verifier, browser_sha256, replaces, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [await sha256Hex(state), a.purpose, a.tenantId, a.userId, a.enrolmentId ?? null, a.provider, nonce, verifier, await sha256Hex(browser), a.replaces ? 1 : 0, ms + STATE_TTL_MS]);
  return started(client, idp, a, { state, nonce, verifier, browser });
}

type Purpose = "link" | "sign-in" | "invite";
interface Start { provider: IdpName; purpose: Exclude<Purpose, "sign-in">; tenantId: string; userId: string; enrolmentId?: string; replaces?: boolean; origin: string; now: Date }
interface Started { url: string; browser_secret: string; expires_at: string }
/** A person's own links, or acceptances of their invite, open at once. */
const OPEN_STARTS = 20;

/**
 * Starts a sign-in, for anyone. Nothing is stored (22 Dec 2026): starts were rows under caps that everyone shared, so a
 * flood from a few networks stopped every other person's sign-in with an account. The state itself carries what the
 * finish needs, sealed (sealState), and only a sign-in that finishes writes a row, which says the state is used.
 *
 * `tenantId` "": the company is left out, and the identity's own links say which one. NO_SUCH_COMPANY: a name that is no
 * company, a closed one or the demo (production review, 3 Dec: a 404 here listed which companies exist). It gets the
 * same answer after the same work, and its state can never finish.
 */
export async function startSignIn(env: OidcEnv | undefined, a: { provider: IdpName; tenantId: string; secret: string; origin: string; now: Date }): Promise<Started> {
  const { client, idp } = providerFor(env, a.provider);
  const browser = randomToken(32);
  const s = await sealState(a.secret, { provider: a.provider, tenantId: a.tenantId, browser: (await sha256Hex(browser)).slice(0, 32), expiresAt: a.now.getTime() + STATE_TTL_MS });
  return started(client, idp, a, { state: s.state, nonce: s.nonce, verifier: idp.pkce ? s.verifier : null, browser });
}

/** Of no company: a tenant id is "t_" and more. */
export const NO_SUCH_COMPANY = "-";

function providerFor(env: OidcEnv | undefined, p: IdpName): { client: IdpClient; idp: ReturnType<typeof idpOf> } {
  const client = clientOf(env, p);
  return { client, idp: idpOf(p, client) };
}

async function started(client: IdpClient, idp: ReturnType<typeof idpOf>, a: { provider: IdpName; origin: string; now: Date }, s: { state: string; nonce: string; verifier: string | null; browser: string }): Promise<Started> {
  const q = new URLSearchParams({ response_type: "code", client_id: client.clientId, redirect_uri: redirectUriOf(a.origin, a.provider), state: s.state });
  if (idp.scope) q.set("scope", idp.scope);
  if (!idp.userApi) q.set("nonce", s.nonce);
  if (s.verifier) { q.set("code_challenge", toB64u(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s.verifier))))); q.set("code_challenge_method", "S256"); }
  if (idp.formPost) q.set("response_mode", "form_post");
  if (!idp.userApi) q.set("max_age", String(MAX_AUTH_AGE_S));
  // Google's own way to ask for auth_time (its Security bundle); left out of the token where the app is not set up for it.
  if (a.provider === "google") q.set("claims", JSON.stringify({ id_token: { auth_time: { essential: true } } }));
  if (a.provider !== "apple") q.set("prompt", "select_account");
  if (a.provider === "github") q.set("allow_signup", "false");
  return { url: `${idp.authorize}?${q.toString()}`, browser_secret: s.browser, expires_at: new Date(a.now.getTime() + STATE_TTL_MS).toISOString() };
}

// --- A sign-in's sealed state -----------------------------------------------------------------------------------------

/** What a sign-in's state says once opened. The nonce and the PKCE verifier are derived from it, so they are not in it. */
interface SealedStart { provider: IdpName; tenantId: string; /** The first 32 hex characters of the browser secret's SHA-256. */ browser: string; expiresAt: number }
/** Room for a tenant id: every state is as long as every other, so its length says nothing about the company. */
const TENANT_ROOM = 66;
const SEALED_LEN = 12 + 1 + 6 + 16 + 1 + TENANT_ROOM + 16;

async function stateKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", fromB64(await hmacB64u(secret, "purser/oidc-state/v1/key")), "AES-GCM", false, ["encrypt", "decrypt"]);
}
const derived = async (secret: string, state: string) => ({ nonce: await hmacB64u(secret, `purser/oidc-state/v1/nonce|${state}`), verifier: await hmacB64u(secret, `purser/oidc-state/v1/verifier|${state}`) });

/** AES-256-GCM under a key only this cloud has: the provider and the browser carry the state, and read nothing in it. */
async function sealState(secret: string, s: SealedStart): Promise<{ state: string; nonce: string; verifier: string }> {
  const tenant = new TextEncoder().encode(s.tenantId);
  if (tenant.length > TENANT_ROOM) throw new Error("the tenant id is longer than a sign-in state has room for");
  const plain = new Uint8Array(1 + 6 + 16 + 1 + TENANT_ROOM);
  plain[0] = IDPS.indexOf(s.provider);
  let t = s.expiresAt;
  for (let i = 6; i >= 1; i--) { plain[i] = t % 256; t = Math.floor(t / 256); }
  for (let i = 0; i < 16; i++) plain[7 + i] = parseInt(s.browser.slice(2 * i, 2 * i + 2), 16);
  plain[23] = tenant.length;
  plain.set(tenant, 24);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await stateKey(secret), plain));
  const out = new Uint8Array(SEALED_LEN);
  out.set(iv);
  out.set(sealed, 12);
  const state = toB64u(out);
  return { state, ...(await derived(secret, state)) };
}

/** What a sealed state says, or null when this cloud did not seal it. */
async function openState(secret: string, state: string): Promise<(SealedStart & { nonce: string; verifier: string }) | null> {
  let raw: Uint8Array<ArrayBuffer>, p: Uint8Array;
  try { raw = fromB64(state); } catch { return null; }
  if (raw.length !== SEALED_LEN || toB64u(raw) !== state) return null;
  try { p = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(0, 12) }, await stateKey(secret), raw.slice(12))); } catch { return null; }
  const provider = IDPS[p[0]!];
  if (!provider) return null;
  let expiresAt = 0;
  for (let i = 1; i <= 6; i++) expiresAt = expiresAt * 256 + p[i]!;
  const browser = [...p.slice(7, 23)].map((x) => x.toString(16).padStart(2, "0")).join("");
  return { provider, expiresAt, browser, tenantId: new TextDecoder().decode(p.slice(24, 24 + p[23]!)), ...(await derived(secret, state)) };
}

// --- The ID token -----------------------------------------------------------------------------------------------------

interface Jwk { kid?: string; kty?: string; alg?: string; use?: string; n?: string; e?: string }
/** JWKS per URL, fetched on first use and kept an hour; refetched at most once a minute for a key id it does not hold. */
const jwksCache = new Map<string, { keys: Jwk[]; at: number }>();
export function forgetJwks(): void { jwksCache.clear(); }

async function keysOf(f: typeof fetch, url: string, kid: string, now: number): Promise<Jwk[]> {
  const held = jwksCache.get(url);
  if (held && now - held.at < 3_600_000 && (held.keys.some((k) => k.kid === kid) || now - held.at < 60_000)) return held.keys;
  let res: Response;
  // The providers' endpoints are fixed in this file; the allow rule holds them anyway (./egress.ts; ASVS V12.6.1).
  if (!egressAllowed(url)) throw new OidcRefused(502, "the provider's signing keys are at an address Purser does not call");
  try { res = await f(url, { method: "GET", headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) }); } catch { throw new OidcRefused(502, "the provider's signing keys could not be read; try again"); }
  if (!res.ok) throw new OidcRefused(502, "the provider's signing keys could not be read; try again");
  const j = (await res.json().catch(() => ({}))) as { keys?: unknown };
  const keys = Array.isArray(j.keys) ? (j.keys as Jwk[]).filter((k) => k && k.kty === "RSA" && typeof k.n === "string" && typeof k.e === "string").slice(0, 50) : [];
  jwksCache.set(url, { keys, at: now });
  return keys;
}

const jsonOf = (part: string): Record<string, unknown> => {
  try { const v = JSON.parse(new TextDecoder().decode(fromB64(part))) as unknown; return v && typeof v === "object" ? v as Record<string, unknown> : {}; } catch { return {}; }
};

/** The ID token's claims once every check passes; OidcRefused(401) with the check that failed otherwise. */
export async function verifyIdToken(f: typeof fetch, provider: IdpName, client: IdpClient, token: string, nonce: string, now: Date): Promise<Record<string, unknown>> {
  const idp = idpOf(provider, client);
  const parts = token.split(".");
  if (parts.length !== 3 || token.length > 16_000) throw new OidcRefused(401, "the ID token is not a JWT");
  const header = jsonOf(parts[0]!), claims = jsonOf(parts[1]!);
  if (header.alg !== "RS256" || typeof header.kid !== "string") throw new OidcRefused(401, "the ID token is not signed with RS256");
  const jwk = (await keysOf(f, idp.jwks, header.kid, now.getTime())).find((k) => k.kid === header.kid);
  if (!jwk) throw new OidcRefused(401, "the ID token's key is not among the provider's keys");
  const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  let good: boolean;
  try { good = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromB64(parts[2]!), new TextEncoder().encode(`${parts[0]}.${parts[1]}`)); } catch { good = false; }
  if (!good) throw new OidcRefused(401, "the ID token's signature does not check");
  if (typeof claims.iss !== "string" || !idp.issuerOk(claims.iss, claims)) throw new OidcRefused(401, "the ID token is from another issuer");
  const aud = claims.aud;
  const audOk = aud === client.clientId || (Array.isArray(aud) && aud.includes(client.clientId) && (aud.length === 1 || claims.azp === client.clientId));
  if (!audOk) throw new OidcRefused(401, "the ID token is for another application");
  const t = now.getTime();
  if (typeof claims.exp !== "number" || claims.exp * 1000 + SKEW_MS <= t) throw new OidcRefused(401, "the ID token expired");
  if (typeof claims.iat !== "number" || claims.iat * 1000 - SKEW_MS > t) throw new OidcRefused(401, "the ID token is issued in the future");
  if (typeof claims.nonce !== "string" || claims.nonce !== nonce) throw new OidcRefused(401, "the ID token's nonce is not this sign-in's");
  if (typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 255) throw new OidcRefused(401, "the ID token names no subject");
  // ASVS V3.6.1: the provider's last authentication, no older than max_age asked. Google and Microsoft leave it out
  // unless the app is set up for it (the head of this file): then the token itself must be minutes old.
  if (claims.auth_time === undefined && !idp.saysAuthTime) {
    if (t - claims.iat * 1000 > MAX_AUTH_AGE_S * 1000 + SKEW_MS) throw new OidcRefused(401, `the ID token was issued more than ${MAX_AUTH_AGE_S / 60} minutes ago; sign in again`);
    return claims;
  }
  if (typeof claims.auth_time !== "number") throw new OidcRefused(401, "the ID token does not say when the person last signed in (auth_time)");
  if (claims.auth_time * 1000 - SKEW_MS > t || (t - claims.auth_time * 1000) > MAX_AUTH_AGE_S * 1000 + SKEW_MS) throw new OidcRefused(401, `the person last signed in to the provider more than ${MAX_AUTH_AGE_S / 60} minutes ago; sign in again`);
  return claims;
}

// --- The token request ------------------------------------------------------------------------------------------------

function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem.replace(/\\n/g, "\n").replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s+/g, "");
  return fromB64(body);
}

/** Apple's client secret: an ES256 JWT { iss: team, sub: Services ID, aud: appleid.apple.com }, five minutes long. */
export async function appleClientSecret(c: IdpClient, now: Date): Promise<string> {
  if (!c.apple) throw new OidcRefused(404, "signing in with Apple is not set up (team id, key id and private key)");
  let key: CryptoKey;
  try { key = await crypto.subtle.importKey("pkcs8", pemToDer(c.apple.privateKeyPem), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]); } catch { throw new OidcRefused(404, "the Sign in with Apple key does not load (a PKCS#8 .p8 key is expected)"); }
  const iat = Math.floor(now.getTime() / 1000);
  const head = b64uText(JSON.stringify({ alg: "ES256", kid: c.apple.keyId, typ: "JWT" }));
  const body = b64uText(JSON.stringify({ iss: c.apple.teamId, iat, exp: iat + 300, aud: "https://appleid.apple.com", sub: c.clientId }));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(`${head}.${body}`)));
  return `${head}.${body}.${toB64u(sig)}`;
}

export const CLIENT_ASSERTION_TYPE = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";

/**
 * Microsoft's private_key_jwt client assertion (RFC 7523; Microsoft identity platform "certificate credentials"): a
 * PS256 JWT { aud: the token endpoint, iss = sub: the client id, a fresh jti, five minutes } with the certificate's
 * x5t#S256 in its header. A key that is not an RSA PKCS#8 key, or a thumbprint that is not 43 base64url characters,
 * is refused: sign-in never falls back to the secret.
 */
export async function microsoftClientAssertion(c: IdpClient, tokenEndpoint: string, now: Date): Promise<string> {
  const cert = c.certificate;
  if (!cert || !/^[A-Za-z0-9_-]{43}$/.test(cert.thumbprintS256)) throw new OidcRefused(404, "the Microsoft certificate credential is not set up (its SHA-256 thumbprint and private key)");
  let key: CryptoKey;
  try { key = await crypto.subtle.importKey("pkcs8", pemToDer(cert.privateKeyPem), { name: "RSA-PSS", hash: "SHA-256" }, false, ["sign"]); } catch { throw new OidcRefused(404, "the Microsoft certificate's private key does not load (an RSA PKCS#8 key is expected)"); }
  const iat = Math.floor(now.getTime() / 1000);
  const head = b64uText(JSON.stringify({ alg: "PS256", typ: "JWT", "x5t#S256": cert.thumbprintS256 }));
  const body = b64uText(JSON.stringify({ aud: tokenEndpoint, iss: c.clientId, sub: c.clientId, jti: crypto.randomUUID(), nbf: iat, iat, exp: iat + 300 }));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "RSA-PSS", saltLength: 32 }, key, new TextEncoder().encode(`${head}.${body}`)));
  return `${head}.${body}.${toB64u(sig)}`;
}

/** The provider's token answer for a code: the ID token, or (GitHub) the access token its one read of the person takes. */
async function tokenFor(env: OidcEnv, provider: IdpName, client: IdpClient, code: string, verifier: string | null, origin: string, now: Date): Promise<string> {
  const idp = idpOf(provider, client);
  const form = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUriOf(origin, provider), client_id: client.clientId });
  // X-PLAN-008: Microsoft with a certificate registered authenticates by a signed assertion, and the secret is never sent.
  if (provider === "microsoft" && client.certificate) {
    form.set("client_assertion_type", CLIENT_ASSERTION_TYPE);
    form.set("client_assertion", await microsoftClientAssertion(client, idp.token, now));
  } else form.set("client_secret", provider === "apple" ? await appleClientSecret(client, now) : client.clientSecret ?? "");
  if (verifier) form.set("code_verifier", verifier);
  let res: Response;
  if (!egressAllowed(idp.token)) throw new OidcRefused(502, "the provider's token endpoint is at an address Purser does not call");
  try {
    res = await env.fetch(idp.token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: form.toString(), signal: AbortSignal.timeout(15_000) });
  } catch { throw new OidcRefused(502, `${provider} did not answer; try again`, "provider_down"); }
  const j = (await res.json().catch(() => ({}))) as { id_token?: unknown; access_token?: unknown; error?: unknown };
  const token = idp.userApi ? j.access_token : j.id_token;
  // GitHub answers a refused code with 200 and an error field.
  if (!res.ok || j.error !== undefined || typeof token !== "string" || !token) {
    logEvent("warn", "oidc_exchange_failed", { provider, status: res.status, code: typeof j.error === "string" && /^[a-z_]{1,40}$/.test(j.error) ? j.error : "" }, now);
    throw new OidcRefused(502, `${provider} did not accept the sign-in; nothing changed, and you can try again`);
  }
  return token;
}

/** Who a GitHub access token speaks for: the numeric user id, never the login or an e-mail address (both can change hands). */
async function githubPerson(env: OidcEnv, accessToken: string): Promise<{ subject: string; login: string | null }> {
  if (!egressAllowed(GITHUB_USER)) throw new OidcRefused(502, "GitHub's API is at an address Purser does not call");
  let res: Response;
  try {
    res = await env.fetch(GITHUB_USER, { method: "GET", headers: { authorization: `Bearer ${accessToken}`, accept: "application/vnd.github+json", "user-agent": "purser-cloud-signin", "x-github-api-version": "2022-11-28" }, signal: AbortSignal.timeout(10_000) });
  } catch { throw new OidcRefused(502, "github did not answer; try again", "provider_down"); }
  const j = (await res.json().catch(() => ({}))) as { id?: unknown; login?: unknown };
  if (!res.ok || typeof j.id !== "number" || !Number.isSafeInteger(j.id) || j.id <= 0) throw new OidcRefused(502, "github did not say who signed in; nothing changed, and you can try again");
  return { subject: String(j.id), login: typeof j.login === "string" && /^[A-Za-z0-9-]{1,39}$/.test(j.login) ? j.login : null };
}

interface Finished { purpose: Purpose; tenantId: string; userId: string | null; enrolmentId: string | null; replaces: boolean; issuer: string; subject: string; email: string | null; account: string | null }

const START_LOST = () => new OidcRefused(400, "this sign-in was not started in this browser, or it expired; start again", "start_lost");

/** What a state was started for, spent: a sign-in's sealed one (a row says it is used), or a link's or an invite's row. */
async function spend(sql: Sql, a: { provider: IdpName; state: string; browserSecret: string; secret: string; pkce: boolean; now: Date }): Promise<{ purpose: Purpose; tenant_id: string; user_id: string | null; enrolment_id: string | null; nonce: string; verifier: string | null; replaces: number }> {
  const hash = await sha256Hex(a.state), browser = await sha256Hex(a.browserSecret), now = a.now.getTime();
  const s = await openState(a.secret, a.state);
  if (s) {
    if (s.expiresAt <= now || s.expiresAt > now + STATE_TTL_MS || s.tenantId === NO_SUCH_COMPANY) throw START_LOST();
    await sql.run("DELETE FROM oidc_states WHERE expires_at < ?", [now]);
    // Used once, whatever follows: of two finishes at once, one writes the row.
    const used = await sql.run("INSERT INTO oidc_states (state_sha256, purpose, tenant_id, provider, nonce, browser_sha256, expires_at) VALUES (?, 'sign-in', '', ?, '', '', ?) ON CONFLICT(state_sha256) DO NOTHING", [hash, a.provider, s.expiresAt]);
    if (used.changes !== 1 || s.provider !== a.provider || !sameString(s.browser, browser.slice(0, 32))) throw START_LOST();
    return { purpose: "sign-in", tenant_id: s.tenantId, user_id: null, enrolment_id: null, nonce: s.nonce, verifier: a.pkce ? s.verifier : null, replaces: 0 };
  }
  const st = await sql.first<{ purpose: Purpose; tenant_id: string; user_id: string | null; enrolment_id: string | null; provider: string; nonce: string; verifier: string | null; browser_sha256: string; replaces: number; expires_at: number }>(
    "SELECT purpose, tenant_id, user_id, enrolment_id, provider, nonce, verifier, browser_sha256, replaces, expires_at FROM oidc_states WHERE state_sha256 = ?", [hash]);
  const spent = st ? (await sql.run("DELETE FROM oidc_states WHERE state_sha256 = ?", [hash])).changes : 0;
  if (!st || spent !== 1 || st.provider !== a.provider || st.expires_at < now || st.browser_sha256 !== browser) throw START_LOST();
  return st;
}

/**
 * Spends the state (once, whatever follows), checks it is this provider's and this browser's and still fresh, exchanges
 * the code and checks the ID token. Answers what the state was for and the provider's claims.
 */
async function finish(sql: Sql, env: OidcEnv | undefined, a: { provider: IdpName; code: string; state: string; browserSecret: string; secret: string; origin: string; now: Date })
  : Promise<Finished> {
  const client = clientOf(env, a.provider);
  const st = await spend(sql, { ...a, pkce: idpOf(a.provider, client).pkce });
  const token = await tokenFor(env!, a.provider, client, a.code, st.verifier, a.origin, a.now);
  const base = { purpose: st.purpose, tenantId: st.tenant_id, userId: st.user_id, enrolmentId: st.enrolment_id, replaces: st.replaces === 1 };
  if (a.provider === "github") {
    const who = await githubPerson(env!, token);
    return { ...base, issuer: GITHUB_ISSUER, subject: who.subject, email: null, account: who.login ? `@${who.login}` : null };
  }
  const claims = await verifyIdToken(env!.fetch, a.provider, client, token, st.nonce, a.now);
  const verified = claims.email_verified === true || claims.email_verified === "true" || claims.xms_edov === true;
  const email = typeof claims.email === "string" && verified ? claims.email.slice(0, 200).toLowerCase() : null;
  return { ...base, issuer: claims.iss as string, subject: claims.sub as string, email, account: null };
}

const eventId = () => `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`;

/**
 * Ends the person's sessions, but `keep` (the one asking): a session does not say which account opened it, so an account
 * that stops signing in takes every other session along (review of 22 Dec 2026: they read on for up to eight hours).
 */
function endOtherSessions(db: TenantDb, userId: string, keep: string | null, iso: string): Stmt {
  return { sql: "UPDATE sessions SET ended_at = ? WHERE tenant_id = ? AND user_id = ? AND ended_at IS NULL AND id <> ?", params: [iso, db.tenantId, userId, keep ?? ""] };
}

/** The identity on this person's membership, replacing the one of the same provider they had (whose sessions end); refused when it is another person's. */
async function linkStatements(db: TenantDb, provider: IdpName, r: Finished, userId: string, iso: string, via: "settings" | "invite", session: string | null): Promise<Stmt[]> {
  const taken = await db.one<{ user_id: string }>("identity_links", { provider, issuer: r.issuer, subject: r.subject });
  if (taken && taken.user_id !== userId) throw new OidcRefused(409, "this account is already linked to another person in this company", "linked_elsewhere");
  const had = await db.one<{ issuer: string; subject: string }>("identity_links", { user_id: userId, provider });
  const replaced = had && (had.issuer !== r.issuer || had.subject !== r.subject);
  return [db.delete("identity_links", { user_id: userId, provider }), ...(replaced ? [endOtherSessions(db, userId, session, iso)] : []),
    db.insert("identity_links", { provider, issuer: r.issuer, subject: r.subject, user_id: userId, email: r.email, account: r.account, linked_at: iso }),
    db.insert("security_events", { id: eventId(), at: iso, kind: "identity.linked", actor: userId, detail_json: JSON.stringify({ provider, via }) })];
}

/** Finishes a link for the signed-in person who started it: their identity, on their membership, in their company. */
export async function finishLink(sql: Sql, env: OidcEnv | undefined, a: { provider: IdpName; code: string; state: string; browserSecret: string; secret: string; origin: string; tenantId: string; userId: string; session?: string | null; now: Date }): Promise<{ provider: IdpName; email: string | null; account: string | null; linked_at: string }> {
  const r = await finish(sql, env, a);
  if (r.purpose !== "link" || r.tenantId !== a.tenantId || r.userId !== a.userId) throw new OidcRefused(400, "this link was started by someone else, or for another company; start again", "wrong_person");
  const db = new TenantDb(sql, a.tenantId);
  const iso = a.now.toISOString();
  await ensureSessionsTable(sql);
  await db.apply(await linkStatements(db, a.provider, r, a.userId, iso, "settings", a.session ?? null));
  logEvent("info", "identity.linked", { tenant: a.tenantId, provider: a.provider }, a.now);
  return { provider: a.provider, email: r.email, account: r.account, linked_at: iso };
}

/**
 * Finishes a sign-in: the person whose membership the identity is linked to, if any, and still there. A start that named
 * no company is looked up by the identity the provider just proved (this one query is across companies, as an invite's
 * is by its id; it answers only the person's own memberships).
 */
async function finishSignIn(sql: Sql, provider: IdpName, r: Finished): Promise<{ tenantId: string; userId: string }> {
  const notLinked = (where: string) => new OidcRefused(401, `this ${provider} account is not linked to anyone ${where}: sign in with your passkey, then link it in Settings`, "not_linked");
  if (!r.tenantId) {
    const rows = await sql.all<{ tenant_id: string; user_id: string; slug: string; name: string }>(`SELECT l.tenant_id, l.user_id, t.slug, t.name FROM identity_links l
      JOIN tenants t ON t.id = l.tenant_id AND t.closed_at IS NULL JOIN users u ON u.tenant_id = l.tenant_id AND u.id = l.user_id AND u.erased_at IS NULL
      LEFT JOIN people_access pa ON pa.tenant_id = l.tenant_id AND pa.user_id = l.user_id
      WHERE l.provider = ? AND l.issuer = ? AND l.subject = ? AND pa.deactivated_at IS NULL ORDER BY t.slug LIMIT 50`, [provider, r.issuer, r.subject]);
    if (!rows.length) throw notLinked("in Purser Cloud");
    if (rows.length > 1) throw new OidcRefused(409, "this account is linked in more than one company: choose which one to open", "choose_company", rows.map((x) => ({ tenant: x.slug, company: x.name })));
    return { tenantId: rows[0]!.tenant_id, userId: rows[0]!.user_id };
  }
  const db = new TenantDb(sql, r.tenantId);
  const link = await db.one<{ user_id: string }>("identity_links", { provider, issuer: r.issuer, subject: r.subject });
  if (!link) throw notLinked("in this company");
  const user = await db.one<{ erased_at: string | null }>("users", { id: link.user_id });
  if (!user || user.erased_at) throw new OidcRefused(401, "this person has no access", "no_access");
  return { tenantId: r.tenantId, userId: link.user_id };
}

/** The passkey the invited person makes next: a one-time secret for the page that finished, no later than the invite's own end. */
interface PasskeyNext { enrolment_id: string; token: string; expires_at: string }

const INVITE_SPENT = "this invite was used, replaced or expired meanwhile; ask an owner for a new one";

/**
 * Finishes an invite accepted with a provider's account: the invite's secret proved the membership when it started (the
 * route checked it), so the identity is linked to the person it is for. In one transaction, checked at commit: the
 * invite is still unused and whoever made it still has access; it is spent, the account is linked, and a new one-time
 * enrolment takes its place for the person's passkey, held only by the page that finished. An owner's invite made by
 * anyone but a signed-in owner still needs a company with no owner's passkey, as enrolling one does. An owner's recovery
 * is never finished this way: it takes a passkey.
 */
async function finishInvite(sql: Sql, provider: IdpName, r: Finished, privacyVersion: string, now: Date): Promise<{ tenantId: string; userId: string; passkey: PasskeyNext }> {
  const db = new TenantDb(sql, r.tenantId);
  const iso = now.toISOString();
  const spent = () => new OidcRefused(401, INVITE_SPENT, "invite_spent");
  const inviteId = r.enrolmentId ?? "";
  const e = await db.one<{ user_id: string; created_by: string; created_by_kind: "key" | "session"; created_by_user: string | null; by_owner: number; recovery: number; expires_at: string; used_at: string | null; cancelled_at: string | null }>("enrolments", { id: inviteId });
  if (!e || e.user_id !== r.userId || e.recovery === 1 || e.used_at || e.cancelled_at || e.expires_at <= iso) throw spent();
  const person = await db.one<{ erased_at: string | null; role: string }>("users", { id: e.user_id });
  if (!person || person.erased_at || (await isDeactivated(sql, r.tenantId, e.user_id))) throw new OidcRefused(401, "this person has no access", "no_access");
  // Another account of this provider is linked already, and the person did not say this one takes its place: nothing
  // changes and the invite stays good.
  const had = await db.one<{ issuer: string; subject: string }>("identity_links", { user_id: e.user_id, provider });
  if (had && !r.replaces && (had.issuer !== r.issuer || had.subject !== r.subject)) throw new OidcRefused(409, `you already linked another ${provider} account: confirm that this one replaces it, then open your invite again`, "replaces_link");
  await ensureSessionsTable(sql);
  const links = await linkStatements(db, provider, r, e.user_id, iso, "invite", null);
  const id = `n${randomToken(9)}`.replace(/[^A-Za-z0-9]/g, "x"), token = randomToken(32);
  try {
    await db.apply([db.callerGuard({ kind: e.created_by_kind, principal: e.created_by }, iso),
      ...(person.role === "owner" && !e.by_owner ? [db.noOwnerPasskeyGuard(iso)] : []),
      // Still unused at commit: of two pages finishing the same invite at once, one gets it.
      { sql: `INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, ?, (SELECT 'invite' WHERE EXISTS (SELECT 1 FROM enrolments WHERE tenant_id = ? AND id = ? AND used_at IS NULL AND cancelled_at IS NULL AND expires_at > ?)), ?)`,
        params: [r.tenantId, `iv_${iso}_${crypto.randomUUID()}`, r.tenantId, inviteId, iso, iso] },
      db.update("enrolments", { id: inviteId, used_at: null }, { used_at: iso }),
      ...links,
      db.insert("enrolments", { id, user_id: e.user_id, token_sha256: await sha256Hex(token), created_by: e.created_by, created_by_kind: e.created_by_kind, created_by_user: e.created_by_user, by_owner: e.by_owner, recovery: 0, created_at: iso, expires_at: e.expires_at }),
      // The person's opt-in to the privacy notice, ticked before the invite could start (ASVS V8.3.3).
      db.insert("security_events", { id: eventId(), at: iso, kind: "privacy.accepted", actor: e.user_id, detail_json: JSON.stringify({ version: privacyVersion, via: provider }) })]);
  } catch (x) {
    if (x instanceof WriteConflict) throw spent();
    throw x;
  }
  logEvent("info", "identity.linked", { tenant: r.tenantId, provider, via: "invite" }, now);
  return { tenantId: r.tenantId, userId: e.user_id, passkey: { enrolment_id: id, token, expires_at: e.expires_at } };
}

/** Finishes what a visitor without a session started: a sign-in with a linked account, or an invite accepted with one. */
export async function finishVisitor(sql: Sql, env: OidcEnv | undefined, a: { provider: IdpName; code: string; state: string; browserSecret: string; secret: string; origin: string; privacyVersion: string; now: Date }): Promise<{ tenantId: string; userId: string; passkey?: PasskeyNext }> {
  const r = await finish(sql, env, a);
  if (r.purpose === "link") throw new OidcRefused(400, "this was a link, not a sign-in; start again", "wrong_person");
  return r.purpose === "invite" ? finishInvite(sql, a.provider, r, a.privacyVersion, a.now) : finishSignIn(sql, a.provider, r);
}

export async function identitiesOf(sql: Sql, env: OidcEnv | undefined, tenantId: string, userId: string): Promise<{ offered: IdpName[]; linked: { provider: string; email: string | null; account: string | null; linked_at: string }[] }> {
  const rows = await new TenantDb(sql, tenantId).select<{ provider: string; email: string | null; account: string | null; linked_at: string }>("identity_links", { user_id: userId }, { order: ["provider"] });
  return { offered: offered(env), linked: rows.map((r) => ({ provider: r.provider, email: r.email, account: r.account, linked_at: r.linked_at })) };
}

/** Takes one's own linked account away: it signs in no more, one's open invites stop, and one's other sessions end (`session`, the one asking, goes on). */
export async function unlink(sql: Sql, a: Unlink & { session: string | null }): Promise<{ unlinked: boolean }> {
  return takeAway(sql, a, a.session, {});
}
/** An owner takes another person's linked account away: that person's open invites stop and all of their sessions end, whoever holds them. */
export async function removeIdentity(sql: Sql, a: Unlink): Promise<{ unlinked: boolean }> {
  return takeAway(sql, a, null, { person: a.userId });
}
interface Unlink { tenantId: string; userId: string; provider: IdpName; by: { kind: "key" | "session"; principal: string }; now: Date }

async function takeAway(sql: Sql, a: Unlink, keep: string | null, detail: Record<string, string>): Promise<{ unlinked: boolean }> {
  const db = new TenantDb(sql, a.tenantId);
  if (!(await db.one("identity_links", { user_id: a.userId, provider: a.provider }))) return { unlinked: false };
  const iso = a.now.toISOString();
  await ensureSessionsTable(sql);
  await db.apply([db.callerGuard(a.by, iso), db.delete("identity_links", { user_id: a.userId, provider: a.provider }),
    // A link of theirs that is open at the provider cannot finish afterwards.
    { sql: "DELETE FROM oidc_states WHERE tenant_id = ? AND user_id = ?", params: [a.tenantId, a.userId] },
    // Nor can the passkey still be made that an invite accepted with that account goes on to (finishInvite), or any open
    // invite of theirs: whoever used it first may be the stranger this is about (review of 22 Dec 2026).
    db.update("enrolments", { user_id: a.userId, used_at: null, cancelled_at: null }, { cancelled_at: iso }),
    endOtherSessions(db, a.userId, keep, iso),
    db.insert("security_events", { id: eventId(), at: iso, kind: "identity.unlinked", actor: a.by.principal, detail_json: JSON.stringify({ provider: a.provider, ...detail }) })]);
  return { unlinked: true };
}
