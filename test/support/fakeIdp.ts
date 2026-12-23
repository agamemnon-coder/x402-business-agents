// A stand-in identity provider for the sign-in tests: a locally made RSA key and its JWKS, and token endpoints shaped
// like Google's, Microsoft's, Apple's and GitHub's documentation. No network.
import { CLIENT_ASSERTION_TYPE, type OidcEnv } from "../../cloud/src/oidc.js";

const enc = new TextEncoder();
export const b64u = (u: Uint8Array | string) => Buffer.from(typeof u === "string" ? enc.encode(u) : u).toString("base64url");

/** One identity provider for all of them: its RSA key, its JWKS, the codes it issued and every request it saw. */
export class FakeIdp {
  key!: CryptoKeyPair;
  kid = "test-kid-1";
  apple!: CryptoKeyPair;
  applePem = "";
  /** X-PLAN-008: the certificate credential registered on Microsoft's app registration (RSA, PS256). */
  msCert!: CryptoKeyPair;
  msCertPem = "";
  msThumb = b64u(new Uint8Array(32).fill(7));
  calls: { url: string; form: Record<string, string> }[] = [];
  codes = new Map<string, { provider: string; claims: Record<string, unknown>; challenge: string | null }>();
  githubTokens = new Map<string, Record<string, unknown>>();
  n = 0;
  async init() {
    this.key = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
    this.apple = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", this.apple.privateKey));
    this.applePem = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(der).toString("base64")}\n-----END PRIVATE KEY-----`;
    this.msCert = await crypto.subtle.generateKey({ name: "RSA-PSS", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
    this.msCertPem = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(new Uint8Array(await crypto.subtle.exportKey("pkcs8", this.msCert.privateKey))).toString("base64")}\n-----END PRIVATE KEY-----`;
  }
  /** Microsoft's check of a client assertion: PS256 by the registered certificate, for this endpoint and client, unspent and current. */
  seenJti = new Set<string>();
  async assertionOk(url: string, form: Record<string, string>): Promise<boolean> {
    if (form.client_assertion_type !== CLIENT_ASSERTION_TYPE || form.client_secret !== undefined) return false;
    const [h, b, sig] = (form.client_assertion ?? "").split(".");
    const head = JSON.parse(Buffer.from(h ?? "", "base64url").toString() || "{}") as Record<string, unknown>;
    const p = JSON.parse(Buffer.from(b ?? "", "base64url").toString() || "{}") as Record<string, unknown>;
    const ok = head.alg === "PS256" && head["x5t#S256"] === this.msThumb && await crypto.subtle.verify({ name: "RSA-PSS", saltLength: 32 }, this.msCert.publicKey, Buffer.from(sig ?? "", "base64url"), enc.encode(`${h}.${b}`));
    if (!ok || p.aud !== url || p.iss !== "microsoft-client-id" || p.sub !== "microsoft-client-id" || typeof p.jti !== "string" || this.seenJti.has(p.jti)) return false;
    this.seenJti.add(p.jti);
    return typeof p.exp === "number" && typeof p.iat === "number" && p.exp - p.iat <= 600;
  }
  async sign(claims: Record<string, unknown>, header: Record<string, unknown> = { alg: "RS256", kid: this.kid, typ: "JWT" }): Promise<string> {
    const h = b64u(JSON.stringify(header)), b = b64u(JSON.stringify(claims));
    const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", this.key.privateKey, enc.encode(`${h}.${b}`)));
    return `${h}.${b}.${b64u(sig)}`;
  }
  /** What the provider's consent screen does: a code bound to the request's nonce and PKCE challenge. */
  issue(provider: string, authUrl: string, claims: Record<string, unknown>): string {
    const u = new URL(authUrl);
    // Google's real codes hold a slash and a personal Microsoft account's hold ! * and $.
    const code = provider === "google" ? `4/0Ab_${++this.n}-x` : provider === "microsoft" ? `M.C507_BAY.2.U.${++this.n}!a*b$$` : `code-${++this.n}`;
    this.codes.set(code, { provider, challenge: u.searchParams.get("code_challenge"), claims: { nonce: u.searchParams.get("nonce"), ...(u.searchParams.get("max_age") ? { auth_time: NOW_S } : {}), ...claims } });
    return code;
  }
  /** The next ID token, changed by the test (a wrong nonce, issuer, ...). */
  tamper: ((claims: Record<string, unknown>) => Record<string, unknown>) | null = null;
  rawToken: string | null = null;
  fetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const form = Object.fromEntries(new URLSearchParams(String(init?.body ?? "")));
    this.calls.push({ url, form });
    const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (url.endsWith("/certs") || url.endsWith("/keys")) return json(200, { keys: [{ ...(await crypto.subtle.exportKey("jwk", this.key.publicKey)), kid: this.kid, use: "sig", alg: "RS256" }] });
    // GitHub: no ID token; the access token of this sign-in reads the person once (GET /user).
    if (url === "https://api.github.com/user") {
      const who = this.githubTokens.get((new Headers(init?.headers).get("authorization") ?? "").replace("Bearer ", ""));
      return who ? json(200, who) : json(401, { message: "Bad credentials" });
    }
    const c = this.codes.get(form.code ?? "");
    this.codes.delete(form.code ?? "");
    // GitHub answers a code it does not take with 200 and an error; the others with a 400.
    if (!c) return new URL(url).hostname === "github.com" ? json(200, { error: "bad_verification_code" }) : json(400, { error: "invalid_grant" });
    if (c.challenge) {
      const want = b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(form.code_verifier ?? ""))));
      if (want !== c.challenge) return json(400, { error: "invalid_grant" });
    }
    if (c.provider === "apple") {
      // Apple's client secret: an ES256 JWT signed with the Sign in with Apple key.
      const [h, b, s] = form.client_secret!.split(".");
      const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, this.apple.publicKey, Buffer.from(s!, "base64url"), enc.encode(`${h}.${b}`));
      const p = JSON.parse(Buffer.from(b!, "base64url").toString()) as Record<string, unknown>;
      if (!ok || p.iss !== "TEAM123456" || p.sub !== "com.example.purser.web" || p.aud !== "https://appleid.apple.com") return json(400, { error: "invalid_client" });
    } else if (c.provider === "microsoft" && form.client_assertion !== undefined) {
      if (!(await this.assertionOk(url, form))) return json(401, { error: "invalid_client" });
    } else if (form.client_secret !== `${c.provider}-secret-not-real`) return json(401, { error: "invalid_client" });
    if (c.provider === "github") {
      const at = `gho_test_${++this.n}`;
      this.githubTokens.set(at, this.tamper ? this.tamper(c.claims) : c.claims);
      this.tamper = null;
      return json(200, { access_token: at, scope: "", token_type: "bearer" });
    }
    const claims = this.tamper ? this.tamper(c.claims) : c.claims;
    this.tamper = null;
    const id_token = this.rawToken ?? (await this.sign(claims));
    this.rawToken = null;
    return json(200, { access_token: "at-not-used", token_type: "Bearer", expires_in: 3600, id_token });
  };
}

