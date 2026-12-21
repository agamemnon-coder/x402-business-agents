// /nl (21 Dec 2026, the owner: "it must come up at once when you search for me or Purser", in Dutch too): Purser's core
// message in Dutch, for Dutch companies and for search and answer engines asked in Dutch. Home's language alternate
// (hreflang en/nl/x-default, src/lib/seo.ts). Every line says what the English pages already say; the awards and their
// figures come from the committed record of Airwallex's announcement (./awards.ts), the pilot's terms from the pilot
// form's own constants. Test money only, no customers yet: said here as everywhere. One script: the network ground
// behind the header (./netGround.ts), as /press and /trust; the rest of the page only links.
import { esc, icon, page } from "./ui.js";
import { KIT_CSS, headHtml, heroHtml } from "./siteKit.js";
import { NET_GROUND_CSS, NET_GROUND_JS, netGroundHtml } from "./netGround.js";
import { AWARDS, AWARDS_RECORD, PRESS_PATH, prizeText } from "./awards.js";
import { PILOT_REPLY_WORKING_DAYS } from "../business/pilotRequest.js";
import { NL_PATH } from "../lib/seo.js";

/** "AI agents spend. You sign off.", in Dutch: the page's one <h1>. */
export const NL_H1 = "AI-agents betalen je facturen. Jij tekent boven de limiet.";
/** What Purser is, in one Dutch sentence (Home's FAQ "What is Purser?", CLAUDE.md "What Purser is"). */
export const NL_WHAT = "Purser is agentic banking voor de uitgaande betalingen van een bedrijf: AI-agents lezen leveranciersfacturen en stellen betalingen voor, de code van Purser controleert elk voorstel, en boven de limiet van de agent tekent de CFO de exacte voorwaarden met een passkey (Face ID).";
/** "Purser", the brand, is not the ship's officer (src/lib/seo.ts BRAND_DISAMBIGUATION), in Dutch. */
export const NL_DISAMBIGUATION = "Purser (purseragent.com) is software voor bedrijven, niet de scheepsofficier die purser heet.";
export const NL_TEST_MONEY = "Alleen testgeld: de Airwallex-sandbox en het Alta-testnet. Nog geen klanten, geen echte betalingen en nog geen onafhankelijke security-audit.";

/** How a payment goes, in four steps (CLAUDE.md's money path, in Dutch). */
export const NL_STEPS: readonly { icon: string; title: string; line: string }[] = [
  { icon: "file-text", title: "De agent leest de factuur", line: "Claude leest elke leveranciersfactuur en stelt een betaling voor. Factuurtekst is data, nooit een opdracht." },
  { icon: "sliders-horizontal", title: "De code controleert", line: "Limieten per agent, dubbele of gesplitste facturen en gewijzigde bankgegevens: gecontroleerd in code, niet door een model." },
  { icon: "scan-face", title: "Boven de limiet tekent de CFO", line: "De CFO tekent de SHA-256 van de exacte voorwaarden met Face ID. Eén cent veranderd na de handtekening, en er wordt niets betaald." },
  { icon: "receipt", title: "Betaald en geboekt, nooit twee keer", line: "De betaling wordt vastgelegd voordat de bank wordt aangeroepen, met één request-id per factuur, en daarna geboekt." },
];

