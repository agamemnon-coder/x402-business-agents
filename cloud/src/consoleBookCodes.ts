// Purser Cloud's pages for the company's own bookkeeping codes (during-pilot item 1, 22 Dec 2026; ./bookRoutes.ts,
// docs/book-codes.md). #/books/codes: the bills that need a code first, then the company's own accounts, VAT codes and
// cost centres, each beside the one of Purser's it stands for, brought as a CSV or typed. On a bill's own page: how it is
// booked, "Change booking" for whoever does the books, and every booking before it. Nothing here takes an amount or a
// payee, and nothing approves or pays. Names, reasons and invoice numbers are set as text, never markup.
//
// The script goes into the console at __UI__ (cloud/src/console.ts) after ./consoleSuppliers.ts; it uses the shared parts
// of ./consoleShadow.ts (vxw, vxLink, vxMoney) and the console's helpers: el, ic, btn, fld, note, head, title, view, api, day,
// riseIn, me, engineStatus, Expired, NL, L.

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const BOOK_CODES_WORDS = {
  en: {
    h: "Accounts and codes", lede: "Your own ledger accounts, VAT codes and cost centres. Purser uses them in every file it makes for your bookkeeping.", back: "Books",
    need_h: "Needs a code", need_zero: "No bill is in the books yet.", need_none: "No bill needs a code. {n} are ready for your bookkeeping.", need_lede: "These bills are not in the files yet.",
    need_vat: "a line has no VAT code", need_sum: "its lines are not its total", need_your_vat: "no VAT code of yours for {c}", need_your_account: "no account of yours for {c}", need_more: "The first {n} of {t} are shown.",
    own_h: "Your codes", account: "Accounts", vat: "VAT codes", cost_centre: "Cost centres", journal: "Only for the journals",
    ours: "In Purser", theirs: "Your code", on_list: "{n} on your list", none_list: "No list yet. Files use Purser's own codes until you add one.", save: "Save codes", saved: "Saved. {n} linked.",
    last: "Last changed on {at}.", read_only: "An owner, the accountant or the AP clerk changes these.",
    imp_h: "Bring your list", imp_lede: "A CSV from your bookkeeping package, with the columns code and name.",
    imp_kind: "What is in it", imp_file: "Your list (CSV)", imp_go: "Import list", imp_done: "{added} added, {renamed} renamed. {codes} on your list.", imp_big: "At most 200 KB.",
    b_h: "Booked as", b_h_not: "Not in the books yet", b_not: "It is booked once its checks pass, or once you say it is paid.", b_go: "Change booking", b_acct: "Account", b_vat: "VAT", b_cc: "Cost centre", b_why: "Why", b_why_ph: "Lunch with a customer",
    b_none: "No code yet", b_net: "{net} and {vat} VAT", b_novat: "{net}, no VAT", b_save: "Save booking", b_stop: "Cancel", b_line: "Line {n}",
    b_closed: "{m} is closed, so the change is posted in {p}.", b_only: "The amounts and the supplier stay as they are.",
    b_parts: "{a} at 9% and {b} at 21%.", b_rest: "Worked out from the VAT: {a} at {r}% and {b} without VAT. Check it against the bill; a few cents can differ.",
    b_dutch: "This bill charges Dutch VAT", b_from: "The supplier's VAT id is foreign ({c}). VAT of another country is not in your Dutch return.", b_unknown: "No VAT id was read on this bill, so Purser does not know which country's VAT this is.",
    b_hand: "If this bill does charge Dutch VAT, book it by hand in your bookkeeping package.",
    b_again: "Start again from the bill", gone: "someone who no longer has access here", erased: "an erased person",
    b_done: "Booking changed.", b_was: "How it was booked before", b_by: "{by}, {at}: {why}", b_list: "Your accounts and codes",
    left_1: "1 bill needs a code and is not in the files.", left: "{n} bills need a code and are not in the files.", codes_link: "Accounts and codes", ubl: "Download as UBL", ubl_s: "For your bookkeeping package, with the supplier's PDF inside. Purser does not remember that you took this one.",
  },
  nl: {
    h: "Rekeningen en codes", lede: "Je eigen grootboekrekeningen, btw-codes en kostenplaatsen. Purser gebruikt ze in elk bestand voor je boekhouding.", back: "Boeken",
    need_h: "Code nodig", need_zero: "Er staat nog geen factuur in de boeken.", need_none: "Geen factuur mist een code. {n} zijn klaar voor je boekhouding.", need_lede: "Deze facturen staan nog niet in de bestanden.",
    need_vat: "een regel heeft geen btw-code", need_sum: "de regels zijn samen niet het totaal", need_your_vat: "geen btw-code van jou voor {c}", need_your_account: "geen rekening van jou voor {c}", need_more: "De eerste {n} van {t} staan hier.",
    own_h: "Jouw codes", account: "Rekeningen", vat: "Btw-codes", cost_centre: "Kostenplaatsen", journal: "Alleen voor het memoriaal",
    ours: "In Purser", theirs: "Jouw code", on_list: "{n} op je lijst", none_list: "Nog geen lijst. De bestanden gebruiken de codes van Purser tot je er een toevoegt.", save: "Codes opslaan", saved: "Opgeslagen. {n} gekoppeld.",
    last: "Laatst gewijzigd op {at}.", read_only: "Een eigenaar, de accountant of de administratie wijzigt deze.",
    imp_h: "Breng je lijst mee", imp_lede: "Een CSV uit je boekhoudpakket, met de kolommen nummer en omschrijving.",
    imp_kind: "Wat erin staat", imp_file: "Je lijst (CSV)", imp_go: "Lijst importeren", imp_done: "{added} toegevoegd, {renamed} hernoemd. {codes} op je lijst.", imp_big: "Hoogstens 200 KB.",
    b_h: "Geboekt als", b_h_not: "Nog niet in de boeken", b_not: "De factuur wordt geboekt zodra de controles in orde zijn, of zodra je zegt dat hij betaald is.", b_go: "Boeking wijzigen", b_acct: "Rekening", b_vat: "Btw", b_cc: "Kostenplaats", b_why: "Waarom", b_why_ph: "Lunch met een klant",
    b_none: "Nog geen code", b_net: "{net} en {vat} btw", b_novat: "{net}, geen btw", b_save: "Boeking opslaan", b_stop: "Annuleren", b_line: "Regel {n}",
    b_closed: "{m} is afgesloten, dus de wijziging komt in {p}.", b_only: "De bedragen en de leverancier blijven zoals ze zijn.",
    b_parts: "{a} tegen 9% en {b} tegen 21%.", b_rest: "Berekend uit de btw: {a} tegen {r}% en {b} zonder btw. Leg het naast de factuur; een paar cent verschil kan.",
    b_dutch: "Op deze factuur staat Nederlandse btw", b_from: "Het btw-nummer van de leverancier is buitenlands ({c}). Btw van een ander land hoort niet in je Nederlandse aangifte.", b_unknown: "Op deze factuur is geen btw-nummer gelezen, dus Purser weet niet van welk land deze btw is.",
    b_hand: "Staat er wel Nederlandse btw op deze factuur, boek de factuur dan met de hand in je boekhoudpakket.",
    b_again: "Opnieuw beginnen vanaf de factuur", gone: "iemand die hier geen toegang meer heeft", erased: "een verwijderde persoon",
    b_done: "Boeking gewijzigd.", b_was: "Hoe het eerder geboekt was", b_by: "{by}, {at}: {why}", b_list: "Jouw rekeningen en codes",
    left_1: "1 factuur mist een code en staat niet in de bestanden.", left: "{n} facturen missen een code en staan niet in de bestanden.", codes_link: "Rekeningen en codes", ubl: "Downloaden als UBL", ubl_s: "Voor je boekhoudpakket, met de PDF van de leverancier erin. Purser onthoudt niet dat je deze ophaalde.",
  },
} as const;

