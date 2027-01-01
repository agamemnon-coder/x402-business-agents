// VAT that a supplier never charged, or may not charge here (1 January 2027, after the fraud lab's rehearsal: infra/azure/services/fraudLab.md). Pure: no model, no
// database, no network. A finding holds the bill for a person, or keeps it from being paid without one, and decides nothing else.
import { toCents } from "../lib/money.js";
import type { Finding, HistoryInvoice, InvoiceCase } from "./checkerCore.js";
import { counts, settled } from "./patternChecks.js";
import { cleanText } from "./reading.js";
import { COMPANY_COUNTRY, EU_COUNTRIES, vatIdCountry } from "./vatCountry.js";

const MONEY = /^\d+\.\d{2}$/;

/**
 * Words of a thing that is taxed where it happens, so a foreign supplier rightly charges its own country's VAT for it: a hotel or a hall (Directive 2006/112/EC,
 * article 47), passenger transport (48), an entrance to a fair or a course (53), a meal (55), a short hire of a car (56), and fuel or goods bought there (31).
 */
const TAXED_THERE = /(?<!\p{L})(?:hotel\p{L}*|room|kamer|zimmer|chambre|overnachting\p{L}*|[üu]bernachtung\p{L}*|nuit[ée]e?s?|h[ée]bergement|accommodation|lodging|restaurant|diner|dinner|lunch|catering|maaltijd\p{L}*|bewirtung|verpflegung|repas|taxi|trein\p{L}*|bahn\p{L}*|train|ticket\p{L}*|fahrt|parking|parkeren|parken|toll|maut|p[ée]age|diesel|benzin\p{L}*|petrol|fuel|tanken|brandstof|carburant|messe\p{L}*|beurs\p{L}*|fair|exhibition|salon|stand|booth|seminar\p{L}*|congres\p{L}*|kongress\p{L}*|conference|workshop|opleiding|cursus|course|car rental|autohuur|mietwagen|location de voiture|repair on site)(?!\p{L})/iu;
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
  if (vatOf(r) !== "charged") return null;
  const taken = same.filter(counts), charged = taken.some((x) => x.vat === "charged" && settled(x)), before = taken.filter((x) => x.vat === "none"), who = cleanText(r.vendor, 80) || "this supplier", asks = `${r.currency} ${r.tax}`.trim();
  if (charged) return null;
  if (before.length) return { code: "vat_not_expected", level: "review", of: before.at(-1)!.id, detail: `This bill charges ${asks} VAT. ${who} charged none on ${before.length === 1 ? "its earlier bill" : `its ${before.length} earlier bills`}. Ask the supplier why before you pay: VAT that was not due is not paid back by the tax office.` };
  const country = vatIdCountry(r.vat_id), home = c.company.country;
  if (home !== COMPANY_COUNTRY || !country || country === home || !EU_COUNTRIES.includes(country) || TAXED_THERE.test(c.invoice.text)) return null;
  return { code: "vat_not_expected", level: "warn", detail: `This bill charges ${asks} VAT, and ${who} has a VAT number of another EU country (${country}). Between businesses there is mostly no VAT on such a bill: you account for it yourself. Ask the supplier before you pay.` };
}
