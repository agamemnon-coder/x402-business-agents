// Every route of Purser Cloud's API states its auth requirement, and the router enforces it (zero-trust hardening, 13 Nov).
// It holds: each route in the table names one of the six requirements; the routes anyone may call are exactly the list
// below, each with the reason it needs no key or session (a route made public by mistake fails here until it is
// reviewed and added); every other route, called with no credential, is refused with 401 before it runs; and the
// sensitive settings (alert targets, the webhook, connector tokens, keys, team members, the export, closing) are all
// step-up routes (cloud/src/stepUp.ts: a fresh passkey check when the company switches it on; the setting itself
// always), so a sensitive write added without it fails here too.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ROUTES } from "../cloud/src/app.js";
import { ALWAYS_STEP_UP_ROUTES, BOUND_ACTION_ROUTES, SESSION_ONLY_ROUTES, SESSION_WRITE_ROUTES, STEP_UP_ROUTES } from "../cloud/src/stepUp.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

// 30 Nov (the merge): "ap", the AP clerk's work on invoices (upload, notes, call-backs; cloud/src/auth.ts hasScope: an
// owner's "admin" covers it, and no key may hold it on its own), added by the AP clerk branch.
const NEEDS = new Set(["public", "platform", "read", "sync", "admin", "propose", "approve", "ap", "books"]);

