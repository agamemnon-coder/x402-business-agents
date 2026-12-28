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
    h: "Welcome to Purser", h_n: "Welcome, {name}", all_h: "That is Purser.", all_p: "You saw it read, check, stop and pay. Make more practice invoices, or look at your figures.", all_home: "Go to Home", all_more: "More practice invoices",
    n: "Step {a} of {b}", line_h: "Your first steps", line_go: "See the next step", line_b: "To your first steps", back: "Back to your first steps",
    s_time: "What do invoices cost you now?", s_time_p: "Two answers, and your report shows the hours Purser saves you.",
    q_n: "How many invoices do you get?", q_h: "How many hours do they take?", q_week: "a week", q_month: "a month", q_go: "Show what it saves me", q_keep: "Save my answers", q_skip: "Skip this", q_ask: "See what it saves me", q_bad: "Fill in both numbers.", q_change: "Change the answers",
    s_get_p: "We start with one small practice invoice. Claude reads it, and Purser's own code checks it.", s_get_np: "We start with one small practice invoice. Purser reads it and checks it.", s_get_b: "Bring in one invoice", s_get_w: "Reading and checking",
    s_small: "Let Purser pay the small ones", s_small_p: "{n} invoices of at most {max}. Switch it on once with your passkey, and Purser pays them itself.", s_small_b: "Switch on and pay {n}", s_small_b1: "Switch on and pay it", s_left_fx: "Not paid by Purser itself: {n}. Paying takes a currency exchange, so it waits for your Face ID.", s_left: "Not paid by Purser itself: {n}. It waits for your Face ID.",
    s_held: "Purser stopped this one", s_held_p: "{why}. Nothing is paid while it is stopped.", s_held_b: "See what to do",
    s_sign: "This one waits for you", s_sign_p: "It is above {max}, so it waits for your signature. You sign this exact amount to this exact account.", s_sign_b: "Open and sign",
    s_saved: "See what it saves you", s_saved_p: "Your statement has every invoice on it.", s_saved_b: "Download the statement", s_saved_t: "Follow a payment",
    c_h: "Claude at work", c_on: "On", c_off: "Off", c_unit: "tokens", c_unit_part: "tokens, newest calls only", c_none: "Claude has read nothing here yet.", c_miss: "Claude could not be reached. Purser's own reader read these.", c_offp: "Claude is off here. Purser's own reader does the reading.", c_read: "Reading invoices", c_decide: "Deciding what to do", c_left: "{n} of {b} Claude reads left", c_tip: "{what}: {n} tokens in {s} s", c_desc: "Tokens of the last {n} calls, oldest first: {list}.",
    t_h: "Your time on invoices", t_ask: "Answer two questions and see what Purser saves.", t_askb: "Go to the two questions", t_none: "Counted once five of your own invoices are finished and one is paid.", t_none_h: "Not counted yet", t_big: "saved a month, estimate", t_practice: "Practice invoices only: they do not show your own month.", t_now: "Now", t_with: "With Purser", t_a: "a month", t_basis: "Counted from {n} invoices.", t_part: "Counted from your newest {n} invoices.", t_pdf: "Statement (PDF)",
    pk_h: "Make your passkey", pk_p: "From now on you log in with your face, your finger or a PIN. It stays on your device.", pk_two: "Your device asks twice now. For your first payment you make one more, only for signing.", pk_b: "Make my passkey", pk_no: "Not now", pk_stop: "Nothing changed. Purser needs your passkey for this.", pk_x: "Close",
    pl_h: "Small practice invoices", pl_p: "Purser pays the ones it made up to {max} without a signature.", pl_off: "Switch off",
    neg_p: "Two AI agents bargain over an early-payment discount, inside limits the code holds. A made-up supplier, on its own page.", neg_b: "Try it", beta: "Beta",
    core: "Purser reads your invoices and pays the small ones. The big ones wait for your Face ID. What looks wrong, it stops.", f_n: "We get", f_n2: "invoices", f_h: "They take us", f_h2: "hours",
    s_small_p1: "One invoice of at most {max}. Switch it on once with your passkey, and Purser pays it itself.", s_sign_p2: "Purser does not pay this one alone. You sign this exact amount to this exact account.", s_saved_h: "Estimate: that saves you {h} a month", pl_co: "Test money", pl_n: "{a} of {b}",
    pl_small: "Small invoices", pl_pays: "Not switched on yet", pl_stop: "Stopped", pl_sign: "Your Face ID signs", pl_saved: "Saved", pl_month: "a month, estimate",
    co_ph: "Your company", co_ask: "Put your name on it", co_l: "Your company's name", co_save: "Save",
    pl_paid: "paid", l_pays: "Purser pays", l_pays_p: "Practice invoices up to {max}. Nobody has to touch them.", l_pays_off: "Nothing yet. Switch it on, and Purser pays practice invoices up to {max}.", l_sign: "You sign", l_sign_p: "Everything else. Only your Face ID can approve it.", l_sign_off: "Every payment, for now. Only your Face ID can approve it.", l_stop: "Purser stops",
    l_stop_p: "Something is wrong. Look at it first.", l_all: "See all {n}", r_paying: "Paying", r_paid: "Paid", r_sign: "Waits for Face ID", r_ready: "Ready to pay", n_wait: "{n} waiting", n_paid: "{n} paid",
    r_way: "On its way", r_signed: "Signed and paid",
    all_h2: "That was the start.", all_p2: "You skipped a step or more. They are under Show everything: pick one whenever you like.", s_skipped: "Skipped", s_on_p: "One small practice invoice waits. Purser may pay it by itself now.", s_on_b: "Let Purser pay it", pl_on: "Switched on",
    w_sign: "This one waits for a signature", w_sign_p: "In your company somebody else signs. They open it here and use their passkey.", w_small_p: "Whoever approves payments in your company switches this on, once, with their passkey.", w_pay_p: "Somebody who may put payments forward lets Purser pay it.", w_look_p: "With your role you look along. Somebody who works with the invoices brings one in.",
    e_429: "That is a lot of practice invoices for one hour. Wait a little and try again.", e_403: "Your role does not allow this. Ask the owner of your company.", e_stop: "All payments are stopped in your company. Start them again at the top of the page first.", s_odd: "It came in, but Purser stopped it: {why}.", s_odd_b: "Look at it", s_mine: "Your own invoice came in",
    more: "Show everything", skip1: "Skip this step", s_first: "Purser read it", s_first_p: "{who} asks for {amt}. Purser found nothing wrong with it.", s_first_b: "Now one with a trap", s_first_l: "Look at the invoice", s_trap: "Now one with a trap", s_trap_p: "It asks to be paid to another bank account than the supplier's own. See whether Purser notices.", s_trap_b: "Bring in the trap", s_big: "Now one for you", s_big_p: "An invoice above {max}. Purser may not pay it alone, so it waits for you.", s_big_b: "Bring it in", s_pass: "The first time you make your passkey there. It takes a minute.", s_one: "Let Purser pay one", s_one_p: "A small practice invoice, at most {max}. You say yes once, and Purser pays it.", s_one_b: "Bring in a small one",
    s_own: "Now one of your own", s_own_p: "Purser reads it and checks it like the others. It never pays a real account in the pilot.", s_own_mail: "Or mail it to", s_own_list: "Import your supplier list", s_own_l: "Then Purser also checks the bank account.", s_own_got: "Your own invoice is checked", s_own_b: "See what Purser says", pl_own: "Not open yet",
  },
  nl: {
    h: "Welkom bij Purser", h_n: "Welkom, {name}", all_h: "Dat is Purser.", all_p: "Je zag het lezen, controleren, tegenhouden en betalen. Maak meer oefenfacturen of bekijk je cijfers.", all_home: "Naar Start", all_more: "Meer oefenfacturen",
    n: "Stap {a} van {b}", line_h: "Je eerste stappen", line_go: "Bekijk de volgende stap", line_b: "Naar je eerste stappen", back: "Terug naar je eerste stappen",
    s_time: "Wat kosten facturen je nu?", s_time_p: "Twee antwoorden, en je rapport laat zien hoeveel uur Purser je scheelt.",
    q_n: "Hoeveel facturen krijg je?", q_h: "Hoeveel uur kosten ze?", q_week: "per week", q_month: "per maand", q_go: "Laat zien wat het scheelt", q_keep: "Bewaar mijn antwoorden", q_skip: "Sla dit over", q_ask: "Bekijk wat het scheelt", q_bad: "Vul beide getallen in.", q_change: "Antwoorden wijzigen",
    s_get_p: "We beginnen met één kleine oefenfactuur. Claude leest hem en de code van Purser controleert hem.", s_get_np: "We beginnen met één kleine oefenfactuur. Purser leest en controleert hem.", s_get_b: "Haal één factuur op", s_get_w: "Lezen en controleren",
    s_small: "Laat Purser de kleine betalen", s_small_p: "{n} facturen van hoogstens {max}. Zet het één keer aan met je passkey, en Purser betaalt ze zelf.", s_small_b: "Aanzetten en {n} betalen", s_small_b1: "Aanzetten en betalen", s_left_fx: "Niet door Purser zelf betaald: {n}. Hiervoor moet valuta worden gewisseld, dus dit wacht op je Face ID.", s_left: "Niet door Purser zelf betaald: {n}. Dit wacht op je Face ID.",
    s_held: "Deze hield Purser tegen", s_held_p: "{why}. Er wordt niets betaald zolang hij stilstaat.", s_held_b: "Bekijk wat je moet doen",
    s_sign: "Deze wacht op jou", s_sign_p: "Het bedrag is hoger dan {max}, dus hij wacht op jou. Jij tekent voor precies dit bedrag en precies deze rekening.", s_sign_b: "Openen en tekenen",
    s_saved: "Kijk wat het je bespaart", s_saved_p: "In je overzicht staat elke factuur.", s_saved_b: "Download het overzicht", s_saved_t: "Volg een betaling",
    c_h: "Claude aan het werk", c_on: "Aan", c_off: "Uit", c_unit: "tokens", c_unit_part: "tokens, alleen de nieuwste keren", c_none: "Claude heeft hier nog niets gelezen.", c_miss: "Claude was niet bereikbaar. Purser las deze zelf.", c_offp: "Claude staat hier uit. Purser leest zelf.", c_read: "Facturen lezen", c_decide: "Bepalen wat er moet gebeuren", c_left: "Nog {n} van {b} keer lezen met Claude", c_tip: "{what}: {n} tokens in {s} s", c_desc: "Tokens van de laatste {n} keer, oudste eerst: {list}.",
    t_h: "Jouw tijd aan facturen", t_ask: "Beantwoord twee vragen en zie wat Purser bespaart.", t_askb: "Naar de twee vragen", t_none: "Telt zodra vijf eigen facturen klaar zijn en er één is betaald.", t_none_h: "Nog niet geteld", t_big: "bespaard per maand, schatting", t_practice: "Alleen oefenfacturen: die zeggen niets over je eigen maand.", t_now: "Nu", t_with: "Met Purser", t_a: "per maand", t_basis: "Geteld over {n} facturen.", t_part: "Geteld over je nieuwste {n} facturen.", t_pdf: "Overzicht (PDF)",
    pk_h: "Maak je passkey", pk_p: "Voortaan log je in met je gezicht, je vinger of een pincode. Die blijft op je apparaat.", pk_two: "Je apparaat vraagt het nu twee keer. Voor je eerste betaling maak je er nog een, alleen om te tekenen.", pk_b: "Maak mijn passkey", pk_no: "Niet nu", pk_stop: "Er is niets veranderd. Hiervoor heeft Purser je passkey nodig.", pk_x: "Sluiten",
    pl_h: "Kleine oefenfacturen", pl_p: "Purser betaalt zijn eigen oefenfacturen tot {max} zonder handtekening.", pl_off: "Zet uit",
    neg_p: "Twee AI-agenten onderhandelen over korting voor snel betalen, binnen grenzen die de code bewaakt. Met een verzonnen leverancier, op een eigen pagina.", neg_b: "Proberen", beta: "Bèta",
    core: "Purser leest je facturen en betaalt de kleine. De grote wachten op jouw Face ID. Wat niet klopt, houdt het tegen.", f_n: "Wij krijgen", f_n2: "facturen", f_h: "Ze kosten ons", f_h2: "uur",
    s_small_p1: "Eén factuur van hoogstens {max}. Zet het één keer aan met je passkey, en Purser betaalt die zelf.", s_sign_p2: "Deze betaalt Purser niet alleen. Jij tekent voor precies dit bedrag en precies deze rekening.", s_saved_h: "Schatting: dat scheelt je {h} per maand", pl_co: "Testgeld", pl_n: "{a} van {b}",
    pl_small: "Kleine facturen", pl_pays: "Nog niet aangezet", pl_stop: "Tegengehouden", pl_sign: "Jouw Face ID tekent", pl_saved: "Bespaard", pl_month: "per maand, schatting",
    co_ph: "Jouw bedrijf", co_ask: "Zet je naam erop", co_l: "De naam van je bedrijf", co_save: "Bewaar",
    pl_paid: "betaald", l_pays: "Purser betaalt", l_pays_p: "Oefenfacturen tot {max}. Niemand hoeft ze aan te raken.", l_pays_off: "Nog niets. Zet het aan, dan betaalt Purser oefenfacturen tot {max}.", l_sign: "Jij tekent", l_sign_p: "Al het andere. Alleen jouw Face ID keurt het goed.", l_sign_off: "Voorlopig elke betaling. Alleen jouw Face ID keurt het goed.", l_stop: "Purser stopt",
    l_stop_p: "Er klopt iets niet. Kijk er eerst naar.", l_all: "Bekijk alle {n}", r_paying: "Betalen", r_paid: "Betaald", r_sign: "Wacht op Face ID", r_ready: "Klaar om te betalen", n_wait: "{n} wachten", n_paid: "{n} betaald",
    r_way: "Onderweg", r_signed: "Getekend en betaald",
    all_h2: "Dat was het begin.", all_p2: "Je sloeg een of meer stappen over. Ze staan onder Laat alles zien: kies er een wanneer je wilt.", s_skipped: "Overgeslagen", s_on_p: "Er wacht één kleine oefenfactuur. Purser mag die nu zelf betalen.", s_on_b: "Laat Purser hem betalen", pl_on: "Staat aan",
    w_sign: "Deze wacht op een handtekening", w_sign_p: "In jouw bedrijf tekent iemand anders. Die opent hem hier en gebruikt zijn passkey.", w_small_p: "Wie in jouw bedrijf betalingen goedkeurt, zet dit één keer aan met een passkey.", w_pay_p: "Iemand die betalingen mag klaarzetten, laat Purser hem betalen.", w_look_p: "Met jouw rol kijk je mee. Iemand die met de facturen werkt, haalt er een op.",
    e_429: "Dat zijn veel oefenfacturen voor één uur. Wacht even en probeer het opnieuw.", e_403: "Met jouw rol mag dit niet. Vraag het de eigenaar van je bedrijf.", e_stop: "Alle betalingen staan stil in je bedrijf. Zet ze eerst bovenaan de pagina weer aan.", s_odd: "Hij is binnen, maar Purser hield hem tegen: {why}.", s_odd_b: "Bekijk hem", s_mine: "Je eigen factuur is binnen",
    more: "Laat alles zien", skip1: "Sla deze stap over", s_first: "Purser heeft hem gelezen", s_first_p: "{who} vraagt {amt}. Purser vond er niets verkeerds aan.", s_first_b: "Nu een met een valstrik", s_first_l: "Bekijk de factuur", s_trap: "Nu een met een valstrik", s_trap_p: "Hij wil betaald worden op een andere rekening dan die van de leverancier. Kijk of Purser het ziet.", s_trap_b: "Haal de valstrik op", s_big: "Nu een voor jou", s_big_p: "Een factuur boven {max}. Purser mag die niet alleen betalen, dus hij wacht op jou.", s_big_b: "Haal hem op", s_pass: "De eerste keer maak je daar je passkey. Dat duurt een minuut.", s_one: "Laat Purser er een betalen", s_one_p: "Een kleine oefenfactuur, hoogstens {max}. Jij zegt één keer ja, en Purser betaalt hem.", s_one_b: "Haal een kleine op",
    s_own: "Nu een van jezelf", s_own_p: "Purser leest en controleert hem net als de andere. In de pilot betaalt het nooit naar een echte rekening.", s_own_mail: "Of mail hem naar", s_own_list: "Importeer je leverancierslijst", s_own_l: "Dan controleert Purser ook het rekeningnummer.", s_own_got: "Je eigen factuur is gecontroleerd", s_own_b: "Kijk wat Purser zegt", pl_own: "Nog niet open",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/**
 * Which steps are done, from what the company's records hold; `marks`: what only a person can finish (looked at the one
 * Purser stopped, opened their own). A step somebody skipped is not done: it is kept apart (wlSkip), and stays open to them.
 * Plain JavaScript in one string, as ./sessionWarn.ts does it: a function's own source is rewritten by each bundler, and
 * then the page served is never the page whose fingerprint is published (docs/evidence/approval-page.json).
 */
export const STEPS_DONE_JS = String.raw`(x)=>{const any=x.items.length>0;return {get:any,held:any&&!!x.marks.held,sign:x.signed>0,small:x.alone>0,own:!!x.marks.own&&x.items.some((i)=>i.own)}}`;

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
const WL_STEPS=['get','held','sign','small','own'],WL_MAX=50000,WL_CALM=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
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
${/* What the engine left for a person although the switch is on, with why when it is the currency (src/ap/pay.ts AloneDeclined). */""}
const wlLeft=(rs)=>{const fx=rs.filter((r)=>r.alone_declined&&r.alone_declined.by==='cash').length;return [['s_left_fx',fx],['s_left',rs.length-fx]].filter((x)=>x[1]).map(([k,n])=>note(wlw(k,{n}),'info'))};
const wlSmall=(i)=>i.status==='ready'&&wlSize(i);
const wlBig=(i)=>['ready','waiting_cfo'].includes(i.status)&&!isCn(i)&&!wlSmall(i);
const wlHeld=(i)=>['needs_review','needs_vendor','blocked'].includes(i.status)&&!ownPay(i);
${/* One of the company's own (./consolePaidElsewhere.ts): it has an answer of its own, or a person closed it as paid. */""}
const wlOwn=(i)=>!i.practice&&(!!ownSays(i)||i.status==='paid_elsewhere'||i.id===wlMarks().own_id);
const wlDone=(items,H)=>stepsDone({items:items.map((i)=>({own:wlOwn(i)})),alone:H?H.totals.alone:0,signed:H?H.totals.signed:0,marks:wlMarks()});
const wlCount=(d)=>WL_STEPS.filter((k)=>d[k]).length;
${/* Skipped, in this browser: neither done nor asked again, and one press away in the list. */""}
const wlSkip=(d)=>{const m=wlMarks();return Object.fromEntries(WL_STEPS.filter((k)=>!d[k]&&m['no_'+k]).map((k)=>[k,true]))},wlNext=(d)=>{const s=wlSkip(d);return WL_STEPS.find((k)=>!d[k]&&!s[k])};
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
    if(!hasPasskeys()){b.disabled=true;status.append(note(t('cs.no_passkeys_short'),'bad'))}
    const d=el('dialog','pkdlg',[x,el('span','pk-ic',ic('scan-face')),el('h2','',wlp('pk_h')),el('p','',wlp('pk_p')),el('p','',wlp('pk_two')),consentBox(b),status,el('div','pk-b',[b,not])]);d.setAttribute('aria-label',wlp('pk_h'));
    x.onclick=not.onclick=()=>d.close();
    d.onclose=()=>{d.remove();wlPk=null;if(!made)no(new Error(wlp('pk_stop')))};
    b.onclick=async()=>{b.disabled=true;status.replaceChildren(note(t('cs.follow_device')));
      try{const m=await me(),e=await api('/v1/users/'+encodeURIComponent(m.user.id)+'/enrolment',{method:'POST',stepped:true});
        const r=await enrolPasskey({slug:S.slug,name:(m.user.display_name||t('cs.owner'))+' · '+S.slug,enrolment_id:e.enrolment_id,token:e.token,phone:how.phone,kept:how,session:true});
        S={token:r.session,exp:Date.now()+r.expires_in*1000-5000,slug:S.slug};save(S);ME=null;made=true;${/* The language they read this in is theirs from now on, on their next device too. */""}await api('/v1/me/language',{method:'POST',body:{language:L.lang}}).catch(()=>{});await me().catch(()=>{});done();d.close()}
      catch(e){b.disabled=false;if(e instanceof Expired){d.close();return}status.replaceChildren(...passkeyFail(e,b,how))}};
    document.body.append(d);d.showModal()})}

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
function timeCard(T,o){const box=el('section','card wl-c'),s=T&&T.savings;box.id='time-saved';box.append(el('div','wl-h',[el('h2','',wlw('t_h'))]));
  if(!T||!T.told){const a=el('a','btn',wlw('t_askb'));a.href='#/welcome?ask=time';box.append(el('p','',wlw('t_ask')),...(o&&o.bare?[]:[a]));return box}
  if(!s||!s.month||!(s.seen.alone+s.seen.signed)){box.append(el('p','wl-top',el('b','wl-big',wlw('t_none_h'))),el('p','',wlw(s&&s.basis==='practice'&&s.rows.length?'t_practice':'t_none')),...(s&&s.rows.length&&!(o&&o.bare)?[wlPdf('')]:[]));return box}
  const sv=wlHours(s.month.saved_minutes),n=s.seen.alone+s.seen.signed+s.seen.unsaid+s.seen.failed+s.seen.held+s.seen.checked,top=Math.max(1,s.month.before_minutes);
  const row=(k,v,cls)=>{const i=el('i',cls);i.style.width=Math.max(1,v/top*100).toFixed(1)+'%';return el('div','wl-r',[el('span','',wlw(k)),el('b','num',hm(v)),el('span','wl-t',i)])};
  box.append(el('p','wl-top',[el('b','wl-big num',hm(sv)),' ',el('span','',wlw('t_big'))]),row('t_now',s.month.before_minutes,'k0'),row('t_with',s.month.before_minutes-sv,'k1'),el('p','',s.partial?wlw('t_part',{n:new Intl.NumberFormat(NL?'nl-NL':'en-GB').format(s.seen.total)}):wlw('t_basis',{n})),...(o&&o.bare?[]:[wlPdf('')]));
  return box}
