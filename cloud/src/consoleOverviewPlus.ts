// Purser Cloud's Overview, more to read (Max, 21 Nov: "too simple"): two more charts from the company's own records,
// each with its figures on hover, focus and touch like every chart here (consoleCharts.ts chartPoint). The site's wave
// no longer runs behind the console (26 Nov: a product, not a landing page).
//
//   Cash in and out, by week   the dashboard's own days (GET /v1/dashboard cash) summed by week, Monday to Sunday: in
//                              and out side by side; a week opens its transactions.
//   Paid out, by counterparty  the transactions register (GET /v1/transactions), every movement out summed by its
//                              counterparty in EUR (the register's own EUR equivalent), the six largest with their counts.
//
// Nothing is typed in: a company with no days or no payments out shows the chart's empty line. A per-agent activity line
// is left out on purpose: the records hold only a few payments and the newest five decisions per agent, too few points
// for a line that would read as a trend. The script goes into the console at __UI__ (cloud/src/console.ts), after
// consoleCharts.ts, and uses its el, sv, ic, t, cur, cents, toCents, dday, api, dcard, cardLink, chartPoint, svgX,
// svgAt, colMark, txWeek and chartEmpty.

import { SITE_ORIGIN } from "./siteHeader.js";
import { connectionsCatalogue } from "./connections.js";
import { globeScript } from "../../src/ui/globe.js";
import { netScript } from "../../src/ui/netGlobe.js";

/**
 * The stack shown round the Overview's globe (21 Nov, Max): ONLY the connections with a recorded run, each a green ping.
 * The ids are the catalogue's (cloud/src/connections.ts); the full name and the kind of run come from it, so a label is
 * never stronger than the catalogue's. A connection here without a recorded run (or a live label) throws at build.
 */
const STACK: readonly (readonly [id: string, label: string, name?: string])[] = [
  ["airwallex", "Airwallex"], ["alta", "Alta", "Alta (formerly Metal)"], ["visa-airi", "Visa · Airi"], ["claude", "Claude"],
  ["t0", "T:0"], ["moneybird", "Moneybird"], ["mcp", "Purser MCP", "Purser MCP server"],
];
export interface StackItem { id: string; label: string; name: string; run: "live" | "sandbox" | "testnet" }
export function overviewStack(): StackItem[] {
  const c = connectionsCatalogue("");
  const all = [...c.connections, ...c.money];
  return STACK.map(([id, label, name]) => {
    const x = all.find((y) => y.id === id);
    if (!x || !(x.record || x.kind === "live")) throw new Error(`overview stack: ${id} has no recorded run in the catalogue`);
    return { id, label, name: name ?? x.name.replace(/ \((API|outside ledger)\)$/, ""), run: x.kind === "live" ? "live" : x.kind === "testnet" ? "testnet" : "sandbox" };
  });
}

