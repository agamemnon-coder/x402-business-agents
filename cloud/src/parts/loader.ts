// The portal's loader (docs/portal-parts.md), in the shell: it brings a screen's files when the screen is opened, each once,
// all of them before the screen's view runs. A file that does not come leaves no half screen: a plain sentence and "Try
// again", which loads the page anew (after a deploy the page's addresses are new ones too), the session and the address kept.
//
// Plain JavaScript in one string, as the console's modules are. PARTS (its files, views and words) is made beside it by
// ./page.ts.

export const PART_WORDS = {
  en: { h: "This page did not load", p: "Part of Purser did not arrive. Opening this page signed or paid nothing; what you did before stands. Check your connection and try again.", b: "Try again", renewed: "Purser was renewed", reload: "This tab is from before the update. Reload it to go on. Opening this page signed or paid nothing; what you did before stands.", again: "Reload", typed: "What you typed on the page before; copy it before you reload" },
  nl: { h: "Deze pagina is niet geladen", p: "Een deel van Purser is niet aangekomen. Door deze pagina te openen is niets getekend of betaald; wat je eerder deed, blijft staan. Controleer je verbinding en probeer het opnieuw.", b: "Opnieuw proberen", renewed: "Purser is vernieuwd", reload: "Dit tabblad is van vóór de vernieuwing. Laad het opnieuw om verder te gaan. Door deze pagina te openen is niets getekend of betaald; wat je eerder deed, blijft staan.", again: "Opnieuw laden", typed: "Wat je op de vorige pagina typte; kopieer het voordat je opnieuw laadt" },
} as const;

/** How long a file may take before the page says it did not come. */
export const PART_WAIT_MS = 45_000;

/** In the document itself, before the shell: a file asked for ahead, and the files of the page an address opens. */
export const HINT_JS = String.raw`const PART_ASKED=new Set();
const partHint=(id)=>{if(PART_ASKED.has(id))return;PART_ASKED.add(id);const l=document.createElement('link');l.rel='preload';l.as='script';l.href=PARTS.files[id][0];l.integrity=PARTS.files[id][1];l.crossOrigin='anonymous';document.head.append(l)};
const partFor=(hash)=>{const p=String(hash||'').replace(/^#/,'').split('?')[0].split('/');return PARTS.views[p[2]&&PARTS.under[p[1]]?PARTS.under[p[1]]:PARTS.pages[p[1]||'overview']]||[]};
partHint('shell');try{if(sessionStorage.getItem('purser.cloud.session')||/^#\/(start|platform)\b/.test(location.hash))partFor(location.hash).forEach(partHint)}catch(e){}
`;

