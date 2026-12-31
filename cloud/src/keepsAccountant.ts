// One page for the accountant (24 Dec 2026): what they get, how one of the company's own bills went into the books, and how
// they check it. The example is a real one from the ledger; without one the page says so. Same page, letters and
// tags as the report (./keepsPage.ts). Pure: no I/O.
import type { Books, KeepFacts, Sum } from "./keepsFacts.js";
import { KeepSheet, LINE, PAGE, SOFT } from "./keepsPage.js";
import { amountsOf, cap, day, join, KEEP_WORDS } from "./keepsWords.js";
import { clip, grouped, INK, moneyOf, safe, type Lang, type Type } from "./savingsPdf.js";
import { VAT_CODES } from "../../src/ledger/vat.js";
import { ACCOUNT_NAMES_NL, LEDGER_ACCOUNTS } from "../../src/ledger/accounts.js";

const { l: L, r: R, main: M, foot: FOOT } = PAGE;
const BODY: Type = { size: 10.5 }, LEAD = 15, SMALL: Type = { size: 8.5, color: SOFT }, LABEL: Type = { size: 12, cut: "strong", track: -4 };

export const ACCOUNTANT_WORDS = {
  en: {
    h: "For the accountant",
    lede: (who: string, filed: boolean) => `${who} tried Purser, software that checks and pays supplier invoices. It was a pilot with test money${filed ? "; what went in a file for the company’s own bank is apart" : ": no supplier received money"}. Keep these entries out of the real books and the VAT return; book and pay the real invoices as always.`,
    get: "What you get", get_t: [
      "Files to import. For Xero and Exact the bills and the journal entries, for QuickBooks the bills. You import them by hand; check the first import line by line. Or everything as one export.",
      "Your own sign-in with the role of accountant. It reads everything and changes nothing. For an auditor the owner can make a read key that ends by itself, after 30 days at most.",
    ],
    books: "How it goes into the books", books_t: "Two entries for each bill: one once it has passed the checks, on the invoice’s own date (or the first day of the next open month), and one when it is paid.",
    settled: (k: string, one: boolean, sum: string) => `${k} ${one ? "has" : "have"} both${sum ? `, ${sum} in all` : ""}.`,
    unpaid: (k: string, one: boolean, sum: string) => `${k}${sum ? `, ${sum},` : ""} ${one ? "has" : "have"} the first only and ${one ? "is" : "are"} still open.`,
    short: (k: string, one: boolean, sum: string) => `${k} paid ${one ? "invoice does" : "invoices do"} not have both entries${sum ? `, ${sum}` : ""}: ask why.`,
    bank: (k: string, one: boolean, sum: string) => `${k}${sum ? `, ${sum},` : ""} ${one ? "was" : "were"} paid by the company’s own bank: here ${one ? "it still stands" : "they still stand"} open.`,
    unsure: (k: string, one: boolean, sum: string) => `${k}${sum ? `, ${sum},` : ""} may have been paid already: Purser got no answer. Look at the bank before ${one ? "it is" : "they are"} paid again.`,
    back: (k: string, one: boolean, sum: string) => `${k}${sum ? `, ${sum},` : ""} ${one ? "was" : "were"} paid and came back: ${one ? "it is" : "they are"} owed again.`,
    reversed: (k: string, one: boolean, sum: string) => `${k}${sum ? `, ${sum},` : ""} ${one ? "was" : "were"} booked and taken out again: no debt.`,
    credits: (k: string, one: boolean, sum: string) => `${k} credit ${one ? "note" : "notes"}${sum ? `, ${sum},` : ""} ${one ? "is" : "are"} not in the ledger and in no sum here: set ${one ? "it" : "them"} off yourself.`,
    open: (k: string, one: boolean, sum: string, down: string, held: boolean) => `${k} ${one ? "invoice" : "invoices"}${sum ? `, ${sum},` : ""} ${one ? "is" : "are"} neither paid nor in the ledger${held ? `, because Purser did not let ${one ? "it" : "them"} through` : ""}${down ? `; the company turned down ${one ? "this one" : down}` : ""}. Look before you accrue: a double bill or a fraud is no debt. The report’s annex lists ${one ? "it" : "them"}.`,
    example: (no: string, who: string, date: string) => `Invoice ${no} from ${who}${date ? `, ${date}` : ""}:`, vat: "VAT code",
    codes: { P21: "purchase, 21% VAT, reclaimable", P9: "purchase, 9% VAT, reclaimable", P0: "purchase without VAT", PRC_NL: "Dutch purchase, VAT reverse-charged", PRC_EU: "bought in another EU country, VAT reverse-charged", PRC_NONEU: "bought outside the EU, VAT reverse-charged", PF_DE19: "German VAT, not reclaimable in the Dutch return" } as Record<string, string>,
    reverse: (box: string) => `so it is booked both as owed (box ${box} of the Dutch return) and as input VAT (5b)`, owed: "On 2210 it stands with the VAT on sales; the code keeps the two apart.",
    none: "No bill of this pilot is in the ledger, so there is no example here.",
    entry: (n: number, d: string) => `Entry ${n}, ${d}`, account: "Account", debit: "Debit", credit: "Credit", hash: "Entry’s fingerprint",
    check: "How you check it", check_t: (n: string) => [
      `There are ${n} entries. Each carries a fingerprint of itself and of the one before, so an entry that is changed or taken out later shows.`,
      "Each payment has a file with its terms, who decided and the signature. A public program checks it without Purser; the annex of the report says how.",
      "What none of this shows is whether the goods arrived.",
    ],
  },
  nl: {
    h: "Voor de accountant",
    lede: (who: string, filed: boolean) => `${who} probeerde Purser, software die facturen controleert en betaalt. Het was een pilot met testgeld${filed ? "; wat in een bestand voor de eigen bank ging staat daar los van" : ": geen leverancier kreeg geld"}. Houd deze boekingen uit de echte boeken en de btw-aangifte; boek en betaal de echte facturen zoals altijd.`,
    get: "Wat je krijgt", get_t: [
      "Bestanden om te importeren. Voor Xero en Exact de facturen en de journaalposten, voor QuickBooks de facturen. Je importeert ze met de hand; loop de eerste import regel voor regel na. Of alles in één export.",
      "Een eigen account met de rol accountant. Die leest alles en verandert niets. Voor een controleur kan de eigenaar een leessleutel maken die vanzelf stopt, na hoogstens 30 dagen.",
    ],
    books: "Zo komt het in de boeken", books_t: "Twee boekingen per factuur: één als hij door de controles is, op de factuurdatum (of de eerste dag van de volgende open maand), en één als hij is betaald.",
    settled: (k: string, one: boolean, sum: string) => `${k} ${one ? "heeft" : "hebben"} beide${sum ? `, samen ${sum}` : ""}.`,
    unpaid: (k: string, one: boolean, sum: string) => `${k}${sum ? `, ${sum},` : ""} ${one ? "heeft" : "hebben"} alleen de eerste en ${one ? "staat" : "staan"} nog open.`,
    short: (k: string, one: boolean, sum: string) => `${k} betaalde ${one ? "factuur heeft" : "facturen hebben"} niet beide boekingen${sum ? `, ${sum}` : ""}: vraag waarom.`,
    bank: (k: string, one: boolean, sum: string) => `${k}${sum ? `, ${sum},` : ""} ${one ? "is" : "zijn"} door de eigen bank van het bedrijf betaald: hier ${one ? "staat die" : "staan die"} nog open.`,
    unsure: (k: string, one: boolean, sum: string) => `${k}${sum ? `, ${sum},` : ""} ${one ? "kan" : "kunnen"} al betaald zijn: Purser kreeg geen antwoord. Kijk bij de bank voordat je ${one ? "hem" : "ze"} nog een keer betaalt.`,
    back: (k: string, one: boolean, sum: string) => `${k}${sum ? `, ${sum},` : ""} ${one ? "is" : "zijn"} betaald en teruggekomen: ${one ? "die is" : "die zijn"} weer verschuldigd.`,
    reversed: (k: string, one: boolean, sum: string) => `${k}${sum ? `, ${sum},` : ""} ${one ? "is" : "zijn"} geboekt en er weer uitgehaald: geen schuld.`,
    credits: (k: string, one: boolean, sum: string) => `${k} ${one ? "creditnota" : "creditnota’s"}${sum ? `, ${sum},` : ""} ${one ? "staat" : "staan"} niet in het grootboek en in geen som hier: verreken ${one ? "die" : "ze"} zelf.`,
    open: (k: string, one: boolean, sum: string, down: string, held: boolean) => `${k} ${one ? "factuur" : "facturen"}${sum ? `, ${sum},` : ""} ${one ? "is" : "zijn"} niet betaald en ${one ? "staat" : "staan"} niet in het grootboek${held ? `, omdat Purser ${one ? "hem" : "ze"} tegenhield` : ""}${down ? `; het bedrijf wees er ${down} af` : ""}. Kijk voordat je ${one ? "hem" : "ze"} boekt: een dubbele factuur of fraude is geen schuld. De bijlage van het verslag noemt ${one ? "hem" : "ze"}.`,
    example: (no: string, who: string, date: string) => `Factuur ${no} van ${who}${date ? `, ${date}` : ""}:`, vat: "Btw-code",
    codes: { P21: "inkoop, 21% btw, aftrekbaar", P9: "inkoop, 9% btw, aftrekbaar", P0: "inkoop zonder btw", PRC_NL: "inkoop in Nederland, btw verlegd", PRC_EU: "gekocht in een ander EU-land, btw verlegd", PRC_NONEU: "gekocht buiten de EU, btw verlegd", PF_DE19: "Duitse btw, niet aftrekbaar in de Nederlandse aangifte" } as Record<string, string>,
    reverse: (box: string) => `dus geboekt als verschuldigd (rubriek ${box}) en als voorbelasting (5b)`, owed: "Op 2210 staat het bij de btw over verkopen; de code houdt ze uit elkaar.",
    none: "Er staat geen factuur uit deze pilot in het grootboek, dus hier staat geen voorbeeld.",
    entry: (n: number, d: string) => `Boeking ${n}, ${d}`, account: "Rekening", debit: "Debet", credit: "Credit", hash: "Vingerafdruk van de boeking",
    check: "Zo controleer je het", check_t: (n: string) => [
      `Er zijn ${n} boekingen. Elke boeking draagt een vingerafdruk van zichzelf en van de vorige, dus een boeking die later is veranderd of weggehaald valt op.`,
      "Elke betaling heeft een dossier met de gegevens, wie besliste en de handtekening. Een openbaar programma controleert het zonder Purser; de bijlage van het verslag zegt hoe.",
      "Wat dit niet laat zien, is of de spullen zijn aangekomen.",
    ],
  },
} as const;

