// /try's start: the choice between the two demos (13 Dec 2026, the owner: "it is still very unclear whether to click one
// or two; make /try really clean with the two options, very detailed and rich visually; animation you can click,
// cinematic"). Plain script strings the page (cloud/src/tryPage.ts) places in its one nonced script; words from
// cloud/src/tryCopy.ts (START, CHOOSE, AGENTS).
//
// - Two large cards side by side (stacked on a phone): "The CFO signs" and "Agent to agent". Each is a living preview
//   (decorative, aria-hidden), its number, one plain line, its size ("4 steps · about 2 min") and a big Start button.
//   The CFO's preview: the engine's sample invoice, a Face ID ring scanning, the exact terms signed (a hash), one cent
//   changed and refused. Agent to agent's: your agent and a shop's agent (Purser's agent mark) pass a signed request
//   along a strand of light, the passport's limit fills, and over it a phone asks for Face ID. Its amounts are the
//   demo's own (the passport's limits, from the server's figures).
// - The previews loop quietly and play forward while the card is hovered or focused, or for a while after a tap on the
//   preview (a phone). One named timer, pvTimer, which stops when the start leaves the page and skips a hidden tab; the
//   hover is read with :hover, so no hover listener exists (nothing starts a company on a hover). Under
//   prefers-reduced-motion each preview shows its last frame and nothing moves.
// - A click anywhere on a card starts that demo: the card grows to fill the screen (the Web Animations API, nothing
//   drawn from markup), the company starts (startCompany, ./run.ts, only on this click) and the demo's first screen comes
//   in under it; then it fades. With a company already running, no new one is made. Under reduced motion: no zoom.
// - Inside either demo a small "Both demos" link goes back to the choice, beside the demo's name (crumb()).

