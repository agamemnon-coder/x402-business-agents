// The small script of the open company's page (./openCompanyPage.ts), in the page itself with the page's own nonce. It asks this address
// whether anything changed, every three seconds while an invoice is due and every twelve in between (a hall full of people has one address), puts the new pieces in their place, draws the seals, opens an invoice, and shows the newest of
// each kind in turn. It counts nothing and makes nothing up: every word and figure comes from the server as it is, and is put in as text.
//
// What moves, and when: a new invoice lands once and its steps come in one after another, each with the second it really happened; its ring
// takes its place. The paper changes every nine seconds while nothing comes, with when that invoice came on it; that can be paused, and for
// who asks the device for no motion it does not begin and nothing moves.
import { scriptJson } from "../../../src/lib/scriptJson.js";
import { SEAL_JS } from "../../../src/ui/seal.js";
import { OPEN_PATH } from "./openCompany.js";
import { MAKE_JS } from "./openCompanyTree.js";
import type { OpenView } from "./openCompanyPage.js";
import { OPEN, type Lang } from "./openCompanyWords.js";

export function openScript(l: Lang, v: OpenView): string {
  const w = OPEN[l], words = { pause: w.pause, play: w.play, another: w.another, back: w.one.back, is: w.is, today: w.today, soon: [0, 1, 2].map((n) => w.soon(n === 2 ? 77 : n)) };
  // What the page has already stands in it; the script gets the papers that come in turn, and what it needs to know of the rest.
  return `${SEAL_JS}(()=>{"use strict";const W=${scriptJson(words)},P=${scriptJson(OPEN_PATH)},L=${scriptJson(l)};let V=${scriptJson({ v: v.v, next: v.next, papers: v.papers })};
${MAKE_JS}${SCRIPT}})();`;
}

