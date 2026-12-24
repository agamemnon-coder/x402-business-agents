// The Welcome page of a sandbox company (23 Dec 2026, the owner: "you get sent to a different tab which says welcome with
// a better tutorial than this to guide our pilots"), and what it shares with Home and the Sandbox:
//
//   lookAround()    a pilot key opens the company at once (POST /v1/auth/starter): the pass on the left is stamped and
//                   opens, then this page. No passkey yet: such a session reads and makes practice invoices, nothing else.
//   firstPasskey()  the passkey, made the first time something needs it (./console.ts stepUp), in one window. Then the
//                   thing that was asked goes on.
//   welcomeView()   six steps, each done by what the company's own records say, not by a click: ten practice invoices, the
//                   small ones paid by Purser, one held, a big one signed, what invoices cost today (may be skipped),
//                   the hours saved.
//   claudeWork()    Claude at work: the tokens of each answered call, from the audit log (GET /v1/sandbox/claude).
//   timeCard()      the month before and after, from the two answers (GET /v1/sandbox/time), and the statement as a PDF.
//
// Nothing here decides about money: a payment is asked for by its route, and the engine's rules say what is paid.

import { COMPANY_PASS_DOMAIN } from "./consoleStart.js";

export const WELCOME_WORDS = {
  en: {
    h: "Welcome to Purser", h_n: "Welcome, {name}", all_h: "That is Purser.", all_p: "You saw it read, check, pay and stop. Make more practice invoices, or look at your figures.", all_home: "Go to Home", all_more: "More practice invoices",
    n: "{a} of {b} done", line_h: "Your first steps", line_b: "To your first steps", back: "Back to your first steps",
    s_time: "What do invoices cost you now?", s_time_p: "Two answers, and your report shows the hours Purser saves you.",
    q_n: "How many invoices do you get?", q_h: "How many hours do they take?", q_week: "a week", q_month: "a month", q_go: "Show what it saves me", q_keep: "Save my answers", q_skip: "Skip this", q_ask: "See what it saves me", q_bad: "Fill in both numbers.", q_change: "Change the answers",
    s_get: "Let ten invoices come in", s_get_p: "Claude reads each one and Purser's own code checks it. A few have a trap in them.", s_get_np: "Purser reads each one and checks it. A few have a trap in them.", s_get_b: "Bring in ten invoices", s_get_w: "Reading and checking",
    s_small: "Let Purser pay the small ones", s_small_p: "{n} invoices of at most {max}. Switch it on once with your passkey. After that nobody has to touch them.", s_small_b: "Switch on and pay {n}", s_small_b1: "Switch on and pay it",
    s_held: "Purser stopped this one", s_held_p: "{why}. Nothing is paid while it is stopped.", s_held_b: "See what to do",
    s_sign: "This one waits for you", s_sign_p: "It is above {max}, so it waits for your signature. You sign this exact amount to this exact account.", s_sign_b: "Open and sign",
    s_saved: "See what it saves you", s_saved_p: "Your statement has every invoice on it.", s_saved_b: "Download the statement", s_saved_t: "Follow a payment",
    c_h: "Claude at work", c_on: "On", c_off: "Off", c_unit: "tokens", c_none: "Claude has read nothing here yet.", c_miss: "Claude could not be reached. Purser's own reader read these.", c_offp: "Claude is off here. Purser's own reader does the reading.", c_read: "Reading invoices", c_decide: "Deciding what to do", c_left: "{n} of {b} Claude reads left", c_cost: "Costs us {amt} so far", c_tip: "{what}: {n} tokens in {s} s", c_desc: "Tokens of the last {n} calls, oldest first: {list}.",
    t_h: "Your time on invoices", t_ask: "Answer two questions and see what Purser saves.", t_askb: "Go to the two questions", t_none: "Counted from your first payment.", t_none_h: "Not counted yet", t_big: "saved a month", t_now: "Now", t_with: "With Purser", t_a: "a month", t_basis1: "Counted from one invoice.", t_basis: "Counted from {n} invoices.", t_pdf: "Statement (PDF)",
    pk_h: "Make your passkey", pk_p: "This is how you sign from now on. Your face or finger stays on your device.", pk_two: "Your device asks twice: once to make it, once to try it.", pk_b: "Make my passkey", pk_no: "Not now", pk_stop: "Nothing changed. Purser needs your passkey for this.", pk_x: "Close",
    pl_h: "Small practice invoices", pl_p: "Purser pays the ones it made up to {max} without a signature.", pl_off: "Switch off",
    neg_p: "Two AI agents bargain over an early-payment discount, inside limits the code holds. A made-up supplier, on its own page.", neg_b: "Try it", beta: "Beta",
    core: "Purser reads your invoices and pays the small ones. The big ones wait for your Face ID. What looks wrong, it stops.", f_n: "We get", f_n2: "invoices", f_h: "They take us", f_h2: "hours",
    s_small_p1: "One invoice of at most {max}. Switch it on once with your passkey. After that nobody has to touch them.", s_sign_p2: "Purser does not pay this one alone. You sign this exact amount to this exact account.", s_saved_h: "That saves you {h} a month", pl_co: "Test money", pl_n: "{a} of {b}", pl_read: "read and checked",
    pl_small: "Small invoices", pl_pays: "Purser pays", pl_stop: "Stopped", pl_sign: "Your Face ID signs", pl_saved: "Saved", pl_month: "a month",
    pl_paid: "paid", l_pays: "Purser pays", l_pays_p: "Practice invoices up to {max}. Nobody has to touch them.", l_pays_own: "Invoices up to {max}, your company's own limit. Nobody has to touch them.", s_small_o: "{n} invoices within your company's own limit of {max}. Purser can pay them without a signature.", s_small_o1: "One invoice within your company's own limit of {max}. Purser can pay it without a signature.", s_small_ob: "Pay {n}", s_small_ob1: "Pay it", s_small_no: "Your company decided about its own limit before, so this switch changes nothing. Every payment asks for a signature.", l_pays_off: "Nothing yet. Switch it on, and Purser pays practice invoices up to {max}.", l_sign: "You sign", l_sign_p: "Everything else. Only your Face ID can approve it.", l_sign_off: "Every payment, for now. Only your Face ID can approve it.", l_stop: "Purser stops",
    l_stop_p: "Something is wrong. Look at it first.", l_all: "See all {n}", r_paying: "Paying", r_paid: "Paid", r_sign: "Waits for your Face ID",
    r_way: "On its way", r_signed: "Signed and paid",
  },
  nl: {
    h: "Welkom bij Purser", h_n: "Welkom, {name}", all_h: "Dat is Purser.", all_p: "Je zag het lezen, controleren, betalen en tegenhouden. Maak meer oefenfacturen of bekijk je cijfers.", all_home: "Naar Home", all_more: "Meer oefenfacturen",
    n: "{a} van {b} klaar", line_h: "Je eerste stappen", line_b: "Naar je eerste stappen", back: "Terug naar je eerste stappen",
    s_time: "Wat kosten facturen je nu?", s_time_p: "Twee antwoorden, en je rapport laat zien hoeveel uur Purser je scheelt.",
    q_n: "Hoeveel facturen krijg je?", q_h: "Hoeveel uur kosten ze?", q_week: "per week", q_month: "per maand", q_go: "Laat zien wat het scheelt", q_keep: "Bewaar mijn antwoorden", q_skip: "Sla dit over", q_ask: "Bekijk wat het scheelt", q_bad: "Vul beide getallen in.", q_change: "Antwoorden wijzigen",
    s_get: "Laat tien facturen binnenkomen", s_get_p: "Claude leest ze en de code van Purser controleert ze. In een paar zit een valstrik.", s_get_np: "Purser leest ze en controleert ze. In een paar zit een valstrik.", s_get_b: "Haal tien facturen op", s_get_w: "Lezen en controleren",
    s_small: "Laat Purser de kleine betalen", s_small_p: "{n} facturen van hoogstens {max}. Zet het één keer aan met je passkey. Daarna hoeft niemand ze aan te raken.", s_small_b: "Aanzetten en {n} betalen", s_small_b1: "Aanzetten en betalen",
    s_held: "Deze hield Purser tegen", s_held_p: "{why}. Er wordt niets betaald zolang hij stilstaat.", s_held_b: "Bekijk wat je moet doen",
    s_sign: "Deze wacht op jou", s_sign_p: "Het bedrag is hoger dan {max}, dus hij wacht op jou. Jij tekent voor precies dit bedrag en precies deze rekening.", s_sign_b: "Openen en tekenen",
    s_saved: "Kijk wat het je bespaart", s_saved_p: "In je overzicht staat elke factuur.", s_saved_b: "Download het overzicht", s_saved_t: "Volg een betaling",
    c_h: "Claude aan het werk", c_on: "Aan", c_off: "Uit", c_unit: "tokens", c_none: "Claude heeft hier nog niets gelezen.", c_miss: "Claude was niet bereikbaar. Purser las deze zelf.", c_offp: "Claude staat hier uit. Purser leest zelf.", c_read: "Facturen lezen", c_decide: "Bepalen wat er moet gebeuren", c_left: "Nog {n} van {b} keer lezen met Claude", c_cost: "Kost ons tot nu toe {amt}", c_tip: "{what}: {n} tokens in {s} s", c_desc: "Tokens van de laatste {n} keer, oudste eerst: {list}.",
    t_h: "Jouw tijd aan facturen", t_ask: "Beantwoord twee vragen en zie wat Purser bespaart.", t_askb: "Naar de twee vragen", t_none: "Telt vanaf je eerste betaling.", t_none_h: "Nog niet geteld", t_big: "bespaard per maand", t_now: "Nu", t_with: "Met Purser", t_a: "per maand", t_basis1: "Geteld over één factuur.", t_basis: "Geteld over {n} facturen.", t_pdf: "Overzicht (PDF)",
    pk_h: "Maak je passkey", pk_p: "Hiermee teken je voortaan. Je gezicht of vinger blijft op je apparaat.", pk_two: "Je apparaat vraagt het twee keer: één keer om hem te maken, één keer om hem te proberen.", pk_b: "Maak mijn passkey", pk_no: "Niet nu", pk_stop: "Er is niets veranderd. Hiervoor heeft Purser je passkey nodig.", pk_x: "Sluiten",
    pl_h: "Kleine oefenfacturen", pl_p: "Purser betaalt zijn eigen oefenfacturen tot {max} zonder handtekening.", pl_off: "Zet uit",
    neg_p: "Twee AI-agenten onderhandelen over korting voor snel betalen, binnen grenzen die de code bewaakt. Met een verzonnen leverancier, op een eigen pagina.", neg_b: "Proberen", beta: "Bèta",
    core: "Purser leest je facturen en betaalt de kleine. De grote wachten op jouw Face ID. Wat niet klopt, houdt het tegen.", f_n: "Wij krijgen", f_n2: "facturen", f_h: "Ze kosten ons", f_h2: "uur",
    s_small_p1: "Eén factuur van hoogstens {max}. Zet het één keer aan met je passkey. Daarna hoeft niemand ze aan te raken.", s_sign_p2: "Deze betaalt Purser niet alleen. Jij tekent voor precies dit bedrag en precies deze rekening.", s_saved_h: "Dat scheelt je {h} per maand", pl_co: "Testgeld", pl_n: "{a} van {b}", pl_read: "gelezen en gecontroleerd",
    pl_small: "Kleine facturen", pl_pays: "Purser betaalt", pl_stop: "Tegengehouden", pl_sign: "Jouw Face ID tekent", pl_saved: "Bespaard", pl_month: "per maand",
    pl_paid: "betaald", l_pays: "Purser betaalt", l_pays_p: "Oefenfacturen tot {max}. Niemand hoeft ze aan te raken.", l_pays_own: "Facturen tot {max}, de eigen limiet van je bedrijf. Niemand hoeft ze aan te raken.", s_small_o: "{n} facturen binnen de eigen limiet van je bedrijf, {max}. Purser kan ze zonder handtekening betalen.", s_small_o1: "Eén factuur binnen de eigen limiet van je bedrijf, {max}. Purser kan hem zonder handtekening betalen.", s_small_ob: "Betaal {n}", s_small_ob1: "Betaal hem", s_small_no: "Je bedrijf heeft eerder zelf over de limiet beslist, dus deze schakelaar verandert niets. Elke betaling vraagt een handtekening.", l_pays_off: "Nog niets. Zet het aan, dan betaalt Purser oefenfacturen tot {max}.", l_sign: "Jij tekent", l_sign_p: "Al het andere. Alleen jouw Face ID keurt het goed.", l_sign_off: "Voorlopig elke betaling. Alleen jouw Face ID keurt het goed.", l_stop: "Purser stopt",
    l_stop_p: "Er klopt iets niet. Kijk er eerst naar.", l_all: "Bekijk alle {n}", r_paying: "Betalen", r_paid: "Betaald", r_sign: "Wacht op jouw Face ID",
    r_way: "Onderweg", r_signed: "Getekend en betaald",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/**
 * Which steps are done, from what the company's records hold; `marks`: what only a person can finish (looked, took the
 * report, skipped the two questions).
 * Plain JavaScript in one string, as ./sessionWarn.ts does it: a function's own source is rewritten by each bundler, and
 * then the page served is never the page whose fingerprint is published (docs/evidence/approval-page.json).
 */
export const STEPS_DONE_JS = String.raw`(x)=>({time:x.told||(x.items.length>0&&!!x.marks.skip),get:x.items.length>0,small:x.items.length>0&&(x.alone>0||!x.items.some((i)=>i.small)),held:x.items.length>0&&(!!x.marks.held||!x.items.some((i)=>i.held)),sign:x.items.length>0&&(x.signed>0||!x.items.some((i)=>i.big)),saved:x.items.length>0&&!!x.marks.saved})`;

export const WELCOME_JS = String.raw`
// --- Welcome: the first steps, Claude at work and the time saved (./consoleWelcome.ts) ---------------------------------
const WL_W=` + json(WELCOME_WORDS) + String.raw`;
const wl=(k,v)=>{let s=WL_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const stepsDone=` + STEPS_DONE_JS + String.raw`;
const WL_STEPS=['get','small','held','sign','time','saved'],WL_MAX=50000,WL_CALM=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
const inSandbox=(m)=>!!(m&&m.sandbox&&m.sandbox.on);
// What a person looked at and took, in this browser only: nothing is decided by it.
const wlKey=()=>'purser.cloud.steps.'+(S&&S.slug||'');
const wlMarks=()=>{try{const v=JSON.parse(localStorage.getItem(wlKey())||'{}');return v&&typeof v==='object'?v:{}}catch(e){return {}}};
const wlMark=(k)=>{try{localStorage.setItem(wlKey(),JSON.stringify(Object.assign(wlMarks(),{[k]:true})))}catch(e){}};
/** Minutes as hours: "2 h 20 min", "26 h". */
const hm=(min)=>{const m=Math.max(0,Math.round(min)),h=Math.floor(m/60),u=NL?' u':' h';return m%60===0&&h?h+u:h?h+u+' '+(m%60)+' min':m+' min'};
const wlSoft=(p)=>api(p).catch((e)=>{if(e instanceof Expired)throw e;return null});
// Small: one Purser made itself, up to the practice limit, that no check sends to a person. Everything else that can be paid waits for a signature.
// A company with a limit of its own: that one counts, as the engine says it for each invoice (alone_limit), never the practice limit.
const wlSize=(i)=>i.alone_limit?i.alone_limit.within&&!isCn(i)&&!checkAsks(i):!!i.practice&&i.currency==='EUR'&&!isCn(i)&&!checkAsks(i)&&toCents(i.total)<=WL_MAX;
const wlSmall=(i)=>i.status==='ready'&&wlSize(i);
const wlBig=(i)=>['ready','waiting_cfo'].includes(i.status)&&!isCn(i)&&!wlSmall(i);
const wlHeld=(i)=>['needs_review','needs_vendor','blocked'].includes(i.status);
const wlDone=(told,items,H)=>stepsDone({told:!!told,items:items.map((i)=>({status:i.status,small:wlSmall(i),big:wlBig(i),held:wlHeld(i)})),alone:H?H.totals.alone:0,signed:H?H.totals.signed:0,marks:wlMarks()});
const wlCount=(d)=>WL_STEPS.filter((k)=>d[k]).length;

// A key that opens the company (POST /v1/auth/starter): the pass is stamped and opens, then the Welcome page.
async function lookAround(k,info,pass,box){
  const r=await api('/v1/auth/starter',{method:'POST',token:k,body:{}});
  await api('/v1/company',{method:'POST',token:k,body:{language:L.lang}}).catch(()=>{});
  siKeep=null;dropPage();S={token:r.session,exp:Date.now()+r.expires_in*1000-5000,slug:r.tenant,via:'starter'};save(S);ME=null;
  try{localStorage.setItem('purser.cloud.slug',S.slug)}catch(e){}
  pass.name(info.tenant.name);pass.stage(3);box.classList.add('opening');box.setAttribute('aria-busy','true');
  await new Promise((ok)=>setTimeout(ok,WL_CALM()?250:1900));go('#/welcome')}

// The passkey, the first time something needs it: one window, the privacy notice, one button. Answers when it exists.
let wlPk=null;
function firstPasskey(){if(wlPk)return wlPk;
  return wlPk=new Promise((done,no)=>{
    const how={phone:false},status=el('div','');status.setAttribute('role','status');let made=false;
    const b=btn(wl('pk_b'),'primary big','scan-face');b.id='pk-first';const x=btn('','ghost','x');x.setAttribute('aria-label',wl('pk_x'));const not=btn(wl('pk_no'));
    if(!hasPasskeys()){b.disabled=true;status.append(note(t('cs.no_passkeys_short'),'bad'))}
    const d=el('dialog','pkdlg',[x,el('span','pk-ic',ic('scan-face')),el('h2','',wl('pk_h')),el('p','',wl('pk_p')),el('p','',wl('pk_two')),consentBox(b),status,el('div','pk-b',[b,not])]);d.setAttribute('aria-label',wl('pk_h'));
    x.onclick=not.onclick=()=>d.close();
    d.onclose=()=>{d.remove();wlPk=null;if(!made)no(new Error(wl('pk_stop')))};
    b.onclick=async()=>{b.disabled=true;status.replaceChildren(note(t('cs.follow_device')));
      try{const m=await me(),e=await api('/v1/users/'+encodeURIComponent(m.user.id)+'/enrolment',{method:'POST',stepped:true});
        const r=await enrolPasskey({slug:S.slug,name:(m.user.display_name||t('cs.owner'))+' · '+S.slug,enrolment_id:e.enrolment_id,token:e.token,phone:how.phone,session:true});
        S={token:r.session,exp:Date.now()+r.expires_in*1000-5000,slug:S.slug};save(S);ME=null;made=true;await me().catch(()=>{});done();d.close()}
      catch(e){b.disabled=false;if(e instanceof Expired){d.close();return}status.replaceChildren(...passkeyFail(e,b,how))}};
    document.body.append(d);d.showModal()})}

// Claude at work: the tokens so far, a bar for each of the newest calls, and what they were for. set() draws it again.
function claudeWork(){
  const box=el('section','card wl-c'),big=el('b','wl-big num','0'),st=el('span','wl-on'),bars=el('div','wl-bars'),rows=el('dl','wl-dl'),said=el('p','');let shown=0,frame=0;box.id='claude-work';
  const logo=typeof BRAND_LOGOS!=='undefined'&&BRAND_LOGOS.claude?(()=>{const i=el('img','');i.src=BRAND_LOGOS.claude.uri;i.alt='';return el('span','wl-logo',i)})():null;
  const top=el('p','wl-top',[big,' ',el('span','',wl('c_unit'))]);bars.setAttribute('role','img');
  box.append(el('div','wl-h',[logo,el('h2','',wl('c_h')),st]),top,bars,rows,said);
  const fmt=(n)=>new Intl.NumberFormat(NL?'nl-NL':'en-GB').format(Math.round(n));
  const count=(to)=>{cancelAnimationFrame(frame);const from=shown,t0=performance.now();shown=to;if(WL_CALM()||from===to||document.hidden){big.textContent=fmt(to);return}
    const step=(now)=>{const k=Math.min(1,(now-t0)/900),e=1-Math.pow(1-k,3);big.textContent=fmt(from+(to-from)*e);if(k<1)frame=requestAnimationFrame(step)};frame=requestAnimationFrame(step)};
  return {el:box,set(c,had){box.hidden=!c;if(!c)return;const n=c.calls||0;st.textContent=wl(c.on?'c_on':'c_off');st.classList.toggle('on',!!c.on);
    top.hidden=bars.hidden=rows.hidden=!n;said.hidden=!!n&&!(c.reads&&c.on);said.textContent=!n?wl(!c.on?'c_offp':had?'c_miss':'c_none'):c.reads?wl('c_left',{n:c.reads.left,b:c.reads.limit}):'';
    if(!n)return;count(c.tokens);
    const rs=[...c.recent].reverse(),top1=Math.max(1,...rs.map((r)=>r.tokens)),what=(r)=>wl(r.what==='read'?'c_read':'c_decide');
    bars.setAttribute('aria-label',wl('c_desc',{n:rs.length,list:rs.map((r)=>what(r)+' '+fmt(r.tokens)).join('; ')}));
    bars.replaceChildren(...rs.map((r)=>{const i=el('i',r.what==='read'?'k1':'k2');i.style.height=Math.max(4,r.tokens/top1*100).toFixed(1)+'%';const s=el('span','',i);s.title=wl('c_tip',{what:what(r),n:fmt(r.tokens),s:(r.ms/1000).toFixed(1)});return s}));
    rows.replaceChildren(...[['read','k1'],['decide','k2']].filter(([k])=>c[k].calls).flatMap(([k,cls])=>[el('dt',cls,wl('c_'+k)),el('dd','num',fmt(c[k].tokens))]))}}}

// From ten hours on, whole hours, always rounded down; the bar under it is what is left, so the three figures add up.
const wlHours=(m)=>m>=600?Math.floor(m/60)*60:Math.floor(m);
// The month before and after, and the statement. T: GET /v1/sandbox/time.
function timeCard(T,o){const box=el('section','card wl-c'),s=T&&T.savings;box.id='time-saved';box.append(el('div','wl-h',[el('h2','',wl('t_h'))]));
  if(!T||!T.told){const a=el('a','btn',wl('t_askb'));a.href='#/welcome?ask=time';box.append(el('p','',wl('t_ask')),...(o&&o.bare?[]:[a]));return box}
  if(!s||!s.month||!(s.seen.alone+s.seen.signed)){box.append(el('p','wl-top',el('b','wl-big',wl('t_none_h'))),el('p','',wl('t_none')));return box}
  const sv=wlHours(s.month.saved_minutes),n=s.seen.alone+s.seen.signed+s.seen.held,top=Math.max(1,s.month.before_minutes);
  const row=(k,v,cls)=>{const i=el('i',cls);i.style.width=Math.max(1,v/top*100).toFixed(1)+'%';return el('div','wl-r',[el('span','',wl(k)),el('b','num',hm(v)),el('span','wl-t',i)])};
  box.append(el('p','wl-top',[el('b','wl-big num',hm(sv)),' ',el('span','',wl('t_big'))]),row('t_now',s.month.before_minutes,'k0'),row('t_with',s.month.before_minutes-sv,'k1'),el('p','',n===1?wl('t_basis1'):wl('t_basis',{n})),...(o&&o.bare?[]:[wlPdf('')]));
  return box}
function wlPdf(cls,after){const b=btn(wl(cls?'s_saved_b':'t_pdf'),cls,'download');b.onclick=async()=>{b.disabled=true;try{await download('/v1/sandbox/time.pdf?lang='+L.lang,'purser-hours-saved.pdf');if(after)after()}catch(e){if(!(e instanceof Expired))b.after(note(e.message,'bad'))}finally{b.disabled=false}};return b}
/** The line on Home that leads back to the first steps, until they are done. */
function welcomeLine(told,items,H){const d=wlDone(told,items,H),n=wlCount(d);if(n===WL_STEPS.length)return null;const a=el('a','btn primary',wl('line_b'));a.href='#/welcome';const next=WL_STEPS.find((k)=>!d[k]);
  const bar=el('span','wl-prog',WL_STEPS.map((k)=>el('i',d[k]?'on':'')));bar.setAttribute('aria-hidden','true');
  const c=el('div','card rows',[el('div','row-s',[el('div','',[el('b','',wl('s_'+next)),el('span','m',wl('n',{a:n,b:WL_STEPS.length}))]),bar,a])]);c.id='td-welcome';return c}
/** From an invoice's page back to the steps, while they go on. */
const wlOn=()=>inSandbox(ME)&&wlMarks().on&&!wlMarks().saved;
const wlBack=()=>{const a=el('a','back wl-back',[ic('arrow-left'),' '+wl('back')]);a.href='#/welcome';return a};

/** Settings, Beta: the negotiation agent on its own page of the demo (cloud/src/try/negotiatePage.ts). Nothing of this company goes there. */
function betaCard(){const a=outLink(wl('neg_b'),'/try/negotiate');a.className='btn';return settingsCard([settingsRow(el('span','',[NL?'Onderhandelagent ':'Negotiation agent ',el('span','wl-beta',wl('beta'))]),wl('neg_p'),a)])}

/** The Sandbox page: the practice limit while it is on, and the way to switch it off. Null when it is not on, or cannot be read. */
async function practiceRow(){const s=await engineStatus().catch((e)=>{if(e instanceof Expired)throw e;return null}),l=s&&s.practice_limit;if(!l)return null;
  const b=btn(wl('pl_off')),said=el('div','');said.setAttribute('role','status');const c=el('section','card rows',[el('div','row-s',[el('div','',[el('b','',wl('pl_h')),el('span','m',wl('pl_p',{max:ma(l.currency,l.amount)})),said]),b])]);c.id='practice-limit';
  b.onclick=async()=>{b.disabled=true;try{await api('/v1/sandbox/practice-limit',{method:'POST',body:{on:false}});engineStale();c.remove()}catch(e){b.disabled=false;if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}};return c}

/** Which of the three lanes an invoice is in: Purser pays it, you sign it, or Purser stopped it. Null: none (a credit note, one nobody pays). */
function wlLane(i,by){if(wlHeld(i))return 'stop';if(i.status==='paid')return (by[i.id]||(wlSize(i)?'alone':'signed'))==='alone'?'pays':'sign';return wlSmall(i)?'pays':wlBig(i)?'sign':null}
const wlFraud=(i)=>(i.findings||[]).some((f)=>/bank_details_changed|possible_fraud|bank_change_language/.test(f.code));
const wlSum=(xs)=>mc('EUR',xs.reduce((n,i)=>n+toCents(i.total),0));

/**
 * The three lanes: the rule of each, how many are in it, and each invoice with why it stands there. set() draws them
 * again; one that was not there before comes in. busy: the ids being paid now.
 */
function wlLanes(){
  const box=el('div','wl-lanes'),seen=new Set();let first=true;
  const DEF=[['pays','circle-check','l_pays'],['sign','scan-face','l_sign'],['stop','octagon-x','l_stop']];
  const rule=(w,on,own)=>wl(w==='l_stop'?'l_stop_p':w+(own&&w==='l_pays'?'_own':on||own?'_p':'_off'),{max:wlMax(own)});
  /** on: the practice limit is on, so Purser pays the small ones; off, everything that is paid waits for a signature. */
  return {el:box,set(items,H,on,busy){const by=Object.fromEntries(((H&&H.paid)||[]).filter((x)=>x.invoice_id).map((x)=>[x.invoice_id,x.by])),at=(H&&H.stands)||{},L={pays:[],sign:[],stop:[]},own=wlOwn(items);
    for(const i of items){const k=wlLane(i,by);if(k)L[k].push(i)}
    L.stop.sort((a,b)=>(wlFraud(b)?1:0)-(wlFraud(a)?1:0));L.sign.sort((a,b)=>(a.status==='paid'?1:0)-(b.status==='paid'?1:0)||toCents(b.total)-toCents(a.total));
    const says=(k,i)=>k==='stop'?heldWhy(i):i.status==='paid'?wl(k==='sign'?'r_signed':'r_paid'):busy&&busy.has(i.id)?wl('r_paying'):k==='pays'?readyWhy(i):wl(TD_ON.includes(at[i.id])?'r_way':'r_sign');
    box.replaceChildren(...DEF.map(([k,icon,w])=>{const xs=L[k],rows=xs.slice(0,4).map((i)=>{const fresh=!first&&!seen.has(i.id),paid=i.status==='paid';
        const a=el('a','wl-row'+(fresh?' in':''),[el('span','wl-rm',[el('b','',String(i.vendor||i.id)),el('span','wl-why'+(paid?' ok':''),[busy&&busy.has(i.id)?el('i','wl-dot'):paid?ic('check'):null,says(k,i)])]),el('span','num',maI(i))]);
        a.href='#/invoices/'+encodeURIComponent(i.id);if(k==='stop')a.onclick=()=>wlMark('held');return a});
      if(xs.length>4){const a=el('a','wl-row wl-more',[wl('l_all',{n:xs.length}),ic('arrow-right')]);a.href=k==='stop'?'#/invoices?f=held':'#/invoices';rows.push(a)}
      const s=el('section','wl-lane l-'+k,[el('div','wl-lh',[ic(icon),el('h2','',wl(w)),el('b','num',xs.length?String(xs.length):'')]),el('p','',rule(w,on,own)),el('div','wl-rows',rows)]);s.id='wl-lane-'+k;return s}));
    for(const i of items)seen.add(i.id);first=false}}}
/** The limit in whole euros, as people say it. */
const wlOwn=(items)=>{const i=items.find((x)=>x.alone_limit);return i?i.alone_limit:null};
const wlMax=(o)=>(o?mc(o.currency,toCents(o.amount)):mc('EUR',WL_MAX)).replace(/[.,]00$/,'');

/**
 * The company's seal with what is at hand in its middle, and a ring that closes step by step. It is drawn from the
 * company's name and the step (as ./consoleStart.ts companyPass draws the pass): a drawing, never a signature.
 */
function wlSeal(){
  const slot=el('div','wl-sl'),mid=el('div','wl-pl'),box=el('div','wl-seal'),NS='http://www.w3.org/2000/svg',svg=document.createElementNS(NS,'svg');slot.setAttribute('aria-hidden','true');svg.setAttribute('aria-hidden','true');svg.setAttribute('viewBox','0 0 200 200');
  const ring=(cls)=>{const c=document.createElementNS(NS,'circle');for(const [k,v] of [['class',cls],['cx','100'],['cy','100'],['r','98.6'],['pathLength','100'],['transform','rotate(-90 100 100)']])c.setAttribute(k,v);svg.append(c);return c};
  ring('wl-r0');const on=ring('wl-r1');on.setAttribute('stroke-dasharray','0 100');box.append(slot,svg,mid);let h=null,key='',turn=0;
  const sha=async(t)=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(t)))].map((b)=>b.toString(16).padStart(2,'0')).join('');
  return {el:box,
    /** part: 0 to 1, how far the ring is closed. */
    ring(part){on.setAttribute('stroke-dasharray',(Math.max(0,Math.min(1,part))*100).toFixed(1)+' 100');on.setAttribute('opacity',part>0?'1':'0')},
    /** What stands in the middle: a line, the thing itself, a line under it with an icon. */
    say(top,big,sub,icon,cls){mid.className='wl-pl'+(cls?' '+cls:'');const n=String(big).length,b=el('b','num'+(/\d/.test(big)&&!/[a-z]{2}/i.test(big)?' sum':'')+(n>11?' long':n>8?' mid':''),big);mid.replaceChildren(...[top?el('span','wl-p1',top):null,b,sub?el('span','wl-p2',[icon?ic(icon):null,sub]):null].filter(Boolean))},
    busy(v){box.classList.toggle('busy',v)},
    async draw(name,step,no){const k=[name,step,no].join('\n');if(k===key)return;key=k;const mine=++turn;
      try{const a=await sha('` + COMPANY_PASS_DOMAIN + String.raw`\n'+name+(step?'\n'+step:'')),b=no?await sha(a):null;if(mine!==turn||!slot.isConnected)return;
        const o={sha:a,signatures:'passkey,pq',state:no?'refused':'signed',asked:b};if(!h)h=PurserSeal.seal(slot,{...o});else h.print(o)}catch(e){slot.hidden=true}}}}

async function welcomeView(){
  const live=running(),m=await me();if(!live())return;if(!inSandbox(m))return go('#/overview');
  title(wl('h'));wlMark('on');
  const bar=el('ol','wl-s'),now=el('div','wl-now'),cc=claudeWork(),strip=el('div','wl-strip'),seal=wlSeal(),lanes=wlLanes();let D=null,open=null;now.id='wl-now';
  view().replaceChildren(el('div','wl',[el('div','wl-hero',[el('div','wl-left',[bar,now]),seal.el]),lanes.el,strip]));
  const read=async()=>{engineStale();const [time,claude,ev,H,eng]=await Promise.all([wlSoft('/v1/sandbox/time'),wlSoft('/v1/sandbox/claude'),wlSoft('/v1/engine/invoices'),wlSoft('/v1/home'),engineStatus().catch((e)=>{if(e instanceof Expired)throw e;return null})]);return {time,claude,items:(ev&&ev.items)||[],H,on:!!(eng&&eng.practice_limit)}};
  const name=()=>(ME&&ME.tenant.name)||'Purser';
  // While Purser reads: each invoice comes into its lane as soon as it is read, and the counter follows Claude's own record.
  const watching=async(run,had,of)=>{let on=true,k=0;const show=(n)=>{seal.say('',wl('pl_n',{a:n,b:of}),wl('pl_read'));seal.ring(n/of/WL_STEPS.length)};show(0);seal.busy(true);
    const tick=async()=>{while(on&&live()){await new Promise((ok)=>setTimeout(ok,1200));if(!on||!live())return;
      const [ev,c]=await Promise.all([api('/v1/engine/invoices',{bg:true}).catch(()=>null),k++%2?null:api('/v1/sandbox/claude',{bg:true}).catch(()=>null)]);if(!on||!live())return;
      if(ev){show(Math.max(0,Math.min(of,(ev.items||[]).length-had)));lanes.set(ev.items||[],D.H,D.on)}if(c&&c.calls){cc.set(c);if(!cc.el.isConnected)strip.prepend(cc.el)}}};
    tick();try{return await run()}finally{on=false;seal.busy(false)}};
  const said=()=>{const s=el('div','wl-said');s.setAttribute('role','status');return s};
  const fail=(s,e)=>{if(!(e instanceof Expired))s.replaceChildren(note(e.message,'bad'))};
  const p=(...x)=>el('p','wl-lead',x),acts=(...x)=>el('div','row2',x);
  // Each step: its heading, what stands under it, and what the seal shows. Null when the company has nothing for it.
  const STEP={
    time(){const s=said(),T=D.time&&D.time.told;seal.say('',name(),wl('pl_co'));
      const field=(id,v,label,mode)=>{const x=el('input','field');x.id=id;x.type='text';x.autocomplete='off';x.setAttribute('aria-label',label);if(mode){x.inputMode='decimal';x.maxLength=6}if(v)x.value=String(v);return x};
      const per=(label,v)=>{const x=el('select','field',[['week','q_week'],['month','q_month']].map(([k,w])=>{const o=el('option','',wl(w));o.value=k;return o}));x.value=v||'month';x.setAttribute('aria-label',label);return x};
      const n=field('wl-n',T&&T.invoices,wl('q_n'),1),h=field('wl-h',T&&T.hours,wl('q_h'),1),np=per(wl('q_n'),T&&T.invoices_per),hp=per(wl('q_h'),T&&T.hours_per);
      const counted=!!(D.H&&D.H.totals.alone+D.H.totals.signed),go1=btn(wl(counted?'q_go':'q_keep'),'primary');go1.type='submit';
      // Skipped, the first steps are done without a report of hours; the questions stay one button away.
      const skip=T?null:btn(wl('q_skip'));if(skip){skip.id='wl-skip';skip.onclick=()=>{wlMark('skip');wlMark('saved');open=null;draw(true).catch(()=>{})}}
      const f=el('form','wl-q',[el('p','',[wl('f_n'),' ',n,' '+wl('f_n2')+' ',np]),el('p','',[wl('f_h'),' ',h,' '+wl('f_h2')+' ',hp]),acts(...[go1,skip].filter(Boolean)),s]);
      f.onsubmit=async(e)=>{e.preventDefault();const num=(x)=>Number(x.value.trim().replace(',','.')),a=num(n),b=num(h);if(!(a>=1&&Number.isInteger(a)&&b>0)){s.replaceChildren(note(wl('q_bad'),'bad'));(a>=1&&Number.isInteger(a)?h:n).focus();return}
        go1.disabled=true;try{await api('/v1/sandbox/time',{method:'POST',body:{invoices:a,invoices_per:np.value,hours:b,hours_per:hp.value}});open=null;await draw(true)}catch(x){go1.disabled=false;fail(s,x)}};
      return [wl('s_time'),p(wl('s_time_p')),f]},
    get(){const s=said(),b=btn(wl('s_get_b'),'primary','sparkles');b.id='wl-get';seal.say('',name(),wl('pl_co'));
      b.onclick=async()=>{b.disabled=true;s.replaceChildren(el('p','wl-w',[el('i','wl-dot'),wl('s_get_w')]));
        try{const r=await watching(()=>api('/v1/sandbox/generate',{method:'POST',body:{pack:'mixed',n:10}}),D.items.length,10);if(!r.filed.length&&r.not_filed.length)throw new Error(r.not_filed[0].reason);
          if(!S.via)await engineCall('/v1/engine/sync',{method:'POST'}).catch(()=>null);await draw(true)}
        catch(x){b.disabled=false;seal.say('',name(),wl('pl_co'));fail(s,x)}};return [wl('h_n',{name:name()}),p(wl('core')),p(wl(D.claude&&D.claude.on?'s_get_p':'s_get_np')),acts(b),s]},
    small(){const s=said(),xs=D.items.filter(wlSmall).slice(0,6),own=wlOwn(D.items);if(!xs.length)return null;
      const all=()=>seal.say(wl('pl_small'),wlSum(xs),wl('pl_pays'),'circle-check');all();const b=btn(xs.length===1?wl(own?'s_small_ob1':'s_small_b1'):wl(own?'s_small_ob':'s_small_b',{n:xs.length}),'primary',own?'circle-check':'scan-face');b.id='wl-small';
      b.onclick=async()=>{b.disabled=true;s.replaceChildren();
        // The owner's switch (POST /v1/sandbox/practice-limit) asks for the passkey; each payment is then the engine's to decide.
        try{if(!own){const sw=await api('/v1/sandbox/practice-limit',{method:'POST',body:{}});if(sw.state==='own_limit')throw new Error(wl('s_small_no'));D.on=true}seal.busy(true);let paid=0,bad=null;const items=D.items.map((i)=>({...i}));
          for(const x of xs){seal.say('',wl('pl_n',{a:paid,b:xs.length}),wl('pl_paid'),'circle-check');lanes.set(items,D.H,D.on,new Set([x.id]));
            const r=await engineCall('/v1/engine/invoices/'+encodeURIComponent(x.id)+'/pay',{method:'POST'}).catch((e)=>{if(e instanceof Expired)throw e;return {error:e}});if(!live())return;
            if(r.alone){paid++;items.find((i)=>i.id===x.id).status='paid'}else if(r.error)bad=r.error}
          seal.say('',wl('pl_n',{a:paid,b:xs.length}),wl('pl_paid'),'circle-check');lanes.set(items,D.H,D.on);
          await engineCall('/v1/engine/sync',{method:'POST'}).catch(()=>null);await new Promise((ok)=>setTimeout(ok,WL_CALM()||bad?0:1100));seal.busy(false);await draw(true);if(bad&&live())now.append(note(bad.message,'bad'))}
        catch(x){b.disabled=false;seal.busy(false);all();fail(s,x)}};
      return [wl('s_small'),p(wl(own?(xs.length===1?'s_small_o1':'s_small_o'):xs.length===1?'s_small_p1':'s_small_p',{n:xs.length,max:wlMax(own)})),acts(b),s]},
    held(){const xs=D.items.filter(wlHeld),i=xs.find(wlFraud)||xs[0];if(!i)return null;seal.say(String(i.vendor||i.id),maI(i),wl('pl_stop'),'octagon-x','no');
      const a=el('a','btn primary',[wl('s_held_b'),ic('arrow-right')]);a.href='#/invoices/'+encodeURIComponent(i.id);a.id='wl-held';a.onclick=()=>wlMark('held');return [wl('s_held'),p(wl('s_held_p',{why:[heldWhy(i),heldNext(i)].filter(Boolean).join('. ')})),acts(a)]},
    sign(){const i=D.items.filter(wlBig).sort((a,b)=>(b.practice?1:0)-(a.practice?1:0)||toCents(b.total)-toCents(a.total))[0],own=wlOwn(D.items);if(!i)return null;seal.say(String(i.vendor||i.id),maI(i),wl('pl_sign'),'scan-face');
      const a=el('a','btn primary',[ic('scan-face'),wl('s_sign_b')]);a.href='#/invoices/'+encodeURIComponent(i.id);a.id='wl-sign';return [wl('s_sign'),p(wl((own?i.currency===own.currency&&toCents(i.total)>toCents(own.amount):i.currency==='EUR'&&toCents(i.total)>WL_MAX)?'s_sign_p':'s_sign_p2',{max:wlMax(own)})),acts(a)]},
    saved(){const h=saved(),x=D.H&&(D.H.paid.find((y)=>y.by==='signed'&&y.invoice_id)||D.H.paid.find((y)=>y.invoice_id)),a=x?el('a','btn',wl('s_saved_t')):null;if(a)a.href='#/invoices/'+encodeURIComponent(x.invoice_id);
      if(h)seal.say(wl('pl_saved'),h,wl('pl_month'));else seal.say('',name(),wl('pl_co'));
      const b=wlPdf('primary',()=>{wlMark('saved');draw().catch(()=>{})});b.id='wl-pdf';b.disabled=!(D.time&&D.time.told);return [h?wl('s_saved_h',{h}):wl('s_saved'),p(wl('s_saved_p')),acts(b,a)]}};
  /** The hours a month it saves, as the statement says them; null while nothing is counted. */
  const saved=()=>{const s=D.time&&D.time.savings;return s&&s.month&&s.seen.alone+s.seen.signed?nb(hm(wlHours(s.month.saved_minutes))):null};
  async function draw(move){D=await read();if(!live())return;
    const d=wlDone(D.time&&D.time.told,D.items,D.H),n=wlCount(d),all=n===WL_STEPS.length,cur=open||WL_STEPS.find((k)=>!d[k]);
    bar.replaceChildren(...WL_STEPS.map((k,x)=>{const li=el('li',k===cur?'now':d[k]?'done':'',el('span','vh',(x+1)+'. '+wl('s_'+k)));li.id='wl-'+k+'-step';li.title=wl('s_'+k);if(k===cur)li.setAttribute('aria-current','step');return li}));
    seal.ring(n/WL_STEPS.length);seal.draw(name(),cur&&cur!=='get'?cur:'',cur==='held');
    const link=(k,h,cls)=>{const a=el('a','btn'+cls,wl(k));a.href=h;return a};let got;
    if(all&&!open){const h=saved();if(h)seal.say(wl('pl_saved'),h,wl('pl_month'));else seal.say('',name(),wl('pl_co'));const ask=!(D.time&&D.time.told)&&btn(wl('q_ask'));if(ask){ask.id='wl-ask';ask.onclick=()=>{open='time';draw(true).catch(()=>{})}}
      const row=acts(...[link('all_home','#/overview',' primary'),link('all_more','#/sandbox',''),ask].filter(Boolean));row.classList.add('wl-all');got=[wl('all_h'),p(wl('all_p')),row]}
    else got=STEP[cur]()||[wl('s_'+cur)];
    const h1=el('h1','',got[0]);h1.tabIndex=-1;now.replaceChildren(h1,...got.slice(1));now.classList.remove('in');void now.offsetWidth;now.classList.add('in');
    lanes.set(D.items,D.H,D.on);
    const T=D.time&&D.time.told,tc=saved()?timeCard(D.time,{bare:true}):null;if(tc&&T){const c=el('button','linkish',wl('q_change'));c.type='button';c.onclick=()=>{open='time';draw(true).catch(()=>{})};tc.append(el('p','',c))}
    cc.set(D.claude,D.items.length>0);strip.replaceChildren(...[D.items.length?cc.el:null,tc].filter(Boolean));
    if(move){scrollTo({top:0,behavior:WL_CALM()?'auto':'smooth'});h1.focus({preventScroll:true})}}
  if(/[?&]ask=time/.test(location.hash))open='time';await draw()}
`;

export const WELCOME_CSS = `
/* --- The key is right: the pass is stamped and opens (./consoleWelcome.ts) ------------------------------------------------- */
.auth.start { transition: grid-template-columns .7s cubic-bezier(.6, 0, .2, 1) .25s; } .auth.start .st-main { transition: opacity .3s; }
.signed-out .auth.start.opening, .signed-in #view .auth.start.opening { grid-template-columns: minmax(0, 1fr) minmax(0, 0fr); } .auth.start.opening .st-main { opacity: 0; padding: 0; overflow: hidden; height: 0; } .auth.start.opening .st-pass { border-right: 0; justify-items: center; }
.auth.start.opening .st-card { width: min(100%, 420px); overflow: hidden; animation: st-open 1.7s cubic-bezier(.2, .7, .2, 1) both; } .auth.start.opening .st-card::after { content: ""; position: absolute; inset: -40% -60%; background: linear-gradient(105deg, transparent 42%, color-mix(in srgb, var(--accent) 26%, transparent) 50%, transparent 58%); animation: st-light 1.1s .45s cubic-bezier(.4, 0, .2, 1) both; pointer-events: none; }
@keyframes st-open { 0% { transform: rotateY(5deg) rotateX(2deg); } 22% { transform: rotateY(-3deg) scale(.965); } 48% { transform: none; } 78% { transform: scale(1.02); } 100% { transform: scale(1.05) translateY(-6px); opacity: 0; } } @keyframes st-light { from { transform: translateX(-70%); } to { transform: translateX(70%); } }

/* --- The passkey's window -------------------------------------------------------------------------------------------------- */
dialog.pkdlg { width: min(440px, calc(100vw - 32px)); margin: auto; padding: 28px; } dialog.pkdlg[open] { display: grid; gap: 14px; animation: wl-up .3s cubic-bezier(.2, .7, .2, 1) both; } .pkdlg > .btn.ghost { position: absolute; top: 12px; right: 12px; left: auto; width: auto; } .pkdlg label.consent { display: flex; align-items: flex-start; gap: 10px; font-size: 15px; font-weight: 400; line-height: 1.5; } .pkdlg .consent input { flex: none; margin: 3px 0 0; } .pkdlg h2 { margin: 0; font-size: 24px; letter-spacing: -.02em; } .pkdlg p { margin: 0; font-size: 16px; }
.pk-ic { display: grid; place-items: center; width: 52px; height: 52px; border-radius: 12px; background: var(--sunken); color: var(--accent); } .pk-ic svg { display: block; width: 26px; height: 26px; } .pk-b { display: grid; gap: 10px; } .pk-b .btn { width: 100%; min-height: 50px; justify-content: center; font-size: 16px; } .pkdlg .consent { margin: 4px 0; }

/* --- Welcome: one sentence and one button; beside it the seal with what is at hand; under it the three lanes --------------- */
.wl { animation: wl-up .45s cubic-bezier(.2, .7, .2, 1) both; } @keyframes wl-up { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
.wl-hero { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 440px); gap: 56px; align-items: center; min-height: 480px; } .wl-left { min-width: 0; }
ol.wl-s { list-style: none; display: flex; gap: 6px; margin: 0 0 30px; padding: 0; } .wl-s li { width: 34px; height: 4px; border-radius: 2px; background: var(--border); transition: background-color .3s; } .wl-s .done { background: var(--accent); } .wl-s .now { background: var(--text); }
.wl-now.in > * { animation: wl-up .5s cubic-bezier(.2, .7, .2, 1) both; } .wl-now.in > :nth-child(2) { animation-delay: .06s; } .wl-now.in > :nth-child(3) { animation-delay: .12s; }
.signed-in #view .wl-now h1 { margin: 0; font-size: 50px; line-height: 1.04; font-stretch: 112%; font-weight: 700 !important; letter-spacing: -.035em; text-wrap: balance; overflow-wrap: anywhere; outline: none !important; } .signed-in #view .wl-now .wl-lead { margin: 20px 0 0; font-size: 19px; line-height: 1.5; max-width: 34ch; color: var(--text); text-wrap: pretty; }
.wl-now .row2 { display: flex; flex-wrap: wrap; gap: 10px; margin: 30px 0 0; } .signed-in #view .wl-now .row2 .btn { min-height: 52px; padding: 0 24px; font-size: 17px; border-radius: 11px; } .wl-said:empty { display: none; } .wl-said, .wl-now > .note-bad { margin-top: 18px; } .wl-w { display: flex; align-items: center; gap: 10px; margin: 0; font-size: 17px; }
.wl-dot { display: inline-block; flex: none; width: 9px; height: 9px; border-radius: 50%; background: var(--accent); animation: wl-beat 1s ease-in-out infinite alternate; } @keyframes wl-beat { from { opacity: .25; transform: scale(.7); } to { opacity: 1; transform: none; } }
/* The two questions, as a sentence one fills in. */
.wl-q { margin-top: 26px; } .signed-in #view .wl-q > p { margin: 0 0 8px; font-size: 21px; line-height: 1.5; font-weight: 560; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 9px; } .signed-in #view .wl-q .field { width: auto; min-width: 0; height: 42px; padding: 0 2px; border: 0 !important; border-bottom: 2px solid var(--track) !important; border-radius: 0; background: none; color: var(--accent); font: 640 21px/1.2 var(--face); box-shadow: none !important; } .signed-in #view .wl-q .field:focus-visible { border-bottom-color: var(--accent) !important; }
.signed-in #view .wl-q :is(#wl-n, #wl-h) { width: 76px; text-align: center; } .wl-q select option { background: var(--surface); color: var(--text); } .wl-q .row2 { margin-top: 24px; }
/* The seal: the drawing, the ring round it, and the dark middle with the words. The middle is dark by day too, as on the site. */
.wl-seal { position: relative; width: 100%; aspect-ratio: 1; container-type: inline-size; overflow: clip; } .wl-sl { position: absolute; inset: 2%; } .wl-sl[hidden] { display: none; } .wl-seal svg:not(.wl-pl svg) { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.wl-seal circle { fill: none; stroke-width: 1.3; } .wl-r0 { stroke: var(--border); } .wl-r1 { stroke: var(--accent); stroke-linecap: round; transition: stroke-dasharray .9s cubic-bezier(.2, .7, .2, 1); }
.wl-seal.busy .wl-sl { animation: wl-turn 26s linear infinite; } @keyframes wl-turn { to { transform: rotate(360deg); } }
.wl-pl { position: absolute; inset: 23.5%; border-radius: 50%; display: grid; align-content: center; justify-items: center; gap: 7px; padding: 0 9%; text-align: center; color: #eef4f6; background: radial-gradient(circle at 38% 26%, #1b3146, #0d1b29 62%, #091420); box-shadow: 0 26px 46px -22px rgba(3, 10, 18, .75), inset 0 1px 0 rgba(238, 244, 246, .2), inset 0 -12px 26px rgba(3, 10, 18, .5); }
.wl-pl > * { animation: wl-up .45s cubic-bezier(.2, .7, .2, 1) both; max-width: 100%; } .wl-p1 { font-size: 15px; font-weight: 600; } .wl-pl b { font-size: 8cqw; line-height: 1.05; font-weight: 720 !important; font-stretch: 108%; letter-spacing: -.035em; overflow-wrap: anywhere; } .wl-pl b.sum { white-space: nowrap; } .wl-pl b.mid { font-size: 6.9cqw; } .wl-pl b.long { font-size: 5.6cqw; line-height: 1.12; } .wl-p2 { display: inline-flex; align-items: center; justify-content: center; gap: 7px; font-size: 16px; font-weight: 600; } .wl-p2 svg { display: block; width: 18px; height: 18px; } .wl-pl .wl-p2 .ic { color: #3fd0bf; } .wl-pl.no .wl-p2, .wl-pl.no .wl-p2 .ic { color: #ff7a52; }
/* The three lanes: what Purser is, and where each invoice stands. */
.wl-lanes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0 36px; margin-top: 52px; } .wl-lane { min-width: 0; padding-top: 18px; border-top: 2px solid var(--text); } .l-pays { border-top-color: var(--accent); } .l-stop { border-top-color: var(--refused); }
.wl-lh { display: flex; align-items: center; gap: 10px; } .wl-lh .ic, .wl-lh svg { display: block; width: 21px; height: 21px; } .l-pays .wl-lh .ic { color: var(--accent); } .l-stop .wl-lh .ic { color: var(--refused); } .signed-in #view .wl-lh h2 { margin: 0; flex: 1 1 auto; font-size: 21px; letter-spacing: -.02em; } .wl-lh > b { font-size: 21px; letter-spacing: -.02em; }
.signed-in #view .wl-lane > p { margin: 8px 0 0; font-size: 16px; line-height: 1.45; } .wl-rows { margin-top: 14px; } a.wl-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; padding: 13px 0; border-top: 1px solid var(--border); color: var(--text); text-decoration: none; font-size: 16px; line-height: 1.35; } a.wl-row:hover b { text-decoration: underline; text-underline-offset: 3px; } .wl-row > .num { flex: none; font-weight: 640; }
.wl-row.in { animation: wl-in .6s cubic-bezier(.2, .7, .2, 1) both; } @keyframes wl-in { from { opacity: 0; transform: translateY(-14px); background-color: var(--wash); } to { opacity: 1; transform: none; background-color: transparent; } } .wl-rm { display: grid; gap: 2px; min-width: 0; } .wl-rm b { overflow: hidden; text-overflow: ellipsis; } .wl-why { display: flex; align-items: center; gap: 6px; font-size: 15px; } .wl-why.ok { color: var(--accent); } .wl-why svg { display: block; width: 15px; height: 15px; } .wl-more { font-weight: 640; align-items: center !important; } .wl-more svg { display: block; width: 17px; height: 17px; }
/* Claude and the time, flat under the lanes. */
.wl-strip { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 56px; margin-top: 56px; } .wl-strip:empty { display: none; } .signed-in #view .wl-strip > .card.wl-c { margin: 0; padding: 22px 0 0; border: 0 !important; border-top: 1px solid var(--border) !important; border-radius: 0 !important; background: none !important; box-shadow: none !important; }
/* The invoice's own page: what holds it and what to do now are the first thing; one wide button to sign. */
.ways-h .ic { color: var(--refused); } .signed-in #view .ways .ways-h, .signed-in #view .ways .ways-now, .signed-in #view .pay.next > h2 { font-size: 22px; letter-spacing: -.02em; } .signed-in #view .ways > .ways-why li, .signed-in #view .ways > p.lead, .signed-in #view .pay.next p.lead { font-size: 17px; line-height: 1.5; } .signed-in #view .pay.next > .acts .btn, .signed-in #view .ways > .acts .btn { min-height: 50px; padding: 0 22px; font-size: 17px; border-radius: 11px; } .signed-in #view .pay.next > .acts .btn { width: 100%; justify-content: center; } .signed-in #view .card .btn.sign:not(.signbar .btn) { width: 100%; min-height: 50px; font-size: 17px; border-radius: 11px; justify-content: center; } .signed-in #view .card.trailc { border: 0 !important; background: none !important; box-shadow: none !important; padding: 6px 0 14px; } .signed-in ol.trail li { align-content: start; } .signed-in ol.trail li b { margin-top: 6px; }
@media (min-width: 981px) { .ways:not(.stack .ways) > .ways-why li:first-child { padding-top: 0; }  .signed-in #view .ways:has(> .ways-why):not(.stack .ways) { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: auto auto 1fr; gap: 0 48px; padding: 28px 30px; } .ways:not(.stack .ways) > .ways-h { grid-area: 1 / 1; } .ways:not(.stack .ways) > .ways-why { grid-area: 2 / 1 / 4 / 2; } .signed-in #view .ways:not(.stack .ways) > .ways-now { grid-area: 1 / 2; margin-top: 0; } .ways:not(.stack .ways):has(> .ways-why) > p.lead { grid-area: 2 / 2; } .ways:not(.stack .ways):has(> .ways-why) > .acts { grid-area: 3 / 2; align-self: start; } .ways:not(.stack .ways) > .ho-form { grid-column: 1 / -1; } }
@media (max-width: 760px) { .signed-in #view:has(.pay.next) .card.trailc { display: none; } }
.signed-in .row:not(.th) > .why { display: grid; gap: 2px; align-content: center; justify-items: start; color: var(--text) !important; } .signed-in .row > .why b { color: var(--accent); }
.signed-in #view a.wl-back { display: inline-flex; align-items: center; gap: 8px; margin: 0 0 14px; font-weight: 600; } .wl-prog { display: flex; gap: 5px; } .wl-prog i { width: 30px; height: 6px; border-radius: 3px; background: var(--border); } .wl-prog i.on { background: var(--accent); }

/* Claude at work, and the time: on Welcome, Home and the Sandbox. */
.signed-in #view .wl-c { padding: 20px; display: grid; gap: 14px; align-content: start; } .wl-c[hidden] { display: none !important; } .wl-c > p { margin: 0; font-size: 15px; } .wl-c [hidden] { display: none !important; } .wl-h { display: flex; align-items: center; gap: 10px; } .signed-in #view .wl-h h2 { margin: 0; flex: 1 1 auto; font-size: 16px; } .wl-logo { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 7px; background: #fff; border: 1px solid var(--border); } .wl-logo img { display: block; width: 18px; height: 18px; object-fit: contain; }
.wl-on { display: inline-flex; align-items: center; gap: 7px; font-size: 14px; color: var(--muted); } .wl-on::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--border); } .wl-on.on::before { background: var(--accent); } .wl-top { display: flex; align-items: baseline; flex-wrap: wrap; gap: 0 8px; } .wl-big { font-size: 32px; line-height: 1.15; font-weight: 700; letter-spacing: -.03em; }
.wl-bars { display: flex; align-items: end; gap: 4px; height: 64px; border-bottom: 1px solid var(--border); } .wl-bars span { flex: 0 1 24px; height: 100%; display: flex; align-items: end; } .wl-bars i { width: 100%; border-radius: 4px 4px 0 0; background: var(--ser1); transition: height .5s cubic-bezier(.2, .7, .2, 1); } .wl-bars i.k2 { background: var(--ser2); } .wl-bars span:hover i { opacity: .75; }
.wl-dl { margin: 0; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 14px; font-size: 15px; } .wl-dl dt::before { content: ""; display: inline-block; width: 11px; height: 11px; margin-right: 9px; border-radius: 3px; background: var(--ser1); vertical-align: -1px; } .wl-dl dt.k2::before { background: var(--ser2); } .wl-dl dd { margin: 0; font-weight: 640; text-align: right; }
.wl-r { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 7px 12px; font-size: 15px; } .wl-t { grid-column: 1 / -1; display: block; height: 12px; border-radius: 4px; background: var(--sunken); overflow: hidden; } .wl-t i { display: block; height: 100%; border-radius: 0 4px 4px 0; background: var(--ser1); } .wl-t i.k0 { background: var(--muted); }
.wl-beta { margin-left: 8px; padding: 2px 8px; border: 1px solid var(--accent); border-radius: 6px; color: var(--accent); font-size: 13px; font-weight: 600; }
#td-welcome { margin: 0 0 24px; } #td-welcome .row-s > div { flex: 1 1 auto; }
@media (max-width: 1240px) { .wl-hero { grid-template-columns: minmax(0, 1fr) minmax(0, 380px); gap: 36px; } .signed-in #view .wl-now h1 { font-size: 42px; } .wl-lanes { gap: 0 26px; } }
@media (max-width: 860px) { .wl-hero { grid-template-columns: minmax(0, 1fr); gap: 34px; min-height: 0; } .wl-seal { max-width: 360px; margin: 0 auto; } .wl-lanes { grid-template-columns: minmax(0, 1fr); gap: 34px; margin-top: 44px; } .wl-strip { grid-template-columns: minmax(0, 1fr); gap: 34px; margin-top: 44px; } ol.wl-s { margin-bottom: 22px; } }
@media (max-width: 640px) { .signed-in #view .wl-now h1 { font-size: 36px; } .signed-in #view .wl-now .wl-lead { font-size: 18px; margin-top: 14px; } .wl-now .row2 { margin-top: 24px; } .signed-in #view .wl-now .row2 .btn { flex: 1 1 100%; justify-content: center; } .signed-in #view .wl-q > p, .signed-in #view .wl-q .field { font-size: 17px; } .signed-in #view .wl-q :is(#wl-n, #wl-h) { width: 56px; } .signed-in #view .wl-q > p { gap: 4px 7px; } .wl-s li { flex: 1 1 0; width: auto; } #td-welcome .wl-prog { display: none; }
  .signed-out .auth.start.opening, .signed-in #view .auth.start.opening { grid-template-columns: minmax(0, 1fr); } }
@media (prefers-reduced-motion: reduce) { .auth.start, .auth.start .st-main, .wl-s li, .wl-r1 { transition: none; } .wl, .wl-now.in > *, .wl-pl > *, .wl-row.in, .wl-seal.busy .wl-sl, dialog.pkdlg[open], .auth.start.opening .st-card, .auth.start.opening .st-card::after, .wl-dot { animation: none; } .auth.start.opening .st-card::after { display: none; } .wl-bars i { transition: none; } }
`;
