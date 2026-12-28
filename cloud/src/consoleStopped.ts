// "Stopped files" in the portal (25 Dec 2026; the engine's quarantine, src/ap/fileQuarantine.ts): #/stopped lists the files
// Purser's file check refused, uploaded or in an e-mail, each with why in plain words and the day it is deleted. An owner
// may let one in where the file only could not be checked in full; its invoice then waits for a person like any held one.
// An owner or the AP clerk may delete one now. The file itself is never shown or downloaded here. Names and senders are
// text anyone could write: set as text, never markup.
//
// The script goes into the console at __UI__ (cloud/src/console.ts) and uses its helpers: el, ic, btn, fld, note, head,
// title, view, api, engineCall, engineStale, day, me, Expired, NL.
import { FILE_REFUSED } from "../../src/lib/fileRefusal.js";

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const STOPPED_WORDS = {
  en: {
    h: "Stopped files", lede: "Purser did not trust these files, so it did not read them. They are kept locked away and then deleted.", back: "Invoices",
    none: "No file was stopped.", from: "From {who}, {at}", upload: "an upload", goes: "Deleted on {at}, unless you decide before then.",
    let_in: "Let it in", del: "Delete now", why: "Why is this file safe?", why_ph: "I called the supplier on a number we already had", short: "Write a little more.",
    let_what: "Purser then reads it. The invoice still waits for you: nothing is paid until you have looked at it.", let_go: "Let it in", stop: "Go back",
    del_sure: "The file is gone after this.", del_go: "Yes, delete it", did_del: "Deleted.", did_in: "It is in, and it waits for you.", open: "Open the invoice",
    was_RELEASED: "Let in by {by}", was_DELETED: "Deleted by {by}", was_KEPT: "Kept by {by}", was_EXPIRED: "Deleted: its time was over, or too many files came after it",
    owner: "Only an owner can let a file in.",
  },
  nl: {
    h: "Tegengehouden bestanden", lede: "Purser vertrouwde deze bestanden niet en heeft ze niet gelezen. Ze staan achter slot en worden daarna verwijderd.", back: "Facturen",
    none: "Er is geen bestand tegengehouden.", from: "Van {who}, {at}", upload: "een upload", goes: "Wordt verwijderd op {at}, tenzij je eerder kiest.",
    let_in: "Toch binnenlaten", del: "Nu verwijderen", why: "Waarom is dit bestand veilig?", why_ph: "Ik belde de leverancier op een nummer dat we al hadden", short: "Schrijf iets meer.",
    let_what: "Purser leest het dan. De factuur wacht nog steeds op jou: er wordt niets betaald tot je ernaar hebt gekeken.", let_go: "Laat binnen", stop: "Terug",
    del_sure: "Daarna is het bestand weg.", del_go: "Ja, verwijder het", did_del: "Verwijderd.", did_in: "Het is binnen en wacht op jou.", open: "Open de factuur",
    was_RELEASED: "Binnengelaten door {by}", was_DELETED: "Verwijderd door {by}", was_KEPT: "Bewaard door {by}", was_EXPIRED: "Verwijderd: de tijd was om, of er kwamen te veel bestanden na",
    owner: "Alleen een eigenaar kan een bestand binnenlaten.",
  },
} as const;

/** The server's refusals on this page, in Dutch: part of NL_PATTERNS (./consoleNl.ts). */
export const STOPPED_NL: readonly (readonly [string, string])[] = [
  ["^(Q-\\S+) is (?:deleted|released|kept) already$", "over dit bestand is al beslist"],
  ["^the bytes of (Q-\\S+) are gone: ask the supplier to send the file again$", "dit bestand is al verwijderd: vraag de leverancier het opnieuw te sturen"],
  ["^(Q-\\S+) is never let in \\((.+)\\): ask the supplier for a plain PDF$", "dit bestand komt nooit binnen: vraag de leverancier om een gewone pdf"],
  ["^no such file$", "dit bestand is er niet"],
];

