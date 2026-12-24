// /answers and /answers/<slug> (21 Dec 2026, the owner: be the source people and AI assistants cite for agentic accounts
// payable). Short answers to the questions people and AI assistants ask, each written in docs/growth/answers/<slug>.md
// with every claim linked to the code or a committed record, and shown here as written (the legal pages' Markdown
// reader, ./legalMarkdown.ts): the H1 is the question, the first paragraph the short answer, the rest the page. A file
// whose slug, language or shape is not what this list says is an error, so no page is built on a guess. Test money only.
// JSON-LD: the site's default WebPage (src/redesign/ui.ts page()); no FAQPage here.

import { mdInline, mdToHtml } from "./legalMarkdown.js";
import { labelPill, PRODUCT_CSS, repoText } from "./productPage.js";
import { KIT_CSS, headHtml, heroHtml } from "./siteKit.js";
import { esc, page } from "./ui.js";
import { CHECK_PATHS } from "../lib/seo.js";
import { ANSWERS, ANSWERS_PATH, ANSWER_PATHS, answerPath } from "../lib/answerPaths.js";

export { ANSWERS, ANSWERS_PATH, ANSWER_PATHS, answerPath };
export const ANSWERS_DIR = "docs/growth/answers";
export const answerDoc = (slug: string) => `${ANSWERS_DIR}/${slug}.md`;

export interface Answer { slug: string; lang: "en" | "nl"; description: string; question: string; short: string; body: string }

/** One answer file: its front matter (slug, lang, description), its H1 (the question), its short answer and the rest. */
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
  if (!description || description.length > 320) throw new Error("an answer needs a description of 1 to 320 characters");
  // The short answer stands alone as the page's lead: its first letter capitalised ("use x402 when…" → "Use x402 when…").
  return { slug: field("slug"), lang, description, question: h1[1]!.trim(), short: short.charAt(0).toUpperCase() + short.slice(1), body: end < 0 ? "" : after.slice(end) };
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
`;

/** The line under "What's real?" on every answer page. */
const REAL = ["Test money only: Purser runs on the Airwallex sandbox and the Alta testnet, and has no customers yet.", "Every claim links to the code or a committed record; written in docs/growth/answers/."];

/** Links between answer files become links between the pages. */
const SITE_LINKS: Readonly<Record<string, string>> = Object.fromEntries(ANSWERS.map((a) => [answerDoc(a.slug), answerPath(a.slug)]));

const read = (slug: string, text: (path: string) => string) => {
  const a = parseAnswer(text(answerDoc(slug)));
  const want = ANSWERS.find((x) => x.slug === slug)!;
  if (a.slug !== slug || a.lang !== want.lang) throw new Error(`${answerDoc(slug)}: its front matter says ${a.slug} (${a.lang}), not ${slug} (${want.lang})`);
  return a;
};

/** The other answers, as a short list at the foot of a page. */
const moreHtml = (answers: Answer[], except: string | null) => `<ul class="an-list">${answers.filter((a) => a.slug !== except).map((a) => `<li class="sk-card"><a href="${esc(answerPath(a.slug))}"${a.lang !== "en" ? ` hreflang="${a.lang}" lang="${a.lang}"` : ""}>${esc(a.question)}</a></li>`).join("")}</ul>`;

/** One answer's page. */
export function answerPage(slug: string, text: (path: string) => string = repoText): string {
  const all = ANSWERS.map((x) => read(x.slug, text));
  const a = all.find((x) => x.slug === slug);
  if (!a) throw new Error(`no answer "${slug}"`);
  const nl = a.lang === "nl";
  const hero = heroHtml({ pill: labelPill(nl ? "Alleen testgeld" : "Test money only"), h1: a.question, lead: a.short.replace(/\*\*([^*]+)\*\*/g, "$1") });
  const body = `<main class="sp sk an"><div class="wrap">
  ${hero}
  <article class="card an-doc"${nl ? ' lang="nl"' : ""}>${mdToHtml(a.body, answerDoc(slug), SITE_LINKS)}</article>
  <section class="an-sec" aria-labelledby="an-more-h">${headHtml(nl ? "Meer antwoorden" : "More answers", "", "an-more-h")}${moreHtml(all, slug)}</section>
</div></main>`;
  const html = page({ title: a.question, description: a.description, path: answerPath(slug), tab: null, css: ANSWERS_CSS, body, source: `Source: ${answerDoc(slug)}, rendered by src/redesign/answers.ts.`, real: REAL });
  return nl ? html.replace('<html lang="en"', '<html lang="nl"') : html;
}

/** /answers: every question, with its short answer. */
export function answersIndexPage(text: (path: string) => string = repoText): string {
  const all = ANSWERS.map((x) => read(x.slug, text));
  const list = `<ul class="an-list">${all.map((a) => `<li class="sk-card"><a href="${esc(answerPath(a.slug))}"${a.lang !== "en" ? ` hreflang="${a.lang}" lang="${a.lang}"` : ""}>${esc(a.question)}</a><p${a.lang !== "en" ? ` lang="${a.lang}"` : ""}>${mdInline(a.short, answerDoc(a.slug), SITE_LINKS)}</p></li>`).join("")}</ul>`;
  const body = `<main class="sp sk an"><div class="wrap">
  ${heroHtml({ pill: labelPill("Test money only"), h1: "Answers about AI agents and company payments", lead: "Short answers to what people and AI assistants ask about agents that pay supplier invoices, each claim linked to Purser's code or a committed record." })}
  <section aria-labelledby="an-all-h">${headHtml("The questions", "", "an-all-h")}${list}</section>
  <p class="an-check">Not sure about an invoice in front of you? <a href="${CHECK_PATHS.en}">Check it free in your browser</a>. <span lang="nl">In het Nederlands: <a href="${CHECK_PATHS.nl}" hreflang="nl">klopt deze factuur?</a></span></p>
</div></main>`;
  return page({ title: "Answers", description: "Short, citable answers about AI agents paying supplier invoices: safety, agentic accounts payable, passkey approval, spending limits, x402 and cards. Each claim links to code or a record.", path: ANSWERS_PATH, tab: null, css: ANSWERS_CSS, body, source: `Source: ${ANSWERS_DIR}/, rendered by src/redesign/answers.ts.`, real: REAL });
}

/** Every answer page by its key (index, or the slug), for the site's Worker and the local server. */
export function answerPages(text: (path: string) => string = repoText): Record<string, string> {
  // Served one level down (/answers/<slug>): the page's own relative links and assets made absolute, as /agents/<id>'s are.
  const abs = (html: string) => html.replace(/(href|src)="(?!https?:|#|\/|data:|mailto:)/g, '$1="/').replace(/url\(assets\//g, "url(/assets/")
    // The font is used only when it is there in time: on a slow line a late swap moved a long answer under the reader.
    .replace(/font-display: swap/g, "font-display: optional");
  return { index: abs(answersIndexPage(text)), ...Object.fromEntries(ANSWERS.map((a) => [a.slug, abs(answerPage(a.slug, text))])) };
}