/** The public routes and why each needs no key or session: it is the sign-in itself, checks its own signature, or holds nothing of a company. */
const PUBLIC: Record<string, string> = {
  "POST /v1/browser-reports": "a browser's: what a page's content security policy refused, counted per day and rule; limited per address and per day, nothing else of it kept",
  "GET /v1/health": "an uptime monitor's: no company's data",
  // 18 Dec 2026: the admin's sign-in with the passkey alone. A challenge carries nothing; the sign-in gives a session only
  // to a registered admin passkey's valid assertion whose admin key is still live (test/cloud-admin-passkeys.test.ts).
  "POST /v1/admin/signin/challenge": "a random challenge for a passkey sign-in: no data, used once, five minutes",
  "POST /v1/admin/signin/mail": "mails a code to the configured address only, five an hour; its answer never tells whether it did",
  "POST /v1/admin/signin/code": "the code itself, five tries, ten minutes, once: an hour of looking and pilot keys, never a platform action",
  "POST /v1/admin/signin": "the sign-in itself: only a registered admin passkey's assertion over that challenge opens it",
  "GET /v1/agents/trust": "a verifier's: a company's agent public keys and CFO passkeys (public keys only), by its address",
  "GET /v1/kya/{company}/{sha256}": "Know Your Agent: the company's signed card for one passport, found only by the passport's SHA-256 the agent showed",
  "GET /v1/agents/receipts": "a receiving agent's: the paying company's signed receipt for one reserved spend, found only by the passport's and the request's SHA-256",
  "POST /v1/agents/a2a": "A2A task messaging for other agents: the same three public skills (spend check, KYA, trust), each with its own checks; nothing approves",
  "POST /v1/agents/spend-check": "a receiving agent's: checks the agent's own signature over exactly its charge; reserves only what the agent signed, once, within the CFO's passport (cloud/src/agentPassRoutes.ts)",
  // 20 Dec 2026, delegation, action scopes and the VC view (src/agentpass/delegation.ts, vc.ts): each door checks its own proof; none approves.
  "POST /v1/agents/delegations": "a sub-agent's chain: registered only when the CFO's passport and every parent agent's signature verify and no link is wider than its parent; grants nothing above the passport",
  "POST /v1/agents/permission-check": "a receiving agent's: checks the agent's own signature over exactly the action; non-money scopes only, never a payment approval",
  "GET /v1/agents/vc": "a passport's W3C credential, found only by the passport's SHA-256 the agent showed; public keys and signatures only",
  "GET /v1/agents/status-list": "the company's signed list of revoked passports, as bits by index: no passport's content",
  "GET /companies/{company}/did.json": "the company's did:web document: its agent keys' public halves only, no secret, rate-limited per caller",
  "GET /v1/agents/verify": "a page",
  "POST /v1/agents/verify": "the verifier page's check: checks what is pasted against the company's published keys and records, stores nothing of it (rate limited per address)",
  "POST /v1/ask": "Ask Purser, the public chat: answers from the repository's public docs only, holds nothing of a company, read-only, limited per address and capped (cloud/src/ask/)",
  "POST /v1/airwallex/webhook": "Airwallex's: its own signature (x-signature) is checked, failures are counted per address",
  "GET /v1/connect/{provider}/callback": "the provider's redirect: stores nothing, forwards the code to the signed-in owner's console",
  "GET /v1/wallet-pass/{link}": "Safari's Add to Apple Wallet sends no header: the 5-minute link a signed-in reader made carries a MAC over company, agent and expiry; 404 without passes configured",
  "POST /v1/connect/airwallex/webhook": "Airwallex's: its own signature is checked, failures are counted per address",
  "GET /v1/openapi.json": "the API's description",
  // 13 Dec 2026, Headless Purser (cloud/src/headless/): three doors that carry their own proof; none approves.
  "GET /v1/headless/audit/{token}": "an auditor's read-only view by a signed link: an HMAC over company and link row, ended, revoked or altered is 404; limited per address",
  "POST /v1/headless/slack": "Slack's slash command: its v0 HMAC with the signing secret and a five-minute timestamp are checked first (401); only a linked workspace gets answers and asks; never approves",
  "POST /v1/headless/teams/{company}": "a Teams outgoing webhook: the company's HMAC over the raw body first (401, also for an unknown company), five-minute window, each message once; asks only, never approves",
  "GET /v1/openapi.read.json": "the read API's description",
  "GET /v1/ai/openapi.json": "the description of the one OpenAPI action a sandbox company's own AI calls (POST /v1/ai/invoices needs its submit-only token); nothing of any company",
  "GET /v1/connections": "the catalogue of connections: no company's data",
  "POST /v1/auth/cfo-stop/challenge": "a one-time challenge for the page /cfo-stop, bound to nobody, stored nowhere; under the sign-in limit per address",
  "POST /v1/auth/cfo-stop": "a CFO an owner shut out has no session: their own passkey over that challenge is the authority, and it only ever stops something (cloud/src/cfoStop.ts); every refusal is a sign-in's 401",
  "GET /v1/its-me/stage/{id}": "the page for the meeting of \"Ask for the key\": its address (192 random bits, given to the asker) is the credential; a first name, the two digits and how it ended, no company and no amount (cloud/src/askKey.ts)",
  "GET /v1/its-me/answer/{id}": "the page of whoever is asked for their key: its address (192 random bits, sent to that person alone) is the credential; who asks and until when, never the digits",
  "POST /v1/its-me/answer/{id}": "that person's own passkey over a statement of this one question is the authority; it signs nobody in, and approves and pays nothing",
  "POST /v1/auth/challenge": "the passkey sign-in's first step (rate limited per address)",
  "POST /v1/auth/login": "the passkey sign-in (rate limited per address)",
  "POST /v1/auth/enrol": "a passkey enrolment: its single-use secret is the credential",
  "POST /v1/auth/invite": "an invite's secret is the credential",
  "POST /v1/auth/guest": "the demo company's read-only guest session: made-up data",
  "GET /v1/approval-logs/{log}": "one company's approval log, found only by its blinded id (128 bits, given out by the company): signed heads and keyed hashes that name no company, person, payee or amount; it reads only",
  "GET /v1/copies-elsewhere/{receipt}": "what is asked of other services after an erasure: its address (192 random bits, given to the person or company) is the credential; places and days, never whose",
  "GET /v1/pilot/deletion/{receipt}": "an ended pilot's deletion receipt: its address (192 random bits, given to the owners) is the credential; days only, never whose",
  "GET /v1/auth/oidc": "which sign-in providers are on: no company's data",
  "POST /v1/auth/oidc/{provider}/start": "a sign-in's first step (rate limited per address); it signs in only an account a person linked while signed in with their passkey",
  "GET /v1/auth/oidc/{provider}/callback": "the provider's redirect: stores nothing, forwards the code to the console's fragment",
  "POST /v1/auth/oidc/apple/callback": "Apple's form_post redirect: stores nothing, forwards the code to the console's fragment",
  "POST /v1/auth/oidc/{provider}/finish": "a sign-in (rate limited per address): the state, its browser secret and the provider's checked ID token are the credential; the session reads only",
  "GET /v1/export/download/{id}/{part}": "a 15-minute signed link is the credential",
  "GET /v1/stats": "the cloud's own counters: no company's id or amount",
  "GET /v1/cards/edge/latest": "the newest one-cent-over test at the Airwallex sandbox: test money, a card's last four digits and Airwallex's answers; no company's id or data",
  "GET /v1/cards/scope": "whether the sandbox key may use Airwallex Issuing: ok or forbidden, read at most once a minute for everyone; no company's data, no card data",
  "POST /v1/try/start": "the hands-on demo's own test company (test money, 24 hours)",
  "POST /v1/try/challenge": "the hands-on demo's bot check",
  "POST /v1/try/session": "the visitor's token is the credential",
  "POST /v1/pilot/start": "the pilot in 5 minutes: the site's signed sign-in ticket (15 minutes, for one person's account) is the credential; refused while the pilot_five switch is off",
  "GET /v1/try/counter": "the demo's public counter",
  "GET /v1/try/negotiate/recorded": "the recorded negotiation, written in advance and labelled, for a visitor the live path turned away: no company, no Claude, nothing to sign",
  "GET /v1/try/stage/stats": "stage mode's wall: counts of the event pool only, no names, ids or addresses (cloud/src/try/stage.ts)",
  "POST /v1/try/stage/qr": "stage mode's QR code: draws a live event token the caller already holds; keeps and sets nothing",
  "POST /v1/try/feedback": "the demo's feedback form",
  "POST /v1/try/second/open": "the hands-on demo's second approver in another browser session: the one-time invite token (256 bits, kept as its SHA-256, bound to the test company and the ask) is the credential; refused from the CFO's own session or browser (cloud/src/try/agentsDemo.ts)",
  "POST /v1/try/second/approve": "the same second approver: the second session's secret (256 bits, kept as its SHA-256) and a passkey signature over the ask are the credentials; four eyes through approveAsk (cloud/src/try/agentsDemo.ts)",
  "GET /v1/try/ops": "answers 404 unless the platform admin's token is sent with POST",
  "GET /connect-ai": "a page",
  "GET /favicon.ico": "an icon", "GET /favicon.svg": "an icon", "GET /apple-touch-icon.png": "an icon", "GET /icon.png": "an icon",
  "GET /.well-known/oauth-protected-resource": "OAuth discovery", "GET /.well-known/oauth-protected-resource/mcp": "OAuth discovery",
  "GET /.well-known/oauth-authorization-server": "OAuth discovery",
  "POST /oauth/register": "OAuth dynamic client registration: grants nothing by itself",
  "GET /oauth/authorize": "the consent page: the owner pastes a connector token there (rate limited per address)",
  "POST /oauth/authorize": "the consent page's answer: its own signed, single-use form token",
  "POST /oauth/token": "OAuth's token request: a code bound to its PKCE verifier",
  "GET /openapi.json": "the API's description (the same document as /v1/openapi.json)",
  "GET /api": "the API reference page: the API's description as HTML",
  "GET /.well-known/agent.json": "the A2A Agent Card: Purser's skills and how to authenticate; no company's data",
  "GET /.well-known/agent-card.json": "the A2A Agent Card at its newer name",
};