function wlPdf(cls,after){const b=btn(wlw(cls?'s_saved_b':'t_pdf'),cls,'download');b.onclick=async()=>{b.disabled=true;try{await download('/v1/sandbox/time.pdf?lang='+L.lang,'purser-hours-saved.pdf');if(after)after()}catch(e){if(!(e instanceof Expired))b.after(note(e.message,'bad'))}finally{b.disabled=false}};return b}
${/** The line on Home that leads back to the first steps, until they are done. */""}
function welcomeLine(items,H){const d=wlDone(items,H),next=wlNext(d);
  ${/* While its own invoices cannot come in yet there is nothing to go on with: the Welcome page says why. */""}
  if(!next||(next==='own'&&agClosed(ME)))return null;const a=el('a','btn primary',wlw('line_go'));a.href='#/welcome';
  const bar=el('span','wl-prog',WL_STEPS.map((k)=>el('i',k===next?'at':d[k]?'on':'')));bar.setAttribute('aria-hidden','true');
  const c=el('div','td-way',[el('div','',[el('b','',wlw('line_h')),el('span','m',wlw('n',{a:WL_STEPS.indexOf(next)+1,b:WL_STEPS.length}))]),bar,a]);c.id='td-welcome';return c}
${/** From an invoice's page back to the steps, while they go on. */""}
const wlOn=()=>{const k=wlMarks();return inSandbox(ME)&&k.on&&!k.all};
const wlBack=()=>{const a=el('a','back wl-back',[ic('arrow-left'),' '+wlw('back')]);a.href='#/welcome';return a};

