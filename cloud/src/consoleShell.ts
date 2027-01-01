// Purser Cloud's frame (21 Dec 2026, the owner's choice of design; before it, 22 Nov and 12 Dec): one menu on the left in
// five groups, a line on top with where you are, Ask Purser, Help, Stop all payments and your account, and the page.
//   Home
//   Money      Invoices, Payments, Suppliers, Cash and currency, Receivables, Books
//   Agents     Your agents, Passports and requests, Tokenisation
//   Security   Security centre, Approvals, Log-in and keys
//   Connect    Bank, books and Claude (its tabs: Airwallex, Claude), Your pilot (its tabs: Sandbox, Onboarding progress,
//              Pilot report), Settings
// NAV_UNDER says which pages are a tab of another: they keep their own address, are found by the search and light their
// parent in the menu. No page was dropped (test/cloud-portal-frame.test.ts walks every address). A phone has the page's
// name and Ask Purser on top, four groups and More at the bottom; #/more lists the rest, with Stop all payments.
// The views here are the search (Ctrl K), More, the payments flow, the agents' activity and the Agents page's roster: each
// built from the API's answers with the console's own el() and ic(), text set as text, in English and Dutch.
//
// The script goes into the console at __UI__ (cloud/src/console.ts), before the view modules that call it.

import { TAB_WHY } from "./consoleWhy.js";
import { REPO_BLOB, ROSTER } from "./agentRoster.js";

/** The frame's words, English and Dutch. */
export const SHELL_WORDS = {
  en: {
    g_overview: "Home", g_money: "Money", g_agents: "Agents", g_security: "Security", g_connect: "Connect", b_more: "More",
    t_connections: "All connections", t_pilot: "Programme", rq: "Request a pilot", rq_sub: "30 days with your own team",
    help: "Help", help_docs: "Guides", help_status: "Is Purser working?", acct: "Your account", acct_set: "Settings", acct_co: "Company", out: "Sign out",
    stop: "Stop all payments", stop_on: "Payments are stopped", stop_lost: "Purser did not answer. This page cannot show whether payments are stopped now.", stop_unread: "Purser has not answered since, so this page cannot show the state now.", stop_again: "Try again", more_h: "More", more_co: "Company", line_test: "Sandbox, test money", line_demo: "Demo, made-up data", line_eng: "Test money",
    k_pages: "Pages", k_invoice: "Invoices", k_supplier: "Suppliers", k_payment: "Payments", k_ask: "Ask Purser: {q}", k_n: "{n} results", k_1: "1 result", k_fail: "The search did not answer. Pages still work.", sections: "Sections", pages: "Pages", crumbs: "Breadcrumb", in_group: "Pages in {group}",
    demo_short: "Demo company · made-up data · test money", demo_leave: "Leave", due: "due {day}",
    per_month: "{amt} a month", flow_h: "How invoices flow to payment",
    flow_sub: "Where each of the {n} invoices is now, from the inbox to the books.", fl_received: "Received",
    fl_review: "Checked, needs a person", fl_faceid: "Waits for Face ID", fl_paid: "Paid", fl_booked: "{n} booked",
    fl_stopped: "Stopped before paying", fl_stopped_sub: "{blocked} blocked · {rejected} rejected · {dups} duplicates", fl_stopped_sub1: "{blocked} blocked · {rejected} rejected · {dups} duplicate",
    fl_none: "No invoices yet: the flow fills as they arrive.", act_spent: "{spent} of {cap} this month",
    act_more: "{n} agents in Purser", open: "Open", to_tx: "Payments", to_inv: "Invoices", to_agents: "Agents",
    st_code: "Not run here", st_switch: "Off by default", code_only: "Code only", how: "How it works",
    see: "Watch a negotiation", k_search: "Search", k_settings: "Settings", k_ph: "Search pages, settings, invoices", k_none: "Nothing found",
    sb_min: "Collapse the sidebar", sb_max: "Expand the sidebar", as_of: "{name} · figures as of {day}",
    k_cash: "Cash position", k_wait: "Invoices waiting for the CFO", k_paid: "Paid this month",
    k_paid_sub: "{n} invoices · {prev} in {month}", k_spend: "Agent spend vs limits",
    k_spend_sub: "of {cap} monthly limits · {n} cards", k_spend_none: "No agent card in the records",
    ag_h: "Agent status", ag_sub: "Spend against each card's monthly limit.",
    rails_h: "Connected rails", live: "Live", net_h: "Connected", net_sub: "Amsterdam · the demo company", net_to: "Open Connections",
  },
  nl: {
    g_overview: "Start", g_money: "Geld", g_agents: "Agents", g_security: "Beveiliging", g_connect: "Koppelen", b_more: "Meer",
    t_connections: "Alle koppelingen", t_pilot: "Programma", rq: "Vraag een pilot aan", rq_sub: "30 dagen met je eigen team",
    help: "Hulp", help_docs: "Handleidingen", help_status: "Werkt Purser?", acct: "Jouw account", acct_set: "Instellingen", acct_co: "Bedrijf", out: "Uitloggen",
    stop: "Stop alle betalingen", stop_on: "Betalingen zijn gestopt", stop_lost: "Purser gaf geen antwoord. Deze pagina kan nu niet tonen of betalingen gestopt zijn.", stop_unread: "Purser heeft daarna niet geantwoord, dus deze pagina kan de stand van nu niet tonen.", stop_again: "Probeer opnieuw", more_h: "Meer", more_co: "Bedrijf", line_test: "Sandbox, testgeld", line_demo: "Demo, verzonnen gegevens", line_eng: "Testgeld",
    k_pages: "Pagina's", k_invoice: "Facturen", k_supplier: "Leveranciers", k_payment: "Betalingen", k_ask: "Vraag Purser: {q}", k_n: "{n} resultaten", k_1: "1 resultaat", k_fail: "Het zoeken gaf geen antwoord. Pagina's werken nog wel.", sections: "Onderdelen", pages: "Pagina's", crumbs: "Kruimelpad",
    in_group: "Pagina's in {group}", demo_short: "Demobedrijf · verzonnen gegevens · testgeld", demo_leave: "Verlaten",
    due: "vervalt {day}", per_month: "{amt} per maand", flow_h: "Van factuur naar betaling",
    flow_sub: "Waar elk van de {n} facturen nu staat, van de inbox tot de boeken.", fl_received: "Ontvangen",
    fl_review: "Gecontroleerd, wacht op iemand", fl_faceid: "Wacht op Face ID", fl_paid: "Betaald",
    fl_booked: "{n} geboekt", fl_stopped: "Gestopt voor betaling",
    fl_stopped_sub: "{blocked} geblokkeerd · {rejected} afgewezen · {dups} dubbel", fl_stopped_sub1: "{blocked} geblokkeerd · {rejected} afgewezen · {dups} dubbel",
    fl_none: "Nog geen facturen: de stroom vult zich zodra ze binnenkomen.", act_spent: "{spent} van {cap} deze maand",
    act_more: "{n} agents in Purser", open: "Openen", to_tx: "Transacties", to_inv: "Facturen", to_agents: "Agents",
    st_code: "Hier niet gedraaid", st_switch: "Standaard uit", code_only: "Alleen code", how: "Hoe hij werkt",
    see: "Bekijk een onderhandeling", k_search: "Zoeken", k_settings: "Instellingen", k_ph: "Zoek pagina's, instellingen, facturen", k_none: "Niets gevonden",
    sb_min: "Zijbalk inklappen", sb_max: "Zijbalk uitklappen", as_of: "{name} · cijfers per {day}", k_cash: "Kaspositie",
    k_wait: "Facturen voor de CFO", k_paid: "Betaald deze maand", k_paid_sub: "{n} facturen · {prev} in {month}",
    k_spend: "Uitgaven agents vs limieten", k_spend_sub: "van {cap} maandlimiet · {n} kaarten",
    k_spend_none: "Geen agentkaart in de gegevens", ag_h: "Status van de agents",
    ag_sub: "Uitgaven tegen de maandlimiet van elke kaart.",
    rails_h: "Gekoppelde rails", live: "Live", net_h: "Gekoppeld", net_sub: "Amsterdam · het demobedrijf", net_to: "Open Koppelingen",
  },
} as const;

