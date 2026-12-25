// Every pattern that reads an e-invoice's XML takes time in proportion to its length, whatever stands in it: the schema
// check (src/ap/xsd.ts) and the mailbox and folder reader (src/workplace/ubl.ts). Measured in processor time.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { receivePeppol } from "../src/ap/peppol.js";
import { attachedDebit } from "../src/policy/directDebit.js";
import { readUbl } from "../src/workplace/ubl.js";

const INVOICE = readFileSync(new URL("../fixtures/peppol/handcrafted-bergtex-invoice.xml", import.meta.url), "utf8");
const LIMIT_MS = 1000;
function processorTime(f: () => void): number { const a = process.cpuUsage(); f(); const b = process.cpuUsage(a); return (b.user + b.system) / 1000; }
const fill = (s: string, n: number) => s.repeat(Math.ceil(n / s.length)).slice(0, n);
const file = (data: string) => `<cac:AdditionalDocumentReference><cbc:ID>copy</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="application/pdf" filename="copy.pdf">${data}</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference>`;
const withFile = (data: string) => INVOICE.replace("<cac:AccountingSupplierParty>", `${file(data)}<cac:AccountingSupplierParty>`);
/** 7 MB of base64 in lines of 76 characters, as many programs write it. */
const wrapped = (lead: string) => Buffer.concat([Buffer.from(lead), Buffer.alloc(5_250_000 - lead.length, 7)]).toString("base64").replace(/.{76}/g, "$&\r\n");

describe("the schema check on an attached file's data", () => {
  it.each<[string, string]>([["spaces before what is not base64", `A${" ".repeat(100_000)}!`], ["line ends before it", `A${"\n".repeat(100_000)}!`], ["many = signs", `${"=".repeat(100_000)}!`]])("%s: refused in time", (_, data) => {
    expect(processorTime(() => { expect(() => receivePeppol(withFile(data))).toThrow(/not valid base64/); })).toBeLessThan(LIMIT_MS);
  });
  it("an ordinary file of 7 MB in wrapped lines is read; base64 keeps its rules", () => {
    const big = wrapped("%PDF-1.4");
    expect(big.length).toBeGreaterThan(7_000_000);
    expect(processorTime(() => { expect(receivePeppol(withFile(big)).reading.total).toBe("797.30"); })).toBeLessThan(LIMIT_MS * 3);
    for (const ok of ["", "QQ==", " QUI=\n", "Q U J D", "QUJD\r\nQUJD"]) expect(receivePeppol(withFile(ok)).reading.total, JSON.stringify(ok)).toBe("797.30");
    for (const no of ["QQ===", "=QQ=", "QQ=Q", "Q-_Q", "QUI=!"]) expect(() => receivePeppol(withFile(no)), no).toThrow(/not valid base64/);
  });
});

describe("the XML files of a mail, for their payment code (src/policy/directDebit.ts)", () => {
  const code = "<a><PaymentMeansCode>59</PaymentMeansCode></a>";
  it("a file of nothing but byte order marks is passed over in time", () => {
    // 28 of them took seconds, and each one more doubled it.
    expect(processorTime(() => { expect(attachedDebit([{ bytes: Buffer.from("\uFEFF".repeat(28), "utf16le") }])).toBeNull(); })).toBeLessThan(LIMIT_MS);
  });
  it("marks and white space before the first tag read as before", () => {
    for (const lead of ["", "\uFEFF", "\uFEFF \n\uFEFF", "  \n"]) for (const enc of ["utf8", "utf16le"] as const) expect(attachedDebit([{ bytes: Buffer.from((enc === "utf16le" && !lead.startsWith("\uFEFF") ? "\uFEFF" : "") + lead + code, enc) }]), JSON.stringify([lead, enc])).toContain("59");
    expect(attachedDebit([{ bytes: Buffer.from(`x${code}`) }])).toBeNull();
  });
});

describe("the mailbox and folder reader", () => {
  const root = '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2">';
  it.each<[string, string, number]>([
    ["suppliers that never close", "<AccountingSupplierParty>", 600_000], ["the same with a prefix", "<a:AccountingSupplierParty>", 600_000],
    ["files whose tag never closes", "<EmbeddedDocumentBinaryObject ", 400_000], ["fields whose tag never closes", "<ID ", 200_000], ["the same with a prefix", "<a:ID ", 200_000],
  ])("%s", (_, piece, n) => { expect(processorTime(() => { readUbl(Buffer.from(root + fill(piece, n))); })).toBeLessThan(LIMIT_MS); });
  it("fields inside a supplier whose tags never close", () => { expect(processorTime(() => { readUbl(Buffer.from(`${root}<AccountingSupplierParty>${fill("<Name ", 200_000)}</AccountingSupplierParty>`)); })).toBeLessThan(LIMIT_MS); });
  it("an ordinary invoice with a file of 7 MB in wrapped lines reads as before", () => {
    const u = readUbl(Buffer.from(withFile(wrapped("%PDF-1.4"))));
    expect(u).toMatchObject({ kind: "Invoice", id: "BTX-2026-PE-001", issueDate: "2026-11-13", currency: "EUR", supplier: "Bergtex Textil GmbH", payable: "797.30" });
    expect([u.pdf?.filename, u.pdf?.bytes.length]).toEqual(["copy.pdf", 5_250_000]);
  });
  it("attributes, prefixes and line ends inside a tag read as before", () => {
    const u = readUbl(Buffer.from('<u:Invoice xmlns:u="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><c:ID\n schemeID="a" >7</c:ID><x:AccountingSupplierParty a="1"\n><c:RegistrationName>Voorbeeld B.V.</c:RegistrationName></x:AccountingSupplierParty><c:PayableAmount currencyID="EUR">9.00</c:PayableAmount></u:Invoice>'));
    expect(u).toMatchObject({ id: "7", supplier: "Voorbeeld B.V.", payable: "9.00", pdf: null });
  });
});
