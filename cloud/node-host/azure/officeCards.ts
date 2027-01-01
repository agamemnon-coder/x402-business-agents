// What the two cards on the console's Connections page share (./m365Card.ts, ./teamsCard.ts): one large sentence on ink of how it stands, a
// picture of what comes into Purser and what goes out, each with its last sign of life, and the settings of each one press away. The look is
// the portal's own (../../src/consoleLook.ts, consoleLive.ts) with the website's ink band (./officeLook.ts), in the page's own colours, so it
// follows the page by day and by night. The page's policy takes no style from a script's markup; a sheet a script makes itself is no markup,
// and that is how these few rules come in.
import { FAMILY, OLDER } from "../../../src/ui/family.js";

const D = FAMILY.dark;
const CSS = `:root body #view .card.panel.oc{display:block;padding:0!important;overflow:hidden}.oc-b{border-bottom:1px solid var(--border);background:${OLDER.site.light.night};color:${D.ink};padding:clamp(26px,3.6vw,54px) clamp(22px,3.2vw,44px)}:root[data-theme="dark"] .oc-b{background:${OLDER.site.dark.night}}.oc-r{padding:clamp(22px,3vw,40px) clamp(22px,3.2vw,44px) clamp(24px,3.2vw,44px)}
:root body #view .oc .oc-h{margin:0;padding:0;border:0;max-width:18ch;font-size:clamp(31px,3.9vw,60px);line-height:1.02;font-weight:730!important;font-stretch:112%;letter-spacing:-.045em;text-wrap:balance;color:inherit}:root body #view .oc .oc-h.red{color:${D.red}}
:root body #view .oc .oc-p{margin:16px 0 0;max-width:50ch;font-size:18px;line-height:1.48;color:${D.soft};text-wrap:pretty}.oc-said:not(:empty){margin:0 0 20px}.oc-r:has(>.oc-said:empty:only-child){display:none}
.oc-m{display:grid;grid-template-columns:minmax(0,1fr) 48px 128px 48px minmax(0,1.35fr);align-items:stretch}.oc-m.out{grid-template-columns:128px 48px minmax(0,1fr)}.oc-m>.ic{display:grid;place-items:center;color:var(--text)}.oc-m>.ic svg{width:26px;height:26px}
.oc-c{display:grid;gap:12px;align-content:stretch;grid-auto-rows:1fr;min-width:0}
.oc-me{display:flex;flex-direction:column;justify-content:space-between;gap:20px;padding:20px;border-radius:18px;background:var(--text);color:var(--bg);font-size:21px;font-weight:700;letter-spacing:-.025em}.oc-me .ic svg{display:block;width:30px;height:30px}
:root body .oc-t{box-sizing:border-box;display:grid;grid-template-columns:44px minmax(0,1fr) auto;gap:4px 16px;align-items:center;width:100%;min-height:92px;padding:16px 20px;border:0;border-radius:18px;background:var(--surface);box-shadow:inset 0 0 0 2px var(--track);color:var(--text);font:inherit;text-align:left;cursor:pointer}
:root body .oc-t.off{background:none;box-shadow:inset 0 0 0 2px var(--border)}:root body .oc-t:hover,:root body .oc-t[aria-expanded="true"]{box-shadow:inset 0 0 0 2px var(--text)}:root body .oc-t.bad{box-shadow:inset 0 0 0 2px var(--refused)}
.oc-i{display:grid;place-items:center;width:44px;height:44px;border-radius:12px;background:var(--wash);color:var(--accent)}.oc-t.off .oc-i{background:var(--sunken);color:var(--muted)}.oc-i svg{display:block;width:22px;height:22px}
:root:root body.signed-in #view .oc #m365-mail h3{margin:32px 0 10px;padding:0;border:0;font-size:20px;line-height:1.25;letter-spacing:-.02em}:root body #view .m3-last{list-style:none;margin:0;padding:0;font-size:16px}.m3-last li{display:flex;flex-wrap:wrap;gap:4px 16px;padding:10px 0;border-top:1px solid var(--border)}.m3-tick{display:flex;gap:10px;align-items:center;min-height:44px;font-size:16px}.m3-tick input{width:20px;height:20px;flex:none}
.oc-w{min-width:0;display:grid}.oc-w b{font-size:19px;line-height:1.25;font-weight:700;letter-spacing:-.022em}.oc-w span{font-size:15.5px;line-height:1.38;color:var(--muted);overflow-wrap:anywhere}
.oc-n{text-align:right;font-size:30px;line-height:1.1;font-weight:720;letter-spacing:-.045em}.oc-n.oc-s{display:flex;align-items:center;gap:6px;font-size:16px;font-weight:600;letter-spacing:-.01em}.oc-n.oc-s .ic{color:var(--accent)}.oc-n.oc-s.no{color:var(--refused)}.oc-n.oc-s.no .ic{color:inherit}.oc-n.oc-s svg{display:block;width:19px;height:19px}
:root body .oc-t.tall{grid-template:auto 1fr auto/minmax(0,1fr);gap:10px;padding:20px 22px 22px}.oc-top{display:flex;align-items:center;gap:14px;font-size:21px;font-weight:700;letter-spacing:-.025em}.oc-t.tall .oc-n{align-self:end}.oc-t.tall .oc-w>span:first-child{color:var(--text);font-size:18px;font-weight:660;letter-spacing:-.015em}.oc-t.tall .oc-n{justify-self:start;text-align:left;font-size:clamp(48px,5.4vw,78px);line-height:1;letter-spacing:-.06em}.oc-t.tall .oc-n.oc-s{font-size:18px;letter-spacing:-.01em}
.oc-x{margin:28px 0 0;padding:26px 0 0;border-top:2px solid var(--text)}.oc-x[hidden]{display:none}:root body #view .oc-x>h3{margin:0 0 10px;font-size:26px;line-height:1.12;font-weight:720!important;letter-spacing:-.035em}:root body #view .oc-x>:is(p,div,ul){margin-top:14px}
:root body .btn.oc-go{display:inline-flex;align-items:center;justify-content:space-between;gap:20px;flex-direction:row-reverse;min-width:min(290px,100%);height:auto!important;min-height:66px!important;margin-top:28px;padding:10px 24px 10px 28px;border-radius:16px;font-size:20px;font-weight:670;letter-spacing:-.015em;white-space:normal;text-align:left}:root body .btn.primary.oc-go{background:${D.ink}!important;color:${D.on}!important}:root body .btn.oc-go :is(svg,.ic){width:24px;height:24px}
.oc-e{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 24px;margin:26px 0 0;color:var(--muted);font-size:16px}.oc-e>span{overflow-wrap:anywhere;min-width:0}
:root body .oc-e button{min-height:44px;padding:0;border:0;background:none;color:var(--text);font:600 16px/1.3 var(--face);text-align:left;text-decoration:underline;text-underline-offset:5px;text-decoration-thickness:1px;cursor:pointer}
@media(max-width:760px){.oc-m,.oc-m.out{grid-template-columns:minmax(0,1fr)}.oc-m>.ic{height:46px;transform:rotate(90deg)}.oc-me{flex-direction:row;align-items:center;justify-content:flex-start;gap:14px;padding:16px 20px}:root body .btn.oc-go{width:100%;min-height:60px!important}:root body .oc-t{padding:14px 16px;gap:4px 14px;min-height:76px}.oc-c{grid-auto-rows:auto}:root body .oc-t:not(.tall) .oc-n.oc-s{grid-column:2;text-align:left}:root body .oc-t.tall{grid-template-rows:auto auto auto}.oc-t.tall .oc-n{margin-top:14px}}`;

