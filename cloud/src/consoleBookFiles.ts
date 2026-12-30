// "Files for your bookkeeping" (#/books/files, 30 Dec 2026; ./bookFiles.ts, docs/connections.md): which package, what, and since
// when; what will be in the file and what will not, with the reason, before anything is made; and the earlier files, with who
// made them. What an earlier file held is left out by itself, so nothing is booked twice. Names are set as text, never as markup.
//
// The script goes into the console after ./consoleBookCodes.ts and uses its parts (vxw, bkw, bkMay) and the console's.

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const BOOK_FILES_WORDS = {
  en: {
    h: "Files for your bookkeeping", lede: "Make a file, and import it in your bookkeeping package. Purser remembers what was in each file, so nothing goes in twice.", back: "Books", open: "Make a file",
    pack: "Your package", exact: "Exact Online", xero: "Xero", quickbooks: "QuickBooks Online", lines: "Another package, CSV", ubl: "Moneybird, e-Boekhouden or another package, UBL", ubl_s: "One UBL file per invoice and credit note, with the supplier's PDF inside, in a ZIP. Upload or mail them to your package. Purser is not the supplier and says so in each file.", form: "No day, or a VAT rate Purser does not know: enter these by hand",
    what: "What goes in", bills: "Invoices and credit notes", bills_s: "What you bought, for the purchase journal.", journals: "Everything else", journals_s: "Payments, bank costs and other entries, as journals. The purchases are left out: they are in the other file.", all: "Everything as journals", all_s: "Only when your package has no purchase journal. Never beside the file with invoices, or every purchase is in twice.",
    which: "Which ones", first: "Everything so far", fresh: "New since the last file", period: "A period", from: "From", to: "To", again: "Also what was in an earlier file", again_s: "Only if that file was never imported.",
    n_bill: "1 invoice", n_bills: "{n} invoices", n_credit: "1 credit note", n_credits: "{n} credit notes", n_entry: "1 entry", n_entries: "{n} entries", and: " and ", holds: "In the file: {x}.", none: "There is nothing to put in this file.", make: "Make the file", made: "File {n} is made and downloaded.", looking: "Looking …",
    left_h: "Not in the file", held: "Still stopped by a check", unaccepted: "Credit notes nobody accepted yet", code: "Without a code", sum: "Lines that are not the total", currency: "Not in euros, and this file cannot name a currency: book them by hand", format: "Credit notes: QuickBooks takes none from a file, so enter them there by hand", in_bills: "Purchases: they are in the file with invoices", before: "Were in an earlier file", changed: "Changed since the file they were in: put them right in your package by hand", gone: "No longer in your books, but in an earlier file: take them out of your package by hand", sent: "Went to Xero through the link already",
    supplier: "Supplier without a code in your package", ask_h: "Asked once", ask_p: "Exact Online refuses a row without these codes. Purser fills them in from now on.", purchase: "Code of your purchase journal in Exact", memorial: "Code of your general journal in Exact", sup: "Code of {v} in Exact", c_save: "Save codes", c_saved: "Saved.", c_h: "Codes of your package", c_p: "What your package calls its journals and your suppliers.", c_none: "No supplier has a code yet. Purser asks for one when it is needed.", c_sup: "Code of {v}", c_empty: "Fill in at least one code.",
    also: "{n} of these were in a file for {x} too. Make this one only for another administration, or they are in twice.",
    more: "and {n} more", codes: "Your accounts and codes", who: "An owner, the accountant or the AP clerk makes a file. You can download the ones below.", demo: "Download", old_h: "Earlier files", old_none: "No file was made yet.", by: "{by}, {at}", since: "new since the last one", span: "{a} to {b}", get: "Download", old_more: "The newest 20 are shown.", not_in: "{n} not in it",
    gone_by: "someone who no longer has access here", erased: "an erased person",
  },
  nl: {
    h: "Bestanden voor je boekhouding", lede: "Maak een bestand en importeer het in je boekhoudpakket. Purser onthoudt wat er in elk bestand zat, dus niets gaat er twee keer in.", back: "Boeken", open: "Maak een bestand",
    pack: "Je pakket", exact: "Exact Online", xero: "Xero", quickbooks: "QuickBooks Online", lines: "Een ander pakket, CSV", ubl: "Moneybird, e-Boekhouden of een ander pakket, UBL", ubl_s: "Eén UBL-bestand per factuur en creditnota, met de PDF van de leverancier erin, samen in een ZIP. Upload of mail ze naar je pakket. Purser is niet de leverancier en zegt dat in elk bestand.", form: "Zonder datum, of met een btw-tarief dat Purser niet kent: voer deze met de hand in",
    what: "Wat erin gaat", bills: "Facturen en creditnota's", bills_s: "Wat je inkocht, voor het inkoopboek.", journals: "Al het andere", journals_s: "Betalingen, bankkosten en andere boekingen, als memoriaal. De inkopen staan er niet in: die zitten in het andere bestand.", all: "Alles als memoriaal", all_s: "Alleen als je pakket geen inkoopboek heeft. Nooit naast het bestand met facturen, anders staat elke inkoop er twee keer in.",
    which: "Welke", first: "Alles tot nu toe", fresh: "Nieuw sinds het laatste bestand", period: "Een periode", from: "Van", to: "Tot en met", again: "Ook wat al in een eerder bestand zat", again_s: "Alleen als dat bestand nooit geïmporteerd is.",
    n_bill: "1 factuur", n_bills: "{n} facturen", n_credit: "1 creditnota", n_credits: "{n} creditnota's", n_entry: "1 boeking", n_entries: "{n} boekingen", and: " en ", holds: "In het bestand: {x}.", none: "Er is niets om in dit bestand te zetten.", make: "Maak het bestand", made: "Bestand {n} is gemaakt en gedownload.", looking: "Even kijken …",
    left_h: "Niet in het bestand", held: "Nog tegengehouden door een controle", unaccepted: "Creditnota's die nog niemand accepteerde", code: "Zonder code", sum: "De regels zijn samen niet het totaal", currency: "Niet in euro, en dit bestand kan geen valuta noemen: boek ze met de hand", format: "Creditnota's: QuickBooks neemt ze niet uit een bestand, dus voer ze daar met de hand in", in_bills: "Inkopen: die zitten in het bestand met facturen", before: "Zaten al in een eerder bestand", changed: "Gewijzigd na het bestand waar ze in zaten: verbeter ze met de hand in je pakket", gone: "Niet meer in je boeken, wel in een eerder bestand: haal ze met de hand uit je pakket", sent: "Al via de koppeling naar Xero gestuurd",
    supplier: "Leverancier zonder code in je pakket", ask_h: "Dit vragen we één keer", ask_p: "Exact Online weigert een regel zonder deze codes. Purser vult ze voortaan in.", purchase: "Code van je inkoopboek in Exact", memorial: "Code van je memoriaal in Exact", sup: "Code van {v} in Exact", c_save: "Codes opslaan", c_saved: "Opgeslagen.", c_h: "Codes van je pakket", c_p: "Hoe je pakket zijn dagboeken en jouw leveranciers noemt.", c_none: "Nog geen leverancier heeft een code. Purser vraagt erom als het nodig is.", c_sup: "Code van {v}", c_empty: "Vul minstens één code in.",
    also: "{n} hiervan zaten ook in een bestand voor {x}. Maak dit bestand alleen voor een andere administratie, anders staan ze er twee keer in.",
    more: "en nog {n}", codes: "Jouw rekeningen en codes", who: "Een eigenaar, de accountant of de administratie maakt een bestand. De bestanden hieronder kun je downloaden.", demo: "Downloaden", old_h: "Eerdere bestanden", old_none: "Er is nog geen bestand gemaakt.", by: "{by}, {at}", since: "nieuw sinds het vorige", span: "{a} tot en met {b}", get: "Downloaden", old_more: "De nieuwste 20 staan hier.", not_in: "{n} niet erin",
    gone_by: "iemand die hier geen toegang meer heeft", erased: "een verwijderde persoon",
  },
} as const;

