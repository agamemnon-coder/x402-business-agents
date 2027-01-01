// A payment somebody signed that does not go out by itself (22 Dec 2026), a single one or a signed batch, on whatever page
// shows it: the payment's card, the batch just signed from the list, or Pay all ready. Three states, as the engine has
// them (src/engine/host.ts, src/policy/cooldown.ts, src/policy/blocked.ts), and only what is true in each:
//   telling   Purser is still telling the alert channels what was signed: nothing to press but cancel; looked at again
//   held      no channel was told: what was signed is shown again, and a second button lets it go (POST .../release: the
//             approver's session with a fresh Face ID, every check asked again, every owner told). That button wakes a
//             moment later, so a double tap on Approve lets nothing go
//   blocked   a check refused it before it was sent: why, that nothing was paid, and an owner's way to try it again
import { NO_ALERT_TARGET } from "./alerts.js";
import { scriptJson } from "../../src/lib/scriptJson.js";

/** Why it is held, in words, from the engine's own reason: no channel was set when it was signed (one set since changes nothing), nobody can tell, or it was not reached. Also the approval page's (./approveView.ts). */
export const HELD_KEY_JS = `const heldText=(why)=>why===${scriptJson(NO_ALERT_TARGET)}?t('cs.eng.held'):/never recorded|engine stopped/.test(why||'')?t('cs.eng.held_silent'):t('cs.eng.held_failed');
${/* Why something signed does not go out when its waiting time (at) ends, so no page names that time then: all payments of the */""}
${/* company are stopped, Purser stopped for everybody, or its pilot is over by then. An alarm's pause ends by itself: it only */""}
${/* counts when it is still on at that time. Null: it goes out at that time. */""}
const goesNever=(eng,at)=>!eng?null:eng.emergency_stop&&eng.emergency_stop.on||eng.person_stop||eng.alarm_pause&&!(at&&Date.parse(eng.alarm_pause.until)<=Date.parse(at))?t('cs.eng.goes_stopped'):eng.frozen?t('cs.eng.goes_frozen'):eng.pilot_ends_at&&at&&!(Date.parse(eng.pilot_ends_at)>Date.parse(at))?t('cs.eng.goes_over'):null;`;

