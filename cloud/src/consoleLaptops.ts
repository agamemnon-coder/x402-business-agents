// The company's Purser OS laptops (#/laptops, 25 Dec 2026, P07-020): the page a lost laptop is locked out on, from any
// computer or a phone, and where one that was lost is let back in (./deviceLost.ts, src/notary/deviceFeed.ts).
//
// - "This laptop is lost" is an owner's: the page writes the report (purser/device-lost/v1), works out its hash itself and
//   shows it to nobody else before the passkey signs it, in the report's own domain. A hash of the server's that is not
//   the page's own stops it. The laptop's notary keys are the ones the engine lists for it.
// - "Let it in" is a second owner's or the CFO's, or after three days the one's who asked; "Stop this" is any owner's.
//   The server decides who may; the page only says why not. Asking for it is done from the laptop's papers
//   (docs/security/purser-os-hardening.md, 10): it needs the laptop's own keys.
//
// Text goes in as text through el(). Its words are here, English and Dutch beside each other.

export const LAPTOP_WORDS = {
  en: {
    h: "Laptops", lede: "Is a laptop lost or stolen? Lock it out here. This also works on your phone.",
    none: "No Purser laptop is linked to your company yet.", owner: "Only an owner can lock out a laptop. Ask an owner of your company.", who: "This page is for an owner or the CFO, signed in with a passkey.",
    ok: "This laptop works. We checked it {at}.", never: "This laptop has not been checked yet, so its key does not count for payments.", failed: "The last check of this laptop failed, so its key does not count for payments now.", old: "The last check was {at}. That is too long ago, so its key does not count for payments now.", lost: "This laptop is lost. It is locked out for good.",
    "factory-reset": "Reset to new on {at}.", "rescue-rollback": "Put back to an older version with the rescue stick on {at}.", "rescue-re-enrol": "Its disk was unlocked for new parts with the rescue stick on {at}.", no_line: "It was reset or repaired at least once, and nothing says when or how. Ask who did that.", not_you: "Did nobody in your company do this? Then lock it out.", card: "It has a new card or dock, first seen {at}. Did you add one? If not, let someone look at it.",
    b_lost: "This laptop is lost", sure: "Lock out {name}?", sure_s: "Its key stops counting for payments at once, and Purser takes nothing from it any more. You cannot undo this. If you find it, two people can let it back in.", b_go: "Lock it out", b_back: "Go back",
    done: "{name} is locked out.", next: "Were you signed in on it? Then sign out your other sessions too.", next_go: "See your sessions",
    synced: "This needs a passkey that stays on one device, such as a security key. The one you used is also kept online, for example in iCloud. Add a security key, then try again.", again: "Something changed on the way. Nothing was locked out. Try again.", cancelled: "Nothing was locked out.",
    back_h: "A lost laptop wants back in", back_s: "{who} asks to let {lost} back in, under the name {name}.", b_in: "Let it in", b_stop: "Stop this",
    not_proved: "It has not shown yet that it is the same laptop. Until then nobody can let it in.", wait: "You asked for this. Another owner or the CFO can let it in now. You alone can from {at}.", wait_never: "You asked for this. Only another owner or the CFO can let it in.",
    own_change: "An account with your name asked for this, so someone else must decide.", too_new: "You are new here, or your passkey or your name is. So someone else must decide.", asker_renamed: "The name of who asked for this changed. Stop it, and ask again.", asker_new: "Who asked for this is new here, or has a new passkey. Stop it, and ask again tomorrow.",
    check: "Do you have this laptop in your hands? Let it in only if you know it is safe.", went: "{name} is let back in.", stopped: "Stopped. The laptop stays locked out.",
  },
  nl: {
    h: "Laptops", lede: "Is een laptop kwijt of gestolen? Sluit hem hier buiten. Dat kan ook op je telefoon.",
    none: "Er is nog geen Purser-laptop aan je bedrijf gekoppeld.", owner: "Alleen een eigenaar kan een laptop buitensluiten. Vraag het een eigenaar van je bedrijf.", who: "Deze pagina is voor een eigenaar of de CFO, ingelogd met een passkey.",
    ok: "Deze laptop werkt. We controleerden hem {at}.", never: "Deze laptop is nog niet gecontroleerd, dus zijn sleutel telt niet mee voor betalingen.", failed: "De laatste controle van deze laptop mislukte, dus zijn sleutel telt nu niet mee voor betalingen.", old: "De laatste controle was {at}. Dat is te lang geleden, dus zijn sleutel telt nu niet mee voor betalingen.", lost: "Deze laptop is kwijt. Hij is voorgoed buitengesloten.",
    "factory-reset": "Teruggezet naar nieuw op {at}.", "rescue-rollback": "Teruggezet naar een oudere versie met de herstelstick op {at}.", "rescue-re-enrol": "Schijf ontgrendeld voor nieuwe onderdelen met de herstelstick op {at}.", no_line: "Hij is minstens één keer teruggezet of hersteld, en nergens staat wanneer of hoe. Vraag wie dat deed.", not_you: "Heeft niemand in je bedrijf dit gedaan? Sluit hem dan buiten.", card: "Er zit een nieuwe kaart of dock aan, voor het eerst gezien {at}. Heb je er een toegevoegd? Zo niet, laat iemand ernaar kijken.",
    b_lost: "Deze laptop is kwijt", sure: "{name} buitensluiten?", sure_s: "Zijn sleutel telt meteen niet meer mee voor betalingen, en Purser neemt niets meer van hem aan. Je kunt dit niet terugdraaien. Vind je hem terug, dan kunnen twee mensen hem weer toelaten.", b_go: "Sluit hem buiten", b_back: "Terug",
    done: "{name} is buitengesloten.", next: "Was je erop ingelogd? Log dan ook je andere sessies uit.", next_go: "Bekijk je sessies",
    synced: "Hiervoor heb je een passkey nodig die op één apparaat blijft, zoals een beveiligingssleutel. Die van jou wordt ook online bewaard, bijvoorbeeld in iCloud. Voeg een beveiligingssleutel toe en probeer het opnieuw.", again: "Er veranderde onderweg iets. Er is niets buitengesloten. Probeer het opnieuw.", cancelled: "Er is niets buitengesloten.",
    back_h: "Een verloren laptop wil weer binnen", back_s: "{who} vraagt om {lost} weer toe te laten, onder de naam {name}.", b_in: "Laat hem toe", b_stop: "Stoppen",
    not_proved: "Hij heeft nog niet laten zien dat het dezelfde laptop is. Tot dan kan niemand hem toelaten.", wait: "Jij vroeg dit. Een andere eigenaar of de CFO kan hem nu toelaten. Jij alleen kan het vanaf {at}.", wait_never: "Jij vroeg dit. Alleen een andere eigenaar of de CFO kan hem toelaten.",
    own_change: "Een account met jouw naam vroeg dit, dus iemand anders moet beslissen.", too_new: "Je bent hier nieuw, of je passkey of je naam is dat. Dus iemand anders moet beslissen.", asker_renamed: "De naam van wie dit vroeg is veranderd. Stop dit en vraag het opnieuw.", asker_new: "Wie dit vroeg is hier nieuw, of heeft een nieuwe passkey. Stop dit en vraag het morgen opnieuw.",
    check: "Heb je deze laptop in handen? Laat hem alleen toe als je zeker weet dat hij veilig is.", went: "{name} is weer toegelaten.", stopped: "Gestopt. De laptop blijft buitengesloten.",
  },
};

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/** The line in Settings: the page's name is the same in both languages. */
export const LAPTOP_SET = { en: { go: "Open Laptops", s: "Lock out a laptop that is lost or stolen." }, nl: { go: "Naar Laptops", s: "Sluit een laptop buiten die kwijt of gestolen is." } };

