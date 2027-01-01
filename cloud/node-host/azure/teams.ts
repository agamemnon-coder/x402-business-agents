// Purser in Microsoft Teams, Outlook and the Microsoft 365 app (the design and what it does not protect: infra/azure/services/teams.md): a tab
// that shows an owner or the CFO what waits for them, one message in Teams for each payment that is kept up to date, and a pane beside a
// mail in Outlook that hands in its invoice (./teamsOutlook.ts). Nothing there approves or pays: every row and every message has one
// link, to the invoice in Purser, where the passkey signs.
//
// The part adds its routes to the Worker's own list, so the Worker's router decides who is asked in for most of them. Public for the
// router are the two pages and the button's pictures, which hold nothing; the address Microsoft sends a browser back to, which stores
// nothing; and what the two pages ask, which takes the token those programs get and no other (./teamsToken.ts), for a person who tied
// their account (./teamsTies.ts). No other route of Purser takes that token. The Worker on Cloudflare never loads this file.
import { z } from "zod";
import { cappedText } from "../../../src/lib/cappedBody.js";
import { plain } from "../../src/alertWords.js";
import { ROUTES } from "../../src/app.js";
import { AuthError, PasskeyRequired, withinRate } from "../../src/auth.js";
import { ConnectRefused } from "../../src/connect.js";
import { MORE_IN_CONSOLE } from "../../src/console.js";
import type { EventWords } from "../../src/consoleEvents.js";
import { randomToken, sha256Hex } from "../../src/crypto.js";
import { isDemoTenant } from "../../src/guest/guest.js";
import { logEvent } from "../../src/log.js";
import { KEY_CHANNELS, type KeyChannel } from "../../src/askKey.js";
import { ENGINE_MODE, engineStubs } from "../../src/engine/client.js";
import { placementLookup } from "../../src/engine/placement.js";
import { edgeKey } from "../../src/netKey.js";
import { NOTICE_WORDS, tellEveryOwner, type OwnerNoticeEnv } from "../../src/ownerNotice.js";
import { freezeState, FREEZE_THROUGH } from "../../src/platformFreeze.js";
import type { PaydayEngine } from "../../src/payday.js";
import { useSealingKeys } from "../../src/sealingEnv.js";
import { SECURITY_ROUTES } from "../../src/securityAudit.js";
import { freshPasskey, StepUpRequired } from "../../src/stepUp.js";
import { d1Sql, type Sql } from "../../src/store.js";
import { alertsOf, type Bindings } from "../../src/worker.js";
import type { TokenSource } from "../managedIdentity.js";
import type { Fetch } from "./m365Graph.js";
import { answerOf, askOf, helpAnswer, strangerAnswer } from "./teamsAsk.js";
import { Bot, BotRefused } from "./teamsBot.js";
import { callRoutes } from "./teamsCall.js";
import { teamsCard } from "./teamsCard.js";
import { Door, DoorShut, HEARD_MS, HEARD_TABLES, MOST_BYTES, type Heard } from "./teamsDoor.js";
import { laterColumn } from "./laterColumn.js";
import { forgetting, keyMessage, Notices, NOTICE_TABLES, NoticesBody } from "./teamsNotices.js";
import { outlookRoutes } from "./teamsOutlook.js";
import type { TeamsSettings } from "./teamsSettings.js";
import { langOf, tabHeaders, tabPage, themeOf } from "./teamsTab.js";
import { MAY_TIE, mayRead, TIE_DAYS, TIE_TABLES, Ties, type Asker, type Tied } from "./teamsTies.js";
import { TAB_CLIENTS, TabRefused, TabTokens } from "./teamsToken.js";
import { invoiceAnswer } from "./teamsPaper.js";
import { offerMessage, RoomBody, ROOM_TABLES, Rooms } from "./teamsRoom.js";
import { ASKS, toOf, translationAnswer, type Translations } from "./translate.js";
import { TRANSLATE_CSS, TRANSLATE_JS, translateWord } from "./translateView.js";
import { INVOICE_ID, paymentsOf, tabAnswer } from "./teamsView.js";
import { say } from "./teamsWords.js";

