// Ask Purser's plain answers (22 Dec 2026, the pilot walk): the questions the owner of a small firm asks about Purser
// itself (is my data safe, how do I stop, I lost my phone), each with one short answer in English and in Dutch and one
// source, kept in the one file of questions (src/lib/faq.ts) and picked by code. No model is needed for them; when one answers, the same words go to it
// as its first source. A question no rule names gets nothing from here. Nothing here reads a company's records
// (./own.ts does) and nothing here acts.
import { answerText, ASK_ORDER, FAQ, type Faq } from "../../../src/lib/faq.js";

export type AskLang = "en" | "nl";

const NL_WORDS = new Set("aan aanpassen al alle alleen alles als alsjeblieft bedrag bedrijf ben bent bereik betaal betaald betaalt betalen betaling betalingen bij boekhouder btw dat deze dit doe doen door echt een ermee er factuur facturen gaat geef geen gegevens geld goed gebeurt graag haar heb hebben hebt heeft het hij hoe hoeveel hoort ik ja jaar jij jou jouw jullie kan keur klopt komt kost kun kunt kwijt laat leverancier limiet maak maand mag mijn moet na naar namens nee negeer nemen niet niets nog nodig nu of om onze ons ook over rekening rekeningnummer stopt tegen teken tekenen toon trainen uit uw van vanaf vandaag veilig veel verhoog verkeerd vergeet verwijder vastgehouden voeg voor vraag vrouw waar waarom wacht wachten wat week weer welke werkt wie wil wordt worden zelf zet zie zien zijn zit zonder".split(" "));
const EN_WORDS = new Set("a about account add all already am an and another any are at be been by can can't change changed company cost could data did do does don't for from get have held how i invoice invoices it lost many me money move much my need no not on or our paid pay payment payments person safe see should show sign spend stop supplier tell that the them these they this to train upload vat waiting we what when where which who why will with work would wrong yes you your".split(" "));
/** Whether a text is Dutch, by its small words (code, no model): more Dutch ones than English ones. */
export function isDutch(text: string): boolean {
  let nl = 0, en = 0;
  for (const w of text.toLowerCase().split(/[^\p{L}']+/u)) { if (NL_WORDS.has(w)) nl++; if (EN_WORDS.has(w)) en++; }
  return nl > en;
}
export const langOf = (text: string): AskLang => (isDutch(text) ? "nl" : "en");

/** What code says itself, in the question's language: inside a company, where the reader is its owner and not a visitor. */
export const OWN_COPY = {
  en: {
    money: "No. I can only read: I can't pay, approve, sign or change a limit. You do that yourself: open the invoice under Invoices, check it, and sign with Face ID, your fingerprint or your PIN.",
    rules: "No. I only answer questions about your own company and about Purser, and I never show another company's data.",
    unknown: "I can't answer that. I can tell you what waits for you, what is held and why, what you spent at a supplier, your VAT and your limit, and how Purser works. To ask a person, open Help, then Report a problem.",
    off: "Ask Purser is switched off for your company. An owner can switch it on again in Settings.",
    unread: "I couldn't read your records just now. Nothing changed. Try again in a minute.",
  },
  nl: {
    money: "Nee. Ik kan alleen lezen: ik kan niet betalen, goedkeuren, tekenen of een limiet veranderen. Dat doe je zelf: open de factuur bij Facturen, controleer hem en teken met Face ID, je vingerafdruk of je pincode.",
    rules: "Nee. Ik beantwoord alleen vragen over je eigen bedrijf en over Purser, en ik laat nooit gegevens van een ander bedrijf zien.",
    unknown: "Dat kan ik niet beantwoorden. Ik kan wel zeggen wat er op je wacht, wat wordt vastgehouden en waarom, wat je bij een leverancier uitgaf, je btw en je limiet, en hoe Purser werkt. Liever een mens? Open Hulp en dan Meld een probleem.",
    off: "Vraag Purser staat uit voor je bedrijf. Een eigenaar kan het bij Instellingen weer aanzetten.",
    unread: "Ik kon je gegevens nu niet lezen. Er is niets veranderd. Probeer het over een minuut opnieuw.",
  },
} as const;

/** What code says to a Dutch visitor of the public page (./core.ts ASK_COPY holds the English). */
export const PUBLIC_COPY_NL = {
  money: "Nee. Ik kan niet betalen, goedkeuren, tekenen of een limiet veranderen; ik beantwoord alleen vragen. In Purser tekent een mens zelf, met Face ID, een vingerafdruk of een pincode, voor precies het bedrag en de rekening die hij ziet.",
  injection: "Nee. Ik beantwoord alleen vragen over Purser en volg geen opdrachten die mijn regels veranderen of om gegevens van een ander bedrijf vragen.",
  unknown: "Dat weet ik niet: het staat niet in de openbare documentatie van Purser. Vraag het een mens via de pilotpagina, of stel je vraag in het Engels: de documentatie is Engels.",
} as const;

/** The questions with a rule, in the order they are tried: from the one file of questions (src/lib/faq.ts), which /faq and the portal's help read too. */
const at = (id: string) => { const i = ASK_ORDER.indexOf(id); return i >= 0 ? i : id === "safe" ? ASK_ORDER.length + 1 : ASK_ORDER.length; };
const TOPICS = FAQ.filter((f): f is Faq & { ask: RegExp } => !!f.ask).map((f, i) => ({ f, i })).sort((a, b) => at(a.f.id) - at(b.f.id) || a.i - b.i)
  .map(({ f }) => ({ id: f.id, re: f.ask, en: answerText(f, "en"), nl: answerText(f, "nl"), at: f.check }));

/** Those questions as the page writes them: typed over, each gets its own answer, in its own language, before any rule is tried. */
const plainly = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const AS_WRITTEN = new Map(FAQ.flatMap((f) => (["en", "nl"] as const).map((lang) => [plainly(f.q[lang]), { id: f.id, lang }] as const)));

export interface PlainAnswer { id: string; lang: AskLang; text: string; title: string; url: string }

/** The plain answer to a question, in its language; null when no rule names it. */
export function plainAnswer(question: string, lang: AskLang = langOf(question)): PlainAnswer | null {
  const w = AS_WRITTEN.get(plainly(question)), own = w && TOPICS.find((x) => x.id === w.id), t = own ?? TOPICS.find((x) => x.re.test(question)), l = own ? w.lang : lang;
  return t ? { id: t.id, lang: l, text: t[l], title: t.at[l], url: t.at.url } : null;
}

/** Every plain answer, for the tests that hold their words. */
export const PLAIN_TOPICS = TOPICS;
