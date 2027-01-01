// A company's own invoice on its own page (24 Dec 2026): the useful answer instead of "Blocked" (./ownInvoice.ts), and
// "I paid this at my own bank", which closes the bill (./engine/outsideRoutes.ts).
//
// - ownBillCard: what Purser says of a sandbox company's own invoice. Only "pay" stands with a green check and with the form
//   to close it; "check" says what to ask the supplier; a hold is the finding's own card (./consoleWays.ts).
// - outsideCard: on any other open bill, a fold with the same form. On a closed bill: what a person said, and "Open it
//   again" with a reason. Never "paid by Purser". The engine's own view says what is offered (InvoiceView.outside).
//
// - draftCard: a fold beside them for an owner, on a bill that a batch at Airwallex holds back which these records do not have: "This draft
//   was deleted at the bank" (../../src/payouts/draftDeleted.ts). Airwallex is asked; its answer, or why not, is said as it is.
//
// An answer that was lost is not guessed: the page says so. What an invoice says is shown as text, never as markup.
import { OWN_WORDS } from "./ownInvoice.js";

export const OUTSIDE_WORDS = {
  en: {
    h: "Already paid another way?", lede: "Close it here and Purser never pays it. It stays in your books, and a second copy is still stopped.",
    how: "How it was paid", card: "By card", direct_debit: "By direct debit", own_bank: "From your own bank", day: "The day, if you know it", close: "Close this invoice", closed: "{id} is closed. Purser does not pay it.",
    done_h: "Paid another way", done_card: "Paid by card", done_direct_debit: "Paid by direct debit", done_own_bank: "Paid from your own bank", done_on: " on {day}", done_no_day: ", the day is not known", done_s: "A person said so on {day}. Purser does not pay it. It stays in your books, and a second copy is still stopped.",
    reopen: "Open it again", reopen_s: "Look at your bank first. Then it goes through every check again. If Purser pays it, someone signs for it, whatever the amount.", reopen_f: "Why you open it again", reopened: "{id} is open again.",
    gone_h: "Was it a draft that is gone?", gone_s: "Purser pays nothing of this invoice while batch {id} at Airwallex may hold it. Look in your bank first: once it was paid, this is not the way.", gone_b: "This draft was deleted at the bank", gone_a: "Purser asks Airwallex first. It pays nothing: the invoice goes through every rule and signature again.", gone_ok: "Batch {id} does not hold this invoice any more. Nothing was paid.",
    back: "Go back", e_how: "Choose how it was paid.", e_day: "Choose a day that has already been.", e_why: "Say in a few words why.",
    pay_s: "Nothing was found, and the account ending {n} is the one on your supplier list.", pay_sc: "An owner checked what was found, and the account ending {n} is the one on your supplier list.", pay_books: "It is in your books once you say it is paid.", paid_h: "Paid it?", paid_b: "I paid this at my own bank",
    check_do: "Call them on a number you already had.", list_b: "Your supplier list",
    st_pay: "Checked", st_check: "Stopped", st_hold: "Stopped", why_check: "Check this account first", n_pay: "Pay it at your own bank", home_h: "Pay these at your own bank", f_own: "Pay at your own bank", f_paid_elsewhere: "Paid another way", see: "Open",
  },
  nl: {
    h: "Al op een andere manier betaald?", lede: "Sluit hem hier, dan betaalt Purser hem nooit. Hij blijft in je boeken en een tweede exemplaar wordt nog steeds tegengehouden.",
    how: "Hoe hij betaald is", card: "Met een kaart", direct_debit: "Met automatische incasso", own_bank: "Vanaf je eigen bank", day: "De dag, als je die weet", close: "Sluit deze factuur", closed: "{id} is gesloten. Purser betaalt hem niet.",
    done_h: "Op een andere manier betaald", done_card: "Betaald met een kaart", done_direct_debit: "Betaald met automatische incasso", done_own_bank: "Betaald vanaf je eigen bank", done_on: " op {day}", done_no_day: ", de dag is niet bekend", done_s: "Dat zei iemand op {day}. Purser betaalt hem niet. Hij blijft in je boeken en een tweede exemplaar wordt nog steeds tegengehouden.",
    reopen: "Open hem weer", reopen_s: "Kijk eerst bij je bank. Dan gaat hij weer door alle controles. Betaalt Purser hem, dan tekent iemand ervoor, hoe klein het bedrag ook is.", reopen_f: "Waarom je hem weer opent", reopened: "{id} staat weer open.",
    gone_h: "Was het een concept dat weg is?", gone_s: "Purser betaalt niets van deze factuur zolang batch {id} bij Airwallex hem kan bevatten. Kijk eerst bij je bank: is hij betaald, dan is dit niet de weg.", gone_b: "Dit concept is bij de bank verwijderd", gone_a: "Purser vraagt het eerst aan Airwallex. Er wordt niets betaald: de factuur gaat weer door elke regel en handtekening.", gone_ok: "Batch {id} houdt deze factuur niet meer tegen. Er is niets betaald.",
    back: "Terug", e_how: "Kies hoe hij betaald is.", e_day: "Kies een dag die al geweest is.", e_why: "Zeg in een paar woorden waarom.",
    pay_s: "Er is niets gevonden, en de rekening die eindigt op {n} is die op je leverancierslijst.", pay_sc: "Een eigenaar keek na wat er gevonden was, en de rekening die eindigt op {n} is die op je leverancierslijst.", pay_books: "Hij staat in je boeken zodra je zegt dat hij betaald is.", paid_h: "Betaald?", paid_b: "Ik heb deze bij mijn eigen bank betaald",
    check_do: "Bel ze op een nummer dat je al had.", list_b: "Je leverancierslijst",
    st_pay: "Gecontroleerd", st_check: "Tegengehouden", st_hold: "Tegengehouden", why_check: "Controleer eerst deze rekening", n_pay: "Betaal hem bij je eigen bank", home_h: "Betaal deze bij je eigen bank", f_own: "Betaal bij je eigen bank", f_paid_elsewhere: "Anders betaald", see: "Openen",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const OUTSIDE_JS = String.raw`
${/* --- The company's own invoice, and paid outside Purser (cloud/src/consolePaidElsewhere.ts) ------------------------------ */""}
const OU_W=` + json(OUTSIDE_WORDS) + String.raw`,OW_W=` + json(OWN_WORDS) + String.raw`;
const ouw=(k,v)=>{let s=OU_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const oww=(k)=>OW_W[NL?'nl':'en'][k]??k;
${/** What Purser says of this company's own invoice: 'pay', 'check' or 'hold'; null for any other invoice. Pure. */ ""}
const ownSays=(i)=>{const s=i&&i.status==='blocked'&&i.own&&i.own.say;return s==='pay'||s==='check'||s==='hold'?s:null};
const ownPay=(i)=>ownSays(i)==='pay';
${/** The chip of such an invoice in a list; null for any other, and for one that a check really blocks. Pure. */ ""}
const OWN_IC={pay:['circle-check','ready'],check:['clock','needs_vendor'],hold:['triangle-alert','needs_review']};
function ownChip(i){const s=ownSays(i);if(!s||(s==='hold'&&(i.findings||[]).some((f)=>f&&f.level==='block'&&f.code!=='sandbox_real_iban')))return null;
  return el('span','st '+OWN_IC[s][1],[ic(OWN_IC[s][0]),ouw('st_'+s)])}
${/** What the checks found in a company's own bill besides its real account and its new supplier, which the answer says already, and what a person answered (./ownInvoice.ts). Any other invoice: everything. Pure. */ ""}
const ownDone=(i)=>{const fs=(i.findings||[]).filter(Boolean),done=fs.some((f)=>f.code==='cleared_by_person'&&f.level==='warn');return (f)=>f.level==='warn'&&(f.code==='cleared_by_person'||done&&!!f.cleared||f.code==='direct_debit'&&ownPay(i))};
const ownFindings=(i)=>{const fs=(i.findings||[]).filter(Boolean);return fs.some((f)=>f.code==='sandbox_real_iban')?fs.filter((f)=>f.code!=='sandbox_real_iban'&&f.code!=='new_supplier'&&!ownDone(i)(f)):fs};
${/** Where a bill can still be closed as paid another way (src/ap/paidElsewhere.ts CLOSABLE); once its payment is filed or made on this page, the card with the question goes. */ ""}
const ouOpen=(st)=>['blocked','needs_review','needs_vendor','ready'].includes(st);
${/** What the card shows: 'closed', 'offer', or null for nothing. o: InvoiceView.outside; may: may handle invoices. Pure. */ ""}
const outsideShows=(o,may)=>!o?null:o.closed?'closed':o.can_close&&may?'offer':null;
function ouSend(v,o,err){const at='/v1/engine/invoices/'+encodeURIComponent(v.id);
  return async(path,body,done,off)=>{for(const e of off)e.disabled=true;err.replaceChildren();
    try{await api(at+path,{method:'POST',body});hoKeep(done,'ok');await o.moved()}
    catch(e){if(e instanceof Expired)return;for(const f of off)f.disabled=false;err.replaceChildren(note(answerLost(e)?how('lost'):e.message,'bad'))}}}
${/** How it was paid and the day; first: the way that is chosen already. */ ""}
function ouForm(v,send,err,first,label){const set=el('fieldset','ou-how',el('legend','',ouw('how')));
  for(const w of ['own_bank','direct_debit','card']){const r=el('input','');r.type='radio';r.name='ou-how';r.value=w;if(w===first)r.checked=true;set.append(el('label','check',[r,el('span','',ouw(w))]))}
  const d=el('input','field');d.type='date';d.max=today;const go=btn(label,'primary');go.dataset.act='paid_elsewhere';
  go.onclick=()=>{const w=set.querySelector('input:checked');if(!w){err.replaceChildren(note(ouw('e_how'),'bad'));set.querySelector('input').focus();return}
    if((d.validity&&!d.validity.valid)||(d.value&&d.value>today)){err.replaceChildren(note(ouw('e_day'),'bad'));d.focus();return}
    send('/paid-elsewhere',Object.assign({how:w.value},d.value?{paid_on:d.value}:{}),ouw('closed',{id:v.id}),[go,d,...set.querySelectorAll('input')])};
  ${/* The button says what is chosen: "at my own bank" is not a card. */""}
  if(first)set.onchange=()=>{const w=set.querySelector('input:checked');go.textContent=w&&w.value===first?label:ouw('close')};
  return [set,fld(ouw('day'),d),el('div','acts',go)]}
${/** v: the engine's view of the invoice; o.may: a signed-in person who handles invoices; o.moved(): the page is read again. */ ""}
function outsideCard(v,o){
  const x=v&&v.outside,k=outsideShows(x,o.may);if(!k||k==='offer'&&ownPay(v))return null;
  const err=el('div','ho-err');err.setAttribute('role','status');const send=ouSend(v,o,err);let box;
  if(k==='closed'){const b=btn(ouw('reopen'));b.dataset.act='reopen';const c=x.closed;
    b.onclick=()=>{const f=el('div','ho-form'),i=el('textarea','field');i.rows=2;i.maxLength=300;i.autocomplete='off';i.id='ou-why';
      const go=btn(ouw('reopen'),'primary'),back=btn(ouw('back'));back.onclick=()=>{f.remove();err.replaceChildren();b.hidden=false;b.focus()};
      go.onclick=()=>{if(i.value.trim().length<3){err.replaceChildren(note(ouw('e_why'),'bad'));i.focus();return}send('/paid-elsewhere/reopen',{note:i.value.trim()},ouw('reopened',{id:v.id}),[go,back,i])};
      f.append(el('p','',ouw('reopen_s')),fld(ouw('reopen_f'),i),el('div','acts',[go,back]));b.hidden=true;b.after(f);i.focus()};
    box=el('section','card panel outside',[el('h2','',ouw('done_h')),el('p','lead',ouw('done_'+c.how)+(c.paid_on?ouw('done_on',{day:nb(day(c.paid_on))}):ouw('done_no_day'))+'.'),el('p','',ouw('done_s',{day:nb(day(String(c.at).slice(0,10)))})),o.may?b:null,err])}
  else box=el('details','card panel outside',[el('summary','',el('h2','',ouw('h'))),el('p','lead',ouw('lede')),...ouForm(v,send,err,'',ouw('close')),err]);
  box.id='outside';box.dataset.state=k;return box}
${/** An owner says that the batch which holds this bill back was a draft, deleted there: one button for each such batch. Null for anybody else, and where none does. */ ""}
function draftCard(v,o){const ids=(v&&v.outside&&v.outside.drafts)||[];if(!o.owner||!ids.length)return null;
  const err=el('div','ho-err');err.setAttribute('role','status');const send=ouSend(v,o,err),gos=ids.map((id)=>{const b=btn(ouw('gone_b')+(ids.length>1?' ('+id+')':''));b.dataset.act='draft_deleted';b.dataset.batch=id;return b});
  gos.forEach((b,k)=>{b.onclick=()=>send('/draft-deleted',{batch_id:ids[k]},ouw('gone_ok',{id:ids[k]}),gos)});
  const box=el('details','card panel outside',[el('summary','',el('h2','',ouw('gone_h'))),el('p','lead',ouw('gone_s',{id:ids.join(', ')})),el('p','',ouw('gone_a')),el('div','acts',gos),err]);box.id='draft-gone';return box}
${/** Every check passed: this one is paid at the company's own bank, and closed here once it is. Null for any other answer (./consoleWays.ts says those). */ ""}
function ownBillCard(v,o){
  if(!ownPay(v))return null;const said=el('div','ho-err');said.setAttribute('role','status');
  const can=o.may&&v.outside&&v.outside.can_close;
  const box=el('section','card panel own',[el('div','own-h',[el('span','own-ic',ic('circle-check')),el('h2','',oww('pay'))]),el('p','lead',ouw((v.findings||[]).some(ownDone(v))?'pay_sc':'pay_s',{n:v.account_ending||'…'})),
    ...(can?[el('h3','',ouw('paid_h')),el('p','',ouw('pay_books')),...ouForm(v,ouSend(v,o,said),said,'own_bank',ouw('paid_b'))]:[el('p','',ouw('pay_books'))]),said]);
  box.id='own-answer';return box}
${/** What to do about an own invoice that is not to be paid yet, as one line. */ ""}
const ownNext=(v)=>ownSays(v)==='check'?[oww(v.own.because),ouw('check_do')].join(' '):[heldWhy(v),heldNext(v)].filter(Boolean).join('. ')+'.';
`;

export const OUTSIDE_CSS = `
.outside h2, .own h2 { margin: 0 0 6px; } details.outside > summary { cursor: pointer; display: flex; align-items: center; gap: 8px; min-height: 32px; list-style: none; } details.outside > summary h2 { margin: 0; } details.outside[open] > summary { margin-bottom: 10px; } details.outside > summary::-webkit-details-marker { display: none; } details.outside > summary::after { content: ""; width: 7px; height: 7px; margin: -3px 0 0 2px; border: solid var(--muted); border-width: 0 2px 2px 0; transform: rotate(45deg); } details.outside[open] > summary::after { margin-top: 4px; transform: rotate(225deg); }
.signed-in #view :is(.outside, .own) p { margin: 0; max-width: 72ch; overflow-wrap: anywhere; } .signed-in #view .outside p.lead + p { margin-top: 8px; } .outside > .btn { margin-top: 14px; } .outside .btn[hidden] { display: none; }
.ou-how { border: 0; margin: 14px 0 12px; padding: 0; } .ou-how legend { padding: 0; font-weight: 600; font-size: 14px; } .ou-how label.check { align-items: center; margin: 0; min-height: 44px; border-bottom: 1px solid var(--border); } .ou-how input { width: 18px; height: 18px; margin: 0; flex: none; accent-color: var(--accent); }
:is(.outside, .own) .acts { margin-top: 14px; } .own-h { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; } .own-h h2 { margin: 0; } .own-ic { flex: none; display: grid; place-items: center; width: 36px; height: 36px; border-radius: 10px; background: var(--sunken); color: var(--ok); } .own h3 { margin: 20px 0 2px; font-size: 16px; }
@media (max-width: 760px) { :is(.outside, .own) .acts .btn, .outside > .btn { width: 100%; min-height: 44px; height: auto; white-space: normal; } :is(.outside, .own) .field { width: 100%; } }
`;
