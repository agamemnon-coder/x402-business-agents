// Payables, part 4: the books. Every checked invoice is booked when it comes in (accrual: the expense, the input VAT,
// and what we owe the supplier), and again when it is paid (what we owe, out of the bank, and the SWIFT fee Airwallex
// really charged). Debits equal credits in every entry. The entries are derived from the ledger, so the export is
// always complete; a BookkeepingSink receives them as they happen (the CSV file is the first; a bookkeeping package's
// API can be the next without touching the inbox).

import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { audit } from "../audit/log.js";
import { AP_CHART, bankAccountFor, CHART, LEDGER_CHART } from "../config/gl.js";
import type { DB } from "../db/open.js";
import { csvCell } from "../lib/csv.js";
import { fromCents, toCents } from "../lib/money.js";
import { VAT_CODES, vatOn } from "../ledger/vat.js";
import { signedTermsRefusal } from "../ledger/termsLock.js";
import { liveRequestId } from "../payouts/follow.js";
import { HOW_WORDS, paidElsewhereOf } from "../policy/paidOutside.js";
import { creditCounts } from "./credits.js";
import type { ApInvoiceRow, StoredCoding } from "./store.js";
import { apInvoices } from "./store.js";
import { paymentDay } from "../vault/data.js";

export const AP_ACCOUNTS = { inputVat: "1510", foreignVat: "1515", payable: "2100", bank: "1200", fees: "6800", transit: "1590" } as const;
/** VAT the company itself owes on a reverse-charged purchase (the stored ledger's output VAT account). */
const VAT_OWED = "2210";

/** The Airwallex bank account per currency: EUR, USD and GBP have their own in the chart; others share 1203. */
export { bankAccountFor };

export interface ApEntry {
  date: string;
  invoice_id: string;
  event: "accrual" | "payment" | "reversal" | "return";
  account: string;
  account_name: string;
  debit: string;
  credit: string;
  currency: string;
  memo: string;
  doc_sha256: string;
  /** Only on the net lines of an accrual built from the Coder's coding: what the stored ledger keeps on the line. */
  cost_centre?: string;
  vat_code?: string;
  /** The VAT of this line's group in cents: its share of the invoice's VAT, or for a reverse-charge code the VAT the company owes itself. */
  vat_cents?: number;
  /** The company's own ledger account for this line, when a person booked it there (src/ap/changeBooking.ts). */
  own_account?: string;
}

/** Where entries go as they happen. push is called once per event; it must not throw for a bookkeeping outage to stop a payment. */
export interface BookkeepingSink {
  readonly name: string;
  push(entries: ApEntry[], invoice: ApInvoiceRow): void | Promise<void>;
}

const MONEY = /^\d+\.\d{2}$/;

/**
 * Whether an invoice belongs in the books: checked clean (ready, waiting or paid), clean but for a currency paid by
 * hand. One whose supplier nobody accepted yet is not in the books (1 January 2027): in a made-up month 8 of 13 of those were forged, and a
 * look-alike's cost and VAT stood there as owed. It is said apart instead, everywhere what is owed is said (waitsForSupplier), so the
 * payables list and the balance sheet still add up (the CFO review, 14 Nov), and at the year's end a person may book it as an obligation
 * (src/accounting/monthEnd.ts). One that stood in the books before that rule stays: a bookkeeping package may have it.
 * In the books too is one that is held only because its supplier credited it: the
 * bill and its credit note stand in the books beside each other, or the credit would be less cost than there ever was. A credit note belongs in them once a person accepted it and
 * for as long as it is not rejected or blocked, whatever its checks say (src/ap/credits.ts creditCounts): its status never
 * becomes one that is paid.
 */
