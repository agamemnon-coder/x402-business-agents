// "Check your last year": a company chooses the audit file (XAF) of its own bookkeeping and sees what to look at again.
//
// NOT LIVE: no route, no link, no sitemap entry. The owner sees it first. When it is served, serve it with
// auditCheckCsp(html) and without the site's page-view counter: the page promises that it sends nothing.
//
// The file never leaves the computer. The reader and the check (src/auditfile/read.ts, check.ts) run as the page's own
// script, the same source the tests run; the policy has connect-src 'none' and form-action 'none', nothing is stored,
// and test/browser/audit-check.check.ts fails on any request after the file is chosen. Every word from the file goes
// into the page as text (textContent), never as HTML.

import { createHash } from "node:crypto";
import { browserCode } from "./browserCode.js";
import { KIT_CSS } from "./siteKit.js";
import { esc, icon, page } from "./ui.js";

type Lang = "nl" | "en";

const WORDS = {
  nl: {
    title: "Controleer je vorige jaar", description: "Kies de auditfile van je boekhouding en zie welke boekingen je nog eens moet bekijken. Je bestand blijft op je computer.",
    h1: "Controleer je vorige jaar", lead: "Kies de auditfile (XAF) uit je boekhouding. Je ziet welke facturen en betalingen je nog eens moet bekijken.",
    stays: "Je bestand blijft op je computer. Er wordt niets verstuurd en niets bewaard.",
    choose: "Kies je bestand", again: "Kies een ander bestand", tryIt: "Of probeer een verzonnen bedrijf:", small: "Klein bedrijf", big: "Groter bedrijf",
    where: "Waar vind ik dat bestand?", whereNote: "Kies versie 3.2 of 4.0. Is het een zip-bestand, pak het dan eerst uit.",
    lacks: "Wat staat er niet in?", lacksNote: "Een auditfile heeft geen scans van facturen. Vaak staan er geen rekeningnummers van leveranciers in. Dan is niet te zien of een rekening veranderde. Bij je uitkomst staat wat in jouw bestand ontbreekt.",
    look: "Kijk hiernaar", reason: "Dit hoeven geen fouten te zijn. Vaak is er een goede reden. Zoek de boeking op en kijk.",
    groups: { bills: "Facturen en betalingen", suppliers: "Leveranciers en rekeningen", once: "Rond bedrag, één keer" },
    none: "Hier is niets gezien.", not: "Wat dit niet controleert", print: "Print op één A4",
    booking: "boeking", madeUp: "Voorbeeld met een verzonnen bedrijf.", reading: "Lezen", checked: "Bekeken: {b} facturen, {p} betalingen, {s} leveranciers.",
    more: "En nog {n}. Op het scherm staan ze allemaal.", moreScreen: "En nog {n}.", broken: "Dit bestand kon niet worden gelezen.",
  },
  en: {
    title: "Check your last year", description: "Choose the audit file of your books and see which bookings to look at again. Your file stays on your computer.",
    h1: "Check your last year", lead: "Choose the audit file (XAF) from your bookkeeping. You see which bills and payments to look at again.",
    stays: "Your file stays on your computer. Nothing is sent and nothing is kept.",
    choose: "Choose your file", again: "Choose another file", tryIt: "Or try a made-up company:", small: "Small firm", big: "Larger firm",
    where: "Where do I find that file?", whereNote: "Choose version 3.2 or 4.0. If it is a zip file, unpack it first.",
    lacks: "What does it not hold?", lacksNote: "An audit file has no scans of bills. Often it has no account numbers of suppliers. Then a changed account cannot be seen. Your result says what is missing in your file.",
    look: "Look at this", reason: "These need not be mistakes. There is often a good reason. Find the booking and look.",
    groups: { bills: "Bills and payments", suppliers: "Suppliers and accounts", once: "Round amount, used once" },
    none: "Nothing was seen here.", not: "What this does not check", print: "Print on one A4",
    booking: "booking", madeUp: "Example with a made-up company.", reading: "Reading", checked: "Looked at: {b} bills, {p} payments, {s} suppliers.",
    more: "And {n} more. The screen shows them all.", moreScreen: "And {n} more.", broken: "This file could not be read.",
  },
} as const;

