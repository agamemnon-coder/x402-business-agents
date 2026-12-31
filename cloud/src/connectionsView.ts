// Purser Cloud's Connections page (20 Nov, the owner: "Purser connects to everything and everyone, findable in Purser
// Cloud"; 21 Nov: its own tab). 22 Dec 2026 (the owner: "clean, like Cloudflare's dashboard"): the page is "Connections"
// and one sentence (cloud/src/console.ts), then
//   - a search field;
//   - "Connected": only what this company has connected (GET /v1/connections/mine), one row each; an empty state in one
//     line with the best first step; nothing about a company for a reader who may not see its rows;
//   - "Add a connection": Your books, Your bank, Your AI, then "More" folded (chat, e-mail and alerts; developers;
//     sign-in; payment rails). One row per connection: its mark, its name, what it does in at most eight words, its
//     status in plain words, how many steps it takes, and a button only where the console really does something (o.action,
//     cloud/src/console.ts); the rest folds open under "Details" (cxFacts): what it does in full, whether it ever ran for
//     real and when, what you do, and the guide only where it takes a developer (30 Dec 2026: for somebody who does the books).
// The statuses are the catalogue's labels said plainly, never dropped and never better than they are (CX_STATUS): Works
// (live), Works with test data (sandbox, testnet, run once in a sandbox), Built, not tried live yet, File only, Planned;
// a connected one says Connected and, where it is not live, its label beside it. Inside a group what works comes first.
// No counter boxes, no pills; red only for refused or broken (none here). No class the console reads for the old page's
// row of jumps (cx-links, sub-h): there is none.
//
// One implementation serves the console and its test: CONNECTIONS_VIEW_JS is plain script the console carries as it is
// (cloud/src/console.ts puts it in at __UI__), and test/connections-hub.test.ts runs the same text with a stand-in for
// the page's el(). It builds elements only through el() and sets text as text; it calls nothing and reads no clock.

import { AIRWALLEX_LOGO_DATA_URL } from "./awxLogo.gen.js";
import { BRAND_LOGOS } from "./brandLogos.gen.js";
import { CONNECTION_PRODUCTS } from "./connectionProducts.js";

