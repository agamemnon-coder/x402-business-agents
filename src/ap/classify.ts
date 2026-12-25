// Payables: what a document is, before it is read. Claude Haiku (role "classify") labels it; code accepts only one of
// five labels, else the keyword rules decide (also without a key). Only an invoice, a credit note or a reminder is read
// in full; a receipt or anything else is kept and handed to a person.

import { z } from "zod";
import type { DB } from "../db/open.js";
import { creditNumbers } from "./creditNo.js";
import { MODEL_TEXT_LIMIT, type Asker } from "./read.js";
import { amountsOn } from "./reading.js";

export const DOC_KINDS = ["invoice", "credit_note", "receipt", "reminder", "other"] as const;
export type DocKind = (typeof DOC_KINDS)[number];

export const ClassifySchema = z.object({ kind: z.string() });

const INSTRUCTION = [
  "Say what this business document is, as one label:",
  "invoice (a supplier asks to be paid), credit_note (a supplier credits us), receipt (a payment already made),",
  "reminder (a supplier reminds us of an unpaid invoice), or other (anything else).",
].join("\n");

const CREDIT = /\b(credit\s*note|creditnota|credit\s*memo|credit\s*invoice|creditfactuur|gutschrift|rechnungskorrektur|korrektur|stornorechnung|storno|avoir|facture\s+d.avoir|nota\s+di\s+credito|nota\s+de\s+cr[ée]dito|abono|refund|rimborso)\b/i;
const REMINDER = /\b(payment\s+reminder|reminder|betalingsherinnering|herinnering|aanmaning|zahlungserinnerung|mahnung)\b/i;
const RECEIPT = /\b(receipt|kwitantie|quittung|kassenbon|payment\s+received|betaling\s+ontvangen)\b/i;
const INVOICE = /\b(invoice|factuur|rechnung|bill)\b/i;
/** A line that starts with the document's own name or its number's label: "INVOICE BTX-1", "Factuurnummer: …". */
const INVOICE_NAME = /^[ \t]*(?:(?:tax|vat|btw|proforma|pro-forma)[ \t-]*)?(?:invoice|factuur|rechnung)(?:s?nummer|nr\.?|datum)?(?![\p{L}])/imu;

/** How a word stands in a document: as its name ("PAYMENT REMINDER"), only somewhere in its text, or not at all. */
export type Said = "title" | "mention" | null;
export interface RuleSignals { credit_note: Said; reminder: Said; receipt: Said }

/** What may stand before the word in a line that names the document: "Betreft: tweede …", "2e …", "Final …". */
const BEFORE = /^(?:(?:subject|betreft|betreff|onderwerp|re|eerste|tweede|derde|laatste|vriendelijke|first|second|third|final|last|friendly|payment|erste|zweite|dritte|letzte|\d{1,2}(?:e|de|ste|st|nd|rd|th|te)?)(?=$|[\s.:-])[\s.:-]*)*$/i;
/** And after it: a number, a date, or one of these; any other word makes it a sentence about one. */
const AFTER = new Set(["nr", "no", "nummer", "number", "for", "voor", "bij", "op", "zu", "zur", "f\u00fcr", "van", "vom", "of", "to", "on", "date", "datum", "invoice", "factuur", "rechnung", "factuurnummer", "copy", "kopie", "original"]);
/** "This is a …", "Hierbij ontvangt u de …": the letter names itself, in a sentence. "This is not a reminder" does not. */
const NAMES_ITSELF = /(?:\b(?:this\s+is|dit\s+is|dies\s+ist|hierbij\s+(?:ontvangt|vindt)\s+u|please\s+find\s+(?:attached|enclosed))\s+(?:an?|our|the|your|een|onze|de|uw|eine?|unsere)\s+(?:(?:first|second|final|friendly|payment|eerste|tweede|laatste|vriendelijke|erste|zweite|letzte)\s+)*)$/i;
/** The first lines of a document, before its first amount: where its name is, however it is written. */
const TOP_LINES = 6;

