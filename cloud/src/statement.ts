// A supplier's statement of account beside the company's books (30 Dec 2026; docs/statement.md).
//   GET /v1/statements/{id}   the document of that id: what is on it and never came in, what was paid and still stands open
//                             there, what the books have and it does not, the credit notes not used yet, and a draft question
// A read, and nothing else: it makes no invoice, payment, hold, release or supplier, and sends no mail. The company is the
// caller's own (its engine, and TenantDb on the one query here: invariant 4), so another company's document is not there.
// The statement's text is the supplier's: data (invariant 6). What is answered was read and matched by code, no model.
import { unsureOf } from "./stands.js";
import type { StatementView } from "../../src/statement/ledger.js";
import type { Caller } from "./auth.js";
import type { TenantDb } from "./tenant.js";

interface StatementCtx { db: TenantDb | null; params: string[]; caller: Caller | null; env: { engine?: (tenantId: string) => { statement(id: string, paid: { id: string; on: string | null }[], refused: string[], unsure?: string[]): Promise<StatementView | null> } | null } }

/** What the company says it paid, or turned down, in its own process: it counts here as in the Finder (./finder.ts). */
export async function saidOutside(db: TenantDb): Promise<{ paid: { id: string; on: string | null }[]; refused: string[]; /** Of these a payment was sent and got no answer (./portalHome.ts). */ unsure: string[] }> {
  const unsure = [...await unsureOf(db, await db.select<{ id: string; status: string; body_json: string }>("invoices", { status: { in: ["waiting_cfo", "ready", "needs_review", "needs_vendor", "blocked", "rejected", "bank_file"] } }))];
  const marks = await db.select<{ invoice_id: string | null; did: string; paid_on: string | null }>("shadow_marks", { did: { in: ["paid", "rejected"] } }, { limit: 1000 });
  return { paid: marks.flatMap((m) => (m.did === "paid" && m.invoice_id ? [{ id: m.invoice_id, on: m.paid_on }] : [])), refused: marks.flatMap((m) => (m.did === "rejected" && m.invoice_id ? [m.invoice_id] : [])), unsure };
}

async function view(c: StatementCtx): Promise<StatementView | null> {
  const engine = c.env.engine?.(c.caller!.tenantId), id = c.params[0]!;
  if (!engine || !/^[A-Za-z0-9-]{1,40}$/.test(id)) return null;
  const { paid, refused, unsure } = await saidOutside(c.db!);
  return engine.statement(id, paid, refused, unsure);
}

export function statementRoutes<C extends StatementCtx>(kit: { json(status: number, body: unknown): Response }): { method: "GET"; path: string; summary: string; need: "read"; run: (c: C) => Promise<Response> }[] {
  return [
    { method: "GET", path: "/v1/statements/{id}", need: "read", summary: "A supplier's statement of account beside the company's own invoices, read and matched by code, never by a model: { stop (why nothing was compared: not_statement, no_text, not_opened, unknown_supplier, mixed_currency, no_currency; empty: compared), supplier, as_of, currency, total, check (fits, differs, no_total, unclear: whether its lines add up to its own total), read and left_out (lines), newer (a newer statement of this supplier), other_account (yes: it names another bank account than the one on file; the account itself is never answered), lists: { missing, paid_here, not_there, credits, questions (a number that only looks like one in the books is a question, never a match) }, draft (a question to the supplier for a person to send, or null) }. Amounts in integer cents. It reads only: no invoice, payment, hold or supplier is made or changed. 404 for a document that is not in this company.",
      run: async (c) => { const v = await view(c); return v ? kit.json(200, v) : kit.json(404, { error: "no such document in this company", code: "not_found" }); } },
  ];
}
