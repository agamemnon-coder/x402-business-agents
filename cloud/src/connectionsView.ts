// Purser Cloud's Connections page (20 Nov, the owner: "Purser connects to everything and everyone, findable in Purser
// Cloud"; 21 Nov: its own tab). 24 Dec 2026 (the owner's rule): one question per screen, at most one list, no small grey
// text; what works first, what nobody ever tried behind one line. So there are two screens (cloud/src/console.ts):
//   - "What do you want to connect?": one list. First what this company has connected (GET /v1/connections/mine, its own
//     rows only), then what works, then what works with test data, then the files. Under it one line: "Not tried yet (n)".
//   - "Which one do you want to try?" (#/connections/not-tried): one list with a search field, of everything that is built
//     but was never tried live, the planned ones last. One sentence above it says so; only "Planned" is said on a row.
// One row per connection: its mark, its name, what it does in at most eight words, its status in plain words, and a button
// only where the console really does something (o.action). The rest (what it does in full, its steps, its guide and its
// run record) folds open under "Details".
// The statuses are the catalogue's labels said plainly, never dropped and never better than they are (CX_STATUS): Works
// (live), Works with test data (sandbox, testnet, run once in a sandbox), File only; Built, not tried live yet; Planned. A
// product with a way in on each screen (a file that works, a live link nobody tried) says on the first that the other is
// untried. A connected row whose connection was never tried live says that beside "Connected".
//
// One implementation serves the console and its test: CONNECTIONS_VIEW_JS is plain script the console carries as it is
// (cloud/src/console.ts puts it in at __UI__), and test/connections-hub.test.ts runs the same text with a stand-in for
// the page's el(). It builds elements only through el() and sets text as text; it calls nothing and reads no clock.

import { AIRWALLEX_LOGO_DATA_URL } from "./awxLogo.gen.js";
import { BRAND_LOGOS } from "./brandLogos.gen.js";
import { CONNECTION_PRODUCTS } from "./connectionProducts.js";

