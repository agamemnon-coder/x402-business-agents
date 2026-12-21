// The first screen after logging in (21 Dec 2026, owner-directed): what needs me now, then the rest. Three short lists of
// the company's own invoices, each a row (who, why, how much, what to do), and the lines that are about this person:
//   To sign         an invoice's payment waiting for a signature: "Sign" opens its page, where the exact terms are signed
//                   with the passkey. Nothing is signed from this list.
//   Held            stopped by a check, with the reason in one plain line
//   Ready           passed every check; whoever manages the company sends it for signing
//   Paid            the newest: on its own within the limit, or signed (the audit log says which: GET /v1/approvals/register)
//   the pilot       days left, own invoices used, the most one payment may be, the report (GET /v1/pilot/summary)
//   what is off     for an owner: a way of telling people this cloud has not set up, said here instead of nothing
// Every figure is the API's answer. The figures and charts there were before follow below, as each person arranged them.

export const TODAY_WORDS = {
  en: {
    n0: "Nothing needs you right now", n1: "One invoice needs you", n: "{n} invoices need you", sub: "{company}, {day}", test: "{company}, {day}. Test money only.",
    sign_h: "To sign", held_h: "Held", ready_h: "Ready to send for signing", paid_h: "Paid", more: "{n} more", all: "All invoices",
    sign: "Sign", waits: "Waits for {who}", cfo: "the CFO", due: "due {day}", held: "Held", ready: "Checks passed", open: "Open", alone: "Paid by itself", signed: "Signed and paid", paid_on: "{day}",
    empty_h: "No invoices yet", empty_p: "Upload one, or mail it in. Purser reads it, checks it and shows here what it would do.", empty_b: "Add an invoice", rest: "Figures and charts",
    p_h: "Your pilot", p_left: "{n} days left", p_left1: "Last day", p_sub: "Ends {day}. {used} of {limit} invoices used.", p_max: "At most {amt} of test money in one payment, and only with your signature.", p_report: "See the report",
    p_warn: "Your pilot ends on {day}. To go on, ask for more time in the Pilot desk.", p_over: "Your pilot ended on {day}. Everything stays readable. Ask for more time before {close}, or Purser closes this company then and deletes its data 30 days later.",
    p_over_b: "Take your export", p_receipt: "Deletion receipt", p_used: "Your {limit} invoices are used. Ask for more in the Pilot desk.",
    off_mail_h: "E-mail from Purser is off", off_mail_p: "This cloud can't send e-mail yet, so sign-in changes, pilot dates and payments to sign show here only. Add Slack, Teams or ntfy to be told outside Purser.", off_mail_b: "Add a channel",
    d_h: "Deletion receipt", d_open: "Nothing has been closed or deleted yet.", d_closed: "This pilot was closed on {closed}. Sign-ins, passkeys and keys are gone. Everything else is deleted after {after}.", d_deleted: "Everything of this pilot was deleted on {deleted}: invoices, documents, books and records.", d_none: "This receipt doesn't exist. Check the link you were sent.",
    w_bank: "Bank account differs from the one on file", w_new: "New supplier: check who they are first", w_dup: "Looks like an invoice you already have", w_sum: "The amounts don't add up", w_pressure: "Asks to pay without your checks", w_real: "A pilot never pays a real bank account",
    w_sender: "The sender's e-mail could not be verified", w_country: "Purser can't pay this country yet", w_currency: "Purser can't pay this currency yet", w_missing: "Something is missing on the invoice", w_iban: "The bank account number is not valid", w_text: "Holds text meant to steer an AI", w_scan: "Read from a picture: check the amount", w_not: "This isn't an invoice to pay", w_amount: "Much higher than this supplier's usual", w_person: "A person needs to look at it",
  },
  nl: {
    n0: "Er is nu niets voor jou", n1: "Eén factuur heeft jou nodig", n: "{n} facturen hebben jou nodig", sub: "{company}, {day}", test: "{company}, {day}. Alleen testgeld.",
    sign_h: "Te tekenen", held_h: "Vastgehouden", ready_h: "Klaar om te laten tekenen", paid_h: "Betaald", more: "Nog {n}", all: "Alle facturen",
    sign: "Teken", waits: "Wacht op {who}", cfo: "de CFO", due: "vervalt {day}", held: "Vastgehouden", ready: "Controles in orde", open: "Open", alone: "Vanzelf betaald", signed: "Getekend en betaald", paid_on: "{day}",
    empty_h: "Nog geen facturen", empty_p: "Upload er een of mail hem in. Purser leest en controleert hem, en laat hier zien wat het zou doen.", empty_b: "Factuur toevoegen", rest: "Cijfers en grafieken",
    p_h: "Je pilot", p_left: "Nog {n} dagen", p_left1: "Laatste dag", p_sub: "Eindigt {day}. {used} van {limit} facturen gebruikt.", p_max: "Hoogstens {amt} testgeld per betaling, en alleen met jouw handtekening.", p_report: "Bekijk het rapport",
    p_warn: "Je pilot eindigt op {day}. Wil je verder, vraag dan om meer tijd in de Pilotdesk.", p_over: "Je pilot is geëindigd op {day}. Alles blijft leesbaar. Vraag voor {close} om meer tijd, anders sluit Purser dit bedrijf dan en verwijdert de gegevens 30 dagen later.",
    p_over_b: "Maak je export", p_receipt: "Verwijderbewijs", p_used: "Je {limit} facturen zijn gebruikt. Vraag om meer in de Pilotdesk.",
    off_mail_h: "E-mail van Purser staat uit", off_mail_p: "Deze cloud kan nog geen e-mail sturen. Wijzigingen in het inloggen, pilotdata en betalingen om te tekenen zie je dus alleen hier. Voeg Slack, Teams of ntfy toe om het ook buiten Purser te horen.", off_mail_b: "Kanaal toevoegen",
    d_h: "Verwijderbewijs", d_open: "Er is nog niets gesloten of verwijderd.", d_closed: "Deze pilot is gesloten op {closed}. Inlogs, passkeys en sleutels zijn weg. De rest wordt verwijderd na {after}.", d_deleted: "Alles van deze pilot is verwijderd op {deleted}: facturen, documenten, boekhouding en gegevens.", d_none: "Dit bewijs bestaat niet. Controleer de link die je kreeg.",
    w_bank: "Rekeningnummer wijkt af van wat bekend is", w_new: "Nieuwe leverancier: ga eerst na wie het is", w_dup: "Lijkt op een factuur die je al hebt", w_sum: "De bedragen kloppen niet", w_pressure: "Vraagt om te betalen zonder je controles", w_real: "Een pilot betaalt nooit een echte rekening",
    w_sender: "De afzender van de e-mail is niet te controleren", w_country: "Purser kan dit land nog niet betalen", w_currency: "Purser kan deze valuta nog niet betalen", w_missing: "Er ontbreekt iets op de factuur", w_iban: "Het rekeningnummer klopt niet", w_text: "Bevat tekst die een AI wil sturen", w_scan: "Gelezen van een foto: controleer het bedrag", w_not: "Dit is geen factuur om te betalen", w_amount: "Veel hoger dan gewoonlijk bij deze leverancier", w_person: "Iemand moet ernaar kijken",
  },
} as const;

