// Purser Cloud's console: the Airwallex actions (14 Nov). Kept in its own file and appended to the console's script, so
// the console's own pages change in four places only (cloud/src/console.ts, cloud/src/consoleUi.ts):
//   awxCard(id)          on an invoice: which bank, the payee's beneficiary id, the payee's bank check, the quote and the
//                        conversion for a shortfall, the transfer (id in full, copyable, its status live), the labels
//   awxSupplier(i, show) on an invoice waiting for a new supplier: the owner's check, then the CFO's passkey
//   awxBar(o)            on Invoices: "Sign all that are ready" (one batch, one signature) and "Money in" (a deposit simulation)
//   awxBankNote(id)      in the payment card: which bank this payment runs at, in place of the fixed stand-in line
// Everything is test money: the Airwallex sandbox or the simulated bank. A guest (read only) sees what was recorded and
// no button. Words are short and plain; English, and Dutch where the person chose it.

export const AWX_CSS = `
.awx[hidden] { display: none; }
.awx dl.read dd.mono { word-break: break-all; }
.awx .badge-awx { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: #eef4ff; color: #132536; }
.awx .badge-sim { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: #f2f4f7; color: #344054; }
.awx .idrow { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.awx .idrow code { font-size: 12px; word-break: break-all; }
.awx ul.awx-notes { margin: 8px 0 0; padding-left: 18px; font-size: 13px; color: #475467; }
.awx-form { display: grid; gap: 8px; margin-top: 8px; }
.awx-steps { margin: 8px 0 14px; padding-left: 22px; line-height: 1.6; }
.awx-form label { display: grid; gap: 4px; font-size: 13px; }
.awx-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 8px 0; }
.awx-bar input.field { width: 110px; }
@media (max-width: 600px) { .awx-bar { flex-direction: column; align-items: stretch; } .awx-bar input.field { width: 100%; } }
`;

