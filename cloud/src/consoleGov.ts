// The console's own part for people and data (24 Dec 2026): the record of data breaches with its clock (./incidents.ts).
// Its words are here, English and Dutch beside each other. What a person wrote is text, never HTML.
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
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const GOV_JS = String.raw`
// --- People and data (cloud/src/consoleGov.ts) ----------------------------------------------------------------------------
const GV_W=` + json(GOV_WORDS) + String.raw`;
const gvw=(k,v)=>{let s=GV_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
/** Who reads and writes the record of data breaches: a signed-in owner or CFO, with their passkey. */
const gvMay=(m)=>!!(m&&m.kind==='session'&&!m.demo&&!m.via&&(m.role==='owner'||m.role==='cfo'));
const gvAt=(iso)=>new Date(iso).toLocaleString(NL?'nl-NL':'en-GB',{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'});
/** A stretch of time in words: whole days from two days on, else whole hours, always rounded down. Pure. */
const gvSpan=(ms)=>{const h=Math.floor(Math.abs(ms)/3600000);if(h<1)return gvw('under');if(h>=48){return gvw('days',{n:Math.floor(h/24)})}return h===1?gvw('hour'):gvw('hours',{n:h})};
let gvN=0;
/** One question with its field; the words are the field's label. */
function gvAsk(label,input,hint){input.id='gv-'+(++gvN);const l=el('label','',label);l.htmlFor=input.id;const kids=[l];if(hint){const h=el('p','sub',hint);h.id=input.id+'-h';input.setAttribute('aria-describedby',h.id);kids.push(h)}kids.push(input);return el('div','gv-f',kids)}
const gvArea=(rows)=>{const x=el('textarea','');x.rows=rows||3;x.maxLength=4000;return x};
const gvTime=(iso)=>{const x=el('input','');x.type='datetime-local';if(iso){const d=new Date(iso);x.value=new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)}return x};
const gvNum=()=>{const x=el('input','');x.type='number';x.min='0';x.step='1';x.inputMode='numeric';return x};
function gvChecks(label,keys,pre){const box=el('fieldset','gv-c',[el('legend','',label),el('div','gv-cl',keys.map((k)=>{const i=el('input','');i.type='checkbox';i.value=k;return el('label','',[i,gvw(pre+k)])}))]);return {el:box,get:()=>[...box.querySelectorAll('input:checked')].map((i)=>i.value)}}
/** A form's end: its button, "Cancel", and where a refusal is said. */
function gvForm(kids,save,send,close){const say=el('div','');say.setAttribute('role','status');const b=btn(save,'primary'),x=btn(gvw('cancel'));x.onclick=close;const f=el('form','gv-form',[...kids,el('div','acts',[b,x]),say]);b.type='submit';
  f.onsubmit=async(e)=>{e.preventDefault();b.disabled=true;say.replaceChildren();try{await send()}catch(err){if(!(err instanceof Expired))say.replaceChildren(note(err.message,'bad'))}finally{b.disabled=false}};return f}
const gvIso=(v)=>v?new Date(v).toISOString():undefined;
const gvSome=(o)=>Object.fromEntries(Object.entries(o).filter(([,v])=>v!==undefined&&v!==''&&!(Array.isArray(v)&&!v.length)&&!(typeof v==='number'&&isNaN(v))));
const GV_DATA=['name','contact','bank','invoice','login','identity','special','other'],GV_PEOPLE=['staff','suppliers','customers','other'];
function gvOpenForm(done,close){
  const aware=gvTime(new Date().toISOString()),what=gvArea(4),eff=gvArea(2),did=gvArea(2),np=gvNum(),nr=gvNum(),data=gvChecks(gvw('f_data'),GV_DATA,'d_'),who=gvChecks(gvw('f_people'),GV_PEOPLE,'p_');what.required=true;aware.required=true;
  return gvForm([gvAsk(gvw('f_aware'),aware),gvAsk(gvw('f_what'),what,gvw('f_what_h')),data.el,who.el,el('div','gv-two',[gvAsk(gvw('f_np'),np),gvAsk(gvw('f_nr'),nr)]),gvAsk(gvw('f_eff'),eff),gvAsk(gvw('f_done'),did)],gvw('save'),async()=>{
    await api('/v1/incidents',{method:'POST',body:gvSome({aware_at:gvIso(aware.value),what:what.value.trim(),effects:eff.value.trim(),done:did.value.trim(),data:data.get(),people:who.get(),people_about:np.valueAsNumber,records_about:nr.valueAsNumber})});await done()},close)}
/** The state of one incident in words. Pure but for the clock. */
function gvState(i){const ms=Date.parse(i.due_at)-Date.now();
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
  add.onclick=()=>{const w=gvArea(3),a=gvTime(),p=gvNum(),r=gvNum(),e=gvArea(2),d=gvArea(2);w.required=true;show(gvForm([gvAsk(gvw('a_what'),w,gvw('f_what_h')),el('div','gv-two',[gvAsk(gvw('f_np'),p),gvAsk(gvw('f_nr'),r)]),gvAsk(gvw('f_eff'),e),gvAsk(gvw('f_done'),d),gvAsk(gvw('a_aware'),a)],gvw('r_save'),()=>send({kind:'added',what:w.value.trim(),aware_at:gvIso(a.value),people_about:p.valueAsNumber,records_about:r.valueAsNumber,effects:e.value.trim(),done:d.value.trim()}),close))};
  txt.onclick=()=>show(gvText(i,h));
  const box=el('section','gv-i',[el('div','gv-ih',[el('h2','rec-h',i.source==='purser'?gvw('from_purser',{at:gvAt(i.aware_at),ref:i.purser_ref}):gvw('from_you',{at:gvAt(i.aware_at)})),el('span','gv-s '+tone,st)]),el('ol','gv-l',i.lines.map((l)=>gvLine(i,l,names))),el('div','acts',[i.status==='reported'?null:reported,i.status==='running'?not:null,txt,add].filter(Boolean)),slot]);box.dataset.id=i.id;return box}
async function gvIncidents(body){
  const [r,us]=await Promise.all([api('/v1/incidents'),api('/v1/users',{bg:true}).catch((e)=>{if(e instanceof Expired)throw e;return null})]);
  const names=Object.fromEntries(((us&&us.items)||[]).map((u)=>[u.id,u.display_name])),again=()=>gvIncidents(body);
  const run=r.items.filter((i)=>i.status==='running').sort((a,b)=>a.due_at.localeCompare(b.due_at)),ms=run[0]?Date.parse(run[0].due_at)-Date.now():0;
  const slot=el('div',''),b=btn(gvw('open_b'),r.items.length?'':'primary','file-text');b.id='gv-open';
  b.onclick=()=>{b.hidden=true;const f=gvOpenForm(again,()=>{slot.replaceChildren();b.hidden=false;b.focus()});slot.replaceChildren(f);f.querySelector('textarea').focus()};
  body.replaceChildren(el('section','rec-sec rec-sum',[el('p','rec-state'+(run.length&&ms<86400000?' due':''),!r.items.length?gvw('none'):!run.length?gvw('quiet'):ms>0?gvw('run1',{left:gvSpan(ms)}):gvw('run1_late',{h:r.hours})),el('p','gv-p',gvw('what_is',{h:r.hours})),el('p','gv-p',gvw('not_us')),el('div','row2',[b]),slot]),
    ...r.items.map((i)=>gvCard(i,r.hours,names,again)),...(r.items.length?[el('p','sub',gvw('kept'))]:[]))}
/** Home: one line while a clock runs. Filled when the answer is there; nothing when it cannot be read. */
function gvHome(m){const box=el('div','');box.hidden=true;if(!gvMay(m))return box;api('/v1/incidents?running=1',{bg:true}).then((r)=>{const x=(r.running||[])[0];if(!x)return;const ms=Date.parse(x.due_at)-Date.now(),a=el('a','btn',gvw('home_b'));a.href='#/records/incidents';a.classList.add('gv-go');box.id='td-incident';
  box.append(el('div','card rows',[el('div','row-s',[tdMark('triangle-alert','bad'),el('div','',[el('b','',ms<=0?gvw('home_late',{h:r.hours}):r.running.length>1?gvw('home_n',{n:r.running.length,left:gvSpan(ms)}):gvw('home',{left:gvSpan(ms)}))]),a])]));box.hidden=false}).catch(()=>{});return box}
`;

