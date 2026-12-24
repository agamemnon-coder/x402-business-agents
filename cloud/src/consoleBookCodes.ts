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
    need_h: "Needs a code", need_zero: "No bill is in the books yet.", need_none: "No bill needs a code. {n} are ready for your bookkeeping.", need_lede: "These bills are not in the files yet. Purser never guesses a code.",
    need_vat: "a line has no VAT code", need_your_vat: "no VAT code of yours for {c}", need_your_account: "no account of yours for {c}", need_more: "The first {n} of {t} are shown.",
    own_h: "Your codes", account: "Accounts", vat: "VAT codes", cost_centre: "Cost centres", own_lede: "Type your code beside each one of Purser's, or bring your list first and pick from it. A code of yours may be used more than once.",
    ours: "In Purser", theirs: "Your code", on_list: "{n} on your list", none_list: "No list yet. Files use Purser's own codes until you add one.", save: "Save codes", saved: "Saved. {n} linked.",
    last: "Last changed on {at}.", read_only: "An owner, the accountant or the AP clerk changes these.",
    imp_h: "Bring your list", imp_lede: "A CSV from your bookkeeping package. The first row names the columns: code and name, or nummer and omschrijving. Codes are added or renamed; none is taken away.",
    imp_kind: "What is in it", imp_file: "Your list (CSV)", imp_go: "Import list", imp_done: "{added} added, {renamed} renamed. {codes} on your list.", imp_big: "At most 200 KB.",
    b_h: "Booked as", b_h_not: "Not in the books yet", b_not: "It is booked once its checks pass.", b_go: "Change booking", b_acct: "Account", b_vat: "VAT", b_cc: "Cost centre", b_why: "Why", b_why_ph: "Lunch with a customer",
    b_both: "9% and 21% together", b_both_n: "9% and 21% together, may not be claimed back", b_none: "No code yet", b_net: "{net} and {vat} VAT", b_novat: "{net}, no VAT", b_save: "Save booking", b_stop: "Cancel", b_line: "Line {n}",
    b_lands: "It is posted in {m}.", b_closed: "{m} is closed, so the change is posted in {p}.", b_only: "The amounts and the supplier stay as they are. This approves and pays nothing.",
    b_done: "Booking changed.", b_was: "How it was booked before", b_by: "{by}, {at}: {why}", b_list: "Your accounts and codes",
    left_1: "1 bill needs a code and is not in the files.", left: "{n} bills need a code and are not in the files.", codes_link: "Accounts and codes", lines_file: "Booked lines · CSV",
  },
  nl: {
    h: "Rekeningen en codes", lede: "Je eigen grootboekrekeningen, btw-codes en kostenplaatsen. Purser gebruikt ze in elk bestand voor je boekhouding.", back: "Boeken",
    need_h: "Code nodig", need_zero: "Er staat nog geen factuur in de boeken.", need_none: "Geen factuur mist een code. {n} zijn klaar voor je boekhouding.", need_lede: "Deze facturen staan nog niet in de bestanden. Purser raadt nooit een code.",
    need_vat: "een regel heeft geen btw-code", need_your_vat: "geen btw-code van jou voor {c}", need_your_account: "geen rekening van jou voor {c}", need_more: "De eerste {n} van {t} staan hier.",
    own_h: "Jouw codes", account: "Rekeningen", vat: "Btw-codes", cost_centre: "Kostenplaatsen", own_lede: "Typ je code naast elke code van Purser, of breng eerst je lijst mee en kies daaruit. Je mag een eigen code vaker gebruiken.",
    ours: "In Purser", theirs: "Jouw code", on_list: "{n} op je lijst", none_list: "Nog geen lijst. De bestanden gebruiken de codes van Purser tot je er een toevoegt.", save: "Codes opslaan", saved: "Opgeslagen. {n} gekoppeld.",
    last: "Laatst gewijzigd op {at}.", read_only: "Een eigenaar, de accountant of de administratie wijzigt deze.",
    imp_h: "Breng je lijst mee", imp_lede: "Een CSV uit je boekhoudpakket. De eerste rij noemt de kolommen: nummer en omschrijving, of code en name. Codes komen erbij of krijgen een nieuwe naam; er gaat niets af.",
    imp_kind: "Wat erin staat", imp_file: "Je lijst (CSV)", imp_go: "Lijst importeren", imp_done: "{added} toegevoegd, {renamed} hernoemd. {codes} op je lijst.", imp_big: "Hoogstens 200 KB.",
    b_h: "Geboekt als", b_h_not: "Nog niet in de boeken", b_not: "De factuur wordt geboekt zodra de controles in orde zijn.", b_go: "Boeking wijzigen", b_acct: "Rekening", b_vat: "Btw", b_cc: "Kostenplaats", b_why: "Waarom", b_why_ph: "Lunch met een klant",
    b_both: "9% en 21% samen", b_both_n: "9% en 21% samen, niet aftrekbaar", b_none: "Nog geen code", b_net: "{net} en {vat} btw", b_novat: "{net}, geen btw", b_save: "Boeking opslaan", b_stop: "Annuleren", b_line: "Regel {n}",
    b_lands: "De boeking komt in {m}.", b_closed: "{m} is afgesloten, dus de wijziging komt in {p}.", b_only: "De bedragen en de leverancier blijven zoals ze zijn. Dit keurt niets goed en betaalt niets.",
    b_done: "Boeking gewijzigd.", b_was: "Hoe het eerder geboekt was", b_by: "{by}, {at}: {why}", b_list: "Jouw rekeningen en codes",
    left_1: "1 factuur mist een code en staat niet in de bestanden.", left: "{n} facturen missen een code en staan niet in de bestanden.", codes_link: "Rekeningen en codes", lines_file: "Geboekte regels · CSV",
  },
} as const;

