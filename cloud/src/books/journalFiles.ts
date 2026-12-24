// The ledger's journal entries as a file for SnelStart, Twinfield and Yuki (24 Dec 2026). Each of these has an interface
// Purser does not use: SnelStart reviews every application and Twinfield certifies the software; Yuki's gives a bill no
// currency and no account number. All three take a file, so a person downloads it here and imports it there. A FORMAT
// EXPORT: nobody has imported one of these files yet, and Purser calls none of the three.
//
// The columns are each product's own, from its own pages (read 24 Dec 2026):
//   SnelStart   kennisplein.snelstart.nl, "Boekingen importeren in SnelStart 12": the sample file's header; dates
//               dd-mm-yyyy, a decimal comma, both amounts on every line, the daybook's number in digits.
//   Twinfield   the "Journaalposten (memoriaal)" template, 13 columns, never fewer and never in another order; debit or
//               credit in English. The page gives no date format for a CSV, so the day is written year-month-day.
//   Yuki        "Financieel importbestand": dates dd/mm/yyyy, a decimal comma, a credit is negative.
//
// What a file cannot say is left out and counted, never bent: SnelStart's and Yuki's columns have no currency, so an entry
// that is not all in euros is not in their file (it would be booked as euros), and Twinfield's has one currency an entry.
// The accounts are Purser's own numbers. Every line names its Purser entry, so an entry imported twice can be found.

import type { TenantDb } from "../tenant.js";

export const JOURNAL_FILES = ["snelstart", "twinfield", "yuki"] as const;
export type JournalFile = (typeof JOURNAL_FILES)[number];
export const isJournalFile = (f: string): f is JournalFile => (JOURNAL_FILES as readonly string[]).includes(f);

interface Entry { entry_id: number; posting_date: string; description: string }
interface Line { entry_id: number; line_no: number; account: string; currency: string; debit_cents: number; credit_cents: number; vat_code: string | null }

/** Text for a cell: descriptions hold supplier text. No separator, quote or control character, and no start of a formula. */
export const plainText = (s: string, max = 200): string =>
  s.replace(/[\p{Cc}\p{Zl}\p{Zp};"]/gu, " ").replace(/ +/g, " ").replace(/^[\s=+\-@']+/, "").trim().slice(0, max);
/** Whole cents with a comma or a point, no thousands separator. */
const amount = (cents: number, point: "," | "."): string => `${cents < 0 ? "-" : ""}${Math.trunc(Math.abs(cents) / 100)}${point}${String(Math.abs(cents) % 100).padStart(2, "0")}`;
const day = (iso: string, sep: "-" | "/") => [iso.slice(8, 10), iso.slice(5, 7), iso.slice(0, 4)].join(sep);

/** What the daybook must look like, or why it does not. SnelStart has no default: the number is the company's own. */
export function daybookOf(format: JournalFile, given: string | null): { daybook: string } | { error: string } {
  if (format === "yuki") return { daybook: "" };
  if (format === "snelstart") return given && /^\d{1,9}$/.test(given) ? { daybook: given } : { error: "daybook must be the number of your general journal (memoriaal) in SnelStart, in digits" };
  const code = given || "MEMO";
  return /^[A-Za-z0-9]{1,16}$/.test(code) ? { daybook: code } : { error: "daybook must be the code of your general journal in Twinfield: letters and digits, like MEMO" };
}

const HEADER: Record<JournalFile, readonly string[]> = {
  snelstart: ["fldDagboek", "fldBoekingcode", "fldDatum", "fldGrootboeknummer", "fldDebet", "fldCredit", "fldOmschrijving", "fldBoekstuk"],
  twinfield: ["Code", "Valuta", "Datum", "Periode", "Nummer", "Grtboekrek.", "Rel/KPL", "Prj/activa", "Bedrag", "DebitCredit", "Omschrijving", "Factuurnummer", "Btwcode"],
  yuki: ["Regelnummer", "Datum", "Omschrijving", "Grootboekrekeningnummer", "Bedrag", "Kvk-nummer", "Relatiecode", "Relatienaam", "Projectcode", "Projectnaam"],
};

/** The entries between two days as one file, and how many entries the format cannot hold. */
export async function journalFile(db: TenantDb, format: JournalFile, daybook: string, from: string | null, to: string | null): Promise<{ text: string; entries: number; left_out: number }> {
  const entries = (await db.select<Entry>("ledger_entries", {}, { order: ["entry_id"] })).filter((e) => (!from || e.posting_date >= from) && (!to || e.posting_date <= to));
  const by = new Map<number, Line[]>();
  for (const l of await db.select<Line>("ledger_lines", {}, { order: ["entry_id", "line_no"] })) by.set(l.entry_id, [...(by.get(l.entry_id) ?? []), l]);
  const rows: string[][] = [];
  let kept = 0;
  for (const e of entries) {
    const lines = by.get(e.entry_id) ?? [], held = new Set(lines.map((l) => l.currency));
    if (held.size !== 1 || (format !== "twinfield" && !held.has("EUR"))) continue;
    kept++;
    const mark = `Purser ${e.entry_id}`, said = plainText(`${mark} ${e.description}`);
    for (const l of lines) {
      const net = l.debit_cents - l.credit_cents;
      if (format === "snelstart") rows.push([daybook, String(e.entry_id), day(e.posting_date, "-"), l.account, amount(Math.max(net, 0), ","), amount(Math.max(-net, 0), ","), said, mark]);
      else if (format === "twinfield") rows.push([daybook, l.currency, e.posting_date, e.posting_date.slice(0, 7).replace("-", "/"), String(e.entry_id), l.account, "", "", amount(Math.abs(net), "."), net < 0 ? "credit" : "debit", said, "", ""]);
      else rows.push([String(rows.length + 1), day(e.posting_date, "/"), said, l.account, amount(net, ","), "", "", "", "", ""]);
    }
  }
  return { text: [[...HEADER[format]], ...rows].map((r) => r.join(";")).join("\r\n") + "\r\n", entries: kept, left_out: entries.length - kept };
}
