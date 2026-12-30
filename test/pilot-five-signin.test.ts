// The trial's sign-in (21 Dec 2026; worker/src/pilotSignin.ts with ?to=pilot, src/business/pilotTicket.ts): a sign-in
// started from /pilot comes back to /pilot (an allow-listed return path, never a URL from the request), and the page's
// one read of /api/pilot-signin then carries the trial's ticket, which names the provider and a keyed hash of the
// verified e-mail, never the e-mail. Cancelled consent and an expired or wrong state go back to /pilot as well; none
// of them makes a ticket. Each provider faked: no network.
import { describe, expect, it } from "vitest";
import { FLOW_COOKIE, FLOW_TTL_MS, IDENTITY_COOKIE, PILOT_FIVE_DONE, PILOT_FIVE_FAILED, PROVIDERS, pilotSigninResponse, SIGNIN_DONE, type SigninDeps } from "../worker/src/pilotSignin.js";
import { PILOT_SIGNIN_PATH, SIGNIN_PROVIDERS, signinCallbackPath, signinStartPath, type SigninProvider } from "../src/business/pilotRequest.js";
import { identityHash, openPilotTicket } from "../src/business/pilotTicket.js";

const ORIGIN = "https://purseragent.com";
const T0 = Date.parse("2026-12-21T10:00:00Z");
const PILOT_TICKET_KEY = "pilot-ticket-key-for-tests-only-0123456789";
const ENV: Record<string, string> = {
  OAUTH_GITHUB_CLIENT_ID: "Ov23liTESTCLIENT", OAUTH_GITHUB_CLIENT_SECRET: "gh-client-secret-for-tests",
  OAUTH_GOOGLE_CLIENT_ID: "1234-test.apps.googleusercontent.com", OAUTH_GOOGLE_CLIENT_SECRET: "google-client-secret-for-tests",
  OAUTH_MICROSOFT_CLIENT_ID: "11111111-2222-3333-4444-555555555555", OAUTH_MICROSOFT_CLIENT_SECRET: "ms-client-secret-for-tests",
  PILOT_TICKET_KEY,
};
const TID = "9188040d-6c67-4c5b-b112-36a304b66dad";
const OID = "00000000-0000-0000-66f3-3332eca7ea81";
/** Each provider's fixed id for the account: Google's sub, Microsoft's tenant and object id, GitHub's numeric id. */
const SUBJECT: Record<SigninProvider, string> = { google: "108833419987654321", microsoft: `${TID}:${OID}`, github: "4242" };
const b64u = (s: string) => Buffer.from(s).toString("base64url");
const idToken = (claims: Record<string, unknown>) => `${b64u(JSON.stringify({ alg: "RS256" }))}.${b64u(JSON.stringify(claims))}.c2ln`;

function world(env: Record<string, string> = ENV, terms: SigninDeps["terms"] = null) {
  let nonce = "", now = T0;
  const fetch: SigninDeps["fetch"] = async (url) => {
    const p = (Object.keys(PROVIDERS) as SigninProvider[]).find((k) => PROVIDERS[k].token === url);
    const t = Math.floor(now / 1000);
    if (p === "github") return Response.json({ access_token: "gh-token-for-tests" });
    if (p === "google") return Response.json({ id_token: idToken({ iss: "https://accounts.google.com", aud: ENV.OAUTH_GOOGLE_CLIENT_ID, sub: "108833419987654321", email: "Ada@Northwind.example", email_verified: true, name: "Ada", iat: t, exp: t + 600, nonce }) });
    // Microsoft names an e-mail it has not verified (any tenant may name any address): the same as Google's here.
    if (p === "microsoft") return Response.json({ id_token: idToken({ iss: `https://login.microsoftonline.com/${TID}/v2.0`, aud: ENV.OAUTH_MICROSOFT_CLIENT_ID, tid: TID, oid: OID, sub: "pairwise-sub", email: "ada@northwind.example", name: "Ada", iat: t, exp: t + 600, nonce }) });
    if (url.endsWith("/user")) return Response.json({ login: "ada", name: "Ada", id: 4242 });
    if (url.endsWith("/user/emails")) return Response.json([{ email: "ada@northwind.example", primary: true, verified: true }]);
    return new Response("", { status: 404 });
  };
  const deps: SigninDeps = { secret: "relay-token-for-tests", fetch, now: () => now, log: () => {}, terms };
  const ask = async (path: string, headers: Record<string, string> = {}) => (await pilotSigninResponse(new Request(`${ORIGIN}${path}`, { headers }), env, deps))!;
  const cookie = (res: Response, name: string) => res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1).split(";")[0] ?? null;
  async function begin(p: SigninProvider, to = "?to=pilot") {
    const res = await ask(`${signinStartPath(p)}${to}`, { "sec-fetch-site": "same-origin" });
    const at = new URL(res.headers.get("location")!);
    nonce = at.searchParams.get("nonce") ?? "";
    return { res, state: at.searchParams.get("state")!, flow: cookie(res, FLOW_COOKIE)!, redirect: at.searchParams.get("redirect_uri") };
  }
  return { ask, cookie, begin, later: (ms: number) => { now += ms; } };
}

