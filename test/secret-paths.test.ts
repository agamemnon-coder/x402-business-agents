// Secrets hygiene for the code paths added on 21 December (surface review item 4): no secret reaches a response, a log
// line or what is sent to a model. Every secret the site Worker reads is set to a sentinel value, then every public
// route is walked through the Worker's entry point and every answer (status, headers, body) and every console line is
// searched for each sentinel. Then the paths one by one: the Web Bot Auth key (only its public half leaves, a bad key
// logs nothing), the OAuth clients' secrets (only in the server-side token exchange's body), the AI Gateway URL (the
// owner's account id is never logged, a malformed value is named by one event word), the Anthropic key (a header to the
// API, never the body the model reads) and the Cloud KMS service account's key (never in an error). No network.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { INDEXABLE_PATHS } from "../src/lib/siteIndex.js";
import { ANTHROPIC_DIRECT, GATEWAY_MALFORMED_EVENT, anthropicBaseUrl } from "../src/lib/anthropicBase.js";
import { signinCallbackPath, signinStartPath } from "../src/business/pilotRequest.js";
import { invoiceReaderSource, treasuryAdvisorSource } from "../worker/src/agentLine.js";
import { DIRECTORY_PATH, loadSigner, signRequest, signedFetch } from "../worker/src/webBotAuth.js";
import { FLOW_COOKIE, PROVIDERS, pilotSigninResponse } from "../worker/src/pilotSignin.js";
import { serviceAccountAccessToken } from "../src/crypto/signer/googleServiceAccount.js";
import { generateKeyPairSync } from "node:crypto";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class { constructor(protected ctx: unknown, protected env: unknown) {} },
  WorkerEntrypoint: class { constructor(protected ctx: unknown, protected env: unknown) {} },
}));

const ENTRY = "../worker/src/index.js";
const { default: worker } = (await import(/* @vite-ignore */ ENTRY)) as { default: { fetch(req: Request, env: never): Promise<Response> } };
const PAGES_GEN = "../worker/src/pages.gen.js";
const { PAGES } = (await import(/* @vite-ignore */ PAGES_GEN)) as { PAGES: Record<string, unknown> };

const SITE = "https://purseragent.com";
/** The owner's Cloudflare account id in an AI Gateway URL: not a secret, but the owner's; never logged or answered. */
const ACCOUNT = "0f1e2d3c4b5a69788796a5b4c3d2e1f0";
const GATEWAY = `https://gateway.ai.cloudflare.com/v1/${ACCOUNT}/purser-anthropic/anthropic`;

/** A sentinel per secret the site Worker reads (worker/src/index.ts Env): long, unique, easy to find. */
const S = (name: string) => `SENTINEL-${name}-${"x".repeat(12)}`;
const SECRET_NAMES = ["RELAY_TOKEN", "RELAY_TOKEN_NEXT", "AIRWALLEX_WEBHOOK_SECRET", "ANTHROPIC_API_KEY", "AIRWALLEX_CLIENT_ID", "AIRWALLEX_API_KEY", "UPTIME_EMAIL_WEBHOOK_URL",
  "UPTIME_EMAIL_WEBHOOK_TOKEN", "UPTIME_NTFY_URL", "UPTIME_NTFY_TOKEN", "UPTIME_SLACK_WEBHOOK_URL", "PILOT_NTFY_URL", "PILOT_NTFY_TOKEN", "PILOT_TELEGRAM_BOT_TOKEN", "PILOT_INBOX_KEY",
  "PILOT_WHATSAPP_APIKEY", "PILOT_DISCORD_WEBHOOK_URL", "OAUTH_GITHUB_CLIENT_SECRET", "OAUTH_GOOGLE_CLIENT_SECRET", "OAUTH_MICROSOFT_CLIENT_SECRET", "LOG_SINK_URL", "LOG_SINK_TOKEN",
  "METAL_RPC_URL", "AIRWALLEX_PAYOUT_CLIENT_ID", "AIRWALLEX_PAYOUT_API_KEY", "VAPID_PRIVATE_KEY", "AWX_ACT_API_KEY"] as const;

