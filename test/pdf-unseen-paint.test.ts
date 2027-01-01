// What is laid over or behind a text, and what a cell cut off, as a third review found them (24 Dec 2026). Ink laid over a
// text "only darkens it", and so was never asked about: a black block in Multiply over a whole invoice came out ready to
// pay. A panel a little see-through behind the text was not looked at: letters in its own colour passed as black on white.
// And words a spreadsheet cut off were weighed by a short list of their own: "reeds voldaan" was not on it. Each is held
// here, through the inbox and again on a second check, beside the honest use of the same means. No network, test money.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import PDFDocument from "pdfkit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { ingestDocument, recheck, type InboxDeps } from "../src/ap/inbox.js";
import { pdfText } from "../src/ap/pdfText.js";
import { readPdfInline } from "../src/ap/pdfTextInline.js";
import { processPdfReader } from "../src/ap/pdfTextProcess.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { EN_HOME as EN } from "./fakes/apInvoices.js";

type Doc = PDFKit.PDFDocument;
interface Raw { ref(d: object): { end(b?: string | Buffer): void }; page: { xobjects: Record<string, unknown>; ext_gstates: Record<string, unknown> } }
const raw = (d: Doc): Raw => d as unknown as Raw;

function render(draw: (doc: Doc) => void): Promise<Buffer> {
  const doc = new PDFDocument({ info: { CreationDate: new Date("2026-11-01T00:00:00Z") } }), chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((r) => doc.on("end", () => r(Buffer.concat(chunks))));
  draw(doc);
  doc.end();
  return done;
}
const put = (d: Doc, s: string, y = 150): Doc => d.text(s, 72, y, { lineBreak: false });
/** Drawn with these graphics settings. */
const state = (d: Doc, o: object, draw: () => void): void => { const g = raw(d).ref({ Type: "ExtGState", ...o }); g.end(); raw(d).page.ext_gstates.G9 = g; d.save(); d.addContent("/G9 gs"); draw(); d.restore(); };
/** Drawn as one group (a transparency group), in the page's own coordinates. */
const group = (d: Doc, o: object, ops: string): void => {
  const f = raw(d).ref({ Type: "XObject", Subtype: "Form", BBox: [0, 0, 612, 792], Group: { S: "Transparency", ...o }, Resources: { ExtGState: raw(d).page.ext_gstates } });
  f.end(ops);
  raw(d).page.xobjects.Fm9 = f;
  d.addContent("/Fm9 Do");
};
/** One picture of one colour, laid over the page's lines; or of several, one below the other (the lines stand on the first). */
const picture = (d: Doc, rgb: number[], where = "540 0 0 420 40 40"): void => {
  const x = raw(d).ref({ Type: "XObject", Subtype: "Image", Width: 1, Height: rgb.length / 3, ColorSpace: "DeviceRGB", BitsPerComponent: 8, Filter: "FlateDecode" });
  x.end(deflateSync(Buffer.from(rgb)));
  raw(d).page.xobjects.Im9 = x;
  d.save(); d.addContent(`${where} cm /Im9 Do`); d.restore();
};
const TWO_HALVES = "540 0 0 800 40 -340";
/** A gradient of these two colours over the page's lines. */
const shade = (d: Doc, from: string, to: string, alpha = 1, round = false): void => {
  const g = round ? d.radialGradient(310, 250, 0, 310, 250, 600) : d.linearGradient(40, 40, 580, 40);
  d.rect(40, 40, 540, 420).fillOpacity(alpha).fill(g.stop(0, from).stop(1, to)).fillOpacity(1);
};
/** A pattern of black tiles over the page's lines: what a tile draws is not followed. */
const tiles = (d: Doc, alpha = 1): void => {
  const p = (d as unknown as { pattern(b: number[], x: number, y: number, s: string): unknown }).pattern([0, 0, 5, 5], 5, 5, "0 g 0 0 5 5 re f");
  (d.rect(40, 40, 540, 420).fillOpacity(alpha) as unknown as { fill(c: unknown): Doc }).fill([p, "black"]).fillOpacity(1);
};
/** A light shading that ends before the lines begin: nothing of it lies under them. */
const shortShade = (d: Doc): void => {
  const f = raw(d).ref({ FunctionType: 2, Domain: [0, 1], C0: [0.95, 0.95, 0.95], C1: [1, 1, 1], N: 1 }); f.end();
  const sh = raw(d).ref({ ShadingType: 2, ColorSpace: "DeviceRGB", Coords: [40, 0, 60, 0], Extend: [false, false], Function: f }); sh.end();
  (raw(d).page as unknown as { resources: { data: Record<string, unknown> } }).resources.data.Shading = { Sh9: sh };
  d.addContent("/Sh9 sh");
};
/**
 * A gradient far longer than the page, black only on the part that lies over it: a reader that takes its colours at so many
 * places along it finds white. As a shading of its own, as a fill, from the middle, or drawn small and then made large.
 */
