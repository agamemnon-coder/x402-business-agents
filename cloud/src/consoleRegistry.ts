// Purser Cloud's Agents page as an enterprise agent registry (13 Dec 2026, Max: "look hard at Agents, it is very busy,
// it is all a lot … make it enterprise, and bring A2A into it too").
//
// Before: three large Visa cards with chips, "Add to phone" and "Authority" under each, a ticker, a negotiation band and
// a long "More agents" list. Now: one calm page.
//   - a line of key figures: the agents, those at work here, this month's card spend against the cards' limits, the
//     decisions on record and the passports in force;
//   - filters by status (all, at work, paused or revoked, not run here) and a search on name and role;
//   - one table of every agent (cloud/src/agentRoster.ts and the company's records): name and role, Claude model,
//     status, this month's spend against its card's limit as a thin meter, its passport, its newest decision; each
//     column sorts (cloud/src/consoleTable.ts gtable);
//   - a row opens the agent's record in the drawer (cloud/src/agentWallet.ts openDrawer): its card (smaller), limits,
//     authority, what it may and may not do, its decisions, what it learns, the negotiation replay for the Sourcing
//     agent, Add to phone, and its passport with its KYA card and A2A receipts (#/passports?p=…).
// Nothing is lost, only placed where it belongs; nothing here approves, pays or changes a limit. The figures are the
// routes' (GET /v1/agents, /v1/cards, /v1/agents/passports, /v1/dashboard); a route that does not answer leaves its
// figure out. Words in English and Dutch (rgw). Every value is set as text.
// The script goes into the console at __UI__ (cloud/src/console.ts) after cloud/src/agentWallet.ts and
// cloud/src/consoleTable.ts, and uses their deckAgents, agentDeck, openDrawer, modelShort, gtable, and the console's
// el, ic, btn, t, tk, cur, cents, toCents, dday, head, title, view, note, api, me, Expired, shell and stateBox.

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const REGISTRY_WORDS = {
  en: {
    lede: "Every agent, its model, limits and passport. Open one for its full record.",
    f_agents: "Agents", f_here: "At work here", f_spend: "Card spend this month", f_spend_s: "of {cap} in limits", f_dec: "Decisions on record", f_pass: "Passports in force",
    all: "All", at_work: "At work", stopped: "Paused or revoked", off: "Not run here", search: "Search agents", filter: "Status",
    c_agent: "Agent", c_model: "Model", c_status: "Status", c_spend: "Spend this month", c_pass: "Passport", c_last: "Newest decision",
    no_card: "No card", code_only: "Code only", p_none: "None", p_active: "In force", p_revoked: "Revoked", p_expired: "Expired", p_until: "until {d}",
    none_match: "No agent matches this filter.", open: "Open {name}",
    pass_h: "Passport and A2A", pass_none: "No passport: this agent cannot spend on its own with another agent. The CFO issues one on Passports & asks.",
    pass_open: "Passport and A2A receipts", kya: "KYA card (signed)", pass_line: "{per} a payment · {day} a day · {month} a month · until {d}",
    a2a_n: "{n} signed requests reserved · {a} asks to the CFO", a2a_load: "Reading its agent-to-agent activity…", nego_h: "Negotiation replay",
    sandbox: "Agents' cards in the Airwallex sandbox (live run)", design: "Card design", awx: "Agents' cards in the Airwallex sandbox",
  },
  nl: {
    lede: "Elke agent, zijn model, limieten en paspoort. Open er een voor zijn volledige dossier.",
    f_agents: "Agents", f_here: "Aan het werk hier", f_spend: "Kaartuitgaven deze maand", f_spend_s: "van {cap} aan limieten", f_dec: "Beslissingen vastgelegd", f_pass: "Geldige paspoorten",
    all: "Alle", at_work: "Aan het werk", stopped: "Gepauzeerd of ingetrokken", off: "Hier niet gedraaid", search: "Zoek agents", filter: "Status",
    c_agent: "Agent", c_model: "Model", c_status: "Status", c_spend: "Uitgaven deze maand", c_pass: "Paspoort", c_last: "Nieuwste beslissing",
    no_card: "Geen kaart", code_only: "Alleen code", p_none: "Geen", p_active: "Geldig", p_revoked: "Ingetrokken", p_expired: "Verlopen", p_until: "tot {d}",
    none_match: "Geen agent past bij dit filter.", open: "Open {name}",
    pass_h: "Paspoort en A2A", pass_none: "Geen paspoort: deze agent kan niet zelf uitgeven bij een andere agent. De CFO geeft er een uit op Paspoorten en verzoeken.",
    pass_open: "Paspoort en A2A-ontvangstbewijzen", kya: "KYA-kaart (getekend)", pass_line: "{per} per betaling · {day} per dag · {month} per maand · tot {d}",
    a2a_n: "{n} getekende verzoeken gereserveerd · {a} verzoeken aan de CFO", a2a_load: "Activiteit tussen agents wordt gelezen…", nego_h: "Onderhandeling terugkijken",
    sandbox: "Kaarten van de agents in de Airwallex-sandbox (live run)", design: "Kaartontwerp", awx: "Kaarten van de agents in de Airwallex-sandbox",
  },
} as const;

