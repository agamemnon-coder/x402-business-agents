// The words of what a pilot leaves behind (24 Dec 2026), Dutch and English: the report (./keepsReport.ts) and the page for
// the accountant (./keepsAccountant.ts). Plain, short, and nothing a row does not hold: a figure comes in as a value, and
// a sentence whose value is missing is not said at all.
import { day, grouped, moneyOf, safe, type Lang } from "./savingsPdf.js";
import type { How } from "./keepsFacts.js";

const SIGN: Record<string, string> = { EUR: "€", USD: "$", GBP: "£" };
/** "€1,850.00", "€ 1.850,00", "CHF 12.00". */
export const amountOf = (cents: number, currency: string, lang: Lang): string => {
  const sign = SIGN[currency], figure = moneyOf(cents, lang);
  return sign ? (lang === "nl" ? `${sign} ${figure}` : `${sign}${figure}`) : `${safe(currency, 5)} ${figure}`;
};
/** Sums of one currency each, never added to each other. The most first. */
export const amountsOf = (cents: Record<string, number>, lang: Lang): string[] => Object.entries(cents).sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1)).map(([k, c]) => amountOf(c, k, lang));
const join = (xs: string[], and: string) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} ${and} ${xs[xs.length - 1]}`);
const EN_SMALL = ["no", "one", "two", "three"], NL_SMALL = ["geen", "één", "twee", "drie"];
const cap = (s: string) => s.startsWith("één") ? `Eén${s.slice(3)}` : s.charAt(0).toUpperCase() + s.slice(1);

/** How long something waited, in the largest unit that says it: whole days from two days on. */
function lasted(ms: number, lang: Lang): string {
  const m = Math.max(0, Math.round(ms / 60_000)), h = Math.floor(m / 60), d = Math.floor(h / 24), en = lang === "en";
  if (d >= 2) return `${grouped(d, lang)}\u00a0${en ? "days" : "dagen"}`;
  if (h >= 2) return `${h}\u00a0${en ? "hours" : "uur"}`;
  return m === 1 ? (en ? "1 minute" : "1 minuut") : `${m} ${en ? "minutes" : "minuten"}`;
}

/** Why Purser held an invoice: as a line in a list, and as the end of "It was held because". */
type Reason = readonly [line: string, because: string];
const REASONS: Record<Lang, Record<string, Reason>> = {
  en: {
    bank_details_changed: ["Another bank account", "it asked for money on another account than the one on file"],
    bank_change_language: ["Asks for another account", "its text asks to pay into another account"],
    duplicate: ["A bill you already had", "the same bill was already there"],
    possible_duplicate: ["Looked like a double bill", "it looked like a bill that was already there"],
    direct_debit: ["Collected by the supplier", "the supplier says it collects this bill itself, so paying it would pay twice"],
    possible_fraud: ["Signs of fraud", "it carried signs of invoice fraud"],
    bic_unclear: ["Bank code unclear", "its bank code did not match its account"],
    sender_unverified: ["Sender not proven", "the mail it came in could not be shown to come from its sender"],
    hidden_text: ["Text hidden in the file", "it held text that a person does not see on the page"],
    instructions_in_document: ["Instructions in the text", "its text tries to give instructions to the software that reads it"],
    sum_mismatch: ["Does not add up", "its own amounts do not add up"],
    totals_mismatch: ["Does not add up", "its lines do not add up to its total"],
    ambiguous_total: ["Total unclear", "more than one amount on it could be the total"],
    payee_blocked: ["Supplier blocked", "you had blocked this supplier"],
    new_supplier: ["First bill of a supplier", "it was the first bill of a supplier that was not on file"],
    missing_fields: ["Not all of it readable", "Purser could not read everything it needs on it"],
    no_text: ["Not readable", "Purser could not read it"],
    read_from_scan: ["Read from a scan", "it was a scan, and a scan can be read wrong"],
    no_bank_details: ["No bank account on it", "it names no bank account"],
    iban_invalid: ["Bank account not valid", "its bank account number is not a valid one"],
    bank_details_invalid: ["Bank account not valid", "its bank account number is not a valid one"],
    pressure_language: ["Presses for payment", "its text presses for quick payment"],
    corrected: ["Reading corrected", "a person had changed what was read"],
    reminder: ["A reminder", "it was a reminder of a bill that was not on file"],
  },
  nl: {
    bank_details_changed: ["Ander rekeningnummer", "er stond een andere rekening op dan de rekening die bekend was"],
    bank_change_language: ["Vraagt om andere rekening", "de tekst vraagt om naar een andere rekening te betalen"],
    duplicate: ["Factuur die je al had", "dezelfde factuur er al was"],
    possible_duplicate: ["Leek een dubbele factuur", "hij leek op een factuur die er al was"],
    direct_debit: ["Leverancier incasseert zelf", "de leverancier deze factuur zelf incasseert, en betalen dus dubbel betalen is"],
    possible_fraud: ["Tekenen van fraude", "hij tekenen van factuurfraude had"],
    bic_unclear: ["Bankcode onduidelijk", "de bankcode niet bij de rekening paste"],
    sender_unverified: ["Afzender niet bewezen", "niet te zien was dat de mail echt van de afzender kwam"],
    hidden_text: ["Tekst verstopt in het bestand", "er tekst in stond die je op de pagina niet ziet"],
    instructions_in_document: ["Opdrachten in de tekst", "de tekst opdrachten probeert te geven aan de software die hem leest"],
    sum_mismatch: ["Telt niet op", "de bedragen erop niet optellen"],
    totals_mismatch: ["Telt niet op", "de regels niet optellen tot het totaal"],
    ambiguous_total: ["Totaal onduidelijk", "meer dan één bedrag erop het totaal kon zijn"],
    payee_blocked: ["Leverancier geblokkeerd", "je deze leverancier had geblokkeerd"],
    new_supplier: ["Eerste factuur van leverancier", "het de eerste factuur was van een leverancier die nog niet bekend was"],
    missing_fields: ["Niet alles leesbaar", "Purser niet alles kon lezen wat nodig is"],
    no_text: ["Niet leesbaar", "Purser hem niet kon lezen"],
    read_from_scan: ["Van een scan gelezen", "het een scan was, en een scan kun je verkeerd lezen"],
    no_bank_details: ["Geen rekeningnummer erop", "er geen rekeningnummer op staat"],
    iban_invalid: ["Rekeningnummer ongeldig", "het rekeningnummer niet geldig is"],
    bank_details_invalid: ["Rekeningnummer ongeldig", "het rekeningnummer niet geldig is"],
    pressure_language: ["Dringt aan op betalen", "de tekst aandringt op snel betalen"],
    corrected: ["Lezing verbeterd", "iemand had verbeterd wat er gelezen was"],
    reminder: ["Een herinnering", "het een herinnering was aan een factuur die niet bekend was"],
  },
};
const OTHER: Record<Lang, Reason> = { en: ["Another check", "one of Purser's checks asked for a person"], nl: ["Een andere controle", "een van de controles om een mens vroeg"] };
export const reasonOf = (code: string | null, lang: Lang): Reason => (code && Object.hasOwn(REASONS[lang], code) ? REASONS[lang][code]! : OTHER[lang]);

interface HowWords { row: Record<How, string>; tag: Record<How, string> }
const en = {
  title: "Your month with Purser", annex: "Annex", accountant_title: "For the accountant",
  no_name: "Your company", all: "Came in",
  how: {
    row: { alone: "Paid without you", signed: "Paid after a signature", cleared: "Held, but it was fine", unsaid: "Paid, who decided is not on record", stopped: "Stopped and not paid", refused: "Turned down by you", waiting: "Waiting for you", checked: "Checked, nothing found, not paid", open: "Not finished" },
    tag: { alone: "paid without you", signed: "signed", cleared: "held, but it was fine", unsaid: "paid", stopped: "stopped", refused: "turned down", waiting: "waiting", checked: "checked", open: "not finished" },
  } as HowWords,
  invoices: "Invoices", amount: "Amount",
  n: (k: number) => (k <= 3 ? EN_SMALL[k]! : grouped(k, "en")),
  inv: (k: number): string => (k === 1 ? "invoice" : "invoices"),
  /** Two sentences, each a line of the headline. Figures as digits, so that they read as one kind. */
  headline: (all: number, alone: number, held: number, nothing: number): string[] =>
    all === 0 ? ["No invoices came in."] : [`${grouped(all, "en")} ${en.inv(all)} came in.`,
      nothing * 4 >= all ? `Purser held ${grouped(held, "en")}, and ${grouped(nothing, "en")} ${nothing === 1 ? "was" : "were"} fine.` : alone > 0 ? `Purser paid ${grouped(alone, "en")} without you.` : "None was paid without you."],
  test: "This was a pilot: every payment in it was made with test money.", own: "These are the invoices you sent in. It was a pilot, so they were paid with test money.",
  signed_too: (k: number, of: number) => (k === of ? `${of === 1 ? "The one that was held but fine was" : `All ${en.n(of)} that were held but fine were`} signed before ${of === 1 ? "it was" : "they were"} paid.` : `Of the ${en.n(of)} that were held but fine, ${en.n(k)} ${k === 1 ? "was" : "were"} signed before being paid.`),
  copied: (k: number, rest: number) => `No payment to a supplier’s real account was tried. ${cap(en.n(k))} ${en.inv(k)} ${k === 1 ? "names" : "name"} a real one: you had the same amount paid to a test account.${rest ? ` The other ${en.n(rest)} already had a test account on ${rest === 1 ? "it" : "them"} when you sent ${rest === 1 ? "it" : "them"} in.` : ""}`,
  see_missed: "More on page 2.", to_test: "Every payment went to a test account: no supplier received money.", pay_real: "Pay the real invoices as you always do.",
  /** Where the held ones of the headline went: only when these add up to it. */
  held_of: (held: number, fine: number, stopped: number, waiting: number) => `Of the ${grouped(held, "en")} it held, ${join([`${en.n(fine)} ${fine === 1 ? "was" : "were"} fine`, stopped ? `${en.n(stopped)} ${stopped === 1 ? "was" : "were"} stopped` : "", waiting ? `${en.n(waiting)} still ${waiting === 1 ? "waits" : "wait"} for you` : ""].filter(Boolean), "and")}.`,
  also_stopped: (list: string) => `Also stopped and not paid: ${list}.`, notes: "About the figures",
  practice_only: "None of your own invoices came in, so these are practice invoices that Purser made.",
  practice_left: (k: number) => `${cap(en.n(k))}\u00a0practice ${en.inv(k)} that Purser made ${k === 1 ? "is" : "are"} left out.`,
  partial: (k: number) => `More came in than one report can hold: this is about the newest ${grouped(k, "en")}.`,
  checked: (k: number) => `${cap(en.n(k))} ${en.inv(k)} passed every check and ${k === 1 ? "was" : "were"} not paid, because ${k === 1 ? "it names a real bank account" : "they name real bank accounts"} and a pilot pays test accounts only. Nobody had a test copy paid.`,
  unread: (k: number) => `The amount of ${en.n(k)} ${en.inv(k)} could not be read; ${k === 1 ? "it is" : "they are"} counted, and in no sum.`,
  picture: "Each shape is one invoice, in the order they came in. A taller one is more money, though not in proportion.",
  picture_alt: (all: number, parts: string) => `A drawing of ${all} invoices in the order they came in, each as tall as its amount: ${parts}.`,
  below: "Below the line: stopped and not paid.",
  time: (inv: string, hours: string, alone: number, all: number) => `You told us that ${inv} take you ${hours}. Purser took ${en.n(alone)} of these ${en.n(all)} off your hands. We did not measure how much time that gave you back, so we do not name a figure.`,
  told_inv: (k: number, per: string) => `${grouped(k, "en")} ${en.inv(k)} a ${per}`, told_h: (h: string, one: boolean, per: string) => `${h} ${one ? "hour" : "hours"} a ${per}`, week: "week", month: "month",
  moments: ["A quiet month", "The moment that mattered", "Two moments that mattered", "Three moments that mattered"],
  quiet: "Nothing was stopped, nothing needed a signature and no day was busy.",
  stopped_h: { account: "The bank account had changed.", twice: "The same bill came a second time.", other: "One invoice was not what it seemed." },
  stopped_account: (no: string, who: string, sum: string, asked: string, file: string) => `Invoice ${no} from ${who} asked for ${sum} on an account ending in ${asked}. The account you had on file for them ends in ${file}.`,
  stopped_twice: (no: string, who: string, sum: string, first: string, paid: string | null) => `Invoice ${no} from ${who}, ${sum}, ${first === no ? "had come in before" : `is a repeat of ${first}`}${paid ? `${first === no ? " and" : ", which"} was paid on ${paid}` : ""}.`,
  stopped_other: (no: string, who: string, sum: string, because: string) => `Purser stopped invoice ${no} from ${who}, ${sum}, because ${because}.`,
  end_down: "Purser stopped it, and you turned it down. It was never paid.", end_wait: "Purser stopped it, and it was not paid.", end_other: (down: boolean): string => (down ? "You turned it down, and it was never paid." : "It was not paid."),
  signed_h: "The largest payment waited for a signature.",
  signed: (sum: string, who: string, no: string) => `${sum} to ${who}, for invoice ${no}.`,
  signed_after: (t: string) => `It was signed ${t} after Purser asked.`, signed_plain: "It was paid after a person signed.",
  seal: "The seal is drawn from the exact terms that were signed. One cent more would have drawn another, and would not have been paid.",
  nothing_h: (t: string) => `An invoice waited ${t}, and it was fine.`,
  nothing: (no: string, who: string, sum: string, because: string) => `Invoice ${no} from ${who}, ${sum}, was held because ${because}. Somebody looked, and nothing was wrong.`,
  busy_h: (k: number) => `${cap(en.n(k))} payments in one day, and nobody had to look.`,
  busy: (sum: string, k: number) => `Together ${sum}, to ${en.n(k)} ${k === 1 ? "supplier" : "suppliers"}. Each was within the limit you set, and each passed every check first.`,
  wrong: "What went wrong",
  wrong_held: (k: number, t: string | null) => `Purser held ${en.n(k)} ${en.inv(k)} that turned out to be fine${t ? `. ${k === 1 ? "It" : "The longest"} waited ${t} before somebody let it go` : ""}. That cost you time.`,
  wrong_one: (who: string, no: string, sum: string, line: string) => `${who}, ${no}, ${sum}: ${line}.`,
  wrong_why: "Held but fine, by reason", longest: "Longest wait", other_reasons: "Other reasons",
  wrong_corrected: (k: number) => `Purser read ${en.n(k)} ${en.inv(k)} wrong or not fully, and a person put ${k === 1 ? "it" : "them"} right.`,
  wrong_late: (k: number, held: number) => `${cap(en.n(k))} ${en.inv(k)} ${k === 1 ? "was" : "were"} paid after the due date${held === 0 ? "" : k === 1 ? ", after Purser had held it" : held === k ? ", all after Purser had held them" : `, ${en.n(held)} of them after Purser had held ${held === 1 ? "it" : "them"}`}.`,
  wrong_clean: { both: "Nothing was paid late, and nobody had to correct a reading.", late: "Nothing was paid late.", read: "Nobody had to correct a reading." },
  late: (list: string) => `Paid late: ${list}.`,
  fraud: { changed_iban: "a changed bank account", lookalike: "a supplier with a name almost like a real one", duplicate: "a bill sent twice", inflated: "a price that was too high", urgent_email: "a mail that pressed for payment" } as Record<string, string>, fraud_other: "another kind",
  wrong_planted_h: (k: number, of: number) => `Purser missed ${grouped(k, "en")} of ${grouped(of, "en")} planted frauds.`,
  wrong_planted: (kinds: string, k: number, paid: number) => `We sent them in to test the checks, apart from your invoices. What got past: ${kinds}. ${paid === 0 ? (k === 1 ? "The checks found nothing on it, so it could have been paid. It had not been so far." : "The checks found nothing on them, so they could have been paid. None had been so far.") : k === 1 ? "It was paid, with test money." : `${cap(en.n(paid))} of them ${paid === 1 ? "was" : "were"} paid, with test money.`} The records do not say why; ask us.`,
  not_planted: "No fraud was planted to test Purser, so this report cannot say what it would have missed.",
  right_planted: (of: number) => `We hid ${en.n(of)} fraud ${of === 1 ? "case" : "cases"} among the practice invoices. None got past the checks.`,
  wrong_none: "No good invoice was held, nothing was paid late, and nobody had to correct a reading. It is one short period, so take it as that and no more.", wrong_unpaid: (k: number, of: number) => `${cap(en.n(k))} of ${en.n(of)} could not be paid in a pilot, so its payment was never tried.`,
  on: "Going on", price: "This report names no price, because none has been agreed. That is for a talk:",
  ends: (d: string) => `The pilot runs until ${d}.`, ended: (d: string) => `The pilot ended on ${d}.`, talk: "pilot@purseragent.com",
  every: "Every payment", every_none: "Nothing was paid.", rest: "Not paid",
  by_code: (limit: string | null) => (limit ? `Purser, within your limit of ${limit}` : "Purser, within your limit"), by_person: (name: string, passkey: boolean) => (passkey ? `${name}, with a passkey` : name), by_none: "Who decided is not on record",
  c_paid: "Paid", c_who: "Supplier, invoice, payment", c_who2: "Supplier, invoice", every_t: (limit: string | null) => `${limit ? `Where no name is given, Purser paid it alone, within your limit of ${limit}. ` : ""}The long number is the fingerprint of the exact terms.`, freed: (name: string) => `let go by ${name}`, c_in: "Came in", c_why: "Why", pay_real: "real bank account", no_fp: "No fingerprint on record", copy: "paid to a test account",
  check: "How a stranger checks a payment",
  checks: [
    ["The fingerprint", "It is a SHA-256 of a payment’s exact terms: who is paid, on which account, how much and for which invoice. Change one cent and it is another fingerprint."],
    ["The file", "Every payment has a file with its terms, who decided and the signature. Anyone you give a read key gets it from GET /v1/engine/proposals/{payment}/dossier. Its page in Purser has the same as a PDF."],
    ["The check", "The program that checks the file is public (the link to the code is at the foot of purseragent.com) and runs on the stranger’s own computer, without Purser. It works out the fingerprint again and checks the signature:", "npm run dossier -- --verify <file>"],
    ["What it cannot show", "Whose finger was on the passkey. That is yours to know."],
  ] as string[][],
  figures: "Fingerprint of the figures in this report", page: (n: number, of: number) => `${n} of ${of}`, more: "continued",
};
type Words = typeof en;
const nl: Words = {
  title: "Je maand met Purser", annex: "Bijlage", accountant_title: "Voor de accountant",
  no_name: "Je bedrijf", all: "Binnengekomen",
  how: {
    row: { alone: "Betaald zonder jou", signed: "Betaald na een handtekening", cleared: "Tegengehouden, bleek goed", unsaid: "Betaald, wie besliste is niet vastgelegd", stopped: "Gestopt en niet betaald", refused: "Door jou afgewezen", waiting: "Wacht op jou", checked: "Gecontroleerd, niets gevonden, niet betaald", open: "Niet afgerond" },
    tag: { alone: "betaald zonder jou", signed: "getekend", cleared: "tegengehouden, bleek goed", unsaid: "betaald", stopped: "gestopt", refused: "afgewezen", waiting: "wacht", checked: "gecontroleerd", open: "niet afgerond" },
  },
  invoices: "Facturen", amount: "Bedrag",
  n: (k) => (k <= 3 ? NL_SMALL[k]! : grouped(k, "nl")),
  inv: (k) => (k === 1 ? "factuur" : "facturen"),
  headline: (all, alone, held, nothing) =>
    all === 0 ? ["Er kwamen geen facturen binnen."] : [`${grouped(all, "nl")} ${nl.inv(all)} ${all === 1 ? "kwam" : "kwamen"} binnen.`,
      nothing * 4 >= all ? `Purser hield er ${grouped(held, "nl")} tegen, ${grouped(nothing, "nl")} ${nothing === 1 ? "bleek" : "bleken"} goed.` : alone > 0 ? `Purser betaalde er ${grouped(alone, "nl")} zonder jou.` : "Geen ervan is zonder jou betaald."],
  test: "Dit was een pilot: elke betaling erin is met testgeld gedaan.", own: "Dit zijn de facturen die je instuurde. Het was een pilot, dus ze zijn met testgeld betaald.",
  signed_too: (k, of) => (k === of ? (of === 1 ? "Voor de factuur die was tegengehouden en goed bleek, is getekend voordat hij werd betaald." : `Voor alle ${nl.n(of)} die waren tegengehouden en goed bleken, is getekend voordat ze werden betaald.`) : `Van de ${nl.n(of)} die waren tegengehouden en goed bleken, ${k === 1 ? "is er" : "zijn er"} ${nl.n(k)} na een handtekening betaald.`),
  copied: (k, rest) => `Een betaling naar een echte rekening is niet geprobeerd. Op ${nl.n(k)} ${nl.inv(k)} staat een echt nummer: je liet hetzelfde bedrag naar een testrekening betalen.${rest ? ` Op de andere ${nl.n(rest)} stond al een testrekening toen je ${rest === 1 ? "hem" : "ze"} instuurde.` : ""}`,
  see_missed: "Meer op bladzijde 2.", to_test: "Elke betaling ging naar een testrekening: geen leverancier kreeg geld.", pay_real: "Betaal de echte facturen zoals altijd.",
  held_of: (held, fine, stopped, waiting) => `Van die ${grouped(held, "nl")} ${fine === 1 ? "bleek" : "bleken"} er ${nl.n(fine)} goed${stopped || waiting ? `, ${[stopped ? `${stopped === 1 ? "is" : "zijn"} er ${nl.n(stopped)} gestopt` : "", waiting ? `${waiting === 1 ? "wacht" : "wachten"} er nog ${nl.n(waiting)} op jou` : ""].filter(Boolean).join(" en ")}` : ""}.`,
  also_stopped: (list) => `Ook gestopt en niet betaald: ${list}.`, notes: "Bij de cijfers",
  practice_only: "Er kwamen geen eigen facturen binnen, dus dit zijn oefenfacturen die Purser maakte.",
  practice_left: (k) => `${cap(nl.n(k))}\u00a0${k === 1 ? "oefenfactuur" : "oefenfacturen"} van Purser ${k === 1 ? "telt" : "tellen"} hier niet mee.`,
  partial: (k) => `Er kwam meer binnen dan in één verslag past: dit gaat over de nieuwste ${grouped(k, "nl")}.`,
  checked: (k) => `${cap(nl.n(k))} ${nl.inv(k)} ${k === 1 ? "kwam" : "kwamen"} door elke controle en ${k === 1 ? "is" : "zijn"} niet betaald, omdat er een echt rekeningnummer op staat en een pilot alleen naar testrekeningen betaalt. Niemand liet een testkopie betalen.`,
  unread: (k) => `Het bedrag van ${nl.n(k)} ${nl.inv(k)} was niet te lezen; ${k === 1 ? "die is" : "die zijn"} wel geteld, en ${k === 1 ? "zit" : "zitten"} in geen enkele som.`,
  picture: "Elke vorm is één factuur, op volgorde van binnenkomst. Hoger is meer geld, maar niet in verhouding.",
  picture_alt: (all, parts) => `Een tekening van ${all} facturen op volgorde van binnenkomst, elk zo hoog als het bedrag: ${parts}.`,
  below: "Onder de lijn: gestopt en niet betaald.",
  time: (inv, hours, alone, all) => `Je vertelde ons dat ${inv} je ${hours} kosten. Purser nam je er ${nl.n(alone)} van deze ${nl.n(all)} uit handen. Hoeveel tijd dat scheelde hebben we niet gemeten, dus noemen we geen getal.`,
  told_inv: (k, per) => `${grouped(k, "nl")} ${nl.inv(k)} per ${per}`, told_h: (h, _one, per) => `${h} uur per ${per}`, week: "week", month: "maand",
  moments: ["Een rustige maand", "Het moment dat telde", "Twee momenten die telden", "Drie momenten die telden"],
  quiet: "Er is niets gestopt, niets hoefde getekend te worden en geen dag was druk.",
  stopped_h: { account: "Het rekeningnummer was veranderd.", twice: "Dezelfde factuur kwam nog een keer.", other: "Eén factuur was niet wat hij leek." },
  stopped_account: (no, who, sum, asked, file) => `Factuur ${no} van ${who} vroeg om ${sum} op een rekening die eindigt op ${asked}. De rekening die van hen bekend was, eindigt op ${file}.`,
  stopped_twice: (no, who, sum, first, paid) => `Factuur ${no} van ${who}, ${sum}, ${first === no ? "was al eerder binnengekomen" : `is een herhaling van ${first}`}${paid ? `${first === no ? " en is op" : ", die op"} ${paid}${first === no ? " betaald" : " is betaald"}` : ""}.`,
  stopped_other: (no, who, sum, because) => `Purser stopte factuur ${no} van ${who}, ${sum}, omdat ${because}.`,
  end_down: "Purser stopte hem en jij wees hem af. Hij is nooit betaald.", end_wait: "Purser stopte hem, en hij is niet betaald.", end_other: (down) => (down ? "Jij wees hem af, en hij is nooit betaald." : "Hij is niet betaald."),
  signed_h: "De grootste betaling wachtte op een handtekening.",
  signed: (sum, who, no) => `${sum} aan ${who}, voor factuur ${no}.`,
  signed_after: (t) => `Er is ${t} na de vraag van Purser getekend.`, signed_plain: "Er is betaald nadat iemand had getekend.",
  seal: "Het zegel is gemaakt van precies de ondertekende gegevens. Eén cent meer gaf een ander zegel, en geen betaling.",
  nothing_h: (t) => `Een factuur wachtte ${t} en bleek goed.`,
  nothing: (no, who, sum, because) => `Factuur ${no} van ${who}, ${sum}, is tegengehouden omdat ${because}. Iemand keek, en er was niets mis.`,
  busy_h: (k) => `${cap(nl.n(k))} betalingen op één dag, en niemand hoefde te kijken.`,
  busy: (sum, k) => `Samen ${sum}, aan ${nl.n(k)} ${k === 1 ? "leverancier" : "leveranciers"}. Elke betaling viel binnen de grens die jij stelde en kwam eerst door elke controle.`,
  wrong: "Wat er misging",
  wrong_held: (k, t) => `Purser hield ${nl.n(k)} ${nl.inv(k)} tegen waar niets mis mee was${t ? `. ${k === 1 ? "Die" : "De langste"} wachtte ${t} tot iemand hem liet gaan` : ""}. Dat kostte jou tijd.`,
  wrong_one: (who, no, sum, line) => `${who}, ${no}, ${sum}: ${line}.`,
  wrong_why: "Tegengehouden maar goed, per reden", longest: "Langst gewacht", other_reasons: "Andere redenen",
  wrong_corrected: (k) => `Purser las ${nl.n(k)} ${nl.inv(k)} verkeerd of niet helemaal, en iemand heeft dat verbeterd.`,
  wrong_late: (k, held) => `${cap(nl.n(k))} ${nl.inv(k)} ${k === 1 ? "is" : "zijn"} na de vervaldatum betaald${held === 0 ? "" : k === 1 ? ", nadat Purser hem had tegengehouden" : held === k ? ", allemaal nadat Purser ze had tegengehouden" : `, waarvan ${nl.n(held)} nadat Purser ${held === 1 ? "hem" : "ze"} had tegengehouden`}.`,
  wrong_clean: { both: "Niets is te laat betaald en niemand hoefde een lezing te verbeteren.", late: "Niets is te laat betaald.", read: "Niemand hoefde een lezing te verbeteren." },
  late: (list) => `Te laat betaald: ${list}.`,
  fraud: { changed_iban: "een veranderd rekeningnummer", lookalike: "een leverancier met bijna dezelfde naam als een echte", duplicate: "een factuur die twee keer kwam", inflated: "een te hoge prijs", urgent_email: "een mail die aandrong op betalen" }, fraud_other: "een ander soort",
  wrong_planted_h: (k, of) => `Purser miste ${grouped(k, "nl")} van de ${grouped(of, "nl")} ingestuurde fraudes.`,
  wrong_planted: (kinds, k, paid) => `We stuurden ze in om de controles te testen, los van je eigen facturen. Wat erdoor kwam: ${kinds}. ${paid === 0 ? (k === 1 ? "De controles vonden er niets op, dus er had betaald kunnen worden. Dat is nog niet gebeurd." : "De controles vonden er niets op, dus er had betaald kunnen worden. Dat is nog niet gebeurd.") : k === 1 ? "Er is wel voor betaald, met testgeld." : `${cap(nl.n(paid))} ervan ${paid === 1 ? "is" : "zijn"} betaald, met testgeld.`} Waarom is niet vastgelegd; vraag het ons.`,
  not_planted: "Er is geen fraude verstopt om Purser te testen, dus dit verslag kan niet zeggen wat het zou missen.",
  right_planted: (of) => `We verstopten ${nl.n(of)} ${of === 1 ? "fraudegeval" : "fraudegevallen"} tussen de oefenfacturen. Geen ervan kwam door de controles.`,
  wrong_none: "Geen goede factuur is tegengehouden, niets is te laat betaald en niemand hoefde een lezing te verbeteren. Het is één korte periode; lees er niet meer in dan dat.", wrong_unpaid: (k, of) => `${cap(nl.n(k))} van de ${nl.n(of)} kon in een pilot niet worden betaald, dus die betaling is nooit geprobeerd.`,
  on: "Verder", price: "In dit verslag staat geen prijs, omdat er nog geen is afgesproken. Dat is voor een gesprek:",
  ends: (d) => `De pilot loopt tot ${d}.`, ended: (d) => `De pilot eindigde op ${d}.`, talk: "pilot@purseragent.com",
  every: "Elke betaling", every_none: "Er is niets betaald.", rest: "Niet betaald",
  by_code: (limit) => (limit ? `Purser, binnen je grens van ${limit}` : "Purser, binnen je grens"), by_person: (name, passkey) => (passkey ? `${name}, met een passkey` : name), by_none: "Wie besliste is niet vastgelegd",
  c_paid: "Betaald", c_who: "Leverancier, factuur, betaling", c_who2: "Leverancier, factuur", every_t: (limit) => `${limit ? `Waar geen naam staat, betaalde Purser zelf, binnen je grens van ${limit}. ` : ""}Het lange getal is de vingerafdruk van de precieze gegevens.`, freed: (name) => `vrijgegeven door ${name}`, c_in: "Binnen", c_why: "Waarom", pay_real: "echt rekeningnummer", no_fp: "Geen vingerafdruk vastgelegd", copy: "betaald naar een testrekening",
  check: "Zo controleert een vreemde een betaling",
  checks: [
    ["De vingerafdruk", "Dat is een SHA-256 van de precieze gegevens van een betaling: wie, op welke rekening, hoeveel en voor welke factuur. Verander één cent en het is een andere vingerafdruk."],
    ["Het dossier", "Elke betaling heeft een dossier met de gegevens, wie besliste en de handtekening. Wie jij een leessleutel geeft, haalt het op bij GET /v1/engine/proposals/{betaling}/dossier. Op de pagina van de betaling in Purser staat hetzelfde als pdf."],
    ["De controle", "Het programma dat het dossier controleert is openbaar (de link naar de code staat onderaan purseragent.com) en draait op de computer van die vreemde, zonder Purser. Het rekent de vingerafdruk opnieuw uit en controleert de handtekening:", "npm run dossier -- --verify <bestand>"],
    ["Wat het niet laat zien", "Wiens vinger op de passkey lag. Dat weet jij."],
  ],
  figures: "Vingerafdruk van de cijfers in dit verslag", page: (n, of) => `${n} van ${of}`, more: "vervolg",
};
export const KEEP_WORDS: Record<Lang, Words> = { en, nl };
export { cap, day, join, lasted };
