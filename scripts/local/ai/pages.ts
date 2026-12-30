// A scan's pages as pictures for a model that sees (./server.ts vision). A scan is a PDF without words: each page is one or a
// few pictures, and those are taken out as they are, made smaller where they are larger than a model can use, and written as
// PNG. A PDF is untrusted, so this is done as src/ap/pdfText.ts does it: in a thread of its own, with a limit on its memory
// and its time. No page is left out in silence: a scan with more pages than are read goes to no model at all
// (src/ap/scan.ts SCAN_MAX_PAGES), and one with a page that holds no picture gives nothing here.
import { Worker } from "node:worker_threads";

/** The longest side of a picture that is sent: about 150 dots to the inch of an A4 page, enough to read small print. */
const LONGEST = 1_600;
const MOST_MS = 30_000;

const THREAD = `
const { parentPort, workerData } = require("node:worker_threads"), { deflateSync, crc32 } = require("node:zlib");
const chunk = (name, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length); b.write(name, 4, "latin1"); data.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
/* Grey, 8 bits: black on white is what a model reads, and it is a third of the size. */
function png({ data, width, height }) {
  /* One number a dot, three or four, or eight dots in a byte (a fax, a black and white scan). */
  const channels = Math.floor(data.length / (width * height)), line = Math.ceil(width / 8);
  const grey = channels === 0 ? (u, v) => (data[v * line + (u >> 3)] >> (7 - (u & 7)) & 1) * 255 : channels < 3 ? (u, v) => data[(v * width + u) * channels] : (u, v) => { const i = (v * width + u) * channels; return data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11; };
  const side = Math.max(width, height), by = side <= workerData.longest * 1.15 ? 1 : side / workerData.longest, w = Math.floor(width / by), h = Math.floor(height / by), rows = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0, n = 0;
    for (let v = Math.floor(y * by); v < Math.max(Math.floor(y * by) + 1, Math.floor((y + 1) * by)); v++) for (let u = Math.floor(x * by); u < Math.max(Math.floor(x * by) + 1, Math.floor((x + 1) * by)); u++) {
      sum += grey(u, v); n++;
    }
    rows[y * (w + 1) + 1 + x] = sum / n;
  }
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
import(workerData.unpdf).then(async ({ extractImages, getDocumentProxy }) => {
  const pdf = await getDocumentProxy(new Uint8Array(workerData.bytes)), out = [];
  for (let p = 1; p <= Math.min(pdf.numPages, workerData.most); p++) {
    const all = (await extractImages(pdf, p)).filter((i) => i.width >= 300 && i.height >= 300 && i.width * i.height <= 40e6).sort((a, b) => b.width * b.height - a.width * a.height);
    if (!all.length) { out.length = 0; break; }
    out.push(png(all[0]).toString("base64"));
  }
  parentPort.postMessage(out);
}).catch(() => parentPort.postMessage([]));
`;

/** Each page as a PNG in base64, or none when a page of it could not be taken out. */
export function pagesOf(pdf: Uint8Array, most: number): Promise<string[]> {
  return new Promise((ok) => {
    const thread = new Worker(THREAD, { eval: true, workerData: { bytes: pdf, unpdf: import.meta.resolve("unpdf"), longest: LONGEST, most }, resourceLimits: { maxOldGenerationSizeMb: 512 }, env: {}, execArgv: [] });
    const done = (pages: string[]): void => { clearTimeout(late); void thread.terminate(); ok(pages); }, late = setTimeout(() => { done([]); }, MOST_MS);
    thread.once("message", (pages: string[]) => { done(pages); });
    thread.once("error", () => { done([]); });
    thread.once("exit", () => { done([]); });
  });
}
