// A payment, followed from its invoice to the books (23 Dec 2026, the owner: "make sure that the invoices really have
// transactions that you can trace back"): on a paid invoice's page, five links of one chain, each with its own id and
// day, and a way to the page it is on. Everything comes from the company's transactions register (GET /v1/transactions,
// src/money/register.ts), which names the invoice, the approval, the bank's own id and the bookings of each payment. A
// link the register does not hold says so; nothing is guessed.

import { THREAD_CSS, THREAD_JS } from "../../src/ui/thread.js";

export const TRACE_WORDS = {
  en: {
    h: "Follow the money", s_inv: "Invoice", s_chk: "Checked", s_yes: "Signed", s_alone: "Paid by Purser", s_bank: "At the bank", s_books: "In the books",
    chk_ai: "Claude read it, Purser checked it", chk: "Read and checked by Purser", yes: "Your passkey, over these exact terms", yes_other: "Approved by a person", alone: "Within the limit, no signature", booked: "{amt} booked", booked_fee: "{amt} booked, {fee} of it is the bank's fee", booked_no: "Not booked yet", entry: "Entry {n}", entries: "Entries {n}", none: "No id yet",
    see_doc: "See the invoice", see_pay: "See the payment", see_books: "See the entry", inv: "Open the invoice",
    th: { steps: ["Invoice", "Checked", "Signed", "Paid", "Booked", "Proof"], head: "Approval", you: "You sign", to_sign: "To sign", half: "One of two signed", alone: "In your limit", held: "Held", refused: "Refused", bank: "At the bank", unknown: "Unknown", not_yet: "Not yet", not_done: "Not done", steps_of: "The steps of this payment" },
  },
  nl: {
    h: "Volg het geld", s_inv: "Factuur", s_chk: "Gecontroleerd", s_yes: "Getekend", s_alone: "Betaald door Purser", s_bank: "Bij de bank", s_books: "In de boeken",
    chk_ai: "Claude las hem, Purser controleerde hem", chk: "Gelezen en gecontroleerd door Purser", yes: "Jouw passkey, over precies deze gegevens", yes_other: "Goedgekeurd door een mens", alone: "Binnen de limiet, zonder handtekening", booked: "{amt} geboekt", booked_fee: "{amt} geboekt, waarvan {fee} bankkosten", booked_no: "Nog niet geboekt", entry: "Boeking {n}", entries: "Boekingen {n}", none: "Nog geen nummer",
    see_doc: "Bekijk de factuur", see_pay: "Bekijk de betaling", see_books: "Bekijk de boeking", inv: "Open de factuur",
    th: { steps: ["Factuur", "Gecontroleerd", "Getekend", "Betaald", "Geboekt", "Bewijs"], head: "Akkoord", you: "Jij tekent", to_sign: "Te tekenen", half: "Een van twee getekend", alone: "Binnen je limiet", held: "Tegengehouden", refused: "Geweigerd", bank: "Bij de bank", unknown: "Onbekend", not_yet: "Nog niet", not_done: "Niet gedaan", steps_of: "De stappen van deze betaling" },
  },
} as const;

