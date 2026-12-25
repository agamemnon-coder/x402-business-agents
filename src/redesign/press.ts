// /press (15 Dec 2026, the owner: "build the 3× winner line and /press"): everything a journalist needs on one page,
// in the site kit's look. The award, its figures and the quotes come from the committed record of Airwallex's
// announcement (./awards.ts, docs/evidence/airwallex-hackathon-2026.json); the honesty line says test money and no
// customers, as the rest of the site does.
// 24 Dec 2026: enough to write from without a call, in English and in Dutch (/nl/pers): two texts to copy, what got past
// Purser in its own fraud test (docs/evals/series.json), what Purser is not, six hard questions and four pictures. The
// founder is named on /press alone.
import { fileURLToPath } from "node:url";
import { readSeries } from "../evals/series.js";
import { REPO_BLOB } from "./metalStory.js";
import { esc, icon, page } from "./ui.js";
import { KIT_CSS, headHtml, heroHtml } from "./siteKit.js";
import { AWARDS, AWARDS_RECORD, LEAD_QUOTE, PRESS_PATH, prizeText } from "./awards.js";
import { SITE_URL } from "../ui/siteUrl.js";

/** Where the press writes: an address on Purser's own domain, routed to the founder (Cloudflare Email Routing). */
export const PRESS_EMAIL = "press@purseragent.com";
const REPO = "https://github.com/agamemnon-coder/x402-business-agents";
/** Who built Purser, as the page's facts say it (the only page that names a person). */
export const BUILT_BY = { name: "Max Geurtsen", line: "an International Business student at Rotterdam Business School, the Netherlands", school: "Rotterdam Business School" } as const;

/**
 * /press's own JSON-LD (21 Dec 2026, search: the founder and the awards findable): the person who built Purser, as the
 * facts below name him, and the awards, each tied to Airwallex's announcement (the committed record's source). The site's
 * shared nodes (src/redesign/seoHead.ts) take the founder and the awards into Purser's Organization on this page only.
 */
export function pressJsonLd(site = SITE_URL): Record<string, unknown>[] {
  const a = AWARDS, founder = `${site}${PRESS_PATH}#founder`, year = a.source.published.slice(0, 4);
  return [
    { "@context": "https://schema.org", "@type": "Organization", founder: { "@id": founder }, award: a.awards.map((x) => `${x}, ${a.event} ${year}`),
      subjectOf: { "@type": "BlogPosting", headline: a.source.title, url: a.source.url, datePublished: a.source.published, publisher: { "@type": "Organization", name: "Airwallex" } } },
    { "@context": "https://schema.org", "@type": "Person", "@id": founder, name: BUILT_BY.name, description: `Built Purser; ${BUILT_BY.line}.`,
      affiliation: { "@type": "EducationalOrganization", name: BUILT_BY.school }, worksFor: { "@id": `${site}/#organization` } },
  ];
}

const S = readSeries(fileURLToPath(new URL("../..", import.meta.url))).totals;
type Lang = "en" | "nl";
type Row = readonly [title: string, text: string, link?: readonly [href: string, label: string]];
export const NL_PRESS_PATH = "/nl/pers";
const num = (x: number, lang: Lang) => x.toLocaleString(lang === "en" ? "en-US" : "nl-NL");
const prize = (lang: Lang) => (lang === "en" ? prizeText() : `$\u00a0${num(AWARDS.prize_usd, "nl")}`);
const date = (lang: Lang) => new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "nl-NL", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(AWARDS.source.published));

/** Pictures in the repository (docs/assets), each with "test money" in it; the page shows a small copy of each. The fourth is /bank-check after "Change one cent": a refusal before anything was paid. */
export const PRESS_PICTURES: readonly { file: string; thumb: string; en: string; nl: string }[] = [
  { file: "docs/assets/cloud/console-overview-1440.png", thumb: "press-portal.webp", en: "The portal of a demo company", nl: "Het portaal van een demobedrijf" },
  { file: "docs/assets/cloud/console-invoice-detail-1440.png", thumb: "press-invoice.webp", en: "An invoice that waits for Face ID", nl: "Een factuur die op Face ID wacht" },
  { file: "docs/assets/try/steps/2-3-approve-1440-after.png", thumb: "press-sign.webp", en: "The exact terms, before the signature", nl: "De precieze voorwaarden, vóór de handtekening" },
  { file: "docs/assets/press/refused-1440.webp", thumb: "press-refused.webp", en: "One cent changed after the signature: refused", nl: "Eén cent veranderd na de handtekening: geweigerd" },
];

