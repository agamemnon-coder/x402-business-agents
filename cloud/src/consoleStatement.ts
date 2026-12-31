// A supplier's statement of account beside the books (30 Dec 2026; #/invoices/AP-…/statement; GET /v1/statements/{id} in
// ./statement.ts, docs/statement.md): one page that belongs to the document, and to that supplier's own page. Four lists in
// plain words, what only a person can tell, and a question to the supplier to copy. The sentences are written here, the
// question by the engine (src/statement/draft.ts): no model. Nothing here approves, pays, holds or sends.
// Numbers are the supplier's or the books' text: set as text, never markup (invariant 6).
//
// The script goes into the console after ./consoleFinder.ts and uses ./consoleShadow.ts's and ./consoleToday.ts's parts
// (vxw, vxMoney, vxLink, vxWriter, nb, td) and the console's helpers.
import { BY_STATEMENT } from "../../src/lib/statementMark.js";

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/** The one line on the document's page and on the supplier's: loaded with those, so it stands apart. */
export const STATEMENT_LINK_WORDS = {
  en: { h: "Statement of account", go: "See it beside your books", see: "Statement of account: see it beside your books" },
  nl: { h: "Rekeningoverzicht", go: "Leg het naast je boeken", see: "Rekeningoverzicht: leg het naast je boeken" },
} as const;

