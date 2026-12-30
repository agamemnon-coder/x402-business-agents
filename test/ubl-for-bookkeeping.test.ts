// A booked invoice or credit note as a UBL file for a bookkeeping package (30 Dec 2026; src/lib/ublCopy.ts, cloud/src/bookUbl.ts).
// The refusals first: such a file that comes back in is blocked and never paid, in this company or another, as XML or from a
// mailbox; nothing is made up for a document without a day or a known rate; no bank account is in it. Then: read back with
// Purser's own strict reader (UBL's XSD, the totals and VAT rules it checks) it says what was booked, to the cent.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ingestDocument } from "../src/ap/inbox.js";
import { payApInvoice } from "../src/ap/pay.js";
import { receivePeppol } from "../src/ap/peppol.js";
import type { Asker } from "../src/ap/read.js";
import { openDb } from "../src/db/open.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { VAT_CODES } from "../src/ledger/vat.js";
import { copyNote, noUbl, rateOf, ublCopy, type UblLine, type UblSource } from "../src/lib/ublCopy.js";
import { findingNl } from "../src/ui/i18n.js";
import { looksLikeUbl, readUbl } from "../src/workplace/ubl.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const NOW = new Date("2026-11-08T12:00:00Z");
const line = (net: number, vat: number, code: string, o: Partial<UblLine> = {}): UblLine => { const v = VAT_CODES[code]!; return { name: "Inkoop <a> & \"b\"", account: "4600", net_cents: net, vat_cents: vat, vat: { code, rate: v.rate, reverse: v.reverse === true, anyRate: v.anyRate === true }, ...o }; };
const src = (o: Partial<UblSource> = {}): UblSource => ({ kind: "invoice", id: "AP-0001", number: "BT-1", issue_date: "2026-11-05", due_date: "2026-11-19", currency: "EUR", supplier: { name: "Bergtex Textil GmbH", vat_id: "NL123456789B01" }, buyer: "Acme B.V.", credits: "", lines: [line(10_000, 2_100, "P21")], pdf: null, ...o });
/** What the reader says beside the mark that this is a copy. */
const back = (s: UblSource) => { const r = receivePeppol(Buffer.from(ublCopy(s))); return { ...r, other: r.findings.filter((f) => f.code !== "duplicate") }; };

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe("a file of Purser's that comes back in", () => {
  it("is blocked as a copy and never paid, also in a company that never saw the invoice; a credit note is never accepted", async () => {
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "ubl-back-")); dirs.push(dir);
    const db = openDb(":memory:"), awx = new FakeAirwallex(); await seedTreasury(db, awx, awx);
    const reader = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as unknown as Asker;
    for (const [i, s] of [src(), src({ number: "BT-2", pdf: await pdfOf("the supplier's own paper") }), src({ kind: "credit_note", number: "CN-1", credits: "BT-1" })].entries()) {
      const r = await ingestDocument(db, { dir, reader, now: () => NOW }, { bytes: Buffer.from(ublCopy(s)), filename: `x${i}.xml`, source: "upload" });
      if (r.kind !== "invoice") throw new Error(r.kind);
      expect(r.invoice.status).toBe("blocked");
      const f = r.invoice.findings.find((x) => x.code === "duplicate")!;
      expect(f).toMatchObject({ level: "block", detail: expect.stringContaining("made by Purser from the supplier's invoice (AP-0001)") });
      expect(findingNl(f)).toMatch(/door Purser gemaakt.*AP-0001.*nooit betaald/);
      await expect(payApInvoice(db, awx, r.invoice.id, NOW)).rejects.toThrow();
    }
    expect(db.prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 0 });
  });

  it("from a mailbox or a folder it is refused before its PDF is taken out; the supplier's own UBL is not", async () => {
    const pdf = await pdfOf("the supplier's own paper"), xml = ublCopy(src({ pdf }));
    expect(looksLikeUbl(Buffer.from(xml))).toBe(true);
    expect(() => readUbl(Buffer.from(xml))).toThrow(/made by Purser/);
    const theirs = xml.replaceAll("purser-copy:", "ref ");
    expect(Buffer.from(readUbl(Buffer.from(theirs)).pdf!.bytes).equals(Buffer.from(pdf))).toBe(true);
    expect(receivePeppol(Buffer.from(theirs)).findings.map((f) => f.code)).not.toContain("duplicate");
  });

  it("says itself that Purser made it, asks for no payment and names no account", () => {
    const xml = ublCopy(src()), r = back(src());
    expect(xml).not.toMatch(/PaymentMeans|IBAN|PayeeFinancialAccount/);
    expect(r.invoice.notes).toEqual([copyNote("AP-0001")]); expect(r.invoice.payments).toEqual([]); expect(r.reading.iban).toBe("");
  });
});

