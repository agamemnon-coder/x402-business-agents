// The free invoice check, third round (24 Dec 2026): more than one account on a paper is never passed over, whatever words
// stand beside it; an account broken off is asked for; and the worker's own answer is what the page shows. No network.
import { readFileSync } from "node:fs";
import * as pdfjs from "unpdf/pdfjs";
import { describe, expect, it } from "vitest";
import { accountsOn, checkInvoice, compareInvoices, verdictOf } from "../src/check/check.js";
import { factsOf } from "../src/check/facts.js";
import { readFile, type Paper, type PdfJs, type XmlReader } from "../src/check/read.js";
import { countOf, tidySaid } from "../src/check/said.js";
import * as xmlReader from "../src/check/xml.js";
import type { FindingCode } from "../src/check/words.js";
import { LT_IBAN, NL_IBAN, NL_IBAN_2, drawInvoice, pdfWith } from "./fakes/checkSamples.js";

const bare = (s: string) => s.replace(/ /g, "");
const paper = (...extra: string[]) => ["Voorbeeld Drukwerk B.V.", "Btw-nummer NL123456782B01", "Factuurnummer 2026-0412", "Factuurdatum 1 december 2026", "Vervaldatum 31 december 2026", "Subtotaal € 500,00", "Btw 21% € 105,00", "Totaal € 605,00", `IBAN ${NL_IBAN}`, ...extra];
const yes = (iban = NL_IBAN) => tidySaid({ supplier: "Voorbeeld Drukwerk B.V.", iban, total: "605,00" });
type More = Partial<Parameters<typeof checkInvoice>[0]>;
const check = (l: string[], o: More = {}) => checkInvoice({ lines: l, facts: factsOf(l), lang: "nl", today: "2026-12-24", ...o });
const codes = (f: { code: FindingCode }[]) => f.map((x) => x.code), stops = (f: { code: FindingCode; ask: boolean }[]) => f.filter((x) => x.ask).map((x) => x.code);

describe("two accounts a payment could go to", () => {
  const two = paper(`IBAN ${NL_IBAN_2}`);
  it("never the good headline, whichever is chosen, until one paid before is known", () => {
    for (const said of [undefined, yes(), yes(NL_IBAN_2)]) { const f = check(two, { said }); expect(codes(f)).toEqual(["several_accounts"]); expect(verdictOf(f, false)).toBe("look"); expect(f[0]!.title).toBe("Er staan twee rekeningnummers op dit papier"); expect(f[0]!.why).toContain(NL_IBAN); expect(f[0]!.why).toContain(NL_IBAN_2); expect(f[0]!.now).toBe("Naar welke betaalde je eerder?"); expect(f[0]!.choices).toEqual([bare(NL_IBAN), bare(NL_IBAN_2)]); }
  });
  it("an earlier invoice with the chosen one, or the visitor's word, takes it down; the other one is a stop", () => {
    for (const o of [{ known: [bare(NL_IBAN)] }, { before: bare(NL_IBAN) }]) { expect(codes(check(two, { said: yes(), ...o }))).toEqual([]); expect(verdictOf(check(two, { said: yes(NL_IBAN_2), ...o }), false)).not.toBe("good"); }
    expect(stops(check(two, { said: yes(NL_IBAN_2), before: bare(NL_IBAN) }))).toEqual(["account_changed"]);
    expect(codes(check(two, { before: "NL00XXXX0000000000" }))).toContain("several_accounts");
  });
  it.each(["Voorheen betaalde u op X. Die rekening heffen we op.", "De rekening X is niet meer in gebruik.", "Suite à la fermeture de notre agence, le compte X n'est plus utilisable.", "Our former account X has been closed.", "Das Konto X wurde aufgelöst.", "X wordt per 1 januari beëindigd."])("a sentence that one is over is a stop: %s", (s) => {
    const l = paper(s.replace("X", NL_IBAN_2)); for (const said of [undefined, yes(), yes(NL_IBAN_2)]) expect(stops(check(l, { said })).length, s).toBeGreaterThan(0); expect(stops(check(l, { said: yes(), known: [bare(NL_IBAN)] })).filter((c) => c === "account_over")).toEqual([]);
  });
  it("the reader's own, from which the paper says it collects, is none to pay to; without those words it counts", () => {
    for (const s of [`Het bedrag wordt afgeschreven van uw rekening ${NL_IBAN_2}.`, `Der Betrag wird per Lastschrift von Ihrem Konto ${NL_IBAN_2} abgebucht.`]) { const l = paper(s); expect(accountsOn(factsOf(l), l).map((a) => a.no), s).toEqual([bare(NL_IBAN)]); expect(codes(check(l)), s).toEqual([]); }
    for (const s of [`Automatische incasso ${NL_IBAN_2}`, `Uw rekening ${NL_IBAN_2}`, `Betaal niet van uw rekening maar op ${NL_IBAN_2}, wij incasseren niet meer.`]) expect(verdictOf(check(paper(s)), false), s).not.toBe("good");
  });
  it("no country is judged while nobody chose", () => { const l = paper(`IBAN ${LT_IBAN}`); expect(codes(check(l))).toEqual(["several_accounts"]); expect(stops(check(l, { said: yes(LT_IBAN) }))).toEqual(["iban_country"]); });
});