export const STATEMENT_WORDS = {
  en: {
    h: "Statement from {v}", h0: "Statement of account", back: "The document", lede: "Made on {day}. Purser laid it beside your books.", lede0: "It came in on {day} and prints no day of its own. Purser laid it beside your books.",
    ok: "It matches your books", ok_p: "Purser found nothing to ask {v}.", some1: "One thing to look at", some: "{n} things to look at",
    differs: "The lines do not add up to the statement's own total of {t}. Something is missing or was misread, so read the statement yourself too.", no_total: "The statement prints no total. Nobody can check that every line was read.", unclear: "The statement does not say of every line whether it is open. Its total could not be checked.",
    left1: "One line could not be read and is left out.", left: "{n} lines could not be read and are left out.", loose1: "One payment on it names no invoice. What it paid is not known.", loose: "{n} payments on it name no invoice. What they paid is not known.",
    cur: "The statement prints no currency. Purser took {c}, as on your other invoices from {v}.", acct: "{w}. Do not use the one on this statement. Ask {v} on a number you already had.", acct0: "Whether it names the bank account on file could not be checked now.", newer: "There is a newer statement, of {day}.", newer_go: "Open the newer one",
    missing: "Never came in", missing_p: "On the statement, and not in your invoices.", paid: "Paid, but still open there", paid_p: "You paid these. {v} still counts them as open.", gone: "Different from your books", gone_p: "Not on the statement, or with another amount.", credits: "Credit notes not used yet", credits_p: "Money {v} owes you, as far as the papers show.", ask: "Is this right?", ask_p: "Purser does not decide this. Look at it yourself.", none: "Nothing under {list}.",
    on: "Paid on {day}", after: "Paid on {day}, after the statement was made. Nothing to ask.", not_there: "Not on the statement", used: "Not on the statement: used already, or forgotten", other: "Here it is {amt}", not_here: "Did not come in here", like: "Here you have {no}. Is it the same one?", other_year: "Here you have {no} of {day}. Is it the same one?", refused: "You turned this one down here", paid_there: "{v} calls it paid. Here it is not paid.", unsure: "Here it may have been paid already. Look at the bank first: a second payment would be one too many.", credit: "Credit note",
    mail: "Write to {v}", mail_p: "Purser sends nothing. Use the address you know, not one from the statement.", mail_l: "Question to {v}", copy: "Copy", open: "Open in your mail",
    no_text: "This is a scan", no_text_p: "It holds no text, and Purser does not guess numbers. Lay it beside your books yourself.", not_opened: "The document did not open", not_opened_p: "Nothing was compared. Try again later.", unknown_supplier: "This supplier is not on file", unknown_supplier_p: "Purser compares a statement only with a supplier it knows by its full name. Nothing was compared.",
    mixed_currency: "More than one currency", mixed_currency_p: "Purser does not compare a statement in more than one currency. Nothing was compared.", no_currency: "No currency", no_currency_p: "The statement prints none, and your invoices from {v} do not say which one. Nothing was compared.", not_statement: "This is no statement of account", not_statement_p: "Purser compares only a paper that calls itself one and lists invoices.",
  },
  nl: {
    h: "Rekeningoverzicht van {v}", h0: "Rekeningoverzicht", back: "Het document", lede: "Gemaakt op {day}. Purser legde het naast je boeken.", lede0: "Het kwam binnen op {day} en noemt zelf geen dag. Purser legde het naast je boeken.",
    ok: "Het klopt met je boeken", ok_p: "Purser vond niets om {v} te vragen.", some1: "Eén ding om naar te kijken", some: "{n} dingen om naar te kijken",
    differs: "De regels tellen niet op tot het totaal van {t} dat er zelf op staat. Er ontbreekt iets of er is iets verkeerd gelezen. Lees het overzicht dus zelf ook.", no_total: "Er staat geen totaal op. Niemand kan nagaan of elke regel is gelezen.", unclear: "Er staat niet bij elke regel of die nog open is. Het totaal kon niet worden nagerekend.",
    left1: "Eén regel was niet te lezen en doet niet mee.", left: "{n} regels waren niet te lezen en doen niet mee.", loose1: "Eén betaling noemt geen factuur. Wat ermee is betaald, is niet bekend.", loose: "{n} betalingen noemen geen factuur. Wat ermee is betaald, is niet bekend.",
    cur: "Er staat geen valuta op. Purser nam {c}, zoals op je andere facturen van {v}.", acct: "{w}. Gebruik het nummer op dit overzicht niet. Vraag het {v} op een nummer dat je al had.", acct0: "Of het de bekende bankrekening noemt, kon nu niet worden nagegaan.", newer: "Er is een nieuwer overzicht, van {day}.", newer_go: "Open het nieuwere",
    missing: "Nooit binnengekomen", missing_p: "Staan op het overzicht en niet bij je facturen.", paid: "Betaald, maar daar nog open", paid_p: "Deze heb je betaald. Bij {v} staan ze nog open.", gone: "Anders dan je boeken", gone_p: "Niet op het overzicht, of met een ander bedrag.", credits: "Creditnota's nog niet gebruikt", credits_p: "Geld dat je nog van {v} krijgt, voor zover de papieren het zeggen.", ask: "Klopt dit?", ask_p: "Purser beslist dit niet. Kijk er zelf naar.", none: "Niets onder {list}.",
    on: "Betaald op {day}", after: "Betaald op {day}, nadat het overzicht was gemaakt. Niets te vragen.", not_there: "Niet op het overzicht", used: "Niet op het overzicht: al verrekend, of vergeten", other: "Hier is het {amt}", not_here: "Hier niet binnengekomen", like: "Hier heb je {no}. Is dat dezelfde?", other_year: "Hier heb je {no} van {day}. Is dat dezelfde?", refused: "Deze heb je hier geweigerd", paid_there: "{v} noemt deze betaald. Hier is hij niet betaald.", unsure: "Hier kan hij al betaald zijn. Kijk eerst bij de bank: een tweede betaling is er een te veel.", credit: "Creditnota",
    mail: "Schrijf {v}", mail_p: "Purser verstuurt niets. Gebruik het adres dat je kent, niet een adres van het overzicht.", mail_l: "Vraag aan {v}", copy: "Kopieer", open: "Open in je mail",
    no_text: "Dit is een scan", no_text_p: "Er zit geen tekst in, en Purser raadt geen nummers. Leg het zelf naast je boeken.", not_opened: "Het document ging niet open", not_opened_p: "Er is niets vergeleken. Probeer het later nog eens.", unknown_supplier: "Deze leverancier is niet bekend", unknown_supplier_p: "Purser vergelijkt alleen met een leverancier die het bij de volle naam kent. Er is niets vergeleken.",
    mixed_currency: "Meer dan één valuta", mixed_currency_p: "Purser vergelijkt geen overzicht in meer dan één valuta. Er is niets vergeleken.", no_currency: "Geen valuta", no_currency_p: "Er staat er geen op, en je facturen van {v} zeggen niet welke het is. Er is niets vergeleken.", not_statement: "Dit is geen rekeningoverzicht", not_statement_p: "Purser vergelijkt alleen een papier dat zichzelf zo noemt en facturen opsomt.",
  },
} as const;

