// Sign in to fill in the pilot form (20 Dec 2026, the owner: "let people sign in with GitHub, Google and Microsoft so we
// have their details right away"). Only to PREFILL the form's name and work e-mail: nothing else of the account is read,
// and no token of the provider is stored, logged or sent to the page.
//
//   GET /api/pilot-signin                  which providers are set (the page shows only those buttons) and, once, the
//                                          name and e-mail of the person who just signed in, with a ticket for the form.
//   GET /auth/pilot/<provider>/start       a new sign-in: state, PKCE verifier (S256) and nonce in a signed, short-lived
//                                          cookie (__Host-, HttpOnly, Secure, SameSite=Lax, FLOW_TTL_MS), then 302 to
//                                          the provider's authorization endpoint (authorization code flow).
//   GET /auth/pilot/<provider>/callback    the code exchanged here, server side, with the client secret and the PKCE
//                                          verifier; the state checked against the cookie's. Google and Microsoft: the
//                                          id_token's issuer, audience, expiry, issue time and nonce checked (it comes
//                                          straight from the provider's token endpoint over TLS, OIDC Core 3.1.3.7 (6)).
//                                          GitHub: the primary e-mail, and only a verified one (GET /user/emails).
//                                          Then the access token is dropped; the name and e-mail go to the page in a
//                                          second signed cookie for IDENTITY_TTL_MS, read once by /api/pilot-signin.
//
// What the desk keeps (worker/src/pilotDesk.ts): the name and e-mail as the form sends them, and the provider's name
// when the e-mail sent is the one the provider gave (the ticket, signed here, says so). Data minimisation: nothing more.
// Client ids and secrets come only from the Worker's environment (OAUTH_<PROVIDER>_CLIENT_ID and _CLIENT_SECRET, set
// with `npx wrangler secret put`); a provider without both is not offered and its paths answer 404. The cookies and
// the ticket are signed with an HMAC key derived from the relay's own secret (HMAC(RELAY_TOKEN, "purser/pilot-signin/v1")),
// so there is no extra secret to set. Every answer from a provider is parsed with zod before it is read.

import { z } from "zod";
import { EMAIL_SHAPE, PILOT_LIMITS, PILOT_SIGNIN_PATH, PORTAL_ORIGIN, SIGNIN_PROVIDERS, signinCallbackPath, type SigninProvider } from "../../src/business/pilotRequest.js";
import { COMMON_HEADERS, sameSecret } from "./core.js";
import { sealPilotTicket, usableTicketKey } from "../../src/business/pilotTicket.js";

/** How long a started sign-in may take, and how long its result waits for the page. */
export const FLOW_TTL_MS = 10 * 60_000;
export const IDENTITY_TTL_MS = 10 * 60_000;
/** How long the form's ticket holds: long enough to fill in the rest. */
export const TICKET_TTL_MS = 60 * 60_000;
/** Clock skew allowed on an id_token's times. */
export const SKEW_MS = 2 * 60_000;
export const FETCH_TIMEOUT_MS = 8_000;
export const FLOW_COOKIE = "__Host-pilot_oauth";
export const IDENTITY_COOKIE = "__Host-pilot_id";
/** Where the person lands after a sign-in, and after one that did not finish. */
export const SIGNIN_DONE = "/business#pilot";
export const SIGNIN_FAILED = "/business?signin=failed#pilot";
/**
 * The pilot in 5 minutes (21 Dec 2026, cloud/src/try/pilotFive.ts): a sign-in started from /pilot
 * (/auth/pilot/<provider>/start?to=pilot) comes back to /pilot, and /api/pilot-signin then also hands the page a ticket
 * for its sandbox company (src/business/pilotTicket.ts): the provider and a keyed hash of the e-mail, never the e-mail.
 */
export const PILOT_FIVE_DONE = "/pilot#signed-in";
export const PILOT_FIVE_FAILED = "/pilot?signin=failed";
/** The same way back for someone reading the trial in Dutch (?to=pilot&lang=nl): never any other address. */
const PILOT_FIVE_NL: Readonly<Record<string, string>> = { [PILOT_FIVE_DONE]: "/pilot?lang=nl#signed-in", [PILOT_FIVE_FAILED]: "/pilot?signin=failed&lang=nl", "/pilot": "/pilot?lang=nl" };
const inTheirLanguage = (path: string, nl: boolean): string => (nl ? PILOT_FIVE_NL[path] ?? path : path);

