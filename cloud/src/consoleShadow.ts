// Purser Cloud's Shadow mode page (#/shadow, 12 Dec 2026; GET /v1/shadow/decisions in ./valueRoutes.ts): for each invoice
// Purser read, what Purser would have decided (payable within the CFO's limit, held for review by its checks, needs the
// CFO's signature) beside what the company actually did. Agreement counts only where a person decided: what a person
// marks the company did in its own process (POST /v1/shadow/marks), its payments file (POST /v1/shadow/import), or a
// person's signature, rejection or release in Purser; Purser's own hold is never counted as the company agreeing with
// Purser. Its own invoices and the practice ones are told apart. Nothing is paid, approved or released from it.
//
// It also carries what the four value pages share (Shadow mode, the pilot exit report ./consoleExit.ts, the approvals
// register ./consoleRegister.ts and the suppliers ./consoleSuppliers.ts): their words in both languages (vxw), a figure,
// a quiet pill, a thin bar drawn in SVG, the checks' figures as one table (vxChecks: the same labels and counts on Shadow
// mode, the pilot programme and the exit report, from ./pilotFigures.ts), the pilot's period in one sentence (vxPeriod),
// a CSV file picker (vxCsv), and their calm look (VALUE_CSS). The script goes into the console at __UI__
// (cloud/src/console.ts) before the other three and uses its helpers: el, ic, head, title, view, api, note, btn, fld,
// stateBox, stamp, day, cur, cents, ma, riseIn, NL. Every value from the API is set as text; nothing sets a style
// attribute (strict CSP): the bar's widths are SVG attributes.

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const SHADOW_WORDS = {
  en: {
    h: "Shadow mode", lede: "For each invoice Purser read: what Purser would have decided, beside what your company decided. Only a person's decision counts: what you did in your own process, or a signature, rejection or release in Purser. Nothing is paid or approved from this page.",
    compared: "Invoices compared", agree: "Agree", differs: "Differ", pending: "No person decided yet", unverified: "Cannot tell",
    why_acc: "Check the account with the supplier first", why_status: "Its status alone stops it", why_code: "Purser's code approved it within the limit", why_in: "Within the limit ({x})", why_over: "Above the limit ({x})", why_cur: "In {x}, another currency than the limit", why_total: "Its total could not be read as an amount", why_none: "No limit covers this one, so the CFO signs it",
    d_marked_paid: "You paid it yourselves (a person said so)", d_marked_would_pay: "You would have paid it (a person said so)", d_marked_rejected: "You would have refused it (a person said so)", d_csv_paid: "You paid it yourselves (your payments file)", d_paid_signed: "Paid after the CFO signed", d_signed: "The CFO signed", d_released: "A person let it go on", d_rejected: "Refused by a person", d_paid_alone: "Paid by Purser within the limit, by no person", d_paid: "Paid, with no decision on record", d_waiting_cfo: "Waits for the CFO's signature", d_held: "Stopped, waits for a person", d_unsure: "Sent, and no answer: it may have been paid", d_open: "Not decided yet", d_other: "Something else",
    how: "What Purser would do comes from its own checks. What you did comes only from a person: a mark here, your payments file, or a signature, a refusal or a release in Purser. Nothing on this page pays or approves anything.",
    would_h: "What Purser would have decided", payable: "Payable within the limit", held: "Stopped for review", needs_cfo: "Needs the CFO's signature",
    all: "All", filter: "Show", invoice: "Invoice", supplier: "Supplier", amount: "Amount", would: "Purser would", did: "Your company did", match: "Match",
    none_h: "No invoices yet", none: "Once invoices are read, Purser's decision and yours appear here side by side.",
    limit: "Limit to pay alone on record: {amt}.", no_limit: "No limit to pay alone on record: Purser asks the CFO to sign every invoice.",
    more: "The newest 200 are listed.", partial: "Only the newest {n} invoices and their approvals were read: the counts leave older ones out.", unverified_note: "Cannot tell: paid with no decision on record, or stopped only by its status, so the records do not show who decided.", bar: "Agree {a}, differ {d}, no person decided yet {p}, cannot tell {u}", none_f: "Nothing matches this filter.",
    pending_note: "No person decided yet: Purser's own hold, an invoice waiting, or Purser's code paying within the CFO's limit. None of these is your company agreeing with Purser, so none is counted as agreement. Say what you did below, or import your payments file.",
    mark: "What you did", mark_none: "—", m_paid: "Paid", m_would_pay: "Would have paid", m_rejected: "Rejected", marked: "Marked.",
    csv_h: "What you paid in your own process", csv_lede: "Your payments file as CSV: invoice_no, amount, date (YYYY-MM-DD). Each row is matched to an invoice by its number; nothing is paid by it.",
    csv_go: "Import payments", csv_done: "{added} payments added ({already} were there already).",
    file: "Payments file: {rows} payments; {matched} matched one invoice; {unmatched} match no invoice Purser read; {ambiguous} match several.",
    amount_differs: "the amount in your file differs from the invoice",
    checks_h: "Purser's checks",
    set_sub: "Replay what Purser would have decided for each invoice beside what your company decided. Reads only.", set_go: "Open Shadow mode",
  },
  nl: {
    h: "Schaduwmodus", lede: "Per factuur die Purser las: wat Purser zou hebben besloten, naast wat je bedrijf besloot. Alleen het besluit van een persoon telt: wat je in je eigen proces deed, of een handtekening, afwijzing of vrijgave in Purser. Op deze pagina wordt niets betaald of goedgekeurd.",
    compared: "Facturen vergeleken", agree: "Eens", differs: "Anders", pending: "Nog geen besluit van een persoon", unverified: "Niet vast te stellen",
    why_acc: "Controleer eerst de rekening bij de leverancier", why_status: "Alleen de status houdt hem tegen", why_code: "Pursers code keurde hem goed binnen de limiet", why_in: "Binnen de limiet ({x})", why_over: "Boven de limiet ({x})", why_cur: "In {x}, een andere valuta dan de limiet", why_total: "Het totaal was niet als bedrag te lezen", why_none: "Geen limiet dekt deze, dus de CFO tekent hem",
    d_marked_paid: "Jullie betaalden hem zelf (iemand gaf dat aan)", d_marked_would_pay: "Jullie hadden hem betaald (iemand gaf dat aan)", d_marked_rejected: "Jullie hadden hem geweigerd (iemand gaf dat aan)", d_csv_paid: "Jullie betaalden hem zelf (je betalingsbestand)", d_paid_signed: "Betaald nadat de CFO tekende", d_signed: "De CFO tekende", d_released: "Iemand liet hem doorgaan", d_rejected: "Geweigerd door een persoon", d_paid_alone: "Door Purser betaald binnen de limiet, door geen persoon", d_paid: "Betaald, zonder vastgelegd besluit", d_waiting_cfo: "Wacht op de handtekening van de CFO", d_held: "Tegengehouden, wacht op een persoon", d_unsure: "Verstuurd zonder antwoord: misschien al betaald", d_open: "Nog niet besloten", d_other: "Iets anders",
    how: "Wat Purser zou doen, komt uit zijn eigen controles. Wat jullie deden, komt alleen van een persoon: een keuze hier, je betalingsbestand, of een handtekening, weigering of vrijgave in Purser. Op deze pagina wordt niets betaald of goedgekeurd.",
    would_h: "Wat Purser zou hebben besloten", payable: "Betaalbaar binnen de limiet", held: "Tegengehouden ter controle", needs_cfo: "Handtekening CFO nodig",
    all: "Alle", filter: "Toon", invoice: "Factuur", supplier: "Leverancier", amount: "Bedrag", would: "Purser zou", did: "Je bedrijf deed", match: "Vergelijking",
    none_h: "Nog geen facturen", none: "Zodra facturen gelezen zijn, staan het besluit van Purser en dat van jou hier naast elkaar.",
    limit: "Vastgelegde limiet om zelf te betalen: {amt}.", no_limit: "Geen limiet om zelf te betalen vastgelegd: Purser vraagt de CFO elke factuur te tekenen.",
    more: "De nieuwste 200 staan hier.", partial: "Alleen de nieuwste {n} facturen en hun goedkeuringen zijn gelezen: oudere tellen niet mee.", unverified_note: "Niet vast te stellen: betaald zonder vastgelegd besluit, of alleen door de status tegengehouden, dus de gegevens tonen niet wie besliste.", bar: "Eens {a}, anders {d}, nog geen besluit {p}, niet vast te stellen {u}", none_f: "Niets past bij dit filter.",
    pending_note: "Nog geen besluit van een persoon: Purser hield de factuur zelf tegen, ze wacht nog, of de code van Purser betaalde binnen de limiet van de CFO. Geen daarvan is je bedrijf dat het met Purser eens is, dus geen telt als eens. Geef hieronder aan wat je deed, of importeer je betalingsbestand.",
    mark: "Wat je deed", mark_none: "—", m_paid: "Betaald", m_would_pay: "Had betaald", m_rejected: "Afgewezen", marked: "Vastgelegd.",
    csv_h: "Wat je in je eigen proces betaalde", csv_lede: "Je betalingsbestand als CSV: invoice_no, amount, date (JJJJ-MM-DD). Elke regel wordt op factuurnummer aan een factuur gekoppeld; er wordt niets mee betaald.",
    csv_go: "Betalingen importeren", csv_done: "{added} betalingen toegevoegd ({already} stonden er al).",
    file: "Betalingsbestand: {rows} betalingen; {matched} bij één factuur; {unmatched} bij geen factuur die Purser las; {ambiguous} bij meerdere.",
    amount_differs: "het bedrag in je bestand wijkt af van de factuur",
    checks_h: "De controles van Purser",
    set_sub: "Zet per factuur naast elkaar wat Purser zou hebben besloten en wat je bedrijf besloot. Alleen lezen.", set_go: "Open Schaduwmodus",
  },
} as const;

