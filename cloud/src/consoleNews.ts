// What's new in the console: the page #/whats-new (under Help, and in More on a phone) and one line on Home after an
// update. The items are ./whatsNew.ts; every one is set as text, never as HTML.
//
// - The line shows once for each release, under whatever needs this person, and closes with its button. It is not a
//   pop-up, takes no focus and is not read out by itself.
// - Seen is kept in this browser, for this person: the newest release's day and nothing else. A first visit is told
//   nothing, and neither is a browser that keeps nothing. A guest of the demo and a company with nothing in it yet do not get the line.
import { NEWS } from "./whatsNew.js";

export const NEWS_WORDS = {
  en: { h: "What's new", lede: "What changed in the portal, newest first. Payments here are test money.", line: "Purser was updated.", see: "See what's new", close: "Close" },
  nl: { h: "Wat is er nieuw", lede: "Wat er in het portaal veranderde, het nieuwste eerst. Betalingen zijn hier testgeld.", line: "Purser is bijgewerkt.", see: "Bekijk wat er nieuw is", close: "Sluiten" },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const NEWS_JS = String.raw`
${/* --- What's new (./consoleNews.ts) --------------------------------------------------------------------------------------- */""}
const WN_W=` + json(NEWS_WORDS) + String.raw`,NEWS=` + json(NEWS) + String.raw`;
const wn=(k)=>WN_W[NL?'nl':'en'][k];
const WN={who:null,show:false};
const wnKey=(m)=>'purser.cloud.news.'+m.user.id;
function wnSeen(m){WN.show=false;if(!m.user||m.demo||!NEWS.length)return;WN.who=m.user.id;try{localStorage.setItem(wnKey(m),NEWS[0].date)}catch(e){}}
${/* The line on Home, or nothing. Seen from the moment it is drawn; it stays on this page until it is closed or read. */""}
function newsLine(m){
  if(!m.user||m.demo||!NEWS.length)return null;
  if(WN.who!==m.user.id){let was='';try{was=localStorage.getItem(wnKey(m))||''}catch(e){}WN.who=m.user.id;${/* A first visit in this browser: nothing changed for this person yet, and what is new is new to them anyway. */""}
    if(!was)wnSeen(m);WN.show=!!was&&was<NEWS[0].date}
  if(!WN.show)return null;wnSeen(m);WN.show=true;
  const a=el('a','',wn('see'));a.href='#/whats-new';
  const x=el('button','wn-x',ic('x'));x.type='button';x.setAttribute('aria-label',wn('close'));
  const box=el('div','wn-line',[el('p','',[wn('line')+' ',a]),x]);box.id='news';
  x.onclick=()=>{WN.show=false;box.remove();const h=view().querySelector('h1');if(h){h.tabIndex=-1;h.focus({preventScroll:true})}};
  return box}
${/* An item's link, when this person can see where it goes: a setting only for whoever sees that setting. */""}
function newsHref(i,m){const at=/^#\/settings\?at=([a-z-]+)$/.exec(i.href||'');if(!at)return i.href||null;
  return SET_LIST.some((s)=>s.cards.some((c)=>c.id===at[1]&&SET_SEE[c.see](m)))?i.href:null}
async function newsView(){const onPage=running();
  title(wn('h'));const m=await me();wnSeen(m);
  const out=[head(wn('h'),wn('lede'))];
  for(const r of NEWS)out.push(el('div','lab',el('h2','',stampDay(Date.parse(r.date+'T12:00:00Z')))),el('ul','card rows wn',r.items.map((i)=>{
    const words=el('span','wn-t',i[NL?'nl':'en']),href=newsHref(i,m);if(!href)return el('li','row-s',words);
    const a=el('a','row-s',[words,el('span','wn-go',[/^#\/welcome/.test(href)?(NL?'Je eerste stappen':'Your first steps'):tabName(href.slice(2).split('?')[0]),ic('chevron-right')])]);a.href=href;return el('li','',a)})));
  ${/* From the top: a phone comes here from the foot of More, and the first line says it is test money. */""}
  if(!onPage())return;view().replaceChildren(...out);scrollTo(0,0)}
`;

export const NEWS_CSS = `
${/* What's new (./consoleNews.ts): a quiet line on Home, and a list. */ ""}
.wn-line { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 26px 0 0; padding: 6px 6px 6px 18px; border: 1px solid var(--border); border-radius: 12px; color: var(--muted); font-size: 15px; } .wn-line p { margin: 0; } .wn-line a { color: var(--text); font-weight: 600; text-underline-offset: 3px; }
.wn-x { flex: none; display: grid; place-items: center; width: 44px; height: 44px; border: 0; border-radius: 9px; background: none; color: var(--muted); cursor: pointer; } .wn-x:hover { background: var(--sunken); color: var(--text); } .wn-x svg { width: 16px; height: 16px; }
ul.wn { list-style: none; margin: 0; } ul.wn > li + li { border-top: 1px solid var(--border); } ul.wn .row-s { justify-content: space-between; border-top: 0; } .wn-t { flex: 1 1 auto; color: var(--text); min-width: 0; font-size: 16px; line-height: 1.45; max-width: 68ch; } .wn-go { flex: none; display: inline-flex; align-items: center; gap: 4px; color: var(--muted); font-size: 14px; font-weight: 560; } .wn-go svg { width: 14px; height: 14px; }
@media (max-width: 760px) { .wn-t { flex-basis: 100%; } }
`;
