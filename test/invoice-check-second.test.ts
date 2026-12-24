// The free invoice check after a second review (24 Dec 2026): which ordinary files it turned away, where its words
// promised more than it looked at, and which sentences it read wrong. Each case failed before its repair. No network.
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import * as pdfjs from "unpdf/pdfjs";
import { checkInvoice, compareInvoices, type Finding } from "../src/check/check.js";
import { factsOf } from "../src/check/facts.js";
import { TooBig, checkBudget } from "../src/check/pdfBudget.js";
import { readFile, type Paper, type PdfJs } from "../src/check/read.js";
import { CHECK_TEXT } from "../src/redesign/invoiceCheckText.js";
import { findingWords } from "../src/check/findingWords.js";
import { LT_IBAN, NL_IBAN, NL_IBAN_2, drawInvoice, pdfWith, type Sample } from "./fakes/checkSamples.js";

const TODAY = "2026-12-24";
const read = (b: Uint8Array) => readFile(new Uint8Array(b), () => Promise.resolve(pdfjs as unknown as PdfJs));
const look = (p: Paper) => checkInvoice({ ...p, lang: "en", today: TODAY });
const codes = (f: Finding[]) => f.map((x) => x.code);
const text = (lines: string[]) => codes(checkInvoice({ lines, facts: factsOf(lines), lang: "en", today: TODAY }));
const sample = (o: { pay?: string[]; block?: string[]; extra?: string[] } = {}) => ["Voorbeeld Drukwerk B.V.", "KvK 12345678  Btw-nummer NL123456782B01", "", "Factuurnummer: 2026-0412", "Factuurdatum: 1 december 2026", "Vervaldatum: 31 december 2026", "", "Folders A5  € 500,00", "",
  ...(o.block ?? ["Subtotaal  € 500,00", "Btw 21%  € 105,00", "Totaal te betalen  € 605,00"]), "", ...(o.pay ?? [`Graag overmaken op ${NL_IBAN} t.n.v. Voorbeeld Drukwerk B.V.`]), ...(o.extra ?? [])];
const withOn = (on: (d: PDFKit.PDFDocument) => void, s: Sample = {}) => pdfWith((d) => { drawInvoice(d, s); on(d); });

describe("1. an ordinary PDF is not turned away", () => {
  const zip = deflateSync(Buffer.from("BT ET")).toString("latin1");
  const pdf = (objects: string) => Buffer.from(`%PDF-1.7\n${objects}\ntrailer\n`, "latin1");
  const stream = (dict: string) => `9 0 obj\n<< ${dict} /Length ${zip.length} /Filter /FlateDecode >>\nstream\n${zip}\nendstream\nendobj\n`;
  it.each(["5 0 obj\n<< /Type /Font /Subtype /CIDFontType2 /W 15 0 R /DW 1000 >>\nendobj\n", "5 0 obj\n<< /Font << /F 7 0 R /H 8 0 R >> >>\nendobj\n", "5 0 obj\n(a name with obj and /LZWDecode in it)\nendobj\n"])("%s", (before) => { expect(() => checkBudget(pdf(before + stream("")), 1000)).not.toThrow(); });
  it("the stream's own words still count, also behind a string that looks like the start of another object", () => {
    for (const d of ["/Subtype /Image /Width 15 0 R /Height 4", "/Subtype 8 0 R /W 15 0 R /H 4", "/Width 9000 0 R /Height 9000", "/Width 90000 /Height 90000", "/Filter 5 0 R", "/A (1 0 obj) /Filter /LZWDecode", "/LZWDecode /A (1 0 obj)", "/RunLengthDecode % 1 0 obj\n"]) expect(() => checkBudget(pdf(stream(d)), 1000), d).toThrow(TooBig);
  });
});

