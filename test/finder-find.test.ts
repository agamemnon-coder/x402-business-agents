// The Finder's arithmetic over a company's own invoices (src/finder/facts.ts and find.ts, docs/finder.md): what it
// finds, and as many tests of what it must leave alone, because one wrong finding costs more trust than one missed.
import { describe, expect, it } from "vitest";
import { amountsOf, billed, FACTS_VERSION, LINE_CAP, monthsCovered, readFacts, readLine, supplierName, thingOf, withoutAccounts } from "../src/finder/facts.js";
import { compare, find, newest, type Doc, type Found } from "../src/finder/find.js";
import { totals } from "../src/finder/totals.js";

const NL = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
const eur = (c: number) => `${Math.floor(c / 100).toString().replace(/\B(?=(\d{3})+$)/g, ".")},${String(Math.abs(c) % 100).padStart(2, "0")}`;
let seq = 0;
interface Opt { vendor?: string; no?: string; kind?: "invoice" | "credit_note"; state?: Doc["state"]; credits?: string; cleared?: string[]; received?: string; currency?: string; extra?: string; before?: string }
/** One invoice as text, and what the Finder is given for it: `lines` are printed as they are, `net` is their sum. */
function inv(issue: string, lines: string[], net: number, o: Opt = {}): Doc {
  const no = o.no ?? `F${1000 + ++seq}`, total = Math.round(net * 1.21), vendor = o.vendor ?? "Kantoor Noord B.V.";
  const text = [vendor, o.before ?? "", `Factuurnummer: ${no}`, `Factuurdatum: ${issue}`, "Omschrijving Aantal Prijs Bedrag", ...lines, `Subtotaal € ${eur(net)}`, `BTW 21% € ${eur(total - net)}`, `Totaal te betalen € ${eur(total)}`, o.extra ?? ""].join("\n");
  const kind = o.kind ?? "invoice";
  return { id: `AP-${no}`, vendor, supplier: vendor.toLowerCase(), no, kind, issue, received: o.received ?? issue, currency: o.currency ?? "EUR", total, subtotal: net, state: o.state ?? "paid", credits: o.credits ?? "", cleared: o.cleared ?? [], facts: readFacts(text, { kind, issue, total, subtotal: net }) };
}
const day = (m: number, d = 1, y = 2026) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
/** One subscription, billed on the first of each month from `a` up to and with `b`. */
const monthly = (a: number, b: number, cents: (m: number) => number, words = "Abonnement kantoorsoftware", o: Opt = {}) => Array.from({ length: b - a + 1 }, (_, i) => { const m = a + i; return inv(day(m), [`${words} ${NL[m - 1]} 2026 € ${eur(cents(m))}`], cents(m), o); });
const of = (xs: Found[], kind: Found["kind"]) => xs.filter((f) => f.kind === kind);
const TODAY = "2026-12-10";

describe("reading a line and its months", () => {
  it("knows a quantity and a price only when they multiply out", () => {
    expect(readLine("Koperbuis 22 mm 25 4,10 102,50")).toMatchObject({ qty: 25_000, unit: 410, cents: 10_250 });
    expect(readLine("Koperbuis 22 mm 25 4,10 103,50")).toMatchObject({ qty: null, unit: null, cents: 10_350 });
    expect(readLine("Consultancy 12,5 uur 95,00 1.187,50")).toMatchObject({ qty: 12_500, unit: 9500, cents: 118_750 });
  });
  it("keeps the key the same over the months, and another size another thing", () => {
    const k = (l: string) => readLine(l)?.key;
    expect(k("Abonnement kantoorsoftware maart 2026 € 49,00")).toBe(k("Abonnement kantoorsoftware april 2026 € 52,00"));
    expect(k("Koperbuis 15 mm 10 3,00 30,00")).not.toBe(k("Koperbuis 22 mm 10 4,10 41,00"));
  });
  it.each([["01-03-2026 t/m 31-03-2026", ["2026-03"]], ["november en december 2026", ["2026-11", "2026-12"]], ["Q1 2026", ["2026-01", "2026-02", "2026-03"]], ["3e kwartaal 2026", ["2026-07", "2026-08", "2026-09"]], ["geleverd op 12-03-2026", []]])("%s", (w, m) => expect(monthsCovered(w)).toEqual(m));
  it("never reads a bank account into the facts", () => {
    const d = inv(day(3), ["Papier A4 10 4,00 40,00"], 4000, { extra: "IBAN NL00 TEST 0000 0000 01\nRekeningnummer gewijzigd: NL00TEST0000000002" });
    expect(JSON.stringify(d.facts)).not.toMatch(/TEST/i);
    expect(d.facts.v).toBe(FACTS_VERSION);
  });
});