const key = (r: { method: string; path: string }) => `${r.method} ${r.path}`;
const filled = (path: string) => path.replace(/\{[^}]+\}/g, "x1");

let c: TestCloud, ip = 0;
beforeEach(() => { c = testCloud(); });
afterEach(() => c.close());

describe("every API route states its auth requirement", () => {
  it("names one of public, platform, read, sync, admin, propose, approve or ap, and no route is listed twice", () => {
    const bad = ROUTES.filter((r) => !NEEDS.has(String((r as { need?: unknown }).need))).map(key);
    expect(bad).toEqual([]);
    expect(new Set(ROUTES.map(key)).size).toBe(ROUTES.length);
  });

  it("opens to anyone only the routes on the reviewed list, each with its reason", () => {
    expect(ROUTES.filter((r) => r.need === "public").map(key).sort()).toEqual(Object.keys(PUBLIC).sort());
  });

  it("refuses every other route with 401 when no credential is sent, before it runs", async () => {
    const leaks: string[] = [];
    for (const r of ROUTES.filter((x) => x.need !== "public")) {
      // Each from its own address: failed sign-ins are counted per address, and past twenty the answer is 429.
      const res = await c.req(r.method, filled(r.path), { headers: { "cf-connecting-ip": `198.51.100.${++ip % 250}` }, ...(r.method === "GET" ? {} : { body: {} }) });
      if (res.status !== 401) leaks.push(`${key(r)} answered ${res.status}`);
    }
    expect(leaks).toEqual([]);
  });

  it("refuses a made-up bearer token on every route that needs one", async () => {
    const leaks: string[] = [];
    for (const r of ROUTES.filter((x) => x.need !== "public")) {
      const res = await c.req(r.method, filled(r.path), { key: "pcs.e30.not-signed", headers: { "cf-connecting-ip": `203.0.113.${++ip % 250}` }, ...(r.method === "GET" ? {} : { body: {} }) });
      if (res.status !== 401) leaks.push(`${key(r)} answered ${res.status}`);
    }
    expect(leaks).toEqual([]);
  });
});