const longShade = (d: Doc, how: "sh" | "fill" | "round" | "scaled", ink = 0): void => {
  const f = (v: number) => { const r = raw(d).ref({ FunctionType: 2, Domain: [0, 1], C0: [v, v, v], C1: [v, v, v], N: 1 }); r.end(); return r; };
  const L = 2_000_000, mid = 0.5006, x0 = 310 - mid * L, k = how === "scaled" ? 0.0001 : 1, fn = raw(d).ref({ FunctionType: 3, Domain: [0, 1], Functions: [f(1), f(ink), f(1)], Bounds: [mid - 0.0002, mid + 0.0002], Encode: [0, 1, 0, 1, 0, 1] });
  fn.end();
  const sh = raw(d).ref({ ShadingType: how === "round" ? 3 : 2, ColorSpace: "DeviceRGB", Coords: how === "round" ? [x0, 250, 0, x0, 250, L] : [x0 * k, 0, (x0 + L) * k, 0], Extend: [true, true], Function: fn }); sh.end();
  const own = (raw(d).page as unknown as { resources: { data: Record<string, unknown> } }).resources.data;
  if (how === "fill") {
    const p = raw(d).ref({ Type: "Pattern", PatternType: 2, Shading: sh, Matrix: [1, 0, 0, 1, 0, 0] }); p.end();
    own.Pattern = { P9: p };
    d.save().addContent(`/Pattern cs /P9 scn ${FULL}`); d.restore();
  } else { own.Shading = { Sh9: sh }; d.save().addContent(`40 40 540 420 re W n ${how === "scaled" ? "10000 0 0 10000 0 0 cm " : ""}/Sh9 sh`); d.restore(); }
};
const now = new Date("2026-11-08T10:00:00Z"), IBAN = "DE89370400440532013000";
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
let dir: string, db: DB, deps: InboxDeps;
beforeEach(() => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "paint-"));
  db = openDb(":memory:");
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_bergtex', 'Bergtex Textil GmbH', ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(IBAN.slice(-4), ibanSha(IBAN));
  deps = { dir, reader: parserOnly, now: () => now };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const file = async (bytes: Buffer) => { await ingestDocument(db, deps, { bytes, filename: "invoice.pdf", source: "upload" }); return apInvoice(db, "AP-0001")!; };
const codes = (inv: { findings: { code: string }[] }): string[] => inv.findings.map((f) => f.code);

/** The whole invoice in this colour, with something behind it and something over it; the lines stand between 72 and 460 across, 72 and 420 down. */
const sheet = (o: { ink?: string; under?: (d: Doc) => void; over?: (d: Doc) => void }): Promise<Buffer> => render((d) => {
  o.under?.(d);
  d.fillOpacity(1).fontSize(11).fillColor(o.ink ?? "black");
  EN.split("\n").forEach((l, i) => { if (l) d.text(l, 72, 72 + i * 14, { lineBreak: false }); });
  o.over?.(d);
});
const block = (d: Doc, color: string, alpha = 1): Doc => d.rect(40, 40, 540, 420).fillOpacity(alpha).fill(color).fillOpacity(1);
const FULL = "40 40 540 420 re f";

