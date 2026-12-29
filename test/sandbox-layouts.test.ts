// The practice invoices look like real ones (29 Dec 2026; src/engine/sandboxLayouts.ts, src/sandbox/houses.ts) and are read as well
// as before: every field of every layout comes back from its PDF exactly, no word lies over another or outside the paper, each
// page says that it is a test, and what is printed beside the amounts agrees with them and belongs to nobody.
import { getDocumentProxy } from "unpdf";
import { describe, expect, it } from "vitest";
import { parseApFallback, printedTotals } from "../src/ap/reading.js";
import { readPdfInline } from "../src/ap/pdfTextInline.js";
import { isTestIban } from "../src/config/testIbans.js";
import { SANDBOX_FOOTER, SANDBOX_MARK, sandboxPdf } from "../src/engine/sandboxDocs.js";
import { sentencesOutOfShape, talkLines } from "../src/policy/paymentTalk.js";
import { unreadLines } from "../src/policy/readable.js";
import { FRAUD_SCENARIOS, generateBatch, netOf, PACKS, SUPPLIERS, totalOf, trapPack, vatOf, type SandboxInvoice } from "../src/sandbox/generator.js";
import { houseOf, STYLES } from "../src/sandbox/houses.js";
import { submittedInvoice } from "../cloud/src/sandboxSubmit.js";

const TODAY = "2026-12-29", FIRM = "Van Dijk Handel B.V.", money = (c: number) => (Math.abs(c) / 100).toFixed(2);
/** One of every supplier, scenario and length that three seeds give. */
const kinds = (() => {
  const seen = new Map<string, SandboxInvoice>();
  for (const seed of ["a", "b", "c"]) for (const pack of PACKS) for (const i of generateBatch({ seed, pack, n: 50, today: TODAY })) seen.set(`${i.supplier.vatId} ${i.scenario} ${i.lines.length}`, i);
  return [...seen.values()];
})();
interface Run { page: number; s: string; x: number; y: number; w: number; h: number; turned: boolean }
async function runs(pdf: Uint8Array): Promise<Run[]> {
  const doc = await getDocumentProxy(new Uint8Array(pdf)), out: Run[] = [];
  for (let page = 1; page <= doc.numPages; page++) for (const it of (await (await doc.getPage(page)).getTextContent()).items as { str: string; width: number; height: number; transform: number[] }[]) if (it.str?.trim()) out.push({ page, s: it.str, x: it.transform[4]!, y: it.transform[5]!, w: it.width, h: it.height, turned: Math.abs(it.transform[1]!) > 0.01 });
  return out;
}
const textOf = async (pdf: Uint8Array) => { const r = await readPdfInline(new Uint8Array(pdf), 200); expect(r.hidden ?? []).toEqual([]); expect(r.unchecked).toBeUndefined(); return r.text; };
async function clean(pdf: Uint8Array, what: string): Promise<Run[]> {
  const all = await runs(pdf), flat = all.filter((x) => !x.turned);
  for (const x of all) expect(x.x >= 8 && x.x + x.w <= 588 && x.y >= 8 && x.y <= 832, `${what}: "${x.s}" at ${x.x}, ${x.y}`).toBe(true);
  // The stamp too, by its middle: nothing is written under it.
  for (const [k, a] of flat.entries()) for (const b of [...flat.slice(k + 1), ...all.filter((t) => t.turned)]) if (a.page === b.page && a.x + a.w > b.x + 1 && b.x + b.w > a.x + 1 && Math.abs(a.y - b.y) < Math.min(a.h, b.h) * 0.8) expect.fail(`${what}: "${a.s}" lies over "${b.s}"`);
  return all;
}

