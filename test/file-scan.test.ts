// ASVS V12.4.2: every untrusted file is scanned for malicious content before it is stored (src/lib/fileScan.ts), in the
// runner's inbox, Purser Cloud's sync intake and its inbound mail; with PURSER_AV_URL, a signature scanner too
// (src/ap/avScanner.ts), failing closed. Refusals first; an ordinary invoice PDF passes.
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { avScan } from "../src/ap/avScanner.js";
import { refusalOf } from "../src/lib/fileRefusal.js";
import { zipStore } from "../src/lib/zip.js";
import { eicarForTests, MAX_INFLATED, pdfNames, scanUntrusted } from "../src/lib/fileScan.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { openDb } from "../src/db/open.js";
import { EN } from "./fakes/apInvoices.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { testCloud } from "./support/cloud.js";

const enc = (s: string) => new TextEncoder().encode(s);
const cat = (...parts: (string | Uint8Array)[]) => Buffer.concat(parts.map((p) => (typeof p === "string" ? Buffer.from(p, "latin1") : Buffer.from(p))));
/** A minimal PDF around one object (the scan reads names and streams, not the cross-reference table). */
const pdf = (...objs: (string | Uint8Array)[]) => cat("%PDF-1.7\n", ...objs, "\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n");
/** An object whose stream is Flate-compressed text. */
const flateObj = (n: number, dict: string, body: string | Uint8Array) => {
  const z = deflateSync(typeof body === "string" ? Buffer.from(body, "latin1") : body);
  return cat(`${n} 0 obj\n<< ${dict} /Filter /FlateDecode /Length ${z.length} >>\nstream\n`, z, "\nendstream\nendobj\n");
};

