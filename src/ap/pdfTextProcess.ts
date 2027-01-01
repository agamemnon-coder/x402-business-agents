// An untrusted PDF's text read in a separate, locked-down process (P11-026), instead of a worker thread of this one.
// The worker thread (./pdfText.ts) shares this process's memory, environment and file access; a pdf.js exploit there
// would sit next to the runner's keys. Here each PDF gets its own Node process that:
//   - starts with an EMPTY environment (no key, token or path of the runner's reaches it);
//   - runs under Node's permission model (--permission): it may read only the PDF library's own files, may write
//     nothing, start no process or worker thread, load no native addon and use no inspector;
//   - has a heap limit (--max-old-space-size) and is killed (SIGKILL) when it takes longer than the time allowed;
//   - is killed as well when all of it together is larger than PDF_PROCESS_MB, looked at every few milliseconds where the
//     system says so (Linux): an opened picture lies outside the heap, and the heap's limit knows nothing of it. And where
//     the machine itself runs out before that is seen, it is the one that goes, and not the process that started it;
//   - takes the PDF on stdin and answers one line of JSON on stdout, nothing else; its answer is parsed with zod.
// What it does not do: Node 22's permission model does not restrict the network, so the sandbox is the empty
// environment and the file and process limits, not a network namespace (Purser OS reads PDFs in a DisposableVM
// instead, which has none: ./pdfTextPurserOs.ts). The default of every command of the runner that takes documents in
// (./pdfReaderChoice.ts), through usePdfReader; the decode budget (./pdfText.ts checkDecodedSize) is still checked first.
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { HIDDEN_MAX_CHARS, HIDDEN_MAX_RUNS, HIDDEN_SCAN_SOURCE, HIDDEN_WHYS } from "./pdfHidden.js";
import { CROP_MAX_SIDE, CROP_SOURCE, CUTS_MAX } from "./pdfCrop.js";
import { PDF_MAX_PICTURE, PDF_MAX_MS, PDF_WORKER_HEAP_MB, type PdfCropper, type PdfReader } from "./pdfText.js";

/** The most memory one reading process may hold, its pictures with it, and how often that is looked at. A line cut out of a page of 16 million points took 220 MB (1 January 2027). */
export const PDF_PROCESS_MB = 420;
const LOOK_MS = 15, PAGE_BYTES = 4_096;
/** Ends it when it is larger than `most` MB; answers how to stop looking. Nothing where the system does not say how large a process is. */
function heldTo(pid: number | undefined, most: number, tooLarge: () => void): () => void {
  if (pid === undefined || process.platform !== "linux") return () => undefined;
  // A process may always make itself and its children the first to go.
  try { writeFileSync(`/proc/${pid}/oom_score_adj`, "1000"); } catch { /* not allowed here: the look below stays */ }
  const t = setInterval(() => {
    try { if (Number(readFileSync(`/proc/${pid}/statm`, "latin1").split(" ")[1]) * PAGE_BYTES > most * 1024 * 1024) tooLarge(); } catch { /* it has ended */ }
  }, LOOK_MS);
  return () => clearInterval(t);
}

/** The most bytes of answer taken from the reading process (a text layer longer than this is refused, not cut). */
const MAX_ANSWER = 8 * 1024 * 1024;

// The reading process's code, plain JavaScript: the PDF from stdin, one JSON line out.
const CHILD = `(async () => {
  ${HIDDEN_SCAN_SOURCE}
  ${CROP_SOURCE}
  const chunks = []; for await (const c of process.stdin) chunks.push(c);
  const bytes = new Uint8Array(Buffer.concat(chunks));
  const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
  try {
    const lib = await import(process.argv[1]);
    const maxPages = Number(process.argv[2]);
    const pdf = await lib.getDocumentProxy(bytes, { maxImageSize: ${PDF_MAX_PICTURE} });
    if (process.argv[3] === "crop") {
      const { deflateSync } = await import("node:zlib");
      out({ ok: true, crops: await cropPages(lib, pdf, JSON.parse(process.argv[4]), (b) => deflateSync(b)) });
      return;
    }
    if (pdf.numPages > maxPages) throw new Error("the PDF has " + pdf.numPages + " pages, more than the " + maxPages + " read");
    const { text, totalPages, hidden, layered, scanned, whole } = await scanPdfText(lib, pdf);
    out({ ok: true, text: String(text).split("\\u0000").join("").trim(), pages: totalPages, hidden, layered, unchecked: !scanned, ...(whole ? { whole: whole.split("\\u0000").join("").trim() } : {}), ...(process.argv[3] === "beside" ? { beside: await besidePdfText(lib, pdf) } : {}) });
  } catch (e) { out({ ok: false, error: String((e && e.message) || e).slice(0, 300) }); }
})();`;

