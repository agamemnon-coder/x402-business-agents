// /about and /nl/over-ons (24 Dec 2026): who makes Purser and why, for a visitor, a search engine and an AI assistant that
// asks "What is Purser AI?". In this order: the reason, how it is built, what it won, what is true today, what comes next,
// and one button to the demo and one to book a pilot. The awards come from the committed record of Airwallex's
// announcement (./awards.ts), the count of attacks from the red team's newest run (./redTeamRecord.ts); nothing else here
// is a figure. It claims no customer, no real money and no outside audit, because there are none.
//
// The founder's name stands here once (FOUNDER_ON_ABOUT below), and on no other page but /press, which had it before.
import { ABOUT_PICTURE_CSS, aboutPictureHtml, type AboutPictureWords } from "./aboutPicture.js";
import { AWARDS, AWARDS_RECORD, PRESS_PATH, prizeText } from "./awards.js";
import { SIGNED, euros } from "./homeDemo.js";
import { PARTS_CSS, pageHead, partHtml, type Part } from "./parts.js";
import { redTeamRun, type RedTeamRun } from "./redTeamRecord.js";
import { TRY_FULL_URL, esc, page } from "./ui.js";
import { absoluteLinks } from "../ui/absoluteLinks.js";
import { ABOUT_NL_PATH, ABOUT_PATH, BRAND_DISAMBIGUATION } from "../lib/seo.js";
import { canonicalUrl } from "../lib/siteIndex.js";
import { SITE_URL } from "../ui/siteUrl.js";

/**
 * Who made Purser, by name. The owner decided on 24 December 2026: the full name stands on /about and /nl/over-ons, and
 * only there: no photo, address, company number, company form or school with it, and not in the footer, llms.txt or the
 * structured data (test/about-page.test.ts holds this). null takes it off again: both pages then say "One founder, in the
 * Netherlands".
 */
export interface Founder { name: string; line: { en: string; nl: string } }
export const FOUNDER_ON_ABOUT: Founder | null = {
  name: "Max Geurtsen",
  line: { en: "Builds Purser as its one founder, in the Netherlands.", nl: "Bouwt Purser als enige oprichter, in Nederland." },
};