/** The pages in their groups, in the order of the menu: [group, its pages, the group's icon on a phone]. */
export const NAV_GROUPS: readonly (readonly [string, readonly string[], string])[] = [
  ["overview", ["overview", "pilot", "sandbox", "onboarding", "exit"], "house"],
  ["money", ["invoices", "transactions", "suppliers", "cash", "receivables", "books"], "receipt"],
  ["agents", ["agents", "passports", "tokenisation"], "bot"],
  ["security", ["security", "register", "pq", "records"], "shield-check"],
  ["connect", ["connections", "airwallex", "claude", "settings"], "menu"],
];

/** A page that is a tab of another one: only its parent stands in the menu while the parent is shown. */
export const NAV_UNDER: Readonly<Record<string, string>> = { airwallex: "connections", claude: "connections", onboarding: "pilot", exit: "pilot" };

/** A page outside the menu and the one it belongs to, for the menu's light and the line on top. */
export const NAV_PART_OF: Readonly<Record<string, string>> = { welcome: "pilot", fool: "pilot", own: "sandbox", report: "pilot", archive: "invoices", stopped: "invoices", callbacks: "suppliers", orders: "suppliers", shadow: "register", "approval-log": "register", "security-settings": "security", encrypted: "security", laptops: "security", company: "settings", closing: "overview", incident: "security", finder: "overview", payday: "overview", "month-end": "books", key: "overview" };

/** Each page's icon in the menu. */
export const TAB_ICONS: Readonly<Record<string, string>> = {
  overview: "house", invoices: "receipt", transactions: "arrow-left-right", suppliers: "users", cash: "coins", receivables: "arrow-down-left", books: "book-open", agents: "bot", passports: "key-round",
  tokenisation: "credit-card", security: "shield-check", register: "check", pq: "scan-face", connections: "plug", airwallex: "landmark", claude: "sparkles", pilot: "flag", sandbox: "flask", onboarding: "circle-check", exit: "file-text", records: "file-check", settings: "sliders-horizontal",
};

/**
 * Each page's name in the menu: its word key in the catalogue (src/ui/i18n.ts, English and Dutch), or null for a
 * product's own name. The menu, the search, the phone's segmented control and the Overview's "You open often" chips all
 * read the name from here (the chips once asked for keys that do not exist and showed "cs.nav.invoices").
 */
