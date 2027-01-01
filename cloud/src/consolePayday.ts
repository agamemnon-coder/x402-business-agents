// The payment day's page (#/payday, 31 Dec 2026; GET and POST /v1/payday in ./payday.ts, docs/payday.md) and its one line on
// Home. The words on one side with one button, and beside them the run of payments as one sheet of paper: who, how much, and in
// words until when. What can wait and what a person looks at first are plain lines under it, and last the day an owner chose.
//
// The button calls the batch route that exists (POST /v1/engine/batch): each invoice is planned and checked again there. This
// page signs nothing and asks no passkey: once the batch is filed it says until when it can be signed and leads to the batch's
// own page (./batchStep.ts batchLink). A supplier's name is text, never markup (invariant 6).
//
// The script goes into the console at __UI__ (cloud/src/console.ts), beside ./consoleFinder.ts, and uses the console's helpers.
import { PALETTE } from "./consoleLook.js";

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
/** Invoices in one batch (src/policy/batchLines.ts BATCH_MAX_LINES; the route refuses more). */
const MOST = 20;

export const PAYDAY_WORDS = {
  en: {
    h: "Payment day", on: "Payment day, {day}", off: "What can be paid now", back: "Home", once: "You sign once.", cfo_once: "The CFO signs once.", n1: "1 invoice, {amt}.", n: "{n} invoices, {amt}.", and: " and ",
    ready1: "It is ready, and nothing is paid before the signature.", readyn: "They are ready, and nothing is paid before the signature.", must: "An owner gets them ready to sign.", pick_h: "Tick what you want to pay.", none_h: "Nothing has to be paid now.", none_next: "The next payment day is {day}.", none: "Nothing is due in the next seven days.", none_ready_h: "Nothing is ready to pay now.", none_first: "First look at what was stopped.", wait1: "1 invoice waits for a signature.", waitn: "{n} invoices wait for a signature.", wait_l: "Nothing is paid without a signature.", wait_go: "Go to the signature", no_engine: "Purser pays nothing for this company here.",
    now: "Pay now", later: "Can wait", first: "Look at these first", maybe: "May have been paid already", maybe_s: "Look at your bank first.", asked: "With the supplier", asked_s: "Asked on {day}.", sheet: "To pay", go0: "Get ready to sign", go1: "Get this one ready to sign", go: "Get these {n} ready to sign", going: "Checking each one again", cut: "The first {max} go now. The next {n} follow after the signature.", pickday: "Choose a fixed payment day",
    due_same: "Due {day}.", due: "Due {due}, so {last} is the last day.", late: "Was due {day}.", late_soon: "Due {due}. The last day was {last}.", no_date: "No due date read.", disc: "Discount until {day}.", disc_all: "Purser pays the full amount.", wait: "Can wait until {day}.", today: "today", tomorrow: "tomorrow", yesterday: "yesterday", tick: "Pay {vendor}, {amt}",
    more1: "One more on Invoices", more: "{n} more on Invoices", why: "See why",
    until: "Ready to sign until {time}.", in1: "1 payment, {amt}.", inn: "{n} payments, {amt}.", sign: "Sign", look: "Look at the batch", cfo: "The CFO signs. The request goes to your channels.", cfo_no: "The CFO signs. Purser tells nobody now, so pass it on yourself.", after: "Nothing was paid yet. When the time is over, nothing is paid, and you can ask again.", left: "Left out:", low: "Too little money would be left in the account.", rest: "Go on with the rest", none_ready: "Nothing could be made ready.", changed: "An amount changed. Below is the list as it is now. Nothing was made ready.",
    set_h: "On which day do you pay?", no_day: "No fixed day", days: ["Mon", "Tue", "Wed", "Thu", "Fri"], hour: "At what time do you want the message?", brief: "A short message on other working days, only when there is something", save: "Save", saved: "Saved.", says: "Every {day} at {time} Purser tells how much is ready.", says_other: "On other working days only when something was stopped or not signed in time.", says_brief: "At {time} on a working day, only when something was stopped or not signed in time.", says_end: "It pays nothing by itself.", inv1: "1 invoice", invn: "{n} invoices", says_no: "Purser sends no message of its own accord.", owner: "An owner sets this.", deaf_h: "Nobody hears this now.", deaf: "First choose who gets a message.", deaf_b: "Add a channel",
  },
  nl: {
    h: "Betaaldag", on: "Betaaldag, {day}", off: "Wat er nu betaald kan worden", back: "Start", once: "Je tekent één keer.", cfo_once: "De CFO tekent één keer.", n1: "1 factuur, {amt}.", n: "{n} facturen, {amt}.", and: " en ",
    ready1: "Hij staat klaar. Zonder handtekening wordt er niets betaald.", readyn: "Ze staan klaar. Zonder handtekening wordt er niets betaald.", must: "Een eigenaar zet ze klaar om te tekenen.", pick_h: "Vink aan wat je wilt betalen.", none_h: "Er hoeft nu niets betaald.", none_next: "De volgende betaaldag is {day}.", none: "De komende zeven dagen vervalt er niets.", none_ready_h: "Er staat nu niets klaar om te betalen.", none_first: "Kijk eerst naar wat is tegengehouden.", wait1: "1 factuur wacht op een handtekening.", waitn: "{n} facturen wachten op een handtekening.", wait_l: "Zonder handtekening wordt er niets betaald.", wait_go: "Naar de handtekening", no_engine: "Purser betaalt hier niets voor dit bedrijf.",
    now: "Nu betalen", later: "Kan wachten", first: "Eerst naar kijken", maybe: "Kan al betaald zijn", maybe_s: "Kijk eerst bij je bank.", asked: "Bij de leverancier", asked_s: "Gevraagd op {day}.", sheet: "Te betalen", go0: "Klaarzetten om te tekenen", go1: "Zet deze klaar om te tekenen", go: "Zet deze {n} klaar om te tekenen", going: "Elke factuur wordt opnieuw gecontroleerd", cut: "De eerste {max} gaan nu. De volgende {n} kunnen na de handtekening.", pickday: "Kies een vaste betaaldag",
    due_same: "Vervalt {day}.", due: "Vervalt {due}, dus {last} is de laatste dag.", late: "Verviel {day}.", late_soon: "Vervalt {due}. De laatste dag was {last}.", no_date: "Geen vervaldatum gelezen.", disc: "Korting tot {day}.", disc_all: "Purser betaalt het volle bedrag.", wait: "Kan wachten tot {day}.", today: "vandaag", tomorrow: "morgen", yesterday: "gisteren", tick: "Betaal {vendor}, {amt}",
    more1: "Nog één bij Facturen", more: "Nog {n} bij Facturen", why: "Bekijk waarom",
    until: "Klaar om te tekenen tot {time}.", in1: "1 betaling, {amt}.", inn: "{n} betalingen, {amt}.", sign: "Tekenen", look: "Bekijk de batch", cfo: "De CFO tekent. Het verzoek gaat naar jullie kanalen.", cfo_no: "De CFO tekent. Purser stuurt nu niemand bericht, dus geef het zelf door.", after: "Er is nog niets betaald. Is de tijd voorbij, dan wordt er niets betaald en vraag je het opnieuw.", left: "Niet meegenomen:", low: "Er zou te weinig geld op de rekening blijven.", rest: "Verder met de rest", none_ready: "Er kon niets worden klaargezet.", changed: "Er is een bedrag veranderd. Hieronder staat de lijst van nu. Er is niets klaargezet.",
    set_h: "Op welke dag betaal je?", no_day: "Geen vaste dag", days: ["ma", "di", "wo", "do", "vr"], hour: "Hoe laat wil je bericht?", brief: "Kort bericht op andere werkdagen, alleen als er iets is", save: "Bewaren", saved: "Bewaard.", says: "Elke {day} om {time} hoor je hoeveel er klaarstaat.", says_other: "Op andere werkdagen alleen als er iets is tegengehouden of niet op tijd getekend.", says_brief: "Op werkdagen om {time}, alleen als er iets is tegengehouden of niet op tijd getekend.", says_end: "Purser betaalt niets vanzelf.", inv1: "1 factuur", invn: "{n} facturen", says_no: "Purser stuurt niet vanzelf bericht.", owner: "Een eigenaar stelt dit in.", deaf_h: "Niemand hoort dit nu.", deaf: "Kies eerst wie bericht krijgt.", deaf_b: "Kanaal toevoegen",
  },
} as const;

