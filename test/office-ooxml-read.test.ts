// Purser Office opening Word, Excel and PowerPoint files (appliance/workstation/src/office/ooxmlRead.ts, X-591-126):
// Purser's own .docx, .xlsx and .pptx read back as they were written, and files from elsewhere read as text only, within
// bounds. Refusals: a zip bomb (a part that inflates past its declared size, or declares too much), an encrypted part,
// a part named to leave the package, a damaged CRC, an XML part with a DOCTYPE or entity, a file with macros, a file
// whose main part is not its extension's; and a formula Purser's engine does not read, or a text that starts with "=",
// never becomes a formula. Nothing is fetched: an external link is not followed.
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { docx, pptx, xlsx, zip } from "../appliance/workstation/src/office/ooxml.js";
import { decodeXml, OfficeReadRefused, readDocx, readPptx, readXlsx, scanXml, zipEntries } from "../appliance/workstation/src/office/ooxmlRead.js";
import { officeStore } from "../appliance/workstation/src/office/store.js";
import { UPLOAD_CALLS } from "../appliance/workstation/src/desk.js";

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const RELS = (...r: string[]) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${r.join("")}</Relationships>`;
const REL = (id: string, type: string, target: string, external = false) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"${external ? ' TargetMode="External"' : ""}/>`;
const DOC_CT = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

/** A minimal .docx package around a document.xml body (and any extra parts). */
function wordPackage(body: string, o: { contentType?: string; extra?: { name: string; data: string | Buffer }[] } = {}): Buffer {
  return zip([
    { name: "[Content_Types].xml", data: `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${o.contentType ?? DOC_CT}"/></Types>` },
    { name: "_rels/.rels", data: RELS(REL("rId1", "officeDocument", "word/document.xml")) },
    { name: "word/document.xml", data: `${HEAD}<w:document ${W}><w:body>${body}</w:body></w:document>` },
    ...(o.extra ?? []),
  ]);
}
const refused = (f: () => unknown, why: RegExp) => { expect(f).toThrow(OfficeReadRefused); expect(f).toThrow(why); };

describe("Purser's own files read back", () => {
  it("a .docx: headings, list items, bold, a table, its title", () => {
    const r = readDocx(docx("Board memo", "# Decision\n\n- first point\n- second point\n\n**Approve** the budget.\n\n| Item | Cost |\n|---|---|\n| Licence | 400 |"));
    expect(r.title).toBe("Board memo");
    expect(r.body).toContain("# Decision");
    expect(r.body).toContain("- first point\n\n- second point");
    expect(r.body).toContain("**Approve**");
    expect(r.body).toContain("| **Item** | **Cost** |\n|---|---|\n| Licence | 400 |");
    expect(r.notes).toEqual([]);
  });

  it("a .xlsx: numbers, text, and a formula Purser's engine reads", () => {
    const r = readXlsx(xlsx("Q4 plan", { A1: "Item", B1: "Count", A2: "a", B2: "3", A3: "b", B3: "4", B4: "=SUM(B2:B3)" }));
    expect(r.cells).toMatchObject({ A1: "Item", B1: "Count", A2: "a", B2: "3", B3: "4", B4: "=SUM(B2:B3)" });
    expect(r.title).toBe("Q4 plan");
  });

  it("a .pptx: each slide's title and lines, in order", () => {
    const r = readPptx(pptx("Pilot", "purser", [{ title: "Why", body: "- The point\n- The proof" }, { title: "Ask", body: "One signature" }]));
    expect(r.slides.map((s) => s.title)).toEqual(["Why", "Ask"]);
    expect(r.slides[0]!.body).toBe("- The point\n- The proof");
    expect(r.slides[1]!.body).toBe("One signature");
  });
});

