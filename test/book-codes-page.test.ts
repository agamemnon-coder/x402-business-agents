// What the "Change booking" form offers (cloud/src/consoleBookCodes.ts), run as the page runs it: the form's own pure parts
// against the engine's rules (src/ap/changeBooking.ts), which decide again. Refusals first: VAT of another country is never
// offered as a mix of Dutch rates, and where the country is not known the form asks. The pages themselves:
// test/browser/book-codes.check.ts.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { BOOK_CODES_JS, BOOK_CODES_WORDS, VAT_PICK } from "../cloud/src/consoleBookCodes.js";
import { SPLITS, splitLine } from "../src/ap/changeBooking.js";
import { VAT_CODES } from "../src/ledger/vat.js";

interface Line { net_cents: number; vat_cents: number; vat_code: string | null }
interface Page {
  bkSplits: string[]; bkParts(code: string, net: number, vat: number): [number, number][] | null; bkVats(l: Line, vats: { code: string; rate: number }[], country: string | null): string[];
  bkAsks(l: Line, code: string, country: string | null, fresh?: boolean): boolean; bkFresh(lines: Line[]): boolean; bkHand(l: Line, country: string | null): boolean; bkFrom(country: string | null): string; bkBy(s: string): string; bkVat(c: string): string; bkHint(l: Line, code: string, cur: string): string;
}
const load = (nl: boolean): Page => runInNewContext(
  `const vxw=(W,k,v)=>{let s=(W[NL?'nl':'en']||{})[k]??W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};const vxMoney=(c,n)=>c+' '+(n/100).toFixed(2);
   ${BOOK_CODES_JS};({bkSplits:BKS,bkParts,bkVats,bkAsks,bkFresh,bkHand,bkFrom,bkBy,bkVat,bkHint})`, { NL: nl, Intl, Date }) as Page;
const EN = load(false), NL = load(true);
const VATS = Object.values(VAT_CODES).map((v) => ({ code: v.code, rate: v.rate }));
const line = (net: number, vat: number, vat_code: string | null = null): Line => ({ net_cents: net, vat_cents: vat, vat_code });