${/** Settings, Beta: the negotiation agent on its own page of the demo (cloud/src/try/negotiatePage.ts). Nothing of this company goes there. */""}
function betaCard(){const a=outLink(wlw('neg_b'),'/try/negotiate');a.className='btn';return settingsCard([settingsRow(el('span','',[NL?'Onderhandelagent ':'Negotiation agent ',el('span','wl-beta',wlw('beta'))]),wlw('neg_p'),a)])}

${/** The Sandbox page: the practice limit while it is on, and the way to switch it off. Null when it is not on, or cannot be read. */""}
async function practiceRow(){const s=await engineStatus().catch((e)=>{if(e instanceof Expired)throw e;return null}),l=s&&s.practice_limit;if(!l)return null;
  const b=btn(wlw('pl_off')),said=el('div','');said.setAttribute('role','status');const c=el('section','card rows',[el('div','row-s',[el('div','',[el('b','',wlw('pl_h')),el('span','m',wlw('pl_p',{max:ma(l.currency,l.amount)})),said]),b])]);c.id='practice-limit';
  b.onclick=async()=>{b.disabled=true;try{await api('/v1/sandbox/practice-limit',{method:'POST',body:{on:false}});engineStale();c.remove()}catch(e){b.disabled=false;if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}};return c}

${/** Which of the three lanes an invoice is in: Purser pays it, you sign it, or Purser stopped it. Null: none (a credit note, one nobody pays). */""}
function wlLane(i,by){if(wlHeld(i))return 'stop';if(i.status==='paid')return (by[i.id]||(wlSize(i)?'alone':'signed'))==='alone'?'pays':'sign';return wlSmall(i)?'pays':wlBig(i)?'sign':null}
const wlFraud=(i)=>(i.findings||[]).some((f)=>/bank_details_changed|possible_fraud|bank_change_language/.test(f.code));
const wlSum=(xs)=>mc('EUR',xs.reduce((n,i)=>n+toCents(i.total),0));