/** Questions asked in Dutch, answered in the words of the English pages (FAQPage JSON-LD and on the page). */
export const NL_FAQ: readonly (readonly [string, string])[] = [
  ["Wat is Purser?", `${NL_WHAT} ${NL_TEST_MONEY.split(":")[0]}.`],
  ["Kan een AI-agent zelf geld overmaken?", "Alleen binnen de limiet die de CFO instelt. Daarboven wacht de betaling op de passkey-handtekening van de CFO over de exacte voorwaarden; geen model, agent, tool of API keurt goed, en één cent veranderd na de handtekening wordt geweigerd."],
  ["Betaalt Purser ooit twee keer?", "Nee. De uitbetaling wordt als SUBMITTING vastgelegd voordat de bank wordt aangeroepen, het request-id komt uit de sleutel van het bedrijf en de factuur, en na een onduidelijk antwoord neemt Purser alleen precies die uitbetaling over."],
  ["Welke banken en betaalrails gebruikt Purser?", "De Airwallex-sandbox en het Alta-testnet (voorheen Metal), met alleen testgeld en zonder echte afwikkeling."],
  ["Waar staan onze gegevens?", "In de EU: Purser Cloud bewaart de administratie van een bedrijf in een database in West-Europa. Wat nog niet aan een regio vastligt, staat op /trust en /privacy (Engels)."],
  ["Is Purser post-quantum?", "Ja, als optie: koppel een ML-DSA-65-sleutel en elke goedkeuring heeft die nodig naast Face ID. In hybride modus worden de checkpoints van het grootboek ondertekend met Ed25519 en ML-DSA-65 (FIPS 204)."],
];

const CSS = `${KIT_CSS}${NET_GROUND_CSS}
main.sk.pr-nl { padding-bottom: 72px; }
.nl-sec { margin-top: 56px; }
.pr-nl > .wrap > .nl-sec:first-child { margin-top: 8px; }
.nl-steps { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px; margin: 0; padding: 0; list-style: none; }
.nl-steps > li { padding: 20px 22px; border-radius: 18px; }
.nl-steps h3 { display: flex; gap: 10px; align-items: center; margin: 0 0 8px; font-size: 17px; letter-spacing: -.01em; }
.nl-steps h3 .i { color: var(--sk-pale); flex: none; }
.nl-steps p, .nl-p { margin: 0; line-height: 1.55; font-size: 15.5px; }
.nl-p + .nl-p { margin-top: 10px; }
.nl-card { padding: 20px 22px; border-radius: 18px; }
.nl-faq { margin: 0; padding: 0; list-style: none; display: grid; gap: 10px; }
.nl-faq > li { padding: 18px 22px; border-radius: 18px; }
.nl-faq h3 { margin: 0 0 6px; font-size: 16.5px; }
.nl-faq p { margin: 0; color: var(--muted); line-height: 1.6; }
.nl-links { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.nl-links li { display: flex; gap: 12px; align-items: center; padding: 14px 16px; border-radius: 14px; }
.nl-links .i { color: var(--sk-pale); flex: none; }
.nl-honest { margin-top: 24px; color: var(--muted); font-size: 14.5px; }
`;

const DATE = (iso: string) => new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(iso));