describe("the VAT a line can be booked under", () => {
  it.each([["French 20%", 2000, "FR"], ["German 19%", 1900, "DE"], ["Belgian 21%", 2100, "BE"], ["Belgian 6%", 600, "BE"]] as const)("%s: never a mix of Dutch rates", (_n, vat, country) => {
    const offered = EN.bkVats(line(10_000, vat), VATS, country);
    expect(offered.filter((c) => c.includes("+"))).toEqual([]);
    expect(offered).toContain("PF");
    expect(offered.includes("PF_DE19")).toBe(country === "DE");
    // Dutch 21% from a Belgian supplier can be true; the form then asks for the person's word, as the engine does.
    for (const c of offered.filter((x) => /^P(21|9)/.test(x))) expect(EN.bkAsks(line(10_000, vat), c, country), c).toBe(true);
  });

  it("no VAT id read: every Dutch code asks, another country's does not, and a code the line already has is not asked again", () => {
    const l = line(10_000, 1380), offered = EN.bkVats(l, VATS, null);
    expect(offered).toEqual(["PF", "P9+P21", "P9N+P21N", "P21+P0", "P21N+P0"]);
    expect(offered.map((c) => EN.bkAsks(l, c, null))).toEqual([false, true, true, true, true]);
    expect(EN.bkAsks(line(10_000, 2100, "P21"), "P21", null)).toBe(false);
    expect(offered.map((c) => EN.bkAsks(l, c, "NL"))).toEqual([false, false, false, false, false]);
  });

  it("starting again from the bill asks when the booking that stands is not Dutch, also for the code Purser chose", () => {
    const l = line(30_000, 6300, "P21"), none = line(30_000, 6300);
    expect(EN.bkFresh([line(30_000, 6300, "PF")])).toBe(true);
    expect(EN.bkFresh([none])).toBe(true);
    expect(EN.bkFresh([l, line(100, 0, "P0")])).toBe(false);
    for (const country of [null, "BE"]) expect(EN.bkAsks(l, "P21", country, true), String(country)).toBe(true);
    expect([EN.bkAsks(l, "P21", null, false), EN.bkAsks(l, "P21", "NL", true), EN.bkAsks(l, "PF", null, true)]).toEqual([false, false, false]);
    // A line left without a code at a Dutch rate, with no VAT id, stands as Dutch VAT in the books.
    expect([EN.bkAsks(none, "", null, true), EN.bkAsks(none, "", null, false), EN.bkAsks(line(10_000, 2000), "", null, true), EN.bkAsks(none, "", "BE", true)]).toEqual([true, false, false, false]);
  });

  it("a supplier abroad with no Dutch choice that fits: the form says where such a bill is booked", () => {
    expect([EN.bkHand(line(11_000, 900), "FR"), EN.bkHand(line(10_000, 2000), "FR")]).toEqual([true, true]);
    expect([EN.bkHand(line(10_000, 2100), "BE"), EN.bkHand(line(11_000, 900), "NL"), EN.bkHand(line(11_000, 900), null), EN.bkHand(line(11_000, 0), "FR")]).toEqual([false, false, false, false]);
  });

  it("the country of a VAT id reads as a sentence, and Northern Ireland has its name", () => {
    expect(["GB", "US", "XI"].map((c) => NL.bkFrom(c).split(". ")[0])).toEqual(["Verenigd Koninkrijk", "Verenigde Staten", "Noord-Ierland"].map((c) => `Het btw-nummer van de leverancier is buitenlands (${c})`));
    expect(["GB", "XI"].map((c) => EN.bkFrom(c).split(". ")[0])).toEqual(["United Kingdom", "Northern Ireland"].map((c) => `The supplier's VAT id is foreign (${c})`));
    expect(NL.bkFrom(null)).toMatch(/geen btw-nummer gelezen/);
  });

  it("a Dutch bill with a part without VAT has a choice that fits, and the form says which two amounts it makes", () => {
    const l = line(11_000, 900);
    expect(EN.bkVats(l, VATS, "NL")).toEqual(["PF", "P21+P0", "P9+P0", "P21N+P0", "P9N+P0"]);
    expect(EN.bkHint(l, "P9+P0", "EUR")).toMatch(/EUR 100\.00 at 9% and EUR 10\.00 without VAT/);
    expect(NL.bkHint(l, "P9+P0", "EUR")).toMatch(/EUR 100\.00 tegen 9% en EUR 10\.00 zonder btw/);
    expect(EN.bkHint(line(10_000, 1380), "P9+P21", "EUR")).toMatch(/EUR 60\.00 at 9% and EUR 40\.00 at 21%/);
    expect(EN.bkHint(l, "PF", "EUR")).toBe("");
  });

  it("offers the engine's splits and cuts each line as the engine does", () => {
    expect([...EN.bkSplits]).toEqual(Object.keys(SPLITS));
    for (const net of [1, 7, 119, 10_000, 11_000, 123_457]) for (const vat of [0, 1, 9, 210, 899, 900, 901, 1380, 2099, 2100, 2500]) for (const code of Object.keys(SPLITS)) {
      const engine = vat === 0 ? null : splitLine(code, net, vat);
      expect(EN.bkParts(code, net, vat)?.map((x) => [...x]) ?? null, `${code} ${net} ${vat}`).toEqual(engine ? engine.map((x) => [VAT_CODES[x.code]!.rate, x.net]) : null);
    }
  });

  it("every choice has its own words, in English and in Dutch", () => {
    expect(Object.keys(VAT_PICK.nl).sort()).toEqual(Object.values(VAT_CODES).filter((v) => v.kind === "purchase").map((v) => v.code).sort());
    expect(Object.keys(VAT_PICK.en).sort()).toEqual(Object.keys(VAT_PICK.nl).sort());
    expect(Object.keys(BOOK_CODES_WORDS.en).sort()).toEqual(Object.keys(BOOK_CODES_WORDS.nl).sort());
    for (const P of [EN, NL]) { const all = Object.keys(SPLITS).map((c) => P.bkVat(c)); expect(new Set(all).size).toBe(all.length); expect(all.join()).not.toMatch(/P9|P21|\{|undefined/); }
  });
});

describe("who changed a booking", () => {
  it("someone erased or gone is said in the page's language; a name stays a name", () => {
    expect([NL.bkBy("an erased person"), NL.bkBy("a person no longer here"), NL.bkBy("Kim Clerk")]).toEqual(["een verwijderde persoon", "iemand die hier geen toegang meer heeft", "Kim Clerk"]);
    expect([EN.bkBy("an erased person"), EN.bkBy("a person no longer here")]).toEqual(["an erased person", "someone who no longer has access here"]);
  });
});
