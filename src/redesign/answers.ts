// /answers, /nl/antwoorden and /answers/<slug> (21 Dec 2026, the owner: be the source people and AI assistants cite for agentic accounts
// payable). Short answers to the questions people and AI assistants ask, each written in docs/growth/answers/<slug>.md
// with every claim linked to the code or a committed record, and shown here as written (the legal pages' Markdown
// reader, ./legalMarkdown.ts): the H1 is the question, the first paragraph the short answer, the rest the page. A file
// whose slug, language or shape is not what this list says is an error, so no page is built on a guess. Test money only.
// JSON-LD: an Article with the days the file itself names (24 Dec 2026): `published`, and `updated`, which a person changes
// only when the words change, never the day of a commit to this renderer. No FAQPage: one question and one written answer.
// A fact from outside carries its source and the day it was read (test/answer-pages.test.ts lists the sources allowed).

import { mdInline, mdToHtml } from "./legalMarkdown.js";
import { labelPill, PRODUCT_CSS, repoText } from "./productPage.js";
import { KIT_CSS, headHtml, heroHtml } from "./siteKit.js";
import { esc, page, webPageLd } from "./ui.js";
import { absoluteLinks } from "../ui/absoluteLinks.js";
import { OG_IMAGE } from "../ui/meta.js";
import { SITE_URL } from "../ui/siteUrl.js";
import { canonicalUrl } from "../lib/siteIndex.js";
import { ANSWERS, ANSWERS_NL_PATH, ANSWERS_PATH, ANSWER_PATHS, answerPath } from "../lib/answerPaths.js";

export { ANSWERS, ANSWERS_PATH, ANSWER_PATHS, answerPath };
export const ANSWERS_DIR = "docs/growth/answers";
export const answerDoc = (slug: string) => `${ANSWERS_DIR}/${slug}.md`;

export interface Answer { slug: string; lang: "en" | "nl"; /** The day it was first written and the day its words last changed, YYYY-MM-DD. */ published: string; updated: string; description: string; question: string; short: string; body: string }

/** One answer file: its front matter (slug, lang, published, updated, description), its H1 (the question), its short answer and the rest. */
export function parseAnswer(md: string): Answer {
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(md);
  if (!fm) throw new Error("an answer without front matter");
  const field = (k: string) => new RegExp(`^${k}:\\s*(.+)$`, "m").exec(fm[1]!)?.[1]?.trim() ?? "";
  const lang = field("lang");
  if (lang !== "en" && lang !== "nl") throw new Error(`an answer in "${lang}": en or nl`);
  const rest = md.slice(fm[0].length).replace(/^\s+/, "");
  const h1 = /^# (.+)\n/.exec(rest);
  if (!h1) throw new Error("an answer without its question as H1");
  const after = rest.slice(h1[0].length).replace(/^\s+/, "");
  const end = after.search(/\n\s*\n/);
  const first = (end < 0 ? after : after.slice(0, end)).replace(/\s*\n\s*/g, " ").trim();
  const short = /^\*\*(?:Short answer|Kort antwoord):\*\*\s*(.+)$/.exec(first)?.[1];
  if (!short) throw new Error("an answer must open with its short answer (**Short answer:** or **Kort antwoord:**)");
  const description = field("description");
  if (!description || description.length > 165) throw new Error("an answer needs a description of 1 to 165 characters");
  const published = field("published"), updated = field("updated");
  for (const d of [published, updated]) if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) throw new Error("an answer needs the days it was published and updated (YYYY-MM-DD)");
  if (updated < published) throw new Error("an answer cannot be updated before it was published");
  // The short answer stands alone as the page's lead: its first letter capitalised ("use x402 when…" → "Use x402 when…").
  return { slug: field("slug"), lang, published, updated, description, question: h1[1]!.trim(), short: short.charAt(0).toUpperCase() + short.slice(1), body: end < 0 ? "" : after.slice(end) };
}

