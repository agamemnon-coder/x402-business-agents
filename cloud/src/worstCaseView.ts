// The worst case in words (24 Dec 2026), for the two places where a person sets or raises what agents pay alone: before the
// change is sent (./securitySettingsView.ts) and above the signature (./approveView.ts). The figures are the engine's
// (GET /v1/engine/policy/worst-case, src/policy/worstCase.ts); this only says them. Pure, so test/limit-worst-case.test.ts runs it.
// It asks for no signature of its own and changes none: what is signed today is signed the same way after it.
import { PRACTICE_ALONE_LIMIT, PRACTICE_ALONE_MAX_PAYMENTS } from "../../src/config/practice.js";
import { fromCents } from "../../src/lib/money.js";

export const WORST_JS = String.raw`
// --- The worst case of the limit agents pay alone (24 Dec 2026; ./worstCaseView.ts) ------------------------------------
const WORST_KEYS=['ap.alone_eur','ap.alone_day_eur','ap.alone_hour_eur','ap.alone_hour_count'];
function worstMoney(cur,v,nl){return new Intl.NumberFormat(nl?'nl-NL':'en-GB',{style:'currency',currency:cur}).format(Number(v))}
/** The practice limit that is in force (p), in one line; nothing when it is not. */
const worstNow=(p,nl)=>p?(nl?'Oefenfacturen betaalt Purser wel zelf: tot '+worstMoney(p.currency,p.one,nl)+' per stuk, hoogstens '+p.payments+' in totaal, met testgeld.':'Purser does pay practice invoices by itself: up to '+worstMoney(p.currency,p.one,nl)+' each, at most '+p.payments+' in all, with test money.'):'';
const worstRest=(nl)=>nl?'Betaalkaarten, agentpaspoorten en taken die je een agent apart gaf, houden hun eigen limieten.':'Payment cards, agent passports and tasks you gave an agent separately keep their own limits.';
/** [the sentence, ...the lines under it] for the engine's worst case; w null: no supplier may be paid alone. p: the practice limit in force, or null. */
function worstLines(w,nl,p){
  if(!w)return [nl?'Onder deze limiet betaalt Purser zelf geen leverancier.':'Under this limit Purser pays no supplier by itself.',worstNow(p,nl),worstRest(nl)].filter(Boolean);
  const m=(v,c)=>worstMoney(c||w.currency,v,nl),out=[nl
    ?'Purser betaalt zelf tot '+m(w.one)+' per keer, en beslist zelf over hoogstens '+m(w.day)+' per dag en '+m(w.month)+' per maand. Gaat het mis, dan is dat het meeste waarover Purser beslist voordat een mens het ziet.'
    :'Purser will pay up to '+m(w.one)+' by itself, and decide on at most '+m(w.day)+' a day and '+m(w.month)+' a month. If it is wrong, that is the most Purser can decide before a person sees it.'];
  out.push(nl?'Het telt op de dag dat Purser beslist. Een betaling die vertraging kreeg, kan later weggaan, boven op wat Purser die dag beslist.':'It counts on the day Purser decides. A payment that was held up can go out later, on top of what Purser decides that day.');
  out.push(nl?'Het bedrag per maand is uitgerekend: 31 keer de ergste dag. Er is geen regel die een maand begrenst.':'The month is worked out: 31 times the worst day. No rule caps a month.');
  out.push(nl?'Eén leverancier krijgt zonder handtekening hoogstens '+m(w.supplier.amount)+' in '+w.supplier.days+' dagen.':'One supplier gets at most '+m(w.supplier.amount)+' in '+w.supplier.days+' days without a signature.');
  if(w.mandates&&w.mandates.length){const list=w.mandates.map((x)=>x.id+' ('+m(x.left,x.currency)+')').join(', ');
    out.push(nl?'Daar bovenop kan nog weg wat over is van taken die je een agent apart gaf: '+list+'.':'On top of that can go what is left of the tasks you gave an agent separately: '+list+'.')}
  out.push(nl?'Bankkosten, en de eigen limieten van betaalkaarten en agentpaspoorten, zitten hier niet in.':'Bank fees, and the limits that payment cards and agent passports have of their own, are not in this sum.');
  return out}
const worstQuery=(changes)=>changes.filter((c)=>WORST_KEYS.includes(c.key)).map((c)=>encodeURIComponent(c.key)+'='+encodeURIComponent(c.to)).join('&');
/** More can go out than before: only then is the screen shown first (lowering a limit is never slowed down). */
const worstMore=(was,next)=>!!next&&(!was||Number(next.one)>Number(was.one)||Number(next.day)>Number(was.day));
/** The practice limit (src/policy/practiceAlone.ts): its own two numbers, all of it test money. */
const worstPractice=(nl)=>nl
  ?'Purser betaalt dan zelf oefenfacturen tot '+worstMoney('EUR','__P_ONE__',nl)+' per stuk, hoogstens __P_MAX__ in totaal: samen nooit meer dan '+worstMoney('EUR','__P_ALL__',nl)+' aan testgeld.'
  :'Purser will then pay practice invoices of up to '+worstMoney('EUR','__P_ONE__',nl)+' by itself, at most __P_MAX__ in all: never more than '+worstMoney('EUR','__P_ALL__',nl)+' of test money together.';
/** The screen itself: the sentence, its lines, go on or leave it. Resolves true only when the person goes on. */
function worstAsk(box,was,next,nl,p){return new Promise((done)=>{
  const [say,...more]=worstLines(next,nl,null),go=btn(nl?'Verder':'Go on','primary'),no=btn(nl?'Laat het zoals het is':'Leave it as it is');go.id='worst-go';no.id='worst-no';
  const h=el('h3','',nl?'Dit is het ergste dat kan gebeuren':'This is the worst that can happen');h.tabIndex=-1;
  const c=el('section','worst',[h,el('p','worst-say',say),el('ul','plain',more.map((x)=>el('li','',x))),
    el('p','',was?(nl?'Nu is dat ':'Today that is ')+worstMoney(was.currency,was.one,nl)+(nl?' per keer en ':' at a time and ')+worstMoney(was.currency,was.day,nl)+(nl?' per dag.':' a day.'):(nl?'Nu betaalt Purser onder deze limiet zelf geen leverancier.':'Today Purser pays no supplier by itself under this limit.')+(p?' '+worstNow(p,nl):'')),el('div','row2',[go,no])]);
  const end=(v)=>{c.remove();done(v)};go.onclick=()=>end(true);no.onclick=()=>end(false);box.replaceChildren(c);h.focus()})}
`.replaceAll("__P_ONE__", PRACTICE_ALONE_LIMIT.amount).replaceAll("__P_MAX__", String(PRACTICE_ALONE_MAX_PAYMENTS)).replaceAll("__P_ALL__", fromCents(PRACTICE_ALONE_LIMIT.cents * PRACTICE_ALONE_MAX_PAYMENTS));

export const WORST_CSS = `
.worst { border-top: 1px solid var(--border); margin: 16px 0 0; padding: 16px 0 0; } .worst h3 { font-size: 18px; margin: 0 0 8px; } .worst p, .worst li { font-size: 16px; line-height: 1.5; margin: 0 0 8px; } .worst .worst-say { font-size: 18px; }
.worst ul { margin: 0; padding: 0; list-style: none; }
`;