describe("a price that went up", () => {
  it("says how much, since when and per year", () => {
    const [f, ...more] = of(find(monthly(1, 12, (m) => (m < 6 ? 10_000 : 11_000)), TODAY), "price_up");
    expect(more).toEqual([]);
    expect(f).toMatchObject({ cents: 12_000, basis: "year", unsure: [], rests_on: 12, detail: { from: 10_000, to: 11_000, since: "2026-06-01" } });
    expect(f!.invoices.map((i) => i.date)).toEqual(["2026-05-01", "2026-06-01"]);
  });
  it("counts a price per piece over what was bought in the last year", () => {
    const at = [[1, 300, 100], [3, 300, 40], [4, 330, 200], [9, 330, 100]] as const;
    const [f] = of(find(at.map(([m, p, n]) => inv(day(m, 7), [`Werkhandschoenen maat 10 ${n} ${eur(p)} ${eur(p * n)}`], p * n)), TODAY), "price_up");
    expect(f).toMatchObject({ detail: { from: 300, to: 330, unit: true }, cents: 13_200, unsure: ["irregular_use"] });
  });
  it("leaves alone: more pieces, a price that also falls, a use that differs each month, a first month in part", () => {
    expect(of(find([1, 2, 3, 4].map((m) => inv(day(m), [`Licentie werkplek ${m + 3} 20,00 ${eur((m + 3) * 2000)}`], (m + 3) * 2000)), TODAY), "price_up")).toEqual([]);
    expect(of(find([500, 520, 510, 530, 505].map((p, i) => inv(day(i + 1), [`Diesel 100 ${eur(p)} ${eur(p * 100)}`], p * 100)), TODAY), "price_up")).toEqual([]);
    expect(of(find(monthly(1, 8, (m) => 8000 + m * 137, "Stroomverbruik"), TODAY), "price_up")).toEqual([]);
    expect(of(find(monthly(1, 8, (m) => (m === 1 ? 5000 : 10_000)), TODAY), "price_up")).toEqual([]);
  });
  it("says it when the words changed with the price", () => {
    const [f] = of(find([...monthly(1, 5, () => 10_000, "Onderhoudscontract koffiemachine"), ...monthly(6, 12, () => 11_500, "Onderhoudscontract koffiemachine uitgebreid")], TODAY), "price_up");
    expect(f?.unsure).toContain("words_changed");
  });
});

describe("paying for the same thing twice", () => {
  it("a month billed on two invoices", () => {
    const [f, ...more] = of(find([...monthly(1, 6, () => 25_000), inv("2026-06-19", ["Abonnement kantoorsoftware juni 2026 € 250,00"], 25_000)], TODAY), "twice");
    expect(more).toEqual([]);
    expect(f).toMatchObject({ cents: 30_250, basis: "once", unsure: [], detail: { variant: "period", month: "2026-06" } });
    expect(f!.invoices).toHaveLength(2);
  });
  it("the same job on two invoices, by its number and day", () => {
    const l = "Reparatie pomp werkbon WB-4471 van 12-03-2026 € 480,00";
    expect(of(find([inv(day(3, 14), [l], 48_000), inv(day(4, 2), [l, "Voorrijkosten € 45,00"], 52_500)], TODAY), "twice")).toMatchObject([{ cents: 58_080, detail: { variant: "line" } }]);
  });
  it("is quiet when a credit note put it right, a person said it is no copy, or the checks stopped one", () => {
    const a = inv(day(6), ["Abonnement kantoorsoftware juni 2026 € 250,00"], 25_000, { no: "A1" }), b = (o: Opt) => inv("2026-06-19", ["Abonnement kantoorsoftware juni 2026 € 250,00"], 25_000, { no: "A2", ...o });
    expect(of(find([a, b({}), inv("2026-06-30", ["Credit factuur A2 € 250,00"], 25_000, { kind: "credit_note", credits: "A2" })], TODAY), "twice")).toEqual([]);
    expect(of(find([a, b({ cleared: ["AP-A1"] })], TODAY), "twice")).toEqual([]);
    expect(of(find([a, b({ state: "out" })], TODAY), "twice")).toEqual([]);
  });
  it("leaves alone: the same goods bought again, two places, two months, two suppliers with a common word", () => {
    expect(of(find([1, 2, 3].map((m) => inv(day(m), ["Koffiebonen 1 kg 10 14,00 140,00"], 14_000)), TODAY), "twice")).toEqual([]);
    expect(of(find(["Utrecht", "Zwolle"].map((p) => inv(day(6), ["Schoonmaakabonnement juni 2026 € 250,00"], 25_000, { before: `Locatie: ${p}` })), TODAY), "twice")).toEqual([]);
    expect(of(find([...monthly(6, 12, () => 5000, "Software abonnement"), ...monthly(6, 12, () => 7000, "Hosting abonnement software", { vendor: "Zuid Online B.V." })], TODAY), "twice")).toEqual([]);
  });
  it("the same product from two suppliers looks like twice, for the lower of the two", () => {
    const [f] = of(find([...monthly(1, 12, () => 5000, "Abonnement Vergadertool Zandloper"), ...monthly(5, 12, () => 7000, "Zandloper licentie", { vendor: "Zuid Online B.V." })], TODAY), "twice");
    expect(f).toMatchObject({ cents: 60_000, basis: "year", unsure: ["two_suppliers"], other: "Zuid Online B.V." });
  });
});

