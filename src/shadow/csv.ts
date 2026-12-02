// Shadow mode, part 1: a company's past paid supplier invoices as a CSV export from its bank or bookkeeping package, read
// into rows Purser's checks can replay (src/shadow/replay.ts). The format and its accepted variants: docs/shadow/README.md.
//
// The file is data from outside, never instructions: every cell is parsed into a plain field here (a name, an account,
// an amount in cents, a currency code, a day) or the row is refused with its line number and why. A refused row is never
// replayed and never guessed at: the report lists it. Pure: no file system, no network, no clock.

/** The fields a row needs, and the header names each may go by (compared without case, spaces or punctuation). */
export const COLUMNS = {
  supplier: ["supplier", "suppliername", "vendor", "vendorname", "payee", "payeename", "beneficiary", "beneficiaryname", "creditor", "creditorname", "name", "leverancier", "lieferant", "fournisseur"],
  iban: ["iban", "supplieriban", "payeeiban", "account", "accountnumber", "bankaccount", "ibanaccount", "rekeningnummer", "kontonummer"],
  amount: ["amount", "amountpaid", "paidamount", "total", "totalamount", "invoiceamount", "invoicetotal", "gross", "grossamount", "bedrag", "betrag", "montant"],
  currency: ["currency", "ccy", "cur", "currencycode", "valuta", "wahrung", "wahrungscode", "devise"],
  invoice_no: ["invoicenumber", "invoiceno", "invoicenr", "invoice", "invoiceid", "invoiceref", "invoicereference", "factuurnummer", "rechnungsnummer", "numerofacture"],
  invoice_date: ["invoicedate", "issuedate", "documentdate", "dateofinvoice", "factuurdatum", "rechnungsdatum", "datefacture"],
  paid_date: ["paiddate", "paymentdate", "paidon", "datepaid", "valuedate", "settlementdate", "betaaldatum", "zahlungsdatum", "datepaiement"],
  bic: ["bic", "swift", "swiftbic", "swiftcode", "bicswift"],
  description: ["description", "memo", "details", "narrative", "omschrijving", "beschreibung", "period", "serviceperiod"],
} as const;
export type Column = keyof typeof COLUMNS;
/** Columns a file must have; bic and description are optional, and paid_date may be empty in a row. */
export const REQUIRED: readonly Column[] = ["supplier", "iban", "amount", "currency", "invoice_no", "invoice_date", "paid_date"];

/** The most rows one file may hold (a year of a mid-sized company's payables), and the most bytes. */
export const MAX_ROWS = 20_000;
export const MAX_BYTES = 8 * 1024 * 1024;

export interface ShadowRow {
  /** The line of the file it was read from (1 is the header). */
  line: number;
  supplier: string;
  /** An IBAN without spaces, upper case; "" when the cell held something else (then `account` holds it). */
  iban: string;
  /** A bank account that is not an IBAN (a US or UK account number), digits only; "" otherwise. */
  account: string;
  bic: string;
  amount_cents: number;
  currency: string;
  invoice_no: string;
  /** YYYY-MM-DD. */
  invoice_date: string;
  /** YYYY-MM-DD, or "" when the cell was empty. */
  paid_date: string;
  description: string;
}

export interface RefusedRow { line: number; reason: string }
export interface ParsedCsv { rows: ShadowRow[]; refused: RefusedRow[]; columns: Partial<Record<Column, string>>; separator: string }

/** A file that cannot be read at all (no header, a required column missing, too large): nothing in it is replayed. */
export class ShadowCsvError extends Error {}

export interface CsvOptions {
  /** How a day written with slashes or dots is read when both readings are possible: day first (31/12/2026, the default) or month first (12/31/2026). */
  dates?: "dmy" | "mdy";
}

const key = (h: string) => h.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Records of a CSV text (RFC 4180: quoted fields with "" for a quote, line breaks inside quotes), each with its first line. */
function records(text: string, sep: string): { line: number; cells: string[] }[] {
  const out: { line: number; cells: string[] }[] = [];
  let cells: string[] = [], cell = "", quoted = false, line = 1, start = 1, i = 0;
  const end = () => { cells.push(cell); cell = ""; };
  for (; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else { if (ch === "\n") line++; cell += ch; }
      continue;
    }
    if (ch === '"' && cell.trim() === "") { cell = ""; quoted = true; continue; }
    if (ch === sep) { end(); continue; }
    if (ch === "\r") continue;
    if (ch === "\n") {
      end();
      out.push({ line: start, cells });
      cells = []; line++; start = line;
      continue;
    }
    cell += ch;
  }
  if (quoted) throw new ShadowCsvError(`line ${start}: a quoted field is never closed`);
  if (cell !== "" || cells.length) { end(); out.push({ line: start, cells }); }
  return out.filter((r) => r.cells.some((c) => c.trim() !== ""));
}