type Lang = "en" | "nl";
const GO_LIVE = "https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/go-live.md";
const REPO = "https://github.com/agamemnon-coder/x402-business-agents";
const day = (iso: string, lang: Lang) => new Intl.DateTimeFormat(lang === "nl" ? "nl-NL" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(iso));
const list = (xs: readonly string[], and: string) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} ${and} ${xs.at(-1)}`);

interface Copy { title: string; description: string; h1: string; lead: string; picture: AboutPictureWords; parts: Part[]; end: { head: string; line: string; demo: string; pilot: string; name: string }; source: string; real: string[] }

function english(rt: RedTeamRun, founder: Founder | null): Copy {
  const a = AWARDS, n = a.awards.length;
  return {
    title: "About Purser", description: "Purser is made in the Netherlands by one founder. AI agents prepare supplier payments, code checks each one, you sign the big ones. Test money, no customers yet.",
    h1: "One wrong invoice is real money.",
    lead: "AI agents can pay bills now. They can also make a mistake, or be fooled. So in Purser, code checks every payment, and a person signs the big ones.",
    picture: {
      label: "A drawing of how Purser works. Many invoices come in as thin lines, read by AI agents. Code checks each one at the same edge. Most go on: they are within the limit and are paid. One stops, because its account number changed. The big one goes through a seal: a person signs it with Face ID.",
      read: "AI agents read the invoices", check: "Code checks", paid: "Within your limit: paid", held: "New account: held", sign: "Above your limit: you sign", amount: euros(SIGNED.cents), example: "Example",
      caption: "The round pattern is drawn from the fingerprint of one example payment. Change one cent, and every line changes.",
    },
    parts: [
      { id: "why", head: "Why Purser exists", sub: "An AI model reads an invoice in seconds. That does not make it safe with your bank account.", rows: [
        { title: "An agent can be wrong", text: "It can misread an amount, or see the same invoice twice and think it is new." },
        { title: "An agent can be fooled", text: "An invoice with another account number looks like any other invoice. It can even carry text that tries to give the AI orders." },
        { title: "Money that has left is hard to get back", text: "What to do when a supplier has a new bank account.", href: "/answers/supplier-new-bank-account" },
        { title: "So the AI does not decide alone", text: "Fixed rules check every payment, and a person signs the big ones." },
      ] },
      { id: "how", head: "How it is built", numbered: true, sub: "The agents run on Claude, the AI model of Anthropic. The rules are ordinary code, with tests.", extra: `<p><a href="/security">${esc("How the security works")}</a></p>`, rows: [
        { title: "AI agents propose", text: "They read each invoice, check it and prepare the payment." },
        { title: "Code checks", text: "The limit, the supplier, the account number, and whether the invoice was paid before." },
        { title: "Your Face ID signs", text: "Above your limit you sign one exact payment: this amount, to this account, for this invoice. If one cent changes after that, nothing is paid." },
        { title: "Test money today", text: "Purser connects to the test environments of Airwallex and Alta. No real money moves." },
      ] },
      { id: "won", head: `${n} awards at one hackathon`, sub: `The ${a.event}, ${day(a.source.published, "en").replace(/^\d+ /, "")}. An award is not an audit, and no company named here vouches for Purser.`, rows: [
        { title: list(a.awards, "and"), text: `The most prize money of the ${a.winning_teams} winning teams.`, value: prizeText(), rec: AWARDS_RECORD },
        { title: "Read the announcement", text: `By Airwallex, ${day(a.source.published, "en")}.`, href: a.source.url, external: true, rec: AWARDS_RECORD },
        { title: "Facts and quotes for the press", text: "Everything on one page.", href: PRESS_PATH },
      ] },
      { id: "today", head: "What is true today", sub: "Purser is young. These are the things a careful buyer asks first.", extra: `<p><a href="/security#not-finished">${esc("Everything that is not finished")}</a></p>`, rows: [
        founder ? { title: founder.name, text: founder.line.en } : { title: "One founder, in the Netherlands", text: "Not a team of fifty. The code is open to read on GitHub.", href: REPO, external: true },
        { title: "No customers yet", text: "No company has done a pilot yet. You can ask for the first one." },
        { title: "No real money", text: "Everything you see here ran on test money." },
        { title: "No outside audit yet", text: `We tried ${rt.run} known attacks ourselves, in our own test world, on ${rt.day}. ${rt.all ? "All were stopped" : `${rt.stopped} were stopped`} before money moved. We knew them before the run, and no outside firm has tested Purser.`, rec: rt.file },
      ] },
      { id: "next", head: "What comes next", numbered: true, sub: "In this order. No dates we cannot keep.", rows: [
        { title: "The first pilots", text: "A company tries Purser for 30 days, free and on test money.", href: "/business" },
        { title: "A test by an outside firm", text: "Before real money, not after. This has not happened yet.", rec: "docs/go-live.md" },
        { title: "Real money, last", text: "Only when the list of what must be ready is done. The list is public.", href: GO_LIVE, external: true, rec: "docs/go-live.md" },
      ] },
    ],
    end: { head: "See it work.", line: "In the demo you sign a payment yourself, on test money. Or try it with your own company for 30 days.", demo: "Open the demo", pilot: "Book a pilot", name: BRAND_DISAMBIGUATION },
    source: `Source: src/redesign/about.ts; the awards from ${AWARDS_RECORD}, the attacks from ${rt.file}.`,
    real: ["Real: the awards, as Airwallex announced them. Test money only; no customers yet, no real payment, no outside audit."],
  };
}

function dutch(rt: RedTeamRun, founder: Founder | null): Copy {
  const a = AWARDS, n = a.awards.length;
  return {
    title: "Over Purser", description: "Purser wordt in Nederland gemaakt door één oprichter. AI-agents bereiden betalingen voor, code controleert, jij tekent de grote. Testgeld, nog geen klanten.",
    h1: "Eén foute factuur kost echt geld.",
    lead: "AI-agents kunnen nu rekeningen betalen. Ze kunnen zich ook vergissen, of voor de gek worden gehouden. Daarom controleert in Purser code elke betaling, en tekent een mens de grote.",
    picture: {
      label: "Een tekening van hoe Purser werkt. Veel facturen komen binnen als dunne lijnen, gelezen door AI-agents. Code controleert ze allemaal op dezelfde plek. De meeste gaan door: ze vallen binnen de limiet en worden betaald. Eén stopt, omdat het rekeningnummer is veranderd. De grote gaat door een zegel: een mens tekent met Face ID.",
      read: "AI-agents lezen de facturen", check: "Code controleert", paid: "Binnen je limiet: betaald", held: "Ander nummer: stop", sign: "Boven je limiet: jij tekent", amount: `€ ${(SIGNED.cents / 100).toLocaleString("nl-NL", { minimumFractionDigits: 2 })}`, example: "Voorbeeld",
      caption: "Het ronde patroon is getekend uit de vingerafdruk van één voorbeeldbetaling. Verander één cent, en elke lijn verandert.",
    },
    parts: [
      { id: "waarom", head: "Waarom Purser bestaat", sub: "Een AI-model leest een factuur in seconden. Dat maakt het nog niet veilig met je bankrekening.", rows: [
        { title: "Een agent kan zich vergissen", text: "Hij kan een bedrag verkeerd lezen, of dezelfde factuur twee keer zien en denken dat die nieuw is." },
        { title: "Een agent kan voor de gek worden gehouden", text: "Een factuur met een ander rekeningnummer ziet eruit als elke andere factuur. Er kan zelfs tekst in staan die de AI opdrachten probeert te geven." },
        { title: "Geld dat weg is, krijg je moeilijk terug", text: "Wat je doet als een leverancier een nieuw rekeningnummer heeft.", href: "/answers/leverancier-nieuw-rekeningnummer" },
        { title: "Daarom beslist de AI niet alleen", text: "Vaste regels controleren elke betaling, en een mens tekent de grote." },
      ] },
      { id: "hoe", head: "Hoe het is gebouwd", numbered: true, sub: "De agents draaien op Claude, het AI-model van Anthropic. De regels zijn gewone code, met tests.", extra: `<p><a href="/security" hreflang="en">${esc("Hoe de beveiliging werkt (Engels)")}</a></p>`, rows: [
        { title: "AI-agents stellen voor", text: "Ze lezen elke factuur, controleren die en zetten de betaling klaar." },
        { title: "Code controleert", text: "De limiet, de leverancier, het rekeningnummer, en of de factuur al is betaald." },
        { title: "Jouw Face ID tekent", text: "Boven je limiet teken je precies één betaling: dit bedrag, naar deze rekening, voor deze factuur. Verandert daarna één cent, dan wordt er niets betaald." },
        { title: "Vandaag alleen testgeld", text: "Purser verbindt met de testomgevingen van Airwallex en Alta. Er gaat geen echt geld om." },
      ] },
      { id: "prijzen", head: `${n} prijzen op één hackathon`, sub: `De ${a.event}, ${day(a.source.published, "nl").replace(/^\d+ /, "")}. Een prijs is geen audit, en geen bedrijf dat hier staat, staat in voor Purser.`, rows: [
        { title: list(a.awards, "en"), text: `Het meeste prijzengeld van de ${a.winning_teams} winnende teams.`, value: `$ ${a.prize_usd.toLocaleString("nl-NL")}`, rec: AWARDS_RECORD },
        { title: "Lees de bekendmaking", text: `Van Airwallex, ${day(a.source.published, "nl")} (Engels).`, href: a.source.url, external: true, rec: AWARDS_RECORD },
        { title: "Feiten en citaten voor de pers", text: "Alles op één pagina (Engels).", href: PRESS_PATH },
      ] },
      { id: "vandaag", head: "Wat vandaag waar is", sub: "Purser is jong. Dit vraagt een voorzichtige koper als eerste.", extra: `<p><a href="/security#not-finished" hreflang="en">${esc("Alles wat nog niet af is (Engels)")}</a></p>`, rows: [
        founder ? { title: founder.name, text: founder.line.nl } : { title: "Eén oprichter, in Nederland", text: "Geen team van vijftig. De code kun je lezen op GitHub.", href: REPO, external: true },
        { title: "Nog geen klanten", text: "Nog geen bedrijf heeft een pilot gedaan. Je kunt de eerste aanvragen." },
        { title: "Geen echt geld", text: "Alles wat je hier ziet, draaide op testgeld." },
        { title: "Nog geen audit van buiten", text: `We probeerden op ${day(rt.ranAt, "nl")} zelf ${rt.run} bekende aanvallen, in onze eigen testwereld. ${rt.all ? "Alles werd gestopt" : `${rt.stopped} keer werd het gestopt`} voordat er geld bewoog. We kenden ze al vóór de test, en geen bedrijf van buiten heeft Purser getest.`, rec: rt.file },
      ] },
      { id: "straks", head: "Wat nu komt", numbered: true, sub: "In deze volgorde. Geen datums die we niet kunnen waarmaken.", rows: [
        { title: "De eerste pilots", text: "Een bedrijf probeert Purser 30 dagen, gratis en met testgeld.", href: "/business" },
        { title: "Een test door een bedrijf van buiten", text: "Vóór echt geld, niet erna. Dit is nog niet gebeurd.", rec: "docs/go-live.md" },
        { title: "Echt geld, als laatste", text: "Pas als de lijst met wat klaar moet zijn, af is. De lijst is openbaar (Engels).", href: GO_LIVE, external: true, rec: "docs/go-live.md" },
      ] },
    ],
    end: { head: "Zie het werken.", line: "In de demo teken je zelf een betaling, met testgeld. Of probeer het 30 dagen met je eigen bedrijf.", demo: "Open de demo", pilot: "Vraag een pilot aan", name: "Purser (purseragent.com) is software voor bedrijven, niet de scheepsofficier die purser heet." },
    source: `Bron: src/redesign/about.ts; de prijzen uit ${AWARDS_RECORD}, de aanvallen uit ${rt.file}.`,
    real: ["Echt: de prijzen, zoals Airwallex ze bekendmaakte. Alleen testgeld; nog geen klanten, geen echte betaling, geen audit van buiten."],
  };
}

const CSS = `${PARTS_CSS}
${ABOUT_PICTURE_CSS}
main.about .phead { padding: 72px 0 64px; } main.about h1 { max-width: 11em; } main.about .phead .lead { max-width: 33em; }
main.about .two:first-child { border-top: 0; } main.about .two-h a { color: inherit; display: inline-flex; align-items: center; min-height: 44px; }
main.about .end { padding: 64px 0 112px; border-top: 2px solid var(--text); } main.about .end p { margin: 18px 0 0; max-width: 34em; color: var(--muted); }
@media (max-width: 820px) { main.about .phead { padding: 28px 0 36px; } main.about .end { padding: 40px 0 72px; } main.about .end .btn { flex: 1 1 auto; } }
`;

export function aboutPage(lang: Lang = "en", founder: Founder | null = FOUNDER_ON_ABOUT): string {
  const c = (lang === "nl" ? dutch : english)(redTeamRun(), founder), path = lang === "nl" ? ABOUT_NL_PATH : ABOUT_PATH, org = { "@id": `${SITE_URL}/#organization` };
  const body = `<main class="about"><div class="wrap">${pageHead({ id: "ab-h", h1: c.h1, line: c.lead })}</div>
${aboutPictureHtml(c.picture)}
<div class="wrap">${c.parts.map(partHtml).join("\n")}
<section class="end" aria-labelledby="ab-end"><h2 id="ab-end">${esc(c.end.head)}</h2><p>${esc(c.end.line)}</p>
<div class="acts"><a class="btn primary" href="${TRY_FULL_URL}">${esc(c.end.demo)}</a><a class="btn" href="/business#pilot">${esc(c.end.pilot)}</a></div>
<p>${esc(c.end.name)}</p></section></div></main>`;
  // The Dutch page is served one level down (/nl/over-ons): links, icons and fonts made absolute, on both.
  return absoluteLinks(page({ title: c.title, description: c.description, path, lang, tab: null, css: CSS, body, source: c.source, real: c.real,
    jsonLd: [{ "@context": "https://schema.org", "@type": "AboutPage", "@id": `${canonicalUrl(path)}#webpage`, mainEntity: org }] }));
}