${/**
 * The three lanes: the rule of each, how many are in it, and each invoice with why it stands there. set() draws them
 * again; one that was not there before comes in. busy: the ids being paid now.
 */""}
function wlLanes(){
  const box=el('div','wl-lanes'),seen=new Set();let first=true;
  const DEF=[['stop','l_stop'],['sign','l_sign'],['pays','l_pays']];
  const rule=(w,on)=>wlw(w==='l_stop'?'l_stop_p':w+(on?'_p':'_off'),{max:wlMax()});
  ${/** on: the practice limit is on, so Purser pays the small ones; off, everything that is paid waits for a signature. */""}
  return {el:box,set(items,H,on,busy){const by=Object.fromEntries(((H&&H.paid)||[]).filter((x)=>x.invoice_id).map((x)=>[x.invoice_id,x.by])),at=(H&&H.stands)||{},L={pays:[],sign:[],stop:[]};
    for(const i of items){const k=wlLane(i,by);if(k)L[k].push(i)}
    L.stop.sort((a,b)=>(wlFraud(b)?1:0)-(wlFraud(a)?1:0));L.sign.sort((a,b)=>(a.status==='paid'?1:0)-(b.status==='paid'?1:0)||toCents(b.total)-toCents(a.total));
    const says=(k,i)=>k==='stop'?heldWhy(i):i.status==='paid'?wlw(k==='sign'?'r_signed':'r_paid'):busy&&busy.has(i.id)?wlw('r_paying'):['ready','waiting_cfo'].includes(i.status)&&(billOpen(i)&&!TD_ON.includes(at[i.id])||at[i.id]==='unfinished')?td('at_unfinished'):wlw(TD_ON.includes(at[i.id])?'r_way':i.status==='ready'?'r_ready':'r_sign');
    ${/** The number of a lane is the one Home has: stopped, waiting for Face ID, paid. What is only ready is a row, and in no number. */""}
    const count=(k,xs)=>{const n=k==='stop'?xs.length:xs.filter((i)=>k==='sign'?i.status==='waiting_cfo'&&!TD_ON.includes(at[i.id]):i.status==='paid').length;return !n?'':k==='stop'?String(n):wlw(k==='sign'?'n_wait':'n_paid',{n})};
    box.replaceChildren(...DEF.map(([k,w])=>{const xs=L[k],rows=xs.slice(0,4).map((i)=>{const fresh=!first&&!seen.has(i.id),paid=i.status==='paid';
        const a=el('a','wl-row'+(fresh?' in':''),[el('span','wl-rm',[el('b','',String(i.vendor||i.id)),el('span','wl-why'+(paid?' ok':''),[busy&&busy.has(i.id)?el('i','wl-dot'):paid?ic('check'):null,says(k,i)])]),el('span','num',maI(i))]);
        a.href='#/invoices/'+encodeURIComponent(i.id);if(k==='stop')a.onclick=()=>wlMark('held');return a});
      if(xs.length>4){const a=el('a','wl-row wl-more',[wlw('l_all',{n:xs.length}),ic('arrow-right')]);a.href=k==='stop'?'#/invoices?f=held':'#/invoices';rows.push(a)}
      const s=el('section','wl-lane l-'+k,[el('div','wl-lh',[el('h2','',wlw(w)),el('b','num',count(k,xs))]),el('p','',rule(w,on)),el('div','wl-rows',rows)]);s.id='wl-lane-'+k;return s}));
    for(const i of items)seen.add(i.id);first=false}}}
${/** The limit in whole euros, as people say it. */""}
const wlMax=()=>mc('EUR',WL_MAX).replace(/[.,]00$/,'');

${/** A key made in a batch is called "Pilot 07" until its firm says its name: that is nobody's name, so it is never engraved. */""}
const wlNamed=(n)=>!!n&&!/^Pilot \d{2,4}$/.test(String(n).trim()),wlFirm=(n)=>n?String(n):wlp('co_ph');
${/** The firm's own card (./agentCardArt.ts, the shapes already in the page), with its name on it, and under it what is at hand. */""}
function wlCard(){
  const NS='http://www.w3.org/2000/svg',mk=(t,at,kids)=>{const e=document.createElementNS(NS,t);for(const k in at)e.setAttribute(k,at[k]);e.append(...(kids||[]));return e},u=(id,at)=>mk('use',{href:'#pc-'+id,...at});
  const who=mk('text',{x:32,y:50,fill:'#0b1c2c',class:'wl-cn'}),test=mk('text',{x:32,y:236,fill:'#46596a',class:'wl-ct'});test.textContent=wlw('pl_co');
  const svg=mk('svg',{viewBox:'0 0 428 270','aria-hidden':'true'},[u('ground'),u('rel-lines',{stroke:'url(#pc-i-aurora)'}),u('frame'),u('word'),who,test]),mid=el('div','wl-pl'),box=el('div','wl-card',[el('div','wl-cv',svg),mid]);
  return {el:box,name(v){const s=v.length>42?v.slice(0,41).trimEnd()+'\u2026':v;who.textContent=s;who.style.fontSize=Math.max(12,Math.min(22,286/(s.length*.56))).toFixed(1)+'px'},
    ${/** What is at hand, under the card: a line, the thing itself, a line with an icon. Nothing: the card alone. */""}
    say(top,big,sub,icon,cls){mid.className='wl-pl'+(cls?' '+cls:'');mid.hidden=!big;mid.replaceChildren(...(big?[el('span','wl-p1',top||' '),el('b','num',big),el('span','wl-p2',[icon?ic(icon):null,sub])]:[]))},
    busy(v){box.classList.toggle('busy',v)},
    ${/** No name yet: the card itself is the button that asks for it. save: sends the name; null when the firm has one. */""}
    ask(save){const old=box.querySelector('.wl-ask');if(!save){if(old)old.remove();return}if(old)return;
      const b=el('button','wl-ask',el('span','',wlw('co_ask')));b.type='button';b.id='wl-co';mid.before(b);
      b.onclick=()=>{const x=el('input','field'),ok=btn(wlw('co_save'),'primary'),s=el('div','wl-said');x.id='wl-name';x.type='text';x.maxLength=80;x.autocomplete='organization';x.setAttribute('aria-label',wlw('co_l'));x.placeholder=wlw('co_l');ok.type='submit';s.setAttribute('role','status');
        const f=el('form','wl-ask wl-askf',[x,ok,s]);x.oninput=()=>{who.textContent=x.value||wlp('co_ph');this.name(who.textContent)};
        f.onsubmit=async(e)=>{e.preventDefault();const v=x.value.trim();if(!v){x.focus();return}ok.disabled=true;try{await save(v);f.remove()}catch(y){ok.disabled=false;if(!(y instanceof Expired))s.replaceChildren(note(y.message,'bad'))}};
        b.replaceWith(f);x.focus()}}}}
${/** The two questions as sentences one fills in: here, and at the end of the pilot (./consoleClosing.ts). */""}
function wlTwo(T){
  const field=(id,v,label)=>{const x=el('input','field');x.id=id;x.type='text';x.autocomplete='off';x.inputMode='decimal';x.maxLength=6;x.setAttribute('aria-label',label);if(v)x.value=String(v);return x};
  const per=(label,v)=>{const x=el('select','field',[['week','q_week'],['month','q_month']].map(([k,w])=>{const o=el('option','',wlw(w));o.value=k;return o}));x.value=v||'month';x.setAttribute('aria-label',label);return x};
  const n=field('wl-n',T&&T.invoices,wlw('q_n')),h=field('wl-h',T&&T.hours,wlw('q_h')),np=per(wlw('q_n'),T&&T.invoices_per),hp=per(wlw('q_h'),T&&T.hours_per),${/* "1.000" is a thousand, "2,5" two and a half. */""}num=(x)=>{const v=x.value.trim();return Number(/^[1-9]\d{0,2}([.,]\d{3})+$/.test(v)?v.replace(/[.,]/g,''):v.replace(',','.'))},nOk=()=>num(n)>=1&&Number.isInteger(num(n));
  return {rows:[el('p','',[wlw('f_n'),' ',n,' '+wlw('f_n2')+' ',np]),el('p','',[wlw('f_h'),' ',h,' '+wlw('f_h2')+' ',hp])],ok:()=>nOk()&&num(h)>0,first:()=>nOk()?h:n,
    send:()=>api('/v1/sandbox/time',{method:'POST',body:{invoices:num(n),invoices_per:np.value,hours:num(h),hours_per:hp.value}})}}
