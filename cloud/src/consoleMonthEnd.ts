// The month-end clerk's page (#/month-end, 1 January 2027; GET and POST /v1/month-end* in ./monthEnd.ts, docs/month-end.md), and Home's two
// lines: what came in last night, and that the month before can be closed. Made for a bookkeeper on the third working day of the month: what
// is missing, what is odd and what the VAT will be, each line with its papers and one press; beside it, on paper, the VAT and the package.
//
// Every amount, and what a press books, is the engine's. What the Controller agent said stands between quotation marks under its name, and a
// supplier's name is text, never markup (invariant 6). The script goes into the console at __UI__ (cloud/src/console.ts), beside ./consoleFinder.ts.
import { ACCOUNT_NAMES_NL } from "../../src/ledger/accounts.js";
import { PALETTE } from "./consoleLook.js";

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
/** Lines on the page before the rest waits behind one. */
const SHOWN = 5;
/** Papers under a line before the rest waits behind one. */
const PAPERS = 3;

export const MONTH_END_WORDS = {
  en: {
    h: "Before you close {m}", ok_h: "{m} is ready", ok: "Nothing is open. The package is for your accountant.", n1: "One thing to look at.", nn: "{n} things to look at.", early: "You can look already. Bills of {m} may still come in until about {d}.", closed: "This month is closed. What you book now lands in the first month that is open.", reading: "Purser is still reading the papers. A bill that is missing may not be listed yet.",
    off: "This company has no books in Purser yet.", before: "The month before", after: "The month after", rest1: "One more", rest: "{n} more", done: "Answered ({n})", more: "and {n} more", and: " and ",
    vat_back: "Pay back {amt} of VAT to the tax office", vat_back_p: "The bill of {vendor} was not paid a year after its last day, {due}. This VAT goes back in the return over {since}; if that one is sent already, correct it.", vat_later: "Once you pay the bill you may claim it again.", again_paid: "Paid on {day}: from then on you may claim {amt} again.", again_credit: "Credit note {no} of {day} takes {amt} off.", again_down: "Turned down on {day}: {amt} comes back then, with the bill.",
    mv_double: "{vendor}, {no} counts twice in {month}: {amt}", mv_double_p: "Purser once took it back in {into} and not in {month}: {month} has it once too often ({vat} in 5b), {into} once too little. One press puts both right.", mv_held: "{vendor}, {no} is on hold, and {month} still has it: {amt}", mv_held_p: "Purser once took it back in {into} and not in {month}: {month} has it too ({vat} in 5b), {into} once too little. One press takes it out of both.", mv_closed: "{vendor}, {no} is in {month} once too often: {amt}", mv_closed_p: "{month} is closed, so it comes off in {into}. In {month} 5b has {vat} too much.",
    mv_again: "{vendor}, {no} came twice, and {month} is right again", mv_again_p: "It was taken out as a copy, and stood in the books again. Now {month} has {amt} of cost less, and {vat} less in 5b.", mv_date: "{vendor}, {no} moved from {month} to {into}: {amt}", mv_date_p: "Its date was corrected, and {vat} of VAT moved along.", mv_correction: "{vendor}, {no}: the VAT correction of {vat} is gone", mv_correction_p: "The bill itself was corrected or left the books, so the correction somebody approved was taken back.", mv_sent: "If a return over one of them is sent already, correct it.", b_moved: "Put both months right", leave_moved: "I have seen it",
    credit_unclear: "Credit note {no} of {vendor} could be for {n} bills", credit_unclear_p: "Its number fits each of these. Write the right one on the credit note. Until then it takes no VAT off any.", unread: "Something booked here cannot be read any more", unread_p: "What it put in the books stands. Take it back, and book it again if it is still right.", b_vat_back: "Book it",
    no_bill: "No bill from {vendor} for {month}", no_bill_p: "It usually costs {amt} without VAT. Booked as still to come, it counts in {month} and goes back by itself on the first of the next month.", no_bill_q: "What it costs differs too much to book it. Ask them for it.", maybe: "Perhaps the contract ended.", b_no_bill: "Book {amt} as still to come",
    supplier1: "1 bill waits for its supplier: {amt}, not in the books", supplier: "{n} bills wait for their supplier: {amt}, not in the books", supplier_p: "Nobody accepted these suppliers yet. Accept one on its bill, and the bill is booked.", supplier_y: "Was it delivered before the new year? Tick it, and it is owed on 31 December, without its VAT. Once you accept the supplier, the bill takes its place.", b_supplier0: "Tick what was delivered", b_supplier1: "Book 1 as owed", b_supplier: "Book {n} as owed", owed1: "1 bill is booked as owed on 31 December: {amt}", owed: "{n} bills are booked as owed on 31 December: {amt}", owed_m: "{n} booked as owed: {amt}.", out1: "1 stays out of the books: {amt}", out: "{n} stay out of the books: {amt}", b_none: "Take all of it back",
    held1: "1 bill waits for a person: {amt}, not in the books", held: "{n} bills wait for a person: {amt}, not in the books", held_p: "Each says on its own page why.",
    no_vat_code: "{amt} of VAT is in no box of the return", no_vat_code_p: "No VAT code is set, mostly because one line holds two rates. Choose it on the bill.",
    credit: "Credit note {no} of {vendor} is not in the books: {amt}", credit_p: "Checked with the supplier? Accept it on its page, and it is booked.",
    owed_back: "{vendor} owes you {amt}", owed_back_p: "There is no bill left to set this credit against. Ask for it back, or wait for the next bill.",
    paid_open: "{vendor}, {amt}: paid, but still open in the books", paid_open_p: "Purser knows of no payment for it. Say on the bill how it was paid.",
    no_vat_id: "{vendor}: VAT reverse-charged, but no VAT number that fits", no_vat_id_p: "Ask for the number, or book the bill otherwise. Without it the reverse charge does not hold.",
    twice: "{vendor} billed {amt} twice", twice_p: "The same amount, a few days apart. Is it one delivery?", twice_both_p: "The same amount, and numbers that look alike. Is it one bill?", twice_number: "{vendor} used the number {no} twice", twice_number_p: "Is it one bill?", amount: "{vendor} billed {amt}, usually about {usual}", amount_p: "Far more than its earlier bills. Is that right?", vat: "{vendor}: the VAT is {posted}, and {expected} by its rate", vat_p: "You may claim what the bill says. If the bill is wrong, ask for a new one.",
    said: "The Controller says:", leave: "It is right", leave_vat_back: "I do this myself", leave_no_bill: "None is coming", leave_owed_back: "I know", leave_paid_open: "I know", look: "Open the bill", looks: "Open the bills", take: "Take back", s_book: "Booked.", s_leave: "Left as it is.", s_open: "Taken back.", by: "{who}, {day}", st_done: "Booked", st_left: "Left as it is",
    what: "What is booked", debit: "Debit", credit_c: "Credit", on: "On {day}", back_on: "and back on {day}", lands: "lands in {m}",
    v_h: "VAT, {q}", v_to: "up to {d}", v_in: "To claim back (5b)", v_out: "To pay (5a)", v_get: "You get back", v_pay: "You pay", v_after: "Book the {back} on this page and it is {amt}.", v_note: "From the bills in Purser. Sales you keep elsewhere are not in it, and this is no return.", v_wait: "{amt} more waits for suppliers you have not accepted.", v_foreign: "{amt} is VAT of another country, and not in this return.",
    p_h: "For your accountant", p: "The balance sheet, profit and loss, VAT, journal and this list, in one file.", p_b: "Download {m}", p_open: "{n} still open: the list says so.", files: "Files for your bookkeeping package", goes: "What you book here is in this file and in the journals, not in the file of bills for your package.", year: "Not in the year yet: a bill that comes in January for a delivery in December, and a bill that a check holds. Tell your accountant about those.", sent: "Is the return sent? Have its months closed. Until then a later correction still changes them.",
    ask: "Let the Controller look too", asking: "The Controller is looking. This can take three minutes.", asked: "The Controller looked at {n} bills on {day}.", asked_code: "Checked by Purser's own rules.", who: "Somebody who does the books answers these.",
    acc: {} as Record<string, string>,
  },
  nl: {
    h: "Voor je {m} afsluit", ok_h: "{m} is klaar", ok: "Er staat niets open. Het pakket is voor je accountant.", n1: "Eén ding om naar te kijken.", nn: "{n} dingen om naar te kijken.", early: "Je kunt al kijken. Facturen van {m} kunnen nog binnenkomen tot ongeveer {d}.", closed: "Deze maand is afgesloten. Wat je nu boekt, komt in de eerste maand die open is.", reading: "Purser leest de stukken nog. Een factuur die ontbreekt staat er misschien nog niet bij.",
    off: "Dit bedrijf heeft nog geen boeken in Purser.", before: "De maand ervoor", after: "De maand erna", rest1: "Nog één", rest: "Nog {n}", done: "Beantwoord ({n})", more: "en nog {n}", and: " en ",
    vat_back: "Betaal {amt} btw terug aan de Belastingdienst", vat_back_p: "De factuur van {vendor} was een jaar na de laatste betaaldag, {due}, niet betaald. Deze btw gaat terug in de aangifte over {since}; is die al verstuurd, verbeter hem dan.", vat_later: "Betaal je de factuur later, dan mag je hem weer aftrekken.", again_paid: "Betaald op {day}: vanaf dan mag je {amt} weer aftrekken.", again_credit: "Creditnota {no} van {day} haalt er {amt} af.", again_down: "Afgewezen op {day}: dan komt {amt} terug, met de factuur.",
    mv_double: "{vendor}, {no} telt dubbel in {month}: {amt}", mv_double_p: "Purser haalde hem ooit weg in {into} en niet in {month}: {month} telt hem één keer te veel ({vat} in 5b), {into} één keer te weinig. Met één druk kloppen ze allebei.", mv_held: "{vendor}, {no} wacht op een mens, en {month} telt hem nog: {amt}", mv_held_p: "Purser haalde hem ooit weg in {into} en niet in {month}: {month} telt hem nog mee ({vat} in 5b), {into} één keer te weinig. Met één druk is hij uit allebei.", mv_closed: "{vendor}, {no} staat één keer te veel in {month}: {amt}", mv_closed_p: "{month} is afgesloten, dus het gaat er in {into} af. In {month} staat in 5b {vat} te veel.",
    mv_again: "{vendor}, {no} kwam dubbel, en {month} klopt weer", mv_again_p: "Hij was eruit gehaald als dubbel, en stond toch weer in de boeken. Nu staat in {month} {amt} minder kosten, en {vat} minder in 5b.", mv_date: "{vendor}, {no} ging van {month} naar {into}: {amt}", mv_date_p: "De datum is verbeterd, en {vat} btw ging mee.", mv_correction: "{vendor}, {no}: de btw-correctie van {vat} is weg", mv_correction_p: "De factuur zelf is verbeterd of ging uit de boeken, dus de correctie die iemand goedkeurde is teruggedraaid.", mv_sent: "Is een aangifte daarover al verstuurd, verbeter die dan.", b_moved: "Zet beide maanden goed", leave_moved: "Gezien",
    credit_unclear: "Creditnota {no} van {vendor} kan bij {n} facturen horen", credit_unclear_p: "Het nummer past bij elk van deze. Zet het goede op de creditnota. Tot dan gaat er bij geen van alle btw af.", unread: "Iets wat hier is geboekt is niet meer te lezen", unread_p: "Wat het in de boeken zette staat er nog. Draai het terug, en boek het opnieuw als het nog klopt.", b_vat_back: "Boeken",
    no_bill: "Geen factuur van {vendor} voor {month}", no_bill_p: "Die kost meestal {amt} zonder btw. Geboekt als nog te ontvangen telt hij mee in {month}, en op de eerste van de volgende maand gaat hij er vanzelf weer af.", no_bill_q: "Het bedrag verschilt te veel om het te boeken. Vraag hem op.", maybe: "Misschien is het contract gestopt.", b_no_bill: "Boek {amt} als nog te ontvangen",
    supplier1: "1 factuur wacht op de leverancier: {amt}, niet in de boeken", supplier: "{n} facturen wachten op hun leverancier: {amt}, niet in de boeken", supplier_p: "Niemand heeft deze leveranciers nog geaccepteerd. Doe dat bij de factuur, dan wordt hij geboekt.", supplier_y: "Is het geleverd vóór het nieuwe jaar? Vink het aan, dan staat het op 31 december als schuld, zonder de btw. Accepteer je de leverancier, dan komt de factuur ervoor in de plaats.", b_supplier0: "Vink aan wat is geleverd", b_supplier1: "Boek er 1 als schuld", b_supplier: "Boek er {n} als schuld", owed1: "1 factuur staat op 31 december als schuld: {amt}", owed: "{n} facturen staan op 31 december als schuld: {amt}", owed_m: "Als schuld geboekt: {n}, samen {amt}.", out1: "1 blijft buiten de boeken: {amt}", out: "{n} blijven buiten de boeken: {amt}", b_none: "Draai alles terug",
    held1: "1 factuur wacht op een mens: {amt}, niet in de boeken", held: "{n} facturen wachten op een mens: {amt}, niet in de boeken", held_p: "Waarom staat bij elke factuur.",
    no_vat_code: "{amt} btw staat in geen enkele rubriek van de aangifte", no_vat_code_p: "Er is geen btw-code gekozen, meestal omdat er twee tarieven op één regel staan. Kies hem bij de factuur.",
    credit: "Creditnota {no} van {vendor} staat niet in de boeken: {amt}", credit_p: "Nagevraagd bij de leverancier? Accepteer hem op zijn pagina, dan wordt hij geboekt.",
    owed_back: "Je krijgt nog {amt} van {vendor}", owed_back_p: "Er is geen factuur meer om dit tegoed van af te halen. Vraag het terug, of wacht op de volgende factuur.",
    paid_open: "{vendor}, {amt}: betaald, maar nog open in de boeken", paid_open_p: "Purser kent er geen betaling van. Zeg bij de factuur hoe hij is betaald.",
    no_vat_id: "{vendor}: btw verlegd, maar geen btw-nummer dat past", no_vat_id_p: "Vraag het nummer, of boek de factuur anders. Zonder nummer klopt het verleggen niet.",
    twice: "{vendor} stuurde twee keer {amt}", twice_p: "Hetzelfde bedrag, een paar dagen na elkaar. Is het één levering?", twice_both_p: "Hetzelfde bedrag, en nummers die op elkaar lijken. Is het één factuur?", twice_number: "{vendor} gebruikte het nummer {no} twee keer", twice_number_p: "Is het één factuur?", amount: "{vendor} stuurde {amt}, meestal rond {usual}", amount_p: "Veel meer dan de facturen ervoor. Klopt dat?", vat: "{vendor}: de btw is {posted}, en volgens het tarief {expected}", vat_p: "Je mag aftrekken wat op de factuur staat. Klopt de factuur niet, vraag dan een nieuwe.",
    said: "De Controller zegt:", leave: "Dit klopt", leave_vat_back: "Dat doe ik zelf", leave_no_bill: "Er komt er geen", leave_owed_back: "Dat weet ik", leave_paid_open: "Dat weet ik", look: "Open de factuur", looks: "Open de facturen", take: "Terugdraaien", s_book: "Geboekt.", s_leave: "Zo gelaten.", s_open: "Teruggedraaid.", by: "{who}, {day}", st_done: "Geboekt", st_left: "Zo gelaten",
    what: "Wat er wordt geboekt", debit: "Debet", credit_c: "Credit", on: "Op {day}", back_on: "en terug op {day}", lands: "komt in {m}",
    v_h: "Btw, {q}", v_to: "tot en met {d}", v_in: "Terug te vragen (5b)", v_out: "Te betalen (5a)", v_get: "Je krijgt terug", v_pay: "Je betaalt", v_after: "Boek je de {back} op deze pagina, dan wordt dat {amt}.", v_note: "Uit de facturen in Purser. Verkopen die je ergens anders bijhoudt staan er niet in, en dit is geen aangifte.", v_wait: "Nog {amt} wacht op leveranciers die je niet hebt geaccepteerd.", v_foreign: "{amt} is btw van een ander land, en hoort niet in deze aangifte.",
    p_h: "Voor je accountant", p: "De balans, winst en verlies, btw, het journaal en deze lijst, in één bestand.", p_b: "Download {m}", p_open: "Nog {n} open: dat staat in de lijst.", files: "Bestanden voor je boekhoudpakket", goes: "Wat je hier boekt staat in dit bestand en in de journaalposten, niet in het facturenbestand voor je pakket.", year: "Nog niet in het jaar: een factuur die in januari komt voor iets uit december, en een factuur die een controle tegenhoudt. Meld die bij je accountant.", sent: "Is de aangifte verstuurd? Laat die maanden dan afsluiten. Tot dan verandert een latere correctie ze nog.",
    ask: "Laat de Controller ook kijken", asking: "De Controller kijkt. Dat kan drie minuten duren.", asked: "De Controller keek op {day} naar {n} facturen.", asked_code: "Nagekeken met de eigen regels van Purser.", who: "Wie de boeken doet, beantwoordt dit.",
    acc: ACCOUNT_NAMES_NL as Record<string, string>,
  },
} as const;

