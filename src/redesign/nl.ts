// /nl (21 Dec 2026, the owner: "it must come up at once when you search for me or Purser", in Dutch too): Purser's core
// message in Dutch, for Dutch companies and for search and answer engines asked in Dutch. Home's language alternate
// (hreflang en/nl/x-default, src/lib/seo.ts). Every line says what the English pages already say; the awards and their
// figures come from the committed record of Airwallex's announcement (./awards.ts), the pilot's terms from the pilot
// form's own constants. Test money only, no customers yet: said here as everywhere. One script: the network ground
// behind the header (./netGround.ts), as /press and /trust; the rest of the page only links.
import { esc, icon, page } from "./ui.js";
import { KIT_CSS, headHtml, heroHtml } from "./siteKit.js";
import { NL_PRESS_PATH } from "./press.js";
import { AWARDS, AWARDS_RECORD } from "./awards.js";
import { PILOT_REPLY_WORKING_DAYS } from "../business/pilotRequest.js";
import { NL_PATH } from "../lib/seo.js";
import { ANSWERS_NL_PATH } from "../lib/answerPaths.js";
import { ALTA_FIRST_NL } from "../ui/formerly.js";

/** The page's one <h1>, in Dutch. */
export const NL_H1 = "AI-agents betalen je facturen. Boven de limiet teken jij.";
/** What Purser is, in a few Dutch sentences (Home's FAQ "What is Purser?", CLAUDE.md "What Purser is"). */
export const NL_WHAT = "Purser is agentic banking voor de uitgaande betalingen van een bedrijf. AI-agents lezen leveranciersfacturen en stellen betalingen voor. De code van Purser controleert elk voorstel. Boven de limiet van de agent tekent de CFO met een passkey (Face ID) voor precies die betaling: dit bedrag, naar deze rekening, voor deze factuur.";
/**
 * The opening (24 Dec 2026): the case every bookkeeper knows, a mail with a new account number, and what Purser does with
 * it (src/policy/callbackVerify.ts and companyDefaults.ts: on by default, the CFO can turn it off).
 */
export const NL_LEAD = "Een leverancier mailt: ons rekeningnummer is veranderd. Dan betaalt Purser niet, tot iemand van jouw bedrijf de leverancier heeft gebeld. Gewone facturen betalen AI-agents binnen jouw limiet. Daarboven teken jij met Face ID voor precies die betaling. Alleen testgeld.";
/** "Purser", the brand, is not the ship's officer (src/lib/seo.ts BRAND_DISAMBIGUATION), in Dutch. */
export const NL_DISAMBIGUATION = "Purser (purseragent.com) is software voor bedrijven, niet de scheepsofficier die purser heet.";
export const NL_TEST_MONEY = "Alleen testgeld: de Airwallex-sandbox en het Alta-testnet. Nog geen klanten, geen echte betalingen en nog geen onafhankelijke beveiligingsaudit.";

/** How a payment goes, in four steps (CLAUDE.md's money path, in Dutch). */
export const NL_STEPS: readonly { icon: string; title: string; line: string }[] = [
  { icon: "file-text", title: "De agent leest de factuur", line: "Claude leest elke leveranciersfactuur en stelt een betaling voor. Factuurtekst is data, nooit een opdracht." },
  { icon: "sliders-horizontal", title: "De code controleert", line: "De code controleert de limiet per agent, dubbele of gesplitste facturen en gewijzigde bankgegevens. Dat zijn vaste regels, geen AI-model." },
  { icon: "scan-face", title: "Boven de limiet tekent de CFO", line: "De CFO tekent met Face ID voor precies deze betaling: dit bedrag, naar deze rekening, voor deze factuur. Verandert daarna ook maar één cent, dan wordt er niets betaald." },
  { icon: "receipt", title: "Betaald en geboekt, nooit twee keer", line: "Purser legt de betaling vast voordat de opdracht naar de bank gaat, met één vast opdrachtnummer per factuur. Daarna wordt de betaling geboekt." },
];

