// Purser Cloud's page for purchase orders and what arrived (P13-011, 25 Dec 2026; src/ap/purchaseOrders.ts, the routes
// in ./engine/routes.ts). #/orders, from Suppliers: the company's orders with what was ordered, received and invoiced,
// "It arrived" and "Close" on an open one, a new order, and a list from the company's own system. An invoice that names an
// order may ask what was received and no more; one that asks more waits for a person. Nothing here pays, approves or files
// a payment. Order numbers and names are set as text, never markup.
//
// The script goes into the console after ./consoleSuppliers.ts; it uses vxw, vxCsv, vxWriter and vxLink of
// ./consoleShadow.ts and the console's helpers: el, ic, btn, fld, note, head, title, view, engineCall, running, me,
// stateBox, riseIn, Expired.

/** How many orders one list may hold (src/ap/purchaseOrders.ts PO_IMPORT_MAX_ROWS): written here, for that module is the engine's and the page starts without it. */
export const ORDERS_MAX = 5_000;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const ORDERS_WORDS = {
  en: {
    h: "Purchase orders", back: "Suppliers", lede: "Record what you ordered and what arrived. An invoice that asks more than what arrived waits for you.",
    none_h: "No purchase orders yet", none: "Once a supplier has an open order here, each of its invoices must name one.",
    order: "Order", supplier: "Supplier", ordered: "Ordered", received: "Arrived", invoiced: "Invoiced", closed: "Closed", more: "The first {n} of {t} are shown.",
    got: "It arrived", got_f: "Worth how much ({c})", got_go: "Save", close: "Close", close_q: "Close {no}? No invoice is matched with it after that.", close_go: "Yes, close it", no: "Cancel",
    new_h: "New order", no_f: "Order number", currency: "Currency", amount: "Amount", add: "Add order",
    imp_h: "Bring your list", imp_lede: "A CSV with the columns po_no, vendor, currency and amount, and received for what arrived. At most {n} orders.", imp_f: "Your orders (CSV)", imp_go: "Import list",
    done: "Saved.", imp_done: "{added} orders added, {received} with goods.", again: "Checked again: {ids}.", read_only: "An owner or the AP clerk changes these.",
  },
  nl: {
    h: "Inkooporders", back: "Leveranciers", lede: "Leg vast wat je bestelde en wat er binnenkwam. Een factuur die meer vraagt dan er binnenkwam, wacht op jou.",
    none_h: "Nog geen inkooporders", none: "Heeft een leverancier hier een open order, dan moet elke factuur van die leverancier er een noemen.",
    order: "Order", supplier: "Leverancier", ordered: "Besteld", received: "Binnen", invoiced: "Gefactureerd", closed: "Gesloten", more: "De eerste {n} van {t} staan hier.",
    got: "Het is binnen", got_f: "Voor hoeveel ({c})", got_go: "Bewaar", close: "Sluit", close_q: "{no} sluiten? Daarna hoort er geen factuur meer bij.", close_go: "Ja, sluit hem", no: "Annuleren",
    new_h: "Nieuwe order", no_f: "Ordernummer", currency: "Valuta", amount: "Bedrag", add: "Voeg order toe",
    imp_h: "Breng je lijst mee", imp_lede: "Een CSV met de kolommen ordernummer, leverancier, valuta en bedrag, en ontvangen voor wat er binnenkwam. Hooguit {n} orders.", imp_f: "Je orders (CSV)", imp_go: "Importeer lijst",
    done: "Bewaard.", imp_done: "{added} orders toegevoegd, {received} met goederen.", again: "Opnieuw gecontroleerd: {ids}.", read_only: "Een eigenaar of de administratie wijzigt deze.",
  },
} as const;

