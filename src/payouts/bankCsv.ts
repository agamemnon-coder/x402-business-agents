// A bank's own CSV (or tab) export, one explicit profile per bank, read strictly into the same shape as camt.053
// (./camt053.ts), so matching, flags and "never twice" stay in one place (./statementRecon.ts).
//
// A CSV says less than a camt.053 and no standard fixes it, so nothing here is a guess: a profile is an exact header row
// (or, for a file without one, the exact shape of a row), one date order, one decimal sign and one way to say in or out.
// A line that lacks something is kept without it: no counterparty IBAN or no reference means a person looks, never
// "booked". A direct debit (a mandate) is never a payment from Purser's file: its counterparty is left out.
//
// Refused whole: a header Purser does not know, a row with too few or too many cells, a last line that is cut off, an
// amount, day or own account that is not written as this bank writes it (a formula, for one), a running balance that
// does not add up, and a layout that does not say the currency (bunq, Triodos) or the account (Revolut Business): the
// currency and the account are part of what must match exactly, so those banks' MT940 or CAMT.053 is asked for.
//
// Where each layout comes from is its `source`; `confirmed` is true only when the bank itself describes it. Read on 24
// Dec 2026. None was tested with a real bank's file. The table for people: docs/integrations/bank-statements.md.
import type { Camt053, StatementEntry } from "./camt053.js";
import { STATEMENT_MAX_LINES, StatementRefused } from "./statementBytes.js";
import { csvCents, dayOf, dutchIban, ibanOrNull, movement, nameLines, reasonCode, referenceOf, textFields } from "./statementText.js";

type Quote = '"' | "'" | null;
/** One row as its profile reads it: the amount is signed (money out is negative). */
interface Row {
  iban: string; currency: string; day: string; pending?: boolean; cents: number;
  /** The balance after the movement, or null when the export gives none. */
  balance: number | null;
  counterparty: string | null; endToEndId: string | null; text: string; ref?: string | null; collection?: boolean; returned?: string;
}
type Cell = (name: string) => string;
export interface CsvProfile {
  id: string;
  bank: string;
  source: string;
  /** Whether the bank itself describes this layout. */
  confirmed: boolean;
  /** The bank codes an own account of this bank's export can have (the letters in a Dutch IBAN). */
  codes: readonly string[];
  separators: readonly string[];
  quote: Quote;
  /** The lines before the header row, exactly (compared without empty cells at the end). */
  preamble?: string;
  /** The exact header rows; several when the bank has several. Without them, `columns` names the cells and `shape` knows a row. */
  headers?: readonly (readonly string[])[];
  /** The names `read` uses, by place, when the headers differ in language only; without them the header's own. */
  names?: readonly string[];
  columns?: readonly string[];
  shape?: (cell: Cell) => boolean;
  read: (cell: Cell, where: string) => Row;
}

const ymd = (s: string, where: string) => { const m = /^(\d{4})(\d{2})(\d{2})$/.exec(s); if (!m) throw badDay(s, where); return dayOf(m[1]!, m[2]!, m[3]!, where); };
const iso = (s: string, where: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); if (!m) throw badDay(s, where); return dayOf(m[1]!, m[2]!, m[3]!, where); };
const dmy = (s: string, where: string) => { const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(s); if (!m) throw badDay(s, where); return dayOf(m[3]!, m[2]!, m[1]!, where); };
const badDay = (s: string, where: string) => new StatementRefused("date", `${where}: ${JSON.stringify(s.slice(0, 40))} is not a day as this bank writes it`);
const currency = (s: string, where: string) => { if (!/^[A-Z]{3}$/.test(s)) throw new StatementRefused("currency", `${where}: ${JSON.stringify(s.slice(0, 20))} is not a currency`); return s; };
/** An amount without a sign, and the word that says which way the money went. */
const signed = (cents: number, word: string, out: readonly string[], into: readonly string[], where: string) => {
  if (cents < 0 || (!out.includes(word) && !into.includes(word))) throw new StatementRefused("amount", `${where}: it does not say plainly whether the money came in or went out`);
  return out.includes(word) && cents !== 0 ? -cents : cents;
};

