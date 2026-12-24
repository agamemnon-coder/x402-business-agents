// "Check your last year" (src/auditfile, src/redesign/auditCheck.ts): the audit file read, refused and checked. Made-up
// companies only. The browser half (nothing leaves the computer) is test/browser/audit-check.check.ts.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { check, moneyText, numberKey, type Report } from "../src/auditfile/check.js";
import { exampleOne, type Example } from "../src/auditfile/exampleOne.js";
import { exampleTwo } from "../src/auditfile/exampleTwo.js";
import { LIMITS, auditReader, centsOf, dateOf, encodingOf, factsOf, plain, readAuditFile, type AuditFileError } from "../src/auditfile/read.js";
import { auditCheckCsp, auditCheckPage } from "../src/redesign/auditCheck.js";
import { exampleHold } from "./fixtures/auditfile/exampleHold.js";

const read = (xaf: string, piece = 0) => {
  const r = auditReader();
  if (!piece) r.push(xaf); else for (let i = 0; i < xaf.length; i += piece) r.push(xaf.slice(i, i + piece));
  return factsOf(r.end());
};
const refused = (f: () => unknown): string => { try { f(); } catch (e) { return (e as AuditFileError).code; } return "read"; };

type Row = [supplier: string, number: string, date: string, euros: number, account?: string];
/** A small file: bills (below 0: credit notes), payments (below 0: money back), the suppliers they name. */
function file(o: { bills?: Row[]; pays?: Row[]; names?: Record<string, string>; vat?: Record<string, string>; open?: Record<string, number>; noOpening?: boolean }): string {
  const ids = [...new Set([...(o.bills ?? []), ...(o.pays ?? [])].map((r) => r[0]))];
  const line = (n: number, acc: string, cents: number, r: Row, withSupplier: boolean) => `<trLine><nr>${n}</nr><accID>${acc}</accID><docRef>D</docRef><effDate>${r[2]}</effDate><amnt>${(Math.abs(cents) / 100).toFixed(2)}</amnt><amntTp>${cents < 0 ? "C" : "D"}</amntTp>${withSupplier ? `<custSupID>${r[0]}</custSupID>${r[1] ? `<invRef>${r[1]}</invRef>` : ""}` : ""}${withSupplier && r[4] ? `<offsetBankAccNr>${r[4]}</offsetBankAccNr>` : ""}</trLine>`;
  const journal = (id: string, tp: string, rows: Row[], sign: number, other: string) => `<journal><jrnID>${id}</jrnID><desc>${id}</desc><jrnTp>${tp}</jrnTp>${rows.map((r, i) => { const c = Math.round(r[3] * 100) * sign; return `<transaction><nr>${i + 1}</nr><periodNumber>1</periodNumber><trDt>${r[2]}</trDt>${line(1, "1600", c, r, true)}${line(2, other, -c, r, false)}</transaction>`; }).join("")}</journal>`;
  return `<?xml version="1.0" encoding="UTF-8"?><auditfile xmlns="http://www.odb.belastingdienst.nl/x/XmlauditfileXAF_4.0"><header><fiscalYear>2025</fiscalYear><startDate>2025-01-01</startDate><endDate>2025-12-31</endDate><curCode>EUR</curCode></header><company><companyName>Voorbeeld</companyName><customersSuppliers>${ids.map((id) => `<customerSupplier><custSupID>${id}</custSupID><custSupName>${o.names?.[id] ?? `Firma ${id}`}</custSupName>${o.vat?.[id] ? `<taxRegIdent>${o.vat[id]}</taxRegIdent>` : ""}<custSupTp>S</custSupTp>${o.noOpening ? "" : `<opBalDesc>${(o.open?.[id] ?? 0).toFixed(2)}</opBalDesc><opBalTp>C</opBalTp>`}</customerSupplier>`).join("")}</customersSuppliers><generalLedger><ledgerAccount><accID>1600</accID><accDesc>Crediteuren</accDesc><accTp>B</accTp></ledgerAccount><ledgerAccount><accID>1100</accID><accDesc>Bank</accDesc><accTp>B</accTp></ledgerAccount><ledgerAccount><accID>4000</accID><accDesc>Kosten</accDesc><accTp>P</accTp></ledgerAccount></generalLedger><transactions>${journal("INK", "P", o.bills ?? [], -1, "4000")}${journal("BNK", "B", o.pays ?? [], 1, "1100")}</transactions></company></auditfile>`;
}
const kinds = (o: Parameters<typeof file>[0]) => check(read(file(o))).findings.map((x) => x.kind);

