// An invoice's own page as a payment (21 Dec 2026, owner-directed design): the amount and the supplier as the title, one
// line that says where the money is now, and "What happened" from the engine's audit events.
//
// - "Paid" is said only when the invoice is paid, which the engine writes only after the bank said PAID (src/ap/pay.ts).
//   Approved and handed over but not confirmed is "Sent, waiting for the bank".
// - The lines come from the events about this invoice or about a payment request filed for it (GET /v1/engine/events),
//   never from another invoice. Without an engine (the demo company) they come from the invoice's own recorded dates.
// - The seal of a payment that waits is drawn by one call, PurserSeal.seal, and driven by a state: ask, signing, signed,
//   refused. A refusal is drawn broken only when there is another fingerprint to show; without one it stays faint, so a
//   refused payment never looks signed. The words beside it always say the state.

export const PAYMENT_WORDS = {
  en: {
    to: "{amount} to {payee}", credit: "Credit note of {amount} from {payee}", inv: "Invoice {no}", all: "All invoices",
    paid: "Paid on {when}{where}.", bank: ", on the stand-in bank inside Purser", awx: ", in the Airwallex sandbox", due: "Due {day}.", was_due: "Was due {day}.", no_due: "No due date.",
    ready: "Checked and ready to send for signing.", waiting_cfo: "Waits for a signature.", sent: "Sent, waiting for the bank.", cooling: "Signed. It waits before it is sent.", held: "Held. {why}.", blocked: "Blocked. {why}.", rejected: "Rejected. Nothing is paid.",
    h: "What happened", rest_h: "Every step, entry and id", none: "Nothing is recorded yet.", utc: "Times in UTC", inv_h: "The invoice",
    got: "The invoice came in", got_mail: "The invoice came in by e-mail", by_claude: "Claude read it: supplier, amount, due date and bank account. A model can make mistakes, so code checks what it read.", by_code: "Purser's code read it, without a model.",
    pass: "All checks passed", found: "Purser held it", c_not_paid_before: "not paid before", c_bank_on_file: "the bank account on file", c_known_supplier: "a known supplier",
    ask: "Purser asked for a signature", ask_none: "No limit to pay alone is set, so a person decides every payment.", ask_over: "It is above your limit of {amount}.", ask_rule: "The rules leave this one to a person.",
    alone: "Purser paid it within the limit", sign: "{who} signed", sign_anon: "Signed", sign_s: "{with}, for exactly {amount}.", no: "Rejected", no_s: "Nothing is paid.", cancel: "Cancelled before it was sent", expired: "The request ran out", again: "It needs a new signature",
    booked_off: "Paid, but not booked", p: "Paid once{where}", p_sent: "Sent, waiting for the bank", fail: "The bank did not pay it", st: "Now: {status}",
    seal_ask: "Not signed yet", seal_signing: "Signing", seal_signed: "Signed", seal_refused: "Not signed. Nothing was sent.",
  },
  nl: {
    to: "{amount} aan {payee}", credit: "Creditnota van {amount} van {payee}", inv: "Factuur {no}", all: "Alle facturen",
    paid: "Betaald op {when}{where}.", bank: ", bij de nagebootste bank in Purser", awx: ", in de Airwallex-sandbox", due: "Vervalt {day}.", was_due: "Verviel {day}.", no_due: "Geen vervaldatum.",
    ready: "Gecontroleerd en klaar om te laten tekenen.", waiting_cfo: "Wacht op een handtekening.", sent: "Verzonden, wacht op de bank.", cooling: "Getekend. Wacht nog voor verzending.", held: "Aangehouden. {why}.", blocked: "Geblokkeerd. {why}.", rejected: "Afgewezen. Er is niets betaald.",
    h: "Wat er gebeurde", rest_h: "Elke stap, boeking en id", none: "Er is nog niets vastgelegd.", utc: "Tijden in UTC", inv_h: "De factuur",
    got: "De factuur kwam binnen", got_mail: "De factuur kwam binnen per e-mail", by_claude: "Claude las hem: leverancier, bedrag, vervaldatum en rekening. Een model kan fouten maken, dus code controleert wat het las.", by_code: "Pursers code las hem, zonder model.",
    pass: "Alle controles goed", found: "Purser hield hem aan", c_not_paid_before: "niet eerder betaald", c_bank_on_file: "de bekende bankrekening", c_known_supplier: "een bekende leverancier",
    ask: "Purser vroeg om een handtekening", ask_none: "Er is geen limiet om zelf te betalen, dus een mens beslist over elke betaling.", ask_over: "Hij is boven je limiet van {amount}.", ask_rule: "De regels laten deze aan een mens.",
    alone: "Purser betaalde hem binnen de limiet", sign: "{who} tekende", sign_anon: "Getekend", sign_s: "{with}, voor precies {amount}.", no: "Afgewezen", no_s: "Er is niets betaald.", cancel: "Geannuleerd voor verzending", expired: "Het verzoek verliep", again: "Er is een nieuwe handtekening nodig",
    booked_off: "Betaald, maar niet geboekt", p: "Eén keer betaald{where}", p_sent: "Verzonden, wacht op de bank", fail: "De bank betaalde hem niet", st: "Nu: {status}",
    seal_ask: "Nog niet getekend", seal_signing: "Bezig met tekenen", seal_signed: "Getekend", seal_refused: "Niet getekend. Er is niets verzonden.",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const PAYMENT_JS = String.raw`
// --- A payment's page (cloud/src/consolePayment.ts) -------------------------------------------------------------------
const PP_W=` + json(PAYMENT_WORDS) + String.raw`;
const pmw=(k,v)=>{let s=PP_W[NL?'nl':'en'][k]??PP_W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const ppWhere=()=>ENG_ON?pmw(AWX_ON?'awx':'bank'):'';
/** Where the money is now, in one sentence. p: the engine's payment request, when there is one. */
function payState(i,p){const s=i.status,sent=p&&['EXECUTED','EXECUTING'].includes(p.status);
  if(s==='paid')return pmw('paid',{when:i.paid_at&&String(i.paid_at).length>10?stamp(i.paid_at):day(i.paid_at),where:ppWhere()});
  if(s==='rejected')return pmw('rejected');if(s==='waiting_cfo')return pmw(sent?'sent':p&&p.status==='APPROVED'?'cooling':'waiting_cfo');
  if(s==='ready')return pmw('ready');if(['needs_review','needs_vendor','blocked'].includes(s))return pmw(s==='blocked'?'blocked':'held',{why:heldWhy(i)});return statusWords(s,i.status_words)}
function detailTop(i,p){
  const late=i.due_date&&i.due_date<today,open=!['paid','rejected'].includes(i.status);
  const h=el('h1','',pmw(i.doc_kind==='credit_note'?'credit':'to',{amount:ma(i.currency,i.total)||'–',payee:i.vendor||t('unknown_supplier')}));
  return el('div','dhead',[h,el('p','lede',[el('span','dst',payState(i,p)),' ',el('span','m',[pmw('inv',{no:i.invoice_no||t('no_number')}),i.id].join(', ')+'.'+(open?' '+(i.due_date?pmw(late?'was_due':'due',{day:day(i.due_date)}):pmw('no_due')):''))])])}
/** What happened to this invoice, oldest first: [{at,b,s,bad}]. evs: the engine's events; x: its own view of the invoice. Pure. */
function happenedOf(i,evs,x){
  const p=x&&x.proposal,why=i.rationale,out=[],add=(at,b,s,bad)=>out.push({at,b,s:s||'',bad:!!bad});
  const read=pmw(readIsAi(i.read_by)?'by_claude':'by_code'),fs=(i.findings||[]).filter((f)=>f.level!=='info'&&f.level!=='warn');
  const pass=((x&&x.checks_passed)||[]).map((k)=>PP_W.en['c_'+k]?pmw('c_'+k):'').filter(Boolean);
  const passed=(at)=>add(at,pmw('pass'),pass.length?cap(pass.join(', '))+'.':'');
  const note=p&&p.signed_note,ap=why&&why.approval;
  const signed=(at)=>{const who=ap&&ap.by?String(ap.by).replace(/ \(.*$/,''):'';add(at,who&&!/^Purser/.test(who)?pmw('sign',{who}):pmw('sign_anon'),note?pmw('sign_s',{with:snWords(note).signed,amount:ma(note.currency,note.amount)}):'')};
  const asked=(at)=>{const r=why&&why.rule,lim=r?r.key==='ap.alone_eur'?r.value:null:x&&x.alone_limit===null?'':null;const L=x&&x.alone_limit;add(at,pmw('ask'),!r&&L&&!L.within?pmw('ask_over',{amount:ma(L.currency,L.amount)}):pmw(lim===''?'ask_none':'ask_rule'))};
  if(!evs){ // No engine: the invoice's own dates, in order.
    if(i.received_at)add(i.received_at,pmw('got'),read);
    if(!fs.length&&i.received_at)passed(i.received_at);else if(fs.length)add(i.received_at,pmw('found'),heldWhy(i)+'.',true);
    if(ap&&ap.at){asked(ap.at);if(ap.method==='passkey')signed(ap.at)}
    if(i.paid_at)add(i.paid_at,pmw('p',{where:''}));return out}
  const pid=new Set([i.proposal_id,p&&p.id].filter(Boolean));for(const e of evs)if(e.subject===i.id&&e.fields&&e.fields.proposal_id)pid.add(e.fields.proposal_id);
  let paid=false;
  for(const e of evs){const f=e.fields||{},at=e.ts;
    if(e.subject===i.id){
      if(e.event==='ap.received'){add(at,pmw(f.source==='email'?'got_mail':'got'),read);if(['ready','waiting_cfo','paid'].includes(f.status))passed(at);else add(at,pmw('found'),heldWhy({...i,status:f.status})+'.',true)}
      else if(e.event==='ap.status'&&f.status!=='waiting_cfo'){
        if(f.status==='paid'){if(!paid)add(at,pmw('p',{where:ppWhere()}));paid=true}
        else if(f.status==='needs_review'&&(f.from==='waiting_cfo'||f.from==='paid')){paid=false;add(at,pmw('fail'),'',true)}
        else if(f.status!=='rejected')add(at,pmw('st',{status:statusWords(f.status,'')}))}
      else if(e.event==='ap.booking_refused')add(at,pmw('booked_off'),'',true)}
    else if(pid.has(e.subject)){const k=String(e.event).replace('proposal.','');
      if(k==='created')asked(at);else if(k==='within_limit')add(at,pmw('alone'));else if(k==='approved'&&f.method==='passkey')signed(at);
      else if(k==='rejected')add(at,pmw('no'),pmw('no_s'),true);else if(k==='cancelled')add(at,pmw('cancel'));else if(k==='expired')add(at,pmw('expired'));else if(k==='needs_reapproval')add(at,pmw('again'));
      else if(k==='executed'){if(f.status==='PAID'){paid=true;add(at,pmw('p',{where:ppWhere()}))}else if(['FAILED','CANCELLED'].includes(f.status))add(at,pmw('fail'),'',true);else add(at,pmw('p_sent'))}}}
  return out}
function happenedCard(rows){
  const D=(r)=>day(String(r.at||'').slice(0,10)),days=new Set(rows.map(D)),timed=rows.some((r)=>String(r.at).length>10);let was='';
  const ol=el('ol','ev-list',rows.map((r)=>{const d=new Date(r.at),hm=String(r.at).length>10&&!isNaN(d)?String(d.getUTCHours()).padStart(2,'0')+':'+String(d.getUTCMinutes()).padStart(2,'0'):'';
    const show=days.size>1&&D(r)!==was?dday(String(r.at).slice(0,10)):'';was=D(r);const tm=el('time','',[show?el('span','',show):null,hm&&show?' ':null,hm||null]);tm.dateTime=String(r.at||'');tm.title=stamp(r.at);
    return el('li',r.bad?'bad':'',[tm,el('div','',[el('b','',r.b),r.s?el('span','m',r.s):null])])}));
  const lab=el('div','lab',[el('h2','',pmw('h')),el('span','m',[days.size===1&&rows.length?D(rows[0]):'',timed?pmw('utc'):''].filter(Boolean).join('. '))]);
  const c=el('section','happened',[lab,el('div','card rows',rows.length?ol:el('p','m ev-none',pmw('none')))]);c.id='happened';return c}
/** Every event of the engine, a page at a time; null without an engine, and on an answer that failed. */
async function allEvents(){const out=[];let after=0;try{for(let n=0;n<50;n++){const r=await api('/v1/engine/events?after='+after+'&limit=200',{bg:true});out.push(...(r.items||[]));const next=Number(r.next)||0;if((r.items||[]).length<200||next<=after)break;after=next}return out}catch(e){if(e instanceof Expired)throw e;return null}}
/** The seal of a payment that waits for a signature. to(state, asked): ask, signing, signed, refused; the words follow. */
function paySeal(sha){const art=el('div','ps-art'),say=el('b','ps-say','');art.setAttribute('aria-hidden','true');let h=null,sigs='passkey';
  const box=el('div','ps',[art,say]);box.id='pay-seal';
  box.to=(state,asked,signatures)=>{if(signatures)sigs=signatures;box.dataset.state=state;say.textContent=pmw('seal_'+state);
    const o={sha,signatures:sigs,state:state==='signed'?'signed':state==='refused'&&asked&&asked!==sha?'refused':'waiting',asked};
    try{if(!h)h=PurserSeal.seal(art,o);else if(state==='signed')h.print(o);else h.set(o)}catch(e){art.hidden=true}};
  box.to('ask');return box}
`;