let botJwk: { d: string; x: string } & Record<string, string>;
let env: Record<string, unknown>;
beforeAll(async () => {
  for (const k of Object.keys(PAGES)) delete PAGES[k];
  Object.assign(PAGES, buildPages());
  const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  botJwk = (await crypto.subtle.exportKey("jwk", kp.privateKey)) as typeof botJwk;
  env = Object.fromEntries(SECRET_NAMES.map((n) => [n, S(n)]));
  Object.assign(env, {
    // The OAuth client ids are not secret, but they must have their shape for the sign-in to be offered.
    OAUTH_GITHUB_CLIENT_ID: "Ov23liSENTINELID", OAUTH_GOOGLE_CLIENT_ID: "1234-sentinel.apps.googleusercontent.com", OAUTH_MICROSOFT_CLIENT_ID: "11111111-2222-3333-4444-555555555555",
    WEB_BOT_AUTH_KEY: JSON.stringify(botJwk), ANTHROPIC_GATEWAY_URL: GATEWAY,
  });
}, 120_000);
afterEach(() => vi.restoreAllMocks());

/** Every console line while `f` runs. */
async function console$<T>(f: () => Promise<T>): Promise<{ out: T; lines: string }> {
  const lines: string[] = [];
  for (const m of ["log", "warn", "error", "info", "debug"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { lines.push(a.map(String).join(" ")); });
  const out = await f();
  return { out, lines: lines.join("\n") };
}

describe("no secret in any answer or log line of the site Worker", () => {
  it("walks the public routes with every secret set to a sentinel: none appears in a status line, a header, a body or the console", async () => {
    const ns = { RELAY: { idFromName: (n: string) => n, get: () => ({ fetch: async () => Response.json({ error: "not found" }, { status: 404 }) }) } };
    const paths = [...INDEXABLE_PATHS, "/?dashboard", "/inbox", "/approve/P-0001", "/api/pilot-signin", signinStartPath("github"), signinStartPath("google"), `${signinCallbackPath("github")}?code=c&state=s`,
      DIRECTORY_PATH, "/openapi.json", "/.well-known/x402", "/.well-known/api-catalog", "/auth.md", "/.well-known/agent-card.json", "/.well-known/mcp/server-card.json", "/llms.txt",
      "/status.json", "/status/uptime.json", "/home.md", "/no/such/page", "/cf-errors/5xx", "/robots.txt", "/.well-known/security.txt"];
    const secrets = [...SECRET_NAMES.map(S), botJwk.d, ACCOUNT];
    const { lines, out } = await console$(async () => {
      const seen: string[] = [];
      for (const p of paths) {
        const r = await worker.fetch(new Request(`${SITE}${p}`, { headers: { "sec-fetch-site": "same-origin", "cf-connecting-ip": "198.51.100.1" } }), { ...env, ...ns } as never);
        seen.push(`${p} ${r.status} ${[...r.headers].map(([k, v]) => `${k}: ${v}`).join("\n")} ${await r.text()}`);
      }
      return seen.join("\n");
    });
    expect(out.length).toBeGreaterThan(10_000);
    for (const s of secrets) {
      expect(out.includes(s), `an answer carries ${s.slice(0, 24)}`).toBe(false);
      expect(lines.includes(s), `a log line carries ${s.slice(0, 24)}`).toBe(false);
    }
  }, 60_000);
});

describe("the Web Bot Auth key: only its public half leaves", () => {
  it("a signed request carries the key id and a signature, never the private key; the directory lists only the public JWK", async () => {
    const signer = (await loadSigner(JSON.stringify(botJwk)))!;
    const headers = await signRequest("https://purseragent.com/status", "GET", signer, Date.now());
    expect(JSON.stringify(headers)).not.toContain(botJwk.d);
    const sent: RequestInit[] = [];
    await signedFetch(async (_u, init) => { sent.push(init); return new Response("ok"); }, JSON.stringify(botJwk))("https://purseragent.com/home", { method: "GET" });
    expect(JSON.stringify([...new Headers(sent[0]!.headers)])).not.toContain(botJwk.d);
    expect([...new Headers(sent[0]!.headers).keys()].sort()).toEqual(["signature", "signature-agent", "signature-input"]);
  });

  it("a malformed key signs nothing and logs nothing, so its text never reaches a log", async () => {
    const bad = [`{"kty":"OKP","crv":"Ed25519","d":"${S("WEB_BOT_AUTH_KEY")}","x":"short"}`, `not json ${S("WEB_BOT_AUTH_KEY")}`, JSON.stringify({ ...botJwk, crv: "X25519" })];
    const { lines, out } = await console$(async () => Promise.all(bad.map((b) => loadSigner(b))));
    expect(out).toEqual([null, null, null]);
    expect(lines).toBe("");
  });
});

describe("the OAuth clients' secrets: only in the server-side token exchange", () => {
  it("never in the redirect to the provider, a cookie, the page's answer or a log line; only in the token request's body", async () => {
    const calls: { url: string; body: string }[] = [];
    const logs: Record<string, unknown>[] = [];
    const deps = { secret: S("RELAY_TOKEN"), fetch: async (url: string, init: RequestInit) => { calls.push({ url, body: String(init.body ?? "") }); return Response.json({ error: "invalid_grant" }, { status: 400 }); }, log: (l: Record<string, unknown>) => logs.push(l) };
    const ask = (path: string, cookie = "") => pilotSigninResponse(new Request(`${SITE}${path}`, { headers: { "sec-fetch-site": "same-origin", ...(cookie ? { cookie } : {}) } }), env, deps);
    for (const p of ["github", "google", "microsoft"] as const) {
      const start = (await ask(signinStartPath(p)))!;
      const loc = start.headers.get("location")!;
      const flow = start.headers.getSetCookie().find((c) => c.startsWith(`${FLOW_COOKIE}=`))!.split(";")[0]!;
      const state = new URL(loc).searchParams.get("state")!;
      const cb = (await ask(`${signinCallbackPath(p)}?code=c0de&state=${state}`, flow))!;
      const secret = S(PROVIDERS[p].env.key);
      const flowJson = Buffer.from(flow.split("=")[1]!.split(".")[0]!, "base64url").toString();
      for (const where of [loc, flow, flowJson, ...start.headers.getSetCookie(), cb.headers.get("location") ?? "", ...cb.headers.getSetCookie(), await cb.text(), JSON.stringify(logs)]) expect(where).not.toContain(secret);
      // Where it does go: the body of the POST to the provider's own token endpoint, over TLS, server side.
      const exchange = calls.find((c) => c.url === PROVIDERS[p].token)!;
      expect(new URLSearchParams(exchange.body).get("client_secret")).toBe(secret);
    }
    const providers = (await ask("/api/pilot-signin"))!;
    const body = await providers.text();
    for (const n of ["OAUTH_GITHUB_CLIENT_SECRET", "OAUTH_GOOGLE_CLIENT_SECRET", "OAUTH_MICROSOFT_CLIENT_SECRET"]) expect(body).not.toContain(S(n));
  });
});

describe("the AI Gateway URL and the Anthropic key", () => {
  it("a malformed gateway URL (another host, credentials, a query) is not used and is named by one event word, never its value", () => {
    const logged: string[] = [];
    for (const raw of [`https://user:${S("ANTHROPIC_API_KEY")}@gateway.ai.cloudflare.com/v1/${ACCOUNT}/g/anthropic`, `https://evil.example/v1/${ACCOUNT}/g/anthropic`, `${GATEWAY}?key=${S("ANTHROPIC_API_KEY")}`, `http://gateway.ai.cloudflare.com/v1/${ACCOUNT}/g/anthropic`]) {
      expect(anthropicBaseUrl({ ANTHROPIC_GATEWAY_URL: raw }, (e) => logged.push(e))).toBe(ANTHROPIC_DIRECT);
    }
    expect(logged).toEqual(Array(4).fill(GATEWAY_MALFORMED_EVENT));
  });

  it("the key goes in the x-api-key header to the gateway (or Anthropic), never in the body the model reads; a failure names no URL", async () => {
    const sent: { url: string; headers: Headers; body: string }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      sent.push({ url, headers: new Headers(init.headers), body: String(init.body) });
      return new Response("{}", { status: 500 });
    }) as unknown as typeof fetch;
    const reader = invoiceReaderSource({ ANTHROPIC_API_KEY: S("ANTHROPIC_API_KEY"), ANTHROPIC_GATEWAY_URL: GATEWAY }, fake);
    const advisor = treasuryAdvisorSource({ ANTHROPIC_API_KEY: S("ANTHROPIC_API_KEY"), ANTHROPIC_GATEWAY_URL: GATEWAY }, fake);
    expect(typeof reader).toBe("function");
    const errors: string[] = [];
    await (reader as (d: string) => Promise<unknown>)("INVOICE 1\nTotal EUR 10.00").catch((e: Error) => errors.push(e.message));
    await (advisor as (r: unknown) => Promise<unknown>)({ model: "claude-opus-4-1", system: "s", tools: [], messages: [{ role: "user", content: "q" }] }).catch((e: Error) => errors.push(e.message));
    expect(sent).toHaveLength(2);
    for (const s of sent) {
      expect(s.url).toBe(`${GATEWAY}/v1/messages`);
      expect(s.headers.get("x-api-key")).toBe(S("ANTHROPIC_API_KEY"));
      expect(s.body).not.toContain(S("ANTHROPIC_API_KEY"));
      expect(s.body).not.toContain(ACCOUNT);
      for (const n of SECRET_NAMES) expect(s.body).not.toContain(S(n));
    }
    expect(errors).toEqual(["the model answered HTTP 500", "the model answered HTTP 500"]);
  });
});

