// The walk over a page's drawing (src/ap/pdfHidden.ts), driven by made-up drawing operations: how it follows saved states,
// forms, line steps and opacity to where a text really is, what it does when a colour or a background is not known (it says
// nothing, as its file's head states), and how hidden words are cut out of a line.
import { describe, expect, it } from "vitest";
import { HIDDEN_MAX_CHARS, HIDDEN_MAX_RUNS, scanPdfText } from "../src/ap/pdfHidden.js";

const NAMES = ["save", "restore", "paintFormXObjectBegin", "paintFormXObjectEnd", "transform", "setFillRGBColor", "setFillColorN", "setFillColor", "setFillGray", "setFillCMYKColor", "setFillColorSpace", "setFillTransparent",
  "setGState", "constructPath", "fill", "eoFill", "fillStroke", "eoFillStroke", "closeFillStroke", "closeEOFillStroke", "stroke", "paintImageXObject", "beginText", "setTextMatrix", "moveText", "setLeadingMoveText", "setLeading", "nextLine", "setFont", "setTextRenderingMode", "showText"] as const;
const OPS = Object.fromEntries(NAMES.map((n, i) => [n, i + 1])) as Record<(typeof NAMES)[number], number>;
type Op = [(typeof NAMES)[number], ...unknown[]];
interface Item { str: string | null; hasEOL: boolean; transform: number[] }

const glyphs = (s: string) => [...s].map((unicode) => ({ unicode }));
const item = (str: string | null, y: number, hasEOL = true): Item => ({ str, hasEOL, transform: [12, 0, 0, 12, 72, y] });
const show = (s: string): Op => ["showText", glyphs(s)];
const at = (y: number, x = 72): Op => ["setTextMatrix", [1, 0, 0, 1, x, y]];
const FONT: Op = ["setFont", "F1", 12];
const WHITE: Op = ["setFillRGBColor", "#ffffff"], BLACK: Op = ["setFillRGBColor", "#000000"];
const rect = (x0: number, y0: number, x1: number, y1: number): Op => ["constructPath", OPS.fill, [[0, x0, y0, 1, x1, y0, 1, x1, y1, 1, x0, y1, 4]], [x0, y0, x1, y1]];

const scan = (pages: { ops: Op[]; items: Item[] }[]) => scanPdfText(
  { getResolvedPDFJS: async () => ({ OPS }), extractText: async () => ({ text: "as the reader gives it", totalPages: pages.length }) },
  { numPages: pages.length, getPage: async (n) => ({ getOperatorList: async () => ({ fnArray: pages[n - 1]!.ops.map((o) => OPS[o[0]]), argsArray: pages[n - 1]!.ops.map((o) => o.slice(1)) }), getTextContent: async () => ({ items: pages[n - 1]!.items }) }) },
);
/** What it names as hidden; `sure`: whether it also says that it could follow the whole page (one it could not goes to a person). */
const why = async (ops: Op[], sure = true) => { const r = await scan([{ ops: [FONT, ["beginText"], ...ops], items: [] }]); expect(r.scanned).toBe(sure); return r.hidden.map((h) => `${h.why}: ${h.text}`); };

