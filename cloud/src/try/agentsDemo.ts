// The hands-on demo's agent to agent (12 Dec 2026, the owner: "two /try things: one is the passport with A2A, the other
// one with the CFO"). In the visitor's own test company (t_try_, test money, deleted after 24 hours), through the real
// passport functions of ../agentPassRoutes.ts, never a copy of them:
//
//   GET  /v1/try/agents                       the demo's state: its passport, its asks, the company's KYA card for it
//   POST /v1/try/agents/passport/draft        { credential_id, x, y }: the visitor's new passkey (P-256) as the test
//                                              company's test CFO's, and the passport Purser would issue (draft())
//   POST /v1/try/agents/passport              { body, assertion }: that passkey over the passport challenge; issue()
//                                              checks it against the stored key, then the company signs
//   POST /v1/try/agents/pay                   { kind: within | over }: the demo's agent signs a new spend request to the
//                                              demo's shop, and the shop asks Purser over A2A (message/send,
//                                              agent_spend_check: a2a()): within, reserved once; over, needs_cfo
//   POST /v1/try/agents/pay/again             { request, signature }: exactly that signed request, sent again (A2A)
//   POST /v1/try/agents/asks/{id}/approve     { as: cfo, credential_id, assertion }: approveAsk(), the CFO's passkey
//                                              first; as: second is refused here (second_elsewhere)
//   POST /v1/try/agents/asks/{id}/invite      {}: after the CFO's approval, a one-time invite (10 minutes) for a second
//                                              approver in another browser session: a link and its QR code
//   POST /v1/try/second/open                  public: { tenant, ask_id, invite }: another browser session opens the
//                                              invite, once, and gets a second session's secret (10 minutes)
//   POST /v1/try/second/approve               public: { tenant, ask_id, session, credential_id, x, y, assertion }: that
//                                              session's own new passkey signs the ask as the second approver
//
// What is the demo's, and said so on the page:
// - The agent and the shop are Purser's demo, run on the server: the agent's composite key (Ed25519 + ML-DSA-65) is
//   derived for this test company only (HKDF from the deployment's session secret, the company's id) and never stored
//   or sent; it signs each request, and every check of it is the real one.
// - The visitor holds the test CFO's passkey ("Test CFO (you)"). The second approval comes from another browser session
//   (13 Dec 2026, the owner: "at the 2 passkeys of A2A I could just make my own twice, so that already bypasses it"):
//   the CFO's session asks for an invite for that one ask (a one-time token, kept as its SHA-256 only, bound to the test
//   company and the ask, 10 minutes); the page shows it as a link and a QR code; another browser (a phone) opens it once
//   and gets a second session of its own (a secret kept as its SHA-256 only, 10 minutes), makes its own new passkey and
//   signs the ask. Refused: the CFO's own session (its session token sent along), the browser that made the invite (the
//   mark it got as a cookie, __Host-purser_try_cfo, kept as its SHA-256), an invite or second session that is missing,
//   wrong, used or past its end, the CFO's passkey (its id or its public key), a passkey that signed before. Four eyes
//   stays the real rule (approveAsk: a different person signs second). What this proves, and the page says so: another
//   browser session and another passkey, not another human; in a real company the second approver is a separate,
//   signed-in person.
// A passkey stored before its first signature is removed again when that signature is refused, so a key nobody proved
// is never left in the company's trust.
//
// Only a session of a visitor's test company, its owner (the visitor), calls these: an API key, another role or any
// other company is refused (403 try_only). Every body is read with zod first; every row is the company's own (TenantDb).
import { hkdfSync, randomBytes } from "node:crypto";
import { z } from "zod";
import { approvalChallengeOf } from "../../../src/agentpass/passportCore.js";
import { randomToken, sameString, sha256Hex } from "../crypto.js";
import { qrParts } from "./stageRoutes.js";
import { signedTrySession } from "./gate.js";
import { compositeSigner, publicOf, type CompositeSigner } from "../../../src/crypto/compositeSig.js";
import { signSpend, SpendRequest } from "../../../src/agentpass/passportCore.js";
import { a2a, AgentPassRefused, ApproveAskBody, approveAsk, draft, IssueBody, issue, kya, type AgentPassCtx } from "../agentPassRoutes.js";
import { bump, noteFailedAuth, withinRate, type Caller } from "../auth.js";
import type { Sql } from "../store.js";
import { TenantDb } from "../tenant.js";
import { isTryTenant, TryRefused } from "./start.js";

