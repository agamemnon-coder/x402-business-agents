// Purser Cloud's Finder page (#/finder, 24 Dec 2026; GET /v1/finder in ./finder.ts, docs/finder.md) and its one line on
// Home: what the company's own invoices say about money that leaks and paper that is missing. Each finding is one
// sentence with its invoices one click away; a person says "Right" or "Not this one". The sentences are written here from
// numbers the engine calculated: no model, and no amount from anywhere else. Nothing here approves, pays or holds, and a
// mail to a supplier is only a text to copy or to open in one's own mail program, without an address.
// Supplier names, invoice lines and quotes are supplier-written text: set as text, never markup (invariant 6).
//
// The script goes into the console at __UI__ (cloud/src/console.ts) after ./consoleShadow.ts and ./consoleToday.ts, whose
// shared parts it uses (vxw, vxMoney, vxLink, tdWave, tdN, stampDay), and the console's helpers.

import { PALETTE } from "./consoleLook.js";

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const FINDER_WORDS = {
  en: {
    h: "Finder", home: "Found in your invoices: {s}", home1: "One new find in your invoices", homen: "{n} new finds in your invoices", back: "Home",
    none_h: "Nothing to look at", none: "Purser compared {n} invoices and credit notes and found nothing that costs you money or is missing.", left_h: "You answered everything", left: "Purser compares again with every new invoice.", few: "Purser needs a few months of invoices before it can compare them. There are {n} now.",
    top1: "One thing", topn: "{n} things", worth1: "{n} worth {sum}", worth: "{n} worth {sum}", plain: "{n} to look at", year: "{amt} a year", once: "{amt} once", and: " and ",
    lede: "Purser compared your own invoices.", ask: "Is this right?", rest1: "One more", restn: "{n} more", about: "What is in the amount", about_cut: "Not everything is compared", about_p: "An amount counts as found only after you say it is right.", unsure1: "One only looks like it, and is not in the amount.", unsuren: "{n} only look like it, and are not in the amount.",
    reading: "Purser reads your invoices once: {done} of {of}.", unopened: "{n} documents could not be opened and are left out.", older: "Only the newest are compared: {n} older ones are left out.", cut: "There is too much text to compare every word: something may be missed.", cut_none_h: "Not everything is compared", cut_none: "Your invoices hold too much text to compare. Purser cannot say that there is nothing.",
    g_day: "Has a last day", g_money: "Costs you money", g_paper: "Missing paper",
    confirmed: "Confirmed by you: {sum}.",
    right: "Right", wrong: "Not this one", take: "Take back", said_right: "Right. {what}", said_wrong: "Not this one. {what}", s_right: "Noted as right.", s_wrong: "Noted. It does not come back.", s_open: "Taken back.",
    ev1: "Show the invoice", evn: "Show {n} invoices", mail: "Write a mail", mail_p: "Purser sends nothing. Use the address you know, not one from an invoice.", copy: "Copy", open: "Open in your mail", mail_l: "Mail to {vendor}",
    answered: "Answered", quiet1: "One more is not shown: you turned down two like it from the same supplier.", quietn: "{n} more are not shown: you turned down two like them from the same supplier.", more: "{n} more follow when you answer these.",
    looks: "Looks like: {s}", why: "Not sure, because {why}.",
    price_up: "{vendor} costs {amt} a year more for {what}.", price_up_u: "From {from} to {to} each since {day}, without VAT.", price_up_p: "From {from} to {to} since {day}, without VAT.", indexed: "The invoice calls it an indexation.",
    twice_period: "{vendor} billed {month} twice: {amt} too much.", twice_line: "{vendor} billed the same thing twice: {amt} too much.", twice_two: "{vendor} and {other} both bill you for {what}.", twice_contracts: "{vendor} bills two contracts for {what}.",
    twice_p: "It is {what}, with VAT.", overlap_p: "The cheaper one costs {amt} a year, without VAT.", contracts_p: "One of them costs {amt} a year, without VAT.",
    early_discount: "Pay {vendor} by {by} and {amt} comes off.", early_discount_p: "You then pay {to}, not {from}.",
    credit_unused: "{vendor} gave you a credit note of {amt} that no invoice has taken off.", credit_unused_p: "Ask {vendor} to pay it back, or take it off the next invoice.", credit_promised: "{vendor} promised a credit of {amt} and it did not come.",
    missing: "No invoice from {vendor} for {month}.", missing_q: "No invoice from {vendor} for the period from {month}.", missing_p: "{n} others are here. You need it for the month end and the VAT return.",
    renewal_notice: "{vendor}: cancel by {by}, or it goes on.", renewal_on: "{vendor}: the contract ends or renews on {by}.", quote: "The invoice says: “{q}”",
    rests: "This rests on {n} invoices only.",
    u_words_changed: "the words on the invoice changed too", u_two_contracts: "you may need both", u_two_suppliers: "you may use both on purpose", u_not_filed: "Purser's inbox did not take a paper from this supplier for an invoice, the one of {paper}", ev_paper: "The other paper", u_no_period: "the invoices name no period", u_no_invoice_named: "the credit note names no invoice that is here", u_big_step: "it is a big step for one price", u_maybe_ended: "it may simply have ended", u_irregular_use: "you do not buy it in a steady rhythm",
    m_hello: "Hello,", m_bye: "Kind regards,", m_price_s: "Question about invoice {no}", m_price: "On invoice {no} of {day} the price of \"{what}\" is {to}. Before, on invoice {no0}, it was {from}. Why did it change, and can the old price stay?",
    m_twice_s: "Billed twice: invoices {no0} and {no}", m_twice: "Invoices {no0} and {no} both bill \"{what}\". Please check this and send a credit note of {amt} if it was billed twice.",
    m_credit_s: "Credit note {no}", m_credit: "Your credit note {no} of {day} for {amt} has not been taken off any invoice. Please pay it back, or tell us which invoice you will take it off.",
    m_promised_s: "Credit promised on invoice {no}", m_promised: "On invoice {no} of {day} you promised a credit of {amt}. It has not reached us. Please send it.",
    m_missing_s: "Invoice for {month}", m_missing: "We have no invoice from you for {month}. Please send it, or tell us that none is coming.",
  },
  nl: {
    h: "Vinder", home: "Gevonden in je facturen: {s}", home1: "Eén nieuwe vondst in je facturen", homen: "{n} nieuwe vondsten in je facturen", back: "Start",
    none_h: "Niets om naar te kijken", none: "Purser vergeleek {n} facturen en creditnota's en vond niets dat je geld kost of ontbreekt.", left_h: "Je hebt alles beantwoord", left: "Purser vergelijkt opnieuw bij elke nieuwe factuur.", few: "Purser heeft een paar maanden facturen nodig om te vergelijken. Er zijn er nu {n}.",
    top1: "Eén ding", topn: "{n} dingen", worth1: "{n} van {sum}", worth: "{n}, samen {sum}", plain: "{n} om naar te kijken", year: "{amt} per jaar", once: "{amt} eenmalig", and: " en ",
    lede: "Purser vergeleek je eigen facturen.", ask: "Klopt dit?", rest1: "Nog één", restn: "Nog {n}", about: "Wat er in het bedrag zit", about_cut: "Niet alles is vergeleken", about_p: "Een bedrag telt pas als gevonden als jij zegt dat het klopt.", unsure1: "Eén lijkt er alleen op en zit niet in het bedrag.", unsuren: "{n} lijken er alleen op en zitten niet in het bedrag.",
    reading: "Purser leest je facturen één keer: {done} van {of}.", unopened: "{n} documenten gingen niet open en doen niet mee.", older: "Alleen de nieuwste worden vergeleken: {n} oudere doen niet mee.", cut: "Er is te veel tekst om elk woord te vergelijken: er kan iets gemist zijn.", cut_none_h: "Niet alles is vergeleken", cut_none: "In je facturen staat te veel tekst om te vergelijken. Purser kan niet zeggen dat er niets is.",
    g_day: "Heeft een laatste dag", g_money: "Kost je geld", g_paper: "Ontbreekt",
    confirmed: "Door jou bevestigd: {sum}.",
    right: "Klopt", wrong: "Deze niet", take: "Terugdraaien", said_right: "Klopt. {what}", said_wrong: "Deze niet. {what}", s_right: "Genoteerd: klopt.", s_wrong: "Genoteerd. Het komt niet terug.", s_open: "Teruggedraaid.",
    ev1: "Toon de factuur", evn: "Toon {n} facturen", mail: "Schrijf een mail", mail_p: "Purser verstuurt niets. Gebruik het adres dat je kent, niet een adres van een factuur.", copy: "Kopieer", open: "Open in je mail", mail_l: "Mail aan {vendor}",
    answered: "Beantwoord", quiet1: "Nog één staat hier niet: je wees er twee van die soort van dezelfde leverancier af.", quietn: "Nog {n} staan hier niet: je wees er twee van die soort van dezelfde leverancier af.", more: "Nog {n} volgen als je deze beantwoordt.",
    looks: "Lijkt zo: {s}", why: "Niet zeker, want {why}.",
    price_up: "{vendor} kost {amt} per jaar meer voor {what}.", price_up_u: "Van {from} naar {to} per stuk sinds {day}, zonder btw.", price_up_p: "Van {from} naar {to} sinds {day}, zonder btw.", indexed: "De factuur noemt het een indexering.",
    twice_period: "{vendor} rekende {month} twee keer: {amt} te veel.", twice_line: "{vendor} rekende hetzelfde twee keer: {amt} te veel.", twice_two: "{vendor} en {other} rekenen allebei {what}.", twice_contracts: "{vendor} rekent twee contracten voor {what}.",
    twice_p: "Het gaat om {what}, met btw.", overlap_p: "De goedkoopste kost {amt} per jaar, zonder btw.", contracts_p: "Eén ervan kost {amt} per jaar, zonder btw.",
    early_discount: "Betaal {vendor} uiterlijk {by} en er gaat {amt} af.", early_discount_p: "Je betaalt dan {to} in plaats van {from}.",
    credit_unused: "{vendor} gaf je een creditnota van {amt} die op geen factuur is afgetrokken.", credit_unused_p: "Vraag {vendor} het terug te betalen, of trek het af van de volgende factuur.", credit_promised: "{vendor} beloofde {amt} terug en dat kwam niet.",
    missing: "Geen factuur van {vendor} voor {month}.", missing_q: "Geen factuur van {vendor} voor de periode vanaf {month}.", missing_p: "Er zijn er {n} andere. Je hebt hem nodig voor de maandafsluiting en de btw-aangifte.",
    renewal_notice: "{vendor}: zeg op uiterlijk {by}, anders loopt het door.", renewal_on: "{vendor}: het contract eindigt of verlengt op {by}.", quote: "De factuur zegt: “{q}”",
    rests: "Dit rust op maar {n} facturen.",
    u_words_changed: "de woorden op de factuur veranderden ook", u_two_contracts: "misschien heb je ze allebei nodig", u_two_suppliers: "misschien gebruik je ze bewust allebei", u_not_filed: "de inbox van Purser zag een papier van deze leverancier niet voor een factuur aan, dat van {paper}", ev_paper: "Het andere papier", u_no_period: "de facturen noemen geen periode", u_no_invoice_named: "de creditnota noemt geen factuur die hier is", u_big_step: "het is een grote stap voor één prijs", u_maybe_ended: "misschien is het gewoon gestopt", u_irregular_use: "je koopt het niet in een vast ritme",
    m_hello: "Hallo,", m_bye: "Met vriendelijke groet,", m_price_s: "Vraag over factuur {no}", m_price: "Op factuur {no} van {day} is de prijs van \"{what}\" {to}. Eerder, op factuur {no0}, was dat {from}. Waarom is de prijs veranderd, en kan de oude prijs blijven?",
    m_twice_s: "Twee keer gefactureerd: {no0} en {no}", m_twice: "Op de facturen {no0} en {no} staat allebei \"{what}\". Wil je dit nakijken en een creditnota van {amt} sturen als het twee keer is gefactureerd?",
    m_credit_s: "Creditnota {no}", m_credit: "Jullie creditnota {no} van {day} voor {amt} is nog op geen factuur afgetrokken. Wil je het bedrag terugbetalen, of zeggen van welke factuur jullie het aftrekken?",
    m_promised_s: "Beloofd tegoed op factuur {no}", m_promised: "Op factuur {no} van {day} beloofden jullie {amt} terug. Dat hebben wij niet ontvangen. Wil je de creditnota sturen?",
    m_missing_s: "Factuur voor {month}", m_missing: "Wij hebben geen factuur van jullie voor {month}. Wil je die sturen, of laten weten dat er geen komt?",
  },
} as const;