describe("the Cloud KMS service account's key: never in an error", () => {
  it("a refusal from Google's token endpoint names the account and the status, never the key, the assertion or Google's echo", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const credentialJson = JSON.stringify({ type: "service_account", client_email: "signer@purser-test.iam.gserviceaccount.com", private_key_id: "0123456789abcdef0123", private_key: pem });
    let assertion = "";
    const token = serviceAccountAccessToken({
      credentialJson, name: "PURSER_GCP_KMS_CREDENTIALS",
      fetch: async (_u, init) => { assertion = new URLSearchParams(String(init.body)).get("assertion") ?? ""; return new Response(JSON.stringify({ error: "invalid_grant", error_description: `bad assertion ${assertion}` }), { status: 400 }); },
    });
    const err = await token().then(() => null, (e: Error) => e.message);
    expect(err).toBe("Google's token endpoint refused signer@purser-test.iam.gserviceaccount.com (400 invalid_grant)");
    expect(assertion.length).toBeGreaterThan(100);
    for (const s of [assertion, pem.split("\n")[1]!, "0123456789abcdef0123"]) expect(err).not.toContain(s);
    // A key that does not parse is described, never quoted.
    let bad = "";
    try { serviceAccountAccessToken({ credentialJson: credentialJson.replace("service_account", "user"), name: "PURSER_GCP_KMS_CREDENTIALS" }); } catch (e) { bad = (e as Error).message; }
    expect(bad).toMatch(/^PURSER_GCP_KMS_CREDENTIALS is not a service account's JSON key/);
    expect(bad).not.toContain(pem.split("\n")[1]!);
  });
});