/** The demo's agent, its shop and the passport's limits (integer cents, EUR): the demo's own, never a figure of a run. */
export const DEMO = {
  agentId: "demo-agent",
  agentName: "Demo agent (Purser's, for this test company)",
  shop: "demo-shop",
  currency: "EUR",
  perPaymentCents: 5_000,
  perDayCents: 15_000,
  perMonthCents: 50_000,
  withinCents: 2_400,
  overCents: 12_000,
} as const;
export const TEST_CFO_NAME = "Test CFO (you)";
export const SECOND_APPROVER_NAME = "Second approver (another browser session, a test passkey)";
/** Per test company, over its life. */
export const DRAFTS_PER_COMPANY = 10, PAYS_PER_COMPANY = 40, APPROVALS_PER_COMPANY = 20, INVITES_PER_COMPANY = 20;
/** How long an invite waits to be opened, and how long the second session it opens lasts (minutes). */
export const INVITE_MINUTES = 10, SECOND_SESSION_MINUTES = 10;
/** The mark the browser that made an invite gets (HttpOnly, Secure, SameSite=Strict): that browser is not the second approver. */
export const CFO_MARK_COOKIE = "__Host-purser_try_cfo";
/** Opens and second approvals per address and minute (each token is 256 random bits; this keeps a flood cheap). */
export const SECOND_CALLS_PER_MINUTE = 30;

const B64U = z.string().regex(/^[A-Za-z0-9_-]+$/);
/** A P-256 coordinate: 32 bytes, base64url without padding. */
const COORD = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const NewKey = z.object({ credential_id: B64U.min(16).max(1400), x: COORD, y: COORD }).strict();
export const DraftDemoBody = NewKey;
export const PayBody = z.object({ kind: z.enum(["within", "over"]) }).strict();
export const AgainBody = z.object({ request: SpendRequest, signature: z.object({ ed25519: B64U.max(200), ml_dsa_65: B64U.max(6000) }).strict() }).strict();
export const ApproveDemoBody = z.object({ as: z.enum(["cfo", "second"]), credential_id: B64U.min(16).max(1400), assertion: ApproveAskBody.shape.assertion }).strict();
export const InviteBody = z.object({}).strict();
export const RuleBody = z.object({ asks: z.literal("cfo_alone") }).strict();
/** What the page says once a visitor switched the rule (and the state answers): the honest line, word for word. */
export const CFO_ALONE_LINE = "This test company now needs only the CFO; a real company sets two people.";
const TOKEN = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const TRY_TENANT = z.string().regex(/^t_try_[0-9a-f]{16}$/);
const ASK_ID = z.string().regex(/^ask_[0-9a-f]{32}$/);
export const SecondOpenBody = z.object({ tenant: TRY_TENANT, ask_id: ASK_ID, invite: TOKEN }).strict();
export const SecondApproveBody = z.object({ tenant: TRY_TENANT, ask_id: ASK_ID, session: TOKEN, credential_id: B64U.min(16).max(1400), x: COORD, y: COORD, assertion: ApproveAskBody.shape.assertion }).strict();
export const TRY_AGENT_BODIES: Record<string, z.ZodType> = {
  "POST /v1/try/agents/passport/draft": DraftDemoBody, "POST /v1/try/agents/passport": IssueBody, "POST /v1/try/agents/pay": PayBody,
  "POST /v1/try/agents/pay/again": AgainBody, "POST /v1/try/agents/asks/{id}/approve": ApproveDemoBody, "POST /v1/try/agents/asks/{id}/invite": InviteBody, "POST /v1/try/agents/rule": RuleBody,
  "POST /v1/try/second/open": SecondOpenBody, "POST /v1/try/second/approve": SecondApproveBody,
};
/** The link a second approver opens: /try with the company, the ask and the one-time token in its fragment (never sent to a server by a browser). */
export const secondInviteUrl = (origin: string, tenant: string, askId: string, token: string): string => `${origin}/try#second=${tenant}.${askId}.${token}`;

export interface TryAgentsCtx {
  env: { sql: Sql; origin: string; rpId: string; sessionSecret?: string; tryIt?: unknown };
  req: Request; url: URL; params: string[]; caller: Caller | null; now: Date;
}
export interface TryAgentsKit<C extends TryAgentsCtx> {
  json(status: number, body: unknown): Response;
  body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T>;
  /** The company's emergency stop (cloud/src/app.ts companyStop): why nothing may be spent now, or null. */
  stopped(c: C, tenantId: string): Promise<string | null>;
}
export interface TryAgentsRoute<C extends TryAgentsCtx> { method: "GET" | "POST"; path: string; summary: string; need: "read" | "public"; run: (c: C) => Promise<Response> }

