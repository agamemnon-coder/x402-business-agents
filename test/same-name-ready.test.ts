// A name made ready once and set beside many (src/policy/fraudCore.ts readyName, sameReady) answers exactly what sameName answers of the
// two names: over made-up suppliers in the spellings banks and invoices use, every one beside every other one, both ways round.
import { describe, expect, it } from "vitest";
import { correctedOf } from "../cloud/src/sameBill.js";
import { mayCorrect, sameWords, type Peer } from "../src/ap/supplierQuestion.js";
import { readyName, sameName, sameReady } from "../src/policy/fraudCore.js";

const BASE = ["Bergtex Textil", "M\u00fcller & S\u00f6hne Gurtband", "Stra\u00dfenbau Nord", "Lagerhaus Nord", "Stockline Data", "Atelier \u00c9toile du Nord", "K\u00f8benhavn Stof", "\u0141\u00f3d\u017a Tkaniny", "\u0422\u0435\u043a\u0441\u0442\u0438\u043b \u041f\u043b\u043e\u0432\u0434\u0438\u0432", "\u041b\u044c\u0432\u0456\u0432\u0441\u044c\u043a\u0430 \u0422\u043a\u0430\u043d\u0438\u043d\u0430", "\u0391\u03b8\u03b7\u03bd\u03b1 \u03a5\u03c6\u03ac\u03c3\u03bc\u03b1\u03c4\u03b1", "\u53f0\u5317\u5e03\u884c", "Filatures de la Garrotxa", "Tenun Kelantan", "A", "99 Threads", "Fale L\u0101langa \u02bbo Tonga"];
const ASCII: [string, string][] = [["M\u00fcller & S\u00f6hne Gurtband", "Mueller und Soehne Gurtband"], ["Stra\u00dfenbau Nord", "Strassenbau Nord"], ["\u0422\u0435\u043a\u0441\u0442\u0438\u043b \u041f\u043b\u043e\u0432\u0434\u0438\u0432", "TEKSTIL PLOVDIV EOOD"], ["\u041b\u044c\u0432\u0456\u0432\u0441\u044c\u043a\u0430 \u0422\u043a\u0430\u043d\u0438\u043d\u0430", "TOV LVIVSKA TKANYNA"], ["\u0391\u03b8\u03b7\u03bd\u03b1 \u03a5\u03c6\u03ac\u03c3\u03bc\u03b1\u03c4\u03b1", "ATHINA YFASMATA AE"]];
const FORMS = ["{}", "{} GmbH", "{} G.m.b.H. & Co. KG", "{} B.V.", "S.L. {}", "UAB {}", "\u0422\u041e\u0412 \u00ab{}\u00bb", "TOV TOV {}", "  {}  ", "Syarikat {} Sdn Bhd"], ODD = ["", " ", "---", "GmbH", "UAB", "TOV", "\u0422\u041e\u0412", "+TOV X", "\u00df", "&", "und", "Bergtex Textiles GmbH", "Bergt\u0435x Textil GmbH", "0xford 1td", "x".repeat(200)];
const NAMES = [...new Set([...BASE, ...ASCII.map(([, a]) => a)].flatMap((n) => FORMS.flatMap((f) => [f.replace("{}", n), f.replace("{}", n).toUpperCase()])).concat(ODD))];

describe("one name beside many", () => {
  it("says what sameName says of every pair", () => {
    const ready = NAMES.map(readyName), differs: string[] = []; let yes = 0;
    for (const [i, a] of NAMES.entries()) for (const [j, b] of NAMES.entries()) { const is = sameName(a, b); if (is) yes++; if (is !== sameReady(ready[i]!, ready[j]!)) differs.push(`${a} | ${b}: ${is}`); }
    expect(differs).toEqual([]); expect(NAMES.length).toBeGreaterThan(400); expect(yes).toBeGreaterThan(NAMES.length * 5); expect(yes).toBeLessThan(NAMES.length * NAMES.length / 5);
  }, 110_000);
  it("and so the invoices of each one's supplier are the very ones that every pair by itself gives", async () => {
    // By a fixed rule and not by chance: names of the list above, seven accounts or none, days before and after, some without a day or a name.
    const all: Peer[] = Array.from({ length: 400 }, (_, i) => ({ id: `AP-${1000 + i}`, status: ["ready", "paid", "blocked", "rejected"][i % 4]!, vendor: NAMES[(i * 37) % NAMES.length]!, received_at: new Date(Date.UTC(2026, 11, 1 + (i * 7) % 28)).toISOString(), ...(i % 11 ? { issue_date: `2026-11-${String(1 + (i * 5) % 28).padStart(2, "0")}` } : {}), ...(i % 3 ? {} : { account: `tok-${i % 7}` }), ...(i % 29 ? {} : { credit_note: true }) }));
    const first = all.filter((_v, i) => i % 4 === 2), got = await correctedOf(first, all); let found = 0;
    for (const v of first) { const want = all.filter((p) => mayCorrect(p, v) && (!!v.account && v.account === p.account || !!v.vendor.trim() && !!p.vendor.trim() && (sameWords(v.vendor, p.vendor) || sameName(v.vendor, p.vendor)))).map((p) => p.id); found += want.length; expect(got.get(v.id)!.map((p) => p.id).sort(), v.vendor).toEqual(want.sort()); }
    expect(first).toHaveLength(100); expect(found).toBeGreaterThan(200);
  }, 60_000);
  it("the same supplier in other letters, and another one", () => {
    for (const [a, b] of ASCII) expect(sameReady(readyName(a), readyName(b)), `${a} ${b}`).toBe(true);
    expect(sameReady(readyName("Bergtex Textil GmbH"), readyName("Bergtex Textiles GmbH"))).toBe(false);
  });
});
