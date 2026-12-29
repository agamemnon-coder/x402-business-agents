// Purser Cloud's console: the Airwallex actions (14 Nov). Kept in its own file and appended to the console's script, so
// the console's own pages change in four places only (cloud/src/console.ts, cloud/src/consoleUi.ts):
//   awxCard(id)          on an invoice: which bank, the payee's beneficiary id, the payee's bank check, the quote and the
//                        conversion for a shortfall, the transfer (id in full, copyable, its status live), the labels
//   awxSupplier(i, show) on an invoice waiting for a new supplier: the owner's check, then the CFO's passkey
//   awxBar(o)            on Invoices: "Pay all ready" (one batch, one signature) and "Money in" (a deposit simulation)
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
#pay { scroll-margin-top: 76px; } .awx-form label { display: grid; gap: 4px; font-size: 16px; } .awx-form.sup { gap: 14px; } .sup > :is(p, .acts) { margin: 0 !important; } .sup-a summary { cursor: pointer; padding: 6px 0; font-size: 16px; color: var(--muted); } .sup-a b { color: var(--text); font-weight: 600; } .sup-a label { margin: 8px 0 0; } .sup-l > :not(summary) { margin-top: 12px !important; } @media (max-width: 760px) { .sup .acts .btn { width: 100%; justify-content: center; } } .signed-in #view .sup .acts .btn { min-height: 52px; padding: 0 22px; font-size: 18px; border-radius: 13px; }
.awx-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 8px 0; }
.awx-bar input.field { width: 110px; }
@media (max-width: 600px) { .awx-bar { flex-direction: column; align-items: stretch; } .awx-bar input.field { width: 100%; } }
`;

export const AWX_JS = String.raw`
${/* --- Airwallex actions (cloud/src/awxActUi.ts) ---------------------------------------------------------------------- */""}
const AWX_W={
  en:{h:'Airwallex',awx:'Airwallex sandbox · test money',sim:'Simulated bank · test money',not_yet:'Not planned yet.',
    payee:'Payee (beneficiary id)',payee_bank:'Payee at',twin:'Twin at the simulated bank',check:'Payee bank check',quote:'Quote (shortfall only)',rate:'Rate',valid:'Valid until',
    conv:'Conversion',tr:'Transfer id',req:'Request id',hash:'Signed terms (SHA-256)',status:'Status',batch:'Batch',follow:'Follow the status',
    copy:'Copy',copied:'Copied',guest:'Read only. Airwallex actions run in a signed-in test company.',caps:'Used today at Airwallex: ',of:' of ',
    sup_h:'What to do now',sup_new:'Purser does not know this supplier yet. Check the account once, then sign.',sup_test:'This supplier is new to Purser, and it is a practice one with a test account. Check it once and sign with Face ID.',one:'{amt} to {name}, account ending in {l4}.',one_new:'This supplier is new. Purser puts it on file and pays it; you sign once.',one_b:'Sign with Face ID',one_send:'Send to be signed',sup_two:'Two people sign a new supplier: you, and then somebody else.',sup_lone:'Your company asks two people to sign a new supplier. You are the only one here who can sign, so invite a second person.',sup_sign:'Check and sign',sup_early:'Check it now, and sign first',how_t:'How you checked it',sup_done:'The supplier is on file now. This is its payment: look at it, and sign.',busy:'One moment',t_how:'Practice supplier, nobody to call',t_street:'Practice street 1',t_city:'Practice town',t_pc:'0000',sup_lede:'Did your company order this, and who did? Ask that person first. Registers, domain names and collection agencies often send bills nobody ordered. You need a phone number of this supplier that is not from the invoice or its e-mail. Call them to confirm the account; an e-mail can come from the fraudster. Then Purser asks the bank whose account it is, and the supplier is signed for.',sup_bad:'Write who you called, the number and where you had it from, such as: Kim, +31 40 555 01 42, from our contract. Fill in the address too.',
    how:'Whom you called, and on which number from your own records',street:'Street',city:'City',postcode:'Postcode',sup_go:'Check, then ask for the signature',nc_yes:'The bank says this account is in the supplier\'s name.',nc_no:'The bank could not say whose account this is.',nc_bad:'The bank does not confirm this account for the supplier. Call them on a number you already had before you pay.',nc_sim:'This is the stand-in bank: no real bank was asked.',
    pay_all:'Pay all ready',pay_all_none:'No invoice is ready to pay.',money_in:'Money in',amount:'Amount (USD)',in_go:'Simulate a deposit',
    batch_lede:'One signature over the batch total and every line.',sign:'Approve with passkey',in_ok:'Deposit booked: ',
    foot:'Purser Cloud · test money only: each payment runs at the Airwallex sandbox or on the simulated bank, approved with a passkey over the exact terms. No real money moves.',
    chip_title:'Test money only: payments run at the Airwallex sandbox or on the simulated bank inside Purser. No real money moves.',
    stand_awx:'This payment runs at the Airwallex sandbox, with test money. Nothing real is paid.'},
  nl:{h:'Airwallex',awx:'Airwallex-sandbox · testgeld',sim:'Nagebootste bank · testgeld',not_yet:'Nog niet gepland.',
    payee:'Begunstigde (beneficiary id)',payee_bank:'Begunstigde bij',twin:'Tweeling bij de nagebootste bank',check:'Controle bij de bank van de begunstigde',quote:'Koers (alleen het tekort)',rate:'Koers',valid:'Geldig tot',
    conv:'Omwisseling',tr:'Transfer-id',req:'Request-id',hash:'Getekende voorwaarden (SHA-256)',status:'Status',batch:'Batch',follow:'Volg de status',
    copy:'Kopieer',copied:'Gekopieerd',guest:'Alleen lezen. Airwallex-acties lopen in een ingelogd testbedrijf.',caps:'Vandaag gebruikt bij Airwallex: ',of:' van ',
    sup_h:'Wat je nu doet',sup_new:'Purser kent deze leverancier nog niet. Controleer de rekening één keer; daarna teken je.',sup_test:'Deze leverancier is nieuw voor Purser, en het is een oefenleverancier met een testrekening. Controleer hem één keer en teken met Face ID.',one:'{amt} aan {name}, rekening eindigt op {l4}.',one_new:'Deze leverancier is nieuw. Purser zet hem erbij en betaalt hem; jij tekent één keer.',one_b:'Teken met Face ID',one_send:'Stuur om te tekenen',sup_two:'Voor een nieuwe leverancier tekenen twee mensen: jij, en daarna iemand anders.',sup_lone:'In jouw bedrijf tekenen twee mensen voor een nieuwe leverancier. Jij bent hier de enige die kan tekenen, dus nodig iemand uit.',sup_sign:'Controleren en tekenen',sup_early:'Nu vast controleren, en als eerste tekenen',how_t:'Hoe je hem controleerde',sup_done:'De leverancier is nu bekend. Dit is de betaling: bekijk hem, en teken.',busy:'Een moment',t_how:'Oefenleverancier, niemand om te bellen',t_street:'Oefenstraat 1',t_city:'Oefenstad',t_pc:'0000 AA',sup_lede:'Heeft je bedrijf dit besteld, en wie dan? Vraag het die persoon eerst. Registers, domeinnamen en incassobureaus sturen vaak rekeningen die niemand heeft besteld. Je hebt een telefoonnummer van deze leverancier nodig dat niet uit de factuur of de e-mail erbij komt. Bel om de rekening te bevestigen; een e-mail kan van de fraudeur komen. Daarna vraagt Purser de bank van wie de rekening is, en wordt er voor de leverancier getekend.',sup_bad:'Schrijf wie je belde, het nummer en waar je dat vandaan had, zoals: Kim, 040 555 01 42, uit ons contract. Vul ook het adres in.',
    how:'Wie je belde, en op welk nummer uit je eigen administratie',street:'Straat',city:'Plaats',postcode:'Postcode',sup_go:'Controleer en vraag de handtekening',nc_yes:'De bank zegt dat deze rekening op naam van de leverancier staat.',nc_no:'De bank kon niet zeggen van wie deze rekening is.',nc_bad:'De bank bevestigt deze rekening niet voor de leverancier. Bel ze op een nummer dat je al had voordat je betaalt.',nc_sim:'Dit is de nagebootste bank: er is geen echte bank gevraagd.',
    pay_all:'Betaal alles wat klaarstaat',pay_all_none:'Geen factuur staat klaar om te betalen.',money_in:'Geld in',amount:'Bedrag (USD)',in_go:'Simuleer een storting',
    batch_lede:'Eén handtekening over het totaal en elke regel.',sign:'Goedkeuren met passkey',in_ok:'Storting geboekt: ',
    foot:'Purser Cloud · alleen testgeld: elke betaling loopt via de Airwallex-sandbox of de nagebootste bank, goedgekeurd met een passkey over de precieze voorwaarden. Er beweegt geen echt geld.',
    chip_title:'Alleen testgeld: betalingen lopen via de Airwallex-sandbox of de nagebootste bank binnen Purser. Er beweegt geen echt geld.',
    stand_awx:'Deze betaling loopt via de Airwallex-sandbox, met testgeld. Er wordt niets echts betaald.'}};
