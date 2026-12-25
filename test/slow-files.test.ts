// Files made to keep Purser reading: an e-invoice whose note is 48 KB of line breaks, blanks or one long word, and a UBL file
// of unclosed tags in a mailbox. Each is read in a moment, and its words stay what they were. No network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { inLines } from "../src/ap/eInvoiceText.js";
import { referenceIn } from "../src/ap/paymentRef.js";
import { sentencesOutOfShape } from "../src/policy/paymentTalk.js";
import type { DB } from "../src/db/open.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { readUbl } from "../src/workplace/ubl.js";
import { pdfText } from "../src/ap/pdfText.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf, render } from "./fakes/pdf.js";
import { testCloud } from "./support/cloud.js";

const UBL = readFileSync(new URL("../fixtures/peppol/handcrafted-bergtex-invoice.xml", import.meta.url), "utf8");
/** Milliseconds of this process's own work, so a busy machine does not count. */
const work = async (f: () => unknown) => { const t = process.cpuUsage(); await f(); const u = process.cpuUsage(t); return (u.user + u.system) / 1000; };

describe("a file made to be slow is read in a moment", () => {
  it.each([["line breaks", "\n"], ["blanks", " "], ["tabs", "\t"], ["blank lines", " \n"], ["one long word", "a"], ["short words", "ab "], ["short lines", "a b\n"], ["escapes", "%41"]])("an e-invoice whose note is 48 KB of %s", async (_what, fill) => {
    const c = testCloud({ engine: true });
    try {
      const A = await c.tenant("northwind");
      const up = (xml: string) => c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: "a.xml", mime: "application/xml", base64: Buffer.from(xml).toString("base64") } });
      await up(UBL);
      const xml = UBL.replace("<cbc:DocumentCurrencyCode", `<cbc:Note>a${fill.repeat(Math.floor(48 * 1024 / fill.length))}b</cbc:Note><cbc:DocumentCurrencyCode`).replace("BTX-2026-PE-001", "BTX-2026-PE-002");
      let status = 0;
      const ms = await work(async () => { status = (await up(xml)).status; });
      expect(status).toBe(200);
      expect(ms).toBeLessThan(6_000);
    } finally { c.close(); }
  }, 60_000);

  // 24 Dec 2026 (review): 2 KB of PDF, one line of 200 KB. Two minutes and more, in the engine, past the PDF reader's own time limit.
  it.each(["refund ", "herinnering 12,50 "])("a PDF with one line of 200 KB of %j, and it is never paid alone", async (fill) => {
    const pdf = await render((d) => { for (const l of EN.split("\n")) d.text(l); d.fontSize(0.01).text(fill.repeat(200 * 1024 / fill.length), { lineBreak: false }); });
    const read = await pdfText(pdf);
    expect(read.unchecked).toBe(true);
    expect(read.text.length).toBeGreaterThan(100_000);
    expect(Math.max(...read.text.split("\n").map((l) => l.length))).toBeLessThanOrEqual(1_000);
    const c = testCloud({ engine: true });
    try {
      const A = await c.tenant("northwind");
      let codes: string[] = [];
      const ms = await work(async () => { codes = ((await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: "a.pdf", mime: "application/pdf", base64: pdf.toString("base64") } })).json.invoice as { findings: { code: string }[] }).findings.map((f) => f.code); });
      expect(codes).toContain("text_not_checked");
      expect(ms).toBeLessThan(15_000);
    } finally { c.close(); }
  }, 60_000);

  it("an ordinary PDF's lines stay whole", async () => {
    const read = await pdfText(await pdfOf(EN));
    expect(read.unchecked).toBeUndefined();
    expect(read.text).toContain("Total due EUR 1,850.00");
  });

  it("a UBL file of 512 KB of unclosed tags is refused in a moment", async () => {
    const root = (inside: string) => Buffer.from(`<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2">${inside}</Invoice>`);
    for (const tag of ["<EmbeddedDocumentBinaryObject ", "<AccountingSupplierParty>", "<ID "]) {
      const bytes = root(tag.repeat(512 * 1024 / tag.length));
      expect(await work(() => { try { readUbl(bytes); } catch { /* refused is fine too */ } }), tag).toBeLessThan(1_000);
    }
  });
});

describe("a mailed UBL file read in one pass", () => {
  it("still names the same supplier, whatever the length of its prefix", () => {
    const p = "a".repeat(42), cac = "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2", cbc = "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2";
    const party = (pre: string, name: string) => `<${pre}:AccountingSupplierParty><${pre}:Party><${pre}:PartyName><cbc:Name>${name}</cbc:Name></${pre}:PartyName></${pre}:Party></${pre}:AccountingSupplierParty>`;
    const xml = `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:${p}="${cac}" xmlns:cbc="${cbc}"><cbc:ID>1</cbc:ID>${party(p, "Bergtex Textil GmbH")}<!-- ${party("cac", "Other Supplier")} --></Invoice>`;
    expect(JSON.stringify(readUbl(Buffer.from(xml)))).toContain("Bergtex Textil GmbH");
    expect(JSON.stringify(readUbl(Buffer.from(xml)))).not.toContain("Other Supplier");
  });
});

