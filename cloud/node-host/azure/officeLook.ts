// The look of Purser's screens inside Microsoft's programs, one with Purser Cloud's own (the tab in Teams, the add-in, the cards): the
// headline, the ink button with its arrow, the sheet of paper with the words Purser read marked on it and a dark label with the verdict,
// the two things that should be the same side by side, the checks, the dark tile, and the rings where a signature belongs. The measures are
// the portal's: headline, paper, marks and label of ../../src/consoleLive.ts (LIVE_CSS), the button of ../../src/consoleStage.ts (.sg-go), the
// marks of ../../src/ownRead.ts, the rings of ../../src/approveView.ts, the colours of ../../../src/ui/family.ts. Change one there, change it here.
//
// A page takes OFFICE_CSS into its style and officeJs() into its script, each under the page's own nonce. The script defines one name, PL, asks
// nobody anything, keeps nothing and makes no markup of a word: every text is set as text, also a supplier's. Nothing here acts: a button
// or a link comes back as an element, and the page says what it does.
//
//   PL.el(tag, class, children)              an element; children are elements or words
//   PL.icon(name)                            one of the icons the page asked for in officeJs()
//   PL.h(words, { red, small })              the headline; red: something is refused. small: for a list beside it
//   PL.p(words)                              the sentence under it
//   PL.go(words, { tag, icon, wide })        the ink button: tag "a" or "button"
//   PL.link(words, { tag, icon })            the quiet second way
//   PL.paper({...})                          the sheet; see the function. A page gives it 12 px of room at the right: the label hangs over the edge
//   PL.pair(known, here)                     { label, big, small } twice: what Purser knows, what this one says
//   PL.quote(words, where)                   a sentence of a document, in quotes
//   PL.checks([{ is, text }])                is: well, stop, look, busy, next
//   PL.tile({ icon, title, words, dark, tag })
//   PL.blank({ icon, label, red })           a sheet with nothing on it yet, for a screen without an invoice
//   PL.rings({ size, signed })               where a signature belongs
import { FAMILY } from "../../../src/ui/family.js";
import { ICONS } from "../../../src/ui/icons.js";
import { MORE } from "../../../src/ui/payablesKit.js";

const L = FAMILY.light, D = FAMILY.dark;
const tokens = (f: typeof L | typeof D, scheme: string, wash: string, track: string): string => `--bg:${f.ground};--sheet:${f.sheet};--sunk:${f.tint};--line:${f.line};--edge:${f.edge};--next:${f.next};--ink:${f.ink};--soft:${f.soft};--on:${f.on};--teal:${f.teal};--link:${f.tealText};--red:${f.red};--amber:${f.amber};--wash:${wash};--track:${track};--rim:${scheme === "light" ? "transparent" : f.line};--no:${scheme === "light" ? D.red : L.red};color-scheme:${scheme}`;
/** Microsoft's high contrast: white and yellow on black, no grey, a border round whatever can be pressed. */
const CONTRAST = "--bg:#000;--sheet:#000;--sunk:#000;--line:#fff;--edge:#fff;--next:#fff;--ink:#fff;--soft:#fff;--on:#000;--teal:#ffff01;--link:#ffff01;--red:#fff;--amber:#fff;--wash:#1f1f00;--track:#fff;--rim:#fff;--no:#fff;color-scheme:dark";

/** data-theme on the root: none or "default" by day, "dark", "contrast" (Teams' own three). With `auto` the device decides where the page does not say. */
export const officeTokens = (auto = false): string => `:root{${tokens(L, "light", "#dcecea", "#b9c8cd")}}:root[data-theme=dark]{${tokens(D, "dark", "#10302f", "#3a536b")}}:root[data-theme=contrast]{${CONTRAST}}${auto ? `@media(prefers-color-scheme:dark){:root:not([data-theme]){${tokens(D, "dark", "#10302f", "#3a536b")}}}` : ""}`;

