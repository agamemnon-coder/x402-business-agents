// Purser Cloud's Suppliers page (#/suppliers, 12 Dec 2026; GET /v1/suppliers/summary in ./valueRoutes.ts): the company's
// suppliers, from its suppliers on file and its invoices: how many invoices each sent (held and paid among them), the
// totals per currency (integer cents, never added across currencies), the last invoice and the status on file. A search
// box asks the route by name. Supplier names and invoice numbers are supplier-written text: set as text, never markup.
// "Bring your suppliers" (12 Dec, the pilot's first step): a signed-in person imports the company's supplier list as CSV
// (POST /v1/suppliers/import: name, IBAN or its last four, country). On the list is not on file: a new supplier's first
// invoice still waits for a person's check of its bank details and the CFO's passkey, and the page says so. Nothing here
// changes a supplier on file or a bank account: those changes are checked and called back on their own pages.
//
// The script goes into the console at __UI__ (cloud/src/console.ts) after ./consoleShadow.ts, whose shared parts it
// uses (vxw, vxFig, vxPill, vxMoney, vxLink, vxCsv, vxWriter), and the console's helpers: el, head, title, view, api, fld, note,
// stateBox, day, riseIn, Expired, NL.

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const SUPPLIERS_WORDS = {
  en: {
    h: "Suppliers", lede: "Who sends you invoices: how many, how much per currency, the last one, and whether the supplier is on file.",
    search: "Search suppliers", ph: "A supplier's name", count: "Suppliers", on_file: "On file", listed: "On your list", with_held: "With held invoices", invoices: "Invoices",
    supplier: "Supplier", status: "Status", totals: "Totals", last: "Last invoice", held: "{n} held", paid: "{n} paid", not_on_file: "not on file", on_your_list: "on your list · not on file yet",
    unreadable: "{n} without a readable total", none_h: "No suppliers yet", none: "Suppliers appear here as their invoices arrive, are put on file, or you bring your list.",
    none_q: "No supplier matches “{q}”.", more: "The 200 most recent are listed; search to find others.",
    acct_matches: "account ••{l4} as on your list (listed by {by}, {at})", acct_differs: "account differs from your list (••{l4}, listed by {by}, {at})",
    all: "All suppliers", p_gone: "This supplier is not on file.", p_acct: "On file. Account ending in {l4}.", p_when: "Asked on {when}.", p_stop: "Purser pays nothing to this account, whoever signs, until its bank says yes.", p_no: "Its bank said no to this name before, and has not said yes since.", p_missed: "A question on {when} did not reach the bank. It counts for nothing.", p_inv: "Their invoices", p_none: "No invoice from them yet.", bank_no: "its bank says the account is another name's",
    imp_h: "Bring your suppliers", imp_lede: "A CSV with the columns name, iban and country (a full IBAN, or only its last four). A full IBAN is checked and kept only as its last four and a hash; never stored.",
    imp_rule: "On your list is not on file: a new supplier's first invoice still waits for a person to check its bank details with the supplier and for the CFO's passkey. The list lets Purser say whether an invoice's account matches the one you gave. An import never changes a listed account.",
    imp_file: "Supplier list (CSV)", imp_go: "Import suppliers", imp_done: "{added} added, {unchanged} already on the list: {listed} on your list.",
  },
  nl: {
    h: "Leveranciers", lede: "Wie je facturen stuurt: hoeveel, hoeveel per valuta, de laatste, en of de leverancier bekend is.",
    search: "Zoek leveranciers", ph: "Naam van een leverancier", count: "Leveranciers", on_file: "Bekend", listed: "Op je lijst", with_held: "Met tegengehouden facturen", invoices: "Facturen",
    supplier: "Leverancier", status: "Status", totals: "Totalen", last: "Laatste factuur", held: "{n} tegengehouden", paid: "{n} betaald", not_on_file: "niet bekend", on_your_list: "op je lijst · nog niet bekend",
    unreadable: "{n} zonder leesbaar totaal", none_h: "Nog geen leveranciers", none: "Leveranciers verschijnen hier zodra hun facturen binnenkomen, ze worden vastgelegd, of je je lijst aanlevert.",
    none_q: "Geen leverancier past bij “{q}”.", more: "De 200 meest recente staan hier; zoek om andere te vinden.",
    acct_matches: "rekening ••{l4} zoals op je lijst (vastgelegd door {by}, {at})", acct_differs: "rekening wijkt af van je lijst (••{l4}, vastgelegd door {by}, {at})",
    all: "Alle leveranciers", p_gone: "Deze leverancier is niet bekend.", p_acct: "Bekend. Rekening eindigt op {l4}.", p_when: "Gevraagd op {when}.", p_stop: "Purser betaalt niets aan deze rekening, wie er ook tekent, tot de bank ja zegt.", p_no: "De bank zei eerder nee op deze naam, en sindsdien geen ja.", p_missed: "Een vraag op {when} bereikte de bank niet. Die telt niet mee.", p_inv: "Hun facturen", p_none: "Nog geen factuur van hen.", bank_no: "volgens de bank staat de rekening op een andere naam",
    imp_h: "Breng je leveranciers mee", imp_lede: "Een CSV met de kolommen name, iban en country (een volledige IBAN, of alleen de laatste vier tekens). Een volledige IBAN wordt gecontroleerd en alleen als laatste vier en een hash bewaard; nooit opgeslagen.",
    imp_rule: "Op je lijst is niet bekend: de eerste factuur van een nieuwe leverancier wacht nog steeds tot een persoon de bankgegevens met de leverancier heeft gecontroleerd en op de passkey van de CFO. Met de lijst kan Purser zeggen of de rekening op een factuur overeenkomt met die je gaf.",
    imp_file: "Leverancierslijst (CSV)", imp_go: "Leveranciers importeren", imp_done: "{added} toegevoegd, {unchanged} stonden er al: {listed} op je lijst.",
  },
} as const;

