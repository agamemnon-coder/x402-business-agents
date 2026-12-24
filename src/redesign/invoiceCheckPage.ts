// The free invoice check (/nl/factuur-check and /check, 24 Dec 2026): one invoice, read and checked in the visitor's own
// browser with the product's own rules (src/check/), nothing sent. The invoice is drawn as paper, each finding numbered in the
// margin beside the very line it is about; the example on the page is checked by the same code when the page is built.
import { checkInvoice } from "../check/check.js";
import { factsOf } from "../check/facts.js";
import { sheetRows } from "../check/sheet.js";
import { TYPED } from "../check/typed.js";
import type { Lang } from "../check/words.js";
import { CHECK_WORKER_PATH } from "../check/bundlePaths.js";
import { CHECK_PATHS } from "../lib/seo.js";
import { SITE_URL } from "../ui/siteUrl.js";
import { INVOICE_CHECK_JS } from "./invoiceCheckJs.js";
import { CHECK_TEXT } from "./invoiceCheckText.js";
import { esc, footer, header, page } from "./ui.js";

/** A made-up invoice: the account numbers are the registry's own examples, the company does not exist. */
const EXAMPLE: Record<Lang, string[]> = {
  nl: ["Voorbeeld Drukwerk B.V.", "Btw-nummer  NL123456782B01", "Factuurnummer  2026-0418", "Factuurdatum  14-12-2026", "Vervaldatum  13-01-2027", "500 folders A5  € 420,00", "Bezorgen  € 80,00", "Subtotaal  € 500,00", "Btw 21%  € 105,00", "Totaal  € 605,00", "Let op: ons rekeningnummer is gewijzigd.", "IBAN  LT12 1000 0111 0100 1000"],
  en: ["Example Print B.V.", "VAT number  NL123456782B01", "Invoice number  2026-0418", "Invoice date  14-12-2026", "Due date  13-01-2027", "500 leaflets A5  € 420.00", "Delivery  € 80.00", "Subtotal  € 500.00", "VAT 21%  € 105.00", "Total  € 605.00", "Please note: our bank account has changed.", "IBAN  LT12 1000 0111 0100 1000"],
};

function exampleHtml(lang: Lang): string {
  const lines = EXAMPLE[lang], facts = factsOf(lines);
  const findings = checkInvoice({ lines, facts, hidden: [], lang, today: "2026-12-24" }).sort((a, b) => Number(b.ask) - Number(a.ask));
  return `<div class="ic-rows">${sheetRows(lines, facts, findings).map((r) => `<div class="ic-row${r.kind ? ` ${r.kind}` : ""}${r.marks.length ? " m" : ""}">${r.marks.length ? `<span class="ic-n">${r.marks.map((k) => `<b>${k}</b>`).join("")}</span>` : ""}<span class="ic-t">${r.left.map((t) => `<span>${esc(t)}</span>`).join("")}</span>${r.right ? `<span class="ic-a">${esc(r.right)}</span>` : ""}</div>`).join("")}</div>
<ol class="ic-ex">${findings.map((f) => `<li>${esc(f.title)}</li>`).join("")}</ol>`;
}

