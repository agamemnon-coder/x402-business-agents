// The search over the books for one person (GDPR Art. 15; src/ap/personSearch.ts), on a ledger of its own: a document
// that could not be read whole is named as such, an e-invoice is read in full, and a large company is searched in parts.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { carriesFile } from "../src/ap/pdfText.js";
import { purserOsPdfReader } from "../src/ap/pdfTextPurserOs.js";
import { processPdfReader } from "../src/ap/pdfTextProcess.js";
import { readPdfInline } from "../src/ap/pdfTextInline.js";
import { invoicesNaming, personMatcher } from "../src/ap/personSearch.js";
import { TRANSCRIPTION_MAX } from "../src/ap/scan.js";
import { receiveStructured } from "../src/ap/structured.js";
import { openDb, type DB } from "../src/db/open.js";
import { pdfOf, render, scanPdf } from "./fakes/pdf.js";

let db: DB, files: Map<string, Buffer>;
const add = (id: string, bytes: Buffer | null, o: { meta?: object; filename?: string; transcription?: string } = {}) => {
  const sha = id.toLowerCase().padEnd(64, "0");
  if (bytes) files.set(sha, bytes);
  db.pragma("foreign_keys = OFF");
  db.prepare("INSERT INTO ap_documents (sha256, filename, mime, bytes, path, source, meta_json, text_chars, received_at) VALUES (?, ?, 'application/pdf', 1, ?, 'upload', ?, 1, '2026-11-01')").run(sha, o.filename ?? "a.pdf", sha, JSON.stringify(o.meta ?? {}));
  const cols = (db.prepare("SELECT name, type, \"notnull\" AS nn, dflt_value AS d FROM pragma_table_info('ap_invoices')").all() as { name: string; type: string; nn: number; d: string | null }[]).filter((x) => x.nn && x.d === null && !["id", "doc_sha256"].includes(x.name));
  db.prepare(`INSERT INTO ap_invoices (id, doc_sha256, ${cols.map((x) => x.name).join(", ")}) VALUES (?, ?, ${cols.map(() => "?").join(", ")})`).run(id, sha, ...cols.map((x) => (/json/.test(x.name) ? "{}" : x.name === "status" ? "needs_review" : x.name === "doc_kind" ? "invoice" : /INT|REAL/i.test(x.type) ? 0 : "x")));
  if (o.transcription !== undefined) db.prepare("INSERT INTO ap_scan_readings (invoice_id, doc_sha256, agreed, differ_json, boxes_json, readings, model, read_at, transcription) VALUES (?, ?, 1, '[]', '[]', 2, 'm', '2026-11-01', ?)").run(id, sha, o.transcription);
};
beforeEach(() => {
  db = openDb(":memory:"); files = new Map();
  useDocStore(db, { put: (sha) => sha, get: (p) => { const b = files.get(p); if (!b) throw new Error("gone"); return b; } });
});

describe("what could not be looked into is said", () => {
  it("a file that does not open, a scan with no text or one cut short; unless the person is in what was read", async () => {
    add("AP-0001", null);
    add("AP-0002", await scanPdf());
    add("AP-0003", await scanPdf(), { transcription: "x".repeat(TRANSCRIPTION_MAX) });
    add("AP-0004", null, { meta: { from: "Vera Smit <vera@smit.example>", subject: "Factuur" } });
    add("AP-0005", await scanPdf(), { transcription: "Factuur\nVera  Smit\n" });
    add("AP-0006", await scanPdf(), { transcription: "Factuur van een ander" });
    expect(await invoicesNaming(db, "vera smit")).toEqual({ found_in: ["AP-0004", "AP-0005"], not_opened: ["AP-0001", "AP-0002", "AP-0003"], looked: 6, total: 6, next: null });
  });

  it("an e-invoice that carries another file inside it", async () => {
    const xml = (inner: string) => Buffer.from(`<?xml version="1.0"?><Invoice xmlns="urn:i" xmlns:cac="urn:a" xmlns:cbc="urn:b"><cac:Contact><cbc:Name>J&#xf6;rg &amp; Zn</cbc:Name><cbc:ElectronicMail>joerg@zn.example</cbc:ElectronicMail></cac:Contact>${inner}</Invoice>`);
    add("AP-0001", xml("")); add("AP-0002", xml("<cbc:EmbeddedDocumentBinaryObject mimeCode=\"application/pdf\">QUJD</cbc:EmbeddedDocumentBinaryObject>"));
    expect(await invoicesNaming(db, "Jorg & Zn")).toMatchObject({ found_in: ["AP-0001", "AP-0002"], not_opened: [] });
    expect(await invoicesNaming(db, "joerg@zn.example")).toMatchObject({ found_in: ["AP-0001", "AP-0002"] });
    expect(await invoicesNaming(db, "someone@else.example")).toMatchObject({ found_in: [], not_opened: ["AP-0002"] });
  });
});

