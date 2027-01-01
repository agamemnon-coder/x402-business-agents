// The console's Payments, the archive of files, the calls back to suppliers, and the parts the books share (a journal's
// table, the exports). Plain browser JavaScript in one raw string, put into the page's one script by ./console.ts, which
// holds what it calls.

export const BOOKS_PAGES_JS = String.raw`async function transactionsView(q0){const onPage=running();
  title(t('cs.nav.payments'));
  ${/* A chart's link opens this list already filtered (a week, a day, a rail): the filters below show what is applied. */""}
  const q=new URLSearchParams();const iso=/^\d{4}-\d{2}-\d{2}$/;
  if(q0&&q0.get){const r=q0.get('rail'),f=q0.get('from'),to=q0.get('to');if(r&&RAILS.some(([k])=>k&&k===r))q.set('rail',r);if(f&&iso.test(f))q.set('from',f);if(to&&iso.test(to))q.set('to',to)}
  const sel=(opts,key)=>{const s=el('select','field');for(const [v,l] of opts){const o=el('option','',l);o.value=v;s.append(o)}s.onchange=()=>{if(s.value)q.set(key,s.value);else q.delete(key);load()};return s};
  const curIn=el('input','field');curIn.placeholder='EUR';curIn.maxLength=4;curIn.onchange=()=>{const v=curIn.value.trim().toUpperCase();if(/^[A-Z]{3,4}$/.test(v))q.set('currency',v);else q.delete('currency');load()};
  const from=el('input','field');from.type='date';from.setAttribute('aria-label',t('cs.tx.from_date'));from.onchange=()=>{if(from.value)q.set('from',from.value);else q.delete('from');load()};
  const to=el('input','field');to.type='date';to.setAttribute('aria-label',t('cs.tx.to_date'));to.onchange=()=>{if(to.value)q.set('to',to.value);else q.delete('to');load()};
  const csv=btn('CSV','','download');csv.onclick=()=>download('/v1/transactions/export.csv?'+q.toString(),'transactions.csv').catch(e=>{if(!(e instanceof Expired))list.before(note(e.message,'bad'))});
  const tiles=el('div','tiles figs'),allSaid=el('p','tx-all',''),feeNote=el('p','fine','');const list=el('ul','rows tx');
  const railSel=sel(RAILS,'rail');railSel.value=q.get('rail')||'';from.value=q.get('from')||'';to.value=q.get('to')||'';
  ${/* Looking for one payment is the exception: the filters fold out, and stand open when a link already set one. */""}
  const filters=el('details','tx-filter',[el('summary','',[ic('search'),inLang(['Find a payment','Een betaling zoeken'])]),el('div','form-row',[fld(t('rail'),railSel),fld(t('tx.state'),sel(RECS,'reconciliation')),fld(t('tx.currency'),curIn),fld(t('cs.from'),from),fld(t('cs.to'),to)])]);filters.open=!!q.toString();
  if(!onPage())return;view().replaceChildren(head(t('cs.nav.payments'),t('cs.tx_lede'),[csv]),reconCard(),tiles,allSaid,filters,list,feeNote);
  async function load(){
    const [s,p]=await Promise.all([api('/v1/transactions/summary?'+q.toString()),api('/v1/transactions?limit=200&'+q.toString())]);
    const tot=s.totals||[];const inn={},out={},fee={};for(const t of tot){inn[t.currency]=Math.round(Number(t.in||0)*100);out[t.currency]=Math.round(Number(t.out||0)*100);if(t.fees)fee[t.currency]=Math.round(Number(t.fees)*100)}
    ${/* Two figures; and what is wrong only when something is. All in order is one sentence. */""}
    const bad=s.check.unreconciled,free=s.check.without_approval.length;
    tiles.replaceChildren(...[tile(t('cs.tile.in'),'arrow-down-left',money(inn),others(inn)||null,'k-in'),tile(t('cs.tile.out'),'arrow-up-right',money(out),others(out)||null,'k-out'),
      bad?tile(t('tx.tile.unreconciled'),'shield-check',String(bad),t('cs.x.look'),'alert'):null,free?tile(t('tx.tile.no_approval'),'octagon-x',String(free),t('cs.x.look'),'alert'):null].filter(Boolean));
    const looks=p.items.filter((r)=>txState(r)[0]==='look').length;
    allSaid.textContent=!p.items.length||q.toString()?'':looks?(looks===1?inLang(['1 payment needs a look.','1 betaling vraagt een blik.']):inLang([looks+' payments need a look.',looks+' betalingen vragen een blik.'])):!bad&&!free?inLang(['Every payment was allowed and is in your books.','Elke betaling was toegestaan en staat in je boeken.']):'';
    list.replaceChildren();
    ${/* Nothing paid at all: no figures, no filters and no table's head over nothing, only what comes first. */""}
    const none=!p.items.length&&!q.toString();tiles.hidden=filters.hidden=csv.hidden=none;
    if(none){const go=el('a','btn primary',t('cs.tx_none_b'));go.href='#/invoices';list.replaceChildren(el('li','',still('coin',t('cs.tx_none_h'),t('cs.tx_none'),[go])))}
    else if(!p.items.length)list.append(el('li','',stateBox('none','arrow-left-right',t('cs.no_movements'),t('cs.nothing_matches'))));
    if(ME&&ME.demo&&p.items.length)feeNote.textContent=t('cs.x.rails_demo');
    ${/* From an invoice's own trail (./consoleTrace.ts): the payment it names is the one marked. */""}
    const from1=q0&&q0.get?q0.get('invoice'):null;
    for(const r of p.items)list.append(txRow(r,!!(from1&&r.invoice&&r.invoice.ap_id===from1)));
    if(p.next_cursor)list.append(el('li','',el('p','sub',t('cs.newest_200'))));
  }
  await load();
}

${/* --- The archive (engine only): the vault's folder tree as its indexes list it, each file in the same sandboxed frame ----- */""}
async function archiveView(){const onPage=running();
  title(t('cs.eng.archive'));
  ${/* Review, 13 Nov: without an engine (a guest, a cloud with none) /v1/engine/vault answers 404, which showed "Could not
     load this page" and an error in the browser's console. The page asks the engine first, as its links do, and says why. */""}
  if(!(await engineStatus())){const back=el('a','btn',t('cs.eng.archive_back'));back.href='#/overview';if(!onPage())return;view().replaceChildren(head(t('cs.eng.archive')),el('div','card panel',[note(t('cs.eng.archive_off')),back]));return}
  const v=await api('/v1/engine/vault');const files=v.files||[];
  ${/* The tree from the paths: the product's own (Dutch) folder names, as they are. */""}
  const root={dirs:new Map(),files:[]};
  for(const f of files){let n=root;const parts=String(f.path).split('/');for(const p of parts.slice(0,-1)){if(!n.dirs.has(p))n.dirs.set(p,{dirs:new Map(),files:[]});n=n.dirs.get(p)}n.files.push(f)}
  const count=(n)=>n.files.length+[...n.dirs.values()].reduce((s,d)=>s+count(d),0);
  const pages=el('div','pages',[el('p','wait',t('cs.eng.archive_pick'))]);const fn=el('span','fn',t('cs.eng.archive'));
  const viewer=el('div','card docv',[el('div','bar2',[ic('file-text'),fn]),pages]);
  const tree=el('div','card panel archive');
  const draw=vaultOpener(pages,tree);
  const open=(f,b)=>{fn.textContent=fileName(f.path);draw(f,b);viewer.scrollIntoView({block:'nearest'})};
  const items=(fs)=>{const u=el('ul','files');for(const f of fs.slice().sort((a,b)=>a.path.localeCompare(b.path))){const li=fileItem(f,open);li.querySelector('.fd').textContent=kb(f.bytes)+' · '+day(f.added_at);u.append(li)}return u};
  ${/* Folders as native folds: the company and its years open, everything below the year folded. */""}
  const folder=(name,n,depth)=>{const d=el('details','',[el('summary','',name+' ('+count(n)+')'),...[...n.dirs.entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(([k,c])=>folder(k,c,depth+1)),n.files.length?items(n.files):null]);d.open=depth<2;return d};
  if(!files.length)tree.append(el('p','lede',t('cs.eng.archive_empty')));
  for(const [k,c] of [...root.dirs.entries()].sort((a,b)=>a[0].localeCompare(b[0])))tree.append(folder(k,c,0));
  if(root.files.length)tree.append(items(root.files));
  if(!onPage())return;view().replaceChildren(head(t('cs.eng.archive'),t('cs.eng.archive_lede')),el('div','split',[tree,viewer]));
}

${/* --- Call-backs (engine only; X-PLAN-062, docs/security/fraud-defense.md) --------------------------------------------
   A new or changed supplier account is paid nothing until a person calls the supplier on a contact from before the
   change (GET /v1/engine/callbacks names it) and records what was said: one of the fixed codes, no free text, signed with
   the person's own approval passkey over the statement's challenge (SHA-256("purser/callback/v1" || outcome_sha256), as
   the engine hands it out). The engine verifies it; nothing here approves or pays. Contacts come from the company's own
   records, added by an owner with a fresh passkey check (the api() helper asks for it). */""}
const CB_WORK=['ap','approve','admin'];
const cbWhen=(iso)=>iso?stamp(iso):'';
const cbTel=(c)=>{if(c.kind!=='phone')return el('span','mono',c.value);const a=el('a','mono',c.value);a.href='tel:'+String(c.value).replace(/[^+0-9]/g,'');return a};
const cbContact=(c)=>c?el('p','',[el('b','',t('cs.cb.call')+': '),cbTel(c),' ',el('span','sub',t('cs.cb.contact_from',{source:tk('cs.cb.src.'+c.source,c.source),at:cbWhen(c.added_at)})),c.printed_on?note(t('cs.cb.printed_on',{id:c.printed_on}),'warn'):c.added_after?note(t('cs.cb.added_after',{id:c.added_after}),'warn'):null,c.other_person?note(t('cs.cb.other_person'),'warn'):null]):null;
async function callbacksView(_q,flash){const onPage=running();
  title(t('cs.cb.title'));
  const eng=await engineStatus();
  if(!eng){const back=el('a','btn',t('cs.eng.archive_back'));back.href='#/overview';if(!onPage())return;view().replaceChildren(head(t('cs.cb.title')),el('div','card panel',[note(t('cs.eng.archive_off')),back]));return}
  const m=await me();const scopes=(m&&m.scopes)||[];
  if(!scopes.some((s)=>CB_WORK.includes(s))){if(!onPage())return;view().replaceChildren(head(t('cs.cb.title'),t('cs.cb.lede')),el('div','card panel',[note(t('cs.cb.not_yours'))]));return}
  const [q,held]=await Promise.all([engineCall('/v1/engine/callbacks'),engineCall('/v1/engine/bill-calls')]);
  const msg=el('div','');msg.setAttribute('role','status');msg.setAttribute('aria-live','polite');
  const say=(text,tone)=>{msg.replaceChildren(note(text,tone))};if(flash)say(flash[0],flash[1]);
  const fail=(e)=>{if(!(e instanceof Expired))say(e&&e.name==='NotAllowedError'?t('cs.cb.cancelled'):e.message,'bad')};
  ${/* Waiting: the accounts a change made with no call-back open or confirmed; the contact a call-back would use. */""}
  const waiting=el('section','flat',[el('h2','',t('cs.cb.waiting_h'))]);
  ${/* No number from before the change: an owner puts one on file that they found themselves, with where. The engine
     asks again about one the bill or its mail prints, and refuses the bill or a mail as the place. */""}
  const owner=scopes.includes('admin')&&m.kind==='session';
  const found=(w)=>{if(!owner)return el('p','sub',t('cs.cb.find_owner'));
    const value=el('input','field');value.type='tel';value.maxLength=40;value.autocomplete='off';const where=el('input','field');where.maxLength=120;where.autocomplete='off';
    const put=btn(t('cs.cb.found_add'),'primary','check');const ask=el('div','');ask.setAttribute('role','status');ask.setAttribute('aria-live','polite');
    const send=async(printed)=>{put.disabled=true;ask.replaceChildren();
      try{const r=await engineCall('/v1/engine/callbacks/accounts/'+encodeURIComponent(w.account_id)+'/phone',{method:'POST',body:Object.assign({value:value.value.trim(),where:where.value.trim()},printed?{printed:true}:{})});return callbacksView(null,[t('cs.cb.found_done',{id:r.contact.contact_id}),'ok'])}
      catch(e){put.disabled=false;
        ${/* A number that the supplier's own bill prints: said first, and taken only when the owner says it again. */""}
        if(e&&e.code==='printed_on_bill'){const yes=btn(t('cs.cb.found_elsewhere'),'','check');yes.onclick=()=>send(true);ask.replaceChildren(note(t(e.body&&e.body.how==='unread'?'cs.cb.unread_ask':e.body&&e.body.how==='unknown'?'cs.cb.long_ask':'cs.cb.printed_ask',{id:(e.body&&e.body.printed_on)||''}),'warn'),el('div','row2',[yes]));return}
        fail(e)}};
    put.onclick=()=>send(false);
    return el('div','',[el('div','form2',[fld(t('cs.cb.found_value'),value),fld(t('cs.cb.found_where'),where)]),el('div','row2',[put]),ask])};
  ${/* The numbers a call could not reach: each may be tried again, by name. */""}
  const again=(w)=>(w.unreachable||[]).map((c)=>{const b=btn(t('cs.cb.again'),'','arrow-right');b.onclick=async()=>{b.disabled=true;try{const r=await engineCall('/v1/engine/callbacks/open',{method:'POST',body:{account:w.account_id,contact_id:c.contact_id}});return callbacksView(null,[t('cs.cb.started',{task:r.task.task_id}),'ok'])}catch(e){b.disabled=false;fail(e)}};
    return el('div','',[el('p','',[t('cs.cb.not_reached')+' ',cbTel(c)]),el('div','row2',[b])])});
  if(!q.waiting.length)waiting.append(el('p','sub',t('cs.cb.waiting_none')));
  for(const w of q.waiting){
    const start=btn(t('cs.cb.start'),'primary','arrow-right');start.disabled=!w.contact;
    start.onclick=async()=>{start.disabled=true;try{const r=await engineCall('/v1/engine/callbacks/open',{method:'POST',body:{account:w.account_id}});return callbacksView(null,[t('cs.cb.started',{task:r.task.task_id}),'ok'])}catch(e){start.disabled=false;fail(e)}};
    waiting.append(el('div','cbrow',[el('h3','',w.vendor),dl([[t('cs.cb.account'),w.account,'mono'],[t('cs.cb.change'),(w.reason==='new_payee'?t('cs.cb.reason_new_payee'):t('cs.cb.reason_account_change'))+' · '+w.change_ref],[t('cs.cb.requested'),cbWhen(w.requested_at)]]),
      w.denied?note(t('cs.cb.denied',{task:w.denied}),'bad'):null,w.by_email?note(t('cs.cb.by_email'),'warn'):null,
      el('p','',[el('b','',t('cs.cb.call_them'))]),...(w.contact?[cbContact(w.contact),el('div','row2',[start])]:w.denied?[]:[note(t(w.unreachable&&w.unreachable.length?'cs.cb.find_other':'cs.cb.find'),'warn'),...again(w),found(w)])]))}
  ${/* Open: the call to make, then the outcome, recorded with Face ID over the statement the engine hands out. */""}
  const tasks=el('section','flat',[el('h2','',t('cs.cb.tasks_h'))]);
  if(!q.tasks.length)tasks.append(el('p','sub',t('cs.cb.tasks_none')));
  for(const k of q.tasks){
    const fs=el('fieldset','cbout',[el('legend','',t('cs.cb.outcome'))]);const name='cb-'+k.task_id;
    for(const code of k.outcomes){const r=el('input','');r.type='radio';r.name=name;r.value=code;r.id=name+'-'+code;const l=el('label','',tk('cs.cb.o.'+code,code));l.htmlFor=r.id;fs.append(el('div','radio',[r,l]))}
    const rec=btn(t('cs.cb.record'),'primary','scan-face');
    rec.onclick=async()=>{const pick=fs.querySelector('input:checked');if(!pick){fs.querySelector('input').focus();return}
      rec.disabled=true;
      try{const st=await engineCall('/v1/engine/callbacks/'+encodeURIComponent(k.task_id)+'/statement?outcome='+encodeURIComponent(pick.value));
        const c=await passkeyFor(st);
        const r=await engineCall('/v1/engine/callbacks/'+encodeURIComponent(k.task_id)+'/outcome',{method:'POST',body:{outcome:st.outcome,recorded_at:st.recorded_at,credential:signedOf(c)}});
        engineStale();return callbacksView(null,[r.lifted?t('cs.cb.lifted'):t('cs.cb.recorded',{outcome:tk('cs.cb.o.'+st.outcome,st.outcome)}),r.lifted?'ok':'info'])}
      catch(e){rec.disabled=false;fail(e)}};
    tasks.append(el('div','cbrow',[el('h3','',k.vendor+' · '+k.task_id),dl([[t('cs.cb.account'),k.account,'mono'],[t('cs.cb.change'),k.change_ref],[t('cs.cb.requested'),cbWhen(k.requested_at)]]),k.contact&&k.contact.kind==='email'?note(t('cs.cb.email_only'),'warn'):null,cbContact(k.contact),fs,el('div','row2',[rec])]))}
  ${/* Recorded: the latest outcomes, who and when. */""}
  const done=q.done.length?el('section','flat',[el('h2','',t('cs.cb.done_h')),el('ul','cbdone',q.done.map((d)=>el('li','',[el('b','',d.task_id+' · '+d.vendor),' ',d.account,' · ',tk('cs.cb.o.'+d.outcome,d.outcome),' · ',cbWhen(d.recorded_at),d.person?' · '+t('cs.cb.by',{person:d.person}):''])))]):null;
  ${/* The master data: what is on file, and (an owner) a contact added from the company's own records. */""}
  const contacts=el('section','flat',[el('h2','',t('cs.cb.contacts_h')),el('p','sub',q.contacts.length?t('cs.cb.need_phone'):t('cs.cb.contacts_none')+' '+t('cs.cb.need_phone')),el('p','sub',t('cs.cb.contacts_lede'))]);
  if(q.contacts.length)contacts.append(el('ul','cbcontacts',q.contacts.map((c)=>el('li','',[el('b','',c.vendor+' · '+c.contact_id),' ',cbTel(c),' ',el('span','sub',t('cs.cb.contact_from',{source:tk('cs.cb.src.'+c.source,c.source),at:cbWhen(c.added_at)}))]))));
  if(owner){
    const vendor=el('input','field');vendor.maxLength=200;vendor.autocomplete='off';
    const kind=el('select','field');for(const [v,k] of [['phone','cs.cb.kind_phone'],['email','cs.cb.kind_email']]){const o=el('option','',t(k));o.value=v;kind.append(o)}
    const value=el('input','field');value.maxLength=200;value.autocomplete='off';
    const source=el('select','field');for(const v of ['contract','master_data','onboarding_call','prior_correspondence']){const o=el('option','',tk('cs.cb.src.'+v,v));o.value=v;source.append(o)}
    const ref=el('input','field');ref.maxLength=120;ref.autocomplete='off';
    const add=btn(t('cs.cb.add'),'primary','check');
    add.onclick=async()=>{add.disabled=true;
      try{const r=await engineCall('/v1/engine/supplier-contacts',{method:'POST',body:Object.assign({vendor:vendor.value.trim(),kind:kind.value,value:value.value.trim(),source:source.value},ref.value.trim()?{source_ref:ref.value.trim()}:{})});
        return callbacksView(null,[t('cs.cb.added',{id:r.contact.contact_id}),'ok'])}
      catch(e){add.disabled=false;fail(e)}};
    contacts.append(el('details','cb-add',[el('summary','',t('cs.cb.add_h')),el('div','form2',[fld(t('cs.cb.vendor'),vendor),fld(t('cs.cb.kind'),kind),fld(t('cs.cb.value'),value),fld(t('cs.cb.source'),source),fld(t('cs.cb.source_ref'),ref)]),el('div','row2',[add])]))}
  if(!onPage())return;view().replaceChildren(...[head(t('cs.cb.title'),t('cs.cb.lede')),q.on?null:note(t('cs.cb.off'),'warn'),msg,held.bills.length?billCallList(held,{owner,key:!!eng.my_passkey,may:owner||scopes.includes('approve')}):null,q.tasks.length?tasks:null,q.waiting.length?waiting:null,held.bills.length||q.tasks.length||q.waiting.length?null:still('people',t('cs.cb.none_h'),t('cs.cb.waiting_none')),done,contacts].filter(Boolean));
}

// --- Books
const RUBRIC=(k)=>tk('cs.rubric.'+k,k);

${/* --- Shared pieces of the enterprise pass (13 Nov) -------------------------------------------------------------------
   A VAT code in words where Purser knows it (cloud/src/tryCopy.ts vat), else the code itself. */""}
const vatWord=(code)=>tk('cs.vat.'+code,t('cs.vat_code',{code}));
${/* A ledger entry's lines as a table (date, entry, account, debit, credit), oldest first. */""}
function journalTable(items,empty,newest){
  const jl=(td,l)=>{td.dataset.l=l;return td};
  const tbl=el('table','table jt',[el('thead','',[el('tr','',[el('th','',t('date')),el('th','',t('cs.entry')),el('th','r',t('cs.debit')),el('th','r',t('cs.credit'))])])]);const tb=el('tbody','');
  const es=items.slice().sort((a,b)=>String(a.posting_date).localeCompare(String(b.posting_date))||a.entry_id-b.entry_id);if(newest)es.reverse();
  for(const e of es){tb.append(el('tr','en',[el('td','',day(e.posting_date)),el('td','',[el('b','','#'+e.entry_id+' '),data('journal',e.description||'')]),el('td',''),el('td','')]));
    ${/* The account's number in its kind's colour (1 assets, 2 liabilities, 3 equity, 4 revenue, 5 to 9 costs). */""}
    for(const l of e.lines||[])tb.append(el('tr','ln',[el('td',''),el('td','',[el('span','acn k'+String(l.account).charAt(0),String(l.account)),(ACCT[l.account]?' '+ACCT[l.account]:'')+(l.vat_code?' · '+vatWord(l.vat_code):'')]),jl(el('td','r',l.debit_cents?mc(l.currency,l.debit_cents):''),t('cs.debit')),jl(el('td','r',l.credit_cents?mc(l.currency,l.credit_cents):''),t('cs.credit'))]))}
  if(!es.length)tb.append(el('tr','',[el('td','',empty),el('td',''),el('td',''),el('td','')]));
  tbl.append(tb);return el('div','scroll',tbl)}
${/* The files for a bookkeeping package have a page of their own (./consoleBookFiles.ts), where nothing goes in twice. */""}
function exportsCard(){const go=el('a','btn',[bfw('open'),' ',ic('arrow-right')]);go.href='#/books/files';return el('section','flat exports',[el('p','sub',bfw('lede')),el('div','row2',go),codesLine()])}
const ext=(href,label)=>{const a=el('a','ext',[label,' ',ic('external-link')]);a.href=href;a.target='_blank';a.rel='noopener noreferrer';return a};
const shortHash=(h)=>String(h||'').slice(0,10)+'…'+String(h||'').slice(-6);




`;