const SCRIPT = String.raw`
const box=document.getElementById('open'),$=(s,e=box)=>e.querySelector(s),$$=(s,e=box)=>[...e.querySelectorAll(s)],still=matchMedia('(prefers-reduced-motion: reduce)');
const desk=$('.oc-pp'),cap=$('.oc-cap'),wall=$('.oc-wall'),told=$('[role=status]'),turn=$('.oc-turn'),key=$('button',turn),dlg=document.querySelector('.oc-dlg'),has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);

${/* A seal is drawn where a signed payment's hash stands, and nowhere else. */""}
function seals(root){for(const e of root.querySelectorAll('[data-sha]:not(.drawn)')){const s=document.createElement('div');s.className='sl';e.append(s);e.classList.add('drawn');PurserSeal.seal(s,{sha:e.dataset.sha,signatures:'passkey',state:'signed'})}}
function unseal(root){for(const e of root.querySelectorAll('.sl')){const a=PurserSeal.at(e);if(a&&a.stop)a.stop()}}

${/* The ring that belongs to the paper on the desk is marked. */""}
const mark=(n)=>{for(const e of $$('.r.on'))e.classList.remove('on');const e=$('.r[data-n="'+n+'"]');if(e)e.classList.add('on')};
let at=0,run=!still.matches,timer=0;
function lay(i,how){const p=V.papers[i];if(!p)return;at=i;const e=make(p.tree);if(how&&!still.matches)e.classList.add(...how.split(' '));unseal(desk);desk.replaceChildren(e);seals(desk);mark(p.n)}
const wait=()=>{clearTimeout(timer);if(run&&V.papers.length>1)timer=setTimeout(()=>{if(!document.hidden&&!dlg.open)lay((at+1)%V.papers.length,'turn');wait()},at===0?14000:9000)};
const button=()=>{turn.hidden=V.papers.length<2;key.textContent=still.matches?W.another:run?W.pause:W.play;$('span',turn).textContent=''};
key.addEventListener('click',()=>{if(still.matches){lay((at+1)%V.papers.length);return}run=!run;button();if(run){lay((at+1)%V.papers.length,'turn')}wait()});
still.addEventListener('change',()=>{if(still.matches){run=false;button();wait()}});

${/* The wall: one stop for the keyboard, and the arrows go through it as it stands on the screen. */""}
const name=(r)=>r.getAttribute('aria-label'),say=(r)=>{cap.replaceChildren();const s=name(r),c=s.indexOf(', '),b=document.createElement('b');b.textContent=s.slice(0,c);cap.append(b,s.slice(c))},still0=[...cap.childNodes],rest=()=>{cap.replaceChildren(...still0)};
wall.addEventListener('pointerover',(e)=>{const r=e.target.closest('.r');if(r)say(r)});wall.addEventListener('pointerout',rest);
wall.addEventListener('focusin',(e)=>{const r=e.target.closest('.r');if(!r)return;for(const x of $$('.r[tabindex="0"]',wall))x.tabIndex=-1;r.tabIndex=0;say(r)});wall.addEventListener('focusout',rest);
wall.addEventListener('keydown',(e)=>{const r=e.target.closest('.r');if(!r||e.altKey||e.ctrlKey||e.metaKey)return;const days=$$('.oc-days>li',wall).filter((d)=>d.offsetParent!==null||d.getClientRects().length),d=r.closest('.oc-days>li'),mine=$$('.r',d),i=mine.indexOf(r),x=days.indexOf(d),flat=matchMedia('(max-width: 900px)').matches;
  const side=(n)=>{for(let k=x+n;k>=0&&k<days.length;k+=n){const o=$$('.r',days[k]);if(o.length)return o[Math.min(i,o.length-1)]}return null},along=(n)=>mine[i+n]||(n>0?($$('.r',days[x+1]||d)[0]):($$('.r',days[x-1]||d).at(-1)))||null;
  const go=flat?{ArrowRight:()=>along(1),ArrowLeft:()=>along(-1),ArrowUp:()=>side(1),ArrowDown:()=>side(-1)}:{ArrowDown:()=>along(1),ArrowUp:()=>along(-1),ArrowRight:()=>side(1),ArrowLeft:()=>side(-1)},all={...go,Home:()=>$$('.r',wall)[0],End:()=>$$('.r',wall).at(-1)};
  if(!has(all,e.key))return;const to=all[e.key]();e.preventDefault();if(to)to.focus()});
$('.oc-more').addEventListener('click',()=>{wall.classList.add('all');seals(wall);const f=$('.r',wall);if(f)f.focus()});

${/* One invoice, over the page. Its address is a page of its own, for who sends it on or has no script. */""}
let from=null,asked=0;
async function show(n,push){
  const mine=++asked;let t=null;try{const r=await fetch(P+'/invoices/'+n+'?lang='+L,{credentials:'omit'});if(r.ok)t=(await r.json()).tree}catch{}
  if(mine!==asked)return;if(!t){location.href='/v1/azure?'+(L==='nl'?'lang=nl&':'')+'invoice='+n;return}
  const x=document.createElement('div'),b=document.createElement('button');x.className='oc-x';b.type='button';b.textContent=W.back;b.addEventListener('click',()=>dlg.close());x.append(b);unseal(dlg);dlg.replaceChildren(x,make(t));if(!dlg.open)dlg.showModal();dlg.scrollTop=0;seals(dlg);const h=dlg.querySelector('h2');if(h)h.focus({preventScroll:true});
  if(push)history.pushState({n},'','?'+(L==='nl'?'lang=nl&':'')+'invoice='+n);
}
const bare=()=>'/v1/azure'+(L==='nl'?'?lang=nl':'');
box.addEventListener('click',(e)=>{const r=e.target.closest('.r'),p=e.target.closest('.op[data-n]');if(e.defaultPrevented||e.button||e.ctrlKey||e.metaKey||e.shiftKey)return;if(r){e.preventDefault();from=r;show(r.dataset.n,true)}else if(p&&!String(getSelection())){from=null;show(p.dataset.n,true)}});
dlg.addEventListener('click',(e)=>{if(e.target===dlg)dlg.close()});dlg.addEventListener('close',()=>{asked++;unseal(dlg);if(/[?&]invoice=/.test(location.search))history.pushState(null,'',bare());if(from)from.focus({preventScroll:true})});
addEventListener('popstate',()=>{const m=/[?&]invoice=(\d+)/.exec(location.search);if(m)show(m[1],false);else if(dlg.open)dlg.close()});

${/* What the server says is new: the words, the month, and each ring whose mark changed. */""}
const svg=(o,n)=>make(['svg',{viewBox:'0 0 40 40','aria-hidden':'true',...(o==='stopped'?{class:'t'+n%8}:{})},['use',{href:'#m-'+o}]]);
function ring(a,[n,o,who,sum,sha]){a.className='r r-'+o;a.setAttribute('aria-label',who+', '+sum+', '+W.is[o]);unseal(a);if(sha)a.dataset.sha=sha;else delete a.dataset.sha;a.replaceChildren(svg(o,n))}
function walls(v){
  const list=$('.oc-days',wall),n=v.days.length;box.style.setProperty('--cols',v.cols);
  v.days.forEach((d,i)=>{let li=list.children[i];if(!li){li=document.createElement('li');const h=document.createElement('h3'),s=document.createElement('span');h.setAttribute('aria-label',d.long);h.append(s);li.append(h,document.createElement('ol'));list.append(li)}
    li.className=[n-i>14?'old':'',i%7===0&&n-i>3?'tick':'',i===n-1?'now':''].filter(Boolean).join(' ');$('h3 span',li).textContent=i===n-1?W.today:d.short;
    const ol=$('ol',li);d.rings.forEach((r,k)=>{let c=ol.children[k],a=c&&c.firstChild;const fresh=!c;if(fresh){c=document.createElement('li');a=document.createElement('a');a.href='/v1/azure?'+(L==='nl'?'lang=nl&':'')+'invoice='+r[0];a.tabIndex=-1;a.dataset.n=r[0];c.append(a);ol.append(c)}
      if(fresh||!a.classList.contains('r-'+r[1])||(r[4]||'')!==(a.dataset.sha||'')){ring(a,r);if(fresh)a.classList.add('born')}})});
  if(!$('.r[tabindex="0"]',wall)){const r=$$('.r',wall).at(-1);if(r)r.tabIndex=0}$('.oc-more').hidden=n<=14;seals(wall);
}
function news(v){
  const was=V.papers[0],now=v.papers[0],come=now&&(!was||was.n!==now.n),more=was&&now&&was.n===now.n&&JSON.stringify(was.tree)!==JSON.stringify(now.tree);V=v;
  $('.oc-head').replaceChildren(make(v.head));const k=$('.oc-keys');unseal(k);k.replaceChildren(make(v.key));seals(k);$('.oc-next span').textContent=v.bar;$('.oc-next').classList.toggle('still',!v.next&&!!v.bar);box.classList.toggle('none',!v.papers.length);walls(v);
  const u=document.querySelector('.oc-under');u.replaceChildren(make(v.below));
  if(come){desk.parentElement.classList.remove('bare');lay(0,'in new');told.textContent=desk.textContent?[$('h2',desk),$('.op-amt',desk),$('.op-tag',desk)].map((e)=>e?e.textContent:'').join(', '):''}else if(more&&at===0)lay(0,'');
  button();wait();soon();
}
const soon=()=>{const i=$('.oc-next i');if(!V.next){i.textContent='';return}const m=Math.round((Date.parse(V.next)-Date.now())/60000);i.textContent=m>600?'':m<1?W.soon[0]:m===1?W.soon[1]:W.soon[2].replace('77',m)};
let missed=0,hot=0;
const near=()=>{const n=V.next?Date.parse(V.next):0,t=Date.now();if(n&&t>n-15000&&t<n+75000)hot=n+75000;return t<hot};
async function ask(){
  near();
  if(!document.hidden)try{const r=await fetch(P+'/page?lang='+L+'&v='+encodeURIComponent(V.v),{credentials:'omit'});if(!r.ok)throw 0;const v=await r.json();missed=0;if(v.v!==V.v&&v.papers)news(v)}catch{missed++}
  setTimeout(ask,missed>3?30000:near()?3000:12000);
}
seals(box);button();wait();soon();setInterval(soon,15000);if(V.papers[0])mark(V.papers[0].n);setTimeout(ask,near()?3000:6000);
const first=document.querySelector('.oc-at');if(first){const m=/[?&]invoice=(\d+)/.exec(location.search);if(m){first.remove();show(m[1],false)}}
`;
