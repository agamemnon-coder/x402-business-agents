// Purser Cloud's Agents page (24 Dec 2026, the owner: "really ugly … so sophisticated and not simple so fix it").
//
// Before: a table of nine agents with models, passports, tabs and a search, under the cards. Now one question: who spends
// here, and how much may each spend?
//   - the heading says how it stands ("Two agents work for you."); a stopped one is not counted, its own lines say so;
//   - each agent with a card is that card (cloud/src/agentWallet.ts metalCard: its limit is on it), one sentence of what
//     it does, one line of what it spent, and its state only when something is not as usual;
//   - pressing the card opens the agent (openDrawer): its card's controls, limits, what it may and may not do, decisions;
//   - the agents that do nothing here wait behind one closed line, a sentence each;
//   - everything a specialist asks for (models, passports, the newest decision of each, the sandbox cards) waits behind one
//     other closed line, as the table it was.
// Nothing here approves, pays or changes a limit. The figures are the routes' (GET /v1/agents, /v1/cards,
// /v1/agents/passports, /v1/tokenisation); a route that does not answer leaves its figure out. Words in English and Dutch.
// The script goes into the console at __UI__ (cloud/src/console.ts) after cloud/src/agentWallet.ts and
// cloud/src/consoleTable.ts, and uses their deckAgents, agentDeck, openDrawer, modelShort, gtable, and the console's
// el, ic, btn, t, tk, cur, cents, toCents, dday, head, title, view, note, api, me, Expired, shell and stateBox.

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const REGISTRY_WORDS = {
  en: {
    words: ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"],
    h_n: "{n} agents work for you.", h_1: "One agent works for you.", h_0: "Your agents",
    lede: "An agent cannot spend above its limit.", cards: "Your agents and their cards",
    spent: "{amt} spent this month.", spent_0: "Nothing spent this month.", s_frozen: "Frozen: it cannot pay.", s_stopped: "Stopped: it cannot pay.", s_no: "Refused {amt}.", s_over: "Refused {amt}: over its limit per purchase.",
    more_1: "One more agent, not in use", more_n: "{n} more agents, not in use", it: "For your IT and your auditor", a_month: "a month",
    jobs: { sourcing: "Buys stock data and asks suppliers for a discount.", treasury: "Watches your money and says when to pay.", support: "Sorts out customer disputes and refunds.",
      checker: "Checks every invoice before it can be paid.", payer: "Plans when and how an invoice is paid.", dispute_desk: "Answers when a customer questions a purchase.",
      x402_desk: "Sells stock checks to other companies' agents.", controller: "Looks over the books at the end of the month.", books: "Answers questions about your books." } as Record<string, string>,
    c_agent: "Agent", c_model: "Model", c_status: "Status", c_spend: "Spend this month", c_pass: "Passport", c_last: "Newest decision",
    no_card: "No card", code_only: "Code only", p_none: "None", p_active: "In force", p_revoked: "Revoked", p_expired: "Expired", p_until: "until {d}",
    open: "Open {name}",
    pass_h: "Passport and A2A", pass_none: "No passport: this agent cannot spend on its own with another agent. The CFO issues one on Passports and requests.",
    pass_open: "Passport and A2A receipts", kya: "KYA card (signed)", pass_line: "{per} a payment · {day} a day · {month} a month · until {d}",
    a2a_n: "{n} signed requests reserved · {a} asks to the CFO", a2a_load: "Reading its agent-to-agent activity…", nego_h: "Negotiation replay",
    design: "Card design", awx: "Open the Airwallex page",
    mo: "This month: {s}.", mo_in: "In {m}: {s}.", once: "once", twice: "twice", times: "{n} times", mo_ten: "The newest ten.",
    again: "read again {n}", differed: "two readers differed {n}", stricter: "code was stricter than the Checker {n}", own_plan: "Purser used its own plan {n}",
    again_h: "Read again by a stronger model", differed_h: "Two readers read something else", stricter_h: "Code was stricter than the Checker", own_plan_h: "The Payer's plan was not used",
  },
  nl: {
    words: ["Geen", "Eén", "Twee", "Drie", "Vier", "Vijf", "Zes", "Zeven", "Acht", "Negen"],
    h_n: "{n} agents werken voor je.", h_1: "Eén agent werkt voor je.", h_0: "Je agents",
    lede: "Een agent kan niet boven zijn limiet uitgeven.", cards: "Je agents en hun kaarten",
    spent: "{amt} uitgegeven deze maand.", spent_0: "Deze maand niets uitgegeven.", s_frozen: "Bevroren: hij kan niet betalen.", s_stopped: "Gestopt: hij kan niet betalen.", s_no: "{amt} geweigerd.", s_over: "{amt} geweigerd: boven zijn limiet per aankoop.",
    more_1: "Nog één agent, niet in gebruik", more_n: "Nog {n} agents, niet in gebruik", it: "Voor je ICT en je accountant", a_month: "per maand",
    jobs: { sourcing: "Koopt voorraadgegevens en vraagt leveranciers om korting.", treasury: "Let op je geld en zegt wanneer je het beste betaalt.", support: "Lost klachten en terugbetalingen van klanten op.",
      checker: "Controleert elke factuur voordat die betaald kan worden.", payer: "Plant wanneer en hoe een factuur wordt betaald.", dispute_desk: "Antwoordt als een klant een aankoop betwist.",
      x402_desk: "Verkoopt voorraadchecks aan agents van andere bedrijven.", controller: "Kijkt aan het eind van de maand de boeken na.", books: "Beantwoordt vragen over je boeken." } as Record<string, string>,
    c_agent: "Agent", c_model: "Model", c_status: "Status", c_spend: "Uitgaven deze maand", c_pass: "Paspoort", c_last: "Nieuwste beslissing",
    no_card: "Geen kaart", code_only: "Alleen code", p_none: "Geen", p_active: "Geldig", p_revoked: "Ingetrokken", p_expired: "Verlopen", p_until: "tot {d}",
    open: "Open {name}",
    pass_h: "Paspoort en A2A", pass_none: "Geen paspoort: deze agent kan niet zelf uitgeven bij een andere agent. De CFO geeft er een uit op Paspoorten en verzoeken.",
    pass_open: "Paspoort en A2A-ontvangstbewijzen", kya: "KYA-kaart (getekend)", pass_line: "{per} per betaling · {day} per dag · {month} per maand · tot {d}",
    a2a_n: "{n} getekende verzoeken gereserveerd · {a} verzoeken aan de CFO", a2a_load: "Activiteit tussen agents wordt gelezen…", nego_h: "Onderhandeling terugkijken",
    design: "Kaartontwerp", awx: "Open de Airwallex-pagina",
    mo: "Deze maand: {s}.", mo_in: "In {m}: {s}.", once: "één keer", twice: "twee keer", times: "{n} keer", mo_ten: "De laatste tien.",
    again: "{n} opnieuw gelezen", differed: "{n} lazen twee lezers iets anders", stricter: "{n} was code strenger dan de Controleagent", own_plan: "{n} gebruikte Purser zijn eigen plan",
    again_h: "Opnieuw gelezen door een sterker model", differed_h: "Twee lezers lazen iets anders", stricter_h: "Code was strenger dan de Controleagent", own_plan_h: "Het plan van de Betaalagent is niet gebruikt",
  },
} as const;