describe("the built-in scan refuses", () => {
  it("the EICAR test signature, in any kind of file", async () => {
    for (const kind of ["pdf", "image", "xml", "email", "other"] as const) {
      expect(await scanUntrusted(enc(`junk ${eicarForTests()} junk`), kind), kind).toEqual({ ok: false, finding: "the EICAR anti-malware test signature" });
    }
  });

  it("a PDF with JavaScript, a launch action, XFA or an action that sends data, also behind #xx escapes", async () => {
    for (const [body, name] of [["/OpenAction << /S /JavaScript /JS (app.alert(1)) >>", "/JavaScript"], ["/AA << /O << /S /Launch /F (cmd.exe) >> >>", "/Launch"],
      ["/AcroForm << /XFA 4 0 R >>", "/XFA"], ["/A << /S /SubmitForm /F (https://x.example) >>", "/SubmitForm"],
      ["/OpenAction << /S /J#61vaScript /J#53 (x) >>", "/JavaScript"], ["/A << /S /GoToR /F (other.pdf) >>", "/GoToR"]]) {
      expect(await scanUntrusted(pdf(`1 0 obj\n<< /Type /Catalog ${body} >>\nendobj\n`), "pdf"), body).toEqual({ ok: false, finding: `a PDF with active content (${name})` });
    }
    expect(pdfNames("/J#61vaScript /Fl#61teDecode").has("JavaScript")).toBe(true);
  });

  it("a PDF with a file attached inside it, in words of its own; a script in it is said first", async () => {
    const attachment = { ok: false, finding: "a PDF with a file attached inside it (an e-invoice such as Factur-X): send the PDF without the attachment, or the XML on its own" };
    const names = "1 0 obj\n<< /Type /Catalog /Names << /EmbeddedFiles 3 0 R >> >>\nendobj\n", hidden = (x: string) => flateObj(2, "/Type /ObjStm /N 1 /First 4", `5 0 << ${x} >>`);
    for (const body of [names, "1 0 obj\n<< /Type /EmbeddedFile >>\nendobj\n", "1 0 obj\n<< /Subtype /FileAttachment >>\nendobj\n", hidden("/EmbeddedFiles 3 0 R")]) expect(await scanUntrusted(pdf(body), "pdf")).toEqual(attachment);
    expect(await scanUntrusted(pdf("1 0 obj\n<< /Names << /EmbeddedFiles 3 0 R >> /AA << /S /JavaScript /JS (x) >> >>\nendobj\n"), "pdf")).toMatchObject({ finding: "a PDF with active content (/JavaScript)" });
    expect(await scanUntrusted(pdf(names, hidden("/S /JavaScript /JS (x)")), "pdf")).toMatchObject({ finding: "a PDF with active content in a compressed stream (/JavaScript)" });
    expect(await scanUntrusted(pdf(hidden("/EmbeddedFiles 3 0 R"), hidden("/S /Launch")), "pdf")).toMatchObject({ finding: "a PDF with active content in a compressed stream (/Launch)" });
    expect(await scanUntrusted(pdf(names, "trailer << /Encrypt 9 0 R >>"), "pdf")).toMatchObject({ finding: expect.stringMatching(/^an encrypted PDF/) });
  });

  // 25 Dec 2026: an owner may let in a file that only could not be checked (src/ap/fileQuarantine.ts RELEASABLE), so a part
  // that does not open, put first, must not be the name of a file that has a script or a program in it.
  it("a script, a virus or a program is said first, whatever else could not be checked, and is never let in", async () => {
    const js = flateObj(3, "/Type /ObjStm /N 1 /First 4", "5 0 << /S /JavaScript /JS (x) >>"), names = "1 0 obj\n<< /Type /Catalog /Names << /EmbeddedFiles 9 0 R >> >>\nendobj\n";
    const shut = ["2 0 obj\n<< /Filter /FlateDecode /Length 8 >>\nstream\nnotzlib!\nendstream\nendobj\n", "2 0 obj\n<< /Type /ObjStm /Filter /LZWDecode /Length 3 >>\nstream\nabc\nendstream\nendobj\n", `2 0 obj\n${"<< ".repeat(2)}${"x".repeat(70_000)} >>\nstream\nabc\nendstream\nendobj\n`];
    for (const [i, first] of shut.entries()) {
      expect(await scanUntrusted(pdf(first), "pdf"), String(i)).toMatchObject({ ok: false, finding: expect.stringMatching(/cannot be scanned/) });
      expect(await scanUntrusted(pdf(first, js), "pdf"), String(i)).toMatchObject({ finding: "a PDF with active content in a compressed stream (/JavaScript)" });
    }
    const program = Buffer.from("MZ\x90\x00 a program", "latin1"), macros = zipStore([{ path: "word/vbaProject.bin", content: "x" }], "2026-12-25T09:00:00Z");
    const held = [[flateObj(9, "/Type /EmbeddedFile", eicarForTests()), "virus"], [flateObj(9, "/Type /EmbeddedFile", program), "active"], [cat("9 0 obj\n<< /Type /EmbeddedFile >>\nstream\n", program, "\nendstream\nendobj\n"), "active"], [flateObj(9, "/Type /EmbeddedFile", macros), "active"], [flateObj(9, "/Type /EmbeddedFile", "<rsm:CrossIndustryInvoice/>"), "inside"]] as const;
    for (const [file, what] of held) {
      const v = await scanUntrusted(pdf(names, file), "pdf");
      expect(v.ok ? "passed" : refusalOf(v.finding), v.ok ? "" : v.finding).toBe(what);
    }
  });

  it("JavaScript hidden in a compressed object stream", async () => {
    const r = await scanUntrusted(pdf("1 0 obj\n<< /Type /Catalog >>\nendobj\n", flateObj(2, "/Type /ObjStm /N 1 /First 4", "5 0 << /S /JavaScript /JS (app.alert(1)) >>")), "pdf");
    expect(r).toEqual({ ok: false, finding: "a PDF with active content in a compressed stream (/JavaScript)" });
  });

  it("a PDF it cannot scan: encrypted, an object stream under another filter, a stream that does not inflate, a decompression bomb", async () => {
    expect(await scanUntrusted(pdf("1 0 obj\n<< /Type /Catalog >>\nendobj\n", "trailer << /Encrypt 9 0 R >>"), "pdf")).toMatchObject({ ok: false, finding: expect.stringMatching(/encrypted PDF/) });
    expect(await scanUntrusted(pdf("2 0 obj\n<< /Type /ObjStm /Filter /LZWDecode /Length 3 >>\nstream\nabc\nendstream\nendobj\n"), "pdf")).toMatchObject({ ok: false, finding: expect.stringMatching(/filter other than Flate/) });
    expect(await scanUntrusted(pdf("2 0 obj\n<< /Filter /FlateDecode /Length 8 >>\nstream\nnotzlib!\nendstream\nendobj\n"), "pdf")).toMatchObject({ ok: false, finding: expect.stringMatching(/does not inflate/) });
    const bomb = flateObj(2, "", new Uint8Array(MAX_INFLATED + 1024));
    expect(await scanUntrusted(pdf(bomb), "pdf")).toMatchObject({ ok: false, finding: expect.stringMatching(/inflates to more than 64 MB/) });
  }, 30_000);

  it("a file that is two things at once", async () => {
    const png = cat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "....%PDF-1.4 ...");
    expect(await scanUntrusted(png, "image")).toEqual({ ok: false, finding: "an image that also carries a PDF" });
    expect(await scanUntrusted(cat(new Uint8Array([0xff, 0xd8, 0xff]), "<script>alert(1)</script>"), "image")).toEqual({ ok: false, finding: "an image that carries an HTML script" });
    expect(await scanUntrusted(enc('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><Invoice/>'), "xml")).toEqual({ ok: false, finding: "XML with an entity declaration" });
  });
});

describe("what passes", () => {
  it("an ordinary invoice PDF (pdfkit, Flate-compressed content streams) and a plain e-mail", async () => {
    expect(await scanUntrusted(await pdfOf(EN), "pdf")).toEqual({ ok: true });
    expect(await scanUntrusted(emlWith(await pdfOf(EN)), "email")).toEqual({ ok: true });
  });
});

