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
//   hover is read with :hover, so no hover listener exists (nothing starts a company on a hover); the silk light reads the
//   same :hover to lean toward the card (tryPage.ts TRY_SILK_JS). Under prefers-reduced-motion each preview shows its last frame and nothing moves.
// - A click anywhere on a card starts that demo: the card grows to fill the screen (the Web Animations API, nothing
//   drawn from markup), the company starts (startCompany, ./run.ts, only on this click) and the demo's first screen comes
//   in under it; then it fades. With a company already running, no new one is made. Under reduced motion: no zoom.
// - Inside either demo a small "Both demos" link goes back to the choice, beside the demo's name (crumb()).

export const ENTRY_JS = String.raw`
// 0 Start: the choice.
screen('start',{heading:C.start.heading,band:false,draw(box){
  const T=C.start,CH=C.choose;box.classList.add('start','v3','v4');
  // 13 Dec 2026 (the owner: "combine it just to the original and add that it is also possible agent to agent"): one
  // demo, the CFO's; agent to agent is its last step (the finish's "The same rule works between agents"). /try#agents
  // (linked from /for-agents) opens on agent to agent's card instead.
  const deep=location.hash==='#agents';
  const cards=[deep?demoCard('agents',CH.agents.button,agentPreview()):demoCard('cfo',T.button,cfoPreview(T))];
  const pick=el('div','pick one',cards.map((d)=>d.card));pick.setAttribute('role','group');pick.setAttribute('aria-label',CH.label);
  const keys=el('ul','keys');
  for(const k of KEYNUMS){const a=el('a','',[el('span','kv',k.fig),el('span','kl',k.label)]);a.href=k.href;a.target='_blank';a.rel='noopener';keys.append(el('li','',a))}
  keys.setAttribute('aria-label',T.keys);
  // The owner (13 Dec 2026): no sandbox line under the demo; the lede says test money. Only the offline copy
  // (src/cli/judgeTry.ts) adds a fine line, to say code reads and a simulated bank pays.
  box.append(el('p','lede',T.text),pick,...(T.fine?[el('p','fine',T.fine)]:[]),...(KEYNUMS.length?[keys]:[]));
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
  const card=el('article','dm dm-'+key,[pv.stage,el('div','dm-body',[el('p','dm-n',D.n),el('h2','dm-t',accent(D.title)),el('p','dm-l',D.line),b,said])]);
  card.setAttribute('aria-label',D.title+'. '+D.meta);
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
// 13 Dec 2026 (the owner: "go all in": two small cards in a big empty page, tiny previews): each preview is the card's
// stage, near the screen's full height, deep and detailed; under it a rail whose current segment fills over the frame's
// time, so the visitor sees where the story is and how long it lasts.
const PH=4,SVGNS='http://www.w3.org/2000/svg';
function svgEl(tag,attrs,kids){const e=document.createElementNS(SVGNS,tag);for(const k of Object.keys(attrs||{}))e.setAttribute(k,attrs[k]);for(const c of kids||[])e.append(c);return e}
function stepsOf(words){const ol=el('ol','pst');words.forEach((w,i)=>ol.append(el('li','',[el('span','sb',el('span','sf')),el('span','sl',[el('span','sn',String(i+1).padStart(2,'0')),el('span','sw',w)])])));return ol}
const plusCent=(m)=>{const x=/^(.*?)(\d[\d,]*)\.(\d{2})$/.exec(String(m||''));if(!x)return m;const c=Number(x[2].replace(/,/g,''))*100+Number(x[3])+1;return x[1]+Math.floor(c/100).toLocaleString('en-GB')+'.'+String(c%100).padStart(2,'0')};
// Bars standing for a SHA-256 (decorative: no hash is shown as if it were one), each with its own delay.
function hashBars(n){const s=el('span','pc-hash');for(let i=0;i<n;i++){const b=el('i','h'+(i*7%6));b.style.setProperty('--i',String(i));s.append(b)}return s}
function cfoPreview(T){
  const P=C.choose.cfo.pv,SX=T.sample;
  // The invoice: its supplier, number and due day, its lines (bars), the amount that will change by one cent.
  const lines=el('span','pc-lines');for(let i=0;i<4;i++)lines.append(el('i','l'+i));
  const inv=el('div','pc-inv',[el('span','pc-fi',icon('file-text',22)),el('span','pc-iw',[el('b','',SX?SX.vendor:''),el('span','',SX?T.card.invoice+' '+SX.invoice_no+' · '+T.card.due+' '+SX.due:''),lines]),
    el('span','pc-am',[el('span','pc-a0',SX?SX.money:''),el('span','pc-a1',SX?plusCent(SX.money):'')])]);
  const beam=el('span','pc-beam');inv.append(beam);
  const read=el('div','pc-read',[el('span','pc-chip',[icon('agent',15),P.read]),el('span','pc-chip pc-hold',[icon('shield-check',15),fill(P.check,{limit:C.limitCurrency+' '+C.limitAmount})])]);
  // Face ID: a track, three arcs that close in, the lock ring that closes, dotted face.
  const ring=svgEl('svg',{viewBox:'0 0 120 120','class':'pc-ring'},[svgEl('circle',{cx:60,cy:60,r:54,'class':'rg0'}),svgEl('circle',{cx:60,cy:60,r:54,'class':'rg1'}),svgEl('circle',{cx:60,cy:60,r:46,'class':'rg2'}),svgEl('circle',{cx:60,cy:60,r:38,'class':'rg3'}),svgEl('circle',{cx:60,cy:60,r:54,'class':'rgl',pathLength:100})]);
  const scan=el('div','pc-scan',[el('span','pc-rw',[ring,el('span','pc-face',icon('scan-face',40))]),el('span','pc-sl',P.scan)]);
  const seal=el('div','pc-seal',[el('span','pc-ok',icon('check',22)),el('span','pc-st',[el('b','',P.signed),hashBars(32),el('small','',P.hash)])]);
  const no=el('div','pc-no',[el('span','pc-nx',icon('ban',22)),el('span','',[el('b','',P.refused),el('small','',[el('s','',SX?SX.money:''),' → ',SX?plusCent(SX.money):''])])]);
  const stage=el('div','pv pv-cfo',[el('div','pv-grid'),el('div','pv-glow'),inv,el('div','pv-act',[read,scan,seal,no])]);stage.setAttribute('aria-hidden','true');
  const steps=stepsOf(T.steps);
  return {stage:el('div','pv-wrap',[stage,steps]),view:stage,steps:[...steps.children],ph:0,kick(){}};
}
function agentPreview(){
  const P=C.choose.agents.pv,A=C.agents,F=FIG();
  // The strand between the two agents: a wide haze, a body, a bright core and a light that runs along it.
  const D='M70 120 C 210 40, 390 200, 530 110';
  const grad=svgEl('linearGradient',{id:'pa-g'},[['0','#1e3a6e'],['.5','#6ea0ff'],['1','#a8c6ff']].map(([o,c])=>svgEl('stop',{offset:o,'stop-color':c})));
  const svg=svgEl('svg',{viewBox:'0 0 600 220',preserveAspectRatio:'none','class':'pa-strand'},[svgEl('defs',{},[grad]),...['s0','s1','s2','s3'].map((c)=>svgEl('path',{d:D,'class':c}))]);
  const node=(k,words)=>el('div','pa-node pa-'+k,[el('span','pa-mk',icon('agent',34)),el('span','pa-nl',words)]);
  const pk=el('div','pa-pk',[icon('file-check',15),el('span','',P.request),el('b','pa-a0',F.within),el('b','pa-a1',F.over)]);
  // The passport the CFO signed: the three limits, the demo's own (the server's figures).
  const lim=(k,v)=>el('span','pp-l',[el('small','',k),el('b','',v)]);
  const pass=el('div','pa-pass',[el('span','pp-h',[icon('shield-check',15),P.passport]),el('span','pp-ls',[lim(P.per,F.per),lim(P.day,F.day),lim(P.month,F.month)])]);
  // The shop's agent checks, one by one.
  const checks=el('ul','pa-checks',[P.c1,P.c2,P.c3].map((w,i)=>{const li=el('li','',[el('span','ck',icon('check',12)),w]);li.style.setProperty('--i',String(i));return li}));
  const cap=el('i','pa-cap'),fl=el('span','pa-fill');
  fl.style.setProperty('--w1',(AG.fig.within_cents/AG.fig.over_cents).toFixed(4));cap.style.setProperty('left',(AG.fig.per_payment_cents/AG.fig.over_cents*100).toFixed(2)+'%');
  const meter=el('div','pa-meter',[el('span','pa-ml',[P.limit+' ',el('b','',F.per)]),el('span','pa-track',[fl,cap]),el('span','pa-v',[el('span','pa-v1',P.within),el('span','pa-v2',P.over)])]);
  const gate=el('div','pa-gate',[el('span','pa-bar'),el('span','pa-gl',[icon('lock',14),P.gate])]);
  const phone=el('div','pa-phone',[el('span','pa-notch'),el('span','pa-ring',icon('scan-face',30)),el('b','',P.ask),el('small','',P.scan)]);
  const stage=el('div','pv pv-ag',[el('div','pv-grid'),el('div','pv-glow'),svg,node('you',P.you),node('shop',P.shop),pass,checks,gate,pk,meter,phone]);stage.setAttribute('aria-hidden','true');
  const words=['passport','within','over','approve'].map((k)=>A.steps[k].title);
  const steps=stepsOf(words);
  return {stage:el('div','pv-wrap',[stage,steps]),view:stage,steps:[...steps.children],ph:0,kick(){}};
}
// The loop: each preview moves on a frame every few seconds; while its card is hovered or focused (or just tapped) it
// plays forward faster. The rail's current segment fills over the frame's time (--pd). Reduced motion: the last frame,
// still, the rail full.
let pvTimer=null;
function previews(cards){
  clearTimeout(pvTimer);pvTimer=null;
  const put=(p,n,ms)=>{p.ph=n;p.view.dataset.ph=String(n);p.view.parentNode.style.setProperty('--pd',(ms/1000).toFixed(2)+'s');p.steps.forEach((li,i)=>{li.classList.toggle('now',i===n);li.classList.toggle('done',i<n)})};
  const still=calm();
  cards.forEach((d,i)=>{const p=d.pv;put(p,still?PH-1:0,2400+i*1300);p.due=Date.now()+2400+i*1300;p.boost=0;p.kick=()=>{p.boost=Date.now()+7000;p.due=0}});
  if(still){cards.forEach((d)=>d.pv.view.parentNode.classList.add('still'));return}
  const tick=()=>{
    pvTimer=null;if(!cards[0].card.isConnected)return;
    const now=Date.now();
    if(!document.hidden)for(const d of cards){
      const p=d.pv,fast=d.card.matches(':hover')||d.card.matches(':focus-within')||p.boost>now;
      if(fast&&!p.fast)p.due=Math.min(p.due,now+200);p.fast=fast;
      if(now>=p.due){const ms=fast?2000:3600;put(p,(p.ph+1)%PH,ms);p.due=now+ms}
    }
    pvTimer=setTimeout(tick,200);
  };
  pvTimer=setTimeout(tick,200);
}
`;

