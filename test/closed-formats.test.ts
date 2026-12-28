// Office files, archives and programs are refused by what they are, never opened (P11-026; src/lib/closedFormats.ts), and a
// runner's PDFs are read in a process of their own unless somebody says otherwise (src/ap/pdfReaderChoice.ts). The files
// are made here. Breaks if one is taken for an invoice, if anything in a zip is unpacked, if an invoice sent as a Word
// file in an e-mail is lost without a word, or if an unknown setting reads PDFs in the runner's own process.
import { describe, expect, it } from "vitest";
import { NL_PATTERNS } from "../cloud/src/consoleNl.js";
import { pdfReaderKind } from "../src/ap/pdfReaderChoice.js";
import { quarantinedFiles } from "../src/ap/fileQuarantine.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { useDocStore } from "../src/ap/docStore.js";
import { openDb } from "../src/db/open.js";
import { CLOSED_FORMATS, closedFormat, closedWords, zipNames, type ClosedFormat } from "../src/lib/closedFormats.js";
import { refusalOf } from "../src/lib/fileRefusal.js";
import { scanUntrusted } from "../src/lib/fileScan.js";
import { zipStore } from "../src/lib/zip.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
/** What the portal shows of an English sentence of the server, in Dutch: the first pattern that fits. */
const dutch = (said: string): string => { const p = NL_PATTERNS.find(([re]) => new RegExp(re).test(said)); return p ? said.replace(new RegExp(p[0]), p[1]) : said; };
const AT = "2026-12-25T09:00:00Z";
/** A zip whose names are any text (zipStore takes plain names only): the name is put over one of the same length. */
const zipOf = (...names: string[]): Buffer => {
  const plain = names.map((n, i) => String(i).padEnd(n.length, "x")), z = zipStore(plain.map((path) => ({ path, content: "x" })), AT).toString("latin1");
  return Buffer.from(names.reduce((s, n, i) => s.split(plain[i]!).join(n), z), "latin1");
};
const FILES: [string, ClosedFormat, Buffer][] = [
  ["factuur.docx", "word", zipOf("[Content_Types].xml", "word/document.xml")],
  ["factuur.xlsx", "excel", zipOf("[Content_Types].xml", "xl/workbook.xml")],
  ["factuur.pptx", "slides", zipOf("[Content_Types].xml", "ppt/slides/slide1.xml")],
  ["factuur.docm", "macros", zipOf("[Content_Types].xml", "word/document.xml", "word/vbaProject.bin")],
  ["factuur.odt", "office", zipOf("mimetype", "content.xml", "META-INF/manifest.xml")],
  ["facturen.zip", "archive", zipOf("a.pdf", "b.pdf")],
  ["leeg.zip", "archive", zipStore([], AT)],
  ["factuur.doc", "office", Buffer.from("d0cf11e0a1b11ae10000", "hex")],
  ["factuur.rtf", "word", Buffer.from("{\\rtf1\\ansi Invoice}")],
  ["a.rar", "archive", Buffer.from("526172211a0701", "hex")], ["a.7z", "archive", Buffer.from("377abcaf271c0004", "hex")], ["a.gz", "archive", Buffer.from("1f8b0800", "hex")],
  ["factuur.pdf.exe", "program", Buffer.from("MZ\x90\x00", "latin1")], ["a.sh", "program", Buffer.from("#!/bin/sh\ncurl x")],
  ["factuur.html", "html", Buffer.from("\ufeff <!DOCTYPE html><html><script>x</script>")],
];
const world = (): { db: ReturnType<typeof openDb>; deps: InboxDeps; kept: Map<string, Buffer> } => {
  const db = openDb(":memory:"), kept = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { kept.set(sha, Buffer.from(b)); return sha; }, get: (p) => kept.get(p)!, drop: (p) => { kept.delete(p); } });
  return { db, kept, deps: { dir: "/no-folder", reader: parserOnly, avEnv: {}, now: () => new Date(AT) } };
};

