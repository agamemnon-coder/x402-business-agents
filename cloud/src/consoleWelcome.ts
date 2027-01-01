// The Welcome page of a sandbox company (23 Dec 2026, the owner: "you get sent to a different tab which says welcome with
// a better tutorial than this to guide our pilots"), and what it shares with Home and the Sandbox:
//
//   lookAround()    a pilot key opens the company at once (POST /v1/auth/starter): the first minute plays (./consoleOpening.ts),
//                   this page under it. No passkey yet: such a session reads and makes practice invoices, nothing else.
//   firstPasskey()  the passkey, made the first time something needs it (./console.ts stepUp), in one window. Then the
//                   thing that was asked goes on.
//   welcomeView()   one thing at a time (28 Dec 2026, the owner after his own first run: "it is really overwhelming", "we need to
//                   start slowly, people want to try for themselves"). Five steps, and nothing happens before a press: one
//                   small invoice comes in, one with a trap, one to sign (there the passkey is made), a small one Purser pays
//                   itself, and one of one's own. The page shows the step, one button and one card; the list of steps, the
//                   three lanes and what Claude did are under "Show everything".
//   claudeWork()    Claude at work: the tokens of each answered call, from the audit log (GET /v1/sandbox/claude).
//   timeCard()      the month before and after, from the two answers (GET /v1/sandbox/time), and the statement as a PDF.
//
// Nothing here decides about money: a payment is asked for by its route, and the engine's rules say what is paid.

import { someWords } from "./parts/someWords.js";

