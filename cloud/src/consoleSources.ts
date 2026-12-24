// "Bills from a folder or mailbox", in the console (#/connections/sources; docs/integrations/bills-from-folders.md): for
// each provider one row, then the folder Purser reads, when it last looked, what it took in, and what it refused and
// why. An owner connects, chooses the folder and disconnects, each with a fresh passkey (the api helper asks for it).
// Names of folders and files are the company's own data: set as text, never as markup. The words are this file's own,
// in both languages.

export const SOURCES_WORDS = {
  en: {
    h: "Bills from a folder or mailbox", lead: "Purser takes in new bills from one folder you choose. It only reads. It never moves, changes or deletes anything.",
    fwd: "For e-mail, forwarding your bills to your Purser address is the simplest way: it gives Purser no access to your mailbox.",
    not_yet: "Not available yet", owner: "An owner connects this, with their passkey.", connect: "Connect", again: "Sign in again", choose: "Choose a folder", choose_mail: "Choose a mail folder", choose_label: "Choose a label", change: "Change the folder", off: "Disconnect",
    reads: "Reads: {folder}", no_folder: "Connected. Choose the folder with your bills.", last: "Last look: {when}", never: "Purser looks for the first time within a few minutes.", taken1: "1 bill taken in", taken: "{n} bills taken in", refused1: "1 file refused", refused: "{n} files refused",
    held: "Bills from a mailbox wait for a person, because Purser cannot check who sent them.",
    gmail_all: "Google's permission covers the whole mailbox. Purser reads only the label you choose.", outlook_all: "Microsoft's permission covers your whole mailbox. Purser reads only the folder you choose.", gdrive_all: "Google's permission covers all your Drive files. Purser reads only the folder you choose.", onedrive_all: "Microsoft's permission covers all your OneDrive files. Purser reads only the folder you choose.", sharepoint_all: "Your administrator first gives Purser read access to one site.", dropbox_all: "Purser sees only its own folder in your Dropbox, under Apps.",
    pick: "Which folder?", up: "Back to the top", open: "Open", use: "Use this one", none: "There is no folder here yet. Make one, then look again.", look: "Look again", close: "Cancel",
    link_gdrive: "Or paste the link to the folder", link_sharepoint: "Paste the address of your SharePoint site", link_go: "Look", existing: "Also take in what is already in it",
    chosen: "Purser now takes in new files from {folder}.", chosen_left1: "The file already there is left alone.", chosen_left: "The {n} files already there are left alone.", connected: "Connected. Choose the folder with your bills.", connected_kept: "Signed in again. Purser reads the same folder.", declined: "The sign-in was not finished. Nothing changed.",
    off_sure: "Stop taking in bills from {name}? The bills already in Purser stay.", off_yes: "Yes, disconnect", off_done: "Disconnected.", off_also: "Purser holds no access any more. Also remove Purser from the apps in your {app} account.",
    p_provider: "{name} does not answer now. Purser keeps trying.", p_sign_in: "{name} asks you to sign in again. Until then no new bills come in.", p_access: "{name} does not let Purser read this folder. Check who may read it, or choose another.", p_folder_gone: "The folder is not there any more. Choose another.", p_folder_full: "The folder holds more than 2,000 files. Make a folder for new bills and choose that one.",
    p_agreement: "Your company's agreement with Purser is not recorded yet. New bills come in once it is.", p_quota: "The number of bills Purser may take in is reached. The rest waits.", p_storage: "Your company's storage is full. The rest waits.", p_daily: "Today's limit for this folder is reached. The rest comes in tomorrow.", p_filing: "Purser could not file a bill just now. It tries again.",
    s_filed: "Taken in", s_partly: "Partly taken in", bill: "Bill {n}", s_duplicate: "Already in Purser", s_refused: "Refused", s_taking: "Being taken in", retry: "Try again", retried: "Purser tries it again within a few minutes.", signs: "You sign each bill from here yourself, whatever your limit, because others can put files here too.", files: "What came in last",
    e_too_often: "Too many tries. Try again in an hour.", e_state: "This sign-in was not started here, or it expired. Start again.", e_exchange: "The sign-in did not work. Nothing changed. Try again.", e_scope: "The right to read was not given. Start again and leave its box ticked.", e_no_refresh: "The sign-in was for a short time only. Start again.", e_account: "Purser could not see which account this is. Nothing changed.",
    e_customer_key_unavailable: "Your company's own key refuses Purser, so nothing changed. Check the key first.", e_sealing_key_unavailable: "This connection does not open any more. Connect again.", e_folder: "This is not a folder Purser can read. Choose one from the list.", e_folder_full: "This folder holds more than 2,000 files. Make a folder for new bills and choose that one.", e_folder_gone: "That folder is not there any more. Choose another.", e_access: "This account may not read there.", e_sign_in: "Sign in again first.", e_provider: "There was no answer. Try again shortly.", e_changed: "This connection changed meanwhile. Look again.", e_test_company: "A test company connects no folder or mailbox.", e_not_available: "Not available yet", e_not_connected: "Not connected any more.", e_not_owner: "Only an owner who still has access can connect this.", e_no_retry: "This file cannot be tried again. Look again.",
  },
  nl: {
    h: "Facturen uit een map of mailbox", lead: "Purser haalt nieuwe facturen op uit een map die je kiest. Het leest alleen. Het verplaatst, verandert of verwijdert nooit iets.",
    fwd: "Voor e-mail is doorsturen naar je Purser-adres het makkelijkst: Purser krijgt dan geen toegang tot je mailbox.",
    not_yet: "Nog niet beschikbaar", owner: "Een eigenaar koppelt dit, met zijn passkey.", connect: "Koppel", again: "Log opnieuw in", choose: "Kies een map", choose_mail: "Kies een mailmap", choose_label: "Kies een label", change: "Andere map", off: "Ontkoppel",
    reads: "Leest: {folder}", no_folder: "Gekoppeld. Kies de map met je facturen.", last: "Laatst gekeken: {when}", never: "Purser kijkt binnen een paar minuten voor het eerst.", taken1: "1 factuur opgehaald", taken: "{n} facturen opgehaald", refused1: "1 bestand geweigerd", refused: "{n} bestanden geweigerd",
    held: "Facturen uit een mailbox wachten op een mens, omdat Purser niet kan nagaan wie ze stuurde.",
    gmail_all: "De toestemming van Google geldt voor de hele mailbox. Purser leest alleen het label dat je kiest.", outlook_all: "De toestemming van Microsoft geldt voor je hele mailbox. Purser leest alleen de map die je kiest.", gdrive_all: "De toestemming van Google geldt voor al je Drive-bestanden. Purser leest alleen de map die je kiest.", onedrive_all: "De toestemming van Microsoft geldt voor al je OneDrive-bestanden. Purser leest alleen de map die je kiest.", sharepoint_all: "Je beheerder geeft Purser eerst leestoegang tot een site.", dropbox_all: "Purser ziet alleen zijn eigen map in je Dropbox, onder Apps.",
    pick: "Welke map?", up: "Terug naar boven", open: "Open", use: "Gebruik deze", none: "Hier is nog geen map. Maak er een en kijk opnieuw.", look: "Kijk opnieuw", close: "Annuleer",
    link_gdrive: "Of plak de link naar de map", link_sharepoint: "Plak het adres van je SharePoint-site", link_go: "Kijk", existing: "Haal ook op wat er al in staat",
    chosen: "Purser haalt nu nieuwe bestanden op uit {folder}.", chosen_left1: "Het bestand dat er al stond blijft met rust.", chosen_left: "De {n} bestanden die er al stonden blijven met rust.", connected: "Gekoppeld. Kies de map met je facturen.", connected_kept: "Opnieuw ingelogd. Purser leest dezelfde map.", declined: "Het inloggen is niet afgemaakt. Er is niets veranderd.",
    off_sure: "Geen facturen meer ophalen uit {name}? De facturen die al in Purser staan blijven.", off_yes: "Ja, ontkoppel", off_done: "Ontkoppeld.", off_also: "Purser heeft geen toegang meer. Verwijder Purser ook bij de apps in je {app}-account.",
    p_provider: "{name} antwoordt nu niet. Purser blijft het proberen.", p_sign_in: "{name} vraagt je opnieuw in te loggen. Tot dan komen er geen nieuwe facturen binnen.", p_access: "Purser mag deze map van {name} niet lezen. Kijk wie hem mag lezen, of kies een andere.", p_folder_gone: "De map is er niet meer. Kies een andere.", p_folder_full: "In de map staan meer dan 2.000 bestanden. Maak een map voor nieuwe facturen en kies die.",
    p_agreement: "De overeenkomst van je bedrijf met Purser is nog niet vastgelegd. Daarna komen nieuwe facturen binnen.", p_quota: "Het aantal facturen dat Purser mag ophalen is bereikt. De rest wacht.", p_storage: "De opslag van je bedrijf is vol. De rest wacht.", p_daily: "De daglimiet voor deze map is bereikt. De rest komt morgen binnen.", p_filing: "Purser kon een factuur nu niet opslaan. Het probeert het opnieuw.",
    s_filed: "Opgehaald", s_partly: "Deels opgehaald", bill: "Factuur {n}", s_duplicate: "Stond al in Purser", s_refused: "Geweigerd", s_taking: "Wordt opgehaald", retry: "Probeer opnieuw", retried: "Purser probeert het binnen een paar minuten opnieuw.", signs: "Elke factuur van hier teken je zelf, wat je limiet ook is, omdat anderen hier ook bestanden kunnen neerzetten.", files: "Wat er het laatst binnenkwam",
    e_too_often: "Te veel pogingen. Probeer het over een uur opnieuw.", e_state: "Dit inloggen is hier niet begonnen, of het is verlopen. Begin opnieuw.", e_exchange: "Het inloggen lukte niet. Er is niets veranderd. Probeer het opnieuw.", e_scope: "Het recht om te lezen is niet gegeven. Begin opnieuw en laat het vinkje staan.", e_no_refresh: "Het inloggen gold maar kort. Begin opnieuw.", e_account: "Purser kon niet zien welk account dit is. Er is niets veranderd.",
    e_customer_key_unavailable: "De eigen sleutel van je bedrijf weigert Purser, dus er is niets veranderd. Kijk eerst naar de sleutel.", e_sealing_key_unavailable: "Deze koppeling gaat niet meer open. Koppel opnieuw.", e_folder: "Deze map kan Purser niet lezen. Kies er een uit de lijst.", e_folder_full: "In deze map staan meer dan 2.000 bestanden. Maak een map voor nieuwe facturen en kies die.", e_folder_gone: "Die map is er niet meer. Kies een andere.", e_access: "Dit account mag daar niet lezen.", e_sign_in: "Log eerst opnieuw in.", e_provider: "Er kwam geen antwoord. Probeer het straks opnieuw.", e_changed: "Deze koppeling is intussen veranderd. Kijk opnieuw.", e_test_company: "Een testbedrijf koppelt geen map of mailbox.", e_not_available: "Nog niet beschikbaar", e_not_connected: "Niet meer gekoppeld.", e_not_owner: "Alleen een eigenaar die nog toegang heeft kan dit koppelen.", e_no_retry: "Dit bestand kan niet opnieuw. Kijk opnieuw.",
  },
} as const;
/** Purser's own reasons for refusing a file (./sources/look.ts), in Dutch; the inbox's longer ones stay as written. */
export const SOURCES_NOTES_NL: Record<string, string> = {
  "an e-mail in a folder: forward it to your Purser address instead": "een e-mail in een map: stuur hem door naar je Purser-adres",
  "not a PDF, photo or e-invoice": "geen PDF, foto of e-factuur",
  "not a PDF, photo or e-invoice, whatever its name says": "geen PDF, foto of e-factuur, wat de naam ook zegt",
  "larger than 15 MB": "groter dan 15 MB",
  "larger than 10 MB": "groter dan 10 MB",
  "a Google document, not a file: save it as a PDF in the folder": "een Google-document, geen bestand: bewaar het als pdf in de map",
  "the service did not hand it over for three days": "de dienst gaf het drie dagen niet",
  "Purser could not finish it for three days": "Purser kreeg het in drie dagen niet af",
  "the service does not let Purser read this file": "de dienst laat Purser dit bestand niet lezen",
  "the service did not find this file": "de dienst vond dit bestand niet",
  "the service did not hand it over": "de dienst gaf het niet",
  "could not be read": "kon niet gelezen worden",
  "Purser stopped each time it took this file in": "Purser stopte elke keer bij dit bestand",
  "the file is empty": "het bestand is leeg",
  "no invoice in this e-mail": "geen factuur in deze e-mail",
  "Purser had this file already": "Purser had dit bestand al",
  "its download leads to an address Purser does not follow": "de download leidt naar een adres dat Purser niet volgt",
};

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const SOURCES_JS = String.raw`
// --- Bills from a folder or mailbox (cloud/src/consoleSources.ts) --------------------------------------------------------
const BS_W=` + json(SOURCES_WORDS) + String.raw`,BS_N=` + json(SOURCES_NOTES_NL) + String.raw`;
const bsw=(k,v)=>{let s=BS_W[NL?'nl':'en'][k]??BS_W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const BS_P=['gdrive','onedrive','sharepoint','dropbox','outlook','gmail'];let bsNote=null;
const bsErr=(e)=>BS_W.en['e_'+e.code]?bsw('e_'+e.code):e.message;
const bsWhen=(iso)=>new Date(iso).toLocaleString(NL?'nl-NL':'en-GB',{dateStyle:'medium',timeStyle:'short'});
/** A reason in the reader's language, a mail that is partly in too (partWords in ./sources/store.ts); "after 5 tries" and the like stand behind the ones Purser gave up on. */
const bsNoted=(n)=>{if(!NL)return n;const q=/^(\d+) bills? (?:is|are) in(?:, (\d+) (?:is|are) not( yet)?|(; Purser does not know about the rest))?(?:: ([^]+))?$/.exec(n);
  if(q)return q[1]+(q[1]==='1'?' factuur is':' facturen zijn')+' binnen'+(q[2]?', '+q[2]+(q[3]?' nog':'')+' niet':q[4]?'; van de rest weet Purser het niet':'')+(q[5]?': '+bsNoted(q[5]):'');
  const m=/^(.*?)(?:(?: after|,) (\d+) (?:tries|times))?$/.exec(n);return m&&BS_N[m[1]]?BS_N[m[1]]+(m[2]?' ('+m[2]+' keer geprobeerd)':''):n};
/** Back from the provider: the code sits in the fragment, which no server sees, and leaves the history first. */
async function sourcesBack(q){
  const p=q.get('provider'),code=q.get('code'),state=q.get('state');history.replaceState(null,'','#/connections/sources');
  if(!BS_P.includes(p))return;
  if(!code||!state){bsNote=[p,bsw('declined'),'bad'];return}
  try{const r=await api('/v1/sources/'+p+'/finish',{method:'POST',body:{code,state}});bsNote=[p,bsw(r.folder_kept?'connected_kept':'connected'),'ok']}
  catch(e){if(e instanceof Expired)throw e;bsNote=[p,bsErr(e),'bad']}}
async function sourcesCard(m){
  const card=el('div','card panel set-card');card.id='sources';const may=m.kind==='session'&&m.scopes.includes('admin')&&!m.demo;
  if(!may){card.replaceChildren(el('h2','',bsw('h')),el('p','m',bsw('lead')),el('p','',bsw('owner')));return card}
  const said={};if(bsNote){said[bsNote[0]]=[bsNote[1],bsNote[2]];bsNote=null}
  async function draw(){
    const v=await api('/v1/sources');
    card.replaceChildren(el('h2','',bsw('h')),el('p','m',bsw('lead')),...(m.inbox?[el('p','m',bsw('fwd'))]:[]),...v.sources.map(row))}
  function row(s){
    const box=el('section','bs-row');box.dataset.source=s.provider;const status=el('div','bs-said');status.setAttribute('role','status');const tell=(text,tone)=>status.replaceChildren(...(text?[note(text,tone)]:[]));
    if(said[s.provider]){tell(...said[s.provider]);delete said[s.provider]}
    const run=(b,work)=>{b.onclick=async()=>{b.disabled=true;tell('');try{await work()}catch(e){if(!(e instanceof Expired))tell(bsErr(e),'bad')}finally{b.disabled=false}};return b};
    const act=(k,cls,work)=>{const b=run(btn(bsw(k),cls),work);b.dataset.act=k;b.setAttribute('aria-label',bsw(k)+': '+s.name);return b};
    const signIn=(k)=>act(k,k==='again'?'primary':'',async()=>{location.assign((await api('/v1/sources/'+s.provider+'/start',{method:'POST'})).url)});
    const kids=[],below=el('div','');
    if(s.status==='off'){
      kids.push(settingsRow(s.name,s.available?bsw(s.provider+'_all'):'',[s.available?signIn('connect'):el('span','set-val',bsw('not_yet'))]))}
    else{
      const mail=s.provider==='outlook'||s.provider==='gmail',pickWord=s.folder?'change':s.provider==='gmail'?'choose_label':mail?'choose_mail':'choose';
      const again=s.status==='again'&&s.available,sub=s.folder?bsw('reads',{folder:s.folder}):bsw('no_folder');
      kids.push(settingsRow(s.name,sub,[again?signIn('again'):s.available?act(pickWord,s.folder?'':'primary',()=>pick(null,null)):null,act('off','',async()=>sure())]));
      if(s.problem)kids.push(note(bsw('p_'+s.problem,{name:s.name}),s.problem==='provider'||s.problem==='filing'?'info':'warn'));
      if(s.folder){const n=(k,c)=>c===1?bsw(k+'1'):bsw(k,{n:c});
        kids.push(el('p','bs-now',s.last_look_at?[bsw('last',{when:bsWhen(s.last_look_at)}),n('taken',s.taken),...(s.refused?[n('refused',s.refused)]:[])].join(' · '):bsw('never')));
        kids.push(el('p','m',bsw(mail?'held':'signs')))}
      if((s.files||[]).length)kids.push(el('details','bs-files',[el('summary','',bsw('files')),el('ul','',s.files.map((f)=>{const ids=f.invoice_ids||[],to=(id,text)=>{const a=el('a','',text);a.href='#/invoices/'+encodeURIComponent(id);return a};const one=ids.length>1?null:ids[0]||f.invoice_id,name=one?to(one,f.name):el('b','',f.name),state=ids.length&&f.state==='refused'?'partly':f.state;
        return el('li','',[name,el('span','',bsw('s_'+state)+(f.note?': '+bsNoted(f.note):'')),ids.length>1?el('span','bs-bills',ids.map((id,i)=>to(id,bsw('bill',{n:i+1})))):null,f.again&&s.available?act('retry','sm',async()=>{await api('/v1/sources/'+s.provider+'/again',{method:'POST',body:{file:f.again}});said[s.provider]=[bsw('retried'),'ok'];await draw()}):null].filter(Boolean))}))]))}
    function sure(){const no=btn(bsw('close'),'');no.onclick=()=>below.replaceChildren();
      const yes=act('off_yes','danger',async()=>{const r=await api('/v1/sources/'+s.provider,{method:'DELETE'});said[s.provider]=[bsw('off_done')+(r.note?' '+bsw('off_also',{app:s.provider==='dropbox'?'Dropbox':s.provider==='gmail'||s.provider==='gdrive'?'Google':'Microsoft'}):''),'ok'];await draw()});
      below.replaceChildren(el('p','',bsw('off_sure',{name:s.name})),el('div','acts',[yes,no]));yes.focus()}
    /** The folders at the top, inside one, or by a pasted address; only choosing one changes anything. */
    async function pick(inside,link){
      const qs=inside?'?in='+encodeURIComponent(inside):link?'?link='+encodeURIComponent(link):'';
      const r=await api('/v1/sources/'+s.provider+'/folders'+qs);
      const all=el('input','');all.type='checkbox';const allRow=el('label','bs-all',[all,' ',bsw('existing')]);
      const use=(f)=>{const b=run(btn(bsw('use'),'sm'),async()=>{const d=await api('/v1/sources/'+s.provider+'/folder',{method:'POST',body:{ref:f.ref,...(all.checked?{also_existing:true}:{})}});
          said[s.provider]=[bsw('chosen',{folder:d.folder})+(all.checked||!d.standing?'':' '+(d.standing===1?bsw('chosen_left1'):bsw('chosen_left',{n:d.standing}))),'ok'];await draw()});b.dataset.act='use';b.setAttribute('aria-label',bsw('use')+': '+f.name);return b};
      const kidsIn=(f)=>{const b=run(btn(bsw('open'),'sm'),()=>pick(f.ref,null));b.setAttribute('aria-label',bsw('open')+': '+f.name);return b};
      const list=el('ul','bs-folders',r.folders.map((f)=>el('li','',[el('b','',f.name),el('span','acts',[f.inside?kidsIn(f):null,use(f)].filter(Boolean))])));
      const h=el('h3','',bsw('pick'));h.tabIndex=-1;const paste=BS_W.en['link_'+s.provider]?(()=>{const i=el('input','field');i.type='url';i.maxLength=2000;i.autocomplete='off';
          return el('div','bs-link',[fld(bsw('link_'+s.provider),i),run(btn(bsw('link_go'),''),async()=>{if(i.value.trim())await pick(null,i.value.trim())})])})():null;
      const no=btn(bsw('close'),'');no.onclick=()=>below.replaceChildren();
      const top=inside||link?run(btn(bsw('up'),''),()=>pick(null,null)):r.folders.length||paste?null:run(btn(bsw('look'),''),()=>pick(null,null));
      below.replaceChildren(...[h,r.folders.length?list:paste&&!inside&&!link?null:el('p','',bsw('none')),paste,r.folders.length?allRow:null,el('div','acts',[top,no].filter(Boolean))].filter(Boolean));h.focus()}
    box.replaceChildren(...kids,status,below);return box}
  await draw();return card}
`;

export const SOURCES_CSS = `
.bs-row { padding: 14px 0; border-top: 1px solid var(--border); } .bs-row p { margin: 6px 0 0; max-width: 64ch; } .bs-row .acts { margin: 12px 0 0; }
.bs-said:not(:empty) { margin-top: 10px; } .bs-row h3 { margin: 16px 0 8px; } .bs-row h3:focus { outline: none; }
.bs-folders, .bs-files ul { list-style: none; margin: 8px 0 0; padding: 0; } .bs-folders li, .bs-files li { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; justify-content: space-between; padding: 8px 0; border-top: 1px solid var(--border); }
.bs-folders b, .bs-files :is(a, b) { overflow-wrap: anywhere; font-weight: 600; } .bs-folders .acts { margin: 0; } .bs-files { margin-top: 10px; } .bs-files summary { cursor: pointer; } .bs-bills { display: inline-flex; flex-wrap: wrap; gap: 4px 12px; }
.bs-link { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end; margin: 14px 0 0; } .bs-link > div { flex: 1 1 260px; } .bs-all { display: flex; gap: 8px; align-items: center; margin: 14px 0 0; }
@media (max-width: 760px) { .bs-row .btn { min-height: 44px; } }
`;