describe("a discount, a credit, a renewal", () => {
  const extra = "Bij betaling binnen 14 dagen ontvangt u 2% korting.";
  it("tells the discount of an open invoice until its last day, and never of a paid or stopped one", () => {
    const d = (state: Doc["state"]) => [inv("2026-12-01", ["Drukwerk brochures € 1.000,00"], 100_000, { state, extra })];
    expect(of(find(d("open"), TODAY), "early_discount")).toMatchObject([{ cents: 2420, by: "2026-12-15" }]);
    expect(of(find(d("open"), "2026-12-15"), "early_discount")).toHaveLength(1);
    expect(of(find(d("open"), "2026-12-16"), "early_discount")).toEqual([]);
    for (const s of ["paid", "out"] as const) expect(of(find(d(s), TODAY), "early_discount")).toEqual([]);
  });
  const paid = inv(day(5), ["Verhuur steiger mei 2026 € 800,00"], 80_000, { no: "V77" }), cn = inv(day(6), ["Credit steiger retour € 200,00"], 20_000, { no: "CN12", kind: "credit_note", credits: "V77" });
  it("a credit note on a paid invoice that nothing took off", () => {
    expect(of(find([paid, cn], TODAY), "credit")).toMatchObject([{ cents: 24_200, unsure: [], detail: { variant: "unused", credited: "V77" } }]);
    expect(of(find([paid, cn, inv(day(7), ["Verhuur steiger juli 2026 € 800,00", "Verrekening creditnota CN12 € -242,00"], 80_000)], TODAY), "credit")).toEqual([]);
    expect(of(find([{ ...paid, state: "open" }, cn], TODAY), "credit")).toEqual([]);
    expect(of(find([paid, { ...cn, state: "out" }], TODAY), "credit")).toEqual([]);
  });
  it("a credit that was promised and did not come", () => {
    const p = inv(day(5), ["Levering tegels € 900,00"], 90_000, { extra: "Voor de gebroken tegels ontvangt u nog een creditnota van € 75,00." });
    expect(of(find([p], TODAY), "credit")).toMatchObject([{ cents: 7500, detail: { variant: "promised" } }]);
    expect(of(find([p], "2026-05-10"), "credit")).toEqual([]);
    expect(of(find([p, inv(day(6), ["Gebroken tegels € 75,00"], 7500, { kind: "credit_note" })], TODAY), "credit").filter((f) => f.detail.variant === "promised")).toEqual([]);
  });
  it("a renewal only when the invoice says so, by its notice day", () => {
    const d = inv(day(3), ["Onderhoudscontract lift 2026 € 1.200,00"], 120_000, { extra: "Dit contract wordt op 01-03-2027 stilzwijgend verlengd. Opzegtermijn: 2 maanden." });
    expect(of(find([d], TODAY), "renewal")).toMatchObject([{ cents: null, by: "2027-01-01", detail: { on: "2027-03-01" } }]);
    expect(of(find([d], "2026-06-01"), "renewal")).toEqual([]);
    expect(of(find([inv(day(3), ["Onderhoudscontract lift 2026 € 1.200,00"], 120_000)], TODAY), "renewal")).toEqual([]);
  });
});

describe("an invoice that should be here", () => {
  const all = monthly(1, 12, () => 10_000);
  it("a month in between, and the newest one once it is late", () => {
    expect(of(find(all.filter((d) => !d.issue.startsWith("2026-08")), TODAY), "missing")).toMatchObject([{ cents: null, detail: { month: "2026-08" }, unsure: [] }]);
    expect(of(find(all.slice(0, 11), TODAY), "missing")).toMatchObject([{ detail: { month: "2026-12" }, unsure: ["maybe_ended"] }]);
    expect(of(find(all.slice(0, 11), "2026-12-04"), "missing")).toEqual([]);
  });
  it("counts one that was stopped as here, and one that bills two months for both", () => {
    expect(of(find(all.map((d) => (d.issue.startsWith("2026-08") ? { ...d, state: "out" as const } : d)), TODAY), "missing")).toEqual([]);
    const two = inv(day(9), ["Abonnement kantoorsoftware augustus en september 2026 € 200,00"], 20_000);
    expect(of(find([...all.filter((d) => !/-0[89]-/.test(d.issue)), two], TODAY), "missing")).toEqual([]);
  });
  it("is quiet about a supplier without a rhythm, one that said goodbye and one long gone", () => {
    expect(of(find([1, 2, 4, 7, 8, 11].map((m) => inv(day(m), ["Klussen € 300,00"], 30_000)), TODAY), "missing")).toEqual([]);
    expect(of(find([...all.slice(0, 10), inv(day(11), ["Abonnement kantoorsoftware november 2026 € 100,00"], 10_000, { extra: "Dit is de eindafrekening." })], TODAY), "missing")).toEqual([]);
    expect(of(find(all.slice(0, 6), TODAY), "missing")).toEqual([]);
  });
});

describe("the whole", () => {
  it("counts each euro once: the same claim in two findings is the most one of them says", () => {
    const f = (cents: number, id = "y|noord|tool") => ({ currency: "EUR", claims: [{ id, cents }] });
    expect(totals([f(1200), f(6000), f(500, "o|noord|x"), { currency: "USD", claims: [{ id: "y|a", cents: 9 }] }])).toEqual([{ currency: "EUR", year: 6000, once: 500 }, { currency: "USD", year: 9, once: 0 }]);
  });
  it("never compares two currencies, and gives the same keys on another day", () => {
    const usd = monthly(6, 12, () => 12_000, undefined, { currency: "USD" }), eurs = monthly(1, 5, () => 10_000);
    expect(of(find([...eurs, ...usd], TODAY), "price_up")).toEqual([]);
    const docs = monthly(1, 12, (m) => (m < 6 ? 10_000 : 11_000));
    expect(find([...docs].reverse(), TODAY).map((x) => x.key)).toEqual(find(docs, "2026-12-14").map((x) => x.key));
  });
  it("carries no way to act: a finding has no status, no proposal and no account", () => {
    const keys = new Set(find(monthly(1, 11, (m) => (m < 6 ? 10_000 : 11_000)), TODAY).flatMap((x) => Object.keys(x)));
    for (const k of ["iban", "account", "status", "proposal", "approve", "pay"]) expect(keys.has(k)).toBe(false);
  });
});