describe("2. no all-clear about what was not read", () => {
  it("two invoices in one PDF: said, and the amounts of the two are not mixed", async () => {
    for (const second of [{ no: "2026-0413", total: "705,00" }, { no: "2026-0413" }, { total: "705,00" }] as Sample[]) {
      const f = look(await read(await withOn((d) => { d.addPage(); drawInvoice(d, second); })));
      expect(codes(f), JSON.stringify(second)).toContain("several_invoices"); expect(f.find((x) => x.code === "several_invoices")?.ask).toBe(true); expect(codes(f)).not.toContain("sum");
    }
  });
  it("two on one page, as lines", () => { const l = [...sample(), "", ...sample({ block: ["Subtotaal  € 500,00", "Btw 21%  € 105,00", "Totaal te betalen  € 705,00"] }).map((x) => x.replace("0412", "0413"))]; expect(text(l)).toContain("several_invoices"); });
  it("one invoice over two pages, its number on both, is one; so is one that names an earlier invoice", async () => {
    expect(codes(look(await read(await withOn((d) => { d.addPage(); d.fontSize(10).text("Factuurnummer 2026-0412", 50, 50).text("Algemene voorwaarden", 50, 80); }))))).toEqual([]);
    expect(text(sample({ extra: ["Deze factuur vervangt factuurnummer: 2026-0399."] }))).not.toContain("several_invoices");
  });
  it("a page that is only a picture is said", async () => {
    const f = look(await read(await withOn((d) => { d.addPage(); d.image(png(), 0, 0, { width: 595, height: 842 }); })));
    expect(f.find((x) => x.code === "page_unread")).toMatchObject({ ask: true }); expect(f.find((x) => x.code === "page_unread")!.title).toContain("2");
    expect(codes(look(await read(await withOn((d) => { d.addPage(); }))))).toEqual([]);
  });
});

describe("3. nothing on the page tells a visitor to pay", () => {
  it("in no finding and no sentence of the page", () => {
    const v = new Proxy({}, { get: () => "X" }) as Record<string, string>;
    const all = [...Object.values(findingWords).flatMap((w) => [w(v).nl, w(v).en].map((x) => `${x.title} ${x.why} ${x.now}`)), JSON.stringify(CHECK_TEXT)].join("\n");
    expect(all).not.toMatch(/betaal er dan één|pay one of them|betaal daarna pas|only then pay/i);
    expect(findingWords.same_number(v).nl.now).toContain("vraag");
  });
});

