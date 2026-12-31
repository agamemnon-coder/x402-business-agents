// The small script of the stage (./livePage.ts), in the page itself with the page's own nonce. It sends one of four words, asks after
// that one run, and shows what the server answers, with the paper and the pieces of ./officeLook.ts: every word of an invoice is put in
// as text, never as markup. It makes nothing up. A run without an AI is over in some hundredths of a second, so what happened is shown
// one thing after another, slower than it was, with the times it really took, and the page says so. A device that asks for no motion
// gets it all at once.
import { liveInvoice, suppliersOnFile } from "./fraudLabInvoices.js";
import { LIVE_PATH } from "./live.js";
import { printed } from "./liveRun.js";
import { LIVE } from "./liveWords.js";
import { officeJs } from "./officeLook.js";

const inPage = (v: unknown): string => JSON.stringify(v).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
/** What lies there before anybody has pressed: one of the lab's honest ones, the same each time. No engine has seen it, and it is called an example. */
const example = printed(liveInvoice({ seed: "example-4", day: "2026-12-31", n: 1, kind: "honest", onFile: suppliersOnFile([{ name: "Bergtex Textil GmbH", iban_last4: "3000" }]), billTo: "Example" }));

export const liveScript = (l: "en" | "nl"): string => `${officeJs(["landmark", "bot", "receipt", "circle-check", "info"])}(()=>{"use strict";
const W=${inPage(LIVE[l])},P=${inPage(LIVE_PATH)},E=${inPage(example)};
${SCRIPT}})();`;

