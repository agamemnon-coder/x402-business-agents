// MT940 intake: the SWIFT customer statement as Dutch and other European banks export it, read strictly into the same
// shape as camt.053 (./camt053.ts), so there is one place that matches (./statementRecon.ts) and no second rule.
//
// What is read, per statement (a message): the account (:25:, an IBAN, or the Dutch account number of a bank the file
// names), the balances (:60F:, :62F:), and per movement (:61:) its value and booking day, the mark (C, D, and RC, RD for
// a reversal), the amount in cents, and from :86: what the bank's own layout puts there (./statementText.ts textFields).
//
// Refused whole, never cut or guessed: a file without a closing balance (half a file), a statement whose opening balance
// and movements do not add up to its closing balance, a statement of which the next page is missing (:62M:), the same
// statement twice, a field Purser does not know or in the wrong place, an account that is no IBAN, two currencies in one
// statement, fractions of a cent, and MT942 (movements during the day, with no booked balance).
//
// Layouts read (24 Dec 2026): ING InsideBusiness, "MT940 & MT942 format description" (Feb 2025) and "Structured MT940 &
// MT942" (Aug 2023); Rabobank, "Format description MT940 Structured" (Aug 2019; the bank stopped offering MT940 on 15
// Nov 2026); Triodos, "MT940 formaatbeschrijving". ABN AMRO's could not be opened: its layout is from open source, not
// confirmed by the bank. Built, not tested with a real bank's file. Links: docs/integrations/bank-statements.md.
import type { Camt053, StatementEntry, StatementPart } from "./camt053.js";
import { STATEMENT_MAX_LINES, StatementRefused } from "./statementBytes.js";
import { dayOf, dutchIban, ibanOrNull, movement, nameLines, oneLine, reasonCode, swiftCents, textFields } from "./statementText.js";

const TAG = /^:(\d{2}[A-Z]?):(.*)$/;
const BALANCE = /^([CD])(\d{2})(\d{2})(\d{2})([A-Z]{3})(\d{1,15},\d{0,3})$/;
// Value day, booking day (month and day), mark, the currency's third letter, amount, type, the owner's and the bank's reference.
const LINE = /^(\d{2})(\d{2})(\d{2})(?:(\d{2})(\d{2}))?(RC|RD|C|D)([A-Z])?(\d{1,15},\d{0,3})([A-Z][A-Z0-9]{3})(.*)$/;
/** The Dutch banks that give their own account as ten digits, by how the file names the bank. */
const BARE: Readonly<Record<string, string>> = { TRIODOSBANK: "TRIO", ABNANL2A: "ABNA" };

interface Tag { tag: string; lines: string[]; line: number }
interface Message { bank: string | null; tags: Tag[]; line: number }

/** Whether a text is an MT940 or MT942 file: its own fields stand at the start of a line. */
export const looksLikeMt940 = (text: string): boolean => /^:20:/m.test(text) && /^:25:/m.test(text) && /^:(60[FM]|34F|61):/m.test(text);

/** The messages of a file, cut at each :20:, with the envelope around them (SWIFT blocks, a bank's own header) taken off. */
function messages(text: string): Message[] {
  const out: Message[] = [];
  let cur: Message | null = null, bank: string | null = null, outside = 0;
  text.split("\n").forEach((raw, i) => {
    const line = raw.trimEnd(), no = i + 1;
    if (/\{2:[IO]942/.test(line)) throw new StatementRefused("mt942", "this is an MT942: movements during the day, not yet booked for good. Download the MT940 or CAMT.053 of the day");
    if (line.length > 400) throw new StatementRefused("invalid", `line ${no} is longer than an MT940 line can be`);
    const t = TAG.exec(raw);
    if (t?.[1] === "20") { cur = { bank, tags: [{ tag: "20", lines: [t[2]!], line: no }], line: no }; out.push(cur); outside = 0; return; }
    if (cur) {
      // The end of a message: "-", "-}" or "-XXX" on a line of its own.
      if (/^-(\}.*|X{3})?$/.test(line)) { cur = null; bank = null; return; }
      if (t) cur.tags.push({ tag: t[1]!, lines: [t[2]!], line: no });
      else if (line !== "") cur.tags.at(-1)!.lines.push(raw);
      return;
    }
    // Outside a message there is only the envelope: a few short lines, and never a field.
    if (line === "" || line === "$") return;
    if ((t && line !== ":940:") || (line.startsWith(":") && line !== ":940:") || line.length > 120 || ++outside > 6) throw new StatementRefused("invalid", `line ${no} stands outside a statement`);
    bank ??= /\b(ABNANL2A)/.exec(line)?.[1] ?? null;
  });
  return out;
}

