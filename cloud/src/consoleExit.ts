// Purser Cloud's pilot exit report (#/exit, 12 Dec 2026): what the pilot programme measured, on one printable page.
// Every figure comes from the pilot's own records as GET /v1/pilot/program answers them (cloud/src/pilotProgram.ts:
// the intake count, Claude's reads in ./pilotReads.ts, the cases the checks stopped, Purser's own clock), and the
// agreement between Purser and the company from GET /v1/shadow/decisions (./valueRoutes.ts). The time saved is reckoned
// against a manual baseline that is an assumption: it is labelled as one wherever it shows, never as a measurement. A
// figure the records do not hold is shown as "–", never estimated. Nothing here approves or pays.
//
// The script goes into the console at __UI__ (cloud/src/console.ts) after ./consoleShadow.ts, whose shared parts it
// uses (vxw, vxFig, vxPill, vxBar), and the console's helpers: el, head, title, view, api, btn, note, stateBox, stamp,
// day, me, ME, riseIn, NL. Every value is set as text; the print look is the stylesheet's (@media print).

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const EXIT_WORDS = {
  en: {
    h: "Pilot exit report", lede: "What the pilot measured, from your company's own records. Test money only.", print: "Print or save as PDF",
    not: "This company is not a pilot company: the exit report is for the pilot programme's companies.", not_started: "The pilot programme has not started: nothing has been measured yet.",
    company: "Company", period: "Period", day_of: "pilot day {day} of {days}", made: "Made {at}", released: "{n} of {total} pilot invoices released",
    k_handled: "Invoices handled", k_handled_s: "every invoice taken in, every way in",
    k_reads: "Claude reads used", k_reads_s: "of {max}; {p} read by the parser alone",
    k_stopped: "Stopped by checks", k_stopped_s: "fraud and duplicate findings, never paid",
    k_fraud: "Fraud cases held", k_fraud_s: "of {sent} fraud cases sent in the pilot",
    k_time: "Processing time", k_time_s: "median, {n} invoices measured; mean {mean}",
    k_saved: "Time saved", k_saved_s: "{min} minutes against the assumed baseline", k_saved_none: "not measured yet",
    stopped_h: "What the checks stopped", stopped_none: "No invoice was stopped by a fraud or duplicate check.",
    agree_h: "Purser beside your team", agree: "On {a} of {n} invoices with a decision, your company did what Purser would have decided; on {d} it did otherwise.", agree_none: "No invoice has been decided yet.", unverified: "On {u} more, the records do not show who decided (paid with no approval on record, or held only by its status); they are left out.",
    method_h: "How these figures are made", assumption: "Assumption", baseline: "Manual baseline: {m} minutes per invoice ({label}).",
    approval: "Above the company's limit every payment waited for the CFO's passkey over its exact terms; the pilot changed nothing of that.",
    test: "Test money only: the sandbox and the stand-in bank. No real money moved.",
  },
  nl: {
    h: "Eindrapport pilot", lede: "Wat de pilot heeft gemeten, uit de eigen gegevens van uw bedrijf. Alleen testgeld.", print: "Afdrukken of opslaan als pdf",
    not: "Dit bedrijf is geen pilotbedrijf: het eindrapport is voor de bedrijven van het pilotprogramma.", not_started: "Het pilotprogramma is nog niet gestart: er is nog niets gemeten.",
    company: "Bedrijf", period: "Periode", day_of: "pilotdag {day} van {days}", made: "Gemaakt {at}", released: "{n} van {total} pilotfacturen vrijgegeven",
    k_handled: "Facturen verwerkt", k_handled_s: "elke binnengekomen factuur, langs elke weg",
    k_reads: "Leesbeurten van Claude", k_reads_s: "van {max}; {p} alleen door de parser gelezen",
    k_stopped: "Tegengehouden door controles", k_stopped_s: "fraude en dubbele facturen, nooit betaald",
    k_fraud: "Fraudegevallen tegengehouden", k_fraud_s: "van {sent} fraudegevallen in de pilot",
    k_time: "Verwerkingstijd", k_time_s: "mediaan, {n} facturen gemeten; gemiddeld {mean}",
    k_saved: "Tijd bespaard", k_saved_s: "{min} minuten tegen de aangenomen basislijn", k_saved_none: "nog niet gemeten",
    stopped_h: "Wat de controles tegenhielden", stopped_none: "Geen factuur werd tegengehouden door een fraude- of dubbelcontrole.",
    agree_h: "Purser naast uw team", agree: "Bij {a} van {n} besliste facturen deed uw bedrijf wat Purser zou hebben besloten; bij {d} anders.", agree_none: "Er is nog geen factuur besloten.", unverified: "Bij {u} andere tonen de gegevens niet wie besliste (betaald zonder vastgelegde goedkeuring, of alleen door de status tegengehouden); die tellen niet mee.",
    method_h: "Hoe deze cijfers tot stand komen", assumption: "Aanname", baseline: "Handmatige basislijn: {m} minuten per factuur ({label}).",
    approval: "Boven de limiet van het bedrijf wachtte elke betaling op de passkey van de CFO over de exacte voorwaarden; de pilot veranderde daar niets aan.",
    test: "Alleen testgeld: de sandbox en de vervangende bank. Er is geen echt geld bewogen.",
  },
} as const;