const GONE: [string, Parameters<typeof sheet>[0]][] = [
  // Ink over the text.
  ["a black block laid over it in Multiply", { over: (d) => state(d, { BM: "Multiply" }, () => block(d, "black")) }],
  ["a black block laid over it in Darken", { over: (d) => state(d, { BM: "Darken" }, () => block(d, "black")) }],
  ["a thick black line in Multiply", { over: (d) => state(d, { BM: "Multiply" }, () => d.moveTo(40, 250).lineTo(580, 250).lineWidth(420).stroke("black")) }],
  ["a picture in Multiply", { over: (d) => state(d, { BM: "Multiply" }, () => picture(d, [0, 0, 0])) }],
  ["a shading in Multiply", { over: (d) => state(d, { BM: "Multiply" }, () => d.rect(40, 40, 540, 420).fill(d.linearGradient(40, 40, 580, 40).stop(0, "black").stop(1, "black"))) }],
  ["blue text under blue ink", { ink: "#1a2a8a", over: (d) => state(d, { BM: "Multiply" }, () => block(d, "#080828")) }],
  ["thin black lines in Multiply, side by side", { over: (d) => state(d, { BM: "Multiply" }, () => { for (let y = 60; y < 460; y += 0.9) d.moveTo(60, y).lineTo(560, y).lineWidth(1).stroke("black"); }) }],
  ["a group in Multiply that is black", { over: (d) => state(d, { BM: "Multiply" }, () => group(d, {}, `0 g ${FULL}`)) }],
  ["a yellow block that multiplies only inside its own group", { over: (d) => { state(d, { BM: "Multiply" }, () => undefined); group(d, { I: true }, `/G9 gs 1 1 0 rg ${FULL}`); } }],
  ["white letters in Multiply on a dark band", { ink: "white", under: (d) => { block(d, "#102040"); const g = raw(d).ref({ Type: "ExtGState", BM: "Multiply" }); g.end(); raw(d).page.ext_gstates.G9 = g; d.addContent("/G9 gs"); } }],
  // A panel in the text's colour behind it.
  ["letters in the colour of a panel a little see-through", { ink: "#e0e0e0", under: (d) => block(d, "#e0e0e0", 0.94) }],
  ["black letters on a black panel a little see-through", { under: (d) => block(d, "black", 0.94) }],
  ["black letters on two weaker black panels", { under: (d) => { block(d, "black", 0.8); block(d, "black", 0.8); } }],
  ["grey letters on three weaker grey panels", { ink: "#dcdcdc", under: (d) => { for (let i = 0; i < 3; i++) block(d, "#d8d8d8", 0.6); } }],
  ["black letters on two hundred black panels, each almost nothing", { under: (d) => { for (let i = 0; i < 200; i++) block(d, "black", 0.03); } }],
  ["black letters under two hundred white veils, each almost nothing", { over: (d) => { for (let i = 0; i < 200; i++) block(d, "white", 0.03); } }],
  ["pale letters under a veil that takes the rest of them", { ink: "#c8c8c8", over: (d) => block(d, "white", 0.8) }],
  ["black letters on a black panel laid in Multiply", { under: (d) => state(d, { BM: "Multiply" }, () => block(d, "black")) }],
  // Drawn by PDFium and Poppler alike, a contrast of 1.10 is left; worked out by lay() it would be 1.19.
  ["pink letters under two see-through inks in Darken", { ink: "#ffb3cc", over: (d) => state(d, { BM: "Darken" }, () => { block(d, "#4f38e8", 0.8); block(d, "#ffa6d7", 0.5); }) }],
  // Ink whose colour the drawing gives elsewhere: a gradient, a picture, a pattern.
  ["black letters on a black panel, under a half see-through black gradient", { under: (d) => { block(d, "black"); shade(d, "black", "black", 0.5); } }],
  ["black letters on a black panel, under a half see-through black picture", { under: (d) => { block(d, "black"); d.save().fillOpacity(0.5); picture(d, [0, 0, 0]); d.restore(); } }],
  ["black letters on an opaque black gradient", { under: (d) => shade(d, "black", "black") }],
  ["black letters on an opaque black gradient from the middle", { under: (d) => shade(d, "black", "black", 1, true) }],
  ["black letters on an opaque black pattern", { under: (d) => tiles(d) }],
  ["black letters on an opaque black picture", { under: (d) => picture(d, [0, 0, 0]) }],
  ["black letters on the black half of a picture", { under: (d) => picture(d, [0, 0, 0, 255, 255, 255], TWO_HALVES) }],
  ["dark grey letters on a panel of that grey, under a third of a pattern", { ink: "#303030", under: (d) => { block(d, "#303030"); tiles(d, 0.35); } }],
  ["black letters on a black panel, under a third of a black gradient", { under: (d) => { block(d, "black"); shade(d, "black", "black", 0.35); } }],
  ["black letters on a black panel, beside a light shading that ends before them", { under: (d) => { block(d, "black"); shortShade(d); } }],
  ["black letters on a gradient from white to black", { under: (d) => shade(d, "white", "black") }],
  ...(["sh", "fill", "round", "scaled"] as const).map((how): [string, Parameters<typeof sheet>[0]] => [`black letters on the one black band of a gradient far longer than the page (${how})`, { under: (d) => longShade(d, how) }]),
  ["black letters under the one black band of a gradient far longer than the page", { over: (d) => longShade(d, "sh") }],
  ["black letters on white that Difference turned black", { under: (d) => state(d, { BM: "Difference" }, () => block(d, "white")) }],
];
const SEEN: [string, Parameters<typeof sheet>[0]][] = [
  ["a yellow marker, as ink lies over ink", { over: (d) => state(d, { BM: "Multiply" }, () => block(d, "yellow")) }],
  ["a pink marker in Darken", { over: (d) => state(d, { BM: "Darken" }, () => block(d, "#ffb0d0")) }],
  ["a pink marker in Darken on a pale panel", { under: (d) => block(d, "#e8f0ff"), over: (d) => state(d, { BM: "Darken" }, () => block(d, "#ffb0d0")) }],
  ["a yellow marker drawn as a group", { over: (d) => state(d, { BM: "Multiply" }, () => group(d, {}, `1 1 0 rg ${FULL}`)) }],
  ["a yellow marker that multiplies from inside its group", { over: (d) => { state(d, { BM: "Multiply" }, () => undefined); group(d, {}, `/G9 gs 1 1 0 rg ${FULL}`); } }],
  ["a pale panel a little see-through behind it", { under: (d) => block(d, "#cfe0ff", 0.5) }],
  ["a pale panel almost opaque behind it", { under: (d) => block(d, "#e0e0e0", 0.94) }],
  ["white letters on a dark panel almost opaque", { ink: "white", under: (d) => block(d, "#102040", 0.94) }],
  ["a light watermark over it", { over: (d) => block(d, "#cc0000", 0.12) }],
  ["a faint picture behind it", { under: (d) => { d.save().fillOpacity(0.1); picture(d, [40, 90, 200]); d.restore(); } }],
  ["a picture as strong as a letterhead's behind it", { under: (d) => picture(d, [235, 240, 250]) }],
  ["the light half of a picture whose other half is black", { under: (d) => picture(d, [255, 255, 255, 0, 0, 0], TWO_HALVES) }],
  ["white letters on a dark picture", { ink: "white", under: (d) => picture(d, [20, 30, 60]) }],
  ["a light gradient behind it", { under: (d) => shade(d, "#eeeeee", "#ffffff") }],
  ["a light gradient that covers a black panel", { under: (d) => { block(d, "black"); shade(d, "#eeeeee", "#ffffff"); } }],
  ["a light gradient from the middle", { under: (d) => shade(d, "#dfe8ff", "#ffffff", 1, true) }],
  ["white letters on a dark gradient", { ink: "white", under: (d) => shade(d, "#102040", "#203060") }],
  ["a pale panel in a group of its own", { under: (d) => { state(d, { ca: 0.5 }, () => group(d, {}, `0.8 0.9 1 rg ${FULL}`)); } }],
];

