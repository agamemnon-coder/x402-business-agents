// A payment, followed from its invoice to the books (23 Dec 2026, the owner: "make sure that the invoices really have
// transactions that you can trace back"): on a paid invoice's page, five links of one chain, each with its own id and
// day, and a way to the page it is on. Since 24 Dec 2026 it is the thread of src/ui/threadLook.ts, for every state of an invoice. Everything comes from the company's transactions register (GET /v1/transactions,
// src/money/register.ts), which names the invoice, the approval, the bank's own id and the bookings of each payment. A
// link the register does not hold says so; nothing is guessed.

import { scriptJson } from "../../src/lib/scriptJson.js";
import { THREAD_CSS, THREAD_JS } from "../../src/ui/threadLook.js";

export const TRACE_WORDS = {
  en: {
    entry: "Entry {n}", entries: "Entries {n}", inv: "Open the invoice", all: "All six steps", rest: "Everything on record",
    see_doc: "See the invoice", see_why: "See what to do", see_sign: "Go to the payment", see_pay: "See the payment", see_books: "See the entry", see_note: "See the receipt",
    i_done: "{no}, received on {day}. Purser's own number for it is {id}.", i_plain: "{no}. Purser's own number for it is {id}.",
    c_ai: "Claude read it. Purser's checks let it through.", c_done: "Purser read it. Its checks let it through.", c_person: "A person typed it in. Purser's checks let it through.", c_debit: "The supplier collects this itself", c_frozen: "Purser's guard stopped payments to this supplier", c_twin: "Another invoice has the same number and total", c_held: "Purser sends nothing new while it is stopped.", c_fresh: "Nothing else is wrong. Only the supplier is new, so you check it first.", c_refused: "{why}.", c_closed: "This invoice is rejected. Purser does not pay it.",
    s_you: "Signed with a passkey over exactly these terms. One cent changed, and Purser refuses to pay.", s_alone: "This was inside the limit the CFO set, so nobody signed it. Purser's code let it through.", s_other: "A person approved this. Purser has no passkey signature to show for it here.", s_unknown: "Purser could not read here who approved this.",
    s_wait: "{amount} to {payee}. Nothing is paid before you sign.", s_to: "{amount} to {payee}. Nothing is paid before the person who may sign has signed.", s_half: "One of two people signed. Nothing is paid before the second one signs.", s_next: "Nobody is asked to sign now.", s_held: "Nobody can sign this while it is stopped.", s_over: "This request to sign is over. Nobody can sign it now.", s_refused: "The person who was asked to sign said no. Nothing was paid on this request.", w_no: "{who} said no on {when}. Nothing was paid on this request.", w_back: "{who} took the request back on {when}. Nobody is asked to sign it now.", w_sub: "Taken back", w_who: "A person",
    p_done: "{amount} left on {day}.", p_plain: "This invoice is paid.", p_id: "The bank's own number", p_bank: "It is at the bank, or on its way there. The bank has not said yet that it is paid.", p_next: "Not paid yet.", p_back: "The money left, and the bank sent it back. The invoice is still open.", p_back_no: "The money left, and the bank sent it back.", p_failed: "This payment did not go through.", p_unknown: "Unknown. Look at the bank before you pay this another way.",
    b_done: "{amt} is in your books.", b_fee: "{amt} is in your books. {fee} of it is the bank's fee.", b_plain: "The payment is in your books.", b_next: "The payment is not in your books yet.", b_unknown: "Purser could not read the entry of this payment here.", b_back: "This payment came back. What your books hold of it is here.",
    r_done: "Paid and proved: the bank's number, the approval and the entry belong to one payment.", r_part: "The bank gave its own number for this payment.", r_next: "There is no proof yet.", r_unknown: "Purser could not read the proof of this payment here.", r_back: "The money came back, so there is no proof that this is paid.",
    n_done: "Not done. This payment stopped before this step.", n_here: "Not here. Purser does not pay this invoice.", u_step: "Purser does not know this yet.", terms: "Fingerprint of the terms",
    th: { steps: ["Invoice", "Checked", "Signed", "Paid", "Booked", "Proof"], head: "Approval", you: "You sign", to_sign: "To sign", half: "One of two signed", alone: "In your limit", held: "Stopped", fresh: "New supplier", refused: "Refused", bank: "At the bank", back: "Came back", failed: "Did not go through", unknown: "Unknown", over: "Request over", not_yet: "Not yet", not_done: "Not done", steps_of: "The steps of this payment" },
  },
  nl: {
    entry: "Boeking {n}", entries: "Boekingen {n}", inv: "Open de factuur", all: "Alle zes stappen", rest: "Alles wat is vastgelegd",
    see_doc: "Bekijk de factuur", see_why: "Bekijk wat je kunt doen", see_sign: "Ga naar de betaling", see_pay: "Bekijk de betaling", see_books: "Bekijk de boeking", see_note: "Bekijk het bewijs",
    i_done: "{no}, ontvangen op {day}. Bij Purser heeft hij nummer {id}.", i_plain: "{no}. Bij Purser heeft hij nummer {id}.",
    c_ai: "Claude las hem. De controles van Purser lieten hem door.", c_done: "Purser las hem. De controles lieten hem door.", c_person: "Een mens voerde hem in. De controles van Purser lieten hem door.", c_debit: "De leverancier schrijft dit zelf af", c_frozen: "De bewaker van Purser hield betalingen aan deze leverancier tegen", c_twin: "Een andere factuur heeft hetzelfde nummer en bedrag", c_held: "Zolang hij is tegengehouden, verstuurt Purser niets nieuws.", c_fresh: "Verder klopt alles. Alleen de leverancier is nieuw, dus die controleer je eerst.", c_refused: "{why}.", c_closed: "Deze factuur is afgewezen. Purser betaalt hem niet.",
    s_you: "Getekend met een passkey, over precies deze gegevens. Eén cent anders, en Purser weigert te betalen.", s_alone: "Dit bleef binnen de limiet van de CFO, dus niemand tekende. De code van Purser liet hem door.", s_other: "Een mens keurde dit goed. Purser heeft er hier geen handtekening met een passkey van.", s_unknown: "Purser kon hier niet lezen wie dit goedkeurde.",
    s_wait: "{amount} aan {payee}. Er wordt niets betaald voordat jij tekent.", s_to: "{amount} aan {payee}. Er wordt niets betaald voordat iemand die mag tekenen dat doet.", s_half: "Een van de twee mensen tekende. Er wordt niets betaald voordat de tweede tekent.", s_next: "Nu is niemand gevraagd om te tekenen.", s_held: "Niemand kan dit tekenen zolang het wordt tegengehouden.", s_over: "Dit verzoek om te tekenen is voorbij. Niemand kan het nu nog tekenen.", s_refused: "Wie moest tekenen, zei nee. Op dit verzoek is niets betaald.", w_no: "{who} zei nee op {when}. Op dit verzoek is niets betaald.", w_back: "{who} nam het verzoek terug op {when}. Nu is niemand gevraagd om te tekenen.", w_sub: "Teruggenomen", w_who: "Iemand",
    p_done: "{amount} vertrok op {day}.", p_plain: "Deze factuur is betaald.", p_id: "Het nummer van de bank", p_bank: "Hij is bij de bank, of onderweg ernaartoe. De bank heeft nog niet gezegd dat hij betaald is.", p_next: "Nog niet betaald.", p_back: "Het geld vertrok, en de bank stuurde het terug. De factuur staat nog open.", p_back_no: "Het geld vertrok, en de bank stuurde het terug.", p_failed: "Deze betaling ging niet door.", p_unknown: "Onbekend. Kijk bij de bank voor je dit op een andere manier betaalt.",
    b_done: "{amt} staat in je boeken.", b_fee: "{amt} staat in je boeken. Daarvan is {fee} bankkosten.", b_plain: "De betaling staat in je boeken.", b_next: "De betaling staat nog niet in je boeken.", b_unknown: "Purser kon de boeking van deze betaling hier niet lezen.", b_back: "Deze betaling kwam terug. Wat je boeken ervan bevatten, staat hier.",
    r_done: "Betaald en bewezen: het nummer van de bank, het akkoord en de boeking horen bij één betaling.", r_part: "De bank gaf een eigen nummer aan deze betaling.", r_next: "Er is nog geen bewijs.", r_unknown: "Purser kon het bewijs van deze betaling hier niet lezen.", r_back: "Het geld kwam terug, dus er is geen bewijs dat dit betaald is.",
    n_done: "Niet gedaan. Deze betaling stopte vóór deze stap.", n_here: "Niet hier. Purser betaalt deze factuur niet.", u_step: "Purser weet dit nog niet.", terms: "Vingerafdruk van de gegevens",
    th: { steps: ["Factuur", "Gecontroleerd", "Getekend", "Betaald", "Geboekt", "Bewijs"], head: "Akkoord", you: "Jij tekent", to_sign: "Te tekenen", half: "Een van twee getekend", alone: "Binnen je limiet", held: "Tegengehouden", fresh: "Nieuwe leverancier", refused: "Geweigerd", bank: "Bij de bank", back: "Teruggekomen", failed: "Ging niet door", unknown: "Onbekend", over: "Verzoek voorbij", not_yet: "Nog niet", not_done: "Niet gedaan", steps_of: "De stappen van deze betaling" },
  },
} as const;