/** The page's name for the search window, and Home's words: apart from the page's own, which only the page loads. */
export const MONTH_END_NAME = { en: "Month end", nl: "Maandafsluiting" } as const;
export const NIGHT_WORDS = {
  en: { h: "Last night: ", read1: "1 read", read: "{n} read", ready: "{n} ready", out: "{n} worked out for you", close: "Before you close {m}: ", c1: "one thing", cn: "{n} things" },
  nl: { h: "Vannacht: ", read1: "1 gelezen", read: "{n} gelezen", ready: "{n} klaar", out: "{n} voor je uitgezocht", close: "Voor je {m} afsluit: ", c1: "één ding", cn: "{n} dingen" },
} as const;

export const MONTH_END_JS = String.raw`
${/* --- The month's end (1 January 2027) -------------------------------------------------------------------------------- */""}
const MEW=` + json(MONTH_END_WORDS) + String.raw`;
const NGW=` + json(NIGHT_WORDS) + String.raw`;
const meName=()=>NL?` + json(MONTH_END_NAME.nl) + String.raw`:` + json(MONTH_END_NAME.en) + String.raw`;
const meFill=(s,v)=>{for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const mew=(k,v)=>meFill(MEW[NL?'nl':'en'][k],v);
const ngw=(k,v)=>meFill(NGW[NL?'nl':'en'][k],v);
const meMonth=(m,year)=>nb(new Intl.DateTimeFormat(NL?'nl-NL':'en-GB',{month:'long',...(year?{year:'numeric'}:{}),timeZone:'UTC'}).format(new Date(m+'-15T12:00:00Z')));
const meDay=(d)=>nb(new Intl.DateTimeFormat(NL?'nl-NL':'en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(d.slice(0,10)+'T12:00:00Z')));
const meNext=(m,n)=>{const d=new Date(m+'-15T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+n);return d.toISOString().slice(0,7)};
const meSum=(s)=>Object.entries(s||{}).sort().map(([c,n])=>nb(mc(c,n))).join(mew('and'));
const meUp=(s)=>s.charAt(0).toUpperCase()+s.slice(1);
${/** What came back since of VAT that was paid back: with a payment or a credit note. */""}
const meAgain=(l)=>((l.facts||{}).again||[]).map((a)=>mew('again_'+a.why,{day:meDay(a.date),no:a.no,amt:nb(mc('EUR',a.cents))})).join(' ');
${/** A line in words: what it says, and why. */""}
function meSay(l,month){const f=l.facts||{},amt=meSum(l.sums),p=l.papers[0]||{},eur=(n)=>nb(mc((p.currency)||'EUR',n)),v={amt,vendor:l.vendor||p.vendor||'',n:l.n,no:p.no||p.id||'',month:f.month?meMonth(f.month):'',due:f.due?meDay(f.due):'',since:f.since?meMonth(f.since.slice(0,7),true):'',usual:f.usual===undefined?'':eur(f.usual),posted:f.posted===undefined?'':eur(f.posted),expected:f.expected===undefined?'':eur(f.expected)};
  if(l.kind==='no_bill')return [mew('no_bill',v),[mew(l.booking||amt?'no_bill_p':'no_bill_q',v),f.maybe?mew('maybe'):''].filter(Boolean).join(' ')];
  if(l.kind==='supplier'){const b=l.booked.length,out=l.n-b,own={n:b,amt:meSum(l.booked_sums)},rest={n:out,amt};
    if(b&&(l.state==='done'||!out))return [mew(b===1?'owed1':'owed',own),out?mew(out===1?'out1':'out',rest):''];
    return [mew(out===1?'supplier1':'supplier',rest),[b?mew('owed_m',own):'',mew(l.pick?'supplier_y':'supplier_p')].filter(Boolean).join(' ')]}
  if(l.kind==='vat_back')return [mew('vat_back',v),[mew('vat_back_p',v),meAgain(l)||mew('vat_later')].join(' ')];
  if(l.kind==='held')return [mew(l.n===1?'held1':'held',v),mew('held_p')];
  if(l.kind==='moved'){const y=(m)=>meMonth(m,true),w={...v,month:y(f.month),into:y(f.into),vat:nb(mc('EUR',f.vat||0))};w.amt=w.amt||w.vat;return [mew('mv_'+f.how,w),meUp(mew('mv_'+f.how+'_p',w))+(f.how==='correction'?'':' '+mew('mv_sent'))]}
  if(l.kind==='credit_unclear')return [mew('credit_unclear',{...v,n:l.n-1}),mew('credit_unclear_p')];
  const k=l.kind==='odd'?f.what:l.kind,x=k==='twice'&&f.alike!=='amount'?k+'_'+f.alike:k;return [mew(x==='twice_both'?k:x,v),mew(x+'_p',v)]}
const mePaper=(p)=>{const a=el('a','',[p.vendor,p.no].filter(Boolean).join(', ')||p.id);a.href='#/invoices/'+encodeURIComponent(p.id);return [el('span','me-p',[a,p.date?el('span','m',meDay(p.date)):null]),el('span','me-a num',p.cents===null||!p.currency?'':nb(mc(p.currency,p.cents)))]};
const meFold=(label,kids)=>el('details','me-fold',[el('summary','',[label,ic('chevron-down')]),el('div','',kids)]);
${/** What a press books, as a bookkeeper reads it. */""}
function meBooking(b,cur0){const acc=MEW[NL?'nl':'en'].acc,num=(n)=>el('td','r num',n?nb(mc(cur0,n)):'');
  return meFold(mew('what'),[el('table','me-book',[el('thead','',el('tr','',[el('th','',[mew('on',{day:meDay(b.date)}),b.back_on?' '+mew('back_on',{day:meDay(b.back_on)}):'',b.posts_in!==b.date.slice(0,7)?', '+mew('lands',{m:meMonth(b.posts_in)}):'']),el('th','r',mew('debit')),el('th','r',mew('credit_c'))])),
    el('tbody','',b.lines.map((x)=>el('tr','',[el('td','',[el('span','num',x.account),' ',acc[x.account]||x.name]),num(x.debit),num(x.credit)])))])])}
async function monthEndView(q){
  const live=running();title(meName());
  const asked=q&&q.get&&/^\d{4}-\d{2}$/.test(q.get('m')||'')?q.get('m'):null;
  const [D0,who]=await Promise.all([api('/v1/month-end'+(asked?'?month='+asked:'')).catch((e)=>{if(e&&e.status===409)return null;throw e}),me()]);if(!live())return;
  if(!D0){location.hash='#/month-end';return}
  const page=el('div','me');view().replaceChildren(page);
  if(!D0.on){page.append(el('h1','',meName()),el('p','me-l',mew('off')));return}
  const may=who.kind==='session'&&!who.demo&&['books','admin'].some((s)=>(who.scopes||[]).includes(s)),said=el('div','me-said');said.setAttribute('role','status');
  let D=D0,ticks=new Map(),openRest=false;
  const again=async(body,path)=>{const N=await api('/v1/month-end/'+path,{method:'POST',body});if(live()){D=N;draw()}return N};
  ${/* One press. What is booked is what the engine works out then; a line that changed in the meantime is refused, and read again. */""}
  const send=async(l,answer,b,ids)=>{b.disabled=true;b.setAttribute('aria-busy','true');
    try{await again({month:D.month,id:l.id,about:l.about,answer,...(ids?{invoices:ids}:{})},'answers');if(!live())return;
      const back=answer==='open'?null:btn(mew('take'),'me-take');if(back){const now=D.lines.find((x)=>x.id===l.id)||l;back.onclick=()=>send(now,'open',back)}
      said.replaceChildren(el('span','',mew('s_'+answer)),back||'');const h=page.querySelector('.me-list h2')||page.querySelector('h1');h.tabIndex=-1;h.focus({preventScroll:true})}
    catch(e){if(e instanceof Expired||!live())return;b.disabled=false;b.removeAttribute('aria-busy');
      if(e.code==='changed'||e.status===404)try{D=await api('/v1/month-end?month='+D.month);if(live())draw()}catch(x){}
      said.replaceChildren(note(e.message,'bad'));said.scrollIntoView({block:'center'})}};
  function line(l){const [s,why]=meSay(l,D.month),h=el('h2','',s),acts=[],cur0=(l.papers[0]&&l.papers[0].currency)||'EUR',tick=ticks.get(l.id)||new Set(l.booked);
    const way=(label)=>{const a=el('a','me-way',[label,ic('arrow-right')]);a.href=(l.n===1||['odd','credit_unclear'].includes(l.kind))&&l.papers[0]?'#/invoices/'+encodeURIComponent(l.papers[0].id):'#/invoices?f=held';return a};
    let go=null;
    if(may&&l.pick){go=btn('','primary me-go');const show=()=>{const n=tick.size;go.textContent=mew(n?n===1?'b_supplier1':'b_supplier':l.booked.length?'b_none':'b_supplier0',{n});go.disabled=!n&&!l.booked.length};show();go.onclick=()=>tick.size?send(l,'book',go,[...tick]):send(l,'leave',go);tick.show=show;acts.push(go)}
    else if(may&&l.booking){go=btn(mew('b_'+l.kind,{amt:meSum(l.sums)}),'primary me-go');go.onclick=()=>send(l,'book',go);acts.push(go)}
    if(!l.booking&&!l.pick&&(l.n===1||['supplier','held','odd','credit_unclear'].includes(l.kind)))acts.push(way(mew(l.n===1||l.kind==='odd'||l.kind==='credit_unclear'?'look':'looks')));
    if(may&&l.kind==='unread'){const b=btn(mew('take'),'me-no');b.onclick=()=>send(l,'open',b);acts.push(b)}
    if(may&&!l.pick&&!['supplier','held','credit','no_vat_code','credit_unclear','unread'].includes(l.kind)){const w=mew(['vat_back','moved','no_bill','owed_back','paid_open'].includes(l.kind)?'leave_'+l.kind:'leave'),b=btn(w,'me-no');b.onclick=()=>send(l,'leave',b);b.setAttribute('aria-label',w+': '+s);acts.push(b)}
    const row=(p)=>{const box=may&&l.pick?el('input',''):null;if(box){box.type='checkbox';box.checked=tick.has(p.id);box.setAttribute('aria-label',[p.vendor,p.no].join(', '));box.onchange=()=>{if(box.checked)tick.add(p.id);else tick.delete(p.id);ticks.set(l.id,tick);tick.show()}}
      const li=el('li',l.pick?'me-tick':'',[l.pick?box?el('label','me-c',box):el('span','me-c',l.booked.includes(p.id)?ic('circle-check'):null):null,...mePaper(p)]);return li};
    const most=l.pick?l.papers.length:` + String(PAPERS) + String.raw`,rest=l.papers.slice(most),out=el('li','me-line',[h,el('p','me-l',why),l.said?el('blockquote','me-q',[el('b','',mew('said')),' ',l.said]):null,el('ul','me-papers',l.papers.slice(0,most).map(row)),rest.length||l.more?meFold(mew('more',{n:rest.length+l.more}),el('ul','me-papers',rest.map(row))):null,
      l.booking?meBooking(l.booking,Object.keys(l.sums)[0]||cur0):null,acts.length?el('div','me-do',acts):null]);out.dataset.line=l.kind;return out}
  const was=(l)=>{const say=meSay(l,D.month),s=say[0],extra=l.kind==='vat_back'?meAgain(l):l.kind==='supplier'&&l.booked.length?say[1]:'',b=may?btn(mew('take'),'me-take'):null;if(b){b.onclick=()=>send(l,'open',b);b.setAttribute('aria-label',mew('take')+': '+s)}
    return el('li','me-was',[ic('circle-check'),el('span','me-p',[s,el('span','m',mew(l.state==='done'?'st_done':'st_left')+(l.answered?'. '+mew('by',{who:l.answered.by,day:meDay(l.answered.at)}):'')),extra?el('span','m',extra):null]),b])};
  ${/* The VAT and the package, on paper: white by night too. */""}
  function paper(open){const v=D.vat,y=Number(D.month.slice(0,4)),qn=Number(String(v.quarter).slice(5)),net=v.owed_5a_cents-v.input_5b_cents,back=D.lines.reduce((n,l)=>n+(l.kind==='vat_back'&&l.state==='open'&&(l.facts.since||'')>=v.from?(l.sums.EUR||0)-(l.facts.again||[]).reduce((m,a)=>m+(a.date<=v.up_to?a.cents:0),0):0),0),eur=(n)=>nb(mc('EUR',n)),row=(k,n,c)=>el('div',c||'',[el('dt','',k),el('dd','num',eur(n))]);
    const q1=meMonth(y+'-'+String(qn*3-2).padStart(2,'0')),q3=meMonth(y+'-'+String(qn*3).padStart(2,'0'));
    const get=btn(mew('p_b',{m:meMonth(D.month)}),'me-get','download');get.onclick=async()=>{get.disabled=true;try{await download('/v1/month-end/'+D.month+'/package?lang='+(NL?'nl':'en'),'purser-'+D.month+'.zip')}catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}get.disabled=false};
    const files=el('a','me-way',[mew('files'),ic('arrow-right')]);files.href='#/books/files';
    return el('aside','me-paper',[el('h2','',mew('v_h',{q:q1+(NL?' tot en met ':' to ')+q3})),el('p','me-to',mew('v_to',{d:meDay(v.up_to)})),el('dl','',[row(mew('v_out'),v.owed_5a_cents),row(mew('v_in'),v.input_5b_cents),row(mew(net>0?'v_pay':'v_get'),Math.abs(net),'tot')]),
      back?el('p','',mew('v_after',{back:eur(back),amt:eur(Math.abs(net+back))})):null,v.waiting_cents?el('p','',mew('v_wait',{amt:eur(v.waiting_cents)})):null,v.foreign_vat&&v.foreign_vat.vat_cents?el('p','',mew('v_foreign',{amt:eur(v.foreign_vat.vat_cents)})):null,el('p','',mew('v_note')),D.closed?null:el('p','me-sent',mew('sent')),
      el('h2','me-ph',mew('p_h')),el('p','',mew('p')+(open?' '+mew('p_open',{n:open}):'')),D.month.slice(5)==='12'?el('p','me-year',mew('year')):null,el('p','me-goes',mew('goes')),get,files])}
  function draw(){const L=D.lines.filter((l)=>l.state==='open'),past=D.lines.filter((l)=>l.state!=='open'),m=meMonth(D.month),today=new Date().toISOString().slice(0,10);
    const step=(n,label,icon)=>{const to=meNext(D.month,n),a=el('a','me-step',ic(icon));a.href='#/month-end?m='+to;a.setAttribute('aria-label',label+': '+meMonth(to,true));return a};
    const nav=el('nav','me-nav',[step(-1,mew('before'),'arrow-left'),el('span','',meMonth(D.month,true)),meNext(D.month,1)<today.slice(0,7)?step(1,mew('after'),'arrow-right'):null]);nav.setAttribute('aria-label',meName());
    const h1=el('h1','',L.length?mew('h',{m}):mew('ok_h',{m:meUp(m)}));
    const notes=[L.length?mew(L.length===1?'n1':'nn',{n:L.length}):mew('ok'),D.ready_from>today?mew('early',{m,d:meDay(D.ready_from)}):'',D.closed?mew('closed'):'',D.read?'':mew('reading'),L.length&&!may&&!who.demo?mew('who'):''].filter(Boolean).join(' ');
    const list=L.length?el('ol','me-list',L.slice(0,` + String(SHOWN) + String.raw`).map(line)):null,rest=L.slice(` + String(SHOWN) + String.raw`);
    const more=rest.length?meFold(mew(rest.length===1?'rest1':'rest',{n:rest.length}),el('ol','me-list',rest.map(line))):null;if(more){more.classList.add('me-rest');more.open=openRest;more.ontoggle=()=>{openRest=more.open}}
    const see=el('div','me-ctl',el('p','',D.looked&&D.looked.by==='model'?mew('asked',{n:D.looked.invoices,day:meDay(D.looked.at)}):mew('asked_code')));
    if(may&&who.ai!==false&&!(D.looked&&D.looked.by==='model')){const b=btn(mew('ask'),'me-no');b.onclick=async()=>{b.disabled=true;said.replaceChildren(el('p','',mew('asking')));try{await again({month:D.month},'look');said.replaceChildren()}catch(e){if(!(e instanceof Expired)){b.disabled=false;said.replaceChildren(note(e.message,'bad'))}}};see.append(b)}
    page.replaceChildren(el('header','me-top',[nav,h1,el('p','me-l',notes)]),said,el('div','me-two',[el('div','me-main',[list,more,past.length?meFold(mew('done',{n:past.length}),el('ul','me-past',past.map(was))):null,see]),paper(L.length)]))}
  draw()}
${/** Home's lines: last night, and the month that can be closed. Nothing came in and nothing is open: no line. */""}
function nightLine(box){const live=running();
  engineStatus().then(async(on)=>{const N=on&&live()&&await api('/v1/night');if(!N||!live())return;
    const add=(id,href,text)=>{const a=el('a','td-fold fi-line',[text,ic('chevron-right')]);a.id=id;a.href=href;box.prepend(a);box.hidden=false};
    if(N.month_end)add('td-month','#/month-end?m='+N.month_end.month,ngw('close',{m:meMonth(N.month_end.month)})+(N.month_end.open===1?ngw('c1'):ngw('cn',{n:N.month_end.open})));
    const parts=[N.read?ngw(N.read===1?'read1':'read',{n:N.read}):null,N.read?ngw('ready',{n:N.ready}):null,N.worked_out?ngw('out',{n:N.worked_out}):null].filter(Boolean);
    if(parts.length)add('td-night',N.read?'#/invoices':'#/month-end',ngw('h')+parts.join(', ')+'.')}).catch(()=>{})}
`;

