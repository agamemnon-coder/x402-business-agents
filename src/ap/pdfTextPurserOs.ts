// The PDF reader of a runner on Purser OS (P06-022, docs/security/purser-os-hardening.md 1): the bytes go to a private
// temporary file and `purser-hardening invoice-text <file>` reads it in the DisposableVM (a fresh Firecracker microVM
// with no network; appliance/hardening/src/dispvmPdfReader.ts); this process parses no PDF. The tool is run by its path,
// without a shell, the PDF never on its command line; its answer is untrusted data, parsed with zod and bounded. Any
// refusal is an error, which pdfText's callers treat as "this PDF could not be read" (fail closed). Node only: the
// Cloudflare engine never imports this file. A runner installs it at start: usePdfReader(purserOsPdfReader()).
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { PURSER_OS_MARKER, type PdfReader } from "./pdfText.js";

export const HARDENING_BIN = PURSER_OS_MARKER;
/** The DisposableVM boots, renders and powers off: allow it a minute. */
export const DISPVM_READ_MS = 60_000;
const Answer = z.object({ pages: z.number().int().min(0), text: z.string().max(2_000_000) }).strict();

type Exec = (file: string, args: string[], o: { timeout: number; maxBuffer: number; shell: false; encoding: "utf8" }) => Promise<{ stdout: string }>;
const run: Exec = (file, args, o) => new Promise((resolve, reject) => {
  execFile(file, args, o, (e, stdout) => (e ? reject(new Error(`purser-hardening invoice-text refused the PDF: ${String(e.message).slice(0, 160)}`)) : resolve({ stdout: String(stdout) })));
});

export function purserOsPdfReader(exec: Exec = run): PdfReader {
  return async (bytes, maxPages) => {
    const dir = mkdtempSync(join(tmpdir(), "purser-pdf-"));
    const file = join(dir, `${randomBytes(12).toString("hex")}.pdf`);
    try {
      writeFileSync(file, bytes, { mode: 0o600, flag: "wx" });
      const { stdout } = await exec(HARDENING_BIN, ["invoice-text", file], { timeout: DISPVM_READ_MS, maxBuffer: 4_000_000, shell: false, encoding: "utf8" });
      const a = Answer.parse(JSON.parse(stdout.trim()));
      if (a.pages > maxPages) throw new Error(`the PDF has ${a.pages} pages, over ${maxPages}`);
      return a;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}
