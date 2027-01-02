// Purser Cloud's console, the CFO's pass (14 Nov, Max: "a lot of text and not nice visuals… the decisions I can barely
// understand at Agents… make it just Invoices and make it more clear"). The views a CFO reads first, in the console's own
// script (cloud/src/console.ts puts this in at __UI__) and its own design tokens:
//   Overview   the next action first, four figures, the cash line and the invoices ring, the decisions as a short
//              timeline with who acted (an agent, Purser's code, the CFO, the rail), six rows and "Show all"
//   Agents     one payment card per agent (cloud/src/agentWallet.ts, 23 Nov): its own design, its last four, spent against
//              the monthly limit, its model; its record (limits, live card, may and may not, decisions, model and runs)
//              one tap away in a drawer. Read only: changing a limit stays a proposal the CFO signs with Face ID
//   Tokenisation  one purchase, one token (cloud/src/tokenLife.ts), then the invoice token
//   Invoices   the invoices only (the books have their own tab)
//   Books      the money at a glance (cloud/src/consoleCharts.ts, 21 Nov), the balance sheet per currency (no wrapped "EUR"), the VAT overview, the journal and the exports
//   An invoice a document: supplier, number, dates, lines with VAT, totals; the trail from read to booked as a stepper;
//              the PDF as received; the ledger entries it produced
// Every figure on these pages is read from the API's answer; nothing is typed in here.
import { NOT_A_MODEL } from "../../src/lib/readBy.js";
import { SELF_PAID_CSS, SELF_PAID_JS } from "./selfPayView.js";
import { WHO_SAID_CSS, WHO_SAID_JS } from "./consoleWhoSaid.js";

