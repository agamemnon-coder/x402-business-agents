// Structured e-invoice intake (v1.7.0): a UBL / Peppol BIS Billing 3.0 invoice and a Polish KSeF FA(2) invoice are read
// from their XML into Purser's document model (src/ap/reading.ts ApReading) by code; the model is not called for them,
// not to classify and not to read. A KSeF invoice is checked by its own sums (P_13 and P_14 make P_15, the lines make
// P_13), its currency and its account, and a correction (KOR) is a credit note, never paid. Fixtures: made by hand,
// labelled so (fixtures/ksef/, fixtures/peppol/). Breaks if a structured invoice reaches the model, if a field is read
// from anywhere but its XML place, or if a KSeF invoice whose sums do not add up lands ready.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { documentText } from "../src/ap/docText.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import { KSEF_FA2_NS, KSEF_RULES, receiveKsef } from "../src/ap/ksef.js";
import { receiveStructured } from "../src/ap/structured.js";
import type { Asker } from "../src/ap/read.js";
import { openDb, type DB } from "../src/db/open.js";

const fx = (path: string) => readFileSync(new URL(`../fixtures/${path}`, import.meta.url), "utf8");
const KSEF = fx("ksef/handcrafted-fa2-invoice.xml");
const UBL = fx("peppol/handcrafted-bergtex-invoice.xml");
const changed = (from: string, to: string, base = KSEF) => { expect(base).toContain(from); return base.replace(from, to); };

describe("a KSeF FA(2) invoice, read from its XML", () => {
  it("takes the fields from their FA(2) places into the document model", () => {
    const r = receiveKsef(KSEF);
    expect(KSEF).toContain(KSEF_FA2_NS);
    expect(r.reading).toEqual({
      vendor: "Tatra Outdoor Sp. z o.o.", vat_id: "PL1234567854", invoice_no: "FV/2026/11/042", issue_date: "2026-11-20", due_date: "2026-12-04",
      currency: "EUR", subtotal: "600.00", tax: "138.00", total: "738.00", iban: "PL61109010140000071219812874", bic: "WBKPPLPP",
      account_number: "", routing_type: "", routing_value: "", bank_country: "PL", reference: "FV/2026/11/042", gl_account: "",
    });
    expect(r.invoice.kind).toBe("invoice");
    expect(r.invoice.lines.map((l) => [l.name, l.quantity, l.net, l.percent])).toEqual([["Trekking poles, carbon", "10", "450.00", "23"], ["Freight to Rotterdam", "1", "150.00", "23"]]);
    expect(r.violations).toEqual([]);
    expect(r.findings).toEqual([]);
    expect(r.text).toContain("Total due EUR 738.00");
  });

  it("names each broken sum: P_15 against P_13 and P_14, P_13 against the lines, a line against quantity and price", () => {
    expect(receiveKsef(changed("<P_15>738.00</P_15>", "<P_15>783.00</P_15>")).violations.map((v) => v.rule)).toEqual(["KSEF-P15"]);
    expect(receiveKsef(changed("<P_13_1>600.00</P_13_1>", "<P_13_1>650.00</P_13_1>")).violations.map((v) => v.rule)).toEqual(expect.arrayContaining(["KSEF-P13-LINES", "KSEF-P15"]));
    expect(receiveKsef(changed("<P_11>450.00</P_11>", "<P_11>540.00</P_11>")).violations.map((v) => v.rule)).toEqual(expect.arrayContaining(["KSEF-LINE", "KSEF-P13-LINES"]));
    expect(receiveKsef(changed("<KodWaluty>EUR</KodWaluty>", "<KodWaluty>EURO</KodWaluty>")).violations.map((v) => v.rule)).toContain("KSEF-CURRENCY");
    expect(receiveKsef(changed("<NrRB>PL61109010140000071219812874</NrRB>", "<NrRB>PL61109010140000071219812875</NrRB>")).violations.map((v) => v.rule)).toContain("PURSER-IBAN");
    expect(receiveKsef(changed("<NIP>1234567854</NIP>", "<NIP>1234567855</NIP>")).violations.map((v) => v.rule)).toContain("KSEF-NIP");
  });

  it("reads a Polish 26-digit account number as its IBAN, and a correction (KOR) as a credit note", () => {
    expect(receiveKsef(changed("<NrRB>PL61109010140000071219812874</NrRB>", "<NrRB>61109010140000071219812874</NrRB>")).reading.iban).toBe("PL61109010140000071219812874");
    expect(receiveKsef(changed("<RodzajFaktury>VAT</RodzajFaktury>", "<RodzajFaktury>KOR</RodzajFaktury>")).invoice.kind).toBe("credit_note");
  });

  it("is refused when the XML is not an FA(2) invoice: another namespace, or no invoice number", () => {
    expect(() => receiveKsef(UBL)).toThrow(/not a KSeF FA\(2\) invoice/);
    expect(() => receiveStructured("<Faktura xmlns=\"urn:other\"/>")).toThrow(/neither a UBL invoice nor a KSeF FA\(2\) invoice/);
    expect(receiveKsef(changed("<P_2>FV/2026/11/042</P_2>", "<P_2></P_2>")).violations.map((v) => v.rule)).toContain("KSEF-P2");
  });

  it("dispatches by the root: UBL to the Peppol reader, FA(2) to the KSeF reader", () => {
    expect(receiveStructured(UBL).format).toBe("peppol-ubl");
    expect(receiveStructured(KSEF).format).toBe("ksef-fa2");
  });
});

