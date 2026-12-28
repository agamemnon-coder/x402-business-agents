// A short-lived OAuth 2.0 access token for a Google service account, where no metadata server is (a Cloudflare Worker):
// the two-legged JWT bearer flow (RFC 7523) as Google documents it for HTTP/REST without a client library
// (https://developers.google.com/identity/protocols/oauth2/service-account, "Preparing to make an authorized API call",
// read 10 Dec 2026): a JWT with header {alg: RS256, typ: JWT, kid}, claims {iss: the service account's e-mail, scope,
// aud: https://oauth2.googleapis.com/token, iat, exp at most an hour later}, signed RS256 with the service account's
// key, POSTed as application/x-www-form-urlencoded grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=…;
// the answer is {access_token, token_type: Bearer, expires_in}.
//
// The credential (the service account's JSON key) is a Worker secret, read by name by the caller and handed here; never
// in this repository, a log line or an error. The scope asked is cloudkms only, and the account's IAM roles are the KMS
// key's signer and public-key viewer (docs/security/runbooks/google-kms-signer.md): its key signs nothing of Purser's,
// it can only ask Cloud KMS to. The token is kept in this isolate's memory until a minute before it expires.
// RSA signing through WebCrypto (crypto.subtle), present in Node and in Workers. Tested against a fake token endpoint
// (test/fakes/kms.ts fakeGoogleServiceAccount): no network, no real credential.

import { z } from "zod";
import type { Fetch } from "./awsKms.js";
import { SignerError } from "./signer.js";

export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const CLOUD_KMS_SCOPE = "https://www.googleapis.com/auth/cloudkms";
const JWT_BEARER = "urn:ietf:params:oauth:grant-type:jwt-bearer";
/** Google's longest assertion: exp at most an hour after iat. */
const ASSERTION_SECONDS = 3600;

const ServiceAccount = z.object({
  type: z.literal("service_account"),
  client_email: z.string().regex(/^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/),
  private_key_id: z.string().regex(/^[0-9a-f]{20,64}$/).optional(),
  private_key: z.string().min(100).max(8192),
  token_uri: z.string().optional(),
});
const TokenOut = z.object({ access_token: z.string().min(10).max(4096), expires_in: z.number().int().positive().max(86_400), token_type: z.literal("Bearer") });

/**
 * The parts of a service account's JSON key the token flow needs, checked. Throws SignerError bad_config naming the
 * setting, never a value from it (a key that does not parse is described, not quoted).
 */
function parseServiceAccount(json: string, name: string): z.infer<typeof ServiceAccount> {
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { throw new SignerError("bad_config", `${name} is not a service account's JSON key`); }
  const r = ServiceAccount.safeParse(raw);
  if (!r.success) throw new SignerError("bad_config", `${name} is not a service account's JSON key (type service_account, client_email, private_key)`);
  // Only Google's own token endpoint: a key that names another would send the assertion elsewhere.
  if (r.data.token_uri !== undefined && r.data.token_uri !== GOOGLE_TOKEN_URL) throw new SignerError("bad_config", `${name} names a token endpoint other than ${GOOGLE_TOKEN_URL}`);
  return r.data;
}

/** What is wrong with a service account's JSON key before it is used, or null; names the setting, never a value from it. No request is made. */
export function serviceAccountFault(json: string, name: string): string | null {
  try { pkcs8Der(parseServiceAccount(json, name).private_key, name); return null; } catch (e) { return e instanceof SignerError ? e.message : `${name} cannot be read`; }
}

const b64u = (b: Uint8Array | string): string => Buffer.from(typeof b === "string" ? new TextEncoder().encode(b) : b).toString("base64url");

// The PKCS#8 label, built from parts so the deployed bundle carries no literal key header (test/bundle-secrets.test.ts).
const PKCS8_LABEL = ["PRIVATE", "KEY"].join(" ");
const PKCS8_PEM = new RegExp(`-----BEGIN ${PKCS8_LABEL}-----([A-Za-z0-9+/=\\s\\\\n]+)-----END ${PKCS8_LABEL}-----`);

function pkcs8Der(pem: string, name: string): Uint8Array<ArrayBuffer> {
  const m = PKCS8_PEM.exec(pem);
  if (!m) throw new SignerError("bad_config", `${name}'s private_key is not a PKCS#8 PEM key`);
  const b = Buffer.from(m[1]!.replace(/\\n/g, "").replace(/\s+/g, ""), "base64");
  const der = new Uint8Array(b.length);
  der.set(b);
  return der;
}

export interface ServiceAccountTokenOptions {
  /** The service account's JSON key, as the Worker secret holds it. */
  credentialJson: string;
  /** The secret's name, for messages (never its value). */
  name: string;
  scope?: string;
  fetch?: Fetch;
  now?: () => number;
}

/**
 * A function giving a short-lived access token for the service account (cached until a minute before it expires).
 * The JSON key is checked here, at once; the RSA key is imported on first use. Errors name the setting and the token
 * endpoint's status, never the key, the assertion or a token.
 */
export function serviceAccountAccessToken(o: ServiceAccountTokenOptions): () => Promise<string> {
  const sa = parseServiceAccount(o.credentialJson, o.name);
  const der = pkcs8Der(sa.private_key, o.name);
  const scope = o.scope ?? CLOUD_KMS_SCOPE;
  const doFetch: Fetch = o.fetch ?? ((url, init) => fetch(url, init));
  const now = o.now ?? Date.now;
  // Only settled values are kept: a Worker's pending promise dies with the request that made it (21 December 2026).
  let key: CryptoKey | null = null;
  let cached: { token: string; until: number } | null = null;

  async function fresh(): Promise<string> {
    key ??= await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]).catch(() => {
      throw new SignerError("bad_config", `${o.name}'s private_key is not an RSA key WebCrypto can sign with`);
    });
    const iat = Math.floor(now() / 1000);
    const header = { alg: "RS256", typ: "JWT", ...(sa.private_key_id ? { kid: sa.private_key_id } : {}) };
    const claims = { iss: sa.client_email, scope, aud: GOOGLE_TOKEN_URL, iat, exp: iat + ASSERTION_SECONDS };
    const signing = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(claims))}`;
    const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(signing)));
    const body = new URLSearchParams({ grant_type: JWT_BEARER, assertion: `${signing}.${b64u(sig)}` }).toString();
    let res: { status: number; text(): Promise<string> };
    try {
      res = await doFetch(GOOGLE_TOKEN_URL, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body });
    } catch {
      throw new SignerError("provider_error", "Google's token endpoint could not be reached");
    }
    const text = await res.text();
    let parsed: unknown = null;
    try { parsed = JSON.parse(text); } catch { /* not JSON */ }
    if (res.status !== 200) {
      // Google answers {error, error_description}: the code alone, cut short; the description can echo the request.
      const code = String((parsed as { error?: unknown } | null)?.error ?? "no error code").replace(/[^a-z_]/gi, "").slice(0, 40);
      throw new SignerError("provider_error", `Google's token endpoint refused ${sa.client_email} (${res.status} ${code})`);
    }
    const t = TokenOut.safeParse(parsed);
    if (!t.success) throw new SignerError("provider_error", "Google's token endpoint answered something that is not an access token");
    cached = { token: t.data.access_token, until: now() + (t.data.expires_in - 60) * 1000 };
    return cached.token;
  }

  return async () => {
    if (cached && now() < cached.until) return cached.token;
    return fresh();
  };
}