const ING_NL = ["Datum", "Naam / Omschrijving", "Rekening", "Tegenrekening", "Code", "Af Bij", "Bedrag (EUR)", "Mutatiesoort", "Mededelingen"];
const ING_EN = ["Date", "Name / Description", "Account", "Counterparty", "Code", "Debit/credit", "Amount (EUR)", "Transaction type", "Notifications"];
const RABO_NL = ["IBAN/BBAN", "Munt", "BIC", "Volgnr", "Datum", "Rentedatum", "Bedrag", "Saldo na trn", "Tegenrekening IBAN/BBAN", "Naam tegenpartij", "Naam uiteindelijke partij", "Naam initiërende partij", "BIC tegenpartij", "Code",
  "Batch ID", "Transactiereferentie", "Machtigingskenmerk", "Incassant ID", "Betalingskenmerk", "Omschrijving-1", "Omschrijving-2", "Omschrijving-3", "Reden retour", "Oorspr bedrag", "Oorspr munt", "Koers"];
const RABO_EN = ["IBAN/BBAN", "Ccy", "BIC", "Seq No", "Date", "Value Date", "Amount", "Bal After Bkng", "Counterpty IBAN/BBAN", "Name Counterpty", "Name Ultimate Pty", "Name Initiating Pty", "Counterpty BIC", "Code",
  "Batch ID", "Transaction Reference", "Mandate Reference", "Collector ID", "Payment Reference", "Description-1", "Description-2", "Description-3", "Reasoncode", "Instr Amt", "Instr Ccy", "Rate"];
const KNAB = ["Rekeningnummer", "Transactiedatum", "Valutacode", "CreditDebet", "Bedrag", "Tegenrekeningnummer", "Tegenrekeninghouder", "Valutadatum", "Betaalwijze", "Omschrijving", "Type betaling", "Machtigingsnummer", "Incassant ID"];
const ASN_CODES = ["ASNB", "SNSB", "RBRB"];
const asnShape = (cell: Cell) => /^\d{2}-\d{2}-\d{4}$/.test(cell("day")) && /^NL\d{2}[A-Z]{4}\d{10}$/.test(cell("own")) && /^[A-Z]{3}$/.test(cell("ccyBalance")) && /^[A-Z]{3}$/.test(cell("ccy")) && /^\d{2}-\d{2}-\d{4}$/.test(cell("journal"));
const asnRow = (cell: Cell, where: string): Row => {
  if (cell("ccyBalance") !== cell("ccy")) throw new StatementRefused("currency", `${where}: the movement is in another currency than the account`);
  const cents = csvCents(cell("amount"), ".", where), serial = cell("serial");
  if (!/^\d{1,12}$/.test(serial)) throw new StatementRefused("invalid", `${where}: the bank's serial number is missing`);
  return {
    iban: cell("own"), currency: currency(cell("ccy"), where), day: dmy(cell("day"), where), cents, balance: csvCents(cell("before"), ".", where) + cents, counterparty: ibanOrNull(cell("other")), endToEndId: null,
    // The bank says the serial number is unique (of its processing day, in the older layout): the line's own reference.
    text: `${cell("payref")} ${cell("text")}`, ref: `${dmy(cell("journal"), where)}/${serial}`, returned: cell("type") === "RTI" ? "" : undefined,
  };
};

