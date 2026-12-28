// The malicious-content scan of every file Purser takes in from outside (ASVS 4.0.3 V12.4.2; 5 December 2026), before
// it is stored: the runner's inbox (src/ap/inbox.ts ingestDocument, every PDF, photo, XML and e-mail attachment) and
// Purser Cloud's intake (cloud/src/sync.ts documents, cloud/src/mail.ts raw mail). No Node or Worker API beyond
// DecompressionStream, so the runner, the engine and the Worker run the same code.
//
// What it refuses, each with a reason that names the finding:
//   - the EICAR anti-malware test file (the industry's known-malicious test signature), anywhere in the bytes;
//   - a PDF with active content: JavaScript (/JS, /JavaScript), a launch action (/Launch), embedded or attached files
//     (/EmbeddedFile, /EmbeddedFiles, /FileAttachment), rich media or XFA forms (/RichMedia, /XFA), actions that send
//     or fetch data or open other documents (/SubmitForm, /ImportData, /GoToR, /GoToE); names spelled with #xx escapes
//     (/J#61vaScript) are read as the name they are, and every Flate-compressed stream (object streams included) is
//     inflated and scanned too;
//   - a PDF that cannot be scanned: encrypted (/Encrypt), an object stream under a filter other than Flate, a stream
//     that does not inflate, or more inflated bytes than MAX_INFLATED (a decompression bomb). Fail closed;
//   - a file that is two things at once: an image or XML carrying a PDF, an HTML script or an executable's header; a PDF or
//     an image with a zip archive behind it (25 Dec 2026, P11-026: a program that reads a zip from its end opens that one).
// An invoice is not expected to carry any of these. With PURSER_AV_URL set, the runner also asks a signature scanner
// (ClamAV behind a REST front, for example) and refuses on its verdict or its silence (src/ap/avScanner.ts).

import { closedFormat, zipNames } from "./closedFormats.js";
import { DICT_COST, LONGEST_DICT, MOST_STREAMS, plainDict, spend, streamAt, TooMuchWork, workFor, type Work } from "./pdfStreams.js";

export type ScanVerdict = { ok: true } | { ok: false; finding: string };

/** The EICAR test file's 68 characters (eicar.org): split here so this source file is not itself detected. */
const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$" + "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";
const VIRUS_TEST = "the EICAR anti-malware test signature";
/** At most this many bytes inflated from one PDF's streams (an invoice is far smaller). */
export const MAX_INFLATED = 64 * 1024 * 1024;

/** A file attached inside the PDF. A supplier's e-invoice (Factur-X) is one, so it is refused in words of its own; last, so what runs is named first. */
const ATTACHED = ["EmbeddedFile", "EmbeddedFiles", "FileAttachment"];
const ATTACHMENT = "a PDF with a file attached inside it (an e-invoice such as Factur-X): send the PDF without the attachment, or the XML on its own";
const ACTIVE = ["JavaScript", "JS", "Launch", "RichMedia", "XFA", "SubmitForm", "ImportData", "GoToR", "GoToE", ...ATTACHED];

const latin1 = (b: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return s;
};

/** Every PDF name token in a text, #xx escapes decoded (PDF 32000-1, 7.3.5). */
export function pdfNames(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/\/([^\s/<>[\](){}%]+)/g)) out.add(m[1]!.replace(/#([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))));
  return out;
}

async function inflate(data: Uint8Array, budget: { left: number }, work: Work): Promise<Uint8Array | null> {
  spend(work, data.length);
  try {
    const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream("deflate"));
    const reader = stream.getReader();
    const parts: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      budget.left -= value.length;
      if (budget.left < 0) { await reader.cancel(); return null; }
      parts.push(value);
    }
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  } catch {
    return null;
  }
}

/** The first active-content name in a text, or null. */
function activeIn(text: string): string | null {
  const names = pdfNames(text);
  return ACTIVE.find((a) => names.has(a)) ?? null;
}

/**
 * The dictionary that ends at `end` (behind its ">>"): from the "<<" that opens it, nested ones counted; where a text or a
 * comment in it misleads that count, from the beginning of its object. Null when it has no beginning within reach.
 */
