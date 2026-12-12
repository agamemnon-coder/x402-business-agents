// Purser Cloud's Pilot programme page (#/pilot, 12 Dec 2026; cloud/src/pilotProgram.ts): a pilot company follows 100
// test invoices end to end. Claude's reads against the allowance of 100 (a progress bar), whether Claude reads here at
// all (and if not, what the operator sets: names, never a value), the drip's 30 days (released against scheduled per
// pilot day), the pace (an owner or the CFO sets it), time saved (measured by Purser's own clock, against a manual
// baseline that is an assumption and says so), the fraud and duplicate cases stopped, and where each invoice went:
// invoices and payments, the books (journal and VAT), transactions, cash & FX. Nothing here approves or pays: above the
// limit a payment waits for the CFO's passkey over its exact terms, as everywhere.
//
// The script goes into the console at __UI__ (cloud/src/console.ts) and uses its helpers: el, ic, t, head, title,
// view, api, note, btn, fld, tile, dcard, stamp, riseIn, ME, Expired. Every value is set as text.

export const PILOT_JS = String.raw`
// --- The pilot programme (12 Dec 2026) --------------------------------------------------------------------------------
function ppBar(n,max,label){const b=el('div','pp-bar');b.setAttribute('role','progressbar');b.setAttribute('aria-valuemin','0');b.setAttribute('aria-valuemax',String(max));b.setAttribute('aria-valuenow',String(n));b.setAttribute('aria-label',label);
  const f=el('span','');f.style.width=(max>0?Math.min(100,n/max*100):0).toFixed(1)+'%';b.append(f);return b}
// The drip's 30 pilot days: a column per day, its height the invoices scheduled, filled as far as they went out.
function ppTimeline(P){
  const max=Math.max(1,...P.timeline.map((d)=>d.scheduled));
  const cols=el('div','pp-days',P.timeline.map((d)=>{const c=el('div','pp-day'+(P.pilot_day===d.day?' today':''));
    const s=el('span','sch');s.style.height=(d.scheduled/max*100).toFixed(1)+'%';const r=el('span','rel');r.style.height=(d.released/max*100).toFixed(1)+'%';
    c.title=t('cs.pp.day_tip',{day:d.day,released:d.released,scheduled:d.scheduled});c.append(s,r);return c}));
  cols.setAttribute('role','img');cols.setAttribute('aria-label',t('cs.pp.timeline_a11y',{released:P.released,total:P.total}));
  const tbl=el('details','ctable',[el('summary','',t('cs.pp.timeline_table')),el('table','table',[el('thead','',[el('tr','',[el('th','',t('cs.pp.day')),el('th','r',t('cs.pp.scheduled')),el('th','r',t('cs.pp.released'))])]),
    el('tbody','',P.timeline.map((d)=>el('tr','',[el('td','',String(d.day)),el('td','r',String(d.scheduled)),el('td','r',String(d.released))])))])]);
  return el('div','',[cols,el('ul','klegend pp-lg',[el('li','',[el('i','sch'),t('cs.pp.scheduled')]),el('li','',[el('i','rel'),t('cs.pp.released')])]),tbl])}
const ppSecs=(ms)=>ms==null?'–':ms<1000?ms+' ms':(ms/1000).toFixed(1)+' s';
async function pilotView(){
  title(t('cs.pp.h'));
  const P=await api('/v1/pilot/program');
  if(!P.pilot){view().replaceChildren(head(t('cs.pp.h'),t('cs.pp.not')));return}
  const who=await me();const may=who.role==='owner'||who.role==='cfo';
  const said=el('div','');said.setAttribute('role','status');
  const act=async(b,path,body)=>{b.disabled=true;said.replaceChildren();
    try{await api(path,{method:'POST',body});return pilotView()}catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{b.disabled=false}};
  // Claude: the counter to 100, and whether it reads here at all.
  const R=P.claude.reads;
  const claude=[el('p','pp-big',[el('b','num',String(R.used)),' / '+R.allowance]),ppBar(R.used,R.allowance,t('cs.pp.reads_a11y',{n:R.used,max:R.allowance})),el('p','sub',t('cs.pp.reads_sub'))];
  if(!P.claude.on)claude.push(note(P.claude.why,'bad'),el('p','sub',t('cs.pp.operator')),el('ul','plain pp-set',P.claude.operator_sets.map((s)=>el('li','',[el('code','idc',s)]))));
  if(R.used>=R.allowance)claude.push(note(t('cs.pp.used_up',{n:R.parser_only}),'warn'));
  // The drip: start it, or where it stands, and the pace.
  const drip=[];
  if(!P.started){
    const pace=el('select','field');for(const v of ['realtime','10x']){const o=el('option','',P.pace_words[v]);o.value=v;pace.append(o)}
    const go=btn(t('cs.pp.start'),'primary','sparkles');go.onclick=()=>act(go,'/v1/pilot/program/start',{pace:pace.value});
    drip.push(el('p','',t('cs.pp.not_started')),may?el('div','form-row',[fld(t('cs.pp.pace'),pace)]):null,may?el('div','row2',[go]):note(t('cs.pp.who')));
  }else{
    drip.push(el('p','pp-big',[el('b','num',String(P.released)),' / '+P.total+' · '+t('cs.pp.day_of',{day:P.pilot_day,days:P.timeline.length})]),ppBar(P.released,P.total,t('cs.pp.released_a11y',{n:P.released,max:P.total})),
      el('p','sub',t('cs.pp.started',{at:stamp(P.started_at),pace:P.pace_words[P.pace]||P.pace})));
    if(P.stopped_words)drip.push(note(P.stopped_words,P.stopped==='failed'?'bad':'warn'));
    if(may&&P.released<P.total){const seg=el('div','ml-seg pp-pace');seg.setAttribute('role','group');seg.setAttribute('aria-label',t('cs.pp.pace'));
      for(const v of P.paces){const b=el('button','',P.pace_words[v]);b.type='button';b.setAttribute('aria-pressed',String(P.pace===v));b.onclick=()=>act(b,'/v1/pilot/program/pace',{pace:v});seg.append(b)}
      drip.push(fld(t('cs.pp.pace'),seg))}
    else if(!may)drip.push(el('p','sub',t('cs.pp.who')));
  }
  drip.push(ppTimeline(P));
  // Time saved: measured by Purser's own clock; the baseline is an assumption, said so, and editable.
  const T=P.time_saved,A=T.assumption;
  const mins=el('input','field');mins.type='number';mins.min='1';mins.max='240';mins.value=String(A.manual_minutes_per_invoice);mins.disabled=!may;
  const save=btn(t('cs.pp.save'),'','check');save.onclick=()=>act(save,'/v1/pilot/program/assumption',{manual_minutes:Math.max(1,Math.min(240,Math.round(Number(mins.value)||1)))});
  const hours=T.minutes_saved==null?'–':(T.minutes_saved/60).toFixed(1)+' h';
  const tiles=el('div','tiles pp-tiles',[
    tile(t('cs.pp.handled'),'file-text',String(T.invoices_handled),t('cs.pp.handled_sub'),'k-sky'),
    tile(t('cs.pp.measured'),'clock',ppSecs(T.measured.median_ms),t('cs.pp.measured_sub',{n:T.measured.invoices,mean:ppSecs(T.measured.mean_ms)}),'k-ok'),
    tile(t('cs.pp.saved'),'sparkles',hours,T.minutes_saved==null?t('cs.pp.saved_none'):t('cs.pp.saved_sub',{min:T.minutes_saved,a:A.manual_minutes_per_invoice}),'k-vio'),
    tile(t('cs.pp.stopped'),'shield-check',P.stopped_cases.total==null?'–':String(P.stopped_cases.total),t('cs.pp.stopped_sub',{sent:P.stopped_cases.fraud_sent,held:P.stopped_cases.fraud_held}),'k-wait')]);
  const codes=Object.entries(P.stopped_cases.by_code||{});
  const saved=[tiles,el('div','pp-assume',[el('span','pill tmoney',A.label),fld(t('cs.pp.assume'),mins),may?save:null]),el('p','fine',A.what+'. '+T.how+'.'),el('p','fine',T.measured.how+'.'),
    codes.length?el('ul','plain pp-codes',codes.map(([c,n])=>el('li','',[el('code','idc',c),' '+n]))):null];
  // Where each invoice went.
  const L=P.links,link=(href,icon,key)=>{const a=el('a','btn',[ic(icon),t(key)]);a.href=href;return a};
  const where=[el('div','pp-links',[link(L.invoices,'file-text','cs.pp.l_invoices'),link(L.books,'landmark','cs.pp.l_books'),link(L.vat,'receipt','cs.pp.l_vat'),link(L.transactions,'arrow-left-right','cs.pp.l_tx'),link(L.cash,'coins','cs.pp.l_cash')]),
    el('p','fine',[ic('scan-face'),' ',P.approval])];
  if(P.releases.length){const tb=el('tbody','');for(const r of P.releases){const id=r.invoice_id?(()=>{const a=el('a','',r.invoice_id);a.href='#/invoices/'+encodeURIComponent(r.invoice_id);return a})():el('span','sub',r.filed);
      tb.append(el('tr','',[el('td','num',String(r.seq+1)),el('td','',[r.scenario,r.fraud?el('span','pill warn',' '+t('cs.pp.fraud')):null]),el('td','',id),el('td','',r.status||''),el('td','',el('span','sub',r.findings.join(', '))),el('td','r',ppSecs(r.ms))]))}
    where.push(el('div','scroll',el('table','table',[el('thead','',[el('tr','',[el('th','','#'),el('th','',t('cs.pp.scenario')),el('th','',t('cs.pp.invoice')),el('th','',t('cs.pp.status')),el('th','',t('cs.pp.findings')),el('th','r',t('cs.pp.took'))])]),tb])))}
  // The path every invoice takes, drawn from this company's own releases: dots run along it; the counts are the records'.
  const flow=(()=>{const NS='http://www.w3.org/2000/svg',S2=(n,a,txt)=>{const e=document.createElementNS(NS,n);for(const k in a)e.setAttribute(k,String(a[k]));if(txt!=null)e.textContent=txt;return e};
    const st={};for(const r of P.releases){const k=r.status||'filing';st[k]=(st[k]||0)+1}
    const held=st.blocked||0,review=(st.needs_review||0)+(st.needs_vendor||0),ready=(st.ready||0)+(st.waiting_cfo||0)+(st.approved||0),paid=st.paid||0;
    const N=[['INBOX',String(P.released),'released'],['READ',String(R.used),'by Claude · rest by the parser'],['CHECKS',String(review),'to review'],['CFO PASSKEY',String(ready),'ready or waiting'],['PAID',String(paid),'test money'],['BOOKS · VAT',String(paid),'journal entries'],['CASH · FX','13 wk','forecast']];
    const W=1200,H=230,y=86,x0=70,dx=(W-140)/(N.length-1),svg=S2('svg',{viewBox:'0 0 '+W+' '+H,class:'pp-flow',role:'img','aria-label':'How each invoice goes through Purser'});
    const still=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
    const line=(d,cls,dur,n)=>{svg.append(S2('path',{d:d,class:cls}));if(still)return;for(let i=0;i<n;i++){const c=S2('circle',{r:2.2,class:'pp-dot'});const m=S2('animateMotion',{dur:dur+'s',repeatCount:'indefinite',path:d,begin:(i*dur/n).toFixed(2)+'s'});c.append(m);svg.append(c)}};
    for(let i=0;i<N.length-1;i++)line('M'+(x0+i*dx+26)+' '+y+' L'+(x0+(i+1)*dx-26)+' '+y,'pp-edge',2.4,2);
    const hx=x0+2*dx;line('M'+hx+' '+(y+26)+' C'+hx+' '+(y+70)+' '+(hx+40)+' '+(y+92)+' '+(hx+dx*0.9)+' '+(y+100),'pp-edge held',3.2,1);
    N.forEach((n,i)=>{const x=x0+i*dx;svg.append(S2('circle',{cx:x,cy:y,r:22,class:'pp-node'+(i===3?' key':'')}));svg.append(S2('circle',{cx:x,cy:y,r:3,class:'pp-core'}));
      svg.append(S2('text',{x:x,y:y-38,class:'pp-k','text-anchor':'middle'},n[0]));svg.append(S2('text',{x:x,y:y+52,class:'pp-v','text-anchor':'middle'},n[1]));svg.append(S2('text',{x:x,y:y+70,class:'pp-s','text-anchor':'middle'},n[2]))});
    svg.append(S2('text',{x:hx+dx*0.9+10,y:y+104,class:'pp-k held'},'HELD · '+held+' · never paid'));
    return el('section','card pp-flowcard',[el('h2','',t('cs.pp.h')+' · how each invoice goes'),svg,el('p','fine','From this company\'s last '+P.releases.length+' released invoices; above the limit nothing is paid without the CFO\'s passkey over the exact terms.')]);
  })();
  view().replaceChildren(head(t('cs.pp.h'),t('cs.pp.lede')),said,flow,
    el('div','pp-grid',[dcard('pp-claude',t('cs.pp.claude_h'),P.claude.on?t('cs.pp.claude_on'):t('cs.pp.claude_off'),el('div','',claude)),dcard('pp-drip',t('cs.pp.drip_h'),t('cs.pp.drip_sub'),el('div','',drip))]),
    dcard('pp-saved',t('cs.pp.saved_h'),t('cs.pp.saved_lede'),el('div','',saved)),
    dcard('pp-where',t('cs.pp.where_h'),t('cs.pp.where_sub'),el('div','',where)));
  riseIn();
}
// --- Onboarding progress (#/onboarding, 12 Dec 2026): GET /v1/pilot/progress, the pilot's checklist from its own
// records (docs/pilot/onboarding-checklist.md): each step done, open with the records it lacks, or outside (no record
// in Purser Cloud can show it: the company and Purser tick it off). Kinds and counts only, never who.
async function onboardingView(){
  title(t('cs.ob.h'));
  const m=await me();
  if(!(m.sandbox&&m.sandbox.pilot)){view().replaceChildren(head(t('cs.ob.h'),t('cs.ob.not')));return}
  const P=await api('/v1/pilot/progress');
  const steps=P.steps||[];
  const list=el('ol','ob-steps',steps.map((s)=>{const st=s.state==='done'||s.state==='open'?s.state:'outside';
    return el('li','ob-'+st,[el('span','ob-n num',String(s.n)),el('div','ob-b',[el('b','',s.step),st==='open'&&(s.missing||[]).length?el('span','sub',t('cs.ob.missing',{what:s.missing.join(', ')})):null,st==='done'&&s.last_at?el('span','sub',stamp(s.last_at)):null]),el('span','ob-st',t('cs.ob.state.'+st))])}));
  const card=el('section','card panel ob-card',[el('h2','',t('cs.ob.h')),el('p','pp-big',[el('b','num',String(P.done)),' ',t('cs.ob.done',{shown:P.shown_here})]),ppBar(P.done,P.shown_here||1,t('cs.ob.h')),list]);
  view().replaceChildren(head(t('cs.ob.h'),t('cs.ob.lede')),card)}
// The menu's pages outside accounts payable (Settings, for an owner; cloud/src/consolePages.ts): shown or hidden; their
// routes stay either way.
async function menuPagesCard(){
  const P=await api('/v1/company/pages');const box=el('div','card panel mp-card');box.id='menu-pages';const said=el('div','');said.setAttribute('role','status');
  const cb=el('input','');cb.type='checkbox';cb.id='mp-non-ap';cb.checked=!!P.non_ap;
  cb.onchange=async()=>{cb.disabled=true;said.replaceChildren();try{const r=await api('/v1/company/pages',{method:'POST',body:{non_ap:cb.checked}});cb.checked=!!r.non_ap;ME=null;await me();menuTabs();said.replaceChildren(note(t('cs.mp.saved'),'ok'))}
    catch(e){if(!(e instanceof Expired)){cb.checked=!cb.checked;said.replaceChildren(note(e.message,'bad'))}}finally{cb.disabled=false}};
  const lab=el('label','mp-row',[cb,el('span','',t('cs.mp.show'))]);
  box.append(el('h2','',t('cs.mp.h')),el('p','sub',t('cs.mp.lede')),lab,said);return box}
`;

