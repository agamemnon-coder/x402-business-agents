// /faq and /nl/faq (24 Dec 2026, the owner: "better faq"): the questions people ask before they let software near their
// money, the hardest first, then by who asks. Every word comes from the one file of questions (../lib/faq.ts), which the
// portal's help and Ask Purser read too. The question and the first sentence of its answer are always on the page; the
// rest opens under it; the hard ones stand open. Each question is its own address (/faq#wrong-payment), which opens it. The search is this page's
// own script: nothing typed leaves the browser. On paper every answer is open and every link is written out.
// FAQPage data: exactly the questions and answers a visitor reads here, in the page's language.

import { FAQ, FAQ_GROUPS, answerText, type Faq, type FaqLang } from "../lib/faq.js";
import { FAQ_NL_PATH, FAQ_PATH } from "../lib/seo.js";
import { esc, page } from "./ui.js";

const CSS = `
main.fq .fq-col { width: min(760px, 100%); margin: 0 auto; padding: clamp(40px, 8vw, 104px) 0 clamp(64px, 9vw, 120px); min-width: 0; }
.fq h1 { font-size: clamp(42px, 7vw, 68px); overflow-wrap: break-word; }
.fq .lead { margin-top: 24px; max-width: 32em; }
.fq-find { margin: 40px 0 0; }
.fq-find[hidden] { display: none; }
.fq-find label { display: block; margin-bottom: 10px; font-size: 18px; font-weight: 640; }
.fq-find input { box-sizing: border-box; width: 100%; height: 60px; padding: 0 18px; font-size: 20px; border-radius: 12px; }
.fq-find input:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
.fq-said { margin: 12px 0 0; color: var(--muted); }
.fq-jump { margin: 4px 0 0; line-height: 1.9; }
.fq-jump a { display: inline-block; padding: 5px 0; }
.fq a { color: var(--ok); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 4px; }
.fq-group { margin-top: clamp(64px, 9vw, 104px); scroll-margin-top: 32px; }
.fq-group > h2 { font-size: clamp(32px, 4.6vw, 44px); line-height: 1.04; }
.fq-q { margin-top: 44px; scroll-margin-top: 32px; }
.fq-q h3 { font-size: 25px; line-height: 1.25; letter-spacing: -.025em; }
.fq-q h3 a { color: var(--text); text-decoration: none; }
.fq-q h3 a:hover { text-decoration: underline; text-decoration-thickness: 2px; }
.fq-q p, .fq-q summary { margin: 0; padding: 10px 0 0; font-size: 19px; line-height: 1.55; max-width: 36em; overflow-wrap: break-word; }
.fq-q summary { display: block; padding-bottom: 8px; cursor: pointer; list-style: none; }
:root main .fq-q summary { font-weight: 450 !important; }
.fq-q details[open] > summary { padding-bottom: 0; }
.fq-q summary::-webkit-details-marker { display: none; }
.fq-w { color: var(--ok); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 4px; white-space: nowrap; }
.fq-q details[open] .fq-w { display: none; }
.fq-q[hidden], .fq-group[hidden] { display: none; }
.fq-end { margin-top: clamp(64px, 9vw, 104px); }
.fq-end p { margin: 14px 0 0; font-size: 19px; line-height: 1.55; }
.fq-print { padding: 10px 0; border: 0; background: none; color: var(--ok); font: inherit; text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 4px; cursor: pointer; }
.fq-print[hidden] { display: none; }
@media (max-width: 560px) { .fq-q h3 { font-size: 22px; } .fq-q p, .fq-q summary, .fq-end p { font-size: 18px; } }
@media print {
  :root, :root[data-theme="dark"] { --bg: #fff; --text: #000; --muted: #333; --ok: #000; color-scheme: light; }
  body { font-size: 11pt; } header, footer, .fq-find, .fq-jump, .fq-w, .fq-print { display: none !important; }
  .fq h1 { font-size: 26pt; } .fq-group { margin-top: 24pt; } .fq-group > h2 { font-size: 18pt; break-after: avoid; }
  .fq-q { margin-top: 14pt; break-inside: avoid; } .fq-q h3 { font-size: 12.5pt; } .fq-q p, .fq-q summary, .fq-end p { font-size: 11pt; padding: 3pt 0 0; margin: 0; max-width: none; }
  .fq-q details::details-content { content-visibility: visible; display: block; height: auto; opacity: 1; }
  .fq-check a::after, .fq-end p a::after { content: " (" attr(href) ")"; overflow-wrap: anywhere; }
}
`;

