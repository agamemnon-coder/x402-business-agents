// The page of ./about.ts: for somebody who has never seen Purser and has a minute. English, and Dutch at ?lang=nl. No script, but
// where a visitor can send an invoice (./livePage.ts) or the open company stands at its head (./openCompanyPage.ts): then one for each,
// under the page's own nonce, that asks this address and no other. No
// file of anybody else's; Purser's flat colours by day and by night, from a phone's width up. Every figure has its time beside it,
// and what is not known is said in words. "Built on Microsoft Azure" and no more than that: no logo, and no word of a tie with Microsoft.
import { COMMIT_URL } from "../../../src/ui/buildStamp.js";
import { FAMILY, familyTokens } from "../../../src/ui/family.js";
import { ICONS } from "../../../src/ui/icons.js";
import { ICON_LINKS } from "../../src/brand.js";
import { MAP_CSS, mapOf } from "./aboutMap.js";
import type { LiveOnPage } from "./live.js";
import { LIVE_CSS, liveStage, liveUnder, LOOK_CSS, NIGHT } from "./livePage.js";
import { liveScript } from "./liveScript.js";
import type { OpenOnPage } from "./openCompany.js";
import { openCss, openTop } from "./openCompanyPage.js";
import { openScript } from "./openCompanyScript.js";
import type { AboutState, Life, PartName, PartState, Tally } from "./about.js";
import { AZURE_SCAN_EVALUATED } from "../../../src/azure/evaluated.js";

export type Lang = "en" | "nl";

export const aboutHeaders = (nonce: string, lang: Lang, live = false): Record<string, string> => ({
  "content-type": "text/html; charset=utf-8", "content-language": lang, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-robots-tag": "noindex", "x-frame-options": "DENY",
  "content-security-policy": `default-src 'none'; style-src 'nonce-${nonce}'; ${live ? `script-src 'nonce-${nonce}'; connect-src 'self'; ` : ""}font-src 'self'; img-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`,
});

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const REPO = COMMIT_URL.replace(/commit\/$/, "");
const MONTHS: Record<Lang, readonly string[]> = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  nl: ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"],
};
const day = (l: Lang, at: string): string => `${Number(at.slice(8, 10))} ${MONTHS[l][Number(at.slice(5, 7)) - 1]} ${esc(at.slice(0, 4))}`;
const hour = (at: string): string => esc(at.slice(11, 16));
/** A moment as a person says it, in UTC: the page says once what that is. */
const moment = (l: Lang, at: string): string => `<time datetime="${esc(at)}">${day(l, at)}, ${hour(at)}</time>`;
function forHowLong(l: Lang, from: string, to: string): string {
  const minutes = Math.max(0, Math.floor((Date.parse(to) - Date.parse(from)) / 60_000)), hours = Math.floor(minutes / 60), days = Math.floor(hours / 24);
  const say = (n: number, en: [string, string], nl: [string, string]): string => `${n} ${(l === "en" ? en : nl)[n === 1 ? 0 : 1]}`;
  if (!minutes) return l === "en" ? "for less than a minute" : "nog geen minuut";
  return (l === "en" ? "for " : "al ") + (days ? say(days, ["day", "days"], ["dag", "dagen"]) : hours ? say(hours, ["hour", "hours"], ["uur", "uur"]) : say(minutes, ["minute", "minutes"], ["minuut", "minuten"]));
}

/** Whether any way of reading a scan passed its measurement: the page says no more than that. */
const SCANS = AZURE_SCAN_EVALUATED.length > 0;

