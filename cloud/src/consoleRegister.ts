// Purser Cloud's approvals register (#/register, 12 Dec 2026; GET /v1/approvals/register in ./valueRoutes.ts): every
// approval and signature decision in the company's audit log, newest first, with who, when, the method, the hash of the
// exact terms that were signed, the amount and the outcome; and its export as CSV, made in the browser from the same
// read route, page by page. Reading the register approves nothing: a payment above the limit is approved only by the
// CFO's passkey over its exact terms, on its own page.
//
// The CSV is for a spreadsheet: every cell is quoted, and a cell that starts like a formula (= + - @, a tab or a
// carriage return) is prefixed with an apostrophe, so a supplier's or a person's name never runs as one.
//
// The script goes into the console at __UI__ (cloud/src/console.ts) after ./consoleShadow.ts, whose shared parts it
// uses (vxw, vxFig, vxPill, vxMoney, vxLink, vxSeg), and the console's helpers: el, head, title, view, api, btn, fld,
// note, stateBox, stamp, saveFile, riseIn, Expired, NL. Every value is set as text.

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/** The CSV's columns, in order (the register's fields). */
export const REGISTER_CSV_COLUMNS = ["seq", "at", "outcome", "who", "method", "proposal_id", "terms_sha256", "currency", "amount", "amount_source", "invoice_id", "invoice_no", "vendor", "policy_version", "batch", "row_hash"] as const;
/** The most pages the export reads (200 rows each). */
export const REGISTER_CSV_PAGES = 50;

export const REGISTER_WORDS = {
  en: {
    h: "Approvals", lede: "Every approval and signature decision, from your audit log: who decided, when, the hash of the exact terms, the amount and the outcome.",
    csv: "Export CSV", csv_busy: "Exporting …", csv_done: "Exported {n} decisions.", csv_cut: "Exported the newest {n} decisions; older ones were left out.",
    listed: "Decisions listed", approved: "Approved", rejected: "Rejected", alone: "Within the limit", other: "Other",
    all: "All", filter: "Show", when: "When", outcome: "Outcome", who: "Who", amount: "Amount", inv_total: "invoice total, not the amount signed", invoice: "Invoice", terms: "Terms hash", row: "Audit row",
    older: "Load older", none_h: "No decisions yet", none: "When the CFO signs or rejects a payment, or Purser's code pays one within the limit, it is recorded here.",
    none_f: "Nothing matches this filter.", note: "Reading the register approves nothing: above the limit only the CFO's passkey over the exact terms does.",
  },
  nl: {
    h: "Goedkeuringen", lede: "Elk besluit over een goedkeuring of handtekening, uit je auditlog: wie besloot, wanneer, de hash van de exacte voorwaarden, het bedrag en de uitkomst.",
    csv: "Exporteer CSV", csv_busy: "Exporteren …", csv_done: "{n} besluiten geëxporteerd.", csv_cut: "De nieuwste {n} besluiten geëxporteerd; oudere zijn weggelaten.",
    listed: "Besluiten getoond", approved: "Goedgekeurd", rejected: "Afgewezen", alone: "Binnen de limiet", other: "Overig",
    all: "Alle", filter: "Toon", when: "Wanneer", outcome: "Uitkomst", who: "Wie", amount: "Bedrag", inv_total: "factuurtotaal, niet het getekende bedrag", invoice: "Factuur", terms: "Hash voorwaarden", row: "Auditregel",
    older: "Oudere laden", none_h: "Nog geen besluiten", none: "Wanneer de CFO een betaling tekent of afwijst, of de code van Purser er een binnen de limiet betaalt, staat dat hier.",
    none_f: "Niets past bij dit filter.", note: "Het register lezen keurt niets goed: boven de limiet doet alleen de passkey van de CFO over de exacte voorwaarden dat.",
  },
} as const;

