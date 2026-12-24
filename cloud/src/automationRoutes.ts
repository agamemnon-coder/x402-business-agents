// The routes of what runs by itself around Purser (24 Dec 2026): the webhook's deliveries, a test event and one more
// send (./webhookOutbox.ts, ./monitor.ts), and the read-only links for a calendar and a spreadsheet (./feeds.ts).
// Nothing here approves, pays or changes a payment. Making and stopping a link is a signed-in owner's with a fresh
// passkey assertion (./stepUp.ts), told to every owner.
import type { z } from "zod";
import type { Caller } from "./auth.js";
import { FeedBody, feedAnswer, FeedRefused, feedsOf, invoicesCsvAnswer, makeFeed, stopFeed, type FeedKind } from "./feeds.js";
import { testWebhook, type Outbound } from "./monitor.js";
import type { Sql } from "./store.js";
import type { TenantDb } from "./tenant.js";
import { lastDeliveries, OutboxRefused, sendAgain } from "./webhookOutbox.js";

export interface AutomationCtx { req: Request; params: string[]; db: TenantDb | null; now: Date; caller: Caller | null; env: { sql: Sql; origin: string; outbound?: Outbound; alerts?: { testMoney?: boolean } } }
export interface AutomationKit<C extends AutomationCtx> {
  json(status: number, body: unknown): Response;
  body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T>;
  /** Tells every owner and writes the security event (cloud/src/app.ts tellWhoHears). */
  tell(c: C, kind: string, detail: Record<string, string | null>): Promise<void>;
}
export interface AutomationRoute<C extends AutomationCtx> { method: "GET" | "POST" | "DELETE"; path: string; summary: string; need: "public" | "read" | "admin"; run: (c: C) => Promise<Response> }
/** The routes' bodies, for the API reference (cloud/src/app.ts BODIES). */
export const AUTOMATION_BODIES: Record<string, z.ZodType> = { "POST /v1/feeds": FeedBody };

export function automationRoutes<C extends AutomationCtx>(kit: AutomationKit<C>): AutomationRoute<C>[] {
  const guarded = (run: (c: C) => Promise<Response>) => async (c: C): Promise<Response> => {
    try { return await run(c); } catch (e) {
      if (e instanceof FeedRefused) return kit.json(e.status, { error: e.message, code: e.code });
      if (e instanceof OutboxRefused) return kit.json(e.status, { error: e.message, code: e.status === 404 ? "not_found" : "not_sent" });
      throw e;
    }
  };
  const open = (kind: FeedKind) => (c: C) => feedAnswer(c.env.sql, { token: c.params[0]!, kind, ip: c.req.headers.get("cf-connecting-ip") ?? "unknown", origin: c.env.origin, testMoney: c.env.alerts?.testMoney ?? true, now: c.now });
  return [
    { method: "GET", path: "/v1/webhook/deliveries", summary: "The signed webhook's last 20 events, newest first: { deliveries: [{ id, type, status (waiting: Purser sends it again at next_at; delivered; given_up; stopped: the webhook was replaced, removed or switched off), sends, last_status, created_at, last_attempt_at, next_at, can_send_again }] }. Never an event's body.", need: "admin", run: async (c) =>
      kit.json(200, { deliveries: await lastDeliveries(c.env.sql, c.caller!.tenantId) }) },
    { method: "POST", path: "/v1/webhook/test", summary: "Send one signed webhook.test event to the company's webhook now: { delivered, status } (the status the receiver answered; 0 when nothing answered). It holds nothing of the company and is not sent again. At most 10 an hour. One that arrives switches a webhook that was off back on.", need: "admin", run: async (c) =>
      kit.json(200, await testWebhook(c.env.sql, c.caller!.tenantId, c.now, c.env.outbound)) },
    { method: "POST", path: "/v1/webhook/deliveries/{id}/again", summary: "Send an event Purser gave up on once more, with the same id and body and a new signature, to the webhook it was for: { id, delivered, status }. 409 when that webhook was replaced or is off, or Purser is still sending it by itself.", need: "admin", run: guarded(async (c) =>
      kit.json(200, await sendAgain(c.env.sql, c.caller!.tenantId, c.params[0]!, c.now, c.env.outbound))) },
    { method: "GET", path: "/v1/feeds", summary: "The company's read-only links for a calendar and a spreadsheet, newest first: { links: [{ id, kind (sheet or calendar), with_names, created_by, created_at, last_used_at, revoked_at }] }. Never a link's address: that is shown once, when it is made.", need: "admin", run: async (c) =>
      kit.json(200, { links: await feedsOf(c.env.sql, c.caller!.tenantId) }) },
    { method: "POST", path: "/v1/feeds", summary: "Make a read-only link: { kind: sheet (the invoice list as CSV) | calendar (what is due, as iCalendar), with_names (calendar only: the suppliers' names in it; off unless set) }. Answers its address once. Anyone who has the address reads that file until the link is stopped. A signed-in owner after a fresh passkey assertion, never a key; every owner is told; at most 3 live links of a kind.", need: "admin", run: guarded(async (c) => {
      const made = await makeFeed(c.env.sql, c.caller!, await kit.body(c, FeedBody, 1_000), c.env.origin, c.now);
      await kit.tell(c, "feed_link.created", { link: made.id, link_kind: made.kind, supplier_names: made.with_names ? "yes" : "no" });
      return kit.json(201, { ...made, note: "the address is shown once" });
    }) },
    { method: "DELETE", path: "/v1/feeds/{id}", summary: "Stop a read-only link at once: its address answers 404 from now on. A signed-in owner after a fresh passkey assertion; every owner is told.", need: "admin", run: guarded(async (c) => {
      const was = await stopFeed(c.env.sql, c.caller!, c.params[0]!, c.now);
      await kit.tell(c, "feed_link.revoked", { link: was.id, link_kind: was.kind });
      return kit.json(200, { stopped: true });
    }) },
    { method: "GET", path: "/v1/invoices.csv", summary: "The company's invoices as CSV: invoice_number, supplier, amount, currency, due_day, status; at most 10,000, those due last first. No account number and no document. A read key as Authorization: Bearer, or as the password of Basic authentication (any user name), which Excel's Power Query keeps by itself.", need: "read", run: (c) => invoicesCsvAnswer(c.env.sql, c.db!) },
    { method: "GET", path: "/v1/feeds/{token}/invoices.csv", summary: "The invoice list behind a company's secret link (POST /v1/feeds, kind sheet), for a spreadsheet that cannot sign in: the same CSV as GET /v1/invoices.csv. Any link that is not live answers the same 404. HEAD is answered too.", need: "public", run: open("sheet") },
    { method: "GET", path: "/v1/feeds/{token}/due.ics", summary: "What is due behind a company's secret link (POST /v1/feeds, kind calendar), as iCalendar (RFC 5545): one all-day event per open invoice, at most 500, with the amount and a link to Purser Cloud, and the supplier's name only when the owner chose so. Any link that is not live answers the same 404. HEAD is answered too.", need: "public", run: open("calendar") },
  ];
}