export function bookable(inv: Pick<ApInvoiceRow, "status" | "findings" | "total"> & Partial<Pick<ApInvoiceRow, "doc_kind" | "currency" | "credit_accepted_at" | "booked_before">>): boolean {
  if (inv.doc_kind === "credit_note") return creditCounts({ ...inv, currency: inv.currency ?? "", credit_accepted_at: inv.credit_accepted_at ?? null });
  if (!MONEY.test(inv.total)) return false;
  if (inv.status === "ready" || inv.status === "waiting_cfo" || inv.status === "paid" || inv.status === "paid_elsewhere") return true;
  if (inv.status === "needs_vendor") return !!inv.booked_before && inv.findings.every((f) => f.level === "warn" || f.level === "wait");
  return inv.status === "needs_review" && inv.findings.every((f) => f.level === "warn" || f.code === "currency_not_paid" || f.code === "country_not_paid" || f.code === "credited_by_note");
}

/** A bill that is right but for one thing: nobody accepted its supplier yet. It is not in the books, and it is said so beside what is owed. */
export const waitsForSupplier = (inv: Pick<ApInvoiceRow, "status" | "total" | "doc_kind"> & Partial<Pick<ApInvoiceRow, "booked_before">>): boolean =>
  inv.status === "needs_vendor" && inv.doc_kind === "invoice" && !inv.booked_before && MONEY.test(inv.total);

const line = (inv: ApInvoiceRow, event: ApEntry["event"], date: string, account: string, debitCents: number, creditCents: number, memo: string, currency = inv.currency): ApEntry => ({
  date, invoice_id: inv.id, event, account, account_name: CHART[account] ?? AP_CHART[account] ?? LEDGER_CHART[account] ?? "", debit: debitCents ? fromCents(debitCents) : "", credit: creditCents ? fromCents(creditCents) : "",
  currency, memo, doc_sha256: inv.doc_sha256,
});

/** The Dutch purchase VAT code an invoice's own tax amounts to (21% or 9% of its net, within a cent), or null: the engine's own VAT coding. */
/**
 * The VAT a supplier abroad charged, by its VAT id's country and the rate it charged: German 19% (13 Nov). Such VAT is
 * not reclaimable in the Dutch return; it is coded so it counts on its own row, never as Dutch input tax.
 */
export function foreignVat(netCents: number, vatCents: number, supplierVatId: string | null | undefined): "PF_DE19" | null {
  if (!/^DE\d{9}$/.test((supplierVatId ?? "").replace(/\s/g, "").toUpperCase()) || vatCents <= 0) return null;
  return Math.abs(Math.round((netCents * 19) / 100) - vatCents) <= 1 ? "PF_DE19" : null;
}

/** The country of a VAT id, from its two-letter prefix (Greece's EL as GR), or null when none was read. */
export function vatIdCountry(vatId: string | null | undefined): string | null {
  const m = /^([A-Z]{2})([0-9A-Z+*]{2,13})$/.exec((vatId ?? "").replace(/[\s.-]/g, "").toUpperCase());
  // Every EU VAT number carries digits after its prefix; a word is not one.
  return m && /\d.*\d/.test(m[2]!) ? (m[1] === "EL" ? "GR" : m[1]!) : null;
}

/**
 * Whether VAT this supplier charged can be Dutch input VAT: its VAT id is Dutch, or none was read (round 3 review,
 * 17 Nov: Belgium, Spain, Czechia, Latvia and Lithuania charge 21% too, so the rate alone does not make VAT Dutch).
 */
export const dutchSupplier = (vatId: string | null | undefined): boolean => { const c = vatIdCountry(vatId); return c === null || c === "NL"; };

export function dutchVat(netCents: number, vatCents: number): "P21" | "P9" | null {
  if (Math.abs(Math.round((netCents * 21) / 100) - vatCents) <= 1) return "P21";
  if (Math.abs(Math.round((netCents * 9) / 100) - vatCents) <= 1) return "P9";
  return null;
}

/**
 * The VAT code the engine's own accrual carries on its net line: a Dutch rate first (whoever charged it), else a
 * foreign one from the supplier's own VAT id; null when neither fits (the line stays uncoded for a person).
 */
export function accrualVatCode(netCents: number, vatCents: number, supplierVatId: string | null | undefined): "P21" | "P9" | "PF_DE19" | null {
  return (dutchSupplier(supplierVatId) ? dutchVat(netCents, vatCents) : null) ?? foreignVat(netCents, vatCents, supplierVatId);
}

const cents = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0;

