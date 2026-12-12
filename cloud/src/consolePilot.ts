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
  view().replaceChildren(head(t('cs.pp.h'),t('cs.pp.lede')),said,
    el('div','pp-grid',[dcard('pp-claude',t('cs.pp.claude_h'),P.claude.on?t('cs.pp.claude_on'):t('cs.pp.claude_off'),el('div','',claude)),dcard('pp-drip',t('cs.pp.drip_h'),t('cs.pp.drip_sub'),el('div','',drip))]),
    dcard('pp-saved',t('cs.pp.saved_h'),t('cs.pp.saved_lede'),el('div','',saved)),
    dcard('pp-where',t('cs.pp.where_h'),t('cs.pp.where_sub'),el('div','',where)));
  riseIn();
}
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
.pp-set code { word-break: break-word; } .pp-codes { display: flex; flex-wrap: wrap; gap: 6px 14px; }
`;