/**
 * The checks' figures and the pilot's period, in the same words on every page (Shadow mode, the pilot programme, the
 * exit report): each figure is defined once in ./pilotFigures.ts and labelled once here.
 */
export const FIGURE_WORDS = {
  en: {
    invoices: "Invoices", held_for_review: "Stopped for review", held_for_review_s: "Purser's checks stopped it for a person",
    stopped: "Stopped as fraud or duplicate", stopped_s: "of those stopped: a fraud or duplicate finding, never paid",
    collected: "Supplier collects it itself", collected_s: "of those stopped: do not pay these as well",
    real_account: "Nothing wrong, real account", real_account_s: "of those stopped: a pilot pays test accounts only, so you pay these at your own bank",
    new_supplier: "Waiting for a new supplier", new_supplier_s: "of those stopped: the supplier is not on file yet",
    other_review: "Stopped by other checks", failed: "Failed or came back", failed_s: "sent, and then the payment failed or was returned", credits: "Credit notes, in none of these counts: {n}.", yours: "Your invoices", practice: "Practice invoices", all: "All",
    yours_s: "uploaded, mailed or typed in by you", practice_s: "generated by Purser for the pilot",
    period: "Started {start} · {day} real days · practice schedule at {pace}: day {s} of {n}", period_1: "Started {start} · 1 real day · practice schedule at {pace}: day {s} of {n}",
    pace_realtime: "real time", pace_10x: "10x", pace_now: "all at once",
    released: "{r} of {total} practice invoices released · {f} filed as invoices", released_nf: "{r} of {total} practice invoices released · {f} filed as invoices, {nf} not filed (the same document was already in, or the inbox refused it)",
    by_code: "Stopped, by finding",
  },
  nl: {
    invoices: "Facturen", held_for_review: "Tegengehouden ter controle", held_for_review_s: "de controles van Purser hielden ze vast voor een persoon",
    stopped: "Tegengehouden als fraude of dubbel", stopped_s: "daarvan: een fraude- of dubbelbevinding, nooit betaald",
    collected: "Leverancier schrijft zelf af", collected_s: "daarvan: betaal deze niet ook zelf",
    real_account: "Niets mis, echte rekening", real_account_s: "daarvan: een pilot betaalt alleen testrekeningen, dus deze betaal je bij je eigen bank",
    new_supplier: "Wacht op nieuwe leverancier", new_supplier_s: "daarvan: de leverancier is nog niet bekend",
    other_review: "Door andere controles", failed: "Mislukt of teruggekomen", failed_s: "verstuurd, en daarna mislukte de betaling of kwam die terug", credits: "Creditnota's, in geen van deze aantallen: {n}.", yours: "Je facturen", practice: "Oefenfacturen", all: "Alle",
    yours_s: "door jou geüpload, gemaild of ingetypt", practice_s: "door Purser gemaakt voor de pilot",
    period: "Gestart {start} · {day} echte dagen · oefenschema op {pace}: dag {s} van {n}", period_1: "Gestart {start} · 1 echte dag · oefenschema op {pace}: dag {s} van {n}",
    pace_realtime: "echte tijd", pace_10x: "10x", pace_now: "alles tegelijk",
    released: "{r} van {total} oefenfacturen verstuurd · {f} opgeslagen als factuur", released_nf: "{r} van {total} oefenfacturen verstuurd · {f} opgeslagen als factuur, {nf} niet opgeslagen (hetzelfde document stond er al, of de inbox weigerde het)",
    by_code: "Tegengehouden, per bevinding",
  },
} as const;