/** The server's refusals here (./bookFiles.ts), in Dutch: part of NL_PATTERNS (./consoleNl.ts). */
export const BOOK_FILES_NL: readonly (readonly [string, string])[] = [
  ["^there is nothing new since the last file$", "er is niets nieuws sinds het laatste bestand"],
  ["^there is nothing in this period that was not in an earlier file$", "in deze periode is er niets dat niet al in een eerder bestand zat"],
  ["^someone else made a file at the same moment: look again before you make one$", "iemand anders maakte op hetzelfde moment een bestand: kijk opnieuw voordat je er een maakt"],
  ["^this file can no longer be made exactly as it was: .+$", "dit bestand kan niet meer precies zo gemaakt worden: een factuur, een leverancier of een van je codes erin is daarna gewijzigd. Gebruik het bestand dat je toen downloadde"],
  ["^fill in the code of your (?:purchase|general) journal first: Exact refuses a file without it$", "vul eerst de code van je dagboek in: Exact weigert een bestand zonder die code"],
  ["^(\".*\") is not a code: up to 20 letters, digits, spaces and \\. _ / -, starting with a letter or a digit; nothing was saved$", "$1 is geen code: hoogstens 20 letters, cijfers, spaties en . _ / -, met een letter of cijfer vooraan; er is niets opgeslagen"],
  ["^this is more than one file holds \\((\\d+) invoices, or 20 MB of PDFs\\): choose a shorter period$", "dit is meer dan er in één bestand past ($1 facturen, of 20 MB aan pdf's): kies een kortere periode"],
  ["^this document is not in the books yet, or a line of it needs a code first$", "dit document staat nog niet in de boeken, of een regel mist eerst een code"],
  ["^this document has no day, no number or no VAT rate Purser knows, so it is not made into a UBL file$", "dit document heeft geen datum, geen nummer of geen btw-tarief dat Purser kent, dus er is geen UBL-bestand van te maken"],
  ["^the first day is after the last one$", "de eerste dag ligt na de laatste"], ["^a period has a first and a last day$", "een periode heeft een eerste en een laatste dag"],
];

