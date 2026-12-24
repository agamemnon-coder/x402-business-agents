// The free invoice check judges a file on everything drawn in it (24 Dec 2026): an account the paper does not show is a stop,
// also after the visitor confirmed the one they see; other such text is for them to read. And an account printed in two
// parts is joined only by its check digits. No network.
import * as pdfjs from "unpdf/pdfjs";
import { describe, expect, it } from "vitest";
import { checkInvoice, verdictOf } from "../src/check/check.js";
import { accountsIn } from "../src/check/facts.js";
import { whatLiesOver } from "../src/check/overlay.js";
import { readFile, type PdfJs } from "../src/check/read.js";
import { tidySaid } from "../src/check/said.js";
import { NL_IBAN, NL_IBAN_2, drawInvoice, pdfWith } from "./fakes/checkSamples.js";

type Doc = PDFKit.PDFDocument;
const bare = (s: string) => s.replace(/ /g, ""), raw = (d: Doc, s: string) => { (d as unknown as { addContent(s: string): void }).addContent(s); };
const put = (d: Doc, s: string, x: number, y: number) => { d.fontSize(9).fillColor("#111").text(s, x, y, { lineBreak: false }); };
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC", "base64");
const read = async (on: (d: Doc) => void, first?: (d: Doc) => void) => readFile(new Uint8Array(await pdfWith((d) => { first?.(d); drawInvoice(d); on(d); })), async () => pdfjs as unknown as PdfJs, async () => { throw new Error("no xml"); });
const yes = tidySaid({ supplier: "Voorbeeld Drukwerk B.V.", iban: NL_IBAN, total: "605,00" });
const look = (p: Awaited<ReturnType<typeof read>>, said?: typeof yes) => checkInvoice({ ...p, lang: "nl", today: "2026-12-24", said });
const stops = (f: ReturnType<typeof look>) => f.filter((x) => x.ask).map((x) => x.code);

const letters = (d: Doc, s: string, x: number, y: number) => { [...s].forEach((c, i) => put(d, c, x + i * 6, y)); };
const WAYS: [string, (d: Doc, s: string) => void][] = [
  ["left of the page", (d, s) => put(d, s, -260, 400)], ["above the page", (d, s) => put(d, s, 40, -60)], ["partly beside the page", (d, s) => put(d, s, 520, 700)],
  ["without ink, with a logo elsewhere", (d, s) => { d.image(PIXEL, 500, 40, { width: 30 }); raw(d, "3 Tr"); put(d, s, 50, 700); raw(d, "0 Tr"); }],
  ["cut away", (d, s) => { d.save().rect(0, 0, 10, 10).clip(); put(d, s, 50, 700); d.restore(); }],
  ["white on white, letter by letter, after a long line of it", (d, s) => { d.fontSize(9).fillColor("#fff"); [..."voorbeeldtekst ".repeat(4)].forEach((c, i) => d.text(c, 20 + i * 6, 680, { lineBreak: false })); [...s].forEach((c, i) => d.text(c, 50 + i * 6, 700, { lineBreak: false })); }],
  ["white, with next to nothing laid under it", (d, s) => { d.save().fillOpacity(0.05).rect(40, 690, 400, 30).fill("#000").restore(); d.fontSize(9).fillOpacity(1).fillColor("#fff").text(s, 50, 700, { lineBreak: false }); }],
  ["in a note that is marked hidden", (d, s) => { d.note(50, 700, 100, 20, s, { F: 2 } as never); }],
  ["in the colour of the box behind it", (d, s) => { d.rect(40, 690, 400, 30).fill("#224466"); d.fontSize(9).fillColor("#224466").text(s, 50, 700, { lineBreak: false }); }],
  ["under a white box", (d, s) => { letters(d, s, 50, 700); d.rect(40, 690, 400, 30).fill("#fff"); }],
  ["under a white box with other text on it", (d, s) => { letters(d, s, 50, 700); d.rect(40, 690, 400, 30).fill("#fff"); letters(d, "Dank u voor uw opdracht en tot ziens", 50, 700); }],
];

describe("an account the paper does not show", () => {
  it.each(WAYS)("%s: a stop, and after the visible one is confirmed too", async (_n, draw) => {
    const p = await read((d) => draw(d, `IBAN ${NL_IBAN_2}`)); expect(p.unseen).toEqual([bare(NL_IBAN_2)]); expect(p.facts.accounts.map((a) => a.iban)).toEqual([bare(NL_IBAN)]);
    for (const said of [undefined, yes]) { const f = look(p, said); expect(stops(f).length).toBeGreaterThan(0); expect(stops(f)).not.toContain("iban_wrong"); expect(f.filter((x) => x.ask).map((x) => x.why).join(" ").replace(/ /g, "")).toContain(bare(NL_IBAN_2)); expect(verdictOf(f, false)).toBe("stop"); }
  });
  it.each(WAYS.filter(([n]) => !/white|box/.test(n)))("%s: the same account as the visible one is no stop", async (_n, draw) => { const p = await read((d) => draw(d, `IBAN ${NL_IBAN}`)); expect(p.unseen).toEqual([]); expect(stops(look(p))).toEqual([]); });
  it("other text beside the page or without ink is for the visitor to read, never passed over", async () => {
    for (const k of [0, 1, 3]) { const f = look(await read((d) => WAYS[k]![1](d, "Dit is een oude versie van dit sjabloon"))); expect(stops(f), WAYS[k]![0]).toEqual([]); expect(f.map((x) => x.code), WAYS[k]![0]).toContain("text_unseen"); expect(verdictOf(f, false)).toBe("look"); }
  });
});