describe("where it looks", () => {
  it("the page, the file's name, the sender and the subject; not a mail server's word about the sender", async () => {
    add("AP-0001", await pdfOf("Factuur 1\nT.a.v. Marieke Hofstra"));
    add("AP-0002", await pdfOf("Factuur 2"), { filename: "factuur Marieke Hofstra.pdf" });
    add("AP-0003", await pdfOf("Factuur 3"), { meta: { from: "\"Marieke Hofstra\" <m@x.example>" } });
    add("AP-0004", await pdfOf("Factuur 4"), { meta: { subject: "Uren Marieke Hofstra" } });
    add("AP-0005", await pdfOf("Factuur 5"));
    expect(await invoicesNaming(db, "Marieke Hofstra")).toMatchObject({ found_in: ["AP-0001", "AP-0002", "AP-0003", "AP-0004"], not_opened: [] });
  });

  it("in parts: each says how far it came and where the next one starts, and together they are all of them", async () => {
    for (let n = 1; n <= 5; n++) add(`AP-000${n}`, await pdfOf(n % 2 ? "Vera Smit" : "niemand"));
    const parts = [];
    let after: string | undefined;
    do { const r = (await invoicesNaming(db, "Vera Smit", { ...(after ? { after } : {}), docs: 2 }))!; parts.push(r); after = r.next ?? undefined; } while (after);
    expect(parts.map((p) => [p.found_in, p.looked, p.total, p.next])).toEqual([[["AP-0001"], 2, 5, "AP-0002"], [["AP-0003"], 2, 5, "AP-0004"], [["AP-0005"], 1, 5, null]]);
  });

  it("too little to go on is no question", async () => {
    expect(personMatcher("ab")).toBeNull();
    expect(await invoicesNaming(db, "a.")).toBeNull();
  });
});

// "Not found" is an answer the owner passes on to a person: it may only be said of a document whose every word was read.
// Each test names the person in another place of the file; the answer is "found" or "could not be read", never nothing.
const NAME = "Marieke Hofstra", MAIL = "marieke.hofstra@bergtex.test";
const search = async (q: string) => { const r = (await invoicesNaming(db, q))!; return { found: r.found_in, shut: r.not_opened }; };