/** A check's finding (src/ap/checks.ts codes) as one plain line; any other says a person needs to look. */
const WHY: Record<string, string> = {
  bank_details_changed: "w_bank", bank_change_language: "w_bank", possible_fraud: "w_bank", payee_blocked: "w_person", new_supplier: "w_new", possible_duplicate: "w_dup", duplicate: "w_dup", possible_split: "w_dup",
  sum_mismatch: "w_sum", totals_mismatch: "w_sum", ambiguous_total: "w_sum", pressure_language: "w_pressure", sandbox_real_iban: "w_real", sender_unverified: "w_sender", country_not_paid: "w_country", currency_not_paid: "w_currency", account_currency: "w_currency",
  missing_fields: "w_missing", no_bank_details: "w_missing", iban_invalid: "w_iban", bank_details_invalid: "w_iban", instructions_in_document: "w_text", hidden_text: "w_text", text_under_picture: "w_text", read_from_scan: "w_scan", text_not_read: "w_scan", no_text: "w_scan",
  not_an_invoice: "w_not", receipt: "w_not", reminder: "w_not", credit_note: "w_not", unusual_amount: "w_amount", unusual_for_supplier: "w_amount",
};

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const TODAY_JS = String.raw`
// --- What needs me now (cloud/src/consoleToday.ts) --------------------------------------------------------------------
const TD_W=` + json(TODAY_WORDS) + String.raw`;
function td(k,v){const W=TD_W[NL?'nl':'en'];let s=W[k]??TD_W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s}
const TD_WHY=` + json(WHY) + String.raw`;
// Why an invoice is held: its most serious finding in one line; a changed bank account goes before the rest.
function heldWhy(i){const fs=(i.findings||[]).filter((f)=>f&&f.level!=='warn'&&f.level!=='info');const all=fs.length?fs:(i.findings||[]);
  const sig=all.flatMap((f)=>f.signals||[]).map((s)=>s.code);const code=sig.includes('bank_details_changed')?'bank_details_changed':(all[0]||{}).code;
  if(!code&&i.status==='needs_vendor')return td('w_new');return td(TD_WHY[code]||'w_person')}
const tdRow=(i,sub,right,amt)=>{const main=el('a','td-m',[el('b','',String(i.vendor||i.id)),el('span','m',sub)]);main.href='#/invoices/'+encodeURIComponent(i.id);
  return el('div','row-s td-r',[el('div','',[main]),el('span','amt num',amt||ma(i.currency,i.total)),right])};
const tdLab=(h,n,href)=>el('div','lab',[el('h2','',h),n?(()=>{const a=el('a','',n);a.href=href;return a})():null]);
/** The lists, and how many of them are this person's to act on. */
function todayTop(m,items,D,o){
  const now=o.now,may=!!m.approves||(m.scopes||[]).includes('approve'),owner=(m.scopes||[]).includes('admin');
  const sign=items.filter((i)=>i.status==='waiting_cfo'),held=items.filter((i)=>['needs_review','needs_vendor','blocked'].includes(i.status)),ready=items.filter((i)=>i.status==='ready');
  const paid=items.filter((i)=>i.status==='paid').sort((a,b)=>String(b.paid_at||'').localeCompare(String(a.paid_at||'')));
  const alone=new Set(((o.reg&&o.reg.items)||[]).filter((x)=>x.outcome==='within_limit').map((x)=>x.invoice_id));
  const due=(i)=>[i.invoice_no,i.due_date?td('due',{day:dday(i.due_date)}):null].filter(Boolean).join(', ');
  const status=(icon,words,cls)=>el('span','st'+(cls?' '+cls:''),[ic(icon),words]);
  const signBtn=(i)=>{if(!may)return status('clock',td('waits',{who:td('cfo')}));const a=el('a','btn sign',[ic('scan-face'),td('sign')]);a.href='#/invoices/'+encodeURIComponent(i.id);a.setAttribute('aria-label',td('sign')+': '+(i.vendor||i.id));return a};
  const mine=(may?sign.length:0)+(owner||(m.scopes||[]).includes('ap')?held.length+ready.length:0);
  const day=stampDay(now);const out=[el('div','head',[el('div','',[el('h1','',mine===0?td('n0'):mine===1?td('n1'):td('n',{n:mine})),el('p','lede'+(m.demo||m.sandbox?' td-lede':''),td(m.demo||m.sandbox?'test':'sub',{company:m.tenant.name||'',day}))])])];
  const ro=readOnlyLine();if(ro)out.push(ro);
  if(idNote&&!String(location.hash).startsWith('#/settings')){out.push(el('div','td-note',note(idNote[0],idNote[1])));idNote=null}
  const list=(id,h,xs,row,max,href)=>{if(!xs.length)return;const c=el('div','card rows',xs.slice(0,max).map(row));c.id='td-'+id;out.push(tdLab(h,xs.length>max?td('more',{n:xs.length-max}):null,href),c)};
  list('sign',td('sign_h'),sign,(i)=>tdRow(i,due(i),signBtn(i)),6,'#/invoices?f=waiting_cfo');
  list('held',td('held_h'),held,(i)=>tdRow(i,heldWhy(i),status('triangle-alert',td('held'),'held')),5,'#/invoices?f=act');
  list('ready',td('ready_h'),ready,(i)=>tdRow(i,due(i),status('circle-check',td('ready'))),4,'#/invoices?f=act');
  if(!items.length&&!m.demo){const b=el('a','btn primary',td('empty_b'));b.href='#/invoices';out.push(el('div','card rows',[el('div','row-s',[el('div','',[el('b','',td('empty_h')),el('span','m',td('empty_p'))]),b])]))}
  if(o.pilot&&o.pilot.pilot)out.push(...pilotLines(o.pilot));
  list('paid',td('paid_h'),paid,(i)=>tdRow(i,[i.invoice_no,i.paid_at?dday(i.paid_at):null].filter(Boolean).join(', '),status('circle-check',td(alone.has(i.id)?'alone':'signed'))),4,'#/invoices?f=paid');
  if(owner&&!m.demo&&CFG.tells&&!CFG.tells.email){const a=el('a','btn',td('off_mail_b'));a.href='#/connections?at=alerts';const c=el('div','card rows',[el('div','row-s',[el('div','',[el('b','',td('off_mail_h')),el('span','m',td('off_mail_p'))]),a])]);c.id='td-off';out.push(el('div','lab',''),c)}
  return out}
const stampDay=(ms)=>new Intl.DateTimeFormat(NL?'nl-NL':'en-GB',{day:'numeric',month:'long',year:'numeric'}).format(new Date(ms));
// A pilot company's own line: where it stands, what ends when, the report; near and past the end, what happens next.
function pilotLines(p){const day=(d)=>stampDay(Date.parse(d+'T12:00:00Z'));const link=(k,href)=>{const a=el('a','btn',td(k));a.href=href;return a};
  const rows=[el('div','row-s',[el('div','',[el('b','',p.ended==='days'?td('p_h'):p.days_left<=1?td('p_left1'):td('p_left',{n:p.days_left})),el('span','m',td('p_sub',{day:day(p.ends_on),used:p.invoices.used,limit:p.invoices.limit})+(p.payment_max_cents?' '+td('p_max',{amt:cur('EUR')+' '+cents(p.payment_max_cents)}):''))]),link('p_report',p.report)])];
  if(p.ended==='days')rows.push(el('div','row-s',[el('div','',[el('b','w1',[ic('triangle-alert'),' ',td('p_over',{day:day(p.ends_on),close:p.closes_on?day(p.closes_on):''})]),p.receipt?el('span','m',(()=>{const a=el('a','',td('p_receipt'));a.href=new URL(p.receipt).hash;return a})()):null]),link('p_over_b','#/settings?at=set-data')]));
  else if(p.ended==='invoices')rows.push(el('div','row-s',el('div','',el('b','w1',[ic('triangle-alert'),' ',td('p_used',{limit:p.invoices.limit})]))));
  else if(p.warned)rows.push(el('div','row-s',el('div','',el('b','',td('p_warn',{day:day(p.ends_on)})))));
  const c=el('div','card rows',rows);c.id='td-pilot';return [tdLab(td('p_h')),c]}
// The receipt of an ended pilot's deletion (GET /v1/pilot/deletion/{receipt}): open to whoever has its address; days only.
async function deletedView(q){title(td('d_h'));const r=q.get('r')||'';const say=(k,v)=>siCard([el('h1','',td('d_h')),el('p','m',td(k,v))]);
  if(!/^[A-Za-z0-9]{20,64}$/.test(r))return say('d_none');
  try{const d=await api('/v1/pilot/deletion/'+r,{token:'-'});const day=(x)=>stampDay(Date.parse(x+'T12:00:00Z'));say('d_'+d.state,{closed:d.closed_on?day(d.closed_on):'',after:d.deletes_after?day(d.deletes_after):'',deleted:d.deleted_on?day(d.deleted_on):''})}
  catch(e){if(e.status===404)return say('d_none');throw e}}
`;