describe("an audit file, read", () => {
  it("gives the same facts whole and in pieces of any size", () => {
    const { xaf } = exampleOne(), whole = read(xaf);
    for (const n of [1, 7, 4096]) expect(read(xaf, n)).toEqual(whole);
    expect(whole).toMatchObject({ version: "3.2", year: "2025", currency: "EUR", company: "Voorbeeld Installatie B.V." });
    expect(whole.seen).toMatchObject({ creditorAccounts: ["1600"], guessedAccounts: false, unread: 0 });
  });

  it("reads amounts as whole cents and only real dates", () => {
    expect(["1234.5", "0.29", "-10", "1,05", "1.005", "+3.00", ".50", "7."].map(centsOf)).toEqual([123450, 29, -1000, 105, 101, 300, 50, 700]);
    for (const bad of ["", "1e9", "0x10", "1.2.3", "NaN", "12 000", ".", "-", "1,234", "99999999999999"]) expect(centsOf(bad), bad).toBeNull();
    expect(["2025-02-28", "2025-02-28T10:00:00Z", "2025-02-30", "2025-13-01", "28-02-2025", "0000-00-00"].map(dateOf)).toEqual(["2025-02-28", "2025-02-28", "", "", "", ""]);
  });

  it("goes by element names: a prefix, comments, CDATA, empty elements and entities are read", () => {
    const x = file({ bills: [["1", "A-1", "2025-03-01", 10]], names: { 1: "Jansen &amp; <![CDATA[<Zn>]]> &#233;" } });
    expect(read(x).suppliers[0]!.name).toBe("Jansen & <Zn> é");
    const prefixed = x.replace(/<(\/?)([a-zA-Z])/g, "<$1x:$2").replace("<x:Zn>", "<Zn>").replace("<x:auditfile xmlns=", "<x:auditfile xmlns:x=").replace("<header>", "<header><!-- a -- b --><empty/>");
    expect(read(prefixed)).toEqual(read(x));
  });

  it("reads the encoding the file says, and UTF-16 by its mark", async () => {
    const text = file({ bills: [["1", "A-1", "2025-03-01", 10]], names: { 1: "Café" } });
    async function* one(b: Uint8Array) { for (let i = 0; i < b.length; i += 333) yield b.subarray(i, i + 333); }
    const latin = Buffer.from(text.replace("UTF-8", "windows-1252"), "latin1"), wide = Buffer.from(`\ufeff${text}`, "utf16le");
    for (const b of [Buffer.from(text), Buffer.from(`\ufeff${text}`), latin, wide]) expect((await readAuditFile(b.length, one(b))).suppliers[0]!.name).toBe("Café");
    expect(() => encodingOf(Buffer.from('<?xml version="1.0" encoding="utf-7"?>'))).toThrow(/characters/);
  });

  it("reads a 3.2 file whose suppliers stand only in the subledger, once", () => {
    const line = "<amnt>50.00</amnt><amntTp>C</amntTp>";
    const x = `<auditfile xmlns="http://www.auditfiles.nl/XAF/3.2"><header/><company><generalLedger><ledgerAccount><accID>16</accID><accDesc>Crediteuren</accDesc><accTp>B</accTp></ledgerAccount></generalLedger><transactions><journal><jrnID>I</jrnID><jrnTp>P</jrnTp><transaction><nr>1</nr><trDt>2025-05-01</trDt><trLine><nr>1</nr><accID>16</accID>${line}</trLine></transaction></journal><subledgers><subledger><sbLine><nr>1</nr><jrnID>I</jrnID><trNr>1</trNr><trLineNr>1</trLineNr>${line}<custSupID>77</custSupID><invRef>Z-9</invRef><invDt>2025-04-28</invDt></sbLine></subledger></subledgers></transactions></company></auditfile>`;
    const bill = [{ supplier: "77", number: "Z-9", cents: 5000, date: "2025-04-28" }];
    expect(read(x).bills).toMatchObject(bill);
    // The same line in a second subledger is not a second bill.
    expect(read(x.replace(/<subledger>.*<\/subledger>/, "$&$&")).bills).toMatchObject(bill);
    expect(read(x.replace(/<subledger>.*<\/subledger>/, "$&$&")).bills).toHaveLength(1);
  });
});