export const AWX_JS = String.raw`
// --- Airwallex actions (cloud/src/awxActUi.ts) ----------------------------------------------------------------------
const AWX_W={
  en:{h:'Airwallex',awx:'Airwallex sandbox · test money',sim:'Simulated bank · test money',not_yet:'Not planned yet.',
    payee:'Payee (beneficiary id)',payee_bank:'Payee at',twin:'Twin at the simulated bank',check:'Payee bank check',quote:'Quote (shortfall only)',rate:'Rate',valid:'Valid until',
    conv:'Conversion',tr:'Transfer id',req:'Request id',hash:'Signed terms (SHA-256)',status:'Status',batch:'Batch',follow:'Follow the status',
    copy:'Copy',copied:'Copied',guest:'Read only. Airwallex actions run in a signed-in test company.',caps:'Used today at Airwallex: ',of:' of ',
    sup_h:'New supplier',sup_s1:'Call them on a number you already had.',sup_s2:'Fill in who you spoke to.',sup_s3:'The CFO signs.',
    how:'Who you spoke to, and on which number',street:'Street',city:'City',postcode:'Postcode',sup_go:'Check and file for the CFO',
    pay_all:'Sign all that are ready',pay_all_none:'No bill is ready to sign.',money_in:'Money in',amount:'Amount (USD)',in_go:'Simulate a deposit',
    in_ok:'Deposit booked: ',
    test_money:'Test money · see the bank below',
    foot:'Purser Cloud · test money only: each payment runs at the Airwallex sandbox or on the simulated bank, approved with a passkey over the exact terms. No real money moves.',
    chip_title:'Test money only: payments run at the Airwallex sandbox or on the simulated bank inside Purser. No real money moves.',
    stand_awx:'This payment runs at the Airwallex sandbox, with test money. Nothing real is paid.',
    stand_sim:'This payment runs on the simulated bank inside Purser, with test money.'},
  nl:{h:'Airwallex',awx:'Airwallex-sandbox · testgeld',sim:'Nagebootste bank · testgeld',not_yet:'Nog niet gepland.',
    payee:'Begunstigde (beneficiary id)',payee_bank:'Begunstigde bij',twin:'Tweeling bij de nagebootste bank',check:'Controle bij de bank van de begunstigde',quote:'Koers (alleen het tekort)',rate:'Koers',valid:'Geldig tot',
    conv:'Omwisseling',tr:'Transfer-id',req:'Request-id',hash:'Getekende voorwaarden (SHA-256)',status:'Status',batch:'Batch',follow:'Volg de status',
    copy:'Kopieer',copied:'Gekopieerd',guest:'Alleen lezen. Airwallex-acties lopen in een ingelogd testbedrijf.',caps:'Vandaag gebruikt bij Airwallex: ',of:' van ',
    sup_h:'Nieuwe leverancier',sup_s1:'Bel ze op een nummer dat je al had.',sup_s2:'Vul in wie je sprak.',sup_s3:'De CFO tekent.',
    how:'Wie je sprak, en op welk nummer',street:'Straat',city:'Plaats',postcode:'Postcode',sup_go:'Controleer en leg voor aan de CFO',
    pay_all:'Teken alles wat klaar is',pay_all_none:'Er is geen factuur klaar om te tekenen.',money_in:'Geld in',amount:'Bedrag (USD)',in_go:'Simuleer een storting',
    in_ok:'Storting geboekt: ',
    test_money:'Testgeld · zie de bank hieronder',
    foot:'Purser Cloud · alleen testgeld: elke betaling loopt via de Airwallex-sandbox of de nagebootste bank, goedgekeurd met een passkey over de precieze voorwaarden. Er beweegt geen echt geld.',
    chip_title:'Alleen testgeld: betalingen lopen via de Airwallex-sandbox of de nagebootste bank binnen Purser. Er beweegt geen echt geld.',
    stand_awx:'Deze betaling loopt via de Airwallex-sandbox, met testgeld. Er wordt niets echts betaald.',
    stand_sim:'Deze betaling loopt via de nagebootste bank binnen Purser, met testgeld.'}};
// When this company's Airwallex actions are on, the engine's fixed words about the stand-in bank no longer hold for
// every payment: the footer, the chip and the "At work" lines say "the bank", and the Airwallex card says which one.
var AWX_ON=false;
function awxLine(x){if(!AWX_ON||!x||typeof x.text!=='string')return x;return {...x,text:x.text.replace(/\bthe stand-in bank\b/g,'the bank').replace(/\bThe stand-in bank\b/g,'The bank').replace(/\bde nagebootste bank\b/g,'de bank').replace(/\bDe nagebootste bank\b/g,'De bank')}}
// The footer and the chip's title, in Airwallex's words while this company's Airwallex actions are on.
function awxWords(){if(!AWX_ON)return;try{const f=$('#foot');if(f&&ENG_ON)f.textContent=aw('foot');const c=$('.appbar .test');if(c&&ENG_ON)c.title=aw('chip_title')}catch(x){}}
const aw=(k)=>((AWX_W[L.lang]||AWX_W.en)[k]??AWX_W.en[k]??k);
const AWX={p:null,token:null};
function awxView(fresh){if(AWX.token!==S.token){AWX.token=S.token;AWX.p=null}
  if(fresh||!AWX.p){AWX.p=api('/v1/engine/airwallex').catch((e)=>{if(e instanceof Expired)throw e;return null});
    AWX.p.then((v)=>{AWX_ON=!!(v&&v.airwallex&&v.airwallex.on);awxWords()},()=>undefined)}
  return AWX.p}
const awxBadge=(bank)=>el('span',bank==='airwallex'?'badge-awx':'badge-sim',[ic(bank==='airwallex'?'landmark':'flask'),aw(bank==='airwallex'?'awx':'sim')]);
const awxCopy=(text)=>{const b=btn(aw('copy'),'mini','copy');b.onclick=async()=>{try{await navigator.clipboard.writeText(text);b.replaceChildren(ic('circle-check'),aw('copied'))}catch(x){}};return b};
const awxId=(id)=>id?el('span','idrow',[el('code','mono',id),awxCopy(id)]):null;
const AWX_DONE=['PAID','FAILED','CANCELLED','APPROVAL_REJECTED'];
// One invoice's Airwallex record. Its status is followed while the transfer is on its way (every 4 s, at most 10 times).
function awxCard(id){
  const box=el('section','card panel awx');box.id='airwallex';
  let tries=0;
  async function draw(fresh){
    let v;try{v=await awxView(fresh)}catch(e){if(e instanceof Expired)return;v=null}
    if(!box.isConnected&&tries>0)return;
    if(!v){box.replaceChildren(el('h2','',aw('h')),note(aw('guest')));return}
    const r=(v.invoices||[]).find((x)=>x.invoice_id===id);
    const kids=[el('h2','',[aw('h'),' ',r&&r.bank?awxBadge(r.bank):null])];
    // Off, and nothing of this invoice ran there: there is nothing to show (22 Dec 2026, the pilot walk). A record it left stays readable.
    if(!v.airwallex.on&&(!r||(!r.payee&&!r.transfer))){box.hidden=true;return}
    box.hidden=false;if(!r||(!r.payee&&!r.transfer)){kids.push(el('p','sub',aw('not_yet')));box.replaceChildren(...kids);return}
    const pairs=[];
    if(r.payee){pairs.push([aw('payee'),awxId(r.payee.beneficiary_id)]);pairs.push([aw('payee_bank'),awxBadge(r.payee.bank)]);if(r.payee.twin)pairs.push([aw('twin'),awxId(r.payee.twin)])}
    if(r.name_check)pairs.push([aw('check'),r.name_check.code+(r.name_check.match?' · '+r.name_check.match:'')+' — '+r.name_check.label]);
    if(r.quote){pairs.push([aw('quote'),awxId(r.quote.quote_id)]);pairs.push([aw('rate'),r.quote.pair+' '+r.quote.rate+' · '+r.quote.sell+' → '+r.quote.buy]);pairs.push([aw('valid'),r.quote.valid_to])}
    if(r.conversion)pairs.push([aw('conv'),r.conversion.conversion_id?el('span','',[awxId(r.conversion.conversion_id),' ',r.conversion.status||'']):r.conversion.request_id]);
    if(r.transfer){pairs.push([aw('tr'),r.transfer.transfer_id?awxId(r.transfer.transfer_id):'—']);pairs.push([aw('status'),el('b','',r.transfer.status||'—')]);pairs.push([aw('req'),awxId(r.transfer.request_id)]);pairs.push([aw('hash'),awxId(r.transfer.approval_sha256)])}
    if(r.batch)pairs.push([aw('batch'),r.batch.batch_id+(r.batch.awx_batch_id?' · '+r.batch.awx_batch_id:'')+(r.batch.status?' · '+r.batch.status:'')]);
    kids.push(dl(pairs));
    if(r.notes&&r.notes.length)kids.push(el('ul','awx-notes',r.notes.map((n)=>el('li','',n.label))));
    const live=r.transfer&&r.transfer.transfer_id&&!AWX_DONE.includes(r.transfer.status||'');
    if(live&&ME&&!ME.demo){const b=btn(aw('follow'),'', 'arrow-right');b.onclick=async()=>{b.disabled=true;try{await engineCall('/v1/engine/sync',{method:'POST'});await draw(true)}catch(e){if(!(e instanceof Expired))b.after(note(e.message,'bad'))}finally{b.disabled=false}};kids.push(el('div','acts',[b]))}
    box.replaceChildren(...kids);
    if(live&&tries<10){tries++;setTimeout(()=>{if(box.isConnected)engineCall('/v1/engine/sync',{method:'POST'}).then(()=>draw(true),()=>undefined)},4000)}
  }
  box.append(el('h2','',aw('h')),el('p','sub',t('loading')));tries=0;draw(true).then(()=>{tries=tries||0});
  return box}
// Which bank this payment runs at, in the payment card (the fixed stand-in line until the record says otherwise).
function awxBankNote(id){
  const n=el('p','fine',t('cs.eng.stand_in'));n.id='pay-bank';
  awxView(true).then((v)=>{const r=v&&(v.invoices||[]).find((x)=>x.invoice_id===id);if(r&&r.bank==='airwallex')n.textContent=aw('stand_awx')},()=>undefined);
  return n}
// A new supplier from an invoice waiting for one: the owner's own check, then the payee's bank, then the CFO's passkey.
function awxSupplier(i,show){
  const box=el('div','awx-form');const said=el('div','');said.setAttribute('role','status');
  const field=(label,name,max)=>{const inp=el('input','field');inp.name=name;inp.maxLength=max;inp.autocomplete='off';return [el('label','',[label,inp]),inp]};
  const [lh,how]=field(aw('how'),'how',300),[ls,street]=field(aw('street'),'street',120),[lc,city]=field(aw('city'),'city',80),[lp,pc]=field(aw('postcode'),'postcode',20);
  const go=btn(aw('sup_go'),'primary','shield-check');
  go.onclick=async()=>{if(go.disabled)return;go.disabled=true;said.replaceChildren();
    try{const r=await engineCall('/v1/engine/invoices/'+encodeURIComponent(i.id)+'/supplier',{method:'POST',body:{how:how.value,street:street.value,city:city.value,postcode:pc.value}});
      AWX.p=null;show(r.proposal,r.name_check?note(aw('check')+': '+r.name_check.code+(r.name_check.match?' · '+r.name_check.match:'')+' — '+r.name_check.label,r.name_check.source==='airwallex'?'ok':'info'):null)}
    catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{go.disabled=false}};
  box.append(el('h3','',aw('sup_h')),el('ol','awx-steps',['sup_s1','sup_s2','sup_s3'].map((k)=>el('li','',aw(k)))),lh,ls,lc,lp,el('div','acts',[go]),said);
  return box}
// Sign a proposal with the approval passkey (the same ceremony as the payment card), then answer what the engine says.
async function awxSign(p){
  const eng=await engineStatus();
  // The signer's own approval key (each approver has their own; only the CFO, or an owner of a company with no CFO, approves).
  if(!(await me()).scopes.includes('approve'))throw new Error(t('cs.eng.cfo_approves'));
  const mine=eng&&eng.my_passkey;
  if(!mine)throw Object.assign(new Error(t('cs.eng.setup')),{first:true});
  // Through the browser's own payment dialog where it can (Secure Payment Confirmation, cloud/src/consoleSpc.ts), except
  // for a key with a post-quantum worker leg (./pqHybridUi.ts): that one signs through WebAuthn with its PRF, and the
  // body carries the leg's signature too (approvalBody), as on the payment card.
  const allow=myAllow(eng,mine);
  await pqWraps();
  const legged=allow.some((a)=>!!pqLegOf(b64u(a.id)));
  const c=await approvalCredential(p,allow,legged,pqExt());
  return engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id)+'/approve',{method:'POST',body:await approvalBody(c,p)})}
// What a person sees of a batch before the button (./batchCard.ts), from the engine's reading of the signed terms: what holds
// for the whole of it, the totals, every line with its own warnings, and the SHA-256 that is signed. o.sign: the button, when
// this person may sign; no button, and why, when a line cannot be shown or the batch cannot be signed.
// The count, the total and every payee, account and amount stay in sight; only the hash stands under Details.
const batchHash=(p)=>el('details','',[el('summary','',t('cs.sel.details')),dl([[t('cs.eng.terms_hash'),p.terms_sha256,'mono']])]);
function batchAbove(p,o){const no=noSign(p)||(p.copy_held?pmw('twin_btn'):p.supplier_collects?pmw('debit'):null);
  return [p.read_by_ai?aiLine(t('av.ai')):null,...warningsOf(p).map((w)=>note(w,'warn')),p.second_key?note(keyWords(p,[]),'warn'):null,batchView(p),...(o.more||[]),batchHash(p),
    no?note(no,'bad'):o.sign?el('div','acts',[o.sign]):o.wait||null].filter(Boolean)}
// What the batch did with each invoice it was given: in it (its line's proposal, then where it stands once signed), or not,
// with the engine's reason. Who is paid and how much: from the batch's signed lines; the list's own figures only for an
// invoice that is not in it. rows: the page's invoices by id.
function batchTable(ids,r,st,rows){const cd=r.proposal&&factsIn(r.proposal).batch_card,line=new Map(((cd&&cd.lines)||[]).map((l)=>[l.id,l])),plan=new Map((r.planned||[]).map((x)=>[x.id,x])),why=new Map((r.not_planned||[]).map((x)=>[x.id,x.reason]));
  const tb=el('tbody','');
  for(const id of ids){const i=(rows&&rows.get(id))||{},x=plan.get(id),l=x&&line.get(x.proposal_id);
    tb.append(el('tr','',[el('td','',[el('b','',l?l.payee:i.vendor||id),el('span','sub',' '+((l&&l.invoice_no)||i.invoice_no||id))]),el('td','num',l?l.amount:!x&&i.total?maI(i):'–'),
      el('td','',x?[el('span','pill',t('cs.sel.in_batch')),' ',el('code','idc',x.proposal_id)]:[el('span','pill warn',t('cs.sel.not_in'))]),
      el('td','',x?(st&&st[id]?tk('cs.sel.st.'+st[id],st[id]):t('cs.sel.waits_short')):(why.get(id)||''))]))}
  return el('div','scroll',[el('table','table seltbl',[el('thead','',[el('tr','',[el('th','',t('supplier')),el('th','',t('amount')),el('th','',t('cs.sel.batch')),el('th','',t('status'))])]),tb])])}
/** What became of a signed batch, in one sentence: how many of its bills the engine now says are paid. The amount only when
 *  every one is: then it is the total that was signed. st: each bill's own state, as read back (batchStates). Pure. */
function batchSaid(p,planned,st){const c=factsIn(p).batch_card,of=c?c.count:planned.length,n=planned.filter((x)=>st[x.id]==='PAID').length;
  return n===of&&n>0&&c&&c.count===n?t(n===1?'cs.sel.paid_all1':'cs.sel.paid_all',{n,total:c.totals.map((x)=>x.replace(/^EUR /,cur('EUR')+gap('EUR'))).join(' + ')}):t('cs.sel.paid_some',{n,of})}
/** Where each bill of a batch stands, from the engine: paid once its invoice is, else what its own payment says. Null without an answer. */
async function batchStates(planned){const ev=await api('/v1/engine/invoices').catch((e)=>{if(e instanceof Expired)throw e;return null});if(!ev)return null;
  const paid=new Set((ev.items||[]).filter((x)=>x.status==='paid').map((x)=>x.id)),st={};
  for(const x of planned){if(paid.has(x.id)){st[x.id]='PAID';continue}try{st[x.id]=(await engineCall('/v1/engine/proposals/'+encodeURIComponent(x.proposal_id))).proposal.status}catch(e){if(e instanceof Expired)throw e}}
  return st}
/** One filed batch, from its card with the button to what became of every bill. r: the engine's answer ({ proposal, planned,
 *  not_planned }); ids: what was asked for, so a bill that is not in it says why; moved: reads the page's own list again. */
async function batchPanel(r,ids,rows,moved){const p=r.proposal,planned=r.planned||[],eng0=await engineStatus();
  // Only who approves signs (the CFO, or an owner of a company with no CFO), with their own approval key.
  const signer=((await me()).scopes||[]).includes('approve'),signed1=sealStateOf(p,((eng0&&eng0.my_passkeys)||[]).map((k)=>k.credential_id))==='cosigned',sign=signer&&!signed1?btn(t('cs.sel.sign'),'primary','scan-face'):null;
  const panel=el('div','card panel selpanel'),out=ids.filter((x)=>!planned.some((y)=>y.id===x));
  // Signed by this person already (four eyes): a second person signs next, so there is nothing to press.
  // What one signature is for, said only of a batch that can be signed as it is shown; the number is the signed terms' own.
  const c=factsIn(p).batch_card,head=noSign(p)||p.copy_held||p.supplier_collects||signed1||!c?t('cs.sel.result'):t(c.count===1?'cs.sel.one1':'cs.sel.one',{n:c.count});
  const show=(st,extra)=>panel.replaceChildren(el('h2','',st?t('cs.sel.result'):head),...(st?[...(extra||[]),batchTable(ids,r,st,rows),batchHash(p)]
    :[...batchAbove(p,{sign,wait:note(signed1?pmw('seal_cosigned'):t('cs.sel.waits'),'info'),more:out.length?[batchTable(out,r,null,rows)]:[]})]));
  // No approval key yet: the step the payment card offers, here in place of the button; the batch is signed after it.
  const addKey=()=>{const b=btn(t('cs.eng.setup'),'primary','key-round'),said=el('div','');said.setAttribute('role','status');
    b.onclick=async()=>{b.disabled=true;try{const r=await approvalPasskey();engineStale();show(null);panel.append(keyNote(r))}catch(e){if(!(e instanceof Expired)){b.disabled=false;said.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.eng.cancelled'):e.message,'bad'))}}};
    sign.parentElement.replaceChildren(b,said);b.focus()};
  if(sign)sign.onclick=async()=>{sign.disabled=true;
    // Signed, changed or cancelled elsewhere while this card stood open: nobody is asked for a signature on it, as on the payment card.
    try{const other=await timingChanged(p,async()=>(await engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id))).proposal);
      if(other){panel.replaceChildren(el('h2','',t('cs.sel.result')),note(changedWords(p,other,await engineStatus()),'warn'),batchTable(ids,r,await batchStates(planned),rows));if(movedOn(p,other))await moved();return}
      const a=await awxSign(p),ok=a.status==='approved',held=ok?await decidedBox(p.id,moved):null,st=await batchStates(planned);
      // Paid only where the engine says so of that bill; without an answer its words about the signature stand.
      const c1=factsIn(p).batch_card,every=!!st&&!!c1&&planned.filter((x)=>st[x.id]==='PAID').length===c1.count,wait1=ok&&!held&&a.cooldown_until;
      const said=ok&&st&&!held?note(batchSaid(p,planned,st),every?'ok':'warn'):note(a.message,ok?'ok':a.status==='cosigned'?'info':'bad');
      // In the cancel window: when it goes out, and the button that stops it. Not all paid otherwise: the engine's own words too.
      const line=el('div',''),stop=wait1?decidedParts(p,{approve:true,said:line,draw:(kids)=>panel.replaceChildren(el('h2','',t('cs.sel.result')),...kids.filter(Boolean)),moved}).cancel():null;
      show(st||{},held?[]:[wait1?goesNote(await engineStatus(),a.cooldown_until,goesAt(p,a.cooldown_until,true),'warn'):said,stop,wait1?line:null,ok&&st&&!wait1&&!every?note(a.message,'info'):null,a.settled&&a.settled.error?note(a.settled.error,'warn'):null].filter(Boolean));if(held)panel.append(held);AWX.p=null;await moved()}
    catch(e){if(!(e instanceof Expired)){sign.disabled=false;if(e&&e.first){addKey();return}panel.append(note(e&&e.name==='NotAllowedError'?t('cs.eng.cancelled'):e.message,'bad'))}}};
  show(null);return panel}
/** The one place the console files a batch (POST /v1/engine/batch). Then the list is told, as after a single bill is sent for
 *  signing: else it goes on calling these bills ready while they wait. The batch stands if that telling fails. */
async function fileBatch(ids){const r=await engineCall('/v1/engine/batch',{method:'POST',body:{invoice_ids:ids}});
  await engineCall('/v1/engine/sync',{method:'POST'}).catch((e)=>{if(e instanceof Expired)throw e});return r}
/** A batch that waits for its signature, opened again (Home, the page of a bill in it): the engine's own batch and the bills it says are in it. */
async function openBatch(id,moved){const [q,ev]=await Promise.all([engineCall('/v1/engine/proposals/'+encodeURIComponent(id)),api('/v1/engine/invoices')]);
  if(q.proposal.status!=='PENDING_APPROVAL')throw new Error(t('cs.eng.changed_open'));
  const items=ev.items||[],planned=items.filter((i)=>i.proposal&&i.proposal.in_batch===id).map((i)=>({id:i.id,proposal_id:i.proposal.id}));
  return batchPanel({proposal:q.proposal,planned,not_planned:[]},planned.map((x)=>x.id),new Map(items.map((i)=>[i.id,i])),moved)}
// On Invoices: Sign all that are ready (one batch, one signature) and Money in (a deposit on the bank's simulation). Owners only.
function awxBar(o){
  // Hidden until Airwallex says it is on for this company: a card about a bank that is off only raises questions.
  const bar=el('div','card panel awx');bar.hidden=true;const said=el('div','');said.setAttribute('role','status');
  const all=btn(aw('pay_all'),'primary','wallet');
  all.onclick=async()=>{if(all.disabled)return;all.disabled=true;said.replaceChildren();
    try{const ev=await api('/v1/engine/invoices');const ids=(ev.items||[]).filter((x)=>x.payable&&x.status==='ready').map((x)=>x.id).slice(0,20);
      if(!ids.length){said.replaceChildren(note(aw('pay_all_none')));return}
      const r=await fileBatch(ids);AWX.p=null;
      said.replaceChildren(await batchPanel(r,ids,new Map(ev.items.map((i)=>[i.id,i])),o.reload))}
    catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{all.disabled=false}};
  const amt=el('input','field');amt.value='10.00';amt.inputMode='decimal';amt.setAttribute('aria-label',aw('amount'));amt.maxLength=6;
  const inn=btn(aw('in_go'),'','arrow-down-left');
  inn.onclick=async()=>{if(inn.disabled)return;inn.disabled=true;said.replaceChildren();
    try{const r=await engineCall('/v1/engine/deposit',{method:'POST',body:{amount:amt.value.trim()}});AWX.p=null;const v=await awxView(true);const d=v&&(v.deposits||[]).find((x)=>x.deposit_id===r.deposit_id);
      said.replaceChildren(note(aw('in_ok')+r.currency+' '+r.amount+' · ','ok'));said.firstChild.append(el('code','mono',r.deposit_id),' · ',d?awxBadge(d.bank):'');await o.reload()}
    catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{inn.disabled=false}};
  bar.append(el('h2','',aw('h')),el('div','awx-bar',[all,el('span','sub',aw('money_in')),amt,inn]),said);
  awxView(true).then((v)=>{if(!v||!v.airwallex.on)return;bar.hidden=false;
    if(v.caps)bar.insertBefore(el('p','sub',aw('caps')+(v.caps.company_used_cents/100).toFixed(2)+aw('of')+(v.caps.company_cents_day/100).toFixed(2)),bar.children[1])},()=>undefined);
  return bar}
`;
