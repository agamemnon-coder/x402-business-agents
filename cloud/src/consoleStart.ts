// The first two pages of a new company in the site's look (23 Dec 2026, the owner: "where is our theme and the clean
// stuff"): "Set up your company" (./console.ts startView) and the Sandbox (./console.ts sandboxView). Here are their
// parts, words and style; what they ask the API stays in those two views.
//
//   - The company's pass: the pilot pass of the site (src/redesign/pilotPass.ts) for a company. Its seal is plain rings
//     until a name stands in the field; then it is drawn in this browser from a SHA-256 of COMPANY_PASS_DOMAIN and that name.
//     It is a drawing, never a signature: nothing of it is sent or kept, and no payment reads it.
//   - The practice packs as three cards of one radio group, the count as another; the limits as bars with their figures
//     in words beside them.
//   - What came in, as rows: each practice invoice, held or free, with the way to it.

/** What a company's pass is drawn from, before its name. */
export const COMPANY_PASS_DOMAIN = "purser/company-pass/v1";
/** SHA-256 of COMPANY_PASS_DOMAIN: the seal module counts the empty rings by it. */
export const COMPANY_PASS_WAITING_SHA = "f59330626ab51328ce07e6a787aa0fa5de10fb24189024eb898ad91a187609e4";

export const START_WORDS = {
  en: {
    pass: "Purser pilot", p1: "Closed", p2: "Almost open", p3: "Open", none: "Your company", money: "Money", money_v: "Test money", login: "Log in", login_v: "Face ID",
    pick: "Pick a week to practise", mixed: "A normal week", mixed_p: "Mostly fine, some fraud", fraud_week: "A fraud week", fraud_week_p: "Most have a trap in them", month_end: "Month end", month_end_p: "Credit notes, other currencies",
    many: "How many", free: "Ready", held: "Stopped", all: "See all {n}",
    m_inv: "Your own invoices", m_left: "Airwallex test money left", m_day: "Paid by Airwallex today", m_month: "Paid by Airwallex this month", of: "{a} of {b}", no_end: "{a}, no limit", each: "At most {each} a payment. Purser refuses anything above a limit before it asks you.",
    own: "Or use your own", own_type: "Or make one yourself", type_h: "Type an invoice", type_p: "Purser makes the PDF and checks it", up_h: "Upload a PDF", pilot: "Your pilot",
  },
  nl: {
    pass: "Purser-pilot", p1: "Gesloten", p2: "Bijna open", p3: "Open", none: "Je bedrijf", money: "Geld", money_v: "Testgeld", login: "Inloggen", login_v: "Face ID",
    pick: "Kies een week om te oefenen", mixed: "Een gewone week", mixed_p: "Meestal goed, soms fraude", fraud_week: "Een fraudeweek", fraud_week_p: "In de meeste zit een valstrik", month_end: "Maandeinde", month_end_p: "Creditnota's, andere valuta",
    many: "Hoeveel", free: "Klaar", held: "Tegengehouden", all: "Bekijk alle {n}",
    m_inv: "Je eigen facturen", m_left: "Airwallex-testgeld over", m_day: "Vandaag via Airwallex betaald", m_month: "Deze maand via Airwallex betaald", of: "{a} van {b}", no_end: "{a}, geen limiet", each: "Hoogstens {each} per betaling. Purser weigert wat boven een limiet komt, voordat het jou iets vraagt.",
    own: "Of gebruik je eigen", own_type: "Of maak er zelf een", type_h: "Typ een factuur", type_p: "Purser maakt de PDF en controleert hem", up_h: "Upload een PDF", pilot: "Je pilot",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const START_JS = String.raw`
${/* --- The first two pages' parts (./consoleStart.ts) ------------------------------------------------------------------------ */""}
const GO_W=` + json(START_WORDS) + String.raw`;
const stw=(k,v)=>{let s=fid([GO_W[NL?'nl':'en'][k]??k])[0];for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/** The company's pass: name(text) draws its seal, stage(1 to 3) says how far it is. The drawing is no signature. */ ""}
function companyPass(){
  const slot=el('div','st-seal');slot.setAttribute('aria-hidden','true');
  const state=el('span','st-state'),name=el('p','st-name',stw('none'));
  const fact=(k)=>el('div','',[el('dt','',stw(k)),el('dd','',stw(k+'_v'))]);
  const card=el('div','st-card',[el('div','st-top',[el('b','',stw('pass')),state]),slot,name,el('dl','',[fact('money'),fact('login')])]);
  const WAIT='` + COMPANY_PASS_WAITING_SHA + String.raw`';let h=null,last=WAIT,inked=false,turn=0;
  const put=(sha,st)=>{try{if(!h){if(slot.isConnected)h=PurserSeal.seal(slot,{sha,signatures:'passkey',state:st})}else if(st==='signed'&&!inked){inked=true;h.print({sha,state:st})}else h.set({sha,state:st})}catch(e){slot.hidden=true}};
  return {el:el('aside','st-pass',card),
    show(){put(WAIT,'waiting')},
    stage(n){state.textContent=stw('p'+n);card.classList.toggle('open',n===3)},
    name(v){const s=String(v||'').trim(),mine=++turn;name.textContent=s||stw('none');
      if(!s){last=WAIT;put(WAIT,'waiting');return}
      crypto.subtle.digest('SHA-256',new TextEncoder().encode('` + COMPANY_PASS_DOMAIN + String.raw`\n'+s)).then((d)=>{if(mine!==turn)return;const x=[...new Uint8Array(d)].map((b)=>b.toString(16).padStart(2,'0')).join('');if(x===last)return;last=x;put(x,'signed')},()=>{})}};
}
${/** One choice out of a few, as cards or as a row of buttons: a radio group; value() is the one chosen. */ ""}
function pickOne(label,cls,opts,first){
  const g='pick-'+(++FLD),f=el('fieldset','gp '+cls,[el('legend','',label)]);
  for(const o of opts){const i=el('input','');i.type='radio';i.name=g;i.value=o.v;i.checked=o.v===first;f.append(el('label','',[i,o.art||(o.icon?el('span','gp-ic',ic(o.icon)):null),el('span','gp-w',[el('b','',o.h),o.p?el('span','',o.p):null])]))}
  f.value=()=>(f.querySelector('input:checked')||{value:first}).value;return f}
${/** A limit and how much of it is used: the figures in words, the bar for the eye. set() draws it again. */ ""}
function limitTile(icon,label){const v=el('b','lt-v'),bar=el('i','');const track=el('span','lt-bar',bar);track.setAttribute('aria-hidden','true');
  const box=el('div','lt',[el('span','lt-l',[ic(icon),label]),v,track]);
  return {el:box,set(words,part){v.textContent=words;const p=part==null?0:Math.max(0,Math.min(1,part));track.hidden=part==null;bar.style.width=(p>0?Math.max(2,p*100):0)+'%';box.classList.toggle('near',p>=.75&&!box.classList.contains('left'))}}}
${/** The practice invoices that came in: those to look at first, each with where it goes. */ ""}
function filedRows(filed){
  const got=filed.filter((f)=>f.invoice),rows=[...got.filter((f)=>f.invoice.payable),...got.filter((f)=>!f.invoice.payable)];
  const row=(f)=>{const ok=f.invoice.payable,a=el('a','row-s ci',[tdMark(ok?'circle-check':'triangle-alert',ok?'':'bad'),el('div','',[el('b','',f.supplier),el('span','m',ok?f.invoice_no:heldWhy({status:f.invoice.status,findings:f.invoice.findings.map((code)=>({code}))}))]),el('span','st',stw(ok?'free':'held'))]);a.href='#/invoices/'+encodeURIComponent(f.invoice.id);return a};
  if(!rows.length)return null;
  const free=rows.filter((f)=>f.invoice.payable).slice(0,3),held=rows.filter((f)=>!f.invoice.payable).slice(0,6-free.length),list=el('div','card rows ci-l',[...free,...held].map(row));
  if(rows.length>free.length+held.length){const a=el('a','row-s ci-all',[el('div','',stw('all',{n:rows.length})),ic('arrow-right')]);a.href='#/invoices';list.append(a)}
  return list}
`;

export const START_CSS = `
${/* --- Set up your company: the pass and the form side by side (./consoleStart.ts) -------------------------------------------- */ ""}
.signed-out .auth.start, .signed-in #view .auth.start { display: grid; grid-template-columns: minmax(0, .82fr) minmax(0, 1fr); gap: 0; width: 100%; max-width: 980px; margin: 0; padding: 0; overflow: hidden; }
.signed-in #view .si { justify-items: start; gap: 0; } .signed-in #view .si > :is(.si-brand, .si-foot) { display: none; }
.st-pass { display: grid; align-items: start; align-content: center; min-width: 0; padding: 32px; background: var(--sunken); border-right: 1px solid var(--border); perspective: 1100px; }
.st-card { position: relative; display: grid; gap: 16px; padding: 24px; border: 1px solid var(--border); border-radius: 14px; background: var(--surface); transform: rotateY(5deg) rotateX(2deg); box-shadow: 0 30px 50px -34px rgba(4, 14, 24, .55); transition: transform .5s cubic-bezier(.2, .7, .2, 1); }
.st-card::before { content: ""; position: absolute; inset: 7px; border: 1px dashed var(--border); border-radius: 9px; pointer-events: none; } .st-card.open { transform: none; }
.st-top { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; } .st-top b { font-size: 18px; letter-spacing: -.015em; } .st-state { font-size: 14px; color: var(--muted); } .st-card.open .st-state { color: var(--accent); font-weight: 640; }
.st-seal { position: relative; justify-self: center; width: min(100%, 256px); aspect-ratio: 1; }
.auth .st-card p.st-name { margin: 0; color: var(--text); text-align: center; font-size: 22px; font-weight: 700; font-stretch: 110%; line-height: 1.2; letter-spacing: -.02em; overflow-wrap: anywhere; }
.st-card dl { margin: 0; padding-top: 14px; border-top: 1px solid var(--border); display: grid; grid-template-columns: 1fr 1fr; gap: 12px; } .st-card dt { font-size: 14px; color: var(--muted); } .st-card dd { margin: 0; font-size: 16px; font-weight: 640; }
.auth .st-main { display: grid; align-content: center; gap: 16px; min-width: 0; padding: 40px; } .auth .st-main > p { margin: 0; color: var(--muted); font-size: 16px; } .auth .st-main h1 { margin: 0 !important; font-size: 34px; }
.auth .st-main > div:empty { display: none; }
.auth.start.given :is(ol.stepper, .stepsub, #start-key, label[for=start-key]) { display: none; } .auth.start.given .stage { gap: 20px; } :root body .auth .btn.wide { white-space: normal; } .auth #start-login ~ .hint { margin-top: 16px; }
.auth.start ol.stepper { margin: 6px 0 0; display: flex; gap: 8px; } .auth.start ol.stepper li { flex: 1 1 0; display: grid; justify-items: start; gap: 8px; padding-top: 12px; border-top: 3px solid var(--border); font-size: 14px; }
.auth.start ol.stepper li:is(.now, .done) { border-top-color: var(--accent); } .auth.start ol.stepper li.done { color: var(--muted); } .auth.start ol.stepper li::after { content: none !important; } .auth.start ol.stepper li .n { display: none; } .auth.start ol.stepper li .sl { white-space: normal; }
.auth.start p.stepsub { margin: 0; padding: 0; border: 0; color: var(--text); font-size: 16px; }
.auth.start .stage { gap: 14px; } .auth.start .field { width: 100%; height: 50px; font-size: 16px; } .auth.start label { margin: 0; } .auth.start .stage > .field { margin-top: -8px; }
.auth.start .btn { width: 100%; min-height: 50px; justify-content: center; font-size: 16px; } .auth.start :is(p.hint, p.alt) { margin: 0; font-size: 14px; } .auth.start .stage > p { margin: 0; }
.auth.start .w5 { margin: 0; padding: 0; border: 0; border-radius: 0; } .auth.start .w5 h3 { margin: 0 0 10px; font-size: 18px; } .auth.start .w5 ol.steps { list-style: none; counter-reset: w5; margin: 0; padding: 0; border: 1px solid var(--border); border-radius: 12px; }
.auth.start .w5 ol.steps li { counter-increment: w5; display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 14px; align-items: center; margin: 0; padding: 12px 14px; font-size: 15px; line-height: 1.4; } .auth.start .w5 ol.steps li + li { border-top: 1px solid var(--border); }
.auth.start .w5 ol.steps li::before { content: counter(w5); display: grid; place-items: center; width: 28px; height: 28px; border-radius: 8px; background: var(--sunken); font-weight: 680; font-size: 14px; }
.auth.start #second-way { padding-top: 18px; border-top: 1px solid var(--border); display: grid; gap: 10px; } .auth.start #second-way :is(h3, p) { margin: 0; } .auth.start #second-way h3 { font-size: 16px; }

.signed-in .st-pass { align-content: start; } @media (min-width: 861px) { .signed-in .st-card { position: sticky; top: 90px; } }

${/* --- The Sandbox: pick, make, look -------------------------------------------------------------------------------------- */ ""}
.signed-in #view .sb { display: grid; gap: 18px; } .signed-in #view .sb > .card { margin: 0; padding: 26px; } .sb > div:empty { display: none; } .signed-in #view .sb #practice-limit { margin: 0; } .sb h2 { margin: 0; } .sb-top { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 18px; align-items: start; } .signed-in #view .sb-top > .card { margin: 0; } .signed-in #view .sb-top > .card:first-child { padding: 26px; } .sb-top:has(> .wl-c[hidden]) { grid-template-columns: minmax(0, 1fr); } @media (max-width: 1100px) { .sb-top { grid-template-columns: minmax(0, 1fr); } }
.gp { min-width: 0; margin: 0; padding: 0; border: 0; } .gp legend { padding: 0; margin: 0 0 14px; font-size: 18px; font-weight: 680; letter-spacing: -.015em; } .gp label { position: relative; cursor: pointer; margin: 0; } .gp input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.gp.cards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; } .gp.cards legend { grid-column: 1 / -1; }
.gp.cards label { display: grid; align-content: start; gap: 18px; min-height: 148px; padding: 18px; border: 1px solid var(--border); border-radius: 12px; background: var(--bg); transition: border-color .15s, background-color .15s, transform .2s; }
.gp.cards label:hover { border-color: var(--muted); } .gp.cards label:has(:checked) { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); background: var(--surface); }
.gp .gp-ic { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 10px; background: var(--sunken); color: var(--text); } .gp .gp-ic .ic, .gp .gp-ic svg { display: block; width: 20px; height: 20px; } .gp label:has(:checked) .gp-ic { background: var(--accent); color: var(--bg); }
.gp .gp-w { display: grid; gap: 3px; } .gp .gp-w b { font-size: 16px; } .gp .gp-w span { font-size: 15px; font-weight: 400; color: var(--muted); }
.gp label:has(:focus-visible) { outline: 2px solid var(--accent); outline-offset: 3px; } .gp input:focus-visible { outline: none !important; }
.sb-go { display: flex; flex-wrap: wrap; align-items: end; justify-content: space-between; gap: 16px; margin-top: 22px; } .gp.gp-n { display: flex; align-items: center; } .gp.gp-n legend { float: left; margin: 0 14px 0 0; font-size: 16px; font-weight: 640; } .gp.gp-n label { min-width: 54px; min-height: 46px; display: grid; place-items: center; border: 1px solid var(--border); border-right-width: 0; }
.gp.gp-n legend + label { border-radius: 10px 0 0 10px; } .gp.gp-n label:last-child { border-right-width: 1px; border-radius: 0 10px 10px 0; } .gp.gp-n label:has(:checked) { background: var(--text); border-color: var(--text); } .gp.gp-n label:has(:checked) b { color: var(--bg); }
.signed-in #view .sb-go .btn { min-height: 50px; padding: 0 24px; font-size: 16px; }
.sb-out:empty { display: none; } .sb-out { display: grid; gap: 14px; margin-top: 22px; padding-top: 22px; border-top: 1px solid var(--border); } .signed-in #view .sb-out > * { margin: 0; } .signed-in #view .sb-out .note-ok { padding: 0 !important; background: none !important; background: none; box-shadow: none; font-size: 18px; font-weight: 640; } .sb-out .row2 { display: flex; flex-wrap: wrap; gap: 10px; }
.row-s.row-s.ci { flex-wrap: nowrap; } .row-s.row-s.ci > div { flex: 1 1 0; min-width: 0; } .signed-in #view a.row-s.ci .st { flex: none; width: auto; min-width: 0; color: var(--muted); } a.ci-all { color: var(--text); font-weight: 640; min-height: 54px; } .row-s .td-mark.bad { color: var(--bad); }
.lts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0; } .signed-in #view .sb > .card.lts { padding: 0; overflow: hidden; } .lt { display: grid; align-content: start; gap: 10px; padding: 20px 22px 22px; } .lt + .lt { border-left: 1px solid var(--border); }
.lt-l { display: flex; align-items: center; gap: 8px; color: var(--muted); font-size: 14px; } .lt-l .ic, .lt-l svg { display: block; width: 16px; height: 16px; } .lt-v { font-size: 15px; line-height: 1.3; } .lt-bar { display: block; height: 6px; border-radius: 3px; background: var(--sunken); overflow: hidden; } .lt-bar[hidden] { display: none; } .lt-bar i { display: block; height: 100%; border-radius: 3px; background: var(--accent); } .lt.near .lt-bar i { background: var(--warn, var(--bad)); }
.lts > p { grid-column: 1 / -1; margin: 0; padding: 14px 22px; border-top: 1px solid var(--border); font-size: 15px; } .lts > .note-info { border-radius: 0; }
.sb > h2 { margin-top: 10px; } .sb details.fold { padding: 0 !important; overflow: hidden; } .sb .fold > summary { display: flex; align-items: center; gap: 16px; min-height: 76px; padding: 14px 22px; cursor: pointer; list-style: none; } .sb .fold > summary::-webkit-details-marker { display: none; } .sb .fold > summary::before { content: none; }
.sb .fold > summary .gp-ic { flex: none; margin-right: 10px; display: grid; place-items: center; width: 40px; height: 40px; border-radius: 10px; background: var(--sunken); } .sb .fold > summary .gp-ic svg { display: block; width: 20px; height: 20px; } .sb .fold > summary b { display: block; font-size: 16px; } .sb .fold > summary .m { display: block; font-size: 15px; font-weight: 400; }
.sb .fold > summary > .ic:last-child { margin-left: auto; color: var(--muted); transition: transform .2s; } .sb .fold[open] > summary > .ic:last-child { transform: rotate(180deg); } .sb .fold > .in { display: grid; gap: 14px; padding: 4px 22px 24px; } .signed-in #view .sb .fold > .in > * { margin: 0; }
@media (max-width: 1000px) { .lts { grid-template-columns: 1fr 1fr; } .lt:nth-child(3) { border-left: 0; } .lt:nth-child(n + 3) { border-top: 1px solid var(--border); } }
@media (max-width: 860px) {
  .signed-out .auth.start, .signed-in #view .auth.start { grid-template-columns: minmax(0, 1fr); max-width: 560px; padding: 0; }
  .st-pass { padding: 12px; border-right: 0; border-bottom: 1px solid var(--border); perspective: none; } .st-card { grid-template-columns: 64px minmax(0, 1fr); gap: 0 14px; align-items: center; padding: 12px 14px; transform: none; box-shadow: none; } .st-card::before { inset: 4px; }
  .st-seal { grid-row: 1 / 3; width: 64px; } .st-top { grid-column: 2; align-items: center; } .st-top b { font-size: 14px; font-weight: 400 !important; color: var(--muted); } .auth .st-card p.st-name { grid-column: 2; text-align: left; font-size: 18px; } .st-card dl { display: none; }
  .auth .st-main { padding: 24px 20px 28px; } .auth .st-main h1 { font-size: 30px; }
}
@media (max-width: 640px) {
  .signed-in #view .sb > .card:not(.lts, .fold) { padding: 20px 16px; } .gp.cards { grid-template-columns: minmax(0, 1fr); gap: 10px; } .gp.cards label { grid-template-columns: 40px minmax(0, 1fr); align-items: center; gap: 14px; min-height: 0; padding: 14px; }
  .sb-go { display: grid; justify-content: stretch; align-items: stretch; } .sb-go .btn { width: 100%; justify-content: center; } .gp.gp-n label { flex: 1; } .sb-out .row2 .btn { flex: 1 1 100%; justify-content: center; min-height: 48px; } .lt { padding: 16px; } .lts > p { padding: 14px 16px; } .sb .fold > summary { padding: 14px 16px; } .sb .fold > .in { padding: 4px 16px 20px; }
}
@media (prefers-reduced-motion: reduce) { .st-card, .gp.cards label, .lt-bar i, .sb .fold > summary > .ic:last-child { transition: none; } }
`;
