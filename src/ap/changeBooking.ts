// "Change booking" (during-pilot item 1, 22 Dec 2026): a person who does the books sets the account, the cost centre and
// the VAT code of a bill. Nothing here can approve or pay: it writes one row in ap_booking_changes and one in the audit
// log, and the ledger follows (src/ledger/feed.ts). The amounts are the bill's own and are copied, never read from the
// request; the bill's row, its checks, its proposal, its holds and its approvals are not touched. The booking before stays
// readable in the same row, and in the ledger, where the old entry is taken back and never changed. A closed month is
// never posted into: the correction then lands in the first open month (src/ledger/core.ts postingDay).
//
// A VAT code is only accepted when it is the VAT the bill charges. A line that holds two kinds (9% and 21%, or one rate and
// a part without VAT) is split by code, once the person says which two: with the net and the VAT known, there is one such split.
//
// VAT of another country never becomes Dutch VAT to reclaim (24 Dec 2026). Almost any foreign rate can be written as a mix
// of 9% and 21%, so no line of a supplier with another country's VAT id is split; and where the VAT id is not Dutch, or none
// was read, a Dutch code needs the person's word that Dutch VAT was charged. Nothing is guessed from the rate.
import { z } from "zod";
import { audit, type Actor } from "../audit/log.js";
import { OWN_CODE, postingDay } from "../ledger/core.js";
import { VAT_CODES } from "../ledger/vat.js";
import type { DB } from "../db/open.js";
import { fromCents, toCents } from "../lib/money.js";
import { ACCRUAL } from "../ledger/billHistory.js";
import { takenOut } from "../ledger/feed.js";
import { accrualVatCode, bookable, bookingRefusal, codedAccrual, dutchVat, foreignVat, vatIdCountry } from "./books.js";
import { EXPENSE_ACCOUNTS } from "./read.js";
import { apInvoice, codersCoding, type ApInvoiceRow, type StoredCoding } from "./store.js";

/** Two kinds of VAT on one line, and the codes the two parts get. With P0: one rate and a part without VAT (a tax, a deposit, a tip). */
export const SPLITS: Record<string, readonly [string, string]> = { "P9+P21": ["P9", "P21"], "P9N+P21N": ["P9N", "P21N"], "P21+P0": ["P21", "P0"], "P9+P0": ["P9", "P0"], "P21N+P0": ["P21N", "P0"], "P9N+P0": ["P9N", "P0"] };

/** What a person may say about one line. Strict: a line that names anything else (an amount, a payee, a status) is refused. */
export const BookingLineInput = z.object({
  line_no: z.number().int().min(1).max(500),
  account: z.string().max(4),
  own_account: z.string().regex(OWN_CODE, "is a code of at most 20 letters and digits").nullable(),
  cost_centre: z.string().regex(OWN_CODE, "is a code of at most 20 letters and digits"),
  vat_code: z.string().max(12).nullable(),
  /** The person says that this bill charges Dutch VAT: asked for when the supplier's VAT id is not Dutch, or was not read. */
  dutch_vat: z.boolean().optional(),
}).strict();
export type BookingLineInput = z.infer<typeof BookingLineInput>;

export interface BookedLine { line_no: number; description: string; account: string; own_account: string | null; cost_centre: string; vat_code: string | null; net_cents: number; vat_cents: number }
export interface BookingChange { id: number; by: string; at: string; reason: string; before: BookedLine[]; after: BookedLine[] }

/** A bill's booking for a page: as it is, where a change would land, and what it was before each change. */
export interface BookingView { invoice_id: string; vendor: string; invoice_no: string; currency: string; total: string; in_books: boolean; /** The bill's own month, and the one a change lands in (the first open month). */ issued: string; posts_in: string; closed_through: string | null; lines: BookedLine[]; /** Purser's own booking, when a person changed it: a wrong split is undone from there (`from_bill`). */ first: BookedLine[] | null; /** The country of the supplier's VAT id; null when none was read. */ vat_country: string | null; changes: BookingChange[] }

export class BookingRefused extends Error {}

const MONEY = /^\d+\.\d{2}$/;

/** The VAT id as read; undefined where what was read does not open now. */
const vatIdOf = (inv: ApInvoiceRow): string | undefined => (inv.unopened ? undefined : inv.reading?.vat_id);

/** How a bill is booked now, line by line: the coding the books use, or the engine's own one line. */
export function bookedLines(inv: ApInvoiceRow): BookedLine[] {
  if (inv.coding && codedAccrual(inv)) {
    return inv.coding.lines.map((l) => ({ line_no: l.line_no, description: l.description ?? "", account: l.account, own_account: l.own_account ?? null, cost_centre: l.cost_centre, vat_code: l.vat_code ?? foreignVat(l.net_cents, l.vat_cents, vatIdOf(inv)), net_cents: l.net_cents, vat_cents: l.vat_cents }));
  }
  if (!MONEY.test(inv.total)) return [];
  const total = toCents(inv.total);
  const vat = MONEY.test(inv.tax) && toCents(inv.tax) > 0 && toCents(inv.tax) < total ? toCents(inv.tax) : 0;
  return [{ line_no: 1, description: "", account: inv.gl_account, own_account: null, cost_centre: inv.cost_centre, vat_code: vat ? accrualVatCode(total - vat, vat, vatIdOf(inv)) : null, net_cents: total - vat, vat_cents: vat }];
}