export const STATEMENT_JS = String.raw`
${/* --- A supplier's statement of account (30 Dec 2026) ------------------------------------------------------------------ */""}
const STL=` + json(STATEMENT_LINK_WORDS) + String.raw`;
${/** Whether this document is one, as it was filed; whether it has at least the heading and list of one (then a person says what it is); and the way to its page. */ ""}
const isStat=(i)=>i.classified_by===` + json(BY_STATEMENT) + String.raw`;
const maySt=(i)=>/^` + BY_STATEMENT + String.raw`/.test(i.classified_by);
const statLink=(i,k)=>{const a=el('a','btn',STL[NL?'nl':'en'][k]);a.href='#/invoices/'+encodeURIComponent(i.id)+'/statement';return a};
${/** The head of the document's own page: it is no invoice, so no amount "to" anyone. */ ""}
const statHead=(i)=>el('div','dhead',[el('h1','',STL[NL?'nl':'en'].h),el('p','lede',[i.vendor,i.id].filter(Boolean).join(', ')),el('p','',statLink(i,'go'))]);
const STW=` + json(STATEMENT_WORDS) + String.raw`;
async function statementView(id){
  const live=running(),w=(k,v)=>vxw(STW,k,{v:S.supplier||'',...v}),dayOf=(d)=>nb(day(d));title(vxw(STW,'h0'));let S={};
  const back=el('a','back',[ic('arrow-left'),' '+vxw(STW,'back')]);back.href='#/invoices/'+encodeURIComponent(id);
  const [D,who]=await Promise.all([api('/v1/statements/'+encodeURIComponent(id)),me()]);if(!live())return;S=D;
  const page=el('div','sta');view().replaceChildren(back,page);
  const warn=(t,more)=>el('p','sta-w',[ic('triangle-alert'),el('span','',[t,more?' ':null,more||null])]);
  const newer=()=>{const a=el('a','',w('newer_go'));a.href='#/invoices/'+encodeURIComponent(D.newer.id)+'/statement';return warn(w('newer',{day:dayOf(D.newer.as_of)}),a)};
  const acct=D.other_account==='yes'?warn(w('acct',{w:td('w_bank')})):D.other_account==='unknown'?warn(w('acct0')):null,head=(...k)=>el('div','head',el('div','',k.filter(Boolean)));
  if(D.stop){page.append(...[head(el('h1','',w(D.stop)),el('p','lede',w(D.stop+'_p'))),D.newer?newer():null,acct].filter(Boolean));return}
  const m=(c,n)=>nb(vxMoney(c,n)),L=D.lists,c=D.currency;
  ${/* One line: the number, what is to be said of it, and the amount on the right. The number opens what is in the books. */""}
  const row=(x,says)=>el('li','',[el('div','',[el('b','',x.id?vxLink(x.id,x.no||x.id):x.no),el('span','m',[x.kind==='credit'?w('credit'):null,x.date?dayOf(x.date):null].filter(Boolean).join(', ')),says?el('span','sta-s',says):null]),x.cents===null?null:el('span','num',m(x.currency,x.cents))]);
  const item=(x)=>row(x,x.why==='after'?w('after',{day:dayOf(x.paid_on)}):x.paid_on?w('on',{day:dayOf(x.paid_on)}):x.why==='other_amount'?x.booked.cents===null?null:w('other',{amt:m(x.booked.currency||c,x.booked.cents)}):x.why?w(x.kind==='credit'&&x.why==='not_there'?'used':x.why):null);
  const asks=(q)=>row({...q,id:'',kind:''},vxLink(q.id,w(q.why==='looks_like'?'like':q.why,{no:q.other.no,day:q.other.date?dayOf(q.other.date):'?'})));
  const sec=(k,rows)=>rows.length?el('section','sta-l',[el('h2','',w(k)+' ('+rows.length+')'),el('p','m',w(k+'_p')),el('ul','',rows)]):null;
  const all=[['missing',L.missing.map(item)],['paid',L.paid_here.map(item)],['gone',L.not_there.map(item)],['credits',L.credits.map(item)]],q=L.questions.map(asks);
  ${/* What was paid after the statement was made is told, and is nothing to look at. */""}
  const n=all.reduce((s,x)=>s+x[1].length,0)+q.length-L.paid_here.filter((x)=>x.why==='after').length,none=all.filter((x)=>!x[1].length).map((x)=>'“'+w(x[0])+'”'),sure=D.check==='fits'&&!D.left_out;
  ${/* First what makes the rest less sure: the total, the account, a newer one. Then what there is to do. */""}
  const about=[D.left_out?w(D.left_out===1?'left1':'left',{n:D.left_out}):null,D.check==='no_total'||D.check==='unclear'?w(D.check):null,D.loose_payments?w(D.loose_payments===1?'loose1':'loose',{n:D.loose_payments}):null,D.currency_from==='books'?w('cur',{c}):null].filter(Boolean);
  page.append(...[head(el('h1','',w('h')),el('p','lede',D.as_of?w('lede',{day:dayOf(D.as_of)}):w('lede0',{day:dayOf(D.received)}))),D.check==='differs'?warn(w('differs',{t:m(c,D.total.cents)})):null,acct,D.newer?newer():null,
    n||!sure?n?el('p','sta-n',n===1?w('some1'):w('some',{n})):null:el('p','sta-n ok',[ic('circle-check'),w('ok')]),!n&&sure?el('p','',w('ok_p')):null,
    ...all.map((x)=>sec(x[0],x[1])),sec('ask',q),n&&none.length?el('p','m',w('none',{list:none.join(', ')})):null,...about.map((x)=>el('p','m',x)),
    D.draft&&who.kind==='session'&&!who.demo&&vxWriter(who)?letter():null].filter(Boolean));
  ${/* The question is a text and no more: the address is the person's to fill in. */""}
  function letter(){const ta=el('textarea','field');ta.rows=Math.min(18,D.draft.body.split('\n').length+1);ta.value=D.draft.body;ta.lang=D.draft.lang;ta.setAttribute('aria-label',w('mail_l'));
    const cp=btn(w('copy'),'','copy');cp.onclick=async()=>{try{await navigator.clipboard.writeText(ta.value);cp.replaceChildren(ic('circle-check'),t('cs.copied'))}catch(x){ta.focus();ta.select()}};
    const op=el('a','btn',w('open')),to=()=>{op.href='mailto:?subject='+encodeURIComponent(D.draft.subject)+'&body='+encodeURIComponent(ta.value)};to();ta.oninput=to;
    return el('details','sta-m',[el('summary','',w('mail')),el('p','m',w('mail_p')),ta,el('div','acts',[cp,op])])}}
`;