/** The page's name, for the search window, and Home's one line: apart from the words above, which only the page itself loads. */
export const PAYDAY_NAME = { en: "Payment day", nl: "Betaaldag" } as const;
export const PAYDAY_LINE = { en: ["1 invoice for payment day", "{n} invoices for payment day"], nl: ["1 factuur voor betaaldag", "{n} facturen voor betaaldag"] } as const;

export const PAYDAY_JS = String.raw`
${/* --- The payment day (31 Dec 2026) ------------------------------------------------------------------------------------- */""}
const PDW=` + json(PAYDAY_WORDS) + String.raw`;
const PDL=` + json(PAYDAY_LINE) + String.raw`;
const askKeyName=()=>NL?'Vraag om de sleutel':'Ask for the key';
const payName=()=>NL?` + json(PAYDAY_NAME.nl) + String.raw`:` + json(PAYDAY_NAME.en) + String.raw`;
const pdw=(k,v)=>{let s=PDW[NL?'nl':'en'][k];for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const pdFmt=(d,o)=>new Intl.DateTimeFormat(NL?'nl-NL':'en-GB',{...o,timeZone:'UTC'}).format(new Date(d+'T12:00:00Z'));
${/** A day in words a person says: today, a weekday within the week, else its date. long: with the weekday and the date. */""}
function pdDay(d,today,long){const n=Math.round((Date.parse(d)-Date.parse(today))/864e5);
  if(!long){if(n===0)return pdw('today');if(n===1)return pdw('tomorrow');if(n===-1)return pdw('yesterday');if(n>1&&n<7)return nb(pdFmt(d,{weekday:'long'}))}
  return nb(pdFmt(d,long||n>0?{weekday:'long',day:'numeric',month:'long'}:{day:'numeric',month:'long'}))}
const pdSum=(rows)=>{const by=new Map();for(const r of rows)by.set(r.currency,(by.get(r.currency)||0)+toCents(r.amount));return [...by].sort().map(([c,n])=>nb(mc(c,n))).join(pdw('and'))};
${/** Until when, and what else a person should know of it before the tick. */""}
function pdWhen(r,today){const day=(d)=>pdDay(d,today),out=[];
  if(r.why==='later')out.push(pdw('wait',{day:day(r.waits_until)}));
  else if(!r.due)out.push(pdw('no_date'));
  else if(r.why==='late')out.push(r.due<today?pdw('late',{day:(NL&&Date.parse(today)-Date.parse(r.due)>864e5?'op ':'')+day(r.due)}):pdw('late_soon',{due:day(r.due),last:day(r.last)}));
  else if(r.why!=='discount')out.push(r.due===r.last?pdw('due_same',{day:day(r.due)}):pdw('due',{due:day(r.due),last:day(r.last)}));
  if(r.discount)out.push(pdw('disc',{day:day(r.discount.until)})+(r.discount.pays_all?' '+pdw('disc_all'):''));
  return out.join(' ')}
${/** The sentence on top and the line under it. That nothing is due is said only when the answer says so (quiet), and one signature is
   promised for one batch only. wait: the words of the way to what waits for a signature. */""}
function pdHead(D,rows,signs){const w=D.waiting?pdw(D.waiting===1?'wait1':'waitn',{n:D.waiting}):'',max=` + String(MOST) + String.raw`,of=D.may_file?rows:D.now,n=of.length;
  if(!D.now.length)return w?{h:w,once:'',l:pdw('wait_l'),wait:pdw('wait_go')}
    :{h:pdw(D.quiet?'none_h':'none_ready_h'),once:'',l:D.next_payday?pdw('none_next',{day:pdDay(D.next_payday,D.today,true)}):D.quiet?pdw('none'):D.first_all?pdw('none_first'):'',wait:''};
  return {h:n?pdw(n===1?'n1':'n',{n,amt:pdSum(of)}):pdw('pick_h'),once:n&&n<=max?pdw(signs?'once':'cfo_once'):'',l:!D.may_file?pdw('must'):n>max?pdw('cut',{max,n:n-max}):pdw(n?n===1?'ready1':'readyn':'wait_l'),wait:w}}
${/** What is ticked on a list that was read again: what the list ticks, and what the person ticked (own) while it still says the same; never what the person took off (off). */""}
const pdRead=(r)=>JSON.stringify([r.currency,r.amount,r.note]);
const pdOn=(D,own,off)=>new Set(D.now.filter((r)=>!off.has(r.id)&&(r.tick||own.get(r.id)===pdRead(r))).map((r)=>r.id));
const pdSay=(x)=>x[NL?'nl':'en'];
const pdName=(r)=>{const a=el('a','pday-n',String(r.vendor||r.invoice_no||r.id));a.href='#/invoices/'+encodeURIComponent(r.id);return a};
const pdAmt=(r)=>el('span','pday-a num',nb(mc(r.currency,toCents(r.amount))));
${/** The rings round an amount that waits for its signature: lines, and never the seal, which belongs to what was signed. */""}
function pdRings(){const g=[];for(let i=0;i<16;i++)g.push(sv('circle',{cx:200,cy:200,r:104+i*6}));return sv('svg',{class:'pday-rings',viewBox:'0 0 400 400','aria-hidden':'true',focusable:'false'},g)}
async function paydayView(){
  const live=running();title(pdw('h'));
  const [D0,m]=await Promise.all([api('/v1/payday'),me()]);if(!live())return;
  ${/* What this person took off today, kept in this tab: the page itself leads to an invoice and back. */""}
  const who=[m.tenant&&m.tenant.id,m.user&&m.user.id,D0.today].join('|'),own=new Map();let off=new Set();
  try{const x=JSON.parse(sessionStorage.getItem('pday-off'));if(x&&x.who===who&&Array.isArray(x.ids))off=new Set(x.ids)}catch(e){}
  const keepOff=()=>{try{sessionStorage.setItem('pday-off',JSON.stringify({who,ids:[...off]}))}catch(e){}};
  let D=D0,filed=null,on=pdOn(D,own,off);pdSaw(D);
  const signs=(m.scopes||[]).includes('approve'),page=el('div','pday'),said=el('div','pday-said');said.setAttribute('role','status');
  view().replaceChildren(page);
  const again=async()=>{const N=await api('/v1/payday');if(!live())return;D=N;on=pdOn(D,own,off);filed=null;said.replaceChildren();draw();page.querySelector('h1').focus()};
  ${/* One press: the first twenty that are ticked, as one batch. What the engine leaves out comes back with its reason. */""}
  const file=async(b,rows)=>{b.disabled=true;b.setAttribute('aria-busy','true');said.replaceChildren(el('p','',pdw('going')));let r;
    try{r=await engineCall('/v1/engine/batch',{method:'POST',body:{invoice_ids:rows.map((r)=>r.id),expected:rows.map((r)=>({id:r.id,currency:r.currency,total:r.amount}))}})}
    catch(e){if(e instanceof Expired||!live())return;if(e.body&&e.body.code==='amount_changed'){await again();said.replaceChildren(note(pdw('changed'),'warn'));return}b.disabled=false;b.removeAttribute('aria-busy');const no=(e.body&&e.body.not_planned)||[];
      said.replaceChildren(note(no.length?pdw('none_ready'):e.message,'bad'),no.length?pdLeft(no):'');return}
    if(!live())return;const inn=new Set((r.planned||[]).map((x)=>x.id));
    ${/* How much and how many: as the request that waits says it, which is what is signed. */""}
    const c=factsIn(r.proposal).batch_card,got=D.now.filter((x)=>inn.has(x.id));filed={p:r.proposal,n:c?c.count:got.length,sum:c?nb(c.totals.join(pdw('and'))):pdSum(got),gone:inn.size,left:r.not_planned||[]};said.replaceChildren();draw();const h=page.querySelector('h1');h.focus();h.scrollIntoView({block:'nearest'});ranOut([filed.p],live,again)};
  const pdLeft=(no)=>el('div','pday-left',[el('h2','',pdw('left')),el('ul','',no.map((x)=>{const r=D.now.find((y)=>y.id===x.id);return el('li','',[r?el('b','',[pdName(r),' ',pdAmt(r)]):el('b','',x.id),el('span','',/^[A-Z]{3} (?:would (?:now )?drop |[\d.,]+ is needed )/.test(x.reason)?pdw('low'):nx(x.reason))])}))]);
  ${/* What it is about, in one sentence, and the one button. Live: a tick changes both. */""}
  const h1=(s)=>{const h=el('h1','',s);h.tabIndex=-1;return h};
  function head(){const rows=D.now.filter((r)=>on.has(r.id)),n=rows.length,box=el('div','pday-t'),t=pdHead(D,rows,signs),way=(c,x)=>{const a=el('a',c,x);a.href='#/invoices?f=waiting_cfo';return a};
    const top=el('p','pday-k',D.payday===D.today?pdw('on',{day:nb(pdFmt(D.today,{weekday:'long',day:'numeric',month:'long'}))}):pdw('off')),out=[top];
    if(!D.on)out.push(h1(pdw('no_engine')));
    else{out.push(h1(t.once?[t.h,' ',el('span','',t.once)]:t.h),t.l?el('p','pday-l',t.l):'');
      if(t.wait&&!D.now.length)out.push(way('pday-go',[el('span','',t.wait),ic('arrow-right')]));
      if(D.may_file&&D.now.length){const k=Math.min(n,` + String(MOST) + String.raw`),b=el('button','pday-go',[el('span','',pdw(k?k===1?'go1':'go':'go0',{n:k})),ic('arrow-right')]);b.type='button';b.disabled=!n;b.onclick=()=>file(b,rows.slice(0,k));out.push(b)}
      if(t.wait&&D.now.length)out.push(way('pday-q',t.wait))}
    if(D.on&&D.may_set&&!(D.setting&&D.setting.weekday)){const q=el('button','pday-q',pdw('pickday'));q.type='button';q.onclick=()=>{const s=page.querySelector('.pday-set');s.scrollIntoView({block:'start'});const i=s.querySelector('input:checked');if(i)i.focus({preventScroll:true})};out.push(q)}
    box.append(...out);return box}
  function sheet(){const row=(r)=>{const mark=D.may_file?el('input',''):null,id='pday-'+r.id,k=el('div','pday-m',[pdName(r),el('span','pday-s'+(r.why==='late'?' late':''),pdWhen(r,D.today)),r.note?el('span','pday-s pday-note',[ic('triangle-alert'),pdSay(r.note)]):null]);
      if(mark){mark.type='checkbox';mark.id=id;mark.checked=on.has(r.id);mark.setAttribute('aria-label',pdw('tick',{vendor:r.vendor||r.id,amt:mc(r.currency,toCents(r.amount))}));
        mark.onchange=()=>{if(mark.checked){on.add(r.id);own.set(r.id,pdRead(r));off.delete(r.id)}else{on.delete(r.id);own.delete(r.id);off.add(r.id)}keepOff();li.classList.toggle('off',!mark.checked);const was=page.querySelector('.pday-t');was.replaceWith(head())}}
      const li=el('li',D.may_file&&!on.has(r.id)?'off':'',[mark?el('label','pday-c',mark):null,k,pdAmt(r)]);return li};
    const p=el('section','pday-paper',[el('header','',[el('h2','',pdw('now')),el('span','',pdw(D.now.length===1?'inv1':'invn',{n:D.now.length}))]),el('ul','',D.now.map(row))]);return p}
  ${/* Filed: until when, how much and the way to sign, on ink from edge to edge. */""}
  function ink(){const f=filed,at=new Date(f.p.expires_at).toLocaleTimeString(NL?'nl-NL':'en-GB',{hour:'2-digit',minute:'2-digit'}),n=f.n,go=batchLink(f.p.id,pdw(signs?'sign':'look'),'pday-go pday-sign');go.append(ic(signs?'scan-face':'arrow-right'));
    const t=el('div','pday-t',[el('p','pday-k',pdw('h')),h1(pdw('until',{time:at})),el('p','pday-l',signs?pdw('after'):pdw(D.told?'cfo':'cfo_no')),go]);
    return el('section','pday-ink',[t,el('div','pday-ring',[pdRings(),el('div','',[el('b','num',f.sum),el('span','',pdw(n===1?'in1':'inn',{n,amt:''}).replace(/,\s*\.$/,''))])])])}
  const lines=(id,label,rows,more)=>{if(!rows.length)return null;const s=el('section','pday-g',[el('h2','',label),el('ul','',rows),more]);s.id=id;return s};
  function draw(){const out=[];
    if(filed){out.push(ink());if(filed.left.length)out.push(pdLeft(filed.left));const rest=D.now.length-filed.gone-filed.left.length;if(rest>0){const b=el('button','pday-q',pdw('rest')+' ('+rest+')');b.type='button';b.onclick=again;out.push(el('div','pday-pad',b))}}
    else out.push(el('div','pday-top'+(D.now.length?'':' pday-none'),[head(),D.now.length?sheet():null]));
    out.splice(1,0,said);
    if(!filed){const g=[lines('pday-maybe',pdw('maybe'),D.maybe.map((r)=>el('li','',[el('div','pday-m',[pdName(r),el('span','pday-s pday-note',[ic('triangle-alert'),pdw('maybe_s')])]),pdAmt(r)]))),
      lines('pday-later',pdw('later'),D.later.map((r)=>el('li','',[el('div','pday-m',[pdName(r),el('span','pday-s',pdWhen(r,D.today)),r.note?el('span','pday-s pday-note',[ic('triangle-alert'),pdSay(r.note)]):null]),pdAmt(r)]))),
      lines('pday-first',pdw('first'),D.first.map((r)=>el('li','',[el('div','pday-m',[pdName(r),el('span','pday-s',pdSay(r.says)+'.')]),pdAmt(r)])),D.first_all>D.first.length?(()=>{const n=D.first_all-D.first.length,a=el('a','pday-q',pdw(n===1?'more1':'more',{n}));a.href='#/invoices?f=held';return a})():null),
      lines('pday-asked',pdw('asked'),D.asked.map((r)=>el('li','',[el('div','pday-m',[pdName(r),el('span','pday-s',pdw('asked_s',{day:nb(pdFmt(r.since.slice(0,10),{day:'numeric',month:'long'}))}))]),pdAmt(r)])))].filter(Boolean);
      if(g.length)out.push(el('div','pday-two',g));if(D.on)out.push(setting())}
    page.replaceChildren(...out)}
  ${/* The day, the hour and the short message: an owner's; everybody else reads what was chosen. */""}
  function setting(){const s=D.setting||{weekday:null,hour:9,brief:true},pick={...s},may=D.may_set,long=(w)=>pdFmt('2026-11-0'+(w+1),{weekday:'long'}),hh=(h)=>String(h).padStart(2,'0')+':00';
    const says=el('p','pday-l'),tell=()=>{says.textContent=!D.setting&&!may?pdw('says_no'):[pick.weekday?pdw('says',{day:long(pick.weekday),time:hh(pick.hour)}):'',pick.brief?pdw(pick.weekday?'says_other':'says_brief',{time:hh(pick.hour)}):'',pick.weekday||pick.brief?pdw('says_end'):pdw('says_no')].filter(Boolean).join(' ')};
    const ok=el('p','pday-ok');ok.setAttribute('role','status');const save=btn(pdw('save'),'pday-save');
    const moved=()=>{tell();ok.textContent='';save.hidden=!!D.setting&&pick.weekday===s.weekday&&pick.hour===s.hour&&pick.brief===s.brief};
    const one=(w,label,full)=>{const i=el('input','');i.type='radio';i.name='pday-day';i.value=String(w||0);i.checked=pick.weekday===w;i.disabled=!may;i.onchange=()=>{pick.weekday=w;moved()};if(full)i.setAttribute('aria-label',full);return el('label',w?'':'pday-no',[i,el('span','',label)])};
    const days=el('fieldset','pday-days',[el('legend','',pdw('set_h')),el('div','',[...pdDays().map((x,i)=>one(i+1,x,long(i+1))),one(null,pdw('no_day'))])]);
    const hour=el('select','');for(let h=7;h<=18;h++){const o=el('option','',hh(h));o.value=String(h);o.selected=h===pick.hour;hour.append(o)}hour.disabled=!may;hour.onchange=()=>{pick.hour=Number(hour.value);moved()};
    const brief=el('input','');brief.type='checkbox';brief.checked=pick.brief;brief.disabled=!may;brief.onchange=()=>{pick.brief=brief.checked;moved()};
    save.onclick=async()=>{save.disabled=true;try{const N=await api('/v1/payday',{method:'POST',body:{weekday:pick.weekday,hour:pick.hour,brief:pick.brief}});if(!live())return;D=N;on=pdOn(D,own,off);draw();const y=page.querySelector('.pday-ok');y.textContent=pdw('saved');y.tabIndex=-1;y.focus({preventScroll:true})}
      catch(e){if(e instanceof Expired)return;save.disabled=false;ok.replaceChildren(note(e.message,'bad'))}};
    moved();const deaf=el('a','pday-q',pdw('deaf_b'));deaf.href='#/connections?at=alerts';
    return el('section','pday-set',[days,el('div','pday-how',[says,el('div','pday-f',[el('label','',[el('span','',pdw('hour')),hour]),el('label','pday-b',[brief,el('span','',pdw('brief'))])]),
      D.heard?null:el('div','pday-deaf',[ic('triangle-alert'),el('p','',[el('b','',pdw('deaf_h')),' ',pdw('deaf')]),may?deaf:null]),may?el('div','pday-do',[save,ok]):el('p','pday-l',pdw('owner'))])])}
  draw();ranOut(D.requests,live,again)}
const pdDays=()=>PDW[NL?'nl':'en'].days;
${/** Which payment day this browser opened: Home says it once. */""}
const pdKey=()=>'purser.payday.'+((S&&S.slug)||'');
const pdSaw=(D)=>{try{if(D.payday)localStorage.setItem(pdKey(),D.payday)}catch(x){}};
${/** Home's one line, on the payment day and the bank day after it, until the page was opened. */""}
function paydayLine(box){const live=running();
  engineStatus().then(async(on)=>{const D=on&&live()&&await api('/v1/payday'),n=D?D.now.length:0;if(!n||!live()||!D.payday||localStorage.getItem(pdKey())===D.payday)return;
    const a=el('a','td-fold fi-line',[PDL[NL?'nl':'en'][n===1?0:1].replace('{n}',n),ic('chevron-right')]);a.id='td-payday';a.href='#/payday';box.prepend(a);box.hidden=false}).catch(()=>{})}
${/** "Ask for the key" (./askKey.ts): before anything else on Home a "that is not me" this person did not see yet, or a colleague who asks for their key now. */""}
function askedKeyLine(box,top){const live=running();api('/v1/its-me').then((r)=>{const no=r.asks&&r.asks.state==='not_me';if(!live()||!no&&!r.asked)return;const h=top.querySelector('h1,h2')||top;h.textContent=no?(NL?'Dit was niet ':'This was not ')+r.asks.person+'.':r.asked.by+(NL?' vraagt om je sleutel.':' asks for your key.');const a=el('a','btn primary',[no?(NL?'Wat je nu doet':'What to do now'):NL?'Antwoord nu':'Answer now',ic('arrow-right')]);a.id='td-key';a.href=no?'/key':r.asked.page;box.replaceChildren(a);box.hidden=false}).catch(()=>{})}
`;