export const FINDER_JS = String.raw`
${/* --- The Finder (24 Dec 2026) ---------------------------------------------------------------------------------------- */""}
${/* The page's name, apart from its words: the search window needs only this one, and stands in the portal's first script. */""}
const FIN_H=` + json({ en: FINDER_WORDS.en.h, nl: FINDER_WORDS.nl.h }) + String.raw`,finName=()=>FIN_H[L.lang]||FIN_H.en;
const FIW=` + json(FINDER_WORDS) + String.raw`;
const fiw=(k,v)=>vxw(FIW,k,v);
const fiDay=(d)=>nb(stampDay(Date.parse(d+'T12:00:00Z'))),fiMonth=(m)=>new Intl.DateTimeFormat(NL?'nl-NL':'en-GB',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(m+'-15T12:00:00Z'));
${/** Whole euros for a heading; to the cent everywhere else. */ ""}
const fiRound=(c,n)=>nb(vxMoney(c,Math.round(n/100)*100).replace(/[.,]00$/,''));
const fiSum=(M,f)=>(M||[]).flatMap((x)=>[x.year?fiw('year',{amt:f(x.currency,x.year)}):null,x.once?fiw('once',{amt:f(x.currency,x.once)}):null]).filter(Boolean).join(fiw('and'));
${/** "Three things worth EUR 412 a year": only what is certain is in the amount. */ ""}
const fiTop=(D)=>{const n=D.items.length+(D.more||0),s=fiSum(D.money.open,fiRound),w=n===1?fiw('top1'):fiw('topn',{n:tdN(n)});return s?fiw(n===1?'worth1':'worth',{n:w,sum:s}):fiw('plain',{n:w})};
${/** What a finding says: one sentence, and the lines under it. Every amount is the engine's. */ ""}
function fiSay(f){
  const d=f.detail||{},m=(n)=>nb(vxMoney(f.currency,n)),v={vendor:f.vendor,other:f.other||'',what:f.what||'',amt:f.cents===null?'':m(f.cents),from:d.from===undefined?'':m(d.from),to:d.to===undefined?'':m(d.to),by:f.by?fiDay(f.by):'',day:d.since?fiDay(d.since):'',month:d.month?fiMonth(d.month):'',n:d.seen||0,paper:f.paper?fiDay(f.paper.date):''};
  let k=f.kind,p=[];
  if(k==='price_up'){p=[fiw(d.unit?'price_up_u':'price_up_p',v),d.indexed?fiw('indexed'):null]}
  else if(k==='twice'){k=f.other?'twice_two':d.variant==='overlap'?'twice_contracts':d.variant==='period'&&d.month?'twice_period':'twice_line';p=[fiw(f.other?'overlap_p':d.variant==='overlap'?'contracts_p':'twice_p',v)]}
  else if(k==='early_discount')p=[fiw('early_discount_p',v)];
  else if(k==='credit'){k=d.variant==='promised'?'credit_promised':'credit_unused';p=[d.variant==='promised'?fiw('quote',{q:d.quote}):fiw('credit_unused_p',v)]}
  else if(k==='missing'){k=d.step>1?'missing_q':k;p=[fiw('missing_p',v)]}
  else if(k==='renewal'){k=d.notice&&d.notice===f.by?'renewal_notice':'renewal_on';p=[fiw('quote',{q:d.quote})]}
  if(f.rests_on<3)p.push(fiw('rests',{n:f.rests_on}));
  const u=f.unsure||[];if(u.length)p.push(fiw('why',{why:u.map((x)=>fiw('u_'+x,v)).join(fiw('and'))}));
  const s=fiw(k,v);return{s:u.length?fiw('looks',{s}):s,p:p.filter(Boolean)}}
${/** A mail for a person to send: a text, its subject, and no address. null: there is nothing to ask a supplier. */ ""}
function fiMail(f,company){
  const d=f.detail||{},E=f.invoices,a=E[0]||{},z=E[E.length-1]||a,no=(e)=>e.no||(e.date?fiDay(e.date):''),m=(n)=>vxMoney(f.currency,n);
  const x=f.kind==='price_up'?['m_price',{no:no(z),no0:no(a),day:z.date?fiDay(z.date):'',what:f.what,from:m(d.from),to:m(d.to)}]
    :f.kind==='twice'&&!f.other&&d.variant!=='overlap'?['m_twice',{no0:no(a),no:no(z),what:f.what,amt:m(f.cents)}]
    :f.kind==='credit'?[d.variant==='promised'?'m_promised':'m_credit',{no:no(a),day:a.date?fiDay(a.date):'',amt:m(f.cents)}]
    :f.kind==='missing'?['m_missing',{month:fiMonth(d.month)}]:null;
  return x?{subject:fiw(x[0]+'_s',x[1]),body:[fiw('m_hello'),'',fiw(x[0],d.variant!=='unused'&&f.kind!=='price_up'&&d.variant!=='promised'||(f.kind==='price_up'?z:a).no?x[1]:{...x[1],no:''}).replace(/  +/g,' '),'',fiw('m_bye'),company].join('\n')}:null}
const fiQuiet=(label)=>{const b=el('button','fi-no',label);b.type='button';return b};
const fiFold=(label,kids)=>el('details','fi-more',[el('summary','',label),el('div','fi-in',kids)]);
const fiEvidence=(f)=>fiFold(f.invoices.length===1?fiw('ev1'):fiw('evn',{n:f.invoices.length}),[el('ul','fi-ev',f.invoices.map((e)=>el('li','',[el('span','',[vxLink(e.id,e.no||e.id),el('span','m',fiDay(e.date)+(e.words?' · '+e.words:''))]),e.cents===null?null:el('span','amt',vxMoney(f.currency,e.cents))])).concat(f.paper?el('li','',el('span','',[vxLink(f.paper.id,fiw('ev_paper')),el('span','m',fiDay(f.paper.date))])):[]))]);
function fiMailBox(f,company){const M=fiMail(f,company);if(!M)return null;
  const ta=el('textarea','field');ta.rows=9;ta.value=M.body;ta.setAttribute('aria-label',fiw('mail_l',{vendor:f.vendor}));
  const cp=btn(fiw('copy'),'','copy');cp.onclick=async()=>{try{await navigator.clipboard.writeText(ta.value);cp.replaceChildren(ic('circle-check'),t('cs.copied'))}catch(x){ta.focus();ta.select()}};
  const op=el('a','btn',fiw('open')),to=()=>{op.href='mailto:?subject='+encodeURIComponent(M.subject)+'&body='+encodeURIComponent(ta.value)};to();ta.oninput=to;
  return fiFold(fiw('mail'),[el('p','m',fiw('mail_p')),ta,el('div','acts',[cp,op])])}
${/** The engine's answer once every document is read: some at a time, told as it goes; null when the page was left or there is no engine. */ ""}
async function fiLoad(live,told){
  for(let i=0,last=-1;i<400;i++){const D=await api('/v1/finder',i?{bg:true}:undefined);if(!live())return null;if(!D.on)return D;
    const r=D.reading,at=r.done+r.unopened;if(at>=r.of||at===last)return D;last=at;if(told)told(r)}
  return null}
async function finderView(){
  const live=running();title(fiw('h'));
  const back=el('a','back',[ic('arrow-left'),' '+fiw('back')]);back.href='#/overview';
  const state=el('p','lede');state.setAttribute('role','status');
  const [D,who]=await Promise.all([fiLoad(live,(r)=>{state.textContent=fiw('reading',r);if(!state.isConnected)view().replaceChildren(back,el('div','head',[el('div','',[el('h1','',fiw('h')),state])]))}),me()]);
  if(!live()||!D)return;
  const page=el('div','fi');view().replaceChildren(...[back,inSandbox(who)?note(inLang(['This looks at test invoices, so the amounts are made up.','Dit kijkt naar testfacturen. De bedragen zijn dus verzonnen.']),'info'):null,page].filter(Boolean));
  const may=who.kind==='session'&&!who.demo&&vxWriter(who),company=who.tenant?who.tenant.name:'';
  ${/* One finding at a time, on a sheet, with one question; the others wait behind a closed line. What was just answered is */""}
  ${/* told above the sheet, with a way back. */""}
  let pick=null,last=null;
  const DAYS=['early_discount','renewal'],group=(f)=>DAYS.includes(f.kind)?'g_day':f.kind==='missing'?'g_paper':'g_money',order=['g_day','g_money','g_paper'];
  const said=el('div','fi-said');said.setAttribute('role','status');
  const toSheet=()=>{const h=page.querySelector('.fi-s')||page.querySelector('h1');if(h){h.tabIndex=-1;h.focus({preventScroll:true});h.scrollIntoView({block:'nearest'})}};
  const send=async(f,answer,b)=>{b.disabled=true;
    try{const N=await api('/v1/finder/answers',{method:'POST',body:{id:f.id,answer}});if(!live())return;
      last=answer==='open'?null:{f,answer};pick=answer==='open'?f.id:null;draw(N);
      const back=last&&fiQuiet(fiw('take'));if(back){back.onclick=()=>send(f,'open',back);back.setAttribute('aria-label',fiw('take')+': '+fiSay({...f,unsure:[]}).s)}
      said.replaceChildren(el('span','',fiw('s_'+answer)),back||'');toSheet()}
    catch(e){if(e instanceof Expired)return;b.disabled=false;said.replaceChildren(note(e.message,'bad'));said.scrollIntoView({block:'center'})}};
  const sheet=(f)=>{const s=fiSay(f),h=el('h2','fi-s',s.s),c=el('section','td-sheet fi-now',[tdWave(),el('p','td-l',fiw(group(f))),h,s.p.length?el('p','td-y',s.p.join(' ')):null]);c.dataset.f=f.id;
    if(may){const y=el('button','td-go',fiw('right')),n=fiQuiet(fiw('wrong'));y.type='button';y.onclick=()=>send(f,'right',y);n.onclick=()=>send(f,'wrong',n);for(const b of [y,n])b.setAttribute('aria-label',b.textContent+': '+s.s);
      c.append(el('p','fi-ask',fiw('ask')),el('div','fi-do',[y,n]))}
    c.append(el('div','fi-links',[fiEvidence(f),may?fiMailBox(f,company):null]));return c};
  const other=(f)=>{const b=el('button','fi-pick',[fiSay(f).s,ic('chevron-right')]);b.type='button';b.dataset.f=f.id;b.onclick=()=>{pick=f.id;last=null;said.replaceChildren();draw(NOW);toSheet()};return el('li','',b)};
  const done=(f,answer)=>{const s=fiSay({...f,unsure:[]}).s,r=el('li','fi-done',el('p','',fiw('said_'+answer,{what:s})));r.dataset.f=f.id;
    if(may){const b=fiQuiet(fiw('take'));b.onclick=()=>send(f,'open',b);b.setAttribute('aria-label',fiw('take')+': '+s);r.append(b)}return r};
  const line=(id,label,kids)=>{const d=el('details','td-fold',[el('summary','',label),el('div','fi-in',kids)]);d.id=id;return d};
  let NOW=D;
  function draw(D){NOW=D;
    const R=D.reading,items=[...D.items].sort((a,b)=>order.indexOf(group(a))-order.indexOf(group(b))),cur=items.find((f)=>f.id===pick)||items[0],rest=items.filter((f)=>f!==cur),unsure=items.filter((f)=>f.unsure.length).length;
    const nothing=!cur&&!D.answered.length,sum=fiSum(D.money.confirmed,vxMoney),out=[];
    out.push(el('div','head',[el('div','',[el('h1','',cur?fiTop(D):fiw(nothing?(R.cut?'cut_none_h':'none_h'):'left_h')),
      el('p','lede',[cur?fiw('lede'):!nothing?fiw('left'):fiw(R.cut?'cut_none':R.of<12?'few':'none',{n:R.of}),sum?' '+fiw('confirmed',{sum}):''].join(''))])]),said);
    if(cur)out.push(sheet(cur));
    const folds=[],left=!!(R.unopened||R.older||(R.cut&&!nothing));
    if(rest.length)folds.push(line('fi-rest',rest.length+(D.more||0)===1?fiw('rest1'):fiw('restn',{n:tdN(rest.length+(D.more||0)).toLowerCase()}).replace(/^./,(x)=>x.toUpperCase()),[el('ul','fi-list',rest.map(other)),D.more?el('p','',fiw('more',{n:D.more})):null]));
    if(D.answered.length)folds.push(line('fi-answered',fiw('answered')+' ('+D.answered.length+')',el('ul','fi-list',D.answered.map((f)=>done(f,f.answer)))));
    const about=[cur?fiw('about_p'):null,unsure?unsure===1?fiw('unsure1'):fiw('unsuren',{n:tdN(unsure)}):null,D.quiet?D.quiet===1?fiw('quiet1'):fiw('quietn',{n:D.quiet}):null,
      R.unopened?fiw('unopened',{n:R.unopened}):null,R.older?fiw('older',{n:R.older}):null,R.cut&&!nothing?fiw('cut'):null].filter(Boolean);
    if(about.length)folds.push(line('fi-about',fiw(left?'about_cut':'about'),about.map((x)=>el('p','',x))));
    if(folds.length)out.push(el('div','td-folds',folds));
    page.replaceChildren(...out)}
  if(!D.on){page.replaceChildren(el('div','head',el('div','',[el('h1','',fiw('none_h')),el('p','lede',fiw('few',{n:0}))])));return}
  draw(D);fiSaw(D)}
${/** Which findings this browser has shown on the page: what is new is told once, and never again as if it were. */ ""}
const fiKey=()=>'purser.finder.'+((S&&S.slug)||'');
const fiSeen=()=>{try{return JSON.parse(localStorage.getItem(fiKey())||'[]')}catch(x){return[]}};
const fiSaw=(D)=>{try{localStorage.setItem(fiKey(),JSON.stringify(D.items.map((f)=>f.id).slice(0,200)))}catch(x){}};
${/** Home's one line, and only when there is something this browser has not shown yet. The page is always in the search (Ctrl K). */ ""}
function finderLine(box){const live=running();askLine(box);
  engineStatus().then(async(on)=>{if(!on||!live())return;const D=await fiLoad(live);if(!D||!D.on||!live())return;
    const seen=fiSeen(),fresh=D.items.filter((f)=>!(Array.isArray(seen)&&seen.includes(f.id))),n=fresh.length+(fresh.length?D.more||0:0);if(!n)return;
    const top=fiTop(D),a=el('a','td-fold fi-line',[fresh.length===D.items.length?fiw('home',{s:top.charAt(0).toLowerCase()+top.slice(1)}):n===1?fiw('home1'):fiw('homen',{n:tdN(n)}),ic('chevron-right')]);
    a.id='td-finder';a.href='#/finder';box.append(a);box.hidden=false}).catch(()=>{})}
`;

