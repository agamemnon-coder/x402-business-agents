// A batch from its first press to its last signature (24 Dec 2026), the same in both panels that file one (./console.ts
// Pay selected, ./awxActUi.ts Pay all ready): a second key or a second person is the next step and stands under the same
// card; a refusal that leaves the batch waiting keeps the card and its button. And the way back to a batch that waits, on
// each of its invoices and on Home (./consoleToday.ts): it is signed on its own screen (./approveView.ts) or cancelled,
// always as one. No inline styles, nothing from innerHTML.

export const BATCH_STEP_JS = String.raw`
${/* --- A batch that waits (cloud/src/batchStep.ts) ------------------------------------------------------------------------ */ ""}
const BTS_W={en:{in_batch:'This payment is in batch {id}, which is signed or cancelled as one.',open:'Open batch {id}',cancel:'Cancel the batch',cancel_q:'Cancel batch {id}? Nothing is paid, and its invoices are ready to pay again.',
    cut:'{n} of the {all} ready invoices were taken. Sign this batch, then press again for the rest.',home_h:'To sign as one',home_wait:'Waits to be signed as one',unread:'Your signature is in. How the batch stands now could not be read ({why}). Open the batch to see it.',batch:'Batch {id}',one:'1 payment',many:'{n} payments',sign:'Sign'},
  nl:{in_batch:'Deze betaling zit in batch {id}. Die onderteken of annuleer je als geheel.',open:'Batch {id} openen',cancel:'Batch annuleren',cancel_q:'Batch {id} annuleren? Er wordt niets betaald en de facturen staan weer klaar om te betalen.',
    cut:'{n} van de {all} klaarstaande facturen zijn meegenomen. Teken deze batch en druk dan nog een keer voor de rest.',home_h:'Samen te tekenen',home_wait:'Wacht op één handtekening',unread:'Je handtekening is binnen. Hoe de batch er nu voor staat kon niet worden gelezen ({why}). Open de batch om dat te zien.',batch:'Batch {id}',one:'1 betaling',many:'{n} betalingen',sign:'Teken'}};
const bts=(k,v)=>{let s=BTS_W[NL?'nl':'en'][k];for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/* The batch's own screen: the exact terms of every line, and whichever signature is next. */ ""}
function batchLink(id,word,cls){const a=el('a','btn'+(cls?' '+cls:''),word||[ic('shield-check'),bts('open',{id})]);a.href='/approve/'+encodeURIComponent(id);if(word)a.setAttribute('aria-label',word+': '+bts('batch',{id}));return a}
const myKeyIds=(eng)=>((eng&&eng.my_passkeys)||[]).map((k)=>k.credential_id);
${/* The next button for this person: an approval key first where they have none, their security key once their Face ID is in, else the word the panel uses. */ ""}
const batchBtn=(p,ids,word)=>!ids.length?btn(t('cs.eng.setup'),'primary','key-round'):keyStep(p,ids)==='mine'?btn(t('cs.eng.touch_key'),'primary','key-round'):btn(word,'primary','scan-face');
${/* One press. o.draw(p, more, ids, said): the card again, with a button when 'more'; o.say(n): a line under the card as it
   stands; o.signed(kids): the last signature is in, in place of the card; o.more(n): a line added to that; o.done(a): what is read after it. */ ""}
async function batchPress(p,b,o){b.disabled=true;let a;
  try{
    ${/* No approval key yet: this press makes it, and the next one signs (a device asks once for each press). */ ""}
    if(!myKeyIds(await engineStatus()).length){const r=await approvalPasskey();return o.draw(p,true,myKeyIds(await engineStatus()),[keyNote(r)])}
    a=await awxSign(p)}catch(e){if(!(e instanceof Expired)){b.disabled=false;o.say(note(e&&e.name==='NotAllowedError'?t('cs.eng.cancelled'):e.message,'bad'))}return}
  ${/* Signed: said at once. What is read after it is extra: one that fails is said too, and takes nothing back. */ ""}
  if(a.status==='approved'){AWX.p=null;const err=a.settled&&a.settled.error;o.signed([note(a.message,'ok'),err?note(err,'warn'):null,el('div','acts',[batchLink(p.id)])].filter(Boolean));
    try{await o.done(a)}catch(e){if(!(e instanceof Expired))o.more(note(bts('unread',{why:e.message}),'warn'))}return}
  ${/* How it stands now is the engine's to say; when it does not answer, the card stays as it was. */ ""}
  const q=await engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id)).then((x)=>x.proposal,(e)=>{if(e instanceof Expired)throw e;return p});
  const ids=myKeyIds(await engineStatus()),step=a.status==='second_key'||a.status==='cosigned',open=q.status==='PENDING_APPROVAL',more=open&&a.status!=='cosigned'&&sealStateOf(q,ids)!=='cosigned';
  o.draw(q,more,ids,[note(a.message,step?'info':'bad'),open&&!more?batchLink(q.id):null].filter(Boolean))}
${/* On an invoice whose payment is in a waiting batch (p.in_batch): no button that signs the one payment; the way to the batch, and, for whoever approves, the way to take this payment out of it and the batch's cancel. */ ""}
function inBatch(p,o){const no=o.approve?btn(bts('cancel'),'','x'):null;
  if(no)o.act(no,async()=>{if(!confirm(bts('cancel_q',{id:p.in_batch})))return;await engineCall('/v1/engine/proposals/'+encodeURIComponent(p.in_batch)+'/cancel',{method:'POST'});await o.moved()});
  return [note(bts('in_batch',{id:p.in_batch}),'info'),o.approve?null:note(t('cs.eng.cfo_approves')),el('div','acts',[batchLink(p.in_batch,null,o.approve?'primary':''),o.approve?takeOut(p.in_batch,p.id):null,no].filter(Boolean))]}
${/* Home: each waiting batch once, with how many payments it holds, to whom and how much together; null when none waits. */ ""}
function batchRows(list,may){const by=new Map();for(const i of list)by.set(i.in_batch,(by.get(i.in_batch)||[]).concat(i));if(!by.size)return null;
  const c=el('div','card rows',[...by].map(([id,is])=>{const names=[...new Set(is.map((i)=>String(i.vendor||i.id)))];
    const cs=[...new Set(is.map((i)=>i.currency))],n=is.length===1?bts('one'):bts('many',{n:is.length});
    return tdRow({name:n,href:'/approve/'+encodeURIComponent(id),sub:names.slice(0,3).join(', ')+(names.length>3?', …':''),amt:cs.map((x)=>mc(x,is.filter((i)=>i.currency===x).reduce((s,i)=>s+toCents(i.total),0))).join(' + '),mark:tdMark('file-check'),right:may?batchLink(id,bts('sign'),'sign'):el('span','st',td('waits',{who:td('cfo')}))})}));
  c.id='td-batch';return [tdLab(bts(may?'home_h':'home_wait')),c]}
`;
