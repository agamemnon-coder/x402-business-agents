// Made-up bank statement files for the MT940 and CSV tests: one builder per format, each writing the layout its profile
// reads (src/payouts/mt940.ts, src/payouts/bankCsv.ts) with balances that add up. No line, name or amount is anyone's:
// the accounts are published example IBANs (src/config/testIbans.ts), and for the banks without one the number
// 0123456789, made up for these tests.
import { dutchIban } from "../../src/payouts/statementText.js";
import { COMPANY_IBAN, SUPPLIER_IBAN } from "./bankFileLedger.js";

export const ING_IBAN = "NL20INGB0001234567";
export const RABO_IBAN = "NL39RABO0300065264";
export const KNAB_IBAN = dutchIban("KNAB", "0123456789");
export const ASN_IBAN = dutchIban("ASNB", "0123456789");
export const TRIODOS_IBAN = dutchIban("TRIO", "0123456789");

/** One movement: the amount in cents, negative for money out. */
export interface Move { cents: number; day: string; iban?: string | null; e2e?: string | null; text?: string; rtrn?: string; mandate?: string; serial?: number }
export interface Built { own: string; build: (moves: Move[], opening?: number) => string }

const abs = (c: number, dec = ",") => { const v = Math.abs(c); return `${Math.floor(v / 100)}${dec}${String(v % 100).padStart(2, "0")}`; };
const neg = (c: number, dec = ",") => (c < 0 ? "-" : "") + abs(c, dec);
const plus = (c: number) => (c < 0 ? "-" : "+") + abs(c);
const ymd = (d: string) => d.replace(/-/g, "");
const dmy = (d: string) => d.split("-").reverse().join("-");
const ibanOf = (m: Move) => (m.iban === undefined ? SUPPLIER_IBAN : m.iban ?? "");
const q = (cells: string[], sep: string) => cells.map((c) => `"${c.replace(/"/g, '""')}"`).join(sep);
/** Each movement with the balance before and after it, oldest first. */
const run = (moves: Move[], opening: number) => { let b = opening; return moves.map((m) => { const before = b; b += m.cents; return { m, before, after: b }; }); };
/** The bank's serial number of a movement: the same one in every export that holds it (its day, and its place in the day). */
const serialOf = (moves: Move[], i: number) => moves[i]!.serial ?? Number(ymd(moves[i]!.day)) * 100 + moves.slice(0, i).filter((m) => m.day === moves[i]!.day).length;
const wrap = (s: string) => s.match(/.{1,65}/g)!.join("\n");
const bal = (tag: string, c: number, day: string, ccy = "EUR") => `:${tag}:${c < 0 ? "D" : "C"}${ymd(day).slice(2)}${ccy}${abs(c)}`;
const last = (moves: Move[]) => moves.at(-1)?.day ?? "2026-12-03";
const first = (moves: Move[]) => moves[0]?.day ?? "2026-12-03";

/** ING's structured MT940. `mark` changes a movement's mark (RC, RD); `opened`: the day of its opening balance. */
export const ingMt940 = (moves: Move[], opening = 1_000_000, o: { own?: string; no?: string; mark?: string; opened?: string } = {}): string => [
  "{1:F01INGBNL2ABXXX0000000000}{2:I940INGBNL2AXXXXN}{4:", ":20:P261203007932348", `:25:${o.own ?? ING_IBAN}EUR`, `:28C:${o.no ?? "00100"}`, bal("60F", opening, o.opened ?? first(moves)),
  ...moves.flatMap((m) => [
    `:61:${ymd(m.day).slice(2)}${ymd(m.day).slice(4)}${o.mark ?? (m.cents < 0 ? "D" : "C")}${abs(m.cents)}NTRFEREF//BANKREF000001`, "/TRCD/00100/",
    wrap(`:86:${m.rtrn ? `/RTRN/${m.rtrn}/` : ""}${m.e2e ? `/EREF/${m.e2e}/` : ""}${m.mandate ? `/MARF/${m.mandate}/` : ""}/CNTP/${ibanOf(m)}/COBADEFFXXX/Bergtex Textil GmbH///REMI/USTD//${m.text ?? ""}/`)]),
  bal("62F", opening + moves.reduce((a, m) => a + (o.mark === "RC" ? -Math.abs(m.cents) : o.mark === "RD" ? Math.abs(m.cents) : m.cents), 0), last(moves)), "-}", ""].join("\r\n");