/** The visitor of a test company, or a refusal: nothing here runs for any other company or caller. */
function visitorOf(c: TryAgentsCtx): { tenant: string; hex: string } {
  const who = c.caller;
  if (!who || !isTryTenant(who.tenantId) || who.kind !== "session" || who.role !== "owner" || !who.user) throw new TryRefused(403, "try_only", "Only a visitor's own test company of the hands-on demo runs the agent-to-agent demo.");
  const hex = /^t_try_([0-9a-f]{16})$/.exec(who.tenantId)?.[1];
  if (!hex) throw new TryRefused(403, "try_only", "Only a visitor's own test company of the hands-on demo runs the agent-to-agent demo.");
  return { tenant: who.tenantId, hex };
}
const cfoId = (hex: string) => `u_trycfo_${hex}`;
const secondId = (hex: string) => `u_trysecond_${hex}`;

/** The demo's agent for this test company: derived here each time, never stored, never sent. */
export function demoAgent(secret: string, tenant: string): CompositeSigner {
  if (!isTryTenant(tenant)) throw new TryRefused(403, "try_only", "The demo's agent exists for a test company of the hands-on demo only.");
  return compositeSigner(new Uint8Array(hkdfSync("sha256", secret, "purser/try/demo-agent/v1", tenant, 32)));
}
function secretOf(c: TryAgentsCtx): string {
  const s = c.env.sessionSecret;
  if (!s) throw new TryRefused(503, "unavailable", "The agent-to-agent demo is not set up on this deployment.");
  return s;
}

/** The passport functions as this person of the test company (a person the visitor stands for: see the head). */
function as(c: TryAgentsCtx, tenant: string, user: string, role: "cfo" | "owner"): AgentPassCtx {
  return { url: c.url, params: c.params, db: new TenantDb(c.env.sql, tenant), now: c.now, env: { sql: c.env.sql, origin: c.env.origin, rpId: c.env.rpId },
    caller: { tenantId: tenant, kind: "session", principal: user, scopes: new Set(["read", "approve"]), role, user } };
}

async function person(sql: Sql, tenant: string, id: string, name: string, role: "cfo" | "owner", now: Date): Promise<void> {
  await sql.run("INSERT INTO users (tenant_id, id, display_name, email, role, created_at) VALUES (?, ?, ?, NULL, ?, ?) ON CONFLICT DO NOTHING", [tenant, id, name, role, now.toISOString()]);
}

/** One more of something a test company may do only so often in its life; past it, a 429 a person can read. */
async function count(c: TryAgentsCtx, tenant: string, what: string, max: number): Promise<void> {
  const row = await c.env.sql.first<{ created_at: string }>("SELECT created_at FROM try_companies WHERE tenant_id = ?", [tenant]);
  const born = Math.floor(Date.parse(row?.created_at ?? c.now.toISOString()) / 1000);
  if ((await bump(c.env.sql, `tryagents-${what}:${tenant}`, born, 1)) > max) throw new TryRefused(429, "limit", "This test company has used the agent-to-agent demo as often as it may. Start a new one to try again.");
}

interface PassportRow { passport_id: string; sha256: string; agent_id: string; body_json: string; issued_at: string; revoked_at: string | null }
async function demoPassport(db: TenantDb): Promise<PassportRow | null> {
  const rows = await db.select<PassportRow>("agent_passports", { agent_id: DEMO.agentId, revoked_at: null }, { order: ["issued_at"], desc: true, limit: 1 });
  return rows[0] ?? null;
}

/** A key stored before its first signature: kept only for a person who holds none yet, removed again if that signature fails. */
async function storeKey(db: TenantDb, user: string, k: z.infer<typeof NewKey>, now: Date): Promise<boolean> {
  const there = await db.one<{ user_id: string }>("credentials", { credential_id: k.credential_id });
  if (there) {
    if (there.user_id !== user) throw new TryRefused(409, "passkey_taken", "That passkey belongs to another person of this test company.");
    return false;
  }
  await db.apply([db.insert("credentials", { credential_id: k.credential_id, user_id: user, x: k.x, y: k.y, counter: 0, created_at: now.toISOString() })]);
  return true;
}
async function dropKey(db: TenantDb, user: string, credentialId: string): Promise<void> {
  await db.apply([db.delete("credentials", { credential_id: credentialId, user_id: user })]);
}

