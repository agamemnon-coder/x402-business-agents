// Headless Purser's talk channels (docs/headless.md): a generic chat endpoint for any AI (POST /v1/talk), Slack's slash
// command, a Microsoft Teams outgoing webhook, and e-mail in. Each only reads or proposes: a message becomes an intent
// by Purser's fixed grammar (src/headless/terms.ts intentOf), and an intent is an answer from the records or an ask
// (./asks.ts createAsk). None approves, pays or changes anything; the CFO's passkey over the engine proposal's exact
// terms is the only yes (invariant 1).
//
// Slack and Teams only ask: each request's HMAC is verified first, over the raw body (Slack: v0, its signing secret and a
// timestamp within five minutes; Teams: the outgoing webhook's token), and only then is the body parsed, with zod, as
// data (invariants 5 and 6). The secrets are Worker secrets (SLACK_SIGNING_SECRET, TEAMS_OUTGOING_TOKENS), never in the
// database, the code or a log (invariant 7). Which company a workspace or team belongs to is the company's own link
// (headless_channel_links), set by an owner; an unlinked workspace gets nothing.
//
// E-mail in: <slug>+asks@<MAIL_DOMAIN>. Only a sender on the company's allow-list whose mail passed SPF/DKIM/DMARC at
// Cloudflare is taken: its PDF goes through the engine's own inbox (read and checked like any invoice), and a payment
// ask is made for the invoice. Any other mail produces nothing but a quarantined note (no file kept, the sender hashed).

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { SimulateQuery, simulatePayment } from "../../../src/lib/policySimulator.js";
import { Intent, intentOf, ruleDraftOf, TALK_HELP, type AskSource } from "../../../src/headless/terms.js";
import { withinRate } from "../auth.js";
import type { EngineApi } from "../engine/api.js";
import { fromAddressOf, headersOf, senderAuthOf, senderAuthWords } from "../mailAuth.js";
import { PilotRefused, reserveIntake } from "../pilot.js";
import type { Sql } from "../store.js";
import { TenantDb } from "../tenant.js";
import { createAsk, HeadlessRefused, isKeyAwayRefusal, waitingAsks, waitingCount } from "./asks.js";
import { briefOf } from "./stats.js";

/** An optional model that turns a message the grammar did not know into an intent. Its answer is untrusted: parsed with Intent. */
export type TalkModel = (message: string) => Promise<unknown>;

export interface TalkEnv { sql: Sql; origin: string; engine?: (tenantId: string) => EngineApi; talkModel?: TalkModel }

/** What a message asks, by the grammar, then (only if the grammar found nothing) by the model, whose answer zod parses. */
export async function intentFor(message: string, model?: TalkModel): Promise<{ intent: Intent; by: "grammar" | "model" }> {
  const g = intentOf(message);
  if (g.intent !== "help" || !model) return { intent: g, by: "grammar" };
  let raw: unknown;
  try { raw = await model(message.slice(0, 500)); } catch { return { intent: g, by: "grammar" }; }
  const p = Intent.safeParse(raw);
  return p.success ? { intent: p.data, by: "model" } : { intent: g, by: "grammar" };
}

/**
 * One intent answered for a company: reads answer from its records (counts and ids, no amounts in chat), and everything
 * else becomes an ask with a signing link. `executed: false` always.
 */
