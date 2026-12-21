// An invoice held because another supplier's invoice has the same number and total (22 Dec 2026): the payment's page shows
// both side by side, from the engine's own view (src/engine/host.ts InvoiceView.same_invoice), and an owner decides:
// reject one, say that both are real, or ask the payee's bank whose account it is (docs/security/fraud-defense.md "6. The
// same invoice under another supplier"). Everyone else reads it.
//
// - One passkey confirmation for one act (POST /v1/engine/hold-actions/challenge): the page works out the SHA-256 of the
//   exact statement itself (the act, this company, the invoice or payee, the other invoice, the text) and signs only when
//   the server's is the same one. It never falls back to the five-minute step-up.
// - Nothing here pays or signs a payment. The bank's answer releases nothing by itself. What an invoice says is shown as
//   text, never as markup.

export const HOLD_WORDS = {
  en: {
    h: "Two invoices with the same number and total", lede: "One may be a copy, under another name and account. Compare them before anything is paid. If you are not sure, call both suppliers on a number you already had.",
    this_one: "This invoice", other_one: "The other one", supplier: "Supplier", number: "Number", total: "Total", dated: "Dated", came: "Came in", account: "Pays to", on_file: "On file", status: "Now", ends: "Account ending {n}", none: "No account read",
    same: "The same account", differs: "Another account: ending {n}", unknown: "Not a supplier you know yet",
    reject: "Reject this one", both: "Both are real", ask: "Ask the bank whose account it is", owner: "An owner decides this, with their passkey.", filed: "Filed for signing. It stays held until you decide.", over: "Nothing to decide on this one.",
    reject_s: "It is never paid. The other one is checked again and can then go on. If that payment was signed before, it asks for a new signature.", reject_f: "Why you reject {name}",
    both_s: "Both invoices are checked again and can go on. If one was signed before, it asks for a new signature.", both_f: "How you checked both suppliers (10 characters or more)",
    ask_s: "Purser asks through Airwallex whether this account is in {name}'s name. The answer is kept. It pays and releases nothing by itself.", ask_f: "The full account number, from your own contract", no_payee: "The bank can be asked once this supplier is on file.",
    go_reject: "Reject with Face ID", go_both: "Confirm with Face ID", go_ask: "Ask with Face ID", cancel: "Cancel", e_short: "Write a little more.", e_iban: "Type the whole account number.",
    e_statement: "The server asked to confirm something else than what you chose. Nothing was signed.", e_off: "This cannot be decided here yet. The invoice stays held, and nothing is paid.",
    d_reject: "Rejected. It is never paid.", d_both: "Recorded: both are real.", d_match: "The bank says the account is in this name.", d_close_match: "The bank says the name is close: {name}.", d_no_match: "The bank says the account is not in this name. Do not pay it.", d_not_possible: "The bank could not say.",
  },
  nl: {
    h: "Twee facturen met hetzelfde nummer en totaal", lede: "Een ervan kan een kopie zijn, onder een andere naam en rekening. Vergelijk ze voordat er iets betaald wordt. Twijfel je, bel dan beide leveranciers op een nummer dat je al had.",
    this_one: "Deze factuur", other_one: "De andere", supplier: "Leverancier", number: "Nummer", total: "Totaal", dated: "Datum", came: "Binnen", account: "Betaalt aan", on_file: "Bekend", status: "Nu", ends: "Rekening eindigt op {n}", none: "Geen rekening gelezen",
    same: "Dezelfde rekening", differs: "Andere rekening: eindigt op {n}", unknown: "Nog geen bekende leverancier",
    reject: "Wijs deze af", both: "Beide zijn echt", ask: "Vraag de bank van wie de rekening is", owner: "Een eigenaar beslist dit, met zijn passkey.", filed: "Klaargezet om te tekenen. Hij blijft aangehouden tot je beslist.", over: "Over deze valt niets te beslissen.",
    reject_s: "Hij wordt nooit betaald. De andere wordt opnieuw gecontroleerd en kan dan verder. Was die betaling al getekend, dan is een nieuwe handtekening nodig.", reject_f: "Waarom je {name} afwijst",
    both_s: "Beide facturen worden opnieuw gecontroleerd en kunnen verder. Was er al een getekend, dan is een nieuwe handtekening nodig.", both_f: "Hoe je beide leveranciers controleerde (10 tekens of meer)",
    ask_s: "Purser vraagt via Airwallex of deze rekening op naam van {name} staat. Het antwoord wordt bewaard. Het betaalt en geeft zelf niets vrij.", ask_f: "Het hele rekeningnummer, uit je eigen contract", no_payee: "De bank kan gevraagd worden zodra deze leverancier bekend is.",
    go_reject: "Wijs af met Face ID", go_both: "Bevestig met Face ID", go_ask: "Vraag met Face ID", cancel: "Annuleren", e_short: "Schrijf iets meer.", e_iban: "Typ het hele rekeningnummer.",
    e_statement: "De server vroeg iets anders te bevestigen dan je koos. Er is niets getekend.", e_off: "Dit kan hier nog niet beslist worden. De factuur blijft aangehouden en er wordt niets betaald.",
    d_reject: "Afgewezen. Hij wordt nooit betaald.", d_both: "Vastgelegd: beide zijn echt.", d_match: "De bank zegt dat de rekening op deze naam staat.", d_close_match: "De bank zegt dat de naam erop lijkt: {name}.", d_no_match: "De bank zegt dat de rekening niet op deze naam staat. Betaal hem niet.", d_not_possible: "De bank kon het niet zeggen.",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const HOLDS_JS = String.raw`
// --- The same invoice from two suppliers (cloud/src/consoleHolds.ts) ----------------------------------------------------
const HO_W=` + json(HOLD_WORDS) + String.raw`;
const how=(k,v)=>{let s=HO_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const HO_TAG='purser/hold-action/v1';
const hoSha=async(...parts)=>{const us=parts.map((p)=>typeof p==='string'?new TextEncoder().encode(p):p),u=new Uint8Array(us.reduce((n,x)=>n+x.length,0));let at=0;for(const x of us){u.set(x,at);at+=x.length}return new Uint8Array(await crypto.subtle.digest('SHA-256',u))};
const hoHex=(u)=>Array.from(u,(b)=>b.toString(16).padStart(2,'0')).join('');
/** SHA-256 of the exact statement a confirmation is about (cloud/src/holdActions.ts holdStatementSha256). */
async function holdStatement(s){const text=s.action==='ask_bank'?s.text.replace(/\s+/g,'').toUpperCase():s.text.trim();
  return hoHex(await hoSha(HO_TAG,Uint8Array.of(0),JSON.stringify({action:s.action,company:s.company,other:s.other||null,target:s.target,text_sha256:hoHex(await hoSha(text)),v:1})))}
/** What the passkey signs: its own domain, never an approval's or a sign-in's. */
const holdChallenge=(sha,nonce)=>hoSha(HO_TAG,Uint8Array.of(1),Uint8Array.from(sha.match(/../g),(h)=>parseInt(h,16)),fromB64u(nonce));
/** One passkey confirmation for one act; answers what the act's own route takes. */
async function holdConfirm(action,target,other,text){
  if(!hasPasskeys())throw new Error(t('cs.no_passkeys'));
  const company=(await me()).tenant.id,c=await api('/v1/engine/hold-actions/challenge',{method:'POST',body:Object.assign({action,target,text},other?{other}:{})});
  const sha=await holdStatement({action,company,target,other,text});if(sha!==c.statement_sha256)throw new Error(how('e_statement'));
  const cred=await navigator.credentials.get({publicKey:{challenge:await holdChallenge(sha,c.nonce),rpId:CFG.rpId,userVerification:'required',timeout:60000}});
  return {challenge_id:c.challenge_id,credential_id:b64u(cred.rawId),assertion:assertionOf(cred)}}
const HO_NO_REJECT=['waiting_cfo','paid','rejected'];
/** The card: same is the engine's same_invoice; o.owner: a signed-in owner; o.moved(): the read model is read again. Null when nothing else has the number. */
function holdsCard(same,o){
  if(!same||!same.others||!same.others.length)return null;
  const box=el('section','card holds');box.id='same-invoice';const said=el('div','');said.setAttribute('role','status');const form=el('div','ho-form');form.hidden=true;let from=null;
  const shut=()=>{form.hidden=true;form.replaceChildren();if(from&&from.isConnected)from.focus()};
  // One act at a time: its words, what it needs from the person, and one button that asks for the passkey.
  const ask=(b,a)=>{b.onclick=()=>{from=b;said.replaceChildren();const i=el(a.kind==='ask'?'input':'textarea','field');i.autocomplete='off';if(a.kind!=='ask')i.rows=2;i.maxLength=a.kind==='ask'?42:300;i.id='ho-text';
      const go=btn(how('go_'+a.kind),'sign','scan-face'),no=btn(how('cancel'));no.onclick=shut;const err=el('div','');err.setAttribute('role','status');
      go.onclick=async()=>{const text=i.value.trim(),n=text.replace(/\s+/g,'').length;if(n<(a.kind==='ask'?15:a.kind==='both'?10:3)){err.replaceChildren(note(how(a.kind==='ask'?'e_iban':'e_short'),'bad'));i.focus();return}
        go.disabled=no.disabled=true;err.replaceChildren();
        try{const r=await a.run(text);shut();said.replaceChildren(note(r.text,r.tone));if(r.moved)await o.moved()}
        catch(e){if(!(e instanceof Expired))err.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.eng.cancelled'):e&&e.status===404&&/no such route/.test(e.message)?how('e_off'):e.message,'bad'))}finally{go.disabled=no.disabled=false}};
      form.replaceChildren(el('h3','',b.textContent),el('p','fine',a.words),fld(a.label,i),el('div','acts',[go,no]),err);form.hidden=false;i.focus()};return b};
  const reject=(s)=>{const b=btn(how('reject'),'danger');b.dataset.act='reject';b.dataset.id=s.id;return ask(b,{kind:'reject',words:how('reject_s'),label:how('reject_f',{name:s.vendor||s.id}),
    run:async(text)=>{const p=await holdConfirm('reject',s.id,null,text);await api('/v1/engine/invoices/'+encodeURIComponent(s.id)+'/rejection',{method:'POST',body:Object.assign({reason:text},p)});return {text:how('d_reject'),tone:'ok',moved:true}}})};
  const bank=(s)=>{const b=btn(how('ask'));b.dataset.act='ask';b.dataset.id=s.id;return ask(b,{kind:'ask',words:how('ask_s',{name:s.vendor||s.id}),label:how('ask_f'),
    run:async(text)=>{const p=await holdConfirm('ask_bank',s.payee.beneficiary_id,null,text);const r=await api('/v1/engine/payees/'+encodeURIComponent(s.payee.beneficiary_id)+'/ask-bank',{method:'POST',body:Object.assign({iban:text},p)});
      const k=['match','close_match','no_match'].includes(r.result)?r.result:'not_possible';return {text:how('d_'+k,{name:r.matched_name||'–'}),tone:k==='match'?'ok':k==='no_match'?'bad':'warn'}}})};
  const both=(x,y)=>{const b=btn(how('both'));b.dataset.act='both';return ask(b,{kind:'both',words:how('both_s'),label:how('both_f'),
    run:async(text)=>{const p=await holdConfirm('release_copy',x.id,y.id,text);await api('/v1/engine/invoices/'+encodeURIComponent(x.id)+'/release-copy',{method:'POST',body:Object.assign({other:y.id,note:text},p)});return {text:how('d_both'),tone:'ok',moved:true}}})};
  const file=(s)=>!s.payee?el('span','ho-warn',how('unknown')):s.payee.iban_last4===s.iban_last4?how('same'):el('span','ho-warn',how('differs',{n:s.payee.iban_last4}));
  const pair=(x,y)=>{const link=(s)=>{const a=el('a','',s.vendor||t('unknown_supplier'));a.href='#/invoices/'+encodeURIComponent(s.id);return a};
    const row=(k,f)=>{const th=el('th','',how(k));th.scope='row';return el('tr','',[th,el('td','',f(x)),el('td','',f(y))])},hd=(k)=>{const h=el('th','',how(k));h.scope='col';return h};
    const acts=(s)=>el('div','ho-acts',[HO_NO_REJECT.includes(s.status)?el('p','fine',how(s.status==='waiting_cfo'?'filed':'over')):reject(s),s.payee?bank(s):el('p','fine',how('no_payee'))]);
    return [el('div','scroll',[el('table','ho-t',[el('thead','',[el('tr','',[el('td',''),hd('this_one'),hd('other_one')])]),el('tbody','',[row('supplier',(s)=>s.id===x.id?s.vendor||t('unknown_supplier'):link(s)),row('number',(s)=>s.invoice_no||'–'),row('total',(s)=>el('b','num',ma(s.currency,s.total)||'–')),
      row('dated',(s)=>s.issue_date?nb(day(s.issue_date)):'–'),row('came',(s)=>s.received_at?nb(day(String(s.received_at).slice(0,10))):'–'),row('account',(s)=>s.iban_last4?how('ends',{n:s.iban_last4}):how('none')),row('on_file',file),row('status',(s)=>statusWords(s.status,s.status_words)),
      ...(o.owner?[el('tr','ho-last',[el('td',''),el('td','',acts(x)),el('td','',acts(y))])]:[])])])]),o.owner?el('div','acts ho-both',[both(x,y)]):null]};
  box.replaceChildren(...[el('h2','',how('h')),el('p','lead',how('lede')),...same.others.flatMap((s)=>pair(same.mine,s)),o.owner?null:el('p','fine',how('owner')),form,said].filter(Boolean));
  return box}
`;

export const HOLDS_CSS = `
.holds { padding: 20px 22px; margin: 0 0 20px; } .holds h2 { margin: 0 0 6px; } .signed-in #view .holds p.lead { max-width: 100ch; margin: 0; } .holds .scroll { margin: 0; } .ho-t { width: 100%; border-collapse: collapse; margin: 10px 0 0; table-layout: fixed; }
.ho-t :is(th, td) { padding: 6px 12px 6px 0 !important; text-align: left; vertical-align: top; border-top: 1px solid var(--border); overflow-wrap: anywhere; } .ho-t thead :is(th, td) { border-top: 0; } .ho-t tr > :first-child { width: 112px; color: var(--muted); }
.ho-warn { color: var(--warn); font-weight: 600; } .ho-acts { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; justify-items: start; } .ho-acts p { margin: 0; } .ho-both { padding-top: 12px; border-top: 1px solid var(--border); }
.ho-form { margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--border); max-width: 560px; } .ho-form[hidden] { display: none; } .ho-form .field { width: 100%; } .ho-form .acts { margin-top: 12px; }
@media (max-width: 760px) { .holds { padding: 16px; } .ho-t tr > :first-child { width: 76px; } .ho-t :is(th, td) { padding-right: 8px; } .ho-acts .btn { width: 100%; height: auto !important; min-height: 44px !important; padding: 8px 10px !important; white-space: normal !important; } }
`;
