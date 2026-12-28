// Purser Cloud's console: the company and the session around the pages (21 Nov, the owner: "the company block becomes a
// real switcher", "one tidy session block", "if you connect you get an extra tab"). Here:
//   cw()          this module's words, English and Dutch (and the charts' few words)
//   the switcher  the company in the sidebar's top block: its page one click away, the companies this browser has
//                 signed in to (each opens the sign-in with its address filled in: a session is one company's), the
//                 demo company, and "Set up a new company" (the existing first run, #/start)
//   the session   who is signed in, a countdown that formats itself and updates, and sign out, in one block
//   test money    the switcher's workspace line (26 Nov: no pill in the header)
//   Company page  #/company: the company at a glance from the API's own answers (nothing is typed in here)
//   connected     a tab in the menu for each connection this company really has (Claude through MCP), read from the
//                 same state the Connections page shows; the demo company shows what its demo world has
//   Settings      the person, the approval policy in short, alerts, API and MCP access, the danger zone
// Every value from the API is put on the page as text (el() and textContent), never as HTML. The console's script
// carries this at __UI__ (cloud/src/console.ts). The Company page ends with the runner's compliance evidence in short,
// folded (./complianceView.ts).

import { COMPLIANCE_JS } from "./complianceView.js";
import { someWords } from "./parts/someWords.js";