const balance = (t: Tag, where: string): { cents: number; day: string; currency: string } => {
  const m = BALANCE.exec(t.lines.join("").trim());
  if (!m) throw new StatementRefused("invalid", `${where}: the balance in :${t.tag}: cannot be read`);
  const cents = swiftCents(m[6]!, where);
  return { cents: m[1] === "D" && cents !== 0 ? -cents : cents, day: dayOf(`20${m[2]}`, m[3]!, m[4]!, where), currency: m[5]! };
};

/** The account in :25: as an IBAN, and the currency when it is written behind it. */
function account(raw: string, bank: string | null, where: string): { iban: string; currency: string | null } {
  const s = raw.replace(/\s+/g, "").toUpperCase();
  const ccy = /^(.+?)\/?([A-Z]{3})$/.exec(s);
  for (const [v, c] of [[s, null], ...(ccy ? [[ccy[1]!, ccy[2]!] as const] : [])] as [string, string | null][]) {
    const iban = ibanOrNull(v);
    if (iban) return { iban, currency: c };
    const bare = /^(?:([A-Z0-9]{8,11})\/)?(\d{9,10})$/.exec(v);
    const code = bare && BARE[bare[1] ?? bank ?? ""];
    if (code) return { iban: dutchIban(code, bare[2]!), currency: c };
  }
  throw new StatementRefused("account", `${where}: the account in :25: is not an IBAN, so Purser cannot tell whose statement this is`);
}

/** The booking day of a :61:, its year taken from the value day: the nearest one (31 December valued 2 January). */
function bookingDay(value: string, mm: string | undefined, dd: string | undefined, where: string): string {
  // Without a booking day the value day stands in: when it is before the payment's file, the line is flagged, not booked.
  if (mm === undefined || dd === undefined) return value;
  const y = Number(value.slice(0, 4)), at = Date.parse(value);
  const near = [y - 1, y, y + 1].map((year) => ({ s: `${year}-${mm}-${dd}`, off: Math.abs(Date.parse(`${year}-${mm}-${dd}T00:00:00Z`) - at) })).filter((x) => !Number.isNaN(x.off)).sort((a, b) => a.off - b.off)[0];
  if (!near) throw new StatementRefused("date", `${where}: ${mm}-${dd} is not a day`);
  return dayOf(near.s.slice(0, 4), mm, dd, where);
}

