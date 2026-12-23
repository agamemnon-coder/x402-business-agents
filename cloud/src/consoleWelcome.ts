// The Welcome page of a sandbox company (23 Dec 2026, the owner: "you get sent to a different tab which says welcome with
// a better tutorial than this to guide our pilots"), and what it shares with Home and the Sandbox:
//
//   lookAround()    a pilot key opens the company at once (POST /v1/auth/starter): the pass on the left is stamped and
//                   opens, then this page. No passkey yet: such a session reads and makes practice invoices, nothing else.
//   firstPasskey()  the passkey, made the first time something needs it (./console.ts stepUp), in one window. Then the
//                   thing that was asked goes on.
//   welcomeView()   six steps, each done by what the company's own records say, not by a click: what invoices cost it
//                   today, ten practice invoices, the small ones paid by Purser, one held, a big one signed, the hours saved.
//   claudeWork()    Claude at work: the tokens of each answered call, from the audit log (GET /v1/sandbox/claude).
//   timeCard()      the month before and after, from the two answers (GET /v1/sandbox/time), and the statement as a PDF.
//
// Nothing here decides about money: a payment is asked for by its route, and the engine's rules say what is paid.

export const WELCOME_WORDS = {
  en: {
    h: "Welcome to Purser", h_n: "Welcome, {name}", p: "Six short steps with made-up invoices and test money.", all_h: "That is Purser.", all_p: "You saw it read, check, pay and stop. Make more practice invoices, or look at your figures.", all_home: "Go to Home", all_more: "More practice invoices",
    n: "{a} of {b} done", line_h: "Your first steps", line_b: "Go on", back: "Back to your first steps",
    s_time: "What do invoices cost you now?", s_time_p: "Two answers, so Purser can show what it saves.", s_time_d: "{n} invoices and {h} a month",
    q_name: "Your company", q_n: "How many invoices do you get?", q_h: "How many hours do they take?", q_week: "a week", q_month: "a month", q_go: "Save", q_bad: "Fill in both numbers.", q_change: "Change the answers",
    s_get: "Get ten practice invoices", s_get_p: "Claude reads each one. Purser's own checks go over what it read.", s_get_np: "Purser reads each one and checks it.", s_get_b: "Make ten invoices", s_get_w: "Reading and checking", s_get_d: "{n} invoices came in, {held} held",
    s_small: "Let Purser pay the small ones", s_small_p: "Up to {max} each. Switch it on once with your passkey; after that nobody has to touch them.", s_small_b: "Switch on and pay {n}", s_small_b1: "Switch on and pay it", s_small_w: "Paying", s_small_d: "Paid without a signature: {n}", s_small_none: "No small invoice was ready",
    s_held: "See what Purser stopped", s_held_p: "This one never reached you as a payment.", s_held_b: "See why", s_held_d: "You looked at a held invoice", s_held_none: "Nothing was held",
    s_sign: "Sign a big one with Face ID", s_sign_p: "Above {max} Purser never pays alone. You sign the exact amount and the exact account.", s_sign_b: "Open and sign", s_sign_d: "Signed by you: {n}", s_sign_none: "No big invoice was ready",
    s_saved: "See what it saved you", s_saved_p: "Your statement, with every invoice on it.", s_saved_b: "Download the statement", s_saved_t: "Follow a payment", s_saved_d: "You have your statement",
    ok: "Paid", needs: "Needs your signature", failed: "Not paid",
    c_h: "Claude at work", c_on: "On", c_off: "Off", c_unit: "tokens", c_none: "Claude has read nothing here yet.", c_miss: "Claude could not be reached. Purser's own reader read these.", c_offp: "Claude is off here. Purser's own reader does the reading.", c_read: "Reading invoices", c_decide: "Deciding what to do", c_left: "{n} of {b} Claude reads left", c_cost: "Costs us {amt} so far", c_tip: "{what}: {n} tokens in {s} s", c_desc: "Tokens of the last {n} calls, oldest first: {list}.",
    t_h: "Your time on invoices", t_ask: "Answer two questions and see what Purser saves.", t_askb: "Answer them", t_none: "Counted from your first payment.", t_none_h: "Not counted yet", t_big: "saved a month", t_now: "Now", t_with: "With Purser", t_a: "a month", t_basis1: "Counted from one invoice.", t_basis: "Counted from {n} invoices.", t_pdf: "Statement (PDF)",
    pk_h: "Make your passkey", pk_p: "This is how you sign from now on. Your face or finger stays on your device.", pk_two: "Your device asks twice: once to make it, once to try it.", pk_b: "Make my passkey", pk_no: "Not now", pk_stop: "Nothing changed. Purser needs your passkey for this.", pk_x: "Close",
    pl_h: "Small practice invoices", pl_p: "Purser pays the ones it made up to {max} without a signature.", pl_off: "Switch off",
    neg_p: "Two AI agents bargain over an early-payment discount, inside limits the code holds. A made-up supplier, on its own page.", neg_b: "Try it", beta: "Beta",
  },
  nl: {
    h: "Welkom bij Purser", h_n: "Welkom, {name}", p: "Zes korte stappen met verzonnen facturen en testgeld.", all_h: "Dat is Purser.", all_p: "Je zag het lezen, controleren, betalen en tegenhouden. Maak meer oefenfacturen of bekijk je cijfers.", all_home: "Naar Home", all_more: "Meer oefenfacturen",
    n: "{a} van {b} klaar", line_h: "Je eerste stappen", line_b: "Verder", back: "Terug naar je eerste stappen",
    s_time: "Wat kosten facturen je nu?", s_time_p: "Twee antwoorden, dan laat Purser zien wat het bespaart.", s_time_d: "{n} facturen en {h} per maand",
    q_name: "Je bedrijf", q_n: "Hoeveel facturen krijg je?", q_h: "Hoeveel uur kosten ze?", q_week: "per week", q_month: "per maand", q_go: "Opslaan", q_bad: "Vul beide getallen in.", q_change: "Antwoorden wijzigen",
    s_get: "Haal tien oefenfacturen op", s_get_p: "Claude leest ze een voor een. Daarna controleert Purser wat er gelezen is.", s_get_np: "Purser leest ze een voor een en controleert ze.", s_get_b: "Maak tien facturen", s_get_w: "Lezen en controleren", s_get_d: "{n} facturen binnen, {held} tegengehouden",
    s_small: "Laat Purser de kleine betalen", s_small_p: "Tot {max} per stuk. Zet het één keer aan met je passkey; daarna hoeft niemand ze aan te raken.", s_small_b: "Aanzetten en {n} betalen", s_small_b1: "Aanzetten en betalen", s_small_w: "Betalen", s_small_d: "Betaald zonder jouw passkey: {n}", s_small_none: "Er was geen kleine factuur klaar",
    s_held: "Kijk wat Purser tegenhield", s_held_p: "Deze kwam nooit als betaling bij je.", s_held_b: "Bekijk waarom", s_held_d: "Je bekeek een tegengehouden factuur", s_held_none: "Er is niets tegengehouden",
    s_sign: "Teken een grote met Face ID", s_sign_p: "Boven {max} betaalt Purser nooit alleen. Jij tekent voor precies dit bedrag en precies deze rekening.", s_sign_b: "Openen en tekenen", s_sign_d: "Door jou goedgekeurd: {n}", s_sign_none: "Er was geen grote factuur klaar",
    s_saved: "Kijk wat het je bespaarde", s_saved_p: "Je overzicht, met elke factuur erop.", s_saved_b: "Download het overzicht", s_saved_t: "Volg een betaling", s_saved_d: "Je hebt je overzicht",
    ok: "Betaald", needs: "Jouw passkey is nodig", failed: "Niet betaald",
    c_h: "Claude aan het werk", c_on: "Aan", c_off: "Uit", c_unit: "tokens", c_none: "Claude heeft hier nog niets gelezen.", c_miss: "Claude was niet bereikbaar. Purser las deze zelf.", c_offp: "Claude staat hier uit. Purser leest zelf.", c_read: "Facturen lezen", c_decide: "Bepalen wat er moet gebeuren", c_left: "Nog {n} van {b} keer lezen met Claude", c_cost: "Kost ons tot nu toe {amt}", c_tip: "{what}: {n} tokens in {s} s", c_desc: "Tokens van de laatste {n} keer, oudste eerst: {list}.",
    t_h: "Jouw tijd aan facturen", t_ask: "Beantwoord twee vragen en zie wat Purser bespaart.", t_askb: "Beantwoorden", t_none: "Telt vanaf je eerste betaling.", t_none_h: "Nog niet geteld", t_big: "bespaard per maand", t_now: "Nu", t_with: "Met Purser", t_a: "per maand", t_basis1: "Geteld over één factuur.", t_basis: "Geteld over {n} facturen.", t_pdf: "Overzicht (PDF)",
    pk_h: "Maak je passkey", pk_p: "Hiermee teken je voortaan. Je gezicht of vinger blijft op je apparaat.", pk_two: "Je apparaat vraagt het twee keer: één keer om hem te maken, één keer om hem te proberen.", pk_b: "Maak mijn passkey", pk_no: "Niet nu", pk_stop: "Er is niets veranderd. Hiervoor heeft Purser je passkey nodig.", pk_x: "Sluiten",
    pl_h: "Kleine oefenfacturen", pl_p: "Purser betaalt zijn eigen oefenfacturen tot {max} zonder handtekening.", pl_off: "Zet uit",
    neg_p: "Twee AI-agenten onderhandelen over korting voor snel betalen, binnen grenzen die de code bewaakt. Met een verzonnen leverancier, op een eigen pagina.", neg_b: "Proberen", beta: "Bèta",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/**
 * Which steps are done, from what the company's records hold; `marks`: the two only a person can finish (looked, took).
 * Plain JavaScript in one string, as ./sessionWarn.ts does it: a function's own source is rewritten by each bundler, and
 * then the page served is never the page whose fingerprint is published (docs/evidence/approval-page.json).
 */
export const STEPS_DONE_JS = String.raw`(x)=>({time:x.told,get:x.items.length>0,small:x.items.length>0&&(x.alone>0||!x.items.some((i)=>i.small)),held:x.items.length>0&&(!!x.marks.held||!x.items.some((i)=>i.held)),sign:x.items.length>0&&(x.signed>0||!x.items.some((i)=>i.big)),saved:x.items.length>0&&!!x.marks.saved})`;

export const WELCOME_JS = String.raw`
// --- Welcome: the first steps, Claude at work and the time saved (./consoleWelcome.ts) ---------------------------------
const WL_W=` + json(WELCOME_WORDS) + String.raw`;
const wl=(k,v)=>{let s=WL_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const stepsDone=` + STEPS_DONE_JS + String.raw`;
const WL_STEPS=['time','get','small','held','sign','saved'],WL_MAX=50000,WL_CALM=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
const inSandbox=(m)=>!!(m&&m.sandbox&&m.sandbox.on);
// What a person looked at and took, in this browser only: nothing is decided by it.
const wlKey=()=>'purser.cloud.steps.'+(S&&S.slug||'');
const wlMarks=()=>{try{const v=JSON.parse(localStorage.getItem(wlKey())||'{}');return v&&typeof v==='object'?v:{}}catch(e){return {}}};
const wlMark=(k)=>{try{localStorage.setItem(wlKey(),JSON.stringify(Object.assign(wlMarks(),{[k]:true})))}catch(e){}};
/** Minutes as hours: "2 h 20 min", "26 h". */
const hm=(min)=>{const m=Math.max(0,Math.round(min)),h=Math.floor(m/60),u=NL?' u':' h';return m%60===0&&h?h+u:h?h+u+' '+(m%60)+' min':m+' min'};
const wlSoft=(p)=>api(p).catch((e)=>{if(e instanceof Expired)throw e;return null});
const wlSmall=(i)=>i.status==='ready'&&i.currency==='EUR'&&!isCn(i)&&toCents(i.total)<=WL_MAX;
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

// The month before and after, and the statement. T: GET /v1/sandbox/time.
function timeCard(T,o){const box=el('section','card wl-c'),s=T&&T.savings;box.id='time-saved';box.append(el('div','wl-h',[el('h2','',wl('t_h'))]));
  if(!T||!T.told){const a=el('a','btn',wl('t_askb'));a.href='#/welcome';box.append(el('p','',wl('t_ask')),...(o&&o.bare?[]:[a]));return box}
  if(!s||!s.month||!(s.seen.alone+s.seen.signed)){box.append(el('p','wl-top',el('b','wl-big',wl('t_none_h'))),el('p','',wl('t_none')));return box}
  // From ten hours on, whole hours, always rounded down; the bar below is what is left, so the three figures add up.
  const S0=s.month.saved_minutes,sv=S0>=600?Math.floor(S0/60)*60:Math.floor(S0),n=s.seen.alone+s.seen.signed+s.seen.held,top=Math.max(1,s.month.before_minutes);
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
function betaCard(){const a=outLink(wl('neg_b'),'/try/negotiate');a.className='btn';return settingsCard([settingsRow([NL?'Onderhandelagent ':'Negotiation agent ',el('span','wl-beta',wl('beta'))],wl('neg_p'),a)])}

/** The Sandbox page: the practice limit while it is on, and the way to switch it off. Null when it is not on, or cannot be read. */
async function practiceRow(){const s=await engineStatus().catch((e)=>{if(e instanceof Expired)throw e;return null}),l=s&&s.practice_limit;if(!l)return null;
  const b=btn(wl('pl_off')),said=el('div','');said.setAttribute('role','status');const c=el('section','card rows',[el('div','row-s',[el('div','',[el('b','',wl('pl_h')),el('span','m',wl('pl_p',{max:ma(l.currency,l.amount)})),said]),b])]);c.id='practice-limit';
  b.onclick=async()=>{b.disabled=true;try{await api('/v1/sandbox/practice-limit',{method:'POST',body:{on:false}});engineStale();c.remove()}catch(e){b.disabled=false;if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}};return c}

function perPick(label,first){const f=pickOne(label,'gp-n',[['week','q_week'],['month','q_month']].map(([v,k])=>({v,h:wl(k)})),first);f.querySelector('legend').className='vh';return f}
async function welcomeView(){
  const live=running(),m=await me();if(!live())return;if(!inSandbox(m))return go('#/overview');
  title(wl('h'));wlMark('on');
  const steps=el('ol','wl-s'),cc=claudeWork(),side=el('div','wl-side',[cc.el]),headBox=el('div','');let D=null,open=null,busy=false;
  view().replaceChildren(el('div','wl',[headBox,el('div','wl-g',[steps,side])]));
  const read=async()=>{engineStale();const [time,claude,ev,H]=await Promise.all([wlSoft('/v1/sandbox/time'),wlSoft('/v1/sandbox/claude'),wlSoft('/v1/engine/invoices'),wlSoft('/v1/home')]);return {time,claude,items:(ev&&ev.items)||[],H}};
  // While Purser reads, the counter follows Claude's own record of each call.
  const watching=async(run)=>{let on=true;const tick=async()=>{while(on&&live()){await new Promise((ok)=>setTimeout(ok,2000));if(!on||!live())return;const c=await api('/v1/sandbox/claude',{bg:true}).catch(()=>null);if(on&&c&&live())cc.set(c)}};tick();try{return await run()}finally{on=false}};
  const said=()=>{const s=el('div','');s.setAttribute('role','status');return s};
  const fail=(s,e)=>{if(!(e instanceof Expired))s.replaceChildren(note(e.message,'bad'))};
  const inv=(i,right)=>el('div','row-s',[el('div','',[el('b','',String(i.vendor||i.id)),el('span','m',i.held?i.held:i.invoice_no||i.id)]),el('span','amt num',maI(i)),right].filter(Boolean));
  const max=()=>mc('EUR',WL_MAX);
  const BODY={
    time(){const s=said(),T=D.time&&D.time.told,name=el('input','field'),n=el('input','field'),h=el('input','field'),np=perPick(wl('q_n'),T?T.invoices_per:'month'),hp=perPick(wl('q_h'),T?T.hours_per:'month');
      name.value=(ME&&ME.tenant.name)||'';name.maxLength=80;name.id='wl-name';for(const [x,id,v] of [[n,'wl-n',T&&T.invoices],[h,'wl-h',T&&T.hours]]){x.id=id;x.type='text';x.inputMode='decimal';x.autocomplete='off';x.maxLength=6;if(v)x.value=String(v)}
      const go1=btn(wl('q_go'),'primary');go1.type='submit';const lab=(w,x)=>{const l=el('label','',w);l.htmlFor=x.id;return l};
      const f=el('form','wl-q',[el('div','',[lab(wl('q_name'),name),name]),el('div','',[lab(wl('q_n'),n),el('div','wl-in',[n,np])]),el('div','',[lab(wl('q_h'),h),el('div','wl-in',[h,hp])]),el('div','row2',[go1]),s]);
      f.onsubmit=async(e)=>{e.preventDefault();const num=(x)=>Number(x.value.trim().replace(',','.')),a=num(n),b=num(h);if(!(a>=1&&Number.isInteger(a)&&b>0)){s.replaceChildren(note(wl('q_bad'),'bad'));return}
        go1.disabled=true;try{const to=name.value.trim();if(to&&ME&&to!==ME.tenant.name){await api('/v1/company',{method:'POST',body:{name:to}});ME=null;await me()}
          await api('/v1/sandbox/time',{method:'POST',body:{invoices:a,invoices_per:np.value(),hours:b,hours_per:hp.value()}});open=null;await draw(true)}catch(x){go1.disabled=false;fail(s,x)}};return [f]},
    get(){const s=said(),b=btn(wl('s_get_b'),'primary','sparkles');b.id='wl-get';
      b.onclick=async()=>{b.disabled=true;busy=true;s.replaceChildren(el('p','wl-w',[el('i','wl-dot'),wl('s_get_w')]));
        try{const r=await watching(()=>api('/v1/sandbox/generate',{method:'POST',body:{pack:'mixed',n:10}}));if(!r.filed.length&&r.not_filed.length)throw new Error(r.not_filed[0].reason);
          if(!S.via)await engineCall('/v1/engine/sync',{method:'POST'}).catch(()=>null);busy=false;await draw(true)}
        catch(x){b.disabled=false;busy=false;fail(s,x)}};return [el('p','',wl(D.claude&&D.claude.on?'s_get_p':'s_get_np')),el('div','row2',[b]),s]},
    small(){const s=said(),xs=D.items.filter((i)=>i.practice&&wlSmall(i)).slice(0,6),rows=xs.map((i)=>{const st=el('span','st','');st.hidden=true;return {i,st,el:inv(i,st)}});
      if(!xs.length)return null;const b=btn(xs.length===1?wl('s_small_b1'):wl('s_small_b',{n:xs.length}),'primary','scan-face');b.id='wl-small';
      b.onclick=async()=>{b.disabled=true;s.replaceChildren();
        // The owner's switch (POST /v1/sandbox/practice-limit) asks for the passkey; each payment is then the engine's to decide.
        try{await api('/v1/sandbox/practice-limit',{method:'POST',body:{}});
          for(const r of rows){r.st.hidden=false;r.st.replaceChildren(el('i','wl-dot'),wl('s_small_w'));
            const x=await engineCall('/v1/engine/invoices/'+encodeURIComponent(r.i.id)+'/pay',{method:'POST'}).catch((e)=>{if(e instanceof Expired)throw e;return {error:e}});
            const paid=!!x.alone;r.st.className='st'+(paid?' ok':'');r.st.replaceChildren(...(paid?[ic('circle-check'),' ',wl('ok')]:[wl(x.error?'failed':'needs')]));if(x.error)s.replaceChildren(note(x.error.message,'bad'))}
          await engineCall('/v1/engine/sync',{method:'POST'}).catch(()=>null);await new Promise((ok)=>setTimeout(ok,WL_CALM()?0:900));await draw(true)}
        catch(x){b.disabled=false;fail(s,x)}};
      return [el('p','',wl('s_small_p',{max:max()})),el('div','card rows',rows.map((r)=>r.el)),el('div','row2',[b]),s]},
    held(){const xs=D.items.filter(wlHeld),i=xs.find((x)=>(x.findings||[]).some((f)=>/bank_details_changed|possible_fraud|bank_change_language/.test(f.code)))||xs[0];if(!i)return null;
      const a=el('a','btn primary',wl('s_held_b'));a.href='#/invoices/'+encodeURIComponent(i.id);a.id='wl-held';a.onclick=()=>wlMark('held');return [el('p','',wl('s_held_p')),el('div','card rows',[inv({...i,held:heldWhy(i)})]),el('div','row2',[a])]},
    sign(){const i=D.items.filter(wlBig).sort((a,b)=>(b.practice?1:0)-(a.practice?1:0)||toCents(b.total)-toCents(a.total))[0];if(!i)return null;
      const a=el('a','btn primary',[ic('scan-face'),wl('s_sign_b')]);a.href='#/invoices/'+encodeURIComponent(i.id);a.id='wl-sign';return [el('p','',wl('s_sign_p',{max:max()})),el('div','card rows',[inv(i)]),el('div','row2',[a])]},
    saved(){const p=D.H&&(D.H.paid.find((x)=>x.by==='signed'&&x.invoice_id)||D.H.paid.find((x)=>x.invoice_id)),a=p?el('a','btn',wl('s_saved_t')):null;if(a)a.href='#/invoices/'+encodeURIComponent(p.invoice_id);
      const b=wlPdf('primary',()=>{wlMark('saved');draw().catch(()=>{})});b.id='wl-pdf';b.disabled=!(D.time&&D.time.told);return [el('p','',wl('s_saved_p')),el('div','row2',[b,a])]}};
  const DONE={time:()=>{const s=D.time&&D.time.savings,o=s&&s.told;return o?wl('s_time_d',{n:o.invoices_per_month,h:hm(o.minutes_per_month)}):''},get:()=>wl('s_get_d',{n:D.items.length,held:D.items.filter(wlHeld).length}),
    small:()=>D.H&&D.H.totals.alone?wl('s_small_d',{n:D.H.totals.alone}):wl('s_small_none'),held:()=>wlMarks().held?wl('s_held_d'):wl('s_held_none'),sign:()=>D.H&&D.H.totals.signed?wl('s_sign_d',{n:D.H.totals.signed}):wl('s_sign_none'),saved:()=>wl('s_saved_d')};
  async function draw(move){D=await read();if(!live())return;
    const d=wlDone(D.time&&D.time.told,D.items,D.H),n=wlCount(d),all=n===WL_STEPS.length,cur=open||WL_STEPS.find((k)=>!d[k]);
    const link=(k,h,cls)=>{const a=el('a','btn'+cls,wl(k));a.href=h;return a},own=ME&&ME.tenant.name,bar=el('span','wl-prog',WL_STEPS.map((k)=>el('i',d[k]?'on':'')));bar.setAttribute('aria-hidden','true');
    headBox.replaceChildren(el('div','head',[el('div','',[el('h1','',all?wl('all_h'):own?wl('h_n',{name:own}):wl('h')),el('p','lede',wl(all?'all_p':'p'))])]),all?el('div','row2 wl-all',[link('all_home','#/overview',' primary'),link('all_more','#/sandbox','')]):el('div','wl-n',[bar,el('span','',wl('n',{a:n,b:WL_STEPS.length}))]));
    steps.replaceChildren(...WL_STEPS.map((k,x)=>{const now=k===cur,body=now?BODY[k]():null,li=el('li',(d[k]&&!now?'done':now?'now':'')+'',[el('span','wl-i',d[k]&&!now?ic('check'):String(x+1)),el('div','wl-b',[el('h2','',wl('s_'+k)),...(d[k]&&!now?[el('p','wl-d',[DONE[k](),k==='time'?(()=>{const c=el('button','linkish',wl('q_change'));c.type='button';c.onclick=()=>{open='time';draw(true)};return el('span','',[' ',c])})():null])]:[]),...(now&&k==='time'?[el('p','',wl('s_time_p'))]:[]),...(body||[])])]);
      li.id='wl-'+k+'-step';if(now)li.setAttribute('aria-current','step');return li}));
    cc.set(D.claude,D.items.length>0);side.replaceChildren(cc.el,timeCard(D.time,{bare:true}));
    if(move){const c=steps.querySelector('.now');if(c)c.scrollIntoView({block:'nearest',behavior:WL_CALM()?'auto':'smooth'})}}
  await draw()}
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

/* --- Welcome: the steps on the left, Claude and the time beside them -------------------------------------------------------- */
.wl { animation: wl-up .45s cubic-bezier(.2, .7, .2, 1) both; } @keyframes wl-up { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
.wl-n { display: flex; align-items: center; gap: 14px; margin: 0 0 26px; font-size: 15px; } .wl-prog { display: flex; gap: 5px; } .wl-prog i { width: 30px; height: 6px; border-radius: 3px; background: var(--border); transition: background-color .3s; } .wl-prog i.on { background: var(--accent); } .wl-all { margin: 0 0 26px; }
.wl-g { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 28px; align-items: start; } .wl-side { display: grid; gap: 16px; position: sticky; top: 90px; } .signed-in #view .wl-side > .card { margin: 0; }
ol.wl-s { list-style: none; margin: 0; padding: 0; } .wl-s > li { position: relative; display: grid; grid-template-columns: 36px minmax(0, 1fr); gap: 18px; padding: 0 0 26px; } .wl-s > li:not(:last-child)::before { content: ""; position: absolute; left: 17.5px; top: 40px; bottom: 4px; width: 1px; background: var(--border); } .wl-s > li.done:not(:last-child)::before { background: var(--accent); }
.wl-i { display: grid; place-items: center; width: 36px; height: 36px; border-radius: 10px; border: 1px solid var(--border); background: var(--surface); font-weight: 680; font-size: 15px; color: var(--muted); } .wl-s .now .wl-i { background: var(--text); border-color: var(--text); color: var(--bg); } .wl-s .done .wl-i { background: none; border-color: var(--accent); color: var(--accent); } .wl-i svg { display: block; width: 18px; height: 18px; }
.wl-b { min-width: 0; display: grid; gap: 14px; } .wl-b h2 { margin: 0; line-height: 36px; font-size: 18px; letter-spacing: -.015em; } .wl-s li:not(.now, .done) h2 { color: var(--muted); font-weight: 560; } .wl-s .now h2 { font-size: 24px; letter-spacing: -.02em; } .wl-b p { margin: 0; font-size: 16px; max-width: 58ch; } .wl-s .done .wl-b { gap: 0; } .wl-d { color: var(--muted); }
.signed-in #view .wl-b .card { margin: 0; } .wl-b .row2 { display: flex; flex-wrap: wrap; gap: 10px; margin: 0; } .signed-in #view .wl-b .row2 .btn { min-height: 48px; padding: 0 22px; font-size: 16px; } .wl-b .st { display: inline-flex; align-items: center; gap: 7px; min-width: 108px; justify-content: flex-end; } .wl-b .st[hidden] { display: none; } .wl-b .st.ok { color: var(--accent); } .wl-b .st::before { display: none; } .signed-in #view a.wl-back { display: inline-flex; align-items: center; gap: 8px; margin: 0 0 14px; font-weight: 600; }
.wl-q { display: grid; gap: 18px; max-width: 460px; } .wl-q > div { display: grid; gap: 8px; } .wl-q label { margin: 0; font-size: 15px; font-weight: 600; } .wl-q .field { width: 100%; height: 48px; font-size: 17px; } .wl-in { display: grid; grid-template-columns: 120px auto; gap: 12px; justify-content: start; } .wl-in .gp.gp-n label { padding: 0 16px; font-weight: 400; }
.wl-dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; background: var(--accent); animation: wl-beat 1s ease-in-out infinite alternate; } @keyframes wl-beat { from { opacity: .25; transform: scale(.7); } to { opacity: 1; transform: none; } } .wl-w { display: flex; align-items: center; gap: 10px; }

/* Claude at work, and the time: on Welcome, Home and the Sandbox. */
.signed-in #view .wl-c { padding: 20px; display: grid; gap: 14px; align-content: start; } .wl-c[hidden] { display: none !important; } .wl-c > p { margin: 0; font-size: 15px; } .wl-c [hidden] { display: none !important; } .wl-h { display: flex; align-items: center; gap: 10px; } .signed-in #view .wl-h h2 { margin: 0; flex: 1 1 auto; font-size: 16px; } .wl-logo { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 7px; background: #fff; border: 1px solid var(--border); } .wl-logo img { display: block; width: 18px; height: 18px; object-fit: contain; }
.wl-on { display: inline-flex; align-items: center; gap: 7px; font-size: 14px; color: var(--muted); } .wl-on::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--border); } .wl-on.on::before { background: var(--accent); } .wl-top { display: flex; align-items: baseline; flex-wrap: wrap; gap: 0 8px; } .wl-big { font-size: 32px; line-height: 1.15; font-weight: 700; letter-spacing: -.03em; }
.wl-bars { display: flex; align-items: end; gap: 4px; height: 64px; border-bottom: 1px solid var(--border); } .wl-bars span { flex: 0 1 24px; height: 100%; display: flex; align-items: end; } .wl-bars i { width: 100%; border-radius: 4px 4px 0 0; background: var(--ser1); transition: height .5s cubic-bezier(.2, .7, .2, 1); } .wl-bars i.k2 { background: var(--ser2); } .wl-bars span:hover i { opacity: .75; }
.wl-dl { margin: 0; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 14px; font-size: 15px; } .wl-dl dt::before { content: ""; display: inline-block; width: 11px; height: 11px; margin-right: 9px; border-radius: 3px; background: var(--ser1); vertical-align: -1px; } .wl-dl dt.k2::before { background: var(--ser2); } .wl-dl dd { margin: 0; font-weight: 640; text-align: right; }
.wl-r { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 7px 12px; font-size: 15px; } .wl-t { grid-column: 1 / -1; display: block; height: 12px; border-radius: 4px; background: var(--sunken); overflow: hidden; } .wl-t i { display: block; height: 100%; border-radius: 0 4px 4px 0; background: var(--ser1); } .wl-t i.k0 { background: var(--muted); }
.wl-beta { margin-left: 8px; padding: 2px 8px; border: 1px solid var(--accent); border-radius: 6px; color: var(--accent); font-size: 13px; font-weight: 600; }
#td-welcome { margin: 0 0 24px; } #td-welcome .row-s > div { flex: 1 1 auto; }
@media (max-width: 1000px) { .wl-g { grid-template-columns: minmax(0, 1fr); } .wl-side { position: static; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; } }
@media (max-width: 640px) { .wl-side { grid-template-columns: minmax(0, 1fr); } .wl-s > li { grid-template-columns: 30px minmax(0, 1fr); gap: 12px; } .wl-i { width: 30px; height: 30px; border-radius: 8px; } .wl-s > li:not(:last-child)::before { left: 14.5px; top: 34px; } .wl-b h2 { line-height: 30px; } .wl-s .now h2 { font-size: 21px; } .signed-in #view .wl-b .row2 .btn { flex: 1 1 100%; justify-content: center; } .wl-in { grid-template-columns: 96px minmax(0, 1fr); } .wl-in .gp.gp-n label { padding: 0 8px; } .wl-b .st { min-width: 0; } #td-welcome .wl-prog { display: none; }
  .signed-out .auth.start.opening, .signed-in #view .auth.start.opening { grid-template-columns: minmax(0, 1fr); } }
@media (prefers-reduced-motion: reduce) { .auth.start, .auth.start .st-main { transition: none; } .wl, dialog.pkdlg[open], .auth.start.opening .st-card, .auth.start.opening .st-card::after, .wl-dot { animation: none; } .auth.start.opening .st-card::after { display: none; } .wl-bars i, .wl-prog i { transition: none; } }
`;
