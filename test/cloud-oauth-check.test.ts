// npm run cloud:oauth-check (cloud/scripts/oauthCheck.ts): the owner's own check of the sign-in providers, against the
// real portal routes with a stand-in provider. What it calls ready is ready, and each thing that can be wrong is named.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { authorizeFault, checkOauth, oauthReport, providerFault, type OauthLine } from "../cloud/scripts/oauthCheck.js";
import { SIGNIN_PROVIDERS, type SigninProvider } from "../src/business/pilotRequest.js";
import { fakeOidc, FakeIdp } from "./support/fakeIdp.js";
import { ORIGIN, testCloud, type TestCloud } from "./support/cloud.js";

const SITE = "https://site.example";
let c: TestCloud, provider: (url: string) => Response, site: (path: string) => Response, posts: string[];
const start = (p: SigninProvider, o: { redirect?: string; state?: string } = {}) => {
  const at = { google: "https://accounts.google.com/o/oauth2/v2/auth", microsoft: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize", github: "https://github.com/login/oauth/authorize" }[p];
  return `${at}?${new URLSearchParams({ client_id: "client-1", redirect_uri: o.redirect ?? `${SITE}/auth/pilot/${p}/callback`, state: o.state ?? "s".repeat(43), code_challenge: "c".repeat(43), code_challenge_method: "S256" }).toString()}`;
};
const run = () => checkOauth({ cloud: ORIGIN, site: SITE, fetch: async (url, init) => {
  const u = new URL(url);
  if (u.origin === ORIGIN) { if (init?.method === "POST") posts.push(u.pathname); return (await c.req(init?.method ?? "GET", u.pathname, init?.method === "POST" ? { body: {} } : {})).res.clone(); }
  if (u.origin === SITE) return site(u.pathname);
  return provider(url);
} });
const of = (l: OauthLine[], place: OauthLine["place"], p: SigninProvider) => l.find((x) => x.place === place && x.provider === p)!;

beforeEach(async () => {
  const idp = new FakeIdp();
  await idp.init();
  c = testCloud({ engine: true });
  c.env.oidc = fakeOidc(idp);
  posts = [];
  provider = () => new Response(null, { status: 302, headers: { location: "https://accounts.google.com/v3/signin/identifier" } });
  site = (path) => new Response(null, { status: 302, headers: { location: start(path.split("/")[3] as SigninProvider) } });
});
afterEach(() => c.close());

describe("the check of the sign-in providers", () => {
  it("calls a provider ready when the start leads to it with a state, PKCE and the redirect URI to register", async () => {
    const lines = await run();
    expect(lines.map((l) => l.state)).toEqual(Array(6).fill("ready"));
    for (const p of SIGNIN_PROVIDERS) {
      expect(of(lines, "portal", p).redirect_uri).toBe(`${ORIGIN}/v1/auth/oidc/${p}/callback`);
      expect(of(lines, "pilot form", p).redirect_uri).toBe(`${SITE}/auth/pilot/${p}/callback`);
    }
  });

  it("says a provider is off, and names the secrets to set, without starting anything", async () => {
    delete c.env.oidc!.clients.github;
    site = () => new Response("{}", { status: 404 });
    const lines = await run();
    expect(of(lines, "portal", "github")).toMatchObject({ state: "off", says: expect.stringContaining("OIDC_GITHUB_CLIENT_ID and OIDC_GITHUB_CLIENT_SECRET") });
    expect(of(lines, "pilot form", "google").state).toBe("off");
    expect(posts).not.toContain("/v1/auth/oidc/github/start");
  });

  it("names a redirect URI or a client id the provider does not know", async () => {
    provider = (url) => {
      if (new URL(url).origin === "https://accounts.google.com") return new Response(null, { status: 302, headers: { location: `https://accounts.google.com/signin/oauth/error?authError=${encodeURIComponent(Buffer.from("\n\u0015redirect_uri_mismatch").toString("base64"))}` } });
      if (new URL(url).origin === "https://login.microsoftonline.com") return new Response("<p>AADSTS700016: Application was not found</p>");
      return new Response("not found", { status: 404 });
    };
    const lines = await run();
    expect(of(lines, "portal", "google")).toMatchObject({ state: "wrong", says: expect.stringContaining("does not know this redirect URI") });
    expect(of(lines, "portal", "microsoft").says).toContain("does not know this client id");
    expect(of(lines, "portal", "github").says).toContain("does not know this client id");
  });

  it("refuses a start that leads elsewhere, comes back elsewhere, or carries no state or PKCE", () => {
    const back = `${SITE}/auth/pilot/google/callback`;
    expect(authorizeFault("google", start("google"), back)).toBeNull();
    expect(authorizeFault("google", start("google").replace("accounts.google.com", "accounts.google.com.evil.example"), back)).toContain("not Google's sign-in page");
    expect(authorizeFault("google", start("google", { redirect: "https://evil.example/" }), back)).toContain("https://evil.example/");
    expect(authorizeFault("google", start("google", { state: "short" }), back)).toContain("no state");
    expect(authorizeFault("google", start("google").replace("S256", "plain"), back)).toContain("no PKCE");
    expect(authorizeFault("google", "", back)).toContain("did not answer an address");
    expect(providerFault("microsoft", { status: 200, location: "", body: "AADSTS50011: the redirect URI" })).toContain("redirect URI");
    expect(providerFault("google", { status: 200, location: "", body: "Sign in" })).toBeNull();
  });

  it("a slow portal did not answer in time: never off, never set up wrongly", async () => {
    const slow = await checkOauth({ fetch: async () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); } });
    expect(slow.map((l) => l.state)).toEqual(Array(6).fill("no answer"));
    expect(slow.map((l) => l.says)).toEqual([...Array(3).fill("the portal did not answer in time"), ...Array(3).fill("the website did not answer in time")]);
    const gone = await checkOauth({ fetch: async () => { throw new Error("connect ECONNREFUSED"); } });
    expect(of(gone, "portal", "google")).toMatchObject({ state: "no answer", says: "the portal did not answer (connect ECONNREFUSED)" });
    // A portal that answers with an error is wrong, and says the number.
    const broken = await checkOauth({ fetch: async () => new Response('{"error":"internal error"}', { status: 500 }) });
    expect(of(broken, "portal", "google")).toMatchObject({ state: "wrong", says: expect.stringContaining("answered 500") });
    // A start that hangs after the list answered.
    const half = await checkOauth({ cloud: ORIGIN, site: SITE, fetch: async (url, init) => { if (init?.method === "POST") throw new DOMException("late", "TimeoutError"); return new URL(url).origin === ORIGIN ? new Response('{"providers":["google"]}') : site("/auth/pilot/google/start"); } });
    expect(of(half, "portal", "google")).toMatchObject({ state: "no answer", says: "the portal did not answer in time" });
  });

  it("prints no state, client id or secret, and says what it cannot see", async () => {
    const text = oauthReport(await run());
    expect(text).not.toMatch(/client-1|state=|code_challenge|secret-/);
    expect(text).toContain("a wrong client secret");
  });
});
