// The script of Purser's pane in Outlook, Word, Excel and PowerPoint (./teamsPane.ts), built from the shared parts (PL, ./officeLook.ts).
//
// It asks a program only for what is pressed: the document that is open as a PDF; of the open mail its list of attachments, the files, and
// what its server wrote about the sender; files a person drops or chooses. What it holds it holds in the page: of a pile that was cut off only
// the names of the files that still have to go stay behind, on this device, for a day, to say so (KEPT).
//
// A pile is a queue, one paper at a time. A paper leaves the queue only on an answer: it is in, or Purser said why not. No answer: the same
// paper again, for the same file is never taken in twice. A limit: it waits as long as Purser says, or stops where only another day helps.
// Whatever did not go is named, and one press goes on with it. Nothing here moves that did not happen: each step, check and count is an answer.
import { EXCEL_CSS, EXCEL_JS } from "./officeExcelJs.js";
import { MORE_CSS, MORE_JS } from "./officeMoreJs.js";

export const PANE_CSS = `${EXCEL_CSS}${MORE_CSS}.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
main{max-width:1080px;margin:0 auto;padding:18px 16px 26px;container-type:inline-size}
main .of-h{font-size:clamp(36px,min(12.6cqi,12vh),58px)}main .of-h.long{font-stretch:100%}main .of-p{margin-top:12px}
/* The great moment of a screen stands on ink, edge to edge (PL.band). */
.ink{margin:-18px -16px 0;padding:18px 16px 28px}.ink .top{margin-bottom:22px}main .ink .of-h{font-size:clamp(38px,min(13.2cqi,13vh),70px)}main .ink .of-h.long{font-size:clamp(36px,11.4cqi,70px)}.cnt{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 .3em;font-size:.47em;letter-spacing:-.035em;line-height:1.1}.cnt b{font-size:2.13em;font-weight:740;line-height:.98;letter-spacing:-.055em}main .ink .of-h.end{font-size:clamp(54px,19.4cqi,104px);font-stretch:108%}.ink .of-wait{max-width:330px;margin:18px auto 0}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px;min-height:30px}.top b{display:flex;align-items:center;gap:9px;font-size:17px;font-weight:720;letter-spacing:-.02em}.top i{display:grid;place-items:center;width:30px;height:30px;border-radius:8px;background:var(--ink);color:var(--on)}.top i .of-i{width:18px;height:18px}.top span{color:var(--amber);font-size:15px;font-weight:620}
.act{display:grid;justify-items:start;gap:4px;margin-top:22px}.act .of-go{width:100%;max-width:420px}
.drop{color:var(--soft);font-size:16px;line-height:1.4}.foot{margin-top:26px;color:var(--soft);font-size:15px;line-height:1.45;max-width:46ch}
.who{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 14px;margin-top:14px;font-size:20px;line-height:1.25;font-weight:680;letter-spacing:-.02em}.who span{overflow-wrap:anywhere;min-width:0}.who b{font-weight:740;white-space:nowrap}
.why{margin-top:18px;display:grid;gap:12px}.why .of-pair{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.why .of-side{min-height:128px;padding:13px 14px 15px;gap:14px;border-radius:15px}.why .of-side b{font-size:23px}.why .of-side b.long{font-size:18px}.why .of-side p{align-items:flex-start}.why .of-side p,.why .of-side div span{font-size:15px}.why .of-quote blockquote{font-size:19px}
.sheet{margin:26px 12px 0 0}.sheet .of-pi{min-height:96cqi}.sheet .of-blank .of-tag span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.list{margin-top:22px}
/* The pile: the sheets that still have to go, each edge one of them. */
.pl{position:relative;margin:24px 14px 0 0;height:190px;max-width:420px}.pl .e{position:absolute;left:0;right:0;top:0;height:132px;border-radius:7px;background:#fff;box-shadow:0 0 0 1px rgba(11,28,44,.16)}.pl .e:last-of-type{box-shadow:0 0 0 1px rgba(11,28,44,.16),0 -14px 30px -18px rgba(11,28,44,.4)}
.pl .now{position:absolute;inset:0 0 auto 0;height:132px;padding:15px 17px;color:#0b1c2c;display:flex;flex-direction:column;justify-content:space-between;gap:8px;font-size:17px;line-height:1.25;font-weight:680;letter-spacing:-.015em}.pl .now span:first-child{overflow-wrap:anywhere;unicode-bidi:isolate;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.pl .now .of-tag{align-self:flex-end;margin-right:-28px;font-size:17px;max-width:100%}.pl .of-tag{animation:none}
.trays{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin-top:16px}.tray{position:relative;display:flex;flex-direction:column;justify-content:space-between;gap:10px;min-height:104px;padding:12px 14px 13px;border-radius:16px;background:var(--sheet);box-shadow:inset 0 0 0 2px var(--line);overflow:hidden}
.tray b{font-size:42px;line-height:1;font-weight:740;letter-spacing:-.05em}.tray span{font-size:15.5px;font-weight:620;line-height:1.2;letter-spacing:-.015em}.tray.none{display:none}.tray.stopped:not(.none){background:var(--ink);color:var(--on);box-shadow:none}.tray.stopped:not(.none) b{color:var(--no)}
.tray u{position:absolute;right:13px;bottom:46px;width:44px;display:flex;flex-direction:column-reverse;text-decoration:none}.tray u i{height:4px;background:#fff;box-shadow:0 0 0 1px rgba(11,28,44,.22);border-radius:1px 1px 0 0}
.fly{position:fixed;z-index:9;width:58px;height:74px;border-radius:4px;background:#fff;box-shadow:0 0 0 1px rgba(11,28,44,.2),0 12px 22px -12px rgba(11,28,44,.5);pointer-events:none}
.note{margin-top:14px;min-height:23px;font-size:16px;line-height:1.4;font-weight:600}
.cnt.red{color:var(--red)}
/* What came of each. */
.res{margin-top:26px}.res h2{display:flex;gap:9px;align-items:baseline;font-size:19px;font-weight:700;letter-spacing:-.02em}.res li{padding:13px 0;border-top:1.5px solid var(--line)}.res ul{margin-top:8px}.res .r{display:flex;justify-content:space-between;gap:2px 14px;flex-wrap:wrap;font-weight:660;font-size:17px;line-height:1.3}.res .r span{overflow-wrap:anywhere;min-width:0;unicode-bidi:isolate}.res .r b{white-space:nowrap;font-weight:700}.res .w{margin-top:3px;font-size:16px;line-height:1.38;color:var(--soft);overflow-wrap:anywhere}.res .stop .w{color:var(--ink);font-weight:600}.res .r .of-i{display:inline-block;width:20px;height:20px;flex:none;margin:0 7px 0 -3px;vertical-align:-4px;color:var(--red);stroke-width:2.8}
.res summary{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:52px;font-size:18px;font-weight:680;letter-spacing:-.02em;cursor:pointer;border-top:1.5px solid var(--line);list-style:none}.res summary::-webkit-details-marker{display:none}.res summary b{font-weight:740;font-size:22px}.res details li:first-child{border-top:0;padding-top:2px}.res details ul{margin:0}
.res a{color:inherit;text-decoration:none;display:block}.res a:hover .r span:first-child{text-decoration:underline;text-underline-offset:4px}
.over{position:fixed;inset:10px;z-index:20;display:grid;place-items:center;border-radius:20px;background:var(--ink);color:var(--on);font-size:44px;font-weight:730;font-stretch:112%;letter-spacing:-.045em;line-height:1.05;text-align:center;pointer-events:none}
@media(min-width:680px){.two{display:grid;grid-template-columns:minmax(0,1fr) minmax(300px,440px);gap:0 48px;align-items:start}.two>.ink{grid-column:1/-1}.two>.sheet{margin-top:26px;grid-column:2;grid-row:2/span 2}.two>.list{grid-column:1}}@media(min-width:1080px){main>.ink{margin-inline:calc(50% - 50vw);padding-inline:calc(50vw - 50% + 0px)}}@container(min-width:640px){.trays{grid-template-columns:repeat(4,minmax(0,1fr))}.why .of-side{padding:18px 20px}}
@media(forced-colors:active){.tray,.pl .e,.fly{border:1px solid}.pl .e,.pl .now{forced-color-adjust:none}}`;