describe("a sign-in from /pilot", () => {
  it("the same e-mail at another provider is another account (money-path review, H1): Microsoft's unverified address opens nothing of Google's", async () => {
    const hashes: string[] = [];
    for (const p of ["google", "microsoft"] as const) {
      const w = world();
      const s = await w.begin(p);
      const back = await w.ask(`${signinCallbackPath(p)}?code=c0de&state=${s.state}`, { cookie: `${FLOW_COOKIE}=${s.flow}` });
      const read = await (await w.ask(PILOT_SIGNIN_PATH, { cookie: `${IDENTITY_COOKIE}=${w.cookie(back, IDENTITY_COOKIE)}`, "sec-fetch-site": "same-origin" })).json() as { profile: { email: string; pilot_ticket: string } };
      expect(read.profile.email).toBe("ada@northwind.example");
      hashes.push((await openPilotTicket(PILOT_TICKET_KEY, read.profile.pilot_ticket, T0))!.idh);
    }
    expect(hashes[0]).not.toBe(hashes[1]);
  });

  for (const p of SIGNIN_PROVIDERS) {
    it(`${p}: the code flow with PKCE to the right redirect_uri, back to /pilot, and a ticket for the account's fixed id, never the e-mail`, async () => {
      const w = world();
      const s = await w.begin(p);
      expect(s.res.status).toBe(302);
      expect(s.redirect).toBe(`${ORIGIN}/auth/pilot/${p}/callback`);
      expect(new URL(s.res.headers.get("location")!).searchParams.get("code_challenge_method")).toBe("S256");
      const back = await w.ask(`${signinCallbackPath(p)}?code=c0de&state=${s.state}`, { cookie: `${FLOW_COOKIE}=${s.flow}` });
      expect(back.status).toBe(302);
      expect(back.headers.get("location")).toBe(PILOT_FIVE_DONE);
      const id = w.cookie(back, IDENTITY_COOKIE)!;
      const read = await w.ask(PILOT_SIGNIN_PATH, { cookie: `${IDENTITY_COOKIE}=${id}`, "sec-fetch-site": "same-origin" });
      const body = await read.json() as { profile: { pilot_ticket: string } };
      const t = await openPilotTicket(PILOT_TICKET_KEY, body.profile.pilot_ticket, T0);
      expect(t).toMatchObject({ p, idh: await identityHash(PILOT_TICKET_KEY, p, SUBJECT[p]) });
      // These fields and no more: nothing of who it is but the hash. The last is drawn at random, so no word is looked for in it (it once ended in "ADA").
      const { n, ...rest } = JSON.parse(Buffer.from(body.profile.pilot_ticket.split(".")[0]!, "base64url").toString()) as Record<string, unknown>;
      expect(Object.keys(rest).sort()).toEqual(["exp", "idh", "k", "p"]); expect(n).toMatch(/^[\w-]{22}$/);
      expect(JSON.stringify(rest)).not.toMatch(/northwind|ada/i);
    });
  }

  it("the return path is chosen from an allow-list: any other `to` goes to /business as before", async () => {
    const w = world();
    for (const to of ["?to=https://evil.example/", "?to=//evil.example", "?to=business", ""]) {
      const s = await w.begin("google", to);
      const back = await w.ask(`${signinCallbackPath("google")}?code=c0de&state=${s.state}`, { cookie: `${FLOW_COOKIE}=${s.flow}` });
      expect(back.headers.get("location")).toBe(SIGNIN_DONE);
    }
  });

  it("someone reading in Dutch comes back to the Dutch page, done, cancelled or failed; any other language is English", async () => {
    const w = world();
    const go = async (to: string, query: string) => { const s = await w.begin("google", to); return (await w.ask(`${signinCallbackPath("google")}?state=${s.state}&${query}`, { cookie: `${FLOW_COOKIE}=${s.flow}` })).headers.get("location"); };
    expect(await go("?to=pilot&lang=nl", "code=c0de")).toBe("/pilot?lang=nl#signed-in");
    expect(await go("?to=pilot&lang=nl", "error=access_denied")).toBe("/pilot?lang=nl");
    expect(await go("?to=pilot&lang=nl", "code=%20")).toBe("/pilot?signin=failed&lang=nl");
    expect(await go("?to=pilot&lang=//evil.example", "code=c0de")).toBe(PILOT_FIVE_DONE);
    expect(await go("?lang=nl", "code=c0de")).toBe(SIGNIN_DONE);
  });

  it("cancelled consent goes back to /pilot with nothing set", async () => {
    const w = world();
    const s = await w.begin("microsoft");
    const back = await w.ask(`${signinCallbackPath("microsoft")}?error=access_denied&state=${s.state}`, { cookie: `${FLOW_COOKIE}=${s.flow}` });
    expect(back.headers.get("location")).toBe("/pilot");
    expect(w.cookie(back, IDENTITY_COOKIE)).toBeNull();
  });

  it("an expired or wrong state goes back to /pilot?signin=failed with no identity", async () => {
    const w = world();
    const s = await w.begin("github");
    const wrong = await w.ask(`${signinCallbackPath("github")}?code=c0de&state=${"x".repeat(43)}`, { cookie: `${FLOW_COOKIE}=${s.flow}` });
    expect(wrong.headers.get("location")).toBe(PILOT_FIVE_FAILED);
    expect(w.cookie(wrong, IDENTITY_COOKIE)).toBeNull();
    w.later(FLOW_TTL_MS + 1);
    const late = await w.ask(`${signinCallbackPath("github")}?code=c0de&state=${s.state}`, { cookie: `${FLOW_COOKIE}=${s.flow}` });
    // The flow's cookie no longer opens, so where it came from is unknown: the site's own failure page.
    expect(late.headers.get("location")).toMatch(/signin=failed/);
    expect(w.cookie(late, IDENTITY_COOKIE)).toBeNull();
  });

  it("another site cannot start one (Fetch Metadata), and is sent back to /pilot", async () => {
    const w = world();
    const res = await w.ask(`${signinStartPath("google")}?to=pilot`, { "sec-fetch-site": "cross-site" });
    expect(res.headers.get("location")).toBe(PILOT_FIVE_FAILED);
    expect(w.cookie(res, FLOW_COOKIE)).toBeNull();
  });

  it("makes no ticket without the shared secret, and carries the live terms when they are set", async () => {
    const { PILOT_TICKET_KEY: _drop, ...noKey } = ENV;
    for (const [env, terms, want] of [[noKey, null, false], [ENV, { version: "2026-12-21", sha256: "ab".repeat(32) }, true]] as const) {
      const w = world(env, terms);
      const s = await w.begin("google");
      const back = await w.ask(`${signinCallbackPath("google")}?code=c0de&state=${s.state}`, { cookie: `${FLOW_COOKIE}=${s.flow}` });
      const read = await (await w.ask(PILOT_SIGNIN_PATH, { cookie: `${IDENTITY_COOKIE}=${w.cookie(back, IDENTITY_COOKIE)}`, "sec-fetch-site": "same-origin" })).json() as { profile: Record<string, unknown> };
      expect("pilot_ticket" in read.profile).toBe(want);
      if (want) {
        expect(read.profile.terms).toEqual({ version: "2026-12-21", sha256: "ab".repeat(32) });
        expect(await openPilotTicket(PILOT_TICKET_KEY, read.profile.pilot_ticket, T0)).toMatchObject({ t: "ab".repeat(32), tv: "2026-12-21" });
      }
    }
  });
});
