// What makes the portal answer at once (28 Dec 2026, the owner on the live pilot: "there is a delay between the press and the
// action, it feels very slow"). Each request takes a trip to the server and back, so what counts is how many stand in a row:
//
//   a press       shows itself on the element in the same frame (class "pressed", opacity only: the button stays in its place)
//   read ahead    a link that is pointed at, focused or touched has the plain GETs of its page read already; route() asks for
//                 all of them beside each other, so a page needs one round of requests however its view was written
//   memory        what those GETs answered last, in this tab's memory only: a page seen before is drawn from it at once, read
//                 again behind it, and drawn anew when something is different (the first steps, Home and the lists)
//   the old page  stays, dimmed and out of reach, until the new one is drawn; the grey form comes only after 150 ms
//   the marks     what stands on a page and changes the frame around it is written on <body> (pageMarks), not watched by a rule
//                 with body:has(): with such a rule the browser styles every element again at every small change anywhere
//
// The memory is one session's: another token (another person, another company, a sign-out) empties it, and so does anything
// that is sent (POST, PATCH, PUT, DELETE), when it goes and when it is answered. An invoice's own page, a payment, its terms
// and every signature are never drawn from it; and a press on a page empties what was read ahead, so what a button reads
// before it pays or signs (./console.ts payCard) comes from the server at that moment, as it always did.
//
// Plain JavaScript in one string, as the console's modules are.

