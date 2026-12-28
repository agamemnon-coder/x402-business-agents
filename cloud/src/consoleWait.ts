// The console's own part for what one person made less strict (24 Dec 2026; ./looseningWait.ts, GET /v1/waiting): what
// waits, when it starts, and the two things another owner or CFO can do with it: start it now with their own passkey, or
// stop it. In Settings under Security, on the security rules' page, and one line on Home. Its words are here, English and
// Dutch beside each other. Text is text, never HTML.

export const WAIT_WORDS = {
  en: {
    h: "Less strict waits a day", others: "Make a rule or a setting less strict, and it waits a day. {who} can stop it. If you both have decided here for more than a day, it can also start sooner. Stricter always starts at once.",
    alone: "You are the only one here who decides. So what you make less strict starts at once. Add a second owner or a CFO, and it waits a day, or for them.", none: "Nothing waits now.",
    or: "or", starts: "Starts {at}.", you: "You asked for this.", by: "{who} asked for this.", can: "Someone else can stop it. If you both have decided here for more than a day, they can also start it sooner.", till: "Until then nothing changes.", too_new: "You are new here, or your passkey or your name is. You can stop this, but not start it sooner.", asker_renamed: "The name of who asked for this changed. You can stop it, but not start it sooner.", asker_new: "Who asked for this is new here, or has a new passkey. You can stop it, but not start it sooner.", own_change: "An account with your name asked for this. You can stop it, but not start it sooner.",
    today: "today at {t}", tomorrow: "tomorrow at {t}", b_go: "Start it now", b_stop: "Stop it", went: "Done. It started now.", stopped: "Stopped. Nothing changed.", again: "This changed meanwhile. Look again.",
    step_up: "“Ask again before sensitive changes” goes off", ip_all: "API keys may be used from any network", ip_more: "API keys may be used from: {list}", aa_all: "Any make of passkey may approve", aa_more: "More makes of passkey may approve: {list}",
    sync_pq: "Your runner no longer has to show its second proof", sink: "Your proof is no longer copied to {from}", idle: "Signed out after {n} minutes without use", mail: "E-mail without an invoice is deleted after {n} days", rule: "{label}: from {from} to {to}", unset: "not set",
    cfo_you: "You are removed as CFO", cfo_other: "{who} is removed as CFO", cfo_till: "Until then nothing changes. The CFO can stop this with their own passkey. Is it not right? Stop it.", cfo_n: "{n} changes wait, the first starts {at}", home1: "A rule gets less strict {at}", homen: "{n} rules get less strict, the first {at}", home_b: "Look", home_unread: "We could not see whether a less strict rule is waiting.",
    pilot_limits: "Purser raises the limits of your pilot", pilot_end_off: "Purser takes the last day off your pilot", pilot_longer: "Purser makes your pilot longer", hold_released: "Purser releases the legal hold on your records", payments_go_on: "Purser put your records back from a copy and lets payments go on",
    set: "This starts {at}. Someone else can stop it. If you both have decided here for more than a day, they can also start it sooner.",
  },
  nl: {
    h: "Minder streng wacht een dag", others: "Maak je een regel of instelling minder streng, dan wacht dat een dag. {who} kan het stoppen. Beslissen jullie hier allebei al langer dan een dag, dan kan het ook eerder ingaan. Strenger gaat altijd meteen in.",
    alone: "Je bent hier de enige die beslist. Daarom gaat het meteen in als je iets minder streng maakt. Voeg een tweede eigenaar of een CFO toe, dan wacht het een dag, of op die persoon.", none: "Er wacht nu niets.",
    or: "of", starts: "Gaat {at} in.", you: "Jij vroeg dit.", by: "{who} vroeg dit.", can: "Iemand anders kan het stoppen. Beslissen jullie hier allebei al langer dan een dag, dan kan die het ook eerder laten ingaan.", till: "Tot dan verandert er niets.", too_new: "Je bent hier nieuw, of je passkey of je naam is dat. Je kunt dit stoppen, maar niet eerder laten ingaan.", asker_renamed: "De naam van wie dit vroeg is veranderd. Je kunt dit stoppen, maar niet eerder laten ingaan.", asker_new: "Wie dit vroeg is hier nieuw, of heeft een nieuwe passkey. Je kunt dit stoppen, maar niet eerder laten ingaan.", own_change: "Een account met jouw naam vroeg dit. Je kunt dit stoppen, maar niet eerder laten ingaan.",
    today: "vandaag om {t}", tomorrow: "morgen om {t}", b_go: "Nu laten ingaan", b_stop: "Stoppen", went: "Klaar. Het is nu ingegaan.", stopped: "Gestopt. Er is niets veranderd.", again: "Dit is intussen veranderd. Kijk opnieuw.",
    step_up: "“Opnieuw vragen voor gevoelige wijzigingen” gaat uit", ip_all: "API-sleutels werken vanaf elk netwerk", ip_more: "API-sleutels werken vanaf: {list}", aa_all: "Elk merk passkey mag goedkeuren", aa_more: "Meer merken passkeys mogen goedkeuren: {list}",
    sync_pq: "Je runner hoeft zijn tweede bewijs niet meer te tonen", sink: "Je bewijs wordt niet meer gekopieerd naar {from}", idle: "Uitgelogd na {n} minuten zonder gebruik", mail: "E-mail zonder factuur wordt na {n} dagen verwijderd", rule: "{label}: van {from} naar {to}", unset: "niet ingesteld",
    cfo_you: "Jij wordt verwijderd als CFO", cfo_other: "{who} wordt verwijderd als CFO", cfo_till: "Tot dan verandert er niets. De CFO kan dit stoppen met de eigen passkey. Klopt het niet? Stop het dan.", cfo_n: "{n} wijzigingen wachten, de eerste gaat {at} in", home1: "Een regel wordt {at} minder streng", homen: "{n} regels worden minder streng, de eerste {at}", home_b: "Bekijken", home_unread: "We konden niet zien of er een minder strenge regel wacht.",
    pilot_limits: "Purser verhoogt de grenzen van je pilot", pilot_end_off: "Purser haalt de laatste dag van je pilot weg", pilot_longer: "Purser maakt je pilot langer", hold_released: "Purser heft de bewaarplicht op je gegevens op", payments_go_on: "Purser zette je gegevens terug uit een kopie en laat betalingen weer doorgaan",
    set: "Dit gaat {at} in. Iemand anders kan het stoppen. Beslissen jullie hier allebei al langer dan een dag, dan kan die het ook eerder laten ingaan.",
  },
};

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const WAIT_JS = String.raw`
${/* --- What one person made less strict (cloud/src/consoleWait.ts) --------------------------------------------------------- */""}
const WT_W=` + json(WAIT_WORDS) + String.raw`;
const wtw=(k,v)=>{let s=WT_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/** When it starts, as people say it: today, tomorrow, else the day. */ ""}
const wtAt=(iso)=>{const d=new Date(iso),t=d.toLocaleTimeString(NL?'nl-NL':'en-GB',{hour:'2-digit',minute:'2-digit'}),day=(x)=>new Date(x).toDateString(),n=Date.now();
  return day(d)===day(n)?wtw('today',{t}):day(d)===day(n+86400000)?wtw('tomorrow',{t}):d.toLocaleString(NL?'nl-NL':'en-GB',{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'})};
const wtNames=(l)=>{const n=l.map((x)=>x.name);return n.length<2?n.join(''):n.slice(0,-1).join(', ')+' '+wtw('or')+' '+n[n.length-1]};
${/** One change in a sentence. Pure. */ ""}
const wtSay=(x,c)=>x.kind==='removal'?wtw(c.label==='you'?'cfo_you':'cfo_other',{who:c.from}):x.kind==='rule'?wtw('rule',{label:c.label||c.key,from:c.from||wtw('unset'),to:c.to||wtw('unset')}):c.key==='ip_allowlist'?(c.to.length?wtw('ip_more',{list:c.to.join(', ')}):wtw('ip_all')):c.key==='passkey_aaguids'?(c.to.length?wtw('aa_more',{list:c.to.join(', ')}):wtw('aa_all')):c.key==='session_idle'?wtw('idle',{n:c.to||'15/30'}):c.key==='mail_days'?wtw('mail',{n:c.to}):c.key==='evidence_sink'?wtw('sink',{from:c.from}):wtw(c.key)+(x.asks?': '+x.asks[NL?'nl':'en']:'');
${/** The second person's own passkey over this one change: SHA-256(tag, SHA-256(the statement)), the statement naming it. */ ""}
async function wtSign(x){
  if(x.statement.split('\n')[2]!==x.id)throw new Error(wtw('again'));
  const enc=new TextEncoder(),h=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(x.statement))),tag=enc.encode('purser/second-person/v1'),u=new Uint8Array(tag.length+h.length);u.set(tag,0);u.set(h,tag.length);
  let cred;try{cred=await navigator.credentials.get({publicKey:{challenge:new Uint8Array(await crypto.subtle.digest('SHA-256',u)),rpId:CFG.rpId,userVerification:'required',timeout:120000}})}
  catch(e){throw new Error(e&&e.name==='NotAllowedError'?t('cs.stepup.cancelled'):(e&&e.message)||String(e))}
  return {credential_id:b64u(cred.rawId),assertion:assertionOf(cred)}}
function wtRow(x,redraw){
  const go=x.can_confirm?btn(wtw('b_go'),'primary','scan-face'):null,stop=btn(wtw('b_stop'),x.can_confirm?'':'danger','x'),msg=el('div','');msg.setAttribute('role','status');
  const run=(b,f,done)=>{b.onclick=async()=>{for(const y of [go,stop])if(y)y.disabled=true;msg.replaceChildren();
    try{await f();await redraw(wtw(done))}catch(e){if(e instanceof Expired)return;msg.replaceChildren(note(e.message,'bad'));for(const y of [go,stop])if(y)y.disabled=false}}};
  const at='/v1/waiting/'+encodeURIComponent(x.id);
  if(go)run(go,async()=>api(at+'/confirm',{method:'POST',body:await wtSign(x)}),'went');
  run(stop,()=>api(at+'/stop',{method:'POST'}),'stopped');
  return el('li','wt-i',[el('div','wt-t',[...x.changes.map((c)=>el('b','',wtSay(x,c))),el('p','',x.kind==='removal'?[wtw('starts',{at:wtAt(x.starts_at)}),x.mine?wtw('you'):wtw('by',{who:x.asked_by_name||'?'}),wtw('cfo_till')].join(' '):[wtw('starts',{at:wtAt(x.starts_at)}),x.mine?wtw('you')+' '+wtw('can'):wtw('by',{who:x.asked_by_name||'?'}),wtw('till'),...(!x.mine&&x.why_not&&x.asked_by?[wtw(x.why_not)]:[])].join(' '))]),el('div','acts',[go,stop]),msg])}
${/** The card: what waits, or the rule in one line. Null for who does not decide, and where it cannot be read. */ ""}
async function waitCard(m){
  if(!gvMay(m))return null;let r;try{r=await api('/v1/waiting')}catch(e){if(e instanceof Expired)throw e;return null}
  const c=el('div','card panel wt');c.id='waiting';
  const draw=(r,said)=>{c.replaceChildren(el('h2','',wtw('h')),el('p','wt-p',r.others.length?wtw('others',{who:wtNames(r.others)}):wtw('alone')),...(said?[note(said,'ok')]:[]),r.items.length?el('ul','wt-l',r.items.map((x)=>wtRow(x,async(s)=>draw(await api('/v1/waiting'),s)))):r.others.length?el('p','wt-p',wtw('none')):'')};
  draw(r);return c}
${/** Home's one line: what waits, or that it could not be read (r null); null when nothing does. */ ""}
function waitLine(m,r){
  if(!gvMay(m)||r===undefined)return null;const x=r&&r.items[0];if(r&&!x)return null;
  const a=el('a','btn gv-go',wtw('home_b'));a.href='#/settings?at=waiting';
  const box=el('div','card rows',[el('div','row-s',[tdMark('clock'),el('div','',[el('b','',!r?wtw('home_unread'):r.items.some((y)=>y.kind==='removal')?(r.items.length===1?wtSay(x,x.changes[0]):wtw('cfo_n',{n:r.items.length,at:wtAt(x.starts_at)})):r.items.length===1?wtw('home1',{at:wtAt(x.starts_at)}):wtw('homen',{n:r.items.length,at:wtAt(x.starts_at)})),!x?null:el('span','m',x.kind==='removal'&&r.items.length===1?wtw('starts',{at:wtAt(x.starts_at)}):wtSay(x,x.changes[0]))]),a])]);box.id='td-waiting';return box}
`;

export const WAIT_CSS = `
#view .wt-p { margin: 0 0 12px; max-width: 68ch; line-height: 1.5; } #view .wt-p:last-child { margin-bottom: 0; } .card#td-waiting { margin-bottom: 20px; } .card#td-waiting .m { white-space: normal; }
#view .wt-l { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; } #view .wt-i { border: 1px solid var(--border); border-radius: 12px; padding: 16px 18px; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px 20px; align-items: center; margin: 0; } .wt-i > [role=status] { grid-column: 1 / -1; } .wt-i > [role=status]:empty { display: none; }
.wt-t { display: grid; gap: 4px; min-width: 0; } .wt-t b { overflow-wrap: anywhere; } #view .wt-t p { margin: 0; line-height: 1.5; } .wt-i .acts { display: flex; flex-wrap: wrap; gap: 8px; } .wt-i .acts .btn { margin: 0; }
@media (max-width: 760px) { #view .wt-i { grid-template-columns: 1fr; } .wt-i .acts .btn { flex: 1 1 auto; min-height: 44px; } }
`;
