// Connect Claude, the sign-in part: OAuth 2.1 as the MCP authorization spec asks, so claude.ai can add Purser as a custom
// connector by its address alone. Claude Code and Claude Desktop can also send a connector token as a bearer header and
// skip this.
//
//   GET  /.well-known/oauth-protected-resource      (RFC 9728) /mcp is protected by this cloud's own authorization server
//   GET  /.well-known/oauth-authorization-server    (RFC 8414) where to register, authorize and get a token
//   POST /oauth/register                            (RFC 7591) a public client: its redirect addresses, signed into its id
//   (or no registration at all: a client whose id is the https address of its own metadata document, as MCP's Client ID
//   Metadata Documents ask; Purser fetches that document, checks it names itself, and takes its redirect addresses)
//   GET  /oauth/authorize                           the consent page: paste a connector token, or open the demo company
//   POST /oauth/authorize                           checks the token, then sends the browser back with a one-time code
//   POST /oauth/token                               the code and its PKCE verifier (S256) for an access token
//
// No new secret is kept anywhere: the client's id is signed, not stored; a code is stored as its hash, one minute,
// good once; the access token is signed and names the connector key it is for (never its secret), so revoking that key
// in Purser Cloud ends the connection at once. The consent page asks for a connector token made in Purser Cloud
// (Settings, Connect your AI), so whoever connects Claude already holds the company's own consent for it.

import { checkProof, takeProof } from "../dpop.js";
import { egressAllowed } from "../egress.js";
import { accessToken, ACCESS_TOKEN_TTL_MS, AuthError, callerOf, DEMO_CONNECTOR_TOKEN, isConnector } from "../auth.js";
import { hmacB64u, randomToken, sha256Hex, signedPayload, toB64u } from "../crypto.js";
import type { Sql } from "../store.js";
import { ICON_LINKS } from "../brand.js";
import { ICON_VERSION } from "../../../src/ui/brand/mark.js";
import { withoutUnseen } from "../../../src/lib/unseen.js";

/** The client exchanges the code at once: a minute is enough (ASVS 5.0 V10.4.3; five until 25 December 2026). */
export const CODE_TTL_MS = 60 * 1000;
/** How long the consent page's form is good for: one answer, within ten minutes. */
export const CONSENT_TTL_MS = 10 * 60 * 1000;
const enc = new TextEncoder();
const dec = new TextDecoder();

export function resourceOf(origin: string): string { return `${origin}/mcp`; }

const GUIDE = "https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/connect-claude.md";

export function protectedResource(origin: string): Record<string, unknown> {
  return { resource: resourceOf(origin), authorization_servers: [origin], bearer_methods_supported: ["header"], scopes_supported: ["purser"], resource_name: "Purser", resource_documentation: GUIDE };
}

export function authorizationServer(origin: string): Record<string, unknown> {
  return {
    issuer: origin, authorization_endpoint: `${origin}/oauth/authorize`, token_endpoint: `${origin}/oauth/token`, registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ["code"], grant_types_supported: ["authorization_code"], code_challenge_methods_supported: ["S256"], dpop_signing_alg_values_supported: ["ES256"],
    token_endpoint_auth_methods_supported: ["none"], scopes_supported: ["purser"], response_modes_supported: ["query"],
    // RFC 9207: the authorization response carries iss (backTo below), so a client can tell this server's answer apart.
    authorization_response_iss_parameter_supported: true,
    // MCP 2025-11-25 and later: a client may use the https address of its metadata document as its id, unregistered.
    client_id_metadata_document_supported: true,
    // Not in RFC 8414's list; a client that shows the server's mark can read it here (the MCP server carries it as icons).
    logo_uri: `${origin}/icon.png?v=${ICON_VERSION}`, service_documentation: GUIDE,
  };
}

export class OAuthRefused extends Error {
  constructor(readonly status: 400 | 401, readonly code: string, message: string) { super(message); }
}

/** A redirect address a client may register: https anywhere, or http on this machine (a desktop client's loopback). */
function goodRedirect(u: string): boolean {
  if (u.length > 500) return false;
  let url: URL;
  try { url = new URL(u); } catch { return false; }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]");
}

