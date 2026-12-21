// The note on a signed payment's page (21 Dec 2026, owner-directed): amount, payee, invoice, masked account, which
// signatures it carries, when, and the fingerprint of its exact terms, with Share, Print and Check. The fields are the
// engine's (src/policy/signedNote.ts, on GET /v1/engine/proposals/{id} as `signed_note`).
//
// The drawing itself (weave, seal, serial) is the site's own module, shared by the homepage, the pilot and this page. It
// is not here: this file leaves it a named slot. A script on this page that defines
//     purserNote(fields, { lang, words }) -> Element
// fills <div data-slot="signed-note">; `fields` is a SignedNote as the engine sent it, `words` the lines below already in
// the page's language ({ amount, to, detail, signed, at, sandbox, serial }). Until then, or when it throws, the same lines
// stand there as a plain card. The buttons are this file's either way: the note never decides what Check says.
//
// Check works the fingerprint out again in this browser, from the payment's terms (avCheck, cloud/src/approveView.ts, as
// the approval screen does), and compares it with the one on the note and every field the note shows with the terms.

import { APPROVE_TERMS_JS } from "./approveView.js";

export const NOTE_WORDS = {
  en: {
    h: "Signed", to: "to {payee}", inv: "Invoice {no}", due: "due {day}", acct: "account ending {last4}",
    s1: "Signed with a passkey", s_post_quantum: "a post-quantum key", s_security_key: "a security key", s_second_person: "a second person's passkey", and: " and ", sandbox: "Sandbox. Test money, not legal tender.",
    share: "Share", print: "Print", check: "Check", copied: "Copied. Paste it where you want to share it.", fp: "Fingerprint",
    ok: "It matches. This browser worked the fingerprint out again from the payment's terms, and it is the one that was signed.", bad: "It does not match. Don't rely on this note. Tell whoever manages Purser.", busy: "Checking", aria: "Signed payment note",
  },
  nl: {
    h: "Getekend", to: "aan {payee}", inv: "Factuur {no}", due: "vervalt {day}", acct: "rekening eindigt op {last4}",
    s1: "Getekend met een passkey", s_post_quantum: "een post-quantumsleutel", s_security_key: "een beveiligingssleutel", s_second_person: "de passkey van een tweede persoon", and: " en ", sandbox: "Sandbox. Testgeld, geen wettig betaalmiddel.",
    share: "Delen", print: "Afdrukken", check: "Controleren", copied: "Gekopieerd. Plak het waar je het wilt delen.", fp: "Vingerafdruk",
    ok: "Het klopt. Deze browser heeft de vingerafdruk opnieuw berekend uit de betaling, en het is precies wat er getekend is.", bad: "Het klopt niet. Vertrouw niet op dit bewijs en meld het aan wie Purser beheert.", busy: "Controleren", aria: "Bewijs van een getekende betaling",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const NOTE_JS = String.raw`
// --- The note of a signed payment (cloud/src/consoleNote.ts) -----------------------------------------------------------
const SN_W=` + json(NOTE_WORDS) + String.raw`;
const sn=(k,v)=>{let s=SN_W[NL?'nl':'en'][k]??SN_W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
// The exact terms, read and hashed by this page itself; the approval screen's own code, in a scope of its own.
const snTerms=(()=>{` + APPROVE_TERMS_JS + String.raw`;return {check:avCheck}})();
const snWords=(n)=>{const ks=n.signatures.filter((s)=>s!=='passkey').map((s)=>sn('s_'+s));
  return {amount:ma(n.currency,n.amount),to:sn('to',{payee:n.payee}),detail:[n.invoice_no?sn('inv',{no:n.invoice_no}):'',n.due?sn('due',{day:day(n.due)}):'',n.account_ending?sn('acct',{last4:n.account_ending}):''].filter(Boolean).join(', '),
    signed:[sn('s1'),...ks].reduce((a,k,i,all)=>i===0?k:a+(i===all.length-1?sn('and'):', ')+k,''),at:stamp(n.signed_at),sandbox:sn('sandbox'),serial:n.terms_sha256.slice(0,12).toUpperCase().replace(/(.{4})(?=.)/g,'$1 ')}};
function snPlain(n,w){return el('div','snote',[el('div','sn-top',[el('b','','Purser'),el('span','sn-no',w.serial)]),el('p','sn-amt',w.amount),el('p','sn-to',w.to),w.detail?el('p','m',w.detail):null,el('p','sn-by',w.signed),el('p','m',w.at),el('p','m sn-sb',w.sandbox)])}
// Every value the note shows is in the terms that hash to the fingerprint; when it was signed and with which keys are the approval's.
const snSame=(n,t)=>String(t.amount)===n.amount&&String(t.currency)===n.currency&&[t.beneficiary_name,t.vendor,t.payee].includes(n.payee)&&(!n.invoice_no||[t.invoice_no,t.invoice].includes(n.invoice_no))&&(!n.account_ending||String(t.iban_last4||t.account||'').replace(/[^A-Za-z0-9]/g,'').endsWith(n.account_ending));
function signedNote(n){
  const w=snWords(n),slot=el('div','');slot.dataset.slot='signed-note';
  let art=null;try{const f=typeof purserNote==='function'?purserNote:window.purserNote;art=typeof f==='function'?f(n,{lang:NL?'nl':'en',words:w}):null}catch(e){art=null}
  slot.append(art instanceof Element?art:snPlain(n,w));
  const said=el('div','');said.setAttribute('role','status');
  const share=btn(sn('share'),'','arrow-up-right'),print=btn(sn('print'),'','file-text'),check=btn(sn('check'),'','shield-check');
  const text=[w.amount+' '+w.to,w.detail,w.signed+', '+w.at,sn('fp')+': '+n.terms_sha256,w.sandbox].filter(Boolean).join('\n');
  share.onclick=async()=>{try{if(navigator.share){await navigator.share({title:'Purser',text});return}await navigator.clipboard.writeText(text);said.replaceChildren(note(sn('copied')))}catch(e){if(e&&e.name!=='AbortError')said.replaceChildren(note(text))}};
  print.onclick=()=>{document.body.classList.add('print-note');const done=()=>{document.body.classList.remove('print-note');window.removeEventListener('afterprint',done)};window.addEventListener('afterprint',done);window.print()};
  check.onclick=async()=>{check.disabled=true;said.replaceChildren(el('p','m',sn('busy')));
    try{const id=encodeURIComponent(n.proposal_id);const [v,p]=await Promise.all([engineCall('/v1/engine/proposals/'+id+'/terms'),engineCall('/v1/engine/proposals/'+id)]);
      const r=await snTerms.check(v,p.proposal);const ok=r.ok&&r.hash===n.terms_sha256&&snSame(n,r.terms);said.replaceChildren(note(sn(ok?'ok':'bad'),ok?'ok':'bad'))}
    catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{check.disabled=false}};
  const box=el('section','card panel signed-note',[el('h2','',sn('h')),slot,el('div','acts',[share,print,check]),said,el('details','',[el('summary','',sn('fp')),el('code','mono sn-fp',n.terms_sha256)])]);
  box.id='signed-note';box.setAttribute('aria-label',sn('aria'));return box}
// The note of an invoice's payment, once a person signed it; nothing otherwise (paid by itself, waiting, no engine).
async function noteOf(proposalId){if(!proposalId)return null;try{const r=await engineCall('/v1/engine/proposals/'+encodeURIComponent(proposalId));return r.proposal&&r.proposal.signed_note?signedNote(r.proposal.signed_note):null}catch(e){if(e instanceof Expired)throw e;return null}}
`;
