// Headless Purser's routes (docs/headless.md, docs/cloud.md "Headless"). Every route only reads or proposes, except the
// CFO's own: filing an ask into the engine (whose proposal the CFO then approves with the passkey on /approve/{id}),
// rejecting one, delegating, and making an auditor's link. Tenant-scoped (the caller's company, or the company a verified
// signature or token names), zod on every body, rate-limited (the router's per-key limit, and each public route's own).

import { z } from "zod";
import { ASK_KINDS } from "../../../src/headless/terms.js";
import { addressKey } from "../try/start.js";
import { acpAskTerms, AcpRefused, ap2Views } from "../../../src/headless/standards.js";
import { hasScope, withinRate, type Caller } from "../auth.js";
import type { EngineApi } from "../engine/api.js";
import type { Outbound } from "../monitor.js";
import type { Sql } from "../store.js";
import { TenantDb } from "../tenant.js";
import { accountingStatus } from "./accounting.js";
import { guardGate } from "../guard.js";
import { pilotPrecheck } from "../pilot.js";
import { askNow, askOrStop, askView, createAsk, fileAsk, HeadlessRefused, listAsks, oneAsk, proposerOf, rejectAsk, waitingCount } from "./asks.js";
import { AuditLinkBody, auditView, listAuditLinks, makeAuditLink, revokeAuditLink } from "./auditor.js";
import { answerIntent, intentFor, linkedCompany, SenderBody, slackCommand, teamsMessage, type TalkModel } from "./channels.js";
import { delegationView, draftDelegation, DraftBody, issueDelegation, IssueBody, revokeDelegation, type DelegationRow } from "./delegation.js";
import { KybBody, kybView, saveKyb } from "./kyb.js";
import { pushWaiting, subscribe, SubscriptionBody, unsubscribe } from "./push.js";
import { briefOf, statsOf } from "./stats.js";
import { createHash, randomBytes } from "node:crypto";

/** The talk intents that make an ask (cloud/src/headless/channels.ts answerIntent): they need the propose scope. */
const ASKING_INTENTS: ReadonlySet<string> = new Set(["pay_invoice", "stop_all_agents", "rule"]);

/** What a deployment sets for Headless Purser: Worker secrets and vars by name only (docs/headless.md). All optional. */
export interface HeadlessConfig {
  /** SLACK_SIGNING_SECRET: Purser's Slack app's signing secret. */
  slackSigningSecret?: string;
  /** TEAMS_OUTGOING_TOKENS: { <company slug>: <the outgoing webhook's base64 token> }, a Worker secret. */
  teamsTokens?: Record<string, string>;
  /** VAPID_PUBLIC_KEY (a var) and VAPID_PRIVATE_KEY (a secret): Web Push for the CFO app. */
  vapid?: { publicKey: string; privateKey: string; subject: string };
  /** An optional model for /v1/talk when the grammar finds nothing; its answer is parsed with zod and approves nothing. */
  talkModel?: TalkModel;
}

export interface HeadlessCtx {
  req: Request; url: URL; params: string[]; db: TenantDb | null; now: Date; caller: Caller | null;
  env: { sql: Sql; origin: string; rpId: string; sessionSecret: string; engine?: (tenantId: string) => EngineApi; mailDomain?: string; outbound?: Outbound; waitUntil?: (p: Promise<unknown>) => void; headless?: HeadlessConfig };
}
export interface HeadlessKit<C extends HeadlessCtx> {
  json(status: number, body: unknown): Response;
  body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T>;
  /** The request's raw text of one of `types`, capped (Slack and Teams sign the raw body); 415 for another type. */
  raw(c: C, types: readonly string[], maxBytes: number): Promise<string>;
  stopped(c: C, tenantId: string): Promise<string | null>;
  /** A person's passkey signed something that was taken (cloud/src/keyUse.ts). Never throws. */
  passkeyUsed?(c: C, kind: "agreement", u: { keyId: string; person: string; ref: string }): Promise<void>;
  freshPasskey(c: C): Promise<boolean>;
  displayName(c: C, user: string): Promise<string>;
  /** Tells every owner and writes the security event (cloud/src/app.ts tellOwners). */
  tellOwners(c: C, kind: string, detail: Record<string, string | null>): Promise<void>;
}
export interface HeadlessRoute<C extends HeadlessCtx> { method: "GET" | "POST"; path: string; summary: string; need: "public" | "read" | "propose" | "approve" | "admin"; run: (c: C) => Promise<Response> }