const MS = ".8s cubic-bezier(.2,.7,.2,1)";
export const ENTRY_CSS = `
/* The start (13 Dec 2026, then "go all in"): the choice between the two demos, two cinematic cards that fill the first
   screen on the silk light; each a deep, near full-height preview, its rail, its words and a strong Start. */
body:has(.screen.start.v4) main { max-width: 1320px !important; padding-top: clamp(10px, 2.4vh, 28px) !important; }
@media (min-width: 1920px) { body:has(.screen.start.v4) main { max-width: 1560px !important; } }
body:has(.screen.start.v4) main > h1 { max-width: none; margin: 10px auto 6px; font-weight: 300 !important; font-size: clamp(34px, 4.2vw, 60px); }
.start.v4 .lede { margin: 0 auto 18px; }
.pick { display: grid; gap: 16px; text-align: left; }
.pick.one { grid-template-columns: minmax(0, 980px) !important; justify-content: center; }
@media (min-width: 760px) { .pick { grid-template-columns: 1fr auto 1fr; gap: 20px; } }
/* 13 Dec 2026 (the owner: "a clear barrier between the two demos"): an "or" between them: a vertical rule on a wide screen, a horizontal one on a phone. */
.pick-or { display: grid; place-items: center; position: relative; color: var(--faint); font: 500 12px/1 var(--mono, ui-monospace, monospace); letter-spacing: .22em; text-transform: uppercase; }
.pick-or::before { content: ""; position: absolute; left: 50%; top: 6%; bottom: 6%; width: 1px; background: linear-gradient(180deg, transparent, color-mix(in srgb, #6ea0ff 55%, transparent), transparent); }
.pick-or span { position: relative; padding: 10px 6px; background: var(--bg); border-radius: 999px; }
@media (max-width: 759px) { .pick { gap: 0; } .pick-or { padding: 26px 0; } .pick-or::before { left: 6%; right: 6%; top: 50%; bottom: auto; width: auto; height: 1px; background: linear-gradient(90deg, transparent, color-mix(in srgb, #6ea0ff 55%, transparent), transparent); } .pick-or span { padding: 6px 14px; } }
.dm { position: relative; display: grid; grid-template-rows: auto 1fr; border-radius: 30px; overflow: hidden; cursor: pointer; isolation: isolate;
  border: 1px solid var(--glass-line, var(--border)); background: linear-gradient(170deg, color-mix(in srgb, #0b1a33 86%, transparent), color-mix(in srgb, var(--bg) 82%, transparent));
  box-shadow: inset 0 1px 0 rgba(255,255,255,.06), 0 60px 120px -60px rgba(80,140,255,.45), 0 30px 70px -40px rgba(0,0,0,.7);
  transition: transform .5s cubic-bezier(.2,.7,.2,1), border-color .3s ease, box-shadow .5s ease; animation: rise .8s cubic-bezier(.2,.7,.2,1) both; }
.dm-agents { animation-delay: .12s; }
.dm::before { content: ""; position: absolute; left: 8%; right: 8%; top: 0; height: 1px; z-index: 3; background: linear-gradient(90deg, transparent, #a8c6ff, transparent); opacity: .8; }
.dm::after { content: ""; position: absolute; inset: -1px; z-index: -1; border-radius: inherit; pointer-events: none; opacity: 0; transition: opacity .5s ease;
  background: radial-gradient(70% 55% at 50% 0%, rgba(110,160,255,.22), transparent 70%); }
.dm:hover, .dm:focus-within { border-color: color-mix(in srgb, #6ea0ff 60%, transparent); box-shadow: inset 0 1px 0 rgba(255,255,255,.08), 0 70px 140px -50px rgba(110,160,255,.6), 0 0 0 1px rgba(110,160,255,.25); }
.dm:hover::after, .dm:focus-within::after { opacity: 1; }
@media (prefers-reduced-motion: no-preference) { .dm:hover { transform: translateY(-5px); } }
.dm.launch { border-color: var(--accent); }
.dm-body { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "n go" "t go" "l go" "m go" "s s"; align-items: center; gap: 2px 20px; padding: 12px 26px 20px; }
.dm-n { grid-area: n; margin: 0; font: 500 11.5px/1 var(--mono, ui-monospace, monospace); letter-spacing: .18em; text-transform: uppercase; color: #6ea0ff; }
h2.dm-t { grid-area: t; margin: 4px 0 0; font-size: clamp(28px, 2.5vw, 36px); line-height: 1.04; font-weight: 300; letter-spacing: -.035em; }
h2.dm-t em { font-style: italic; font-weight: 300; color: #a8c6ff; padding-right: .04em; }
.dm-l { grid-area: l; margin: 4px 0 0; font-size: 15px; line-height: 1.45; font-weight: 300; color: var(--muted); }
.dm-meta { grid-area: m; margin: 4px 0 0; font: 12.5px/1.4 var(--mono, ui-monospace, monospace); color: var(--faint); }
.dm .btn.go { grid-area: go; align-self: end; min-height: 60px; padding: 0 30px; border-radius: 999px; font-size: 17px; font-weight: 600; justify-content: center; white-space: nowrap;
  box-shadow: 0 18px 40px -18px rgba(110,160,255,.9), inset 0 1px 0 rgba(255,255,255,.5); }
.dm .btn.go .i { transition: transform .3s cubic-bezier(.2,.7,.2,1); } .dm:hover .btn.go .i { transform: translateX(4px); }
.dm-said { grid-area: s; } .dm-said:empty { display: none; } .dm-said { margin-top: 8px; } .dm-said p { margin: 6px 0 0; }
/* The preview's stage: deep, near the screen's height (the header, the headline and the card's words above and below it). */
.pv-wrap { position: relative; padding: 14px 14px 0; --pd: 3.6s; }
.pv { position: relative; height: clamp(250px, calc(100vh - 560px), 560px); height: clamp(250px, calc(100svh - 560px), 560px); border-radius: 22px; overflow: hidden; border: 1px solid rgba(124,196,255,.16);
  background: radial-gradient(120% 90% at 85% -10%, rgba(110,160,255,.20), transparent 60%), radial-gradient(90% 80% at 0% 110%, rgba(30,58,110,.75), transparent 70%), linear-gradient(180deg, #06112a, #030a1a); }
.pv-grid { position: absolute; inset: 0; pointer-events: none; opacity: .55; background-image: radial-gradient(circle, rgba(124,196,255,.22) 1px, transparent 1.3px); background-size: 22px 22px;
  -webkit-mask-image: radial-gradient(80% 70% at 50% 45%, #000, transparent 80%); mask-image: radial-gradient(80% 70% at 50% 45%, #000, transparent 80%); }
.pv-glow { position: absolute; inset: auto -20% -55% -20%; height: 110%; background: radial-gradient(50% 50% at 50% 50%, rgba(110,160,255,.22), transparent 70%); pointer-events: none; }
/* The rail: one segment per frame, the current one filling over the frame's time. */
.pv-wrap ol.pst { list-style: none; margin: 12px 6px 0; padding: 0; display: grid; align-items: start; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.pv-wrap ol.pst li { display: grid; align-content: start; gap: 7px; min-width: 0; font-size: 12.5px; line-height: 1.25; color: var(--faint); transition: color .4s ease; }
.pv-wrap ol.pst .sb { position: relative; display: block; height: 3px; border-radius: 3px; overflow: hidden; background: rgba(168,198,255,.12); }
.pv-wrap ol.pst .sf { position: absolute; inset: 0; transform-origin: 0 50%; transform: scaleX(0); background: linear-gradient(90deg, #5996f9, #a8c6ff); box-shadow: 0 0 10px rgba(110,160,255,.8); }
.pv-wrap ol.pst li.done .sf, .pv-wrap.still ol.pst .sf { transform: none; opacity: .55; }
.pv-wrap ol.pst li.now { color: var(--text); }
.pv-wrap ol.pst .sl { display: flex; gap: 7px; min-width: 0; } .pv-wrap ol.pst .sw { min-width: 0; line-height: 1.3; }
.pv-wrap ol.pst .sn { font: 500 11px/1.25 var(--mono, ui-monospace, monospace); color: #6ea0ff; }
@media (prefers-reduced-motion: no-preference) { .pv-wrap:not(.still) ol.pst li.now .sf { animation: pst-fill var(--pd) linear both; } }
@media (prefers-reduced-motion: reduce) { .pv-wrap ol.pst li.now .sf { transform: none; } }
@keyframes pst-fill { from { transform: scaleX(0); } to { transform: scaleX(1); } }
/* The CFO's preview: the invoice, the agents read it, Face ID closes, the exact terms sealed, one cent more refused. */
.pc-inv { position: absolute; left: 6%; right: 6%; top: 7%; display: grid; grid-template-columns: 52px minmax(0, 1fr) auto; gap: 16px; align-items: start; padding: 18px 20px; border-radius: 18px; overflow: hidden;
  border: 1px solid rgba(124,196,255,.2); background: linear-gradient(170deg, rgba(14,30,60,.92), rgba(6,16,36,.92)); box-shadow: 0 30px 60px -30px rgba(0,0,0,.8), inset 0 1px 0 rgba(255,255,255,.06); transition: box-shadow ${MS}, transform ${MS}; }
.pc-fi { width: 52px; height: 52px; border-radius: 14px; display: grid; place-items: center; color: #a8c6ff; background: radial-gradient(circle at 30% 25%, #1e3a6e, #071226); border: 1px solid rgba(124,196,255,.2); }
.pc-iw { display: grid; gap: 3px; min-width: 0; } .pc-iw > b { font-size: 17px; font-weight: 500; } .pc-iw > span:not(.pc-lines) { font-size: 12.5px; line-height: 1.4; color: var(--muted); }
.pc-lines { display: grid; gap: 7px; margin-top: 12px; } .pc-lines i { display: block; height: 6px; border-radius: 4px; background: rgba(168,198,255,.12); }
.pc-lines .l0 { width: 92%; } .pc-lines .l1 { width: 74%; } .pc-lines .l2 { width: 84%; } .pc-lines .l3 { width: 46%; }
.pc-am { position: relative; display: grid; font-size: clamp(20px, 1.9vw, 28px); font-weight: 300; letter-spacing: -.02em; font-variant-numeric: tabular-nums; white-space: nowrap; }
.pc-am > span { grid-area: 1 / 1; text-align: right; transition: opacity .5s ease, transform .5s ease; } .pc-a1 { opacity: 0; transform: translateY(-10px); color: #ffb3b5; }
.pv-cfo[data-ph="3"] .pc-a0 { opacity: 0; transform: translateY(10px); } .pv-cfo[data-ph="3"] .pc-a1 { opacity: 1; transform: none; }
.pc-beam { position: absolute; top: 0; bottom: 0; left: 0; width: 30%; pointer-events: none; opacity: 0; background: linear-gradient(90deg, transparent, rgba(168,198,255,.26), rgba(255,255,255,.4) 52%, transparent 54%); }
.pv-cfo[data-ph="0"] .pc-beam { opacity: 1; }
.pv-cfo[data-ph="0"] .pc-inv { box-shadow: 0 0 0 1px rgba(110,160,255,.45), 0 30px 70px -20px rgba(110,160,255,.45); }
.pv-act { position: absolute; left: 6%; right: 6%; top: calc(7% + 150px); bottom: 6%; }
.pc-read, .pc-scan, .pc-seal, .pc-no { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: 16px; opacity: 0; transform: translateY(14px) scale(.97); transition: opacity .3s ease, transform .3s ease; }
.pv-cfo[data-ph="0"] .pc-read, .pv-cfo[data-ph="1"] .pc-scan, .pv-cfo[data-ph="2"] .pc-seal, .pv-cfo[data-ph="3"] .pc-no { opacity: 1; transform: none; transition: opacity ${MS} .25s, transform ${MS} .25s; }
.pc-read { flex-wrap: wrap; flex-direction: column; gap: 14px; }
.pc-chip { display: inline-flex; align-items: center; gap: 10px; padding: 14px 22px; border-radius: 999px; font-size: 16px; border: 1px solid rgba(124,196,255,.22); background: rgba(7,18,38,.8); color: var(--text); }
.pc-chip .i { color: #a8c6ff; } .pc-hold { border-color: rgba(168,198,255,.5); box-shadow: 0 0 24px -6px rgba(110,160,255,.7); }
.pc-scan { flex-direction: column; gap: 10px; }
.pc-rw { position: relative; width: min(200px, 62%); aspect-ratio: 1; display: grid; place-items: center; border-radius: 50%; background: radial-gradient(circle, rgba(110,160,255,.28), rgba(30,58,110,.25) 55%, transparent 70%); }
svg.pc-ring { position: absolute; inset: 0; width: 100%; height: 100%; fill: none; overflow: visible; }
.pc-ring circle { stroke-width: 3; transform-origin: 60px 60px; } .pc-ring .rg0 { stroke: rgba(168,198,255,.22); }
.pc-ring .rg1 { stroke: #a8c6ff; stroke-dasharray: 70 270; stroke-linecap: round; }
.pc-ring .rg2 { stroke: rgba(110,160,255,.55); stroke-dasharray: 2 7; }
.pc-ring .rg3 { stroke: #5996f9; stroke-dasharray: 40 200; stroke-linecap: round; opacity: .8; }
.pc-ring .rgl { stroke: #fff; stroke-width: 2.6; stroke-dasharray: 100; stroke-dashoffset: 100; stroke-linecap: round; transform: rotate(-90deg); }
.pv-cfo[data-ph="1"] .pc-ring .rgl { stroke-dashoffset: 0; transition: stroke-dashoffset 1.6s cubic-bezier(.6,0,.2,1) 1.2s; }
.pc-face { position: relative; color: #fff; display: grid; place-items: center; } .pc-face .i { width: 56px; height: 56px; }
.pc-sl { font: 500 11.5px/1 var(--mono, ui-monospace, monospace); letter-spacing: .18em; text-transform: uppercase; color: var(--muted); }
.pc-seal { justify-content: center; }
.pc-ok { flex: none; width: 92px; height: 92px; border-radius: 50%; display: grid; place-items: center; color: #04112a; background: radial-gradient(circle at 35% 30%, #fff, #a8c6ff 45%, #6ea0ff); box-shadow: 0 0 0 8px rgba(110,160,255,.12), 0 0 40px rgba(110,160,255,.7); }
.pc-st { display: grid; gap: 8px; min-width: 0; } .pc-st b { font-size: 22px; font-weight: 300; } .pc-st small { font: 11.5px/1 var(--mono, ui-monospace, monospace); letter-spacing: .1em; color: var(--faint); }
.pc-hash { display: flex; gap: 3px; } .pc-hash i { display: block; width: 8px; height: 24px; border-radius: 2px; background: #6ea0ff; opacity: .5; }
.pc-hash i.h1 { opacity: .8; } .pc-hash i.h2 { opacity: .7; height: 16px; margin-top: 8px; } .pc-hash i.h3 { background: #a8c6ff; opacity: .95; } .pc-hash i.h4 { opacity: .4; } .pc-hash i.h5 { background: #fff; opacity: .8; height: 18px; margin-top: 6px; }
.pc-no { inset: 4% 2%; box-shadow: 0 0 60px -10px rgba(255,107,112,.45); gap: 14px; padding: 0 18px; border-radius: 18px; color: #ffb3b5; border: 1px solid rgba(255,107,112,.45); background: linear-gradient(120deg, rgba(255,107,112,.14), rgba(255,107,112,.04)); }
.pc-nx { width: 72px; height: 72px; flex: none; border-radius: 50%; display: grid; place-items: center; border: 1px solid rgba(255,107,112,.5); }
.pc-no > span:last-child { display: grid; gap: 4px; } .pc-no b { font-weight: 300; font-size: 26px; color: #ffe1e2; } .pc-no small { font: 14px/1.3 var(--mono, ui-monospace, monospace); color: #ffb3b5; } .pc-no s { opacity: .7; }
/* Agent to agent's preview: two agents on a thick strand of light, the passport, the request travelling, the checks
   ticking, the meter filling, the gate that stops the request over the limit, the CFO's phone. */
svg.pa-strand { position: absolute; left: 0; right: 0; top: 10%; width: 100%; height: 44%; fill: none; overflow: visible; }
.pa-strand path { stroke: url(#pa-g); stroke-linecap: round; } .pa-strand .s0 { stroke-width: 34; opacity: .10; } .pa-strand .s1 { stroke-width: 12; opacity: .28; } .pa-strand .s2 { stroke-width: 3; opacity: .95; }
.pa-strand .s3 { stroke: #fff; stroke-width: 3; stroke-dasharray: 60 900; opacity: .9; }
.pa-node { position: absolute; top: calc(10% + 8px); display: grid; justify-items: center; gap: 8px; width: 120px; }
.pa-you { left: 4%; } .pa-shop { right: 4%; }
.pa-mk { width: 72px; height: 72px; border-radius: 22px; display: grid; place-items: center; color: #fff; background: radial-gradient(circle at 30% 25%, #2a4f8f, #071226 75%); border: 1px solid rgba(168,198,255,.4); box-shadow: 0 0 0 6px rgba(110,160,255,.08), 0 0 50px -6px rgba(110,160,255,.85); }
.pa-nl { font-size: 13px; color: var(--muted); white-space: nowrap; }
.pa-pk { position: absolute; top: 24%; left: 18%; z-index: 2; display: inline-flex; align-items: center; gap: 8px; padding: 8px 14px; border-radius: 999px; font-size: 13px; white-space: nowrap; color: var(--text);
  border: 1px solid rgba(168,198,255,.55); background: rgba(4,12,30,.9); box-shadow: 0 0 30px -2px rgba(110,160,255,.8); transform: translateX(-50%); opacity: 0; }
.pa-pk .i { color: #a8c6ff; } .pa-pk b { font-weight: 500; } .pa-pk .pa-a1 { display: none; }
.pv-ag[data-ph="2"] .pa-pk .pa-a0, .pv-ag[data-ph="3"] .pa-pk .pa-a0 { display: none; } .pv-ag[data-ph="2"] .pa-pk .pa-a1, .pv-ag[data-ph="3"] .pa-pk .pa-a1 { display: inline; }
.pv-ag[data-ph="3"] .pa-pk { opacity: 0; left: 50%; }
.pa-pass { position: absolute; left: 50%; top: 40%; z-index: 2; display: grid; gap: 10px; padding: 14px 16px; border-radius: 18px; min-width: 260px; border: 1px solid rgba(168,198,255,.4);
  background: linear-gradient(160deg, rgba(30,58,110,.92), rgba(6,16,36,.95)); box-shadow: 0 30px 60px -24px rgba(110,160,255,.6); opacity: 0; transform: translate(-50%, 16px) scale(.96); transition: opacity .3s ease, transform .3s ease; }
.pv-ag[data-ph="0"] .pa-pass { opacity: 1; transform: translate(-50%, 0); transition: opacity ${MS} .2s, transform ${MS} .2s; }
.pv-ag:not([data-ph="0"]) .pa-pass { opacity: .9; transform: translate(-50%, 26px) scale(.86); transition: opacity ${MS}, transform ${MS}; }
.pv-ag[data-ph="3"] .pa-pass { opacity: 0; }
.pp-h { display: inline-flex; align-items: center; gap: 8px; font: 500 11.5px/1 var(--mono, ui-monospace, monospace); letter-spacing: .14em; text-transform: uppercase; color: #a8c6ff; }
.pp-ls { display: grid; grid-template-columns: repeat(3, auto); gap: 14px; } .pp-l { display: grid; gap: 3px; } .pp-l small { font-size: 11px; color: var(--faint); } .pp-l b { font-weight: 400; font-size: 15px; font-variant-numeric: tabular-nums; white-space: nowrap; }
ul.pa-checks { list-style: none; margin: 0; padding: 0; position: absolute; right: 5%; top: calc(10% + 118px); display: grid; gap: 6px; z-index: 2; }
ul.pa-checks li { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: var(--muted); opacity: 0; transform: translateX(8px); transition: opacity .3s ease, transform .3s ease; }
.pa-checks .ck { width: 18px; height: 18px; border-radius: 50%; display: grid; place-items: center; color: #04112a; background: #a8c6ff; box-shadow: 0 0 12px rgba(110,160,255,.8); }
.pv-ag[data-ph="1"] ul.pa-checks li { opacity: 1; transform: none; transition-delay: calc(1.3s + var(--i) * .35s); color: var(--text); }
.pa-gate { position: absolute; left: 60%; top: 14%; height: 30%; width: 0; z-index: 3; opacity: 0; transition: opacity .3s ease; }
.pa-bar { position: absolute; left: -2px; top: 0; bottom: 0; width: 4px; border-radius: 4px; background: linear-gradient(180deg, transparent, #fff 30%, #a8c6ff 70%, transparent); box-shadow: 0 0 22px 4px rgba(168,198,255,.7); }
.pa-gl { position: absolute; left: 14px; top: 0; display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 999px; white-space: nowrap; font: 500 11px/1 var(--mono, ui-monospace, monospace); letter-spacing: .1em; text-transform: uppercase; color: #fff; border: 1px solid rgba(168,198,255,.5); background: rgba(4,12,30,.9); }
.pv-ag[data-ph="2"] .pa-gate, .pv-ag[data-ph="3"] .pa-gate { opacity: 1; transition-delay: .4s; }
.pa-meter { position: absolute; left: 5%; right: 5%; bottom: 7%; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 14px; align-items: center; font-size: 13px; color: var(--muted); }
.pa-ml b { font-weight: 500; color: var(--text); }
.pa-track { position: relative; height: 10px; border-radius: 10px; background: rgba(168,198,255,.1); }
.pa-fill { position: absolute; left: 0; top: 0; bottom: 0; width: 100%; border-radius: 10px; transform-origin: 0 50%; transform: scaleX(0); background: linear-gradient(90deg, #1e3a6e, #6ea0ff 55%, #a8c6ff); box-shadow: 0 0 16px rgba(110,160,255,.6); transition: transform 1.2s cubic-bezier(.4,0,.2,1) .6s; }
.pv-ag[data-ph="1"] .pa-fill { transform: scaleX(var(--w1)); } .pv-ag[data-ph="2"] .pa-fill, .pv-ag[data-ph="3"] .pa-fill { transform: none; }
.pa-cap { position: absolute; top: -7px; bottom: -7px; width: 2px; margin-left: -1px; border-radius: 2px; background: #fff; opacity: .7; }
.pa-v { position: relative; display: grid; min-width: 8em; text-align: right; } .pa-v > span { grid-area: 1 / 1; opacity: 0; transition: opacity .4s ease; }
.pv-ag[data-ph="1"] .pa-v1 { opacity: 1; color: #a8c6ff; } .pv-ag[data-ph="2"] .pa-v2, .pv-ag[data-ph="3"] .pa-v2 { opacity: 1; color: #fff; }
.pa-phone { position: absolute; right: calc(50% - 75px); bottom: 17%; z-index: 4; width: 150px; height: 190px; display: grid; justify-items: center; align-content: center; gap: 8px; border-radius: 30px;
  border: 1px solid rgba(168,198,255,.45); background: linear-gradient(180deg, #0b1a33, #030a1a); box-shadow: 0 40px 80px -30px rgba(110,160,255,.75), inset 0 1px 0 rgba(255,255,255,.08);
  opacity: 0; transform: translateY(30px) scale(.94); transition: opacity .3s ease, transform .3s ease; }
.pa-notch { position: absolute; top: 10px; width: 44px; height: 5px; border-radius: 5px; background: rgba(168,198,255,.2); }
.pv-ag[data-ph="3"] .pa-phone { opacity: 1; transform: none; transition: opacity ${MS} .3s, transform ${MS} .3s; }
.pa-phone b { font-size: 15px; font-weight: 400; } .pa-phone small { font: 10.5px/1 var(--mono, ui-monospace, monospace); letter-spacing: .14em; text-transform: uppercase; color: var(--muted); }
.pa-ring { width: 64px; height: 64px; border-radius: 50%; display: grid; place-items: center; color: #fff; border: 2px solid rgba(168,198,255,.8); box-shadow: 0 0 30px rgba(110,160,255,.6); }
.pv-ag[data-ph="3"] .pa-node, .pv-ag[data-ph="3"] .pa-strand { opacity: .5; } .pa-node, .pa-strand { transition: opacity .6s ease; }
.pv-ag[data-ph="0"] .pa-you .pa-mk { box-shadow: 0 0 0 8px rgba(110,160,255,.14), 0 0 60px -2px rgba(110,160,255,1); }
/* Still: the last frame. Moving: the rings scan, the light runs the strand, the request travels, the marks breathe. */
@media (prefers-reduced-motion: no-preference) {
  .pc-ring .rg1 { animation: pv-spin 1.8s linear infinite; } .pc-ring .rg3 { animation: pv-spin 2.6s linear infinite reverse; }
  .pv-cfo[data-ph="0"] .pc-beam { animation: pv-beam 1.9s cubic-bezier(.5,0,.5,1) infinite; }
  .pv-cfo[data-ph="1"] .pc-face { animation: pv-pulse 1.6s ease-in-out infinite; }
  .pv-cfo[data-ph="2"] .pc-hash i { animation: pv-bar .5s cubic-bezier(.2,.7,.2,1) both; animation-delay: calc(.4s + var(--i) * 35ms); }
  .pv-cfo[data-ph="2"] .pc-ok { animation: pv-stamp .7s cubic-bezier(.2,1.4,.3,1) 1.6s both; }
  .pv-cfo[data-ph="3"] .pc-no { animation: pv-shake .5s cubic-bezier(.36,.07,.19,.97) 1s both; }
  .pv-ag[data-ph="1"] .pa-pk { animation: pv-travel 2.4s cubic-bezier(.5,0,.3,1) both; }
  .pv-ag[data-ph="2"] .pa-pk { animation: pv-stop 2.2s cubic-bezier(.5,0,.3,1) both; }
  .pa-mk { animation: pv-breathe 3.6s ease-in-out infinite; } .pa-shop .pa-mk { animation-delay: 1.8s; }
  .pa-strand .s3 { animation: pv-flow 2.6s linear infinite; }
  .pa-ring { animation: pv-pulse 1.6s ease-in-out infinite; }
}
@keyframes pv-spin { to { transform: rotate(360deg); } }
@keyframes pv-beam { from { transform: translateX(-100%); } to { transform: translateX(340%); } }
@keyframes pv-pulse { 0%, 100% { opacity: .65; } 50% { opacity: 1; } }
@keyframes pv-bar { from { opacity: 0; transform: scaleY(.2); } }
@keyframes pv-stamp { from { opacity: 0; transform: scale(1.6); } to { opacity: 1; transform: none; } }
@keyframes pv-shake { 0%, 100% { transform: none; } 20% { transform: translateX(-8px); } 40% { transform: translateX(7px); } 60% { transform: translateX(-5px); } 80% { transform: translateX(3px); } }
@keyframes pv-travel { 0% { opacity: 0; left: 16%; top: 30%; } 12% { opacity: 1; } 50% { top: 22%; } 82% { opacity: 1; left: 82%; top: 30%; } 100% { opacity: 0; left: 84%; top: 30%; } }
@keyframes pv-stop { 0% { opacity: 0; left: 16%; top: 30%; } 12% { opacity: 1; } 55% { top: 23%; } 80% { left: 50%; top: 24%; } 86% { left: 48%; } 92% { left: 50%; } 100% { opacity: 1; left: 50%; top: 24%; } }
@keyframes pv-breathe { 0%, 100% { box-shadow: 0 0 0 6px rgba(110,160,255,.06), 0 0 36px -8px rgba(110,160,255,.6); } 50% { box-shadow: 0 0 0 10px rgba(110,160,255,.12), 0 0 60px -2px rgba(110,160,255,.95); } }
@keyframes pv-flow { from { stroke-dashoffset: 960; } to { stroke-dashoffset: 0; } }
@media (prefers-reduced-motion: reduce) { .dm { animation: none; transition: none; } .pc-scan, .pc-seal, .pc-no, .pc-read, .pa-phone, .pa-pass, .pa-gate, .pa-fill, .pc-am > span, .pa-v > span, .pa-node, .pa-strand, ul.pa-checks li, .pc-ring .rgl { transition: none !important; } .pv-ag .pa-pk { opacity: 1; } }
/* The key numbers under the cards: big thin figures, as Home's. */
.start.v4 ul.keys { margin: 22px auto 0; width: 100%; gap: 0; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.start.v4 ul.keys li + li a { border-left: 1px solid rgba(124,196,255,.14); }
.start.v4 ul.keys a { display: grid; justify-items: center; gap: 6px; padding: 10px 14px 4px; border: 0; border-radius: 0; background: none; -webkit-backdrop-filter: none; backdrop-filter: none; }
.start.v4 ul.keys a:hover .kv { color: #a8c6ff; }
.start.v4 .kv { font-size: clamp(40px, 4.4vw, 68px); font-weight: 200; letter-spacing: -.045em; line-height: 1; color: var(--text); transition: color .3s ease; }
.start.v4 .kl { font: 500 11.5px/1.35 var(--mono, ui-monospace, monospace); letter-spacing: .06em; text-transform: uppercase; color: var(--faint); max-width: 22em; }
/* 13 Dec 2026, later (the owner: "colourless", "so much; enterprise grade"): one visual, one title, one line, one button
   per card; the rail shows only the current step's word; Purser's electric blues, luminous where it matters. */
body:has(.screen.start.v4) main > h1 em { background: linear-gradient(100deg, #5996f9, #6ea0ff 40%, #a8c6ff 80%); -webkit-background-clip: text; background-clip: text; color: transparent; }
.pv-wrap ol.pst li .sl { visibility: hidden; } .pv-wrap ol.pst li.now .sl { visibility: visible; }
.dm { background: radial-gradient(90% 60% at 50% 0%, rgba(89,150,249,.20), transparent 70%), linear-gradient(170deg, #0b1a33, #020814 80%); border-color: rgba(110,160,255,.22); }
.pv { background: radial-gradient(70% 60% at 50% 42%, rgba(89,150,249,.34), transparent 70%), radial-gradient(120% 90% at 85% -10%, rgba(110,160,255,.28), transparent 60%), radial-gradient(90% 80% at 0% 110%, rgba(30,58,110,.9), transparent 70%), linear-gradient(180deg, #071733, #020814); border-color: rgba(110,160,255,.28); }
.screen.start .dm .btn.go { color: #04112a; background-color: #6ea0ff; background-image: linear-gradient(100deg, transparent 0 40%, rgba(255,255,255,.3) 50%, transparent 60% 100%), linear-gradient(115deg, #5996f9, #6ea0ff 45%, #a8c6ff); background-size: 220% 100%, 100% 100%; border: 0; box-shadow: 0 18px 44px -14px rgba(89,150,249,.95), 0 0 0 1px rgba(168,198,255,.35), inset 0 1px 0 rgba(255,255,255,.55); }
.dm:hover .btn.go { box-shadow: 0 22px 54px -12px rgba(89,150,249,1), 0 0 0 1px rgba(168,198,255,.6), inset 0 1px 0 rgba(255,255,255,.6); }
.pa-mk, .pc-fi { background: radial-gradient(circle at 30% 25%, #5996f9, #1e3a6e 55%, #071226); border-color: rgba(168,198,255,.6); }
.pa-strand .s2 { stroke-width: 3.6; } .pa-strand .s1 { opacity: .4; } .pa-strand .s0 { opacity: .16; }
.pv-wrap ol.pst li.now .sb { background: rgba(89,150,249,.25); }
.pc-chip { background: linear-gradient(120deg, rgba(30,58,110,.95), rgba(7,18,38,.9)); border-color: rgba(110,160,255,.45); }
.dm-l { color: #a8b7d4; }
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
/* A phone: the two cards stacked; the first card's preview, words and Start on the first screen, the second's showing. */
@media (max-width: 759px) {
  body:has(.screen.start.v4) main > h1 { font-size: 30px; }
  .start.v4 .lede { margin-bottom: 12px; }
  .pick { gap: 12px; }
  .dm { border-radius: 24px; }
  .pv-wrap { padding: 10px 10px 0; } .pv { height: clamp(200px, calc(100svh - 610px), 300px); border-radius: 18px; }
  .dm-body { grid-template-columns: minmax(0, 1fr); grid-template-areas: "n" "t" "l" "m" "go" "s"; padding: 10px 16px 16px; gap: 2px; }
  h2.dm-t { font-size: 26px; } .dm-l { font-size: 14px; margin-top: 2px; } .dm-meta { margin: 2px 0 10px; font-size: 11.5px; }
  .dm .btn.go { width: 100%; min-height: 52px; font-size: 16px; }
  .pv-wrap ol.pst { margin-top: 8px; gap: 6px; } .pv-wrap ol.pst li .sl { display: none; } .pv-wrap ol.pst li.now .sl { display: flex; } .pv-wrap ol.pst li { font-size: 11.5px; } .pv-wrap ol.pst li.now { grid-column: span 1; }
  .pv-wrap ol.pst { grid-template-columns: repeat(4, minmax(0, 1fr)); } .pv-wrap ol.pst li.now .sl { overflow: visible; }
  .pc-inv { left: 4%; right: 4%; top: 6%; padding: 12px; gap: 10px; grid-template-columns: 38px minmax(0, 1fr) auto; } .pc-fi { width: 38px; height: 38px; } .pc-iw > b { font-size: 14.5px; line-height: 1.25; } .pc-lines { margin-top: 8px; gap: 5px; } .pc-lines .l2, .pc-lines .l3 { display: none; } .pc-am { font-size: 17px; }
  .pc-iw > span:not(.pc-lines), .pc-lines { display: none; } .pc-inv { align-items: center; } .pc-am { font-size: 16px; }
  .pv-act { left: 4%; right: 4%; top: calc(6% + 78px); bottom: 4%; } ul.pa-checks { display: none; } .pc-read { flex-direction: column; gap: 6px; } .pc-chip { padding: 6px 12px; font-size: 12.5px; }
  .pc-rw { width: 104px; } .pc-face .i { width: 36px; height: 36px; } .pc-scan { gap: 4px; } .pc-ok { width: 54px; height: 54px; } .pc-hash i { width: 4px; height: 14px; } .pc-hash i:nth-child(n+25) { display: none; } .pc-st b { font-size: 16px; } .pc-chip { padding: 7px 12px; font-size: 13px; } .pc-read { gap: 6px; }
  .pc-no { inset: 4% 0; padding: 0 12px; } .pc-nx { width: 44px; height: 44px; } .pc-no b { font-size: 17px; } .pc-no small { font-size: 11.5px; }
  svg.pa-strand { top: 6%; height: 40%; } .pa-node { top: calc(6% + 4px); width: 90px; gap: 4px; } .pa-you { left: 2%; } .pa-shop { right: 2%; } .pa-mk { width: 48px; height: 48px; border-radius: 15px; } .pa-mk .i { width: 24px; height: 24px; } .pa-nl { font-size: 11px; }
  .pa-pass { top: 36%; min-width: 0; width: 86%; padding: 10px 12px; gap: 6px; } .pp-ls { gap: 8px; } .pp-l b { font-size: 13px; }
  ul.pa-checks { top: auto; bottom: 26%; right: 4%; gap: 3px; } ul.pa-checks li { font-size: 11.5px; }
  .pa-pk { font-size: 11.5px; padding: 5px 10px; } .pa-gate { top: 10%; height: 34%; } .pa-gl { font-size: 10px; left: 8px; padding: 4px 7px; }
  .pa-meter { left: 4%; right: 4%; bottom: 6%; gap: 8px; font-size: 11.5px; } .pa-v { min-width: 6.5em; }
  .pa-phone { right: calc(50% - 55px); bottom: 12%; width: 110px; height: 136px; border-radius: 22px; } .pa-ring { width: 44px; height: 44px; }
  .start.v4 ul.keys { margin-top: 16px; } .start.v4 .kv { font-size: 34px; } .start.v4 .kl { font-size: 10px; letter-spacing: .02em; } .start.v4 ul.keys a { padding: 8px 6px 2px; }
}
/* 13 Dec 2026 (Max: "a finance security layer"): the key numbers as an instrument's readout row: hairlines above and
   below, a tick scale on the top edge, mono labels in small caps, tabular figures; the cards' corners a little sharper;
   the offline line in amber, the colour of what is built, not live (src/ui/premium.ts TONES). */
.start.v4 ul.keys { position: relative; padding: 16px 0 12px; border-top: 1px solid rgba(124,196,255,.16); border-bottom: 1px solid rgba(124,196,255,.16); }
.start.v4 ul.keys::before { content: ""; position: absolute; left: 0; right: 0; top: -1px; height: 6px; pointer-events: none; opacity: .7;
  background: repeating-linear-gradient(90deg, rgba(124,196,255,.45) 0 1px, transparent 1px 12px), repeating-linear-gradient(90deg, rgba(168,198,255,.9) 0 1px, transparent 1px 120px); background-size: 100% 4px, 100% 6px; background-repeat: no-repeat; }
.start.v4 .kv { font-variant-numeric: tabular-nums; }
.start.v4 .kl { letter-spacing: .14em; }
.dm { border-radius: 20px; } .pv { border-radius: 14px; }
.screen.start p.fine { width: fit-content; max-width: 100%; margin-left: auto; margin-right: auto; padding: 4px 12px; border-radius: 4px; font: 500 11px/1.5 var(--mono, ui-monospace, monospace); letter-spacing: .08em; text-transform: uppercase;
  color: var(--built-ink, #fbbf5a); border: 1px solid color-mix(in srgb, var(--built, #f5a524) 40%, transparent); background: var(--built-soft, transparent); }
`;