/** Parses an MT940 file (its text, ./statementText.ts decodeStatement); throws StatementRefused when any part cannot be read. */
export function parseMt940(text: string): Camt053 {
  const msgs = messages(text);
  if (msgs.length === 0) throw new StatementRefused("not_mt940", "not an MT940 statement: no :20: field");
  if (msgs.length > 400) throw new StatementRefused("too_many", "more than 400 statements in one file; nothing is read");
  let total = 0, lastDay = "";
  const seen = new Set<string>();
  let open: { iban: string; cents: number; currency: string } | null = null;
  const statements = msgs.map((m, mi): StatementPart => {
    const where = `statement ${mi + 1}`;
    const same = JSON.stringify(m.tags.map((t) => [t.tag, t.lines]));
    if (seen.has(same)) throw new StatementRefused("invalid", `${where} is in the file twice`);
    seen.add(same);
    if (m.tags.some((t) => /^(13D|34F|90[CD])$/.test(t.tag))) throw new StatementRefused("mt942", "this is an MT942: movements during the day, not yet booked for good. Download the MT940 or CAMT.053 of the day");
    // The fields and their order: 20 (21) 25 28 60 (61 (86))* 62 (64) (65)* (86).
    const order = m.tags.map((t) => t.tag).join(" ");
    if (!/ 62[FM]( |$)/.test(order)) throw new StatementRefused("incomplete", `${where} has no closing balance: the file is not whole. Download it again`);
    if (!/^20( 21)? 25 28C? 60[FM]( 61( 86)?)* 62[FM]( 64)?( 65)*( 86)?$/.test(order)) throw new StatementRefused("invalid", `${where}: its fields are not those of an MT940, or not in their order`);
    const get = (tag: RegExp) => m.tags.find((t) => tag.test(t.tag))!;
    const own = account(get(/^25$/).lines.join(""), m.bank, where);
    const first = get(/^60/), last = get(/^62/), from = balance(first, where), to = balance(last, where);
    if (from.currency !== to.currency || (own.currency !== null && own.currency !== from.currency)) throw new StatementRefused("currency", `${where} names two currencies`);
    if (open && (first.tag !== "60M" || own.iban !== open.iban || from.currency !== open.currency || from.cents !== open.cents)) throw new StatementRefused("incomplete", `${where} is not the next page of the one before it: the file is not whole`);
    if (!open && first.tag === "60M") throw new StatementRefused("incomplete", `${where} is a later page and its first page is not in the file`);
    open = last.tag === "62M" ? { iban: own.iban, cents: to.cents, currency: to.currency } : null;

    let running = from.cents, daysGiven = true;
    const read: { entry: StatementEntry; balanceAfter: number; raw: string }[] = [];
    m.tags.forEach((t, ti) => {
      if (t.tag !== "61") return;
      if (++total > STATEMENT_MAX_LINES) throw new StatementRefused("too_many", `more than ${STATEMENT_MAX_LINES} lines; nothing is read`);
      const at = `${where}, line ${t.line}`;
      const l = LINE.exec(t.lines[0]!);
      if (!l || t.lines.length > 2) throw new StatementRefused("invalid", `${at}: the movement in :61: cannot be read`);
      const mark = l[6]!, cents = swiftCents(l[8]!, at);
      if (l[7] !== undefined && l[7] !== from.currency[2]) throw new StatementRefused("currency", `${at}: the movement is in another currency than the account`);
      // C and RD put money in, D and RC take money out; RC and RD take back an earlier one.
      const credit = mark === "C" || mark === "RD";
      running += credit ? cents : -cents;
      const value = dayOf(`20${l[1]}`, l[2]!, l[3]!, at);
      const next = m.tags[ti + 1], info = next?.tag === "86" ? next.lines.join("") : "";
      const f = textFields(info);
      // Rabobank gives the counterparty's account on the movement's second line; two different ones name nobody.
      const second = ibanOrNull(t.lines[1]);
      if (l[4] === undefined) daysGiven = false;
      const day = bookingDay(value, l[4], l[5], at);
      const entry = movement(read.length, {
        cents, currency: from.currency, credit, reversal: mark.length === 2, day, counterparty: second && f.iban && second !== f.iban ? null : second ?? f.iban, endToEndId: f.endToEndId,
        text: f.remittance, collection: f.collection, returned: f.returnReason === null ? null : { reason: reasonCode(f.returnReason), additional: "" },
      });
      read.push({ entry, balanceAfter: running, raw: JSON.stringify([t.lines, info]) });
    });
    if (running !== to.cents) throw new StatementRefused("balance", `${where}: the opening balance and the movements add up to ${running} cents, the closing balance is ${to.cents}: the file is not whole or was changed`);
    // The statement before this one closed on an earlier day than the first movement: that day is here from its start, so
    // a daily file and a weekly one that share it name its lines alike. Not on a later page (:60M:), not when the balance is
    // of the day itself (a statement during the day), and not when a value day stands in for the booking day.
    nameLines("MT940", read, first.tag === "60F" && daysGiven && read.length > 0 && from.day < read[0]!.entry.bookingDate!);
    if (to.day > lastDay) lastDay = to.day;
    const id = oneLine(`${m.tags[0]!.lines[0]!} ${get(/^28/).lines[0]!}`.replace(/[<>&]/g, ""), 35);
    return { id: id || `${mi + 1}`, accountIban: own.iban, accountCurrency: from.currency, entries: read.map((r) => r.entry) };
  });
  if (open) throw new StatementRefused("incomplete", "the last statement says another page follows, and it is not in the file");
  return { version: "MT940", msgId: statements[0]!.id, createdAt: `${lastDay}T00:00:00Z`, statements };
}
