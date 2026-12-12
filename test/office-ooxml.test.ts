// Purser Office as Word, Excel and PowerPoint (appliance/workstation/src/office/ooxml.ts): real packages (a zip whose
// parts read back), every text escaped, no macro, no external link, no embedded object; a formula only when Purser's
// engine read it, with its value cached; the same file gives the same bytes; a kind is written only as its own format.
import { describe, expect, it } from "vitest";
import { inflateRawSync } from "node:zlib";
import { docx, pptx, x, xlsx, zip } from "../appliance/workstation/src/office/ooxml.js";
import { exportFile } from "../appliance/workstation/src/office/store.js";

/** The parts of a zip, read from its central directory. */
function unzip(b: Buffer): Map<string, string> {
  const out = new Map<string, string>(); let eocd = b.length - 22;
  while (eocd >= 0 && b.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  let p = b.readUInt32LE(eocd + 16); const n = b.readUInt16LE(eocd + 10);
  for (let i = 0; i < n; i++) {
    expect(b.readUInt32LE(p)).toBe(0x02014b50);
    const size = b.readUInt32LE(p + 20), nl = b.readUInt16LE(p + 28), el = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32), off = b.readUInt32LE(p + 42), name = b.subarray(p + 46, p + 46 + nl).toString();
    const ln = b.readUInt16LE(off + 26), le = b.readUInt16LE(off + 28), data = b.subarray(off + 30 + ln + le, off + 30 + ln + le + size);
    out.set(name, inflateRawSync(data).toString("utf8")); p += 46 + nl + el + cl;
  }
  return out;
}
const NO_ACTIVE = /vbaProject|macroEnabled|TargetMode="External"|oleObject|activeX|<w:instrText|HYPERLINK/i;

describe("Office as Word, Excel and PowerPoint", () => {
  it("a zip whose parts read back as written", () => {
    const parts = unzip(zip([{ name: "a.txt", data: "hello" }, { name: "b/c.xml", data: "<x/>" }]));
    expect([...parts]).toEqual([["a.txt", "hello"], ["b/c.xml", "<x/>"]]);
  });
  it("a doc as .docx: headings, lists, a table, text escaped; no link, no macro, no control character", () => {
    const p = unzip(docx("<script>&", "# Head\n- [x] done\n**bold** [site](https://evil.example)\n\u0001\n| A | B |\n|---|---|\n| 1 | 2 |"));
    const d = p.get("word/document.xml")!;
    expect([...p.keys()]).toEqual(expect.arrayContaining(["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml"]));
    expect(d).toContain("&lt;script&gt;&amp;"); expect(d).not.toContain("<script");
    expect(d).toContain('<w:pStyle w:val="Heading1"/>'); expect(d).toContain("☑ done"); expect(d).toContain("<w:b/>");
    expect(d).toContain("site (https://evil.example)"); expect(d).toContain("<w:tbl>");
    expect(d).not.toContain("\u0001");
    for (const v of p.values()) expect(v).not.toMatch(NO_ACTIVE);
  });
  it("a sheet as .xlsx: numbers as numbers, a read formula with its cached value, an unreadable one as text", () => {
    const p = unzip(xlsx("Q/4: [plan]", { A1: "Item", B1: "Count", A2: "a", B2: "3", A3: "b", B3: "4", B4: "=SUM(B2:B3)", B5: "=NOPE(", A6: "<b>" }));
    const s = p.get("xl/worksheets/sheet1.xml")!;
    expect(s).toContain('<c r="B2"><v>3</v></c>');
    expect(s).toContain('<c r="B4"><f>SUM(B2:B3)</f><v>7</v></c>');
    expect(s).toMatch(/<c r="B5" t="inlineStr"[^>]*><is><t xml:space="preserve">=NOPE\(<\/t>/);
    expect(s).toContain("&lt;b&gt;");
    expect(p.get("xl/workbook.xml")).toContain('name="Q 4   plan"');
    for (const v of p.values()) expect(v).not.toMatch(NO_ACTIVE);
  });
  it("a deck as .pptx: one slide part per slide, numbered; the same deck writes the same bytes", () => {
    const deck = [{ title: "One", body: "- a\n- b" }, { title: "Two", body: "x", layout: "title" }];
    const b = pptx("Deck", "purser", deck), p = unzip(b);
    expect(p.has("ppt/slides/slide2.xml")).toBe(true); expect(p.has("ppt/slides/slide3.xml")).toBe(false);
    expect(p.get("ppt/slides/slide1.xml")).toContain("<a:t>• a</a:t>"); expect(p.get("ppt/slides/slide2.xml")).toContain("<a:t>2 / 2</a:t>");
    expect(pptx("Deck", "purser", deck).equals(b)).toBe(true);
    for (const v of p.values()) expect(v).not.toMatch(NO_ACTIVE);
  });
  it("a kind only as its own format, as base64", () => {
    const doc = { kind: "doc" as const, id: "doc-abc123", title: "Memo", updated: "2026-12-12T08:00:00Z", body: "hi" };
    const e = exportFile(doc, "docx");
    expect(e).toMatchObject({ filename: "Memo.docx", encoding: "base64" });
    expect(Buffer.from(e.content, "base64").readUInt32LE(0)).toBe(0x04034b50);
    expect(() => exportFile(doc, "xlsx")).toThrow(/not written as \.xlsx/);
    expect(x("a\u0000b<")).toBe("ab&lt;");
  });
});
