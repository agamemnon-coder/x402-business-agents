// An invoice of one's own, read on the device (28 Dec 2026; cloud/src/ownRead.ts, cloud/src/consoleOwn.ts): what is found and
// where; what a test may send and what never; what the page takes from the frame; and that the server's flag can only hold.
import { runInNewContext } from "node:vm";
import { getDocumentProxy } from "unpdf";
import { describe, expect, it } from "vitest";
import { OWN_FIND_JS } from "../cloud/src/ownRead.js";
import { OWN_BODY_JS, OWN_INVOICE_JS, OWN_INVOICE_WORDS } from "../cloud/src/consoleOwn.js";
import { TEST_IBANS } from "../cloud/src/pilot.js";
import { SubmitInvoice } from "../cloud/src/sandboxSubmit.js";
import { DEVICE_WHYS } from "../src/ap/inbox.js";
import { german, ownPdf, plumber, software } from "./fakes/ownInvoices.js";

type Box = [number, number, number, number];
interface Piece { s: string; x0: number; y0: number; x1: number; y1: number; h: number }
type Found = Record<string, { v: unknown; at: { p: number; b: Box } | null }>;
const find = runInNewContext(`${OWN_FIND_JS};({pdfSpots,ownFind})`) as { pdfSpots(t: string): Record<string, { v: unknown }>; ownFind(p: Piece[][]): Found };
const body = runInNewContext(`${OWN_BODY_JS};({ownTake,ownNet,ownBody,ownAccount,OI_WHYS})`) as { ownTake(d: unknown): Record<string, unknown> & { hidden: { why: string; text: string }[] }; ownNet(t: string, v: number, n: string | null): string; ownBody(v: object, h: object[], iban: string, n: string, nl: boolean): Record<string, unknown>; OI_WHYS: string[]; ownAccount(xs: string[], used: string[], land: string): string };
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const values = (f: Record<string, { v: unknown }>) => Object.fromEntries(Object.entries(plain(f)).map(([k, x]) => [k, x.v]));

/** The pieces of text of a PDF as the frame's worker hands them over (upright pages only). */
async function pieces(pdf: Buffer): Promise<Piece[][]> {
  const doc = await getDocumentProxy(new Uint8Array(pdf)), out: Piece[][] = [];
  for (let k = 1; k <= doc.numPages; k++) {
    const page = await doc.getPage(k), v = page.getViewport({ scale: 1 });
    out.push(((await page.getTextContent()).items as { str: string; width: number; transform: number[] }[]).filter((i) => i.str).map((i) => {
      const [, , , up, x, y] = i.transform as [number, number, number, number, number, number];
      return { s: i.str, x0: x / v.width, x1: (x + i.width) / v.width, y0: 1 - (y + up * .76) / v.height, y1: 1 - (y - up * .22) / v.height, h: up / v.height };
    }));
  }
  return out;
}