/** A price beside the word ("Aanmaning \u20ac 40,00") is a tariff or an item, never the document's name. */
const PRICED = /\p{Sc}|\d,\d{2}(?!\d)|\b(?:EUR|USD|GBP|CHF|SEK|NOK|DKK|PLN)\b/u;

/** Whether this line gives the document that name. */
function namesIt(line: string, word: RegExp, top: boolean): boolean {
  return [...line.matchAll(new RegExp(word.source, "gi"))].some((m) => {
    const before = line.slice(0, m.index), after = line.slice(m.index + m[0].length);
    if (NAMES_ITSELF.test(before)) return true;
    if (PRICED.test(after)) return false;
    return (BEFORE.test(before.replace(/^[^\p{L}\p{N}]+/u, "")) && after.split(/[\s:#,;()]+/).every((w) => !/[\p{L}\p{N}]/u.test(w) || /\d/.test(w) || AFTER.has(w.toLowerCase().replace(/\.$/, ""))))
      || (top && !/[.!?]\s*$/.test(line) && line.split(/\s+/).length <= 6);
  });
}

function said(ls: readonly string[], word: RegExp, topLines: number): Said {
  // A name set over two short lines ("CREDIT" / "NOTE") is one.
  const pair = (i: number) => (i + 1 < ls.length && ls[i]!.length <= 20 && ls[i + 1]!.length <= 20 ? [`${ls[i]} ${ls[i + 1]}`] : []);
  if (ls.some((l, i) => [l, ...pair(i)].some((x) => namesIt(x, word, i < topLines)))) return "title";
  return word.test(ls.join("\n")) ? "mention" : null;
}

/**
 * What the keyword rules see in a document, whatever the model's label: that it is a credit note, a reminder or a receipt
 * by its own name, or only mentions one. The inbox holds both (red team round 2: a model that labels a "Gutschrift" or a
 * payment reminder as an invoice cannot make it payable). 24 Dec 2026: only its own name, or the model, makes it one: a
 * footer such as "Bij te late betaling sturen wij een herinnering" held an ordinary invoice for good. That one waits for
 * a person, who can end it (src/lib/holdClear.ts).
 */
export function ruleSignals(text: string): RuleSignals {
  const ls = (text ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const amount = ls.findIndex((l) => amountsOn(l).length > 0);
  const top = Math.min(TOP_LINES, amount < 0 ? TOP_LINES : amount);
  return {
    credit_note: creditNumbers(text ?? "") ? "title" : said(ls, CREDIT, top),
    reminder: said(ls, REMINDER, top),
    // "Payable on receipt" stands in many first lines: only a line that is the name counts.
    receipt: said(ls, RECEIPT, 0),
  };
}

/** The keyword rules, in order: a credit note or a reminder mentions an invoice too. */
export function classifyFallback(text: string): DocKind {
  const s = ruleSignals(text), kinds = ["credit_note", "reminder", "receipt"] as const;
  const named = kinds.find((k) => s[k] === "title");
  if (named) return named;
  // It calls itself an invoice, and only mentions the other: an invoice, which the inbox then holds for a person.
  // A number's label alone ("Factuurnr 26-0214") says no more than that it may be a bill: src/ap/billWords.ts, held for a person.
  if (INVOICE_NAME.test(text) && (INVOICE.test(text) || kinds.some((k) => s[k]))) return "invoice";
  return kinds.find((k) => s[k]) ?? (INVOICE.test(text) ? "invoice" : "other");
}

export async function classifyDocument(_db: DB, reader: Asker, text: string, docSha: string): Promise<{ kind: DocKind; by: string }> {
  const rules = classifyFallback(text);
  const read = await reader.ask(
    { task: `ap.classify:${docSha.slice(0, 16)}`, role: "classify", actor: "treasury", schema: ClassifySchema, instruction: INSTRUCTION, document: text.slice(0, MODEL_TEXT_LIMIT) },
    () => ({ kind: rules }),
  );
  const label = String((read.value as { kind?: unknown }).kind ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (read.source === "claude" && (DOC_KINDS as readonly string[]).includes(label)) return { kind: label as DocKind, by: `claude:${read.model}` };
  return { kind: rules, by: "rules" };
}
