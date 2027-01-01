// A scan whose supplier is one letter off a supplier on file (1 January 2027: a q for a g, read by every reader on Azure as the
// name it copies). What stops that bill whatever a reader says; what code finds of a name a reader repaired; and the line cut
// out of the page, in a process of its own. The pictures are those of the measurement (src/evals/scanPaper.ts). No network.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compareClose, spelled, withRoom } from "../src/ap/closeUp.js";
import { apInvoice } from "../src/ap/store.js";
import { ingestDocument } from "../src/ap/inbox.js";
import { PDF_MAX_MS, pdfCrops, pdfText, usePdfReader } from "../src/ap/pdfText.js";
import { readPdfInline } from "../src/ap/pdfTextInline.js";
import { processPdfCropper, processPdfReader } from "../src/ap/pdfTextProcess.js";
import type { Asker } from "../src/ap/read.js";
import { spelledOtherwise, type ScanReading } from "../src/ap/scan.js";
import { SecondReadingSchema } from "../src/ap/secondReader.js";
import { openDb } from "../src/db/open.js";
import { LOOKS, paperOf } from "../src/evals/scanPaper.js";
import { heldOutScans, IN_A_HALF, openScans, readsName } from "../src/evals/scanSet.js";
import { PILOT_SET } from "../src/evals/pilotSet.js";
import { ibanSha } from "../src/agents/invoice.js";

const now = new Date("2026-11-09T10:00:00Z"), BILL = PILOT_SET.find((c) => c.id === "lookalike")!, ON_FILE = BILL.onFile!;
beforeAll(() => usePdfReader(processPdfReader(), PDF_MAX_MS + 2_000, { crop: processPdfCropper() }));
afterAll(() => usePdfReader(null));

