// Which reader a runner's PDFs go through (P11-026), chosen once when a command starts: a disposable virtual machine on
// Purser OS (./pdfTextPurserOs.ts); elsewhere a locked-down process of its own for each PDF (./pdfTextProcess.ts: no
// environment, no writing, no other program, a memory and a time limit). 25 Dec 2026: that is now the default, not a
// setting to know about; before, a PDF was read in a thread that shares the runner's memory and keys unless
// PURSER_PDF_READER=process was set. PURSER_PDF_READER=thread goes back to the thread, for a machine where Node may start
// no process. The company's engine in Purser Cloud has neither: it reads in its own isolate (./pdfTextInline.ts).
import { existsSync } from "node:fs";
import { PDF_MAX_MS, PURSER_OS_MARKER, usePdfReader } from "./pdfText.js";
import { processPdfCropper, processPdfReader } from "./pdfTextProcess.js";
import { DISPVM_READ_MS, purserOsPdfReader } from "./pdfTextPurserOs.js";

export type PdfReaderKind = "vm" | "process" | "thread";
/** The reader for this machine and setting; an unknown setting is refused, never taken for the weaker one. */
export function pdfReaderKind(env: Readonly<Record<string, string | undefined>>, onPurserOs = existsSync(PURSER_OS_MARKER)): PdfReaderKind {
  if (onPurserOs) return "vm";
  const set = env.PURSER_PDF_READER ?? "";
  if (set === "" || set === "process") return "process";
  if (set === "thread") return "thread";
  throw new Error(`PURSER_PDF_READER is "process" (the default) or "thread", not ${JSON.stringify(set.slice(0, 40))}`);
}
/** Called once by each command that takes documents in. A reader stops its own read at its time; pdfText waits a little longer, so that the reader's reason is the one told. */
export function isolatePdfs(env: Readonly<Record<string, string | undefined>> = process.env): PdfReaderKind {
  const kind = pdfReaderKind(env);
  if (kind === "vm") usePdfReader(purserOsPdfReader(), DISPVM_READ_MS + 5_000);
  else if (kind === "process") usePdfReader(processPdfReader(), PDF_MAX_MS + 2_000, { crop: processPdfCropper() });
  return kind;
}