describe("what packages do differently", () => {
  const base = file({ bills: [["1", "A-1", "2025-03-01", 10]], names: { 1: "Nieuwe Naam" } });
  it("an earlier version of a supplier's card is not the supplier", () => {
    const old = "<customerSupplierHistory><customerSupplier><custSupName>Oude Naam</custSupName><bankAccount><bankAccNr>NL00TEST0000000009</bankAccNr></bankAccount></customerSupplier></customerSupplierHistory>";
    expect(read(base.replace("</customerSupplier>", `${old}</customerSupplier>`))).toEqual(read(base));
  });
  it("an account code of the package's own is not an RGS code", () => {
    expect(read(base.replaceAll("<accTp>", "<leadReference>0800</leadReference><accTp>"))).toEqual(read(base));
    expect(read(base.replace("<accDesc>Crediteuren</accDesc><accTp>B</accTp>", "<accDesc>1600</accDesc><accTp>B</accTp><RGScode>BSchCreHac</RGScode>"))).toEqual(read(base));
  });
  it("a schema location with a year in it is not version 2", () => {
    expect(read(base.replace("<auditfile ", '<auditfile schemaLocation="XAF_2025.xsd" ')).bills).toHaveLength(1);
  });
});

describe("an untrusted file", () => {
  const ok = file({ bills: [["1", "A-1", "2025-03-01", 10]] });
  it("is refused with a doctype, an entity of its own, or a reference nothing defines", () => {
    expect(refused(() => read(`<!DOCTYPE auditfile SYSTEM "http://example.com/x.dtd">${ok}`))).toBe("doctype");
    const bomb = `<!DOCTYPE a [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]>`;
    for (const n of [0, 1, 5]) expect(refused(() => read(bomb + ok, n))).toBe("doctype");
    for (const e of ["&xxe;", "&a", "&#x110000;", "&__proto__;", "&constructor;"]) expect(refused(() => read(ok.replace("Firma 1", e))), e).toBe("doctype");
  });

  it("is refused when it is something else, or not whole", () => {
    for (const [text, code] of [["", "notxml"], ["hello", "notxml"], ["<html></html>", "notxaf"], [ok.slice(0, -40), "broken"], [`${ok}<x/>`, "broken"], [ok.replace("</company>", "</compani>"), "broken"], [ok.replace("<auditfile xmlns=\"", '<auditfile xmlns="CLAIR2.00'), "old"],
      ["<auditfile><header/></auditfile>", "nothing"], [ok.replace("<header>", "<!-- Vervolgbestand 2 van 3 --><header>"), "part"]] as const) expect(refused(() => read(text)), text.slice(0, 60)).toBe(code);
    expect(refused(() => encodingOf(Buffer.from("PK\u0003\u0004")))).toBe("zip");
    expect(refused(() => encodingOf(Buffer.alloc(0)))).toBe("empty");
  });

  it("is refused when it is too deep, too long or too big, without reading it to the end", async () => {
    expect(refused(() => read(`<auditfile>${"<a>".repeat(100_000)}`))).toBe("broken");
    const r = auditReader();
    let pushed = 0;
    expect(refused(() => { r.push('<auditfile a="'); for (; pushed < 100; pushed++) r.push("x".repeat(100_000)); })).toBe("broken");
    expect(pushed).toBeLessThan(5);
    let asked = 0;
    async function* endless() { for (;;) { asked++; yield new Uint8Array(1024).fill(32); } }
    await expect(readAuditFile(LIMITS.bytes + 1, endless())).rejects.toMatchObject({ code: "big" });
    expect(asked).toBe(0);
    await expect(readAuditFile(10, endless(), { ...LIMITS, bytes: 10_000 })).rejects.toMatchObject({ code: "big" });
    expect(refused(() => { const x = auditReader({ ...LIMITS, lines: 1 }); x.push(ok); })).toBe("big");
  });

  it("gives names as plain text: no control or direction characters, cut at a length", () => {
    expect(plain("Jan\u202egpj\u0000.\u200bexe\n x")).toBe("Jan gpj . exe x");
    expect(read(ok.replace("Firma 1", "x".repeat(50_000))).suppliers[0]!.name).toHaveLength(100);
    const evil = read(ok.replace("Firma 1", "&lt;script&gt;alert(1)&lt;/script&gt;").replace(/<custSupID>1</g, "<custSupID>__proto__<"));
    expect(evil.suppliers[0]).toMatchObject({ id: "__proto__", name: "<script>alert(1)</script>" });
    expect(check(evil).counts.bills).toBe(1);
  });

  it("counts what it could not read, and says so", () => {
    const rep = check(read(ok.replace("<amnt>10.00</amnt>", "<amnt>ten</amnt>")));
    expect(rep.notChecked.map((x) => x.en).join(" ")).toContain("Lines that could not be read: 1.");
  });

  it("reads twice the size in about twice the time", { timeout: 60_000 }, () => {
    const time = (n: number) => {
      const x = file({ bills: Array.from({ length: n }, (_, i) => [String(i % 500), `F${i}`, "2025-03-01", 100 + i] as Row), pays: Array.from({ length: n }, (_, i) => [String(i % 500), "", "2025-04-01", 100 + i] as Row) });
      let best = Infinity;
      for (let i = 0; i < 3; i++) { const t = performance.now(); check(read(x)); best = Math.min(best, performance.now() - t); }
      return best;
    };
    time(1_000);
    // Four times the size: 4 when linear, 16 when quadratic; wide, because CI machines are noisy.
    expect(time(16_000) / time(4_000)).toBeLessThan(10);
  });
});