/** Where the packages keep the export, from their own help pages, read on 24 December 2026 (docs/auditfile.md has the links). */
const MENUS: [string, string][] = [
  ["AFAS Profit", "Financial / Management / Audit file / XML audit file"], ["e-Boekhouden.nl", "Beheer > Exporteren > Auditfile"], ["Moneybird", "Instellingen > Boekhouding > Boekhouding exporteren"],
  ["Rompslomp", "Instellingen > Exporteren > Huidig boekjaar exporteren als auditfile"], ["Twinfield", "Financiële professionals > Jaarafsluiting > Auditfiles"], ["Yuki", "Financials > Export"],
];

const CSS = `${KIT_CSS}
.ac{padding-bottom:48px;color:var(--text);}
.ac h1{max-width:14em;} .ac .ac-lead{margin:0;max-width:34em;font-size:18px;line-height:1.5;}
.ac p{margin:0;font-size:16px;line-height:1.5;color:var(--text);}
.ac-stays{display:flex;gap:10px;align-items:center;font-weight:600;} .ac-stays svg{flex:none;color:var(--accent);}
.ac-pick{display:flex;flex-wrap:wrap;gap:12px;align-items:center;} .ac-pick input{position:absolute;width:1px;height:1px;opacity:0;}
.ac-pick label.btn{cursor:pointer;} .ac-pick input:focus-visible+label{outline:3px solid var(--accent);outline-offset:3px;}
#ac-out:focus{outline:none;} .ac .sk-hero{padding-top:clamp(24px,4vw,56px);} .ac-intro details+details{margin-top:-20px;} .ac details p{padding-bottom:12px;}
.ac details{border-top:1px solid var(--line);} .ac summary::after{content:"+";margin-left:auto;font-size:22px;} .ac details[open]>summary::after{content:"–";} .ac summary{cursor:pointer;min-height:48px;display:flex;align-items:center;font-size:16px;}
.ac dl{margin:0 0 12px;display:grid;gap:10px;font-size:16px;line-height:1.45;} .ac dt{font-weight:600;} .ac dd{margin:0;overflow-wrap:anywhere;}
#ac-say:empty{display:none;} #ac-say{padding:16px 18px;border:1px solid var(--line);border-radius:14px;background:var(--card);}
#ac-out{display:grid;gap:28px;} #ac-out[hidden]{display:none;}
.ac-top{display:flex;flex-wrap:wrap;gap:12px 24px;align-items:flex-start;justify-content:space-between;} .ac-top>div{display:grid;gap:8px;min-width:0;flex:1 1 320px;} .ac-top h2{margin:0;overflow-wrap:anywhere;}
.ac-g{display:grid;gap:4px;} .ac-g h3{margin:0;font-size:20px;display:flex;gap:10px;align-items:baseline;} .ac-g h3 span{color:var(--accent);font-variant-numeric:tabular-nums;}
.ac-g ol{list-style:none;margin:0;padding:0;} .ac-g>ol>li{padding:14px 0;border-top:1px solid var(--line);display:grid;gap:8px;}
.ac-g li p{overflow-wrap:anywhere;} .ac-rows{list-style:none;margin:0;padding:0;display:grid;gap:4px;font-size:16px;line-height:1.45;font-variant-numeric:tabular-nums;}
.ac-rows li{padding-left:14px;border-left:3px solid var(--line);overflow-wrap:anywhere;}
.ac-not ul{margin:0;padding-left:20px;display:grid;gap:6px;font-size:16px;line-height:1.5;} .ac-paper{display:none;}
@media (max-width:560px){.ac-pick .btn{flex:1 1 100%;justify-content:center;}}
@page{size:A4;margin:10mm;}
@media print{
:root{--bg:#fff;--card:#fff;--text:#000;--line:#999;--accent:#000;color-scheme:light;}
html,body{background:#fff!important;} header.top,footer.foot,.ac-intro,.ac-btns,#ac-say,body>:not(main){display:none!important;}
main.sk .wrap{max-width:none;padding:0;margin:0;} .ac{padding:0;} #ac-out{gap:7px;}
.ac-top h2{font-size:15pt;} .ac p,.ac-not ul,.ac-rows{font-size:8.5pt;line-height:1.25;} .ac-top>div{gap:2px;} .ac-g h3{font-size:10.5pt;}
.ac-g{gap:1px;} .ac-g>ol>li{padding:2.5px 0;gap:0;} .ac-rows{display:block;} .ac-rows li{display:inline;padding:0;border:0;} .ac-rows li:not(:last-child)::after{content:"; ";}
.ac-screen{display:none!important;} .ac-paper{display:block;} .ac-not ul{gap:0;}
}
`;

