// The month-end clerk on a company's engine (1 January 2027; docs/month-end.md): the list (src/accounting/monthEnd.ts), a person's press on a
// line, the Controller's look, and the month's package for the accountant. It pays nothing, files nothing and closes no month.
import { controllerCaseFor, reviewMonth } from "../agents/controllerAgent.js";
import { inTheBooks } from "../accounting/monthEndPosts.js";
import { syncLedger } from "../ledger/feed.js";
import { monthEnd, MonthEndRefused, pressMonthEnd, type MonthEndLine, type MonthEndPress, type MonthEndView } from "../accounting/monthEnd.js";
import type Anthropic from "@anthropic-ai/sdk";
import type { DB } from "../db/open.js";
import type { FinderResult } from "../finder/ledger.js";
import { businessDay } from "../lib/businessDay.js";
import { csvCell } from "../lib/csv.js";
import { fromCents } from "../lib/money.js";
import { zipStore } from "../lib/zip.js";
import { accountantCsv, accountantExport, accountantJson } from "../ledger/accountantExport.js";
import { monthPack } from "../ledger/pack.js";
import { monthPackPdf, type Lang } from "../vault/pdf.js";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
/** A month that is over, or null: one that still runs has no end to look at. */
export const endedMonth = (month: string, now: Date): string | null => (MONTH.test(month) && month < businessDay(now).slice(0, 7) ? month : null);

export interface MonthEndDesk { db: DB; now(): Date; company: string; finder(): Promise<FinderResult> }
/** What the Finder says did not come; null while it still reads documents. */
const missingOf = async (d: MonthEndDesk): Promise<FinderResult["found"] | null> => {
  // It reads some documents a call: a few calls here, and the page asks again for the rest.
  for (let n = 0; n < 4; n++) { const r = await d.finder(); if (r.reading.done + r.reading.unopened >= r.reading.of) return r.found.filter((f) => f.kind === "missing"); }
  return null;
};

export const monthEndNow = async (d: MonthEndDesk, month: string): Promise<MonthEndView> => monthEnd(d.db, month, await missingOf(d));
export const monthEndPress = async (d: MonthEndDesk, p: Omit<MonthEndPress, "actor">, then: (press: () => void) => Promise<void>): Promise<MonthEndView> => {
  const missing = await missingOf(d);
  // The press and the books are one: where the books do not take it, nothing was pressed.
  await then(() => void d.db.transaction(() => {
    const rows = pressMonthEnd(d.db, { ...p, actor: "human" }, missing, d.now());
    syncLedger(d.db, d.now());
    if (rows.some((r) => !inTheBooks(d.db, r))) throw new MonthEndRefused("not_booked", "the books do not take this bill now, because what was signed or read of it does not check out; nothing was changed");
  }).immediate());
  return monthEndNow(d, p.month);
};

/** The Controller looks at the month once for the bills that are in it: again only when there are more. Off, or over its budget, code's own list stands. */
export async function monthEndLook(d: MonthEndDesk, month: string, client: Anthropic | null): Promise<void> {
  const last = monthEnd(d.db, month, []).looked, n = controllerCaseFor(d.db, month).invoices.length;
  if (!client || !n || (last?.by === "model" && last.invoices >= n)) return;
  await reviewMonth(d.db, month, { client, now: () => d.now(), env: { KIT11_CONTROLLER_AGENT: "on" } });
}

const W = {
  nl: { file: "maandafsluiting", head: ["wat", "leverancier", "facturen", "bedrag", "stand", "door", "op"], state: { open: "open", done: "geboekt", left: "gezien, zo laten" },
    kind: { vat_back: "btw terug te betalen, een jaar onbetaald", no_bill: "factuur kwam niet", supplier: "wacht op een leverancier, niet in de boeken", owed: "wacht op een leverancier, op 31 december geboekt als schuld", held: "wacht op een mens, niet in de boeken", no_vat_code: "btw zonder code, in geen rubriek", credit: "creditnota nog niet geaccepteerd", owed_back: "nog terug te krijgen", paid_open: "betaald, maar nog open in de boeken", no_vat_id: "btw verlegd zonder passend btw-nummer", odd: "opvallend", moved: "telt in een andere maand, of telde dubbel", credit_unclear: "creditnota past bij meer dan één factuur", unread: "geboekt, maar niet meer te lezen" } },
  en: { file: "month-end", head: ["what", "supplier", "invoices", "amount", "state", "by", "on"], state: { open: "open", done: "booked", left: "seen, left as it is" },
    kind: { vat_back: "VAT to pay back, unpaid for a year", no_bill: "bill did not come", supplier: "waits for a supplier, not in the books", owed: "waits for a supplier, booked as owed on 31 December", held: "waits for a person, not in the books", no_vat_code: "VAT without a code, in no box", credit: "credit note not accepted yet", owed_back: "still to get back", paid_open: "paid, but still open in the books", no_vat_id: "VAT reverse-charged without a VAT number that fits", odd: "odd", moved: "counts in another month, or counted twice", credit_unclear: "credit note fits more than one bill", unread: "booked, but not to be read any more" } },
} as const;

/** The list as a file of the package: every line, also those a person left, with who said so. */
function monthEndCsv(v: MonthEndView, lang: Lang, names: Readonly<Record<string, string>> = {}): string {
  const w = W[lang], sums = (l: Pick<MonthEndLine, "sums">): string => Object.entries(l.sums).map(([c, n]) => `${c} ${fromCents(n)}`).join(" + ");
  // What a person booked as owed on the last day, and what stays out of the books, each on a row of its own.
  const split = v.lines.flatMap((l): (Omit<MonthEndLine, "kind"> & { kind: keyof typeof w.kind })[] => { if (!l.booked.length) return [l]; const isIn = (p: { id: string }): boolean => l.booked.includes(p.id), rest = l.papers.filter((p) => !isIn(p));
    return [{ ...l, kind: "owed", state: "done", papers: l.papers.filter(isIn), sums: l.booked_sums, more: 0 }, ...(rest.length || l.more ? [{ ...l, papers: rest, state: l.state === "done" ? "left" as const : l.state }] : [])]; });
  const rows = split.map((l) => [w.kind[l.kind], l.vendor || [...new Set(l.papers.map((p) => p.vendor))].join(", "), l.papers.map((p) => `${p.id}${p.no ? ` (${p.no})` : ""}`).join(", ") + (l.more ? ` +${l.more}` : ""), sums(l), w.state[l.state], l.answered ? names[l.answered.by] ?? l.answered.by : "", l.answered?.at.slice(0, 10) ?? ""]);
  return [w.head as readonly string[], ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** The month for the accountant: the pack as a PDF, the month's journal as CSV and JSON, and this list. Made from the ledger each time, and kept nowhere. */
export async function monthEndPackage(d: MonthEndDesk, month: string, lang: Lang, names: Readonly<Record<string, string>> = {}): Promise<{ name: string; bytes: Uint8Array }> {
  const now = d.now(), x = accountantExport(d.db, month), view = await monthEndNow(d, month), pdf = await monthPackPdf(d.company, monthPack(d.db, month), lang), f = `${W[lang].file}-${month}`;
  return { name: `purser-${f}.zip`, bytes: new Uint8Array(zipStore([
    { path: `${f}.pdf`, content: new Uint8Array(pdf) }, { path: `${f}-journal.csv`, content: accountantCsv(x) }, { path: `${f}-journal.json`, content: accountantJson(x, now) }, { path: `${f}-${lang === "nl" ? "lijst" : "list"}.csv`, content: monthEndCsv(view, lang, names) },
  ], now.toISOString())) };
}