describe("sensitive settings are step-up routes", () => {
  it("lists only routes that exist and need admin (or approve: the approver's own passkey and security key, docs/security/roles.md)", () => {
    const table = new Map(ROUTES.map((r) => [key(r), r]));
    // 12 Dec: the company's supplier list is the AP clerk's too, so it needs ap (admin covers it), with a fresh passkey
    // assertion and never a key. (What the company did, and its payments file, are session writes without a step-up:
    // SESSION_WRITE_ROUTES.)
    const AP_STEP_UP = new Set(["POST /v1/suppliers/import"]);
    // 22 Dec: letting a held payment go is the approver's, with a fresh assertion (the page alone may be false).
    const APPROVER_STEP_UP = new Set(["POST /v1/engine/proposals/{id}/release",
      // 23 Dec: the practice limit takes the signature off small practice invoices: who gives that signature switches it.
      "POST /v1/sandbox/practice-limit"]);
    // 24 Dec: an auditor's link is an owner's or the CFO's to make, so no one scope names both: the route itself refuses
    // everyone else, a key included (test/cloud-people-notices.test.ts, test/headless.test.ts).
    const OWNER_OR_CFO_STEP_UP = new Set(["POST /v1/headless/auditor-links", "POST /v1/security/guard/{id}/undo"]);
    const needOf = (k: string) => k.startsWith("POST /v1/engine/passkey/") || k.startsWith("POST /v1/engine/security-key/") ? "approve" : AP_STEP_UP.has(k) ? "ap" : "admin";
    // 24 Dec: what a takeover stopped is an owner's to let go (admin), or the CFO's (approve) while the owner who should
    // is gone, so no one scope names both: the route itself refuses everyone else, every key too
    // (test/sentinel-takeover-lift.test.ts "over the route").
    for (const k of STEP_UP_ROUTES) {
      expect(table.has(k), k).toBe(true);
      expect(OWNER_OR_CFO_STEP_UP.has(k) ? "read" : needOf(k), k).toBe(table.get(k)!.need);
    }
    for (const k of ALWAYS_STEP_UP_ROUTES) expect(table.get(k)?.need, k).toBe(AP_STEP_UP.has(k) ? "ap" : APPROVER_STEP_UP.has(k) ? "approve" : OWNER_OR_CFO_STEP_UP.has(k) ? "read" : "admin");
    expect(SESSION_ONLY_ROUTES.has("POST /v1/engine/proposals/{id}/release")).toBe(true);
    for (const k of AP_STEP_UP) expect(SESSION_ONLY_ROUTES.has(k) && ALWAYS_STEP_UP_ROUTES.has(k), k).toBe(true);
    // 22 Dec: stopping payments is an owner's (admin) or the approver's (approve), so no one scope names both: the route
    // itself refuses everyone else (test/cloud-person-stop.test.ts "nobody else").
    // 24 Dec: so is a data breach written down, an owner's or the CFO's (test/cloud-incidents.test.ts "the refusals"),
    // a difference with the bank, an owner's, the CFO's or the clerk's (test/cloud-recon-exceptions.test.ts),
    // a waiting change (test/loosening-waits.test.ts), and what a person says they read (test/ai-told.test.ts).
    // 29 Dec: the tick that Purser may read an uploaded invoice is an owner's, in person (test/own-read-consent.test.ts "who may tick it").
    // 31 Dec: so is the payment day (test/team-base-routes.test.ts). 1 Jan: and the last mail as it came in, whole (test/cloud-mailbox.test.ts); a question for a key is anybody's who signed in (test/ask-key.test.ts).
    for (const k of SESSION_WRITE_ROUTES) { expect(table.get(k)?.need, k).toBe(k.startsWith("POST /v1/company/own-read") || k === "POST /v1/payday" || k === "GET /v1/mail/mailbox/{id}" ? "admin" : k === "POST /v1/engine/payment-stop" || k === "POST /v1/engine/person-search" || k === "POST /v1/me/ai-told" || / \/v1\/its-me(?:\/\{id\})?$/.test(k) || k.startsWith("POST /v1/waiting/") || k.startsWith("POST /v1/engine/reconciliation/") || k.startsWith("POST /v1/incidents") ? "read" : /^POST \/v1\/(?:books|month-end)\/|\/booking$/.test(k) ? "books" : "ap"); expect(STEP_UP_ROUTES.has(k) || ALWAYS_STEP_UP_ROUTES.has(k) || SESSION_ONLY_ROUTES.has(k), k).toBe(false); }
    // Round 7: the routes that end a hold take a bound one-time passkey confirmation in the route instead of a step-up
    // (cloud/src/holdActions.ts; test/cloud-clone-routes.test.ts): session-only, an owner's, never on a step-up list.
    for (const k of SESSION_ONLY_ROUTES) expect(STEP_UP_ROUTES.has(k) || ALWAYS_STEP_UP_ROUTES.has(k) || BOUND_ACTION_ROUTES.has(k), k).toBe(true);
    for (const k of BOUND_ACTION_ROUTES) {
      expect(table.get(k)?.need, k).toBe("admin");
      expect(SESSION_ONLY_ROUTES.has(k), k).toBe(true);
      expect(STEP_UP_ROUTES.has(k) || ALWAYS_STEP_UP_ROUTES.has(k), k).toBe(false);
    }
  });

  it("covers every write to alert targets, the webhook, connector tokens, keys and team members", () => {
    const sensitive = ROUTES.filter((r) => r.method !== "GET" && r.need === "admin" && (
      /^\/v1\/(alerts|webhook|keys|users|claude\/connectors|security)(\/|$)/.test(r.path) || r.path === "/v1/connect/{provider}/start" || (r.path === "/v1/connect/{provider}" && r.method === "DELETE")
      || r.path === "/v1/company" || r.path === "/v1/airwallex/account" || r.path === "/v1/airwallex/onboarding-link"));
    expect(sensitive.length).toBeGreaterThan(10);
    expect(sensitive.map(key).filter((k) => !STEP_UP_ROUTES.has(k) && !ALWAYS_STEP_UP_ROUTES.has(k))).toEqual([]);
  });
});
