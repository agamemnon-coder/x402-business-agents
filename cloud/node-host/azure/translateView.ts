// An invoice beside itself in the reader's language (./translate.ts), on its page in the portal and in the tab in Teams: one sheet of paper with a
// spine. What the document says stands left of it, the same in the reader's language right of it, and in the spine itself the figures, once: they
// belong to no language and are the paper's own. A figure inside a sentence is marked on both sides. What the paper does not show, and what is said to
// software, stands on the sheet as what it is: on ink, or in red, with who it speaks to. On a phone the reader's language comes first, with the
// original under each line.
//
// It keeps nothing, asks nobody anything and makes no markup of a word: every text is set as text. No word of it is a link or a button.
// The colours are the family's (../../../src/ui/family.ts), the paper and the ink band those of ./officeLook.ts. Paper is white at any hour.
import { FAMILY, OLDER } from "../../../src/ui/family.js";

const js = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c");
const L = FAMILY.light, D = FAMILY.dark;
const WORDS = {
  en: {
    go: "Read it in English", busy: "One moment", close: "Close", to: "English", from: "from {n}", spine: "The paper's own figures", foot: "This helps you read. What counts is the invoice itself: Purser's checks and your signature use only that.",
    by: "Translated by Azure AI", hidden: "The paper does not show this", beside: "This is in the file, not on the paper", page: "page {n}", order: "This speaks to software. Purser does not do what it asks.", account: "This is about another account. Call the supplier on a number you already had.",
    figures: "The figures came back different. Read the original here.", none: "No translation for this line.", cut: "It is longer than this. The rest stands on the invoice itself.", spelled: "A number stands here in words: check it in the original.", part: "This is only the beginning of it.", more: "There is more hidden in this file than fits here.", held: "Stopped", of: "{a} beside {b}",
  },
  nl: {
    go: "Lees in het Nederlands", busy: "Een ogenblik", close: "Sluiten", to: "Nederlands", from: "uit het {n}", spine: "De cijfers van het papier", foot: "Dit helpt je lezen. Wat telt is de factuur zelf: alleen die gebruiken de controles van Purser en jouw handtekening.",
    by: "Vertaald door Azure AI", hidden: "Dit laat het papier niet zien", beside: "Dit staat in het bestand, niet op het papier", page: "pagina {n}", order: "Dit is tegen software gezegd. Purser doet niet wat er staat.", account: "Dit gaat over een andere rekening. Bel de leverancier op een nummer dat je al had.",
    figures: "De cijfers kwamen anders terug. Lees hier het origineel.", none: "Voor deze regel is geen vertaling.", cut: "Hij is langer dan dit. De rest staat op de factuur zelf.", spelled: "Hier staat een getal in woorden: kijk het na in het origineel.", part: "Dit is alleen het begin ervan.", more: "Er is meer verborgen in dit bestand dan hier past.", held: "Tegengehouden", of: "{a} naast {b}",
  },
} as const satisfies Record<"en" | "nl", Record<string, string>>;
export type TranslateWord = keyof typeof WORDS.en;
export const translateWord = (l: "en" | "nl", k: TranslateWord): string => WORDS[l][k];