const PAPER = Object.entries(PALETTE.light).filter(([k]) => k !== "warn").map(([k, v]) => `--${k}: ${v};`).join(" ");
export const MONTH_END_CSS = `
.me { max-width: 1180px; font-size: 17px; line-height: 1.5; } .me :is(p, ul, ol, h1, h2, dl, dd, blockquote) { margin: 0; } .me :is(ul, ol) { padding: 0; list-style: none; } .me [tabindex="-1"]:focus { outline: 0; }
.me-nav { display: flex; align-items: center; gap: 6px; margin-left: -12px; font-weight: 600; } .me-step { display: grid; place-items: center; width: 44px; height: 44px; color: inherit; } .me-step svg { width: 18px; height: 18px; }
:root body #view .me h1 { margin-top: 10px; font-size: clamp(34px, 4.6vw, 64px); line-height: 1.03; font-weight: 720 !important; letter-spacing: -.04em; text-wrap: balance; overflow-wrap: anywhere; } .me-top > .me-l { margin-top: 14px; font-size: 18px; max-width: 46em; } .me-l { color: var(--muted); text-wrap: pretty; }
.me-said { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 18px; margin-top: 18px; min-height: 44px; font-weight: 600; } .me-said:empty { min-height: 18px; margin: 0; }
.me-two { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 380px); gap: 40px clamp(32px, 5vw, 80px); align-items: start; margin-top: 22px; } .me-main { min-width: 0; }
.me-line { padding: 30px 0 32px; border-top: 1px solid var(--border); } .me-main > .me-list > .me-line:first-child { border-top: 2px solid var(--text); }
.signed-in #view .me .me-line h2 { font-size: clamp(20px, 1.9vw, 25px); line-height: 1.25; font-weight: 680 !important; letter-spacing: -.02em; text-wrap: balance; overflow-wrap: anywhere; } .me-line > .me-l { margin-top: 8px; max-width: 42em; }
.me-q { margin-top: 12px !important; padding-left: 14px; border-left: 3px solid var(--border); overflow-wrap: anywhere; }
.me-papers { margin-top: 14px !important; } .me-papers li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 18px; align-items: baseline; padding: 9px 0; } .me-papers li + li { border-top: 1px solid var(--border); } .me-papers .me-tick { grid-template-columns: 34px minmax(0, 1fr) auto; }
.me-p { display: flex; flex-wrap: wrap; gap: 0 12px; min-width: 0; overflow-wrap: anywhere; } .me-p a { color: inherit; font-weight: 560; text-decoration-color: var(--muted); text-underline-offset: 4px; } .me .m { color: var(--muted); font-size: 16px; } .me-a { white-space: nowrap; }
.me-c { display: grid; place-items: center; width: 44px; height: 44px; margin: -11px 0 -11px -10px; align-self: start; cursor: pointer; } span.me-c { cursor: auto; color: var(--ok); } .me-c input { width: 24px !important; height: 24px !important; border-radius: 6px !important; } .me-c svg { width: 20px; height: 20px; }
.me-fold > summary { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; list-style: none; cursor: pointer; font-weight: 600; } .me-fold > summary::-webkit-details-marker { display: none; } .me-fold > summary .ic svg { width: 17px; height: 17px; transition: transform .2s; } .me-fold[open] > summary .ic svg { transform: rotate(180deg); } .signed-in #view .me .me-fold > summary { min-height: 44px; height: auto; font-size: 16px; } .signed-in #view .me-main > .me-fold > summary { display: flex; justify-content: space-between; min-height: 60px; border-top: 1px solid var(--border); font-size: 17px; }
.me-book { width: 100%; border-collapse: collapse; font-size: 16px; } .signed-in #view .me .me-book th { padding: 4px 0 8px; background: none; font-size: 16px; letter-spacing: 0; text-align: left; font-weight: 560; color: var(--muted); } .signed-in #view .me .me-book td { padding: 8px 0; font-size: 16px; border-top: 1px solid var(--border); vertical-align: top; } .signed-in #view .me .me-book .r { padding-left: 14px; text-align: right; white-space: nowrap; }
.me-paper :is(.me-year, .me-goes) { margin-top: 10px; } .me-do { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 24px; margin-top: 16px; } :root:root body .me-go { min-height: 50px; padding: 0 22px; font-size: 17px; font-weight: 640; } :root:root body :is(.me-no, .me-take) { min-height: 44px; padding: 0; border: 0 !important; border-radius: 0; background: none !important; box-shadow: none !important; color: var(--text); font-size: 17px; font-weight: 560; text-decoration: underline; text-decoration-color: var(--muted); text-underline-offset: 5px; }
.me-way { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; color: var(--text); font-weight: 600; text-decoration: none; } .me-way:hover { text-decoration: underline; text-underline-offset: 5px; } .me-way svg { width: 17px; height: 17px; }
.me-was { display: grid; grid-template-columns: 20px minmax(0, 1fr) auto; gap: 4px 14px; align-items: center; padding: 10px 0; } .me-was + .me-was { border-top: 1px solid var(--border); } .me-was > .ic { color: var(--ok); } .me-was .ic svg { width: 19px; height: 19px; } .me-was .m { flex-basis: 100%; }
.me-ctl { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 24px; padding-top: 14px; border-top: 1px solid var(--border); color: var(--muted); font-size: 16px; }
.me-paper { ${PAPER} --accent-ink: ${PALETTE.light.accent}; position: sticky; top: calc(var(--top) + 20px); padding: 30px clamp(20px, 2.2vw, 32px) 26px; background: #fff; color: var(--text); color-scheme: light; border-radius: 6px; box-shadow: 0 0 0 1px rgba(11, 28, 44, .12), 0 30px 50px -26px rgba(11, 28, 44, .35); }
.signed-in #view .me .me-paper h2 { font-size: 22px; line-height: 1.2; font-weight: 700 !important; letter-spacing: -.025em; } .me-paper p { margin-top: 12px; color: var(--muted); font-size: 16px; line-height: 1.45; } .me-paper .me-to { margin-top: 2px; } .me-paper dl { margin-top: 16px; border-top: 2px solid var(--text); } .me-paper dl > div { display: flex; justify-content: space-between; gap: 14px; padding: 10px 0; border-bottom: 1px solid var(--border); } .me-paper dd { white-space: nowrap; } .me-paper .tot { font-weight: 700; font-size: 19px; }
.me-paper .me-ph { margin-top: 30px !important; } :root:root body .me-get { display: flex; width: 100%; min-height: 54px; margin-top: 16px; justify-content: center; border: 0; border-radius: 12px; background: var(--text); color: #fff; font-size: 17px; font-weight: 640; }
@media (max-width: 940px) { .me-two { grid-template-columns: minmax(0, 1fr); } .me-paper { position: static; } :root body #view .me h1 { font-size: clamp(33px, 9.4vw, 56px); } .me-line { padding: 24px 0 26px; } :root:root body .me-go { width: 100%; } }
@media (max-width: 420px) { .me-papers li { gap: 2px 12px; } .me-book .r { padding-left: 8px; } }
@media (forced-colors: active) { .me-paper { border: 1px solid; } }
`;