const WORDS = {
  en: {
    title: "Questions", description: "What a CFO, a bookkeeper, an owner, IT, a privacy officer and a bank ask before they use Purser, each with a plain answer and a way to check it.",
    h1: "What people ask before they trust us with a payment.",
    lead: "Purser runs on test money only, and nobody uses it for real bills yet. These are the plain answers, the hardest first.",
    find: "Search the questions", jump: "Or go to the questions of", or: "or", more: "More", check: "Check it yourself:",
    one: "1 question fits.", many: "{n} questions fit.", near: "No question has all those words. These come closest.", none: "No question has those words. Ask a person: the way to do that is at the end of this page.",
    end: "Is your question not here?", endP: `Ask it on <a href="/business#pilot">the pilot page</a>: a person reads it and answers within three working days.`, print: "Print all questions and answers",
    other: `Deze pagina in het <a href="${FAQ_NL_PATH}" hreflang="nl" lang="nl">Nederlands</a>.`,
    real: ["Test money only: no bill has been paid with real money.", "Every answer is held to our code, a record or a published text by a test."],
  },
  nl: {
    title: "Vragen", description: "Wat een CFO, een boekhouder, een ondernemer, IT, een privacyfunctionaris en een bank vragen voor ze Purser gebruiken, elk met een eerlijk antwoord en een manier om het na te gaan.",
    h1: "Wat mensen vragen voordat ze ons een betaling toevertrouwen.",
    lead: "Purser werkt alleen met testgeld, en niemand betaalt er al echte rekeningen mee. Dit zijn de eerlijke antwoorden, de moeilijkste eerst.",
    find: "Zoek in de vragen", jump: "Of ga naar de vragen van", or: "of", more: "Meer", check: "Ga het zelf na:",
    one: "1 vraag past.", many: "{n} vragen passen.", near: "Geen vraag heeft al die woorden. Deze komen het dichtst in de buurt.", none: "Geen vraag heeft die woorden. Vraag het een mens: hoe dat gaat, staat onderaan deze pagina.",
    end: "Staat je vraag er niet bij?", endP: `Stel hem op <a href="/business#pilot">de pilotpagina</a> (Engels): een mens leest hem en antwoordt binnen drie werkdagen.`, print: "Druk alle vragen en antwoorden af",
    other: `This page in <a href="${FAQ_PATH}" hreflang="en" lang="en">English</a>.`,
    real: ["Alleen testgeld: er is geen rekening met echt geld betaald.", "Een test houdt elk antwoord tegen onze code, een record of een gepubliceerde tekst."],
  },
} as const;

const questionHtml = (f: Faq, lang: FaqLang, open: boolean) => {
  const w = WORDS[lang], [first, rest] = f.a[lang];
  const more = `<p>${esc(rest)}</p><p class="fq-check">${esc(w.check)} <a href="${esc(f.check.url)}">${esc(f.check[lang])}</a>.</p>`;
  return `<article class="fq-q" id="${esc(f.id)}" data-also="${esc(f.also)}"><h3><a href="#${esc(f.id)}">${esc(f.q[lang])}</a></h3>
${open ? `<p>${esc(first)}</p>${more}` : `<details><summary>${esc(first)} <span class="fq-w">${esc(w.more)}</span></summary>${more}</details>`}</article>`;
};