/** The value pages' names in the menu (cloud/src/console.ts paints them in English; a Dutch page renames them here). */
export const VALUE_TABS = {
  en: { shadow: "Shadow mode", register: "Approvals", suppliers: "Suppliers", exit: "Pilot report" },
  nl: { shadow: "Schaduwmodus", register: "Goedkeuringen", suppliers: "Leveranciers", exit: "Pilotrapport" },
} as const;

export const SHADOW_JS = String.raw`
${/* --- The value pages' shared parts (12 Dec 2026) --------------------------------------------------------------------- */""}
${/* The menu's names of the four pages in the page's language (the shell put an icon before each name already). */""}
{const VT=` + json(VALUE_TABS) + String.raw`[NL?'nl':'en'];for(const [k,w] of Object.entries(VT)){const a=document.querySelector('#tabs a[data-tab='+k+']');if(!a)continue;
  const tn=[...a.childNodes].find((n)=>n.nodeType===3);if(tn)tn.textContent=w;a.title=w}}
${/* Words: a page's own table, in the page's language, English when a word is missing; {name} filled in. */""}
const vxw=(W,k,v)=>{let s=(W[NL?'nl':'en']||{})[k]??W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/* A figure: a small caps label, a light large number, a line under it. */""}
const vxFig=(label,value,sub)=>el('div','vx-fig',[el('span','vx-l',label),el('b','vx-v num',value==null?'–':String(value)),sub?el('span','vx-s',sub):null]);
const vxPill=(text,tone)=>el('span','vx-pill'+(tone?' '+tone:''),text);
${/* A thin bar of parts, drawn in SVG (its widths are attributes, never a style): [[n, tone], ...]. */""}
function vxBar(parts,label){const NS='http://www.w3.org/2000/svg',tot=parts.reduce((s,p)=>s+p[0],0),s=document.createElementNS(NS,'svg');
  s.setAttribute('viewBox','0 0 1000 6');s.setAttribute('preserveAspectRatio','none');s.setAttribute('class','vx-bar');s.setAttribute('role','img');s.setAttribute('aria-label',label);
  let x=0;for(const [n,tone] of parts){if(!n||!tot)continue;const r=document.createElementNS(NS,'rect'),w=n/tot*1000;r.setAttribute('x',x.toFixed(2));r.setAttribute('y','0');r.setAttribute('width',w.toFixed(2));r.setAttribute('height','6');r.setAttribute('class',tone);s.append(r);x+=w}
  if(!tot){const r=document.createElementNS(NS,'rect');r.setAttribute('width','1000');r.setAttribute('height','6');r.setAttribute('class','none');s.append(r)}
  return s}
const vxMoney=(c,n)=>n==null?'–':mc(c,n);
const vxLink=(id,text)=>{const a=el('a','',text||id);a.href='#/invoices/'+encodeURIComponent(id);return a};
const vxSeg=(label,opts,on,pick)=>{const g=el('div','vx-seg');g.setAttribute('role','group');g.setAttribute('aria-label',label);
  for(const [v,words] of opts){const b=el('button','',words);b.type='button';b.setAttribute('aria-pressed',String(v===on));b.onclick=()=>{for(const x of g.children)x.setAttribute('aria-pressed','false');b.setAttribute('aria-pressed','true');pick(v)};g.append(b)}return g};
${/* The checks' figures and the period: one set of words for every page (FIGURE_WORDS), the counts from ./pilotFigures.ts. */""}
const VFW=` + json(FIGURE_WORDS) + String.raw`;
const vfw=(k,v)=>vxw(VFW,k,v);
${/* The checks as one table: rows held for review and its parts, columns your invoices, practice invoices, all. */""}
function vxChecks(C){const cols=[['yours',C.yours],['practice',C.practice],['all',C.all]];
  const row=(k,sub,cls)=>el('tr',cls||'',[el('th','',[el('span','',vfw(k)),sub?el('span','vx-sub',vfw(sub)):null]),...cols.map(([,f])=>el('td','r num',String(f[k])))]);
  return el('div','scroll',[el('table','table vx-table vx-checks',[el('thead','',el('tr','',[el('th','',''),...cols.map(([g])=>el('th','r',vfw(g)))])),
    el('tbody','',[row('invoices'),row('held_for_review','held_for_review_s'),row('stopped','stopped_s','vx-part'),...(C.all.collected?[row('collected','collected_s','vx-part')]:[]),...(C.all.real_account?[row('real_account','real_account_s','vx-part')]:[]),row('new_supplier','new_supplier_s','vx-part'),row('other_review',null,'vx-part'),C.all.failed?row('failed','failed_s'):null])]),el('p','fine',vfw('yours')+': '+vfw('yours_s')+'. '+vfw('practice')+': '+vfw('practice_s')+'.'+(C.all.credits?' '+vfw('credits',{n:C.all.credits}):''))])}
${/* The pilot's period in one sentence, the same on the pilot page and the report: its start, the real days since (the */""}
${/* server's clock), and where the practice schedule stands at its own pace. */""}
const vxPeriod=(p)=>p?vfw(p.day===1?'period_1':'period',{start:day(p.started_at),day:p.day,pace:vfw('pace_'+p.pace),s:p.schedule_day,n:p.schedule_days}):'';
${/* The practice invoices released, and how many of them became invoices: the difference said, never left to be guessed. */""}
const vxReleased=(P)=>{const r=P.practice_released;return r?vfw(r.not_filed?'released_nf':'released',{r:r.released,total:P.total,f:r.filed,nf:r.not_filed}):''};
${/* A CSV file picked and sent as text (at most 200 KB): the route reads every cell as text and refuses a file that does not read. */""}
function vxCsv(label,go,path,done,after){const f=el('input','field');f.type='file';f.accept='.csv,text/csv';const b=btn(go,'','file-check');const said=el('div','');said.setAttribute('role','status');
  b.onclick=async()=>{const file=f.files&&f.files[0];said.replaceChildren();if(!file)return;const live=running();if(file.size>200000){said.replaceChildren(note('200 KB','bad'));return}
    b.disabled=true;try{const r=await api(path,{method:'POST',body:{csv:await file.text()}});said.replaceChildren(note(done(r),'ok'));if(after)setTimeout(()=>{if(live())after()},900)}
    catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{b.disabled=false}};
  return el('div','vx-csv',[el('div','vx-tools',[fld(label,f),b]),said])}
const vxWriter=(m)=>!!m&&((m.scopes||[]).includes('ap')||(m.scopes||[]).includes('admin'));

${/* --- Shadow mode ----------------------------------------------------------------------------------------------------- */""}
const SDW=` + json(SHADOW_WORDS) + String.raw`;
const sdw=(k,v)=>vxw(SDW,k,v);
${/* 13 Dec 2026 (Max: "Shadow mode nobody will use, I think"): out of the menu; Settings keeps one quiet way in. */""}
function shadowCard(){const a=el('a','btn',[ic('scan-face'),sdw('set_go')]);a.href='#/shadow';
  return settingsCard([settingsRow(sdw('h'),sdw('set_sub'),a)])}
${/* Why Purser would, in the reader's words; what this page does not know stays as the server says it (./valueRoutes.ts shadowOf). Pure. */""}
const sdWhy=(r)=>{const w=String(r.why||''),m=/^checks: (.+)$/.exec(w),x=(/\((.+)\)$/.exec(w)||[])[1]||'';
  if(m)return [...new Set(m[1].split(', ').map((code)=>heldWhy({status:r.status,findings:[{code,level:'review'}]})))].join('. ');
  const k=/^check the account/.test(w)?'why_acc':/^held as/.test(w)?'why_status':/^approved by code/.test(w)?'why_code':/^within the limit/.test(w)?'why_in':/^above the limit/.test(w)?'why_over':/not the limit's currency/.test(w)?'why_cur':/^its total/.test(w)?'why_total':/^no limit/.test(w)?'why_none':'';
  return k?sdw(k,{x:k==='why_cur'?r.currency:x}):w};
const sdDid=(r)=>sdw('d_'+r.did);
async function shadowView(){const onPage=running();
  title(sdw('h'));
  const D=await api('/v1/shadow/decisions');const who=await me().catch(()=>null);const may=vxWriter(who);
  const csv=may?el('section','vx-card rise',[el('h2','',sdw('csv_h')),el('p','vx-fine',sdw('csv_lede')),vxCsv(sdw('csv_h'),sdw('csv_go'),'/v1/shadow/import',(r)=>sdw('csv_done',{added:r.added,already:r.already}),shadowView)]):null;
  if(!D.items.length){if(!onPage())return;view().replaceChildren(el('div','vx',[head(sdw('h'),sdw('lede')),stateBox('info','info',sdw('none_h'),sdw('none'),[]),csv]));return}
  let group='all',filter='all';
  const S=()=>group==='all'?D.summary:D.summary.groups[group];
  const figs=el('div','vx-figs'),bar=el('div',''),would=el('div','vx-figs vx-small');
  const drawFigs=()=>{const s=S();figs.replaceChildren(vxFig(sdw('compared'),s.invoices),vxFig(sdw('agree'),s.agree),vxFig(sdw('differs'),s.differs),vxFig(sdw('pending'),s.pending),vxFig(sdw('unverified'),s.unverified||0));
    bar.replaceChildren(vxBar([[s.agree,'ok'],[s.differs,'warn'],[s.pending,'quiet'],[s.unverified||0,'quiet']],sdw('bar',{a:s.agree,d:s.differs,p:s.pending,u:s.unverified||0})));
    would.replaceChildren(vxFig(sdw('payable'),s.would.payable),vxFig(sdw('held'),s.would.held),vxFig(sdw('needs_cfo'),s.would.needs_cfo))};
  const tone={agree:'ok',differs:'warn',pending:'quiet',unverified:'quiet'};
  const said=el('div','');said.setAttribute('role','status');
  ${/* What a person says the company did in its own process: one per invoice, a new one replaces it. */""}
  const markSel=(r)=>{const s=el('select','field vx-mark');s.setAttribute('aria-label',sdw('mark')+': '+(r.invoice_no||r.invoice_id));
    for(const [v,k] of [['','mark_none'],['paid','m_paid'],['would_pay','m_would_pay'],['rejected','m_rejected']]){const o=el('option','',sdw(k));o.value=v;if((r.mark||'')===v)o.selected=true;if(!v)o.disabled=true;s.append(o)}
    s.onchange=async()=>{s.disabled=true;said.replaceChildren();try{await api('/v1/shadow/marks',{method:'POST',body:{invoice_id:r.invoice_id,did:s.value}});said.replaceChildren(note(sdw('marked'),'ok'));setTimeout(shadowView,600)}
      catch(e){s.disabled=false;if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}};return s};
  const body=el('tbody',''),lab=(k,x)=>{const c=el('td','',x);c.dataset.l=sdw(k);return c};
  const draw=()=>{const rows=D.items.filter((r)=>(group==='all'||r.group===group)&&(filter==='all'||r.match===filter));
    body.replaceChildren(...(rows.length?rows.map((r)=>el('tr','',[
      el('td','',[vxLink(r.invoice_id,r.invoice_no||r.invoice_id),el('span','vx-sub',day(r.received_at)+(r.group==='practice'?' · '+vfw('practice'):''))]),
      el('td','',r.vendor),
      el('td','r num',r.total_cents==null?r.total:vxMoney(r.currency,r.total_cents)),
      lab('would',[el('span','',sdw(r.would)),el('span','vx-sub',sdWhy(r))]),
      lab('did',[el('span','',sdDid(r)),r.csv_amount_differs?el('span','vx-sub',sdw('amount_differs')):null,may?markSel(r):null]),
      lab('match',vxPill(sdw(r.match),tone[r.match]))])):[el('tr','',[el('td','vx-empty',sdw('none_f'))])]));
    const td=body.querySelector('.vx-empty');if(td)td.colSpan=6};
  const groups=vxSeg(vfw('all'),[['all',vfw('all')],['yours',vfw('yours')],['practice',vfw('practice')]],'all',(v)=>{group=v;drawFigs();draw()});
  const seg=vxSeg(sdw('filter'),[['all',sdw('all')],['differs',sdw('differs')],['agree',sdw('agree')],['pending',sdw('pending')],['unverified',sdw('unverified')]],'all',(v)=>{filter=v;draw()});
  const table=el('div','scroll',el('table','table vx-table vx-dec',[el('thead','',el('tr','',[el('th','',sdw('invoice')),el('th','',sdw('supplier')),el('th','r',sdw('amount')),el('th','',sdw('would')),el('th','',sdw('did')),el('th','',sdw('match'))])),body]));
  drawFigs();draw();
  const L=D.limit,F=D.payments_file;
  if(!onPage())return;view().replaceChildren(el('div','vx',[head(sdw('h'),sdw('lede')),
    el('section','vx-card rise',[groups,figs,bar,el('p','vx-fine',sdw('pending_note'))]),
    el('section','vx-card rise',[el('h2','',sdw('would_h')),would]),
    el('section','vx-card rise',[el('h2','',sdw('checks_h')),vxChecks(D.checks)]),
    el('section','vx-card rise',[seg,said,table,D.more?el('p','vx-fine',sdw('more')):null,S().unverified?el('p','vx-fine',sdw('unverified_note')):null,D.read_rows&&D.read_rows.partial?el('p','vx-fine',sdw('partial',{n:D.read_rows.cap})):null]),
    csv?el('div','',[csv,F&&F.rows?el('p','vx-fine',sdw('file',F)):null]):F&&F.rows?el('p','vx-fine',sdw('file',F)):null,
    el('p','vx-fine',L?sdw('limit',{amt:ma(L.currency,L.amount)}):sdw('no_limit')),el('p','vx-fine',sdw('how'))]));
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
${/* A state is a word, not a pill (24 Dec 2026). */ ""}
.vx-pill { font-size: 15px; color: var(--muted); } .vx-pill.ok { color: var(--ok); } .vx-pill.bad { color: var(--bad); } .vx-pill.warn { color: var(--text); }
.vx-sub { display: block; font-size: 11.5px; color: var(--faint); margin-top: 2px; }
.vx-fine { font-size: 12px; color: var(--faint); margin: 6px 0; max-width: 820px; }
.vx-table td, .vx-table th { font-weight: 400; font-size: 13px; } .vx-table th { font-size: 10.5px; letter-spacing: .14em; text-transform: uppercase; }
.vx-table td.num, .vx-table td.r { font-variant-numeric: tabular-nums; white-space: nowrap; }
${/* On a phone each invoice is a small card: what Purser would do and what the company did stand under it, not beside it. */""}
@media (max-width: 640px) { .vx-table.vx-checks { display: table; min-width: 0; table-layout: fixed; } .vx-checks th, .vx-checks td { white-space: normal !important; padding-inline: 0 !important; } .vx-checks th:nth-child(1) { width: 36%; } .vx-checks th:nth-child(3) { width: 28%; } .vx-dec thead { display: none; } .vx-dec, .vx-dec tbody { display: block; } .vx-dec tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px 12px; padding: 14px 0; border-bottom: 1px solid var(--border); } .vx-dec td { display: block; padding: 0 !important; border: 0 !important; } .vx-dec td:nth-child(2) { grid-row: 2; grid-column: 1 / -1; } .vx-dec td:nth-child(n+4), .vx-dec .vx-empty { grid-column: 1 / -1; } .vx-dec td[data-l]::before { content: attr(data-l); display: block; color: var(--muted); } }
.vx-seg { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 12px; }
.vx-seg button { font: inherit; font-size: 12.5px; padding: 4px 12px; border-radius: 6px; border: 1px solid color-mix(in srgb, var(--border) 90%, transparent); background: transparent; color: var(--muted); cursor: pointer; }
.vx-seg button[aria-pressed="true"] { color: var(--text); border-color: var(--text); }
.vx-tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; margin: 0 0 12px; }
.vx-tools .field { min-width: 220px; }
.vx code.vx-hash { font-size: 11.5px; color: var(--muted); background: transparent; border: 1px solid color-mix(in srgb, var(--border) 70%, transparent); border-radius: 4px; padding: 0 4px; }
.vx-empty { color: var(--faint); text-align: center; padding: 18px 0; }
.vx-checks tbody th { text-align: left; font-size: 13px !important; letter-spacing: 0 !important; text-transform: none !important; font-weight: 400; color: var(--text); background: transparent !important; }
.vx-checks th .vx-sub { text-transform: none; letter-spacing: 0; font-size: 11px; }
.vx-checks tr.vx-part th > span:first-child { display: inline-block; padding-left: 14px; color: var(--muted); }
.vx-checks tr.vx-part th > .vx-sub { padding-left: 14px; }
.vx-mark { display: block; margin-top: 4px; max-width: 170px; font-size: 12px; padding: 2px 6px; }
.vx-csv .field[type="file"] { min-width: 260px; }
`;
