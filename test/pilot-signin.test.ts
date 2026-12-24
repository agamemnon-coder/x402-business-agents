// Sign in to fill in the pilot form (20 Dec 2026, the owner: "let people sign in with GitHub, Google and Microsoft so we
// have their details right away"): worker/src/pilotSignin.ts. The authorization code flow with PKCE (S256) and a signed,
// short-lived state cookie; the code exchanged server side; the id_token's issuer, audience, expiry and nonce checked
// (Google, Microsoft), GitHub's primary e-mail only when verified; no token stored or logged; only the name, the e-mail
// and the provider's name kept with the request. A provider without its Worker secrets is not offered. The providers are
// fakes here: no network.
import Database from "better-sqlite3";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { sqlOver } from "./support/trySign.js";
import { FLOW_COOKIE, FLOW_TTL_MS, GITHUB_API, IDENTITY_COOKIE, PROVIDERS, SIGNIN_DONE, SIGNIN_FAILED, configuredProviders, pilotSigninResponse, signinTicketCheck, type SigninDeps } from "../worker/src/pilotSignin.js";
import { PilotDesk } from "../worker/src/pilotDesk.js";
import { PILOT_REQUESTS_ADMIN_PATH, PILOT_REQUEST_PATH, PILOT_SIGNIN_PATH, PORTAL_ORIGIN, SIGNIN_PROVIDERS, pilotNoticeWords, signinCallbackPath, signinStartPath, type SigninProvider } from "../src/business/pilotRequest.js";
import { PILOT_JS, PILOT_LEAD, PILOT_SIGNIN_NOTE, PILOT_TITLE, SIGNIN_MARK_TTL_MS } from "../src/redesign/business.js";
import { BUSINESS_PAGE } from "../src/servers/dashboard.js";

const ORIGIN = "https://purseragent.com";
const SECRET = "relay-token-for-tests";
const T0 = Date.parse("2026-12-20T10:00:00Z");
const ENV: Record<string, string> = {
  OAUTH_GITHUB_CLIENT_ID: "Ov23liTESTCLIENT", OAUTH_GITHUB_CLIENT_SECRET: "gh-client-secret-for-tests",
  OAUTH_GOOGLE_CLIENT_ID: "1234-test.apps.googleusercontent.com", OAUTH_GOOGLE_CLIENT_SECRET: "google-client-secret-for-tests",
  OAUTH_MICROSOFT_CLIENT_ID: "11111111-2222-3333-4444-555555555555", OAUTH_MICROSOFT_CLIENT_SECRET: "ms-client-secret-for-tests",
};
const TID = "9188040d-6c67-4c5b-b112-36a304b66dad";
const ACCESS = "provider-access-token-NEVER-KEEP", REFRESH = "provider-refresh-token-NEVER-KEEP";

const b64u = (s: string) => Buffer.from(s).toString("base64url");
const idToken = (claims: Record<string, unknown>) => `${b64u(JSON.stringify({ alg: "RS256", kid: "k" }))}.${b64u(JSON.stringify(claims))}.c2lnbmF0dXJl`;
const sha256b64u = async (s: string) => Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))).toString("base64url");

interface Fake { calls: { url: string; body: string; auth: string | null }[]; challenge: string; nonce: string }
/**
 * The three providers, faked: the token endpoint checks the PKCE verifier against the challenge the start sent, the
 * client secret and the redirect URI; then answers as the provider would, changed by `claims` / `github`.
 */
