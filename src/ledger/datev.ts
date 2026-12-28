// The DATEV export (v1.7.0): the booked supplier payments of one month, from the ledger's journal (src/ledger/core.ts),
// as a DATEV Buchungsstapel: an "EXTF" file (format 700, category 21, Buchungsstapel, version 13) with the header line,
// the column line and one posting per line, for a German tax adviser to import into DATEV Rechnungswesen.
//
// What is exported: every entry posted in the month that moves money out of or back into a bank account (12xx) against
// the payables (2100): a supplier payment, the bank fee booked in the same entry, and a reversal of one. Each amount of
// such an entry is one posting against the bank account (Konto: the ledger's account; Gegenkonto: the bank; S when the
// account is debited, H when credited), in EUR, the amount with a decimal comma, the posting day as Belegdatum (TTMM),
// the invoice number as Belegfeld 1 and the entry's description as Buchungstext. Accruals (no money moved), receipts
// and other months are not in it. An entry it cannot express (another currency, or more than one bank line) is listed in
// `skipped`, with why, never guessed.
//
// The period lock (P13-042, src/ledger/periodLock.ts): a closed month's batch is written as fixed (Festschreibung 1),
// so DATEV fixes its postings on import; an open month's is not, with a warning that it can still change. A month
// holding an entry written into it after it closed is refused (PeriodLockBreach): its batch would differ from the one
// already reported. A closed month is written fixed only while the ledger's whole chain verifies (verifyLedgerRows);
// otherwise it is refused.
//
// Limits (docs/integrations/datev.md): there is no live connection to DATEV (no DATEVconnect, no upload): the file is
// handed to the adviser. The accounts are Purser's own chart (four digits), not SKR03 or SKR04: mapping them is the
// adviser's (or a later setting's, planned). Only the first 14 of the format's columns are written; the file has not
// been imported into DATEV software here. Test money only.

import type { DB } from "../db/open.js";
import { noFormula } from "../lib/csv.js";
import { fromCents } from "../lib/money.js";
import { isBank, PAYABLES } from "./accounts.js";
import { LedgerRefused, ledgerRows, verifyLedgerRows } from "./core.js";
import { periodState } from "./pack.js";
import { assertPeriodLocks } from "./periodLock.js";

/** The first 14 columns of DATEV's Buchungsstapel, as the format names them. */
export const DATEV_COLUMNS = ["Umsatz (ohne Soll/Haben-Kz)", "Soll/Haben-Kennzeichen", "WKZ Umsatz", "Kurs", "Basis-Umsatz", "WKZ Basis-Umsatz", "Konto", "Gegenkonto (ohne BU-Schlüssel)", "BU-Schlüssel", "Belegdatum", "Belegfeld 1", "Belegfeld 2", "Skonto", "Buchungstext"] as const;
/** The CFO's settings DATEV's header needs (not secrets): the adviser's number and the client's number at DATEV. */
export const DATEV_KEYS = { consultant: "datev.consultant_number", client: "datev.client_number" } as const;

