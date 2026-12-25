// The words of a filed document, whatever its kind: a PDF's text layer (src/ap/pdfText.ts), or, for a Peppol UBL
// invoice (src/ap/peppol.ts), its plain-text rendering with the result of its business rules. Every place that reads a
// filed document again (the recheck, the payment's terms, the invoice's detail) asks here, so a Peppol invoice is read
// the same way each time. `ledger`: the company's ledger, whose PDFs are read one at a time.

import type { HiddenText } from "./pdfHidden.js";
import { looksLikeXml, type PeppolResult } from "./peppol.js";
import { receiveStructured } from "./structured.js";
import { pdfText } from "./pdfText.js";
import { fewMarks } from "../lib/marks.js";

export async function documentText(bytes: Uint8Array, ledger: object): Promise<{ text: string; peppol: PeppolResult | null; hidden?: HiddenText[]; layered?: true; unchecked?: true }> {
  if (looksLikeXml(bytes)) {
    // v1.7.0: a UBL / Peppol invoice or a KSeF FA(2) one (src/ap/structured.ts), by its root.
    const peppol = receiveStructured(bytes, { filed: true });
    return { text: fewMarks(peppol.text), peppol };
  }
  // A PDF's text is what a person sees on its pages; text hidden on a page is named beside it (./pdfHidden.ts).
  const read = await pdfText(bytes, { ledger });
  return { text: read.text, peppol: null, ...(read.hidden?.length ? { hidden: read.hidden } : {}), ...(read.layered ? { layered: true as const } : {}), ...(read.unchecked ? { unchecked: true as const } : {}) };
}