export async function answerIntent(env: TalkEnv, a: { tenantId: string; intent: Intent; source: AskSource; by: string; now: Date }) {
  const base = { intent: a.intent.intent, executed: false as const, money: "test money only" };
  switch (a.intent.intent) {
    case "what_is_waiting": {
      const db = new TenantDb(env.sql, a.tenantId);
      const n = await waitingCount(db, a.now, env.engine?.(a.tenantId) ?? null);
      const asks = await waitingAsks(db, env.origin, a.now, 10);
      return { ...base, text: `${n.total} waiting for the CFO's Face ID (${n.proposals} payment proposal${n.proposals === 1 ? "" : "s"}, ${n.asks} ask${n.asks === 1 ? "" : "s"}). Open ${env.origin}/app to review.`, waiting: n, asks };
    }
    case "pay_invoice": {
      const ask = await createAsk(env.sql, { tenantId: a.tenantId, kind: "payment", terms: { invoice_id: a.intent.invoice_id }, source: a.source, by: a.by, now: a.now, origin: env.origin });
      return { ...base, text: `Asked: pay ${a.intent.invoice_id}. Nothing is paid until the CFO approves the exact terms with Face ID: ${ask.signing_link}`, ask };
    }
    case "stop_all_agents": {
      const ask = await createAsk(env.sql, { tenantId: a.tenantId, kind: "pause_agent", terms: { agent: "all", reason: `asked over ${a.source}` }, source: a.source, by: a.by, now: a.now, origin: env.origin });
      return { ...base, text: `Asked: stop all agents. The CFO signs the emergency stop with Face ID: ${ask.signing_link}`, ask };
    }
    case "rule": {
      const draft = ruleDraftOf(a.intent.text);
      const ask = await createAsk(env.sql, { tenantId: a.tenantId, kind: "rule", terms: { text: a.intent.text, draft }, source: a.source, by: a.by, now: a.now, origin: env.origin });
      return { ...base, text: draft.kind === "limit" ? `Rule draft: ${draft.key} to ${draft.to} EUR. The CFO signs it with Face ID: ${ask.signing_link}` : `Kept as a draft the CFO reads (${draft.why}): ${ask.signing_link}`, ask };
    }
    case "simulate": {
      // The dry run on Purser Cloud's default rules: nothing is asked, stored or paid.
      const r = simulatePayment(SimulateQuery.parse({ amount_eur: a.intent.amount_eur, payee: a.intent.payee }));
      return { ...base, text: `${r.says} A dry run on the default rules: nothing is asked or paid.`, simulation: r };
    }
    case "brief": {
      // Read only: the same figures as the CFO app's Daily brief, from the company's own records.
      const b = await briefOf(new TenantDb(env.sql, a.tenantId), env.engine?.(a.tenantId) ?? null, a.now);
      return { ...base, text: b.text, brief: b };
    }
    default:
      return { ...base, text: TALK_HELP };
  }
}

/** The answer to a chat message, also when nothing can be asked because the key to the company's papers is away: that is said, not failed. */
async function chatText(env: TalkEnv, a: Parameters<typeof answerIntent>[1]): Promise<string> {
  try { return (await answerIntent(env, a)).text; } catch (e) {
    if (isKeyAwayRefusal(e)) return e.message;
    throw e;
  }
}

// ---- Slack ---------------------------------------------------------------------------------------------------------

/** Slack's request signing (api.slack.com/authentication/verifying-requests-from-slack): five minutes either way. */
export const SLACK_WINDOW_SEC = 300;

/** Whether a Slack request is Slack's: v0=HMAC-SHA256(secret, "v0:" + timestamp + ":" + body), within the window. */
export function slackSigned(secret: string | undefined, headers: Headers, body: string, now: Date): { ok: true } | { ok: false; why: string } {
  if (!secret) return { ok: false, why: "Slack is not set up on this deployment (SLACK_SIGNING_SECRET)" };
  const ts = headers.get("x-slack-request-timestamp") ?? "", sig = headers.get("x-slack-signature") ?? "";
  if (!/^\d{1,12}$/.test(ts) || !/^v0=[0-9a-f]{64}$/.test(sig)) return { ok: false, why: "no Slack signature" };
  if (Math.abs(now.getTime() / 1000 - Number(ts)) > SLACK_WINDOW_SEC) return { ok: false, why: "the Slack timestamp is outside five minutes (a replay, or a clock off)" };
  const want = `v0=${createHmac("sha256", secret).update(`v0:${ts}:${body}`).digest("hex")}`;
  return timingSafeEqual(Buffer.from(want), Buffer.from(sig)) ? { ok: true } : { ok: false, why: "the Slack signature does not match" };
}