describe("what is worth a look", () => {
  it("one bill booked twice: the number typed otherwise, two digits swapped, or day and month swapped", () => {
    expect(kinds({ bills: [["1", "AB 2025-041", "2025-03-01", 99.5], ["1", "ab2025041", "2025-04-20", 99.5]] })).toEqual(["bill_twice"]);
    expect(kinds({ bills: [["1", "61873", "2025-03-01", 99.5], ["1", "61783", "2025-03-01", 99.5]] })).toEqual(["bill_twice"]);
    expect(kinds({ bills: [["1", "Fact 236", "2025-03-04", 99.5], ["1", "236", "2025-04-03", 99.5]] })).toEqual(["bill_twice"]);
  });
  it("one bill paid twice: by number, without one, and inside a payment for two bills", () => {
    const bills: Row[] = [["1", "A1", "2025-03-01", 99.5]];
    expect(kinds({ bills, pays: [["1", "A1", "2025-03-10", 99.5], ["1", "A1", "2025-05-10", 99.5]] })).toEqual(["paid_twice"]);
    expect(kinds({ bills: [...bills, ["1", "A2", "2025-04-20", 500]], pays: [["1", "A1", "2025-03-10", 99.5], ["1", "", "2025-05-10", 99.5]] })).toEqual(["paid_twice"]);
    expect(kinds({ bills: [...bills, ["1", "A2", "2025-03-02", 50]], pays: [["1", "", "2025-03-10", 149.5], ["1", "A1", "2025-03-20", 99.5]] })).toEqual(["paid_twice"]);
  });
  it("a supplier paid on a second account, with the date it changed", () => {
    const rep = check(read(file({ bills: [["1", "A1", "2025-03-01", 10], ["1", "A2", "2025-04-01", 20]], pays: [["1", "A1", "2025-03-10", 10, "NL00TEST0000000001"], ["1", "A2", "2025-04-10", 20, "NL00TEST0000000002"]] })));
    expect(rep.findings.map((x) => x.kind)).toEqual(["supplier_accounts"]);
    expect(rep.findings[0]!.say.nl).toBe("Firma 1 is op 2 rekeningen betaald: eerst op NL00TEST0000000001, en voor het eerst op 10 april 2025 € 20,00 naar NL00TEST0000000002.");
  });
  it("three times, one of them sent back: still named; three times: said so", () => {
    const bills: Row[] = [["1", "A1", "2025-03-01", 70]], pays: Row[] = [["1", "A1", "2025-03-10", 70], ["1", "A1", "2025-03-20", 70], ["1", "A1", "2025-05-02", 70]];
    expect(kinds({ bills, pays: [...pays, ["1", "", "2025-05-20", -70]] })).toEqual(["paid_twice"]);
    expect(check(read(file({ bills, pays }))).findings.map((x) => x.say.nl)).toEqual(["Factuur A1 van Firma 1 is 3 keer betaald, elke keer € 70,00: van 10 maart 2025 tot 2 mei 2025."]);
    expect(kinds({ bills: [...bills, ["1", "C9", "2025-11-01", -70]], pays: pays.slice(0, 2) })).toEqual(["paid_twice"]);
  });
  it("an account shared by two suppliers, two suppliers alike, a payment without a bill, a round amount once", () => {
    expect(kinds({ bills: [["1", "A1", "2025-03-01", 10], ["2", "B7", "2025-04-01", 20]], pays: [["1", "A1", "2025-03-10", 10, "NL00TEST0000000001"], ["2", "B7", "2025-04-10", 20, "NL00TEST0000000001"]] })).toEqual(["shared_account"]);
    expect(kinds({ names: { 1: "Verzonnen Elektra B.V.", 2: "Verzonnen Electra" }, bills: [["1", "A1", "2025-03-01", 10], ["2", "B7", "2025-04-01", 20]] })).toEqual(["alike_suppliers"]);
    expect(kinds({ bills: [["1", "A1", "2025-03-01", 10]], pays: [["1", "", "2025-06-10", 75.2]] })).toEqual(["payment_no_bill"]);
    expect(kinds({ bills: [["1", "A1", "2025-03-01", 5000]] })).toEqual(["round_once"]);
  });

  const months = Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, "0")}`);
  it.each<[string, Parameters<typeof file>[0]]>([
    ["a subscription, the same amount every month", { bills: months.map((m, i) => ["1", `S${100 + i}`, `${m}-01`, 49]), pays: months.map((m) => ["1", "", `${m}-08`, 49]) }],
    ["a subscription with its contract number on every bill", { bills: months.map((m) => ["1", "C88123", `${m}-01`, 49]), pays: months.map((m) => ["1", "", `${m}-08`, 49]) }],
    ["instalments, with the number", { bills: [["1", "A1", "2025-03-01", 3000]], pays: ["04", "05", "06"].map((m) => ["1", "A1", `2025-${m}-01`, 1000]) }],
    ["instalments, without a number", { bills: [["1", "A1", "2025-03-01", 3000.3]], pays: ["04", "05", "06"].map((m) => ["1", "", `2025-${m}-01`, 1000.1]) }],
    ["a credit note, and the bill booked again", { bills: [["1", "A1", "2025-03-01", 70], ["1", "C1", "2025-03-05", -70], ["1", "A1", "2025-03-01", 70]], pays: [["1", "A1", "2025-04-01", 70]] }],
    ["a credit note taken off a payment", { bills: [["1", "A1", "2025-03-01", 70], ["1", "C1", "2025-03-05", -12.5]], pays: [["1", "", "2025-04-01", 57.5]] }],
    ["a double payment that came back", { bills: [["1", "A1", "2025-03-01", 70]], pays: [["1", "A1", "2025-04-01", 70], ["1", "A1", "2025-04-02", 70], ["1", "", "2025-04-09", -70]] }],
    ["two double payments that came back in one amount", { bills: [["1", "A1", "2025-03-01", 70], ["1", "A2", "2025-03-01", 30]], pays: [["1", "A1", "2025-04-01", 70], ["1", "A1", "2025-04-02", 70], ["1", "A2", "2025-04-01", 30], ["1", "A2", "2025-04-02", 30], ["1", "", "2025-04-09", -100]] }],
    ["a contract number on the bills of two months", { bills: [["1", "K55001", "2025-11-01", 49], ["1", "K55001", "2025-12-01", 49]] }],
    ["a contract number on every week's bill", { bills: ["03", "10", "17", "24"].map((d) => ["1", "K55001", `2025-03-${d}`, 49]), pays: ["05", "12", "19", "26"].map((d) => ["1", "", `2025-03-${d}`, 49]) }],
    ["two numbers of a series, one digit apart", { bills: [["1", "20250041", "2025-03-01", 70], ["1", "20250241", "2025-03-01", 70]] }],
    ["one payment for several bills", { bills: [["1", "A1", "2025-03-01", 70], ["1", "A2", "2025-03-05", 30.1], ["1", "A3", "2025-03-07", 12]], pays: [["1", "", "2025-04-01", 82]] }],
    ["two bills of one amount on one day", { bills: [["1", "500", "2025-03-01", 70], ["1", "501", "2025-03-01", 70]] }],
    ["a deposit before its bill", { bills: [["1", "A1", "2025-06-01", 900]], pays: [["1", "", "2025-05-01", 300], ["1", "A1", "2025-06-10", 600]] }],
    ["a payment discount", { bills: [["1", "A1", "2025-03-01", 100]], pays: [["1", "", "2025-03-05", 98]] }],
    ["a bill of last year, open at the start", { open: { 1: 250 }, bills: [["1", "A1", "2025-06-01", 10]], pays: [["1", "", "2025-01-10", 250]] }],
    ["an early payment when the file does not say what was open", { noOpening: true, bills: [["1", "A1", "2025-06-01", 10]], pays: [["1", "", "2025-01-10", 250]] }],
    ["two firms one letter apart, each with its own VAT number", { names: { 1: "Verzonnen Glas", 2: "Verzonnen Gras" }, vat: { 1: "NL000000101B01", 2: "NL000000102B01" }, bills: [["1", "A1", "2025-03-01", 10], ["2", "B7", "2025-04-01", 20]] }],
    ["two firms with the same everyday number and amount on one day", { bills: [["1", "2025-0107", "2025-03-01", 121], ["2", "2025-0107", "2025-03-01", 121]] }],
    ["one number for many firms, on many accounts", { names: { 1: "Diverse crediteuren" }, bills: [["1", "", "2025-03-01", 10], ["1", "", "2025-03-01", 10]], pays: [["1", "", "2025-04-01", 10, "NL00TEST0000000001"], ["1", "", "2025-04-01", 10, "NL00TEST0000000002"]] }],
    ["used once, an ordinary amount", { bills: [["1", "A1", "2025-03-01", 1234.56]] }],
  ])("is not named: %s", (_what, o) => { expect(kinds(o)).toEqual([]); });

  it("says it in plain words: never fraud, never money lost, in both languages, with the booking to look up", () => {
    for (const ex of [exampleOne(), exampleTwo(), exampleHold()]) for (const x of check(read(ex.xaf)).findings) {
      for (const s of Object.values(x.say)) expect(s).not.toMatch(/fraud|verlor|verlies|lost|\bloss|undefined|NaN/i);
      if (x.kind !== "alike_suppliers" && !/when that changed/.test(x.say.en) && x.kind !== "shared_account") expect(x.rows.length).toBeGreaterThan(0);
      for (const r of x.rows) expect(r.booking).not.toBe("");
    }
    expect([moneyText(123456789, "EUR", "nl"), moneyText(-5, "EUR", "en"), moneyText(100000, "USD", "en")]).toEqual(["€ 1.234.567,89", "-€0.05", "USD 1,000.00"]);
    expect(numberKey("F-2025/00O41")).toBe(numberKey("f2025 00041"));
  });
});

/** Planted faults found, missed, and findings nobody planted. */
function score(ex: Example): { found: number; missed: string[]; wrong: string[] } {
  const rep: Report = check(read(ex.xaf)), same = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();
  const hit = (x: Report["findings"][number], p: Example["planted"][number]) => (x.kind === p.kind || x.also.some((k) => k === p.kind)) && same(x.suppliers, p.about);
  const used = new Set<string>();
  const missed = ex.planted.filter((p) => { const i = rep.findings.findIndex((x, n) => !used.has(`${n}${p.kind}`) && hit(x, p)); if (i < 0) return true; used.add(`${i}${p.kind}`); return false; });
  return { found: ex.planted.length - missed.length, missed: missed.map((p) => `${p.kind} ${p.about.join()}`), wrong: rep.findings.filter((x) => !ex.planted.some((p) => hit(x, p))).map((x) => `${x.kind} ${x.suppliers.join()}`) };
}

describe("three made-up companies (the first, unseen runs are in docs/auditfile.md)", () => {
  it.each<[string, () => Example, number, number]>([["the small firm", exampleOne, 9, 9], ["the larger firm", exampleTwo, 18, 22], ["the caterer", exampleHold, 16, 22]])("%s: every planted fault found, none wrongly named", (_n, make, planted, honest) => {
    const ex = make();
    expect([ex.planted.length, ex.honest.length]).toEqual([planted, honest]);
    expect(score(ex)).toEqual({ found: planted, missed: [], wrong: [] });
    expect(make().xaf).toBe(ex.xaf);
  });
});

describe("the page", () => {
  it.each(["nl", "en"] as const)("%s: its policy lets nothing out and its script asks for nothing", (lang) => {
    const html = auditCheckPage(lang), csp = auditCheckCsp(html), js = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!;
    for (const rule of ["default-src 'none'", "connect-src 'none'", "form-action 'none'", "worker-src 'none'", "require-trusted-types-for 'script'"]) expect(csp).toContain(rule);
    expect(csp).not.toMatch(/unsafe|https?:|\*/);
    expect(js).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|document\.cookie|console\.|innerHTML\s*=|insertAdjacentHTML|new Image/);
    expect(html).toContain(lang === "nl" ? "Je bestand blijft op je computer." : "Your file stays on your computer.");
  });
  it("is not live: no route, no link, no sitemap entry names it", () => {
    for (const f of ["src/servers/dashboard.ts", "src/ui/footerNav.ts", "src/lib/seo.ts"]) expect(readFileSync(new URL(`../${f}`, import.meta.url), "utf8")).not.toMatch(/auditCheck|auditfile/);
  });
});