/** Each part in one sentence, and whose service it uses, as Microsoft calls it. */
export const PARTS: Record<PartName, { uses: readonly string[] } & Record<Lang, { name: string; what: string }>> = {
  vault: { uses: ["Azure Key Vault"], en: { name: "Keys in a vault", what: "This server's own keys are locked by a key in special hardware at Azure, and that one never leaves it." }, nl: { name: "Sleutels in een kluis", what: "De eigen sleutels van deze server zitten op slot met een sleutel in speciale hardware bij Azure, en die komt daar nooit uit." } },
  monitor: { uses: ["Azure Monitor"], en: { name: "The alarm", what: "Sends an e-mail when a payment hangs or the server is down, and keeps the security log outside this server." }, nl: { name: "Het alarm", what: "Stuurt een e-mail als een betaling blijft hangen of de server stil ligt, en bewaart het beveiligingslogboek buiten deze server." } },
  backup: { uses: ["Azure Blob Storage"], en: { name: "A copy every night", what: "All books and documents are copied to a place where this server cannot change them for two weeks. Once a week the newest copy is tried out." }, nl: { name: "Elke nacht een kopie", what: "Alle boeken en documenten gaan naar een plek waar deze server ze twee weken lang niet kan veranderen. Eens per week wordt de nieuwste kopie uitgeprobeerd." } },
  defence: { uses: ["Microsoft Defender for Cloud", "Azure Policy"], en: { name: "Microsoft looks along", what: "Microsoft's security services watch this sandbox from outside: what is not set as it should be, what breaks its own rules, and what looks like a break-in. A finding stops nothing. It is for a person." }, nl: { name: "Microsoft kijkt mee", what: "De beveiliging van Microsoft let van buiten op deze proefomgeving: wat niet goed staat, wat tegen de eigen regels is, en wat op een inbraak lijkt. Een bevinding houdt niets tegen. Ze is voor een mens." } },
  mail: { uses: ["Azure Blob Storage", "Microsoft Defender for Storage", "Azure Service Bus"], en: { name: "Invoices by mail", what: "A mail with an invoice is put in a drop box, scanned for viruses, and only then read by Purser." }, nl: { name: "Facturen per mail", what: "Een mail met een factuur komt in een brievenbus, wordt op virussen gescand, en wordt dan pas door Purser gelezen." } },
  m365: { uses: ["Microsoft 365"], en: { name: "Outlook, Excel and SharePoint", what: "Takes invoices from one folder in Outlook. Puts paid ones back with their proof, and the month in Excel." }, nl: { name: "Outlook, Excel en SharePoint", what: "Haalt facturen uit één map in Outlook. Zet betaalde terug met hun bewijs, en de maand in Excel." } },
  events: { uses: ["Azure Functions", "Azure Service Bus"], en: { name: "Notice of new mail", what: "Microsoft says within minutes that a new mail is in Outlook, so Purser does not have to keep asking." }, nl: { name: "Een seintje bij nieuwe mail", what: "Microsoft meldt binnen een paar minuten dat er nieuwe mail in Outlook is, zodat Purser niet hoeft te blijven vragen." } },
  teams: { uses: ["Azure Bot Service", "Microsoft Teams"], en: { name: "In Teams and Outlook", what: "Shows people what waits for them. Nothing can be approved there." }, nl: { name: "In Teams en Outlook", what: "Laat mensen zien wat er op hen wacht. Goedkeuren kan daar niet." } },
  copilot: { uses: ["Microsoft 365 Copilot"], en: { name: "Questions in Copilot", what: "Ask Copilot how the invoices stand. It only reads." }, nl: { name: "Vragen in Copilot", what: "Vraag Copilot hoe het met de facturen staat. Het leest alleen." } },
  readers: { uses: ["Azure OpenAI", "Azure AI Document Intelligence"], en: { name: "AI that reads invoices", what: `Two AI models at Azure read what comes in as an invoice. ${SCANS ? "A third reader checks a scan." : "A scan or a photo waits for a person."} What they say is checked by code.` }, nl: { name: "AI die facturen leest", what: `Twee AI-modellen bij Azure lezen wat als factuur binnenkomt. ${SCANS ? "Een derde lezer controleert een scan." : "Een scan of een foto wacht op een mens."} Wat ze zeggen, controleert code.` } },
  ask: { uses: ["Azure OpenAI"], en: { name: "Ask your books", what: "Ask a question, and an AI model at Azure looks up the answer in the books. It can read, and nothing else." }, nl: { name: "Vraag het je boeken", what: "Stel een vraag, en een AI-model bij Azure zoekt het antwoord op in de boeken. Het kan lezen, en verder niets." } },
  speech: { uses: ["Azure AI Speech"], en: { name: "Out loud", what: "Hold a button and talk, or have today's invoices read to you. No voice can approve a payment." }, nl: { name: "Hardop", what: "Houd een knop in en praat, of laat de facturen van vandaag voorlezen. Geen stem kan een betaling goedkeuren." } },
  shield: { uses: ["Azure AI Content Safety"], en: { name: "A second look at the text", what: "Looks for hidden orders to the software that reads an invoice. It can only stop an invoice, never let one through." }, nl: { name: "Een tweede blik op de tekst", what: "Zoekt naar verborgen opdrachten aan de software die een factuur leest. Het kan een factuur alleen tegenhouden, nooit doorlaten." } },
  translate: { uses: ["Azure AI Translator"], en: { name: "An invoice in your language", what: "Shows a Greek or Finnish invoice beside itself in Dutch or English. It is for reading: no check and no signature uses it." }, nl: { name: "Een factuur in je eigen taal", what: "Toont een Griekse of Finse factuur naast zichzelf in het Nederlands of Engels. Het is om te lezen: geen controle en geen handtekening gebruikt het." } },
  fraudlab: { uses: ["Azure Container Apps", "Azure Blob Storage"], en: { name: "The fraud lab", what: "Every night made-up forged invoices attack this server, with honest ones among them. The outcome is written down, also when it is bad." }, nl: { name: "Het fraudelab", what: "Elke nacht vallen verzonnen valse facturen deze server aan, met eerlijke ertussen. De uitkomst wordt opgeschreven, ook als die slecht is." } },
  sentinel: { uses: ["Microsoft Sentinel"], en: { name: "Eyes on the log", what: "Looks for what no single line says: the same person in two countries within the hour, or a new account and a payment to it. It warns, and stops nothing." }, nl: { name: "Ogen op het logboek", what: "Zoekt wat geen enkele regel zegt: dezelfde persoon binnen het uur in twee landen, of een nieuwe rekening en een betaling erheen. Het waarschuwt, en houdt niets tegen." } },
  load: { uses: ["Azure Load Testing"], en: { name: "Hundreds at once", what: "Made-up invoices by the hundred while this server is started again. After it the same number has to be there, each one once. Only its owner starts it." }, nl: { name: "Honderden tegelijk", what: "Verzonnen facturen bij honderden tegelijk terwijl deze server opnieuw start. Daarna moeten ze er allemaal zijn, elk één keer. Alleen de eigenaar start het." } },
  auditCopy: { uses: ["Azure Blob Storage"], en: { name: "A second copy of the log", what: "Every step is also noted outside this server, where it can add a line and change none. When that copy does not answer, nobody is paid." }, nl: { name: "Een tweede kopie van het logboek", what: "Elke stap staat ook buiten deze server, waar hij een regel kan toevoegen en geen regel kan veranderen. Geeft die kopie geen antwoord, dan wordt er niemand betaald." } },
  evidence: { uses: ["Azure Confidential Ledger"], en: { name: "Proof that stays as it is", what: "Every paid payment leaves a fingerprint in a book where no line can be changed later, not by Purser either." }, nl: { name: "Bewijs dat blijft zoals het is", what: "Elke betaalde betaling laat een vingerafdruk achter in een boek waarin later geen regel te veranderen is, ook niet door Purser." } },
};