/** Questions asked in Dutch, answered in the words of the English pages (FAQPage JSON-LD and on the page). */
export const NL_FAQ: readonly (readonly [string, string])[] = [
  ["Wat is Purser?", `${NL_WHAT} ${NL_TEST_MONEY.split(":")[0]}.`],
  ["Kan een AI-agent zelf geld overmaken?", "Alleen binnen de limiet die de CFO instelt. Daarboven wacht de betaling tot de CFO met Face ID tekent voor precies dit bedrag, naar deze rekening. Geen AI-model, agent of koppeling kan dat overnemen. Verandert er na de handtekening één cent, dan weigert Purser de betaling."],
  ["Betaalt Purser ooit twee keer?", "Nee. Purser legt de betaling vast voordat de opdracht naar de bank gaat, met een opdrachtnummer dat vastligt per bedrijf en factuur. Geeft de bank een onduidelijk antwoord, dan telt alleen een betaling bij de bank die precies overeenkomt."],
  ["Via welke banken en betaaldiensten betaalt Purser?", "De Airwallex-sandbox en het Alta-testnet, alleen met testgeld. Er gaat geen echt geld om."],
  ["Waar staan onze gegevens?", "In de EU: Purser Cloud bewaart de administratie en de documenten van een bedrijf in één database onder EU-jurisdictie. Wat nog niet aan een regio vastligt, staat op /trust en /privacy (Engels)."],
  ["Is Purser post-quantum?", "Deels. Een goedkeuring draagt twee handtekeningen over dezelfde exacte voorwaarden: die van de passkey, nog een klassieke, en een ML-DSA-87-handtekening (FIPS 204) met een sleutel die de passkey ontgrendelt. Purser Cloud eist beide vanaf de eerste sleutel van dat type bij een bedrijf. Een apparaat dat er geen kan maken, tekent met alleen de passkey, en Purser zegt dat erbij. Checkpoints van het auditlog worden ondertekend met Ed25519 en ML-DSA-65."],
];

const CSS = `${KIT_CSS}
main.sk.pr-nl { padding-bottom: 72px; }
.nl-sec { margin-top: 56px; }
/* A long Dutch word breaks on a narrow phone; it does not widen the page. */
.nl-sec h2 { min-width: 0; overflow-wrap: anywhere; hyphens: auto; }
.pr-nl > .wrap > .nl-sec:first-child { margin-top: 8px; }
.nl-steps { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px; margin: 0; padding: 0; list-style: none; }
.nl-steps > li { padding: 20px 22px; border-radius: 18px; }
.nl-steps h3 { display: flex; gap: 10px; align-items: center; margin: 0 0 8px; font-size: 16px; letter-spacing: -.01em; }
.nl-steps h3 .i { color: var(--muted); flex: none; }
.nl-steps p, .nl-p { margin: 0; line-height: 1.55; font-size: 16px; }
.nl-p + .nl-p { margin-top: 10px; }
.nl-card { padding: 20px 22px; border-radius: 18px; }
.nl-faq { margin: 0; padding: 0; list-style: none; display: grid; gap: 10px; }
.nl-faq > li { padding: 18px 22px; border-radius: 18px; }
.nl-faq h3 { margin: 0 0 6px; font-size: 16px; }
.nl-faq p { margin: 0; color: var(--muted); line-height: 1.6; }
.nl-links { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.nl-links li { display: flex; gap: 12px; align-items: center; padding: 14px 16px; border-radius: 14px; }
.nl-links .i { color: var(--muted); flex: none; }
.nl-honest { margin-top: 24px; color: var(--muted); font-size: 14px; }
`;

const DATE = (iso: string) => new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(iso));