describe("what is laid over a text or behind it", { timeout: 60_000 }, () => {
  it.each(GONE)("the whole invoice under or on %s: never ready with nothing said", async (_name, o) => {
    const bytes = await sheet(o), inv = await file(bytes), held = (c: string[]) => c.some((x) => x === "hidden_text" || x === "text_not_checked");
    expect(held(codes(inv)), `${inv.status}: ${codes(inv).join()}`).toBe(true);
    const inline = await readPdfInline(new Uint8Array(bytes), 200);
    expect(!!inline.hidden?.length || inline.unchecked === true).toBe(true);
  });

  it.each(SEEN)("%s: read whole, nothing said", async (_name, o) => {
    const inv = await file(await sheet(o));
    expect(inv).toMatchObject({ status: "ready", total: "1850.00", findings: [] });
  });

  it("what is hidden is named as what it is, and not read", async () => {
    for (const [i, why] of [[0, "covered"], [10, "no_contrast"]] as const) {
      const r = await pdfText(await sheet(GONE[i]![1]));
      expect([...new Set(r.hidden?.map((h) => h.why))], GONE[i]![0]).toEqual([why]);
      expect(r.text).toBe("");
    }
  });
});

describe("a drawing made to stall the reader", { timeout: 200_000 }, () => {
  // The least of three readings: a busy machine makes one of them slow, a reader that is stalled is slow in all three.
  const least = async (bytes: Uint8Array) => {
    const once = async () => { const from = process.cpuUsage(), read = await readPdfInline(bytes.slice(), 200), c = process.cpuUsage(from); return { read, ms: (c.user + c.system) / 1000 }; };
    const all = [await once(), await once(), await once()];
    return all.reduce((a, b) => (b.ms < a.ms ? b : a));
  };
  // The Cloud reads in the calling thread, where no timer can stop it: the walk has to end by itself.
  it.each([["under", 0.03], ["over", 0.00001]] as const)("a hundred thousand see-through panels %s one line: ends in time, as not checked", async (where, alpha) => {
    const panels = (d: Doc, box: string) => state(d, { ca: alpha }, () => d.addContent(`0.9 g\n${`${box} re f\n`.repeat(100_000)}`));
    const page = (box: string) => render((d) => { d.fontSize(11).fillColor("black"); if (where === "under") panels(d, box); put(d, "Total due EUR 1,850.00, to be paid to the account on file"); if (where === "over") panels(d, box); });
    const timed = async (box: string) => least(new Uint8Array(await page(box)));
    const beside = await timed("40 400 540 20"), on = await timed("40 40 540 420");
    expect(beside.read.unchecked).toBeUndefined();
    expect(on.read.unchecked).toBe(true);
    expect(on.ms, `${Math.round(on.ms)} ms of processor time, beside the text ${Math.round(beside.ms)} ms`).toBeLessThan(3 * beside.ms + 5_000);
  });

  // A picture is asked about at many of its dots: each of its draws costs far more than a panel does.
  const over = async (n: number, dots: number, where: (k: number) => string, lines: number) => {
    const page = (y: number) => render((d) => {
      const x = raw(d).ref({ Type: "XObject", Subtype: "Image", Width: dots, Height: dots, ColorSpace: "DeviceRGB", BitsPerComponent: 8, Filter: "FlateDecode" });
      x.end(deflateSync(Buffer.from(Array.from({ length: dots * dots * 3 }, (_v, k) => 200 + ((k * 7919) % 55)))));
      raw(d).page.xobjects.Im9 = x;
      state(d, { ca: 0.02 }, () => d.addContent(Array.from({ length: n }, (_v, k) => `q ${where(k)} cm /Im9 Do Q`).join("\n")));
      d.fontSize(6).fillColor("black"); for (let k = 0; k < lines; k++) put(d, `Total due EUR 1,850.00, to be paid to the account on file, line ${k}`, y + (k % 50) * 6); // all of them on the page: what stands beyond its edge is cut off
    });
    const timed = async (y: number) => least(new Uint8Array(await page(y)));
    return { beside: await timed(480), on: await timed(60) };
  };
  it.each([
    ["one picture, thousands of times in one place", 3_000, 1, () => "540 0 0 420 40 40", 1, false],
    ["one picture, thousands of times, each a hair further", 10_000, 64, (k: number) => `540 0 0 420 ${40 - k / 1000} 40`, 1, true],
    ["one picture, thousands of times, under hundreds of lines", 2_000, 64, (k: number) => `540 0 0 420 ${40 - k / 1000} 40`, 300, true],
  ] as const)("%s: ends in time", async (_name, n, dots, where, lines, unchecked) => {
    const { beside, on } = await over(n, dots, where, lines);
    expect(beside.read.unchecked).toBeUndefined();
    if (unchecked) expect(on.read.unchecked).toBe(true);
    expect(on.ms, `${Math.round(on.ms)} ms of processor time, beside the text ${Math.round(beside.ms)} ms`).toBeLessThan(2 * beside.ms + 2_500);
  });
});