export const TRACE_JS = THREAD_JS + String.raw`
// --- A payment followed from its invoice to the books (./consoleTrace.ts) ----------------------------------------------
const TC_W=` + JSON.stringify(TRACE_WORDS).replace(/</g, "\\u003c") + String.raw`;
const tcw=(k,v)=>{let s=TC_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
/** The register's row for this invoice's payment, or null: by the invoice's own id, and only one that moved. */
const traceRow=(id,rows)=>(rows||[]).find((x)=>x.moved&&x.direction==='out'&&x.invoice&&x.invoice.ap_id===id)||null;
/** The register's row for this invoice's payment while it is on its way too: the one that moved, else the newest sent. */
const threadRow=(id,rows)=>traceRow(id,rows)||(rows||[]).find((x)=>x.direction==='out'&&x.invoice&&x.invoice.ap_id===id)||null;
/** An invoice as the six steps of src/ui/thread.ts, each from its own record and from nothing else: the invoice's status,
 *  its row in the register (x, or null) and, where the page has them, the engine's view of its payment request (o.pr),
 *  that a check holds it (o.held) and whether the reader may sign (o.signer). What no record says is unknown. Pure. */
function threadOf(i,x,o){
  const s=i.status,pr=o&&o.pr||null,U='unknown',N='next',D='done',set=(steps,more)=>({steps,by:null,sha:null,...more});
  const a=x&&x.approval||{},sent=!!x&&!x.moved&&a.decision==='APPROVED';
  // Who said yes: a passkey over terms this record names, Purser's code within the limit, or a person in another way.
  const who=()=>{if(a.decision!=='APPROVED')return a.required===false&&a.method==='within_limit'?{by:'alone'}:{};
    return a.required===false?{by:'alone'}:a.method==='passkey'&&a.terms_sha256?{by:'you',sha:a.terms_sha256}:{by:'other'}};
  if(s==='paid')return x&&x.moved?set([D,D,D,D,x.booking&&(x.booking.entry_ids||[]).length?D:N,x.proof?D:N],who()):set([D,D,D,D,U,U]);
  if(s==='blocked'||s==='rejected')return i.proposal_id&&s==='rejected'?set([D,D,'refused',N,N,N]):set([D,'refused',N,N,N,N]);
  if(s==='needs_review'||s==='needs_vendor'||o&&o.held)return set([D,'held',N,N,N,N]);
  if(s==='ready')return set([D,D,N,N,N,N]);
  if(s!=='waiting_cfo')return set([D,U,U,U,U,U]);
  if(pr&&['APPROVED','EXECUTING','EXECUTED','FAILED'].includes(pr.status))
    return set([D,D,D,{APPROVED:N,EXECUTING:'bank',EXECUTED:'bank'}[pr.status]||U,N,N],pr.signed_note&&pr.terms_sha256?{by:'you',sha:pr.terms_sha256}:{});
  if(sent)return set([D,D,D,/^(SUBMITT|PROCESS|PENDING|SENT|IN_)/.test(String(x.status))?'bank':U,N,N],who());
  const part=!!(pr&&(pr.cosigned_by||[]).length);
  return set([D,D,'wait',N,N,N],{sha:pr&&pr.terms_sha256||null,part,yours:!(o&&o.signer===false)})}
/** This page's words for the thread, and a payment's state in one of them. */
const thw=()=>TC_W[NL?'nl':'en'].th;
const threadWord=(p,i)=>{const n=p.steps.findIndex((s)=>['wait','held','refused','bank'].includes(s));return n<0?statusWords(i.status,i.status_words):PurserThread.name(p,n,thw())};
const threadLabel=(p,i)=>(i.invoice_no||i.id)+', '+ma(i.currency,i.total)+': '+PurserThread.say(p,thw());
/** Every invoice and the newest movements, for the pages that draw many threads. whole: every invoice was read. */
async function threadData(){let items=[],cur=null,n=0;
  const tx=api('/v1/transactions?limit=200').catch((e)=>{if(e instanceof Expired)throw e;return null});
  do{const p=await api('/v1/invoices?limit=200'+(cur?'&cursor='+encodeURIComponent(cur):''));items=items.concat(p.items||[]);cur=p.next_cursor}while(cur&&++n<5);
  const r=await tx,m=await me().catch(()=>null),o={signer:!m||(m.scopes||[]).includes('approve')};
  return {items,whole:!cur,of:(i)=>threadOf(i,threadRow(i.id,r&&r.items),o)}}
/** One payment as a small seal that opens it; its whole thread is in its name. */
function sealLink(i,p){const a=el('a','fr-seal',el('span','pt',PurserThread.tiny(p.sha,PurserThread.seal(p),32))),l=threadLabel(p,i);a.href='#/invoices/'+encodeURIComponent(i.id);a.title=l;a.setAttribute('aria-label',l);return a}
/** One payment as a row: its number and day, its thread, its amount and its state in a word. */
function threadRowLink(i,p){const d=el('span','fr-t pt'),a=el('a','fr-row',[el('span','fr-n',[el('b','',i.invoice_no||i.id),el('span','',day(i.received_at||i.issue_date))]),d,el('span','fr-a num',ma(i.currency,i.total)),el('span','fr-w',threadWord(p,i)),el('span','fr-go',ic('chevron-right'))]);
  a.href='#/invoices/'+encodeURIComponent(i.id);PurserThread.on(d,'mini',p,PurserThread.say(p,thw()));return a}
function traceSteps(i,x){const a=x.approval||{},e=(x.booking&&x.booking.entry_ids)||[],alone=a.required===false,code=(v)=>v?el('code','idc',v):null;
  return [
    {k:'s_inv',id:code(i.id),p:[i.invoice_no||'',day(i.received_at||i.issue_date)].filter(Boolean).join(', '),to:'#as-received',go:'see_doc'},
    {k:'s_chk',p:tcw(/claude/i.test(String(i.read_by||''))?'chk_ai':'chk')},
    {k:alone?'s_alone':'s_yes',id:code(a.proposal_id),p:tcw(alone?'alone':a.method==='passkey'?'yes':'yes_other'),h:a.terms_sha256},
    {k:'s_bank',id:x.proof?code(String(x.proof)):tcw('none'),p:ma(x.currency,x.amount)+', '+day(x.at),to:'#/transactions?invoice='+encodeURIComponent(i.id),go:'see_pay'},
    {k:'s_books',id:e.length?tcw(e.length===1?'entry':'entries',{n:e.join(', ')}):null,p:e.length&&x.booking.booked?tcw(x.fee&&Number(x.fee.amount)>0&&x.fee.currency===x.currency?'booked_fee':'booked',{fee:x.fee?ma(x.fee.currency,x.fee.amount):'',amt:ma(x.currency,String(x.booking.booked).replace('-',''))}):tcw('booked_no'),to:e.length?'#/books':null,go:'see_books',wait:!e.length}]}
async function traceCard(i){const r=await api('/v1/transactions?limit=200').catch((e)=>{if(e instanceof Expired)throw e;return null}),x=traceRow(i.id,r&&r.items);if(!x)return null;
  const li=traceSteps(i,x).map((s)=>{const go=s.to?el('a','',tcw(s.go)):null;if(go){go.href=s.to;if(s.to==='#as-received')go.onclick=(e)=>{e.preventDefault();const d=$('#as-received');if(d)d.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'})}}
    return el('li',s.wait?'wait':'',[el('i','tc-d',ic(s.wait?'clock':'check')),el('div','tc-b',[el('b','',tcw(s.k)),s.id?el('span','tc-id',s.id):null,el('span','',s.p),s.h?el('span','tc-id',el('code','idc',s.h.slice(0,16)+'…')):null,go])])});
  const c=el('section','card tc',[el('h2','',tcw('h')),el('ol','',li)]);c.id='trace';return c}
/** On the payments' list: the way back to the invoice this movement paid. */
const traceBack=(r)=>{if(!(r.invoice&&r.invoice.ap_id))return el('span','');const a=el('a','',ic('chevron-right'));a.href='#/invoices/'+encodeURIComponent(r.invoice.ap_id);a.setAttribute('aria-label',tcw('inv')+': '+(r.counterparty||r.invoice.ap_id));return el('span','tc-go',a)};
`;