export const PILOT_CSS = `
.pp-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; }
.pp-big { font-size: 15px; color: var(--muted); margin: 0 0 6px; } .pp-big b { font-size: 30px; color: var(--text); letter-spacing: -0.02em; }
.pp-bar { display: block; height: 10px; border-radius: 999px; background: var(--sunken); overflow: hidden; margin: 4px 0 10px; }
.pp-bar > span { display: block; height: 100%; border-radius: 999px; background: var(--sky, #38bdf8); transition: width .4s ease; }
.pp-days { display: grid; grid-template-columns: repeat(30, minmax(0, 1fr)); gap: 3px; align-items: end; height: 92px; margin: 14px 0 6px; }
.pp-day { position: relative; height: 100%; display: flex; align-items: flex-end; }
.pp-day .sch { position: absolute; left: 0; right: 0; bottom: 0; border-radius: 3px 3px 0 0; background: var(--sunken); }
.pp-day .rel { position: absolute; left: 0; right: 0; bottom: 0; border-radius: 3px 3px 0 0; background: var(--ok, #34d399); }
.pp-day.today .sch { outline: 1px solid var(--muted); }
.pp-lg i.sch { background: var(--sunken); } .pp-lg i.rel { background: var(--ok, #34d399); }
.pp-pace { flex-wrap: wrap; }
.tiles.pp-tiles { grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); }
.pp-assume { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px; margin: 12px 0 4px; } .pp-assume .field { max-width: 120px; }
.pp-links { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
.pp-set code { word-break: break-all; white-space: pre-wrap; display: inline-block; max-width: 100%; } .pp-codes { display: flex; flex-wrap: wrap; gap: 6px 14px; }
/* The pilot page, private-equity calm (12 Dec): light figures, hairlines, platinum and ivory, no coloured badges. */
main:has(.pp-grid) h1 { font-weight: 300; letter-spacing: -0.02em; }
main:has(.pp-grid) .lede, main:has(.pp-grid) .sub { color: rgba(214, 222, 236, .62); font-weight: 400; }
.pp-claude, .pp-drip, .pp-saved, .pp-where { background: rgba(8, 14, 28, .72) !important; border: 1px solid rgba(186, 198, 220, .12) !important; border-radius: 12px !important; box-shadow: none !important; }
.pp-claude h2, .pp-drip h2, .pp-saved h2, .pp-where h2 { font-weight: 400 !important; font-size: 13px !important; letter-spacing: .14em; text-transform: uppercase; color: rgba(222, 228, 240, .78) !important; }
.pp-big { font-size: 12.5px; letter-spacing: .02em; } .pp-big b { font-size: 44px; font-weight: 200; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; color: #eef2f8; }
.pp-bar { height: 2px; border-radius: 0; background: rgba(186, 198, 220, .12); margin: 6px 0 14px; } .pp-bar > span { border-radius: 0; background: linear-gradient(90deg, #c8d3e6, #f3ede0); }
.pp-days { gap: 2px; height: 84px; } .pp-day .sch { border-radius: 0; background: rgba(186, 198, 220, .07); } .pp-day .rel { border-radius: 0; background: linear-gradient(180deg, #e9e3d3, #9fb3d1); opacity: .9; }
.pp-day.today .sch { outline: none; box-shadow: inset 0 0 0 1px rgba(243, 237, 224, .55); }
.pp-lg i.rel { background: #d8d2c2; }
.pp-tiles .tile { background: transparent !important; border: 0 !important; border-left: 1px solid rgba(186, 198, 220, .14) !important; border-radius: 0 !important; padding: 4px 18px !important; box-shadow: none !important; }
.pp-tiles .tile svg, .pp-tiles .tile .ico, .pp-tiles .tile i { display: none !important; }
.pp-tiles .tile b, .pp-tiles .tile strong, .pp-tiles .tile .v { font-weight: 200 !important; font-size: 34px !important; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; color: #eef2f8; }
.pp-tiles .tile h3, .pp-tiles .tile .k, .pp-tiles .tile span:first-child { font-weight: 400 !important; font-size: 10.5px !important; letter-spacing: .16em; text-transform: uppercase; color: rgba(214, 222, 236, .55); }
.pp-claude .note, .pp-drip .note { background: transparent !important; border: 0 !important; border-left: 1px solid rgba(240, 179, 84, .55) !important; border-radius: 0 !important; color: rgba(236, 226, 206, .85) !important; padding: 2px 0 2px 12px !important; font-weight: 400 !important; }
.pp-pace .btn, .pp-assume .btn, .pp-links .btn { font-weight: 400 !important; border-radius: 6px !important; background: transparent !important; border: 1px solid rgba(186, 198, 220, .22) !important; }
.pp-pace .btn[aria-pressed="true"], .pp-pace .btn.on { border-color: rgba(243, 237, 224, .6) !important; color: #f3ede0 !important; }
.pp-assume .pill.tmoney { background: transparent !important; border: 1px solid rgba(240, 179, 84, .4) !important; color: rgba(240, 200, 140, .9) !important; font-weight: 400 !important; }
.pp-where table th { font-weight: 400; letter-spacing: .14em; font-size: 10.5px; } .pp-where table td { font-variant-numeric: tabular-nums; }
.pp-tiles .tile .l { font-weight: 400 !important; font-size: 10.5px !important; letter-spacing: .16em; text-transform: uppercase; color: rgba(214, 222, 236, .55) !important; }
.pp-tiles .tile .l svg, .pp-tiles .tile .l .ic, .pp-tiles .tile .l > :first-child:not(:only-child) { display: none !important; }
.pp-tiles .tile .v { font-weight: 200 !important; font-size: 38px !important; color: #eef2f8 !important; }
.pp-tiles .tile .x { font-size: 12px; color: rgba(214, 222, 236, .5); }
.pp-claude .note-bad, .pp-claude .note-warn, .pp-claude .note-info, .pp-drip .note-bad, .pp-drip .note-info { background: transparent !important; border: 0 !important; border-left: 1px solid rgba(240, 179, 84, .55) !important; border-radius: 0 !important; color: rgba(236, 226, 206, .82) !important; padding: 2px 0 2px 12px !important; font-weight: 400 !important; }
.pp-pace { background: transparent !important; padding: 0 !important; gap: 6px !important; }
.pp-pace > * { font-weight: 400 !important; font-size: 12.5px !important; border: 1px solid rgba(186, 198, 220, .2) !important; border-radius: 6px !important; background: transparent !important; color: rgba(222, 228, 240, .7) !important; }
.pp-pace [aria-checked="true"], .pp-pace [aria-pressed="true"], .pp-pace .on, .pp-pace :checked + * { border-color: rgba(243, 237, 224, .6) !important; color: #f3ede0 !important; }
.pp-set code { background: transparent !important; border: 1px solid rgba(186, 198, 220, .14); border-radius: 4px; color: rgba(222, 228, 240, .75); }
.pp-where td:nth-child(1), .pp-where td:nth-child(3), .pp-where td:nth-child(4), .pp-where td:nth-child(6), .pp-where td:nth-child(2) { white-space: nowrap; }
.pp-where td { font-weight: 400 !important; font-size: 12.5px; } .pp-where td:nth-child(6) { font-weight: 300 !important; color: rgba(222, 228, 240, .7); }
.pp-where .pill.warn { background: transparent !important; border: 1px solid rgba(240, 179, 84, .35) !important; color: rgba(240, 200, 140, .85) !important; font-weight: 400 !important; font-size: 10.5px; letter-spacing: .06em; }
.pp-where .pill.warn svg { display: none; }
.pp-links .btn svg { opacity: .6; }
.pp-codes code { background: transparent !important; border: 1px solid rgba(186, 198, 220, .14); border-radius: 4px; color: rgba(222, 228, 240, .7); }
.pp-flowcard { padding: 18px 22px !important; background: rgba(8, 14, 28, .72) !important; border: 1px solid rgba(186, 198, 220, .12) !important; border-radius: 12px !important; box-shadow: none !important; margin-bottom: 16px; }
.pp-flowcard h2 { font-weight: 400 !important; font-size: 13px !important; letter-spacing: .14em; text-transform: uppercase; color: rgba(222, 228, 240, .78) !important; }
.pp-flow { width: 100%; height: auto; display: block; }
.pp-flow .pp-edge { stroke: rgba(186, 198, 220, .22); stroke-width: 1; fill: none; stroke-dasharray: 2 5; }
.pp-flow .pp-edge.held { stroke: rgba(240, 179, 84, .3); }
.pp-flow .pp-dot { fill: #f3ede0; filter: drop-shadow(0 0 4px rgba(243, 237, 224, .7)); }
.pp-flow .pp-node { fill: rgba(10, 18, 34, .9); stroke: rgba(200, 211, 230, .35); stroke-width: 1; }
.pp-flow .pp-node.key { stroke: rgba(243, 237, 224, .75); animation: ppbreath 3.2s ease-in-out infinite; }
.pp-flow .pp-core { fill: #c8d3e6; }
.pp-flow .pp-k { fill: rgba(214, 222, 236, .55); font: 400 10.5px Inter, system-ui, sans-serif; letter-spacing: .16em; }
.pp-flow .pp-k.held { fill: rgba(240, 200, 140, .75); }
.pp-flow .pp-v { fill: #eef2f8; font: 200 24px Inter, system-ui, sans-serif; font-variant-numeric: tabular-nums; }
.pp-flow .pp-s { fill: rgba(214, 222, 236, .45); font: 400 10.5px Inter, system-ui, sans-serif; }
@keyframes ppbreath { 50% { stroke-opacity: .35; } }
@media (prefers-reduced-motion: reduce) { .pp-flow .pp-node.key { animation: none; } }
/* Onboarding progress and the menu card (12 Dec 2026): the same calm, hairlines and light weights. */
.ob-steps { list-style: none; margin: 14px 0 0; padding: 0; display: grid; }
.ob-steps li { display: grid; grid-template-columns: 2.2em minmax(0, 1fr) auto; gap: 4px 14px; align-items: baseline; padding: 12px 0; border-top: 1px solid var(--border); }
.ob-steps li:first-child { border-top: 0; }
.ob-n { font-weight: 200; font-size: 20px; color: var(--muted); }
.ob-b { display: grid; gap: 2px; } .ob-b b { font-weight: 400; } .ob-b .sub { font-weight: 300; }
.ob-st { font-size: 10.5px; letter-spacing: .16em; text-transform: uppercase; font-weight: 400; color: var(--muted); padding: 2px 8px; border: 1px solid var(--border); border-radius: 999px; white-space: nowrap; }
.ob-done .ob-st { border-color: color-mix(in srgb, var(--ok, #34d399) 55%, var(--border)); }
.ob-outside .ob-b b, .ob-outside .ob-n { color: var(--faint); }
.mp-row { display: flex; gap: 10px; align-items: center; font-weight: 400; margin: 10px 0 4px; }
nav.apptabs .ng[hidden], .btabs a[hidden] { display: none !important; }
`;