export const TAB_KEYS: Readonly<Record<string, string | null>> = {
  overview: "cs.nav.overview", invoices: "nav.invoices", suppliers: "cs.nav.suppliers", receivables: "cs.nav.ar", cash: "cs.nav.cash",
  transactions: "cs.nav.payments", books: "cs.nav.ledger", agents: "cs.nav.agents", passports: "cs.nav.passports", tokenisation: "cs.nav.tokens",
  airwallex: "cs.nav.awx", claude: null, connections: "cs.nav.connections", pilot: "cs.nav.pilot", sandbox: "cs.nav.sandbox", onboarding: "cs.nav.onboarding",
  exit: "cs.nav.exit", security: "cs.nav.security", register: "cs.nav.register", pq: "cs.nav.pq", records: "cs.nav.records", settings: "cs.nav.settings",
};

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const SHELL_JS = String.raw`
${/* --- The frame: sidebar, bottom tabs, a group's pages (22 Nov) --------------------------------------------------------- */""}
const SH_W=` + json(SHELL_WORDS) + String.raw`;
function sw(k,v){const W=SH_W[NL?'nl':'en'];let s=W[k]??SH_W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s}
const NAV_GROUPS=` + json(NAV_GROUPS) + String.raw`;
const NAV_UNDER=` + json(NAV_UNDER) + String.raw`,NAV_PART_OF=` + json(NAV_PART_OF) + String.raw`;
const TAB_IC=` + json(TAB_ICONS) + String.raw`;
const TAB_WHY=` + json(TAB_WHY) + String.raw`;
${/* A page's name, in the page's language: its catalogue key (TAB_KEYS), a product's own name as it is, else the id. */""}
const TAB_KEY=` + json(TAB_KEYS) + String.raw`;
function tabName(k){const key=Object.prototype.hasOwnProperty.call(TAB_KEY,k)?TAB_KEY[k]:undefined;return key?t(key):key===null?k.charAt(0).toUpperCase()+k.slice(1):k}
${/* The menu's words were set from the catalogue at the first paint; each page gets its icon, each group its name. A tab of
   another page (NAV_UNDER) says whose it is; the stylesheet leaves it out of the menu while that page is there. */""}
for(const a of document.querySelectorAll('#tabs a[data-tab]')){a.prepend(ic(TAB_IC[a.dataset.tab]||'circle-dot'));if(NAV_UNDER[a.dataset.tab])a.dataset.under=NAV_UNDER[a.dataset.tab]}
for(const g of document.querySelectorAll('#tabs [data-sg]'))g.textContent=sw('g_'+g.dataset.sg);
for(const a of document.querySelectorAll('#btabs a[data-group]')){const l=a.querySelector('.bl');if(l)l.textContent=sw(a.dataset.group==='more'?'b_more':'g_'+a.dataset.group)}
{const b=$('#btabs');if(b)b.setAttribute('aria-label',sw('sections'));for(const [id,k] of [['#tabs','pages'],['#crumbs','crumbs']]){const n=$(id);if(n)n.setAttribute('aria-label',sw(k))}const s=$('#demo .dr-short');if(s)s.textContent=sw('demo_short');const o=$('#demo-out .lv');if(o)o.textContent=sw('demo_leave')
  const r=$('#rqp');if(r)r.replaceChildren(el('b','',sw('rq')),el('span','',sw('rq_sub')));const h=$('#helpbtn');if(h){h.setAttribute('aria-label',sw('help'));h.title=sw('help')}const p=$('#stopbtn');if(p)p.querySelector('.tw').textContent=sw('stop');const c=$('#acctbtn');if(c){c.setAttribute('aria-label',sw('acct'));c.title=sw('acct')}const x=$('#out .ol');if(x)x.textContent=sw('out')}
const groupOf=(tab)=>{const k=NAV_PART_OF[tab]||tab;return NAV_GROUPS.find((g)=>g[1].includes(k))||null};
const tabAt=(k)=>/^[a-z-]+$/.test(k)?document.querySelector('#tabs a[data-tab='+k+']'):null,tabOn=(k)=>{const a=tabAt(k);return !!a&&!a.hidden};
${/* A page's family: the page it is a tab of and the tabs there are, or nothing when it stands alone. */""}
function familyOf(tab){const top=NAV_UNDER[tab]||tab;const all=[top,...Object.keys(NAV_UNDER).filter((k)=>NAV_UNDER[k]===top)].filter(tabOn);return all.length>1&&all.includes(top)?all:[]}
${/* The page a group opened last, so its tab on a phone goes back there. */""}
const LAST_IN={};
function navSync(){
  const tab=(location.hash.split('/')[1]||'').split('?')[0];const g=S?groupOf(tab):null,lit=NAV_PART_OF[tab]||tab;
  if(g&&g[1].includes(tab))LAST_IN[g[0]]=tab;
  ${/* The menu's light: the page itself, else the page it is a tab or a part of. */""}
  for(const a of document.querySelectorAll('#tabs a[data-tab]')){const k=a.dataset.tab;if(k===tab)a.setAttribute('aria-current','page');else if(k===lit||(k===NAV_UNDER[tab]))a.setAttribute('aria-current','true');else a.removeAttribute('aria-current')}
  for(const a of document.querySelectorAll('#btabs a[data-group]')){const k=a.dataset.group;const grp=NAV_GROUPS.find((x)=>x[0]===k);
    if(grp)a.href='#/'+(LAST_IN[k]||grp[1].find(tabOn)||grp[1][0]);
    if(k==='more'?tab==='more'||tab==='company'||tab==='whats-new'||(g&&g[0]==='connect'):g&&g[0]===k)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')}
  ${/* The page's tabs: its family on any screen, else on a phone the pages of its group (a laptop has those in the menu). */""}
  const sn=$('#subnav');if(sn){const fam=g?familyOf(tab):[],pages=fam.length?fam:g&&g[0]!=='connect'&&g[1].includes(tab)?g[1].filter(tabOn):[];sn.classList.toggle('fam',!!fam.length);
    if(pages.length>1){const want=pages.join(',')+'|'+tab;if(sn.dataset.k!==want){sn.dataset.k=want;sn.setAttribute('aria-label',sw('in_group',{group:sw('g_'+g[0])}));
      sn.replaceChildren(...pages.map((k)=>{const a=el('a','',fam.length&&!NAV_UNDER[k]&&SH_W.en['t_'+k]?sw('t_'+k):tabName(k));a.href='#/'+k;if(k===tab)a.setAttribute('aria-current','page');return a}))}
      sn.hidden=false;const on=sn.querySelector('a[aria-current]');if(on&&sn.scrollWidth>sn.clientWidth)sn.scrollLeft=Math.max(0,on.offsetLeft-(sn.clientWidth-on.offsetWidth)/2)}else{sn.hidden=true;sn.dataset.k=''}}
  ${/* The line on top: the page (behind the one it is a tab of) and, on a record's own page, its id. */""}
  const cr=$('#crumbs');if(cr&&!S)cr.replaceChildren();else if(cr){let sub='';try{sub=decodeURIComponent((location.hash.split('/')[2]||'').split('?')[0])}catch(e){}
    const own=!!tabAt(tab),name=own?tabName(tab):tab==='more'?sw('more_h'):(document.title.split(' · ')[1]||''),up=NAV_UNDER[tab]||NAV_PART_OF[tab];
    const to=(k,words)=>{const a=el('a','',words);a.href='#/'+k;return a},parts=[];
    if(up&&tabOn(up))parts.push(to(up,tabName(up)));if(sub&&own)parts.push(to(tab,name),el('b','',tab==='connections'&&sub==='own-bank'?t('cs.cx.own'):sub));else parts.push(el('b','',name.replace('ingsinst','ings\u00adinst')));
    cr.replaceChildren(...parts.flatMap((p,i)=>i?[el('span','cs','/'),p]:[p]))}
  ${/* What this page is for, on top of a page of the menu, for whoever tries Purser in a sandbox company (./consoleWhy.ts). */""}
  let wy=$('#tabwhy');if(!wy){wy=el('p','');wy.id='tabwhy';const c=document.querySelector('.ctop');if(c)c.after(wy)}const says=S&&inSandbox(ME)&&location.hash.split('/').length<3&&TAB_WHY[NL?'nl':'en'][tab]||'';wy.hidden=!says;wy.className=tab==='overview'||tab==='security'?'now':'';if(wy.textContent!==says)wy.textContent=says;
  ${/* Request a pilot for whoever is not in one: a sandbox company is (its pilot key opened it), with or without the pilot's own pages. */""}
  const rq=$('#rqp');if(rq)rq.hidden=!(S&&ME)||inSandbox(ME);const ag=$('#again');if(ag)ag.hidden=!inSandbox(ME);
  placeAsk();
}
${/* A button and the short menu it opens: arrows, Escape, a click elsewhere or another page closes it. */""}
function popMenu(b,m){if(!b||!m)return;b.setAttribute('aria-expanded','false');
  const its=()=>[...m.querySelectorAll('a,button,summary')].filter((x)=>!x.hidden&&!x.disabled&&(x.tagName==='SUMMARY'||!x.closest('details:not([open])')));
  const shut=(back)=>{if(m.hidden)return;m.hidden=true;b.setAttribute('aria-expanded','false');if(back)b.focus()};
  b.addEventListener('click',()=>{if(!m.hidden)return shut();m.hidden=false;b.setAttribute('aria-expanded','true');const f=its()[0];if(f)f.focus()});
  m.addEventListener('click',(e)=>{if(e.target.closest('a,button'))shut()});
  m.addEventListener('keydown',(e)=>{const xs=its(),i=xs.indexOf(document.activeElement);if(e.key==='Escape'){e.preventDefault();shut(true)}else if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const n=xs[(i+(e.key==='ArrowDown'?1:-1)+xs.length)%xs.length];if(n)n.focus()}});
  document.addEventListener('pointerdown',(e)=>{if(!m.contains(e.target)&&!b.contains(e.target))shut()});window.addEventListener('hashchange',()=>shut())}
const outLink=(words,path)=>{const a=el('a','',[words,ic('external-link')]);a.href=CFG.site+path;a.target='_blank';a.rel='noopener noreferrer';return a};
{const m=$('#helpmenu');if(m){const w=el('a','',wn('h'));w.href='#/whats-new';const ag=el('button','',poS('again'));ag.type='button';ag.id='again';ag.hidden=true;ag.onclick=playAgain;m.prepend(outLink(sw('help_docs'),'/docs'),w,ag,outLink(sw('help_status'),'/status'));popMenu($('#helpbtn'),m)}
  const a=$('#acct');if(a){const l=(k,h)=>{const x=el('a','',sw(k));x.href=h;return x};a.querySelector('#who').after(l('acct_set','#/settings'),l('acct_co','#/company'));popMenu($('#acctbtn'),a)}}
${/* Stop all payments, from any page: the same card, with the same question, the same permission and the same passkey as in
   Settings (stopCard). It stops at once and starts again only with that passkey. Another page closes it. The button
   always answers: when Purser does not (or not within 8 seconds), the card says so and asks again (stopLost). */""}
async function openStop(){const old=$('#estop');if(old&&!old.closest('dialog')){old.scrollIntoView({block:'center'});const f=old.querySelector('button');if(f)f.focus();return}
  if($('#stopdlg'))return;
  const card=await stopSoon();
  if(!card)return stopSync(null);if($('#stopdlg'))return;const x=btn('','ghost','x');x.setAttribute('aria-label',t('close'));
  const d=el('dialog','stopdlg',[x,card]);d.id='stopdlg';d.setAttribute('aria-label',sw('stop'));x.onclick=()=>d.close();const away=()=>d.close();addEventListener('hashchange',away);d.onclose=()=>{removeEventListener('hashchange',away);d.remove()};d.onclick=(e)=>{if(e.target===d)d.close()};
  document.body.append(d);d.showModal()}
${/* Hidden only where there is nothing to stop: signed out, a guest, or an engine that answered without one. An engine that
   does not answer keeps the button, with the last words known. */""}
function stopSync(st0){const st=stopKnown(st0),on=!!(CFG.engine&&S&&!S.guest)&&(st?!!st.emergency_stop:ENG.down),stopped=!!(on&&st&&stopOn(st));for(const b of document.querySelectorAll('.stop-all')){b.hidden=!on;b.classList.toggle('is-on',!!stopped);(b.querySelector&&b.querySelector('.tw')||b).textContent=sw(stopped?'stop_on':'stop')}}
{const b=$('#stopbtn');if(b)b.onclick=openStop}
${/* More (#/more): what a phone's bottom bar has no room for, and every other page once more, a tap away. */""}
async function moreView(){const onPage=running();title(sw('more_h'));const m=await me();shell();
  const row=(icon,words,href)=>{const a=el('a','row-s mo-r',[ic(icon),el('b','',words),ic('chevron-right')]);a.href=href;return a};
  const page=(k)=>row(TAB_IC[k],tabName(k),'#/'+k),out=[el('div','head',el('div','',el('h1','',sw('more_h'))))];
  for(const [g,pages] of [NAV_GROUPS[NAV_GROUPS.length-1],...NAV_GROUPS.slice(0,-1)]){const ps=pages.filter(tabOn);if(g==='overview'||!ps.length)continue;
    const c=el('div','card rows',ps.map(page));if(g==='connect')c.append(row('landmark',sw('more_co')+': '+coName(m.tenant.name),'#/company'));out.push(el('div','lab',el('h2','',sw('g_'+g))),c)}
  const stop=btn(sw('stop'),'danger stop-all');stop.hidden=true;stop.onclick=openStop;
  const leave=btn(sw('out'),'','log-out');leave.onclick=()=>$('#out').click();
  const help=el('div','card rows mo-help',[outLink(sw('help_docs'),'/docs'),outLink(sw('help_status'),'/status')]);for(const a of help.children)a.className='row-s mo-r';
  help.children[0].after(row('info',wn('h'),'#/whats-new'));
  if(inSandbox(m)){const f=el('button','row-s mo-r',[ic('play'),el('b','',poS('again')),ic('chevron-right')]);f.type='button';f.onclick=playAgain;help.append(f)}
  if(inSandbox(m)){const f=el('button','row-s mo-r',[ic('mail'),el('b','',cwm('fbx_open')),ic('chevron-right')]);f.type='button';f.onclick=()=>openFb();help.append(f)}
  else help.append((()=>{const a=outLink(sw('rq'),'/pilot');a.className='row-s mo-r';return a})());
  out.push(el('div','lab',el('h2','',sw('help'))),help,el('div','acts mo-end',[stop,leave]));if(!onPage())return;view().replaceChildren(...out);
  if(CFG.engine)stopSync(await engineStatus())}
${/* Search (Ctrl K, or the menu's field): pages by name and settings by title at once (settingsFind, ./consoleSettings.ts:
   it opens a setting on its page and never changes one); invoices, suppliers and payments of this company as the API
   finds them (GET /v1/search, the company's own rows); last, the same words to Ask Purser. Arrows choose, Enter opens,
   Escape closes; a screen reader hears the choice (a combobox and its list) and how many there are. */""}
function palette(q0){
  let d=$('#kdlg');
  if(!d){const inp=el('input','field');inp.autocomplete='off';inp.spellcheck=false;inp.placeholder=sw('k_ph');for(const [k,v] of [['role','combobox'],['aria-label',sw('k_search')],['aria-expanded','true'],['aria-controls','klist'],['aria-autocomplete','list']])inp.setAttribute(k,v);
    const ul=el('ul','kr');ul.id='klist';ul.setAttribute('role','listbox');ul.setAttribute('aria-label',sw('k_search'));const say=el('p','vh');say.setAttribute('role','status');
    d=el('dialog','kdlg',[el('div','kq',[ic('search'),inp]),ul,say]);d.id='kdlg';d.setAttribute('aria-label',sw('k_search'));document.body.append(d);
    let found=[],failed=false,seq=0,timer=0;
    const opts=()=>[...ul.querySelectorAll('[role=option]')];
    const pick=(li)=>{for(const o of opts())o.setAttribute('aria-selected',String(o===li));if(li){inp.setAttribute('aria-activedescendant',li.id);li.scrollIntoView({block:'nearest'})}else inp.removeAttribute('aria-activedescendant')};
    d._draw=()=>{const q=inp.value.trim().toLowerCase(),kids=[];let n=0;
      const add=(icon,main,small,right,run)=>{const li=el('li','',[ic(icon),el('span','k-m',main),small?el('small','',small):null,right?el('span','num',right):null]);li.id='ko-'+n++;li.setAttribute('role','option');li.onclick=()=>{d.close();run()};kids.push(li)};
      const head=(k)=>{const li=el('li','k-h',sw(k));li.setAttribute('role','presentation');kids.push(li)};
      const pages=[...document.querySelectorAll('#tabs a[data-tab]')].filter((a)=>!a.hidden||q).map((a)=>[a.dataset.tab,groupOf(a.dataset.tab)]).filter(([k,g])=>(tabOn(k)||NON_AP_TABS.includes(k))&&(!q||(tabName(k)+' '+(g&&g[1].length>1?sw('g_'+g[0]):'')).toLowerCase().includes(q)));
      const sets=settingsFind(q,ME,()=>{if(d.open)d._draw()}).slice(0,5),more=found.length||sets.length;
      if(q&&more&&pages.length)head('k_pages');
      for(const [k,g] of q&&more?pages.slice(0,4):pages)add(TAB_IC[k]||'circle-dot',tabName(k),g&&g[1].length>1?sw('g_'+g[0]):'','',()=>go('#/'+k));
      if(CFG.engine&&(!q||finName().toLowerCase().includes(q)))add('search',finName(),'','',()=>go('#/finder'));
      if(CFG.engine&&(!q||meName().toLowerCase().includes(q)))add('book-open',meName(),'','',()=>go('#/month-end'));
      if(CFG.engine&&(!q||payName().toLowerCase().includes(q)))add('calendar-range',payName(),'','',()=>go('#/payday'));
      if(!q||askKeyName().toLowerCase().includes(q))add('scan-face',askKeyName(),'','',()=>go('#/key'));
      if(sets.length)head('k_settings');for(const x of sets)add(x.icon,x.h,x.sec,'',()=>go('#/settings?at='+x.id));
      for(const kind of ['invoice','supplier','payment']){const xs=found.filter((x)=>x.kind===kind);if(xs.length)head('k_'+kind);for(const x of xs)add(kind==='invoice'?'receipt':kind==='supplier'?'users':'arrow-left-right',x.title,[x.detail,kind==='invoice'?stWord(x.status):''].filter(Boolean).join(', '),x.amount?ma(x.currency,x.amount):'',()=>go(x.href))}
      if(q.length>1&&$('#pask-fab'))add('sparkles',sw('k_ask',{q:inp.value.trim()}),'','',()=>askPurser(inp.value.trim()));
      const total=n-(q.length>1&&$('#pask-fab')?1:0);if(!total&&q)kids.unshift(el('li','kn',sw('k_none')));if(failed)kids.push(el('li','kn',sw('k_fail')));
      say.textContent=q?total===1?sw('k_1'):sw('k_n',{n:total}):'';ul.replaceChildren(...kids);pick(opts()[0])};
    inp.oninput=()=>{const q=inp.value.trim(),mine=++seq;clearTimeout(timer);if(q.length<2){found=[];failed=false}d._draw();if(q.length<2)return;
      timer=setTimeout(async()=>{let r=null;try{r=await api('/v1/search?q='+encodeURIComponent(q.slice(0,80)))}catch(e){}if(mine!==seq)return;failed=!r;found=(r&&r.items)||[];d._draw()},160)};
    inp.onkeydown=(e)=>{const xs=opts();let i=xs.findIndex((o)=>o.getAttribute('aria-selected')==='true');
      if((e.key==='ArrowDown'||e.key==='ArrowUp')&&xs.length){e.preventDefault();pick(xs[(i+(e.key==='ArrowDown'?1:-1)+xs.length)%xs.length])}
      else if(e.key==='Enter'&&xs[i]){e.preventDefault();xs[i].click()}};
    d._reset=()=>{found=[];failed=false;seq++};
    d.onclick=(e)=>{if(e.target===d)d.close()}}
  const inp=d.querySelector('input');d._reset();inp.value=typeof q0==='string'?q0:'';d._draw();if(!d.open)d.showModal();inp.focus();if(inp.value)inp.oninput()}
${/* A question typed here goes to Ask Purser's own panel (cloud/src/ask/page.ts), which answers it; nothing is sent before. */""}
function askPurser(q){document.dispatchEvent(new CustomEvent('purser-ask:open',{detail:{q}}))}
addEventListener('keydown',(e)=>{if((e.metaKey||e.ctrlKey)&&!e.altKey&&e.key.toLowerCase()==='k'&&document.body.classList.contains('signed-in')){e.preventDefault();const d=$('#kdlg');if(d&&d.open)d.close();else palette()}});
{const k=$('#kbtn');if(k){k.querySelector('.kt').textContent=sw('k_search');k.onclick=()=>palette();const kb=k.querySelector('kbd');if(!/Mac|iP/.test(navigator.platform||''))kb.textContent='Ctrl K';k.setAttribute('aria-label',sw('k_search')+' '+kb.textContent)}}
${/* The sidebar collapses to its icons (each named in its title); the choice is kept in this browser. */""}
function sbSet(min){document.documentElement.classList.toggle('sbmin',min);const b=$('#sbx');if(b){b.setAttribute('aria-pressed',String(min));b.setAttribute('aria-label',sw(min?'sb_max':'sb_min'));b.title=sw(min?'sb_max':'sb_min')}try{localStorage.setItem('purser.cloud.sb',min?'1':'')}catch(e){}}
{const b=$('#sbx');if(b)b.onclick=()=>sbSet(!document.documentElement.classList.contains('sbmin'));let v=false;try{v=localStorage.getItem('purser.cloud.sb')==='1'}catch(e){}sbSet(v);
  for(const a of document.querySelectorAll('#tabs a[data-tab]'))a.title=a.textContent}
${/* Ask Purser sits in the line on top, on a laptop and on a phone alike, where it covers nothing; it says its name there. */""}
const PHONE=matchMedia('(max-width: 1023px)');
function placeAsk(){const f=$('#pask-fab'),slot=$('#top-slot');if(!f||!slot)return;if(!f.querySelector('.ask-ic')){const i=ic('sparkles');i.classList.add('ask-ic');f.append(i,el('span','ask-w',(f.dataset.tip||'Ask Purser').split(/(?= )/).map((w,n)=>n?el('span','ask-p',w):w)))}
  if(!document.body.classList.contains('signed-in')){if(f.parentElement!==document.body)document.body.append(f);return}
  if(f.parentElement!==slot)slot.append(f)}
PHONE.addEventListener('change',placeAsk);setTimeout(placeAsk,0);
${/* Rise in on the next frame; reduced motion shows everything at once (CSS). */""}
const riseIn=(root)=>requestAnimationFrame(()=>{for(const n of (root||view()).querySelectorAll('.rise'))n.classList.add('in')});
${/* A card's link to the page its figures come from, in its header. */""}
function cardLink(card,href,label){const a=el('a','dlink',[label,ic('chevron-right')]);a.href=href;const h=card.querySelector('.dh');if(h){h.classList.add('withlink');h.append(a)}return card}

${/* Sent, and no answer: a payment of it may be out (./stands.ts). The first screen says so of one that waits, its own list of requests of any other, and of that one too when the first screen does not answer. */""}
const mayBeOut=(i,at,w=i.status==='waiting_cfo')=>!!i.may_be_out||(w&&at?at[i.id]==='unfinished':!/^paid/.test(i.status)&&(i.unsettled||[]).some((q)=>q.proposal_id!==i.proposal_id||!i.own_bank&&(!w||q.why!=='unread')));
function payFlow(items,booked,dups,cur0,at){
  const n=items.length;if(!n)return el('section','card dcard rise pflow-c',[el('div','dh',[el('h2','',sw('flow_h'))]),chartEmpty(sw('fl_none'))]);
  const sum=(xs)=>{const per={};for(const i of xs)per[i.currency]=(per[i.currency]||0)+inC(i);const e=Object.entries(per).sort((a,b)=>(a[0]===cur0?-1:b[0]===cur0?1:b[1]-a[1]));return e.length?e.map(([c,v])=>mc(c,v)).join(' · '):'—'};
  const is=(ss)=>items.filter((i)=>ss.includes(i.status)&&!mayBeOut(i,at));
  const known=['waiting_cfo','bank_file','paid','paid_elsewhere','blocked','rejected'];const review=items.filter((i)=>!known.includes(i.status));
  const paid=is(['paid']),nb=paid.filter((i)=>booked[i.id]&&booked[i.id].length).length;
  const stage=(k,icon,label,xs,href,extra)=>{const a=el('a','pf-st pf-'+k+(xs.length?'':' zero'),[el('span','pf-dot',ic(icon)),el('b','pf-n num',String(xs.length)),el('span','pf-l',label),el('span','pf-a num',xs.length?sum(xs):'—'),extra||null]);a.href=href;return el('li','',a)};
  const ol=el('ol','pflow',[stage('in','inbox',sw('fl_received'),items,'#/invoices'),stage('rv','triangle-alert',sw('fl_review'),review,'#/invoices?f=act'),
    stage('fid','scan-face',sw('fl_faceid'),is(['waiting_cfo']),'#/invoices?f=waiting_cfo'),stage('pd','circle-check',sw('fl_paid'),paid,'#/invoices?f=paid',nb?el('span','pf-x',[ic('file-check'),sw('fl_booked',{n:nb})]):null)]);
  const stopped=is(['blocked','rejected']).filter((i)=>!ownPay(i));
  const off=el('a','pf-off',[ic('octagon-x'),el('span','',[el('b','',sw('fl_stopped')+' '),el('span','num',String(stopped.length+dups))]),el('span','sub',sw(dups===1?'fl_stopped_sub1':'fl_stopped_sub',{blocked:is(['blocked']).filter((i)=>!ownPay(i)).length,rejected:is(['rejected']).length,dups}))]);off.href='#/invoices?f=blocked';
  return cardLink(el('section','card dcard rise pflow-c',[el('div','dh',[el('h2','',sw('flow_h')),el('p','',sw('flow_sub',{n}))]),ol,off]),'#/invoices',sw('to_inv'))}
${/* One line per agent the records name: spent against its monthly limit, its newest decision, a link to its record. */""}
function agentStrip(agents){
  if(!agents||!agents.length)return null;
  const rows=agents.map((a)=>{const c=a.card;const spent=c&&c.per_month&&c.spent_month!==null&&c.spent_month!==undefined?toCents(c.spent_month):null,cap=c&&c.per_month?toCents(c.per_month):0;
    const C=c?cur(c.currency)+gap(c.currency):'';const bar=el('span','as-bar'+(spent!==null&&spent>=cap?' full':''));const f=el('span','');f.style.width=(spent!==null&&cap>0?Math.min(100,spent/cap*100):0).toFixed(1)+'%';bar.append(f);
    const d=(a.decisions||[])[0];const o=d?(OUTCOME[d.outcome]||OUTCOME.note):null;
    const r=el('a','as-row g'+passHue(a),[el('span','as-av h'+passHue(a),ic('bot')),el('span','as-b',[el('b','',a.name),spent!==null?el('span','sub num',sw('act_spent',{spent:C+cents(spent),cap:C+cents(cap)})):el('span','sub',a.role||'')]),
      spent!==null?bar:el('span',''),d?el('span','as-d',[el('span','obadge '+o[1],[ic(o[0]),t('cs.agents.out.'+(OUTCOME[d.outcome]?d.outcome:'note'))]),el('span','as-dt',d.text.replace(/\s*\(code's fallback, no model\)$/,''))]):el('span',''),ic('chevron-right')]);
    r.href='#/agents?a='+encodeURIComponent(a.id);return r});
  const more=el('a','as-more',[sw('act_more',{n:ROSTER.length}),ic('chevron-right')]);more.href='#/agents';
  return el('div','astrip',[...rows,more])}

${/* --- The Agents page: every agent in Purser ----------------------------------------------------------------------------
   In Dutch, the roster's words as cloud/src/consoleNl.ts has them (its ids, models, switches and paths stay). */""}
const ROSTER=nxOwn(` + json(ROSTER) + String.raw`);
const REPO_BLOB=` + json(REPO_BLOB) + String.raw`;
${/* A link to an agent's record (#/agents?a=id) opens its details and scrolls to it, once drawn. */""}
function openAgentFromQuery(q){const id=q&&q.get&&q.get('a');if(!id)return;
  const sec=[...view().querySelectorAll('.wagent')].find((s)=>{const p=s.querySelector('.wdetail');return p&&p.id==='agent-'+id.replace(/[^a-z0-9]+/gi,'-')+'-details'})||$('#roster-'+CSS.escape(id));
  if(!sec)return;const b=sec.querySelector('button.wmore');if(b&&b.getAttribute('aria-expanded')!=='true')b.click();
  requestAnimationFrame(()=>sec.scrollIntoView({block:'start',behavior:RM()?'auto':'smooth'}))}
`;

