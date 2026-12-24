// A payment, followed from its invoice to the books (23 Dec 2026, the owner: "make sure that the invoices really have
// transactions that you can trace back"): on a paid invoice's page, five links of one chain, each with its own id and
// day, and a way to the page it is on. Everything comes from the company's transactions register (GET /v1/transactions,
// src/money/register.ts), which names the invoice, the approval, the bank's own id and the bookings of each payment. A
// link the register does not hold says so; nothing is guessed.

export const TRACE_WORDS = {
  en: {
    h: "Follow the money", s_inv: "Invoice", s_chk: "Checked", s_yes: "Signed", s_alone: "Paid by Purser", s_bank: "At the bank", s_books: "In the books",
    chk_ai: "Claude read it, Purser checked it", chk: "Read and checked by Purser", yes: "Your passkey, over these exact terms", yes_other: "Approved by a person", alone: "Within the limit, no signature", booked: "{amt} booked", booked_fee: "{amt} booked, {fee} of it is the bank's fee", booked_no: "Not booked yet", entry: "Entry {n}", entries: "Entries {n}", none: "No id yet",
    see_doc: "See the invoice", see_pay: "See the payment", see_books: "See the entry", inv: "Open the invoice",
  },
  nl: {
    h: "Volg het geld", s_inv: "Factuur", s_chk: "Gecontroleerd", s_yes: "Getekend", s_alone: "Betaald door Purser", s_bank: "Bij de bank", s_books: "In de boeken",
    chk_ai: "Claude las hem, Purser controleerde hem", chk: "Gelezen en gecontroleerd door Purser", yes: "Jouw passkey, over precies deze gegevens", yes_other: "Goedgekeurd door een mens", alone: "Binnen de limiet, zonder handtekening", booked: "{amt} geboekt", booked_fee: "{amt} geboekt, waarvan {fee} bankkosten", booked_no: "Nog niet geboekt", entry: "Boeking {n}", entries: "Boekingen {n}", none: "Nog geen nummer",
    see_doc: "Bekijk de factuur", see_pay: "Bekijk de betaling", see_books: "Bekijk de boeking", inv: "Open de factuur",
  },
} as const;

export const TRACE_JS = String.raw`
// --- A payment followed from its invoice to the books (./consoleTrace.ts) ----------------------------------------------
const TC_W=` + JSON.stringify(TRACE_WORDS).replace(/</g, "\\u003c") + String.raw`;
const tcw=(k,v)=>{let s=TC_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
/** The register's row for this invoice's payment, or null: by the invoice's own id, and only one that moved. */
const traceRow=(id,rows)=>(rows||[]).find((x)=>x.moved&&x.direction==='out'&&x.invoice&&x.invoice.ap_id===id)||null;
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

export const TRACE_CSS = `
.signed-in #view .tc { padding: 22px 24px 24px; margin: 0 0 22px; } .signed-in #view .tc h2 { margin: 0 0 18px; font-size: 17px; } .tc ol { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 0; }
.tc li { position: relative; display: grid; gap: 12px; align-content: start; padding-right: 18px; } .tc li:not(:last-child)::before { content: ""; position: absolute; left: 32px; right: 4px; top: 13px; height: 2px; background: var(--accent); } .tc li:has(+ .wait)::before { background: var(--border) !important; }
.tc-d { position: relative; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 8px; background: var(--accent); color: var(--surface); } .tc-d svg { display: block; width: 16px; height: 16px; } .tc .wait .tc-d { background: var(--sunken); color: var(--muted); }
.tc-b { display: grid; gap: 5px; min-width: 0; font-size: 15px; overflow-wrap: anywhere; } .tc-b b { font-size: 16px; } .tc-b a { font-weight: 600; } .tc-id { font-size: 14px; } .signed-in #view .tc .tc-id code.idc { white-space: normal; overflow-wrap: anywhere; word-break: break-all; } .trow.tc-on { background: var(--accent-soft); } .tc-go a { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 8px; color: var(--muted); } .tc-go a:hover { background: var(--sunken); color: var(--text); }
@media (max-width: 900px) { .tc ol { grid-template-columns: minmax(0, 1fr); } .tc li { grid-template-columns: 28px minmax(0, 1fr); gap: 14px; padding: 0 0 20px; } .tc li:last-child { padding-bottom: 0; } .tc li:not(:last-child)::before { left: 13px; right: auto; top: 32px; bottom: 4px; width: 2px; height: auto; } }
`;