const SlackCommand = z.object({ team_id: z.string().regex(/^T[A-Z0-9]{2,20}$/), user_id: z.string().regex(/^[UW][A-Z0-9]{2,20}$/), text: z.string().max(500), command: z.string().max(40).optional() }).passthrough();

// ---- Teams ---------------------------------------------------------------------------------------------------------

/** Whether a Teams outgoing webhook request is Teams': Authorization: HMAC base64(HMAC-SHA256(base64-decoded token, body)). */
export function teamsSigned(tokenB64: string | undefined, headers: Headers, body: string): { ok: true } | { ok: false; why: string } {
  if (!tokenB64) return { ok: false, why: "Teams is not set up for this company on this deployment (TEAMS_OUTGOING_TOKENS)" };
  const m = /^HMAC ([A-Za-z0-9+/=]{20,100})$/.exec(headers.get("authorization") ?? "");
  if (!m) return { ok: false, why: "no Teams signature" };
  const want = createHmac("sha256", Buffer.from(tokenB64, "base64")).update(body, "utf8").digest("base64");
  const a = Buffer.from(want), b = Buffer.from(m[1]!);
  return a.length === b.length && timingSafeEqual(a, b) ? { ok: true } : { ok: false, why: "the Teams signature does not match" };
}
const TeamsMessage = z.object({ type: z.literal("message"), id: z.string().min(1).max(200), timestamp: z.string().max(40), text: z.string().max(2000), from: z.object({ id: z.string().max(200) }).passthrough() }).passthrough();
/** How old a Teams message may be (its own timestamp), as Slack's signing window: a captured request is not replayed later. */
export const TEAMS_WINDOW_SEC = 300;
/** A Teams message without the bot's own mention (<at>Purser</at>) and markup: data, the grammar reads what is left. */
export const teamsText = (html: string): string => html.replace(/<at>[^<]*<\/at>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

/** The company a verified Slack workspace or Teams team belongs to, by the company's own link; null: unlinked, or the company is closed. */
export async function linkedCompany(sql: Sql, channel: "slack" | "teams", externalId: string): Promise<string | null> {
  const r = await sql.first<{ tenant_id: string }>("SELECT l.tenant_id FROM headless_channel_links l JOIN tenants t ON t.id = l.tenant_id WHERE l.channel = ? AND l.external_id = ? AND l.removed_at IS NULL AND t.closed_at IS NULL", [channel, externalId]);
  return r?.tenant_id ?? null;
}

/**
 * Whether this signed message is new: each is taken once. Counted under the message's own time, never the clock's, so the
 * second one always meets the first; a fixed window of the clock let a repeat through at its edge (24 Dec 2026). The row
 * outlives the minutes a signature is good for (cloud/src/privacy.ts keeps a day of them).
 */
const firstTime = (sql: Sql, id: string, sentMs: number): Promise<boolean> => withinRate(sql, `chat:once:${createHash("sha256").update(id).digest("hex")}`, new Date(sentMs), { windowSec: 1, max: 1 });

/** Chat messages a minute per workspace or team (a proposal is harmless, but a flood is not taken). */
export const CHAT_PER_MINUTE = 30;

export async function slackCommand(env: TalkEnv & { slackSecret?: string }, headers: Headers, body: string, now: Date) {
  const v = slackSigned(env.slackSecret, headers, body, now);
  if (!v.ok) throw new HeadlessRefused(401, "bad_signature", v.why);
  const p = SlackCommand.safeParse(Object.fromEntries(new URLSearchParams(body)));
  if (!p.success) throw new HeadlessRefused(400, "bad_request", "not a Slack slash command");
  const tenantId = await linkedCompany(env.sql, "slack", p.data.team_id);
  if (!tenantId) return { response_type: "ephemeral", text: "This Slack workspace is not linked to a Purser company. An owner links it in Purser Cloud (Settings, Headless)." };
  if (!(await withinRate(env.sql, `chat:slack:${p.data.team_id}`, now, { windowSec: 60, max: CHAT_PER_MINUTE }))) throw new HeadlessRefused(429, "rate_limited", "too many messages from this workspace; wait a minute");
  if (!(await firstTime(env.sql, `slack:${headers.get("x-slack-signature")}`, Number(headers.get("x-slack-request-timestamp")) * 1000))) throw new HeadlessRefused(409, "replayed", "this Slack command was taken already");
  const { intent } = await intentFor(p.data.text, env.talkModel);
  const text = await chatText(env, { tenantId, intent, source: "slack", by: `slack:${p.data.team_id}:${p.data.user_id}`, now });
  return { response_type: "ephemeral", text };
}

export async function teamsMessage(env: TalkEnv & { teamsTokens?: Record<string, string> }, slug: string, headers: Headers, body: string, now: Date) {
  // The signature first, by the slug's own token: an unknown company and a bad signature answer alike (no slug probing).
  const v = teamsSigned(env.teamsTokens?.[slug], headers, body);
  if (!v.ok) throw new HeadlessRefused(401, "bad_signature", "the Teams signature does not match");
  const t = await env.sql.first<{ id: string }>("SELECT id FROM tenants WHERE slug = ? AND closed_at IS NULL", [slug]);
  if (!t) throw new HeadlessRefused(401, "bad_signature", "the Teams signature does not match");
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { throw new HeadlessRefused(400, "bad_request", "not JSON"); }
  const p = TeamsMessage.safeParse(parsed);
  if (!p.success) throw new HeadlessRefused(400, "bad_request", "not a Teams message");
  // Replay (the money-path review, invariant 5): the message's own time within the window, and each message id once.
  const at = Date.parse(p.data.timestamp);
  if (!Number.isFinite(at) || Math.abs(now.getTime() - at) > TEAMS_WINDOW_SEC * 1000) throw new HeadlessRefused(401, "stale", "this Teams message is too old (or from the future); it is not taken");
  if (!(await firstTime(env.sql, `teams:${t.id}:${p.data.id}`, at))) throw new HeadlessRefused(409, "replayed", "this Teams message was taken already");
  if (!(await withinRate(env.sql, `chat:teams:${t.id}`, now, { windowSec: 60, max: CHAT_PER_MINUTE }))) throw new HeadlessRefused(429, "rate_limited", "too many messages from this team; wait a minute");
  const { intent } = await intentFor(teamsText(p.data.text), env.talkModel);
  const text = await chatText(env, { tenantId: t.id, intent, source: "teams", by: `teams:${createHash("sha256").update(p.data.from.id).digest("hex").slice(0, 16)}`, now });
  return { type: "message", text };
}

// ---- E-mail in -------------------------------------------------------------------------------------------------------

/** The company an ask address belongs to: <slug>+asks@<domain>; null for any other address. */
export function askAddressSlug(address: string, domain: string): string | null {
  const m = /^([a-z0-9][a-z0-9-]{1,40})\+asks@(.+)$/i.exec(address.trim());
  return m && m[2]!.toLowerCase() === domain.toLowerCase() ? m[1]!.toLowerCase() : null;
}
const senderKey = (from: string): string => createHash("sha256").update(from.trim().toLowerCase()).digest("hex");
const EMAIL = z.string().trim().toLowerCase().pipe(z.string().max(254).regex(/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/));
export const SenderBody = z.strictObject({ email: EMAIL });

/** At most this many ask e-mails a company takes in a day; past it, each is a quarantined note. */
export const ASK_MAILS_PER_DAY = 100;

export interface AskMail { to: string; from: string; raw: Uint8Array }

/**
 * An e-mail to a company's ask address. Taken only from a sender on its allow-list whose mail passed SPF/DKIM/DMARC at
 * Cloudflare (a From line alone is anyone's): its first PDF goes through the engine's inbox (read and checked like any
 * invoice) and a payment ask is made for the invoice it became. Anything else is a quarantined note and nothing more.
 */
export async function receiveAskMail(env: TalkEnv & { mailDomain?: string }, mail: AskMail, now: Date): Promise<{ outcome: "asked" | "quarantined" | "ignored"; reason: string; ask_id?: string }> {
  const slug = env.mailDomain ? askAddressSlug(mail.to, env.mailDomain) : null;
  if (!slug) return { outcome: "ignored", reason: "not an ask address" };
  const t = await env.sql.first<{ id: string }>("SELECT id FROM tenants WHERE slug = ? AND closed_at IS NULL", [slug]);
  if (!t) return { outcome: "ignored", reason: "no such company" };
  const db = new TenantDb(env.sql, t.id);
  const quarantine = async (reason: string) => {
    await db.apply([db.insert("headless_quarantine", { id: `hq_${randomBytes(12).toString("hex")}`, channel: "email", sender_sha256: senderKey(mail.from), reason, at: now.toISOString() })]);
    return { outcome: "quarantined" as const, reason };
  };
  if (!(await withinRate(env.sql, `askmail:${t.id}`, now, { windowSec: 86_400, max: ASK_MAILS_PER_DAY }))) return quarantine("over the day's ask e-mails");
  // The header From is what DMARC aligns with (src/lib/mailAuth.ts): it must be the envelope sender too, and on the
  // allow-list (the money-path review: an allow-listed envelope with another domain's passing From is not taken).
  // Only the header is read here (the Worker carries no e-mail parser: test/cloud-engine-bundle.test.ts); the engine's
  // inbox parses the whole message. Exactly one From line, or it is not taken; its address is read by the same function the
  // sender checks use (24 Dec 2026: the first <...> was taken here, also one inside a quoted name or a comment).
  if (headersOf(mail.raw).filter((h) => h.name === "from").length !== 1) return quarantine("not exactly one From line: not taken");
  const headerFrom = fromAddressOf(mail.raw);
  if (!headerFrom || headerFrom !== mail.from.trim().toLowerCase()) return quarantine("the From line is not the sender: not taken");
  const allowed = await db.one<{ id: string }>("headless_email_senders", { sender_sha256: senderKey(headerFrom), removed_at: null });
  if (!allowed) return quarantine("sender not on the company's allow-list");
  const auth = senderAuthOf(mail.raw);
  if (auth.verdict !== "pass") return quarantine(`sender authentication ${auth.verdict}: a From line alone proves nothing`);
  if (!/^content-type:[ \t]*application\/pdf\b/im.test(new TextDecoder("latin1").decode(mail.raw))) return quarantine("no PDF attached");
  const engine = env.engine?.(t.id);
  if (!engine) return quarantine("this company's engine runs on its own computer; the mail waits there");
  let invoiceId: string | null;
  // Counted, and asked, as every other way in is (../pilot.ts reserveIntake, ../pilotAgreement.ts); before 22 Dec 2026 it was not.
  let intake: () => Promise<void>;
  try { intake = await reserveIntake(env.sql, t.id, "mail", now); } catch (e) {
    if (e instanceof PilotRefused) return quarantine(e.message.slice(0, 300));
    throw e;
  }
  try {
    const got = await engine.upload({ bytes: mail.raw, filename: "ask-mail.eml", mime: "message/rfc822", sender_auth: senderAuthWords(auth) });
    invoiceId = got.invoice?.id ?? null;
    if (invoiceId && got.kind === "duplicate_document") await intake();
  } catch (e) { await intake().catch(() => undefined); return quarantine(`the inbox refused it: ${(e instanceof Error ? e.message : "refused").slice(0, 160)}`); }
  if (!invoiceId) { await intake().catch(() => undefined); return quarantine("the PDF is not an invoice Purser could read"); }
  let ask: { id: string };
  try {
    ask = await createAsk(env.sql, { tenantId: t.id, kind: "payment", terms: { invoice_id: invoiceId }, source: "email", by: `email:${senderKey(mail.from).slice(0, 16)}`, now, origin: env.origin });
  } catch (e) {
    if (!isKeyAwayRefusal(e)) throw e;
    return quarantine(`invoice ${invoiceId} is in, but no payment request was made: the key to this company's papers is not available now; pay it from the invoice, or ask again once the key is back`);
  }
  return { outcome: "asked", reason: "filed through the inbox; a payment ask waits for the CFO", ask_id: ask.id };
}