type Route = (typeof ROUTES)[number];
type Ctx = Parameters<Route["run"]>[0];

export interface TeamsDeps { settings: TeamsSettings; origin: string; sql: Sql; proof: TokenSource | null; tell: OwnerNoticeEnv; fetch?: Fetch; now?: () => Date; /** The paper in the reader's language (./translate.ts), where that part is on. */ translations?: Translations | null; /** Each company's own engine, for what is ready on its payment day; without one no chat shows that day. */ engine?: ((tenantId: string) => PaydayEngine) | null }
export interface Teams { /** "Ask for the key": the message in Teams to whoever is asked, where there is a bot. */ asks: KeyChannel | null; routes: Route[]; /** One round: rows that are no tie any more go, then everybody's messages, one person after the other. */ round(): Promise<void>; /** Nothing new is sent from here on. */ halt(): void }

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const CODE = /^[\x21-\x7e]{1,4096}$/, STATE = /^[A-Za-z0-9_-]{16,200}$/, USER = /^[A-Za-z0-9_-]{1,80}$/;
/** What one address, and one person, may ask of the tab's route in a minute; the page itself asks once. */
const PER_ADDRESS = 120, PER_PERSON = 30;
/** Questions in Teams: all of them come from a few addresses of Microsoft's, so the share of an address is a wide one, and a person's is counted once it is sure who it is. */
const DOOR_ADDRESS = 1_200, ASKS_A_MINUTE = 20;
/** The same for single invoices, one after the other down the list, and for what a pane follows while Purser reads (./teamsOutlook.ts): each its own share, so none takes another's. */
export interface Share { of: string; address: number; person: number }
const EACH: Share = { of: "teams-one", address: 400, person: 90 };
/** A paper in the reader's language: as often as in the portal. */
const READS: Share = { of: "teams-read", address: 60, person: ASKS.max };

/** An owner or the CFO, signed in with their passkey: never a key, an agent or another sign-in. */
function person(c: Ctx): { tenantId: string; user: string; owner: boolean } {
  const who = c.caller!;
  if (who.via && (MAY_TIE as readonly string[]).includes(who.role ?? "")) throw new PasskeyRequired("use Purser in Teams");
  if (who.kind !== "session" || who.via || !who.user || !(MAY_TIE as readonly string[]).includes(who.role ?? "") || isDemoTenant(who.tenantId)) throw new AuthError(403, "only a signed-in owner or CFO uses Purser in Teams");
  return { tenantId: who.tenantId, user: who.user, owner: who.role === "owner" };
}
/** Anybody who signed in with their passkey: who is no owner and no CFO ties an account to ask a colleague for their key, and for nothing else. */
function anyone(c: Ctx): ReturnType<typeof person> & { asksOnly: boolean } {
  const who = c.caller!;
  if (mayRead(who.role)) return { ...person(c), asksOnly: false };
  if (who.via) throw new PasskeyRequired("use Purser in Teams");
  if (who.kind !== "session" || !who.user || !who.role || isDemoTenant(who.tenantId)) throw new AuthError(403, "only a person who signed in ties a Teams account");
  return { tenantId: who.tenantId, user: who.user, owner: false, asksOnly: true };
}
/** And who gave the passkey in the last minutes: for what lets something out. */
async function personNow<P extends ReturnType<typeof person>>(c: Ctx, of: (c: Ctx) => P): Promise<P> {
  const p = of(c);
  if (!(await freshPasskey(c.env.sessionSecret, c.req, c.caller!, c.now, { signIn: false }))) throw new StepUpRequired();
  return p;
}
async function body<T>(c: Ctx, schema: z.ZodType<T>): Promise<T> {
  if (!/^application\/json\s*(?:;|$)/i.test(c.req.headers.get("content-type") ?? "")) throw new ConnectRefused(400, "send the body as JSON");
  const text = await cappedText(c.req, 8_192);
  let raw: unknown = null;
  try { raw = text === null ? null : JSON.parse(text); } catch { /* does not fit, below */ }
  const p = schema.safeParse(raw);
  if (!p.success) throw new ConnectRefused(400, "the body does not fit");
  return p.data;
}