export const TRACE_JS = THREAD_JS + String.raw`
${/* --- A payment followed from its invoice to the books (./consoleTrace.ts) ---------------------------------------------- */""}
const TC_W=` + scriptJson(TRACE_WORDS) + String.raw`;
const tcw=(k,v)=>{let s=TC_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/** The register's row for this invoice's own payment: the one of the request it stands on now (cur, else the invoice's own
 *  proposal), by that proposal's id and not by the invoice the register names, which for a bill that came in twice is the
 *  newer copy: the one the bank paid, else one still on its
 *  way (a payout sent again after the first was refused), else the newest. A row of an older request is never this payment's: its signature
 *  and its answer are over. An invoice with no request has none, but for a paid one that names no request. Pure. */""}
function threadRow(i,rows,cur){const id=cur||i.proposal_id||null,out=(rows||[]).filter((x)=>x.direction==='out'&&x.invoice);
  if(!id)return i.status==='paid'?out.find((x)=>x.moved&&x.invoice.ap_id===i.id)||null:null;const own=out.filter((x)=>x.approval&&x.approval.proposal_id===id),is=(w)=>own.find((x)=>paidOf(i,x)===w);
  return is('done')||is('bank')||is('going')||own[0]||null}
${/** What the register says became of a payment: done (the bank paid it), bank (it has it), going (Purser began to send it: at
 *  the bank only if the engine says so too, a lost answer looks the same), back (it was paid and came back:
 *  the invoice was marked paid after this approval), failed, unknown; null without a row. Pure. */""}
function paidOf(i,x){if(!x)return null;const st=String(x.status),at=x.approval&&x.approval.approved_at;if(x.moved&&st!=='SENT')return 'done';
  if(['SENT','PROCESSING','SCHEDULED','OVERDUE','IN_APPROVAL','APPROVAL_BLOCKED'].includes(st))return 'bank';if(st==='SUBMITTING')return 'going';if(!/^(FAILED|CANCELLED|REFUSED)$/.test(st))return 'unknown';
  return !i.paid_at?'failed':!at?'unknown':Date.parse(i.paid_at)>=Date.parse(at)?'back':'failed'}
${/** An invoice as the six steps of src/ui/threadLook.ts, each from its own record and from nothing else: the invoice's status,
 *  its row in the register (x, or null) and, where the page has them, the engine's view of its payment request (o.pr),
 *  that a check holds it (o.held), what the first screen's record says of it where the engine cannot (o.stand: who decided;
 *  o.asks: its request, and that nobody has; o.half: that one of two people signed it), what a person said of the request before anybody signed (withdrawn) and whether the reader
 *  may sign (o.signer). Signed and Paid are read from this request and its row before the invoice's status is: a hold or a
 *  rejection says something of the checks, never of a signature or of money. What no record says is unknown.
 *  Two states are never guessed from what is missing: "You sign" needs a request that waits, by the engine's own status, and
 *  "At the bank" the register's row of this request: without it nobody here knows. A bill a person said was paid another
 *  way, and a company's own bill it pays at its own bank (./consolePaidElsewhere.ts), are signed and paid by nobody here. Pure. */""}
const NOT_LEFT=['expired','dead','stopped','not_started']; // the engine's own word that nothing of it left (ProposalView.again)
${/** Whether a payment of this invoice may be out, or nobody knows: from every request of it, by the server's one answer
 *  (./billState.ts; without that answer nobody knows), and by the engine's newer word on the request it stands on. Then no
 *  sentence says "not paid" or "waits for a signature". A request too new for the server's copy is known by the engine,
 *  and one in a file for the company's own bank has its own exact state (own_bank). Pure. */""}
const billOpen=(i,pr)=>!Array.isArray(i.unsettled)||i.unsettled.some((q)=>!(q.why==='unread'&&pr&&pr.id===q.proposal_id||['out','sent'].includes(q.why)&&i.own_bank&&q.proposal_id===i.proposal_id))||!!(pr&&pr.again&&(['unknown','mismatch'].includes(pr.again.state)||pr.again.state==='dead'&&OP_OTHER.includes(pr.again.check)));
function threadOf(i,x,o){
  const s=i.status,pr=s!=='ready'&&o&&o.pr||null,U='unknown',N='next',D='done',a=x&&x.approval||{},st=pr?String(pr.status):'',cur=!!(pr||i.proposal_id);
  ${/* Who said yes: a passkey over terms this record names, Purser's code within the limit, or a person in another way. */""}
  const who=()=>{if(more.stand)return {by:more.stand==='alone'?'alone':'other'};if(pr&&pr.signed_note&&pr.terms_sha256)return {by:'you',sha:pr.terms_sha256};if(a.decision!=='APPROVED')return a.required===false&&a.method==='within_limit'?{by:'alone'}:{};
    return a.required===false?{by:'alone'}:a.method==='passkey'&&a.terms_sha256?{by:'you',sha:a.terms_sha256}:{by:'other'}};
  ${/* Said no to, or taken back, before anybody signed: {as, by, at} from the engine's own record. Never a signature. */""}
  const said=o&&o.withdrawn||i.withdrawn||null,out=s==='paid_elsewhere'||cnIn(i),mine=ownPay(i),isHeld=['needs_review','needs_vendor','blocked'].includes(s)&&!mine&&!out,no=pr&&(pr.copy_held?'c_twin':pr.supplier_collects?'c_debit':pr.payee_frozen?'c_frozen':'')||'',hold=!!(o&&o.held)||!!no,going=(st==='EXECUTING'||st==='EXECUTED')&&pr.kind!=='bank_file_payment',over=/^(EXPIRED|SUPERSEDED|NEEDS_REAPPROVAL)$/.test(st),known=isHeld||mine||out||['ready','waiting_cfo','bank_file','rejected','paid'].includes(s);
  let sign=N,paid=N,more={};
  if(s==='paid'){sign=D;paid=paidOf(i,x)==='back'?'back':D}
  else if(s==='ready')paid=N;
  else if(i.own_bank){sign=D;paid={filed:N,pending:'bank',booked:'bank',confirmed:'bank',returned:'back'}[i.own_bank.state]||U} // A file for the company's own bank: made is not sent, and only the bank's own statement says it has it. Never paid here.
  else if(x){sign=D;paid=paidOf(i,x);if(paid==='going')paid=going?'bank':U;if(paid!==D&&(st==='FAILED'&&paid==='bank'||pr&&pr.again&&['unknown','mismatch'].includes(pr.again.state)))paid=U}
  else if(/^PENDING/.test(st)){sign=hold||isHeld||s==='rejected'?N:'wait';more={asked:true}}
  else if(st==='REJECTED')sign='refused';
  else if(['APPROVED','EXECUTING','EXECUTED','FAILED'].includes(st)){sign=D;const at=pr.again&&pr.again.state;paid=NOT_LEFT.includes(at)||st==='APPROVED'&&!at?N:U}
  ${/* A request that is over. Only one that new terms replaced was certainly signed by nobody; a signed batch that was cancelled
     looks like the others from here. It did not go out only where the engine says why. */""}
  else if(st==='SUPERSEDED')more={over:true};
  else if(over){sign=pr.signed_note?D:U;paid=pr.again&&NOT_LEFT.includes(pr.again.state)?N:U}
  else if(pr)sign=paid=U;
  else if(s==='waiting_cfo'&&o&&o.asks&&!o.stand){sign=hold?N:'wait';more={asked:true}}
  else if(s==='waiting_cfo'&&o&&o.stand){sign=['signed','file','no_channel','alone'].includes(o.stand)?D:U;paid=U;more={stand:o.stand}}
  else if(s==='waiting_cfo'||cur&&!(said&&said.as==='no')||!known)sign=paid=U;
  if(s==='rejected'&&said&&said.as==='no'&&sign!==D)sign='refused';
  const open=s!=='paid'&&billOpen(i,pr);if(open){if(sign==='wait')sign=U;if(!['done','bank'].includes(paid))paid=U}
  const gone=sign===D||!['next','unknown'].includes(paid),back=paid==='back'||paid==='failed';
  ${/* Blocked is held too: a call-back or a person can still free it (HELD_STATUSES in ./apWork.ts). Only a no is a refusal. A
     payment that came back waits for a person at its own step: the checks had let it through. */""}
  const check=out?N:s==='rejected'?(gone||sign==='refused'?D:'refused'):hold||isHeld&&!back?'held':known?D:U;
  const tail=s==='paid'&&paid===D||paid===D?(x&&x.moved?[x.booking&&(x.booking.entry_ids||[]).length?D:N,x.proof?D:N]:[U,U]):known&&!(sign===U&&paid===U)?[N,N]:[U,U];
  const signed=sign===D?who():{};
  return {steps:[D,check,sign,paid,...tail],by:signed.by||null,sha:signed.sha||(sign==='wait'&&pr&&pr.terms_sha256)||null,part:sign==='wait'&&!!(pr?(pr.cosigned_by||[]).length:o&&o.half),yours:!(o&&o.signer===false),twin:hold?no||'c_twin':'',fresh:check==='held'&&!hold&&newSup(i),closed:s==='rejected'||out||mine,out:out||mine,said,...more,open}}
${/** The step that needs a person's eye before all others: money that came back, did not go through, is at the bank or may have left, then
 *  what waits. -1: none. */""}
const threadStop=(p)=>{const m=p.steps[3];return ['back','failed','bank'].includes(m)||m==='unknown'&&(p.open||p.steps[2]==='done')?3:p.steps.findIndex((s)=>['wait','held','refused','bank'].includes(s))};
${/** This page's words for the thread, and a payment's state in one of them. */""}
const thw=()=>TC_W[NL?'nl':'en'].th;
const threadWord=(p,i)=>{if(p.open&&p.steps[3]==='unknown')return i.status==='paid_elsewhere'?pmw('outside_two'):thw().unknown;if(i.own_bank&&p.steps[3]!=='done')return obState(i.own_bank);if(p.stand)return td('ls_'+p.stand);const n=p.steps[3]==='done'&&i.status!=='paid'?3:threadStop(p);return n<0?(i.status!=='paid'&&p.steps.slice(2,4).includes('unknown')?thw().unknown:i.status==='waiting_cfo'&&p.over?thw().over:i.status==='waiting_cfo'&&p.steps[2]==='done'?PurserThread.name(p,2,thw()):statusWords(i.status,i.status_words)):p.steps[n]==='unknown'?thw().unknown:PurserThread.name(p,n,thw())};
const threadLabel=(p,i)=>(i.invoice_no||i.id)+', '+ma(i.currency,i.total)+': '+PurserThread.say(p,thw());
${/** Every invoice and the newest movements, for the pages that draw many threads. whole: every invoice was read. */""}
${/** What the engine says of each invoice's payment request: own: it answered; of(i): {pr, held}, only for the request the
 *  invoice stands on. */""}
async function threadEngine(){const soft=(e)=>{if(e instanceof Expired)throw e;return null},eng=await engineStatus().catch(soft),r=eng?await api('/v1/engine/invoices').catch(soft):null,by=new Map(((r&&r.items)||[]).map((y)=>[y.id,y]));
  return {eng,own:!!r,by,of:(i)=>{const y=by.get(i.id),q=y&&y.proposal;return {pr:q&&q.id===i.proposal_id?q:null,held:!!(y&&y.same_invoice&&y.same_invoice.held)}}}}
${/** The first screen's record of the payments that wait (GET /v1/home): who decided on one (stands), and what each asks a
 *  person to sign (terms). It is a copy: where an engine exists and does not answer, that nobody signed is not taken from it. */""}
async function threadHome(items){if(!items.some((i)=>i.status==='waiting_cfo'))return null;const h=await api('/v1/home').catch((e)=>{if(e instanceof Expired)throw e;return null});if(!h)return null;
  const down=(await engineStatus().catch(()=>null))!==null||ENG.down;return (i)=>({stand:(h.stands||{})[i.id]||null,asks:!down&&!!(h.terms||{})[i.id],half:(h.half||[]).includes(i.id)})}
async function threadData(){let items=[],cur=null,n=0;
  const tx=api('/v1/transactions?limit=200').catch((e)=>{if(e instanceof Expired)throw e;return null});
  do{const p=await api('/v1/invoices?limit=200'+(cur?'&cursor='+encodeURIComponent(cur):''));items=items.concat(p.items||[]);cur=p.next_cursor}while(cur&&++n<5);
  const [r,m,E]=[await tx,await me().catch(()=>null),await threadEngine()],h=E.own?null:await threadHome(items),signer=!m||(m.scopes||[]).includes('approve');
  return {items,whole:!cur,of:(i)=>threadOf(i,threadRow(i,r&&r.items),{signer,...E.of(i),...(h?h(i):{})})}}
${/** One payment as a small seal that opens it; its whole thread is in its name. */""}
function sealLink(i,p){const a=el('a','fr-seal',el('span','pt',PurserThread.tiny(p.sha,PurserThread.seal(p),32))),l=threadLabel(p,i);a.href='#/invoices/'+encodeURIComponent(i.id);a.title=l;a.setAttribute('aria-label',l);return a}
${/** One payment as a row: its number and day, its thread, its amount and its state in a word. */""}
function threadRowLink(i,p){const d=el('span','fr-t pt'),a=el('a','fr-row',[el('span','fr-n',[el('b','',i.invoice_no||i.id),el('span','',day(i.received_at||i.issue_date))]),d,el('span','fr-a num',ma(i.currency,i.total)),el('span','fr-w',threadWord(p,i)),el('span','fr-go',ic('chevron-right'))]);
  a.href='#/invoices/'+encodeURIComponent(i.id);PurserThread.on(d,'mini',p,PurserThread.say(p,thw()));return a}
${/** What one step says, from the same records as its drawing: {s: the sentence, f: facts as [label, code], to, go}. */""}
function stepSays(k,i,x,p,pr){const n=PurserThread.KEYS.indexOf(k),at=p.steps[n],a=x&&x.approval||{},e=x&&x.booking&&x.booking.entry_ids||[],nx=(s)=>String(s||'').replace(/[.\s]+$/,'');
  if(p.steps[3]==='back'&&n>3)return k==='booked'&&e.length?{s:tcw('b_back'),f:[[tcw(e.length===1?'entry':'entries',{n:e.join(', ')}),'']],to:'#/books',go:'see_books'}:{s:tcw(k==='booked'?'n_done':'r_back')};
  if(at==='next'&&(p.closed||p.steps.includes('refused')||p.steps[3]==='failed'&&n>3))return {s:tcw(p.out?'n_here':'n_done')};
  if(k==='signed'&&p.said&&(at==='refused'||at==='next'))return {s:tcw(p.said.as==='no'?'w_no':'w_back',{when:stamp(p.said.at),who:p.said.by||tcw('w_who')})};
  if(k==='invoice'){const d=i.received_at||i.issue_date;return {s:tcw(d?'i_done':'i_plain',{no:i.invoice_no||t('no_number'),day:day(d),id:i.id}),to:'#as-received',go:'see_doc'}}
  if(k==='checked')return at==='held'&&p.fresh?{s:tcw('c_fresh'),to:'#pay',go:'see_sign'}:at==='done'?{s:tcw(i.read_by==='person'?'c_person':readIsAi(i.read_by)?'c_ai':'c_done')}:at==='unknown'?{s:tcw('u_step')}:p.closed?{s:tcw('c_closed')}:{s:(at==='held'&&p.twin?tcw(p.twin)+'. ':'')+tcw(at==='held'?'c_held':'c_refused',{why:nx(p.twin?tcw(p.twin):(i.findings||[]).length?heldWhy(i):statusWords(i.status,i.status_words))}),...(at==='held'?{to:'#checks',go:'see_why'}:{})};
  if(k==='signed'){if(at==='wait')return {s:tcw(p.part?'s_half':p.yours?'s_wait':'s_to',{amount:ma(i.currency,i.total),payee:i.vendor||t('unknown_supplier')}),to:'#pay',go:'see_sign'};
    if(at!=='done')return {s:tcw({refused:'s_refused',next:p.over?'s_over':p.asked?'s_held':'s_next'}[at]||'u_step')};
    return {s:tcw({you:'s_you',alone:'s_alone',other:'s_other'}[p.by]||'s_unknown'),f:p.by==='you'&&p.sha?[[tcw('terms'),p.sha.slice(0,16)+'…',p.sha]]:[]}}
  if(k==='paid'){if(i.own_bank&&at!=='done')return {s:obState(i.own_bank)+'.',to:'#pay',go:'see_sign'};if(at!=='done')return {s:tcw({bank:'p_bank',next:'p_next',back:p.closed?'p_back_no':'p_back',failed:'p_failed'}[at]||'p_unknown')};
    return x&&x.moved?{s:tcw(x.at&&x.amount?'p_done':'p_plain',{amount:ma(x.currency,x.amount),day:day(x.at)}),f:x.proof?[[tcw('p_id'),String(x.proof)]]:[],to:'#/transactions?invoice='+encodeURIComponent(i.id),go:'see_pay'}:{s:i.paid_at?tcw('p_plain')+' '+day(i.paid_at)+'.':tcw('p_plain')}}
  if(k==='booked'){if(at!=='done')return {s:tcw(at==='next'?'b_next':'b_unknown')};
    const own=x.fee&&Number(x.fee.amount)>0&&x.fee.currency===x.currency;
    return {s:x.booking.booked&&x.currency?tcw(own?'b_fee':'b_done',{amt:ma(x.currency,String(x.booking.booked).replace('-','')),fee:own?ma(x.fee.currency,x.fee.amount):''}):tcw('b_plain'),f:[[tcw(e.length===1?'entry':'entries',{n:e.join(', ')}),'']],to:'#/books',go:'see_books'}}
  if(at!=='done')return {s:tcw(at==='next'?'r_next':'r_unknown')};
  return {s:tcw(a.decision==='APPROVED'&&e.length&&x.reconciliation==='matched'&&!(x.flags||[]).length?'r_done':'r_part'),f:[[tcw('p_id'),String(x.proof)]],...(pr&&pr.signed_note?{to:'#note',go:'see_note'}:{})}}
${/** Where a step's link leads on this page: the document, the payment, what holds it, the signed note. */""}
const STEP_AT={'#as-received':'#as-received','#pay':'#pay','#checks':'#view .ways, #view .holds','#note':'#view .note-at'};
function stepBody(k,i,x,p,pr,more,near){const o=stepSays(k,i,x,p,pr),out=[el('p','',o.s)];
  if(o.f&&o.f.length)out.push(el('p','tc-f',o.f.map(([l,v,all])=>{const c=v?el('code','',v):null;if(c&&all)c.title=all;return el('span','',c?[l+' ',c]:l)})));out.push(more);
  if(o.to&&!(near&&o.to!=='#as-received'&&STEP_AT[o.to])){const a=el('a','',tcw(o.go)),on=STEP_AT[o.to];a.href=o.to;if(on)a.onclick=(e)=>{e.preventDefault();const d=$(on);if(d)d.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'})};out.push(a)}
  return out}
${/** What the page read about this payment besides its six records: rows of happenedOf (./consolePayment.ts), and lines
 *  ([label, sentence]) by step. Each stands in the step it belongs to; the whole record is the page's last line. */""}
let TH_SAID={};
${/** Only for the invoice this page shows now: a late answer about the one before says nothing here. */""}
const threadSay=(id,part)=>{if(TH_SAID.id!==id)return;TH_SAID={...TH_SAID,...part};if(TH&&TH.isConnected&&TH.tell)TH.tell();if(part.look&&TH_SAID.head)TH_SAID.head()};
${/** The thread of the page's own head line: what the thread read of this invoice, with the request the page holds now. null:
 *  it is still being read, and without it the signature or the money would be a guess. */""}
function threadOfHead(i,p,twin){const q=TH_SAID.id===i.id&&TH_SAID.look||null,x=q&&q.x,of=x&&x.approval&&x.approval.proposal_id,th=threadOf(i,x&&!(p&&p.id&&of&&of!==p.id)?x:null,{...(q&&q.o||{}),...(p?{pr:p}:{}),held:!!twin||!!(q&&q.o&&q.o.held)});
  return q||!th.steps.slice(2,4).includes('unknown')?th:null}
const TH_OF={invoice:['got','got_mail'],checked:['pass','fresh_h','found','own','cleared','held_again','st','reopened'],signed:['ask','alone','sign_anon','again','expired'],paid:['p_sent','p','fail','back_h','cancel'],booked:['booked_off']};
${/** A row saying that a person said no, took the request back or opened it again; the words are that part's own (wdw), where the page has it. */""}
const isSaid=(b)=>typeof wdw==='function'&&['h_no','h_back','h_open'].some((k)=>{const z=wdw(k).split('{who}');return z.length===2&&String(b).startsWith(z[0])&&String(b).endsWith(z[1])});
${/** The step a sentence of happenedOf belongs to, by the words it was made of; null: only in the whole record. Pure. */""}
function stepOf(b,i){const fits=(w)=>{const z=String(w).split(/\{\w+\}/);return z.length>1?b.startsWith(z[0])&&b.endsWith(z[z.length-1]):b===w},W=(k)=>PP_W[NL?'nl':'en'][k],l=NL?'nl':'en';
  if([W('no'),W('no_pay')].includes(b))return i.proposal_id?'signed':'checked';
  if(isSaid(b))return 'signed';if(b===cap(statusWords('paid_elsewhere','')))return 'paid';
  for(const k of Object.keys(TH_OF))if(TH_OF[k].some((w)=>fits(W(w))))return k;
  if(['ev','ev_typed'].some((w)=>b===fxw(w)))return 'checked';
  if(['h_made','h_paid','h_not_paid','h_check','h_thrown'].some((w)=>b===obw(w))||Object.values(OB_S[l]).some(fits))return 'paid';
  return fits(W('sign'))?'signed':null}
${/** What a step's own sentence already says is not said again under it: that a person said no, and that it was signed with a
 *  passkey over exact terms (who signed, and when, stays). Money that came back was paid first, so its row says that. The whole record keeps each row in full. */""}
const onceOnly=(r,says)=>{const W=(k)=>PP_W[NL?'nl':'en'][k];if(r.b===W('no'))return [tcw('s_refused'),tcw('c_closed')].includes(says)?null:{...r,s:''};if([W('fail'),W('back_h')].includes(r.b)&&[tcw('p_back'),tcw('p_back_no')].includes(says))return {...r,b:thw().back};const z=W('sign').split('{who}');
  return says===tcw('s_you')&&(r.b===W('sign_anon')||r.b.startsWith(z[0])&&r.b.endsWith(z[1]))?{...r,s:''}:r};
function stepMore(box,k,i,says,wait){const q=TH_SAID.id===i.id?TH_SAID:{},rows=(q.rows||[]).filter((r)=>stepOf(r.b,i)===k&&!(isSaid(r.b)&&String(says||'').includes(stamp(r.at)))).map((r)=>onceOnly(r,says)).filter(Boolean),more=(q[k]||[]).filter(([,s])=>!rows.some((r)=>String(r.s||'').includes(s))),ask=wait&&rows.length?rows[rows.length-1]:null,fresh=(s)=>s&&!(String(says||'')+(k==='checked'?heldWhy(i):'')).includes(String(s).replace(/\.$/,'')); ${/* Why it is stopped stands in the page's own head. */""}
  box.classList.toggle('tc-in',!!ask);if(ask){box.replaceChildren(el('span','',fresh(ask.s)?' '+ask.s:''));return}
  box.replaceChildren(...(rows.length?[el('ol','',rows.map((r)=>{const s=String(r.at||''),d=new Date(s),tm=el('time','',dday(s.slice(0,10))+(s.length>10&&!isNaN(d)?', '+d.toISOString().slice(11,16):''));tm.dateTime=s;tm.title=stamp(r.at);
    return el('li',r.bad?'bad':'',[tm,el('span','',[el('b','',r.b),fresh(r.s)?' ':null,fresh(r.s)?el('span','',r.s):null])])}))]:[]),...(more.length?[dl(more)]:[]))}
${/** The records one invoice's thread is drawn from. The register is read up to the day it was paid, then as a whole. */""}
async function threadOne(id,i){const soft=(e)=>{if(e instanceof Expired)throw e;return null},rows=async(q)=>{const r=await api('/v1/transactions?limit=200'+q).catch(soft);return r&&r.items||[]};
  const [v,m,E,x0]=await Promise.all([i||api('/v1/invoices/'+encodeURIComponent(id)),me().catch(soft),threadEngine(),i&&i.paid_at?rows('&to='+String(i.paid_at).slice(0,10)):[]]);
  const mine=E.by.get(id)||null,pid=v.proposal_id||mine&&mine.proposal&&mine.proposal.id||null,x=threadRow(v,x0,pid)||threadRow(v,await rows(''),pid),got=E.eng&&pid?await noteOf(pid).catch(soft):null,pr=got||(mine&&mine.proposal&&mine.proposal.id===pid?mine.proposal:null),h=pr?null:await threadHome([v]);
  const o={pr,signer:!m||(m.scopes||[]).includes('approve'),withdrawn:mine&&mine.status===v.status?mine.withdrawn:null,held:!!(mine&&mine.same_invoice&&mine.same_invoice.held),...(h?h(v):{})};return {i:v,x,o,pr:got,p:threadOf(v,x,o)}}
${/** The step a page opens at: the one in its address, else the one that needs a person, else the last its records hold. */""}
function threadAt(p,step){const n=PurserThread.KEYS.indexOf(step);if(n>=0)return n;const w=threadStop(p);return w>=0?w:p.said&&p.steps[2]==='next'||p.steps[2]==='unknown'&&p.steps[3]!=='done'?2:Math.max(0,p.steps.lastIndexOf('done'))}
${/** One invoice as its thread: six tabs over one panel, and on a narrow screen six rows that open in place. While something
 *  still has to happen the rows wait behind one line, so what a person has to do stays first on a phone. */""}
let TH=null;
async function threadCard(i,step){const c=el('section','tc','');c.id='thread';c.setAttribute('aria-label',thw().steps_of);const T=PurserThread;
  const draw=(d,want)=>{const {i,x,p,pr}=d,W=thw(),e=x&&x.booking&&x.booking.entry_ids||[],K=T.KEYS,to=(n)=>{try{history.replaceState(history.state,'','#/invoices/'+encodeURIComponent(i.id)+'/'+K[n])}catch(z){}};
    const subs=[day(i.received_at||i.issue_date),'',p.steps[2]==='done'&&x&&x.approval&&x.approval.approved_at?day(x.approval.approved_at):p.said?(p.steps[2]==='next'?tcw('w_sub'):day(p.said.at)):'',p.steps[3]==='done'?day(x&&x.at||i.paid_at):'',(p.steps[4]==='done'||p.steps[3]==='back')&&e.length?tcw(e.length===1?'entry':'entries',{n:e.join(', ')}):'',''],on=threadAt(p,want);
    const list=T.steps(p,W,{tabs:'step',on,panel:'step-panel',subs}),panel=el('div','tc-p',''),big=el('div','pt tc-big',list);panel.id='step-panel';panel.setAttribute('role','tabpanel');panel.tabIndex=0;
    const fill=(b,n)=>stepMore(b,K[n],i,stepSays(K[n],i,x,p,pr).s,p.steps[n]==='wait'),boxes=[],said=(n,at)=>{const b=el('div','tc-ev','');fill(b,n);boxes[at||0]=[b,n];return b};
    const show=(n)=>{panel.setAttribute('aria-labelledby','step-'+K[n]);panel.replaceChildren(...stepBody(K[n],i,x,p,pr,said(n),true))};show(on);T.tabs(list,(n)=>{show(n);to(n)});
    const rows=T.rows(p,W,{subs}),tall=rows,once=i.status==='paid'&&p.steps[3]==='done',open=once||K.includes(want);c.dataset.once=String(once);
    [...rows.children].forEach((li,n)=>{const [b,box]=li.children;box.append(...stepBody(K[n],i,x,p,pr,said(n,n+1)));const set=(v)=>{b.setAttribute('aria-expanded',String(v));box.hidden=!v};set(n===on);b.addEventListener('click',()=>{const v=box.hidden;set(v);if(v)to(n)})});
    const mini=el('span','pt tc-mini',''),more=el('button','tc-all',[mini,el('span','',tcw('all')),ic('chevron-down')]);more.type='button';more.setAttribute('aria-controls','thread-rows');tall.id='thread-rows';tall.classList.add('pt','tc-tall');
    const fold=(v)=>{c.dataset.open=String(v);more.setAttribute('aria-expanded',String(v))};fold(open);more.onclick=()=>fold(c.dataset.open!=='true');
    c.tell=()=>boxes.forEach(([b,n])=>fill(b,n));c.replaceChildren(big,panel,more,tall);T.on(big,'big',p);T.on(tall,'tall',p);T.on(mini,'mini',p,T.say(p,W));threadSay(i.id,{look:{x,o:d.o}})};
  draw(await threadOne(i.id,i.status?i:null),step);
  ${/* Drawn again from the records when the page says something else happened (signed, paid, booked). */""}
  c.again=async()=>{const d=await threadOne(i.id,null).catch(()=>null);if(d&&c.isConnected)draw(d,'')};return c}
${/** An invoice's page (#/invoices/AP-…, and /<step> of its thread; a step nobody knows opens the invoice). The page is
 *  invoiceView's, which calls this first and what it returns last, so that route() names a view and the portal can load it
 *  late (docs/portal-parts.md); the thread stands under its head and carries what happened, each fact in its own step. */""}
function invoiceThread(id,step){const live=running();TH=null;TH_SAID={id};askContext('/invoices/'+encodeURIComponent(id));
  const got=threadCard({id},step).catch(()=>null);return async()=>{const c=await got;if(!live())return;if(!c){threadSay(id,{look:{x:null,o:{}}});return}
  const v=view(),head=[...v.children].find((n)=>n.classList.contains('dhead'));if(!head)return;const first=head.nextElementSibling;${/* Under what was worked out of it, where that stands (./consoleCase.ts). */""}(first&&first.id==='case'?first:head).after(c);TH=c;c.tell();
  ${/* One lifted sheet on a page: the payment that waits for this person. */""}
  const lift=()=>{const b=$('#pay'),on=b&&(b.classList.contains('next')||b.querySelector('.btn.sign'));if(b)b.classList.toggle('lift',!!on)};lift();
  ${/* The page draws its head again when something happened; only another state is worth reading the records again. */""}
  const says=()=>{const d=v.querySelector('.dhead .dst');return d?d.textContent:''};let last=says();
  const w=new MutationObserver(()=>{if(!c.isConnected){w.disconnect();return}lift();const now=says();if(now!==last){last=now;c.again()}});w.observe(v,{childList:true})}}
${/** On the payments' list: the way back to the invoice this movement paid. */""}
`;

