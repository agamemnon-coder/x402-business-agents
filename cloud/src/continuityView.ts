// Settings, "If a passkey or a person is lost" (2 Dec 2026, approver continuity; docs/security/approver-continuity.md):
// the console's card for what GET /v1/engine already says (continuity, my_passkeys, passkeys), GET /v1/recovery and the
// routes that act on them. It adds no rule of its own:
//   - the continuity check's warnings in plain words (a deputy approver; a second passkey such as a security key kept
//     in the company safe); it warns, it never blocks;
//   - the signed-in approver's own approval keys, each shown, with "Add a second key" (POST /v1/engine/passkey/start
//     { add: true }, then the usual endorsement by an active key and the cooling-off) and "Remove" on a key past its
//     cooling-off while another such key stays (a lost phone), and "Stop this key" on one still in its cooling-off
//     (one they did not make), while they hold a key that approves;
//   - other people's keys in their cooling-off, with "Stop this key" (the veto), for an owner or an approver whose own key
//     is past its cooling-off; never one's own;
//   - a lost post-quantum key (26 Dec 2026): "I lost my post-quantum key" starts its 72 hours with the passkey; any owner or
//     the CFO can stop it, and after them its person makes the new one here;
//   - recoveries still in progress (waiting for their second platform admin, or issued and not redeemed), with Cancel.
// Each of those actions is a fresh passkey assertion: the API asks for it (step_up_required) and the page's api() asks
// for Face ID once, as for any sensitive setting. A refusal is shown word for word.
//
// One implementation serves the console and its test, as ./offboardingView.ts: CONTINUITY_VIEW_JS is plain script the
// console carries as it is, and test/console-continuity.test.ts runs continuityViewOf with stand-ins for el(), btn()
// and the actions. It builds elements only through el() and btn(), sets text as text, and reaches the network and the
// passkey only through the actions it is handed (the console's wiring below them, CONT_ACTS and continuityCard).

