// Records (22 Dec 2026, governance): the one menu entry for what a firm shows its accountant or auditor, at most four
// pages: Access (who can reach the company, signed off by an owner with a passkey), Monthly (the digest every owner
// gets), Your data (who processes it, how long each kind is kept, export and erasure) and, since 24 Dec 2026, Incidents
// (the company's own record of data breaches with the 72-hour clock, ./consoleGov.ts; an owner's and the CFO's only:
// for anyone else the tab is not there). It was three; the law asks a firm for this record too (GDPR Art. 33(5)). The rest lives where people
// already look: the payment page says why it was paid or held (./consoleDossier.ts), people are changed in Settings.
// Read only, except an owner's sign-off, which changes nobody's access. Light and dark, 1440 and 390 (the design's
// tokens; rows like the Connections page's, no pills).
export const RECORDS_TABS = ["access", "monthly", "data", "incidents"] as const;

export const RECORDS_JS = String.raw`
const REC_TABS=${JSON.stringify(RECORDS_TABS)};
${/* Each page, by its tab: a tab is in the row only once its page is here. */""}
const REC_PAGES={};
const recTabName=(k)=>k==='incidents'?gvw('tab'):t('cs.rec.tab.'+k);
function recTabs(on,m){
  return el('nav','rec-tabs',REC_TABS.filter((k)=>REC_PAGES[k]&&(k!=='incidents'||gvMay(m))).map((k)=>{const a=el('a','rec-tab'+(k===on?' on':''),recTabName(k));a.href='#/records'+(k==='access'?'':'/'+k);if(k===on)a.setAttribute('aria-current','page');return a}));
}
async function recordsView(q,tab){const onPage=running();
  const m=await me();tab=REC_TABS.includes(tab)&&(tab!=='incidents'||gvMay(m))?tab:'access';
  title(t('cs.nav.records'));CRUMB=recTabName(tab);
  const body=el('div','rec-body');
  if(!onPage())return;view().replaceChildren(head(t('cs.nav.records'),t('cs.rec.lede')),recTabs(tab,m),body);
  ${/* On a phone the row is wider than the screen: the open tab is moved into it. */""}
  const nav=view().querySelector('.rec-tabs'),cur=nav&&nav.querySelector('[aria-current]');if(cur&&nav.scrollWidth>nav.clientWidth)nav.scrollLeft=cur.offsetLeft+cur.offsetWidth-nav.clientWidth+nav.offsetLeft;
  await REC_PAGES[tab](body,q);
}
${/* One row: what it is, a line under it, and what stands, in words. */""}
${/* The name and what stands on the first line (an amount stays on its right, on a phone too); the details under them. */""}
const recRow=(name,sub,said)=>el('li','rec-row',[el('b','rec-name',name),said!==null&&said!==undefined?el('span','rec-said',said):null,sub?el('span','rec-sub',sub):null]);
const recList=(h,items,empty)=>el('section','rec-sec',[el('h2','rec-h',h),items.length?el('ul','plain rec-rows',items):el('p','sub',empty)]);
${/* Reading matter: its name on a line, the rest behind it. */""}
const recFold=(h,kids,cls)=>el('details','rec-fold door'+(cls?' '+cls:''),[el('summary','',[el('h2','rec-h',h),ic('chevron-down')]),...kids.filter(Boolean)]);
${/* A page on paper hides nothing: every door opens before it prints. */""}
addEventListener('beforeprint',()=>{for(const d of document.querySelectorAll('#view details.door'))d.open=true});
const recDay=(iso)=>iso?day(iso):'';
${/* An owner's sign-off: the passkey step alone, so the pages around it may load late (./parts/split.ts keeps this one in the shell). */""}
async function signAccess(fingerprint){
  ${/* The passkey signs this list: SHA-256("purser/access-review/v1" ‖ SHA-256(the statement the server issued)), */""}
  ${/* the statement naming the company, this owner, the fingerprint shown, the time and a nonce; derived here. */""}
  const ch=await api('/v1/access-review/challenge',{method:'POST',body:{fingerprint}});
  const enc=new TextEncoder(),h=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(ch.statement))),tag=enc.encode('purser/access-review/v1'),u=new Uint8Array(tag.length+h.length);u.set(tag,0);u.set(h,tag.length);
  if(ch.statement.split('\n')[3]!==fingerprint)throw new Error(t('cs.rec.acc.changed'));
  let cred;try{cred=await navigator.credentials.get({publicKey:{challenge:new Uint8Array(await crypto.subtle.digest('SHA-256',u)),rpId:CFG.rpId,userVerification:'required',timeout:120000}})}
  catch(e){throw new Error(e&&e.name==='NotAllowedError'?t('cs.stepup.cancelled'):(e&&e.message)||String(e))}
  return api('/v1/access-review/sign-off',{method:'POST',body:{challenge_id:ch.challenge_id,credential_id:b64u(cred.rawId),assertion:assertionOf(cred)}});
}
REC_PAGES.access=async function(body){
  const m=await me();const owner=m.kind==='session'&&m.role==='owner'&&!m.demo;
  if(!owner){body.replaceChildren(still('people',t('cs.rec.acc.owners_only')));return}
  ${/* Who has access is shown after a fresh passkey check, as the CSV is. */""}
  if(!(S.up&&S.up.exp>Date.now())){const go=btn(t('cs.rec.acc.show'),'primary','scan-face');go.id='rec-show';const o=el('div','');o.setAttribute('role','status');
    go.onclick=async()=>{go.disabled=true;try{await stepUp();await REC_PAGES.access(body)}catch(e){if(!(e instanceof Expired))o.replaceChildren(note(e.message,'bad'))}finally{go.disabled=false}};
    body.replaceChildren(still('people',t('cs.rec.acc.why_check'),null,[go]),o);return}
  const r=await api('/v1/access-review');
  const last=r.last_sign_off;const due=Date.parse(r.due_at)<=Date.now();
  const state=el('p','rec-state'+(due?' due':''),last?t(due?'cs.rec.acc.last_due':'cs.rec.acc.last',{at:recDay(last.at),by:(r.people.find((p)=>p.id===last.by)||{}).person||last.by,due:recDay(r.due_at)}):t('cs.rec.acc.never',{due:recDay(r.due_at)}));
  const people=r.people.map((p)=>myRow(recRow(p.person,[cap(tk('cs.role.'+p.role,p.role)),t(p.passkeys===1?'cs.rec.acc.pk_one':'cs.rec.acc.pk',{n:String(p.passkeys)}),...(p.linked||[]).map((l)=>t('cs.rec.acc.linked',{provider:cap(String(l.provider))})),p.last_sign_in?t('cs.rec.acc.signed_in',{at:recDay(p.last_sign_in)}):t('cs.rec.acc.never_in')].join(' · '),tk('cs.rec.acc.st.'+p.status,p.status)),p,r));
  const keys=r.keys.map((k)=>recRow(k.name,[k.purpose?tk('cs.rec.acc.purpose.'+k.purpose,String(k.purpose)):null,t('cs.rec.acc.can',{s:String(k.scopes).split(/[ ,]+/).filter(Boolean).join(', ')}),k.created_by?t('cs.rec.acc.by',{who:k.created_by}):null,k.expires_at?t('cs.rec.acc.until',{at:recDay(k.expires_at)}):null].filter(Boolean).join(' · '),k.last_used_at?t('cs.rec.acc.used',{at:recDay(k.last_used_at)}):t('cs.rec.acc.unused')));
  const agents=r.agents.map((a)=>recRow(a.name,[t(a.kind==='connector'?'cs.rec.acc.connector':a.kind==='supplier_agent'?'cs.rec.acc.supplier_agent':'cs.rec.acc.passport'),t('cs.rec.acc.can',{s:a.can}),t('cs.rec.acc.since',{at:recDay(a.since)}),a.until?t('cs.rec.acc.until',{at:recDay(a.until)}):null].filter(Boolean).join(' · '),a.last_used_at?t('cs.rec.acc.used',{at:recDay(a.last_used_at)}):a.kind==='connector'?t('cs.rec.acc.unused'):''));
  const out=el('div','');out.setAttribute('role','status');
  ${/* Links that work without a sign-in, and where the data goes: what each may do, in the page's own language. */""}
  const links=(r.links||[]).map((x)=>{
    const li=recRow(x.name,[t('cs.rec.acc.l.'+x.kind,{amount:x.up_to||''}),x.by?t('cs.rec.acc.by',{who:x.by}):null,t('cs.rec.acc.since',{at:recDay(x.since)})].filter(Boolean).join(' · '),x.until?t('cs.rec.acc.until',{at:recDay(x.until)}):t('cs.rec.acc.no_end'));
    if(x.kind==='auditor_link'){const stop=el('button','linkish',t('cs.rec.acc.stop'));stop.type='button';
      stop.onclick=async()=>{if(!confirm(t('cs.rec.acc.stop_q',{name:x.name})))return;stop.disabled=true;try{await api('/v1/headless/auditor-links/'+encodeURIComponent(x.id)+'/revoke',{method:'POST',body:{}});await REC_PAGES.access(body)}catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{stop.disabled=false}};
      li.querySelector('.rec-sub').append(' · ',stop)}
    return li});
  const outlets=(r.outlets||[]).map((x)=>recRow(tk('cs.rec.acc.n.'+x.kind,x.name),[t('cs.rec.acc.o.'+x.kind),x.by?t('cs.rec.acc.by',{who:x.by}):null,t('cs.rec.acc.since',{at:recDay(x.since)})].filter(Boolean).join(' · '),x.to));
  ${/* The services Purser itself uses that get company data, all from its register: those every company meets, and the mail */""}
  ${/* service, in the page's own words (a new one in the register's); the ones to switch on under one line. */""}
  const said=['anthropic','cloudflare','resend'],rank=(x)=>said.includes(x.id)?said.indexOf(x.id):said.length;
  ${/* The company's own say over Claude: turned off, or a switch it has; without one the page names none. */""}
  const gets=(x)=>recRow(x.name,x.company==='off'?t('cs.rec.acc.claude_off'):tk('cs.rec.acc.r.'+x.id,x.gets)+(x.company==='can_turn_off'?' '+t('cs.rec.acc.claude_can'):''),null);
  const main=(r.receivers||[]).filter((x)=>x.always||said.includes(x.id)).sort((a,b)=>rank(a)-rank(b)),more=(r.receivers||[]).filter((x)=>!main.includes(x));
  const where=el('a','',t('cs.rec.acc.recv_where'));where.href='#/records/data';
  const goes=el('section','rec-sec',[el('h2','rec-h',t('cs.rec.acc.receivers')),el('p','sub',[t('cs.rec.acc.recv_sub',{at:recDay(r.register_as_of)})+' ',where]),main.length?el('ul','plain rec-rows',main.map(gets)):null,
    more.length?el('details','rec-month',[el('summary','',[el('b','',t('cs.rec.da.more',{n:String(more.length)})),el('span','rec-sub',t('cs.rec.acc.recv_more'))]),el('ul','plain rec-rows',more.map(gets))]):null]);
  ${/* Signed before links and outlets were on the list: say once why the list is longer than the one signed. */""}
  const longer=!!last&&last.links===null;
  let sign=null;
  ${/* Signed, and the list as it was and not due: a quiet "Sign off again". Changed or due: the big button. */""}
  const fresh=!!last&&last.fingerprint===r.fingerprint&&!due;
  if(owner){sign=fresh?el('button','linkish',t('cs.rec.acc.again')):btn(t('cs.rec.acc.sign'),'primary','scan-face');if(fresh)sign.type='button';sign.id='rec-sign';
    sign.onclick=async()=>{sign.disabled=true;out.replaceChildren();
      try{
        const s=await signAccess(r.fingerprint);
        out.replaceChildren(note(t('cs.rec.acc.signed',{due:recDay(s.due_at)}),'ok'));await REC_PAGES.access(body)}
      catch(e){if(e instanceof Expired)return;out.replaceChildren(note(e.status===409?t('cs.rec.acc.changed'):e.message,e.status===409?'':'bad'))}finally{sign.disabled=false}}}
  const change=el('a','',t('cs.rec.acc.change'));change.href='#/settings?at=people';
  body.replaceChildren(el('section','rec-sec rec-sum',[state,longer?el('p','rec-longer',t('cs.rec.acc.longer')):null,el('div','row2',[sign,change].filter(Boolean)),out]),...[myOne(r)].filter(Boolean),
    recList(t('cs.rec.acc.people'),people,t('cs.rec.acc.none')),recList(t('cs.rec.acc.keys'),keys,t('cs.rec.acc.no_keys')),recList(t('cs.rec.acc.agents'),agents,t('cs.rec.acc.no_agents')),
    recList(t('cs.rec.acc.links'),links,t('cs.rec.acc.no_links')),goes,recList(t('cs.rec.acc.outlets'),outlets,t('cs.rec.acc.no_outlets')),
    recFold(inLang(['For your auditor','Voor je accountant']),[el('p','',[t('cs.rec.acc.fp')+' ',el('code','',r.fingerprint)])]));
};
${/* Monthly: this month so far, read now; then each month kept, its SHA-256 beside it. The e-mail switch tells every owner. */""}
${/* who(id): the person's name; an id is never shown. */""}
function recDigest(d,who){
  ${/* The three plain statuses in the page's language; any other reason as it was kept. */""}
  const recWhy=(w)=>{if(w==='unsure')return t('cs.rec.mo.unsure_s');const k={'Blocked':'blocked','Needs a person':'needs_review','Waits for a new supplier':'needs_vendor'}[w];return k?t('status.'+k):w};
  const mon=(cur,v)=>{try{return ma(cur,v)}catch(e){return cur+' '+v}};
  const paidRow=(p)=>recRow(p.payee,[p.invoice,p.how==='code'?t('cs.rec.mo.by_code'):p.signed_by?t('cs.rec.mo.signed',{who:p.signed_by}):p.how?'':t('cs.rec.mo.by_none'),(d.unread||[]).includes(p.invoice)?t('cs.rec.mo.unread'):''].filter(Boolean).join(' · '),mon(p.currency,p.amount));
  const heldRow=(h)=>recRow(h.payee,[h.invoice,h.why==='held'?null:recWhy(h.why),h.bank_day?t('cs.rec.mo.bank_day',{day:recDay(h.bank_day)}):''].filter(Boolean).join(' · '),mon(h.currency,h.amount));
  ${/* A report kept before 24 Dec 2026 has no failed, checked or practice lists. */""}
  const paid=d.paid.map(paidRow),late=(d.late||[]).map(paidRow),held=d.held.map(heldRow),failed=(d.failed||[]).map(heldRow),pr=d.practice?[...d.practice.paid.map(paidRow),...d.practice.held.map(heldRow),...d.practice.failed.map(heldRow),...(d.practice.unsure||[]).map(heldRow)]:[];
  const chg=(x)=>recRow(x.subject?x.what+': '+x.subject:x.what,[x.value?t('cs.rec.mo.to',{v:x.value}):null,x.by===null?t('cs.rec.mo.by_none'):x.by?t('cs.rec.mo.by',{who:x.by}):null].filter(Boolean).join(' · '),recDay(x.at));
  const reads=d.reads===null?null:d.reads.map((r)=>recRow(pfExport(r.route),r.by&&who(r.by)?t('cs.rec.mo.by',{who:who(r.by)}):'',recDay(r.at)));
  const cut=d.capped&&(d.capped.invoices||d.capped.audit||d.capped.exports);
  const total=Object.entries(d.paid_total||{}).map(([c,v])=>mon(c,v)).join(', ');
  return [el('p','rec-state',t('cs.rec.mo.sum',{paid:String(d.paid.length),total:total||'—',held:String(d.held.length),limits:String(d.limits.length),suppliers:String(d.suppliers.length),reads:d.reads===null?t('cs.rec.mo.unknown'):String(d.reads.length)})),cut?el('p','fine',t('cs.rec.mo.capped')):null,
    ${/* What did not happen is in the sentence above ("0 held"); only what did has a list. */""}
    paid.length?recList(t('cs.rec.mo.paid'),paid,''):null,late.length?recList(t('cs.rec.mo.late'),late,''):null,held.length?recList(t('cs.rec.mo.held'),held,''):null,d.released?el('p','sub',t('cs.rec.mo.released',{n:String(d.released)})):null,d.turned_down?el('p','sub',t('cs.rec.mo.down',{n:String(d.turned_down)})):null,d.still?el('p','sub',t('cs.rec.mo.still',{n:String(d.still)})):null,(d.unsure||[]).length?recList(t('cs.rec.mo.unsure'),d.unsure.map(heldRow),''):null,failed.length?recList(t('cs.rec.mo.failed'),failed,''):null,(d.bank||[]).length?recList(t('cs.rec.mo.bank'),d.bank.map(heldRow),''):null,d.sent?el('p','sub',t('cs.rec.mo.sent',{n:String(d.sent)})):null,d.way?el('p','sub',t('cs.rec.mo.way',{n:String(d.way)})):null,d.checked?el('p','sub',t('cs.rec.mo.checked',{n:String(d.checked)})):null,
    ...[['practice',pr],['limits',d.limits.map(chg)],['suppliers',d.suppliers.map(chg)]].map(([k,l])=>l.length?recList(t('cs.rec.mo.'+k),l,''):null),reads===null?el('section','rec-sec',[el('h2','rec-h',t('cs.rec.mo.reads')),el('p','sub',t('cs.rec.mo.reads_unknown'))]):reads.length?recList(t('cs.rec.mo.reads'),reads,''):null].filter(Boolean);
}
REC_PAGES.monthly=async function(body){
  const m=await me();const owner=m.kind==='session'&&m.role==='owner'&&!m.demo;
  const [r,us]=await Promise.all([api('/v1/records/digests'),api('/v1/users?limit=200',{bg:true}).catch((e)=>{if(e instanceof Expired)throw e;return null})]);
  const who=(id)=>((us&&us.items||[]).find((p)=>p.id===id)||{}).display_name||(/^platform:/.test(id)?'Purser':/^u_/.test(id)?'':pfw('x_key'));
  const out=el('div','');out.setAttribute('role','status');
  let sw=null;
  ${/* No mail on this cloud: the page says so and offers no switch. */""}
  if(owner&&r.mail_ready){sw=btn(t(r.mail_on?'cs.rec.mo.mail_off':'cs.rec.mo.mail_on'),'','mail');sw.id='rec-mail';
    sw.onclick=async()=>{sw.disabled=true;out.replaceChildren();try{if(!(S.up&&S.up.exp>Date.now()))await stepUp();await api('/v1/records/digest-mail',{method:'POST',body:{on:!r.mail_on}});await REC_PAGES.monthly(body)}catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{sw.disabled=false}}}
  const kept=r.items.map((x)=>{const f=el('details','rec-month',[el('summary','',[el('b','',recMonth(x.month)),el('span','rec-sub',t('cs.rec.mo.made',{at:recDay(x.made_at),sha:String(x.sha256).slice(0,12)+'…'}))])]);
    let done=false;f.addEventListener('toggle',async()=>{if(!f.open||done)return;done=true;try{const d=await api('/v1/records/digests/'+x.month);f.append(...recDigest(d.digest,who))}catch(e){if(!(e instanceof Expired))f.append(note(e.message,'bad'))}});return f});
  body.replaceChildren(...pfCards(owner),el('section','rec-sec rec-sum',[el('p','rec-state',t(!r.mail_ready?'cs.rec.mo.no_mail':r.mail_on?'cs.rec.mo.on':'cs.rec.mo.off')),sw?el('div','row2',[sw]):null,out,r.mail_ready?el('p','fine',t('cs.rec.mo.fine')):null]),
    el('section','rec-sec',[el('h2','rec-h',t('cs.rec.mo.now',{month:recMonth(r.this_month.month)})),...recDigest(r.this_month,who)]),
    el('section','rec-sec',[el('h2','rec-h',t('cs.rec.mo.kept')),kept.length?el('div','rec-months',kept):el('p','sub',t('cs.rec.mo.none_kept'))]));
};
REC_PAGES.incidents=async function(body){return gvIncidents(body)};
const recMonth=(ym)=>{const d=new Date(ym+'-01T00:00:00Z');return isNaN(d)?ym:d.toLocaleDateString(NL?'nl-NL':'en-GB',{month:'long',year:'numeric',timeZone:'UTC'})};
${/* Your data: one's own export for everyone; the company's export and erasures where an owner already does them; who */""}
${/* processes it, how long it stays and what an erasure keeps, from the code's own sources. */""}
REC_PAGES.data=async function(body){
  const m=await me();const owner=m.kind==='session'&&m.role==='owner'&&!m.demo;
  const r=await api('/v1/records/data'+(NL?'?lang=nl':''));
  const own=btn(t('cs.rec.da.mine'),'primary','download');own.id='rec-mine';
  const out=el('div','');out.setAttribute('role','status');
  own.onclick=async()=>{own.disabled=true;out.replaceChildren();try{await download('/v1/me/data'+(NL?'?lang=nl':''),'purser-my-data.json')}catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{own.disabled=false}};
  const go=(href,words)=>{const a=el('a','',words);a.href=href;return a};
  const top=el('section','rec-sec rec-sum',[el('p','rec-state',t('cs.rec.da.own')),el('div','row2',[own,...(owner?[go('#/settings?at=data',t('cs.rec.da.company')),go('#/settings?at=people',t('cs.rec.da.erase'))]:[])]),out,
    owner?el('p','fine',r.legal_hold?t('cs.rec.da.hold',{since:recDay(r.legal_hold.since),reason:String(r.legal_hold.reason||'')}):t('cs.rec.da.no_hold')):null]);
  ${/* A supplier's contact person (an owner): their own data out, or erased; refused, with the reason, while a signed */""}
  ${/* call-back names them. */""}
  let people=null;
  if(owner){const q=await api('/v1/engine/callbacks',{bg:true}).catch((e)=>{if(e instanceof Expired)throw e;return null});
    const cs=(q&&q.contacts||[]).filter((x)=>x.value!=='[erased]');
    if(q)people=recList(t('cs.rec.da.contacts'),cs.map((x)=>{const say=el('div','',[]);say.setAttribute('role','status');
      const ex=el('button','linkish',t('cs.rec.da.c_export'));ex.type='button';
      ex.onclick=async()=>{try{const d=await api('/v1/engine/supplier-contacts/'+encodeURIComponent(x.contact_id)+'/export');saveFile(new Blob([JSON.stringify(d,null,2)],{type:'application/json'}),'purser-contact-'+x.contact_id+'.json')}catch(e){if(!(e instanceof Expired))say.replaceChildren(note(e.message,'bad'))}};
      const er=el('button','linkish',t('cs.rec.da.c_erase'));er.type='button';
      er.onclick=async()=>{if(!confirm(t('cs.rec.da.c_sure',{who:x.vendor})))return;er.disabled=true;try{if(!(S.up&&S.up.exp>Date.now()))await stepUp();const o=await api('/v1/engine/supplier-contacts/'+encodeURIComponent(x.contact_id)+'/erase',{method:'POST',body:{}});await REC_PAGES.data(body);const f=(o.found_in||[]).join(', '),n=(o.erased||[]).join(', '),more=[o.found_stopped?t('cs.rec.da.c_more'):null,(o.not_opened||[]).length?t('cs.rec.da.c_unopened',{list:o.not_opened.join(', ')}):null].filter(Boolean).join('; ');const done=note(f?t('cs.rec.da.c_done',{n,found:f+(more?' ('+more+')':'')}):t('cs.rec.da.c_done0',{n})+' '+gvw('ps_none')+' '+gvw('ps_none_then')+(more?' ('+more+')':''),'');done.setAttribute('role','status');body.prepend(done)}catch(e){if(!(e instanceof Expired))say.replaceChildren(note(e.message,''))}finally{er.disabled=false}};
      const li=recRow(x.vendor,[t(x.kind==='email'?'cs.rec.da.c_email':'cs.rec.da.c_phone'),x.value].join(' · '),'');li.querySelector('.rec-said').replaceChildren(ex,' · ',er);li.append(say);return li}),t('cs.rec.da.no_contacts'))}
  body.replaceChildren(top,...(people?[people]:[]),...(owner?[gvPersonSearch()]:[]),gvWho(r),...(r.engine?[el('p','',r.engine.says)]:[]),
    recFold(t('cs.rec.da.sealed'),[el('p','',String(r.sealed_said||'')),el('ul','plain rec-rows',(r.sealed||[]).map((k)=>recRow(k.what,[k.where,k.how,k.purge].join(' · '),t(k.sealed?'cs.rec.da.s_yes':'cs.rec.da.s_no'))))]),
    recFold(t('cs.rec.da.long'),[el('ul','plain rec-rows',r.retention.map((k)=>recRow(k.kind,k.then,k.how_long)))]),
    recFold(t('cs.rec.da.keeps'),[el('ul','plain rec-rows',r.erasure_keeps.map((k)=>recRow(k.what,k.why,k.how_long)))]));
};
${/* Models (on the Agents page, where people already look): each agent's model now, since when, and the ones before. */""}
function modelsCard(){
  const card=el('section','card panel rec-models');card.hidden=true;
  api('/v1/agents/models'+(NL?'?lang=nl':''),{bg:true}).then((r)=>{if(!r||!(r.agents||[]).length&&!(r.coming||[]).length)return;
    const rows=r.agents.map((a)=>{const now=a.spans[a.spans.length-1],before=a.spans.slice(0,-1).reverse().map((s)=>t('cs.rec.md.before',{model:s.model,from:recDay(s.from),to:recDay(s.to)}));
      return recRow(cap(a.agent)+' · '+a.task,[t('cs.rec.md.since',{at:recDay(a.since)}),t(now.runs===1?'cs.rec.md.run':'cs.rec.md.runs',{n:String(now.runs)})].concat(before.slice(0,2)).join(' · '),a.now)});
    card.replaceChildren(el('h2','rec-h',t('cs.rec.md.h')),el('p','sub',t('cs.rec.md.sub')),...gvModels(r),el('ul','plain rec-rows',rows),...(r.capped?[el('p','fine',t('cs.rec.mo.capped'))]:[]));card.hidden=false}).catch(()=>{});
  return card;
}
`;