describe("a practice invoice as its supplier sends it", () => {
  it("has a layout for every supplier, eight in all, and an impostor copies it", () => {
    const of = (i: SandboxInvoice) => houseOf(i).style, every = new Set(kinds.map(of));
    expect([...every, "plain"].sort()).toEqual([...STYLES].sort());
    for (const s of SUPPLIERS) expect(new Set(kinds.filter((i) => i.supplier.vatId === s.vatId).map((i) => `${of(i)} ${houseOf(i).web}`)).size, s.name).toBe(1);
  });

  it("is read back field by field, a trap as it is printed", async () => {
    expect(kinds.length).toBeGreaterThan(60);
    for (const i of kinds) {
      const text = await textOf(await sandboxPdf(i, FIRM)), r = parseApFallback(text), net = netOf(i.lines), what = `${i.supplier.name} ${i.scenario} ${i.lines.length}`;
      expect({ vendor: r.vendor, vat: r.vat_id, no: r.invoice_no, issue: r.issue_date, due: r.due_date, cur: r.currency, sub: r.subtotal, tax: r.tax, total: r.total, iban: r.iban, bic: r.bic, ref: r.reference }, what)
        .toEqual({ vendor: i.supplier.name, vat: i.supplier.vatId, no: i.invoiceNo, issue: i.issueDate, due: i.dueDate, cur: i.currency, sub: money(net), tax: money(vatOf(net, i.vat.pct)), total: money(totalOf(i)), iban: i.supplier.iban, bic: i.supplier.bic, ref: i.invoiceNo });
      if (i.doc === "invoice" && i.scenario !== "inflated") expect(printedTotals(text, r.total, i.currency), what).not.toBeNull();
      for (const l of i.lines) expect(text, what).toContain(l.description);
      if (i.note) expect(text.split("\n"), what).toContain(i.note);
      // The terms are the invoice's own days, a term a firm gives.
      const days = (Date.parse(i.dueDate) - Date.parse(i.issueDate)) / 86_400_000, said = /(?:terms: |termijn: |bedingungen: |paiement : )(\d+) /.exec(text)?.[1];
      expect([14, 30, 45], what).toContain(days);
      if (said) expect(Number(said), what).toBe(days);
      // One account on it, the invoice's own.
      expect(isTestIban(i.supplier.iban)).toBe(true);
      expect(text.match(/IBAN/g), what).toHaveLength(1);
      for (const m of text.matchAll(/[\w.-]+@[\w.-]+|(?:www\.)[\w.-]+/g)) expect(m[0], what).toMatch(/\.example$/);
    }
  }, 120_000);

  it("has no line the checks cannot read, not even when they put short lines together (src/ap/checkerCore.ts)", async () => {
    for (const i of kinds) for (const firm of ["month test company", "Example Trading", FIRM]) {
      if (i.fraud) continue;
      const text = await textOf(await sandboxPdf(i, firm)), read = [text, ...sentencesOutOfShape(text)].join("\n"), names = [i.supplier.name, firm], ls = read.split("\n");
      expect([...unreadLines(read, names), ...talkLines(read, names)].map((x) => ls[x.line - 1]), `${i.supplier.name} ${i.scenario} for ${firm}`).toEqual([]);
    }
  }, 120_000);

  it("keeps every word on the paper and off the next one, and says on every page that it is a test", async () => {
    for (const i of kinds) {
      const pdf = await sandboxPdf(i, "Van der Meulen & Zonen Handelsonderneming en Groothandel B.V."), what = `${i.supplier.name} ${i.scenario} ${i.lines.length}`, all = await clean(pdf, what);
      for (let page = 1; page <= Math.max(...all.map((x) => x.page)); page++) { const on = all.filter((x) => x.page === page).map((x) => x.s).join(" "); expect(on, what).toContain(SANDBOX_FOOTER); expect(on.replace(/\s/g, ""), what).toContain(SANDBOX_MARK.replace(/\s/g, "")); }
      expect(Buffer.compare(pdf, await sandboxPdf(i, "Van der Meulen & Zonen Handelsonderneming en Groothandel B.V.")), what).toBe(0);
      expect(pdf.length, what).toBeLessThan(12_000);
    }
  }, 120_000);

  it("a copy under a new number names the same order and the same delivery", async () => {
    const [first, copy] = trapPack({ seed: "t", trap: "duplicate", today: TODAY }), a = await textOf(await sandboxPdf(first!, FIRM)), b = await textOf(await sandboxPdf(copy!, FIRM));
    expect(/LS-\d{5}/.exec(a)?.[0]).toBeTruthy();
    expect(b.replaceAll(copy!.invoiceNo, first!.invoiceNo)).toBe(a);
  });

  it("believable numbers: nobody ships twelve parcels of shipping, and a tax goes over what was used", () => {
    for (const i of kinds) for (const l of i.lines) {
      if (/Versandkosten|Lieferung und Montage|Brandstof|surcharge|Tolheffing|Netbeheer|leveringskosten/.test(l.description) && !/^(?:Creditering|Gutschrift)/.test(l.description)) expect(l.qty, l.description).toBe(1);
      if (/belasting/i.test(l.description)) expect(l.qty, l.description).toBe(i.lines[0]!.qty);
    }
    for (const trap of FRAUD_SCENARIOS) for (const i of trapPack({ seed: "x", trap, today: TODAY })) expect(i.lines.length).toBeLessThanOrEqual(7);
  });
});

describe("a typed or submitted invoice", () => {
  const typed = (language: "nl" | "de" | "fr" | "en", lines: number, words: string, more: object = {}) => submittedInvoice({ supplier: { name: "Voorbeeld Werkplaats en Montagebedrijf voor Machines, Installaties en Onderhoud BV", iban: "NL91ABNA0417164300", language }, invoice_no: "W-2026-104", issue_date: "2026-12-01", due_date: "2027-01-10", lines: Array.from({ length: lines }, (_, k) => ({ description: `${k + 1} ${words}`.slice(0, 120), quantity: k + 1, unit_price: "1250.75" })), ...more } as never, "manual", "manual-1");
  it.each(["nl", "de", "fr", "en"] as const)("%s: as long as it may be, over its pages, and read back", async (language) => {
    for (const [n, words] of [[1, "Onderdeel"], [20, "Vervangen van lagers, afdichtingen en koppelingen aan de lopende band van hal twee, met nacontrole en rapport erbij"], [20, "x".repeat(118)]] as const) for (const more of [{}, { credit_note: true }, { note: "Wij werken graag voor u. ".repeat(9).trim() }]) {
      const i = typed(language, n, words, more), pdf = await sandboxPdf(i, FIRM), what = `${language} ${n} ${Object.keys(more).join()}`, all = await clean(pdf, what), r = parseApFallback(await textOf(pdf));
      expect({ no: r.invoice_no, issue: r.issue_date, due: r.due_date, total: r.total, iban: r.iban }, what).toEqual({ no: i.invoiceNo, issue: i.issueDate, due: i.dueDate, total: money(totalOf(i)), iban: i.supplier.iban });
      for (let page = 1; page <= Math.max(...all.map((x) => x.page)); page++) expect(all.filter((x) => x.page === page).map((x) => x.s).join(" "), what).toContain(SANDBOX_FOOTER);
      expect(all.some((x) => /not given/.test(x.s)), what).toBe(false);
    }
  }, 60_000);
  it("borrows no supplier's letterhead, whatever VAT number is typed", () => {
    expect(houseOf(submittedInvoice({ supplier: { name: "Somebody", iban: "NL91ABNA0417164300", vat_id: "DE123456789" }, invoice_no: "W-1", issue_date: "2026-12-01", due_date: "2027-01-10", lines: [{ description: "x", quantity: 1, unit_price: "1.00" }] } as never, "ai")).style).toBe("plain");
  });
});