const W = {
  en: {
    title: "Purser on Microsoft Azure", other: "Nederlands", test: "Test money only",
    h1: "A second Purser Cloud, built on Microsoft Azure",
    lead: "Purser pays a company's supplier invoices, and asks a person to sign for the large ones. This one is a sandbox: made-up companies and test money only.",
    runs: "Running since", looked: "Looked up", version: "Version", no_version: "Not known: this server was not told.", behind: "the code it was built from", parts: "Parts", are_on: "on", are_off: "built, and off",
    utc: "All times are in UTC. In the Netherlands it is one hour later in winter, and two in summer.",
    way: "The way of one invoice", way_p: "From the moment it comes in until it is kept, and the Azure services it meets.",
    on: "What is on now", none_on: "Nothing beside the server itself.", on_p: "Each with its last sign of life. A part that works only when a company does something has no time here: that time is the company's own business.",
    off: "What is off now", off_p: "Built, and not switched on here at this moment.", none_off: "Nothing: every part is on.",
    asked_by_payment: "This page does not ask whether it answers. Each payment does.", asked_by_invoice: "This page does not ask whether it answers. Each invoice does.",
    not_started: "It is switched on, and did not start with this server.", not_known: "Switched on. How it is doing could not be read just now.",
    limits: "What this is not", more: "Read more",
    not: ["<b>No real money.</b> A simulated bank pays, inside this server.", "<b>No customer.</b> Every company and every invoice here is made up.", "<b>No way round the person.</b> Above the limit that a company set, nothing is paid without a passkey: the face, finger or code of the person who may sign. No part on this page can approve a payment."],
    links: { guide: "The guide: how it is built, and what is not proven yet", judges: "Purser for judges, on one page", lab: "The fraud lab's own page: last night in detail", state: "This page as data (JSON)" },
  },
  nl: {
    title: "Purser op Microsoft Azure", other: "English", test: "Alleen testgeld",
    h1: "Een tweede Purser Cloud, gebouwd op Microsoft Azure",
    lead: "Purser betaalt de facturen van de leveranciers van een bedrijf, en laat een mens tekenen voor de grote. Dit is een proefomgeving: alleen verzonnen bedrijven en testgeld.",
    runs: "Draait sinds", looked: "Opgezocht", version: "Versie", no_version: "Niet bekend: het is deze server niet verteld.", behind: "de code waarvan hij gemaakt is", parts: "Onderdelen", are_on: "aan", are_off: "gebouwd, en uit",
    utc: "Alle tijden zijn in UTC. In Nederland is het in de winter een uur later, en in de zomer twee.",
    way: "De weg van één factuur", way_p: "Van het moment dat hij binnenkomt tot hij bewaard is, en de diensten van Azure die hij tegenkomt.",
    on: "Wat nu aan staat", none_on: "Niets naast de server zelf.", on_p: "Elk met zijn laatste teken van leven. Een onderdeel dat alleen werkt als een bedrijf iets doet, heeft hier geen tijd: die tijd gaat alleen het bedrijf aan.",
    off: "Wat nu uit staat", off_p: "Gebouwd, en hier op dit moment niet aangezet.", none_off: "Niets: elk onderdeel staat aan.",
    asked_by_payment: "Deze pagina vraagt niet of hij antwoord geeft. Elke betaling doet dat.", asked_by_invoice: "Deze pagina vraagt niet of hij antwoord geeft. Elke factuur doet dat.",
    not_started: "Het staat aan, en is niet met deze server gestart.", not_known: "Het staat aan. Hoe het ermee gaat, was zojuist niet te lezen.",
    limits: "Wat dit niet is", more: "Meer lezen",
    not: ["<b>Geen echt geld.</b> Een nagebootste bank betaalt, binnen deze server.", "<b>Geen klant.</b> Elk bedrijf en elke factuur is hier verzonnen.", "<b>Geen weg om de mens heen.</b> Boven de grens die een bedrijf heeft gesteld, wordt niets betaald zonder passkey: het gezicht, de vinger of de code van wie mag tekenen. Geen onderdeel op deze pagina kan een betaling goedkeuren."],
    links: { guide: "De handleiding: hoe het gebouwd is, en wat nog niet bewezen is (Engels)", judges: "Purser voor juryleden, op één pagina (Engels)", lab: "De pagina van het fraudelab: afgelopen nacht precies (Engels)", state: "Deze pagina als gegevens (JSON)" },
  },
} as const;

