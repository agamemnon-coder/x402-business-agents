// The pilot walk, 22 Dec 2026: a credit note took the number of the invoice it credits, so it was called that invoice's
// copy and nobody could tell the two apart. What its own lines say, read by code: its own number, and the invoice it
// credits. Only for a document whose own heading (or its own number's label) calls it a credit note before anything calls
// it an invoice; every other document is not read here. A number that is only the credited invoice's is never given as
// its own: then it has none, and a person looks. Pure text, no model.

const NO = "([A-Z0-9\\u00C0-\\u024F][A-Z0-9\\u00C0-\\u024F\\-/.]*\\d[A-Z0-9\\u00C0-\\u024F\\-/.]*)(?=[\\s,;)]|$)";
const NEXT_LABEL = "(?:\\p{L}*(?:datum|nummer|nr)|(?:\\p{L}+ )?(?:date|number|no))(?![\\p{L}\\p{N}])";
/**
 * 24 Dec 2026: a number printed in groups, "KP 2026/3317" or "2026 0452", read by one rule for a bill (reading.ts) and for
 * the credit note that names it, so the two are the same number: a few capitals before a number, or digits alone, up to
 * the end of the line or its column, a mark, the word before a date, or the next label. That label matters: a PDF's two
 * columns come out as one line with one blank between them ("Factuurnummer: 2026 0452 Factuurdatum: 3 november 2026").
 */
export const GROUPED_NO = "([A-Z]{1,5} \\d[A-Z0-9\\-/.]*|\\d{2,8}(?: \\d{2,8}){1,2})(?=\\.?\\s*$|\\s{2}|\\t|\\s*(?:,(?!\\d)|[;)|])|\\s+(?:van|vom|of|from|dated|d\\.?d\\.?)(?![\\p{L}\\p{N}])|\\s+" + NEXT_LABEL + ")";
const DAY = "(?:0?[1-9]|[12]\\d|3[01])", MONTH = "(?:0?[1-9]|1[0-2])";
const A_DATE = new RegExp(`^[A-Z]+ (?:\\d{4}-${MONTH}-${DAY}|${DAY}[./-]${MONTH}[./-](?:\\d{2}|\\d{4}))$`);
/** Whether what GROUPED_NO found is a number (its pattern takes small letters too): never a label's "NO", or a date after a word. */
export const isGroupedNo = (s: string): boolean => /^(?:\d|(?!(?:NO|NR) )[A-Z]+ )/.test(s) && !A_DATE.test(s);
/** With no "number" before it, "MEI 2026", "EUR 121" and "PAGE 1" stand there as well. */
const NOT_ONE = /^(?:[A-Z]+ (?:(?:19|20)\d\d|\D*\d?\D*\d?\D*)|(?:EUR|USD|GBP|CHF|VAT|BTW|PAGE) .*)$/;
const LABEL = "(?:\\s*-?\\s*(?:no\\.?|number|nr\\.?|nummer|#))?";
const WORD = "(?<![\\p{L}\\p{N}])";
const CREDIT = "(?:credit\\s*-?\\s*(?:note|memo|invoice|nota|factuur)|gutschrift|rechnungskorrektur|stornorechnung)";
const INVOICE = "(?:invoice|factuur|rechnung)";

/** A line's pattern with the number in groups, then with the number in one piece. */
type Line = readonly [grouped: RegExp, plain: RegExp, labelled: boolean];
const line = (make: (no: string) => string, labelled = false): Line => [new RegExp(make(GROUPED_NO), "iu"), new RegExp(make(NO), "iu"), labelled];
/** The number a line gives ("" where it has the words and no number) and where the words start; null: not such a line. */
function read([grouped, plain, labelled]: Line, l: string): { no: string; at: number } | null {
  const g = grouped.exec(l), m = g?.[1] && isGroupedNo(g[1]) && (labelled || !NOT_ONE.test(g[1])) ? g : plain.exec(l);
  return m && { no: m[1] ?? "", at: m.index };
}