export interface ProviderSpec {
  authorize: string;
  token: string;
  scope: string;
  /** OpenID Connect (an id_token) or GitHub's OAuth app (its REST API). */
  oidc: boolean;
  /** The id_token's issuer is this provider's (Microsoft's names the tenant, `tid`). */
  issuer?: (iss: string, tid: string | undefined) => boolean;
  env: { id: string; key: string };
}

/** Each provider's endpoints and scopes; the Worker's environment names of its client id and secret (never a value). */
export const PROVIDERS: Record<SigninProvider, ProviderSpec> = {
  github: {
    authorize: "https://github.com/login/oauth/authorize", token: "https://github.com/login/oauth/access_token", scope: "read:user user:email", oidc: false,
    env: { id: "OAUTH_GITHUB_CLIENT_ID", key: "OAUTH_GITHUB_CLIENT_SECRET" },
  },
  google: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", scope: "openid email profile", oidc: true,
    issuer: (iss) => iss === "https://accounts.google.com" || iss === "accounts.google.com",
    env: { id: "OAUTH_GOOGLE_CLIENT_ID", key: "OAUTH_GOOGLE_CLIENT_SECRET" },
  },
  microsoft: {
    // The common tenant: work, school and personal Microsoft accounts. The issuer names the account's own tenant.
    authorize: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize", token: "https://login.microsoftonline.com/common/oauth2/v2.0/token", scope: "openid email profile", oidc: true,
    issuer: (iss, tid) => typeof tid === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(tid) && iss === `https://login.microsoftonline.com/${tid}/v2.0`,
    env: { id: "OAUTH_MICROSOFT_CLIENT_ID", key: "OAUTH_MICROSOFT_CLIENT_SECRET" },
  },
};
export const GITHUB_API = "https://api.github.com";

const CLIENT_ID = /^[A-Za-z0-9._-]{8,200}$/;
/** A provider's client id and secret, when both are set (trimmed); null otherwise. */
export function clientOf(env: Record<string, unknown>, p: SigninProvider): { id: string; secret: string } | null {
  const v = (k: string) => (typeof env[k] === "string" ? (env[k] as string).trim() : "");
  const id = v(PROVIDERS[p].env.id), secret = v(PROVIDERS[p].env.key);
  return CLIENT_ID.test(id) && secret.length >= 8 ? { id, secret } : null;
}
/** The providers whose client id and secret are both set: the only buttons the page shows. */
export const configuredProviders = (env: Record<string, unknown>): SigninProvider[] => SIGNIN_PROVIDERS.filter((p) => clientOf(env, p) !== null);

// --- Signed values: base64url(JSON) "." base64url(HMAC-SHA256), under a key of their own. ---
const enc = new TextEncoder();
const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64u = (s: string): Uint8Array<ArrayBuffer> | null => {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try { return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0)); } catch { return null; }
};
const randomB64u = (n: number) => b64u(crypto.getRandomValues(new Uint8Array(n)));