/** The shop asks Purser over A2A (JSON-RPC 2.0, message/send, agent_spend_check): the real a2a(), as any other agent would. */
async function viaA2a(c: TryAgentsCtx, tenant: string, signed: { request: z.infer<typeof SpendRequest>; signature: unknown }, stopped: (t: string) => Promise<string | null>) {
  const q = signed.request;
  const message = { jsonrpc: "2.0" as const, id: 1, method: "message/send", params: { message: { role: "user" as const, messageId: `m_${randomBytes(16).toString("hex")}`, parts: [{ kind: "data", data: {
    skill: "agent_spend_check", company: tenant, passport_sha256: q.passport_sha256, request: q, signature: signed.signature,
    charge: { payee: q.payee, amount_cents: q.amount_cents, currency: q.currency },
  } }] } } };
  const out = await a2a({ ...as(c, tenant, "", "owner"), caller: null }, message, stopped) as { result?: { parts?: { data?: unknown }[] }; error?: unknown };
  return { a2a: { method: "message/send", skill: "agent_spend_check" }, answer: out.result?.parts?.[0]?.data ?? out.error ?? null };
}


interface InviteRow { id: string; ask_id: string; token_sha256: string; mark_sha256: string; created_by: string; created_at: string; expires_at: string; opened_at: string | null; session_sha256: string | null; used_at: string | null; credential_id: string | null }

/** The mark cookie's value on this request, or null. */
function markOf(req: Request): string | null {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === CFO_MARK_COOKIE) { const val = v.join("="); return /^[A-Za-z0-9_-]{43}$/.test(val) ? val : null; }
  }
  return null;
}

/**
 * The second approver's calls come from another browser session, never the CFO's: refused when the request carries a
 * session token this cloud signed for the same test company (the CFO's own session, the visitor's), or the mark the
 * browser that made the invite got with it.
 */
async function notTheCfosBrowser(c: TryAgentsCtx, tenant: string, row: InviteRow | null): Promise<void> {
  const signedFor = c.env.sessionSecret ? await signedTrySession(c.env.sessionSecret, c.req.headers.get("authorization")) : null;
  if (signedFor === tenant) throw new TryRefused(403, "same_session", "The second approval comes from another browser session than the test CFO's: open the link on another device.");
  const mark = markOf(c.req);
  if (row && mark && sameString(await sha256Hex(mark), row.mark_sha256)) throw new TryRefused(403, "same_browser", "This browser made the invite as the test CFO; the second approval comes from another browser (a phone, or another browser on this computer).");
}

/** A public second-approver call: the hands-on deployment only, a few a minute per address, and a live test company. */
async function secondGate(c: TryAgentsCtx, tenant: string): Promise<TenantDb> {
  if (!c.env.tryIt) throw new TryRefused(404, "not_found", "The hands-on demo is not on this deployment.");
  if (!isTryTenant(tenant)) throw new TryRefused(404, "invite_unknown", "No such invite.");
  const ip = c.req.headers.get("cf-connecting-ip") ?? "unknown";
  if (!(await withinRate(c.env.sql, `trysecond:${ip}`, c.now, { windowSec: 60, max: SECOND_CALLS_PER_MINUTE }))) throw new TryRefused(429, "limit", "Too many second-approver requests from this address; wait a minute.");
  const row = await c.env.sql.first<{ expires_at: string; wiped_at: string | null }>("SELECT expires_at, wiped_at FROM try_companies WHERE tenant_id = ?", [tenant]);
  if (!row || row.wiped_at || row.expires_at <= c.now.toISOString()) throw new TryRefused(410, "gone", "This test company was deleted after 24 hours.");
  return new TenantDb(c.env.sql, tenant);
}
async function unknownInvite(c: TryAgentsCtx, code: string, message: string): Promise<never> {
  await noteFailedAuth(c.env.sql, c.req.headers.get("cf-connecting-ip") ?? "unknown", null, c.now);
  throw new TryRefused(code === "second_session" ? 401 : 404, code, message);
}
const hex16 = () => randomBytes(16).toString("hex");
/** This test company's ask rule: when its visitor switched it to the CFO alone, or null (two people, the default). */
async function cfoAloneSince(db: TenantDb): Promise<{ cfo_alone_at: string; set_by: string } | null> {
  return db.one<{ cfo_alone_at: string; set_by: string }>("try_ask_rules", { id: "asks" });
}

function refusal(kit: { json(status: number, body: unknown): Response }, e: unknown): Response {
  if (e instanceof AgentPassRefused) return kit.json(e.status, { error: e.message, code: e.code, message: e.message });
  throw e;
}

