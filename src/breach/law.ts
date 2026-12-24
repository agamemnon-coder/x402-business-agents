// The law a data leak at Purser meets, each rule from its own source with its link and the day it was read (24 Dec 2026).
// Purser is processor for a company's data (its invoices, suppliers, people) and controller for its own (the website,
// pilot requests, the platform's log): two duties, two receivers, and only one of them has a number of hours.
// What no text says is not filled in: the law gives a processor no hours, and no agreement signed today gives any, so
// none is shown as a promise (OWNER_CHOICES). docs/compliance/breach-law.md is written from this file. Not legal advice.

export type Lang = "en" | "nl";
export type Words = Readonly<Record<Lang, string>>;

export interface Rule {
  id: string;
  /** Whose duty it is: Purser's own, or the customer's (who may then ask Purser for facts). */
  duty: "purser" | "customer";
  /** Who gets the notice. */
  receiver: Words;
  /** Hours from the moment it counts from; null: the text gives no number. */
  hours: number | null;
  says: Words;
  article: string;
  link: string;
  read: string;
}

const READ = "2026-12-24";
const GDPR = "https://eur-lex.europa.eu/eli/reg/2016/679/oj";
const EDPB = "https://www.edpb.europa.eu/system/files/2023-04/edpb_guidelines_202209_personal_data_breach_notification_v2.0_en.pdf";
const AP = "https://www.autoriteitpersoonsgegevens.nl/themas/beveiliging/datalekken";

export const AP_FORM = "https://www.autoriteitpersoonsgegevens.nl/datalek-melden";
export const AP_PHONE = "088 - 1805 255";
/** The hours the GDPR gives a controller for the supervisor, from the moment it is aware (Art. 33(1)). */
export const SUPERVISOR_HOURS = 72;

export const RULES: readonly Rule[] = [
  { id: "gdpr-33-2", duty: "purser", receiver: { en: "Each customer whose data it is", nl: "Elke klant van wie de gegevens zijn" }, hours: null, article: "GDPR Art. 33(2)", link: GDPR, read: READ,
    says: { en: "A processor tells the controller without undue delay after becoming aware. The text gives no number of hours, and Purser does not weigh the risk first: that is the customer's to do.", nl: "Een verwerker meldt het de verwerkingsverantwoordelijke zonder onredelijke vertraging zodra hij het weet. De tekst noemt geen aantal uren, en Purser weegt het risico niet eerst: dat doet de klant." } },
  { id: "gdpr-33-1", duty: "purser", receiver: { en: "The Dutch supervisor (AP), for Purser's own data", nl: "De Autoriteit Persoonsgegevens (AP), voor Pursers eigen gegevens" }, hours: SUPERVISOR_HOURS, article: "GDPR Art. 33(1)", link: GDPR, read: READ,
    says: { en: "A controller tells the supervisor without undue delay and, where feasible, within 72 hours of becoming aware, unless a risk to people is unlikely. Later needs the reason with it.", nl: "Een verwerkingsverantwoordelijke meldt het de toezichthouder zonder onredelijke vertraging en zo mogelijk binnen 72 uur nadat hij het weet, tenzij een risico voor mensen onwaarschijnlijk is. Later melden kan alleen met de reden erbij." } },
  { id: "gdpr-34", duty: "purser", receiver: { en: "The people concerned, for Purser's own data", nl: "De betrokken mensen, voor Pursers eigen gegevens" }, hours: null, article: "GDPR Art. 34", link: GDPR, read: READ,
    says: { en: "At a high risk to people, they are told without undue delay, in plain language. Not needed when the data cannot be read by the taker, for example through encryption.", nl: "Bij een hoog risico voor mensen horen zij het zonder onredelijke vertraging, in gewone taal. Niet nodig als de gegevens onleesbaar zijn voor wie ze heeft, bijvoorbeeld door versleuteling." } },
  { id: "gdpr-33-5", duty: "purser", receiver: { en: "Purser's own register", nl: "Pursers eigen register" }, hours: null, article: "GDPR Art. 33(5)", link: GDPR, read: READ,
    says: { en: "Every breach is written down, reported or not: the facts, the effects and what was done.", nl: "Elk datalek wordt vastgelegd, gemeld of niet: de feiten, de gevolgen en wat er is gedaan." } },
  { id: "edpb-aware", duty: "purser", receiver: { en: "Whoever starts the clock", nl: "Wie de klok start" }, hours: null, article: "EDPB Guidelines 9/2022 v2.0, par. 31 and 34", link: EDPB, read: READ,
    says: { en: "Aware means reasonably certain that a security incident compromised personal data. A short look first is allowed, and it starts at once.", nl: "Weten betekent: redelijk zeker dat een beveiligingsincident persoonsgegevens heeft geraakt. Eerst kort uitzoeken mag, maar dat begint meteen." } },
  { id: "edpb-processor", duty: "purser", receiver: { en: "Each customer on its own", nl: "Elke klant apart" }, hours: null, article: "EDPB Guidelines 9/2022 v2.0, par. 43 to 48", link: EDPB, read: READ,
    says: { en: "The EDPB advises a processor to tell promptly and to send the rest in phases. In principle the customer counts as aware once Purser tells it.", nl: "De EDPB raadt een verwerker aan het snel te melden en de rest in delen na te sturen. In principe weet de klant het zodra Purser het vertelt." } },
  { id: "ap-form", duty: "purser", receiver: { en: "The AP's online form", nl: "Het online formulier van de AP" }, hours: SUPERVISOR_HOURS, article: "AP: zo meldt u een datalek", link: `${AP}/zo-meldt-u-een-datalek`, read: READ,
    says: { en: "Only through the online form. A weekend, a holiday, illness or being busy is no reason to be late: send a preliminary notice in time and complete it later. Save it at once; it cannot be opened again.", nl: "Alleen via het online formulier. Weekend, vakantie, ziekte of drukte is geen reden om te laat te zijn: doe op tijd een voorlopige melding en vul die later aan. Bewaar de melding meteen; die is later niet meer in te zien." } },
  { id: "ap-processor", duty: "purser", receiver: { en: "The AP, only with a customer's written authority", nl: "De AP, alleen met schriftelijke machtiging van de klant" }, hours: null, article: "AP: zo meldt u als verwerker een datalek", link: `${AP}/zo-meldt-u-als-verwerker-een-datalek`, read: READ,
    says: { en: "Purser may file for a customer only when that customer authorised it in writing, one notice per customer. The customer stays responsible.", nl: "Purser mag voor een klant melden als die klant dat schriftelijk heeft gemachtigd, met een melding per klant. De klant blijft verantwoordelijk." } },
  { id: "ap-register", duty: "purser", receiver: { en: "The register, of Purser and of the customer", nl: "Het register, van Purser en van de klant" }, hours: null, article: "AP: datalekregister", link: `${AP}/datalekregister`, read: READ,
    says: { en: "All breaches go in, with the facts, the consequences and the measures. The AP advises writing down why one was not reported.", nl: "Alle datalekken staan erin, met de feiten, de gevolgen en de maatregelen. De AP raadt aan op te schrijven waarom iets niet is gemeld." } },
  { id: "nis2-cbw", duty: "customer", receiver: { en: "The customer's CSIRT and authority", nl: "Het CSIRT en de toezichthouder van de klant" }, hours: 24, article: "NIS2 Art. 23; Cyberbeveiligingswet Arts. 26 to 29", link: "https://wetten.overheid.nl/BWBR0052872", read: READ,
    says: { en: "A customer that is an essential or important entity gives an early warning within 24 hours, a notice within 72 hours and a final report within a month of that notice. It can ask Purser for facts through its contract.", nl: "Een klant die een essentiële of belangrijke entiteit is, waarschuwt binnen 24 uur, meldt binnen 72 uur en rapporteert binnen een maand na die melding. Zij kan Purser via het contract om feiten vragen." } },
  { id: "dora", duty: "customer", receiver: { en: "The customer's financial supervisor", nl: "De financiële toezichthouder van de klant" }, hours: 4, article: "DORA Arts. 19 and 30; Delegated Regulation (EU) 2025/301 Art. 5", link: "https://eur-lex.europa.eu/eli/reg_del/2025/301/oj", read: READ,
    says: { en: "A financial entity reports a major incident within 4 hours of classifying it, and at most 24 hours after becoming aware. Its contract must make Purser help at no cost, or at a cost agreed before.", nl: "Een financiële entiteit meldt een groot incident binnen 4 uur nadat het zo is ingedeeld, en uiterlijk 24 uur nadat zij het weet. Haar contract moet Purser laten helpen, zonder kosten of tegen vooraf afgesproken kosten." } },
];