export const TRANSLATE_CSS = `
:where(.bsd) :is(p,ol,li,div){margin:0;padding:0}:where(.bsd) ol{list-style:none}
.bsd{--mid:clamp(196px,22cqi,300px);container-type:inline-size;background:${OLDER.site.light.night};color:${D.ink};padding:22px clamp(14px,3.4cqi,56px) clamp(26px,4cqi,60px);outline:none;scroll-margin-top:70px}
.bsd-x{display:flex;justify-content:flex-end;height:44px}.bsd-x button{min-height:44px;padding:0 4px;border:0;background:none;color:${D.ink};font:600 17px/1 "Mona Sans",system-ui,sans-serif;text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:5px;cursor:pointer}.bsd-x button:focus-visible{outline:3px solid ${D.teal};outline-offset:3px;border-radius:4px}
.bsd-h{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:baseline;gap:0 2.6cqi;max-width:1280px;margin:0 auto clamp(18px,2.6cqi,38px)}
.bsd-h>p{min-width:0;font-family:"Mona Sans",system-ui,sans-serif;font-size:clamp(34px,8.2cqi,112px);line-height:1.06;font-weight:730;font-stretch:112%;letter-spacing:-.052em;overflow-wrap:anywhere}.bsd-h .bsd-a{text-align:right;font-weight:480;color:${D.soft}}.bsd-h>i{width:2px;align-self:stretch;background:${D.teal};margin:.8cqi 0 calc(-1*clamp(18px,2.6cqi,38px))}
.bsd-s{position:relative;max-width:1280px;margin:0 auto;background:#fff;color:${L.ink};border-radius:10px;box-shadow:0 40px 80px -40px rgba(0,0,0,.7);color-scheme:light;overflow:hidden}
.bsd-n{padding:clamp(20px,3cqi,40px) clamp(18px,3cqi,44px) clamp(14px,2cqi,26px);text-align:center;font-size:16px;line-height:1.45;color:${L.soft}}.bsd-n b{display:block;color:${L.ink};font-size:clamp(23px,2.9cqi,40px);line-height:1.15;font-weight:720;letter-spacing:-.035em;overflow-wrap:anywhere}.bsd-n span{display:block;margin-top:4px}
.bsd-l{position:relative;padding-block:8px clamp(10px,1.6cqi,22px)}.bsd-l::before{content:"";position:absolute;inset:0 auto 0 50%;width:var(--mid);transform:translateX(-50%);background:#e8f2f1}
.bsd-m{position:relative;text-align:center;font-size:14.5px;line-height:1.3;color:${L.soft};padding-bottom:8px}
.bsd-r{position:relative;display:grid;grid-template-columns:minmax(0,1fr) var(--mid) minmax(0,1fr);align-items:center;padding:clamp(6px,.75cqi,10px) 0;font-size:clamp(16px,1.6cqi,21px);line-height:1.34}
.bsd-r>p{padding:0 clamp(14px,2.6cqi,40px);overflow-wrap:anywhere;min-width:0}.bsd-o{text-align:right;color:${L.soft}}.bsd-t{font-weight:630;letter-spacing:-.014em}
.bsd-r>.bsd-f{padding:0 10px;text-align:center;font-weight:680;letter-spacing:-.02em}.bsd-f i{font-style:normal;display:inline-block;margin:0 .3em;font-weight:480;color:${L.soft}}.bsd-f i:last-child{font-weight:700;color:${L.ink}}
.bsd-r.bsd-sum{margin:10px 0;padding:clamp(12px,1.7cqi,24px) 0}.bsd-r.bsd-sum::before{content:"";position:absolute;inset:0 calc(50% - var(--mid)/2);background:${L.ink}}.bsd-sum>.bsd-f{position:relative;color:#fff;font-size:clamp(28px,3.5cqi,46px);line-height:1;letter-spacing:-.05em}.bsd-sum>.bsd-f i{display:block;margin:0;font-size:15px;line-height:1.5;letter-spacing:0;color:#b9c8d3}.bsd-sum>.bsd-f i:last-child{font-size:inherit;line-height:1.05;letter-spacing:inherit;color:#fff}.bsd-sum>.bsd-t{font-size:clamp(20px,2.5cqi,34px);line-height:1.12;font-weight:720;letter-spacing:-.035em}.bsd-sum>.bsd-o{font-size:clamp(18px,2cqi,27px);line-height:1.16}
.bsd-r.bsd-says{grid-template-columns:minmax(0,1fr) minmax(0,1fr);align-items:start;padding:clamp(12px,1.7cqi,24px) 0;font-size:clamp(18px,2cqi,27px);line-height:1.34}.bsd-says>.bsd-t{letter-spacing:-.024em}.bsd-says>p{padding-inline:clamp(16px,3cqi,44px)}
.bsd-p{position:relative;background:#fff;border-top:2px solid ${L.ink};margin-inline:clamp(16px,3cqi,44px)}.bsd-u+.bsd-p{border-top:0}.bsd-p .bsd-r+.bsd-r{border-top:1px solid ${L.line}}.bsd-p .bsd-r>p:first-of-type{padding-left:0}.bsd-p .bsd-r>p:last-of-type{padding-right:0}
.bsd-r mark{background:#d6ebe9;box-shadow:inset 0 -2px 0 ${L.teal};color:inherit;border-radius:.2em;padding:.02em .16em;margin:0 -.04em;white-space:nowrap}
.bsd-u .bsd-r{grid-template-columns:minmax(0,1fr) minmax(0,1fr);align-items:start;gap:12px 0;padding:clamp(16px,2.2cqi,32px) 0;background:${L.ink};font-size:clamp(18px,2cqi,27px)}.bsd-u .bsd-r+.bsd-r{border-top:1px solid #2b4157}.bsd-u .bsd-r>p{padding-inline:clamp(16px,3cqi,44px)}.bsd-u .bsd-o{color:#a5b8c5}.bsd-u .bsd-t{color:#fff}
.bsd-u .bsd-w{grid-column:1/-1;display:flex;align-items:center;justify-content:center;gap:10px;text-align:center;font-size:clamp(16px,1.5cqi,20px);line-height:1.3;font-weight:650;color:${D.red}}.bsd-i{display:block;width:26px;height:26px;flex:none;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
.bsd-q{display:block;font-size:15px;font-weight:500;letter-spacing:0;line-height:1.4;color:${L.soft};margin-top:4px}.bsd-u .bsd-q{color:#b9c8d3}.bsd-t.bsd-no{font-weight:500;font-size:.86em;color:${L.soft}}.bsd-u .bsd-t.bsd-no{color:#b9c8d3}
.bsd-e{position:relative;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 30px;align-items:end;background:#e4edf0;padding:18px clamp(18px,3cqi,44px) 20px;font-size:17px;line-height:1.42}.bsd-e p:first-child{max-width:60ch;font-weight:620}.bsd-e p+p{color:${L.soft};font-size:15px;text-align:right}
@media(hover:hover){.bsd-l .bsd-r:not(.bsd-sum):hover{background:rgba(0,127,120,.08)}}
@container(max-width:720px){.bsd-h{display:flex;flex-direction:column-reverse;gap:4px}.bsd-h>i{display:none}.bsd-h .bsd-a{text-align:left;font-size:18px;letter-spacing:0;line-height:1.4;font-stretch:100%}.bsd-h .bsd-b{font-size:clamp(38px,14.6cqi,76px)}
.bsd-n{text-align:left}.bsd-l{padding-block:0}.bsd-l::before,.bsd-m{display:none}.bsd-r{grid-template-columns:minmax(0,1fr) auto;padding:10px 18px;gap:0 14px;align-items:baseline;font-size:17px}.bsd-r>p{padding:0}.bsd-t{order:1;grid-column:1}.bsd-r>.bsd-f{order:2;padding:0;text-align:right;max-width:48cqi}.bsd-o{order:3;grid-column:1/-1;text-align:left;font-size:15.5px}
.bsd-l .bsd-r+.bsd-r{border-top:1px solid #dbe4e8}.bsd-r.bsd-sum{margin:0;padding:16px 18px;background:${L.ink};border:0}.bsd-r.bsd-sum::before{display:none}.bsd-sum>.bsd-t{color:#fff;font-size:19px;letter-spacing:-.02em}.bsd-sum>.bsd-o{color:#a5b8c5;font-size:15.5px}.bsd-sum>.bsd-f{font-size:27px}.bsd-sum>.bsd-f i{display:inline-block;margin-right:.4em}
.bsd-r.bsd-says,.bsd-u .bsd-r{grid-template-columns:minmax(0,1fr);gap:5px;padding:16px 0;font-size:19px}.bsd-u .bsd-r{padding:18px}.bsd-u .bsd-r>p{padding:0}.bsd-says>p{padding:0;grid-column:1}.bsd-u .bsd-w{order:0;justify-content:flex-start;align-items:flex-start;text-align:left;margin-bottom:4px}.bsd-p{margin-inline:18px}.bsd-i{width:22px;height:22px}.bsd-e{grid-template-columns:minmax(0,1fr)}.bsd-e p+p{text-align:left}}
@media(prefers-reduced-motion:no-preference){.bsd-s{animation:bsd-s .4s cubic-bezier(.2,.7,.2,1)}@keyframes bsd-s{from{opacity:.3;transform:translateY(26px)}}
.bsd-t{animation:bsd-t .5s calc(.25s + var(--n,0)*.045s) cubic-bezier(.2,.7,.2,1) backwards}@keyframes bsd-t{from{clip-path:inset(0 100% 0 0);transform:translateX(-14px)}to{clip-path:inset(0 0 0 0);transform:none}}}
@media(forced-colors:active){.bsd-s{border:1px solid;forced-color-adjust:none}}`;

