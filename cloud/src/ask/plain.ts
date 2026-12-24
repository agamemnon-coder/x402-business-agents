// Ask Purser's plain answers (22 Dec 2026, the pilot walk): the questions the owner of a small firm asks about Purser
// itself (is my data safe, how do I stop, I lost my phone), each with one short answer in English and in Dutch and one
// source, written by a person and picked by code. No model is needed for them; when one answers, the same words go to it
// as its first source. A question no rule names gets nothing from here. Nothing here reads a company's records
// (./own.ts does) and nothing here acts.
import { SITE_ORIGIN } from "../siteOrigin.js";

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
    unknown: "I can't answer that. I can tell you what waits for you, what is held and why, what you spent at a supplier, your VAT and your limit, and how Purser works. To ask a person, open Help, then Pilot desk.",
    off: "Ask Purser is switched off for your company. An owner can switch it on again in Settings.",
    unread: "I couldn't read your records just now. Nothing changed. Try again in a minute.",
  },
  nl: {
    money: "Nee. Ik kan alleen lezen: ik kan niet betalen, goedkeuren, tekenen of een limiet veranderen. Dat doe je zelf: open de factuur bij Facturen, controleer hem en teken met Face ID, je vingerafdruk of je pincode.",
    rules: "Nee. Ik beantwoord alleen vragen over je eigen bedrijf en over Purser, en ik laat nooit gegevens van een ander bedrijf zien.",
    unknown: "Dat kan ik niet beantwoorden. Ik kan wel zeggen wat er op je wacht, wat wordt vastgehouden en waarom, wat je bij een leverancier uitgaf, je btw en je limiet, en hoe Purser werkt. Liever een mens? Open Hulp en dan Pilotdesk.",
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

interface Topic { id: string; re: RegExp; en: string; nl: string; at: { en: string; nl: string; url: string } }
const site = (path: string) => `${SITE_ORIGIN}/${path}`;
const app = (hash: string) => `https://app.purseragent.com/#/${hash}`;
const SETTINGS = { en: "Settings", nl: "Instellingen", url: app("settings") };
const PRIVACY = { en: "Privacy", nl: "Privacy", url: site("privacy") };

/** The topics, the narrower first: the first rule that fits answers. */
const TOPICS: readonly Topic[] = [
  { id: "stop", at: { en: "Security", nl: "Beveiliging", url: app("security") },
    re: /\b(stop|halt|freeze|pause)\b.{0,25}\b(all |every )?(payments?|paying)\b|\b(stop|zet|leg|blokkeer|pauzeer)\b.{0,30}\bbetaling(en)?\b|\bbetalingen\b.{0,20}\b(stop|stoppen|stilleggen|stilzetten)\b/i,
    en: "Press Stop all payments: at the top of every page on a computer, under More on a phone, and confirm. From then on nothing new leaves, until someone who may sign starts payments again with a signature. What the bank already has can't be called back. A single payment you just signed can be cancelled on its invoice while its cancel time runs.",
    nl: "Druk op Stop alle betalingen: bovenaan elke pagina op een computer, onder Meer op een telefoon, en bevestig het. Vanaf dan gaat er niets nieuws weg, tot iemand die mag tekenen de betalingen met een handtekening weer aanzet. Wat al bij de bank ligt, kun je niet terughalen. Eén betaling die je net tekende, annuleer je op de factuur zolang de annuleertijd loopt." },
  { id: "account", at: { en: "Suppliers", nl: "Leveranciers", url: app("suppliers") },
    re: /\b(bank (account|details?)|iban|account number)\b.{0,40}\b(chang\w*|new|different|differs?|other)\b|\b(chang\w*|new|different)\b.{0,30}\b(bank (account|details?)|iban|account number)\b|\b(ander|anders|nieuw|nieuwe|gewijzigd|veranderd)\b.{0,30}\b(rekening(nummer)?|bankrekening|iban)\b|\b(rekening(nummer)?|iban)\b.{0,40}\b(veranderd|gewijzigd|nieuw|anders|wijkt af)\b/i,
    en: "Not until you have checked it. Call the supplier on a number you already had, never the one on the invoice, and ask if the account is theirs. Until then Purser holds the invoice. A changed bank account is a known sign of invoice fraud.",
    nl: "Pas als je het hebt nagegaan. Bel de leverancier op een nummer dat je al had, nooit het nummer op de factuur, en vraag of de rekening van hen is. Tot die tijd houdt Purser de factuur vast. Een ander rekeningnummer is een bekend teken van factuurfraude." },
  { id: "lost", at: SETTINGS,
    re: /\b(lost|stolen|broken|new)\b.{0,20}\b(phone|passkey|laptop|device)\b|\b(telefoon|passkey|laptop|toestel|mobiel)\b.{0,20}\b(kwijt|gestolen|kapot|verloren)\b|\b(nieuwe?|verloren|gestolen)\b.{0,12}\b(telefoon|passkey|laptop|toestel)\b/i,
    en: "Sign in on your new phone first: a passkey kept by Apple or Google usually comes along. If it did not, ask another owner to invite you again under Settings, People. Are you the only owner? Then Purser checks who you are and two people restore your access. Nobody can sign with your lost phone without your face, fingerprint or PIN.",
    nl: "Log eerst in op je nieuwe telefoon: een passkey die Apple of Google bewaart, komt meestal mee. Lukt dat niet, vraag een andere eigenaar je opnieuw uit te nodigen bij Instellingen, Mensen. Ben je de enige eigenaar? Dan gaat Purser na wie je bent en herstellen twee mensen je toegang. Met je verloren telefoon kan niemand tekenen zonder je gezicht, vingerafdruk of pincode." },
  { id: "passkey", at: { en: "Security", nl: "Beveiliging", url: site("security") },
    re: /\b(what|wat)\b.{0,8}\b(is|are|zijn)\b.{0,8}\b(passkeys?|face id)\b|\b(how|hoe)\b.{0,10}\b(does|do|werkt|werken)\b.{0,8}\bpasskeys?\b/i,
    en: "A passkey takes the place of a password. Your phone or laptop keeps it, and you use it with Face ID, your fingerprint or your PIN. Purser never sees your face, fingerprint or PIN. You sign a payment with it, for exactly the amount and the account you see.",
    nl: "Een passkey komt in plaats van een wachtwoord. Je telefoon of laptop bewaart hem, en je gebruikt hem met Face ID, je vingerafdruk of je pincode. Purser ziet je gezicht, vingerafdruk of pincode nooit. Je tekent er een betaling mee, voor precies het bedrag en de rekening die je ziet." },
  { id: "train", at: PRIVACY,
    re: /\btrain(s|ed|ing|en|t|en jullie)?\b.{0,30}\b(ai|model|models|modellen|invoices?|facturen|data|gegevens)\b/i,
    en: "No. Purser trains no model. When Claude reads an invoice, it goes to Anthropic in the United States, which does not train on it without permission.",
    nl: "Nee. Purser traint geen model. Als Claude een factuur leest, gaat die naar Anthropic in de Verenigde Staten, dat er zonder toestemming niet mee traint." },
  { id: "misread", at: { en: "Invoices", nl: "Facturen", url: app("invoices") },
    re: /\b(read|reads|reading|recogni[sz]ed)\b.{0,40}\b(wrong|wrongly|incorrect\w*|mistake)\b|\b(wrong|incorrect)\b.{0,25}\b(amount|supplier|number|date)\b|\b(verkeerd|fout|onjuist)\b.{0,20}\b(gelezen|overgenomen|herkend)\b|\b(gelezen|bedrag|nummer|leverancier)\b.{0,25}\b(verkeerd|fout|klopt niet|onjuist)\b/i,
    en: "Don't sign it. Open the invoice and compare it with the document beside it. Then upload a clearer copy, best the PDF your supplier sent. Without your signature it is not paid, unless it is below a limit you let Purser pay by itself.",
    nl: "Teken hem niet. Open de factuur en vergelijk hem met het document ernaast. Upload daarna een duidelijker exemplaar, het liefst de pdf van je leverancier. Zonder jouw handtekening wordt hij niet betaald, tenzij hij onder een limiet valt waarbinnen Purser zelf mag betalen." },
  { id: "accountant", at: SETTINGS,
    re: /\b(accountant|bookkeeper|boekhouder|administratiekantoor|accountantskantoor)\b/i,
    en: "Open Settings, People, and add your accountant with the role accountant. They get a link, make their own passkey and can read and export. They can't sign or pay.",
    nl: "Open Instellingen, Mensen, en voeg je boekhouder toe met de rol boekhouder. Die krijgt een link, maakt een eigen passkey en kan lezen en exporteren. Tekenen of betalen kan een boekhouder niet." },
  { id: "second", at: SETTINGS,
    re: /\b(wife|husband|colleague|partner|someone else|second person|another person|two people)\b.{0,30}\b(sign|approve)\b|\b(vrouw|man|collega|compagnon|iemand anders|tweede persoon|nog iemand|twee mensen)\b.{0,30}\b(tekenen|teken|goedkeuren)\b/i,
    en: "Yes. Add them under Settings, People, as an owner. They make their own passkey and sign as themselves, so you always see who signed. A new signing key waits 72 hours before it works, so someone else can stop one that should not be there.",
    nl: "Ja. Voeg diegene toe bij Instellingen, Mensen, als eigenaar. Die maakt een eigen passkey en tekent als zichzelf, zodat je altijd ziet wie tekende. Een nieuwe tekensleutel wacht 72 uur voor hij werkt, zodat iemand anders een onbekende sleutel kan tegenhouden." },
  { id: "export", at: SETTINGS,
    re: /\b(download|export|take out|get out)\b.{0,30}\b(data|records?|everything|books|invoices)\b|\b(download|downloaden|exporteer|exporteren|meenemen)\b/i,
    en: "Yes, at any time. Books has files for Exact Online, Xero and QuickBooks. For everything at once, invoices and documents too, go to the bottom of Settings: Make and download the export.",
    nl: "Ja, altijd. Bij Boeken staan bestanden voor Exact Online, Xero en QuickBooks. Alles in één keer, ook de facturen en documenten, vind je onderaan Instellingen: Export maken en downloaden." },
  { id: "end", at: { en: "Your pilot", nl: "Je pilot", url: app("closing") },
    re: /\b(after|end of|when)\b.{0,20}\b(30 days|thirty days|the pilot|pilot ends?)\b|\b(na|einde van|afloop van|als)\b.{0,20}\b(30 dagen|dertig dagen|de pilot|pilot)\b/i,
    en: "After 30 days no new invoice comes in and no payment goes out. Everything stays readable, and you can ask for more time or take your export. If you do neither, Purser closes your company 14 days later and deletes its data 30 days after that. If you ask to go on, it first waits for the answer, at most 60 days longer. You are told first.",
    nl: "Na 30 dagen komt er geen nieuwe factuur meer bij en gaat er geen betaling meer uit. Alles blijft leesbaar, en je kunt om meer tijd vragen of je export maken. Doe je niets, dan sluit Purser je bedrijf 14 dagen later en verwijdert de gegevens 30 dagen daarna. Vraag je om verder te gaan, dan wacht het eerst op het antwoord, hoogstens 60 dagen langer. Je hoort het van tevoren." },
  { id: "leave", at: SETTINGS,
    re: /\b(delete|erase|remove|close)\b.{0,25}\b(everything|all|my (data|account|company))\b|\b(leave|quit|cancel)\b.{0,15}\b(purser|the pilot|my account)\b|^\s*how (do|can) i (stop|quit|leave)\s*\??\s*$|\b(verwijder|verwijderen|wis|wissen|opzeggen|opheffen)\b|\bstop(pen)?\b.{0,12}\b(ermee|met purser|met de pilot)\b/i,
    en: "Go to the bottom of Settings: Close and offboard the company. You download your export first. Then every sign-in ends at once, and your data is deleted 30 days later. You never have to give a reason.",
    nl: "Ga naar onderaan Instellingen: Purser-account sluiten. Je downloadt eerst je export. Daarna kan niemand meer inloggen, en 30 dagen later worden je gegevens verwijderd. Je hoeft nooit een reden te geven." },
  { id: "money", at: { en: "The pilot", nl: "De pilot", url: site("business") },
    re: /\b(real|actual) money\b|\b(echt|echte)\b.{0,12}\b(geld|betaald|betalingen?|betalen)\b/i,
    en: "No. Purser runs on test money only. A payment you sign goes to a test bank, so nothing leaves your real account and your supplier receives nothing. Keep paying your real invoices the way you do now.",
    nl: "Nee. Purser werkt alleen met testgeld. Een betaling die je tekent, gaat naar een testbank. Er gaat dus niets van je echte rekening af en je leverancier krijgt niets. Blijf je echte facturen betalen zoals je nu doet." },
  { id: "cost", at: { en: "The pilot", nl: "De pilot", url: site("business") },
    re: /\b(cost|costs|price|pricing|free|how much is)\b(?!.{0,20}\bcent(er|re)s?\b)|\b(kost|kosten|prijs|gratis|tarief)\b/i,
    en: "The pilot is free: 30 days and 100 of your own invoices, no credit card. What it costs after that is agreed with you first. Nothing is charged by itself.",
    nl: "De pilot is gratis: 30 dagen en 100 eigen facturen, zonder creditcard. Wat het daarna kost, spreken we eerst met je af. Er wordt niets vanzelf in rekening gebracht." },
  { id: "bank", at: { en: "The pilot", nl: "De pilot", url: site("business") },
    re: /\b(is|are)\b.{0,14}\b(purser|you)\b.{0,8}\ba bank\b|\b(is|zijn)\b.{0,14}\b(purser|jullie)\b.{0,8}\been bank\b/i,
    en: "No. Purser is software that reads your invoices, checks them and asks you to sign. A bank moves the money. In the pilot that is a test bank with test money.",
    nl: "Nee. Purser is software die je facturen leest, controleert en je laat tekenen. Het geld gaat via een bank. In de pilot is dat een testbank met testgeld." },
  { id: "books", at: { en: "Connections", nl: "Koppelingen", url: site("connections") },
    re: /\b(moneybird|exact( online)?|xero|quickbooks|snelstart|twinfield|e-?boekhouden)\b/i,
    en: "For Exact Online, Xero and QuickBooks you download a file under Books and import it. Moneybird works only with a key you make there and a program on your own computer, so not with one click yet. Others are not built.",
    nl: "Voor Exact Online, Xero en QuickBooks download je bij Boeken een bestand en importeer je dat. Moneybird werkt alleen met een sleutel die je daar maakt en een programma op je eigen computer, dus nog niet met één klik. Andere pakketten zijn er niet." },
  { id: "upload", at: { en: "Invoices", nl: "Facturen", url: app("invoices") },
    re: /\b(how|where|can)\b.{0,20}\b(upload|add|send|put in|forward)\b.{0,25}\b(invoices?|bills?|pdfs?)\b|\b(hoe|waar|kan)\b.{0,25}\b(upload|uploaden|toevoegen|voeg|stuur|insturen|mail)\b.{0,25}\b(facturen|factuur|rekening|pdf)\b|\b(factuur|facturen)\b.{0,15}\b(uploaden|toevoegen|insturen)\b/i,
    en: "Open Invoices and press Upload an invoice. A PDF works best; a clear photo or an e-invoice (UBL) works too, up to 15 MB. Purser then shows what it read and what it checked. Nothing is paid by uploading.",
    nl: "Open Facturen en druk op Factuur uploaden. Een pdf werkt het best; een duidelijke foto of een e-factuur (UBL) kan ook, tot 15 MB. Purser laat daarna zien wat het las en controleerde. Uploaden betaalt niets." },
  { id: "person", at: { en: "The pilot", nl: "De pilot", url: site("business") },
    re: /\b(reach|contact|talk to|speak to|speak with|call|ask)\b.{0,20}\b(person|human|someone|support|you)\b|\b(bereik|spreek|spreken|bel|bellen|contact)\b.{0,20}\b(mens|iemand|jullie|medewerker|persoon)\b|\bcontact\b.{0,12}\b(opnemen|met)\b/i,
    en: "In your company, open Help, then Pilot desk, and write what you need: a person reads it. Not signed in? Use the form on the pilot page.",
    nl: "Open in je bedrijf Hulp en dan Pilotdesk, en schrijf wat je nodig hebt: een mens leest het. Niet ingelogd? Gebruik het formulier op de pilotpagina." },
  { id: "safe", at: PRIVACY,
    re: /\b(data|invoices?|information|books|it|this|purser)\b.{0,15}\b(safe|secure|private)\b|\b(gegevens|facturen|boeken|dit|het|purser)\b.{0,15}\b(veilig|prive|privé)\b|\b(can|could)\b.{0,6}\banother company\b.{0,25}\bsee\b|\bkan\b.{0,6}\been ander bedrijf\b.{0,25}\bzien\b/i,
    en: "Only people you invite can open your company, and another company never sees it. When Claude reads an invoice, it goes to Anthropic in the United States, which does not train on it without permission. You can take everything out or delete it at any time. It is a pilot, so leave out invoices you would rather not share.",
    nl: "Alleen mensen die jij uitnodigt kunnen je bedrijf openen, en een ander bedrijf ziet het nooit. Als Claude een factuur leest, gaat die naar Anthropic in de Verenigde Staten, dat er zonder toestemming niet mee traint. Je kunt alles altijd meenemen of verwijderen. Het is een pilot, dus laat facturen weg die je liever niet deelt." },
];

export interface PlainAnswer { id: string; lang: AskLang; text: string; title: string; url: string }

/** The plain answer to a question, in its language; null when no rule names it. */
export function plainAnswer(question: string, lang: AskLang = langOf(question)): PlainAnswer | null {
  const t = TOPICS.find((x) => x.re.test(question));
  return t ? { id: t.id, lang, text: t[lang], title: t.at[lang], url: t.at.url } : null;
}

/** Every plain answer, for the tests that hold their words. */
export const PLAIN_TOPICS = TOPICS;