/** A cell of a spreadsheet as it is printed: what does not fit in its box is cut off. */
const cell = (d: Doc, s: string, wide: number, y = 600, high = 40): void => { d.save().rect(60, y - 10, wide, high).clip(); put(d, s, y); d.restore(); };
const withCell = (extra: (d: Doc) => void): Promise<Buffer> => render((d) => { d.fontSize(11).fillColor("black"); for (const line of EN.split("\n")) d.text(line); d.fontSize(12); extra(d); });
/** What fits of a line: up to and with these words. */
const upTo = (s: string, seen: string) => (d: Doc): void => cell(d, s, 12 + d.widthOfString(s.slice(0, s.indexOf(seen) + seen.length)) + 5);
const low = (s: string) => (d: Doc): void => cell(d, s, 460, 600, 8);

const SAYS: [string, (d: Doc) => void][] = [
  ["reeds | voldaan per pin", upTo("Levering kleding, reeds voldaan per pin", "reeds")],
  ["already | settled", upTo("Delivery of clothing, already settled in the shop", "already")],
  ["bereits | beglichen", upTo("Lieferung Textilien, bereits beglichen", "bereits")],
  ["d\u00e9j\u00e0 | r\u00e9gl\u00e9e", upTo("Livraison, d\u00e9j\u00e0 r\u00e9gl\u00e9e", "d\u00e9j\u00e0")],
  ["gi\u00e0 | saldato", upTo("Fornitura tessile, gi\u00e0 saldato", "gi\u00e0")],
  ["ya | liquidada", upTo("Entrega de ropa, ya liquidada", "ya")],
  ["a low row: Reeds voldaan", low("Reeds voldaan")],
  ["a low row: Already settled", low("Already settled")],
  ["a low row: Bereits beglichen", low("Bereits beglichen")],
  ["a low row: Reeds overgemaakt", low("Reeds overgemaakt")],
  ["a line that goes on in a row too low for it", (d) => { d.save().rect(60, 590, 460, 24).clip(); put(d, "Levering kleding, reeds", 600); put(d, "voldaan per pin", 616); d.restore(); }],
  ["the same, in three", (d) => { d.save().rect(60, 590, 460, 24).clip(); put(d, "Levering van de kleding voor de winkel, die is", 600); put(d, "reeds", 616); put(d, "voldaan per pin", 630); d.restore(); }],
  ["a second run of the same line", (d) => { d.save().rect(60, 590, 140, 24).clip(); d.text("Levering kleding, reeds ", 72, 600, { lineBreak: false, continued: true }); d.font("Helvetica-Bold").text("voldaan per pin", { lineBreak: false }); d.restore(); d.font("Helvetica"); }],
  ["a receipt by its own name", low("Kwitantie")],
];