export const REGISTER_JS = String.raw`
// --- The approvals register (12 Dec 2026) ----------------------------------------------------------------------------
const RGW=` + json(REGISTER_WORDS) + String.raw`;
const rgw=(k,v)=>vxw(RGW,k,v);
const RG_COLS=` + json(REGISTER_CSV_COLUMNS) + String.raw`;
const RG_PAGES=` + String(REGISTER_CSV_PAGES) + String.raw`;
// One CSV cell: quoted, quotes doubled, and a = + - @ at its start, or after a separator, made inert with an apostrophe (src/lib/csv.ts noFormula).
const rgCell=(v)=>{let s=v==null?'':String(v);if(/^[=+\-@\t\r]/.test(s))s="'"+s;s=s.split(/([;\t\r\n])/).map((p,i)=>i&&i%2===0?p.replace(/^(["\s]*)(?=[=+\-@])/,"$1'"):p).join('');return '"'+s.replace(/"/g,'""')+'"'};
const rgCsv=(items)=>[RG_COLS.join(','),...items.map((r)=>RG_COLS.map((k)=>rgCell(r[k])).join(','))].join('\r\n')+'\r\n';
const rgTone={approved:'ok',within_limit:'ok',rejected:'bad',too_late:'warn'};
const rgKind=(o)=>o==='approved'?'approved':o==='rejected'||o==='too_late'?'rejected':o==='within_limit'?'alone':'other';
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
  if(!items.length){if(!onPage())return;view().replaceChildren(el('div','vx',[top,stateBox('info','file-check',rgw('none_h'),rgw('none'),[])]));return}
  const figs=el('div','vx-figs');
  const body=el('tbody','');
  const row=(r)=>el('tr','',[
    el('td','num',stamp(r.at)),
    el('td','',[vxPill(r.outcome_words,rgTone[r.outcome]||'')]),
    el('td','',[el('span','',r.who),r.method?el('span','vx-sub',r.method):null]),
    el('td','r num',r.amount_cents==null?'–':[vxMoney(r.currency,r.amount_cents),r.amount_source==='invoice_total'?el('span','vx-sub',rgw('inv_total')):null]),
    el('td','',r.invoice_id?[vxLink(r.invoice_id,r.invoice_no||r.invoice_id),el('span','vx-sub',r.vendor||'')]:el('span','vx-sub',r.proposal_id||'')),
    el('td','',r.terms_sha256?(()=>{const c=el('code','vx-hash',r.terms_sha256.slice(0,12)+'…');c.title=r.terms_sha256;return c})():'–'),
    el('td','num',[String(r.seq),el('span','vx-sub',r.proposal_id||'')])]);
  const draw=()=>{const n={approved:0,rejected:0,alone:0,other:0};for(const r of items)n[rgKind(r.outcome)]++;
    figs.replaceChildren(vxFig(rgw('listed'),items.length),vxFig(rgw('approved'),n.approved),vxFig(rgw('rejected'),n.rejected),vxFig(rgw('alone'),n.alone));
    const rows=items.filter((r)=>filter==='all'||rgKind(r.outcome)===filter);
    body.replaceChildren(...(rows.length?rows.map(row):[(()=>{const td=el('td','vx-empty',rgw('none_f'));td.colSpan=7;return el('tr','',[td])})()]))};
  const seg=vxSeg(rgw('filter'),[['all',rgw('all')],['approved',rgw('approved')],['rejected',rgw('rejected')],['alone',rgw('alone')],['other',rgw('other')]],'all',(v)=>{filter=v;draw()});
  const older=btn(rgw('older'),'','arrow-right');older.hidden=!R.more;
  older.onclick=async()=>{older.disabled=true;try{R=await api('/v1/approvals/register?before='+encodeURIComponent(R.next_before));items.push(...R.items);older.hidden=!R.more;draw()}
    catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{older.disabled=false}};
  const table=el('div','scroll',el('table','table vx-table',[el('thead','',el('tr','',[el('th','',rgw('when')),el('th','',rgw('outcome')),el('th','',rgw('who')),el('th','r',rgw('amount')),el('th','',rgw('invoice')),el('th','',rgw('terms')),el('th','',rgw('row'))])),body]));
  draw();
  if(!onPage())return;view().replaceChildren(el('div','vx',[top,said,el('section','vx-card rise',[figs]),el('section','vx-card rise',[seg,table,el('div','row2',[older])]),el('p','vx-fine',rgw('note'))]));
  riseIn();
}
`;
