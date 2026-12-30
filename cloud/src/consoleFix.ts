// A person corrects what was read from an invoice, or types what could not be read (22 Dec 2026, the pilot walk, item 3;
// src/ap/correct.ts): one card on the invoice's page, phone first. It opens a form with every field as it stands, sends
// only what was changed, and then shows the invoice as the engine has it now.
//
// - Nothing here pays, approves or ends a hold: the server keeps what was read, runs every check again and holds the
//   invoice for a person. The card says so before anything is sent.
// - The account is never filled in: the page has only its last four characters. Left empty, it stays as it is.
// - A refusal is shown in the engine's words, with what was typed still in the form. An answer that was lost is said to
//   be lost, and the invoice is read again before anybody types it twice.
// - A credit note shows its amounts as a minus, everywhere this console lists or adds up invoices (maI, inC below).

export const FIX_WORDS = {
  en: {
    h: "Is something read wrong?", h_unread: "Purser could not read this", h_done: "Changed by a person", h_typed: "Typed by a person",
    lede: "Correct it here before it is paid. What was read stays beside it.", lede_unread: "Type the amounts yourself, or upload the PDF your supplier sent.",
    quiet: "Something read wrong?", first_cancel_payment: "Something read wrong? Cancel the payment first. Then you can correct it here.", first_reject_supplier: "Something read wrong? The new supplier waits for a signature. That has to be rejected first. Then you can correct it here.",
    open: "Correct what was read", open_unread: "Type it myself", again: "Read again", reading: "Reading it again. This can take a minute.", upload: "Upload the PDF",
    f_vendor: "Supplier", f_invoice_no: "Invoice number", f_credits_invoice_no: "Invoice it credits", f_issue_date: "Invoice date", f_due_date: "Due date", f_currency: "Currency", f_subtotal: "Amount before VAT", f_tax: "VAT", f_total: "Total", f_iban: "Bank account (IBAN)", f_bic: "BIC", f_reference: "Payment reference", f_credit_note: "Credit note",
    is_credit: "This is a credit note: the supplier owes you this", now: "Ending {n} now. Leave empty to keep it.", none_now: "None was read.", minus: "Type the amounts without a minus. Purser counts them as money you get back.",
    after: "Purser checks everything again and holds the invoice until an owner has compared it with the document. Another bank account also needs a call to the supplier, on a number you already had.",
    save: "Save and check again", cancel: "Cancel", saving: "Checking again", same: "You have not changed anything yet.", nothing: "nothing", yes: "yes", earlier: "differs earlier in the number",
    was: "Read as {v}", by: "{who}, {at}", saved: "Saved and checked again. It is stopped until an owner has compared it with the document.",
    unread_still: "Purser still could not read it. Nothing was changed.", read_now: "Purser read it this time. Check it below.",
    lost: "The answer did not arrive. The page shows what Purser has now. Look before you type it again.", lost_unread: "The answer did not arrive, so it is not known whether this was saved. Reload this page before you try again.",
    ev: "Corrected what was read", ev_typed: "Typed what could not be read", ev_s: "Changed: {f}.", by_person: "Typed by a person", credits: "Credits invoice", credit_h: "Credit note",
  },
  nl: {
    h: "Is er iets verkeerd gelezen?", h_unread: "Purser kon dit niet lezen", h_done: "Aangepast door een mens", h_typed: "Ingetypt door een mens",
    lede: "Verbeter het hier voordat er betaald wordt. Wat gelezen was blijft ernaast staan.", lede_unread: "Typ de bedragen zelf in, of upload de pdf die je leverancier stuurde.",
    quiet: "Iets verkeerd gelezen?", first_cancel_payment: "Iets verkeerd gelezen? Annuleer eerst de betaling. Daarna kun je het hier verbeteren.", first_reject_supplier: "Iets verkeerd gelezen? De nieuwe leverancier wacht op een handtekening. Die moet eerst worden afgewezen. Daarna kun je het hier verbeteren.",
    open: "Verbeter wat gelezen is", open_unread: "Ik typ het zelf", again: "Lees opnieuw", reading: "Purser leest hem opnieuw. Dit kan een minuut duren.", upload: "Upload de pdf",
    f_vendor: "Leverancier", f_invoice_no: "Factuurnummer", f_credits_invoice_no: "Crediteert factuur", f_issue_date: "Factuurdatum", f_due_date: "Vervaldatum", f_currency: "Valuta", f_subtotal: "Bedrag zonder btw", f_tax: "Btw", f_total: "Totaal", f_iban: "Bankrekening (IBAN)", f_bic: "BIC", f_reference: "Betalingskenmerk", f_credit_note: "Creditnota",
    is_credit: "Dit is een creditnota: je krijgt dit van de leverancier terug", now: "Eindigt nu op {n}. Laat leeg om hem te houden.", none_now: "Er is er geen gelezen.", minus: "Typ de bedragen zonder minteken. Purser telt ze als geld dat je terugkrijgt.",
    after: "Purser controleert alles opnieuw en houdt de factuur aan tot een eigenaar hem met het document heeft vergeleken. Bij een andere bankrekening moet je ook de leverancier bellen, op een nummer dat je al had.",
    save: "Bewaar en controleer opnieuw", cancel: "Annuleren", saving: "Purser controleert opnieuw", same: "Je hebt nog niets aangepast.", nothing: "niets", yes: "ja", earlier: "verschilt eerder in het nummer",
    was: "Gelezen als {v}", by: "{who}, {at}", saved: "Bewaard en opnieuw gecontroleerd. Hij wordt tegengehouden tot een eigenaar hem met het document heeft vergeleken.",
    unread_still: "Purser kon hem nog steeds niet lezen. Er is niets veranderd.", read_now: "Purser kon hem nu wel lezen. Controleer hem hieronder.",
    lost: "Het antwoord kwam niet aan. De pagina toont wat Purser nu heeft. Kijk eerst voordat je het opnieuw typt.", lost_unread: "Het antwoord kwam niet aan, dus het is niet bekend of dit bewaard is. Laad deze pagina opnieuw voordat je het nog eens probeert.",
    ev: "Verbeterde wat gelezen was", ev_typed: "Typte in wat niet te lezen was", ev_s: "Aangepast: {f}.", by_person: "Ingetypt door een mens", credits: "Crediteert factuur", credit_h: "Creditnota",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const FIX_JS = String.raw`
${/* --- Correct what was read (cloud/src/consoleFix.ts) -------------------------------------------------------------------- */""}
const FX_W=` + json(FIX_WORDS) + String.raw`;
const fxw=(k,v)=>{let s=FX_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/* A credit note is money owed back: its amount is a minus on every row (maI) and in every sum (inC, in cents). */""}
const isCn=(i)=>!!i&&(i.doc_kind==='credit_note'||!!i.credit_note);
const inC=(i)=>isCn(i)?-toCents(i.total):toCents(i.total);
const maI=(i,v)=>{const x=v===undefined?i.total:v,s=ma(i.currency,x);return isCn(i)&&toCents(x)>0?'-'+s:s};
const FX_FIELDS=['vendor','invoice_no','credits_invoice_no','issue_date','due_date','currency','subtotal','tax','total','iban','bic','reference'];
${/** An amount as the form shows it, in the page's own notation ("1234,56" in Dutch). */ ""}
const fxAmt=(v)=>NL?String(v||'').replace('.',','):String(v||'');
${/** The fields as they stand, as the form starts with them; the account is never among them. */ ""}
function fxNow(i,mine){const r=mine.reading||{};return {vendor:i.vendor||'',invoice_no:i.invoice_no||'',credits_invoice_no:mine.credit_note?mine.credit_note.of:'',issue_date:i.issue_date||'',due_date:i.due_date||'',currency:i.currency||'',subtotal:fxAmt(r.subtotal),tax:fxAmt(r.tax),total:fxAmt(i.total),iban:'',bic:r.bic||'',reference:r.reference||''}}
${/** Only what a person changed: what they left alone is not sent, and stays as it was read. */ ""}
const fxChanged=(was,typed)=>{const out={};for(const k of Object.keys(typed)){const v=String(typed[k]).trim();if(v!==String(was[k]||'').trim()&&!(k==='iban'&&!v))out[k]=v}return out};
${/** The line in "what happened": [title, sentence]. f: the event's fields (src/engine/events.ts ap.corrected). */ ""}
const fixSaid=(f)=>{const ks=String((f&&f.fields)||'').split(',').filter((k)=>FX_W.en['f_'+k]);return [fxw(f&&f.typed?'ev_typed':'ev'),ks.length?fxw('ev_s',{f:ks.map((k)=>{const w=fxw('f_'+k);return /^(BIC|IBAN)/.test(w)?w:w.charAt(0).toLowerCase()+w.slice(1)}).join(', ')}):'']};
${/* What a correction said, kept over the page's own redraw: shown once, on the page and in the session it belongs to. */""}
let FX_SAID=null;
const fxVal=(f,v)=>!v?fxw('nothing'):f==='credit_note'?fxw('yes'):f==='iban'?String(v).replace('differs earlier in the number',fxw('earlier')):/_date$/.test(f)?day(v):['subtotal','tax','total'].includes(f)?amount(v):String(v);
${/** One line for each field a person changed: what it is now, and what was read. typed: nothing was read. */ ""}
const fxList=(fields,typed)=>el('ul','fx-was',fields.map((f)=>el('li','',[el('b','',fxw('f_'+f.field)+': '),el('span','',fxVal(f.field,f.now)),typed&&!f.read?null:el('span','sub',fxw('was',{v:fxVal(f.field,f.read)}))].filter(Boolean))));
const FX_SIGNED={'supplier':'vendor','invoice number':'invoice_no','invoice date':'issue_date','due date':'due_date','currency':'currency','amount before VAT':'subtotal','VAT':'tax','total':'total','bank account':'iban','BIC':'bic','payment reference':'reference','credit note':'credit_note','invoice it credits':'credits_invoice_no'};
${/** The fields in the words of the hold (src/ap/correct.ts correctedFinding), which are what a passkey signs: every one of them, or null when any part of the text is not one. */ ""}
function fxSigned(s){
  const m=/^(a person changed what was read|Purser could not read this document, and a person typed what is on it): (.+?)(?: \(\d+ corrections\))?\. What was read stays beside it\. A person compares it with the document before anything is paid$/.exec(String(s||''));if(!m)return null;
  const one=/^([A-Za-z ]+): read (nothing|\u201c[^\u201c\u201d]*\u201d), now (nothing|\u201c[^\u201c\u201d]*\u201d)(?:; |$)/,v=(x)=>x==='nothing'?'':x.slice(1,-1),fields=[];let rest=m[2];
  while(rest){const x=one.exec(rest);if(!x||!Object.hasOwn(FX_SIGNED,x[1]))return null;fields.push({field:FX_SIGNED[x[1]],read:v(x[2]),now:v(x[3])});rest=rest.slice(x[0].length)}
  return {typed:m[1].startsWith('Purser'),fields}}
${/**
 * Where the correction stands: 'card' (it is held, and what was read can be put right: beside the payment), 'quiet' (it
 * can, and nothing is wrong: one line under the invoice), 'first' (one line that says what comes first) or null. Whether
 * it can, and what comes first, is the server's answer (fix.can, fix.first), never worked out here.
 */ ""}
function fixPlace(mine,may){const x=mine&&mine.fix;if(!x)return null;
  if(!x.can)return x.first&&may&&FX_W.en['first_'+x.first]?'first':null;
  if(cnIn(mine))return may?'quiet':null;
  return x.unread||['needs_review','blocked'].includes(mine.status)?may||x.unread||x.times.length?'card':null:may?'quiet':null}
${/** The line under the invoice: the way into the form, or what comes first. */ ""}
function fixLine(i,mine,o){const at=fixPlace(mine,o.may);return at==='quiet'?fixCard(i,mine,{...o,quiet:true}):at==='first'?el('p','fine fx-first',fxw('first_'+mine.fix.first)):null}
${/** The card: i is the read model's invoice, mine the engine's view; o.may: this person may correct it; o.listed: the hold's own card lists the fields already; o.quiet: one line until it is opened; o.moved(): read it all again. */ ""}
function fixCard(i,mine,o){
  const x=mine&&mine.fix;if(fixPlace(mine,o.may)!==(o.quiet?'quiet':'card'))return null;
  const said=FX_SAID;FX_SAID=null;
  const box=el('section',o.quiet?'fix fix-quiet':'card panel fix'),at=location.hash,body=el('div','fx-b'),msg=el('div','fx-msg');box.id='fix';msg.setAttribute('role','status');
  const say=(text,tone)=>msg.replaceChildren(...(text?[note(text,tone)]:[]));
  const last=x.times[x.times.length-1];
  ${/* Typed from a document nobody could read: there is nothing to say it was read as. */""}
  const typed=mine.read_by==='person'||i.read_by==='person';
  const head=()=>[el('h2','',fxw(x.unread?'h_unread':last?typed?'h_typed':'h_done':'h')),
    x.fields.length&&!o.listed?fxList(x.fields,typed):null,
    last?el('p','fine',x.times.map((t)=>fxw('by',{who:t.by,at:stamp(t.at)})).join('; ')):null];
  const may=x.can&&o.may;
  const keep=async(text,tone)=>{FX_SAID={at,by:S&&S.token,text,tone};await o.moved()};
  const lost=async()=>{try{await keep(fxw('lost'),'warn')}catch(e){if(e instanceof Expired)throw e;FX_SAID=null;say(fxw('lost_unread'),'warn')}};
  function shut(focus){
    if(o.quiet){box.className='fix fix-quiet';const q=el('button','fx-q',fxw('quiet'));q.type='button';q.onclick=()=>form();body.replaceChildren(q);if(focus)q.focus();return}
    const open=btn(fxw(x.unread?'open_unread':'open'),x.unread?'primary':'');open.onclick=()=>form();
    const again=x.again?btn(fxw('again'),'','refresh-cw'):null;
    if(again)again.onclick=async()=>{open.disabled=again.disabled=true;say(fxw('reading'));
      try{const r=await api('/v1/engine/invoices/'+encodeURIComponent(i.id)+'/read-again',{method:'POST',body:{}});
        if(r.read){await keep(fxw('read_now'));return}open.disabled=again.disabled=false;say(fxw('unread_still'),'warn')}
      catch(e){if(e instanceof Expired)throw e;if(answerLost(e)){await lost();return}open.disabled=again.disabled=false;say(e.message,'bad')}};
    const up=x.unread?el('a','btn',fxw('upload')):null;if(up)up.href='#/invoices';
    body.replaceChildren(...[...head(),may?el('p','fx-l',fxw(x.unread?'lede_unread':'lede')):null,may?el('div','acts',[open,up,again].filter(Boolean)):null].filter(Boolean));if(focus)open.focus()}
  function form(){
    say('');box.className='card panel fix';const was=fxNow(i,mine),cn=isCn(mine)||isCn(i),ins={},last4=String(i.iban_last4||mine.account_ending||'');
    const field=(k)=>{const inp=el('input','field');inp.id='fx-'+k;inp.value=was[k];inp.autocomplete='off';
      if(/_date$/.test(k))inp.type='date';else{inp.type='text';inp.maxLength={vendor:120,currency:3,subtotal:20,tax:20,total:20,iban:42,bic:11,reference:140}[k]||80}
      if(['subtotal','tax','total'].includes(k))inp.inputMode='decimal';if(k==='iban'||k==='bic'||k==='currency'){inp.spellcheck=false;inp.autocapitalize='characters'}
      ins[k]=inp;const f=fld(fxw('f_'+k),inp);f.className='fx-f fx-'+k;
      if(k==='iban'){const h=el('span','fine',last4?fxw('now',{n:last4}):fxw('none_now'));h.id='fx-iban-h';inp.setAttribute('aria-describedby',h.id);f.append(h)}
      return f};
    const cb=el('input','');cb.type='checkbox';cb.id='fx-credit_note';const cl=el('label','fx-cn',[cb,el('span','',fxw('is_credit'))]);cl.htmlFor=cb.id;
    const all=Object.fromEntries(FX_FIELDS.map((k)=>[k,field(k)])),min=el('p','fine fx-min',fxw('minus'));
    const credit=()=>{const on=cn||cb.checked;all.credits_invoice_no.hidden=min.hidden=!on};cb.onchange=credit;credit();
    const go=btn(fxw('save'),'primary'),no=btn(fxw('cancel'));go.type='submit';no.onclick=()=>{say('');shut(true)};
    const f=el('form','fx-form',[el('div','fx-g',FX_FIELDS.map((k)=>all[k])),cn?null:cl,min,el('p','fine',fxw('after')),el('div','acts',[go,no])].filter(Boolean));f.noValidate=true;
    f.onsubmit=async(ev)=>{ev.preventDefault();if(go.disabled)return;
      const typed={};for(const k of FX_FIELDS)if(!all[k].hidden)typed[k]=ins[k].value;
      const fields=fxChanged(was,typed);if(!cn&&cb.checked)fields.credit_note=true;
      if(!Object.keys(fields).length){say(fxw('same'));ins.vendor.focus();return}
      const lock=(b)=>{for(const e of f.querySelectorAll('input,button'))e.disabled=b};lock(true);say(fxw('saving'));
      try{await api('/v1/engine/invoices/'+encodeURIComponent(i.id)+'/correction',{method:'POST',body:fields});await keep(fxw('saved'))}
      catch(e){if(e instanceof Expired)throw e;if(answerLost(e)){await lost();return}lock(false);say(cap(e.message)+(/[.!?]$/.test(e.message)?'':'.'),'bad')}};
    body.replaceChildren(el('h2','',fxw(x.unread?'open_unread':'open')),f);ins.vendor.focus()}
  shut(false);box.append(body,msg);
  if(said&&S&&said.by===S.token&&said.at===at)say(said.text,said.tone);
  return box}
`;

export const FIX_CSS = `
.fx-q { appearance: none; border: 0; background: none; padding: 0; min-height: 44px; font: inherit; font-size: 14px; color: var(--muted); text-decoration: underline; text-underline-offset: 3px; cursor: pointer; } .fx-q:hover { color: var(--text); } .fix-quiet, .fx-first { margin: 0; }
.fix h2 { margin: 0 0 6px; } .fix .fx-l { margin: 0; color: var(--muted); } .fix .acts { margin-top: 12px; flex-wrap: wrap; } .fx-msg p { margin: 12px 0 0; }
.fx-was { list-style: none; margin: 8px 0; padding: 0; } .fx-was li { padding: 7px 0; border-top: 1px solid var(--border); overflow-wrap: anywhere; } .fx-was li .sub { display: block; }
.fx-g { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 10px; } .fx-g [hidden], .fx-min[hidden] { display: none; } .fx-f label { display: block; margin: 0 0 4px; font-size: 13px; color: var(--muted); } .fx-f .fine { display: block; margin: 4px 0 0; }
.fx-f .field { width: 100%; min-width: 0; min-height: 44px; font-size: 16px; } .fx-vendor, .fx-iban { grid-column: 1 / -1; } .fx-cn { display: flex; gap: 10px; align-items: center; min-height: 44px; margin-top: 8px; } .fx-cn input { width: 20px; height: 20px; flex: none; }
@media (max-width: 760px) { .fix .acts .btn { width: 100%; min-height: 44px; } }
@media (max-width: 340px) { .fx-g { grid-template-columns: minmax(0, 1fr); } }
`;
