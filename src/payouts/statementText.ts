// What the two text formats of a bank statement share (./mt940.ts, ./bankCsv.ts): amounts and days from text
// to integer cents and YYYY-MM-DD, the fields a bank writes inside a description, and the name of a line that
// has no reference of the bank. camt.053 (XML) has its own strict reader (./camt053.ts); the bytes are ./statementBytes.ts.
//
// A statement is untrusted data: every function here gives an exact value or refuses, and a refusal is for the whole
// file. A description is kept as text; the only things lifted out of it are the fields the bank's own layout puts there
// (EndToEndId, counterparty account, return reason, mandate), and a field that is there twice counts as not there.
import { ibanValid } from "../lib/iban.js";
import type { StatementEntry, StatementTx } from "./camt053.js";
import { StatementRefused } from "./statementBytes.js";

// ── Amounts and days ──

const centsOf = (whole: string, frac: string, where: string): number => {
  const c = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(c)) throw new StatementRefused("amount", `${where}: the amount is too large`);
  return c;
};
/** A CSV amount in cents, its sign kept: exactly two decimals, so a thousands separator can never be read as a decimal one. */
export function csvCents(raw: string, decimal: "," | ".", where: string): number {
  const m = (decimal === "," ? /^([+-]?)(\d{1,13}|\d{1,3}(?:\.\d{3}){1,4}),(\d{2})$/ : /^([+-]?)(\d{1,13})\.(\d{2})$/).exec(raw);
  if (!m) throw new StatementRefused("amount", `${where}: ${JSON.stringify(raw.slice(0, 40))} is not an amount as this bank writes it`);
  const c = centsOf(m[2]!.replace(/\./g, ""), m[3]!, where);
  return m[1] === "-" && c !== 0 ? -c : c;
}
/** An MT940 amount in cents: digits, a comma, then none, one or two decimals (a third only when it is a zero). */
export function swiftCents(raw: string, where: string): number {
  const m = /^(\d{1,15}),(\d{0,2})0*$/.exec(raw);
  if (!m) throw new StatementRefused("amount", `${where}: ${JSON.stringify(raw.slice(0, 40))} is not an amount in whole cents`);
  return centsOf(m[1]!, m[2]!, where);
}
/** A real day as YYYY-MM-DD, or a refusal. */
export function dayOf(y: string, m: string, d: string, where: string): string {
  const s = `${y}-${m}-${d}`, t = Date.parse(`${s}T00:00:00Z`);
  if (Number.isNaN(t) || !new Date(t).toISOString().startsWith(s)) throw new StatementRefused("date", `${where}: ${s} is not a day`);
  return s;
}

// ── Accounts, references and descriptions ──

const plain = (s: string) => s.replace(/\s+/g, "").toUpperCase();
/** A counterparty's IBAN, or null for anything else: a line without one is never read as booked. */
export const ibanOrNull = (s: string | null | undefined): string | null => { const v = plain(s ?? ""); return ibanValid(v) ? v : null; };
/** The IBAN of a Dutch account number of ten digits at a bank: the number and its check digits (ISO 13616), nothing guessed. */
export function dutchIban(bank: string, digits: string): string {
  const bban = bank + digits.padStart(10, "0");
  for (let k = 2; k <= 98; k++) { const v = `NL${String(k).padStart(2, "0")}${bban}`; if (ibanValid(v)) return v; }
  throw new StatementRefused("account", "the file's own account number is not one of a Dutch bank account");
}
export const oneLine = (s: string, max: number): string => s.replace(/\s+/g, " ").trim().slice(0, max);
/**
 * A reference as the ledger keeps one: at most 35 characters, no markup. A longer one is marked as cut, so it can never
 * pass for a shorter reference of Purser's. Null for none, or NOTPROVIDED.
 */
export function referenceOf(raw: string | null | undefined): string | null {
  const s = (raw ?? "").replace(/[<>&]/g, "").replace(/\s+/g, " ").trim();
  if (s === "" || s === "NOTPROVIDED") return null;
  return s.length > 35 ? `${s.slice(0, 34).trimEnd()}~` : s;
}

