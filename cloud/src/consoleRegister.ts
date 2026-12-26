// Purser Cloud's approvals register (#/register, 12 Dec 2026; GET /v1/approvals/register in ./valueRoutes.ts): every
// approval and signature decision in the company's audit log, newest first, with who, when, the method, the hash of the
// exact terms that were signed, the amount and the outcome; and its export as CSV, made in the browser from the same
// read route, page by page. Reading the register approves nothing: a payment above the limit is approved only by the
// CFO's passkey over its exact terms, on its own page.
//
// The CSV is for a spreadsheet: every cell is quoted, and what a spreadsheet could run as a formula gets an
// apostrophe (src/lib/csv.ts, the one guard every export uses), so a supplier's or a person's name never runs as one.
//
// The script goes into the console at __UI__ (cloud/src/console.ts) after ./consoleShadow.ts, whose shared parts it
// uses (vxw, vxFig, vxPill, vxMoney, vxLink, vxSeg), and the console's helpers: el, head, title, view, api, btn, fld,
// note, stateBox, stamp, saveFile, riseIn, Expired, NL. Every value is set as text.

import { CSV_QUOTED_JS } from "../../src/lib/csv.js";

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/** The CSV's columns, in order (the register's fields). */
export const REGISTER_CSV_COLUMNS = ["seq", "at", "outcome", "who", "method", "proposal_id", "terms_sha256", "currency", "amount", "amount_source", "invoice_id", "invoice_no", "vendor", "policy_version", "batch", "row_hash"] as const;
/** The most pages the export reads (200 rows each). */
export const REGISTER_CSV_PAGES = 50;

export const REGISTER_WORDS = {
  en: {
    h: "Approvals", lede: "Every decision on a payment. Each signature draws its own seal.",
    csv: "Export CSV", csv_busy: "Exporting …", csv_done: "Exported {n} decisions.", csv_cut: "Exported the newest {n} decisions; older ones were left out.",
    approved: "Approved", rejected: "Rejected", alone: "Within the limit", other: "Other",
    all: "All", filter: "Show", outcome: "Outcome", who: "Who", amount: "Amount", inv_total: "invoice total, not the amount signed", filed: "as it was filed, in euros", batch: "{n} payments: {who}", k_policy_change: "A change to your rules", k_payee_add: "A new supplier", k_payee_change: "A new bank account of a supplier", k_other: "Another decision", invoice: "Invoice", terms: "Terms hash", row: "Audit row",
    older: "Load older", partial: "Only the newest {n} invoices were read: an older decision may show no invoice or amount.", none_h: "No payment is decided yet", none: "The first one you sign or reject stands here, with its seal.",
    log: "Check that no approval in your name is missing or made up",
    note: "Reading the register approves nothing: above the limit only the CFO's passkey over the exact terms does.",
  },
  nl: {
    h: "Goedkeuringen", lede: "Elk besluit over een betaling. Elke handtekening tekent haar eigen zegel.",
    csv: "Exporteer CSV", csv_busy: "Exporteren …", csv_done: "{n} besluiten geëxporteerd.", csv_cut: "De nieuwste {n} besluiten geëxporteerd; oudere zijn weggelaten.",
    approved: "Goedgekeurd", rejected: "Afgewezen", alone: "Binnen de limiet", other: "Overig",
    all: "Alle", filter: "Toon", outcome: "Uitkomst", who: "Wie", amount: "Bedrag", inv_total: "factuurtotaal, niet het getekende bedrag", filed: "zoals het werd aangevraagd, in euro", batch: "{n} betalingen: {who}", k_policy_change: "Een wijziging van je regels", k_payee_add: "Een nieuwe leverancier", k_payee_change: "Een nieuw rekeningnummer van een leverancier", k_other: "Een ander besluit", invoice: "Factuur", terms: "Hash voorwaarden", row: "Auditregel",
    older: "Oudere laden", partial: "Alleen de nieuwste {n} facturen zijn gelezen: bij een ouder besluit kan de factuur of het bedrag ontbreken.", none_h: "Er is nog geen betaling besloten", none: "De eerste die je tekent of afwijst staat hier, met haar zegel.",
    log: "Controleer of er geen goedkeuring op jouw naam mist of verzonnen is",
    note: "Het register lezen keurt niets goed: boven de limiet doet alleen de passkey van de CFO over de exacte voorwaarden dat.",
  },
} as const;