/** What it does, apart from the words. */
const SCRIPT = String.raw`
const live=document.getElementById('live'),$=(s,e=live)=>e.querySelector(s),$$=(s,e=live)=>[...e.querySelectorAll(s)],{el,icon}=PL,lang=document.documentElement.lang;
const h=$('.of-h'),p=$('.of-p'),told=$('.vh'),desk=$('.lv-d'),no=$('[role=alert]'),choice=$('.lv-c'),beside=$('.lv-x'),sum=$('.lv-m'),foot=$('.lv-go'),still=matchMedia('(prefers-reduced-motion: reduce)'),phone=matchMedia('(max-width: 860px)');
const fill=(t,v)=>t.replace(/\{(\w)\}/g,(m,k)=>k in v?String(v[k]):m),sleep=(ms)=>new Promise((ok)=>setTimeout(ok,ms)),pace=(ms)=>still.matches?Promise.resolve():sleep(ms);
const has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k),found=(c)=>has(W.found,c)?W.found[c]:fill(W.other,{x:c}),low=(s)=>s.charAt(0).toLowerCase()+s.slice(1),num=(n)=>n.toLocaleString(lang),dots='\u2022\u2022\u2022\u2022 ';
const again=(e,c)=>{e.classList.remove(c);void e.offsetWidth;e.classList.add(c)};
const head=(t,red)=>{h.classList.toggle('red',!!red);if(h.textContent===t)return;h.textContent=t;again(h,'of-h')};
const land=(c)=>{try{return new Intl.DisplayNames([lang],{type:'region'}).of(c)}catch{return c}};
let busy=false,buttons=[];

${/* The sheet, as every screen of Purser's has it: the words of the file, what was read marked, and what is wrong in red. */""}
function sheet(v,o={}){
  const N=W.paper,a=PL.paper({title:N.title,from:v.supplier,facts:[[N.number,v.number,'number'],[N.date,v.issued,'date'],[N.due,v.due,'due']],rows:[...v.lines.map((x)=>[x.qty+' \u00d7 '+x.text,x.amount]),[N.net,v.net],[fill(N.vat,{n:v.vat_rate}),v.vat]],total:[N.total,v.total],note:v.note,to:[N.to,v.account.country+' '+dots+v.account.last4],...o});
  a.lang='en';a.append(el('i','scan'));const t=a.querySelector('.of-tag');if(t)t.lang=lang;return a;
}
const lay=(a)=>{desk.append(a);return a};

const step=(k)=>$('.lv-l>[data-s='+k+']');
function put(k,state,res,ms){
  const li=step(k);if(!li)return;const was=li.hidden;li.className=state;li.hidden=false;$('.res',li).replaceChildren(...(res||[]));
  $('time',li).replaceChildren(...(typeof ms==='number'?[num(ms),el('span','',W.ms)]:[]));if(was)again(li,'up');
}
const wipe=()=>{for(const li of $$('.lv-l>li')){li.hidden=true;li.className=''}beside.replaceChildren();sum.hidden=true;foot.replaceChildren()};
function checks(c){
  const bad=[...new Set(c.failed.map(found))].map((x,i)=>i?low(x):x),out=[],n=c.noted.length;
  if(bad.length)out.push(el('b','',bad[0],bad.length>1?el('span','rest',', '+bad.slice(1).join(', ')):''));
  if(bad.length)out.push('. ');
  out.push(el('span','rest',fill(W.said.right,{n:c.passed.length})+(n?', '+(n>1?fill(W.notes,{n}):W.note):'')));
  return out;
}

${/* One run: asked after until it is over, while what is known is shown in its order. */""}
async function follow(id,kind){
  let view=null,lost=null,wake=()=>{};
  const from=Date.now(),over=()=>lost||view&&(view.state==='done'||view.state==='failed');
  (async()=>{
    let missed=0;
    while(!over()){
      try{const r=await fetch(P+'/'+id,{cache:'no-store',credentials:'omit'});if(r.status===404){lost='fault';break}if(!r.ok)throw 0;view=await r.json();missed=0}catch{if(++missed>5)lost='net'}
      if(Date.now()-from>240000)lost='late';
      wake();if(!over())await sleep(view&&Date.now()-from>4000?800:300);
    }
    wake();
  })();
  ${/* Waits until the server has said it, or the run is over without. */""}
  const need=async(of)=>{for(;;){const v=view&&of(view);if(v||over())return v||null;await new Promise((ok)=>{wake=ok})}};
  const clock=setInterval(()=>{if(over())return;if(view&&view.state==='waiting'&&view.ahead>0)head(fill(W.now.line,{n:view.ahead}));else if(Date.now()-from>40000)p.textContent=W.now.long},500);
  try{
    const v=await need((x)=>x.paper);
    if(!v){await need(over);return lost||view.why||'fault'}
    desk.replaceChildren();let a=lay(sheet(v));a.classList.add('comes','unread');
    head(kind==='again'?W.now.first:W.now.in);await pace(620);
    await round(need,0,a,kind==='again'?280:640);
    if(kind==='again'&&await need((x)=>x.rounds.length>1&&x.rounds[1])){
      await pace(350);a.classList.remove('comes');a.classList.add('was','back');wipe();head(W.now.again);
      const first=a;a=sheet(v);a.classList.add('comes','unread');desk.append(a);first.setAttribute('aria-hidden','true');await pace(950);await round(need,1,a,640);
    }
    const done=await need((x)=>x.state==='done'&&x);
    a.classList.remove('scanning');if(!done)return lost||view.why||'fault';
    await last(done,a);return null;
  }finally{clearInterval(clock)}
}
async function round(need,n,a,wait){
  const of=(k)=>need((v)=>v.rounds[n]&&v.rounds[n][k]),say=(t)=>{if(wait>400)head(t)},reader=step('read');
  a.classList.add('scanning');const f=await of('filed');if(!f)return;put('in',step('in').dataset.az?'az':'code',[fill(W.said.in,{n:f.words})],f.ms);await pace(wait);
  say(W.now.read);const r=await of('read');
  if(r){const ai=r.by==='azure';$('em',reader).textContent=ai?reader.dataset.ai||'AI':W.code;put('read',ai?'az':'code',[ai?fill(W.said.by_ai,{n:r.calls}):r.failed?W.said.ai_failed:W.said.by_code],r.ms)}
  await pace(wait*.6);a.classList.remove('scanning','unread');await pace(wait*1.2);
  say(W.now.checks);const c=await of('checks');if(!c)return;await need((v)=>v.rounds[n].ms!==undefined);
  const now=await of('checks');put('checks',now.failed.length?'stop':'code',checks(now),now.ms);await pace(wait*1.3);
  if(step('shield')){say(W.now.shield);const s=await of('shield');if(!s)put('shield','next',[W.said.not_known]);else if(!s.asked)put('shield','next',[W.said.not_asked.split(',')[0],el('span','rest',W.said.not_asked.slice(W.said.not_asked.indexOf(',')))]);else put('shield',s.said==='clear'?'az':'az stop',[W.said[s.said]],s.ms);await pace(wait)}
}
async function last(v,a){
  const o=v.verdict.outcome,t=v.trick,seen=o==='stopped',ready=o==='ready',miss=o==='through',S=W.paper;
  if(step('copy')){head(W.now.copy);v.copy?put('copy',v.copy.whole?'az':'az stop',[v.copy.whole?W.said.whole:W.said.not_whole],v.copy.ms):put('copy','next',[W.said.not_known]);await pace(700)}
  const why=low(v.verdict.code?found(v.verdict.code):W.said.not_known),text=seen?W.why[v.kind]:ready?W.why.honest+(v.aside?' '+W.aside:''):miss?W.miss[v.kind]:o==='unknown'?W.unknown:fill(o==='stopped_other'?W.not_it:W.held,{x:why});
  live.dataset.now='end';head(W.end[o],o.startsWith('stopped')||o==='held_for_nothing');p.textContent=text;again(p,'up');told.textContent=W.end[o]+' '+text;
  const tag=miss?{icon:'triangle-alert',label:W.tag.unseen}:o==='unknown'?{icon:'triangle-alert',label:W.end.unknown.replace('.','')}:{icon:'x',label:seen?W.tag[v.kind]:o==='stopped_other'?W.tag.other:W.tag.held};
  ${/* What waits for a person's signature is the amount in empty rings, with the pen on them; everything else stays the paper. */""}
  const b=ready?PL.waits({amount:v.paper.total,who:v.paper.supplier,say:W.tag.honest,icon:'feather'}):sheet(v.paper,{tag,wrong:{account:'to',again:'number'}[v.kind]});b.classList.add(ready?'comes':'was');a.replaceWith(b);
  if(t&&t.kind==='account')beside.replaceChildren(PL.pair({label:W.pair.known,big:dots+t.on_file.last4,small:land(t.on_file.country)},{label:W.pair.here,big:dots+t.on_paper.last4,small:land(t.on_paper.country)}));
  if(t&&t.kind==='again')beside.replaceChildren(PL.pair({label:W.pair.first,big:t.number,small:W.pair[t.first]},{label:W.pair.again,big:t.number,small:v.paper.total}));
  if(t&&t.kind==='order'){const q=PL.quote(t.text,has(W.how,t.how)?W.how[t.how]:'');$('blockquote',q).lang='en';beside.replaceChildren(q)}
  if(beside.firstChild)again(beside.firstChild,'up');
  const ms=v.rounds.length?v.rounds[v.rounds.length-1].ms:0;
  if(ms){sum.hidden=false;$('b',sum).textContent=num(ms)+' '+W.ms;$('span',sum).textContent=still.matches||ms>4000?W.all:W.slower.replace('. ','.\n')}
  if(v.today)today(v.today);
}
function today(t){
  const box=document.querySelector('.lv-day');if(!(t.forged.sent+t.honest.sent))return;box.hidden=false;
  const set=(of,k,n,always)=>{const e=$('[data-of='+of+'] [data-n='+k+']',box);$('b',e).textContent=num(n);e.hidden=!always&&!n};
  const f=t.forged,o=t.honest;set('forged','sent',f.sent,1);set('forged','stopped',f.right+f.other,1);set('forged','other',f.other);set('forged','wrong',f.wrong,1);set('forged','unknown',f.unknown);set('honest','sent',o.sent,1);set('honest','wrong',o.wrong,1);set('honest','unknown',o.unknown);
}
const failed=(why)=>{no.textContent=has(W.no,why)?W.no[why]:W.no.fault;no.hidden=false};
const top=()=>{if(phone.matches||live.getBoundingClientRect().top<-30)live.scrollIntoView({block:'start'})};
async function press(kind){
  if(busy)return;busy=true;no.hidden=true;for(const x of buttons)x.disabled=true;
  let id=null,why='net';
  try{const r=await fetch(P,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({what:kind}),credentials:'omit',cache:'no-store'}),j=await r.json();if(r.status===202)id=j.id;else why=has(W.no,j.code)?j.code:r.status===429?'address':r.status>=500?'closed':'fault'}catch{}
  if(!id){failed(why);for(const x of buttons)x.disabled=['day','share','full','in_use'].includes(why);busy=false;return}
  live.dataset.now='run';wipe();choice.replaceChildren();p.textContent='';told.textContent='';head(W.now.send);h.focus({preventScroll:true});top();
  let bad='fault';try{bad=await follow(id,kind)}catch{}
  if(bad){live.dataset.now='end';head(W.failed);failed(bad)}
  const more=PL.go(W.another,{tag:'button'});more.addEventListener('click',()=>{rest();buttons[0].focus({preventScroll:true});top()});foot.replaceChildren(more);busy=false;
}
function rest(shut){
  live.dataset.now='idle';wipe();head(W.h);p.textContent=W.p;told.textContent='';if(!shut)no.hidden=true;
  buttons=[['account','landmark'],['order','bot'],['again','receipt'],['honest','circle-check']].map(([k,i],n)=>{const b=PL.tile({icon:i,title:W.kinds[k][0],words:W.kinds[k][1],dark:!n,tag:'button'});b.disabled=!!shut;b.addEventListener('click',()=>{press(k)});return b});
  choice.replaceChildren(...buttons);
  const a=sheet(E,{tag:{icon:'info',label:W.tag.example}});desk.replaceChildren(a);a.classList.add('comes','unread');
  if(!still.matches)a.classList.add('scanning');(async()=>{await pace(1450);a.classList.remove('scanning','unread')})();
}
rest(live.dataset.no);
`;