export interface DatevPosting { amount_cents: number; side: "S" | "H"; account: string; contra: string; day: string; doc_ref: string; text: string; entry_id: number }
export interface DatevExport {
  month: string;
  from: string;
  to: string;
  csv: string;
  postings: number;
  /** Debits less credits of the exported accounts, in cents: what left the bank accounts net, fees included. */
  total_cents: number;
  skipped: { entry_id: number; doc_ref: string; reason: string }[];
  warnings: string[];
}

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const text = (s: string, max: number) => `"${s.replace(/[\r\n\t]+/g, " ").replace(/"/g, '""').slice(0, max)}"`;
/** Belegfeld 1: DATEV allows letters, digits and $ & % * + - / and at most 36 characters. */
const belegfeld = (s: string) => s.replace(/[^A-Za-z0-9$&%*+\-/]/g, "").slice(0, 36);
const comma = (cents: number) => fromCents(cents).replace(".", ",");
const ymd = (day: string) => day.replace(/-/g, "");
const setting = (db: DB, key: string) => ((db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? "").trim();

/** The month's booked supplier payments as a DATEV Buchungsstapel. `madeAt`: the header's time (the caller's clock). */
export function datevBuchungsstapel(db: DB, month: string, madeAt: Date): DatevExport {
  const m = MONTH.exec(month);
  if (!m) throw new Error(`not a month: ${month} (write 2026-11)`);
  const period = periodState(db, month);
  const all = ledgerRows(db);
  const inMonth = all.filter((e) => e.posting_date >= period.from && e.posting_date <= period.to);
  assertPeriodLocks(db, inMonth);
  // Fixed (Festschreibung 1) is a promise that these postings are final: made only over a chain that verifies.
  if (period.locked) {
    const chain = verifyLedgerRows(all);
    if (!chain.ok) throw new LedgerRefused(`not exported as fixed: the ledger's chain does not verify at entry ${chain.entry_id} (${chain.reason}); restore the ledger before the closed month is handed over`);
  }
  const postings: DatevPosting[] = [];
  const skipped: DatevExport["skipped"] = [];
  for (const e of inMonth) {
    const banks = e.lines.filter((l) => isBank(l.account));
    if (banks.length === 0 || !e.lines.some((l) => l.account === PAYABLES)) continue;
    const docRef = e.lines.find((l) => l.account === PAYABLES)?.doc_ref ?? e.doc_ref ?? "";
    const other = e.lines.find((l) => l.currency !== "EUR");
    if (other) { skipped.push({ entry_id: e.entry_id, doc_ref: docRef, reason: `a payment in ${other.currency}: this export writes EUR postings only` }); continue; }
    if (banks.length !== 1) { skipped.push({ entry_id: e.entry_id, doc_ref: docRef, reason: "more than one bank line in one entry: not one posting per amount against one bank" }); continue; }
    const bank = banks[0]!;
    for (const l of e.lines) {
      if (l === bank) continue;
      const debit = l.debit_cents > 0;
      postings.push({ amount_cents: debit ? l.debit_cents : l.credit_cents, side: debit ? "S" : "H", account: l.account, contra: bank.account, day: e.posting_date,
        doc_ref: belegfeld(l.doc_ref ?? docRef), text: e.description, entry_id: e.entry_id });
    }
  }
  const warnings: string[] = [];
  if (!period.locked) warnings.push(`${month} is not closed: the batch is not fixed (Festschreibung 0) and can still change; export it again after the month is closed`);
  const consultant = setting(db, DATEV_KEYS.consultant);
  const client = setting(db, DATEV_KEYS.client);
  if (!/^\d{4,7}$/.test(consultant)) warnings.push(`${DATEV_KEYS.consultant} is not set (4 to 7 digits): DATEV's import needs the adviser's number in the header`);
  if (!/^\d{1,5}$/.test(client)) warnings.push(`${DATEV_KEYS.client} is not set (1 to 5 digits): DATEV's import needs the client's number in the header`);
  const made = madeAt.toISOString().replace(/[-:TZ.]/g, "").slice(0, 17);
  // The EXTF header: format 700, category 21 (Buchungsstapel), version 13; fiscal year from 1 January, 4-digit accounts,
  // the month, booking type 1 (financial accounting), fixed (Festschreibung 1) only when the month is closed, in EUR.
  const header = ['"EXTF"', "700", "21", '"Buchungsstapel"', "13", made, "", '"RE"', '"Purser"', '""', /^\d{4,7}$/.test(consultant) ? consultant : "", /^\d{1,5}$/.test(client) ? client : "",
    `${m[1]}0101`, "4", ymd(period.from), ymd(period.to), text(`Purser Zahlungen ${month}`, 30), '""', "1", "0", period.locked ? "1" : "0", '"EUR"', "", '""', "", "", '""', "", "", '""', '""'].join(";");
  const columns = DATEV_COLUMNS.map((c) => `"${c}"`).join(";");
  const rows = postings.map((p) => [comma(p.amount_cents), p.side, '"EUR"', "", "", "", p.account, p.contra, "", `${p.day.slice(8, 10)}${p.day.slice(5, 7)}`, text(p.doc_ref, 36), '""', "", text(noFormula(p.text), 60)].join(";"));
  const csv = [header, columns, ...rows].join("\r\n") + "\r\n";
  const total = postings.reduce((s, p) => s + (p.side === "S" ? p.amount_cents : -p.amount_cents), 0);
  return { month, from: period.from, to: period.to, csv, postings: postings.length, total_cents: total, skipped, warnings };
}

/** The file's bytes in Windows-1252 as DATEV reads it: Latin-1 text (umlauts kept), anything outside it a "?". */
export function datevBytes(csv: string): Buffer {
  // eslint-disable-next-line no-control-regex
  return Buffer.from(csv.replace(/[^\u0000-ÿ]/g, "?"), "latin1");
}
