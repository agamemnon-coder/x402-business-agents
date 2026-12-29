// The words of a filed document, whatever its kind: a PDF's text layer (src/ap/pdfText.ts), or, for a Peppol UBL
// invoice (src/ap/peppol.ts), its plain-text rendering with the result of its business rules. Every place that reads a
// filed document again (the recheck, the payment's terms, the invoice's detail) asks here, so a Peppol invoice is read
// the same way each time; a text past the bounds of what the checks read (./textBounds.ts) is none of them: it throws
// TextNotInFull. An e-invoice's fields are read from its XML, not from its words, so past the bounds only what the supplier
// wrote at length is left out, and `long` says why: a person reads that (finding not_read_in_full). `ledger`: the company's ledger, whose PDFs are read one at a time.

import type { HiddenText } from "./pdfHidden.js";
import { looksLikeXml, type PeppolResult } from "./peppol.js";
import { receiveStructured } from "./structured.js";
import { besideOrders } from "./paperWords.js";
import { pdfText, type PdfRead } from "./pdfText.js";
import { fewMarks } from "../lib/marks.js";
import { LINE_MAX, pastBounds, TextNotInFull, withinBounds } from "./textBounds.js";

/** The words of an e-invoice the checks read, and why they are not all of them (null: they are). */
export function einvoiceText(e: Pick<PeppolResult, "text" | "brief" | "past">): { text: string; long: string | null } {
  const long = e.past ?? pastBounds(e.text);
  if (!long) return { text: e.text, long };
  // Whole lines only: a line cut short would say something else.
  const kept = e.brief.split("\n").filter((l) => l.length <= LINE_MAX).join("\n");
  return { text: pastBounds(kept) ? "" : kept, long };
}

/**
 * A PDF's words, with what is hidden in it named: on its pages (./pdfHidden.ts), and, 29 Dec 2026, words that speak to a machine
 * in what it holds beside them (./paperWords.ts besideOrders). Of the rest that stands there nothing is handed on.
 */
export async function paperText(bytes: Uint8Array, ledger: object): Promise<PdfRead> {
  const { beside, ...read } = await pdfText(bytes, { ledger, beside: true });
  const orders = beside ? besideOrders(beside.text) : [];
  return orders.length ? { ...read, hidden: [...(read.hidden ?? []), ...orders.map((text): HiddenText => ({ page: 1, why: "note", text }))] } : read;
}

export async function documentText(bytes: Uint8Array, ledger: object): Promise<{ text: string; peppol: PeppolResult | null; long?: string; hidden?: HiddenText[]; layered?: true; unchecked?: true; whole?: string }> {
  if (looksLikeXml(bytes)) {
    // v1.7.0: a UBL / Peppol invoice or a KSeF FA(2) one (src/ap/structured.ts), by its root.
    const peppol = receiveStructured(bytes, { filed: true });
    const { text, long } = einvoiceText(peppol);
    return { text: fewMarks(text), peppol, ...(long ? { long } : {}) };
  }
  // A PDF's text is what a person sees on its pages; text hidden on a page is named beside it (./pdfHidden.ts).
  const read = await paperText(bytes, ledger);
  if (read.past) throw new TextNotInFull(read.past);
  return { text: withinBounds(read.text), peppol: null, ...(read.hidden?.length ? { hidden: read.hidden } : {}), ...(read.layered ? { layered: true as const } : {}), ...(read.unchecked ? { unchecked: true as const } : {}), ...(read.whole ? { whole: read.whole } : {}) };
}