describe("a stream whose length is written elsewhere (/Length 14 0 R), as LibreOffice writes every one", () => {
  // 24 Dec 2026: with two digits or more in that object's number the first digit was taken for the length, the stream "did
  // not inflate", and an ordinary spreadsheet's PDF was refused at the door.
  const elsewhere = (of: string, body: string) => cat(`2 0 obj\n<</Length ${of} 0 R/Filter/FlateDecode>>\nstream\n`, deflateSync(Buffer.from(body, "latin1")), "\nendstream\nendobj\n");
  it("is inflated and scanned, whatever that object's number", async () => {
    for (const of of ["3", "14", "120"]) {
      expect(await scanUntrusted(pdf(elsewhere(of, "BT (Factuur) Tj ET")), "pdf"), of).toEqual({ ok: true });
      expect(await scanUntrusted(pdf(elsewhere(of, "5 0 << /S /JavaScript /JS (app.alert(1)) >>")), "pdf"), of).toMatchObject({ ok: false, finding: expect.stringMatching(/JavaScript/) });
    }
    const dir = "test/fixtures/spreadsheet-pdf";
    for (const f of readdirSync(dir)) expect(await scanUntrusted(readFileSync(`${dir}/${f}`), "pdf"), f).toEqual({ ok: true });
  });
});

describe("where it runs", () => {
  const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;

  it("the runner's inbox refuses the file and files nothing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "scan-"));
    const db = openDb(":memory:");
    const deps: InboxDeps = { dir, reader: parserOnly, avEnv: {} };
    const bad = pdf(`1 0 obj\n<< /Type /Catalog /OpenAction << /S /JavaScript /JS (x) >> >>\nendobj\n`);
    await expect(ingestDocument(db, deps, { bytes: bad, filename: "evil.pdf", source: "upload" })).rejects.toThrow(/evil\.pdf was refused by the malware scan: a PDF with active content \(\/JavaScript\) \(kept apart for review as Q-[\w-]+\); nothing was filed$/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM ap_documents").get()).toEqual({ n: 0 });
    // Nothing filed (no docs folder); the refused file is kept apart for review only (P11-029, src/ap/fileQuarantine.ts).
    expect(readdirSync(dir)).toEqual(["quarantine"]);
  });

  it("the runner's inbox asks the signature scanner when PURSER_AV_URL is set, and fails closed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "scan-"));
    const db = openDb(":memory:");
    const deps: InboxDeps = { dir, reader: parserOnly, avEnv: { PURSER_AV_URL: "https://127.0.0.1:1/scan" } };
    // No scanner listens there (and tests make no network call): refused, not filed.
    await expect(ingestDocument(db, deps, { bytes: await pdfOf(EN), filename: "en.pdf", source: "upload" })).rejects.toThrow(/virus scanner did not answer; the file is not filed/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM ap_documents").get()).toEqual({ n: 0 });
  });

  it("Purser Cloud's sync refuses a pushed document with a finding (422), storing nothing", async () => {
    const c = testCloud();
    try {
      const t = await c.tenant("acme");
      const bytes = pdf(`1 0 obj\n<< /Type /Catalog /AA << /O << /S /Launch /F (x) >> >> >>\nendobj\n`);
      const sha = (await import("node:crypto")).createHash("sha256").update(bytes).digest("hex");
      const key = t.key;
      const r = await c.req("POST", "/v1/sync", { key, body: { documents: [{ sha256: sha, filename: "evil.pdf", mime: "application/pdf", base64: bytes.toString("base64") }] } });
      expect(r.status).toBe(422);
      expect(r.json.error).toMatch(/evil\.pdf was refused by the malware scan: a PDF with active content \(\/Launch\)/);
      expect((await c.req("GET", "/v1/sync/state", { key })).json.documents).toEqual([]);
    } finally { c.close(); }
  });
});

describe("the signature scanner (src/ap/avScanner.ts)", () => {
  const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  it("clean passes; a signature, an error, an odd answer, no answer and a plain-http remote address refuse", async () => {
    const env = { PURSER_AV_URL: "https://av.example/scan" };
    expect(await avScan(enc("x"), env, answer(200, { clean: true }))).toEqual({ ok: true });
    expect(await avScan(enc("x"), env, answer(200, { clean: false, signature: "Win.Test.EICAR_HDB-1" }))).toEqual({ ok: false, finding: "the virus scanner found Win.Test.EICAR_HDB-1" });
    expect(await avScan(enc("x"), env, answer(500, {}))).toMatchObject({ ok: false });
    expect(await avScan(enc("x"), env, answer(200, { verdict: "ok" }))).toMatchObject({ ok: false });
    expect(await avScan(enc("x"), env, (async () => { throw new Error("down"); }) as unknown as typeof fetch)).toMatchObject({ ok: false, finding: expect.stringMatching(/did not answer/) });
    expect(await avScan(enc("x"), { PURSER_AV_URL: "http://av.example/scan" }, answer(200, { clean: true }))).toMatchObject({ ok: false, finding: expect.stringMatching(/must be https/) });
    expect(await avScan(enc("x"), {}, answer(200, { clean: false }))).toEqual({ ok: true });
  });
});
