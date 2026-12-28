// Pilot keys on the operator's page (23 Dec 2026, the owner: "create like 10 keys to enter and we can see the progress and
// all of it through an admin window and what they did"). One button makes ten test companies, one after another, each
// with its own start key; the keys are shown here once and kept nowhere. Under it, how far each one got.
//
//   the keys      each is a sandbox company made by the route the form uses (POST /v1/admin/tenants, sandbox: true, with
//                 the admin's own passkey step-up): test money and practice invoices only. A key works once, for a week, and
//                 only to make its first owner's passkey. One that fails stops the row; those made stay on the page.
//   the window    GET /v1/admin/progress and /v1/admin/progress/{id} (./pilotKeyProgress.ts): steps, counts and times. What
//                 is in an invoice never comes here.
// The page decides nothing: every rule is the API's.


export const KEY_WORDS = {
  en: {
    tab_asks: "Requests", as_h: "Who asked for a pilot", as_p: "Every request from the form on the website stands in your inbox, with whether the confirmation mail went out.", as_b: "Open the requests", as_why: "They are kept apart from this page on purpose: names and e-mail addresses stay on the website's side, under their own key.",
    as_1: "Somebody fills in the form", as_1p: "They get a confirmation by e-mail. The request says sent, or not sent and why.", as_2: "You get a notice", as_2p: "Only a reference and a link. No name in it.", as_3: "You answer", as_3p: "Open the request and press Reply: the words are ready.", as_4: "You make a key", as_4p: "Under Pilot keys. One link for one person.", as_5: "You follow them", as_5p: "How far they got, what they said and what it costs, under Pilot keys and Notes.",
    tab_keys: "Pilot keys", tab_companies: "Companies", tab_notes: "Notes",
    nt_h: "What your pilots say", nt_p: "Every note, with who sent it and the page they were on.", nt_none: "No notes yet. They come in when a pilot presses Your pilot, Report a problem.", nt_all: "All pilots", nt_kinds: "Everything", nt_bug: "Problems", nt_idea: "Ideas", nt_question: "Questions", nt_note: "Other", k_bug: "Problem", k_idea: "Idea", k_question: "Question", k_note: "Note", nt_on: "On {page}", nt_from: "From", nt_zero: "Nothing of this kind.", nt_p_welcome: "First steps", nt_p_tour: "The tour", nt_p_start: "Set up",
    h: "Pilot keys", p: "One key lets one person in: test money and practice invoices. It works once, for 7 days.", go: "Make 10 pilot keys", many: "How many", lang: "Language",
    making: "Making key {n} of {all}…", made: "{n} keys are ready. You see them once, here: copy them now.", made1: "1 key is ready. You see it once, here: copy it now.", stopped: "Stopped after {n}. {why}",
    copy_all: "Copy all", copy_link: "Copy link", copy_key: "Copy key", copied: "Copied", link: "Link", key: "Key",
    send: "Copy them now: you see these keys once. One link per person, then Face ID, and they are in.",
    kp_h: "How the pilots do", kp_p: "Counts itself from what each pilot really did. The goals were set before the first link went out.", kp_goal: "Goal {g}", kp_least: "at least {v}", kp_most: "at most {v}", kp_none: "Nothing to count yet", kp_of: "{n} of {of}", kp_csv: "Download as CSV", kp_met: "Goal reached", kp_not: "Not there yet",
    kp_opened: "Opened their link", kp_first_payment: "Saw a payment go out", kp_minutes: "Time to that first payment", kp_traps: "Traps not let through", kp_back: "Did something on another day", kp_would_use: "Would use it themselves", kp_cost: "Claude's cost per pilot", kp_min: "{n} min", kp_t: "First payment after {n} min", kp_days: "{n} days used", kp_day1: "Used on 1 day", kp_a_yes: "Would use it", kp_a_maybe: "Might use it", kp_a_no: "Would not use it", nt_answer: "Answers", k_answer: "Answer", nt_count: "Counting", k_count: "Counting", kp_c_off: "Does not want to be counted", kp_c_on: "May be counted again",
    bu_h: "What Claude costs you", bu_p: "At most {each} for one pilot. At a limit Claude stops by itself, and Purser's own reader goes on.", bu_day: "Today, all pilots", bu_all: "In all",
    w_h: "Progress", w_none: "No keys yet. Make some above.", again: "Refresh", t_keys: "Keys", t_used: "Active", t_signed: "Payments signed", t_paid: "Paid", t_claude: "Claude costs", on: "Active", off: "Not active yet", cost: "Claude {usd}",
    s1: "Key used", s2: "Invoices", s3: "Signed", s4: "Paid", seen: "Last seen {when}", until: "The key works until {day}.", dead: "The key ran out: make a new link under Companies.",
    did: "What they did", did_none: "Nothing yet.", hide: "Hide", rm: "Remove", rm_q: "Remove {name}? Its key and passkeys stop now, and nobody gets in again. What is in it is deleted after 30 days.", rm_yes: "Yes, remove it", rm_no: "Keep it", rm_wait: "Removing…", rm_done: "{name} is removed.", all: "Remove all", all_q: "Remove all {n} test companies? {used} of them are in use. Every key and passkey made with them stops now. What is in them is deleted after 30 days.", all_yes: "Yes, remove all {n}", all_wait: "Removing {i} of {n}…", all_done: "Clean: {n} removed.", all_stop: "Stopped after {i} of {n}. {why}", held: "{n} held by the checks", now: "just now", mins: "{n} min ago", hours: "{n} h ago", yesterday: "yesterday",
    d_key_used: "Used the key", d_passkey: "Made a passkey", d_login: "Logged in", d_made: "Made practice invoices", d_asked: "Asked to pay an invoice", d_signed: "Signed a payment with Face ID", d_code_paid: "A small payment passed without a signature",
    d_paid: "Payment paid", d_refused: "Refused a payment", d_sign_key: "Made a signing key", d_api_key: "Made an API key", d_reset: "Cleared the test invoices", d_note: "Sent a note",
  },
  nl: {
    tab_asks: "Aanvragen", as_h: "Wie een pilot aanvroeg", as_p: "Elke aanvraag van het formulier op de website staat in je inbox, met erbij of de bevestigingsmail is verstuurd.", as_b: "Open de aanvragen", as_why: "Ze staan met opzet los van deze pagina: namen en e-mailadressen blijven bij de website, achter een eigen sleutel.",
    as_1: "Iemand vult het formulier in", as_1p: "Diegene krijgt een bevestiging per e-mail. Bij de aanvraag staat verstuurd, of niet verstuurd en waarom.", as_2: "Jij krijgt bericht", as_2p: "Alleen een kenmerk en een link. Geen naam.", as_3: "Jij antwoordt", as_3p: "Open de aanvraag en druk op Antwoorden: de tekst staat klaar.", as_4: "Jij maakt een sleutel", as_4p: "Bij Pilotsleutels. Eén link voor één persoon.", as_5: "Jij volgt ze", as_5p: "Hoe ver ze zijn, wat ze zeiden en wat het kost, bij Pilotsleutels en Berichten.",
    tab_keys: "Pilotsleutels", tab_companies: "Bedrijven", tab_notes: "Berichten",
    nt_h: "Wat je pilots zeggen", nt_p: "Elk bericht, met wie het stuurde en op welke pagina ze waren.", nt_none: "Nog geen berichten. Ze komen binnen als een pilot op Jouw pilot klikt, en dan op Meld een probleem.", nt_all: "Alle pilots", nt_kinds: "Alles", nt_bug: "Problemen", nt_idea: "Ideeën", nt_question: "Vragen", nt_note: "Overig", k_bug: "Probleem", k_idea: "Idee", k_question: "Vraag", k_note: "Bericht", nt_on: "Op {page}", nt_from: "Van", nt_zero: "Niets van deze soort.", nt_p_welcome: "Eerste stappen", nt_p_tour: "De rondleiding", nt_p_start: "Instellen",
    h: "Pilotsleutels", p: "Met één sleutel komt één persoon binnen: testgeld en oefenfacturen. Hij werkt één keer, 7 dagen lang.", go: "Maak 10 pilotsleutels", many: "Hoeveel", lang: "Taal",
    making: "Sleutel {n} van {all} wordt gemaakt…", made: "{n} sleutels zijn klaar. Je ziet ze één keer, hier: kopieer ze nu.", made1: "1 sleutel is klaar. Je ziet hem één keer, hier: kopieer hem nu.", stopped: "Gestopt na {n}. {why}",
    copy_all: "Kopieer alles", copy_link: "Kopieer link", copy_key: "Kopieer sleutel", copied: "Gekopieerd", link: "Link", key: "Sleutel",
    send: "Kopieer ze nu: je ziet deze sleutels één keer. Eén link per persoon, dan Face ID, en die is binnen.",
    kp_h: "Hoe de pilots het doen", kp_p: "Telt zichzelf, uit wat elke pilot echt deed. De doelen stonden vast voordat de eerste link de deur uit ging.", kp_goal: "Doel {g}", kp_least: "minstens {v}", kp_most: "hoogstens {v}", kp_none: "Nog niets te tellen", kp_of: "{n} van {of}", kp_csv: "Download als CSV", kp_met: "Doel gehaald", kp_not: "Nog niet gehaald",
    kp_opened: "Opende de link", kp_first_payment: "Zag een betaling gaan", kp_minutes: "Tijd tot die eerste betaling", kp_traps: "Valstrikken niet doorgelaten", kp_back: "Deed iets op een andere dag", kp_would_use: "Zou het zelf gebruiken", kp_cost: "Kosten van Claude per pilot", kp_min: "{n} min", kp_t: "Eerste betaling na {n} min", kp_days: "{n} dagen gebruikt", kp_day1: "Op 1 dag gebruikt", kp_a_yes: "Zou het gebruiken", kp_a_maybe: "Misschien", kp_a_no: "Zou het niet gebruiken", nt_answer: "Antwoorden", k_answer: "Antwoord", nt_count: "Tellen", k_count: "Tellen", kp_c_off: "Wil niet worden meegeteld", kp_c_on: "Mag weer worden meegeteld",
    bu_h: "Wat Claude je kost", bu_p: "Hoogstens {each} per pilot. Bij een limiet stopt Claude vanzelf en leest Purser zelf verder.", bu_day: "Vandaag, alle pilots", bu_all: "In totaal",
    w_h: "Voortgang", w_none: "Nog geen sleutels. Maak ze hierboven.", again: "Ververs", t_keys: "Sleutels", t_used: "Actief", t_signed: "Betalingen getekend", t_paid: "Betaald", t_claude: "Claude-kosten", on: "Actief", off: "Nog niet actief", cost: "Claude {usd}",
    s1: "Sleutel gebruikt", s2: "Facturen", s3: "Getekend", s4: "Betaald", seen: "Laatst gezien {when}", until: "De sleutel werkt tot {day}.", dead: "De sleutel is verlopen: maak een nieuwe link onder Bedrijven.",
    did: "Wat ze deden", did_none: "Nog niets.", hide: "Verberg", rm: "Verwijder", rm_q: "{name} verwijderen? De sleutel en passkeys stoppen nu, en niemand komt er nog in. Wat erin staat wordt na 30 dagen gewist.", rm_yes: "Ja, verwijder", rm_no: "Laat staan", rm_wait: "Bezig met verwijderen…", rm_done: "{name} is verwijderd.", all: "Alles verwijderen", all_q: "Alle {n} testbedrijven verwijderen? Daarvan zijn er {used} in gebruik. Elke sleutel en passkey ervan stopt nu. Wat erin staat wordt na 30 dagen gewist.", all_yes: "Ja, verwijder alle {n}", all_wait: "{i} van {n} wordt verwijderd…", all_done: "Schoon: {n} verwijderd.", all_stop: "Gestopt na {i} van {n}. {why}", held: "{n} tegengehouden door de controles", now: "net", mins: "{n} min geleden", hours: "{n} uur geleden", yesterday: "gisteren",
    d_key_used: "Gebruikte de sleutel", d_passkey: "Maakte een passkey", d_login: "Logde in", d_made: "Maakte oefenfacturen", d_asked: "Vroeg om een factuur te betalen", d_signed: "Tekende een betaling met Face ID", d_code_paid: "Een kleine betaling ging door zonder handtekening",
    d_paid: "Betaling betaald", d_refused: "Weigerde een betaling", d_sign_key: "Maakte een sleutel om te tekenen", d_api_key: "Maakte een API-sleutel", d_reset: "Ruimde de testfacturen op", d_note: "Stuurde een bericht",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const PILOT_KEYS_JS = String.raw`
${/* --- Pilot keys and how far they got (cloud/src/consolePilotKeys.ts) -------------------------------------------------------- */""}
const PK_W=` + json(KEY_WORDS) + String.raw`;
const pkw=(k,v)=>{let s=PK_W[NL?'nl':'en'][k]??PK_W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/** The next keys' names and addresses: "Pilot 07" and pilot-07-<six random characters>, counting on from the highest one there. Pure but for rnd. */ ""}
const pkNext=(slugs,n,rnd)=>{let top=0;for(const s of slugs){const m=/^pilot-(\d{2,4})-[a-z0-9]{6}$/.exec(s);if(m)top=Math.max(top,Number(m[1]))}
  return Array.from({length:n},(_,i)=>{const no=String(top+i+1).padStart(2,'0');return {name:'Pilot '+no,slug:'pilot-'+no+'-'+rnd()}})};
const pkRnd=()=>Array.from(crypto.getRandomValues(new Uint8Array(6)),(b)=>'abcdefghijkmnpqrstuvwxyz23456789'[b&31]).join('');
${/** How long ago, in short words. Pure. */ ""}
const pkAgo=(iso,now)=>{const m=Math.floor((now-Date.parse(iso))/60000);return m<1?pkw('now'):m<60?pkw('mins',{n:m}):m<1440?pkw('hours',{n:Math.floor(m/60)}):m<2880?pkw('yesterday'):stamp(iso)};
${/** The four steps of one key: done or not, with the count beside it. Pure. */ ""}
const pkSteps=(c)=>[['s1',!!c.started_at,null],['s2',c.invoices>0,c.invoices],['s3',c.signed>0,c.signed],['s4',c.paid>0,c.paid]].map(([k,done,n])=>({k,done,n:done&&n?n:null}));
${/** The people who are in come first, the last seen on top; then the keys nobody used, by name. Pure. */ ""}
const pkOrder=(cs)=>[...cs].sort((a,b)=>(!a.started_at)-(!b.started_at)||(a.started_at?String(b.last_seen||'').localeCompare(String(a.last_seen||'')):a.name.localeCompare(b.name)));
${/** What Claude cost, in dollars: whole cents, and never 0 for a cost that is not. Pure. */ ""}
const pkUsd=(m)=>{const c=Math.ceil((m||0)/10000);return '$'+(c/100).toFixed(2)};
const PK_IC={key_used:'key-round',passkey:'scan-face',login:'users',made:'file-text',asked:'clock',signed:'scan-face',code_paid:'circle-check',paid:'circle-check',refused:'octagon-x',sign_key:'key-round',api_key:'key-round',reset:'x',note:'mail'};
function pkCopy(words,text,cls){const b=btn(words,cls||'','copy');b.onclick=async()=>{try{await navigator.clipboard.writeText(text);const l=b.lastChild;b.replaceChildren(ic('circle-check'),document.createTextNode(pkw('copied')));setTimeout(()=>b.replaceChildren(ic('copy'),document.createTextNode(words)),1600)}catch(e){}};return b}
${/** The keys made in one sign-in on the operator's page: signing out or leaving it forgets them, also with keys still being made. */ ""}
const pkStore=()=>({list:[],gone:false});
${/** The card that makes them. call(path,body): the admin's call with its step-up; slugs: the companies there are; after(): the lists read again; store: pkStore() of this sign-in. */ ""}
function pilotKeysCard(call,slugs,after,store){
  const n=el('select','field');n.id='pk-n';n.setAttribute('aria-label',pkw('many'));for(const v of [1,3,5,10]){const o=el('option','',String(v));o.value=String(v);if(v===10)o.selected=true;n.append(o)}
  const lang=el('select','field');lang.id='pk-lang';lang.setAttribute('aria-label',pkw('lang'));for(const [v,l] of [['en','English'],['nl','Nederlands']]){const o=el('option','',l);o.value=v;if(v===(NL?'nl':'en'))o.selected=true;lang.append(o)}
  const go=btn(pkw('go'),'primary','key-round');go.id='pk-make';const goText=go.lastChild;n.onchange=()=>{goText.textContent=pkw('go').replace('10',n.value)};
  const said=el('div','pk-said');said.setAttribute('role','status');const list=el('div','');
  const draw=()=>{if(store.gone||!store.list.length){list.replaceChildren();return}
    const all=store.list.map((k)=>k.name+'\n'+pkw('link')+': '+k.link+'\n'+pkw('key')+': '+k.key).join('\n\n');const cp=pkCopy(pkw('copy_all'),all,'primary');cp.id='pk-copy-all';
    list.replaceChildren(el('div','pk-top',[el('p','',pkw('send')),cp]),el('ol','pk-list',store.list.map((k)=>el('li','',[el('b','',k.name),el('code','idc',k.key),el('span','pk-acts',[pkCopy(pkw('copy_link'),k.link),pkCopy(pkw('copy_key'),k.key)])]))))};
  go.onclick=async()=>{const want=Number(n.value),next=pkNext([...slugs,...store.list.map((k)=>k.slug)],want,pkRnd),old=store.list;let done=[];go.disabled=n.disabled=lang.disabled=true;
    try{for(const k of next){if(store.gone||!go.isConnected)return;said.replaceChildren(note(pkw('making',{n:done.length+1,all:want})));
        const j=await call('/v1/admin/tenants',{slug:k.slug,name:k.name,owner:{display_name:k.name},language:lang.value,sandbox:true});
        ${/* Address and key ride in the fragment, which a browser never sends; made here from this answer and kept nowhere. */""}
        done=[...done,{...k,key:j.api_key,link:CFG.origin+'/#/start?c='+encodeURIComponent(j.tenant.slug)+'&k='+encodeURIComponent(j.api_key)+'&l='+lang.value}];if(store.gone)return;store.list=[...done,...old]}
      said.replaceChildren(note(done.length===1?pkw('made1'):pkw('made',{n:done.length}),'ok'))}
    catch(e){said.replaceChildren(note(pkw('stopped',{n:done.length,why:e&&e.name==='NotAllowedError'?t('cs.pf.passkey_needed'):e.message}),'bad'))}
    finally{go.disabled=n.disabled=lang.disabled=false;draw();if(done.length&&!store.gone)await after()}};
  draw();
  return el('div','card pk',[el('div','pk-h',[el('div','',[el('h2','',pkw('h')),el('p','',pkw('p'))]),el('div','pk-go',[n,lang,go])]),said,list])}
${/** The window: each key's steps, and on request what was done there. */ ""}
${/** The figures on top: keys, active, signed, paid, and what Claude cost. */ ""}
${/** What Claude cost beside the most it may, for all pilots together: past a limit it stops and Purser's own reader goes on. */ ""}
${/** The file's cells go through the console's one guard (src/lib/csv.ts, set in ./consoleRegister.ts). */ ""}
function pkKpis(K,cs){if(!K)return null;const val=(k,v)=>k.unit==='pct'?v+'%':k.unit==='min'?pkw('kp_min',{n:v}):'$'+(v/100).toFixed(2),lower=(k)=>k.k==='minutes'||k.k==='cost';
  const tile=(k)=>{const none=k.value===null,bar=el('i','');bar.style.width=none?'0%':(lower(k)?Math.min(100,k.value?k.goal/k.value*100:100):Math.min(100,k.value)).toFixed(1)+'%';
    return el('li','kp-t'+(none?' none':k.met?' met':''),[el('span','',pkw('kp_'+k.k)),el('b','num',none?'–':val(k,k.value)),el('span','pk-bar',bar),el('span','kp-g',[none?pkw('kp_none'):[k.unit==='pct'?pkw('kp_of',{n:k.n,of:k.of})+' · ':'',pkw('kp_goal',{g:pkw(lower(k)?'kp_most':'kp_least',{v:val(k,k.goal)})})].join(''),none?null:el('span','kp-m',[ic(k.met?'circle-check':'clock'),el('span','vh',pkw(k.met?'kp_met':'kp_not'))])])])};
  const csv=btn(pkw('kp_csv'),'','download');csv.id='kp-csv';
  csv.onclick=()=>{${/* No company's name in the file: it stays on this computer after a company left (the terms, clause 9.5). */""}
    const by=new Map(cs.map((c)=>[c.id,(/^pilot-\d{2,4}/.exec(c.slug)||[])[0]])),rows=[['figure','value','unit','goal','counted','of'],...K.kpis.map((k)=>[k.k,k.value,k.unit==='usd'?'usd_cents':k.unit,k.goal,k.n,k.of]),[],['pilot','minutes_to_first_payment','days_used','traps','let_through','would_use'],...K.rows.map((r)=>[by.get(r.id)||r.id.slice(0,8),r.minutes,r.days,r.traps,r.let_through,r.answer])];
    const a=el('a','');a.href=URL.createObjectURL(new Blob([rows.map((r)=>r.map(csvQuoted).join(',')).join('\r\n')],{type:'text/csv'}));a.download='purser-pilot-kpis-'+new Date().toISOString().slice(0,10)+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)};
  const box=el('div','card pk',[el('div','pk-h',[el('div','',[el('h2','',pkw('kp_h')),el('p','',pkw('kp_p'))]),csv]),el('ul','kp',K.kpis.map(tile))]);box.id='pk-kpis';return box}
function pkBudget(b){if(!b)return null;const bar=(k,a,z)=>{const i=el('i','');i.style.width=Math.min(100,z?a/z*100:0).toFixed(1)+'%';return el('div','pk-bu',[el('span','',pkw(k)),el('b','num',pkUsd(a)+' / '+pkUsd(z)),el('span','pk-bar'+(a>=z*.8?' near':''),i)])};
  return el('div','card pk pk-budget',[el('div','',[el('h2','',pkw('bu_h')),el('p','',pkw('bu_p',{each:pkUsd(b.each_cap)}))]),bar('bu_day',b.today,b.today_cap),bar('bu_all',b.all,b.all_cap)])}
function pkTiles(cs){const sum=(k)=>cs.reduce((a,c)=>a+c[k],0),one=(k,i,v)=>el('div','card pk-t',[el('span','pk-ti',[ic(i)]),el('b','num',String(v)),el('span','',pkw(k))]);
  return el('div','pk-tiles',[one('t_keys','key-round',cs.length),one('t_used','users',cs.filter((c)=>c.started_at).length),one('t_signed','scan-face',sum('signed')),one('t_paid','circle-check',sum('paid')),one('t_claude','sparkles',pkUsd(sum('claude_micros')))])}
${/** All test companies gone in one go, one after another, asked twice with the numbers in it (27 Dec 2026: "a clean slate"); what cannot be removed here (a real pilot) stays. One that fails stops the row. */ ""}
function pkClean(call,cs,again,store){const them=cs.filter((c)=>c.removable),b=btn(pkw('all'),'','x'),ask=el('div','pk-ask');b.id='pk-all';ask.setAttribute('role','status');
  b.onclick=()=>{const yes=btn(pkw('all_yes',{n:them.length}),'primary','x'),no=btn(pkw('rm_no'),'');yes.id='pk-all-yes';b.disabled=true;no.onclick=()=>{ask.replaceChildren();b.disabled=false;b.focus()};
    yes.onclick=async()=>{let i=0;try{for(const c of them){ask.replaceChildren(note(pkw('all_wait',{i:i+1,n:them.length})));await call('/v1/admin/tenants/'+encodeURIComponent(c.id)+'/remove-access',{confirmed:true});i++}
        ask.replaceChildren(note(pkw('all_done',{n:i}),'ok'))}
      catch(e){ask.replaceChildren(note(pkw('all_stop',{i,n:them.length,why:e&&e.name==='NotAllowedError'?t('cs.pf.passkey_needed'):e.message}),'bad'));b.disabled=false;if(!i)return}
      if(store)store.list=[];await again()};
    ask.replaceChildren(el('p','',pkw('all_q',{n:them.length,used:them.filter((c)=>c.started_at).length})),el('span','pk-acts',[no,yes]));no.focus()};
  return them.length?{b,ask}:{b:null,ask:null}}
${/** The way of a request, from the form to a pilot at work, and where the requests are (the site's own inbox, src/ops/inboxPage.ts). */ ""}
function asksCard(){const a=el('a','btn primary',[pkw('as_b'),ic('arrow-up-right')]);a.href=CFG.site+'/inbox';a.target='_blank';a.rel='noopener noreferrer';a.id='pk-asks';
  return el('div','card pk',[el('div','pk-h',[el('div','',[el('h2','',pkw('as_h')),el('p','',pkw('as_p'))]),a]),el('ol','as',[1,2,3,4,5].map((n)=>el('li','',[el('span','hu-n',String(n)),el('div','',[el('b','',pkw('as_'+n)),el('span','',pkw('as_'+n+'p'))])]))),el('p','sub',pkw('as_why'))])}
function progressCard(call,cs,again,store,K){const mine=new Map(((K&&K.rows)||[]).map((r)=>[r.id,r]));
  const now=Date.now(),clean=pkClean(call,cs,again,store);
  const re=btn(pkw('again'),'');re.id='pk-again';re.onclick=async()=>{re.disabled=true;try{await again()}finally{re.disabled=false}};
  const row=(c)=>{const out=el('div','pk-did'),ask=el('div','pk-ask'),rm=c.removable?btn(pkw('rm'),'','x'):null;ask.setAttribute('role','status');
    ${/* A key taken back, asked twice: the server closes the test company and ends every key and passkey of it (./removeAccess.ts). */""}
    if(rm){rm.id='pk-rm-'+c.slug;rm.setAttribute('aria-label',pkw('rm')+' '+c.name);rm.onclick=()=>{const yes=btn(pkw('rm_yes'),'primary','x'),no=btn(pkw('rm_no'),'');rm.disabled=true;
      no.onclick=()=>{ask.replaceChildren();rm.disabled=false;rm.focus()};
      yes.onclick=async()=>{yes.disabled=no.disabled=true;yes.lastChild.textContent=pkw('rm_wait');try{await call('/v1/admin/tenants/'+encodeURIComponent(c.id)+'/remove-access',{confirmed:true});ask.replaceChildren(note(pkw('rm_done',{name:c.name}),'ok'));await again()}
        catch(e){ask.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.pf.passkey_needed'):e.message,'bad'));rm.disabled=false}};
      ask.replaceChildren(el('p','',pkw('rm_q',{name:c.name})),el('span','pk-acts',[no,yes]));no.focus()}}
    const more=btn(pkw('did'),'','');let open=false;more.id='pk-did-'+c.slug;more.setAttribute('aria-expanded','false');
    more.onclick=async()=>{open=!open;more.textContent=pkw(open?'hide':'did');more.setAttribute('aria-expanded',String(open));if(!open){out.replaceChildren();return}
      more.disabled=true;try{const {steps}=await call('/v1/admin/progress/'+encodeURIComponent(c.id));
        if(open)out.replaceChildren(steps.length?el('ol','pk-tl',steps.filter((s)=>PK_IC[s.what]).map((s)=>el('li','',[ic(PK_IC[s.what]),el('span','',pkw('d_'+s.what)+(s.n>1?' × '+s.n:'')),el('time','',pkAgo(s.at,Date.now()))]))):el('p','',pkw('did_none')))}
      catch(e){out.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.pf.passkey_needed'):e.message,'bad'))}finally{more.disabled=false}};
    const no=/^pilot-(\d{2,4})-/.exec(c.slug),tag=no&&c.name!=='Pilot '+no[1]?'Pilot '+no[1]:null;
    const R=mine.get(c.id),line=c.started_at?[R&&R.minutes!==null?pkw('kp_t',{n:R.minutes}):null,R&&R.days?R.days===1?pkw('kp_day1'):pkw('kp_days',{n:R.days}):null,R&&R.answer?pkw('kp_a_'+R.answer):null,c.last_seen?pkw('seen',{when:pkAgo(c.last_seen,now)}):null,c.held?pkw('held',{n:c.held}):null,c.claude_micros?pkw('cost',{usd:pkUsd(c.claude_micros)}):null]:[c.key_until?pkw('until',{day:stamp(c.key_until)}):pkw('dead')];
    return el('li','pk-row'+(c.started_at?'':' off'),[el('div','pk-who',[el('div','pk-name',[coMark(c.name),el('b','',c.name),el('span','pill'+(c.started_at?' ok':''),pkw(c.started_at?'on':'off'))]),el('span','',[tag,...line].filter(Boolean).join(' · '))]),
      el('ol','pk-steps',pkSteps(c).map((s)=>el('li',s.done?'done':'',[el('i','',s.done?ic('circle-check'):null),el('span','',[pkw(s.k),s.n?el('b','num',String(s.n)):null])]))),el('div','pk-btns',[c.started_at?more:null,rm]),ask,out])};
  return el('div','card pk',[el('div','pk-h',[el('h2','',pkw('w_h')),el('span','pk-acts',[clean.b,re])]),clean.ask,
    cs.length?el('ul','pk-rows',pkOrder(cs).map(row)):el('p','pk-none',pkw('w_none'))])}
${/** A note as it was filed: its kind, the page it was sent from and the words (cloud/src/app.ts POST /v1/feedback puts the first two in front). Pure. */ ""}
const ntOf=(text)=>{const m=/^\[(bug|idea|question|answer|count)(?: · (#\/[a-z0-9/_-]*))?\] ([\s\S]*)$/i.exec(String(text||''));return m?{kind:m[1].toLowerCase(),page:m[2]||null,text:m[3]}:{kind:'note',page:null,text:String(text||'')}};
const ntPage=(p)=>{const k=(p||'').split('/')[1]||'';return PK_W.en['nt_p_'+k]?pkw('nt_p_'+k):Object.prototype.hasOwnProperty.call(TAB_KEY,k)?tabName(k):p};
${/** The pilots' notes (GET /v1/admin/feedback): newest first, chosen by pilot and by kind; each with its pilot's mark, the page it is about and the words as text. */ ""}
function notesCard(items){
  const all=(items||[]).map((f)=>({...ntOf(f.text),id:f.tenant_id,who:f.company||f.tenant_id,at:f.at})),by=new Map();for(const x of all)by.set(x.id,{who:x.who,n:((by.get(x.id)||{}).n||0)+1});
  let kind='',pilot='';const list=el('ul','nt-l'),kinds=el('div','nt-k');kinds.setAttribute('role','group');kinds.setAttribute('aria-label',pkw('nt_kinds'));const pick=el('select','field');pick.id='nt-pilot';pick.setAttribute('aria-label',pkw('nt_from'));
  for(const [v,l] of [['',pkw('nt_all')],...[...by].sort((a,b)=>a[1].who.localeCompare(b[1].who)).map(([id,x])=>[id,x.who+' ('+x.n+')'])]){const o=el('option','',l);o.value=v;pick.append(o)}
  const draw=()=>{const mine=all.filter((x)=>!pilot||x.id===pilot),xs=mine.filter((x)=>!kind||x.kind===kind);
    kinds.replaceChildren(...['','bug','idea','question','answer','count','note'].filter((k)=>!k||all.some((x)=>x.kind===k)).map((k)=>{const b=el('button','',[pkw(k?'nt_'+k:'nt_kinds'),el('span','num',String(k?mine.filter((x)=>x.kind===k).length:mine.length))]);b.type='button';b.setAttribute('aria-pressed',String(k===kind));b.onclick=()=>{kind=k;draw()};return b}));
    list.replaceChildren(...(xs.length?xs.map((x)=>el('li','nt-i',[coMark(x.who),el('div','',[el('div','nt-m',[el('b','',x.who),el('span','nt-kind k-'+x.kind,[ic({bug:'triangle-alert',idea:'sparkles',question:'info',answer:'circle-check',count:'users',note:'mail'}[x.kind]),pkw('k_'+x.kind)]),x.page?el('span','nt-page',pkw('nt_on',{page:ntPage(x.page)})):null,el('time','',pkAgo(x.at,Date.now()))]),el('p','',x.kind==='answer'?pkw('kp_a_'+x.text):x.kind==='count'?pkw('kp_c_'+x.text):x.text)])])):[el('li','sub',pkw('nt_zero'))]))};
  pick.onchange=()=>{pilot=pick.value;draw()};draw();
  return el('div','card pk nt',[el('div','pk-h',[el('div','',[el('h2','',pkw('nt_h')),el('p','',pkw('nt_p'))]),by.size>1?pick:null]),...(all.length?[kinds,list]:[el('p','',pkw('nt_none'))])])}
${/** The page's tabs: one part in view, the others kept as they are. */ ""}
let PK_TAB='keys';
function pkTabs(parts){const bar=el('div','pk-tabs');bar.setAttribute('role','tablist');const show=(k)=>{PK_TAB=k;for(const p of parts){const on=p.k===k;p.box.hidden=!on;p.tab.setAttribute('aria-selected',String(on));p.tab.tabIndex=on?0:-1}};
  for(const p of parts){p.tab=el('button','',[pkw('tab_'+p.k),p.n?el('span','num',String(p.n)):null]);p.tab.type='button';p.tab.id='pk-tab-'+p.k;p.tab.setAttribute('role','tab');p.box.id='pk-part-'+p.k;p.box.setAttribute('role','tabpanel');p.box.setAttribute('aria-labelledby',p.tab.id);p.tab.setAttribute('aria-controls',p.box.id);p.tab.onclick=()=>show(p.k);bar.append(p.tab)}
  bar.onkeydown=(e)=>{const i=parts.findIndex((p)=>p.k===PK_TAB),to=e.key==='ArrowRight'?i+1:e.key==='ArrowLeft'?i-1:-1;if(to>=0&&to<parts.length){show(parts[to].k);parts[to].tab.focus()}};
  show(parts.some((p)=>p.k===PK_TAB)?PK_TAB:parts[0].k);return [bar,...parts.map((p)=>p.box)]}
`;

export const PILOT_KEYS_CSS = `
.pk-tabs { display: flex; gap: 4px; margin: 0 0 20px; border-bottom: 1px solid var(--border); overflow-x: auto; }
.pk-tabs button { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 14px; border: 0; border-bottom: 2px solid transparent; margin-bottom: -1px; background: none; color: var(--muted); font: inherit; font-weight: 580; white-space: nowrap; cursor: pointer; }
.pk-tabs button[aria-selected=true] { color: var(--text); border-bottom-color: var(--accent); } .pk-tabs .num { min-width: 22px; padding: 1px 6px; border-radius: 6px; background: var(--sunken); color: var(--text); font-size: 13px; text-align: center; }
.pk { padding: 22px; margin: 0 0 20px; display: grid; gap: 16px; } .pk > :empty { display: none; } .pk h2 { margin: 0; } .pk p { margin: 0; } .pk-said > * { margin: 0; }
.pk-h { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 14px 24px; } .pk-h > div:first-child { flex: 1 1 320px; display: grid; gap: 6px; } .pk-go { display: flex; flex-wrap: wrap; gap: 10px; } :root body .pk-go select { width: auto; min-width: 76px; height: 44px; min-height: 44px; padding-top: 0; padding-bottom: 0; } :root body .pk-go .btn { min-height: 44px; }
.pk-top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 12px; }
.pk-list { list-style: none; margin: 0; padding: 0; border: 1px solid var(--border); border-radius: 10px; } .pk-list li { display: grid; grid-template-columns: 84px minmax(0, 1fr) auto; align-items: center; gap: 14px; padding: 10px 14px; } .pk-list li + li { border-top: 1px solid var(--border); } .pk-list code { background: none; padding: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .pk-acts { display: flex; gap: 8px; }
.pk-name { display: flex; align-items: center; gap: 10px; min-width: 0; } .pk-who .pk-name .pill { flex: none; font-size: 13px; } .pk-who .pk-name .pill.ok { color: var(--ok); }
.nt select.field { width: auto; min-height: 44px; } .nt-k { display: flex; flex-wrap: wrap; gap: 8px; } .nt-k button { display: inline-flex; align-items: center; gap: 8px; min-height: 40px; padding: 0 14px; border: 1px solid var(--border); border-radius: 10px; background: none; color: var(--text); font: inherit; font-weight: 580; cursor: pointer; } .nt-k button[aria-pressed=true] { background: var(--text); color: var(--bg); border-color: var(--text); } .nt-k .num { font-size: 13px; opacity: .75; }
.nt-l { list-style: none; margin: 0; padding: 0; } .nt-i { display: grid; grid-template-columns: 40px minmax(0, 1fr); gap: 14px; padding: 18px 0; border-top: 1px solid var(--border); } .nt-i .cmark { width: 40px; height: 40px; } .nt-m { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; } .nt-m time { margin-left: auto; font-size: 14px; color: var(--muted); } .nt-kind { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 600; } .nt-kind svg { width: 16px; height: 16px; } .nt-page { padding: 2px 9px; border-radius: 7px; background: var(--sunken); font-size: 14px; } .nt .nt-i p { margin: 8px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.55; max-width: 72ch; }
.as { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; } .as li { display: flex; gap: 14px; padding: 12px 0; } .as li + li { border-top: 1px solid var(--border); } .as div { display: grid; gap: 2px; } .as div span { color: var(--muted); font-size: 15px; }
.kp { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(215px, 1fr)); gap: 12px; } .kp-t { display: grid; gap: 8px; padding: 18px; border: 1px solid var(--border); border-radius: 12px; font-size: 14px; } .kp-t > b { font-size: 32px; font-weight: 660; line-height: 1; letter-spacing: -.02em; } .kp-t:not(.met) .pk-bar i { background: var(--text); } .kp-t.none > b { color: var(--muted); } .kp-g { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--muted); } .kp-m { display: grid; color: var(--muted); } .kp-t.met .kp-m { color: var(--accent); }
.pk-budget { grid-template-columns: minmax(0, 1.4fr) repeat(2, minmax(0, 1fr)); align-items: center; gap: 24px; } .pk-bu { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 12px; font-size: 14px; } .pk-bar { grid-column: 1 / -1; height: 8px; border-radius: 4px; background: var(--sunken); overflow: hidden; } .pk-bar i { display: block; height: 100%; background: var(--accent); } .pk-bar.near i { background: var(--text); } @media (max-width: 760px) { .pk-budget { grid-template-columns: minmax(0, 1fr); } }
.pk-tiles { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 14px; margin: 0 0 20px; } .pk-t { display: grid; gap: 4px; padding: 18px 20px; } .pk-t b { font-size: 34px; font-weight: 660; line-height: 1.1; letter-spacing: -.02em; } .pk-t span { font-size: 14px; color: var(--muted); } .pk-t .pk-ti { display: grid; place-items: center; width: 36px; height: 36px; margin: 0 0 8px; border-radius: 11px; color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, transparent); } .pk-ti .ic, .pk-ti svg { display: block; width: 19px; height: 19px; }
.pft.open-only tr.gone { display: none; } .pf-more { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-start; } .pf-more > * { flex: 0 1 auto; } .pf-more > :has(.card, .note-ok, .note-bad, ul, table, form) { flex: 1 1 100%; } .tiles.pf.none .tile.wide { display: none; } .tiles.pf.none { grid-template-columns: repeat(3, minmax(0, 1fr)); } .pf-make { display: block; } .pf-make > summary { list-style: none; cursor: pointer; } .pf-make > summary::-webkit-details-marker { display: none; } .pf-make > summary .ic:last-child { margin-left: auto; color: var(--muted); } .pf-make[open] > summary .ic:last-child { transform: rotate(180deg); } .pf-make[open] > * + * { margin-top: 12px; } .pf-gone { margin: 14px 4px 0; }
.pk-rows { list-style: none; margin: 0; padding: 0; } .pk-row { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1.5fr) auto; align-items: center; gap: 12px 20px; padding: 16px 0; border-top: 1px solid var(--border); } .pk-btns { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; min-width: 250px; } .pk-btns .btn { justify-content: center; min-height: 44px; }
.pk-ask { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 20px; padding: 14px 16px; border-radius: 10px; background: var(--sunken); } .pk-ask:empty { display: none; } .pk-ask p { flex: 1 1 320px; max-width: 62ch; } .pk-ask .btn { min-height: 44px; }
.pk-who { display: grid; gap: 3px; min-width: 0; } .pk-who b { overflow: hidden; text-overflow: ellipsis; } .pk-who span { font-size: 14px; color: var(--muted); }
.pk-steps { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); } .pk-steps li { position: relative; display: grid; justify-items: start; gap: 6px; font-size: 14px; color: var(--muted); }
.pk-steps li::before { content: ""; position: absolute; top: 10px; left: 0; right: 0; height: 2px; background: var(--border); } .pk-steps li:last-child::before { right: auto; width: 0; } .pk-steps li:has(+ .done)::before { background: var(--accent); }
.pk-steps i { position: relative; width: 22px; height: 22px; display: grid; place-items: center; border-radius: 50%; border: 2px solid var(--border); background: var(--surface); } .pk-steps .done i { border-color: var(--accent); color: var(--accent); } .pk-steps i .ic, .pk-steps i svg { display: block; width: 18px; height: 18px; } .pk-steps .done { color: var(--text); } .pk-steps b { margin-left: 6px; }
.pk-did { grid-column: 1 / -1; } .pk-did:empty { display: none; } .pk-tl { list-style: none; margin: 0; padding: 6px 16px; border-radius: 10px; background: var(--sunken); } .pk-tl li { display: grid; grid-template-columns: 20px minmax(0, 1fr) auto; align-items: center; gap: 12px; min-height: 40px; } .pk-tl li + li { border-top: 1px solid var(--border); } .pk-tl .ic, .pk-tl svg { display: block; width: 18px; height: 18px; } .pk-tl time { font-size: 14px; color: var(--muted); }
@media (max-width: 900px) { .pk-row { grid-template-columns: minmax(0, 1fr); } .pk-btns { justify-content: flex-start; min-width: 0; } }
@media (max-width: 760px) { .pk-tabs { max-width: calc(100vw - 32px); } .pk-tabs button { padding: 0 11px; gap: 6px; } .pk { padding: 18px 16px; } .pk-tiles { grid-template-columns: 1fr 1fr; gap: 10px; } .pk-t:last-child { grid-column: 1 / -1; } .pk-list li { grid-template-columns: minmax(0, 1fr); gap: 8px; } .pk-acts .btn, .pk-go .btn { flex: 1; justify-content: center; } .pk-go { width: 100%; } }
`;