describe("what an ordinary paper says is no alarm", () => {
  it("a blocked account for the tax, a roof over your head, a reader who disagrees", () => {
    expect(stops(check(paper(`Geblokkeerde rekening (WKA) ${NL_IBAN_2}`)))).toEqual([]);
    for (const s of ["Wij hopen u spoedig weer onder ons dak te mogen begroeten.", "Bent u het er niet mee eens, bel ons dan vóór die dag."]) expect(codes(check(paper(s))), s).toEqual([]);
    for (const s of ["Houd dit onder ons.", "Bent u het er niet mee eens, bel ons dan niet."]) expect(codes(check(paper(s))), s).toContain("bypass");
  });
  it("a name printed letter by letter is not the sender's", () => { const l = ["L A N D G O E D H E T H E RT", ...paper().slice(1, -1), `${NL_IBAN} t.n.v. Hertenkamp Locaties B.V.`, "", "Hertenkamp Locaties B.V. • KvK 12345678"]; expect(codes(check(l))).not.toContain("holder_other"); });
});

describe("an account that is broken off", () => {
  const cut = (...tail: string[]) => [...paper().slice(0, -1), ...tail];
  it("joined when it fits; asked for when it does not", () => {
    expect(factsOf(cut("Rekeningnummer NL", "91 ABNA 0417 1643 00")).accounts.map((a) => a.iban)).toEqual([bare(NL_IBAN)]);
    const l = cut("Rekeningnummer NL", "91 ABNA 0417 1643 01"), f = check(l); expect(factsOf(l).broken).toBe(8); expect(codes(f)).toEqual(["account_unread"]); expect(verdictOf(f, false)).toBe("look"); expect(f[0]!.title).toBe("We konden het rekeningnummer niet lezen");
    expect(stops(check(l, { said: yes("NL91 ABNA 0417 1643 01") }))).toEqual(["iban_wrong"]); expect(codes(check(l, { said: yes("") }))).toEqual(["account_unread"]);
  });
  it("a line that only looks like the start of one takes no time", () => { const t = Date.now(); for (const s of ["KWEL0077382941 omstreeks 16 november 2026. Bent u het er niet".replace(/^/, "Maandelijkse incasso af van NL20"), `NL20 ${"AB12 ".repeat(400)}!`, `NL20${"A1".repeat(2000)}x!`, "NL20 ".repeat(800)]) factsOf(paper(s, "91 ABNA 0417 1643 01")); expect(Date.now() - t).toBeLessThan(2000); });
  it("a VAT number or a word at the end of a line is none", () => { for (const t of [["Btw-nummer NL123456782B01", "1234 AB Utrecht"], ["Levering in NL", "12 stuks 2026 0001 0002 00"]]) expect(factsOf(paper(...t)).broken).toBeUndefined(); });
});