describe("a file from elsewhere: text only", () => {
  it("leaves out deleted text, field codes and drawings; keeps a link's text; follows no external link", () => {
    const body = `<w:p><w:r><w:t>Kept </w:t></w:r><w:del><w:r><w:delText>deleted</w:delText></w:r></w:del><w:r><w:instrText>HYPERLINK "https://evil.example"</w:instrText></w:r><w:hyperlink><w:r><w:t>the site</w:t></w:r></w:hyperlink><w:r><w:drawing><w:t>inside a drawing</w:t></w:drawing></w:r></w:p>`;
    const r = readDocx(wordPackage(body, { extra: [{ name: "word/_rels/document.xml.rels", data: RELS(REL("rId9", "hyperlink", "https://evil.example", true)) }, { name: "word/vbaProject.bin", data: Buffer.from("macro") }] }));
    expect(r.body).toBe("Kept the site");
    expect(r.body).not.toMatch(/deleted|evil|drawing/);
    expect(r.notes).toContain("macros in the file were left out, never run");
  });

  it("keeps a formula only when Purser's engine reads it; else the saved value; a text starting with = stays text", () => {
    const sheet = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">`
      + `<c r="A1" t="s"><v>0</v></c><c r="B1"><f>WEBSERVICE("https://evil.example")</f><v>5</v></c><c r="C1" t="inlineStr"><is><t>=HYPERLINK("https://evil.example")</t></is></c>`
      + `<c r="D1"><f>1+1</f><v>2</v></c><c r="E1" t="b"><v>1</v></c><c r="AA1"><v>9</v></c></row></sheetData></worksheet>`;
    const r = readXlsx(zip([
      { name: "[Content_Types].xml", data: `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>` },
      { name: "_rels/.rels", data: RELS(REL("rId1", "officeDocument", "xl/workbook.xml")) },
      { name: "xl/workbook.xml", data: `${HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/><sheet name="More" sheetId="2" r:id="rId3"/></sheets></workbook>` },
      { name: "xl/_rels/workbook.xml.rels", data: RELS(REL("rId1", "worksheet", "worksheets/sheet1.xml"), REL("rId2", "sharedStrings", "sharedStrings.xml"), REL("rId3", "worksheet", "worksheets/sheet2.xml")) },
      { name: "xl/sharedStrings.xml", data: `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><r><t>Hello </t></r><r><t>world</t></r><rPh><t>ignored</t></rPh></si></sst>` },
      { name: "xl/worksheets/sheet1.xml", data: sheet },
      { name: "xl/worksheets/sheet2.xml", data: "<worksheet/>" },
    ]));
    expect(r.cells).toEqual({ A1: "Hello world", B1: "5", C1: "'=HYPERLINK(\"https://evil.example\")", D1: "=1+1", E1: "TRUE" });
    expect(r.title).toBe("Data");
    expect(r.notes).toEqual(expect.arrayContaining(["only the first of 2 worksheets was opened", "1 formula Purser's engine does not read kept as the value Excel saved", "1 cell outside A1:Z200 left out"]));
  });
});