export const AskBody = z.strictObject({ kind: z.enum(ASK_KINDS), terms: z.unknown() });
export const TalkBody = z.strictObject({ message: z.string().min(1).max(500) });
const LinkBody = z.strictObject({ channel: z.enum(["slack", "teams"]), external_id: z.string().regex(/^[A-Za-z0-9:_.-]{2,80}$/) });
const AcpBody = z.strictObject({ checkout_session: z.unknown(), merchant: z.string().min(1).max(120).optional() });
/** The routes' bodies, for the API reference's schemas (cloud/src/app.ts BODIES). */
export const HEADLESS_BODIES: Record<string, z.ZodType> = {
  "POST /v1/headless/asks": AskBody, "POST /v1/talk": TalkBody, "POST /v1/headless/channels": LinkBody, "POST /v1/headless/email-senders": SenderBody,
  "POST /v1/headless/acp/checkout-sessions": AcpBody, "POST /v1/headless/delegations/draft": DraftBody, "POST /v1/headless/delegations": IssueBody,
  "POST /v1/headless/auditor-links": AuditLinkBody, "POST /v1/headless/kyb": KybBody, "POST /v1/headless/push/subscriptions": SubscriptionBody,
};

/** Public routes' own limits per address (the edge's limit holds too). */
export const PUBLIC_PER_MINUTE = { chat: 120, audit: 30 };

function refused(kit: { json(status: number, body: unknown): Response }, e: unknown): Response {
  if (e instanceof HeadlessRefused) {
    const r = kit.json(e.status, { error: e.message, code: e.code });
    if (e.status === 429) r.headers.set("retry-after", String(e.retryAfter));
    return r;
  }
  if (e instanceof AcpRefused) return kit.json(400, { error: e.message, code: "acp_refused" });
  throw e;
}
/** The caller's address as a counter's name: keyed with the day's salt, an IPv6 address by its /64 (../try/start.ts); never the address. */
const ip = (c: HeadlessCtx) => addressKey(c.env.sql, c.req.headers.get("cf-connecting-ip") ?? "unknown", c.now);
const sessionOwner = (c: HeadlessCtx, what: string) => {
  if (!c.caller || c.caller.kind !== "session" || !c.caller.user || c.caller.role !== "owner") throw new HeadlessRefused(403, "owner_session", `${what} is a signed-in owner's; an API key cannot`);
  return c.caller as Caller & { user: string };
};

