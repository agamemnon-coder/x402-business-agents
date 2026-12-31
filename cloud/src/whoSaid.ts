// Who said what about an invoice (31 Dec 2026; docs/cloud.md): what the reader, the checks, the Checker, the Coder, the Payer
// and a person each said, in order, from the company's own log, and who has to do something now.
//   GET /v1/invoices/{id}/who-said
// It only reads, and nothing in the engine reads it. Every event passes publicEvent (src/engine/events.ts) before it leaves:
// the raw rows hold whole account numbers and what a model wrote, and neither is ever sent or logged.
//
// NOT BUILT YET: the route answers 501, and 404 for an invoice that is not this company's. The route and its words in the API's description are fixed here, so what comes later
// changes this file alone.
import type { Caller } from "./auth.js";
import type { EngineApi } from "./engine/api.js";
import type { TenantDb } from "./tenant.js";

export interface WhoSaidCtx { db: TenantDb | null; now: Date; params: string[]; caller: Caller | null; env: { engine?: (tenantId: string) => Pick<EngineApi, "invoice"> } }

export interface WhoSaidRoute<C> { method: "GET"; path: string; summary: string; need: "read"; run: (c: C) => Promise<Response> }
export function whoSaidRoutes<C extends WhoSaidCtx>(kit: { json(status: number, body: unknown): Response }): WhoSaidRoute<C>[] {
  return [
    { method: "GET", path: "/v1/invoices/{id}/who-said", need: "read", summary: "What each agent, Purser's checks and a person said of one invoice, from the company's own log: { recorded (false: the log holds none of it), lines: [{ who, verdict, says, used (false: it did not count), overruled_by, rule, own_words (a model's own reason, as data), at }], ball: { who: purser, person, supplier or nobody, role, since } (who has to do something now) }. People stand by their role, never by name. It only reads.",
      run: async (c) => {
        const id = c.params[0]!, known = !!(await c.db!.one("invoices", { id })) || !!(await c.env.engine?.(c.caller!.tenantId).invoice(id));
        return known ? kit.json(501, { error: "this is not built yet", code: "not_built" }) : kit.json(404, { error: "no such invoice in this company", code: "not_found" });
      } },
  ];
}