/**
 * The Coder's coding an accrual is built from, or null (then the engine's own accrual is booked). Code does not take
 * a stored coding on trust: it must have lines, its amounts must be the invoice row's own total to the cent, every
 * account must be an expense account of the chart, and every VAT code a purchase code. Its VAT must stay below the
 * total and sit on lines with a net, as the engine's own accrual requires: VAT with no expense under it would be booked
 * as input VAT that no VAT code supports.
 */
function bookedCoding(inv: ApInvoiceRow): StoredCoding | null {
  const c = inv.coding;
  if (!c || !Array.isArray(c.lines) || c.lines.length === 0 || !MONEY.test(inv.total)) return null;
  const sound = c.lines.every((l) => cents(l.net_cents) && cents(l.vat_cents) && /^[56]\d{3}$/.test(l.account) && l.account in CHART && typeof l.cost_centre === "string" && l.cost_centre !== ""
    && (l.vat_code === null || VAT_CODES[l.vat_code]?.kind === "purchase") && (l.vat_cents === 0 || l.net_cents > 0));
  const sum = c.lines.reduce((s, l) => s + l.net_cents + l.vat_cents, 0);
  const vat = c.lines.reduce((s, l) => s + l.vat_cents, 0);
  return sound && vat < sum && sum === toCents(inv.total) && c.total_cents === sum ? c : null;
}

/** Whether this invoice's accrual is built from the Coder's coding (and not the engine's own one-line coding). */
export const codedAccrual = (inv: ApInvoiceRow): boolean => bookedCoding(inv) !== null;

/**
 * The accrual from the Coder's coding: one debit per group of lines with the same account, cost centre and VAT code,
 * in the order they first appear; the VAT the invoice charges to input VAT; for a reverse-charge group the VAT the
 * company owes itself, as input VAT and as VAT owed (nothing extra goes to the supplier); and the invoice's total as
 * what is owed. Debits equal credits.
 */
function codedEntries(inv: ApInvoiceRow, c: StoredCoding, date: string, memo: string): ApEntry[] {
  const groups: { account: string; cost_centre: string; own_account: string | undefined; vat_code: string | null; net: number; vat: number }[] = [];
  // A line the Coder (or a person) coded P21/P9 keeps it: a supplier abroad may be registered for Dutch VAT too. A line
  // left uncoded is Dutch only from a Dutch supplier, or one with no VAT id read (round 3 review, 17 Nov).
  const dutch = dutchSupplier(inv.reading?.vat_id);
  for (const l of c.lines) {
    // A line the Coder left without a VAT code (its codes are the Dutch return's): the books set the foreign one from the
    // supplier's own VAT id, as the engine's own accrual does, so a German supplier's 19% goes to 1515, never to 1510
    // (final-polish, 13 Nov). Anything else stays uncoded for a person.
    const code = l.vat_code ?? foreignVat(l.net_cents, l.vat_cents, inv.reading?.vat_id);
    let g = groups.find((x) => x.account === l.account && x.cost_centre === l.cost_centre && x.own_account === l.own_account && x.vat_code === code);
    if (!g) groups.push(g = { account: l.account, cost_centre: l.cost_centre, own_account: l.own_account, vat_code: code, net: 0, vat: 0 });
    g.net += l.net_cents;
    g.vat += l.vat_cents;
  }
  const out: ApEntry[] = [];
  const owed: number[] = [];
  for (const g of groups) {
    // A group without a net has nothing to book.
    if (g.net === 0) continue;
    const reverse = g.vat_code !== null && VAT_CODES[g.vat_code]?.reverse === true;
    const self = reverse ? vatOn(g.net, g.vat_code!) : 0;
    // VAT that may not be claimed back is part of the cost: it stands on the same line, never on 1510.
    const cost = g.net + (g.vat_code !== null && VAT_CODES[g.vat_code]?.notClaimed ? g.vat : 0);
    out.push({ ...line(inv, "accrual", date, g.account, cost, 0, memo), cost_centre: g.cost_centre, ...(g.own_account ? { own_account: g.own_account } : {}), ...(g.vat_code !== null ? { vat_code: g.vat_code, vat_cents: reverse ? self : g.vat } : {}) });
    if (self) owed.push(self);
  }
  // VAT under a foreign code (PF_DE19) is that country's VAT, reclaimed through the EU refund: 1515, never 1510 (5b).
  const vat = c.lines.reduce((s, l) => s + (l.vat_code !== null && VAT_CODES[l.vat_code]?.notClaimed ? 0 : l.vat_cents), 0);
  // Not Dutch input VAT, so never 1510 (5b): VAT under a foreign code, and VAT on an uncoded group at no Dutch rate (the
  // CFO review, 14 Nov: a German 19% with no VAT id read went to 1510 while the Coder's own line said "no VAT code").
  // Line by line, so two Dutch rates on one uncoded group stay Dutch.
  const abroad = groups.reduce((s, g) => s + (g.vat_code !== null && VAT_CODES[g.vat_code]?.foreign ? g.vat : 0), 0)
    + c.lines.reduce((s, l) => s + ((l.vat_code ?? foreignVat(l.net_cents, l.vat_cents, inv.reading?.vat_id)) === null && l.vat_cents > 0 && l.net_cents > 0 && (!dutch || !dutchVat(l.net_cents, l.vat_cents)) ? l.vat_cents : 0), 0);
  if (vat - abroad) out.push(line(inv, "accrual", date, AP_ACCOUNTS.inputVat, vat - abroad, 0, `${memo}: input VAT`));
  if (abroad) out.push(line(inv, "accrual", date, AP_ACCOUNTS.foreignVat, abroad, 0, `${memo}: foreign VAT to reclaim`));
  for (const self of owed) {
    out.push(line(inv, "accrual", date, AP_ACCOUNTS.inputVat, self, 0, `${memo}: input VAT, reverse charge`), line(inv, "accrual", date, VAT_OWED, 0, self, `${memo}: VAT owed, reverse charge`));
  }
  out.push(line(inv, "accrual", date, AP_ACCOUNTS.payable, 0, toCents(inv.total), memo));
  return out;
}