const Answer = z.union([z.strictObject({ ok: z.literal(true), text: z.string(), pages: z.number().int().min(0), hidden: z.array(z.strictObject({ page: z.number().int().min(1), why: z.enum(HIDDEN_WHYS), text: z.string().max(HIDDEN_MAX_CHARS), part: z.literal(true).optional() })).max(HIDDEN_MAX_RUNS).optional(), layered: z.boolean().optional(), unchecked: z.boolean().optional(), whole: z.string().optional(), beside: z.strictObject({ text: z.string(), unread: z.array(z.enum(["file", "page", "part"])).max(3) }).optional() }), z.strictObject({ ok: z.literal(false), error: z.string().max(400) })]);

let unpdfPath: string | null = null;
const UNPDF = (): string => (unpdfPath ??= createRequire(import.meta.url).resolve("unpdf").replace(/index\.cjs$/, "index.mjs"));

/** The command line of the reading process: what it may read, and nothing more. */
export function readerArgs(unpdf = UNPDF(), heapMb = PDF_WORKER_HEAP_MB): string[] {
  const pkg = dirname(dirname(unpdf));
  return ["--permission", `--allow-fs-read=${pkg}`, `--max-old-space-size=${heapMb}`, "--disallow-code-generation-from-strings", "-e", CHILD, pathToFileURL(unpdf).href];
}

const Crops = z.union([z.strictObject({ ok: z.literal(true), crops: z.array(z.strictObject({ png: z.string().max(MAX_ANSWER).regex(/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/), width: z.number().int().min(1).max(CROP_MAX_SIDE), height: z.number().int().min(1).max(CROP_MAX_SIDE) }).nullable()).max(CUTS_MAX) }), z.strictObject({ ok: z.literal(false), error: z.string().max(400) })]);

export interface ProcessOptions { timeoutMs?: number; heapMb?: number; /** All of it together (PDF_PROCESS_MB). */ processMb?: number; node?: string; /** unpdf's index.mjs, where it does not lie beside this code (the Node server's one folder). */ unpdf?: string }
/** One PDF in its own locked-down process, and its one line of answer. */
function inProcess<T>(o: ProcessOptions, answer: z.ZodType<T>, bytes: Uint8Array, maxPages: number, more: readonly string[]): Promise<T> {
  const timeoutMs = o.timeoutMs ?? PDF_MAX_MS;
  return new Promise((resolve, reject) => {
    const child = spawn(o.node ?? process.execPath, [...readerArgs(o.unpdf ?? UNPDF(), o.heapMb), String(maxPages), ...more], { env: {}, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let out = "", done = false, size = 0;
    const finish = (f: () => void) => { if (!done) { done = true; clearTimeout(timer); look(); f(); } };
    const timer = setTimeout(() => finish(() => { child.kill("SIGKILL"); reject(new Error(`reading the PDF took longer than ${timeoutMs / 1000} s; it was stopped`)); }), timeoutMs);
    const mostMb = o.processMb ?? PDF_PROCESS_MB, look = heldTo(child.pid, mostMb, () => finish(() => { child.kill("SIGKILL"); reject(new Error(`reading the PDF needed more than ${mostMb} MB of memory; it was stopped`)); }));
    child.stdout.setEncoding("utf8").on("data", (c: string) => {
      size += c.length;
      if (size > MAX_ANSWER) finish(() => { child.kill("SIGKILL"); reject(new Error("the PDF's text is longer than the reader takes")); });
      else out += c;
    });
    child.stderr.resume();
    child.on("error", (e) => finish(() => reject(new Error(`the PDF reader could not start: ${e.message.slice(0, 120)}`))));
    child.on("close", (code, signal) => finish(() => {
      const line = out.split("\n").find((l) => l.trim() !== "");
      const a = line ? answer.safeParse((() => { try { return JSON.parse(line) as unknown; } catch { return null; } })()) : null;
      if (!a?.success) { reject(new Error(signal || code !== 0 ? `the PDF reader stopped (${signal ?? `exit ${code}`}); a PDF that needs more than ${o.heapMb ?? PDF_WORKER_HEAP_MB} MB is refused` : "the PDF reader's answer did not parse")); return; }
      resolve(a.data);
    }));
    child.stdin.on("error", () => undefined);
    child.stdin.end(Buffer.from(bytes));
  });
}

/** A PdfReader that reads each PDF in its own locked-down process (usePdfReader(processPdfReader())). */
export function processPdfReader(o: ProcessOptions = {}): PdfReader {
  return async (bytes, maxPages, beside) => {
    const a = await inProcess(o, Answer, bytes, maxPages, beside ? ["beside"] : []);
    if (!a.ok) throw new Error(a.error);
    return { text: a.text, pages: a.pages, ...(a.hidden?.length ? { hidden: a.hidden } : {}), ...(a.layered ? { layered: true as const } : {}), ...(a.unchecked ? { unchecked: true as const } : {}), ...(a.whole ? { whole: a.whole } : {}), ...(a.beside ? { beside: a.beside } : {}) };
  };
}
/** The same for a line cut out of a scan: the picture is opened in that process too. */
export function processPdfCropper(o: ProcessOptions = {}): PdfCropper {
  return async (bytes, cuts) => {
    const a = await inProcess(o, Crops, bytes, 1, ["crop", JSON.stringify(cuts)]);
    if (!a.ok) throw new Error(a.error);
    return a.crops;
  };
}