export const CSV_PROFILES: readonly CsvProfile[] = [
  {
    id: "ing", bank: "ING", confirmed: false, codes: ["INGB"], separators: [",", ";"], quote: '"',
    source: "open source (ofxstatement-dutch 1.7.1, YNABGoingDutch, csv2qif): ING offers a CSV and publishes no description of it that we found",
    headers: [ING_NL, ING_EN, [...ING_NL, "Saldo na mutatie", "Tag"], [...ING_EN, "Resulting balance", "Tag"]], names: [...ING_NL, "Saldo na mutatie", "Tag"],
    read: (cell, where) => ({
      iban: cell("Rekening"), currency: "EUR", day: ymd(cell("Datum"), where), cents: signed(csvCents(cell("Bedrag (EUR)"), ",", where), cell("Af Bij"), ["Af", "Debit"], ["Bij", "Credit"], where),
      balance: cell("Saldo na mutatie") === "" ? null : csvCents(cell("Saldo na mutatie"), ",", where), counterparty: ibanOrNull(cell("Tegenrekening")), endToEndId: null, text: cell("Mededelingen"), collection: cell("Code") === "IC",
    }),
  },
  {
    id: "rabobank", bank: "Rabobank", confirmed: false, codes: ["RABO"], separators: [",", ";"], quote: '"',
    source: "open source (beancount-rabobank 0.4.0, bank2ynab): Rabobank describes its credit card CSV (July 2020, the same dates and amounts), not this one, as far as we found",
    headers: [RABO_NL, RABO_EN], names: RABO_NL,
    read: (cell, where) => {
      const sign = cell("Bedrag");
      if (!/^[+-]/.test(sign)) throw new StatementRefused("amount", `${where}: the amount has no plus or minus sign`);
      return {
        iban: cell("IBAN/BBAN"), currency: currency(cell("Munt"), where), day: iso(cell("Datum"), where), cents: csvCents(sign, ",", where), balance: csvCents(cell("Saldo na trn"), ",", where),
        counterparty: ibanOrNull(cell("Tegenrekening IBAN/BBAN")), endToEndId: referenceOf(cell("Transactiereferentie")), text: [cell("Betalingskenmerk"), cell("Omschrijving-1"), cell("Omschrijving-2"), cell("Omschrijving-3")].join(" "),
        collection: cell("Machtigingskenmerk") !== "" || cell("Incassant ID") !== "", returned: cell("Reden retour") || undefined,
      };
    },
  },
  {
    id: "abnamro", bank: "ABN AMRO", confirmed: false, codes: ["ABNA"], separators: ["\t"], quote: null,
    source: "open source (abn-amro-statement-parser): ABN AMRO offers this file as TXT and publishes no description of it that we found",
    columns: ["account", "ccy", "day", "before", "after", "value", "amount", "text"],
    shape: (cell) => /^\d{9,10}$/.test(cell("account")) && /^[A-Z]{3}$/.test(cell("ccy")) && /^\d{8}$/.test(cell("day")) && /^\d{8}$/.test(cell("value")),
    read: (cell, where) => {
      const cents = csvCents(cell("amount"), ",", where), after = csvCents(cell("after"), ",", where);
      if (csvCents(cell("before"), ",", where) + cents !== after) throw new StatementRefused("balance", `${where}: the balance before and the amount do not add up to the balance after`);
      const f = textFields(cell("text"));
      return { iban: dutchIban("ABNA", cell("account")), currency: currency(cell("ccy"), where), day: ymd(cell("day"), where), cents, balance: after, counterparty: f.iban, endToEndId: f.endToEndId, text: f.remittance, collection: f.collection, returned: f.returnReason ?? undefined };
    },
  },
  {
    id: "knab", bank: "Knab", confirmed: false, codes: ["KNAB"], separators: [";"], quote: '"',
    source: "open source (ofxstatement-dutch 1.7.1, YNABGoingDutch): Knab offers a CSV and publishes no description of it that we found",
    preamble: "KNAB EXPORT", headers: [[...KNAB, "Adres", "Referentie", "Boekdatum", ""], [...KNAB, "Referentie", "Boekdatum", ""]],
    read: (cell, where) => ({
      iban: cell("Rekeningnummer"), currency: currency(cell("Valutacode"), where), day: dmy(cell("Boekdatum") || cell("Transactiedatum"), where), pending: cell("Boekdatum") === "",
      cents: signed(csvCents(cell("Bedrag"), ",", where), cell("CreditDebet"), ["D", "Afschrijvingen", "Afschrijving"], ["C", "Bijschrijvingen", "Bijschrijving"], where), balance: null,
      counterparty: ibanOrNull(cell("Tegenrekeningnummer")), endToEndId: null, text: cell("Omschrijving"), collection: cell("Machtigingsnummer") !== "" || cell("Incassant ID") !== "",
    }),
  },
  {
    id: "asn", bank: "ASN Bank", confirmed: true, codes: ASN_CODES, separators: [",", ";"], quote: "'",
    source: "ASN Bank, \"Uitleg transactieoverzicht in ASN Online Bankieren\" (30 Sept 2025): the fields and their order; the separator and the quotes are from open source",
    columns: ["day", "own", "other", "name", "ccyBalance", "before", "ccy", "amount", "journal", "value", "code", "type", "serial", "payref", "text", "page", "category"], shape: asnShape, read: asnRow,
  },
  {
    id: "asn-19", bank: "ASN Bank (older layout; also SNS and RegioBank)", confirmed: false, codes: ASN_CODES, separators: [",", ";"], quote: "'",
    source: "open source (ofxstatement-dutch 1.7.1, YNABGoingDutch), after the bank's earlier description, which we could not open",
    columns: ["day", "own", "other", "name", "street", "postcode", "city", "ccyBalance", "before", "ccy", "amount", "journal", "value", "code", "type", "serial", "payref", "text", "page"], shape: asnShape, read: asnRow,
  },
];

// ── The file ──