export const NOW_S = Math.floor(new Date("2026-11-08T12:00:00Z").getTime() / 1000);
export const MS_TENANT = "11111111-2222-3333-4444-555555555555";
export const claimsFor = (provider: string, sub: string): Record<string, unknown> => provider === "google"
  ? { iss: "https://accounts.google.com", aud: "google-client-id", sub, email: "owner@example.com", email_verified: true, iat: NOW_S, exp: NOW_S + 3600 }
  : provider === "github" ? { id: Number(sub), login: "octo-owner", email: "owner@example.com" }
  : provider === "microsoft"
    ? { iss: `https://login.microsoftonline.com/${MS_TENANT}/v2.0`, tid: MS_TENANT, aud: "microsoft-client-id", sub, email: "owner@example.com", iat: NOW_S, exp: NOW_S + 3600 }
    : { iss: "https://appleid.apple.com", aud: "com.example.purser.web", sub, email: "owner@privaterelay.appleid.com", email_verified: "true", iat: NOW_S, exp: NOW_S + 3600 };


/** The four providers' clients, answered by `idp`. */
export const fakeOidc = (idp: FakeIdp): OidcEnv => ({ fetch: idp.fetch, clients: {
  google: { clientId: "google-client-id", clientSecret: "google-secret-not-real" },
  microsoft: { clientId: "microsoft-client-id", clientSecret: "microsoft-secret-not-real", tenant: "organizations" },
  github: { clientId: "github-client-id", clientSecret: "github-secret-not-real" },
  apple: { clientId: "com.example.purser.web", apple: { teamId: "TEAM123456", keyId: "KEY1234567", privateKeyPem: idp.applePem } },
} });
