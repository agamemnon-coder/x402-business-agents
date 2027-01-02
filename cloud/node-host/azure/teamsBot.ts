// What Purser's bot in Teams writes: a message to one person, in the chat between the two or, in a chat of several, shown to that person
// alone; a change to one of its own messages, and taking it away. What it is asked comes in through ./teamsDoor.ts. It asks no right at
// Microsoft Graph: Teams lets it write only to somebody who has Purser's app, and only in a chat it was put in.
//   https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages (22 December 2026)
//   https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-api-reference (5 November 2026)
//
// Plain fetch, no kit of Microsoft's. A redirect is never followed and only Teams' own address is asked, so the token goes nowhere else.
// Each answer is read up to a size and checked with zod; what a refusal says is a kind of ours, never Microsoft's text.
import { z } from "zod";
import { readCapped } from "../../../src/workplace/http.js";
import { microsoft } from "../../../src/workplace/oauth.js";
import type { TokenSource } from "../managedIdentity.js";
import type { Fetch } from "./m365Graph.js";
import type { TeamsSettings } from "./teamsSettings.js";
import { proofOf } from "./teamsTies.js";

/** Microsoft's address for a program that has no message to answer to. An answer may name the region's own, on the same host. */
export const SERVICE = "https://smba.trafficmanager.net/teams";
const SCOPE = "https://api.botframework.com/.default";
const TIMEOUT_MS = 15_000, FRESH_MS = 5 * 60_000, MAX_ANSWER = 64 * 1024, LONGEST_WAIT_MS = 3_600_000;

/** not_there: this person has no app of Purser's in Teams, or blocked it. gone: the message or the chat is not there any more. busy: later. us: it does not take Purser's bot or what it sent. */
export type BotKind = "not_there" | "gone" | "busy" | "us";
export class BotRefused extends Error {
  /** `unsure`: it was asked, and nothing says whether it was done all the same. */
  constructor(readonly kind: BotKind, readonly status: number, readonly waitMs = 0, readonly unsure = false) { super(`Teams: ${kind}${status ? ` (${status})` : ""}`); this.name = "BotRefused"; }
}
export interface Chat { id: string; service: string }

const chatId = z.string().regex(/^[\x21-\x7e]{1,500}$/), Made = z.object({ id: chatId, serviceUrl: z.string().max(300).nullish() }), Sent = z.object({ id: chatId });
/** Teams' own address, or nothing: what an answer or a row names is only data. */
export function serviceOf(url: string | null | undefined): string | null {
  const m = /^(https:\/\/smba\.trafficmanager\.net\/[a-z0-9-]{1,30}(?:\/[0-9a-f-]{36})?)\/?$/i.exec(url ?? "");
  return m ? m[1]! : null;
}

export class Bot {
  private held: { token: string; until: number } | null = null;
  constructor(private readonly d: { settings: TeamsSettings; fetch: Fetch; now: () => Date; proof: TokenSource | null }) {}

  private async token(): Promise<string> {
    if (this.held && this.held.until - this.d.now().getTime() > FRESH_MS) return this.held.token;
    this.held = null;
    let status = 0;
    try {
      const r = await this.d.fetch(microsoft(this.d.settings.tenant).tokenUrl, { method: "POST", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({ grant_type: "client_credentials", client_id: this.d.settings.clientId, scope: SCOPE, ...(await proofOf(this.d)) }).toString() });
      ({ status } = r);
      const a = z.object({ access_token: z.string().min(1).max(16_384), expires_in: z.number().positive().max(172_800) }).safeParse(JSON.parse(new TextDecoder().decode(await readCapped(r, MAX_ANSWER, "Entra"))));
      if (r.ok && a.success) { this.held = { token: a.data.access_token, until: this.d.now().getTime() + a.data.expires_in * 1000 }; return this.held.token; }
    } catch { /* said below, without Microsoft's words */ }
    if (status === 401) this.d.proof?.forget();
    throw new BotRefused(status >= 400 && status < 500 && status !== 429 ? "us" : "busy", status);
  }

  private async ask(method: "POST" | "PUT" | "DELETE", service: string, path: string, body?: unknown): Promise<unknown> {
    const at = serviceOf(service);
    if (!at) throw new BotRefused("us", 0);
    const token = await this.token();
    let r: Response;
    try {
      r = await this.d.fetch(`${at}/v3/conversations${path}`, { method, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    } catch { throw new BotRefused("busy", 0, 0, true); }
    if (r.ok) {
      try { const t = new TextDecoder().decode(await readCapped(r, MAX_ANSWER, "Teams")); return t ? JSON.parse(t) as unknown : null; } catch { return null; }
    }
    await r.body?.cancel().catch(() => undefined);
    // The next one asks for a new token.
    if (r.status === 401) this.held = null;
    const wait = Number(r.headers.get("retry-after")), waitMs = Number.isFinite(wait) && wait > 0 ? Math.min(wait * 1000, LONGEST_WAIT_MS) : 0;
    // 412, 429, 502 and 504 are to be tried again (.../bots/how-to/rate-limit, 11 December 2026). The first two say that it was not taken. An
    // error of Teams' own, or of what stands before it, does not: the message may be there.
    const unsure = r.status >= 500 || r.status === 408;
    throw new BotRefused(r.status === 403 ? "not_there" : r.status === 404 ? "gone" : r.status === 412 || r.status === 429 || unsure ? "busy" : "us", r.status, waitMs, unsure);
  }

  /** The chat between the bot and one person, made where there is none. */
  async chat(person: string): Promise<Chat> {
    const { tenant, clientId } = this.d.settings;
    const a = Made.safeParse(await this.ask("POST", SERVICE, "", { bot: { id: `28:${clientId}` }, isGroup: false, tenantId: tenant, channelData: { tenant: { id: tenant } }, members: [{ id: person }] }));
    if (!a.success) throw new BotRefused("busy", 200);
    return { id: a.data.id, service: serviceOf(a.data.serviceUrl) ?? SERVICE };
  }
  /** The new message's id: with it, and only with it, it can be changed. */
  async post(c: Chat, activity: object): Promise<string> {
    const a = Sent.safeParse(await this.ask("POST", c.service, `/${encodeURIComponent(c.id)}/activities`, activity));
    // It went out, and nothing says which one it is: as one whose answer never came.
    if (!a.success) throw new BotRefused("busy", 0, 0, true);
    return a.data.id;
  }
  /**
   * To one person in a chat of several, where nobody else sees it ("Only you can see this message"); Teams takes it away after 24 hours. `about`:
   * the message of theirs, hidden from the others as well, that it answers. Never sent as an ordinary message instead: whoever calls this
   * decides what follows when Teams does not take it.
   *   https://learn.microsoft.com/en-us/microsoftteams/platform/agents-in-teams/targeted-messages (12 December 2026)
   */
  async whisper(c: Chat, to: string, activity: object, about: string | null): Promise<void> {
    await this.ask("POST", c.service, `/${encodeURIComponent(c.id)}/activities?isTargetedActivity=true`, { ...activity, recipient: { id: to }, ...(about ? { entities: [{ type: "targetedMessageInfo", messageId: about }] } : {}) });
  }
  async change(c: Chat, id: string, activity: object): Promise<void> { await this.ask("PUT", c.service, `/${encodeURIComponent(c.id)}/activities/${encodeURIComponent(id)}`, activity); }
  async remove(c: Chat, id: string): Promise<void> { await this.ask("DELETE", c.service, `/${encodeURIComponent(c.id)}/activities/${encodeURIComponent(id)}`); }
}
