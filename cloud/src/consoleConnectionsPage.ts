// The console's Connections: what can be connected, and the form of each. Plain browser JavaScript in one raw string, put
// into the page's one script by ./console.ts, which holds what it calls.

export const CONNECTIONS_PAGE_JS = String.raw`// --- Connections (21 Nov): its own page. The catalogue as cards (cloud/src/connectionsView.ts), each with where it
${/* stands for this company and a button only where the console really connects it; below them the cards that do the
   connecting: your AI (MCP), the signed webhook, Slack and Teams, approval alerts, accounts by OAuth (when the cloud
   offers them), Moneybird on the runner, and the company's own Airwallex account (when the cloud offers it). */""}
const scrollToAt=(q)=>{const at=q&&q.get&&q.get('at');if(!at||!/^[a-z-]{1,30}$/.test(at))return;const n=document.getElementById(at);if(n){n.scrollIntoView({block:'start'});n.classList.add('flash');setTimeout(()=>n.classList.remove('flash'),1600)}};
${/* 22 Dec 2026 (the owner: the overview fits two screens): each form opens from its own row, in its own view
   (#/connections/<form>, a link back on top); the overview holds none. An old link to a form (?at=) lands on it. */""}
${/* A day in words. Its own, small: the one other screens share would bring their file along. */""}
const cxDay=(d)=>new Intl.DateTimeFormat(NL?'nl-NL':'en-GB',{day:'numeric',month:'long',year:'numeric'}).format(new Date(d));
const CX_FORMS=['claude','webhook','chat','alerts','connect','integrations','awx','own-bank'];
async function connectionsView(q,one){const onPage=running();
  const at0=q&&q.get&&q.get('at');
  if(!one&&CX_FORMS.includes(at0)){history.replaceState(null,'','#/connections/'+at0);one=at0}
  if(one&&!CX_FORMS.includes(one))one=null;
  title(t('cs.nav.connections'));
  const m=await me();
  const owner=m.scopes.includes('admin');const session=m.kind==='session';
  const mine=owner&&!m.demo?(await api('/v1/connections/mine').catch((e)=>{if(e instanceof Expired)throw e;return null})):null;
  const offered=owner?(await api('/v1/connect').catch((e)=>{if(e instanceof Expired)throw e;return {switched_on:false,connections:[]}})):{switched_on:false,connections:[]};
  const offers=(p)=>!!(offered.switched_on&&(offered.connections||[]).find((x)=>x.provider===p&&x.offered));
  const awx=el('div','card panel');awx.id='awx';awx.hidden=true;
  const ints=el('div','card panel');ints.id='integrations';const conn=el('div','card panel');conn.id='connect';conn.hidden=true;
  const may=owner&&session;
  const claude=one==='claude'?await claudeCard(m,owner):null;
  const hook=one==='webhook'&&may?await webhookCard():null;
  const alerts=one==='alerts'&&may?await alertsCard():null;
  const chat=one==='chat'&&may?await chatCard():null;
  ${/* The company's own bank account: the same card as Settings, for its own row under Your bank. */""}
  const ownCard=one==='own-bank'?await ownAccountCard(m):null;
  ${/* A card's button: only where this console really does it, for someone who may. */""}
  const go=(label,icon,fn,cls)=>{const b=btn(label,cls||'',icon);b.onclick=fn;return b};
  const to=(id,label)=>go(label||t('cs.cx.set_up'),'arrow-right',()=>{location.hash=CX_FORMS.includes(id)?'#/connections/'+id:'#/settings?at='+id});
  const nav=(hash,label)=>{const a=el('a','btn',[label,' ',ic('arrow-right')]);a.href=hash;return a};
  ${/* A file is made on its own page, which knows what an earlier one held. */""}
  const csv=(f)=>nav('#/books/files?f='+f,bfw('open'));
  const copyText=(text,label)=>go(label,'copy',async(e)=>{const b=e.currentTarget;try{await navigator.clipboard.writeText(text);b.replaceChildren(ic('circle-check'),t('cs.copied'))}catch(x){}});
  const ACT={
    airwallex:()=>offers('airwallex')&&owner?to('connect',t('cs.cx.connect')):nav('#/airwallex',t('cs.cx.see_awx')),
    alta:()=>nav('#/tokenisation',t('cs.cx.see_alta')),'visa-airi':()=>nav('#/agents',t('cs.cx.see_visa')),t0:()=>nav('#/books',t('cs.cx.see_t0')),
    ${/* 21 Nov: a connection the company has opens its own page (the menu's Connected tab); else its set-up below. */""}
    mcp:()=>CONN.claude?nav('#/claude',cw('open_tab')):to('claude'),claude:()=>CONN.claude?nav('#/claude',cw('open_tab')):to('claude'),'awx-codemode':()=>to('claude'),
    chatgpt:()=>null,cursor:()=>null,vscode:()=>null,gemini:()=>null,windsurf:()=>null,
    rest:()=>owner&&session?to('keys',t('cs.cx.make_key')):null,sdks:()=>null,'zapier-make':()=>null,n8n:()=>null,'power-automate':()=>owner&&session?to('keys',t('cs.cx.make_key')):null,
    webhook:()=>may?to('webhook'):null,
    'xero-csv':()=>csv('xero'),'quickbooks-csv':()=>csv('quickbooks'),'exact-csv':()=>csv('exact'),
    xero:()=>offers('xero')&&owner?to('connect',t('cs.cx.connect')):null,exact:()=>offers('exact')&&owner?to('connect',t('cs.cx.connect')):null,
    moneybird:()=>owner?to(offers('moneybird')?'connect':'integrations',t('cs.cx.see_status')):null,
    'slack-teams':()=>may?to('chat'):null,alerts:()=>may?to('alerts'):null,
    inbox:()=>m.inbox?copyText(m.inbox,t('cs.cx.copy_inbox')):null,
    'sign-in':()=>session&&!m.demo&&mine&&mine.items.some((x)=>/^sign_in_/.test(x.id)&&x.status!=='not_available')?to('identities',t('cs.cx.link_account')):null,
    export:()=>owner&&session?to('data',t('cs.cx.download')):null,
  };
  ${/* One form, in its own view. */""}
  if(one){
    const back=el('a','cx-back',[ic('arrow-left'),' ',t('cs.cx.back')]);back.href='#/connections';
    const card={claude,webhook:hook,chat,alerts,connect:conn,integrations:owner?ints:null,awx:owner?awx:null,'own-bank':ownCard}[one];
    if(!card){if(!onPage())return;view().replaceChildren(back,note(t('cs.cxp.setup_sub_reader',{name:m.tenant.name})));return}
    if(!onPage())return;view().replaceChildren(back,card);
    try{if(one==='connect')await drawConn();if(one==='integrations')await drawInts();if(one==='awx')await drawAwx()}catch(e){if(e instanceof Expired)throw e;card.hidden=false;card.replaceChildren(note(e.message,'bad'))}
    if(card.hidden){card.hidden=false;card.replaceChildren(el('h2','',t('cs.nav.connections')),note(t('cs.cx.here.not_available')))}
    const h=card.querySelector('h2');if(h)CRUMB=h.textContent;
    return;
  }
  const cat=await api('/v1/connections');await connState().catch((e)=>{if(e instanceof Expired)throw e});
  ${/* Which bank this company's payments really run on (the footer says the same): the engine's own test bank, the
     Airwallex sandbox beside it while its Airwallex actions are on, or, without the engine, the Airwallex sandbox. */""}
  let bank='awx';if(ENG_ON){const v=await awxView();bank=v&&v.airwallex&&v.airwallex.on?'both':'test'}
  let own=null;if(CFG.engine&&!m.demo){try{const a=(await api('/v1/engine/own-account')).account;own={set:a.set,last4:a.iban_last4,action:may?to('own-bank',t(a.set?'cs.cx.own_change':'cs.cx.own_do')):null}}catch(e){if(e instanceof Expired)throw e}}
  const grid=el('div','card panel connections');grid.id='connections';
  grid.replaceChildren(...connectionsViewOf(cat,t,tk,el,{mine:mine&&mine.items,bank,own,icon:ic,logos:BRAND_LOGOS,day:cxDay,action:(x)=>{const f=ACT[x.id];return f?f():null}}));
  if(!onPage())return;view().replaceChildren(head(t('cs.nav.connections'),t('cs.cxp.lede')),grid);__MORE_CONNECTIONS__
  scrollToAt(q);
  ${/* Accounts the company already has, connected by OAuth (docs/real-customers.md): only when the cloud offers it. The
     owner signs in at Airwallex or Moneybird and agrees there; Purser keeps the tokens sealed and never shows them. */""}
  async function drawConn(){
    const r=await api('/v1/connect');
    const offered=(r.connections||[]).filter(x=>x.offered||x.status==='connected'||x.at_provider);
    if(!r.switched_on||!offered.length){conn.hidden=true;return}
    conn.hidden=false;const msg=el('div','');const kids=[el('h2','',t('cs.conn.title')),el('p','',t('cs.conn.lede'))];
    ${/* What works or is connected first; each says the same as on the overview (cxFacts), the account's own page adds the button. */""}
    const cat=await api('/v1/connections'),of=(p)=>[...cat.money,...cat.connections].find((c)=>c.id===p),kind=(p)=>CX_STATUS[cxSlug((of(p)||{}).kind)]||'built';
    const rank=(x)=>(x.status==='connected'?0:10)+(x.offered?0:5)+CX_RANK[kind(x.provider)];
    for(const x of offered.sort((a,b)=>rank(a)-rank(b))){
      const rows=[[t('cs.conn.status'),el('span','pill'+(x.status==='connected'?' ok':x.ended_reason==='refused'?' warn':''),tk('cs.conn.status.'+x.status,x.status))]];
      if(x.account)rows.push([t('cs.awx.account'),x.account,'mono']);
      if(x.connected_at&&x.status==='connected')rows.push([t('cs.awx.since'),stamp(x.connected_at)]);
      kids.push(el('h2','sub-h',tk('cs.conn.name.'+x.provider,x.provider)),dl(rows));
      if(x.status!=='connected'&&of(x.provider))kids.push(...cxFacts(of(x.provider),kind(x.provider),t,tk,el,{day:cxDay,how:t('cs.conn.how',{name:tk('cs.conn.name.'+x.provider,x.provider)})}),of(x.provider).technical?el('p','',t('cs.conn.own')):null);
      ${/* The provider ends what nobody uses: said some days before, and after it, with the way to go on. */""}
      const ends=x.lapses_at?Date.parse(x.lapses_at)-Date.now():Infinity;let again=false;
      if(ends<864e6){again=true;kids.push(note(t(ends>0?'cs.conn.lapses':'cs.conn.lapsed',{name:tk('cs.conn.name.'+x.provider,x.provider),day:cxDay(x.lapses_at)}),'warn'))}
      ${/* Xero: the company's supplier invoices as draft bills in its own organisation; a person approves them in Xero. */""}
      if(x.status==='connected'&&x.provider==='xero'){const said=el('div','xs'),row=(...x)=>el('div','row2',x),px=btn(t('cs.conn.xero_push'),'primary','arrow-up-right');const send=async(b,body)=>{b.disabled=true;try{const o=await api('/v1/connect/xero/bills',{method:'POST',body});const wait=(o.other_amount||[]).length+(o.in_file||[]).length;said.replaceChildren(row(note(t('cs.conn.xero_pushed',{n:o.pushed.length,already:o.already,failed:o.failed.length+wait,remaining:o.remaining}),o.failed.length?'bad':wait?'warn':'ok')),...(o.needs_code?[codesLine()]:[]),...o.failed.slice(0,5).map(f=>note(f.invoice_id+': '+tk('cs.conn.xero_why.'+f.why,f.reason),'bad')),...(o.other_amount||[]).map(f=>note(t('cs.conn.xero_other',{id:f.invoice_id,ours:f.in_purser,theirs:f.in_xero}),'warn')),...(o.held&&o.held.length?[note(t('cs.conn.xero_held',idsOf(o.held,o.held.length)),'bad')]:[]),...inFile(o.in_file||[]),...(o.credits&&o.credits.length?[row(note(t('cs.conn.xero_credits',idsOf(o.credits,o.credits.length))))]:[]))}catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{b.disabled=false}};
        ${/* What came of it stands under its own button. Bills an earlier file held: a note per file with its day, and the one other way for exactly these. */""}
        const inFile=(l)=>[...new Set(l.map(f=>f.file))].flatMap(n=>{const of=l.filter(f=>f.file===n),ids=of.map(f=>f.invoice_id),go=btn(t('cs.conn.xero_after_all'),'','arrow-up-right');go.onclick=()=>send(go,{after_all:ids});return [row(note(t(of[0].journals?'cs.conn.xero_in_journals':'cs.conn.xero_in_file',{day:cxDay(of[0].made_at),...idsOf(ids,ids.length)}),'warn')),row(go)]});
        px.onclick=()=>send(px,{});kids.push(row(px),row(note(t('cs.conn.xero_drafts'))),said)}
      ${/* Ended here and not confirmed by the provider: what Purser still does, and what a person can do there. */""}
      if(x.at_provider){const a=x.at_provider,say={name:tk('cs.conn.name.'+x.provider,x.provider),since:cxDay(a.since),until:a.until?cxDay(a.until):''};kids.push(el('div','row2',[note(t('cs.conn.left.'+a.state,say)+' '+t('cs.conn.do.'+x.provider),a.state==='trying'?'info':'warn')]))}
      if(!x.offered&&tk('cs.conn.unused.'+x.provider,''))kids.push(note(t('cs.conn.unused.'+x.provider)));
      if(x.status==='connected'){const d=btn(t('cs.conn.disconnect'),'','x');d.onclick=async()=>{d.disabled=true;try{await api('/v1/connect/'+x.provider,{method:'DELETE'});await drawConn()}catch(e){if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'));d.disabled=false}};kids.push(el('div','row2',[d]))}
      if(x.offered&&(again||x.status!=='connected')){const g=btn(again?t('cs.conn.again'):tk('cs.conn.connect.'+x.provider,x.provider),'primary','shield-check');g.onclick=async()=>{g.disabled=true;try{const o=await api('/v1/connect/'+x.provider+'/start',{method:'POST'});location.assign(o.url)}catch(e){if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'));g.disabled=false}};kids.push(el('div','row2',[g]))}
    }
    if(connNote){msg.replaceChildren(note(connNote[0],connNote[1]));connNote=null}
    kids.push(el('div','row2',[note(t('cs.conn.keeps'))]),msg);conn.replaceChildren(...kids.filter(Boolean));
  }
  ${/* Koppelingen: where the accounting link stands (GET /v1/integrations), from the results the runner's ERP sync wrote
     in the audit log. The cloud holds no Moneybird token and calls no ERP; a person connects it on the runner. */""}
  async function drawInts(){
    const r=await api('/v1/integrations');
    const kids=[el('h2','',t('cs.int.title')),el('p','',t('cs.int.lede'))];
    for(const x of r.connectors){
      const tone={connected:'ok',attention:'warn'}[x.status]||'';
      const rows=[[tk('cs.int.'+x.connector,x.connector),el('span','pill'+(tone?' '+tone:''),tk('cs.int.status.'+x.status,x.status))]];
      if(x.last_sync_at)rows.push([t('cs.int.last_sync'),stamp(x.last_sync_at)]);
      if(x.status!=='not_connected')rows.push([t('cs.int.sent'),String(x.sent)],[t('cs.int.failed'),String(x.failed)],[t('cs.int.to_check'),String(x.to_check)]);
      if(x.last_error)rows.push([t('cs.int.last_error'),x.last_error,'mono']);
      kids.push(dl(rows));
      if(x.status==='not_connected')kids.push(note(t('cs.int.how')));
    }
    ints.replaceChildren(...kids);
  }
  ${/* The company's own Airwallex account, opened through Purser as a platform (docs/airwallex-platform.md): only when the
     cloud offers it. The owner agrees to Airwallex's terms before anything is sent; Airwallex checks the company in its
     own hosted pages; the status follows Airwallex's messages. Payments are still approved on the CFO's phone. */""}
  async function drawAwx(){
    const r=await api('/v1/airwallex/account');
    if(!r.switched_on){awx.hidden=true;return}
    awx.hidden=false;
    const msg=el('div','');
    const a=r.account;
    if(a){
      const tone={active:'ok',refused:'bad',closed:'warn',action_required:'warn',dormant:'warn'}[a.status]||'';
      const kids=[el('h2','',t('cs.awx.title')),dl([[t('cs.awx.business'),a.business_name],[t('cs.awx.account'),a.account_id||'…','mono'],[t('cs.awx.status'),el('span','pill'+(tone?' '+tone:''),tk('cs.awx.status.'+a.status,a.status))],[t('cs.awx.since'),stamp(a.updated_at)]])];
      if(a.account_id&&!['active','refused','closed'].includes(a.status)){
        const go=btn(t('cs.awx.verify'),'primary','shield-check');
        go.onclick=async()=>{go.disabled=true;try{const l=await api('/v1/airwallex/onboarding-link',{method:'POST'});location.assign(l.url)}catch(e){if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'))}finally{go.disabled=false}};
        kids.push(el('div','row2',[go]));
      }
      kids.push(note(t(a.status==='active'?'cs.awx.active_note':'cs.awx.status_note')),msg);
      awx.replaceChildren(...kids);return;
    }
    const name=el('input','field');name.value=m.tenant.name||'';name.maxLength=200;
    const country=el('select','field');for(const c of ['NL','DE','BE','FR','GB','US']){const o=el('option','',tk('cs.awx.country.'+c,c));o.value=c;country.append(o)}
    const email=el('input','field');email.type='email';email.maxLength=200;email.placeholder='finance@…';
    const agree=el('input','');agree.type='checkbox';agree.id='awx-agree';
    const lab=el('label','check',[agree,' ',t('cs.awx.agree')]);lab.htmlFor='awx-agree';
    const open=btn(t('cs.awx.open'),'primary','wallet');open.disabled=true;agree.onchange=()=>{open.disabled=!agree.checked};
    open.onclick=async()=>{if(!agree.checked||!name.value.trim()||!email.value.trim())return;open.disabled=true;
      try{await api('/v1/airwallex/account',{method:'POST',body:{business_name:name.value.trim(),country_code:country.value,email:email.value.trim(),agreed:true}});await drawAwx()}catch(e){if(!(e instanceof Expired)){msg.replaceChildren(note(e.message,'bad'));open.disabled=false}}};
    awx.replaceChildren(el('h2','',t('cs.awx.title')),el('p','',t('cs.awx.lede')),
      el('div','form-row',[fld(t('cs.awx.business'),name),fld(t('cs.awx.country'),country),fld(t('cs.awx.email'),email)]),
      lab,el('div','row2',[open]),note(t('cs.awx.keeps')),msg);
  }
}
`;