export const ENTRY_JS = String.raw`
// 0 Start: the choice.
screen('start',{heading:C.start.heading,band:false,draw(box){
  const T=C.start,CH=C.choose;box.classList.add('start','v3','v4');
  const eyebrow=el('p','eyebrow',[el('span','dot'),T.eyebrow]);
  const cards=[demoCard('cfo',T.button,cfoPreview(T)),demoCard('agents',CH.agents.button,agentPreview())];
  const pick=el('div','pick',cards.map((d)=>d.card));pick.setAttribute('role','group');pick.setAttribute('aria-label',CH.label);
  const keys=el('ul','keys');
  for(const k of KEYNUMS){const a=el('a','',[el('span','kv',k.fig),el('span','kl',k.label)]);a.href=k.href;a.target='_blank';a.rel='noopener';keys.append(el('li','',a))}
  keys.setAttribute('aria-label',T.keys);
  box.append(eyebrow,el('p','lede',T.text),pick,el('p','fine',T.fine),...(KEYNUMS.length?[keys]:[]));
  previews(cards);
}});
const calm=()=>!!(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);
const coarse=()=>!!(window.matchMedia&&matchMedia('(pointer: coarse)').matches);
// One card: its preview, number, title, line, size and Start; a click anywhere on it starts it (a tap on a phone's
// preview plays the preview forward instead).
function demoCard(key,label,pv){
  const D=C.choose[key];
  const b=btn('',true);b.classList.add('go');
  const set=(t,arrow)=>b.replaceChildren(...[t,arrow?icon('arrow-right',18):null].filter(Boolean));set(label,true);
  const said=el('div','dm-said');said.setAttribute('role','status');
  const card=el('article','dm dm-'+key,[pv.stage,el('div','dm-body',[el('p','dm-n',D.n),el('h2','dm-t',accent(D.title)),el('p','dm-l',D.line),el('p','dm-meta',D.meta),b,said])]);
  card.setAttribute('aria-label',D.title);
  const d={key,card,pv};
  card.addEventListener('click',(e)=>{
    if(e.target.closest('a'))return;
    if(coarse()&&pv.stage.contains(e.target)){pv.kick();return}
    launch(d,b,set,label,said);
  });
  return d;
}
// The run starts: the card grows to fill the screen while the company starts, the demo's first screen comes in under it.
let launching=false;
async function launch(d,b,set,label,said){
  if(launching)return;launching=true;said.replaceChildren();
  const zoom=calm()?null:zoomFrom(d);
  b.disabled=true;set(C.start.starting,false);
  const r=S.session?{ok:true}:await startCompany();
  if(r.ok){show(d.key==='cfo'?'invoice':'agents');if(zoom)zoom.out();launching=false;return}
  if(zoom)zoom.back();
  b.disabled=false;set(label,true);launching=false;
  said.append(note(typeof r.json.message==='string'&&r.json.message?r.json.message:C.start.failed));
  if(r.status===429||r.status===503){const a=el('a','',C.start.runs);a.href=RUNS;a.rel='noopener';said.append(el('p','',a))}
}
function zoomFrom(d){
  const r=d.card.getBoundingClientRect(),D=C.choose[d.key];
  const z=el('div','zoom zoom-'+d.key,el('div','zm-in',[el('span','zm-mark',icon(d.key==='cfo'?'scan-face':'agent',44)),el('span','zm-n',D.n),el('span','zm-t',accent(D.title))]));
  z.setAttribute('aria-hidden','true');
  const box=(x,y,w,h,rad)=>({left:x+'px',top:y+'px',width:w+'px',height:h+'px',borderRadius:rad});
  const from=box(r.left,r.top,r.width,r.height,'28px'),to=box(0,0,innerWidth,innerHeight,'0px');
  for(const [k,v] of Object.entries(from))z.style.setProperty(k==='borderRadius'?'border-radius':k,v);
  document.body.append(z);d.card.classList.add('launch');
  const grow=z.animate([from,to],{duration:640,easing:'cubic-bezier(.7,0,.2,1)',fill:'forwards'});
  const gone=()=>{z.remove();d.card.classList.remove('launch')};
  return {
    out(){grow.finished.then(()=>z.animate([{opacity:1},{opacity:0}],{duration:460,easing:'ease',fill:'forwards'}).finished).then(gone,gone)},
    back(){grow.reverse();grow.finished.then(gone,gone)},
  };
}
// Inside a demo: the small way back to the choice, and which demo this is.
function crumb(key){
  const b=el('button','link cb-back',[icon('arrow-right',14),C.choose.back]);b.type='button';b.addEventListener('click',()=>show('start'));
  const n=el('nav','crumb',[b,el('span','cb-now',[C.choose.current+' ',el('b','',C.choose[key].title)])]);n.setAttribute('aria-label',C.choose.label);
  return n;
}

// --- The previews: four frames each, the stage's data-ph says which; CSS moves between them. ---
const PH=4;
function stepsOf(words){const ol=el('ol','pst');words.forEach((w,i)=>ol.append(el('li','',[el('span','sn',String(i+1)),el('span','sl',w)])));return ol}
const plusCent=(m)=>{const x=/^(.*?)(\d[\d,]*)\.(\d{2})$/.exec(String(m||''));if(!x)return m;const c=Number(x[2].replace(/,/g,''))*100+Number(x[3])+1;return x[1]+Math.floor(c/100).toLocaleString('en-GB')+'.'+String(c%100).padStart(2,'0')};
function cfoPreview(T){
  const P=C.choose.cfo.pv,SX=T.sample;
  const inv=el('div','pc-inv',[el('span','pc-fi',icon('file-text',18)),el('span','pc-iw',[el('b','',SX?SX.vendor:''),el('span','',SX?T.card.invoice+' '+SX.invoice_no+' · '+T.card.due+' '+SX.due:'')]),
    el('span','pc-am',[el('span','pc-a0',SX?SX.money:''),el('span','pc-a1',SX?plusCent(SX.money):'')])]);
  const ns='http://www.w3.org/2000/svg',ring=document.createElementNS(ns,'svg');ring.setAttribute('viewBox','0 0 100 100');ring.setAttribute('class','pc-ring');
  for(const [r,c] of [[44,'rg0'],[44,'rg1'],[36,'rg2']]){const o=document.createElementNS(ns,'circle');o.setAttribute('cx','50');o.setAttribute('cy','50');o.setAttribute('r',String(r));o.setAttribute('class',c);ring.append(o)}
  const scan=el('div','pc-scan',[ring,el('span','pc-face',icon('scan-face',30)),el('span','pc-sl',P.scan)]);
  const bars=el('span','pc-hash');for(let i=0;i<24;i++)bars.append(el('i','h'+(i%6)));
  const seal=el('div','pc-seal',[el('span','pc-ok',icon('check',16)),el('span','pc-st',[el('b','',P.signed),bars,el('small','',P.hash)])]);
  const no=el('div','pc-no',[icon('ban',18),el('b','',P.refused)]);
  const read=el('div','pc-read',[el('span','pc-chip',[icon('agent',14),P.read]),el('span','pc-chip pc-hold',[icon('shield-check',14),fill(P.check,{limit:C.limitCurrency+' '+C.limitAmount})])]);
  const stage=el('div','pv pv-cfo',[el('div','pv-glow'),el('div','pc-beam'),inv,el('div','pv-act',[read,scan,seal,no])]);stage.setAttribute('aria-hidden','true');
  const steps=stepsOf(T.steps);
  return {stage:el('div','pv-wrap',[stage,steps]),view:stage,steps:[...steps.children],ph:0,kick(){}};
}
function agentPreview(){
  const P=C.choose.agents.pv,A=C.agents,F=FIG();
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 300 80');svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('class','pa-strand');
  const defs=document.createElementNS(ns,'defs'),g=document.createElementNS(ns,'linearGradient');g.setAttribute('id','pa-g');
  for(const [o,c] of [['0','#1e3a6e'],['.55','#6ea0ff'],['1','#a8c6ff']]){const s=document.createElementNS(ns,'stop');s.setAttribute('offset',o);s.setAttribute('stop-color',c);g.append(s)}
  defs.append(g);svg.append(defs);
  for(const c of ['s0','s1','s2']){const p=document.createElementNS(ns,'path');p.setAttribute('d','M10 48 C 90 8, 200 84, 290 32');p.setAttribute('class',c);svg.append(p)}
  const node=(k,words)=>el('div','pa-node pa-'+k,[el('span','pa-mk',icon('agent',22)),el('span','pa-nl',words)]);
  const pk=el('div','pa-pk',[icon('file-check',14),el('span','',P.request),el('b','pa-a0',F.within),el('b','pa-a1',F.over)]);
  const cap=el('i','pa-cap'),fl=el('span','pa-fill');
  fl.style.setProperty('--w1',(AG.fig.within_cents/AG.fig.over_cents*100).toFixed(2)+'%');cap.style.setProperty('left',(AG.fig.per_payment_cents/AG.fig.over_cents*100).toFixed(2)+'%');
  const meter=el('div','pa-meter',[el('span','pa-ml',[P.limit+' ',el('b','',F.per)]),el('span','pa-track',[fl,cap]),el('span','pa-v',[el('span','pa-v1',P.within),el('span','pa-v2',P.over)])]);
  const pass=el('div','pa-pass',[icon('check',13),P.passport]);
  const phone=el('div','pa-phone',[el('span','pa-ring',icon('scan-face',22)),el('b','',P.ask),el('small','',P.scan)]);
  const stage=el('div','pv pv-ag',[el('div','pv-glow'),svg,node('you',P.you),node('shop',P.shop),pass,pk,meter,phone]);stage.setAttribute('aria-hidden','true');
  const words=['passport','within','over','approve'].map((k)=>A.steps[k].title);
  const steps=stepsOf(words);
  return {stage:el('div','pv-wrap',[stage,steps]),view:stage,steps:[...steps.children],ph:0,kick(){}};
}
// The loop: each preview moves on a frame every few seconds; while its card is hovered or focused (or just tapped) it
// plays forward faster. Reduced motion: the last frame, still.
let pvTimer=null;
function previews(cards){
  clearTimeout(pvTimer);pvTimer=null;
  const put=(p,n)=>{p.ph=n;p.view.dataset.ph=String(n);p.steps.forEach((li,i)=>li.classList.toggle('now',i===n))};
  const still=calm();
  cards.forEach((d,i)=>{const p=d.pv;put(p,still?PH-1:0);p.due=Date.now()+2200+i*1300;p.boost=0;p.kick=()=>{p.boost=Date.now()+7000;p.due=0}});
  if(still)return;
  const tick=()=>{
    pvTimer=null;if(!cards[0].card.isConnected)return;
    const now=Date.now();
    if(!document.hidden)for(const d of cards){
      const p=d.pv,fast=d.card.matches(':hover')||d.card.matches(':focus-within')||p.boost>now;
      if(fast&&!p.fast)p.due=Math.min(p.due,now+200);p.fast=fast;
      if(now>=p.due){put(p,(p.ph+1)%PH);p.due=now+(fast?1400:3400)}
    }
    pvTimer=setTimeout(tick,200);
  };
  pvTimer=setTimeout(tick,200);
}
`;