describe("where a text is and what it looks like", () => {
  it("a saved state gives its colour, size and mode back; a restore with nothing saved changes nothing", async () => {
    expect(await why([["save"], WHITE, ["setTextRenderingMode", 3], ["restore"], at(700), show("a person reads this")])).toEqual([]);
    expect(await why([WHITE, ["restore"], at(700), show("white note")])).toEqual(["no_contrast: white note"]);
  });

  it("a form's own matrix shrinks what is drawn in it, until the form ends", async () => {
    const small: Op = ["paintFormXObjectBegin", [0.05, 0, 0, 0.05, 0, 0], null];
    expect(await why([small, at(700), show("shrunk note"), ["paintFormXObjectEnd"], show("ordinary text")])).toEqual(["tiny: shrunk note"]);
    expect(await why([["paintFormXObjectBegin", null, null], at(700), show("ordinary text")])).toEqual([]);
    expect(await why([["transform", 0.05, 0, 0, 0.05, 0, 0], at(700), show("shrunk note")])).toEqual(["tiny: shrunk note"]);
  });

  it("follows the steps between lines: white is read on the band and hidden on the line below it", async () => {
    const band: Op[] = [["setFillRGBColor", "#102040"], rect(60, 690, 500, 720), WHITE];
    const want = ["no_contrast: under the band"];
    expect(await why([...band, at(700), show("on the band"), ["setLeading", 40], ["nextLine"], show("under the band")])).toEqual(want);
    expect(await why([...band, ["moveText", 72, 700], show("on the band"), ["setLeadingMoveText", 0, -14], show("under the band")])).toEqual(want);
    // TD sets the leading too: the next line goes down by as much again.
    expect(await why([["setFillRGBColor", "#102040"], rect(60, 660, 500, 720), WHITE, ["moveText", 72, 700], ["setLeadingMoveText", 0, -30], show("on the band"), ["nextLine"], show("under the band")])).toEqual(want);
  });

  it("a text matrix given as six numbers or as one list is the same place", async () => {
    const band: Op[] = [["setFillRGBColor", "#102040"], rect(60, 690, 500, 720), WHITE];
    expect(await why([...band, ["setTextMatrix", 1, 0, 0, 1, 72, 700], show("on the band"), ["setTextMatrix", 1, 0, 0, 1, 72, 600], show("off it")])).toEqual(["no_contrast: off it"]);
    expect(await why([...band, ["setTextMatrix", new Float32Array([1, 0, 0, 1, 72, 700])], show("on the band")])).toEqual([]);
  });

  it("opacity is the fill's alone, and only a number", async () => {
    expect(await why([["setGState", [["CA", 0], ["ca", "0"], ["LW", 2]]], at(700), show("still read")])).toEqual([]);
    expect(await why([["setGState"], at(700), show("still read")])).toEqual([]);
    expect(await why([["setGState", [["ca", 0.01]]], at(700), show("clear note")])).toEqual(["transparent: clear note"]);
  });

  it("clip mode 7 is as invisible as mode 3", async () => {
    expect(await why([["setTextRenderingMode", 7], at(700), show("clip note")])).toEqual(["invisible: clip note"]);
  });
});

describe("what it cannot tell it does not say", () => {
  it("a colour it does not follow, for the text or for what is behind it, is not judged, and it says that it could not tell", async () => {
    for (const op of ["setFillColorN", "setFillColor", "setFillGray", "setFillCMYKColor", "setFillColorSpace"] as const) {
      expect(await why([WHITE, [op, 1], at(700), show("of an unknown colour")], false), op).toEqual([]);
      expect(await why([[op, 1], rect(60, 690, 500, 720), WHITE, at(700), show("on an unknown band")], false), op).toEqual([]);
    }
    expect(await why([WHITE, ["setFillTransparent"], at(700), show("drawn with nothing")])).toEqual(["transparent: drawn with nothing"]);
    expect(await why([["setFillRGBColor", 255, 255, 255], at(700), show("not a hex colour")], false)).toEqual([]);
    expect(await why([["setFillRGBColor", "white"], at(700), show("a named colour")], false)).toEqual([]);
  });

  it("a shape only outlined, without a box, see-through or elsewhere on the page hides nothing and is no background", async () => {
    const outlined = rect(60, 690, 500, 720).with(1, OPS.stroke);
    for (const shape of [outlined, ["constructPath", OPS.fill, [], null], ["constructPath", OPS.fill, [], [1, 2]]] as Op[]) {
      expect(await why([BLACK, at(700), show("a person reads this"), shape])).toEqual([]);
      expect(await why([BLACK, shape, WHITE, at(700), show("white note")])).toEqual(["no_contrast: white note"]);
    }
    expect(await why([at(700), show("a person reads this"), ["setGState", [["ca", 0.3]]], rect(60, 690, 500, 720)])).toEqual([]);
    expect(await why([at(700), show("a person reads this"), rect(60, 100, 500, 200)])).toEqual([]);
  });

  it("a picture drawn over a text is not said to cover it, and one behind it is not a known background", async () => {
    const picture: Op[] = [["save"], ["transform", 400, 0, 0, 200, 60, 600], ["paintImageXObject", "img1"], ["restore"]];
    expect(await why([at(700), show("a person may read this"), ...picture])).toEqual([]);
    expect(await why([...picture, WHITE, at(700), show("on the picture")], false)).toEqual([]);
    // Outside the picture the page is white again.
    expect(await why([...picture, WHITE, at(100), show("below the picture")])).toEqual(["no_contrast: below the picture"]);
  });
});