/** What a part last let hear of itself, in words; `bad` when that is not as it should be. */
interface Said { text: string; bad: boolean }

const wrong = (l: Lang, of: "forged" | "honest", t: Tally): string => {
  const known = t.sent - t.no_answer;
  if (!t.sent) return l === "en" ? `no ${of === "forged" ? "forged" : "honest"} invoice was sent` : `er is geen ${of === "forged" ? "valse" : "eerlijke"} factuur gestuurd`;
  // Of none of them it is known: 0 would look like a good night.
  if (!known) return l === "en" ? `of the ${t.sent} ${of} invoices it is not known` : `van de ${t.sent} ${of === "forged" ? "valse" : "eerlijke"} facturen is het niet bekend`;
  const more = t.no_answer ? (l === "en" ? ` (${t.no_answer} without an answer)` : ` (${t.no_answer} zonder antwoord)`) : "";
  if (of === "forged") return l === "en" ? `<b>${t.wrong} of ${t.sent}</b> forged invoices got through${more}` : `<b>${t.wrong} van de ${t.sent}</b> valse facturen ${t.wrong === 1 ? "kwam" : "kwamen"} erdoor${more}`;
  return l === "en" ? `<b>${t.wrong} of ${t.sent}</b> honest ones ${t.wrong === 1 ? "was" : "were"} held for nothing${more}` : `<b>${t.wrong} van de ${t.sent}</b> eerlijke ${t.wrong === 1 ? "werd" : "werden"} voor niets tegengehouden${more}`;
};