export const GOV_CSS = `
.gv-p { margin: 0 0 12px; max-width: 68ch; line-height: 1.5; } .gv-go { margin-left: auto; } #td-incident { margin-bottom: 20px; }
#view .gv-i { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 18px 20px; margin: 0 0 16px; } .gv-ih { display: flex; justify-content: space-between; align-items: baseline; gap: 6px 20px; flex-wrap: wrap; margin-bottom: 6px; } #view .gv-ih .rec-h { margin: 0; font-size: 17px; }
.gv-s { font-weight: 600; } .gv-s.due, #view .rec-state.due { color: var(--warn); } .gv-s.ok { color: var(--ok); }
#view .gv-l { list-style: none; margin: 0 0 16px; padding: 0; } #view .gv-l > li { padding: 14px 0; border-top: 1px solid var(--border); } #view .gv-l > li:first-child { border-top: 0; } .gv-lh { display: flex; justify-content: space-between; gap: 2px 16px; flex-wrap: wrap; } #view .gv-l p { margin: 4px 0 0; line-height: 1.5; overflow-wrap: anywhere; white-space: pre-line; max-width: 72ch; }
.gv-form { display: grid; gap: 18px; margin-top: 18px; padding-top: 18px; border-top: 1px solid var(--border); } .gv-form > * { min-width: 0; margin: 0; } .gv-f { display: grid; gap: 6px; } .gv-f[hidden] { display: none; } .gv-f label, .gv-c legend { font-weight: 600; font-size: 15px; } .gv-f .sub { margin: 0; } .gv-f :is(input, textarea) { width: 100%; min-width: 0; box-sizing: border-box; }
.gv-two { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; align-items: end; } .gv-c { border: 0; padding: 0; margin: 0; } .gv-c legend { padding: 0; margin-bottom: 8px; } .gv-cl { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 2px 18px; } .gv-cl label { display: flex; align-items: center; gap: 10px; min-height: 40px; font-size: 15px; }
#view .gv-txt { white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; font-size: 15px; line-height: 1.55; background: var(--sunken); color: var(--text); border: 0; border-radius: 12px; padding: 16px 18px; margin: 0; }
@media (max-width: 760px) { #view .gv-i { padding: 16px; } .gv-two { grid-template-columns: 1fr; } .gv-i .acts .btn { flex: 1 1 auto; } .gv-cl label { min-height: 44px; } }
`;