/** The tables this part keeps for itself in the cloud's database; the Worker's own migrations know nothing of them. */
export async function teamsTables(sql: Sql): Promise<void> {
  for (const t of [...TIE_TABLES, ...NOTICE_TABLES, ...HEARD_TABLES, ...ROOM_TABLES]) await sql.run(t);
  // Both came after their table (1 Jan 2027).
  await laterColumn(sql, "teams_ties", "asks_only", "INTEGER NOT NULL DEFAULT 0"); await laterColumn(sql, "teams_rooms", "name", "TEXT");
}

export function teams(d: TeamsDeps): Teams {
  const now = d.now ?? (() => new Date()), fetch_: Fetch = d.fetch ?? ((u, i) => fetch(u, i)), { sql, origin, settings } = d;
  // To the owners and the CFO, one of whom it is: the messages in Teams stopped, and only this says so.
  const ended = async (t: { tenant_id: string; user_id: string }, why: "days" | "passkey"): Promise<void> => {
    const who = plain((await sql.first<{ display_name: string }>("SELECT display_name FROM users WHERE tenant_id = ? AND id = ?", [t.tenant_id, t.user_id]))?.display_name ?? "") || "A person in your company";
    await tellEveryOwner(d.tell, t.tenant_id, { kind: "teams.ended", actor: "purser", hook: "security.teams_ended", deciders: true, detail: { person: t.user_id },
      say: `${who} no longer sees in Microsoft Teams what waits in Purser, and gets no message there, also when a payment waits. ${why === "days" ? `A tie lasts ${TIE_DAYS} days, and this one is over.` : "The passkey this person had when the account was tied is gone, and the tie ended with it."}\n\nTo go on, that person signs in to Purser Cloud and ties the account again: Connections, Purser in Teams.\nThis notice approves nothing and carries no link.` }, now());
  };
  const ties = new Ties({ sql, settings, origin, fetch: fetch_, now, proof: d.proof, ended }), tokens = new TabTokens({ settings, fetch: fetch_, now });
  const bot = settings.notices ? new Bot({ settings, fetch: fetch_, now, proof: d.proof }) : null, door = new Door({ settings, fetch: fetch_, now });
  const notices = bot ? new Notices({ sql, ties, origin, now, bot }) : null, rooms = bot && d.engine ? new Rooms({ sql, bot, ties, origin, now, engine: d.engine }) : null;
  const event = (tenantId: string, kind: string, actor: string, of: string) => tellEveryOwner(d.tell, tenantId, { kind, actor, hook: `security.${kind.replace(".", "_")}`, detail: { person: of } }, now());
  const mine = async (p: ReturnType<typeof person>): Promise<Tied> => { const t = await ties.ofUser(p.tenantId, p.user); if (!t) throw new ConnectRefused(409, say("not_tied")); return t; };
  const view = async (p: ReturnType<typeof person>) => ({
    me: (await ties.ofUser(p.tenantId, p.user)) ? (await ties.list(p.tenantId, p.user))[0] ?? null : null,
    // Who else sees the company's payments in Teams: an owner's to know, and to end.
    others: p.owner ? (await ties.list(p.tenantId)).filter((t) => t.user !== p.user) : [],
    notices: notices ? await notices.view(p.tenantId, p.user) : null,
    // The chat that shows payment day; the offer only to the owner who put Purser there.
    chat: rooms ? await rooms.view(p.tenantId, p.user) : null,
    rule: "Teams, Outlook and Microsoft 365 show what waits, and beside a mail in Outlook an owner hands in its invoice. Nothing there can approve a payment: only the passkey in Purser can.",
  });
  /** Whose account the request's token is of, for a token that one of `programs` asked for; or the answer that refuses it. The two pages' own door: no other route takes such a token. */
  const tiedOf = (c: Ctx, programs: ReadonlySet<string>, share: Share = { of: "teams", address: PER_ADDRESS, person: PER_PERSON }): Promise<Tied | Response> => known(c, programs, share, (w) => ties.of(w));
  const known = async <P extends Asker>(c: Ctx, programs: ReadonlySet<string>, share: Share, of: (w: { directory: string; person: string }) => Promise<P | null>): Promise<P | Response> => {
    if (!(await withinRate(sql, `${share.of}-ip:${edgeKey(c.req.headers.get("cf-connecting-ip") ?? "unknown")}`, c.now, { windowSec: 60, max: share.address }))) return json(429, { error: "too many requests; wait a minute", code: "limit" });
    const token = /^Bearer (\S+)$/.exec(c.req.headers.get("authorization") ?? "")?.[1];
    if (!token) return json(401, { error: "Microsoft's token for this page is missing", code: "token" });
    let who;
    try { who = await tokens.who(token, programs); } catch (e) {
      if (!(e instanceof TabRefused)) throw e;
      logEvent("warn", "teams_token_refused", { why: e.message, ...(e.by ? { by: e.by } : {}) }, c.now);
      return e.kind === "away" ? json(503, { error: "Purser cannot look now; try again", code: "away" }) : json(401, { error: "Microsoft's token does not check", code: "token" });
    }
    // The same answer whether there never was a tie, it ended, or its person may not any more.
    const t = await of(who);
    if (!t) return json(403, { error: "this Microsoft account is not tied to anyone in Purser", code: "not_tied" });
    // Whose records are read or added to, and by whom, stands in the company's security log as for any other request.
    c.audit.tenant = t.tenant_id;
    c.audit.actor = t.user_id;
    if (!(await withinRate(sql, `${share.of}:${t.tenant_id}:${t.user_id}`, c.now, { windowSec: 60, max: share.person }))) return json(429, { error: "too many requests; wait a minute", code: "limit" });
    return t;
  };

  /** To one person in the chat they are in, and to nobody else there. */
  const only = async (h: Heard, says: object): Promise<void> => {
    if (h.kind === "personal") { await bot!.post(h.chat, says); return; }
    try { await bot!.whisper(h.chat, h.from, says, h.whispered ? h.id : null); } catch (e) {
      // Teams did not take it for this person alone: then in the chat between the two, and never for all to see.
      if (!(e instanceof BotRefused) || e.unsure || e.kind === "busy") throw e;
      await bot!.post(await bot!.chat(h.person!), says);
    }
  };
  /** Purser was put in a chat of several, or taken out of it. */
  const placed = async (c: Ctx, h: Heard): Promise<void> => {
    if (h.kind !== "group") return;
    if (h.action.startsWith("remove")) { const t = await rooms?.gone(h.chat.id); if (t) { c.audit.tenant = t; await tellEveryOwner(d.tell, t, { kind: "teams.room_off", actor: "purser", hook: "security.teams_room_off", detail: {} }, now()); } return; }
    if (!h.action.startsWith("add") || !h.person || h.from.startsWith("28:") || !(await withinRate(sql, `teams-ask:${h.person}`, c.now, { windowSec: 60, max: ASKS_A_MINUTE }))) return;
    const t = await ties.of({ directory: settings.tenant, person: h.person });
    if (t) { c.audit.tenant = t.tenant_id; c.audit.actor = t.user_id; }
    await only(h, !t ? strangerAnswer(langOf(h.locale), origin) : t.role === "owner" && await rooms?.offer(t.tenant_id, t.user_id, h.chat, h.name) ? offerMessage(t.lang, origin) : helpAnswer(t.lang, origin));
  };
  /** One question, answered to whoever asked it and to nobody else. */
  const asked = async (c: Ctx, h: Heard): Promise<void> => {
    if (!h.person || h.from.startsWith("28:") || !(await withinRate(sql, `teams-ask:${h.person}`, c.now, { windowSec: 60, max: ASKS_A_MINUTE }))) return;
    const t = await ties.of({ directory: settings.tenant, person: h.person });
    if (t) { c.audit.tenant = t.tenant_id; c.audit.actor = t.user_id; }
    await only(h, t ? await answerOf(sql, t, askOf(h.text), { now: c.now, origin }) : strangerAnswer(langOf(h.locale), origin));
  };

  const routes: Route[] = [
    ...outlookRoutes({ sql, origin, who: tiedOf }),
    ...callRoutes({ sql, origin, asker: (c, share) => known(c, TAB_CLIENTS, share, (w) => ties.asker(w)) }),
    { method: "GET", path: "/v1/teams/tab", summary: "The page of Purser's tab in Microsoft Teams, Outlook and the Microsoft 365 app. It holds nothing of a company; only those may show it in a frame.", need: "public", run: async (c) => {
      const nonce = randomToken(16);
      return new Response(tabPage({ origin, nonce, theme: themeOf(c.url.searchParams.get("theme")), lang: langOf(c.url.searchParams.get("lang")), ...(d.translations ? { more: { css: TRANSLATE_CSS, js: TRANSLATE_JS } } : {}) }), { status: 200, headers: tabHeaders(nonce) });
    } },
    { method: "GET", path: "/v1/teams/mine", summary: "What waits for the person whose Microsoft account this is: supplier, amount, due date, what the checks said and the state, in words. Authorization: Bearer <the token Teams, Outlook or Microsoft 365 gives the tab>, for an owner or CFO who tied that account in Purser. It only reads.", need: "public", run: async (c) => {
      const t = await tiedOf(c, TAB_CLIENTS);
      if (t instanceof Response) return t;
      const { items, cut, cut_paid } = await paymentsOf(sql, { tenantId: t.tenant_id, role: t.role }, c.now), lang = c.url.searchParams.get("lang");
      return json(200, tabAnswer(items, { now: c.now, origin, cut: cut || cut_paid, lang: lang ? langOf(lang) : t.lang }));
    } },
    { method: "GET", path: "/v1/teams/mine/{id}", summary: "One invoice for the person whose Microsoft account this is, as its page in Purser has it and less: what Purser read of it (of an account the last four), what the checks said, and why it is held: the two accounts, sums or copies side by side, or the sentence that was found, as quoted text. Authorization as on /v1/teams/mine. It only reads.", need: "public", run: async (c) => {
      const t = await tiedOf(c, TAB_CLIENTS, EACH);
      if (t instanceof Response) return t;
      const id = c.params[0]!, lang = c.url.searchParams.get("lang");
      // What the payment's page in Purser reads for the same person (GET /v1/engine/proposals/{id}). An engine that cannot say leaves the note away, not the invoice.
      const signed = async (proposal: string) => { try { return (await c.env.engine?.(t.tenant_id).proposal(proposal))?.signed_note ?? null; } catch { return null; } };
      const one = INVOICE_ID.test(id) ? await invoiceAnswer(sql, { tenantId: t.tenant_id, role: t.role }, id, { now: c.now, origin, lang: lang ? langOf(lang) : t.lang, signed }) : null;
      // The same answer for one that is not there and one of another company.
      if (!one) return json(404, { error: "no such invoice", code: "not_there" });
      const offer = await d.translations?.offer(t.tenant_id, id, one.lang);
      return json(200, offer ? { ...one, read_in: { to: offer.to, go: translateWord(offer.to, "go") } } : one);
    } },
    ...(d.translations ? [{ method: "POST", path: "/v1/teams/mine/{id}/translation", summary: "The words of one invoice beside themselves in the reader's language, for the person whose Microsoft account this is: { to: nl or en }, as on POST /v1/translate/invoices/{id}. For reading only: no check, amount or signature uses it. Authorization as on /v1/teams/mine.", need: "public", run: async (c: Ctx): Promise<Response> => {
      const t = await tiedOf(c, TAB_CLIENTS, READS);
      if (t instanceof Response) return t;
      const to = toOf(await body(c, z.unknown()));
      return to ? translationAnswer(d.translations!, t.tenant_id, c.params[0]!, to) : json(400, { error: "{ to } is nl or en", code: "to" });
    } } satisfies Route] : []),
    ...(bot ? [{ method: "POST", path: "/v1/teams/bot", summary: "Where Microsoft Teams brings what somebody asks Purser's bot: /due, /stopped or /why and an invoice's number. Authorization: Bearer <the token of Microsoft's bot service, for this bot and this message>; nobody else is heard. The answer goes to the asker alone, in Teams; this route itself answers {}. It reads, and nothing that is typed approves, pays or changes anything.", need: "public", run: async (c: Ctx): Promise<Response> => {
      if (!(await withinRate(sql, `teams-door:${edgeKey(c.req.headers.get("cf-connecting-ip") ?? "unknown")}`, c.now, { windowSec: 60, max: DOOR_ADDRESS }))) return json(429, { error: "too many requests; wait a minute", code: "limit" });
      if (!/^application\/json\s*(?:;|$)/i.test(c.req.headers.get("content-type") ?? "")) return json(400, { error: "send the body as JSON" });
      const text = await cappedText(c.req, MOST_BYTES);
      if (text === null) return json(413, { error: "the message is too large" });
      let h: Heard;
      try { h = await door.open(c.req.headers.get("authorization"), text); } catch (e) {
        if (!(e instanceof DoorShut)) throw e;
        logEvent("warn", "teams_door_refused", { why: e.message }, c.now);
        return json(e.status, { error: e.status === 503 ? "Purser cannot look now; try again" : "this is not for Purser's bot" });
      }
      // Once: whoever sends the same one again gets no second answer.
      if (h.id && (await sql.run("INSERT OR IGNORE INTO teams_heard (id_sha256, at) VALUES (?, ?)", [await sha256Hex(`${h.chat.id}\0${h.id}\0${h.type}`), c.now.getTime()])).changes !== 1) return json(200, {});
      try { if (h.type === "message" && h.id && h.kind !== "other") await asked(c, h); else if (h.type === "installationUpdate" && h.id) await placed(c, h); } catch (e) {
        // It was heard, and Teams does not take the answer. Nobody is asked to send it again.
        if (!(e instanceof BotRefused)) throw e;
        logEvent("warn", "teams_answer_failed", { kind: e.kind, status: e.status }, c.now);
      }
      return json(200, {});
    } } satisfies Route] : []),
    { method: "GET", path: "/v1/teams", summary: "Purser in Teams, for a signed-in owner or CFO: whether their Teams account is tied and until when, their messages' settings, and for an owner whose accounts are tied besides. Never a token.", need: "read", run: async (c) => { const p = anyone(c); return json(200, p.asksOnly ? { asks_only: true, me: (await ties.list(p.tenantId, p.user))[0] ?? null } : await view(p)); } },
    { method: "POST", path: "/v1/teams/tie", summary: "Start tying one's own Teams account: answers Microsoft's sign-in address. A signed-in owner or CFO after a fresh passkey assertion.", need: "read", run: async (c) => { const p = await personNow(c, anyone); await body(c, z.object({}).strict()); return json(200, await ties.start(p.tenantId, p.user)); } },
    { method: "GET", path: "/v1/teams/callback", summary: "Where Microsoft sends the browser back: hands the code and the state to the console, in the part of the address no server sees. Stores nothing.", need: "public", run: async (c) => {
      const q = c.url.searchParams, code = q.get("code") ?? "", state = q.get("state") ?? "";
      const out = new URLSearchParams(CODE.test(code) && STATE.test(state) ? { teams: "back", code, state } : { teams: "refused" });
      return new Response(null, { status: 302, headers: { location: `${origin}/#/connections?${out.toString()}`, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
    } },
    { method: "POST", path: "/v1/teams/finish", summary: "Finish tying: { code, state } by the person who started it. Kept is which account it is, no token. Every owner is told.", need: "read", run: async (c) => {
      const p = anyone(c), b = await body(c, z.object({ code: z.string().regex(CODE), state: z.string().regex(STATE) }).strict());
      // Another account than before: what was sent to the old one is not this one's, and a card it said yes to goes from its chat. The same one again goes on as it was.
      const cards = await rooms?.of(p.tenantId, p.user) ?? [];
      await ties.finish(p.tenantId, p.user, b.code, b.state, forgetting(p.tenantId, p.user), p.asksOnly);
      await rooms?.left(cards);
      await event(p.tenantId, p.asksOnly ? "teams.asks" : "teams.tied", p.user, p.user);
      return json(201, p.asksOnly ? { asks_only: true, me: (await ties.list(p.tenantId, p.user))[0] ?? null } : await view(p));
    } },
    { method: "DELETE", path: "/v1/teams/tie/{user}", summary: "Untie a Teams account: one's own, or as an owner anyone's. From then on it reads nothing and gets no message. No passkey is asked for closing. Every owner is told.", need: "read", run: async (c) => {
      const p = anyone(c), user = c.params[0]!;
      if (!USER.test(user) || (user !== p.user && !p.owner)) throw new AuthError(403, "only an owner unties somebody else's account");
      if (!(await ties.end(p.tenantId, user))) throw new ConnectRefused(404, say("no_tie"));
      const cards = await rooms?.of(p.tenantId, user) ?? [];
      await sql.batch(forgetting(p.tenantId, user));
      await rooms?.left(cards);
      await event(p.tenantId, "teams.untied", p.user, user);
      return json(200, p.asksOnly ? { asks_only: true, me: null } : await view(p));
    } },
    { method: "POST", path: "/v1/teams/notices", summary: "One's own messages in Teams: { on: true, quiet_from, quiet_to, summary_at } (times in Amsterdam, summary_at null for none) after a fresh passkey assertion, or { on: false }, which stops all of them and asks for none.", need: "read", run: async (c) => {
      const p = person(c), b = await body(c, NoticesBody);
      if (!notices) throw new ConnectRefused(409, say("no_notices"));
      if (!b.on) { await notices.off(p.tenantId, p.user); return json(200, await view(p)); }
      await personNow(c, person);
      await notices.on(await mine(p), b);
      // The first message at once, so the person sees whether it arrives.
      if (!(await freezeState(sql)).on) await notices.run(p.tenantId, p.user);
      return json(200, await view(p));
    } },
    ...(rooms ? [{ method: "POST", path: "/v1/teams/room", summary: "Show the company's payment day in the chat in Teams this owner put Purser in: { id } of the offer in GET /v1/teams, within a day, after a fresh passkey assertion. Counts and totals, no supplier; everybody in that chat reads it. Every owner is told.", need: "read", run: async (c: Ctx): Promise<Response> => {
      const p = person(c), b = await body(c, RoomBody);
      if (!p.owner) throw new AuthError(403, "only an owner shows the payment day in a chat");
      await personNow(c, person); await mine(p);
      await rooms.tie(p.tenantId, p.user, b.id);
      await event(p.tenantId, "teams.room_on", p.user, p.user);
      return json(201, await view(p));
    } } satisfies Route, { method: "DELETE", path: "/v1/teams/room/{id}", summary: "Stop showing the payment day in that chat in Teams, and take the last card away there: an owner or the CFO. No passkey is asked for closing. Every owner is told.", need: "read", run: async (c: Ctx): Promise<Response> => {
      const p = person(c);
      if (!RoomBody.safeParse({ id: c.params[0] }).success || !(await rooms.end(p.tenantId, c.params[0]!))) throw new ConnectRefused(404, say("no_room"));
      await event(p.tenantId, "teams.room_off", p.user, p.user);
      return json(200, await view(p));
    } } satisfies Route] : []),
  ];
  // Only to somebody who has the messages on: they said yes to being written to there. Also in their quiet hours, since a colleague is in a call now.
  const asks: KeyChannel | null = bot && notices ? async (a) => {
    const t = await ties.ofUser(a.tenantId, a.person);
    if (!t || !(await notices.view(a.tenantId, a.person)).on) return false;
    await bot.post(await bot.chat(t.person), keyMessage(t.lang, a.asks, a.url));
    return true;
  } : null;
  return { asks, routes, round: async () => {
    await ties.sweep();
    await sql.run("DELETE FROM teams_heard WHERE at < ?", [now().getTime() - HEARD_MS]);
    if ((await freezeState(sql)).on) return;
    await notices?.round();
    await rooms?.round();
  }, halt: () => { notices?.halt(); rooms?.halt(); } };
}

/** What the owners are told, in English and Dutch: the first goes in the notice, both in their list of what happened. */
const NOTICES: EventWords = {
  "teams.tied": ["A Teams account can now read what waits in Purser", "Een Teams-account kan nu lezen wat er wacht in Purser"],
  "teams.asks": ["Somebody tied their Teams account to ask a colleague for their key; it shows your colleagues' names and roles, and nothing else", "Iemand koppelde een Teams-account om een collega om de sleutel te vragen; het toont de namen en rollen van je collega's, en verder niets"],
  "teams.untied": ["A Teams account can no longer read anything in Purser", "Een Teams-account kan niets meer lezen in Purser"],
  "teams.room_on": ["A chat in Teams shows your payment day: counts and totals, to everybody in it", "Een chat in Teams laat je betaaldag zien: aantallen en totalen, aan iedereen erin"],
  "teams.room_off": ["The chat in Teams no longer shows your payment day", "De chat in Teams laat je betaaldag niet meer zien"],
  "teams.ended": ["The tie to a Teams account is over: no messages there any more", "De koppeling met een Teams-account is voorbij: daar komen geen berichten meer"],
};
/** How often everybody's messages are looked at; and how long a stop waits for the message under way. */
const EVERY_MS = 60_000, STOP_MS = 3_000;

/**
 * Switches it on in this process, once, before the first request: its tables, its routes among the Worker's, its card on the
 * console's page and its clock. After startM365 where both are on: that one sets the page's card, and this one adds its own to it.
 * `stop`: nothing new is sent, and the message under way is waited for, three seconds at most: a server that stops has payments to finish.
 */
export async function startTeams(o: { settings: TeamsSettings; bindings: Bindings; proof: TokenSource | null; everyMs?: number; translations?: Translations | null }): Promise<{ stop(): Promise<void> }> {
  const b = o.bindings, sql = d1Sql(b.DB);
  await useSealingKeys(b, sql).ready();
  const it = teams({ translations: o.translations ?? null, settings: o.settings, origin: b.ORIGIN, sql, proof: o.proof, engine: b.ENGINE && b.ENGINE_MODE === ENGINE_MODE ? engineStubs(b.ENGINE, placementLookup(sql)) : null, tell: { sql, outbound: (u, i) => fetch(u, i), alerts: alertsOf(b) } });
  await teamsTables(sql);
  if (it.asks) KEY_CHANNELS.teams = it.asks;
  ROUTES.push(...it.routes);
  for (const [kind, [en]] of Object.entries(NOTICES)) NOTICE_WORDS[kind] = en;
  MORE_IN_CONSOLE.events = { ...MORE_IN_CONSOLE.events, ...NOTICES };
  for (const r of ["POST /v1/teams/finish", "DELETE /v1/teams/tie/{user}", "POST /v1/teams/notices", "POST /v1/teams/room", "DELETE /v1/teams/room/{id}"]) SECURITY_ROUTES[r] = "access.change";
  // The first two only take reading away, and asking for a key moves no money: a frozen platform does not stop them (../../src/platformFreeze.ts).
  for (const r of ["DELETE /v1/teams/tie/{user}", "DELETE /v1/teams/room/{id}", "POST /v1/teams/its-me", "POST /v1/teams/its-me/{id}"]) (FREEZE_THROUGH as Set<string>).add(r);
  MORE_IN_CONSOLE.connections = teamsCard(MORE_IN_CONSOLE.connections);
  let under: Promise<void> | null = null;
  const timer = setInterval(() => {
    under ??= it.round().catch((e: unknown) => { logEvent("error", "teams_round_failed", { error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }).finally(() => { under = null; });
  }, o.everyMs ?? EVERY_MS);
  logEvent("info", "teams_on", { proof: "secret" in o.settings.proof ? "secret" : "identity", notices: o.settings.notices });
  return { stop: async () => {
    clearInterval(timer); it.halt();
    let late: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([under, new Promise((ok) => { late = setTimeout(ok, STOP_MS); })]);
    clearTimeout(late);
  } };
}
