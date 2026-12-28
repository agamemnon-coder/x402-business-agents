// CSV cells, safe to open in a spreadsheet, for every export Purser makes (test/csv-cells.test.ts holds them to it). A
// spreadsheet runs text that begins with = + - @ as a formula (red team round 4: a supplier name from a PDF starting with
// =HYPERLINK( reached the exports live). 24 Dec 2026: the beginning of a cell is not only where Purser began it. Excel in
// the Netherlands and most of the EU splits a file at ";" and some programs at a tab, and a quote in the middle of such a
// piece is not honoured, so "Acme;=1+1" became a cell "=1+1". A formula sign gets an apostrophe at the start of a cell
// and after every ";", tab and line break in it, the wide signs of East Asian type (28 Dec 2026) as the plain ones. Amounts and negative numbers stay numbers.

/** Where a piece of a cell can begin, up to a formula sign, unless the whole piece is a plain number ("-12.50", "-1.234,50"). */
const FORMULA = /(^|[;\t\r\n])([ "\u00a0]*)(?=[=+\-@\uff1d\uff0b\uff0d\uff20])(?!-?\d[\d.,]*(?:$|[;\t\r\n]))/g;

/** The text with every formula it could become made plain text. */
export function noFormula(s: string): string {
  return (/^[\t\r]/.test(s) ? `'${s}` : s).replace(FORMULA, "$1$2'");
}

/** One cell: quoted when it holds a comma, ";", a tab, a quote or a line break (RFC 4180). */
export function csvCell(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? "" : noFormula(String(v));
  return /[",;\t\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The same cell, always quoted. */
export function csvQuoted(v: string | number | null | undefined): string {
  return `"${(v === null || v === undefined ? "" : noFormula(String(v))).replace(/"/g, '""')}"`;
}

/** csvQuoted for a page's own script (the portal's register and the owner's inbox make their file in the browser). */
export const CSV_QUOTED_JS = String.raw`const csvQuoted=(v)=>{let s=v==null?'':String(v);if(/^[\t\r]/.test(s))s="'"+s;return '"'+s.replace(${String(FORMULA)},"$1$2'").replace(/"/g,'""')+'"'};`;
