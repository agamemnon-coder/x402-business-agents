// The live /try's look and its second demo (12 Dec 2026, the owner: "two /try things: one is the passport with A2A, the
// other one with the CFO; really clean, thin text, visual, animations, like the homepage and Purser Cloud"; then a
// landing page's flowing light as the level to reach, in Purser's own colours: docs/design/site-motion-direction.md).
//
// AGENTS_JS (put into the page's one script, cloud/src/tryPage.ts): the chooser at the top of the start, the screen
// 'agents' (six steps on the real routes of ./agentsDemo.ts), the italic accent word of every heading, the soft wipe
// between the chooser and a demo and into the pilot, and the pilot's invitation at the end of both demos.
// RIBBONS_JS: thin light ribbons behind the page, drawn again only when the page scrolls or resizes (scroll-linked,
// never scroll-jacked; no loop of their own, so the wave stays the page's one animation loop), still under
// prefers-reduced-motion. AGENTS_CSS: their styles, on the site's tokens only (navy and light blue; no new hue).
// Every value from an answer goes on the page as text; nothing is drawn from markup.

export const AGENTS_JS = String.raw`
// --- The look: one accent word per heading, the wipe, the pilot's invitation ---
const AG=C.agents,CH=C.choose,PI=C.pilot;
// The last word of a heading in italics (its punctuation kept outside): "Agent to *agent*."
function accent(text){const m=/^(.*\s)?([^\s]+?)([.!?…]*)$/.exec(String(text||''));if(!m)return text;return [m[1]||'',el('em','',m[2]),m[3]||'']}
const calm=()=>!!(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);
// A band of Purser's light blue sweeps across, and the next view comes in under it; a cross-fade under reduced motion.
let wipeTimer=null;
function wipe(then){
  const w=document.querySelector('.wipe')||document.body.appendChild(el('div','wipe'));w.setAttribute('aria-hidden','true');
  w.classList.remove('go','fade');void w.offsetWidth;w.classList.add(calm()?'fade':'go');
  clearTimeout(wipeTimer);wipeTimer=setTimeout(()=>{then();wipeTimer=setTimeout(()=>{wipeTimer=null;w.classList.remove('go','fade')},calm()?240:570)},calm()?160:380);
}
// main: false on the CFO demo's finish, whose one main button stays "See a full company in Purser Cloud (demo)".
function pilotInvite(main=true){
  const b=el('a','btn'+(main?' primary':'')+' big pilotgo',[PI.button,icon('arrow-right',18)]);b.href=PI.url;
  b.addEventListener('click',(e)=>{e.preventDefault();wipe(()=>{location.href=PI.url})});
  return el('section','invite',[el('p','inv-line',accent(PI.line)),b]);
}
// The chooser: two calm cards, the current one marked; the other one moves under the wipe.
function chooser(current){
  const card=(key,ic)=>{const T=CH[key];const b=el('button','ch'+(key===current?' on':''),[el('span','ch-i',icon(ic,20)),el('span','ch-t',[el('b','',accent(T.title)),el('small','',T.line)])]);b.type='button';
    b.setAttribute('aria-pressed',String(key===current));b.addEventListener('click',()=>{if(key===current)return;go(key,b)});return b};
  const nav=el('div','choose',[card('cfo','scan-face'),card('agents','bot')]);nav.setAttribute('role','group');nav.setAttribute('aria-label',CH.label);
  return nav;
}
function go(key,b){
  if(key==='cfo'){wipe(()=>show(S.session?'invoice':'start'));return}
  if(S.session){wipe(()=>show('agents'));return}
  b.disabled=true;
  startCompany().then((r)=>{b.disabled=false;if(r.ok)wipe(()=>show('agents'))});
}

// --- Agent to agent: six steps on the real routes (./agentsDemo.ts) ---
const b64u=(buf)=>{const a=new Uint8Array(buf);let s='';for(let i=0;i<a.length;i++)s+=String.fromCharCode(a[i]);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')};
const hexBytes=(h)=>{const o=new Uint8Array(h.length/2);for(let i=0;i<o.length;i++)o[i]=parseInt(h.substr(i*2,2),16);return o};
// The approval challenge Purser's approval verifies, worked out here from the request's SHA-256: SHA-256("purser/approve/v1" || it).
async function approvalChallenge(sha){const tag=new TextEncoder().encode('purser/approve/v1');const m=new Uint8Array(tag.length+32);m.set(tag);m.set(hexBytes(sha),tag.length);return b64u(await crypto.subtle.digest('SHA-256',m))}
const cents=(c)=>AG.cur+' '+Math.floor(c/100).toLocaleString('en-GB')+'.'+String(c%100).padStart(2,'0');
const FIG=()=>({per:cents(AG.fig.per_payment_cents),day:cents(AG.fig.per_day_cents),month:cents(AG.fig.per_month_cents),within:cents(AG.fig.within_cents),over:cents(AG.fig.over_cents)});
// A new P-256 passkey for this site (one prompt), its public key read from the browser's answer.
async function newPasskey(name){
  const made=await navigator.credentials.create({publicKey:{rp:{id:CFG.rpId,name:'Purser'},user:{id:crypto.getRandomValues(new Uint8Array(16)),name,displayName:name},challenge:crypto.getRandomValues(new Uint8Array(32)),
    pubKeyCredParams:[{type:'public-key',alg:-7}],authenticatorSelection:{userVerification:'required',residentKey:'discouraged'},attestation:'none',timeout:120000}});
  const spki=new Uint8Array(made.response.getPublicKey());const pt=spki.slice(spki.length-65);if(pt[0]!==4)throw new Error('not P-256');
  return {credential_id:b64u(made.rawId),x:b64u(pt.slice(1,33)),y:b64u(pt.slice(33,65))};
}
async function signWith(credentialId,challenge){
  const a=await navigator.credentials.get({publicKey:{challenge:fromB64u(challenge),rpId:CFG.rpId,allowCredentials:[{type:'public-key',id:fromB64u(credentialId)}],userVerification:'required',timeout:120000}});
  return {authenticatorData:b64u(a.response.authenticatorData),clientDataJSON:b64u(a.response.clientDataJSON),signature:b64u(a.response.signature)};
}
const ORDER=['passport','within','again','over','approve','once'];
function agState(){if(!S.ag||typeof S.ag!=='object')S.ag={at:0,cards:{}};if(!S.ag.cards)S.ag.cards={};return S.ag}
screen('agents',{heading:AG.heading,band:false,draw(box){
  const G=agState(),F=FIG();box.classList.add('ag');
  const lede=el('p','lede',AG.lede);
  // The lane: your agent, the shop's agent, Purser, you; a light moves along it to the step's place.
  const node=(k,ic)=>el('li','agn agn-'+k,[el('span','agn-i',icon(ic,18)),el('span','agn-l',AG.nodes[k])]);
  const lane=el('ol','lane',[node('agent','bot'),node('shop','wallet'),node('purser','feather'),node('cfo','scan-face')]);lane.setAttribute('aria-hidden','true');
  const list=el('ol','agt');
  const said=el('div','agsaid');said.setAttribute('aria-live','polite');
  const act=btn('',true);act.classList.add('agact');
  const fine=el('p','fine',AG.demo);
  box.append(chooser('agents'),lede,lane,list,said,act,fine);
  const busy=(t)=>{act.disabled=true;act.replaceChildren(el('span','ring'),t)};
  const ready=(t,f)=>{act.disabled=false;act.replaceChildren(t);act.onclick=f;act.hidden=false};
  const fail=(j,e)=>{said.replaceChildren(note(e&&e.name==='NotAllowedError'?AG.cancelled:e&&(e.name==='NotSupportedError'||e.name==='SecurityError'||e.message==='not P-256')?AG.noPasskey:words(j||{},AG.failed)))};
  // A small card per answer: its verdict, two or three facts, and the answer itself in a fold, as text.
  function card(kind,facts,raw){const v=AG.verdict[kind]||AG.verdict.other;const bad=kind==='replayed'||kind==='other';const ask=kind==='needs_cfo'||kind==='first_approved';
    const dl=el('dl','agf');for(const [k,x] of facts)if(x!==null&&x!==undefined&&x!=='')dl.append(el('div','',[el('dt','',k),el('dd','',String(x))]));
    const f=el('details','agraw',[el('summary','',AG.answer),el('pre','',JSON.stringify(raw,null,2))]);
    return el('div','agc'+(bad?' bad':ask?' ask':' ok'),[el('p','agv',[el('span','agd'),v]),dl,f])}
  function draw(){
    list.replaceChildren();
    ORDER.forEach((k,i)=>{const T=AG.steps[k];const li=el('li',i<G.at?'done':i===G.at?'now':'',[el('span','agk',String(i+1)),el('div','agb',[el('b','',T.title),el('small','',fill(T.line,F)),...(G.cards[k]||[]).map((c)=>card(c.kind,c.facts,c.raw))])]);if(i===G.at)li.setAttribute('aria-current','step');list.append(li)});
    lane.dataset.at=String(Math.min(G.at,5));
    said.replaceChildren(...(G.at===4?[el('p','agnote',AG.second)]:[]));
    next();
  }
  const keep=(k,c)=>{(G.cards[k]=G.cards[k]||[]).push(c);save()};
  const short=(h)=>typeof h==='string'?h.slice(0,12)+'…':'';
  const answerCard=(k,j)=>{const a=j.answer||{};const kind=a.ok?a.decision:(a.code==='replayed'||a.code==='needs_cfo'?a.code:'other');
    keep(k,{kind,facts:[[AG.facts.left,typeof a.left_today_cents==='number'?cents(a.left_today_cents):null],[AG.facts.sha,short(a.request_sha256||(a.charge&&a.charge.request_sha256))],[AG.facts.ask,a.ask_id?short(a.ask_id):null],['A2A',j.a2a?j.a2a.method+' · '+j.a2a.skill:null],[kind==='other'?a.code:'',kind==='other'?a.reason:null]],raw:j})};
  async function pay(kind,k,nextAt){busy(AG.working);const r=await api('POST','/v1/try/agents/pay',{kind});if(r.status!==200){fail(r.json);return draw()}
    G[kind]={request:r.json.request,signature:r.json.signature};if(kind==='over'&&r.json.answer){G.ask=r.json.answer.ask_id||null;G.reqSha=r.json.answer.request_sha256||null}
    answerCard(k,r.json);G.at=nextAt;save();draw()}
  async function again(which,k,nextAt){busy(AG.working);const s=G[which];const r=await api('POST','/v1/try/agents/pay/again',{request:s.request,signature:s.signature});if(r.status!==200){fail(r.json);return draw()}
    answerCard(k,r.json);G.at=nextAt;save();draw()}
  function next(){
    const B=AG.buttons;
    if(G.at===0){
      if(!G.cfo)return ready(B.create,async()=>{said.replaceChildren();busy(AG.waiting);let k;try{k=await newPasskey('Test CFO (you)')}catch(e){fail(null,e);return draw()}
        busy(AG.working);const d=await api('POST','/v1/try/agents/passport/draft',k);
        if(d.status===409&&d.json.code==='already_issued'){G.at=1;save();return draw()}
        if(d.status!==200){fail(d.json);return draw()}
        G.cfo={credential_id:k.credential_id};G.draft={body:d.json.body,challenge:d.json.challenge,sha256:d.json.sha256};save();draw()});
      return ready(B.sign,async()=>{said.replaceChildren();busy(AG.waiting);let a;try{a=await signWith(G.cfo.credential_id,G.draft.challenge)}catch(e){fail(null,e);return draw()}
        busy(AG.working);const r=await api('POST','/v1/try/agents/passport',{body:G.draft.body,assertion:a});
        if(r.status!==201){G.cfo=null;G.draft=null;save();fail(r.json);return draw()}
        keep('passport',{kind:'issued',facts:[[AG.facts.passport,short(r.json.sha256)],[AG.facts.agent,r.json.agent]],raw:r.json});G.draft=null;G.at=1;save();draw()});
    }
    if(G.at===1)return ready(fill(B.within,F),()=>pay('within','within',2));
    if(G.at===2)return ready(B.again,()=>again('within','again',3));
    if(G.at===3)return ready(fill(B.over,F),()=>pay('over','over',4));
    if(G.at===4){
      const approve=async(as,key,extra)=>{said.replaceChildren();busy(AG.waiting);let a;try{a=await signWith(key.credential_id,await approvalChallenge(G.reqSha))}catch(e){fail(null,e);return draw()}
        busy(AG.working);const r=await api('POST','/v1/try/agents/asks/'+encodeURIComponent(G.ask)+'/approve',Object.assign({as,credential_id:key.credential_id,assertion:a},extra||{}));
        if(r.status!==200){if(as==='second'&&extra)G.second=null;save();fail(r.json);return draw()}
        keep('approve',{kind:r.json.status,facts:[[AG.facts.ask,short(r.json.ask_id)],[AG.facts.sha,short(r.json.request_sha256)]],raw:r.json});
        if(as==='cfo')G.first=true;else{G.at=5}
        save();draw()};
      if(!G.first)return ready(B.approveCfo,()=>approve('cfo',G.cfo));
      if(!G.second)return ready(B.createSecond,async()=>{said.replaceChildren();busy(AG.waiting);try{G.second=await newPasskey('Second approver (you, a labelled test passkey)')}catch(e){fail(null,e);return draw()}G.secondNew=true;save();draw()});
      return ready(B.approveSecond,()=>{const s=G.second;const extra=G.secondNew?{x:s.x,y:s.y}:undefined;G.secondNew=false;return approve('second',{credential_id:s.credential_id},extra)});
    }
    if(G.at===5)return ready(B.once,()=>again('over','once',6));
    // Done: the company's Know Your Agent card for the passport, three chips, and the pilot's invitation.
    act.hidden=true;act.replaceChildren();
    api('GET','/v1/try/agents').then((r)=>{const k=r.status===200&&r.json.kya&&r.json.kya.body;if(!k)return;
      const rec=k.record||{};const p=k.passport||{};
      const dl=el('dl','agf',[[AG.facts.agent,k.agent&&k.agent.name],[AG.facts.owner,k.owner&&k.owner.company],[AG.facts.status,p.status],[AG.facts.record,typeof rec.payments==='number'?String(rec.payments):'']].filter((x)=>x[1]).map(([a,b])=>el('div','',[el('dt','',a),el('dd','',String(b))])));
      box.insertBefore(el('section','kya',[el('p','kya-h',accent(AG.kya)),dl,el('ul','chips',AG.chips.map((c)=>el('li','',c)))]),inv)});
    const inv=pilotInvite();box.insertBefore(inv,fine);
  }
  draw();
}});
`;