export const STATEMENT_CSS = `
.sta { max-width: 760px; overflow-wrap: anywhere; } .signed-in #view .sta p { margin: 0 0 10px; font-size: 16px; line-height: 1.5; }
.sta-w { display: flex; gap: 10px; padding: 12px 14px; border: 1px solid color-mix(in srgb, var(--warn) 45%, var(--border)); border-radius: 10px; } .sta-w > .ic { flex: none; margin-top: 3px; color: var(--warn); }
.signed-in #view .sta .sta-n { margin: 22px 0 6px; font-size: 1.25rem; font-weight: 600; } .sta-n .ic { margin-right: 8px; color: var(--ok); }
.sta-l { margin: 26px 0; } .signed-in #view .sta-l h2 { margin: 0 0 2px; font-size: 1.1rem; } .sta-l ul { list-style: none; margin: 0; padding: 0; }
.sta-l li { display: flex; justify-content: space-between; gap: 16px; padding: 12px 0; border-top: 1px solid var(--border); font-size: 16px; line-height: 1.45; } .sta-l li > div { min-width: 0; } .sta-l li a { display: inline-block; padding: 2px 0; } .sta-l li .m { margin-left: 10px; font-size: 16px; } .sta-l .sta-s { display: block; } .sta-l .num { white-space: nowrap; }
.sta-m { margin-top: 26px; border-top: 1px solid var(--border); } .signed-in #view .sta-m > summary { display: flex; align-items: center; height: auto; min-height: 52px; color: var(--accent); font-size: 17px; font-weight: 600; cursor: pointer; } .sta-m textarea { width: 100%; font-size: 16px; line-height: 1.5; } .sta-m .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; } .signed-in #view .sta-m .btn { min-height: 44px; }
`;