const CSS = `
main.ic { font-size: 17px; line-height: 1.5; }
main.ic h1 { font-size: 36px; line-height: 1.04; }
main.ic h2 { font-size: 24px; line-height: 1.2; letter-spacing: -.03em; }
main.ic h1:has(+ #ic-start[hidden]) { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; } main.ic h3 { font-size: 18px; } main.ic .noprint > h2 { margin-bottom: 10px; }
main.ic p { margin: 0; }
.ic-top { display: grid; gap: 32px; padding: 24px 0 48px; scroll-margin-top: 8px; }
.ic-side { display: grid; gap: 20px; align-content: start; min-width: 0; }
.ic-side .lead { font-size: 19px; color: var(--text); max-width: 30em; }
.ic-acts { display: flex; flex-wrap: wrap; gap: 12px 24px; align-items: center; }
.ic-link { appearance: none; border: 0; background: none; padding: 0; min-height: 44px; font: inherit; font-weight: 560; color: var(--text); text-decoration: underline; text-decoration-thickness: 1.5px; text-underline-offset: 5px; cursor: pointer; text-align: left; }
html:not(.js) .ic-acts { display: none; }
.ic-say { max-width: 34em; }
.ic-say.on { padding: 14px 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); font-weight: 560; }
/* The paper. */
.ic-paper { min-width: 0; }
.ic-sheet { background: var(--card); color: var(--text); border-radius: 6px; padding: 26px 18px 30px 46px; box-shadow: 0 0 0 1px var(--line), 0 30px 50px -34px var(--ic-shade); --ic-shade: #0b1c2c66; }
.ic-row { position: relative; display: flex; justify-content: space-between; gap: 2px 18px; padding: 9px 0; border-bottom: 1px solid var(--line); font-size: 16px; line-height: 1.4; scroll-margin: 30vh; }
.ic-row.name { font-size: 21px; font-weight: 680; font-stretch: 108%; letter-spacing: -.02em; padding: 0 0 16px; }
.ic-row.total { border-bottom: 3px double var(--text); font-weight: 680; }
.ic-row:has(.ic-n > :nth-child(2)) { min-height: 66px; } .ic-row:has(.ic-n > :nth-child(3)) { min-height: 95px; }
.ic-row:last-child:not(.total) { border-bottom: 0; }
.ic-t { display: flex; flex-wrap: wrap; gap: 0 14px; min-width: 0; overflow-wrap: anywhere; }
.ic-a { flex: none; text-align: right; max-width: 55%; overflow-wrap: anywhere; }
.ic-row.m .ic-t > span, .ic-row.m .ic-a { text-decoration: underline; text-decoration-color: var(--teal); text-decoration-thickness: 2px; text-underline-offset: 5px; }
.ic-n { position: absolute; left: -38px; top: 8px; display: grid; gap: 4px; }
.ic-n > * { display: grid; place-items: center; width: 25px; height: 25px; border-radius: 50%; border: 1.5px solid var(--teal); color: var(--ok); font-size: 14px; line-height: 1; font-weight: 640; text-decoration: none; }
.ic-n > a { position: relative; } .ic-n > a::after { content: ""; position: absolute; inset: -9px -8px; }
.ic-gap { padding: 12px 0; border-bottom: 1px solid var(--line); }
.ic-ex { margin: 20px 0 0; padding: 0 0 0 22px; font-size: 16px; } .ic-ex li::marker { color: var(--ok); font-weight: 640; } .ic-ex li { padding: 2px 0; }
main.ic .ic-cap { margin-bottom: 14px; font-size: 16px; }
.over .ic-sheet { outline: 3px solid var(--accent); outline-offset: 6px; }
/* What to look at. */
.ic-out { display: grid; gap: 16px; } #ic-head { display: grid; gap: 12px; } .ic-out:empty, #ic-head:empty { display: none; } .ic-rest { display: grid; gap: 28px; min-width: 0; align-content: start; } .ic-top:not(.done) .ic-rest { display: none; }
main.ic .ic-h { font-size: 28px; outline: none; } main.ic .ic-none { font-size: 24px; line-height: 1.3; }
.ic-h2 { margin-top: 16px; } #ic-fold:not(.open) { display: none; } #ic-unfold { justify-self: start; }
.ic-list { list-style: none; margin: 0; padding: 0; }
.ic-f { position: relative; padding: 18px 0 20px 40px; border-top: 1px solid var(--line); display: grid; gap: 8px; scroll-margin-top: 16px; counter-reset: n; }
.ic-f::before { content: attr(value); position: absolute; left: 0; top: 18px; display: grid; place-items: center; width: 25px; height: 25px; border-radius: 50%; border: 1.5px solid var(--teal); color: var(--ok); font-size: 14px; line-height: 1; font-weight: 640; }
.ic-full, .ic-do { display: grid; gap: 8px; } .ic-do .ic-link { justify-self: start; } .ic-open { display: none; }
@media screen and (max-width: 599px) {
  .ic-f { display: block; padding: 14px 0 14px 40px; } .ic-f::before { top: 14px; } main.ic .ic-f h3 { display: inline; margin-right: 10px; } .ic-open::after { content: ""; position: absolute; inset: -11px -10px; }
  .ic-open { display: inline-block; position: relative; margin: 0; padding: 0; border: 0; background: none; color: var(--ok); font: inherit; font-weight: 560; text-decoration: underline; text-underline-offset: 4px; cursor: pointer; }
  .ic-open:focus-visible { outline-offset: 0; } .ic-full, .ic-do { padding-top: 10px; } .ic-f:not(.open) > .ic-full { display: none; }
}
.ic-f h3 a { text-decoration: none; } .ic-f h3 a:hover { text-decoration: underline; }
.ic-f:target h3, .ic-row:target .ic-t { text-decoration: underline; text-decoration-color: var(--teal); text-decoration-thickness: 3px; text-underline-offset: 5px; }
main.ic .ic-strip { justify-self: start; max-width: 100%; background: var(--card); box-shadow: 0 0 0 1px var(--line); border-radius: 3px; padding: 7px 12px; font-size: 16px; overflow-wrap: anywhere; }
.ic-now { font-weight: 600; }
.ic-more { display: grid; gap: 28px; } .ic-more[hidden], #ic-start[hidden], .ic-form[hidden] { display: none; }
#ic-start { display: grid; gap: 20px; }
/* "Did we read this right?" */
.ic-put { display: grid; gap: 5px; font-weight: 560; font-size: 16px; min-width: 0; align-content: end; } .ic-put input { width: 100%; height: 54px; padding: 0 14px; font-size: 18px; font-weight: 560; }
.ic-form fieldset { border: 0; margin: 0; padding: 0; min-width: 0; } #ic-ask legend { padding: 0 0 4px; font-weight: 560; font-size: 16px; } .ic-form [hidden] { display: none; }
.ic-pay { display: grid; grid-template-columns: 24px minmax(0, 1fr); gap: 2px 12px; padding: 14px 0; border-top: 1px solid var(--line); cursor: pointer; overflow-wrap: anywhere; } .ic-pay input { appearance: none; width: 22px; height: 22px; margin: 2px 0 0; border: 2px solid var(--text); border-radius: 50%; background: var(--card); } .ic-pay input:checked { border-width: 7px; } .ic-pay b { font-size: 18px; font-weight: 640; } .ic-pay span { grid-column: 2; }
.ic-row.lit { background: var(--ic-lit); box-shadow: -8px 0 0 var(--ic-lit), 8px 0 0 var(--ic-lit); --ic-lit: color-mix(in srgb, var(--teal) 20%, transparent); }
/* The typed fields. */
.ic-form { display: grid; gap: 16px; padding-top: 8px; }
.ic-fields { display: grid; gap: 14px 16px; }
.ic-fields label { display: grid; gap: 5px; font-weight: 560; font-size: 16px; align-content: end; min-width: 0; }
.ic-fields :is(input, textarea) { width: 100%; height: 54px; padding: 0 14px; font-size: 17px; font-weight: 450; } .ic-fields textarea { height: 96px; padding: 12px 14px; resize: vertical; }
.ic-fields ::placeholder { color: var(--muted); opacity: .8; }
/* The rest of the page: words on the ground, hairlines between. */
.ic-sec { padding: 40px 0; border-top: 1px solid var(--line); display: grid; gap: 14px; }
.ic-sec > :is(p, ul) { max-width: 40em; } .ic-sec ul { margin: 0; padding-left: 20px; display: grid; gap: 8px; }
.ic-sec h3 { margin-top: 10px; }
.ic-faq { margin: 0; max-width: 44em; } .ic-faq dt { font-weight: 640; font-size: 18px; padding-top: 16px; } .ic-faq dd { margin: 4px 0 0; padding-bottom: 16px; border-bottom: 1px solid var(--line); }
.ic-call { background: var(--card); border-radius: 6px; padding: 22px 20px 28px; box-shadow: 0 0 0 1px var(--line), 0 30px 50px -34px #0b1c2c66; max-width: 720px; }
.ic-call dl { margin: 0; } .ic-call dl > div { display: grid; gap: 2px 20px; min-height: 58px; padding: 8px 0; border-bottom: 1px solid var(--muted); align-content: start; } .ic-call dd { margin: 0; font-weight: 640; min-height: 1.5em; overflow-wrap: anywhere; }
.ic-call > p { margin-top: 16px !important; font-weight: 600; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .ic-sheet { --ic-shade: #000; } }
@media (min-width: 600px) { .ic-fields { grid-template-columns: 1fr 1fr; } .ic-fields .w { grid-column: 1 / -1; } .ic-call dl > div { grid-template-columns: 17em 1fr; } .ic-sheet { padding: 38px 34px 44px 62px; } .ic-n { left: -46px; } }
@media (min-width: 980px) { main.ic h1 { font-size: 46px; } .ic-top { grid-template-columns: minmax(0, 1fr) minmax(0, 1.06fr); grid-template-rows: auto 1fr; gap: 24px 72px; } .ic-paper { grid-column: 2; grid-row: 1 / span 2; } .ic-top { padding: 40px 0 80px; } .ic-top:is(.done, .asking) .ic-paper { position: sticky; top: 20px; align-self: start; max-height: calc(100vh - 40px); overflow: auto; padding: 8px 8px 40px; margin: -8px; } }
@media (min-width: 980px) { .ic-sec { grid-template-columns: minmax(0, 1fr) minmax(0, 1.7fr); column-gap: 72px; padding: 56px 0; } .ic-sec > * { grid-column: 2; } .ic-sec > h2 { grid-column: 1; grid-row: 1 / span 2; } main.ic .ic-sec > h2 { font-size: 30px; } }
/* The paper with the line itself stands beside the list. */
@media screen and (min-width: 980px) { main.ic .ic-strip { display: none; } }
.ic-onpaper { display: none; }
@media print { .ic-onpaper { display: block; }
  @page { margin: 16mm; }
  :root { color-scheme: light; --bg: #fff; --card: #fff; --text: #000; --muted: #333; --line: #999; --teal: #000; --ok: #000; }
  header.top, footer.foot, .ic-acts, .ic-link, .ic-say, .ic-form, .ic-sec, .noprint { display: none !important; }
  main.ic { font-size: 11pt; } main.ic .ic-h { font-size: 18pt; } .ic-top { display: block; padding: 0; } .ic-sheet, .ic-call { box-shadow: none; border: 1px solid #999; } .ic-paper { position: static !important; max-height: none !important; overflow: visible !important; margin: 6mm 0 !important; padding: 0 !important; }
  #ic-fold { display: block !important; }
  .ic-f, .ic-row { break-inside: avoid; } main.ic .ic-row { padding: 4px 0; font-size: 10pt; } main.ic .ic-sheet { padding-top: 20px; padding-bottom: 20px; } .ic-side, .ic-rest { display: block; } .ic-more { display: block; margin-top: 8mm; }
  body[data-print="call"] .ic-top, body:not([data-print]) .ic-top { display: none; }
  body[data-print="call"] .ic-sec.ic-back, body:not([data-print]) .ic-sec.ic-back { display: block !important; border: 0; padding: 0; } .ic-call { max-width: none; margin-top: 8mm; } .ic-call dl > div { min-height: 15mm; }
}
`;

