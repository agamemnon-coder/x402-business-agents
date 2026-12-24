// The pilot walk, 22 Dec 2026: a credit note took the number of the invoice it credits, so it was called that invoice's
// copy and nobody could tell the two apart. What its own lines say, read by code: its own number, and the invoice it
// credits. Only for a document whose own heading (or its own number's label) calls it a credit note before anything calls
// it an invoice; every other document is not read here. A number that is only the credited invoice's is never given as
// its own: then it has none, and a person looks. Pure text, no model.

const NO = "([A-Z0-9\\u00C0-\\u024F][A-Z0-9\\u00C0-\\u024F\\-/.]*\\d[A-Z0-9\\u00C0-\\u024F\\-/.]*)(?=[\\s,;)]|$)";
const LABEL = "(?:\\s*-?\\s*(?:no\\.?|number|nr\\.?|nummer|n[°º]|num[ée]ro|#))?";
const WORD = "(?<![\\p{L}\\p{N}])";
const CREDIT = "(?:credit\\s*-?\\s*(?:note|memo|invoice|nota|factuur)|gutschrift|rechnungskorrektur|stornorechnung|(?:facture\\s+d['\\u2019])?avoir|note\\s+de\\s+crédit)";
const INVOICE = "(?:invoice|factuur|rechnung|facture)";

/** "CREDIT NOTE", "Creditfactuur CF-12": a line that is nothing but the document's name, with or without its number. */
const HEADING = new RegExp(`^\\s*${CREDIT}(?:\\s+(?:no\\.?|nr\\.?|number|nummer|n[°º]|num[ée]ro|#))?\\s*[:#]?\\s*(?:${NO})?\\s*$`, "iu");
/** "Credit note number: CN-7", "Creditnotanummer", "Gutschrift-Nr.": its own number, said so. */
const OWN = new RegExp(`^\\s*(?:num[ée]ro|n[°ºo]\\.?)\\s+(?:de\\s+(?:l['\u2019])?|d['\u2019])?${CREDIT}\\s*[:#]?\\s*${NO}`, "iu");
const OWN_AFTER = new RegExp(`^\\s*${CREDIT}s?\\s*-?\\s*(?:no\\.?|nr\\.?|number|nummer|n[°º]|num[ée]ro|#)\\s*[:#]?\\s*${NO}`, "iu");
/** "INVOICE BTX-1", "Factuur": the document calls itself an invoice. "Invoice number: …" is a label, not a heading. */
const INVOICE_HEADING = new RegExp(`^\\s*(?:tax\\s+)?${INVOICE}(?:\\s+#?\\s*${NO})?\\s*$`, "iu");
/** "For invoice BTX-1", "Betreft factuurnummer: …", "Zu Rechnung Nr. …", "Original invoice: …". */
const CREDITED = [
  new RegExp(`${WORD}(?:for|re|regarding|credits|crediteert|concerne|annule|sur|against|on|of|to|betreft|inzake|voor|op|bij|zu|zur|zum|auf|für|betrifft)\\s*:?\\s+(?:(?:our|the|your|onze|uw|de|unsere?r?|ihre?r?|der|die|la|notre|votre)\\s+)?${INVOICE}s?${LABEL}\\s*[:#]?\\s*${NO}`, "iu"),
  new RegExp(`${WORD}(?:original\\s+invoice|credited\\s+invoice|oorspronkelijke\\s+factuur|gecrediteerde\\s+factuur|ursprungsrechnung|ursprüngliche\\s+rechnung|facture\\s+(?:d['\u2019]origine|initiale|crédit[ée]e))${LABEL}\\s*[:#]?\\s*${NO}`, "iu"),
];
const INVOICE_LABEL = new RegExp(`${WORD}(?:invoice\\s*(?:no\\.?|number|nr\\.?|#)|factuurnummer|factuurnr\\.?|rechnungsnummer|rechnungs-?\\s?nr\\.?|(?:num[ée]ro|n[°ºo]\\.?)\\s*(?:de\\s+(?:la\\s+)?)?facture|facture\\s*(?:num[ée]ro|n[°º]))\\s*[:#]?\\s*${NO}`, "iu");
const same = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();

/** A credit note's own number and the number of the invoice it credits, each "" when its lines do not say; null: not a credit note by its own lines. */
export function creditNumbers(text: string): { own: string; credits: string } | null {
  const lines = (text ?? "").split("\n");
  const at = lines.findIndex((l) => HEADING.test(l) || OWN.test(l) || OWN_AFTER.test(l));
  if (at < 0) return null;
  const invoice = lines.findIndex((l) => INVOICE_HEADING.test(l));
  if (invoice >= 0 && invoice < at) return null;
  const first = (re: RegExp) => { for (const l of lines) { const m = re.exec(l); if (m?.[1]) return m[1]; } return ""; };
  const labels = lines.flatMap((l) => { const m = INVOICE_LABEL.exec(l); return m?.[1] ? [{ no: m[1], starts: !l.slice(0, m.index).trim() }] : []; });
  const said = CREDITED.map(first).find((x) => x) ?? "";
  // Its own label first, then the number in its heading; a "Factuurnummer" of its own only beside another invoice named as credited.
  const own = first(OWN_AFTER) || first(OWN) || first(HEADING) || (said ? labels.find((x) => x.starts && !same(x.no, said))?.no ?? "" : "");
  const credits = said || labels.find((x) => !same(x.no, own))?.no || "";
  return { own: credits && same(own, credits) ? "" : own, credits };
}

/** The number of the invoice this document credits, as its own lines name it; "" for none, and for every document that is no credit note. */
export const creditedInvoiceNo = (text: string): string => creditNumbers(text)?.credits ?? "";