function providers(o: { claims?: (p: SigninProvider, nonce: string, base: Record<string, unknown>) => Record<string, unknown>; emails?: { email: string; primary: boolean; verified: boolean }[]; tokenStatus?: number } = {}) {
  const f: Fake = { calls: [], challenge: "", nonce: "" };
  const fetch: SigninDeps["fetch"] = async (url, init) => {
    const body = typeof init.body === "string" ? init.body : "";
    const auth = new Headers(init.headers).get("authorization");
    f.calls.push({ url, body, auth });
    const p = (Object.keys(PROVIDERS) as SigninProvider[]).find((k) => PROVIDERS[k].token === url);
    if (p) {
      const q = new URLSearchParams(body);
      if (o.tokenStatus) return Response.json({ error: "invalid_grant" }, { status: o.tokenStatus });
      const okPkce = (await sha256b64u(q.get("code_verifier") ?? "")) === f.challenge;
      const okClient = q.get("client_id") === ENV[PROVIDERS[p].env.id] && q.get("client_secret") === ENV[PROVIDERS[p].env.key];
      const okRedirect = q.get("redirect_uri") === `${ORIGIN}${signinCallbackPath(p)}` && q.get("grant_type") === "authorization_code" && q.get("code") === "the-code/1";
      if (!okPkce || !okClient || !okRedirect) return Response.json({ error: "invalid_grant" }, { status: 400 });
      if (p === "github") return Response.json({ access_token: ACCESS, token_type: "bearer", scope: "read:user,user:email" });
      const now = Math.floor(T0 / 1000);
      const base = p === "google"
        ? { iss: "https://accounts.google.com", aud: ENV.OAUTH_GOOGLE_CLIENT_ID, azp: ENV.OAUTH_GOOGLE_CLIENT_ID, sub: "1", email: "Ada@Northwind.example", email_verified: true, name: "Ada Jansen", iat: now, exp: now + 3600, nonce: f.nonce }
        : { iss: `https://login.microsoftonline.com/${TID}/v2.0`, aud: ENV.OAUTH_MICROSOFT_CLIENT_ID, tid: TID, sub: "1", email: "ada@northwind.example", name: "Ada Jansen", iat: now, exp: now + 3600, nonce: f.nonce };
      return Response.json({ access_token: ACCESS, refresh_token: REFRESH, id_token: idToken(o.claims ? o.claims(p, f.nonce, base) : base), token_type: "Bearer" });
    }
    if (auth !== `Bearer ${ACCESS}`) return new Response("", { status: 401 });
    if (url === `${GITHUB_API}/user`) return Response.json({ login: "ada", name: "Ada Jansen", id: 1 });
    if (url === `${GITHUB_API}/user/emails`) return Response.json(o.emails ?? [{ email: "ada@personal.example", primary: false, verified: true }, { email: "Ada@Northwind.example", primary: true, verified: true }]);
    return new Response("", { status: 404 });
  };
  return { f, fetch };
}

/** One world: the handler over a fake set of providers, its log lines, and a clock. */
function world(o: Parameters<typeof providers>[0] = {}, env: Record<string, string> = ENV) {
  const { f, fetch } = providers(o);
  const logs: Record<string, unknown>[] = [];
  let now = T0;
  const deps: SigninDeps = { secret: SECRET, fetch, now: () => now, log: (l) => logs.push(l) };
  const ask = (path: string, cookie = "") => pilotSigninResponse(new Request(`${ORIGIN}${path}`, { headers: cookie ? { cookie } : {} }), env, deps);
  const askWith = (path: string, headers: Record<string, string>) => pilotSigninResponse(new Request(`${ORIGIN}${path}`, { headers }), env, deps);
  return { f, logs, ask, askWith, later: (ms: number) => { now += ms; } };
}
const cookieOf = (res: Response, name: string): string | null => {
  for (const c of res.headers.getSetCookie()) if (c.startsWith(`${name}=`)) return c.slice(name.length + 1).split(";")[0]!;
  return null;
};

/** Starts a sign-in; the fake provider learns the challenge and the nonce from the authorization URL, as a real one does. */
async function start(w: ReturnType<typeof world>, p: SigninProvider) {
  const res = (await w.ask(signinStartPath(p)))!;
  const to = new URL(res.headers.get("location")!);
  w.f.challenge = to.searchParams.get("code_challenge") ?? "";
  w.f.nonce = to.searchParams.get("nonce") ?? "";
  return { res, to, state: to.searchParams.get("state")!, flow: cookieOf(res, FLOW_COOKIE)! };
}
async function signIn(w: ReturnType<typeof world>, p: SigninProvider, change: (s: { state: string; flow: string }) => { state: string; flow: string } = (s) => s) {
  const s = change(await start(w, p));
  return (await w.ask(`${signinCallbackPath(p)}?code=${encodeURIComponent("the-code/1")}&state=${encodeURIComponent(s.state)}`, `${FLOW_COOKIE}=${s.flow}`))!;
}