/** This module's words, English and Dutch. */
export const CO_WORDS = {
  en: {
    tap_open: "Tap again to open", click_open: "Click to open the list", key_open: "Enter opens the list", open_tab: "Open its page", net_so_far: "Net so far",
    // The session
    left_min: "Ends in {n} min", left_h: "Ends in {h} h {m} min", left_lt1: "Ends in under a minute", guest: "Guest", session: "Session",
    // The switcher
    switch: "Switch company", this_company: "This company", open_page: "Company page", other_companies: "Signed in before on this browser",
    sign_in_to: "Sign in to this one", demo_company: "Demo company", demo_sub: "Made-up data, read only", open_demo: "Open the demo company",
    sign_in_co: "Sign in to your company", sign_in_sub: "With its address and your passkey",
    add_company: "Set up a new company", add_sub: "With the starter key Purser gives you", signs_out: "Switching signs you out of {name}: a session is one company's.",
    // The Company page
    co_h: "Company", co_lede: "{name} at a glance: its profile, money, limits and connections, from its own records.",
    k_cash: "Net cash flow, cumulative", k_open: "Open payables", k_wait: "Invoices waiting for the CFO", k_agents: "Agents at work",
    n_inv: "{n} invoices", n_inv_1: "1 invoice",
    profile: "Profile", slug: "Address", lang: "Language", role: "Your role", awx_acct: "Airwallex account", awx_demo: "Simulated Airwallex rails (demo)",
    money_h: "Where money moved", money_sub: "Out, by rail, in {cur}", limits_h: "Limits and approvals", limits_rule: "Above your limit a supplier payment waits for the CFO's Face ID. Agents spend only on their own cards, within these limits.",
    per_purchase: "a purchase", per_month: "a month", no_limits: "No agent card on record.",
    open_h: "Open payables", open_none: "Nothing open to pay.", recent_h: "Recent payments", recent_none: "No payments yet.", payer_unknown: "Incoming payment", payee_unknown: "Outgoing payment",
    conn_h: "Connected services", conn_manage: "Manage connections", see_all: "See all",
    // Connected tabs
    claude: "Claude",
    cl_h: "Claude and your AI", cl_lede: "Purser's MCP server: your AI reads the books, and never approves or pays.",
    cl_status: "Status", cl_on: "Connected", cl_demo: "Demo token, read only", cl_tokens: "{n} live connector tokens", cl_tokens_1: "1 live connector token",
    cl_last: "Last read", cl_never: "Not used yet", cl_addr: "Address", cl_can: "Your AI can", cl_cannot: "It can never",
    cl_can_1: "Read invoices, payments and the books", cl_can_2: "Explain a payment and its audit trail", cl_can_3: "See what waits for the CFO",
    cl_cannot_1: "Approve or pay", cl_cannot_2: "Change a limit", cl_cannot_3: "Write to the books",
    cl_setup: "Set up or add a token", cl_try: "Ask it: \"What needs my attention?\"",
    // The Airwallex tab
    awx_reading: "Reading the sandbox…", awx_lede_demo: "What Airwallex does here: money, FX, payouts, the agents' cards and webhooks. Read live from the sandbox behind Purser's recorded runs, not the demo's simulated month.",
    awx_lede_co: "What Airwallex does here: money, FX, payouts, the agents' cards and webhooks. Read live from the sandbox behind Purser's recorded runs, not your company's own account.",
    awx_tags: "Test money · read only · every id in full", awx_more: "More from Airwallex", awx_more_sub: "Its ledger, payees, receiving accounts and the API calls Purser made.", awx_down_h: "The Airwallex sandbox did not answer",
    // Settings
    signed_in_with: "Signed in with", passkey: "Passkey", ends: "Session", policy_h: "Approval policy",
    policy_sub: "How Purser holds every payment.", policy_rules: "Supplier payments above your limit: the CFO's Face ID over the exact terms", policy_agents: "Agents: their own card, within its limits",
    policy_agents_n: "{n} agent cards with limits", policy_see: "See the agents' limits",
    alerts_h: "Notifications", alerts_sub: "Who hears when a payment waits for the CFO.", alerts_set: "{n} alert targets", alerts_none: "No alert target yet",
    alerts_go: "Set up alerts", access_h: "API and MCP access", access_sub: "How software reads this company.",
    mcp_addr: "MCP address", rest_addr: "REST API", your_scopes: "This session may", keys_owner: "An owner makes keys, under API keys above.",
    fbx_chk_h: "Did Purser say this?", fbx_chk_s: "Paste an answer, word for word. Purser looks whether it gave your company that answer.", fbx_chk_ph: "Paste the answer here", fbx_chk_go: "Check",
    fbx_chk_yes: "Yes. Purser gave this answer on {at}.", fbx_chk_true: "That says it was given, not that it is right.", fbx_chk_no: "Not found: exactly these words are not in your company's record. One other word is enough.",
    fbx_open: "Pilot desk", fbx_h: "Pilot desk", fbx_t_report: "Report", fbx_t_ask: "Ask Purser", fbx_t_mine: "My reports", fbx_ask_ph: "Ask about your invoices…", fbx_ask_send: "Ask", fbx_ask_wait: "Reading your records…", fbx_ask_off: "Ask Purser is not available right now. Use Report instead; the Purser team answers.", fbx_ask_fine: "AI · reads only your records · never pays", fbx_ask_s1: "What needs me today?", fbx_ask_s2: "Why was one stopped?", fbx_ask_s3: "What waits for approval?", fbx_mine_none: "Nothing sent yet.", fbx_loading: "Loading…", fbx_k_bug: "Bug", fbx_k_idea: "Idea", fbx_k_question: "Question", fbx_ph: "What happened? Want an answer? Add your e-mail or phone number.", fbx_send: "Send", fbx_close: "Close", fbx_thanks: "Thank you, received. The Purser team reads every note.", fbx_fail: "Not sent: ", 
    fb_h: "Feedback", fb_sub: "Tell us what works and what does not. The Purser team reads it; at most 2,000 characters.", fb_send: "Send", fb_thanks: "Thank you: received.", fb_fail: "Not sent: ",
    danger_sub: "Your session in this browser ends at once.", danger_guest: "Leave the demo company. Nothing you saw is kept.",
  },
  nl: {
    tap_open: "Tik nog eens om te openen", click_open: "Klik om de lijst te openen", key_open: "Enter opent de lijst", open_tab: "Open de pagina", net_so_far: "Netto tot nu",
    left_min: "Nog {n} min", left_h: "Nog {h} u {m} min", left_lt1: "Nog minder dan een minuut", guest: "Gast", session: "Sessie",
    switch: "Ander bedrijf", this_company: "Dit bedrijf", open_page: "Bedrijfspagina", other_companies: "Eerder aangemeld in deze browser",
    sign_in_to: "Inloggen bij deze", demo_company: "Demobedrijf", demo_sub: "Verzonnen gegevens, alleen lezen", open_demo: "Open het demobedrijf",
    sign_in_co: "Inloggen bij je bedrijf", sign_in_sub: "Met de bedrijfscode en je passkey",
    add_company: "Een nieuw bedrijf instellen", add_sub: "Met de startsleutel die Purser je geeft", signs_out: "Wisselen meldt je af bij {name}: een sessie hoort bij één bedrijf.",
    co_h: "Bedrijf", co_lede: "{name} in één oogopslag: profiel, geld, limieten en koppelingen, uit de eigen gegevens.",
    k_cash: "Netto kasstroom, cumulatief", k_open: "Openstaand te betalen", k_wait: "Facturen voor de CFO", k_agents: "Agents aan het werk",
    n_inv: "{n} facturen", n_inv_1: "1 factuur",
    profile: "Profiel", slug: "Adres", lang: "Taal", role: "Jouw rol", awx_acct: "Airwallex-rekening", awx_demo: "Gesimuleerde Airwallex-rails (demo)",
    money_h: "Waar het geld ging", money_sub: "Uit, per rail, in {cur}", limits_h: "Limieten en goedkeuring", limits_rule: "Boven je limiet wacht een leveranciersbetaling op de Face ID van de CFO. Agents betalen alleen met hun eigen kaart, binnen deze limieten.",
    per_purchase: "per aankoop", per_month: "per maand", no_limits: "Geen agentkaart vastgelegd.",
    open_h: "Openstaand te betalen", open_none: "Niets open om te betalen.", recent_h: "Recente betalingen", recent_none: "Nog geen betalingen.", payer_unknown: "Inkomende betaling", payee_unknown: "Uitgaande betaling",
    conn_h: "Gekoppelde diensten", conn_manage: "Koppelingen beheren", see_all: "Alles zien",
    claude: "Claude",
    cl_h: "Claude en je AI", cl_lede: "De MCP-server van Purser: je AI leest de boeken, en keurt nooit goed of betaalt.",
    cl_status: "Status", cl_on: "Gekoppeld", cl_demo: "Demotoken, alleen lezen", cl_tokens: "{n} geldige koppeltokens", cl_tokens_1: "1 geldig koppeltoken",
    cl_last: "Laatst gelezen", cl_never: "Nog niet gebruikt", cl_addr: "Adres", cl_can: "Je AI kan", cl_cannot: "Hij kan nooit",
    cl_can_1: "Facturen, betalingen en de boeken lezen", cl_can_2: "Een betaling en het spoor ervan uitleggen", cl_can_3: "Zien wat op de CFO wacht",
    cl_cannot_1: "Goedkeuren of betalen", cl_cannot_2: "Een limiet wijzigen", cl_cannot_3: "In de boeken schrijven",
    cl_setup: "Instellen of een token toevoegen", cl_try: "Vraag hem: \"Wat vraagt mijn aandacht?\"",
    awx_reading: "De sandbox wordt gelezen…", awx_lede_demo: "Wat Airwallex hier doet: geld, valuta, uitbetalingen, de kaarten van de agents en webhooks. Live gelezen uit de sandbox achter de vastgelegde runs van Purser, niet de gesimuleerde maand van de demo.",
    awx_lede_co: "Wat Airwallex hier doet: geld, valuta, uitbetalingen, de kaarten van de agents en webhooks. Live gelezen uit de sandbox achter de vastgelegde runs van Purser, niet de eigen rekening van je bedrijf.",
    awx_tags: "Testgeld · alleen lezen · elk id volledig", awx_more: "Meer van Airwallex", awx_more_sub: "Het grootboek, begunstigden, ontvangstrekeningen en de API-aanroepen van Purser.", awx_down_h: "De Airwallex-sandbox antwoordde niet",
    signed_in_with: "Aangemeld met", passkey: "Passkey", ends: "Sessie", policy_h: "Goedkeuringsbeleid",
    policy_sub: "Hoe Purser elke betaling vasthoudt.", policy_rules: "Leveranciersbetalingen boven je limiet: de Face ID van de CFO over de exacte voorwaarden", policy_agents: "Agents: hun eigen kaart, binnen de limieten",
    policy_agents_n: "{n} agentkaarten met limieten", policy_see: "Bekijk de limieten van de agents",
    alerts_h: "Meldingen", alerts_sub: "Wie het hoort als een betaling op de CFO wacht.", alerts_set: "{n} meldingsadressen", alerts_none: "Nog geen meldingsadres",
    alerts_go: "Meldingen instellen", access_h: "API- en MCP-toegang", access_sub: "Hoe software dit bedrijf leest.",
    mcp_addr: "MCP-adres", rest_addr: "REST-API", your_scopes: "Deze sessie mag", keys_owner: "Een eigenaar maakt sleutels, onder API-sleutels hierboven.",
    fbx_chk_h: "Zei Purser dit?", fbx_chk_s: "Plak een antwoord, woord voor woord. Purser kijkt of het je bedrijf dat antwoord gaf.", fbx_chk_ph: "Plak het antwoord hier", fbx_chk_go: "Controleer",
    fbx_chk_yes: "Ja. Purser gaf dit antwoord op {at}.", fbx_chk_true: "Dat zegt dat het gegeven is, niet dat het klopt.", fbx_chk_no: "Niet gevonden: precies deze woorden staan niet in jullie gegevens. Eén ander woord is genoeg.",
    fbx_open: "Pilotdesk", fbx_h: "Pilotdesk", fbx_t_report: "Melden", fbx_t_ask: "Vraag Purser", fbx_t_mine: "Mijn meldingen", fbx_ask_ph: "Vraag over je facturen…", fbx_ask_send: "Vraag", fbx_ask_wait: "Ik lees je gegevens…", fbx_ask_off: "Vraag Purser is nu niet beschikbaar. Gebruik Melden; het Purser-team antwoordt.", fbx_ask_fine: "AI · leest alleen jouw gegevens · betaalt nooit", fbx_ask_s1: "Wat vraagt mij vandaag?", fbx_ask_s2: "Waarom tegengehouden?", fbx_ask_s3: "Wat wacht op goedkeuring?", fbx_mine_none: "Nog niets verstuurd.", fbx_loading: "Laden…", fbx_k_bug: "Fout", fbx_k_idea: "Idee", fbx_k_question: "Vraag", fbx_ph: "Wat gebeurde er? Wil je antwoord? Zet je e-mailadres of telefoonnummer erbij.", fbx_send: "Versturen", fbx_close: "Sluiten", fbx_thanks: "Dank je, ontvangen. Het Purser-team leest elke melding.", fbx_fail: "Niet verstuurd: ", 
    fb_h: "Feedback", fb_sub: "Vertel ons wat werkt en wat niet. Het Purser-team leest het; maximaal 2.000 tekens.", fb_send: "Versturen", fb_thanks: "Dank je: ontvangen.", fb_fail: "Niet verstuurd: ",
    danger_sub: "Je sessie in deze browser stopt meteen.", danger_guest: "Het demobedrijf verlaten. Er wordt niets bewaard.",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/** The words of the company menu, which every page has: in the first script, the others with the screen. */
const MENU: readonly string[] = ["this_company", "other_companies", "sign_in_to", "open_demo", "demo_sub", "sign_in_co", "sign_in_sub", "add_company", "add_sub", "signs_out",
  // And of the person and the time left, at the foot of the menu; those of the feedback window (fbx_) too.
  "left_lt1", "left_min", "left_h", "guest", "session", "open_page", "switch"];

export const COMPANY_JS = COMPLIANCE_JS + String.raw`
${/* --- The company, the session and the connected tabs (21 Nov) --------------------------------------------------------- */""}
const CO_W=` + json(someWords(CO_WORDS, (k) => !k.startsWith("fbx_") && !MENU.includes(k) || k === "guest")) + String.raw`;
const COM_W=` + json(someWords(CO_WORDS, (k) => k.startsWith("fbx_") || MENU.includes(k))) + String.raw`;
function cwm(k,v){let s=COM_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s}
function cw(k,v){const W=CO_W[L.lang==='nl'?'nl':'en'];let s=W[k]??CO_W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s}
${/* The company's own name, without the bracketed part the demo carries ("Northwind Outdoor (demo company)"). */""}
const coName=(n)=>String(n||'').replace(/\s+\([^)]*\)$/,'');
${/* What a company is called wherever the switcher names it: its name, and its address only when it has none. */""}
const coCalled=(x)=>coName(x&&x.name).trim()||String(x&&x.slug||'');
${/* How long the session has left, in words that read well: "Ends in 8 min", "Ends in 1 h 5 min", "Ends in under a minute". */""}
function leftWords(ms){const m=Math.floor(Math.max(0,ms)/60000);if(m<1)return cwm('left_lt1');if(m<60)return cwm('left_min',{n:m});return cwm('left_h',{h:Math.floor(m/60),m:m%60})}
${/* The session block at the foot of the sidebar: initials, the person, the countdown; sign out beside it. */""}
function sessionBlock(){
  const w=$('#who');if(!w||!S)return;const u=ME&&ME.user;const guest=!!(S.guest||(ME&&ME.demo));
  const name=guest?cwm('guest'):u&&u.display_name?coName(u.display_name):'';
  const ms=S.exp-Date.now();const role=u&&u.role?tk('cs.role.'+u.role,u.role):'';
  const left=el('span','we'+(ms<5*60000?' soon':''),leftWords(ms));left.setAttribute('role','timer');
  const sub=el('span','ws',[role&&!guest?role+' · ':'',left]);
  w.replaceChildren(el('span','sav',initials(name||'?')),el('span','wtx',[el('b','wn',name||cwm('session')),sub]));
  const ab=$('#acctbtn');if(ab&&name&&ab.textContent!==initials(name))ab.replaceChildren(el('span','sav',initials(name)));
  w.title=[name,ME&&ME.tenant?ME.tenant.name:'',leftWords(ms)].filter(Boolean).join(' · ')}
${/* Companies this browser has signed in to (their address and name only: no token, no key), newest first, six at most. */""}
const CO_SEEN_KEY='purser.cloud.companies';
function seenCompanies(){try{const v=JSON.parse(localStorage.getItem(CO_SEEN_KEY)||'[]');return Array.isArray(v)?v.filter((x)=>x&&/^[a-z0-9][a-z0-9-]{1,40}$/.test(x.slug)).slice(0,6):[]}catch(e){return []}}
function rememberCompany(m){if(!m||m.demo||!m.tenant||!m.tenant.slug)return;try{const rest=seenCompanies().filter((x)=>x.slug!==m.tenant.slug);localStorage.setItem(CO_SEEN_KEY,JSON.stringify([{slug:m.tenant.slug,name:String(m.tenant.name||'').slice(0,120)}].concat(rest).slice(0,6)))}catch(e){}}
${/* Leave this session and go on: to the sign-in with another company's address filled in, to the demo, or to the first run. */""}
async function switchTo(hash,slug){workStop();await logOff();forget();S=null;ME=null;
  if(slug)try{localStorage.setItem('purser.cloud.slug',slug)}catch(e){}
  if(hash==='#/guest'){location.hash='#/sign-in';return guestIn()}go(hash)}
${/* The company block: the name opens the Company page; the chevron opens the switcher. */""}
function companyBlock(){
  const co=$('#co'),more=$('#co-more'),menu=$('#co-menu');if(!co||!S)return;
  const c=ME&&ME.tenant?coCalled(ME.tenant):'';co.href='#/company';co.replaceChildren();
  ${/* The name and, under it, what the money is (21 Dec 2026, the owner's design): a sandbox or the demo says so here. */""}
  if(c){const aw=ME.airwallex,line=ME.demo?sw('line_demo'):ME.sandbox&&ME.sandbox.on?sw('line_test'):ENG_ON?sw('line_eng'):aw?'Airwallex: '+tk('cs.awx.status.'+aw.status,aw.status):t('cs.awx.none');
    co.append(el('span','cn',c),el('span','aw',line));
    co.title=cwm('open_page')+': '+c+(ENG_ON?' · '+t('cs.eng.chip')+' · '+t('cs.eng.chip_title'):'')}
  if(more){more.hidden=!c;more.setAttribute('aria-label',cwm('switch'));more.title=cwm('switch')}
  if(menu&&!menu.hidden)drawCoMenu()}
function drawCoMenu(){
  const menu=$('#co-menu');if(!menu||!ME)return;const c=coCalled(ME.tenant);
  const item=(icon,b,sub,fn,cls)=>{const x=el('button','co-it'+(cls?' '+cls:''),[el('span','co-ic',typeof icon==='string'?ic(icon):icon),el('span','co-tx',[el('b','',b),sub?el('span','',sub):null])]);x.type='button';x.setAttribute('role','menuitem');x.onclick=()=>{closeCoMenu();fn()};return x};
  const kids=[el('p','co-lab',cwm('this_company')),item(coMark(c),c,ME.demo?t('cs.demo.chip'):null,()=>go('#/company'),'cur')];
  const others=seenCompanies().filter((x)=>x.slug!==ME.tenant.slug);
  if(others.length){kids.push(el('p','co-lab',cwm('other_companies')));for(const o of others)kids.push(item(coMark(coCalled(o)),coCalled(o),cwm('sign_in_to'),()=>switchTo('#/sign-in',o.slug)));kids.push(item('x',inLang(['Forget these on this computer','Vergeet deze op deze computer']),null,()=>{try{localStorage.setItem(CO_SEEN_KEY,'[]')}catch(e){}}))}
  if(!ME.demo)kids.push(item('flask',cwm('open_demo'),cwm('demo_sub'),()=>switchTo('#/guest')));
  else kids.push(item('scan-face',cwm('sign_in_co'),cwm('sign_in_sub'),()=>switchTo('#/sign-in')));
  kids.push(el('hr',''),item('arrow-right',cwm('add_company'),cwm('add_sub'),()=>switchTo('#/start')),el('p','co-fine',cwm('signs_out',{name:c})));
  menu.replaceChildren(...kids)}
function openCoMenu(){const m=$('#co-menu'),b=$('#co-more');if(!m||!ME)return;drawCoMenu();m.hidden=false;b.setAttribute('aria-expanded','true');const f=m.querySelector('[role=menuitem]');if(f)f.focus()}
function closeCoMenu(back){const m=$('#co-menu'),b=$('#co-more');if(!m||m.hidden)return;m.hidden=true;b.setAttribute('aria-expanded','false');if(back)b.focus()}
{const b=$('#co-more'),m=$('#co-menu');if(b&&m){b.onclick=(e)=>{e.stopPropagation();if(m.hidden)openCoMenu();else closeCoMenu()};
  m.addEventListener('keydown',(e)=>{const its=[...m.querySelectorAll('[role=menuitem]')];const i=its.indexOf(document.activeElement);
    if(e.key==='Escape'){e.preventDefault();closeCoMenu(true)}else if(e.key==='ArrowDown'){e.preventDefault();(its[i+1]||its[0]).focus()}else if(e.key==='ArrowUp'){e.preventDefault();(its[i-1]||its[its.length-1]).focus()}else if(e.key==='Tab')closeCoMenu()});
  document.addEventListener('pointerdown',(e)=>{if(!m.hidden&&!m.contains(e.target)&&!b.contains(e.target))closeCoMenu()});
  window.addEventListener('hashchange',()=>closeCoMenu())}}
${/* --- Connected tabs: a connection this company has gets its own page in the menu ------------------------------------- */""}
${/* Claude (MCP): the demo company's read-only demo token is live; a company of its own has it once an owner made a */""}
${/* connector token (GET /v1/claude/connectors, owners only). Nothing is shown for what the console cannot know. */""}
const CONN={key:null,claude:null};
async function connState(force){
  if(!S||!ME)return CONN;const key=S.token+'|'+ME.tenant.slug;if(CONN.key===key&&!force)return CONN;CONN.key=key;
  if(ME.demo)CONN.claude={demo:true,live:1,last:null};
  else if(ME.scopes.includes('admin')&&S.via!=='starter'){try{const r=await api('/v1/claude/connectors');const live=(r.items||[]).filter((x)=>!x.revoked_at&&x.expires_at>new Date().toISOString());
    CONN.claude=live.length?{demo:false,live:live.length,last:live.map((x)=>x.last_used_at).filter(Boolean).sort().pop()||null,items:live}:null}catch(e){if(e instanceof Expired)throw e;CONN.claude=null}}
  else CONN.claude=null;
  connTabs();return CONN}
function connTabs(){const a=document.querySelector('#tabs a[data-tab=claude]');if(a){a.hidden=!CONN.claude;if(CONN.claude)a.dataset.on='1';else delete a.dataset.on}navSync()}
${/* --- The Company page --------------------------------------------------------------------------------------------- */""}
async function companyView(){const onPage=running();
  const m=await me();title(cw('co_h'));shell();
  const soft=(p)=>api(p).catch((e)=>{if(e instanceof Expired)throw e;return null});
  const [x,D,AG,inv,tx]=await Promise.all([soft('/v1/insights'),soft('/v1/dashboard'),soft('/v1/agents'),soft('/v1/invoices?limit=200'),soft('/v1/transactions?limit=6')]);
  await connState().catch((e)=>{if(e instanceof Expired)throw e});
  const name=m.tenant.name||'';const items=(inv&&inv.items)||[];const agents=(AG&&AG.agents)||[];
  const open=items.filter((i)=>!['paid','paid_elsewhere','rejected','blocked'].includes(i.status)).sort((a,b)=>String(a.due_date||'9').localeCompare(String(b.due_date||'9')));
  const wait=items.filter((i)=>i.status==='waiting_cfo');
  const openC=byCur(x&&x.open_net_cents);
  const fig=(label,icon,value,sub,href,tone)=>{const a=el('a','kpi rise'+(tone?' '+tone:''),[el('span','kl',label),el('b','num',value),sub?el('span','ks',sub):null]);a.href=href;return a};
  const kpis=el('div','kpis co-figs',[
    D&&D.money?fig(cw('k_cash'),'wallet',amt(D,toCents(D.money.net)),D.since?t('cs.dash.net_sub',{date:dday(D.since)}):'','#/transactions',toCents(D.money.net)>=0?'pos':'neg'):null,
    fig(cw('k_open'),'receipt',openC.length?mc(openC[0][0],openC[0][1]):t('cs.nothing_open'),((n)=>n===1?cw('n_inv_1'):cw('n_inv',{n}))(openC.length?open.filter((i)=>i.currency===openC[0][0]).length:open.length),'#/invoices?f=open'),
    fig(cw('k_wait'),'scan-face',String(wait.length),wait.length?byCur(wait.reduce((o,i)=>{o[i.currency]=(o[i.currency]||0)+inC(i);return o},{})).map(([c,v])=>mc(c,v)).join(' · '):t('cs.ov.nothing_waits'),'#/invoices?f=waiting_cfo',wait.length?'wait':''),
    fig(cw('k_agents'),'bot',String(agents.length),agents.filter((a)=>a.card).length?cw('policy_agents_n',{n:agents.filter((a)=>a.card).length}):'','#/agents')].filter(Boolean));
  ${/* Profile: what the company is called, where it is, who you are in it, its Airwallex account. */""}
  const aw=m.airwallex;
  const awRow=m.demo?el('span','pill',cw('awx_demo')):aw?el('span','pill'+(aw.status==='active'?' ok':''),[tk('cs.awx.status.'+aw.status,aw.status),aw.account_id?' · '+aw.account_id:'']):el('span','sub',t('cs.awx.none'));
  const profile=el('section','card dcard rise co-prof',[el('div','dh',[el('h2','',cw('profile'))]),dl([[t('cs.name'),name],[cw('slug'),m.tenant.slug,'mono'],[t('cs.inbox'),m.inbox||t('cs.not_routed'),m.inbox?'mono':''],[cw('lang'),m.tenant.language==='nl'?'Nederlands':'English'],
    [cw('role'),m.user&&m.user.role?tk('cs.role.'+m.user.role,m.user.role):m.demo?cw('guest'):null],...(inSandbox(m)&&!m.demo?[]:[[cw('awx_acct'),awRow]])])]);
  ${/* Where money moved, by rail: one bar each, its amount (the dashboard's own rows; each opens its transactions). */""}
  const rails=(D&&D.rails)||[];const rmax=Math.max(1,...rails.map((r)=>toCents(r.amount)));
  const money=el('section','card dcard rise co-money',[el('div','dh',[el('h2','',cw('money_h')),D?el('p','',cw('money_sub',{cur:cur(D.currency)})):null]),
    rails.length?el('ul','co-bars',rails.slice(0,5).map((r)=>{const f=el('span','sf');f.style.width=Math.max(2,toCents(r.amount)/rmax*100).toFixed(1)+'%';
      const a=el('a','',[el('span','sl',[el('span','',railWords(r.rail)),el('b','num',amt(D,toCents(r.amount)))]),el('span','strk',[f]),el('span','ss',t(r.count===1?'cs.dash.n_payments_1':'cs.dash.n_payments',{n:r.count}))]);
      a.href=TX_RAILS.includes(r.rail)?'#/transactions?rail='+r.rail:'#/transactions';return el('li','',a)})):chartEmpty(t('cs.ch.none'))]);
  cardLink(money,'#/transactions',sw('to_tx'));
  ${/* Limits and approvals: the rule, then each agent card's limits and what it spent this month. */""}
  const withCard=agents.filter((a)=>a.card&&(a.card.per_purchase||a.card.per_month));
  const lims=el('section','card dcard rise co-lims',[el('div','dh',[el('h2','',cw('limits_h')),el('p','',cw('limits_rule'))]),
    withCard.length?el('ul','co-lim',withCard.map((a)=>{const c=a.card,C=cur(c.currency)+gap(c.currency);const cap=c.per_month?toCents(c.per_month):0,sp=c.spent_month!==null&&c.spent_month!==undefined?toCents(c.spent_month):null;
      const bar=sp!==null&&cap?(()=>{const b=el('span','strk');const f=el('span','sf'+(sp>=cap?' full':''));f.style.width=Math.min(100,sp/cap*100).toFixed(1)+'%';b.append(f);return b})():null;
      const li=el('a','',[el('span','co-ag',[ic('bot'),el('b','',a.name)]),el('span','sub num',[c.per_purchase?C+amount(c.per_purchase)+' '+cw('per_purchase'):'',c.per_purchase&&c.per_month?' · ':'',c.per_month?C+amount(c.per_month)+' '+cw('per_month'):'']),bar,sp!==null&&cap?el('span','ss num',sw('act_spent',{spent:C+cents(sp),cap:C+cents(cap)})):null]);
      li.href='#/agents?a='+encodeURIComponent(a.id);return el('li','',li)})):el('p','sub',cw('no_limits'))]);
  cardLink(lims,'#/agents',sw('to_agents'));
  ${/* Open payables and recent payments: five each, each a link to its own page. */""}
  const row=(href,who,sub,amtx,cls,mark)=>{const a=el('a','co-row',[av(mark===undefined?who:mark),el('span','co-rb',[el('b','',who),el('span','sub num',sub)]),el('b','num'+(cls?' '+cls:''),amtx),ic('chevron-right')]);a.href=href;return a};
  const openList=el('section','card dcard rise co-open',[el('div','dh',[el('h2','',cw('open_h'))]),open.length?el('div','co-rows',open.slice(0,5).map((i)=>row('#/invoices/'+encodeURIComponent(i.id),i.vendor||'',[i.invoice_no||i.id,i.due_date?' · '+sw('due',{day:dday(i.due_date)}):''].join(''),maI(i)))):el('p','sub',cw('open_none'))]);
  cardLink(openList,'#/invoices?f=open',cw('see_all'));
  const txs=(tx&&tx.items)||[];
  const recent=el('section','card dcard rise co-recent',[el('div','dh',[el('h2','',cw('recent_h'))]),txs.length?el('div','co-rows',txs.slice(0,5).map((r)=>row('#/transactions?from='+String(r.at).slice(0,10)+'&to='+String(r.at).slice(0,10),r.counterparty?data('counterparty',r.counterparty):cw(r.flow==='in'?'payer_unknown':'payee_unknown'),day(r.at)+' · '+railSaid(r),(r.flow==='in'?'+':'−')+ma(r.currency,r.amount),r.flow==='in'?'pos':'',r.counterparty||''))):el('p','sub',cw('recent_none'))]);
  cardLink(recent,'#/transactions',cw('see_all'));
  ${/* Connected services: what this company has, as the connected tabs and the account know it. */""}
  const svc=[];
  svc.push(el('a','co-svc',[el('span','co-svm',ic('landmark')),el('span','',[el('b','','Airwallex'),el('span','sub',m.demo?cw('awx_demo'):aw?tk('cs.awx.status.'+aw.status,aw.status):t('cs.awx.none'))])]));svc[0].href='#/airwallex';if(m.sandbox&&m.sandbox.on)svc.pop();
  if(CONN.claude){const a=el('a','co-svc',[el('span','co-svm',ic('sparkles')),el('span','',[el('b','',cw('claude')+' (MCP)'),el('span','sub',CONN.claude.demo?cw('cl_demo'):CONN.claude.live===1?cw('cl_tokens_1'):cw('cl_tokens',{n:CONN.claude.live}))])]);a.href='#/claude';svc.push(a)}
  if(m.inbox&&!agClosed(m)){const a=el('a','co-svc',[el('span','co-svm',ic('mail')),el('span','',[el('b','',t('cs.inbox')),el('span','sub mono',m.inbox)])]);a.href='#/settings';svc.push(a)}
  const conn=el('section','card dcard rise co-conn',[el('div','dh',[el('h2','',cw('conn_h'))]),el('div','co-svcs',svc)]);
  cardLink(conn,'#/connections',cw('conn_manage'));
  const hero=el('div','co-hero',[coMark(coName(name),'co-big'),el('div','',[el('h1','',coName(name)),el('p','lede',cw('co_lede',{name:coName(name)})),
    el('div','co-chips',[m.demo?el('span','pill warn',[ic('flask'),t('cs.demo.chip')]):null,el('span','pill mono',m.tenant.slug),aw&&!m.demo?el('span','pill'+(aw.status==='active'?' ok':''),'Airwallex · '+tk('cs.awx.status.'+aw.status,aw.status)):null].filter(Boolean))])]);
  ${/* A part with nothing in it is not on the page; what is there stands on the ground, in pairs. */""}
  const parts=[profile,lims,open.length?openList:null,txs.length?recent:null,rails.length?money:null,conn].filter(Boolean);for(const p of parts){p.classList.remove('card','dcard');p.classList.add('flat')}
  if(!onPage())return;view().replaceChildren(hero,kpis,el('div','co-parts',parts),complianceBox());
  riseIn();
}
${/* --- Claude (MCP): its own page once connected ------------------------------------------------------------------------- */""}
async function claudeView(){
  const live=running(),m=await me();if(!live())return;title(cw('claude'));shell();
  const st=await connState(true);if(!live())return;const c=st.claude;
  if(!c)return go('#/connections?at=claude');
  const url=location.origin+'/mcp';
  const copy=(text)=>{const b=btn(t('cs.claude.copy'),'mini','copy');b.onclick=async()=>{try{await navigator.clipboard.writeText(text);b.replaceChildren(ic('circle-check'),t('cs.copied'))}catch(e){}};return b};
  const stat=(label,value,tone)=>el('div','card kpi'+(tone?' '+tone:''),[el('span','kl',label),el('b','',value)]);
  const status=el('div','kpis cl-k',[stat(cw('cl_status'),c.demo?cw('cl_demo'):cw('cl_on'),'pos'),c.demo?null:stat(t('cs.claude.tokens'),c.live===1?cw('cl_tokens_1'):cw('cl_tokens',{n:c.live})),
    c.demo?null:stat(cw('cl_last'),c.last?stamp(c.last):cw('cl_never'))].filter(Boolean));
  const list=(icon,cls,keys)=>el('ul','cl-list '+cls,keys.map((k)=>el('li','',[ic(icon),el('span','',cw(k))])));
  const can=el('section','card dcard rise',[el('div','dh',[el('h2','',cw('cl_can'))]),list('circle-check','ok',['cl_can_1','cl_can_2','cl_can_3'])]);
  const cannot=el('section','card dcard rise',[el('div','dh',[el('h2','',cw('cl_cannot'))]),list('ban','no',['cl_cannot_1','cl_cannot_2','cl_cannot_3'])]);
  const addr=el('section','card dcard rise cl-addr',[el('div','dh',[el('h2','',cw('cl_addr'))]),el('div','cl-row',[el('code','cmd',url),copy(url)]),
    c.demo?el('div','cl-row',[el('code','cmd','purser-demo-read-only'),copy('purser-demo-read-only')]):null,el('p','fine',cw('cl_try'))]);
  const setup=el('a','btn',[cw('cl_setup'),ic('arrow-right')]);setup.href='#/connections?at=claude';
  const tokens=!c.demo&&c.items?el('section','card dcard rise',[el('div','dh',[el('h2','',t('cs.claude.tokens'))]),el('div','co-rows',c.items.map((x)=>el('div','co-row',[el('span','av2',ic('key-round')),el('span','co-rb',[el('b','',data('key',x.name)),el('span','sub',(x.can_propose?t('cs.claude.proposes'):t('cs.claude.reads'))+' · '+t('cs.expires')+' '+day(x.expires_at))]),el('span','sub num',x.last_used_at?stamp(x.last_used_at):cw('cl_never'))])))]):null;
  view().replaceChildren(...[head(cw('cl_h'),cw('cl_lede'),[setup]),status,el('div','dgrid co-g',[can,cannot]),addr,tokens,m.demo?el('p','fine',t('cs.claude.demo')):null].filter(Boolean));
  riseIn();
}
${/* --- Settings' cards (21 Nov): you, the approval policy, notifications, API and MCP access, the danger zone ------------ */""}
function youCard(m){
  if(!S)return null;const u=m.user;const guest=!!m.demo;
  const how=m.kind==='session'?(m.signed_in_with&&m.signed_in_with!=='passkey'?m.signed_in_with.charAt(0).toUpperCase()+m.signed_in_with.slice(1):guest?cw('demo_company'):cw('passkey')):m.kind;
  return settingsCard([settingsRow(guest?cw('guest'):u&&u.display_name?coName(u.display_name):'—',[u&&u.role&&!guest?tk('cs.role.'+u.role,u.role)+' · ':'',coName(m.tenant.name)],el('span','sav',initials(guest?cw('guest'):u&&u.display_name||'?')),{cls:'set-me'}),
    settingsRow(cw('signed_in_with'),null,el('span','set-val',how)),settingsRow(cw('ends'),null,el('span','set-val',leftWords(S.exp-Date.now())))],{cls:'set-you'})}
async function policyCard(){
  const AG=await api('/v1/agents').catch((e)=>{if(e instanceof Expired)throw e;return null});const n=((AG&&AG.agents)||[]).filter((a)=>a.card&&(a.card.per_purchase||a.card.per_month)).length;
  const a=el('a','btn sm',[cw('policy_see'),ic('arrow-right')]);a.href='#/agents';
  return settingsCard([settingsRow(cw('policy_rules'),cw('policy_sub'),null,{icon:'scan-face'}),settingsRow(cw('policy_agents'),n?cw('policy_agents_n',{n}):null,a,{icon:'credit-card'})],{cls:'set-pol'})}
async function notifyCard(m){
  if(!m.scopes.includes('admin')||m.demo||m.kind!=='session')return null;
  const r=await api('/v1/alerts').catch((e)=>{if(e instanceof Expired)throw e;return null});const n=r&&(r.items||r.targets)?(r.items||r.targets).length:0;
  const a=el('a','btn sm',[cw('alerts_go'),ic('arrow-right')]);a.href='#/connections?at=alerts';
  return settingsCard([settingsRow(cw('alerts_h'),cw('alerts_sub'),[el('span','pill'+(n?' ok':''),n?cw('alerts_set',{n}):cw('alerts_none')),a])])}
function accessCard(m){
  const scopes=(m.scopes||[]).map((s)=>tk('cs.scope.'+s,s)).join(', ');
  const manage=el('a','btn sm',[cw('conn_manage'),ic('arrow-right')]);manage.href='#/connections';
  return settingsCard([settingsRow(cw('access_h'),cw('access_sub'),manage),settingsRow(cw('mcp_addr'),null,el('code','mono',location.origin+'/mcp')),settingsRow(cw('rest_addr'),null,el('code','mono',location.origin+'/v1')),
    settingsRow(cw('your_scopes'),m.scopes.includes('admin')&&!m.demo?cw('keys_owner'):null,el('span','set-val',scopes||'—'))])}
${/* A pilot user's feedback (X-591-074; POST /v1/feedback): a text and a button, nothing else. Not on the demo company. */""}
function feedbackCard(m){
  if(m.demo)return null;
  const ta=el('textarea','');ta.id='fb-text';ta.maxLength=2000;ta.rows=3;ta.setAttribute('aria-label',cw('fb_h'));
  const out=el('p','fine','');out.setAttribute('role','status');
  const send=btn(cw('fb_send'),'',null);send.id='fb-send';
  send.onclick=async()=>{const text=ta.value.trim();if(!text)return;send.disabled=true;
    try{await api('/v1/feedback',{method:'POST',body:{text}});ta.value='';out.textContent=cw('fb_thanks')}
    catch(e){if(e instanceof Expired)throw e;out.textContent=cw('fb_fail')+(e&&e.message?e.message:'')}finally{send.disabled=false}};
  return settingsCard([settingsRow(cw('fb_h'),cw('fb_sub')),el('div','set-fbx',[ta,send]),out],{cls:'set-fb'})}
${/* The tester portal (18 Dec 2026): a Feedback button on every page of a pilot company, not the demo. It opens a small */""}
${/* panel: what kind of note, the text, and the page it is on, sent as POST /v1/feedback { text, kind, page }; the Purser */""}
${/* team reads it on the Companies page (#/platform) and gets a ping without the text. */""}
const FB_KINDS=['bug','idea','question'],FB_ICONS={bug:'triangle-alert',idea:'sparkles',question:'info'};
function feedbackFab(){let b=$('#fbfab');const on=!!(S&&ME&&!ME.demo&&inSandbox(ME));
  if(!on){if(!S)fbDraft='';if(b)b.hidden=true;const p=$('#fbpanel');if(p)p.remove();return}
  if(b){b.hidden=false;return}
  b=el('button','',[cwm('fbx_open')]);b.id='fbfab';b.type='button';b.setAttribute('aria-haspopup','dialog');b.onclick=()=>openFb();const m=$('#helpmenu');if(m)m.prepend(b)}
function fbPage(){const h=String(location.hash||'#/').toLowerCase().split('?')[0].replace(/[^#a-z0-9/_-]/g,'').slice(0,62);return /^#\/[a-z0-9/_-]{0,60}$/.test(h)?h:'#/'}
${/* what: a kind of note (bug, idea, question), the tab with what was sent (mine) or the questions (ask); nothing: report. */""}
${/* What was typed and not sent, kept while the page is open: closing the window or choosing another button never loses it. */""}
let fbDraft='';
function openFb(what){const old=$('#fbpanel');if(old){if(!what){const f=old.querySelector('textarea');if(f)f.focus();return}old.remove()}
  const page=fbPage();
  ${/* Three tabs: report something, ask Purser's agent about this company's own records, and the notes sent so far. */""}
  const tabs=el('div','fb-tabs');tabs.setAttribute('role','tablist');const body=el('div','fb-body');
  const panel=el('div','fbpanel',[el('div','fb-top',[el('h3','',[ic('mail'),cwm('fbx_h')]),(()=>{const x=el('button','fb-x',[ic('x')]);x.type='button';x.setAttribute('aria-label',cwm('fbx_close'));x.onclick=()=>closeFb();return x})()]),tabs,body]);
  panel.id='fbpanel';panel.setAttribute('role','dialog');panel.setAttribute('aria-label',cwm('fbx_h'));
  const views={report:fbReport(page,what),ask:fbAsk(),mine:fbMine()};
  const show=(k)=>{for(const b of tabs.children){const on=b.dataset.k===k;b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1}body.replaceChildren(views[k].node);if(views[k].open)views[k].open()};
  for(const k of ['report','ask','mine']){const b=el('button','',cwm('fbx_t_'+k));b.type='button';b.dataset.k=k;b.setAttribute('role','tab');b.onclick=()=>show(k);tabs.append(b)}
  ${/* Another page closes it, unless something is typed in it and not sent yet; Escape does from anywhere. */""}
  const off=()=>{if(!panel.isConnected)return stop();if(![...panel.querySelectorAll('textarea')].some((x)=>x.value.trim())){panel.remove();stop()}},key=(e)=>{if(e.key==='Escape'){stop();closeFb()}},stop=()=>{removeEventListener('hashchange',off);document.removeEventListener('keydown',key)};addEventListener('hashchange',off);document.addEventListener('keydown',key);
  document.body.append(panel);show(what==='mine'||what==='ask'?what:'report')}
function closeFb(){const p=$('#fbpanel');if(p)p.remove();const b=$('#helpbtn');if(b)b.focus()}
function fbReport(page,what){
  let kind=FB_KINDS.includes(what)?what:'bug';const seg=el('div','fb-kinds');seg.setAttribute('role','group');seg.setAttribute('aria-label',cwm('fbx_t_report'));
  for(const k of FB_KINDS){const x=el('button','',[ic(FB_ICONS[k]),cwm('fbx_k_'+k)]);x.type='button';x.dataset.kind=k;x.setAttribute('aria-pressed',String(k===kind));x.onclick=()=>{kind=k;for(const y of seg.children)y.setAttribute('aria-pressed',String(y===x))};seg.append(x)}
  const ta=el('textarea','');ta.id='fbx-text';ta.maxLength=2000;ta.rows=4;ta.placeholder=cwm('fbx_ph');ta.setAttribute('aria-label',cwm('fbx_t_report'));ta.value=fbDraft;ta.oninput=()=>{fbDraft=ta.value};
  const out=el('div','');out.setAttribute('role','status');const send=btn(cwm('fbx_send'),'primary','check');send.id='fbx-send';
  send.onclick=async()=>{const text=ta.value.trim();if(!text){ta.focus();return}send.disabled=true;out.replaceChildren();
    try{await api('/v1/feedback',{method:'POST',body:{text,kind,page}});ta.value=fbDraft='';out.replaceChildren(note(cwm('fbx_thanks'),'ok'))}
    catch(e){if(e instanceof Expired)throw e;out.replaceChildren(note(cwm('fbx_fail')+(e&&e.message?e.message:''),'bad'))}finally{send.disabled=false}};
  return {node:el('div','fb-pane',[seg,ta,el('div','fb-foot',[el('span','fb-page',[ic('link-2'),page]),send]),out]),open:()=>ta.focus()}}
${/* Ask Purser about this company (POST /v1/ask/company): an agent with read-only tools over this company's records only, */""}
${/* streamed as lines of JSON; the answer is shown as text, never as HTML. It pays nothing, approves nothing. */""}
function fbAsk(){
  const log=el('div','fb-log');log.setAttribute('aria-live','polite');const hist=[];
  const q=el('textarea','');q.id='fbx-ask';q.rows=1;q.maxLength=1000;q.placeholder=cwm('fbx_ask_ph');q.setAttribute('aria-label',cwm('fbx_t_ask'));
  const go=btn('','primary','arrow-right');go.setAttribute('aria-label',cwm('fbx_ask_send'));go.classList.add('fb-go');go.id='fbx-ask-send';
  const bubble=(who,text)=>{const b=el('div','fb-msg '+who,text);log.append(b);log.scrollTop=log.scrollHeight;return b};
  const tips=el('div','fb-tips',['fbx_ask_s1','fbx_ask_s2','fbx_ask_s3'].map((k)=>{const b=el('button','',cwm(k));b.type='button';b.onclick=()=>{q.value=cwm(k);go.click()};return b}));
  q.addEventListener('keydown',(e)=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();go.click()}});
  go.onclick=async()=>{const question=q.value.trim();if(!question)return;q.value='';go.disabled=true;tips.hidden=true;bubble('me',question);const a=bubble('ai',cwm('fbx_ask_wait'));let said='';
    try{const h={'content-type':'application/json'};if(S&&S.token)h.authorization='Bearer '+S.token;
      const r=await fetch('/v1/ask/company',{method:'POST',headers:h,body:JSON.stringify({question,history:hist.slice(-12)})});
      if(!r.ok){const j=await r.json().catch(()=>({}));a.textContent=j.message||j.error||cwm('fbx_ask_off');a.classList.add('bad');return}
      const rd=r.body.getReader(),dec=new TextDecoder();let buf='';
      for(;;){const {value,done}=await rd.read();if(done)break;buf+=dec.decode(value,{stream:true});let n;
        while((n=buf.indexOf('\n'))>=0){const line=buf.slice(0,n);buf=buf.slice(n+1);if(!line.trim())continue;let o;try{o=JSON.parse(line)}catch(e){continue}
          if(o.type==='delta'){said+=String(o.text||'');a.textContent=said}else if(o.type==='reset'){said=String(o.text||'');a.textContent=said}
          else if(o.type==='done'&&!said){a.textContent=o.reason||cwm('fbx_ask_off')}}
        log.scrollTop=log.scrollHeight}
      hist.push({role:'user',text:question.slice(0,1000)},{role:'assistant',text:said.slice(0,4000)})}
    catch(e){a.textContent=cwm('fbx_ask_off');a.classList.add('bad')}finally{go.disabled=false;q.focus()}};
  return {node:el('div','fb-pane',[log,tips,el('div','fb-askrow',[q,go]),el('p','fb-ai',[ic('bot'),cwm('fbx_ask_fine')]),fbCheck()]),open:()=>q.focus()}}
${/* Whether quoted words are an answer Purser gave this company (POST /v1/ask/company/check). What is pasted is asked and shown as text, never kept. */""}
function fbCheck(){
  const w=el('textarea','');w.id='fbx-chk';w.rows=3;w.maxLength=20000;w.placeholder=cwm('fbx_chk_ph');w.setAttribute('aria-label',cwm('fbx_chk_h'));
  const out=el('div','');out.setAttribute('role','status');const b=btn(cwm('fbx_chk_go'),'','check');b.id='fbx-chk-go';
  b.onclick=async()=>{if(!w.value.trim()){w.focus();return}b.disabled=true;out.replaceChildren();
    try{const r=await api('/v1/ask/company/check',{method:'POST',body:{text:w.value}});
      out.replaceChildren(r.on_record?note(cwm('fbx_chk_yes').replace('{at}',new Date(r.at).toLocaleString(NL?'nl-NL':'en-GB',{day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit'}))+' '+cwm('fbx_chk_true'),'ok'):note(cwm('fbx_chk_no'),'bad'))}
    catch(e){if(e instanceof Expired)throw e;out.replaceChildren(note(e&&e.message?e.message:'','bad'))}finally{b.disabled=false}};
  return el('details','fb-chk',[el('summary','',cwm('fbx_chk_h')),el('p','',cwm('fbx_chk_s')),w,b,out])}
${/* The notes this company sent (GET /v1/feedback): newest first, its own only. */""}
function fbMine(){const list=el('div','fb-mine');
  return {node:el('div','fb-pane',[list]),open:async()=>{list.replaceChildren(el('p','sub',cwm('fbx_loading')));
    try{const j=await api('/v1/feedback');const items=(j.items||[]).filter((f)=>!/^\[(?:answer|count)\b/.test(String(f.text||'')));
      list.replaceChildren(items.length?el('ul','fb-ml',items.map((f)=>{const m=/^\[(bug|idea|question)(?: · ([^\]]*))?\] ([\s\S]*)$/.exec(String(f.text||''));const k=m?m[1]:null;
      return el('li','fb-mi',[el('div','fb-mh',[k?el('span','fb-kind k-'+k,[ic(FB_ICONS[k]),cwm('fbx_k_'+k)]):null,el('span','sub',f.at?stamp(f.at):'')]),el('p','pffb-t',m?m[3]:String(f.text||''))])})):el('p','sub fb-empty',cwm('fbx_mine_none')))}
    catch(e){if(e instanceof Expired)throw e;list.replaceChildren(note(e&&e.message?e.message:'','bad'))}}}}
function dangerCard(m){
  const out=btn(t('cs.sign_out'),'danger','log-out');out.onclick=()=>$('#out').click();
  return settingsCard([settingsRow(t('cs.sign_out'),m.demo?cw('danger_guest'):cw('danger_sub'),out)],{cls:'set-danger'})}
`;

export const COMPANY_CSS = `
${/* The pilot desk (18 Dec 2026): in the Help menu of every pilot page, a calm panel with three tabs. */""}
.fbpanel { position: fixed; right: max(16px, env(safe-area-inset-right)); bottom: max(74px, calc(env(safe-area-inset-bottom) + 74px)); z-index: 2147483002; width: min(400px, calc(100vw - 32px)); max-height: min(640px, calc(100vh - 110px)); display: flex; flex-direction: column; border-radius: 16px; border: 1px solid rgba(186, 198, 220, .16); background: #080e1c; color: #e8edf6; box-shadow: 0 24px 60px rgba(0,0,0,.45); overflow: hidden; animation: fbIn .18s ease-out; }
@keyframes fbIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .fbpanel { animation: none; } }
.fb-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 16px 16px 10px; }
.fb-top h3 { margin: 2px 0 0; font-size: 17px; font-weight: 400; }
.fb-eye { font-size: 11px; letter-spacing: .14em; text-transform: uppercase; color: rgba(222, 228, 240, .6); }
.fb-x { border: 0; background: transparent; color: rgba(222, 228, 240, .7); cursor: pointer; padding: 4px; border-radius: 8px; } .fb-x:hover { background: rgba(255,255,255,.06); }
.fb-tabs { display: flex; gap: 4px; padding: 0 12px; border-bottom: 1px solid rgba(186, 198, 220, .12); }
.fb-tabs button { flex: 1; border: 0; background: transparent; color: rgba(222, 228, 240, .65); font: inherit; font-size: 13px; padding: 10px 6px; cursor: pointer; border-bottom: 2px solid transparent; }
.fb-tabs button[aria-selected="true"] { color: #e8edf6; border-bottom-color: #f0b354; }
.fb-body { overflow: auto; padding: 14px 16px 16px; }
.fb-pane { display: grid; gap: 10px; } .fb-pane .sub { margin: 0; color: rgba(222, 228, 240, .72); }
.fb-pane textarea { width: 100%; box-sizing: border-box; border-radius: 10px; border: 1px solid rgba(186, 198, 220, .2); background: rgba(255,255,255,.03); color: inherit; font: inherit; padding: 10px 12px; resize: vertical; }
.fb-kinds, .fb-tips { display: flex; flex-wrap: wrap; gap: 6px; }
.fb-kinds button, .fb-tips button { border: 1px solid rgba(186, 198, 220, .2); background: transparent; color: rgba(222, 228, 240, .85); font: inherit; font-size: 12px; padding: 6px 11px; border-radius: 999px; cursor: pointer; }
:root body .fbpanel .fb-kinds button { flex: 1 1 0; justify-content: center; min-height: 44px; padding: 0 12px; border: 1px solid var(--edge); border-radius: 10px; background: var(--surface); color: var(--text); font-size: 15px; font-weight: 600; } :root body .fbpanel .fb-kinds button[aria-pressed="true"] { background: var(--text); border-color: var(--text); color: var(--bg); } :root body .fbpanel .fb-kinds button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; } :root body .fbpanel #fbx-text { height: 148px; min-height: 148px; padding: 12px 14px; line-height: 1.45; field-sizing: fixed; }
.fb-tips button:hover, .fb-kinds button:hover { border-color: rgba(240, 179, 84, .6); }
.fb-page { display: flex; align-items: center; gap: 6px; color: rgba(222, 228, 240, .55); }
.fb-top h3 { display: flex; align-items: center; gap: 8px; } .fb-top h3 .ic { color: #f0b354; }
.fb-kinds button { display: inline-flex; align-items: center; gap: 6px; } .fb-kinds button .ic { opacity: .8; }
.fb-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.fb-page { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: rgba(222, 228, 240, .5); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.fb-askrow { display: flex; gap: 8px; align-items: flex-end; } .fb-askrow textarea { flex: 1; min-height: 42px; resize: none; } .fb-go { flex: none; width: 42px; height: 42px; padding: 0 !important; justify-content: center; }
.fb-ai { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 11px; color: rgba(222, 228, 240, .45); letter-spacing: .02em; }
.fb-ml { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; } .fb-mi { border: 1px solid rgba(186, 198, 220, .12); border-radius: 10px; padding: 10px 12px; }
.fb-mh { display: flex; align-items: center; justify-content: space-between; gap: 8px; } .fb-mh .sub { font-size: 11px; }
.fb-kind { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; padding: 2px 8px; border-radius: 999px; border: 1px solid rgba(186, 198, 220, .2); }
.fb-kind.k-bug { color: #ffb4a8; border-color: rgba(255, 180, 168, .35); } .fb-kind.k-idea { color: #f0b354; border-color: rgba(240, 179, 84, .35); } .fb-kind.k-question { color: #3fd0bf; border-color: rgba(63, 208, 191, .35); }
.fb-empty { text-align: center; padding: 18px 0; }
.fb-log { display: grid; gap: 8px; max-height: 300px; overflow: auto; }
.fb-log:empty { display: none; }
.fb-msg { padding: 9px 12px; border-radius: 12px; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 13px; line-height: 1.5; }
.fb-msg.me { justify-self: end; background: rgba(240, 179, 84, .14); max-width: 85%; }
.fb-msg.ai { justify-self: start; background: rgba(255,255,255,.05); max-width: 95%; } .fb-msg.bad { color: #ffb4a8; }
@media (max-width: 720px) { .fbpanel { left: 12px; right: 12px; width: auto; } }
.pffb-t { margin: 4px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.cosw { position: relative; display: inline-flex; align-items: center; gap: 2px; min-width: 0; flex: 0 1 auto; }
.cosw .co { min-width: 0; }
.co-more { flex: none; display: inline-grid; place-items: center; width: 30px; height: 30px; border: 0; border-radius: 8px; background: transparent; color: var(--muted); cursor: pointer; }
.co-more:hover, .co-more[aria-expanded="true"] { background: var(--sunken); color: var(--text); }
.co-more .ic svg { width: 16px; height: 16px; }
.co-menu { position: absolute; z-index: 60; top: calc(100% + 6px); left: 0; width: min(300px, calc(100vw - 24px)); padding: 6px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface);
  box-shadow: 0 2px 4px rgba(16,24,40,.06), 0 16px 40px -12px rgba(16,24,40,.3); display: grid; gap: 2px; white-space: normal; text-align: left; }
.co-menu[hidden] { display: none; }
.co-menu .co-lab { margin: 6px 8px 2px; font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--faint); }
.co-menu hr { border: 0; border-top: 1px solid var(--border); margin: 4px 2px; }
.co-it { display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 10px; align-items: center; width: 100%; padding: 8px; border: 0; border-radius: 8px; background: transparent; text-align: left; color: var(--text); font: inherit; cursor: pointer; }
.co-it:hover, .co-it:focus-visible { background: var(--sunken); outline: none; }
.co-it.cur { background: var(--accent-soft); }
.co-it .co-ic { width: 28px; height: 28px; display: grid; place-items: center; border-radius: 8px; background: var(--sunken); color: var(--muted); }
.cmark { display: block; width: 28px; height: 28px; flex: none; }
.co-it .co-tx { min-width: 0; display: grid; } .co-it .co-tx b { font-size: 13.5px; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.co-it .co-tx span { font-size: 12px; color: var(--muted); overflow-wrap: anywhere; line-height: 1.3; }
.co-fine { margin: 2px 8px 4px; font-size: 11.5px; color: var(--faint); line-height: 1.35; }
@media (max-width: 1023px) { .signed-in .who-am-i .cosw { margin-right: auto; } .signed-in .who-am-i .cosw .co { margin-right: 0; } .co-menu { position: fixed; top: 58px; left: 12px; } }
#who .sav, .set-who .sav { flex: none; width: 30px; height: 30px; border-radius: 50%; display: inline-grid; place-items: center; background: var(--sunken); color: var(--text); font: 700 11.5px/1 Inter, system-ui, sans-serif; letter-spacing: .02em; }
#who .wtx { min-width: 0; display: grid; gap: 1px; }
#who .wn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 650; color: var(--text); }
#who .ws { color: var(--faint); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#who .ws .we { display: inline; } #who .ws .we.soon { color: var(--warn); font-weight: 600; }
nav.apptabs a[hidden] { display: none !important; }
.dcard .dh:not(:has(p)) { margin-bottom: 12px; }
.co-hero { display: flex; gap: 16px; align-items: center; margin-bottom: 20px; min-width: 0; }
.co-hero > div { min-width: 0; } .co-hero h1 { margin: 0; overflow-wrap: anywhere; } .co-hero .lede { margin: 4px 0 0; color: var(--muted); }
.co-big { flex: none; width: 56px; height: 56px; border-radius: 16px; display: grid; place-items: center; background: var(--accent); color: #fff; font: 700 24px/1 Inter, system-ui, sans-serif; }
.co-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; } .co-chips .pill { display: inline-flex; align-items: center; gap: 5px; }
.co-chips .pill .ic svg { width: 13px; height: 13px; }
#view > .kpis + .dgrid, #view > .dgrid + .dgrid { margin-top: 16px; }
.co-parts { display: grid; gap: 0 48px; grid-template-columns: minmax(0, 1fr); } .co-parts > * { position: relative; }
@media (min-width: 980px) { .co-parts { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } .dgrid.co-g { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
.co-prof dl.read { margin: 0; } .co-prof dl.read dd { overflow-wrap: anywhere; }
ul.co-bars, ul.co-lim { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
ul.co-bars a, ul.co-lim a { display: grid; gap: 4px; padding: 8px 10px; margin: 0 -10px; border-radius: 10px; text-decoration: none; color: var(--text); }
ul.co-bars a:hover, ul.co-lim a:hover { background: var(--sunken); }
ul.co-bars .sl { display: flex; justify-content: space-between; gap: 12px; font-size: 14px; min-width: 0; } ul.co-bars .sl span { min-width: 0; overflow-wrap: anywhere; }
ul.co-bars .strk, ul.co-lim .strk { display: block; height: 8px; border-radius: 999px; background: var(--sunken); overflow: hidden; }
ul.co-bars .sf, ul.co-lim .sf { display: block; height: 100%; border-radius: 999px; background: var(--accent); } ul.co-lim .sf.full { background: var(--warn); }
ul.co-bars .ss, ul.co-lim .ss { font-size: 12.5px; color: var(--faint); }
.co-ag { display: inline-flex; align-items: center; gap: 8px; min-width: 0; } .co-ag .ic { color: var(--accent); display: inline-flex; } .co-ag b { overflow-wrap: anywhere; }
.co-rows { display: grid; }
.co-row { display: grid; grid-template-columns: 28px minmax(0, 1fr) auto 16px; gap: 10px; align-items: center; padding: 9px 10px; margin: 0 -10px; border-radius: 10px; text-decoration: none; color: var(--text); }
a.co-row:hover { background: var(--sunken); }
.co-row .co-rb { min-width: 0; display: grid; } .co-row .co-rb b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .co-row .co-rb .sub { font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.co-row > b.num { white-space: nowrap; font-size: 14px; } .co-row > b.pos { color: var(--ok); } .co-row > .ic { color: var(--faint); }
div.co-row { grid-template-columns: 28px minmax(0, 1fr) auto; }
.co-svcs { display: grid; gap: 8px; }
a.co-svc { display: flex; align-items: center; gap: 12px; padding: 10px 0; text-decoration: none; color: var(--text); min-width: 0; }
a.co-svc:hover b { text-decoration: underline; text-underline-offset: 3px; }
a.co-svc > span:last-child { min-width: 0; display: grid; } a.co-svc .sub { font-size: 12.5px; overflow-wrap: anywhere; }
.co-svm { flex: none; width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center; background: var(--accent-soft); color: var(--accent); }
@media (max-width: 640px) { .co-hero { align-items: flex-start; } .co-big { width: 44px; height: 44px; font-size: 19px; border-radius: 12px; } .co-row > b.num { font-size: 13px; } }
ul.cl-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
ul.cl-list li { display: flex; gap: 10px; align-items: flex-start; font-size: 14.5px; } ul.cl-list li .ic { flex: none; display: inline-flex; margin-top: 1px; }
ul.cl-list.ok li .ic { color: var(--ok); } ul.cl-list.no li .ic { color: var(--bad); }
.cl-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; } .cl-row code.cmd { flex: 1 1 220px; min-width: 0; overflow-wrap: anywhere; margin: 0; }
#view > .dgrid + .cl-addr, #view > .cl-addr + .dcard { margin-top: 16px; }
.cl-k .kpi b { font-size: 18px; white-space: normal; overflow-wrap: anywhere; }
.set-who { display: flex; align-items: center; gap: 12px; margin: 4px 0 10px; } .set-who > div { display: grid; min-width: 0; } .set-who b { overflow-wrap: anywhere; }
.card.panel .btn.sm { margin-top: 10px; }
`;