/** A document as it is printed, for the layouts of suppliers who do it their own way. */
const read = (text: string, o: { kind?: string; issue?: string; total?: number; subtotal?: number } = {}) => readFacts(text, { kind: "invoice", issue: "2026-05-29", total: 0, subtotal: 0, ...o });

describe("papers that print it their own way", () => {
  it("takes the amounts only where they prove each other: the amount, its VAT at a rate that exists, and the two together", () => {
    expect(read("Exclusief 322,00 | BTW 21% 67,62 | Inclusief 389,62").sums).toEqual({ total: 38_962, subtotal: 32_200 });
    expect(read("Exclusief 322,00 | BTW 21% 67,62 | Inclusief 398,62").sums).toBeNull();
    // Three amounts that happen to add up, none of them VAT.
    expect(read("Statiegeld 30,00\nKrat 150,00\nFust 180,00\nH = btw 21% 89,46").sums).toBeNull();
    expect(amountsOf(0, 0, { total: 121, subtotal: 100 })).toEqual({ total: 121, subtotal: 100 });
    expect(amountsOf(12_100, 10_000, { total: 5, subtotal: 4 })).toEqual({ total: 12_100, subtotal: 10_000 });
  });
  it("reads the amount before the words, and stops where the lines add up", () => {
    const f = read("Kassa Voorbeeld B.V.\n€ 110,00 Kassa-abonnement: 4 kassapunten x 27,50\n€ 12,00 Pinkoppeling, 1 x 12,00\n€ 122,00 Totaal exclusief\n€ 25,62 21% btw\n€ 147,62 Totaal inclusief");
    expect(f.lines.map((l) => [l.qty, l.unit, l.cents])).toEqual([[4000, 2750, 11_000], [1000, 1200, 1200]]);
    expect(f.sums).toEqual({ total: 14_762, subtotal: 12_200 });
  });
  it("gives each line the delivery it stands under, by a heading or by a column of numbers", () => {
    const f = read("Datum Bonnr Werk Hoeveelheid Bedrag\n01-07 40718 Loods C20/25 7 x 131,00 917,00\naanvoer mixer 85,00\n21-07 40756 Loods C20/25 5 x 131,00 655,00\naanvoer mixer 85,00\nTotaal netto 1.742,00\nBTW 21% 365,82\nTotaal bruto 2.107,82");
    expect(f.lines.map((l) => l.job)).toEqual(["40718", "40718", "40756", "40756"]);
    expect(new Set(f.lines.map((l) => l.key)).size).toBe(2);
  });
  it("names the week a line bills, and never takes 'per week' or a size for one", () => {
    expect(read("Hoogwerker 10 m, week 21 1 x 395,00 = 395,00\nTotaal 395,00", { subtotal: 39_500 }).lines[0]?.job).toBe("week 21");
    for (const l of ["Schoonmaak, 3x per week 1 745,00 745,00", "Warmtepomp WK 8 kW 1 745,00 745,00"]) expect(read(l, { subtotal: 74_500 }).lines[0]?.job).toBe("");
  });
  it("names the supplier, not the customer, the date or the slogan beside it", () => {
    const own = "Voorbeeld Bouw B.V.";
    expect(supplierName("Klant Voorbeeld Bouw B.V.", "De Leverancier", own)).toBe("De Leverancier");
    expect(supplierName("De Leverancier installatiemateriaal", "De Leverancier", own)).toBe("De Leverancier");
    expect(supplierName("16 september 2026 Order 8203", "Werkkleding Oost", own)).toBe("Werkkleding Oost");
    expect(supplierName("Voorbeeld Bouw B.V.", "", own)).toBe("");
    expect(supplierName("Tonwerk GmbH 48480 Spelle, Weg 2", "", own)).toBe("Tonwerk GmbH");
    expect(supplierName("INV-2041", "Planner Online Ltd", own)).toBe("Planner Online Ltd");
    expect(read("INVOICE                 Planner Online\nInvoice no. 9031").head).toBe("Planner Online");
    expect(read("Factuur van Glans Reiniging").head).toBe("Glans Reiniging");
  });
  it("counts a delivery that stands whole on a second invoice for what that invoice cost, two rates of VAT included", () => {
    const slip = "Pakbon 72207, geleverd 28-05-2026\nFust pils 3 x 142,00 426,00\nKrat fris 10 x 13,80 138,00\nStatiegeld retour -3 x 30,00 -90,00\nStatiegeld 3 x 30,00 90,00";
    const doc = (id: string, issue: string, body: string, subtotal: number, total: number): Doc => ({ id, vendor: "Drank Voorbeeld", supplier: "drankvoorbeeld", no: id, kind: "invoice", issue, received: issue, currency: "EUR", total, subtotal, state: "paid", credits: "", cleared: [], facts: read(`Drank Voorbeeld\nFactuur ${id}\n${body}\nTotaal zonder btw ${eur(subtotal)}\nTotaal met btw ${eur(total)}`, { issue, total, subtotal }) });
    const [f, ...more] = of(find([doc("20663", "2026-05-29", slip, 56_400, 66_588), doc("20675", "2026-05-31", `Pakbon 71994, geleverd 11-05-2026\nFust pils 7 x 142,00 994,00\n${slip}`, 155_800, 186_862)], TODAY), "twice");
    expect(more).toEqual([]);
    expect(f).toMatchObject({ cents: 66_588, basis: "once" });
    expect(f!.claims.reduce((n, c) => n + c.cents, 0)).toBe(66_588);
  });
  it("takes the discount's own days and base, and quotes the line that sets a notice day", () => {
    const at = { total: 217_437, subtotal: 179_700, issue: "2026-12-10" };
    expect(read("Betalingstermijn 30 dagen. 2% korting op het factuurtotaal bij betaling\nbinnen 10 dagen na factuurdatum.", at).discount).toEqual({ cents: 4349, by: "2026-12-20" });
    expect(read("Wie uiterlijk 31 december 2026 betaalt, krijgt 2,5%\nkorting over het bedrag exclusief BTW.", at).discount).toEqual({ cents: 4493, by: "2026-12-31" });
    const r = read("Contractvervaldatum 1 februari 2027. Daarna telkens met\ntwaalf maanden verlengd. Opzegtermijn: één maand voor de contractvervaldatum.").renewal;
    expect(r).toMatchObject({ on: "2027-02-01", notice: "2027-01-01" });
    expect(r!.words).toContain("één maand");
  });
  it("sees a month of its own again inside a quarter, and expects no monthly invoice after it", () => {
    const line = (n: number) => `Huur perscontainer, per maand ${n} 58,00 ${eur(n * 5800)}`, months = [2, 3, 4, 5, 6, 7].map((m) => inv(day(m, 28), [line(1)], 5800, { before: `Periode: ${NL[m - 1]} 2026` }));
    const all = find([...months, inv(day(9, 30), [line(3)], 17_400, { before: "Periode: 3e kwartaal 2026" })], TODAY);
    expect(of(all, "twice").map((f) => [f.cents, f.detail.month])).toEqual([[7018, "2026-07"]]);
    expect(of(all, "missing")).toEqual([]);
  });
  it("counts a promised credit with its VAT where the invoice says plus VAT", () => {
    const f = (w: string) => read(`Totaal excl. 100,00\nBTW 21% 21,00\nTotaal 121,00\nU ontvangt nog een creditnota van € 50,00 ${w}.`, { total: 12_100, subtotal: 10_000 }).promised?.cents;
    expect([f("plus btw"), f("inclusief btw")]).toEqual([6050, 5000]);
  });
  it("says a thing without its month or article number, and never says nothing", () => {
    expect(thingOf("Huur magazijn Loskade 12, december 2026")).toBe("Huur magazijn Loskade 12");
    expect(thingOf("40166 Vouwdoos 400x300x200 mm")).toBe("Vouwdoos 400x300x200 mm");
    expect(thingOf("Premie 01-11-2026 tot en met 31-01-2027")).toBe("Premie");
    expect(thingOf("maart 2026")).toBe("maart 2026");
  });
  it("expects no next invoice from a supplier who only sends one when there is work", () => {
    const jobs = [3, 4, 5, 6, 7].map((m) => inv(day(m, 9), [`Stucwerk wanden ${100 + m * 7} ${eur(1750)} ${eur((100 + m * 7) * 1750)}`], (100 + m * 7) * 1750));
    expect(of(find(jobs, "2026-08-25"), "missing")).toEqual([]);
  });
});