export const WELCOME_WORDS = {
  en: {
    pl_q: "May Purser pay the ones it made, up to {max}, without a signature?",
    pl_on: "Switch on",
    d_say: "Tell Max what you think",
    d_look_p: "Invoices, money and books.",
    d_look: "Look around",
    d_trick_p: "Put a trap in the invoice.",
    d_trick: "Fool Purser",
    d_own_p: "A PDF of your own, or one of ours.",
    d_own: "Test an invoice",
    d_p: "It is all test money. You cannot break anything.",
    d_h2: "What next?",
    d_h: "Try it yourself.",
    f_on: "Turn on",
    f_off: "Face ID is still off.",
    f_ok: "Face ID is on. Now it is your turn.",
    f_no: "Later, let me look first",
    f_b: "Turn on Face ID",
    f_p: "With your face, your finger or a PIN. You log in with it, and only you can approve a payment.",
    line_h: "Get started", line_go: "See what you can try", line_b: "Back to the start",
    q_n: "How many invoices do you get?", q_h: "How many hours do they take?", q_week: "a week", q_month: "a month", q_bad: "Fill in both numbers.",
    s_saved_b: "Download the statement", 
    c_h: "Claude at work", c_on: "On", c_off: "Off", c_unit: "tokens", c_unit_part: "tokens, newest calls only", c_none: "Claude has read nothing here yet.", c_miss: "Claude could not be reached. Purser's own reader read these.", c_offp: "Claude is off here. Purser's own reader does the reading.", c_read: "Reading invoices", c_decide: "Deciding what to do", c_left: "{n} of {b} Claude reads left", c_tip: "{what}: {n} tokens in {s} s", c_desc: "Tokens of the last {n} calls, oldest first: {list}.",
    t_h: "Your time on invoices", t_ask: "Answer two questions and see what Purser saves.", t_askb: "Go to the two questions", t_none: "Counted once five of your own invoices are finished and one is paid.", t_none_h: "Not counted yet", t_big: "saved a month, estimate", t_practice: "Practice invoices only: they do not show your own month.", t_now: "Now", t_with: "With Purser", t_basis: "Counted from {n} invoices.", t_part: "Counted from your newest {n} invoices.", t_pdf: "Statement (PDF)",
    pk_h: "Turn on Face ID", pk_p: "You log in with it, and you sign your payments with it. Your face, your finger or a PIN: it stays on your device.", pk_two: "Your device asks once. After that, one Face ID for each payment you sign.", pk_b: "Turn on Face ID", pk_no: "Not now", pk_stop: "Nothing changed. Purser needs Face ID for this.", pk_x: "Close",
    pl_h: "Small practice invoices", pl_p: "Purser pays the ones it made up to {max} without a signature.", pl_off: "Switch off",
    neg_p: "Two AI agents bargain over an early-payment discount, inside limits the code holds. A made-up supplier, on its own page.", neg_b: "Try it", beta: "Beta",
    f_n: "We get", f_n2: "invoices", f_h: "First, turn on Face ID.", f_t: "They take us", f_h2: "hours",
    co_ph: "Your company",
    e_429: "That is a lot of practice invoices for one hour. Wait a little and try again.", e_403: "Your role does not allow this. Ask the owner of your company.", e_stop: "All payments are stopped in your company. Start them again at the top of the page first.", 
  },
  nl: {
    pl_q: "Mag Purser zijn eigen oefenfacturen tot {max} betalen zonder handtekening?",
    pl_on: "Zet aan",
    d_say: "Vertel Max wat je vindt",
    d_look_p: "Facturen, geld en boeken.",
    d_look: "Kijk rond",
    d_trick_p: "Stop er een valstrik in.",
    d_trick: "Fop Purser",
    d_own_p: "Een eigen pdf, of een van ons.",
    d_own: "Test een factuur",
    d_p: "Alles is testgeld. Je kunt niets stukmaken.",
    d_h2: "Wat nu?",
    d_h: "Probeer het zelf.",
    f_on: "Zet aan",
    f_off: "Face ID staat nog uit.",
    f_ok: "Face ID staat aan. Nu ben jij aan de beurt.",
    f_no: "Later, ik kijk eerst rond",
    f_b: "Zet Face ID aan",
    f_p: "Met je gezicht, je vinger of een pincode. Zo log je in, en alleen jij keurt een betaling goed.",
    line_h: "Aan de slag", line_go: "Kijk wat je kunt proberen", line_b: "Terug naar het begin",
    q_n: "Hoeveel facturen krijg je?", q_h: "Hoeveel uur kosten ze?", q_week: "per week", q_month: "per maand", q_bad: "Vul beide getallen in.",
    s_saved_b: "Download het overzicht", 
    c_h: "Claude aan het werk", c_on: "Aan", c_off: "Uit", c_unit: "tokens", c_unit_part: "tokens, alleen de nieuwste keren", c_none: "Claude heeft hier nog niets gelezen.", c_miss: "Claude was niet bereikbaar. Purser las deze zelf.", c_offp: "Claude staat hier uit. Purser leest zelf.", c_read: "Facturen lezen", c_decide: "Bepalen wat er moet gebeuren", c_left: "Nog {n} van {b} keer lezen met Claude", c_tip: "{what}: {n} tokens in {s} s", c_desc: "Tokens van de laatste {n} keer, oudste eerst: {list}.",
    t_h: "Jouw tijd aan facturen", t_ask: "Beantwoord twee vragen en zie wat Purser bespaart.", t_askb: "Naar de twee vragen", t_none: "Telt zodra vijf eigen facturen klaar zijn en er één is betaald.", t_none_h: "Nog niet geteld", t_big: "bespaard per maand, schatting", t_practice: "Alleen oefenfacturen: die zeggen niets over je eigen maand.", t_now: "Nu", t_with: "Met Purser", t_basis: "Geteld over {n} facturen.", t_part: "Geteld over je nieuwste {n} facturen.", t_pdf: "Overzicht (PDF)",
    pk_h: "Zet Face ID aan", pk_p: "Je logt ermee in en je tekent er je betalingen mee. Met je gezicht, je vinger of een pincode: die blijft op je apparaat.", pk_two: "Je apparaat vraagt het één keer. Daarna één Face ID voor elke betaling die je tekent.", pk_b: "Zet Face ID aan", pk_no: "Niet nu", pk_stop: "Er is niets veranderd. Hiervoor heeft Purser Face ID nodig.", pk_x: "Sluiten",
    pl_h: "Kleine oefenfacturen", pl_p: "Purser betaalt zijn eigen oefenfacturen tot {max} zonder handtekening.", pl_off: "Zet uit",
    neg_p: "Twee AI-agenten onderhandelen over korting voor snel betalen, binnen grenzen die de code bewaakt. Met een verzonnen leverancier, op een eigen pagina.", neg_b: "Proberen", beta: "Bèta",
    f_n: "Wij krijgen", f_n2: "facturen", f_h: "Zet eerst Face ID aan.", f_t: "Ze kosten ons", f_h2: "uur",
    co_ph: "Jouw bedrijf",
    e_429: "Dat zijn veel oefenfacturen voor één uur. Wacht even en probeer het opnieuw.", e_403: "Met jouw rol mag dit niet. Vraag het de eigenaar van je bedrijf.", e_stop: "Alle betalingen staan stil in je bedrijf. Zet ze eerst bovenaan de pagina weer aan.", 
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/**
 * What a person did so far, from what the company's records hold: the passkey, an invoice of their own, a trap Purser found.
 * Plain JavaScript in one string, as ./sessionWarn.ts does it: a function's own source is rewritten by each bundler, and
 * then the page served is never the page whose fingerprint is published (docs/evidence/approval-page.json).
 */
export const STEPS_DONE_JS = String.raw`(x)=>({face:!!x.face,own:x.items.some((i)=>i.own),trick:x.items.some((i)=>i.trap)})`;

/** The words the first script needs too: what the window that makes a passkey says, the way back to the first steps, a company without a name. */
const FIRST = (k: string): boolean => k.startsWith("pk_") || k === "line_b" || k === "co_ph";

export const WELCOME_JS = String.raw`
${/* --- Welcome: the first steps, Claude at work and the time saved (./consoleWelcome.ts) --------------------------------- */""}
const WL_W=` + json(someWords(WELCOME_WORDS, (k) => !FIRST(k))) + String.raw`;
const WLP_W=` + json(someWords(WELCOME_WORDS, FIRST)) + String.raw`;
${/** What the window that makes a passkey says, and the way back to the first steps at the end of a session: it stands in the first script; the page's other words come with the page. */""}
const wlp=(k)=>WLP_W[NL?'nl':'en'][k];
const wlw=(k,v)=>{let s=WL_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const stepsDone=` + STEPS_DONE_JS + String.raw`;
const WL_STEPS=['face','own','trick'],WL_MAX=50000,WL_CALM=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
const inSandbox=(m)=>!!(m&&m.sandbox&&m.sandbox.on);
${/* What a person looked at and took, in this browser only: nothing is decided by it. */""}
const wlKey=()=>'purser.cloud.steps.'+(S&&S.slug||'');
const wlMarks=()=>{try{const v=JSON.parse(localStorage.getItem(wlKey())||'{}');return v&&typeof v==='object'?v:{}}catch(e){return {}}};
const wlMark=(k)=>{try{localStorage.setItem(wlKey(),JSON.stringify(Object.assign(wlMarks(),{[k]:true})))}catch(e){}};
${/** Minutes as hours: "2 h 20 min", "26 h". */""}
const hm=(min)=>{const m=Math.max(0,Math.round(min)),h=Math.floor(m/60),u=NL?' u':' h';return m%60===0&&h?h+u:h?h+u+' '+(m%60)+' min':m+' min'};
const wlSoft=(p)=>api(p).catch((e)=>{if(e instanceof Expired)throw e;return null});
${/* Small: one Purser made itself, up to the practice limit, that no check sends to a person. Everything else that can be paid waits for a signature. */""}
const wlSize=(i)=>!!i.practice&&i.currency==='EUR'&&!isCn(i)&&!checkAsks(i)&&toCents(i.total)<=WL_MAX;
const wlSmall=(i)=>i.status==='ready'&&wlSize(i);
const wlBig=(i)=>['ready','waiting_cfo'].includes(i.status)&&!isCn(i)&&!wlSmall(i);
const wlHeld=(i)=>['needs_review','needs_vendor','blocked'].includes(i.status)&&!ownPay(i)&&!newSup(i)&&!cnIn(i);
${/* One of the company's own (./consolePaidElsewhere.ts): it has an answer of its own, or a person closed it as paid. */""}
const wlOwn=(i)=>!i.practice&&(!!ownSays(i)||i.status==='paid_elsewhere'||i.id===wlMarks().own_id);
${/* A trap Purser found: a check stopped it. Read from the findings alone, since the engine calls an invoice of its own making "practice" only when nothing was wrong with it.
   A bill of the company's own to a real account is no trap; its own PDF with hidden text is one ("Hide text for the AI"). */""}
const wlTrap=(i)=>{const F=(i.findings||[]).filter(Boolean),has=(k)=>F.some((f)=>f.code===k);return !has('sandbox_real_iban')&&(!wlOwn(i)||has('hidden_text'))&&F.some((f)=>f.code!=='new_supplier'&&!['info','warn'].includes(f.level))},wlDone=(items)=>stepsDone({face:S.via!=='starter',items:items.map((i)=>({own:wlOwn(i),trap:wlTrap(i)}))});
${/* The next thing to try; null once one of the two was tried: then nobody is sent back. */""}
const wlNext=(d)=>d.own||d.trick?null:WL_STEPS.find((k)=>!d[k])||null;
${/* What went wrong, in the page's words where the server's are for a maker. */""}
const wlSays=(e)=>{const m=String(e&&e.message||'');return /stopped_by_person|payments are stopped/.test(m)?wlw('e_stop'):e&&e.status===429&&/an hour/.test(m)?wlw('e_429'):e&&e.status===403&&e.code!=='passkey_required'?wlw('e_403'):m};

${/* A key that opens the company (POST /v1/auth/starter): the first minute (./consoleOpening.ts), the Welcome page under it. */""}
let seenBefore=null;
async function lookAround(k,info){
  const r=await api('/v1/auth/starter',{method:'POST',token:k,body:{terms:CFG.terms,privacy_notice:CFG.privacyNotice}});
  await api('/v1/company',{method:'POST',token:k,body:{language:L.lang}}).catch(()=>{});
  siKeep=null;dropPage();S={token:r.session,exp:Date.now()+r.expires_in*1000-5000,slug:r.tenant,via:'starter'};save(S);ME=null;
  try{localStorage.setItem('purser.cloud.slug',S.slug)}catch(e){}
  ${/* Opened before, and not in this browser: said once on the first page. */""}
  seenBefore=r.opened_before&&!wlMarks().opened?r.opened_before:null;
  if(!wlMarks().opened)pwOpening();go('#/welcome')}

${/* The passkey, the first time something needs it: one window, the privacy notice, one button. Answers when it exists. */""}
let wlPk=null;
function firstPasskey(){if(wlPk)return wlPk;
  return wlPk=new Promise((done,no)=>{
    const how={phone:false},status=el('div','');status.setAttribute('role','status');let made=false;
    const b=btn(wlp('pk_b'),'primary big','scan-face');b.id='pk-first';const x=btn('','ghost','x');x.setAttribute('aria-label',wlp('pk_x'));const not=btn(wlp('pk_no'));
    if(!hasPasskeys())b.disabled=true;const other=otherBrowser();if(other)status.append(other);
    const d=el('dialog','pkdlg',[x,el('span','pk-ic',ic('scan-face')),el('h2','',wlp('pk_h')),el('p','',wlp('pk_p')),el('p','',wlp('pk_two')),consentBox(b),status,el('div','pk-b',[b,not])]);d.setAttribute('aria-label',wlp('pk_h'));
    x.onclick=not.onclick=()=>d.close();
    d.onclose=()=>{d.remove();wlPk=null;if(!made)no(new Error(wlp('pk_stop')))};
    b.onclick=async()=>{b.disabled=true;status.replaceChildren(note(t('cs.follow_device')));
      try{const m=await me(),e=await api('/v1/users/'+encodeURIComponent(m.user.id)+'/enrolment',{method:'POST',stepped:true});
        const r=await (api.swap=enrolPasskey({slug:S.slug,name:(m.user.display_name||t('cs.owner'))+' · '+S.slug,enrolment_id:e.enrolment_id,token:e.token,first:e.first,phone:how.phone,kept:how,session:true}));
        S={token:r.session,exp:Date.now()+r.expires_in*1000-5000,slug:S.slug};save(S);ME=null;made=true;${/* It may sign payments too (./firstKey.ts): a page that was open no longer asks for a key. */""}engineStale();${/* The language they read this in is theirs from now on, on their next device too. */""}await api('/v1/me/language',{method:'POST',body:{language:L.lang}}).catch(()=>{});await me().catch(()=>{});done();d.close()}
      catch(e){b.disabled=false;if(e instanceof Expired){d.close();return}status.replaceChildren(...passkeyFail(e,b,how));not.scrollIntoView({block:'nearest'})}};
    document.body.append(d);d.showModal()})}

${/* Looking around with the pilot key alone: the passkey now, before a page says that something is on its way. Everybody else has one. */""}
const wlKeyed=async()=>{if(S.via==='starter')await stepUp()};

${/* Claude at work: the tokens so far, a bar for each of the newest calls, and what they were for. set() draws it again. */""}
function claudeWork(){
  const box=el('section','card wl-c'),big=el('b','wl-big num','0'),st=el('span','wl-on'),bars=el('div','wl-bars'),rows=el('dl','wl-dl'),said=el('p','');let shown=0,frame=0;box.id='claude-work';
  const logo=typeof CLAUDE_LOGO!=='undefined'?(()=>{const i=el('img','');i.src=CLAUDE_LOGO.uri;i.alt='';return el('span','wl-logo',i)})():null;
  const unit=el('span','',wlw('c_unit')),top=el('p','wl-top',[big,' ',unit]);bars.setAttribute('role','img');
  box.append(el('div','wl-h',[logo,el('h2','',wlw('c_h')),st]),top,bars,rows,said);
  const fmt=(n)=>new Intl.NumberFormat(NL?'nl-NL':'en-GB').format(Math.round(n));
  const count=(to)=>{cancelAnimationFrame(frame);const from=shown,t0=performance.now();shown=to;if(WL_CALM()||from===to||document.hidden){big.textContent=fmt(to);return}
    const step=(now)=>{const k=Math.min(1,(now-t0)/900),e=1-Math.pow(1-k,3);big.textContent=fmt(from+(to-from)*e);if(k<1)frame=requestAnimationFrame(step)};frame=requestAnimationFrame(step)};
  return {el:box,set(c,had){box.hidden=!c;if(!c)return;const n=c.calls||0;const miss=!!c.on&&!n&&had;st.textContent=miss?'':wlw(c.on?'c_on':'c_off');st.classList.toggle('on',!!c.on&&!miss);
    top.hidden=bars.hidden=rows.hidden=!n;said.hidden=!!n&&!(c.reads&&c.on);said.textContent=!n?wlw(!c.on?'c_offp':had?'c_miss':'c_none'):c.reads?wlw('c_left',{n:c.reads.left,b:c.reads.limit}):'';
    if(!n)return;unit.textContent=wlw(c.partial?'c_unit_part':'c_unit');count(c.tokens);
    const rs=[...c.recent].reverse(),top1=Math.max(1,...rs.map((r)=>r.tokens)),what=(r)=>wlw(r.what==='read'?'c_read':'c_decide');
    bars.setAttribute('aria-label',wlw('c_desc',{n:rs.length,list:rs.map((r)=>what(r)+' '+fmt(r.tokens)).join('; ')}));
    bars.replaceChildren(...rs.map((r)=>{const i=el('i',r.what==='read'?'k1':'k2');i.style.height=Math.max(4,r.tokens/top1*100).toFixed(1)+'%';const s=el('span','',i);s.title=wlw('c_tip',{what:what(r),n:fmt(r.tokens),s:(r.ms/1000).toFixed(1)});return s}));
    rows.replaceChildren(...[['read','k1'],['decide','k2']].filter(([k])=>c[k].calls).flatMap(([k,cls])=>[el('dt',cls,wlw('c_'+k)),el('dd','num',fmt(c[k].tokens))]))}}}

${/* From ten hours on, whole hours, always rounded down; the bar under it is what is left, so the three figures add up. */""}
const wlHours=(m)=>m>=600?Math.floor(m/60)*60:Math.floor(m);
${/* The month before and after, and the statement. T: GET /v1/sandbox/time. */""}
function timeCard(T){const box=el('section','card wl-c'),s=T&&T.savings;box.id='time-saved';box.append(el('div','wl-h',[el('h2','',wlw('t_h'))]));
  if(!T||!T.told){const a=el('a','btn',wlw('t_askb'));a.href='#/report';box.append(el('p','',wlw('t_ask')),a);return box}
  if(!s||!s.month||!(s.seen.alone+s.seen.signed)){box.append(el('p','wl-top',el('b','wl-big',wlw('t_none_h'))),el('p','',wlw(s&&s.basis==='practice'&&s.rows.length?'t_practice':'t_none')),...(s&&s.rows.length?[wlPdf('')]:[]));return box}
  const sv=wlHours(s.month.saved_minutes),n=s.seen.alone+s.seen.signed+s.seen.unsaid+s.seen.failed+s.seen.held+s.seen.checked,top=Math.max(1,s.month.before_minutes);
  const row=(k,v,cls)=>{const i=el('i',cls);i.style.width=Math.max(1,v/top*100).toFixed(1)+'%';return el('div','wl-r',[el('span','',wlw(k)),el('b','num',hm(v)),el('span','wl-t',i)])};
  box.append(el('p','wl-top',[el('b','wl-big num',hm(sv)),' ',el('span','',wlw('t_big'))]),row('t_now',s.month.before_minutes,'k0'),row('t_with',s.month.before_minutes-sv,'k1'),el('p','',s.partial?wlw('t_part',{n:new Intl.NumberFormat(NL?'nl-NL':'en-GB').format(s.seen.total)}):wlw('t_basis',{n})),wlPdf(''));
  return box}
function wlPdf(cls){const b=btn(wlw(cls?'s_saved_b':'t_pdf'),cls,'download');b.onclick=async()=>{b.disabled=true;try{await download('/v1/sandbox/time.pdf?lang='+L.lang,'purser-hours-saved.pdf')}catch(e){if(!(e instanceof Expired))b.after(note(e.message,'bad'))}finally{b.disabled=false}};return b}
${/** The way on Home back to the first steps, until they are done: null then. n: how far; next: the step that comes. */""}
const welcomeLine=(items)=>wlNext(wlDone(items))?wlw('line_h'):null;
${/** From an invoice's page back to the steps, while they go on. */""}
const wlOn=()=>{const k=wlMarks();return inSandbox(ME)&&k.on&&!k.all};
const wlBack=()=>{const a=el('a','back wl-back',[ic('arrow-left'),' '+wlp('line_b')]);a.href='#/welcome';return a};

${/** Settings, Beta: the negotiation agent on its own page of the demo (cloud/src/try/negotiatePage.ts). Nothing of this company goes there. */""}
function betaCard(){const a=outLink(wlw('neg_b'),'/try/negotiate');a.className='btn';return settingsCard([settingsRow(el('span','',[NL?'Onderhandelagent ':'Negotiation agent ',el('span','wl-beta',wlw('beta'))]),wlw('neg_p'),a)])}

${/** The Sandbox page: whether Purser may pay its own small practice invoices by itself, with the switch. Null where it cannot be read, or this person may not switch it. */""}
async function practiceRow(){const s=await engineStatus().catch((e)=>{if(e instanceof Expired)throw e;return null});if(!s)return null;const l=s.practice_limit,may=S.via==='starter'||!!(ME&&ME.approves)||((ME&&ME.scopes)||[]).includes('approve');if(!l&&!may)return null;
  const b=btn(wlw(l?'pl_off':'pl_on'),'',l?'':'scan-face'),said=el('div','');said.setAttribute('role','status');const c=el('section','card rows',[el('div','row-s',[el('div','',[el('b','',wlw('pl_h')),el('span','m',wlw(l?'pl_p':'pl_q',{max:l?ma(l.currency,l.amount):mc('EUR',WL_MAX)})),said]),b])]);c.id='practice-limit';
  b.onclick=async()=>{b.disabled=true;try{await api('/v1/sandbox/practice-limit',{method:'POST',body:l?{on:false}:{}});engineStale();const n=await practiceRow();if(n)c.replaceWith(n);else c.remove()}catch(e){b.disabled=false;if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}};return c}

const wlFraud=(i)=>(i.findings||[]).some((f)=>/bank_details_changed|possible_fraud|bank_change_language/.test(f.code));
const wlFirm=(n)=>n?String(n):wlp('co_ph');
${/** The two questions of the time, as sentences one fills in: here, in the report and at the end of a pilot. */""}
function wlTwo(T){
  const field=(id,v,label)=>{const x=el('input','field');x.id=id;x.type='text';x.autocomplete='off';x.inputMode='decimal';x.maxLength=6;x.setAttribute('aria-label',label);if(v)x.value=String(v);return x};
  const per=(label,v)=>{const x=el('select','field',[['week','q_week'],['month','q_month']].map(([k,w])=>{const o=el('option','',wlw(w));o.value=k;return o}));x.value=v||'month';x.setAttribute('aria-label',label);return x};
  const n=field('wl-n',T&&T.invoices,wlw('q_n')),h=field('wl-h',T&&T.hours,wlw('q_h')),np=per(wlw('q_n'),T&&T.invoices_per),hp=per(wlw('q_h'),T&&T.hours_per),${/* "1.000" is a thousand, "2,5" two and a half. */""}num=(x)=>{const v=x.value.trim();return Number(/^[1-9]\d{0,2}([.,]\d{3})+$/.test(v)?v.replace(/[.,]/g,''):v.replace(',','.'))},nOk=()=>num(n)>=1&&Number.isInteger(num(n));
  return {rows:[el('p','',[wlw('f_n'),' ',n,' '+wlw('f_n2')+' ',np]),el('p','',[wlw('f_t'),' ',h,' '+wlw('f_h2')+' ',hp])],ok:()=>nOk()&&num(h)>0,first:()=>nOk()?h:n,
    send:()=>api('/v1/sandbox/time',{method:'POST',body:{invoices:num(n),invoices_per:np.value,hours:num(h),hours_per:hp.value}})}}
${/**
 * #/welcome, where a pilot starts. Nothing comes in and nothing is read by itself: one thing at a time, and the person does it.
 *   1  Face ID, one large button. "Later" is as good an answer: then it says so on the next screen, and the first thing that needs it asks.
 *   2  what one can do here: test an invoice, try to fool Purser, or look around. What was done has its tick; the next one moves.
 */""}
async function welcomeView(){
  const live=running(),m=await me();if(!live())return;if(!inSandbox(m))return go('#/overview');
  title(wlw('line_h'));wlMark('on');
  ${/* Shown once: to somebody who came in with the pilot key alone, and has not seen it in this browser. */""}
  if(!PO&&S.via==='starter'&&!wlMarks().opened)pwOpening();
  const box=el('div','sg-page wg'),said=el('div','wg-say');box.dataset.bare='1';said.setAttribute('role','status');let D=null,later=!!wlMarks().later;
  const put=(kids,move)=>{const h=kids.find((x)=>x&&x.tagName==='H1');box.replaceChildren(...[seenBefore?el('div','wl-seen',note(huw('o_seen',{when:stamp(seenBefore)}),'warn')):null,said,...kids].filter(Boolean));if(move&&h){scrollTo(0,0);h.focus({preventScroll:true})}},head=(k)=>{const h=el('h1','',wlw(k));h.tabIndex=-1;return h};
  ${/* The passkey: its own window says what it is for (firstPasskey); this screen only leads to it. */""}
  const face=async(b)=>{b.disabled=true;said.replaceChildren();try{await wlKeyed();if(!live())return;ME=null;await me();if(live()){show(true);said.replaceChildren(note(wlw('f_ok'),'ok'))}}
    catch(e){if(!(e instanceof Expired)&&live()&&e.message!==wlp('pk_stop'))said.replaceChildren(note(e.message,'bad'))}finally{b.disabled=false}};
  const show=(move)=>{
    if(S.via==='starter'&&!later){const b=sgGo(wlw('f_b'),()=>face(b),'wl-face','scan-face');box.dataset.at='face';
      return put([el('div','wg-ring',[el('i'),el('i'),ic('scan-face')]),head('f_h'),el('p','',wlw('f_p')),el('div','wg-go',b),sgAside(wlw('f_no'),()=>{later=true;wlMark('later');show(true)},'wl-later')],move)}
    box.dataset.at='do';const d=wlDone((D&&D.items)||[]),next=['own','trick'].find((k)=>!d[k]),card=(k,icon,to)=>{const a=el('a','wg-c'+(d[k]?' done':'')+(k===next||!next&&k==='look'?' now':''),[el('span','wg-i',ic(d[k]?'check':icon)),el('b','',[wlw('d_'+k),d[k]?el('span','vh',', '+huw('l_done')):null]),el('span','wg-p',wlw('d_'+k+'_p')),el('span','wg-a',ic('arrow-right'))]);a.href=to;a.id='wl-'+k;return a};
    const off=S.via==='starter'?el('div','wg-off',[el('span','',[ic('scan-face'),wlw('f_off')]),btn(wlw('f_on'))]):null;if(off){const b=off.lastChild;b.id='wl-face';b.onclick=()=>face(b)}
    put([head(d.own||d.trick?'d_h2':'d_h'),el('p','',wlw('d_p')),off,el('nav','wg-do',[card('own','file-text','#/own'),card('trick','triangle-alert','#/fool'),card('look','search','#/overview')]),
      el('div','wg-q',[sgAside(wlw('d_say'),()=>openFb('idea'),'wl-say'),d.own||d.trick?sgAside(huw('en_b'),seenEnough,'wl-enough'):null])],move);
    box.querySelector('nav').setAttribute('aria-label',wlw('d_h'))};
  view().replaceChildren(box);show();
  ${/* The ticks come behind the page: it never waits for them. */""}
  const ev=await wlSoft('/v1/engine/invoices');if(!live()||!ev)return;D={items:ev.items||[]};if(!wlNext(wlDone(D.items)))wlMark('all');if(box.dataset.at!=='do'||!D.items.length)return;
  ${/* Drawn again with the ticks; whoever stood on one of these with the keyboard still stands there. */""}
  const a=document.activeElement,on=box.contains(a);show();if(on)((a.id&&document.getElementById(a.id))||box.querySelector('h1')).focus({preventScroll:true})}
`;

export const WELCOME_CSS = `
${/* --- The passkey's window -------------------------------------------------------------------------------------------------- */""}
dialog.pkdlg { width: min(440px, calc(100vw - 32px)); margin: auto; padding: 28px; } dialog.pkdlg[open] { display: grid; gap: 14px; animation: wl-up .3s cubic-bezier(.2, .7, .2, 1) both; } .pkdlg > .btn.ghost { position: absolute; top: 12px; right: 12px; left: auto; width: auto; } .pkdlg label.consent { display: flex; align-items: flex-start; gap: 10px; font-size: 16px; font-weight: 400; line-height: 1.5; } .pkdlg .consent input { flex: none; margin: 3px 0 0; } .pkdlg h2 { margin: 0; font-size: 24px; letter-spacing: -.02em; } .pkdlg p { margin: 0; font-size: 16px; }
.oth { display: grid; gap: 10px; margin: 16px 0 0; padding: 12px 14px; border: 2px solid var(--border); border-radius: 12px; font-size: 16px; }
.pk-ic { display: grid; place-items: center; width: 52px; height: 52px; border-radius: 12px; background: var(--sunken); color: var(--accent); } .pk-ic svg { display: block; width: 26px; height: 26px; } .pk-b { display: grid; gap: 10px; } :root body dialog.pkdlg .pk-b .btn { white-space: normal; width: 100%; min-height: 50px; justify-content: center; font-size: 16px; } .pkdlg .consent { margin: 4px 0; }
${/* --- The first steps: on the stage (./consoleStage.ts); under it, for who wants it, everything else ------------------------------ */""}
@keyframes wl-up { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } } .wg > .wl-seen { padding: 0 0 18px; text-align: left; } @media (max-width: 760px) { .wl-seen ~ .wg-ring { width: 76px; margin-bottom: 18px; } .wl-seen ~ .wg-ring > .ic svg { width: 40px; height: 40px; } } .signed-in #view .sg-in > p.wl-fine { font-size: 17px; margin-top: 16px; max-width: 48ch; } .wl-fine b { overflow-wrap: anywhere; }
.sg .drop.eng { margin: 26px 0 0; padding: 18px 20px; max-width: 520px; display: flex; align-items: center; gap: 16px; border: 2px dashed var(--track) !important; border-radius: 16px; } .signed-in #view .sg .drop .sub { font-size: 17px; line-height: 1.4; color: var(--text); } .sg .drop.over { border-color: var(--accent) !important; }
.wl-w { display: flex; align-items: center; gap: 10px; margin: 0; font-size: 17px; } .wl-dot { display: inline-block; flex: none; width: 9px; height: 9px; border-radius: 50%; background: var(--accent); animation: wl-beat 1s ease-in-out infinite alternate; } @keyframes wl-beat { from { opacity: .25; transform: scale(.7); } to { opacity: 1; transform: none; } }
${/* The two questions, as a sentence one fills in. */""}
.wl-q { margin-top: 30px; } .signed-in #view .wl-q > p { margin: 0 0 12px; font-size: clamp(20px, 1.7cqi, 28px); line-height: 1.5; font-weight: 600; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; } .signed-in #view .wl-q .field { width: auto; min-width: 0; height: 50px; padding: 0 4px; border: 0 !important; border-bottom: 3px solid var(--track) !important; border-radius: 0; background: none; color: var(--accent); font: 680 clamp(20px, 1.7cqi, 28px)/1.2 var(--face); box-shadow: none !important; } .signed-in #view .wl-q .field:focus-visible { border-bottom-color: var(--accent) !important; }
.signed-in #view .wl-q :is(#wl-n, #wl-h) { width: 84px; text-align: center; } .wl-q select option { background: var(--surface); color: var(--text); }
${/* The end of a pilot (./consoleClosing.ts) still stands in two columns of its own. */""}
.wl-hero { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: clamp(40px, 7vw, 110px); align-items: center; } .signed-in #view .wl-now h1 { margin: 0; font-size: clamp(36px, 4.4vw, 60px); line-height: 1.05; font-stretch: 112%; letter-spacing: -.04em; text-wrap: balance; overflow-wrap: anywhere; outline: none !important; } .signed-in #view .wl-lead { margin: 20px 0 0; font-size: 20px; line-height: 1.5; max-width: 40ch; } .wl-now .row2 { margin: 30px 0 0; } .signed-in #view .wl-now .row2 .btn { min-height: 56px; padding: 0 24px; font-size: 18px; border-radius: 14px; } .wl-said:empty { display: none; } .wl-said { margin-top: 18px; }
${/* Where a pilot starts (welcomeView): one screen for Face ID, one with what there is to do. What moves is moved by the compositor alone. */""}
.w-bare #foot { display: none; } .wg { box-sizing: border-box; min-height: calc(100dvh - var(--top) - 110px); padding: clamp(28px, 7vh, 88px) var(--pad) 32px; display: grid; align-content: center; justify-items: start; } .wg[data-at="face"] { justify-items: center; text-align: center; }
.signed-in #view .wg > h1 { margin: 0; font-size: clamp(34px, 5.2cqi, 72px); line-height: 1.04; font-weight: 730; font-stretch: 112%; letter-spacing: -.045em; text-wrap: balance; } .wg > h1:focus { outline: none; } .signed-in #view .wg > p { margin: 16px 0 0; max-width: 34ch; font-size: clamp(18px, 1.7cqi, 24px); line-height: 1.45; color: var(--muted); text-wrap: pretty; }
.wg-ring { position: relative; width: clamp(128px, 20vh, 190px); aspect-ratio: 1; margin: 0 0 clamp(26px, 5vh, 46px); display: grid; place-items: center; border-radius: 50%; background: var(--accent); color: var(--on-accent, #fff); } .wg-ring > .ic svg { display: block; width: clamp(64px, 10vh, 94px); height: clamp(64px, 10vh, 94px); stroke-width: 1.6; } .wg-ring > i { position: absolute; inset: 0; border-radius: 50%; border: 3px solid var(--accent); animation: wg-ring 2.6s cubic-bezier(.2, .6, .3, 1) infinite; } .wg-ring > i + i { animation-delay: 1.3s; } @keyframes wg-ring { from { opacity: .7; transform: scale(1); } to { opacity: 0; transform: scale(1.55); } }
.wg-go { width: min(420px, 100%); margin: clamp(28px, 5vh, 44px) 0 6px; animation: wg-nod 2.6s 1.2s ease-in-out infinite; } .signed-in #view .wg-go > .sg-go { width: 100%; justify-content: center; } @keyframes wg-nod { 0%, 24%, 100% { transform: none; } 8% { transform: scale(1.035); } 16% { transform: scale(.995); } }
.wg-off { display: flex; align-items: center; justify-content: space-between; gap: 18px; width: min(560px, 100%); box-sizing: border-box; margin: 26px 0 0; padding: 12px 12px 12px 18px; border: 2px solid var(--border); border-radius: 14px; font-size: 18px; font-weight: 600; } .wg-off > span { display: inline-flex; align-items: center; gap: 12px; } .wg-off .ic svg { display: block; width: 24px; height: 24px; } :root body.signed-in #view .wg-off > .btn { min-height: 44px; font-size: 17px; }
.wg-do { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; width: 100%; margin: clamp(28px, 5vh, 52px) 0 0; } .signed-in #view a.wg-c { position: relative; box-sizing: border-box; min-height: 250px; padding: 26px; display: grid; grid-template: auto 1fr auto / minmax(0, 1fr) auto; gap: 8px 12px; border: 2px solid var(--border); border-radius: 20px; background: var(--surface); color: var(--text); text-decoration: none; transition: transform .18s; }
.wg-c:hover { transform: translateY(-3px); } .wg-c:active { transform: scale(.985); } .wg-i { grid-column: 1; grid-row: 1; align-self: start; display: grid; place-items: center; width: 58px; height: 58px; border-radius: 16px; background: var(--sunken); color: var(--accent); } .wg-i svg { display: block; width: 30px; height: 30px; } .wg-c > b { grid-column: 1 / -1; grid-row: 2; align-self: end; font-size: clamp(22px, 2cqi, 30px); line-height: 1.12; font-weight: 700; letter-spacing: -.03em; } .wg-p { grid-column: 1 / -1; grid-row: 3; font-size: 17px; line-height: 1.4; color: var(--muted); } .wg-a { grid-column: 2; grid-row: 1; } .wg-a svg { display: block; width: 28px; height: 28px; }
.signed-in #view a.wg-c.now { background: var(--text); border-color: var(--text); color: var(--bg); } .wg-c.now .wg-p { color: inherit; opacity: .82; } .wg-c.now .wg-i { background: var(--bg); color: var(--text); } .wg-c.now .wg-a { animation: wg-go 1.5s ease-in-out infinite; } @keyframes wg-go { 50% { transform: translateX(8px); } } .wg-c.done .wg-i { background: var(--accent); color: var(--on-accent, #fff); }
.wg-q { display: flex; flex-wrap: wrap; gap: 6px 28px; margin: 24px 0 0; } .wg-say:not(:empty) { margin: 0 0 22px; } .signed-in :is(.wg, .fo, .pkdlg) :is(.note-ok, .note-bad, .note-info, .note-warn) { font-size: 16px; }
@container (max-width: 760px) { .wg-do { grid-template-columns: minmax(0, 1fr); gap: 12px; } .signed-in #view a.wg-c { min-height: 96px; padding: 16px; grid-template: auto auto / auto minmax(0, 1fr) auto; gap: 2px 16px; align-content: center; } .wg-i { grid-row: 1 / 3; align-self: center; width: 54px; height: 54px; } .wg-c > b { grid-column: 2; grid-row: 1; font-size: 21px; } .wg-p { grid-column: 2; grid-row: 2; font-size: 16px; } .wg-a { grid-column: 3; grid-row: 1 / 3; align-self: center; } }
${/* A small phone with the browser's bars in view: the button before the ring. */""}
@media (max-height: 600px) { .wg-ring { width: 64px; margin-bottom: 14px; } .wg-ring > .ic svg { width: 34px; height: 34px; } .signed-in #view .wg > h1 { font-size: 30px; } .wg-go { margin-top: 18px; } .wl-seen ~ .wg-ring { display: none; } .wg > .wl-seen { margin-top: -10px; padding-bottom: 10px; } .signed-in #view .wg > .wl-seen ~ h1 { font-size: 26px; } .signed-in #view .wg > .wl-seen ~ p { margin-top: 8px; font-size: 17px; } .wl-seen ~ .wg-go { margin-top: 10px; } }
@media (max-width: 760px) { .wg { min-height: calc(100dvh - var(--top) - 116px - env(safe-area-inset-bottom)); padding: 24px 20px 28px; } .wg-off { margin-top: 18px; } .wg-do { margin-top: 24px; } .wg-q { margin-top: 18px; } }
${/* The invoice's own page: what holds it and what to do now are the first thing; one wide button to sign. */""}
.ways-h .ic { color: var(--refused); } .signed-in #view .ways .ways-h, .signed-in #view .ways .ways-now, .signed-in #view .pay.next > h2 { font-size: 22px; letter-spacing: -.02em; } .signed-in #view .ways > .ways-why li, .signed-in #view .ways > p.lead, .signed-in #view .pay.next p.lead { font-size: 17px; line-height: 1.5; } .signed-in #view .pay.next > .acts .btn, .signed-in #view .ways > .acts .btn { min-height: 50px; padding: 0 22px; font-size: 17px; border-radius: 11px; } .signed-in #view .pay.next > .acts .btn { width: 100%; justify-content: center; } .signed-in #view .card .btn.sign:not(.signbar .btn) { width: 100%; white-space: normal; min-height: 50px; font-size: 17px; border-radius: 11px; justify-content: center; }
@media (min-width: 981px) { .ways:not(.stack .ways) > .ways-why li:first-child { padding-top: 0; }  .signed-in #view .ways:has(> .ways-why):not(.stack .ways) { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: auto auto 1fr; gap: 0 48px; padding: 28px 30px; } .ways:not(.stack .ways) > .ways-h { grid-area: 1 / 1; } .ways:not(.stack .ways) > .ways-why { grid-area: 2 / 1 / 4 / 2; } .signed-in #view .ways:not(.stack .ways) > .ways-now { grid-area: 1 / 2; margin-top: 0; } .ways:not(.stack .ways):has(> .ways-why) > :is(p.lead, .bill-call-at) { grid-area: 2 / 2; } .ways:not(.stack .ways):has(> .ways-why) > .acts { grid-area: 3 / 2; align-self: start; } .ways:not(.stack .ways) > .ho-form { grid-column: 1 / -1; } }
.signed-in .row:not(.th) > .why { display: grid; gap: 2px; align-content: center; justify-items: start; color: var(--text) !important; } .signed-in .row > .why b { color: var(--accent); }
.signed-in #view a.wl-back { display: inline-flex; align-items: center; gap: 8px; margin: 0 0 14px; font-weight: 600; }
${/* Claude at work, and the time: on Welcome, Home and the Sandbox. */""}
.signed-in #view .wl-c { padding: 20px; display: grid; gap: 14px; align-content: start; } .wl-c[hidden] { display: none !important; } .wl-c > p { margin: 0; font-size: 17px; } .wl-c [hidden] { display: none !important; } .wl-h { display: flex; align-items: center; gap: 10px; } :root .signed-in #view .wl-c .wl-h h2 { margin: 0; flex: 1 1 auto; font-size: 20px; } .wl-logo { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 7px; background: #fff; border: 1px solid var(--border); } .wl-logo img { display: block; width: 18px; height: 18px; object-fit: contain; }
.wl-on { display: inline-flex; align-items: center; gap: 7px; font-size: 16px; color: var(--muted); } .wl-on::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--border); } .wl-on.on::before { background: var(--accent); } .wl-top { display: flex; align-items: baseline; flex-wrap: wrap; gap: 0 8px; } .wl-big { font-size: 32px; line-height: 1.15; font-weight: 700; letter-spacing: -.03em; }
.wl-bars { display: flex; align-items: end; gap: 4px; height: 64px; border-bottom: 1px solid var(--border); } .wl-bars span { flex: 0 1 24px; height: 100%; display: flex; align-items: end; } .wl-bars i { width: 100%; border-radius: 4px 4px 0 0; background: var(--ser1); } .wl-bars i.k2 { background: var(--ser2); } .wl-bars span:hover i { opacity: .75; }
.wl-dl { margin: 0; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 14px; font-size: 16px; } .wl-dl dt::before { content: ""; display: inline-block; width: 11px; height: 11px; margin-right: 9px; border-radius: 3px; background: var(--ser1); vertical-align: -1px; } .wl-dl dt.k2::before { background: var(--ser2); } .wl-dl dd { margin: 0; font-weight: 640; text-align: right; }
.wl-r { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 7px 12px; font-size: 17px; } .wl-t { grid-column: 1 / -1; display: block; height: 12px; border-radius: 4px; background: var(--sunken); overflow: hidden; } .wl-t i { display: block; height: 100%; border-radius: 0 4px 4px 0; background: var(--ser1); } .wl-t i.k0 { background: var(--muted); }
.wl-beta { margin-left: 8px; padding: 2px 8px; border: 1px solid var(--accent); border-radius: 6px; color: var(--accent); font-size: 13px; font-weight: 600; }
#wl-pdf { flex-direction: row-reverse; } @media (max-width: 860px) { .sg .drop.eng { display: none; } .wl-hero { grid-template-columns: minmax(0, 1fr); } .signed-in #view .wl-q :is(#wl-n, #wl-h) { width: 60px; } .wl-hero { gap: 36px; } }
@media (max-width: 640px) { .wl-now .row2 { margin-top: 24px; } .signed-in #view .wl-now .row2 .btn { flex: 1 1 100%; justify-content: center; } }
@media (prefers-reduced-motion: reduce) { .wg-ring > i, .wg-go, .wg-c.now .wg-a, dialog.pkdlg[open], .wl-dot { animation: none; } .wg-ring > i { display: none; } .wl-bars i { transition: none; } }
`;