/**
 * What a bill or a credit note is booked as when it comes in. A credit note is the same purchase the other way round: less
 * cost, less VAT to reclaim (and, reverse-charged, less VAT owed), and the supplier owes it back on 2100. Its own amounts are
 * kept as the document has them, without a minus; the sides are what turns.
 */
export function accrualEntries(inv: ApInvoiceRow): ApEntry[] {
  const es = purchaseEntries(inv);
  return inv.doc_kind === "credit_note" ? es.map((e) => ({ ...e, debit: e.credit, credit: e.debit, ...(e.vat_cents === undefined ? {} : { vat_cents: -e.vat_cents }) })) : es;
}

/**
 * The document booked as a purchase: expense (net) and input VAT on the debit side, the supplier's claim on the credit side.
 * An invoice the Coder coded (KIT11_AP_AGENTS=on, src/ap/coderAgent.ts) is booked from that coding, line group by
 * line group; any other exactly as before: its net to the row's own account.
 */
export function purchaseEntries(inv: ApInvoiceRow): ApEntry[] {
  const total = toCents(inv.total);
  const tax = MONEY.test(inv.tax) && toCents(inv.tax) > 0 && toCents(inv.tax) < total ? toCents(inv.tax) : 0;
  const date = inv.issue_date || inv.received_at.slice(0, 10);
  const memo = `${inv.vendor} ${inv.doc_kind === "credit_note" ? "credit note" : "invoice"} ${inv.invoice_no}`;
  const coding = bookedCoding(inv);
  if (coding) return codedEntries(inv, coding, date, memo);
  // Only VAT at a Dutch rate is Dutch input VAT (1510, box 5b). Any other VAT (a German supplier's 19%, with or without
  // its VAT id read) is not reclaimable in the Dutch return: 1515, never 1510 (the CFO review, 14 Nov).
  const abroad = tax > 0 && (!dutchSupplier(inv.reading?.vat_id) || dutchVat(total - tax, tax) === null);
  return [
    line(inv, "accrual", date, inv.gl_account, total - tax, 0, memo),
    ...(tax ? [abroad
      ? line(inv, "accrual", date, AP_ACCOUNTS.foreignVat, tax, 0, `${memo}: foreign VAT to reclaim`)
      : line(inv, "accrual", date, AP_ACCOUNTS.inputVat, tax, 0, `${memo}: input VAT`)] : []),
    line(inv, "accrual", date, AP_ACCOUNTS.payable, 0, total, memo),
  ];
}