export const CONTINUITY_VIEW_JS = String.raw`
${/* --- Settings, If a passkey or a person is lost (approver continuity) -------------------------------------------------- */""}
${/* Who sees it: a person signed in with their passkey, in a company whose engine answers (not the demo company). */""}
function continuityShown(m,eng){return !!(m&&m.kind==='session'&&m.signed_in_with==='passkey'&&!m.demo&&eng&&eng.continuity)}
${/* The card's contents, or null. recs: GET /v1/recovery's items (empty for whoever may not see them). a: addKey() -> */""}
${/* {how,cooling_until}; revoke(id); cancelRecovery(id); quiet(e): an error the page already handled; reload(). f: stamp(iso). */""}
function continuityViewOf(m,eng,recs,t,el,btn,a,f){
  if(!continuityShown(m,eng))return null;
  const c=eng.continuity,me=m.user&&m.user.id,scopes=[].concat(m.scopes||[]);
  const say=(box,text,tone)=>{box.replaceChildren(el('p','note-'+(tone||'info'),text))};
  const fail=(box,e)=>{if(!a.quiet(e))say(box,(e&&e.message)||String(e),'bad')};
  const status=()=>{const d=el('div','');d.setAttribute('role','status');return d};
  const none=(c.approvers||[]).length>0&&c.approvers.every((x)=>!x.ready_keys&&!x.cooling_keys);
  const words=(w)=>none&&w.code==='no_approver'?t('cs.cont.w.first_key'):(w.key?t('cs.cont.unsafe',{key:w.key,model:w.model})+' ':'')+t('cs.cont.w.'+w.code,{name:w.name||'',until:w.until?f.stamp(w.until):''});
  const know=[el('p','',t('cs.cont.lede'))];
  const kids=[el('h2','',t('cs.cont.title')),
    ...(c.ready?[el('p','note-ok',t('cs.cont.ready'))]:(c.warnings||[]).filter((w)=>!(none&&w.code==='no_key')).map((w)=>el('p',none&&w.code==='no_approver'?'note-info':'note-warn',words(w))))];
  ${/* The signed-in approver's own keys. */""}
  const mayApprove=scopes.includes('approve');
  const mine=eng.my_passkeys||[];
  const ready=mine.filter((k)=>!k.cooling_until&&!k.model_stopped);
  ${/* Also for someone with a security key and no approval key (a lost phone): a lost security key is theirs to remove. */""}
  const second=eng.my_security_keys||[];
  if(mayApprove||second.length){
    const msg=status();
    const list=el('ul','',mine.map((k)=>{
      ${/* Hybrid post-quantum approval: each key says whether a post-quantum leg is bound to it (src/passkey/pqLeg.ts). */""}
      const hybrid=k.kind==='hybrid';
      const li=el('li','',[el('span','',k.label+' · '+(k.model_stopped?t('cs.cont.off'):k.cooling_until?t('cs.cont.cooling',{when:f.stamp(k.cooling_until)}):t('cs.cont.active'))+' · '+(k.kind_words||t(hybrid?'cs.pq.hybrid':'cs.pq.classical')))]);
      if(a.pqEnrol&&a.pqRemove){const pq=btn(t(hybrid?'cs.pq.remove':'cs.pq.add'),'',hybrid?'x':'key-round');pq.id='cont-pq-'+k.credential_id;
        pq.onclick=async()=>{pq.disabled=true;try{await (hybrid?a.pqRemove(k.credential_id):a.pqEnrol(k.credential_id));say(msg,t(hybrid?'cs.pq.removed':'cs.pq.added'),'ok');a.reload()}catch(e){pq.disabled=false;fail(msg,e)}};li.append(' ',pq)}
      if(k.model_stopped?mine.length>1:k.cooling_until?ready.length:ready.length>1){const rm=btn(t(k.cooling_until?'cs.cont.stop':'cs.cont.remove'),'','x');rm.id='cont-remove-'+k.credential_id;
        rm.onclick=async()=>{rm.disabled=true;try{await a.revoke(k.credential_id);say(msg,t('cs.cont.removed'),'ok');a.reload()}catch(e){rm.disabled=false;fail(msg,e)}};li.append(' ',rm)}
      return li}));
    const add=btn(t('cs.cont.add'),'primary','key-round');add.id='cont-add';add.disabled=!mine.length||mine.length>=3;
    add.onclick=async()=>{add.disabled=true;say(msg,t('cs.cont.adding'));
      try{const r=await a.addKey();say(msg,r&&r.cooling_until?t('cs.cont.added_cooling',{when:f.stamp(r.cooling_until)}):t('cs.cont.added'),'ok');a.reload()}
      catch(e){fail(msg,e)}finally{add.disabled=false}};
    ${/* Their security keys (the second key of high-risk payments): a lost one is removed here, at once. */""}
    for(const k of second){const rm=btn(t('cs.cont.remove'),'','x');rm.id='cont-remove-'+k.credential_id;
      rm.onclick=async()=>{rm.disabled=true;try{await a.revoke(k.credential_id);say(msg,t('cs.cont.removed'),'ok');a.reload()}catch(e){rm.disabled=false;fail(msg,e)}};
      list.append(el('li','',[el('span','',k.label+' · '+t(k.model_stopped?'cs.cont.off':'cs.cont.second')),' ',rm]))}
    kids.push(el('h2','sub-h',t('cs.cont.mine_h')),...(mayApprove&&!mine.length?[el('p','sub',t('cs.cont.none'))]:[]),...(mine.length||second.length?[list]:[]),...(mayApprove?[el('div','row2',[add])]:[]),msg);
    ${/* Its post-quantum key goes with a removed passkey, and could no longer sign for the other key's: the order saves 72 hours. */""}
    if(a.pqEnrol&&mine.some((k)=>k.model_stopped&&k.kind==='hybrid')&&ready.some((k)=>k.kind!=='hybrid'&&!k.no_leg))kids.push(el('p','note-warn',t('cs.pq.move')));
    if(mayApprove)know.push(el('p','',t('cs.cont.add_lede')));
    ${/* The company's "require hybrid approvals" (src/passkey/pqLegGuard.ts hybridPolicyOf): in force from its first */""}
    ${/* post-quantum leg and never lifted, so it is shown, not switched. */""}
    const rh=eng.require_hybrid;
    if(mayApprove&&rh){const words=rh.enforced?t('cs.pq.policy_enforced'):rh.on?t('cs.pq.policy_waiting'):t('cs.pq.policy_off');
      know.push(el('h3','',t('cs.pq.policy_h')),el('p','',words))}
  }
  ${/* A lost post-quantum key (src/passkey/pqLegRecovery.ts): what runs, with Stop for any owner or CFO; ready, the button that */""}
  ${/* makes the new key, for whose it is; else, where a payment needs that key, the button that starts the 72 hours. */""}
  const lost=eng.pq_recovery,need=eng.require_hybrid&&(eng.require_hybrid.enforced||eng.require_hybrid.large_above);
  if((m.role==='owner'||m.role==='cfo')&&(lost||(need&&mayApprove&&mine.length))&&a.pqLost){
    const msg=status(),box=el('div','row2');
    const press=(label,id,tone,run,done)=>{const b=btn(t(label),tone);b.id=id;b.onclick=async()=>{b.disabled=true;try{say(msg,done(await run()),'ok');a.reload(3000)}catch(e){b.disabled=false;fail(msg,e)}};box.append(b)};
    const own=lost&&mine.some((k)=>k.credential_id===lost.partner_credential_id);
    ${/* The key the new one would be bound to: it approves, and takes one (src/passkey/pqLeg.ts); without one, that comes first. */""}
    const to=ready.find((k)=>!k.no_leg);
    if(lost&&lost.ready&&own)press('cs.pq.lost_make','cont-pq-make','primary',()=>a.pqEnrol(),()=>t('cs.pq.added'));
    if(lost)press('cs.pq.lost_stop','cont-pq-stop','danger',()=>a.pqLostStop(lost.recovery_id),()=>t('cs.pq.lost_stopped'));
    else if(to)press('cs.pq.lost_b','cont-pq-lost','',()=>a.pqLost(to.credential_id),(r)=>r.not_before?t('cs.pq.lost_started',{when:f.stamp(r.not_before)}):t('cs.pq.lost_first'));
    kids.push(el('p','',!lost?t(to?'cs.pq.lost_q':ready.length?'cs.pq.lost_key2':'cs.pq.lost_key'):lost.ready&&own?t('cs.pq.lost_ready',{until:f.stamp(lost.use_until)}):t('cs.pq.lost_waits',{name:lost.confirmed_by.join(', '),when:f.stamp(lost.not_before)})),box,msg);
  }
  ${/* Other people's keys in their cooling-off: the veto, for an owner or an approver past their own cooling-off. */""}
  ${/* A key of theirs of a kind reported unsafe still says no (./continuity.ts vetoRefusal). */""}
  const mayVeto=m.role==='owner'||(mayApprove&&mine.some((k)=>!k.cooling_until));
  const others=(eng.passkeys||[]).filter((k)=>k.cooling_until&&k.person!==me);
  if(mayVeto&&others.length){
    const msg=status();
    kids.push(el('h2','sub-h',t('cs.cont.veto_h')),el('p','',t('cs.cont.veto_lede')),el('ul','',others.map((k)=>{
      const stop=btn(t('cs.cont.stop'),'danger','x');stop.id='cont-stop-'+k.credential_id;
      stop.onclick=async()=>{stop.disabled=true;try{await a.revoke(k.credential_id);say(msg,t('cs.cont.stopped',{name:k.label}),'ok');a.reload()}catch(e){stop.disabled=false;fail(msg,e)}};
      return el('li','',[el('span','',t('cs.cont.cooling_of',{name:k.label,when:f.stamp(k.cooling_until)})),' ',stop])})),msg);
  }
  ${/* Recoveries in progress, which an owner or an approver can still stop. */""}
  if(mayVeto&&recs&&recs.length){
    const msg=status();
    kids.push(el('h2','sub-h',t('cs.cont.rec_h')),el('ul','',recs.map((r)=>{
      const x=btn(t('cs.cont.rec_cancel'),'danger','x');x.id='cont-rec-'+r.id;
      x.onclick=async()=>{x.disabled=true;try{await a.cancelRecovery(r.id);say(msg,t('cs.cont.rec_cancelled'),'ok');a.reload()}catch(e){x.disabled=false;fail(msg,e)}};
      return el('li','',[el('span','',t(r.status==='issued_not_redeemed'?'cs.cont.rec_issued':'cs.cont.rec_open',{owner:r.owner_id,check:r.check,when:f.stamp(r.expires_at)})),' ',x])})),msg);
  }
  know.push(el('p','',t('cs.cont.no_codes')));
  kids.push(el('details','set-fold',[el('summary','',el('b','',t('cs.cont.how'))),...know]));
  return kids;
}
${/* The console's wiring: the actions on this page's own api() (which asks for Face ID when the API wants a fresh passkey */""}
${/* check) and approval ceremony, and the card for Settings. */""}
const CONT_ACTS={
  firstKey:()=>approvalPasskey(),
  addKey:()=>approvalPasskey(true),
  pqEnrol:()=>pqEnrol(),
  pqRemove:(id)=>pqRemove(id),
  pqLost:(id)=>pqLost(id),
  pqLostStop:(id)=>api('/v1/engine/passkey/pq/recovery/'+encodeURIComponent(id)+'/cancel',{method:'POST'}),
  revoke:(id)=>api('/v1/engine/passkeys/'+encodeURIComponent(id)+'/revoke',{method:'POST'}),
  cancelRecovery:(id)=>api('/v1/recovery/'+encodeURIComponent(id)+'/cancel',{method:'POST'}),
  quiet:(e)=>e instanceof Expired,
  reload:(ms)=>{engineStale();setTimeout(()=>{const old=document.getElementById('continuity');if(old)continuityCard().then((n)=>{if(n)old.replaceWith(n)},()=>{})},ms||0)},
};
async function continuityCard(){
  const m=await me();const eng=await engineStatus();if(!continuityShown(m,eng))return null;
  const mayVeto=m.role==='owner'||[].concat(m.scopes||[]).includes('approve');
  const recs=mayVeto?await api('/v1/recovery').then((r)=>r.items||[],(e)=>{if(e instanceof Expired)throw e;return []}):[];
  const card=el('div','card panel continuity');card.id='continuity';card.replaceChildren(...continuityViewOf(m,eng,recs,t,el,btn,CONT_ACTS,{stamp}));return card}
${/* Which of the signed-in person's keys the browser may offer for an approval: every one past its cooling-off and not */""}
${/* of a kind reported unsafe (a person */""}
${/* may hold more than one: the phone, a security key from the safe), else all of theirs, else the one the card knows. */""}
function myAllow(eng,mine){const ks=(eng&&eng.my_passkeys)||[];const ok=ks.filter((k)=>!k.cooling_until&&!k.model_stopped);const use=ok.length?ok:ks.length?ks:mine?[mine]:[];return use.map((k)=>({type:'public-key',id:fromB64u(k.credential_id)}))}
`;