/** The ribbons: a few dozen thin curves of the site's light blue, moved by the scroll, drawn only when it changes. */
export const RIBBONS_JS = String.raw`
(()=>{
  const cv=document.querySelector('canvas.rb');if(!cv||!cv.getContext)return;const cx=cv.getContext('2d');
  const calm=!!(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);
  let w=0,h=0,dpr=1,queued=false;
  const tone=()=>(getComputedStyle(document.documentElement).getPropertyValue('--accent')||'#7cc4ff').trim()||'#7cc4ff';
  function size(){dpr=Math.min(2,window.devicePixelRatio||1);w=innerWidth;h=innerHeight;cv.width=Math.round(w*dpr);cv.height=Math.round(h*dpr);cx.setTransform(dpr,0,0,dpr,0,0)}
  function draw(){queued=false;cx.clearRect(0,0,w,h);const c=tone();const y0=calm?0:scrollY;const N=w<600?9:14;
    cx.globalCompositeOperation='lighter';
    for(let i=0;i<N;i++){const t=i/(N-1);const phase=y0/900+t*2.4;const x=w*(.08+.84*t);
      cx.beginPath();cx.moveTo(x+Math.sin(phase)*w*.12,-20);
      cx.bezierCurveTo(x+Math.sin(phase+1.1)*w*.22,h*.3,x+Math.cos(phase+.6)*w*.18,h*.66,x+Math.sin(phase+2)*w*.14,h+20);
      cx.strokeStyle=c;cx.globalAlpha=.035+.03*Math.sin(t*3.1+1);cx.lineWidth=6;cx.stroke();cx.globalAlpha=.16;cx.lineWidth=.8;cx.stroke()}
    cx.globalAlpha=1;cx.globalCompositeOperation='source-over'}
  const ask=()=>{if(!queued&&!document.hidden){queued=true;requestAnimationFrame(draw)}};
  size();draw();addEventListener('resize',()=>{size();ask()});if(!calm)addEventListener('scroll',ask,{passive:true});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)ask()});
})();
`;