function dictionaryBefore(text: string, end: number, work: Work): { text: string; sound: boolean } | null {
  let depth = 0, k = end - 1, from = -1;
  for (; k > 0 && end - k < LONGEST_DICT; k--) {
    if (text[k] === ">" && text[k - 1] === ">") { depth++; k--; } else if (text[k] === "<" && text[k - 1] === "<") { depth--; k--; if (depth === 0) { from = k; break; } }
  }
  spend(work, end - k);
  if (from >= 0) {
    // A "%" before it on its line: the "<<" may stand in a comment.
    let line = from;
    while (line > 0 && end - line < LONGEST_DICT && text[line - 1] !== "\n" && text[line - 1] !== "\r" && text[line - 1] !== "%") line--;
    spend(work, from - line + DICT_COST * (end - from));
    const near = plainDict(text.slice(from, end));
    if (near.sound && text[line - 1] !== "%") return near;
  }
  const least = Math.max(0, end - LONGEST_DICT), window = text.slice(least, end), object = window.lastIndexOf("obj");
  spend(work, DICT_COST * window.length);
  return object < 0 ? null : plainDict(window.slice(object + 3));
}

/** A PDF's own scan: active content in its body or in any inflated stream; fail closed on what cannot be read. */
async function scanPdf(bytes: Uint8Array): Promise<ScanVerdict> {
  const text = latin1(bytes);
  if (zipNames(bytes)) return { ok: false, finding: "a PDF that is also an archive with other files in it" };
  const top = activeIn(text);
  let attached = top !== null && ATTACHED.includes(top);
  if (top && !attached) return { ok: false, finding: `a PDF with active content (/${top})` };
  if (pdfNames(text).has("Encrypt")) return { ok: false, finding: "an encrypted PDF, which cannot be scanned (send an unencrypted copy)" };
  const budget = { left: MAX_INFLATED };
  // What could not be checked is only named once every other part was looked at (25 Dec 2026): an owner may let such a file
  // in (../ap/fileQuarantine.ts), so a broken part put first must not hide the script, virus or program behind it.
  let unsure: string | null = null, program = false;
  const runs = (b: Uint8Array): boolean => ["program", "macros"].includes(closedFormat(b) ?? "");
  const work = workFor(bytes.length);
  let end = 0, seen = 0;
  try {
  // Each place the word stands is looked at, also inside what another one began: a text before a stream can hold it too.
  for (let i = text.indexOf("stream"); i >= 0; i = text.indexOf("stream", i + 6)) {
    const at = streamAt(bytes, i, work);
    if (!at) continue;
    if (++seen > MOST_STREAMS) { unsure ??= `a PDF with more than ${MOST_STREAMS} streams, which is not scanned`; break; }
    const start = at.start, dict = dictionaryBefore(text, at.dictEnd, work);
    if (end < start) end = text.indexOf("endstream", start);
    if (end < 0) { unsure ??= "a PDF stream without its end, which cannot be scanned"; break; }
    const names = pdfNames(dict?.text ?? "");
    // A dictionary that cannot be read says nothing about its data: that is opened all the same where it looks packed.
    if (!dict?.sound) unsure ??= "a PDF stream whose dictionary cannot be read, which cannot be scanned";
    else {
      if (!names.has("Filter") && !names.has("F")) { if (bytes[start] === 0x50) spend(work, 70_000); program ||= runs(bytes.subarray(start, end)); continue; }
      const flate = names.has("FlateDecode") || names.has("Fl");
      const otherFilter = ["LZWDecode", "ASCII85Decode", "ASCIIHexDecode", "RunLengthDecode", "LZW", "A85", "AHx", "RL"].some((f) => names.has(f));
      if ((names.has("ObjStm") || names.has("First")) && (!flate || otherFilter)) { unsure ??= "a PDF object stream under a filter other than Flate, which cannot be scanned"; continue; }
      // A filter it does not name itself ("/Filter 9 0 R") is one a reader looks up, and nothing here can say what it is.
      if (!flate && !otherFilter && !["DCTDecode", "DCT", "JPXDecode", "CCITTFaxDecode", "CCF", "JBIG2Decode"].some((f) => names.has(f))) { unsure ??= "a PDF stream whose filter is not named, which cannot be scanned"; continue; }
      if (!flate || otherFilter) continue; // an image or a font in its own format: no PDF objects inside
    }
    if (!dict?.sound && (bytes[start]! & 0x0f) !== 8) continue;
    // The stream's own /Length when it is given directly; else up to the end-of-line before endstream (\n, or \r\n
    // when the data does not inflate without its \r: a compressed byte may itself be \r).
    const direct = dict?.sound ? /\/Length\s+(\d+)(?!\d|\s+\d+\s+R)/.exec(dict.text)?.[1] : undefined;
    const tries = direct && start + Number(direct) <= end ? [start + Number(direct)] : [end - (text[end - 1] === "\n" ? 1 : 0), end - (text.startsWith("\r\n", end - 2) ? 2 : 0)];
    let out: Uint8Array | null = null;
    for (const stop of [...new Set(tries)]) if ((out = await inflate(bytes.subarray(start, stop), budget, work))) break;
    if (!out && budget.left < 0) { unsure ??= `a PDF that inflates to more than ${MAX_INFLATED / 1024 / 1024} MB, which is not scanned`; break; }
    if (!out) { unsure ??= "a PDF stream that does not inflate, which cannot be scanned"; continue; }
    const said = latin1(out), inner = activeIn(said);
    if (said.includes(EICAR)) return { ok: false, finding: VIRUS_TEST };
    program ||= runs(out);
    // An attachment is only named once every stream was looked at: a script in a later one is said before it.
    if (inner && ATTACHED.includes(inner)) attached = true;
    else if (inner) return { ok: false, finding: `a PDF with active content in a compressed stream (/${inner})` };
  }
  } catch (e) {
    if (!(e instanceof TooMuchWork)) throw e;
    unsure ??= "a PDF whose streams lie inside each other, or cost far more to read than their size, which is not scanned";
  }
  // Only beside an attachment: a picture's own bytes may begin like a program's by chance.
  if (attached && program) return { ok: false, finding: "a PDF with active content (a program attached inside it)" };
  if (unsure) return { ok: false, finding: unsure };
  return attached ? { ok: false, finding: ATTACHMENT } : { ok: true };
}

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);