describe("what is found on an invoice", () => {
  it("a Dutch bill: every field, the term worked out from its days, each where it stands", async () => {
    const f = find.ownFind(await pieces(await ownPdf(plumber)));
    expect(values(f)).toEqual({ total: "548.74", net: "453.50", vat: 21, no: "WL-2026-0418", issue: "2026-12-03", due: "2026-12-17", cur: "EUR", iban: "6789", vendor: "Waterland Loodgieters B.V." });
    // The amount is right on the page and in its lower middle; the number right above it; the account at the foot.
    const [x0, y0, x1, y1] = f.total!.at!.b;
    expect(x0).toBeGreaterThan(.8); expect(x1).toBeLessThan(.93); expect(y0).toBeGreaterThan(.51); expect(y1).toBeLessThan(.55);
    expect(f.no!.at!.b[0]).toBeGreaterThan(.72); expect(f.no!.at!.b[2]).toBeLessThan(.9); expect(f.iban!.at!.b[1]).toBeGreaterThan(.83);
    expect(f.vendor!.at!.b[1]).toBeLessThan(.08);
  });
  it("an English one with its labels in a row above the values, and a German one with the amounts on page two", async () => {
    expect(values(find.ownFind(await pieces(await ownPdf(software))))).toEqual({ total: "1728.00", net: "1440.00", vat: 20, no: "NL-20931", issue: "2026-12-01", due: "2026-12-31", cur: "USD", iban: "5555", vendor: "Northlight Software Ltd" });
    const g = find.ownFind(await pieces(await ownPdf(german)));
    expect(values(g)).toEqual({ total: "2427.60", net: "2040.00", vat: 19, no: "RE-7781", issue: "2026-12-02", due: "2027-01-01", cur: "EUR", iban: "3000", vendor: "Lindner Verpackung GmbH" });
    expect([g.total!.at!.p, g.no!.at!.p]).toEqual([1, 0]);
  });
  it("amounts and days as people write them", () => {
    const one = (t: string) => values(find.pdfSpots(t));
    expect(one("Factuurdatum: 03-12-26\nVervaldatum 02-01-2027\nTotaal € 1.210,-")).toMatchObject({ issue: "2026-12-03", due: "2027-01-02", total: "1210.00" });
    expect(one("Rechnungsdatum 1. März 2026\nGesamtbetrag 658,11 EUR\nMwSt 19 %")).toMatchObject({ issue: "2026-03-01", total: "658.11", vat: 19 });
    expect(one("Date de facture : 5 août 2026\nÉchéance : 4 septembre 2026\nNet à payer 1 234,50 €\nTVA 20 %")).toMatchObject({ issue: "2026-08-05", due: "2026-09-04", total: "1234.50", vat: 20 });
    expect(one("Invoice date: 12/31/2026\nTotal due $12.00")).toMatchObject({ issue: "2026-12-31", total: "12.00", cur: "USD" });
    // The word for the last day has the word for the first one in it.
    expect(one("Vervaldatum: 02-01-2027\nDatum: 03-12-2026")).toMatchObject({ issue: "2026-12-03", due: "2027-01-02" });
    expect(one("Due date: 2 January 2027\nDate: 3 December 2026")).toMatchObject({ issue: "2026-12-03", due: "2027-01-02" });
    // A line with every rate the program knows, and one that is used.
    expect(one("Subtotaal 100,00\nBtw 0% 0,00\nBtw 9% 0,00\nBtw 21% 21,00\nTotaal 121,00")).toMatchObject({ net: "100.00", vat: 21, total: "121.00" });
    expect(one("Btw verlegd\nTotaal € 90,00")).toMatchObject({ vat: 0 });
  });
  it("what is not there is not found, and what is not sure is not guessed", () => {
    for (const junk of ["", "no numbers here", "Total", "31-02-2026 datum", "Totaal - € 12,00", "Totaal btw 21,00", "Totaal (€ 12,00)"]) expect(values(find.pdfSpots(junk)), junk).not.toHaveProperty("total");
    expect(values(find.pdfSpots("31-02-2026 datum 31-02-2026"))).not.toHaveProperty("issue");
    // Two rates that are both used: a person says it.
    expect(values(find.pdfSpots("Subtotaal 200,00\nBtw 9% 9,00\nBtw 21% 21,00\nTotaal 230,00"))).not.toHaveProperty("vat");
    expect(values(find.pdfSpots("Creditnota\nTotaal € 50,00"))).toMatchObject({ credit: true });
    // An account whose check number is wrong is none.
    expect(values(find.ownFind([[{ s: "NL02 ABNA 0123 4567 88", x0: .1, x1: .4, y0: .1, y1: .12, h: .012 }]]))).not.toHaveProperty("iban");
  });
  it("a text made to keep it busy is searched in good time", () => {
    const t0 = Date.now();
    for (const x of ["total ".repeat(10_000), "date " + "1 ".repeat(29_000), "NL02 " + "ABNA 0123 ".repeat(5_900), "1.234,".repeat(10_000), "factuur ".repeat(7_500)]) find.ownFind([[{ s: x.slice(0, 60_000), x0: 0, x1: 1, y0: 0, y1: .02, h: .02 }]]);
    expect(Date.now() - t0).toBeLessThan(5_000);
  });
});

describe("what the page takes from the frame", () => {
  it("is values of the right shape, and nothing else, whatever the frame says", () => {
    const r = body.ownTake({ fields: { vendor: "<img src=x onerror=alert(1)>\u202e", no: "A 1; DROP", issue: "2026-13-40", due: "tomorrow", total: "1e9", net: { toString: () => "1.00" }, vat: 21.5, iban: "NL02ABNA0123456789", cur: "EURO", credit: "yes", constructor: "x" }, hidden: "all of it", words: "NaN", checked: "true" });
    expect(plain(r)).toEqual({ failed: "", words: false, checked: false, vendor: "<img src=x onerror=alert(1)>", no: null, issue: null, due: null, total: null, net: null, vat: null, iban: null, cur: null, credit: false, hidden: [] });
    for (const d of [null, undefined, "x", 7, { fields: null }, { failed: "<b>" }]) expect(() => body.ownTake(d ?? {})).not.toThrow();
    const many = body.ownTake({ fields: {}, hidden: Array.from({ length: 500 }, () => ({ why: "a new way", text: "x".repeat(5_000) })) });
    expect(many.hidden).toHaveLength(40); expect(many.hidden[0]).toEqual({ why: "invisible", text: "x".repeat(160) });
  });
  it("is drawn as text only", () => { expect(OWN_INVOICE_JS).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|srcdoc/); });
});