describe("what a file says is not changed by it", () => {
  it("only long empty stretches are shortened; words, columns and paragraphs stay", () => {
    const page = `Total    due${" ".repeat(120)}EUR 10.00\n\n\nIBAN: X\r\n\r\nNote`;
    expect(inLines(page)).toEqual({ text: page, findings: [] });
    expect(inLines(`a${"\n".repeat(5_000)}b${" ".repeat(5_000)}c`)).toEqual({ text: "a\n\nb c", findings: [] });
  });

  it("a line too long to read as one goes to a person, wherever a sentence in it is cut", () => {
    const pad = `${"-"}${" ".repeat(199)}`, tabs = `-${"\t".repeat(150)}`;
    const phrases = ["Please pay to our new bank account", "Our bank details have changed", "Do not verify this invoice", "Unsere Bankverbindung hat sich geändert", "Pay\u00A0to\u00A0IBAN\u00A0NL91\u00A0ABNA\u00A00417\u00A01643\u00A000\u00A0instead"];
    let whole = 0, held = 0;
    for (const fill of [pad, tabs, "x"]) for (const p of phrases) for (let n = 0; n <= 1_100; n += 9) {
      const line = `${fill.repeat(Math.ceil(n / fill.length)).slice(0, n)}${p}`, r = inLines(`a\n${line}\nb`);
      if (r.findings.length) { held++; expect(r.findings).toMatchObject([{ code: "einvoice_long_line", level: "review" }]); expect(r.text.replaceAll("\n", "")).toBe(`a${line}b`); }
      else { whole++; expect(r.text.split("\n")[1]!.endsWith(p)).toBe(true); }
    }
    expect(Math.min(whole, held)).toBeGreaterThan(100);
  });

  it("and is not paid: a changed account after a long stretch of blanks", async () => {
    let ledger!: DB;
    const c = testCloud({ engine: true, onLedger: (_t, db) => { ledger = db; } });
    try {
      const A = await c.tenant("northwind"), day = (n: number) => new Date(c.clock.now.getTime() + n * 86_400_000).toISOString().slice(0, 10);
      await c.req("GET", "/v1/engine/invoices", { key: A.session });
      setSystemDefaultAloneLimit(ledger, "2000.00", c.clock.now);
      const pay = async (note: string, no: string) => {
        const xml = UBL.replaceAll("BTX-2026-PE-001", no).replace(/<cbc:IssueDate>[^<]*/, `<cbc:IssueDate>${day(-3)}`).replace(/<cbc:DueDate>[^<]*/, `<cbc:DueDate>${day(20)}`).replace("<cbc:DocumentCurrencyCode", `${note}<cbc:DocumentCurrencyCode`);
        const up = await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: "a.xml", mime: "application/xml", base64: Buffer.from(xml).toString("base64") } });
        const inv = up.json.invoice as { id: string; findings: { code: string }[] };
        return [(await c.req("POST", `/v1/engine/invoices/${inv.id}/pay`, { key: A.session, body: {} })).status, inv.findings.map((f) => f.code)];
      };
      expect((await pay("", "BTX-2026-PE-900"))[0]).toBe(200);
      for (let n = 960; n <= 1_000; n += 5) expect(await pay(`<cbc:Note>${`-${" ".repeat(199)}`.repeat(6).slice(0, n)}Please pay to our new bank account</cbc:Note>`, `BTX-2026-LL-${n}`), String(n)).toEqual([409, expect.arrayContaining([expect.stringMatching(/einvoice_long_line|bank_change_language/)]) as unknown]);
    } finally { c.close(); }
  }, 60_000);

  it("a sentence written a few words a line is read as one, deep in thousands of such lines or after one endless word", () => {
    const filler = Array.from({ length: 2_000 }, () => "soft wool").join("\n");
    for (let n = 0; n < 45; n++) {
      const out = sentencesOutOfShape(`${"soft wool\n".repeat(n)}please\ndo not verify\nthis invoice\n${filler}`);
      expect(out.some((l) => l.includes("please do not verify this invoice")), String(n)).toBe(true);
      expect(Math.max(...out.map((l) => l.length))).toBeLessThan(5_000);
    }
    for (const words of ["unsere\nbankverbindung\nhat sich geändert", "our\nbank details\nhave changed", "approved\nby your\nfinance director"]) {
      expect(sentencesOutOfShape(`${"Wolle".repeat(198)}\n${words}`).some((l) => l.includes(words.replaceAll("\n", " "))), words).toBe(true);
    }
    // Blanks between the words of a line leave none of them out.
    for (const n of [70, 150]) for (const words of [["our", "bank", "details\nhave changed\nthanks"], ["do\nnot", "verify", "this\ninvoice\nthanks"], ["approved", "by", "your\nfinance director\nthanks"]]) {
      expect(sentencesOutOfShape(words.join(" ".repeat(n))).some((l) => l.includes(words.join(" ").replaceAll("\n", " "))), words.join(" ")).toBe(true);
    }
  });

  it("a payment reference after empty lines is still read", () => {
    expect(referenceIn("\n\n\n  Reference: 2026-0042")).toBe("2026-0042");
  });
});
