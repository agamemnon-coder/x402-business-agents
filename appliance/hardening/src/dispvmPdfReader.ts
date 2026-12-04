// The DisposableVM as Purser's PDF reader (docs/security/purser-os-hardening.md, 1): on Purser OS an invoice's PDF is
// never parsed by the process that reads invoices. pdfText() (src/ap/pdfText.ts) hands the bytes to this reader through
// usePdfReader; the reader drops them in the DispVM inbox under a random name, runs convert() (a fresh Firecracker
// microVM with no network renders the pages and their text; the host keeps numbers and plain text only), and answers
// the sanitized text and the page count. Any refusal of the DispVM is a thrown error, which pdfText's callers already
// treat as "this PDF could not be read" (fail closed: nothing falls back to parsing the PDF in-process).
import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { usePdfReader, type PdfReader } from "../../../src/ap/pdfText.js";
import { convert, DISPVM, kindOf, LIMITS, type RunEnv } from "./dispvm.js";

export interface DispvmReaderOptions { root?: string; inbox?: string; jail?: string }

/** A PdfReader that reads only through the DisposableVM. */
export function dispvmPdfReader(env: RunEnv, o: DispvmReaderOptions = {}): PdfReader {
  const inbox = o.inbox ?? DISPVM.inboxes[1];
  return async (bytes, maxPages) => {
    if (kindOf(bytes) !== "pdf") throw new Error("not a PDF: the DisposableVM reader takes PDFs only");
    if (bytes.length > LIMITS.inputBytes) throw new Error(`the PDF is larger than ${LIMITS.inputBytes} bytes`);
    const logical = join(inbox, `${randomBytes(12).toString("hex")}.pdf`);
    const file = join(o.root ?? "", logical);
    writeFileSync(file, bytes, { mode: 0o640, flag: "wx" });
    try {
      const r = convert(logical, env, { root: o.root, jail: o.jail, inboxes: [inbox] });
      if (!r.ok) throw new Error(`the DisposableVM refused the PDF (${r.code}): ${r.reason.slice(0, 160)}`);
      if (r.pages > maxPages) throw new Error(`the PDF has ${r.pages} pages, over ${maxPages}`);
      return { text: r.text, pages: r.pages };
    } finally {
      rmSync(file, { force: true });
    }
  };
}

/** Install the DisposableVM reader in this process (the appliance's invoice reader calls it once at start). */
export function installDispvmPdfReader(env: RunEnv, o: DispvmReaderOptions = {}): PdfReader {
  const r = dispvmPdfReader(env, o);
  usePdfReader(r);
  return r;
}