const ANSWERS_CSS = `${PRODUCT_CSS}
${KIT_CSS}
main.sk.an { padding-bottom: 64px; }
.an-doc { padding: clamp(18px, 3vw, 36px); border-radius: 22px; display: grid; gap: 12px; min-width: 0; max-width: 860px; }
.an-doc h2 { margin: 18px 0 0; font-size: 24px; letter-spacing: -.02em; }
.an-doc h2:first-child { margin-top: 0; }
.an-doc h3 { margin: 10px 0 0; font-size: 18px; }
.an-doc p, .an-doc li { margin: 0; font-size: 16px; line-height: 1.6; overflow-wrap: anywhere; }
.an-doc ol, .an-doc ul { margin: 0; padding-left: 22px; display: grid; gap: 6px; }
.an-doc a.pf { display: inline; font-size: inherit; }
.an-doc code { font: 400 14px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow-wrap: anywhere; }
.an-doc .lg-tw { overflow-x: auto; min-width: 0; }
.an-doc .lg-t td, .an-doc .lg-t th { font-size: 14px; line-height: 1.45; vertical-align: top; }
.an-doc .lg-note { margin: 0; padding: 12px 16px; border-left: 1px solid var(--line); border-radius: 0 12px 12px 0; background: var(--raise); }
.an-doc .lg-pre { margin: 0; padding: 14px 16px; border-radius: 14px; background: var(--raise); border: 1px solid var(--line); overflow-x: auto; font: 400 14px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--muted); }
.an-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; max-width: 860px; }
.an-list li { padding: 16px 20px; border-radius: 18px; }
.an-list a { font-size: 18px; color: var(--text); text-decoration: none; }
.an-list a:hover { text-decoration: underline; }
.an-list p { margin: 6px 0 0; color: var(--muted); font-size: 16px; line-height: 1.5; }
.an-sec { margin-top: 40px; }
.an-sec > p a { display: inline-flex; align-items: center; min-height: 44px; }
/* A form to print (terugbelformulier-nieuw-rekeningnummer): a table with empty cells; on paper only the question and the form. */
.an-doc tr:has(td:empty) td { height: 46px; vertical-align: middle; font-size: 16px; } .an-doc tr:has(td:empty) td:first-child { width: 48%; }
@media (max-width: 560px) { main.sk.an .sk-hero h1 { font-size: min(44px, 10vw); } .an-doc tr:has(td:empty) td { height: auto; } .an-doc tr:has(td:empty) td:first-child { width: 100%; } .an-doc td:empty { min-height: 34px; } }
@media print { body:has(td:empty) :is(header.top, footer.foot, .an-sec, .sk-lead, .sk-note, .an-doc .lg-tw ~ *), body:has(td:empty) .an-doc h2:first-child { display: none; } body:has(td:empty) .an-doc { border: 0; padding: 0; background: none; } body:has(td:empty) .lg-t td { border: 1px solid #0b1c2c; padding: 8px 12px; } }
`;

