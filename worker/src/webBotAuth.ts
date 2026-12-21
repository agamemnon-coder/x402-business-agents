// Web Bot Auth (21 Dec 2026, Cloudflare Agent Readiness): Purser's own outbound bot traffic can say who sent it, with
// HTTP Message Signatures (RFC 9421) as the IETF webbotauth drafts ask (draft-ietf-webbotauth-httpsig-protocol-01).
//
//   GET /.well-known/http-message-signatures-directory   the public keys, a JWK Set (Ed25519, OKP), served with media
//                                                        type application/http-message-signatures-directory+json and
//                                                        signed by each key it lists (the draft's Appendix B.1)
//   signRequest / signedFetch                            Signature, Signature-Input and Signature-Agent on a request
//
// The private key is the Worker secret WEB_BOT_AUTH_KEY, an Ed25519 private JWK ({"kty":"OKP","crv":"Ed25519","d",
// "x"}) the owner makes with scripts/web-bot-auth-key.ts and pipes into `wrangler secret put`; WEB_BOT_AUTH_KEY_NEXT,
// when set, is the next key, published beside it while it is rotated in. No key is in this repository: the tests make
// their own. Without the secret the directory answers 404 and nothing is signed, which is the truth: no key, no claim.
//
// What is signed: only the hourly status checks (src/ops/syntheticChecks.ts; worker/src/index.ts StatusDesk), which read
// Purser's own public pages and Purser Cloud's /mcp the way a visitor would. No money-path request is signed or changed
// (Airwallex, the Alta testnet, the passkey routes): a signature adds headers, and those calls stay byte for byte as
// they are. A signature only identifies the sender; it approves nothing.

/** The Worker secret that holds the signing key (an Ed25519 private JWK), and the next key while rotating. */
export const WEB_BOT_AUTH_SECRET = "WEB_BOT_AUTH_KEY";
export const WEB_BOT_AUTH_SECRET_NEXT = "WEB_BOT_AUTH_KEY_NEXT";
export const DIRECTORY_PATH = "/.well-known/http-message-signatures-directory";
export const DIRECTORY_TYPE = "application/http-message-signatures-directory+json";
/** Where a verifier fetches Purser's keys: the Signature-Agent member's value (an https URL, the directory itself). */
export const SIGNATURE_AGENT_URL = `https://purseragent.com${DIRECTORY_PATH}`;
/** How long a request signature is good for (the draft recommends no more than 24 hours; a check takes seconds). */
export const REQUEST_SIGNATURE_TTL_S = 300;
/** How long the directory's own signatures are good for: as long as a verifier may cache the directory. */
export const DIRECTORY_TTL_S = 86_400;
const LABEL = "sig1";

const enc = new TextEncoder();
const b64 = (bytes: ArrayBuffer | Uint8Array): string => {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const c of u) s += String.fromCharCode(c);
  return btoa(s);
};
const b64u = (bytes: ArrayBuffer | Uint8Array) => b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const B64U = /^[A-Za-z0-9_-]+$/;

/** A public key as the directory lists it: the JWK's public members, its kid the thumbprint (as the draft requires). */
export interface PublicJwk { kty: "OKP"; crv: "Ed25519"; x: string; kid: string; use: "sig" }
export interface Signer { key: CryptoKey; jwk: PublicJwk; keyid: string }

/** RFC 7638 / RFC 8037 A.3: the JWK SHA-256 thumbprint of an Ed25519 public key, base64url. */
export async function jwkThumbprint(x: string): Promise<string> {
  // The required members in lexicographic order, no white space.
  return b64u(await crypto.subtle.digest("SHA-256", enc.encode(`{"crv":"Ed25519","kty":"OKP","x":"${x}"}`)));
}

/**
 * The signer from the secret's text, or null: unset, not JSON, not an Ed25519 private JWK, or a key Web Crypto refuses.
 * Never throws and never logs the text: a bad secret means nothing is signed, not a broken site.
 */
export async function loadSigner(secret: string | undefined): Promise<Signer | null> {
  const text = (secret ?? "").trim();
  if (!text) return null;
  let j: Record<string, unknown>;
  try { j = JSON.parse(text) as Record<string, unknown>; } catch { return null; }
  if (!j || typeof j !== "object" || j.kty !== "OKP" || j.crv !== "Ed25519") return null;
  const { d, x } = j;
  // 32-byte values: 43 base64url characters each.
  if (typeof d !== "string" || typeof x !== "string" || d.length !== 43 || x.length !== 43 || !B64U.test(d) || !B64U.test(x)) return null;
  try {
    const key = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", d, x }, { name: "Ed25519" }, false, ["sign"]);
    const keyid = await jwkThumbprint(x);
    return { key, keyid, jwk: { kty: "OKP", crv: "Ed25519", x, kid: keyid, use: "sig" } };
  } catch { return null; }
}

/** The signers from the two secrets (the current one first), the same key never twice. */
export async function loadSigners(env: { WEB_BOT_AUTH_KEY?: string; WEB_BOT_AUTH_KEY_NEXT?: string }): Promise<Signer[]> {
  const all = (await Promise.all([loadSigner(env.WEB_BOT_AUTH_KEY), loadSigner(env.WEB_BOT_AUTH_KEY_NEXT)])).filter((s): s is Signer => !!s);
  return all.filter((s, i) => all.findIndex((t) => t.keyid === s.keyid) === i);
}

/** @authority (RFC 9421 2.2.3): the host, lower case, with the port only when it is not the scheme's default. */
export function authorityOf(url: URL): string {
  const host = url.hostname.toLowerCase();
  const port = url.port && !((url.protocol === "https:" && url.port === "443") || (url.protocol === "http:" && url.port === "80")) ? `:${url.port}` : "";
  return host + port;
}