export const STOPPED_JS = String.raw`
${/* --- Stopped files (cloud/src/consoleStopped.ts) -------------------------------------------------------------------------- */""}
const SF_W=` + json(STOPPED_WORDS) + String.raw`,SF_WHY=` + json({ en: Object.fromEntries(Object.entries(FILE_REFUSED).map(([k, w]) => [k, w.en])), nl: Object.fromEntries(Object.entries(FILE_REFUSED).map(([k, w]) => [k, w.nl])) }) + String.raw`;
const sfw=(k,v)=>{let s=SF_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
function sfCard(f,owner){
  const said=el('div',''),acts=el('div','acts');said.setAttribute('role','status');
  const path='/v1/engine/stopped-files/'+encodeURIComponent(f.id);
  const card=el('section','card panel',[el('h2','',f.filename),el('p','',sfw('from',{who:f.from==='upload'?sfw('upload'):f.from,at:day(f.received_at)})),el('p','lead',SF_WHY[NL?'nl':'en'][f.reason]),f.status==='HELD'?el('p','',sfw('goes',{at:day(f.deleted_on)})):null,acts,said]);
  const run=async(b,go)=>{b.disabled=true;said.replaceChildren();try{await go()}catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{b.disabled=false}};
  function first(){
    if(f.status!=='HELD'){acts.replaceChildren();const kids=[el('b','',sfw('was_'+f.status,{by:f.decided_by||''}))];if(f.invoice_id){const a=el('a','',sfw('open'));a.href='#/invoices/'+encodeURIComponent(f.invoice_id);kids.push(' ',a)}said.replaceChildren(el('p','',kids));return}
    const del=btn(sfw('del'),'','x');del.onclick=askDelete;const kids=[del];
    if(f.may_let_in&&owner){const go=btn(sfw('let_in'));go.onclick=askIn;kids.push(go)}
    acts.replaceChildren(...kids,...(f.may_let_in&&!owner?[el('p','',sfw('owner'))]:[]))}
  function askDelete(){
    const yes=btn(sfw('del_go'),'primary','x'),no=btn(sfw('stop'));no.onclick=()=>{said.replaceChildren();first()};
    yes.onclick=()=>run(yes,async()=>{await engineCall(path+'/delete',{method:'POST',body:{}});Object.assign(f,{status:'DELETED',decided_by:''});acts.replaceChildren();said.replaceChildren(note(sfw('did_del'),'ok'))});
    acts.replaceChildren(el('p','',sfw('del_sure')),no,yes);no.focus()}
  function askIn(){
    const why=el('input','field');why.maxLength=300;why.placeholder=sfw('why_ph');why.autocomplete='off';
    const yes=btn(sfw('let_go'),'primary','scan-face'),no=btn(sfw('stop'));no.onclick=()=>{said.replaceChildren();first()};
    yes.onclick=()=>{if(why.value.trim().length<10){why.setAttribute('aria-invalid','true');why.focus();said.replaceChildren(note(sfw('short'),'bad'));return}
      run(yes,async()=>{const r=await engineCall(path+'/let-in',{method:'POST',body:{note:why.value.trim()}});engineStale();acts.replaceChildren();
        const a=r.invoice?el('a','',sfw('open')):null;if(a)a.href='#/invoices/'+encodeURIComponent(r.invoice.id);said.replaceChildren(note(sfw('did_in'),'ok'),...(a?[a]:[]))})};
    acts.replaceChildren(el('p','',sfw('let_what')),fld(sfw('why'),why),no,yes);why.focus()}
  first();return card}
async function stoppedView(){
  const live=running();title(sfw('h'));
  const [D,who]=await Promise.all([api('/v1/engine/stopped-files'),me()]),owner=(who.scopes||[]).includes('admin');if(!live())return;
  const back=el('a','back',[ic('arrow-left'),' '+sfw('back')]);back.href='#/invoices';
  view().replaceChildren(back,head(sfw('h'),sfw('lede')),...(D.items.length?D.items.map((f)=>sfCard(f,owner)):[el('div','card panel',el('p','',sfw('none')))]))}
`;

export const STOPPED_LINE_WORDS = {
  en: { one: "1 file was stopped. Look at it", many: "{n} files were stopped. Look at them", see: "See stopped files" },
  nl: { one: "1 bestand is tegengehouden. Kijk ernaar", many: "{n} bestanden zijn tegengehouden. Kijk ernaar", see: "Bekijk tegengehouden bestanden" },
} as const;
/** On Invoices, above the list: how many files wait for a look. Its few words are its own, so that page loads no more than this. */
export const STOPPED_LINE_JS = String.raw`
function stoppedLine(){const p=el('p','');p.hidden=true;
  api('/v1/engine/stopped-files').then((D)=>{const n=D.items.filter((f)=>f.status==='HELD').length;if(!n)return;const a=el('a','',[ic('triangle-alert'),' '+(n===1?sfl('one'):sfl('many').replace('{n}',String(n)))]);a.href='#/stopped';p.replaceChildren(a);p.hidden=false}).catch(()=>{});return p}
const SF_L=` + json(STOPPED_LINE_WORDS) + String.raw`;
const stoppedLink=()=>{const a=el('a','',sfl('see'));a.href='#/stopped';return a};
const sfl=(k)=>SF_L[NL?'nl':'en'][k];
`;
