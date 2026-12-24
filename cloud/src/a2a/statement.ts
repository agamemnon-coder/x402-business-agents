// A supplier's statement of account (skill statement_of_account): its agent sends the invoices it has open, and reads back
// for each: received, in_review, paid or not_known. Nothing more, on purpose. Why an invoice waits, who signs, what the
// limit is and whether an amount or an account fits would tell a fraudster what to change; so a held invoice, one in
// review and one waiting for the CFO give the same answer, and an amount sent along is not compared, and not answered.
//
// Only invoices of the supplier the key is bound to are looked at. One of another supplier is not_known, as is one that
// does not exist. A line is never a new invoice: this reads, and writes nothing.
import { z } from "zod";
import { supplierBinding } from "../a2aCounterparty.js";
import type { InvoiceView } from "../engine/api.js";
import { A2aFault, type Supplier } from "./serve.js";
import type { PartCtx, TaskRow } from "./tasks.js";
import { V1_ERRORS } from "./v1.js";

/** At most this many lines in one statement. */
export const STATEMENT_LINES = 100;
type LineStatus = "received" | "in_review" | "paid" | "not_known";
const WORDS: Record<LineStatus, string> = {
  received: "The company has received this invoice.",
  in_review: "The company has this invoice and has not paid it yet.",
  paid: "The company has paid this invoice.",
  not_known: "Not known here under this number. If you did not send it yet, send it with invoice_submit.",
};
/** Of two documents with one number (a copy, one sent again) the one furthest along answers. */
/**
 * An invoice's number as compared here: src/lib/invoiceKey.ts invoiceKey, said again, since that file brings the engine's
 * policy code into the Worker's start (test/a2a-parts.test.ts holds the two equal).
 */
export const numberKey = (no: string): string => no.normalize("NFKC").replace(/\p{Cf}/gu, "").toUpperCase().replace(/\s*[‐-―−﹘﹣－-]\s*/g, "-").replace(/\s+/g, "");
const RANK: Record<LineStatus, number> = { not_known: 0, received: 1, in_review: 2, paid: 3 };

const Statement = z.object({
  lines: z.array(z.object({
    invoice_no: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9./_-]{0,47}$/),
    // Taken because a ledger's export has them; never compared and never answered.
    amount_cents: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(), currency: z.string().regex(/^[A-Z]{3}$/).optional(), due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }).strict()).min(1).max(STATEMENT_LINES),
}).strict();

export async function statementOfAccount(c: PartCtx, who: Supplier, args: unknown): Promise<Record<string, unknown>> {
  const p = Statement.safeParse(args);
  if (!p.success) throw new A2aFault(V1_ERRORS.invalidParams, "invalid_params", `statement_of_account takes lines: 1 to ${STATEMENT_LINES} of { invoice_no, amount_cents?, currency?, due_date? }; an invoice number is letters, digits, and . / _ -`);
  const rows = await c.db!.select<TaskRow>("a2a_tasks", { counterparty: who.binding }, { order: ["created_at", "id"], desc: true, limit: 1000 });
  const invoices = await c.env.engine?.(who.tenantId).invoices().catch(() => null) ?? null;
  if (!invoices) throw new A2aFault(V1_ERRORS.internal, "unavailable", "the company's record cannot be read right now; ask again later");

  const best = new Map<string, LineStatus>();
  const put = (no: string, s: LineStatus) => { const k = numberKey(no), had = best.get(k); if (!had || RANK[s] > RANK[had]) best.set(k, s); };
  // One its own agent filed is its own whatever name the record has for it now: an invoice held because its supplier is
  // not settled must not answer otherwise than one that is not held.
  const filed = new Map(rows.filter((r) => r.state === "filed" && r.invoice_id).map((r) => [r.invoice_id!, r]));
  for (const r of rows) if (r.state === "filing" || (r.state === "filed" && r.invoice_id)) put(r.invoice_no, "received");
  // One agreed for less (./offers.ts) stands as the invoice that took its place: the supplier agreed to that one itself.
  const agreed = new Map((await c.db!.select<{ invoice_id: string; replacement_id: string }>("a2a_offers", { counterparty: who.binding, state: "accepted" }, { order: ["made_at", "id"], desc: true, limit: 1000 })).map((o) => [o.invoice_id, o.replacement_id]));
  const byId = new Map(invoices.map((v) => [v.id, v]));
  // Each name bound once, however many invoices it sent.
  const own = new Set<string>();
  for (const name of new Set(invoices.map((v) => v.vendor))) if (name && (await supplierBinding(name)) === who.binding) own.add(name);
  for (const v of invoices) {
    const mine = filed.get(v.id);
    if (v.credit_note || !(mine || own.has(v.vendor))) continue;
    put(mine?.invoice_no ?? v.invoice_no, statusOf((v.status === "rejected" ? byId.get(agreed.get(v.id) ?? "") : null) ?? v));
  }
  return { lines: p.data.lines.map(({ invoice_no }) => { const status = best.get(numberKey(invoice_no)) ?? "not_known"; return { invoice_no, status, words: WORDS[status] }; }) };
}
/** Rejected is "received": the company has it, and why it goes no further is not told here. */
const statusOf = (v: InvoiceView): LineStatus => (v.status === "paid" ? "paid" : v.status === "rejected" ? "received" : "in_review");
