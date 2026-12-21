// npm run cloud:oauth-check [-- --cloud https://app.purseragent.com --site https://purseragent.com]: is signing in with
// Google, Microsoft and GitHub ready to use, for each provider and both places it is used?
//   1. the portal (cloud/src/oidc.ts): the provider is offered, its start answers the provider's own address with a
//      state, PKCE and exactly the redirect URI the owner has to register, and the provider accepts that request;
//   2. the pilot form (worker/src/pilotSignin.ts): /auth/pilot/<provider>/start answers 302 to the provider.
// It signs nobody in, needs no key and prints none: a client id is public, a client secret never leaves the Worker. What
// it cannot see is said: a wrong client secret shows only when a person finishes a sign-in.
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { SIGNIN_LABEL, SIGNIN_PROVIDERS, signinCallbackPath, signinStartPath, type SigninProvider } from "../../src/business/pilotRequest.js";
import { redirectUriOf } from "../src/oidc.js";

export const CLOUD = "https://app.purseragent.com", SITE = "https://purseragent.com";
/** The page each provider signs people in on: anything else in a start's answer is wrong. */
const AUTHORIZE: Record<SigninProvider, RegExp> = {
  google: /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth$/,
  microsoft: /^https:\/\/login\.microsoftonline\.com\/[A-Za-z0-9.-]+\/oauth2\/v2\.0\/authorize$/,
  github: /^https:\/\/github\.com\/login\/oauth\/authorize$/,
};
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
export interface OauthLine { place: "portal" | "pilot form"; provider: SigninProvider; state: "ready" | "off" | "wrong" | "no answer"; redirect_uri: string; says: string }

/** How long an answer may take: a cold start of the portal took 17.5 s once (21 Dec 2026). */
const WAIT_MS = 30_000;
/** Why there was no answer. Slow is said as slow: it says nothing about whether a provider is set up. */
const silent = (who: string, e: unknown): string => e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")
  ? `${who} did not answer in time` : `${who} did not answer (${(e instanceof Error ? e.message : String(e)).slice(0, 160)})`;

/** What is wrong with a provider's address, or null: whose page, whose redirect URI, and the state and PKCE it carries. */
export function authorizeFault(p: SigninProvider, address: string, redirect: string): string | null {
  let u: URL;
  try { u = new URL(address); } catch { return "the start did not answer an address"; }
  const q = u.searchParams;
  if (!AUTHORIZE[p].test(u.origin + u.pathname)) return `the start leads to ${u.origin}${u.pathname}, which is not ${SIGNIN_LABEL[p]}'s sign-in page`;
  if (!q.get("client_id")) return "the address carries no client id";
  if (q.get("redirect_uri") !== redirect) return `the address asks to come back to ${q.get("redirect_uri") ?? "nowhere"}`;
  if ((q.get("state") ?? "").length < 32) return "the address carries no state";
  if (q.get("code_challenge_method") !== "S256" || (q.get("code_challenge") ?? "").length !== 43) return "the address carries no PKCE challenge";
  return null;
}

/** The provider's own answer to that address, read before anyone signs in: what it refuses, or null. */
export function providerFault(p: SigninProvider, r: { status: number; location: string; body: string }): string | null {
  const encoded = /[?&]authError=([^&]+)/.exec(r.location)?.[1];
  const all = `${r.location} ${encoded ? Buffer.from(decodeURIComponent(encoded), "base64").toString("latin1") : ""} ${r.body}`;
  if (/redirect_uri_mismatch|AADSTS50011/.test(all)) return `${SIGNIN_LABEL[p]} does not know this redirect URI: register it exactly as written here`;
  if (/invalid_client|deleted_client|AADSTS700016|AADSTS90002/.test(all) || (p === "github" && r.status === 404)) return `${SIGNIN_LABEL[p]} does not know this client id`;
  const aad = /AADSTS\d+/.exec(all)?.[0];
  if (aad) return `Microsoft refuses the request (${aad})`;
  if (r.status >= 400) return `${SIGNIN_LABEL[p]} answered ${r.status}`;
  return null;
}