const MS = ".7s cubic-bezier(.2,.7,.2,1)";
export const ENTRY_CSS = `
/* The start (13 Dec 2026): the choice between the two demos, two cinematic cards on the silk light. */
body:has(.screen.start.v4) main { max-width: 1120px !important; }
@media (min-width: 1920px) { body:has(.screen.start.v4) main { max-width: 1440px !important; } }
.start.v4 .lede { margin-bottom: 26px; }
body:has(.screen.start.v4) main > h1 { max-width: none; }
.pick { display: grid; gap: 18px; text-align: left; }
@media (min-width: 760px) { .pick { grid-template-columns: 1fr 1fr; gap: 22px; } }
.dm { position: relative; display: grid; grid-template-rows: auto 1fr; border-radius: 28px; overflow: hidden; cursor: pointer; isolation: isolate;
  border: 1px solid var(--glass-line, var(--border)); background: linear-gradient(170deg, color-mix(in srgb, var(--surface) 82%, transparent), color-mix(in srgb, var(--bg) 78%, transparent));
  box-shadow: var(--hi, none), 0 50px 110px -60px var(--glow, rgba(0,0,0,.4)), 0 24px 60px -40px rgba(0,0,0,.6); -webkit-backdrop-filter: blur(16px); backdrop-filter: blur(16px);
  transition: transform .45s cubic-bezier(.2,.7,.2,1), border-color .3s ease, box-shadow .45s ease; animation: rise .7s cubic-bezier(.2,.7,.2,1) both; }
.dm-agents { animation-delay: .1s; }
.dm::before { content: ""; position: absolute; left: 10%; right: 10%; top: 0; height: 1px; z-index: 2; background: linear-gradient(90deg, transparent, #a8c6ff, transparent); opacity: .7; }
.dm:hover, .dm:focus-within { border-color: color-mix(in srgb, var(--accent) 55%, transparent); box-shadow: var(--hi, none), 0 60px 120px -50px var(--glow, rgba(0,0,0,.4)), 0 0 0 1px color-mix(in srgb, var(--accent) 25%, transparent); }
@media (prefers-reduced-motion: no-preference) { .dm:hover { transform: translateY(-4px); } }
.dm.launch { border-color: var(--accent); }
.dm-body { display: flex; flex-direction: column; gap: 6px; padding: 18px 22px 22px; }
.dm-n { margin: 0; font: 500 11.5px/1 var(--mono, ui-monospace, monospace); letter-spacing: .16em; text-transform: uppercase; color: var(--accent); }
h2.dm-t { margin: 4px 0 0; font-size: clamp(26px, 2.6vw, 34px); line-height: 1.05; font-weight: 300; letter-spacing: -.03em; }
h2.dm-t em { font-style: italic; font-weight: 300; color: var(--accent); padding-right: .04em; }
.dm-l { margin: 4px 0 0; font-size: 15.5px; line-height: 1.45; font-weight: 300; color: var(--muted); }
.dm-meta { margin: 2px 0 12px; font: 12.5px/1.4 var(--mono, ui-monospace, monospace); color: var(--faint); }
.dm .btn.go { margin-top: auto; width: 100%; min-height: 54px; border-radius: 999px; font-size: 16.5px; justify-content: center; }
.dm-said:empty { display: none; } .dm-said { margin-top: 8px; } .dm-said p { margin: 6px 0 0; }
/* The preview's stage, then its four steps and the current step's line. */
.pv-wrap { position: relative; padding: 16px 16px 0; }
.pv { position: relative; height: 196px; border-radius: 20px; overflow: hidden; border: 1px solid var(--glass-line, var(--border));
  background: radial-gradient(120% 90% at 80% 0%, color-mix(in srgb, #6ea0ff 14%, transparent), transparent 60%), radial-gradient(90% 80% at 0% 100%, color-mix(in srgb, #1e3a6e 50%, transparent), transparent 70%), color-mix(in srgb, var(--bg) 70%, transparent); }
.pv-glow { position: absolute; inset: auto -20% -60% -20%; height: 120%; background: radial-gradient(50% 50% at 50% 50%, rgba(110,160,255,.18), transparent 70%); pointer-events: none; }
.pv-wrap ol.pst { list-style: none; margin: 12px 4px 0; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
.pv-wrap ol.pst li { display: grid; gap: 6px; min-width: 0; font-size: 12px; line-height: 1.25; color: var(--faint); }
.pv-wrap ol.pst .sl { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pv-wrap ol.pst li::before { content: ""; height: 2px; border-radius: 2px; background: color-mix(in srgb, var(--text) 10%, transparent); }
.pv-wrap ol.pst li.now { color: var(--text); } .pv-wrap ol.pst li.now::before { background: linear-gradient(90deg, #6ea0ff, #a8c6ff); box-shadow: 0 0 10px rgba(110,160,255,.6); }
.pv-wrap ol.pst .sn { display: none; }
/* The CFO's preview. */
.pc-inv { position: absolute; left: 16px; right: 16px; top: 16px; display: grid; grid-template-columns: 36px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 10px 12px; border-radius: 14px; border: 1px solid var(--glass-line, var(--border)); background: color-mix(in srgb, var(--surface) 80%, transparent); }
.pc-fi { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; color: var(--accent); background: var(--accent-soft); }
.pc-iw { display: grid; min-width: 0; } .pc-iw b { font-size: 14px; font-weight: 500; } .pc-iw span { font-size: 11.5px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pc-am { position: relative; display: grid; font-size: 16px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.pc-am > span { grid-area: 1 / 1; text-align: right; transition: opacity .4s ease, transform .4s ease; } .pc-a1 { opacity: 0; transform: translateY(-8px); color: #a8c6ff; }
.pv-cfo[data-ph="3"] .pc-a0 { opacity: 0; transform: translateY(8px); } .pv-cfo[data-ph="3"] .pc-a1 { opacity: 1; transform: none; }
.pv-act { position: absolute; left: 16px; right: 16px; top: 88px; bottom: 14px; }
.pc-read, .pc-scan, .pc-seal, .pc-no { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: 14px; opacity: 0; transform: translateY(10px) scale(.98); transition: opacity ${MS}, transform ${MS}; }
.pv-cfo[data-ph="0"] .pc-read, .pv-cfo[data-ph="1"] .pc-scan, .pv-cfo[data-ph="2"] .pc-seal, .pv-cfo[data-ph="3"] .pc-no { opacity: 1; transform: none; }
@media (prefers-reduced-motion: no-preference) { .pc-read, .pc-scan, .pc-seal, .pc-no { transition-duration: .28s; } .pv-cfo[data-ph="0"] .pc-read, .pv-cfo[data-ph="1"] .pc-scan, .pv-cfo[data-ph="2"] .pc-seal, .pv-cfo[data-ph="3"] .pc-no { transition-duration: .7s; transition-delay: .3s; } }
.pc-read { gap: 10px; flex-wrap: wrap; }
.pc-chip { display: inline-flex; align-items: center; gap: 7px; padding: 7px 12px; border-radius: 999px; font-size: 12.5px; border: 1px solid var(--glass-line, var(--border)); background: color-mix(in srgb, var(--surface) 70%, transparent); color: var(--text); }
.pc-chip .i { color: #a8c6ff; } .pc-hold { border-color: color-mix(in srgb, #a8c6ff 45%, transparent); }
.pc-beam { position: absolute; left: 16px; right: 16px; top: 16px; height: 60px; border-radius: 14px; pointer-events: none; z-index: 2; opacity: 0; background: linear-gradient(90deg, transparent, rgba(168,198,255,.28), transparent); background-size: 40% 100%; background-repeat: no-repeat; }
.pv-cfo[data-ph="0"] .pc-beam { opacity: 1; }
.pv-cfo[data-ph="0"] .pc-inv { box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 40%, transparent), 0 14px 40px -18px var(--glow); }
svg.pc-ring { position: absolute; width: 92px; height: 92px; left: 50%; top: 50%; margin: -46px 0 0 -46px; fill: none; }
.pc-ring circle { stroke-width: 2; } .pc-ring .rg0 { stroke: color-mix(in srgb, var(--text) 10%, transparent); }
.pc-ring .rg1 { stroke: #a8c6ff; stroke-dasharray: 60 216; stroke-linecap: round; transform-origin: 50% 50%; filter: drop-shadow(0 0 4px rgba(110,160,255,.9)); }
.pc-ring .rg2 { stroke: color-mix(in srgb, #6ea0ff 35%, transparent); stroke-dasharray: 2 6; }
.pc-face { position: relative; color: #a8c6ff; display: grid; place-items: center; }
.pc-sl { position: absolute; bottom: -2px; left: 0; right: 0; text-align: center; font: 11px/1 var(--mono, ui-monospace, monospace); letter-spacing: .14em; text-transform: uppercase; color: var(--muted); }
.pc-seal { justify-content: flex-start; padding: 0 6px; }
.pc-ok { flex: none; width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; color: var(--bg); background: linear-gradient(135deg, #6ea0ff, #a8c6ff); box-shadow: 0 0 22px rgba(110,160,255,.6); }
.pc-st { display: grid; gap: 6px; min-width: 0; } .pc-st b { font-size: 14px; font-weight: 500; } .pc-st small { font: 11px/1 var(--mono, ui-monospace, monospace); letter-spacing: .08em; color: var(--faint); }
.pc-hash { display: flex; gap: 3px; } .pc-hash i { display: block; width: 6px; height: 12px; border-radius: 2px; background: #6ea0ff; opacity: .35; }
.pc-hash i.h1 { opacity: .8; } .pc-hash i.h2 { opacity: .55; height: 8px; margin-top: 4px; } .pc-hash i.h3 { background: #a8c6ff; opacity: .9; } .pc-hash i.h4 { opacity: .2; } .pc-hash i.h5 { background: #a8c6ff; opacity: .5; height: 9px; margin-top: 3px; }
.pc-no { color: var(--bad); border-radius: 14px; border: 1px solid color-mix(in srgb, var(--bad) 45%, transparent); background: color-mix(in srgb, var(--bad) 10%, transparent); inset: 10px 8px; }
.pc-no b { font-weight: 500; font-size: 15px; }
/* Agent to agent's preview: two marks on a strand of light, a request travelling, the limit, the phone. */
svg.pa-strand { position: absolute; left: 0; right: 0; top: 18px; width: 100%; height: 80px; fill: none; overflow: visible; }
.pa-strand path { stroke: url(#pa-g); } .pa-strand .s0 { stroke-width: 18; opacity: .12; } .pa-strand .s1 { stroke-width: 6; opacity: .3; } .pa-strand .s2 { stroke-width: 1.6; opacity: .95; }
.pa-node { position: absolute; top: 34px; display: grid; justify-items: center; gap: 6px; width: 96px; }
.pa-you { left: 10px; } .pa-shop { right: 10px; }
.pa-mk { width: 44px; height: 44px; border-radius: 14px; display: grid; place-items: center; color: #a8c6ff; background: radial-gradient(circle at 30% 25%, #1e3a6e, var(--bg)); border: 1px solid color-mix(in srgb, #a8c6ff 30%, transparent); box-shadow: 0 0 26px -4px rgba(110,160,255,.7); }
.pa-nl { font-size: 11.5px; color: var(--muted); white-space: nowrap; }
.pa-pk { position: absolute; top: 28px; left: 50%; display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 999px; font-size: 11.5px; white-space: nowrap; color: var(--text);
  border: 1px solid color-mix(in srgb, #a8c6ff 40%, transparent); background: color-mix(in srgb, var(--bg) 70%, transparent); box-shadow: 0 0 18px -2px rgba(110,160,255,.6); transform: translateX(-50%); opacity: 0; }
.pa-pk .i { color: #a8c6ff; } .pa-pk b { font-weight: 500; } .pa-pk .pa-a1 { display: none; }
.pv-ag[data-ph="2"] .pa-pk .pa-a0, .pv-ag[data-ph="3"] .pa-pk .pa-a0 { display: none; } .pv-ag[data-ph="2"] .pa-pk .pa-a1, .pv-ag[data-ph="3"] .pa-pk .pa-a1 { display: inline; }
.pa-meter { position: absolute; left: 16px; right: 16px; bottom: 14px; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 10px; align-items: center; font-size: 11.5px; color: var(--muted); }
.pa-ml b { font-weight: 500; color: var(--text); }
.pa-track { position: relative; height: 8px; border-radius: 8px; background: color-mix(in srgb, var(--text) 9%, transparent); }
.pa-fill { position: absolute; left: 0; top: 0; bottom: 0; width: 0; border-radius: 8px; background: linear-gradient(90deg, #1e3a6e, #6ea0ff 55%, #a8c6ff); box-shadow: 0 0 14px rgba(110,160,255,.55); transition: width 1s cubic-bezier(.4,0,.2,1); }
.pv-ag[data-ph="1"] .pa-fill { width: var(--w1); } .pv-ag[data-ph="2"] .pa-fill, .pv-ag[data-ph="3"] .pa-fill { width: 100%; }
.pa-cap { position: absolute; top: -5px; bottom: -5px; width: 2px; margin-left: -1px; border-radius: 2px; background: var(--text); opacity: .6; }
.pa-v { position: relative; display: grid; min-width: 7.5em; text-align: right; } .pa-v > span { grid-area: 1 / 1; opacity: 0; transition: opacity .4s ease; }
.pv-ag[data-ph="1"] .pa-v1 { opacity: 1; color: var(--accent); } .pv-ag[data-ph="2"] .pa-v2, .pv-ag[data-ph="3"] .pa-v2 { opacity: 1; color: #a8c6ff; }
.pa-phone { position: absolute; left: 50%; top: 10px; width: 116px; height: 128px; margin-left: -58px; display: grid; justify-items: center; align-content: center; gap: 6px; border-radius: 22px;
  border: 1px solid color-mix(in srgb, #a8c6ff 40%, transparent); background: linear-gradient(180deg, color-mix(in srgb, var(--surface) 95%, transparent), color-mix(in srgb, var(--bg) 95%, transparent)); box-shadow: 0 20px 50px -18px rgba(110,160,255,.6);
  opacity: 0; transform: translateY(18px) scale(.94); transition: opacity ${MS}, transform ${MS}; }
.pa-pass { position: absolute; left: 50%; top: 30px; transform: translateX(-50%) translateY(6px); display: inline-flex; align-items: center; gap: 6px; padding: 5px 11px; border-radius: 999px; font-size: 11.5px; white-space: nowrap; color: var(--bg); background: linear-gradient(135deg, #6ea0ff, #a8c6ff); box-shadow: 0 0 22px rgba(110,160,255,.55); opacity: 0; transition: opacity ${MS}, transform ${MS}; }
.pv-ag[data-ph="0"] .pa-pass { opacity: 1; transform: translateX(-50%); }
.pa-phone b { font-size: 13px; font-weight: 500; } .pa-phone small { font: 10.5px/1 var(--mono, ui-monospace, monospace); letter-spacing: .12em; text-transform: uppercase; color: var(--muted); }
.pa-ring { width: 46px; height: 46px; border-radius: 50%; display: grid; place-items: center; color: #a8c6ff; border: 2px solid color-mix(in srgb, #a8c6ff 70%, transparent); box-shadow: 0 0 20px rgba(110,160,255,.5); }
.pv-ag[data-ph="3"] .pa-phone { opacity: 1; transform: none; }
.pv-ag[data-ph="3"] .pa-node, .pv-ag[data-ph="3"] .pa-strand { opacity: .45; } .pa-node, .pa-strand { transition: opacity .6s ease; }
.pv-ag[data-ph="0"] .pa-you .pa-mk { box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 60%, transparent), 0 0 34px -2px rgba(110,160,255,.9); }
/* Still: the last frame. Moving: the ring scans, the request travels along the strand, the marks breathe. */
@media (prefers-reduced-motion: no-preference) {
  .pc-ring .rg1 { animation: pv-spin 1.6s linear infinite; }
  .pc-beam { animation: pv-beam 1.8s ease-in-out infinite; }
  .pv-cfo[data-ph="1"] .pc-face { animation: pv-pulse 1.6s ease-in-out infinite; }
  .pv-ag[data-ph="1"] .pa-pk, .pv-ag[data-ph="2"] .pa-pk { animation: pv-travel 2.2s cubic-bezier(.5,0,.3,1) both; }
  .pa-mk { animation: pv-breathe 3.6s ease-in-out infinite; } .pa-shop .pa-mk { animation-delay: 1.8s; }
  .pa-strand .s2 { stroke-dasharray: 40 360; animation: pv-flow 2.4s linear infinite; }
}
@keyframes pv-spin { to { transform: rotate(360deg); } }
@keyframes pv-beam { from { background-position: -40% 0; } to { background-position: 140% 0; } }
@keyframes pv-pulse { 0%, 100% { opacity: .65; } 50% { opacity: 1; } }
@keyframes pv-travel { 0% { opacity: 0; left: 18%; } 15% { opacity: 1; } 80% { opacity: 1; left: 78%; } 100% { opacity: 0; left: 82%; } }
@keyframes pv-breathe { 0%, 100% { box-shadow: 0 0 20px -6px rgba(110,160,255,.5); } 50% { box-shadow: 0 0 34px -2px rgba(110,160,255,.85); } }
@keyframes pv-flow { from { stroke-dashoffset: 400; } to { stroke-dashoffset: 0; } }
@media (prefers-reduced-motion: reduce) { .dm { animation: none; transition: none; } .caps .cap, .pc-scan, .pc-seal, .pc-no, .pa-phone, .pa-fill, .pc-am > span, .pa-v > span, .pa-node, .pa-strand { transition: none; } .pv-ag .pa-pk { opacity: 1; left: 50%; } }
/* The zoom from a card into its demo. */
.zoom { position: fixed; z-index: 90; pointer-events: none; overflow: hidden; display: grid; place-items: center;
  background: radial-gradient(80% 70% at 50% 40%, color-mix(in srgb, #6ea0ff 22%, var(--bg)), var(--bg) 70%); border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent); }
.zm-in { display: grid; justify-items: center; gap: 10px; animation: zm-in .7s cubic-bezier(.2,.7,.2,1) .15s both; }
.zm-mark { width: 84px; height: 84px; border-radius: 26px; display: grid; place-items: center; color: #a8c6ff; background: radial-gradient(circle at 30% 25%, #1e3a6e, var(--bg)); border: 1px solid color-mix(in srgb, #a8c6ff 35%, transparent); box-shadow: 0 0 60px -6px rgba(110,160,255,.8); }
.zm-n { font: 500 12px/1 var(--mono, ui-monospace, monospace); letter-spacing: .18em; text-transform: uppercase; color: var(--accent); }
.zm-t { font-size: clamp(32px, 5vw, 56px); font-weight: 300; letter-spacing: -.035em; color: var(--text); } .zm-t em { font-style: italic; color: var(--accent); }
@keyframes zm-in { from { opacity: 0; transform: translateY(14px) scale(.96); } to { opacity: 1; transform: none; } }
/* Inside a demo: the way back to the choice. */
nav.crumb { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; margin: 0 0 10px; font-size: 13px; color: var(--muted); }
nav.crumb .cb-back { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 0 12px 0 10px; border-radius: 999px; border: 1px solid var(--glass-line, var(--border)); background: var(--glass, var(--surface)); color: var(--text); font-size: 13px; text-decoration: none; }
nav.crumb .cb-back:hover { border-color: var(--accent); }
nav.crumb .cb-back .i { transform: scaleX(-1); color: var(--accent); }
nav.crumb .cb-now b { font-weight: 500; color: var(--text); }
/* A phone: the two cards stacked, each compact, so the first Start is on the first screen and the second card shows. */
@media (max-width: 759px) {
  .start.v4 .lede { margin-bottom: 14px; }
  .pick { gap: 12px; }
  .dm { border-radius: 22px; }
  .pv-wrap { padding: 10px 10px 0; } .pv { height: 132px; border-radius: 16px; }
  .pc-inv { left: 10px; right: 10px; top: 10px; padding: 7px 10px; gap: 10px; grid-template-columns: 30px minmax(0, 1fr) auto; } .pc-fi { width: 30px; height: 30px; } .pc-iw b { font-size: 13px; } .pc-am { font-size: 14px; }
  .pv-act { top: 62px; bottom: 6px; left: 10px; right: 10px; } .pc-read { flex-direction: column; gap: 5px; } .pc-chip { padding: 3px 9px; font-size: 11.5px; } svg.pc-ring { width: 62px; height: 62px; margin: -31px 0 0 -31px; } .pc-sl { display: none; }
  svg.pa-strand { top: 6px; height: 64px; } .pa-node { top: 14px; width: 84px; } .pa-you { left: 10px; } .pa-shop { right: 10px; } .pa-nl { font-size: 10.5px; } .pa-mk { width: 36px; height: 36px; border-radius: 11px; } .pa-pk { top: 16px; }
  .pa-meter { left: 10px; right: 10px; bottom: 10px; } .pa-pass { top: 18px; } .pa-phone { top: 6px; height: 96px; width: 100px; margin-left: -50px; gap: 4px; } .pa-ring { width: 34px; height: 34px; }
  .pv-wrap ol.pst { margin-top: 8px; } .pv-wrap ol.pst li .sl { display: none; } .pv-wrap ol.pst li.now .sl { display: inline; }
  .pv-wrap ol.pst li { grid-template-rows: 2px auto; font-size: 11px; white-space: nowrap; }
  .dm-body { padding: 10px 14px 14px; gap: 2px; } h2.dm-t { font-size: 24px; margin-top: 2px; } .dm-l { font-size: 14px; margin-top: 2px; } .dm-meta { margin: 2px 0 8px; font-size: 11.5px; }
  .dm .btn.go { min-height: 48px; font-size: 15.5px; }
}
/* A 1440 x 900 laptop: the cards' Start in view without scrolling (test/browser/try.check.ts). */
@media (min-width: 760px) and (max-height: 960px) { .pv { height: 176px; } .start.v4 .lede { margin-bottom: 18px; } .dm-body { padding: 14px 20px 18px; } }
`;