/** The pages' look: rows on one card, as Connections draws them; the design's tokens only. */
export const RECORDS_CSS = String.raw`
#view nav.rec-tabs { display: flex; gap: 4px; margin: 4px 0 20px; border-bottom: 1px solid var(--border); overflow-x: auto; }
#view nav.rec-tabs a { padding: 10px 14px; border-radius: 12px 12px 0 0; color: var(--muted); text-decoration: none; font-weight: 600; white-space: nowrap; min-height: 44px; box-sizing: border-box; display: inline-flex; align-items: center; }
#view nav.rec-tabs a.on { color: var(--text); border-bottom: 2px solid var(--accent); }
#view .rec-sec { margin: 0 0 26px; }
#view .card.rec-models { margin: 18px 0; } #view .card.rec-models .rec-said { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; overflow-wrap: anywhere; }
#view .rec-h { font-size: 19px; margin: 0 0 10px; }
#view .rec-sum { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 18px 20px; }
#view .rec-state { margin: 0 0 12px; font-size: 16px; }
#view .rec-sum .row2 { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
#view .rec-fp code { font-size: 12.5px; }
#view ul.rec-rows { list-style: none; margin: 0; padding: 0; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); }
#view li.rec-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "name said" "sub sub"; gap: 2px 16px; align-items: baseline; padding: 14px 18px; }
#view li.rec-row > .rec-name { grid-area: name; font-weight: 600; overflow-wrap: anywhere; }
#view li.rec-row > .rec-said { grid-area: said; }
#view li.rec-row > .rec-sub { grid-area: sub; }
#view li.rec-row + li.rec-row { border-top: 1px solid var(--border); }
#view .rec-tx { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
#view .rec-tx b { font-weight: 600; overflow-wrap: anywhere; }
#view .rec-sub { color: var(--muted); font-size: 14px; }
#view .rec-said { color: var(--text); font-size: 14px; text-align: right; }
#view .rec-sec .rec-sec { margin: 14px 0 0; }
#view .rec-sec .rec-h { font-size: 17px; }
#view details.rec-month { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 14px 18px; margin: 0 0 10px; }
#view details.rec-month summary { cursor: pointer; display: flex; gap: 14px; align-items: baseline; flex-wrap: wrap; min-height: 28px; }
${/* A phone: a short line stays beside the name; a long one takes at most half, so a name never breaks letter by letter. */""}
@media (max-width: 760px) { #view li.rec-row { padding: 12px 14px; gap: 2px 12px; grid-template-columns: minmax(0, 1fr) fit-content(48%); } }
`;