export const PANE_JS = String.raw`
(()=>{'use strict';
const W=__WORDS__,ORIGIN=__ORIGIN__,MOST=__MOST__,O=window.Office,{el,icon}=PL,main=document.getElementById('main'),said=document.getElementById('said'),over=document.getElementById('over'),root=document.documentElement,calm=matchMedia('(prefers-reduced-motion: reduce)').matches;
let lang=root.lang==='nl'?'nl':'en',host='',web=false,going=false,me='',opened=false,adding=null,extra=()=>null;
const w=(k,v)=>{let s=W[lang][k]||'';for(const a in v||{})s=s.split('{'+a+'}').join(String(v[a]));return s};
const n1=(one,many,n)=>w(n===1?one:many,{n});
const wait=(ms)=>new Promise((ok)=>setTimeout(ok,ms));
const late=(p,ms)=>Promise.race([p,new Promise((_ok,no)=>setTimeout(()=>no(new Error('late')),ms))]);
${/* An Office call with a callback, as a promise. */""}
const call=(of,name,...args)=>new Promise((ok,no)=>{try{of[name](...args,(r)=>r.status==='succeeded'?ok(r.value):no(r.error||new Error('failed')))}catch(e){no(e)}});
const has=(set,v)=>{try{return O.context.requirements.isSetSupported(set,v)}catch{return false}};
${/* Only Purser's own pages. A program on a desktop would open them in the pane itself, so there it is asked for the person's browser. */""}
const to=(a,url)=>{a.href=typeof url==='string'&&url.startsWith(ORIGIN+'/')?url:ORIGIN+'/';a.target='_blank';a.rel='noopener noreferrer';a.addEventListener('click',(e)=>{try{if(has('OpenBrowserWindowApi','1.1')){O.context.ui.openBrowserWindow(a.href);e.preventDefault()}}catch{}});return a};
const go=(words,url)=>to(PL.go(words,{wide:true}),url),press=(words,run,o)=>{const b=PL.go(words,{tag:'button',wide:true,...o});b.addEventListener('click',run);return b},quiet=(words,run)=>{const b=PL.link(words,{tag:'button'});b.addEventListener('click',run);return b};
const top=()=>el('div','top',[el('b','',[el('i','',icon('feather')),'Purser']),el('span','',w('test_s'))]);
const show=(kids,o)=>{o=o||{};kids=kids.filter(Boolean);if(o.ink){const b=PL.band([top(),...o.ink.filter(Boolean)]);b.classList.add('ink');kids.unshift(b)}else kids.unshift(top());main.replaceChildren(...kids);for(const h of main.querySelectorAll('.of-h'))h.classList.toggle('long',!h.classList.contains('end')&&h.textContent.split(/\s+/).some((x)=>x.length>13));main.className=o.two?'two':'';main.dataset.stay=o.stay?'1':'';main.setAttribute('aria-busy',o.busy?'true':'false');const h=main.querySelector('h1');if(h){h.tabIndex=-1;if(o.focus)h.focus({preventScroll:true})}if(o.focus)scrollTo(0,0)};
const tell=(t)=>{if(said.textContent!==t)said.textContent=t};
const page=(head,text,act,o)=>show([PL.h(head),text?PL.p(text):null,el('div','act',act)],o);
const openB=()=>go(w('open'),ORIGIN+'/');
const shown=(s)=>String(s||'').replace(/[\p{Cc}\p{Cf}]/gu,' ').replace(/\s+/g,' ').trim().slice(0,200)||w('unnamed');

${/* --- Asking Purser ----------------------------------------------------------------------------------------------- */""}
const token=()=>late(((window.OfficeRuntime&&window.OfficeRuntime.auth)||O.auth).getAccessToken({allowSignInPrompt:true,allowConsentPrompt:true}),120000);
const ask=async(path,body,ms,q)=>{let t;try{t=await token()}catch{return {none:'token'}}
  const r=await fetch('/v1/teams/outlook/'+path+'?'+new URLSearchParams({lang,...(q||{})}),{method:body?'POST':'GET',headers:{authorization:'Bearer '+t,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(ms)});
  const d=await r.json().catch(()=>null);if(r.status===401)return {none:'token'};if(!d||typeof d!=='object')throw new Error('no answer');return d};
const shut=(d)=>{going=false;if(d.none==='token')page(w('token_h'),w(web&&host!=='Outlook'?'token_web':'token',{app:host}),[openB()],{focus:true});else if(d.code==='not_tied')page(w('tie_h'),w('tie'),[go(w('tie_b'),ORIGIN+'/#/connections')],{focus:true});else page(w('shut_h'),d.say||w('away'),[openB()],{focus:true})};
const closed=(d)=>d.none||d.code==='not_tied'||d.code==='role';

${/* --- Files ------------------------------------------------------------------------------------------------------- */""}
const b64=(bytes)=>{let s='';for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode.apply(null,bytes.subarray(i,i+32768));return btoa(s)};
const bytesOf=(s)=>{const t=atob(s),b=new Uint8Array(t.length);for(let i=0;i<t.length;i++)b[i]=t.charCodeAt(i);return b};
const doc16=async(bytes)=>{try{return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].slice(0,8).map((x)=>x.toString(16).padStart(2,'0')).join('')}catch{return ''}};
const TAKES=/\.(pdf|xml|png|jpe?g)$/i,MAIL=/\.eml$/i;
const why=(name,size)=>/\.msg$/i.test(name)?w('msg'):/\.(docx?|xlsx?|pptx?)$/i.test(name)?w('office'):!TAKES.test(name)&&!MAIL.test(name)?w('kind'):size>MOST?w('large'):'';
${/* One thing in a pile: { name, get: () => Promise<{ base64, headers? }>, mail: it still has to be opened, bad: why it cannot go, from: the mail it came out of }. */""}
const ofBlob=(blob,name)=>({name:shown(name),bad:why(String(name||''),blob.size),mail:MAIL.test(name||''),get:async()=>({base64:b64(new Uint8Array(await blob.arrayBuffer()))})});
${/* A picture in the text of a mail, a mail in a mail and a link to a file elsewhere are attachments to Outlook too. */""}
const paper=(a)=>a&&a.attachmentType==='file'&&!a.isInline&&(TAKES.test(a.name||'')||/^application\/(pdf|xml)$|^text\/xml$/i.test(a.contentType||''))&&!(/\.(png|jpe?g)$/i.test(a.name||'')&&a.size<8192);
const FIELDS=/^(authentication-results|arc-authentication-results|from)\s*:/i;
const sender=async(item)=>{try{const all=String(await late(call(item,'getAllInternetHeadersAsync'),15000)||'').split(/\r?\n(?![ \t])/);return all.filter((h)=>FIELDS.test(h)).join('\r\n').slice(0,64000)}catch{return ''}};
const content=async(item,a)=>{const v=await late(call(item,'getAttachmentContentAsync',a.id),60000);if(!v||v.format!=='base64')throw new Error('file');return v.content};
const attached=(item,o)=>(item&&item.attachments||[]).filter(paper).map((a)=>({name:shown(a.name),bad:a.size>MOST?w('large'):'',get:async(bare)=>({base64:await content(item,a),...(bare?{}:{headers:await sender(item)})}),...o}));
${/* The open document as a PDF, in the slices Office gives it in. */""}
const asPdf=async()=>{const slice=/ios/i.test(String(O.context.platform||''))?65536:4194304,f=await late(call(O.context.document,'getFileAsync','pdf',{sliceSize:slice}),120000);
  try{if(f.size>MOST)return {large:true};const out=new Uint8Array(f.size);let at=0;for(let i=0;i<f.sliceCount;i++){const d=(await late(call(f,'getSliceAsync',i),60000)).data,b=d instanceof Uint8Array?d:new Uint8Array(d);out.set(b,at);at+=b.length}return {bytes:out}}finally{try{f.closeAsync(()=>{})}catch{}}};
const docName=()=>{let u='';try{u=decodeURIComponent(String(O.context.document.url||''))}catch{}return shown(u.split(/[\\/]/).pop().split('?')[0]||'')};

${/* --- One paper: what Purser does with it as it does it, then the verdict ------------------------------------------------ */""}
const sheet=(a)=>{const d=el('div','sheet',PL.paper({...a.paper}));return d};
function verdict(d,o){o=o||{};const a=d.answer;going=false;
  if(!a){tell(w('coming'));return show([PL.h(w('there')+'.'),el('div','act',[go(w('all'),d.url),quiet(w('more'),start)])],{focus:true})}
  const r=a.reason,why=[];if(r&&a.pile==='stopped'){if(r.known&&r.here)why.push(PL.pair(r.known,r.here));for(const q of r.quotes||[])why.push(PL.quote(q.text,q.where));if(r.note)why.push(el('p','drop',r.note))}
  tell(a.head+' '+a.supplier+' '+a.amount);
  show([el('div','',[why.length?el('div','why',why):null,el('div','act',[go(a.act,a.url),quiet(o.back||w('more'),o.run||start)])]),sheet(a),a.checks.length?el('div','list',PL.checks(a.checks)):null],{two:true,focus:true,ink:[PL.h(a.head,{red:a.pile==='stopped'}),a.paper.sign==='waits'?PL.waits({amount:a.amount,who:a.supplier}):el('p','who',[el('span','',a.supplier),el('b','',a.amount)]),a.say?PL.p(a.say):null]})}
function busy(name){const h=PL.h(w('coming')),list=PL.checks([]),b=PL.blank({icon:'clock',label:name});
  show([h,el('div','list',list),el('div','sheet',b)],{busy:true,focus:true});tell(w('coming'));const rows=new Map();
  return {stage:(t)=>{if(t&&h.textContent!==t){h.textContent=t;tell(t)}},rows:(all)=>{for(const r of all){for(const [k,x] of rows)if(x.is==='busy'||k===r.text){x.li.remove();rows.delete(k)}const li=PL.check(r);rows.set(r.text,{is:r.is,li});list.append(li)}}}}
${/* Follows one file in the engine's own events, until stop() or its verdict. */""}
function follow(doc,on){let live=true,after=null;(async()=>{while(live&&doc){try{const d=await ask('live',null,15000,{doc,...(after===null?{}:{after})});if(!live)return;if(d.next===undefined){await wait(d.again_ms||4000);continue}if(after!==null)on(d);after=d.next;if(after!==null&&d.more)continue}catch{}await wait(1200)}})();
  return ()=>{live=false}}
async function one(it){if(going)return;going=true;const v=busy(it.name);
  try{let f;${/* The same bytes when it is sent again: a program makes another file of the same document each time. */""}try{f=it.f||await it.get()}catch{f=null}
    if(!f)return fail(w('file'),it);if(f.none)return f.none();it.f=f;
    const doc=await doc16(bytesOf(f.base64)),off=follow(doc,(d)=>{v.stage(d.stage);v.rows(d.rows)});let d;
    try{for(let n=0;;n++){try{d=await ask('send',{name:it.name,base64:f.base64,...(it.looked?{looked:it.looked}:{}),...(f.headers!==undefined?{headers:f.headers}:{})},300000);if(d.again_ms&&n<20){await wait(Math.min(d.again_ms,65000));continue}break}catch(e){if(n>=2)throw e;v.stage(w('line'));await wait(1500*(n+1))}}}finally{off()}
    if(closed(d))return shut(d);
    if(d.kind==='new'||d.kind==='there')return verdict(d);
    fail(d.say||w('away'),it,['not_invoice','too_large','file'].includes(d.code))}catch{fail(w('lost'),it)}finally{going=false}}
const fail=(text,it,forGood)=>{going=false;tell(text);page(w('shut_h'),text,[forGood?null:press(w('again'),()=>one(it)),quiet(w('more'),start)].filter(Boolean),{focus:true})};

${/* --- A pile ------------------------------------------------------------------------------------------------------ */""}
const KEPT='purser.pile',keep=(names)=>{try{if(names.length)localStorage.setItem(KEPT,JSON.stringify({who:me,at:Date.now(),names:names.slice(0,200)}));else localStorage.removeItem(KEPT)}catch{}};
const kept=()=>{try{const k=JSON.parse(localStorage.getItem(KEPT)||'null');if(!k||!Array.isArray(k.names)||Date.now()-k.at>864e5){localStorage.removeItem(KEPT);return []}return k.who===me?k.names.filter((n)=>typeof n==='string').map(shown):[]}catch{return []}};
const TRAYS=['ready','waits','stopped','unsure','sent_back','not'];
const tray=(k)=>{const b=el('b','','0'),u=el('u'),e=el('div','tray none '+k,[b,el('span','',w('g_'+k)),u]);u.setAttribute('aria-hidden','true');return {e,b,u,n:0,add(){this.n++;b.textContent=String(this.n);e.classList.remove('none');if(u.children.length<12)u.append(el('i'))}}};
const fly=(from,box)=>{if(calm)return;const a=from.getBoundingClientRect(),z=box.getBoundingClientRect(),f=el('i','fly');f.style.left=a.right-76+'px';f.style.top=a.top+20+'px';document.body.append(f);const an=f.animate([{transform:'none',opacity:1},{transform:'translate('+(z.right-46-a.right+76-29)+'px,'+(z.bottom-60-a.top-20)+'px) scale(.6)',opacity:.9}],{duration:280,easing:'cubic-bezier(.3,.6,.3,1)'});an.onfinish=an.oncancel=()=>f.remove()};
async function pile(items,was){if(going||!items.length)return;going=true;let halt='';
  const S=was||{done:[],ids:new Map()},queue=items.slice(),T=Object.fromEntries(TRAYS.map((k)=>[k,tray(k)]));for(const x of S.done)if(!x.same)T[x.pile].add();
  const h=PL.h(''),deck=el('div','pl'),note=el('p','note'),now=el('div','now'),stop=quiet(w('stop'),()=>{halt=w('stopped_by');stop.disabled=true});
  const draw=(label)=>{const n=queue.length;h.textContent=n1('togo1','togo',n);const edges=Math.min(n,18),e=[];for(let i=edges-1;i>0;i--){const x=el('i','e');x.style.top=i*3+'px';x.style.marginInline=Math.min(i,6)*.6+'px';e.push(x)}deck.style.height=132+edges*3+'px';now.replaceChildren(el('span','',queue[0]?queue[0].name:''),label?el('p','of-tag',[icon('clock'),el('span','',label)]):'');deck.replaceChildren(...e,el('i','e'),now)};
  const names=()=>keep(queue.map((x)=>x.name));
  draw(w('coming'));show([h,deck,el('div','trays',TRAYS.map((k)=>T[k].e)),note,el('div','act',stop)],{busy:true,focus:true});tell(h.textContent);
  const land=(x)=>{S.done.push(x);if(!x.same){fly(deck,T[x.pile].e);T[x.pile].add()}queue.shift();names()},not=(it,text)=>land({name:it.name,pile:'not',why:text,out:true});
  names();let miss=0;adding=(more)=>{queue.push(...more);names();draw('')};
  while(queue.length&&!halt){const it=queue[0];draw(w('coming'));note.textContent='';
    if(it.bad){not(it,it.bad);continue}
    let f;try{f=await it.get()}catch{f=null}
    if(f&&f.none){queue.shift();continue}
    if(!f){${/* A file that could not be read is not lost: it stays, named, and the rest goes on. */""}S.done.push({name:it.name,pile:'left',why:w('file'),it});queue.shift();names();continue}
    if(f.items){${/* A mail, opened: its invoices take its place. */""}queue.splice(0,1,...f.items);if(!f.items.length)S.done.push({name:it.name,pile:'not',why:w('empty'),out:true}),T.not.add();names();continue}
    let off=()=>{};
    try{let d;
      if(it.mail){d=await ask('unpack',{base64:f.base64},120000);if(d.files){queue.splice(0,1,...d.files.map((x)=>({name:shown(x.name),from:it.name,bad:'',get:async()=>({base64:x.base64,headers:d.headers})})));names();continue}}
      else{off=follow(await doc16(bytesOf(f.base64)),(e)=>{if(e.stage)draw(e.stage)});d=await ask('send',{name:it.name,base64:f.base64,...(f.headers!==undefined?{headers:f.headers}:{})},300000)}
      off();miss=0;
      if(d.again_ms){for(let s=Math.ceil(d.again_ms/1000);s>0&&!halt;s--){note.textContent=w('waiting',{m:20,s});await wait(Math.min(1000,d.again_ms))}continue}
      if(closed(d)){names();adding=null;return shut(d)}
      if(d.kind){const a=d.answer,id=a?a.id:'',first=S.ids.get(id),bill=a&&a.copy_of&&S.ids.get(a.copy_of);
        if(id&&first)land({name:it.name,pile:a.pile,same:w('same',{a:first.name})});
        else{const x={name:it.name,pile:a?a.pile:'waits',a,url:d.url,there:d.kind==='there',from:it.from,why:a?a.say:''};if(bill&&bill.from&&bill.from===it.from)x.same=w('same_bill',{a:bill.name});if(id)S.ids.set(id,x);land(x)}continue}
      if(['not_invoice','too_large','file','mail_empty'].includes(d.code)){not(it,d.say||w('kind'));continue}
      halt=d.say||w('away')}
    catch{off();if(++miss>=3){halt=w('lost');break}h.textContent=w('line');tell(w('line'));await wait(1500*miss)}}
  adding=null;going=false;finish(S,queue,halt)}
function finish(S,queue,halt){const real=S.done.filter((x)=>!x.same&&x.pile!=='not'&&x.pile!=='left'),inn=real.length,st=real.filter((x)=>x.pile==='stopped'),un=real.filter((x)=>x.pile==='unsure'),bk=real.filter((x)=>x.pile==='sent_back'),look=real.filter((x)=>x.pile==='waits'),left=[...queue,...S.done.filter((x)=>x.pile==='left').map((x)=>x.it)];S.done=S.done.filter((x)=>x.pile!=='left');keep(left.map((x)=>x.name));
  const head=PL.h(''),big=(k,n,cls)=>{const [a,...b]=w(k,{n}).split(' ');return el('span','cnt '+(cls||''),[el('b','',a),' ',b.join(' ')])};head.classList.add('end');head.append(inn?big(inn===1?'in1':'inn',inn):el('span','cnt',w('in0')));if(st.length)head.append(' ',big(st.length===1?'st1':'stn',st.length,'red'));if(un.length)head.append(' ',big(un.length===1?'un1':'unn',un.length));if(bk.length)head.append(' ',big(bk.length===1?'bk1':'bkn',bk.length));
  const row=(x)=>{const cross=x.pile==='stopped'&&!x.same,kids=[el('p','r',[el('span','',[cross?icon('x'):null,x.a?x.a.supplier:x.name]),x.a?el('b','',x.a.amount):'']),el('p','w',x.same||x.why||(x.there?w('there'):''))];return el('li',cross?'stop':'',x.a?to(el('a','',kids),x.url):kids)};
  const part=(k,open)=>{const all=S.done.filter((x)=>x.pile===k);if(!all.length)return null;const ul=el('ul','',all.map(row));if(open)return el('section','res',[el('h2','',w('g_'+k)),ul]);const d=el('details','',[el('summary','',[el('span','',w('g_'+k)),el('b','',String(all.filter((x)=>!x.same).length))]),ul]);return d};
  const rest=left.length?el('section','res',[el('h2','',n1('left_h1','left_h',left.length)),el('ul','',left.map((x)=>el('li','',el('p','r',el('span','',x.name)))))]):null;
  const words=[halt,look.some((x)=>x.a&&x.a.label&&x.why)?n1('look1','lookn',look.length):''].filter(Boolean).join(' ');
  tell(head.textContent.replace(/\s+/g,' ')+' '+words);
  show([el('div','act',[left.length?press(w('on'),()=>pile(left,S)):go(w('all'),ORIGIN+'/#/invoices'),left.length?to(PL.link(w('all'),{tag:'a'}),ORIGIN+'/#/invoices'):null,quiet(w('more'),start)]),rest,part('unsure',true),part('sent_back',true),part('stopped',true),el('div','res',[part('waits'),part('ready'),part('not')])],{focus:true,stay:true,ink:[head,words?PL.p(words):null]})}

${/* --- Where it begins --------------------------------------------------------------------------------------------- */""}
const input=el('input');input.type='file';input.multiple=true;input.accept='.pdf,.xml,.png,.jpg,.jpeg,.eml';input.addEventListener('change',()=>{const f=[...input.files];input.value='';took(f.map((x)=>ofBlob(x,x.name)))});
${/* One file from this device in Word, Excel or PowerPoint is an upload like any other. In Outlook it may well come out of a mail, so nobody looked who sent it. */""}
const took=(items)=>{if(!items.length)return;if(adding)return adding(items);if(going)return;if(items.length===1&&!items[0].mail&&!items[0].bad)return one(host==='Outlook'?items[0]:{...items[0],looked:'document'});pile(items)};
${/* What the pane is for and may not do, each time; that only made-up invoices belong here, on the first visit from this device. */""}
let first=null;const foot=(before)=>{if(first===null){try{first=!localStorage.getItem('purser.seen');localStorage.setItem('purser.seen','1')}catch{first=true}}return el('p','foot',(before||'')+w('foot')+(first?' '+w('foot_made'):''))};
const picks=(mail)=>el('div','',[quiet(w('pick'),()=>input.click()),el('p','drop',w(mail?'drop_mail':'drop'))]);
async function start(){if(going)return;const old=kept();
  if(old.length)return show([PL.h(n1('old_h1','old_h',old.length)),PL.p(w('old')),el('div','act',[press(w('pick'),()=>input.click()),quiet(w('old_ok'),()=>{keep([]);start()})]),el('section','res',el('ul','',old.map((n)=>el('li','',el('p','r',el('span','',n))))))]);
  if(host==='Outlook')return mailStart();
  const name=docName(),handIn=()=>one({name:name+(TAKES.test(name)?'':'.pdf'),looked:'document',get:async()=>{let p;try{p=await asPdf()}catch{return {none:()=>{page(w('no_pdf_h'),w('no_pdf',{app:host}),[press(w('pick'),()=>input.click())],{focus:true})}}}if(p.large)return {none:()=>fail(w('large'),null,true)};return {base64:b64(p.bytes)}}}),send=press(w('send'),handIn);
  ${/* A workbook is rarely an invoice: in Excel the two things it is for stand first, and handing it in is a link under them. */""}
  if(host==='Excel'&&X)return show([PL.h(w('h_sheet')),extra(),el('div','act',[quiet(w('sheet_in'),handIn),picks(false)]),foot()]);
  show([PL.h(w('h_doc')),PL.p(w('p_'+host)),el('div','act',[send,picks(false)]),extra()||el('div','sheet',PL.blank({icon:'file-text',label:name})),foot()])}
async function mailStart(){const m=O.context.mailbox,item=m.item;let sel=[];
  if(has('Mailbox','1.15'))try{sel=await late(call(m,'getSelectedItemsAsync'),8000)}catch{sel=[]}
  if(going)return;const under=foot(w('foot_mail')+' ');
  if(sel.length>1){const mails=sel.slice(0,100).map((s)=>({name:shown(s.subject),get:async()=>{if(s.hasAttachment===false)return {items:[]};${/* One at a time: the mail is let go before the next. */""}const it=await late(call(m,'loadItemByIdAsync',s.itemId),30000);try{const list=[];const h=await sender(it);for(const a of attached(it,{from:shown(s.subject)})){const base64=a.bad?'':(await a.get(true)).base64;list.push({...a,get:async()=>({base64,headers:h})})}return {items:list}}finally{await late(call(it,'unloadAsync'),15000).catch(()=>{})}}}));
    return show([PL.h(w('h_many',{n:mails.length})),PL.p(w('p_many')),el('div','act',[press(w('send_all'),()=>pile(mails)),picks(true)]),under])}
  const files=attached(item),all=(item&&item.attachments||[]).filter((a)=>a&&!a.isInline),n=all.length-files.length,rest=n>0?el('p','drop',n1('others1','others',n)):null;
  if(!files.length)return show([PL.h(w('h_mail0')),PL.p(w('p_mail0')),el('div','act',[press(w('pick'),()=>input.click()),el('p','drop',w('drop_mail'))]),under]);
  show([PL.h(n1('h_mail1','h_mail',files.length)),el('div','act',[press(w(files.length>1?'send_all':'send'),()=>files.length>1?pile(files):files[0].bad?pile(files):one({...files[0],looked:'mail'})),picks(true)]),files.length>1?el('section','res',el('ul','',files.map((f)=>el('li','',[el('p','r',el('span','',f.name)),f.bad?el('p','w',f.bad):null])))):el('div','sheet',PL.blank({icon:'file-text',label:files[0].name})),rest,under])}
${/* Files on the pane: the page's own way (a desktop's Outlook, Word, Excel, PowerPoint), and Outlook's where it keeps the drop to itself (a browser and the new one). */""}
const lift=(on)=>{over.textContent=w('let_go');over.hidden=!on||(going&&!adding)},files=(e)=>e.dataTransfer&&[...e.dataTransfer.types].includes('Files');
addEventListener('dragover',(e)=>{if(files(e)){e.preventDefault();lift(true)}});addEventListener('dragleave',(e)=>{if(!e.relatedTarget)lift(false)});addEventListener('drop',(e)=>{e.preventDefault();lift(false);if(files(e))took([...e.dataTransfer.files].map((x)=>ofBlob(x,x.name)))});
const listen=()=>{const m=O.context.mailbox,E=O.EventType||{};if(!m||!m.addHandlerAsync)return;const on=(t,f)=>{try{m.addHandlerAsync(t,f,()=>{})}catch{}};
  on(E.DragAndDropEvent||'dragAndDropEvent',(e)=>{const d=e&&e.dragAndDropEventData;if(!d)return;if(d.type==='drop'){lift(false);const f=d.dataTransfer&&d.dataTransfer.files||[];took([...f].map((x)=>ofBlob(x.fileContent,x.name)))}else lift(true)});
  ${/* A pinned pane beside another mail, or more mails picked: the pane follows, except while a pile runs or its outcome stands there. */""}
  const again=()=>{if(!going&&opened&&!main.dataset.stay)start()};on(E.ItemChanged||'olkItemSelectedChanged',again);on(E.SelectedItemsChanged||'olkSelectedItemsChanged',again)};
` + EXCEL_JS + MORE_JS + String.raw`
async function look(){main.setAttribute('aria-busy','true');let d;
  try{d=await ask('me',null,20000)}catch{return page(w('away_h'),w('away'),[press(w('again'),look),to(PL.link(w('open'),{tag:'a'}),ORIGIN+'/')])}
  if(d.may!==true)return shut(d);me=String(d.who||'');opened=true;await start()}
const dark=(t)=>{if(!t)return false;if(typeof t.isDarkTheme==='boolean')return t.isDarkTheme;const m=/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(t.bodyBackgroundColor||'');return !!m&&m.slice(1).reduce((s,x)=>s+parseInt(x,16),0)<384};
(async()=>{let info;try{if(!O)throw new Error('none');info=await late(O.onReady(),15000)}catch{}
  host=info&&info.host||'';web=/online/i.test(String(info&&info.platform||''));const ok=host==='Outlook'?O.context.mailbox&&has('Mailbox','1.8'):['Word','Excel','PowerPoint'].includes(host)&&O.context.document;
  if(!ok)return page(w('outside_h'),w('outside'),[openB()]);
  try{lang=/^nl\b/i.test(O.context.displayLanguage||'')?'nl':'en';root.lang=lang;document.title=w('title')}catch{}
  try{root.dataset.theme=dark(O.context.officeTheme)?'dark':'default'}catch{}
  if(host==='Outlook')listen();else more();
  await look()})();
})();`;
