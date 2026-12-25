// The console's words for who may do what (24 Dec 2026; ./whoMay.ts makes the list from the rights the API checks) and the
// card that tells each person once what the AI gets wrong (./aiTold.ts). In Records, Access: a line under each person, and
// above them whether one person alone can approve; in Settings, People: the same line before a role is changed; on Home:
// the card. English and Dutch beside each other. Text is text, never HTML.
import { AI_TOLD } from "./aiTold.js";
import type { May } from "./whoMay.js";

/** One sentence per right (./whoMay.ts MAY): test/who-may.test.ts holds the keys to it. */
export const MAY_SAYS: Record<"en" | "nl", Record<May, string>> = {
  en: {
    approve: "Approves payments with their own passkey{second}.", approve_no_cfo: "Approves payments with their own passkey{second}, because no CFO can.",
    approve_no_key: "May approve payments, but not yet: has no approval key that works.",
    manage: "Manages people, keys and settings.", work: "Handles invoices and prepares payments.", books: "Decides how a bill is booked.", read: "Sees everything.",
    not_approve: "May not approve a payment.", not_approve_cfo: "May not approve a payment: your CFO does.", not_approve_wait: "May not approve a payment until {at} UTC: the last CFO was removed.", read_only: "Changes nothing.",
    nothing: "May do nothing: no longer has access.", nothing_yet: "May do nothing yet: has not signed in.", no_passkey: "Only sees everything until they have a passkey.",
  },
  nl: {
    approve: "Keurt betalingen goed met een eigen passkey{second}.", approve_no_cfo: "Keurt betalingen goed met een eigen passkey{second}, omdat geen CFO dat kan.",
    approve_no_key: "Mag betalingen goedkeuren, maar nu nog niet: heeft geen goedkeursleutel die werkt.",
    manage: "Beheert mensen, sleutels en instellingen.", work: "Werkt facturen af en zet betalingen klaar.", books: "Bepaalt hoe een factuur geboekt wordt.", read: "Ziet alles.",
    not_approve: "Mag geen betaling goedkeuren.", not_approve_cfo: "Mag geen betaling goedkeuren: dat doet je CFO.", not_approve_wait: "Mag geen betaling goedkeuren tot {at} UTC: de laatste CFO is verwijderd.", read_only: "Verandert niets.",
    nothing: "Mag niets: heeft geen toegang meer.", nothing_yet: "Mag nog niets: is nog niet binnen geweest.", no_passkey: "Ziet alleen alles, tot er een passkey is.",
  },
};
export const MAY_WORDS = {
  en: { second: ", together with a second person from €{n}", one: "Only {who} can approve a payment. If {who} is away, nothing above your limit is paid.", one_b: "Add a second person", none_b: "Look at the approval keys", none: "Nobody can approve a payment now: nobody who may has an approval key that works.",
    told: "Read what the AI gets wrong on {at}.", told_not: "Has not read yet what the AI gets wrong.", told_old: "Read an older text about what the AI gets wrong on {at}.",
    to: "As {role}, {name} would have these rights:", to_b: "Change the role", to_x: "Keep it as it is", unread: "We could not read what this role may do. Try again.",
    ai_h: "What the AI can get wrong", ai_b: "I have read this", ai_ok: "Thank you. Your administrator can see that you read it.", ai_again: "This text changed. Load the page again to read it." },
  nl: { second: ", samen met een tweede persoon vanaf € {n}", one: "Alleen {who} kan een betaling goedkeuren. Is {who} er niet, dan wordt er niets boven je limiet betaald.", one_b: "Voeg een tweede persoon toe", none_b: "Bekijk de goedkeursleutels", none: "Niemand kan nu een betaling goedkeuren: wie het mag, heeft geen goedkeursleutel die werkt.",
    told: "Las op {at} wat de AI fout kan doen.", told_not: "Heeft nog niet gelezen wat de AI fout kan doen.", told_old: "Las op {at} een oudere tekst over wat de AI fout kan doen.",
    to: "Als {role} krijgt {name} deze rechten:", to_b: "Rol wijzigen", to_x: "Zo laten", unread: "We konden niet lezen wat deze rol mag. Probeer het opnieuw.",
    ai_h: "Wat de AI fout kan doen", ai_b: "Ik heb dit gelezen", ai_ok: "Bedankt. Je beheerder kan zien dat je dit las.", ai_again: "Deze tekst is veranderd. Laad de pagina opnieuw om hem te lezen." },
};
const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const MAY_JS = String.raw`
// --- Who may do what, and what the AI gets wrong (cloud/src/consoleMay.ts) -----------------------------------------------
const MY_S=` + json(MAY_SAYS) + ",MY_W=" + json(MAY_WORDS) + ",AI_T=" + json(AI_TOLD) + String.raw`;
const myw=(k,v)=>{let s=MY_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
/** A moment as the wait after the last CFO names it: day and minute, UTC. Pure. */
const myAt=(iso)=>String(iso||'').slice(0,16).replace('T',' ');
/** The sentences of a person or a role, in one line; from is the amount from which a second person signs too, at until when nobody approves. Pure. */
const mySay=(may,from,at)=>(may||[]).map((k)=>(MY_S[NL?'nl':'en'][k]||'').split('{second}').join(from?myw('second',{n:Number(from).toLocaleString(NL?'nl-NL':'en-GB')}):'').split('{at}').join(myAt(at))).filter(Boolean).join(' ');
/** In the access review: what this person may do, and when they were told of the AI's mistakes. */
function myRow(li,p,r){
  if(r.may)li.append(el('p','may',mySay(r.may.people[p.id],r.may.second_from_eur,r.may.approves_from)));
  if(r.ai_told&&p.status==='active'){const x=r.ai_told[p.id];li.append(el('p','may',x?myw(x.version===r.ai_told_version?'told':'told_old',{at:recDay(x.at)}):myw('told_not')))}
  return li}
/** After the last CFO was removed (./cfoGone.ts): until when nobody approves and, for an owner who did not remove them, the button that confirms it sooner. Null when nothing waits. */
function cfoWait(from){
  const w=(ME&&ME.cfo_wait)||{},at=w.until||(ME&&ME.approves_from)||from;if(!at)return null;
  const said=note(t('cs.eng.owner_waits',{at:myAt(at)}));if(!w.may_confirm)return said;
  const b=btn(t('cs.eng.owner_confirm'),'primary'),msg=el('div','');msg.setAttribute('role','status');
  b.onclick=async()=>{b.disabled=true;try{await api('/v1/security/cfo-gone/confirm',{method:'POST'});ME=null;msg.replaceChildren(note(t('cs.eng.owner_confirmed'),'ok'));route()}
    catch(e){if(e instanceof Expired)return;b.disabled=false;msg.replaceChildren(note(e.message,'bad'))}};
  return el('div','',[said,b,msg])}
/** Above the people: one person alone approves, or nobody can. Null when neither. */
function myOne(r){
  if(!r.may||(!r.may.one_approver&&!r.may.no_approver))return null;
  if(r.may.approves_from)return el('div','may-one',[cfoWait(r.may.approves_from)]);
  const no=r.may.no_approver,a=el('a','btn',myw(no?'none_b':'one_b'));a.href='#/settings?at='+(no?'passkeys':'people');
  return el('div','may-one',[el('p','',no?myw('none'):myw('one',{who:r.may.one_approver})),a])}
/** Before a role is changed: what they could do in it, and the button that changes it. */
async function myRole(p,to,box,yes,no){
  box.replaceChildren();let r;try{r=await api('/v1/users/'+encodeURIComponent(p.id)+'/role-rights')}catch(e){if(e instanceof Expired)throw e;box.replaceChildren(note(myw('unread'),'bad'));no();return}
  const go=btn(myw('to_b'),'primary'),stop=btn(myw('to_x'));go.onclick=()=>yes(go);stop.onclick=()=>{box.replaceChildren();no()};
  box.replaceChildren(el('div','may-to',[el('b','',myw('to',{role:tk('cs.role.'+to,to),name:p.display_name})),el('p','',mySay(r.roles[to],null,r.approves_from)),el('p','',t('cs.role_q',{name:p.display_name,role:tk('cs.role.'+to,to)})),el('div','acts',[go,stop])]));go.focus()}
/** Once after signing in: what the AI can get wrong. It blocks nothing; gone once read. */
function aiCard(m){
  if(!m.ai_told_due||m.ai_told_due!==AI_T.version)return null;
  const b=btn(myw('ai_b'),'primary'),msg=el('div','');msg.setAttribute('role','status');
  const c=el('div','card ai-told',[el('h2','',myw('ai_h')),el('ul','',AI_T[NL?'nl':'en'].map((s)=>el('li','',s))),el('div','acts',[b]),msg]);c.id='ai-told';
  b.onclick=async()=>{b.disabled=true;try{await api('/v1/me/ai-told',{method:'POST',body:{version:AI_T.version}});m.ai_told_due=null;c.replaceChildren(note(myw('ai_ok'),'ok'))}
    catch(e){if(e instanceof Expired)return;b.disabled=false;msg.replaceChildren(note(e.status===409?myw('ai_again'):e.message,'bad'))}};
  return c}
`;

