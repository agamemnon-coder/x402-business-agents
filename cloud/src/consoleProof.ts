// The console's own part for "Proof of a period" (24 Dec 2026; ./proofPeriod.ts), on top of Records, Monthly, for an
// owner: choose a month, a quarter or a year, and the page makes the file part by part and gives its download; beside it
// the auditor's link (POST /v1/headless/auditor-links), shown once and stopped here. English and Dutch beside each other.
// Text is text, never HTML.
export const PROOF_WORDS = {
  en: {
    h: "Proof of a period", p: "One file with every payment and how it was approved, with the passkey's signature where a person signed, the rules that changed, what was held, who had access, and the log. An auditor can check it without Purser.",
    pick: "Period", months: "Month", quarters: "Quarter", years: "Year", quarter: "Quarter {q}, {y}", b: "Make the file", busy: "Making the file: part {n} of {of}. Keep this page open.",
    ready: "Your file is ready: {n} files, {size}.", signed: "Its list of files is signed by your company's key.", unsigned: "It carries hashes, not a signature.",
    b_get: "Download", once: "The download works once, for 15 minutes. After that, make the file again.", care: "It holds names and bank details. Every owner is told that you made it. It is not an audit opinion.",
    broken: "No file was made: your audit log does not add up. Do not repair anything yourself. Write to Purser.", large: "This period is too large for one file. Choose a quarter or a month.", none: "There is nothing to prove yet: your company has no payments in Purser.", again: "This file is no longer being made. Start again.", untold: "We could not write down for the other owners that you made this file. So you do not get it now. Try again in a moment.",
    link_h: "A link for your auditor", link_p: "Your auditor can read each payment's number, status and hash, and the exact terms of what your agents asked for, without an account. It is data, not pages: useful for someone who checks with software.",
    who: "For whom", who_ph: "Year-end audit", days: "Works for", day_n: "{n} days", link_b: "Make a link", link_once: "Copy this link now. We show it once.", until: "It works until {at}. Anyone who has it can read this, so send it only to your auditor.", copy: "Copy", copied: "Copied", stop: "Stop this link", stopped: "Stopped. The link no longer works.", need: "Write down for whom it is.",
    x_me: "Their own data", x_person: "Someone's data", x_access: "Who has access", x_books: "The books", x_all: "The whole company", x_pays: "All payments", x_pilot: "The pilot's report", x_inc: "Incidents", x_other: "Company data", x_key: "a key",
  },
  nl: {
    h: "Bewijs van een periode", p: "Eén bestand met elke betaling en hoe die is goedgekeurd, met de handtekening van de passkey waar een mens tekende, de regels die veranderden, wat werd tegengehouden, wie toegang had, en het logboek. Een accountant kan het controleren zonder Purser.",
    pick: "Periode", months: "Maand", quarters: "Kwartaal", years: "Jaar", quarter: "Kwartaal {q}, {y}", b: "Maak het bestand", busy: "Het bestand wordt gemaakt: deel {n} van {of}. Laat deze pagina open.",
    ready: "Je bestand is klaar: {n} bestanden, {size}.", signed: "De lijst met bestanden is getekend met de sleutel van je bedrijf.", unsigned: "Er staan hashes in, geen handtekening.",
    b_get: "Downloaden", once: "Downloaden kan één keer, binnen 15 minuten. Maak daarna het bestand opnieuw.", care: "Er staan namen en bankgegevens in. Elke eigenaar krijgt bericht dat jij het maakte. Het is geen oordeel van een accountant.",
    broken: "Er is geen bestand gemaakt: je logboek klopt niet. Herstel zelf niets. Schrijf Purser.", large: "Deze periode is te groot voor één bestand. Kies een kwartaal of een maand.", none: "Er is nog niets te bewijzen: je bedrijf heeft geen betalingen in Purser.", again: "Dit bestand wordt niet meer gemaakt. Begin opnieuw.", untold: "We konden voor de andere eigenaren niet opschrijven dat je dit bestand maakte. Daarom krijg je het nu niet. Probeer het zo opnieuw.",
    link_h: "Een link voor je accountant", link_p: "Je accountant ziet van elke betaling het nummer, de status en de hash, en precies wat je agents vroegen, zonder account. Het zijn gegevens, geen pagina's: handig voor wie met software controleert.",
    who: "Voor wie", who_ph: "Jaarcontrole", days: "Werkt", day_n: "{n} dagen", link_b: "Maak een link", link_once: "Kopieer deze link nu. We tonen hem één keer.", until: "De link werkt tot {at}. Iedereen die hem heeft, kan dit lezen. Stuur hem dus alleen naar je accountant.", copy: "Kopiëren", copied: "Gekopieerd", stop: "Stop deze link", stopped: "Gestopt. De link werkt niet meer.", need: "Schrijf op voor wie de link is.",
    x_me: "Eigen gegevens", x_person: "Gegevens van iemand", x_access: "Wie toegang heeft", x_books: "De boeken", x_all: "Het hele bedrijf", x_pays: "Alle betalingen", x_pilot: "Het verslag van de pilot", x_inc: "Incidenten", x_other: "Bedrijfsgegevens", x_key: "een sleutel",
  },
};
const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const PROOF_JS = String.raw`
${/* --- Proof of a period (cloud/src/consoleProof.ts) ------------------------------------------------------------------------ */""}
const PF_W=` + json(PROOF_WORDS) + String.raw`;
const pfw=(k,v)=>{let s=PF_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/** What an export held, in words: never the address it was read at. */ ""}
const PF_X={'POST /v1/records/proof':'h','GET /v1/me/data':'x_me','GET /v1/users/{id}/data':'x_person','GET /v1/access-review.csv':'x_access','GET /v1/export':'x_all','POST /v1/export/staged':'x_all','GET /v1/export/download/{id}/{part}':'x_all','GET /v1/export/csv/{format}/{kind}':'x_books','POST /v1/books/files':'x_books','GET /v1/books/files/{n}/file':'x_books','GET /v1/invoices/{id}/ubl':'x_books','GET /v1/transactions/export.csv':'x_pays','GET /v1/engine/export':'x_all','GET /v1/engine/export.pdf':'x_all','GET /v1/sandbox/report.pdf':'x_pilot','GET /v1/sandbox/accountant.pdf':'x_pilot','GET /v1/sandbox/end.pdf':'x_pilot','GET /v1/sandbox/time.pdf':'x_pilot','GET /v1/incident/{id}/register.csv':'x_inc'};
const pfExport=(route)=>pfw(PF_X[route]||'x_other');
${/** The periods to choose from: the last 12 months, the last 4 quarters, this year and the last. Pure. */ ""}
function pfPeriods(now){
  const y=now.getUTCFullYear(),m=now.getUTCMonth(),q=Math.floor(m/3),mo=[],qu=[];
  for(let i=0;i<12;i++){const d=new Date(Date.UTC(y,m-i,1));mo.push(d.toISOString().slice(0,7))}
  for(let i=0;i<4;i++){const n=y*4+q-i;qu.push(Math.floor(n/4)+'-Q'+(n%4+1))}
  return {months:mo,quarters:qu,years:[String(y),String(y-1)]}}
const pfName=(p)=>/Q/.test(p)?pfw('quarter',{q:p.slice(6),y:p.slice(0,4)}):p.length===7?recMonth(p):p;
const pfSize=(n)=>n<1e6?Math.max(1,Math.round(n/1e3))+' kB':(n/1e6).toLocaleString(NL?'nl-NL':'en-GB',{maximumFractionDigits:1})+' MB';
${/** Why it stopped, in the page's words. */ ""}
const pfWhy=(e)=>({chain_broken:pfw('broken'),too_large:pfw('large'),no_engine:pfw('none'),ended:pfw('again'),not_found:pfw('again'),not_told:pfw('untold')})[e.code]||e.message;
function pfFile(){
  const sel=el('select','field'),P=pfPeriods(new Date());
  for(const k of ['months','quarters','years']){const g=document.createElement('optgroup');g.label=pfw(k);for(const p of P[k]){const o=el('option','',pfName(p));o.value=p;g.append(o)}sel.append(g)}
  ${/* The month before this one is whole: that is what a firm asks for first. */""}
  sel.value=P.months[1];
  const go=btn(pfw('b'),'primary','file-text'),out=el('div','');go.id='rec-proof';out.setAttribute('role','status');
  go.onclick=async()=>{go.disabled=sel.disabled=true;out.replaceChildren();
    try{let r=await api('/v1/records/proof',{method:'POST',body:{period:sel.value,lang:NL?'nl':'en'}});const id=r.id;
      for(;;){out.replaceChildren(el('p','',pfw('busy',{n:Math.min(r.done+1,r.of),of:r.of})));r=await api('/v1/records/proof/'+encodeURIComponent(id)+'/next',{method:'POST'});if(r.status==='ready')break}
      const a=el('a','btn primary',[ic('download'),pfw('b_get')]);a.href=r.url;a.setAttribute('download','');a.rel='noreferrer';
      ${/* Good once: after the click the button goes, and the line under it says what to do. */""}
      a.onclick=()=>setTimeout(()=>a.remove(),0);
      out.replaceChildren(el('div','pf-ready',[el('b','',pfw('ready',{n:r.files,size:pfSize(r.bytes)})),el('p','',pfw(r.signed?'signed':'unsigned')),a,el('p','',pfw('once'))]))}
    catch(e){if(e instanceof Expired)return;out.replaceChildren(note(pfWhy(e),'bad'))}finally{go.disabled=sel.disabled=false}};
  return el('section','rec-sec rec-sum pf',[el('h2','',pfw('h')),el('p','',pfw('p')),el('div','pf-row',[fld(pfw('pick'),sel),go]),out,el('p','',pfw('care'))])}
function pfLink(){
  const who=el('input','field');who.placeholder=pfw('who_ph');who.maxLength=80;
  const days=el('select','field');for(const n of [7,14,30]){const o=el('option','',pfw('day_n',{n}));o.value=String(n);days.append(o)}
  const go=btn(pfw('link_b')),out=el('div','');go.id='rec-auditor';out.setAttribute('role','status');
  go.onclick=async()=>{const label=who.value.trim();if(!label){out.replaceChildren(note(pfw('need'),'bad'));who.focus();return}go.disabled=true;out.replaceChildren();
    try{const r=await api('/v1/headless/auditor-links',{method:'POST',body:{days:Number(days.value),label}});
      const copy=btn(pfw('copy'),'primary','copy'),stop=btn(pfw('stop'),'','x');
      copy.onclick=async()=>{try{await navigator.clipboard.writeText(r.url);copy.replaceChildren(ic('circle-check'),pfw('copied'))}catch(e){}};
      stop.onclick=async()=>{stop.disabled=true;try{await api('/v1/headless/auditor-links/'+encodeURIComponent(r.id)+'/revoke',{method:'POST'});out.replaceChildren(note(pfw('stopped'),'ok'))}catch(e){if(e instanceof Expired)return;stop.disabled=false;out.append(note(e.message,'bad'))}};
      out.replaceChildren(el('div','pf-ready',[el('b','',pfw('link_once')),el('code','cmd',r.url),el('div','acts',[copy,stop]),el('p','',pfw('until',{at:recDay(r.expires_at)}))]))}
    catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{go.disabled=false}};
  return el('section','rec-sec rec-sum pf',[el('h2','',pfw('link_h')),el('p','',pfw('link_p')),el('div','pf-row',[fld(pfw('who'),who),fld(pfw('days'),days),go]),out])}
${/** On top of Records, Monthly: an owner's alone. */ ""}
const pfCards=(owner)=>owner?[pfFile(),pfLink()]:[];
`;

export const PROOF_CSS = `
#view .pf { display: grid; gap: 14px; margin: 0 0 20px; } #view .pf > * { margin: 0; } #view .pf p { margin: 0; line-height: 1.5; max-width: 72ch; }
.pf-row { display: flex; flex-wrap: wrap; gap: 12px 16px; align-items: flex-end; } .pf-row .btn { margin: 0; } .pf [role=status]:empty { display: none; }
.pf-ready { display: grid; gap: 10px; justify-items: start; border: 1px solid var(--border); border-radius: 12px; padding: 16px 18px; } .pf-ready .cmd { max-width: 100%; overflow-wrap: anywhere; white-space: pre-wrap; } .pf-ready .btn { margin: 0; } .pf-ready .acts { display: flex; flex-wrap: wrap; gap: 8px; }
@media (max-width: 760px) { .pf-row > * { flex: 1 1 100%; } .pf-row .btn, .pf-ready .btn { min-height: 44px; } }
`;