export const FAST_JS = String.raw`
${/* What is on the page and changes something outside it: its mark on <body>, set in the same moment as the change and only when it is another one. */""}
const PAGE_MARKS=[['.sg-page','w-sg'],['[data-bare]','w-bare'],['.rg-page','w-rg'],['.xr','w-xr'],['.ml-tags','w-ml'],['.set-wrap[data-mode="one"]','w-one'],['.signbar:not([hidden])','w-sign']];
const pageMarks=()=>{const v=view(),c=document.body.classList;for(const [q,k] of PAGE_MARKS){const on=!!v.querySelector(q);if(c.contains(k)!==on)c.toggle(k,on)}};
new MutationObserver(pageMarks).observe(view(),{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','data-mode']});
${/* mem: path to its last answer, as text. no: the paths this session may not read. near: path to a request under way or just answered, for the page that opens next and whatever it asks twice. used: what the page being opened was drawn from; null when it reads the server. n: goes up when something is sent. */""}
const FAST={of:null,n:0,mem:new Map(),no:new Set(),near:new Map(),used:null};
const FAST_NEAR=5000,FAST_KEEPS=/^\/v1\/(?:engine|engine\/(?:invoices|payees|stopped-files|airwallex)|invoices\?limit=200|transactions\?limit=200|home|dashboard|books\/bookings|agents|agents\/(?:passports|asks)|pq|suppliers\/summary|sandbox|sandbox\/(?:time|claude)|pilot\/(?:program|summary)|usage|feedback|finder)$/;
${/* The GETs a page opens with, without /v1/. An address with a record in it (an invoice) is read ahead and never drawn from memory. */""}
const FAST_PAGES={welcome:'engine/invoices',overview:'invoices?limit=200 dashboard books/bookings agents agents/passports agents/asks pq home pilot/summary sandbox/time sandbox/claude engine/invoices',
  invoices:'books/bookings invoices?limit=200 engine/stopped-files engine/airwallex',suppliers:'suppliers/summary engine/payees transactions?limit=200 invoices?limit=200 engine/invoices',pilot:'pilot/program usage engine/invoices home',sandbox:'sandbox sandbox/claude engine/invoices home'};
function fastForget(){FAST.n++;FAST.mem.clear();FAST.no.clear();FAST.near.clear();FAST.used=null}
const fastOf=()=>{const k=S?S.token:null;if(FAST.of!==k){fastForget();FAST.of=k}};
function fastReads(hash){const m=/^#\/([a-z-]+)(?:\/(AP-\d+))?(?:\?|$)/.exec(hash||'');if(!S||!ME||!m)return [];
  const xs=m[2]?m[1]==='invoices'?'invoices/'+m[2]+' engine/invoices engine/airwallex':'':FAST_PAGES[m[1]]||'',eng=CFG.engine&&!S.guest,own=ME.sandbox&&ME.sandbox.on;
  return (xs?'engine '+xs:'').split(' ').filter((x)=>x&&(/^engine/.test(x)?eng:x==='pilot/summary'?own&&ME.sandbox.pilot:/^(?:sandbox|pilot)/.test(x)?own:true)).map((x)=>'/v1/'+x)}
function fastAhead(p,by){fastOf();const x=FAST.near.get(p);if(x&&Date.now()-x.at<FAST_NEAR)return x.p;const g=api(p,{ahead:1});g.catch(()=>{});FAST.near.set(p,{at:Date.now(),p:g,by:by===1});return g}
${/* What api() has for a GET without asking: the memory while a page is drawn from it, else what was read ahead. A read ahead that did not arrive, or that needs the passkey, is asked for again as the page's own. */""}
function fastHas(path,o){if(o.raw||o.token||o.ahead)return null;fastOf();const kept=FAST.used&&FAST.mem.get(path);if(kept){FAST.used.set(path,kept);return Promise.resolve(JSON.parse(kept))}
  const x=FAST.near.get(path);if(!x||Date.now()-x.at>FAST_NEAR)return null;
  return x.p.then((j)=>JSON.parse(JSON.stringify(j)),(e)=>{if(e instanceof Expired||e.status>=400&&e.status<500&&e.code!=='passkey_required')throw e;FAST.near.delete(path);return api(path,o)})}
const fastKeep=(path,j,n,token,ok)=>{if(n!==FAST.n||FAST.of!==token||!FAST_KEEPS.test(path))return;FAST.mem.delete(path);if(ok)FAST.mem.set(path,JSON.stringify(j));else FAST.no.add(path)};
${/* A page opens: all it reads is asked for now, beside each other, and never waits for what the page before it asked (by: route asked it); it is drawn from memory when all of it is there. */""}
function fastOpen(hash,anew){fastOf();FAST.used=null;for(const [p,x] of FAST.near)if(x.by)FAST.near.delete(p);const xs=anew?[]:fastReads(hash);if(xs.length&&!/^#\/invoices\/./.test(hash)&&xs.every((p)=>FAST.mem.has(p)||FAST.no.has(p)))FAST.used=new Map();xs.forEach((p)=>fastAhead(p,1))}
${/* Drawn from memory: what it used is read, and the page is drawn anew when an answer is another one or did not come; not under the hands of somebody who types, has a window open or sends something. */""}
async function fastAfter(run){const used=FAST.used,n=FAST.n;FAST.used=null;if(!used||!used.size){FAST.near.clear();return}
  const now=await Promise.all([...used.keys()].map((p)=>fastAhead(p).then(()=>FAST.mem.get(p),()=>null))),same=()=>run===RUN&&n===FAST.n;
  if(!same())return;if([...used.values()].every((x,k)=>x===now[k])){FAST.near.clear();return}
  const anew=()=>{if(!same())return;if(inUse()){setTimeout(anew,1000);return}route(true)};anew()}
${/* The page that is left stays until the next one is drawn. The grey form waits in it, hidden, and takes its place after 150 ms; the next page begins at its top, unless its address names a place on it (?at=). The browser itself may have moved the page meanwhile, so where it stands says nothing (29 Dec 2026). */""}
let fastAt='';
function fastLeave(run){const v=view(),sk=el('div','skel',[el('span','vh',t('loading')),el('i','sk-h'),el('i','sk-l'),el('div','sk-cards',[el('i',''),el('i',''),el('i','')]),el('i','sk-b')]),old=[...v.children].find((c)=>c.className==='skel'),y=scrollY,other=fastAt!==location.hash;fastAt=location.hash;
  if(old)old.remove();if(!v.children.length){v.append(sk);return}
  sk.hidden=true;for(const c of v.children)c.inert=true;v.append(sk);
  const o=new MutationObserver(()=>{if(sk.isConnected)return;o.disconnect();if(other&&y&&!/[?&]at=/.test(location.hash))scrollTo(0,0)});o.observe(v,{childList:true});
  setTimeout(()=>{if(run===RUN&&sk.isConnected){sk.hidden=false;v.replaceChildren(sk);if(other)scrollTo(0,0)}},150)}
${/* The press itself: seen at once, and for at least 90 ms. What was read ahead for another page is no answer for a button. One invoice is read when its link is pressed, never because somebody went over it: each read of it stands in the security log. */""}
{let P=null,soon=0;const at=(e,q)=>e.target&&e.target.closest?e.target.closest(q):null,up=()=>{const x=P;P=null;if(x)setTimeout(()=>x.classList.remove('pressed'),90)};
  const down=(e)=>{up();const x=at(e,'a[href],button,summary,[role=button],label:has(> [type=radio])'),link=x&&x.matches('a[href^="#/"]');FAST.used=null;if(!link)FAST.near.clear();if(!x||x.disabled)return;P=x;x.classList.add('pressed');if(link)ahead(x,e.pointerType!=='touch')};
  const ahead=(a,sure)=>{const h=a.getAttribute('href');if(h!==location.hash&&(sure||!/^#\/invoices\/./.test(h)))fastReads(h).forEach((p)=>fastAhead(p))};
  addEventListener('pointerdown',down,true);addEventListener('keydown',(e)=>{if((e.key==='Enter'||e.key===' ')&&!e.repeat)down(e)},true);
  for(const k of ['pointerup','pointercancel','keyup','blur'])addEventListener(k,up,true);
  for(const k of ['pointerover','focusin'])document.addEventListener(k,(e)=>{clearTimeout(soon);const a=at(e,'a[href^="#/"]');if(a&&!FAST.used)soon=setTimeout(()=>ahead(a),80)},{passive:true})}
`;

export const FAST_CSS = `
${/* The press, and the page that is being left (./consoleFast.ts): opacity only, so nothing moves and nothing is laid out again. */""}
:root:root body .pressed:not(#a) { opacity: .6 !important; transition-duration: 0s !important; } #view > [inert] { opacity: .5; transition: opacity .12s; }
`;
