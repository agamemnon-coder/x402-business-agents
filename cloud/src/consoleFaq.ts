// The "?" on every page of the portal (24 Dec 2026, the owner: "better faq"): the two or three questions that belong to
// the page on the screen, answered right there, in the menu that has the guides and the status under them. The words and
// which page they belong to come from the one file of questions (src/lib/faq.ts), which /faq and Ask Purser read too.
// The answers are a file of their own (HELP_PATHS), one per language: asked for when somebody points at, focuses or opens
// the "?", never with the page. It is data: every word is set as text, and only a page of the portal or an https address
// becomes a link. When it does not come, the menu says so, with "Try again"; the guides and the status stay under it.
import { createHash } from "node:crypto";
import { answerText, FAQ, FAQ_SCREEN_DEFAULT, FAQ_SCREENS, type FaqLang } from "../../src/lib/faq.js";
import { FAQ_NL_PATH, FAQ_PATH } from "../../src/lib/seo.js";
import { IMMUTABLE_CACHE } from "../../src/ui/assetVersions.js";

const used = new Set([...FAQ_SCREEN_DEFAULT, ...Object.values(FAQ_SCREENS).flat()]);
const APP = "https://app.purseragent.com/";
/** q: id to [question, answer, the link's words, its address: a page of the portal as #/page]; at: a page's ids; rest: any other page's. */
const words = (lang: FaqLang) => ({ q: Object.fromEntries(FAQ.filter((f) => used.has(f.id)).map((f) => [f.id, [f.q[lang], answerText(f, lang), f.check[lang], f.check.url.replace(APP, "")]])), at: FAQ_SCREENS, rest: FAQ_SCREEN_DEFAULT });
const file = (lang: FaqLang) => { const body = JSON.stringify(words(lang)); return { body, version: createHash("sha256").update(body).digest("hex").slice(0, 12) }; };
const HELP_FILES = { "/assets/help-en.json": file("en"), "/assets/help-nl.json": file("nl") };
export const HELP_PATHS = Object.keys(HELP_FILES) as (keyof typeof HELP_FILES)[];

/** The answers of one language, or null for any other path. An address with another version gets today's words, not kept. */
export function helpResponse(url: URL): Response | null {
  const f = HELP_PATHS.includes(url.pathname as keyof typeof HELP_FILES) ? HELP_FILES[url.pathname as keyof typeof HELP_FILES] : null;
  return f && new Response(f.body, { status: 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": url.searchParams.get("v") === f.version ? IMMUTABLE_CACHE : "no-cache",
    "x-content-type-options": "nosniff", "cross-origin-resource-policy": "same-origin", "content-security-policy": "default-src 'none'; frame-ancestors 'none'", "referrer-policy": "no-referrer", "strict-transport-security": "max-age=31536000; includeSubDomains" } });
}
const address = (lang: FaqLang) => `/assets/help-${lang}.json?v=${HELP_FILES[`/assets/help-${lang}.json`].version}`;