export const CONNECTIONS_VIEW_JS = String.raw`
${/* --- Connections ---------------------------------------------------------------------------------------------------- */""}
${/* The groups a company reads by what it wants to connect, in this order; "more" is folded. A connection whose id is not */""}
${/* listed goes under developers. */""}
const CX_GROUPS=[['books',['xero','exact','quickbooks','moneybird','xero-csv','exact-csv','quickbooks-csv','xero-runner','bc-odoo','t0','peppol-ubl','peppol-network']],
  ['bank',['airwallex','iso20022']],
  ['ai',['claude','mcp','chatgpt','ms-copilot','gh-copilot','lechat','cursor','vscode','gemini','windsurf','awx-codemode']]];
const CX_MORE=[['msg',['inbox','slack-teams','alerts']],['dev',['rest','webhook','export','sdks','power-automate','zapier-make','n8n','a2a']],['signin',['sign-in','workplace']],['rails',['alta','visa-airi','agent-api']]];
const cxSlug=(s)=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'');
${/* A catalogue label, said plainly; and how far it goes, for the order inside a group (what works first). */""}
const CX_STATUS={live:'works',sandbox:'test',testnet:'test',built_run_once_in_a_sandbox:'test',format_export:'file',built_not_tested_live:'built',planned:'planned'};
const CX_RANK={works:0,test:1,file:2,built:3,planned:4};
${/* Each row's mark: the products' own logos where they are on record (src/ui/logos/README.md; the page passes them in as */""}
${/* logos), else letters; an icon for Purser's own ways in and out. */""}
const CX_LOGO={airwallex:['airwallex'],alta:['alta'],claude:['claude'],mcp:['mcp'],chatgpt:['chatgpt'],cursor:['cursor'],vscode:['vscode'],
  gemini:['gemini'],windsurf:['windsurf'],'awx-codemode':['airwallex'],sdks:['typescript','python'],'zapier-make':['zapier','make'],n8n:['n8n'],'power-automate':['microsoft'],
  'xero-csv':['xero'],'xero-runner':['xero'],xero:['xero'],'quickbooks-csv':['quickbooks'],quickbooks:['quickbooks'],'exact-csv':['exact'],exact:['exact'],
  moneybird:['moneybird'],'bc-odoo':['microsoft','odoo'],'slack-teams':['slack','teams'],inbox:['gmail','microsoft'],'sign-in':['google','microsoft','apple'],
  alerts:['slack','teams'],workplace:['google','microsoft']};
${/* Visa in text only (review, 21 Nov): no Visa mark on Purser's pages outside /visa's attribution. */""}
const CX_MARK={'visa-airi':'Visa',t0:'T:0','peppol-ubl':'P','peppol-network':'P',iso20022:'ISO'};
const CX_ICON={'agent-api':'credit-card',rest:'link-2',webhook:'zap',a2a:'sparkles',export:'download'};
${/* "Connected" (22 Dec 2026, review): only what this company really switched on or used, read from its own data */""}
${/* (GET /v1/connections/mine: its keys, its connector tokens, its webhook, its chat channels, its alert targets, the */""}
${/* accounts it connected by OAuth). The cloud's mail domain is the platform's, not the */""}
${/* company's doing, so the inbox is not "connected" here. Each such row opens its own form. */""}
const CX_MINE={api_keys:{icon:'key-round',to:'#/settings?at=keys'},flow:{logos:['microsoft'],to:'#/settings?at=keys'},mcp:{logos:['mcp'],to:'#/connections/claude'},webhook:{icon:'zap',to:'#/connections/webhook'},
  slack:{logos:['slack'],to:'#/connections/chat'},teams:{logos:['teams'],to:'#/connections/chat'},alerts:{icon:'bell',to:'#/connections/alerts'},
  airwallex:{logos:['airwallex'],to:'#/connections/connect'},moneybird:{logos:['moneybird'],to:'#/connections/connect'},xero:{logos:['xero'],to:'#/connections/connect'},
  quickbooks:{logos:['quickbooks'],to:'#/connections/connect'},exact:{logos:['exact'],to:'#/connections/connect'}};
${/* A person's own linked sign-in is theirs, not the company's: it stays under Settings, not here. */""}
${/* One row per product (review): its ways in are its view's, each with its own status and button; the row says them all, */""}
${/* the weaker never hidden by the better. */""}
${/* The grouping is shared with the site's /connections (./connectionProducts.ts): one list, never two. */""}
const CX_PRODUCTS=${JSON.stringify(CONNECTION_PRODUCTS.map((p) => [p.id, p.name, p.ids]))};
${/* Your AI: these first; the others, never tried live, in one closed fold that says so. */""}
const CX_AI_FIRST=['mcp','claude','chatgpt'];
${/* A row's title without the catalogue's "(API)": the row's status and details say how it connects. */""}
const cxName=(n)=>String(n||'').replace(/ \(API\)$/,'');
${/* What a connection is, for somebody who does the books: what it does, whether it ever ran for real (with the day of the */""}
${/* run on record), how many things you do yourself and which, and one piece of advice where there is one. The guide is */""}
${/* English and for a developer, so only what takes one links to it. Also on the page where an account is connected. */""}
function cxFacts(x,k,t,tk,el,o){const day=/\d{4}-\d\d-\d\d/.exec(x.record||''),tip=tk('cs.cx.tip.'+x.id,''),n=x.steps||0;
  return [el('p','',x.what),el('p','',[el('b','',t('cs.cx.ran')+' '),day&&o&&o.day?t('cs.cx.ran.on',{day:o.day(day[0])}):t('cs.cx.ran.'+k)]),
    (o&&o.how)||x.needs?el('p','cx-needs',[el('b','',(o&&o.how?cxSteps(3,t)+': ':n?cxSteps(n,t)+': ':t('cs.cx.needs')+' ')),(o&&o.how)||x.needs]):null,tip?el('p','cx-tip',[el('b','',t('cs.cx.tip')+' '),tip]):null]}
const cxSteps=(n,t)=>t(n===1?'cs.cx.step_one':'cs.cx.steps',{n:String(n)});
function cxGroup(id){for(const [k,ids] of [...CX_GROUPS,...CX_MORE])if(ids.includes(id))return k;return 'dev'}
function connectionsViewOf(cat,t,tk,el,o){
  o=o||{};const mine=o.mine||null;
  const link=(href,text)=>{if(!/^https?:\/\//.test(String(href||'')))return null;const a=el('a','',text+' ↗');a.href=href;a.target='_blank';a.rel='noopener';return a};
  const nav=(href,text)=>{const a=el('a','btn',text);a.href=href;return a};
  const items=[].concat(cat.money||[],cat.connections||[]).map((x,i)=>({x,i,kind:x.kind})).concat((cat.planned||[]).map((x,i)=>({x,i:1000+i,kind:'planned'})));
  const statusOf=(it)=>CX_STATUS[cxSlug(it.kind)]||'built';
  const tile=(id,keys,icon,letters)=>{
    keys=(keys||[]).filter((k)=>o.logos&&o.logos[k]);
    if(keys.length)return el('span','cx-mark cx-logos n'+keys.length+(keys.some((k)=>k==='airwallex'||k==='alta')?' wide':''),keys.map((k)=>{const i=el('img','k-'+k);i.src=o.logos[k].uri;i.alt=o.logos[k].name;i.decoding='async';return i}));
    if(icon&&o.icon)return el('span','cx-mark ic-mark',[o.icon(icon)]);
    return el('span','cx-mark cx-letters',letters||'?')};
  const mark=(x)=>tile(x.id,CX_LOGO[x.id],CX_ICON[x.id],CX_MARK[x.id]||String(x.name||'?').slice(0,2));
  ${/* A wordmark cannot be read in a small square and may not be cut: it stands where the name is, whole; the square says what it is. */""}
  const word=(x)=>(CX_LOGO[x.id]||[]).find((k)=>(k==='airwallex'||k==='alta')&&o.logos&&o.logos[k]);
  const named=(x)=>{const k=word(x),b=el('b',k?'vh':'',nm(x));if(!k)return [b];const i=el('img','k-'+k);i.src=o.logos[k].uri;i.alt=nm(x);i.decoding='async';b.ariaHidden='true';return [el('span','cx-logos cx-word',[i]),b]};
  ${/* The status on the row itself: in words, with a dot that only repeats them. */""}
  const said=(k,soft)=>el('span','cx-st s-'+k+(soft?' soft':''),[el('i',''),t('cs.cx.st.'+k)]);
  const rows=[];
  const keep=(li,words)=>{rows.push([li,words.join(' ').toLowerCase()]);return li};
  const facts=(it)=>[...cxFacts(it.x,statusOf(it),t,tk,el,o),it.x.technical?el('p','cx-refs',[t('cs.cx.it')+' ',link(it.x.doc,t('cs.cx.guide'))]):null];
  const nm=(x)=>tk('cs.cx.n.'+x.id,cxName(x.name));
  const row=(it)=>{
    const x=it.x,st=statusOf(it),short=tk('cs.cx.short.'+x.id,'');
    const li=el('li','cx-row'+(st==='planned'?' planned':''),[word(x)?tile(x.id,null,CX_ICON[x.id]||'landmark',CX_MARK[x.id]):mark(x),el('div','cx-tx',[...named(x),el('span','cx-short',short),st!=='planned'&&x.steps?el('span','cx-short cx-steps',' · '+cxSteps(x.steps,t)):null,el('details','cx-d',[el('summary','',t('cs.cx.details')),...facts(it)])]),
      el('span','cx-sts',[said(st),x.id==='airwallex'&&o.bank==='test'?said('unused',true):null]),el('div','cx-act',[o.action?o.action(x):null])]);
    return keep(li,[x.name,nm(x),short,t('cs.cx.st.'+st),x.what])};
  ${/* A product with several ways in: one row, every way's status on it, each way with its own button in its view. */""}
  const product=([pid,own,ids])=>{const name=tk('cs.cx.p.'+pid,own);
    const ways=ids.map((id)=>items.find((it)=>it.x.id===id)).filter(Boolean);if(!ways.length)return null;
    const sts=ways.map(statusOf);
    ${/* A file beside a live link: "File download works. Live link built, not tried live yet." Each way's own state, the weakest included. */""}
    const hasFile=sts.includes('file');
    const lines=[...new Set(sts.map((k)=>k==='file'?'file_works':k==='built'&&hasFile?'link_built':k))];
    const view=el('ul','plain cx-ways',ways.map((it)=>el('li','cx-way',[el('div','cx-wh',[el('b','',nm(it.x)),said(statusOf(it),true),el('span','cx-act',[o.action?o.action(it.x):null])]),...facts(it)])));
    const li=el('li','cx-row cx-product',[tile(pid,CX_LOGO[pid]||CX_LOGO[ids[0]],CX_ICON[ids[0]],CX_MARK[ids[0]]||name.slice(0,2)),el('div','cx-tx',[el('b','',name),el('span','cx-short',tk('cs.cx.short.p.'+pid,'')),
      el('details','cx-d',[el('summary','',t('cs.cx.ways',{n:String(ways.length)})),view])]),el('span','cx-sts',lines.map((k)=>said(k))),el('div','cx-act','')]);
    return {li:keep(li,[name,...ways.map((it)=>it.x.name+' '+nm(it.x)+' '+it.x.what),...lines.map((k)=>t('cs.cx.st.'+k))]),rank:Math.min(...sts.map((k)=>CX_RANK[k])),i:CX_GROUPS[0][1].indexOf(ids[0])}};
  const merged=new Set(CX_PRODUCTS.flatMap((p)=>p[2]));
  const sorted=(list)=>list.slice().sort((a,b)=>CX_RANK[statusOf(a)]-CX_RANK[statusOf(b)]||a.i-b.i);
  ${/* Search: rows that match stay, groups with none left go, and the folds open while there is a query. */""}
  const search=el('input','field cx-q');search.type='search';search.placeholder=t('cs.cx.search');if(search.setAttribute)search.setAttribute('aria-label',t('cs.cx.search'));
  const none=el('p','sub cx-none',t('cs.cx.no_match'));none.hidden=true;
  const kids=[el('div','cx-find',[search]),none];
  ${/* Connected: the company's own rows, connected; a reader who may not see them is told that, and nothing more. */""}
  const on=mine?mine.filter((r)=>(r.status==='connected'||r.ending)&&CX_MINE[r.id]):[],how=(r)=>r.ending?'ending':r.lapses_at?'lapsing':'connected';
  const connSec=el('section','cx-sec cx-on',[el('h2','cx-h',t('cs.cx.connected')),
    !mine?el('p','sub cx-empty',t('cs.cx.mine_owner')):!on.length?el('p','sub cx-empty',t('cs.cx.none')):
    el('ul','plain cx-rows',on.map((r)=>{const c=CX_MINE[r.id],name=tk('cs.cx.mine.'+r.id,r.name);
      return keep(el('li','cx-row',[tile(r.id,c.logos,c.icon,c.letters),el('div','cx-tx',[el('b','',name),r.detail?el('span','cx-short',r.detail):null]),
        el('span','cx-sts',[said(how(r))]),el('div','cx-act',[nav(c.to,t('cs.cx.manage'))])]),[name,r.detail||'',t('cs.cx.st.'+how(r))])}))]);
  kids.push(connSec);
  ${/* Your bank says the bank this company's payments really run on (o.bank, the footer's own choice). */""}
  const own=o.own||null;
  const groupNote={ai:t('cs.cx.ai_line'),bank:t(o.bank==='test'?'cs.cx.bank_line_test':o.bank==='both'?'cs.cx.bank_line_both':'cs.cx.bank_line')+(own&&own.set?' '+t('cs.cx.bank_line_own',{last4:own.last4}):'')};
  ${/* The company's own bank (o.own, its own row and not the catalogue's): the account its test files are made from, by its last four digits. */""}
  const ownRow=()=>{const short=own.set?t('cs.cx.own_set',{last4:own.last4}):t('cs.cx.own_none'),st=own.set?'file':'not_set';
    return keep(el('li','cx-row cx-own',[tile('own-bank',null,'landmark','B'),el('div','cx-tx',[el('b','',t('cs.cx.own')),el('span','cx-short',short)]),el('span','cx-sts',[said(st)]),el('div','cx-act',[own.action||null])]),[t('cs.cx.own'),short,t('cs.cx.st.'+st),'iban sepa'])};
  const sections=[],folds=[];
  ${/* A door: its name, and the logos of what stands behind it (a picture of the list; the names are read inside). */""}
  const door=(h,ids,kids)=>{const seen=[...new Set(ids.flatMap((id)=>CX_LOGO[id]||[]))].filter((k)=>o.logos&&o.logos[k]&&k!=='alta').slice(0,5);
    const d=el('details','cx-fold cx-door',[el('summary','',[h,el('span','cx-logos cx-peek',seen.map((k)=>{const i=el('img','k-'+k);i.src=o.logos[k].uri;i.alt='';i.decoding='async';return i}))]),...kids]);folds.push(d);return d};
  const group=(k,sub)=>{
    const here=items.filter((it)=>cxGroup(it.x.id)===k&&!merged.has(it.x.id));
    const prods=k==='books'?CX_PRODUCTS.map(product).filter(Boolean):[];
    ${/* Products and single rows, in one order: what works first, then the books' own order above, else the catalogue's. */""}
    const all=[...prods.map((p)=>({li:p.li,rank:p.rank,i:p.i})),...here.map((it)=>({it,rank:CX_RANK[statusOf(it)],i:k==='books'?CX_GROUPS[0][1].indexOf(it.x.id):it.i}))].sort((a,b)=>a.rank-b.rank||a.i-b.i);
    if(k==='bank'&&own)all.unshift({li:ownRow()});
    if(!all.length)return null;
    let list=all,later=[];
    if(k==='ai'){list=all.filter((e)=>e.it&&CX_AI_FIRST.includes(e.it.x.id)).sort((a,b)=>CX_AI_FIRST.indexOf(a.it.x.id)-CX_AI_FIRST.indexOf(b.it.x.id));later=all.filter((e)=>!list.includes(e))}
    const ul=(l)=>el('ul','plain cx-rows',l.map((e)=>e.li||row(e.it)));
    const other=later.length?el('details','cx-fold cx-other',[el('summary','',[el('span','',t('cs.cx.ai_more')),el('span','sub',t('cs.cx.ai_more_sub'))]),ul(later)]):null;
    if(other)folds.push(other);
    const h=el(sub?'h4':'h3','cx-gh',t('cs.cx.g.'+k)),inside=[groupNote[k]?el('p','sub cx-gn',groupNote[k]):null,ul(list),other,k==='dev'?el('p','sub cx-hub',[link(cat.hub,t('cs.cx.hub'))]):null];
    const s=el('section','cx-g'+(sub?' sub':''),sub?[h,...inside]:[door(h,items.filter((it)=>cxGroup(it.x.id)===k).map((it)=>it.x.id),inside)]);sections.push(s);return s};
  const main=CX_GROUPS.map(([k])=>group(k,false));
  const moreSubs=CX_MORE.map(([k])=>group(k,true)).filter(Boolean);
  const fold=door(el('h3','cx-gh',t('cs.cx.g.more')),CX_MORE.flatMap(([k])=>items.filter((it)=>cxGroup(it.x.id)===k).map((it)=>it.x.id)),moreSubs);
  kids.push(el('section','cx-sec cx-add',[el('h2','cx-h',t('cs.cx.add')),el('p','cx-said',t('cs.cx.add_sub')),...main,fold]));
  search.oninput=()=>{
    const q=String(search.value||'').trim().toLowerCase();
    for(const [li,txt] of rows)li.hidden=!!q&&!txt.includes(q);
    for(const s of [connSec,...sections]){const lis=s.querySelectorAll?[...s.querySelectorAll('li.cx-row')]:[];s.hidden=!!q&&lis.every((li)=>li.hidden)}
    for(const f of folds)f.open=!!q;
    none.hidden=!q||rows.some(([li])=>!li.hidden);
  };
  return kids;
}
`;

/**
 * The marks the cards show, as data URLs (the console's img-src allows data:): every file of cloud/src/brandLogos.gen.ts
 * and the Airwallex wordmark of the "Built on" badge. The console passes them to connectionsViewOf as o.logos.
 */
const logos: Record<string, { name: string; uri: string }> = { airwallex: { name: "Airwallex", uri: AIRWALLEX_LOGO_DATA_URL }, ...Object.fromEntries(Object.entries(BRAND_LOGOS).map(([k, v]) => [k, { name: v.name, uri: v.uri }])) };
const said = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c");
// Claude's own by itself too: the pages that show only that one do not load the others (docs/portal-parts.md).
export const CONNECTIONS_LOGOS_JS = `const CLAUDE_LOGO=${said(logos.claude)};\nconst BRAND_LOGOS=Object.assign(${said({ ...logos, claude: undefined })},{claude:CLAUDE_LOGO});\n`;