export const OFFICE_CSS = `@font-face{font-family:"Mona Sans";src:url(/assets/mona-sans.woff2) format("woff2");font-weight:200 900;font-stretch:75% 125%;font-display:swap}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%;text-size-adjust:100%}[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.45 "Mona Sans",system-ui,"Segoe UI",sans-serif}
:is(h1,h2,h3,h4,p,ul,ol,dl,dd,figure,blockquote){margin:0;padding:0}:is(ul,ol){list-style:none}button{font-family:inherit}
.of-i{display:block;width:24px;height:24px;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.of-h{font-size:clamp(33px,min(5.6cqi,9.4vh),84px);line-height:1.02;font-weight:730;font-stretch:112%;letter-spacing:-.045em;text-wrap:balance;overflow-wrap:break-word;outline:none}.of-h.red{color:var(--red)}.of-h.small{font-size:clamp(26px,2.6vw,38px);letter-spacing:-.04em;line-height:1.05}
.of-p{margin-top:18px;max-width:36ch;font-size:clamp(17px,1.5cqi,23px);line-height:1.48;color:var(--soft);text-wrap:pretty}
.of-go{display:inline-flex;align-items:center;justify-content:space-between;gap:20px;min-width:min(290px,100%);min-height:66px;padding:10px 24px 10px 28px;border:0;border-radius:16px;background:var(--ink);color:var(--on);font:670 20px/1.15 "Mona Sans",system-ui,sans-serif;letter-spacing:-.015em;text-align:left;text-decoration:none;cursor:pointer}.of-go.wide{width:100%}.of-go:hover{background:color-mix(in srgb,var(--ink) 88%,var(--bg))}.of-go .of-i{transition:transform .18s}.of-go:hover .of-i{transform:translateX(4px)}.of-go:disabled{background:var(--sunk);color:var(--soft);cursor:default}.of-go:disabled .of-i{transform:none}
.of-link{display:inline-flex;align-items:center;gap:9px;min-height:44px;padding:0;border:0;background:none;color:var(--ink);font:600 17px/1.3 "Mona Sans",system-ui,sans-serif;text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:5px;cursor:pointer}.of-link:hover{text-decoration-thickness:2px}.of-link .of-i{width:20px;height:20px}
:is(a,button,summary,input,select,[tabindex="0"]):focus-visible{outline:3px solid var(--teal);outline-offset:3px}
.of-pp{position:relative;container-type:inline-size;width:100%;max-width:560px;background:#fff;color:${L.ink};border-radius:8px;box-shadow:0 0 0 1px rgba(11,28,44,.12),0 34px 60px -30px rgba(11,28,44,.45);color-scheme:light;overflow-wrap:anywhere}
.of-pi{display:flex;flex-direction:column;min-height:122cqi}.of-pi>:not(footer){margin-inline:7.4cqi}
.of-pi header{display:flex;align-items:flex-start;justify-content:space-between;gap:4cqi;padding:6.6cqi 0 5.6cqi}.of-pi header b{font-size:max(18px,5cqi);line-height:1.36;font-weight:720;letter-spacing:-.03em;min-width:0}.of-pi header em{white-space:nowrap;font-style:normal;font-size:max(14.5px,3.5cqi);font-weight:700;line-height:1.5}
.of-pd{display:grid;gap:max(6px,1.5cqi);padding-bottom:5.5cqi;font-size:max(14.5px,3.1cqi);line-height:1.35}.of-pd div{display:grid;grid-template-columns:max(92px,25cqi) minmax(0,1fr)}.of-pp dt{color:${L.soft}}.of-pd dd{font-weight:600}
.of-pr{display:grid;gap:max(7px,1.6cqi);padding:4cqi 0;border-top:max(1.5px,.35cqi) solid ${L.ink};font-size:max(14.5px,3.1cqi);line-height:1.35}.of-pr div{display:flex;justify-content:space-between;gap:3cqi}.of-pr dd{font-weight:600;white-space:nowrap}
.of-pt{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:0 4cqi;padding:4.4cqi 0 4cqi;border-top:max(1.5px,.35cqi) solid ${L.ink}}.of-pt>span{font-size:max(15px,3.7cqi);font-weight:700}.of-pt b{font-size:clamp(28px,10cqi,56px);line-height:1.1;font-weight:740;letter-spacing:-.055em;white-space:nowrap}.of-pt b.long{font-size:clamp(24px,8.4cqi,46px)}
.of-pi .of-sig{margin-top:auto;margin-right:-2.5cqi;display:flex;flex-wrap:wrap;align-items:center;gap:3cqi;padding:3cqi 0 max(16px,4.5cqi)}.of-sig .of-tag{margin-left:auto}.of-pi footer{margin-top:auto;border-radius:0 0 8px 8px;background:#eaf0f4;padding:3.6cqi 7.4cqi 4.2cqi;min-height:18cqi;font-size:max(14.5px,3.1cqi);color:${L.soft}}.of-sig+footer{margin-top:0}.of-pi footer b{display:block;margin-top:.34em;width:max-content;max-width:100%;color:${L.ink};font-size:max(18px,5cqi);line-height:1.25;font-weight:740;letter-spacing:-.02em;white-space:nowrap}
.of-pn{padding:1cqi 0 4cqi;font-size:14.5px;line-height:1.35;color:${L.soft}}
.of-mk{padding:.08em .22em .1em;margin:0 -.22em;border-radius:.22em;background:linear-gradient(#d6ebe9,#d6ebe9) no-repeat 0 0/100% 100%;box-shadow:inset 0 -2px 0 ${L.teal};box-decoration-break:clone;-webkit-box-decoration-break:clone}.of-mk.grey{background-image:linear-gradient(#e8eaec,#e8eaec);box-shadow:inset 0 -2px 0 ${L.soft}}.of-mk.red{background-image:linear-gradient(#ffd3c6,#ffd3c6);box-shadow:0 0 0 2.5px ${L.red}}
.of-tag{position:relative;z-index:2;max-width:88cqi;display:inline-flex;align-items:center;gap:.5em;padding:.52em .82em .56em;border-radius:.6em;background:${L.ink};color:#fff;font-size:clamp(17px,4.5cqi,23px);line-height:1.15;font-weight:700;letter-spacing:-.02em;box-shadow:0 0 0 1.5px var(--rim),0 14px 26px -14px rgba(11,28,44,.6)}.of-tag .of-i{width:1.15em;height:1.15em;stroke-width:2.2}
.of-blank{aspect-ratio:31/38;max-width:330px}.of-blank .of-tag{position:absolute;right:-2.5cqi;bottom:9cqi}.of-blank i{position:absolute;left:9cqi;height:3.6cqi;border-radius:1cqi;background:#dde6ea}
.of-rings{display:block;flex:none;width:72px;height:72px;border-radius:50%;background:${L.soft};opacity:.62;-webkit-mask:radial-gradient(circle,#0000 15px,#000 16px),repeating-radial-gradient(circle,#000 0 1px,#0000 1.7px 4px);-webkit-mask-composite:source-in;mask:radial-gradient(circle,#0000 15px,#000 16px),repeating-radial-gradient(circle,#000 0 1px,#0000 1.7px 4px);mask-composite:intersect}.of-rings.signed{opacity:1;background:conic-gradient(${L.s1},${L.s2},${L.s3},${L.teal},${L.s3},${L.s2},${L.s1})}
.of-pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:12px}
.of-side{display:flex;flex-direction:column;gap:22px;justify-content:space-between;min-height:148px;padding:18px 20px 20px;border-radius:18px;background:var(--sheet);box-shadow:inset 0 0 0 2px var(--line);min-width:0}.of-side.here{background:var(--ink);color:var(--on);box-shadow:none}.of-side p{display:flex;gap:9px;align-items:center;font-size:16px;font-weight:600;line-height:1.25;color:var(--soft)}.of-side.here p,.of-side.here span{color:inherit}.of-side p .of-i{width:20px;height:20px}.of-side.here :is(b,.of-i){color:var(--no)}.of-side:not(.here) p .of-i{color:var(--link)}.of-side b{display:block;font-size:clamp(25px,2.5vw,33px);line-height:1.12;font-weight:720;letter-spacing:-.035em;overflow-wrap:anywhere}.of-side b.long{font-size:21px;letter-spacing:-.02em;line-height:1.2}.of-side div span{display:block;margin-top:4px;font-size:16px;color:var(--soft)}
.of-quote{padding:18px 22px 20px;border-radius:18px;background:var(--ink);color:var(--on)}.of-quote blockquote{font-size:21px;line-height:1.36;font-weight:560;letter-spacing:-.01em;overflow-wrap:anywhere;unicode-bidi:isolate}.of-quote figcaption{margin-top:12px;font-size:16px}
.of-checks{display:grid;gap:3px}.of-checks li{display:grid;grid-template-columns:34px minmax(0,1fr);gap:14px;align-items:center;padding:7px 0;font-size:clamp(17px,1.25vw,20px);line-height:1.25;font-weight:640;letter-spacing:-.012em}.of-d{display:grid;place-items:center;width:34px;height:34px;border-radius:50%;background:var(--wash);color:var(--link)}.of-d .of-i{width:19px;height:19px;stroke-width:2.6}.stop>.of-d{background:var(--red);color:var(--bg)}.look>.of-d{background:var(--sunk);color:var(--ink)}.busy>.of-d{background:var(--ink);color:var(--on)}.next>.of-d{background:none;box-shadow:inset 0 0 0 2px var(--next);color:var(--next)}.of-checks li:is(.next){color:var(--soft)}
.of-tile{position:relative;display:flex;flex-direction:column;justify-content:space-between;gap:34px;min-height:176px;padding:20px 22px 22px;border:0;border-radius:18px;background:var(--sheet);box-shadow:inset 0 0 0 2px var(--line);color:var(--ink);text-align:left;text-decoration:none;font:inherit;min-width:0}.of-tile.dark{background:var(--ink);color:var(--on);box-shadow:none}.of-tile>span{display:flex;justify-content:space-between;align-items:center}.of-tile .of-ti{display:grid;place-items:center;width:46px;height:46px;border-radius:12px;background:var(--sunk);color:var(--link)}.of-tile.dark .of-ti{background:var(--on);color:var(--ink)}.of-tile b{display:block;font-size:21px;line-height:1.2;font-weight:700;letter-spacing:-.025em;overflow-wrap:anywhere}.of-tile div span{display:block;margin-top:5px;font-size:16px;line-height:1.35;color:var(--soft)}.of-tile.dark div span{color:inherit;opacity:.86}:is(a,button).of-tile{cursor:pointer}:is(a,button).of-tile:hover{box-shadow:inset 0 0 0 2px var(--ink)}
@media(prefers-reduced-motion:no-preference){.of-mk{animation:of-mk .3s cubic-bezier(.2,.7,.2,1) backwards;animation-delay:calc(.12s + var(--n,0)*.07s)}@keyframes of-mk{from{background-size:0 100%;box-shadow:none}}.of-tag{animation:of-tag .24s .5s cubic-bezier(.3,1.2,.5,1) backwards}@keyframes of-tag{from{opacity:0;transform:scale(1.18)}}.of-h{animation:of-h .24s cubic-bezier(.2,.7,.2,1)}@keyframes of-h{from{opacity:.25;transform:translateY(10px)}}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
[data-theme=contrast] :is(.of-go,.of-tile,.of-side,.of-quote){background:#000;color:#fff;box-shadow:inset 0 0 0 2px #fff}[data-theme=contrast] .of-go{color:var(--link);box-shadow:inset 0 0 0 2px var(--link)}[data-theme=contrast] .of-side.here{box-shadow:inset 0 0 0 4px #fff}[data-theme=contrast] .of-d{background:#000;color:#fff;box-shadow:inset 0 0 0 2px #fff}
@media(forced-colors:active){:is(.of-go,.of-tile,.of-side,.of-quote){border:1px solid}.of-pp{forced-color-adjust:none}}`;