/** The sign-in's own HMAC key, derived from the relay's secret with a label of its own (never the secret itself). */
export async function signinKey(secret: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const derived = await crypto.subtle.sign("HMAC", base, enc.encode("purser/pilot-signin/v1"));
  return crypto.subtle.importKey("raw", derived, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

const Provider = z.enum(SIGNIN_PROVIDERS);
const Flow = z.strictObject({ k: z.literal("flow"), p: Provider, s: z.string().regex(/^[A-Za-z0-9_-]{43}$/), v: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/), n: z.string().regex(/^[A-Za-z0-9_-]{22,64}$/), exp: z.number().int(), r: z.literal("pilot").optional(), l: z.literal("nl").optional() });
// sid: the account's fixed id at its provider (Google's sub, Microsoft's tid:oid, GitHub's numeric id), the trial's only
// notion of who someone is (a provider may name any e-mail address; the account's id it issues itself).
const Identity = z.strictObject({ k: z.literal("id"), p: Provider, name: z.string().max(PILOT_LIMITS.name), email: z.string().max(PILOT_LIMITS.email).regex(EMAIL_SHAPE), sid: z.string().regex(/^[A-Za-z0-9:_.-]{1,200}$/).optional(), exp: z.number().int() });
const Ticket = z.strictObject({ k: z.literal("ticket"), p: Provider, email: z.string().max(PILOT_LIMITS.email).regex(EMAIL_SHAPE), exp: z.number().int() });
type Sealable = z.infer<typeof Flow> | z.infer<typeof Identity> | z.infer<typeof Ticket>;

export async function seal(key: CryptoKey, v: Sealable): Promise<string> {
  const body = b64u(enc.encode(JSON.stringify(v)));
  return `${body}.${b64u(await crypto.subtle.sign("HMAC", key, enc.encode(body)))}`;
}
/** A signed value of this kind, its HMAC good and its time not up; null for anything else. */
async function unseal<T extends z.ZodType<Sealable>>(key: CryptoKey, schema: T, token: string | null | undefined, now: number): Promise<z.infer<T> | null> {
  if (typeof token !== "string" || token.length > 3000) return null;
  const [body, mac, more] = token.split(".");
  if (!body || !mac || more !== undefined) return null;
  const sig = fromB64u(mac), raw = fromB64u(body);
  if (!sig || !raw || !(await crypto.subtle.verify("HMAC", key, sig, enc.encode(body)))) return null;
  let v: unknown;
  try { v = JSON.parse(new TextDecoder().decode(raw)); } catch { return null; }
  const parsed = schema.safeParse(v);
  return parsed.success && parsed.data.exp > now ? parsed.data : null;
}

/** The provider named by the form's ticket, when the ticket is good and the e-mail sent is the one the provider gave. */
export async function checkTicket(key: CryptoKey, ticket: unknown, email: string, now: number): Promise<SigninProvider | null> {
  const t = await unseal(key, Ticket, typeof ticket === "string" ? ticket : null, now);
  return t && t.email === email.trim().toLowerCase() ? t.p : null;
}

// --- Cookies. ---
function cookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
const setCookie = (name: string, value: string, maxAgeS: number) => `${name}=${value}; Path=/; Max-Age=${maxAgeS}; HttpOnly; Secure; SameSite=Lax`;
const clearCookie = (name: string) => setCookie(name, "", 0);

const json = (status: number, body: unknown, extra: [string, string][] = []) => {
  const h = new Headers({ ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8" });
  for (const [k, v] of extra) h.append(k, v);
  return new Response(JSON.stringify(body), { status, headers: h });
};
const redirect = (to: string, extra: [string, string][] = []) => {
  const h = new Headers({ ...COMMON_HEADERS, location: to, "referrer-policy": "no-referrer" });
  for (const [k, v] of extra) h.append(k, v);
  return new Response(null, { status: 302, headers: h });
};

// --- What the providers answer, parsed before it is read. ---
const TokenAnswer = z.object({ access_token: z.string().min(1).max(4096).optional(), id_token: z.string().min(1).max(16384).optional(), error: z.string().max(200).optional() });
const IdClaims = z.object({
  iss: z.string().max(300), aud: z.union([z.string().max(300), z.array(z.string().max(300)).min(1).max(10)]), azp: z.string().max(300).optional(),
  exp: z.number(), iat: z.number(), nonce: z.string().max(200).optional(), tid: z.string().max(64).optional(),
  email: z.string().max(400).optional(), email_verified: z.union([z.boolean(), z.enum(["true", "false"])]).optional(),
  sub: z.string().max(200).optional(), oid: z.string().max(64).optional(),
  name: z.string().max(400).optional(), given_name: z.string().max(200).optional(), family_name: z.string().max(200).optional(),
});
const GitHubUser = z.object({ login: z.string().max(100), name: z.string().max(400).nullable().optional(), id: z.number().int().positive().optional() });
const GitHubEmails = z.array(z.object({ email: z.string().max(400), primary: z.boolean(), verified: z.boolean() })).max(100);

/** One line of a name: control characters as spaces, runs of spaces as one, trimmed, capped. */
const cleanName = (s: string) => [...[...s].map((c) => { const n = c.charCodeAt(0); return n < 32 || n === 127 ? " " : c; }).join("").replace(/\s+/g, " ").trim()].slice(0, PILOT_LIMITS.name).join("");
const cleanEmail = (s: string): string | null => { const e = s.trim().toLowerCase(); return e.length <= PILOT_LIMITS.email && EMAIL_SHAPE.test(e) ? e : null; };

/** Why a sign-in did not finish (in the log, never more than this word). */
export type SigninFault = "cross-site" | "state" | "denied" | "code" | "exchange" | "issuer" | "audience" | "expired" | "nonce" | "email" | "unverified" | "network";
type Who = { ok: true; name: string; email: string; sid?: string } | { ok: false; fault: SigninFault };
const SID = /^[A-Za-z0-9:_.-]{1,200}$/;
/** The account's fixed id, as the provider issues it: Google's sub, Microsoft's tenant and object id, GitHub's numeric id. */
const sidOf = (p: SigninProvider, t: { sub?: string | undefined; oid?: string | undefined; tid?: string | undefined }): string | undefined => {
  const v = p === "microsoft" ? (t.tid && t.oid ? `${t.tid}:${t.oid}` : undefined) : t.sub;
  return v && SID.test(v) ? v : undefined;
};

/** The id_token's claims, checked: issuer, audience (and azp), expiry, issue time, nonce, and a verified e-mail. */
export function checkIdToken(p: SigninProvider, idToken: string, clientId: string, nonce: string, now: number): Who {
  const parts = idToken.split(".");
  const raw = parts.length === 3 ? fromB64u(parts[1]!) : null;
  let v: unknown;
  try { v = raw ? JSON.parse(new TextDecoder().decode(raw)) : null; } catch { v = null; }
  const c = IdClaims.safeParse(v);
  if (!c.success) return { ok: false, fault: "exchange" };
  const t = c.data;
  if (!PROVIDERS[p].issuer!(t.iss, t.tid)) return { ok: false, fault: "issuer" };
  const aud = Array.isArray(t.aud) ? t.aud : [t.aud];
  if (!aud.includes(clientId) || (aud.length > 1 && t.azp !== clientId) || (t.azp !== undefined && t.azp !== clientId)) return { ok: false, fault: "audience" };
  if (t.exp * 1000 <= now - SKEW_MS || t.iat * 1000 > now + SKEW_MS) return { ok: false, fault: "expired" };
  if (typeof t.nonce !== "string" || t.nonce !== nonce) return { ok: false, fault: "nonce" };
  const email = t.email ? cleanEmail(t.email) : null;
  if (!email) return { ok: false, fault: "email" };
  // Google says whether the address is verified, and it must be. Microsoft says so only in some tenants: a "false" is refused.
  const verified = t.email_verified === true || t.email_verified === "true";
  if ((p === "google" && !verified) || t.email_verified === false || t.email_verified === "false") return { ok: false, fault: "unverified" };
  const sid = sidOf(p, t);
  return { ok: true, name: cleanName(t.name ?? [t.given_name, t.family_name].filter(Boolean).join(" ")), email, ...(sid ? { sid } : {}) };
}

type FetchFn = (url: string, init: RequestInit) => Promise<Response>;
export interface SigninDeps {
  /** The secret the signing key is derived from (the relay token). */
  secret: string;
  fetch: FetchFn;
  now?: () => number;
  /** The site's terms while live (the pilot form's clickwrap), carried in the trial's ticket (src/business/pilotTicket.ts). */
  terms?: { version: string; sha256: string } | null;
  /** One line per finished or failed sign-in: the provider, ok, and the fault's word; never a token, name or address. */
  log?: (line: Record<string, unknown>) => void;
}

// The derived key itself is kept, never a promise of it: nothing pending is shared between requests in a Worker.
const keys = new Map<string, CryptoKey>();
const keyFor = async (secret: string): Promise<CryptoKey> => { const had = keys.get(secret); if (had) return had; const k = await signinKey(secret); keys.set(secret, k); return k; };

async function exchange(p: SigninProvider, client: { id: string; secret: string }, code: string, redirectUri: string, flow: z.infer<typeof Flow>, deps: SigninDeps, now: number): Promise<Who> {
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const body = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: client.id, client_secret: client.secret, code_verifier: flow.v });
  const res = await deps.fetch(PROVIDERS[p].token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: body.toString(), signal });
  let raw: unknown;
  try { raw = await res.json(); } catch { raw = null; }
  const tok = TokenAnswer.safeParse(raw);
  if (!res.ok || !tok.success || tok.data.error) return { ok: false, fault: "exchange" };
  if (PROVIDERS[p].oidc) return tok.data.id_token ? checkIdToken(p, tok.data.id_token, client.id, flow.n, now) : { ok: false, fault: "exchange" };
  // GitHub: the profile's name, and the primary e-mail only when GitHub has verified it. The token is used for these two
  // reads and then dropped with this function's scope.
  const at = tok.data.access_token;
  if (!at) return { ok: false, fault: "exchange" };
  const h = { authorization: `Bearer ${at}`, accept: "application/vnd.github+json", "user-agent": "purser-pilot-signin", "x-github-api-version": "2022-11-28" };
  const [u, e] = await Promise.all([deps.fetch(`${GITHUB_API}/user`, { headers: h, signal }), deps.fetch(`${GITHUB_API}/user/emails`, { headers: h, signal })]);
  const user = GitHubUser.safeParse(u.ok ? await u.json().catch(() => null) : null), emails = GitHubEmails.safeParse(e.ok ? await e.json().catch(() => null) : null);
  if (!user.success || !emails.success) return { ok: false, fault: "exchange" };
  const primary = emails.data.find((x) => x.primary);
  if (!primary) return { ok: false, fault: "email" };
  if (!primary.verified) return { ok: false, fault: "unverified" };
  const email = cleanEmail(primary.email);
  if (!email) return { ok: false, fault: "email" };
  return { ok: true, name: cleanName(user.data.name || user.data.login), email, ...(user.data.id ? { sid: String(user.data.id) } : {}) };
}