/** "CREDIT NOTE", "Creditfactuur CF-12": a line that is nothing but the document's name, with or without its number. */
const HEADING = line((no) => `^\\s*${CREDIT}(?:\\s+(?:no\\.?|nr\\.?|number|nummer|#))?\\s*[:#]?\\s*(?:${no})?\\s*$`);
/** "Credit note number: CN-7", "Creditnotanummer", "Gutschrift-Nr.": its own number, said so. */
const OWN = line((no) => `^\\s*${CREDIT}s?\\s*-?\\s*(?:no\\.?|nr\\.?|number|nummer|#)\\s*[:#]?\\s*${no}`, true);
/** "INVOICE BTX-1", "Factuur": the document calls itself an invoice. "Invoice number: …" is a label, not a heading. */
const INVOICE_HEADING = line((no) => `^\\s*(?:tax\\s+)?${INVOICE}(?:\\s+#?\\s*${no})?\\s*$`);
/** "For invoice BTX-1", "Betreft factuurnummer: …", "Zu Rechnung Nr. …", "Original invoice: …". */
const CREDITED = [
  line((no) => `${WORD}(?:for|re|regarding|against|on|of|to|betreft|inzake|voor|op|bij|zu|zur|zum|auf|für|betrifft)\\s*:?\\s+(?:(?:our|the|your|onze|uw|de|unsere?r?|ihre?r?|der|die)\\s+)?${INVOICE}s?${LABEL}\\s*[:#]?\\s*${no}`),
  // "Original invoice", and (27 Dec 2026, a web shop's advertising bills) "Credits invoice: …", "Crediteert factuur …", "Corrects our invoice …".
  line((no) => `${WORD}(?:(?:original|credited|credits|corrects|oorspronkelijke|gecrediteerde|crediteert|ursprüngliche|storniert)\\s+(?:(?:our|onze|unsere)\\s+)?${INVOICE}|ursprungsrechnung)${LABEL}\\s*[:#]?\\s*${no}`),
];
const INVOICE_LABEL = line((no) => `${WORD}(?:invoice\\s*(?:no\\.?|number|nr\\.?|#)|factuur[\\s-]*(?:nummer|nr\\.?|no\\.?)(?![a-z])|rechnungs?[\\s-]*(?:nummer|nr\\.?)(?![a-z]))\\s*[:#]?\\s*${no}`, true);
const same = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();

/** A credit note's own number and the number of the invoice it credits, each "" when its lines do not say; null: not a credit note by its own lines. */
export function creditNumbers(text: string): { own: string; credits: string } | null {
  const lines = (text ?? "").split("\n");
  const at = lines.findIndex((l) => read(HEADING, l) || read(OWN, l));
  if (at < 0) return null;
  const invoice = lines.findIndex((l) => read(INVOICE_HEADING, l));
  if (invoice >= 0 && invoice < at) return null;
  const first = (p: Line) => { for (const l of lines) { const no = read(p, l)?.no; if (no) return no; } return ""; };
  const labels = lines.flatMap((l) => { const m = read(INVOICE_LABEL, l); return m?.no ? [{ no: m.no, starts: !l.slice(0, m.at).trim() }] : []; });
  const said = CREDITED.map(first).find((x) => x) ?? "";
  // Its own label first, then the number in its heading; a "Factuurnummer" of its own only beside another invoice named as credited.
  const own = first(OWN) || first(HEADING) || (said ? labels.find((x) => x.starts && !same(x.no, said))?.no ?? "" : "");
  const credits = said || labels.find((x) => !same(x.no, own))?.no || "";
  return { own: credits && same(own, credits) ? "" : own, credits };
}

/** The number of the invoice this document credits, as its own lines name it; "" for none, and for every document that is no credit note. */
export const creditedInvoiceNo = (text: string): string => creditNumbers(text)?.credits ?? "";