/** The team's words: apart, for other pages use a word or two of the ones above. */
const TEAM_WORDS = {
  en: {
    did: { reader: ["read 1 document", "read {n} documents"], second_reader: ["read 1 scan again", "read {n} scans again"], checker: ["checked 1 invoice", "checked {n} invoices"], coder: ["booked 1 invoice", "booked {n} invoices"], payer: ["planned 1 payment", "planned {n} payments"], caseworker: ["worked out 1 invoice that waited", "worked out {n} invoices that waited"], controller: ["looked over 1 month", "looked over {n} months"] } as Record<string, readonly [string, string]>,
    never: { reader: "It may not decide, and not pay.", second_reader: "It may not say which reading is right: a person looks at the page.", checker: "It may be stricter than Purser's rules, never milder. It may not pay.", coder: "It may not book what does not add up to the cent. It may not pay.", payer: "It may not pay. That takes your signature, or the limit you signed.", caseworker: "It may not press its own button: a person does. It never looks at fraud or a changed account. It may not pay.", controller: "It may not post anything. A person does." } as Record<string, string>,
    t_did: "In the last 30 days it {did}.", t_0: "Nothing in the last 30 days.", t_you1: "A person decided otherwise once:", t_you: "A person decided otherwise {n} times:", t_you0: "Nobody decided otherwise.", t_code1: "Purser's own rules overruled it once.", t_code: "Purser's own rules overruled it {n} times.",
    t_lede: "They read, check, book, plan and work out what waits. None of them can pay.", t_lede1: "It cannot pay.", t_rules: "For {n} of them Purser's own rules were enough.", t_rules_all: "Purser's own rules were enough: no AI was asked.", t_none_h: "No agent works here yet", t_none: "Until then Purser's own rules read and check your invoices.", t_last: "Last on {d}", rest_h: "Nothing to do here yet ({n})", demo_h: "From the demo ({n})", demo_p: "These agents belong to Purser's demo company. They do nothing in yours.",
  },
  nl: {
    did: { reader: ["las hij 1 document", "las hij {n} documenten"], second_reader: ["las hij 1 scan opnieuw", "las hij {n} scans opnieuw"], checker: ["controleerde hij 1 factuur", "controleerde hij {n} facturen"], coder: ["boekte hij 1 factuur", "boekte hij {n} facturen"], payer: ["plande hij 1 betaling", "plande hij {n} betalingen"], caseworker: ["zocht hij 1 factuur uit die wachtte", "zocht hij {n} facturen uit die wachtten"], controller: ["keek hij 1 maand na", "keek hij {n} maanden na"] } as Record<string, readonly [string, string]>,
    never: { reader: "Hij mag niets beslissen en niets betalen.", second_reader: "Hij mag niet zeggen welke lezing klopt: een mens kijkt naar de pagina.", checker: "Hij mag strenger zijn dan de regels van Purser, nooit milder. Hij mag niet betalen.", coder: "Hij mag niets boeken wat niet op de cent klopt. Hij mag niet betalen.", payer: "Hij mag niet betalen. Daar is jouw handtekening voor nodig, of de limiet die je tekende.", caseworker: "Hij mag niet op zijn eigen knop drukken: dat doet een mens. Naar fraude of een andere rekening kijkt hij nooit. Hij mag niet betalen.", controller: "Hij mag niets boeken. Dat doet een mens." } as Record<string, string>,
    t_did: "In de laatste 30 dagen {did}.", t_0: "Niets in de laatste 30 dagen.", t_you1: "Een mens besliste één keer anders:", t_you: "Een mens besliste {n} keer anders:", t_you0: "Niemand besliste anders.", t_code1: "De regels van Purser gingen één keer voor.", t_code: "De regels van Purser gingen {n} keer voor.",
    t_lede: "Ze lezen, controleren, boeken, plannen en zoeken uit wat wacht. Geen van allen kan betalen.", t_lede1: "Hij kan niet betalen.", t_rules: "Voor {n} daarvan waren de eigen regels van Purser genoeg.", t_rules_all: "De eigen regels van Purser waren genoeg: er is geen AI gevraagd.", t_none_h: "Hier werkt nog geen agent", t_none: "Tot die tijd lezen en controleren de eigen regels van Purser je facturen.", t_last: "Laatst op {d}", rest_h: "Hier nog niets te doen ({n})", demo_h: "Uit de demo ({n})", demo_p: "Deze agents horen bij het demobedrijf van Purser. In het jouwe doen ze niets.",
  },
} as const;