/**
 * The payment, from the ledger's transfer for this invoice: the claim settled from the invoice currency's bank account,
 * and the fee charged. A supplier payment funded by a conversion also books that conversion, each side in its own
 * currency through money in transit (1590), so every entry balances per currency.
 */
export function paymentEntries(db: DB, inv: ApInvoiceRow, returned: ReturnedPayout | null = null): ApEntry[] {
  // The payout the invoice's signed proposal names, by its request id (code review 13 Nov: by invoice number it could
  // miss the payout, or find another one under the same number). A payout that came back after PAID is booked as it
  // was paid (returnedPayout), then taken back (returnEntries).
  const signed = inv.proposal_id ? (db.prepare("SELECT json_extract(terms_json, '$.transfer_request_id') AS request_id FROM proposals WHERE proposal_id = ?").get(inv.proposal_id) as { request_id: string | null } | undefined)?.request_id : null;
  // A failed payout replaced once on the same approved terms (src/executors/replaceFailed.ts): the replacement is the payment.
  const requestId = signed ? liveRequestId(db, signed) : null;
  const t = returned ?? (requestId ? db.prepare("SELECT transfer_id, amount, fee_actual, updated_at FROM transfers WHERE request_id = ? AND status = 'PAID'").get(requestId) as
    { transfer_id: string | null; amount: string; fee_actual: string | null; updated_at: string } | undefined : undefined);
  if (!t) return [];
  // Dated as the ledger dates the payment (a month closed before it was posted is never posted into: red team round 3).
  const date = inv.paid_at ? paymentDay(db, inv) : (returned?.updated_at ?? t.updated_at).slice(0, 10);
  const memo = `${inv.vendor} invoice ${inv.invoice_no}, Airwallex transfer ${t.transfer_id ?? "(no id)"}`;
  const amount = toCents(t.amount);
  const bank = bankAccountFor(inv.currency);
  const out: ApEntry[] = [];
  const p = inv.proposal_id ? db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(inv.proposal_id) as { kind: string; terms_json: string } | undefined : undefined;
  // Its payout is PAID, so its conversion was made, also when the payment itself ended FAILED (src/payouts/atBank.ts).
  const c = p?.kind === "supplier_payment" ? (JSON.parse(p.terms_json) as { conversion: null | { buy_currency: string; buy_amount: string; sell_currency: string; sell_amount: string; client_rate: string; quote_id: string } }).conversion : null;
  if (c) {
    const fx = `${memo}: bought ${c.buy_currency} ${c.buy_amount} for ${c.sell_currency} ${c.sell_amount} (rate ${c.client_rate}, quote ${c.quote_id})`;
    out.push(
      line(inv, "payment", date, bankAccountFor(c.buy_currency), toCents(c.buy_amount), 0, fx, c.buy_currency), line(inv, "payment", date, AP_ACCOUNTS.transit, 0, toCents(c.buy_amount), fx, c.buy_currency),
      line(inv, "payment", date, AP_ACCOUNTS.transit, toCents(c.sell_amount), 0, fx, c.sell_currency), line(inv, "payment", date, bankAccountFor(c.sell_currency), 0, toCents(c.sell_amount), fx, c.sell_currency),
    );
  }
  out.push(line(inv, "payment", date, AP_ACCOUNTS.payable, amount, 0, memo), line(inv, "payment", date, bank, 0, amount, memo));
  const m = t.fee_actual ? /^([A-Z]{3}) (\d+\.\d{2})$/.exec(t.fee_actual) : null;
  const fee = m ? toCents(m[2]!) : 0;
  if (m && fee) out.push(line(inv, "payment", date, AP_ACCOUNTS.fees, fee, 0, `${memo}: transfer fee`, m[1]!), line(inv, "payment", date, bankAccountFor(m[1]!), 0, fee, `${memo}: transfer fee`, m[1]!));
  // Purser as an Airwallex platform: Purser's own fee for this payout, once it was taken (docs/airwallex-platform.md).
  if (inv.proposal_id && db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'platform_fees'").get()) {
    for (const f of db.prepare("SELECT amount, currency, fee_transfer_id FROM platform_fees WHERE proposal_id = ? AND status = 'SETTLED'").all(inv.proposal_id) as { amount: string; currency: string; fee_transfer_id: string | null }[]) {
      const pf = `${memo}: Purser platform fee (${f.fee_transfer_id ?? "no id"})`;
      out.push(line(inv, "payment", date, AP_ACCOUNTS.fees, toCents(f.amount), 0, pf, f.currency), line(inv, "payment", date, bankAccountFor(f.currency), 0, toCents(f.amount), pf, f.currency));
    }
  }
  return out;
}