describe("what is not made up", () => {
  it("a document without a day, a number or a rate that fits is no file", () => {
    expect(noUbl(src({ issue_date: "" }))).toBe("date"); expect(noUbl(src({ number: " " }))).toBe("number"); expect(noUbl(src({ lines: [] }))).toBe("rate");
    expect(noUbl(src({ lines: [line(10_000, 1_234, "PF")] }))).toBe("rate"); expect(() => ublCopy(src({ issue_date: "" }))).toThrow(/date/);
    // One cent of net fits every rate, so none is named.
    expect(rateOf(line(1, 0, "PF"))).toBeNull(); expect(rateOf(line(10_000, 2_000, "PF"))).toBe(20); expect(rateOf(line(10_000, 1_900, "PF_DE19"))).toBe(19);
  });
});

describe("read back with Purser's own reader", () => {
  const cases: [string, Partial<UblSource>, [string, string, string, string][]][] = [
    ["one rate", {}, [["S", "21", "100.00", "21.00"]]],
    ["one cent", { lines: [line(1, 0, "P0")] }, [["E", "0", "0.01", "0.00"]]],
    ["three rates", { lines: [line(10_000, 2_100, "P21"), line(5_000, 450, "P9"), line(700, 0, "P0"), line(3_333, 700, "P21N")] }, [["S", "21", "133.33", "28.00"], ["S", "9", "50.00", "4.50"], ["E", "0", "7.00", "0.00"]]],
    ["reverse charge", { lines: [line(20_000, 0, "PRC_EU")], supplier: { name: "Lagerhaus Nord GmbH", vat_id: "DE987654321" } }, [["AE", "0", "200.00", "0.00"]]],
    ["dollars, no VAT id and no last day", { currency: "USD", due_date: "", supplier: { name: "US Inc", vat_id: "" }, lines: [line(7_500, 0, "PRC_NONEU")] }, [["AE", "0", "75.00", "0.00"]]],
    ["VAT of another country", { lines: [line(10_000, 2_000, "PF")], supplier: { name: "Atelier", vat_id: "FR12345678901" } }, [["S", "20", "100.00", "20.00"]]],
    ["a credit note", { kind: "credit_note", number: "CN-1", credits: "BT-1", lines: [line(5_000, 1_050, "P21"), line(100, 9, "P9")] }, [["S", "21", "50.00", "10.50"], ["S", "9", "1.00", "0.09"]]],
    ["a credit note without a bill", { kind: "credit_note", number: "CN-2" }, [["S", "21", "100.00", "21.00"]]],
  ];
  it.each(cases)("%s: valid against the XSD, every rule holds, the same amounts", (_n, o, vat) => {
    const s = src(o), r = back(s), net = s.lines.reduce((n, l) => n + l.net_cents, 0), tax = s.lines.reduce((n, l) => n + l.vat_cents, 0);
    expect(r.violations).toEqual([]); expect(r.other.map((f) => f.code)).toEqual([]);
    expect(r.invoice.vat.map((v) => [v.category, v.percent, v.taxable, v.tax])).toEqual(vat);
    expect(r.reading).toMatchObject({ vendor: s.supplier.name, vat_id: s.supplier.vat_id, invoice_no: s.number, issue_date: s.issue_date, currency: s.currency, subtotal: (net / 100).toFixed(2), tax: (tax / 100).toFixed(2), total: ((net + tax) / 100).toFixed(2) });
    expect([r.invoice.kind, r.invoice.credits ?? ""]).toEqual([s.kind, s.credits]); expect(r.invoice.lines).toHaveLength(s.lines.length);
  });

  it("keeps awkward names as they are, and no character XML cannot hold", () => {
    const r = back(src({ number: "A&B <1>", supplier: { name: "Müller & \"Söhne\" <GmbH>\u0000\u0007 😀", vat_id: "x" } }));
    expect(r.reading).toMatchObject({ vendor: "Müller & \"Söhne\" <GmbH> 😀", invoice_no: "A&B <1>", vat_id: "" }); expect(r.invoice.lines[0]!.name).toBe("Inkoop <a> & \"b\"");
  });
});