/** The page's own script; the reader, the check and the examples stand before it, each in a scope of its own. */
const UI_JS = `
var W=JSON.parse(document.getElementById('run-data').textContent),L=W.lang,T=W.words;
var $=function(id){return document.getElementById(id)},say=$('ac-say'),out=$('ac-out'),turn=0;
function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e}
function fill(s,o){return s.replace(/\\{(\\w)\\}/g,function(m,k){return String(o[k])})}
function rowText(r,cur){var p=[];if(r.date)p.push(C.dayText(r.date,L));if(r.cents!==null)p.push(C.moneyText(r.cents,cur,L));if(r.number)p.push(r.number);p.push(T.booking+' '+r.booking);return p.join(' · ')}
function show(facts,rep,example){
  out.textContent='';
  var top=el('div','ac-top'),t=el('div');t.append(el('h2','',T.look+(facts.company?': '+facts.company:'')));
  if(example)t.append(el('p','',T.madeUp));
  t.append(el('p','',T.reason),el('p','',fill(T.checked,{b:rep.counts.bills,p:rep.counts.payments,s:rep.counts.suppliers})));
  var b=el('button','btn ac-btns',T.print);b.type='button';b.addEventListener('click',function(){window.print()});top.append(t,b);out.append(top);
  ['bills','suppliers','once'].forEach(function(g){
    var all=rep.findings.filter(function(x){return x.group===g}),max={bills:12,suppliers:6,once:3}[g],s=el('section','ac-g'),h=el('h3','',T.groups[g]+' ');
    s.dataset.group=g;h.append(el('span','',String(all.length)));s.append(h);
    if(!all.length)s.append(el('p','',T.none));
    var ol=el('ol');
    all.slice(0,300).forEach(function(x,i){
      var li=el('li',i>=max?'ac-screen':'');li.dataset.kind=x.kind;li.append(el('p','',x.say[L]));
      if(x.rows.length){var u=el('ul','ac-rows');x.rows.forEach(function(r,j){u.append(el('li',j>=3?'ac-screen':'',rowText(r,facts.currency)))});li.append(u)}
      ol.append(li)});
    if(all.length)s.append(ol);
    if(all.length>300)s.append(el('p','ac-screen',fill(T.moreScreen,{n:all.length-300})));
    if(all.length>max)s.append(el('p','ac-paper',fill(T.more,{n:all.length-max})));
    out.append(s)});
  var n=el('section','ac-g ac-not');n.append(el('h3','',T.not));var ul=el('ul');rep.notChecked.forEach(function(x){ul.append(el('li','',x[L]))});n.append(ul);out.append(n);
  out.hidden=false;say.textContent='';$('ac-pick-l').textContent=T.again;out.focus({preventScroll:true});out.scrollIntoView({block:'start'});
}
async function read(file,example){
  var my=++turn,size=file.size,step=1048576;out.hidden=true;out.textContent='';say.textContent=T.reading+'…';
  async function* pieces(){for(var at=0;at<size;at+=step){var b=await file.slice(at,at+step).arrayBuffer();if(my!==turn)return;say.textContent=T.reading+'… '+Math.min(100,Math.round(100*at/size))+'%';yield new Uint8Array(b)}}
  try{var facts=await R.readAuditFile(size,pieces());if(my!==turn)return;show(facts,C.check(facts),example)}
  catch(e){if(my!==turn)return;out.hidden=true;say.textContent=e&&e.say?e.say[L]:T.broken}
}
var input=$('ac-file');
input.addEventListener('change',function(){var f=input.files&&input.files[0];if(f)read(f,false);input.value=''});
$('ac-one').addEventListener('click',function(){read(new Blob([X1.exampleOne().xaf]),true)});
$('ac-two').addEventListener('click',function(){read(new Blob([X2.exampleTwo().xaf]),true)});
$('ac-pick').hidden=false;`;