/** The reason the try engine gives the sample it marks paid with no money moved (src/engine/host.ts seedPaidOriginal). */
export const SEEDED_PAID_REASON = "seeded:";

/**
 * A paid invoice that no payout settled because it was seeded as paid before the test company started (simulated, no
 * money moved): its settlement, so it does not stay open on 2100 while it reads "Paid" (the CFO review, 14 Nov). What
 * was owed is closed against owner's equity (3000), as the opening balances are. Any other invoice: nothing.
 */
export function seededSettlementEntries(db: DB, inv: ApInvoiceRow): ApEntry[] {
  if (inv.status !== "paid" || !MONEY.test(inv.total)) return [];
  const seeded = db.prepare("SELECT 1 FROM audit_log WHERE subject = ? AND event = 'ap.status' AND json_extract(payload_json, '$.to') = 'paid' AND substr(json_extract(payload_json, '$.reason'), 1, ?) = ?")
    .get(inv.id, SEEDED_PAID_REASON.length, SEEDED_PAID_REASON);
  if (!seeded) return [];
  const date = (inv.paid_at ?? inv.updated_at).slice(0, 10);
  const memo = `${inv.vendor} invoice ${inv.invoice_no}: paid before this test company started (simulated, no money moved)`;
  return [line(inv, "payment", date, AP_ACCOUNTS.payable, toCents(inv.total), 0, memo), line(inv, "payment", date, "3000", 0, toCents(inv.total), memo)];
}

/**
 * A bill a person closed as paid another way (src/ap/paidElsewhere.ts): what was owed is settled against 1590, the account
 * for money whose bank line is still to be matched, on the day the person gave or else the day it was closed. Never a bank
 * account: Purser saw no payment. Any other invoice: nothing.
 */
export function elsewhereEntries(db: DB, inv: ApInvoiceRow): ApEntry[] {
  const r = inv.status === "paid_elsewhere" && MONEY.test(inv.total) ? paidElsewhereOf(db, inv.id) : null;
  if (!r) return [];
  const date = r.paid_on ?? r.closed_at.slice(0, 10);
  const memo = `${inv.vendor} invoice ${inv.invoice_no}: paid ${HOW_WORDS[r.how]}, not by Purser, as a person said${r.paid_on ? "" : " (day not known)"}`;
  return [line(inv, "payment", date, AP_ACCOUNTS.payable, toCents(inv.total), 0, memo), line(inv, "payment", date, AP_ACCOUNTS.transit, 0, toCents(inv.total), memo)];
}

/**
 * Why this invoice must not be booked, or null: it was approved under a signed proposal and its stored terms no longer
 * hash to the hash the CFO signed, or name another amount or currency than the invoice (the books' lock, master list 77).
 */
export function bookingRefusal(db: DB, inv: ApInvoiceRow): string | null {
  if (!inv.proposal_id || !MONEY.test(inv.total)) return null;
  return signedTermsRefusal(db, inv.proposal_id, { amount_cents: toCents(inv.total), currency: inv.currency });
}

