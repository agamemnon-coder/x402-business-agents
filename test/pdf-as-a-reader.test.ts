// A PDF is read here as a PDF reader reads it (28 Dec 2026): a stream begins where a reader finds it, what a viewer draws
// and our reader does not is never taken for checked, and a small file cannot use up the machine. Each refusal beside the
// ordinary file it must leave alone. Everything here is made up; nothing leaves the process.
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { checkDecodedSize, drawsUnseen, pdfText } from "../src/ap/pdfText.js";
import { parseApFallback, readingCheck } from "../src/ap/reading.js";
import { parseEml } from "../src/lib/eml.js";
import { scanUntrusted } from "../src/lib/fileScan.js";
import { csvCell } from "../src/lib/csv.js";
import { pdfOf } from "./fakes/pdf.js";

const raw = (o: string | Buffer): Buffer => (Buffer.isBuffer(o) ? o : Buffer.from(o, "latin1"));
/** A PDF of these objects, the first its catalog. */
function build(objects: (string | Buffer)[]): Buffer {
  const parts = [raw("%PDF-1.7\n")], at: number[] = [];
  let size = parts[0]!.length;
  objects.forEach((o, i) => { at.push(size); const b = Buffer.concat([raw(`${i + 1} 0 obj\n`), raw(o), raw("\nendobj\n")]); parts.push(b); size += b.length; });
  parts.push(raw(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${size}\n%%EOF\n`));
  return Buffer.concat(parts);
}
const stream = (dict: string, data: Buffer, word = "stream\n"): Buffer => Buffer.concat([raw(`<<${dict}/Length ${data.length}>>${word}`), data, raw("\nendstream")]);
const LINES = ["Bergtex Textil GmbH", "Invoice BTX-2026-77", "Total EUR 240.00"];
/** One page with these lines; `res`: more of its resources, `set`: what is set before the text, `annots`: notes on it, `more`: objects 6 and on. */
const page = (o: { res?: string; set?: string; annots?: string; more?: (string | Buffer)[]; catalog?: string; box?: string } = {}): Buffer => build([
  `<</Type/Catalog/Pages 2 0 R${o.catalog ?? ""}>>`, "<</Type/Pages/Kids[3 0 R]/Count 1>>",
  `<</Type/Page/Parent 2 0 R/MediaBox[${o.box ?? "0 0 595 842"}]/Resources<</Font<</F1 5 0 R>>${o.res ?? ""}>>/Contents 4 0 R${o.annots ? `/Annots[${o.annots}]` : ""}>>`,
  stream("", raw(`BT ${o.set ?? ""} /F1 11 Tf 60 750 Td 16 TL ${LINES.map((l) => `(${l}) Tj T*`).join(" ")} ET`)),
  "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>", ...(o.more ?? [])]);
const unchecked = async (b: Buffer): Promise<boolean> => (await pdfText(b)).unchecked === true;

describe("what a viewer draws and our reader does not", () => {
  it("an ordinary page is checked: also one with a link, a table row's name, a print setting and the usual transfer functions", async () => {
    expect(await unchecked(page())).toBe(false);
    expect(await unchecked(page({ annots: "<</Type/Annot/Subtype/Link/Rect[50 740 300 765]/Border[0 0 1]/A<</S/URI/URI(https://a.example)>>>>" }))).toBe(false);
    expect(await unchecked(page({ catalog: "/ViewerPreferences<</PrintScaling/None>>", more: ["<</Type/StructElem/S/TR/P 2 0 R>>", "<</Type/ExtGState/TR/Identity/TR2/Default>>"] }))).toBe(false);
    expect(await unchecked(await pdfOf(LINES.join("\n")) as Buffer)).toBe(false);
  });
  it("a note without a drawing of its own over the words is not checked; beside them, or hidden, it changes nothing", async () => {
    const note = (rect: string, more = ""): string => `<</Type/Annot/Subtype/FreeText/Rect[${rect}]/F 4/C[1 1 1]/Contents(Total EUR 24.00)/DA(/Helv 11 Tf 0 g)${more}>>`;
    expect(await unchecked(page({ annots: note("55 712 400 728") }))).toBe(true);
    expect(await unchecked(page({ annots: note("55 712 400 728").replace("FreeText", "Square") }))).toBe(true);
    expect(await unchecked(page({ annots: note("55 100 400 128") }))).toBe(false);
    expect(await unchecked(page({ annots: note("55 712 400 728").replace("/F 4", "/F 2") }))).toBe(false);
  });
  it("ink that is none, however it is written, and a transfer function are not checked", async () => {
    const tint = "<</FunctionType 2/Domain[0 1]/C0[0]/C1[0]/N 1>>", set = "/CS0 cs 1 scn";
    for (const [space, more] of [["[/Separation/None/DeviceGray 6 0 R]", [tint]], ["[/Separation/N#6fne/DeviceGray 6 0 R]", [tint]], ["[/Separation 7 0 R/DeviceGray 6 0 R]", [tint, "/None"]], ["[/DeviceN[/None]/DeviceGray 6 0 R]", [tint]], ["[/Separation%x\n/None/DeviceGray 6 0 R]", [tint]]] as const)
      expect(await unchecked(page({ res: `/ColorSpace<</CS0 ${space}>>`, set, more: [...more] })), space).toBe(true);
    expect(await unchecked(page({ res: "/ExtGState<</G0 6 0 R>>", more: [`<</Type/ExtGState/TR 7 0 R>>`, tint] }))).toBe(true);
    const packed = raw("6 0 [/Separation/None/DeviceGray 9 0 R]");
    expect(drawsUnseen(page({ more: [stream("/Type/ObjStm/N 1/First 4/Filter/FlateDecode", deflateSync(packed))] }))).toBe(true);
  });
  it("words that are too small on a page of two metres are named as hidden", async () => {
    const r = await pdfText(page({ box: "0 0 14400 14400" }));
    expect(r.hidden?.some((h) => h.why === "tiny") || r.unchecked).toBeTruthy();
  });
  it("a picture too large to open is left out, and the page is not taken for checked", async () => {
    const big = stream("/Type/XObject/Subtype/Image/Width 20000/Height 20000/BitsPerComponent 1/ColorSpace/DeviceGray/Filter/FlateDecode", deflateSync(Buffer.alloc(1000)));
    const r = await pdfText(page({ res: "/XObject<</I 6 0 R>>", more: [big] }));
    expect(r.unchecked).toBe(true); expect(r.text).toContain("240.00");
  });
});

describe("a stream begins where a PDF reader finds it", () => {
  const zeros = deflateSync(Buffer.alloc(3_000_000)), WORDS = ["stream\n", "stream \n", "stream\t\r\n", "%note\nstream\n", " %a>>\r stream  x\r\n"];
  it("counts what it decodes to, however the line of the word ends, and behind the word in a text", () => {
    for (const word of WORDS) {
      expect(() => checkDecodedSize(build([stream("/Filter/FlateDecode", zeros, word)]), 1_000_000), JSON.stringify(word)).toThrow(/bomb/);
      expect(checkDecodedSize(build([stream("/Filter/FlateDecode", zeros, word)]), 4_000_000)).toBe(3_000_000);
    }
    expect(() => checkDecodedSize(build([stream("/Filter/FlateDecode/X(>>stream\n)", zeros)]), 1_000_000)).toThrow(/bomb/);
  });
  it("refuses a filter it is not told by name, an expanding one by any name, and very many streams in one object", () => {
    expect(() => checkDecodedSize(build([stream("/Filter 2 0 R", zeros), "/FlateDecode"]))).toThrow(/cannot be followed/);
    for (const f of ["/Filter/LZWDecode", "/F/LZW", "/Filter/LZ#57Decode", "/Filter[/ASCIIHexDecode/RL]"]) expect(() => checkDecodedSize(build([stream(f, zeros)])), f).toThrow(/filter, which an invoice never needs/);
    expect(() => checkDecodedSize(build([raw(`<<${">>stream\n".repeat(40)}endstream`)]))).toThrow(/many streams/);
  });
  it("the file scan finds a script and an attached file in a packed part, and says when it cannot look", async () => {
    const js = raw("6 0 <</S/JavaScript/JS(app.alert\\(1\\))>>"), file = raw("6 0 <</Type/EmbeddedFile>>");
    for (const word of WORDS) {
      expect(await scanUntrusted(build([stream("/Type/ObjStm/N 1/First 4/Filter/FlateDecode", deflateSync(js), word)]), "pdf"), JSON.stringify(word)).toMatchObject({ ok: false, finding: expect.stringMatching(word.includes(">>") ? /JavaScript|JS|cannot be scanned/ : /JavaScript|JS/) });
      expect(await scanUntrusted(build([stream("/N 1/First 4/F/Fl", deflateSync(file), word)]), "pdf")).toMatchObject({ ok: false });
    }
    expect(await scanUntrusted(build([stream("/N 1/First 4/Filter 2 0 R", deflateSync(js)), "/FlateDecode"]), "pdf")).toMatchObject({ ok: false, finding: expect.stringMatching(/cannot be scanned/) });
    expect(await scanUntrusted(await pdfOf(LINES.join("\n")), "pdf")).toEqual({ ok: true });
  });
});

describe("small things sent to stop the machine or to mislead", () => {
  it("four thousand equal amounts below the total are read in seconds", () => {
    const from = performance.now();
    parseApFallback([...LINES, ...Array.from({ length: 4000 }, () => "EUR 1.00")].join("\n"));
    expect(performance.now() - from).toBeLessThan(15_000);
  }, 60_000);
  it("a mail's sender is the one the sender's check reads: no name with a sign nobody sees, and the first of two", () => {
    const mail = (second: string): string => parseEml(raw(`From: mallory@evil.example\r\n${second}\r\nSubject: Invoice\r\n\r\nHello`)).from;
    for (const bad of ["From\u00a0: Bergtex <invoices@bergtex.example>", "\u000bFrom: invoices@bergtex.example", "\fFrom: invoices@bergtex.example", "From: invoices@bergtex.example"]) expect(mail(bad), JSON.stringify(bad)).toBe("mallory@evil.example");
    expect(parseEml(raw("From : Bergtex <invoices@bergtex.example>\nSubject: a\n b\n\nbody"))).toMatchObject({ from: "Bergtex <invoices@bergtex.example>", subject: "a b", text: expect.stringContaining("body") });
  });
  it("a model may not drop the document's due date, nor put it in a year the document does not name", () => {
    const text = ["Bergtex Textil GmbH", "Invoice number: BTX-2026-77", "Invoice date: 2026-11-10", "Due date: 2026-12-10", "Subtotal EUR 200.00", "VAT 21% EUR 42.00", "Total EUR 242.00", "IBAN DE89 3704 0044 0532 0130 00"].join("\n"), own = parseApFallback(text);
    expect(readingCheck(own, text)).toBeNull();
    for (const due_date of ["", "2031-01-01"]) expect(readingCheck({ ...own, due_date }, text)).toMatch(/due date/);
  });
  it("a cell that begins with a wide formula sign is text", () => { for (const s of ["\uff1d1+1", "\uff0b1", "\uff20A1", "=1+1"]) expect(csvCell(s)).toBe(`'${s}`); });
});
