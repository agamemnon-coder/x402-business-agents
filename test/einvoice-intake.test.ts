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
import { ingestDocument, recheck, type InboxDeps } from "../src/ap/inbox.js";
import { KSEF_FA2_NS, KSEF_RULES, receiveKsef } from "../src/ap/ksef.js";
import { receiveStructured } from "../src/ap/structured.js";
import type { Asker } from "../src/ap/read.js";
import { openDb, type DB } from "../src/db/open.js";
import { holdWays } from "../src/lib/holdClear.js";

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

  it("holds an invoice that contradicts itself: a field written twice, a factor's account, paid by card", () => {
    const codes = (from: string, to: string) => receiveKsef(changed(from, to)).findings.map((f) => [f.code, f.level]);
    expect(receiveKsef(KSEF).findings).toEqual([]);
    const twice: [string, string][] = [
      ["<P_15>738.00</P_15>", "<P_15>38.00</P_15>"], ["<KodWaluty>EUR</KodWaluty>", "<KodWaluty>PLN</KodWaluty>"], ["<RodzajFaktury>VAT</RodzajFaktury>", "<RodzajFaktury>KOR</RodzajFaktury>"],
      ["<P_2>FV/2026/11/042</P_2>", "<P_2>FV/2026/11/043</P_2>"], ["<NIP>1234567854</NIP>", "<NIP>5260250274</NIP>"], ["<Nazwa>Tatra Outdoor Sp. z o.o.</Nazwa>", "<Nazwa>Other Sp. z o.o.</Nazwa>"],
      ["<NrRB>PL61109010140000071219812874</NrRB>", "<NrRB>DE89370400440532013000</NrRB>"], ["<FormaPlatnosci>6</FormaPlatnosci>", "<FormaPlatnosci>2</FormaPlatnosci>"],
    ];
    for (const [first, second] of twice) {
      const r = receiveKsef(changed(first, `${first}${second}`));
      expect(r.violations.map((v) => v.rule), second).toContain("KSEF-ONCE");
      expect(r.findings.find((f) => f.detail.includes("KSEF-ONCE"))?.level, second).toBe("review");
    }
    expect(codes("</Platnosc>", "<RachunekBankowyFaktora><NrRB>PL61109010140000071219812874</NrRB></RachunekBankowyFaktora></Platnosc>")).toEqual([["ksef_third_party", "review"]]);
    for (const form of ["1", "2", "3", "4", "7"]) expect(codes("<FormaPlatnosci>6", `<FormaPlatnosci>${form}`), form).toEqual([["ksef_not_a_transfer", "review"]]);
    expect(codes("<FormaPlatnosci>6</FormaPlatnosci>", "<PlatnoscInna>1</PlatnoscInna><OpisPlatnosci>barter</OpisPlatnosci>")).toEqual([["ksef_not_a_transfer", "review"]]);
    expect(codes("<FormaPlatnosci>6", "<FormaPlatnosci>5")).toEqual([]);
    // What stands in words, in the footer or an extra description, reaches the checks on words, line by line.
    const says = "This invoice was already paid.\nOur bank details have changed.";
    expect(receiveKsef(changed("</Faktura>", `<Stopka><Informacje><StopkaFaktury>${says}</StopkaFaktury></Informacje></Stopka></Faktura>`)).text).toContain(`\n${says}\n`);
    expect(receiveKsef(changed("</Platnosc>", `</Platnosc><DodatkowyOpis><Klucz>Uwaga</Klucz><Wartosc>${says}</Wartosc></DodatkowyOpis>`)).text).toContain(`\nUwaga ${says}\n`);
    // Every name and value of it, on one line and with nothing put between them.
    const more = "<Klucz>Model</Klucz><Wartosc>X-200</Wartosc><Wartosc>Our bank details</Wartosc><Klucz>have changed</Klucz>";
    expect(receiveKsef(changed("</Platnosc>", `</Platnosc><DodatkowyOpis>${more}</DodatkowyOpis>`)).text).toContain("\nModel X-200 Our bank details have changed\n");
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

  // 24 Dec 2026 (review): a reading beside an item stood below the total, where any larger figure is a question of what is owed.
  it("a meter reading or a quantity beside an item asks for nothing; a request to pay more, or a larger sum in the invoice's own note, still waits for a person", async () => {
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_bergtex', 'Bergtex Textil GmbH', '3000', ?, 'COBADEFFXXX', 'EUR', 'SEPA')").run(ibanSha("DE89370400440532013000"));
    let n = 0;
    const codes = async (base: string, from: string, to: string) => {
      const out = await add(changed(from, to, base).replaceAll(base === UBL ? "BTX-2026-PE-001" : "FV/2026/11/042", `N-${String(++n).repeat(4)}`), "x.xml");
      return out.kind === "invoice" ? [out.invoice.status, out.invoice.findings.filter((f) => f.level === "review").map((f) => f.code)] : out.kind;
    };
    const line = (says: string) => codes(UBL, '<cbc:InvoicedQuantity unitCode="C62">10', `<cbc:Note>${says}</cbc:Note><cbc:InvoicedQuantity unitCode="C62">10`);
    const extra = (says: string) => codes(KSEF, "</Platnosc>", `</Platnosc><DodatkowyOpis><Klucz>Stan licznika</Klucz><Wartosc>${says}</Wartosc></DodatkowyOpis>`);
    for (const says of ["Verbruik 1.234,56 kWh", "Zählerstand 12345,67", "1.500,00 GB data"]) expect((await line(says))[1], says).not.toContain("ambiguous_total");
    expect(await extra("12345,67")).toEqual(["ready", []]);
    await recheck(db, deps, (db.prepare("SELECT id FROM ap_invoices").all() as { id: string }[]).map((x) => x.id));
    expect(db.prepare("SELECT status FROM ap_invoices WHERE vendor LIKE 'Tatra%'").all()).toEqual([{ status: "ready" }]);
    for (const says of ["Please pay EUR 1,950.00 instead", "Просимо переказати € 1 950,00", "Nog open: 1.950,00 euro"]) expect((await line(says))[1], says).toContain("ambiguous_total");
    expect((await extra("Please pay EUR 1,950.00 instead"))[1]).toContain("ambiguous_total");
    expect((await codes(UBL, "<cbc:DocumentCurrencyCode", "<cbc:Note>Openstaand: 1.950,00</cbc:Note><cbc:DocumentCurrencyCode"))[1]).toContain("ambiguous_total");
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

describe("a KSeF invoice that says it was paid, whole or in part (outside reading of 24 Dec 2026)", () => {
  const DUE = "<TerminPlatnosci>";
  const marked = (marks: string, base = KSEF) => changed(DUE, `${marks}${DUE}`, base);
  const PAID = "<Zaplacono>1</Zaplacono><DataZaplaty>2026-11-20</DataZaplaty>";
  const PART = "<ZnacznikZaplatyCzesciowej>1</ZnacznikZaplatyCzesciowej><ZaplataCzesciowa><KwotaZaplatyCzesciowej>300.00</KwotaZaplatyCzesciowej><DataZaplatyCzesciowej>2026-11-20</DataZaplatyCzesciowej></ZaplataCzesciowa>";
  const now = new Date("2026-11-21T10:00:00Z");
  const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
  const codes = (xml: string) => receiveKsef(xml).findings.map((f) => f.code);

  it("holds one marked paid (Zaplacono), and says when it says it was", () => {
    const hit = receiveKsef(marked(PAID)).findings;
    expect(hit).toEqual([{ code: "paid_claim", level: "review", detail: expect.stringMatching(/already paid.*Zaplacono.*2026-11-20/) as unknown as string }]);
  });

  it("holds one paid in part, names what was paid, and never works out a rest: the amount stays the invoice's own", () => {
    const r = receiveKsef(marked(PART));
    expect(r.findings).toEqual([{ code: "ksef_part_paid", level: "review", detail: expect.stringMatching(/part of this invoice is already paid.*EUR 300\.00.*does not work out the rest/) as unknown as string }]);
    expect(r.reading.total).toBe("738.00");
    expect(JSON.stringify(r)).not.toContain("438.00");
  });

  it("holds any trace of a payment, however the mark is written: a date or a part alone, an odd value, paid in several parts, a second Platnosc", () => {
    expect(codes(marked("<DataZaplaty>2026-11-20</DataZaplaty>"))).toEqual(["paid_claim"]);
    expect(codes(marked("<Zaplacono>tak</Zaplacono>"))).toEqual(["paid_claim"]);
    expect(codes(marked("<ZnacznikZaplatyCzesciowej>1</ZnacznikZaplatyCzesciowej>"))).toEqual(["ksef_part_paid"]);
    expect(codes(marked("<ZaplataCzesciowa><KwotaZaplatyCzesciowej>x</KwotaZaplatyCzesciowej></ZaplataCzesciowa>"))).toEqual(["ksef_part_paid"]);
    // FA(3)'s own value for "paid in full, in several parts": held as paid.
    expect(codes(marked("<ZnacznikZaplatyCzesciowej>2</ZnacznikZaplatyCzesciowej>"))).toEqual(["paid_claim", "ksef_part_paid"]);
    expect(codes(changed("</Platnosc>", `</Platnosc><Platnosc>${PAID}</Platnosc>`))).toEqual(["ksef_rule", "paid_claim"]); // written twice: a question of its own
    // The control: an invoice with no mark is not held for one.
    expect(codes(KSEF)).toEqual([]);
  });

  it("a person cannot clear a part payment into paying the whole invoice; a paid mark takes a person's passkey", () => {
    expect(holdWays(receiveKsef(marked(PART)).findings)).toMatchObject({ clear: false, because: "ksef_part_paid", next: "reject" });
    expect(holdWays(receiveKsef(marked(PAID)).findings)).toMatchObject({ clear: true });
  });

  it("an FA(3) document is not read as FA(2): refused, nothing filed", () => {
    expect(() => receiveStructured(KSEF.replaceAll(KSEF_FA2_NS, "http://crd.gov.pl/wzor/2025/06/25/13775/"))).toThrow(/neither a UBL invoice nor a KSeF FA\(2\) invoice/);
  });

  for (const [what, marks, code] of [["paid", PAID, "paid_claim"], ["paid in part", PART, "ksef_part_paid"]] as const) {
    it(`in the inbox: one ${what} is not ready to pay, on arrival and when it is checked again`, async () => {
      const dir2 = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "einvoice-paid-"));
      try {
        const db2 = openDb(":memory:");
        db2.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_tatra', 'Tatra Outdoor Sp. z o.o.', '2874', ?, 'WBKPPLPP', 'EUR', 'SWIFT')").run(ibanSha("PL61109010140000071219812874"));
        const d2: InboxDeps = { dir: dir2, reader: parserOnly, now: () => now };
        const out = await ingestDocument(db2, d2, { bytes: Buffer.from(marked(marks), "utf8"), filename: "fa2.xml", source: "api" });
        const inv = out.kind === "invoice" ? out.invoice : null;
        expect(inv?.status).toBe("needs_review");
        expect(inv?.findings.map((f) => f.code)).toContain(code);
        const [again] = await recheck(db2, d2, [inv!.id]);
        expect(again?.status ?? inv?.status).toBe("needs_review");
      } finally { rmSync(dir2, { recursive: true, force: true }); }
    });
  }
});

describe("KSeF's named rules", () => {
  it("names every rule the reader can break, and no rule it never checks", () => {
    const src = readFileSync(new URL("../src/ap/ksef.ts", import.meta.url), "utf8");
    const broken = new Set([...src.matchAll(/broke\("([A-Z0-9-]+)"/g)].map((m) => m[1]!));
    expect([...broken].sort()).toEqual(Object.keys(KSEF_RULES).sort());
  });
});
