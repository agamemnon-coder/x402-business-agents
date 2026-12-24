// The "?" on every page of the portal (24 Dec 2026, the owner: "better faq"): the two or three questions that belong to
// the page on the screen, answered right there, in the menu that has the guides and the status under them. The words and
// which page they belong to come from the one file of questions (src/lib/faq.ts), which /faq and Ask Purser read too.
// Drawn once per page (hashchange), so the menu's own keys (arrows, Escape) find them; an answer opens in its place.
import { answerText, FAQ, FAQ_SCREEN_DEFAULT, FAQ_SCREENS, type FaqLang } from "../../src/lib/faq.js";
import { FAQ_NL_PATH, FAQ_PATH } from "../../src/lib/seo.js";

const used = new Set([...FAQ_SCREEN_DEFAULT, ...Object.values(FAQ_SCREENS).flat()]);
const APP = "https://app.purseragent.com/";
/** [question, answer, the link's words, its address: a page of the portal as #/page]. */
const words = (lang: FaqLang) => Object.fromEntries(FAQ.filter((f) => used.has(f.id)).map((f) => [f.id, [f.q[lang], answerText(f, lang), f.check[lang], f.check.url.replace(APP, "")]]));
const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const FAQ_JS = `
const HQ=NL?${json(words("nl"))}:${json(words("en"))},HQ_AT=${json(FAQ_SCREENS)},HQ_ELSE=${json(FAQ_SCREEN_DEFAULT)};
` + String.raw`
function helpHere(){const m=$('#helpmenu');if(!m)return;const tab=(location.hash.split('/')[1]||'').split('?')[0],ids=Object.prototype.hasOwnProperty.call(HQ_AT,tab)?HQ_AT[tab]:HQ_ELSE;
  const qs=ids.map((id)=>{const [q,a,w,u]=HQ[id],here=u.startsWith('#'),l=el('a','',[w]);l.href=u;if(!here){l.target='_blank';l.rel='noopener noreferrer'}
    const own=here&&u==='#/'+tab;return el('details','',[el('summary','',q),el('p','',a),own?null:el('p','',l)])});
  const all=outLink(NL?'Alle vragen':'All questions',NL?'` + FAQ_NL_PATH + String.raw`':'` + FAQ_PATH + String.raw`');all.className='hq-all';
  const old=m.querySelector('.hq'),box=el('div','hq',[el('p','hq-h',NL?'Vragen bij deze pagina':'Questions about this page'),...qs]);
  if(old)old.replaceWith(box);else m.prepend(box,all)}
helpHere();addEventListener('hashchange',helpHere);
`;

export const FAQ_CSS = `
#helpmenu:not([hidden]) { display: flex; flex-direction: column; } #helpmenu > * { flex: none; } #helpmenu > .hq { order: -2; } #helpmenu > .hq-all { order: -1; }
#helpmenu { width: 400px; max-height: calc(100vh - 90px); overflow-y: auto; }
.hq { padding: 8px 12px 6px; } .hq-h { margin: 0 0 4px; color: var(--muted); font-size: 14px; }
.hq summary { display: flex; align-items: center; min-height: 44px; padding: 6px 0; list-style: none; font: 600 16px/1.35 var(--face); cursor: pointer; } .hq summary::-webkit-details-marker { display: none; }
.hq summary:hover { text-decoration: underline; text-underline-offset: 3px; } .hq details + details { border-top: 1px solid var(--border); }
.hq details > p { margin: 0 0 12px; font-size: 15px; line-height: 1.55; } .hq details a { color: var(--text); text-decoration: underline; text-underline-offset: 3px; }
#helpmenu > .hq-all { border-top: 1px solid var(--border); border-radius: 0; }
@media (max-width: 1023px) {
  .ctop > .tm-w:has(> #helpbtn) { display: block; } #helpbtn { width: 44px; height: 44px; }
  #helpmenu { position: fixed; top: 64px; left: 12px; right: 12px; width: auto; max-height: calc(100dvh - 64px - var(--tabbar) - 24px); } #helpmenu > a { min-height: 48px; }
}
`;