export async function accountantPage(f: KeepFacts, books: Books, lang: Lang): Promise<Buffer> {
  const w = ACCOUNTANT_WORDS[lang], named = safe(f.company, 80), company = /[\p{L}\p{N}]/u.test(named) ? named : KEEP_WORDS[lang].no_name;
  const sheet = () => new KeepSheet(`${w.h}: ${company}`, lang, new Date(f.as_of));
  // One page whatever the invoice held: set on a sheet that is thrown away first, closer until it fits; an entry of very many lines is left out.
  const [air, example] = [[1, true], [.8, true], [.6, true], [.4, true], [.2, true], [0, true], [.6, false]].find(([a, e]) => accountantBody(sheet(), a as number, e as boolean) <= FOOT - 24) ?? [0, false], s = sheet();
  accountantBody(s, air as number, example as boolean);
  return s.finish();

  function accountantBody(s: KeepSheet, air: number, example: boolean): number {
  s.page();
  s.deco(() => {
    s.feather(L - 2, 47, 17); s.text("Purser", L + 20, 60.5, { size: 13, cut: "strong", track: -8 });
    s.text(clip(company, 260, SMALL), R, 60.5, { ...SMALL, align: "right" }); s.text(day(f.as_of, lang), R, FOOT, { ...SMALL, align: "right" });
  });
  let y = s.para(w.h, L - 2, 120, R - L, { size: 34, track: -24 }, 39, "H1");
  y = s.para(w.lede(company, f.rows.some((r) => r.own_bank)), L, y + 26 + 4 * air, R - L, { size: 11.5, color: SOFT }, 17) + 38 + 8 * air;
  const part = (label: string) => { s.deco(() => s.rule(L, R, y - 20 - 2 * air, .35, LINE)); s.para(label, L, y, M - L - 14, LABEL, 15, "H2"); };
  const say = (ts: readonly string[]) => { for (const t of ts) y = s.para(t, M, y, R - M, BODY, LEAD) + LEAD + 2 + 4 * air; y -= LEAD + 2 + 4 * air; };

  part(w.get); say(w.get_t); y += 35 + 9 * air;
  // Each kind of the ledger, with how many and their sums; one that is empty is not named.
  const h = books.shelf, told = (x: Sum | undefined, say: (k: string, one: boolean, sum: string) => string) => (x?.n ? say(cap(KEEP_WORDS[lang].n(x.n)), x.n === 1, join(amountsOf(x.cents, lang), lang === "nl" ? "en" : "and")) : "");
  part(w.books); say([[w.books_t, told(h?.settled, w.settled), told(h?.short, w.short), told(h?.unpaid, w.unpaid), told(h?.bank, w.bank), told(h?.back, w.back), told(h?.unsure, w.unsure), told(h?.reversed, w.reversed), told(h?.unbooked, (k, one, sum) => w.open(k, one, sum, h!.unbooked.down ? KEEP_WORDS[lang].n(h!.unbooked.down) : "", h!.unbooked.held)), told(f.credits, w.credits)].filter(Boolean).join(" ")]);
  const x = example ? books.example : null;
  if (!x) { if (!books.example) y = s.para(w.none, M, y + 22, R - M, BODY, LEAD); }
  else {
    const row = x.row; // the lines are the ledger's own
    y = s.para(w.example(safe(row.copy?.invoice_no ?? row.invoice_no, 40), safe(row.supplier, 60), row.issue_date ? day(row.issue_date, lang) : ""), M, y + 22, R - M, BODY, LEAD) + 20 + 4 * air;
    const coded = [...new Set(x.entries.flatMap((e) => e.lines.flatMap((l) => l.vat_code ?? [])))].slice(0, 3), D = R - 78, num: Type = { size: 9.5, tab: true, align: "right" };
    for (const e of x.entries) s.within("Table", () => {
      s.within("TR", () => {
        s.say("TH", () => { s.text(w.entry(e.id, day(e.date, lang)), M, y, SMALL); }, { scope: "Column" });
        s.say("TH", () => { s.text(w.debit, D, y, { ...SMALL, align: "right" }); }, { scope: "Column" }); s.say("TH", () => { s.text(w.credit, R, y, { ...SMALL, align: "right" }); }, { scope: "Column" });
      });
      y += 6;
      for (const l of e.lines) {
        s.deco(() => s.rule(M, R, y, .35, LINE));
        const name = (lang === "nl" ? ACCOUNT_NAMES_NL[l.account] : undefined) ?? LEDGER_ACCOUNTS[l.account] ?? "";
        s.within("TR", () => {
          s.say("TH", () => { const at = M + s.text(`${safe(l.account, 8)}  `, M, y + 12, { size: 9.5, tab: true }); s.text(clip(`${safe(name, 80)}${l.vat_code ? ` · ${safe(l.vat_code, 10)}` : ""}`, D - 62 - at, { size: 9.5 }), at, y + 12, { size: 9.5 }); }, { scope: "Row" });
          s.say("TD", () => { s.text(l.debit ? moneyOf(l.debit, lang) : " ", D, y + 12, num); }); s.say("TD", () => { s.text(l.credit ? moneyOf(l.credit, lang) : " ", R, y + 12, num); });
        });
        y += 17;
      }
      s.deco(() => s.rule(M, R, y, .6, INK));
      s.within("TR", () => { s.say("TD", () => { s.text(`${w.hash} `, M, y + 10.5, { size: 7, color: SOFT }); s.text(e.hash, R, y + 10.5, { size: 7, color: SOFT, tab: true, align: "right" }); }); });
      y += 32 + 6 * air;
    });
    y -= 22 + 6 * air;
    // What the code means, for who does not know Purser's: only a code the ledger knows.
    for (const c of coded) if (Object.hasOwn(w.codes, c)) y = s.para(`${w.vat} ${c}: ${w.codes[c]!}${VAT_CODES[c]?.reverse && VAT_CODES[c].rubric ? `, ${w.reverse(VAT_CODES[c].rubric)}` : ""}.${VAT_CODES[c]?.reverse && x.entries[0]!.lines.some((l) => l.account === "2210") ? ` ${w.owed}` : ""}`, M, y + 17 + 2 * air, R - M, { size: 9.5 }, 13);
  }
  y += 35 + 9 * air;
  part(w.check); say(w.check_t(grouped(books.entries, lang)));
  return y;
  }
}