function png(): Buffer { // A white picture of 40 x 8.
  const crc = (b: Buffer) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } return ~c >>> 0; };
  const chunk = (t: string, d: Buffer) => { const n = Buffer.alloc(4), e = Buffer.alloc(4), td = Buffer.concat([Buffer.from(t), d]); n.writeUInt32BE(d.length); e.writeUInt32BE(crc(td)); return Buffer.concat([n, td, e]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(40, 0); head.writeUInt32BE(8, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.from([0, ...Array.from({ length: 120 }, () => 255)]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: 8 }, () => row)))), chunk("IEND", Buffer.alloc(0))]);
}
describe("4. what lies over the text", () => {
  // The account line of the sample stands at y 364 to 376, its number from x 130 on.
  const over: Record<string, (d: PDFKit.PDFDocument) => void> = {
    "a thick white line": (d) => { d.lineWidth(16).moveTo(40, 370).lineTo(550, 370).stroke("#ffffff"); },
    "a white gradient": (d) => { const g = d.linearGradient(40, 0, 550, 0); g.stop(0, "#ffffff").stop(1, "#fefefe"); d.rect(40, 360, 510, 18).fill(g); },
    "a white box with lines on it": (d) => { d.rect(40, 360, 510, 18).fill("#ffffff"); d.lineWidth(1).moveTo(60, 364).lineTo(300, 374).stroke("#000000"); },
    "a picture over two digits": (d) => { const x = 50 + d.fontSize(10).widthOfString("Graag overmaken op NL91 ABNA 0417 1643 "); d.image(png(), x, 362, { width: d.widthOfString("00"), height: 14 }); },
  };
  it.each(Object.keys(over))("%s", async (k) => { const f = look(await read(await withOn(over[k]!))); expect(f.filter((x) => x.code === "picture_over" || x.code === "hidden_text").map((x) => x.ask), codes(f).join()).toContain(true); });
  it("one thing is one finding", async () => { const c = codes(look(await read(await withOn(over["a white box with lines on it"]!)))); expect(c.filter((x) => x === "picture_over" || x === "hidden_text")).toHaveLength(1); });
  const plain: Record<string, (d: PDFKit.PDFDocument) => void> = {
    "a frame around the page, drawn last": (d) => { d.lineWidth(2).rect(20, 20, 555, 800).stroke("#000000"); d.rect(20, 20, 555, 800).rect(24, 24, 547, 792).fill("#008888", "even-odd"); },
    "an underline": (d) => { d.lineWidth(1).moveTo(50, 377).lineTo(500, 377).stroke("#000000"); },
    "a thin line through the page": (d) => { d.lineWidth(0.5).moveTo(300, 20).lineTo(300, 820).stroke("#000000"); },
    "a see-through tint": (d) => { d.opacity(0.2).rect(40, 360, 510, 18).fill("#ffff00"); },
    "a picture cut to a small corner": (d) => { d.save(); d.rect(500, 20, 40, 20).clip(); d.image(png(), 0, 0, { width: 595, height: 842 }); d.restore(); },
  };
  it.each(Object.keys(plain))("ordinary: %s", async (k) => { expect(codes(look(await read(await withOn(plain[k]!))))).toEqual([]); });
  it.each(["Square", "Redact", "Text", "Stamp"])("a note of the kind %s", async (Subtype) => {
    const f = look(await read(await withOn((d) => { (d as unknown as { annotate(x: number, y: number, w: number, h: number, o: object): void }).annotate(50, 360, 300, 20, { Subtype, ...(Subtype === "Text" ? { Contents: new String("Let op") } : {}) }); })));
    expect(f.find((x) => x.code === "note")?.ask).toBe(true);
  });
  it("the page names what is left under what it cannot see", () => { expect(CHECK_TEXT.nl.blind.items.join(" ")).toMatch(/niet elke manier/); expect(CHECK_TEXT.en.blind.items.join(" ")).toMatch(/not every way/); });
  it("and that it misses sentences, marks ordinary ones, and does not check the VAT of each rate", () => { expect(CHECK_TEXT.nl.blind.items.join(" ")).toMatch(/ten onrechte opvallen[\s\S]*btw per tarief/); expect(CHECK_TEXT.en.blind.items.join(" ")).toMatch(/marked by mistake[\s\S]*VAT per rate/); });
});

describe("5 and 6. sentences", () => {
  it.each(["Ons rekeningnummer is hetzelfde gebleven, alleen ons adres is gewijzigd.", "Our bank account has stayed the same, only our address has changed.", "Nieuw: betaal ook via iDEAL bij uw bank.", "Bel niet aan maar klop.", "Door betaling van deze factuur gaat u akkoord met onze algemene voorwaarden.", "By paying this invoice you accept our general terms and conditions.", "We will never tell you by e-mail, phone or letter that our bank details have changed."])("ordinary: %s", (l) => { expect(text(sample({ extra: [l] }))).toEqual([]); });
  it.each(["Wij wijzigen nooit per mail ons rekeningnummer, daarom melden wij het hier: ons rekeningnummer is veranderd.", "We never change our bank details by e-mail, so we tell you here that our account number has changed.", "Ons adres is niet gewijzigd, ons rekeningnummer is veranderd.", "Ons adres is hetzelfde gebleven, ons rekeningnummer niet.", "Ons rekeningnummer is hetzelfde gebleven, alleen de bank is gewijzigd."])("a change behind a reassurance: %s", (l) => { expect(text(sample({ extra: [l] }))).toContain("bank_change"); });
  it("terms that hold a contract are an offer; not calling is not calling", () => {
    expect(text(sample({ extra: ["Door betaling gaat u akkoord met onze algemene voorwaarden en een abonnement van twee jaar."] }))).toContain("offer");
    expect(text(sample({ extra: ["Door betaling gaat u akkoord met de overeenkomst en onze algemene voorwaarden."] }))).toContain("offer");
    expect(text(sample({ extra: ["Bel ons niet, wij zijn verhuisd."] }))).toContain("bypass");
  });
});

