// Made-up statements of account for the tests of src/statement/ (docs/statement.md): two layouts (a list of what is open, and
// an account with a running balance), two languages, and per statement another way to write numbers, days and money, as
// columns on a PDF page. Every supplier, number and amount is made up. Each comes with what is really on it.
import { render } from "../fakes/pdf.js";

export interface TruthLine { no: string; date: string; kind: "invoice" | "credit"; cents: number; open: boolean }
export interface MadeStatement { name: string; layout: "open_list" | "running"; lang: "nl" | "en"; rows: string[][]; head: string[]; widths: number[]; truth: TruthLine[]; total: number }

const MONTHS = { nl: ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"], en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] };
const p2 = (n: number) => String(n).padStart(2, "0");
/** The ways these statements write a number, a day and money; which one goes with which seed. */
const NUMBERS: ((n: number) => string)[] = [(n) => `TL-${2000 + n}`, (n) => `2026${p2(n)}41`, (n) => `2026 0${450 + n}`, (n) => `F26.00${p2(n)}`, (n) => `INV/26/${100 + n}`, (n) => `KP 2026/33${p2(n)}`];
const DAYS = [(y: number, m: number, d: number) => `${p2(d)}-${p2(m)}-${y}`, (y: number, m: number, d: number, l: "nl" | "en") => `${d} ${MONTHS[l][m - 1]} ${y}`, (y: number, m: number, d: number) => `${p2(d)}/${p2(m)}/${y}`, (y: number, m: number, d: number) => `${y}-${p2(m)}-${p2(d)}`];
export function moneyText(cents: number, lang: "nl" | "en", sign: string): string {
  const a = Math.abs(cents), i = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, lang === "nl" ? "." : ","), s = `${i}${lang === "nl" ? "," : "."}${p2(a % 100)}`;
  return `${sign}${sign ? " " : ""}${cents < 0 ? "-" : ""}${s}`;
}
/** The same choice every time: a small generator with a seed, no clock and no chance. */
const seeded = (seed: number) => { let x = (seed + 1) * 2654435761 % 4294967296; return (n: number) => { x = (x * 1664525 + 1013904223) % 4294967296; return Math.floor((x / 4294967296) * n); }; };

const WORDS = {
  nl: { open: ["Factuurnummer", "Factuurdatum", "Vervaldatum", "Bedrag", "Openstaand"], run: ["Datum", "Omschrijving", "Nummer", "Debet", "Credit", "Saldo"], title: ["REKENINGOVERZICHT", "Overzicht openstaande posten", "Openstaande facturen"], account: "Rekeningoverzicht", to: "Aan: Northwind B.V.", date: "Datum overzicht:", total: "Totaal openstaand", closing: "Eindsaldo", opening: "Beginsaldo", inv: "Factuur", cr: "Creditnota", pay: "Betaling ontvangen", what: "Factuur levering week 38", ref: "Uw referentie", foot: "0-30 dagen     31-60 dagen     ouder" },
  en: { open: ["Invoice number", "Invoice date", "Due date", "Amount", "Outstanding"], run: ["Date", "Description", "Number", "Debit", "Credit", "Balance"], title: ["STATEMENT OF ACCOUNT", "Statement", "Outstanding invoices"], account: "Account statement", to: "To: Northwind B.V.", date: "Statement date:", total: "Total outstanding", closing: "Closing balance", opening: "Opening balance", inv: "Invoice", cr: "Credit note", pay: "Payment received", what: "Invoice delivery week 38", ref: "Your reference", foot: "0-30 days     31-60 days     older" },
} as const;