export const OVERVIEW_PLUS_JS = String.raw`
// --- The Overview's two more charts (cloud/src/consoleOverviewPlus.ts) -------------------------------------------------
const opMonday=(day)=>{const d=new Date(String(day).slice(0,10)+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);return d.toISOString().slice(0,10)};
function opWeeks(D,W){
  const per={};for(const d of D.cash||[]){const k=opMonday(d.day);const w=per[k]||(per[k]={week:k,in:0,out:0});w.in+=toCents(d.in);w.out+=toCents(d.out)}
  const ws=Object.values(per).sort((a,b)=>a.week.localeCompare(b.week));
  if(!ws.length)return chartEmpty(t('cs.op.sup_none'));
  const H=210,l=10,b=26,tp=20,max=Math.max(1,...ws.map((w)=>Math.max(w.in,w.out))),step=(W-l*2)/ws.length,bw=Math.max(6,Math.min(24,step*0.3));
  const g=sv('svg',{viewBox:'0 0 '+W+' '+H,width:W,height:H,class:'chart flows opweeks',role:'img','aria-label':t('cs.op.weeks_title')});
  const h=(n)=>n/max*(H-tp-b);
  ws.forEach((w,k)=>{const cx=l+step*k+step/2;const col=sv('g',{class:'col'},[sv('rect',{x:l+step*k,y:0,width:step,height:H-b,class:'hit'})]);
    col.append(sv('rect',{x:cx-bw-2,y:H-b-Math.max(1,h(w.in)),width:bw,height:Math.max(1,h(w.in)),rx:3,class:'b fin'}),sv('rect',{x:cx+2,y:H-b-Math.max(1,h(w.out)),width:bw,height:Math.max(1,h(w.out)),rx:3,class:'b fout'}),
      sv('text',{x:cx,y:H-8,class:'ax','text-anchor':'middle'},[document.createTextNode(dday(w.week))]));
    g.append(col)});
  chartPoint({root:g,n:ws.length,start:ws.length-1,at:(cx)=>Math.max(0,Math.min(ws.length-1,Math.floor((svgX(g,W,cx)-l)/step))),
    anchor:(i)=>svgAt(g,W,H,l+step*i+step/2,H-b-Math.max(h(ws[i].in),h(ws[i].out))),mark:(i)=>colMark(g,i),
    tip:(i)=>{const w=ws[i],c=cur(D.currency)+' ';return {h:t('cs.op.week_of',{day:dday(w.week)}),rows:[{k:'fin',l:t('cs.op.in'),v:c+cents(w.in)},{k:'fout',l:t('cs.op.out'),v:c+cents(w.out)},{l:t('cs.op.net'),v:(w.in-w.out<0?'−':'')+c+cents(Math.abs(w.in-w.out))}]}},
    href:(i)=>txWeek(ws[i].week)});
  return el('div','',[el('div','cv',[g]),el('ul','klegend',[el('li','',[el('i','fin'),t('cs.op.in')]),el('li','',[el('i','fout'),t('cs.op.out')])])])}
// Paid out, by counterparty: drawn once the register answers; its own empty line without payments out.
function opSuppliers(){
  const box=el('div','opsup',[el('div','chskel',[el('i','')])]);
  api('/v1/transactions?limit=500').then((r)=>{
    const per={};for(const x of (r&&r.items)||[]){if(x.direction!=='out'||!x.moved)continue;const k=x.counterparty||x.description||'—';const p=per[k]||(per[k]={k,c:0,n:0});p.c+=toCents(x.eur_equivalent||x.amount);p.n++}
    const top=Object.values(per).sort((a,b)=>b.c-a.c).slice(0,6);
    if(!top.length){box.replaceChildren(chartEmpty(t('cs.op.sup_none')));return}
    const max=Math.max(1,...top.map((s)=>s.c));
    box.replaceChildren(el('ul','sbars',top.map((s)=>{const f=el('span','sf');f.style.width=(s.c/max*100).toFixed(1)+'%';
      const a=el('a','opsrow m'+hue(s.k),[el('div','sl',[el('span','',[av(s.k),s.k]),el('b','num','EUR '+cents(s.c))]),el('span','strk',[f]),el('span','ss',s.n===1?t('cs.op.sup_1'):t('cs.op.sup_n',{n:s.n}))]);a.href='#/transactions';return el('li','',[a])})));
    requestAnimationFrame(()=>{const c=box.closest('.rise');if(c)c.classList.add('in')});
  }).catch(()=>box.replaceChildren(chartEmpty(t('cs.op.sup_none'))));
  return box}
// --- The Overview, laid out on twelve columns (Max, 21 Nov: "make purser cloud like this ... no dead zones, everything
// in a clean order"); 26 Nov, the console redesign (Max: "enterprise grade"): the page's own header (later that day, a
// small connected Earth in it for the demo company, and the purple glow back behind it), four
// figures (cash position, waiting for the CFO, paid this month, agent spend against limits), the approvals queue beside
// how to approve, the cash beside the agents, what happened beside the connected rails, the flow, then the two charts. Every figure is the
// records'; nothing here approves or pays: approval is the CFO's, on the phone, over the exact terms.
const OV_SITE=` + JSON.stringify(SITE_ORIGIN) + String.raw`;
// A figure's own series under it (26 Nov, colour: "a coloured area under each figure where a real series exists"): the
// line and its area to the bottom in the tile's hue (consoleColor.ts), stretched across the tile behind its words.
function ovSpark(vals,cls){
  if(!vals||vals.length<2)return null;const W=240,H=48,mn=Math.min(...vals),mx=Math.max(...vals),r=(mx-mn)||1,id='ovsg-'+String(cls||'x').replace(/\W/g,'');
  const pts=vals.map((v,i)=>(i/(vals.length-1)*W).toFixed(1)+','+(H-3-(v-mn)/r*(H-10)).toFixed(1));
  return sv('svg',{viewBox:'0 0 '+W+' '+H,width:W,height:H,preserveAspectRatio:'none',class:'ovspark '+(cls||''),'aria-hidden':'true'},[
    sv('defs',{},[sv('linearGradient',{id,x1:0,y1:0,x2:0,y2:1},[sv('stop',{offset:'0%','stop-opacity':.34}),sv('stop',{offset:'100%','stop-opacity':0})])]),
    sv('path',{d:'M0,'+H+' L'+pts.join(' L')+' L'+W+','+H+' Z',fill:'url(#'+id+')',class:'sa'}),sv('polyline',{points:pts.join(' '),fill:'none','vector-effect':'non-scaling-stroke'})])}
// The month's paid invoices, added up day by day from the first of the month to the day the figures stand at.
function ovPaidRun(pd,mo,now){const end=+new Date(now).toISOString().slice(8,10);if(!pd.length||end<2)return null;const out=[];let n=0;
  for(let d=1;d<=end;d++){const k=mo+'-'+String(d).padStart(2,'0');n=pd.filter((i)=>String(i.paid_at||'').slice(0,10)<=k).reduce((s,i)=>s+toCents(i.total),0);out.push(n)}return out}
function ovKpi(o){const s=o.sub?el('span','ovk-s'+(o.tone?' '+o.tone:''),o.sub):null;
  const a=el('a','card ovk rise '+o.k+(o.hot?' hot':'')+(o.spark?' sp':''),[el('div','ovk-top',[el('span','ovk-i',ic(o.icon)),el('span','ovk-l',o.label)]),el('div','ovk-b',[el('b','num ovk-v',o.value),o.meter||null,s]),o.spark||null]);a.href=o.href;return a}
// Passports and post-quantum, two figures side by side: the passports in force (not revoked, still valid) with the asks
// that wait for a Face ID, and how many of the company's protections are hybrid. Only what the routes answer.
function ovTrust(PS,AK,PQ,now){
  const ps=PS&&Array.isArray(PS.passports)?PS.passports:null,ak=AK&&Array.isArray(AK.asks)?AK.asks:null,c=PQ&&PQ.counts?PQ.counts:null;
  const tiles=[];
  if(ps){const live=ps.filter((p)=>!p.revoked_at&&!(p.mandate&&p.mandate.valid_until&&Date.parse(p.mandate.valid_until)<=now)).length;
    const wait=ak?ak.filter((a)=>a.status==='waiting'||a.status==='first_approved').length:null;
    tiles.push(ovKpi({icon:'key-round',label:t('cs.ov3.pass'),value:String(live),sub:wait===null?t('cs.ov3.pass_n',{n:ps.length}):wait===1?t('cs.ov3.asks_1'):t('cs.ov3.asks_n',{n:wait}),hot:!!wait,href:'#/passports',k:'k-acc'}))}
  if(c){const all=['hybrid','partial','classical','off','broken'].reduce((n,k)=>n+(Number(c[k])||0),0);
    tiles.push(ovKpi({icon:'lock',label:t('cs.ov3.pq'),value:t('cs.ov3.pq_v',{h:Number(c.hybrid)||0,n:all}),sub:t('cs.ov3.pq_s',{p:Number(c.partial)||0,c:Number(c.classical)||0}),href:'#/pq',k:'k-acc'}))}
  return tiles.length?el('div','ov-row ov-trust',tiles):null}
// Relative time against the demo world's own day (its records are dated in it), or now for a real company.
function ovAgo(at,now){const s=Math.max(0,(now-Date.parse(at))/1000);if(s<3600)return t('cs.ov2.ago_m',{n:Math.max(1,Math.round(s/60))});if(s<86400)return t('cs.ov2.ago_h',{n:Math.round(s/3600)});return t('cs.ov2.ago_d',{n:Math.round(s/86400)})}
// The connected rails (26 Nov, the console redesign): only what is connected with a recorded run (OV_STACK, from the
// connections catalogue, cloud/src/connections.ts), one row each, the product's own mark on a white tile, never
// recoloured (Visa and T:0 as text), its kind of run as the catalogue says it; nothing planned. Each says so to a
// screen reader; the four with a proof page on the site link to it.
const OV_STACK=nxOwn(` + JSON.stringify(overviewStack()) + String.raw`);
const OV_PROOF={airwallex:'/airwallex',alta:'/alta','visa-airi':'/visa',claude:'/claude'};
function ovRails(){
  const L=(k)=>{const x=typeof BRAND_LOGOS!=='undefined'&&BRAND_LOGOS[k];if(!x)return null;const i=el('img','');i.src=x.uri;i.alt='';i.decoding='async';return i};
  const MK={airwallex:()=>el('span','ovs-k wide',[L('airwallex')||el('b','','Airwallex')]),'visa-airi':()=>el('span','ovs-k visa',[el('b','','VISA')]),t0:()=>el('span','ovs-k txt',[el('b','','T:0')])};
  const item=(s)=>{const name=s.run==='live'?t('cs.ov2.stack_live',{name:s.name}):t('cs.ov2.stack_run',{name:s.name,run:s.run});
    const k=(MK[s.id]||(()=>el('span','ovs-k',[L(s.id)||el('b','',s.label.charAt(0))])))();
    const v=el('span','ovs-v',[k,el('b','ovs-l',s.label),el('span','ovs-run '+s.run,s.run==='live'?sw('live'):t('cs.ov2.'+s.run)),el('i','ovs-dot')]);v.setAttribute('aria-hidden','true');
    const h=OV_PROOF[s.id];const inner=h?Object.assign(el('a','',[v,el('span','vh',name)]),{href:OV_SITE+h,target:'_blank',rel:'noopener'}):el('span','',[v,el('span','vh',name)]);
    const li=el('li','ovs-m',[inner]);li.title=name;li.dataset.id=s.id;return li};
  const list=el('ul','ovs-ms',OV_STACK.map(item));list.setAttribute('aria-label',t('cs.ov2.globe'));
  return el('section','card dcard rise ov-par',[el('div','dh',[el('h2','',sw('rails_h')),el('p','',t('cs.ov2.stack_n',{n:OV_STACK.length})+' · '+t('cs.ov2.stack_k'))]),list])}
// The small "connected" picture in the header (26 Nov, Max: "the globe small like a small connected thing"): the sign-in's
// Earth (src/ui/globe.ts), small, the demo company in Amsterdam pulsing green, a thin curve from it to four of the
// connections above, each row with its dot in the run's colour (live green; sandbox or testnet amber, the console's
// colour for test money). Only for the demo company: its place is the repository's (the test world's payer address);
// a real company's place is not in the records, so it gets no pin. The states are OV_STACK's, nothing more.
const OV_NET=['airwallex','claude','visa-airi','alta'];
function ovNet(){
  const rows=OV_NET.map((id)=>OV_STACK.find((s)=>s.id===id)).filter(Boolean).map((s)=>{const run=s.run==='live'?sw('live'):t('cs.ov2.'+s.run);
    const li=el('li','ovn-r '+s.run,[el('i','ovn-d'),el('b','',s.label),el('span','ovn-k',run)]);li.title=s.run==='live'?t('cs.ov2.stack_live',{name:s.name}):t('cs.ov2.stack_run',{name:s.name,run:s.run});return li});
  const c=el('canvas','ovn-c');c.setAttribute('aria-hidden','true');
  const a=el('a','card ovn',[c,el('div','ovn-b',[el('div','ovn-h',[el('b','',[el('i','ovn-p'),sw('net_h')]),el('span','',sw('net_sub'))]),el('ul','',rows)])]);
  a.href='#/connections';a.title=sw('net_to');return a}
// 11 Dec (Max: "the Overview with architecture, flows, pings"): how a payment moves through Purser, drawn as a live map.
// Six stops (the agents, Purser's checks, the CFO's two locks, the execution guard, the rails, the ledger and its signed
// audit chain), each with a figure from this company's records where it has one; a ping runs the path the way a payment
// does, and a second, red one stops at the guard (one cent changed: refused). SVG made here, element by element; the
// pings are SMIL and absent under reduced motion.
function ovArch(N){
  // 11 Dec, round 3 (Max: "it feels like a cute hackathon"): a system map as an operations team reads one. Three zones
  // with their trust boundaries (untrusted input, Purser's control plane, the external rails), each stop a service card
  // (what it is, how it is built, its live figure, its state), curved wires with data flowing along them, and the ledger
  // with its signed audit chain as its own card, fed by the locks and the rails. Cards are buttons: a tap opens the
  // stop's panel. The wires are an SVG drawn from where the cards land; under reduced motion nothing flows.
  const NS='http://www.w3.org/2000/svg',mk=(tag,a,kids)=>{const e=document.createElementNS(NS,tag);for(const k in a)e.setAttribute(k,String(a[k]));for(const c of kids||[])e.append(c);return e};
  const S=[['agents','bot',N.decisions,'z-in'],['checks','shield-check',N.read,'z-cp'],['locks','scan-face',N.wait,'z-cp'],['guard','octagon-x',null,'z-cp'],['rails','landmark',N.paid,'z-out'],['ledger','file-check',N.paid,'z-cp']];
  const calm=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const panel=el('div','arch-panel');panel.hidden=true;
  const LINK={agents:'#/agents',checks:'#/invoices',locks:'#/invoices?f=waiting_cfo',guard:'#/security',rails:'#/transactions',ledger:'#/books'};
  const cards={};
  const open=(k,i,n)=>{for(const [kk,c] of Object.entries(cards)){c.classList.toggle('sel',kk===k);c.setAttribute('aria-expanded',String(kk===k))}
    const go=el('a','btn primary arch-go',[t('cs.arch.open.'+k),ic('chevron-right')]);go.href=LINK[k];
    const sec=k==='locks'?el('a','arch-sec',[ic('shield-check'),t('cs.arch.sec')]):null;if(sec)sec.href='#/security';
    panel.replaceChildren(el('div','arch-pi',[ic(S[i][1])]),el('div','arch-pb',[el('p','arch-pe',t('cs.arch.step',{n:i+1,of:S.length})),el('h3','',t('cs.arch.'+k)),el('p','',t('cs.arch.'+k+'_d')),
      n!==null&&n!==undefined?el('p','arch-pf',[el('b','num',String(n)),' ',t('cs.arch.'+k+'_n')]):null,el('div','arch-pa',[go,sec])]));
    panel.hidden=false;panel.classList.remove('in');requestAnimationFrame(()=>panel.classList.add('in'))};
  const card=([k,icn,n,z],i)=>{const b=el('button','arch-card '+z+(k==='guard'?' guard':'')+(k==='locks'?' locks':'')+(k==='ledger'?' ledger':''),[
      el('span','arch-ct',[el('span','arch-ci',ic(icn)),el('span','arch-cn',[el('b','',t('cs.arch.'+k)),el('span','arch-cs',t('cs.arch.'+k+'_s'))]),el('span','arch-dot',[el('i','')])]),
      n!==null&&n!==undefined?el('span','arch-cm',[el('b','num',String(n)),el('span','',t('cs.arch.'+k+'_n'))]):el('span','arch-cm',[el('b','',t('cs.arch.guard_m')),el('span','',t('cs.arch.guard_mn'))]),
      el('span','arch-tags',t('cs.arch.'+k+'_tags').split(' · ').map((w)=>el('span','arch-tag'+(/ML-DSA|PQ|hybrid|post-quantum/i.test(w)?' pq':''),w))),
      k==='ledger'?el('span','arch-hash mono',[el('span','',t('cs.arch.chain_s'))]):null]);
    b.type='button';b.dataset.k=k;b.setAttribute('aria-expanded','false');b.setAttribute('aria-label',t('cs.arch.'+k)+': '+t('cs.arch.'+k+'_d'));b.title=t('cs.arch.'+k+'_d');b.onclick=()=>open(k,i,n);cards[k]=b;return b};
  // Purser Security over the control plane: what watches it, each a chip that opens the command centre.
  const secBar=Object.assign(el('a','arch-secbar',[el('span','arch-sbl',[ic('shield-check'),t('cs.arch.sec_h')]),...t('cs.arch.sec_items').split(' · ').map((w)=>el('span','arch-sbi',[el('i',''),w]))]),{href:'#/security'});
  const zone=(cls,label,kids)=>el('div','arch-zone '+cls,[el('span','arch-zl',[el('i',''),label]),el('div','arch-zb',kids)]);
  const grid=el('div','arch-grid',[
    zone('z-in',t('cs.arch.z_in'),[card(S[0],0)]),
    zone('z-cp',t('cs.arch.z_cp'),[secBar,el('div','arch-row',[card(S[1],1),card(S[2],2),card(S[3],3)]),card(S[5],5)]),
    zone('z-out',t('cs.arch.z_out'),[card(S[4],4),el('span','arch-gl',t('cs.arch.globe'))])]);
  const wires=mk('svg',{class:'arch-wires','aria-hidden':'true'});
  // 11 Dec 2026 (the owner: the format of the site, everywhere): the network over a dotted Earth behind the map.
  const net=el('canvas','arch-net');net.setAttribute('aria-hidden','true');
  const stage=el('div','arch-stage2',[net,wires,grid]);requestAnimationFrame(()=>archNet());
  // The wires: agents→checks→locks→guard→rails, then rails→ledger and locks→ledger (the signed approval goes in the chain).
  const PAIRS=[['agents','checks','ok'],['checks','locks','ok'],['locks','guard','ok'],['guard','rails','ok']];
  const draw=()=>{const r0=stage.getBoundingClientRect();if(!r0.width)return;wires.setAttribute('viewBox','0 0 '+r0.width+' '+r0.height);wires.replaceChildren();
    const at=(k)=>{const r=cards[k].getBoundingClientRect();return {l:r.left-r0.left,r:r.right-r0.left,t:r.top-r0.top,b:r.bottom-r0.top,cx:(r.left+r.right)/2-r0.left,cy:(r.top+r.bottom)/2-r0.top}};
    for(const [f,to,kind] of PAIRS){const A=at(f),B=at(to);let d;
      // Straight runs with right angles, as a wiring diagram: across between stops, down into the ledger.
      // One straight run at the cards' header line; a single step only where two cards' tops differ.
      if(kind==='ok'){const x1=A.r,y1=A.t+34,x2=B.l,y2=B.t+34,xm=Math.round((x1+x2)/2);d=y1===y2?'M'+x1+' '+y1+' H'+x2:'M'+x1+' '+y1+' H'+xm+' V'+y2+' H'+x2}
      else{const x1=A.cx,y1=A.b,x2=kind==='back'?B.r-28:B.l+28+(A.cx-B.l>0?Math.min(A.cx-B.l-28,B.r-B.l-56):0),y2=B.t,ym=Math.round(y1+(y2-y1)/2);d='M'+x1+' '+y1+' V'+ym+' H'+x2+' V'+y2}
      wires.append(mk('path',{d,class:'aw-base '+kind}),mk('path',{d,class:'aw-flow '+kind+(calm?' still':'')}))}};
  const ro=new ResizeObserver(()=>draw());requestAnimationFrame(()=>{draw();ro.observe(stage)});
  const legend=el('ul','arch-leg',[['ok',t('cs.arch.leg_paid')],['bad',t('cs.arch.leg_refused')],['pq',t('cs.arch.leg_pq')]].map(([c,w])=>el('li','',[el('i','arch-k '+c),w])));
  return el('section','card dcard rise ov-arch',[el('div','dh',[el('h2','',t('cs.arch.h')),el('p','',t('cs.arch.sub2'))]),stage,panel,legend]);
}
function archNet(){` + netScript({ selector: ".ov-arch canvas.arch-net", placement: "stage", intensity: .85 }) + String.raw`}
function ovGlobe(){` + globeScript({ selector: "a.ovn canvas.ovn-c", avoid: ".ovn-b", maxR: 52, places: [[4.9, 52.37, "", true]], view: [-6, 34, 12], links: ".ovn-d", labels: false }) + String.raw`}
async function overviewNext(){
  title(t('cs.nav.overview'));
  const soft=(p)=>api(p).catch((e)=>{if(e instanceof Expired)throw e;return null});
  const [m,all,D,BK,AG,PS,AK,PQ]=await Promise.all([me(),api('/v1/invoices?limit=200'),soft('/v1/dashboard'),soft('/v1/books/bookings'),soft('/v1/agents'),soft('/v1/agents/passports'),soft('/v1/agents/asks'),soft('/v1/pq')]);shell();
  const items=all.items||[],C=(D&&D.currency)||'EUR',now=m.demo&&m.demo.as_of?Date.parse(m.demo.as_of):Date.now();
  const wait=items.filter((i)=>i.status==='waiting_cfo'),todo=items.filter((i)=>['ready','needs_review','needs_vendor'].includes(i.status));
  const open=items.filter((i)=>!['paid','rejected','blocked'].includes(i.status));
  const sumOf=(xs)=>xs.reduce((n,i)=>n+toCents(i.total),0);
  // The header: the page's name, the company and the day its figures stand at (the demo's own end, else today).
  // On a phone the work comes first (site audit, 2 Dec: the globe filled the first screen): the connected-rails card,
  // its globe, goes below the invoices to act on and the figures; wider, it stays beside the header.
  const phone=matchMedia('(max-width: 640px)').matches,net=m.demo?ovNet():null;
  const hero=head(t('cs.nav.overview'),sw('as_of',{name:m.tenant.name||'',day:dday(new Date(now).toISOString())}),net&&!phone?[net]:null);hero.classList.add('ov-head');
  // Four figures, each from the records; a change or a meter only where the records hold what it compares with.
  // The cash position: the books' opening balance plus what moved since (GET /v1/dashboard money.cash, each day's balance),
  // the ledger's bank when every movement is booked, as Books and Cash & FX show it.
  const days=(D&&D.cash)||[],nets=days.map((d)=>toCents(d.balance!==undefined?d.balance:d.net)),last=nets[nets.length-1],prev=nets.length>7?nets[nets.length-8]:null;
  const opening=D&&D.money&&D.money.opening?toCents(D.money.opening):0,cashNow=D&&D.money?toCents(D.money.cash!==undefined?D.money.cash:D.money.net):0;
  const delta=prev!==null&&prev!==0?(last-prev)/Math.abs(prev)*100:null;
  const sup=new Set(open.map((i)=>i.vendor)).size,dups=(D&&D.invoices&&D.invoices.duplicates_stopped)||0;
  // Paid this month: the invoices paid in the month the figures stand at, beside the month before.
  const mo=new Date(now).toISOString().slice(0,7),pm=new Date(Date.UTC(+mo.slice(0,4),+mo.slice(5,7)-2,15)).toISOString().slice(0,7);
  const paidIn=(k)=>items.filter((i)=>i.status==='paid'&&String(i.paid_at||'').slice(0,7)===k),pd=paidIn(mo),pp=paidIn(pm);
  const C0=(pd[0]||pp[0]||{}).currency||C;
  // The agents' cards: what each spent this month against its monthly limit, in the cards' currency.
  const cards=((AG&&AG.agents)||[]).map((a)=>a.card).filter((c)=>c&&c.per_month&&c.spent_month!==null&&c.spent_month!==undefined);
  const cc=cards.filter((c)=>c.currency===(cards[0]||{}).currency),sp=cc.reduce((n,c)=>n+toCents(c.spent_month),0),capc=cc.reduce((n,c)=>n+toCents(c.per_month),0);
  // One meter, a part per agent in the agent's own colour (consoleColor.ts), each part what that card spent of all the limits.
  const bar=(v,max)=>{const b=el('span','as-bar ovk-m ovk-st'+(v>=max?' full':''));for(const a of (AG.agents||[]).filter((a)=>cc.includes(a.card))){const f=el('span','g'+passHue(a));f.style.width=(max>0?Math.min(100,toCents(a.card.spent_month)/max*100):0).toFixed(1)+'%';f.title=a.name+': '+cur(a.card.currency)+' '+cents(toCents(a.card.spent_month));b.append(f)}return b};
  const kpis=el('div','ov-row ov-k',[
    D&&D.money?ovKpi({icon:'wallet',label:sw('k_cash')+(m.demo?' · '+t('cs.ov2.demo_books'):''),value:cur(C)+' '+cents(cashNow),sub:opening&&D.since?t('cs.dash.cash_pos_sub',{amt:cur(C)+' '+cents(opening),date:dday(D.since)}):delta!==null?(delta>=0?'+':'−')+Math.abs(delta).toFixed(1)+'% '+t('cs.ov2.vs7'):D.since?t('cs.dash.net_sub',{date:dday(D.since)}):t('cs.dash.net_none'),tone:delta===null?'':delta>=0?'pos':'neg',spark:ovSpark(nets.slice(-30),'pos'),href:'#/transactions',k:'k-sky'}):null,
    ovKpi({icon:'scan-face',label:sw('k_wait'),value:String(wait.length),sub:wait.length?cur(wait[0].currency)+' '+cents(sumOf(wait)):t('cs.ov.nothing_waits'),hot:wait.length>0,href:'#/invoices?f=waiting_cfo',k:'k-vio'}),
    ovKpi({icon:'circle-check',label:sw('k_paid'),value:cur(C0)+' '+cents(sumOf(pd)),spark:ovSpark(ovPaidRun(pd,mo,now),'paid'),sub:sw('k_paid_sub',{n:pd.length,prev:cur(C0)+' '+cents(sumOf(pp)),month:MONTHS[+pm.slice(5,7)-1]}),href:'#/invoices?f=paid',k:'k-ok'}),
    ovKpi({icon:'bot',label:sw('k_spend'),value:cc.length?cur(cc[0].currency)+' '+cents(sp):'—',sub:cc.length?sw('k_spend_sub',{cap:cur(cc[0].currency)+' '+cents(capc),n:cc.length}):sw('k_spend_none'),meter:cc.length?bar(sp,capc):null,href:'#/agents',k:'k-ind'})].filter(Boolean));
  // 12 Dec 2026 (the owner: "add the new goodies and the PQC"): the agents' passports and their asks, and the company's
  // post-quantum state, each a figure from its own route (GET /v1/agents/passports, /v1/agents/asks, /v1/pq) and a link
  // to its page; a route that does not answer leaves its figure out, nothing is filled in.
  const trust=ovTrust(PS,AK,PQ,now);
  // What waits for you, and how it is approved: on the phone, never here.
  const st=(i)=>i.status==='waiting_cfo'?['hot',t('cs.ov2.st_cfo')]:i.status==='needs_vendor'?['warn',t('cs.ov2.st_vendor')]:i.status==='needs_review'?['warn',t('cs.ov2.st_review')]:['ok',t('cs.ov2.st_ready')];
  const chk=(ok,label)=>el('span','ovc '+(ok?'ok':'warn'),[ic(ok?'circle-check':'triangle-alert'),label]);
  const rows=[...wait,...todo].slice(0,5).map((i)=>{const s=st(i);const r=el('a','ov-tr',[el('span','ov-sup',[av(i.vendor),el('span','',[el('b','',i.vendor||''),el('small','mono',i.invoice_no||i.id)])]),el('span','ov-amt',[el('b','num',ma(i.currency,i.total)),i.due_date?el('small','ov-due',t('cs.ov2.t_due')+' '+dday(i.due_date)):null]),
      el('span','ov-chks',[chk(!!i.read_by,t('cs.ov2.c_read')),chk(!(i.findings||[]).length,t('cs.ov2.c_policy')),chk(i.status!=='waiting_cfo',i.status==='waiting_cfo'?t('cs.ov2.c_over'):t('cs.ov2.c_limits'))]),el('span','ov-st '+s[0],s[1])]);r.href='#/invoices/'+encodeURIComponent(i.id);return r});
  const table=cardLink(el('section','card dcard rise ov-inv',[el('div','dh',[el('h2','',[t('cs.ov2.wait_h'),wait.length+todo.length?el('span','ov-n',String(wait.length+todo.length)):null]),el('p','',t('cs.ov2.wait_sub',{n:wait.length}))]),
    rows.length?el('div','ov-tbl',[el('div','ov-th',[el('span','',t('cs.ov2.t_sup')),el('span','',t('cs.ov2.t_amt')),el('span','',t('cs.ov2.t_chk')),el('span','',t('cs.ov2.t_st'))]),...rows]):chartEmpty(t('cs.ov.nothing_waits')),open.length?Object.assign(el('a','ov-tfoot',[el('span','',t('cs.ov.payables')),el('b','num',cur(open[0].currency)+' '+cents(sumOf(open))),el('span','',t('cs.ov2.n_inv_sup',{n:open.length,s:sup})),ic('chevron-right')]),{href:'#/invoices?f=open'}):null]),'#/invoices',t('cs.ov2.all_inv'));
  const go=el('a','btn primary ov-go',[ic('scan-face'),t('cs.next.faceid_go')]);go.href=wait[0]?'#/invoices/'+encodeURIComponent(wait[0].id):'#/invoices?f=waiting_cfo';
  const approve=el('section','card dcard rise ov-appr',[el('div','ov-ah',[el('span','ov-ai',ic('scan-face')),el('div','',[el('h2','',t('cs.ov2.appr_h')),el('p','',t('cs.ov2.appr_sub'))])]),wait[0]?Object.assign(el('a','ov-aw',[el('span','ov-awl',[ic('clock'),t('status.waiting_cfo')]),el('span','ov-awi',[el('b','',wait[0].vendor||''),el('b','num',ma(wait[0].currency,wait[0].total))]),el('small','mono',wait[0].invoice_no||wait[0].id)]),{href:'#/invoices/'+encodeURIComponent(wait[0].id)}):null,go,el('p','fine',t('cs.ov2.appr_fine'))]);
  // The flow beside the cash, with 7, 30 or 90 days; the whole plot answers on hover.
  const wide=innerWidth>=1280,full=view().clientWidth||960,cw=Math.round(wide?full*7/12-60:full-40);
  const cv=el('div','cv'),seg=el('div','ov-seg');let span=30;
  const draw=()=>{const n=Math.min(span,days.length);cv.replaceChildren(D&&days.length?cashChart(Object.assign({},D,{cash:days.slice(-n)}),cw):chartEmpty(t('cs.dash.net_none')));[...seg.children].forEach((b)=>b.classList.toggle('on',+b.dataset.d===span))};
  [7,30,90].forEach((d)=>{const b=el('button','ov-sb',d+'D');b.type='button';b.dataset.d=String(d);b.onclick=()=>{span=d;draw()};seg.append(b)});draw();
  const cash=el('section','card dcard rise ov-cash',[el('div','dh withseg',[el('div','',[el('h2','',t('cs.dash.cash_title')),el('p','',D&&D.since?t('cs.ov2.cash_sub',{cur:cur(C),date:dday(D.since)}):t('cs.dash.net_none'))]),seg]),cv]);
  const flow=payFlow(items,(BK&&BK.bookings)||{},dups,C);
  // What happened, newest first, in the records' words; each row opens the invoice it names, or the agents' decisions.
  const feedHref=(f)=>{const i=items.find((x)=>(x.invoice_no&&f.text.includes(x.invoice_no))||f.text.includes(x.id));return i?'#/invoices/'+encodeURIComponent(i.id):'#/agents'};
  const feed=((D&&D.feed)||[]).slice(0,5);
  const act=cardLink(el('section','card dcard rise ov-act',[el('div','dh',[el('h2','',t('cs.ov2.act_h'))]),feed.length?el('ul','ov-feed',feed.map((f)=>el('li','f-'+f.tone,Object.assign(el('a','',[el('span','ov-fi',ic(f.tone==='ok'?'circle-check':f.tone==='bad'?'octagon-x':f.tone==='wait'?'scan-face':'circle-dot')),el('span','ov-ft',[el('b','',f.who),el('span','',f.text)]),el('time','',ovAgo(f.at,now))]),{href:feedHref(f)})))):chartEmpty(t('cs.agents.no_decisions'))]),'#/agents',sw('to_agents'));
  // The agents at work: each one's spend against its card's limit and its newest decision (consoleShell.ts agentStrip).
  const ags=agentStrip(AG&&AG.agents);
  const agents=cardLink(el('section','card dcard rise ov-ag',[el('div','dh',[el('h2','',sw('ag_h')),el('p','',sw('ag_sub'))]),ags||chartEmpty(t('cs.agents.no_decisions'))]),'#/agents',sw('to_agents'));
  // The sidebar's count of open invoices, from the same records (a mark in CSS: the menu's words stay the page names).
  {const a=document.querySelector('#tabs a[data-tab=invoices]');if(a){if(open.length)a.dataset.n=String(open.length);else delete a.dataset.n}}
  // A company with nothing in it yet: its first steps right under the header (cloud/src/consoleUi.ts startCard).
  const first=!items.length&&!m.demo&&typeof startCard==='function'?startCard(m):null;
  // 11 Dec (Max: "widgets you arrange yourself, as Apple does; show more of what someone looks at"): each row of the
  // Overview is a widget (wgDefs below) the person shows, hides and orders; unarranged, the ones they open most rise.
  const more=D&&days.length?el('div','ov-row ov-r66 ov-more',[cardLink(dcard('opw',t('cs.op.weeks_title'),t('cs.op.weeks_sub',{cur:cur(C),date:dday(D.since)}),opWeeks(D,Math.round(wide?full/2-60:full-40))),'#/transactions',sw('to_tx')),cardLink(dcard('ops',t('cs.op.sup_title'),t('cs.op.sup_sub'),opSuppliers()),'#/transactions',sw('to_tx'))]):null;
  const W=[['work',el('div','ov-row ov-r84',[table,approve])],['figures',kpis],['trust',trust],['arch',ovArch({read:items.filter((i)=>i.read_by).length,all:items.length,wait:wait.length,paid:items.filter((i)=>i.status==='paid').length,decisions:(D&&D.agents&&D.agents.decisions)||((AG&&AG.agents)||[]).reduce((n,a)=>n+(a.decisions||[]).length,0)})],['money',el('div','ov-row ov-r75',[cash,agents])],['activity',el('div','ov-row ov-r75',[act,ovRails()])],['flow',el('div','ov-row',[flow])],['more',more]].filter((w)=>w[1]);
  const dash=el('div','dash ov2',[hero,first]);
  // On a phone the work comes first, the figures next, then the rails' globe card, then the rest (site audit, 2 Dec).
  // A phone keeps the same hidden widgets as the laptop (11 Dec 2026: the invoices' flow starts hidden everywhere).
  if(phone){const off=wgState(m).hidden;dash.append(W[0][1],W[1][1],...(net?[net]:[]),...W.slice(2).filter((w)=>!off.includes(w[0])).map((w)=>w[1]))}
  else wgMount(dash,m,W);
  view().replaceChildren(dash,awlOverview());if(m.demo)ovGlobe();
  requestAnimationFrame(()=>{for(const n of view().querySelectorAll('.rise'))n.classList.add('in')});
}

// --- Widgets and what this person uses (11 Dec) ---------------------------------------------------------------------
// The Overview's rows as widgets the person arranges: shown or hidden, in their order. Untouched, the widgets they open
// most move up ("Arranged for you"). The pages they open most appear as quick links under the header. All of it is kept
// in this browser only (localStorage, per company and person): nothing of it is sent to Purser or anyone; Reset forgets
// it. A key with no person (an API key's session) arranges nothing.
const WG_IDS=['work','figures','trust','arch','money','activity','flow','more'];
function wgKey(m){const who=m&&m.user&&m.user.id?m.user.id:null;return who&&m.tenant?'purser.cloud.wg.'+m.tenant.id+'.'+who:null}
function wgRead(k){if(!k)return null;try{const v=JSON.parse(localStorage.getItem(k)||'null');return v&&typeof v==='object'?v:null}catch(e){return null}}
function wgWrite(k,v){if(!k)return;try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}
function wgState(m){const v=wgRead(wgKey(m))||{};const ok=(a)=>Array.isArray(a)?a.filter((x)=>WG_IDS.includes(x)):null;
  const uses={};if(v.uses&&typeof v.uses==='object')for(const k of Object.keys(v.uses).slice(0,60))if(/^[wp]:[a-z/-]{1,38}$/.test(k)&&Number.isFinite(v.uses[k]))uses[k]=Math.min(1e6,Math.max(0,v.uses[k]));
  const size={};if(v.size&&typeof v.size==='object')for(const id of WG_IDS)if(['s','m','l'].includes(v.size[id]))size[id]=v.size[id];
  // 11 Dec 2026 (the owner: "Purser Cloud now shows how money moves twice"): the invoices' flow starts hidden (the map
  // above says it); Edit widgets shows it again.
  return {order:ok(v.order),hidden:ok(v.hidden)||['flow'],uses,size}}
// One use of a widget or a page, counted on this device; older uses weigh less (each new day halves what came before).
function wgUse(m,what){const k=wgKey(m);if(!k||!/^[wp]:[a-z/-]{1,38}$/.test(what))return;const s=wgState(m);const day=Math.floor(Date.now()/864e5);const v=wgRead(k)||{};
  if(v.day!==undefined&&v.day!==day){const f=Math.pow(.5,Math.min(30,day-v.day));for(const x of Object.keys(s.uses))s.uses[x]=Math.round(s.uses[x]*f*100)/100}
  s.uses[what]=(s.uses[what]||0)+1;wgWrite(k,Object.assign(v,{uses:s.uses,day}))}
function wgOrder(s){if(s.order)return [...s.order,...WG_IDS.filter((x)=>!s.order.includes(x))];
  // Arranged for you: what the person opens most first; the work to act on never below the second place.
  const by=[...WG_IDS].sort((a,b)=>(s.uses['w:'+b]||0)-(s.uses['w:'+a]||0)||WG_IDS.indexOf(a)-WG_IDS.indexOf(b));
  const w=by.indexOf('work');if(w>1){by.splice(w,1);by.splice(1,0,'work')}return by}
function wgMount(dash,m,W){
  const k=wgKey(m),map=new Map(W);let s=wgState(m);
  const bar=el('div','wg-bar');const box=el('div','wg-box');
  const freq=()=>{const pages=Object.entries(s.uses).filter(([x])=>x.startsWith('p:')&&x!=='p:/overview').sort((a,b)=>b[1]-a[1]).slice(0,4).map(([x])=>x.slice(2));
    // Every page of the menu, named as the menu names it (consoleShell.ts tabName; 12 Dec 2026: the chips asked for keys
    // that are not in the catalogue and showed "cs.nav.invoices").
    const links=pages.map((p)=>p.slice(1)).filter((k)=>Object.prototype.hasOwnProperty.call(TAB_KEY,k)).map((k)=>{const a=el('a','wg-chip',[ic(TAB_IC[k]||'arrow-up-right'),tabName(k)]);a.href='#/'+k;return a});
    return links.length?el('div','wg-freq',[el('span','wg-fl',[ic('sparkles'),t('cs.wg.for_you')]),...links]):null};
  const draw=(editing)=>{
    const order=wgOrder(s);
    const tiles=order.filter((id)=>map.has(id)&&(editing||!s.hidden.includes(id))).map((id)=>{const n=map.get(id);n.dataset.w=id;n.dataset.size=s.size[id]||'m';n.classList.add('wg');n.classList.toggle('wg-off',s.hidden.includes(id));
      if(!editing)return n;
      const i=order.indexOf(id);const up=btn('','wg-mv wg-up','chevron-down'),dn=btn('','wg-mv','chevron-down'),tg=btn(s.hidden.includes(id)?t('cs.wg.show'):t('cs.wg.hide'),'wg-tg',s.hidden.includes(id)?'circle-check':'circle-minus');
      up.setAttribute('aria-label',t('cs.wg.up',{w:t('cs.wg.n.'+id)}));dn.setAttribute('aria-label',t('cs.wg.down',{w:t('cs.wg.n.'+id)}));up.disabled=i===0;dn.disabled=i===order.length-1;
      const move=(d)=>{const o=wgOrder(s);const j=o.indexOf(id);o.splice(j,1);o.splice(j+d,0,id);s.order=o;save();redraw(true)};
      up.onclick=()=>move(-1);dn.onclick=()=>move(1);
      tg.onclick=()=>{s.hidden=s.hidden.includes(id)?s.hidden.filter((x)=>x!==id):[...s.hidden,id];if(!s.order)s.order=wgOrder(s);save();redraw(true)};
      // S, M or L, as a widget's size on a phone's home screen: S the figures only, L the page's width.
      const sz=el('span','wg-size',['s','m','l'].map((z)=>{const b=el('button','',z.toUpperCase());b.type='button';b.setAttribute('aria-pressed',String((s.size[id]||'m')===z));b.setAttribute('aria-label',t('cs.wg.size',{w:t('cs.wg.n.'+id),z:t('cs.wg.z.'+z)}));b.onclick=()=>{s.size=Object.assign({},s.size,{[id]:z});save();redraw(true)};return b}));sz.setAttribute('role','group');
      return el('div','wg-edit',[el('div','wg-eh',[el('b','',t('cs.wg.n.'+id)),el('span','wg-acts',[sz,up,dn,tg])]),n])});
    box.replaceChildren(...tiles);
    const auto=!s.order;
    const edit=btn(editing?t('cs.wg.done'):t('cs.wg.edit'),editing?'primary wg-ed':'quiet wg-ed',editing?'check':'layout-dashboard');edit.onclick=()=>redraw(!editing);
    const reset=btn(t('cs.wg.reset'),'linkbtn','arrow-left');reset.onclick=()=>{s={order:null,hidden:[],uses:{},size:{}};wgWrite(k,{});redraw(false)};
    bar.replaceChildren(el('span','wg-note',[ic(auto?'sparkles':'layout-dashboard'),auto?t('cs.wg.auto'):t('cs.wg.yours')]),edit,...(editing?[reset]:[]));
    dash.classList.toggle('wg-editing',editing);
    const f=freq();const old=dash.querySelector('.wg-freq');if(old)old.remove();if(f&&!editing)bar.after(f)};
  const save=()=>wgWrite(k,Object.assign(wgRead(k)||{},{order:s.order,hidden:s.hidden,size:s.size}));
  const redraw=(e)=>{if(document.startViewTransition&&!matchMedia('(prefers-reduced-motion: reduce)').matches)document.startViewTransition(()=>draw(e));else draw(e)};
  if(!k){dash.append(...W.map((w)=>w[1]));return}
  dash.append(bar,box);draw(false);
  // What the person opens on the Overview counts for that widget (a link or button inside it, never a scroll).
  box.addEventListener('click',(e)=>{const w=e.target.closest&&e.target.closest('[data-w]');if(w&&e.target.closest('a,button')&&!dash.classList.contains('wg-editing'))wgUse(m,'w:'+w.dataset.w)});
}

`;