const MAX_CELL = 2_000;
/** The rows of a CSV text, each with the line it starts on. Strict: a quote opens and closes a whole cell, or the file is refused. */
function rowsOf(text: string, sep: string, quote: Quote): { line: number; cells: string[] }[] {
  const out: { line: number; cells: string[] }[] = [];
  let i = 0, line = 1;
  while (i < text.length) {
    const start = line, cells: string[] = [];
    if (out.length > STATEMENT_MAX_LINES + 2) throw new StatementRefused("too_many", `more than ${STATEMENT_MAX_LINES} lines; nothing is read`);
    for (;;) {
      let cell = "";
      const q = quote !== null && (text[i] === '"' || text[i] === quote) ? text[i]! : null;
      if (q !== null) {
        i++;
        for (;;) {
          const end = text.indexOf(q, i);
          if (end < 0) throw new StatementRefused("incomplete", `line ${start} is cut off: a quoted cell is never closed. Download the file again`);
          cell += text.slice(i, end);
          i = end + 1;
          const next = text[i];
          if (next === undefined || next === sep || next === "\n") break;
          // Two double quotes are one. ASN's single quotes are not doubled: one before anything else is part of the text.
          if (q === '"' && next === '"') { cell += '"'; i++; } else if (q === "'") cell += "'";
          else throw new StatementRefused("invalid", `line ${start}: text stands behind a closed quote`);
          if (cell.length > MAX_CELL) throw new StatementRefused("invalid", `line ${start}: a cell is longer than ${MAX_CELL} characters`);
        }
        line += cell.split("\n").length - 1;
      } else {
        const from = i;
        while (i < text.length && text[i] !== sep && text[i] !== "\n") i++;
        cell = text.slice(from, i);
        if (quote !== null && cell.includes('"')) throw new StatementRefused("invalid", `line ${start}: a quote stands in the middle of a cell`);
        // Without a line break or a closing quote nobody can tell whether the last cell is whole.
        if (i >= text.length) throw new StatementRefused("incomplete", `line ${start}, the last one, is cut off. Download the file again`);
      }
      if (cell.length > MAX_CELL) throw new StatementRefused("invalid", `line ${start}: a cell is longer than ${MAX_CELL} characters`);
      cells.push(cell.trim());
      if (text[i] === sep) { i++; if (i >= text.length) throw new StatementRefused("incomplete", `line ${start}, the last one, is cut off. Download the file again`); continue; }
      break;
    }
    if (text[i] === "\n") i++;
    line++;
    if (cells.length > 1 || cells[0] !== "") out.push({ line: start, cells });
  }
  return out;
}

/** One line on its own, or null when it is no row in this form. */
const firstRow = (line: string, sep: string, quote: Quote): string[] | null => { try { return rowsOf(`${line}\n`, sep, quote)[0]?.cells ?? null; } catch (e) { if (e instanceof StatementRefused) return null; throw e; } };
const sameHeader = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x.toLowerCase() === b[i]!.toLowerCase());