describe("in Purser Cloud", () => {
  let c: TestCloud, A: TestTenant, B: TestTenant;
  beforeAll(async () => { c = testCloud({ engine: true }); A = await c.tenant("northwind"); B = await c.tenant("bravo"); await c.env.sql.run("UPDATE tenants SET name = 'Acme & Zn' WHERE id = ?", [A.id]); }, 60_000);
  afterAll(() => c.close());
  const paper = (no: string, o: { credit?: boolean; date?: string; net?: string; vat?: string; total?: string } = {}) => ["Bergtex Textil GmbH", "VAT ID: NL123456789B01", `${o.credit ? "CREDIT NOTE" : "INVOICE"} ${no}`, `Invoice date: ${o.date ?? "5 November 2026"}`, ...(o.credit ? [] : ["Due date: 19 November 2026"]), `Subtotal EUR ${o.net ?? "100.00"}`, `VAT 21% EUR ${o.vat ?? "21.00"}`, `Total ${o.credit ? "" : "due "}EUR ${o.total ?? "121.00"}`, "IBAN: DE89 3704 0044 0532 0130 00", "BIC: COBADEFFXXX"].join("\n");
  const upload = async (text: string) => { const pdf = Buffer.from(await pdfOf(text)); const r = await c.req("POST", "/v1/engine/documents", { key: A.key, body: { filename: "b.pdf", base64: pdf.toString("base64") } }); await c.req("POST", "/v1/engine/sync", { key: A.session }); return { id: (r.json.invoice as { id: string }).id, pdf }; };
  const names = (zip: Buffer) => { const out: string[] = []; for (let i = 0; zip.readUInt32LE(i) === 0x04034b50;) { const n = zip.readUInt16LE(i + 26); out.push(zip.subarray(i + 30, i + 30 + n).toString()); i += 30 + n + zip.readUInt32LE(i + 18); } return out; };

  it("one by one: with the supplier's own PDF to the byte; not before it is booked, not for another company, and it comes back blocked", async () => {
    const a = await upload(paper("BT-31")), cn = await upload(paper("CN-31", { credit: true, net: "50.00", vat: "10.50", total: "60.50" }));
    const get = (id: string, key = A.key) => c.req("GET", `/v1/invoices/${id}/ubl`, { key });
    const r = await get(a.id); expect(r.status).toBe(200);
    expect([r.res.headers.get("content-type"), r.res.headers.get("x-purser-pdf"), r.res.headers.get("content-disposition")]).toEqual(["application/xml; charset=utf-8", "true", `attachment; filename="${a.id}_Bergtex-Textil-GmbH_BT-31.xml"`]);
    const xml = await r.res.text(), read = receivePeppol(Buffer.from(xml));
    expect(read.violations).toEqual([]); expect(read.reading.total).toBe("121.00"); expect(read.invoice.buyer.name).toBe("Acme & Zn"); expect(xml).not.toMatch(/DE89|3704 ?0044/);
    expect(Buffer.from(/filename="[^"]+">([^<]+)</.exec(xml)![1]!, "base64").equals(a.pdf)).toBe(true);
    expect((await get(cn.id)).json).toMatchObject({ code: "not_booked" }); expect((await get(a.id, B.key)).status).toBe(404); expect((await get("AP-9999")).status).toBe(404);
    expect((await c.req("POST", `/v1/engine/invoices/${cn.id}/accept-credit`, { key: A.session, body: { note: "called" } })).status).toBe(200);
    expect(receivePeppol(Buffer.from(await (await get(cn.id)).res.text())).invoice.kind).toBe("credit_note");
    const again = await c.req("POST", "/v1/engine/documents", { key: A.key, body: { filename: "b.xml", base64: Buffer.from(xml).toString("base64") } });
    expect(again.json.invoice).toMatchObject({ status: "blocked", payable: false });
  });

  it("as a ZIP from the files page: once, by the same rule as every file, and the same to the byte again", async () => {
    const make = () => c.req("POST", "/v1/books/files", { key: A.session, body: { format: "ubl", what: "bills", scope: "new" } }), r = await make();
    expect(r.status, JSON.stringify(r.json)).toBe(200); expect((r.json.files as unknown[])[0]).toMatchObject({ format: "ubl", bills: 1, credits: 1, name: expect.stringMatching(/\.zip$/) });
    const file = async () => { const f = await c.req("GET", `/v1/books/files/${r.json.n}/file`, { key: A.key }); expect([f.status, f.res.headers.get("content-type")]).toEqual([200, "application/zip"]); return Buffer.from(await f.res.arrayBuffer()); }, one = await file();
    expect(names(one)).toEqual(["LEES-MIJ_READ-ME.txt", expect.stringMatching(/^AP-\d+_Bergtex-Textil-GmbH_BT-31\.xml$/), expect.stringMatching(/_CN-31\.xml$/)]);
    await upload(paper("BT-32", { net: "10.00", vat: "2.10", total: "12.10" })); expect((await file()).equals(one)).toBe(true);
    const next = await make(); expect((next.json.files as unknown[])[0]).toMatchObject({ bills: 1, credits: 0 }); expect((await make()).json).toMatchObject({ code: "nothing_new" });
    expect((await c.req("GET", "/v1/export/csv/ubl/bills", { key: A.key })).status).toBe(404);
  });
});