export const TRACE_CSS = THREAD_CSS + `
.signed-in #view .tc { padding: 22px 24px 24px; margin: 0 0 22px; } .signed-in #view .tc h2 { margin: 0 0 18px; font-size: 17px; } .tc ol { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 0; }
.tc li { position: relative; display: grid; gap: 12px; align-content: start; padding-right: 18px; } .tc li:not(:last-child)::before { content: ""; position: absolute; left: 32px; right: 4px; top: 13px; height: 2px; background: var(--accent); } .tc li:has(+ .wait)::before { background: var(--border) !important; }
.tc-d { position: relative; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 8px; background: var(--accent); color: var(--surface); } .tc-d svg { display: block; width: 16px; height: 16px; } .tc .wait .tc-d { background: var(--sunken); color: var(--muted); }
.tc-b { display: grid; gap: 5px; min-width: 0; font-size: 15px; overflow-wrap: anywhere; } .tc-b b { font-size: 16px; } .tc-b a { font-weight: 600; } .tc-id { font-size: 14px; } .tc-id code { white-space: normal; } .trow.tc-on { background: var(--accent-soft); } .tc-go a { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 8px; color: var(--muted); } .tc-go a:hover { background: var(--sunken); color: var(--text); }
@media (max-width: 900px) { .tc ol { grid-template-columns: minmax(0, 1fr); } .tc li { grid-template-columns: 28px minmax(0, 1fr); gap: 14px; padding: 0 0 20px; } .tc li:last-child { padding-bottom: 0; } .tc li:not(:last-child)::before { left: 13px; right: auto; top: 32px; bottom: 4px; width: 2px; height: auto; } }
/* Payments and suppliers as rows on the page's own ground: a line under each, no boxes. */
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
  .signed-in #view .fr-table, .signed-in #view .fr-table tbody { display: block; min-width: 0; } .signed-in #view .fr-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .signed-in #view .fr-table tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 14px; padding: 16px 0; border-bottom: 1px solid var(--border); } .signed-in #view .fr-table td { display: block; padding: 0; border: 0; min-width: 0; } .signed-in #view .fr-table td:first-child, .signed-in #view .fr-table td.fr-acd { grid-column: 1 / -1; } .signed-in #view .fr-table td.fr-acd { padding-left: 56px; margin-top: -4px; } .signed-in #view .fr-table td.fr-acd.ok { display: none; } .signed-in #view .fr-table td.r { align-self: center; text-align: right; } .fr-seals { margin-left: 50px; flex-wrap: nowrap; } .fr-seal { width: 36px; } .fr-seals > span { padding-left: 2px; }
  .signed-in #view a.fr-row { grid-template-columns: minmax(0, 1fr) 152px; gap: 6px 10px; } .fr-n { grid-area: 1 / 1; } .fr-a { grid-area: 1 / 2; } .fr-t { grid-area: 2 / 1; } .fr-w { grid-area: 2 / 2; text-align: right; } .fr-go { display: none; } .fr-find { flex: 1 1 100%; } .signed-in #view .fr-top input { width: 100%; }
}
`;