export const REGISTER_JS = String.raw`
${/* --- The approvals register (12 Dec 2026) ---------------------------------------------------------------------------- */""}
const RGW=` + json(REGISTER_WORDS) + String.raw`;
const rgw=(k,v)=>vxw(RGW,k,v);
const RG_COLS=` + json(REGISTER_CSV_COLUMNS) + String.raw`;
const RG_PAGES=` + String(REGISTER_CSV_PAGES) + String.raw`;
${/* One CSV cell: src/lib/csv.ts, the same guard every export uses. */""}
` + CSV_QUOTED_JS + String.raw`
const rgCsv=(items)=>[RG_COLS.join(','),...items.map((r)=>RG_COLS.map((k)=>csvQuoted(r[k])).join(','))].join('\r\n')+'\r\n';
const rgKind=(o)=>o==='approved'?'approved':o==='rejected'||o==='too_late'?'rejected':o==='within_limit'?'alone':'other';
${/* What a row is about: whom it pays; a batch with how many; a decision that pays nobody by its kind, never by its bare number. */""}
const rgName=(r)=>r.vendor&&r.payments>1?rgw('batch',{n:r.payments,who:r.vendor}):r.vendor||rgw(['policy_change','payee_add','payee_change'].includes(r.kind)?'k_'+r.kind:'k_other');
async function registerView(){const onPage=running();
  title(rgw('h'));
  let R=await api('/v1/approvals/register');const items=[...R.items];let filter='all';
  const said=el('p','vx-fine');said.setAttribute('role','status');
  const csv=btn(rgw('csv'),'','download');
  csv.onclick=async()=>{csv.disabled=true;said.textContent=rgw('csv_busy');
    try{const all=[];let before=null,more=true,pages=0;
      while(more&&pages<RG_PAGES){const p=await api('/v1/approvals/register'+(before!=null?'?before='+encodeURIComponent(before):''));all.push(...p.items);more=p.more;before=p.next_before;pages++;if(before==null)break}
      saveFile(new Blob([rgCsv(all)],{type:'text/csv;charset=utf-8'}),'approvals-register.csv');
      said.textContent=more?rgw('csv_cut',{n:all.length}):rgw('csv_done',{n:all.length})}
    catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{csv.disabled=false}};
  const top=head(rgw('h'),rgw('lede'),[csv]);
  if(!items.length){if(!onPage())return;view().replaceChildren(el('div','vx',[head(rgw('h')),still('seal',rgw('none_h'),rgw('none'),[])]));return}
  ${/* 24 Dec 2026: a list of signatures, not a table of hashes. Each row carries the small seal of the terms that were
     signed (drawn from their hash, ./consoleStill.ts); who, the hash and the audit row fold out of it. */""}
  const list=el('ul','rows');
  const word={approved:['ok',rgw('approved')],alone:['quiet',rgw('alone')]};
  const row=(r)=>{const [tone,w]=r.outcome==='rejected'?['bad',rgw('rejected')]:word[rgKind(r.outcome)]||['quiet',r.outcome_words];
    const facts=el('dl','');const fact=(k,...v)=>facts.append(el('dt','',k),el('dd','',v));
    fact(rgw('outcome'),r.outcome_words);fact(rgw('who'),whoSaid(r.who)+(r.method&&!String(r.who).includes(r.method)?' · '+r.method:''));
    if(r.invoice_id)fact(rgw('invoice'),vxLink(r.invoice_id,r.invoice_no||r.invoice_id));
    if(r.amount_source==='invoice_total'||r.amount_source==='filed'&&r.kind!=='payment_batch')fact(rgw('amount'),rgw(r.amount_source==='filed'?'filed':'inv_total'));
    if(r.terms_sha256)fact(rgw('terms'),el('code','',r.terms_sha256));
    fact(rgw('row'),String(r.seq)+(r.proposal_id?' · '+r.proposal_id:''));
    return el('li','',el('details','',[el('summary','',[sealMini(r.terms_sha256),
      el('span','rw',[el('b','',rgName(r)),el('span','',stamp(r.at)+(r.invoice_no?' · '+r.invoice_no:''))]),
      el('span','re',[r.amount_cents==null?null:el('b','',vxMoney(r.currency,r.amount_cents)),el('span',tone,w)]),ic('chevron-down')]),facts]))};
  const segBox=el('div','');
  const count=()=>{const n={approved:0,rejected:0,alone:0,other:0};for(const r of items)n[rgKind(r.outcome)]++;return n};
  const draw=()=>{const n=count(),kinds=Object.keys(n).filter((k)=>n[k]);
    ${/* A choice of one is no choice: the filter shows only the outcomes there are, each with its number. */""}
    segBox.replaceChildren(...(kinds.length>1?[vxSeg(rgw('filter'),[['all',rgw('all')+' '+items.length],...kinds.map((k)=>[k,rgw(k)+' '+n[k]])],filter,(v)=>{filter=v;draw()})]:[]));
    list.replaceChildren(...items.filter((r)=>filter==='all'||rgKind(r.outcome)===filter).map(row))};
  const older=btn(rgw('older'),'','arrow-right');older.hidden=!R.more;
  older.onclick=async()=>{older.disabled=true;try{R=await api('/v1/approvals/register?before='+encodeURIComponent(R.next_before));items.push(...R.items);older.hidden=!R.more;draw()}
    catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{older.disabled=false}};
  draw();
  ${/* The way to the two logs, once one of them says it is on (./consoleSettings.ts logsOn). */""}
  const log=el('p','');me().then(logsOn).then((on)=>{if(on){const a=el('a','',rgw('log'));a.href='#/approval-log';log.append(a)}},()=>{});
  if(!onPage())return;view().replaceChildren(el('div','vx',[top,said,segBox,list,el('div','row2',[older]),R.read_rows&&R.read_rows.partial?el('p','vx-fine',rgw('partial',{n:new Intl.NumberFormat(NL?'nl-NL':'en-GB').format(R.read_rows.cap)})):null,el('p','vx-fine',rgw('note')),log]));
  riseIn();
}
`;