export const REGISTRY_JS = String.raw`
// --- The agent registry (cloud/src/consoleRegistry.ts) -----------------------------------------------------------------
const RG_W=` + json(REGISTRY_WORDS) + String.raw`;
function agrw(k,v){const W=RG_W[NL?'nl':'en'];let s=W[k]!==undefined?W[k]:RG_W.en[k];s=String(s===undefined?k:s);for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s}
const rgMoney=(c,cur0)=>mc(cur0||'',c);
// An agent's passport: its newest one by the agent's id, in force, revoked or expired (GET /v1/agents/passports).
function rgPassport(PS,id,now){const ps=((PS&&PS.passports)||[]).filter((p)=>p.agent_id===id);if(!ps.length)return null;
  const st=(p)=>p.revoked_at?'revoked':p.mandate&&p.mandate.valid_until&&Date.parse(p.mandate.valid_until)<=now?'expired':'active';
  const live=ps.find((p)=>st(p)==='active');const p=live||ps[0];return Object.assign({},p,{state:st(p)})}
function rgPassChip(p){if(!p)return el('span','rg-chip none',agrw('p_none'));
  return el('span','rg-chip '+(p.state==='active'?'ok':p.state==='revoked'?'warn':'off'),[el('i',''),agrw('p_'+p.state),p.state==='active'&&p.mandate&&p.mandate.valid_until?el('small','',' '+agrw('p_until',{d:dday(p.mandate.valid_until)})):null])}
function rgStatusChip(x){const s=x.face.status;return el('span','rg-chip '+(s==='active'?'ok':s==='paused'||s==='revoked'?'warn':'off'),[el('i',''),x.face.statusText])}
function rgSpend(x){if(!(x.face.spent!==null&&x.face.cap>0))return el('span','sub',x.face.last4||x.rec&&x.rec.card?'—':agrw('no_card'));
  const pct=Math.min(100,x.face.spent/x.face.cap*100),bar=el('span','rg-bar'+(x.face.spent>=x.face.cap?' full':''));const f=el('span','');f.style.width=pct.toFixed(1)+'%';bar.append(f);
  bar.setAttribute('role','img');bar.setAttribute('aria-label',Math.round(pct)+'%');
  return el('span','rg-spend',[el('span','rg-sv',[el('b','num',rgMoney(x.face.spent,x.face.currency)),el('span','sub',' / '+cents(x.face.cap))]),bar])}
function rgLast(x){const d=x.rec&&(x.rec.decisions||[])[0];if(!d)return el('span','sub','—');const o=OUTCOME[d.outcome]||OUTCOME.note;
  return el('span','rg-last',[el('span','obadge '+o[1],[ic(o[0]),t('cs.agents.out.'+(OUTCOME[d.outcome]?d.outcome:'note'))]),el('time','sub num',dday(d.at))])}
const rgGroup=(x)=>!x.at?'off':x.face.status==='active'?'at_work':'stopped';
// The drawer's passport block: the passport in words, then its A2A activity's counts, with the way to its receipts.
function rgPassBlock(p){
  const box=el('section','rg-pass',[el('h3','',agrw('pass_h'))]);
  if(!p){box.append(el('p','sub',agrw('pass_none')));return box}
  const m=p.mandate||{};
  const open=el('a','btn',[ic('key-round'),agrw('pass_open')]);open.href='#/passports?p='+encodeURIComponent(p.passport_id);
  const counts=el('p','sub',agrw('a2a_load'));
  box.append(el('p','',[rgPassChip(p),' ',el('code','idc',String(p.sha256||'').slice(0,16)+'…')]),
    el('p','sub',agrw('pass_line',{per:rgMoney(m.per_payment_cents,m.currency),day:rgMoney(m.per_day_cents,m.currency),month:rgMoney(m.per_month_cents,m.currency),d:dday(m.valid_until||'')})),counts,el('div','row2',[open]));
  api('/v1/agents/passports/'+encodeURIComponent(p.passport_id)+'/activity').then((a)=>{counts.textContent=agrw('a2a_n',{n:(a.spends||[]).length,a:(a.asks||[]).length});
    if(a.links&&a.links.kya){const k=el('a','btn ghost2',[ic('file-check'),agrw('kya')]);k.href=a.links.kya;k.target='_blank';k.rel='noopener';open.after(k)}})
    .catch((e)=>{if(e instanceof Expired)return;counts.remove()});
  return box}
async function agentsView(q){const onPage=running();
  title(t('cs.nav.agents'));
  const soft=(p)=>api(p).catch((e)=>{if(e instanceof Expired)throw e;return null});
  const [m,r,tk0,CV,D,PS]=await Promise.all([me(),api('/v1/agents'),soft('/v1/tokenisation'),soft('/v1/cards'),soft('/v1/dashboard'),soft('/v1/agents/passports')]);
  const P=await partnerData().catch((e)=>{if(e instanceof Expired)throw e;return null});
  const now=m.demo&&m.demo.as_of?Date.parse(m.demo.as_of):Date.now();
  const ctx={demo:!!m.demo,CV,P,pass:(id)=>rgPassport(PS,id,now),passBlock:rgPassBlock};
  const deck=await agentDeck(r.agents||[],ctx);shell();
  const items=deck.items;
  // The key figures: each from a route; the card spend only in the cards' one currency.
  const cards=items.filter((x)=>x.face.spent!==null&&x.face.cap>0),cc=cards.filter((x)=>x.face.currency===(cards[0]||{face:{}}).face.currency);
  const sp=cc.reduce((n,x)=>n+x.face.spent,0),capc=cc.reduce((n,x)=>n+x.face.cap,0);
  const live=((PS&&PS.passports)||[]).filter((p)=>!p.revoked_at&&!(p.mandate&&p.mandate.valid_until&&Date.parse(p.mandate.valid_until)<=now)).length;
  const fig=(label,value,sub)=>el('div','rg-fig',[el('span','rg-fl',label),el('b','num rg-fv',String(value)),sub?el('span','rg-fs',sub):null]);
  const figs=el('section','card rg-figs rise',[fig(agrw('f_agents'),items.length),fig(agrw('f_here'),items.filter((x)=>x.at).length),
    cc.length?fig(agrw('f_spend'),rgMoney(sp,cc[0].face.currency),agrw('f_spend_s',{cap:rgMoney(capc,cc[0].face.currency)})):null,
    D&&D.agents&&D.agents.decisions!==undefined?fig(agrw('f_dec'),D.agents.decisions):null,PS?fig(agrw('f_pass'),live):null]);
  // Filters: status as a segmented control, and a search on name and role.
  let group='all',needle='';
  const counts={all:items.length,at_work:0,stopped:0,off:0};for(const x of items)counts[rgGroup(x)]++;
  const seg=el('div','rg-seg');seg.setAttribute('role','group');seg.setAttribute('aria-label',agrw('filter'));
  for(const k of ['all','at_work','stopped','off']){if(k!=='all'&&!counts[k])continue;const b=el('button','',[agrw(k),el('span','rg-n num',String(counts[k]))]);b.type='button';b.dataset.g=k;b.setAttribute('aria-pressed',String(k===group));b.onclick=()=>{group=k;draw()};seg.append(b)}
  const find=el('input','field rg-q');find.type='search';find.placeholder=agrw('search');find.setAttribute('aria-label',agrw('search'));find.oninput=()=>{needle=find.value.trim().toLowerCase();draw()};
  const box=el('div','rg-box');
  const draw=()=>{for(const b of seg.children)b.setAttribute('aria-pressed',String(b.dataset.g===group));
    const shown=items.filter((x)=>(group==='all'||rgGroup(x)===group)&&(!needle||(x.face.name+' '+(x.r.role||'')).toLowerCase().includes(needle)));
    if(!shown.length){box.replaceChildren(stateBox('info','search',agrw('none_match'),'',[]));return}
    const rows=shown.map((x)=>{const p=ctx.pass(x.r.id);const d=x.rec&&(x.rec.decisions||[])[0];
      const more=el('button','wmore rg-open',[ic('chevron-right')]);more.type='button';more.setAttribute('aria-label',agrw('open',{name:x.face.name}));more.setAttribute('aria-haspopup','dialog');more.setAttribute('aria-expanded','false');
      more.onclick=(e)=>{e.stopPropagation();openDrawer(x,ctx)};
      return {id:'roster-'+x.r.id,cls:'go'+(x.at?'':' rg-dim'),
        cells:[el('span','rg-name',[el('span','rg-av',ic('bot')),el('span','',[el('b','',x.face.name),x.r.role?el('span','sub',x.r.role):null])]),
          x.face.model?el('span','mono',modelShort(x.face.model)):el('span','sub',agrw('code_only')),rgStatusChip(x),rgSpend(x),rgPassChip(p),rgLast(x),more],
        keys:[x.face.name.toLowerCase(),x.face.model||'',['active','paused','revoked','off'].indexOf(x.face.status),x.face.cap>0?x.face.spent/x.face.cap:-1,p?['active','expired','revoked'].indexOf(p.state):9,d?Date.parse(d.at):0,null]}});
    const tbl=gtable([{h:agrw('c_agent')},{h:agrw('c_model')},{h:agrw('c_status')},{h:agrw('c_spend'),cls:'r'},{h:agrw('c_pass')},{h:agrw('c_last')},{h:'',sort:false,cls:'r'}],rows,'rg-table');
    for(const tr of tbl.querySelectorAll('tbody tr')){const x=shown.find((i)=>'roster-'+i.r.id===tr.id);tr.onclick=(e)=>{if(e.target.closest('a,button'))return;openDrawer(x,ctx)}}
    box.replaceChildren(tbl)};
  draw();
  const sbx=tk0&&tk0.agent_cards?el('details','dk-sandbox',[el('summary','',agrw('sandbox')),sandboxCards(tk0)]):null;
  const awx=el('a','btn ghost2',[ic('credit-card'),agrw('awx')]);awx.href='#/airwallex';
  if(!onPage())return;view().replaceChildren(head(t('cs.nav.agents'),agrw('lede')+(m.demo?' '+t('cs.agents.read_only'):''),[deck.designBtn,awx]),figs,
    items.length?el('section','card rg-list rise',[el('div','rg-tools',[seg,find]),box]):el('div','card wempty',[el('span','wempty-ic',ic('bot')),el('div','',[el('b','',t('cs.agents.none')),el('p','sub',t('cs.wl.empty_sub'))])]),
    modelsCard(),note(t('cs.agents.controls')),sbx);
  DECK_REDRAW=draw;
  requestAnimationFrame(()=>{for(const n of view().querySelectorAll('.rise'))n.classList.add('in')});
  // A card action (liveCardPanel) redraws the page: its agent's drawer opens again, with the result.
  if(cardMsg&&cardMsg.agent){const x=items.find((i)=>i.r.id===cardMsg.agent);if(x)openDrawer(x,ctx)}
  openAgentFromQuery(q);
}
`;