export async function checkOauth(o: { cloud?: string; site?: string; fetch: Fetch }): Promise<OauthLine[]> {
  const cloud = new URL(o.cloud ?? CLOUD).origin, site = new URL(o.site ?? SITE).origin, out: OauthLine[] = [];
  const ask = (url: string, init: RequestInit = {}) => o.fetch(url, { redirect: "manual", signal: AbortSignal.timeout(WAIT_MS), ...init });
  const atProvider = async (p: SigninProvider, address: string): Promise<string | null> => {
    try {
      const r = await ask(address, { headers: { "accept-language": "en" } });
      return providerFault(p, { status: r.status, location: r.headers.get("location") ?? "", body: await r.text() });
    } catch (e) { return silent(SIGNIN_LABEL[p], e); }
  };
  let offered: string[] | null = null, down = "", slow = false;
  try {
    const r = await ask(`${cloud}/v1/auth/oidc`);
    const j = (await r.json()) as { providers?: unknown };
    if (r.ok && Array.isArray(j.providers)) offered = j.providers.map(String); else down = `${cloud}/v1/auth/oidc answered ${r.status}`;
  } catch (e) { down = silent("the portal", e); slow = true; }
  for (const p of SIGNIN_PROVIDERS) {
    const redirect_uri = redirectUriOf(cloud, p), line = (state: OauthLine["state"], says: string) => out.push({ place: "portal", provider: p, state, redirect_uri, says });
    if (!offered) { line(slow ? "no answer" : "wrong", down); continue; }
    const id = `OIDC_${p.toUpperCase()}_CLIENT_ID`;
    if (!offered.includes(p)) { line("off", `not set up: put ${id} and ${id.replace("_ID", "_SECRET")} on the Worker purser-cloud`); continue; }
    try {
      const r = await ask(`${cloud}/v1/auth/oidc/${p}/start`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      const j = (await r.json()) as { url?: unknown; error?: unknown };
      if (r.status !== 200 || typeof j.url !== "string") { line("wrong", `the start answered ${r.status}${typeof j.error === "string" ? `: ${j.error.slice(0, 160)}` : ""}`); continue; }
      const fault = authorizeFault(p, j.url, redirect_uri) ?? (await atProvider(p, j.url));
      line(fault ? "wrong" : "ready", fault ?? `the start opens ${SIGNIN_LABEL[p]}'s sign-in page and ${SIGNIN_LABEL[p]} accepts the request`);
    } catch (e) { line("no answer", silent("the portal", e)); }
  }
  for (const p of SIGNIN_PROVIDERS) {
    const redirect_uri = site + signinCallbackPath(p), line = (state: OauthLine["state"], says: string) => out.push({ place: "pilot form", provider: p, state, redirect_uri, says });
    try {
      const r = await ask(site + signinStartPath(p)), to = r.headers.get("location") ?? "";
      let elsewhere = false;
      try { elsewhere = r.status === 302 && new URL(to, site).origin !== site; } catch { /* no address: not set up */ }
      if (!elsewhere) { line(r.status >= 500 ? "wrong" : "off", `the start answered ${r.status}, not a 302 to ${SIGNIN_LABEL[p]}`); continue; }
      const fault = authorizeFault(p, to, redirect_uri) ?? (await atProvider(p, to));
      line(fault ? "wrong" : "ready", fault ?? `the start answers 302 and ${SIGNIN_LABEL[p]} accepts the request`);
    } catch (e) { line("no answer", silent("the website", e)); }
  }
  return out;
}

export function oauthReport(lines: readonly OauthLine[]): string {
  const out: string[] = [];
  for (const place of ["portal", "pilot form"] as const) {
    out.push(place === "portal" ? "Signing in to the portal" : "Filling in the pilot form");
    for (const l of lines.filter((x) => x.place === place)) out.push(`  ${SIGNIN_LABEL[l.provider].padEnd(10)} ${l.state.padEnd(9)} ${l.says}`, `  ${"".padEnd(20)} redirect URI: ${l.redirect_uri}`);
    out.push("");
  }
  out.push("Not seen from here: a wrong client secret, and at GitHub a wrong redirect URI. Both show only when a person signs in: do that once per provider.");
  return out.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { cloud: { type: "string" }, site: { type: "string" } } });
  const lines = await checkOauth({ ...values, fetch: (u, i) => fetch(u, i) });
  console.log(oauthReport(lines));
  process.exitCode = lines.some((l) => l.state === "wrong" || l.state === "no answer") ? 1 : 0;
}
