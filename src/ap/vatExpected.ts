// VAT that a supplier never charged, or may not charge here (1 January 2027, after the fraud lab's rehearsal: infra/azure/services/fraudLab.md). Pure: no model, no
// database, no network. A finding holds the bill for a person, or keeps it from being paid without one, and decides nothing else.
import { toCents } from "../lib/money.js";
import type { Finding, HistoryInvoice, InvoiceCase } from "./checkerCore.js";
import { counts, settled } from "./patternChecks.js";
import { itemLines } from "./period.js";
import { cleanText } from "./reading.js";
import { COMPANY_COUNTRY, EU_COUNTRIES, vatIdCountry } from "./vatCountry.js";

const MONEY = /^\d+\.\d{2}$/;

/**
 * Words of a thing that is taxed where it happens, so a foreign supplier rightly charges its own country's VAT for it: a hotel or a hall (Directive 2006/112/EC,
 * article 47), passenger transport (48), an entrance to a fair or a course (53), a meal (55), a short hire of a car (56), and fuel or goods bought there (31).
 */
const TAXED_THERE = /(?<!\p{L})(?:hotel\p{L}*|(?:hotel|double|single|meeting)\s+room|(?:hotel)?kamer|(?:einzel|doppel|hotel)?zimmer|chambre|overnachting\p{L}*|[üu]bernachtung\p{L}*|nuit[ée]e?s?|h[ée]bergement|accommodation|lodging|restaurant|diner|dinner|lunch|catering|maaltijd\p{L}*|bewirtung|verpflegung|repas|taxi\p{L}*|treinkaart\p{L}*|treinreis|bahnfahrt|bahnticket\p{L}*|train\s+(?:ticket|journey|fare)s?|tickets?|parking|parkeren|parken|toll|maut|p[ée]age|diesel|benzin\p{L}*|petrol|fuel|tanken|brandstof|carburant|messe(?:stand|beitrag|geb[üu]hr)?|beurs(?:stand|deelname)?|(?:trade\s+)?fair\s+(?:stand|fee|booth|entry)|exhibition|booth|seminar\p{L}*|congres\p{L}*|kongress\p{L}*|conference|workshop|opleiding|cursus|(?:training\s+)?course\s+fee|training\s+course|car\s+rental|autohuur|mietwagen|location\s+de\s+voiture)(?!\p{L})/iu;
/** VAT by a name the reading's own labels do not hold ("Steuer 21% EUR 190.00"), on a line of its own that begins with it: looked for only where this supplier charged none before. */
const OTHER_NAMES = /^(?:(?:umsatz|mehrwert)?steuer(?:betrag|satz)?|belasting|omzetbelasting|impuestos?|imposta|imposto|taxes?|podatek|gst|hst)(?!\p{L})[^\n]*?\d{1,2}(?:[.,]\d{1,2})?\s*%[^\n]*?[1-9][\d.,' ]*[.,]\d{2}(?!\d)/iu;
/** What an invoice said of its VAT: charged, none, or not known. */
export const vatOf = (r: { subtotal: string; tax: string; total: string }): "charged" | "none" | null =>
  MONEY.test(r.tax) ? (toCents(r.tax) > 0 ? "charged" : "none") : MONEY.test(r.subtotal) && r.subtotal === r.total ? "none" : null;

/**
 * VAT that this supplier never charged, or may not charge. Between businesses in two member states the customer accounts for it: goods that go to another
 * member state are exempt (Directive 2006/112/EC, article 138) and a service is taxed where the customer is, with the customer as who owes it (articles 44 and
 * 196). So a supplier with a VAT number of another member state prints none to this company, but for what is taxed where it happens (TAXED_THERE), and but for
 * one that charged it before on a bill that was paid: one that only came in may be the forged one. A supplier that never charged it holds the bill; a first bill is said and not held, since a supplier can have
 * delivered in its own country: it is never paid without a signature then. That note is for a company known to be Dutch (its identity check, cloud/src/pilotKyb.ts):
 * for one elsewhere an ordinary bill at home would get it, so there, and where nobody recorded a country, nothing is said. What was paid in error the tax office does not give back: it is to be had from the supplier.
 */
export function vatNotExpected(c: InvoiceCase, same: readonly HistoryInvoice[]): Finding | null {
  const r = c.invoice.reading;
  const line = vatOf(r) === "charged" ? null : c.invoice.text.split("\n").map((l) => l.trim()).find((l) => l.length <= 200 && OTHER_NAMES.test(l));
  if (vatOf(r) !== "charged" && !line) return null;
  const taken = same.filter(counts), charged = taken.some((x) => x.vat === "charged" && settled(x)), before = taken.filter((x) => x.vat === "none"), who = cleanText(r.vendor, 80) || "this supplier";
  if (charged) return null;
  if (before.length) return { code: "vat_not_expected", level: "review", of: before.at(-1)!.id, detail: `${line ? "This bill charges VAT" : `This bill charges ${r.currency} ${r.tax} VAT`}. ${who} charged none on ${before.length === 1 ? "its earlier bill" : `its ${before.length} earlier bills`}. Ask the supplier why before you pay: VAT that was not due is not paid back by the tax office.` };
  if (line) return null;
  const country = vatIdCountry(r.vat_id), home = c.company.country;
  if (home !== COMPANY_COUNTRY || !country || country === home || !EU_COUNTRIES.includes(country) || itemLines(c.invoice.text).some((l) => TAXED_THERE.test(l))) return null;
  return { code: "vat_not_expected", level: "warn", detail: `This bill charges ${r.currency} ${r.tax} VAT, and ${who} has a VAT number of another EU country (${country}). Between businesses there is mostly no VAT on such a bill: you account for it yourself. Ask the supplier before you pay.` };
}