export const TRACE_CSS = THREAD_CSS + `
${/* An invoice's thread, on the page's own ground. Wide: the tabs and one panel. Narrow: six rows, or one line that opens them. */""}
.tc { container-type: inline-size; margin: 0 0 16px; } .tc-big { margin-top: -42px; } .signed-in #view .tc .tc-p > :last-child { margin-bottom: 0; } .tc-mini { flex: 0 1 190px; min-width: 0; min-height: 32px; }
.tc-p { padding: 12px 0 0; border-top: 1px solid var(--border); margin-top: 4px; } .signed-in #view .tc :is(.tc-p, .pt-in) p { margin: 0 0 8px; max-width: 68ch; font-size: 17px; line-height: 1.5; color: var(--text); } .signed-in #view .tc .tc-f { display: flex; flex-wrap: wrap; gap: 4px 20px; font-size: 15px; color: var(--muted); } .tc-f code { font-size: 15px; overflow-wrap: anywhere; color: var(--text); background: none; padding: 0; }
.signed-in #view .tc :is(.tc-p, .pt-in) a { display: inline-flex; align-items: center; min-height: 32px; font-size: 17px; font-weight: 600; } .tc-p:focus-visible { outline: 3px solid var(--accent); outline-offset: 6px; border-radius: 4px; } .pt-in { padding: 0 0 16px; }
.signed-in #view .tc-all { display: none; align-items: center; gap: 12px; width: 100%; min-height: 52px; padding: 0; border: 0; border-block: 1px solid var(--border); background: none; color: var(--text); font: inherit; font-size: 16px; font-weight: 600; cursor: pointer; text-align: left; } .tc-all > span:nth-child(2) { margin-left: auto; white-space: nowrap; } .tc-all > svg { width: 18px; height: 18px; flex: none; color: var(--muted); } .tc[data-open="true"] .tc-all > svg { transform: rotate(180deg); } .tc-tall { display: none; }
@container (max-width: 719px) { .tc-big, .tc-p { display: none; } .signed-in #view .tc-all { display: flex; } .tc[data-open="true"] .tc-tall { display: block; margin-top: 12px; } .signed-in #view .tc[data-once="true"] .tc-all { display: none; } }
.tc-ev:empty { display: none; } .signed-in #view .tc :is(.tc-in, p:has(+ .tc-in)) { display: inline; font-size: 17px; line-height: 1.5; } .signed-in #view .tc-ev ol { list-style: none; margin: 4px 0 0; padding: 0; } .tc-ev li { display: grid; grid-template-columns: 118px minmax(0, 1fr); gap: 4px 16px; margin: 0; padding: 5px 0; font-size: 16px; line-height: 1.5; max-width: 86ch; overflow-wrap: anywhere; } .tc-ev time { color: var(--muted); font-size: 15px; line-height: 1.6; } .tc-ev li b { font-weight: 600; } .tc-ev li.bad b { color: var(--refused); }
.signed-in #view .tc-ev dl { display: grid; grid-template-columns: 118px minmax(0, 1fr); gap: 6px 16px; margin: 4px 0 0; max-width: 86ch; font-size: 16px; line-height: 1.5; } .signed-in #view .tc-ev :is(dt, dd) { margin: 0; padding: 0; border: 0; font-weight: 400; } .signed-in #view .tc-ev dt { color: var(--muted); font-size: 15px; } @container (max-width: 480px) { .tc-ev li, .signed-in #view .tc-ev dl { grid-template-columns: minmax(0, 1fr); gap: 0; } .signed-in #view .tc-ev dd { margin-bottom: 8px; } }
${/* A laptop's height: the button that signs stays on the screen. Only the space between things gives way, never a word or a size. */""}
@media (min-width: 761px) and (max-height: 960px) { .tc-big { margin-top: -50px; } .signed-in #view .tc { margin-bottom: 12px; } .signed-in #view .tc-p { margin-top: 0; padding-top: 10px; }
  .signed-in #view #pay.lift:has(.btn.sign) { padding-top: 16px; } .signed-in #view #pay.lift:has(.btn.sign) > * { margin-top: 0; margin-bottom: 8px; } .signed-in #view #pay.lift > dl.facts > :is(dt, dd) { padding-block: 6px; } #view:has(> #thread) { margin-top: -20px; }
  .signed-in #view #pay.lift:has(.btn.sign) > h2 { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); margin: 0; } .signed-in #view #pay.lift:has(.btn.sign) > .note-info { padding-block: 8px; } #pay.lift:has(.btn.sign) .ps-art { width: 64px; }
  .signed-in #view .tc .tc-p p { max-width: none; font-size: 16px; } .signed-in #view .tc .tc-p :is(.tc-in, p:has(+ .tc-in)) { font-size: 16px; } }
${/* Who took a request back is told in the thread; the payment's card says it where the thread is folded. */""}
@media (min-width: 1100px) { #view:has(> #thread) .wd-said { display: none; } } .signed-in #view .split ~ .note-at { margin-top: 28px; }
${/* Cash, Receivables and a supplier's own account: figures, charts and rows on the page's own ground, with a line above each. */""}
.signed-in.w-ml #view .card, .signed-in #view:has(> .dhead .fr-who) > .card { padding: 0; border: 0 !important; border-radius: 0 !important; background: none !important; box-shadow: none !important; } .signed-in #view .ml-tiles.ml-tiles { gap: 24px 32px; margin: 26px 0 0; } .signed-in #view .ml-tiles .card.tile { padding: 14px 0 0; border-top: 1px solid var(--border) !important; } .signed-in #view .ml-tiles .tile .v { font-size: 26px; }
.signed-in #view .ml-grid.ml-grid { gap: 40px 56px; margin: 48px 0; } .signed-in #view .ml-sec { margin: 48px 0 0; } .signed-in #view .ml-seg { display: flex; gap: 26px; margin: 0 0 18px; padding: 0; background: none; border-radius: 0; border-bottom: 1px solid var(--border); } .signed-in #view .ml-seg button { min-height: 44px; padding: 8px 0; margin: 0 0 -1px; border: 0; border-bottom: 2px solid transparent; border-radius: 0; background: none; box-shadow: none; color: var(--muted); font: inherit; font-size: 17px; font-weight: 560; cursor: pointer; } .signed-in #view .ml-seg button[aria-pressed="true"] { color: var(--text); border-bottom-color: var(--accent); }
.signed-in #view .ml-thr { margin: 0 0 18px; padding: 0; background: none; color: var(--text); font-size: 16px; } .signed-in #view .ml-prop { margin: 0; padding: 18px 0; border: 0; border-block: 1px solid var(--border); border-radius: 0; background: none; box-shadow: none; } .signed-in #view .mp-what { font-size: 19px; } .signed-in #view .ml-exp { gap: 0; } .signed-in #view .ml-exp li, .signed-in #view .ml-dun li { margin: 0; padding: 14px 0; border: 0; border-top: 1px solid var(--border); border-radius: 0; background: none; box-shadow: none; font-size: 16px; } .signed-in #view .ml-dun { gap: 0; } .signed-in #view :is(.ml-exp, .ml-dun) li:first-child { border-top: 0; }
.signed-in #view .ml-r { gap: 12px 24px; padding: 14px 0; border-top: 1px solid var(--border); background: none !important; box-shadow: none; font-size: 16px; } .signed-in #view .ml-r.th, .signed-in #view .ml-r.th .amt { padding: 8px 0; border: 0; color: var(--muted); font-size: 15px; font-weight: 400; } .signed-in #view .ml-r:nth-child(2) { border-top-color: var(--text); } .signed-in #view .ml-r code { padding: 0; background: none; color: var(--text); font-size: 15px; }
${/* Below the floor is a hollow bar, not another colour; the floor's amount stands in the words under the chart. */""}
svg.chart.mlfc.mlfc .b { fill: var(--text); } svg.chart.mlfc.mlfc .b.low { fill: var(--refused); fill-opacity: .22; shape-rendering: crispEdges; } svg.chart.mlfc.mlfc line.floor { stroke: var(--accent); stroke-width: 2; stroke-dasharray: 5 4; } .klegend.klegend i.low { background: var(--refused); opacity: .4; } .klegend.klegend i.floor { border-top-color: var(--accent); }
${/* Everything on record: one closed line; open, sections on the page's own ground in two columns, no boxes. */""}
@media (min-width: 981px) { .signed-in #view .inv-rest .split2 { display: block; columns: 2; column-gap: 56px; } } .signed-in #view .inv-rest .split2 > * { break-inside: avoid; margin: 0 0 34px; min-width: 0; } .signed-in #view .inv-rest .happened { margin: 0; } .signed-in #view .inv-rest .card { padding: 0; border: 0 !important; background: none !important; box-shadow: none !important; border-radius: 0; } .signed-in #view .inv-rest .ev-list { padding: 0; } .signed-in #view .inv-rest dd, .signed-in #view .inv-rest dd * { overflow-wrap: anywhere; white-space: normal; min-width: 0; } .signed-in #view .tc .tc-ev:not(:empty, .tc-in) + a { margin-top: 8px; }
.trow.tc-on { background: var(--accent-soft); } .tc-go a { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 8px; color: var(--muted); } .tc-go a:hover { background: var(--sunken); color: var(--text); }
${/* Payments and suppliers as rows on the page's own ground: a line under each, no boxes. */""}
.signed-in #view .fr-top { display: flex; flex-wrap: wrap; align-items: end; justify-content: space-between; gap: 16px 32px; margin: 0 0 22px; } .signed-in #view .fr-top h1 { margin: 0; } .signed-in #view .fr-top input { width: min(320px, 100%); } .fr-find { flex: 0 1 320px; }
.fr-tabs { display: flex; flex-wrap: wrap; gap: 4px 26px; border-bottom: 1px solid var(--border); } .signed-in #view .fr-tabs button { appearance: none; border: 0; border-bottom: 2px solid transparent; border-radius: 0; background: none; color: var(--muted); font: inherit; font-size: 17px; font-weight: 560; min-height: 44px; padding: 8px 0; margin: 0 0 -1px; cursor: pointer; }
.signed-in #view .fr-tabs button[aria-pressed="true"] { color: var(--text); border-bottom-color: var(--accent); } .signed-in #view .fr-tabs button:hover { color: var(--text); } .fr-tabs button span { margin-left: 8px; font-size: 15px; font-weight: 460; }
.signed-in #view .fr-table { width: 100%; border-collapse: collapse; } .signed-in #view .fr-table td { padding: 16px 20px 16px 0; font-size: 16px; vertical-align: middle; border-bottom: 1px solid var(--border); background: none; } .signed-in #view .fr-table th { padding: 14px 20px 10px 0; font-size: 15px; background: none; border-bottom: 1px solid var(--border); } .signed-in #view .fr-table :is(td, th):last-child { padding-right: 0; }
.fr-who { display: grid; grid-template-columns: 42px minmax(0, 1fr); gap: 14px; align-items: center; } .fr-who > div { display: grid; gap: 2px; min-width: 0; overflow-wrap: anywhere; } .fr-who a, .fr-who b { font-size: 17px; font-weight: 640; } .signed-in #view .fr-who a { color: var(--text); text-decoration: none; } .signed-in #view .fr-who a:hover { text-decoration: underline; } .fr-who div > span { font-size: 15px; color: var(--muted); }
.fr-sq { display: grid; place-items: center; width: 42px; height: 42px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface); color: var(--text); font-size: 15px; font-weight: 640; }
.fr-ac { display: grid; gap: 2px; font-size: 15px; } .fr-ac b { font-weight: 680; color: var(--text); } .fr-ac span { color: var(--muted); } .fr-seals { display: flex; flex-wrap: wrap; gap: 2px; align-items: center; } .fr-seal .pt { display: block; } .fr-seal svg { display: block; } .fr-seal { display: grid; place-items: center; width: 38px; height: 44px; border-radius: 9px; } .fr-seal:hover { background: var(--accent-soft); } .fr-seals > span { font-size: 15px; color: var(--muted); padding-left: 6px; } .fr-tot { display: block; white-space: nowrap; font-weight: 600; }
.fr-rows { border-top: 1px solid var(--border); margin: 0 0 34px; } .signed-in #view a.fr-row { display: grid; grid-template-columns: minmax(130px, 1.1fr) minmax(180px, 1.5fr) minmax(96px, auto) minmax(120px, .8fr) 20px; gap: 6px 22px; align-items: center; padding: 14px 0; border-bottom: 1px solid var(--border); color: var(--text); text-decoration: none; } .signed-in #view a.fr-row:hover b { text-decoration: underline; }
.fr-n { display: grid; gap: 2px; min-width: 0; overflow-wrap: anywhere; } .fr-n b { font-size: 17px; font-weight: 620; } .fr-n span { font-size: 15px; color: var(--muted); } .fr-t { min-width: 0; min-height: 32px; } .fr-a { text-align: right; font-size: 17px; font-weight: 620; white-space: nowrap; } .fr-w { font-size: 16px; } .fr-go { color: var(--muted); } .fr-go svg { display: block; width: 18px; height: 18px; }
.signed-in #view .fr-h { margin: 38px 0 6px; font-size: 20px; } .signed-in #view .fr-h + .lede { margin: 0 0 16px; } .signed-in #view .fr-more { margin: 40px 0 0; padding: 0; border: 0; background: none; } .fr-more > summary { display: flex; align-items: center; gap: 10px; list-style: none; cursor: pointer; padding: 10px 0; min-height: 44px; font-size: 17px; font-weight: 600; } .fr-more > summary::-webkit-details-marker { display: none; } .fr-more > summary svg { width: 18px; height: 18px; color: var(--muted); transition: transform .15s ease; } .fr-more[open] > summary svg { transform: rotate(90deg); } @media (prefers-reduced-motion: reduce) { .fr-more > summary svg { transition: none; } }
.fr-more p { max-width: 70ch; font-size: 16px; margin: 0 0 12px; }
@media (max-width: 820px) {
  .signed-in #view .fr-table, .signed-in #view .fr-table tbody { display: block; min-width: 0; } .signed-in #view .fr-table thead { display: none; }
  .signed-in #view .fr-table tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 14px; padding: 16px 0; border-bottom: 1px solid var(--border); } .signed-in #view .fr-table td { display: block; padding: 0; border: 0; min-width: 0; } .signed-in #view .fr-table td:first-child, .signed-in #view .fr-table td.fr-acd { grid-column: 1 / -1; } .signed-in #view .fr-table td.fr-acd { padding-left: 56px; margin-top: -4px; } .signed-in #view .fr-table td.fr-acd.ok { display: none; } .signed-in #view .fr-table td.r { align-self: center; text-align: right; } .fr-seals { margin-left: 50px; flex-wrap: nowrap; } .fr-seal { width: 36px; } .fr-seals > span { padding-left: 2px; }
  .signed-in #view a.fr-row { grid-template-columns: minmax(0, 1fr) 152px; gap: 6px 10px; } .fr-n { grid-area: 1 / 1; } .fr-a { grid-area: 1 / 2; } .fr-t { grid-area: 2 / 1; } .fr-w { grid-area: 2 / 2; text-align: right; } .fr-go { display: none; } .fr-find { flex: 1 1 100%; } .signed-in #view .fr-top input { width: 100%; }
}
`;