/** The signature parameters, serialized as Signature-Input carries them and @signature-params repeats them. */
function paramsOf(components: string[], p: { created: number; expires: number; keyid: string; tag: string; nonce?: string }): string {
  return `(${components.join(" ")});alg="ed25519";created=${p.created};expires=${p.expires};keyid="${p.keyid}"${p.nonce ? `;nonce="${p.nonce}"` : ""};tag="${p.tag}"`;
}

/** RFC 9421 2.5: one line per covered component, then @signature-params, no newline after the last. */
export function signatureBase(lines: [component: string, value: string][], params: string): string {
  return [...lines.map(([c, v]) => `${c}: ${v}`), `"@signature-params": ${params}`].join("\n");
}

async function sign(signer: Signer, base: string): Promise<string> {
  return b64(await crypto.subtle.sign({ name: "Ed25519" }, signer.key, enc.encode(base)));
}

/** RFC 9530 Content-Digest of a body: sha-256, as a byte sequence. */
export async function contentDigest(body: string): Promise<string> {
  return `sha-256=:${b64(await crypto.subtle.digest("SHA-256", enc.encode(body)))}:`;
}

/**
 * The headers that sign one outbound request (draft-ietf-webbotauth-httpsig-protocol-01, 5.2): it covers @authority,
 * the Signature-Agent member and, to narrow it to this request, @method and @path; tag web-bot-auth, a nonce, five
 * minutes. The caller adds them to its own headers; nothing else about the request changes.
 */
export async function signRequest(url: string, method: string, signer: Signer, nowMs: number, agentUrl = SIGNATURE_AGENT_URL): Promise<Record<string, string>> {
  const u = new URL(url);
  const created = Math.floor(nowMs / 1000);
  const agent = `"${agentUrl}"`;
  const nonce = b64u(crypto.getRandomValues(new Uint8Array(16)));
  const components = ['"@method"', '"@authority"', '"@path"', `"signature-agent";key="${LABEL}"`];
  const params = paramsOf(components, { created, expires: created + REQUEST_SIGNATURE_TTL_S, keyid: signer.keyid, nonce, tag: "web-bot-auth" });
  const base = signatureBase([['"@method"', method.toUpperCase()], ['"@authority"', authorityOf(u)], ['"@path"', u.pathname || "/"], [`"signature-agent";key="${LABEL}"`, agent]], params);
  return {
    "signature-agent": `${LABEL}=${agent}`,
    "signature-input": `${LABEL}=${params}`,
    signature: `${LABEL}=:${await sign(signer, base)}:`,
  };
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/**
 * A fetch that signs each request with the key from the secret, when there is one; without it, the plain fetch. The
 * key is loaded once. A request that already carries a Signature header is left as it is.
 */
export function signedFetch(fetchFn: FetchLike, secret: string | undefined, now: () => number = Date.now): FetchLike {
  let signer: Promise<Signer | null> | null = null;
  return async (url, init) => {
    const s = await (signer ??= loadSigner(secret));
    if (!s) return fetchFn(url, init);
    const headers = new Headers(init.headers);
    if (headers.has("signature")) return fetchFn(url, init);
    for (const [k, v] of Object.entries(await signRequest(url, init.method ?? "GET", s, now()))) headers.set(k, v);
    return fetchFn(url, { ...init, headers });
  };
}

/**
 * GET or HEAD /.well-known/http-message-signatures-directory: the JWK Set, with one signature per key over
 * ("@authority";req "content-digest"), tag http-message-signatures-directory, valid a day (Appendix B.1). Null for any
 * other request; 404 when no key is set (there is then nothing to publish).
 */
export async function directoryResponse(req: Request, env: { WEB_BOT_AUTH_KEY?: string; WEB_BOT_AUTH_KEY_NEXT?: string }, nowMs: number = Date.now()): Promise<Response | null> {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  const url = new URL(req.url);
  if (url.pathname !== DIRECTORY_PATH) return null;
  // The baseline of every answer of this Worker (./core.ts COMMON_HEADERS), but cacheable: a verifier caches the directory.
  const base = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "strict-transport-security": "max-age=31536000; includeSubDomains", "x-frame-options": "DENY", "content-security-policy": "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };
  const signers = await loadSigners(env);
  if (!signers.length) return new Response("No Web Bot Auth key is published: Purser signs no request yet.\n", { status: 404, headers: { ...base, "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  const body = JSON.stringify({ keys: signers.map((s) => s.jwk) });
  const digest = await contentDigest(body);
  const created = Math.floor(nowMs / 1000);
  const components = ['"@authority";req', '"content-digest"'];
  const inputs: string[] = [], sigs: string[] = [];
  for (const [i, s] of signers.entries()) {
    const label = `sig${i + 1}`;
    const params = paramsOf(components, { created, expires: created + DIRECTORY_TTL_S, keyid: s.keyid, tag: "http-message-signatures-directory" });
    inputs.push(`${label}=${params}`);
    sigs.push(`${label}=:${await sign(s, signatureBase([['"@authority";req', authorityOf(url)], ['"content-digest"', digest]], params))}:`);
  }
  return new Response(req.method === "HEAD" ? null : body, {
    headers: { ...base, "content-type": DIRECTORY_TYPE, "cache-control": `public, max-age=${DIRECTORY_TTL_S}`, "content-digest": digest, "signature-input": inputs.join(", "), signature: sigs.join(", ") },
  });
}