export interface CsvMatch { profile: CsvProfile; sep: string; columns: readonly string[]; skip: number }
/** Every profile this text is an export of, by its header row or the shape of its first row: one is a match, more is ambiguous. */
export function csvProfilesOf(text: string): CsvMatch[] {
  const lines = text.slice(0, 20_000).split("\n");
  return CSV_PROFILES.flatMap((profile) => profile.separators.flatMap((sep): CsvMatch[] => {
    const skip = profile.preamble === undefined ? 0 : 1;
    if (skip && lines[0]!.replace(/[;,"\s]+$/, "").replace(/^"/, "") !== profile.preamble) return [];
    const first = firstRow(lines[skip] ?? "", sep, profile.quote);
    if (!first) return [];
    if (profile.headers) {
      const h = profile.headers.find((x) => sameHeader(x, first));
      return h ? [{ profile, sep, skip: skip + 1, columns: (profile.names ?? h).slice(0, h.length) }] : [];
    }
    return first.length === profile.columns!.length && profile.shape!((n) => first[profile.columns!.indexOf(n)] ?? "") ? [{ profile, sep, skip, columns: profile.columns! }] : [];
  }));
}

/** Exports Purser knows and does not read, and what to download instead; null for any other text. */
export function csvNotRead(text: string): StatementRefused | null {
  const first = text.slice(0, 4_000).split("\n")[0]!.replace(/"/g, "").toLowerCase();
  const no = (bank: string, lacks: string) => new StatementRefused("csv_not_read", `${bank}'s CSV does not say ${lacks}, so no payment can be told from it for sure. Download MT940 or CAMT.053 from ${bank} instead`);
  if (/^(date,interest date,amount,account,counterparty,name,description|datum,rentedatum,bedrag,rekening,tegenrekening,naam,omschrijving)$/.test(first)) return no("bunq", "the currency");
  if (/^date started \(utc\)/.test(first)) return no("Revolut Business", "which IBAN it is of");
  if (/^\d{2}-\d{2}-\d{4},nl\d{2}trio\d{10},/.test(first)) return no("Triodos", "the currency");
  return null;
}

/** Parses a bank's CSV by its profile; throws StatementRefused when any row cannot be read. */
export function parseBankCsv(text: string, { profile, sep, columns, skip }: CsvMatch): Camt053 {
  const all = rowsOf(text, sep, profile.quote).slice(skip);
  if (all.length === 0) throw new StatementRefused("empty", "the file holds no lines: choose the days of the payment and download it again");
  if (all.length > STATEMENT_MAX_LINES) throw new StatementRefused("too_many", `more than ${STATEMENT_MAX_LINES} lines; nothing is read`);
  const accounts = new Map<string, { iban: string; currency: string; rows: { r: Row; raw: string; line: number }[] }>();
  const refs = new Set<string>();
  for (const { line, cells } of all) {
    const where = `line ${line}`;
    if (cells.length !== columns.length) throw new StatementRefused("invalid", `${where} has ${cells.length} cells and the others ${columns.length}: the file is not whole or was changed`);
    const r = profile.read((name) => cells[columns.indexOf(name)] ?? "", where);
    const iban = ibanOrNull(r.iban);
    if (!iban || !profile.codes.includes(iban.slice(4, 8))) throw new StatementRefused("account", `${where}: your own account is not written as an IBAN of ${profile.bank}`);
    if (r.ref) {
      if (refs.has(`${iban} ${r.ref}`)) throw new StatementRefused("invalid", `${where}: the bank's reference ${r.ref} is in the file twice`);
      refs.add(`${iban} ${r.ref}`);
    }
    const k = `${iban} ${r.currency}`, a = accounts.get(k) ?? { iban, currency: r.currency, rows: [] };
    a.rows.push({ r, raw: JSON.stringify(cells), line });
    accounts.set(k, a);
  }
  let from = "", to = "";
  const statements = [...accounts.values()].map((a) => {
    const lines = a.rows.map(({ r, raw }, i): { entry: StatementEntry; balanceAfter: number | null; raw: string } => {
      if (from === "" || r.day < from) from = r.day;
      if (r.day > to) to = r.day;
      return {
        raw, balanceAfter: r.balance,
        entry: movement(i, { cents: Math.abs(r.cents), currency: r.currency, credit: r.cents > 0, pending: r.pending, day: r.day, ref: r.ref, counterparty: r.counterparty, endToEndId: r.endToEndId, text: r.text, collection: r.collection,
          returned: r.returned === undefined ? null : { reason: reasonCode(r.returned), additional: "" } }),
      };
    });
    const given = lines.filter((l) => l.balanceAfter !== null).length;
    if (given > 0) {
      if (given !== lines.length) throw new StatementRefused("balance", "some lines give the balance after them and others do not: the file is not whole or was changed");
      // Banks write the oldest line first or last: one of the two must add up from line to line, all the way.
      const addsUp = (x: typeof lines) => x.every((l, i) => i === 0 || x[i - 1]!.balanceAfter! + (l.entry.creditDebit === "CRDT" ? 1 : -1) * l.entry.amountCents === l.balanceAfter);
      const booked = [lines, [...lines].reverse()].filter(addsUp);
      if (booked.length === 0) throw new StatementRefused("balance", "the balances in the file do not follow from its lines: a line is missing or was changed. Download the file again, all transactions of the days you choose");
      // When both ways add up (one line, or lines that undo each other) the order is not known, and no line gets a name.
      if (booked.length === 1) nameLines(`csv.${profile.id}`, booked[0]!.map((l) => ({ entry: l.entry, balanceAfter: l.balanceAfter!, raw: l.raw })));
    }
    return { id: `${a.iban.slice(-4)} ${a.currency} ${a.rows.length}`, accountIban: a.iban, accountCurrency: a.currency, entries: lines.map((l) => l.entry) };
  });
  return { version: `csv.${profile.id}`, msgId: `${from} ${to}`, createdAt: `${to}T00:00:00Z`, statements };
}
