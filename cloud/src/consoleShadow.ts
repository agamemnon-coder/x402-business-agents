// Purser Cloud's Shadow mode page (#/shadow, 12 Dec 2026; GET /v1/shadow/decisions in ./valueRoutes.ts): for each invoice
// Purser read, what Purser would have decided (payable within the CFO's limit, held by its checks, needs the CFO's
// signature) beside what the company actually did, from records already in Cloud. Nothing is paid or approved from it.
//
// It also carries what the four value pages share (Shadow mode, the pilot exit report ./consoleExit.ts, the approvals
// register ./consoleRegister.ts and the suppliers ./consoleSuppliers.ts): their words in both languages (vxw), a figure,
// a quiet pill, a thin bar drawn in SVG, and their calm look (VALUE_CSS). The script goes into the console at __UI__
// (cloud/src/console.ts) before the other three and uses its helpers: el, ic, head, title, view, api, note, btn, fld,
// stateBox, stamp, day, cur, cents, ma, riseIn, NL. Every value from the API is set as text; nothing sets a style
// attribute (strict CSP): the bar's widths are SVG attributes.

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const SHADOW_WORDS = {
  en: {
    h: "Shadow mode", lede: "For each invoice Purser read: what Purser would have decided, beside what your company did. From your records; nothing is paid or approved from this page.",
    compared: "Invoices compared", agree: "Agree", differs: "Differ", pending: "Not decided yet", unverified: "Cannot tell",
    would_h: "What Purser would have decided", payable: "Payable within the limit", held: "Held by checks", needs_cfo: "Needs the CFO's signature",
    all: "All", filter: "Show", invoice: "Invoice", supplier: "Supplier", amount: "Amount", would: "Purser would", did: "Your company did", match: "Match",
    none_h: "No invoices yet", none: "Once invoices are read, Purser's decision and yours appear here side by side.",
    limit: "Limit to pay alone on record: {amt} ({src}).", no_limit: "No limit to pay alone on record: Purser asks the CFO to sign every invoice.",
    more: "The newest 200 are listed.", partial: "Only the newest {n} invoices and their approvals were read: the counts leave older ones out.", unverified_note: "Cannot tell: paid with no approval on record, or held only by its status, so the records do not show who decided.", bar: "Agree {a}, differ {d}, not decided yet {p}, cannot tell {u}", none_f: "Nothing matches this filter.",
  },
  nl: {
    h: "Schaduwmodus", lede: "Per factuur die Purser las: wat Purser zou hebben besloten, naast wat uw bedrijf deed. Uit uw eigen gegevens; op deze pagina wordt niets betaald of goedgekeurd.",
    compared: "Facturen vergeleken", agree: "Eens", differs: "Anders", pending: "Nog niet besloten", unverified: "Niet vast te stellen",
    would_h: "Wat Purser zou hebben besloten", payable: "Betaalbaar binnen de limiet", held: "Tegengehouden door controles", needs_cfo: "Handtekening CFO nodig",
    all: "Alle", filter: "Toon", invoice: "Factuur", supplier: "Leverancier", amount: "Bedrag", would: "Purser zou", did: "Uw bedrijf deed", match: "Vergelijking",
    none_h: "Nog geen facturen", none: "Zodra facturen gelezen zijn, staan het besluit van Purser en het uwe hier naast elkaar.",
    limit: "Vastgelegde limiet om zelf te betalen: {amt} ({src}).", no_limit: "Geen limiet om zelf te betalen vastgelegd: Purser vraagt de CFO elke factuur te tekenen.",
    more: "De nieuwste 200 staan hier.", partial: "Alleen de nieuwste {n} facturen en hun goedkeuringen zijn gelezen: oudere tellen niet mee.", unverified_note: "Niet vast te stellen: betaald zonder vastgelegde goedkeuring, of alleen door de status tegengehouden, dus de gegevens tonen niet wie besliste.", bar: "Eens {a}, anders {d}, nog niet besloten {p}, niet vast te stellen {u}", none_f: "Niets past bij dit filter.",
  },
} as const;

/** The four pages' names in the menu (cloud/src/console.ts paints them in English; a Dutch page renames them here). */
export const VALUE_TABS = {
  en: { shadow: "Shadow mode", register: "Approvals register", suppliers: "Suppliers", exit: "Pilot report" },
  nl: { shadow: "Schaduwmodus", register: "Register goedkeuringen", suppliers: "Leveranciers", exit: "Pilotrapport" },
} as const;