/** What a bank's own layout says inside a description. `collection`: a direct debit, which is never a payment from Purser's file. */
export interface TextFields { endToEndId: string | null; iban: string | null; remittance: string; collection: boolean; returnReason: string | null }

// The code words of the Dutch banks' structured descriptions (ING, Rabobank and ABN AMRO's own; docs/integrations/bank-statements.md).
const CODE = /\/(RTRN|CREF|EREF|PREF|IREF|MARF|CSID|CNTP|REMI|PURP|ULTC|ULTD|ULTB|EXCH|CHGS|TRTP|IBAN|BIC|NAME|ID|ISDT|BENM|ORDP|ADDR|SVCL)\//g;
/** The one value of a list, or null for none or more than one: a field that is there twice names nothing. */
const only = (v: string[]): string | null => (v.length === 1 ? v[0]! : null);

/**
 * /EREF/…/CNTP/…/REMI/… and /TRTP/…/IBAN/…/REMI/…/EREF/…. What follows /REMI/ is the payer's own text, which can hold
 * anything, code words included: nothing after it counts, but the EndToEndId in the layout that puts it there (/TRTP/).
 */
function slashFields(s: string): TextFields {
  const found = [...s.matchAll(CODE)].map((m, i, all) => ({ code: m[1]!, at: m.index, value: s.slice(m.index + m[0].length, all[i + 1]?.index ?? s.length) }));
  const remi = found.find((f) => f.code === "REMI");
  const before = found.filter((f) => !remi || f.at < remi.at);
  const of = (code: string, from = before) => from.filter((f) => f.code === code).map((f) => f.value.replace(/\/+$/, "").trim());
  const erefs = of("EREF", found[0]?.code === "TRTP" ? found : before);
  const accounts = [...of("IBAN"), ...of("CNTP").map((v) => v.split("/")[0]!)];
  return {
    endToEndId: referenceOf(only(erefs)), iban: ibanOrNull(only(accounts)),
    remittance: remi ? s.slice(remi.at + 6).replace(/^USTD\/\//, "") : s,
    collection: found.some((f) => f.code === "MARF" || f.code === "CSID") || /INCASSO|DIRECT DEBIT/i.test(only(of("TRTP")) ?? ""),
    returnReason: only(of("RTRN").map((v) => v.split("/")[0]!)),
  };
}

/** `SEPA … IBAN: … BIC: … Naam: … Omschrijving: … Kenmerk: …`: ABN AMRO's description without code words. */
function labelFields(s: string): TextFields {
  const own = s.split(/\b(?:naam|omschrijving):/i)[0]!;
  const iban = only([...own.matchAll(/\bIBAN:\s*([A-Z0-9 ]+?)(?=\s+BIC:|\s*$)/gi)].map((m) => m[1]!));
  const mark = only([...s.matchAll(/\bkenmerk:\s*(.*)$/gi)].map((m) => m[1]!));
  const twice = (s.match(/\bkenmerk:/gi) ?? []).length > 1;
  // The bank wraps the text, also inside a reference: the spaces are not part of it.
  return { endToEndId: twice || mark === null ? null : referenceOf(mark.replace(/\s+/g, "")), iban: ibanOrNull(iban), remittance: s, collection: /^SEPA\s+INCASSO|\bmachtiging:/i.test(s), returnReason: null };
}

/** The numbered pieces after a three-digit code: ?20…?31 (German banks), or >20…>27 (Triodos). */
function numberedFields(s: string, mark: "?" | ">"): TextFields {
  const parts = s.slice(3).split(mark).slice(1).map((p) => ({ n: p.slice(0, 2), v: p.slice(2) }));
  const at = (n: string) => only(parts.filter((p) => p.n === n).map((p) => p.v));
  if (mark === ">") {
    // Triodos: >20 the BIC and >21 the IBAN of the counterparty, the text after them; without an IBAN the text starts at >20.
    const iban = /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test((at("20") ?? "").trim()) ? ibanOrNull(at("21")) : null;
    return { endToEndId: null, iban, remittance: parts.filter((p) => /^2[0-7]$/.test(p.n) && !(iban && /^2[01]$/.test(p.n))).map((p) => p.v).join(""), collection: false, returnReason: null };
  }
  const text = parts.filter((p) => /^(2\d|6[0-3])$/.test(p.n)).map((p) => p.v).join("");
  const own = text.split("SVWZ+")[0]!;
  const eref = only([...own.matchAll(/EREF\+(.*?)(?=[A-Z]{4}\+|$)/g)].map((m) => m[1]!));
  return { endToEndId: referenceOf(eref), iban: ibanOrNull(at("31")), remittance: text.includes("SVWZ+") ? text.slice(text.indexOf("SVWZ+") + 5) : text, collection: /MREF\+|CRED\+/.test(own), returnReason: null };
}

/** The fields a description holds by its bank's layout; a description of no known layout is text and nothing else. */
export function textFields(raw: string): TextFields {
  const s = raw.trim();
  if (/^\/[A-Z]{2,4}\//.test(s)) return slashFields(s);
  if (/^SEPA\s/i.test(s)) return labelFields(s);
  const n = /^\d{3}([?>])\d{2}/.exec(s);
  if (n) return numberedFields(s, n[1] as "?" | ">");
  return { endToEndId: null, iban: null, remittance: s, collection: false, returnReason: null };
}

/** One movement of a text format as the one shape every statement has (./camt053.ts): the counterparty stands where the money went or came from. */
export function movement(index: number, m: { cents: number; currency: string; credit: boolean; reversal?: boolean; pending?: boolean; day: string | null; ref?: string | null; counterparty: string | null; endToEndId: string | null; text: string; collection?: boolean; returned?: StatementTx["returnInfo"] }): StatementEntry {
  const other = m.collection ? null : m.counterparty;
  return {
    index, ref: m.ref ?? null, amountCents: m.cents, currency: m.currency, creditDebit: m.credit ? "CRDT" : "DBIT", reversal: m.reversal ?? false, status: m.pending ? "PDNG" : "BOOK", bookingDate: m.day,
    transactions: [{ endToEndId: m.endToEndId, amountCents: m.cents, currency: m.currency, creditorIban: m.credit ? null : other, debtorIban: m.credit ? other : null, remittance: oneLine(m.text, 280), returnInfo: m.returned ?? null }],
  };
}
/** A return reason as a code, else no code (the line is still a return). */
export const reasonCode = (s: string): string | null => (/^[A-Za-z0-9]{1,35}$/.test(s) ? s : null);

/**
 * A name for lines that carry no reference of the bank, so that a second export over the same days does not flag every
 * payment as booked twice. Only where it is safe:
 *
 *   - `lines` are in the order the bank booked them, each with the balance after it, and those balances add up (the
 *     caller refused the file otherwise): nothing is missing between two lines;
 *   - the days never go back. Then every day after the file's first one is there from its first booking on, so the nth
 *     line of a day with the same balance and the same content is the same booking in every such file. A second booking
 *     of the same payment is a next one (n + 1), or has another balance: another name, and flagged;
 *     This takes the bank's whole export: one filtered by hand is not one (docs/integrations/bank-statements.md);
 *   - the first day may start halfway, so its lines get no name here and are told apart by their place in the file, as
 *     before: an overlap there is flagged for a person, never missed. Only when the caller knows the file holds that day
 *     from its start (`wholeFirstDay`, ./mt940.ts) are they named as the others are.
 */
export function nameLines(format: string, lines: readonly { entry: StatementEntry; balanceAfter: number; raw: string }[], wholeFirstDay = false): void {
  const days = lines.map((l) => l.entry.bookingDate);
  if (days.some((d, i) => d === null || (i > 0 && d < days[i - 1]!))) return;
  const seen = new Map<string, number>();
  for (const { entry, balanceAfter, raw } of lines) {
    if (entry.ref !== null || (!wholeFirstDay && entry.bookingDate === days[0])) continue;
    const content = JSON.stringify([format, entry.bookingDate, balanceAfter, raw]);
    const n = (seen.get(content) ?? 0) + 1;
    seen.set(content, n);
    entry.lineKey = `${n}:${content}`;
  }
}