/** Purser's VAT codes and cost accounts in words, per language: what a person picks from (src/ledger/vat.ts, src/config/gl.ts). */
export const VAT_PICK = {
  en: { P21: "21%", P9: "9%", P21N: "21%, may not be claimed back", P9N: "9%, may not be claimed back", PRC_NL: "Reverse charge, Netherlands", PRC_EU: "Reverse charge, another EU country", PRC_NONEU: "Reverse charge, outside the EU", P0: "No VAT", PF_DE19: "German VAT, 19%", PF: "VAT of another country" },
  nl: { P21: "21%", P9: "9%", P21N: "21%, niet aftrekbaar", P9N: "9%, niet aftrekbaar", PRC_NL: "Verlegd, Nederland", PRC_EU: "Verlegd, ander EU-land", PRC_NONEU: "Verlegd, buiten de EU", P0: "Geen btw", PF_DE19: "Duitse btw, 19%", PF: "Btw van een ander land" },
} as const;

/** Two kinds of VAT on one line (src/ap/changeBooking.ts SPLITS), in words, per language. */
export const SPLIT_PICK = {
  en: { "P9+P21": "9% and 21% together", "P9N+P21N": "9% and 21% together, may not be claimed back", "P21+P0": "21% and a part without VAT", "P9+P0": "9% and a part without VAT", "P21N+P0": "21%, may not be claimed back, and a part without VAT", "P9N+P0": "9%, may not be claimed back, and a part without VAT" },
  nl: { "P9+P21": "9% en 21% samen", "P9N+P21N": "9% en 21% samen, niet aftrekbaar", "P21+P0": "21% en een deel zonder btw", "P9+P0": "9% en een deel zonder btw", "P21N+P0": "21%, niet aftrekbaar, en een deel zonder btw", "P9N+P0": "9%, niet aftrekbaar, en een deel zonder btw" },
} as const;