/** The line under "What's real?" on every answer page. */
const REAL = ["Test money only: Purser runs on the Airwallex sandbox and the Alta testnet, and has no customers yet.", "Every claim links to the code or a committed record; written in docs/growth/answers/."];
const REAL_NL = ["Alleen testgeld: Purser draait op de sandbox van Airwallex en het testnet van Alta, en heeft nog geen klanten.", "Elke bewering verwijst naar de code, een vastgelegd verslag of een bron; geschreven in docs/growth/answers/."];
const dayWords = (iso: string, nl: boolean) => new Intl.DateTimeFormat(nl ? "nl-NL" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** Links between answer files become links between the pages. */
const SITE_LINKS: Readonly<Record<string, string>> = Object.fromEntries(ANSWERS.map((a) => [answerDoc(a.slug), answerPath(a.slug)]));

const read = (slug: string, text: (path: string) => string) => {
  const a = parseAnswer(text(answerDoc(slug)));
  const want = ANSWERS.find((x) => x.slug === slug)!;
  if (a.slug !== slug || a.lang !== want.lang) throw new Error(`${answerDoc(slug)}: its front matter says ${a.slug} (${a.lang}), not ${slug} (${want.lang})`);
  return a;
};

/** The other answers, as a short list at the foot of a page, those in the page's own language first. */
const moreHtml = (answers: Answer[], except: string | null, lang: "en" | "nl") => `<ul class="an-list">${answers.filter((a) => a.slug !== except).sort((a, b) => Number(b.lang === lang) - Number(a.lang === lang)).map((a) => `<li class="sk-card"><a href="${esc(answerPath(a.slug))}"${a.lang !== lang ? ` hreflang="${a.lang}" lang="${a.lang}"` : ""}>${esc(a.question)}</a></li>`).join("")}</ul>`;

/** One answer's page. */
export function answerPage(slug: string, text: (path: string) => string = repoText): string {
  const all = ANSWERS.map((x) => read(x.slug, text));
  const a = all.find((x) => x.slug === slug);
  if (!a) throw new Error(`no answer "${slug}"`);
  const nl = a.lang === "nl", path = answerPath(slug), url = canonicalUrl(path), org = { "@id": `${SITE_URL}/#organization` };
  const pill = nl ? `Alleen testgeld · Bijgewerkt ${dayWords(a.updated, nl)}` : `Test money only · Updated ${dayWords(a.updated, nl)}`;
  const hero = heroHtml({ pill: labelPill(pill), h1: a.question, lead: a.short.replace(/\*\*([^*]+)\*\*/g, "$1") });
  const body = `<main class="sp sk an"><div class="wrap">
  ${hero}
  <article class="card an-doc"${nl ? ' lang="nl"' : ""}>${mdToHtml(a.body, answerDoc(slug), SITE_LINKS)}</article>
  <section class="an-sec" aria-labelledby="an-more-h">${headHtml(nl ? "Meer antwoorden" : "More answers", "", "an-more-h")}${moreHtml(all, slug, a.lang)}<p><a href="${nl ? ANSWERS_NL_PATH : ANSWERS_PATH}">${nl ? "Alle antwoorden" : "All answers"}</a></p></section>
</div></main>`;
  const article = { "@context": "https://schema.org", "@type": "Article", "@id": `${url}#article`, headline: a.question, description: a.description, inLanguage: a.lang,
    datePublished: a.published, dateModified: a.updated, image: OG_IMAGE, author: org, publisher: org, mainEntityOfPage: { "@id": `${url}#webpage` } };
  // Served one level down (/answers/<slug>): the page's own links, icons and fonts made absolute.
  return absoluteLinks(page({ title: a.question, description: a.description, path, lang: a.lang, tab: null, css: ANSWERS_CSS, body,
    jsonLd: [{ ...webPageLd({ title: a.question, description: a.description, url }), dateModified: a.updated }, article],
    source: `${nl ? "Bron" : "Source"}: ${answerDoc(slug)}, ${nl ? "getoond door" : "rendered by"} src/redesign/answers.ts.`, real: nl ? REAL_NL : REAL }));
}

/** The two overviews' own words. */
const INDEX = {
  en: { path: ANSWERS_PATH, pill: "Test money only", h1: "Answers about AI agents and company payments", lead: "Short answers to what people and AI assistants ask about paying supplier invoices, each claim linked to its source, Purser's code or a committed record.", own: "The questions", other: "In Dutch",
    title: "Answers", description: "Short answers about paying supplier invoices with AI agents: safety, a changed bank account, passkey approval, limits, x402 and cards. Each with its source.", source: "Source", by: "rendered by", real: REAL },
  nl: { path: ANSWERS_NL_PATH, pill: "Alleen testgeld", h1: "Antwoorden over facturen en betalingen", lead: "Korte antwoorden op wat mensen vragen over rekeningnummers, dubbele facturen en AI die betaalt. Elk met de bron, en de dag waarop we die lazen.", own: "De vragen", other: "In het Engels",
    title: "Antwoorden", description: "Korte antwoorden over een nieuw rekeningnummer, een dubbele factuur, een vals rekeningnummer en AI die facturen betaalt. Elk met de bron, gratis te lezen.", source: "Bron", by: "getoond door", real: REAL_NL },
} as const;

/** /answers and /nl/antwoorden: every question with its short answer, those in the page's own language first. */
export function answersIndexPage(text: (path: string) => string = repoText, lang: "en" | "nl" = "en"): string {
  const all = ANSWERS.map((x) => read(x.slug, text)), c = INDEX[lang];
  const list = (own: boolean) => `<ul class="an-list">${all.filter((a) => (a.lang === lang) === own).map((a) => `<li class="sk-card"><a href="${esc(answerPath(a.slug))}"${own ? "" : ` hreflang="${a.lang}" lang="${a.lang}"`}>${esc(a.question)}</a>${own ? `<p>${mdInline(a.short, answerDoc(a.slug), SITE_LINKS)}</p>` : ""}</li>`).join("")}</ul>`;
  const body = `<main class="sp sk an"><div class="wrap">
  ${heroHtml({ pill: labelPill(c.pill), h1: c.h1, lead: c.lead })}
  <section aria-labelledby="an-all-h">${headHtml(c.own, "", "an-all-h")}${list(true)}</section>
  <section class="an-sec" aria-labelledby="an-other-h">${headHtml(c.other, "", "an-other-h")}${list(false)}</section>
</div></main>`;
  // The Dutch one is served one level down (/nl/antwoorden): links, icons and fonts made absolute, on both.
  return absoluteLinks(page({ title: c.title, description: c.description, path: c.path, lang, tab: null, css: ANSWERS_CSS, body, source: `${c.source}: ${ANSWERS_DIR}/, ${c.by} src/redesign/answers.ts.`, real: c.real }));
}

/** Every answer page by its key (index, nl, or the slug; src/lib/answerPaths.ts answerPathOf), for the site's Worker and the local server. */
export function answerPages(text: (path: string) => string = repoText): Record<string, string> {
  // Served one level down (/answers/<slug>): the page's own relative links and assets made absolute, as /agents/<id>'s are.
  const abs = (html: string) => html.replace(/(href|src)="(?!https?:|#|\/|data:|mailto:)/g, '$1="/').replace(/url\(assets\//g, "url(/assets/")
    // The font is used only when it is there in time: on a slow line a late swap moved a long answer under the reader.
    .replace(/font-display: swap/g, "font-display: optional");
  return { index: abs(answersIndexPage(text)), nl: abs(answersIndexPage(text, "nl")), ...Object.fromEntries(ANSWERS.map((a) => [a.slug, abs(answerPage(a.slug, text))])) };
}
