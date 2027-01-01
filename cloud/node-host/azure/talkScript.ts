// The script of ./talkPage.ts. It makes no markup of a word (Trusted Types: every text is set as text), keeps nothing, and asks this
// address alone. What it does with a voice:
//   while the button is held the browser records; when it is let go the sound is made into one plain form here (16,000 samples a second),
//   sent to ./speech.ts, and forgotten. What comes back is put on the screen to be read and changed; only a press on "Ask this" asks it.
//   An answer comes back as sound piece by piece, is played from memory, and the line on the screen is the one that is heard.
import { RATE, SECONDS } from "./speechWav.js";
import { forTheEar, PART_MAX, partsToSay, REST, SAID_MAX } from "./speechWords.js";
import type { TalkOptions } from "./talk.js";
import { TALK, type TalkLang } from "./talkWords.js";

const js = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c");

export const talkScript = (o: TalkOptions & { lang: TalkLang }): string => SCRIPT
  .replace("__W__", () => js(TALK[o.lang])).replace("__CFG__", () => js({ voice: o.voice, lang: o.lang, rate: RATE, most: SECONDS.most, said: SAID_MAX, part: PART_MAX, rest: REST[o.lang] }))
  .replace("__EAR__", () => forTheEar.toString()).replace("__PARTS__", () => partsToSay.toString());