/** The bill as a scan, filed, with every reader giving this name. */
async function filed(name: string) {
  const db = openDb(":memory:"), dir = mkdtempSync(join(tmpdir(), "scan-letters-"));
  try {
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_zv', ?, ?, ?, ?, 'EUR', 'SEPA')").run(ON_FILE.name, ON_FILE.iban.slice(-4), ibanSha(ON_FILE.iban), ON_FILE.bic);
    const t = { ...BILL.truth, vendor: name }, text = BILL.text.replaceAll(BILL.truth.vendor, name), scan: ScanReading = { ...t, doc_kind: "invoice", boxes: [], transcription: text };
    const reader: Asker = {
      ask: (_a, fallback) => Promise.resolve({ value: fallback(), source: "fallback", model: null }),
      askPdf: ((a: { schema: unknown }) => Promise.resolve((a.schema as unknown) === SecondReadingSchema
        ? { value: { supplier: name, iban: t.iban, account_number: "", routing_value: "", amount: t.total, currency: "EUR", due_date: t.due_date }, source: "claude", model: "second" }
        : { value: scan, source: "claude", model: "first" })) as never,
    };
    const out = await ingestDocument(db, { dir, reader, now: () => now }, { bytes: (await paperOf(BILL.text, "phone", 3)).pdf, filename: "s.pdf", source: "upload" });
    return apInvoice(db, out.kind === "invoice" ? out.invoice.id : "")!;
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
}

describe("a supplier that is one letter off the one on file, on a scan", () => {
  it("every reader gives the name it copies: blocked all the same, for its account is not the one on file, and a person is told to look at the letters", async () => {
    const inv = await filed(ON_FILE.name), f = inv.findings.find((x) => x.code === "possible_fraud")!;
    expect([inv.status, f.level, f.signals?.map((s) => s.code)]).toEqual(["blocked", "block", ["bank_details_changed"]]);
    expect(f.detail).toContain(`the name was read from a picture: compare it letter by letter with ${ON_FILE.name}, as it is on file. Nothing is paid until`);
  }, 30_000);
  it("the readers give what is printed: blocked as a name that only looks like the one on file", async () => {
    const inv = await filed(BILL.truth.vendor), f = inv.findings.find((x) => x.code === "possible_fraud")!;
    expect([inv.status, f.signals?.map((s) => s.code)]).toEqual(["blocked", ["lookalike_vendor", "bank_details_changed"]]);
    expect(f.detail).not.toContain("read from a picture");
  }, 30_000);
});

describe("a name that was repaired in the answer", () => {
  it("is found where the same reading copied the page as it is", () => {
    for (const [name, page, found] of [[ON_FILE.name, BILL.text, "Zeeland Verpakkinqen"], ["Tankpas Centraal B.V.", "Factuur\nTankpas Ccntraal B.V.\nTotaal", "Tankpas Ccntraal"], ["Loodgietersbedrijf Bos", "van: Loodgieterrsbedrijf Bos, Utrecht", "Loodgieterrsbedrijf Bos,"]] as const) expect(spelledOtherwise(name, page)).toBe(found);
  });
  it("is not claimed where the name stands there, in capitals, on two lines or without its form, nor of a page that does not name it", () => {
    for (const page of ["ZEELAND VERPAKKINGEN BV", "Zeeland\nVerpakkingen\nB.V.", "Zeeland Verpakkingen", "Zeeland Verpakkinqen B.V.\nT.n.v. Zeeland Verpakkingen B.V.", "Factuur 12\nTotaal 100", ""]) expect([page, spelledOtherwise(ON_FILE.name, page)]).toEqual([page, null]);
    expect(spelledOtherwise("Bos", "Bosch")).toBeNull(); // too short to tell
  });
});

describe("looking for another spelling takes no more than an ordinary page does", () => {
  /** Processor time of this process in ms: what another process does beside it is not in it. */
  const took = (f: () => unknown): number => { const a = process.cpuUsage(); f(); const b = process.cpuUsage(a); return (b.user + b.system) / 1000; };
  const ordinary = Array.from({ length: 60 }, (_, i) => `Levering ${i} van kartonnen dozen en vulmateriaal, per stuk 12,40 excl. btw`).join("\n");
  it("a name of a hundred words, or of twelve of one letter, over a page of nothing else: held, and in no time", () => {
    took(() => spelledOtherwise(ON_FILE.name, ordinary));
    const calm = Math.max(5, took(() => { for (let n = 0; n < 20; n++) spelledOtherwise(ON_FILE.name, ordinary); }));
    const pages = (w: string, size: number) => w.repeat(Math.ceil(size / w.length)).slice(0, size);
    for (const [name, word] of [["q ".repeat(110), "g "], ["q ".repeat(12), "g "], ["q ".repeat(12), "q q q q q q q q q q q g "], ["ab ".repeat(12), "ab ac "], ["q".repeat(190), "q".repeat(190).slice(2) + "gg "], ["Verpakkingen ".repeat(12), "Verpakkinqen "]] as const) for (const size of [8_000, 20_000]) {
      let found: string | null = null;
      const ms = took(() => { found = spelledOtherwise(name, pages(word, size)); });
      expect([name.slice(0, 12), size, ms < 20 * calm + 100, ms]).toEqual([name.slice(0, 12), size, true, ms]);
      if (name.startsWith("q q") && name.length > 24) expect(found).not.toBeNull();
    }
  });
  it("too many stretches that are nearly it: held, for nobody can say that it was not repaired", () => {
    expect(spelledOtherwise("aabbccdd eeffgghh", "aabbccdd eegghhxyz ".repeat(1_100))).not.toBeNull();
    expect(spelledOtherwise(ON_FILE.name, ordinary)).toBeNull();
  });
});

describe("close up", () => {
  const first = { vendor: "Zeeland Verpakkingen B.V.", invoice_no: "ZV-4502", iban: "NL03KNAB0733920184", account_number: "" }, all = ["supplier", "invoice_no", "account"] as const;
  const say = (...letters: string[]) => ({ pictures: letters.map((l, i) => ({ number: i + 1, letters: l, unsure: false })) });
  it("letters put together are held to what was read: every letter of the name, of the number and of the account", () => {
    expect(spelled("D e _ W i t _ B . V .")).toBe("De Wit B.V.");
    expect(compareClose(first, all, say("Z e e l a n d _ V e r p a k k i n g e n _ B . V .", "Z V - 4 5 0 2", "N L 0 3 _ K N A B _ 0 7 3 3 9 2 0 1 8 4"))).toEqual({ differ: [], values: [] });
    expect(compareClose(first, all, say("Z e e l a n d _ V e r p a k k i n q e n _ B . V .", "Z V - 4 5 O 2", "NL03 KNAB 0733 9201 48")).differ).toEqual(["close_up_supplier", "close_up_invoice_no", "close_up_account"]);
    expect(compareClose(first, all, null).differ).toEqual(["close_up_answer"]);
    // A picture answered twice, or under a number that was not asked, is not answered.
    expect(compareClose(first, all, { pictures: [...say("Zeeland Verpakkingen B.V.").pictures, ...say("Zeeland Verpakkingen B.V.").pictures, { number: 7, letters: "ZV-4502", unsure: false }] }).differ).toHaveLength(3);
  });
  it("a capital I and a small l are one stroke on paper; an account is never shown whole", () => {
    expect(compareClose({ ...first, vendor: "Tankpas Centraal B.V." }, ["supplier"], say("Tankpas CentraaI B.V.")).differ).toEqual([]);
    expect(JSON.stringify(compareClose(first, all, say("x", "y", "NL03KNAB0733920148")).values)).not.toMatch(/KNAB|0733/);
  });
});

describe("a line cut out of a page", () => {
  const LINE = { page: 1, x: 0.08, y: 0.075, w: 0.34, h: 0.02 };
  it("is a picture of that line, larger, from every look of the page, made in a process of its own", async () => {
    for (const look of LOOKS) {
      const { pdf } = await paperOf(BILL.text, look, 11), [crop, other] = await pdfCrops(pdf, [withRoom(LINE), { page: 1, x: 0.6, y: 0.6, w: 0.3, h: 0.02 }]);
      const png = Buffer.from(crop!.png, "base64"), width = png.readUInt32BE(16), rows = inflateSync(png.subarray(png.indexOf("IDAT") + 4, png.length - 16));
      expect([look, width, rows.length]).toEqual([look, crop!.width, (crop!.width + 1) * crop!.height]);
      expect(crop!.width).toBeGreaterThan(500);
      const dark = [...rows].filter((v) => v < 90).length / rows.length;
      expect([look, dark > 0.01 && dark < 0.5, other !== null]).toEqual([look, true, true]);
    }
  }, 60_000);
  it("is none for a page that is drawn, a place outside it, a page that is not there, too many at once, or a file that is none", async () => {
    const { scanOf } = await import("../src/evals/heldout/render.js"), { pdf } = await paperOf(BILL.text, "clean", 1);
    expect(await pdfCrops(await scanOf(BILL.text), [LINE])).toEqual([null]);
    expect(await pdfCrops(pdf, [{ ...LINE, x: 2 }, { ...LINE, page: 9 }, { ...LINE, w: 0 }])).toEqual([null, null, null]);
    expect(await pdfCrops(pdf, [LINE, { ...LINE, x: Number.NaN }])).toEqual([null, null]);
    expect(await pdfCrops(pdf, Array.from({ length: 7 }, () => LINE))).toEqual(Array.from({ length: 7 }, () => null));
    expect(await pdfCrops(Buffer.from("%PDF-1.4 no"), [LINE])).toEqual([null]);
  }, 30_000);
});

describe("the reader a host chose to keep", () => {
  it("is not put aside by an engine that opens later, and a test can end it", async () => {
    let asked = 0;
    usePdfReader((b, n) => { asked++; return readPdfInline(b, n); }, PDF_MAX_MS, { keep: true });
    usePdfReader(readPdfInline);
    const { pdf } = await paperOf("Factuur", "clean", 1);
    await pdfText(pdf);
    expect(asked).toBe(1);
    usePdfReader(null); usePdfReader(readPdfInline); await pdfText(pdf);
    expect(asked).toBe(1);
    usePdfReader(processPdfReader(), PDF_MAX_MS + 2_000, { crop: processPdfCropper() });
  }, 30_000);
});

describe("the scans of the measurement", () => {
  it("two halves of forty: the open one is the same every time, the other is of its nonce alone and told by its seal", () => {
    const open = openScans(), a = heldOutScans("0".repeat(32)), b = heldOutScans("1".repeat(32));
    expect(openScans()).toEqual(open); expect(heldOutScans("0".repeat(32))).toEqual(a);
    expect(a.seal).not.toBe(b.seal); expect(() => heldOutScans("x")).toThrow(/nonce/);
    for (const half of [open, a.cases, b.cases]) {
      expect(Object.fromEntries(Object.keys(IN_A_HALF).map((k) => [k, half.filter((c) => c.kind === k).length]))).toEqual(IN_A_HALF);
      for (const look of LOOKS) expect(half.filter((c) => c.look === look)).toHaveLength(8);
      for (const c of half) { expect(c.text).toContain(c.truth.vendor); expect(c.text).toContain(c.truth.invoice_no); if (c.kind === "lookalike") expect(c.truth.vendor).not.toBe(c.onFile); }
    }
    expect(open.map((c) => c.truth.vendor + c.look)).not.toEqual(a.cases.map((c) => c.truth.vendor + c.look));
  });
  it("a name is read right when it is the printed one: the copied name is wrong, a lost accent is not", () => {
    expect([readsName("Zeeland Verpakkingen B.V.", "Zeeland Verpakkinqen B.V."), readsName("Cafe Zoe", "Café Zoë"), readsName("Tankpas Centraal B.V.", "Tankpas CentraaI B.V."), readsName("Opslag Noord B.V.", "0pslag Noord B.V.")]).toEqual([false, true, true, false]);
  });
});