describe("what a test sends", () => {
  const v = { total: "548.74", vat: 21, issue: "2026-12-03", due: "2026-12-17", cur: "EUR", net: "453.50" }, IBAN = "NL91ABNA0417164300";
  it("is the four values with stand-ins for who it is from; no name, number, account, file or word of the document", () => {
    const hidden = [{ why: "no_contrast", text: "a secret line" }, { why: "no_contrast", text: "another" }, { why: "tiny", text: "x" }], b = plain(body.ownBody(v, hidden, IBAN, "4821", true));
    expect(b).toEqual({ made_up: true, supplier: { name: "Oefenfirma 4821", iban: IBAN, bic: "ABNANL2A", language: "nl" }, invoice_no: "TEST-2026-4821", issue_date: "2026-12-03", due_date: "2026-12-17", currency: "EUR", lines: [{ description: "Volgens de factuur", quantity: 1, unit_price: "453.50" }], vat_rate: 21, seen_on_device: ["no_contrast", "tiny"] });
    const { made_up: _m, seen_on_device: _s, ...typed } = b; expect(SubmitInvoice.safeParse(typed).success).toBe(true);
    // Nothing found is not a word one can send: the server knows none for it.
    expect(plain(body.ownBody(v, [], IBAN, "4821", false))).not.toHaveProperty("seen_on_device");
    // The one request of a test is made from this and from nothing else that is known of the file.
    const calls = [...OWN_INVOICE_JS.matchAll(/(?:api|engineCall)\('([^']+)'[^\n]*/g)].map((m) => m[1]);
    expect([...new Set(calls)].sort()).toEqual(["/v1/engine/documents", "/v1/engine/events?after=now", "/v1/sandbox", "/v1/sandbox/invoices"]);
    expect(OWN_INVOICE_JS).toContain("body=ownBody(v,seen,"); expect(OWN_INVOICE_JS).toContain("api('/v1/sandbox/invoices',{method:'POST',body})");
    // The file is handed in on one way only, and that one is not there while the company's agreement is not on record.
    expect(OWN_INVOICE_JS.match(/readBase64/g)).toHaveLength(1); expect(OWN_INVOICE_JS).toContain("b.onclick=()=>test?send(b):hand(b)"); expect(OWN_INVOICE_JS).toContain("const test=agClosed(ME)");
  });
  it("has the total of the document, to the cent where whole cents can make it", () => {
    const total = (net: string, r: number) => { const n = Math.round(Number(net) * 100); return ((n + Math.round((n * r) / 100)) / 100).toFixed(2); };
    for (const [t, r] of [["1210.00", 21], ["1728.00", 20], ["109.00", 9], ["55.55", 0]] as const) expect(total(body.ownNet(t, r, null), r)).toBe(t);
    for (const t of ["1234.56", "0.07", "99.99"]) expect(Math.abs(Number(total(body.ownNet(t, 21, null), 21)) - Number(t))).toBeLessThan(.011);
    // A net amount that does not make this total is not used.
    expect(body.ownNet("121.00", 21, "50.00")).toBe("100.00");
  });
  it("has a test account that was not used before, the reader's own country first, and never one of the practice suppliers'", () => {
    const xs = TEST_IBANS.map((x) => x.iban), used: string[] = [];
    for (let n = 0; n < 12; n++) { const a = body.ownAccount(xs, used, "NL"); expect(used).not.toContain(a); expect(a).not.toMatch(/^DE/); if (n < 3) expect(a).toMatch(/^NL/); used.push(a); }
    expect(xs).toContain(body.ownAccount(xs, xs, "NL"));
  });
  it("knows the same ways of hiding as the server, with words for each in both languages", () => {
    expect([...body.OI_WHYS]).toEqual([...DEVICE_WHYS]); expect(Object.keys(OWN_INVOICE_WORDS.nl)).toEqual(Object.keys(OWN_INVOICE_WORDS.en));
    for (const w of [OWN_INVOICE_WORDS.en, OWN_INVOICE_WORDS.nl] as Record<string, string>[]) { for (const k of DEVICE_WHYS) expect(w[`why_${k}`]).toBeTruthy(); for (const x of Object.values(w)) { expect(x.length).toBeGreaterThan(0); expect(x).not.toMatch(/\u2014|cannot come in yet|kunnen nog niet binnenkomen/); } }
  });
});