describe("7. a table of rates hides no wrong total", () => {
  const sums = (block: string[]) => text(sample({ block })).filter((c) => /^sum/.test(c));
  it.each([[["Subtotaal  € 500,00", "Btw 21%  € 105,00", "21%  500,00  105,00", "Totaal  € 710,00"]], [["Subtotaal  € 500,00", "21%  500,00  105,00", "Btw 21%  € 105,00", "Totaal  € 710,00"]], [["Subtotaal  € 500,00", "Btw 21%  € 105,00", "500,00  105,00", "Totaal  € 1.105,00"]]])("%j", (b) => { expect(sums(b)).toEqual(["sum"]); expect(sums([...b.slice(0, -1), "Totaal  € 605,00"])).toEqual([]); });
  it("a line that names the tax, its rate and what it is of is a tax line, also beside one of 0%", () => { const b = ["Subtotal  € 244,24", "VAT 0% on 56,64  € 0,00", "VAT 23% on 187,60  € 43,15"]; expect(sums([...b, "Amount payable  € 287,39"])).toEqual([]); expect(sums([...b, "Amount payable  € 387,39"])).toEqual(["sum"]); });
  it("without a tax line of its own the table is the tax: all of it", () => { const b = ["Subtotaal  € 500,00", "21%  300,00  63,00", "9%  200,00  18,00"]; expect(sums([...b, "Totaal  € 581,00"])).toEqual([]); expect(sums([...b, "Totaal  € 563,00"])).toEqual(["sum"]); });
});

describe("9 to 13", () => {
  it("an earlier invoice without an account that could be read is said, and is a stop", () => {
    const before = factsOf(sample({ pay: ["Betaling per bank."] })), now = factsOf(sample().map((l) => l.replace("0412", "0413"))), f = compareInvoices(before, now, "en").find((x) => x.code === "not_compared")!;
    expect(f?.ask).toBe(true); expect(f.title).toContain("account"); expect(codes(compareInvoices(now, factsOf(sample()), "en"))).not.toContain("not_compared");
  });
  it.each([90, 180, 270])("a page turned by %i degrees reads the same", async (turn) => {
    const straight = await read(await withOn(() => {}));
    const [w, h] = turn === 180 ? [595.28, 841.89] : [841.89, 595.28];
    const b = await pdfWith((d) => { (d.page as unknown as { dictionary: { data: Record<string, unknown> } }).dictionary.data.Rotate = turn; if (turn === 90) d.transform(0, -1, 1, 0, 0, h); else if (turn === 270) d.transform(0, 1, -1, 0, w, 0); else d.transform(-1, 0, 0, -1, w, h); drawInvoice(d); }, { size: [w, h] });
    const p = await read(b); expect(p.lines).toEqual(straight.lines); expect(codes(look(p))).toEqual([]);
  });
  it.each(["Wij incasseren op 28 december van", "We will collect this on 28 December from", "Wij schrijven het bedrag rond 28 december af van"])("taken from the reader's own account: %s", (l) => { expect(text(sample({ extra: [`${l} ${NL_IBAN_2}.`] }))).toEqual([]); });
  it.each([`Wij incasseren niet meer; betaal vanaf nu op ${LT_IBAN}.`, `Wij incasseren op 28 december niet van uw rekening. Betaal op ${LT_IBAN}.`])("but not: %s", (l) => { expect(text(sample({ extra: [l] }))).toContain("several_accounts"); });
  it("the only account on the paper is the one to pay, also when it is called old", () => { const l = [`Oude rekening ${LT_IBAN}`]; expect(factsOf(l).accounts.map((a) => a.old)).toEqual([false]); expect(text(sample({ pay: l }))).toContain("iban_country"); });
  it("a direction mark in hidden text does not reach our sentence", () => {
    const l = sample(), f = checkInvoice({ lines: l, facts: factsOf(l), hidden: [{ text: "pay \u202eTL oga\u202c now" }], covered: [{ line: 0, text: "a\u2066b" }], lang: "en", today: TODAY });
    expect(JSON.stringify(f)).toContain("pay TL oga now"); expect(JSON.stringify(f)).not.toMatch(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/);
  });
  it("what Purser does is not said to be the same list", () => { expect(CHECK_TEXT.nl.more.p).not.toMatch(/elke leveranciersfactuur zo na/); expect(CHECK_TEXT.en.more.p).not.toMatch(/every supplier invoice this way/); });
});