${/* When this company's Airwallex actions are on, the engine's fixed words about the stand-in bank no longer hold for */""}
${/* every payment: the footer, the chip and the "At work" lines say "the bank", and the Airwallex card says which one. */""}
var AWX_ON=false;
function awxLine(x){if(!AWX_ON||!x||typeof x.text!=='string')return x;return {...x,text:x.text.replace(/\bthe stand-in bank\b/g,'the bank').replace(/\bThe stand-in bank\b/g,'The bank').replace(/\bde nagebootste bank\b/g,'de bank').replace(/\bDe nagebootste bank\b/g,'De bank')}}
${/* The footer and the chip's title, in Airwallex's words while this company's Airwallex actions are on. */""}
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
${/* One invoice's Airwallex record. Its status is followed while the transfer is on its way (every 4 s, at most 10 times). */""}
function awxCard(id){
  const box=el('section','card panel awx');box.id='airwallex';
  let tries=0;
  async function draw(fresh){
    let v;try{v=await awxView(fresh)}catch(e){if(e instanceof Expired)return;v=null}
    if(!box.isConnected&&tries>0)return;
    if(!v){box.replaceChildren(el('h2','',aw('h')),note(aw('guest')));return}
    const r=(v.invoices||[]).find((x)=>x.invoice_id===id);
    const kids=[el('h2','',[aw('h'),' ',r&&r.bank?awxBadge(r.bank):null])];
    ${/* Off, and nothing of this invoice ran there: there is nothing to show (22 Dec 2026, the pilot walk). A record it left stays readable. */""}
    if(!v.airwallex.on&&(!r||(!r.payee&&!r.transfer))){box.hidden=true;return}
    box.hidden=false;if(!r||(!r.payee&&!r.transfer)){kids.push(el('p','sub',aw('not_yet')));box.replaceChildren(...kids);return}
    const pairs=[];
    if(r.payee){pairs.push([aw('payee'),awxId(r.payee.beneficiary_id)]);pairs.push([aw('payee_bank'),awxBadge(r.payee.bank)]);if(r.payee.twin)pairs.push([aw('twin'),awxId(r.payee.twin)])}
    if(r.name_check)pairs.push([aw('check'),nameSaid(r.name_check)]);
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
${/* Which bank this payment runs at, in the payment card (the fixed stand-in line until the record says otherwise). */""}
function awxBankNote(id){
  const n=el('p','fine',t('cs.eng.stand_in'));n.id='pay-bank';
  awxView(true).then((v)=>{const r=v&&(v.invoices||[]).find((x)=>x.invoice_id===id);if(r&&r.bank==='airwallex')n.textContent=aw('stand_awx')},()=>undefined);
  return n}
${/* What the payee's bank said of the account, in words, never its codes (src/airwallex/payeeName.ts nameCheckVerdict): yes; it */""}
${/* could not say; and every other answer is a no (another holder, no such account), never told as "could not say". */""}
const nameSaid=(n)=>aw(n.code==='VERIFIED'&&n.match==='FULL_MATCH'?'nc_yes':/^(CANNOT_VERIFY|EXTERNAL_SERVICE_UNAVAILABLE)$/.test(n.code)?'nc_no':'nc_bad')+(n.source==='airwallex'?'':' '+aw('nc_sim'));
${/* A new supplier from an invoice waiting for one (28 Dec 2026, the owner: "nearly always a new supplier; the first time that is simply */""}
${/* Face ID"): one short form and one button. The press records how the account was confirmed, has the payee's bank asked, and puts */""}
${/* the supplier's own terms on the card; show(proposal, bank's words, on) goes on with the signature from there. */""}
${/* What src/ap/vendors.ts asks of the answer (20 characters) is asked here first, in the page's language, with an example. */""}
${/* i.new_supplier: the engine's word. test_account: a published test account of a sandbox, so there is nobody to call: that is filled */""}
${/* in as it is, to be changed by the person. o.lone: two people sign a new supplier here, and only one can: said before the work. */""}
function awxSupplier(i,show,o){const N=i.new_supplier||{},test=!!N.test_account,lone=!!(N.two_people&&o&&o.lone);
  ${/* A practice supplier where one person signs (29 Dec 2026, the owner: "sign once and done, Purser does the rest"): no form and no */""}
  ${/* signature of its own (POST …/practice-supplier). The press puts it on file, asks for its payment, and signs that one: its terms */""}
  ${/* name the supplier, the account and the amount that stand here. When the engine says no, the form below is the way. */""}
  if(test&&!N.two_people&&o&&o.pay&&!o.form){const one=el('div','awx-form sup'),say=el('div','');say.setAttribute('role','status');const b=btn(aw(o.signs?'one_b':'one_send'),'primary','scan-face');b.id='sup-one';b.dataset.act='new_supplier';
    b.onclick=async()=>{if(b.disabled)return;b.disabled=true;b.lastChild.textContent=aw('busy');say.replaceChildren();
      try{if(S.via==='starter')await stepUp();await engineCall('/v1/engine/invoices/'+encodeURIComponent(i.id)+'/practice-supplier',{method:'POST',body:{how:aw('t_how'),street:aw('t_street'),city:aw('t_city'),postcode:aw('t_pc')}});AWX.p=null;await o.pay()}
      catch(e){if(e instanceof Expired)return;if(e.status===409&&one.isConnected){one.replaceWith(awxSupplier(i,show,Object.assign({},o,{form:true})));return}say.replaceChildren(note(e.message,'bad'))}
      finally{if(b.isConnected){b.disabled=false;b.lastChild.textContent=aw(o.signs?'one_b':'one_send')}}};
    one.append(el('p','lead',[el('b','',awxOne(i)),' ',aw('one_new')]),el('div','acts',[b]),say);return one}
  const box=el('div','awx-form sup');const said=el('div','');said.setAttribute('role','status');
  const field=(label,name,max,v)=>{const inp=el('input','field');inp.name=name;inp.maxLength=max;inp.autocomplete='off';if(test)inp.value=aw(v);return [el('label','',[label,inp]),inp]};
  const [lh,how]=field(aw(test?'how_t':'how'),'how',300,'t_how'),[ls,street]=field(aw('street'),'street',120,'t_street'),[lc,city]=field(aw('city'),'city',80,'t_city'),[lp,pc]=field(aw('postcode'),'postcode',20,'t_pc');
  const go=btn(aw(test?'sup_sign':'sup_go'),lone?'':'primary',test?'scan-face':'shield-check');go.dataset.act='new_supplier';
  go.onclick=async()=>{if(go.disabled)return;const bad=how.value.trim().length<20?how:[street,city,pc].find((x)=>!x.value.trim());if(bad){const d=bad.closest('details');if(d)d.open=true;said.replaceChildren(note(aw('sup_bad'),'bad'));return bad.focus()}
    go.disabled=true;go.lastChild.textContent=aw('busy');said.replaceChildren();
    try{const r=await engineCall('/v1/engine/invoices/'+encodeURIComponent(i.id)+'/supplier',{method:'POST',body:{how:how.value,street:street.value,city:city.value,postcode:pc.value}});
      ${/* Straight on to the passkey only for a test account whose name the bank confirmed; every other one is read first, and then signed. */""}
      const ok=r.name_check&&r.name_check.code==='VERIFIED'&&r.name_check.match==='FULL_MATCH';AWX.p=null;await show(r.proposal,r.name_check?note(nameSaid(r.name_check),r.name_check.source==='airwallex'?'ok':'info'):null,test&&ok&&!lone)}
    catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{go.disabled=false;go.lastChild.textContent=aw(test?'sup_sign':'sup_go')}};
  const adr=test?el('details','sup-a',[el('summary','',[aw('street')+', '+aw('city').toLowerCase()+': ',el('b','',street.value+', '+pc.value+' '+city.value)]),ls,lp,lc]):null,invite=lone?(()=>{const a=el('a','btn primary',[ic('users'),pmw('two_add')]);a.href='#/settings?at=people';a.id='sup-two';return a})():null;
  const form=[...(test?[]:[el('p','sub',aw('sup_lede'))]),lh,...(adr?[adr]:[ls,lc,lp]),el('div','acts',[go]),said];
  if(lone)box.append(el('p','lead',aw('sup_lone')),el('div','acts',[invite]),el('details','sup-a sup-l',[el('summary','',aw('sup_early')),...form]));
  else box.append(el('p','lead',aw(test?'sup_test':'sup_new')),...(N.two_people?[el('p','sub',aw('sup_two'))]:[]),...form);
  return box}
${/* The payment in one line, from the invoice as the engine read it. */""}
const awxOne=(i)=>aw('one').replace('{amt}',maI(i)).replace('{name}',String(i.vendor||'')).replace('{l4}',String(i.account_ending||i.iban_last4||'').slice(-4)||'?');
${/* Sign a proposal with the approval passkey (the same ceremony as the payment card), then answer what the engine says. */""}
async function awxSign(p){
  const eng=await engineStatus();
  ${/* The signer's own approval key (each approver has their own; only the CFO, or an owner of a company with no CFO, approves). */""}
  if(!(await me()).scopes.includes('approve'))throw new Error(t('cs.eng.cfo_approves'));
  const mine=eng&&eng.my_passkey;
  if(!mine)throw new Error(t('cs.eng.setup'));
  ${/* Through the browser's own payment dialog where it can (Secure Payment Confirmation, cloud/src/consoleSpc.ts), except */""}
  ${/* for a key with a post-quantum worker leg (./pqHybridUi.ts): that one signs through WebAuthn with its PRF, and the */""}
  ${/* body carries the leg's signature too (approvalBody), as on the payment card. */""}
  ${/* A high-risk payment whose Face ID is in, and is this person's: their security key signs the same terms (./keyStep.ts). */""}
  const key=keyStep(p,myKeyIds(eng))==='mine',allow=key?keyIds(p,eng).map((id)=>({type:'public-key',id:fromB64u(id)})):myAllow(eng,mine);
  if(key&&!allow.length)throw new Error(t('cs.sec.no_key'));
  await pqWraps();
  const legged=!key&&allow.some((a)=>!!pqLegOf(b64u(a.id)));
  ${/* What is on file for each supplier, read again (./everyone.ts signSay): a batch whose card was not drawn is not signed. */""}
  ${/* A rule change pays nobody: what it changes and its hash stand on the page that asks (./changeStep.ts). */""}
  if(p.kind!=='policy_change'){const say=BATCH_SAY.get(p);if(!say)throw new Error(evw('undrawn'));
    const moved=await say.again();if(moved)throw new Error(moved)}
  const c=await approvalCredential(p,allow,key||legged,pqExt());
  return engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id)+'/approve',{method:'POST',body:await approvalBody(c,p)})}
