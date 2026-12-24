// "Do not pay this" and "Take back" in the portal (24 Dec 2026, docs/withdraw.md): two quiet buttons under the signing
// button of a payment nobody signed yet, one confirming sentence, no passkey, since they only stop money. The engine says
// who may (GET /v1/engine/proposals/{id}/withdraw); the page offers nothing on its own idea of a role. A bill somebody
// said no to says so, with the way to open it again for the CFO or an owner. Names and reasons are text nodes only.

export const WITHDRAW_WORDS = {
  en: {
    no: "Do not pay this", back: "Take back", unknown: "Purser does not know who asked for this, so nobody can take it back.", undo: "Cancel", why: "Why, if you want to say", why_s: "Kept in the audit log.",
    no_s: "Nobody can sign it after this, and the invoice stays closed until the CFO or an owner opens it again.", no_go: "Yes, do not pay",
    back_s: "Nobody can sign this request after this. The invoice is ready again, for a new request.", back_go: "Yes, take it back",
    no_batch: "This closes the whole batch: none of its {n} payments can be signed, and their invoices stay closed until the CFO or an owner opens them again.", back_batch: "This takes back the whole batch of {n} payments. Their invoices are ready again.",
    no_done: "This is not paid.", back_done: "Taken back. Nothing is paid.", no_before: "{who} said no to it before, on {when}.", back_before: "{who} took it back before, on {when}.",
    said_no: "{who} said not to pay this on {when}.", said_back: "{who} took the payment request back on {when}. Nothing is paid.", someone: "Someone", s_no: "A person said not to pay it", s_back: "Taken back, not sent to sign", no_final: "“Do not pay this” is not final: the CFO or an owner can open it again.", closed: "Nothing is paid, and it stays closed until the CFO or an owner opens it again.",
    closed_h: "Not paid", open: "Open it again", open_s: "It is checked again from the start. Nothing is paid until somebody signs a new request.", open_done: "Open again. It was checked from the start.", wait_h: "Not checked yet", wait_s: "This was opened again, but Purser could not check it yet. Nothing is paid until it is checked.", wait_go: "Check it now",
    h_no: "{who} said: do not pay this", h_back: "{who} took the payment request back", h_open: "{who} opened it again", h_s: "Nothing is paid.", lost: "No answer came. Open the page again to see how it stands before you try once more.",
  },
  nl: {
    no: "Betaal dit niet", back: "Terugnemen", unknown: "Purser weet niet wie dit heeft aangevraagd, dus niemand kan het terugnemen.", undo: "Annuleren", why: "Waarom, als je dat wilt zeggen", why_s: "Blijft bewaard in het logboek.",
    no_s: "Niemand kan hem hierna nog tekenen, en de factuur blijft dicht tot de CFO of een eigenaar hem weer opent.", no_go: "Ja, niet betalen",
    back_s: "Niemand kan dit verzoek hierna nog tekenen. De factuur staat weer klaar voor een nieuw verzoek.", back_go: "Ja, terugnemen",
    no_batch: "Dit sluit de hele groep: geen van de {n} betalingen kan nog worden getekend, en de facturen blijven dicht tot de CFO of een eigenaar ze weer opent.", back_batch: "Dit neemt de hele groep van {n} betalingen terug. De facturen staan weer klaar.",
    no_done: "Dit wordt niet betaald.", back_done: "Teruggenomen. Er is niets betaald.", no_before: "{who} zei al nee, op {when}.", back_before: "{who} nam het al terug, op {when}.",
    said_no: "{who} zei op {when} dat dit niet betaald wordt.", said_back: "{who} nam het betaalverzoek terug op {when}. Er is niets betaald.", someone: "Iemand", s_no: "Niet betalen, zei een mens", s_back: "Teruggenomen, niet ter ondertekening", no_final: "“Betaal dit niet” is niet definitief: de CFO of een eigenaar kan hem weer openen.", closed: "Er is niets betaald, en hij blijft dicht tot de CFO of een eigenaar hem weer opent.",
    closed_h: "Niet betaald", open: "Weer openen", open_s: "Hij wordt opnieuw helemaal gecontroleerd. Er wordt niets betaald tot iemand een nieuw verzoek tekent.", open_done: "Weer open. Hij is opnieuw gecontroleerd.", wait_h: "Nog niet gecontroleerd", wait_s: "Deze is weer geopend, maar Purser kon hem nog niet controleren. Er wordt niets betaald tot hij gecontroleerd is.", wait_go: "Nu controleren",
    h_no: "{who} zei: betaal dit niet", h_back: "{who} nam het betaalverzoek terug", h_open: "{who} opende hem weer", h_s: "Er is niets betaald.", lost: "Er kwam geen antwoord. Open de pagina opnieuw om te zien hoe het ervoor staat voordat je het nog eens probeert.",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const WITHDRAW_JS = String.raw`
// --- Do not pay this, take back, open again (cloud/src/consoleWithdraw.ts) ------------------------------------------------
const WD_W=` + json(WITHDRAW_WORDS) + String.raw`;
const wdw=(k,v)=>{let s=WD_W[L.lang==='nl'?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
/** What a person said of this invoice's payment, in one sentence; '' when nobody did, or it no longer stands. w: the engine's withdrawn. Pure. */
const wdSaid=(w)=>w?wdw(w.as==='no'?'said_no':'said_back',{who:w.by||wdw('someone'),when:stamp(w.at)}):'';
/** How a bill stands after a person closed or took back its payment, for every screen: {say: the sentence, short: a row's few words, closed}; null when nobody did. i: the engine's view, or wdOn's. Pure. */
const wdState=(i)=>{const w=i&&i.withdrawn;return w?{say:wdSaid(w),short:wdw(w.as==='no'?'s_no':'s_back'),closed:!!w.closed}:null};
/** The read model's invoice with what the engine says a person said of it, while the two agree on where it stands. Pure. */
const wdOn=(i,mine)=>mine&&mine.withdrawn&&mine.status===i.status?Object.assign({},i,{withdrawn:mine.withdrawn}):i;
/** The same as a line of what happened: [words, sentence, tone], or null for another event. Pure. */
const wdHappened=(e)=>{const k={'ap.said_no':'h_no','ap.taken_back':'h_back','ap.reopened':'h_open'}[e.event];return k?[wdw(k,{who:(e.fields&&e.fields.by)||wdw('someone')}),k==='h_open'?'':wdw('h_s'),k==='h_no'?'no':false]:null};
/** The buttons and their form. show(p): for this proposal, once the engine said what this person may; null: nothing. */
function wdBox(moved){
  const box=el('div','wd');box.hidden=true;let turn=0;
  async function show(p){
    const n=++turn;box.hidden=true;box.replaceChildren();if(!p||p.status!=='PENDING_APPROVAL')return;
    const path=(id)=>'/v1/engine/proposals/'+encodeURIComponent(id)+'/withdraw';let may=null;
    try{may=await engineCall(path(p.id))}catch(e){return}
    if(n!==turn||!may||!(may.no||may.take_back||may.filer_known===false))return;
    const form=el('div','wd-form');form.hidden=true;const acts=el('div','wd-acts');
    const lines=Number(may.payments)||1;
    const offer=(as)=>{const b=btn(wdw(as==='no'?'no':'back'));b.dataset.act=as==='no'?'say_no':'take_back';b.onclick=()=>ask(b,as);return b};
    function ask(from,as){
      const k=as==='no'?'no':'back',i=el('textarea','field');i.maxLength=300;i.rows=2;i.autocomplete='off';
      const err=el('div','');err.setAttribute('role','status');
      const go=btn(wdw(k+'_go'),'danger'),undo=btn(wdw('undo'));go.dataset.act='confirm';undo.onclick=()=>{form.hidden=true;acts.hidden=false;from.focus()};
      go.onclick=async()=>{go.disabled=undo.disabled=i.disabled=true;err.replaceChildren();const reason=i.value.trim();
        try{const r=await engineCall(path(may.proposal),{method:'POST',body:Object.assign({as},reason?{reason}:{})});
          hoKeep(r.again?wdw(r.as==='no'?'no_before':'back_before',{who:r.by||wdw('someone'),when:stamp(r.at)}):wdw(k+'_done'),r.again?'info':'ok');await moved()}
        catch(e){if(e instanceof Expired)return;go.disabled=undo.disabled=i.disabled=false;err.replaceChildren(note(answerLost(e)?wdw('lost'):e.message,'bad'))}};
      form.replaceChildren(el('p','wd-say',lines>1?wdw(k+'_batch',{n:lines}):wdw(k+'_s')),fld(wdw('why'),i),el('p','fine',wdw('why_s')),el('div','acts',[go,undo]),err);form.hidden=false;acts.hidden=true;undo.focus()}
    acts.append(...[may.no?offer('no'):null,may.take_back?offer('take_back'):null].filter(Boolean));if(may.no)acts.append(el('p','fine wd-final',wdw('no_final')));box.replaceChildren(...[acts,may.filer_known===false?el('p','fine wd-who',wdw('unknown')):null,form].filter(Boolean));box.hidden=false}
  return {box,show}}
/** In the card's parts: right under the signing button, or last. */
const wdPlace=(kids,box)=>{const at=kids.findIndex((k)=>k&&k.classList&&k.classList.contains('acts'));kids.splice(at<0?kids.length:at+1,0,box);return kids};
/** Opened again, and no check of it finished since (src/policy/withdraw.ts reopenBill). Pure. */
const wdWaits=(i)=>!!i&&['needs_review','blocked','needs_vendor'].includes(i.status)&&(i.findings||[]).some((f)=>f.code==='reopened');
/** The card of an invoice a person said no to, or one opened again and not checked yet. o: payCard's own. */
function wdClosed(o){
  const w=o.inv.withdrawn,waits=wdWaits(o.inv),box=el('section','card panel pay');box.id='pay';const said=el('div','');said.setAttribute('role','status');
  let act=null;if(o.approve||o.owner){const b=btn(wdw(waits?'wait_go':'open'));b.dataset.act='reopen';act=el('div','',[waits?null:el('p','sub',wdw('open_s')),el('div','acts',[b])].filter(Boolean));
    b.onclick=async()=>{b.disabled=true;said.replaceChildren();try{const r=await engineCall('/v1/engine/invoices/'+encodeURIComponent(o.inv.id)+'/reopen',{method:'POST'}),not=wdWaits(r&&r.invoice);hoKeep(wdw(not?'wait_s':'open_done'),not?'info':'ok');await o.reread()}
      catch(e){if(e instanceof Expired)return;b.disabled=false;said.replaceChildren(note(answerLost(e)?wdw('lost'):e.message,'bad'))}}}
  box.replaceChildren(...[el('h2','',wdw(waits?'wait_h':'closed_h')),el('p','lead',waits?wdw('wait_s'):wdSaid(w)+' '+wdw('closed')),act,said].filter(Boolean));return box}
`;

export const WITHDRAW_CSS = `
.wd { margin-top: 12px; } .wd-acts { display: flex; flex-wrap: wrap; gap: 4px 18px; } .wd-acts[hidden] { display: none; } .wd-said { margin-bottom: 14px; } .wd-final { flex: 1 0 100%; margin: 0; }
.wd-form { border-top: 1px solid var(--border); padding-top: 14px; } .wd-form .wd-say { margin: 0 0 12px; max-width: 72ch; } .wd-form textarea { width: 100%; } .wd-form .fine { margin: 4px 0 0; } .wd-form .acts { margin-top: 14px; }
@media (max-width: 760px) { .wd-form .acts .btn { width: 100%; min-height: 44px; } .wd-acts { justify-content: center; } }
`;