export const CONNECTIONS_VIEW_JS = String.raw`
// --- Connections ----------------------------------------------------------------------------------------------------
// The order of the rows among those of one status, by what a company wants to connect. A connection whose id is not listed
// comes last.
const CX_GROUPS=[['in',['inbox','bills-dropbox','bills-google-drive','bills-microsoft','bills-mailbox']],
  ['books',['xero','exact','quickbooks','moneybird','xero-csv','exact-csv','quickbooks-csv','xero-runner','bc-odoo','peppol-ubl','peppol-network']],
  ['bank',['airwallex','bank-statements']],
  ['ai',['claude','mcp','chatgpt','ms-copilot','gh-copilot','lechat','cursor','vscode','gemini','windsurf','awx-codemode']]];
const CX_MORE=[['msg',['slack-teams','google-chat','discord','telegram','alerts','phone-notices','calendar-link','sheet-link']],['dev',['iso20022','rest','webhook','export','sdks','zapier-make','n8n','power-automate','a2a']],['signin',['sign-in','workplace']],['rails',['t0','alta','visa-airi','agent-api']]];
const cxSlug=(s)=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'');
// A catalogue label, said plainly; and how far it goes, for the order inside a group (what works first).
const CX_STATUS={live:'works',sandbox:'test',testnet:'test',built_run_once_in_a_sandbox:'test',format_export:'file',built_not_tested_live:'built',planned:'planned'};
const CX_RANK={works:0,test:1,file:2,built:3,planned:4};
// Each row's mark: the products' own logos where they are on record (src/ui/logos/README.md; the page passes them in as
// logos), else letters; an icon for Purser's own ways in and out.
const CX_LOGO={airwallex:['airwallex'],alta:['alta'],claude:['claude'],mcp:['mcp'],chatgpt:['chatgpt'],cursor:['cursor'],vscode:['vscode'],
  gemini:['gemini'],windsurf:['windsurf'],'awx-codemode':['airwallex'],sdks:['typescript','python'],'zapier-make':['zapier','make'],n8n:['n8n'],
  'xero-csv':['xero'],'xero-runner':['xero'],xero:['xero'],'quickbooks-csv':['quickbooks'],quickbooks:['quickbooks'],'exact-csv':['exact'],exact:['exact'],
  moneybird:['moneybird'],'bc-odoo':['microsoft','odoo'],'slack-teams':['slack','teams'],inbox:['gmail','microsoft'],'sign-in':['google','microsoft','apple'],
  alerts:['slack','teams'],workplace:['google','microsoft']};
// Visa in text only (review, 21 Nov): no Visa mark on Purser's pages outside /visa's attribution.
const CX_MARK={'visa-airi':'Visa',t0:'T:0','peppol-ubl':'P','peppol-network':'P',iso20022:'ISO'};
const CX_ICON={'agent-api':'credit-card',rest:'link-2',webhook:'zap',a2a:'sparkles',export:'download','bank-statements':'landmark','calendar-link':'calendar-range','bills-dropbox':'inbox','bills-google-drive':'inbox','bills-microsoft':'inbox','bills-mailbox':'mail','sheet-link':'file-text','power-automate':'zap','google-chat':'mail',discord:'mail',telegram:'mail','phone-notices':'scan-face'};
// "Connected" (22 Dec 2026, review): only what this company really switched on or used, read from its own data
// (GET /v1/connections/mine: its keys, its connector tokens, its webhook, its chat channels, its alert targets, the
// accounts it connected by OAuth). The cloud's mail domain is the platform's, not the
// company's doing, so the inbox is not "connected" here. Each such row opens its own form.
const CX_MINE={api_keys:{icon:'key-round',to:'#/settings?at=keys'},mcp:{logos:['mcp'],to:'#/connections/claude'},webhook:{icon:'zap',to:'#/connections/webhook'},
  slack:{logos:['slack'],to:'#/connections/chat'},teams:{logos:['teams'],to:'#/connections/chat'},
  googlechat:{icon:'mail',to:'#/connections/chat'},discord:{icon:'mail',to:'#/connections/chat'},telegram:{icon:'mail',to:'#/connections/chat'},
  bill_sources:{icon:'inbox',to:'#/connections/sources'},feed_links:{icon:'calendar-range',to:'#/connections/feeds'},alerts:{icon:'bell',to:'#/connections/alerts'},
  airwallex:{logos:['airwallex'],to:'#/connections/connect'},moneybird:{logos:['moneybird'],to:'#/connections/connect'},xero:{logos:['xero'],to:'#/connections/connect'},
  quickbooks:{logos:['quickbooks'],to:'#/connections/connect'},exact:{logos:['exact'],to:'#/connections/connect'}};
// A person's own linked sign-in is theirs, not the company's: it stays under Settings, not here.
// One row per product (review): its ways in are its view's, each with its own status and button; the row says them all,
// the weaker never hidden by the better.
// The grouping is shared with the site's /connections (./connectionProducts.ts): one list, never two.
const CX_PRODUCTS=${JSON.stringify(CONNECTION_PRODUCTS.map((p) => [p.id, p.name, p.ids]))};
// A row's title without the catalogue's "(API)": the row's status and details say how it connects.
const cxSteps=(s)=>String(s||'').split(/(?<=[.!?]) (?=[A-Z])/);
const cxName=(n)=>String(n||'').replace(/ \(API\)$/,'');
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
  // The status on the row itself: in words, with a dot that only repeats them.
  const said=(k,soft)=>el('span','cx-st s-'+k+(soft?' soft':''),[el('i',''),t('cs.cx.st.'+k)]);
  const rows=[];
  const keep=(li,words)=>{rows.push([li,words.join(' ').toLowerCase()]);return li};
  const refs=(x)=>el('p','cx-refs',[link(x.doc,t('cs.cx.guide')),x.record?' · ':null,link(x.record,t('cs.cx.record'))]);
  // What it takes, as numbered steps, one sentence each and never more than three (test/connections-hub.test.ts); one sentence needs no number.
  const need=(s)=>{if(!s)return [];const steps=cxSteps(s);return [el('p','cx-needs-h',[el('b','',t('cs.cx.needs'))]),steps.length>1?el('ol','cx-needs',steps.map((x)=>el('li','',x+' '))):el('p','cx-needs',s)]};
  // What must be known beside it: which bank this company's payments really run on (o.bank, the footer's own choice); what an AI can never do.
  const beside=(x)=>x.id==='airwallex'?t(o.bank==='test'?'cs.cx.bank_line_test':o.bank==='both'?'cs.cx.bank_line_both':'cs.cx.bank_line'):cxGroup(x.id)==='ai'?t('cs.cx.ai_line'):null;
  const facts=(x)=>[el('p','',x.what),beside(x)?el('p','cx-beside',beside(x)):null,...need(x.needs),refs(x)];
  // On the second screen one sentence above the list says that none was tried live, so a row there says only what differs.
  const row=(it,own,link2)=>{
    const x=it.x,st=statusOf(it),short=tk('cs.cx.short.'+x.id,''),name=own||cxName(x.name);
    const li=el('li','cx-row'+(st==='planned'?' planned':''),[mark(x),el('div','cx-tx',[el('b','',name),el('span','cx-short',short),el('details','cx-d',[el('summary','',t('cs.cx.details')),...facts(x),link2?el('p','cx-beside',t('cs.cx.link_later')):null])]),
      el('span','cx-sts',[st==='built'?null:said(st),x.id==='airwallex'&&o.bank==='test'?said('unused',true):null]),el('div','cx-act',[o.action?o.action(x):null])]);
    return keep(li,[name,x.name,short,t('cs.cx.st.'+st),x.what])};
  // A product with several ways in on this screen: one row; every way's status and its own button are in its view.
  const product=([pid,own,ids],ways)=>{const name=tk('cs.cx.p.'+pid,own);
    const view=el('ul','plain cx-ways',ways.map((it)=>el('li','cx-way',[el('div','cx-wh',[el('b','',it.x.name),said(statusOf(it),true),el('span','cx-act',[o.action?o.action(it.x):null])]),...facts(it.x)])));
    const li=el('li','cx-row cx-product',[tile(pid,CX_LOGO[pid]||CX_LOGO[ids[0]],CX_ICON[ids[0]],CX_MARK[ids[0]]||name.slice(0,2)),el('div','cx-tx',[el('b','',name),el('span','cx-short',tk('cs.cx.short.p.'+pid,'')),
      el('details','cx-d',[el('summary','',t('cs.cx.ways',{n:String(ways.length)})),view])]),el('span','cx-sts',''),el('div','cx-act','')]);
    return keep(li,[name,...ways.map((it)=>it.x.name+' '+it.x.what),...ways.map((it)=>t('cs.cx.st.'+statusOf(it)))])};
  const later=(it)=>statusOf(it)==='built'||statusOf(it)==='planned';
  // One place for each connection: the groups' order, which only orders the rows here.
  const ORDER=[...CX_GROUPS,...CX_MORE].flatMap((g)=>g[1]);
  const place=(id)=>{const n=ORDER.indexOf(id);return n<0?ORDER.length:n};
  // The rows of one screen: a product once, by its ways in that belong here; every other connection by itself.
  const listed=(here)=>{const merged=new Set(CX_PRODUCTS.flatMap((p)=>p[2]));
    const products=CX_PRODUCTS.map(([pid,own,ids])=>{const ways=here.filter((it)=>ids.includes(it.x.id));if(!ways.length)return null;
      const name=tk('cs.cx.p.'+pid,own),rest=items.filter((it)=>ids.includes(it.x.id)&&!ways.includes(it));
      return {li:ways.length>1?product([pid,own,ids],ways):row(ways[0],name,!!rest.length&&!later(ways[0])),rank:Math.min(...ways.map((it)=>CX_RANK[statusOf(it)])),at:Math.min(...ways.map((it)=>place(it.x.id)))}}).filter(Boolean);
    return [...products,...here.filter((it)=>!merged.has(it.x.id)).map((it)=>({li:row(it),rank:CX_RANK[statusOf(it)],at:place(it.x.id)}))]};
  const inOrder=(list)=>list.sort((a,b)=>a.rank-b.rank||a.at-b.at).map((e)=>e.li);
  const untried=items.filter(later);
  if(o.untried){
    // Search: rows that match stay.
    const search=el('input','field cx-q');search.type='search';search.placeholder=t('cs.cx.search');if(search.setAttribute)search.setAttribute('aria-label',t('cs.cx.search'));
    const none=el('p','cx-none',t('cs.cx.no_match'));none.hidden=true;
    search.oninput=()=>{const q=String(search.value||'').trim().toLowerCase();for(const [li,txt] of rows)li.hidden=!!q&&!txt.includes(q);none.hidden=!q||rows.some(([li])=>!li.hidden)};
    const hub=link(cat.hub,t('cs.cx.hub'));
    return [el('div','cx-find',[search]),none,el('ul','plain cx-rows',inOrder(listed(untried))),hub?el('p','cx-hub',[hub]):null].filter(Boolean)}
  // The company's own connected rows. A catalogue row that stands on one of them is that row, not a second one.
  const on=mine?mine.filter((r)=>r.status==='connected'&&CX_MINE[r.id]):[],has=new Set(on.map((r)=>r.id));
  const mineRow=(r)=>{const c=CX_MINE[r.id],name=tk('cs.cx.mine.'+r.id,r.name),of=items.filter((it)=>(it.x.company||[]).includes(r.id));
    return keep(el('li','cx-row cx-on',[tile(r.id,c.logos,c.icon,c.letters),el('div','cx-tx',[el('b','',name),r.detail?el('span','cx-short',r.detail):null]),
      el('span','cx-sts',[said('connected'),of.length&&of.every(later)?said('built'):null]),el('div','cx-act',[nav(c.to,t('cs.cx.manage'))])]),[name,r.detail||'',t('cs.cx.st.connected')])};
  // The company's own bank (o.own, its own row and not the catalogue's): the account its test files are made from, by its last four digits.
  const own=o.own||null;
  const ownRow=()=>{const short=own.set?t('cs.cx.own_set',{last4:own.last4}):t('cs.cx.own_none'),st=own.set?'file':'not_set';
    return keep(el('li','cx-row cx-own',[tile('own-bank',null,'landmark','B'),el('div','cx-tx',[el('b','',t('cs.cx.own')),el('span','cx-short',short)]),el('span','cx-sts',[said(st)]),el('div','cx-act',[own.action||null])]),[t('cs.cx.own'),short,t('cs.cx.st.'+st)])};
  const works=listed(items.filter((it)=>!later(it)&&!(it.x.company||[]).some((id)=>has.has(id))));
  if(own)works.push({li:ownRow(),rank:CX_RANK.test,at:place('airwallex')+.5});
  const more=el('a','cx-later',[el('span','',t('cs.cx.later',{n:String(listed(untried).length)})),o.icon?o.icon('arrow-right'):null]);more.href='#/connections/not-tried';
  return [el('ul','plain cx-rows',[...on.map(mineRow),...inOrder(works)]),more];
}
`;

/**
 * The marks the cards show, as data URLs (the console's img-src allows data:): every file of cloud/src/brandLogos.gen.ts
 * and the Airwallex wordmark of the "Built on" badge. The console passes them to connectionsViewOf as o.logos.
 */
export const CONNECTIONS_LOGOS_JS = `const BRAND_LOGOS=${JSON.stringify({ airwallex: { name: "Airwallex", uri: AIRWALLEX_LOGO_DATA_URL }, ...Object.fromEntries(Object.entries(BRAND_LOGOS).map(([k, v]) => [k, { name: v.name, uri: v.uri }])) }).replace(/</g, "\\u003c")};\n`;