interface Copy { short: string; long: string; not: readonly Row[]; hard: readonly Row[]; w: Record<"use" | "words50" | "words150" | "copy" | "copied" | "tested" | "testedLine" | "testedLink" | "not" | "hard" | "pictures" | "picturesLine" | "said" | "links" | "announcement" | "other" | "title" | "description", string>; h1: string; lead: string; facts: (readonly [string, string])[]; links: readonly (readonly [string, string, string])[] }
const A = AWARDS;
export const PRESS_COPY: Record<Lang, Copy> = {
  en: {
    h1: `Purser won ${A.awards.length} awards at the ${A.event}.`,
    lead: `${A.awards.join(", ")}: ${prize("en")}, the most of the ${A.winning_teams} winning teams.`,
    facts: [
      ["Awards", A.awards.join(", ")],
      ["Prize", `${prize("en")} across ${A.awards.length} of the ${A.award_categories} award categories, the most of the ${A.winning_teams} winning teams`],
      ["Event", `${A.event}, announced by Airwallex on ${date("en")}; ${A.build_phase_teams} teams built in its final phase`],
      ["Judges", `From ${A.judges_from.join(", ")}`],
      ["What Purser does", "AI agents pay a company's supplier invoices within the CFO's limits; above a limit, the CFO signs the exact terms with Face ID, and one cent changed afterwards means nothing is paid"],
      ["Who", `Built by ${BUILT_BY.name}, ${BUILT_BY.line}`],
    ],
    short: `Purser lets AI agents pay a company's supplier invoices. Fixed rules check every payment. Above a limit, the CFO signs the exact amount with Face ID. It won ${A.awards.length} awards at an Airwallex hackathon, was built by one student, runs on test money and has no customers yet.`,
    long: `Purser lets AI agents pay a company's supplier invoices. The AI reads an invoice and proposes a payment. Fixed rules, not the AI, decide whether it may go out. Above a limit, the CFO signs the exact amount and account with Face ID. If one cent changes after that, nothing is paid.
One student in Rotterdam built it. In December 2026 it won ${A.awards.length} awards and ${prize("en")} at the ${A.event}, the most of the ${A.winning_teams} winning teams.
Purser also publishes what goes wrong. In its own test with ${num(S.cases, "en")} made-up invoices, ${S.wrong} got past its rules when a person should have looked first. A payer without rules let ${num(S.wrong_no_rules, "en")} through. None of the ${S.wrong} went to an account that was not on file.
Purser runs on test money and has no customers yet. Companies can try it in a free 30-day pilot.`,
    not: [
      ["Not a bank", "Purser has no licence and keeps no money of others."],
      ["Not in use with real money", "Everything runs on test money. There are no customers yet."],
      ["Not checked from outside", "Nobody outside Purser has audited it. The tests are its own."],
      ["Not a team", "One person built it. AI drafts much of the code."],
      ["Not a product of Airwallex, Alta or Visa", "An award is not an approval."],
    ],
    hard: [
      ["Does anyone use it?", "Not with real money. The first pilots, 30 days with test money, are open now."],
      ["What is a hackathon award worth?", `It is an award for a prototype. ${A.build_phase_teams} teams built in the final phase and ${A.winning_teams} won. The judges looked at the code and the test runs. Nobody tested Purser at work in a real company.`],
      ["Can the AI be fooled?", `Yes. That is why fixed rules check every payment. They miss things too: ${S.wrong} of ${num(S.cases, "en")} made-up invoices got through in the first runs.`, ["/fraud-test", "Every trick that worked"]],
      ["Can it pay without a person?", "Yes, up to the limit the CFO sets. Above it, nothing is paid until the CFO signs that exact payment."],
      ["Who checked the security?", "Nobody from outside. The code is public, so anyone can look. The attacks in it are Purser's own.", ["/security", "What was tested"]],
      ["Would you trust one student with a company's money?", "Not today, and nobody has to: there is no real money in it. What must be done first is on a public list, with what is still open.", [`${REPO_BLOB}docs/go-live.md`, "The list"]],
    ],
    links: [
      ["external-link", A.source.url, "Airwallex's announcement of the winners"],
      ["play", `${SITE_URL}/try/full`, "Try Purser yourself, with test money"],
      ["file-check", `${SITE_URL}/proof`, "The proof: every figure with its record"],
      ["database", REPO, "The code, open on GitHub"],
      ["feather", `${REPO}/tree/main/docs/assets/brand`, "Logo and brand files"],
    ],
    w: { use: "Text you can use", words50: "50 words", words150: "150 words", copy: "Copy", copied: "Copied", tested: `${S.wrong} got through`, testedLine: `Purser was tested on ${num(S.cases, "en")} made-up invoices. ${S.wrong} were paid when a person should have looked first. Without rules it was ${num(S.wrong_no_rules, "en")}. None of the ${S.wrong} went to an account that was not on file.`, testedLink: "The fraud test, with every mistake", not: "What Purser is not", hard: "Six hard questions", pictures: "Pictures", picturesLine: "All four say “test money”. The first three are from November 2026; the look has changed since. The fourth is /bank-check, December 2026.", said: "In the announcement", links: "Links and files", announcement: "The announcement", other: "Nederlands", title: "Press", description: `Purser won ${A.awards.join(", ")} at the ${A.event} (${prize("en")}). Texts to copy, what Purser is not, hard questions, pictures and the press contact.` },
  },
  nl: {
    h1: `Purser won ${A.awards.length} prijzen op de ${A.event}.`,
    lead: `${A.awards.join(", ")}: ${prize("nl")}, het meeste van de ${A.winning_teams} winnende teams.`,
    facts: [
      ["Prijzen", A.awards.join(", ")],
      ["Prijzengeld", `${prize("nl")} in ${A.awards.length} van de ${A.award_categories} categorieën, het meeste van de ${A.winning_teams} winnende teams`],
      ["Wedstrijd", `${A.event}, bekendgemaakt door Airwallex op ${date("nl")}; ${A.build_phase_teams} teams bouwden mee in de laatste fase`],
      ["Jury", `Van ${A.judges_from.join(", ")}`],
      ["Wat Purser doet", "AI-agents betalen de leveranciersfacturen van een bedrijf binnen de limiet van de CFO. Daarboven tekent de CFO met Face ID voor precies die betaling. Verandert er daarna één cent, dan wordt er niets betaald"],
      ["Wie", "Gebouwd door één student International Business aan de Rotterdam Business School. De naam staat op de Engelse perspagina"],
    ],
    short: `Purser laat AI-agents de leveranciersfacturen van een bedrijf betalen. Vaste regels controleren elke betaling. Boven een limiet tekent de CFO met Face ID voor het precieze bedrag. Eén student bouwde het en won ${A.awards.length} prijzen op een hackathon van Airwallex. Het draait op testgeld en heeft nog geen klanten.`,
    long: `Purser laat AI-agents de leveranciersfacturen van een bedrijf betalen. De AI leest een factuur en stelt een betaling voor. Vaste regels, niet de AI, bepalen of die door mag. Boven een limiet tekent de CFO met Face ID voor het precieze bedrag en de rekening. Verandert er daarna één cent, dan wordt er niets betaald.
Eén student in Rotterdam bouwde het. In december 2026 won Purser ${A.awards.length} prijzen en ${prize("nl")} op de ${A.event}, het meeste van de ${A.winning_teams} winnende teams.
Purser laat ook zien wat misgaat. In een eigen test met ${num(S.cases, "nl")} verzonnen facturen kwamen er ${S.wrong} door de regels waar eerst een mens naar had moeten kijken. Zonder regels waren het er ${num(S.wrong_no_rules, "nl")}. Geen van de ${S.wrong} ging naar een onbekende rekening.
Purser draait op testgeld en heeft nog geen klanten. Bedrijven kunnen het 30 dagen gratis proberen.`,
    not: [
      ["Geen bank", "Purser heeft geen vergunning en geen geld van anderen in beheer."],
      ["Niet in gebruik met echt geld", "Alles draait op testgeld. Er zijn nog geen klanten."],
      ["Niet van buitenaf gecontroleerd", "Er heeft nog niemand van buiten naar de beveiliging gekeken. De tests zijn van Purser zelf."],
      ["Geen team", "Eén persoon heeft het gebouwd. AI maakt van veel code de eerste versie."],
      ["Geen product van Airwallex, Alta of Visa", "Een prijs is geen goedkeuring."],
    ],
    hard: [
      ["Gebruikt iemand het?", "Niet met echt geld. De eerste pilots, 30 dagen met testgeld, zijn nu open."],
      ["Wat is een prijs op een hackathon waard?", `Het is een prijs voor een prototype. In de laatste fase bouwden ${A.build_phase_teams} teams, ${A.winning_teams} wonnen er. De jury keek naar de code en de testruns. Niemand heeft Purser in een echt bedrijf aan het werk gezien.`],
      ["Is de AI voor de gek te houden?", `Ja. Daarom controleren vaste regels elke betaling. Ook die missen dingen: ${S.wrong} van de ${num(S.cases, "nl")} verzonnen facturen kwamen er de eerste keer door.`, ["/fraud-test", "Elke truc die werkte (Engels)"]],
      ["Kan Purser betalen zonder dat er een mens aan te pas komt?", "Ja, tot de limiet die de CFO instelt. Daarboven wordt er niets betaald tot de CFO voor precies die betaling tekent."],
      ["Wie heeft de beveiliging gecontroleerd?", "Niemand van buiten. De code is openbaar, dus iedereen kan kijken. De aanvallen erin zijn van Purser zelf.", ["/security", "Wat er is getest (Engels)"]],
      ["Zou je één student het geld van een bedrijf toevertrouwen?", "Nu nog niet, en dat hoeft ook niet: er gaat geen echt geld doorheen. Wat er eerst moet gebeuren, staat op een openbare lijst, ook wat nog open is.", [`${REPO_BLOB}docs/go-live.md`, "De lijst (Engels)"]],
    ],
    links: [
      ["external-link", A.source.url, "De bekendmaking van Airwallex (Engels)"],
      ["play", `${SITE_URL}/try/full`, "Probeer Purser zelf, met testgeld"],
      ["file-check", `${SITE_URL}/proof`, "Het bewijs: elk cijfer met zijn bron (Engels)"],
      ["database", REPO, "De code, openbaar op GitHub"],
      ["feather", `${REPO}/tree/main/docs/assets/brand`, "Logo en beeldmerk"],
    ],
    w: { use: "Tekst om te gebruiken", words50: "50 woorden", words150: "150 woorden", copy: "Kopieer", copied: "Gekopieerd", tested: `${S.wrong} kwamen erdoor`, testedLine: `Purser is getest met ${num(S.cases, "nl")} verzonnen facturen. ${S.wrong} werden betaald terwijl er eerst een mens naar had moeten kijken. Zonder regels waren het er ${num(S.wrong_no_rules, "nl")}. Geen van de ${S.wrong} ging naar een rekening die nog niet bekend was.`, testedLink: "De fraudetest, met elke fout (Engels)", not: "Wat Purser niet is", hard: "Zes lastige vragen", pictures: "Beeld", picturesLine: "Op alle vier staat ‘test money’. De eerste drie zijn van november 2026; de vormgeving is sindsdien veranderd. De vierde is van december 2026 en toont /bank-check.", said: "Uit de bekendmaking", links: "Links en bestanden", announcement: "De bekendmaking", other: "English", title: "Pers", description: `Purser won ${A.awards.join(", ")} op de ${A.event}. Teksten om over te nemen, wat Purser niet is, lastige vragen, beeld en het persadres.` },
  },
};