/** Purser's VAT codes and cost accounts in words, per language: what a person picks from (src/ledger/vat.ts, src/config/gl.ts). */
export const VAT_PICK = {
  en: { P21: "21%", P9: "9%", P21N: "21%, may not be claimed back", P9N: "9%, may not be claimed back", PRC_NL: "Reverse charge, Netherlands", PRC_EU: "Reverse charge, another EU country", PRC_NONEU: "Reverse charge, outside the EU", P0: "No VAT", PF_DE19: "German VAT, 19%" },
  nl: { P21: "21%", P9: "9%", P21N: "21%, niet aftrekbaar", P9N: "9%, niet aftrekbaar", PRC_NL: "Verlegd, Nederland", PRC_EU: "Verlegd, ander EU-land", PRC_NONEU: "Verlegd, buiten de EU", P0: "Geen btw", PF_DE19: "Duitse btw, 19%" },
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
  ["^this bill is not in the books$", "deze factuur staat niet in de boeken"],
  ["^it is already booked this way$", "de factuur is al zo geboekt"],
  ["^only a signed-in person does the books; a key cannot$", "alleen een ingelogde persoon doet de boeken; een sleutel niet"],
  ["^this (?:key|sign-in) may not do the books \\(an owner, the accountant or the AP clerk does\\)$", "je mag de boeken niet wijzigen: dat doet een eigenaar, de accountant of de administratie"],
];