describe("a file Purser never opens", () => {
  it("is refused by its content under any name, with what it is, in both languages, and nothing is filed or kept", async () => {
    const { db, deps, kept } = world();
    for (const [name, format, bytes] of FILES) {
      expect(closedFormat(bytes), name).toBe(format);
      for (const filename of [name, "invoice.pdf"]) {
        const said = await ingestDocument(db, deps, { bytes, filename, mime: "application/pdf", source: "upload" }).then(() => "filed", (e: Error) => e.message);
        expect(said).toBe(`${filename} ${closedWords(format)}; nothing was filed`);
        expect(dutch(said), said).toContain(`is ${CLOSED_FORMATS[format].nl}.`);
      }
    }
    expect(db.prepare("SELECT COUNT(*) AS n FROM ap_documents").get()).toEqual({ n: 0 });
    expect(kept.size).toBe(0);
  });

  it("a zip is never unpacked: a directory that lies about its size or points outside costs nothing and gives no more names", () => {
    const z = zipOf("[Content_Types].xml", "word/document.xml");
    const dir = z.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2]));
    z.writeUInt32LE(0xffffffff, dir + 24); // "this file is 4 GB"
    expect(closedFormat(z)).toBe("word");
    z.writeUInt16LE(0xffff, dir + 28); // a name longer than the file
    expect(zipNames(z)!.length).toBeLessThanOrEqual(2);
    const cut = zipOf("a", "b").subarray(0, 60);
    expect(zipNames(cut)).toBeNull();
    expect(closedFormat(cut)).toBe("archive");
  });

  it("an invoice, a photo and an e-invoice are none of these", async () => {
    for (const ok of [await pdfOf(EN), Buffer.from("ffd8ffe000104a464946", "hex"), Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("<?xml version=\"1.0\"?><Invoice/>"), Buffer.from("PK is how this text starts")]) expect(closedFormat(ok)).toBeNull();
  });

  it("a PDF or a photo with an archive behind it is two files at once: refused by the scan, never let in", async () => {
    const pdf = await pdfOf(EN), zip = zipOf("payload.exe"), both = Buffer.concat([pdf, zip]);
    // A reader of zips takes offsets from the end: the joined file is a real zip to it.
    expect(zipNames(both)).toEqual(["payload.exe"]);
    const v = await scanUntrusted(both, "pdf");
    expect(v).toEqual({ ok: false, finding: "a PDF that is also an archive with other files in it" });
    expect(refusalOf("a PDF that is also an archive with other files in it")).toBe("hidden");
    expect(await scanUntrusted(Buffer.concat([Buffer.from("ffd8ffe000104a464946", "hex"), zip]), "image")).toEqual({ ok: false, finding: "an image that also carries an archive" });
    expect(await scanUntrusted(pdf, "pdf")).toEqual({ ok: true });
    // The four bytes alone, by chance in a stream, are no archive.
    expect((await scanUntrusted(Buffer.concat([pdf, Buffer.from([0x50, 0x4b, 5, 6, 1, 2, 3])]), "pdf")).ok).toBe(true);
  });

  it("attached to an e-mail, one is kept apart for a person to see, and never let in; a signature file is passed by", async () => {
    const { db, deps } = world();
    const part = (name: string, type: string, b: Buffer) => ["--b", `Content-Type: ${type}`, `Content-Disposition: attachment; filename="${name}"`, "Content-Transfer-Encoding: base64", "", b.toString("base64"), ""].join("\r\n");
    const eml = Buffer.from(["From: Berg <billing@berg.example>", "Subject: Invoice", "MIME-Version: 1.0", "Content-Type: multipart/mixed; boundary=\"b\"", "", part("factuur.docx", "application/octet-stream", FILES[0]![2]), part("smime.p7s", "application/pkcs7-signature", Buffer.from("3080", "hex")), "--b--", ""].join("\r\n"));
    await ingestDocument(db, deps, { bytes: eml, filename: "m.eml", source: "email" });
    const rows = quarantinedFiles(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ filename: "factuur.docx", status: "HELD", finding: "an attachment Purser never opens: a Word file" });
    expect(refusalOf(rows[0]!.finding)).toBe("format");
    expect(db.prepare("SELECT COUNT(*) AS n FROM ap_invoices").get()).toEqual({ n: 0 });
  });
});

describe("a closed file in disguise", () => {
  it("an e-mail's Word file or zip named or typed as a PDF, a photo or an e-invoice is kept apart too, not passed by", async () => {
    const { db, deps } = world(), word = FILES[0]![2];
    const part = (name: string, type: string, b: Buffer) => ["--b", `Content-Type: ${type}`, `Content-Disposition: attachment; filename="${name}"`, "Content-Transfer-Encoding: base64", "", b.toString("base64"), ""].join("\r\n");
    const eml = Buffer.from(["From: Berg <billing@berg.example>", "Subject: Invoice", "MIME-Version: 1.0", "Content-Type: multipart/mixed; boundary=\"b\"", "", part("factuur.pdf", "application/pdf", word), part("foto.jpg", "image/jpeg", word), part("factuur.xml", "application/xml", word), "--b--", ""].join("\r\n"));
    await ingestDocument(db, deps, { bytes: eml, filename: "m.eml", source: "email" });
    expect(quarantinedFiles(db).map((q) => [q.filename, refusalOf(q.finding), q.status]).sort()).toEqual([["factuur.pdf", "format", "HELD"], ["factuur.xml", "format", "HELD"], ["foto.jpg", "format", "HELD"]]);
  });

  it("a zip behind a PDF is found though something stands after it, as programs that read zips find it", async () => {
    const both = Buffer.concat([await pdfOf(EN), zipOf("payload.exe"), Buffer.from("\n")]);
    expect((await scanUntrusted(both, "pdf")).ok).toBe(false);
  });
});

describe("which reader a runner's PDFs go through", () => {
  it("a process of its own by default, a thread only when asked for by name, and an unknown setting is refused", () => {
    expect(pdfReaderKind({}, false)).toBe("process");
    expect(pdfReaderKind({ PURSER_PDF_READER: "process" }, false)).toBe("process");
    expect(pdfReaderKind({ PURSER_PDF_READER: "thread" }, false)).toBe("thread");
    expect(() => pdfReaderKind({ PURSER_PDF_READER: "none" }, false)).toThrow(/"process" \(the default\) or "thread"/);
    expect(pdfReaderKind({ PURSER_PDF_READER: "thread" }, true)).toBe("vm");
  });
});