const CSS = `${KIT_CSS}
main.sk.pr-press { padding-bottom: 72px; }
.pp-sec { margin-top: clamp(56px, 7vw, 96px); } .pp-sec > .sk-head { margin-bottom: 24px; }
.pr-press > .wrap > .pp-sec:first-of-type { margin-top: 8px; }
.pp-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: 0 32px; margin: 0; }
.pp-facts > div { padding: 18px 0; border-top: 1px solid var(--line); }
.pp-facts dt { font-weight: 640; font-size: 17px; margin: 0 0 4px; } .pp-facts dd { margin: 0; font-size: 17px; line-height: 1.5; }
.pp-texts { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.7fr); gap: 16px; align-items: start; }
.pp-text { padding: clamp(18px, 2.2vw, 28px); border: 1px solid var(--line); border-radius: 12px; background: var(--card); min-width: 0; }
.pp-text > div:first-child { display: flex; align-items: center; justify-content: space-between; min-height: 44px; margin: 0 0 8px; } .pp-text h3 { margin: 0; font-size: 17px; }
.pp-text p { margin: 0; font-size: 17px; line-height: 1.55; } .pp-text p + p { margin-top: 12px; }
.pp-test p { margin: 0 0 20px; max-width: 34em; font-size: clamp(20px, 2vw, 24px); line-height: 1.45; }
.pp-rows { margin: 0; } .pp-rows > div { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr); gap: 6px 32px; padding: 20px 0; border-top: 1px solid var(--line); }
.pp-rows dt { font-weight: 660; font-size: 19px; line-height: 1.35; } .pp-rows dd { margin: 0; font-size: 17px; line-height: 1.55; } .pp-rows dd a { display: block; width: fit-content; padding: 10px 0 0; }
.pp-pics { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px 16px; } .pp-pics a { display: block; } .pp-pics img { display: block; width: 100%; height: auto; border: 1px solid var(--line); border-radius: 12px; margin: 0 0 10px; }
.pp-quote { margin: 0; padding: 20px 0; border-top: 1px solid var(--line); } .pp-quote p { margin: 0 0 8px; font-size: 19px; line-height: 1.5; max-width: 42em; } .pp-quote footer { color: var(--muted); font-size: 16px; }
.pp-list { list-style: none; margin: 0; padding: 0; } .pp-list li { display: flex; gap: 12px; align-items: center; min-height: 56px; border-top: 1px solid var(--line); } .pp-list .i { color: var(--muted); flex: none; }
@media (max-width: 820px) { .pp-texts, .pp-rows > div { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 560px) { .pp-pics { grid-template-columns: minmax(0, 1fr); } }
`;