export const SUPPLIERS_JS = String.raw`
// --- Suppliers (12 Dec 2026) -----------------------------------------------------------------------------------------
const SUW=` + json(SUPPLIERS_WORDS) + String.raw`;
const suw=(k,v)=>vxw(SUW,k,v);
const supplierName=(s,p)=>{if(!p)return s.name;const a=el('a','',s.name);a.href='#/suppliers/'+encodeURIComponent(p.beneficiary_id);return a};
/** One payee on file (#/suppliers/BEN-…): what its bank said about the account, the question again, and its invoices. */
async function payeeView(id){
  const live=running();title(suw('h'));
  const back=el('a','back',[ic('arrow-left'),' '+suw('all')]);back.href='#/suppliers';
  if(!await engineStatus()){view().replaceChildren(back,el('p','lede',suw('p_gone')));return}
  const [P,who]=await Promise.all([api('/v1/engine/payees'),me()]),p=(P.items||[]).find((x)=>x.beneficiary_id===id);
  if(!live())return;if(!p){view().replaceChildren(back,holdSaid(),el('h1','',suw('p_gone')));return}
  title(p.name);{const b=$('#crumbs b');if(b)b.textContent=p.name}
  const D=await api('/v1/suppliers/summary?q='+encodeURIComponent(p.name.slice(0,80))),s=(D.items||[]).find((x)=>x.name.trim().toLowerCase()===p.name.trim().toLowerCase());
  if(!live())return;
  const inv=s&&s.invoices?dl([[suw('invoices'),[String(s.invoices),s.held?suw('held',{n:s.held}):'',s.paid?suw('paid',{n:s.paid}):''].filter(Boolean).join(' · ')],[suw('totals'),s.totals.map((x)=>vxMoney(x.currency,x.cents)).join(' · ')||'–'],
    ...(s.last_invoice?[[suw('last'),el('span','',[vxLink(s.last_invoice.invoice_id,s.last_invoice.invoice_no||s.last_invoice.invoice_id),', '+day(s.last_invoice.received_at)])]]:[])]):el('p','sub',suw('p_none'));
  view().replaceChildren(back,holdSaid(),el('div','dhead',[el('h1','',p.name),el('p','lede',suw('p_acct',{l4:p.iban_last4}))]),
    payeeBankCard(p,{on:P.on,owner:who.kind==='session'&&who.role==='owner'&&!who.demo,moved:()=>route()}),el('section','card panel',[el('h2','',suw('p_inv')),inv]))}
async function suppliersView(){
  const live=running();title(suw('h'));
  // With an engine: which of them are payees on file, each with its own page (payeeView), and what its bank last said.
  const [first,pays]=await Promise.all([api('/v1/suppliers/summary'),await engineStatus()?api('/v1/engine/payees').catch((e)=>{if(e instanceof Expired)throw e;return null}):null]);
  const payee=new Map(((pays&&pays.items)||[]).map((p)=>[p.name.trim().toLowerCase(),p]));const who=await me().catch(()=>null);if(!live())return;
  // The pilot's first step: the company's own list, imported by a signed-in person (owner or AP clerk).
  const imp=vxWriter(who)?el('section','vx-card rise su-imp',[el('h2','',suw('imp_h')),el('p','vx-fine',suw('imp_lede')),el('p','vx-fine',suw('imp_rule')),
    vxCsv(suw('imp_file'),suw('imp_go'),'/v1/suppliers/import',(r)=>suw('imp_done',r),suppliersView)]):null;
  if(!first.items.length){view().replaceChildren(el('div','vx',[head(suw('h'),suw('lede')),stateBox('info','users',suw('none_h'),suw('none'),[]),imp]));return}
  const q=el('input','field');q.type='search';q.placeholder=suw('ph');q.autocomplete='off';q.maxLength=80;
  const said=el('div','');said.setAttribute('role','status');
  const figs=el('div','vx-figs'),body=el('tbody',''),more=el('p','vx-fine');
  const draw=(D,term)=>{
    figs.replaceChildren(vxFig(suw('count'),D.total),vxFig(suw('on_file'),D.items.filter((s)=>s.on_file).length),vxFig(suw('listed'),D.listed||0),vxFig(suw('with_held'),D.items.filter((s)=>s.held>0).length),vxFig(suw('invoices'),D.items.reduce((n,s)=>n+s.invoices,0)));
    more.textContent=D.more?suw('more'):'';
    if(!D.items.length){const td=el('td','vx-empty',suw('none_q',{q:term}));td.colSpan=5;body.replaceChildren(el('tr','',[td]));return}
    // The status once, as a pill: on file (its status there), on your list, or not on file; a listed one's account below it.
    const pill=(s)=>s.on_file?vxPill(s.status.replace(/_/g,' '),''):s.status==='on_your_list'?vxPill(suw('on_your_list'),''):vxPill(suw('not_on_file'),'warn');
    const acct=(s)=>!s.listed||s.listed.account==='not_compared'?null:el('span','vx-sub'+(s.listed.account==='differs'?' su-warn':''),suw(s.listed.account==='matches'?'acct_matches':'acct_differs',{l4:s.listed.iban_last4,by:s.listed.listed_by,at:day(s.listed.listed_at)}));
    body.replaceChildren(...D.items.map((s)=>el('tr','',[
      el('td','',supplierName(s,payee.get(s.name.trim().toLowerCase()))),
      el('td','',[pill(s),acct(s),(payee.get(s.name.trim().toLowerCase())||{}).no_match?el('span','vx-sub su-warn',suw('bank_no')):null]),
      el('td','num',[String(s.invoices),el('span','vx-sub',[s.held?suw('held',{n:s.held}):'',s.held&&s.paid?' · ':'',s.paid?suw('paid',{n:s.paid}):''].join(''))]),
      el('td','r num',[...s.totals.map((t)=>el('span','su-tot',vxMoney(t.currency,t.cents))),s.unreadable_totals?el('span','vx-sub',suw('unreadable',{n:s.unreadable_totals})):null,s.totals.length||s.unreadable_totals?null:'–']),
      el('td','',s.last_invoice?[vxLink(s.last_invoice.invoice_id,s.last_invoice.invoice_no||s.last_invoice.invoice_id),el('span','vx-sub',day(s.last_invoice.received_at))]:'–')])))};
  // The search asks the route (it reads every supplier, not only the 200 listed), a quarter second after the last key.
  let timer=0,asked=0;
  q.oninput=()=>{clearTimeout(timer);timer=setTimeout(async()=>{const term=q.value.trim().slice(0,80),n=++asked;
    try{const D=term?await api('/v1/suppliers/summary?q='+encodeURIComponent(term)):first;if(n===asked){said.replaceChildren();draw(D,term)}}
    catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}},250)};
  const table=el('div','scroll',el('table','table vx-table',[el('thead','',el('tr','',[el('th','',suw('supplier')),el('th','',suw('status')),el('th','',suw('invoices')),el('th','r',suw('totals')),el('th','',suw('last'))])),body]));
  draw(first,'');
  view().replaceChildren(el('div','vx',[head(suw('h'),suw('lede')),el('section','vx-card rise',[figs]),first.listed?null:imp,
    el('section','vx-card rise',[el('div','vx-tools',[fld(suw('search'),q)]),said,table,more]),first.listed?imp:null]));
  riseIn();
}
`;

export const SUPPLIERS_CSS = `
.su-tot { display: block; white-space: nowrap; }
.su-warn { color: #b7832f; }
`;