export const REGISTRY_CSS = `
/* The agent registry (cloud/src/consoleRegistry.ts): thin type, one table, Purser's blues; rose only for a refusal. */
.rg-figs { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 0; padding: 0 !important; margin-bottom: 16px; }
.rg-fig { display: grid; gap: 4px; padding: 16px 20px; border-left: 1px solid var(--cl-line, var(--border)); min-width: 0; }
.rg-fig:first-child { border-left: 0; }
.rg-fl { font-size: 12px; color: var(--faint, var(--muted)); letter-spacing: .01em; }
.rg-fv { font-size: 24px; font-weight: 300; letter-spacing: -.025em; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.rg-fs { font-size: 12px; color: var(--faint, var(--muted)); }
.rg-list { padding: var(--cl-pad, 20px); display: grid; gap: 14px; margin-bottom: 14px; }
.rg-tools { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
.rg-seg { display: inline-flex; flex-wrap: wrap; gap: 4px; padding: 3px; border-radius: 10px; background: color-mix(in srgb, var(--accent) 6%, transparent); border: 1px solid var(--cl-line, var(--border)); }
.rg-seg button { appearance: none; border: 0; background: none; font: inherit; font-size: 13px; color: var(--muted); padding: 6px 11px; border-radius: 8px; cursor: pointer; display: inline-flex; gap: 6px; align-items: center; }
.rg-seg button[aria-pressed="true"] { background: var(--cl-glass-2, var(--surface)); color: var(--text); box-shadow: inset 0 0 0 1px var(--cl-line-hi, var(--border)); }
.rg-n { font-size: 11.5px; color: var(--faint, var(--muted)); }
.rg-q { max-width: 240px; min-width: 0; flex: 1 1 180px; }
.rg-name { display: flex; align-items: center; gap: 10px; min-width: 0; } .rg-name b { font-weight: 500; }
.rg-av { flex: none; width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center; color: var(--accent); box-shadow: inset 0 0 0 1px var(--cl-line-hi, var(--border)); }
.rg-av svg { width: 15px; height: 15px; }
.rg-table tr.rg-dim .rg-name b { color: var(--muted); }
.rg-chip { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; white-space: nowrap; color: var(--text); }
.rg-chip i { width: 6px; height: 6px; border-radius: 50%; background: var(--faint, #94a3b8); flex: none; }
.rg-chip.ok i { background: var(--ok, #007f78); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok, #007f78) 18%, transparent); }
.rg-chip.bad i { background: var(--bad, #e11d48); } .rg-chip.bad { color: var(--bad, #e11d48); }
.rg-chip.none, .rg-chip.off { color: var(--faint, var(--muted)); }
.rg-chip small { color: var(--faint, var(--muted)); font-size: 11.5px; }
.rg-spend { display: inline-grid; gap: 5px; justify-items: end; min-width: 120px; }
.rg-sv { white-space: nowrap; } .rg-sv b { font-weight: 500; } .table.gt .rg-sv .sub { display: inline; }
.rg-bar { display: block; width: 120px; height: 3px; border-radius: 3px; background: color-mix(in srgb, var(--text) 10%, transparent); overflow: hidden; }
.rg-bar > span { display: block; height: 100%; border-radius: 3px; background: var(--ok, #007f78); }
.rg-bar.full > span { background: var(--bad, #e11d48); }
.rg-last { display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; }
.rg-open { appearance: none; border: 0; background: none; color: var(--muted); width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center; cursor: pointer; }
.rg-open:hover, .rg-open:focus-visible { color: var(--text); background: color-mix(in srgb, var(--accent) 8%, transparent); }
.rg-table td .sub { font-weight: 400; color: var(--faint, var(--muted)); }
.rg-pass { display: grid; gap: 8px; padding: 14px 16px; border: 1px solid var(--cl-line, var(--border)); border-radius: 12px; }
.rg-pass h3, .rg-pass p { margin: 0; }
@media (max-width: 760px) {
  .rg-fig { padding: 12px 14px; } .rg-fv { font-size: 19px; }
  .rg-q { max-width: none; }
  .rg-table thead { display: none; }
  .rg-table, .rg-table tbody, .rg-table tr, .rg-table td { display: block; width: auto; }
  .rg-table tr { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; gap: 8px 12px; padding: 14px 0; border-top: 1px solid var(--cl-line, var(--border)); align-items: center; }
  .rg-table td { border: 0 !important; padding: 0 !important; text-align: left !important; min-width: 0; }
  .rg-table td:nth-child(1) { grid-column: 1 / 3; } .rg-table td:nth-child(7) { grid-column: 3; grid-row: 1; }
  .rg-table td:nth-child(2), .rg-table td:nth-child(5) { grid-column: 1; padding-left: 40px !important; }
  .rg-table td:nth-child(3), .rg-table td:nth-child(6) { grid-column: 2 / -1; }
  .rg-table td:nth-child(4) { grid-column: 1 / -1; padding-left: 40px !important; }
  .rg-figs { grid-template-columns: repeat(2, minmax(0, 1fr)); } .rg-fig { border-left: 0; border-top: 1px solid var(--cl-line, var(--border)); } .rg-fig:nth-child(-n+2) { border-top: 0; }
  .rg-spend { justify-items: start; }
}
`;