/** The copy buttons: hidden until the browser has a clipboard; each copies the text under it. */
const JS = `
(function () {
  "use strict";
  if (!navigator.clipboard) return;
  Array.prototype.forEach.call(document.querySelectorAll("[data-copy-of]"), function (b) {
    var said = b.textContent;
    b.hidden = false;
    b.addEventListener("click", function () {
      var ps = document.getElementById(b.getAttribute("data-copy-of")).querySelectorAll("p");
      navigator.clipboard.writeText(Array.prototype.map.call(ps, function (p) { return p.textContent; }).join("\\n\\n")).then(function () { b.textContent = b.getAttribute("data-done"); setTimeout(function () { b.textContent = said; }, 2000); }, function () {});
    });
  });
})();`;

const rowsHtml = (rows: readonly Row[]) => `<dl class="pp-rows">${rows.map(([t, d, l]) => `<div><dt>${esc(t)}</dt><dd>${esc(d)}${l ? `<a href="${esc(l[0])}">${esc(l[1])}</a>` : ""}</dd></div>`).join("")}</dl>`;

export function pressPage(lang: Lang = "en"): string {
  const a = AWARDS, c = PRESS_COPY[lang], w = c.w, en = lang === "en", other = en ? { href: NL_PRESS_PATH, lang: "nl" } : { href: PRESS_PATH, lang: "en" };
  const quotes = [LEAD_QUOTE, ...a.quotes.filter((q) => q.startsWith("Purser,") || q.startsWith("Purser used"))];
  const hero = heroHtml({ h1: c.h1, lead: c.lead, actions: [{ href: `mailto:${PRESS_EMAIL}`, label: PRESS_EMAIL, primary: true, icon: "mail" }, { href: a.source.url, label: w.announcement, icon: "external-link" }, { href: other.href, label: w.other, icon: "globe" }] })
    .replace(`href="${other.href}"`, `href="${other.href}" hreflang="${other.lang}" lang="${other.lang}"`);
  const sec = (id: string, title: string, sub: string, inner: string, cls = "") => `<section class="pp-sec${cls}" aria-labelledby="${id}">${headHtml(title, sub, id)}\n${inner}</section>`;
  const text = (id: string, title: string, t: string) => `<div class="pp-text" id="${id}"><div><h3>${esc(title)}</h3><button type="button" class="btn" data-copy-of="${id}" data-done="${esc(w.copied)}" hidden>${esc(w.copy)}</button></div>${t.split("\n").map((p) => `<p>${esc(p)}</p>`).join("")}</div>`;
  const body = `<main id="main" class="sk pr-press"><div class="wrap">${hero}
${sec("pp-facts", en ? "In short" : "In het kort", "", `<dl class="pp-facts">${c.facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`)}
${sec("pp-use", w.use, "", `<div class="pp-texts">${text("pp-50", w.words50, c.short)}${text("pp-150", w.words150, c.long)}</div>`)}
${sec("pp-test", w.tested, "", `<p>${esc(w.testedLine)}</p><a class="btn" href="/fraud-test">${esc(w.testedLink)}</a>`, " pp-test")}
${sec("pp-not", w.not, "", rowsHtml(c.not))}
${sec("pp-hard", w.hard, "", rowsHtml(c.hard))}
${sec("pp-pics", w.pictures, w.picturesLine, `<ul class="pp-pics">${PRESS_PICTURES.map((p) => `<li><a href="${esc(REPO_BLOB + p.file)}"><img src="/assets/${esc(p.thumb)}" width="960" height="600" loading="lazy" alt="">${esc(p[lang])}</a></li>`).join("")}</ul>`)}
${sec("pp-said", w.said, "", quotes.map((q) => `<blockquote class="pp-quote" cite="${esc(a.source.url)}"${en ? "" : ' lang="en"'}><p>${esc(q)}</p><footer>${esc(a.source.author)}</footer></blockquote>`).join("\n"))}
${sec("pp-links", w.links, "", `<ul class="pp-list">${c.links.map(([i, href, label]) => `<li>${icon(i, 18)}<a href="${esc(href)}">${esc(label)}</a></li>`).join("")}</ul>`)}
</div></main>`;
  const html = page({
    title: w.title, path: en ? PRESS_PATH : NL_PRESS_PATH, lang, tab: null, css: CSS, body, js: JS, jsonLd: [{ "@context": "https://schema.org", "@type": "WebPage" }, ...(en ? pressJsonLd() : [])],
    description: w.description,
    source: `Source: ${AWARDS_RECORD} (Airwallex's announcement, quoted), docs/evals/series.json, src/redesign/press.ts.`,
    real: [en ? "Real: the awards and figures as Airwallex announced them on 15 December 2026. Test money only; no customers yet." : "Echt: de prijzen en cijfers zoals Airwallex ze op 15 december 2026 bekendmaakte. Alleen testgeld; nog geen klanten."],
  });
  // /nl/pers is one level down: the page's own relative links and assets made absolute, as /nl/voorwaarden's are (legal.ts).
  return en ? html : html.replace(/(href|src)="(?!https?:|#|\/|data:|mailto:)/g, '$1="/').replace(/url\(assets\//g, "url(/assets/");
}