/**
 * For a card's own script, which has the page's pieces (el, ic, btn). `$oc.style()` once; `band(kids)` the ink with `head`, `say` and `go`; `tile` one of
 * the things that are connected; `flow(into, out)` the picture; `box()` keeps which tile's settings stand open while the card is drawn again.
 */
export const OFFICE_CARDS_JS = String.raw`
const $oc=(()=>{const CSS=${JSON.stringify(CSS).replace(/</g, "\\u003c")};
const style=()=>{try{const all=document.adoptedStyleSheets;if(all.some((s)=>s.oc))return;const s=new CSSStyleSheet();s.oc=true;s.replaceSync(CSS);document.adoptedStyleSheets=[...all,s]}catch(e){}};
const head=(text,red)=>el('h2','oc-h'+(red?' red':''),text),say=(text)=>el('p','oc-p',text),band=(kids)=>el('div','oc-b',kids.filter(Boolean));
const go=(text,run)=>{const b=btn(text,'primary oc-go','arrow-right');b.onclick=run;return b};
const box=()=>{const open={key:null};let all=[];const mark=()=>{for(const [k,b,x] of all){b.setAttribute('aria-expanded',String(open.key===k));x.hidden=open.key!==k}};
  const press=(k,stay)=>{open.key=open.key===k&&!stay?null:k;mark();const x=all.find((a)=>a[0]===k);if(open.key&&x&&x[2].scrollIntoView)x[2].scrollIntoView({block:'nearest'})};
  const panel=(k,title,kids)=>{const x=el('section','oc-x',[el('h3','',title),...kids.filter(Boolean)]);x.hidden=true;return x};
  const tie=(k,b,x)=>{b.setAttribute('aria-controls',x.id);b.onclick=()=>press(k);all.push([k,b,x])};
  return {open,press,panel,tie,mark,fresh:()=>{all=[]}}};
const tile=(o)=>{const n=o.n!==undefined?el('span','oc-n',String(o.n)):el('span','oc-n oc-s'+(o.bad?' no':''),[o.on||o.bad?ic(o.bad?'triangle-alert':'check'):null,o.state]);
  const w=el('span','oc-w',[o.tall?null:el('b','',o.name),...[].concat(o.say).filter(Boolean).map((x)=>el('span','',x))]),i=el('span','oc-i',ic(o.icon)),b=el('button','oc-t'+(o.on||o.bad?'':' off')+(o.bad?' bad':'')+(o.tall?' tall':''),o.tall?[el('span','oc-top',[i,o.name]),n,w]:[i,w,n]);b.type='button';return b};
${/* A last sign of life, short: today with its clock, another day with its month. It never breaks in the middle; the clock is the reader's, as everywhere in the portal. */""}
const when=(iso)=>{const d=new Date(iso);if(isNaN(d))return '';const L=NL?'nl-NL':'en-GB',f=(o,x)=>new Intl.DateTimeFormat(L,o).format(x),day={day:'numeric',month:'short'},c=f({hour:'2-digit',minute:'2-digit'},d);return ((f({...day,year:'numeric'},d)===f({...day,year:'numeric'},new Date())?(NL?'vandaag':'today'):f(day,d))+' '+c).replace(/ /g,'\u00a0')};
const col=(kids)=>el('div','oc-c',kids);
const flow=(into,out)=>el('div','oc-m'+(into.length?'':' out'),[...(into.length?[col(into),ic('arrow-right')]:[]),el('div','oc-me',[ic('feather'),el('span','','Purser')]),ic('arrow-right'),col(out)]);
const link=(text)=>{const b=el('button','',text);b.type='button';return b};
return {when,style,head,say,band,go,box,tile,flow,link}})();
`;
