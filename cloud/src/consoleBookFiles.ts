// "Files for your bookkeeping" (#/books/files, 30 Dec 2026; ./bookFiles.ts, docs/connections.md): which package, what, and since
// when; what will be in the file and what will not, with the reason, before anything is made; and the earlier files, with who
// made them. What an earlier file held is left out by itself, so nothing is booked twice. Names are set as text, never as markup.
//
// The script goes into the console after ./consoleBookCodes.ts and uses its parts (vxw, bkw, bkMay) and the console's.

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const BOOK_FILES_WORDS = {
  en: {
    h: "Files for your bookkeeping", lede: "Make a file, and import it in your bookkeeping package. Purser remembers what was in each file, so nothing goes in twice.", back: "Books", open: "Make a file",
    pack: "Your package", exact: "Exact Online", xero: "Xero", quickbooks: "QuickBooks Online", lines: "Another package",
    what: "What goes in", bills: "Invoices and credit notes", bills_s: "What you bought, for the purchase journal.", journals: "Everything else", journals_s: "Payments, bank costs and other entries, as journals. The purchases are left out: they are in the other file.", all: "Everything as journals", all_s: "Only when your package has no purchase journal. Never beside the file with invoices, or every purchase is in twice.",
    which: "Which ones", first: "Everything so far", fresh: "New since the last file", period: "A period", from: "From", to: "To", again: "Also what was in an earlier file", again_s: "Only if that file was never imported.",
    n_bill: "1 invoice", n_bills: "{n} invoices", n_credit: "1 credit note", n_credits: "{n} credit notes", n_entry: "1 entry", n_entries: "{n} entries", and: " and ", holds: "In the file: {x}.", none: "There is nothing to put in this file.", make: "Make the file", made: "File {n} is made and downloaded.", looking: "Looking …",
    left_h: "Not in the file", held: "Still stopped by a check", unaccepted: "Credit notes nobody accepted yet", code: "Without a code", sum: "Lines that are not the total", currency: "Not in euros, and this file cannot name a currency: book them by hand", format: "Credit notes: QuickBooks takes none from a file, so enter them there by hand", in_bills: "Purchases: they are in the file with invoices", before: "Were in an earlier file", changed: "Changed since the file they were in: put them right in your package by hand", gone: "No longer in your books, but in an earlier file: take them out of your package by hand", sent: "Went to Xero through the link already",
    more: "and {n} more", codes: "Your accounts and codes", who: "An owner, the accountant or the AP clerk makes a file. You can download the ones below.", demo: "Download", old_h: "Earlier files", old_none: "No file was made yet.", by: "{by}, {at}", since: "new since the last one", span: "{a} to {b}", get: "Download", old_more: "The newest 20 are shown.", not_in: "{n} not in it",
    gone_by: "someone who no longer has access here", erased: "an erased person",
  },
  nl: {
    h: "Bestanden voor je boekhouding", lede: "Maak een bestand en importeer het in je boekhoudpakket. Purser onthoudt wat er in elk bestand zat, dus niets gaat er twee keer in.", back: "Boeken", open: "Maak een bestand",
    pack: "Je pakket", exact: "Exact Online", xero: "Xero", quickbooks: "QuickBooks Online", lines: "Een ander pakket",
    what: "Wat erin gaat", bills: "Facturen en creditnota's", bills_s: "Wat je inkocht, voor het inkoopboek.", journals: "Al het andere", journals_s: "Betalingen, bankkosten en andere boekingen, als memoriaal. De inkopen staan er niet in: die zitten in het andere bestand.", all: "Alles als memoriaal", all_s: "Alleen als je pakket geen inkoopboek heeft. Nooit naast het bestand met facturen, anders staat elke inkoop er twee keer in.",
    which: "Welke", first: "Alles tot nu toe", fresh: "Nieuw sinds het laatste bestand", period: "Een periode", from: "Van", to: "Tot en met", again: "Ook wat al in een eerder bestand zat", again_s: "Alleen als dat bestand nooit geïmporteerd is.",
    n_bill: "1 factuur", n_bills: "{n} facturen", n_credit: "1 creditnota", n_credits: "{n} creditnota's", n_entry: "1 boeking", n_entries: "{n} boekingen", and: " en ", holds: "In het bestand: {x}.", none: "Er is niets om in dit bestand te zetten.", make: "Maak het bestand", made: "Bestand {n} is gemaakt en gedownload.", looking: "Even kijken …",
    left_h: "Niet in het bestand", held: "Nog tegengehouden door een controle", unaccepted: "Creditnota's die nog niemand accepteerde", code: "Zonder code", sum: "De regels zijn samen niet het totaal", currency: "Niet in euro, en dit bestand kan geen valuta noemen: boek ze met de hand", format: "Creditnota's: QuickBooks neemt ze niet uit een bestand, dus voer ze daar met de hand in", in_bills: "Inkopen: die zitten in het bestand met facturen", before: "Zaten al in een eerder bestand", changed: "Gewijzigd na het bestand waar ze in zaten: verbeter ze met de hand in je pakket", gone: "Niet meer in je boeken, wel in een eerder bestand: haal ze met de hand uit je pakket", sent: "Al via de koppeling naar Xero gestuurd",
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
  ["^the first day is after the last one$", "de eerste dag ligt na de laatste"], ["^a period has a first and a last day$", "een periode heeft een eerste en een laatste dag"],
];

export const BOOK_FILES_JS = String.raw`
${/* --- Files for the bookkeeping package (cloud/src/consoleBookFiles.ts) ------------------------------------------------- */""}
const BF_W=` + json(BOOK_FILES_WORDS) + String.raw`;
const bfw=(k,v)=>vxw(BF_W,k,v);
const BF_WHY=['changed','gone','code','sum','unaccepted','held','currency','format','sent','before','bills'],BF_CALM=['before','bills','sent'];
${/** How much is in a file, in words. */ ""}
const bfCount=(c)=>[c.bills?bfw(c.bills===1?'n_bill':'n_bills',{n:c.bills}):'',c.credits?bfw(c.credits===1?'n_credit':'n_credits',{n:c.credits}):'',c.entries?bfw(c.entries===1?'n_entry':'n_entries',{n:c.entries}):''].filter(Boolean).join(bfw('and'));
${/** What is not in it: a line per reason, with whose it is; what a person must do first, what is only as it should be last. */ ""}
function bfLeft(left,names){const ul=el('ul','bf-left');
  for(const k of BF_WHY){const x=left[k];if(!x)continue;const show=BF_CALM.includes(k)?[]:x.ids.slice(0,5),who=el('span','vx-sub');
    show.forEach((id,i)=>{if(i)who.append(' · ');if(/^\d+$/.test(id))who.append('#'+id);else{const a=el('a','',(names||{})[id]||id);a.href='#/invoices/'+encodeURIComponent(id);who.append(a)}});
    if(show.length&&x.n>show.length)who.append(' '+bfw('more',{n:x.n-show.length}));
    ul.append(el('li',BF_CALM.includes(k)?'calm':'',[ic(BF_CALM.includes(k)?'check':'triangle-alert'),el('span','',[bfw(k==='bills'?'in_bills':k)+': '+x.n,show.length?who:null])]))}
  return ul.children.length?el('div','bf-not',[el('h3','',bfw('left_h')),ul]):null}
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
  let asked=0;
  const look=async()=>{const n=++asked;go.disabled=true;if(A.scope==='period'&&(!A.from||!A.to))return;seen.replaceChildren(el('p','vx-fine',bfw('looking')));
    try{const p=await api('/v1/books/files/preview?'+query());if(n!==asked)return;const some=p.bills+p.credits+p.entries>0;go.disabled=!some;
      const b=form.querySelector('#bf-new');if(b)b.textContent=bfw(p.first?'first':'fresh');
      seen.replaceChildren(...[el('p','bf-in',some?bfw('holds',{x:bfCount(p)}):bfw('none')),bfLeft(p.left,p.names)].filter(Boolean))}
    catch(e){if(n===asked&&!(e instanceof Expired))seen.replaceChildren(note(e.message,'bad'))}};
  const radio=(name,value,on,words,sub,id)=>{const r=el('input','');r.type='radio';r.name='bf-'+name;r.value=value;r.checked=on;const w=el('span','',words);if(id)w.id=id;r.onchange=()=>{A[name]=value;draw();look()};return el('label','bf-r',[r,el('span','',[w,sub?el('span','vx-sub',sub):null])])};
  const form=el('div','bf-form');
  const set=(h,kids)=>el('fieldset','bf-set',[el('legend','',h),...kids]);
  function draw(){
    const kinds=D.formats[A.format];if(!kinds.includes(A.what))A.what='bills';
    const parts=[set(bfw('pack'),[el('div','bf-packs',['exact','xero','quickbooks','lines'].map((f)=>radio('format',f,A.format===f,bfw(f))))])];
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
      if(!may){await download('/v1/export/csv/'+A.format+'/'+A.what+(A.scope==='period'?'?from='+A.from+'&to='+A.to:''),'purser-'+A.what+'-'+A.format+'.csv');go.disabled=false;return}
      const r=await api('/v1/books/files',{method:'POST',body:Object.assign({format:A.format,what:A.what,scope:A.scope},A.scope==='period'?{from:A.from,to:A.to}:{},A.scope==='period'&&A.again?{again:true}:{})}),f=r.files.find((x)=>x.n===r.n);
      await get(f);await bookFilesView(new URLSearchParams('f='+A.format),note(bfw('made',{n:r.n}),'ok'))}
    catch(e){if(!(e instanceof Expired)){said.replaceChildren(note(e.message,'bad'));look()}}};
  const made=may||who.demo?el('section','vx-card rise bf',[form,seen,el('div','row2',[go]),said]):el('p','vx-fine',bfw('who'));
  const codes=el('a','',bfw('codes'));codes.href='#/books/codes';
  const rows=D.files.map((f)=>{const out=el('div','bf-out'),b=btn(bfw('get'),'mini','download'),n=Object.entries(f.left).filter(([k])=>!BF_CALM.includes(k)).reduce((s,[,x])=>s+x.n,0);out.setAttribute('role','status');b.setAttribute('aria-label',bfw('get')+' '+f.n);
    b.onclick=async()=>{b.disabled=true;out.replaceChildren();try{await get(f)}catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{b.disabled=false}};
    const by=f.by==='a person no longer here'?bfw('gone_by'):f.by==='an erased person'?bfw('erased'):f.by;
    return el('li','',[el('div','bf-f',[el('b','',f.n+'. '+bfw(f.format)+', '+bfw(f.what).toLowerCase()),el('span','',[bfCount(f),f.scope==='new'?(D.more||D.files.some((x)=>x.format===f.format&&x.n<f.n)?bfw('since'):bfw('first').toLowerCase()):bfw('span',{a:nb(day(f.from)),b:nb(day(f.to))}),n?bfw('not_in',{n}):''].filter(Boolean).join(' · ')),el('span','vx-sub',bfw('by',{by,at:stamp(f.at)}))]),b,out])});
  const old=el('section','vx-card rise',[el('h2','',bfw('old_h')),rows.length?el('ul','bf-list',rows):el('p','vx-fine',bfw('old_none')),D.more?el('p','vx-fine',bfw('old_more')):null]);
  view().replaceChildren(el('div','vx',[back,head(bfw('h'),bfw('lede')),made,old,el('p','bk-left',[codes])]));riseIn();
  if(may||who.demo){draw();await look()}else if(told)said.replaceChildren(told)}
`;

export const BOOK_FILES_CSS = `
.bf-set { border: 0; margin: 0 0 18px; padding: 0; min-width: 0; } .bf-set legend { padding: 0; margin: 0 0 4px; font-weight: 600; }
.bf-r { display: flex; gap: 10px; align-items: flex-start; padding: 10px 0; min-height: 44px; cursor: pointer; } .bf-r input { width: 18px; height: 18px; margin: 2px 0 0; flex: none; accent-color: var(--accent); } .bf-r > span { min-width: 0; } .signed-in .bf .bf-r { font-weight: 400; } .bf-r .vx-sub { display: block; max-width: 62ch; }
.bf-packs { display: flex; flex-wrap: wrap; gap: 0 22px; } .bf-span { padding: 2px 0 0 28px; }
.bf-seen { border-top: 1px solid var(--border); padding-top: 14px; min-height: 48px; } .bf-in { margin: 0; font-weight: 600; } .bf-not h3 { margin: 14px 0 4px; font-size: 14px; }
.bf-left { list-style: none; margin: 0; padding: 0; } .bf-left li { display: flex; gap: 8px; padding: 6px 0; } .bf-left .ic { flex: none; margin-top: 2px; color: var(--warn); } .bf-left .calm { color: var(--muted); } .bf-left .calm .ic { color: var(--muted); } .bf-left .vx-sub { display: block; overflow-wrap: anywhere; }
.bf .row2 { margin-top: 14px; } .bf-list { list-style: none; margin: 0; padding: 0; } .bf-list li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 14px; align-items: center; padding: 12px 0; } .bf-list li + li { border-top: 1px solid var(--border); } .bf-f { display: grid; gap: 2px; min-width: 0; } .bf-f b { font-weight: 600; } .bf-out { grid-column: 1 / -1; } .bf-out:empty { display: none; }
@media (max-width: 640px) { .bf-packs { display: block; } .bf-span { padding-left: 0; } .bf .row2 .btn { width: 100%; min-height: 44px; } .bf-list li { grid-template-columns: minmax(0, 1fr); } .bf-list .btn { min-height: 44px; width: 100%; } }
`;
