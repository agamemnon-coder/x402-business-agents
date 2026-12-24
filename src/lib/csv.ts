// One CSV cell, safe to open in a spreadsheet: a cell that a spreadsheet would read as a formula (it starts with = + - @
// or a tab or carriage return) gets a leading apostrophe, unless it is a plain number; quotes, commas and line breaks
// are quoted. Every export uses this (red team round 4: a supplier name from a PDF starting with =HYPERLINK( reached the
// invoices, journal and register exports as a live formula).

const NUMBER = /^-?\d+(\.\d+)?$/;

/**
 * A text no spreadsheet reads as a formula: a leading = + - @ (or tab, carriage return) gets an apostrophe, and so does
 * one after a ";", a tab or a line break inside it. A spreadsheet set to split on ";" (Excel in Dutch or German) starts a
 * new cell there: "Acme;=1+1" became a live formula (24 Dec 2026).
 */
export function noFormula(s: string): string {
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return safe.split(/([;\t\r\n])/).map((part, i) => (i > 0 && i % 2 === 0 ? part.replace(/^(["\s]*)(?=[=+\-@])/, "$1'") : part)).join("");
}

export function csvCell(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = NUMBER.test(s) ? s : noFormula(s);
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
