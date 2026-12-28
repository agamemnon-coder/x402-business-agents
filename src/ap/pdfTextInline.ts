// The PDF reader for a runtime without worker threads (the engine in a Cloudflare Durable Object): the same unpdf calls
// as the worker thread in src/ap/pdfText.ts, on the calling thread. The host sets it once at start with
// usePdfReader(readPdfInline); nothing in the Node runner imports this file. What it does not have is the worker
// thread's own time and memory limits: there the platform's limits on a request apply. The decode budget of pdfText()
// is checked before this reader is called.

import { extractText, getDocumentProxy, getResolvedPDFJS } from "unpdf";
import { besidePdfText, scanPdfText, type PdfLib } from "./pdfHidden.js";
import { PDF_MAX_PICTURE, type PdfReader } from "./pdfText.js";

export const readPdfInline: PdfReader = async (bytes, maxPages, beside) => {
  // A copy: the library may take over the bytes it is given, and the caller keeps its own.
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { maxImageSize: PDF_MAX_PICTURE });
  try {
    if (pdf.numPages > maxPages) throw new Error(`the PDF has ${pdf.numPages} pages, more than the ${maxPages} read`);
    // The text a person sees; text hidden on the page is named and left out (./pdfHidden.ts).
    const lib = { extractText, getResolvedPDFJS } as unknown as PdfLib;
    const { text, totalPages, hidden, layered, scanned, whole } = await scanPdfText(lib, pdf as never);
    return { text: String(text).split("\u0000").join("").trim(), pages: totalPages, ...(hidden.length ? { hidden } : {}), ...(layered ? { layered: true as const } : {}), ...(scanned ? {} : { unchecked: true as const }), ...(whole ? { whole: whole.split("\u0000").join("").trim() } : {}), ...(beside ? { beside: await besidePdfText(lib, pdf as never) } : {}) };
  } finally {
    await (pdf as { cleanup?: () => Promise<void> }).cleanup?.();
    await (pdf as { destroy?: () => Promise<void> }).destroy?.();
  }
};