const PAPER = Object.entries(PALETTE.light).filter(([k]) => k !== "warn").map(([k, v]) => `--${k}: ${v};`).join(" ");
export const PAYDAY_CSS = `
.signed-in main > #view#view#view:has(> .pday) { max-width: none; padding: 0 !important; } .pday { --pad: clamp(20px, 4.4vw, 84px); padding-bottom: 64px; font-size: 17px; line-height: 1.45; } .pday :is(p, ul, h2) { margin: 0; } .pday ul { padding: 0; list-style: none; } .pday [tabindex="-1"]:focus { outline: 0; }
.pday-top { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 32px clamp(28px, 4vw, 72px); align-items: start; padding: clamp(36px, 7vh, 84px) var(--pad) 40px; } .pday-top.pday-none { grid-template-columns: minmax(0, 900px); }
.pday-top > .pday-t { position: sticky; top: calc(var(--top) + 24px); } .pday-k { font-weight: 600; font-size: 18px; } :root body #view .pday h1 { margin: 14px 0 0; font-size: clamp(36px, 4.5vw, 80px); line-height: 1.02; font-weight: 730 !important; font-stretch: 112%; letter-spacing: -.045em; text-wrap: balance; overflow-wrap: anywhere; } .pday h1 > span { display: block; }
.pday-l { margin-top: 20px !important; max-width: 38ch; font-size: clamp(17px, 1.3vw, 21px); color: var(--muted); }
:root:root body .pday-go { box-sizing: border-box; display: inline-flex; align-items: center; justify-content: space-between; gap: 20px; min-width: min(100%, 340px); min-height: 70px !important; margin-top: 30px; padding: 12px 26px 12px 28px; border: 0; border-radius: 16px; background: var(--text); color: var(--bg); font: 670 21px/1.2 var(--face); letter-spacing: -.015em; text-align: left; text-decoration: none; cursor: pointer; } .pday-go svg { flex: none; display: block; width: 24px; height: 24px; } :root:root body .pday-go:disabled { opacity: .45; cursor: default; }
.pday-q { display: flex; align-items: center; width: fit-content; min-height: 44px; margin-top: 10px; padding: 0; border: 0; background: none; color: var(--text); font: 560 17px/1.3 var(--face); text-align: left; text-decoration: underline; text-decoration-color: var(--muted); text-underline-offset: 5px; cursor: pointer; }
${/* The run of payments as paper: white by night too, with the day's inks. */""}
.pday-paper { ${PAPER} --accent-ink: ${PALETTE.light.accent}; color-scheme: light; color: var(--text); background: #fff; border-radius: 6px; box-shadow: 0 0 0 1px rgba(11, 28, 44, .12), 0 30px 50px -26px rgba(11, 28, 44, .35); padding: 30px clamp(18px, 2.6vw, 40px) 20px; }
.pday-paper header { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; padding-bottom: 16px; border-bottom: 2px solid var(--text); } .signed-in #view .pday h2 { font-size: clamp(22px, 1.9vw, 30px); line-height: 1.15; font-weight: 720 !important; letter-spacing: -.03em; }
.pday li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 18px; align-items: start; padding: 15px 0; } .pday-paper li:has(.pday-c) { grid-template-columns: 34px minmax(0, 1fr) auto; gap: 4px 12px; } .pday li + li { border-top: 1px solid var(--border); }
.pday-c { display: grid; place-items: center; width: 44px; height: 44px; margin: -9px 0 -9px -9px; cursor: pointer; } .pday-c input { width: 26px !important; height: 26px !important; border-radius: 7px !important; } .pday-c input::before { scale: 1.25; }
.pday-m { min-width: 0; display: grid; gap: 2px; } .pday-n { width: fit-content; max-width: 100%; color: inherit; font-size: 18px; font-weight: 640; text-decoration: none; overflow-wrap: anywhere; } .pday-n:hover { text-decoration: underline; text-underline-offset: 4px; } .pday-s { font-size: 16px; color: var(--muted); } .pday-s.late { color: var(--text); font-weight: 600; } .pday-note { display: flex; gap: 8px; color: var(--text); } .pday-note svg { flex: none; width: 18px; height: 18px; margin-top: 3px; }
.pday-a { font-size: 18px; font-weight: 640; white-space: nowrap; } .pday-paper .off .pday-a { color: var(--muted); font-weight: 460; }
.pday-said:not(:empty) { padding: 0 var(--pad) 20px; } .pday-pad { padding: 8px var(--pad); }
.pday-two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 40px clamp(28px, 4vw, 72px); padding: 28px var(--pad) 0; } .pday-g h2 { padding-bottom: 12px; border-bottom: 2px solid var(--text); }
${/* Filed: the moment of this page, on ink from edge to edge. */""}
.pday-ink { --text: #fff; --bg: #0a1826; --muted: #b7c5cf; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 32px; align-items: center; padding: clamp(32px, 7vh, 88px) var(--pad); background: #0a1826; color: #fff; } .pday-ring { display: grid; place-items: center; justify-self: center; width: min(100%, 460px); aspect-ratio: 1; } .pday-ring > * { grid-area: 1 / 1; } .pday-ring > div { display: grid; justify-items: center; gap: 8px; width: 52%; container-type: inline-size; text-align: center; font-size: 18px; color: var(--muted); } .signed-in #view .pday-ring b { font-size: clamp(22px, 17cqi, 44px); line-height: 1.1; letter-spacing: -.04em; font-weight: 730 !important; color: #fff; } .pday-rings { width: 100%; height: 100%; } .pday-rings circle { fill: none; stroke: #7d8f9c; stroke-width: .9; }
.pday-left { padding: 32px var(--pad) 8px; max-width: 900px; } .pday-left li { grid-template-columns: minmax(0, 1fr); } .pday-left li > span { color: var(--muted); }
${/* The day an owner chose. */""}
.pday-set { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 28px clamp(28px, 4vw, 72px); margin: 64px var(--pad) 0; padding-top: 36px; border-top: 1px solid var(--border); scroll-margin-top: calc(var(--top) + 12px); } .pday-days { min-width: 0; margin: 0; padding: 0; border: 0; } .pday-days legend { padding: 0; font-size: clamp(26px, 2.6vw, 42px); line-height: 1.05; font-weight: 720; font-stretch: 108%; letter-spacing: -.04em; text-wrap: balance; } .pday-days > div { display: grid; grid-template-columns: repeat(5, minmax(0, 88px)); gap: 10px; margin-top: 24px; }
.pday-days label { position: relative; display: grid; place-items: center; min-height: 66px; border: 2px solid var(--track, var(--border)); border-radius: 14px; font-size: 19px; font-weight: 640; cursor: pointer; } .pday-days .pday-no { grid-column: 1 / -1; min-height: 52px; font-size: 17px; } .pday-days input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: inherit; } .pday-days label:has(:checked) { background: var(--text); border-color: var(--text); color: var(--bg); } .pday-days label:has(:focus-visible) { outline: 3px solid var(--accent); outline-offset: 3px; } .pday-days label:has(:disabled) { cursor: default; } .pday-days label:has(:disabled):not(:has(:checked)) { opacity: .55; }
.pday-how { display: grid; gap: 22px; align-content: start; } .pday-how > .pday-l { margin: 0 !important; max-width: 46ch; } .pday-f { display: grid; gap: 16px; } .pday-f label { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; min-height: 44px; } .pday-f select { min-height: 48px; padding: 0 14px; border: 2px solid var(--track, var(--border)); border-radius: 12px; background: var(--surface); color: var(--text); font: 600 17px/1 var(--face); } .pday-f .pday-b { flex-wrap: nowrap; cursor: pointer; } .pday-b input { flex: none; width: 24px; height: 24px; margin: 0; accent-color: var(--text); }
.pday-deaf { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0 14px; align-items: center; padding: 16px 18px; border-radius: 14px; background: var(--sunken); } .pday-deaf svg { width: 22px; height: 22px; } .pday-deaf .pday-q { grid-column: 2; margin: 0; } .pday-do { display: flex; align-items: center; gap: 18px; min-height: 50px; } :root:root body .btn.pday-save { min-height: 50px; padding: 0 24px; font-size: 17px; border-radius: 12px; } .pday-ok { font-weight: 600; }
@media (max-width: 900px) { .pday-top, .pday-ink, .pday-two, .pday-set { grid-template-columns: minmax(0, 1fr); } .pday-top { padding-top: 22px; } .pday-top > .pday-t { position: static; } :root body #view .pday h1 { font-size: clamp(33px, 9.6vw, 60px); } :root:root body .pday-go { width: 100%; margin-top: 22px; } .pday-l { margin-top: 14px !important; } .pday-ring { width: min(78vw, 340px); } .pday-ink { padding-block: 26px 34px; } .pday-days > div { grid-template-columns: repeat(5, minmax(0, 1fr)); } .pday-set { margin-top: 48px; } }
@media (max-width: 420px) { .pday li { gap: 4px 12px; } .pday-paper li:has(.pday-c) { grid-template-columns: 32px minmax(0, 1fr) auto; } .pday-n, .pday-a { font-size: 17px; } }
@media (forced-colors: active) { .pday-days label:has(:checked) { forced-color-adjust: none; background: Highlight; color: HighlightText; } .pday-paper, .pday-ink { border: 1px solid; } }
`;
