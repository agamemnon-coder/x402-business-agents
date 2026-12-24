// One page for the accountant (24 Dec 2026): what they get, how one of the company's own bills went into the books, and how
// they check it. The example is a real one from the ledger; without one the page says so. Same page, letters and
// tags as the report (./keepsPage.ts). Pure: no I/O.
import type { Books, KeepFacts } from "./keepsFacts.js";
import { KeepSheet, LINE, PAGE, SOFT } from "./keepsPage.js";
import { amountOf, amountsOf, cap, day, join, KEEP_WORDS } from "./keepsWords.js";
import { clip, grouped, INK, moneyOf, safe, type Lang, type Type } from "./savingsPdf.js";
import { ACCOUNT_NAMES_NL, LEDGER_ACCOUNTS } from "../../src/ledger/accounts.js";

const { l: L, r: R, main: M, foot: FOOT } = PAGE;
const BODY: Type = { size: 10.5 }, LEAD = 15.5, SMALL: Type = { size: 8.5, color: SOFT }, LABEL: Type = { size: 12, cut: "strong", track: -4 };

export const ACCOUNTANT_WORDS = {
  en: {
    h: "For the accountant",
    lede: (who: string) => `${who} tried Purser, software that reads supplier invoices, checks them and pays them. The pilot ran on test money: do not book these entries in the real books, and do not file VAT on them. Use them to see what you would get.`,
    get: "What you get", get_t: [
      "Files to import. For Xero and Exact the bills and the journal entries, for QuickBooks the bills. Somebody imports them by hand; check the first import line by line.",
      "The ledger, the payments and the invoices themselves, as one export.",
      "Your own sign-in with the role of accountant. It reads everything and changes nothing. For an auditor the owner can make a read key that ends by itself, after 30 days at most.",
    ],
    books: "How it goes into the books", books_t: "Two entries for each bill: one once it has passed the checks, one when it is paid. On a reverse-charged purchase the first entry books the VAT both as owed and as input VAT.", open: (k: string, one: boolean, sum: string, down: string) => `${k} ${one ? "invoice" : "invoices"}${sum ? `, ${sum},` : ""} ${one ? "is" : "are"} neither paid nor in the ledger, because Purser held or stopped ${one ? "it" : "them"}${down ? `; the company turned down ${one ? "this one" : down}` : ""}. Look before you accrue: a double bill or a fraud is no debt.`,
    example: (no: string, who: string, sum: string) => `Invoice ${no} from ${who}, ${sum}, in the ledger:`,
    none: "No bill of this pilot is in the ledger, so there is no example here.",
    entry: (n: number, d: string) => `Entry ${n}, ${d}`, account: "Account", debit: "Debit", credit: "Credit", hash: "Entry’s fingerprint",
    check: "How you check it", check_t: (n: string) => [
      `There are ${n} entries. Each carries a fingerprint of itself and of the one before, so an entry that is changed or taken out later shows.`,
      "Each payment has a file with the exact terms, who decided and the signature. A public program checks it on your own computer, without Purser. The annex of the report says how.",
      "What none of this shows is whether the goods arrived. That question stays with you and the company.",
    ],
  },
  nl: {
    h: "Voor de accountant",
    lede: (who: string) => `${who} probeerde Purser: software die facturen van leveranciers leest, controleert en betaalt. De pilot liep op testgeld: neem deze boekingen niet over in de echte boeken en doe er geen btw-aangifte op. Ze laten zien wat je zou krijgen.`,
    get: "Wat je krijgt", get_t: [
      "Bestanden om te importeren. Voor Xero en Exact de facturen en de journaalposten, voor QuickBooks de facturen. Iemand importeert ze met de hand; loop de eerste import regel voor regel na.",
      "Het grootboek, de betalingen en de facturen zelf, in één export.",
      "Een eigen account met de rol accountant. Die leest alles en verandert niets. Voor een controleur kan de eigenaar een leessleutel maken die vanzelf stopt, na hoogstens 30 dagen.",
    ],
    books: "Zo komt het in de boeken", books_t: "Twee boekingen per factuur: één als hij door de controles is, één als hij is betaald. Is de btw verlegd, dan staat die in de eerste boeking als verschuldigd en als voorbelasting.", open: (k: string, one: boolean, sum: string, down: string) => `${k} ${one ? "factuur" : "facturen"}${sum ? `, ${sum},` : ""} ${one ? "is" : "zijn"} niet betaald en ${one ? "staat" : "staan"} niet in het grootboek, omdat Purser ${one ? "hem" : "ze"} tegenhield${down ? `; het bedrijf wees er ${down} af` : ""}. Kijk voordat je ${one ? "hem" : "ze"} boekt: een dubbele rekening of fraude is geen schuld.`,
    example: (no: string, who: string, sum: string) => `Factuur ${no} van ${who}, ${sum}, in het grootboek:`,
    none: "Er staat geen factuur uit deze pilot in het grootboek, dus hier staat geen voorbeeld.",
    entry: (n: number, d: string) => `Boeking ${n}, ${d}`, account: "Rekening", debit: "Debet", credit: "Credit", hash: "Vingerafdruk van de boeking",
    check: "Zo controleer je het", check_t: (n: string) => [
      `Er zijn ${n} boekingen. Elke boeking draagt een vingerafdruk van zichzelf en van de vorige, dus een boeking die later is veranderd of weggehaald valt op.`,
      "Elke betaling heeft een dossier met de precieze gegevens, wie besliste en de handtekening. Een openbaar programma controleert het op je eigen computer, zonder Purser. In de bijlage van het verslag staat hoe.",
      "Wat dit niet laat zien, is of de spullen zijn aangekomen. Die vraag blijft bij jou en het bedrijf.",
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
  let y = s.para(w.h, L - 2, 126, R - L, { size: 34, track: -24 }, 39, "H1");
  y = s.para(w.lede(company), L, y + 26 + 4 * air, R - L, { size: 11.5, color: SOFT }, 17) + 38 + 8 * air;
  const part = (label: string) => { s.deco(() => s.rule(L, R, y - 20 - 2 * air, .35, LINE)); s.para(label, L, y, M - L - 14, LABEL, 15, "H2"); };
  const say = (ts: readonly string[]) => { for (const t of ts) y = s.para(t, M, y, R - M, BODY, LEAD) + LEAD + 2 + 4 * air; y -= LEAD + 2 + 4 * air; };

  part(w.get); say(w.get_t); y += 35 + 9 * air;
  part(w.books); say([[w.books_t, books.unbooked?.n ? w.open(cap(KEEP_WORDS[lang].n(books.unbooked.n)), books.unbooked.n === 1, join(amountsOf(books.unbooked.cents, lang), lang === "nl" ? "en" : "and"), books.unbooked.down ? KEEP_WORDS[lang].n(books.unbooked.down) : "") : ""].filter(Boolean).join(" ")]);
  const x = example ? books.example : null;
  if (!x) { if (!books.example) y = s.para(w.none, M, y + 22, R - M, BODY, LEAD); }
  else {
    const row = x.row; // the lines are the ledger's own
    y = s.para(w.example(safe(row.copy?.invoice_no ?? row.invoice_no, 40), safe(row.supplier, 60), amountOf(row.cents ?? 0, row.currency, lang)), M, y + 22, R - M, BODY, LEAD) + 20 + 4 * air;
    const D = R - 78, num: Type = { size: 9.5, tab: true, align: "right" };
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
          s.say("TH", () => { const at = M + s.text(`${safe(l.account, 8)}  `, M, y + 12, { size: 9.5, tab: true }); s.text(clip(safe(name, 80), D - 62 - at, { size: 9.5 }), at, y + 12, { size: 9.5 }); }, { scope: "Row" });
          s.say("TD", () => { s.text(l.debit ? moneyOf(l.debit, lang) : " ", D, y + 12, num); }); s.say("TD", () => { s.text(l.credit ? moneyOf(l.credit, lang) : " ", R, y + 12, num); });
        });
        y += 17;
      }
      s.deco(() => s.rule(M, R, y, .6, INK));
      s.within("TR", () => { s.say("TD", () => { s.text(`${w.hash} `, M, y + 10.5, { size: 7, color: SOFT }); s.text(e.hash, R, y + 10.5, { size: 7, color: SOFT, tab: true, align: "right" }); }); });
      y += 26 + 6 * air;
    });
    y -= 16 + 6 * air;
  }
  y += 35 + 9 * air;
  part(w.check); say(w.check_t(grouped(books.entries, lang)));
  return y;
  }
}
