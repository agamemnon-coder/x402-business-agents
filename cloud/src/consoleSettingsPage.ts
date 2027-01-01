// The console's Settings and the cards on it: the company's own Claude, alerts, security keys, the stop of all payments,
// webhooks and chat, where somebody is signed in, the people, the keys and the company's data. Plain browser JavaScript in
// one raw string, put into the page's one script by ./console.ts, which holds what it calls. Every change is asked of the
// server, which checks who may make it.

export const SETTINGS_PAGE_JS = String.raw`${/* --- Settings ------------------------------------------------------------------------------------------------------
   Connect Claude (docs/connect-claude.md): the company's own Claude account reads its books through /mcp and, with a
   token that allows it, proposes an invoice's payment; it never approves or pays. Owners make and revoke tokens here
   (each shown once); the demo company shows its public read-only token; anyone else sees the steps. */""}
async function claudeCard(m,owner){
  const card=el('div','card panel claude');card.id='claude';
  const url=location.origin+'/mcp';
  const copyBtn=(text)=>{const b=btn(t('cs.claude.copy'),'','copy');b.onclick=async()=>{try{await navigator.clipboard.writeText(text);b.replaceChildren(ic('circle-check'),t('cs.copied'))}catch(x){}};return b};
  const codeCmd=(token)=>'claude mcp add --transport http purser '+url+' --header "Authorization: Bearer '+token+'"';
  const steps=el('ol','steps',[el('li','',t('cs.claude.step1')),el('li','',t('cs.claude.step2')),el('li','',t('cs.claude.step3'))]);
  const urlRow=el('div','once',[el('b','',t('cs.claude.url')),el('code','cmd',url),el('div','row2',[copyBtn(url)])]);
  const guide=el('a','',t('cs.claude.guide')+' ↗');guide.href='/connect-ai';guide.target='_blank';guide.rel='noopener';
  ${/* The Airwallex sandbox as a second, read-only MCP server (docs/codemode.md): the same token; never the demo's. */""}
  const awxMcp=m.demo?null:el('p','sub others',[t('cs.claude.awx_mcp'),' ',el('code','mono',location.origin+'/mcp/airwallex')]);
  const kids=[el('h2','',t('cs.claude.title')),el('p','',t('cs.claude.lede')),urlRow,steps,el('p','sub others',[t('cs.claude.others'),' ',guide]),awxMcp].filter(Boolean);
  if(m.demo){
    const tok='purser-demo-read-only';
    kids.push(note(t('cs.claude.demo')),el('div','once',[el('b','',t('cs.claude.demo_token')),el('code','cmd',tok),el('b','',t('cs.claude.code')),el('code','cmd',codeCmd(tok)),el('div','row2',[copyBtn(codeCmd(tok))])]));
    card.replaceChildren(...kids);return card;
  }
  if(!owner){kids.push(note(t('cs.claude.owner_only',{name:m.tenant.name})));card.replaceChildren(...kids);return card}
  const list=el('div','');const out=el('div','');
  async function draw(){
    const r=await api('/v1/claude/connectors');
    const live=r.items.filter(x=>!x.revoked_at&&x.expires_at>new Date().toISOString());
    if(!live.length){list.replaceChildren(el('p','sub',t('cs.claude.none')));return}
    const ul=el('ul','plain tokens');
    for(const x of live){const rv=btn(t('cs.revoke'),'danger','x');
      rv.onclick=async()=>{if(!confirm(t('cs.claude.revoke_q',{name:x.name})))return;rv.disabled=true;try{await api('/v1/claude/connectors/'+encodeURIComponent(x.id),{method:'DELETE'});out.replaceChildren();await draw();connState(true).catch(()=>{})}catch(e){if(!(e instanceof Expired)){rv.disabled=false;out.replaceChildren(note(e.message,'bad'))}}};
      ul.append(el('li','',[el('b','',data('key',x.name)),' ',el('span','pill'+(x.can_propose?' warn':''),x.can_propose?t('cs.claude.proposes'):x.can_submit?t('cs.claude.submits'):t('cs.claude.reads')),el('span','sub',' '+t('cs.expires')+' '+day(x.expires_at)+(x.last_used_at?' · '+t('cs.claude.last_used',{when:stamp(x.last_used_at)}):'')),' ',rv]))}
    list.replaceChildren(ul);
  }
  const name=el('input','field');name.placeholder=t('cs.claude.name_placeholder');name.maxLength=60;name.id='claude-name';
  const prop=el('input','');prop.type='checkbox';prop.id='claude-propose';
  const lab=el('label','check',[prop,' ',t('cs.claude.propose')]);lab.htmlFor='claude-propose';
  ${/* The pilot sandbox: a submit-only token for the company's own AI (submit_invoice, POST /v1/ai/invoices); never with propose. */""}
  const sub=el('input','');sub.type='checkbox';sub.id='claude-submit';const subLab=el('label','check',[sub,' ',t('cs.claude.submit')]);subLab.htmlFor='claude-submit';subLab.hidden=!(ME&&ME.sandbox&&ME.sandbox.on);
  ${/* A laptop's reading key (POST /v1/security/device-read-keys): Purser OS reads with it; it never proposes or approves, and a lost report ends it. */""}
  const lap=el('input','');lap.type='checkbox';lap.id='claude-laptop';const lapLab=el('label','check',[lap,' ',t('cs.claude.laptop')]);lapLab.htmlFor='claude-laptop';
  const only=[prop,sub,lap];for(const x of only)x.onchange=()=>{if(x.checked)for(const y of only)if(y!==x)y.checked=false};
  const mk=btn(t('cs.claude.make'),'primary','key-round');mk.id='claude-make';
  mk.onclick=async()=>{if(!name.value.trim())return;mk.disabled=true;
    try{if(lap.checked){const n=name.value.trim(),k=await api('/v1/security/device-read-keys',{method:'POST',body:{name:n,device:n.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,64)}});name.value='';lap.checked=false;
        out.replaceChildren(el('div','once',[el('b','',t('cs.shown_once')),t('cs.copy_now'),el('code','cmd',k.api_key),el('div','row2',[copyBtn(k.api_key)]),el('p','sub',t('cs.claude.laptop_next',{device:k.device}))]));return}
      const r=await api('/v1/claude/connectors',{method:'POST',body:{name:name.value.trim(),propose:prop.checked,...(sub.checked?{submit:true}:{})}});name.value='';prop.checked=false;sub.checked=false;await draw();connState(true).catch(()=>{});
      out.replaceChildren(el('div','once',[el('b','',t('cs.shown_once')),t('cs.copy_now'),el('code','cmd',r.token),el('div','row2',[copyBtn(r.token)]),el('b','',t('cs.claude.code')),el('code','cmd',codeCmd(r.token)),el('div','row2',[copyBtn(codeCmd(r.token))]),...(r.openapi_url?[el('b','',t('cs.claude.openapi')),el('code','cmd',r.openapi_url)]:[])]))__CONNECT_TOKEN__}
    catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{mk.disabled=false}};
  kids.push(el('h2','sub-h',t('cs.claude.tokens')),list,el('div','form-row',[fld(t('cs.name'),name),el('div','',[mk])]),lab,subLab,lapLab,out,note(t('cs.claude.keeps')));__CONNECT_CARD__
  card.replaceChildren(...kids);
  try{await draw()}catch(e){if(!(e instanceof Expired))list.replaceChildren(note(e.message,'bad'))}
  return card;
}

${/* Approval alerts (cloud/src/alerts.ts): who hears that a payment waits for the CFO's Face ID. Owners add e-mail
   addresses, Slack and Teams webhooks (after a fresh passkey check); every target is shown masked. An
   alert only tells: it carries the amount, the payee, why, and a link here; it never approves. */""}
async function alertsCard(){
  const card=el('div','card panel alerts');card.id='alerts';
  const list=el('div','');const out=el('div','');const log=el('div','');const mail=el('div','');let mailOn=true;
  async function draw(){
    const r=await api('/v1/alerts');mailOn=!!r.channels.email;
    mail.replaceChildren(...(r.channels.email?[]:[note(t('cs.alerts.no_mail'),'bad')]));
    const ul=el('ul','plain tokens');
    for(const x of r.targets){const rm=btn(t('cs.remove'),'danger','x');
      rm.onclick=async()=>{rm.disabled=true;try{await api('/v1/alerts/targets/'+encodeURIComponent(x.id),{method:'DELETE'});out.replaceChildren();await draw()}catch(e){if(!(e instanceof Expired)){rm.disabled=false;out.replaceChildren(note(e.message,'bad'))}}};
      ul.append(el('li','',[el('span','pill',tk('cs.alerts.ch.'+x.channel,x.channel)),' ',el('b','mono',x.target),r.channels[x.channel]?null:el('span','sub',' '+t('cs.alerts.no_provider')),' ',rm]))}
    if(r.channels.webhook)ul.append(el('li','',[el('span','pill',t('cs.alerts.ch.webhook')),' ',el('span','sub',t('cs.alerts.webhook_on'))]));
    list.replaceChildren(ul.children.length?ul:el('p','sub',t('cs.alerts.none')));
    const d=r.deliveries||[];
    log.replaceChildren(...(d.length?[el('h2','sub-h',t('cs.alerts.latest')),el('ul','plain',d.slice(0,8).map(x=>el('li','',[el('span','pill'+(x.status==='sent'?' ok':' warn'),tk('cs.alerts.st.'+x.status,x.status)),' ',tk('cs.alerts.ch.'+x.channel,x.channel),' · ',el('span','mono',x.target_mask),(x.invoice_id?' · '+x.invoice_id:'')+' · '+stamp(x.updated_at)])))]:[]));
  }
  const ch=el('select','field');ch.id='alert-channel';for(const c of ['email','slack','teams','ntfy']){const o=el('option','',t('cs.alerts.ch.'+c));o.value=c;ch.append(o)}
  const val=el('input','field');val.id='alert-target';val.maxLength=500;val.autocomplete='off';
  const hint=()=>{val.placeholder=t('cs.alerts.ph.'+ch.value);val.type=ch.value==='email'?'email':'url'};hint();ch.onchange=hint;
  const addB=btn(t('cs.alerts.add'),'primary','scan-face');addB.id='alert-add';
  addB.onclick=async()=>{if(!val.value.trim())return;addB.disabled=true;
    try{await api('/v1/alerts/targets',{method:'POST',body:{channel:ch.value,target:val.value.trim()}});val.value='';out.replaceChildren(note(t(ch.value==='email'&&!mailOn?'cs.alerts.added_no_mail':'cs.alerts.added'),ch.value==='email'&&!mailOn?'bad':'ok'));await draw()}
    catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{addB.disabled=false}};
  card.replaceChildren(el('h2','',t('cs.alerts.title')),el('p','',t('cs.alerts.lede')),mail,list,
    el('div','form-row',[fld(t('cs.alerts.channel'),ch),fld(t('cs.alerts.target'),val),el('div','',[addB])]),
    out,note(t('cs.alerts.keeps')),log);
  try{await draw()}catch(e){if(!(e instanceof Expired))list.replaceChildren(note(e.message,'bad'))}
  return card;
}

${/* The signed-in approver's own security key (USB or NFC): the second key of high-risk payments. Its button and its status line. */""}
function securityKeyButton(){
  const keyMsg=el('div','');keyMsg.setAttribute('role','status');
  const add=btn(t('cs.sec.add_key'),'','key-round');add.id='add-key';
  add.onclick=async()=>{add.disabled=true;keyMsg.replaceChildren(note(t('cs.sec.touch_new')));
      try{const s=await engineCall('/v1/engine/security-key/start',{method:'POST'});
        const made=await navigator.credentials.create({publicKey:{rp:{id:s.rp.id,name:s.rp.name},user:{id:new TextEncoder().encode(s.user.id),name:s.user.name,displayName:s.user.displayName},challenge:fromB64u(s.challenge),
          pubKeyCredParams:[{type:'public-key',alg:-50},{type:'public-key',alg:-49},{type:'public-key',alg:-48},{type:'public-key',alg:-7},{type:'public-key',alg:-257}],excludeCredentials:(s.exclude||[]).map((id)=>({type:'public-key',id:fromB64u(id)})),
          authenticatorSelection:{authenticatorAttachment:'cross-platform',userVerification:'required',residentKey:'discouraged'},attestation:'none',timeout:120000}});
        await engineCall('/v1/engine/security-key/finish',{method:'POST',body:{credential:registrationOf(made)}});engineStale();keyMsg.replaceChildren(note(t('cs.sec.key_added'),'ok'))}
      catch(e){if(!(e instanceof Expired))keyMsg.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.eng.cancelled'):e.message,'bad'))}finally{add.disabled=false}};
  return [add,keyMsg]}
${/* The approver's security key on its own card: for a CFO, who has no settings of the company to manage. */""}
function securityKeyCard(){const [add,keyMsg]=securityKeyButton();return settingsCard([settingsRow(t('cs.sec.key_h'),t('cs.sec.key_lede'),add),keyMsg],{cls:'security'})}
${/* Stop all payments (POST /v1/engine/payment-stop, src/policy/personStop.ts): an owner, or whoever may sign, stops at once
   with their session; starting again is one policy change that names exactly this stop, signed here with the approval
   passkey. The CFO's signed stop (the policy setting "freeze", POST /v1/engine/emergency-stop) shows here too, and is
   lifted here the same way once no person's stop stands. */""}
const stopOn=(e)=>!!(e&&((e.emergency_stop&&e.emergency_stop.on)||e.person_stop));
${/** The card while the engine does not answer: it says so, never "running" or "stopped", with a button that asks again.
 *  said: what was signed just now and ran; then the card says that, and that the state now is not read yet. */""}
function stopLost(said){const card=el('div','card panel set-card estop');card.id='estop';card.lost=true;
  const again=btn(sw('stop_again'),'primary');again.id='estop-again';
  again.onclick=async()=>{again.disabled=true;engineStale();const next=await stopSoon(said);stopBar(ENG.last);
    if(next){card.replaceWith(next);const f=next.querySelector('button');if(f)f.focus()}else{const d=card.closest('dialog');if(d)d.close();else card.remove()}};
  const say=el('span','',said?said+' '+sw('stop_unread'):sw('stop_lost'));say.setAttribute('role','status');card.append(settingsRow(t('cs.stop.h'),say,again));return card}
${/** The card, or after 8 seconds without an answer the one that says so: nobody waits for a browser to give up. */""}
function stopSoon(said){let open=true;
  return Promise.race([stopCard().then((c)=>{open=false;return c&&c.lost?stopLost(said):c},(e)=>{open=false;if(e instanceof Expired)throw e;return stopLost(said)}),
    new Promise((r)=>setTimeout(()=>{if(open){ENG.down=true;r(stopLost(said))}},8000))])}
async function stopCard(){
  const eng=await engineStatus();if(!eng&&ENG.down)return stopLost();const st=eng&&eng.emergency_stop;if(!st)return null;
  const m=await me();const ps=eng.person_stop||null,on=stopOn(eng);
  const sess=m.kind==='session',signs=sess&&m.scopes.includes('approve'),stops=signs||(sess&&m.role==='owner');
  const card=el('div','card panel set-card estop');card.id='estop';
  const msg=el('div','');msg.setAttribute('role','status');
  const state=el('span','pill '+(on?'bad':'ok'),t(on?'cs.stop.is_on':'cs.stop.is_off'));
  const when=ps?(ps.by?t('cs.stop.by',{name:ps.by,when:stamp(ps.at)}):t('cs.stop.since',{when:stamp(ps.at)})):on&&st.since?t('cs.stop.since',{when:stamp(st.since)}):'';
  const count=(k,n)=>n?el('p','sub',t('cs.stop.'+k+(n===1?'_1':'_n'),{n})):null;
  const facts=ps?[count('sent',ps.sent),count('file',ps.files)].filter(Boolean):[];
  if(ps&&stops){const out=el('a','',t('cs.stop.others'));out.href='#/settings?at=sessions';facts.push(el('p','sub',[t('cs.stop.not_you')+' ',out]))}
  const desc=[t('cs.stop.lede'),when?' '+when:''],row=(end)=>settingsRow(t('cs.stop.h'),desc,end);
  if(on?!signs:!stops){card.replaceChildren(row(state),...facts,note(t(on?'cs.stop.cfo_only':'cs.stop.may_not')),msg);return card}
  if(on&&!eng.my_passkey){const make=el('a','btn primary',t('cs.stop.make_key'));make.href='#/settings?at=people';make.id='estop-key';card.replaceChildren(row(state),...facts,note(t('cs.stop.no_key')),el('div','acts',make),msg);return card}
  const ask=btn(t(on?'cs.stop.lift':'cs.stop.pull'),on?'':'danger solid','octagon-x');ask.id='estop-ask';
  const yes=btn(t(on?'cs.stop.lift_yes':'cs.stop.pull_yes'),on?'primary':'danger solid',on?'scan-face':'octagon-x');yes.id='estop-yes';
  const no=btn(t('cancel'),'','x');no.id='estop-no';
  const confirmBox=el('div','estop-confirm',[note(t(on?'cs.stop.lift_confirm':'cs.stop.pull_confirm'),'warn'),el('div','row2',[yes,no])]);confirmBox.hidden=true;
  const flip=(c)=>{confirmBox.hidden=!c;ask.hidden=c;if(c)yes.focus()};
  ask.onclick=()=>{msg.replaceChildren();flip(true)};no.onclick=()=>flip(false);
  yes.onclick=async()=>{yes.disabled=no.disabled=true;
    try{let a=null,why='';
      if(on){const p=(await engineCall(ps?'/v1/engine/payment-stop':'/v1/engine/emergency-stop',{method:'POST',body:{on:false}})).proposal;
        const c=await navigator.credentials.get({publicKey:{challenge:fromB64u(p.challenge),rpId:CFG.rpId,allowCredentials:myAllow(eng,eng.my_passkey),userVerification:'required',timeout:120000,extensions:pqExt()}});
        const body=await approvalBody(c,p);
        ${/* No answer (the network, a 5xx) is not a no: the signature may have arrived, so the engine's own state decides below. */""}
        try{a=await engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id)+'/approve',{method:'POST',body})}catch(e){if(e instanceof Expired||(e.status>=400&&e.status<500))throw e;why=e.message}
        if(a&&a.status!=='approved'){msg.replaceChildren(note(a.message,'bad'));return}
        if(a&&a.settled&&a.settled.error)why=a.settled.error}
      else{try{a=await engineCall('/v1/engine/payment-stop',{method:'POST',body:{on:true}})}catch(e){if(e instanceof Expired||(e.status>=400&&e.status<500))throw e;why=e.message}}
      ${/* Done only when the engine reads so; without its answer, only when it said it also ran (then that is the last known state). */""}
      engineStale();const words=t(on?'cs.stop.done_off':'cs.stop.done_on');let next=await stopSoon();
      const done=ENG.down?!!(a&&!why&&(on?a.settled:true)):!!ENG.last&&stopOn(ENG.last)!==on;
      if(done&&ENG.down)ENG.last=on?{...eng,person_stop:null,emergency_stop:{on:false}}:{...eng,person_stop:{by:null,at:new Date().toISOString(),sent:0,files:0}};
      stopBar(ENG.last);if(!next)return;
      if(done&&next.lost)next=stopLost(words);else if(done)next.append(note(words,'ok'));else if(why&&(a||!next.lost))next.append(note(why,'bad'));
      card.replaceWith(next)}
    catch(e){if(!(e instanceof Expired))msg.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.eng.cancelled'):e.message,'bad'))}finally{yes.disabled=no.disabled=false}};
  card.replaceChildren(row([state,ask]),...facts,confirmBox,msg);
  return card}
// The platform freeze (./platformFreeze.ts): one line on every page while it stands, from GET /v1/me's frozen { since },
${/* asked again a minute later at the earliest and at once when a write was refused for it. The buttons that sign, pay or
   save are off meanwhile, with that line as their reason; what only reads (.r) and the emergency stop stay on. This only
   spares people a refusal: the server refuses every write by itself, whatever the page shows. */""}
let FRZ=null,frzAt=0,frzTimer=null,frzEye=null;
function freezeSweep(){for(const b of document.querySelectorAll('#view :is(.btn.sign,.btn.primary,.td-go.sign):not(.r):not(:disabled)')){b.disabled=true;b.dataset.frz='';b.title=t('cs.frz.why');b.setAttribute('aria-describedby','frzbar')}}
function freezeShow(f){FRZ=f;clearTimeout(frzTimer);const b=$('#frzbar');if(b){b.hidden=!(S&&f);b.querySelector('span').textContent=f?(f.since?t('cs.frz.bar',{when:stamp(f.since)}):t('cs.frz.bar_now')):''}
  if(S&&f){freezeSweep();if(!frzEye){frzEye=new MutationObserver(freezeSweep);frzEye.observe($('#view'),{childList:true,subtree:true})}frzTimer=setTimeout(()=>freezeAsk(true),60000)}
  else{if(frzEye){frzEye.disconnect();frzEye=null}for(const x of document.querySelectorAll('[data-frz]')){x.disabled=false;delete x.dataset.frz;x.removeAttribute('title');x.removeAttribute('aria-describedby')}}}
function frozenNow(){if(!FRZ)freezeShow({since:null});frzAt=0;freezeAsk()}
async function freezeAsk(now){if(!S){frzAt=0;freezeShow(null);incShow(false);return}if(!now&&Date.now()-frzAt<60000)return;frzAt=Date.now();try{const m=await api('/v1/me',{bg:true});freezeShow(m.frozen||null);incShow(m.incident)}catch(e){if(FRZ)freezeShow(FRZ)}}
${/* The banner on every page while either stop is on (GET /v1/engine's person_stop and emergency_stop), with the way to the card. */""}
function stopBar(st0){const st=stopKnown(st0),b=$('#stopbar');if(b)b.hidden=!(S&&stopOn(st));stopSync(st)}
// The pilot sandbox's page (./sandboxRoutes.ts): scenario packs, an invoice typed in (test IBANs only) or one's own PDF,
${/* all into the same inbox, the month's count, and the reset (an owner, with the passkey). A sandbox company only. */""}
async function sandboxView(){
  const live=running();title(t('cs.sbx.h'));
  const sb=await api('/v1/sandbox');if(!live())return;
  if(!sb.sandbox){view().replaceChildren(head(t('cs.sbx.h'),t('cs.sbx.not')));return}
  const inv=sb.invoices||{},money=sb.money;
  ${/* The limits before a payment meets one (pilot audit, 11 Dec): this month's invoices, the test money, today's and this month's use. */""}
  const part=(a,b)=>b?a/b:null,eur=(c)=>mc('EUR',c),lt=[],meter=limitTile('receipt',stw('m_inv'));lt.push(meter);
  const used=(v)=>meter.set(v.quota==null?stw('no_end',{a:v.used||0}):stw('of',{a:v.used||0,b:v.quota}),v.quota==null?null:part(v.used||0,v.quota));used(inv);
  ${/* What moves at Airwallex's sandbox, only for a company that pays there (a pilot by agreement); the others pay at the made-up bank, and read of Airwallex figures that never moved. */""}
  if(money&&sb.pilot){const left=limitTile('wallet',stw('m_left'));left.el.classList.add('left');left.set(stw('of',{a:eur(money.balance_cents),b:eur(money.budget_cents)}),part(money.balance_cents,money.budget_cents));lt.push(left);
    if(money.caps&&money.used)for(const [k,u,cap] of [['m_day',money.used.day_cents,money.caps.day_cents],['m_month',money.used.month_cents,money.caps.month_cents]]){const x=limitTile('calendar-range',stw(k));x.set(stw('of',{a:eur(u),b:eur(cap)}),part(u,cap));lt.push(x)}}
  ${/* The count again after invoices went in, and the way to them (16 Dec 2026): the page said 0 of 100 after ten. */""}
  ${/* The board of things to try follows what was made (28 Dec 2026); it is drawn further down. */""}
  let boardAgain=()=>{};const recount=()=>{boardAgain();return api('/v1/sandbox').then((s)=>{used(s.invoices||{})}).catch(()=>{})};
  const seeLink=(id)=>{const a=el('a','btn',[ic('file-text'),t('cs.sbx.see')]);a.href=id?'#/invoices/'+encodeURIComponent(id):'#/invoices';return el('div','row2',[a])};
  const firstLink=(id)=>{const a=el('a','btn primary',t('cs.sbx.first'));a.href='#/invoices/'+encodeURIComponent(id);a.id='sbx-first';const r=seeLink();r.prepend(a);return r};
  const capsP=money&&money.caps&&sb.pilot?el('p','',stw('each',{each:eur(money.caps.invoice_max_cents)})):null;
  const nearQuota=inv.quota!=null&&(inv.used||0)>=0.75*inv.quota?note(t('cs.sbx.quota_near',{used:String(inv.used||0),quota:String(inv.quota)})):null;
  ${/* Scenario packs. */""}
  const genSaid=el('div','sb-out');genSaid.setAttribute('role','status');
  const pack=pickOne(stw('pick'),'cards',['mixed','fraud_week','month_end'].map((v)=>({v,art:sheetArt(v),h:stw(v),p:stw(v+'_p')})),'mixed');
  const n=pickOne(stw('many'),'gp-n',['5','10','25'].map((v)=>({v,h:v})),'10');
  const gen=btn(t('cs.sbx.generate'),'primary','sparkles');gen.id='sb-gen';
  gen.onclick=async()=>{gen.disabled=true;genSaid.replaceChildren();
    try{let r={filed:[],not_filed:[]};await liveMake({pack:pack.value(),n:Number(n.value())},{stay:true,done:async(rs)=>{r={filed:rs.filter((x)=>x.answer).map((x)=>x.answer),not_filed:rs.filter((x)=>x.error).map((x)=>({reason:x.error.message}))};if(r.filed.length)wlMark('pack');engineStale();recount();readClaude()},go:{to:'#/invoices'}});if(!live())return;
      const held=r.filed.filter((f)=>f.invoice&&!f.invoice.payable).length;
      const first=await engineStatus().then((x)=>x&&x.practice_first,()=>null);
      genSaid.replaceChildren(note(t('cs.sbx.generated',{n:String(r.filed.length),held:String(held)}),'ok'),first?firstLink(first):seeLink(),...[filedRows(r.filed)].filter(Boolean),...(r.not_filed.length?[note(r.not_filed[0].reason,'bad')]:[]))}
    catch(e){if(!(e instanceof Expired))genSaid.replaceChildren(note(e.message,'bad'))}finally{gen.disabled=false}};
  const program=sb.pilot?(()=>{const a=el('a','btn',[ic('flag'),stw('pilot')]);a.href='#/pilot';return a})():null;
  ${/* The first thing to do first and large; what is asked for less often is folded under it. */""}
  const fold=(icon,h,p,kids)=>el('details','card fold',[el('summary','',[el('span','gp-ic',ic(icon)),el('div','',[el('b','',h),p?el('span','m',p):null]),ic('chevron-down')]),el('div','in',kids)]);
  ${/* Claude's own work beside it (./consoleWelcome.ts), read again after each pack; the way back to the first steps on top. */""}
  const cc=claudeWork();cc.el.hidden=true;const readClaude=()=>api('/v1/sandbox/claude').then((c)=>cc.set(c,(inv.used||0)>0)).catch(()=>{});readClaude();
  const board=el('div','');boardAgain=()=>tryBoard().then((b)=>{if(live())board.replaceChildren(b)}).catch(()=>{});boardAgain();const plAt=el('div','');practiceRow().then((c)=>{if(c&&live())plAt.replaceChildren(c)}).catch(()=>{});
  const steps=el('a','btn',[ic('flag'),wlw('line_h')]);steps.href='#/welcome';const closed=agClosed(ME);
  view().replaceChildren(el('div','hu-top',[coMark(ME.tenant.name,'hu-mark'),el('div','',[el('h1','',t('cs.sbx.h')),el('p','lede',t('cs.sbx.lede'))]),el('div','sb-tools',[steps,program])]),el('div','sb',[ownInvoiceCard(),board,
    el('div','sb-top',[el('section','card',[pack,el('div','sb-go',[n,gen]),genSaid]),cc.el]),
    trapCard(()=>{recount();readClaude()}),
    ${/* Its own documents come in once the agreement is on record (./pilotAgreement.ts); a test with the values of an own PDF that stays on the device (./consoleOwn.ts), and made-up ones, at any time. */""}
    closed?null:fold('file-text',stw('up_h'),null,[uploadRow({filed:async()=>{}})]),...madeUp(sb,recount,seeLink,fold),
    ${/* What there is to spend, last: nobody comes here for it, and it says so before somebody meets it. */""}
    ...(sb.pilot||nearQuota?[el('h2','',smw('l_h')),el('section','card lts',[...lt.map((x)=>x.el),capsP,nearQuota])]:[]),plAt,
]));
}
${/* The pilot sandbox (./pilot.ts): "Test money only" on every page of a sandbox company (GET /v1/me's sandbox), never hidden
   by it: under the company's name in the menu on a laptop, a line under the page's name on a phone or a closed menu. */""}
function sandboxBar(){const b=$('#sandboxbar');if(b)b.hidden=!(S&&ME&&ME.sandbox&&ME.sandbox.on)}
${/* "Your own key" (4 Dec, ./tenantKeys.ts, docs/security/byok.md): a key in the company's own AWS KMS or Cloud KMS seals
   every secret Purser keeps for it. Owners only; setting it asks for the passkey; there is no way back to Purser's key
   (revoking the key in the KMS is how it ends, and then those secrets are unreadable). */""}
async function ownKeyBox(){
  const r=await api('/v1/security/customer-key');
  const box=el('div','');box.id='own-key';
  const msg=el('div','');msg.setAttribute('role','status');
  const pname=(p)=>p==='aws-kms'?'AWS KMS':'Google Cloud KMS';
  const kids=[el('h2','sub-h',t('cs.ok.h')),el('p','',t('cs.ok.lede'))];
  if(r.mode==='platform')kids.push(el('p','sub',t('cs.ok.platform')));
  else kids.push(el('p','',t('cs.ok.state',{mode:r.mode.toUpperCase(),provider:pname(r.provider),id:r.key_id,state:t(r.state==='enforced'?'cs.ok.enforced':'cs.ok.migrating')})),el('code','cmd',r.key));
  if(r.unavailable_since)kids.push(note(t('cs.ok.unavailable',{since:stamp(r.unavailable_since)}),'bad'));
  if(r.mode==='platform'&&r.offered.length){
    const prov=el('select','field');for(const p of r.offered){const o=el('option','',pname(p));o.value=p;prov.append(o)}
    const mode=el('select','field');for(const [m,k] of [['byok','cs.ok.mode_byok'],['hyok','cs.ok.mode_hyok']]){const o=el('option','',t(k));o.value=m;mode.append(o)}
    const keyIn=el('input','field');keyIn.id='own-key-name';keyIn.placeholder='arn:aws:kms:eu-central-1:…:key/…';keyIn.maxLength=600;keyIn.spellcheck=false;
    const save=btn(t('cs.ok.save'),'primary','key-round');save.id='own-key-save';
    save.onclick=async()=>{if(!confirm(t('cs.ok.confirm')))return;save.disabled=true;
      try{await api('/v1/security/customer-key',{method:'POST',body:{mode:mode.value,provider:prov.value,key:keyIn.value.trim()}});box.replaceWith(await ownKeyBox())}
      catch(e){if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'))}finally{save.disabled=false}};
    kids.push(el('div','form-row',[fld(t('cs.ok.provider'),prov),fld(t('cs.ok.mode'),mode),fld(t('cs.ok.key'),keyIn)]),el('div','row2',[save]),note(t('cs.ok.no_way_back')));
  }else if(r.mode!=='platform'){
    const chk=btn(t('cs.ok.check'),'','shield-check');chk.id='own-key-check';
    chk.onclick=async()=>{chk.disabled=true;try{await api('/v1/security/customer-key/check',{method:'POST'});box.replaceWith(await ownKeyBox())}catch(e){if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'))}finally{chk.disabled=false}};
    kids.push(el('div','row2',[chk]));
  }
  kids.push(msg);box.replaceChildren(...kids);return box}
${/* Security (13 Nov): "Ask again before sensitive changes" (on by default since 5 Dec; switching it asks for the passkey), and with
   the engine, a security key as a second key and the CFO's rule for high-risk payments, a policy change signed with Face ID.
   parts: what signs nothing and so may come with its screen (cloud/src/parts/split.ts): the forms of the CFO's rules, and what a confirmed change answered. */""}
async function securityCard(m,parts){
  const card=el('div','card panel set-card security');card.id='security';
  const msg=el('div','');msg.setAttribute('role','status');
  const r=await api('/v1/security/settings');
  const box=settingsToggle('step-up',!!r.step_up);
  box.onchange=async()=>{const want=box.checked;box.disabled=true;
    try{const o=await api('/v1/security/settings',{method:'POST',body:{step_up:want}});box.checked=!!o.step_up;msg.replaceChildren(o.waiting?note(wtw('set',{at:wtAt(o.waiting.starts_at)}),'info'):note(t(o.step_up?'cs.sec.step_up_on':'cs.sec.step_up_off'),'ok'));const w=o.waiting&&$('#waiting'),n=w&&await waitCard(m);if(n)w.replaceWith(n)}
    catch(e){box.checked=!want;if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'))}finally{box.disabled=false}};
  const kids=[settingsRow(t('cs.sec.step_up'),inLang(['Your passkey is asked again before a sensitive change.','Je passkey wordt opnieuw gevraagd vóór een gevoelige wijziging.']),box,{for:'step-up',cls:'set-sw-row'}),msg];
  ${/* How the company's files are kept (22 Dec 2026, ./sealedFilesView.ts): the state the server read, never a fixed claim. */""}
  const fr=r.files,know=[el('p','',t('cs.sec.step_up_sub'))];
  if(fr){const line=el('p','',t(fr.state==='partly'&&fr.waiting===null?'cs.fe.partly_uncounted':'cs.fe.'+fr.state,{n:fr.state==='partly'?fr.waiting:fr.unopenable}));line.id='files-at-rest';line.dataset.state=fr.state;
    const lines=[line];if(fr.state==='encrypted'||fr.state==='partly')lines.push(el('p','sub',t('cs.fe.note')));
    if(fr.state==='unopenable'||fr.state==='key_missing'){line.className='note-bad';kids.push(...lines)}else know.push(...lines)}
  ${/* Four eyes on by default (A2, 5 Dec): with one approver, a payment above the threshold waits for a second person. */""}
  if(CFG.engine)know.push(el('p','',t('cs.sec.four_eyes_default')));
  ${/* Changes an API key proposed (A4f, cloud/src/pendingChanges.ts): nothing changed yet; an owner confirms each with the
     passkey (the route asks a fresh assertion, and api() asks for it) or refuses it. */""}
  const changes=await api('/v1/changes').catch(()=>({items:[]}));
  const waiting=(changes.items||[]).filter(x=>x.status==='pending');
  if(waiting.length){
    ${/* Whom each is about, and every field of it, whole (./proposedChange.ts); what a confirmed one answers once stands under the list. */""}
    const about=await chgPeople(waiting),box2=el('div',''),once=el('div','');box2.id='pending-changes';once.setAttribute('role','status');
    const draw=()=>{box2.replaceChildren(el('h3','',t('cs.chg.title')),el('p','sub',t('cs.chg.sub')),...waiting.map(ch=>{
      const ok=btn(t('cs.chg.confirm'),'','shield-check'),no=btn(t('cs.chg.reject'),'');
      const unread=chgUnread(ch,about),line=el('div','chg-one',[el('b','',chgw(ch.route)),dl([...chgFacts(ch,about),[t('cs.chg.by'),ch.proposed_by,'mono']]),unread?note(chgw('unread'),'warn'):null,el('div','row2',unread?[no]:[ok,no])].filter(Boolean));
      const base='/v1/changes/'+encodeURIComponent(ch.id)+'/';
      ${/* Confirming signs this change's own challenge with the passkey: one assertion confirms one change. */""}
      const confirm=async()=>{const c2=await api(base+'challenge',{method:'POST',stepped:true});
        let cred;try{cred=await navigator.credentials.get({publicKey:{challenge:await signInCh(c2.challenge),rpId:CFG.rpId,userVerification:'required',timeout:60000}})}
        catch(e){throw new Error(e&&e.name==='NotAllowedError'?t('cs.stepup.cancelled'):(e&&e.message)||String(e))}
        return api(base+'confirm',{method:'POST',stepped:true,body:{challenge_id:c2.challenge_id,credential_id:b64u(cred.rawId),assertion:assertionOf(cred)}})};
      const act=async(path)=>{ok.disabled=no.disabled=true;try{if(path==='confirm')once.append(parts.answered(ch,about,await confirm()));else await api(base+path,{method:'POST'});waiting.splice(waiting.indexOf(ch),1);draw()}catch(e){ok.disabled=no.disabled=false;if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'))}};
      ok.onclick=()=>act('confirm');no.onclick=()=>act('reject');return line}))};
    draw();kids.push(box2,once);
  }
  if(CFG.engine){
    ${/* The security key is the approver's own second key: only who approves registers one (docs/security/roles.md). */""}
    const mayApprove=(await me()).scopes.includes('approve');
    const [add,keyMsg]=securityKeyButton();
    ${/* The CFO's rules, drawn as they stand (GET /v1/engine). Only what the person changed is filed, as one policy change; then
       the change itself is shown, and a second press asks for Face ID (./changeStep.ts). Nothing changes before that. */""}
    const eng0=await engineStatus().catch((e)=>{if(e instanceof Expired)throw e;return null}),rule=eng0&&eng0.second_key_rule,win=eng0&&eng0.cancel_window;
    ${/* Files a change: route and body, then the change where the form speaks. Who approves needs an approval key first. */""}
    const file=async(b,out,path,body,saved)=>{b.disabled=true;out.replaceChildren();
      try{const eng=await engineStatus(),may=(await me()).scopes.includes('approve');if(!eng||(may&&!eng.my_passkey))throw new Error(t('cs.sec.passkey_first'));
        changeStep(out,(await engineCall(path,{method:'POST',body})).proposal,may,saved)}
      catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{b.disabled=false}};
    const h2=(k)=>el('h2','',t(k)),keyH=h2('cs.sec.key_h');keyH.id='own-security-key';
    if(mayApprove)kids.push(settingsFold(keyH,null,[el('p','',t('cs.sec.key_lede')),el('div','row2',[add]),keyMsg]));
    kids.push(...parts.forms(file,rule,win));
  }
  ${/* The company's own key: an owner's setting (the API refuses everyone else too). */""}
  if((await me()).role==='owner'){const ok=await ownKeyBox().catch((e)=>{if(e instanceof Expired)throw e;return null});if(ok){const h=ok.querySelector('h2');kids.push(settingsFold(h,null,[ok]))}}
  kids.push(settingsFold(el('h2','',inLang(['Good to know','Goed om te weten'])),null,know));
  card.replaceChildren(...kids);
  return card;
}

${/* The CFO's rules on the Security page, drawn as they stand: when a second key is asked, and the time to cancel. A save files
   only what the person changed (file, above); what they sign is shown first (./changeStep.ts). */""}
function secRuleForms(file,rule,win){const h2=(k)=>el('h2','',t(k));
  const ruleKids=[el('p','',t('cs.sec.rule_lede'))];
  if(!rule)ruleKids.push(note(cgs('unread'),'warn'));
  else{
    const amount=el('input','field');amount.id='second-key-eur';amount.inputMode='decimal';amount.placeholder='10000.00';amount.maxLength=12;amount.value=rule['approval.second_key_eur']||'';
    ${/* Each trigger: its setting, what the form says now, and what is in force. */""}
    const trig=[{key:'approval.second_key_eur',to:()=>amount.value.trim(),was:amount.value}];
    const box=(id,key,word)=>{const b=el('input','');b.type='checkbox';b.id=id;b.checked=rule[key]==='on';const l=el('label','check',[b,' ',t(word)]);l.htmlFor=id;trig.push({key,to:()=>b.checked?'on':'off',was:rule[key]==='on'?'on':'off'});return l};
    const boxes=[box('second-key-new-payee','approval.second_key_new_payee','cs.sec.t_new_payee'),box('second-key-bank','approval.second_key_bank_changed','cs.sec.t_bank'),box('second-key-country','approval.second_key_new_country','cs.sec.t_country')];
    const ruleMsg=el('div','');ruleMsg.setAttribute('role','status');
    const save=btn(t('cs.sec.rule_save'),'primary');save.id='second-key-save';
    save.onclick=async()=>{const now=trig.filter((x)=>x.to()!==x.was).map((x)=>({x,key:x.key,to:x.to()}));
      if(!now.length){ruleMsg.replaceChildren(note(cgs('none'),'info'));return}
      if(now.some((c)=>c.key==='approval.second_key_eur'&&c.to&&!/^\d{1,9}\.\d{2}$/.test(c.to))){ruleMsg.replaceChildren(note(t('cs.sec.amount_rule'),'bad'));return}
      await file(save,ruleMsg,'/v1/engine/policy/second-key',{changes:now.map((c)=>({key:c.key,to:c.to}))},()=>{for(const c of now)c.x.was=c.to})};
    ruleKids.push(el('div','form-row',[fld(t('cs.sec.t_amount'),amount)]),...boxes,el('div','row2',[save]),ruleMsg)}
  const kids=[settingsFold(h2('cs.sec.rule_h'),null,[...ruleKids,el('p','',t('cs.sec.tested'))])];
  ${/* 30 Nov (layer 4): the cancel window (approval.cooldown_minutes, off by default), a policy change shown and signed the same way. */""}
  const winKids=[el('p','',t('cs.sec.window_lede'))];
  if(!win)winKids.push(note(cgs('unread'),'warn'));
  else{
    let was=win.minutes;const pick=el('select','field');pick.id='cancel-window';
    for(const m of [...new Set([0,5,10,15,30,was])].sort((a,b)=>a-b)){const op=el('option','',m?t('cs.sec.window_min',{n:m}):t('cs.sec.window_off'));op.value=String(m);op.selected=m===was;pick.append(op)}
    const winMsg=el('div','');winMsg.setAttribute('role','status');
    const winSave=btn(t('cs.sec.rule_save'),'primary');winSave.id='cancel-window-save';
    winSave.onclick=async()=>{const to=Number(pick.value);if(to===was){winMsg.replaceChildren(note(cgs('none'),'info'));return}
      await file(winSave,winMsg,'/v1/engine/policy/cooldown',{minutes:to},()=>{was=to})};
    winKids.push(el('div','form-row',[fld(t('cs.sec.window_label'),pick)]),el('div','row2',[winSave]),winMsg)}
  kids.push(settingsFold(h2('cs.sec.window_h'),!win?null:win.minutes?t('cs.sec.window_min',{n:win.minutes}):t('cs.sec.window_off'),winKids));
  return kids}

${/* The signed webhook (GET, POST and DELETE /v1/webhook, cloud/src/monitor.ts): an owner's own https address. Purser
   POSTs its business events and alerts there, signed (x-purser-signature); the secret is shown once. Only its host is
   shown here. 21 Nov: "Your connections" listed it with no way to set it in the console. */""}
async function webhookCard(){
  const card=el('div','card panel hook');card.id='webhook';const body=el('div','');const out=el('div','');out.setAttribute('role','status');
  async function draw(){
    const h=await api('/v1/webhook');
    const url=el('input','field');url.type='url';url.maxLength=500;url.autocomplete='off';url.placeholder='https://…';url.id='hook-url';
    const save=btn(h.url?t('cs.hook.replace'):t('cs.hook.save'),'primary','zap');save.id='hook-save';
    save.onclick=async()=>{const v=url.value.trim();if(!v)return;save.disabled=true;
      try{const r=await api('/v1/webhook',{method:'POST',body:{url:v}});await draw();out.replaceChildren(el('div','once',[el('b','',t('cs.shown_once')),' '+t('cs.hook.secret'),el('code','cmd',r.secret)]))}
      catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{save.disabled=false}};
    let host='';try{host=h.url?new URL(h.url).host:''}catch(e){host=''}
    const st=!h.url?['',t('cs.hook.st.none')]:h.disabled_at?['warn',t('cs.hook.st.off')]:['ok',t('cs.hook.st.on')];
    const acts=[];
    if(h.url){const rm=btn(t('cs.remove'),'danger','x');rm.onclick=async()=>{rm.disabled=true;try{await api('/v1/webhook',{method:'DELETE'});out.replaceChildren();await draw()}catch(e){if(!(e instanceof Expired)){rm.disabled=false;out.replaceChildren(note(e.message,'bad'))}}};acts.push(el('div','',[rm]))}
    body.replaceChildren(el('p','',[el('span','pill'+(st[0]?' '+st[0]:''),st[1]),host?el('span','mono',' · '+host):null,h.last_status?el('span','sub',' · '+t('cs.hook.last',{status:String(h.last_status)})):null]),
      el('div','form-row',[fld(t('cs.hook.url'),url),el('div','',[save]),...acts]));
    url.setAttribute('aria-label',t('cs.hook.url'));
  }
  card.replaceChildren(el('h2','',t('cs.hook.title')),el('p','',t('cs.hook.lede')),body,out,note(t('cs.hook.keeps')));
  try{await draw()}catch(e){if(!(e instanceof Expired))body.replaceChildren(note(e.message,'bad'))}
  return card;
}

${/* Slack and Teams (cloud/src/chatHooks.ts): the company's own incoming-webhook URL per product, pasted by an owner, and
   a test post. Purser posts its three business events there (cloud/src/connections.ts); a message links here, never approves. */""}
async function chatCard(){
  const card=el('div','card panel chat');card.id='chat';
  const rows=el('div','');const out=el('div','');
  async function draw(){
    const r=await api('/v1/chat-hooks');
    const kids=[];
    for(const p of ['slack','teams']){const h=r.hooks[p];
      const val=el('input','field');val.id='chat-'+p;val.type='url';val.maxLength=500;val.autocomplete='off';val.placeholder=t('cs.chat.ph.'+p);
      const save=btn(h?t('cs.chat.replace'):t('cs.chat.save'),'primary','scan-face');
      save.onclick=async()=>{if(!val.value.trim())return;save.disabled=true;try{await api('/v1/chat-hooks/'+p,{method:'POST',body:{url:val.value.trim()}});out.replaceChildren(note(t('cs.chat.saved'),'ok'));await draw()}catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{save.disabled=false}};
      ${/* 22 Dec 2026: the name first, then its state ("Slack: not set"). */""}
      const line=[el('b','',t('cs.chat.name.'+p)+':'),' ',el('span','pill'+(h?(h.status==='on'?' ok':' warn'):''),h?tk('cs.chat.st.'+h.status,h.status):t('cs.chat.st.none')),h?el('span','mono',' · '+h.host):null];
      const acts=[];
      if(h){const test=btn(t('cs.chat.test'),'','zap');test.onclick=async()=>{test.disabled=true;try{const o=await api('/v1/chat-hooks/'+p+'/test',{method:'POST'});out.replaceChildren(note(o.delivered?t('cs.chat.test_ok'):t('cs.chat.test_failed',{status:o.status}),o.delivered?'ok':'bad'));await draw()}catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{test.disabled=false}};
        const rm=btn(t('cs.remove'),'danger','x');rm.onclick=async()=>{rm.disabled=true;try{await api('/v1/chat-hooks/'+p,{method:'DELETE'});out.replaceChildren();await draw()}catch(e){if(!(e instanceof Expired)){rm.disabled=false;out.replaceChildren(note(e.message,'bad'))}}};acts.push(test,rm)}
      kids.push(el('p','',line),el('div','form-row',[fld(t('cs.chat.url'),val),el('div','',[save]),...acts.map(a=>el('div','',[a]))]));
    }
    rows.replaceChildren(...kids);
  }
  card.replaceChildren(el('h2','',t('cs.chat.title')),el('p','',t('cs.chat.lede')),rows,out,note(t('cs.chat.keeps')));
  try{await draw()}catch(e){if(!(e instanceof Expired))rows.replaceChildren(note(e.message,'bad'))}
  return card;
}

${/* Sign-in accounts (cloud/src/oidc.ts): the signed-in person links their own Google, Microsoft, GitHub or Apple account (a fresh
   passkey check), or unlinks it. A linked account signs them in to read only; settings and approving need the passkey. */""}
async function identitiesCard(m){
  const r=await api('/v1/me/identities');
  if(!r.offered.length&&!r.linked.length)return null;
  const card=el('div','card panel set-card');card.id='identities';const out=el('div','');const kids=[settingsRow(t('cs.oidc.title'),t('cs.oidc.lede'),null,{cls:'set-lead'})];
  for(const p of r.offered){const l=r.linked.find(x=>x.provider===p);
    let act;
    if(l){act=btn(t('cs.oidc.unlink'),'danger','x');act.onclick=async()=>{act.disabled=true;try{await api('/v1/me/identities/'+p,{method:'DELETE'});go('#/settings');route()}catch(e){if(!(e instanceof Expired)){out.replaceChildren(note(e.message,'bad'));act.disabled=false}}}}
    else{act=btn(t('cs.oidc.link'),'','scan-face');act.onclick=async()=>{act.disabled=true;try{const o=await api('/v1/me/identities/'+p+'/start',{method:'POST'});oidcPending({purpose:'link',provider:p,browser_secret:o.browser_secret});location.assign(o.url)}catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'));act.disabled=false}}}
    kids.push(settingsRow(provName(p),l&&(l.email||l.account)?String(l.email||l.account):null,[el('span','pill'+(l?' ok':''),l?t('cs.oidc.st.linked'):t('cs.oidc.st.not_linked')),act]))}
  if(idNote){out.replaceChildren(note(idNote[0],idNote[1]));idNote=null}
  card.replaceChildren(...kids,out);return card;
}

${/* A user agent in words ("Chrome on macOS"); the raw string stays in the title. Unknown parts keep the raw string. */""}
function uaWords(u){u=String(u||'');const b=/Edg\//.test(u)?'Edge':/Firefox\//.test(u)?'Firefox':/(Chrome|CriOS)\//.test(u)?'Chrome':/Safari\//.test(u)?'Safari':'';
  const o=/iPhone|iPad/.test(u)?'iOS':/Android/.test(u)?'Android':/Mac OS X/.test(u)?'macOS':/Windows/.test(u)?'Windows':/Linux/.test(u)?'Linux':'';
  return b&&o?t('cs.ses.on',{browser:b,os:o}):u.slice(0,80)}
${/* Where the person is signed in (ASVS V3.3.4; cloud/src/sessions.ts): each passkey or Google, Microsoft, GitHub or Apple
   session, ended one by one. */""}
async function sessionsCard(){
  const card=el('div','card panel set-card');card.id='sessions';const msg=el('div','');msg.setAttribute('role','status');
  async function draw(){
    const r=await api('/v1/sessions');const list=[];
    for(const s of r.items){const end=btn(t('cs.ses.end'),'');end.disabled=!!s.current;
      end.onclick=async()=>{end.disabled=true;try{await api('/v1/sessions/'+encodeURIComponent(s.id),{method:'DELETE'});await draw();msg.replaceChildren(note(t('cs.ses.ended'),'ok'))}catch(e){end.disabled=false;if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'))}};
      const ua=el('span','',(s.current?t('cs.ses.this')+' · ':'')+uaWords(s.user_agent)+' · '+s.ip+' · '+stamp(s.created_at));ua.title=String(s.user_agent||'');
      list.push(settingsRow(ua,null,end,{cls:s.current?'set-cur':''}))}
    ${/* Every session but this one, ended one by one: what a person does when someone else acted as them. */""}
    const rest=r.items.filter((s)=>!s.current),all=rest.length?btn(t('cs.stop.others'),'','log-out'):null;
    if(all){all.id='sessions-others';all.onclick=async()=>{all.disabled=true;try{for(const s of rest)await api('/v1/sessions/'+encodeURIComponent(s.id),{method:'DELETE'});await draw();msg.replaceChildren(note(t('cs.ses.others_done'),'ok'))}catch(e){all.disabled=false;if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'))}}}
    card.replaceChildren(settingsRow(t('cs.ses.title'),t('cs.ses.lede'),all,{cls:'set-lead'}),...list,msg)}
  await draw();return card}

${/* Close and offboard (cloud/src/offboardingView.ts): the steps POST /v1/offboarding asks for, an owner's passkey session only.
   The export: POST /v1/export/staged, then its manifest and every part by their signed links (this origin, no key),
   each part checked against the SHA-256 the manifest gives, saved to this device as one file. Fetching the manifest is
   what the API records as the download. A company has one open export a day: when one is open already, the API's
   refusal names it, and its state (GET /v1/export/staged/{id}) gives a fresh link to download it again. */""}
const thisOrigin=(u)=>{const x=new URL(u,location.href);return x.pathname+x.search};
const hexOf=(buf)=>Array.from(new Uint8Array(buf),(b)=>b.toString(16).padStart(2,'0')).join('');
async function signedGet(u){const r=await fetch(thisOrigin(u));const bytes=await r.arrayBuffer();
  if(!r.ok){let j={};try{j=JSON.parse(new TextDecoder().decode(bytes))}catch(e){}throw new Error(j.error||r.statusText)}return bytes}
async function exportForOffboarding(){
  let x,reused=false;
  try{x=await api('/v1/export/staged',{method:'POST'})}
  catch(e){const open=e&&e.code==='conflict'&&/\((x_[A-Za-z0-9]+):/.exec(e.message||'');if(!open)throw e;
    x=await api('/v1/export/staged/'+encodeURIComponent(open[1]));if(x.status!=='ready'||!x.manifest_url)throw e;reused=true}
  const mbytes=await signedGet(x.manifest_url);const manifest=JSON.parse(new TextDecoder().decode(mbytes));
  const parts={};
  for(const p of manifest.parts||[]){const name=p.table+'-'+p.n;const b=await signedGet(p.url);
    if(hexOf(await crypto.subtle.digest('SHA-256',b))!==p.sha256)throw new Error(t('cs.off.part_bad',{part:name}));
    parts[name]=JSON.parse(new TextDecoder().decode(b))}
  for(const p of manifest.parts||[]){delete p.url;delete p.link}
  saveFile(new Blob([JSON.stringify({format:manifest.format,export_id:x.id,manifest,parts})],{type:'application/json'}),'purser-export-'+x.id+'.json');
  return {id:x.id,parts:(manifest.parts||[]).length,bytes:x.bytes,expires_at:x.expires_at,reused}}
const OFF_ACTS={
  exportNow:exportForOffboarding,
  ${/* Always a fresh check here (the route asks whatever the company's setting): the step-up token lasts five minutes. */""}
  passkey:async()=>{await stepUp();return {until:new Date(S.up.exp).toISOString()}},
  offboard:(confirm,exportId,archiveYears)=>api('/v1/offboarding',{method:'POST',body:{confirm,export_id:exportId,...(archiveYears?{archive_years:archiveYears}:{})}}),
  quiet:(e)=>e instanceof Expired,
  ${/* Offboarding ended every session, this one too: the page forgets it and shows the result signed out. */""}
  signedOut:()=>{forget();S=null;ME=null;shell()},
};
function offboardingCard(m){
  const kids=offboardingViewOf(m,t,el,btn,OFF_ACTS,{stamp,day});
  if(!kids)return null;
  const card=el('div','card panel offboarding');card.id='offboarding';card.replaceChildren(...kids);return card}

async function settingsView(q){
  const live=running();title(t('cs.nav.settings'));
  const m=await me();
  ${/* Before the first passkey (./consoleWelcome.ts lookAround) most of these ask for it, and the whole page failed on the first
     that did (27 Dec 2026). What is this person's own and this browser's stands here; the rest says what opens it. */""}
  if(S.via==='starter'){const more=keyCard();
    view().replaceChildren(head(t('cs.nav.settings')),settingsPage(settingsOf({profile:youCard(m),reading:readingCard(),'sign-out':dangerCard(m)},m)),more);if(q&&q.get('at')&&!document.getElementById(q.get('at')))more.scrollIntoView({block:'center'});else settingsLand(q);return}
  const owner=m.scopes.includes('admin');
  ${/* The cards that ask the server ask it together, and each is waited for in its place below (docs/portal-speed.md): one
     after another, this page waited nine times for the line. A card nobody waits for any more fails without a word. */""}
  const ask=(on,card)=>{if(!on)return null;const p=(async()=>card())();p.catch(()=>{});return p},mineToo=m.kind==='session'&&!m.demo;
  const asked={ids:ask(mineToo,()=>identitiesCard(m)),sessions:ask(mineToo,()=>sessionsCard()),policy:ask(true,()=>policyCard()),notify:ask(true,()=>notifyCard(m)),ownBank:ask(true,()=>ownAccountCard(m)),cont:ask(true,()=>continuityCard()),kt:ask(true,()=>logsOn(m)),security:ask(owner&&mineToo,()=>securityCard(m,{forms:secRuleForms,answered:chgDone})),menu:ask(owner&&!m.demo,()=>menuPagesCard())};
  ${/* The pages' language: an owner sets the company's; a signed-in person may choose their own (or follow the company).
     Each is a row with its label right before its select: the company's under Company details, one's own under Profile. */""}
  const langSel=(opts,value,id)=>{const s=el('select','field');s.id=id;for(const [v,l] of opts){const o=el('option','',l);o.value=v;if(v===value)o.selected=true;s.append(o)}return s};
  const langNames=[['nl','Nederlands'],['en','English']];
  const langCoMsg=el('div','');langCoMsg.setAttribute('role','status');const langMeMsg=el('div','');langMeMsg.setAttribute('role','status');
  let langCo=null,langMe=null;
  if(owner){const c=langSel(langNames,m.tenant.language||'nl','set-lang-co');c.onchange=async()=>{try{await api('/v1/company',{method:'POST',body:{language:c.value}});ME=null;langCoMsg.replaceChildren(note(t('cs.language_saved'),'ok'));if(!m.user||!m.user.language)useLanguage(c.value)}catch(e){if(!(e instanceof Expired))langCoMsg.replaceChildren(note(e.message,'bad'))}};langCo=settingsRow(t('cs.language_company'),t('cs.set.lang_company_d'),c,{for:c.id,id:'company-language'})}
  if(m.kind==='session'&&m.user){const p=langSel([['',t('cs.language_follow')],...langNames],m.user.language||'','set-lang-me');p.onchange=async()=>{try{const r=await api('/v1/me/language',{method:'POST',body:{language:p.value||null}});ME=null;langMeMsg.replaceChildren(note(t('cs.language_saved'),'ok'));useLanguage(r.language||m.tenant.language||'en')}catch(e){if(!(e instanceof Expired))langMeMsg.replaceChildren(note(e.message,'bad'))}};langMe=settingsRow(t('cs.language_mine'),t('cs.set.lang_mine_d'),p,{for:p.id,id:'my-language'})}
  ${/* Gmail's forwarding confirmation code, when one reached the company's address (docs/integrations/email-forwarding.md). */""}
  let fwd=null;if(m.inbox&&m.scopes.includes('admin')){try{const f=await api('/v1/mail/forwarding-confirmations');if(f.items.length)fwd=note(t('cs.inbox.gmail_code',{code:f.items[0].code,gmail:f.items[0].gmail}),'ok')}catch(e){if(e instanceof Expired)throw e}}
  const held=m.sandbox&&m.sandbox.pilot?ppWaiting(await ppUsage()):null;
  const company=settingsCard([settingsRow(t('cs.name'),null,el('span','set-val',m.tenant.name)),settingsRow(t('cs.address'),null,el('span','set-val mono',m.tenant.slug)),
    settingsRow(t('cs.inbox'),m.inbox?agClosed(m)?agGate(m,'g_mail'):t('cs.inbox.forward'):null,el('span','set-val mono',m.inbox||t('cs.not_routed')),{id:'invoice-address'}),ownReadRow(m),held,fwd,langCo,langCoMsg]);
  const ids=m.kind==='session'&&!m.demo?await asked.ids.catch(()=>null):null;
  const sessions=m.kind==='session'&&!m.demo?await asked.sessions.catch(()=>null):null;
  ${/* 21 Nov (the owner): Connections has its own tab, so Settings no longer repeats it. Settings holds you, the company,
     the approval policy in short, notifications, API and MCP access, then people and keys, and the danger zone.
     20 Dec (the owner: "veel strakker"): the same cards, arranged by ./consoleSettings.ts: a sub-navigation with a search,
     sections in four groups (You, Company, Safety, Advanced), simple settings as rows. Who sees and may change what is
     as before: each card decides, and the API checks again. */""}
  const [policy,notify]=await Promise.all([asked.policy.catch((e)=>{if(e instanceof Expired)throw e;return null}),asked.notify.catch((e)=>{if(e instanceof Expired)throw e;return null})]);
  const you=youCard(m),access=accessCard(m),fb=feedbackCard(m),danger=dangerCard(m);
  if(you&&langMe)you.append(langMe,langMeMsg);
  const ownBank=await asked.ownBank;
  const estop=await stopSoon();
  ${/* If a passkey or a person is lost (./continuityView.ts): the continuity check, one's own approval keys, the veto, recoveries. */""}
  const cont=await asked.cont.catch((e)=>{if(e instanceof Expired)throw e;return null});
  ${/* The keys that can approve for you stand on the page of the two logs, checked on this device (./approvalLogView.ts). */""}
  const kt=(await asked.kt.catch((e)=>{if(e instanceof Expired)throw e;return false}))?el('div','card panel',[el('h2','',t('cs.kt.title')),(()=>{const a=el('a','btn',t('cs.al.open'));a.href='#/approval-log';return a})()]):null;
  ${/* The approver's own security key: its own card for a CFO, inside Security for an owner (securityCard). */""}
  if(!live())return;
  const cards={profile:you,reading:readingCard(),identities:ids,'security-key':null,continuity:cont,keylog:kt,sessions,'company-details':company,'own-bank':ownBank,policy,access,estop,waiting:await waitCard(m),laptops:laptopsCard(m),'security-settings':securitySettingsCard(m),encrypted:encryptedCard(),'shadow-mode':shadowCard(),'negotiation-agent':betaCard(),feedback:fb,'sign-out':danger};
  if(!owner){if(CFG.engine&&m.kind==='session'&&m.scopes.includes('approve'))cards['security-key']=securityKeyCard();cards['owner-only']=note(t('cs.only_owner',{name:m.tenant.name}));
    view().replaceChildren(head(t('cs.nav.settings')),settingsPage(settingsOf(cards,m)));settingsLand(q);return}
  const people=el('div','card panel');people.id='people';const keys=el('div','card panel');keys.id='keys';const dataCard=el('div','card panel');dataCard.id='data';
  const security=mineToo?await asked.security:null;
  ${/* Purser Security's command centre (./securityCentreView.ts): a signed-in owner's link to #/security. */""}
  const centre=securityCentreCard(m);
  ${/* Which pages the menu shows (./consolePages.ts): an owner's choice; the demo company keeps its menu. */""}
  const menuCard=m.demo?null:await asked.menu.catch((e)=>{if(e instanceof Expired)throw e;return null});if(!live())return;
  Object.assign(cards,{notify,people,keys,'menu-pages':menuCard,security,'security-events':securityEventsCard(m),'security-centre':centre,data:dataCard,offboarding:offboardingCard(m)});
  view().replaceChildren(head(t('cs.nav.settings'),t('cs.settings_lede')),settingsPage(settingsOf(cards,m)));
  const invites=el('div','');
  async function invite(p){
    invites.replaceChildren(inviteBox(p,await api('/v1/users/'+encodeURIComponent(p.id)+'/enrolment',{method:'POST'})));
    invites.dataset.for=p.id;invites.scrollIntoView({block:'nearest'});
  }
  ${/* A person's passkeys, each removable by an owner (red team round 5: a passkey planted with a leaked starter key was
     invisible). Removing one ends that person's sessions; the company's last owner passkey cannot go. */""}
  const keysOf=el('div','');keysOf.id='passkeys';
  async function passkeys(p){
    const r=await api('/v1/users/'+encodeURIComponent(p.id)+'/passkeys');
    const list=el('ul','plain');
    for(const k of r.items){const rm=btn(t('cs.remove'),'danger','x');
      rm.onclick=async()=>{if(!confirm(t('cs.remove_passkey_q',{name:p.display_name})))return;rm.disabled=true;
        ${/* The person's API keys end with it, unless the owner says of one that it is really theirs: asked by name, no is the safe answer. */""}
        try{const mine=[];for(let cur='';;){const l=await api('/v1/keys?limit=200'+(cur?'&cursor='+encodeURIComponent(cur):''));mine.push(...l.items.filter((x)=>(x.created_by_user===p.id||x.created_by===p.id)&&!x.revoked_at&&x.expires_at>new Date().toISOString()));cur=l.next_cursor;if(!cur)break}
          ${/* Whoever had the passkey may have made hundreds: past ten it is one question, all of them or none. */""}
          const many=mine.length>10;if(many&&!confirm(t('cs.many_keys_q',{n:mine.length,name:p.display_name}))){rm.disabled=false;return}
          const keep=new Set((many?[]:mine).filter((x)=>confirm(t('cs.keep_key_q',{key:data('key',x.name),when:stamp(x.created_at),name:p.display_name}))).map((x)=>x.id));
          for(let n=-1;n!==keep.size;){n=keep.size;for(const x of mine)if(x.parent_key&&mine.some((y)=>y.id===x.parent_key)&&!keep.has(x.parent_key))keep.delete(x.id)}
          await api('/v1/users/'+encodeURIComponent(p.id)+'/passkeys/'+encodeURIComponent(k.credential_id)+(keep.size?'?keep_keys='+[...keep].map(encodeURIComponent).join(','):''),{method:'DELETE'}).then(async(d)=>{await drawKeys();await passkeys(p);const said=keysEnded(d);if(said)keysOf.append(note(said,'warn'))})}catch(e){if(!(e instanceof Expired)){rm.disabled=false;keysOf.append(note(e.message,'bad'))}}};
      list.append(el('li','',[el('span','mono',k.credential_id.slice(0,10)+'…'),' '+t('cs.enrolled',{when:stamp(k.created_at)})+' ',rm]))}
    ${/* The Google, Microsoft, GitHub and Apple accounts that sign in as this person: one that is not theirs goes here. */""}
    const accts=el('ul','plain');
    for(const pr of p.linked_accounts||[]){const rm=btn(t('cs.remove'),'danger','x');
      rm.onclick=async()=>{if(!confirm(t('cs.remove_account_q',{name:p.display_name,provider:provName(pr)})))return;rm.disabled=true;
        try{await api('/v1/users/'+encodeURIComponent(p.id)+'/identities/'+pr,{method:'DELETE'});p.linked_accounts=p.linked_accounts.filter((x)=>x!==pr);await passkeys(p)}catch(e){if(!(e instanceof Expired)){rm.disabled=false;keysOf.append(note(e.message,'bad'))}}};
      accts.append(el('li','',[el('span','',provName(pr)),' ',rm]))}
    keysOf.replaceChildren(el('div','once',[el('b','',t('cs.passkeys_of',{name:p.display_name})),r.items.length?list:el('p','',t('cs.no_passkey_yet')),...(accts.childElementCount?[el('b','',t('cs.accounts_of',{name:p.display_name})),accts]:[])]));
    keysOf.scrollIntoView({block:'nearest'});
  }
  async function drawPeople(){
    const u=await api('/v1/users?limit=200'),mayBox=el('div','');mayBox.setAttribute('role','status');
    const tbl=el('table','table ppl',[el('thead','',[el('tr','',[el('th','',t('cs.person')),el('th','',t('cs.role')),el('th','',t('cs.last_sign_in')),el('th','',t('cs.status')),el('th','',el('span','vh',evw('acts')))])])]);const tb=el('tbody','');
    ${/* A person's lifecycle (cloud/src/people.ts): deactivate or reactivate, and the role; each asks for the owner's
       passkey (api() runs the step-up when the server asks for it), and the table is drawn again from the server.
       What becomes of the role shown and of an open invite: ./consolePeople.ts.
       Whose role is being changed: a refusal is said in that box, with the name. */""}
    let roleAt=null;const inBox=async(box,name,go)=>{roleAt={box,name};await go();roleAt=null};
    const change=peopleActs({api,draw:drawPeople,say:(w)=>{const r=roleAt;roleAt=null;if(r)r.box.replaceChildren(note(r.name+': '+w,'bad'));else people.append(note(w,'bad'))},shown:()=>invites.dataset.for||'',clear:()=>{delete invites.dataset.for;invites.replaceChildren()},invite,after:(r,p)=>{
      ${/* Who still hears of payments after someone left: a phone or a chat names no person, so the owner looks. */""}
      if(r&&r.waits_until){people.append(note(t('cs.eng.cfo_leaves',{name:p.display_name,at:myAt(r.waits_until)}),'warn'));if(r.cfo_told[0]!=='s')people.append(note(t('cs.eng.cfo_untold',{name:p.display_name}),'warn'))}
      if(r&&r.alert_targets_left){const left=r.alert_targets_left;if(left.length)people.append(note(t('cs.leaver_hears',{list:left.map((x)=>x.to).join(', ')}),'warn'));else if(r.alert_targets_removed)people.append(note(t('cs.leaver_none'),'warn'))}
      const named=[...((r&&r.key_names_to_check)||[]),...((r&&r.changes_to_check)||[])];if(named.length)people.append(note(t('cs.erase_left',{ids:named.join(', ')}),'warn'));people.append(...copiesLink(r,t,el,p.display_name))}});
    for(const p of u.items){const acts=el('td','r acts');const off=!!p.deactivated_at;
      const st=p.erased_at?null:off?'deactivated':p.passkeys>0||(p.linked_accounts||[]).length?'active':'invited';
      if(!p.erased_at){const tog=btn(t(off?'cs.reactivate':'cs.deactivate'),off?'':'danger',off?'circle-check':'ban');
        tog.onclick=async()=>{if(!off&&!confirm(t('cs.deactivate_q',{name:p.display_name})))return;await change.act(tog,p,'/v1/users/'+encodeURIComponent(p.id)+(off?'/reactivate':'/deactivate'),{})};
        acts.append(tog,' ')}
      if(!p.erased_at&&!off){const inv=btn(t('cs.invite'),'','key-round');inv.onclick=async()=>{inv.disabled=true;try{await invite(p)}catch(e){if(!(e instanceof Expired))people.append(note(e.message,'bad'))}finally{inv.disabled=false}};
        const er=btn(t('cs.erase'),'danger','x');er.onclick=async()=>{const typed=prompt(t('cs.erase_prompt',{name:p.display_name}));if(typed===null)return;if(typed.trim()!==p.display_name){people.append(note(t('cs.name_mismatch'),'bad'));return}
          await change.act(er,p,'/v1/users/'+encodeURIComponent(p.id)+'/erase')};
        const pks=btn(t('cs.passkeys'),'','scan-face');pks.onclick=async()=>{pks.disabled=true;try{await passkeys(p)}catch(e){if(!(e instanceof Expired))people.append(note(e.message,'bad'))}finally{pks.disabled=false}};
        acts.append(inv,' ',pks,' ',er)}
      if(m.kind==='session'&&m.role==='owner'&&!m.demo&&!m.via)acts.append(' ',gvPersonData(p,p.erased_at?t('cs.erased'):p.display_name,people));
      let roleCell=el('span','pill'+(p.role==='owner'?' warn':''),tk('cs.role.'+p.role,p.role));
      if(!p.erased_at&&!off){const rs=el('select','field');rs.setAttribute('aria-label',t('cs.role')+': '+p.display_name);
        for(const r of ['owner','cfo','accountant','clerk','viewer']){const o=el('option','',tk('cs.role.'+r,r));o.value=r;o.selected=r===p.role;rs.append(o)}
        ${/* What the role may do is shown first (./consoleMay.ts); the button under it changes it. */""}
        rs.onchange=()=>{const to=rs.value;if(to===p.role){mayBox.replaceChildren();return}return myRole(p,to,mayBox,()=>inBox(mayBox,p.display_name,()=>change.role(rs,p,true)),()=>{rs.value=p.role})};roleCell=rs}
      tb.append(el('tr','',[el('td','pn',[p.erased_at?null:av(p.display_name),el('b','',p.erased_at?t('cs.erased'):p.display_name),p.email?el('span','sub',' '+p.email):null]),el('td','',[roleCell]),
        el('td','num',p.erased_at?'':p.last_sign_in_at?stamp(p.last_sign_in_at):t('cs.never')),el('td','',st?[el('span','pill'+(st==='deactivated'||st==='invited'?' warn':''),t('cs.pstatus.'+st))]:''),acts]))}
    tbl.append(tb);
    ${/* The access review (GET /v1/access-review.csv): a download, so the passkey is asked first (a raw answer is not retried). */""}
    const review=btn(t('cs.access_review'),'','download');review.onclick=async()=>{review.disabled=true;try{if(!(S.up&&S.up.exp>Date.now()))await stepUp();const r=await api('/v1/access-review.csv',{raw:true});saveFile(await r.blob(),'purser-access-review.csv')}catch(e){if(!(e instanceof Expired))people.append(note(e.message,'bad'))}finally{review.disabled=false}};
    const name=el('input','field');name.placeholder=t('cs.name');const role=el('select','field');for(const r of ['cfo','accountant','clerk','viewer','owner']){const o=el('option','',tk('cs.role.'+r,r));o.value=r;role.append(o)}
    const add=btn(t('cs.add_invite'),'primary');add.onclick=async()=>{const n=name.value.trim();if(!n)return;add.disabled=true;try{const u=await api('/v1/users',{method:'POST',body:{display_name:n,role:role.value}});await drawPeople();await invite({id:u.id,display_name:n})}catch(e){if(!(e instanceof Expired))people.append(note(e.message,'bad'))}finally{add.disabled=false}};
    people.replaceChildren(el('h2','',t('cs.people')),el('div','scroll',tbl),mayBox,el('div','form-row',[fld(t('cs.name'),name),fld(t('cs.role'),role),el('div','',[add])]),
      note(t('cs.people_note')),el('div','row2',[review]),el('p','sub',t('cs.access_review_note')),invites,keysOf);
    return u.items;
  }
  async function drawKeys(){
    const k=await api('/v1/keys?limit=200');
    const tbl=el('table','table',[el('thead','',[el('tr','',[el('th','',t('cs.key')),el('th','',t('cs.may')),el('th','',t('cs.expires')),el('th','',el('span','vh',evw('acts')))])])]);const tb=el('tbody','');
    for(const x of k.items.filter(y=>!/^claude/.test(y.purpose||''))){const live=!x.revoked_at&&x.expires_at>new Date().toISOString();const acts=el('td','r acts');
      if(live){const rv=btn(t('cs.revoke'),'danger','x');rv.onclick=async()=>{if(!confirm(t('cs.revoke_confirm',{name:data('key',x.name)})))return;try{await api('/v1/keys/'+encodeURIComponent(x.id),{method:'DELETE'});await drawKeys()}catch(e){if(!(e instanceof Expired))keys.append(note(e.message,'bad'))}};acts.append(rv)}
      tb.append(el('tr','',[el('td','',[el('b','',data('key',x.name)),el('span','sub',' '+x.id)]),el('td','',x.purpose==='flow'?'Power Automate':String(x.scopes||'').split(/[ ,]+/).filter(Boolean).map(sc=>tk('cs.scope.'+sc,sc)).join(', ')),el('td','',live?day(x.expires_at):[el('span','pill bad',x.revoked_at?t('cs.revoked'):t('cs.expired'))]),acts]))}
    tbl.append(tb);
    const name=el('input','field');name.placeholder=t('cs.key_placeholder');const scope=el('select','field');for(const [v,l] of [['read',t('cs.scope.read')],['sync',t('cs.scope.sync')],['read sync',t('cs.scope.read_sync')],['read propose',t('cs.scope.read_propose')],['flow','Power Automate']]){const o=el('option','',l);o.value=v;scope.append(o)}
    ${/* The lab's key (infra/azure/services/fraudLab.md), where the cloud says so: what the route asks is as it was. */""}
    api('/v1/sandbox').then((x)=>{if(x.admin_key){const o=el('option','',t('cs.scope.read_admin'));o.value='read admin';scope.append(o)}}).catch(()=>{});
    const days=el('input','field');days.type='number';days.min='1';days.max='365';days.value='90';
    const out=el('div','');
    const mk=btn(t('cs.make_key'),'primary','key-round');mk.onclick=async()=>{if(!name.value.trim())return;mk.disabled=true;${/* A flow key (POST /v1/security/flow-keys) is shown as Power Automate takes it: with the word Bearer before it. */""}const flow=scope.value==='flow';try{const r=await api(flow?'/v1/security/flow-keys':'/v1/keys',{method:'POST',body:{name:name.value.trim(),...(flow?{}:{scopes:scope.value.split(' ')}),expires_in_days:Math.max(1,Math.min(365,Number(days.value)||90))}});
        await drawKeys();keys.append(el('div','once',[el('b','',t('cs.shown_once')),t('cs.copy_now'),el('code','cmd',(flow?'Bearer ':'')+r.api_key)]))}catch(e){if(!(e instanceof Expired))keys.append(note(e.message,'bad'))}finally{mk.disabled=false}};
    keys.replaceChildren(el('h2','',t('cs.api_keys')),el('div','scroll',tbl),el('div','form-row',[fld(t('cs.name'),name),fld(t('cs.may'),scope),fld(t('cs.days'),days),el('div','',[mk])]),out,
      note(t('cs.keys_note')));
  }
  const exp=btn(t('cs.download_all'),'','download');exp.onclick=()=>download('/v1/export','purser-cloud-export.json').catch(e=>{if(!(e instanceof Expired))dataCard.append(note(e.message,'bad'))});
  dataCard.classList.add('set-card');dataCard.replaceChildren(settingsRow(t('cs.your_data'),t('cs.data_lede',{name:m.tenant.name}),exp));
  await Promise.all([drawPeople(),drawKeys()]);
  settingsLand(q);
}

`;
