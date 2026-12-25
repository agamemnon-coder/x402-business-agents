// A call about a held bill's account, noted (24 Dec 2026, the pilot's own bills): on the bill's page and on Call-backs.
// The person calls a number the company already had and notes what was said, with their passkey (src/policy/billCall.ts,
// GET /v1/engine/bill-calls, GET .../{id}, GET .../{id}/statement, POST .../{id}/note). It is a note: the bill stays held, nothing
// becomes payable, and the card says so. A "that is not our account" stands first on every bill that asks for the same
// account, for everyone who sees the bill. What a bill says is shown as text, never as markup.

export const BILL_CALL_WORDS = {
  en: {
    h: "Call the supplier", sec_h: "Bills to call about", sec_none: "No bill is held for its bank account now.",
    lede: "{vendor} asks for payment to an account ending in {n}. Call a number you already had, never the one on this bill, and ask: is this your account?",
    pick: "Which number do you call?", said: "What did they say?", THEIRS: "Yes, this is our account", NOT_THEIRS: "No, this is not our account", NO_ANSWER: "Nobody answered",
    save: "Note it with Face ID", key: "Set up Face ID for signing", key_s: "You sign this note, so set up Face ID for signing first. You do that once.", key_who: "You have no Face ID for signing here, so ask an owner or the CFO to make this call.", is_note: "This is a note. Purser pays nothing with it: you pay at your own bank.", is_note_other: "This is a note. Purser pays nothing with it.",
    again: "Do you pay this supplier with Purser later? Then call once more: that counts as a new check.",
    none: "There is no phone number of {vendor} that you had before this bill. Add one you know from somewhere else.", none_who: "There is no phone number of {vendor} that you had before this bill. An owner can add one here.",
    number: "Phone number", where: "Where you found it (a contract, an earlier paid bill; not this bill or a mail)", add: "Add this number",
    not_usable: "This number cannot be used, so it was not added: it is also on a bill with this account or in its mail, or the place you found it is a bill or a mail. Find another one.",
    done_THEIRS: "Noted: you called, and it is their account. The bill stays held here.", done_NOT_THEIRS: "Noted: this is not their account. Do not pay this bill. Purser says so first on every bill with this account.", done_NO_ANSWER: "Noted: nobody answered. Try again later.",
    notes: "What was noted", by: "by {person}", gone: "The signature under this note no longer checks out.", erased: "The contact was erased, so the signature under this note can no longer be checked.",
    denied: "{vendor} said on {day}: this is not our account number.", denied_other: "Another supplier, {vendor}, was asked about this same account number on {day} and said: this is not ours. This bill now asks for it in another name. Do not pay it before you have called.", noted_by: "Noted by {person}.",
    withdrawn: "Withdrawn on {day} by {person}.", withdrawn_gone: "It was withdrawn on {day}, but that signature no longer counts, so the warning is back.", withdrawn_h: "On {day} it was noted that {vendor} said: this is not our account number.", someone: "someone",
    wrong: "Noted by mistake? Another owner than the one who noted it can withdraw it.", withdraw: "Withdraw it with Face ID", withdraw_done: "Withdrawn. The note stays, with your name under it. This bill is still held.", withdraw_cancelled: "Face ID was cancelled. Nothing was withdrawn.", see: "Open {id}", cancelled: "Face ID was cancelled. Nothing was noted.", first: "Choose what they said first.",
  },
  nl: {
    h: "Bel de leverancier", sec_h: "Facturen waarover je belt", sec_none: "Er wordt nu geen factuur aangehouden om het rekeningnummer.",
    lede: "{vendor} vraagt om te betalen op een rekening die eindigt op {n}. Bel een nummer dat je al had, nooit het nummer op deze factuur, en vraag: is dit jullie rekening?",
    pick: "Welk nummer bel je?", said: "Wat zeiden ze?", THEIRS: "Ja, dit is onze rekening", NOT_THEIRS: "Nee, dit is niet onze rekening", NO_ANSWER: "Er nam niemand op",
    save: "Noteer met Face ID", key: "Stel Face ID in voor tekenen", key_s: "Je tekent deze notitie. Stel daarom eerst Face ID in voor tekenen. Dat doe je een keer.", key_who: "Je hebt hier geen Face ID om te tekenen. Vraag een eigenaar of de CFO om te bellen.", is_note: "Dit is een notitie. Purser betaalt hier niets mee: betalen doe je bij je eigen bank.", is_note_other: "Dit is een notitie. Purser betaalt hier niets mee.",
    again: "Betaal je deze leverancier later echt met Purser? Bel dan nog een keer: dat telt als nieuwe controle.",
    none: "Er is geen telefoonnummer van {vendor} dat je al had voor deze factuur. Voeg er een toe dat je ergens anders van kent.", none_who: "Er is geen telefoonnummer van {vendor} dat je al had voor deze factuur. Een eigenaar kan er hier een toevoegen.",
    number: "Telefoonnummer", where: "Waar je het vond (een contract, een eerder betaalde factuur; niet deze factuur of een mail)", add: "Voeg dit nummer toe",
    not_usable: "Dit nummer kan niet, dus het is niet toegevoegd: het staat ook op een factuur met deze rekening of in de mail erbij, of je vond het op een factuur of in een mail. Zoek een ander nummer.",
    done_THEIRS: "Genoteerd: je belde, en het is hun rekening. De factuur blijft hier aangehouden.", done_NOT_THEIRS: "Genoteerd: dit is niet hun rekening. Betaal deze factuur niet. Purser zegt dit voortaan als eerste bij elke factuur met deze rekening.", done_NO_ANSWER: "Genoteerd: er nam niemand op. Probeer het later nog eens.",
    notes: "Wat er genoteerd is", by: "door {person}", gone: "De handtekening onder deze notitie klopt niet meer.", erased: "Het contact is gewist, dus de handtekening onder deze notitie is niet meer na te kijken.",
    denied: "{vendor} zei op {day}: dit is niet ons rekeningnummer.", denied_other: "Een andere leverancier, {vendor}, is op {day} gevraagd naar ditzelfde rekeningnummer en zei: dit is niet van ons. Nu vraagt deze factuur erom onder een andere naam. Betaal niet voordat je hebt gebeld.", noted_by: "Genoteerd door {person}.",
    withdrawn: "Ingetrokken op {day} door {person}.", withdrawn_gone: "Dit is op {day} ingetrokken, maar die handtekening telt niet meer. De waarschuwing is dus terug.", withdrawn_h: "Op {day} is genoteerd dat {vendor} zei: dit is niet ons rekeningnummer.", someone: "iemand",
    wrong: "Per ongeluk genoteerd? Een andere eigenaar dan wie het noteerde kan het intrekken.", withdraw: "Trek het in met Face ID", withdraw_done: "Ingetrokken. De notitie blijft staan, met jouw naam eronder. Deze factuur blijft aangehouden.", withdraw_cancelled: "Face ID is geannuleerd. Er is niets ingetrokken.", see: "Open {id}", cancelled: "Face ID is geannuleerd. Er is niets genoteerd.", first: "Kies eerst wat ze zeiden.",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const BILL_CALL_JS = String.raw`
// --- A call about a held bill, noted (cloud/src/consoleBillCall.ts) --------------------------------------------------------
const BLC_W=` + json(BILL_CALL_WORDS) + String.raw`;
const blcw=(k,v)=>{let s=BLC_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const blcDay=(at)=>day(String(at).slice(0,10));
/** Somebody said before that this account is not theirs: first on the page, for everyone who sees the bill. o: { vendor: whose bill this is, owner: an owner with a passkey for signing, moved: after a withdrawal }. */
function billDenied(d,here,o){if(!d)return null;o=o||{};const other=!!(o.vendor&&o.vendor!==d.vendor),by=d.person||blcw('someone');
  const n=d.withdrawn?note(blcw('withdrawn_h',{vendor:d.vendor,day:blcDay(d.at)})+' '+blcw('noted_by',{person:by})+' '+blcw('withdrawn',{day:blcDay(d.withdrawn.at),person:d.withdrawn.person||blcw('someone')}),'info')
    :note(blcw(other?'denied_other':'denied',{vendor:d.vendor,day:blcDay(d.at)})+(d.person?' '+blcw('noted_by',{person:by}):''),'bad');n.id='account-denied';
  if(d.invoice_id&&d.invoice_id!==here){const a=el('a','',blcw('see',{id:d.invoice_id}));a.href='#/invoices/'+encodeURIComponent(d.invoice_id);n.append(' ',a)}
  if(d.withdrawn||!o.owner)return n;
  const box=el('div','denied-at',[n]),msg=el('div',''),go=btn(blcw('withdraw'),'','undo-2');msg.setAttribute('role','status');msg.setAttribute('aria-live','polite');go.dataset.act='withdraw_note';
  go.onclick=async()=>{go.disabled=true;try{const at='/v1/engine/bill-calls/'+encodeURIComponent(here),st=await engineCall(at+'/withdrawal?note='+encodeURIComponent(d.note_id));
      const k=await navigator.credentials.get({publicKey:{challenge:fromB64u(st.challenge),rpId:CFG.rpId,allowCredentials:(st.allow||[]).map((id)=>({type:'public-key',id:fromB64u(id)})),userVerification:'required',timeout:120000}});
      const r=await engineCall(at+'/withdraw',{method:'POST',body:{note_id:st.note_id,recorded_at:st.recorded_at,credential:signedOf(k)}});
      const next=billDenied(r.denied,here,o);box.replaceChildren(...[next,note(blcw('withdraw_done'),'ok')].filter(Boolean))}
    catch(e){go.disabled=false;if(!(e instanceof Expired))msg.replaceChildren(note(e&&e.name==='NotAllowedError'?blcw('withdraw_cancelled'):e.message,'bad'))}};
  box.append(el('p','fine',blcw('wrong')),el('div','row2',[go]),msg);return box}
/** One bill's card. b: one of GET /v1/engine/bill-calls; o.owner: may add a number; o.key: has a passkey for signing; o.may: may make one; o.listed: on Call-backs, so it names the bill. */
function billCallCard(b,o){
  const box=el('section',o.listed?'cbrow bill-call':'card panel bill-call'),msg=el('div','');if(!o.listed)box.id='bill-call';msg.setAttribute('role','status');msg.setAttribute('aria-live','polite');
  const say=(text,tone)=>msg.replaceChildren(note(text,tone)),fail=(e)=>{if(!(e instanceof Expired))say(e&&e.name==='NotAllowedError'?blcw('cancelled'):e.message,'bad')};
  const at='/v1/engine/bill-calls/'+encodeURIComponent(b.invoice_id);
  const radios=(name,legend,items)=>{const f=el('fieldset','cbout',[el('legend','',legend)]);for(const [v,label] of items){const r=el('input','');r.type='radio';r.name=name;r.value=v;r.id=name+'-'+v;if(items.length===1)r.checked=true;const l=el('label','',label);l.htmlFor=r.id;f.append(el('div','radio',[r,l]))}return f};
  const number=(c)=>[cbTel(c),' ',el('span','sub',(c.source_ref||tk('cs.cb.src.'+c.source,c.source)))];
  // No number to call: an owner puts one on file, with where it was found. The engine says whether it may be used for this call.
  const add=()=>{if(!o.owner)return [note(blcw('none_who',{vendor:b.vendor}),'warn')];
    const v=el('input','field');v.type='tel';v.maxLength=40;v.autocomplete='off';const w=el('input','field');w.maxLength=120;w.autocomplete='off';const go=btn(blcw('add'),'primary','check');
    go.onclick=async()=>{go.disabled=true;try{await engineCall('/v1/engine/supplier-contacts',{method:'POST',body:{vendor:b.vendor,kind:'phone',value:v.value.trim(),source:'master_data',source_ref:w.value.trim(),bill:b.invoice_id}});
        const now=(await engineCall(at)).bill;if(now){b=now;draw()}}
      catch(e){if(e&&e.code==='not_usable')say(blcw('not_usable'),'bad');else fail(e)}finally{go.disabled=false}};
    return [note(blcw('none',{vendor:b.vendor}),'warn'),el('div','form2',[fld(blcw('number'),v),fld(blcw('where'),w)]),el('div','row2',[go])]};
  // Nobody signs without a key of their own: it is made here, in a tap of its own (a phone asks for one passkey per tap).
  const first=()=>{if(!o.may)return [note(blcw('key_who'),'warn')];const go=btn(blcw('key'),'primary','scan-face');go.dataset.act='make_key';
    go.onclick=async()=>{go.disabled=true;try{const r=await approvalPasskey();o.key=true;draw();msg.replaceChildren(keyNote(r))}catch(e){go.disabled=false;fail(e)}};
    return [el('p','',blcw('key_s')),el('div','row2',[go])]};
  const call=()=>{const who=radios('bc-n-'+b.invoice_id,blcw('pick'),b.contacts.map((c)=>[c.contact_id,number(c)])),said=radios('bc-o-'+b.invoice_id,blcw('said'),['THEIRS','NOT_THEIRS','NO_ANSWER'].map((k)=>[k,blcw(k)])),go=btn(blcw('save'),'primary','scan-face');go.dataset.act='note_call';
    go.onclick=async()=>{const c=who.querySelector('input:checked'),x=said.querySelector('input:checked');if(!c){who.querySelector('input').focus();return}if(!x){say(blcw('first'),'warn');said.querySelector('input').focus();return}
      go.disabled=true;try{const st=await engineCall(at+'/statement?contact='+encodeURIComponent(c.value)+'&outcome='+encodeURIComponent(x.value));
        const k=await navigator.credentials.get({publicKey:{challenge:fromB64u(st.challenge),rpId:CFG.rpId,allowCredentials:(st.allow||[]).map((id)=>({type:'public-key',id:fromB64u(id)})),userVerification:'required',timeout:120000}});
        const r=await engineCall(at+'/note',{method:'POST',body:{contact_id:c.value,outcome:st.outcome,recorded_at:st.recorded_at,credential:signedOf(k)}});
        b=r.bill;draw();say(blcw('done_'+st.outcome),st.outcome==='THEIRS'?'ok':st.outcome==='NOT_THEIRS'?'bad':'info')}
      catch(e){go.disabled=false;fail(e)}};
    return [who,said,el('div','row2',[go])]};
  const notes=()=>b.notes.length?[el('h3','',blcw('notes')),el('ul','cbdone',b.notes.map((n)=>el('li','',[el('b','',blcw(n.outcome)),' · ',cbWhen(n.recorded_at),...(n.person?[' · '+blcw('by',{person:n.person})]:[]),...(n.contact_erased?[' · '+blcw('erased')]:n.stands?[]:[' · '+blcw('gone')]),...(n.withdrawn?[' · '+blcw(n.withdrawn.stands?'withdrawn':'withdrawn_gone',{day:blcDay(n.withdrawn.at),person:n.withdrawn.person||blcw('someone')})]:[])])))]:[];
  function draw(){const link=el('a','',b.vendor+' · '+(b.invoice_no||b.invoice_id));link.href='#/invoices/'+encodeURIComponent(b.invoice_id);
    box.replaceChildren(...[o.listed?el('h3','',link):el('h2','',blcw('h')),o.listed?billDenied(b.denied,b.invoice_id,{vendor:b.vendor}):null,el('p','',blcw('lede',{vendor:b.vendor,n:b.account_last4})),...(!b.contacts.length?add():o.key?call():first()),msg,...notes(),
      el('p','fine',blcw(ME&&ME.sandbox?'is_note':'is_note_other')),el('p','fine',blcw('again'))].filter(Boolean))}
  draw();return box}
/** The card's place on a bill's own page: filled once the engine answered, and empty where there is nothing to call about. */
function billCallAt(id,o){const at=el('div','bill-call-at');engineCall('/v1/engine/bill-calls/'+encodeURIComponent(id)).then((r)=>{const b=r.bill;if(b)at.replaceChildren(billCallCard(b,o))},(e)=>{if(!(e instanceof Expired))at.replaceChildren(note(e.message,'bad'))});return at}
/** Call-backs: every bill somebody should call about. */
const billCallList=(r,o)=>el('section','card panel',[el('h2','',blcw('sec_h')),...(r.bills.length?r.bills.map((b)=>billCallCard(b,Object.assign({listed:true},o))):[el('p','sub',blcw('sec_none'))])]);
`;

export const BILL_CALL_CSS = `
.bill-call-at:empty { display: none; } .bill-call { margin: 0 0 20px; } .bill-call h2 { margin: 0 0 6px; } .bill-call h3 { margin: 16px 0 6px; } .bill-call fieldset { margin-top: 12px; } #account-denied { margin: 0 0 16px; } .denied-at { margin: 0 0 16px; } .denied-at #account-denied { margin: 0 0 6px; }
@media (max-width: 760px) { .bill-call .row2 .btn { width: 100%; min-height: 44px; } }
`;
