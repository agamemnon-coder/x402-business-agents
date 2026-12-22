// "Change booking" (during-pilot item 1, 22 Dec 2026): a person who does the books sets the account, the cost centre and
// the VAT code of a bill. Nothing here can approve or pay: it writes one row in ap_booking_changes and one in the audit
// log, and the ledger follows (src/ledger/feed.ts). The amounts are the bill's own and are copied, never read from the
// request; the bill's row, its checks, its proposal, its holds and its approvals are not touched. The booking before stays
// readable in the same row, and in the ledger, where the old entry is taken back and never changed. A closed month is
// never posted into: the correction then lands in the first open month (src/ledger/core.ts postingDay).
//
// A VAT code is only accepted when it is the VAT the bill charges. A bill with 9% and 21% on one line is split by code
// into those two rates, once the person says it holds both: with the net and the VAT known, there is one such split.
import { z } from "zod";
import { audit, type Actor } from "../audit/log.js";
import { OWN_CODE, postingDay } from "../ledger/core.js";
import { VAT_CODES } from "../ledger/vat.js";
import type { DB } from "../db/open.js";
import { fromCents, toCents } from "../lib/money.js";
import { accrualVatCode, bookable, bookingRefusal, codedAccrual, foreignVat } from "./books.js";
import { EXPENSE_ACCOUNTS } from "./read.js";
import { apInvoice, type ApInvoiceRow, type StoredCoding } from "./store.js";

/** Both rates on one line, and the codes the two halves get. */
export const SPLITS: Record<string, readonly [string, string]> = { "P9+P21": ["P9", "P21"], "P9N+P21N": ["P9N", "P21N"] };

/** What a person may say about one line. Strict: a line that names anything else (an amount, a payee, a status) is refused. */
export const BookingLineInput = z.object({
  line_no: z.number().int().min(1).max(500),
  account: z.string().max(4),
  own_account: z.string().regex(OWN_CODE, "is a code of at most 20 letters and digits").nullable(),
  cost_centre: z.string().regex(OWN_CODE, "is a code of at most 20 letters and digits"),
  vat_code: z.string().max(12).nullable(),
}).strict();
export type BookingLineInput = z.infer<typeof BookingLineInput>;

export interface BookedLine { line_no: number; description: string; account: string; own_account: string | null; cost_centre: string; vat_code: string | null; net_cents: number; vat_cents: number }
export interface BookingChange { id: number; by: string; at: string; reason: string; before: BookedLine[]; after: BookedLine[] }

/** A bill's booking for a page: as it is, where a change would land, and what it was before each change. */
export interface BookingView { invoice_id: string; vendor: string; invoice_no: string; currency: string; total: string; in_books: boolean; /** The bill's own month, and the one a change lands in (the first open month). */ issued: string; posts_in: string; closed_through: string | null; lines: BookedLine[]; changes: BookingChange[] }

export class BookingRefused extends Error {}

const MONEY = /^\d+\.\d{2}$/;

/** How a bill is booked now, line by line: the coding the books use, or the engine's own one line. */
export function bookedLines(inv: ApInvoiceRow): BookedLine[] {
  if (inv.coding && codedAccrual(inv)) {
    return inv.coding.lines.map((l) => ({ line_no: l.line_no, description: l.description ?? "", account: l.account, own_account: l.own_account ?? null, cost_centre: l.cost_centre, vat_code: l.vat_code ?? foreignVat(l.net_cents, l.vat_cents, inv.reading?.vat_id), net_cents: l.net_cents, vat_cents: l.vat_cents }));
  }
  if (!MONEY.test(inv.total)) return [];
  const total = toCents(inv.total);
  const vat = MONEY.test(inv.tax) && toCents(inv.tax) > 0 && toCents(inv.tax) < total ? toCents(inv.tax) : 0;
  return [{ line_no: 1, description: "", account: inv.gl_account, own_account: null, cost_centre: inv.cost_centre, vat_code: vat ? accrualVatCode(total - vat, vat, inv.reading?.vat_id) : null, net_cents: total - vat, vat_cents: vat }];
}