export const REGISTRY_JS = String.raw`
${/* --- The agent registry (cloud/src/consoleRegistry.ts) ----------------------------------------------------------------- */""}
const RG_W=` + json(REGISTRY_WORDS) + String.raw`;
function agrw(k,v){const W=RG_W[NL?'nl':'en'];let s=W[k]!==undefined?W[k]:RG_W.en[k];s=String(s===undefined?k:s);for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s}
const rgMoney=(c,cur0)=>mc(cur0||'',c);
${/* An agent's passport: its newest one by the agent's id, in force, revoked or expired (GET /v1/agents/passports). */""}
function rgPassport(PS,id,now){const ps=((PS&&PS.passports)||[]).filter((p)=>p.agent_id===id);if(!ps.length)return null;
  const st=(p)=>p.revoked_at?'revoked':p.mandate&&p.mandate.valid_until&&Date.parse(p.mandate.valid_until)<=now?'expired':'active';
  const live=ps.find((p)=>st(p)==='active');const p=live||ps[0];return Object.assign({},p,{state:st(p)})}
function rgPassChip(p){if(!p)return el('span','rg-chip none',agrw('p_none'));
  return el('span','rg-chip '+(p.state==='active'?'ok':p.state==='revoked'?'warn':'off'),[el('i',''),agrw('p_'+p.state),p.state==='active'&&p.mandate&&p.mandate.valid_until?el('small','',' '+agrw('p_until',{d:dday(p.mandate.valid_until)})):null])}
function rgStatusChip(x){const s=x.face.status;return el('span','rg-chip '+(s==='active'?'ok':s==='paused'||s==='revoked'?'warn':'off'),[el('i',''),x.face.statusText])}
function rgSpend(x){if(!(x.face.spent!==null&&x.face.cap>0))return el('span','sub',agrw('no_card'));
  const pct=Math.min(100,x.face.spent/x.face.cap*100),bar=el('span','rg-bar'+(x.face.spent>=x.face.cap?' full':''));const f=el('span','');f.style.width=pct.toFixed(1)+'%';bar.append(f);
  bar.setAttribute('role','img');bar.setAttribute('aria-label',Math.round(pct)+'%');
  return el('span','rg-spend',[el('span','rg-sv',[el('b','num',rgMoney(x.face.spent,x.face.currency)),el('span','sub',' / '+cents(x.face.cap))]),bar])}
function rgLast(x){const d=x.rec&&(x.rec.decisions||[])[0];if(!d)return el('span','sub','—');const o=OUTCOME[d.outcome]||OUTCOME.note;
  return el('span','rg-last',[el('span','obadge '+o[1],[ic(o[0]),t('cs.agents.out.'+(OUTCOME[d.outcome]?d.outcome:'note'))]),el('time','sub num',dday(d.at))])}
${/* What an agent does, in one plain sentence; an agent of the records' own keeps its own words. */""}
const rgJob=(x)=>RG_W[NL?'nl':'en'].jobs[x.r.id]||x.r.job||x.r.role||'';
const rgNum=(n)=>RG_W[NL?'nl':'en'].words[n]||String(n);
${/* The drawer's passport block: the passport in words, then its A2A activity's counts, with the way to its receipts. */""}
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
${/* How often the team did not agree this month (./consoleData.ts monthOf): one line, and behind it the invoices, each a link. No line when they always did. */""}
function rgMonth(M,now){if(!M)return null;const K=['again','differed','stricter','own_plan'].filter((k)=>M[k].n);
  const s=K.map((k)=>agrw(k,{n:agrw(['','once','twice'][M[k].n]||'times',{n:rgNum(M[k].n).toLowerCase()})})).join(', '),here=new Date(now).toISOString().slice(0,7)===M.month;
  return el('details','rg-fold rg-mo',[el('summary','',[agrw(here?'mo':'mo_in',{s,m:MONTHS[Number(M.month.slice(5))-1]+' '+M.month.slice(0,4)}),ic('chevron-down')]),el('div','rg-fb',K.map((k)=>el('section','',[el('h3','',agrw(k+'_h')),
    el('ul','',M[k].invoices.map((i)=>{const a=el('a','',i.id+(i.vendor?', '+i.vendor:''));a.href='#/invoices/'+encodeURIComponent(i.id);return el('li','',a)})),M[k].n>M[k].invoices.length&&M[k].invoices.length>9?el('p','sub',agrw('mo_ten')):null])))])}
const RG_T=` + json(TEAM_WORDS) + String.raw`;
const agtw=(k,v)=>{let s=RG_T[NL?'nl':'en'][k];for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
async function agentsView(q){const onPage=running();
  title(t('cs.nav.agents'));
  const soft=(p)=>api(p).catch((e)=>{if(e instanceof Expired)throw e;return null});
  const [m,r,tk0,CV,D,PS]=await Promise.all([me(),api('/v1/agents'),soft('/v1/tokenisation'),soft('/v1/cards'),soft('/v1/dashboard'),soft('/v1/agents/passports')]);
  const P=await partnerData().catch((e)=>{if(e instanceof Expired)throw e;return null});
  const now=m.demo&&m.demo.as_of?Date.parse(m.demo.as_of):Date.now();
  const ctx={demo:!!m.demo,CV,P,pass:(id)=>rgPassport(PS,id,now),passBlock:rgPassBlock};
  const deck=await agentDeck(r.agents||[],ctx);shell();
  const items=deck.items;
  ${/* Who works for this company, from its own log (./agentTeam.ts). In a company of its own the demo's agents are no team: they wait, said
     as such, behind the last closed line, whatever name the engine writes in a log. One that this company gave a card at its own bank does
     something here: it is that card on the page (2 Jan 2027). */""}
  const team=(r.team||[]).map((w)=>({w,x:items.find((i)=>i.r.id===w.id)})).filter((y)=>y.x),inTeam=(x)=>team.some((y)=>y.x===x),own=!m.demo;
  const withCard=items.filter((x)=>own?x.live&&x.live.card&&!inTeam(x):x.face.last4),plain=own?[]:items.filter((x)=>!x.face.last4&&x.at&&!inTeam(x)),crewIds=Object.keys(RG_T.en.never),rest=own?items.filter((x)=>!inTeam(x)&&!withCard.includes(x)&&crewIds.includes(x.r.id)):[],idle=items.filter((x)=>!inTeam(x)&&!rest.includes(x)&&!(own&&withCard.includes(x))&&(own||(!x.face.last4&&!x.at)));
  ${/* One way in, said once: the whole card, or the whole line, opens the agent; its button is what a keyboard reaches. */""}
  const opens=(b,x)=>{b.classList.add('wmore');b.setAttribute('aria-label',agrw('open',{name:x.face.name}));b.setAttribute('aria-haspopup','dialog');b.setAttribute('aria-expanded','false');b.onclick=()=>openDrawer(x,ctx);return b};
  const whole=(li,b)=>{li.onclick=(e)=>{if(!e.target.closest('button,a'))b.click()};return li};
  const opener=(x)=>{const b=el('button','rg-open',ic('chevron-right'));b.type='button';return opens(b,x)};
  ${/* Said only when it is not as usual: stopped, frozen, or its newest purchase refused. */""}
  const state=(x)=>{const s=x.face.cardOn===false||x.face.frozen?agrw('s_frozen'):x.at&&x.face.status!=='active'?agrw('s_stopped'):null;
    const d=x.face.declined,no=d?agrw(x.face.per&&d.amount_cents>x.face.per?'s_over':'s_no',{amt:eurc(d.amount_cents)}):null;
    return s||no?el('p','rg-no',[ic(s?'snowflake':'ban'),s||no]):null};
  const list=el('ul','rg-cards');list.setAttribute('aria-label',agrw('cards'));
  const drawCards=()=>{list.replaceChildren(...withCard.map((x)=>{const card=metalCard(x.face),b=card.firstChild;
    ${/* On this page the card is the way in: pressing it opens the agent, where it turns over. */""}
    b.removeAttribute('aria-pressed');b.removeAttribute('title');opens(b,x);
    const sp=x.face.own!==false&&x.face.spent!==null?el('span','num',x.face.spent>0?agrw('spent',{amt:rgMoney(x.face.spent,x.face.currency)}):agrw('spent_0')):null;
    const li=el('li','rg-card',[card,el('div','rg-say',[el('p','',rgJob(x)),sp?el('p','rg-sp',sp):null,state(x)])]);li.id='roster-'+x.r.id;return whole(li,b)}));list.hidden=!list.firstChild};drawCards();
  const line=(x)=>{const b=opener(x),li=el('li','',[el('div','',[el('b','',x.face.name),el('p','',rgJob(x)),x.at?state(x):null]),b]);li.id='roster-'+x.r.id;return whole(li,b)};
  ${/* One of the team: what it does, what it did, where a person decided otherwise, and what it may not do. */""}
  const mate=({w,x})=>{const T=RG_T[NL?'nl':'en'],b=opener(x),no=w.overruled;
    const li=el('li','rg-mate',[el('div','rg-mh',[el('h2','',x.face.name),b]),el('p','rg-mj',rgJob(x)),
      el('p','rg-md',w.did?agtw('t_did',{did:T.did[w.id][w.did===1?0:1].replace('{n}',w.did)}):agtw('t_0')+' '+agtw('t_last',{d:dday(w.last_at)})+'.'),w.did&&w.by_rules?el('p','rg-ms',w.by_rules>=w.did?agtw('t_rules_all'):agtw('t_rules',{n:w.by_rules})):null,
      el('div','rg-mo2',no.n?[el('p','',agtw(no.n===1?'t_you1':'t_you',{n:no.n})),el('ul','',no.invoices.map((i)=>{const a=el('a','',i.id+(i.vendor?', '+i.vendor:''));a.href='#/invoices/'+encodeURIComponent(i.id);return el('li','',a)}))]:[el('p','rg-ms',agtw('t_you0'))]),
      w.by_code?el('p','rg-ms',agtw(w.by_code===1?'t_code1':'t_code',{n:w.by_code})):null,el('p','rg-mn',[ic('ban'),T.never[w.id]])]);li.id='roster-'+w.id;return li};
  const crew=team.length?el('ul','rg-team',team.map(mate)):null;
  const lines=(xs)=>xs.length?el('ul','rg-lines',xs.map(line)):null;
  const fold=(h,kids)=>el('details','rg-fold',[el('summary','',[h,ic('chevron-down')]),el('div','rg-fb',kids)]);
  ${/* The register, for a specialist: every agent's model, status, spending, passport and newest decision; a column nobody has
     anything in is left out. */""}
  const box=el('div','rg-box');
  const draw=()=>{const has={spend:items.some((x)=>x.face.spent!==null&&x.face.cap>0),pass:items.some((x)=>ctx.pass(x.r.id)),last:items.some((x)=>x.rec&&(x.rec.decisions||[]).length)};
    const cols=[['agent',{h:agrw('c_agent')}],['model',{h:agrw('c_model')}],['status',{h:agrw('c_status')}],has.spend?['spend',{h:agrw('c_spend')}]:null,has.pass?['pass',{h:agrw('c_pass')}]:null,has.last?['last',{h:agrw('c_last')}]:null].filter(Boolean);
    const rows=items.map((x)=>{const p=ctx.pass(x.r.id);const d=x.rec&&(x.rec.decisions||[])[0];
      const C={agent:[el('span','rg-name',[el('b','',x.face.name),x.r.role?el('span','sub',x.r.role):null]),x.face.name.toLowerCase()],
        model:[x.face.model?el('span','',modelShort(x.face.model)):el('span','sub',agrw('code_only')),x.face.model||''],
        status:[rgStatusChip(x),['active','paused','revoked','off'].indexOf(x.face.status)],spend:[rgSpend(x),x.face.cap>0?x.face.spent/x.face.cap:-1],
        pass:[rgPassChip(p),p?['active','expired','revoked'].indexOf(p.state):9],last:[rgLast(x),d?Date.parse(d.at):0]};
      return {id:'reg-'+x.r.id,cls:x.at?'':'rg-dim',cells:cols.map(([k])=>C[k][0]),keys:cols.map(([k])=>C[k][1])}});
    box.replaceChildren(gtable(cols.map(([k,c])=>Object.assign({cls:'c-'+k+(k==='spend'?' r':'')},c)),rows,'rg-table'))};
  draw();
  const sbx=tk0&&tk0.agent_cards&&!inSandbox(ME)?el('section','dk-sandbox',[sandboxCards(tk0)]):null;
  const awx=el('a','btn ghost2',[ic('credit-card'),agrw('awx')]);awx.href='#/airwallex';
  ${/* Only an agent that can work now is counted. */""}
  const working=own?team.length+withCard.filter((x)=>!x.face.frozen).length:items.filter((x)=>x.at&&!x.face.frozen&&x.face.status==='active').length;
  const says=working>1?agrw('h_n',{n:rgNum(working)}):working?agrw('h_1'):own?agtw('t_none_h'):agrw('h_0');
  if(!onPage())return;view().replaceChildren(el('div','rg-page',[el('header','rg-head',[el('div','',[el('h1','',says),el('p','',own&&!withCard.length?agtw(team.length>1?'t_lede':team.length?'t_lede1':'t_none'):agrw('lede'))]),withCard.length?deck.designBtn:null]),
    list,crew,lines(plain),rgMonth(r.month,now),items.length||own?null:el('div','card wempty',[el('span','wempty-ic',ic('bot')),el('div','',[el('b','',t('cs.agents.none')),el('p','sub',t('cs.wl.empty_sub'))])]),
    own&&rest.length?fold(agtw('rest_h',{n:rest.length}),lines(rest)):null,idle.length?fold(own?agtw('demo_h',{n:idle.length}):idle.length>1?agrw('more_n',{n:NL?rgNum(idle.length).toLowerCase():rgNum(idle.length)}):agrw('more_1'),own?[el('p','rg-ms',agtw('demo_p')),lines(idle)]:lines(idle)):null,
    items.length&&!own?fold(agrw('it'),[box,el('p','sub',t('cs.agents.controls')),modelsCard(),sbx,el('div','row2',[awx])]):null]));
  DECK_REDRAW=()=>{draw();drawCards()};
  requestAnimationFrame(()=>{for(const n of view().querySelectorAll('.rise'))n.classList.add('in')});
  ${/* A card action (liveCardPanel) redraws the page: its agent's drawer opens again, with the result. */""}
  if(cardMsg&&cardMsg.agent){const x=items.find((i)=>i.r.id===cardMsg.agent);if(x)openDrawer(x,ctx)}
  openAgentFromQuery(q);
}
`;