/**
 * Scans one untrusted file before it is stored. `kind` is what the intake took it for; a PDF is scanned as a PDF,
 * anything else for the signatures that make it something else too.
 */
export async function scanUntrusted(bytes: Uint8Array, kind: "pdf" | "image" | "xml" | "email" | "other"): Promise<ScanVerdict> {
  const text = latin1(bytes);
  if (text.includes(EICAR)) return { ok: false, finding: VIRUS_TEST };
  if (kind === "pdf") return scanPdf(bytes);
  if (kind === "image" || kind === "xml") {
    if (text.includes("%PDF-")) return { ok: false, finding: `${kind === "image" ? "an image" : "XML"} that also carries a PDF` };
    if (/<script[\s>]/i.test(text)) return { ok: false, finding: `${kind === "image" ? "an image" : "XML"} that carries an HTML script` };
    if (kind === "image" && (startsWith(bytes, [0x4d, 0x5a]) || text.includes("\x7fELF"))) return { ok: false, finding: "an image that carries an executable" };
    if (kind === "image" && zipNames(bytes)) return { ok: false, finding: "an image that also carries an archive" };
    if (kind === "xml" && /<!ENTITY/i.test(text)) return { ok: false, finding: "XML with an entity declaration" };
  }
  return { ok: true };
}

/** What a stored document is, from its type and first bytes (cloud/src/sync.ts). */
export function kindOfDocument(mime: string, bytes: Uint8Array): "pdf" | "image" | "xml" | "email" | "other" {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]) || /pdf/i.test(mime)) return "pdf";
  if (/^image\//i.test(mime) || startsWith(bytes, [0xff, 0xd8, 0xff]) || startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return "image";
  if (/xml/i.test(mime)) return "xml";
  if (/rfc822|message/i.test(mime)) return "email";
  return "other";
}

/** The test file itself, for tests (built, never stored in a file). */
export const eicarForTests = (): string => EICAR;
