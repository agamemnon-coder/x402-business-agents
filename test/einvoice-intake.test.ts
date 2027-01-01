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
import { payApInvoice } from "../src/ap/pay.js";
import { receivePeppol } from "../src/ap/peppol.js";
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
    // Credit (5) is no transfer either, nor is a form the schema does not have.
    for (const form of ["5", "06", "9"]) expect(codes("<FormaPlatnosci>6", `<FormaPlatnosci>${form}`), form).toEqual([["ksef_not_a_transfer", "review"]]);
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

  it("files a KSeF FA(2) invoice read from its XML: fields from the XML, read and classified by code, the model never asked what it says", async () => {
    const out = await add(KSEF, "fa2.xml");
    expect(out).toMatchObject({ kind: "invoice", invoice: { vendor: "Tatra Outdoor Sp. z o.o.", invoice_no: "FV/2026/11/042", total: "738.00", currency: "EUR", read_by: "ksef-fa2", classified_by: "ksef-fa2", doc_kind: "invoice", iban_last4: "2874" } });
    // Only the note beside a bill that something is said of: Polish VAT on a first bill (1 Jan 2027, src/ap/vatExpected.ts).
    expect(tasks).toEqual(["ap.review:AP-0001"]);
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

/** What an e-invoice says is set off against it, or paid on account (24 Dec 2026): a person decides, code never pays less or more by its own sum. */
describe("an e-invoice that settles other sums, or leaves a payment on account out of its totals", () => {
  const now = new Date("2026-11-21T10:00:00Z");
  const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "none" }) } as Asker;
  let dir: string, db: DB;
  beforeEach(() => {
    dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "einvoice-paid-"));
    db = openDb(":memory:");
    const add = db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES (?, ?, ?, ?, ?, 'EUR', 'SWIFT')");
    add.run("ben_tatra", "Tatra Outdoor Sp. z o.o.", "2874", ibanSha("PL61109010140000071219812874"), "WBKPPLPP");
    add.run("ben_bergtex", "Bergtex Textil GmbH", "3000", ibanSha("DE89370400440532013000"), "COBADEFFXXX");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const intake = async (xml: string) => {
    const out = await ingestDocument(db, { dir, reader: parserOnly, now: () => now }, { bytes: Buffer.from(xml, "utf8"), filename: "e.xml", source: "api" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    return out.invoice;
  };
  const settling = (xml: string) => changed("<Platnosc>", `<Rozliczenie>${xml}</Rozliczenie><Platnosc>`);
  const CASES: [string, string, RegExp, string][] = [
    ["deductions and another amount to pay", settling("<Odliczenia><Kwota>238.00</Kwota><Powod>Zaliczka</Powod></Odliczenia><SumaOdliczen>238.00</SumaOdliczen><DoZaplaty>500.00</DoZaplaty>"), /deductions EUR 238\.00.*to pay EUR 500\.00.*EUR 738\.00/, "Settlement: deductions EUR 238.00 (Zaliczka), to pay EUR 500.00"],
    ["charges on top", settling("<Obciazenia><Kwota>62.00</Kwota><Powod>Kaucja</Powod></Obciazenia><SumaObciazen>62.00</SumaObciazen><DoZaplaty>800.00</DoZaplaty>"), /charges EUR 62\.00.*to pay EUR 800\.00/, "Settlement: charges EUR 62.00 (Kaucja), to pay EUR 800.00"],
    ["overpaid", settling("<SumaOdliczen>900.00</SumaOdliczen><DoRozliczenia>162.00</DoRozliczenia>"), /overpaid or to be settled EUR 162\.00/, "Settlement: deductions EUR 900.00, overpaid or to be settled EUR 162.00"],
    ["a deduction beside a printed sum of zero", settling("<Odliczenia><Kwota>238.00</Kwota><Powod>Zaliczka</Powod></Odliczenia><SumaOdliczen>0.00</SumaOdliczen>"), /deductions EUR 0\.00, of which EUR 238\.00 \(Zaliczka\)/, "Settlement: deductions EUR 0.00, of which EUR 238.00 (Zaliczka)"],
    ["the same, and the full total to pay", settling("<Odliczenia><Kwota>238.00</Kwota><Powod>Zaliczka</Powod></Odliczenia><SumaOdliczen>0.00</SumaOdliczen><DoZaplaty>738.00</DoZaplaty>"), /EUR 238\.00.*to pay EUR 738\.00/, "Settlement: deductions EUR 0.00, of which EUR 238.00 (Zaliczka), to pay EUR 738.00"],
    ["a charge beside a printed sum of zero", settling("<Obciazenia><Kwota>62.00</Kwota></Obciazenia><SumaObciazen>0.00</SumaObciazen>"), /charges EUR 0\.00, of which EUR 62\.00/, "Settlement: charges EUR 0.00, of which EUR 62.00"],
    ["a deduction that is no number beside a sum of zero", settling("<Odliczenia><Kwota>238,00</Kwota></Odliczenia><SumaOdliczen>0.00</SumaOdliczen>"), /of which EUR 238,00/, "Settlement: deductions EUR 0.00, of which EUR 238,00"],
    ["another amount to pay in a second settlement", settling("<DoZaplaty>738.00</DoZaplaty></Rozliczenie><Rozliczenie><DoZaplaty>500.00</DoZaplaty>"), /to pay EUR 738\.00, to pay EUR 500\.00/, "Settlement: to pay EUR 738.00, to pay EUR 500.00"],
    ["another amount to pay, nothing else said", settling("<DoZaplaty>500.00</DoZaplaty>"), /to pay EUR 500\.00/, "Settlement: to pay EUR 500.00"],
  ];
  it.each(CASES)("KSeF: %s", async (_what, xml, says, line) => {
    const r = receiveKsef(xml);
    expect(r.findings.filter((f) => f.code === "ksef_settlement")).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({ code: "ksef_settlement", level: "review", detail: expect.stringMatching(says) });
    expect(r.findings[0]!.detail).toMatch(/a person/);
    expect(r.text.split("\n")).toContain(line);
    // The amount stays the invoice's own: code works out no other one.
    expect(r.reading.total).toBe("738.00");
    const inv = await intake(xml);
    expect(inv).toMatchObject({ status: "needs_review", total: "738.00" });
    await expect(payApInvoice(db, {} as never, inv.id, now)).rejects.toThrow(/not ready to pay/);
    const [again] = await recheck(db, { now: () => now }, [inv.id]);
    expect(again!.findings.map((f) => f.code)).toContain("ksef_settlement");
  });

  it("KSeF: a person cannot clear a settlement into paying the whole invoice", () => {
    expect(holdWays(receiveKsef(settling("<DoZaplaty>500.00</DoZaplaty>")).findings)).toMatchObject({ clear: false, next: "reject" });
  });

  it("KSeF: a settlement that comes to the same amount, and marks that say nothing was paid, hold nothing", () => {
    expect(receiveKsef(settling("<DoZaplaty>738.00</DoZaplaty>")).findings).toEqual([]);
    expect(receiveKsef(settling("<SumaOdliczen>0.00</SumaOdliczen><DoZaplaty>738</DoZaplaty>")).findings).toEqual([]);
  });

  it("KSeF: an amount to pay that is no number is held, never read as nothing", () => {
    expect(receiveKsef(settling("<DoZaplaty>500,00</DoZaplaty>")).findings.map((f) => f.code)).toEqual(["ksef_settlement"]);
  });

  it("KSeF: the plain invoice is ready, as before", async () => expect((await intake(KSEF)).status).toBe("ready"));

  it("KSeF: an account in a second payment block is one more account, and a person chooses", () => {
    const xml = changed("</Platnosc>", "</Platnosc><Platnosc><FormaPlatnosci>6</FormaPlatnosci><RachunekBankowy><NrRB>DE89370400440532013000</NrRB></RachunekBankowy></Platnosc>");
    expect(receiveKsef(xml).findings.map((f) => f.code)).toContain("ksef_several_accounts");
  });

  const paidUbl = changed("</cac:PaymentTerms>", '</cac:PaymentTerms><cac:PrepaidPayment><cbc:PaidAmount currencyID="EUR">300.00</cbc:PaidAmount></cac:PrepaidPayment>', UBL);
  it("UBL: a payment already made that the totals do not take off is held", async () => {
    const r = receivePeppol(paidUbl);
    expect(r.findings).toEqual([expect.objectContaining({ code: "peppol_prepaid", level: "review", detail: expect.stringMatching(/EUR 300\.00.*EUR 797\.30/) })]);
    expect(r.text).toContain("Already paid: EUR 300.00");
    const inv = await intake(paidUbl);
    expect(inv).toMatchObject({ status: "needs_review", total: "797.30" });
    await expect(payApInvoice(db, {} as never, inv.id, now)).rejects.toThrow(/not ready to pay/);
  });

  it("UBL: an invoice to be paid in cash (payment means 10) is held, never paid by transfer", async () => {
    const xml = UBL.replace(/(?<=<cbc:PaymentMeansCode[^>]*>)\d+(?=<)/, "10");
    expect((await intake(xml)).status).toBe("needs_review");
    expect(receivePeppol(xml).findings).toEqual([expect.objectContaining({ code: "peppol_not_a_transfer", detail: expect.stringMatching(/code 10 \(cash\)/) })]);
  });

  it.each([["20", "cheque"], ["97", "set off between the two companies"]])("UBL: payment means %s, %s, is held, never paid by transfer too", async (code, words) => {
    const xml = UBL.replace(/(<cbc:PaymentMeansCode[^>]*>)\d+(<)/, `$1${code}$2`);
    expect(receivePeppol(xml).findings).toEqual([expect.objectContaining({ code: "peppol_not_a_transfer", detail: expect.stringContaining(`code ${code} (${words})`) })]);
    expect((await intake(xml)).status).toBe("needs_review");
  });

  it.each(["48", "54", "55"])("UBL: an invoice paid by card (payment means %s) is held, never paid once more by transfer", async (code) => {
    const xml = UBL.replace(/(<cbc:PaymentMeansCode[^>]*>)\d+(<)/, `$1${code}$2`);
    expect(xml).not.toBe(UBL);
    expect(receivePeppol(xml).findings.map((f) => f.code)).toEqual(["peppol_not_a_transfer"]);
    expect((await intake(xml)).status).toBe("needs_review");
  });
});

describe("KSeF's named rules", () => {
  it("names every rule the reader can break, and no rule it never checks", () => {
    const src = readFileSync(new URL("../src/ap/ksef.ts", import.meta.url), "utf8");
    const broken = new Set([...src.matchAll(/broke\("([A-Z0-9-]+)"/g)].map((m) => m[1]!));
    expect([...broken].sort()).toEqual(Object.keys(KSEF_RULES).sort());
  });
});
