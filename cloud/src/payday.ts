// The company's payment day (31 Dec 2026; docs/cloud.md): an owner chooses a weekday and an hour once; that day the page shows
// what can be paid, what can wait and what needs a person first, and one message says how many are ready.
//   GET  /v1/payday   the list, and the setting
//   POST /v1/payday   an owner sets the day, the hour and the short message on other working days
// Nothing here files, approves or pays: the page files with the batch route that exists, and the CFO signs as always. A clock
// that needs the engine gets PaydayEngine: two calls and no more, so a call that proposes or pays does not compile.
//
// NOT BUILT YET: both routes answer 501, after they refused whoever may not call them. The routes, the body and their words in
// the API's description are fixed here, so what comes later changes this file alone.
import { z } from "zod";
import { AuthError, type Caller } from "./auth.js";
import type { EngineApi } from "./engine/api.js";
import type { Sql } from "./store.js";
import type { TenantDb } from "./tenant.js";

const Payday = z.object({ weekday: z.number().int().min(1).max(5).nullable(), hour: z.number().int().min(7).max(18), brief: z.boolean() }).strict();
export const PAYDAY_BODIES: Record<string, z.ZodType> = { "POST /v1/payday": Payday };

export type PaydayEngine = Pick<EngineApi, "invoices" | "sync">;
export interface PaydayCtx { db: TenantDb | null; now: Date; caller: Caller | null; env: { sql: Sql; engine?: (tenantId: string) => PaydayEngine } }

/** The signed-in owner who sets it; a key, an agent, another role and a sign-in that only reads are refused. */
function owner(c: Caller): string {
  if (c.kind !== "session" || !c.user || c.via || c.role !== "owner") throw new AuthError(403, "only a signed-in owner sets the payment day; a key or an agent cannot");
  return c.user;
}

interface Kit<C> { json(status: number, body: unknown): Response; body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T> }
export interface PaydayRoute<C> { method: "GET" | "POST"; path: string; summary: string; need: "read" | "admin"; run: (c: C) => Promise<Response> }
export function paydayRoutes<C extends PaydayCtx>(kit: Kit<C>): PaydayRoute<C>[] {
  const later = () => kit.json(501, { error: "this is not built yet; nothing was changed", code: "not_built" });
  return [
    { method: "GET", path: "/v1/payday", need: "read", summary: "What the company can pay now, worked out by code: { on (false: this company has no engine), setting ({ weekday: 1 Monday to 5 Friday or null, hour, brief }, or null), may_set, may_file, heard (somebody gets the message), today, next_payday, now (ready, and due before the next payment day), later (ready, can wait), first (held: a person looks first), totals: [{ currency, total }] }. It files, approves and pays nothing.",
      run: async () => later() },
    { method: "POST", path: "/v1/payday", need: "admin", summary: "A signed-in owner sets the payment day (a key is refused, 403): { weekday: 1 Monday to 5 Friday, or null for no fixed day, hour: 7 to 18 in Amsterdam, brief: a short message on other working days when something was stopped or not signed in time }. It only says when the company is told: nothing is filed, approved or paid by it.",
      run: async (c) => { owner(c.caller!); await kit.body(c, Payday, 500); return later(); } },
  ];
}