describe("refused before anything is read", () => {
  it("not a zip, a zip64 or split package, or a damaged directory", () => {
    refused(() => readDocx(Buffer.from("hello, this is not a zip at all")), /not a zip/);
    const z = wordPackage("<w:p/>");
    const eocd = z.length - 22;
    const split = Buffer.from(z); split.writeUInt16LE(1, eocd + 4);
    refused(() => zipEntries(split), /several disks/);
    const big = Buffer.from(z); big.writeUInt32LE(0xffffffff, eocd + 16);
    refused(() => zipEntries(big), /zip64/);
  });

  it("a zip bomb: a part that inflates past the size it declares, or declares more than a part may hold", () => {
    const bomb = zip([{ name: "x", data: "0".repeat(2_000_000) }]);
    // Say it holds 100 bytes: inflating stops at 100 and the part is refused.
    const lie = Buffer.from(bomb);
    const cd = lie.readUInt32LE(lie.length - 22 + 16);
    lie.writeUInt32LE(100, 22); lie.writeUInt32LE(100, cd + 24);
    const pkg = wordPackage("<w:p/>", { extra: [] });
    expect(pkg.length).toBeGreaterThan(0);
    const z = zip([
      { name: "[Content_Types].xml", data: `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="${DOC_CT}"/></Types>` },
      { name: "_rels/.rels", data: RELS(REL("rId1", "officeDocument", "word/document.xml")) },
      { name: "word/document.xml", data: "0".repeat(2_000_000) },
    ]);
    const parts = zipEntries(z);
    const doc = parts.get("word/document.xml")!;
    const lied = Buffer.from(z);
    lied.writeUInt32LE(100, doc.offset + 22);
    const cdOff = lied.readUInt32LE(lied.length - 22 + 16);
    // the third central entry's uncompressed size
    let p = cdOff;
    for (let i = 0; i < 2; i++) p += 46 + lied.readUInt16LE(p + 28) + lied.readUInt16LE(p + 30) + lied.readUInt16LE(p + 32);
    lied.writeUInt32LE(100, p + 24);
    refused(() => readDocx(lied), /inflates to more than it says/);
    lied.writeUInt32LE(17 * 1024 * 1024, p + 24);
    refused(() => readDocx(lied), /larger than 16 MB/);
  });

  it("an encrypted part, a part named to leave the package, a part twice, a CRC that does not match", () => {
    const z = wordPackage("<w:p/>");
    const cdOff = z.readUInt32LE(z.length - 22 + 16);
    const enc = Buffer.from(z); enc.writeUInt16LE(enc.readUInt16LE(cdOff + 8) | 1, cdOff + 8);
    refused(() => zipEntries(enc), /encrypted/);
    refused(() => zipEntries(zip([{ name: "../evil.xml", data: "x" }])), /leave the package/);
    refused(() => zipEntries(zip([{ name: "a", data: "x" }, { name: "a", data: "y" }])), /twice/);
    const crc = Buffer.from(z);
    let p = cdOff;
    for (let i = 0; i < 2; i++) p += 46 + crc.readUInt16LE(p + 28) + crc.readUInt16LE(p + 30) + crc.readUInt16LE(p + 32);
    crc.writeUInt32LE((crc.readUInt32LE(p + 16) ^ 1) >>> 0, p + 16);
    refused(() => readDocx(crc), /size or CRC/);
  });

  it("an XML part with a DOCTYPE or an entity declaration (no external entity, no billion laughs)", () => {
    refused(() => scanXml('<!DOCTYPE x [<!ENTITY a "aaaa">]><x>&a;</x>'), /DOCTYPE or an entity/);
    refused(() => readDocx(zip([
      { name: "[Content_Types].xml", data: `<!DOCTYPE t SYSTEM "file:///etc/passwd"><Types/>` },
      { name: "_rels/.rels", data: RELS(REL("rId1", "officeDocument", "word/document.xml")) },
      { name: "word/document.xml", data: "<w:document/>" },
    ])), /DOCTYPE/);
    expect(decodeXml("&lt;b&gt; &amp; &#65;&#x42; &#0; &unknown;")).toBe("<b> & AB  &unknown;");
  });

  it("a file with macros, and a file whose main part is not its extension's", () => {
    refused(() => readDocx(wordPackage("<w:p/>", { contentType: "application/vnd.ms-word.document.macroEnabled.main+xml" })), /a file with macros is not opened/);
    refused(() => readDocx(xlsx("Sheet", { A1: "x" })), /not a \.docx/);
    refused(() => readXlsx(docx("Doc", "x")), /not a \.xlsx/);
  });
});

describe("opening into Purser Office", () => {
  it("makes a new doc, sheet or slides from the file; refuses another extension and a file with macros", () => {
    const store = officeStore({ dir: null, now: () => new Date("2026-12-12T09:00:00Z") });
    const d = store.import({ name: "memo.docx", data: docx("Memo", "# Memo\n\nText.").toString("base64") });
    expect(d.file).toMatchObject({ kind: "doc", title: "Memo" });
    expect(store.open({ id: d.file.id })).toMatchObject({ kind: "doc" });
    expect(store.import({ name: "plan.xlsx", data: xlsx("Plan", { A1: "1" }).toString("base64") }).file).toMatchObject({ kind: "sheet", cells: { A1: "1" } });
    expect(store.import({ name: "deck.pptx", data: pptx("Deck", "night", [{ title: "One", body: "x" }]).toString("base64") }).file).toMatchObject({ kind: "slides", slides: [{ title: "One", body: "x" }] });
    expect(() => store.import({ name: "memo.docm", data: "AAAA" })).toThrow(/\.docx, \.xlsx and \.pptx/);
    expect(() => store.import({ name: "memo.docx", data: "not base64!" })).toThrow();
    expect(() => store.import({ name: "memo.docx", data: Buffer.from("x").toString("base64") })).toThrow(OfficeReadRefused);
    expect(store.list()).toHaveLength(3);
  });

  it("takes the file through the larger upload route, like Files", () => {
    expect(UPLOAD_CALLS).toContain("office.import");
    expect(deflateRawSync(Buffer.from("x")).length).toBeGreaterThan(0);
  });
});