describe("the payables inbox takes structured invoices in without the model", () => {
  const now = new Date("2026-11-21T10:00:00Z");
  let dir: string, db: DB, deps: InboxDeps, tasks: string[];
  /**
   * A reader that records every call. A structured invoice makes no read, classification or scan call; an irregular one
   * may still get the advisory review note every irregular invoice gets (src/ap/review.ts), which reads no field.
   */
  const counting: Asker = { ask: async (a, fallback) => { tasks.push(a.task); return { value: fallback(), source: "fallback", model: null, note: "counted" }; } } as Asker;
  const reads = () => tasks.filter((x) => /^ap\.(read|classify|scan):/.test(x));
  beforeEach(() => {
    tasks = [];
    dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "einvoice-"));
    db = openDb(":memory:");
    deps = { dir, reader: counting, now: () => now };
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_tatra', 'Tatra Outdoor Sp. z o.o.', '2874', ?, 'WBKPPLPP', 'EUR', 'SWIFT')").run(ibanSha("PL61109010140000071219812874"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const add = (xml: string, filename: string) => ingestDocument(db, deps, { bytes: Buffer.from(xml, "utf8"), filename, source: "api" });

  it("files a KSeF FA(2) invoice read from its XML: fields from the XML, read and classified by code, the model never called", async () => {
    const out = await add(KSEF, "fa2.xml");
    expect(out).toMatchObject({ kind: "invoice", invoice: { vendor: "Tatra Outdoor Sp. z o.o.", invoice_no: "FV/2026/11/042", total: "738.00", currency: "EUR", read_by: "ksef-fa2", classified_by: "ksef-fa2", doc_kind: "invoice", iban_last4: "2874" } });
    expect(tasks).toEqual([]);
    const doc = db.prepare("SELECT mime, meta_json, path FROM ap_documents").get() as { mime: string; meta_json: string; path: string };
    expect(doc.mime).toBe("application/xml");
    expect(JSON.parse(doc.meta_json)).toMatchObject({ format: "ksef-fa2" });
    expect((await documentText(readFileSync(doc.path), {})).text).toContain("Total due EUR 738.00");
  });

  it("files a UBL / Peppol BIS 3 invoice the same way, the model never called", async () => {
    const out = await add(UBL, "ubl.xml");
    expect(out).toMatchObject({ kind: "invoice", invoice: { read_by: "peppol-ubl", classified_by: "peppol-ubl", invoice_no: "BTX-2026-PE-001" } });
    expect(reads()).toEqual([]);
  });

  it("holds a KSeF invoice whose sums do not add up for a person, the rule named", async () => {
    const out = await add(changed("<P_15>738.00</P_15>", "<P_15>783.00</P_15>"), "fa2.xml");
    const inv = out.kind === "invoice" ? out.invoice : null;
    expect(inv?.status).not.toBe("ready");
    expect(inv?.findings.find((f) => f.code === "ksef_rule")?.detail).toMatch(/KSeF FA\(2\) rule KSEF-P15 broken/);
    expect(reads()).toEqual([]);
    expect(tasks.every((x) => x.startsWith("ap.review:"))).toBe(true);
  });
});

describe("KSeF's named rules", () => {
  it("names every rule the reader can break, and no rule it never checks", () => {
    const src = readFileSync(new URL("../src/ap/ksef.ts", import.meta.url), "utf8");
    const broken = new Set([...src.matchAll(/broke\("([A-Z0-9-]+)"/g)].map((m) => m[1]!));
    expect([...broken].sort()).toEqual(Object.keys(KSEF_RULES).sort());
  });
});
