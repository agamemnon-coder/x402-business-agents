// "What Purser saved you" (cloud/src/savingsPdf.ts): the statement a pilot company downloads at the end. Read back with
// Purser's own PDF reader: it says the figures it was given and adds up only its own lines, lists every finished
// invoice over as many pages as that takes, says "not enough yet" instead of zeros, survives any name, and is the same
// bytes every time for the same figures, with an engraving that changes when they do.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pdfLettersFile } from "../scripts/pdf-letters.js";
import { savedHeadline as headlineOfSavings, type OwnRow, type SavedRow, type Savings } from "../cloud/src/savings.js";
import { SAVINGS_PDF_WORDS, savedHeadline, savingsHash, savingsPdf } from "../cloud/src/savingsPdf.js";
import { pdfText } from "../src/ap/pdfText.js";

const LANGS = ["en", "nl"] as const, AS_OF = "2026-12-23T10:00:00.000Z", COMPANY = "Bergtex Outdoor B.V.";
const row = (how: SavedRow["how"], i: number, more: Partial<SavedRow> = {}): SavedRow => ({ date: `2026-12-${String(1 + (i % 22)).padStart(2, "0")}`, supplier: `Supplier ${how} ${i}`, invoice_no: `INV-${how}-${i}`, amount: "100.10", currency: "EUR", how, saved_minutes: how === "alone" ? 25.3 : how === "signed" ? 24.3 : 0, ref: how === "held" ? null : `P-${how}-${i}`, ...more });
/** Savings as cloud/src/savings.ts makes them, from how many went each way. */
function made(alone: number, signed: number, held: number, open: number, over: Partial<Savings> = {}): Savings {
  const n = alone + signed + held, saved = Math.round((alone * 25.3 + signed * 24.3) * 10) / 10, share = n ? saved / (n * 25.3) : null, m = Math.floor(1520 * (share ?? 0));
  const rows = [...Array.from({ length: alone }, (_, i) => row("alone", i)), ...Array.from({ length: signed }, (_, i) => row("signed", i)), ...Array.from({ length: held }, (_, i) => row("held", i))];
  return { told: { invoices_per_month: 60, minutes_per_month: 1520, minutes_per_invoice: 25.3 }, sign_minutes: 1, seen: { alone, signed, held, open, total: n + open }, saved_minutes: saved, share,
    month: share === null ? null : { before_minutes: 1520, after_minutes: 1520 - m, saved_minutes: m }, stopped: { n: 0, cents: {} }, ai: null, rows, own: { total: 0, clean: 0, unknown: 0, collected: 0, stopped: 0, held: 0, paid: 0, open: 0, stopped_cents: {} }, own_rows: [], period: n ? { from: "2026-12-01", to: "2026-12-22" } : null, ...over };
}
const NORMAL = made(7, 3, 2, 2, { stopped: { n: 1, cents: { EUR: 345161 } }, ai: { reads: 14, tokens: 182340 } });
const make = (s: Savings, lang: "en" | "nl" = "en", company = COMPANY) => savingsPdf({ company, lang, asOf: AS_OF, s });
const read = async (pdf: Buffer) => {
  expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  const r = await pdfText(new Uint8Array(pdf));
  return { text: r.text.replace(/\s+/g, " "), pages: r.pages };
};
const times = (t: string, part: string) => t.split(part).length - 1;