${/* What a person sees of a batch before the button (./batchCard.ts), from the engine's reading of the signed terms: what holds */""}
${/* for the whole of it, the totals, every line with its own warnings, and the SHA-256 that is signed. o.sign: the button, when */""}
${/* this person may sign; o.ids: this person's keys, once one of them signed; no button, and why, when a line cannot be shown or the batch cannot be signed. Each line shows the */""}
${/* supplier's account on file, and the button waits for it, as on the payment card. */""}
const BATCH_SAY=new WeakMap();
function batchAbove(p,o){const no=noSign(p)||(p.copy_held?pmw('twin_btn'):p.account_differs?t('av.account_differs'):null),card=batchView(p,undefined,!!o.sign),was=earlierOn(p),out=was==='out';let say=null;if(o.over&&card)ranOut([p],()=>card.isConnected,o.over);
  if(!no&&!out&&o.sign){say=signSay(signTerms(p),o.sign,{id:'sign-say-'+p.id,again:()=>signTerms(p),frees:mayFree,slots:fileSlots([...card.querySelectorAll('.bt-line')])});BATCH_SAY.set(p,say)}
  return [p.read_by_ai?aiLine(t('av.ai')):null,...warningsOf(p).map((w)=>note(w,'warn')),p.second_key?note(keyWords(p,o.ids||[]),'warn'):null,card,dl([[t('cs.eng.terms_hash'),p.terms_sha256,'mono']]),...(o.more||[]),
    say,no?note(no,'bad'):earlierNote(p,was),no||out?null:o.sign?el('div','acts',[o.sign]):o.wait||null].filter(Boolean)}