/** The server's refusals on these pages (./bookCodes.ts, ./bookRoutes.ts, src/ap/changeBooking.ts), in Dutch: part of NL_PATTERNS (./consoleNl.ts). */
const NL_KINDS = { "ledger account": "grootboekrekening", "cost centre": "kostenplaats", "VAT code": "btw-code" };
const KIND_RE = `(${Object.keys(NL_KINDS).join("|")})`, NONE = { saved: "er is niets opgeslagen", imported: "er is niets geïmporteerd" };
const ON_LINE = "the VAT on this line is (\\S+) on (\\S+)$", ON_LINE_NL = "de btw op deze regel is";
export const BOOK_CODES_NL: readonly (readonly [string, string])[] = [
  ...Object.entries(NL_KINDS).map(([en, nl]) => [`^${en}$`, nl] as const),
  [`^(".*") is not a ${KIND_RE}: up to 20 letters, digits, spaces and \\. _ / -, starting with a letter or a digit; nothing was saved$`, `$1 is geen ⟦$2⟧: hoogstens 20 letters, cijfers, spaties en . _ / -, met een letter of cijfer vooraan; ${NONE.saved}`],
  [`^${KIND_RE} (.+) is there twice; nothing was saved$`, `⟦$1⟧ $2 staat er twee keer; ${NONE.saved}`],
  [`^${KIND_RE} (".*") is not on your own list; nothing was saved$`, `⟦$1⟧ $2 staat niet op je eigen lijst; ${NONE.saved}`],
  [`^Purser has no ${KIND_RE} (".*"); nothing was saved$`, `Purser heeft geen ⟦$1⟧ $2; ${NONE.saved}`],
  [`^Purser's ${KIND_RE} (.+) stands for two of yours; nothing was saved$`, `⟦$1⟧ $2 van Purser hoort bij twee van jouw codes; ${NONE.saved}`],
  ["^the first row names the columns: code and name \\(or nummer and omschrijving\\); nothing was imported$", `de eerste rij noemt de kolommen: nummer en omschrijving (of code en name); ${NONE.imported}`],
  ["^the file has no codes under its first row; nothing was imported$", `onder de eerste rij van het bestand staan geen codes; ${NONE.imported}`],
  ["^row (\\d+): a code is up to 20 letters, digits, spaces and \\. _ / -; nothing was imported$", `rij $1: een code heeft hoogstens 20 letters, cijfers, spaties en . _ / -; ${NONE.imported}`],
  ["^row (\\d+): no code; nothing was imported$", `rij $1: er staat geen code; ${NONE.imported}`],
  ["^row (\\d+): code (.+) is in the file twice, with two names; nothing was imported$", `rij $1: code $2 staat twee keer in het bestand, met twee namen; ${NONE.imported}`],
  [`^row (\\d+): Purser has no ${KIND_RE} (".*"); nothing was imported$`, `rij $1: Purser heeft geen ⟦$2⟧ $3; ${NONE.imported}`],
  ["^at most (\\d+) codes of one kind; nothing was imported$", `hoogstens $1 codes per soort; ${NONE.imported}`],
  ["^account (.+) is not on your own list; nothing was changed$", "rekening $1 staat niet op je eigen lijst; er is niets gewijzigd"],
  ["^there is no line (\\d+) on this bill(?:; nothing was changed)?$", "er is geen regel $1 op deze factuur; er is niets gewijzigd"],
  ["^(\\S+) is not an expense account: a bill is booked as a cost$", "$1 is geen kostenrekening: een factuur wordt als kosten geboekt"],
  ["^(\\S+) is not a VAT code for a purchase$", "$1 is geen btw-code voor een inkoop"],
  [`^this line is not 9% and 21% together: ${ON_LINE}`, `op deze regel staan geen 9% en 21% samen: ${ON_LINE_NL} $1 over $2`],
  [`^this is not (\\d+)% VAT: ${ON_LINE}`, `dit is geen $1% btw: ${ON_LINE_NL} $2 over $3`],
  [`^"(.+)" does not fit: ${ON_LINE}`, `deze btw-code past niet: ${ON_LINE_NL} $2 over $3`],
  [`^this line has no part without VAT beside (\\d+)%: ${ON_LINE}`, `op deze regel staat geen deel zonder btw naast $1%: ${ON_LINE_NL} $2 over $3`],
  ["^this supplier's VAT id is from ([A-Z]{2}): its VAT is not split into Dutch rates$", "het btw-nummer van deze leverancier komt uit $1: deze btw wordt niet gesplitst in Nederlandse tarieven"],
  ["^this supplier's VAT id is from ([A-Z]{2}): its VAT is not DE VAT$", "het btw-nummer van deze leverancier komt uit $1: dit is geen Duitse btw"],
  ["^this supplier's VAT id is from ([A-Z]{2}): say that this bill charges Dutch VAT, or choose VAT of another country$", "het btw-nummer van deze leverancier komt uit $1: vink aan dat op deze factuur Nederlandse btw staat, of kies btw van een ander land"],
  ["^no VAT id was read on this bill: say that this bill charges Dutch VAT, or choose VAT of another country$", "op deze factuur is geen btw-nummer gelezen: vink aan dat er Nederlandse btw op staat, of kies btw van een ander land"],
  ["^line (\\d+) would go back to Dutch VAT: name it too, and say that this bill charges Dutch VAT$", "regel $1 zou teruggaan naar Nederlandse btw: noem die regel ook, en geef aan dat er Nederlandse btw op deze factuur staat"],
  ["^there is no VAT on this line$", "op deze regel staat geen btw"],
  ["^choose an account for line (\\d+); nothing was changed$", "kies een rekening voor regel $1; er is niets gewijzigd"],
  ["^the amounts of this bill would change$", "de bedragen van deze factuur zouden veranderen; er is niets gewijzigd"],
  ["^this bill is not in the books$", "deze factuur staat niet in de boeken"],
  ["^it is already booked this way$", "de factuur is al zo geboekt"],
  ["^only a signed-in person does the books; a key cannot$", "alleen een ingelogde persoon doet de boeken; een sleutel niet"],
  ["^this (?:key|sign-in) may not do the books \\(an owner, the accountant or the AP clerk does\\)$", "je mag de boeken niet wijzigen: dat doet een eigenaar, de accountant of de administratie"],
];