// The page's own script: open a question by its address, search, print. It writes only text and the hidden attribute.
const js = (lang: FaqLang) => String.raw`(function(){
var W=${JSON.stringify({ one: WORDS[lang].one, many: WORDS[lang].many, near: WORDS[lang].near, none: WORDS[lang].none })};
var qs=[].slice.call(document.querySelectorAll('.fq-q')),groups=[].slice.call(document.querySelectorAll('.fq-group'));
var form=document.querySelector('.fq-find'),input=document.getElementById('fq-in'),said=document.getElementById('fq-said'),jump=document.querySelector('.fq-jump');
function plain(s){return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ')}
var SKIP=' a an and are at be by can do does for from go has have how i if in is it its me my of on or our so that the their them they this to us was we what when where which who why will with you your aan al als bij dan dat de die dit door een en er haar hebben heb heeft het hij hoe hun ik in is ik je jij jouw jullie kan kunnen maar me met mijn mij na naar nog nu of om onze ons ook op over te tot u uit uw van voor waar waarom wanneer wat we wel welke wie wij wil worden wordt ze zij zijn ';
var hay=qs.map(function(q){return ' '+plain(q.textContent+' '+q.getAttribute('data-also'))+' '});
function stem(w){return w.length>5?w.slice(0,Math.max(5,w.length-2)):w}
function show(keep){qs.forEach(function(q,i){q.hidden=!keep[i]});groups.forEach(function(g){g.hidden=![].some.call(g.querySelectorAll('.fq-q'),function(q){return !q.hidden})})}
function find(){var all=plain(input.value).split(' ').filter(Boolean),ws=all.filter(function(w){return w.length>1&&SKIP.indexOf(' '+w+' ')<0}).map(stem);
  jump.hidden=ws.length>0;if(!ws.length){show(qs.map(function(){return true}));said.textContent='';return}
  var n=hay.map(function(h){return ws.filter(function(w){return h.indexOf(' '+w)>=0||(w.length>4&&h.indexOf(w)>=0)}).length}),top=Math.max.apply(null,n),full=top===ws.length;
  var keep=n.map(function(x){return top>0&&x===top}),c=keep.filter(Boolean).length;show(keep);
  said.textContent=!top?W.none:!full?W.near:c===1?W.one:W.many.replace('{n}',String(c))}
function here(){var id='';try{id=decodeURIComponent(location.hash.slice(1))}catch(e){}var q=id&&document.getElementById(id);if(!q||!q.classList.contains('fq-q'))return;
  if(q.hidden){input.value='';find()}var d=q.querySelector('details');if(d)d.open=true;q.scrollIntoView()}
form.hidden=false;form.addEventListener('submit',function(e){e.preventDefault();find()});input.addEventListener('input',find);
qs.forEach(function(q){q.querySelector('h3 a').addEventListener('click',function(e){var d=q.querySelector('details');if(d&&location.hash==='#'+q.id){e.preventDefault();d.open=!d.open}})});
addEventListener('hashchange',here);here();
var shut=[];addEventListener('beforeprint',function(){shut=qs.map(function(q){return q.querySelector('details')}).filter(function(d){return d&&!d.open});shut.forEach(function(d){d.open=true})});
addEventListener('afterprint',function(){shut.forEach(function(d){d.open=false});shut=[]});
var p=document.querySelector('.fq-print');p.hidden=false;p.addEventListener('click',function(){print()});
})();`;

/** The page, in one language. */
export function faqPage(lang: FaqLang = "en"): string {
  const w = WORDS[lang], path = lang === "nl" ? FAQ_NL_PATH : FAQ_PATH, onPage = FAQ.filter((f) => f.group);
  const people = FAQ_GROUPS.slice(1).map((g) => `<a href="#for-${g.id}">${esc(g.who[lang])}</a>`);
  const body = `<main class="fq"><div class="wrap"><div class="fq-col">
<h1>${esc(w.h1)}</h1>
<p class="lead">${esc(w.lead)}</p>
<form class="fq-find" role="search" hidden><label for="fq-in">${esc(w.find)}</label><input id="fq-in" type="search" autocomplete="off" spellcheck="false" aria-describedby="fq-said"><p class="fq-said" id="fq-said" role="status"></p></form>
<p class="fq-jump">${esc(w.jump)} ${people.slice(0, -1).join(", ")} ${esc(w.or)} ${people.at(-1)!}.</p>
${FAQ_GROUPS.map((g, i) => `<section class="fq-group" id="for-${g.id}" aria-labelledby="for-${g.id}-h"><h2 id="for-${g.id}-h">${esc(g.h[lang])}</h2>
${onPage.filter((f) => f.group === g.id).map((f) => questionHtml(f, lang, i === 0)).join("\n")}</section>`).join("\n")}
<section class="fq-end" aria-labelledby="fq-end-h"><h2 id="fq-end-h">${esc(w.end)}</h2><p>${w.endP}</p><p>${w.other}</p><button type="button" class="fq-print" hidden>${esc(w.print)}</button></section>
</div></div></main>`;
  const jsonLd = [{ "@context": "https://schema.org", "@type": "WebPage" }, { "@context": "https://schema.org", "@type": "FAQPage", inLanguage: lang, mainEntity: onPage.map((f) => ({ "@type": "Question", name: f.q[lang], acceptedAnswer: { "@type": "Answer", text: answerText(f, lang) } })) }];
  const html = page({ title: w.title, description: w.description, path, tab: null, lang, css: CSS, body, js: js(lang), stage: false, jsonLd, source: "Source: src/lib/faq.ts, rendered by src/redesign/faqPage.ts.", real: [...w.real] });
  // Served one level down, /nl/faq reaches the site's files from the root, as /answers/<slug> does.
  return lang === "nl" ? html.replace(/(href|src)="(?!https?:|#|\/|data:|mailto:)/g, '$1="/').replace(/url\(assets\//g, "url(/assets/") : html;
}