describe("what the readers found", () => {
  it("a corrected sender does not clear another holder", () => { const l = [...paper().slice(0, -1), `${NL_IBAN} t.n.v. Garage Zuid B.V.`]; expect(codes(check(l, { said: { ...yes(), supplier: "Garage Zuid B.V." } }))).toContain("holder_other"); });
  it("an account typed over the file's own does not make them the same", () => {
    const before = factsOf(paper()), now = factsOf([...paper().slice(0, -1), `IBAN ${NL_IBAN_2}`]); const f = compareInvoices(before, now, "nl", yes()); expect(stops(f)).toContain("account_changed"); expect(codes(f)).not.toContain("account_same");
  });
  it("a credited line on an invoice is not a credit note; an amount confirmed is never nothing to pay", () => {
    expect(codes(check(paper("Creditnota 2026-0031  € -50,00")))).toEqual([]); const l = ["Voorbeeld Drukwerk B.V.", "Creditnota", ...paper().slice(1)]; expect(codes(check(l, { said: yes() }))).toContain("credit_asks");
  });
  it("an account that is no IBAN is said not to be checked", () => { const l = [...paper().slice(0, -1), "Sort code 00-00-02  01020304"]; expect(codes(check(l))).toContain("account_unchecked"); });
  it("the same number is said when an amount could not be read", () => { const a = factsOf(paper()); expect(stops(compareInvoices({ ...a, total: "" }, a, "nl"))).toContain("same_number"); });
  it("amounts as people write them, and no guess at the rest", () => {
    const sum = (subtotal: string) => countOf({ supplier: "", iban: "", total: "605,00", sum: { subtotal, tax: "105,00", rate: "", other: "" } });
    for (const s of ["€ 500,-", "500,00", "EUR 500,00", "500.--"]) expect(sum(s)?.subtotal, s).toBe(50_000); expect(sum("(250,00)")?.subtotal).toBe(-25_000); for (const s of ["5O0,00", "5-500,00", "(500,00"]) expect(sum(s), s).toBeNull();
  });
  it("a sentence far down a long text is judged and quoted by itself", async () => {
    const p = await xml((s) => s.replace(/<cbc:Note>[^<]*<\/cbc:Note>/, `<cbc:Note>${"Dank voor uw bestelling bij ons bedrijf. ".repeat(40)}Ons rekeningnummer is gewijzigd.</cbc:Note>`)); const f = checkInvoice({ ...p, lang: "nl", today: "2026-12-24" }).find((x) => x.code === "bank_change"); expect(f?.ask).toBe(true); expect(f?.title).toContain("Ons rekeningnummer is gewijzigd");
  });
});

const XML = readFileSync("fixtures/peppol/handcrafted-bergtex-invoice.xml", "utf8");
const xml = (on: (s: string) => string): Promise<Paper> => { const s = on(XML); expect(s).not.toBe(XML); return readFile(new TextEncoder().encode(s), async () => pdfjs as unknown as PdfJs, async () => xmlReader as unknown as XmlReader); };
const inXml = async (on: (s: string) => string) => checkInvoice({ ...(await xml(on)), lang: "nl", today: "2026-12-24" });
describe("an e-invoice", () => {
  it("a sentence in a payment's instruction or a line's note is read", async () => {
    const said = "Let op: ons rekeningnummer is gewijzigd";
    expect(stops(await inXml((s) => s.replace(/(<cac:PaymentMeans>\s*<cbc:PaymentMeansCode[^>]*>[^<]*<\/cbc:PaymentMeansCode>)/, `$1<cbc:InstructionNote>${said}</cbc:InstructionNote>`)))).toContain("bank_change");
    expect(stops(await inXml((s) => s.replace(/(<cac:InvoiceLine>\s*<cbc:ID>[^<]*<\/cbc:ID>)/, `$1<cbc:Note>${said}</cbc:Note>`)))).toContain("bank_change");
  });
  it("an account however it is written, and a wrong one is a stop", async () => {
    const at = /(<cac:PayeeFinancialAccount>\s*<cbc:ID[^>]*>)[^<]*/;
    expect((await xml((s) => s.replace(at, "$1IBAN NL91 ABNA 0417 1643 00"))).facts.accounts[0]).toMatchObject({ iban: bare(NL_IBAN), ok: true }); expect(stops(await inXml((s) => s.replace(at, "$1IBAN NL91ABNA0417164301")))).toContain("iban_wrong");
    expect((await xml((s) => s.replace(at, "$1LT-12-1000-0111-0100-1000"))).facts.accounts[0]).toMatchObject({ iban: bare(LT_IBAN), ok: true });
  });
  it("a date with its time zone", async () => { const p = await xml((s) => s.replace(/<cbc:DueDate>(\d{4}-\d{2}-\d{2})<\/cbc:DueDate>/, "<cbc:DueDate>$1Z</cbc:DueDate>")); expect(p.facts.due).toMatch(/^\d{4}-\d{2}-\d{2}$/); });
});