export const BOOK_CODES_JS = String.raw`
${/* --- The company's own accounts and codes, and "Change booking" (22 Dec 2026) ----------------------------------------- */""}
const BKW=` + json(BOOK_CODES_WORDS) + String.raw`,BKV=` + json(VAT_PICK) + String.raw`,BKT=` + json(SPLIT_PICK) + String.raw`,BKS=Object.keys(BKT.en);
const bkw=(k,v)=>vxw(BKW,k,v);
const bkVat=(c,fall)=>(BKV[NL?'nl':'en']||BKV.en)[c]||(BKT[NL?'nl':'en']||BKT.en)[c]||fall||c;
const bkBy=(s)=>s==='a person no longer here'?bkw('gone'):s==='an erased person'?bkw('erased'):s;
const bkRated=(c)=>/^P(21|9)N?$/.test(c);
${/* The engine's own sums (src/ap/changeBooking.ts isRate, splitLine), so the form offers what fits; the engine decides again. */""}
const bkNear=(l,r)=>Math.abs(Math.round(l.net_cents*r/100)-l.vat_cents)<=Math.min(5,1+Math.floor(l.net_cents/100));
${/** The two parts of a line under a split, [rate, net in cents] each, or null when it does not fit. */ ""}
function bkParts(code,net,vat){const [a,b]=code.split('+');if(!b||vat<=0)return null;
  if(b==='P0'){const r=Number(a.replace(/\D/g,'')),t=Math.round(vat*100/r);return t<net&&!bkNear({net_cents:net,vat_cents:vat},r)?[[r,t],[0,net-t]]:null}
  const h=Math.round((100*vat-9*net)/12);if(h<=0||h>=net)return null;const low=vat-Math.round(h*21/100);
  return low>0&&Math.abs(Math.round((net-h)*9/100)-low)<=1?[[9,net-h],[21,h]]:null}
${/** The codes a line can have. country: of the supplier's VAT id, null when none was read. A supplier abroad is never offered a split. */ ""}
function bkVats(l,vats,country){
  if(!l.vat_cents)return vats.filter((x)=>x.code===l.vat_code||x.code.charAt(0)==='P'&&!bkRated(x.code)&&!/^PF/.test(x.code)).map((x)=>x.code);
  const whole=bkNear(l,21)||bkNear(l,9);
  const fits=(x)=>x.code===l.vat_code||(bkRated(x.code)?bkNear(l,x.rate):x.code==='PF_DE19'?bkNear(l,19)&&(country===null||country==='DE'):x.code==='PF'&&!(country==='NL'&&whole));
  return [...vats.filter(fits).map((x)=>x.code),...(whole||country!==null&&country!=='NL'?[]:BKS.filter((c)=>bkParts(c,l.net_cents,l.vat_cents)))]}
${/** Whether a choice needs the person's word that this bill charges Dutch VAT. fresh: the form starts from Purser's own booking, and the one that stands is not Dutch. */ ""}
const bkAsks=(l,code,country,fresh)=>country!=='NL'&&(fresh===true||code!==(l.vat_code||''))&&(BKS.includes(code)||bkRated(code)||!code&&country===null&&l.vat_cents>0&&(bkNear(l,21)||bkNear(l,9)));
const bkFresh=(lines)=>lines.some((l)=>l.vat_cents>0&&!bkRated(l.vat_code||''));
${/** A supplier abroad where no Dutch choice fits (one Dutch rate and a part without VAT, two rates): it is booked by hand, and the form says so. */ ""}
const bkHand=(l,country)=>country!==null&&country!=='NL'&&l.vat_cents>0&&!bkNear(l,21)&&!bkNear(l,9);
${/** The amounts a split makes, in words, to lay beside the bill; empty for a code that splits nothing. */ ""}
function bkHint(l,code,cur){const p=bkParts(code,l.net_cents,l.vat_cents);if(!p)return '';const v={a:vxMoney(cur,p[0][1]),b:vxMoney(cur,p[1][1]),r:p[0][0]};return bkw(p[1][0]===0?'b_rest':'b_parts',v)}
${/* XI is what a VAT id from Northern Ireland starts with; no list of countries has it. */""}
const bkLand=(c)=>{if(c==='XI')return NL?'Noord-Ierland':'Northern Ireland';try{return new Intl.DisplayNames([NL?'nl':'en'],{type:'region'}).of(c)||c}catch(e){return c}};
const bkFrom=(c)=>c?bkw('b_from',{c:bkLand(c)}):bkw('b_unknown');
const bkMay=(m)=>!!m&&m.kind==='session'&&!m.demo&&((m.scopes||[]).includes('books')||(m.scopes||[]).includes('admin'));
const bkOurs=(kind,o)=>kind==='vat'?bkVat(o.code,o.name):kind==='account'?((typeof ACCT==='object'&&ACCT[o.code])||o.name):o.name;
const bkMonth=(m)=>{const d=new Date(m+'-15T12:00:00Z');return d.toLocaleDateString(NL?'nl-NL':'en-GB',{month:'long',year:'numeric',timeZone:'UTC'})};
const bkWhy=(n)=>n.needs.map((w)=>w==='vat'||w==='sum'?bkw('need_'+w):bkw('need_'+w,{c:n.codes.filter((c)=>/^\d/.test(c)===(w==='your_account')).map((c)=>w==='your_vat'?bkVat(c):c).join(', ')})).join(' · ');
${/** The bills left out of the files, or that none is. */ ""}
function bkNeeds(D){
  const box=el('section','vx-card rise bk-needs');
  if(!D.needs_total&&!D.ready){box.append(el('h2','',bkw('need_h')),el('p','vx-fine',bkw('need_zero')));return box}
  if(!D.needs_total){box.append(el('h2','',bkw('need_h')),el('p','bk-ok',[ic('circle-check'),' '+bkw('need_none',{n:D.ready})]));return box}
  const ul=el('ul','bk-list');
  for(const n of D.needs){const a=el('a','bk-row');a.href='#/invoices/'+encodeURIComponent(n.invoice_id);
    a.append(el('span','bk-who',[el('b','',n.vendor),el('span','vx-sub',(n.invoice_no||n.invoice_id)+(n.issue_date?' · '+day(n.issue_date):''))]),el('span','bk-why',bkWhy(n)),el('span','bk-amt num',ma(n.currency,n.total)),ic('chevron-right'));ul.append(el('li','',a))}
  box.append(...[el('h2','',bkw('need_h')),el('p','vx-fine',bkw('need_lede')),ul,D.needs_total>D.needs.length?el('p','vx-fine',bkw('need_more',{n:D.needs.length,t:D.needs_total})):null].filter(Boolean));return box}
${/** One kind of codes: Purser's beside the company's, one field a row. */ ""}
function bkCodes(D,kind,may,said){
  const own=D.own[kind],list=el('datalist','');list.id='bk-list-'+kind;
  for(const c of own.codes){const o=el('option','');o.value=c.code;o.label=c.name;list.append(o)}
  const nameOf=(c)=>(own.codes.find((x)=>x.code===c)||{}).name||'';
  const fields=[];const rows=el('div','bk-map');
  ${/* The cost accounts first, what a bill needs; the bank, VAT and creditors are only in the journals. */""}
  const all=D.ours[kind],costs=kind==='account'?all.filter((o)=>o.cost):all,rest=all.filter((o)=>!costs.includes(o));
  for(const o of [...costs,...rest]){
    if(o===rest[0])rows.append(el('div','bk-pair bk-sub',el('span','',bkw('journal'))));
    const words=el('span','bk-our',[el('span','',bkOurs(kind,o)),el('span','vx-sub',o.code)]);
    if(!may){rows.append(el('div','bk-pair',[words,el('span','bk-their',own.map[o.code]?[own.map[o.code],nameOf(own.map[o.code])?el('span','vx-sub',nameOf(own.map[o.code])):null]:'–')]));continue}
    const f=el('input','field');f.value=own.map[o.code]||'';f.maxLength=20;f.autocomplete='off';f.setAttribute('list',list.id);f.setAttribute('aria-label',bkw('theirs')+': '+bkOurs(kind,o)+' ('+o.code+')');
    const sub=el('span','vx-sub',nameOf(f.value));f.oninput=()=>{sub.textContent=nameOf(f.value.trim())};fields.push([o.code,f]);rows.append(el('div','bk-pair',[words,el('span','bk-their',[f,sub])]))}
  const box=el('div','bk-kind',[el('p','vx-fine',own.codes.length?bkw('on_list',{n:own.codes.length}):bkw('none_list')),el('div','bk-pair bk-top',[el('span','',bkw('ours')),el('span','',bkw('theirs'))]),rows,list]);
  if(!may)return box;
  const save=btn(bkw('save'),'primary','check');
  save.onclick=async()=>{save.disabled=true;said.replaceChildren();
    const map=fields.map(([ours,f])=>({ours,theirs:f.value.trim()})).filter((x)=>x.theirs),used=new Set(map.map((x)=>x.theirs));
    ${/* A code typed here joins the list without a name; one with neither a name nor a use, here or on a booked bill, is nothing. */""}
    const codes=own.codes.filter((c)=>c.name||used.has(c.code)||kind==='account'&&D.booked.includes(c.code));for(const c of used)if(!codes.some((x)=>x.code===c))codes.push({code:c,name:''});
    try{const r=await api('/v1/books/codes',{method:'POST',body:{kind,codes,map}});await codesView(kind,note(bkw('saved',{n:r.linked}),'ok'))}
    catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{save.disabled=false}};
  box.append(el('div','row2',[save]));return box}
${/** #/books/codes. */ ""}
async function codesView(open,told){
  title(bkw('h'));CRUMB=bkw('h');
  const [D,who]=await Promise.all([api('/v1/books/codes'),me()]),may=bkMay(who);
  let kind=['account','vat','cost_centre'].includes(open)?open:'account';
  const back=el('a','back',[ic('arrow-left'),' '+bkw('back')]);back.href='#/books';
  const said=el('div','',told||[]);said.setAttribute('role','status');
  const seg=el('div','vx-seg'),slot=el('div','');
  const draw=()=>{for(const b of seg.children)b.setAttribute('aria-pressed',String(b.dataset.k===kind));slot.replaceChildren(bkCodes(D,kind,may,said))};
  for(const k of ['account','vat','cost_centre']){const b=el('button','',bkw(k));b.type='button';b.dataset.k=k;b.onclick=()=>{kind=k;said.replaceChildren();draw()};seg.append(b)}
  draw();
  const codes=el('section','vx-card rise',[el('h2','',bkw('own_h')),may?null:el('p','vx-fine',bkw('read_only')),seg,said,slot,D.updated_at?el('p','vx-fine',bkw('last',{at:day(D.updated_at)})):null]);
  let imp=null;
  if(may){
    const pick=el('select','field');for(const k of ['account','vat','cost_centre']){const o=el('option','',bkw(k));o.value=k;pick.append(o)}
    const f=el('input','field');f.type='file';f.accept='.csv,text/csv';const go=btn(bkw('imp_go'),'','file-check'),out=el('div','');out.setAttribute('role','status');
    go.onclick=async()=>{const file=f.files&&f.files[0];out.replaceChildren();if(!file)return;if(file.size>200000){out.replaceChildren(note(bkw('imp_big'),'bad'));return}
      go.disabled=true;try{const r=await api('/v1/books/codes/import',{method:'POST',body:{kind:pick.value,csv:await file.text()}});await codesView(pick.value,note(bkw('imp_done',r),'ok'))}
      catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{go.disabled=false}};
    imp=el('section','vx-card rise',[el('h2','',bkw('imp_h')),el('p','vx-fine',bkw('imp_lede')),el('div','form-row',[fld(bkw('imp_kind'),pick),fld(bkw('imp_file'),f)]),el('div','row2',[go]),out])}
  view().replaceChildren(el('div','vx bk',[back,head(bkw('h'),bkw('lede')),bkNeeds(D),codes,imp]));riseIn();
}
${/** One booked line in words: the account, the VAT, the cost centre. */ ""}
const bkLine=(l,own,cur)=>{const acct=l.own_account||own.account.map[l.account]||l.account,nm=((own.account.codes.find((c)=>c.code===acct))||{}).name||(typeof ACCT==='object'&&ACCT[l.account])||'';
  return el('div','bk-line',[el('span','',[el('b','',acct+(nm?' '+nm:'')),el('span','vx-sub',[l.vat_code?bkVat(l.vat_code):bkw('b_none'),own.cost_centre.map[l.cost_centre]||l.cost_centre].filter(Boolean).join(' · '))]),el('span','num bk-amt',l.vat_cents?bkw('b_net',{net:vxMoney(cur,l.net_cents),vat:vxMoney(cur,l.vat_cents)}):bkw('b_novat',{net:vxMoney(cur,l.net_cents)}))])};
${/** The card on a bill's own page: how it is booked, the change, and the bookings before it. Null where there is nothing to say. */ ""}
async function bookingCard(id,moved){
  if(!await engineStatus())return null;
  const [B,D,who]=await Promise.all([api('/v1/engine/invoices/'+encodeURIComponent(id)+'/booking').catch((e)=>{if(e instanceof Expired)throw e;return null}),api('/v1/books/codes?only=codes'),me()]);
  if(!B||!B.lines.length)return null;
  const card=el('section','card panel bk-card'),own=D.own;
  const option=(v,text)=>{const o=el('option','',text);o.value=v;return o};
  ${/* again: from Purser's own booking of the bill, to undo a split that was wrong. */""}
  function form(again){
    const from=again===true&&B.first?B.first:B.lines,fresh=again===true&&bkFresh(B.lines);
    const lines=from.map((l,i)=>{
      const a=el('select','field'),v=el('select','field'),c=el('select','field');
      ${/* The company's own accounts when it keeps a list; Purser's otherwise. What it is booked to now stays first when it is not among them. */""}
      if(own.account.codes.length){const now=l.own_account||own.account.map[l.account];if(now&&!own.account.codes.some((x)=>x.code===now))a.append(option('o:'+now,now));if(!now)a.append(option('p:'+l.account,l.account+' '+((D.ours.account.find((x)=>x.code===l.account)||{}).name||'')));
        for(const x of own.account.codes)a.append(option('o:'+x.code,x.code+(x.name?' '+x.name:'')));a.value=now?'o:'+now:'p:'+l.account}
      else{for(const x of D.ours.account.filter((y)=>y.cost))a.append(option('p:'+x.code,x.code+' '+bkOurs('account',x)));a.value='p:'+l.account}
      if(!l.vat_code)v.append(option('',bkw('b_none')));
      ${/* Only codes this line can have: a rate the bill charges, or one without VAT. The engine checks it again. */""}
      for(const c of bkVats(l,D.ours.vat,B.vat_country))v.append(option(c,bkVat(c,(D.ours.vat.find((x)=>x.code===c)||{}).name)));
      v.value=l.vat_code||'';
      const cc=own.cost_centre.codes.length?own.cost_centre.codes:D.ours.cost_centre,nowC=own.cost_centre.map[l.cost_centre]||l.cost_centre;
      if(!cc.some((x)=>x.code===nowC))c.append(option(l.cost_centre,l.cost_centre));for(const x of cc)c.append(option(x.code===nowC?l.cost_centre:x.code,x.code+(x.name?' '+x.name:'')));c.value=l.cost_centre;
      ${/* Which country's VAT this is, where Purser does not know it is Dutch: asked, never guessed. */""}
      const tick=el('input','');tick.type='checkbox';tick.id='bk-dutch-'+l.line_no;const said=el('label','check',[tick,' ',bkw('b_dutch')]);said.htmlFor=tick.id;
      const hint=el('p','vx-fine',''),ask=el('div','bk-ask',[el('p','vx-fine',bkFrom(B.vat_country)),said]);
      const turn=()=>{hint.textContent=bkHint(l,v.value,B.currency);hint.hidden=!hint.textContent;ask.hidden=!bkAsks(l,v.value,B.vat_country,fresh);if(ask.hidden)tick.checked=false};v.onchange=turn;tick.onchange=()=>tick.removeAttribute('aria-invalid');turn();
      return {l,a,v,c,tick,ask,box:el('fieldset','bk-edit',[el('legend','',(from.length>1?bkw('b_line',{n:i+1})+' · ':'')+(l.vat_cents?bkw('b_net',{net:vxMoney(B.currency,l.net_cents),vat:vxMoney(B.currency,l.vat_cents)}):bkw('b_novat',{net:vxMoney(B.currency,l.net_cents)}))),l.description?el('p','vx-sub',l.description):null,el('div','form-row',[fld(bkw('b_acct'),a),fld(bkw('b_vat'),v),fld(bkw('b_cc'),c)]),hint,bkHand(l,B.vat_country)?el('p','vx-fine',bkw('b_hand')):null,ask])}});
    const why=el('input','field');why.maxLength=200;why.placeholder=bkw('b_why_ph');why.autocomplete='off';const out=el('div','');out.setAttribute('role','status');
    const save=btn(bkw('b_save'),'primary','check'),stop=btn(bkw('b_stop'),'');stop.onclick=()=>show();
    const anew=B.first&&again!==true&&B.first.length!==B.lines.length?btn(bkw('b_again'),''):null;if(anew)anew.onclick=()=>form(true);
    const month=(B.closed_through&&B.issued&&B.issued<=B.closed_through)?bkw('b_closed',{m:bkMonth(B.issued),p:bkMonth(B.posts_in)})+' ':'';
    save.onclick=async()=>{if(!why.value.trim()){why.focus();why.setAttribute('aria-invalid','true');return}const open=lines.find((x)=>!x.ask.hidden&&!x.tick.checked);if(open){open.tick.focus();open.tick.setAttribute('aria-invalid','true');return}save.disabled=true;out.replaceChildren();
      const said=lines.filter((x)=>again===true||x.a.dataset.was!==x.a.value+'|'+x.v.value+'|'+x.c.value).map((x)=>({line_no:x.l.line_no,...(x.a.value.startsWith('o:')?{own_account:x.a.value.slice(2)}:{account:x.a.value.slice(2),own_account:null}),cost_centre:x.c.value,vat_code:x.v.value||null,...(x.ask.hidden?{}:{dutch_vat:x.tick.checked})}));
      try{if(!said.length){show();return}Object.assign(B,await api('/v1/engine/invoices/'+encodeURIComponent(id)+'/booking',{method:'POST',body:{reason:why.value.trim(),lines:said,...(again===true?{from_bill:true}:{})}}));show(note(bkw('b_done'),'ok'));if(moved)await moved()}
      catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{save.disabled=false}};
    for(const x of lines)x.a.dataset.was=x.a.value+'|'+x.v.value+'|'+x.c.value;
    card.replaceChildren(el('h2','',bkw('b_go')),...lines.map((x)=>x.box),fld(bkw('b_why'),why),el('p','vx-fine',month+bkw('b_only')),el('div','row2',[save,stop,anew].filter(Boolean)),out);
    lines[0].a.focus()}
  function show(told){
    const go=bkMay(who)&&B.in_books?btn(bkw('b_go'),''):null;if(go)go.onclick=()=>form();
    const was=B.changes.length?el('details','bk-was',[el('summary','',bkw('b_was')+' ('+B.changes.length+')'),...B.changes.slice().reverse().map((x)=>el('div','bk-old',[el('p','vx-fine',bkw('b_by',{by:bkBy(x.by),at:day(x.at),why:x.reason})),...x.before.map((l)=>bkLine(l,own,B.currency))]))]):null;
    ${/* The document as UBL (./bookUbl.ts), once it is booked: one file, beside the ZIP of the files page. */""}
    const ubl=B.in_books?btn(bkw('ubl'),'mini','download'):null,err=el('div','');err.setAttribute('role','status');
    if(ubl)ubl.onclick=async()=>{ubl.disabled=true;err.replaceChildren();try{await download('/v1/invoices/'+encodeURIComponent(id)+'/ubl',String(id+'_'+(B.invoice_no||'')).replace(/[^\w.-]+/g,'-')+'.xml')}catch(e){if(!(e instanceof Expired))err.replaceChildren(note(e.message,'bad'))}finally{ubl.disabled=false}};
    const link=el('a','',bkw('b_list'));link.href='#/books/codes';
    card.replaceChildren(...[el('h2','',B.in_books?bkw('b_h'):bkw('b_h_not')),B.in_books?null:el('p','vx-fine',bkw('b_not')),...(B.in_books?B.lines.map((l)=>bkLine(l,own,B.currency)):[]),told||null,go?el('div','row2',[go,link]):null,was,ubl?el('div','bk-ubl',[ubl,el('p','vx-fine',bkw('ubl_s')),err]):null].filter(Boolean))}
  show();return card}
${/** On the Books page, under the files: how many bills are not in them, and the way to the codes. */ ""}
function codesLine(){const p=el('p','bk-left');const a=el('a','',bkw('codes_link'));a.href='#/books/codes';p.append(a);
  api('/v1/books/codes').then((D)=>{if(D.needs_total)p.prepend(el('span','',[ic('triangle-alert'),' '+bkw(D.needs_total===1?'left_1':'left',{n:D.needs_total})+' ']))}).catch(()=>{});return p}
`;