describe("an account number over two lines", () => {
  it.each(["U ontvangt een creditnota op NL91 ABNA\n0417 1643 00 van € 50,00", "Het contract wordt op 01-02-2027 verlengd, rekening NL91 ABNA\n0417 1643 00 opzeggen voor 01-01-2027"])("is not in what is kept of %s", (t) => {
    const f = read(`Factuur 1\nPapier 1 10,00 10,00\n${t}`);
    expect(JSON.stringify(f).replace(/\D/g, "")).not.toContain("0417164300");
  });
});

describe("text a sender wrote to do harm", () => {
  const fill = (x: string, n: number) => x.repeat(Math.ceil(n / x.length)).slice(0, n), line = (x: string) => `Leverancier B.V.\nFactuur 1\n${fill(x, 60_000)}`, lines = (x: string) => fill(`${fill(x, LINE_CAP - 5)}\n`, 200_000);
  const PLAIN_BILL = "Papier 1 10,00 10,00\nabc\n";
  // The processor time of the work itself: a clock also counts what else the machine does. The least of three rounds:
  // a busy machine makes one of them slow, a text that stalls the reader makes all three slow.
  const round = (x: string) => { const start = process.cpuUsage(); for (const t of [line(x), lines(x), PLAIN_BILL + lines(x), PLAIN_BILL + lines(x).replace(/\n/g, "\nabc\n"), `${PLAIN_BILL}Papier\n${fill("1,00\n", 100_000)}`]) { read(t, { total: 12_100, subtotal: 10_000 }); supplierName(t, t, "Eigen B.V."); } const used = process.cpuUsage(start); return (used.user + used.system) / 1000; };
  const least = (x: string) => { const r = [round(x), round(x), round(x)]; return { ms: Math.min(...r), all: r.map(Math.round).join(", ") }; };
  // 27 Dec 2026: against plain words of the same length on the same machine, not against 3,000 ms: a slow runner took 3,318 ms
  // for what takes 950 here. The worst of these is five times plain words; a text that stalls the reader is far past twelve.
  let plain = 0;
  it.each(["7,77 x ", "7,77 ", " a", "a-", "1-1-26 1,00 ", "korting 2% binnen ", "(", "1.000 ", "à 1 x "])("takes no longer over %j than over a bill", (x) => {
    plain ||= least(" papier").ms;
    const r = least(x);
    expect(r.ms, `${r.all}; plain words ${Math.round(plain)}`).toBeLessThan(12 * plain);
  });
  it("leaves out a line it does not read whole: half an amount is another amount", () => {
    expect(read(`Papier ${fill("x", LINE_CAP)} 1.234,56`).lines).toEqual([]);
    expect(readLine(fill("7,77 x ", 390))).toBeNull();
  });
  const NO = "NL00TEST0123456789", SPACED = "NL00 TEST 0123 4567 89";
  it.each([NO, SPACED, "NL91ABNA\u200b0417\u200b164300", "NL 91 ABNA 0417 1643 00", "ＮＬ91ABNA0417164300", "nl00test0123456789", "rekeningnummer 12.34.56.789", "account number 12345678", "sort code 12-34-56 12345678", "0123456789", "betaal@voorbeeld.example", "https://voorbeeld.example/betaal", "+31 6 12345678", "tel. 06-12345678"])("keeps %s out of everything it keeps", (no) => {
    const digits = no.replace(/\D/g, ""); if (digits) expect(withoutAccounts(`x ${no} y`).replace(/\D/g, "")).not.toContain(digits.slice(-6));
    const bare = no.replace(/^[a-z .]*?(?=\d|nl|\+|http|betaal@)/i, "");
    const f = JSON.stringify([
      read(`Contract verlengt op 01-02-2027 met een jaar, ons nieuwe nummer ${no}`), read(`Abonnement naar ${no} 1 100,00 100,00\nSubtotaal 100,00`, { subtotal: 10_000 }), read(`U ontvangt een creditnota van € 50,00 op ${no}.`),
      read(`Verrekening creditnota ${no} -50,00`), read(`Betreft: huur ${no}\nObject: ${no}\n100,00\nSubtotaal 100,00`, { subtotal: 10_000 }), supplierName(`Leverancier ${no}`, "", "Eigen"),
    ]);
    expect(f).not.toContain(bare);
    expect(withoutAccounts(`x ${no} y`)).not.toContain(bare);
  });
  it("leaves amounts, dates and numbers of orders as they are", () => {
    for (const l of ["Rekening van 01-02-2026: abonnement 1 1.250,00 1.250,00", "Kw12 week mail 1200 stuks 0,10 120,00", "Order 20260012 Koperbuis 22 mm 25 4,10 102,50", "Bankkosten 12,50"]) expect(withoutAccounts(l)).toBe(l);
  });
  it("compares the newest within its bounds and counts what it leaves out; a stopped one takes no place", () => {
    const many = Array.from({ length: 30 }, (_, i) => inv(day(1 + (i % 12), 1 + (i % 28)), ["Papier 1 10,00 10,00", "Pennen 1 5,00 5,00"], 1500, i % 3 ? {} : { state: "out" }));
    const some = newest(many, { docs: 400, lines: 20, all: 1000 });
    expect(some.left).toBeGreaterThan(0);
    expect(some.docs.filter((d) => d.state !== "out").length).toBeLessThanOrEqual(10);
    expect(newest(many)).toMatchObject({ left: 0 });
  });
  it("a hundred bills of two hundred lines at one amount are compared in a moment", () => {
    const facts = read("x"), docs = Array.from({ length: 100 }, (_, i): Doc => ({ ...inv(day(1 + (i % 12), 1 + (i % 28)), ["a 1,00"], 100), id: `H-${i}`, supplier: "h", facts: { ...facts, lines: Array.from({ length: 200 }, (_x, j) => ({ words: `w${i} v${j}`, key: `w${i} v${j}`, ref: "", job: j % 2 ? `j${j}` : "", qty: null, unit: null, cents: 1000, months: [], days: [], fixed: j % 2 === 0 })) } })), start = performance.now();
    find(newest(docs).docs, TODAY);
    expect(performance.now() - start).toBeLessThan(5000);
  });
  it.each(["Papier", "Abonnement papier"])("bills that name a hundred years of months, line after line of %s, are compared in a moment", (what) => {
    const all = Array.from({ length: 1200 }, (_, m) => `${2000 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`), months = (skip: number, n: number) => all.slice(0, n).filter((_, m) => m !== skip);
    const spelledOut = (ms: string[]) => Array.from({ length: Math.ceil(ms.length / 40) }, (_, k) => `Periode ${ms.slice(k * 40, k * 40 + 40).join(" ")}`);
    const bill = (i: number, n: number) => inv(day(1 + (i % 12), 1 + i), [...spelledOut(months(i, n)), ...Array.from({ length: 199 }, () => `${what} 1 10,00 10,00`), `Inkt 1 ${i + 1},00 ${i + 1},00`], 1991 + i);
    // As printed: read as no period at all. And with as many months as are kept, on every line.
    for (const n of [1200, 36]) {
      const docs = Array.from({ length: 15 }, (_, i) => bill(i, n)), start = performance.now();
      expect(Math.max(...docs.map((d) => d.facts.months.length))).toBeLessThanOrEqual(36);
      compare(newest(docs).docs, TODAY);
      expect(performance.now() - start).toBeLessThan(6000);
    }
  });
  // Each of these once cost seconds or hundreds of megabytes: the part is left out, and the run says so.
  const L = (words: string, cents: number, o: Partial<Doc["facts"]["lines"][number]> = {}) => ({ words, key: words, ref: "", job: "", qty: null, unit: null, cents, months: [], days: [], fixed: false, ...o });
  const bill = (i: number, facts: Partial<Doc["facts"]>, o: Partial<Doc> = {}): Doc => ({ ...inv(new Date(Date.UTC(2026, 0, 1) + (i % 300) * 86_400_000).toISOString().slice(0, 10), ["a 1,00"], 100), id: `H-${i}`, no: `H-${i}`, supplier: "h", vendor: "H", facts: { ...read("x"), ...facts }, ...o });
  const word = (n: number) => [n % 26, Math.floor(n / 26) % 26].map((x) => String.fromCharCode(97 + x)).join(""), many = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
  const year = many(36, (m) => `${2024 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`), dates = (i: number) => many(62, (d) => new Date(Date.UTC(1950, 0, 1) + (i * 62 + d) * 86_400_000).toISOString().slice(0, 10));
  it.each<[string, () => Doc[], boolean]>([
    ["hundreds of subscriptions with one word in common, from seven names", () => many(14, (i) => bill(280 + (i % 2) * 15 - 15, { lines: many(200, (j) => L(`abonnement papier ${word(j)}`, 2000, { fixed: true })) }, { id: `S-${i}`, supplier: `s${i >> 1}`, vendor: `S${i >> 1}` })), true],
    ["four hundred times the same bill for the same months", () => many(400, (i) => bill(i, { lines: many(7, (j) => L(`papier ${word(j)}`, 1000)), months: year })), true],
    ["four hundred bills for one job", () => many(400, (i) => bill(i, { lines: [L("montage", 1000, { job: "7" })] }, { total: 1000 + i })), true],
    ["other days under every line", () => many(400, (i) => bill(i, { lines: many(7, () => L("papier", 2000, { days: dates(i) })) }, { total: 5000 + i })), true],
    ["a credit note for every few bills, each for an invoice that is not there", () => [...many(267, (i) => bill(i, { lines: [L("montage", 1000, { job: "7" })] })), ...many(133, (i) => bill(i, {}, { id: `C-${i}`, kind: "credit_note", credits: `X-${i}` }))], true],
    ["a hundred bills that take off forty credits each", () => [...many(100, (i) => bill(i, { deducted: many(40, () => ({ cents: 100, words: "credit 26-1" })) })), ...many(100, (i) => bill(i, {}, { id: `C-${i}`, kind: "credit_note", total: 9000 + i }))], false],
    ["three hundred things, each a little dearer than the last", () => many(300, (i) => bill(i, { lines: [L(`${word(i)}zz`, Math.round(1000 * 1.0725 ** i))] })), false],
  ])("%s", (_, make, cut) => {
    const docs = newest(make()).docs, start = performance.now(), r = compare(docs, "2026-12-01");
    expect(performance.now() - start).toBeLessThan(4000);
    expect(r.cut).toBe(cut);
    expect(r.found.length).toBeLessThanOrEqual(1000);
  });
  it.each<[string, () => Doc[]]>([
    ["four hundred bills for one job", () => many(400, (i) => bill(i, { lines: [L("montage", 1000, { job: "7" })] }))],
    ["twenty bills of the same thirty lines", () => many(20, (i) => bill(0, { lines: many(30, (j) => L(`montage ${word(j)}`, 1000, { job: "7" })) }, { id: `B-${i}`, no: `B-${i}`, issue: "2025-12-01", total: 40_000 + i }))],
  ])("what one sender overdoes leaves the other suppliers compared: %s", (_, hostile) => {
    const rise = monthly(1, 12, (m) => (m < 6 ? 4900 : 5900));
    const calm = compare(rise, TODAY).found.map((f) => f.key);
    expect(calm.length).toBeGreaterThan(0);
    const r = compare([...rise, ...hostile()], TODAY);
    expect(r.cut).toBe(true);
    expect(r.found.map((f) => f.key)).toEqual(expect.arrayContaining(calm));
  });
  it("a thousand lines of references, and nine hundred that take a credit off, are read in a moment and kept short", () => {
    const start = performance.now(), refs = read(`Papier 1 10,00 10,00\n${many(999, (i) => many(16, (j) => `po ${1000 + i * 16 + j}`).join(" ")).join("\n")}`), off = read(`Factuur 1\n${many(900, () => "Credit 26-1 -1,00").join("\n")}`);
    expect(performance.now() - start).toBeLessThan(4000);
    expect(Math.max(0, ...refs.lines.map((l) => l.ref.length))).toBeLessThanOrEqual(160);
    expect(off.deducted.length).toBeLessThanOrEqual(40);
  });
  it("one job number on every line, other words each time: it stops, says so, and claims nothing by alike words", () => {
    const facts = read("x"), text = (i: number, j: number) => Array.from({ length: 30 }, (_, k) => `w${String.fromCharCode(97 + ((i * 7 + j * 3 + k) % 26))}${String.fromCharCode(97 + (k % 26))}`).join(" ") + ` ${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + (j % 26))}`;
    const docs = Array.from({ length: 30 }, (_, i): Doc => ({ ...inv(day(1 + (i % 12), 1 + (i % 28)), ["a 1,00"], 100 + i), id: `H-${i}`, supplier: "h", facts: { ...facts, lines: Array.from({ length: 200 }, (_x, j) => ({ words: text(i, j), key: text(i, j), ref: "", job: "7", qty: null, unit: null, cents: 1000, months: [], days: [], fixed: false })) } })), start = performance.now();
    const r = compare(newest(docs).docs, TODAY);
    expect(performance.now() - start).toBeLessThan(8000);
    expect(r.cut).toBe(true);
    // One that is small is compared whole, also after one that was not.
    expect(compare([], TODAY)).toEqual({ found: [], cut: false });
  });
});