describe("an e-invoice: every way its words can be written", () => {
  const BASE = readFileSync("fixtures/peppol/handcrafted-bergtex-invoice.xml", "utf8"), NOTE = "<cbc:Note>Thank you for your order.</cbc:Note>";
  const taken = (note: string) => { const b = Buffer.from(BASE.replace(NOTE, note)); expect(receiveStructured(b).format).toBe("peppol-ubl"); return b; };

  it("CDATA, references and a web page's code in a note Purser's intake accepts: found by name and by address", async () => {
    const notes = [
      `<cbc:Note><![CDATA[T.a.v. ${NAME}, ${MAIL}]]></cbc:Note>`,
      `<cbc:Note>T.a.v. Marieke <![CDATA[Hof]]>stra, marieke<![CDATA[.hofstra@]]>bergtex.test</cbc:Note>`,
      `<cbc:Note>T.a.v. M&#97;rieke Hofstr&#x61;, marieke.hofstra&#64;bergtex.test</cbc:Note>`,
      `<cbc:Note><![CDATA[<p>T.a.v. <b>Marieke</b>&nbsp;Hof<i>stra</i><br>marieke.hofstra&#64;bergtex.test</p>]]></cbc:Note>`,
      `<cbc:Note>&lt;p&gt;Marieke&lt;br/&gt;Hofstra, ${MAIL}&lt;/p&gt;</cbc:Note>`,
      `<!-- ${NAME}, ${MAIL} -->${NOTE}`,
      `<cbc:Note languageID="${NAME} ${MAIL}">x</cbc:Note>`,
    ];
    notes.forEach((n, i) => add(`AP-000${i + 1}`, taken(n)));
    add("AP-0009", taken(NOTE));
    const ids = notes.map((_, i) => `AP-000${i + 1}`);
    expect(await search(NAME)).toEqual({ found: ids, shut: [] });
    expect(await search(MAIL)).toEqual({ found: ids, shut: [] });
  });

  it("one that does not parse, or holds another file under any name, is never \"not found\"", async () => {
    const x = (inner: string) => Buffer.from(`<?xml version="1.0"?><Invoice xmlns="urn:i">${inner}</Invoice>`);
    add("AP-0001", Buffer.from("<?xml version=\"1.0\"?><Invoice><a:Note>x</a:Note></Invoice>"));
    add("AP-0002", x("<Attachment mimeCode=\"text/plain\">TWFyaWVrZSBIb2ZzdHJh</Attachment>"));
    add("AP-0003", x(`<Bijlage>${Buffer.from(`${NAME} `.repeat(20)).toString("base64")}</Bijlage>`));
    add("AP-0004", x("<Note>Mar<b>ie</b>ke Hofstra</Note>"));
    add("AP-0005", x("<Note><![CDATA[Marieke &hofs; ]]></Note>"));
    add("AP-0006", x("<Note>Niemand</Note>"));
    expect(await search(NAME)).toEqual({ found: [], shut: ["AP-0001", "AP-0002", "AP-0003", "AP-0004", "AP-0005"] });
  });
});