describe("what Purser saved you, as a statement", () => {
  it.each(LANGS)("says the result, its working, every finished invoice and the sums, on one page (%s)", async (lang) => {
    const { text, pages } = await read(await make(NORMAL, lang)), nl = lang === "nl", u = nl ? "u" : "h", c = nl ? "," : ".", k = nl ? "." : ",";
    expect(pages).toBe(1);
    // 250 of 303.6 minutes saved in the test; the same share of 1,520 is 1,251, rounded down; 269 are left.
    for (const t of [COMPANY, nl ? "20 uur per maand terug." : "20 hours a month back.", nl ? "Doorgerekend naar een hele maand, uit 12 oefenfacturen." : "Projected to a whole month, from 12 practice invoices.", nl ? "Doorgerekend per maand" : "Projected a month", `1${k}520`, `303${c}6`, "250", `1${k}251`, `20 ${u} 51 min`, `25 ${u} 20 min`, `4 ${u} 29 min`, `14 ${nl ? "leesbeurten" : "reads"}, 182${k}340 tokens`,
      nl ? "1–22 december 2026" : "1–22 December 2026", nl ? "23 december 2026" : "23 December 2026", `EUR 3${k}451${c}61`, nl ? "geen belofte" : "not a promise"]) expect(text, t).toContain(t);
    for (const r of NORMAL.rows) { expect(text).toContain(r.supplier); expect(text).toContain(r.invoice_no); if (r.ref) expect(text).toContain(r.ref); }
    // The sums of the lines: 7, 3 and 2 of 100.10, and all 12.
    for (const t of [`700${c}70`, `300${c}30`, `200${c}20`, `1${k}201${c}20`, `177${c}1`, `72${c}9`, `250${c}0`]) expect(text, t).toContain(t);
    expect(text).not.toMatch(/%|guarantee|garantie|certified|gecertificeerd|partner|quantum|Stopped|Gestopt/i);
  });

  it.each([["en", 60, 2], ["nl", 60, 2], ["en", 130, 4]] as const)("(%s) %i invoices: every one is there once, each page takes up the sum of the one before", async (lang, count, of) => {
    const s = made(count - 19, 12, 7, 0), { text, pages } = await read(await make(s, lang)), w = SAVINGS_PDF_WORDS[lang];
    expect(pages).toBe(of);
    for (const r of s.rows) expect(times(`${text} `, `${r.supplier} `), r.supplier).toBe(1);
    expect(times(text, w.carried)).toBe(of - 1); expect(times(text, w.brought)).toBe(of - 1);
    expect(times(text, w.col_supplier)).toBeGreaterThanOrEqual(of);
    const sums = (label: string) => [...text.matchAll(new RegExp(`${label} ([\\d.,]+) ([\\d.,]+) ([\\d.,]+)`, "g"))].map((m) => m.slice(1).join(" "));
    expect(sums(w.carried)).toHaveLength(of - 1);
    expect(sums(w.brought)).toEqual(sums(w.carried));
    for (let p = 1; p <= of; p++) expect(text).toContain(w.page.replace("{n}", String(p)).replace("{of}", String(of)));
    expect(text).toContain(count === 130 ? "13,013.00" : lang === "nl" ? "6.006,00" : "6,006.00");
  });

  it("any number of lines: none is lost, and no page starts or ends in a sum of nothing", async () => {
    for (const n of [1, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27]) {
      const s = made(n, 1, 0, 0), { text, pages } = await read(await make(s));
      expect(times(text, "Supplier "), `${n}`).toBe(n + 1 + pages);
      expect(times(text, "Total, ")).toBe(1);
      expect(times(text, "Carried forward")).toBe(pages - 1);
    }
  }, 60_000);

  it.each(LANGS)("lists the company's own invoices on their own page, says their time is not measured yet, and never calls a real account fraud (%s)", async (lang) => {
    const found = ["real_account", "stopped", "new_supplier", "paid", "collected", "open"] as const, w = SAVINGS_PDF_WORDS[lang];
    const own_rows: OwnRow[] = Array.from({ length: 60 }, (_, i) => ({ date: "2026-12-05", supplier: `Eigen ${i}!`, invoice_no: `OWN-${i}!`, amount: "10.00", currency: "EUR", found: found[i % 6]! }));
    const s = made(7, 3, 2, 2, { own_rows, own: { total: 60, clean: 10, unknown: 10, collected: 10, stopped: 10, held: 0, paid: 10, open: 10, stopped_cents: { EUR: 10_000 } } }), { text, pages } = await read(await make(s, lang));
    expect(pages).toBe(3);
    for (const r of own_rows) expect(times(text, r.invoice_no), r.invoice_no).toBe(1);
    expect(times(text, w.own_time)).toBeGreaterThanOrEqual(1);
    for (const f of found) expect(times(text, w[`f_${f}`]), f).toBe(10); // whole, never cut short
    expect(text).toContain(w.own_unknown);
    expect(w.f_collected).not.toMatch(/fraud|double|dubbel/i);
    expect(text).toContain(lang === "nl" ? "EUR 600,00" : "EUR 600.00");
    // Its sums stay out of the practice ledger's.
    expect(text).toContain(lang === "nl" ? "Totaal, 12 facturen" : "Total, 12 invoices");
    expect(text).not.toMatch(/\b0 (hours|uur)\b/);
  });

  it.each(LANGS)("with nothing finished says so and claims no saving (%s)", async (lang) => {
    const { text, pages } = await read(await make(made(0, 0, 0, 3), lang)), w = SAVINGS_PDF_WORDS[lang];
    expect(pages).toBe(1);
    expect(text).toContain(w.early);
    expect(text).toContain(w.empty_open.replace("{n}", "3"));
    for (const t of [lang === "nl" ? "per maand terug" : "a month back", w.left, w.result, w.total + ","]) expect(text).not.toContain(t);
  });

  it.each(LANGS)("under five finished practice invoices it names no month, only the minutes it counted; with five it does (%s)", async (lang) => {
    const w = SAVINGS_PDF_WORDS[lang], back = lang === "nl" ? "per maand terug" : "a month back", few = w.few.replace("{n}", "5");
    for (const n of [1, 4]) {
      const { text } = await read(await make(made(n, 0, 0, 2), lang)), minutes = (n * 25.3).toFixed(1).replace(".", lang === "nl" ? "," : ".");
      for (const t of [w.early, few, w.c, minutes, `Supplier alone ${n - 1}`]) expect(text, t).toContain(t);
      for (const t of [back, w.left, w.result, w.none_finished, "A × C ÷ B", lang === "nl" ? "Doorgerekend" : "Projected"]) expect(text, t).not.toContain(t);
    }
    const { text } = await read(await make(made(5, 0, 0, 0), lang));
    expect(text).toContain(back); expect(text).toContain(w.result); expect(text).not.toContain(w.early); expect(text).not.toContain(few);
  });

  it("everything held for a person: no time saved; one that was paid after all keeps its payment", async () => {
    const s = made(0, 0, 5, 0); s.rows[1]!.ref = "P-0042";
    const { text } = await read(await make(s));
    expect(text).toContain("No time saved on practice invoices.");
    expect(text).not.toContain("a month back");
    expect(text).toContain("Held for you, 5 invoices");
    expect(text).toContain("P-0042");
    expect((await read(await make(s, "nl"))).text).toContain("Voor je tegengehouden, 5 facturen");
  });

  it("never adds one currency to another, and shows no sum of an amount it cannot read", async () => {
    const s = made(3, 0, 0, 0, { stopped: { n: 5, cents: { EUR: 1240050, GBP: 98000, USD: 5 } } });
    s.rows[1]!.currency = "GBP";
    const { text } = await read(await make(s));
    expect(text).toMatch(/Total, 3 invoices EUR 200\.20/);
    expect(text).toContain("GBP 100.10");
    expect(text).not.toContain("300.30");
    expect(text).toContain("EUR 12,400.50; GBP 980.00; USD 0.05");
    s.rows[2]!.amount = "12abc";
    expect((await read(await make(s))).text).toMatch(/Total, 3 invoices 75\.9 75\.9/);
  });

  it("hostile names: long, emoji, control characters, letters the typeface lacks, PDF syntax", async () => {
    const s = made(3, 0, 0, 0);
    Object.assign(s.rows[0]!, { supplier: `\u0000\u001b[31m\u202e🚀 Złoty & Zöhne 株式会社 ${"lang ".repeat(60)}`, invoice_no: "X".repeat(90), ref: `e2e-${"9".repeat(80)}` });
    Object.assign(s.rows[1]!, { supplier: ") Tj ET /Evil Do (", invoice_no: "🚀", currency: "\u0000" });
    const { text } = await read(await make(s, "en", `🚀\r\n${"Handelsmaatschappij ".repeat(12)}`));
    expect(text).toContain("Zloty & Zöhne");
    expect(text).toContain(") Tj ET /Evil Do (");
    expect(text).toMatch(/Handelsmaatschappij .*…/);
    // eslint-disable-next-line no-control-regex
    expect(text).not.toMatch(/[\u0000-\u001f\u202e]|🚀|X{60}/);
    for (const name of ["", "🚀🚀", "\u0000\u0007", "株式会社"]) expect((await read(await make(NORMAL, "nl", name))).text).toContain("Je bedrijf");
  });

  it("is the same bytes every time; its hash and its engraving change with any figure", async () => {
    const [a, b, c] = await Promise.all([make(NORMAL), make(NORMAL), make({ ...NORMAL, saved_minutes: 250.1 })]);
    expect(a.equals(b)).toBe(true);
    expect(a.equals(c)).toBe(false);
    const of = (s: Savings) => savingsHash({ company: COMPANY, asOf: AS_OF, s }), hash = of(NORMAL);
    expect((await read(a)).text.replace(/ /g, "")).toContain(hash);
    const changed = NORMAL.rows.map((r, i) => (i === 3 ? { ...r, amount: "100.11" } : r));
    expect(new Set([hash, of({ ...NORMAL, rows: changed }), of({ ...NORMAL, stopped: { n: 2, cents: {} } }), of({ ...NORMAL, ai: null })]).size).toBe(4);
  });

  it("stays small: under 200 KB, also with 60 invoices, whose pages share one engraving", async () => {
    expect((await make(NORMAL)).length).toBeLessThan(200_000);
    expect((await make(made(41, 12, 7, 0))).length).toBeLessThan(200_000);
  });

  it("has the same words in both languages, and the headline every page uses", () => {
    expect(savedHeadline).toBe(headlineOfSavings);
    expect(Object.keys(SAVINGS_PDF_WORDS.nl)).toEqual(Object.keys(SAVINGS_PDF_WORDS.en));
    const slots = (t: string) => (t.match(/\{\w+\}/g) ?? []).sort();
    for (const k of Object.keys(SAVINGS_PDF_WORDS.en) as (keyof typeof SAVINGS_PDF_WORDS.en)[]) expect(slots(SAVINGS_PDF_WORDS.nl[k]), k).toEqual(slots(SAVINGS_PDF_WORDS.en[k]));
  });

  it("its letters are the site's typeface, as scripts/pdf-letters.ts makes them, and small enough for the Worker", () => {
    const file = readFileSync(new URL("../cloud/src/pdfLetters.gen.ts", import.meta.url), "utf8");
    expect(file.length).toBeLessThan(120_000);
    expect(file).toContain("SIL Open Font License 1.1");
    // The deflated programs may differ in their bytes between zlib versions; the widths and the kerning may not.
    const facts = (t: string) => t.replace(/ {4}file: "[^"]*",\n/g, "");
    expect(facts(pdfLettersFile())).toBe(facts(file));
  }, 60_000);
});
