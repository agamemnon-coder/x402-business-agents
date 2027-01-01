// The console's Invoices: a file sent in (up to twenty at a time), the list with its filters, and the rows of the archive.
// Plain browser JavaScript in one raw string, put into the page's one script by ./console.ts, which holds what it calls:
// api(), el(), t() and the rest. It asks and shows; the server decides.

export const INVOICES_PAGE_JS = String.raw`${/* An upload: PDF, JPEG or PNG, one file, at most 15 MB, refused here in words before anything is sent. */""}
const ENG_MAX=15*1024*1024;
${/* 18 Dec 2026: a UBL / Peppol invoice too (the XML an accounting package exports; the engine reads it as structured data). */""}
const ENG_TYPES={'application/pdf':/\.pdf$/i,'image/jpeg':/\.jpe?g$/i,'image/png':/\.png$/i,'application/xml':/\.xml$/i,'text/xml':/\.xml$/i};
const ENG_BATCH=20;
const fileType=(f)=>{if(f.type)return ENG_TYPES[f.type]?f.type:'';for(const k in ENG_TYPES)if(ENG_TYPES[k].test(f.name||''))return k;return ''};
const readBase64=(f)=>new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>{const s=String(r.result||'');ok(s.slice(s.indexOf(',')+1))};r.onerror=()=>no(r.error);r.readAsDataURL(f)});
function uploadRow(o){
  const said=el('div','xs');said.setAttribute('role','status');
  const file=el('input','');file.type='file';file.id='eng-file';file.accept='application/pdf,image/jpeg,image/png,application/xml,text/xml,.pdf,.jpg,.jpeg,.png,.xml';file.multiple=true;file.tabIndex=-1;file.setAttribute('aria-hidden','true');
  const up=btn(t('cs.eng.upload'),'primary');
  const drop=el('div','drop eng',[ic('file-text'),el('span','sub',t('cs.eng.upload_sub')),up,file]);
  ${/* After it is filed: the lists read the cloud's copy, which a sync feeds. The clerk may not ask for one, and the upload's
     own answer did it (r). Filed stays filed: a sync that fails is said beside it. */""}
  const fed=async(r)=>{if(!(ME&&ME.scopes||[]).includes('admin'))return r;try{return await engineCall('/v1/engine/sync',{method:'POST'})}catch(e){if(e instanceof Expired)throw e;return {error:e.message}}};
  const busy=(on)=>{up.disabled=on;up.textContent=on?t('cs.eng.uploading'):t('cs.eng.upload')};
  async function send(fs){
    if(!fs.length||up.disabled)return;
    if(fs.length>ENG_BATCH){said.replaceChildren(note(t('cs.eng.one_file'),'bad'));return}
    ${/* 18 Dec 2026: several files at once (a month of invoices, or an accounting package's export), one after the other. */""}
    if(fs.length>1)return sendMany(fs);
    const f=fs[0],mime=fileType(f);
    const no=!mime?t('cs.eng.wrong_type'):f.size>ENG_MAX?t('cs.eng.too_big'):!f.size?t('cs.eng.unreadable'):'';
    if(no){said.replaceChildren(note(no,'bad'));return}
    busy(true);said.replaceChildren();
    try{
      let base64;try{base64=await readBase64(f)}catch(e){said.replaceChildren(note(t('cs.eng.unreadable'),'bad'));return}
      const name=String(f.name||'').replace(/[\u0000-\u001f\u007f]/g,'').slice(0,200)||'upload';
      const r=await engineCall('/v1/engine/documents',{method:'POST',body:{filename:name,mime,base64}});
      const inv=r.invoice&&r.invoice.id?r.invoice:null;
      const open=()=>{const a=el('a','',t('cs.eng.open_invoice'));a.href='#/invoices/'+encodeURIComponent(inv.id);return a};
      if(r.kind==='duplicate_document'){said.replaceChildren(el('p','note-info',[t('cs.eng.duplicate'),inv?' ':null,inv?open():null]));return}
      const s=await fed(r);engineStale();
      await o.filed(inv);
      said.replaceChildren(note(inv?t('cs.eng.filed',{id:inv.id}):t('cs.eng.filed_other'),'ok'));
      if(s&&s.error)said.append(note(s.error,'bad'));if(r.hidden)said.append(note(r.hidden[L.lang],'info'));
    }catch(e){if(!(e instanceof Expired)){said.replaceChildren(note(e.message,'bad'));if(e.status===422)said.append(stoppedLink())}}
    finally{busy(false)}
  }
  async function sendMany(fs){
    busy(true);said.replaceChildren();let filed=0,dup=0,last=null,held=false;const bad=[],hid=[];
    try{
      for(const [n,f] of fs.entries()){up.textContent=t('cs.eng.batch_busy',{n:n+1,of:fs.length});
        const name=String(f.name||'').replace(/[\u0000-\u001f\u007f]/g,'').slice(0,200)||'upload',mime=fileType(f);
        if(!mime||f.size>ENG_MAX||!f.size){bad.push(name+': '+(!mime?t('cs.eng.wrong_type'):f.size>ENG_MAX?t('cs.eng.too_big'):t('cs.eng.unreadable')));continue}
        try{const base64=await readBase64(f);const r=await engineCall('/v1/engine/documents',{method:'POST',body:{filename:name,mime,base64}});if(r.kind==='duplicate_document')dup++;else{filed++;last=r;if(r.hidden)hid.push(name+': '+r.hidden[L.lang])}}
        catch(e){if(e instanceof Expired)throw e;if(e&&e.status===422)held=true;bad.push(name+': '+(e&&e.message?e.message:''))}}
      if(filed){const s=await fed(last);engineStale();await o.filed();if(s&&s.error)bad.push(s.error)}
      said.replaceChildren(note(t('cs.eng.batch_done',{n:filed,d:dup,b:bad.length}),filed?'ok':'info'),...bad.slice(0,10).map((x)=>note(x,'bad')),...hid.slice(0,10).map((x)=>note(x,'info')),...(held?[stoppedLink()]:[]));
    }catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}
    finally{busy(false)}
  }
  up.onclick=()=>{if(!up.disabled)file.click()};
  file.onchange=()=>{const fs=[...(file.files||[])];file.value='';send(fs)};
  drop.ondragover=(e)=>{e.preventDefault();if(!up.disabled)drop.classList.add('over')};
  drop.ondragleave=()=>drop.classList.remove('over');
  drop.ondrop=(e)=>{e.preventDefault();drop.classList.remove('over');send([...((e.dataTransfer&&e.dataTransfer.files)||[])])};
  return el('div','',[drop,said])}

${/* --- Invoices ------------------------------------------------------------------------------------------------------
   Why, in two or three words with an icon; the whole finding stays in the row's title and on the invoice's page. */""}
function rowWhy(i){const fs=i.findings||[];const f=fs.filter(x=>x.level!=='warn')[0]||fs[0];const full=f?cap(finding(f)):'';
  if(i.status==='paid')return ['circle-check',i.paid_at?t('cs.w.paid',{date:day(i.paid_at)}):t('paid'),''];if(i.status==='ready')return ['circle-check',t('cs.w.ready'),t('all_checks_passed')];
  if(i.status==='paid_elsewhere')return ['circle-check',statusWords(i.status,i.status_words),''];if(ownPay(i))return ['circle-check',ouw('n_pay'),oww('pay')];
  if(i.own_bank)return [OB_IC[i.own_bank.state]||'file-text',obState(i.own_bank),obSays(i.own_bank)[0][0]];
  if(i.status==='waiting_cfo')return ['scan-face',t('cs.w.phone'),t('cs.why_on_phone')];if(i.status==='rejected')return ['circle-minus',t('cs.w.rejected'),full];
  if(i.status==='needs_vendor')return ['clock',t('cs.w.vendor'),full];if(i.status==='blocked')return ['octagon-x',f?tk('cs.w.f.'+f.code,t('cs.w.blocked')):t('cs.w.blocked'),full];
  return ['triangle-alert',f?tk('cs.w.f.'+f.code,t('cs.w.review')):t('cs.w.review'),full]}
const rowHead=()=>el('div','row th',[el('span','',t('supplier')),el('span','',t('invoice')),el('span','',t('due')),el('span','amt',t('amount')),el('span','',t('status')),el('span','',t('why')),el('span','')]);
${/* Where a payment somebody decided on stands (GET /v1/home stands): the list calls those waiting_cfo too, and a signed one
   does not wait for a signature. Read with the list; an invoice not in it waits, as its status says.
   Not in it, and no terms there that ask for a signature (or an engine that does not answer): nobody here knows. */""}
let HOME_AT={stands:{},terms:{},half:[]};
const readStands=async(items)=>{const h=items.some((i)=>i.status==='waiting_cfo')?await api('/v1/home').catch((e)=>{if(e instanceof Expired)throw e;return null}):null;HOME_AT={stands:h&&h.stands||{},terms:h&&h.terms||{},half:h&&h.half||[]}};
const goesOn=(i)=>(i.unsettled||[]).length>0&&i.unsettled.every((q)=>q.why==='out'&&q.proposal_id===i.proposal_id)&&['signed','alone','running'].includes(HOME_AT.stands[i.id]);
const waitsAt=(i)=>billOpen(i)&&!goesOn(i)?'unknown':HOME_AT.stands[i.id]||(ENG.down||!HOME_AT.terms[i.id]?'unknown':HOME_AT.half.includes(i.id)?'half':'');
const standChip=(s)=>el('span','st',[ic(TD_OFF.includes(s)?'triangle-alert':'clock'),td('ls_'+s)]);
const waitChip=(i)=>{const s=waitsAt(i);return !s?chip(i.status,i.status_words):s==='unknown'||s==='half'?el('span','st',[ic('clock'),thw()[s]]):standChip(s)};
function invoiceRow(i){
  const a=el('a','row s-'+String(i.status||'').replace(/[^a-z_]/g,''));a.href='#/invoices/'+encodeURIComponent(i.id);
  const sup=el('span','sup',[av(i.vendor),el('span','sn',i.vendor||t('unknown_supplier'))]);sup.title=i.vendor||'';
  const no=el('span','no',[i.invoice_no||t('no_number'),el('span','sub',[el('code','idc',i.id)])]);no.title=i.invoice_no||'';
  const late=i.due_date&&i.due_date<today&&!['paid','paid_elsewhere','rejected'].includes(i.status)&&!obDone(i.own_bank);
  ${/* Why it is not paid, and what a person does about it; nothing where nothing is left to do. */""}
  const w=rowWhy(i);const st=i.status,open=!/^(paid|rejected)/.test(st)&&billOpen(i),[y,nxt]=open||cnIn(i)?['','']:st==='ready'?[readyWhy(i),td('n_pay')]:st==='waiting_cfo'?['',i.own_bank||!['','half'].includes(waitsAt(i))||!(ME&&ME.scopes||[]).includes('approve')?'':td('n_sign')]:['paid','paid_elsewhere','bank_file'].includes(st)?['','']:ownPay(i)?['',ouw('n_pay')]:newSup(i)?['',td('new_b')]:['needs_review','needs_vendor','blocked'].includes(st)?[heldWhy(i),heldNext(i)]:[w[1],''];const wy=el('span','why',[y?el('span','',y):null,nxt?el('b','',nxt):null]);wy.title=w[2]||w[1];
  if(ownChip(i))a.classList.add('own');a.append(sup,no,el('span','due num'+(late?' late':''),i.due_date?day(i.due_date):'–'),el('span','amt',[isCn(i)&&i.total?'-':null,el('span','c',cur(i.currency)),gap(i.currency)+(amount(i.total)||'–')]),el('span','stc',[open||i.status==='waiting_cfo'&&!i.own_bank?waitChip(i):ownChip(i)||newChip(i)||cnChip(i)||chip(i.status,i.own_bank?obState(i.own_bank):i.status_words)]),wy);
  const g=ic('chevron-right');g.className='go';a.append(g);return a}
${/* Which invoices the ledger books (GET /v1/books/bookings), for the Booked filter; read with the list. */""}
let BOOKED={};
const FILTERS=[['all',t('filter.all'),()=>true],['open',t('cs.filter.open'),(i)=>!['paid','paid_elsewhere','rejected','blocked'].includes(i.status)||ownPay(i)],['act',t('filter.act'),(i)=>['ready','needs_review','needs_vendor'].includes(i.status)&&!cnIn(i)&&!(i.asked&&i.asked.turn==='supplier')],['waiting_cfo',t('filter.waiting_cfo'),(i)=>i.status==='waiting_cfo'],['held','',(i)=>['needs_review','needs_vendor','blocked'].includes(i.status)&&!ownPay(i)&&!newSup(i)&&!cnIn(i)],['own','',(i)=>ownPay(i)],['ready','',(i)=>i.status==='ready'],['bank_file','',(i)=>i.status==='bank_file'],['paid',t('filter.paid'),(i)=>i.status==='paid'],['paid_elsewhere','',(i)=>i.status==='paid_elsewhere'],['booked',t('cs.filter.booked'),(i)=>!!(BOOKED[i.id]&&BOOKED[i.id].length)],['blocked',t('filter.blocked'),(i)=>i.status==='blocked'&&!ownPay(i)],['rejected',t('filter.rejected'),(i)=>i.status==='rejected']];
async function invoicesView(q,embed){
  const live=running();if(!embed)title(t('nav.invoices'));
  ${/* Which invoices the ledger books, for the Booked filter (read with the list since Invoices is its own tab again, 14 Nov). */""}
  try{BOOKED=(await api('/v1/books/bookings')).bookings||{}}catch(e){if(e instanceof Expired)throw e;BOOKED={}}
  ${/* With an engine: the panel "At work" for everyone, the upload for who may upload (an owner, the AP clerk). */""}
  const eng=await engineStatus();const mine=await me();const may=eng?mine.scopes:[],write=may.includes('admin'),files=write||may.includes('ap');if(!live())return;
  ${/* Pay selected (12 Dec 2026): who files payments (an owner) ticks ready invoices, and one batch over them goes to the
     same route as Pay all ready (POST /v1/engine/batch). It bypasses nothing: each invoice is planned as on its own, the
     batch waits for one passkey signature over every line's exact terms (the CFO's), and the panel says what the batch
     did with each invoice it was given. */""}
  const SEL=new Set(),canSel=write,BATCH_MAX=20;const selBar=el('div','selbar');selBar.hidden=true;const selOut=el('div','selout');selOut.setAttribute('role','status');
  const wrap=el('section','section ilist');let all=[];let cursor=null;let filter=q&&FILTERS.some(f=>f[0]===q.get('f'))?q.get('f'):'all';
  ${/* Search, sort and filters (12 Dec 2026; ./invoiceList.ts): over the invoices read so far ("Load more" reads on).
     The status filter is the chips; totals per currency of what is shown, and a converted total only at a rate Purser
     recorded (GET /v1/treasury, the FX advisor's conversions), named with its time; never a rate of its own. */""}
  const Q={text:'',supplier:'',from:'',to:'',sort:'',dir:'desc'};let FXR=null;
  const qText=el('input','field');qText.type='search';qText.placeholder=t('cs.il.search');qText.setAttribute('aria-label',t('cs.il.search'));qText.oninput=()=>{Q.text=qText.value;draw()};
  const qSup=el('select','field');qSup.setAttribute('aria-label',t('supplier'));qSup.onchange=()=>{Q.supplier=qSup.value;draw()};
  const qFrom=el('input','field');qFrom.type='date';qFrom.setAttribute('aria-label',t('cs.il.from'));qFrom.onchange=()=>{Q.from=qFrom.value;draw()};
  const qTo=el('input','field');qTo.type='date';qTo.setAttribute('aria-label',t('cs.il.to'));qTo.onchange=()=>{Q.to=qTo.value;draw()};
  const qSort=el('select','field');qSort.setAttribute('aria-label',t('cs.il.sort'));
  for(const v of ['filed','date_desc','date_asc','amount_desc','amount_asc','due_asc','due_desc']){const o=el('option','',t('cs.il.sort.'+v));o.value=v;qSort.append(o)}
  qSort.onchange=()=>{const v=qSort.value;if(v==='filed'){Q.sort='';Q.dir='desc'}else{const [k,d]=v.split('_');Q.sort=k;Q.dir=d}draw()};
  const qClear=btn(t('cs.il.clear'),'','x');qClear.onclick=()=>{Object.assign(Q,{text:'',supplier:'',from:'',to:'',sort:'',dir:'desc'});qText.value='';qSup.value='';qFrom.value='';qTo.value='';qSort.value='filed';draw()};
  ${/* On a phone the list comes first: the filters stand behind one button, which says how many are on. */""}
  const qMore=btn(t('cs.il.filter'),'il-more','sliders-horizontal');qMore.setAttribute('aria-expanded','false');qMore.onclick=()=>qMore.setAttribute('aria-expanded',String(wrap.classList.toggle('il-open')));
  const filterCount=()=>{const n=[filter!=='all',Q.supplier,Q.from,Q.to,Q.sort].filter(Boolean).length;qClear.hidden=!(Q.text||Q.supplier||Q.from||Q.to||Q.sort);qMore.lastChild.textContent=n?t('cs.il.filter_n',{n}):t('cs.il.filter')};
  const tools=el('div','ilist-tools',[qText,qMore,qSup,el('label','ilist-d',[el('span','sub',t('cs.il.from')),qFrom]),el('label','ilist-d',[el('span','sub',t('cs.il.to')),qTo]),qSort,qClear]);
  const totals=el('div','ilist-tot');totals.setAttribute('aria-live','polite');
  function drawSuppliers(){const want=qSup.value;const names=invoiceSuppliers(all);qSup.replaceChildren(el('option','',t('cs.il.supplier_all')),...names.map((n)=>{const o=el('option','',n);o.value=n;return o}));qSup.firstChild.value='';qSup.value=names.includes(want)?want:'';Q.supplier=qSup.value}
  async function rates(){if(FXR)return FXR;try{const tr=await api('/v1/treasury');FXR=(tr&&tr.treasury&&tr.treasury.fx&&tr.treasury.fx.proposals)||[]}catch(e){if(e instanceof Expired)throw e;FXR=[]}return FXR}
  function drawTotals(shown){const ct=currencyTotals(shown);if(!ct.rows.length){totals.replaceChildren();return}
    const line=el('p','',[el('span','sub',t('cs.il.totals',{n:shown.length})),...ct.rows.map((r)=>el('b','num',mc(r[0],r[1])))]);
    totals.replaceChildren(line,...(ct.copies?[el('p','sub',t(ct.copies===1?'cs.il.copy':'cs.il.copies',{n:ct.copies}))]:[]),...(ct.skipped?[el('p','sub',t('cs.il.skipped',{n:ct.skipped}))]:[]));
    if(ct.rows.length<2)return;
    rates().then((fx)=>{if(!totals.isConnected||totals.firstChild!==line)return;const cv=convertedTotal(ct.rows,fx);if(!cv)return;
      totals.append(cv.ok?el('p','ilist-cv',[el('b','num',mc(cv.target,cv.cents)),' ',t('cs.il.converted',{rates:cv.used.map((u)=>t('cs.il.rate',{from:u.from,per:u.per_unit,to:u.to,at:stamp(u.at),proposal:u.proposal_id})).join('; ')})])
        :el('p','sub',t('cs.il.no_rate',{missing:cv.missing.join(', '),target:cv.target})))},()=>undefined)}
  const list=el('div','card list');const bar=el('div','bar'+(embed?'':' chipsbar'),embed?[el('h2','',t('nav.invoices'))]:[]);const more=btn(t('cs.load_more'));more.hidden=true;
  ${/* Where the money stands (26 Nov, Max: "more colours ... more details"): waiting for Face ID (violet), to act on
     (amber), paid (green), stopped (rose), each its total and count, and one bar of their shares; a cell filters the list.
     Amounts only when every invoice is in one currency; counts otherwise. */""}
  const sum=el('div','isum');
  function drawSum(){const C=(all[0]||{}).currency,same=all.every((i)=>i.currency===C);
    const g=[['waiting_cfo','v'],['act','a'],['paid','p'],['blocked','r']].map(([k,c])=>{const xs=all.filter(k==='blocked'?(i)=>['blocked','rejected'].includes(i.status)&&!ownPay(i):FILTERS.find((f)=>f[0]===k)[2]);return {k,c,n:xs.length,v:xs.reduce((n,i)=>n+inC(i),0)}}).filter((x)=>x.c!=='r'||x.n);
    const tot=same?g.reduce((n,x)=>n+Math.max(0,x.v),0):0,sb=el('div','isb');sb.setAttribute('aria-hidden','true');
    for(const x of g)if(x.v>0&&tot){const s=el('span',x.c);s.style.width=(x.v/tot*100).toFixed(2)+'%';sb.append(s)}
    sum.replaceChildren(...g.map((x)=>{const b=el('button','isc '+x.c,[el('span','isl',[el('i',''),x.c==='r'?t('cs.dash.inv_stopped'):FILTERS.find((f)=>f[0]===x.k)[1],el('span','isn',String(x.n))]),el('b','num',same?mc(C,x.v):String(x.n))]);b.type='button';
      b.setAttribute('aria-pressed',String(filter===x.k));b.onclick=()=>{filter=x.c==='r'&&!all.some((i)=>i.status==='blocked')?'rejected':x.k;draw()};return b}),sb)}
  function draw(){
    bar.querySelectorAll('.chip').forEach(c=>c.remove());
    for(const [k,label,fn] of FILTERS){const n=all.filter(fn).length;// To sign, held, ready, paid and rejected add up to all; the older groups open where a link names them.
      if(k!=='all'&&!n||['act','blocked','open'].includes(k)&&filter!==k)continue;const b=el('button','chip',[label||(k==='own'||k==='paid_elsewhere'?ouw('f_'+k):td('f_'+k)),' ',el('b','',String(n))]);b.type='button';b.setAttribute('aria-pressed',String(filter===k));b.onclick=()=>{filter=k;draw()};bar.append(b)}
    list.replaceChildren();
    if(!all.length){sum.replaceChildren();list.append(stateBox('none','inbox',t('no_invoices_yet'),agClosed(mine)&&!(files&&agTick(mine))?agw('g_after'):files?t('cs.eng.empty_sub'):t('cs.invoices_empty_sub')));return}
    if(!embed)drawSum();
    const byStatus=all.filter(FILTERS.find(f=>f[0]===filter)[2]);
    const shown=invoiceQuery(Q.sort?byStatus:byStatus.slice().reverse(),Q);
    ${/* A tick on an invoice the search or a filter now hides is taken off: Pay selected pays only what is in view. */""}
    if(SEL.size){const seen=new Set(shown.map((i)=>i.id));for(const id of [...SEL])if(!seen.has(id))SEL.delete(id)}
    drawTotals(shown);filterCount();
    list.classList.toggle('selectable',canSel);
    list.append(canSel?selHead(shown):rowHead());if(!shown.length)list.append(stateBox('none','inbox',t('nothing_here'),t('no_invoice_in_state')));
    longRows(list,shown,canSel?selRow:invoiceRow);
    drawSel();
  }
  ${/* A ready invoice's tick box beside its row (the row stays the link to the invoice); other rows keep the space. */""}
  function selRow(i){const box=el('span','selcb');
    if(i.status==='ready'){const cb=el('input','');cb.type='checkbox';cb.checked=SEL.has(i.id);cb.setAttribute('aria-label',t('cs.sel.select',{id:i.invoice_no||i.id}));
      cb.onchange=()=>{if(cb.checked){if(SEL.size>=BATCH_MAX){cb.checked=false;selOut.replaceChildren(note(t('cs.sel.max',{n:BATCH_MAX}),'warn'));return}SEL.add(i.id)}else SEL.delete(i.id);drawSel()};box.append(cb)}
    return el('div','selrow',[box,invoiceRow(i)])}
  function selHead(shown){const ready=shown.filter((i)=>i.status==='ready').slice(0,BATCH_MAX);const box=el('span','selcb');
    if(ready.length){const cb=el('input','');cb.type='checkbox';cb.checked=ready.every((i)=>SEL.has(i.id));cb.setAttribute('aria-label',t('cs.sel.all'));
      cb.onchange=()=>{SEL.clear();if(cb.checked)for(const i of ready)SEL.add(i.id);draw()};box.append(cb)}
    return el('div','selrow th',[box,rowHead()])}
  function drawSel(){if(!canSel)return;const n=SEL.size;selBar.hidden=!n;if(!n){selBar.replaceChildren();return}
    const pay=btn(t('cs.sel.pay',{n}),'primary','wallet');pay.onclick=()=>paySelected(pay);const clr=btn(t('cs.sel.clear'),'','x');clr.onclick=()=>{SEL.clear();draw()};
    const sum={};for(const i of all)if(SEL.has(i.id))sum[i.currency]=(sum[i.currency]||0)+toCents(i.total);
    selBar.replaceChildren(el('b','num',Object.keys(sum).map((c)=>mc(c,sum[c])).join(' + ')),el('span','sub',t('cs.sel.count',{n,max:BATCH_MAX})),pay,clr)}
  ${/* What the batch did with each invoice it was given: in it (its line's proposal, then its status once signed), or
     not, with the engine's reason.
     Who is paid and how much: from the batch's signed lines; the list's own figures only for an invoice that is not in it. */""}
  function batchTable(ids,r,st){const by=new Map(all.map((i)=>[i.id,i])),cd=r.proposal&&factsIn(r.proposal).batch_card,line=new Map(((cd&&cd.lines)||[]).map((l)=>[l.id,l])),plan=new Map((r.planned||[]).map((x)=>[x.id,x])),why=new Map((r.not_planned||[]).map((x)=>[x.id,x.reason]));
    const tb=el('tbody','');
    for(const id of ids){const i=by.get(id)||{},x=plan.get(id),l=x&&line.get(x.proposal_id);
      tb.append(el('tr','',[el('td','',[el('b','',l?l.payee:i.vendor||id),el('span','sub',' '+((l&&l.invoice_no)||i.invoice_no||id))]),el('td','num',l?l.amount:!x&&i.total?maI(i):'–'),
        el('td','',x?[el('span','pill',t('cs.sel.in_batch')),' ',el('code','idc',x.proposal_id)]:[el('span','pill warn',t('cs.sel.not_in'))]),
        el('td','',x?(st?st[id]?tk('cs.sel.st.'+st[id],st[id]):'–':t('cs.sel.waits_short')):(why.get(id)||''))]))}
    return el('div','scroll',[el('table','table seltbl',[el('thead','',[el('tr','',[el('th','',t('supplier')),el('th','',t('amount')),el('th','',t('cs.sel.batch')),el('th','',t('status'))])]),tb])])}
  async function paySelected(b){const ids=[...SEL];b.disabled=true;selOut.replaceChildren();let r;
    try{r=await engineCall('/v1/engine/batch',{method:'POST',body:{invoice_ids:ids}})}
    catch(e){if(e instanceof Expired)return;b.disabled=false;selOut.replaceChildren(el('div','card panel selpanel',[el('h2','',t('cs.sel.result')),note(e.message,'bad'),batchTable(ids,{planned:[],not_planned:(e.body&&e.body.not_planned)||[]},null)]));return}
    SEL.clear();draw();reload().catch(()=>{});
    ${/* Only who approves signs (the CFO, or an owner of a company with no CFO), with their own approval key. */""}
    const signer=((await me()).scopes||[]).includes('approve');
    const panel=el('div','card panel selpanel'),said=el('div',''),out=ids.filter((x)=>!(r.planned||[]).some((y)=>y.id===x));said.setAttribute('role','status');
    const show=(kids,st)=>panel.replaceChildren(el('h2','',t('cs.sel.result')),el('p','sub',t('cs.sel.lede')),...kids,...(st?[batchTable(ids,r,st)]:[]),said);
    ${/* The card, with the next button for this person; a press goes on from what the engine answers (./batchStep.ts). */""}
    const card=(p,more,mine,words)=>{const sign=more?batchBtn(p,mine,t('cs.sel.sign')):null;said.replaceChildren(...words);
      if(sign)sign.onclick=()=>batchPress(p,sign,{draw:card,say:(n)=>said.replaceChildren(n),signed:(kids)=>{said.replaceChildren();show([dl([[t('cs.eng.terms_hash'),p.terms_sha256,'mono']]),...kids])},more:(n)=>panel.append(n),done:(a)=>done(p,a)});
      show(batchAbove(p,{sign,over:()=>{selOut.replaceChildren();return reload()},ids:mine,wait:signer?null:el('div','',[note(t('cs.sel.waits'),'info'),el('div','acts',[batchLink(p.id)])]),more:out.length?[batchTable(out,r,null)]:[]}))};
    const done=async(p,a)=>{const st={};
      for(const x of r.planned||[]){try{st[x.id]=(await engineCall('/v1/engine/proposals/'+encodeURIComponent(x.proposal_id))).proposal.status}catch(e){if(e instanceof Expired)return}}
      try{const held=await decidedBox(p.id,reload);said.replaceChildren();show([dl([[t('cs.eng.terms_hash'),p.terms_sha256,'mono']]),...(held?[]:[note(a.message,'ok')])],st);if(held)panel.append(held)}finally{await reload()}};
    card(r.proposal,signer,signer?myKeyIds(await engineStatus()):[],[]);selOut.replaceChildren(panel)}
  let gen=0;
  async function page(){const g=gen;const p=await api('/v1/invoices?limit=200'+(cursor?'&cursor='+encodeURIComponent(cursor):''));if(g!==gen)return;await readStands(all.concat(p.items));if(g!==gen)return;all=all.concat(p.items);cursor=p.next_cursor;more.hidden=!cursor;drawSuppliers();draw()}
  more.onclick=()=>page();
  ${/* The first page again, drawn once it has come (no empty list in between); one reload at a time, and one more if asked meanwhile. */""}
  let reloading=null,again=false;
  function reload(){if(reloading){again=true;return reloading}
    reloading=(async()=>{try{do{again=false;gen++;const p=await api('/v1/invoices?limit=200');await readStands(p.items);all=p.items;cursor=p.next_cursor;more.hidden=!cursor;drawSuppliers();draw()}while(again)}
      catch(e){if(!(e instanceof Expired))list.before(note(e.message,'bad'))}finally{reloading=null}})();
    return reloading}
  ${/* The call-backs of new or changed supplier accounts (X-PLAN-062): one link away, for who works them. */""}
  const cbLink=eng&&!(ME&&ME.demo)&&((ME&&ME.scopes)||[]).some((s)=>CB_WORK.includes(s))?(()=>{const a=el('a','btn',[ic('shield-check'),t('cs.cb.open_link')]);a.href='#/callbacks';return a})():null;
  wrap.append(tools,bar,sum,totals,selBar,selOut,list,more);
  ${/* The mails that brought no invoice (./consoleMailLeft.ts), above the list: they are not in it. */""}
  const mails=files&&mlMay(mine)?mailCard(mine,{filed:reload}):null;
  const nodes=[embed?null:head(t('nav.invoices'),files?agClosed(mine)?t('cs.eng.invoices_lede0'):t('cs.eng.invoices_lede'):ME&&ME.demo?t('cs.demo.invoices_lede'):t('cs.invoices_lede'),cbLink?[cbLink]:null),agClosed(mine)?note(agGate(mine,'g_page'),agTick(mine)?'info':'warn'):null,files&&agClosed(mine)&&agTick(mine)?agHand():null,files&&!agClosed(mine)?uploadRow({filed:reload}):null,mails?mails.el:null,files&&eng&&!embed?stoppedLine():null,wrap,
    ${/* The company's test bank and what the engine is doing, after the invoices: the list is what someone opens this page for. */""}
    write?awxBar({reload}):null,eng?workPanel():null].filter(Boolean);
  if(embed)embed.replaceChildren(...nodes);else view().replaceChildren(...nodes);
  if(mails)mails.draw().then(()=>{if(live()&&q&&q.get('at')==='mail'&&!mails.el.hidden)mails.el.scrollIntoView({block:'start'})});
  ${/* An invoice that arrived, was paid or was filed in the archive: the list is read again. */""}
  if(eng)WORK.onEvents=(evs)=>{if(evs.some((e)=>e.event==='ap.received'||e.event==='vault.filed'||(e.event==='ap.status'&&e.fields&&e.fields.status==='paid')))reload()};
  await page();
  ${/* A request nobody signed in its time frees its invoices again (./everyone.ts ranOut): asked for by whoever may. */""}
  if(eng&&mayFree()&&all.some((i)=>i.status==='waiting_cfo'))api('/v1/engine/invoices',{bg:true}).then((r)=>ranOut((r.items||[]).filter((i)=>i.status==='waiting_cfo').map((i)=>i.proposal),live,reload)).catch(()=>{});
}
const RES={block:['octagon-x',t('res.block')],review:['triangle-alert',t('res.review')],wait:['clock',t('res.wait')],warn:['triangle-alert',t('res.warn')]};
${/* --- The proof on a paid invoice (engine only): paid, booked, archived, each from what the read model and the archive say --
   Every page of a list route (limit 200, its cursor), so nothing is missed on a busy company. */""}
async function everyPage(path){let out=[],cursor=null;for(let n=0;n<50;n++){const r=await api(path+(path.includes('?')?'&':'?')+'limit=200'+(cursor?'&cursor='+encodeURIComponent(cursor):''));out=out.concat(r.items||[]);cursor=r.next_cursor;if(!cursor)break}return out}
${/* A path segment as the archive names it (src/vault/layout.ts safeSegment), to find this invoice's receipt by its name. */""}
const seg=(s)=>{let v=String(s||'').normalize('NFC').replace(/\p{Cf}/gu,'').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g,' ').replace(/\.{2,}/g,' ').replace(/\s+/g,' ').trim().replace(/^[.\s]+|[.\s]+$/g,'');if(v.length>120)v=v.slice(0,120).replace(/[.\s]+$/g,'');return v||'_'};
const fileName=(p)=>String(p).slice(String(p).lastIndexOf('/')+1);
${/* A file's folder as a person reads it: below the company's own root folder, the steps spaced so it wraps between them. */""}
const folderWords=(p)=>String(p).split('/').slice(1,-1).join(' / ');
const kb=(n)=>t('cs.eng.kb',{n:(Math.max(0,Number(n)||0)/1024).toFixed(1)});
${/* This invoice's files: the original by its own hash (the invoice's doc_sha256), the receipt by the name the archive gives it
   (Betalingen/ or, for an English company, Payments/<date> <supplier> <invoice no>.pdf, or that name with a correction or id beside it).
   The archive cleans the receipt's whole name as one piece (src/vault/layout.ts paymentPath and safeSegment), so it is
   cleaned here the same way, from the file's own date; a correction or an id stands in brackets before .pdf. */""}
function filesOf(i,files){
  const ours=files.filter((f)=>{if(f.kind==='invoice')return !!i.doc_sha256&&f.sha256===i.doc_sha256;if(f.kind!=='receipt')return false;
    const n=fileName(f.path),d=n.slice(0,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(d))return false;
    const want=seg(d+' '+i.vendor+' '+i.invoice_no+'.pdf');return n===want||n.replace(/ \([^()]*\)(\.pdf)$/i,'$1')===want});
  return ours.sort((a,b)=>(a.kind===b.kind?a.path.localeCompare(b.path):a.kind==='invoice'?-1:1))}
${/* A file's name to open it in the viewer, its folder small beneath. */""}
function fileItem(f,open){const b=el('button','linkish',fileName(f.path));b.type='button';b.setAttribute('aria-pressed','false');b.onclick=()=>open(f,b);
  return el('li','',[b,el('span','fd',folderWords(f.path))])}
${/* One file of the archive in the sandboxed frame; the button that opened it is marked. */""}
function vaultOpener(box,list){return (f,b)=>{for(const x of list.querySelectorAll('button[aria-pressed]'))x.setAttribute('aria-pressed','false');b.setAttribute('aria-pressed','true');
  box.replaceChildren(el('p','wait',t('drawing_document')));drawPdf('/v1/engine/vault/file?path='+encodeURIComponent(f.path),box,fileName(f.path))}}`;