export const HELD_JS = String.raw`
${/* --- Signed, and not on its way by itself (cloud/src/consoleHeld.ts) ---------------------------------------------------- */""}
` + HELD_KEY_JS + String.raw`
const holdFor=(eng,id)=>(((eng&&eng.cancel_window)||{}).held||[]).find((h)=>h.proposal_id===id)||null;
const windowFor=(eng,id)=>(((eng&&eng.cancel_window)||{}).waiting||[]).find((h)=>h.proposal_id===id)||null;
${/* Its waiting time (at: when it ends), and never a time it goes out at when it does not. */""}
const goesNote=(eng,at,when,cls)=>{const no=goesNever(eng,at);return no?note(no,'warn'):note(when,cls||'info')};
${/* When it goes out, in the words of its way: a payment from the company's own bank goes nowhere, its file is made (./consoleOwnBank.ts). */""}
const goesAt=(q,at,told)=>q.kind===OB_KIND?obw('waits',{when:stamp(at)}):told?t('cs.eng.waits_until',{when:stamp(at)}):t('cs.eng.goes_at',{when:stamp(at)});
const channelLink=(cls)=>{const a=el('a',cls||'',t('cs.eng.set_channel'));a.href='#/connections?at=alerts';return a};
${/* o: draw(kids) into its place, said (its status line), foot() what stands below, approve and admin (what this person may do), above (the page itself says why, over this card), moved() after a change. */""}
function decidedParts(q,o){
  const path='/v1/engine/proposals/'+encodeURIComponent(q.id),said=o.said,facts=(fs)=>{const d=dl(fs);d.classList.add('facts');return d},fs=factsIn(q).facts||[];
  const act=(b,run)=>{const kids=[...b.childNodes];b.onclick=async()=>{if(b.disabled)return;b.disabled=true;b.textContent=t('cs.eng.working');said.replaceChildren();
    try{await run()}catch(e){if(!(e instanceof Expired))said.replaceChildren(e&&(e.name==='NotAllowedError'||e.name==='AbortError')?note(t('cs.eng.cancelled'),'bad'):answerLost(e)?note(t('cs.eng.no_answer'),'warn'):note(e.message,'bad'))}
    finally{if(b.isConnected){b.disabled=false;b.replaceChildren(...kids)}}}};
  ${/* A batch whole: its totals and every line, never the first four of them (./batchCard.ts). */""}
  const terms=()=>[...warningsOf(q).map((w)=>note(w,'warn')),...(factsIn(q).batch_card?[batchView(q)]:[facts(fs.slice(0,4)),fs.length>4?el('details','',[el('summary','',t('cs.eng.more_terms',{n:fs.length-4})),facts(fs.slice(4))]):null])];
  const print=()=>el('details','',[el('summary','',t('cs.eng.terms_fold')),dl([[t('cs.eng.terms_hash'),q.terms_sha256,'mono'],[t('cs.eng.proposal_id'),q.id,'mono']])]);
  const cancel=()=>{if(!o.approve)return null;const b=btn(t('cs.eng.cancel_pay'),'','x');act(b,async()=>{await engineCall(path+'/cancel',{method:'POST'});engineStale();o.draw([note(t('cs.eng.cancelled_pay'),'ok'),said]);await o.moved()});return el('div','acts',[b])};
  return {path,act,terms,print,cancel,draw:(kids)=>o.draw([o.batch?el('p','sub',t('cs.eng.in_batch')):null,...kids,said,...(o.foot?o.foot():[]),print()])}}
${/** Draws where a decided payment stands when it does not go out by itself; false when it does, or when it is nothing for this person. */ ""}
function decidedCard(q,eng,o){
  const h=holdFor(eng,q.id),P=decidedParts(q,o);
  if(q.status!=='APPROVED')return false;
  if(h&&h.state!=='held'){P.draw([note(t('cs.eng.telling'),'info'),P.cancel()]);tellingAgain(q,o,1);return true}
  if(h&&o.approve){heldView(q,eng,h,o,P);return true}
  if(!h&&q.blocked){
    ${/* The payment's own page says why above this card, and offers the one second try there (./consolePilotOps.ts opsAgain). */""}
    if(o.above&&q.again){P.draw([...P.terms(),P.cancel()]);return true}
    ${/* Never where running the same terms again cannot help, another payment of the invoice first of all. */""}
    ${/* After a pilot's last day its place says why there is no button, only where the button would have been. */""}
    const check=q.blocked.check,may=o.admin&&!q.batch&&!OP_ANEW.concat(OP_OTHER).includes(check)&&TD_STOP[check]!=='b_terms',over=may&&opsOver(eng),again=may&&!over?btn(t('cs.eng.blocked_again'),'primary'):null;
    if(again)P.act(again,async()=>{const r=await engineCall(P.path+'/retry',{method:'POST'});await decidedAfter(q,r,o)});
    P.draw([note(check==='payment_unchecked'?again?ops('unchecked_b'):stoppedWhy(check):q.blocked.in_batch?stoppedWhy(check,q.blocked.in_batch):t('cs.eng.blocked',{why:stoppedWhy(check)}),'warn'),q.batch?el('p','fine',t('cs.eng.blocked_line')):again?el('div','acts',[again]):over?el('p','fine',ops('over_b')):o.admin||OP_OTHER.includes(check)?null:el('p','fine',t('cs.eng.blocked_who')),...P.terms(),P.cancel()]);return true}
  return false}
function heldView(q,eng,h,o,P){
  ${/* Nothing is paid after a pilot's last day (the engine refuses it): not let go either, only cancelled. */""}
  if(opsOver(eng)){P.draw([note(ops('over_b'),'warn'),P.cancel()]);return}
  const look=btn(t('cs.eng.held_look'),'primary');look.id='held-look';look.onclick=()=>{o.said.replaceChildren();
    const yes=btn(q.kind===OB_KIND?obw('yes_file'):t('cs.eng.held_yes'),'primary','scan-face'),no=btn(t('cs.eng.held_no'));yes.id='held-yes';no.onclick=()=>heldView(q,eng,h,o,P);
    P.act(yes,async()=>{const r=await engineCall(P.path+'/release',{method:'POST'});await decidedAfter(q,r,o)});
    yes.disabled=true;setTimeout(()=>{yes.disabled=false},900);
    const unseen=noSign(q);P.draw([el('p','lead',t('cs.eng.held_what')),...P.terms(),unseen?note(unseen,'bad'):null,el('div','acts',unseen?[no]:[no,yes])])};
  P.draw([note(heldText(h.reason),'warn'),el('div','acts',[look,eng.alert_channels?null:channelLink('btn')].filter(Boolean)),P.cancel()])}
${/* After it was let go, or tried again: what the engine says now, never more than that. */""}
async function decidedAfter(q,r,o){
  engineStale();const eng=await engineStatus(),now=(await engineCall('/v1/engine/proposals/'+encodeURIComponent(q.id))).proposal,s=r.settled||{},P=decidedParts(now,o);
  if(decidedCard(now,eng,o)){await o.moved();return}
  if(r.status==='waits_in_window')P.draw([goesNote(eng,r.cooldown_until,goesAt(now,r.cooldown_until)),P.cancel()]);
  else if(now.kind===OB_KIND&&now.status==='EXECUTED')o.draw([o.file?o.file(now):note(obw('h_made'),'ok'),o.said]);
  else o.draw([s.invoice_status==='paid'?note(t('cs.eng.let_go_paid'),'ok'):!s.error&&now.status==='EXECUTED'||s.transfer_status&&!/^(FAILED|CANCELLED)$/i.test(s.transfer_status)?note(t('cs.eng.let_go_sent'),'info'):note(t('cs.eng.let_go_not',{why:s.error||t('cs.eng.let_go_check')}),'bad'),o.said]);
  await o.moved()}
${/* A channel takes seconds: asked again a few times while this is on the page, then the page is left as it stands. */""}
function tellingAgain(q,o,n){if(n>8)return;setTimeout(async()=>{if(!o.said.isConnected)return;
  try{engineStale();const eng=await engineStatus(),h=holdFor(eng,q.id);if(!o.said.isConnected)return;if(h&&h.state!=='held'){tellingAgain(q,o,n+1);return}
    if(decidedCard(q,eng,o))return;const w=windowFor(eng,q.id),P=decidedParts(q,o);P.draw([w?goesNote(eng,w.not_before,goesAt(q,w.not_before,true)):null,...P.terms(),P.cancel()])}catch(e){}},n<4?1500:4000)}
${/** A batch signed elsewhere than on a payment's own page: the same card in a box of its own, or null when it goes out by itself. */ ""}
async function decidedBox(id,moved){
  engineStale();const [eng,x,m]=await Promise.all([engineStatus(),engineCall('/v1/engine/proposals/'+encodeURIComponent(id)),me()]),box=el('div','card panel pay'),said=el('div',''),sc=m.scopes||[];said.setAttribute('role','status');
  return decidedCard(x.proposal,eng,{draw:(kids)=>box.replaceChildren(...kids.filter(Boolean)),said,approve:sc.includes('approve'),admin:sc.includes('admin'),batch:true,moved})?box:null}
`;