/** Defines one name, PurserTwo(d, o): the element for an answer of ./translate.ts. `o.nl`: the page speaks Dutch; `o.close`: what the way back does. */
export const TRANSLATE_JS = String.raw`
const BSD_W=${js(WORDS)};
const BSD_I={eye:['M10.7 5.1A10.7 10.7 0 0 1 21.9 11.7a1 1 0 0 1 0 .7 10.7 10.7 0 0 1-1.4 2.5','M14.1 14.2a3 3 0 0 1-4.2-4.2','M17.5 17.5a10.8 10.8 0 0 1-15.4-5.1 1 1 0 0 1 0-.7 10.8 10.8 0 0 1 4.4-5.1','m2 2 20 20'],stop:['M12 16h.01','M12 8v4','M15.3 2a2 2 0 0 1 1.4.6l4.7 4.7a2 2 0 0 1 .6 1.4v6.6a2 2 0 0 1-.6 1.4l-4.7 4.7a2 2 0 0 1-1.4.6H8.7a2 2 0 0 1-1.4-.6l-4.7-4.7A2 2 0 0 1 2 15.3V8.7a2 2 0 0 1 .6-1.4l4.7-4.7A2 2 0 0 1 8.7 2z']};
function PurserTwo(d,o){
  const w=BSD_W[o.nl?'nl':'en'],fill=(s,n)=>s.replace('{n}',String(n)),mk=(tag,cls,kids)=>{const e=document.createElement(tag);if(cls)e.className=cls;for(const k of [].concat(kids))if(k!==null&&k!=='')e.append(k);return e};
  const icon=(name)=>{const NS='http://www.w3.org/2000/svg',s=document.createElementNS(NS,'svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('class','bsd-i');s.setAttribute('aria-hidden','true');for(const p of BSD_I[name]){const x=document.createElementNS(NS,'path');x.setAttribute('d',p);s.append(x)}return s};
  const marked=(s)=>s.split(new RegExp('([0-9](?:[0-9.,:/ ]*[0-9])?(?: ?%)?)')).map((x,i)=>i%2?mk('mark','',x):x);
  const code=d.from.code;let n=0;
  const orig=(s,says)=>{const p=mk('p','bsd-o',says?marked(s):s);p.lang=code;p.dir='auto';return p};
  const said=(r,says)=>{const p=mk('p','bsd-t'+(r.said===null?' bsd-no':''),r.said===null?(r.why==='figures'?w.figures:r.why==='name'?r.words:w.none):says?marked(r.said):r.said);p.style.setProperty('--n',String(Math.min(n++,26)));p.dir='auto';if(r.said!==null)p.dataset.aiGenerated='true';if(r.spelled)p.append(mk('span','bsd-q',w.spelled));return p};
  const figures=(s)=>mk('p','bsd-f',(new RegExp('[0-9]').test(s)?s.split(' %').join('\u00a0%').split(' '):[s]).map((x)=>mk('i','',x)));
  const warn=(name,says)=>mk('p','bsd-w',[icon(name),mk('span','',says)]);
  const line=(r)=>r.kind==='name'?mk('li','bsd-r',[orig(r.words,false),mk('p','bsd-f',''),mk('p','bsd-t','')]):r.warns?mk('li','bsd-r',[warn('stop',w[r.warns]),orig(r.words+(r.figures?' '+r.figures:''),false),said(r,false)])
    :r.kind==='says'?mk('li','bsd-r bsd-says',[orig(r.words,true),said(r,true)]):mk('li','bsd-r'+(r.total?' bsd-sum':''),[orig(r.words,false),r.figures?figures(r.figures):mk('p','bsd-f',''),said(r,false)]);
  ${/* The paper's own order, in stretches: rows along the spine, sentences below each other, and what is warned of on ink. */""}
  const sort=(r)=>r.warns?'bsd-u':r.kind==='says'?'bsd-p':'bsd-l',rows=d.rows.slice();const names=[];while(rows.length&&rows[0].kind==='name')names.push(rows.shift().words);
  const parts=[];let spine=false;for(const r of rows){const s=sort(r);let last=parts[parts.length-1];if(!last||last.s!==s){last={s,list:mk('ol','',[])};parts.push(last)}last.list.append(line(r))}
  const block=(x)=>{const e=mk('div',x.s,[x.s==='bsd-l'&&!spine?mk('p','bsd-m',w.spine):null,x.list]);if(x.s==='bsd-l')spine=true;return e};
  const unseen=d.unseen.map((u)=>mk('li','bsd-r',[warn('eye',(u.beside?w.beside:w.hidden+', '+fill(w.page,u.page))+'.'+(u.part?' '+w.part:'')+(u.warns?' '+w[u.warns]:'')),orig(u.words,false),said({said:u.said,why:u.said===null?'none':'',words:u.words},false)]));
  const own=mk('p','bsd-a',d.from.own),to=mk('p','bsd-b',w.to);own.lang=code;to.id='bsd-h';to.setAttribute('role','heading');to.setAttribute('aria-level','2');
  const shut=mk('button','',w.close);shut.type='button';shut.onclick=o.close;
  const head=mk('div','bsd-n',[d.title?mk('b','',d.title):null,...names.filter((x)=>x!==d.title).map((x)=>mk('span','',x))]);head.lang=code;
  const sheet=mk('div','bsd-s',[head,unseen.length?mk('ol','bsd-u',unseen):null,d.more_unseen?mk('p','bsd-n',w.more):null,...parts.map(block),d.cut?mk('p','bsd-n',w.cut):null,mk('div','bsd-e',[mk('p','',w.foot),mk('p','',w.by+', '+fill(w.from,d.from.name))])]);
  const e=mk('section','bsd',[mk('div','bsd-x',shut),mk('div','bsd-h',[own,mk('i','',[]),to]),sheet]);
  e.id='bsd';e.tabIndex=-1;e.setAttribute('aria-labelledby','bsd-h');return e}
`;