export function makeStatement(layout: MadeStatement["layout"], lang: "nl" | "en", seed: number): MadeStatement {
  const r = seeded(seed * 7 + (layout === "running" ? 1 : 0) + (lang === "en" ? 3 : 0)), w = WORDS[lang], no = NUMBERS[seed % NUMBERS.length]!, day = DAYS[(seed + (lang === "en" ? 1 : 0)) % DAYS.length]!;
  const sign = seed % 3 === 2 ? "" : lang === "nl" ? "€" : "GBP", cur = sign ? [] : [lang === "nl" ? "Alle bedragen in EUR" : "All amounts in GBP"], n = 5 + r(9), truth: TruthLine[] = [], rows: string[][] = [];
  const head = ["Testlijn Internet B.V.", "Voorbeeldweg 1", "1234 AB Teststad", layout === "running" ? w.account : w.title[seed % 3]!, w.to, `${w.date} ${day(2026, 11, 30, lang)}`, ...cur], m = (c: number) => moneyText(c, lang, sign);
  let total = 0;
  if (layout === "open_list") {
    // Seed 3 prints the buyer's own order number behind the invoice's, seed 4 before it, and seed 5 one amount only: what is open.
    const ref = seed === 3 ? 1 : seed === 4 ? 0 : -1, only = seed === 5, put = (cells: string[], x: string) => { const c = only ? [...cells.slice(0, 3), cells[4]!] : [...cells]; if (ref >= 0) c.splice(ref, 0, x); return c; };
    rows.push(put([...w.open], w.ref));
    for (let i = 0; i < n; i++) {
      const credit = r(6) === 0, cents = 1000 + r(400_000), paid = !credit && !only && r(4) === 0, part = !credit && !only && !paid && r(5) === 0 ? Math.floor(cents / 2) : 0, mo = 7 + Math.floor((i * 5) / n), d = 1 + r(27), left = paid ? 0 : credit ? -cents : cents - part;
      truth.push({ no: no(i + 1), date: `2026-${p2(mo)}-${p2(d)}`, kind: credit ? "credit" : "invoice", cents, open: left !== 0 }); total += left;
      rows.push(put([no(i + 1), day(2026, mo, d, lang), credit ? "" : day(2026, mo + 1, d, lang), m(credit ? -cents : cents), m(left)], i % 3 ? `PO-${88_100 + i}` : ""));
    }
    rows.push([w.total, ...put(["", "", "", "", m(total)], "").slice(1)]);
    return { name: `open_list-${lang}-${seed}`, layout, lang, head, rows, widths: ref < 0 ? [110, 105, 105, 90, 90] : [95, 95, 95, 95, 75, 75], truth, total };
  }
  rows.push([...w.run]);
  if (seed % 2) { total = 50_000 + r(90_000); rows.push([w.opening, "", "", "", "", m(total)]); }
  const at = truth.length;
  for (let i = 0; i < n; i++) {
    const kind = i > 1 ? r(5) : 4, mo = 7 + Math.floor((i * 5) / n), d = 1 + r(27), when = day(2026, mo, d, lang), date = `2026-${p2(mo)}-${p2(d)}`;
    const due = truth.slice(at).filter((t) => t.kind === "invoice" && t.open);
    if (kind === 0 && due.length) { const t = due[0]!; t.open = false; total -= t.cents; rows.push([when, w.pay, t.no, "", m(t.cents), m(total)]); continue; }
    const credit = kind === 1, cents = 1000 + r(400_000);
    total += credit ? -cents : cents; truth.push({ no: no(i + 1), date, kind: credit ? "credit" : "invoice", cents, open: true });
    rows.push([when, credit ? w.cr : r(3) ? w.inv : w.what, no(i + 1), credit ? "" : m(cents), credit ? m(cents) : "", m(total)]);
  }
  rows.push([w.closing, "", "", "", "", m(total)]);
  return { name: `running-${lang}-${seed}`, layout, lang, head, rows, widths: [95, 125, 75, 75, 75, 75], truth, total };
}

/** Its page: the letterhead, the table in columns (an empty cell leaves nothing in the text), and a line under it. */
export function statementPdf(s: Pick<MadeStatement, "head" | "rows" | "widths" | "lang">): Promise<Buffer> {
  return render((doc) => {
    doc.fontSize(9.5);
    for (const l of s.head) doc.text(l);
    let y = doc.y + 14;
    for (const row of s.rows) {
      if (y > 740) { doc.addPage(); y = 60; }
      let x = 40;
      row.forEach((c, i) => { if (c) doc.text(c, x, y, { width: s.widths[i]!, lineBreak: false }); x += s.widths[i]!; });
      y += 15;
    }
    doc.text(WORDS[s.lang].foot, 40, y + 14);
  });
}
/** 24 of them: two layouts, two languages, six seeds each. */
export const allStatements = (): MadeStatement[] => (["open_list", "running"] as const).flatMap((l) => (["nl", "en"] as const).flatMap((g) => Array.from({ length: 6 }, (_, i) => makeStatement(l, g, i))));