/** Every change of one bill's booking, the first one first. */
export function bookingChanges(db: DB, invoiceId: string): BookingChange[] {
  return (db.prepare("SELECT id, before_json, coding_json, changed_by, reason, changed_at FROM ap_booking_changes WHERE invoice_id = ? ORDER BY id").all(invoiceId) as { id: number; before_json: string; coding_json: string; changed_by: string; reason: string; changed_at: string }[])
    .map((r) => ({ id: r.id, by: r.changed_by, at: r.changed_at, reason: r.reason, before: JSON.parse(r.before_json) as BookedLine[], after: (JSON.parse(r.coding_json) as StoredCoding).lines.map((l) => ({ line_no: l.line_no, description: l.description ?? "", account: l.account, own_account: l.own_account ?? null, cost_centre: l.cost_centre, vat_code: l.vat_code, net_cents: l.net_cents, vat_cents: l.vat_cents })) }));
}

/** Whether VAT is `rate`% of a net: within five cents (a bill rounds line by line), and never more than 1% of the net and a cent. */
const isRate = (net: number, vat: number, rate: number): boolean => Math.abs(Math.round((net * rate) / 100) - vat) <= Math.min(5, 1 + Math.floor(net / 100));

/** The one split of a net and its VAT into 9% and 21%, in whole cents, or null when both rates do not fit. */
export function splitRates(net: number, vat: number): { low: { net: number; vat: number }; high: { net: number; vat: number } } | null {
  const high = Math.round((100 * vat - 9 * net) / 12);
  if (high <= 0 || high >= net) return null;
  const highVat = Math.round((high * 21) / 100);
  const low = { net: net - high, vat: vat - highVat };
  return low.vat > 0 && Math.abs(Math.round((low.net * 9) / 100) - low.vat) <= 1 ? { low, high: { net: high, vat: highVat } } : null;
}

/** The lines one line becomes under what the person said, or BookingRefused. */
function apply(was: BookedLine, to: BookingLineInput): BookedLine[] {
  if (!Object.hasOwn(EXPENSE_ACCOUNTS, to.account)) throw new BookingRefused(`${to.account} is not an expense account: a bill is booked as a cost`);
  const next = { ...was, account: to.account, own_account: to.own_account, cost_centre: to.cost_centre };
  const amounts = `the VAT on this line is ${fromCents(was.vat_cents)} on ${fromCents(was.net_cents)}`;
  if (to.vat_code !== null && Object.hasOwn(SPLITS, to.vat_code)) {
    const s = splitRates(was.net_cents, was.vat_cents);
    if (!s) throw new BookingRefused(`this line is not 9% and 21% together: ${amounts}`);
    const [low, high] = SPLITS[to.vat_code]!;
    return [{ ...next, vat_code: low, net_cents: s.low.net, vat_cents: s.low.vat }, { ...next, vat_code: high, net_cents: s.high.net, vat_cents: s.high.vat }];
  }
  const code = to.vat_code === null ? null : Object.hasOwn(VAT_CODES, to.vat_code) ? VAT_CODES[to.vat_code]! : undefined;
  if (code === undefined || (code && code.kind !== "purchase")) throw new BookingRefused(`${to.vat_code} is not a VAT code for a purchase`);
  // Reverse charge and "no VAT" stand only on a line without VAT; a rate only on a line that charges that rate.
  if (code && (code.reverse || code.rate === 0) && was.vat_cents > 0) throw new BookingRefused(`"${code.label}" does not fit: ${amounts}`);
  if (code && !code.reverse && code.rate > 0 && (was.vat_cents === 0 || !isRate(was.net_cents, was.vat_cents, code.rate))) throw new BookingRefused(`this is not ${code.rate}% VAT: ${amounts}`);
  return [{ ...next, vat_code: code ? code.code : null }];
}

/**
 * Books a bill as the person says, or throws BookingRefused and changes nothing but the audit log. The caller posts the
 * books (syncLedger) and says in which month they land (`posts_in`).
 */