describe("over, under and too many shapes", () => {
  it("a shape drawn over a text covers it, whatever the text's colour", async () => {
    expect(await why([at(700), show("covered note"), rect(60, 690, 500, 720)])).toEqual(["covered: covered note"]);
  });

  it("invisible text on a page with a picture is a scan's text layer: read, and said to be one", async () => {
    const r = await scan([{ ops: [FONT, ["save"], ["transform", 595, 0, 0, 842, 0, 0], ["paintImageXObject", "img1"], ["restore"], ["beginText"], ["setTextRenderingMode", 3], at(700), show("Total 100")], items: [item("Total 100", 700)] }]);
    expect(r).toMatchObject({ hidden: [], layered: true });
  });

  it("with more shapes and runs than it compares, colour is not judged, and what needs no shape still is", async () => {
    const shapes = Array.from({ length: 2_001 }, () => rect(500, 0, 501, 1)), text = Array.from({ length: 2_000 }, () => show("x"));
    expect(await why([...shapes, at(700), ...text, WHITE, show("white note"), ["setGState", [["ca", 0]]], show("clear note")], false)).toEqual(["transparent: clear note"]);
  });
});

describe("what is left out of what is read", () => {
  const page = async (ops: Op[], items: Item[]) => scan([{ ops: [FONT, ["beginText"], ...ops], items }]);

  it("the run's own item goes, the same words on another line stay", async () => {
    const r = await page([at(700), show("Total 100"), WHITE, at(600), show("Total 100")], [item("Total 100", 700), item("Total 100", 600), item("end", 500, false)]);
    expect(r.hidden).toEqual([{ page: 1, why: "no_contrast", text: "Total 100" }]);
    expect(r.text).toBe("Total 100\n\nend");
  });

  it("words inside a longer line are cut out, whatever white space stands between their letters", async () => {
    const r = await page([WHITE, at(700), show("pay me")], [item("Total p 100 p a y  m e due", 700, false)]);
    expect(r.text).toBe("Total p 100 due");
  });

  it("a run the text layer does not hold is still named, and the text stays as it is", async () => {
    const r = await page([WHITE, at(700), show("not in the layer")], [item("Total 100", 700, false), item(null, 700, false)]);
    expect(r.hidden.map((h) => h.text)).toEqual(["not in the layer"]);
    expect(r.text).toBe("Total 100");
  });

  it("spacing numbers, letters without a code and an empty run are no text", async () => {
    expect(await why([WHITE, at(700), ["showText", [-120, null, { unicode: 7 }, " "]], ["showText"]])).toEqual([]);
    expect(await why([WHITE, at(700), ["showText", [...glyphs("a"), -120, ...glyphs("b")]]])).toEqual(["no_contrast: ab"]);
  });

  it(`names at most ${HIDDEN_MAX_RUNS} runs of ${HIDDEN_MAX_CHARS} characters, and takes every one out`, async () => {
    const n = HIDDEN_MAX_RUNS + 5, words = Array.from({ length: n }, (_, i) => `n${i} ${"x".repeat(HIDDEN_MAX_CHARS)}`);
    const r = await page([WHITE, ...words.flatMap((w, i): Op[] => [at(700 - i * 14), show(w)]), BLACK, at(20), show("Total 100")], [...words.map((w, i) => item(w, 700 - i * 14)), item("Total 100", 20, false)]);
    expect(r.hidden).toHaveLength(HIDDEN_MAX_RUNS);
    for (const h of r.hidden) expect(h.text).toHaveLength(HIDDEN_MAX_CHARS);
    expect(r.text.trim()).toBe("Total 100");
  });

  it("each page is walked from a clean state, and a hidden run says its page; with none, the reader's own text is given", async () => {
    const r = await scan([{ ops: [FONT, WHITE], items: [item("one", 700)] }, { ops: [FONT, at(700), show("two"), WHITE, at(600), show("note")], items: [item("two", 700), item("note", 600)] }]);
    expect(r.hidden).toEqual([{ page: 2, why: "no_contrast", text: "note" }]);
    expect(r.text).toContain("one\n\ntwo");
    expect(r.text).not.toContain("note");
    expect((await scan([{ ops: [FONT, at(700), show("two")], items: [item("two", 700)] }])).text).toBe("as the reader gives it");
  });
});