/** The separator the header uses: a comma, a semicolon (European exports) or a tab, whichever splits it into most fields. */
function separatorOf(header: string): string {
  const count = (s: string) => header.split(s).length;
  return [",", ";", "\t"].reduce((best, s) => (count(s) > count(best) ? s : best), ",");
}

const SYMBOLS: Record<string, string> = { "€": "EUR", $: "USD", "£": "GBP", "¥": "JPY", "₣": "CHF" };

/** An amount as a bank or package exports it ("1,850.00", "1.850,00", "€ 1850", "1850.5") in cents, or why not. */
export function amountCents(raw: string): number | string {
  // A currency sign or an ISO code written before or after the number ("€ 1850", "EUR 1850", "1850 EUR") is not part of it.
  const s = raw.trim().replace(/[€$£¥₣]/g, "").replace(/^[A-Z]{3}(?=[\s\d-])|(?<=[\d\s])[A-Z]{3}$/g, "").replace(/[\s\u00a0\u202f']/g, "");
  if (!s) return "no amount";
  if (/^-|^\(.*\)$|-$/.test(s)) return `the amount ${JSON.stringify(raw.trim())} is negative: a credit, not a paid invoice`;
  if (!/^\d[\d.,]*$/.test(s)) return `the amount ${JSON.stringify(raw.trim())} is not a number`;
  const lastDot = s.lastIndexOf("."), lastComma = s.lastIndexOf(",");
  let decimal: "." | "," | null = null;
  if (lastDot >= 0 && lastComma >= 0) decimal = lastDot > lastComma ? "." : ",";
  else {
    const sep = lastDot >= 0 ? "." : lastComma >= 0 ? "," : null;
    if (sep) {
      const after = s.length - s.lastIndexOf(sep) - 1;
      const several = s.split(sep).length > 2;
      // One separator with one or two digits after it is the decimal point; three digits after it (or several of it) group thousands.
      if (!several && after <= 2) decimal = sep;
      else if (after !== 3) return `the amount ${JSON.stringify(raw.trim())} cannot be read as money`;
    }
  }
  const group = decimal === "." ? "," : decimal === "," ? "." : /[.,]/.exec(s)?.[0] ?? "";
  const [whole, frac = ""] = (group ? s.split(group).join("") : s).split(decimal ?? "\u0000");
  if (!/^\d+$/.test(whole!) || !/^\d{0,2}$/.test(frac)) return `the amount ${JSON.stringify(raw.trim())} cannot be read as money`;
  if (whole!.length > 11) return `the amount ${JSON.stringify(raw.trim())} is too large`;
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return cents > 0 ? cents : `the amount ${JSON.stringify(raw.trim())} is zero`;
}

/** A day as YYYY-MM-DD, from 2026-03-02, 2026/03/02, 02-03-2026, 02/03/2026, 02.03.2026 (or 03/02/2026 month first), or why not. */
export function dayOf(raw: string, order: "dmy" | "mdy" = "dmy"): string | null {
  const s = raw.trim().replace(/[T ].*$/, "");
  let y: number, m: number, d: number;
  let hit = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (hit) [y, m, d] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  else if ((hit = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s))) {
    const [a, b] = [Number(hit[1]), Number(hit[2])];
    [d, m] = order === "mdy" ? [b, a] : [a, b];
    y = Number(hit[3]);
  } else return null;
  const iso = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const t = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso && y >= 1990 && y <= 2100 ? iso : null;
}

/** A plain, printable cell: control and invisible format characters taken out, spaces collapsed, at most `max` characters. */
const plain = (s: string, max: number) => s.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * The rows of a shadow CSV. Throws ShadowCsvError when the file cannot be read as one (it names the line or the column);
 * a row that cannot be read is refused on its own, with its line number and the reason.
 */
export function parseShadowCsv(text: string, o: CsvOptions = {}): ParsedCsv {
  if (text.length > MAX_BYTES) throw new ShadowCsvError(`the file is larger than ${MAX_BYTES / 1024 / 1024} MB`);
  // Lines starting with # before the header are comments (a label such as "made-up data"); they keep their line numbers.
  const lines = text.replace(/^\uFEFF/, "").split("\n");
  let lead = 0;
  while (lead < lines.length && /^\s*#/.test(lines[lead]!)) lines[lead++] = "";
  const body = lines.join("\n");
  const firstLine = lines[lead]?.replace(/\r$/, "") ?? "";
  if (!firstLine.trim()) throw new ShadowCsvError("line 1: the file has no header line");
  const separator = separatorOf(firstLine);
  const all = records(body, separator);
  const [header, ...data] = all;
  if (!header) throw new ShadowCsvError("line 1: the file has no header line");
  if (data.length > MAX_ROWS) throw new ShadowCsvError(`the file has ${data.length} rows; at most ${MAX_ROWS} are replayed at once`);
  const index: Partial<Record<Column, number>> = {};
  const columns: Partial<Record<Column, string>> = {};
  header.cells.forEach((h, i) => {
    const k = key(h);
    for (const [col, names] of Object.entries(COLUMNS) as [Column, readonly string[]][]) {
      if (index[col] === undefined && names.includes(k)) { index[col] = i; columns[col] = h.trim(); return; }
    }
  });
  const missing = REQUIRED.filter((c) => index[c] === undefined);
  if (missing.length) {
    throw new ShadowCsvError(`line ${header.line}: the header has no column for ${missing.map((c) => c.replace(/_/g, " ")).join(", ")} (found: ${header.cells.map((h) => JSON.stringify(h.trim())).join(", ")}); docs/shadow/README.md lists the names each column may go by`);
  }

  const rows: ShadowRow[] = [];
  const refused: RefusedRow[] = [];
  for (const r of data) {
    const cell = (c: Column) => (index[c] === undefined ? "" : (r.cells[index[c]!] ?? ""));
    const why: string[] = [];
    if (r.cells.length < header.cells.length) why.push(`it has ${r.cells.length} fields, the header ${header.cells.length}`);
    const supplier = plain(cell("supplier"), 140);
    if (!supplier) why.push("no supplier");
    const invoiceNo = plain(cell("invoice_no"), 80);
    if (!invoiceNo) why.push("no invoice number");
    const cents = amountCents(cell("amount"));
    if (typeof cents === "string") why.push(cents);
    const curRaw = plain(cell("currency"), 8);
    const currency = SYMBOLS[curRaw] ?? curRaw.toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) why.push(curRaw ? `the currency ${JSON.stringify(curRaw)} is not a three-letter code` : "no currency");
    const issued = dayOf(cell("invoice_date"), o.dates);
    if (!issued) why.push(cell("invoice_date").trim() ? `the invoice date ${JSON.stringify(plain(cell("invoice_date"), 40))} is not a day` : "no invoice date");
    const paidRaw = cell("paid_date").trim();
    const paid = paidRaw ? dayOf(paidRaw, o.dates) : "";
    if (paid === null) why.push(`the paid date ${JSON.stringify(plain(paidRaw, 40))} is not a day`);
    else if (paid && issued && paid < issued) why.push(`it was paid (${paid}) before its invoice date (${issued})`);
    const accountRaw = plain(cell("iban"), 64).replace(/[\s.-]/g, "").toUpperCase();
    const isIban = /^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(accountRaw);
    if (accountRaw && !isIban && !/^\d{4,34}$/.test(accountRaw)) why.push(`the account ${JSON.stringify(plain(cell("iban"), 40))} is neither an IBAN nor an account number`);
    const bic = plain(cell("bic"), 11).replace(/\s/g, "").toUpperCase();
    if (bic && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic)) why.push(`the BIC ${JSON.stringify(bic)} is not a BIC`);
    if (why.length) { refused.push({ line: r.line, reason: why.join("; ") }); continue; }
    rows.push({
      line: r.line, supplier, iban: isIban ? accountRaw : "", account: isIban ? "" : accountRaw, bic, amount_cents: cents as number, currency,
      invoice_no: invoiceNo, invoice_date: issued!, paid_date: paid as string, description: plain(cell("description"), 200),
    });
  }
  return { rows, refused, columns, separator };
}