const scoped = (name: string, file: string, gives: string[]) => `var ${name}=(function(){${browserCode(file)}\nreturn{${gives.join(",")}}})();`;

export function auditCheckPage(lang: Lang = "nl"): string {
  const w = WORDS[lang];
  const body = `<main class="sk"><div class="wrap ac">
<section class="sk-hero ac-intro"><h1>${esc(w.h1)}</h1><p class="ac-lead">${esc(w.lead)}</p>
<p class="ac-stays">${icon("lock", 20)}${esc(w.stays)}</p>
<div class="ac-pick" id="ac-pick" hidden><input type="file" id="ac-file"><label class="btn primary" for="ac-file" id="ac-pick-l">${esc(w.choose)}</label></div>
<div class="ac-pick"><p>${esc(w.tryIt)}</p><button class="btn" type="button" id="ac-one">${esc(w.small)}</button><button class="btn" type="button" id="ac-two">${esc(w.big)}</button></div>
<details><summary>${esc(w.where)}</summary><p>${esc(w.whereNote)}</p><dl>${MENUS.map(([p, m]) => `<div><dt>${esc(p)}</dt><dd>${esc(m)}</dd></div>`).join("")}</dl></details><details><summary>${esc(w.lacks)}</summary><p>${esc(w.lacksNote)}</p></details></section>
<p id="ac-say" role="status" aria-live="polite"></p>
<div id="ac-out" tabindex="-1" hidden></div>
</div></main>`;
  const js = `(function(){"use strict";
${scoped("R", "src/auditfile/read.ts", ["readAuditFile"])}
${scoped("C", "src/auditfile/check.ts", ["check", "dayText", "moneyText"])}
${scoped("X1", "src/auditfile/exampleOne.ts", ["exampleOne"])}
${scoped("X2", "src/auditfile/exampleTwo.ts", ["exampleTwo"])}
${UI_JS}
})();`;
  return page({ title: w.title, description: w.description, tab: null, lang, css: CSS, body, data: { lang, words: w }, js, stage: false, source: lang === "nl" ? "Beide voorbeeldbedrijven zijn verzonnen." : "Both example companies are made up." });
}

/** The page's policy: its own style and script by their hash, and no request, form or worker for that script. Pictures and
 *  fonts of the site itself stay allowed for the header; the browser check holds that none is asked after the file. */
export function auditCheckCsp(html: string): string {
  const hashes = (re: RegExp) => [...html.matchAll(re)].map((m) => `'sha256-${createHash("sha256").update(m[1]!).digest("base64")}'`).join(" ");
  return `default-src 'none'; script-src ${hashes(/<script>([\s\S]*?)<\/script>/g)}; style-src ${hashes(/<style>([\s\S]*?)<\/style>/g)}; img-src 'self'; font-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; worker-src 'none'; require-trusted-types-for 'script'; trusted-types default`;
}
