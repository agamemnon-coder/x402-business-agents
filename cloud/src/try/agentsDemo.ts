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
//   POST /v1/try/agents/asks/{id}/approve     { as: cfo | second, credential_id, x?, y?, assertion }: approveAsk(), the
//                                              CFO's passkey first, then the second person's
//
// What is the demo's, and said so on the page:
// - The agent and the shop are Purser's demo, run on the server: the agent's composite key (Ed25519 + ML-DSA-65) is
//   derived for this test company only (HKDF from the deployment's session secret, the company's id) and never stored
//   or sent; it signs each request, and every check of it is the real one.
// - The visitor holds both passkeys: the test company's test CFO ("Test CFO (you)") and the second approver ("Second
//   approver (you, a labelled test passkey)"). Four eyes is the real rule (approveAsk: a different person signs second);
//   in this test company both people are the visitor, and the page says that in a real company the second is another
//   person (as the main run's labelled test passkey, src/config/brand.ts SECOND_APPROVER).
// A passkey stored before its first signature is removed again when that signature is refused, so a key nobody proved
// is never left in the company's trust.
//
// Only a session of a visitor's test company, its owner (the visitor), calls these: an API key, another role or any
// other company is refused (403 try_only). Every body is read with zod first; every row is the company's own (TenantDb).
import { hkdfSync, randomBytes } from "node:crypto";
import { z } from "zod";
import { compositeSigner, publicOf, type CompositeSigner } from "../../../src/crypto/compositeSig.js";
import { signSpend, SpendRequest } from "../../../src/agentpass/passportCore.js";
import { a2a, AgentPassRefused, ApproveAskBody, approveAsk, draft, IssueBody, issue, kya, type AgentPassCtx } from "../agentPassRoutes.js";
import { bump, type Caller } from "../auth.js";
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
export const SECOND_APPROVER_NAME = "Second approver (you, a labelled test passkey)";
/** Per test company, over its life. */
export const DRAFTS_PER_COMPANY = 10, PAYS_PER_COMPANY = 40, APPROVALS_PER_COMPANY = 20;

const B64U = z.string().regex(/^[A-Za-z0-9_-]+$/);
/** A P-256 coordinate: 32 bytes, base64url without padding. */
const COORD = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const NewKey = z.object({ credential_id: B64U.min(16).max(1400), x: COORD, y: COORD }).strict();
export const DraftDemoBody = NewKey;
export const PayBody = z.object({ kind: z.enum(["within", "over"]) }).strict();
export const AgainBody = z.object({ request: SpendRequest, signature: z.object({ ed25519: B64U.max(200), ml_dsa_65: B64U.max(6000) }).strict() }).strict();
export const ApproveDemoBody = z.object({ as: z.enum(["cfo", "second"]), credential_id: B64U.min(16).max(1400), x: COORD.optional(), y: COORD.optional(), assertion: ApproveAskBody.shape.assertion }).strict();
export const TRY_AGENT_BODIES: Record<string, z.ZodType> = {
  "POST /v1/try/agents/passport/draft": DraftDemoBody, "POST /v1/try/agents/passport": IssueBody, "POST /v1/try/agents/pay": PayBody,
  "POST /v1/try/agents/pay/again": AgainBody, "POST /v1/try/agents/asks/{id}/approve": ApproveDemoBody,
};

export interface TryAgentsCtx {
  env: { sql: Sql; origin: string; rpId: string; sessionSecret?: string };
  url: URL; params: string[]; caller: Caller | null; now: Date;
}
export interface TryAgentsKit<C extends TryAgentsCtx> {
  json(status: number, body: unknown): Response;
  body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T>;
  /** The company's emergency stop (cloud/src/app.ts companyStop): why nothing may be spent now, or null. */
  stopped(c: C, tenantId: string): Promise<string | null>;
}
export interface TryAgentsRoute<C extends TryAgentsCtx> { method: "GET" | "POST"; path: string; summary: string; need: "read"; run: (c: C) => Promise<Response> }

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

function refusal(kit: { json(status: number, body: unknown): Response }, e: unknown): Response {
  if (e instanceof AgentPassRefused) return kit.json(e.status, { error: e.message, code: e.code, message: e.message });
  throw e;
}

export function tryAgentRoutes<C extends TryAgentsCtx>(kit: TryAgentsKit<C>): TryAgentsRoute<C>[] {
  const go = (f: (c: C) => Promise<unknown>, status = 200) => async (c: C) => { try { return kit.json(status, await f(c)); } catch (e) { return refusal(kit, e); } };
  return [
    { method: "GET", path: "/v1/try/agents", summary: "The agent-to-agent demo of your test company (the hands-on demo only): { demo: { agent, shop, currency, per_payment_cents, per_day_cents, per_month_cents }, passport (its id, SHA-256, limits and validity, or null), asks (its asks: id, amount in integer cents, status), kya (the company's signed Know Your Agent card for it, or null) }. Reads only.", need: "read", run: go(async (c) => {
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
    { method: "POST", path: "/v1/try/agents/asks/{id}/approve", summary: "Approves the demo's ask with a passkey (the hands-on demo only), through the passport route's own approval (approveAsk(): SHA-256(\"purser/approve/v1\" || the request's SHA-256), exactly that request): { as: cfo (Test CFO (you), first) | second (Second approver (you, a labelled test passkey): a different person's account, as four eyes asks), credential_id, x?, y? (a new second passkey's P-256 key), assertion }. In this test company you hold both passkeys; in a real company the second is another person.", need: "read", run: go(async (c) => {
      const { tenant, hex } = visitorOf(c);
      const id = c.params[0] ?? "";
      const db = new TenantDb(c.env.sql, tenant);
      if (!/^ask_[0-9a-f]{32}$/.test(id) || !(await db.one("agent_spend_asks", { id }))) throw new TryRefused(404, "not_found", "No such ask in this test company.");
      const b = await kit.body(c, ApproveDemoBody, 16_000);
      await count(c, tenant, "approve", APPROVALS_PER_COMPANY);
      const user = b.as === "cfo" ? cfoId(hex) : secondId(hex);
      let stored = false;
      if (b.as === "second") {
        await person(c.env.sql, tenant, user, SECOND_APPROVER_NAME, "owner", c.now);
        const mine = await db.one<{ user_id: string }>("credentials", { credential_id: b.credential_id });
        if (!mine) {
          if (!b.x || !b.y) throw new TryRefused(400, "new_passkey", "A new second passkey comes with its public key (x, y).");
          stored = await storeKey(db, user, { credential_id: b.credential_id, x: b.x, y: b.y }, c.now);
        }
      }
      try {
        return await approveAsk(as(c, tenant, user, b.as === "cfo" ? "cfo" : "owner"), id, async () => ({ credential_id: b.credential_id, assertion: b.assertion }), (t) => kit.stopped(c, t));
      } catch (e) {
        if (stored && e instanceof AgentPassRefused) await dropKey(db, user, b.credential_id);
        throw e;
      }
    }) },
  ];
}