export const BOOK_FILES_JS = String.raw`
${/* --- Files for the bookkeeping package (cloud/src/consoleBookFiles.ts) ------------------------------------------------- */""}
const BF_W=` + json(BOOK_FILES_WORDS) + String.raw`;
const bfw=(k,v)=>vxw(BF_W,k,v);
const BF_WHY=['changed','gone','supplier','code','sum','form','unaccepted','held','currency','format','sent','before','bills'],BF_CALM=['before','bills','sent'];
${/** How much is in a file, in words. */ ""}
const bfCount=(c)=>[c.bills?bfw(c.bills===1?'n_bill':'n_bills',{n:c.bills}):'',c.credits?bfw(c.credits===1?'n_credit':'n_credits',{n:c.credits}):'',c.entries?bfw(c.entries===1?'n_entry':'n_entries',{n:c.entries}):''].filter(Boolean).join(bfw('and'));
${/** What is not in it: a line per reason, with whose it is; what a person must do first, what is only as it should be last. */ ""}
function bfLeft(left,names){const ul=el('ul','bf-left');
  for(const k of BF_WHY){const x=left[k];if(!x)continue;const show=BF_CALM.includes(k)?[]:x.ids.slice(0,5),who=el('span','vx-sub');
    show.forEach((id,i)=>{if(i)who.append(' · ');if(/^\d+$/.test(id))who.append('#'+id);else{const a=el('a','',(names||{})[id]||id);a.href='#/invoices/'+encodeURIComponent(id);who.append(a)}});
    if(show.length&&x.n>show.length)who.append(' '+bfw('more',{n:x.n-show.length}));
    ul.append(el('li',BF_CALM.includes(k)?'calm':'',[ic(BF_CALM.includes(k)?'check':'triangle-alert'),el('span','',[bfw(k==='bills'?'in_bills':k)+': '+x.n,show.length?who:null])]))}
  return ul.children.length?el('div','bf-not',[el('h3','',bfw('left_h')),ul]):null}
${/** The codes a package needs, one field each; the fields that are filled in are saved, all at once. rows: [words, code, what it is: a journal's key, or {name}]. */ ""}
function bfCodes(rows,all,done){const out=el('div',''),fields=rows.map(([words,code,what])=>{const f=el('input','field');f.value=code;f.maxLength=20;f.autocomplete='off';return {f,what,was:code,box:fld(words,f)}}),save=btn(bfw('c_save'),'','check');out.setAttribute('role','status');
  save.onclick=async()=>{const now=fields.filter((x)=>all?x.f.value.trim()!==x.was:x.f.value.trim());if(!now.length){out.replaceChildren(note(bfw('c_empty'),'bad'));if(fields[0])fields[0].f.focus();return}save.disabled=true;out.replaceChildren();
    const body={journals:{},suppliers:[]};for(const x of now){if(x.what.name)body.suppliers.push({name:x.what.name,code:x.f.value.trim()});else body.journals[x.what]=x.f.value.trim()}
    try{await api('/v1/books/files/codes',{method:'POST',body});await done(out)}catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{save.disabled=false}};
  return [el('div','bf-codes',fields.map((x)=>x.box)),el('div','row2',[save]),out]}
${/* A package's name in a sentence. */""}
const bfPack=(f)=>f==='ubl'?'UBL':f==='lines'?'CSV':bfw(f);
const bfDay=(d)=>d.toISOString().slice(0,10);
${/** #/books/files. */ ""}
async function bookFilesView(q,told){
  const live=running();title(bfw('h'));CRUMB=bfw('h');
  const [D,who]=await Promise.all([api('/v1/books/files'),me()]),may=bkMay(who);if(!live())return;
  const back=el('a','back',[ic('arrow-left'),' '+bfw('back')]);back.href='#/books';
  const want=q&&q.get('f'),A={format:Object.keys(D.formats).includes(want)?want:D.files[0]?D.files[0].format:'exact',what:'bills',scope:'new',again:false};
  ${/* Last month first, where a period is asked for: what a bookkeeper closes. */""}
  const now=new Date(today+'T12:00:00Z');A.from=bfDay(new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-1,1)));A.to=bfDay(new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),0)));
  const said=el('div','',told||[]);said.setAttribute('role','status');
  const seen=el('div','bf-seen');seen.setAttribute('aria-live','polite');const go=btn(bfw(may?'make':'demo'),'primary','download');go.disabled=true;go.id='bf-go';
  const query=()=>'format='+A.format+'&what='+A.what+'&scope='+A.scope+(A.scope==='period'?'&from='+A.from+'&to='+A.to+(A.again?'&again=true':''):'');
  const ask=el('div','');let asked=0,asks='';
  const look=async()=>{const n=++asked;go.disabled=true;if(A.scope==='period'&&(!A.from||!A.to))return;seen.replaceChildren(el('p','vx-fine',bfw('looking')));
    try{const p=await api('/v1/books/files/preview?'+query());if(n!==asked)return;
      ${/* The same question is left alone: what somebody is typing stays. */""}
      if(may&&JSON.stringify(p.asks)!==asks){asks=JSON.stringify(p.asks);const rows=[...(p.asks.journal?[[bfw(p.asks.journal),'',p.asks.journal]]:[]),...p.asks.suppliers.map((v)=>[bfw('sup',{v}),'',{name:v}])];
        ask.replaceChildren(...(rows.length?[el('div','bf-ask',[el('h3','',bfw('ask_h')),el('p','vx-fine',bfw('ask_p')),...bfCodes(rows,false,look)])]:[]))}const some=p.bills+p.credits+p.entries>0;go.disabled=!some||may&&!!p.asks.journal;
      const b=form.querySelector('#bf-new');if(b)b.textContent=bfw(p.first?'first':'fresh');
      seen.replaceChildren(...[el('p','bf-in',some?bfw('holds',{x:bfCount(p)}):bfw('none')),...Object.entries(p.also).map(([f,n])=>note(bfw('also',{n,x:bfPack(f)}),'warn')),bfLeft(p.left,p.names)].filter(Boolean))}
    catch(e){if(n===asked&&!(e instanceof Expired))seen.replaceChildren(note(e.message,'bad'))}};
  const radio=(name,value,on,words,sub,id)=>{const r=el('input','');r.type='radio';r.name='bf-'+name;r.value=value;r.checked=on;const w=el('span','',words);if(id)w.id=id;r.onchange=()=>{A[name]=value;draw();look()};return el('label','bf-r',[r,el('span','',[w,sub?el('span','vx-sub',sub):null])])};
  const form=el('div','bf-form');
  const set=(h,kids)=>el('fieldset','bf-set',[el('legend','',h),...kids]);
  function draw(){
    const kinds=D.formats[A.format];if(!kinds.includes(A.what))A.what='bills';
    const parts=[set(bfw('pack'),[el('div','bf-packs',['exact','ubl','xero','quickbooks','lines'].map((f)=>radio('format',f,A.format===f,bfw(f)))),A.format==='ubl'?el('p','vx-fine',bfw('ubl_s')):null].filter(Boolean))];
    if(kinds.length>1)parts.push(set(bfw('what'),kinds.map((k)=>radio('what',k,A.what===k,bfw(k),bfw(k+'_s')))));
    const which=[radio('scope','new',A.scope==='new',bfw('fresh'),'','bf-new'),radio('scope','period',A.scope==='period',bfw('period'))];
    if(A.scope==='period'){const d=(k)=>{const i=el('input','field');i.type='date';i.value=A[k];i.max='2099-12-31';i.onchange=()=>{A[k]=i.value;look()};return fld(bfw(k),i)};
      const c=el('input','');c.type='checkbox';c.checked=A.again;c.id='bf-again';c.onchange=()=>{A.again=c.checked;look()};
      which.push(el('div','bf-span',[el('div','form-row',[d('from'),d('to')]),el('label','bf-r',[c,el('span','',[bfw('again'),el('span','vx-sub',bfw('again_s'))])])]))}
    parts.push(set(bfw('which'),which));
    const at=document.activeElement&&form.contains(document.activeElement)?[document.activeElement.name,document.activeElement.value]:null;form.replaceChildren(...parts);
    if(at&&at[0]){const f=[...form.querySelectorAll('input')].find((x)=>x.name===at[0]&&x.value===at[1]);if(f)f.focus()}}
  const get=(f)=>download('/v1/books/files/'+f.n+'/file',f.name);
  go.onclick=async()=>{go.disabled=true;said.replaceChildren();
    try{
      ${/* The demo company keeps no record: its visitor gets the file as it is, from the read API. */""}
      if(!may){if(A.format==='ubl'){said.replaceChildren(note(bfw('who')));go.disabled=false;return}await download('/v1/export/csv/'+A.format+'/'+A.what+(A.scope==='period'?'?from='+A.from+'&to='+A.to:''),'purser-'+A.what+'-'+A.format+'.csv');go.disabled=false;return}
      const r=await api('/v1/books/files',{method:'POST',body:Object.assign({format:A.format,what:A.what,scope:A.scope},A.scope==='period'?{from:A.from,to:A.to}:{},A.scope==='period'&&A.again?{again:true}:{})}),f=r.files.find((x)=>x.n===r.n);
      await get(f);await bookFilesView(new URLSearchParams('f='+A.format),note(bfw('made',{n:r.n}),'ok'))}
    catch(e){if(!(e instanceof Expired)){said.replaceChildren(note(e.message,'bad'));look()}}};
  const made=may||who.demo?el('section','vx-card rise bf',[form,ask,seen,el('div','row2',[go]),said]):el('p','vx-fine',bfw('who'));
  ${/* The codes that are kept, to change one: read when it is opened. */""}
  const kept=may?el('details','vx-card rise bf-kept',[el('summary','',bfw('c_h'))]):null;
  if(kept){const list=async(at)=>{const k=await api('/v1/books/files/codes'),rows=[...['purchase','memorial'].map((j)=>[bfw(j),k.journal[j]||'',j]),...k.suppliers.map((s)=>[bfw('c_sup',{v:s.name}),s.code,{name:s.name}])];
      kept.replaceChildren(...[kept.firstChild,el('p','vx-fine',bfw('c_p')),k.suppliers.length?null:el('p','vx-fine',bfw('c_none')),...bfCodes(rows,true,async()=>{await list(true);await look()}),at?note(bfw('c_saved'),'ok'):null].filter(Boolean))};
    kept.ontoggle=()=>{if(kept.open&&kept.children.length<2)list().catch((e)=>{if(!(e instanceof Expired))kept.append(note(e.message,'bad'))})}}
  const codes=el('a','',bfw('codes'));codes.href='#/books/codes';
  const rows=D.files.map((f)=>{const out=el('div','bf-out'),b=btn(bfw('get'),'mini','download'),n=Object.entries(f.left).filter(([k])=>!BF_CALM.includes(k)).reduce((s,[,x])=>s+x.n,0);out.setAttribute('role','status');b.setAttribute('aria-label',bfw('get')+' '+f.n);
    b.onclick=async()=>{b.disabled=true;out.replaceChildren();try{await get(f)}catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{b.disabled=false}};
    const by=f.by==='a person no longer here'?bfw('gone_by'):f.by==='an erased person'?bfw('erased'):f.by;
    return el('li','',[el('div','bf-f',[el('b','',f.n+'. '+bfPack(f.format)+', '+bfw(f.what).toLowerCase()),el('span','',[bfCount(f),f.scope==='new'?(D.more||D.files.some((x)=>x.format===f.format&&x.n<f.n)?bfw('since'):bfw('first').toLowerCase()):bfw('span',{a:nb(day(f.from)),b:nb(day(f.to))}),n?bfw('not_in',{n}):''].filter(Boolean).join(' · ')),el('span','vx-sub',bfw('by',{by,at:stamp(f.at)}))]),b,out])});
  const old=el('section','vx-card rise',[el('h2','',bfw('old_h')),rows.length?el('ul','bf-list',rows):el('p','vx-fine',bfw('old_none')),D.more?el('p','vx-fine',bfw('old_more')):null]);
  view().replaceChildren(el('div','vx',[back,head(bfw('h'),bfw('lede')),made,old,kept,el('p','bk-left',[codes])].filter(Boolean)));riseIn();
  if(may||who.demo){draw();await look()}else if(told)said.replaceChildren(told)}
`;