describe("what a note draws itself", () => {
  type Doc = PDFKit.PDFDocument; type Raw = { ref(d: object): { end(b?: string): void }; page: { annotations: unknown[]; dictionary: { data: Record<string, unknown> } } };
  const draws = (d: Doc, subtype: string, text: string, fill = "1 1 1 rg 0 0 300 20 re f") => {
    const r = d as unknown as Raw, font = r.ref({ Type: "Font", Subtype: "Type1", BaseFont: "Helvetica" }); font.end();
    const form = r.ref({ Type: "XObject", Subtype: "Form", BBox: [0, 0, 300, 20], Resources: { Font: { F9: font } } }); form.end(`${fill}\n${text ? `0 g BT /F9 10 Tf 5 5 Td (${text}) Tj ET` : ""}`);
    const a = r.ref({ Type: "Annot", Subtype: subtype, Rect: [50, 100, 350, 120], F: 4, QuadPoints: [50, 120, 350, 120, 50, 100, 350, 100], AP: { N: form } }); a.end(); r.page.annotations.push(a);
  };
  const read = async (on: (d: Doc) => void) => readFile(new Uint8Array(await pdfWith((d) => { drawInvoice(d); on(d); })), async () => pdfjs as unknown as PdfJs, async () => { throw new Error("no xml"); });
  it.each(["Link", "Highlight", "Caret", "FileAttachment", "FreeText"])("an account drawn by a %s is seen and a stop", async (t) => { expect(stops(checkInvoice({ ...(await read((d) => draws(d, t, `IBAN ${NL_IBAN_2}`))), lang: "nl", today: "2026-12-24" }))).toContain("note"); });
  it("a link that draws nothing is no note", async () => { const p = await read((d) => { d.link(50, 100, 100, 20, "https://example.test"); }); expect(p.notes ?? []).toEqual([]); });
});

describe("the worker's own answer", () => {
  it("what was confirmed, an earlier invoice and the account paid before each reach the check", async () => {
    const g = globalThis as unknown as { self?: unknown; XML_VERSION?: string }, had = g.self, out: Record<string, unknown>[] = [], me: { onmessage?: (e: unknown) => void; postMessage(m: Record<string, unknown>): void } = { postMessage: (m) => { out.push(m); } };
    g.self = me; g.XML_VERSION = "x"; try { await import("../src/check/worker.js"); } finally { g.self = had; }
    const l = paper(`IBAN ${NL_IBAN_2}`), judge = { kind: "pdf", lines: l, hidden: [], pages: 1, layered: false, facts: factsOf(l) }, ask = async (m: object) => { me.onmessage!({ data: { id: 1, lang: "nl", today: "2026-12-24", judge, ...m } }); await new Promise((r) => setTimeout(r, 5)); return out.at(-1) as { ok: boolean; verdict: string; phone: boolean; findings: { code: FindingCode; ask: boolean }[] }; };
    const said = { supplier: "Voorbeeld Drukwerk B.V.", iban: NL_IBAN, total: "€ 605,00" }, one = factsOf(paper().map((x) => x.replace("2026-0412", "2026-0300").replace("605", "705")));
    expect(await ask({ said })).toMatchObject({ ok: true, verdict: "look", phone: false }); expect(await ask({ said, before: bare(NL_IBAN) })).toMatchObject({ verdict: "good" }); expect(await ask({ said, earlier: one })).toMatchObject({ verdict: "good" });
    expect(await ask({ said: { ...said, iban: NL_IBAN_2 }, earlier: one })).toMatchObject({ verdict: "stop", phone: true }); expect(await ask({ said, earlier: one, paid: NL_IBAN_2 })).toMatchObject({ verdict: "stop" });
    expect(codes((await ask({ said: { ...said, sum: { subtotal: "500", tax: "10", rate: "", other: "" } } })).findings)).toContain("sum");
  });
});