export const RIBBONS_HTML = `<canvas class="rb" aria-hidden="true"></canvas>`;

export const AGENTS_CSS = `
/* The look (12 Dec 2026; docs/design/site-motion-direction.md): thin type, one italic accent word, glass, Purser's own blues. */
canvas.rb { position: fixed; inset: 0; width: 100%; height: 100%; z-index: -2; pointer-events: none; }
:root #main h1 { font-weight: 300 !important; letter-spacing: -.035em; }
#main h1 em, .ch-t b em, .inv-line em, .kya-h em { font-style: italic; font-weight: 300; color: var(--accent); padding-right: .04em; }
#main .lede { font-weight: 300; }
.wipe { position: fixed; inset: 0; z-index: 80; pointer-events: none; transform: translateX(-110%);
  background: linear-gradient(100deg, transparent 0%, color-mix(in srgb, var(--accent) 22%, var(--bg)) 22%, color-mix(in srgb, var(--accent) 55%, var(--bg)) 50%, color-mix(in srgb, var(--accent) 22%, var(--bg)) 78%, transparent 100%); }
.wipe.go { animation: wipe .95s cubic-bezier(.65, 0, .25, 1) both; }
.wipe.fade { transform: none; opacity: 0; background: var(--bg); animation: wipefade .4s ease both; }
@keyframes wipe { from { transform: translateX(-110%); } to { transform: translateX(110%); } }
@keyframes wipefade { 0%, 100% { opacity: 0; } 45% { opacity: .9; } }

/* The chooser: two glass cards, one line each. */
.choose { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 0 0 22px; }
.choose .ch { display: flex; align-items: flex-start; gap: 10px; text-align: left; min-height: 64px; padding: 14px; border-radius: 18px; border: 1px solid var(--glass-line); background: var(--glass); color: var(--text); font: inherit; cursor: pointer; box-shadow: var(--hi); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); transition: border-color .25s ease, box-shadow .25s ease, transform .25s ease; }
.choose .ch.on { border-color: color-mix(in srgb, var(--accent) 60%, transparent); box-shadow: var(--hi), 0 18px 40px -26px var(--glow); }
.choose .ch:not(.on):hover { transform: translateY(-1px); border-color: color-mix(in srgb, var(--accent) 35%, transparent); }
.ch-i { flex: none; width: 36px; height: 36px; border-radius: 11px; display: grid; place-items: center; background: var(--accent-soft); color: var(--accent); }
.ch-t { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.ch-t b { font-weight: 400; font-size: 16px; letter-spacing: -.01em; }
.ch-t small { font-size: 13px; line-height: 1.4; font-weight: 300; color: var(--muted); }
@media (max-width: 420px) { .choose .ch { flex-direction: column; gap: 8px; padding: 12px; } .ch-t small { font-size: 12.5px; } }
/* On the start the button stays on the first screen (a phone, and a 1440x900 laptop): the chooser is two slim tabs there;
   each card's line is on agent to agent. */
.screen.start .choose { margin-bottom: 12px; } .screen.start .choose .ch { flex-direction: row; align-items: center; min-height: 48px; padding: 8px 10px; gap: 8px; } .screen.start .ch-t small { display: none; } .screen.start .ch-i { width: 30px; height: 30px; border-radius: 9px; }
@media (min-width: 521px) { .screen.start .choose { max-width: 560px; margin-left: auto; margin-right: auto; } }
/* A 1440x900 laptop: the stages strip and the line sit closer, so the card's button stays above the fold (test/browser/try.check.ts). */
@media (min-width: 521px) and (max-height: 960px) { .screen.start .choose { margin-bottom: 8px; } .screen.start .lede { margin-bottom: 10px; } .screen.start .flowstrip { margin-top: 6px; margin-bottom: 10px; } }

/* Agent to agent: the lane, the steps, the answers. */
.ag .lane { list-style: none; margin: 18px 0 22px; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; position: relative; }
.ag .lane::before { content: ""; position: absolute; left: 12%; right: 12%; top: 21px; height: 1px; background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--accent) 45%, transparent), transparent); }
.ag .lane::after { content: ""; position: absolute; top: 18px; left: 12%; width: 7px; height: 7px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 14px 3px var(--glow); transition: left .9s cubic-bezier(.65, 0, .25, 1); }
.ag .lane[data-at="1"]::after, .ag .lane[data-at="2"]::after { left: 37%; }
.ag .lane[data-at="3"]::after { left: 62%; }
.ag .lane[data-at="4"]::after { left: 86%; }
.ag .lane[data-at="5"]::after { left: 37%; }
.agn { display: flex; flex-direction: column; align-items: center; gap: 6px; text-align: center; position: relative; z-index: 1; }
.agn-i { width: 42px; height: 42px; border-radius: 13px; display: grid; place-items: center; background: var(--glass); border: 1px solid var(--glass-line); color: var(--accent); box-shadow: var(--hi); }
.agn-l { font-size: 12px; font-weight: 300; color: var(--muted); }
.agt { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.agt > li { display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 12px; padding: 12px 14px; border-radius: 16px; border: 1px solid transparent; transition: background .3s ease, border-color .3s ease; }
.agt > li.now { background: var(--glass); border-color: var(--glass-line); box-shadow: var(--hi); }
.agt > li:not(.now):not(.done) { opacity: .55; }
.agk { width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; font-size: 12.5px; font-weight: 500; color: var(--muted); border: 1px solid var(--glass-line); }
.agt > li.now .agk { color: var(--bg); background: var(--accent); border-color: transparent; }
.agt > li.done .agk { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
.agb { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.agb b { font-weight: 400; font-size: 15.5px; }
.agb small { font-size: 13.5px; font-weight: 300; color: var(--muted); }
.agc { margin-top: 10px; padding: 12px 14px; border-radius: 14px; border: 1px solid var(--glass-line); background: color-mix(in srgb, var(--surface) 70%, transparent); animation: agin .45s cubic-bezier(.2, .7, .2, 1) both; }
.agv { margin: 0 0 6px; display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 500; }
.agd { width: 8px; height: 8px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 10px var(--glow); flex: none; }
.agc.bad .agd { background: var(--bad); box-shadow: none; } .agc.bad .agv { color: var(--bad); }
.agc.ask .agd { background: var(--a-support); }
.agf { margin: 0; display: grid; gap: 3px; font-size: 13px; }
.agf div { display: flex; gap: 10px; min-width: 0; } .agf dt { color: var(--faint); flex: none; width: 6.5em; font-weight: 300; } .agf dd { margin: 0; overflow-wrap: break-word; min-width: 0; font-variant-numeric: tabular-nums; }
.agraw { margin: 4px 0 0; padding: 0; border: 0; background: none; } .agraw:not([open]) pre { display: none; } .agraw summary { cursor: pointer; font-size: 12.5px; color: var(--accent); } .agraw pre { margin: 6px 0 0; max-height: 220px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font: 11.5px/1.45 var(--mono, ui-monospace, monospace); color: var(--muted); }
.agsaid .agnote { margin: 12px 0 0; font-size: 13px; font-weight: 300; color: var(--muted); }
.ag .agact { width: 100%; margin-top: 16px; justify-content: center; } .ag .agact[hidden] { display: none; }
.ag .agact .ring { width: 14px; height: 14px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; margin-right: 8px; animation: spin .8s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes agin { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
.kya { margin: 22px 0 0; padding: 16px; border-radius: 18px; border: 1px solid var(--glass-line); background: var(--glass); box-shadow: var(--hi); }
.kya-h { margin: 0 0 8px; font-size: 18px; font-weight: 300; }
.chips { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
.chips li { font-size: 12px; padding: 4px 10px; border-radius: 999px; border: 1px solid var(--glass-line); color: var(--muted); }
/* The end of both demos: one invitation. */
.invite { margin: 26px 0 8px; padding: 20px; border-radius: 20px; text-align: center; border: 1px solid color-mix(in srgb, var(--accent) 35%, transparent); background: radial-gradient(120% 140% at 50% 0%, color-mix(in srgb, var(--accent) 14%, transparent), transparent 70%), var(--glass); box-shadow: var(--hi), 0 22px 50px -32px var(--glow); }
.inv-line { margin: 0 0 12px; font-size: 20px; font-weight: 300; letter-spacing: -.015em; }
.invite .pilotgo { display: inline-flex; align-items: center; gap: 8px; text-decoration: none; }
@media (prefers-reduced-motion: reduce) { .ag .lane::after, .agt > li, .choose .ch { transition: none; } .agc { animation: none; } .ag .agact .ring { animation: none; } }
`;