export const FAQ_JS = `
const HELP_URL=NL?'${address("nl")}':'${address("en")}',HELP_ALL=NL?'${FAQ_NL_PATH}':'${FAQ_PATH}';
` + String.raw`
let HELP=null,HELP_ASKED=null;
const helpGet=()=>HELP_ASKED||(HELP_ASKED=fetch(HELP_URL,{signal:AbortSignal.timeout(15000)}).then((r)=>{if(!r.ok)throw new Error('help');return r.json()}).then((d)=>{HELP=d},(e)=>{HELP_ASKED=null;throw e}));
function helpOne(id,tab){const [q,a,w,u]=HELP.q[id],here=u.startsWith('#/'),l=el('a','',[w]);if(here||u.startsWith('https://'))l.href=u;if(!here){l.target='_blank';l.rel='noopener noreferrer'}
  return el('details','',[el('summary','',q),el('p','',a),here&&u==='#/'+tab?null:el('p','',l)])}
${/* The menu's first part, as things are: the questions of this page, or one line while they come or when they did not. */""}
function helpDraw(failed){const m=$('#helpmenu');if(!m)return;const tab=(location.hash.split('/')[1]||'').split('?')[0],old=m.querySelector('.hq'),on=document.activeElement,held=!!(on&&on.closest&&on.closest('.hq'));
  const name=NL?'Vragen bij deze pagina':'Questions about this page',box=el('div','hq',[el('p','hq-h',name)]);box.tabIndex=-1;box.setAttribute('role','group');box.setAttribute('aria-label',name);
  if(HELP)box.append(...(Object.prototype.hasOwnProperty.call(HELP.at,tab)?HELP.at[tab]:HELP.rest).map((id)=>helpOne(id,tab)));
  else{const p=el('p','hq-say',failed?(NL?'De antwoorden zijn niet geladen. Controleer je verbinding.':'The answers did not load. Check your connection.'):(NL?'Antwoorden laden…':'Loading the answers…'));p.id='hq-say';p.setAttribute('role','status');box.append(p);box.setAttribute('aria-describedby','hq-say');
    if(failed){const b=btn(NL?'Opnieuw proberen':'Try again');b.setAttribute('aria-describedby','hq-say');b.onclick=(e)=>{e.stopPropagation();b.focus();helpOpen()};box.append(b)}}
  if(old)old.replaceWith(box);else{const all=outLink(NL?'Alle vragen':'All questions',HELP_ALL);all.className='hq-all';m.prepend(box,all)}
  if(held)(box.querySelector('summary,button')||box).focus()}
${/* Opened: the focus waits in the part that is loading, and goes to the first question once it is there. */""}
function helpOpen(){const m=$('#helpmenu');if(HELP)return;helpDraw();const box=m.querySelector('.hq');if(!m.hidden)box.focus();helpGet().then(()=>helpDraw(),()=>helpDraw(true))}
{const b=$('#helpbtn');if(b&&$('#helpmenu')){helpDraw();for(const k of ['pointerenter','focus','touchstart'])b.addEventListener(k,()=>{if(!HELP)helpGet().then(()=>helpDraw(),()=>{})},{passive:true});
  b.addEventListener('click',()=>{if(!$('#helpmenu').hidden)helpOpen()});addEventListener('hashchange',()=>helpDraw())}}
`;

export const FAQ_CSS = `
#helpmenu:not([hidden]) { display: flex; flex-direction: column; } #helpmenu > * { flex: none; } #helpmenu > .hq { order: -2; } #helpmenu > .hq-all { order: -1; }
#helpmenu { width: 400px; max-height: calc(100vh - 90px); overflow-y: auto; }
.hq { padding: 8px 12px 6px; } .hq-h { margin: 0 0 4px; color: var(--muted); font-size: 14px; }
.hq summary { display: flex; align-items: center; min-height: 44px; padding: 6px 0; list-style: none; font: 600 16px/1.35 var(--face); cursor: pointer; } .hq summary::-webkit-details-marker { display: none; }
.hq summary:hover { text-decoration: underline; text-underline-offset: 3px; } .hq details + details { border-top: 1px solid var(--border); }
.hq details > p { margin: 0 0 12px; font-size: 15px; line-height: 1.55; } .hq details a { color: var(--text); text-decoration: underline; text-underline-offset: 3px; }
#helpmenu .hq:focus { outline: none; } .hq-say { margin: 0 0 8px; font-size: 15px; line-height: 1.55; } .hq .btn { min-height: 44px; margin: 0 0 8px; }
#helpmenu > .hq-all { border-top: 1px solid var(--border); border-radius: 0; }
@media (max-width: 1023px) {
  .ctop > .tm-w:has(> #helpbtn) { display: block; } #helpbtn { width: 44px; height: 44px; }
  #helpmenu { position: fixed; top: 64px; left: 12px; right: 12px; width: auto; max-height: calc(100dvh - 64px - var(--tabbar) - 24px); } #helpmenu > a { min-height: 48px; }
}
`;