async function welcomeView(){
  const live=running(),m=await me();if(!live())return;if(!inSandbox(m))return go('#/overview');
  title(wlw('h'));wlMark('on');
  ${/* Shown once: to somebody who came in with the pilot key alone, and has not seen it in this browser. */""}
  const first=PO||(S.via==='starter'&&!wlMarks().opened?pwOpening():null);
  const prog=el('div','wl-at'),now=el('div','wl-now'),cc=claudeWork(),strip=el('div','wl-strip'),mineBox=el('div','wl-mine'),seal=wlCard(),lanes=wlLanes(),side=el('div','wl-side');let D=null,open=null,fresh=null;now.id='wl-now';
  const more=el('details','wl-all-of',[el('summary','',[ic('chevron-down'),wlw('more')]),side,lanes.el,mineBox,strip]);more.id='wl-more';
  view().replaceChildren(...(seenBefore?[note(huw('o_seen',{when:stamp(seenBefore)}),'warn')]:[]),el('div','wl',[el('div','wl-hero',[el('div','wl-main',[prog,now]),seal.el]),more]));
  const read=async()=>{engineStale();const [time,claude,ev,H,eng]=await Promise.all([wlSoft('/v1/sandbox/time'),wlSoft('/v1/sandbox/claude'),wlSoft('/v1/engine/invoices'),wlSoft('/v1/home'),engineStatus().catch((e)=>{if(e instanceof Expired)throw e;return null})]);return {time,claude,lost:!ev,items:(ev&&ev.items)||[],H,on:!!(eng&&eng.practice_limit)}};
  const name=()=>wlFirm(ME&&ME.tenant.name);
  const said=()=>{const s=el('div','wl-said');s.setAttribute('role','status');return s};
  const fail=(s,e)=>{if(!(e instanceof Expired))s.replaceChildren(note(wlSays(e),'bad'))};
  ${/* What this person may do here: bring invoices in and put a payment forward, or approve one. Somebody with the pilot key alone is its owner to be. */""}
  const sc=()=>(ME&&ME.scopes)||[],works=()=>S.via==='starter'||sc().includes('admin')||sc().includes('ap'),signs=()=>S.via==='starter'||!!(ME&&ME.approves)||sc().includes('approve');
  const p=(...x)=>el('p','wl-lead',x),acts=(...x)=>el('div','row2',x);
  ${/* One practice invoice, when the person asks for it: k names the button, body says which. It is read and checked while the card waits. */""}
  const bring=(k,word,body)=>{if(!works())return [p(wlw('w_look_p'))];const s=said(),b=btn(wlw(word),'primary');b.id='wl-'+k;
    b.onclick=async()=>{b.disabled=true;s.replaceChildren(el('p','wl-w',[el('i','wl-dot'),wlw('s_get_w')]));seal.busy(true);
      ${/* The seed is the step's own, with how many there were: pressed again after an answer that was lost, or in another tab, it is the same invoice and none comes twice. */""}
      try{const n=D.items.length,has=await api('/v1/engine/invoices');if((has.items||[]).length>n){if(k==='get')fresh=has.items[0].id;return await draw(true)}
        const r=await api('/v1/sandbox/generate',{method:'POST',body:{pack:'mixed',n:1,seed:'step-'+k+'-'+n+'-'+S.slug.slice(0,40),...body}});if(!r.filed.length)throw new Error(r.not_filed.length?r.not_filed[0].reason:t('cs.state.retry'));if(!live())return;
        const id=r.filed[0].invoice.id;if(!S.via)await engineCall('/v1/engine/sync',{method:'POST'}).catch(()=>null);if(k==='get')fresh=id;await draw(true);
        ${/* It came in and is not what the step needs (a check stopped it): said, with the way to it. */""}
        const i=D.items.find((x)=>x.id===id);if(live()&&i&&(k==='small-in'&&!wlSmall(i)||k==='sign-in'&&!wlBig(i))){const a=el('a','',wlw('s_odd_b'));a.href='#/invoices/'+encodeURIComponent(id);now.append(el('p','wl-said',[wlw('s_odd',{why:heldWhy(i)})+' ',a]))}}
      catch(x){b.disabled=false;fail(s,x)}finally{seal.busy(false)}};return [acts(b),s]};
  ${/* Each step: its heading, what stands under it, and what the seal shows. Null when the company has nothing for it. */""}
  const STEP={
    own(){const xs=D.items.filter(wlOwn),i=xs.find((x)=>x.id===wlMarks().own_id)||xs.find(ownSays)||xs[0];
      if(i){const s=ownSays(i),pay=s==='pay'||!s;seal.say(String(i.vendor||i.id),maI(i),s?ouw('st_'+s):statusWords(i.status,i.status_words),pay?'circle-check':OWN_IC[s][0]);
        const a=el('a','btn primary',[wlw('s_own_b'),ic('arrow-right')]);a.href='#/invoices/'+encodeURIComponent(i.id);a.id='wl-own';a.onclick=()=>wlMark('own');
        return [wlw(s||i.status==='paid_elsewhere'?'s_own_got':'s_mine'),p(s==='pay'?oww('pay'):s==='check'?oww('check'):s||wlHeld(i)?heldWhy(i)+'.':i.status==='paid_elsewhere'?pmw('outside'):statusWords(i.status,i.status_words)+'.'),acts(a)]}
      ${/* The agreement is not on record, or Purser's own record is not finished (./consoleAgreement.ts): said, and nothing to press. */""}
      if(agClosed(ME)){seal.say('',name(),wlw('pl_own'),'clock');const h=el('a','btn',wlw('all_home')),sb=el('a','btn primary',[huw('o_b'),ic('arrow-right')]);h.href='#/overview';sb.href='#/sandbox';sb.id='wl-own-try';return [wlw('s_own'),p(huw('o_p')),acts(sb,h),el('p','sub',agGate(ME,'g_page'))]}
      seal.say('',name(),wlw('pl_co'));const list=el('a','',wlw('s_own_list'));list.href='#/suppliers';
      return [wlw('s_own'),p(wlw('s_own_p')),uploadRow({filed:async(r)=>{const x=r&&(r.invoice||r);if(x&&x.id)try{localStorage.setItem(wlKey(),JSON.stringify(Object.assign(wlMarks(),{own_id:x.id})))}catch(e){}await draw(true)}}),ME.inbox?el('p','',[wlw('s_own_mail'),' ',el('b','mono',ME.inbox)]):null,el('p','',[list,'. ',wlw('s_own_l')])]},
    time(){const s=said(),T=D.time&&D.time.told;seal.say();
      const Q=wlTwo(T);
      const counted=!!(D.H&&D.H.totals.alone+D.H.totals.signed),go1=btn(wlw(counted?'q_go':'q_keep'),'primary');go1.type='submit';
      ${/* Skipped, the first steps are done without a report of hours; the questions stay one button away. */""}
      const skip=T?null:btn(wlw('q_skip'));if(skip){skip.id='wl-skip';skip.onclick=()=>{open=null;draw(true).catch(()=>{})}}
      const f=el('form','wl-q',[...Q.rows,acts(...[go1,skip].filter(Boolean)),s]);
      f.onsubmit=async(e)=>{e.preventDefault();if(!Q.ok()){s.replaceChildren(note(wlw('q_bad'),'bad'));Q.first().focus();return}
        go1.disabled=true;try{await Q.send();open='saved';await draw(true)}catch(x){go1.disabled=false;fail(s,x)}};
      return [wlw('s_time'),p(wlw('s_time_p')),f]},
    get(){seal.say();return [wlNamed(ME&&ME.tenant.name)?wlw('h_n',{name:name()}):wlw('h'),p(wlw(D.claude&&D.claude.on?'s_get_p':'s_get_np')),...bring('get','s_get_b',{one:'small'})]},
    ${/* The first one, read: what it asks, and whether anything is wrong with it. */""}
    first(){const i=D.items.find((x)=>x.id===fresh);seal.say(String(i.vendor||i.id),maI(i),statusWords(i.status,i.status_words),'circle-check');
      const b=btn(wlw('s_first_b'),'primary'),a=el('a','btn',wlw('s_first_l'));b.id='wl-next';b.onclick=()=>{fresh=null;draw(true).catch(()=>{})};a.href='#/invoices/'+encodeURIComponent(i.id);
      return [wlw('s_first'),p(i.status==='ready'&&!(i.findings||[]).some((f)=>f&&f.level!=='info')?wlw('s_first_p',{who:String(i.vendor||i.id),amt:maI(i)}):heldWhy(i)+'.'),acts(b,a)]},
    small(){const s=said(),xs=D.items.filter(wlSmall).slice(0,6);if(!xs.length){seal.say();return [wlw('s_one'),p(wlw('s_one_p',{max:wlMax()})),...bring('small-in','s_one_b',{one:'small'})]}
      if(D.on?!works():!signs())return [wlw('s_one'),p(wlw(D.on?'w_pay_p':'w_small_p'))];
      const all=()=>seal.say(wlw('pl_small'),wlSum(xs),wlw(D.on?'pl_on':'pl_pays'),D.on?'circle-check':'clock');all();const b=btn(D.on&&xs.length===1?wlw('s_on_b'):xs.length===1?wlw('s_small_b1'):wlw('s_small_b',{n:xs.length}),'primary',D.on?'':'scan-face');b.id='wl-small';
      b.onclick=async()=>{b.disabled=true;s.replaceChildren();
        ${/* The owner's switch (POST /v1/sandbox/practice-limit) asks for the passkey; each payment is then the engine's to decide. */""}
        try{if(!D.on)await api('/v1/sandbox/practice-limit',{method:'POST',body:{}});D.on=true;if(!works()){await draw(true);return}seal.busy(true);let paid=0,bad=null;const left=[],items=D.items.map((i)=>({...i}));
          for(const x of xs){seal.say('',wlw('pl_n',{a:paid,b:xs.length}),wlw('pl_paid'),'circle-check');lanes.set(items,D.H,D.on,new Set([x.id]));
            const r=await engineCall('/v1/engine/invoices/'+encodeURIComponent(x.id)+'/pay',{method:'POST'}).catch((e)=>{if(e instanceof Expired)throw e;return {error:e}});if(!live())return;
            if(r.alone){paid++;items.find((i)=>i.id===x.id).status='paid'}else if(r.error)bad=r.error;else left.push(r)}
          seal.say('',wlw('pl_n',{a:paid,b:xs.length}),wlw('pl_paid'),'circle-check');lanes.set(items,D.H,D.on);
          await engineCall('/v1/engine/sync',{method:'POST'}).catch(()=>null);await new Promise((ok)=>setTimeout(ok,WL_CALM()||bad?0:1100));seal.busy(false);await draw(true);if(live())now.append(...wlLeft(left),...(bad?[note(wlSays(bad),'bad')]:[]))}
        catch(x){b.disabled=false;seal.busy(false);all();fail(s,x)}};
      return [wlw(xs.length===1?'s_one':'s_small'),p(wlw(D.on&&xs.length===1?'s_on_p':xs.length===1?'s_small_p1':'s_small_p',{n:xs.length,max:wlMax()})),acts(b),s]},
    held(){const xs=D.items.filter(wlHeld),i=xs.find(wlFraud)||xs[0];if(!i){seal.say();return [wlw('s_trap'),p(wlw('s_trap_p')),...bring('held-in','s_trap_b',{trap:'changed_iban'})]}seal.say(String(i.vendor||i.id),maI(i),wlw('pl_stop'),'octagon-x','no');
      const a=el('a','btn primary',[wlw('s_held_b'),ic('arrow-right')]);a.href='#/invoices/'+encodeURIComponent(i.id);a.id='wl-held';a.onclick=()=>wlMark('held');return [wlw('s_held'),p(wlw('s_held_p',{why:[heldWhy(i),heldNext(i)].filter(Boolean).join('. ')})),acts(a)]},
    sign(){const i=D.items.filter(wlBig).sort((a,b)=>(b.practice?1:0)-(a.practice?1:0)||toCents(b.total)-toCents(a.total))[0];if(!i){seal.say();return [wlw('s_big'),p(wlw('s_big_p',{max:wlMax()})),...bring('sign-in','s_big_b',{one:'big'})]}seal.say(String(i.vendor||i.id),maI(i),wlw('pl_sign'),'scan-face');
      if(!signs()){seal.say(String(i.vendor||i.id),maI(i),statusWords(i.status,i.status_words),'clock');return [wlw('w_sign'),p(wlw('w_sign_p'))]}const a=el('a','btn primary',[ic('scan-face'),wlw('s_sign_b')]);a.href='#/invoices/'+encodeURIComponent(i.id);a.id='wl-sign';return [wlw('s_sign'),p(wlw(i.currency==='EUR'&&toCents(i.total)>WL_MAX?'s_sign_p':'s_sign_p2',{max:wlMax()})),S.via==='starter'?el('p','wl-lead',wlw('s_pass')):null,acts(a)]},
    saved(){const h=saved(),x=D.H&&(D.H.paid.find((y)=>y.by==='signed'&&y.invoice_id)||D.H.paid.find((y)=>y.invoice_id)),a=x?el('a','btn',wlw('s_saved_t')):null;if(a)a.href='#/invoices/'+encodeURIComponent(x.invoice_id);
      if(h)seal.say(wlw('pl_saved'),h,wlw('pl_month'));else seal.say();
      const b=wlPdf('primary',()=>{open=null;draw(true).catch(()=>{})});b.id='wl-pdf';b.disabled=!(D.time&&D.time.told);return [h?wlw('s_saved_h',{h}):wlw('s_saved'),p(wlw('s_saved_p')),acts(b,a)]}};
  ${/** The hours a month it saves, as the statement says them; null while nothing is counted. */""}
  const saved=()=>{const s=D.time&&D.time.savings;return s&&s.month&&s.seen.alone+s.seen.signed?nb(hm(wlHours(s.month.saved_minutes))):null};
  async function draw(move){D=await read();if(!live())return;
    ${/* Not read is not "none": or the page would offer ten new ones to a company that has ten (28 Dec 2026). */""}
    if(D.lost){const b=btn(t('cs.state.retry'),'primary');b.id='wl-again';b.onclick=()=>{b.disabled=true;draw(true).catch(()=>{b.disabled=false})};now.replaceChildren(el('h1','',wlw('h')),p(inLang(['Your invoices could not be read just now.','Je facturen konden net niet worden gelezen.'])),acts(b));return}
    const d=wlDone(D.items,D.H),sk=wlSkip(d),passed=Object.keys(sk).length,all=!wlNext(d),extra=open==='time'||open==='saved';${/* A step picked from the list and done since: on to the next. */""}if(open&&!extra&&d[open])open=null;if(fresh&&!D.items.some((i)=>i.id===fresh))fresh=null;const cur=fresh?'get':open||wlNext(d);
    side.replaceChildren(stepList(WL_STEPS,d,sk,cur,(k)=>{open=k;fresh=null;draw(true).catch(()=>{})}));
    prog.replaceChildren(...(all||extra?[]:[el('span','wl-prog',WL_STEPS.map((k)=>el('i',k===cur?'at':d[k]?'on':''))),el('span','num',wlw('n',{a:WL_STEPS.indexOf(cur)+1,b:WL_STEPS.length}))]));if(prog.firstChild)prog.firstChild.setAttribute('aria-hidden','true');
    seal.name(name());seal.ask(wlNamed(ME&&ME.tenant.name)||!D.items.length?null:async(v)=>{await api('/v1/company',{method:'POST',body:{name:v}});ME=null;await me();companyBlock();if(live())await draw()});
    const link=(k,h,cls)=>{const a=el('a','btn'+cls,wlw(k));a.href=h;return a};let got;
    if(all&&!open&&!fresh){if(!wlMarks().all)more.open=true;wlMark('all');const h=saved();if(h)seal.say(wlw('pl_saved'),h,wlw('pl_month'));else seal.say();
      ${/* What it saves is asked here, once there is something to compare: two questions, one button away. */""}
      const ask=!(D.time&&D.time.told)&&btn(wlw('q_ask'));if(ask){ask.id='wl-ask';ask.onclick=()=>{open='time';draw(true).catch(()=>{})}}
      const row=acts(...[link('all_home','#/overview',' primary'),link('all_more','#/sandbox',''),ask].filter(Boolean));row.classList.add('wl-all');got=[wlw(passed?'all_h2':'all_h'),p(wlw(passed?'all_p2':'all_p')),row]}
    else got=fresh?STEP.first():STEP[cur]();
    if(!extra&&!fresh&&cur&&cur!=='get'&&!(all&&!open)){const b=el('button','linkish wl-skip1',wlw('skip1'));b.type='button';b.id='wl-skip1';b.onclick=()=>{wlMark('no_'+cur);open=null;draw(true).catch(()=>{})};got.push(b)}
    more.hidden=!D.items.length;
    const h1=el('h1','',got[0]);h1.tabIndex=-1;now.replaceChildren(h1,...got.slice(1).filter(Boolean));now.classList.remove('in');void now.offsetWidth;now.classList.add('in');
    lanes.set(D.items,D.H,D.on);
    ${/* The company's own that passed every check: in no lane, since Purser does not pay it and nothing is wrong with it. */""}
    const ok=D.items.filter(ownPay);mineBox.replaceChildren(...(ok.length?[el('section','wl-lane l-own',[el('div','wl-lh',[ic('circle-check'),el('h2','',ouw('home_h')),el('b','num',String(ok.length))]),el('div','wl-rows',ok.slice(0,4).map((i)=>{const a=el('a','wl-row',[el('span','wl-rm',[el('b','',String(i.vendor||i.id)),el('span','wl-why ok',[ic('check'),ouw('st_pay')])]),el('span','num',maI(i))]);a.href='#/invoices/'+encodeURIComponent(i.id);a.onclick=()=>wlMark('own');return a}))])]:[]));
    const T=D.time&&D.time.told,tc=saved()?timeCard(D.time,{bare:true}):null;if(tc&&T){const c=el('button','linkish',wlw('q_change'));c.type='button';c.onclick=()=>{open='time';draw(true).catch(()=>{})};tc.append(el('p','',c))}
    cc.set(D.claude,D.items.length>0);strip.replaceChildren(...[D.items.length?cc.el:null,tc].filter(Boolean));
    if(move){scrollTo({top:0,behavior:WL_CALM()?'auto':'smooth'});h1.focus({preventScroll:true})}}
  if(/[?&]ask=time/.test(location.hash))open='time';
  if(!first)return draw();
  seal.name(name());await first;if(live())await draw(true)}