export const LOADER_JS = String.raw`
${/* What the person typed on the page they leave for the one case that the next does not come: never a password */""}
${/* field, nor a web address or a long unbroken text, which may be a key (a chat channel's address is one). In this tab's memory only. Listened to before route() does, which takes the page away. */""}
const PART_TYPING=new WeakSet();let PART_TYPED=[];
document.addEventListener('input',(e)=>{if(e.target)PART_TYPING.add(e.target)},true);
addEventListener('hashchange',()=>{PART_TYPED=[...document.querySelectorAll('#view input,#view textarea')].filter((x)=>PART_TYPING.has(x)&&x.value&&!/:\/\/|\S{24}/.test(x.value)&&(x.tagName==='TEXTAREA'||['text','search','email','tel','number','date'].includes(x.type)))
  .map((x)=>[(x.labels&&x.labels[0]&&x.labels[0].textContent||x.getAttribute('aria-label')||x.placeholder||'').trim(),x.value])});
const PART_IN=new Set(),PART_ON=new Map();
${/* Each late view's own function, once every file it needs has run to its last line. The name itself stays the shell's */""}
${/* stand-in, so a file that stopped halfway leaves nothing a second opening could draw. */""}
const PART_VIEW={};
${/* One file: in, once it has run to its last line (partIn). Its element stays, so document.scripts names all that ran. */""}
const partFile=(id)=>new Promise((ok,no)=>{const s=document.createElement('script');const end=(good)=>{clearTimeout(late);s.onload=s.onerror=null;if(good)ok();else no(new Error(PARTS.words.p))};
  const late=setTimeout(()=>end(false),PARTS.wait);s.onload=()=>end(PART_IN.has(id));s.onerror=()=>end(false);s.integrity=PARTS.files[id][1];s.crossOrigin='anonymous';s.async=false;s.src=PARTS.files[id][0];document.head.append(s)});
const partOne=(id)=>{if(!PART_ON.has(id))PART_ON.set(id,partFile(id));return PART_ON.get(id)};
${/* A view's files in their order: each needs only those before it, and runs once they have. */""}
async function partsOf(view){const ids=PARTS.views[view]||[];ids.forEach(partHint);for(const id of ids)await partOne(id)}
${/* The place of each rule a file brings, in the page's one stylesheet: its gap (an empty @media all{}), and its order there. */""}
let PART_GAPS=null;const PART_RULES=new Map();
function partCss(rules){
  if(!PART_GAPS){const sheet=document.getElementById('look').sheet;PART_GAPS=[...sheet.cssRules].filter((r)=>r.media&&(r.media.mediaText||'all')==='all'&&!r.cssRules.length)}
  if(PART_GAPS.length!==PARTS.gaps)throw new Error(PARTS.words.p);
  for(const [gap,order,text] of rules){const had=PART_RULES.get(gap)||[];if(had.includes(order))continue;let at=0;while(at<had.length&&had[at]<order)at++;
    ${/* A rule this browser does not know it leaves out, as it does in a stylesheet. */""}
    try{PART_GAPS[gap].insertRule(text,at);had.splice(at,0,order);PART_RULES.set(gap,had)}catch(e){}}}
${/* The end of a file: its rules, its views, then it counts as in. */""}
function partIn(id,rules,views){partCss(rules);Object.assign(PART_VIEW,views);PART_IN.add(id)}
${/* The words only late files say: in the page's one catalogue before the file's own code runs. */""}
const partWords=(m)=>{Object.assign(L.m,fid(m))};
${/* Whether a file of this page is gone from the server: Purser was renewed since this tab was opened. */""}
async function partGone(name){for(const id of PARTS.views[name]||[])if(!PART_IN.has(id)){try{if((await fetch(PARTS.files[id][0],{cache:'no-store',signal:AbortSignal.timeout(5000)})).status===404)return true}catch(e){}}return false}
function partFailed(gone){const w=PARTS.words,b=btn(gone?w.again:w.b,'primary r','arrow-right');b.id='part-again';b.onclick=()=>location.reload();
  const kept=PART_TYPED.map(([name,value])=>{const x=el('textarea','');x.readOnly=true;x.value=value;return el('label','',[name,x])});
  view().replaceChildren(stateBox('bad','triangle-alert',gone?w.renewed:w.h,gone?w.reload:w.p,[b]),...(kept.length?[el('div','card',[el('h2','',w.typed),...kept])]:[]))}
${/* A late view opened before its files are in: the files, then the view itself; when the person has opened another page */""}
${/* meanwhile, nothing. */""}
async function partView(name,args){const live=running();
  if(!view().querySelector('.skel'))view().replaceChildren(el('div','skel',[el('span','vh',t('loading')),el('i','sk-h'),el('i','sk-l'),el('i','sk-b')]));
  try{await partsOf(name)}catch(e){const gone=await partGone(name);if(live())partFailed(gone);return}
  if(live())return PART_VIEW[name](...args)}
`;

/** The shell's last lines: a Dutch page asks for the server's sentences in Dutch (../consoleNl.ts nlReady); a menu link pointed at, focused or touched asks ahead for its screen's files. */
export const LOADER_START_JS = String.raw`
if(NL)partHint('dutch');
{const near=(e)=>{const a=e.target&&e.target.closest&&e.target.closest('a[href^="#/"]');if(a)partFor(a.getAttribute('href')).forEach(partHint)};
  for(const k of ['pointerover','focusin','touchstart'])document.addEventListener(k,near,{passive:true})}
`;