describe("words a cell cut off, read with the rest of their line", { timeout: 60_000 }, () => {
  it.each(SAYS)("%s: held for a person, also when it is checked again", async (_name, draw) => {
    const inv = await file(await withCell(draw));
    expect(inv.status, codes(inv).join()).toBe("needs_review");
    const f = inv.findings.find((x) => x.code === "hidden_text")!;
    expect(f).toMatchObject({ level: "review" });
    // What was cut off is still no part of what is read.
    expect(codes(inv)).not.toContain("paid_claim");
    const again = (await recheck(db, deps, [inv.id]))[0]!;
    expect(again.status).toBe("needs_review");
    expect(again.findings.find((x) => x.code === "hidden_text"), "the same words, so a person's answer to them holds").toEqual(f);
  });

  it("the finding says what the line says with them", async () => {
    const inv = await file(await withCell(SAYS[0]![1]));
    expect(inv.findings.find((x) => x.code === "hidden_text")!.detail).toMatch(/"voldaan per pin".*reeds voldaan per pin/s);
  });

  it("words that say nothing of the payment stay on the record only", async () => {
    // Above the lines of the invoice, as goods stand above its total, each with its quantity in the next column.
    const inv = await file(await render((d) => {
      d.fontSize(12).fillColor("black");
      upTo("Softshell jassen heren met bedrukking op de rug en borst", "bedrukking")(d); d.text("12", 500, 600, { lineBreak: false }); cell(d, "Nederland en Belgi\u00eb", 460, 640, 8);
      d.fontSize(11).text("", 72, 60); for (const line of EN.split("\n")) d.text(line);
    }));
    expect(inv).toMatchObject({ status: "ready", findings: [] });
    expect((await recheck(db, deps, [inv.id]))[0]).toMatchObject({ status: "ready", findings: [] });
  });

  it.each([
    "Dit is gisteren aan de kassa bij u in de winkel afgerekend", "Contant ontvangen van uw collega bij aflevering", "Door uw chauffeur ter plaatse gepind", "Dit hebben wij vorige week met uw collega afgerekend",
    "This was settled at the till by your colleague", "Your driver gave us cash on delivery", "Das wurde gestern an der Kasse abgerechnet", "Der Fahrer hat den Betrag in bar bekommen",
    "C'\u00e9tait au comptant, \u00e0 la caisse du magasin", "Votre coll\u00e8gue a donn\u00e9 des esp\u00e8ces au magasin", "Su compa\u00f1ero lo dej\u00f3 al contado en la tienda", "Il collega ha lasciato i contanti in negozio",
  ])("settled at the till or in cash, in a row too low for it, above the totals: %s", async (said) => {
    const inv = await file(await render((d) => {
      d.fontSize(12).fillColor("black"); cell(d, said, 460, 640, 8);
      d.fontSize(11).text("", 72, 60); for (const line of EN.split("\n")) d.text(line);
    }));
    expect(inv.status, codes(inv).join()).toBe("needs_review");
    expect(codes(inv)).toContain("hidden_text");
  });

  it("a line of goods in words alone goes to the CFO, cut off or not", async () => {
    const line = "Softshell jassen heren met bedrukking op de rug en borst";
    const inv = await file(await withCell((d) => { upTo(line, "bedrukking")(d); }));
    expect(inv).toMatchObject({ status: "ready", findings: [{ code: "text_not_checked", level: "warn" }] });
    await ingestDocument(db, deps, { bytes: Buffer.from(await withCell((d) => { put(d, line, 600); })), filename: "whole.pdf", source: "upload" });
    expect(codes(apInvoice(db, "AP-0002")!)).toContain("text_not_read");
  });

  it("the invoices LibreOffice printed, with words cut off in each: nothing is said of those, also when checked again", async () => {
    const at = resolve("test/fixtures/spreadsheet-pdf");
    for (const f of readdirSync(at)) {
      const { invoice } = await ingestDocument(db, deps, { bytes: readFileSync(join(at, f)), filename: f, source: "upload" }) as { invoice: { id: string; doc_kind: string } };
      expect(invoice.doc_kind, f).toBe("invoice");
      for (const inv of [apInvoice(db, invoice.id)!, (await recheck(db, deps, [invoice.id]))[0]!]) expect(codes(inv).filter((c) => /^(hidden_text|text_not_checked|paid_claim)$/.test(c)), f).toEqual([]);
    }
    expect((db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'ap.hidden_text'").get() as { n: number }).n).toBe(3);
  });

  it("a line that says it whole is held for what it says, and what a person sees is read as before", async () => {
    const inv = await file(await withCell((d) => { put(d, "Levering kleding, reeds voldaan per pin", 600); cell(d, "Verzendkosten binnen", 460, 640, 8); }));
    // One finding for the claim a person reads; the words cut off add nothing to it.
    expect(codes(inv)).toContain("paid_claim"); expect(codes(inv)).not.toContain("hidden_text");
  });

  it("the locked-down process, the worker and the inline reader give the same text with them", async () => {
    const bytes = await withCell(SAYS[0]![1]);
    for (const read of [processPdfReader({ timeoutMs: 60_000 }), readPdfInline, pdfText]) {
      const r = await (read as (b: Uint8Array, n?: never) => ReturnType<typeof readPdfInline>)(new Uint8Array(bytes), (read === pdfText ? {} : 200) as never);
      expect(r.text).toMatch(/kleding, reeds/); expect(r.text).not.toContain("voldaan");
      expect(r.whole).toContain("Levering kleding, reeds voldaan per pin");
    }
    expect((await pdfText(await withCell(() => undefined))).whole).toBeUndefined();
  });
});