`;

export const WELCOME_CSS = `
${/* --- The passkey's window -------------------------------------------------------------------------------------------------- */""}
dialog.pkdlg { width: min(440px, calc(100vw - 32px)); margin: auto; padding: 28px; } dialog.pkdlg[open] { display: grid; gap: 14px; animation: wl-up .3s cubic-bezier(.2, .7, .2, 1) both; } .pkdlg > .btn.ghost { position: absolute; top: 12px; right: 12px; left: auto; width: auto; } .pkdlg label.consent { display: flex; align-items: flex-start; gap: 10px; font-size: 15px; font-weight: 400; line-height: 1.5; } .pkdlg .consent input { flex: none; margin: 3px 0 0; } .pkdlg h2 { margin: 0; font-size: 24px; letter-spacing: -.02em; } .pkdlg p { margin: 0; font-size: 16px; }
.pk-ic { display: grid; place-items: center; width: 52px; height: 52px; border-radius: 12px; background: var(--sunken); color: var(--accent); } .pk-ic svg { display: block; width: 26px; height: 26px; } .pk-b { display: grid; gap: 10px; } .pk-b .btn { width: 100%; min-height: 50px; justify-content: center; font-size: 16px; } .pkdlg .consent { margin: 4px 0; }

${/* --- Welcome: one sentence and one button; beside it the firm's card and what is at hand; under it the three lanes --------------- */""}
.wl { animation: wl-up .45s cubic-bezier(.2, .7, .2, 1) both; } @keyframes wl-up { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
.wl-hero { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 400px); gap: clamp(40px, 7vw, 110px); align-items: center; max-width: 1080px; min-height: min(560px, calc(100dvh - var(--top) - 190px)); margin: 0 auto; } .wl-main, .wl-now { min-width: 0; } .wl-at { display: flex; align-items: center; gap: 14px; min-height: 24px; margin: 0 0 26px; font-size: 16px; } .wl-at:empty { display: none; }
.signed-in #view .wl-skip1 { display: block; width: fit-content; margin: 22px 0 0; font-size: 16px; color: var(--text); }
${/* Everything else, for who wants it. */""}
.wl-all-of { max-width: 1080px; margin: 34px auto 0; border-top: 1px solid var(--border); } .wl-all-of[hidden] { display: none; } .wl-all-of > summary { display: flex; align-items: center; gap: 9px; width: fit-content; min-height: 56px; cursor: pointer; list-style: none; font-size: 16px; font-weight: 640; } .wl-all-of > summary::-webkit-details-marker, .wl-all-of > summary::before { content: none; display: none; } .wl-all-of > summary svg { display: block; width: 18px; height: 18px; transition: transform .2s; } .wl-all-of[open] > summary .ic { rotate: 180deg; } .wl-all-of > .wl-side { max-width: 460px; margin-top: 8px; }