describe("starting a sign-in", () => {
  it("offers only the providers whose client id and secret are both set; a missing binding hides the button and 404s its paths", async () => {
    expect(configuredProviders(ENV)).toEqual(["github", "google", "microsoft"]);
    const onlyGoogle = { OAUTH_GOOGLE_CLIENT_ID: ENV.OAUTH_GOOGLE_CLIENT_ID!, OAUTH_GOOGLE_CLIENT_SECRET: ENV.OAUTH_GOOGLE_CLIENT_SECRET!, OAUTH_GITHUB_CLIENT_ID: ENV.OAUTH_GITHUB_CLIENT_ID! };
    expect(configuredProviders(onlyGoogle)).toEqual(["google"]);
    expect(configuredProviders({})).toEqual([]);
    const w = world({}, onlyGoogle);
    expect(await (await w.ask(PILOT_SIGNIN_PATH))!.json()).toEqual({ providers: ["google"], profile: null });
    for (const p of ["github", "microsoft"] as const) {
      expect((await w.ask(signinStartPath(p)))!.status).toBe(404);
      expect((await w.ask(signinCallbackPath(p)))!.status).toBe(404);
    }
    expect((await w.ask("/auth/pilot/facebook/start"))!.status).toBe(404);
    // Not one of its paths: someone else's answer.
    expect(await w.ask("/business")).toBeNull();
    // With none set, the page is today's form: the buttons are drawn hidden and stay so (the script below).
    expect(await (await world({}, {}).ask(PILOT_SIGNIN_PATH))!.json()).toEqual({ providers: [], profile: null });
  });

  it("redirects to the provider with the code flow, S256 PKCE, a state and (OIDC) a nonce, held in a signed, short-lived cookie", async () => {
    const w = world();
    for (const p of SIGNIN_PROVIDERS) {
      const { res, to, flow } = await start(w, p);
      expect(res.status).toBe(302);
      expect(`${to.origin}${to.pathname}`).toBe(PROVIDERS[p].authorize);
      expect(to.searchParams.get("client_id")).toBe(ENV[PROVIDERS[p].env.id]);
      expect(to.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/auth/pilot/${p}/callback`);
      expect(to.searchParams.get("response_type")).toBe("code");
      expect(to.searchParams.get("scope")).toBe({ github: "read:user user:email", google: "openid email profile", microsoft: "openid email profile" }[p]);
      expect(to.searchParams.get("code_challenge_method")).toBe("S256");
      expect(to.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(to.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(to.searchParams.has("nonce")).toBe(p !== "github");
      // Never the client secret, never the verifier, in the URL.
      expect(to.toString()).not.toContain(ENV[PROVIDERS[p].env.key]!);
      const set = res.headers.getSetCookie().find((c) => c.startsWith(FLOW_COOKIE))!;
      expect(set).toMatch(/^__Host-pilot_oauth=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+; Path=\/; Max-Age=600; HttpOnly; Secure; SameSite=Lax$/);
      expect(flow.length).toBeGreaterThan(40);
    }
    // A fresh state and verifier each time.
    const [a, b] = [await start(w, "google"), await start(w, "google")];
    expect(a.state).not.toBe(b.state);
    expect(a.to.searchParams.get("code_challenge")).not.toBe(b.to.searchParams.get("code_challenge"));
  });
});

describe("a sign-in only this site's page can start (Fetch Metadata)", () => {
  const ask = (w: ReturnType<typeof world>, path: string, site: string | null, cookie = "") =>
    w.askWith(path, { ...(site ? { "sec-fetch-site": site } : {}), ...(cookie ? { cookie } : {}) });

  it("refuses a start another site opened (cross-site, same-site): back to the form, no flow cookie, no provider URL, one word in the log", async () => {
    for (const site of ["cross-site", "same-site"]) {
      const w = world();
      const res = (await ask(w, signinStartPath("github"), site))!;
      expect([res.status, res.headers.get("location")], site).toEqual([302, SIGNIN_FAILED]);
      expect(cookieOf(res, FLOW_COOKIE), site).toBeNull();
      expect(w.logs, site).toEqual([{ level: "warn", event: "pilot_signin", provider: "github", ok: false, fault: "cross-site" }]);
      expect(w.f.calls, site).toEqual([]);
    }
  });

  it("starts from Purser Cloud's own Sign up, and from no other host that only looks like it", async () => {
    const from = (path: string, site: string, referer?: string, env?: Record<string, string>) => world({}, env).askWith(path, { "sec-fetch-site": site, ...(referer === undefined ? {} : { referer }) });
    for (const referer of [PORTAL_ORIGIN, `${PORTAL_ORIGIN}/`]) {
      const res = (await from(signinStartPath("google"), "same-site", referer))!;
      expect(new URL(res.headers.get("location")!).origin, referer).toBe("https://accounts.google.com");
      expect(cookieOf(res, FLOW_COOKIE), referer).not.toBeNull();
    }
    for (const [site, referer] of [["same-site", undefined], ["same-site", ""], ["same-site", "null"], ["same-site", "https://evil.purseragent.com/"], ["same-site", "https://app.purseragent.com.evil.example/"],
      ["same-site", "http://app.purseragent.com/"], ["same-site", "https://app.purseragent.com:8443/"], ["cross-site", `${PORTAL_ORIGIN}/`]] as const) {
      const res = (await from(signinStartPath("google"), site, referer))!;
      expect(res.headers.get("location"), `${site} ${referer}`).toBe(SIGNIN_FAILED);
      expect(cookieOf(res, FLOW_COOKIE), `${site} ${referer}`).toBeNull();
    }
    // The name and e-mail never go to the portal: they are this site's own page's alone.
    const w = world(), done = await signIn(w, "google");
    const r = (await w.askWith(PILOT_SIGNIN_PATH, { "sec-fetch-site": "same-site", referer: `${PORTAL_ORIGIN}/`, cookie: `${IDENTITY_COOKIE}=${cookieOf(done, IDENTITY_COOKIE)}` }))!;
    expect(((await r.json()) as { profile: unknown }).profile).toBeNull();
    // A provider this site has not set up: the form itself for someone from the portal, 404 for anyone else.
    expect((await from(signinStartPath("google"), "same-site", `${PORTAL_ORIGIN}/`, {}))!.headers.get("location")).toBe(SIGNIN_DONE);
    expect((await from(signinStartPath("google"), "same-site", "https://evil.purseragent.com/", {}))!.status).toBe(404);
  });

  it("starts from this site's own page, a typed address, or a browser that sends no Fetch Metadata", async () => {
    for (const site of ["same-origin", "none", null]) {
      const res = (await ask(world(), signinStartPath("google"), site))!;
      expect(new URL(res.headers.get("location")!).origin, String(site)).toBe("https://accounts.google.com");
      expect(cookieOf(res, FLOW_COOKIE), String(site)).not.toBeNull();
    }
  });

  it("hands the name, e-mail and ticket only to the page's own same-origin fetch: another site's request leaves the cookie unread", async () => {
    const w = world();
    const done = await signIn(w, "google");
    const id = `${IDENTITY_COOKIE}=${cookieOf(done, IDENTITY_COOKIE)}`;
    for (const site of ["cross-site", "same-site", "none"]) {
      const r = (await ask(w, PILOT_SIGNIN_PATH, site, id))!;
      expect(await r.json(), site).toEqual({ providers: SIGNIN_PROVIDERS, profile: null });
      expect(r.headers.getSetCookie(), site).toEqual([]);
    }
    const mine = (await ask(w, PILOT_SIGNIN_PATH, "same-origin", id))!;
    expect(((await mine.json()) as { profile: { email: string } }).profile.email).toBe("ada@northwind.example");
  });

  it("the callback comes from the provider (cross-site) and is checked by its state against this browser's flow cookie", async () => {
    const w = world();
    // Another browser's own sign-in, then this browser's (the fake provider keeps the last challenge, as for one flow).
    const other = await start(w, "github");
    const s = await start(w, "github");
    const cb = `${signinCallbackPath("github")}?code=${encodeURIComponent("the-code/1")}&state=${encodeURIComponent(s.state)}`;
    // Another browser (no flow cookie, or its own) with this code and state: refused before any exchange.
    for (const cookie of ["", `${FLOW_COOKIE}=${other.flow}`]) {
      const r = (await ask(w, cb, "cross-site", cookie))!;
      expect(r.headers.get("location"), cookie).toBe(SIGNIN_FAILED);
    }
    expect(w.f.calls).toEqual([]);
    const ok = (await ask(w, cb, "cross-site", `${FLOW_COOKIE}=${s.flow}`))!;
    expect(ok.headers.get("location")).toBe(SIGNIN_DONE);
  });
});

describe("finishing a sign-in", () => {
  it("Google: exchanges the code with the verifier, checks the id_token, and hands the page the name and e-mail once", async () => {
    const w = world();
    const res = await signIn(w, "google");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(SIGNIN_DONE);
    // The flow's cookie cleared; the identity's set, short-lived.
    expect(res.headers.getSetCookie()).toContain(`${FLOW_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`);
    const id = cookieOf(res, IDENTITY_COOKIE)!;
    expect(res.headers.getSetCookie().find((c) => c.startsWith(IDENTITY_COOKIE))).toMatch(/Max-Age=600; HttpOnly; Secure; SameSite=Lax$/);
    // The code went to the token endpoint, server side, with the verifier (the fake checked it against the challenge).
    expect(w.f.calls.map((c) => c.url)).toEqual([PROVIDERS.google.token]);
    const me = (await w.ask(PILOT_SIGNIN_PATH, `${IDENTITY_COOKIE}=${id}`))!;
    const body = (await me.json()) as { providers: string[]; profile: { provider: string; name: string; email: string; ticket: string } };
    expect(body.profile).toMatchObject({ provider: "google", name: "Ada Jansen", email: "ada@northwind.example" });
    expect(body.profile.ticket).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    // Read once: the answer clears the cookie.
    expect(me.headers.getSetCookie()).toEqual([`${IDENTITY_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`]);
    expect(w.logs).toEqual([{ level: "info", event: "pilot_signin", provider: "google", ok: true }]);
  });

  it("Microsoft (common tenant): the issuer must name the token's own tenant", async () => {
    expect((await signIn(world(), "microsoft")).headers.get("location")).toBe(SIGNIN_DONE);
    const other = world({ claims: (_p, _n, b) => ({ ...b, iss: "https://login.microsoftonline.com/00000000-0000-0000-0000-000000000000/v2.0" }) });
    expect((await signIn(other, "microsoft")).headers.get("location")).toBe(SIGNIN_FAILED);
    expect(other.logs.at(-1)).toMatchObject({ ok: false, fault: "issuer" });
    // An e-mail Microsoft says is not verified is refused.
    const unverified = world({ claims: (_p, _n, b) => ({ ...b, email_verified: false }) });
    expect((await signIn(unverified, "microsoft")).headers.get("location")).toBe(SIGNIN_FAILED);
  });

  it("GitHub: the primary e-mail, and only a verified one, from /user/emails", async () => {
    const w = world();
    const res = await signIn(w, "github");
    expect(res.headers.get("location")).toBe(SIGNIN_DONE);
    expect(w.f.calls.map((c) => c.url)).toEqual([PROVIDERS.github.token, `${GITHUB_API}/user`, `${GITHUB_API}/user/emails`]);
    const me = (await (await w.ask(PILOT_SIGNIN_PATH, `${IDENTITY_COOKIE}=${cookieOf(res, IDENTITY_COOKIE)}`))!.json()) as { profile: { email: string; name: string } };
    expect(me.profile).toMatchObject({ email: "ada@northwind.example", name: "Ada Jansen" });
    const unverified = world({ emails: [{ email: "ada@northwind.example", primary: true, verified: false }, { email: "x@verified.example", primary: false, verified: true }] });
    const r2 = await signIn(unverified, "github");
    expect([r2.headers.get("location"), cookieOf(r2, IDENTITY_COOKIE)]).toEqual([SIGNIN_FAILED, null]);
    expect(unverified.logs.at(-1)).toEqual({ level: "warn", event: "pilot_signin", provider: "github", ok: false, fault: "unverified" });
  });

  it("refuses a tampered, missing, expired or other provider's state before any code is exchanged", async () => {
    const cases: [string, (s: { state: string; flow: string }) => { state: string; flow: string }, number?][] = [
      ["another state", (s) => ({ ...s, state: `${s.state.slice(0, -1)}${s.state.endsWith("A") ? "B" : "A"}` })],
      ["no cookie", (s) => ({ ...s, flow: "" })],
      ["a changed cookie", (s) => ({ ...s, flow: `${s.flow.slice(0, 10)}${s.flow[10] === "x" ? "y" : "x"}${s.flow.slice(11)}` })],
      ["a cookie signed with another key", (s) => ({ ...s, flow: `${s.flow.split(".")[0]}.${b64u("forged-mac-forged-mac-forged-mac")}` })],
    ];
    for (const [what, change] of cases) {
      const w = world();
      const res = await signIn(w, "google", change);
      expect({ what, to: res.headers.get("location"), id: cookieOf(res, IDENTITY_COOKIE), calls: w.f.calls.length }).toEqual({ what, to: SIGNIN_FAILED, id: null, calls: 0 });
      expect(w.logs).toEqual([{ level: "warn", event: "pilot_signin", provider: "google", ok: false, fault: "state" }]);
    }
    // Expired: eleven minutes after the start.
    const late = world();
    const s = await start(late, "google");
    late.later(11 * 60_000);
    const res = (await late.ask(`${signinCallbackPath("google")}?code=the-code%2F1&state=${s.state}`, `${FLOW_COOKIE}=${s.flow}`))!;
    expect([res.headers.get("location"), late.f.calls.length]).toEqual([SIGNIN_FAILED, 0]);
    // Google's flow cookie on Microsoft's callback.
    const cross = world();
    const g = await start(cross, "google");
    const r = (await cross.ask(`${signinCallbackPath("microsoft")}?code=the-code%2F1&state=${g.state}`, `${FLOW_COOKIE}=${g.flow}`))!;
    expect([r.headers.get("location"), cross.f.calls.length]).toEqual([SIGNIN_FAILED, 0]);
    // The person said no at the provider: back to the form, nothing exchanged.
    const no = world();
    const n = await start(no, "github");
    const d = (await no.ask(`${signinCallbackPath("github")}?error=access_denied&state=${n.state}`, `${FLOW_COOKIE}=${n.flow}`))!;
    expect([d.headers.get("location"), no.f.calls.length]).toEqual([SIGNIN_DONE, 0]);
  });

  it("refuses an id_token of the wrong issuer, audience or nonce, an expired one, and an unverified Google e-mail", async () => {
    const now = Math.floor(T0 / 1000);
    const bad: [string, (b: Record<string, unknown>) => Record<string, unknown>][] = [
      ["issuer", (b) => ({ ...b, iss: "https://accounts.evil.example" })],
      ["audience", (b) => ({ ...b, aud: "someone-else.apps.googleusercontent.com", azp: "someone-else.apps.googleusercontent.com" })],
      ["audience", (b) => ({ ...b, aud: [ENV.OAUTH_GOOGLE_CLIENT_ID, "other"], azp: "other" })],
      ["expired", (b) => ({ ...b, iat: now - 7200, exp: now - 3600 })],
      ["expired", (b) => ({ ...b, iat: now + 3600, exp: now + 7200 })],
      ["nonce", (b) => ({ ...b, nonce: "another-nonce-another-nonce" })],
      ["nonce", (b) => { const { nonce: _n, ...rest } = b; return rest; }],
      ["unverified", (b) => ({ ...b, email_verified: false })],
      ["unverified", (b) => { const { email_verified: _v, ...rest } = b; return rest; }],
      ["email", (b) => ({ ...b, email: "not an address" })],
    ];
    for (const [fault, change] of bad) {
      const w = world({ claims: (_p, _n, b) => change(b) });
      const res = await signIn(w, "google");
      expect({ fault, to: res.headers.get("location"), id: cookieOf(res, IDENTITY_COOKIE) }).toEqual({ fault, to: SIGNIN_FAILED, id: null });
      expect(w.logs).toEqual([{ level: "warn", event: "pilot_signin", provider: "google", ok: false, fault }]);
    }
    // The token endpoint refusing the code (a wrong verifier looks like this) is refused too.
    const w = world({ tokenStatus: 400 });
    expect((await signIn(w, "google")).headers.get("location")).toBe(SIGNIN_FAILED);
    expect(w.logs.at(-1)).toMatchObject({ fault: "exchange" });
  });

  it("keeps no token: none in a log line, a cookie, a redirect or the page's answer", async () => {
    for (const p of SIGNIN_PROVIDERS) {
      const w = world();
      const res = await signIn(w, p);
      const me = (await w.ask(PILOT_SIGNIN_PATH, `${IDENTITY_COOKIE}=${cookieOf(res, IDENTITY_COOKIE)}`))!;
      const meBody = await me.text();
      // The identity cookie's own contents: the provider, the name, the e-mail, the account's fixed id at the provider (the
      // trial's only notion of who someone is, since 21 Dec 2026) and its time; nothing more, and never a token.
      const id = JSON.parse(Buffer.from(cookieOf(res, IDENTITY_COOKIE)!.split(".")[0]!, "base64url").toString()) as Record<string, unknown>;
      expect(Object.keys(id).filter((k) => k !== "sid").sort()).toEqual(["email", "exp", "k", "name", "p"]);
      if ("sid" in id) expect(id.sid).toMatch(/^[A-Za-z0-9:_.-]{1,200}$/);
      const everything = [JSON.stringify(w.logs), ...res.headers.getSetCookie(), res.headers.get("location") ?? "", meBody, ...me.headers.getSetCookie(), Buffer.from(cookieOf(res, IDENTITY_COOKIE)!.split(".")[0]!, "base64url").toString()].join("\n");
      for (const secret of [ACCESS, REFRESH, "the-code/1", ENV[PROVIDERS[p].env.key]!, "c2lnbmF0dXJl", SECRET]) expect({ p, secret, found: everything.includes(secret) }).toEqual({ p, secret, found: false });
    }
  });
});

describe("the request keeps the provider's name, and nothing else of the sign-in", () => {
  async function desk() {
    const db = new Database(":memory:");
    const logs: Record<string, unknown>[] = [];
    const told: string[] = [];
    const d = new PilotDesk(sqlOver(db), { adminToken: SECRET, now: () => new Date(T0), log: (l) => logs.push(l), signin: signinTicketCheck(SECRET), notify: async (_n, mail) => { told.push(mail!.text); return [{ channel: "ntfy", ok: true, status: 200, error: null }]; } });
    let ip = 0;
    const post = (body: Record<string, unknown>) => d.fetch(new Request(`${ORIGIN}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN, "cf-connecting-ip": `198.51.100.${++ip}` }, body: JSON.stringify(body) }));
    const list = async () => ((await (await d.fetch(new Request(`${ORIGIN}${PILOT_REQUESTS_ADMIN_PATH}`, { headers: { authorization: `Bearer ${SECRET}`, "cf-connecting-ip": "192.0.2.1" } }))).json()) as { requests: Record<string, unknown>[] });
    return { db, logs, told, post, list };
  }
  async function ticketFor(p: SigninProvider) {
    const w = world();
    const res = await signIn(w, p);
    return ((await (await w.ask(PILOT_SIGNIN_PATH, `${IDENTITY_COOKIE}=${cookieOf(res, IDENTITY_COOKIE)}`))!.json()) as { profile: { ticket: string } }).profile.ticket;
  }

  it("notes the provider when the ticket is good and names the e-mail sent; never the ticket or a token", async () => {
    const k = await desk();
    const ticket = await ticketFor("microsoft");
    expect((await k.post({ name: "Ada Jansen", email: "ada@northwind.example", signin: ticket })).status).toBe(201);
    const [row] = (await k.list()).requests;
    expect(row).toMatchObject({ name: "Ada Jansen", email: "ada@northwind.example", signed_in_with: "microsoft" });
    expect(k.db.prepare("SELECT * FROM pilot_signin").all()).toEqual([{ ref: row!.reference, provider: "microsoft" }]);
    expect(k.told[0]).toContain("Signed in with: Microsoft");
    const dump = JSON.stringify(Object.fromEntries((k.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => [t.name, k.db.prepare(`SELECT * FROM ${t.name}`).all()])));
    for (const s of [ticket, ACCESS, REFRESH]) expect(dump).not.toContain(s);
    expect(JSON.stringify(k.logs)).not.toContain(ticket);
  });

  it("drops the provider when the e-mail was changed, or the ticket is tampered with or old; the request is stored all the same", async () => {
    const ticket = await ticketFor("google");
    const [body, mac] = ticket.split(".");
    for (const [what, sent] of [
      ["another e-mail", { email: "someone@else.example", signin: ticket }],
      ["a changed ticket", { email: "ada@northwind.example", signin: `${b64u(JSON.stringify({ k: "ticket", p: "google", email: "someone@else.example", exp: T0 + 1e9 }))}.${mac}` }],
      ["a ticket with a byte added", { email: "ada@northwind.example", signin: `${body}x.${mac}` }],
      ["nonsense", { email: "ada@northwind.example", signin: "not-a-ticket" }],
    ] as const) {
      const k = await desk();
      expect({ what, status: (await k.post({ name: "Ada Jansen", ...sent })).status }).toEqual({ what, status: 201 });
      expect({ what, via: (await k.list()).requests[0]!.signed_in_with }).toEqual({ what, via: undefined });
      expect(k.db.prepare("SELECT * FROM pilot_signin").all()).toEqual([]);
    }
    // An hour and more later, the ticket no longer holds.
    const old = await signinTicketCheck(SECRET)(ticket, "ada@northwind.example", T0 + 61 * 60_000);
    expect(old).toBeNull();
    expect(await signinTicketCheck(SECRET)(ticket, "ADA@northwind.example ", T0)).toBe("google");
    expect(await signinTicketCheck("another-relay-token")(ticket, "ada@northwind.example", T0)).toBeNull();
  });

  it("says the provider in the owner's notice only when there is one", () => {
    expect(pilotNoticeWords("PR-ABCDEFGHJK", { name: "Ada", email: "a@b.example" }, "2026-12-20T10:00:00.000Z").text).not.toContain("Signed in");
    expect(pilotNoticeWords("PR-ABCDEFGHJK", { name: "Ada", email: "a@b.example", signedInWith: "github" }, "2026-12-20T10:00:00.000Z").text).toContain("Signed in with: GitHub");
  });
});

describe("the form's sign-in buttons (src/redesign/business.ts)", () => {
  const pop = /<div class="bzr" id="pilot" popover role="dialog" aria-labelledby="bzf-h">[\s\S]*?<form/.exec(BUSINESS_PAGE)![0];

  it("has a title, one line, and a hidden button per provider, then 'or'; nothing shows until the Worker names a provider", () => {
    expect(pop).toContain(`<h2 id="bzf-h">${PILOT_TITLE}</h2><p class="pr-lead">${PILOT_LEAD}</p>`);
    expect(PILOT_LEAD).toBe("Free 30-day pilot. Test money only.");
    expect(pop).toContain('<div class="pr-sso" id="pilot-sso" hidden>');
    for (const [p, label] of [["github", "GitHub"], ["google", "Google"], ["microsoft", "Microsoft"]] as const) {
      expect(pop).toMatch(new RegExp(`<a id="pilot-${p}" href="${signinStartPath(p)}" hidden><svg[^>]*aria-hidden="true">[\\s\\S]*?</svg>Continue with ${label}</a>`));
    }
    // 22 Dec 2026 (the pilot pass): "Continue with e-mail", which opens the name and e-mail fields (src/redesign/pilotPass.ts).
    expect(pop).toMatch(/<button class="pr-or" type="button" id="pilot-mail" aria-expanded="false" aria-controls="pilot-form"><svg[\s\S]*?<\/svg>Continue with e-mail<\/button>/);
  });

  /** The page's script over stand-in elements: what it shows for the Worker's answer to the sign-in path. */
  /** `marker`: what this tab's sessionStorage holds for the sign-in (the click on a provider's button writes it); null: nothing. */
  async function run(answer: unknown, valid = true, marker: string | null | "auto" = "auto") {
    const el = (o: Record<string, unknown> = {}) => ({ hidden: true, textContent: "", value: "", ...o });
    const els: Record<string, ReturnType<typeof el>> = { "pilot-sso": el(), "pilot-github": el(), "pilot-google": el(), "pilot-microsoft": el(), "pilot-who": el(), "pilot-who-t": el(), "pilot-status": el() };
    const fields: Record<string, ReturnType<typeof el>> = { name: el(), email: el(), signin: el(), idempotency_key: el() };
    const sent: string[] = [];
    const form = { elements: { namedItem: (n: string) => fields[n] ?? null }, querySelector: () => ({ disabled: false }), classList: { add: () => undefined }, addEventListener: () => undefined,
      checkValidity: () => valid, requestSubmit: () => { sent.push(fields.email!.value); } };
    const asked: string[] = [];
    const store = new Map<string, string>();
    const provider = (answer as { profile?: { provider?: string } | null } | null)?.profile?.provider;
    const m = marker === "auto" ? (provider ? `${provider} ${Date.now() - 1000}` : null) : marker;
    if (m !== null) store.set("purser.pilot-signin", m);
    const sandbox: Record<string, unknown> = {
      sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
      Date, Number, isFinite,
      document: { getElementById: (id: string) => (id === "pilot-form" ? form : els[id] ?? null) },
      String, JSON, Array, Uint8Array, TextEncoder, setTimeout, location: { search: "" },
      crypto: { subtle: globalThis.crypto.subtle, getRandomValues: (a: Uint8Array) => a },
      fetch: (url: string) => { asked.push(url); return Promise.resolve({ ok: true, json: async () => (url === PILOT_SIGNIN_PATH ? answer : { challenge: null }) }); },
    };
    sandbox.globalThis = sandbox;
    runInNewContext(PILOT_JS, sandbox);
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    return { els, fields, asked, sent, store };
  }

  it("shows only the providers the Worker names; none named, the form is today's", async () => {
    const one = await run({ providers: ["google", "facebook"], profile: null });
    expect(one.asked).toContain(PILOT_SIGNIN_PATH);
    expect([one.els["pilot-sso"]!.hidden, one.els["pilot-github"]!.hidden, one.els["pilot-google"]!.hidden, one.els["pilot-microsoft"]!.hidden]).toEqual([false, true, false, true]);
    const none = await run({ providers: [], profile: null });
    expect([none.els["pilot-sso"]!.hidden, none.els["pilot-github"]!.hidden]).toEqual([true, true]);
  });

  it("fills in the name and e-mail the provider gave, as text, with the ticket in the hidden field", async () => {
    const r = await run({ providers: ["github"], profile: { provider: "github", name: "<b>Ada</b>", email: "ada@northwind.example", ticket: "t.k" } });
    expect([r.fields.name!.value, r.fields.email!.value, r.fields.signin!.value]).toEqual(["<b>Ada</b>", "ada@northwind.example", "t.k"]);
    expect([r.els["pilot-who"]!.hidden, r.els["pilot-who-t"]!.textContent, r.els["pilot-sso"]!.hidden]).toEqual([false, "Signed in with GitHub", true]);
    // A provider the page does not know is ignored.
    const odd = await run({ providers: [], profile: { provider: "evil", name: "x", email: "x@y.example", ticket: "t" } });
    expect([odd.fields.email!.value, odd.els["pilot-who"]!.hidden]).toEqual(["", true]);
  });

  it("sends the request by itself after a sign-in, once, when the fields pass the browser's checks", async () => {
    const r = await run({ providers: ["google"], profile: { provider: "google", name: "Ada", email: "ada@northwind.example", ticket: "t.k" } });
    expect(r.sent).toEqual(["ada@northwind.example"]);
  });

  it("does not send by itself without a sign-in, for an unknown provider, or when a field fails the browser's checks", async () => {
    expect((await run({ providers: ["google"], profile: null })).sent).toEqual([]);
    expect((await run({ providers: [], profile: { provider: "evil", name: "x", email: "x@y.example", ticket: "t" } })).sent).toEqual([]);
    const bad = await run({ providers: ["github"], profile: { provider: "github", name: "", email: "ada@northwind.example", ticket: "t.k" } }, false);
    expect(bad.sent).toEqual([]);
    expect(bad.els["pilot-who"]!.hidden).toBe(false);
  });

  it("does not send by itself for a sign-in this tab did not start (another site opened it): the fields are filled, the person presses Send", async () => {
    const answer = { providers: ["github"], profile: { provider: "github", name: "Ada", email: "ada@northwind.example", ticket: "t.k" } };
    const none = await run(answer, true, null);
    expect(none.sent).toEqual([]);
    expect([none.fields.email!.value, none.fields.signin!.value, none.els["pilot-who"]!.hidden]).toEqual(["ada@northwind.example", "t.k", false]);
    // Another provider's marker, one past the sign-in's ten minutes, one from the future, or a malformed one: not sent.
    for (const mk of [`google ${Date.now() - 1000}`, `github ${Date.now() - SIGNIN_MARK_TTL_MS - 1}`, `github ${Date.now() + 60_000}`, "github", "github x", ""]) {
      expect((await run(answer, true, mk)).sent, mk).toEqual([]);
    }
    // The marker is read once: the same tab's next load (the identity cookie is read once too) sends nothing again.
    const once = await run(answer);
    expect(once.sent).toEqual(["ada@northwind.example"]);
    expect(once.store.size).toBe(0);
    expect(SIGNIN_MARK_TTL_MS).toBe(FLOW_TTL_MS);
  });

  it("says before the buttons that signing in sends the request, name and e-mail only", () => {
    expect(pop).toContain(`<p class="pr-sso-note">${PILOT_SIGNIN_NOTE}</p>`);
    expect(PILOT_SIGNIN_NOTE).toBe("Signing in sends your request: your name and e-mail only.");
  });
});
