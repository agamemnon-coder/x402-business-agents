// A PDF is read here as a PDF reader reads it (28 Dec 2026): a stream begins where a reader finds it, what a viewer draws
// and our reader does not is never taken for checked, and a small file cannot use up the machine. Each refusal beside the
// ordinary file it must leave alone. Everything here is made up; nothing leaves the process.
import { deflateSync } from "node:zlib";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { carriesFile, checkDecodedSize, drawsUnseen, lettersUnknown, pdfText } from "../src/ap/pdfText.js";
import { parseApFallback, readingCheck, totalAmbiguity } from "../src/ap/reading.js";
import { parseEml } from "../src/lib/eml.js";
import { fromAddressOf } from "../src/lib/mailAuth.js";
import { scanUntrusted } from "../src/lib/fileScan.js";
import { LONGEST_DICT, lineOrNote } from "../src/lib/pdfStreams.js";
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
  it("a browser's and a drawing program's ordinary page is checked: \"no mask\", a list without signs, a border and a line's end that are none", async () => {
    // As Chrome prints a box with a shadow: a mask for the shadow, a state that ends it, the shadow a small picture.
    const shadow = [stream("/Type/XObject/Subtype/Form/BBox[0 0 595 842]/Group<</S/Transparency/CS/DeviceGray/I true>>/Resources<</XObject<</X9 7 0 R>>>>", raw("q 400 0 0 20 55 640 cm /X9 Do Q")),
      stream("/Type /XObject\n/Subtype /Image\n/Width 40\n/Height 2\n/ColorSpace /DeviceGray\n/BitsPerComponent 8\n/Filter /FlateDecode\n", deflateSync(Buffer.alloc(80, 0x99))), "<</Type /ExtGState\n/SMask <</Type /Mask\n/S /Luminosity\n/G 6 0 R>>>>", "<</Type /ExtGState\n/SMask /None>>"];
    expect(await unchecked(page({ res: "/ExtGState<</G8 8 0 R/G9 9 0 R>>", set: "/G9 gs", more: shadow }))).toBe(false);
    expect(await unchecked(page({ res: "/ExtGState<</GS0<</AIS false/BM/Normal/CA 1.0/OP false/OPM 1/SA true/SMask/None/Type/ExtGState/ca 1.0/op false>>>>", set: "/GS0 gs" }))).toBe(false);
    for (const plain of ["<</O/List/ListNumbering/None>>", "<</O/Layout/TextDecorationType/None/BorderStyle[/None/None/Solid/None]>>", "<</Type/Annot/Subtype/Line/LE[/None/OpenArrow]>>", "<</Type/Annot/Subtype/Line/LE/None/X(100% (all) of it)>>", "<</PrintScaling%x\n/None/Duplex /None>>"]) expect(await unchecked(page({ more: [plain] })), plain).toBe(false);
    expect(drawsUnseen(page({ more: [stream("/Type/ObjStm/N 2/First 9/Filter/FlateDecode", deflateSync(raw("6 0 7 14 <</SMask/None>><</LE/None>>")))] }))).toBe(false);
  });
  it("ink that is none is not checked, wherever in the file it is written", () => {
    const tint = "<</FunctionType 2/Domain[0 1]/C0[0]/C1[0]/N 1>>", ink = "[/Separation/None/DeviceGray 6 0 R]";
    for (const key of ["/S", "/LE", "/SMask", "/BorderStyle", "/PrintScaling"]) expect(drawsUnseen(page({ res: `/ColorSpace<<${key} ${ink}>>`, more: [tint] })), key).toBe(true);
    for (const res of [`/X(%)/ColorSpace<</CS0 ${ink}>>`, `/X(a\\)%)/ColorSpace<</CS0 ${ink}>>`, `/X(<</LE)/ColorSpace<</CS0 ${ink}>>`, `/ColorSpace<</LE ${ink}/LE/None>>`]) expect(drawsUnseen(page({ res, more: [tint] })), res).toBe(true);
    for (const before of ["%>>stream \n", "(", "<</LE ", "<</SMask/None>>(<</LE "]) expect(drawsUnseen(page({ res: "/ColorSpace<</CS0 7 0 R>>", more: [tint, `${before}\nendobj\n7 0 obj\n${ink}`] })), before).toBe(true);
    for (const packed of [`6 0 ${ink}`, "6 8 <</SMask/None/SMask  /None", `6 7 <</LE ${ink}`]) expect(drawsUnseen(page({ more: [stream("/Type/ObjStm/N 1/First 4/Filter/FlateDecode", deflateSync(raw(packed)))] })), packed).toBe(true);
    for (const tr of ["/TR%x\n7 0 R", "/TR[/Identity 7 0 R]", "/TR2<</FunctionType 2>>"]) expect(drawsUnseen(page({ more: [`<<${tr}>>`] })), tr).toBe(true);
    for (const tr of ["/TR/Identity", "/TR2 /Default", "/TR[/Identity/Identity /Identity/Identity]"]) expect(drawsUnseen(page({ more: [`<<${tr}>>`] })), tr).toBe(false);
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
    expect(() => checkDecodedSize(build([stream("/Filter/FlateDecode/X(>>stream\n)", zeros)]), 1_000_000)).toThrow(/bomb|cannot be followed/);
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

describe("a dictionary is read past the texts and notes in it", () => {
  const js = deflateSync(raw("6 0 <</S/JavaScript/JS(app.alert\\(1\\))>>")), PACKED = "/Type/ObjStm/N 1/First 4/Filter/FlateDecode", zeros = deflateSync(Buffer.alloc(3_000_000));
  it("the file scan reads the whole dictionary, and leaves an ordinary one with texts in it alone", async () => {
    for (const more of ["", "/X(<<)/A 1", "%<<\n/A 1", "/X(a obj <<)/A 1", "/X(\\) <<)/A 1"]) expect(await scanUntrusted(build([stream(PACKED + more, js)]), "pdf"), more).toMatchObject({ ok: false, finding: expect.stringMatching(/JavaScript|JS/) });
    expect(await scanUntrusted(build([stream("/X(100% (net))%<<\n/Y<</Z 1>>", raw("plain words"))]), "pdf")).toEqual({ ok: true });
  });
  it("so does the size check", () => {
    expect(() => checkDecodedSize(build([stream("/X(%)/Filter/LZWDecode", zeros)]))).toThrow(/never needs/);
    expect(() => checkDecodedSize(build([stream("/X(%)/Filter[/ASCIIHexDecode/FlateDecode]", raw(zeros.toString("hex")))]), 1_000_000)).toThrow(/bomb/);
    expect(() => checkDecodedSize(build([stream("/Filter/LZWDecode/X(a obj )/A 1", zeros)]))).toThrow(/cannot be followed/);
    // Too far between the two to be followed: refused, never passed by.
    for (const gap of [" ".repeat(70_000), `%${"x".repeat(70_000)}\n`, "%\n".repeat(1_100)]) expect(() => checkDecodedSize(build([stream("/Filter/FlateDecode", zeros, `${gap}stream\n`)]))).toThrow(/than can be followed/);
    expect(checkDecodedSize(build([stream("/X(100% \\(net\\))/Filter/FlateDecode", zeros)]))).toBe(3_000_000);
  });
  it("a damaged part counts for what a reader gets from it", () => {
    const wrong = Buffer.from(zeros); wrong[wrong.length - 1]! ^= 1;
    const torn = Buffer.concat([zeros.subarray(0, zeros.length - 12), Buffer.alloc(20, 255)]), three = (z: Buffer) => build([1, 2, 3].map(() => stream("/Filter/FlateDecode", z)));
    for (const z of [zeros, wrong, torn]) { expect(() => checkDecodedSize(three(z), 7_000_000)).toThrow(/bomb/); expect(checkDecodedSize(three(z), 10_000_000)).toBeGreaterThan(8_500_000); }
  });
});

describe("small things sent to stop the machine or to mislead", () => {
  const file = (unit: string, size: number, tail = "", head = "") => Buffer.concat([raw(`%PDF-1.4\n${head}`), Buffer.alloc(size, unit, "latin1"), raw(`${tail}\n%%EOF`)]);
  const each = (n: number, dict: string) => Array.from({ length: n }, (_, i) => `${i + 1} 0 obj<<${dict}>>stream\n`).join("");
  /** Everything that looks at a PDF before, or outside, the reader that can be stopped; each a moment (minutes, before), on a busy machine too. */
  const quick = async (b: Buffer, what: string): Promise<void> => {
    for (const [name, look] of [["scan", () => scanUntrusted(b, "pdf")], ["size", () => checkDecodedSize(b)], ["drawing", () => drawsUnseen(b)], ["letters", () => lettersUnknown(b)], ["file", () => carriesFile(b)]] as const) {
      const from = process.cpuUsage(); try { await look(); } catch { /* refused */ } expect(process.cpuUsage(from).user / 1000, `${what}: ${name}`).toBeLessThan(9_000);
    }
  };
  it("the end of the line before a word is found in blocks where it was found sign by sign", () => {
    const slow = (b: Uint8Array, j: number, i: number): number => { let c = j; while (c > 0 && b[c] !== 37 && b[c] !== 10 && b[c] !== 13 && i - c <= LONGEST_DICT) c--; return c; };
    const same = (b: Uint8Array, i: number): void => { for (const j of [i - 1, i - 2, i - 70]) if (j >= 0 && j < b.length) expect(lineOrNote(b, j, Math.max(0, i - LONGEST_DICT - 1)), `${i} ${j}`).toBe(slow(b, j, i)); };
    fc.assert(fc.property(fc.array(fc.constantFrom(37, 10, 13, 32, 65, 65, 65, 65, 65, 65), { maxLength: 400 }), (a) => { const b = Uint8Array.from(a); for (let i = 1; i <= b.length; i += 7) same(b, i); }), { numRuns: 200 });
    // One such sign at, just before and just past the longest distance, at each edge of a block, and none at all.
    const size = LONGEST_DICT + 300;
    for (const sign of [37, 10, 13]) for (const at of [0, 1, 297, 298, 299, 300, 301, size - 65, size - 64, size - 63, size - 193, size - 192, size - 2, size - 1]) { const b = new Uint8Array(size).fill(65); b[at] = sign; same(b, size); }
    same(new Uint8Array(size).fill(65), size); same(new Uint8Array(100).fill(65), 100);
  });
  it("looking at a file costs in proportion to its size", async () => {
    await quick(raw(`%PDF-1.4\n${`${"<<".repeat(2900)}${"/a".repeat(16_000)}${">>stream\n".repeat(2900)}`.repeat(6)}endstream`), "nested dictionaries");
    for (const [filter, sign] of [["/A85", "w"], ["/AHx", "zz "], ["/Fl", "w"]] as const) await quick(file(sign, 3_000_000, "endstream", each(5000, `/Filter${filter}`)), filter);
    await quick(file("stream ", 1_000_000), "the word alone"); await quick(file("/TR%", 1_000_000), "a key before a note"); await quick(file("(", 2_000_000), "texts that never end");
    expect(() => checkDecodedSize(file("w", 3_000_000, "endstream", each(5000, "/Filter/A85")))).toThrow(/far more to read/); expect(() => checkDecodedSize(file("zz ", 3_000_000, "endstream", each(5000, "/Filter/AHx")))).toThrow(/far more to read/);
  }, 120_000);
  it("and in proportion to what it unpacks to, in time and in memory", async () => {
    for (const unit of ["<<", "<</SMask/None>>"]) { const b = page({ more: [stream("/Type/ObjStm/N 1/First 0/Filter/FlateDecode", deflateSync(Buffer.alloc(20_000_000, unit)))] }), was = process.memoryUsage().rss; await quick(b, unit); expect(process.memoryUsage().rss - was).toBeLessThan(700_000_000); }
    await quick(build([stream("/Filter/FlateDecode", deflateSync(Buffer.concat([Buffer.alloc(100_001, " "), Buffer.alloc(6_000_000, "BT ")])))]), "words that are not shown");
    const parts = [raw("%PDF-1.4\n1 0 obj<</Filter/Fl>>stream\n\x78\x9c")];
    for (let i = 2; i <= 800; i++) { const h = raw(`\n${i} 0 obj<</Filter/Fl>>stream\n\x78\x9c`), l = Buffer.alloc(5); l.writeUInt16LE(h.length, 1); l.writeUInt16LE(h.length ^ 0xffff, 3); parts.push(l, h); }
    const empty = Buffer.concat([...parts, Buffer.alloc(3_000_000, Buffer.from([0, 0, 0, 255, 255])), raw("\nendstream")]);
    await quick(empty, "empty blocks"); expect(() => checkDecodedSize(empty)).toThrow(/far more to read/);
  }, 120_000);
  it("a mail's header is read at once, however long a line of it is", () => {
    const from = performance.now(), m = parseEml(raw(`From: a@bergtex.example\r\nX${" ".repeat(200_000)}y: 1\r\nSubject : Invoice\r\n\r\nHello`));
    expect(m).toMatchObject({ from: "a@bergtex.example", subject: "Invoice" }); expect(performance.now() - from).toBeLessThan(2_000);
  });
  it("the sender shown is the one the sender's check judged, whatever other line a mail has", () => {
    const real = "From: mallory@evil.example", odd = ["From: ap@bergtex.example\r", "From: ap@bergtex.example\rX: y", "From: Bergtex\r <ap@bergtex.example>"];
    for (const o of odd) for (const two of [[o, real], [real, o]]) { const b = raw(`${two.join("\r\n")}\r\nSubject: Invoice\r\n\r\nHello`); expect(parseEml(b).from, JSON.stringify(two)).toBe("mallory@evil.example"); expect(fromAddressOf(b)).toBe("mallory@evil.example"); }
  });
  it("a thousand equal amounts below the total are read in seconds", () => {
    const from = performance.now();
    totalAmbiguity(["Bergtex Textil GmbH", "Total EUR 99999.00", ...Array.from({ length: 1000 }, () => "EUR 1.00")].join("\n"));
    expect(performance.now() - from).toBeLessThan(5_000);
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