export const FORMATS: Readonly<Record<string, Built>> = {
  "MT940 (ING)": { own: ING_IBAN, build: (moves, opening = 1_000_000) => ingMt940(moves, opening) },
  "MT940 (Rabobank)": {
    own: RABO_IBAN, build: (moves, opening = 1_000_000) => [":940:", ":20:940S261203", `:25:${RABO_IBAN} EUR`, ":28C:26337", bal("60F", opening, first(moves)),
      ...moves.flatMap((m) => [`:61:${ymd(m.day).slice(2)}${m.cents < 0 ? "D" : "C"}${abs(m.cents).padStart(15, "0")}N544EREF//4100000001`, ibanOf(m) || "0000000000",
        wrap(`:86:/EREF/${m.e2e ?? "NOTPROVIDED"}${m.rtrn ? `/RTRN/${m.rtrn}` : ""}/BENM//NAME/Bergtex Textil GmbH/REMI/${m.text ?? ""}`)]),
      bal("62F", opening + moves.reduce((a, m) => a + m.cents, 0), last(moves)), ""].join("\n"),
  },
  "MT940 (ABN AMRO)": {
    own: COMPANY_IBAN, build: (moves, opening = 1_000_000) => ["ABNANL2A", "940", "ABNANL2A", ":20:ABN AMRO BANK NV", ":25:417164300", ":28:33701/1", bal("60F", opening, first(moves)),
      ...moves.flatMap((m) => [`:61:${ymd(m.day).slice(2)}${ymd(m.day).slice(4)}${m.cents < 0 ? "D" : "C"}${abs(m.cents)}N654NONREF`,
        wrap(`:86:/TRTP/SEPA OVERBOEKING/IBAN/${ibanOf(m)}/BIC/COBADEFFXXX/NAME/Bergtex Textil GmbH/REMI/${m.text ?? ""}/EREF/${m.e2e ?? "NOTPROVIDED"}`)]),
      bal("62F", opening + moves.reduce((a, m) => a + m.cents, 0), last(moves)), "-", ""].join("\n"),
  },
  "MT940 (Triodos)": {
    own: TRIODOS_IBAN, build: (moves, opening = 1_000_000) => [":20:1702861000", ":25:TRIODOSBANK/0123456789", ":28:1", bal("60F", opening, first(moves)),
      ...moves.flatMap((m) => {
        const parts = `Bergtex Textil GmbH ${m.text ?? ""}`.match(/.{1,27}/g)!.map((p, i) => `>${22 + i}${p}`);
        return [`:61:${ymd(m.day).slice(2)}${m.cents < 0 ? "D" : "C"}${abs(m.cents)}N000NONREF`, `:86:000>100000000000\n>20COBADEFF\n>21${ibanOf(m)}\n${parts.join("\n")}\n>310000000000`];
      }), bal("62F", opening + moves.reduce((a, m) => a + m.cents, 0), last(moves)), "-", ""].join("\n"),
  },
  "MT940 (German banks, ?20)": {
    own: COMPANY_IBAN, build: (moves, opening = 1_000_000) => [":20:STARTUMSE", `:25:${COMPANY_IBAN}`, ":28C:00001/001", bal("60F", opening, first(moves)),
      ...moves.flatMap((m) => {
        const parts = `${m.e2e ? `EREF+${m.e2e}` : ""}${m.mandate ? `MREF+${m.mandate}` : ""}SVWZ+${m.text ?? ""}`.match(/.{1,27}/g)!.map((p, i) => `?${20 + i}${p}`);
        return [`:61:${ymd(m.day).slice(2)}${ymd(m.day).slice(4)}${m.cents < 0 ? "D" : "C"}${abs(m.cents)}N177NONREF`, wrap(`:86:${m.cents < 0 ? "177" : "166"}?00SEPA${parts.join("")}?30COBADEFFXXX?31${ibanOf(m)}?32Bergtex Textil GmbH`)];
      }), bal("62F", opening + moves.reduce((a, m) => a + m.cents, 0), last(moves)), "-", ""].join("\n"),
  },
  "CSV (ING, semicolons, newest first)": {
    own: ING_IBAN, build: (moves, opening = 1_000_000) => [q(["Datum", "Naam / Omschrijving", "Rekening", "Tegenrekening", "Code", "Af Bij", "Bedrag (EUR)", "Mutatiesoort", "Mededelingen", "Saldo na mutatie", "Tag"], ";"),
      ...run(moves, opening).reverse().map(({ m, after }) => q([ymd(m.day), "Bergtex Textil GmbH", ING_IBAN, ibanOf(m), m.mandate ? "IC" : "GT", m.cents < 0 ? "Af" : "Bij", abs(m.cents), "Online bankieren", `Naam: Bergtex Textil GmbH Omschrijving: ${m.text ?? ""} IBAN: ${ibanOf(m)}`, neg(after), ""], ";")), ""].join("\r\n"),
  },
  "CSV (ING, commas, no balance)": {
    own: ING_IBAN, build: (moves) => [q(["Datum", "Naam / Omschrijving", "Rekening", "Tegenrekening", "Code", "Af Bij", "Bedrag (EUR)", "MutatieSoort", "Mededelingen"], ","),
      ...moves.map((m) => q([ymd(m.day), "Bergtex Textil GmbH", ING_IBAN, ibanOf(m), m.mandate ? "IC" : "GT", m.cents < 0 ? "Af" : "Bij", abs(m.cents), "Online bankieren", m.text ?? ""], ",")), ""].join("\n"),
  },
  "CSV (Rabobank)": {
    own: RABO_IBAN, build: (moves, opening = 1_000_000) => ["\"IBAN/BBAN\",\"Munt\",\"BIC\",\"Volgnr\",\"Datum\",\"Rentedatum\",\"Bedrag\",\"Saldo na trn\",\"Tegenrekening IBAN/BBAN\",\"Naam tegenpartij\",\"Naam uiteindelijke partij\",\"Naam initiërende partij\",\"BIC tegenpartij\",\"Code\",\"Batch ID\",\"Transactiereferentie\",\"Machtigingskenmerk\",\"Incassant ID\",\"Betalingskenmerk\",\"Omschrijving-1\",\"Omschrijving-2\",\"Omschrijving-3\",\"Reden retour\",\"Oorspr bedrag\",\"Oorspr munt\",\"Koers\"",
      ...run(moves, opening).map(({ m, after }, i) => q([RABO_IBAN, "EUR", "RABONL2U", String(serialOf(moves, i)).padStart(18, "0"), m.day, m.day, plus(m.cents), plus(after), ibanOf(m), "Bergtex Textil GmbH", "", "", "COBADEFFXXX", "bg", "", m.e2e ?? "", m.mandate ?? "", "", "", (m.text ?? "").slice(0, 60), (m.text ?? "").slice(60), " ", m.rtrn ?? "", "", "", ""], ",")), ""].join("\r\n"),
  },
  "TXT (ABN AMRO)": {
    own: COMPANY_IBAN, build: (moves, opening = 1_000_000) => run(moves, opening).map(({ m, before, after }) => ["417164300", "EUR", ymd(m.day), neg(before), neg(after), ymd(m.day), neg(m.cents),
      `/TRTP/SEPA OVERBOEKING/IBAN/${ibanOf(m)}/BIC/COBADEFFXXX/NAME/Bergtex Textil GmbH/REMI/${m.text ?? ""}/EREF/${m.e2e ?? "NOTPROVIDED"}`].join("\t") + "\r\n").join(""),
  },
  "CSV (Knab)": {
    own: KNAB_IBAN, build: (moves) => ["KNAB EXPORT;;;;;;;;;;;;;;", "Rekeningnummer;Transactiedatum;Valutacode;CreditDebet;Bedrag;Tegenrekeningnummer;Tegenrekeninghouder;Valutadatum;Betaalwijze;Omschrijving;Type betaling;Machtigingsnummer;Incassant ID;Referentie;Boekdatum;",
      ...moves.map((m) => `${q([KNAB_IBAN, dmy(m.day), "EUR", m.cents < 0 ? "Afschrijvingen" : "Bijschrijvingen", abs(m.cents), ibanOf(m), "Bergtex Textil GmbH", dmy(m.day), "Overboeking", m.text ?? "", "", m.mandate ?? "", "", "C6I24PGMZ07QC9BZ", dmy(m.day)], ";")};`), ""].join("\r\n"),
  },
  "CSV (ASN, older layout)": {
    own: ASN_IBAN, build: (moves, opening = 1_000_000) => run(moves, opening).map(({ m, before }, i) => [dmy(m.day), ASN_IBAN, ibanOf(m), "Bergtex Textil GmbH", "", "", "", "EUR", neg(before, "."), "EUR", neg(m.cents, "."), dmy(m.day), dmy(m.day), "1234", m.rtrn ? "RTI" : "OVB", String(serialOf(moves, i)), "", `'${m.text ?? ""}'`, "3"].join(",") + "\n").join(""),
  },
  "CSV (ASN)": {
    own: ASN_IBAN, build: (moves, opening = 1_000_000) => run(moves, opening).map(({ m, before }, i) => [dmy(m.day), ASN_IBAN, ibanOf(m), "Bergtex Textil GmbH", "EUR", neg(before, "."), "EUR", neg(m.cents, "."), dmy(m.day), dmy(m.day), "1234", m.rtrn ? "RTI" : "OVB", String(serialOf(moves, i)), "", `'${m.text ?? ""}'`, "3", "Overig"].join(",") + "\n").join(""),
  },
};