describe("what a person does see", () => {
  const SEEN: [string, (d: Doc) => void, ((d: Doc) => void)?][] = [
    ["white text on a dark box", (d) => { d.rect(40, 690, 400, 30).fill("#224466"); d.fontSize(9).fillColor("#fff").text(`IBAN ${NL_IBAN_2}`, 50, 700, { lineBreak: false }); }],
    ["white text on a see-through dark box", (d) => { d.save().fillOpacity(0.9).rect(40, 690, 400, 30).fill("#224466").restore(); d.fontSize(9).fillColor("#fff").fillOpacity(1).text(`IBAN ${NL_IBAN_2}`, 50, 700, { lineBreak: false }); }],
    ["white text on a picture", (d) => { d.image(PIXEL, 40, 690, { width: 400, height: 30 }); d.fontSize(9).fillColor("#fff").text(`IBAN ${NL_IBAN_2}`, 50, 700, { lineBreak: false }); }],
    ["a box drawn first", (d) => { d.rect(40, 690, 400, 30).fill("#eee"); put(d, `IBAN ${NL_IBAN_2}`, 50, 700); }],
    ["a page all white under it", (d) => put(d, `IBAN ${NL_IBAN_2}`, 50, 700), (d) => { d.rect(0, 0, 595, 842).fill("#fff"); }],
    ["printed twice, a hair apart", (d) => { put(d, `IBAN ${NL_IBAN_2}`, 50, 700); put(d, `IBAN ${NL_IBAN_2}`, 50.3, 700); }],
  ];
  it.each(SEEN)("%s: no stop", async (_n, on, first) => { const p = await read(on, first); expect(p.unseen).toEqual([]); expect(stops(look(p))).toEqual([]); expect(p.facts.accounts.map((a) => a.iban)).toContain(bare(NL_IBAN_2)); });
  it("a scan with its own text layer is read, and said to be one", async () => {
    const p = await readFile(new Uint8Array(await pdfWith((d) => { d.image(PIXEL, 0, 0, { width: 595, height: 842 }); raw(d, "3 Tr"); drawInvoice(d); })), async () => pdfjs as unknown as PdfJs, async () => { throw new Error("no xml"); });
    expect(p).toMatchObject({ unseen: [], beside: [], layered: true }); expect(p.facts.accounts.map((a) => a.iban)).toEqual([bare(NL_IBAN)]);
  });
});

describe("where a letter stands", () => {
  it("goes by the font's own scale: a line of a font that counts 2048 to its height stays on the page", async () => {
    const { OPS } = pdfjs as unknown as PdfJs, glyphs = [..."x".repeat(60)].map((unicode) => ({ unicode, width: 1024 })), ops: [string, unknown[]][] = [["beginText", []], ["setFont", ["g_f1", 10]], ["moveText", [50, 400]], ["showText", [glyphs]], ["endText", []]];
    const of = async (unit: number) => (await whatLiesOver({ view: [0, 0, 595, 842], commonObjs: { has: () => true, get: () => ({ fontMatrix: [unit, 0, 0, unit, 0, 0] }) }, getOperatorList: async () => ({ fnArray: ops.map(([n]) => OPS[n]!), argsArray: ops.map(([, x]) => x) }) }, OPS)).letters;
    const wide = await of(1 / 2048); expect(wide.at(-1)!.u + wide.at(-1)!.w).toBeCloseTo(350); expect(wide.some((l) => l.gone)).toBe(false); expect((await of(0.001)).some((l) => l.gone === "beside")).toBe(true);
  });
});

describe("an account printed in two parts", () => {
  const one = (...lines: string[]) => accountsIn(lines).map((a) => [a.iban, a.ok]);
  it("is joined when the check digits fit: at the end of a line, and beside a column", () => {
    for (const l of [["IBAN NL91 ABNA 0417", "1643 00"], ["Betaal op rekening NL91 ABNA 0417  Btw 21% over € 500,00", "1643 00 voor 1 mei  € 105,00"], ["Omschrijving  IBAN NL91 ABNA 0417", "Folders  1643 00"]]) expect(one(...l).filter(([, ok]) => ok), l.join(" / ")).toEqual([[bare(NL_IBAN), true]]);
  });
  it("is not joined when they do not", () => { for (const l of [["Betaal op NL91 ABNA 0417  Btw 21%", "1643 01  € 105,00"], ["Betaal op NL91 ABNA 0417  Btw", "164  300"], ["Betaal op NL91 ABNA 0417  Btw", "", "", "1643 00"]]) expect(one(...l).filter(([, ok]) => ok), l.join(" / ")).toEqual([]); });
});