/** How Purser itself books a bill, as if no person had changed it. */
export function firstLines(db: DB, inv: ApInvoiceRow): BookedLine[] {
  const { coding: _changed, ...own } = inv, coder = codersCoding(db, inv.id);
  return bookedLines(coder ? { ...own, coding: coder } : own);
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

/**
 * The parts of a line under one of SPLITS, in whole cents, or null when it does not fit. Beside a part without VAT the taxed
 * part is the VAT divided by its rate: the VAT is the bill's to the cent, the taxed amount to a few cents.
 */
export function splitLine(code: string, net: number, vat: number): { code: string; net: number; vat: number }[] | null {
  const [a, b] = SPLITS[code]!;
  if (b !== "P0") {
    const s = splitRates(net, vat);
    return s && [{ code: a, ...s.low }, { code: b, ...s.high }];
  }
  const rate = VAT_CODES[a]!.rate, taxed = Math.round((vat * 100) / rate);
  return vat > 0 && taxed < net && !isRate(net, vat, rate) ? [{ code: a, net: taxed, vat }, { code: b, net: net - taxed, vat: 0 }] : null;
}

/** Whether a code (or a split) says that the VAT is Dutch. */
const saysDutch = (code: string): boolean => Object.hasOwn(SPLITS, code) || (VAT_CODES[code]!.rate > 0 && !VAT_CODES[code]!.reverse && !VAT_CODES[code]!.foreign);

/** Whether the books take a line's VAT for Dutch: by its code, or, without a code or a VAT id, by its rate (src/ap/books.ts codedEntries). */
const landsDutch = (l: Pick<BookedLine, "vat_code" | "net_cents" | "vat_cents">, country: string | null): boolean =>
  l.vat_code !== null ? saysDutch(l.vat_code) : country === null && l.vat_cents > 0 && dutchVat(l.net_cents, l.vat_cents) !== null;

/**
 * Whether Dutch VAT stands on the person's word that this bill charges it; refused without it. Not asked when the line keeps
 * the code it has, unless the change starts from Purser's own booking and the one that stands is not Dutch (`fresh`).
 * `country`: of the supplier's VAT id, null when none was read.
 */
function askDutch(to: BookingLineInput, was: BookedLine, country: string | null, fresh: boolean): boolean {
  if (country === "NL" || (!fresh && to.vat_code === was.vat_code) || !landsDutch({ ...was, vat_code: to.vat_code }, country)) return false;
  if (to.dutch_vat !== true) throw new BookingRefused(`${country === null ? "no VAT id was read on this bill" : `this supplier's VAT id is from ${country}`}: say that this bill charges Dutch VAT, or choose VAT of another country`);
  return true;
}

/** The lines one line becomes under what the person said, or BookingRefused. */
function apply(was: BookedLine, to: BookingLineInput, country: string | null): BookedLine[] {
  if (!Object.hasOwn(EXPENSE_ACCOUNTS, to.account)) throw new BookingRefused(`${to.account} is not an expense account: a bill is booked as a cost`);
  const next = { ...was, account: to.account, own_account: to.own_account, cost_centre: to.cost_centre };
  const amounts = `the VAT on this line is ${fromCents(was.vat_cents)} on ${fromCents(was.net_cents)}`;
  if (to.vat_code !== null && Object.hasOwn(SPLITS, to.vat_code)) {
    // Also when the person says it is Dutch: nearly any foreign rate would fit, with lines the bill does not have.
    if (country !== null && country !== "NL") throw new BookingRefused(`this supplier's VAT id is from ${country}: its VAT is not split into Dutch rates`);
    const parts = splitLine(to.vat_code, was.net_cents, was.vat_cents), [first, second] = SPLITS[to.vat_code]!;
    if (!parts) throw new BookingRefused(second === "P0" ? `this line has no part without VAT beside ${VAT_CODES[first]!.rate}%: ${amounts}` : `this line is not 9% and 21% together: ${amounts}`);
    return parts.map((x) => ({ ...next, vat_code: x.code, net_cents: x.net, vat_cents: x.vat }));
  }
  const code = to.vat_code === null ? null : Object.hasOwn(VAT_CODES, to.vat_code) ? VAT_CODES[to.vat_code]! : undefined;
  if (code === undefined || (code && code.kind !== "purchase")) throw new BookingRefused(`${to.vat_code} is not a VAT code for a purchase`);
  // Reverse charge and "no VAT" stand only on a line without VAT; a rate only on a line that charges that rate.
  if (code?.anyRate && was.vat_cents === 0) throw new BookingRefused("there is no VAT on this line");
  if (code?.foreign && !code.anyRate && country !== null && country !== code.foreign) throw new BookingRefused(`this supplier's VAT id is from ${country}: its VAT is not ${code.foreign} VAT`);
  if (code && !code.anyRate && (code.reverse || code.rate === 0) && was.vat_cents > 0) throw new BookingRefused(`"${code.label}" does not fit: ${amounts}`);
  if (code && !code.reverse && code.rate > 0 && (was.vat_cents === 0 || !isRate(was.net_cents, was.vat_cents, code.rate))) throw new BookingRefused(`this is not ${code.rate}% VAT: ${amounts}`);
  return [{ ...next, vat_code: code ? code.code : null }];
}

/**
 * Books a bill as the person says, or throws BookingRefused and changes nothing but the audit log. The caller posts the
 * books (syncLedger) and says in which month they land (`posts_in`).
 */
export function changeBooking(db: DB, invoiceId: string, a: { by: string; actor: Actor; reason: string; lines: unknown; /** Start from Purser's own booking, not from the one a person changed it to. */ from_bill?: boolean }, now = new Date()): { posts_in: string; lines: BookedLine[] } {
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
      if (!bookable(inv)) throw new BookingRefused("this bill is not in the books");
      // Its supplier's VAT number is not known then, which decides what a line may say.
      if (inv.unopened) throw new BookingRefused("what was read of this bill does not open now: try again once it does");
      const locked = bookingRefusal(db, inv);
      if (locked) throw new BookingRefused(locked);
      const before = bookedLines(inv), base = a.from_bill ? firstLines(db, inv) : before;
      const by = new Map<number, BookingLineInput>();
      for (const l of said.data) {
        if (!base.some((b) => b.line_no === l.line_no)) throw new BookingRefused(`there is no line ${l.line_no} on this bill`);
        if (by.has(l.line_no)) throw new BookingRefused(`line ${l.line_no} is named twice`);
        by.set(l.line_no, l);
      }
      const country = vatIdCountry(vatIdOf(inv));
      // Going back to Purser's own booking is no way around the question: a person may have said that it is not Dutch VAT.
      const fresh = a.from_bill === true && !before.every((l) => l.vat_cents === 0 || (l.vat_code !== null && saysDutch(l.vat_code)));
      let onWord = false;
      const after = base.flatMap((b) => {
        const to = by.get(b.line_no);
        if (!to) {
          if (fresh && country !== "NL" && landsDutch(b, country)) throw new BookingRefused(`line ${b.line_no} would go back to Dutch VAT: name it too, and say that this bill charges Dutch VAT`);
          return [b];
        }
        const made = apply(b, to, country);
        if (askDutch(to, b, country, fresh)) onWord = true;
        return made;
      }).map((l, i) => ({ ...l, line_no: i + 1 }));
      const sum = (ls: BookedLine[], k: "net_cents" | "vat_cents") => ls.reduce((n, l) => n + l[k], 0);
      // The amounts are the bill's own, whatever was said: checked once more before anything is written.
      const net = sum(before, "net_cents"), vat = sum(before, "vat_cents");
      if (sum(after, "net_cents") !== net || sum(after, "vat_cents") !== vat || net + vat !== toCents(inv.total)) throw new BookingRefused("the amounts of this bill would change");
      // One taken out as a copy is put back by booking it, also just as it was.
      if (!takenOut(db).has(`${ACCRUAL}${invoiceId}`) && JSON.stringify(after) === JSON.stringify(before.map((l, i) => ({ ...l, line_no: i + 1 })))) throw new BookingRefused("it is already booked this way");
      const reason = a.reason.replace(/\p{Cc}+/gu, " ").trim().slice(0, 200);
      const open = after.some((l) => l.vat_code === null);
      const coding: StoredCoding = {
        status: open ? "needs_review" : "coded", source: inv.coding?.source ?? "fallback", overridden_by: null, refused_because: null, review: open ? "A line has no VAT code yet." : null, reason: onWord ? "A person changed this booking and said that it charges Dutch VAT." : "A person changed this booking.",
        lines: after.map(({ own_account, ...l }) => ({ ...l, ...(own_account ? { own_account } : {}) })), net_cents: net, vat_cents: vat, total_cents: net + vat,
      };
      db.prepare("INSERT INTO ap_booking_changes (invoice_id, before_json, coding_json, changed_by, reason, changed_at) VALUES (?, ?, ?, ?, ?, ?)").run(invoiceId, JSON.stringify(before), JSON.stringify(coding), a.by, reason, now.toISOString());
      const brief = (ls: BookedLine[]) => ls.map((l) => ({ account: l.account, own_account: l.own_account, cost_centre: l.cost_centre, vat_code: l.vat_code, net_cents: l.net_cents, vat_cents: l.vat_cents }));
      const posts_in = postingDay(db, (inv.issue_date || inv.received_at).slice(0, 10)).slice(0, 7);
      audit(db, "human", "ap.booking_changed", invoiceId, { by: a.by, reason, before: brief(before), after: brief(after), posts_in, ...(onWord ? { supplier_vat_country: country, said_dutch_vat: true } : {}) }, now);
      return { posts_in, lines: after };
    }).immediate();
  } catch (e) {
    if (e instanceof BookingRefused) audit(db, a.actor, "ap.booking_change_refused", invoiceId.slice(0, 40), { by: a.by.slice(0, 80), why: e.message }, now);
    throw e;
  }
}