export const BOOK_FILES_CSS = `
.bf-set { border: 0; margin: 0 0 18px; padding: 0; min-width: 0; } .bf-set legend { padding: 0; margin: 0 0 4px; font-weight: 600; }
.bf-r { display: flex; gap: 10px; align-items: flex-start; padding: 10px 0; min-height: 44px; cursor: pointer; } .bf-r input { width: 18px; height: 18px; margin: 2px 0 0; flex: none; accent-color: var(--accent); } .bf-r > span { min-width: 0; } .signed-in #view .bf .bf-r .vx-sub { font-weight: 400; } .bf-r .vx-sub { display: block; max-width: 62ch; }
.bf-packs { display: flex; flex-wrap: wrap; gap: 0 22px; } .bf-span { padding: 2px 0 0 28px; }
.bf-seen { border-top: 1px solid var(--border); padding-top: 14px; min-height: 48px; } .bf-in { margin: 0; font-weight: 600; } .bf-not h3 { margin: 14px 0 4px; font-size: 14px; }
.bf-left { list-style: none; margin: 0; padding: 0; } .bf-left li { display: flex; gap: 8px; padding: 6px 0; } .bf-left .ic { flex: none; margin-top: 2px; color: var(--warn); } .bf-left .calm { color: var(--muted); } .bf-left .calm .ic { color: var(--muted); } .bf-left .vx-sub { display: block; overflow-wrap: anywhere; }
.bf-ask { border-top: 1px solid var(--border); padding: 14px 0 18px; } .bf-ask h3 { margin: 0 0 2px; font-size: 16px; } .bf-codes { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px 18px; margin-top: 12px; align-items: end; } .bf-kept summary { cursor: pointer; font-weight: 600; min-height: 28px; display: flex; align-items: center; justify-content: space-between; list-style: none; } .bf-kept summary::-webkit-details-marker { display: none; } .bf-kept summary::after { content: ""; width: 8px; height: 8px; margin-right: 4px; border: solid var(--muted); border-width: 0 2px 2px 0; transform: rotate(45deg); } .bf-kept[open] summary::after { transform: rotate(225deg); } .bf-kept .row2 { margin-top: 14px; }
.bf .row2 { margin-top: 14px; } .bf-list { list-style: none; margin: 0; padding: 0; } .bf-list li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 14px; align-items: center; padding: 12px 0; } .bf-list li + li { border-top: 1px solid var(--border); } .bf-f { display: grid; gap: 2px; min-width: 0; } .bf-f b { font-weight: 600; } .bf-out { grid-column: 1 / -1; } .bf-out:empty { display: none; }
@media (max-width: 640px) { .bf-packs { display: block; } .bf-span { padding-left: 0; } .bf .row2 .btn { width: 100%; min-height: 44px; } .bf-list li { grid-template-columns: minmax(0, 1fr); } .bf-list .btn { min-height: 44px; width: 100%; } }
`;