export function nlPage(): string {
  const a = AWARDS;
  const hero = heroHtml({ h1: NL_H1, lead: NL_LEAD,
    actions: [{ href: "/try/full", label: "Probeer het met testgeld", primary: true, icon: "play" }, { href: "/business#pilot", label: "Vraag een pilot aan", icon: "rocket" }] });
  const links: [string, string, string][] = [
    ["file-text", "/answers/leverancier-nieuw-rekeningnummer", "Een leverancier heeft een nieuw rekeningnummer: wat doe je?"],
    ["file-text", "/answers/dubbele-factuur-voorkomen", "Dubbele factuur: hoe voorkom je dat je twee keer betaalt?"],
    ["file-text", "/answers/mag-ai-agent-facturen-betalen", "Mag een AI-agent facturen betalen voor mijn bedrijf?"],
    ["file-text", ANSWERS_NL_PATH, "Alle antwoorden, elk met de bron"],
    ["globe", "/nl/over-ons", "Over ons: wie Purser maakt, en waarom"],
    ["play", "/try/full", "Probeer Purser zelf: een testbedrijf, testgeld, geen account nodig (Engels)"],
    ["play", "/watch", "Bekijk de demovideo (Engels)"],
    ["file-check", "/proof", "Het bewijs: elk cijfer met het bestand waar het uit komt (Engels)"],
    ["lock", "/privacy", "Privacy: gebouwd in Nederland, met de AVG als uitgangspunt (Engels)"],
    ["shield-check", "/trust", "Vragen over privacy en beveiliging, met antwoord (Engels)"],
    ["agent", "/for-agents", "Voor AI-assistenten en inkoopagents (Engels)"],
    ["globe", "/home", "Purser in English"],
  ];
  const body = `<main class="sk pr-nl"><div class="wrap">${hero}
<section class="nl-sec" aria-labelledby="nl-what">${headHtml("AI-agents voor je inkoopfacturen", "", "nl-what")}
<div class="sk-card nl-card"><p class="nl-p">${esc(NL_WHAT)}</p>
<p class="nl-p">${esc("Purser is voor bedrijven die hun crediteurenadministratie willen laten doen door AI-agents, zonder de controle over het geld kwijt te raken. De agents lezen facturen en stellen betalingen voor; binnen de limieten die de CFO instelt gaat een betaling door zonder handtekening, daarboven pas als de CFO heeft getekend.")}</p>
<p class="nl-p">${esc(NL_DISAMBIGUATION)}</p></div></section>
<section class="nl-sec" aria-labelledby="nl-how">${headHtml("Van factuur tot betaling", "", "nl-how")}
<ul class="nl-steps">${NL_STEPS.map((s) => `<li class="sk-card"><h3><span class="i">${icon(s.icon, 18)}</span>${esc(s.title)}</h3><p>${esc(s.line)}</p></li>`).join("")}</ul></section>
<section class="nl-sec" aria-labelledby="nl-awards">${headHtml(`${a.awards.length} prijzen op de ${a.event}`, "", "nl-awards")}
<div class="sk-card nl-card"><p class="nl-p">${esc(`${a.awards.join(", ")}: samen $ ${a.prize_usd.toLocaleString("nl-NL")}, het meeste prijzengeld van de ${a.winning_teams} winnende teams. Bekendgemaakt door Airwallex op ${DATE(a.source.published)}; de jury kwam van ${a.judges_from.map((j) => (j === "Alta" ? ALTA_FIRST_NL : j)).join(", ")}.`)}</p>
<p class="nl-p"><a href="${NL_PRESS_PATH}">${esc("Pers en feiten")}</a> · <a href="${esc(a.source.url)}">${esc("De bekendmaking van Airwallex")}</a></p></div></section>
<section class="nl-sec" aria-labelledby="nl-pilot">${headHtml("Een gratis pilot van 30 dagen", "", "nl-pilot")}
<div class="sk-card nl-card"><p class="nl-p">${esc(`In de Airwallex-sandbox, met testgeld. Je stuurt je naam en zakelijk e-mailadres; binnen ${PILOT_REPLY_WORKING_DAYS} werkdagen antwoordt een persoon. Daarna stelt de CFO een passkey in. Boven de limiet beslist altijd een mens.`)}</p>
<p class="nl-p"><a class="btn primary" href="/business#pilot">${icon("rocket", 18)}${esc("Vraag een pilot aan")}</a></p></div></section>
<section class="nl-sec" aria-labelledby="nl-faq">${headHtml("Veelgestelde vragen", "", "nl-faq")}
<ul class="nl-faq">${NL_FAQ.map(([q, ans]) => `<li class="sk-card"><h3>${esc(q)}</h3><p>${esc(ans)}</p></li>`).join("")}</ul></section>
<section class="nl-sec" aria-labelledby="nl-more">${headHtml("Meer over Purser", "", "nl-more")}
<ul class="nl-links">${links.map(([i, href, label]) => `<li class="sk-card">${icon(i, 18)}<a href="${esc(href)}">${esc(label)}</a></li>`).join("")}</ul>
<p class="nl-honest">${esc(NL_TEST_MONEY)}</p></section>
</div></main>`;
  const faqLd = { "@context": "https://schema.org", "@type": "FAQPage", inLanguage: "nl", mainEntity: NL_FAQ.map(([q, ans]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: ans } })) };
  return page({
    title: "Purser in het Nederlands", path: NL_PATH, lang: "nl", footerSays: "Purser. Alleen sandbox en testgeld.", tab: null, css: CSS, body, 
    description: "AI-agents betalen leveranciersfacturen binnen de limieten van de CFO; daarboven tekent de CFO met Face ID voor precies die betaling. Alleen testgeld.",
    jsonLd: [{ "@context": "https://schema.org", "@type": "WebPage" }, faqLd],
    source: `Bron: src/redesign/nl.ts; de prijzen uit ${AWARDS_RECORD} (de bekendmaking van Airwallex).`,
    real: ["Deze pagina zegt in het Nederlands wat de Engelse pagina's en de vastgelegde testruns vandaag laten zien. Alleen testgeld; nog geen klanten."],
  });
}