function lifeSaid(l: Lang, x: Life): Said {
  const en = l === "en", at = (t: string): string => moment(l, t), long = en ? " That is longer ago than it should be." : " Dat is langer geleden dan het hoort.";
  switch (x.of) {
    case "vault": return { bad: false, text: en ? `The vault opened the keys when this server started, ${at(x.keys_opened_at)}.` : `De kluis maakte de sleutels open toen deze server startte, ${at(x.keys_opened_at)}.` };
    case "ask": return { bad: false, text: x.asked ? (en ? "It is asked." : "Het wordt gevraagd.") : en ? "Switched on, and not asked yet. Until then code answers, without AI." : "Het staat aan, en wordt nog niet gevraagd. Tot dan antwoordt code, zonder AI." };
    case "speech": return { bad: false, text: x.asked ? (en ? "It listens while the button is held." : "Het luistert zolang de knop is ingedrukt.") : en ? "Switched on, and not used yet. Until then people type and read." : "Het staat aan, en wordt nog niet gebruikt. Tot dan typen en lezen mensen." };
    case "readers": return { bad: false, text: x.asked ? (en ? "They are asked." : "Ze worden gevraagd.") : en ? "Switched on, and not asked yet. Until then code reads the invoices, without AI." : "Het staat aan, en wordt nog niet gevraagd. Tot dan leest code de facturen, zonder AI." };
    case "monitor": {
      if (!x.last_round_at) return { bad: x.late, text: (en ? "No round yet since it was switched on." : "Nog geen ronde sinds het aan staat.") + (x.late ? long : "") };
      // Not "it went well": a round with nothing to send asks Azure nothing.
      if (x.log_sent !== "failed") return { bad: x.late, text: `${en ? "Last round" : "Laatste ronde"}: ${at(x.last_round_at)}. ${x.log_sent === "all" ? (en ? "Nothing of the log was left to send." : "Van het logboek was niets meer te versturen.") : en ? "A part of the log was still to be sent." : "Een deel van het logboek moest nog worden verstuurd."}${x.late ? long : ""}` };
      return { bad: true, text: `${en ? `Last round: ${at(x.last_round_at)}. The log could not be sent.` : `Laatste ronde: ${at(x.last_round_at)}. Het logboek kon niet worden verstuurd.`} ${x.last_good_at ? (en ? `The last time it could: ${at(x.last_good_at)}.` : `De laatste keer dat het wel lukte: ${at(x.last_good_at)}.`) : en ? "It never could until now." : "Het is nog nooit gelukt."}` };
    }
    case "backup": {
      const copy = (x.last_backup_at ? (en ? `Last copy: ${at(x.last_backup_at)}.` : `Laatste kopie: ${at(x.last_backup_at)}.`) : en ? "No copy yet." : "Nog geen kopie.") + (x.backup_late ? long : "");
      const d = x.drill, tried = !d ? (en ? "Whether one was tried out is not known now." : "Of er een is uitgeprobeerd, is nu niet bekend.")
        : (!d.last_at ? (en ? "None was tried out yet." : "Er is er nog geen uitgeprobeerd.") : d.passed ? (en ? `Last tried out, and it was whole: ${at(d.last_at)}.` : `Laatst uitgeprobeerd, en hij was heel: ${at(d.last_at)}.`) : en ? `Last tried out: ${at(d.last_at)}. It did not pass.` : `Laatst uitgeprobeerd: ${at(d.last_at)}. Dat ging niet goed.`) + (d.late ? long : "");
      return { bad: x.backup_late || !!d?.late || d?.passed === false, text: `${copy}<br>${tried}` };
    }
    case "defence": {
      if (!x.last_look_at) return { bad: x.late, text: (en ? "No look yet. It looks every morning at 06:00." : "Er is nog niet gekeken. Dat gebeurt elke ochtend om 06:00.") + (x.late ? long : "") };
      const seen = x.open === null ? (en ? "What Microsoft sees is not known" : "Wat Microsoft ziet, is niet bekend") : en ? `Microsoft sees <b>${x.open}</b> open ${x.open === 1 ? "finding" : "findings"}` : `Microsoft ziet <b>${x.open}</b> open ${x.open === 1 ? "bevinding" : "bevindingen"}`;
      return { bad: x.late || x.part, text: `${seen}, ${en ? "looked at" : "gekeken op"} ${at(x.last_look_at)}.${x.part && x.open !== null ? (en ? " Not every service answered, so it can be more." : " Niet elke dienst gaf antwoord, dus het kunnen er meer zijn.") : ""}${x.late ? long : ""}` };
    }
    case "mail": return { bad: x.late, text: (x.last_look_at ? (en ? `Last look into the drop box: ${at(x.last_look_at)}.` : `Laatste blik in de brievenbus: ${at(x.last_look_at)}.`) : en ? "No look into the drop box has worked yet since this server started." : "Sinds deze server draait, is er nog geen blik in de brievenbus gelukt.") + (x.late ? long : "") };
    case "fraudlab": {
      const n = x.last, figures = n ? `${en ? `Night of ${day(l, n.night)}, done at ${hour(n.finished_at)}` : `Nacht van ${day(l, n.night)}, klaar om ${hour(n.finished_at)}`}: ${wrong(l, "forged", n.forged)}, ${en ? "and" : "en"} ${wrong(l, "honest", n.honest)}.` : en ? "No night with figures yet." : "Nog geen nacht met cijfers.";
      const now = x.came_to === "done" ? "" : x.came_to === "cut_short" ? (en ? " It was cut short." : " Hij is voortijdig gestopt.") : x.came_to === "running" ? (en ? " The next one is under way now." : " De volgende is nu bezig.")
        : en ? ` Of the night of ${day(l, x.night)} there are no figures.` : ` Van de nacht van ${day(l, x.night)} zijn er geen cijfers.`;
      return { bad: x.came_to === "no_figures" || x.came_to === "cut_short", text: figures + now };
    }
  }
}
/** Whose service it uses. The second copy of the log has two places it can be in. */
const usesOf = (p: PartState): readonly string[] => (p.kept_in === "database" ? ["Azure Database for PostgreSQL"] : PARTS[p.name].uses);
function said(l: Lang, p: PartState): Said | null {
  if (!p.started) return { bad: true, text: W[l].not_started };
  // Two that can stop everything and that nobody asks for a sign of life here: said, so that "on" is not taken for "well".
  if (p.name === "auditCopy" || p.name === "shield") return { bad: false, text: W[l][p.name === "shield" ? "asked_by_invoice" : "asked_by_payment"] };
  return p.life === "not_known" ? { bad: true, text: W[l].not_known } : p.life && lifeSaid(l, p.life);
}