${/* On Invoices: Pay all ready (one batch, one signature) and Money in (a deposit on the bank's simulation). Owners only. */""}
function awxBar(o){
  ${/* Hidden until Airwallex says it is on for this company: a card about a bank that is off only raises questions. */""}
  const bar=el('div','card panel awx');bar.hidden=true;const said=el('div','');said.setAttribute('role','status');
  const all=btn(aw('pay_all'),'primary','wallet');
  all.onclick=async()=>{if(all.disabled)return;all.disabled=true;said.replaceChildren();
    try{const ev=await api('/v1/engine/invoices');const ready=(ev.items||[]).filter((x)=>x.payable&&x.status==='ready').map((x)=>x.id);
      ${/* A batch holds twenty: what this press leaves out is said. */""}
      const ids=ready.slice(0,20);
      if(!ids.length){said.replaceChildren(note(aw('pay_all_none')));return}
      const r=await engineCall('/v1/engine/batch',{method:'POST',body:{invoice_ids:ids}});AWX.p=null;
      const signer=((await me()).scopes||[]).includes('approve'),told=[...(ready.length>ids.length?[note(bts('cut',{n:ids.length,all:ready.length}),'info')]:[]),...(r.not_planned||[]).map((x)=>note(x.id+': '+x.reason,'warn'))];
      ${/* The card, with the next button for this person; a press goes on from what the engine answers (./batchStep.ts). */""}
      const card=(p,more,mine,words)=>{const sign=more?batchBtn(p,mine,aw('sign')):null,line=el('div','',words);
        if(sign)sign.onclick=()=>batchPress(p,sign,{draw:card,say:(n)=>line.replaceChildren(n),signed:(kids)=>said.replaceChildren(...kids),more:(n)=>said.append(n),done:async(a)=>{try{const held=await decidedBox(p.id,o.reload);if(held)said.replaceChildren(held,...(a.settled&&a.settled.error?[note(a.settled.error,'warn')]:[]))}finally{await o.reload()}}});
        said.replaceChildren(el('p','sub',aw('batch_lede')),...batchAbove(p,{sign,over:()=>{said.replaceChildren();return o.reload()},ids:mine,wait:signer?null:el('div','',[note(t('cs.sel.waits'),'info'),el('div','acts',[batchLink(p.id)])]),more:told}),line)};
      card(r.proposal,signer,signer?myKeyIds(await engineStatus()):[],[])}
    catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'),...((e.body&&e.body.not_planned)||[]).map((x)=>note(x.id+': '+x.reason,'warn')))}finally{all.disabled=false}};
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