export function headlessRoutes<C extends HeadlessCtx>(kit: HeadlessKit<C>): HeadlessRoute<C>[] {
  const go = (f: (c: C) => Promise<unknown>, status = 200) => async (c: C) => { try { return kit.json(status, await f(c)); } catch (e) { return refused(kit, e); } };
  const engineOf = (c: C) => c.env.engine?.(c.caller!.tenantId) ?? null;
  /** After an ask: the approvers' devices hear "N waiting for your Face ID" (no amounts), best effort, after the answer. */
  const told = (c: C, tenantId: string) => {
    if (!c.env.headless?.vapid || !c.env.outbound) return;
    const p = waitingCount(new TenantDb(c.env.sql, tenantId), c.now, c.env.engine?.(tenantId) ?? null).then((n) => pushWaiting({ sql: c.env.sql, outbound: c.env.outbound, vapid: c.env.headless!.vapid }, tenantId, n.total, c.now)).catch(() => undefined);
    if (c.env.waitUntil) c.env.waitUntil(p); else void p;
  };
  const ask = async (c: C, kind: (typeof ASK_KINDS)[number], terms: unknown, source: "api" | "acp") => {
    const out = await createAsk(c.env.sql, { tenantId: c.caller!.tenantId, kind, terms, source, by: proposerOf(c.caller), now: c.now, origin: c.env.origin });
    told(c, c.caller!.tenantId);
    return { ask: out, next: "The CFO files it and approves the exact terms with Face ID in the Purser app; nothing is paid or changed before." };
  };
  return [
    // ---- Asks -------------------------------------------------------------------------------------------------------
    { method: "POST", path: "/v1/headless/asks", summary: "An AI or an integration asks (the propose scope; a read-only key is refused, 403): { kind: payment | supplier | limit_change | rule | pause_agent, terms } (src/headless/terms.ts, parsed strictly; memos and names are data). Answers 201 { ask } with its terms, their SHA-256, and the CFO app's signing link; executed is always false. 30 a minute per key, 300 an hour per company. While the key to the company's papers is away: 409 (customer_key_unavailable or sealing_key_unavailable) and nothing is stored, but for pause_agent, kept with a fixed reason. Terms from an invoice of the company's own (extracted) and a new supplier are 403 agreement_missing (or another code of docs/pilot/agreement-gate.md) until the company's signed pilot agreement is recorded, as an upload is; nothing is stored.", need: "propose", run: go(async (c) => { const b = await kit.body(c, AskBody, 16_000); return ask(c, b.kind, b.terms, "api"); }, 201) },
    { method: "GET", path: "/v1/headless/asks", summary: "The company's asks, newest first (at most 200; ?status=waiting|filed|rejected|expired): each one's terms, SHA-256, source, status and links. Reads only.", need: "read", run: go(async (c) => ({ asks: await listAsks(c.db!, c.env.origin, c.now, c.url.searchParams.get("status") ?? undefined) })) },
    { method: "GET", path: "/v1/headless/asks/{id}", summary: "One ask: its exact terms, their SHA-256, where it came from, where it stands (status, and status_words for a person), the engine proposal it was filed as (with the approval screen's link), and payment: { proposal_id, status (waiting_for_cfo, being_paid, paid, rejected, expired, failed or unknown), status_words, paid, checked_at }, read from the engine now; null before a person filed it, paid null when it cannot be read. executed stays false: an ask never pays. 409 when its terms do not open (ask_does_not_open) or wait for a key that is away (ask_key_away); a stop then comes without its terms (key_away), and is filed as the stop of all agents: filed_as says so afterwards where the ask named one agent. Another company's ask is 404.", need: "read", run: go(async (c) => ({ ask: await askNow(await askOrStop(c.db!, c.params[0] ?? ""), c.env.origin, c.now, engineOf(c)) })) },
    { method: "GET", path: "/v1/headless/asks/{id}/ap2", summary: "A payment ask as AP2-shaped intent and cart mandates, labelled \"AP2-shaped, not AP2's wire format\" (no Verifiable Credential, no SD-JWT). 404 for another kind or another company's ask.", need: "read", run: go(async (c) => { const v = ap2Views(askView(await oneAsk(c.db!, c.params[0] ?? ""), c.env.origin, c.now)); if (!v) throw new HeadlessRefused(404, "not_a_payment", "only a payment ask has AP2 mandates"); return v; }) },
    { method: "POST", path: "/v1/headless/asks/{id}/file", summary: "The CFO, signed in (the approve scope; a key is refused), files a waiting ask into the company's engine as its own proposal: an invoice's payment, the emergency stop (stop all agents), a limit as a policy change (a loosening needs a fresh passkey check). Answers { ask, proposal (id, status, terms_sha256), approve_link }: the CFO then approves those exact terms with the passkey on /approve/{id}. Nothing is approved here. 409 with a code for what the engine does not take from an ask (needs_invoice, person_only, one_agent, unmapped_rule, acp_not_payable) or under the emergency stop.", need: "approve", run: go(async (c) => fileAsk(c.env.sql, c.caller, c.params[0] ?? "", c.now, c.env.origin, { engine: c.env.engine, freshPasskey: () => kit.freshPasskey(c), displayName: await kit.displayName(c, c.caller!.user ?? ""), stopped: () => kit.stopped(c, c.caller!.tenantId),
      beforePay: async (totals) => {
        const g = await guardGate(c.env.sql, c.caller!.tenantId, { route: "pay", proposal: null, fresh: () => kit.freshPasskey(c) });
        if (g) throw new HeadlessRefused(g.status, g.code, g.error);
        await pilotPrecheck(c.env.sql, c.caller!.tenantId, totals, c.now);
      } })) },
    { method: "POST", path: "/v1/headless/asks/{id}/reject", summary: "The CFO, signed in (the approve scope), rejects a waiting ask: nothing comes of it.", need: "approve", run: go(async (c) => rejectAsk(c.env.sql, c.caller, c.params[0] ?? "", c.now, c.env.origin)) },
    // ---- Talk ---------------------------------------------------------------------------------------------------------
    { method: "POST", path: "/v1/talk", summary: "Any AI, or a person by voice, talks to Purser (the read scope; an ask needs the propose scope): { message }, typed or spoken (the console's microphone sends the browser's transcript, never audio). A fixed grammar reads it in English or Dutch (pay invoice X, what is waiting, brief, would €1,250 to a new supplier pass?, stop all agents, rule: ...); an optional model is asked only when the grammar finds nothing, and its answer is parsed with zod. Reads and dry runs answer from the records and the default rules; a sentence that would make an ask needs the propose scope (403 propose_scope otherwise) and becomes an ask with a signing link. Never approves; executed is always false.", need: "read", run: go(async (c) => {
      const b = await kit.body(c, TalkBody, 4_000);
      const { intent, by } = await intentFor(b.message, c.env.headless?.talkModel);
      // 13 Dec 2026 (voice): a person who may only read (the CFO's own session holds read and approve, not propose) can ask
      // what waits, the brief and a dry run; a sentence that makes an ask still needs the propose scope.
      if (ASKING_INTENTS.has(intent.intent) && !hasScope(c.caller!.scopes, "propose")) throw new HeadlessRefused(403, "propose_scope", "this sentence makes an ask, which needs the propose scope; the CFO approves on the approval screen with Face ID");
      const out = await answerIntent({ sql: c.env.sql, origin: c.env.origin, ...(c.env.engine ? { engine: c.env.engine } : {}) }, { tenantId: c.caller!.tenantId, intent, source: "talk", by: proposerOf(c.caller), now: c.now });
      if ("ask" in out) told(c, c.caller!.tenantId);
      return { ...out, read_by: by };
    }) },
    { method: "POST", path: "/v1/headless/slack", summary: "Slack's slash command (/purser): the request's signature is verified first (v0 HMAC with the signing secret, timestamp within five minutes; 401 otherwise), then the form is parsed. A workspace the company linked gets read answers and asks; an unlinked one, a sentence. Never approves. 30 a minute per workspace.", need: "public", run: go(async (c) => {
      if (!(await withinRate(c.env.sql, `chat-ip:${await ip(c)}`, c.now, { windowSec: 60, max: PUBLIC_PER_MINUTE.chat }))) throw new HeadlessRefused(429, "rate_limited", "too many requests; wait a minute");
      const text = await kit.raw(c, ["application/x-www-form-urlencoded"], 8_000);
      return slackCommand({ sql: c.env.sql, origin: c.env.origin, ...(c.env.engine ? { engine: c.env.engine } : {}), ...(c.env.headless?.slackSigningSecret ? { slackSecret: c.env.headless.slackSigningSecret } : {}) }, c.req.headers, text, c.now);
    }) },
    { method: "POST", path: "/v1/headless/teams/{company}", summary: "A Microsoft Teams outgoing webhook for one company: Authorization: HMAC over the raw body with that company's token is verified first (401 otherwise), then the message is parsed with zod. Read answers and asks only; never approves. 30 a minute per company.", need: "public", run: go(async (c) => {
      if (!(await withinRate(c.env.sql, `chat-ip:${await ip(c)}`, c.now, { windowSec: 60, max: PUBLIC_PER_MINUTE.chat }))) throw new HeadlessRefused(429, "rate_limited", "too many requests; wait a minute");
      const text = await kit.raw(c, ["application/json"], 16_000);
      return teamsMessage({ sql: c.env.sql, origin: c.env.origin, ...(c.env.engine ? { engine: c.env.engine } : {}), ...(c.env.headless?.teamsTokens ? { teamsTokens: c.env.headless.teamsTokens } : {}) }, (c.params[0] ?? "").toLowerCase(), c.req.headers, text, c.now);
    }) },
    { method: "GET", path: "/v1/headless/channels", summary: "The company's linked Slack workspaces and Teams teams (their ids, who linked them, when).", need: "admin", run: go(async (c) => ({ links: await c.db!.select("headless_channel_links", { removed_at: null }, { limit: 50 }) })) },
    { method: "POST", path: "/v1/headless/channels", summary: "A signed-in owner, with a fresh passkey check, links a Slack workspace (its team id) or a Teams team to the company: { channel: slack | teams, external_id }. 409 when that workspace is linked to a company already.", need: "admin", run: go(async (c) => {
      const who = sessionOwner(c, "linking a chat workspace");
      const b = await kit.body(c, LinkBody, 1_000);
      if (await linkedCompany(c.env.sql, b.channel, b.external_id)) throw new HeadlessRefused(409, "linked", "that workspace is linked to a company already");
      const id = `hl_${randomBytes(12).toString("hex")}`;
      await c.db!.apply([c.db!.insert("headless_channel_links", { id, channel: b.channel, external_id: b.external_id, linked_by: who.user, linked_at: c.now.toISOString(), removed_at: null })]);
      return { id, ...b };
    }, 201) },
    { method: "POST", path: "/v1/headless/channels/{id}/remove", summary: "A signed-in owner unlinks a chat workspace: its messages get nothing from then on.", need: "admin", run: go(async (c) => {
      sessionOwner(c, "unlinking a chat workspace");
      if ((await c.db!.change(c.db!.update("headless_channel_links", { id: c.params[0] ?? "", removed_at: null }, { removed_at: c.now.toISOString() }))) !== 1) throw new HeadlessRefused(404, "not_found", "no such link");
      return { id: c.params[0], removed: true };
    }) },
    { method: "GET", path: "/v1/headless/email-senders", summary: "The company's ask-mail allow-list (senders kept as SHA-256 of the lower-cased address, with a masked form) and the address: <slug>+asks@<MAIL_DOMAIN>.", need: "admin", run: go(async (c) => ({ address_pattern: "<slug>+asks@<MAIL_DOMAIN>", senders: await c.db!.select("headless_email_senders", { removed_at: null }, { limit: 200 }) })) },
    { method: "POST", path: "/v1/headless/email-senders", summary: "A signed-in owner, with a fresh passkey check, adds a sender to the ask-mail allow-list: { email }. Mail from it that passed SPF/DKIM/DMARC becomes a payment ask once the engine reads its PDF; mail from anyone else is a quarantined note.", need: "admin", run: go(async (c) => {
      const who = sessionOwner(c, "changing the ask-mail allow-list");
      const b = await kit.body(c, SenderBody, 1_000);
      const sha = createHash("sha256").update(b.email).digest("hex");
      if (await c.db!.one("headless_email_senders", { sender_sha256: sha, removed_at: null })) throw new HeadlessRefused(409, "listed", "that sender is on the list already");
      const id = `he_${randomBytes(12).toString("hex")}`;
      const masked = b.email.replace(/^(.).*(@.*)$/, "$1***$2");
      await c.db!.apply([c.db!.insert("headless_email_senders", { id, sender_sha256: sha, masked, added_by: who.user, added_at: c.now.toISOString(), removed_at: null })]);
      return { id, masked };
    }, 201) },
    { method: "POST", path: "/v1/headless/email-senders/{id}/remove", summary: "A signed-in owner removes a sender from the ask-mail allow-list.", need: "admin", run: go(async (c) => {
      sessionOwner(c, "changing the ask-mail allow-list");
      if ((await c.db!.change(c.db!.update("headless_email_senders", { id: c.params[0] ?? "", removed_at: null }, { removed_at: c.now.toISOString() }))) !== 1) throw new HeadlessRefused(404, "not_found", "no such sender");
      return { id: c.params[0], removed: true };
    }) },
    { method: "GET", path: "/v1/headless/quarantine", summary: "Quarantined notes: mail to the ask address from a sender not on the list, unauthenticated, without a PDF or over the day's limit (the sender as SHA-256, the reason, when). Nothing of it was kept or filed.", need: "admin", run: go(async (c) => ({ notes: await c.db!.select("headless_quarantine", {}, { order: ["at"], desc: true, limit: 200 }) })) },
    // ---- Standards ------------------------------------------------------------------------------------------------------
    { method: "POST", path: "/v1/headless/acp/checkout-sessions", summary: "An Agentic Commerce Protocol checkout as a proposal source (the propose scope): { checkout_session (as the merchant returned it), merchant? }. Read strictly (status ready_for_payment, a total, line items); answers 201 { ask } of kind payment. Purser does not complete an ACP checkout: it holds no delegated payment token and calls no merchant. 403 agreement_missing (or another code of docs/pilot/agreement-gate.md) until the company's signed pilot agreement is recorded.", need: "propose", run: go(async (c) => { const b = await kit.body(c, AcpBody, 32_000); return ask(c, "payment", acpAskTerms(b.checkout_session, b.merchant), "acp"); }, 201) },
    // ---- Delegation -----------------------------------------------------------------------------------------------------
    { method: "GET", path: "/v1/headless/delegations", summary: "The CFO's delegations: deputy, most per ask, currency, window, terms SHA-256, status (active, expired, revoked).", need: "read", run: go(async (c) => {
      // Who may stand in for the CFO is the owners' and the CFO's to read (the money-path review, 13 Dec 2026), not every read key's.
      if (!c.caller || c.caller.kind !== "session" || (c.caller.role !== "owner" && c.caller.role !== "cfo")) throw new HeadlessRefused(403, "owner_or_cfo", "an owner or the CFO, signed in, reads the delegations");
      return { delegations: (await c.db!.select<DelegationRow>("headless_delegations", {}, { order: ["signed_at"], desc: true, limit: 100 })).map((d) => delegationView(d, c.now)) };
    }) },
    { method: "POST", path: "/v1/headless/delegations/draft", summary: "The CFO, signed in, asks for a delegation's terms: { deputy (a person of the company, not a viewer), max_cents, currency, days (1 to 30) }. Answers the terms, their SHA-256 and the challenge the passkey signs, SHA-256(\"purser/delegate/v1\" || terms_sha256): never a payment approval. Stores nothing.", need: "approve", run: go(async (c) => draftDelegation(c.db!, c.caller, await kit.body(c, DraftBody, 2_000), c.now)) },
    { method: "POST", path: "/v1/headless/delegations", summary: "The CFO signs a delegation: { terms (a draft of the last 15 minutes), credential_id (the CFO's own passkey), assertion }. A record of who may prepare; it never makes the deputy an approver (only the CFO approves). ", need: "approve", run: go(async (c) => {
      const b = await kit.body(c, IssueBody, 16_000), out = await issueDelegation(c.db!, c.caller, b, c.env, c.now);
      await kit.passkeyUsed?.(c, "agreement", { keyId: b.credential_id, person: c.caller!.user!, ref: out.id });
      return out;
    }, 201) },
    { method: "POST", path: "/v1/headless/delegations/{id}/revoke", summary: "An owner or the CFO, signed in, revokes a delegation for good; the deputy is refused from then on.", need: "read", run: go(async (c) => revokeDelegation(c.db!, c.caller, c.params[0] ?? "", c.now)) },
    // ---- Auditor --------------------------------------------------------------------------------------------------------
    { method: "POST", path: "/v1/headless/auditor-links", summary: "An owner or the CFO, signed in, makes an auditor's read-only link, with a fresh passkey assertion: { days (1 to 30), label }. Answers its url once: /v1/headless/audit/{token}, signed (HMAC) and bound to this company and its row. Every owner is told, without the url. It ends when its maker is deactivated, erased or given another role.", need: "read", run: go(async (c) => {
      const link = await makeAuditLink(c.env.sql, c.caller, await kit.body(c, AuditLinkBody, 1_000), { secret: c.env.sessionSecret, origin: c.env.origin, now: c.now });
      await kit.tellOwners(c, "auditor_link.made", { link: link.id, label: link.label, ends: link.expires_at });
      return link;
    }, 201) },
    { method: "GET", path: "/v1/headless/auditor-links", summary: "An owner or the CFO, signed in, reads the company's auditors' links: each one's label, who made it, when it ends, and whether it is active, expired, revoked or ended (whoever made it is no active owner or CFO any more). Never a url: that is shown once.", need: "read", run: go(async (c) => listAuditLinks(c.env.sql, c.caller, c.now)) },
    { method: "POST", path: "/v1/headless/auditor-links/{id}/revoke", summary: "An owner or the CFO, signed in, ends an auditor's link at once, whoever made it. Every owner is told.", need: "read", run: go(async (c) => {
      const ended = await revokeAuditLink(c.env.sql, c.caller, c.params[0] ?? "", c.now);
      await kit.tellOwners(c, "auditor_link.revoked", { link: ended.id });
      return ended;
    }) },
    { method: "GET", path: "/v1/headless/audit/{token}", summary: "The auditor's view, by the signed link alone: the company's asks (canonical terms and SHA-256 to recompute), the CFO's delegations (terms, hash, challenge, signature and public key to verify), payments and refusals. Read only; an altered, ended, revoked or another company's token is 404. 30 a minute per address.", need: "public", run: go(async (c) => {
      if (!(await withinRate(c.env.sql, `audit-ip:${await ip(c)}`, c.now, { windowSec: 60, max: PUBLIC_PER_MINUTE.audit }))) throw new HeadlessRefused(429, "rate_limited", "too many requests; wait a minute");
      return auditView(c.env.sql, c.env.sessionSecret, c.params[0] ?? "", c.now);
    }) },
    // ---- The CFO app ------------------------------------------------------------------------------------------------------
    { method: "GET", path: "/v1/headless/stats", summary: "The CFO app's Stats from the company's records: cash on the stand-in bank, paid today (count and integer cents per currency), waiting for the CFO (asks and payment proposals), refused, the emergency stop. Test money only; with no engine in the cloud, no figures.", need: "read", run: go(async (c) => statsOf(c.db!, engineOf(c), c.now)) },
    { method: "GET", path: "/v1/headless/brief", summary: "The CFO app's Daily brief: the day in a few sentences from the same records as /v1/headless/stats.", need: "read", run: go(async (c) => briefOf(c.db!, engineOf(c), c.now)) },
    { method: "GET", path: "/v1/headless/push", summary: "Whether Web Push is on for the CFO app (VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY set) and the public key a device subscribes with.", need: "read", run: go(async (c) => ({ on: !!c.env.headless?.vapid, vapid_public_key: c.env.headless?.vapid?.publicKey ?? null, says: "N waiting for your Face ID (no amounts)" })) },
    { method: "POST", path: "/v1/headless/push/subscriptions", summary: "A signed-in person's device subscribes to Web Push: { endpoint (a push service's https URL: Apple, Google, Mozilla or Microsoft), keys: { p256dh, auth } }. Only an approver's devices are told, and only \"N waiting for your Face ID\".", need: "read", run: go(async (c) => subscribe(c.db!, c.caller, await kit.body(c, SubscriptionBody, 2_000), c.now), 201) },
    { method: "POST", path: "/v1/headless/push/subscriptions/{id}/remove", summary: "A signed-in person removes one of their devices from Web Push.", need: "read", run: go(async (c) => unsubscribe(c.db!, c.caller, c.params[0] ?? "", c.now)) },
    // ---- Accounting and KYB -----------------------------------------------------------------------------------------------
    { method: "GET", path: "/v1/headless/accounting", summary: "The accounting sync adapters (Exact Online, Xero, NetSuite): each one's status, \"not connected\" until a company adds its own credentials. No credentials are held for any company.", need: "read", run: go(async () => ({ adapters: accountingStatus() })) },
    { method: "GET", path: "/v1/headless/kyb", summary: "The company's KYB in the sandbox (labelled: no register checked, no document uploaded, nothing sent): company details, beneficial owners, document placeholders, status.", need: "admin", run: go(async (c) => kybView(c.db!)) },
    { method: "POST", path: "/v1/headless/kyb", summary: "A signed-in owner saves the sandbox KYB: { company: { legal_name, registration_no, country, address }, ubos: [{ name, ownership_pct, country }] }. Status sandbox_complete once an owner is named; a practice form, never a verification.", need: "admin", run: go(async (c) => saveKyb(c.db!, c.caller, await kit.body(c, KybBody, 8_000), c.now)) },
  ];
}