const SCRIPT = String.raw`
(()=>{'use strict';
const W=__W__,C=__CFG__,ear=__EAR__,parts=__PARTS__;
const $=(id)=>document.getElementById(id),el=PL.el,band=$('band'),low=$('low'),STILL=matchMedia('(prefers-reduced-motion:reduce)').matches;
$('home').prepend(PL.icon('feather'));
const say=(t)=>{$('say').textContent='';requestAnimationFrame(()=>{$('say').textContent=t})};
let gone=0;const over=(t)=>{const o=$('over');o.textContent=t;o.hidden=false;clearTimeout(gone);gone=setTimeout(()=>{o.hidden=true},7000)};
${/* Whose books: the session of this very tab, as the console keeps it; the demo company's guest is a visitor. */""}
const session=()=>{try{const s=JSON.parse(sessionStorage.getItem('purser.cloud.session')||'null');return s&&s.token&&s.exp>Date.now()&&!s.guest?s:null}catch(e){return null}};
let S=session();const own=()=>!!S;
$('whose').textContent=own()?W.own:W.demo;
const head=(more)=>Object.assign({},more||{},S?{authorization:'Bearer '+S.token}:{});
const door=(what)=>'/v1/speech/'+(S?'company/':'')+what;
const NO={short:'short',silent:'silent',nothing:'silent',day:'limit',money:'limit',minute:'limit',ai_off:'ai_off'};
const why=async(r)=>{const j=await r.json().catch(()=>({}));if(r.status===401){S=null;$('whose').textContent=W.demo;return W.no.out}return W.no[NO[j.code]]||W.no.away};

${/* One moment at a time: what stands in the band and under it. The headline takes the focus, so a reader hears the new moment. */""}
const show=(left,right,under,quiet)=>{band.className='of-band'+(right?'':' one');band.replaceChildren(...[el('div','tk-now',left),right].filter(Boolean));low.replaceChildren(...[].concat(under||[]).filter(Boolean));
  const h=band.querySelector('.of-h');if(h&&!quiet){h.tabIndex=-1;h.focus({preventScroll:true});scrollTo({top:0,behavior:STILL?'auto':'smooth'})}};
const big=(t)=>{const h=PL.h(t);h.className='of-h'+(t.length>92?' long':t.length>38?' mid':'');return h};
const button=(words,icon,fn,cls)=>{const b=cls==='link'?PL.link(words,{tag:'button',icon}):PL.go(words,{tag:'button',icon});b.addEventListener('click',fn);return b};

${/* ---- The rings: each is a little later than the one inside it, so what is said travels outward. Empty and still when nobody talks. ---- */""}
let level=()=>0,rings=null;
const drawRings=(canvas)=>{const g=canvas.getContext('2d'),N=22,past=new Array(N*3).fill(0);let run=true,was=0;
  const draw=(t)=>{if(!run||!canvas.isConnected&&was){return}was=1;const d=Math.min(2,devicePixelRatio||1),w=canvas.clientWidth||400;if(canvas.width!==Math.round(w*d)){canvas.width=canvas.height=Math.round(w*d)}
    g.setTransform(d,0,0,d,0,0);g.clearRect(0,0,w,w);const now=level();past.unshift(now);past.length=N*3;const on=now>=0&&canvas.parentNode&&canvas.parentNode.classList.contains('on'),css=getComputedStyle(canvas),grey=css.getPropertyValue('--soft'),teal=css.getPropertyValue('--teal');
    const b=canvas.nextSibling,r0=(b?b.offsetWidth/2:w*.25)+w*.014,step=(w*.5-r0-w*.03)/N;g.lineWidth=1.15;
    for(let i=0;i<N;i++){const v=STILL?0:Math.max(0,past[i*2]||0),r=r0+i*step+Math.sin(i*2.4)*.8;g.globalAlpha=(on?.5+Math.min(.5,v*1.5):.34+.3*Math.abs(Math.sin(i*1.7)));g.strokeStyle=on&&v>.05?teal:grey;g.beginPath();
      for(let a=0;a<=180;a++){const k=a/180*Math.PI*2,q=r+(v?(Math.sin(k*6+i*.22)*.62+Math.sin(k*10-i*.13)*.38)*v*step*3.1*(.35+.65*i/N):0),x=w/2+Math.cos(k)*q,y=w/2+Math.sin(k)*q;a?g.lineTo(x,y):g.moveTo(x,y)}g.stroke()}
    g.globalAlpha=1;if(!STILL)requestAnimationFrame(draw)};
  requestAnimationFrame(draw);return{again:()=>requestAnimationFrame(draw),stop:()=>{run=false}}};

${/* ---- The voice in: hold, or a short tap to begin and one to end (for who cannot hold). ---- */""}
const NS='http://www.w3.org/2000/svg',mic=()=>{const s=document.createElementNS(NS,'svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('aria-hidden','true');for(const d of ['M12 2.5a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0v-6a3 3 0 0 0-3-3Z','M18.5 10.5v1a6.5 6.5 0 0 1-13 0v-1','M12 18v3.5']){const p=document.createElementNS(NS,'path');p.setAttribute('d',d);s.append(p)}return s};
let sound=null;const ctx=()=>{if(!sound)sound=new (window.AudioContext||window.webkitAudioContext)();if(sound.state==='suspended')sound.resume().catch(()=>{});return sound};
let rec=null,holding=false,downAt=0,hold=null,ticking=0;
const face=(is)=>{if(!hold)return;const b=hold.querySelector('button');hold.classList.toggle('on',is==='on'||is==='tap');b.disabled=is==='wait';b.setAttribute('aria-pressed',String(is==='on'||is==='tap'));
  const word=is==='wait'?W.wait:is==='tap'?W.tap:is==='on'?W.let_go:W.hold;b.replaceChildren(is==='on'||is==='tap'?el('b','','0:00'):mic(),el('span','',word));if(is!=='on'&&is!=='tap')level=()=>0};
const begin=async()=>{if(rec)return;hush();
  if(!navigator.mediaDevices||!window.MediaRecorder){over(W.no.none);return}
  const mine=rec={chunks:[],over:false};ctx();let stream;
  try{stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true}})}catch(e){rec=null;face('');home(true);over(W.no.mic);return}
  if(mine.over){stream.getTracks().forEach((t)=>t.stop());rec=null;return}
  const src=ctx().createMediaStreamSource(stream),an=ctx().createAnalyser();an.fftSize=512;src.connect(an);const buf=new Float32Array(512);let soft=0;
  level=()=>{an.getFloatTimeDomainData(buf);let s=0;for(const x of buf)s+=x*x;const v=Math.min(1,Math.sqrt(s/512)*5.5);soft=v>soft?v:soft*.86+v*.14;return soft};
  mine.stream=stream;mine.at=Date.now();mine.r=new MediaRecorder(stream);mine.r.ondataavailable=(e)=>{if(e.data.size)mine.chunks.push(e.data)};mine.r.onstop=()=>heard(mine);mine.r.start();
  say(W.listen);listening(true);face(holding?'on':'tap');
  ticking=setInterval(()=>{const s=(Date.now()-mine.at)/1000,b=hold&&hold.querySelector('b');if(b)b.textContent='0:'+String(Math.floor(s)).padStart(2,'0');if(s>=C.most-.3)end()},200)};
const end=()=>{const r=rec;if(!r)return;if(!r.r){r.over=true;rec=null;return}if(r.over)return;r.over=true;clearInterval(ticking);try{r.r.stop()}catch(e){}r.stream.getTracks().forEach((t)=>t.stop());face('wait')};
const listening=(on)=>{const l=band.querySelector('.tk-now');if(!l)return;${/* Nothing moves under the finger that holds. */""}
  if(on)l.style.minHeight=l.offsetHeight+'px';l.classList.toggle('busy',on);const h=l.querySelector('.of-h')||l.appendChild(big('')),p=l.querySelector('.of-p');const t=l.querySelector('.tk-words,.tk-q');if(t&&on)t.remove();h.textContent=on?W.listen:W.h1;h.className='of-h';l.prepend(h);if(p)p.textContent=on?W.listen_p:W.p};
${/* The browser's own form of sound into the one the server takes, so that how long it lasts is known and nothing else goes along. */""}
const wav=async(blob)=>{const got=await ctx().decodeAudioData(await blob.arrayBuffer()),n=Math.min(C.most*C.rate,Math.floor(got.duration*C.rate));if(n<C.rate*.3)return null;
  const off=new OfflineAudioContext(1,n,C.rate),s=off.createBufferSource();s.buffer=got;s.connect(off.destination);s.start();const d=(await off.startRendering()).getChannelData(0),out=new DataView(new ArrayBuffer(44+n*2)),word=(at,t)=>{for(let i=0;i<4;i++)out.setUint8(at+i,t.charCodeAt(i))};
  word(0,'RIFF');out.setUint32(4,36+n*2,true);word(8,'WAVE');word(12,'fmt ');out.setUint32(16,16,true);out.setUint16(20,1,true);out.setUint16(22,1,true);out.setUint32(24,C.rate,true);out.setUint32(28,C.rate*2,true);out.setUint16(32,2,true);out.setUint16(34,16,true);word(36,'data');out.setUint32(40,n*2,true);
  for(let i=0;i<n;i++)out.setInt16(44+i*2,Math.max(-1,Math.min(1,d[i]))*32767,true);return out.buffer};
const heard=async(r)=>{let j=null,no=null;
  try{const body=await wav(new Blob(r.chunks,{type:r.r.mimeType}));if(!body)no=W.no.short;else{const a=await fetch(door('hear')+'?lang='+C.lang,{method:'POST',headers:head({'content-type':'audio/wav'}),body});if(a.ok)j=await a.json();else no=await why(a)}}catch(e){no=W.no.away}
  r.chunks=[];rec=null;
  if(!j){home(true);over(no);return}
  if(j.order)notByVoice(j.text);else words(j.text)};

const holdButton=()=>{const b=el('button','');b.type='button';const c=el('canvas','');c.setAttribute('aria-hidden','true');hold=el('div','tk-hold',[c,b]);face('');rings=drawRings(c);
  b.addEventListener('pointerdown',(e)=>{if(e.button)return;e.preventDefault();b.focus({preventScroll:true});down();try{b.setPointerCapture(e.pointerId)}catch(x){}});
  for(const k of ['pointerup','pointercancel','lostpointercapture'])b.addEventListener(k,up);b.addEventListener('contextmenu',(e)=>e.preventDefault());
  ${/* A screen reader's press is a click without a pointer or a key: it begins, and the next one ends. */""}
  b.addEventListener('click',(e)=>{if(e.detail===0&&!keyed)rec?end():(holding=false,begin())});
  return el('div','',[hold,el('p','tk-under',W.where)])};
const down=()=>{if(rec&&!holding){end();downAt=0;return}holding=true;downAt=Date.now();begin()};
const up=()=>{if(!holding)return;holding=false;if(downAt&&Date.now()-downAt<450){if(rec&&rec.r)face('tap');return}end()};
let keyed=false;
addEventListener('keydown',(e)=>{const t=e.target,free=t===document.body||t.classList&&t.classList.contains('of-h'),mine=hold&&hold.isConnected&&t===hold.querySelector('button');if((e.code!=='Space'&&!(mine&&e.code==='Enter'))||!hold||!hold.isConnected||!(free||mine))return;e.preventDefault();if(e.repeat)return;keyed=true;down()});
addEventListener('keyup',(e)=>{if(!keyed||(e.code!=='Space'&&e.code!=='Enter'))return;e.preventDefault();keyed=false;up()});

${/* ---- The voice out ---- */""}
let playing=null;
const hush=()=>{if(playing){playing.off=true;try{playing.node&&playing.node.stop()}catch(e){}if(playing.done)playing.done();playing=null}};
${/* Reads text (with its seal) piece by piece; at(i) as each begins. Gives how it ended: "end", "stopped" or "failed". */""}
const read=async(text,seal,at,from)=>{hush();const me=playing={off:false},list=parts(ear(text),C.said,C.part,C.rest),get=async(i)=>{const r=await fetch(door('say'),{method:'POST',headers:head({'content-type':'application/json'}),body:JSON.stringify({text,seal,part:i})});if(!r.ok)throw new Error(await why(r));return ctx().decodeAudioData(await r.arrayBuffer())};
  let next=null;try{for(let i=from||0;i<list.length;i++){const buf=await(next||get(i));if(me.off)return'stopped';next=i+1<list.length?get(i+1):null;if(next)next.catch(()=>{});at(i,list[i]);
    await new Promise((ok)=>{const n=me.node=ctx().createBufferSource();n.buffer=buf;n.connect(ctx().destination);n.onended=ok;me.done=ok;n.start()});if(me.off)return'stopped'}playing=null;return'end'}catch(e){if(playing===me)playing=null;return me.off?'stopped':'failed'}};

${/* ---- The moments ---- */""}
let past=[],aloud=false;
const typed=(value)=>{const f=el('form','tk-type'),i=el('input');i.type='text';i.maxLength=600;i.placeholder=C.voice?W.type:W.type_first;i.setAttribute('aria-label',i.placeholder);i.autocomplete='off';i.enterKeyHint='go';if(value)i.value=value;const g=PL.go(W.ask,{tag:'button'});g.type='submit';f.append(el('label','',i),g);f.addEventListener('submit',(e)=>{e.preventDefault();const q=i.value.trim();if(q){aloud=false;ask(q)}});return f};
const starts=()=>{const kids=(own()?W.examples_own:W.examples).map((q,i)=>{const b=PL.tile({tag:'button',icon:['users','clock','wallet'][i],title:q});b.addEventListener('click',()=>{aloud=false;ask(q)});return b});
  if(!C.voice){const t=PL.tile({tag:'button',dark:true,icon:'presentation',title:W.today_typed,words:W.today_ptyped});t.addEventListener('click',today);kids.unshift(t)}return el('div','tk-tiles',kids)};
const home=(quiet)=>{hush();const p=PL.p(C.voice?W.p:W.p_typed),kids=[big(C.voice?W.h1:W.h1_typed),p];kids[0].className='of-h';kids.push(el('div','tk-act',C.voice?button(W.today,'arrow-right',today):typed()));show(kids,C.voice?holdButton():null,[C.voice?typed():null,starts()],quiet)};
const words=(text)=>{const t=el('textarea','tk-words');t.value=text;t.rows=1;t.maxLength=600;t.setAttribute('aria-label',W.edit);const fit=()=>{t.style.height='auto';t.style.height=t.scrollHeight+'px'};t.addEventListener('input',fit);
  const go=()=>{const q=t.value.trim();if(q){aloud=true;ask(q)}};t.addEventListener('keydown',(e)=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();go()}});
  show([t,PL.p(W.yours),el('div','tk-act',[button(W.ask_this,'arrow-right',go)])],holdButton(),[],true);hold.querySelector('span').textContent=W.again;scrollTo({top:0});fit();if(matchMedia('(pointer:coarse)').matches)band.querySelector('.of-go').focus({preventScroll:true});else{t.focus({preventScroll:true});t.setSelectionRange(text.length,text.length)}say(W.edit+': '+text+'. '+W.yours)};
const waiting=()=>'/#/invoices?f=waiting_cfo';
const notByVoice=(text)=>{const h=big(W.order);h.className='of-h red';const go=PL.go(W.order_go,{tag:'a'});go.href=waiting();show([el('p','tk-q',W.heard+': \u201c'+text+'\u201d'),h,PL.p(W.order_p),el('div','tk-act',[go,button(W.new,'undo-2',()=>home(),'link')])],el('div','tk-hold',PL.waits({amount:W.face,who:W.only,say:W.exact,icon:'scan-face'})),[typed()])};

const REF=/\s?\[(\d{1,2}|AP-[A-Z0-9-]{1,40})\]/g,NUM=/(?:EUR|USD|GBP|€|\$|£)[\s\u00a0]?\d[\d.,]*\d|\d[\d.,]*\d[\s\u00a0]?(?:EUR|euro)\b/;
${/* An answer's text with its sources as small links; only to a source that came with it. */""}
const rich=(box,text,src)=>{let at=0;for(const m of text.matchAll(REF)){box.append(text.slice(at,m.index).replace(/\*\*/g,''));at=m.index+m[0].length;const s=src.find((x)=>String(x.n)===m[1]);if(s){const a=el('a','tk-ref',m[1]);a.href=link(s.url);a.title=s.title;a.setAttribute('aria-label',W.sources+': '+s.title);a.target='_blank';a.rel='noopener';box.append(a)}}box.append(text.slice(at).replace(/\*\*/g,''));return box};
const link=(u)=>{try{const x=new URL(u,location.origin);return x.protocol==='https:'||x.origin===location.origin?x.href:'#'}catch(e){return'#'}};
const plain=(t)=>t.replace(REF,'').replace(/\*\*/g,'').trim();
const row=(line,src)=>{const t=line.replace(/^(?:-|\d{1,2}\.)\s+/,''),id=/\[(AP-[A-Z0-9-]{1,40})\]/.exec(t),n=NUM.exec(t),clean=plain(t),cut=n?clean.indexOf(n[0]):-1;const li=el('li','');
  if(n&&cut>0){li.append(el('b','',clean.slice(0,cut).replace(/[\s,:(\u2013-]+$/,'')),el('span','n',n[0]));const more=clean.slice(cut+n[0].length).replace(/^[\s,:.;)]+/,'');if(more||id&&own())li.append(el('span','',more?more[0].toUpperCase()+more.slice(1):W.open))}else{const b=el('b','');rich(b,t.replace(/\[AP-[A-Z0-9-]+\]/g,''),src);li.append(b)}
  if(id&&own()){li.lastChild.replaceChildren(Object.assign(el('a','of-link',li.lastChild.textContent),{href:'/#/invoices/'+encodeURIComponent(id[1])}))}return li};
const answer=(text,src)=>{const box=el('div','tk-text');let list=null;for(const l of text.split(/\n+/)){if(!l.trim())continue;if(/^\s*(?:-|\d{1,2}\.)\s+/.test(l)){if(!list){list=el('ul','tk-rows');box.append(list)}list.append(row(l.trim(),src))}else{list=null;box.append(rich(el('p',''),l.trim(),src))}}return box};

const ask=async(q)=>{hush();S=session()||null;const mine={},h=big(W.looking),steps=el('ul','of-checks'),stage=el('div','tk-ans',el('div','',steps));ask.now=mine;show([el('p','tk-q','\u201c'+q+'\u201d'),h,PL.p(W.looking_p)],null,[stage]);say(W.looking);
  let text='',src=[],done=null,cards=[],seen=new Map();
  const step=(e)=>{const li=PL.check({is:e.state==='run'?'busy':e.ok?'well':'look',text:W.tools[e.tool]||W.looking});const was=seen.get(e.id);was?was.replaceWith(li):steps.append(li);seen.set(e.id,li)};
  try{const r=await fetch(S?'/v1/ask/company':'/v1/ask',{method:'POST',headers:head({'content-type':'application/json'}),body:JSON.stringify({question:q,history:past.slice(-6)})});
    if(!r.ok||!r.body){const j=await r.json().catch(()=>({}));if(r.status===401){S=null;throw new Error(W.no.out)}throw new Error(r.status===429||r.status===503||r.status===400?j.message||j.error||W.no.ask:W.no.ask)}
    const rd=r.body.getReader(),dec=new TextDecoder();let buf='';for(;;){const x=await rd.read();if(ask.now!==mine){rd.cancel().catch(()=>{});return}if(x.done)break;buf+=dec.decode(x.value,{stream:true});let i;while((i=buf.indexOf('\n'))>=0){const l=buf.slice(0,i);buf=buf.slice(i+1);if(!l)continue;const e=JSON.parse(l);
      if(e.type==='meta')src=e.sources||[];else if(e.type==='source')src.push(e.source);else if(e.type==='step')step(e);else if(e.type==='card')cards.push(e.card);else if(e.type==='delta')text+=e.text;else if(e.type==='reset')text=e.text;else if(e.type==='done')done=e}}
    if(!done)throw new Error(W.no.ask)}catch(e){if(ask.now!==mine)return;home();over(e.message||W.no.ask);return}
  past.push({role:'user',text:q},{role:'assistant',text:text.slice(0,1100)});
  told(q,text.trim(),src,done,[...seen.values()],cards)};

const money=(cur,v)=>(cur==='EUR'?'€':cur+' ')+v.toLocaleString(C.lang==='nl'?'nl-NL':'en-GB',{minimumFractionDigits:2,maximumFractionDigits:2}),day=(d)=>new Date(d.slice(0,10)+'T12:00:00Z').toLocaleDateString(C.lang==='nl'?'nl-NL':'en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
${/* The invoice itself, on white paper, with where it is. */""}
const paper=(i)=>{const is={sign:['scan-face',W.sign],held:['octagon-x',W.held],unsure:['triangle-alert',W.unsure],sent_back:['triangle-alert',W.back],paid:['check',W.paid]}[i.state]||['file-text',W.other];
  return el('div','tk-paper',PL.paper({title:W.invoice,from:i.vendor,facts:[[W.number,i.invoice_no,'number']].concat(i.due?[[W.due,day(i.due)]]:[]),total:[W.total,money(i.currency,i.cents/100)],sign:i.state==='sign',note:(i.state==='held'||i.state==='unsure'||i.state==='sent_back')&&i.why?i.why:'',tag:{icon:is[0],label:is[1]},to:i.state==='sign'?[W.signed_by,W.nobody]:i.state==='held'?[W.paid_so_far,W.nothing]:i.state==='unsure'?[W.paid_so_far,W.not_known]:null}))};
const ofCard=(r)=>({id:r.id,vendor:r.vendor,invoice_no:r.invoice_no,currency:r.currency||'EUR',cents:Math.round(Number(r.total)*100),due:r.due_date,why:'',state:r.payment==='unfinished'?'unsure':r.payment==='sent_back'?'sent_back':/^(?:no_channel|guard|blocked|nothing_out|refused_there)$/.test(r.payment||'')?'held':r.payment?'other':r.status==='waiting_cfo'?'sign':/^(?:needs_review|needs_vendor|blocked)$/.test(r.status)?'held':r.status==='paid'?'paid':'other'});

const told=(q,text,src,done,steps,cards)=>{
  ${/* The outcome is the headline: the first sentence, and the rest under it. */""}
  const m=/^([^\n]{8,170}?(?:[.!?](?=\s+[A-ZÀ-Þ€\d]|\s*(?:\n|$)|\s*\[)|:(?=\s*\n)))((?:\s*\[(?:\d{1,2}|AP-[A-Z0-9-]+)\])*)[.:]?\s*/.exec(text)||/^([^\n]{8,170}?)((?:\s*\[\d{1,2}\])+)[.:]\s*/.exec(text),first=m?m[1]:text.length<170?text:'',rest=first?text.slice(m?m[0].length:text.length):text;
  const h=big(plain(first).replace(/:$/,'.')||W.heard),refused=done.mode==='refused';h.className+=refused?' red':'';if(done.ai_generated)h.dataset.aiGenerated='true';
  const cited=done.cited||[],used=src.filter((s)=>cited.includes(s.n)),who=el('p','tk-who',(done.ai_generated&&done.provenance?W.by_model.replace('{m}',done.provenance.model):W.by_code)+(done.note?' '+done.note:'')+(C.voice&&done.say?' '+W.voice:''));
  const act=el('div','tk-act'),again=()=>home();let on=false;
  const toggle=button(W.read_out,'play',()=>{if(on){hush();return}speak()});
  const speak=async()=>{if(on)return;on=true;toggle.firstChild.textContent=W.stop;toggle.lastChild.replaceWith(PL.icon('circle-pause'));const how=await read(text,done.say,()=>{});on=false;toggle.firstChild.textContent=W.read_out;toggle.lastChild.replaceWith(PL.icon('play'));if(how==='failed')over(W.no.voice)};
  if(C.voice&&done.say)act.append(toggle,button(W.new,'undo-2',again,'link'));else act.append(button(W.new,'undo-2',again));
  const body=rest.trim()?answer(rest,src):null;if(body&&done.ai_generated)body.dataset.aiGenerated='true';
  const side=el('div','',[steps.length?el('h2','',W.how):null,steps.length?el('ul','of-checks',steps):null,used.length?el('div','tk-src',[el('h2','',W.sources),...used.map((s)=>{const a=el('a','',[PL.icon(s.kind==='data'?'receipt':'file-text'),el('span','',s.title)]);a.href=link(s.url);a.target='_blank';a.rel='noopener';return a})]):null,who]);
  ${/* The invoice the answer names first, of those that were read; none when it names none. */""}
  const rows=(cards||[]).flatMap((c)=>c.items||[]).filter((r)=>r.vendor&&Number(r.total)>0&&(text.includes(r.id)||r.invoice_no&&text.includes(r.invoice_no)||text.includes(r.vendor))).sort((a,b)=>text.indexOf(a.vendor)-text.indexOf(b.vendor)),first1=refused?null:rows[0];
  show([el('p','tk-q','\u201c'+q+'\u201d'),h,act],first1?paper(ofCard(first1)):null,[body?el('div','tk-ans',[body,side]):el('div','tk-ans',[side,el('div','')]),typed()]);
  if(C.voice&&done.say&&aloud)speak()};

${/* What waits today: one line, one invoice, one after another; the one on the screen is the one that is heard. */""}
const today=async()=>{hush();ctx();S=session()||null;let t;try{const r=await fetch(door('today')+'?lang='+C.lang,{headers:head()});if(!r.ok)throw new Error(await why(r));t=await r.json()}catch(e){over(e.message||W.no.ask);return}
  const list=t.lines,items=list.filter((x)=>x.item);let at=0,run=false;
  const draw=(n,quiet)=>{at=n;const l=list[n],h=big(l.text),line=el('div','tk-line',list.map((x,k)=>el('i',k<n?'did':k===n?'now':'')));line.setAttribute('role','img');line.setAttribute('aria-label',W.of.replace('{i}',n+1).replace('{n}',list.length));
    const last=n===list.length-1,act=el('div','tk-act');
    if(run)act.append(button(W.pause,'circle-pause',()=>{run=false;hush();draw(at)}));else if(C.voice)act.append(button(last&&n?W.first:W.go_on,'play',()=>go(last?0:at)));
    if(!last)act.append(button(W.next,'arrow-right',()=>{const was=run;hush();was?go(at+1):draw(at+1)},C.voice?'link':''));
    if(l.item&&own()){const a=PL.link(W.open,{icon:'external-link'});a.href='/#/invoices/'+encodeURIComponent(l.item.id);act.append(a)}
    if(last||!run)act.append(button(W.new,'undo-2',()=>{run=false;hush();home()},'link'));
    show([h,line,act],l.item?paper(l.item):n===0&&items.length?paper(items[0].item):PL.rings({size:Math.min(340,innerWidth*.55)}),[C.voice?el('p','tk-who',W.voice):null],quiet)};
  ${/* A line is a piece, unless a name in it ends in a full stop: then the next words are still of this line. */""}
  const line=(piece)=>{let n=0,seen=0;for(;n<list.length;n++){seen+=parts(ear(list[n].text),1e6,C.part).length;if(piece<seen)return n}return list.length-1},start=(n)=>list.slice(0,n).reduce((s,x)=>s+parts(ear(x.text),1e6,C.part).length,0);
  const go=async(n)=>{run=true;draw(n);const how=await read(t.text,t.say,(i)=>{const k=line(i);if(k!==at)draw(k,true)},start(n));if(how==='stopped')return;run=false;draw(at,true);if(how==='failed')over(W.no.voice)};
  C.voice?go(0):draw(0)};
home(true);
})();`;