export const UI_JS = String.raw`
${/* --- Overview ----------------------------------------------------------------------------------------------------- */""}
const WHO_IC={agent:'bot',code:'shield-check',cfo:'scan-face',rail:'landmark'};
${/* The audit trail as a timeline: an icon for who acted, one sentence, the day. Six rows, then "Show all". */""}
function timeline(D,shown){
  const rows=D.feed.map((f)=>{const li=el('li','tl-'+f.tone+' by-'+(f.by||'code'),[el('span','tlic',ic(WHO_IC[f.by]||'shield-check')),el('div','tlb',[el('span','tlw',f.who),el('p','',f.text)]),el('time','num',dday(f.at))]);li.querySelector('time').dateTime=String(f.at||'');return li});
  const ol=el('ol','tline',rows);if(rows.length<=shown)return ol;
  rows.forEach((r,k)=>{if(k>=shown)r.hidden=true});
  const more=btn(t('cs.ov.show_newest',{n:rows.length}),'linkbtn','chevron-down');more.setAttribute('aria-expanded','false');
  more.onclick=()=>{const open=more.getAttribute('aria-expanded')!=='true';rows.forEach((r,k)=>{if(k>=shown)r.hidden=!open});more.setAttribute('aria-expanded',String(open));more.replaceChildren(ic('chevron-down'),open?t('cs.ov.show_less'):t('cs.ov.show_newest',{n:rows.length}))};
  return el('div','',[ol,more])}
async function overviewView(){
  ${/* 21 Nov (Max): the Overview on twelve columns (cloud/src/consoleOverviewPlus.ts); 26 Nov: its one layout. */""}
  return overviewNext();
}

${/* A company with nothing in it yet (21 Nov, the walk as a new company: an empty overview said only "Nothing waits for
   you"): four first steps, each a link to the page where it is done. Nothing here is ticked that the page cannot know. */""}
function startCard(m){
  const owner=m.scopes.includes('admin');
  const step=(n,icon,h,sub,href)=>{const a=el('a','st-step',[el('span','st-n',String(n)),el('span','st-ic',ic(icon)),el('span','st-b',[el('b','',h),el('span','sub',sub)]),ic('chevron-right')]);a.href=href;return a};
  return el('section','card startc rise',[el('div','dh',[el('h2','',t('cs.start.h')),el('p','sub',t('cs.start.sub'))]),el('div','st-steps',[
    step(1,'inbox',t('cs.start.invoices'),agClosed(m)?agGate(m,'g_page'):m.inbox?t('cs.start.invoices_sub')+' '+m.inbox:t('cs.start.invoices_sub'),'#/invoices'),
    owner?step(2,'users',t('cs.start.cfo'),t('cs.start.cfo_sub'),'#/settings?at=people'):null,
    step(owner?3:2,'bot',t('cs.start.ai'),t('cs.start.ai_sub'),'#/connections?at=claude'),
    step(owner?4:3,'link-2',t('cs.start.cx'),t('cs.start.cx_sub'),'#/connections')].filter(Boolean))])}

${/* --- Agents ------------------------------------------------------------------------------------------------------- */""}
const OUTCOME={paid:['circle-check','ok'],declined:['ban','bad'],asked:['scan-face','wait'],note:['circle-dot','info']};
function limitRow(icon,label,value,extra){return el('div','lim',[el('span','limic',ic(icon)),el('div','limb',[el('span','liml',label),extra||null]),el('b','limv num',value)])}
${/* The agent's record, as blocks for the closed line of its panel (cloud/src/agentWallet.ts openDrawer): its limits, what it
   may and may not do, its decisions, what it learns, its model and runs. */""}
function agentRecord(a,demo,live){
  let settings;
  if(a.card){const c=a.card;const C=cur(c.currency)+gap(c.currency);
    const spent=c.spent_month!==null&&c.spent_month!==undefined&&c.per_month?toCents(c.spent_month):null,cap=c.per_month?toCents(c.per_month):0;
    const mon=c.month?MONTHS[Number(c.month.slice(5,7))-1]+' '+c.month.slice(0,4):'';
    const bar=spent===null?null:(()=>{const m=el('span','lbar'+(spent>=cap?' full':''));const f=el('span','');f.style.width=(cap>0?Math.min(100,spent/cap*100):0).toFixed(1)+'%';m.append(f);m.setAttribute('role','img');m.setAttribute('aria-label',t('cs.agents.spent_of',{spent:C+cents(spent),cap:C+cents(cap),month:mon}));return m})();
    ${/* Two figures and what they are for, once: the card's back says the same. */""}
    const fig=(label,value,more)=>el('div','lf',[el('span','lf-l',label),el('b','lf-v num',value),more||null]);
    settings=el('div','lims',[el('h3','',t('cs.agents.limits_h')),el('div','lfs',[c.per_purchase?fig(t('cs.agents.lim_purchase'),C+amount(c.per_purchase)):null,
      c.per_month?fig(t('cs.agents.lim_month'),C+amount(c.per_month),spent===null?null:el('div','limm',[bar,el('span','sub',t('cs.agents.spent_of',{spent:C+cents(spent),cap:C+cents(cap),month:mon}))])):null,
      c.pays_for?el('div','lf',[el('span','lf-l',t('cs.agents.lim_merchants')),el('b','lf-w',c.pays_for)]):null]),
      el('p','fine',[ic('lock'),t('cs.agents.change_note')])]);
  }else settings=live&&live.card?null:el('p','sub',t('cs.agents.no_card'));
  const rules=el('div','rules',[el('div','',[el('h3','',t('cs.agents.may')),el('ul','can',a.may.map((x)=>el('li','',[ic('circle-check'),el('span','',x)])))]),
    el('div','',[el('h3','',t('cs.agents.may_not')),el('ul','cannot',a.may_not.map((x)=>el('li','',[ic('ban'),el('span','',x)])))])]);
  const dec=el('div','adec',[el('h3','',t('cs.agents.decisions')),a.decisions.length?el('ul','outs',a.decisions.map((d)=>{const o=OUTCOME[d.outcome]||OUTCOME.note;
    return el('li','',[el('span','obadge '+o[1],[ic(o[0]),t('cs.agents.out.'+(OUTCOME[d.outcome]?d.outcome:'note'))]),el('span','otext',[d.text.replace(/\s*\(code's fallback, no model\)$/,''),/fallback/.test(d.text)||/^(Purser's code|De code van Purser)\b/.test(d.decided_by||'')?el('small','sub',' · '+t('cs.agents.by_code')):null]),el('time','num',day(d.at)),precedentList(d.precedent)])})):el('p','sub',t('cs.agents.no_decisions'))]);
  ${/* The technical record, one click away: the Claude model, its runs, the rails, who decided each of the newest decisions. */""}
  const det=el('details','adet',[el('summary','',t('cs.agents.details')),el('div','agrid',[
    el('div','',[el('h3','',t('cs.agents.model')),a.models.length?el('p','mono',a.models.join(', ')):el('p','sub',t('cs.agents.no_model')),a.runs&&a.runs.total?el('p','sub',t('cs.agents.runs',{n:a.runs.total,k:a.runs.without_model})):null]),
    el('div','',[el('h3','',t('cs.agents.rails')),a.rails.length?el('p','',a.rails.join(', ')):el('p','sub',t('cs.agents.no_rail')),a.spent||a.declined?el('p','sub',t('cs.agents.moved',{n:a.spent,k:a.declined})):null]),
    el('div','',[el('h3','',t('cs.agents.decided')),el('ul','plain',a.decisions.filter((d)=>d.decided_by).map((d)=>el('li','sub',day(d.at)+' · '+d.decided_by)))]),
    a.status_since?el('div','',[el('h3','',t('cs.agents.status_h')),el('p','',tk('cs.agents.status.'+a.status,a.status)+' '+t('cs.agents.since',{day:day(a.status_since)}))]):null])]);
  return {rows:[settings,demo&&a.card&&!(live&&live.card)?el('p','fine',[ic('flask'),t('cs.agents.card_demo2')]):null,rules,dec],more:[[t('cs.agents.learn_h'),learnBlock(a,demo)],[t('cs.agents.details'),det.querySelector('.agrid')]]}}
${/* --- The agent's live sandbox card (14 Nov): last four only, live status and limits, newest authorizations with their ids;
   freeze, unfreeze, limits and a test purchase, each signed with the owner's own passkey over the exact action's hash. */""}
let cardMsg=null;
const eurc=(c)=>c===null||c===undefined?'—':cur('EUR')+gap('EUR')+cents(c);
async function cardAct(kind,agent,out){
  if(!hasPasskeys())throw new Error(t('cs.no_passkeys'));
  const r=await api('/v1/cards/actions',{method:'POST',body:{kind,agent}});const a=r.action;
  out.replaceChildren(el('div','cact',[el('b','',[ic('scan-face'),' '+t('cs.cards.sign_title')]),el('ul','plain',a.lines.map((l)=>el('li','',l))),el('p','fine mono',t('cs.cards.hash',{h:a.sha256.slice(0,16)}))]));
  let cred;try{cred=await navigator.credentials.get({publicKey:{challenge:fromB64u(a.challenge),rpId:CFG.rpId,userVerification:'required',timeout:120000}})}
  catch(e){throw new Error(e&&e.name==='NotAllowedError'?t('cs.stepup.cancelled'):(e&&e.message)||String(e))}
  return api('/v1/cards/actions/'+encodeURIComponent(a.id)+'/sign',{method:'POST',body:{credential_id:b64u(cred.rawId),assertion:assertionOf(cred)}});
}
function cardResultText(res){
  if(res.status!=='done')return [t('cs.cards.failed',{why:res.reason||''})+(res.awx_code?' ('+res.awx_code+')':''),'bad'];
  if(res.kind==='edge'&&res.tries){const w=(x)=>eurc(x.amount_cents)+' '+(x.approved?t('cs.cards.approved').toLowerCase():t('cs.cards.declined').toLowerCase()+(x.failure_reason?' ('+x.failure_reason+')':''));
    const held=res.tries.length===2&&res.tries[0].approved&&!res.tries[1].approved;return [t('cs.cards.edge_said',{said:res.tries.map(w).join(', ')}),held?'ok':'warn']}
  if(res.kind==='tidy')return [t('cs.cards.done.tidy',{n:(res.frozen||[]).length}),'ok'];
  if(res.tx)return [res.tx.approved?t('cs.cards.test_ok',{amt:eurc(res.tx.amount_cents)}):t('cs.cards.test_declined',{amt:eurc(res.tx.amount_cents),why:res.tx.failure_reason||res.tx.status}),res.tx.approved?'warn':'ok'];
  return [t('cs.cards.done.'+res.kind,{last4:res.card&&res.card.last4||''}),'ok'];
}
${/* The card itself is at the top of the panel (agentWallet.ts metalCard). This returns its parts, for the panel to place:
     main  the one button that stays open: freeze it or turn it on again, issue it, or set limits that differ right
     say   the one sentence that stays open, only when its limits are not the policy's
     out   where Face ID is asked and the answer said, beside that button
     acts  the other buttons; tech  what Airwallex says of it: both behind the closed line */""}
function liveCardPanel(x,CV,limitsShown){
  const out=el('div','cmsg'),all=[],acts=[];let main=null,say=null;out.setAttribute('aria-live','polite');
  if(cardMsg&&cardMsg.agent===x.agent){out.append(note(cardMsg.text,cardMsg.tone));cardMsg=null}
  const act=(kind,label,icon,cls)=>{const b=btn(label,cls||'',icon);all.push(b);b.onclick=async()=>{for(const q of all)q.disabled=true;out.scrollIntoView({block:'nearest'});
    try{const res=await cardAct(kind,x.agent,out);const [text,tone]=cardResultText(res);cardMsg={agent:x.agent,text,tone};await agentsView()}
    catch(e){if(e instanceof Expired)return;out.replaceChildren(note(e.message,'bad'));for(const q of all)q.disabled=false}};return b};
  const c=x.card,P=x.policy;
  const kids=[el('h3','',t('cs.cards.h'))];
  if(c){
    const active=c.status==='ACTIVE';
    if(!limitsShown)kids.push(el('div','lims',[limitRow('credit-card',t('cs.agents.lim_purchase'),eurc(c.per_tx_cents)),limitRow('calendar-range',t('cs.agents.lim_month'),eurc(c.monthly_cents))]));
    if(!x.in_sync)say=el('p','lc-say off',[ic('triangle-alert'),el('span','',t('cs.cards.out_of_sync',{per:eurc(P.per_tx_cents),month:eurc(P.monthly_cents)}))]);
    kids.push(x.in_sync?el('p','lc-say',[ic('circle-check'),el('span','',t('cs.cards.in_sync'))]):null,
      el('p','sub',(x.live?t('cs.cards.live_at',{at:stamp(x.read_at)}):t('cs.cards.not_live',{why:x.reason||''}))+' '+t('cs.cards.card_id',{id:c.card_id_last4})));
    if(CV.can_act){
      if(active)acts.push(act('freeze',t('cs.cards.freeze'),'snowflake'));
      else if(c.status==='INACTIVE')acts.push(act('unfreeze',t('cs.cards.unfreeze'),'circle-check'));
      if(!x.in_sync)acts.unshift(act('limits',t('cs.cards.sync'),'shield-check'));
      main=acts.shift()||null;
      if(active&&x.in_sync)acts.push(act('edge',t('cs.cards.edge',{amt:eurc(c.per_tx_cents),over:eurc((c.per_tx_cents||0)+1)}),'flask'));
      else if(active)acts.push(act('test',t('cs.cards.test',{amt:eurc((c.per_tx_cents||0)+500)}),'flask'));
      const stray=(x.older||[]).filter((o)=>!o.frozen).length;
      if(stray)acts.push(act('tidy',t('cs.cards.tidy',{n:stray}),'snowflake'));
    }
    if((x.older||[]).length)kids.push(el('div','',[el('h3','',t('cs.cards.older_h')),el('ul','plain',x.older.map((o)=>el('li','sub',t(o.frozen?'cs.cards.older_frozen':'cs.cards.older_active',{last4:o.last4||'····',per:eurc(o.per_tx_cents)}))))]));
    kids.push(el('h3','',t('cs.cards.recent')));
    kids.push(x.transactions.length?el('ul','outs ctx',x.transactions.map((tx)=>el('li','',[el('span','obadge '+(tx.approved?'ok':'bad'),[ic(tx.approved?'circle-check':'ban'),tx.approved?t('cs.cards.approved'):t('cs.cards.declined')]),
      el('span','otext',[(tx.merchant||t('cs.cards.merchant'))+' · '+eurc(tx.amount_cents),tx.failure_reason?el('small','sub',' · '+tx.failure_reason):null,el('small','sub mono',' · '+tx.id)]),el('time','num',stamp(tx.at))]))):el('p','sub',t('cs.cards.no_tx')));
  }else{
    kids.push(el('p','sub',t('cs.cards.none',{per:eurc(P.per_tx_cents),month:eurc(P.monthly_cents)})));
    if(CV.can_act)main=act('issue',t('cs.cards.issue'),'credit-card','primary');
  }
  if(!CV.on)kids.push(el('p','fine',[ic('lock'),t('cs.cards.off',{why:(CV.why||'').replace(/\s*\([a-z_]+\)$/,'')})]));
  else if(!CV.can_act)kids.push(el('p','fine',[ic('lock'),t('cs.cards.owner_only')]));
  kids.push(el('p','fine',[ic('lock'),t('cs.cards.never')]));
  const tech=el('section','lcard',kids);tech.setAttribute('aria-label',t('cs.cards.h')+', '+CV.label);return {main,say,out,acts,tech}}
${/* What the agent learns from the CFO's past decisions (14 Nov): the approval rate this month and last, counted from the
   records; the patterns it suggests, which change nothing until the CFO signs them. Never a trained model. */""}
function pct(r){return r===null||r===undefined?t('cs.agents.rate_none'):Math.round(r*100)+'%'}
function rateBar(tl,label){const n=tl.signed+tl.rejected;const m=el('span','rbar');const f=el('span','');f.style.width=(tl.rate===null?0:tl.rate*100).toFixed(1)+'%';m.append(f);
  return el('div','rrow',[el('span','rlab',label),m,el('span','num rval',n?t('cs.agents.rate_row',{rate:pct(tl.rate),signed:tl.signed,n}):t('cs.agents.rate_none'))])}
function caseLink(c){const txt=c.ref+(c.counterparty?' · '+c.counterparty:'')+(c.amount?' · '+(NL?nlNum(c.amount):c.amount):'')+' · '+c.outcome_words;
  if(c.invoice){const x=el('a','',txt);x.href='#/invoices/'+encodeURIComponent(c.invoice);return x}return el('span','',txt)}
function precedentList(p){if(!p||!p.cases.length)return null;
  return el('details','prec',[el('summary','',[ic(p.mode==='learned_from'?'sparkles':'clock'),t(p.mode==='learned_from'?'cs.agents.learned_from':'cs.agents.similar',{n:p.cases.length})]),
    el('ul','plain',p.cases.map((c)=>el('li','sub',[caseLink(c),c.why&&c.why.length?el('small','',' — '+c.why.join(', ')):null,c.reason?el('small','',' — '+c.reason):null])))])}
function learnBlock(a,demo){const L=a.learning;if(!L)return null;
  const rows=L.calibration.filter((r)=>r.all_time.signed+r.all_time.rejected>0);
  const other=L.calibration.reduce((o,r)=>({expired:o.expired+r.all_time.expired,refused:o.refused+r.all_time.refused,overridden:o.overridden+r.all_time.overridden}),{expired:0,refused:0,overridden:0});
  const mon=(m)=>MONTHS[Number(m.slice(5,7))-1]+' '+m.slice(0,4);
  return el('div','alearn',[el('h3','',[ic('sparkles'),t('cs.agents.learn_h')]),el('p','sub',t('cs.agents.learn_sub')),demo?el('p','fine',[ic('flask'),t('cs.agents.learn_demo')]):null,
    el('p','',L.cases?t('cs.agents.learn_cases',{n:L.cases}):t('cs.agents.learn_none')),
    rows.length?el('div','rates',[el('h4','',t('cs.agents.rate_h')),...rows.map((r)=>el('div','rgrp',[el('b','',r.kind.charAt(0).toUpperCase()+r.kind.slice(1)),rateBar(r.this_month,t('cs.agents.rate_this')+' · '+mon(r.month)),rateBar(r.last,t('cs.agents.rate_last')+' · '+mon(r.last_month))]))]):null,
    L.cases?el('p','fine',t('cs.agents.rate_note',{other:t('cs.agents.rate_other',other)})):null,
    L.suggestions.length?el('div','sugg',[el('h4','',t('cs.agents.sugg_h')),el('ul','plain',L.suggestions.map((s)=>el('li','',[ic(s.key?'zap':'circle-dot'),el('span','',s.text+' ('+s.evidence.join(', ')+')')]))),el('p','fine',[ic('lock'),t('cs.agents.sugg_note')])]):null])}
${/* The Agents page itself is the agent registry (cloud/src/consoleRegistry.ts agentsView, 13 Dec 2026). */""}

${/* --- Books --------------------------------------------------------------------------------------------------------
   The independent ledger check (partner review, 14 Nov): books close only when T:0 agrees. The numbers come from the
   page's config (cloud/src/t0Close.ts computes them from the recorded read-back); the words from the catalogue. */""}
function t0CloseCard(){
  const c=CFG.t0Close;if(!c)return null;
  const dl=el('a','',t('cs.books.t0_download',{n:c.entries}));dl.href=c.download;dl.rel='noopener';dl.target='_blank';
  const pg=el('a','',t('cs.books.t0_page'));pg.href=c.page;pg.rel='noopener';pg.target='_blank';
  return el('section','flat t0close'+(c.agrees?'':' bad'),[
    el('h2','',[ic(c.agrees?'circle-check':'triangle-alert'),t('cs.books.t0_h')]),
    ${/* CFO review, 14 Nov: whose books the check is of comes first (not this company's 31-entry ledger). */""}
    el('p','sub t0lead',t('cs.books.t0_lead')),
    el('p','says',c.agrees?t('cs.books.t0_agrees',{n:c.entries}):t('cs.books.t0_differs',{n:c.differences})),
    !c.agrees&&c.first?el('p','sub mono',c.first):null,
    el('p','',t('cs.books.t0_rule')),
    el('p','sub',t('cs.books.t0_src',{day:day(c.read_at)})),
    el('p','links',[dl,pg])])}
${/* One currency's balance sheet: liabilities plus equity (capital and this year's result) against assets, in cents. */""}
const sheetSides=(v)=>{const right=(v.liabilities_cents||0)+(v.equity_cents||0)+(v.result_cents||0);return {left:v.assets_cents||0,right,balanced:(v.assets_cents||0)===right}};
${/* The two sides as two bars on one scale: assets, and liabilities, capital and result stacked, each in its kind's colour. */""}
function bsBars(v,sd){const mx=Math.max(sd.left,sd.right,1),b=el('div','bsb');b.setAttribute('aria-hidden','true');
  for(const p of [[[v.assets_cents,'k1']],[[v.liabilities_cents,'k2'],[v.equity_cents,'k3'],[v.result_cents,'k4']]]){const r=el('span','');for(const [x,k] of p)if(x>0){const s=el('i',k);s.style.width=(x/mx*100).toFixed(2)+'%';r.append(s)}b.append(r)}return b}
${/* Ledger entries by posting date, then number, newest first. */""}
const byDateNewest=(es)=>es.slice().sort((a,b)=>String(b.posting_date).localeCompare(String(a.posting_date))||b.entry_id-a.entry_id);
async function booksView(){const onPage=running();
  title(t('cs.nav.ledger'));
  const now=new Date();const qs=[];for(let k=0;k<6;k++){const d=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-3*k,1));qs.push(d.getUTCFullYear()+'Q'+(Math.floor(d.getUTCMonth()/3)+1))}
  const pick=el('select','field');for(const v of qs){const o=el('option','',v);o.value=v;pick.append(o)}
  const vat=el('section','flat');const journal=el('section','flat');
  ${/* With an engine, its archive is one link away from the books. */""}
  const arch=(await engineStatus())?(()=>{const a=el('a','btn',[ic('file-text'),t('cs.eng.open_archive')]);a.href='#/archive';return a})():null;
  const end=arch?(()=>{const a=el('a','btn',[ic('circle-check'),meName()]);a.href='#/month-end';return a})():null;
  const bal=el('section','flat balance',[el('h2','',t('cs.books.balance')),el('p','sub',t('loading'))]);
  ${/* The top of the printed books: whose they are, of which day, and that it is test money. On paper only. */""}
  const paper=el('div','bk-top',[coMark(coName(ME.tenant.name)),el('div','',[el('b','',coName(ME.tenant.name)),el('span','',t('cs.nav.ledger')+', '+day(today)+(inSandbox(ME)||ME.demo?'. '+inLang(['Test money, made-up invoices.','Testgeld, verzonnen facturen.']):''))])]);
  ${/* The books as one PDF (QA, 14 Nov): this page, every journal entry in it, through the browser's own "Save as PDF"
     (print styles leave out the menus and buttons). No PDF code in the Worker: only the engine may carry it. */""}
  const pdfBtn=btn(t('cs.books.pdf'),'primary r','download');
  pdfBtn.onclick=()=>{if(typeof drawAll==='function')drawAll();const was=document.title;document.title=['Purser',t('cs.nav.ledger'),coName(ME.tenant.name),new Date().toISOString().slice(0,10)].join(' ');addEventListener('afterprint',()=>{document.title=was},{once:true});setTimeout(()=>window.print(),50)};let drawAll=null;
  ${/* The money at a glance (21 Nov): the cash position, money in and out per week, spend by agent and by rail, and when the
     open invoices fall due, from GET /v1/dashboard and the invoices; drawn once both are read. */""}
  const charts=el('div','bcharts-slot',[el('div','dgrid g2 chskel',[el('i',''),el('i','')]),el('span','vh',t('loading'))]);charts.setAttribute('aria-busy','true');
  Promise.all([api('/v1/dashboard'),api('/v1/invoices?limit=200')]).then(([D,inv])=>{charts.replaceChildren(booksCharts(D,inv.items||[]));charts.removeAttribute('aria-busy');requestAnimationFrame(()=>{for(const n of charts.querySelectorAll('.rise'))n.classList.add('in')})},(e)=>{charts.removeAttribute('aria-busy');if(!(e instanceof Expired))charts.replaceChildren(note(e.message,'bad'))});
  const second=ME&&ME.demo?recFold(inLang(['Purser\'s own test run, checked by a second ledger','De eigen testrun van Purser, nagekeken door een tweede grootboek']),[t0CloseCard()]):null;
  if(!onPage())return;view().replaceChildren(...[paper,head(t('cs.nav.ledger'),ME&&ME.demo?t('cs.books.demo_lede2'):t('cs.books.lede2'),[pdfBtn,end,arch].filter(Boolean)),el('p','fine printhint',t('cs.books.pdf_hint')),bal,recFold(inLang(['Money in and out','Geld erin en eruit']),[charts]),recFold(t('cs.vat_overview'),[vat]),recFold(t('cs.journal'),[journal]),recFold(inLang(['Files for your bookkeeper','Bestanden voor je boekhouder']),[exportsCard()],'no-print'),ME&&ME.demo?second:null].filter(Boolean));
  ${/* Purser's own recorded run and the demo company's ledger check: only in the demo company, never in someone's own books. */""}
  if(second)partnerBooks(second).catch(()=>{}); // "Booked in T:0" and its reconcile check (cloud/src/partnerView.ts)
  ${/* The balance sheet from the ledger (GET /v1/reports/balance), one block per currency: what the company owns, owes
     and is worth, and whether it balances. A block, not a table row, so nothing wraps on a phone (14 Nov). */""}
  api('/v1/reports/balance').then((b)=>{const blocks=[];for(const [c,v] of Object.entries(b.by_currency||{})){
      const row=(k,val,x)=>el('div','bsr '+x,[el('span','',t(k)),el('b','num',mc(c,val||0))]);
      ${/* Equity holds this year's result too (judge scan, 14 Nov: the result was missing, so the block did not add up).
         "Balanced" is said only when the figures shown add up here as well as in the ledger's own check. */""}
      const sides=sheetSides(v);
      blocks.push(el('div','bsc',[el('div','bsh',[el('b','',c),sides.balanced&&v.balanced?el('span','ast active',[ic('circle-check'),t('cs.books.balanced')]):el('span','ast revoked',t('cs.books.not_balanced'))]),
        row('cs.books.assets',v.assets_cents,'k1'),row('cs.books.liabilities',v.liabilities_cents,'k2'),row('cs.books.capital',v.equity_cents,'k3'),row('cs.books.result',v.result_cents,'k4'),
        el('div','bsr tot',[el('span','',t('cs.books.le_total')),el('b','num',mc(c,sides.right))]),bsBars(v,sides)]))}
    bal.replaceChildren(el('h2','',t('cs.books.balance')),el('p','sub',t('cs.books.balance_at',{day:day(b.to)})),blocks.length?el('div','bsheet',blocks):el('p','sub',t('cs.no_entries')));
    ${/* What is open and in no book (./read.ts insights): beside what is owed, so that the two add up. */""}
    api('/v1/insights').then((x)=>{const w=x.not_in_books;if(w)bal.append(el('p','bs-wait',[inLang(w.count===1?['1 bill waits for its supplier: ','1 factuur wacht op de leverancier: ']:[w.count+' bills wait for their supplier: ',w.count+' facturen wachten op hun leverancier: '])+Object.entries(w.cents).map(([c,n])=>mc(c,n)).join(' + ')+inLang([', not in the books. ',', niet in de boeken. ']),(()=>{const a=el('a','',inLang(['Open the bills','Open de facturen']));a.href='#/invoices?f=held';return a})()]))}).catch(()=>{})},
    (e)=>{if(!(e instanceof Expired))bal.replaceChildren(el('h2','',t('cs.books.balance')),note(e.message,'bad'))});
  async function drawVat(){
    const of=pick.value,v=await api('/v1/reports/vat?quarter='+encodeURIComponent(of));if(of!==pick.value)return;
    const tbl=el('table','table vat',[el('thead','',[el('tr','',[el('th','',t('cs.rubric')),el('th','sh',t('cs.vat.share')),el('th','r',t('cs.base')),el('th','r',t('dt.vat'))])])]);const tb=el('tbody','');
    const maxBase=Math.max(0,...Object.values(v.rubrics||{}).map(r=>Math.abs(r.base_cents||0)));
    const eur=(c)=>mc('EUR',c);
    ${/* CFO review, 14 Nov: with lines still without a VAT code (sales among them), a nil 5a or 5c is not known to be nil. */""}
    const owedOr=(c)=>v.uncoded_lines&&!c?t('cs.vat.incomplete',{n:v.uncoded_lines}):eur(c);
    const lr=(v0,l)=>{const d=el('td','r',v0);d.dataset.l=l;return d};
    for(const [k,r] of Object.entries(v.rubrics||{})){if(!r.base_cents&&!r.vat_cents)continue;tb.append(el('tr','',[el('td','',RUBRIC(k)),el('td','sh',meter(Math.abs(r.base_cents||0),maxBase)),lr(eur(r.base_cents),t('cs.base')),lr(eur(r.vat_cents),t('dt.vat'))]))}
    ${/* VAT a supplier abroad charged (13 Nov: German 19%): its own row, outside the Dutch return's boxes and not in 5b. */""}
    const fv=v.foreign_vat;if(fv&&fv.lines)tb.append(el('tr','',[el('td','',t('cs.vat_foreign',{n:fv.lines})),el('td','sh'),lr(eur(fv.base_cents),t('cs.base')),lr(eur(fv.vat_cents),t('dt.vat'))]));
    ${/* No rubric row: the quarter may still hold input VAT (5b), so "nothing" is said only when 5a and 5b are nil too. */""}
    if(!tb.children.length)tb.append(el('tr','',[el('td','',t(v.owed_5a_cents||v.input_5b_cents?'cs.no_rubrics':v.uncoded_lines?'cs.vat.none_coded':'cs.nothing_quarter')),el('td',''),el('td',''),el('td','')]));
    tb.append(el('tr','tot',[el('td','',el('b','',t('cs.owed_5a'))),el('td','sh'),el('td','r'),el('td','r',owedOr(v.owed_5a_cents))]),el('tr','tot',[el('td','',el('b','',t('cs.input_5b'))),el('td','sh'),el('td','r'),el('td','r',eur(v.input_5b_cents))]),el('tr','tot',[el('td','',el('b','',t('cs.balance_5c'))),el('td','sh'),el('td','r'),el('td','r',el('b','',owedOr(v.balance_5c_cents)))]));
    tbl.append(tb);
    vat.replaceChildren(...[el('div','form-row',[fld(t('cs.quarter'),pick)]),el('div','scroll',tbl),
      v.uncoded_lines?note(t('cs.uncoded',{n:v.uncoded_lines}),'warn'):null,el('p','fine',NL?t('cs.vat_notice'):(v.notice||t('cs.vat_notice')))].filter(Boolean));
  }
  pick.onchange=()=>drawVat().catch(e=>{if(!(e instanceof Expired))vat.append(note(e.message,'bad'))});
  ${/* Every entry (judge scan, 14 Nov: the first 30 by number left out the newest, though the balance sheet holds it), by
     posting date, newest first; 30 in view, the rest one click away. */""}
  const all=await everyPage('/v1/ledger/entries');const SHOWN=30;
  const drawJournal=(n)=>{const newest=byDateNewest(all);const more=newest.length>n?btn(t('cs.books.journal_all',{n:newest.length}),'linkbtn','chevron-down'):null;if(more)more.onclick=()=>drawJournal(newest.length);
    journal.replaceChildren(...[el('p','sub',t('cs.books.journal_sub2',{n:Math.min(n,newest.length),total:newest.length})),journalTable(newest.slice(0,n),t('cs.no_entries'),true),more,el('p','fine',t('cs.journal_note'))].filter(Boolean))};
  drawJournal(SHOWN);drawAll=()=>drawJournal(all.length);
  await drawVat();
}

${/* --- An invoice, as a document ------------------------------------------------------------------------------------ */""}
const readIsAi=(r)=>!!r&&!${JSON.stringify(NOT_A_MODEL)}.includes(String(r));
${/* EU AI Act Art. 50 and the pilot agreement: what a model wrote or read says so, for people and (data-ai-generated) for machines. */""}
const aiLine=(words)=>{const p=el('p','ai-line',[ic('sparkles'),el('span','',words)]);p.setAttribute('data-ai-generated','true');return p};
${/* One thing a check found, and under it the recorded text where the words leave it out (findingRest): a Dutch page hides no figure, no other bill and no reason. */""}
const findLine=(f,word)=>{const p=wyPlain(f);if(p)return el('div','',[el('b','',word+': '),p,wyExact(f.detail,false)]);const rest=findingRest(f);return el('span','',[el('b','',word+': '),finding(f),rest?el('br'):null,rest?el('span','sub',t('finding.recorded')+': '+rest):null].filter(Boolean))};
${/* The accrual that stands: a booking a person changed is taken back by a later entry, and posted anew (src/ledger/feed.ts). */""}
const standsFor=(entries)=>(entries||[]).filter((e)=>/^ap-accrual\|/.test(e.source_key||'')&&!entries.some((x)=>x.reverses===e.entry_id)).pop();
${/* The invoice as a document: the supplier, its numbers and dates, the lines as the ledger booked them (net, VAT code,
   VAT), and the totals as read. Without a booking yet, one line: the invoice's own subtotal and VAT. */""}
function invoiceDoc(i,entries){
  const r=i.reading||{};const c=r.currency||i.currency||'';
  ${/* A credit note's amounts are money owed back: a minus on every one (./consoleFix.ts maI). */""}
  const m1=(v)=>v?maI({doc_kind:i.doc_kind,currency:c,total:v}):'–';
  const acct=r.iban?'IBAN '+String(r.iban):r.account_number?t('dt.account')+' …'+String(r.account_number).slice(-4):(i.iban_last4?'…'+i.iban_last4:'');
  const accrual=standsFor(entries);
  ${/* The cost lines (accounts 4 to 9) on either side: a credit note books them as credits, shown as a minus. */""}
  const lines=accrual?accrual.lines.filter((l)=>/^[4-9]/.test(l.account)):[];
  const tb=el('tbody','');const lab=(td,l)=>{td.dataset.l=l;return td};
  if(lines.length)for(const l of lines){const sg=l.debit_cents?1:-1;tb.append(el('tr','',[el('td','',[el('span','',l.memo?data('memo',l.memo):l.account),el('span','sub',t('cs.inv.account',{a:l.own_account||l.account})+(l.vat_code?' · '+vatWord(l.vat_code):''))]),lab(el('td','r num',mc(l.currency,sg*((l.debit_cents||l.credit_cents)-(/^P(9|21)N$/.test(l.vat_code||'')?Math.abs(l.vat_cents||0):0)))),t('cs.inv.net')),lab(el('td','r num',l.vat_cents?mc(l.currency,sg*Math.abs(l.vat_cents)):'–'),t('cs.inv.vat_amt'))]))}
  else tb.append(el('tr','',[el('td','',[el('span','',t('cs.inv.whole')),el('span','sub',entries===null?t('loading'):entries.length?t('cs.inv.as_read'):t('cs.inv.not_booked'))]),lab(el('td','r num',m1(r.subtotal)),t('cs.inv.net')),lab(el('td','r num',m1(r.tax)),t('cs.inv.vat_amt'))]));
  const tot=el('dl','totals',[el('dt','',t('dt.subtotal')),el('dd','num',m1(r.subtotal)),el('dt','',t('dt.vat')),el('dd','num',m1(r.tax)),el('dt','grand',t('dt.total')),el('dd','grand num',m1(r.total||i.total))]);
  const meta=(k,v)=>v?el('div','',[el('span','',k),el('b','',v)]):null;
  return el('section','card paper',[readIsAi(i.read_by)?aiLine(t('cs.inv.ai_read')):null,
    el('div','pp-top',[el('div','pp-from',[av(r.vendor||i.vendor),el('div','',[el('b','',r.vendor||i.vendor||t('unknown_supplier')),r.vat_id?el('span','sub',t('cs.vat_number')+' '+r.vat_id):null,acct?el('span','sub mono',[...evEnds(acct),r.bic?' · BIC '+r.bic:'',r.bank_country?' · '+r.bank_country:'']):null])]),
      el('div','pp-title',[el('span','',isCn(i)?fxw('credit_h'):t('cs.invoice')),el('b','num',r.invoice_no||i.invoice_no||t('no_number'))])]),
    el('div','pp-meta',[meta(t('dt.invoice_date'),day(r.issue_date||i.issue_date)),meta(t('dt.due_date'),day(r.due_date||i.due_date)),meta(fxw('credits'),i.credits_no),meta(t('dt.reference'),r.reference),meta(t('dt.booked_to'),lines.length?[...new Set(lines.map((l)=>(l.own_account||l.account)+(l.cost_centre?' · '+l.cost_centre:'')))].join(', '):i.gl_account?(i.gl_account+(i.cost_centre?' · '+i.cost_centre:'')):''),meta(t('cs.inv.our_ref'),i.id)]),
    el('div','scroll',el('table','table lines',[el('thead','',el('tr','',[el('th','',t('cs.inv.line')),el('th','r',t('cs.inv.net')),el('th','r',t('cs.inv.vat_amt'))])),tb])),tot])}
${/* Why its payment was paid this way, or refused (GET /v1/invoices/{id} rationale: the payment.rationale record as stored):
   (where the money is, the page's head says and this card does not); short sentences on the page (whyOf, ./consolePayment.ts), and the runner's own full ones, with the policy's key, the hash and
   the account, in the fold of steps and ids (whyRecord, src/servers/rationaleWords.ts). Null before there is one. */""}
const whyHas=(i)=>{const w=i.rationale;return w&&w.funding&&w.rail&&w.rule?w:null};
function whyCard(i){const why=whyHas(i);if(!why)return null;const paid=i.status==='paid'||!!i.paid_at,o=why.outcome,bad=o!=='executed';
  return el('div','card panel why',[el('h2','',[pmw(paid?'w_h':bad?'w_h_not':'w_h_way'),...(paid||!bad?[]:[' ',el('span','pill',pmw(o==='failed'?'w_failed':'w_stopped'))])]),dl(whyOf(why))])}
function whyRecord(i,bank){const why=whyHas(i);if(!why)return null;const ww=rationaleWords(why),W=WHY_LABELS[L.lang==='nl'?'nl':'en'];
  return el('div','card panel why-rec',[el('h2','',pmw('w_rec')),dl([[W.funding,ww.funding],[W.rail,bank==='airwallex'?ww.rail:String(ww.rail).replace(/\bAirwallex\b/g,pmw(bank==='simulated'?'w_bank':'w_bank_any'))],
    [W.rule,cap(ww.rule)+(why.rule.policy_version!=null?' · '+W.policy+why.rule.policy_version:'')],[W.approval,why.approval?cap(ww.approval)+' · '+stamp(why.approval.at):W.none],[W.replaced,cap(ww.replacement)],[W.refused,cap(ww.refused)]])])}
${/* What Purser would do (18 Dec 2026): a pilot company's own invoice, blocked only because its bank account is real (the
   sandbox pays test accounts only), says what Purser would do with it if it were live. Words only: nothing is filed,
   signed or paid from here, and the reason is the finding's own words, shown as text. */""}
const WOULD_IC={pay_alone:'circle-check',ask_cfo:'scan-face',hold:'triangle-alert',wait:'clock',block:'octagon-x'};
function wouldCard(v,may){const w=v&&v.would;if(!w)return null;const c=v.practice_copy,own=ownSays(v),free=['pay_alone','ask_cfo'].includes(w.route)||(w.route==='wait'&&w.code==='new_supplier');
  ${/* A practice copy (POST /v1/sandbox/copies): a new invoice on a test account to try the signing with; this one is not touched. */""}
  let next=null;const said=el('div','');said.setAttribute('role','status');
  if(c&&c.id){const go=el('a','btn primary',t('cs.would.copy_go'));go.href='#/invoices/'+encodeURIComponent(c.id);next=el('div','acts',go)}
  else if(may&&free&&w.copy)next=el('p','fine',t(w.copy==='amount'?'cs.would.copy_amount':'cs.would.copy_currency'));
  else if(may&&free){const b=btn(t('cs.would.copy_mk'),own?'':'primary','copy');b.id='practice-copy';b.onclick=async()=>{b.disabled=true;said.replaceChildren();
    try{const r=await api('/v1/sandbox/copies',{method:'POST',body:{invoice_id:v.id}});engineStale();location.hash='#/invoices/'+encodeURIComponent(r.invoice.id)}
    catch(e){b.disabled=false;if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}};next=el('div','',[el('p','sub',t('cs.would.copy_sub')),el('div','acts',b)])}
  ${/* What it says of the invoice itself stands in its own card (./consolePaidElsewhere.ts); here only the practice copy. */""}
  if(own)return next?el('div','card panel would',[el('h2','',t('cs.would.copy')),next,said]):null;
  return el('div','card panel would would-'+w.route,[el('div','would-h',[el('span','would-ic',[ic(WOULD_IC[w.route]||'info')]),el('div','',[el('span','would-eye',t('cs.would.h')),el('b','',t('cs.would.'+w.route))])]),
    w.reason||w.code?el('p','would-why',cap(finding({code:w.code,detail:w.reason||''}))+'.'):null,el('p','fine',t('cs.would.sandbox')),next||(c||free?null:el('p','fine',t('cs.would.copy_held'))),said])}
${/* The discount the supplier prints for paying early (src/ap/printedDiscount.ts): its own line beside what it comes to.
   Words only; the engine gives none for a held bill or one whose day has passed. */""}
function discountCard(v){const d=v&&v.printed_discount;if(!d)return null;
  return el('div','card panel disc',[el('h2','',t('cs.disc.h',{day:nb(day(d.until)),keep:ma(v.currency,d.keep)})),
    el('p','',t(d.kind==='surcharge'?'cs.disc.p_sur':'cs.disc.p',{pay:ma(v.currency,d.pay),total:ma(v.currency,v.total)})),
    el('p','disc-line',[t('cs.disc.says')+' ',el('q','',d.line)]),
    d.check_first?el('p','',el('b','',t('cs.disc.new'))):null,d.purser_pays_all?el('p','',t('cs.disc.full')):null])}
${/* On the copy itself: what it is, and the way back to the invoice it was made of. */""}
function copyCard(v){const c=v&&v.practice_copy;if(!c||!c.of)return null;const a=el('a','',t('cs.copy.of'));a.href='#/invoices/'+encodeURIComponent(c.of);
  return el('div','card panel copy-of',[el('h2','',t('cs.copy.h')),el('p','',[t('cs.copy.p',{id:c.of})+' ',a]),v.vendor?el('p','fine',t('cs.copy.who',{who:v.vendor})):null])}
` + WHO_SAID_JS + SELF_PAID_JS + String.raw`
${/* The thread of its steps (./consoleTrace.ts) stands under the head: read beside the page, put in when the page stands. */""}
async function invoiceView(id,step){const thread=invoiceThread(id,step);
  const live=running();title(t('cs.invoice'));
  ${/* With an engine, its own view of this invoice too: what it can do with it is the engine's to say, not the read model's. */""}
  ${/* Read beside each other, in one round (28 Dec 2026): the engine's own answers are asked for where there may be one, and count only when it is there. */""}
  let bank=null;const may=CFG.engine&&!S.guest,readBank=async()=>{bank=may?bankOf(await awxView(true),id):null};
  const [eng,i,ev0]=await Promise.all([engineStatus(),api('/v1/invoices/'+encodeURIComponent(id)),may?api('/v1/engine/invoices').catch((e)=>{if(e instanceof Expired)throw e;return null}):null,readBank()]);if(!live())return;
  let engNow=eng;const ev=eng?ev0:null;if(!eng)bank=null;
  title(t('cs.invoice')+' '+i.id);${/* The title stays in the browser's history, also after logging out: no supplier in it (28 Dec 2026). */""}
  const back=wlOn()?wlBack():el('a','back',[ic('arrow-left'),' '+pmw('all')]);if(!wlOn())back.href='#/invoices';
  let cur0=i,entries=null;
  const mine=ev&&(ev.items||[]).find((x)=>x.id===id);let req=mine&&mine.proposal||null,evs=null;
  const held=()=>!!(mine&&mine.same_invoice&&mine.same_invoice.held&&['ready','waiting_cfo'].includes(cur0.status));
  const isCopy=!!(mine&&mine.practice_copy&&mine.practice_copy.of);let ruled=()=>{},top=detailTop(i,req,held(),bank,engNow,isCopy),paper=invoiceDoc(i,null);
  threadSay(id,{head:()=>{const d=top.querySelector('.dst');if(d)d.textContent=headSays(cur0,req,held(),bank,engNow);const c=$('#pay');if(c&&c.told)c.told()}});
  ${/* What happened goes into the thread, each fact in its own step (./consoleTrace.ts), and in full behind the last line. */""}
  const hap=el('div','hap');const drawHap=async(fresh)=>{if(eng&&(fresh||!evs))evs=await allEvents();if(!live())return;const rows=happenedOf(cur0,evs,{...(mine||{}),proposal:req,bank});hap.replaceChildren(happenedCard(rows));threadSay(id,{rows})};
  const tellWhy=()=>{const w=whyHas(cur0),y=w&&cur0.status==='paid'?whyOf(w):null,acc=standsFor(entries);
    threadSay(id,{signed:y?[y[2]]:[],paid:y?[y[0],y[1]]:[],booked:acc&&cur0.status!=='rejected'&&acc.posting_date?[[t('cs.invoice'),t('cs.inv.booked_since',{day:day(acc.posting_date)})]]:[]})};
  ${/* With an engine, a paid invoice shows its proof (paid, booked, archived) where the payment card was: first. */""}
  let proof=eng&&i.status==='paid'?proofCard(i):null;let stack=null;
  const redraw=()=>{const nt=detailTop(cur0,req,held(),bank,engNow,isCopy),np=invoiceDoc(cur0,entries);ruled(nt);top.replaceWith(nt);paper.replaceWith(np);top=nt;paper=np;tellWhy()};
  const jr=el('div','card panel journal-for',[el('h2','',t('cs.books.journal_for')),el('p','sub',t('loading'))]);
  const readJournal=()=>api('/v1/books/invoices/'+encodeURIComponent(id)+'/journal').then((j)=>{entries=j.items||[];jr.replaceChildren(el('h2','',t('cs.books.journal_for')),journalTable(entries,t('cs.books.no_journal')));if(top.isConnected)redraw()},(e)=>{if(!(e instanceof Expired))jr.replaceChildren(el('h2','',t('cs.books.journal_for')),note(e.message,'bad'))});
  ${/* The read model again, once the engine filed or paid it: the head (its status chip), the trail and the proof follow. */""}
  const again=async()=>{const j=await api('/v1/invoices/'+encodeURIComponent(id));if(!top.isConnected)return;cur0=j;if(fresh&&ways&&j.status!=='needs_vendor')ways.remove();if(out&&!closed)out.hidden=!ouOpen(j.status)&&j.status!==i.status;[,engNow]=await Promise.all([readBank(),eng?engineStatus():engNow]);await drawNote();redraw();readJournal();if(TH&&TH.isConnected)TH.again();drawHap(true).catch(()=>{});tellSaid();
    if(!eng||j.status!=='paid')return;
    if(pay)for(const x of pay.querySelectorAll('.acts'))x.remove();
    if(proof){await proof.refresh(j);return}
    proof=proofCard(j);if(pay&&pay.isConnected)pay.after(proof);else stack.prepend(proof)};
  ${/* Once a person signed it, its note goes first (cloud/src/consoleNote.ts); while there is still something to press (send it,
     confirm it, cancel it), under that card: to share or print a note is never above it. */""}
  const noteAt=el('div','note-at');noteAt.hidden=true;
  const drawNote=async()=>{const pid=eng&&(cur0.proposal_id||(req&&req.id));if(!pid)return;const p=await noteOf(pid);if(!p||!live())return;req=p;if(stuck){stuck.look(p,bank,engNow);if(whyEl)whyEl.hidden=!!p.again&&['unknown','mismatch','at_bank'].includes(p.again.state)}if(p.signed_note){noteAt.replaceChildren(signedNote(p.signed_note));noteAt.hidden=false;if(cur0.status==='paid'||!pay)(cur0.status==='paid'?$('#thread')||top:split).after(noteAt);const z=$('#pay-seal');if(z)z.remove()}};
  ${/* o.write: who files the payment (admin); o.approve: who approves it (approve: the CFO, or an owner of a company with no CFO). */""}
  const who=await me();if(!live())return;
  ${/* Who paid it, or why it did not pay itself (./selfPayView.ts): in the head, so it is read before the steps. */""}
  const byRule=(t)=>{const l=selfPaySaid(mine,cur0.status,who.scopes.includes('approve'));if(l)t.append(l)};byRule(top);ruled=byRule;
  const pay=mine?payCard({inv:mine,eng,write:who.scopes.includes('admin'),approve:who.scopes.includes('approve'),owner:who.kind==='session'&&who.role==='owner'&&!who.demo,ownerApproves:who.approves==='owner_without_cfo',moved:again,unsettled:()=>cur0.unsettled,double:()=>cur0.double,two:()=>['ready','waiting_cfo'].includes(mine.status)?askTwo(id,cur0.double,who.kind==='session'&&!who.demo&&!who.via&&(who.scopes.includes('ap')||who.scopes.includes('admin')),route):null}):null;
  ${/* Signed, and it did not go through (./consolePilotOps.ts): why, and Try again only while nothing of it can have left.
     While nobody knows whether it was paid, "Why it was not paid" stays away. */""}
  const whyEl=whyCard(i),stuck=mine&&pay?payAgain({write:who.scopes.includes('admin'),fresh:async()=>{engineStale();await route()}}):null;
  ${/* Another supplier's invoice with the same number and total: both side by side, before the payment (./consoleHolds.ts). */""}
  const reread=async()=>{engineStale();await engineCall('/v1/engine/sync',{method:'POST'}).catch(()=>{});await route()};
  ${/* Held for its account: the call, and its note (./consoleBillCall.ts). An earlier "that is not our account" goes first, for everyone. */""}
  const denied=mine?billDenied(mine.account_denied,id,{vendor:mine.vendor,owner:who.kind==='session'&&who.role==='owner'&&!who.demo&&!who.via&&!!(eng&&eng.my_passkey)}):null,call=mine&&mine.hold&&mine.hold.next==='callback'&&who.kind==='session'&&!who.demo&&who.scopes.some((s)=>CB_WORK.includes(s))?billCallAt(id,{owner:who.scopes.includes('admin'),key:!!(eng&&eng.my_passkey),may:who.scopes.includes('approve')||who.scopes.includes('admin'),own:!!ownSays(mine)}):null;
  ${/* What a person can do while the checks hold it (./consoleWays.ts): before everything else on the page. */""}
  ${/* A credit note is no bill to pay or to hold: one question of its own (./consoleCredit.ts), in place of the ways out of a hold. */""}
  const credit=mine?creditCard(mine,{may:who.kind==='session'&&!who.demo&&!who.via&&(who.scopes.includes('ap')||who.scopes.includes('admin')),moved:reread}):null;
  const ways=mine&&!credit?waysCard(mine,{may:who.kind==='session'&&!who.demo&&!who.via&&(who.scopes.includes('ap')||who.scopes.includes('admin')),owner:who.kind==='session'&&who.role==='owner'&&!who.demo,stopped:stopOn(eng),call,moved:reread,${/* The question to its supplier was asked or closed: whose turn it is moved, in the column beside it and in the menu. */""}asked:()=>{tellSaid();navCountSoon()}}):null;
  ${/* What was worked out of it before anybody opened it (./consoleCase.ts): on top, and the card of the ways out behind it. */""}
  const solved=casePart(mine,{may:who.kind==='session'&&!who.demo&&!who.via&&(who.scopes.includes('ap')||who.scopes.includes('admin')),moved:reread},ways);
  const kept=holdSaid(),isOwner=who.kind==='session'&&who.role==='owner'&&!who.demo,twin=mine?holdsCard(mine.same_invoice,{owner:isOwner,also:correctionShown(mine),moved:reread}):null;
  ${/* Its own supplier says it is wrong, or sent it to put another one right (./consoleHolds.ts correctionCard). */""}
  const put=mine?correctionCard(mine,ev.items,{owner:isOwner,moved:reread}):null;
  const fs=i.findings||[],shut=openHold(i,mine,req);const fl=el('ul','findings');
  if(held())fl.append(el('li','review',[ic('triangle-alert'),el('span','',how('h')+'.')]));else if(shut){if(!fs.length||req&&(req.supplier_collects||req.payee_frozen))fl.append(el('li','review',[ic('triangle-alert'),el('span','',(req&&req.supplier_collects?tcw('c_debit'):req&&req.payee_frozen?tcw('c_frozen'):heldWhy(i))+'.')]))}else if(!fs.length)fl.append(el('li','ok',[ic('circle-check'),el('span','',t('cs.all_passed'))]));
  ${/* What holds it stands in the card on top: here only what that card does not say. */""}
  const told=new Set((ways||credit)&&mine.hold?mine.hold.reasons.map((r)=>r.code+'\n'+r.detail):[]),more=ownFindings(i).filter((f)=>!told.has(f.code+'\n'+f.detail)&&!(f.code==='new_supplier'&&newSup(mine)));
  const quoted=new Set(ways&&mine.hold?mine.hold.reasons.map(waysQuote).filter(Boolean):[]);
  for(const f of more){const m=RES[f.level]||['circle-minus',f.level],q=waysQuote(f);fl.append(el('li',f.level,[ic(m[0]),findLine(quoted.has(q)?{...f,detail:NL?'':f.detail.split(': "'+q+'"').join('')}:f,m[1])]))}
  const checks=(ways||credit||more.length<fs.length)&&!more.length&&!held()?null:el('div','card panel',[el('h2','',t('dt.checks')),fl,printChecksBtn(()=>({i:cur0,mine,passed:!fs.length&&!held(),state:payState(cur0,req,held(),bank,engNow),rows:happenedOf(cur0,evs,{...(mine||{}),proposal:req,bank})}))]);if((ways||credit)&&pay&&pay.dataset.idle==='true')pay.hidden=true;
  const getDoc=btn(t('cs.download'),'','download');
  getDoc.onclick=async()=>{getDoc.disabled=true;try{await download('/v1/invoices/'+encodeURIComponent(id)+'/document',(i.invoice_no||i.id).replace(/[^\w.-]+/g,'_')+'.pdf')}catch(e){if(!(e instanceof Expired))getDoc.after(note(e.message,'bad'))}finally{getDoc.disabled=false}};
  ${/* How it is booked, and "Change booking" for whoever does the books (./consoleBookCodes.ts). */""}
  const booked=el('div','bk-at');booked.hidden=true;(isCn(i)&&!cnIn(i)?Promise.resolve(null):bookingCard(id,again)).then((c)=>{if(c){booked.replaceChildren(c);booked.hidden=false}}).catch(()=>{});
  const pages=el('div','pages',[el('p','wait',t('drawing_document'))]);
  const besides=!!ways&&waysFixed(mine.hold),fresh=newSup(mine);
  ${/* Who said what (./consoleWhoSaid.ts): asked for once the page stands, and again when the invoice moved. First beside a held invoice, under what a person can do; after the payment's card otherwise. */""}
  const isHeld=()=>['blocked','needs_review','needs_vendor'].includes(cur0.status)&&!cnIn(cur0),early=isHeld()&&!fresh,saidAt=el('div','who-at'),saidRest=el('div','');saidAt.hidden=true;
  const tellSaid=()=>wsIn(id,saidAt,saidRest,isHeld(),(role)=>who.kind==='session'&&!who.demo&&(role==='cfo'?who.scopes.includes('approve'):role==='owner'?who.role==='owner':who.scopes.includes('ap')||who.scopes.includes('admin')));
  ${/* Paid by card, direct debit or from the firm's own bank (./consolePaidElsewhere.ts): closes the bill, never pays it. */""}
  const oo={may:who.kind==='session'&&!who.demo&&!who.via&&(who.scopes.includes('ap')||who.scopes.includes('admin')),moved:reread},own=ownBillCard(mine,oo),out=mine?outsideCard(mine,oo):null,closed=!!out&&out.dataset.state==='closed';
  const doc=el('div','card docv',[el('div','bar2',[ic('file-text'),el('span','fn',t('cs.as_received')),getDoc]),who.demo?el('p','demo-day',pmw('demo_day')):null,pages].filter(Boolean));doc.id='as-received';
  ${/* The payment card where the person acts, or the proof once paid, first; then the checks, the entries it produced; the
     panel "At work" last; without an engine, the note that the phone approves. On a phone this column comes first.
     24 Dec 2026: the page says a thing once. What happened stands in the thread's steps; the same in full, why it was paid,
     the journal, the bank's ids and the engine's steps are one closed line at the end. Why it was not paid stays in sight.
     What was read wrong (./consoleFix.ts): a card here while it is held, one quiet line under the invoice otherwise. */""}
  const fix={listed:besides,may:who.kind==='session'&&(who.scopes.includes('ap')||who.scopes.includes('admin')),moved:async()=>{engineStale();await route()}},line=mine?fixLine(i,mine,fix):null;
  ${/* What a person changed is compared with the document: the card that asks for it stands beside the page as it came in. */""}
  const whyBad=!!whyEl&&(i.status!=='paid'||whyHas(i).outcome!=='executed'),clean=!!checks&&!fs.length&&!held()&&!shut;
  stack=el('div','stack'+(pay||proof||besides||own||out||credit?'':' later'),[besides?ways:null,credit,own,early?saidAt:null,closed?out:null,wouldCard(mine,who.kind==='session'&&!who.demo&&(who.scopes.includes('ap')||who.scopes.includes('admin'))),discountCard(mine),fixCard(i,mine,fix),copyCard(mine),stuck,pay,fresh?ways:null,closed?null:out,pay?noteAt:null,proof,whyBad?whyEl:null,early?null:saidAt,clean||own?null:checks,booked,pay||proof||own||out||credit||['paid','paid_elsewhere','rejected'].includes(i.status)?null:note(t('cs.approved_on_phone')),mine?null:doc].filter(Boolean));
  const rest=el('details','td-rest inv-rest',[el('summary','',el('h2','',tcw('rest'))),el('div','split2',[saidRest,hap,whyBad?null:whyEl,eng&&(i.proposal_id||mine&&mine.proposal)?dossierCard(id):null,clean?checks:null,jr,whyRecord(i,bank),eng?awxCard(id):null,pay||proof?workPanel(id):null])]);
  const split=el('div','split inv',[el('div','docs',besides?[doc,paper]:[paper,line,mine?doc:null].filter(Boolean)),stack]);
  ${/* On a phone the column to act in stands first (console.ts, order): there the keyboard and a screen reader meet it first too. */""}
  if(!stack.matches('.later')&&matchMedia('(max-width: 980px)').matches)split.prepend(stack);
  view().replaceChildren(...[back,kept,top,solved,denied,pay?null:noteAt,put,besides||fresh?null:ways,ways?null:call,twin,split,rest].filter(Boolean));__MORE_INVOICE__
  ${/* Nobody signed it in its time: the invoice is free again (./everyone.ts ranOut). */""}
  if(mine&&mine.status==='waiting_cfo')ranOut([mine.proposal],()=>top.isConnected,()=>route());
  ${/* From the end of a test to the card with the button (./consoleOwn.ts ownEnd): on a phone it stands below the first screen. */""}
  const to=/[?&]at=(pay|ways)$/.exec(location.hash);if(to)setTimeout(()=>{if(!live())return;history.replaceState(null,'',location.hash.split('?')[0]);const n=document.getElementById(to[1]);if(n&&matchMedia('(max-width: 860px)').matches)n.scrollIntoView({block:'start'});else scrollTo(0,0)})
  readJournal();tellWhy();drawNote().then(()=>{if(live())redraw()}).catch(()=>{});drawHap().catch(()=>{});tellSaid();
  if(pay||proof)WORK.onEvents=(evs)=>{if(evs.some((e)=>e.event==='vault.filed'||(e.event==='ap.status'&&e.fields&&e.fields.status==='paid')))again().catch(()=>{})};
  drawPdf('/v1/invoices/'+encodeURIComponent(id)+'/document',pages,t('cs.invoice_drawn'));
  ${/* The six steps are a payment's; a credit note has none. */""}
  if(!isCn(i))await thread();
}

${/* --- Tokenisation (14 Nov, Max: "an intensive upgrade") ---------------------------------------------------------------
   The invoice token's life as five stages (each the record's own transactions; a stage opens to its hashes, with copy; no
   explorer link: the testnet no longer returns them, src/ui/testnetNote.ts), its key facts, where the money went, and the sandbox cards as card tiles. Every value from the records. */""}
const TOK_IC={minted:'sparkles',offered:'arrow-right',financed:'wallet',approved:'circle-check',settled:'zap'};
const copyBtn=(text)=>{const b=btn(t('cs.claude.copy'),'mini','copy');b.onclick=async()=>{try{await navigator.clipboard.writeText(text);b.replaceChildren(ic('circle-check'),t('cs.copied'))}catch(x){}};return b};
function tokLife(tok){
  const panel=el('div','tpanel');panel.hidden=true;
  const nodes=tok.stages.map((s,k)=>{const b=el('button','tnode'+(s.on_chain?' on':''),[el('span','tni',ic(TOK_IC[s.key]||'circle-dot')),el('b','',tk('cs.tok.stage.'+s.key,s.label)),s.at?el('span','sub',stamp(s.at)):null,s.on_chain?el('span','tchain',[ic('check'),t('cs.tok.on_chain')]):null]);
    b.type='button';b.setAttribute('aria-expanded','false');b.setAttribute('aria-controls','tpanel');b.style.setProperty('--i',String(k));
    b.onclick=()=>{const open=b.getAttribute('aria-expanded')!=='true';for(const x of row.querySelectorAll('.tnode'))x.setAttribute('aria-expanded','false');
      if(!open){panel.hidden=true;return}b.setAttribute('aria-expanded','true');
      panel.replaceChildren(el('h3','',tk('cs.tok.stage.'+s.key,s.label)),el('ul','thash',s.txs.map((x)=>el('li','',[el('span',x.status==='success'?'ok':'bad',ic(x.status==='success'?'circle-check':'triangle-alert')),el('span','tw',[x.what,el('span','sub',stamp(x.at))]),el('code','',shortHash(x.hash)),copyBtn(x.hash)]))));panel.hidden=false};
    return b});
  panel.id='tpanel';
  const row=el('div','tlife',[el('span','tprog'),...nodes]);
  const done=tok.stages.filter((s)=>s.on_chain).length;row.style.setProperty('--done',String(done/Math.max(1,tok.stages.length)));
  return el('div','',[row,el('p','fine thint',t('cs.tok.tap_hint')),panel])}
function tokFlow(tok){
  const F=tok.facts,u=F.face_value.unit;
  const party=(icon,name)=>el('span','tparty',[ic(icon),name]);
  const arrow=(what)=>el('span','tarrow',[el('span','ta-l',what),el('span','ta-h')]);
  return el('div','tflow',[
    el('div','tfr',[party('landmark',t('cs.tok.p.financier')),arrow(t('cs.tok.f.advance',{amt:amount(F.discount.price)+' '+u})),party('receipt',t('cs.tok.p.creditor'))]),
    el('div','tfr',[party('wallet',t('cs.tok.p.debtor')),arrow(t('cs.tok.f.face',{amt:amount(F.face_value.amount)+' '+u})),party('landmark',t('cs.tok.p.holder'))]),
    el('div','tfr burn',[party('sparkles',t('cs.tok.p.token')),arrow(t('cs.tok.f.burn')),el('span','tparty gone',[ic('zap'),t('cs.tok.p.burned')])])])}
${/* A sandbox card from the card record: the card itself (its limits on its back), and under it the same limits in a line each. */""}
function sandboxCard(x){
  const lv=x.limit_values||{},C=lv.currency?cur(lv.currency)+gap(lv.currency):'',active=x.status==='ACTIVE';
  const who=(ROSTER.find((r)=>String(x.holder).toLowerCase().startsWith(r.id))||{}).id||'';
  const facts=[lv.per_purchase?[t('cs.agents.lim_purchase'),C+amount(lv.per_purchase)]:null,lv.monthly?[t('cs.agents.lim_month'),C+amount(lv.monthly)]:null,x.merchant_categories.length?[t('cs.agents.lim_merchants'),'MCC '+x.merchant_categories.join(', ')]:null].filter(Boolean);
  const said=active?t('cs.cards.active'):x.status==='INACTIVE'?t('cs.cards.frozen'):x.status.charAt(0)+x.status.slice(1).toLowerCase();
  ${/* On the card the agent; what the card is for stands under it. */""}
  const agent=String(x.holder).split(':')[0];
  return el('div','sbc',[metalCard({id:who,name:agent.charAt(0).toUpperCase()+agent.slice(1),last4:x.last4,statusText:said,frozen:!active,facts,demo:false}),
    el('p','sbc-s',[el('b','',x.holder),el('span','sub',said)]),el('dl','sbc-l',facts.flatMap(([k,v])=>[el('dt','',k),el('dd','num',v)]))])}
${/* The live sandbox run's agent cards (6 Nov), as card tiles with their limits; the Visa credential run is on Tokenisation. */""}
function sandboxCards(r){
  const lbl=(s)=>el('span','rlabel',s);
  const c=r.agent_cards;
  return el('section','card panel tok',[el('div','th',[el('h2','',[ic('credit-card'),' '+t('cs.tok.cards')]),lbl(c.label)]),el('p','',el('b','',t('cs.tok.cards_note'))),el('p','sub',t('cs.tok.cards_sub',{day:day(c.read_at)})),
    el('div','sbcs',c.cards.map(sandboxCard)),el('p','links',[ext(c.record,t('cs.tok.record'))])]);
}
async function tokensView(){const onPage=running();
  title(t('cs.nav.tokens'));
  const [m,r]=await Promise.all([me(),api('/v1/tokenisation')]);shell();
  const lbl=(s)=>el('span','rlabel',s);
  const tok=r.invoice_token;const it=tok.invoice;const F=tok.facts;
  const fact=(label,value,sub,tone)=>el('div','tfact'+(tone?' '+tone:''),[el('span','tfl',label),el('b','num',value),sub?el('span','sub',sub):null]);
  const facts=el('div','tfacts',[fact(t('cs.tok.k.invoice'),it.invoice_no,ma(it.currency,it.amount)),
    fact(t('cs.tok.face_value'),amount(F.face_value.amount)+' '+F.face_value.unit,F.face_value.scaled_by?t('cs.tok.scaled',{n:F.face_value.scaled_by}):null),
    fact(t('cs.tok.discount'),F.discount.percent+'%',t('cs.tok.price',{price:amount(F.discount.price)+' '+F.face_value.unit})),
    fact(t('cs.tok.k.status'),tok.verified?t('cs.tok.settled'):t('cs.tok.not_settled'),tok.verified?t('cs.tok.read_back'):null,tok.verified?'ok':'')]);
  const hashes=el('details','tokdet',[el('summary','',t('cs.tok.ids')),dl([[t('cs.tok.contract'),el('code','',tok.contract),'mono'],[t('cs.tok.token_id'),el('code','',shortHash(tok.token_id)),'mono']])]);
  const invoice=el('section','card panel tok tokhero',[el('div','th',[el('h2','',[ic('receipt'),' '+t('cs.tok.invoice')]),lbl(tok.label)]),
    el('p','sub',t('cs.tok.invoice_sub',{no:it.invoice_no,amount:cur(it.currency)+gap(it.currency)+it.amount,pid:it.proposal_id})),facts,el('p','',t('cs.tok.testnet_note')),
    el('h3','tsec',t('cs.tok.life')),tokLife(tok),el('h3','tsec',t('cs.tok.flow')),tokFlow(tok),hashes,el('p','links',[ext(tok.record,t('cs.tok.record')),' ',ext(tok.story,t('cs.tok.story'))])]);
  ${/* 23 Nov: one purchase, one token first (cloud/src/tokenLife.ts); the invoice token after it. */""}
  if(!onPage())return;view().replaceChildren(head(t('cs.nav.tokens'),tokw('lede')),...tokenLifeSections(r.token_life,invoice));
}
`;

