// The console's own part for people and data (24 Dec 2026): the record of data breaches with its clock (./incidents.ts).
// Its words are here, English and Dutch beside each other. What a person wrote is text, never HTML.
import { NOT_FOUND } from "../../src/lib/personSearch.js";
export const GOV_WORDS = {
  en: {
    tab: "Incidents", none: "No data breach written down.", run1: "{left} left to tell the authority.", run1_late: "The {h} hours are over. Say here whether you reported it.", quiet: "No clock is running.",
    what_is: "Write down every breach of personal data, small ones too: data lost, sent to the wrong person, or seen by someone who should not. From the moment you know, you have {h} hours to tell the authority, unless people run no risk from it.",
    not_us: "Purser sends nothing to the authority. In the Netherlands that is the Autoriteit Persoonsgegevens.", open_b: "Write down a breach",
    f_aware: "When did you know?", f_what: "What happened?", f_what_h: "No names and no account numbers.", f_data: "Which data?", f_people: "Whose data?", f_np: "About how many people?", f_nr: "About how many records?", f_eff: "What may it lead to?", f_done: "What did you do about it?", save: "Write it down", cancel: "Cancel", opt: "not needed now",
    d_name: "Names", d_contact: "Contact details", d_bank: "Bank accounts", d_invoice: "Invoices", d_login: "Sign-in details", d_identity: "Identity papers", d_special: "Health or other special data", d_other: "Other",
    p_staff: "Staff", p_suppliers: "Suppliers", p_customers: "Customers", p_other: "Others",
    from_you: "Your company knew on {at}", from_purser: "Purser told you on {at} ({ref})", left: "{left} left", late: "{over} too late", s_reported: "Reported", s_reported_late: "Reported late", s_not_reported: "Not reported", days: "{n} days", day: "1 day", hours: "{n} hours", hour: "1 hour", under: "under an hour",
    l_opened: "Written down", l_added: "Added", l_reported: "Reported to the authority", l_not_reported: "Not reported", l_ref: "Reference {ref}, sent {at}", l_aware: "You knew on {at}", l_late: "Why it was late: {why}", l_eff: "May lead to: {s}", l_done: "Done: {s}", l_prop: "Purser proposes: {s}", l_unk: "Not known yet: {s}", l_about: "About {p}", l_np: "{n} people", l_nr: "{n} records", l_by: "{at}, by {who}", l_purser: "Purser", l_closed: "These words cannot be opened now.",
    b_reported: "We reported it", b_not: "We don't report it", b_add: "Add a line", b_text: "Text for the authority", t_sub: "Made from your own lines. Fill in what stands between brackets.", copy: "Copy", copied: "Copied", as_en: "English", as_nl: "Dutch",
    r_when: "When did you report it?", r_ref: "The reference you got", r_late: "Why is it later than {h} hours?", r_save: "Save", n_why: "Why not?", n_why_h: "For example: the data was encrypted and the key is safe.", a_what: "What is new, or what was wrong?", a_aware: "You knew at another time?", kept: "A line stays as it is. Something wrong? Add a line that says so.",
    home: "Data breach: {left} left to report it", home_late: "Data breach: the {h} hours to report it are over", home_n: "{n} data breaches: {left} left for the first", home_b: "Look",
    home_again: "Data breach: there is more to know. Look again at your choice", home_unread: "We could not see whether a data breach clock runs.", home_pay0: "No payment waits for you.", s_again: "Look again", again_p: "Purser sent more after you wrote that you would not report it. Look again, and decide.",
    who_h: "Who gets your data", who_sub: "The services that handle your company's data, as they are set now.", who_always: "Always", who_always_s: "This is how Purser runs for your company. There is no switch for these.", who_on: "On, and your company can switch it off", who_off: "{n} services get nothing", who_off_s: "They are off for your company.", who_us: "United States", who_eu_in_part: "Stored in the EU; requests and logs can be elsewhere", who_sw: "You can switch this off:", who_sw_a: "Your pilot, Claude for your company", who_all: "Where each one is, and what it gets",
    sv_cloudflare: "Runs Purser and keeps your data", sv_airwallex: "Payments and cards, with practice money today", sv_anthropic: "Its model Claude reads your invoices and answers questions", "sv_aws-bedrock": "Runs Claude when Anthropic does not answer", sv_resend: "Sends our e-mails", sv_twilio: "Sends alerts by WhatsApp", sv_slack: "Alerts in your Slack channel", sv_ntfy: "Alerts as a push message", sv_microsoft: "Teams, sign-in, or push messages on Windows", sv_google: "Sign-in, or push messages on Android and Chrome", sv_apple: "Sign-in, or push messages on iPhone and Mac", sv_moneybird: "Your accounting package", sv_xero: "Your accounting package", sv_intuit: "Your accounting package", sv_exact: "Your accounting package", "sv_google-cloud-kms": "Keeps your company's own key", "sv_aws-kms": "Keeps your company's own key", "sv_evidence-store": "Your own copy of what happened, outside Purser", sv_mozilla: "Push messages in Firefox",
    ch_h: "This changes soon", ch_h_now: "This changed", ch_was: "{from} became {to}", ch_since: "Since {at}", ch_model_was: "The model changed on {at}: {what}", ch_new: "New: {to}", ch_from: "{from} becomes {to}", ch_on: "From {at}", ch_early: "Sooner than usual: {why}", ch_model: "The model changes on {at}: {what}",
    ps_h: "Someone asks about their data", ps_sub: "Which invoices name this person? Fill in a name, an e-mail address or an IBAN.", ps_l: "Name, e-mail address or IBAN", ps_b: "Search", ps_none: NOT_FOUND.en.said, ps_none_then: NOT_FOUND.en.then, ps_one: "1 invoice names this person.", ps_n: "{n} invoices name this person.", ps_busy: "Looking: {n} of {of} invoices.", ps_cut: "The search stopped after {n} of {of} invoices. Search again for the whole answer.", ps_shut1: "1 invoice could not be read whole, so we don't know. Open it and look:", ps_shut: "{n} invoices could not be read whole, so we don't know. Open them and look:",
    pd_b: "Their data", pd_l: "Their data: {name}, download a copy", pd_done: "Copy made. Every owner is told. Read the notes and messages in it before you give it away: they may name someone else.",
  },
  nl: {
    tab: "Incidenten", none: "Er is geen datalek opgeschreven.", run1: "Nog {left} om het te melden.", run1_late: "De {h} uur zijn voorbij. Zeg hier of je het meldde.", quiet: "Er loopt geen klok.",
    what_is: "Schrijf elk datalek op, ook een klein: gegevens die kwijt zijn, bij de verkeerde kwamen, of gezien zijn door wie dat niet mag. Vanaf het moment dat je het weet heb je {h} uur om het te melden, tenzij mensen er geen risico door lopen.",
    not_us: "Purser stuurt niets naar de toezichthouder. In Nederland is dat de Autoriteit Persoonsgegevens.", open_b: "Datalek opschrijven",
    f_aware: "Wanneer wist je het?", f_what: "Wat is er gebeurd?", f_what_h: "Geen namen en geen rekeningnummers.", f_data: "Welke gegevens?", f_people: "Van wie?", f_np: "Van ongeveer hoeveel mensen?", f_nr: "Ongeveer hoeveel gegevens?", f_eff: "Wat kan het gevolg zijn?", f_done: "Wat deed je eraan?", save: "Opschrijven", cancel: "Annuleren", opt: "hoeft nu niet",
    d_name: "Namen", d_contact: "Contactgegevens", d_bank: "Rekeningnummers", d_invoice: "Facturen", d_login: "Inloggegevens", d_identity: "Identiteitsbewijzen", d_special: "Gezondheid of andere bijzondere gegevens", d_other: "Anders",
    p_staff: "Medewerkers", p_suppliers: "Leveranciers", p_customers: "Klanten", p_other: "Anderen",
    from_you: "Je bedrijf wist het op {at}", from_purser: "Purser vertelde het op {at} ({ref})", left: "Nog {left}", late: "{over} te laat", s_reported: "Gemeld", s_reported_late: "Te laat gemeld", s_not_reported: "Niet gemeld", days: "{n} dagen", day: "1 dag", hours: "{n} uur", hour: "1 uur", under: "minder dan een uur",
    l_opened: "Opgeschreven", l_added: "Aangevuld", l_reported: "Gemeld bij de toezichthouder", l_not_reported: "Niet gemeld", l_ref: "Kenmerk {ref}, verstuurd {at}", l_aware: "Je wist het op {at}", l_late: "Waarom het te laat was: {why}", l_eff: "Mogelijk gevolg: {s}", l_done: "Gedaan: {s}", l_prop: "Purser stelt voor: {s}", l_unk: "Nog niet bekend: {s}", l_about: "Ongeveer {p}", l_np: "{n} mensen", l_nr: "{n} gegevens", l_by: "{at}, door {who}", l_purser: "Purser", l_closed: "Deze woorden zijn nu niet te openen.",
    b_reported: "We hebben het gemeld", b_not: "We melden het niet", b_add: "Regel toevoegen", b_text: "Tekst voor de toezichthouder", t_sub: "Gemaakt van je eigen regels. Vul in wat tussen haken staat.", copy: "Kopiëren", copied: "Gekopieerd", as_en: "Engels", as_nl: "Nederlands",
    r_when: "Wanneer meldde je het?", r_ref: "Het kenmerk dat je kreeg", r_late: "Waarom is het later dan {h} uur?", r_save: "Opslaan", n_why: "Waarom niet?", n_why_h: "Bijvoorbeeld: de gegevens waren versleuteld en de sleutel is veilig.", a_what: "Wat is er nieuw, of wat klopte niet?", a_aware: "Wist je het op een ander moment?", kept: "Een regel blijft zoals hij is. Klopt er iets niet? Voeg een regel toe die dat zegt.",
    home: "Datalek: nog {left} om het te melden", home_late: "Datalek: de {h} uur om het te melden zijn voorbij", home_n: "{n} datalekken: nog {left} voor het eerste", home_b: "Bekijk",
    home_again: "Datalek: er is meer bekend. Kijk opnieuw naar je keuze", home_unread: "We konden niet zien of er een klok loopt voor een datalek.", home_pay0: "Er wacht geen betaling op jou.", s_again: "Kijk opnieuw", again_p: "Purser stuurde meer nadat je schreef dat je het niet meldt. Kijk opnieuw en beslis.",
    who_h: "Wie krijgt je gegevens", who_sub: "De diensten die gegevens van je bedrijf verwerken, zoals het nu staat.", who_always: "Altijd", who_always_s: "Zo draait Purser voor je bedrijf. Deze kun je niet uitzetten.", who_on: "Aan, en je bedrijf kan het uitzetten", who_off: "{n} diensten krijgen niets", who_off_s: "Ze staan uit voor je bedrijf.", who_us: "Verenigde Staten", who_eu_in_part: "Opgeslagen in de EU; verzoeken en logs kunnen elders zijn", who_sw: "Je kunt dit uitzetten:", who_sw_a: "Je pilot, Claude voor je bedrijf", who_all: "Waar elke dienst staat en wat die krijgt",
    sv_cloudflare: "Hier draait Purser en staan je gegevens", sv_airwallex: "Betalingen en kaarten, nu nog met oefengeld", sv_anthropic: "Het model Claude leest je facturen en beantwoordt vragen", "sv_aws-bedrock": "Draait Claude als Anthropic niet antwoordt", sv_resend: "Verstuurt onze e-mails", sv_twilio: "Stuurt meldingen via WhatsApp", sv_slack: "Meldingen in je Slack-kanaal", sv_ntfy: "Meldingen als pushbericht", sv_microsoft: "Teams, inloggen, of pushberichten op Windows", sv_google: "Inloggen, of pushberichten op Android en Chrome", sv_apple: "Inloggen, of pushberichten op iPhone en Mac", sv_moneybird: "Je boekhoudpakket", sv_xero: "Je boekhoudpakket", sv_intuit: "Je boekhoudpakket", sv_exact: "Je boekhoudpakket", "sv_google-cloud-kms": "Bewaart de eigen sleutel van je bedrijf", "sv_aws-kms": "Bewaart de eigen sleutel van je bedrijf", "sv_evidence-store": "Je eigen kopie van wat er gebeurde, buiten Purser", sv_mozilla: "Pushberichten in Firefox",
    ch_h: "Dit verandert binnenkort", ch_h_now: "Dit is veranderd", ch_was: "{from} werd {to}", ch_since: "Sinds {at}", ch_model_was: "Het model veranderde op {at}: {what}", ch_new: "Nieuw: {to}", ch_from: "{from} wordt {to}", ch_on: "Vanaf {at}", ch_early: "Eerder dan normaal: {why}", ch_model: "Het model verandert op {at}: {what}",
    ps_h: "Iemand vraagt naar zijn gegevens", ps_sub: "Op welke facturen staat deze persoon? Vul een naam, een e-mailadres of een IBAN in.", ps_l: "Naam, e-mailadres of IBAN", ps_b: "Zoeken", ps_none: NOT_FOUND.nl.said, ps_none_then: NOT_FOUND.nl.then, ps_one: "Deze persoon staat op 1 factuur.", ps_n: "Deze persoon staat op {n} facturen.", ps_busy: "We zoeken: {n} van {of} facturen.", ps_cut: "Het zoeken stopte na {n} van {of} facturen. Zoek opnieuw voor het hele antwoord.", ps_shut1: "1 factuur konden we niet helemaal lezen, dus dat weten we niet. Open hem en kijk zelf:", ps_shut: "{n} facturen konden we niet helemaal lezen, dus dat weten we niet. Open ze en kijk zelf:",
    pd_b: "Gegevens", pd_l: "Gegevens: {name}, kopie downloaden", pd_done: "Kopie gemaakt. Elke eigenaar krijgt bericht. Lees de notities en berichten erin voordat je hem geeft: er kan een ander in staan.",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const GOV_JS = String.raw`
${/* --- People and data (cloud/src/consoleGov.ts) ---------------------------------------------------------------------------- */""}
const GV_W=` + json(GOV_WORDS) + String.raw`;
const gvw=(k,v)=>{let s=GV_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/** Who reads and writes the record of data breaches: a signed-in owner or CFO, with their passkey. */ ""}
const gvMay=(m)=>!!(m&&m.kind==='session'&&!m.demo&&!m.via&&(m.role==='owner'||m.role==='cfo'));
const gvAt=(iso)=>new Date(iso).toLocaleString(NL?'nl-NL':'en-GB',{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'});
${/** A stretch of time in words: whole days from two days on, else whole hours, always rounded down. Pure. */ ""}
const gvSpan=(ms)=>{const h=Math.floor(Math.abs(ms)/3600000);if(h<1)return gvw('under');if(h>=48){return gvw('days',{n:Math.floor(h/24)})}return h===1?gvw('hour'):gvw('hours',{n:h})};
let gvN=0;
${/** One question with its field; the words are the field's label. */ ""}
function gvAsk(label,input,hint){input.id='gv-'+(++gvN);const l=el('label','',label);l.htmlFor=input.id;const kids=[l];if(hint){const h=el('p','sub',hint);h.id=input.id+'-h';input.setAttribute('aria-describedby',h.id);kids.push(h)}kids.push(input);return el('div','gv-f',kids)}
const gvArea=(rows)=>{const x=el('textarea','');x.rows=rows||3;x.maxLength=4000;return x};
const gvTime=(iso)=>{const x=el('input','');x.type='datetime-local';if(iso){const d=new Date(iso);x.value=new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)}return x};
const gvNum=()=>{const x=el('input','');x.type='number';x.min='0';x.step='1';x.inputMode='numeric';return x};
function gvChecks(label,keys,pre){const box=el('fieldset','gv-c',[el('legend','',label),el('div','gv-cl',keys.map((k)=>{const i=el('input','');i.type='checkbox';i.value=k;return el('label','',[i,gvw(pre+k)])}))]);return {el:box,get:()=>[...box.querySelectorAll('input:checked')].map((i)=>i.value)}}
${/** A form's end: its button, "Cancel", and where a refusal is said. */ ""}
function gvForm(kids,save,send,close){const say=el('div','');say.setAttribute('role','status');const b=btn(save,'primary'),x=btn(gvw('cancel'));x.onclick=close;const f=el('form','gv-form',[...kids,el('div','acts',[b,x]),say]);b.type='submit';
  f.onsubmit=async(e)=>{e.preventDefault();b.disabled=true;say.replaceChildren();try{await send()}catch(err){if(!(err instanceof Expired))say.replaceChildren(note(err.message,'bad'))}finally{b.disabled=false}};return f}
const gvIso=(v)=>v?new Date(v).toISOString():undefined;
const gvSome=(o)=>Object.fromEntries(Object.entries(o).filter(([,v])=>v!==undefined&&v!==''&&!(Array.isArray(v)&&!v.length)&&!(typeof v==='number'&&isNaN(v))));
const GV_DATA=['name','contact','bank','invoice','login','identity','special','other'],GV_PEOPLE=['staff','suppliers','customers','other'];
function gvOpenForm(done,close){
  const aware=gvTime(new Date().toISOString()),what=gvArea(4),eff=gvArea(2),did=gvArea(2),np=gvNum(),nr=gvNum(),data=gvChecks(gvw('f_data'),GV_DATA,'d_'),who=gvChecks(gvw('f_people'),GV_PEOPLE,'p_');what.required=true;aware.required=true;
  return gvForm([gvAsk(gvw('f_aware'),aware),gvAsk(gvw('f_what'),what,gvw('f_what_h')),data.el,who.el,el('div','gv-two',[gvAsk(gvw('f_np'),np),gvAsk(gvw('f_nr'),nr)]),gvAsk(gvw('f_eff'),eff),gvAsk(gvw('f_done'),did)],gvw('save'),async()=>{
    await api('/v1/incidents',{method:'POST',body:gvSome({aware_at:gvIso(aware.value),what:what.value.trim(),effects:eff.value.trim(),done:did.value.trim(),data:data.get(),people:who.get(),people_about:np.valueAsNumber,records_about:nr.valueAsNumber})});await done()},close)}
${/** The state of one incident in words. Pure but for the clock. */ ""}
function gvState(i){const ms=Date.parse(i.due_at)-Date.now();
  if(i.again)return [gvw('s_again'),'due'];
  if(i.status==='running')return ms>0?[gvw('left',{left:gvSpan(ms)}),ms<86400000?'due':'']:[gvw('late',{over:cap(gvSpan(ms))}),'due'];
  return i.status==='reported'?[gvw(i.late?'s_reported_late':'s_reported'),i.late?'due':'ok']:[gvw('s_not_reported'),'']}
function gvLine(i,l,names){
  const who=l.by.startsWith('platform:')?gvw('l_purser'):(names[l.by]||l.by),about=[l.people_about!==null?gvw('l_np',{n:l.people_about}):null,l.records_about!==null?gvw('l_nr',{n:l.records_about}):null].filter(Boolean).join(', ');
  const words=l.unreadable?[gvw('l_closed')]:[l.what,l.reason,l.reference?gvw('l_ref',{ref:l.reference,at:gvAt(l.reported_at)}):null,l.late_reason?gvw('l_late',{why:l.late_reason}):null,l.kind==='added'&&l.aware_at?gvw('l_aware',{at:gvAt(l.aware_at)}):null,about?gvw('l_about',{p:about}):null,l.effects?gvw('l_eff',{s:l.effects}):null,l.done?gvw('l_done',{s:l.done}):null,l.propose?gvw('l_prop',{s:l.propose}):null,l.unknown?gvw('l_unk',{s:l.unknown}):null].filter(Boolean);
  return el('li','',[el('div','gv-lh',[el('b','',gvw('l_'+l.kind)),el('span','sub',gvw('l_by',{at:gvAt(l.at),who}))]),...words.map((w)=>el('p','',w))])}
function gvText(i,h){let lang=NL?'nl':'en';const pre=el('pre','gv-txt',i.notice_text[lang]);pre.tabIndex=0;
  const cp=btn(gvw('copy'),'','copy');cp.onclick=async()=>{try{await navigator.clipboard.writeText(pre.textContent);cp.replaceChildren(ic('circle-check'),gvw('copied'))}catch(x){const r=document.createRange();r.selectNodeContents(pre);const s=getSelection();s.removeAllRanges();s.addRange(r)}};
  const sw=btn('');const name=()=>sw.replaceChildren(gvw(lang==='nl'?'as_en':'as_nl'));sw.onclick=()=>{lang=lang==='nl'?'en':'nl';pre.textContent=i.notice_text[lang];cp.replaceChildren(ic('copy'),gvw('copy'));name()};name();
  return el('div','gv-form',[el('p','sub',gvw('t_sub')),pre,el('div','acts',[cp,sw])])}
function gvCard(i,h,names,again){
  const [st,tone]=gvState(i),slot=el('div','');const show=(x)=>{slot.replaceChildren(x);const f=x.querySelector('textarea,input,pre');if(f)f.focus()},close=()=>slot.replaceChildren();
  const send=async(body)=>{await api('/v1/incidents/'+encodeURIComponent(i.id)+'/lines',{method:'POST',body:gvSome(body)});await again()};
  const reported=btn(gvw('b_reported'),i.status==='running'?'primary':''),not=btn(gvw('b_not')),add=btn(gvw('b_add')),txt=btn(gvw('b_text'));
  reported.onclick=()=>{const w=gvTime(new Date().toISOString()),r=el('input',''),y=gvArea(2);w.required=r.required=true;r.maxLength=200;const late=gvAsk(gvw('r_late',{h}),y);const look=()=>{const l=!!w.value&&new Date(w.value).getTime()>Date.parse(i.due_at);late.hidden=!l;y.required=l};w.oninput=look;look();
    show(gvForm([el('div','gv-two',[gvAsk(gvw('r_when'),w),gvAsk(gvw('r_ref'),r)]),late],gvw('r_save'),()=>send({kind:'reported',reported_at:gvIso(w.value),reference:r.value.trim(),late_reason:late.hidden?'':y.value.trim()}),close))};
  not.onclick=()=>{const y=gvArea(3);y.required=true;show(gvForm([gvAsk(gvw('n_why'),y,gvw('n_why_h'))],gvw('r_save'),()=>send({kind:'not_reported',reason:y.value.trim()}),close))};
  add.onclick=()=>{const w=gvArea(3),a=gvTime(),p=gvNum(),r=gvNum(),e=gvArea(2),d=gvArea(2),y=gvArea(2);w.required=true;
    ${/* Another time of knowing can make a report late that was in time: then why is asked, as with the report itself. */""}
    const rep=i.status==='reported'?i.lines.filter((l)=>l.kind==='reported').at(-1):null,late=gvAsk(gvw('r_late',{h}),y);const look=()=>{const l=!!rep&&!!a.value&&Date.parse(rep.reported_at)>new Date(a.value).getTime()+h*3600000;late.hidden=!l;y.required=l&&!i.late};a.oninput=look;look();
    show(gvForm([gvAsk(gvw('a_what'),w,gvw('f_what_h')),el('div','gv-two',[gvAsk(gvw('f_np'),p),gvAsk(gvw('f_nr'),r)]),gvAsk(gvw('f_eff'),e),gvAsk(gvw('f_done'),d),gvAsk(gvw('a_aware'),a),late],gvw('r_save'),()=>send({kind:'added',what:w.value.trim(),aware_at:gvIso(a.value),late_reason:late.hidden?'':y.value.trim(),people_about:p.valueAsNumber,records_about:r.valueAsNumber,effects:e.value.trim(),done:d.value.trim()}),close))};
  txt.onclick=()=>show(gvText(i,h));
  const box=el('section','gv-i',[el('div','gv-ih',[el('h2','rec-h',i.source==='purser'?gvw('from_purser',{at:gvAt(i.lines[0].at),ref:i.purser_ref}):gvw('from_you',{at:gvAt(i.aware_at)})),el('span','gv-s '+tone,st)]),i.again?el('p','gv-p',gvw('again_p')):null,el('ol','gv-l',i.lines.map((l)=>gvLine(i,l,names))),el('div','acts',[i.status==='reported'?null:reported,i.status==='running'?not:null,txt,add].filter(Boolean)),slot]);box.dataset.id=i.id;return box}
async function gvIncidents(body){
  const [r,us]=await Promise.all([api('/v1/incidents'),api('/v1/users',{bg:true}).catch((e)=>{if(e instanceof Expired)throw e;return null})]);
  const names=Object.fromEntries(((us&&us.items)||[]).map((u)=>[u.id,u.display_name])),again=()=>gvIncidents(body);
  const run=r.items.filter((i)=>i.status==='running').sort((a,b)=>a.due_at.localeCompare(b.due_at)),ms=run[0]?Date.parse(run[0].due_at)-Date.now():0;
  const slot=el('div',''),b=btn(gvw('open_b'),r.items.length?'':'primary','file-text');b.id='gv-open';
  b.onclick=()=>{b.hidden=true;const f=gvOpenForm(again,()=>{slot.replaceChildren();b.hidden=false;b.focus()});slot.replaceChildren(f);f.querySelector('textarea').focus()};
  body.replaceChildren(el('section','rec-sec rec-sum',[el('p','rec-state'+(run.length&&ms<86400000?' due':''),!r.items.length?gvw('none'):!run.length?gvw('quiet'):run.length===1&&run[0].again?gvw('again_p'):ms>0?gvw('run1',{left:gvSpan(ms)}):gvw('run1_late',{h:r.hours})),el('p','gv-p',gvw('what_is',{h:r.hours})),el('p','gv-p',gvw('not_us')),el('div','row2',[b]),slot]),
    ...[...run,...r.items.filter((i)=>!run.includes(i))].map((i)=>gvCard(i,r.hours,names,again)),...(r.items.length?[el('p','sub',gvw('kept'))]:[]))}
${/** Home: what the clocks say in one line, or that they could not be read (c null); null when there is nothing to say. Pure but for the clock. */ ""}
const gvClock=(m,c)=>{if(!gvMay(m)||c===undefined)return null;if(!c)return {unread:true,text:gvw('home_unread')};
  const run=c.running||[],x=run[0];if(!x)return null;const ms=Date.parse(x.due_at)-Date.now();
  return {text:run.length===1&&x.again?gvw('home_again'):ms<=0?gvw('home_late',{h:c.hours}):run.length>1?gvw('home_n',{n:run.length,left:gvSpan(ms)}):gvw('home',{left:gvSpan(ms)})}};
const gvLook=()=>{const a=el('a','btn',gvw('home_b'));a.href='#/records/incidents';a.classList.add('gv-go');return a};
${/** That line above the heading, when something else waits too (./consoleToday.ts makes it the heading when nothing does). */ ""}
const gvBox=(b)=>{const box=el('div','card rows',[el('div','row-s',[tdMark('triangle-alert',b.unread?'':'bad'),el('div','',[el('b','',b.text)]),gvLook()])]);box.id='td-incident';return box};
${/* --- Who gets the data, and one person's data --- */""}
const gvDay=(d)=>new Date(d+'T12:00:00Z').toLocaleDateString(NL?'nl-NL':'en-GB',{day:'numeric',month:'long',year:'numeric'});
const gvChange=(c)=>c.from?gvw(c.began?'ch_was':'ch_from',{from:c.from,to:c.to}):gvw('ch_new',{to:c.to});
${/** One service: what it does, where it keeps the data as far as the register says (./whoGets.ts place), and its switch. */ ""}
const gvService=(p)=>{const sw=p.switch_at?el('a','',gvw('who_sw_a')):null;if(sw)sw.href=p.switch_at;
  return el('li','rec-row',[el('b','rec-name',String(p.name).replace(/ *\(.*\)$/,'')),p.place==='us'?el('span','rec-said',gvw('who_us')):null,el('span','rec-sub',[GV_W.en['sv_'+p.id]?gvw('sv_'+p.id):p.does,p.place==='eu_in_part'?el('span','gv-ln',gvw('who_eu_in_part')):null,sw?el('span','gv-ln',[gvw('who_sw')+' ',sw]):null])])};
${/** Records, Your data: the services in three groups, and before them what changes soon. */ ""}
function gvWho(r){
  const of=(g)=>(r.processors||[]).filter((p)=>p.group===g),off=of('off'),on=of('on');
  const group=(h,sub,rows)=>el('div','gv-g',[el('h3','',h),sub?el('p','sub',sub):null,el('ul','plain rec-rows',rows.map(gvService))]);
  const all=el('a','',gvw('who_all'));all.href='https://purseragent.com/subprocessors';all.rel='noopener';all.target='_blank';
  return el('section','rec-sec',[el('h2','rec-h',gvw('who_h')),el('p','sub',gvw('who_sub')),
    (r.coming||[]).length?el('div','gv-ch',[el('h3','',gvw(r.coming.every((c)=>c.began)?'ch_h_now':'ch_h')),...r.coming.map((c)=>el('div','',[el('b','',gvw(c.began?'ch_since':'ch_on',{at:gvDay(c.starts_on)})+': '+gvChange(c)),el('p','',c.says),c.sooner_because?el('p','',gvw('ch_early',{why:c.sooner_because})):null]))]):null,
    group(gvw('who_always'),gvw('who_always_s'),of('always')),on.length?group(gvw('who_on'),null,on):null,
    off.length?el('details','rec-month',[el('summary','',[el('b','',gvw('who_off',{n:off.length})),el('span','rec-sub',gvw('who_off_s'))]),el('ul','plain rec-rows',off.map(gvService))]):null,el('p','gv-p',[all])])}
${/** The Agents page: a new model said before it starts, or for a while after when it had to start at once. */ ""}
const gvModels=(r)=>(r.coming||[]).map((c)=>el('p','gv-p',gvw(c.began?'ch_model_was':'ch_model',{at:gvDay(c.starts_on),what:gvChange(c)})+' '+c.says));
${/** Records, Your data (an owner): the invoices that name a person. What was typed is sent in the body and kept nowhere. */ ""}
function gvPersonSearch(){
  const q=el('input','');q.type='text';q.autocomplete='off';q.maxLength=200;q.required=true;const b=btn(gvw('ps_b'),'primary');b.type='submit';const say=el('div','');say.setAttribute('role','status');
  const f=el('form','gv-ps',[gvAsk(gvw('ps_l'),q),b]);
  const ids=(xs)=>el('ul','plain gv-ids',xs.map((id)=>{const a=el('a','',id);a.href='#/invoices/'+encodeURIComponent(id);return el('li','',[a])}));
  f.onsubmit=async(e)=>{e.preventDefault();b.disabled=true;say.replaceChildren();const found=[],shut=[],ask=q.value.trim();let looked=0,of=0,next=null,last=null,bad=null;
    ${/* One part after another until every invoice was looked at; cut off half way, it says how far it came, never "not found". */""}
    try{do{last=await api('/v1/engine/person-search'+(NL?'?lang=nl':''),{method:'POST',body:{q:ask,...(next?{after:next}:{})}});
      found.push(...last.found_in);shut.push(...last.not_opened);looked+=last.looked;of=last.total;next=last.next;if(next)say.replaceChildren(el('p','gv-p',gvw('ps_busy',{n:looked,of})))}while(next)}catch(x){if(x instanceof Expired)return;bad=note(x.message,'bad')}finally{b.disabled=false}
    if(!last){say.replaceChildren(bad);return}
    const n=found.length;say.replaceChildren(el('div','gv-res',[n||!bad?el('b','',!n?gvw('ps_none'):n===1?gvw('ps_one'):gvw('ps_n',{n})):null,!n&&!bad?el('p','',gvw('ps_none_then')):null,n?ids(found):null,
      bad?el('p','',gvw('ps_cut',{n:looked,of})):null,bad,shut.length?el('p','',gvw(shut.length===1?'ps_shut1':'ps_shut',{n:shut.length})):null,shut.length?ids(shut):null,el('p','',last.searched),n?el('p','',last.stays):null]))};
  return el('section','rec-sec rec-sum',[el('h2','rec-h',gvw('ps_h')),el('p','gv-p',gvw('ps_sub')),f,say])}
${/** Settings, People: the copy an owner makes of one person's data; asks for the passkey first (a raw answer is not retried). */ ""}
function gvPersonData(p,name,box){const b=btn(gvw('pd_b'),'','download');b.setAttribute('aria-label',gvw('pd_l',{name}));b.title=gvw('pd_l',{name});
  b.onclick=async()=>{b.disabled=true;try{if(!(S.up&&S.up.exp>Date.now()))await stepUp();const r=await api('/v1/users/'+encodeURIComponent(p.id)+'/data'+(NL?'?lang=nl':''),{raw:true});saveFile(await r.blob(),'purser-person-'+p.id+'.json');box.append(note(gvw('pd_done'),'ok'))}catch(e){if(!(e instanceof Expired))box.append(note(e.message,'bad'))}finally{b.disabled=false}};return b}
`;

export const GOV_CSS = `
.gv-p { margin: 0 0 12px; max-width: 68ch; line-height: 1.5; } .gv-go { margin-left: auto; } .card#td-incident { margin-bottom: 20px; }
#view .gv-i { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 18px 20px; margin: 0 0 16px; } .gv-ih { display: flex; justify-content: space-between; align-items: baseline; gap: 6px 20px; flex-wrap: wrap; margin-bottom: 6px; } #view .gv-ih .rec-h { margin: 0; font-size: 17px; }
.gv-s { font-weight: 600; } .gv-s.due, #view .rec-state.due { color: var(--warn); } .gv-s.ok { color: var(--ok); }
#view .gv-l { list-style: none; margin: 0 0 16px; padding: 0; } #view .gv-l > li { padding: 14px 0; border-top: 1px solid var(--border); } #view .gv-l > li:first-child { border-top: 0; } .gv-lh { display: flex; justify-content: space-between; gap: 2px 16px; flex-wrap: wrap; } #view .gv-l p { margin: 4px 0 0; line-height: 1.5; overflow-wrap: anywhere; white-space: pre-line; max-width: 72ch; }
.gv-form { display: grid; gap: 18px; margin-top: 18px; padding-top: 18px; border-top: 1px solid var(--border); } .gv-form > * { min-width: 0; margin: 0; } .gv-f { display: grid; gap: 6px; } .gv-f[hidden] { display: none; } .gv-f label, .gv-c legend { font-weight: 600; font-size: 15px; } .gv-f .sub { margin: 0; } .gv-f :is(input, textarea) { width: 100%; min-width: 0; box-sizing: border-box; }
.gv-two { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; align-items: end; } .gv-c { border: 0; padding: 0; margin: 0; } .gv-c legend { padding: 0; margin-bottom: 8px; } .gv-cl { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 2px 18px; } .gv-cl label { display: flex; align-items: center; gap: 10px; min-height: 40px; font-size: 15px; }
#view .gv-txt { white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; font-size: 15px; line-height: 1.55; background: var(--sunken); color: var(--text); border: 0; border-radius: 12px; padding: 16px 18px; margin: 0; }
#view .gv-g { margin: 0 0 18px; } #view :is(.gv-g, .gv-ch) h3 { font-size: 16px; margin: 0 0 4px; } #view .gv-g .sub { margin: 0 0 10px; } #view .gv-g h3 + ul { margin-top: 10px; } #view .gv-ln { display: block; margin-top: 4px; color: var(--text); font-size: 15px; } .gv-ln a { display: inline-block; padding: 4px 0; }
#view .gv-ch { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 16px 20px; margin: 0 0 18px; display: grid; gap: 12px; } #view .gv-ch p { margin: 4px 0 0; line-height: 1.5; max-width: 72ch; }
.gv-ps { display: grid; grid-template-columns: minmax(0, 440px) auto; gap: 12px; align-items: end; justify-content: start; } .gv-res { margin-top: 18px; padding-top: 16px; border-top: 1px solid var(--border); } .gv-res p { margin: 10px 0 0; line-height: 1.5; max-width: 72ch; } #view .gv-ids { list-style: none; display: flex; flex-wrap: wrap; gap: 4px 18px; margin: 10px 0 0; padding: 0; } .gv-ids a { display: inline-flex; align-items: center; min-height: 32px; }
${/* Settings, People on a wide screen: who, role, last sign-in and status on one line, what an owner can do under it. */ ""}
@media (min-width: 761px) { #view table.ppl, #view table.ppl :is(thead, tbody) { display: block; } #view table.ppl tr { display: grid; grid-template-columns: minmax(0, 1.5fr) 130px minmax(0, 1.2fr) 100px; align-items: center; border-bottom: 1px solid var(--border); }
  #view table.ppl :is(th, td) { border: 0; min-width: 0; } #view table.ppl tbody tr:last-child { border-bottom: 0; } #view table.ppl th:last-child { display: none; } #view table.ppl td.acts { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 8px; text-align: left; white-space: normal; padding: 0 12px 16px; } #view table.ppl td.acts .btn { margin: 0; } #view table.ppl select { width: 100%; } }
@media (max-width: 760px) { .td-h .gv-go { margin-left: 0; } .gv-ps { grid-template-columns: 1fr; } .gv-ids a { min-height: 44px; } #view .gv-i { padding: 16px; } .gv-two { grid-template-columns: 1fr; } .gv-i .acts .btn { flex: 1 1 auto; } .gv-cl label { min-height: 44px; } }
`;