export const BOOK_CODES_JS = String.raw`
// --- The company's own accounts and codes, and "Change booking" (22 Dec 2026) -----------------------------------------
const BKW=` + json(BOOK_CODES_WORDS) + String.raw`,BKV=` + json(VAT_PICK) + String.raw`;
const bkw=(k,v)=>vxw(BKW,k,v);
const bkVat=(c,fall)=>(BKV[NL?'nl':'en']||BKV.en)[c]||fall||c;
const bkMay=(m)=>!!m&&m.kind==='session'&&!m.demo&&((m.scopes||[]).includes('books')||(m.scopes||[]).includes('admin'));
const bkOurs=(kind,o)=>kind==='vat'?bkVat(o.code,o.name):kind==='account'?((typeof ACCT==='object'&&ACCT[o.code])||o.name):o.name;
const bkMonth=(m)=>{const d=new Date(m+'-15T12:00:00Z');return d.toLocaleDateString(NL?'nl-NL':'en-GB',{month:'long',year:'numeric',timeZone:'UTC'})};
const bkWhy=(n)=>n.needs.map((w)=>w==='vat'?bkw('need_vat'):bkw('need_'+w,{c:n.codes.filter((c)=>/^\d/.test(c)===(w==='your_account')).map((c)=>w==='your_vat'?bkVat(c):c).join(', ')})).join(' · ');
/** The bills left out of the files, or that none is. */
function bkNeeds(D){
  const box=el('section','vx-card rise bk-needs');
  if(!D.needs_total&&!D.ready){box.append(el('h2','',bkw('need_h')),el('p','vx-fine',bkw('need_zero')));return box}
  if(!D.needs_total){box.append(el('h2','',bkw('need_h')),el('p','bk-ok',[ic('circle-check'),' '+bkw('need_none',{n:D.ready})]));return box}
  const ul=el('ul','bk-list');
  for(const n of D.needs){const a=el('a','bk-row');a.href='#/invoices/'+encodeURIComponent(n.invoice_id);
    a.append(el('span','bk-who',[el('b','',n.vendor),el('span','vx-sub',(n.invoice_no||n.invoice_id)+(n.issue_date?' · '+day(n.issue_date):''))]),el('span','bk-why',bkWhy(n)),el('span','bk-amt num',ma(n.currency,n.total)),ic('chevron-right'));ul.append(el('li','',a))}
  box.append(...[el('h2','',bkw('need_h')),el('p','vx-fine',bkw('need_lede')),ul,D.needs_total>D.needs.length?el('p','vx-fine',bkw('need_more',{n:D.needs.length,t:D.needs_total})):null].filter(Boolean));return box}
/** One kind of codes: Purser's beside the company's, one field a row. */
function bkCodes(D,kind,may,said){
  const own=D.own[kind],list=el('datalist','');list.id='bk-list-'+kind;
  for(const c of own.codes){const o=el('option','');o.value=c.code;o.label=c.name;list.append(o)}
  const nameOf=(c)=>(own.codes.find((x)=>x.code===c)||{}).name||'';
  const fields=[];const rows=el('div','bk-map');
  for(const o of D.ours[kind]){
    const words=el('span','bk-our',[el('span','',bkOurs(kind,o)),el('span','vx-sub',o.code)]);
    if(!may){rows.append(el('div','bk-pair',[words,el('span','bk-their',own.map[o.code]?[own.map[o.code],nameOf(own.map[o.code])?el('span','vx-sub',nameOf(own.map[o.code])):null]:'–')]));continue}
    const f=el('input','field');f.value=own.map[o.code]||'';f.maxLength=20;f.autocomplete='off';f.setAttribute('list',list.id);f.setAttribute('aria-label',bkw('theirs')+': '+bkOurs(kind,o)+' ('+o.code+')');
    const sub=el('span','vx-sub',nameOf(f.value));f.oninput=()=>{sub.textContent=nameOf(f.value.trim())};fields.push([o.code,f]);rows.append(el('div','bk-pair',[words,el('span','bk-their',[f,sub])]))}
  const box=el('div','bk-kind',[el('p','vx-fine',own.codes.length?bkw('on_list',{n:own.codes.length}):bkw('none_list')),el('div','bk-pair bk-top',[el('span','',bkw('ours')),el('span','',bkw('theirs'))]),rows,list]);
  if(!may)return box;
  const save=btn(bkw('save'),'primary','check');
  save.onclick=async()=>{save.disabled=true;said.replaceChildren();
    const map=fields.map(([ours,f])=>({ours,theirs:f.value.trim()})).filter((x)=>x.theirs),used=new Set(map.map((x)=>x.theirs));
    // A code typed here joins the list without a name; one with neither a name nor a use is nothing.
    const codes=own.codes.filter((c)=>c.name||used.has(c.code));for(const c of used)if(!codes.some((x)=>x.code===c))codes.push({code:c,name:''});
    try{const r=await api('/v1/books/codes',{method:'POST',body:{kind,codes,map}});await codesView(kind,note(bkw('saved',{n:r.linked}),'ok'))}
    catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{save.disabled=false}};
  box.append(el('div','row2',[save]));return box}
/** #/books/codes. */
async function codesView(open,told){
  title(bkw('h'));
  const [D,who]=await Promise.all([api('/v1/books/codes'),me()]),may=bkMay(who);
  let kind=['account','vat','cost_centre'].includes(open)?open:'account';
  const back=el('a','back',[ic('arrow-left'),' '+bkw('back')]);back.href='#/books';
  const said=el('div','',told||[]);said.setAttribute('role','status');
  const seg=el('div','vx-seg'),slot=el('div','');
  const draw=()=>{for(const b of seg.children)b.setAttribute('aria-pressed',String(b.dataset.k===kind));slot.replaceChildren(bkCodes(D,kind,may,said))};
  for(const k of ['account','vat','cost_centre']){const b=el('button','',bkw(k));b.type='button';b.dataset.k=k;b.onclick=()=>{kind=k;said.replaceChildren();draw()};seg.append(b)}
  draw();
  const codes=el('section','vx-card rise',[el('h2','',bkw('own_h')),el('p','vx-fine',may?bkw('own_lede'):bkw('read_only')),seg,said,slot,D.updated_at?el('p','vx-fine',bkw('last',{at:day(D.updated_at)})):null]);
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
/** One booked line in words: the account, the VAT, the cost centre. */
const bkLine=(l,own,cur)=>{const acct=l.own_account||own.account.map[l.account]||l.account,nm=((own.account.codes.find((c)=>c.code===acct))||{}).name||(typeof ACCT==='object'&&ACCT[l.account])||'';
  return el('div','bk-line',[el('span','',[el('b','',acct+(nm?' '+nm:'')),el('span','vx-sub',[l.vat_code?bkVat(l.vat_code):bkw('b_none'),own.cost_centre.map[l.cost_centre]||l.cost_centre].filter(Boolean).join(' · '))]),el('span','num bk-amt',l.vat_cents?bkw('b_net',{net:vxMoney(cur,l.net_cents),vat:vxMoney(cur,l.vat_cents)}):bkw('b_novat',{net:vxMoney(cur,l.net_cents)}))])};
/** The card on a bill's own page: how it is booked, the change, and the bookings before it. Null where there is nothing to say. */
async function bookingCard(id,moved){
  if(!await engineStatus())return null;
  const [B,D,who]=await Promise.all([api('/v1/engine/invoices/'+encodeURIComponent(id)+'/booking').catch((e)=>{if(e instanceof Expired)throw e;return null}),api('/v1/books/codes'),me()]);
  if(!B||!B.lines.length)return null;
  const card=el('section','card panel bk-card'),own=D.own;
  const option=(v,text)=>{const o=el('option','',text);o.value=v;return o};
  function form(){
    const lines=B.lines.map((l,i)=>{
      const a=el('select','field'),v=el('select','field'),c=el('select','field');
      // The company's own accounts when it keeps a list; Purser's otherwise. What it is booked to now stays first when it is not among them.
      if(own.account.codes.length){const now=l.own_account||own.account.map[l.account];if(!now)a.append(option('p:'+l.account,l.account+' '+((D.ours.account.find((x)=>x.code===l.account)||{}).name||'')));
        for(const x of own.account.codes)a.append(option('o:'+x.code,x.code+(x.name?' '+x.name:'')));a.value=now?'o:'+now:'p:'+l.account}
      else{for(const x of D.ours.account.filter((y)=>y.cost))a.append(option('p:'+x.code,x.code+' '+bkOurs('account',x)));a.value='p:'+l.account}
      const near=(r)=>Math.abs(Math.round(l.net_cents*r/100)-l.vat_cents)<=Math.min(5,1+Math.floor(l.net_cents/100));
      if(!l.vat_code)v.append(option('',bkw('b_none')));
      // Only codes this line can have: a rate the bill charges, or one without VAT. The engine checks it again.
      for(const x of D.ours.vat)if(x.code.charAt(0)==='P'&&(l.vat_cents?/^P(21|9)N?$|^PF_/.test(x.code)&&near(x.rate):!/^P(21|9)N?$|^PF_/.test(x.code))||x.code===l.vat_code)v.append(option(x.code,bkVat(x.code,x.name)));
      if(l.vat_cents&&!near(21)&&!near(9)){v.append(option('P9+P21',bkw('b_both')),option('P9N+P21N',bkw('b_both_n')))}
      v.value=l.vat_code||'';
      const cc=own.cost_centre.codes.length?own.cost_centre.codes:D.ours.cost_centre,nowC=own.cost_centre.map[l.cost_centre]||l.cost_centre;
      if(!cc.some((x)=>x.code===nowC))c.append(option(l.cost_centre,l.cost_centre));for(const x of cc)c.append(option(x.code===nowC?l.cost_centre:x.code,x.code+(x.name?' '+x.name:'')));c.value=l.cost_centre;
      return {l,a,v,c,box:el('fieldset','bk-edit',[el('legend','',(B.lines.length>1?bkw('b_line',{n:i+1})+' · ':'')+(l.vat_cents?bkw('b_net',{net:vxMoney(B.currency,l.net_cents),vat:vxMoney(B.currency,l.vat_cents)}):bkw('b_novat',{net:vxMoney(B.currency,l.net_cents)}))),l.description?el('p','vx-sub',l.description):null,el('div','form-row',[fld(bkw('b_acct'),a),fld(bkw('b_vat'),v),fld(bkw('b_cc'),c)])])}});
    const why=el('input','field');why.maxLength=200;why.placeholder=bkw('b_why_ph');why.autocomplete='off';const out=el('div','');out.setAttribute('role','status');
    const save=btn(bkw('b_save'),'primary','check'),stop=btn(bkw('b_stop'),'');stop.onclick=()=>show();
    const month=(B.closed_through&&B.issued&&B.issued<=B.closed_through)?bkw('b_closed',{m:bkMonth(B.issued),p:bkMonth(B.posts_in)}):bkw('b_lands',{m:bkMonth(B.posts_in)});
    save.onclick=async()=>{if(!why.value.trim()){why.focus();why.setAttribute('aria-invalid','true');return}save.disabled=true;out.replaceChildren();
      const said=lines.filter((x)=>x.a.dataset.was!==x.a.value+'|'+x.v.value+'|'+x.c.value).map((x)=>({line_no:x.l.line_no,...(x.a.value.startsWith('o:')?{own_account:x.a.value.slice(2)}:{account:x.a.value.slice(2),own_account:null}),cost_centre:x.c.value,vat_code:x.v.value||null}));
      try{if(!said.length){show();return}Object.assign(B,await api('/v1/engine/invoices/'+encodeURIComponent(id)+'/booking',{method:'POST',body:{reason:why.value.trim(),lines:said}}));show(note(bkw('b_done'),'ok'));if(moved)await moved()}
      catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{save.disabled=false}};
    for(const x of lines)x.a.dataset.was=x.a.value+'|'+x.v.value+'|'+x.c.value;
    card.replaceChildren(el('h2','',bkw('b_go')),...lines.map((x)=>x.box),fld(bkw('b_why'),why),el('p','vx-fine',month+' '+bkw('b_only')),el('div','row2',[save,stop]),out);
    lines[0].a.focus()}
  function show(told){
    const go=bkMay(who)&&B.in_books?btn(bkw('b_go'),''):null;if(go)go.onclick=form;
    const was=B.changes.length?el('details','bk-was',[el('summary','',bkw('b_was')+' ('+B.changes.length+')'),...B.changes.slice().reverse().map((x)=>el('div','bk-old',[el('p','vx-fine',bkw('b_by',{by:x.by,at:day(x.at),why:x.reason})),...x.before.map((l)=>bkLine(l,own,B.currency))]))]):null;
    const link=el('a','',bkw('b_list'));link.href='#/books/codes';
    card.replaceChildren(...[el('h2','',B.in_books?bkw('b_h'):bkw('b_h_not')),B.in_books?null:el('p','vx-fine',bkw('b_not')),...(B.in_books?B.lines.map((l)=>bkLine(l,own,B.currency)):[]),told||null,go?el('div','row2',[go,link]):null,was].filter(Boolean))}
  show();return card}
/** On the Books page, under the files: how many bills are not in them, and the way to the codes. */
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
.bk-kind .row2 { margin-top: 14px; }
.signed-in .bk .form-row input[type=file].field { height: 44px; padding: 9px 12px; }
.bk-our { min-width: 0; overflow-wrap: anywhere; hyphens: auto; }
.bk-line { display: flex; justify-content: space-between; gap: 14px; padding: 9px 0; border-top: 1px solid var(--border); }
.bk-line b { font-weight: 600; }
.bk-edit { border: 0; margin: 0 0 12px; padding: 0; min-width: 0; } .bk-edit legend { padding: 0; font-weight: 600; }
.bk-edit .form-row > div { flex-basis: 100%; }
.bk-card .row2 { align-items: center; }
.bk-was { margin-top: 12px; } .bk-was summary { cursor: pointer; color: var(--accent); }
@media (max-width: 640px) {
  .bk-row { grid-template-columns: minmax(0, 1fr) auto; } .bk-row > .ic { display: none; } .bk-why { grid-column: 1 / -1; }
  .bk-pair { grid-template-columns: minmax(0, 1fr) minmax(110px, 45%); }
  .bk-line { flex-direction: column; gap: 2px; }
}
`;