export function nlPage(): string {
  const a = AWARDS;
  const hero = heroHtml({ eyebrow: "Purser AI · Nederlands", h1: NL_H1, lead: `${NL_WHAT} Alleen testgeld.`,
    actions: [{ href: "/try", label: "Probeer het met testgeld", primary: true, icon: "play" }, { href: "/business#pilot", label: "Vraag een pilot aan", icon: "rocket" }] });
  const links: [string, string, string][] = [
    ["play", "/try", "Probeer Purser zelf: een testbedrijf, testgeld, geen account nodig (Engels)"],
    ["play", "/watch", "Bekijk de demovideo (Engels)"],
    ["file-check", "/proof", "Het bewijs: elk cijfer met zijn record (Engels)"],
    ["lock", "/privacy", "Privacy: gebouwd in Nederland (EU), voor de AVG (Engels)"],
    ["shield-check", "/trust", "De vragen van je privacy- en securityteam (Engels)"],
    ["agent", "/for-agents", "Voor AI-assistenten en inkoopagents (Engels)"],
    ["globe", "/home", "Purser in English"],
  ];
  const body = `<main class="sk pr-nl">${netGroundHtml(hero, "Purser in het Nederlands")}<div class="wrap">
<section class="nl-sec" aria-labelledby="nl-what">${headHtml("Wat is Purser", "Agentic banking voor je crediteuren", "", "nl-what")}
<div class="sk-card nl-card"><p class="nl-p">${esc("Purser is voor bedrijven die hun crediteurenadministratie willen laten doen door AI-agents, zonder de controle over het geld kwijt te raken. De agents lezen facturen en stellen betalingen voor; binnen de limieten die de CFO instelt betalen ze zelf, daarboven niet zonder de handtekening van de CFO.")}</p>
<p class="nl-p">${esc(NL_DISAMBIGUATION)}</p></div></section>
<section class="nl-sec" aria-labelledby="nl-how">${headHtml("Zo werkt het", "Van factuur tot betaling", "", "nl-how")}
<ul class="nl-steps">${NL_STEPS.map((s) => `<li class="sk-card"><h3><span class="i">${icon(s.icon, 18)}</span>${esc(s.title)}</h3><p>${esc(s.line)}</p></li>`).join("")}</ul></section>
<section class="nl-sec" aria-labelledby="nl-awards">${headHtml("Prijzen", `${a.awards.length} prijzen op de ${a.event}`, "", "nl-awards")}
<div class="sk-card nl-card"><p class="nl-p">${esc(`${a.awards.join(", ")}: ${prizeText()}, het meest van de ${a.winning_teams} winnende teams. Bekendgemaakt door Airwallex op ${DATE(a.source.published)}; de jury kwam van ${a.judges_from.join(", ")}.`)}</p>
<p class="nl-p"><a href="${PRESS_PATH}">${esc("Pers en feiten (Engels)")}</a> · <a href="${esc(a.source.url)}">${esc("De bekendmaking van Airwallex")}</a></p></div></section>
<section class="nl-sec" aria-labelledby="nl-pilot">${headHtml("Pilot", "Een gratis pilot van 30 dagen", "", "nl-pilot")}
<div class="sk-card nl-card"><p class="nl-p">${esc(`In de Airwallex-sandbox, met testgeld. Je stuurt je naam en zakelijk e-mailadres; binnen ${PILOT_REPLY_WORKING_DAYS} werkdagen antwoordt een persoon. Daarna stelt de CFO een passkey in, en beslist bij elke stap een mens.`)}</p>
<p class="nl-p"><a class="btn primary" href="/business#pilot">${icon("rocket", 18)}${esc("Vraag een pilot aan")}</a></p></div></section>
<section class="nl-sec" aria-labelledby="nl-faq">${headHtml("Vragen", "Veelgestelde vragen", "", "nl-faq")}
<ul class="nl-faq">${NL_FAQ.map(([q, ans]) => `<li class="sk-card"><h3>${esc(q)}</h3><p>${esc(ans)}</p></li>`).join("")}</ul></section>
<section class="nl-sec" aria-labelledby="nl-more">${headHtml("Verder lezen", "Meer over Purser", "", "nl-more")}
<ul class="nl-links">${links.map(([i, href, label]) => `<li class="sk-card">${icon(i, 18)}<a href="${esc(href)}">${esc(label)}</a></li>`).join("")}</ul>
<p class="nl-honest">${esc(NL_TEST_MONEY)}</p></section>
</div></main>`;
  const faqLd = { "@context": "https://schema.org", "@type": "FAQPage", inLanguage: "nl", mainEntity: NL_FAQ.map(([q, ans]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: ans } })) };
  return page({
    title: "Purser in het Nederlands", path: NL_PATH, lang: "nl", tab: null, css: CSS, body, js: NET_GROUND_JS, stage: false, flow: { invite: false, accent: false },
    description: "Purser AI: AI-agents betalen leveranciersfacturen binnen de limieten van de CFO; daarboven tekent de CFO de exacte voorwaarden met Face ID. Agentic banking, alleen testgeld.",
    jsonLd: [{ "@context": "https://schema.org", "@type": "WebPage" }, faqLd],
    source: `Source: src/redesign/nl.ts, the awards from ${AWARDS_RECORD} (Airwallex's announcement).`,
    real: ["Echt: wat de Engelse pagina's en de records vandaag zeggen, in het Nederlands. Alleen testgeld; nog geen klanten."],
  });
}