describe("a PDF: every place words can be", () => {
  const page = (d: PDFKit.PDFDocument) => d.fontSize(12).fillColor("black").text("Factuur 1 Totaal EUR 100,00", 72, 72);

  it("another file inside it, tied to the whole or to a page, is not read and says so", async () => {
    const xml = Buffer.from(`<a>${NAME}</a>`);
    add("AP-0001", await render((d) => { page(d); d.file(xml, { name: "factur-x.xml" }); }));
    add("AP-0002", await render((d) => { page(d); (d as unknown as { fileAnnotation(...a: unknown[]): void }).fileAnnotation(72, 100, 20, 20, { src: xml, name: "bijlage.xml" }); }));
    // Tied to nothing the PDF library looks at, as a Factur-X writer may do (/AF).
    const loose = await render((d) => { page(d); const f = d.ref({ Type: "EmbeddedFile" }); f.end(xml); const s = d.ref({ Type: "Filespec", F: "x.xml", EF: { F: f } }); s.end(); });
    add("AP-0003", loose);
    add("AP-0004", await render(page));
    expect(await search(NAME)).toEqual({ found: [], shut: ["AP-0001", "AP-0002", "AP-0003"] });
    expect(carriesFile(loose)).toBe(true);
  });

  it("a locked PDF opens, but nobody can say it holds no other file", async () => {
    const b = await render(page, { ownerPassword: "x" });
    add("AP-0001", b);
    expect(await search(NAME)).toEqual({ found: [], shut: ["AP-0001"] });
    expect(carriesFile(b)).toBeNull();
  });

  it("a name hidden in two pieces is found; in pieces that do not stand together it is never \"not found\"", async () => {
    const white = (d: PDFKit.PDFDocument) => d.fillColor("white");
    add("AP-0001", await render((d) => { page(d); white(d).text("Marieke", 72, 200); d.text("Hofstra", 72, 400); }));
    add("AP-0002", await render((d) => { page(d); white(d).text("Marieke Hof", 72, 200); d.text("stra", 72, 400); }));
    add("AP-0003", await render((d) => { page(d); d.text("Marieke", 72, 200); white(d).text("Hofstra", 72, 400); d.text("anders", 72, 500); }));
    add("AP-0004", await render((d) => { page(d); white(d).text("Hofstra", 72, 200); d.text("Marieke", 72, 400); }));
    const r = await search(NAME);
    expect(r.found).toEqual(expect.arrayContaining(["AP-0001", "AP-0002"]));
    expect([...r.found, ...r.shut].sort()).toEqual(["AP-0001", "AP-0002", "AP-0003", "AP-0004"]);
  });

  it("a note on the page, a form field, a link, a bookmark and the file's own author are read", async () => {
    add("AP-0001", await render((d) => { page(d); d.note(72, 200, 20, 20, `Vraag ${NAME}`); }));
    add("AP-0002", await render((d) => { page(d); d.initForm(); d.font("Helvetica"); d.formText("contact", 72, 200, 200, 20, { value: NAME }); }));
    add("AP-0003", await render((d) => { page(d); d.link(72, 72, 50, 12, "mailto:marieke.hofstra@bergtex.test"); }));
    add("AP-0004", await render((d) => { page(d); d.outline.addItem(NAME); }));
    add("AP-0005", await render(page, { info: { Author: NAME } }));
    expect(await search(NAME)).toMatchObject({ found: ["AP-0001", "AP-0002", "AP-0004", "AP-0005"] });
    expect(await search(MAIL)).toEqual({ found: ["AP-0003"], shut: [] });
  });

  it("a page that is only a picture beside a page with text, or letters without a meaning: not read whole", async () => {
    add("AP-0001", await render((d) => { page(d); d.addPage(); d.rect(50, 50, 300, 200).fill("#888"); }));
    add("AP-0002", await render((d) => { page(d); d.addPage(); }));
    expect(await search(NAME)).toEqual({ found: [], shut: ["AP-0001"] });
  });

  it("every way of reading a PDF gives the same; one that cannot tell what lies beside the text says nothing of it", async () => {
    const b = await render((d) => { page(d); d.note(72, 200, 20, 20, NAME); d.file(Buffer.from("x"), { name: "x.xml" }); });
    const inline = await readPdfInline(new Uint8Array(b), 200, true), other = await processPdfReader()(new Uint8Array(b), 200, true);
    expect(inline.beside?.unread).toEqual(["file"]);
    expect(inline.beside?.text).toContain(NAME);
    expect(other).toEqual(inline);
    // The money path reads the page's text as before: what lies beside it never reaches a parser.
    expect((await readPdfInline(new Uint8Array(b), 200)).beside).toBeUndefined();
    expect((await readPdfInline(new Uint8Array(b), 200)).text).toBe(inline.text);
    expect((await purserOsPdfReader(async () => ({ stdout: "{\"pages\":1,\"text\":\"x\"}" }) as never)(new Uint8Array(b), 200)).beside).toBeUndefined();
  }, 60_000);
});

describe("how a name may stand on a page", () => {
  it("spaced out, broken at a line's end, with marks nobody sees; and never as a part of another word", () => {
    const m = personMatcher(NAME)!, a = personMatcher(MAIL)!;
    for (const t of ["M a r i e k e  H o f s t r a", "Marieke Hof-\nstra", "Marieke\u2060 Hof\u00ADstra", "MARIEKE\u00A0HOFSTRA", "Marieke\nHofstra"]) expect(m(t), t).toBe(true);
    for (const t of ["Annemarieke Hofstra", "Marieke Hofstras", "Marieke van Hofstra"]) expect(m(t), t).toBe(false);
    expect(a("marieke.hofstra@\nbergtex.test")).toBe(true);
    expect(a("annemarieke.hofstra@bergtex.test")).toBe(false);
    // A long page that nearly says it, over and over, is read in no time.
    const t0 = Date.now(); m("M a r i e k e H o f s t r ".repeat(20_000)); m(`${"- ".repeat(100_000)}x`);
    expect(Date.now() - t0).toBeLessThan(5_000);
  });
});