export const MAY_CSS = `
#view li.rec-row > .may { grid-column: 1 / -1; margin: 0; line-height: 1.5; max-width: 72ch; }
#view .may-one { border: 1px solid var(--border); border-radius: 12px; padding: 14px 18px; display: flex; flex-wrap: wrap; gap: 12px 20px; align-items: center; justify-content: space-between; margin: 0 0 20px; } #view .may-one p { margin: 0; line-height: 1.5; flex: 1 1 280px; } .may-one .btn { margin: 0; }
#view .may-to { border: 1px solid var(--border); border-radius: 12px; padding: 16px 18px; margin: 14px 0; display: grid; gap: 10px; } #view .may-to p { margin: 0; line-height: 1.5; max-width: 72ch; }
.may-to .acts, .ai-told .acts { display: flex; flex-wrap: wrap; gap: 8px; } .may-to .acts .btn, .ai-told .acts .btn { margin: 0; }
#view .card.ai-told { padding: 20px 22px; margin: 20px 0; } #view .ai-told h2 { margin: 0 0 10px; } #view .ai-told ul { margin: 0 0 16px; padding-left: 20px; display: grid; gap: 6px; line-height: 1.5; max-width: 68ch; }
@media (max-width: 760px) { .may-to .acts .btn, .ai-told .acts .btn, .may-one .btn { flex: 1 1 auto; min-height: 44px; } }
`;