/** The engine's refusals in Dutch (the first match wins, ./consoleNl.ts). Why an invoice waits: DATA_NL in src/ui/i18n.ts. */
export const ORDERS_NL: readonly (readonly [string, string])[] = [
  ["^purchase order (.+) is already recorded$", "Inkooporder $1 staat er al"],
  ["^an? (order|receipt) is for more than nothing$", "Vul een bedrag boven nul in"],
  ["^no open purchase order (.+)$", "Er is geen open inkooporder $1"],
  ["^([A-Z]{3} [\\d.]+) received would be more than was ordered \\(([A-Z]{3} [\\d.]+)\\)$", "Met $1 binnen is dat meer dan er besteld is ($2)"],
  // A person says which order an invoice is for, or takes that back, and notes what came in (./consoleCase.ts).
  ["^(AP-\\d+) is linked to order (\\S+) already$", "$1 hoort al bij order $2"],
  ["^the words of (AP-\\d+) cannot be read, so nobody can tell which order it names$", "De tekst van $1 is niet te lezen, dus niemand weet welke order erop staat"],
  ["^(AP-\\d+) names order (\\S+), which is closed$", "$1 noemt order $2, en die is gesloten"],
  ["^(AP-\\d+) asks ([A-Z]{3} [\\d.]+), and ([A-Z]{3} [\\d.]+) is left of order (\\S+)$", "$1 vraagt $2, en op order $4 is nog $3 over"],
  ["^(AP-\\d+) is linked to no order by a person$", "Niemand koppelde $1 aan een order"],
  ["^(AP-\\d+) is filed for payment, paid or closed: its order is not changed any more$", "$1 staat al klaar voor betaling, is betaald of gesloten: de order verandert niet meer"],
  ["^what came in on (\\S+) was noted by somebody else in the meantime: look at it again$", "Iemand anders noteerde intussen wat er van $1 binnen is: kijk opnieuw"],
  ["^(AP-\\d+) does not wait for an order$", "$1 wacht niet op een order: kijk op de pagina wat er nu staat"],
  ["^(\\S+) is no open purchase order of this supplier$", "$1 is geen open inkooporder van deze leverancier"],
  ["^(AP-\\d+) names order (\\S+) itself$", "$1 noemt zelf al order $2"],
  ["^(\\S+) is in ([A-Z]{3}) and this invoice is not$", "$1 is in $2, en deze factuur niet"],
  ["^po_no: an order number of 3 to 40 letters.*$", "Een ordernummer heeft 3 tot 40 letters, cijfers en / . _ -, en begint en eindigt met een letter of cijfer"],
  ["^amount: an amount like 1850\\.00$", "Vul een bedrag in zoals 1850.00"],
  // A list that did not go in: its first row that is wrong.
  ["^nothing was imported: row (\\d+): (.+?)( \\|.*)?$", "Er is niets geïmporteerd. Rij $1: ⟦$2⟧"],
  ["^order (\\S+) is in the file twice$", "order $1 staat er twee keer in"],
  ["^received is not an amount like .+$", "ontvangen is geen bedrag zoals 1850.00"],
  ["^more received than ordered$", "er is meer ontvangen dan besteld"],
  ["^(vendor|currency): .+$", "leverancier of valuta (zoals EUR) klopt niet"],
  ["^the header names no column for .+$", "De eerste rij moet de kolommen ordernummer, leverancier, valuta en bedrag noemen"],
  ["^the CSV (?:has no orders|ends inside) .+$", "In dit bestand staan geen orders die Purser kan lezen"],
];