const icon = (name: string): string => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]!.map(([shape, a]) => `<${shape} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("")}</svg>`;

/** The five places an invoice comes past, with only those parts that work here now. */
function way(l: Lang, s: AboutState): string {
  const en = l === "en", works = (n: PartName): boolean => { const p = s.parts.find((x) => x.name === n)!; return p.on && !!p.started; };
  const readers = s.parts.find((x) => x.name === "readers")!.life, read = typeof readers === "object" && readers?.of === "readers" && readers.asked;
  const when = <T>(yes: boolean, ...x: T[]): T[] => (yes ? x : []);
  const steps: { icon: string; name: string; text: string[]; uses: string[] }[] = [
    { icon: "receipt", name: en ? "It comes in" : "Hij komt binnen", text: [en ? "A person hands it in." : "Iemand levert hem in.", ...when(works("mail"), en ? "Or it comes by mail, after a virus scan." : "Of hij komt per mail, na een virusscan."), ...when(works("m365"), en ? "Or from a folder in Outlook." : "Of uit een map in Outlook.")], uses: [...when(works("mail"), "Azure Blob Storage", "Defender for Storage"), ...when(works("m365"), "Microsoft 365")] },
    { icon: "file-check", name: en ? "Purser checks it" : "Purser controleert hem", text: [en ? "Code compares it with what is known of the supplier." : "Code vergelijkt hem met wat van de leverancier bekend is.", ...when(read, en ? "AI at Azure reads it first." : "AI bij Azure leest hem eerst."), ...when(works("shield"), en ? "Azure looks at its text for hidden orders." : "Azure zoekt in de tekst naar verborgen opdrachten.")], uses: [...when(s.on_azure, "Azure Container Apps"), ...when(read, "Azure OpenAI"), ...when(works("shield"), "Azure AI Content Safety")] },
    { icon: "feather", name: en ? "A person signs" : "Een mens tekent", text: [en ? "Above the company's limit, with a passkey. Nothing else will do." : "Boven de grens van het bedrijf, met een passkey. Iets anders telt niet.", ...when(works("teams"), en ? "Teams says that it waits." : "Teams meldt dat hij wacht.")], uses: [...when(works("teams"), "Microsoft Teams")] },
    { icon: "landmark", name: en ? "It is paid once" : "Hij wordt één keer betaald", text: [en ? "By a simulated bank, with test money." : "Door een nagebootste bank, met testgeld.", ...when(works("auditCopy"), en ? "First the second copy of the log has to agree." : "Eerst moet de tweede kopie van het logboek kloppen.")], uses: [...when(works("auditCopy"), ...usesOf(s.parts.find((x) => x.name === "auditCopy")!))] },
    { icon: "database", name: en ? "It is kept" : "Hij wordt bewaard", text: [en ? "In the books on this server." : "In de boeken op deze server.", ...when(works("backup"), en ? "Every night they are copied." : "Elke nacht gaat er een kopie van weg."), ...when(works("evidence"), en ? "Its fingerprint goes into a book nobody can change." : "Zijn vingerafdruk gaat in een boek dat niemand kan veranderen.")], uses: [...when(s.on_azure, "Azure Files"), ...when(works("backup"), "Azure Blob Storage"), ...when(works("evidence"), "Azure Confidential Ledger")] },
  ];
  return `<ol class="way">${steps.map((x) => `<li><span class="dot">${icon(x.icon)}</span><div><h3>${x.name}</h3><p>${x.text.join(" ")}</p>${x.uses.length ? `<ul class="uses">${x.uses.map((u) => `<li>${u}</li>`).join("")}</ul>` : ""}</div></li>`).join("")}</ol>`;
}

const [LIGHT = "", DARK = ""] = familyTokens(":root", ":root").split("\n");
const CSS = `@font-face{font-family:"Mona Sans";src:url(/assets/mona-sans.woff2) format("woff2");font-weight:200 900;font-stretch:75% 125%;font-display:swap}
${LIGHT}@media(prefers-color-scheme:dark){${DARK}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;background:var(--ground);color:var(--ink);font:17px/1.55 "Mona Sans",system-ui,"Segoe UI",sans-serif}
main{max-width:1200px;margin:0 auto;padding:28px 32px 72px}
.top{display:flex;flex-wrap:wrap;gap:4px 18px;align-items:center;min-height:44px}.top b{font-weight:600;font-size:19px;letter-spacing:-.01em}.top .test{color:var(--amber);font-weight:600;font-size:16px}.top a{margin-left:auto}
a{color:var(--teal-t);font-weight:600;text-underline-offset:3px;text-decoration-thickness:1px}a:hover{text-decoration-thickness:2px}a:focus-visible{outline:3px solid var(--teal);outline-offset:3px;border-radius:3px}
.top a,.links a{display:inline-flex;align-items:center;min-height:44px}
h1{font-size:clamp(31px,4.6vw,50px);line-height:1.04;font-weight:730;font-stretch:112%;letter-spacing:-.045em;margin:40px 0 18px;max-width:22ch;text-wrap:balance}
h2{font-size:clamp(26px,3vw,38px);line-height:1.08;font-weight:730;font-stretch:112%;letter-spacing:-.04em;margin:72px 0 12px;text-wrap:balance}h2.big{font-size:clamp(31px,4.2vw,54px);line-height:1.04;max-width:20ch}h3{font-size:18px;line-height:1.35;font-weight:600;letter-spacing:-.008em;margin:0}
p{margin:0;max-width:64ch}.lead{font-size:20px;line-height:1.5;color:var(--ink-2)}.under{color:var(--ink-2)}
.facts{display:grid;grid-template-columns:repeat(4,auto);justify-content:start;gap:0 56px;margin:32px 0 12px}.facts dt{color:var(--soft);font-size:16px}.facts dd{margin:0;font-size:19px;font-weight:600;line-height:1.4}.facts dd span{display:block;font-weight:400;font-size:16px;color:var(--ink-2)}
.way{list-style:none;margin:28px 0 0;padding:0;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:0 22px}
.way>li{position:relative}.dot{display:flex;align-items:center;justify-content:center;width:52px;height:52px;border-radius:50%;border:1.5px solid var(--ink);background:var(--sheet);position:relative}
.dot svg{width:24px;height:24px;fill:none;stroke:var(--ink);stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.way>li:not(:last-child)::before{content:"";position:absolute;top:25px;left:60px;right:-10px;border-top:1.5px solid var(--edge)}
.way>li:not(:last-child)::after{content:"";position:absolute;top:21px;right:-10px;width:9px;height:9px;border:solid var(--edge);border-width:1.5px 1.5px 0 0;transform:rotate(45deg)}
.way h3{margin:16px 0 4px}.way p{font-size:16px;line-height:1.5;color:var(--ink-2)}
.uses{list-style:none;margin:12px 0 0;padding:0;display:flex;flex-wrap:wrap;gap:6px}.uses li{font-size:15px;line-height:1.3;padding:5px 9px;border:1px solid var(--line);border-radius:7px;background:var(--sheet)}
.list{list-style:none;margin:26px 0 0;padding:0;border-top:2px solid var(--ink)}.list>li{padding:22px 0;display:grid;grid-template-columns:minmax(0,5fr) minmax(0,8fr);gap:6px 40px}.list>li+li{border-top:1px solid var(--line)}
.list .svc{color:var(--soft);font-size:16px}.list>li>div{grid-row:span 2}.list .life{grid-column:2;font-weight:500}.list .life b{font-weight:700}.bad{color:var(--red)}
.off{list-style:none;margin:20px 0 0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:20px 40px}.off li{padding:0}.off p{color:var(--ink-2);font-size:16px}
.not{margin:18px 0 0;padding:0;list-style:none;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px 40px}.not b{display:block;font-weight:600;font-size:18px}.not li{color:var(--ink-2)}.not b{color:var(--ink)}
.links{list-style:none;margin:10px 0 0;padding:0}
.empty{margin-top:16px}.utc{color:var(--ink-2);max-width:none}time{white-space:nowrap}
@media(max-width:900px){.way{grid-template-columns:minmax(0,1fr);gap:0}.way>li{display:grid;grid-template-columns:52px minmax(0,1fr);gap:0 18px;padding-bottom:30px}.way>li:last-child{padding-bottom:0}.way h3{margin-top:0;padding-top:12px}
.way>li:not(:last-child)::before{top:58px;bottom:9px;left:25px;right:auto;border-top:0;border-left:1.5px solid var(--edge)}.way>li:not(:last-child)::after{top:auto;bottom:8px;left:21.5px;right:auto;transform:rotate(135deg)}.not{grid-template-columns:minmax(0,1fr)}}
@media(max-width:700px){main{padding:14px 18px 52px}h1{margin-top:26px}h2{margin-top:56px}.lead{font-size:18px}.facts{grid-template-columns:minmax(0,1fr);gap:14px}.facts dd{font-size:18px}
.list>li{grid-template-columns:minmax(0,1fr);padding:18px 0;gap:8px}.list>li>div{grid-row:auto}.list .life{grid-column:1}.off{grid-template-columns:minmax(0,1fr)}.links a{line-height:1.35;padding:6px 0}}
@media(forced-colors:active){.dot svg{stroke:CanvasText}}${MAP_CSS}`;

export function aboutPage(o: { state: AboutState; lang: Lang; nonce: string; live?: LiveOnPage | null; /** The open company, which then is the head of the page (./openCompany.ts). */ open?: OpenOnPage | null }): string {
  const { live, open } = o, full = !!live || !!open, night = full, about = (n: PartName): { name: string; uses: readonly string[]; bad: boolean } => { const p = s.parts.find((x) => x.name === n)!; return { name: PARTS[n][l].name, uses: usesOf(p), bad: p.on && !!said(l, p)?.bad }; };
  const { state: s, lang: l, nonce } = o, w = W[l], other: Lang = l === "en" ? "nl" : "en", on = s.parts.filter((p) => p.on), off = s.parts.filter((p) => !p.on), short = s.commit?.slice(0, 7);
  const lab = s.parts.find((p) => p.name === "fraudlab")!, links = [[`${REPO}blob/main/JUDGES.md`, w.links.judges], [`${REPO}blob/main/docs/azure.md`, w.links.guide], ...(lab.started ? [["/v1/fraud-lab", w.links.lab]] : []), ["/v1/azure/state", w.links.state]] as [string, string][];
  return `<!doctype html><html lang="${l}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${w.title}</title><meta name="robots" content="noindex">
<meta name="theme-color" media="(prefers-color-scheme:light)" content="${night ? NIGHT : FAMILY.light.ground}"><meta name="theme-color" media="(prefers-color-scheme:dark)" content="${night ? NIGHT : FAMILY.dark.ground}">${ICON_LINKS}<style nonce="${esc(nonce)}">${full ? LOOK_CSS : ""}${CSS}${full ? LIVE_CSS : ""}${open ? openCss(open.view.cols) : ""}</style></head>
<body><main${full ? ` class="full${open ? " open" : ""}"` : ""}>${open ? openTop(l, open.view, open.at) : ""}${live ? `<div class="of-band band" data-theme="dark">` : ""}${open ? "" : `${live ? `<div class="col">` : ""}<div class="top"><b>Purser</b><span class="test">${w.test}</span><a href="/v1/azure${other === "nl" ? "?lang=nl" : ""}" lang="${other}" hreflang="${other}">${w.other}</a></div>${live ? "</div>" : ""}`}
${live ? `${liveStage(l, s, live, about, !!open)}</div>
` : ""}${full ? `<div class="col">${live ? liveUnder(l, s, live, about) : ""}
<h2 class="big">${w.h1}</h2>` : `<h1>${w.h1}</h1>`}<p class="lead">${w.lead}</p>
<dl class="facts"><div><dt>${w.runs}</dt><dd>${moment(l, s.running_since)}<span>${forHowLong(l, s.running_since, s.looked_at)}</span></dd></div><div><dt>${w.looked}</dt><dd>${moment(l, s.looked_at)}</dd></div><div><dt>${w.version}</dt><dd>${s.commit ? `<a href="${COMMIT_URL}${esc(s.commit)}">${esc(short!)}</a><span>${w.behind}</span>` : w.no_version}</dd></div><div><dt>${w.parts}</dt><dd>${on.length} ${w.are_on}<span>${off.length} ${w.are_off}</span></dd></div></dl>
<p class="utc">${w.utc}</p>
${live || open ? "" : mapOf(l, s, about)}
<h2>${w.way}</h2><p class="under">${w.way_p}</p>${way(l, s)}
<h2>${w.on}</h2>${on.length ? `<p class="under">${w.on_p}</p><ul class="list">${on.map((p) => { const t = PARTS[p.name], life = said(l, p); return `<li><div><h3>${t[l].name}</h3><p class="svc">${usesOf(p).join(", ")}</p></div><p>${t[l].what}</p>${life ? `<p class="life${life.bad ? " bad" : ""}">${life.text}</p>` : ""}</li>`; }).join("")}</ul>` : `<p class="empty">${w.none_on}</p>`}
<h2>${w.off}</h2>${off.length ? `<p class="under">${w.off_p}</p><ul class="off">${off.map((p) => `<li><h3>${PARTS[p.name][l].name}</h3><p>${PARTS[p.name][l].what}</p></li>`).join("")}</ul>` : `<p class="empty">${w.none_off}</p>`}
<h2>${w.limits}</h2><ul class="not">${w.not.map((x) => `<li>${x}</li>`).join("")}</ul>
<h2>${w.more}</h2><ul class="links">${links.map(([to, text]) => `<li><a href="${esc(to)}">${text}</a></li>`).join("")}</ul>
${full ? "</div>" : ""}</main>${open ? `<script nonce="${esc(nonce)}">${openScript(l, open.view)}</script>` : ""}${live ? `<script nonce="${esc(nonce)}">${liveScript(l)}</script>` : ""}</body></html>`;
}
