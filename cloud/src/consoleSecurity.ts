// The first part of the Security centre (#/security; 21 Dec 2026, owner-directed): what is wrong first, each with one
// thing to do; then how payments are signed; then what is watched. The rest of the page (Sentinel's record, the layers, the
// findings, the signals: ./securityCentreView.ts) follows under it, for the owner it was always for.
//
// It says only what an answer says now, and leaves a line out when its answer did not come:
//   GET /v1/engine                    the approval passkeys and their kind, whether the post-quantum leg is in force
//                                     (require_hybrid.enforced, not only switched on), the stop, who else can approve
//   GET /v1/engine/policy/security    the limits and the second person
//   GET /v1/health                    the sanctions list and its age: "On" only while it is fresh
//   GET /v1/home                      how often a changed bank account was held in the last eight weeks
//   GET /v1/alerts                    whether anyone outside Purser hears of a payment
//   GET /v1/security/guard, posture   what waits for the owner, and a high finding of this company's own signals
// Nothing here approves or pays: a button opens the page or the question it names, and one makes this person's own approval
// passkey, which the engine checks as it does on a payment (./console.ts approvalPasskey).

export const SECURITY_TOP_WORDS = {
  en: {
    h0: "Nothing needs your attention.", h1: "One thing needs your attention.", hn: "{n} things need your attention.", words: ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"],
    all_on: "Everything below is on.", rest_on: "Everything else is on.", some_off: "What is not on says so below.",
    p_stop: "Payments are stopped", p_stop_p: "Nothing leaves until an owner starts it again.", p_stop_b: "Start again",
    p_none: "Set up a passkey for payments", p_none_p: "Without one, no payment above the limit can be signed.", p_none_b: "Set it up", p_key: "Turn on Face ID for payments", p_key_p: "Face ID already signs you in. Payments have a key of their own, so signing in alone can never pay. You make it once.", p_key_b: "Turn it on",
    p_one: "Add a second key", p_one_p: "If you lose your phone, you can't sign payments. A second phone or a security key fixes that.", p_one_b: "Add a key",
    p_list: "The sanctions list is out of date", p_list_p: "Payments above the limit wait until the platform's owner updates it.", p_list_b: "See suppliers",
    p_pause: "An alarm paused every payment", p_pause_p: "It ends by itself at {until}. An owner can lift it sooner with a passkey, under What stands out.", p_pause_b: "Look at it",
    p_read: "Purser cannot read your suppliers' accounts at Airwallex", p_read_p: "Since {since} none of the {n} suppliers' accounts Purser tried could be read, so nothing is sent. Most likely something changed or broke at Airwallex. Check there that nobody changed your suppliers' accounts.", p_read_b: "See the invoices",
    p_guard: "The guard waits for you", p_guard_p: "{n} proposals wait for your yes or no.", p_guard_p1: "One proposal waits for your yes or no.", p_guard_b: "Look at it", p_case_b: "Look at it",
    p_tell: "Nobody outside Purser hears about a payment", p_tell_p: "Add Slack, Teams, ntfy or an e-mail address, so you notice a payment you did not sign.", p_tell_b: "Add a channel",
    p_find: "Something to look at", p_find_p: "{name}, in the last 24 hours.", p_find_b: "See it",
    f_canary_trips: "A planted test account turned up in a payment", f_canary_trips_p: "The payment was refused. Someone may be testing your defences.",
    f_failed_passkey_attempts: "Many sign-ins failed", f_failed_passkey_attempts_p: "The passkey did not match, again and again, in the last 24 hours. Look at who tried.",
    f_webhook_hmac_failures: "Many messages came with a wrong signature", f_webhook_hmac_failures_p: "Purser refused them all. A partner changed its key, or someone sends false ones.",
    f_rate_limit_hits: "Very many requests in one hour", f_rate_limit_hits_p: "Purser turned them away. A program is stuck, or someone floods it.",
    f_integrity_alarms: "A safeguard could not do its job", f_integrity_alarms_p: "It happened in the last 24 hours. Look before the next payment.",
    i_confirmation_undelivered: "A signed payment was not confirmed to anyone", i_confirmation_undelivered_p: "The message to your channel did not arrive. Check that you signed that payment, then check the channel.",
    i_audit_checkpoint_reset: "The signed record of your audit log started again", i_audit_checkpoint_reset_p: "If nobody at Purser told you why, stop payments and ask.",
    i_audit_anchor_unsigned: "A signed record of your audit log lacks its signature", i_audit_anchor_unsigned_p: "Purser holds what depends on it. Ask Purser before the next payment.",
    i_approval_log: "The log of approvals does not add up", i_approval_log_p: "Look under Approvals which one it is, before you approve more.",
    i_bank_difference_late: "A payment is not the same at the bank, and its day has passed", i_bank_difference_late_p: "Look at it under Payments. One of you looks into it, someone else closes it.",
    i_keylog: "The list of approval keys does not add up", i_keylog_p: "Check who can approve before the next payment.",
    s_h: "Signing", w_h: "Watching", all_set: "All security settings", on: "On", off: "Off", always: "Always on", change: "Change", setup: "Set it up", add: "Add", invite: "Invite someone", stop: "Stop",
    k_both: "A passkey and a post-quantum key", k_both_p: "Every approval needs both signatures.", k_pass: "A passkey", k_pass_p: "Every approval carries its signature over the exact terms.", k_pass_pq: "Every approval carries its signature over the exact terms. The post-quantum key counts from the first one you add.", k_no: "No passkey for payments yet.", k_in: "You can sign in with it. Signing payments is not on yet.",
    a_alone: "Purser pays alone up to {amt}", a_alone_p: "Raising it needs a signature.", a_prac: "Purser pays practice invoices up to {amt}", a_prac_p: "You switched it on. Every other payment needs a signature.", a_none: "Every payment needs a signature", a_none_p: "Purser pays nothing by itself. Setting a limit needs a signature.",
    two: "A second person above {amt}", two_p: "Two people sign those payments.", two_off: "You are the only one who can sign, so this is off. A payment above that amount waits until someone else can sign too.", two_no: "A second person for large payments", two_no_p: "Not set. Invite someone first, then set the amount.",
    b_h: "A changed bank account is always stopped", b_0: "It did not happen in the last eight weeks.", b_1: "Once in the last eight weeks.", b_n: "{n} times in the last eight weeks.",
    l_h: "Sanctions list", l_0: "Updated today. Payments wait if it is older than 7 days.", l_1: "Updated yesterday. Payments wait if it is older than 7 days.", l_n: "Updated {n} days ago. Payments wait if it is older than 7 days.", l_old: "Older than 7 days. Payments above the limit wait.", l_no: "There is no list yet. Payments above the limit wait.",
    t_h: "Someone outside Purser hears about a payment", t_1: "One channel gets a message.", t_n: "{n} channels get a message.", t_0: "Nobody does yet.",
    e_h: "Stop all payments", e_p: "Nothing leaves until an owner starts it again.", e_on: "Stopped",
    rest_h: "Every layer, finding and signal",
  },
  nl: {
    h0: "Er is niets dat je aandacht nodig heeft.", h1: "Eén ding heeft je aandacht nodig.", hn: "{n} dingen hebben je aandacht nodig.", words: ["", "Eén", "Twee", "Drie", "Vier", "Vijf", "Zes", "Zeven", "Acht", "Negen"],
    all_on: "Alles hieronder staat aan.", rest_on: "De rest staat aan.", some_off: "Wat niet aan staat, zie je hieronder.",
    p_stop: "Betalingen staan stil", p_stop_p: "Er gaat niets weg tot een eigenaar het weer aanzet.", p_stop_b: "Weer starten",
    p_none: "Stel een passkey voor betalingen in", p_none_p: "Zonder passkey kan geen betaling boven de limiet getekend worden.", p_none_b: "Instellen", p_key: "Zet Face ID aan voor betalingen", p_key_p: "Met Face ID log je al in. Betalingen hebben een eigen sleutel, zodat iemand met alleen je inlog nooit kan betalen. Je maakt hem één keer.", p_key_b: "Zet aan",
    p_one: "Voeg een tweede sleutel toe", p_one_p: "Raak je je telefoon kwijt, dan kun je niet tekenen. Een tweede telefoon of een beveiligingssleutel lost dat op.", p_one_b: "Sleutel toevoegen",
    p_list: "De sanctielijst is verouderd", p_list_p: "Betalingen boven de limiet wachten tot de eigenaar van het platform hem bijwerkt.", p_list_b: "Bekijk leveranciers",
    p_pause: "Een alarm heeft elke betaling gepauzeerd", p_pause_p: "De pauze eindigt vanzelf om {until}. Een eigenaar kan hem eerder opheffen met een passkey, onder Wat opvalt.", p_pause_b: "Bekijk het",
    p_read: "Purser kan de rekeningen van je leveranciers bij Airwallex niet lezen", p_read_p: "Sinds {since} was geen van de {n} rekeningen die Purser probeerde te lezen, dus er wordt niets verstuurd. Waarschijnlijk is er iets veranderd of stuk bij Airwallex. Kijk daar of niemand de rekeningen van je leveranciers heeft gewijzigd.", p_read_b: "Bekijk de facturen",
    p_guard: "De bewaker wacht op jou", p_guard_p: "{n} voorstellen wachten op je ja of nee.", p_guard_p1: "Eén voorstel wacht op je ja of nee.", p_guard_b: "Bekijk het", p_case_b: "Bekijk het",
    p_tell: "Buiten Purser hoort niemand van een betaling", p_tell_p: "Voeg Slack, Teams, ntfy of een e-mailadres toe, dan merk je een betaling die je niet tekende.", p_tell_b: "Kanaal toevoegen",
    p_find: "Iets om naar te kijken", p_find_p: "{name}, in de laatste 24 uur.", p_find_b: "Bekijk",
    f_canary_trips: "Een geplante testrekening dook op in een betaling", f_canary_trips_p: "De betaling is geweigerd. Misschien test iemand je beveiliging.",
    f_failed_passkey_attempts: "Veel inlogpogingen mislukten", f_failed_passkey_attempts_p: "De passkey klopte steeds niet, in de laatste 24 uur. Kijk wie het probeerde.",
    f_webhook_hmac_failures: "Veel berichten hadden een verkeerde handtekening", f_webhook_hmac_failures_p: "Purser weigerde ze allemaal. Een partner wisselde van sleutel, of iemand stuurt valse.",
    f_rate_limit_hits: "Heel veel verzoeken in één uur", f_rate_limit_hits_p: "Purser wees ze af. Een programma zit vast, of iemand overspoelt het.",
    f_integrity_alarms: "Een beveiliging kon haar werk niet doen", f_integrity_alarms_p: "Het gebeurde in de laatste 24 uur. Kijk ernaar voor de volgende betaling.",
    i_confirmation_undelivered: "Een getekende betaling is aan niemand bevestigd", i_confirmation_undelivered_p: "Het bericht naar je kanaal kwam niet aan. Controleer of jij die betaling tekende, en daarna het kanaal.",
    i_audit_checkpoint_reset: "De getekende staat van je auditlog begon opnieuw", i_audit_checkpoint_reset_p: "Vertelde niemand van Purser waarom, stop dan de betalingen en vraag het na.",
    i_audit_anchor_unsigned: "Een getekende staat van je auditlog mist zijn handtekening", i_audit_anchor_unsigned_p: "Purser houdt vast wat ervan afhangt. Vraag het na voor de volgende betaling.",
    i_approval_log: "Het logboek van goedkeuringen klopt niet", i_approval_log_p: "Kijk bij Goedkeuringen om welke het gaat, voor je meer goedkeurt.",
    i_bank_difference_late: "Een betaling is bij de bank anders, en de dag ervoor is voorbij", i_bank_difference_late_p: "Bekijk hem bij Betalingen. Een van jullie zoekt het uit, iemand anders sluit het af.",
    i_keylog: "De lijst met goedkeuringssleutels klopt niet", i_keylog_p: "Controleer wie mag goedkeuren voor de volgende betaling.",
    s_h: "Tekenen", w_h: "Bewaken", all_set: "Alle beveiligingsinstellingen", on: "Aan", off: "Uit", always: "Altijd aan", change: "Wijzig", setup: "Instellen", add: "Toevoegen", invite: "Nodig iemand uit", stop: "Stop",
    k_both: "Een passkey en een post-quantumsleutel", k_both_p: "Elke goedkeuring heeft beide handtekeningen nodig.", k_pass: "Een passkey", k_pass_p: "Elke goedkeuring heeft zijn handtekening over de exacte betaling.", k_pass_pq: "Elke goedkeuring heeft zijn handtekening over de exacte betaling. De post-quantumsleutel telt vanaf de eerste die je toevoegt.", k_no: "Nog geen passkey voor betalingen.", k_in: "Je kunt ermee inloggen. Betalingen tekenen staat nog niet aan.",
    a_alone: "Purser betaalt alleen tot {amt}", a_alone_p: "Verhogen kan alleen met een handtekening.", a_prac: "Purser betaalt oefenfacturen tot {amt}", a_prac_p: "Dat heb je zelf aangezet. Elke andere betaling heeft een handtekening nodig.", a_none: "Elke betaling heeft een handtekening nodig", a_none_p: "Purser betaalt niets vanzelf. Een limiet instellen kan alleen met een handtekening.",
    two: "Een tweede persoon boven {amt}", two_p: "Twee mensen tekenen die betalingen.", two_off: "Jij bent de enige die kan tekenen, dus dit staat uit. Een betaling boven dat bedrag wacht tot iemand anders ook kan tekenen.", two_no: "Een tweede persoon voor grote betalingen", two_no_p: "Niet ingesteld. Nodig eerst iemand uit en stel dan het bedrag in.",
    b_h: "Een gewijzigd rekeningnummer wordt altijd tegengehouden", b_0: "Het gebeurde niet in de laatste acht weken.", b_1: "Eén keer in de laatste acht weken.", b_n: "{n} keer in de laatste acht weken.",
    l_h: "Sanctielijst", l_0: "Vandaag bijgewerkt. Betalingen wachten als hij ouder is dan 7 dagen.", l_1: "Gisteren bijgewerkt. Betalingen wachten als hij ouder is dan 7 dagen.", l_n: "{n} dagen geleden bijgewerkt. Betalingen wachten als hij ouder is dan 7 dagen.", l_old: "Ouder dan 7 dagen. Betalingen boven de limiet wachten.", l_no: "Er is nog geen lijst. Betalingen boven de limiet wachten.",
    t_h: "Iemand buiten Purser hoort van een betaling", t_1: "Eén kanaal krijgt bericht.", t_n: "{n} kanalen krijgen bericht.", t_0: "Nog niemand.",
    e_h: "Alle betalingen stoppen", e_p: "Er gaat niets weg tot een eigenaar het weer aanzet.", e_on: "Gestopt",
    rest_h: "Elke laag, bevinding en elk signaal",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const SECURITY_TOP_JS = String.raw`
${/* --- The Security centre's first part (cloud/src/consoleSecurity.ts) ---------------------------------------------------- */""}
const ST_W=` + json(SECURITY_TOP_WORDS) + String.raw`;
function st1(k,v){const W=ST_W[NL?'nl':'en'];let s=W[k]??ST_W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s}
${/* What it says, from the answers alone (null: that answer did not come). Pure, so its test needs no page. */""}
function securityTopOf(m,o){
  const E=o.engine,A=o.area,T=o.alerts,L=o.health&&o.health.sanctions&&o.health.sanctions.status!=='unknown'?o.health.sanctions:null,H=o.home,G=o.guard,P=o.posture;
  const may=!!m.approves||(m.scopes||[]).includes('approve'),owner=(m.scopes||[]).includes('admin');
  const set=(k)=>{for(const g of (A&&A.groups)||[])for(const s of g.settings)if(s.key===k)return s.value;return null};
  const open=[],sign=[],watch=[],l=NL?'nl':'en',stopped=!!(E&&((E.emergency_stop&&E.emergency_stop.on)||E.person_stop));
  if(stopped)open.push({k:'p_stop',act:'stop'});
  ${/* The engine paused every payment after a critical alarm (src/policy/alarmPause.ts): never "everything is on" meanwhile. */""}
  if(E&&E.alarm_pause)open.push({k:'p_pause',p:st1('p_pause_p',{until:stamp(E.alarm_pause.until)}),at:'sc-guard'});
  ${/* No supplier's account can be read (src/policy/payeeAtBank.ts): one sentence here, not one alarm per bill. */""}
  if(E&&E.payees_unreadable)open.push({k:'p_read',p:st1('p_read_p',{since:stamp(E.payees_unreadable.since),n:E.payees_unreadable.payees}),href:'#/invoices'});
  ${/* A key of a kind the FIDO Alliance reports unsafe (./continuity.ts): each key by its name, the line as the server wrote it. */""}
  open.push(...E?.continuity?.top?.[l]||[]);
  if(E&&may&&!E.my_passkey)open.push({k:o.signedIn?'p_key':'p_none',act:'passkey'});
  ${/* A pilot plays with test money and one phone: a second key is offered in Settings, not as something that is wrong. */""}
  else if(may&&!(m.sandbox&&m.sandbox.on)&&E?.continuity?.warnings?.some((w)=>w.code==='one_key'&&m.user&&w.person===m.user.id))open.push({k:'p_one',href:'#/settings?at=security'});
  if(L&&!L.ok)open.push({k:'p_list',href:'#/suppliers'});
  if(G&&(G.proposals||[]).length)open.push({k:'p_guard',p:G.proposals.length===1?st1('p_guard_p1'):st1('p_guard_p',{n:G.proposals.length}),at:'sc-guard'});
  ${/* What the guard stopped and nobody looked at yet (./guardFacts.ts): never "nothing needs your attention" while a supplier or a payment stands still. */""}
  for(const c of ((G&&G.cases)||[]).filter((x)=>x.stops.length&&!(E&&E.alarm_pause&&x.stops.every((s)=>s.action==='alarm_pause'))).slice(0,3))open.push({k:'p_case',h:c.title[l],p:c.lines[l][0]+' '+c.lines[l][3],at:'sc-guard'});
  ${/* Who hears of a payment outside Purser: a channel that works now or waits out its first day. A fact of the set-up, not an alarm. */""}
  if(E&&owner&&T&&!(m.sandbox&&m.sandbox.on)&&!(T.targets||[]).length&&!(T.channels&&T.channels.webhook))open.push({k:'p_tell',href:'#/connections?at=alerts'});
  ${/* Only this company's own signals count here, each by its name in words: the repository's record is the platform's work, listed further down. */""}
  for(const f of ((P&&P.findings)||[]).filter((x)=>x.layer==='runtime'&&['critical','high'].includes(x.severity)).slice(0,3)){const id=String(f.id||'').replace('runtime:','');
    const whats=id==='integrity_alarms'?(P.integrity||[]).map((w)=>/^(keylog|revocation)_/.test(w)?'keylog':/^approval_log_/.test(w)?'approval_log':w):[],i=whats.find((w)=>ST_W.en['i_'+w]);
    const k=i?'i_'+i:ST_W.en['f_'+id]?'f_'+id:null;open.push(k?{k:'p_find',h:st1(k),p:st1(k+'_p'),at:'sc-findings'}:{k:'p_find',p:st1('p_find_p',{name:f.subject||f.title}),at:'sc-findings'})}
  if(E){const n=(E.passkeys||[]).length,both=!!(E.require_hybrid&&E.require_hybrid.enforced);
    sign.push(n?{h:st1(both?'k_both':'k_pass'),p:st1(both?'k_both_p':E.require_hybrid&&E.require_hybrid.on?'k_pass_pq':'k_pass_p'),on:true,act:'change',href:'#/settings?at=continuity'}:{h:st1('k_pass'),p:st1(o.signedIn&&may?'k_in':'k_no'),on:false,act:may?'setup':null,does:'passkey'})}
  if(A){const alone=set('ap.alone_eur'),two=set('approval.four_eyes_eur'),pos=(v)=>!!v&&toCents(v)>0;
    const pl=E&&E.practice_limit;sign.push({h:pos(alone)?st1('a_alone',{amt:ma('EUR',alone)}):pl?st1('a_prac',{amt:ma(pl.currency,pl.amount)}):st1('a_none'),p:st1(pos(alone)?'a_alone_p':pl?'a_prac_p':'a_none_p'),act:owner?'change':null,href:'#/security-settings',on:true});
    ${/* On only when a second person can really sign: with one approver the engine lets such a payment wait, and this page says that. */""}
    const pair=!(E&&E.continuity&&E.continuity.checks&&E.continuity.checks.two_approvers===false);
    sign.push(two!==null&&two!==''?pair?{h:st1('two',{amt:ma('EUR',two)}),p:st1('two_p'),act:owner?'change':null,href:'#/security-settings',on:true}:{h:st1('two',{amt:ma('EUR',two)}),p:st1('two_off'),act:owner?'invite':null,href:'#/settings?at=people',on:false}:{h:st1('two_no'),p:st1('two_no_p'),act:owner?'invite':null,href:'#/settings?at=people',on:null})}
  if(H){const r=H.held.reasons.find((x)=>x.code==='bank_details_changed'),n=r?r.count:0;watch.push({h:st1('b_h'),p:n===0?st1('b_0'):n===1?st1('b_1'):st1('b_n',{n}),on:true,said:st1('always')})}
  if(L){const d=L.age_days===null?null:Math.floor(L.age_days);watch.push({h:st1('l_h'),p:L.ok?d===0?st1('l_0'):d===1?st1('l_1'):st1('l_n',{n:d}):st1(L.status==='missing'?'l_no':'l_old'),on:!!L.ok,said:L.ok?st1('always'):null})}
  if(E&&owner&&T){const n=(T.targets||[]).length+(T.channels&&T.channels.webhook?1:0);watch.push({h:st1('t_h'),p:n?n===1?st1('t_1'):st1('t_n',{n}):st1('t_0'),act:n?'change':'add',href:'#/connections?at=alerts',on:n>0})}
  if(E&&E.emergency_stop)watch.push({h:st1('e_h'),p:st1('e_p'),act:stopped?null:'stop',on:stopped?false:null,said:stopped?st1('e_on'):null});
  const n=open.length,off=[...sign,...watch].some((r)=>r.on===false);
  return {open,sign,watch,h:n===0?st1('h0'):n===1?st1('h1'):st1('hn',{n:st1('words')[n]||n}),p:off?st1('some_off'):st1(n?'rest_on':'all_on')}}
function securityTop(m,o){
  const T=securityTopOf(m,o);const out=[head(T.h,T.p)];
  const go1=(r,words,cls)=>{${/* The passkey that signs payments, made here: until 27 Dec it could only be made on a payment that waited. */""}
    if(r.act==='passkey'||r.does==='passkey'){const b=btn(words,cls,'key-round');b.onclick=async()=>{b.disabled=true;const row=b.closest('.card');try{await CONT_ACTS.firstKey();engineStale();route()}catch(e){b.disabled=false;if(!(e instanceof Expired)){for(const x of row.querySelectorAll('.st-err'))x.remove();const n=note(e.message,'bad');n.classList.add('st-err');n.setAttribute('role','alert');row.append(n)}}};return b}
    if(r.act==='stop'){const b=btn(words,cls);b.onclick=openStop;return b}
    if(r.at){const b=btn(words,cls);b.onclick=()=>{const d=document.querySelector('.st-rest');if(d)d.open=true;const n=document.getElementById(r.at);if(n)n.scrollIntoView({block:'start'})};return b}
    const a=el('a','btn'+(cls?' '+cls:''),words);a.href=r.href;return a};
  for(const r of T.open){const c=el('div','card rows st-open',[el('div','row-s',[ic('triangle-alert'),el('div','',[el('b','',r.h||st1(r.k)),el('span','m',r.p||st1(r.k+'_p'))]),go1(r,st1(r.k+'_b'),'primary')])]);out.push(c)}
  const list=(h,rows,more)=>{if(!rows.length)return;out.push(tdLab(h,more?st1('all_set'):null,'#/security-settings'),el('div','card rows',rows.map((r)=>{const says=r.on===null?null:el('span','st'+(r.on?' ok':' held'),r.said||st1(r.on?'on':'off')),right=r.act?el('div','st-do',[says,go1(r,st1(r.act),r.on===false?'primary':'')]):says;
    return el('div','row-s st-row',[el('div','',[el('b','',r.h),el('span','m',r.p)]),right])})))};
  list(st1('s_h'),T.sign,!!o.area);list(st1('w_h'),T.watch);return out}
`;