export const FINDER_CSS = `
.fi { max-width: 860px; } .fi p { margin: 0; }
.signed-in #view .fi-s { font-size: 1.5rem; line-height: 1.3; font-weight: 600; } .fi-s:focus, .fi h1:focus { outline: 0; }
${/* The sheet is white paper by night too (as Home's own), so what lies on it keeps the day's inks. */ ""}
.fi-now { overflow-wrap: anywhere; ${Object.entries(PALETTE.light).filter(([k]) => k !== "warn").map(([k, v]) => `--${k}: ${v};`).join(" ")} --accent-ink: ${PALETTE.light.accent}; color-scheme: light; } .fi-now .fi-s { max-width: 23em; } .fi-now .td-wave { inset: 26px 0 auto auto; width: 50%; height: auto; opacity: .5; } .fi-now .td-l + .fi-s { margin-top: 14px; }
.fi-ask { font-size: 17px; font-weight: 600; } .fi-now > .fi-ask { margin-top: 26px; }
.fi-do { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 22px; width: 100%; margin-top: 12px; } .fi-do .td-go { margin: 0; border: 0; cursor: pointer; font-family: inherit; }
.fi-no { min-height: 44px; padding: 0; border: 0; background: none; color: var(--accent); font: inherit; font-size: 16px; font-weight: 600; white-space: nowrap; cursor: pointer; } .fi-no:hover { text-decoration: underline; text-underline-offset: 4px; }
.fi-links { display: flex; flex-wrap: wrap; gap: 0 24px; width: 100%; margin-top: 16px; } .fi-links > [open] { flex: 1 0 100%; }
.fi-more > summary { display: inline-flex; align-items: center; min-height: 44px; cursor: pointer; color: var(--accent); font-size: 16px; font-weight: 600; list-style: none; } .fi-more > summary::-webkit-details-marker { display: none; } .fi-more > summary:hover { text-decoration: underline; text-underline-offset: 3px; }
.signed-in #view .fi .fi-more > summary { min-height: 44px; height: auto; }
.fi-list, .fi-ev { list-style: none; margin: 0; padding: 0; } .fi-list > li + li { border-top: 1px solid var(--border); }
.fi-pick { display: flex; align-items: center; justify-content: space-between; gap: 16px; width: 100%; min-height: 52px; padding: 12px 0; border: 0; background: none; color: inherit; font: inherit; font-size: 16px; line-height: 1.45; text-align: left; cursor: pointer; overflow-wrap: anywhere; } .fi-pick:hover { text-decoration: underline; text-underline-offset: 4px; }
.fi-pick svg, .fi-line svg { flex: none; width: 18px; height: 18px; color: var(--muted); }
.fi-done { display: flex; align-items: center; justify-content: space-between; gap: 20px; padding: 8px 0; font-size: 16px; line-height: 1.45; overflow-wrap: anywhere; }
.fi-ev li { display: flex; justify-content: space-between; gap: 16px; padding: 10px 0; border-top: 1px solid var(--border); font-size: 16px; } .fi-ev li > span:first-child { min-width: 0; } .fi-ev .m { display: block; font-size: 16px; } .fi-ev .amt { white-space: nowrap; }
.fi-in textarea { width: 100%; margin: 10px 0; font-size: 16px; line-height: 1.5; } .fi-in .acts { display: flex; flex-wrap: wrap; gap: 8px; } .signed-in #view .fi .acts .btn { min-height: 44px; }
.fi .td-fold .fi-in { padding-bottom: 18px; font-size: 16px; line-height: 1.5; } .fi-in > p + p { margin-top: 8px; }
.fi-said { display: flex; align-items: center; gap: 18px; min-height: 44px; margin-bottom: 8px; font-size: 16px; } .fi-said:empty { display: none; }
.fi-line { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 60px; padding: 8px 0; color: inherit; font-size: 17px; font-weight: 600; line-height: 1.4; text-decoration: none; } .fi-line:hover { text-decoration: underline; text-underline-offset: 4px; }
@media (max-width: 640px) { .fi-now .td-wave { display: none; } .fi-do .td-go { flex: 1 0 100%; } }
`;