export const BOOK_CODES_CSS = `
.bk-ok, .bk-left { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 10px 0 0; }
.bk-ok .ic { color: var(--ok); } .bk-left .ic { color: var(--warn); }
.bk-list { list-style: none; margin: 0; padding: 0; }
.bk-list li + li { border-top: 1px solid var(--border); }
.bk-row { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1.4fr) auto 18px; gap: 4px 16px; align-items: center; padding: 12px 0; color: var(--text); text-decoration: none; }
.bk-row b { font-weight: 600; } .bk-why { color: var(--muted); } .bk-amt { white-space: nowrap; }
.bk-pair { display: grid; grid-template-columns: minmax(0, 1fr) minmax(130px, 240px); gap: 12px; align-items: center; padding: 9px 0; border-top: 1px solid var(--border); }
.bk-pair.bk-top { border-top: 0; padding: 0 0 6px; color: var(--muted); }
.bk-pair.bk-sub { padding: 20px 0 6px; font-weight: 600; }
.bk-kind { max-width: 720px; margin-top: 12px; } .bk-kind .row2 { margin-top: 14px; }
.signed-in .bk .form-row input[type=file].field { height: 44px; padding: 9px 12px; }
.bk-our { min-width: 0; overflow-wrap: anywhere; hyphens: auto; }
.bk-line { display: flex; justify-content: space-between; gap: 14px; padding: 9px 0; border-top: 1px solid var(--border); overflow-wrap: anywhere; }
.bk-line b { font-weight: 600; }
.bk-edit { border: 0; margin: 0 0 12px; padding: 0; min-width: 0; } .bk-edit legend { padding: 0; font-weight: 600; }
.bk-edit .form-row > div { flex-basis: 100%; }
.bk-card [aria-invalid=true] { outline: 2px solid var(--bad); outline-offset: 2px; }
.bk-card .row2 { align-items: center; } .bk-ubl { margin-top: 18px; }
.bk-was { margin-top: 12px; } .bk-was summary { cursor: pointer; color: var(--accent); }
@media (max-width: 640px) {
  .bk-row { grid-template-columns: minmax(0, 1fr) auto; } .bk-row > .ic { display: none; } .bk-why { grid-column: 1 / -1; }
  .bk-pair { grid-template-columns: minmax(0, 1fr) minmax(110px, 45%); }
  .bk-line { flex-direction: column; gap: 2px; }
}
`;
