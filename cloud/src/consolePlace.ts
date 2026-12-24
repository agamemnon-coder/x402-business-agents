// Where the reader stands when the portal changes page (24 Dec 2026, the check from the outside). The portal is one
// document, so the browser does none of this by itself:
//
// - A new step starts at the top; Back and Forward return to the place that was left. Each entry of the history gets a
//   number of its own (history.state) and its place is kept in this page's memory, never stored.
// - The new page's heading takes the focus, so a screen reader says where it is and Tab starts there. The page a visit
//   opens on takes none, and a page that put the focus somewhere itself keeps it.
// - A button that was switched off while it worked (Face ID, a request) lost the focus. It gets it back; when the button
//   is gone, the heading of the card it stood in takes it.
// - A field that is refused says so to everyone: the words beside it, tied to it, and the focus back in it.

export const PLACE_JS = String.raw`
// --- Where the reader stands (./consolePlace.ts) --------------------------------------------------------------------------
const PL_H1='h1,[aria-level="1"]',PL={at:null,y:new Map(),n:0,shown:false,path:null,pressed:null,near:[],till:0};
const plPath=()=>(location.hash||'#/').split('?')[0];
/** What is wrong with a field: said where the reader looks (out), tied to the field, which takes the focus; typing clears the mark. */
function fieldBad(f,out,words){const n=note(words,'bad');n.id=f.id+'-bad';out.replaceChildren(n);f.setAttribute('aria-invalid','true');f.setAttribute('aria-describedby',n.id);f.focus();
  f.addEventListener('input',()=>{f.removeAttribute('aria-invalid');f.removeAttribute('aria-describedby');if(n.isConnected)n.remove()},{once:true})}
/** This entry's number, given when it has none yet; seen: it had one, so the reader came back to it. */
function plEntry(){const s=history.state;if(s&&typeof s.place==='string'){PL.at=s.place;return true}
  PL.at=Date.now().toString(36)+'.'+(++PL.n);history.replaceState({place:PL.at},'');return false}
const plLost=()=>{const a=document.activeElement;return !a||a===document.body||!a.isConnected};
const plHead=(h)=>{if(!h)return;if(!h.hasAttribute('tabindex'))h.tabIndex=-1;h.focus({preventScroll:true})};
/** Back at a place further down than the page is yet: tried again while its parts arrive, until the reader moves. */
function plReturn(y,run){let left=20,moved=false;const stop=()=>{moved=true},on=['wheel','touchstart','keydown','pointerdown'];for(const e of on)addEventListener(e,stop,{passive:true,once:true});
  const go1=()=>{if(moved||run!==RUN)return;scrollTo(0,y);if(Math.abs(scrollY-y)>2&&--left>0)setTimeout(go1,100)};go1()}
/** A change of address: the page is drawn, then the reader is put where they belong. */
async function arrive(){
  const path=plPath(),same=path===PL.path,first=!PL.shown,back=plEntry(),y=back?PL.y.get(PL.at)||0:0,run=RUN+1;PL.path=path;
  if(!first&&!back&&!same)scrollTo(0,0);
  await route();
  // The page sent the reader on (go), or another one was opened meanwhile: that one's arrival does the rest.
  await new Promise((r)=>setTimeout(r,20));if(run!==RUN)return;
  // A page may tidy its own address (history.replaceState): the entry is the same one, its number is given again.
  PL.path=plPath();if(!history.state)history.replaceState({place:PL.at},'');
  PL.shown=true;if(first)return;
  if(back)plReturn(y,run);
  // The same page with another filter: the focus stays on the filter, unless it went with the old drawing.
  const v=view(),a=document.activeElement;if(plLost()||(!same&&!v.contains(a)&&!(a.closest&&a.closest('dialog')))){plHead(v.querySelector(PL_H1));PL.till=Date.now()+4000}}
/** The pressed button is back, or gone for good: the focus it lost. */
function plAfter(){const b=PL.pressed;if(!plLost()||document.querySelector('dialog[open]'))return;
  // A page that draws its heading twice while it loads: the new one takes the focus of the old one.
  if(Date.now()<PL.till){plHead(view().querySelector(PL_H1));return}
  if(!b)return;
  if(b.isConnected){if(!b.disabled&&!b.closest('[hidden]'))b.focus({preventScroll:true});return}
  const near=PL.near.find((n)=>n.isConnected);PL.pressed=null;if(near)plHead(near.querySelector('h1,h2,h3')||view().querySelector(PL_H1))}
function placeWatch(){
  if('scrollRestoration' in history)history.scrollRestoration='manual';
  addEventListener('scroll',()=>{if(PL.at)PL.y.set(PL.at,scrollY)},{passive:true});
  const v=view();let wait=0;
  v.addEventListener('click',(e)=>{const b=e.target.closest&&e.target.closest('button');PL.till=0;if(!b)return;PL.pressed=b;PL.near=[];for(let n=b.parentElement;n&&n!==v;n=n.parentElement)PL.near.push(n);PL.near.push(v)},true);
  new MutationObserver(()=>{if((PL.pressed||PL.till)&&!wait)wait=setTimeout(()=>{wait=0;plAfter()},80)}).observe(v,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled']})}
`;
