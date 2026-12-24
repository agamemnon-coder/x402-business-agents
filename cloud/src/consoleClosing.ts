// The closing page of a pilot (#/closing, 24 Dec 2026, the owner: "think about the CTA after the pilot like report, contact
// with Max, everything"), and the operator's card about pilots at their end (the Companies page):
//
//   closingView()  what Purser did for this company, from its own records; its statement as a PDF; then three choices of
//                  one size: go on, talk to Max, stop. The first two are a short form (POST /v1/pilot/next); stopping leads
//                  to what exists already (Settings) and says that doing nothing stops it too. Then three questions, and
//                  the days on which its data goes. All of it from GET /v1/pilot/closing (./pilotNext.ts).
//   pilotEndsCard() who asked, how to reach them, and a text to send by hand (GET /v1/admin/pilot/ends).
//
// Nothing here pays, mails or switches anything on. What a person wrote is set as text. It looks as the Welcome page does
// and uses its parts (./consoleWelcome.ts): the seal, the PDF button, the two questions. Console helpers: ./console.ts.

export const CLOSING_WORDS = {
  en: {
    h: "Your pilot", h_running: "Your pilot so far", h_week: "{n} days left", h_day: "Tomorrow is your last day", h_last: "Today is your last day", h_over: "Your pilot is over",
    not: "This company is not in a pilot.",
    p_hours: "If every month goes as your {n} practice invoices did, Purser saves you {h} a month.", p_own: "It checked {n} invoices of your own.", p_own1: "It checked one invoice of your own.", p_bad: "In {n} it saw possible fraud or a double bill.", p_bad1: "In one it saw possible fraud or a double bill.",
    p_little: "Not much was tried yet. That is fine, but it is too little to judge Purser on.", p_none: "It read and checked your practice invoices.",
    pdf: "Download your report", pdf_ask: "Your report needs two numbers from you.", pdf_go: "Make my report", all: "See every figure",
    s_own: "Your invoices", s_checked: "read and checked", s_prac: "Practice invoices", s_saved: "a month, projected",
    try_h: "Still worth trying", t_own: "Put in one invoice of your own", t_practice: "Let ten practice invoices come in", t_signed: "Sign a payment with Face ID", t_questions: "See what invoices cost you now", t_go: "Try it",
    own_h: "Your own invoices", own_0: "None went in.", k_clean: "Nothing wrong found", k_unknown: "Read and checked, supplier not known yet", k_collected: "Your supplier collects this itself", k_stopped: "Possible fraud or a double bill", k_held: "A person had to look", k_paid: "Paid with test money", k_open: "Not finished", own_time: "Time saved: not measured yet",
    prac_h: "Practice invoices", prac_0: "None came in.", k_alone: "Paid by Purser alone", k_signed: "Paid after you signed", k_heldp: "Stopped or sent to a person", prac_time: "Time saved: {h} a month, projected from {n} invoices", prac_few: "Time saved: {n} finished is too few to say", prac_none: "Time saved: not counted yet",
    next: "What next?", go: "Go on with Purser", go_p: "Tell Max what you want next.", talk: "Talk to Max", talk_p: "Ask him anything.", stop: "Stop and delete my data", stop_p: "Now, or by doing nothing.",
    role: "An owner or the CFO of your company chooses what comes next.",
    want: "What do you want next?", w_own_invoices: "Go on with our own invoices", w_more_time: "A few more weeks to try it", w_bookkeeper: "Look at it with our bookkeeper", w_unsure: "I don't know yet",
    reach: "How can Max reach you?", mail: "E-mail", phone: "Phone", c_mail: "Your e-mail address", c_phone: "Your phone number", suits: "When does it suit you?", question: "Your question", opt: "optional",
    send: "Send to Max", bad_mail: "Fill in an e-mail address.", bad_phone: "Fill in a phone number.", sent_h: "Max has it", sent_mail: "He mails you himself.", sent_phone: "He calls you himself.", nothing: "Nothing is bought or changed by this.",
    asked_go_on: "On {day} you asked to go on.", asked_talk: "On {day} you asked to talk.", asked_desk: "On {day} you wrote in the Pilot desk.", asked_yes: "Max answered.", asked_no: "Max still has to answer.", waits: "Until he does, Purser closes and deletes nothing, until {day} at the latest.",
    stop_now: "Close it now", stop_b: "Close the company", stop_now_p: "Take your export first. Purser then deletes the data 30 days later.", stop_owner: "An owner of your company can close it now, in Settings.", stop_wait: "Or do nothing", stop_wait_p: "Purser closes the company on {close} and deletes its data on {gone}.", stop_wait_e: "Purser closes the company on {close} at the earliest, and deletes its data 30 days later.", stop_wait_a: "Max still has to answer you. Purser waits for that, closes the company on {close} at the latest and deletes its data on {gone}.", stop_wait_x: "Purser first has to reach an owner by e-mail. Nothing is closed or deleted before that.",
    export: "Take your export",
    q_h: "Three questions", q_miss: "Would you miss Purser?", m_very: "Very much", m_bit: "A bit", m_not: "No", q_missing: "What was missing?", q_quote: "Max may ask to quote me.", q_quote_p: "He never publishes my words without my written yes.", q_send: "Send my answers", q_empty: "Answer at least one question.", q_ok: "Thank you. Max reads them.",
    d_h: "What happens to your data", d_end: "The pilot ends. You can still read everything. Nothing new comes in and nothing is paid.", d_ended: "The pilot ended. You can still read everything. Nothing new comes in and nothing is paid.", d_close: "Purser closes the company. All sign-ins and passkeys stop working.", d_early: "{day} at the earliest", d_late: "{day} at the latest", d_gone: "Your invoices and books are deleted.", d_copies: "The last backup copies are gone.",
    d_stays: "Two things stay for seven years: the record of your signed agreement and the check of your company.", d_stays_a: "One thing stays for seven years: the record of your signed agreement.", d_stays_c: "One thing stays for seven years: the check of your company.", d_move: "If Max extends your pilot, these days move.", d_ask: "If you ask to go on or to talk, Purser first waits for Max's answer, until {day} at the latest.",
    o_h: "Pilots at their end", o_none: "Nobody asked anything.", o_answer_go_on: "Answer: they want to go on", o_answer_talk: "Answer: they want to talk", o_answer_desk: "Answer: they wrote in the Pilot desk", o_desk: "Pilot desk", o_nobody: "No address: ask an owner of this company", o_reach_owner: "Reach an owner: Purser's notice reached nobody", o_send_after: "Send the text below", o_send_before: "Send the text before the last day", o_done: "Answered", o_closed: "closed {day}", o_waits: "stays open until you answer, at the latest until {day}",
    o_ends: "Ends {day}", o_ended: "Ended {day}", o_closes: "closes {day}", o_counts: "{own} own invoices, {practice} practice", o_unread: "The address cannot be opened.", o_done_b: "I answered this", o_text: "Text to send", o_copy: "Copy", o_copied: "Copied", o_mail: "Open in my mail", o_miss: "Would miss it: {x}", o_missing: "Missing: {x}", o_quote1: "You may ask to quote them", o_quote0: "Do not quote them",
  },
  nl: {
    h: "Je pilot", h_running: "Je pilot tot nu toe", h_week: "Nog {n} dagen", h_day: "Morgen is je laatste dag", h_last: "Vandaag is je laatste dag", h_over: "Je pilot is afgelopen",
    not: "Dit bedrijf zit niet in een pilot.",
    p_hours: "Gaat elke maand zoals je {n} oefenfacturen, dan scheelt Purser je {h} per maand.", p_own: "Het controleerde {n} facturen van jezelf.", p_own1: "Het controleerde één factuur van jezelf.", p_bad: "Bij {n} zag het mogelijke fraude of een dubbele factuur.", p_bad1: "Bij één zag het mogelijke fraude of een dubbele factuur.",
    p_little: "Er is nog weinig geprobeerd. Dat geeft niet, maar het is te weinig om Purser op te beoordelen.", p_none: "Het las en controleerde je oefenfacturen.",
    pdf: "Download je rapport", pdf_ask: "Voor je rapport zijn twee getallen van jou nodig.", pdf_go: "Maak mijn rapport", all: "Bekijk alle cijfers",
    s_own: "Je facturen", s_checked: "gelezen en gecontroleerd", s_prac: "Oefenfacturen", s_saved: "per maand, doorgerekend",
    try_h: "Nog de moeite waard", t_own: "Stuur één factuur van jezelf in", t_practice: "Laat tien oefenfacturen binnenkomen", t_signed: "Teken een betaling met Face ID", t_questions: "Zie wat facturen je nu kosten", t_go: "Proberen",
    own_h: "Je eigen facturen", own_0: "Er gingen er geen in.", k_clean: "Niets mis gevonden", k_unknown: "Gelezen en gecontroleerd, leverancier nog niet bekend", k_collected: "Je leverancier schrijft dit zelf af", k_stopped: "Mogelijke fraude of dubbele factuur", k_held: "Iemand moest kijken", k_paid: "Betaald met testgeld", k_open: "Niet afgerond", own_time: "Tijd bespaard: nog niet gemeten",
    prac_h: "Oefenfacturen", prac_0: "Er kwamen er geen binnen.", k_alone: "Betaald door Purser alleen", k_signed: "Betaald nadat jij tekende", k_heldp: "Gestopt of naar een mens", prac_time: "Tijd bespaard: {h} per maand, doorgerekend uit {n} facturen", prac_few: "Tijd bespaard: {n} afgerond is te weinig om iets te zeggen", prac_none: "Tijd bespaard: nog niet geteld",
    next: "Wat nu?", go: "Verder met Purser", go_p: "Vertel Max wat je hierna wilt.", talk: "Praat met Max", talk_p: "Vraag hem wat je wilt.", stop: "Stoppen en mijn gegevens wissen", stop_p: "Nu, of door niets te doen.",
    role: "Een eigenaar of de CFO van je bedrijf kiest wat er hierna gebeurt.",
    want: "Wat wil je hierna?", w_own_invoices: "Verder met onze eigen facturen", w_more_time: "Nog een paar weken proberen", w_bookkeeper: "Er samen met onze boekhouder naar kijken", w_unsure: "Dat weet ik nog niet",
    reach: "Hoe kan Max je bereiken?", mail: "E-mail", phone: "Telefoon", c_mail: "Je e-mailadres", c_phone: "Je telefoonnummer", suits: "Wanneer komt het uit?", question: "Je vraag", opt: "mag leeg",
    send: "Stuur naar Max", bad_mail: "Vul een e-mailadres in.", bad_phone: "Vul een telefoonnummer in.", sent_h: "Max heeft het", sent_mail: "Hij mailt je zelf.", sent_phone: "Hij belt je zelf.", nothing: "Hiermee koop je niets en verandert er niets.",
    asked_go_on: "Op {day} vroeg je om verder te gaan.", asked_talk: "Op {day} vroeg je om een gesprek.", asked_desk: "Op {day} schreef je in de Pilotdesk.", asked_yes: "Max heeft geantwoord.", asked_no: "Max moet nog antwoorden.", waits: "Tot die tijd sluit en verwijdert Purser niets, uiterlijk tot {day}.",
    stop_now: "Sluit het nu", stop_b: "Sluit het bedrijf", stop_now_p: "Maak eerst je export. Purser verwijdert de gegevens dan 30 dagen later.", stop_owner: "Een eigenaar van je bedrijf kan het nu sluiten, bij Instellingen.", stop_wait: "Of doe niets", stop_wait_p: "Purser sluit het bedrijf op {close} en verwijdert de gegevens op {gone}.", stop_wait_e: "Purser sluit het bedrijf op zijn vroegst op {close} en verwijdert de gegevens 30 dagen later.", stop_wait_a: "Max moet je nog antwoorden. Purser wacht daarop, sluit het bedrijf uiterlijk op {close} en verwijdert de gegevens op {gone}.", stop_wait_x: "Purser moet eerst een eigenaar per e-mail bereiken. Daarvoor wordt er niets gesloten of verwijderd.",
    export: "Maak je export",
    q_h: "Drie vragen", q_miss: "Zou je Purser missen?", m_very: "Heel erg", m_bit: "Een beetje", m_not: "Nee", q_missing: "Wat miste je?", q_quote: "Max mag vragen of hij me mag citeren.", q_quote_p: "Zonder mijn schriftelijke ja plaatst hij mijn woorden nooit.", q_send: "Verstuur mijn antwoorden", q_empty: "Beantwoord minstens één vraag.", q_ok: "Dank je. Max leest ze.",
    d_h: "Wat er met je gegevens gebeurt", d_end: "De pilot eindigt. Je kunt alles nog lezen. Er komt niets meer bij en er wordt niets meer betaald.", d_ended: "De pilot eindigde. Je kunt alles nog lezen. Er komt niets meer bij en er wordt niets meer betaald.", d_close: "Purser sluit het bedrijf. Geen enkele inlog of passkey werkt nog.", d_early: "Op zijn vroegst {day}", d_late: "Uiterlijk {day}", d_gone: "Je facturen en je boekhouding in Purser worden verwijderd.", d_copies: "De laatste reservekopieën zijn weg.",
    d_stays: "Twee dingen blijven zeven jaar bewaard: de vastlegging van je getekende overeenkomst en de controle van je bedrijf.", d_stays_a: "Eén ding blijft zeven jaar bewaard: de vastlegging van je getekende overeenkomst.", d_stays_c: "Eén ding blijft zeven jaar bewaard: de controle van je bedrijf.", d_move: "Als Max je pilot verlengt, schuiven deze dagen op.", d_ask: "Vraag je om verder te gaan of om een gesprek, dan wacht Purser eerst op het antwoord van Max, uiterlijk tot {day}.",
    o_h: "Pilots aan het einde", o_none: "Niemand vroeg iets.", o_answer_go_on: "Antwoord: ze willen verder", o_answer_talk: "Antwoord: ze willen praten", o_answer_desk: "Antwoord: ze schreven in de Pilotdesk", o_desk: "Pilotdesk", o_nobody: "Geen adres: vraag een eigenaar van dit bedrijf", o_reach_owner: "Bereik een eigenaar: het bericht van Purser kwam bij niemand aan", o_send_after: "Stuur de tekst hieronder", o_send_before: "Stuur de tekst voor de laatste dag", o_done: "Beantwoord", o_closed: "gesloten op {day}", o_waits: "blijft open tot je antwoordt, uiterlijk tot {day}",
    o_ends: "Eindigt {day}", o_ended: "Geëindigd {day}", o_closes: "sluit {day}", o_counts: "{own} eigen facturen, {practice} oefen", o_unread: "Het adres is niet te openen.", o_done_b: "Ik heb geantwoord", o_text: "Tekst om te sturen", o_copy: "Kopiëren", o_copied: "Gekopieerd", o_mail: "Open in mijn mail", o_miss: "Zou het missen: {x}", o_missing: "Miste: {x}", o_quote1: "Je mag vragen of je ze mag citeren", o_quote0: "Niet citeren",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const CLOSING_JS = String.raw`
// --- The end of a pilot (./consoleClosing.ts) ---------------------------------------------------------------------------
const PC_W=` + json(CLOSING_WORDS) + String.raw`;
const pcw=(k,v)=>{let s=PC_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const pcDay=(d)=>nb(stampDay(Date.parse(String(d).slice(0,10)+'T12:00:00Z')));
/** One of a few, as radio buttons in one frame. value(): the chosen key, or null. */
function pcPick(name,label,keys,words,first){const rs=keys.map((k)=>{const i=el('input','');i.type='radio';i.name=name;i.value=k;i.id=name+'-'+k;if(k===first)i.checked=true;return i});
  const f=el('fieldset','pc-pick',[el('legend','',label),el('div','pc-opts n'+keys.length,rs.map((i,n)=>{const l=el('label','',[i,el('span','',words[n])]);return l}))]);return {el:f,inputs:rs,value:()=>{const i=rs.find((x)=>x.checked);return i?i.value:null}}}
const pcField=(label,ctrl,opt)=>{const f=fld(label,ctrl);f.className='pc-f';if(opt)f.querySelector('label').append(' ',el('span','pc-opt',pcw('opt')));return f};
const pcSaid=()=>{const s=el('div','wl-said');s.setAttribute('role','status');return s};

/** The short form: what they want (go on only), mail or phone, a time, a question. done(reach): it was sent. */
function pcForm(kind,done){const go=kind==='go_on',WANT=['own_invoices','more_time','bookkeeper','unsure'];
  const want=go?pcPick('pc-want',pcw('want'),WANT,WANT.map((k)=>pcw('w_'+k)),'own_invoices'):null,reach=pcPick('pc-reach',pcw('reach'),['mail','phone'],[pcw('mail'),pcw('phone')],'mail');
  const c=el('input','field'),suits=el('input','field'),q=el('textarea','field'),b=btn(pcw('send'),'primary'),s=pcSaid();c.id='pc-contact';c.maxLength=200;suits.id='pc-suits';suits.maxLength=120;q.id='pc-question';q.maxLength=1000;q.rows=3;b.type='submit';b.id='pc-send';
  const cf=pcField('',c),as=()=>{const p=reach.value()==='phone';c.type=p?'tel':'email';c.autocomplete=p?'tel':'email';cf.querySelector('label').textContent=pcw(p?'c_phone':'c_mail')};as();
  for(const i of reach.inputs)i.onchange=()=>{c.value='';as();s.replaceChildren()};
  const f=el('form','pc-form',[want?want.el:null,reach.el,cf,pcField(pcw('suits'),suits,1),pcField(pcw('question'),q,1),el('div','row2',[b,el('span','',pcw('nothing'))]),s].filter(Boolean));f.noValidate=true;
  f.onsubmit=async(e)=>{e.preventDefault();const by=reach.value(),v=c.value.trim();
    if(by==='mail'?!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v):v.replace(/\D/g,'').length<8||!/^\+?[0-9 ().-]+$/.test(v)){s.replaceChildren(note(pcw(by==='mail'?'bad_mail':'bad_phone'),'bad'));c.focus();return}
    b.disabled=true;s.replaceChildren();try{await api('/v1/pilot/next',{method:'POST',body:{kind,...(want?{want:want.value()}:{}),reach:by,contact:v,suits:suits.value,question:q.value}});done(by)}
    catch(x){b.disabled=false;if(!(x instanceof Expired))s.replaceChildren(note(x.message,'bad'))}};
  return f}

/** The three questions, each optional; the newest answers stand. */
function pcAsk(a){const M=['very','bit','not'],miss=pcPick('pc-miss',pcw('q_miss'),M,M.map((k)=>pcw('m_'+k)),a?a.miss:null),t=el('textarea','field'),q=el('input',''),b=btn(pcw('q_send'),'primary'),s=pcSaid();
  t.id='pc-missing';t.maxLength=1000;t.rows=3;if(a)t.value=a.missing;q.type='checkbox';q.id='pc-quote';q.checked=!!(a&&a.quote_ok);b.type='submit';b.id='pc-answer';
  const f=el('form','pc-form',[miss.el,pcField(pcw('q_missing'),t),el('label','pc-quote',[q,el('span','',[el('b','',pcw('q_quote')),' ',pcw('q_quote_p')])]),el('div','row2',[b]),s]);
  f.onsubmit=async(e)=>{e.preventDefault();if(!a&&!miss.value()&&!t.value.trim()&&!q.checked){s.replaceChildren(note(pcw('q_empty'),'bad'));miss.inputs[0].focus();return}
    b.disabled=true;s.replaceChildren();try{await api('/v1/pilot/answers',{method:'POST',body:{miss:miss.value(),missing:t.value,quote_ok:q.checked}});a=a||{};s.replaceChildren(note(pcw('q_ok'),'ok'))}
    catch(x){if(!(x instanceof Expired))s.replaceChildren(note(x.message,'bad'))}finally{b.disabled=false}};
  return f}

async function closingView(){const live=running(),m=await me(),[C,T]=await Promise.all([api('/v1/pilot/closing'),wlSoft('/v1/sandbox/time')]);if(!live())return;title(pcw('h'));
  if(!C.pilot){view().replaceChildren(stateBox('info','info',pcw('h'),pcw('not'),[]));return}
  const over=C.phase==='over',late=C.phase!=='running',told=!!(T&&T.told),O=C.own,P=C.practice,hours=C.hours_minutes===null?null:nb(hm(wlHours(C.hours_minutes))),link=(k,h,cls)=>{const a=el('a','btn'+(cls||''),k);a.href=h;return a};
  // What it did: one sentence of its own figures, the report, and the seal with the one that says most.
  const lead=C.little?pcw('p_little'):[hours?pcw('p_hours',{h:hours,n:C.counted}):'',O.total?pcw(O.total===1?'p_own1':'p_own',{n:O.total}):'',O.stopped?pcw(O.stopped===1?'p_bad1':'p_bad',{n:O.stopped}):''].filter(Boolean).join(' ')||pcw('p_none');
  const h1=el('h1','',pcw('h_'+C.phase,{n:C.days_left})),kids=[h1,el('p','wl-lead',lead)],report=pcw('all');h1.tabIndex=-1;
  // What is still worth trying: the company's own invoice first; nothing once it is over, when nothing new comes in.
  const tries=over?[]:[C.own_open&&!C.tried.own?['t_own','#/invoices']:null,!C.tried.questions?['t_questions','#/welcome']:null,!C.tried.practice?['t_practice','#/welcome']:null,C.tried.practice&&!C.tried.signed?['t_signed','#/welcome']:null].filter(Boolean).slice(0,3);
  const pdf=(cls)=>{const b=wlPdf(cls);b.id='pc-pdf';b.lastChild.textContent=pcw('pdf');return b};
  // Little was tried: the main button is what is worth trying, and a report is offered only when it holds an invoice.
  if(C.little){const t=tries[0];kids.push(el('div','row2',[t?link(pcw(t[0]),t[1],' primary'):null,link(report,'#/exit'),told&&O.total+P.total?pdf(''):null].filter(Boolean)))}
  else if(told)kids.push(el('div','row2',[pdf('primary'),link(report,'#/exit')]));
  else if(C.may_ask){const s=pcSaid(),Q=wlTwo(null),b=btn(pcw('pdf_go'),'primary');b.type='submit';b.id='pc-make';const f=el('form','wl-q',[el('p','pc-ask2',pcw('pdf_ask')),...Q.rows,el('div','row2',[b,link(report,'#/exit')]),s]);
    f.onsubmit=async(e)=>{e.preventDefault();if(!Q.ok()){s.replaceChildren(note(wl('q_bad'),'bad'));Q.first().focus();return}b.disabled=true;try{await Q.send();await closingView()}catch(x){b.disabled=false;if(!(x instanceof Expired))s.replaceChildren(note(x.message,'bad'))}};kids.push(f)}
  else kids.push(el('div','row2',[link(report,'#/exit')]));
  const seal=wlSeal(),name=(m.tenant&&m.tenant.name)||'Purser';if(hours)seal.say(pcw('s_prac'),hours,pcw('s_saved'));else if(O.total)seal.say(pcw('s_own'),String(O.total),pcw('s_checked'));else seal.say('',name,wl('pl_co'));
  seal.ring(over?1:Math.max(.02,1-C.days_left/30));
  const trying=tries.length?el('section','pc-s',[el('h2','',pcw('try_h')),el('div','pc-try',tries.map(([k,h])=>{const a=el('a','',[el('b','',pcw(k)),el('span','',[pcw('t_go'),ic('arrow-right')])]);a.href=h;return a}))]):null;trying&&(trying.id='pc-tries');
  // Its own invoices and the practice ones, never in one sum.
  const rows=(xs)=>el('dl','pc-dl',xs.filter(([,n])=>n>0).flatMap(([k,n])=>[el('dt','',pcw(k)),el('dd','num',String(n))]));
  const lane=(id,h,n,none,xs,time,cls)=>{const s=el('section','wl-lane '+cls,[el('div','wl-lh',[el('h2','',pcw(h)),n?el('b','num',String(n)):null].filter(Boolean)),...(n?[rows(xs),el('p','pc-time',time)]:[el('p','',pcw(none))])]);s.id=id;return s};
  const figs=O.total+P.total?el('div','wl-lanes pc-two',[lane('pc-own','own_h',O.total,'own_0',[['k_clean',O.clean],['k_unknown',O.unknown],['k_collected',O.collected],['k_stopped',O.stopped],['k_held',O.held],['k_paid',O.paid],['k_open',O.open]],pcw('own_time'),'l-pays'),
    lane('pc-practice','prac_h',P.total,'prac_0',[['k_alone',P.alone],['k_signed',P.signed],['k_heldp',P.held],['k_open',P.open]],hours?pcw('prac_time',{h:hours,n:C.counted}):told&&C.counted&&!C.enough?pcw('prac_few',{n:C.counted}):pcw('prac_none'),'l-sign')]):null;
  // The three choices: one size, one look. One opens at a time, under them.
  const panel=el('div','pc-panel'),next=el('section','pc-s',[el('h2','',pcw('next'))]);panel.id='pc-panel';next.id='pc-next';panel.hidden=true;
  const asked=el('div','pc-asked');asked.setAttribute('role','status');const waits=(rs)=>rs.some((r)=>!r.answered)&&C.latest_on?pcw('waits',{day:pcDay(C.latest_on)}):null,says=(rs)=>asked.replaceChildren(...rs.slice(0,3).map((r)=>el('p','',[el('b','',pcw('asked_'+r.kind,{day:pcDay(r.at)})),' ',pcw(r.answered?'asked_yes':'asked_no')])),...(waits(rs)?[el('p','pc-waits',waits(rs))]:[]));says(C.requests);
  const stopping=()=>{const own=m.role==='owner',w=C.closes_on?pcw(over?C.waits?'stop_wait_a':'stop_wait_p':'stop_wait_e',{close:pcDay(C.closes_on),gone:pcDay(C.deletes_on)}):pcw('stop_wait_x');
    return el('div','pc-stop',[el('div','',[el('h3','',pcw('stop_now')),el('p','',pcw(own?'stop_now_p':'stop_owner')),own?el('div','row2',[link(pcw('export'),'#/settings?at=set-data'),link(pcw('stop_b'),'#/settings?at=offboarding')]):null].filter(Boolean)),el('div','',[el('h3','',pcw('stop_wait')),el('p','',w)])])};
  const sent=(kind)=>(by)=>{panel.replaceChildren(el('h3','',pcw('sent_h')),el('p','',pcw(by==='phone'?'sent_phone':'sent_mail')));panel.firstChild.tabIndex=-1;panel.firstChild.focus();says([{kind,at:new Date().toISOString(),answered:false},...C.requests]);
    // The days below follow at once: the request keeps the company open.
    api('/v1/pilot/closing').then((n)=>{Object.assign(C,n);const d=dataOf();data.replaceWith(d);data=d}).catch(()=>{})};
  if(C.may_ask){const DEF=[['go','go_p',()=>pcForm('go_on',sent('go_on'))],['talk','talk_p',()=>pcForm('talk',sent('talk'))],['stop','stop_p',stopping]];
    const bs=DEF.map(([k,p,make])=>{const b=el('button','pc-c',[el('b','',pcw(k)),el('span','',pcw(p)),ic('arrow-right')]);b.type='button';b.id='pc-'+k;b.setAttribute('aria-expanded','false');b.setAttribute('aria-controls','pc-panel');
      b.onclick=()=>{const was=b.getAttribute('aria-expanded')==='true';for(const x of bs)x.setAttribute('aria-expanded','false');panel.hidden=was;panel.replaceChildren();if(was)return;b.setAttribute('aria-expanded','true');panel.append(make());const i=panel.querySelector('input,a.btn');if(i)i.focus({preventScroll:true});panel.scrollIntoView({block:'nearest',behavior:WL_CALM()?'auto':'smooth'})};return b});
    next.append(el('div','pc-three',bs),panel,asked)}
  else next.append(el('p','',pcw('role')),asked);
  const ask=late&&C.may_ask?el('section','pc-s',[el('h2','',pcw('q_h')),pcAsk(C.answers)]):null;if(ask)ask.id='pc-questions';
  // The days its data goes, as the daily job does it (./pilotEnd.ts): before the end these are the earliest ones, and while a request waits for an answer the latest.
  const dataOf=()=>{const early=(d)=>over&&!C.waits?pcDay(d):pcw(over?'d_late':'d_early',{day:pcDay(d)}),days=[[pcDay(C.ends_on),over?'d_ended':'d_end']];if(C.closes_on)days.push([early(C.closes_on),'d_close'],[early(C.deletes_on),'d_gone'],[early(C.copies_gone_on),'d_copies']);
  // Only what is on record stays.
  const K=C.kept||{},stays=K.agreement&&K.check?'d_stays':K.agreement?'d_stays_a':K.check?'d_stays_c':'',s=el('section','pc-s',[el('h2','',pcw('d_h')),el('ol','pc-days',days.map(([d,k],n)=>el('li',over&&!n?'done':'',[el('b','',d),el('span','',pcw(k))]))),C.closes_on?null:el('p','',pcw('stop_wait_x')),stays?el('p','',pcw(stays)):null,el('p','',[pcw('d_move'),C.latest_on&&!C.waits?pcw('d_ask',{day:pcDay(C.latest_on)}):''].filter(Boolean).join(' ')),el('div','row2',[link(pcw('export'),'#/settings?at=set-data')])].filter(Boolean));s.id='pc-data';return s};let data=dataOf();
  const left=el('div','wl-now in',kids);view().replaceChildren(el('div','wl pc',[el('div','wl-hero',[el('div','wl-left',[left]),seal.el]),figs,trying,next,ask,late?data:null].filter(Boolean)));seal.draw(name,'saved')}

/** For the operator: the pilots at their end, who asked first; what to do, how to reach them and a text to send by hand. Null when there is none. */
function pilotEndsCard(call,items,redraw){if(!items||!items.length)return null;
  const one=(x)=>{const at='/v1/admin/tenants/'+encodeURIComponent(x.tenant_id)+'/pilot/next/',open=x.requests.filter((r)=>!r.handled_at),mailTo=(open.find((r)=>r.reach==='mail'&&r.contact)||{}).contact;
    const reqs=x.requests.map((r)=>{const how=r.contact?el('a','',r.contact):el('span','',pcw(r.contact===''?'o_nobody':'o_unread'));if(r.contact)how.href=r.reach==='mail'?'mailto:'+encodeURIComponent(r.contact):'tel:'+r.contact.replace(/[^0-9+]/g,'');
      const said=el('span','op-out');said.setAttribute('role','status');const b=btn(pcw('o_done_b'),'','check');b.onclick=async()=>{b.disabled=true;try{await call(at+encodeURIComponent(r.id)+'/done',{});await redraw()}catch(e){b.disabled=false;said.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.pf.passkey_needed'):e.message,'bad'))}};
      return el('li',r.handled_at?'done':'',[el('div','',[el('b','',pcw({go_on:'go',talk:'talk',desk:'o_desk'}[r.kind])),' ',how,r.suits?', '+r.suits:'']),r.want?el('p','',pcw('w_'+r.want)):null,r.question?el('p','pffb-t',r.question):null,r.handled_at?el('p','',pcw('asked_yes')):el('div','op-acts',[b,said])].filter(Boolean))});
    const text=el('textarea','field');text.readOnly=true;text.rows=14;text.value=x.draft.text;text.lang=x.lang;text.setAttribute('aria-label',pcw('o_text'));
    const cp=btn(pcw('o_copy'),'','copy'),mail=mailTo?el('a','btn',[ic('mail'),pcw('o_mail')]):null;cp.onclick=()=>{if(navigator.clipboard)navigator.clipboard.writeText(x.draft.text).then(()=>{cp.lastChild.textContent=pcw('o_copied')}).catch(()=>{})};
    if(mail)mail.href='mailto:'+encodeURIComponent(mailTo)+'?subject='+encodeURIComponent(x.draft.subject)+'&body='+encodeURIComponent(x.draft.text);
    const a=x.answers,ans=a?el('p','',[a.miss?pcw('o_miss',{x:pcw('m_'+a.miss)}):'',a.missing?pcw('o_missing',{x:a.missing}):'',pcw(a.quote_ok?'o_quote1':'o_quote0')].filter(Boolean).join('. ')):null;
    const row=el('section','pc-end',[el('div','pc-eh',[el('h3','',x.name),el('b',x.todo==='done'?'':'pc-todo',pcw('o_'+x.todo))]),el('p','',[pcw(x.phase==='over'?'o_ended':'o_ends',{day:pcDay(x.ends_on)}),x.phase==='over'&&x.closes_on?pcw(x.closed?'o_closed':x.waits?'o_waits':'o_closes',{day:pcDay(x.closes_on)}):'',pcw('o_counts',{own:x.own,practice:x.practice})].filter(Boolean).join(', ')),
      reqs.length?el('ul','pc-reqs',reqs):null,ans,el('details','',[el('summary','',pcw('o_text')),text,el('div','op-acts',[cp,mail].filter(Boolean))])].filter(Boolean));row.id='pc-end-'+x.slug;return row};
  const c=el('div','card panel pc-ends',[el('h2','',pcw('o_h')),...items.map(one)]);c.id='pilot-ends';return c}
`;

export const CLOSING_CSS = `
/* --- The end of a pilot (./consoleClosing.ts): the Welcome page's look; three choices of one size ------------------------- */
.pc .wl-hero { min-height: 420px; } .signed-in #view .wl-q > p.pc-ask2 { font-size: 19px; } .wl-lanes.pc-two { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 34px 56px; }
.pc .wl-lh { min-height: 32px; } .pc-dl { margin: 14px 0 0; display: grid; grid-template-columns: minmax(0, 1fr) auto; font-size: 16px; } .pc-dl > * { margin: 0; padding: 12px 0; border-top: 1px solid var(--border); } .pc-dl dd { font-weight: 640; text-align: right; } .signed-in #view .wl-lane > p.pc-time { margin: 0; padding: 12px 0; border-top: 1px solid var(--border); font-weight: 640; }
.pc-s { margin-top: 56px; } .signed-in #view .pc-s.pc-s > h2 { margin: 0 0 18px; font-size: 28px; letter-spacing: -.025em; } .signed-in #view .pc-s p { font-size: 16px; line-height: 1.5; max-width: 68ch; }
.pc-try a { display: flex; align-items: center; justify-content: space-between; gap: 18px; padding: 16px 0; border-top: 1px solid var(--border); color: var(--text); text-decoration: none; font-size: 17px; } .pc-try a > span { display: inline-flex; align-items: center; gap: 8px; flex: none; color: var(--accent); font-weight: 600; } .pc-try a:hover b { text-decoration: underline; text-underline-offset: 3px; }
.pc-three { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; } button.pc-c { position: relative; display: grid; align-content: start; gap: 6px; min-height: 132px; padding: 20px 22px 54px; text-align: left; font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: 12px; cursor: pointer; transition: border-color .15s, background-color .15s; }
.pc-c b { font-size: 19px; line-height: 1.25; letter-spacing: -.02em; text-wrap: balance; } .pc-c > span { font-size: 16px; line-height: 1.4; } .pc-c > .ic, .pc-c > svg { position: absolute; left: 22px; bottom: 20px; width: 20px; height: 20px; color: var(--accent); transition: transform .2s; } .pc-c:hover { border-color: var(--text); } .pc-c[aria-expanded="true"] { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); } .pc-c[aria-expanded="true"] > :is(.ic, svg) { transform: rotate(90deg); }
.pc-panel { margin-top: 14px; padding: 26px 28px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); } .pc-panel[hidden] { display: none; } .signed-in #view .pc-panel h3 { margin: 0 0 6px; font-size: 19px; letter-spacing: -.02em; outline: none !important; } .signed-in #view .pc-panel p { margin: 0; } .pc-asked:not(:empty) { margin-top: 18px; display: grid; gap: 4px; } .pc-asked p { margin: 0; } .signed-in #view #pc-data > p { margin: 0 0 10px; }
.pc-form { display: grid; gap: 22px; max-width: 640px; } .pc-pick { margin: 0; padding: 0; border: 0; min-width: 0; } .pc-pick legend, .signed-in #view .pc-f label { display: block; padding: 0; margin: 0 0 10px; font-size: 16px; font-weight: 640; color: var(--text); } .pc-opt { font-weight: 400; } .pc-opts { display: grid; gap: 8px; } .pc-opts.n2 { grid-template-columns: repeat(2, minmax(0, 1fr)); } .pc-opts.n3 { grid-template-columns: repeat(3, minmax(0, 1fr)); } .signed-in #view .pc-opts label { display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 0 16px; margin: 0; border: 1px solid var(--border); border-radius: 12px; font-size: 16px; font-weight: 400; color: var(--text); cursor: pointer; } .pc-opts label:has(input:checked) { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); } .pc-opts label:has(input:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
.pc-opts input, .pc-quote input { flex: none; width: 18px; height: 18px; margin: 0; accent-color: var(--accent); } .signed-in #view .pc-f .field { width: 100%; font-size: 16px; min-height: 48px; } .pc-f textarea.field { padding: 12px 14px; line-height: 1.45; resize: vertical; } .signed-in #view .pc-quote { display: flex; align-items: flex-start; margin: 0; gap: 12px; font-size: 16px; line-height: 1.45; font-weight: 400; color: var(--text); cursor: pointer; } .pc-quote span { font-weight: 400; } .pc-quote input { margin-top: 2px; }
.pc .pc-form .row2, .pc .pc-s .row2 { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 16px; margin: 0; } .signed-in #view .pc :is(.pc-form, .pc-s) .row2 .btn { min-height: 48px; padding: 0 20px; font-size: 16px; } .pc-stop { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 28px 48px; } .pc .pc-stop .row2 { margin-top: 16px; }
ol.pc-days { list-style: none; margin: 0 0 18px; padding: 0; } .pc-days li { display: grid; grid-template-columns: minmax(0, 260px) minmax(0, 1fr); gap: 4px 28px; padding: 15px 0; border-top: 1px solid var(--border); font-size: 16px; line-height: 1.45; } .pc-days li.done b { color: var(--accent); } .pc #pc-data > .row2 { margin-top: 18px; }
/* The operator's card: one block a company. */
.pc-ends { margin-bottom: 24px; } .pc-end { padding: 18px 0; border-top: 1px solid var(--border); display: grid; gap: 10px; } .pc-end p { margin: 0; font-size: 15px; } .pc-eh { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 18px; } .signed-in #view .pc-eh h3, .pc-eh h3 { margin: 0; font-size: 18px; } .pc-todo { color: var(--accent); } .pc-reqs { list-style: none; margin: 0; padding: 0; display: grid; gap: 14px; } .pc-reqs li { display: grid; gap: 6px; font-size: 16px; } .pc-end summary { cursor: pointer; font-weight: 600; } .pc-end textarea { width: 100%; margin: 10px 0; font-size: 15px; line-height: 1.5; }
@media (max-width: 860px) { .pc .wl-hero { min-height: 0; } .pc-three, .wl-lanes.pc-two, .pc-stop { grid-template-columns: minmax(0, 1fr); } button.pc-c { min-height: 0; padding: 18px 56px 18px 20px; } .pc-c > .ic, .pc-c > svg { left: auto; right: 20px; bottom: 50%; margin-bottom: -10px; } }
@media (max-width: 640px) { .pc-opts.n3 { grid-template-columns: minmax(0, 1fr); } .pc-days li { grid-template-columns: minmax(0, 1fr); } .pc-panel { padding: 20px 18px; } .pc-s { margin-top: 44px; } .signed-in #view .pc-s.pc-s > h2 { font-size: 25px; } .signed-in #view .pc-form .row2 .btn { width: 100%; justify-content: center; } }
@media (prefers-reduced-motion: reduce) { .pc-c, .pc-c > .ic { transition: none; } }
`;