export const SHELL_CSS = `
#view > .head { align-items: flex-end; gap: 12px 20px; margin-bottom: 20px; }
.signed-in #view h1 { margin: 0; font-size: 24px; font-weight: 680; letter-spacing: -.022em; line-height: 1.2; }
#view > .head .lede { margin: 4px 0 0; max-width: 80ch; color: var(--muted); font-size: 13.5px; line-height: 1.5; }
@media (max-width: 640px) { .signed-in #view h1 { font-size: 22px; } #view > .head { margin-bottom: 16px; } }
.card.list, .card.panel { overflow: clip; }
.signed-in :focus-visible { outline: 2px solid color-mix(in srgb, var(--accent) 70%, transparent); outline-offset: 2px; }
.signed-in .btn { height: 34px; padding: 0 14px; border-radius: 8px; font-size: 13.5px; font-weight: 600; box-shadow: none; }
.signed-in .btn.primary { background: color-mix(in srgb, var(--accent-ink) 88%, #000); border-color: transparent; color: #fff; }
${/* Dark (axe, 3 Dec: #fff on #5c8bd6 was 3.43:1): the dark tokens' own pair, dark ink on the light accent, 9.7:1. */""}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .signed-in .btn.primary { background: var(--accent); color: var(--btn-ink); } }
:root[data-theme="dark"] .signed-in .btn.primary { background: var(--accent); color: var(--btn-ink); }
.signed-in .btn.primary:hover { filter: brightness(1.08); }
.signed-in .form-row { align-items: end; } .signed-in .form-row label { font-size: 12px; font-weight: 600; margin-bottom: 4px; }
.signed-in .form-row .field { height: 34px; padding-top: 0; padding-bottom: 0; }
.signed-in .trow .what b, .signed-in .row .sup b { font-weight: 600; }
.signed-in .bar { gap: 6px; margin-bottom: 12px; }
.signed-in .chip { height: 28px; padding: 0 10px; border-radius: 7px; border-color: var(--line); font-size: 13px; font-weight: 550; }
.signed-in .chip b { color: var(--faint); font-weight: 600; }
.signed-in .chip[aria-pressed="true"] { background: color-mix(in srgb, var(--accent) 14%, var(--surface)); color: var(--text); border-color: color-mix(in srgb, var(--accent) 40%, var(--line)); }
.signed-in .chip[aria-pressed="true"] b { color: var(--accent); }
.signed-in .row, .signed-in .trow { gap: 12px; padding: 9px 16px; min-height: 52px; border-top-color: var(--line); font-size: 13.5px; transition: background .12s; }
.signed-in .row.th, .signed-in .trow.th { position: sticky; top: var(--top); z-index: 3; min-height: 0; padding-top: 8px; padding-bottom: 8px; font-size: 11.5px; font-weight: 600; letter-spacing: .05em; color: var(--faint); background: color-mix(in srgb, var(--sunken) 70%, var(--surface)); border-bottom: 1px solid var(--line); }
.signed-in a.row:hover, .signed-in button.trow:hover { background: var(--hover); }
.signed-in .row .sup, .signed-in .trow .what { font-weight: 600; }
.signed-in .row .amt, .signed-in .trow .amt { font-weight: 600; font-variant-numeric: tabular-nums; }
.signed-in .row .sub, .signed-in .trow .sub { font-size: 12px; }
.signed-in .av2 { width: 26px; height: 26px; border-radius: 7px; font-size: 10.5px; }
.signed-in .st { padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; line-height: 1.35; }
.signed-in .table { font-size: 13.5px; }
.signed-in .table th { padding: 8px 14px; font-size: 11.5px; font-weight: 600; color: var(--faint); background: color-mix(in srgb, var(--sunken) 70%, var(--surface)); border-bottom: 1px solid var(--line); }
.signed-in .table td { padding: 9px 14px; border-top-color: var(--line); }
.signed-in .table tbody tr:hover td { background: var(--hover); }
.signed-in .table td.r, .signed-in .table th.r, .signed-in .num { font-variant-numeric: tabular-nums; }
.signed-in .pill { padding: 2px 8px; font-size: 12px; font-weight: 600; }
.signed-in .tiles { gap: 12px; }
.signed-in .tile { padding: 14px 16px; }
.signed-in .tile .l { font-size: 12px; font-weight: 600; letter-spacing: .03em; color: var(--muted); }
.signed-in .tile .v { font-size: clamp(18px, 1.6vw, 22px); font-weight: 680; }
.signed-in .tile .x { font-size: 12px; line-height: 1.45; color: var(--faint); }
.signed-in .dcard { padding: 18px 20px; }
.signed-in .dcard .dh { margin-bottom: 14px; } .signed-in .dcard .dh p { margin: 2px 0 0; font-size: 12.5px; color: var(--muted); }
.signed-in .panel h2 { font-size: 15px; font-weight: 650; }
.signed-in dl.read { gap: 0; font-size: 13.5px; }
.signed-in dl.read dt, .signed-in dl.read dd { padding: 8px 0; border-top: 1px solid var(--line); }
.signed-in dl.read dt:first-of-type, .signed-in dl.read dt:first-of-type + dd { border-top: 0; }
.signed-in dl.read dt { color: var(--muted); font-size: 12.5px; }
.signed-in #foot { font-size: 12px; border-top-color: var(--line); } .signed-in .foot-awx { padding-bottom: 20px; }
.signed-in .dhead .money .big { font-size: 28px; font-weight: 680; letter-spacing: -.025em; } .signed-in .drawer .big { font-size: 26px; font-weight: 680; }
.signed-in .note-ok, .signed-in .note-bad, .signed-in .note-info { border-radius: 8px; font-size: 13px; font-weight: 500; }
.empty { padding: 32px 20px; text-align: center; color: var(--muted); display: grid; gap: 4px; justify-items: center; }
.empty b { color: var(--text); font-size: 15px; }
.dcard .dh.withlink { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 12px; align-items: start; }
.dcard .dh.withlink > :not(.dlink) { grid-column: 1; }
.dcard .dh .dlink { grid-column: 2; grid-row: 1; display: inline-flex; align-items: center; gap: 2px; font-size: 13px; font-weight: 650; color: var(--accent); text-decoration: none; white-space: nowrap; padding: 2px 0; }
.dcard .dh .dlink:hover { text-decoration: underline; }
.dcard .dh .dlink .ic svg { width: 14px; height: 14px; }
a.card.kpi { text-decoration: none; color: inherit; transition: border-color .15s, box-shadow .15s, transform .15s; }
a.card.kpi:hover { border-color: color-mix(in srgb, var(--accent) 35%, var(--border)); box-shadow: 0 1px 2px rgba(16,24,40,.05), 0 8px 20px -12px rgba(16,24,40,.25); }
@media (max-width: 640px) { .ny-h { grid-template-columns: 44px minmax(0, 1fr); } .ny-ic { width: 44px; height: 44px; } .btn.ny-go { grid-column: 1 / -1; justify-content: center; height: 46px; } .ny-t h2 { font-size: 17px; } }
ol.pflow { list-style: none; margin: 4px 0 0; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; position: relative; counter-reset: none; }
ol.pflow > li { position: relative; min-width: 0; }
ol.pflow > li:not(:last-child)::before { content: ""; position: absolute; top: 21px; left: 54px; right: -8px; height: 2px; border-radius: 2px; background: linear-gradient(90deg, color-mix(in srgb, var(--accent) 40%, var(--border)), var(--border)); }
ol.pflow > li:not(:last-child)::after { content: ""; position: absolute; top: 18px; left: 54px; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); opacity: 0; }
a.pf-st { display: grid; gap: 2px; text-decoration: none; color: inherit; padding: 0 0 4px; border-radius: 12px; }
a.pf-st:hover .pf-l { color: var(--accent); }
.pf-dot { width: 44px; height: 44px; margin-bottom: 10px; border-radius: 14px; display: grid; place-items: center; background: var(--sunken); color: var(--muted); position: relative; z-index: 1; box-shadow: 0 0 0 4px var(--surface); }
.pf-fid .pf-dot { background: var(--accent); color: #fff; } .pf-pd .pf-dot { background: var(--ok-soft); color: var(--ok); } .pf-rv .pf-dot { background: var(--warn-soft); color: var(--warn); } .pf-in .pf-dot { background: var(--accent-soft); color: var(--accent); }
.pf-st.zero .pf-dot { background: var(--sunken); color: var(--faint); }
.pf-n { font-size: 26px; line-height: 1.1; font-weight: 700; letter-spacing: -.02em; }
.pf-l { font-size: 13px; font-weight: 600; color: var(--muted); line-height: 1.3; }
.pf-a { margin-top: 4px; font-size: 13px; color: var(--text); font-weight: 600; overflow-wrap: anywhere; }
.pf-x { display: inline-flex; align-items: center; gap: 4px; margin-top: 2px; font-size: 12px; color: var(--ok); font-weight: 600; } .pf-x .ic svg { width: 13px; height: 13px; }
a.pf-off { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; margin-top: 16px; padding: 10px 12px; border-radius: 10px; background: var(--sunken); color: var(--muted); font-size: 13px; text-decoration: none; }
a.pf-off b { color: var(--text); } a.pf-off .ic { color: var(--bad); display: inline-flex; } a.pf-off:hover { color: var(--text); }
@media (prefers-reduced-motion: no-preference) {
  .rise.in ol.pflow > li:not(:last-child)::after { animation: pfdot 3s cubic-bezier(.45, 0, .25, 1) infinite; }
  .rise.in ol.pflow > li:nth-child(2)::after { animation-delay: 1s; } .rise.in ol.pflow > li:nth-child(3)::after { animation-delay: 2s; }
  @keyframes pfdot { 0% { left: 54px; opacity: 0; } 15% { opacity: .9; } 80% { opacity: .9; } 100% { left: calc(100% - 4px); opacity: 0; } }
  .rise .pf-dot { transform: scale(.85); opacity: .4; transition: transform .45s cubic-bezier(.2, .8, .2, 1), opacity .45s; }
  .rise.in .pf-dot { transform: none; opacity: 1; }
  .rise.in li:nth-child(2) .pf-dot { transition-delay: .08s; } .rise.in li:nth-child(3) .pf-dot { transition-delay: .16s; } .rise.in li:nth-child(4) .pf-dot { transition-delay: .24s; }
}
@media (max-width: 760px) {
  ol.pflow { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); row-gap: 18px; }
  ol.pflow > li::before, ol.pflow > li::after { display: none; }
  .pf-n { font-size: 21px; }
}
.astrip { display: grid; margin: 0 0 14px; border-top: 1px solid var(--border); }
a.as-row { display: grid; grid-template-columns: 34px minmax(0, 1fr) minmax(80px, 160px) 16px; gap: 4px 12px; align-items: center; padding: 11px 2px; border-bottom: 1px solid var(--border); text-decoration: none; color: inherit; }
a.as-row > .as-av { grid-row: 1 / span 2; align-self: start; } a.as-row > .as-d { grid-column: 2 / 4; grid-row: 2; } a.as-row > .ic { grid-column: 4; grid-row: 1 / span 2; }
a.as-row:hover { background: color-mix(in srgb, var(--accent-soft) 45%, transparent); }
.as-av { width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center; color: var(--text); background: var(--sunken); }
.as-b { display: grid; min-width: 0; } .as-b b { font-size: 14px; } .as-b .sub { font-size: 12.5px; }
.as-bar { display: block; height: 6px; border-radius: 999px; background: var(--sunken); overflow: hidden; }
.as-bar > span { display: block; height: 100%; border-radius: 999px; background: var(--accent); transform-origin: left center; }
.as-bar.full > span { background: var(--bad); }
.as-d { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 13px; }
.as-dt { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
a.as-more { display: inline-flex; align-items: center; gap: 2px; padding-top: 10px; font-size: 13px; font-weight: 650; color: var(--accent); text-decoration: none; }
@media (prefers-reduced-motion: no-preference) { .rise .as-bar > span { transform: scaleX(0); transition: transform .6s cubic-bezier(.2, .7, .2, 1) .15s; } .rise.in .as-bar > span { transform: scaleX(1); } }
@media (max-width: 760px) { a.as-row { grid-template-columns: 34px minmax(0, 1fr) 16px; } a.as-row > .as-bar { grid-column: 2; grid-row: 3; } a.as-row > .as-d { grid-column: 2; grid-row: 2; } a.as-row > .ic { grid-column: 3; grid-row: 1 / span 3; } a.as-row > .as-av { grid-row: 1 / span 3; } }
@media (max-width: 640px) { .roster .sec-h p { display: none; } }
@media (max-width: 760px) { .rs-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.rs-h { display: grid; grid-template-columns: 34px minmax(0, 1fr) auto; gap: 10px; align-items: center; }
@media (prefers-reduced-motion: no-preference) { article.rs.on .rs-st i { animation: rspulse 2.4s ease-in-out infinite; } @keyframes rspulse { 50% { box-shadow: 0 0 0 4px color-mix(in srgb, var(--ok) 20%, transparent); } } }
@media (max-width: 640px) { .rs-job { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; } }
.rs-hb h4 { margin: 0 0 6px; font-size: 11.5px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--faint); }
.btn.sm { height: 34px; padding: 0 12px; font-size: 13px; gap: 6px; text-decoration: none; }
.btn.sm.ghost2 { background: transparent; }
details.rs-how summary { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; list-style: none; font-size: 13px; font-weight: 650; color: var(--accent); }
details.rs-how summary::-webkit-details-marker { display: none; }
details.rs-how summary .ic { transition: transform .2s; } details.rs-how[open] summary .ic { transform: rotate(180deg); }
.rs-hb { display: grid; gap: 8px; margin-top: 8px; font-size: 13px; } .rs-hb p { margin: 0; }
ul.rs-code { list-style: none; margin: 0; padding: 0; display: grid; gap: 3px; } ul.rs-code a { font-size: 12.5px; color: var(--accent); overflow-wrap: anywhere; }
.agents.wallet { align-items: start; }
.wagent:not(.open) button.wpass { flex: none; }
`;