export const REGISTRY_CSS = `
${/* The Agents page (cloud/src/consoleRegistry.ts): the cards, a sentence each, and two closed lines. No boxes. */""}
.rg-page { max-width: 1180px; display: grid; } body.w-rg #foot { display: none; }
.rg-head { display: flex; flex-wrap: wrap; gap: 16px 24px; align-items: start; justify-content: space-between; margin: 8px 0 44px; } .rg-head > div { min-width: 0; flex: 1 1 380px; }
.rg-head h1 { margin: 0 0 10px; font-size: clamp(30px, 4.4vw, 46px); line-height: 1.06; letter-spacing: -.03em; font-weight: 680; text-wrap: balance; } .rg-head p { margin: 0; font-size: 18px; color: var(--muted); }
.rg-cards { list-style: none; margin: 0 0 40px; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 290px), 1fr)); gap: 44px 36px; } .rg-cards[hidden] { display: none; }
.rg-card, .rg-lines li { cursor: pointer; } .rg-card { min-width: 0; max-width: 400px; display: grid; gap: 20px; align-content: start; }
.rg-card .pcard-in { transition: transform .45s cubic-bezier(.3,.7,.2,1); } @media (prefers-reduced-motion: no-preference) { .rg-card .pcard-b:hover { transform: translateY(-4px); } .rg-card .pcard-b { transition: transform .3s cubic-bezier(.3,.7,.2,1); } }
.rg-say { display: grid; gap: 6px; justify-items: start; } .rg-say p { margin: 0; font-size: 17px; line-height: 1.45; text-wrap: pretty; } .rg-say .rg-sp { color: var(--muted); }
.rg-no { display: flex; gap: 8px; align-items: flex-start; font-weight: 600; } .rg-no .ic { flex: none; display: grid; align-content: center; height: 1.45em; } .rg-no .ic svg { width: 17px; height: 17px; }
.rg-open { appearance: none; border: 0; background: none; padding: 0; width: 44px; height: 44px; margin-right: -12px; display: grid; place-items: center; color: inherit; cursor: pointer; } .rg-open .ic svg { width: 18px; height: 18px; }
.rg-lines { list-style: none; margin: 0; padding: 0; } .rg-lines li { display: flex; gap: 4px 24px; align-items: center; justify-content: space-between; padding: 14px 0; } .rg-lines li + li { border-top: 1px solid var(--border); } .rg-lines b { font-size: 17px; font-weight: 600; } .rg-lines p { margin: 2px 0 0; font-size: 16px; color: var(--muted); }
.rg-team { list-style: none; margin: 0 0 40px; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); gap: 0 clamp(32px, 5vw, 72px); } .rg-mate { min-width: 0; display: flex; flex-direction: column; padding: 24px 0 28px; border-top: 2px solid var(--text); } .rg-mate :is(p, h2, ul) { margin: 0; } .rg-mh { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.signed-in #view .rg-page .rg-team .rg-mate h2 { font-size: 1.5rem; line-height: 1.15; font-weight: 690 !important; letter-spacing: -.025em; } .rg-mj { font-size: 17px; color: var(--muted); } .rg-md { padding: 14px 0 2px; font-size: 18px; font-weight: 640; text-wrap: pretty; } .rg-ms { color: var(--muted); font-size: 16px; } .rg-mo2 { font-size: 16px; } .rg-mo2 ul { padding: 2px 0 4px; list-style: none; } .rg-mo2 a { display: inline-flex; align-items: center; min-height: 44px; color: inherit; font-weight: 560; text-underline-offset: 4px; text-decoration-color: var(--muted); overflow-wrap: anywhere; }
.rg-mn { margin-top: auto !important; display: flex; gap: 10px; padding-top: 14px; font-size: 16px; line-height: 1.45; } .rg-mn .ic { flex: none; display: grid; align-content: center; height: 1.45em; } .rg-mn .ic svg { width: 17px; height: 17px; }
.rg-fold { border-top: 1px solid var(--border); } .rg-fold:last-child { border-bottom: 1px solid var(--border); }
.rg-fold > summary { list-style: none; cursor: pointer; display: flex; align-items: center; justify-content: space-between; min-height: 60px; font-size: 17px; font-weight: 600; } .rg-fold > summary::-webkit-details-marker { display: none; } .rg-fold > summary .ic svg { width: 18px; height: 18px; transition: transform .2s; } .rg-fold[open] > summary .ic svg { transform: rotate(180deg); }
.rg-fb { display: grid; gap: 20px; padding: 4px 0 24px; min-width: 0; } .rg-box { overflow-x: auto; }
.rg-mo { margin-top: 34px; } .signed-in #view .rg-fold.rg-mo > summary { font-weight: 400 !important; gap: 16px; line-height: 1.45; } .rg-mo + .rg-fold { border-top: 0; } .rg-mo[open] + .rg-fold { border-top: 1px solid var(--border); } #view .rg-mo > .rg-fb { padding-top: 14px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); } .rg-mo h3 { margin: 0 0 8px; font-size: 16px; } .rg-mo ul { list-style: none; margin: 0; padding: 0; } .rg-mo a { display: block; padding: 7px 0; font-size: 16px; overflow-wrap: anywhere; }
.rg-name { display: grid; gap: 2px; min-width: 0; } .rg-name b { font-weight: 500; }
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
.rg-table td .sub { font-weight: 400; color: var(--faint, var(--muted)); }
.rg-pass { display: grid; gap: 8px; padding: 14px 16px; border: 1px solid var(--cl-line, var(--border)); border-radius: 12px; }
.rg-pass h3, .rg-pass p { margin: 0; }
@media (max-width: 760px) {
  .rg-table thead { display: none; }
  .rg-table, .rg-table tbody, .rg-table tr, .rg-table td { display: block; width: auto; }
  .rg-table tr { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; position: relative; padding: 14px 0; border-top: 1px solid var(--cl-line, var(--border)); }
  .rg-table td { border: 0 !important; padding: 0 !important; text-align: left !important; min-width: 0 !important; }
  .rg-table .c-agent { flex: 1 0 100%; } .rg-table :is(.c-pass, .c-spend):has(> .sub, > .none) { display: none; }
  .rg-head { margin-bottom: 28px; } .rg-card { max-width: none; } .rg-card .pcard, .rg-card .acard, .rg-card .pcbk { max-width: none; }
  .rg-spend { justify-items: start; }
}
`;
