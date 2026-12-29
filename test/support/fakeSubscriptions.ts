// Microsoft Graph's subscriptions and its notices, for the tests of cloud/node-host/azure/events*.ts: it asks an address for
// the validation token before it takes a subscription, keeps when one ends, and sends a notice as its reference prints one.
// Written from learn.microsoft.com/graph (read 29 Dec 2026); on a clock of the test's own, no network.
import { randomUUID } from "node:crypto";
import type { Answer, Asked } from "../../infra/azure/functions/events/receive.js";
import type { What } from "../../cloud/node-host/azure/eventsMessage.js";

const AT = "https://graph.microsoft.com/v1.0/subscriptions", DAY = 86_400_000;
export interface Sub { id: string; owner: string; resource: string; notificationUrl: string; lifecycleNotificationUrl: string; clientState: string; until: number; changeType: string }
type Door = (what: What, r: Asked) => Promise<Answer>;

export class FakeSubscriptions {
  readonly subs = new Map<string, Sub>();
  readonly calls: { method: string; url: string; token: string; body: Record<string, string>; redirect: string | undefined }[] = [];
  /** An answer in place of the next one to this method. */
  readonly next: { method: string; status: number; headers?: Record<string, string>; body?: unknown }[] = [];
  /** Tokens Microsoft takes, and whose they are. */
  readonly tokens = new Map<string, string>();
  constructor(readonly now: () => number, /** Who answers at the function's address. */ public door: Door) {}

  /** As the platform hands a request to the function: the query is decoded once. */
  async post(url: string, body: string | null): Promise<Answer> {
    const u = new URL(url), what = ({ "/m365/mail": "look", "/m365/lifecycle": "keep" } as const)[u.pathname];
    if (!what) return { status: 404, headers: {}, body: "" };
    return this.door(what, { method: "POST", query: Object.fromEntries(u.searchParams), body });
  }
  private async answersFor(url: string): Promise<boolean> {
    const token = `Validation: Testing client application reachability for subscription Request-Id: ${randomUUID()} +/=&é`;
    const a = await this.post(`${url}?validationToken=${encodeURIComponent(token)}`, null);
    return a.status === 200 && /^text\/plain\b/.test(a.headers["content-type"] ?? "") && a.body === token;
  }
  notice(s: Sub, over: object = {}): object {
    return { id: "lsgTZMr9KwAAA", subscriptionId: s.id, subscriptionExpirationDateTime: new Date(s.until).toISOString(), clientState: s.clientState, changeType: "created", resource: "users/u@t/messages/AAMkA", tenantId: randomUUID(), resourceData: { "@odata.type": "#Microsoft.Graph.Message", "@odata.id": "Users/u@t/Messages/AAMkA", id: "AAMkA" }, ...over };
  }
  /** Something came into the folder of these. */
  mail(...s: Sub[]): Promise<Answer> { return this.post(s[0]!.notificationUrl, JSON.stringify({ value: s.map((x) => this.notice(x)) })); }
  life(s: Sub, lifecycleEvent: string): Promise<Answer> { return this.post(s.lifecycleNotificationUrl, JSON.stringify({ value: [{ lifecycleEvent, subscriptionId: s.id, clientState: s.clientState, subscriptionExpirationDateTime: new Date(s.until).toISOString() }] })); }
  of(owner: string): Sub[] { return [...this.subs.values()].filter((s) => s.owner === owner && s.until > this.now()); }

  readonly fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const method = init.method!, token = (init.headers as Record<string, string>).authorization!.replace("Bearer ", ""), body = init.body ? JSON.parse(init.body as string) as Record<string, string> : {};
    this.calls.push({ method, url, token, body, redirect: init.redirect });
    const json = (status: number, b: unknown, headers: Record<string, string> = {}) => new Response(status === 204 ? null : JSON.stringify(b), { status, headers });
    const no = (status: number, code: string) => json(status, { error: { code, message: "words of theirs that may hold anything" } });
    const i = this.next.findIndex((n) => n.method === method);
    if (i >= 0) { const [n] = this.next.splice(i, 1); return json(n!.status, n!.body ?? { error: { code: "MadeUp" } }, n!.headers); }
    const owner = this.tokens.get(token);
    if (!owner) return no(401, "InvalidAuthenticationToken");
    if (method === "POST" && url === AT) {
      const until = Date.parse(body.expirationDateTime!);
      if (!(until > this.now()) || until - this.now() > 7 * DAY) return no(400, "InvalidRequest");
      for (const u of [body.notificationUrl!, body.lifecycleNotificationUrl!]) if (!(await this.answersFor(u))) return no(400, "ValidationError");
      const s: Sub = { id: randomUUID(), owner, resource: body.resource!, notificationUrl: body.notificationUrl!, lifecycleNotificationUrl: body.lifecycleNotificationUrl!, clientState: body.clientState!, changeType: body.changeType!, until };
      this.subs.set(s.id, s);
      return json(201, { id: s.id, resource: s.resource, changeType: s.changeType, expirationDateTime: new Date(until).toISOString(), clientState: s.clientState });
    }
    const s = this.subs.get(url.slice(AT.length + 1));
    if (!s || s.owner !== owner || s.until <= this.now()) return no(404, "ResourceNotFound");
    if (method === "DELETE") { this.subs.delete(s.id); return json(204, null); }
    if (method !== "PATCH") return no(405, "InvalidRequest");
    s.until = Date.parse(body.expirationDateTime!);
    return json(200, { id: s.id, expirationDateTime: new Date(s.until).toISOString() });
  };
}