export function changeBooking(db: DB, invoiceId: string, a: { by: string; actor: Actor; reason: string; lines: unknown }, now = new Date()): { posts_in: string; lines: BookedLine[] } {
  try {
    return db.transaction(() => {
      if (a.actor !== "human" || !a.by.trim()) throw new BookingRefused("only a person changes how a bill is booked");
      const said = z.array(BookingLineInput).min(1).max(100).safeParse(a.lines);
      if (!said.success) {
        const i = said.error.issues[0]!;
        throw new BookingRefused(i.code === "unrecognized_keys" ? "only the account, the cost centre and the VAT code of a line can be changed" : `${String(i.path.at(-1) ?? "lines")} ${i.message}`);
      }
      const inv = apInvoice(db, invoiceId);
      if (!inv) throw new BookingRefused(`no invoice ${invoiceId.slice(0, 40)}`);
      if (inv.doc_kind === "credit_note" || !bookable(inv)) throw new BookingRefused("this bill is not in the books");
      const locked = bookingRefusal(db, inv);
      if (locked) throw new BookingRefused(locked);
      const before = bookedLines(inv);
      const by = new Map<number, BookingLineInput>();
      for (const l of said.data) {
        if (!before.some((b) => b.line_no === l.line_no)) throw new BookingRefused(`there is no line ${l.line_no} on this bill`);
        if (by.has(l.line_no)) throw new BookingRefused(`line ${l.line_no} is named twice`);
        by.set(l.line_no, l);
      }
      const after = before.flatMap((b) => { const to = by.get(b.line_no); return to ? apply(b, to) : [b]; }).map((l, i) => ({ ...l, line_no: i + 1 }));
      const sum = (ls: BookedLine[], k: "net_cents" | "vat_cents") => ls.reduce((n, l) => n + l[k], 0);
      // The amounts are the bill's own, whatever was said: checked once more before anything is written.
      const net = sum(before, "net_cents"), vat = sum(before, "vat_cents");
      if (sum(after, "net_cents") !== net || sum(after, "vat_cents") !== vat || net + vat !== toCents(inv.total)) throw new BookingRefused("the amounts of this bill would change");
      if (JSON.stringify(after) === JSON.stringify(before.map((l, i) => ({ ...l, line_no: i + 1 })))) throw new BookingRefused("it is already booked this way");
      const reason = a.reason.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 200);
      const open = after.some((l) => l.vat_code === null);
      const coding: StoredCoding = {
        status: open ? "needs_review" : "coded", source: inv.coding?.source ?? "fallback", overridden_by: null, refused_because: null, review: open ? "A line has no VAT code yet." : null, reason: "A person changed this booking.",
        lines: after.map(({ own_account, ...l }) => ({ ...l, ...(own_account ? { own_account } : {}) })), net_cents: net, vat_cents: vat, total_cents: net + vat,
      };
      db.prepare("INSERT INTO ap_booking_changes (invoice_id, before_json, coding_json, changed_by, reason, changed_at) VALUES (?, ?, ?, ?, ?, ?)").run(invoiceId, JSON.stringify(before), JSON.stringify(coding), a.by, reason, now.toISOString());
      const brief = (ls: BookedLine[]) => ls.map((l) => ({ account: l.account, own_account: l.own_account, cost_centre: l.cost_centre, vat_code: l.vat_code, net_cents: l.net_cents, vat_cents: l.vat_cents }));
      const posts_in = postingDay(db, (inv.issue_date || inv.received_at).slice(0, 10)).slice(0, 7);
      audit(db, "human", "ap.booking_changed", invoiceId, { by: a.by, reason, before: brief(before), after: brief(after), posts_in }, now);
      return { posts_in, lines: after };
    }).immediate();
  } catch (e) {
    if (e instanceof BookingRefused) audit(db, a.actor, "ap.booking_refused", invoiceId.slice(0, 40), { by: a.by.slice(0, 80), why: e.message }, now);
    throw e;
  }
}