export function invoiceCheckPage(lang: Lang): string {
  const t = CHECK_TEXT[lang], url = `${SITE_URL}${CHECK_PATHS[lang]}`;
  const list = (items: readonly string[]) => `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`;
  const field = (k: (typeof TYPED)[number]) => (k === "words"
    ? `<label class="w">${esc(t.form.labels[k])}<textarea name="${k}" maxlength="4000" autocomplete="off" spellcheck="false"></textarea></label>`
    : `<label${k === "supplier" || k === "iban" ? ' class="w"' : ""}>${esc(t.form.labels[k])}<input name="${k}" maxlength="200" autocomplete="off" spellcheck="false"${t.form.hints[k] ? ` placeholder="${esc(t.form.hints[k]!)}"` : ""}></label>`);
  const put = (k: "supplier" | "iban" | "another" | "total" | "subtotal" | "tax" | "rate" | "other") => `<label class="ic-put"><span id="ic-q-${k}">${esc(t.ask[k])}</span><input name="${k}" maxlength="200" autocomplete="off" spellcheck="false"></label>`;
  const { call } = t;
  const body = `<main class="ic"><div class="wrap">
<section class="ic-top" id="ic">
<div class="ic-side">
<h1>${esc(t.h1)}</h1>
<div id="ic-start"><p class="lead">${esc(t.lead)}</p>
<div class="ic-acts"><button class="btn primary" type="button" id="ic-pick">${esc(t.pick)}</button><button class="ic-link" type="button" id="ic-type" aria-expanded="false" aria-controls="ic-form">${esc(t.type)}</button></div>
<p>${esc(t.photos)}</p>
<p>${esc(t.privacy)}</p>
<noscript><p>${esc(t.noScript)}</p></noscript></div>
<input type="file" id="ic-file" accept=".pdf,.xml,application/pdf,text/xml,application/xml" hidden aria-label="${esc(t.pick)}">
<input type="file" id="ic-older" accept=".pdf,.xml,application/pdf,text/xml,application/xml" hidden aria-label="${esc(t.compare)}">
<p class="ic-say" id="ic-say" role="status"></p>
<form class="ic-form" id="ic-form" hidden novalidate><h2>${esc(t.form.h)}</h2><p>${esc(t.form.p)}</p><div class="ic-fields">${TYPED.map(field).join("")}</div><p id="ic-wrong" role="alert"></p><div class="ic-acts"><button class="btn primary" type="submit">${esc(t.form.go)}</button></div></form>
<form class="ic-form" id="ic-ask" hidden novalidate><h2 class="ic-h" id="ic-ask-h" tabindex="-1">${esc(t.ask.h)}</h2>
${put("supplier")}
<div id="ic-one">${put("iban")}</div>
<fieldset id="ic-many" hidden><legend>${esc(t.ask.which)}</legend><div id="ic-list"></div><div id="ic-another" hidden>${put("another")}</div></fieldset>
${put("total")}
<button class="ic-link" type="button" id="ic-sum" aria-expanded="false" aria-controls="ic-sums">${esc(t.ask.open)}</button>
<div class="ic-fields" id="ic-sums" hidden>${(["subtotal", "tax", "rate", "other"] as const).map(put).join("")}</div>
<p id="ic-choose" role="alert"></p>
<div class="ic-acts"><button class="btn primary" type="submit">${esc(t.ask.yes)}</button><button class="ic-link" type="button" id="ic-skip">${esc(t.ask.skip)}</button></div></form>
<form class="ic-form" id="ic-was" hidden novalidate><h2 class="ic-h" id="ic-was-h" tabindex="-1">${esc(t.ask.was)}</h2>
<div id="ic-was-one"><label class="ic-put">${esc(t.ask.iban)}<input name="was" maxlength="200" autocomplete="off" spellcheck="false"></label></div>
<fieldset id="ic-was-many" hidden aria-labelledby="ic-was-h"><div id="ic-was-list"></div><div id="ic-was-another" hidden><label class="ic-put">${esc(t.ask.another)}<input name="wasOther" maxlength="200" autocomplete="off" spellcheck="false"></label></div></fieldset>
<p id="ic-was-choose" role="alert"></p>
<div class="ic-acts"><button class="btn primary" type="submit">${esc(t.ask.yes)}</button><button class="ic-link" type="button" id="ic-was-skip">${esc(t.ask.skip)}</button></div></form>
<div id="ic-head"></div>
</div>
<div class="ic-rest"><div class="ic-out" id="ic-out"></div>
<div class="ic-more" id="ic-more" hidden>
<div class="noprint" id="ic-cmp"><h2>${esc(t.compare)}</h2><p>${esc(t.compareWhy)}</p><button class="ic-link" type="button" id="ic-beside">${esc(t.compareWith)}</button></div>
<p id="ic-date"></p>
<div class="ic-acts"><button class="ic-link" type="button" id="ic-back">${esc(t.back)}</button><button class="ic-link" type="button" id="ic-print">${esc(t.print)}</button><button class="ic-link" type="button" id="ic-again">${esc(t.again)}</button></div>
</div>
</div>
<div class="ic-paper"><p class="ic-cap" id="ic-cap">${esc(t.example)}</p><div class="ic-sheet ex" id="ic-sheet">${exampleHtml(lang)}</div></div>
</section>
<section class="ic-sec ic-back" id="${lang === "nl" ? "terugbellen" : "call-back"}"><h2>${esc(call.h)}</h2><p>${esc(call.p)}</p>
<div class="ic-call"><dl>${(["supplier", "no", "total", "iban"] as const).map((k) => `<div><dt>${esc(call.prefilled[k])}</dt><dd id="ic-c-${k}"></dd></div>`).join("")}${call.rows.map((r) => `<div><dt>${esc(r)}</dt><dd></dd></div>`).join("")}</dl><p>${esc(call.rule)}</p></div>
<div class="ic-acts"><button class="ic-link" type="button" id="ic-print-call">${esc(call.print)}</button></div></section>
<section class="ic-sec"><h2>${esc(t.blind.h)}</h2>${list(t.blind.items)}</section>
<section class="ic-sec"><h2>${esc(t.paid.h)}</h2><p>${esc(t.paid.p)}</p><p><a href="https://www.fraudehelpdesk.nl/" rel="noopener" target="_blank">${esc(t.paid.report)}</a></p>
<h3>${esc(t.look.h)}</h3><p><a href="https://ec.europa.eu/taxation_customs/vies/" rel="noopener" target="_blank">${esc(t.look.vies)}</a> · <a href="https://www.kvk.nl/zoeken/" rel="noopener" target="_blank">${esc(t.look.kvk)}</a></p></section>
<section class="ic-sec" id="${lang === "nl" ? "zo-werkt-het" : "how"}"><h2>${esc(t.how.h)}</h2>${t.how.p.map((p) => `<p>${esc(p)}</p>`).join("")}<h3>${esc(t.how.listHead)}</h3>${list(t.how.list)}</section>
<section class="ic-sec"><h2>${esc(t.faq.h)}</h2><dl class="ic-faq">${t.faq.items.map(([q, a]) => `<dt>${esc(q)}</dt><dd>${esc(a)}</dd>`).join("")}</dl><p><a href="/privacy">${esc(t.legal)}</a></p></section>
<section class="ic-sec"><p>${esc(t.more.p)}</p><p><a href="/${lang === "nl" ? "nl" : "business"}">${esc(t.more.a)}</a> · <a href="${lang === "nl" ? "/pilot-scope" : "/business#pilot"}">${esc(t.more.pilot)}</a></p></section>
</div></main>`;
  const source = lang === "nl" ? "Het voorbeeld op deze pagina is verzonnen en nagekeken met dezelfde regels." : "The example on this page is made up and checked with the same rules.";
  const html = page({
    title: t.title, description: t.description, path: CHECK_PATHS[lang], lang, tab: null, css: CSS, body, stage: false, source, js: INVOICE_CHECK_JS, workers: [CHECK_WORKER_PATH],
    data: { lang, worker: CHECK_WORKER_PATH, little: t.little, littleTyped: t.littleTyped, littleToo: t.littleToo, older: t.older, busy: t.busy, first1: t.first(1), firstN: t.first(1234).replace("1234", "#"), why: t.why, also: t.also, nothing: t.nothing, ahead: t.ahead, phone: t.phone, counted: t.counted, unseen: t.unseen, seen: t.seen, unread: t.ask.unread, iban: t.ask.iban, compare: t.compare, unsummed: t.unsummed, unrated: t.unrated, sumOpen: t.ask.open, another: t.ask.another, choose: t.ask.choose, was: t.ask.was, wasWhich: t.ask.wasWhich, wasChoose: t.ask.wasChoose, chosen: t.chosen, counts: t.counts, rest: t.rest, layered: t.layered, lineOf: t.lineOf, skipped: t.skipped, checkedOn: t.checkedOn, wrong: t.form.wrong, refusals: t.refusals },
    jsonLd: [
      { "@context": "https://schema.org", "@type": "WebApplication", "@id": `${url}#app`, name: t.title, url, description: t.description, inLanguage: lang, applicationCategory: "BusinessApplication", operatingSystem: "Web", browserRequirements: "JavaScript", isAccessibleForFree: true, offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" } },
      { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: t.faq.items.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
    ] as never,
  });
  // Dutch around a Dutch page, and every relative address made absolute: one of the two pages is a level down.
  const foot = footer(source, lang === "nl" ? [source] : undefined, [], "", "Purser. Alleen testgeld.", "nl");
  return (lang === "nl" ? html.replace(header(null), () => header(null, undefined, "nl")).replace(/<footer class="foot">[\s\S]*<\/footer>/, () => foot) : html)
    .replace(/(href|src)="(?!https?:|#|\/|data:|mailto:)/g, '$1="/').replace(/url\(assets\//g, "url(/assets/");
}