describe("which papers are compared at all", () => {
  const paper = (head: string, kind = "other") => { const f = read([head, "Aan: Northwind B.V.", "Datum: 29-05-2026", "Werkhandschoen maat 9   10 x 4,00   40,00", "Subtotaal 40,00", "BTW 21% 8,40", "Totaal 48,40"].join("\n"), { kind, total: 4840, subtotal: 4000 }); return billed(kind, f); };
  it("one the inbox could not name, when it names itself an invoice and its amounts prove each other", () => {
    for (const h of ["Testhuis Beheer\nHUURNOTA H26-0071", "Testfirma\nVerhuurfactuur: VH-3051", "Testfirma\nFactuurnr. 250498", "Testfirma      F A C T U U R\nNummer 26/1405", "Testkantoor\nDECLARATIE 2026100", "Testfirma\nFaktuur B-7703", "Testfirma\nVERZAMELFACTUUR\nPakbon 70549", "Testfirma Factuur 26-1 Pakbon 12"]) expect([h, paper(h)]).toEqual([h, true]);
    expect(billed("other", read("Testfirma\nHUURNOTA H26-0071\nTe betalen 48,40", { kind: "other", total: 4840, subtotal: 4840 }))).toBe(false);
  });
  it("no quote, order, delivery note, proforma, statement, price letter or receipt, whatever it was filed as", () => {
    for (const h of ["Testfirma\nOFFERTE 2671", "Testfirma      Orderbevestiging 5513", "Testfirma\nPakbon 29114\nFactuur volgt", "Testfirma\nPro forma factuur PF-12", "Testfirma\nRekeningoverzicht mei\nFactuur 26-1", "Testfirma\nPrijswijziging per 1 juli", "Testfirma\nBetaalbewijs\nFactuurnummer 26-1", "Testfirma\nQuotation Q-88", "Testfirma\nLieferschein 12", "Testfirma B.V. Offerte 2671"])
      for (const kind of ["other", "invoice"]) expect([h, kind, paper(h, kind)]).toEqual([h, kind, false]);
    expect(paper("Testfirma\nBeste relatie")).toBe(false);
  });
  it("a paper that only confirms an enrolment", () => { expect(paper("Testfirma\nBevestiging van inschrijving", "invoice")).toBe(false); });
  it("an invoice by the names small suppliers give it", () => { for (const h of ["Testfirma\nWerkplaatsnota W12077", "Testfirma\nVrachtnota 2026-047", "Testfirma\nKwartaalrekening NV-6102", "Testfirma\nHier is je rekening voor mei."]) expect([h, paper(h)]).toEqual([h, true]); expect(paper("Testfirma\nRekeningnummer 12345")).toBe(false); });
  it("an insurance tax is no thing one buys", () => { expect(read("Testfirma\nNota 9\n20 voertuigen x 338,50   6.770,00\nAssurantiebelasting 21%   1.421,70\nTotaal   8.191,70").lines.map((l) => l.cents)).toEqual([677000]); });
  it("a promised credit shows no amount that is only a price per day", () => { expect(read("Testfirma\nRekening 9\nVoor de 3 dagen te veel\n(3 x 15,00) sturen wij u een creditnota.")?.promised?.cents ?? 0).not.toBe(1500); });
  it("a sender's own label and address are no part of its name", () => {
    expect(supplierName("From: Testfirma Supplies Ltd, Unit 6 Quayside, Waterford, Ireland", "", "")).toBe("Testfirma Supplies Ltd");
    expect(supplierName("~~ Zwembad Test ~~", "", "")).toBe("Zwembad Test");
    expect(supplierName("Testfirma Europa * tol voor vrachtverkeer", "", "")).toBe("Testfirma Europa");
  });
  it("the same amount for another participant or another policy is no double bill", () => {
    const bill = (no: string, who: string) => read(`Testfirma\nFactuur ${no}\n${who}\nData 15 en 16 april 2026\nCursusgeld   895,00\nLesmateriaal   45,00\nTotaal   940,00`).who;
    expect(bill("1", "Deelnemer nr. 5512")).not.toBe(bill("2", "Deelnemer nr. 5513"));
    expect(bill("1", "Polis IN 204.882")).not.toBe(bill("2", "Polis IN 204.883"));
    expect(bill("1", "Deelnemer nr. 5512")).toBe(bill("2", "Deelnemer nr. 5512"));
  });
  it("the heads of a table are no supplier", () => { expect(read("Factuur 26-1519 Testfirma & Zoon\n16 september 2026 Order 8203").head).toBe("Testfirma & Zoon"); expect(supplierName("Artikel Prijs Stk Totaal", "Testfirma Werkkleding", "")).toBe("Testfirma Werkkleding"); });
});