/** An http address on this computer, taken apart as text: its host, and what follows the port. Null for any other address. */
function loopbackParts(u: string): { host: string; rest: string } | null {
  const m = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::([1-9]\d{0,4}))?((?:[/?][^#]*)?)$/.exec(u);
  return m && Number(m[2] ?? 80) <= 65_535 && goodRedirect(u) ? { host: m[1]!, rest: m[3]! } : null;
}
/**
 * Whether the address a sign-in names is one the client registered: the same text, or, for an address on this computer
 * only, the same but for its port (RFC 8252 section 7.3: a desktop client listens on whichever port is free). Compared as
 * text, never as a normalised URL. The code is bound to the address actually used (exchange), and PKCE stays required.
 */
function registeredRedirect(registered: readonly string[], asked: string): boolean {
  if (registered.includes(asked)) return true;
  const a = loopbackParts(asked);
  return a !== null && registered.some((r) => { const b = loopbackParts(r); return b !== null && b.host === a.host && b.rest === a.rest; });
}

/** n: the client's name; r: its redirect addresses; h: the host Purser fetched its metadata document from (CIMD only). */
interface Client { n: string; r: string[]; h?: string }

/** How Purser fetches a client's metadata document (the Worker's fetch; tests pass a fake). Absent: CIMD is refused. */
export type FetchDoc = (url: string, init: RequestInit) => Promise<Response>;
const CIMD_MAX_BYTES = 10_000;
const cimdCache = new Map<string, { client: Client; until: number }>();

/** A client id that is a metadata document's address: https, a host name (not an address), a path, nothing else. */
export function isCimdId(id: string): boolean {
  if (!id.startsWith("https://") || id.length > 500) return false;
  try {
    const u = new URL(id);
    return u.protocol === "https:" && u.pathname.length > 1 && !u.hash && !u.username && !u.password && !u.port && /[a-z]/i.test(u.hostname.split(".").at(-1) ?? "") && u.hostname.includes(".") && u.hostname !== "localhost" && egressAllowed(id);
  } catch { return false; }
}

const TOO_LARGE = "the client's metadata document is larger than 10 kB";
/**
 * The document's bytes, read piece by piece: the host is a stranger's, and a small compressed answer can unpack to more
 * than the Worker's memory, so what was unpacked is counted while it is read, and past the limit the rest is let go.
 */
async function documentBytes(res: Response): Promise<Uint8Array> {
  if (Number(res.headers.get("content-length") ?? 0) > CIMD_MAX_BYTES) {
    await res.body?.cancel().catch(() => undefined);
    throw new OAuthRefused(401, "invalid_client", TOO_LARGE);
  }
  const all = new Uint8Array(CIMD_MAX_BYTES);
  let n = 0;
  if (!res.body) return all.subarray(0, 0);
  const reader = res.body.getReader();
  for (;;) {
    let piece: Uint8Array | undefined;
    // A connection that breaks off, or the five seconds that run out while reading: the client's fault, not the server's.
    try { const r = await reader.read(); piece = r.done ? undefined : r.value; } catch { throw new OAuthRefused(401, "invalid_client", "the client's metadata document could not be read to its end"); }
    if (!piece) return all.subarray(0, n);
    if (n + piece.length > CIMD_MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new OAuthRefused(401, "invalid_client", TOO_LARGE);
    }
    all.set(piece, n);
    n += piece.length;
  }
}

/**
 * Client ID Metadata Documents (MCP authorization, client registration): fetch the document at the client's id, once per
 * five minutes, without following a redirect, at most 10 kB, and take it only when it names that exact address as its
 * client_id and lists redirect addresses Purser accepts. Only public clients (token_endpoint_auth_method none).
 */
async function cimdClient(id: string, fetchDoc: FetchDoc | undefined, now: Date): Promise<Client> {
  const hit = cimdCache.get(id);
  if (hit && hit.until > now.getTime()) return hit.client;
  if (!fetchDoc) throw new OAuthRefused(401, "invalid_client", "this server cannot fetch a client's metadata document; register at /oauth/register");
  let res: Response;
  try {
    const signal = typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(5000) : undefined;
    res = await fetchDoc(id, { method: "GET", headers: { accept: "application/json" }, redirect: "manual", ...(signal ? { signal } : {}) });
  } catch {
    throw new OAuthRefused(401, "invalid_client", "the client's metadata document could not be fetched");
  }
  if (res.status !== 200) {
    await res.body?.cancel().catch(() => undefined);
    throw new OAuthRefused(401, "invalid_client", `the client's metadata document answered ${res.status} (a redirect is not followed)`);
  }
  const raw = await documentBytes(res);
  let doc: { client_id?: unknown; client_name?: unknown; redirect_uris?: unknown; token_endpoint_auth_method?: unknown };
  try { doc = JSON.parse(dec.decode(raw)) as typeof doc; } catch { throw new OAuthRefused(401, "invalid_client", "the client's metadata document is not JSON"); }
  if (!doc || typeof doc !== "object" || doc.client_id !== id) throw new OAuthRefused(401, "invalid_client", "the client's metadata document does not name its own address as client_id");
  const uris = Array.isArray(doc.redirect_uris) ? doc.redirect_uris : [];
  if (!uris.length || uris.length > 10 || !uris.every((u) => typeof u === "string" && goodRedirect(u))) throw new OAuthRefused(401, "invalid_client", "the client's metadata document needs 1 to 10 redirect_uris (https, or http on localhost)");
  if (doc.token_endpoint_auth_method !== undefined && doc.token_endpoint_auth_method !== "none") throw new OAuthRefused(401, "invalid_client", "only public clients (token_endpoint_auth_method none) can sign in here");
  const name = typeof doc.client_name === "string" ? withoutUnseen(doc.client_name).trim().slice(0, 60) : "";
  const client: Client = { n: name || new URL(id).hostname, r: uris as string[], h: new URL(id).hostname };
  const age = /max-age=(\d{1,7})/.exec(res.headers.get("cache-control") ?? "")?.[1];
  cimdCache.set(id, { client, until: now.getTime() + Math.min(Number(age ?? 300), 3600) * 1000 });
  if (cimdCache.size > 500) cimdCache.delete(cimdCache.keys().next().value!);
  return client;
}

/** RFC 7591: the client's name and redirect addresses, signed into its id. Nothing is stored. */
export async function registerClient(secret: string, body: unknown): Promise<Record<string, unknown>> {
  const b = (body && typeof body === "object" ? body : {}) as { redirect_uris?: unknown; client_name?: unknown };
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris : [];
  if (!uris.length || uris.length > 5 || !uris.every((u) => typeof u === "string" && goodRedirect(u))) throw new OAuthRefused(400, "invalid_redirect_uri", "redirect_uris: 1 to 5 https addresses (or http on localhost)");
  const name = typeof b.client_name === "string" ? withoutUnseen(b.client_name).trim().slice(0, 60) : "";
  const client: Client = { n: name || "An MCP client", r: uris as string[] };
  const body64 = toB64u(enc.encode(JSON.stringify(client)));
  const client_id = `pcc.${body64}.${await hmacB64u(`client:${secret}`, body64)}`;
  return { client_id, client_name: client.n, redirect_uris: client.r, grant_types: ["authorization_code"], response_types: ["code"], token_endpoint_auth_method: "none" };
}

export async function clientOf(secret: string, clientId: string, fetchDoc?: FetchDoc, now: Date = new Date()): Promise<Client> {
  if (isCimdId(clientId)) return cimdClient(clientId, fetchDoc, now);
  const c = await signedPayload(`client:${secret}`, "pcc", clientId, 4000) as Client | null;
  if (!c || typeof c.n !== "string" || !Array.isArray(c.r)) throw new OAuthRefused(401, "invalid_client", "unknown client: register first");
  return c;
}

export interface AuthorizeAsk { client_id: string; redirect_uri: string; state: string; code_challenge: string; resource: string }

/** What an authorize request asks, checked: a registered client, one of its redirect addresses, PKCE S256, this resource. */
export async function authorizeAsk(secret: string, origin: string, q: URLSearchParams, fetchDoc?: FetchDoc, now?: Date): Promise<{ ask: AuthorizeAsk; client: Client }> {
  const client = await clientOf(secret, q.get("client_id") ?? "", fetchDoc, now);
  const redirect = q.get("redirect_uri") ?? (client.r.length === 1 ? client.r[0]! : "");
  if (!registeredRedirect(client.r, redirect)) throw new OAuthRefused(400, "invalid_request", "redirect_uri is not one this client registered");
  if (q.get("response_type") !== "code") throw new OAuthRefused(400, "unsupported_response_type", "response_type must be code");
  const challenge = q.get("code_challenge") ?? "";
  if (q.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(challenge)) throw new OAuthRefused(400, "invalid_request", "PKCE is required: code_challenge with code_challenge_method S256");
  const resource = q.get("resource") ?? resourceOf(origin);
  if (resource !== resourceOf(origin) && resource !== origin) throw new OAuthRefused(400, "invalid_target", `resource must be ${resourceOf(origin)}`);
  const state = (q.get("state") ?? "").slice(0, 500);
  return { ask: { client_id: q.get("client_id")!, redirect_uri: redirect, state, code_challenge: challenge, resource }, client };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

/** Where the browser goes back to: the client's own redirect address with the code (or the error) and the state. */
export function backTo(ask: AuthorizeAsk, origin: string, add: Record<string, string>): string {
  const u = new URL(ask.redirect_uri);
  for (const [k, v] of Object.entries(add)) u.searchParams.set(k, v);
  if (ask.state) u.searchParams.set("state", ask.state);
  u.searchParams.set("iss", origin);
  return u.toString();
}

/** What a consent form is bound to: this client, its redirect address, its PKCE challenge, its state and the resource. */
const bindingOf = (ask: AuthorizeAsk) => sha256Hex(JSON.stringify([ask.client_id, ask.redirect_uri, ask.code_challenge, ask.state, ask.resource]));

/**
 * The consent form's own token. The page is reached through a chain of redirects from the client (claude.ai, often in an
 * app's own browser), and its POST may carry Origin: null, so the Origin check cannot hold its forms; this does instead.
 * It is signed by Purser, bound to this authorization request, good for ten minutes and spent on its first use, so a page
 * elsewhere cannot answer the consent for a person, and an answer cannot be replayed.
 */
export async function consentToken(secret: string, ask: AuthorizeAsk, now: Date): Promise<string> {
  const body = toB64u(enc.encode(JSON.stringify({ b: await bindingOf(ask), n: randomToken(16), exp: now.getTime() + CONSENT_TTL_MS })));
  return `pcf.${body}.${await hmacB64u(`consent:${secret}`, body)}`;
}

/** Checks a consent form's token for this request and spends it; false when it is missing, forged, for another request, expired or used. */
async function spendConsentToken(sql: Sql, secret: string, ask: AuthorizeAsk, token: string, now: Date): Promise<boolean> {
  const p = await signedPayload(`consent:${secret}`, "pcf", token, 1000) as { b: string; n: string; exp: number } | null;
  if (!p) return false;
  if (typeof p.exp !== "number" || p.exp <= now.getTime() || p.b !== (await bindingOf(ask))) return false;
  await sql.run("DELETE FROM oauth_consents WHERE expires_at < ?", [now.getTime()]);
  const spent = await sql.run("INSERT OR IGNORE INTO oauth_consents (token_sha256, expires_at) VALUES (?, ?)", [await sha256Hex(token), p.exp]);
  return spent.changes === 1;
}

/**
 * Hosts whose sign-in callbacks Purser recognises: Claude's, ChatGPT's, VS Code's (vscode.dev/redirect), Microsoft Copilot
 * Studio's (global.consent.azure-apim.net, 18 Dec 2026), and this machine (a desktop or CLI client). Recognising a host
 * only changes the consent page's words; any https callback a client registered may be used, with the host shown.
 */
export const KNOWN_REDIRECT_HOSTS = ["claude.ai", "claude.com", "chatgpt.com", "vscode.dev", "consent.azure-apim.net"] as const;
/** Where the browser goes back to after consent, and whether Purser knows that host (code review, 13 Nov: a client names itself). */
export function redirectHost(redirectUri: string): { host: string; known: boolean; loopback: boolean } {
  const u = new URL(redirectUri);
  const loopback = u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  const known = loopback || (u.protocol === "https:" && (KNOWN_REDIRECT_HOSTS as readonly string[]).some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`)));
  return { host: u.host, known, loopback };
}

/** The consent page (no script; one form). Its CSP lets the form go to this page and, after it, to the client's address. */
export async function consentPage(secret: string, ask: AuthorizeAsk, client: Client, origin: string, now: Date, error = "", status = 401): Promise<Response> {
  const nonce = randomToken(12);
  const dest = redirectHost(ask.redirect_uri);
  const form = await consentToken(secret, ask, now);
  const hidden = [...(Object.entries(ask) as [string, string][]), ["consent", form] as [string, string]].map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join("");
  const check = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M20 6 9 17l-5-5" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Connect your AI to Purser</title><meta name="robots" content="noindex">${ICON_LINKS}
<style nonce="${nonce}">
:root{color-scheme:light;--ink:#0b1220;--muted:#586174;--line:#e3e6ec;--bg:#f7f8fa;--accent:#007f78;--accent-ink:#fff}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:460px;margin:0 auto;padding:max(28px,env(safe-area-inset-top)) 16px max(28px,env(safe-area-inset-bottom))}
.brand{display:flex;align-items:center;gap:10px;margin:0 0 18px;font-weight:750;font-size:18px;letter-spacing:-.01em}.brand img{width:32px;height:32px;border-radius:9px}
.card{background:#fff;border:1px solid var(--line);border-radius:16px;padding:24px;box-shadow:0 1px 2px rgba(11,18,32,.04),0 8px 24px rgba(11,18,32,.04)}
h1{font-size:22px;line-height:1.25;margin:0 0 8px;letter-spacing:-.01em}p{margin:0 0 14px;color:var(--muted)}.who{font-weight:650;color:var(--ink)}
ul.can{list-style:none;margin:0 0 20px;padding:0;display:grid;gap:8px}ul.can li{display:grid;grid-template-columns:20px 1fr;gap:8px;color:var(--ink);font-size:14.5px}ul.can svg{color:#16a34a;margin-top:3px}
label{display:block;font-weight:650;margin:0 0 6px;font-size:14px}
input[type=password]{width:100%;min-height:48px;padding:12px 14px;border:1px solid #cbd2dc;border-radius:12px;font:16px ui-monospace,SFMono-Regular,Menlo,monospace;background:#fff;color:var(--ink)}
input[type=password]:focus{outline:3px solid rgba(0, 127, 120,.25);border-color:var(--accent)}
button{display:block;width:100%;min-height:48px;margin-top:12px;border-radius:12px;padding:12px 16px;font:650 16px Inter,system-ui,-apple-system,sans-serif;cursor:pointer;border:1px solid var(--accent);background:var(--accent);color:var(--accent-ink);-webkit-appearance:none;appearance:none}
button.demo{background:#fff;color:var(--ink);border:1.5px solid var(--ink);text-align:left;display:grid;gap:2px;padding:12px 16px}button.demo small{font:500 13.5px Inter,system-ui,sans-serif;color:var(--muted)}
button.plain{background:none;border:0;color:var(--muted);font-weight:550;min-height:44px}
.or{display:flex;align-items:center;gap:10px;color:#8a93a3;margin:20px 0 4px;font-size:13px}.or:before,.or:after{content:"";flex:1;height:1px;background:var(--line)}
.dest{border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin:0 0 14px;color:var(--ink)}.dest b{font-weight:700;word-break:break-all}
.warn{background:#fffbeb;border:1px solid #f59e0b;color:#78350f;border-radius:12px;padding:10px 12px;margin:0 0 14px}
.err{background:#fef2f2;border:1px solid #fecaca;color:#991b1b;border-radius:12px;padding:10px 12px;margin:0 0 14px}
.small{font-size:13px;color:var(--muted);margin:16px 0 0;text-align:center}
</style></head><body><main><div class="brand"><img src="/favicon.svg?v=${ICON_VERSION}" alt="" width="32" height="32">Purser</div><div class="card">
<h1>Connect your AI to Purser</h1>
<p><span class="who">${esc(client.n)}</span> asks to use your company's Purser. ${client.h ? `Purser fetched its details from <span class="who">${esc(client.h)}</span>.` : "Purser cannot check a client's name."}</p>
${dest.loopback ? `<p class="dest">After you allow, you go back to <b>${esc(dest.host)}</b>: an app on this computer.</p>` : `<p class="dest">After you allow, you go back to <b>${esc(dest.host)}</b>.</p>`}
${dest.known ? "" : `<div class="warn" role="alert"><b>Check this address.</b> Purser does not know ${esc(dest.host)}. A client can call itself anything; connect only if you started this from an app at ${esc(dest.host)}.</div>`}
<ul class="can"><li>${check}<span>It reads your books: invoices, money movements, reports and what your agents decided.</span></li>
<li>${check}<span>With a token that may propose, it can file an invoice's payment for approval. It can never approve or pay: each payment needs the CFO's Face ID.</span></li>
<li>${check}<span>Revoke the token in Purser Cloud and the connection ends at once.</span></li></ul>
${error ? `<div class="err" role="alert">${esc(error)}</div>` : ""}
<form method="post" action="/oauth/authorize">${hidden}
<label for="token">Your connector token</label>
<input id="token" name="token" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="pck_…" required>
<button type="submit" name="act" value="connect">Connect</button></form>
<div class="or">or</div>
<form method="post" action="/oauth/authorize">${hidden}<button class="demo" type="submit" name="act" value="demo"><span>Use the demo company</span><small>Read only, made-up data. No token needed.</small></button></form>
<form method="post" action="/oauth/authorize">${hidden}<button class="plain" type="submit" name="act" value="deny">Cancel</button></form>
<p class="small">Make a token in Purser Cloud: Connections, Connect your AI. Only an owner can make one.</p>
</div></main></body></html>`;
  const formTo = new URL(ask.redirect_uri).origin;
  return new Response(html, {
    status: error ? status : 200,
    headers: {
      // same-origin, not no-referrer: under no-referrer a browser sends the form's POST with Origin: null.
      "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "same-origin",
      "content-security-policy": `default-src 'none'; style-src 'nonce-${nonce}'; img-src 'self'; form-action 'self' ${formTo}; base-uri 'none'; frame-ancestors 'none'`,
    },
  });
}

/**
 * The consent page's answer. connect: the pasted token must be a live Claude connector token (not any other key);
 * demo: the demo company's public read-only token. Either way the browser goes back with a one-time code.
 */
export async function consent(sql: Sql, secret: string, origin: string, form: URLSearchParams, now: Date, fetchDoc?: FetchDoc): Promise<{ redirect: string } | { page: Response }> {
  const { ask, client } = await authorizeAsk(secret, origin, new URLSearchParams({ ...Object.fromEntries(form), response_type: "code", code_challenge_method: "S256" }), fetchDoc, now);
  // The form's own token, spent here whatever the answer: without it nothing happens, not even a cancel.
  if (!(await spendConsentToken(sql, secret, ask, form.get("consent") ?? "", now))) {
    return { page: await consentPage(secret, ask, client, origin, now, "This page expired or was already used. Choose again below.", 403) };
  }
  const act = form.get("act");
  if (act === "deny") return { redirect: backTo(ask, origin, { error: "access_denied" }) };
  let tenant: string, keyId: string;
  if (act === "demo") {
    tenant = "demo"; keyId = "demo";
  } else {
    const token = (form.get("token") ?? "").trim();
    let ok: { tenantId: string; principal: string } | null = null;
    try {
      const c = await callerOf(sql, secret, `Bearer ${token}`, now);
      // A key bound to a program's key pair is that program's: pasted here it would come out as a token without it.
      if (c.jkt) throw new AuthError(401, "this key works only with its own key pair: make a connector token for this");
      if (c.kind === "key" && token.startsWith("pck_") && isConnector(c.purpose)) ok = { tenantId: c.tenantId, principal: c.principal };
    } catch (e) {
      if (!(e instanceof AuthError)) throw e;
    }
    if (!ok) return { page: await consentPage(secret, ask, client, origin, now, "That is not a live Claude connector token. Make one in Purser Cloud (Connections, Connect your AI); an ordinary API key is not one.") };
    tenant = ok.tenantId; keyId = ok.principal;
  }
  const code = randomToken(32);
  await sql.run("DELETE FROM oauth_codes WHERE expires_at < ?", [now.getTime() - CODE_TTL_MS]);
  await sql.run("INSERT INTO oauth_codes (code_sha256, tenant_id, key_id, client_id_sha256, redirect_uri, code_challenge, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [await sha256Hex(code), tenant, keyId, await sha256Hex(ask.client_id), ask.redirect_uri, ask.code_challenge, now.getTime() + CODE_TTL_MS]);
  return { redirect: backTo(ask, origin, { code }) };
}

/** POST /oauth/token: the code, once, from the client it was issued to, with the verifier of its PKCE challenge. */
export async function exchange(sql: Sql, secret: string, origin: string, form: URLSearchParams, now: Date, fetchDoc?: FetchDoc, /** The request's DPoP proof (RFC 9449 section 5), when it carries one. */ proof?: { jwt: string; url: string } | null): Promise<Record<string, unknown>> {
  if (form.get("grant_type") !== "authorization_code") throw new OAuthRefused(400, "unsupported_grant_type", "grant_type must be authorization_code");
  const code = form.get("code") ?? "", verifier = form.get("code_verifier") ?? "", clientId = form.get("client_id") ?? "";
  // Before the client's document is fetched: a request that could never get a token makes Purser ask nobody anything.
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw new OAuthRefused(400, "invalid_request", "code_verifier: 43 to 128 characters");
  await clientOf(secret, clientId, fetchDoc, now);
  const resource = form.get("resource");
  if (resource && resource !== resourceOf(origin) && resource !== origin) throw new OAuthRefused(400, "invalid_target", `resource must be ${resourceOf(origin)}`);
  // A client that proves a key pair gets a token that works with it only; a proof that does not hold spends no code.
  let jkt: string | null = null;
  if (proof) {
    const p = await checkProof(proof.jwt, { method: "POST", url: proof.url, now });
    if (!p.ok || !(await takeProof(sql, p.jkt, p.jti, now))) throw new OAuthRefused(400, "invalid_dpop_proof", p.ok ? "this DPoP proof was used before" : p.why);
    jkt = p.jkt;
  }
  const hash = await sha256Hex(code);
  // Spent first, in one statement: two requests with one code cannot both get a token.
  const spent = await sql.run("UPDATE oauth_codes SET used_at = ? WHERE code_sha256 = ? AND used_at IS NULL AND expires_at > ?", [now.getTime(), hash, now.getTime()]);
  const row = await sql.first<{ tenant_id: string; key_id: string; client_id_sha256: string; redirect_uri: string; code_challenge: string; used_at: number | null }>(
    "SELECT tenant_id, key_id, client_id_sha256, redirect_uri, code_challenge, used_at FROM oauth_codes WHERE code_sha256 = ?", [hash]);
  if (spent.changes === 0 || !row || row.used_at !== now.getTime()) throw new OAuthRefused(400, "invalid_grant", "the code is unknown, used or expired");
  const challenge = toB64u(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(verifier))));
  if (row.client_id_sha256 !== (await sha256Hex(clientId)) || (form.get("redirect_uri") ?? row.redirect_uri) !== row.redirect_uri || challenge !== row.code_challenge) {
    throw new OAuthRefused(400, "invalid_grant", "the code was not issued to this client, this address or this verifier");
  }
  if (row.key_id === "demo") return { access_token: DEMO_CONNECTOR_TOKEN, token_type: "Bearer", scope: "purser" };
  const key = await sql.first<{ expires_at: string | null; revoked_at: string | null }>("SELECT expires_at, revoked_at FROM api_keys WHERE tenant_id = ? AND id = ?", [row.tenant_id, row.key_id]);
  if (!key || key.revoked_at || !key.expires_at) throw new OAuthRefused(400, "invalid_grant", "the connector token was revoked");
  const exp = Math.min(now.getTime() + ACCESS_TOKEN_TTL_MS, Date.parse(key.expires_at));
  if (exp <= now.getTime()) throw new OAuthRefused(400, "invalid_grant", "the connector token expired");
  return { access_token: await accessToken(secret, { keyId: row.key_id, clientId, expiresAt: exp, ...(jkt ? { jkt } : {}) }), token_type: jkt ? "DPoP" : "Bearer", expires_in: Math.floor((exp - now.getTime()) / 1000), scope: "purser" };
}