/**
 * Whether a request was made by this site's own page or by the person (typed, bookmarked), not by another site: the
 * browser's Sec-Fetch-Site (Fetch Metadata) is "same-origin" or "none". Another site's link, form or script gives
 * "cross-site" (or "same-site" from a sibling host) and is refused. A browser too old to send the header (none current
 * is) is let through: the flow's other locks (state, PKCE, the page's own one-tab marker before it sends) still hold.
 * Surface review, 21 Dec 2026: without this, a page elsewhere could open /auth/pilot/github/start for a visitor who had
 * authorised the GitHub app before (GitHub then asks nothing), and the pilot form would send a request in their name.
 */
export function startedHere(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  return site === null || site === "same-origin" || site === "none";
}

/**
 * 23 Dec 2026: Purser Cloud's Sign up (cloud/src/consoleSignIn.ts signUpView) starts the same sign-in from its own host. The
 * browser then says "same-site", and that alone is not enough: the Referer must be exactly the portal's origin, which a
 * page cannot set for another one. Any other sibling host, and any other site, stays refused. Only a start: the name and
 * e-mail still go to this site's own page alone, and the form still waits for the person's own press on Send, as this tab
 * did not start the sign-in on it.
 */
export function startedInPortal(req: Request): boolean {
  if (req.headers.get("sec-fetch-site") !== "same-site") return false;
  try { return new URL(req.headers.get("referer") ?? "").origin === PORTAL_ORIGIN; } catch { return false; }
}

