// What the month's end puts in the ledger, and for how long (1 January 2027; docs/month-end.md). A person pressed "book" on a line
// of ./monthEnd.ts; code had worked out the amount and the accounts, and they were kept with that press. The ledger's feed asks here
// what should stand now (src/ledger/feed.ts), and takes an entry back by itself once its reason is gone:
//
//   vat_back     the VAT of a bill unpaid for a year, until the bill is paid or leaves the books: then it may be claimed again
//   supplier     a bill of a supplier nobody accepted yet, owed on 31 December, until the supplier is accepted or the bill turned down
//   no_bill      a month's usual bill that did not come: owed on the last day, taken back on the first of the next; both go when it came
//
// Nothing here is read from a request, and nothing posts without a person's row.
import { z } from "zod";
import { waitsForSupplier, bookable } from "../ap/books.js";
import type { ApInvoiceRow } from "../ap/store.js";
import type { DB } from "../db/open.js";
import { sameName } from "../policy/fraudCore.js";
import type { LineInput } from "../ledger/core.js";

const Line = z.object({ account: z.string(), debit: z.number().int().positive().optional(), credit: z.number().int().positive().optional(), currency: z.string(), party: z.string().optional(), memo: z.string().optional(), vat_code: z.string().optional(), vat_cents: z.number().int().optional() }).strict();
const Booking = z.object({ why: z.enum(["vat_back", "supplier", "no_bill"]), date: z.string(), back_on: z.string().nullable(), description: z.string(), vendor: z.string(), doc_ref: z.string(), lines: z.array(Line).min(2) }).strict();
export type MonthEndBooking = z.infer<typeof Booking>;

export interface AnswerRow { id: string; month: string; kind: string; invoice_id: string | null; answer: "book" | "leave" | "open"; about: string; booking_json: string | null; by_person: string; at: string }
// A ledger opened read-only by an older build has no such table.
const has = (db: DB): boolean => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'month_end_answers'").get();
export const answerRows = (db: DB): AnswerRow[] => (has(db) ? db.prepare("SELECT * FROM month_end_answers ORDER BY at, id").all() as AnswerRow[] : []);
export const bookingOf = (r: Pick<AnswerRow, "booking_json">): MonthEndBooking | null => (r.booking_json ? Booking.parse(JSON.parse(r.booking_json)) : null);

const SETTLED = new Set(["paid", "paid_elsewhere", "rejected"]);
/** Whether the reason for a booking still stands. */
function stands(b: MonthEndBooking, r: AnswerRow, invoices: readonly ApInvoiceRow[]): boolean {
  if (b.why === "no_bill") return !invoices.some((i) => i.doc_kind === "invoice" && i.issue_date.slice(0, 7) === r.month && i.received_at > r.at && sameName(i.vendor, b.vendor) && bookable(i));
  const inv = invoices.find((i) => i.id === r.invoice_id);
  return !!inv && (b.why === "supplier" ? waitsForSupplier(inv) : bookable(inv) && !SETTLED.has(inv.status));
}

export const MONTH_END_KEY = "month-end|";
/** An entry that belongs to one month goes back in that month while it is open (src/ledger/feed.ts); VAT that may be claimed again counts on the day it may. */
export const backInItsMonth = (key: string): boolean => key.startsWith(`${MONTH_END_KEY}supplier|`) || key.startsWith(`${MONTH_END_KEY}no_bill|`);

/** What should stand in the ledger for what people answered, by its key. */
export function monthEndPosts(db: DB, invoices: readonly ApInvoiceRow[]): Map<string, { date: string; description: string; doc_ref: string; pair: LineInput[]; coded: true }> {
  const out = new Map<string, { date: string; description: string; doc_ref: string; pair: LineInput[]; coded: true }>();
  for (const r of answerRows(db)) {
    const b = r.answer === "book" ? bookingOf(r) : null;
    if (!b || !stands(b, r, invoices)) continue;
    const key = `${MONTH_END_KEY}${b.why}|${r.id}`, lines = b.lines.map((l) => Object.fromEntries(Object.entries(l).filter(([, v]) => v !== undefined)) as unknown as LineInput);
    out.set(key, { date: b.date, description: b.description, doc_ref: b.doc_ref, pair: lines, coded: true });
    if (b.back_on) out.set(`${key}|back`, { date: b.back_on, description: `${b.description}, taken back`, doc_ref: b.doc_ref, pair: lines.map(({ debit, credit, ...l }) => ({ ...l, ...(debit ? { credit: debit } : { debit: credit! }) })), coded: true });
  }
  return out;
}