export const UI_CSS = WHO_SAID_CSS + SELF_PAID_CSS + `
${/* What Purser would do (18 Dec 2026): one calm card on top of a pilot company's own blocked invoice. */""}
.would { border-left: 3px solid rgba(240, 179, 84, .7) !important; }
.would.would-pay_alone { border-left-color: rgba(52, 211, 153, .8) !important; } .would.would-block { border-left-color: rgba(255, 138, 122, .8) !important; }
.would-h { display: flex; align-items: center; gap: 12px; } .would-h b { display: block; font-weight: 500; font-size: 15px; margin-top: 2px; }
.would-eye { font-size: 11px; letter-spacing: .12em; text-transform: uppercase; color: var(--muted); }
.would-ic { width: 38px; height: 38px; display: grid; place-items: center; border-radius: 10px; border: 1px solid rgba(240, 179, 84, .4); color: #f0b354; flex: none; }
.would-pay_alone .would-ic { border-color: rgba(52, 211, 153, .5); color: #34d399; } .would-block .would-ic { border-color: rgba(255, 138, 122, .5); color: #ff8a7a; }
.disc p { margin: 8px 0 0; } .disc q { overflow-wrap: anywhere; }
.would-why { margin: 10px 0 0; } .would .fine { margin: 8px 0 0; }
.t0close { border-left: 4px solid var(--ok, #067647); display: grid; gap: 6px; margin-bottom: 16px; }
.t0close.bad { border-left-color: var(--bad, #b42318); }
.t0close h2 { display: flex; align-items: center; gap: 8px; }
.t0close .says { font-weight: 650; font-size: 16px; margin: 0; }
.t0close p { margin: 0; }
.t0close .links { display: flex; flex-wrap: wrap; gap: 4px 16px; }
.t0close .links a { display: inline-flex; align-items: center; min-height: 44px; }
@media (max-width: 720px) { .card.next.hero { grid-template-columns: 44px minmax(0, 1fr); gap: 12px; padding: 16px; } .next.hero .nic { width: 44px; height: 44px; }
  .next.hero .nw { grid-column: 1 / -1; justify-items: start; border-right: 0; padding: 0; display: flex; gap: 10px; align-items: baseline; } .next.hero .ngo { grid-column: 1 / -1; justify-content: center; } .next.hero .nb b { font-size: 17px; } }
.kpi.wait .kl .ic { background: var(--warn-soft); color: var(--warn); }
.kpi.neg b { color: var(--bad); } .kpi.wait b { color: var(--warn); }
#view > .dgrid, #view > .dcard { margin-top: 16px; }
#view > .kpis { margin-bottom: 0; }
.dgrid .stack { display: grid; gap: 16px; align-content: start; }
.dcard.due .segwrap { margin-top: 4px; }
.tline { list-style: none; margin: 0; padding: 0; position: relative; }
.tline::before { content: ""; position: absolute; left: 15px; top: 8px; bottom: 8px; width: 2px; background: var(--border); }
.tline li { position: relative; display: grid; grid-template-columns: 32px minmax(0, 1fr) auto; gap: 12px; align-items: start; padding: 8px 0; }
.tline li[hidden] { display: none; }
.tline .tlic { width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; background: var(--surface); border: 1px solid var(--border); color: var(--muted); position: relative; }
.tline .tlic svg { width: 15px; height: 15px; }
.tline .by-agent .tlic { color: var(--accent); background: var(--accent-soft); border-color: transparent; }
.tline .by-cfo .tlic { color: var(--ok); background: var(--ok-soft); border-color: transparent; }
.tline .by-rail .tlic { color: var(--warn); background: var(--warn-soft); border-color: transparent; }
.tline .tl-bad .tlic { color: var(--bad); background: var(--bad-soft); border-color: transparent; }
.tline p { margin: 6px 0 0; font-size: 14px; line-height: 1.45; overflow-wrap: anywhere; } .tline p b { font-weight: 650; }
.tline time { font-size: 12.5px; color: var(--faint); padding-top: 7px; white-space: nowrap; }
.btn.linkbtn { background: none; border: 0; padding: 8px 0 0 44px; color: var(--accent); font-weight: 650; min-height: 40px; box-shadow: none; }
.btn.linkbtn[aria-expanded="true"] .ic { transform: rotate(180deg); }
.card.agent { padding: 22px; display: grid; gap: 18px; }
.agent .ah { grid-template-columns: 40px minmax(0, 1fr) auto; margin: 0; align-items: center; }
.agent .atop { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 24px; align-items: start; }
.lims h3, .rules h3, .adec h3 { margin: 0 0 8px; }
.lim { display: grid; grid-template-columns: 32px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 10px 0; border-top: 1px solid var(--border); }
.lim:first-of-type { border-top: 0; }
.lim .limic { width: 32px; height: 32px; border-radius: 9px; display: grid; place-items: center; background: var(--sunken); color: var(--muted); }
.lim .limb { display: grid; gap: 6px; min-width: 0; } .lim .liml { font-weight: 600; font-size: 14px; }
.lim .limv { font-size: 16px; white-space: nowrap; }
.lim.cats { grid-template-columns: 32px minmax(0, 1fr); }
.limm { display: grid; gap: 4px; }
.lbar { display: block; height: 8px; border-radius: 99px; background: var(--sunken); overflow: hidden; }
.lbar span { display: block; height: 100%; border-radius: 99px; background: var(--accent); }
.lbar.full span { background: var(--warn); }
.chips { display: flex; flex-wrap: wrap; gap: 6px; } .mchip { padding: 4px 10px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); font-size: 13px; font-weight: 600; }
.lims .fine { display: flex; gap: 6px; align-items: center; margin: 10px 0 0; color: var(--muted); font-size: 12.5px; } .lims .fine svg { width: 13px; height: 13px; }
.agent .rules { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; padding-top: 16px; border-top: 1px solid var(--border); }
.agent .adec { padding-top: 16px; border-top: 1px solid var(--border); margin: 0; }
ul.outs { list-style: none; margin: 0; padding: 0; display: grid; }
ul.outs li { display: grid; grid-template-columns: 172px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 9px 0; border-top: 1px solid var(--border); font-size: 14px; }
ul.outs li:first-child { border-top: 0; }
ul.outs time { color: var(--faint); font-size: 12.5px; white-space: nowrap; }
.obadge { display: inline-flex; align-items: center; gap: 5px; justify-self: start; padding: 3px 9px; border-radius: 999px; font-size: 12.5px; font-weight: 650; white-space: nowrap; }
.obadge svg { width: 13px; height: 13px; }
.obadge.ok { background: var(--ok-soft); color: var(--ok); } .obadge.bad { background: var(--bad-soft); color: var(--bad); } .obadge.wait { background: var(--warn-soft); color: var(--warn); } .obadge.info { background: var(--sunken); color: var(--muted); }
ul.outs details.prec { grid-column: 1 / -1; margin: -2px 0 0; }
details.prec summary { cursor: pointer; display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; color: var(--accent); min-height: 28px; }
details.prec summary svg { width: 13px; height: 13px; } details.prec ul.plain { margin: 4px 0 6px 20px; gap: 4px; } ul.outs details.prec li { display: block; padding: 2px 0; border: 0; font-size: 13px; overflow-wrap: anywhere; } details.prec small { color: var(--muted); }
.agent .alearn { border-top: 1px solid var(--border); padding: 16px 0 14px; display: grid; gap: 8px; }
.alearn h3 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 15px; } .alearn h3 svg { color: var(--accent); }
.alearn h4 { font-size: 12.5px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); margin: 6px 0 4px; font-weight: 650; }
.alearn p { margin: 0; } .alearn .fine { display: flex; gap: 6px; align-items: center; color: var(--muted); font-size: 12.5px; } .alearn .fine svg { width: 13px; height: 13px; flex: none; }
.rates { display: grid; gap: 10px; } .rgrp { display: grid; gap: 4px; } .rgrp b { font-size: 14px; }
.rrow { display: grid; grid-template-columns: 170px minmax(60px, 1fr) 130px; gap: 10px; align-items: center; font-size: 13px; }
.rrow .rlab { color: var(--muted); } .rrow .rval { text-align: right; white-space: nowrap; }
.rbar { display: block; height: 8px; border-radius: 99px; background: var(--sunken); overflow: hidden; } .rbar span { display: block; height: 100%; border-radius: 99px; background: var(--ok); }
.sugg ul.plain li { align-items: flex-start; flex-wrap: nowrap; font-size: 14px; } .sugg ul.plain li svg { flex: none; margin-top: 3px; color: var(--accent); }
@media (max-width: 640px) { .rrow { grid-template-columns: minmax(0, 1fr) auto; } .rrow .rbar { grid-column: 1 / -1; grid-row: 2; } }
details.adet { border-top: 1px solid var(--border); padding-top: 12px; }
details.adet summary::before, details.tokdet summary::before { content: ""; width: 7px; height: 7px; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(-45deg); margin-right: 10px; transition: transform .15s; }
details[open].adet summary::before, details[open].tokdet summary::before { transform: rotate(45deg); }
details.adet summary { cursor: pointer; font-weight: 650; color: var(--muted); font-size: 14px; min-height: 32px; display: flex; align-items: center; }
details.adet .agrid { margin-top: 10px; }
@media (max-width: 860px) { .agent .atop { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 640px) { .card.agent { padding: 16px; } .agent .rules { grid-template-columns: 1fr; gap: 14px; }
  ul.outs li { grid-template-columns: minmax(0, 1fr) auto; } ul.outs .otext { grid-column: 1 / -1; grid-row: 2; } }
.agent .lcard { display: grid; gap: 12px; padding-top: 16px; border-top: 1px solid var(--border); }
.lcard .th { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between; } .lcard h3 { margin: 0; display: flex; align-items: center; gap: 6px; }
.cmsg .cact { display: grid; gap: 6px; padding: 12px 14px; border-radius: 12px; background: var(--sunken); }
.cmsg .cact b { display: flex; align-items: center; gap: 6px; } .cmsg .cact ul { margin: 0; padding-left: 18px; }
:is(.lcard, .cmsg) .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; overflow-wrap: anywhere; }
.lcard ul.ctx .otext { overflow-wrap: anywhere; }
.lcard > .fine { display: flex; gap: 6px; align-items: center; margin: 0; color: var(--muted); font-size: 12.5px; } .lcard > .fine svg { width: 13px; height: 13px; flex: none; }
.bsheet { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); margin-top: 8px; }
.bsc { border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; display: grid; gap: 6px; }
.bsh { display: flex; justify-content: space-between; align-items: center; gap: 8px; } .bsh .ast { white-space: nowrap; }
.bsr.tot { border-top: 1px solid var(--border); padding-top: 6px; margin-top: 2px; } .bsr.tot span { color: var(--text); font-weight: 600; }
.bsr { display: flex; justify-content: space-between; gap: 12px; font-size: 14px; } .bsr span { color: var(--muted); } .bsr b { white-space: nowrap; font-variant-numeric: tabular-nums; }
.card.paper { padding: 28px 30px; display: grid; gap: 20px; box-shadow: 0 1px 2px rgba(16,24,40,.05), 0 12px 32px -18px rgba(16,24,40,.22); }
.paper .pp-top { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
.paper .pp-from { display: grid; grid-template-columns: 40px minmax(0, 1fr); gap: 12px; align-items: start; }
.paper .pp-from .av2 { width: 40px; height: 40px; font-size: 14px; }
.paper .pp-from > div { display: grid; gap: 2px; } .paper .pp-from b { font-size: 16px; } .paper .pp-from .sub { font-size: 13px; overflow-wrap: anywhere; }
.paper .pp-title { text-align: right; display: grid; gap: 2px; } .paper .pp-title span { font-size: 12px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--faint); } .paper .pp-title b { font-size: 18px; }
.paper .pp-meta { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 12px; padding: 14px 0; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
.paper .pp-meta div { display: grid; gap: 2px; } .paper .pp-meta span { font-size: 12px; color: var(--faint); font-weight: 600; } .paper .pp-meta b { font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
.paper table.lines td { vertical-align: top; } .paper table.lines td .sub { display: block; font-size: 12.5px; }
.paper table.lines td.r, .paper table.lines th.r { text-align: right; white-space: nowrap; }
.paper dl.totals { display: grid; grid-template-columns: auto auto; justify-content: end; gap: 6px 28px; margin: 0; font-size: 14px; }
.paper dl.totals dt { color: var(--muted); } .paper dl.totals dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
.paper dl.totals .grand { font-size: 18px; font-weight: 700; color: var(--text); padding-top: 8px; border-top: 2px solid var(--text); }
@media (max-width: 640px) { .card.paper { padding: 18px 16px; } .paper .pp-title { text-align: left; } }

.tline .tlb { display: grid; gap: 1px; padding-top: 1px; } .tline .tlw { font-size: 12.5px; font-weight: 650; color: var(--muted); }
.tline p { margin: 0; }
.bcwrap { display: grid; gap: 8px; } .bcwrap .fine { display: flex; gap: 6px; align-items: center; margin: 0; color: var(--muted); font-size: 12.5px; } .bcwrap .fine svg { width: 13px; height: 13px; }
.rules ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.rules li { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 8px; align-items: start; font-size: 14px; line-height: 1.45; }
.rules li .ic { margin-top: 2px; } .rules .can .ic { color: var(--ok); } .rules .cannot .ic { color: var(--bad); }
.rules li svg { width: 16px; height: 16px; }
.paper table.lines th:first-child { width: 60%; }
.split2 table.jt td:first-child { white-space: nowrap; }
@media (max-width: 640px) {
  .paper table.lines thead { display: none; } .paper table.lines, .paper table.lines tbody { display: block; }
  .paper table.lines tr { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 12px; padding: 10px 0; border-bottom: 1px solid var(--border); }
  .paper table.lines td { display: block; padding: 0; border: 0; } .paper table.lines td:first-child { grid-column: 1 / -1; }
  .paper table.lines td.r { text-align: left; } .paper table.lines td[data-l]::before { content: attr(data-l); display: block; font-size: 12px; color: var(--faint); font-weight: 600; }
  table.jt thead { display: none; } table.jt, table.jt tbody { display: block; }
  table.jt tr.en { display: grid; grid-template-columns: minmax(0, 1fr); padding-top: 10px; } table.jt tr.en td { padding: 0; border: 0; } table.jt tr.en td:first-child { font-size: 12.5px; color: var(--faint); } table.jt tr.en td:nth-child(n+3) { display: none; }
  table.jt tr.ln { display: grid; grid-template-columns: minmax(0, 1fr) 96px 96px; gap: 8px; } table.jt tr.ln td { padding: 2px 0; border: 0; } table.jt tr.ln td:first-child { display: none; }
  table.jt tr.ln td[data-l]:not(:empty)::before { content: attr(data-l) ' '; color: var(--faint); font-size: 11.5px; font-weight: 600; }
}
.split.inv > .docs { display: grid; gap: 16px; min-width: 0; }
.split.inv > .docs > .docv:not(:last-child) { position: static; }
@media (max-width: 980px) { .split.inv > .stack.later { order: 0; } }
.tfacts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin: 14px 0 6px; }
.tfact { border: 1px solid var(--border); border-radius: 12px; padding: 12px 14px; display: grid; gap: 3px; align-content: start; }
.tfact .tfl { font-size: 12px; font-weight: 650; color: var(--muted); } .tfact b { font-size: 19px; letter-spacing: -.01em; } .tfact .sub { font-size: 12.5px; line-height: 1.35; }
.tfact.ok { background: var(--ok-soft); border-color: transparent; } .tfact.ok b { color: var(--ok); }
h3.tsec { margin: 20px 0 10px; font-size: 13px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); }
.tlife { position: relative; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; --done: 1; }
.tlife::before, .tlife .tprog { content: ""; position: absolute; left: 10%; right: 10%; top: 26px; height: 3px; border-radius: 3px; background: var(--border); }
.tlife .tprog { right: auto; width: calc(80% * var(--done)); background: var(--ok); transform-origin: left; }
.tnode { position: relative; display: grid; justify-items: center; gap: 4px; padding: 6px 4px 10px; border: 0; background: none; border-radius: 12px; cursor: pointer; font: inherit; color: var(--text); text-align: center; }
.tnode:hover, .tnode[aria-expanded="true"] { background: var(--sunken); }
.tnode:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.tnode .tni { width: 42px; height: 42px; border-radius: 50%; display: grid; place-items: center; background: var(--surface); border: 2px solid var(--border); color: var(--muted); position: relative; z-index: 1; }
.tnode.on .tni { border-color: var(--ok); color: var(--ok); }
.tnode[aria-expanded="true"] .tni { background: var(--ok); color: var(--bg); }
.tnode b { font-size: 14px; } .tnode .sub { font-size: 12px; }
.tchain { display: inline-flex; align-items: center; gap: 3px; padding: 2px 8px; border-radius: 999px; background: var(--ok-soft); color: var(--ok); font-size: 12px; font-weight: 650; }
.tchain svg { width: 12px; height: 12px; }
.thint { margin: 6px 0 0; color: var(--faint); font-size: 12.5px; text-align: center; }
.tpanel { margin-top: 10px; border: 1px solid var(--border); border-radius: 12px; padding: 12px 16px; background: var(--sunken); }
.tpanel h3 { margin: 0 0 6px; font-size: 14px; }
ul.thash { list-style: none; margin: 0; padding: 0; display: grid; }
ul.thash li { display: grid; grid-template-columns: 18px minmax(0, 1fr) auto auto auto; gap: 10px; align-items: center; padding: 8px 0; border-top: 1px solid var(--border); font-size: 13.5px; }
ul.thash li:first-child { border-top: 0; } ul.thash .ok { color: var(--ok); } ul.thash .bad { color: var(--bad); } ul.thash svg { width: 15px; height: 15px; }
ul.thash .tw { display: grid; } ul.thash .tw .sub { font-size: 12px; } ul.thash code { font-size: 12.5px; }
.btn.mini { min-height: 32px; padding: 4px 10px; font-size: 12.5px; }
.tflow { display: grid; gap: 10px; }
.tfr { display: grid; grid-template-columns: 170px minmax(0, 1fr) 170px; gap: 10px; align-items: center; }
.tparty { display: inline-flex; align-items: center; gap: 8px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; font-weight: 650; font-size: 14px; background: var(--surface); }
.tparty svg { width: 16px; height: 16px; color: var(--accent); } .tparty.gone { color: var(--muted); border-style: dashed; } .tparty.gone svg { color: var(--muted); }
.tarrow { position: relative; display: grid; justify-items: center; padding-bottom: 10px; }
.tarrow .ta-l { font-size: 13px; color: var(--text); background: var(--accent-soft); color: var(--accent); font-weight: 650; padding: 3px 10px; border-radius: 999px; position: relative; z-index: 1; }
.tarrow .ta-h { position: absolute; left: 0; right: 8px; bottom: 3px; height: 2px; background: var(--accent); opacity: .55; }
.tarrow .ta-h::after { content: ""; position: absolute; right: -8px; top: -4px; border: 5px solid transparent; border-left: 8px solid var(--accent); }
.tfr.burn .tarrow .ta-h { height: 0; background: none; border-top: 2px dashed var(--muted); } .tfr.burn .tarrow .ta-h::after { border-left-color: var(--muted); } .tfr.burn .ta-l { background: var(--sunken); color: var(--muted); }
.sbcs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin: 14px 0 8px; }
.sbc { display: grid; gap: 10px; align-content: start; }
.sbc-s { display: flex; justify-content: space-between; gap: 12px; margin: 4px 0 0; } .sbc-l { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 12px; margin: 0; } .sbc-l dt { color: var(--muted); } .sbc-l dd { margin: 0; text-align: right; overflow-wrap: anywhere; }
.lfs { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 16px 24px; } .lf { display: grid; gap: 4px; align-content: start; min-width: 0; } .lf-l { color: var(--muted); } .lf-v { font-size: 26px; font-weight: 600; line-height: 1.2; } .lf-w { font-weight: 600; line-height: 1.4; padding-top: 6px; }
.lcard { display: grid; gap: 14px; } .lcard > * { margin: 0 !important; } .lcard small { font-size: 14px; }
.lc-say { display: flex; gap: 8px; align-items: flex-start; margin: 0; } .lc-say .ic { color: var(--ok); } .lc-say.off, .lc-say.off .ic { color: var(--bad); }
@media (max-width: 980px) { .tfacts { grid-template-columns: repeat(2, minmax(0, 1fr)); } .sbcs { grid-template-columns: minmax(0, 1fr); } .sbc }
@media (max-width: 760px) {
  .tlife { grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .tlife::before, .tlife .tprog { left: 26px; right: auto; top: 30px; bottom: 30px; width: 3px; height: auto; }
  .tlife .tprog { height: calc((100% - 60px) * var(--done)); bottom: auto; }
  .tnode { grid-template-columns: 42px minmax(0, 1fr) auto; justify-items: start; text-align: left; align-items: center; column-gap: 12px; padding: 6px; }
  .tnode .tni { grid-row: span 2; } .tnode .tchain { grid-row: 1 / span 2; grid-column: 3; }
  .tfr { grid-template-columns: minmax(0, 1fr); gap: 4px; justify-items: start; } .tarrow { justify-items: start; padding: 0 0 8px 14px; } .tarrow .ta-h { display: none; }
  ul.thash li { grid-template-columns: 18px minmax(0, 1fr) auto; } ul.thash code { grid-column: 2; } ul.thash .btn.mini, ul.thash .ext { grid-column: 3; }
}
@media (prefers-reduced-motion: no-preference) {
  .tlife .tprog { animation: grow 1.2s cubic-bezier(.2, .7, .2, 1) .2s both; }
  .tnode .tni { animation: rise-in .4s ease both; animation-delay: calc(var(--i, 0) * 120ms + .15s); }
}
@media (prefers-reduced-motion: no-preference) and (max-width: 760px) { .tlife .tprog { animation-name: growy; transform-origin: top; } }
@keyframes growy { from { transform: scaleY(0); } to { transform: scaleY(1); } }
@media (max-width: 640px) {
  table.vat thead { display: none; } table.vat, table.vat tbody { display: block; }
  table.vat tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; padding: 10px 0; border-bottom: 1px solid var(--border); }
  table.vat td { display: block; padding: 0; border: 0; } table.vat td:first-child { grid-column: 1 / -1; overflow-wrap: anywhere; } table.vat td.sh { display: none; }
  table.vat td.r { text-align: right; white-space: nowrap; grid-column: 2; } table.vat td.r:empty { display: none; }
  table.vat td.r[data-l]::before { content: attr(data-l) ' '; color: var(--faint); font-size: 12px; font-weight: 600; }
  table.vat tr.tot { grid-template-columns: minmax(0, 1fr) auto; } table.vat tr.tot td:first-child { grid-column: 1; }
}
.bk-top { display: none; } @media print { .bk-top { display: flex; align-items: center; gap: 14px; margin: 0 0 20px; padding: 0 0 14px; border-bottom: 1.5px solid var(--text); } .bk-top .cmark { width: 40px; height: 40px; } .bk-top b { display: block; font-size: 18px; } .bk-top span { font-size: 13px; color: var(--muted); } .bk-top + .head { display: none; } .bsb { display: none !important; } .flat { padding: 12px 0 !important; } }
.printhint { margin: -6px 0 12px; color: var(--faint); font-size: 12.5px; }
@media print {
  header.top, .appbar, .demo-ribbon, #foot, .trust, .head .tools, .printhint, .btn.linkbtn, .exports .row2 { display: none !important; }
  body { background: #fff; } main { padding: 0; } .card { box-shadow: none; break-inside: avoid; } .split2 { grid-template-columns: 1fr; }
  table.jt tr { break-inside: avoid; }
}
.trow > .stx { white-space: normal; } .trow > .stx .pill { white-space: normal; overflow-wrap: anywhere; line-height: 1.3; height: auto; padding-top: 3px; padding-bottom: 3px; }
details.tokdet { margin: 12px 0 4px; } details.tokdet summary { cursor: pointer; font-weight: 650; color: var(--muted); font-size: 14px; min-height: 32px; display: flex; align-items: center; }
@media (max-width: 760px) { ol.tsteps3 { grid-template-columns: minmax(0, 1fr); } ul.viclist li { grid-template-columns: 34px minmax(0, 1fr) auto; } ul.viclist .obadge { grid-column: 2; } }
@media (prefers-reduced-motion: no-preference) {
  .card.agent.rise{ animation: rise-in .4s ease both; }
  .kpi.rise.in b { animation: settle .5s cubic-bezier(.2, .7, .2, 1) both; }
  .lbar span { animation: grow .7s cubic-bezier(.2, .7, .2, 1) .1s both; transform-origin: left; }
  .tline li { animation: rise-in .35s ease both; }
  .tline li:nth-child(2) { animation-delay: .04s; } .tline li:nth-child(3) { animation-delay: .08s; } .tline li:nth-child(4) { animation-delay: .12s; } .tline li:nth-child(5) { animation-delay: .16s; } .tline li:nth-child(6) { animation-delay: .2s; }
}
@keyframes rise-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@keyframes settle { from { opacity: .2; transform: translateY(4px); filter: blur(2px); } to { opacity: 1; transform: none; filter: none; } }
@keyframes grow { from { transform: scaleX(0); } to { transform: scaleX(1); } }
`;