/** In the portal: the button on the card with the invoice's own paper, and the sheet above both columns. The page's own pieces: el, btn, ic, note, api, view. */
export const CONSOLE_TRANSLATE_JS = TRANSLATE_JS + String.raw`
async function moreInvoice(i,doc,split){
  if(!S||S.guest)return;const w=BSD_W[NL?'nl':'en'],to=NL?'nl':'en',path='/v1/translate/invoices/'+encodeURIComponent(i.id);
  let r=null;try{r=await api(path+'?to='+to)}catch(e){if(e instanceof Expired)throw e;return}
  if(!r||!r.offer||!doc.isConnected)return;
  const b=btn(w.go,'primary bsd-go','arrow-right'),said=el('div',''),bar=doc.querySelector('.bar2');b.setAttribute('aria-expanded','false');
  const close=()=>{const x=document.getElementById('bsd');if(x)x.remove();b.setAttribute('aria-expanded','false');b.focus()};
  b.onclick=async()=>{if(document.getElementById('bsd')){close();return}b.disabled=true;said.replaceChildren(el('p','sub',w.busy));
    try{const d=await api(path,{method:'POST',body:{to}});said.replaceChildren();if(!split.isConnected)return;const x=PurserTwo(d,{nl:NL,close});split.before(x);b.setAttribute('aria-expanded','true');x.focus({preventScroll:true});x.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})}
    catch(e){if(e instanceof Expired)throw e;said.replaceChildren(note(e.message,'warn'))}finally{b.disabled=false}};
  bar.after(el('div','bsd-bar',[b,said]))}
`;
export const CONSOLE_TRANSLATE_CSS = `${TRANSLATE_CSS}
#view>.bsd{margin:0 0 26px;border-radius:22px}.bsd-bar{padding:16px 22px;border-bottom:1px solid ${L.line}}.bsd-bar .btn.bsd-go{display:flex;justify-content:space-between;flex-direction:row-reverse;width:100%;min-height:56px;padding:0 20px;font-size:19px}`;