/** What every screen here needs; a page names what it needs besides. All from ../../../src/ui/icons.ts and payablesKit.ts, the portal's own. */
const ALWAYS = ["check", "x", "clock", "triangle-alert", "arrow-right", "arrow-left", "feather", "file-text"] as const;
export function officeJs(icons: readonly string[] = []): string {
  const set = Object.fromEntries([...new Set([...ALWAYS, ...icons])].map((n) => { const i = ICONS[n] ?? MORE[n]; if (!i) throw new Error(`no such icon: ${n}`); return [n, i]; }));
  return `const PL=(()=>{'use strict';const ICONS=${JSON.stringify(set).replace(/</g, "\\u003c")};${PARTS}})();`;
}

const PARTS = String.raw`
const el=(tag,cls,kids)=>{const e=document.createElement(tag);if(cls)e.className=cls;for(const k of [].concat(kids==null?[]:kids))if(k!==null&&k!==undefined&&k!=='')e.append(k);return e};
const NS='http://www.w3.org/2000/svg';
const icon=(name)=>{const s=document.createElementNS(NS,'svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('class','of-i');s.setAttribute('aria-hidden','true');for(const [tag,at] of ICONS[name]||ICONS['file-text']){const p=document.createElementNS(NS,tag);for(const k of Object.keys(at))p.setAttribute(k,String(at[k]));s.append(p)}return s};
const h=(words,o)=>el('h1','of-h'+(o&&o.red?' red':'')+(o&&o.small?' small':''),words);
const p=(words)=>el('p','of-p',words);
const press=(cls,words,o,kids)=>{const e=el(o&&o.tag==='button'?'button':'a',cls,kids);if(e.tagName==='BUTTON')e.type='button';return e};
const go=(words,o)=>press('of-go'+(o&&o.wide?' wide':''),words,o,[el('span','',words),icon(o&&o.icon||'arrow-right')]);
const link=(words,o)=>press('of-link',words,o,[o&&o.icon?icon(o.icon):null,el('span','',words)]);
const rings=(o)=>{const e=el('i','of-rings'+(o&&o.signed?' signed':''));e.setAttribute('aria-hidden','true');if(o&&o.size)e.style.width=e.style.height=o.size+'px';return e};
const tagOf=(t)=>el('p','of-tag',[t.icon?icon(t.icon):null,el('span','',t.label)]);
${/* The sheet: { title, from, facts: [[label, value, key]], rows: [[label, value]], total: [label, value], to: [label, value], note, tag: { icon, label }, wrong, sign, ai }.
     What was read is marked; "wrong" names what does not fit (from, number, total, to), and that mark is red. "sign": the rings, where a signature belongs. */""}
const paper=(d)=>{let n=0;const mark=(key,v,grey)=>{const e=el('span','of-mk'+(d.wrong===key?' red':grey?' grey':''),v);e.style.setProperty('--n',String(n++));return e};
  const a=el('article','of-pp',[el('div','of-pi',[
    el('header','',[el('b','',mark('from',d.from,true)),el('em','',d.title)]),
    d.facts&&d.facts.length?el('dl','of-pd',d.facts.map(([k,v,key])=>el('div','',[el('dt','',k),el('dd','',mark(key||'',v,key==='number'))]))):null,
    d.rows&&d.rows.length?el('dl','of-pr',d.rows.map(([k,v])=>el('div','',[el('dt','',k),el('dd','',v)]))):null,
    d.total?el('div','of-pt',[el('span','',d.total[0]),el('b',d.total[1].length>11?'long':'',mark('total',d.total[1]))]):null,
    d.note?el('p','of-pn',d.note):null,d.sign||d.tag?el('div','of-sig',[d.sign?rings({signed:d.sign==='signed'}):null,d.tag?tagOf(d.tag):null]):null,
    el('footer','',d.to?[el('span','',d.to[0]),el('b','',mark('to',d.to[1]))]:null)])]);
  a.setAttribute('aria-label',d.title+' '+d.from);if(d.ai)a.setAttribute('data-ai-generated','true');return a};
const side=(s,here)=>el('div','of-side'+(here?' here':''),[el('p','',[icon(here?'x':'check'),el('span','',s.label)]),el('div','',[el('b',s.big.length>10?'long':'',s.big),s.small?el('span','',s.small):null])]);
const pair=(known,here)=>el('div','of-pair',[side(known,false),side(here,true)]);
const quote=(words,where)=>el('figure','of-quote',[el('blockquote','','\u201c'+words+'\u201d'),where?el('figcaption','',where):null]);
const SIGN={well:'check',stop:'x',look:'triangle-alert',busy:'clock',next:'clock'};
const check=(c)=>el('li',c.is,[el('span','of-d',icon(SIGN[c.is]||'triangle-alert')),el('span','',c.text)]);
const checks=(list)=>el('ul','of-checks',list.map(check));
const tile=(o)=>{const e=el(o.tag||'div','of-tile'+(o.dark?' dark':''),[el('span','',[el('i','of-ti',icon(o.icon)),o.tag?icon('arrow-right'):null]),el('div','',[el('b','',o.title),o.words?el('span','',o.words):null])]);if(o.tag==='button')e.type='button';return e};
const blank=(o)=>{const bar=(top,left,w,tall)=>{const i=el('i');i.style.top=top+'%';if(left!==null)i.style.left=left+'%';else{i.style.left='auto';i.style.right='9%'}i.style.width=w+'%';if(tall)i.style.height='6cqi';return i};
  const e=el('div','of-pp of-blank',[bar(8,9,38,true),bar(8.5,null,18),bar(23,9,46),bar(29,9,34),bar(44,9,82),bar(51,9,82),bar(58,9,60),bar(70,null,34,true),o&&o.label?tagOf(o):null]);e.setAttribute('aria-hidden','true');return e};
return {el,icon,h,p,go,link,rings,paper,pair,quote,check,checks,tile,blank};
`;