export function tryAgentRoutes<C extends TryAgentsCtx>(kit: TryAgentsKit<C>): TryAgentsRoute<C>[] {
  const go = (f: (c: C) => Promise<unknown>, status = 200) => async (c: C) => { try { return kit.json(status, await f(c)); } catch (e) { return refusal(kit, e); } };
  return [
    { method: "GET", path: "/v1/try/agents", summary: "The agent-to-agent demo of your test company (the hands-on demo only): { demo: { agent, shop, currency, per_payment_cents, per_day_cents, per_month_cents }, passport (its id, SHA-256, limits and validity, or null), asks (its asks: id, amount in integer cents, status), kya (the company's signed Know Your Agent card for it, or null), rule (the test company's ask rule: two_people, or cfo_alone with its line) }. Reads only.", need: "read", run: go(async (c) => {
      const { tenant } = visitorOf(c);
      const db = new TenantDb(c.env.sql, tenant), p = await demoPassport(db);
      const asks = p ? await db.select<{ id: string; amount_cents: number; currency: string; status: string; asked_at: string }>("agent_spend_asks", { passport_sha256: p.sha256 }, { order: ["asked_at"], desc: true, limit: 20 }) : [];
      let card: unknown = null;
      if (p) { try { card = await kya(as(c, tenant, "", "owner"), tenant, p.sha256); } catch (e) { if (!(e instanceof AgentPassRefused)) throw e; } }
      return {
        demo: { agent: DEMO.agentName, shop: DEMO.shop, currency: DEMO.currency, per_payment_cents: DEMO.perPaymentCents, per_day_cents: DEMO.perDayCents, per_month_cents: DEMO.perMonthCents },
        passport: p ? { passport_id: p.passport_id, sha256: p.sha256, issued_at: p.issued_at, mandate: (JSON.parse(p.body_json) as { mandate: unknown }).mandate } : null,
        asks: asks.map((a) => ({ id: a.id, amount_cents: a.amount_cents, currency: a.currency, status: a.status, asked_at: a.asked_at })),
        kya: card,
        rule: await cfoAloneSince(db) ? { asks: "cfo_alone", line: CFO_ALONE_LINE } : { asks: "two_people" },
      };
    }) },
    { method: "POST", path: "/v1/try/agents/passport/draft", summary: "The demo's passport, drafted (the hands-on demo only): { credential_id, x, y } with the P-256 passkey this browser just made, stored as your test company's test CFO's (Test CFO (you)). Answers the body Purser would issue for the demo's agent (EUR 50.00 a payment, 150.00 a day, 500.00 a month, one day), its SHA-256 and the passport challenge your passkey signs: SHA-256(\"purser/agent-passport/v1\" || sha256), never a payment approval. 409 already_issued while the demo's passport is valid.", need: "read", run: go(async (c) => {
      const { tenant, hex } = visitorOf(c);
      const b = await kit.body(c, DraftDemoBody, 4_000);
      const db = new TenantDb(c.env.sql, tenant);
      const live = await demoPassport(db);
      if (live) throw new TryRefused(409, "already_issued", "This test company's demo agent already carries a passport.");
      await count(c, tenant, "draft", DRAFTS_PER_COMPANY);
      const agent = demoAgent(secretOf(c), tenant);
      await person(c.env.sql, tenant, cfoId(hex), TEST_CFO_NAME, "cfo", c.now);
      // No demo passport is valid, so no key of the test CFO signed one: an older draft's key, never proved, goes first.
      for (const k of await db.select<{ credential_id: string }>("credentials", { user_id: cfoId(hex) }, { limit: 20 })) {
        if (k.credential_id !== b.credential_id) await dropKey(db, cfoId(hex), k.credential_id);
      }
      await storeKey(db, cfoId(hex), b, c.now);
      return draft(as(c, tenant, cfoId(hex), "cfo"), {
        agent_id: DEMO.agentId, agent_name: DEMO.agentName, agent_key: publicOf(agent), currency: DEMO.currency,
        per_payment_cents: DEMO.perPaymentCents, per_day_cents: DEMO.perDayCents, per_month_cents: DEMO.perMonthCents, valid_days: 1, credential_id: b.credential_id,
      });
    }) },
    { method: "POST", path: "/v1/try/agents/passport", summary: "Issues the demo's passport (the hands-on demo only): { body (the draft), assertion (your test CFO passkey over the passport challenge) }, through the passport route's own checks (issue()): the passkey stored for Test CFO (you) signed exactly this body, the draft is at most fifteen minutes old; then the company signs it (Ed25519 + ML-DSA-65). A refused signature removes the passkey stored with the draft.", need: "read", run: go(async (c) => {
      const { tenant, hex } = visitorOf(c);
      const b = await kit.body(c, IssueBody, 64_000);
      const db = new TenantDb(c.env.sql, tenant);
      const named = (b.body.cfo as { credential_id?: unknown } | undefined)?.credential_id;
      try {
        const out = await issue(as(c, tenant, cfoId(hex), "cfo"), b, (t) => kit.stopped(c, t));
        return { passport_id: out.passport.body.passport_id, sha256: out.sha256, mandate: out.passport.body.mandate, agent: out.passport.body.agent.name };
      } catch (e) {
        if (e instanceof AgentPassRefused && typeof named === "string" && !(await demoPassport(db))) await dropKey(db, cfoId(hex), named);
        throw e;
      }
    }, 201) },
    { method: "POST", path: "/v1/try/agents/pay", summary: "The demo's agent pays the demo's shop (the hands-on demo only): { kind: within (EUR 24.00) | over (EUR 120.00, over the passport's EUR 50.00 a payment) }. The agent signs a new request (Ed25519 + ML-DSA-65, a fresh nonce); the shop asks Purser over A2A (message/send, agent_spend_check), the real spend check: within, reserved once on Purser's counter; over, needs_cfo with the ask. Answers { request, signature, a2a, answer }.", need: "read", run: go(async (c) => {
      const { tenant } = visitorOf(c);
      const b = await kit.body(c, PayBody, 1_000);
      const p = await demoPassport(new TenantDb(c.env.sql, tenant));
      if (!p) throw new TryRefused(409, "no_passport", "The demo's agent has no passport yet: the CFO signs one first.");
      await count(c, tenant, "pay", PAYS_PER_COMPANY);
      const signed = signSpend({ schema: "purser.agent-spend/v1", passport_sha256: p.sha256, nonce: randomBytes(18).toString("base64url"), payee: DEMO.shop,
        amount_cents: b.kind === "within" ? DEMO.withinCents : DEMO.overCents, currency: DEMO.currency, at: c.now.toISOString() }, demoAgent(secretOf(c), tenant));
      return { ...signed, ...(await viaA2a(c, tenant, signed, (t) => kit.stopped(c, t))) };
    }) },
    { method: "POST", path: "/v1/try/agents/pay/again", summary: "The same signed request again (the hands-on demo only): { request, signature } exactly as the pay route answered them, asked over A2A as before. A request reserved before is refused (replayed); one the CFO and a second person approved goes once (cfo_approved). Nothing in it can be changed: the agent's signature covers every field.", need: "read", run: go(async (c) => {
      const { tenant } = visitorOf(c);
      const b = await kit.body(c, AgainBody, 16_000);
      await count(c, tenant, "pay", PAYS_PER_COMPANY);
      return { request: b.request, signature: b.signature, ...(await viaA2a(c, tenant, b, (t) => kit.stopped(c, t))) };
    }) },
    { method: "POST", path: "/v1/try/agents/asks/{id}/approve", summary: "Approves the demo's ask with the test CFO's passkey (the hands-on demo only), through the passport route's own approval (approveAsk(): SHA-256(\"purser/approve/v1\" || the request's SHA-256), exactly that request): { as: cfo, credential_id, assertion }. The second approval is never made here (403 second_elsewhere): it comes from another browser session, through POST /v1/try/agents/asks/{id}/invite and /v1/try/second/*.", need: "read", run: go(async (c) => {
      const { tenant, hex } = visitorOf(c);
      const id = c.params[0] ?? "";
      const db = new TenantDb(c.env.sql, tenant);
      if (!/^ask_[0-9a-f]{32}$/.test(id) || !(await db.one("agent_spend_asks", { id }))) throw new TryRefused(404, "not_found", "No such ask in this test company.");
      const b = await kit.body(c, ApproveDemoBody, 16_000);
      if (b.as === "second") throw new TryRefused(403, "second_elsewhere", "The second approver signs in another browser session: ask for the invite and open it on another device.");
      await count(c, tenant, "approve", APPROVALS_PER_COMPANY);
      // The test company's own rule: two people, unless its visitor switched it to the CFO alone (POST /v1/try/agents/rule).
      const alone = (await cfoAloneSince(db)) !== null;
      return await approveAsk(as(c, tenant, cfoId(hex), "cfo"), id, async () => ({ credential_id: b.credential_id, assertion: b.assertion }), (t) => kit.stopped(c, t), { cfoAlone: alone });
    }) },
    { method: "POST", path: "/v1/try/agents/rule", summary: "Switches this test company's ask rule to the CFO alone (the hands-on demo only, for a visitor with no second device): { asks: cfo_alone }. Recorded with its time and the visitor; from then on the test CFO's one passkey approval completes an ask (approveAsk under the CFO-alone rule, recorded as the CFO alone, never as two people). Every other company's asks always need two people. Answers { rule: cfo_alone, since, line }.", need: "read", run: go(async (c) => {
      const { tenant } = visitorOf(c);
      await kit.body(c, RuleBody, 200);
      const db = new TenantDb(c.env.sql, tenant);
      const who = c.caller!.user!;
      await c.env.sql.run("INSERT INTO try_ask_rules (tenant_id, id, cfo_alone_at, set_by) VALUES (?, 'asks', ?, ?) ON CONFLICT (tenant_id, id) DO NOTHING", [tenant, c.now.toISOString(), who]);
      const r = await cfoAloneSince(db);
      return { rule: "cfo_alone", since: r?.cfo_alone_at ?? null, line: CFO_ALONE_LINE };
    }) },
    { method: "POST", path: "/v1/try/agents/asks/{id}/invite", summary: "An invite for the second approver of the demo's ask, in another browser session (the hands-on demo only): {} once the test CFO approved it (409 cfo_first before). Answers { url, qr: { size, d }, expires_at, approver }: /try with the company, the ask and a one-time token (kept as its SHA-256 only, 10 minutes) in its fragment, and its QR code; an earlier unused invite for the ask ends. Sets a mark on this browser (the cookie __Host-purser_try_cfo, HttpOnly, its SHA-256 kept with the invite): this browser cannot open the invite.", need: "read", run: async (c) => { try {
      const { tenant, hex } = visitorOf(c);
      const id = c.params[0] ?? "";
      const db = new TenantDb(c.env.sql, tenant);
      const ask = /^ask_[0-9a-f]{32}$/.test(id) ? await db.one<{ status: string }>("agent_spend_asks", { id }) : null;
      if (!ask) throw new TryRefused(404, "not_found", "No such ask in this test company.");
      await kit.body(c, InviteBody, 200);
      if (ask.status === "waiting") throw new TryRefused(409, "cfo_first", "The test CFO approves the ask first; then the second approver is invited.");
      if (ask.status !== "first_approved") throw new TryRefused(409, "decided", `This ask was ${ask.status} already.`);
      await count(c, tenant, "invite", INVITES_PER_COMPANY);
      const token = randomToken(32), mark = randomToken(32), at = c.now.toISOString();
      const expires = new Date(c.now.getTime() + INVITE_MINUTES * 60_000).toISOString();
      await db.apply([
        // An earlier invite for this ask that nobody used ends now: one invite is open at a time.
        db.update("try_second_invites", { ask_id: id, used_at: null, expires_at: { op: ">", v: at } }, { expires_at: at }),
        db.insert("try_second_invites", { id: `inv_${hex16()}`, ask_id: id, token_sha256: await sha256Hex(token), mark_sha256: await sha256Hex(mark), created_by: cfoId(hex), created_at: at, expires_at: expires }),
      ]);
      const url = secondInviteUrl(c.env.origin, tenant, id, token);
      const r = kit.json(201, { url, qr: qrParts(url), expires_at: expires, approver: SECOND_APPROVER_NAME });
      r.headers.append("set-cookie", `${CFO_MARK_COOKIE}=${mark}; Path=/; Max-Age=${3 * 3600}; HttpOnly; Secure; SameSite=Strict`);
      return r;
    } catch (e) { return refusal(kit, e); } } },
    { method: "POST", path: "/v1/try/second/open", summary: "Another browser session opens the hands-on demo's second-approver invite (public; the link's fragment): { tenant, ask_id, invite }. Once only, within its 10 minutes, never from the test CFO's session (403 same_session) or the browser that made the invite (403 same_browser). Answers { session (this second session's secret, 10 minutes, kept as its SHA-256 only), session_expires_at, approver, ask: { id, amount_cents, currency, payee, request_sha256, challenge } }; 404 invite_unknown, 410 invite_used or invite_expired.", need: "public", run: go(async (c) => {
      const b = await kit.body(c, SecondOpenBody, 2_000);
      const db = await secondGate(c, b.tenant);
      await notTheCfosBrowser(c, b.tenant, null);
      const row = await db.one<InviteRow>("try_second_invites", { ask_id: b.ask_id, token_sha256: await sha256Hex(b.invite) });
      if (!row) return unknownInvite(c, "invite_unknown", "No such invite: ask the test CFO's screen for a new QR code.");
      await notTheCfosBrowser(c, b.tenant, row);
      if (row.opened_at || row.used_at) throw new TryRefused(410, "invite_used", "This invite was opened already; each one opens once. Ask the test CFO's screen for a new QR code.");
      if (row.expires_at <= c.now.toISOString()) throw new TryRefused(410, "invite_expired", "This invite has ended; ask the test CFO's screen for a new QR code.");
      const ask = await db.one<{ id: string; status: string; amount_cents: number; currency: string; payee: string; request_sha256: string }>("agent_spend_asks", { id: b.ask_id });
      if (!ask || ask.status !== "first_approved") throw new TryRefused(409, "decided", "This ask does not wait for a second approver.");
      const secret = randomToken(32), at = c.now.toISOString();
      const ends = new Date(c.now.getTime() + SECOND_SESSION_MINUTES * 60_000).toISOString();
      const n = await db.change(db.update("try_second_invites", { id: row.id, opened_at: null, used_at: null, expires_at: { op: ">", v: at } }, { opened_at: at, session_sha256: await sha256Hex(secret), expires_at: ends }));
      if (n !== 1) throw new TryRefused(410, "invite_used", "This invite was opened already; each one opens once.");
      return { session: secret, session_expires_at: ends, approver: SECOND_APPROVER_NAME,
        ask: { id: ask.id, amount_cents: ask.amount_cents, currency: ask.currency, payee: ask.payee, request_sha256: ask.request_sha256, challenge: approvalChallengeOf(ask.request_sha256) } };
    }) },
    { method: "POST", path: "/v1/try/second/approve", summary: "The second approver signs the hands-on demo's ask in their own browser session (public; the session POST /v1/try/second/open made): { tenant, ask_id, session, credential_id, x, y, assertion } with a passkey made in that session, new to the company (403 cfo_passkey for the test CFO's, 409 passkey_used for one that signed before), through approveAsk() (four eyes: a different person signs second). Never from the test CFO's session or browser (403 same_session, same_browser). Once per invite (410 invite_used); 401 second_session for a missing or wrong session, 410 invite_expired past its end.", need: "public", run: go(async (c) => {
      const b = await kit.body(c, SecondApproveBody, 16_000);
      const db = await secondGate(c, b.tenant);
      await notTheCfosBrowser(c, b.tenant, null);
      const row = await db.one<InviteRow>("try_second_invites", { ask_id: b.ask_id, session_sha256: await sha256Hex(b.session) });
      if (!row || !row.opened_at) return unknownInvite(c, "second_session", "This second session is not known: open the invite again from a new QR code.");
      await notTheCfosBrowser(c, b.tenant, row);
      if (row.used_at) throw new TryRefused(410, "invite_used", "This invite signed already; each one signs once.");
      if (row.expires_at <= c.now.toISOString()) throw new TryRefused(410, "invite_expired", "This second session has ended; ask the test CFO's screen for a new QR code.");
      const hex = b.tenant.slice("t_try_".length), user = secondId(hex), at = c.now.toISOString();
      // A passkey new to the company: never the test CFO's (by its id or its public key), never one that signed before.
      const held = await db.one<{ user_id: string }>("credentials", { credential_id: b.credential_id }) ?? await db.one<{ user_id: string }>("credentials", { x: b.x, y: b.y });
      if (held?.user_id === cfoId(hex)) throw new TryRefused(403, "cfo_passkey", "That is the test CFO's passkey; the second approver signs with a passkey of their own.");
      if (held) throw new TryRefused(409, "passkey_used", "That passkey signed before; a second approval is made with a passkey new to this test company.");
      await count(c, b.tenant, "approve", APPROVALS_PER_COMPANY);
      // The invite is claimed first (one signature per invite, also under two requests at once), released if the signature fails.
      if ((await db.change(db.update("try_second_invites", { id: row.id, used_at: null }, { used_at: at, credential_id: b.credential_id }))) !== 1) throw new TryRefused(410, "invite_used", "This invite signed already; each one signs once.");
      let stored = false;
      try {
        await person(c.env.sql, b.tenant, user, SECOND_APPROVER_NAME, "owner", c.now);
        stored = await storeKey(db, user, { credential_id: b.credential_id, x: b.x, y: b.y }, c.now);
        return await approveAsk(as(c, b.tenant, user, "owner"), b.ask_id, async () => ({ credential_id: b.credential_id, assertion: b.assertion }), (t) => kit.stopped(c, t));
      } catch (e) {
        if (stored) await dropKey(db, user, b.credential_id);
        await db.change(db.update("try_second_invites", { id: row.id, used_at: at, credential_id: b.credential_id }, { used_at: null, credential_id: null }));
        throw e;
      }
    }) },
  ];
}