export const SHADOW_JS = String.raw`
// --- The value pages' shared parts (12 Dec 2026) ---------------------------------------------------------------------
// The menu's names of the four pages in the page's language (the shell put an icon before each name already).
{const VT=` + json(VALUE_TABS) + String.raw`[NL?'nl':'en'];for(const [k,w] of Object.entries(VT)){const a=document.querySelector('#tabs a[data-tab='+k+']');if(!a)continue;
  const tn=[...a.childNodes].find((n)=>n.nodeType===3);if(tn)tn.textContent=w;a.title=w}}
// Words: a page's own table, in the page's language, English when a word is missing; {name} filled in.
const vxw=(W,k,v)=>{let s=(W[NL?'nl':'en']||{})[k]??W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
// A figure: a small caps label, a light large number, a line under it.
const vxFig=(label,value,sub)=>el('div','vx-fig',[el('span','vx-l',label),el('b','vx-v num',value==null?'–':String(value)),sub?el('span','vx-s',sub):null]);
const vxPill=(text,tone)=>el('span','vx-pill'+(tone?' '+tone:''),text);
// A thin bar of parts, drawn in SVG (its widths are attributes, never a style): [[n, tone], ...].
function vxBar(parts,label){const NS='http://www.w3.org/2000/svg',tot=parts.reduce((s,p)=>s+p[0],0),s=document.createElementNS(NS,'svg');
  s.setAttribute('viewBox','0 0 1000 6');s.setAttribute('preserveAspectRatio','none');s.setAttribute('class','vx-bar');s.setAttribute('role','img');s.setAttribute('aria-label',label);
  let x=0;for(const [n,tone] of parts){if(!n||!tot)continue;const r=document.createElementNS(NS,'rect'),w=n/tot*1000;r.setAttribute('x',x.toFixed(2));r.setAttribute('y','0');r.setAttribute('width',w.toFixed(2));r.setAttribute('height','6');r.setAttribute('class',tone);s.append(r);x+=w}
  if(!tot){const r=document.createElementNS(NS,'rect');r.setAttribute('width','1000');r.setAttribute('height','6');r.setAttribute('class','none');s.append(r)}
  return s}
const vxMoney=(c,n)=>n==null?'–':cur(c)+' '+cents(n);
const vxLink=(id,text)=>{const a=el('a','',text||id);a.href='#/invoices/'+encodeURIComponent(id);return a};
const vxSeg=(label,opts,on,pick)=>{const g=el('div','vx-seg');g.setAttribute('role','group');g.setAttribute('aria-label',label);
  for(const [v,words] of opts){const b=el('button','',words);b.type='button';b.setAttribute('aria-pressed',String(v===on));b.onclick=()=>{for(const x of g.children)x.setAttribute('aria-pressed','false');b.setAttribute('aria-pressed','true');pick(v)};g.append(b)}return g};

// --- Shadow mode -----------------------------------------------------------------------------------------------------
const SDW=` + json(SHADOW_WORDS) + String.raw`;
const sdw=(k,v)=>vxw(SDW,k,v);
async function shadowView(){
  title(sdw('h'));
  const D=await api('/v1/shadow/decisions');const S0=D.summary;
  if(!D.items.length){view().replaceChildren(el('div','vx',[head(sdw('h'),sdw('lede')),stateBox('info','info',sdw('none_h'),sdw('none'),[])]));return}
  const figs=el('div','vx-figs',[vxFig(sdw('compared'),S0.invoices),vxFig(sdw('agree'),S0.agree),vxFig(sdw('differs'),S0.differs),vxFig(sdw('pending'),S0.pending),vxFig(sdw('unverified'),S0.unverified||0)]);
  const bar=vxBar([[S0.agree,'ok'],[S0.differs,'warn'],[S0.pending,'quiet'],[S0.unverified||0,'quiet']],sdw('bar',{a:S0.agree,d:S0.differs,p:S0.pending,u:S0.unverified||0}));
  const would=el('div','vx-figs vx-small',[vxFig(sdw('payable'),S0.would.payable),vxFig(sdw('held'),S0.would.held),vxFig(sdw('needs_cfo'),S0.would.needs_cfo)]);
  const tone={agree:'ok',differs:'warn',pending:'quiet',unverified:'quiet'};
  const body=el('tbody','');
  const draw=(f)=>{const rows=D.items.filter((r)=>f==='all'||r.match===f);
    body.replaceChildren(...(rows.length?rows.map((r)=>el('tr','',[
      el('td','',[vxLink(r.invoice_id,r.invoice_no||r.invoice_id),el('span','vx-sub',day(r.received_at))]),
      el('td','',r.vendor),
      el('td','r num',r.total_cents==null?r.total:vxMoney(r.currency,r.total_cents)),
      el('td','',[el('span','',r.would_words),el('span','vx-sub',r.why)]),
      el('td','',r.did_words),
      el('td','',vxPill(sdw(r.match),tone[r.match]))])):[el('tr','',[el('td','vx-empty',sdw('none_f'))])]));
    const td=body.querySelector('.vx-empty');if(td)td.colSpan=6};
  const seg=vxSeg(sdw('filter'),[['all',sdw('all')],['differs',sdw('differs')],['agree',sdw('agree')],['pending',sdw('pending')],['unverified',sdw('unverified')]],'all',draw);
  const table=el('div','scroll',el('table','table vx-table',[el('thead','',el('tr','',[el('th','',sdw('invoice')),el('th','',sdw('supplier')),el('th','r',sdw('amount')),el('th','',sdw('would')),el('th','',sdw('did')),el('th','',sdw('match'))])),body]));
  draw('all');
  const L=D.limit;
  view().replaceChildren(el('div','vx',[head(sdw('h'),sdw('lede')),
    el('section','vx-card rise',[figs,bar]),
    el('section','vx-card rise',[el('h2','',sdw('would_h')),would]),
    el('section','vx-card rise',[seg,table,D.more?el('p','vx-fine',sdw('more')):null,S0.unverified?el('p','vx-fine',sdw('unverified_note')):null,D.read_rows&&D.read_rows.partial?el('p','vx-fine',sdw('partial',{n:D.read_rows.cap})):null]),
    el('p','vx-fine',L?sdw('limit',{amt:ma(L.currency,L.amount),src:L.source}):sdw('no_limit')),el('p','vx-fine',D.how)]));
  riseIn();
}
`;

