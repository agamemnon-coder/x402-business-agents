// The free invoice check: a subtotal and a total that no label names, found because the amounts add up. What is found is
// only proposed to the visitor ("Did we read this right?"); it is never a verdict. Pure.
import { amountsOn, labelled, type Found } from "../ap/reading.js";
import { toCents } from "../lib/money.js";
import { amountRows, plainLabel } from "./labels.js";

const OFF = /\b(paid before|consigne[s]? rendue|korting|discount|rebate|rabatt?|skonto|nachlass|remise|escompte|descuento|sconto|desconto|zni[żz]ka|aanbetaling|aanbetaald|vooruitbetaald|voorschot|reeds (?:betaald|voldaan)|al betaald|betaald|voldaan|deposit|down payment|prepaid|(?:already |amount )?paid|payment received|anzahlung|abschlag\w*|bereits (?:bezahlt|gezahlt)|geleistete|acompte|d[ée]j[àa] pay[ée]|anticipo|acconto|adiantamento|zaliczka|a conto|credit|tegoed)\b/i;
const cents = (a: string): number | null => { try { return a ? toCents(a) : null; } catch { return null; } };
const near = (a: number, b: number, by = 1) => Math.abs(a - b) <= by;
function minus(l: string, a: Found): boolean {
  const before = l.slice(0, a.start), after = l.slice(a.end);
  return /[-\u2212\u2013]\s*(?:[€$£]|[A-Z]{3}|kr\.?)?\s*$/u.test(before) || /^\s*-(?!\s*\d)/.test(after) || (/\(\s*(?:[€$£]|[A-Z]{3})?\s*$/u.test(before) && /^\s*\)/.test(after));
}

/** "PVM 21 %  259,64": a rate, and that rate of what stands before it. */
const isRateOf = (l: string, tax: number, base: number): boolean => { const r = /(\d{1,2}(?:[.,]\d{1,2})?)\s?%/.exec(l); return !!r && tax > 0 && near(Math.round((base * Number(r[1]!.replace(",", "."))) / 100), tax, 2); };
/** The running sum at the foot of a page and at the head of the next: no line of its own. */
const CARRIED = /(?<!\p{L})(?:transporteren|over te brengen|overbrengen|carried (?:forward|over)|brought forward|c\/f|b\/f|[üu]bertrag|[àa] reporter|suma y sigue|suma anterior|a riportare|riporto|a transportar|do przeniesienia|z przeniesienia|(?:at )?overf[øo]r\p{L}*)(?!\p{L})/iu;
/** A subtotal and a total no label names, found because the amounts themselves add up: the lines make the first, with the tax they make the second. */
export function byArithmetic(written: readonly string[]): { subtotal: string; total: string } {
  const rows = amountRows(written).filter((r) => !CARRIED.test(r.text)).map(({ text }) => { const l = plainLabel(text.replace(/[\u2010-\u2015\u2212]/g, "-")), amounts = amountsOn(l), k = labelled(l.trim()); return { w: text, l, amounts, kind: k?.kind ?? null, amount: k?.amount ?? amounts.at(-1)?.amount ?? "" }; }).filter((r) => r.amounts.length);
  const v = rows.map((r) => (cents(r.amount) ?? 0) * (OFF.test(r.w) || minus(r.l, r.amounts.at(-1)!) ? -1 : 1));
  for (let from = 0; from < Math.min(rows.length, 6); from++) {
    let sum = 0;
    for (let i = from; i < rows.length - 1; i++) {
      if (i > from && sum > 0 && near(v[i]!, sum) && rows[i]!.kind !== "tax") {
        let run = v[i]!, taxed = false;
        for (let j = i + 1; j < Math.min(rows.length, i + 9); j++) { if (taxed && near(v[j]!, run, 2)) return { subtotal: rows[i]!.amount, total: rows[j]!.amount }; if (rows[j]!.kind === "tax" || isRateOf(rows[j]!.l, v[j]!, run)) taxed = true; run += v[j]!; }
      }
      if (rows[i]!.kind !== null) break;
      sum += v[i]!;
    }
  }
  return { subtotal: "", total: "" };
}