/** What a lawyer must still confirm: nothing here is settled by reading alone. */
export const LAWYER: readonly Words[] = [
  { en: "From which moment Purser, as processor, counts as aware, and whether a first alarm from a supplier already does.", nl: "Vanaf welk moment Purser als verwerker het weet, en of een eerste bericht van een leverancier al telt." },
  { en: "Which number of hours, if any, a data processing agreement should name.", nl: "Welk aantal uren, als er een komt, in een verwerkersovereenkomst hoort." },
  { en: "Whether a leaked supplier name with an account number is a high risk to people, for sole traders above all.", nl: "Of een gelekte leveranciersnaam met rekeningnummer een hoog risico voor mensen is, vooral bij eenmanszaken." },
  { en: "A leak that touches customers' data and Purser's own at once: one case with two duties, as built here.", nl: "Een lek dat gegevens van klanten en van Purser zelf raakt: één zaak met twee plichten, zoals hier gebouwd." },
  { en: "Whether Purser itself falls under the Cyberbeveiligingswet.", nl: "Of Purser zelf onder de Cyberbeveiligingswet valt." },
  { en: "Whether, and in what words, a customer should authorise Purser to file with the AP for it.", nl: "Of, en met welke woorden, een klant Purser moet machtigen om bij de AP te melden." },
  { en: "The Digital Omnibus (COM(2025) 837) would change the 72 hours. It was not law on 24 December 2026, as far as secondary sources say; the Council's own page could not be opened.", nl: "De Digital Omnibus (COM(2025) 837) zou de 72 uur veranderen. Dat was op 24 december 2026 nog geen wet, volgens secundaire bronnen; de pagina van de Raad zelf ging niet open." },
  { en: "That the fields below still match the AP's form: its published question list is version 1.0 of September 2022.", nl: "Dat de velden hieronder nog kloppen met het formulier van de AP: de gepubliceerde vragenlijst is versie 1.0 van september 2022." },
];

/** What only the owner can choose; none of it is told to a customer as a promise. */
export const OWNER_CHOICES: readonly Words[] = [
  { en: "A number of hours for telling a customer. The draft agreement says 48; no signed agreement does. Until one does, Purser says only what the law says: without undue delay.", nl: "Een aantal uren om een klant in te lichten. Het concept noemt 48; geen getekende overeenkomst doet dat. Tot die tijd zegt Purser alleen wat de wet zegt: zonder onredelijke vertraging." },
  { en: "Who acts when the owner cannot: there is no deputy today.", nl: "Wie handelt als de eigenaar niet kan: er is nu geen vervanger." },
  { en: "Whether Purser offers to file with the AP for customers.", nl: "Of Purser aanbiedt om voor klanten bij de AP te melden." },
];