/** The four value pages' look: calm and thin, hairlines and light figures, the console's own tokens (light and dark). */
export const VALUE_CSS = `
.vx h1 { font-weight: 300 !important; letter-spacing: -0.02em; }
.vx .lede { max-width: 760px; }
.vx-card { background: var(--surface); border: 1px solid color-mix(in srgb, var(--border) 70%, transparent); border-radius: 12px; padding: 18px 22px; margin: 0 0 16px; box-shadow: none; }
.vx-card h2 { font-weight: 400; font-size: 12px; letter-spacing: .14em; text-transform: uppercase; color: var(--muted); margin: 0 0 12px; }
.vx-figs { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 0; }
.vx-fig { display: grid; gap: 4px; padding: 4px 18px; border-left: 1px solid color-mix(in srgb, var(--border) 70%, transparent); }
.vx-fig:first-child { border-left: 0; padding-left: 0; }
.vx-l { font-size: 10.5px; letter-spacing: .16em; text-transform: uppercase; color: var(--muted); font-weight: 400; }
.vx-v { font-size: 38px; font-weight: 200; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; color: var(--text); line-height: 1.1; }
.vx-small .vx-v { font-size: 26px; }
.vx-s { font-size: 12px; color: var(--faint); }
.vx-bar { display: block; width: 100%; height: 4px; margin: 16px 0 2px; }
.vx-bar rect.ok { fill: color-mix(in srgb, var(--ok) 70%, var(--text) 10%); } .vx-bar rect.warn { fill: #d9a24a; } .vx-bar rect.quiet, .vx-bar rect.none { fill: color-mix(in srgb, var(--border) 80%, transparent); }
.vx-pill { display: inline-block; font-size: 10.5px; letter-spacing: .06em; padding: 1px 8px; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--border) 90%, transparent); color: var(--muted); white-space: nowrap; }
.vx-pill.ok { border-color: color-mix(in srgb, var(--ok) 45%, transparent); color: var(--ok); }
.vx-pill.warn { border-color: rgba(217, 162, 74, .5); color: #b7832f; }
.vx-sub { display: block; font-size: 11.5px; color: var(--faint); margin-top: 2px; }
.vx-fine { font-size: 12px; color: var(--faint); margin: 6px 0; max-width: 820px; }
.vx-table td, .vx-table th { font-weight: 400; font-size: 13px; } .vx-table th { font-size: 10.5px; letter-spacing: .14em; text-transform: uppercase; }
.vx-table td.num, .vx-table td.r { font-variant-numeric: tabular-nums; white-space: nowrap; }
.vx-seg { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 12px; }
.vx-seg button { font: inherit; font-size: 12.5px; padding: 4px 12px; border-radius: 6px; border: 1px solid color-mix(in srgb, var(--border) 90%, transparent); background: transparent; color: var(--muted); cursor: pointer; }
.vx-seg button[aria-pressed="true"] { color: var(--text); border-color: var(--text); }
.vx-tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; margin: 0 0 12px; }
.vx-tools .field { min-width: 220px; }
.vx code.vx-hash { font-size: 11.5px; color: var(--muted); background: transparent; border: 1px solid color-mix(in srgb, var(--border) 70%, transparent); border-radius: 4px; padding: 0 4px; }
.vx-empty { color: var(--faint); text-align: center; padding: 18px 0; }
`;