export const OVERVIEW_PLUS_CSS = `
/* 11 Dec, round 3: the system map (ovArch). Zones with dashed trust boundaries, service cards on a deep stage, curved
   wires with data flowing; the ledger card carries the audit chain's signatures. */
.ov-arch { overflow: hidden; }
.arch-stage2 { position: relative; margin: 12px 0 4px; padding: 18px; border-radius: 20px; background:
  radial-gradient(80% 120% at 0% 0%, rgba(91, 140, 255, .22), transparent 55%), radial-gradient(70% 100% at 100% 100%, rgba(52, 211, 153, .14), transparent 55%), linear-gradient(160deg, #0a1028, #0e1736 55%, #0b1430);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, .06), 0 30px 70px -40px rgba(10, 20, 60, .8); color: #e8eeff; }
.arch-wires { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 1; overflow: visible; }
.aw-base { fill: none; stroke: rgba(143, 180, 255, .22); stroke-width: 2; }
.aw-flow { fill: none; stroke: #8fb4ff; stroke-width: 2.5; stroke-linecap: round; stroke-dasharray: 2 14; animation: aw-run 1.2s linear infinite; filter: drop-shadow(0 0 4px rgba(143, 180, 255, .9)); }
.aw-flow.back { stroke: #34d399; filter: drop-shadow(0 0 4px rgba(52, 211, 153, .9)); }
.aw-flow.pq { stroke: #a78bfa; stroke-dasharray: 2 10; filter: drop-shadow(0 0 4px rgba(167, 139, 250, .9)); }
.aw-flow.still { animation: none; }
@keyframes aw-run { to { stroke-dashoffset: -32; } }
.arch-grid { position: relative; display: grid; grid-template-columns: minmax(150px, 1fr) minmax(0, 3.4fr) minmax(150px, 1fr); gap: 16px; align-items: stretch; }
.arch-zone { position: relative; display: grid; align-content: start; gap: 10px; padding: 30px 12px 12px; border-radius: 16px; border: 1px dashed rgba(143, 180, 255, .28); background: rgba(255, 255, 255, .02); }
.arch-zone.z-in { border-color: rgba(251, 191, 36, .35); } .arch-zone.z-out { border-color: rgba(52, 211, 153, .35); }
.arch-zl { position: absolute; top: 9px; left: 12px; display: inline-flex; align-items: center; gap: 6px; font: 700 10.5px/1 Inter, system-ui, sans-serif; letter-spacing: .1em; text-transform: uppercase; color: #8ea3d6; }
.arch-zl i { width: 6px; height: 6px; border-radius: 50%; background: #8fb4ff; } .z-in > .arch-zl i { background: #fbbf24; } .z-out > .arch-zl i { background: #34d399; }
.arch-zb { display: grid; gap: 16px; align-content: start; }
.arch-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
.arch-card { position: relative; z-index: 2; display: grid; gap: 10px; text-align: left; padding: 12px; border-radius: 14px; border: 1px solid rgba(143, 180, 255, .22); background: linear-gradient(180deg, rgba(25, 38, 92, .92), rgba(15, 24, 62, .92)); color: inherit; font: inherit; cursor: pointer; box-shadow: inset 0 1px 0 rgba(255, 255, 255, .06), 0 10px 24px -14px rgba(0, 0, 0, .7); transition: transform .2s cubic-bezier(.2,.7,.2,1), border-color .2s ease, box-shadow .2s ease; }
.arch-card:hover, .arch-card:focus-visible, .arch-card.sel { transform: translateY(-2px); border-color: rgba(143, 180, 255, .7); box-shadow: inset 0 1px 0 rgba(255, 255, 255, .08), 0 0 0 1px rgba(143, 180, 255, .35), 0 18px 40px -16px rgba(93, 140, 255, .7); outline: none; }
.arch-card.guard { border-color: rgba(248, 113, 113, .35); } .arch-card.guard:hover, .arch-card.guard.sel { border-color: rgba(248, 113, 113, .8); box-shadow: 0 0 0 1px rgba(248, 113, 113, .35), 0 18px 40px -16px rgba(248, 113, 113, .6); }
.arch-card.locks { border-color: rgba(167, 139, 250, .45); }
.arch-ct { display: grid; grid-template-columns: 34px minmax(0, 1fr) auto; gap: 10px; align-items: center; }
.arch-ci { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 10px; background: linear-gradient(135deg, rgba(122, 167, 255, .35), rgba(61, 111, 230, .25)); color: #dbe6ff; }
.arch-card.guard .arch-ci { background: linear-gradient(135deg, rgba(248, 113, 113, .35), rgba(185, 28, 28, .25)); color: #fecaca; }
.arch-card.locks .arch-ci { background: linear-gradient(135deg, rgba(167, 139, 250, .4), rgba(109, 40, 217, .25)); color: #ede9fe; }
.arch-ci .ic svg { width: 18px; height: 18px; }
.arch-cn { display: grid; min-width: 0; } .arch-cn b { font-size: 13.5px; color: #f1f5ff; } .arch-cs { font: 500 11px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace; color: #8ea3d6; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.arch-dot i { display: block; width: 8px; height: 8px; border-radius: 50%; background: #34d399; box-shadow: 0 0 0 3px rgba(52, 211, 153, .2); animation: aw-pulse 2.4s ease-in-out infinite; }
@keyframes aw-pulse { 50% { box-shadow: 0 0 0 6px rgba(52, 211, 153, 0); } }
.arch-cm { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 7px; } .arch-cm b { font-size: 20px; letter-spacing: -.03em; color: #fff; } .arch-cm span { font-size: 12px; color: #a9b8e3; }
.arch-hash { display: block; overflow: hidden; white-space: nowrap; font-size: 11px; color: #c4b5fd; padding: 7px 10px; border-radius: 8px; background: rgba(167, 139, 250, .1); border: 1px solid rgba(167, 139, 250, .25); }
.arch-hash span { display: inline-block; padding-left: 100%; animation: aw-tick 16s linear infinite; }
@keyframes aw-tick { to { transform: translateX(-100%); } }
.arch-panel { display: grid; grid-template-columns: 48px minmax(0, 1fr); gap: 14px; margin-top: 12px; padding: 16px 18px; border-radius: 16px; border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--border)); background: linear-gradient(135deg, color-mix(in srgb, var(--accent) 7%, var(--surface)), var(--surface)); opacity: 0; transform: translateY(-6px); transition: opacity .25s ease, transform .25s cubic-bezier(.2,.7,.2,1); }
.arch-panel.in { opacity: 1; transform: none; }
.arch-pi { display: grid; place-items: center; width: 48px; height: 48px; border-radius: 14px; background: linear-gradient(135deg, #3d6fe6, #7aa7ff); color: #fff; }
.arch-pb h3 { margin: 0 0 4px; font-size: 17px; } .arch-pb p { margin: 0 0 8px; color: var(--muted); font-size: 14px; line-height: 1.5; }
.arch-pe { font-size: 11.5px !important; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--accent) !important; margin: 0 0 2px !important; }
.arch-pf b { font-size: 22px; color: var(--text); letter-spacing: -.02em; }
.arch-pa { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.arch-sec { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; font-size: 14px; }
.arch-leg { display: flex; flex-wrap: wrap; gap: 6px 18px; list-style: none; margin: 10px 0 0; padding: 0; font-size: 12.5px; color: var(--muted); }
.arch-leg li { display: inline-flex; align-items: center; gap: 7px; }
.arch-k { width: 10px; height: 10px; border-radius: 50%; background: #6ea8ff; } .arch-k.bad { background: #f87171; } .arch-k.pq { background: transparent; border: 2px dashed #a78bfa; width: 8px; height: 8px; }
@media (max-width: 980px) { .arch-grid { grid-template-columns: 1fr; } .arch-row { grid-template-columns: 1fr; } .arch-wires { display: none; } }
@media (prefers-reduced-motion: reduce) { .aw-flow, .arch-dot i, .arch-hash span { animation: none; } .arch-card, .arch-panel { transition: none; } }




/* 11 Dec: widgets (Max: "as Apple does, enterprise grade"). The bar says how the page is arranged; editing lifts each
   widget onto a card with its name, move and show controls; arranged moves glide (View Transitions where the browser has
   them). Quick links to what this person opens most sit under it, as chips. */
.wg-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin: -6px 0 -4px; }
.wg-note { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); font-size: 13px; margin-right: auto; }
.wg-note svg { width: 14px; height: 14px; color: var(--accent); }
.wg-ed { min-height: 34px; padding: 0 14px; font-size: 13.5px; }
.wg-box { display: grid; gap: 20px; }
.wg-freq { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.wg-fl { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); margin-right: 4px; }
.wg-fl svg { width: 14px; height: 14px; color: var(--accent); }
.wg-chip { display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 999px; border: 1px solid var(--border); background: color-mix(in srgb, var(--surface) 80%, transparent); backdrop-filter: blur(10px); color: inherit; font-size: 13.5px; font-weight: 600; text-decoration: none; transition: transform .15s ease, border-color .15s ease, box-shadow .15s ease; }
.wg-chip:hover { transform: translateY(-1px); border-color: var(--accent); box-shadow: 0 6px 18px color-mix(in srgb, var(--accent) 18%, transparent); }
.wg-chip svg { width: 14px; height: 14px; color: var(--accent); }
.wg-edit { position: relative; padding: 12px; border-radius: 22px; border: 1.5px dashed color-mix(in srgb, var(--accent) 45%, var(--border)); background: color-mix(in srgb, var(--accent) 4%, transparent); animation: wg-in .3s cubic-bezier(.2,.7,.2,1) both; }
.wg-eh { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 0 4px 10px; }
.wg-eh b { font-size: 14px; }
.wg-acts { display: inline-flex; gap: 6px; }
.wg-up svg { transform: rotate(180deg); }
.wg-mv, .wg-tg { min-height: 32px; padding: 0 10px; font-size: 13px; }
.wg-editing .wg-edit > .wg { pointer-events: none; transform: scale(.985); transform-origin: top center; transition: transform .25s ease, opacity .25s ease; }
.wg-editing .wg-edit > .wg.wg-off { opacity: .35; filter: grayscale(1); }
@keyframes wg-in { from { opacity: 0; transform: translateY(6px) scale(.99); } }
@keyframes wg-wiggle { 0%, 100% { transform: rotate(0); } 25% { transform: rotate(-.25deg); } 75% { transform: rotate(.25deg); } }
.wg-editing .wg-edit { animation: wg-in .3s cubic-bezier(.2,.7,.2,1) both, wg-wiggle .9s ease-in-out .3s infinite; }
@media (prefers-reduced-motion: reduce) { .wg-edit, .wg-editing .wg-edit { animation: none; } .wg-chip:hover { transform: none; } }

.opsrow { display: block; text-decoration: none; color: inherit; border-radius: 10px; padding: 2px 4px; margin: 0 -4px; transition: background-color .15s ease; }
.opsrow:hover, .opsrow:focus-visible { background: color-mix(in srgb, var(--accent) 8%, transparent); }
.opsrow .sl span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.opsup .sbars .sf { background: linear-gradient(90deg, var(--accent), color-mix(in srgb, var(--accent) 55%, #c6e2ff)); }
.dash.ov2 { display: grid; gap: 20px; margin: 0 0 28px; position: relative; isolation: isolate; }
.dash.ov2::before { content: ""; position: absolute; z-index: -1; left: 0; right: 0; top: -150px; height: 720px; pointer-events: none;
  background: radial-gradient(38% 44% at 27% 40%, color-mix(in srgb, var(--accent) var(--ovg, 38%), transparent), transparent 72%),
    radial-gradient(24% 34% at 80% 36%, color-mix(in srgb, var(--accent-ink) var(--ovg2, 13%), transparent), transparent 72%); }
@media (prefers-color-scheme: light) { :root:not([data-theme="dark"]) .dash.ov2 { --ovg: 11%; --ovg2: 6%; } }
:root[data-theme="light"] .dash.ov2 { --ovg: 11%; --ovg2: 6%; }
.ov-k a.ovk { background: color-mix(in srgb, var(--surface) 84%, transparent); -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px); }
.dash.ov2 > .ov-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 14px 24px; }
.ov-head > .tools { flex: none; }
a.ovn { position: relative; isolation: isolate; overflow: hidden; display: flex; align-items: center; justify-content: flex-end; width: 380px; min-height: 124px; margin: 0; padding: 12px 16px 12px 0; box-sizing: border-box; text-decoration: none; color: inherit;
  background: linear-gradient(135deg, color-mix(in srgb, var(--accent) 9%, var(--surface)), color-mix(in srgb, var(--surface) 88%, transparent)); transition: border-color .15s ease; }
a.ovn:hover { border-color: color-mix(in srgb, var(--accent) 45%, var(--line, var(--border))); }
canvas.ovn-c { position: absolute; z-index: -1; left: 0; top: 0; width: 100%; height: 100%; pointer-events: none; }
.ovn-b { width: 196px; display: grid; gap: 8px; }
.ovn-h { display: grid; gap: 1px; } .ovn-h b { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 650; } .ovn-h span { font-size: 11.5px; color: var(--faint); }
.ovn-p { width: 6px; height: 6px; border-radius: 50%; background: var(--ok); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 20%, transparent); }
.ovn ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 3px; }
.ovn-r { display: grid; grid-template-columns: 7px minmax(0, 1fr) auto; gap: 9px; align-items: center; font-size: 12.5px; line-height: 1.5; } .ovn-r b { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ovn-k { font: 600 10px/1 var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace); letter-spacing: .05em; text-transform: uppercase; color: var(--faint); }
.ovn-d { width: 7px; height: 7px; border-radius: 50%; background: var(--warn); } .ovn-r.live .ovn-d { background: var(--ok); }
@media (max-width: 760px) { .ov-head > .tools, a.ovn { width: 100%; } a.ovn { min-height: 116px; } .dash.ov2::before { top: -110px; height: 560px; } }
@media (prefers-reduced-motion: reduce) { a.ovn { transition: none; } }
.ov-row { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 20px; align-items: stretch; }
.ov-row > * { min-width: 0; margin: 0 !important; height: 100%; box-sizing: border-box; } .ov-row > :only-child { grid-column: 1 / -1; }
.ov-k > * { grid-column: span 3; } .ov-r84 > :first-child { grid-column: span 8; } .ov-r84 > :last-child { grid-column: span 4; }
.ov-r75 > :first-child { grid-column: span 7; } .ov-r75 > :last-child { grid-column: span 5; } .ov-r66 > * { grid-column: span 6; }
@media (max-width: 1279px) { .ov-k > * { grid-column: span 6; } .ov-r75 > *, .ov-r84 > * { grid-column: span 12 !important; } }
@media (max-width: 760px) { .dash.ov2, .ov-row { gap: 12px; } .ov-row > * { grid-column: span 12 !important; } .ov-row.ov-k > * { grid-column: span 6 !important; }
  a.ovk { padding: 14px; gap: 10px; } a.ovk svg.ovspark { display: none; } a.ovk .ovk-top { align-items: flex-start; } a.ovk .ovk-l { font-size: 12.5px; line-height: 1.25; } a.ovk .ovk-v { font-size: 18px; } a.ovk .ovk-s { font-size: 12px; } }
.ov-par { display: flex; flex-direction: column; }
ul.ovs-ms { list-style: none; margin: 0; padding: 0; display: grid; }
li.ovs-m { border-top: 1px solid var(--line); } li.ovs-m > * { display: block; padding: 8px 6px; margin: 0 -6px; border-radius: 8px; color: inherit; text-decoration: none; }
li.ovs-m > a:hover { background: var(--hover); }
.ovs-v { display: grid; grid-template-columns: 64px minmax(0, 1fr) auto 8px; gap: 12px; align-items: center; font-size: 13px; }
.ovs-l { font-weight: 600; }
.ovs-run { font-size: 12px; color: var(--muted); }
.ovs-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--ok); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 18%, transparent); }
.ovs-k { justify-self: start; height: 24px; min-width: 24px; padding: 0 4px; border-radius: 6px; display: inline-grid; place-items: center; background: #fff; border: 1px solid rgba(16,24,40,.08); }
.ovs-k img { display: block; width: 16px; height: 16px; object-fit: contain; }
.ovs-k.wide { padding: 0 6px; overflow: hidden; } .ovs-k.wide img { width: auto; max-width: 52px; height: 10px; }
.ovs-k b { font-size: 11px; font-weight: 800; color: #1a1f2e; }
.ovs-k.visa b { font-style: italic; font-weight: 900; color: #1a1f71; }
.ov-par .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
a.ovk { display: flex; flex-direction: column; gap: 10px; padding: 16px; text-decoration: none; color: inherit; transition: border-color .12s; }
a.ovk:hover { border-color: color-mix(in srgb, var(--text) 20%, var(--line)); }
.ovk-top { display: flex; align-items: center; gap: 8px; min-width: 0; } .ovk-top .ovk-l { flex: 1; min-width: 0; }
svg.ovspark { flex: none; width: 60px; height: 26px; }
a.ovk.hot { border-color: color-mix(in srgb, var(--accent) 45%, var(--line)); box-shadow: inset 0 2px 0 var(--accent); }
.ovk-i { width: 26px; height: 26px; border-radius: 7px; flex: none; display: grid; place-items: center; background: var(--sunken); color: var(--muted); }
a.ovk.hot .ovk-i { color: var(--accent); }
.ovk-m { margin: 6px 0 2px; }
.ovk-b { display: grid; gap: 2px; min-width: 0; } .ovk-l { font-size: 12.5px; color: var(--muted); font-weight: 550; }
.ovk-v { font-size: clamp(20px, 1.8vw, 26px); font-weight: 680; letter-spacing: -.025em; line-height: 1.15; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ovk-s { font-size: 12px; color: var(--faint); } .ovk-s.pos { color: var(--ok); } .ovk-s.neg { color: var(--bad); }
svg.ovspark polyline { stroke: var(--accent); stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
svg.ovspark.pos polyline { stroke: var(--ok); }
.ov-n { display: inline-grid; place-items: center; min-width: 22px; height: 22px; margin-left: 8px; padding: 0 6px; border-radius: 999px; background: var(--accent); color: var(--btn-ink, #fff); font-size: 12px; vertical-align: 2px; }
.ov-inv { display: flex; flex-direction: column; }
a.ov-tfoot { margin-top: auto; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 12px 12px 0; border-top: 1px solid var(--border); color: var(--muted); font-size: 13px; text-decoration: none; } a.ov-tfoot b { color: var(--text); } a.ov-tfoot .ic { margin-left: auto; } a.ov-tfoot:hover { color: var(--text); }
.ov-tbl { display: grid; grid-template-columns: minmax(140px, 1fr) max-content minmax(150px, 1.15fr) max-content; column-gap: 16px; }
.ov-th, a.ov-tr { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: center; padding: 10px 12px; }
.ov-th { font-size: 11.5px; letter-spacing: .05em; text-transform: uppercase; color: var(--faint); font-weight: 600; border-radius: 6px; background: color-mix(in srgb, var(--sunken) 70%, var(--surface)); }
a.ov-tr { text-decoration: none; color: inherit; border-top: 1px solid var(--line); min-height: 52px; font-size: 13.5px; }
a.ov-tr:hover { background: var(--hover); }
.ov-sup { display: flex; gap: 10px; align-items: center; min-width: 0; } .ov-sup > span:last-child { display: grid; min-width: 0; } .ov-amt { display: grid; white-space: nowrap; } .ov-sup b { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .ov-sup small { color: var(--faint); font-size: 12px; }
.ov-si { width: 28px; height: 28px; border-radius: 7px; display: grid; place-items: center; background: var(--sunken); color: var(--muted); flex: none; }
.ov-due { color: var(--faint); font-size: 12px; }
.ov-chks { display: flex; flex-wrap: wrap; gap: 4px; } .ovc { display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; border-radius: 999px; font-size: 11.5px; font-weight: 650; border: 1px solid; }
.ovc .ic svg { width: 11px; height: 11px; } .ovc.ok { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 35%, transparent); } .ovc.warn { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 40%, transparent); }
.ov-st { justify-self: start; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 650; border: 1px solid; white-space: nowrap; }
.ov-st.hot { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 50%, transparent); background: color-mix(in srgb, var(--accent) 12%, transparent); } .ov-st.warn { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 40%, transparent); } .ov-st.ok { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 40%, transparent); }
@media (max-width: 760px) { .ov-tbl { display: block; } .ov-th { display: none; } a.ov-tr { grid-template-columns: minmax(0, 1fr) auto; gap: 8px 12px; } .ov-chks { grid-column: 1 / -1; } }
.ov-appr { display: flex; flex-direction: column; gap: 14px; }
.ov-ah { display: grid; grid-template-columns: 40px minmax(0, 1fr); gap: 12px; align-items: start; } .ov-ah h2 { margin: 0; font-size: 14.5px; } .ov-ah p { margin: 2px 0 0; color: var(--muted); font-size: 12.5px; line-height: 1.45; }
.ov-ai { width: 40px; height: 40px; border-radius: 10px; display: grid; place-items: center; color: var(--accent); background: color-mix(in srgb, var(--accent) 12%, var(--sunken)); }
a.btn.ov-go { justify-content: center; height: 38px; margin-top: auto; }
a.ov-aw:hover { border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); }
.ov-aw { color: inherit; text-decoration: none; display: grid; gap: 4px; padding: 12px 14px; border-radius: 10px; border: 1px solid var(--line); background: color-mix(in srgb, var(--sunken) 45%, var(--surface)); }
.ov-awl { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 650; color: var(--accent); } .ov-awl .ic svg { width: 13px; height: 13px; }
.ov-awi { display: flex; justify-content: space-between; gap: 10px; font-size: 14.5px; } .ov-awi b:first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .ov-aw small { color: var(--faint); font-size: 12px; }
.dh.withseg { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
.ov-seg { display: inline-flex; gap: 2px; padding: 2px; border-radius: 8px; background: var(--sunken); flex: none; }
.ov-sb { appearance: none; border: 0; background: none; color: var(--muted); font: 650 12.5px/1 Inter, system-ui, sans-serif; padding: 0 12px; min-height: 32px; border-radius: 999px; cursor: pointer; }
.ov-sb.on { background: var(--surface); color: var(--text); box-shadow: 0 1px 2px rgba(0,0,0,.12); }
.ov-ag a.as-row { grid-template-columns: 30px minmax(0, 1fr) 16px; } .ov-ag a.as-row > .as-bar { grid-column: 2; grid-row: 2; } .ov-ag a.as-row > .as-d { grid-column: 2; grid-row: 3; } .ov-ag a.as-row > .ic { grid-column: 3; grid-row: 1 / span 3; } .ov-ag .as-av { width: 30px; height: 30px; border-radius: 8px; }
.ov-feed { list-style: none; margin: 0; padding: 0; display: grid; }
.ov-feed li { border-top: 1px solid var(--line); } .ov-feed li > a { display: grid; grid-template-columns: 30px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 9px 6px; margin: 0 -6px; border-radius: 10px; color: inherit; text-decoration: none; } .ov-feed li > a:hover { background: color-mix(in srgb, var(--accent) 6%, transparent); }
.ov-fi { width: 28px; height: 28px; border-radius: 8px; display: grid; place-items: center; background: var(--sunken); color: var(--muted); } .f-ok .ov-fi { color: var(--ok); } .f-bad .ov-fi { color: var(--bad); } .f-wait .ov-fi { color: var(--accent); }
.ov-fi svg { width: 15px; height: 15px; } .ov-ft { display: grid; min-width: 0; font-size: 13.5px; } .ov-ft b { font-size: 13px; } .ov-ft span { color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ov-feed time { font-size: 12px; color: var(--faint); white-space: nowrap; }
#tabs a[data-n]::after { content: attr(data-n); margin-left: auto; min-width: 20px; height: 20px; padding: 0 6px; box-sizing: border-box; display: inline-grid; place-items: center; border-radius: 999px; font-size: 11.5px; font-weight: 700; background: color-mix(in srgb, var(--accent) 18%, transparent); color: var(--accent); }
#tabs a[data-on]::after { content: ""; margin-left: auto; width: 7px; height: 7px; border-radius: 50%; background: var(--ok); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 20%, transparent); }
.dash.ov2 > .startc { margin: 0; }

/* 11 Dec (Max: "still looks simple; tighter, enterprise grade"): a polish layer over the whole console. Layered depth on
   every card, a hairline highlight, tighter type, a frosted top bar, the current page as a lit pill, rows that answer the
   pointer, figures that lift. Colours from the console's own tokens, so dark mode follows. */
.card { border-radius: 18px; border-color: color-mix(in srgb, var(--border) 85%, transparent);
  box-shadow: 0 1px 1px color-mix(in srgb, #0b1020 4%, transparent), 0 10px 30px -14px color-mix(in srgb, #0b1020 22%, transparent), inset 0 1px 0 color-mix(in srgb, #fff 55%, transparent); }
:root[data-theme="dark"] .card { box-shadow: 0 1px 0 color-mix(in srgb, #fff 6%, transparent) inset, 0 18px 40px -20px rgba(0, 0, 0, .6); }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .card { box-shadow: 0 1px 0 color-mix(in srgb, #fff 6%, transparent) inset, 0 18px 40px -20px rgba(0, 0, 0, .6); } }
.card.dcard { transition: border-color .2s ease, box-shadow .25s ease, transform .25s cubic-bezier(.2,.7,.2,1); }
.card.dcard:hover { border-color: color-mix(in srgb, var(--accent) 28%, var(--border)); box-shadow: 0 1px 1px color-mix(in srgb, #0b1020 4%, transparent), 0 22px 44px -18px color-mix(in srgb, var(--accent) 26%, transparent); }
.dh h2 { font-weight: 680; letter-spacing: -.015em; }
.dh p { color: var(--muted); }
.ov-head h1, .vhead h1 { font-size: clamp(28px, 2.6vw, 36px); letter-spacing: -.03em; font-weight: 760; }
header.top, .appbar { background: color-mix(in srgb, var(--surface) 78%, transparent); -webkit-backdrop-filter: saturate(1.6) blur(14px); backdrop-filter: saturate(1.6) blur(14px); }
#tabs a[aria-current="page"] { position: relative; background: linear-gradient(90deg, color-mix(in srgb, var(--accent) 16%, transparent), color-mix(in srgb, var(--accent) 6%, transparent)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 30%, transparent); }
#tabs a[aria-current="page"]::before { content: ""; position: absolute; left: -10px; top: 8px; bottom: 8px; width: 3px; border-radius: 3px; background: var(--accent); }
#tabs a { transition: background-color .15s ease, color .15s ease; }
a.ovk { border-radius: 18px; transition: border-color .2s ease, transform .25s cubic-bezier(.2,.7,.2,1), box-shadow .25s ease; }
a.ovk:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--accent) 35%, var(--border)); box-shadow: 0 20px 40px -22px color-mix(in srgb, var(--accent) 35%, transparent); }
.ovk-v { font-size: clamp(22px, 2vw, 30px); font-weight: 720; letter-spacing: -.03em; font-variant-numeric: tabular-nums; }
.ovk-i { width: 30px; height: 30px; border-radius: 9px; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--border) 70%, transparent); }
a.ov-tr { transition: background-color .15s ease; border-radius: 12px; }
a.ov-tr:hover { background: color-mix(in srgb, var(--accent) 6%, transparent); }
.rise { transition: opacity .5s ease, transform .5s cubic-bezier(.2,.7,.2,1); }
@media (prefers-reduced-motion: reduce) { .card.dcard, a.ovk, .rise { transition: none; } a.ovk:hover { transform: none; } }

/* Round 4: deeper navy, tags, the Security bar, the globe, straight wires. */
.arch-stage2 { background: radial-gradient(70% 110% at 0% 0%, rgba(59, 102, 214, .22), transparent 55%), radial-gradient(60% 90% at 100% 100%, rgba(16, 185, 129, .1), transparent 55%), linear-gradient(160deg, #061232, #0a1a45 55%, #071437); }
.aw-base { stroke: rgba(143, 180, 255, .28); stroke-width: 1.5; stroke-linejoin: round; }
.aw-flow { stroke-width: 2; stroke-linejoin: round; stroke-dasharray: 3 12; }
.arch-row { align-items: stretch; } .arch-row > .arch-card, .arch-zb > .arch-card { height: 100%; min-height: 0; align-content: start; box-sizing: border-box; }
.arch-card { appearance: none; -webkit-appearance: none; width: 100%; }
.arch-tags { display: flex; flex-wrap: wrap; gap: 4px; }
.arch-tag { padding: 2px 7px; border-radius: 6px; font: 600 10.5px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; color: #b9c8f0; background: rgba(143, 180, 255, .1); border: 1px solid rgba(143, 180, 255, .18); }
.arch-tag.pq { color: #ddd6fe; background: rgba(167, 139, 250, .16); border-color: rgba(167, 139, 250, .4); }
.arch-secbar { position: relative; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; padding: 8px 12px; border-radius: 12px; background: linear-gradient(90deg, rgba(52, 211, 153, .12), rgba(91, 140, 255, .08)); border: 1px solid rgba(52, 211, 153, .3); color: #d1fae5; text-decoration: none; font-size: 12px; transition: border-color .2s ease, box-shadow .2s ease; }
.arch-secbar:hover { border-color: rgba(52, 211, 153, .7); box-shadow: 0 0 0 1px rgba(52, 211, 153, .3), 0 10px 26px -12px rgba(52, 211, 153, .6); }
.arch-sbl { display: inline-flex; align-items: center; gap: 6px; font-weight: 700; letter-spacing: .02em; color: #ecfdf5; } .arch-sbl .ic svg { width: 15px; height: 15px; }
.arch-sbi { display: inline-flex; align-items: center; gap: 5px; color: #a7f3d0; } .arch-sbi i { width: 6px; height: 6px; border-radius: 50%; background: #34d399; box-shadow: 0 0 6px #34d399; }
.arch-gl { font: 600 10.5px/1.4 Inter, system-ui, sans-serif; color: #8ea3d6; text-align: center; }
/* 11 Dec 2026, round 5 (the owner: "the format of the site, everywhere: navy, a light blue map, pictograms"): the map on
   the network over a dotted Earth (src/ui/netGlobe.ts, canvas.arch-net), the cards as glass over it, light blue for
   the post-quantum marks instead of violet. */
.arch-stage2 { isolation: isolate; background: radial-gradient(60% 80% at 85% 55%, rgba(124, 196, 255, .08), transparent 70%), #020814; border: 1px solid rgba(124, 196, 255, .14); }
canvas.arch-net { position: absolute; inset: 0; width: 100%; height: 100%; z-index: 0; pointer-events: none; border-radius: inherit; }
.arch-wires { z-index: 1; } .arch-grid { position: relative; z-index: 2; }
.arch-zone { background: transparent; border-color: rgba(124, 196, 255, .2); }
.arch-zl { color: #9cc9f5; font-weight: 600; } .arch-zl i { background: #7cc4ff; }
.arch-card { background: linear-gradient(180deg, rgba(8, 22, 46, .82), rgba(4, 12, 28, .82)); border-color: rgba(124, 196, 255, .22); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); }
.arch-card:hover, .arch-card.sel { border-color: rgba(124, 196, 255, .55); }
.arch-cs, .arch-gl { color: #9cc9f5; }
.aw-flow { stroke: #9fd3ff; filter: drop-shadow(0 0 4px rgba(124, 196, 255, .9)); }
.aw-flow.pq { stroke: #c6e2ff; filter: drop-shadow(0 0 4px rgba(198, 226, 255, .9)); }
.arch-tag { color: #c6dcf5; background: rgba(124, 196, 255, .08); border-color: rgba(124, 196, 255, .18); font-weight: 500; }
.arch-tag.pq { color: #e6f3ff; background: rgba(124, 196, 255, .18); border-color: rgba(124, 196, 255, .5); }
.arch-k.pq { border-color: #c6e2ff; }
.z-out .arch-zb { align-content: space-between; } .arch-gl { display: block; padding: 6px 0 2px; font-weight: 500; }
`;