export const LAPTOPS_JS = String.raw`
${/* --- The company's laptops (#/laptops; cloud/src/consoleLaptops.ts) ------------------------------------------------------ */""}
const LP_W=` + json(LAPTOP_WORDS) + String.raw`;
const LP_SET=` + json(LAPTOP_SET) + String.raw`;
const lpw=(k,v)=>{let s=LP_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/** The report and its hash, worked out here (src/notary/lostReport.ts): SHA-256(tag, 0, the report as canonical JSON). */ ""}
async function lpReport(company,d,at){
  const report={company,device:d.device,reported_at:at,revoke:{notary_key_ids:[...d.key_ids],vault_key_ids:[]},schema:'purser/device-lost/v1',wipe:true};
  return {report,sha:hoHex(await hoSha('purser/device-lost/v1',Uint8Array.of(0),JSON.stringify(report)))}}
${/** The owner's passkey over exactly this report: its own domain, never an approval's. It signs, so it is in the first script
 *  (./parts/split.ts) and brings no words along: what it refuses itself it throws as the key of the page's sentence. */ ""}
async function lpLock(company,d){
  const {report,sha}=await lpReport(company,d,new Date().toISOString());
  const ch=await api('/v1/security/devices/lost/challenge',{method:'POST',body:{report}});
  if(ch.report_sha256!==sha)throw {lp:'again'};
  const challenge=await hoSha('purser/device-lost/v1',Uint8Array.of(1),Uint8Array.from(sha.match(/../g),(h)=>parseInt(h,16)),fromB64u(ch.nonce));
  let cred;try{cred=await navigator.credentials.get({publicKey:{challenge,rpId:CFG.rpId,userVerification:'required',timeout:120000}})}
  catch(e){throw e&&e.name==='NotAllowedError'?{lp:'cancelled'}:e}
  try{return await api('/v1/security/devices/lost',{method:'POST',body:{challenge_id:ch.challenge_id,report,credential_id:b64u(cred.rawId),assertion:assertionOf(cred)}})}
  catch(e){if(e&&e.code==='device_bound_passkey_required')throw {lp:'synced'};throw e}}
const lpAt=(iso)=>new Date(iso).toLocaleString(NL?'nl-NL':'en-GB',{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'});
${/** What to say about a laptop: from the engine's facts, in this page's words. Pure. */ ""}
const lpState=(d)=>d.reported_lost?lpw('lost'):!d.latest?lpw('never'):!d.latest.ok?lpw('failed'):lpw(d.counts_now?'ok':'old',{at:lpAt(d.latest.at)});
${/** Each time it was reset or repaired outside its checks, as its own chip counted it (P07-009); all without a line are one sentence. */ ""}
const lpPast=(d)=>{const a=(d.recovery||{}).events||[],n=a.find((r)=>r.reason==='no_line'),l=a.filter((r)=>r===n||r.reason!=='no_line');return l.length?[...l.slice(0,5).map((r)=>el('p','lp-r',lpw(r.reason,{at:r.at?lpAt(r.at):''}))),d.reported_lost?null:el('p','',lpw('not_you'))]:[]};
const lpCard=(d)=>((d.cards||{}).new||[]).slice(0,1).map((c)=>el('p','lp-r',lpw('card',{at:lpAt(c.first_at)})));
const lpWhy=(r)=>r.why_not==='wait'?r.alone_from?lpw('wait',{at:lpAt(r.alone_from)}):lpw('wait_never'):r.why_not?lpw(r.why_not):lpw('check');
function lpDo(b,others,msg,f){b.onclick=async()=>{for(const x of [b,...others])x.disabled=true;msg.replaceChildren();
  try{await f()}catch(e){if(e instanceof Expired)return;msg.replaceChildren(note(e.lp?lpw(e.lp):e.message||String(e),'bad'));for(const x of [b,...others])x.disabled=false}}}
${/** One laptop. lock: lpLock, handed in by the view, so these rows and their words load with the page and not before it. */ ""}
function lpRow(d,m,redraw,lock){
  const msg=el('div','');msg.setAttribute('role','status');const acts=el('div','acts');
  const ask=btn(lpw('b_lost'),'danger','octagon-x');
  const plain=()=>{acts.replaceChildren(ask);msg.replaceChildren()};
  ask.onclick=()=>{const go=btn(lpw('b_go'),'danger','scan-face'),back=btn(lpw('b_back'));back.onclick=plain;
    lpDo(go,[back],msg,async()=>{await lock(m.tenant.id,d);await redraw(d.device)});
    acts.replaceChildren(go,back);msg.replaceChildren(el('b','',lpw('sure',{name:d.device})),el('p','',lpw('sure_s')));go.focus()};
  if(!d.reported_lost)plain();
  return el('li','lp-i',[el('div','lp-t',[el('b','',d.device),el('p','',lpState(d)),...lpPast(d),...lpCard(d)]),acts,msg])}
function lpBack(r,m,redraw){
  const msg=el('div','');msg.setAttribute('role','status');
  const go=r.can_confirm?btn(lpw('b_in'),'primary','scan-face'):null,stop=m.role==='owner'?btn(lpw('b_stop'),'','x'):null,at='/v1/engine/notary/devices/reenrolments/'+encodeURIComponent(r.id);
  if(go)lpDo(go,stop?[stop]:[],msg,async()=>{await api(at+'/confirm',{method:'POST'});await redraw(null,lpw('went',{name:r.device}))});
  if(stop)lpDo(stop,go?[go]:[],msg,async()=>{await api(at+'/cancel',{method:'POST'});await redraw(null,lpw('stopped'))});
  return el('li','lp-i',[el('div','lp-t',[el('b','',lpw('back_s',{who:r.requested_name,lost:r.lost_device,name:r.device})),el('p','',lpWhy(r))]),el('div','acts',[go,stop]),msg])}
async function laptopsView(){const onPage=running();
  title(lpw('h'));const m=await me();
  if(!CFG.engine||!gvMay(m)){if(!onPage())return;view().replaceChildren(head(lpw('h')),note(lpw('who'),'info'));return}
  const owner=m.role==='owner';
  const draw=async(locked,said)=>{
    const [d,b]=await Promise.all([owner?api('/v1/engine/notary/devices'):null,api('/v1/engine/notary/devices/reenrolments')]);
    if(!onPage())return;const to=el('a','',lpw('next_go'));to.href='#/settings?at=sessions';
    view().replaceChildren(head(lpw('h'),lpw('lede')),locked?el('div','card panel lp-done',[note(lpw('done',{name:locked}),'ok'),el('p','',[lpw('next')+' ',to])]):said?note(said,'ok'):'',
      b.reenrolments.length?el('div','card panel',[el('h2','',lpw('back_h')),el('ul','lp-l',b.reenrolments.map((r)=>lpBack(r,m,draw)))]):'',
      el('div','card panel',!owner?[el('p','',lpw('owner'))]:d.devices.length?[el('ul','lp-l',d.devices.map((x)=>lpRow(x,m,draw,lpLock)))]:[el('p','',lpw('none'))]))};
  await draw()}
function laptopsCard(m){
  if(!CFG.engine||!gvMay(m))return null;
  const w=LP_SET[NL?'nl':'en'],a=el('a','btn',w.go);a.href='#/laptops';
  return settingsCard([settingsRow('Laptops',w.s,a)],{id:'laptops'})}
`;

export const LAPTOPS_CSS = `
#view .lp-l { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; } #view .lp-i { border: 1px solid var(--border); border-radius: 12px; padding: 16px 18px; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px 20px; align-items: center; margin: 0; }
.lp-i > [role=status] { grid-column: 1 / -1; } .lp-i > [role=status]:empty { display: none; } #view .lp-i p, #view .lp-done p { margin: 0; line-height: 1.5; max-width: 68ch; }
.lp-r { padding-left: 12px; border-left: 3px solid var(--warn, currentColor); }
.lp-t { display: grid; gap: 4px; min-width: 0; } .lp-t b { overflow-wrap: anywhere; } .lp-i .acts { display: flex; flex-wrap: wrap; gap: 8px; } .lp-i .acts .btn { margin: 0; }
@media (max-width: 760px) { #view .lp-i { grid-template-columns: 1fr; } .lp-i .acts .btn { flex: 1 1 auto; min-height: 44px; } }
`;