export const EXIT_JS = String.raw`
// --- The pilot exit report (12 Dec 2026) -----------------------------------------------------------------------------
const XRW=` + json(EXIT_WORDS) + String.raw`;
const xrw=(k,v)=>vxw(XRW,k,v);
const xrSecs=(ms)=>ms==null?null:ms<1000?ms+' ms':(ms/1000).toFixed(1)+' s';
async function exitView(){
  title(xrw('h'));
  const P=await api('/v1/pilot/program');
  const who=await me().catch(()=>null);
  const pr=btn(xrw('print'),'','download');pr.onclick=()=>window.print();
  const top=head(xrw('h'),xrw('lede'),[pr]);
  if(!P.pilot){view().replaceChildren(el('div','vx xr',[top,stateBox('info','info',xrw('h'),xrw('not'),[])]));return}
  if(!P.started){view().replaceChildren(el('div','vx xr',[top,stateBox('info','clock',xrw('h'),xrw('not_started'),[])]));return}
  // The agreement with the company's own decisions: optional, its absence leaves the section out.
  let D=null;try{D=(await api('/v1/shadow/decisions')).summary}catch(e){if(e instanceof Expired)return}
  const R=P.claude.reads,T=P.time_saved,A=T.assumption,C=P.stopped_cases;
  const meta=el('dl','xr-meta',[el('dt','',xrw('company')),el('dd','',who&&who.tenant?who.tenant.name:''),
    el('dt','',xrw('period')),el('dd','',day(P.started_at)+' – '+day(new Date().toISOString())+' · '+xrw('day_of',{day:P.pilot_day,days:P.timeline.length})),
    el('dt','',''),el('dd','',xrw('released',{n:P.released,total:P.total}))]);
  const hours=T.minutes_saved==null?null:(T.minutes_saved/60).toFixed(1)+' h';
  const figs=el('div','vx-figs xr-figs',[
    vxFig(xrw('k_handled'),T.invoices_handled,xrw('k_handled_s')),
    vxFig(xrw('k_reads'),R.used,xrw('k_reads_s',{max:R.allowance,p:R.parser_only})),
    vxFig(xrw('k_stopped'),C.total,xrw('k_stopped_s')),
    vxFig(xrw('k_fraud'),C.fraud_held,xrw('k_fraud_s',{sent:C.fraud_sent})),
    vxFig(xrw('k_time'),xrSecs(T.measured.median_ms),xrw('k_time_s',{n:T.measured.invoices,mean:xrSecs(T.measured.mean_ms)||'–'})),
    vxFig(xrw('k_saved'),hours,T.minutes_saved==null?xrw('k_saved_none'):xrw('k_saved_s',{min:T.minutes_saved}))]);
  const saved=el('p','xr-assume',[vxPill(xrw('assumption'),'warn'),' ',xrw('baseline',{m:A.manual_minutes_per_invoice,label:A.label})]);
  const codes=Object.entries(C.by_code||{}).sort((a,b)=>b[1]-a[1]);
  const stopped=el('section','vx-card rise',[el('h2','',xrw('stopped_h')),codes.length?el('ul','xr-codes',codes.map(([c,n])=>el('li','',[el('code','vx-hash',c),el('b','num',String(n))]))):el('p','vx-fine',xrw('stopped_none'))]);
  const decided=D?D.agree+D.differs:0;
  const agree=D?el('section','vx-card rise',[el('h2','',xrw('agree_h')),decided?el('p','',xrw('agree',{a:D.agree,n:decided,d:D.differs})):el('p','vx-fine',xrw('agree_none')),
    decided?vxBar([[D.agree,'ok'],[D.differs,'warn']],xrw('agree',{a:D.agree,n:decided,d:D.differs})):null,D.unverified?el('p','vx-fine',xrw('unverified',{u:D.unverified})):null]):null;
  const method=el('section','vx-card rise xr-method',[el('h2','',xrw('method_h')),el('p','vx-fine',T.measured.how+'.'),el('p','vx-fine',T.how+'.'),
    el('p','vx-fine',A.what+'.'),el('p','vx-fine',xrw('approval')),el('p','vx-fine',xrw('test'))]);
  view().replaceChildren(el('div','vx xr',[top,el('section','vx-card rise xr-sheet',[meta,figs,saved]),stopped,agree,method,el('p','vx-fine xr-made',xrw('made',{at:stamp(new Date().toISOString())}))]));
  riseIn();
}
`;

export const EXIT_CSS = `
.xr-meta { display: grid; grid-template-columns: max-content 1fr; gap: 4px 18px; margin: 0 0 18px; font-size: 13px; }
.xr-meta dt { font-size: 10.5px; letter-spacing: .16em; text-transform: uppercase; color: var(--muted); align-self: center; }
.xr-meta dd { margin: 0; color: var(--text); }
.xr-figs { grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); row-gap: 18px; }
.xr-assume { font-size: 12.5px; color: var(--muted); margin: 16px 0 0; }
.xr-codes { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 8px 22px; }
.xr-codes li { display: flex; gap: 8px; align-items: baseline; } .xr-codes b { font-weight: 300; font-size: 18px; }
@media print {
  body:has(.xr) { background: #fff !important; color: #111 !important; }
  body:has(.xr) .btabs, body:has(.xr) #subnav, body:has(.xr) .sandboxbar, body:has(.xr) #pask-fab, body:has(.xr) .sessbar, body:has(.xr) .head .tools, body:has(.xr) #crumbs { display: none !important; }
  .xr .vx-card { border: 1px solid #ccc !important; background: #fff !important; break-inside: avoid; }
  .xr .vx-v { color: #111 !important; } .xr .vx-l, .xr .vx-s, .xr .vx-fine { color: #444 !important; }
  .xr .rise { opacity: 1 !important; transform: none !important; }
}
`;