export const ORDERS_JS = String.raw`
const POW=` + json(ORDERS_WORDS) + String.raw`;
const pow=(k,v)=>vxw(POW,k,v);
async function ordersView(told){
  title(pow('h'));const live=running();
  const [D,who]=await Promise.all([engineCall('/v1/engine/purchase-orders'),me()]);if(!live())return;
  const may=vxWriter(who)&&who.kind==='session',said=el('div','',told&&told.nodeType?[told]:[]);said.setAttribute('role','status');
  const back=el('a','back',[ic('arrow-left'),' '+pow('back')]);back.href='#/suppliers';
  const words=(r,first)=>first+(r.checked_again.length?' '+pow('again',{ids:r.checked_again.map((x)=>x.id).join(', ')}):'');
  const send=async(b,path,body)=>{b.disabled=true;said.replaceChildren();
    try{const r=await engineCall('/v1/engine/purchase-orders'+path,{method:'POST',body});if(live())await ordersView(note(words(r,pow('done')),'ok'))}
    catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{b.disabled=false}};
  const inp=(max,v)=>{const i=el('input','field');i.maxLength=max;i.autocomplete='off';i.spellcheck=false;i.value=v||'';return i};
  const row=(o)=>{const acts=el('div','row2',[]),td=el('td','r',[acts]),name=el('td','',[el('b','mono',o.po_no),el('div','sub',o.vendor)]);
    const rest=()=>{const got=btn(pow('got'),'sm'),shut=btn(pow('close'),'sm');got.disabled=o.received===o.ordered;
      got.onclick=()=>{const a=inp(16),go=btn(pow('got_go'),'sm primary'),no=btn(pow('no'),'sm');a.inputMode='decimal';no.onclick=rest;go.onclick=()=>send(go,'/receipt',{po_no:o.po_no,amount:a.value.trim().replace(',','.')});acts.replaceChildren(fld(pow('got_f',{c:o.currency}),a),go,no);a.focus()};
      shut.onclick=()=>{const go=btn(pow('close_go'),'sm'),no=btn(pow('no'),'sm');no.onclick=rest;go.onclick=()=>send(go,'/close',{po_no:o.po_no});acts.replaceChildren(el('span','',pow('close_q',{no:o.po_no})),go,no);no.focus()};
      acts.replaceChildren(got,shut)};
    if(o.status==='CLOSED')acts.replaceChildren(el('span','',pow('closed')));else if(may)rest();
    const n=(v)=>el('td','r num',o.currency+' '+v);
    return el('tr','',[name,n(o.ordered),n(o.received),el('td','r num',[o.currency+' '+o.invoiced,...o.invoices.slice(0,3).map((id)=>el('div','',[vxLink(id,id)]))]),td])};
  const list=D.orders.length?el('div','gt-wrap',[el('table','table',[el('thead','',[el('tr','',[...['order','ordered','received','invoiced'].map((k,i)=>el('th',i?'r':'',pow(k))),el('th','','')])]),el('tbody','',D.orders.map(row))])])
    :stateBox('info','file-text',pow('none_h'),pow('none'),[]);
  const kids=[back,head(pow('h'),pow('lede')),said,list,D.total>D.orders.length?el('p','sub',pow('more',{n:D.orders.length,t:D.total})):null,may?null:el('p','fine',pow('read_only'))];
  if(may){
    const no=inp(40),sup=inp(200),cur=inp(3,'EUR'),amt=inp(16),add=btn(pow('add'),'primary');amt.inputMode='decimal';
    add.onclick=()=>send(add,'',{po_no:no.value.trim(),vendor:sup.value.trim(),currency:cur.value.trim().toUpperCase(),amount:amt.value.trim().replace(',','.')});
    kids.push(el('section','vx-card',[el('h2','',pow('new_h')),el('div','form2',[fld(pow('no_f'),no),fld(pow('supplier'),sup),fld(pow('amount'),amt),fld(pow('currency'),cur)]),el('div','acts',[add])]),
      el('details','fr-more su-imp',[el('summary','',[ic('chevron-right'),pow('imp_h')]),el('p','',pow('imp_lede',{n:` + ORDERS_MAX + String.raw`})),vxCsv(pow('imp_f'),pow('imp_go'),'/v1/engine/purchase-orders/import',(r)=>words(r,pow('imp_done',{added:r.added,received:r.received})),ordersView)]))}
  view().replaceChildren(el('div','vx',kids.filter(Boolean)));riseIn();
}
`;