const PATH = /^\/auth\/pilot\/([a-z]+)\/(start|callback)$/;
/** True for this module's paths. */
export const isSigninPath = (path: string): boolean => path === PILOT_SIGNIN_PATH || PATH.test(path);

/** The sign-in's answer for one of its paths, or null for any other path. */
export async function pilotSigninResponse(req: Request, env: Record<string, unknown>, deps: SigninDeps): Promise<Response | null> {
  const url = new URL(req.url);
  if (!isSigninPath(url.pathname)) return null;
  if (req.method !== "GET" && req.method !== "HEAD") return json(405, { error: "method not allowed: GET" });
  const now = (deps.now ?? Date.now)();
  const log = deps.log ?? ((l: Record<string, unknown>) => console.log(JSON.stringify(l)));
  const key = await keyFor(deps.secret);

  if (url.pathname === PILOT_SIGNIN_PATH) {
    const providers = configuredProviders(env);
    // The name, e-mail and ticket go only to this site's own page (its fetch is same-origin): another site's request,
    // even a top-level one that carries the Lax cookie, gets the providers and leaves the cookie where it is.
    if (!startedHere(req) || req.headers.get("sec-fetch-site") === "none") return json(200, { providers, profile: null });
    const id = await unseal(key, Identity, cookies(req)[IDENTITY_COOKIE], now);
    if (!id) return json(200, { providers, profile: null });
    const ticket = await seal(key, { k: "ticket", p: id.p, email: id.email, exp: now + TICKET_TTL_MS });
    // The pilot in 5 minutes: its own ticket, only while the shared secret is set (src/business/pilotTicket.ts).
    const pilotKey = env.PILOT_TICKET_KEY;
    // The trial's ticket names the account by its fixed id at the provider (never the e-mail, which a provider may let
    // anyone name): without that id there is no ticket, and no trial.
    const pilot = usableTicketKey(pilotKey) && id.sid ? { pilot_ticket: await sealPilotTicket(pilotKey, { provider: id.p, subject: id.sid, now, terms: deps.terms ?? null }), ...(deps.terms ? { terms: { version: deps.terms.version, sha256: deps.terms.sha256 } } : {}) } : {};
    // Read once: the cookie goes with this answer.
    return json(200, { providers, profile: { provider: id.p, name: id.name, email: id.email, ticket, ...pilot } }, [["set-cookie", clearCookie(IDENTITY_COOKIE)]]);
  }

  const [, name, step] = PATH.exec(url.pathname)!;
  const p = Provider.safeParse(name);
  const client = p.success ? clientOf(env, p.data) : null;
  // From the portal, a provider that is not set up here still brings the person to the form.
  if (p.success && !client && step === "start" && startedInPortal(req)) return redirect(SIGNIN_DONE);
  if (!p.success || !client) return json(404, { error: "not found" });
  const provider = p.data, spec = PROVIDERS[provider];
  const redirectUri = `${url.origin}${signinCallbackPath(provider)}`;

  if (step === "start") {
    // Only from this site's own page (or typed by the person): another site may not start a sign-in, which would send
    // the pilot request in the visitor's name. Back to the form, nothing set, one word in the log.
    const back: { r?: "pilot"; l?: "nl" } = url.searchParams.get("to") === "pilot" ? { r: "pilot" as const, ...(url.searchParams.get("lang") === "nl" ? { l: "nl" as const } : {}) } : {};
    if (!startedHere(req) && !startedInPortal(req)) {
      log({ level: "warn", event: "pilot_signin", provider, ok: false, fault: "cross-site" });
      return redirect(inTheirLanguage(back.r ? PILOT_FIVE_FAILED : SIGNIN_FAILED, back.l === "nl"));
    }
    const verifier = randomB64u(48), state = randomB64u(32), nonce = randomB64u(24);
    const challenge = b64u(await crypto.subtle.digest("SHA-256", enc.encode(verifier)));
    const flow = await seal(key, { k: "flow", p: provider, s: state, v: verifier, n: nonce, exp: now + FLOW_TTL_MS, ...back });
    const to = new URL(spec.authorize);
    const q: Record<string, string> = { client_id: client.id, redirect_uri: redirectUri, response_type: "code", scope: spec.scope, state, code_challenge: challenge, code_challenge_method: "S256" };
    if (spec.oidc) q.nonce = nonce;
    if (provider === "google" || provider === "microsoft") q.prompt = "select_account";
    if (provider === "github") q.allow_signup = "false";
    for (const [k, v] of Object.entries(q)) to.searchParams.set(k, v);
    return redirect(to.toString(), [["set-cookie", setCookie(FLOW_COOKIE, flow, Math.floor(FLOW_TTL_MS / 1000))]]);
  }

  // The callback: whatever happens, the flow's cookie goes. A sign-in started from /pilot goes back there.
  const flow = await unseal(key, Flow, cookies(req)[FLOW_COOKIE], now);
  const toPilot = flow?.r === "pilot";
  const fail = (fault: SigninFault) => {
    log({ level: "warn", event: "pilot_signin", provider, ok: false, fault });
    return redirect(inTheirLanguage(fault === "denied" ? (toPilot ? "/pilot" : SIGNIN_DONE) : toPilot ? PILOT_FIVE_FAILED : SIGNIN_FAILED, flow?.l === "nl"), [["set-cookie", clearCookie(FLOW_COOKIE)]]);
  };
  const state = url.searchParams.get("state") ?? "";
  if (!flow || flow.p !== provider || !(await sameSecret(state, flow.s))) return fail("state");
  if (url.searchParams.get("error")) return fail("denied");
  const code = url.searchParams.get("code") ?? "";
  if (!/^[\x21-\x7e]{1,4096}$/.test(code)) return fail("code");
  let who: Who;
  try { who = await exchange(provider, client, code, redirectUri, flow, deps, now); } catch { who = { ok: false, fault: "network" }; }
  if (!who.ok) return fail(who.fault);
  const id = await seal(key, { k: "id", p: provider, name: who.name, email: who.email, ...(who.sid ? { sid: who.sid } : {}), exp: now + IDENTITY_TTL_MS });
  log({ level: "info", event: "pilot_signin", provider, ok: true });
  const out = redirect(inTheirLanguage(toPilot ? PILOT_FIVE_DONE : SIGNIN_DONE, flow.l === "nl"), [["set-cookie", clearCookie(FLOW_COOKIE)], ["set-cookie", setCookie(IDENTITY_COOKIE, id, Math.floor(IDENTITY_TTL_MS / 1000))]]);
  return out;
}

/** The form's ticket check for the desk (./pilotDesk.ts), under the same derived key. */
export const signinTicketCheck = (secret: string) => async (ticket: unknown, email: string, now: number): Promise<SigninProvider | null> => checkTicket(await keyFor(secret), ticket, email, now);