.wl-now.in > * { animation: wl-up .5s cubic-bezier(.2, .7, .2, 1) both; } .wl-now.in > :nth-child(2) { animation-delay: .06s; } .wl-now.in > :nth-child(3) { animation-delay: .12s; }
.signed-in #view .wl-now h1 { margin: 0; font-size: 40px; line-height: 1.08; font-stretch: 112%; font-weight: 700 !important; letter-spacing: -.035em; text-wrap: balance; overflow-wrap: anywhere; outline: none !important; } .signed-in #view .wl-now .wl-lead { margin: 20px 0 0; font-size: 19px; line-height: 1.5; max-width: 34ch; color: var(--text); text-wrap: pretty; }
.wl-now .row2 { display: flex; flex-wrap: wrap; gap: 10px; margin: 30px 0 0; } .signed-in #view .wl-now .drop.eng { margin-top: 30px; } .signed-in #view .wl-now .row2 .btn { min-height: 52px; padding: 0 24px; font-size: 17px; border-radius: 11px; } .wl-said:empty { display: none; } .wl-said, .wl-now > .note-bad { margin-top: 18px; } .wl-w { display: flex; align-items: center; gap: 10px; margin: 0; font-size: 17px; }
.wl-dot { display: inline-block; flex: none; width: 9px; height: 9px; border-radius: 50%; background: var(--accent); animation: wl-beat 1s ease-in-out infinite alternate; } @keyframes wl-beat { from { opacity: .25; transform: scale(.7); } to { opacity: 1; transform: none; } }
${/* The two questions, as a sentence one fills in. */""}
.wl-q { margin-top: 26px; } .signed-in #view .wl-q > p { margin: 0 0 8px; font-size: 21px; line-height: 1.5; font-weight: 560; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 9px; } .signed-in #view .wl-q .field { width: auto; min-width: 0; height: 42px; padding: 0 2px; border: 0 !important; border-bottom: 2px solid var(--track) !important; border-radius: 0; background: none; color: var(--accent); font: 640 21px/1.2 var(--face); box-shadow: none !important; } .signed-in #view .wl-q .field:focus-visible { border-bottom-color: var(--accent) !important; }
.signed-in #view .wl-q :is(#wl-n, #wl-h) { width: 76px; text-align: center; } .wl-q select option { background: var(--surface); color: var(--text); } .wl-q .row2 { margin-top: 24px; }
${/* The firm's card, and under it what is at hand. */""}
.wl-card { position: relative; } button.wl-ask { position: absolute; inset: 0 0 auto; aspect-ratio: 428 / 270; display: grid; place-items: end center; padding: 0; border: 0; border-radius: 5.2% / 8.2%; background: none; cursor: pointer; } .wl-ask > span { translate: 0 calc(100% + 14px); color: var(--text); font: 640 17px var(--face); text-decoration: underline; text-underline-offset: 4px; } .wl-card:has(button.wl-ask) .wl-pl { margin-top: 58px; } .wl-card:has(button.wl-ask):has(.wl-pl[hidden]) { padding-bottom: 48px; } .wl-askf { display: flex; flex-wrap: wrap; align-items: stretch; gap: 10px; margin-top: 18px; } .signed-in #view .wl-askf .field { flex: 1 1 180px; width: auto; min-height: 48px; font-size: 17px; } .wl-askf .wl-said { flex: 1 0 100%; margin: 0; }
.wl-card { width: 100%; } .wl-cv { position: relative; overflow: hidden; border-radius: 4.2% / 6.7%; } .wl-cv svg { display: block; width: 100%; height: auto; } .wl-cn { font-family: var(--face); font-weight: 680; } .wl-ct { font: 560 17px var(--face); }
.wl-cv::after { content: ""; position: absolute; inset: 0; background: linear-gradient(105deg, transparent 36%, rgba(11, 28, 44, .07) 50%, transparent 64%); transform: translateX(-100%); } .wl-card.busy .wl-cv::after { animation: wl-glint 1.9s cubic-bezier(.4, 0, .2, 1) infinite; } @keyframes wl-glint { to { transform: translateX(100%); } }
.wl-pl { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 12px; margin-top: 24px; } .wl-pl[hidden] { display: none; } .wl-pl > * { animation: wl-up .45s cubic-bezier(.2, .7, .2, 1) both; } .wl-p1 { flex: 1 0 100%; font-size: 17px; } .wl-pl b { font-size: 30px; line-height: 1.1; font-weight: 720 !important; font-stretch: 108%; letter-spacing: -.035em; } .wl-p2 { display: inline-flex; align-items: center; gap: 7px; font-size: 17px; font-weight: 600; } .wl-p2 svg { display: block; width: 18px; height: 18px; } .wl-pl .wl-p2 .ic { color: var(--accent); } .wl-pl.no .wl-p2, .wl-pl.no .wl-p2 .ic { color: var(--refused); }
${/* The three lanes: what Purser is, and where each invoice stands. */""}
.wl-lanes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0 36px; margin-top: 52px; } .wl-lane { min-width: 0; }
.wl-lh { display: flex; align-items: center; gap: 10px; } .l-stop .wl-lh :is(h2, b) { color: var(--refused); } .signed-in #view .wl-lh h2 { margin: 0; flex: 1 1 auto; font-size: 21px; letter-spacing: -.02em; } .wl-lh > b { font-size: 21px; letter-spacing: -.02em; }
.signed-in #view .wl-lane > p { margin: 8px 0 0; font-size: 16px; line-height: 1.45; } .wl-mine .wl-lane { margin-top: 40px; } .l-own .wl-lh .ic { color: var(--ok); } .wl-rows { margin-top: 14px; } a.wl-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; padding: 13px 0; border-top: 1px solid var(--border); color: var(--text); text-decoration: none; font-size: 16px; line-height: 1.35; } a.wl-row:hover b { text-decoration: underline; text-underline-offset: 3px; } .wl-row > .num { flex: none; font-weight: 640; }
.wl-row.in { animation: wl-in .6s cubic-bezier(.2, .7, .2, 1) both; } @keyframes wl-in { from { opacity: 0; transform: translateY(-14px); background-color: var(--wash); } to { opacity: 1; transform: none; background-color: transparent; } } .wl-rm { display: grid; gap: 2px; min-width: 0; } .wl-rm b { overflow: hidden; text-overflow: ellipsis; } .wl-why { display: flex; align-items: center; gap: 6px; font-size: 15px; } .wl-why.ok { color: var(--accent); } .wl-why svg { display: block; width: 15px; height: 15px; } .wl-more { font-weight: 640; align-items: center !important; } .wl-more svg { display: block; width: 17px; height: 17px; }
${/* Claude and the time, flat under the lanes. */""}
.wl-strip { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 56px; margin-top: 56px; } .wl-strip:empty { display: none; } .signed-in #view .wl-strip > .card.wl-c { margin: 0; padding: 22px 0 0; border: 0 !important; border-top: 1px solid var(--border) !important; border-radius: 0 !important; background: none !important; box-shadow: none !important; }
${/* The invoice's own page: what holds it and what to do now are the first thing; one wide button to sign. */""}
.ways-h .ic { color: var(--refused); } .signed-in #view .ways .ways-h, .signed-in #view .ways .ways-now, .signed-in #view .pay.next > h2 { font-size: 22px; letter-spacing: -.02em; } .signed-in #view .ways > .ways-why li, .signed-in #view .ways > p.lead, .signed-in #view .pay.next p.lead { font-size: 17px; line-height: 1.5; } .signed-in #view .pay.next > .acts .btn, .signed-in #view .ways > .acts .btn { min-height: 50px; padding: 0 22px; font-size: 17px; border-radius: 11px; } .signed-in #view .pay.next > .acts .btn { width: 100%; justify-content: center; } .signed-in #view .card .btn.sign:not(.signbar .btn) { width: 100%; white-space: normal; min-height: 50px; font-size: 17px; border-radius: 11px; justify-content: center; }
@media (min-width: 981px) { .ways:not(.stack .ways) > .ways-why li:first-child { padding-top: 0; }  .signed-in #view .ways:has(> .ways-why):not(.stack .ways) { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: auto auto 1fr; gap: 0 48px; padding: 28px 30px; } .ways:not(.stack .ways) > .ways-h { grid-area: 1 / 1; } .ways:not(.stack .ways) > .ways-why { grid-area: 2 / 1 / 4 / 2; } .signed-in #view .ways:not(.stack .ways) > .ways-now { grid-area: 1 / 2; margin-top: 0; } .ways:not(.stack .ways):has(> .ways-why) > :is(p.lead, .bill-call-at) { grid-area: 2 / 2; } .ways:not(.stack .ways):has(> .ways-why) > .acts { grid-area: 3 / 2; align-self: start; } .ways:not(.stack .ways) > .ho-form { grid-column: 1 / -1; } }
.signed-in .row:not(.th) > .why { display: grid; gap: 2px; align-content: center; justify-items: start; color: var(--text) !important; } .signed-in .row > .why b { color: var(--accent); }
.signed-in #view a.wl-back { display: inline-flex; align-items: center; gap: 8px; margin: 0 0 14px; font-weight: 600; } .wl-prog { display: flex; gap: 5px; } .wl-prog i { width: 30px; height: 6px; border-radius: 3px; background: var(--border); } .wl-prog i.on { background: var(--accent); } .wl-prog i.at { background: var(--text); }

${/* Claude at work, and the time: on Welcome, Home and the Sandbox. */""}
.signed-in #view .wl-c { padding: 20px; display: grid; gap: 14px; align-content: start; } .wl-c[hidden] { display: none !important; } .wl-c > p { margin: 0; font-size: 15px; } .wl-c [hidden] { display: none !important; } .wl-h { display: flex; align-items: center; gap: 10px; } .signed-in #view .wl-h h2 { margin: 0; flex: 1 1 auto; font-size: 16px; } .wl-logo { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 7px; background: #fff; border: 1px solid var(--border); } .wl-logo img { display: block; width: 18px; height: 18px; object-fit: contain; }
.wl-on { display: inline-flex; align-items: center; gap: 7px; font-size: 14px; color: var(--muted); } .wl-on::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--border); } .wl-on.on::before { background: var(--accent); } .wl-top { display: flex; align-items: baseline; flex-wrap: wrap; gap: 0 8px; } .wl-big { font-size: 32px; line-height: 1.15; font-weight: 700; letter-spacing: -.03em; }
.wl-bars { display: flex; align-items: end; gap: 4px; height: 64px; border-bottom: 1px solid var(--border); } .wl-bars span { flex: 0 1 24px; height: 100%; display: flex; align-items: end; } .wl-bars i { width: 100%; border-radius: 4px 4px 0 0; background: var(--ser1); transition: height .5s cubic-bezier(.2, .7, .2, 1); } .wl-bars i.k2 { background: var(--ser2); } .wl-bars span:hover i { opacity: .75; }
.wl-dl { margin: 0; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 14px; font-size: 15px; } .wl-dl dt::before { content: ""; display: inline-block; width: 11px; height: 11px; margin-right: 9px; border-radius: 3px; background: var(--ser1); vertical-align: -1px; } .wl-dl dt.k2::before { background: var(--ser2); } .wl-dl dd { margin: 0; font-weight: 640; text-align: right; }
.wl-r { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 7px 12px; font-size: 15px; } .wl-t { grid-column: 1 / -1; display: block; height: 12px; border-radius: 4px; background: var(--sunken); overflow: hidden; } .wl-t i { display: block; height: 100%; border-radius: 0 4px 4px 0; background: var(--ser1); } .wl-t i.k0 { background: var(--muted); }
.wl-beta { margin-left: 8px; padding: 2px 8px; border: 1px solid var(--accent); border-radius: 6px; color: var(--accent); font-size: 13px; font-weight: 600; }
#td-welcome { margin: 0 0 24px; } #td-welcome .row-s > div { flex: 1 1 auto; }
@media (max-width: 1360px) { .signed-in #view .wl-now h1 { font-size: 38px; } .wl-lanes { gap: 0 26px; } }
@media (max-width: 860px) { .wl-hero { grid-template-columns: minmax(0, 1fr); gap: 36px; min-height: 0; align-items: start; } .wl-hero > .wl-card { max-width: 340px; } .wl-lanes { grid-template-columns: minmax(0, 1fr); gap: 34px; margin-top: 44px; } .wl-strip { grid-template-columns: minmax(0, 1fr); gap: 34px; margin-top: 44px; } }
@media (max-width: 640px) { .signed-in #view .wl-now h1 { font-size: 36px; } .signed-in #view .wl-now .wl-lead { font-size: 18px; margin-top: 14px; } .wl-now .row2, .signed-in #view .wl-now .drop.eng { margin-top: 24px; } .signed-in #view .wl-now .row2 .btn { flex: 1 1 100%; justify-content: center; } .signed-in #view .wl-q > p, .signed-in #view .wl-q .field { font-size: 17px; } .signed-in #view .wl-q :is(#wl-n, #wl-h) { width: 56px; } .signed-in #view .wl-q > p { gap: 4px 7px; } #td-welcome .wl-prog { display: none; } }
@media (prefers-reduced-motion: reduce) { .wl, .wl-now.in > *, .wl-pl > *, .wl-row.in, .wl-card.busy .wl-cv::after, dialog.pkdlg[open], .wl-dot { animation: none; } .wl-bars i { transition: none; } }
`;
