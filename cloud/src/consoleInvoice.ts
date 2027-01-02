// The console's page of one invoice: its proof, the card that pays it with the person's passkey, the paper in its viewer,
// and a row of the payments list. Plain browser JavaScript in one raw string, put into the page's one script by
// ./console.ts, which holds what it calls. The passkey signs the exact terms; the server checks that signature again.

export const INVOICE_PAGE_JS = String.raw`function proofCard(i0){
  const box=el('section','card panel proof');box.id='proof';
  box.append(el('h2','',t('cs.eng.proof_h')),el('p','lede',t('loading')));
  const block=(name,icon,head,line,kids)=>el('div','pb '+name,[el('p','pr',[ic(icon),el('b','',head),line?el('span','',line):null]),...kids.filter(Boolean)]);
  const waiting=(name,head,words)=>{const b=block(name+' wait','clock',head,'',[el('p','wt',words)]);return b};
  const failed=(e)=>e&&e.message?note(e.message,'bad'):null;
  ${/* Each source on its own: one that fails leaves the others standing. */""}
  const get=(p)=>p.then((v)=>({v}),(e)=>{if(e instanceof Expired)throw e;return {e}});
  ${/* This invoice's payment. The read model links a payment to its invoice by "<invoice no> · <supplier>" (src/cloudsync/client.ts
     batchesFor), which two invoices can share; the transactions register names the invoice's own id (invoice.ap_id), so that
     decides first. Without it only a single PAID payment of this invoice's amount counts; anything less certain waits. */""}
  function paymentOf(i,ps,txs){
    const same=(ps.v||[]).filter((x)=>x.invoice_no===i.invoice_no+' · '+i.vendor);
    const tx=(x)=>txs.v?txs.v.find((y)=>y.id==='transfer:'+x.id):null;
    const byId=same.filter((x)=>{const y=tx(x);return y&&y.invoice&&y.invoice.ap_id===i.id}).sort((a,b)=>String(a.updated_at).localeCompare(String(b.updated_at)));
    if(byId.length)return byId.pop();
    const sure=same.filter((x)=>x.status==='PAID'&&x.currency===i.currency&&toCents(x.amount)===toCents(i.total));
    return sure.length===1?sure[0]:null}
  function paid(i,ps,txs,bank){
    if(ps.e)return block('paid wait','clock',t('cs.eng.paid_h'),'',[failed(ps.e)]);
    const p=paymentOf(i,ps,txs);
    if(!p)return waiting('paid',t('cs.eng.paid_h'),t('cs.eng.paid_wait'));
    const tx=txs.v?txs.v.find((x)=>x.id==='transfer:'+p.id):null;
    const fm=/^([A-Z]{3,4}) (\d+\.\d{2})$/.exec(String(p.fee_actual||''));const fee=fm?ma(fm[1],fm[2]):tx&&tx.fee?ma(tx.fee.currency,tx.fee.amount):'';
    ${/* "Paid" is said once; another answer from the bank is said in its own words. */""}
    const b=block('paid','circle-check',t('cs.eng.paid_h'),pmw('pf_paid',{money:ma(p.currency,p.amount),date:day(p.updated_at),where:pmw(bank==='airwallex'?'pf_awx':bank==='simulated'?'pf_bank':'pf_test')})+(p.status&&p.status!=='PAID'?' '+pmw('pf_state',{status:p.status}):''),[]);
    b.append(el('details','',[el('summary','',t('cs.eng.paid_fold')),dl([[t('status'),String(p.status||'')],[t('amount'),ma(p.currency,p.amount)],[bank==='simulated'?t('cs.eng.fee_sim'):t('cs.eng.fee'),fee],[t('cs.eng.method'),p.method],
      [t('cs.eng.transfer_ref'),p.transfer_id||(tx&&tx.proof)||'','mono'],[t('cs.eng.payment_id'),p.id,'mono']])]));
    if(txs.e)b.append(failed(txs.e));
    return b}
  function booked(i,ps,txs,es){
    if(es.e)return block('booked wait','clock',t('cs.eng.booked_h'),'',[failed(es.e)]);
    const p=ps.v?paymentOf(i,ps,txs):null;
    const tx=p&&txs.v?txs.v.find((x)=>x.id==='transfer:'+p.id):null;
    ${/* This invoice's entries: its accrual on receipt (source ap-accrual|<id>, any version), the payment's entries as the
       transactions register books them, and any entry that reverses one of these. */""}
    const ids=new Set(tx&&tx.booking?tx.booking.entry_ids:[]);
    const mine=es.v.filter((e)=>String(e.source_key||'').split('@')[0]==='ap-accrual|'+i.id||ids.has(e.entry_id));
    const have=new Set(mine.map((e)=>e.entry_id));
    for(const e of es.v)if(e.reverses!==null&&e.reverses!==undefined&&have.has(e.reverses)&&!have.has(e.entry_id)){mine.push(e);have.add(e.entry_id)}
    mine.sort((a,b)=>a.entry_id-b.entry_id);
    if(!mine.length)return waiting('booked',t('cs.eng.booked_h'),t('cs.eng.booked_wait'));
    const dr={},cr={};for(const e of mine)for(const l of e.lines||[]){dr[l.currency]=(dr[l.currency]||0)+(Number(l.debit_cents)||0);cr[l.currency]=(cr[l.currency]||0)+(Number(l.credit_cents)||0)}
    const even=Object.keys({...dr,...cr}).every((c)=>(dr[c]||0)===(cr[c]||0));
    const tb=el('tbody','');
    for(const e of mine){const h=el('td','','#'+e.entry_id+' · '+day(e.posting_date)+' · '+data('journal',e.description||''));h.colSpan=3;tb.append(el('tr','en',[h]));
      for(const l of e.lines||[])tb.append(el('tr','ln',[el('td','',l.account+(ACCT[l.account]?' '+ACCT[l.account]:'')+(l.vat_code?' · '+vatWord(l.vat_code):'')),el('td','r',l.debit_cents?mc(l.currency,l.debit_cents):''),el('td','r',l.credit_cents?mc(l.currency,l.credit_cents):'')]))}
    const tbl=el('table','table',[el('thead','',[el('tr','',[el('th','',t('cs.eng.account')),el('th','r',t('cs.debit')),el('th','r',t('cs.credit'))])]),tb]);
    ${/* The head of the ledger chain: the newest entry's own hash, as the read model holds it (a session may not ask /v1/sync/state). */""}
    const head=es.v[es.v.length-1];
    return block('booked',even?'circle-check':'triangle-alert',t('cs.eng.booked_h'),even?t('cs.eng.booked_line',{n:mine.length}):t('cs.eng.booked_uneven',{n:mine.length}),
      [el('details','',[el('summary','',t('cs.eng.booked_fold')),el('div','scroll',tbl),head?dl([[t('cs.eng.chain_head',{n:head.entry_id}),head.entry_hash,'mono']]):null])])}
  function archived(i,vs){
    if(vs.e)return block('archived wait','clock',t('cs.eng.archived_h'),'',[failed(vs.e)]);
    const fs=filesOf(i,vs.v.files||[]);
    const arch=el('a','arch',t('cs.eng.open_archive'));arch.href='#/archive';
    if(!fs.length)return block('archived wait','clock',t('cs.eng.archived_h'),'',[el('p','wt',t('cs.eng.archived_wait')),arch]);
    const list=el('ul','files');const viewer=el('div','pages');const open=vaultOpener(viewer,list);
    for(const f of fs)list.append(fileItem(f,open));
    const b=block('archived','circle-check',t('cs.eng.archived_h'),t('cs.eng.archived_line',{n:fs.length}),
      [list,viewer,el('details','',[el('summary','',t('cs.eng.archived_fold')),dl(fs.map((f)=>[fileName(f.path),f.sha256,'mono']))])]);
    b.firstChild.append(arch);return b}
  ${/* One read at a time; one more if asked meanwhile. */""}
  let busy=null,more=false,inv=i0,seen='';
  async function load(){
    const [bank,ps,txs,es,vs]=await Promise.all([awxView(true).then((v)=>bankOf(v,inv.id)),get(everyPage('/v1/payments')),get(everyPage('/v1/transactions?rail=airwallex_transfer')),get(everyPage('/v1/ledger/entries')),get(api('/v1/engine/vault'))]);
    if(seen&&!box.isConnected)return;
    ${/* Drawn again only when an answer changed, so an open fold or file stays open while the engine carries on. */""}
    const sig=JSON.stringify([inv.status,inv.invoice_no,inv.vendor,inv.doc_sha256,bank,ps,txs,es,vs]);if(sig===seen)return;seen=sig;
    box.replaceChildren(el('h2','',t('cs.eng.proof_h')),paid(inv,ps,txs,bank),booked(inv,ps,txs,es),archived(inv,vs))}
  box.refresh=(j)=>{if(j)inv=j;if(busy){more=true;return busy}
    busy=(async()=>{try{do{more=false;await load()}while(more)}catch(e){if(!(e instanceof Expired))box.append(note(e.message,'bad'))}finally{busy=null}})();return busy};
  box.refresh();
  return box}

${/* --- The payment card (engine only): pay, set up the approval passkey on this device, approve the exact terms ------------
   What a passkey made or signed, as @simplewebauthn/server reads it (src/approve/client.ts serializeRegistration and
   serializeAssertion, in this page's form).
   The PRF output (hybrid post-quantum approval, ./pqHybridUi.ts) never leaves the page: noPrfResults keeps only prf.enabled. */""}
const credOf=(c,response)=>({id:c.id,rawId:b64u(c.rawId),type:c.type,response,clientExtensionResults:noPrfResults(c.getClientExtensionResults()),...(c.authenticatorAttachment?{authenticatorAttachment:c.authenticatorAttachment}:{})});
const registrationOf=(c)=>{const r=c.response;return credOf(c,{clientDataJSON:b64u(r.clientDataJSON),attestationObject:b64u(r.attestationObject),transports:typeof r.getTransports==='function'?r.getTransports():[]})};
const signedOf=(c)=>{const r=c.response;return credOf(c,{clientDataJSON:b64u(r.clientDataJSON),authenticatorData:b64u(r.authenticatorData),signature:b64u(r.signature),...(r.userHandle?{userHandle:b64u(r.userHandle)}:{})})};
${/* A passkey over the challenge the server made for one act (a call-back said, a bill's call recorded), with the keys it allows. */""}
const passkeyFor=(st)=>navigator.credentials.get({publicKey:{challenge:fromB64u(st.challenge),rpId:CFG.rpId,allowCredentials:(st.allow||[]).map((id)=>({type:'public-key',id:fromB64u(id)})),userVerification:'required',timeout:120000}});
${/* The approval passkey of the signed-in person, made on this device for the engine's enrolment window; the engine checks it.
   While another approval key is active (review finding 2), the new one counts only when an active approval key signs
   for it (the engine names the challenge), or else when a second owner confirms it with their own passkey; it then waits
   its cooling-off before it approves. Answers the engine's { how, cooling_until }.
   The algorithms in order of preference: ML-DSA-87, -65, -44 (post-quantum, RFC 9964; the highest level first) first, then ES256 and RS256; a
   device skips any it does not support, so today's pick ES256 (src/passkey/mlDsa.ts PASSKEY_ALGORITHMS). */""}
async function approvalPasskey(add){
  ${/* Looking around with the pilot key: the one passkey is made first, and it signs payments too (./firstKey.ts). Then no second one is asked of this device, which would refuse it, and what is said under the card is that key's own. */""}
  if(S.via==='starter'){await stepUp();const k=!add&&(await engineStatus()||{}).my_passkey;if(k)return {cooling_until:k.cooling_until,cooling_note:k.cooling_note}}
  const s=await engineCall('/v1/engine/passkey/start',add?{method:'POST',body:{add:true}}:{method:'POST'});
  ${/* SPC (cloud/src/consoleSpc.ts): where the browser can confirm payments itself, a passkey it can use for that; with the
     PRF extension (./pqHybridUi.ts), so the key can hold its post-quantum leg. */""}
  const made=await spcCreate({rp:{id:s.rp.id,name:s.rp.name},user:{id:new TextEncoder().encode(s.user.id),name:s.user.name,displayName:s.user.displayName},challenge:fromB64u(s.challenge),
    pubKeyCredParams:[{type:'public-key',alg:-50},{type:'public-key',alg:-49},{type:'public-key',alg:-48},{type:'public-key',alg:-7},{type:'public-key',alg:-257}],excludeCredentials:(s.exclude||[]).map((id)=>({type:'public-key',id:fromB64u(id)})),
    authenticatorSelection:{userVerification:'required',residentKey:'discouraged'},attestation:'none',timeout:120000,extensions:pqExt()})
    .catch((e)=>{throw e&&e.name==='InvalidStateError'?new Error(t('cs.eng.key_here')):e});
  const body={code:s.code,credential:registrationOf(made)};
  let r;
  try{r=await engineCall('/v1/engine/passkey/finish',{method:'POST',body})}
  catch(e){
    if(!e||e.code!=='endorsement_required'||!e.body||!e.body.endorse)throw e;
    const en=e.body.endorse;
    ${/* While a CFO's key approves, only a CFO's own key confirms this one (./keyVouch.ts): no owner is asked then. */""}
    const cfoKey=en.needs==='cfo_key';
    ${/* No key to sign with: the CFO's new key itself still waits. An empty list would let the browser offer any passkey. */""}
    if(cfoKey&&!(en.keys||[]).length)throw new Error(t('cs.eng.cfo_key_waits'));
    ${/* First an active approval key (this person's old one, or another approver's, on this or a nearby device). */""}
    let c=null;
    if(confirm(cfoKey?t('cs.eng.cfo_key_q'):t('cs.eng.endorse_q'))){try{c=await navigator.credentials.get({publicKey:{challenge:fromB64u(en.challenge),rpId:CFG.rpId,allowCredentials:(en.keys||[]).map((id)=>({type:'public-key',id:fromB64u(id)})),userVerification:'required',timeout:120000}})}catch(x){c=null}}
    ${/* A key that may not vouch (a synced one, where device-bound keys are required): why, and the second owner, in this step. */""}
    let why='';
    if(c)try{r=await engineCall('/v1/engine/passkey/finish',{method:'POST',body:Object.assign({},body,{endorsement:signedOf(c)})})}
    catch(x){if(!x||x.code!=='endorsement_refused')throw x;why=x.message+'\n\n'}
    if(!r&&cfoKey)throw new Error(why+t('cs.eng.cfo_key_needed'));
    if(!r){
      ${/* Else a second owner signs in-place with their own Purser passkey. */""}
      if(!confirm(why+t('cs.eng.cosign_q')))throw new Error(t('cs.eng.endorse_needed'));
      const o=await navigator.credentials.get({publicKey:{challenge:fromB64u(en.challenge),rpId:CFG.rpId,userVerification:'required',timeout:120000}});
      r=await engineCall('/v1/engine/passkey/finish',{method:'POST',body:Object.assign({},body,{cosign:{credential_id:b64u(o.rawId),assertion:assertionOf(o)}})})
        .catch((x)=>{throw x&&(x.code==='endorsement_refused'||x.status===403)?new Error(t('cs.eng.endorse_needed')):x});
    }
  }
  engineStale();
  ${/* Hybrid by default (./pqHybridUi.ts): a key whose passkey reports a PRF gets its ML-DSA-87 key now (one more Face ID);
     one without stays classical (no post-quantum leg), labelled, and is offered the upgrade when its PRF next shows. */""}
  const pq=r&&r.credential_id?await pqAfterCreate(r.credential_id,made):{kind:'classical'};
  return Object.assign({},r||{},{pq})}
// What the person is told once their new approval key is in: at once, or after its cooling-off (a /try test company: none, labelled).
const keyNote=(r)=>el('div','',[r&&r.cooling_until?note(t('cs.eng.cooling',{when:stamp(r.cooling_until)}),'warn'):r&&r.cooling_note?note(r.cooling_note,'warn'):note(t('cs.eng.set_up'),'ok'),
  ${/* A key without the second signature is said under "About this signature" (./consoleSignCard.ts). */""}
  r&&r.pq&&r.pq.kind==='hybrid'?note(t('cs.pq.made_hybrid'),'ok'):null,pqOffer()].filter(Boolean));
${/* The engine's own view of the invoice (o.inv, from GET /v1/engine/invoices) decides what the card offers; o.write: an owner;
   o.moved(): the read model is read again. Nothing shows as done before its answer is in: the one button is off and says
   it is working while a request or a passkey prompt is open; a cancelled prompt leaves the card as it was. */""}
function payCard(o){
  const i=o.inv;let eng=o.eng,made=false;// made: the passkey was made on this card, so signing is step 2
  ${/* The approver's own key (GET /v1/engine my_passkey), not whoever set one up first: each approver signs with their own. */""}
  const myKey=()=>eng&&(eng.my_passkey||null);
  ${/* A paid or rejected invoice has nothing to act on here. */""}
  if(['paid','paid_elsewhere','rejected'].includes(i.status)||ownSays(i))return null;
  const box=el('section','card panel pay');box.id='pay';
  const said=el('div','xs');said.setAttribute('role','status');
  ${/* The payment's seal (cloud/src/consolePayment.ts), driven by where the signature stands; null when there is nothing to sign. */""}
  let seal=null;const sealOf=(p)=>{if(!seal||seal.dataset.sha!==p.terms_sha256){seal=paySeal(p.terms_sha256,o.approve&&p.status==='PENDING_APPROVAL'?payKeys(eng,p.pq_large,p.practice_now):null);seal.dataset.sha=p.terms_sha256;seal.to(sealStateOf(p,myIds()))}
    const by=p.cosigned_by||[];seal.so(by.length>0,by.some((k)=>myIds().includes(k)));return seal};
  const myIds=()=>((eng&&eng.my_passkeys)||[]).map((k)=>k.credential_id);
  ${/* A payment on the bank's statement that may be this bill (./consoleOwnBank.ts): before any button. While it waits for a signature the terms say it. */""}
  o.strays=obStrays().fill(i.unmatched_lines);
  ${/* It may be the same bill as another one of its supplier (./sameBill.ts): before any button too, also while it waits for its signature. */""}
  const dbl=()=>o.double&&o.double();
  let head=t('cs.eng.pay_h'),supplies=false;const draw=(kids,tools)=>box.replaceChildren(tools?el('div','ev-head',[el('h2','',head),tools]):el('h2','',head),o.strays,...[o.two&&o.two(),...kids].filter(Boolean));
  ${/* A payment from the company's own bank (./consoleOwnBank.ts): the same card and signature; its bank is a file, and what became of it stands first. */""}
  const own=(p)=>p.kind===OB_KIND,bankLine=(p)=>own(p)?obHow():awxBankNote(i.id),fileOf=(p)=>own(p)&&p.status==='EXECUTED'?obFile(o,p):null;
  ${/* The Face ID window was closed: that nothing was paid, in one line; what may help is one tap away. In view, wherever the page stood. */""}
  const notSigned=()=>{const k=myKey(),n=el('div','',[note(t('cs.eng.not_signed'),'bad'),el('details','',[el('summary','',t('cs.eng.help_q')),el('p','',t('cs.eng.help')+(k?' '+t('cs.eng.other_device',{name:k.label}):''))])]);setTimeout(()=>n.scrollIntoView({block:'center'}),0);return n};
  ${/* Asked for: the card shows what is to be signed, with the keys as they are now (the press may have made the first one). */""}
  const filed=async(p)=>{eng=await engineStatus()||eng;head=t('cs.eng.pay_h');box.classList.remove('next');proposal(p)};
  const act=(b,run)=>{const kids=[...b.childNodes];b.onclick=async()=>{if(b.disabled)return;b.disabled=true;b.textContent=t('cs.eng.working');said.replaceChildren();
    try{await run()}catch(e){if(!(e instanceof Expired))said.replaceChildren(e&&(e.name==='NotAllowedError'||e.name==='AbortError')?notSigned():answerLost(e)?note(t('cs.eng.no_answer'),'warn'):note(e.message,'bad'))}
    finally{if(b.isConnected){b.disabled=false;b.replaceChildren(...kids)}}}};
  ${/* The terms as the engine gives them (the phone page's facts): the first four in view and the rest in a fold, as the
     phone page shows first and details; the stand-in bank beside them; the fingerprint (hash and request id) last. */""}
  const factsDl=(fs)=>{const d=dl(fs);d.classList.add('facts');return d};
  const terms=(p)=>{const f=factsIn(p),fs=f.facts||[];return [p.read_by_ai?aiLine(t('av.ai')):null,p.one_browser?note(pmw('one_browser'),'warn'):null,...warningsOf(p).filter((w)=>!(dbl()&&dbl().says[NL?'nl':'en']===w)).map((w)=>note(w,'warn')),p.second_key?note(keyWords(p,myIds()),'warn'):null,...(f.batch_card?[batchView(p)]:[factsDl(fs.slice(0,4)),
    fs.length>4?el('details','',[el('summary','',t('cs.eng.more_terms',{n:fs.length-4})),factsDl(fs.slice(4))]):null])]};
  const print=(p)=>el('details','',[el('summary','',t('cs.eng.terms_fold')),dl([[t('cs.eng.terms_hash'),p.terms_sha256,'mono'],[t('cs.eng.proposal_id'),p.id,'mono']])]);
  ${/* Decided already, and not on its way by itself: told, held or stopped (cloud/src/consoleHeld.ts). A line of a signed batch shows its batch. */""}
  const admin=()=>((ME&&ME.scopes)||[]).includes('admin');
  const decided=(q,batch)=>({draw,said,foot:()=>[bankLine(q)],file:fileOf,approve:o.approve,admin:admin(),batch,above:!batch,moved:o.moved});
  const cancelBtn=(p)=>decidedParts(p,decided(p)).cancel();
  const signedBefore=async(p)=>{const q=p.batch?(await engineCall('/v1/engine/proposals/'+encodeURIComponent(p.batch))).proposal:p,ran=q.status!=='APPROVED';
    ${/* A batch that ran and left this line unpaid: the line stands alone, is not run again by itself, and is cancelled here. */""}
    return ran?{q:p,held:decidedCard(p,eng,decided(p))}:{q,held:decidedCard(q,eng,decided(q,!!p.batch))}};
  ${/* The engine says it (src/policy/practiceNow.ts): this one goes out at once, so no word here about a wait it does not have. */""}
  const noChannel=(p)=>p.practice_now?note(t('cs.eng.practice_now'),'info'):WAITS_KINDS.includes(p.kind)&&((eng&&eng.cancel_window)||{}).minutes>0&&eng.alert_channels===0?el('p','note-info',[t('cs.eng.no_channel')+' ',channelLink()]):null;
  ${/* An earlier payment of the same invoice (./billState.ts): out, not known, or ''. From the invoice's own list, and from the engine's routes. */""}
  const earlier=(p)=>{if(p&&MOVES_NOTHING.includes(p.kind))return '';const xs=[earlierIn(o.unsettled&&o.unsettled(),p&&p.id),earlierOn(p)];return xs.includes('out')?'out':xs.find(Boolean)||''};
  function proposal(p){
    o.strays.hidden=['PENDING_APPROVAL','APPROVED'].includes(p.status);
    if(p.status==='APPROVED'&&p.kind!=='policy_change'){draw([...terms(p),said,bankLine(p),print(p)]);
      signedBefore(p).then(({q,held})=>{if(held||!o.approve)return;const w=windowFor(eng,q.id);draw([w?goesNote(eng,w.not_before,goesAt(q,w.not_before)):null,...terms(p),decidedParts(q,decided(q)).cancel(),said,bankLine(p),print(p)])},(e)=>{if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))});return}
    ${/* In a batch that waits: signed or cancelled as that batch, never here on its own (./batchStep.ts). */""}
    if(p.status==='PENDING_APPROVAL'&&p.in_batch){draw([...terms(p),...inBatch(p,{approve:o.approve,act,moved:o.moved}),said,bankLine(p),print(p)]);return}
    ${/* Who approves (docs/security/roles.md): the CFO; an owner only in a company with no CFO, and then the card says so. */""}
    if(!o.approve||p.status!=='PENDING_APPROVAL'){draw([p.status==='PENDING_APPROVAL'?sealOf(p):null,fileOf(p),...terms(p),p.status==='PENDING_APPROVAL'?cfoWait()||note(t('cs.eng.cfo_approves')):null,p.status==='PENDING_APPROVAL'&&o.owner?el('p','fine',[t('cs.eng.cfo_away')+' ',(()=>{const a=el('a','',t('cs.eng.cfo_add'));a.href='#/settings?at=people';return a})()]):null,bankLine(p),print(p)]);return}
    if(!hasPasskeys()){draw([...terms(p),note(t('cs.no_passkeys'),'bad'),bankLine(p),print(p)]);return}
    ${/* What this page cannot show (no amount, no payee, a line of a batch) it does not ask anyone to sign (./batchCard.ts). */""}
    const unseen=noSign(p);if(unseen){draw([...terms(p),note(unseen,'bad'),bankLine(p),print(p)]);return}
    const mine=myKey();
    ${/* A high-risk payment (src/policy/secondKey.ts) whose Face ID is in, and is this person's: their security key is next. */""}
    const keyNext=keyStep(p,myIds())==='mine';
    const b=mine?(keyNext?btn(t('cs.eng.touch_key'),'sign','key-round'):btn(t('cs.eng.approve'),'sign','scan-face')):btn(t('cs.eng.setup'),'sign','key-round');
    if(mine)act(b,async()=>{const z=sealOf(p),was=z.dataset.state;z.to('signing');
      ${/* Only a prompt or a request that failed before anything was stored leaves it signing: then it stands as it stood. */""}
      try{await approve(p,say)}finally{if(z.dataset.state==='signing')z.to(was)}});
    else act(b,async()=>{const r=await approvalPasskey();eng=await engineStatus();made=true;proposal(p);said.replaceChildren(keyNote(r));const n=box.querySelector('.acts .btn');if(n)n.focus()});
    ${/* Whatever a signer should know first stands above the button: what Purser warns about, a key that still cools off, the
       terms and the fold with the rest of them. What only explains is in one fold after it (./consoleSignCard.ts).
       Held as a possible copy (./consoleHolds.ts): the engine takes no signature on it (409 copy_held), so nobody is asked.
       The same for a bill its supplier collects itself (409 supplier_collects), and for an account that is not the one on file now (409 account_differs). */""}
    const twin=!!(p.copy_held||(i.same_invoice&&i.same_invoice.held)),held=twin||!!p.supplier_collects||!!p.account_differs;if(held)b.disabled=true;
    ${/* It takes two people and only one can sign here: said before the signature, with the way to the second one (27 Dec 2026: a pilot signed, and stood still). */""}
    const one=eng&&eng.continuity&&eng.continuity.checks&&eng.continuity.checks.two_approvers===false&&p.needs_two,lone=()=>{if(!one)return null;const a=el('a','btn',[ic('users'),pmw('two_add')]);a.href='#/settings?at=people';a.id='two-add';return el('div','two-lone',[note(pmw('two_lone'),'warn'),el('div','acts',[a])])};
    ${/* This person signed already and a second one signs next (four eyes): nothing more to press here. */""}
    if(sealStateOf(p,myIds())==='cosigned'){draw([sealOf(p),lone(),...terms(p),said,bankLine(p),print(p)]);return}
    ${/* Signing it could pay the invoice twice: nothing to press. */""}
    const was=earlier(p);if(was==='out'){draw([...terms(p),earlierNote(p,was),said,bankLine(p),print(p)]);return}
    ${/* The supplier's account on file beside the payee, each payment of a batch its own; what a voice says of it all is in signSay (./everyone.ts). */""}
    const shown=terms(p),at=shown.filter(Boolean).flatMap((n)=>[...n.querySelectorAll('.bt-line')]),payee=shown.filter((n)=>n&&n.matches('dl.facts')).map((n)=>n.querySelectorAll('dd')[1])[0];
    const say=mine?signSay(signTerms(p),b,{due:i.due_date,again:()=>signTerms(p),frees:mayFree,apart:true,slots:fileSlots(at.length?at:payee&&/\u2026[0-9A-Z]{1,4}/.test(payee.textContent)?[payee]:[])}):null;
    const needs=el('div',''),two=(n)=>el('p','sg-two',[el('b','',t('cs.eng.sign_step',{n})),' '+(n===1?t('cs.eng.step1'):t('cs.eng.step2'))]);
    draw([sealOf(p),lone(),twin?note(pmw('twin_btn'),'warn'):null,p.supplier_collects?note(pmw('debit'),'warn'):null,p.account_differs?note(t('av.account_differs'),'warn'):null,mine&&mine.cooling_until?note(t('cs.eng.cooling',{when:stamp(mine.cooling_until)}),'warn'):null,...shown,noChannel(p),needs,p.spc&&mine&&!keyNext?el('p','sub',t('cs.spc.check')):null,
      say,earlierNote(p,was),mine?made?two(2):null:two(1),el('div','acts',[b]),mine?otherWay():null,said,bankLine(p),signFold({p,key:mine,owner:o.ownerApproves,link:mine&&!held?trustedLink(p):null,spc:mine&&!keyNext?spcLine(p,myAllow(eng,mine),needs):null}),held?null:signBar(p,b,!!mine)],say&&say.tools)}
  ${/* The dedicated approval screen (cloud/src/approveView.ts): the same approval on a page with nothing else on it, which
     hashes the exact terms itself and shows the amount, the payee and every signed field first. */""}
  function trustedLink(p){const a=el('a','btn',[ic('shield-check'),t('cs.eng.trusted_open')]);a.href='/approve/'+encodeURIComponent(p.id);a.id='open-approve-view';return a}
  async function approve(p,say){
    let c;
    ${/* Face ID first; on a high-risk payment whose Face ID is in, the person's security key (USB or NFC) signs the same terms. */""}
    const keyNext=keyStep(p,myIds())==='mine';
    const mine=myKey();
    if(keyNext&&!keyIds(p,eng).length){engineStale();eng=await engineStatus()}
    const allow=keyNext?keyIds(p,eng).map((id)=>({type:'public-key',id:fromB64u(id)})):myAllow(eng,mine);
    if(keyNext&&!allow.length)throw new Error(t('cs.sec.no_key'));
    ${/* Changed or cancelled while this page stood open (./consoleSignCard.ts): the card says how it is now, and only a new press signs. */""}
    ${/* The three reads before Face ID go beside each other (28 Dec 2026), all of them after the press; what they say counts in the same order as before, and no prompt opens until each has answered. */""}
    const seen=say.again(),wraps=pqWraps();for(const x of [seen,wraps])x.catch(()=>{});
    const other=await timingChanged(p,async()=>(await engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id))).proposal);
    if(other){engineStale();eng=await engineStatus().catch(()=>eng);proposal(other);if(!said.isConnected)box.append(said);said.replaceChildren(note(changedWords(p,other,eng),'warn'));if(movedOn(p,other))await o.moved();return}
    ${/* The account on file is read again too: what the page showed of it may no longer be so (./everyone.ts signSay). */""}
    const moved=await seen;if(moved){said.replaceChildren(note(moved,'warn'));return}
    ${/* SPC (cloud/src/consoleSpc.ts) and the post-quantum leg (./pqHybridUi.ts) exclude each other: SPC's payment dialog
       returns no PRF output, which the worker leg needs. A key with a worker leg signs through WebAuthn with PRF; SPC
       stays for keys without one; the security key as before. */""}
    await wraps;
    const legged=!keyNext&&allow.some((a)=>!!pqLegOf(b64u(a.id)));
    c=await approvalCredential(p,allow,keyNext||legged,pqExt());
    ${/* A hybrid key's ML-DSA leg, from the same ceremony (./pqHybridUi.ts); a classical key's body is as before. */""}
    const body=await approvalBody(c,p);
    ${/* An answer that did not arrive, or a second tap's "already": the proposal is read again (a few times, bounded) and the
       card says where the payment stands, calmly; never the browser's "Failed to fetch" (cloud/src/approvalAnswer.ts). */""}
    const x=await sendApproval({send:()=>engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id)+'/approve',{method:'POST',body}),
      read:async()=>(await engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id))).proposal,wait:(ms)=>new Promise((ok)=>setTimeout(ok,ms)),quiet:(e)=>e instanceof Expired,
      checking:(why)=>said.replaceChildren(note(why==='lost'?t('cs.eng.lost_check'):t('cs.eng.already_check'),'info'))});
    const z=sealOf(p),st=sealAfter(x,p,myIds());if(st!=='signed')z.to(st,x.answer&&x.answer.terms_sha256);
    if(!x.answer&&['cosigned','key'].includes(st)){said.replaceChildren();proposal(x.proposal);return}
    if(!x.answer){const w=whereWords(x,t);said.replaceChildren();if(!w.settled){said.replaceChildren(note(w.text,w.tone));return}
      draw([note(w.text,w.tone),['approved','executing','paid','failed'].includes(x.state)?el('details','',[el('summary','',t('cs.eng.approved_terms')),...terms(p),print(p)]):print(p),said]);await o.moved();if(x.state==='paid')scrollTo({top:0});return}
    const r=x.answer;
    ${/* One key of a high-risk payment: the page says why and asks for the other one. */""}
    if(r.status==='second_key'){const q=await engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id));sealOf(q.proposal).to(sealStateOf(q.proposal,myIds()));proposal(q.proposal);said.replaceChildren(note(r.message,'warn'));return}
    ${/* The first of two people: their signature is stored, and the card says who is next, not that it was refused. */""}
    if(st==='cosigned'){proposal(Object.assign({},p,{cosigned_by:(p.cosigned_by||[]).concat(mine.credential_id)}));said.replaceChildren(note(r.message,'info'));return}
    ${/* The engine's own words, for a refusal as for an approval. */""}
    if(r.status!=='approved'){said.replaceChildren(note(r.code==='pq_key_missing'?t('cs.pq.lost_here'):r.message,'bad'));return}
    ${/* Which signatures the seal draws is the engine's to say: the post-quantum rings only when that leg is bound to this payment. */""}
    engineStale();const [nt,now]=await Promise.all([engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id)).then((q)=>q.proposal&&q.proposal.signed_note,(e)=>{if(e instanceof Expired)throw e;return null}),engineStatus()]);
    sealOf(p).to('signed',null,noteSigs(nt));eng=now;
    if(r.cooldown_until&&decidedCard(Object.assign({},p,{status:'APPROVED'}),eng,decided(p))){await o.moved();return}
    o.strays.hidden=false;
    if(r.cooldown_until){draw([goesNote(eng,r.cooldown_until,goesAt(p,r.cooldown_until,true),'warn'),cancelBtn(p),el('details','',[el('summary','',t('cs.eng.approved_terms')),...terms(p),print(p)]),said]);await o.moved();return}
    ${/* The answer is to this person's own passkey: it says so, and the key's id and the engine's own words are in the fold. */""}
    const s=r.settled||{};
    draw([sealOf(p),note(t('cs.eng.you_signed',{when:stamp(new Date().toISOString())}),'ok'),s.error?note(plainly(s.error)+' '+t('cs.eng.approval_stays'),'warn'):null,s.transfer_status==='FILED'?fileOf({...p,status:'EXECUTED'}):null,pqOffer(),el('details','',[el('summary','',t('cs.eng.approved_terms')),...terms(p),print(p),el('p','fine',r.message)]),said]);
    await o.moved();${/* The answer stands at the top of the page, whatever the payment was; a file for the bank is still to be taken from this card. */""}
    if(s.error||s.transfer_status==='FILED'||p.kind==='payee_add'&&!supplies)return;if(p.kind==='payee_add')await paysNext();else scrollTo({top:0})}
  ${/* The card's own button for these terms, as soon as it may be pressed (what is on file is read first); a passkey to sign with is
     made on the way when there is none. Anything in between, a prompt turned down or a word to read, leaves the card as it stands. */""}
  async function signOn(p){if(p.needs_two||p.read_first)return;for(let n=0;n<2;n++){let b=null;for(let k=0;k<60;k++){b=box.querySelector('.acts .btn.sign');if(!b||!b.isConnected)return;if(!b.disabled)break;await new Promise((ok)=>setTimeout(ok,100))}
    if(!b||b.disabled||said.querySelector('.note-bad,.note-warn'))return;const had=!!myKey();await b.onclick();if(had||!myKey())return}}
  ${/* The supplier is on file: the same card goes on with the invoice it was for. With a test account its payment is put on the card at
     once, to be read and signed: nothing of it is paid by that. Any other, and one that Purser may pay alone, is the page's own next step. */""}
  async function paysNext(on){const x=await api('/v1/engine/invoices').then((r)=>(r.items||[]).find((y)=>y.id===i.id));if(!x||!x.payable||x.status!=='ready'||!box.isConnected)return;engineStale();eng=await engineStatus();
    if(!(i.new_supplier&&i.new_supplier.test_account)||askWhy(x,eng&&eng.practice_limit).alone)return route();
    const r=await engineCall('/v1/engine/invoices/'+encodeURIComponent(i.id)+'/pay',{method:'POST'});said.replaceChildren();proposal(r.proposal);box.insertBefore(note(aw('sup_done'),'ok'),box.children[1]);await engineCall('/v1/engine/sync',{method:'POST'}).catch(()=>null);await o.moved();${/* From its first line: what is signed is read before the button. */""}box.tabIndex=-1;box.focus({preventScroll:true});box.scrollIntoView({block:'start'});if(on&&o.approve)await signOn(r.proposal)}
  if(i.status==='waiting_cfo'&&i.proposal)proposal(i.proposal);
  else if(i.payable&&earlier(null)==='out')draw([earlierNote(null,'out'),said]);
  else if(i.payable&&inSandbox(ME)&&ME.sandbox.max_cents&&i.currency==='EUR'&&toCents(i.total)>ME.sandbox.max_cents)draw([note(pmw('over_cap',{max:mc('EUR',ME.sandbox.max_cents)}),'info'),said]);
  else if(i.payable){
    const asks=(pl)=>askWhy({...i,double:dbl()},pl),why=asks(eng&&eng.practice_limit),b=o.write?btn(why.alone?pmw('n_pay'):o.approve?t('cs.eng.pay'):pmw('n_send'),'primary',why.alone?null:'scan-face'):null;box.classList.add('next');head=pmw(why.alone?'n_alone_h':'n_h');
    ${/* Filed: the proposal shows; the engine then feeds the read model, so the head says what the engine says.
       The limit may have been switched on or off since this was drawn: a button that asks to sign never pays, and
       the other way round. The page is drawn again then; with no answer nothing is asked. */""}
    ${/* With the pilot key alone nothing is sent before there is a passkey: its window opens on the press itself, not after two answers. */""}
    if(b)act(b,async()=>{if(S.via==='starter')await stepUp();engineStale();const now=await engineStatus();if(!now)throw new Error(t('cs.no_answer'));if(asks(now.practice_limit).alone!==why.alone){await route();return}
      ${/* Pressed: said by a button that says Purser pays; one that asks for a signature never does (src/ap/pay.ts `pressed`). */""}
      const r=await engineCall('/v1/engine/invoices/'+encodeURIComponent(i.id)+'/pay',why.alone?{method:'POST',body:{pressed:true}}:{method:'POST'});await filed(r.proposal);await engineCall('/v1/engine/sync',{method:'POST'});await o.moved()});
    ${/* Or as a file for the company's own bank: the same request with from, the same card after it. */""}
    const other=o.write?obOffer(i,act,async()=>{const r=await engineCall('/v1/engine/invoices/'+encodeURIComponent(i.id)+'/pay',{method:'POST',body:{from:'own_bank'}});await filed(r.proposal);await engineCall('/v1/engine/sync',{method:'POST'});await o.moved()}):null;
    draw([el('p','lead',why.why+(why.alone?'':' '+t('cs.eng.ready'))),earlier(null)&&(b||other)?note(bcw().pay_unknown,'warn'):null,b?el('div','acts',[b]):why.alone?null:el('p','note-info',o.approve?t('cs.eng.sent_to_you'):t('cs.eng.owner_sends')),other,said])}
  ${/* Not ready: the checks further down say why (the pay route's 409 is never asked just to learn it); where the reason is
     not a check, the rule the engine's payable comes from (src/ap/detail.ts actionsFor) says it. */""}
  else{const why=i.status==='needs_vendor'?t('action.needs_vendor'):i.status==='ready'?t('action.currency_not_paid',{currency:i.currency||''}):'';
    ${/* A new supplier (14 Nov): the owner's check, the payee's bank through Airwallex, then the CFO's passkey (cloud/src/awxActUi.ts).
       A request that waits already is the card, for whoever signs next. on: go on to the passkey on this same press: the card's own
       button is pressed, once it is awake, so what it reads and shows before a signature is the same. */""}
    const N=i.new_supplier,lone=!!(eng&&eng.continuity&&eng.continuity.checks&&eng.continuity.checks.two_approvers===false);
    const sup=o.write&&i.status==='needs_vendor'?awxSupplier(i,async(p,checked,on)=>{await filed(p);if(checked)box.insertBefore(checked,box.children[1]);if(on&&o.approve)await signOn(p)},{lone,signs:!!o.approve,pay:()=>paysNext(true)}):null;
    if(N&&N.proposal){supplies=true;proposal(N.proposal);return box}
    if(sup&&newSup(i)){supplies=true;head=aw('sup_h');box.classList.add('next');box.told=()=>{box.dataset.idle='false'};box.told();draw([sup]);return box}supplies=!!sup;
    ${/* Money that came back is the thread's to know (./consoleTrace.ts); told() says it again once the thread was read. */""}
    const lead=el('p','lead','');box.told=()=>{const th=threadOfHead(i,i.proposal||null,false),back=!!th&&th.steps[3]==='back';box.dataset.idle=String(!sup&&!why&&!back);if(back)box.hidden=false;lead.textContent=back?pmw('card_back'):why?t('cs.eng.not_yet_why',{why}):t('cs.eng.not_yet')};box.told();draw([lead,sup])}
  return box}
${/* The supplier's PDF is drawn in a sandboxed frame with an opaque origin (red team round 5): pdf.js parses it there, in
   a worker, under its own policy and time limit; the frame cannot reach this page, its session or the API. This page
   fetches the bytes (it holds the session) and hands them over; if the frame cannot draw them, the download stays.
   src: this origin's API path that answers the PDF (an invoice's document, a file of the archive); name: the frame's title. */""}
const PDF_MAX_BYTES=16*1024*1024;
async function drawPdf(src,box,name){
  ${/* The box's latest request only: a slow answer for a file opened earlier never replaces the one opened since. */""}
  const mine={};box._pdf=mine;
  try{
    const r=await api(src,{raw:true});
    const buf=await r.arrayBuffer();
    if(box._pdf!==mine)return;
    if(buf.byteLength>PDF_MAX_BYTES){box.replaceChildren(el('p','wait',t('cs.too_large')));return}
    const f=document.createElement('iframe');f.setAttribute('sandbox','allow-scripts');f.src='/pdfview';f.className='pdfframe';f.tabIndex=-1;f.title=name||t('cs.invoice_drawn');f.setAttribute('referrerpolicy','no-referrer');
    ${/* The frame gets the file once it is on screen: a browser stops the drawing of a frame nobody sees, and the frame
       gives up after 15 seconds, so a person who scrolled down later found "could not be drawn" (21 Dec 2026). Until it is
       drawn, and when it can't be, one short line stands here, never an empty box. Nothing in the drawing takes a key, so
       Tab goes past it: a stop there showed no focus. The box around it takes the keys that scroll, when it has to. */""}
    const wait=el('p','wait',t('drawing_document'));let ready=false,seen=false,sent=false;f.style.height='1px';
    const send=()=>{if(!ready||!seen||sent||!f.contentWindow)return;sent=true;f.contentWindow.postMessage({type:'pdf',data:buf},'*',[buf])};
    const onMsg=(ev)=>{if(!f.isConnected){window.removeEventListener('message',onMsg);return}if(ev.source!==f.contentWindow||ev.origin!=='null')return;const d=ev.data||{};
      if(d.type==='ready'){ready=true;send()}
      else if(d.type==='size'&&typeof d.h==='number'){wait.remove();f.style.height=Math.max(120,Math.min(20000,Math.round(d.h)))+'px';if(box.scrollHeight>box.clientHeight){box.tabIndex=0;box.setAttribute('role','group');box.setAttribute('aria-label',f.title)}}
      else if(d.type==='failed'){window.removeEventListener('message',onMsg);box.replaceChildren(el('p','wait',t('cs.not_drawn')))}};
    window.addEventListener('message',onMsg);
    if(typeof IntersectionObserver==='function'){const io=new IntersectionObserver((es)=>{if(es.some((x)=>x.isIntersecting)){io.disconnect();seen=true;send()}});io.observe(wait)}else seen=true;
    box.replaceChildren(wait,f);
  }catch(e){if(e instanceof Expired||box._pdf!==mine)return;box.replaceChildren(el('p','wait',t('cs.not_drawn')))}
}

${/* --- Transactions -------------------------------------------------------------------------------------------------- */""}
const RAILS=[['',t('cs.every_rail')],...['airwallex_transfer','airwallex_fx','airwallex_card','airwallex_airi','airwallex_receipt','metal','metal_clearing','bank_file'].map(k=>[k,t('tx.rail.'+k)])];
const RECS=[['',t('tx.every_state')],['matched',t('rec.matched')],['missing_booking',t('rec.missing_booking')],['missing_rail_record',t('cs.no_rail_record')],['amount_mismatch',t('cs.amounts_differ')]];
${/* What a payment is now, in one or two words. Money in that belongs to no invoice yet is never called matched: a person has to look. */""}
const TX_IN={review:['No invoice for this yet','Hoort nog bij geen factuur'],partial:['Part of the invoice','Deel van de factuur'],overpaid:['More than the invoice','Meer dan de factuur']};
function txState(r){
  const rec=r.reconciliation;if(r.moved&&rec!=='matched'&&rec!=='not_applicable')return ['look',tk('rec.'+rec,r.reconciliation_words||rec)];
  const how=r.flow==='in'&&TX_IN[String(r.status||'').toLowerCase()];if(how)return ['look',inLang(how)];
  if(r.moved&&r.flow==='in')return ['',inLang(['Received','Ontvangen'])];
  ${/* "declined by Airwallex: LIMIT_EXCEEDED": the word here, the rail's own code inside the row. */""}
  return [r.moved?'':'bad',cap(String(data('status',r.status_words||r.status)).split(':')[0])]}
function txRow(r,mark){const [tone,said]=txState(r);
  const amt=el('b','',[r.flow==='in'?'+':'\u2212',el('span','c',cur(r.currency)),gap(r.currency)+amount(r.amount)]);if(!r.moved)amt.classList.add('not');
  const words=[[t('status'),data('status',r.status_words||r.status)],[t('rail'),railSaid(r)],[t('tx.proof'),r.proof?el('code','',r.proof):t('tx.no_proof_short')],[t('books'),tk('rec.'+r.reconciliation,r.reconciliation_words||r.reconciliation)]];
  const inv=r.invoice&&r.invoice.ap_id?el('a','',tcw('inv')):null;if(inv){inv.href='#/invoices/'+encodeURIComponent(r.invoice.ap_id);words.push(['',inv])}
  const d=el('details','',[el('summary','',[av(r.counterparty||''),el('span','rw',[el('b','',r.counterparty?data('counterparty',r.counterparty):cw(r.flow==='in'?'payer_unknown':'payee_unknown')),el('span','',day(r.at)+(r.description?' · '+data('description',r.description):''))]),
    el('span','re',[amt,el('span',tone,tone==='look'?[ic('triangle-alert'),said]:said)]),ic('chevron-down')]),el('dl','',words.flatMap(([k,v])=>[el('dt','',k),el('dd','',v)]))]);
  if(mark)d.open=true;return el('li',mark?'tc-on':'',d)}`;
