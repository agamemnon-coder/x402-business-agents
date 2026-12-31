// A question to a supplier about a stopped invoice (31 Dec 2026; docs/cloud.md): a person sends the mail from their own address
// and says here that they asked. Purser sends nothing and keeps no text of the mail, only a row of supplier_questions: for
// which findings, who, when, and the day to ask again.
//   GET  /v1/questions                the open ones
//   GET  /v1/invoices/{id}/question   one invoice's: whether there is a mail to send, what was asked, what may be the answer
//   POST /v1/invoices/{id}/question   a signed-in person says "I asked it", or closes the question
// Nothing here releases, rejects, corrects, proposes, approves or pays, and no check reads a row: the engine is only read.
//
// NOT BUILT YET: every route answers 501, after it refused whoever may not call it
// and 404 for an invoice that is not this company's. The routes, their bodies and their words
// in the API's description are fixed here, so what comes later changes this file alone.
import { z } from "zod";
import { AuthError, type Caller } from "./auth.js";
import type { EngineApi } from "./engine/api.js";
import type { TenantDb } from "./tenant.js";

const Question = z.object({ act: z.enum(["asked", "close"]), lang: z.enum(["nl", "en"]).optional(), ask_again_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "is a day like 2026-12-31").optional() }).strict();
export const QUESTION_BODIES: Record<string, z.ZodType> = { "POST /v1/invoices/{id}/question": Question };

/** What a route here is handed. The engine is two reads and no more: another call does not compile. */
export interface QuestionCtx { db: TenantDb | null; now: Date; params: string[]; caller: Caller | null; env: { engine?: (tenantId: string) => Pick<EngineApi, "invoice" | "invoices"> } }

/** The signed-in person who asked; a key, an agent and a sign-in that only reads are refused. */
function person(c: Caller): string {
  if (c.kind !== "session" || !c.user || c.via) throw new AuthError(403, "only a signed-in person says that a supplier was asked; a key or an agent cannot");
  return c.user;
}

/** Whether the caller's own company has this invoice: in its books here, or in its engine only, before the next sync. */
async function known(c: QuestionCtx): Promise<boolean> {
  const id = c.params[0]!;
  return !!(await c.db!.one("invoices", { id })) || !!(await c.env.engine?.(c.caller!.tenantId).invoice(id));
}

interface Kit<C> { json(status: number, body: unknown): Response; body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T> }
export interface QuestionRoute<C> { method: "GET" | "POST"; path: string; summary: string; need: "read" | "ap"; run: (c: C) => Promise<Response> }
export function questionRoutes<C extends QuestionCtx>(kit: Kit<C>): QuestionRoute<C>[] {
  const later = () => kit.json(501, { error: "this is not built yet; nothing was changed", code: "not_built" });
  const unknown = () => kit.json(404, { error: "no such invoice in this company", code: "not_found" });
  return [
    { method: "GET", path: "/v1/questions", need: "read", summary: "The questions to suppliers that are still open, at most 100: { items: [{ invoice_id, vendor, invoice_no, n (the first or second time), asked_at, asked_by_name, ask_again_on, due (that day has come), answer (ids of invoices that may be the answer) }] }.",
      run: async () => later() },
    { method: "GET", path: "/v1/invoices/{id}/question", need: "read", summary: "What to ask the supplier of a stopped invoice, written by code: { on (false: this company has no engine), draft ({ nl, en }, each { subject, body }; null: there is none), why_not (a code), asked: each time a person said they asked, candidates: [{ id, invoice_no, currency, total, points: [{ code, fits }] }] (later invoices that may be the answer) }. There is a draft only when the supplier alone can put it right; it never holds an account number, an address or a link. Purser sends nothing.",
      run: async (c) => ((await known(c)) ? later() : unknown()) },
    { method: "POST", path: "/v1/invoices/{id}/question", need: "ap", summary: "A signed-in person says that they asked the supplier, or closes the question (a key is refused, 403): { act: asked or close, lang, ask_again_on: a day 1 to 60 days ahead }. 409 with a code: not_askable, already_asked, after_second, not_open. It records what a person did: it writes to nobody and changes no invoice, check or payment.",
      run: async (c) => { person(c.caller!); await kit.body(c, Question, 500); return (await known(c)) ? later() : unknown(); } },
  ];
}
