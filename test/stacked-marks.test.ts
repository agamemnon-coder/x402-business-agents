// A document may stack accents on one letter without end: putting them in order takes the square of their number, so a small
// file kept the reader busy for minutes (25 Dec 2026). Eight in a row are read (src/lib/marks.ts), at every door a
// document's words come in by. Measured in processor time.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseEml } from "../src/lib/eml.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoices } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { fewMarks, MARKS_IN_A_ROW } from "../src/lib/marks.js";
import { directDebitClaim } from "../src/policy/directDebit.js";
import { addressesIn, documentDigits } from "../src/policy/printedContacts.js";
import { EN } from "./fakes/apInvoices.js";
import { MARKS, marksPdf } from "./fakes/markRuns.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";

const LONG = `a${MARKS.repeat(50_000)}`, LIMIT_MS = 4000;
async function time(f: () => unknown): Promise<number> { const a = process.cpuUsage(); await f(); const b = process.cpuUsage(a); return (b.user + b.system) / 1000; }
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
let db: DB;
let deps: InboxDeps;
beforeEach(() => { db = openDb(":memory:"); deps = { dir: mkdtempSync(join(tmpdir(), "marks-")), reader: parserOnly }; });
afterEach(() => { db.close(); rmSync(deps.dir, { recursive: true, force: true }); });

describe("stacked accents", () => {
  it("eight in a row stay, the rest goes; ordinary words in any script are as they were", () => {
    expect(fewMarks(LONG)).toHaveLength(1 + MARKS_IN_A_ROW);
    for (const s of ["Café Zoë, Łódź", "e\u0301", "Hóa đơn đã thanh toán", "क्षेत्र", "שָׁלוֹם", "ศูนย์"]) expect(fewMarks(s)).toBe(s);
  });
  it("the readers of a mail's words and printed numbers take them in their stride", async () => {
    expect(await time(() => { directDebitClaim(`${LONG}\nWe collect this by direct debit.`); documentDigits(`${LONG} 0113 555 0142`); addressesIn(`${LONG} info@example.com`); })).toBeLessThan(LIMIT_MS);
    expect(directDebitClaim(`${LONG}\nThis invoice will be collected by direct debit.`)).not.toBeNull();
    expect(documentDigits(`${LONG} 0113 555 0142`)).toContain("01135550142");
  });
  it("a PDF of a few kB with a text layer full of them is filed in time, its other lines read", async () => {
    const bytes = marksPdf(100_000, EN);
    expect(bytes.length).toBeLessThan(12_000);
    expect(await time(() => ingestDocument(db, deps, { bytes, filename: "marks.pdf", source: "upload" }))).toBeLessThan(LIMIT_MS * 2);
    expect(apInvoices(db)[0]).toMatchObject({ invoice_no: "BTX-2026-21" });
  }, 60_000);
  it("an e-invoice's note and supplier, and a mail's words, subject and sender too", async () => {
    const xml = readFileSync(new URL("../fixtures/peppol/handcrafted-bergtex-invoice.xml", import.meta.url), "utf8");
    const noted = /<cbc:Note>/.test(xml) ? xml.replace(/<cbc:Note>[^<]*/, `<cbc:Note>${LONG}`) : xml.replace("<cbc:DocumentCurrencyCode>", `<cbc:Note>${LONG}</cbc:Note><cbc:DocumentCurrencyCode>`);
    expect(noted).toContain(LONG);
    expect(await time(() => ingestDocument(db, deps, { bytes: Buffer.from(noted), filename: "note.xml", source: "upload" }))).toBeLessThan(LIMIT_MS * 2);
    const mail = emlWith(await pdfOf(EN), "invoice.pdf", LONG).toString("latin1");
    const raw = Buffer.from(mail.replace(/Subject: [^\r\n]*/, `Subject: ${Buffer.from(LONG).toString("latin1")}`), "latin1");
    expect(await time(() => ingestDocument(db, deps, { bytes: raw, filename: "mail.eml", source: "folder" }))).toBeLessThan(LIMIT_MS * 2);
    expect(apInvoices(db)).toHaveLength(2);
  }, 120_000);
});

describe("a mail of very many parts", () => {
  const many = (n: number) => Buffer.from(`From: a@example.com\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n${"--b\r\n\r\nx\r\n".repeat(n)}--b--\r\n`);
  it("reads the first 5,000 and says that it was cut; an ordinary one is whole", async () => {
    let mail = parseEml(many(20));
    expect(mail.cut).toBeUndefined();
    expect(await time(() => { mail = parseEml(many(300_000)); })).toBeLessThan(LIMIT_MS);
    expect(mail.cut).toBe(true);
  });
});