/** Every payables entry, in order: what the export and the insight read. */
export function apJournal(db: DB): ApEntry[] {
  // An invoice whose signed terms changed after the CFO's approval is not booked here either (src/ledger/termsLock.ts).
  return apInvoices(db).flatMap((inv) => {
    if (!bookable(inv) || bookingRefusal(db, inv)) return [];
    // Its reading does not open now, so its supplier's VAT number is not known: listed as an invoice without one, and it says so.
    const owed = inv.unopened ? accrualEntries({ ...inv }).map((e) => ({ ...e, memo: `${e.memo}: the supplier's VAT number could not be read now` })) : accrualEntries(inv);
    const paid = inv.status === "paid" ? paymentEntries(db, inv) : [];
    // A payout that came back after PAID: the payment as it was made, then taken back; the supplier is owed again.
    const back = inv.status === "paid" ? null : returnedPayout(db, inv);
    if (back) return [...owed, ...paymentEntries(db, inv, back), ...returnEntries(inv, back)];
    if (inv.status === "paid_elsewhere") return [...owed, ...elsewhereEntries(db, inv)];
    return [...owed, ...(paid.length ? paid : seededSettlementEntries(db, inv))];
  });
}

const csv = (header: string[], rows: string[][]) => [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";

export const JOURNAL_COLUMNS = ["date", "invoice_id", "event", "account", "account_name", "debit", "credit", "currency", "memo", "doc_sha256"] as const;

export function journalCsv(entries: ApEntry[]): string {
  return csv([...JOURNAL_COLUMNS], entries.map((e) => JOURNAL_COLUMNS.map((k) => e[k])));
}

export const INVOICE_COLUMNS = ["id", "vendor", "invoice_no", "issue_date", "due_date", "currency", "subtotal", "tax", "total", "gl_account", "cost_centre", "status", "read_by", "received_at", "paid_at", "doc_sha256"] as const;

export function invoicesCsv(invs: ApInvoiceRow[]): string {
  return csv([...INVOICE_COLUMNS], invs.map((i) => INVOICE_COLUMNS.map((k) => String(i[k] ?? ""))));
}

/** The accrual taken back when the CFO rejects the payment (or a person rejects the invoice): the same lines, debit and credit swapped. */
export function reversalEntries(inv: ApInvoiceRow, date: string, why = "the CFO rejected the payment"): ApEntry[] {
  return accrualEntries(inv).map((e) => ({ ...e, event: "reversal" as const, date, debit: e.credit, credit: e.debit, memo: `${e.memo}: reversed, ${why}` }));
}

/** The first sink: appends each event's entries to one CSV file, for any bookkeeping package's import. */
export class CsvFileSink implements BookkeepingSink {
  readonly name = "csv";
  constructor(private readonly path: string) {}
  push(entries: ApEntry[]): void {
    if (entries.length === 0) return;
    mkdirSync(dirname(this.path), { recursive: true });
    const body = journalCsv(entries);
    appendFileSync(this.path, existsSync(this.path) ? body.slice(body.indexOf("\n") + 1) : body);
  }
}

/** Hands an event's entries to the sink; a sink that fails is logged by the caller, never fatal. */
export async function pushToSink(sink: BookkeepingSink | undefined, entries: ApEntry[], inv: ApInvoiceRow): Promise<string | null> {
  if (!sink || entries.length === 0) return null;
  try {
    await sink.push(entries, inv);
    return null;
  } catch (e) {
    return `${sink.name}: ${(e as Error).message}`;
  }
}

/** The sink this installation books to: the CSV journal in the payables folder (KIT11_AP_DIR, default data/ap). */
export function payablesSink(env: Record<string, string | undefined> = process.env): BookkeepingSink {
  return new CsvFileSink(join(env.KIT11_AP_DIR ?? "data/ap", "journal.csv"));
}

/** A payout of this invoice's signed proposal that Airwallex had PAID and that came back (src/payouts/follow.ts). */
export interface ReturnedPayout { transfer_id: string; amount: string; fee_actual: string | null; updated_at: string; failure_type: string | null; returned_at: string }

/** The payout of the invoice's signed proposal that came back after PAID, or null. */
export function returnedPayout(db: DB, inv: Pick<ApInvoiceRow, "proposal_id">): ReturnedPayout | null {
  if (!inv.proposal_id) return null;
  const r = db.prepare(`SELECT t.transfer_id, t.amount, t.fee_actual, t.updated_at, t.failure_type, a.ts AS returned_at FROM proposals p
    JOIN transfers t ON t.request_id = json_extract(p.terms_json, '$.transfer_request_id')
    JOIN audit_log a ON a.event = 'transfer.returned_after_paid' AND a.subject = t.transfer_id
    WHERE p.proposal_id = ? AND t.status IN ('FAILED', 'CANCELLED') ORDER BY a.seq DESC LIMIT 1`).get(inv.proposal_id) as ReturnedPayout | undefined;
  return r ?? null;
}

/**
 * A payout that came back after PAID, taken back in the books: the amount returns to the bank account it left and the
 * supplier is owed again. Only the payout itself: Airwallex keeps the transfer fee ("Handle failed transfers": it is
 * non-refundable), so the fee stays booked, and a conversion is not undone (the refund comes in the transfer currency).
 */
export function returnEntries(inv: ApInvoiceRow, r: ReturnedPayout): ApEntry[] {
  const date = r.returned_at.slice(0, 10);
  const memo = `${inv.vendor} invoice ${inv.invoice_no}, Airwallex transfer ${r.transfer_id}: returned by the supplier's bank${r.failure_type ? ` (${r.failure_type})` : ""}; the amount is refunded, the transfer fee is not`;
  const amount = toCents(r.amount);
  return [line(inv, "return", date, bankAccountFor(inv.currency), amount, 0, memo), line(inv, "return", date, AP_ACCOUNTS.payable, 0, amount, memo)];
}

/**
 * Hands one event of one invoice to the sink, once (ap_sink_events): a second call does nothing, a failed push is
 * logged and tried again on the next call. Without a sink nothing is recorded, so a later call with one still pushes.
 */
export async function pushOnce(db: DB, sink: BookkeepingSink | undefined, event: ApEntry["event"], entries: ApEntry[], inv: ApInvoiceRow, now: Date): Promise<boolean> {
  if (!sink || entries.length === 0) return false;
  // The event is claimed before the push, in one write (round 3 review, 17 Nov: two syncs at once both pushed). A claim
  // reads "pushing:<when>"; one a stopped process left over ten minutes ago is taken over.
  const stale = `${CLAIM}${new Date(now.getTime() - CLAIM_MS).toISOString()}`;
  const claimed = db.transaction(() => {
    db.prepare("DELETE FROM ap_sink_events WHERE invoice_id = ? AND event = ? AND sink = ? AND pushed_at LIKE 'pushing:%' AND pushed_at < ?").run(inv.id, event, sink.name, stale);
    return db.prepare("INSERT OR IGNORE INTO ap_sink_events (invoice_id, event, sink, pushed_at) VALUES (?, ?, ?, ?)").run(inv.id, event, sink.name, `${CLAIM}${now.toISOString()}`).changes === 1;
  }).immediate();
  if (!claimed) return false;
  const failed = await pushToSink(sink, entries, inv);
  if (failed) {
    db.prepare("DELETE FROM ap_sink_events WHERE invoice_id = ? AND event = ? AND sink = ? AND pushed_at LIKE 'pushing:%'").run(inv.id, event, sink.name);
    audit(db, "system", "ap.sink_failed", inv.id, { sink: failed, event }, now);
    return false;
  }
  db.prepare("UPDATE ap_sink_events SET pushed_at = ? WHERE invoice_id = ? AND event = ? AND sink = ?").run(now.toISOString(), inv.id, event, sink.name);
  return true;
}

const CLAIM = "pushing:";
const CLAIM_MS = 10 * 60_000;
/** SQL: a row of ap_sink_events the sink took (not a claim of a push under way). */
export const SINK_TOOK = "pushed_at NOT LIKE 'pushing:%'";

/** Whether this invoice's accrual reached the sink. */
export const accrualPushed = (db: DB, inv: ApInvoiceRow, sink: BookkeepingSink): boolean =>
  !!db.prepare(`SELECT 1 FROM ap_sink_events WHERE invoice_id = ? AND event = 'accrual' AND sink = ? AND ${SINK_TOOK}`).get(inv.id, sink.name);
