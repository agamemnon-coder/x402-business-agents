// A supplier's credit note on its own page (30 Dec 2026): a person who handles invoices says that it is real, or refuses it
// (./engine/outsideRoutes.ts accept-credit, and the do-not-pay every held document has). Accepted, it goes into the books as less
// cost and less VAT to claim back; it pays nothing and changes no payment. What else the checks found stands above the
// question. Names, reasons and numbers are set as text, never as markup.
//
// The script goes into the console after ./consoleBookCodes.ts and ./consoleWays.ts, and uses their parts and the console's.

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const CREDIT_WORDS = {
  en: {
    h: "Is this credit note right?", lede: "Ask {v} on a number you already had. Anyone can mail a credit note in a supplier's name.",
    then: "Accepted, it goes into your books: less cost, less VAT to claim back, and set against what you owe {v}. Your payments stay as they are: Purser pays each bill in full, as it was signed.",
    note: "How you checked it", note_ph: "Called Anna at the supplier", yes: "Accept credit note", no: "Refuse it", no_f: "Why you refuse it", no_go: "Refuse credit note", back: "Go back", found: "What the checks found",
    done: "{id} is accepted and in your books.", refused: "{id} is refused.", in_h: "Accepted", in_p: "In your books since {day}. It lowers what you owe {v}. Purser does not pay or collect it.", out: "Take it out of the books", out_s: "It is refused for good, and its booking is taken back.", out_go: "Refuse and take out", holds: "{of} is stopped because this credit note names it. Refusing the note does not change that: an owner ends it with their passkey.",
    e_note: "Say in a few words how you checked it.", e_why: "Say in a few words why.", chip: "Accepted", state: "Accepted, and in your books.", one: "1 credit note", many: "{n} credit notes", wait_one: "1 not accepted yet", wait: "{n} not accepted yet", who: "An owner or the AP clerk accepts it.",
  },
  nl: {
    h: "Klopt deze creditnota?", lede: "Vraag het {v} op een nummer dat je al had. Iedereen kan een creditnota mailen uit naam van een leverancier.",
    then: "Accepteer je hem, dan komt hij in je boeken: minder kosten, minder btw om terug te vragen, en in mindering op wat je {v} schuldig bent. Je betalingen blijven zoals ze zijn: Purser betaalt elke factuur helemaal, zoals er getekend is.",
    note: "Hoe je het controleerde", note_ph: "Anna van de leverancier gebeld", yes: "Creditnota accepteren", no: "Weigeren", no_f: "Waarom je hem weigert", no_go: "Creditnota weigeren", back: "Terug", found: "Wat de controles vonden",
    done: "{id} is geaccepteerd en staat in je boeken.", refused: "{id} is geweigerd.", in_h: "Geaccepteerd", in_p: "In je boeken sinds {day}. Je bent {v} hierdoor minder schuldig. Purser betaalt of int hem niet.", out: "Uit de boeken halen", out_s: "Hij is dan voorgoed geweigerd en de boeking wordt teruggedraaid.", out_go: "Weigeren en eruit halen", holds: "{of} is tegengehouden omdat deze creditnota hem noemt. Weigeren verandert dat niet: een eigenaar gaat door met een passkey.",
    e_note: "Zeg in een paar woorden hoe je het controleerde.", e_why: "Zeg in een paar woorden waarom.", chip: "Geaccepteerd", state: "Geaccepteerd, en in je boeken.", one: "1 creditnota", many: "{n} creditnota's", wait_one: "1 nog niet geaccepteerd", wait: "{n} nog niet geaccepteerd", who: "Een eigenaar of de administratie accepteert hem.",
  },
} as const;

/** The engine's refusals (src/ap/credits.ts), in Dutch: part of NL_PATTERNS (./consoleNl.ts). */
export const CREDIT_NL: readonly (readonly [string, string])[] = [
  ["^(\\S+) is not a credit note$", "$1 is geen creditnota"],
  ["^(\\S+) has no (number|supplier) yet: correct what was read first$", "$1 heeft nog geen nummer of leverancier: verbeter eerst wat er gelezen is"],
  ["^(\\S+) is the same credit note \\((.+)\\) and was accepted already: it is not counted twice$", "$1 is dezelfde creditnota ($2) en is al geaccepteerd: hij telt niet twee keer mee"],
  ["^what was read of (\\S+) does not open now: try again once it does$", "wat er van $1 gelezen is, gaat nu niet open: probeer het later nog eens"],
  ["^(\\S+) is (?:rejected|blocked)(?: and has no plain amount)?: it cannot be accepted$", "$1 is geweigerd of tegengehouden: hij kan niet geaccepteerd worden"],
  ["^(\\S+) is .+ and has no plain amount: it cannot be accepted$", "$1 heeft geen leesbaar bedrag: hij kan niet geaccepteerd worden"],
];

export const CREDIT_JS = String.raw`
${/* --- A supplier's credit note (cloud/src/consoleCredit.ts) ------------------------------------------------------------- */""}
const CN_W=` + json(CREDIT_WORDS) + String.raw`;
const cnw=(k,v)=>{let s=CN_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/** The card: v is the engine's view of a credit note; o.may: a signed-in person who handles invoices; o.moved(): the page is read again. Null for any other document, and for one that cannot be accepted. */""}
function creditCard(v,o){
  const c=v&&v.credit_note;if(!c||!c.accepted&&!c.can)return null;
  const who=v.vendor||t('unknown_supplier'),at='/v1/engine/invoices/'+encodeURIComponent(v.id),err=el('div','ho-err'),slot=el('div','');err.setAttribute('role','status');
  const box=el('section','card panel crednote');box.id='credit';box.dataset.state=c.accepted?'accepted':'asked';
  const send=async(path,body,done,off)=>{for(const e of off)e.disabled=true;err.replaceChildren();
    try{await api(at+path,{method:'POST',body});hoKeep(done,'ok');await o.moved()}
    catch(e){if(e instanceof Expired)return;for(const f of off)f.disabled=false;err.replaceChildren(note(answerLost(e)?how('lost'):e.message,'bad'))}};
  const field=(id)=>{const i=el('textarea','field');i.rows=2;i.maxLength=300;i.autocomplete='off';i.id=id;return i};
  ${/* Final, so two taps and a reason, as every document that is not paid. */""}
  function refuse(from,say,label){const i=field('cn-why'),go=btn(label,'danger'),back=btn(cnw('back'));back.onclick=()=>{slot.replaceChildren();err.replaceChildren();from.hidden=false;from.focus()};
    go.onclick=()=>{if(i.value.trim().length<3){err.replaceChildren(note(cnw('e_why'),'bad'));i.focus();return}send('/do-not-pay',{reason:i.value.trim()},cnw('refused',{id:v.id}),[go,back,i])};
    from.hidden=true;slot.replaceChildren(el('div','ho-form',[say?el('p','fine',say):null,(c.holds||[]).length?el('p','fine',cnw('holds',{of:c.holds.join(', ')})):null,fld(cnw('no_f'),i),el('div','acts',[back,go])]));i.focus()}
  if(c.accepted){const b=btn(cnw('out'));b.dataset.act='credit_out';b.onclick=()=>refuse(b,cnw('out_s'),cnw('out_go'));
    box.append(...[el('h2','cn-in',[ic('circle-check'),cnw('in_h')]),el('p','',cnw('in_p',{day:nb(day(c.accepted)),v:who})),o.may?b:null,slot,err].filter(Boolean));return box}
  const found=((v.hold&&v.hold.reasons)||v.findings||[]).filter((f)=>f&&f.code!=='credit_note'&&!['warn','info'].includes(f.level));
  const i=field('cn-how');i.placeholder=cnw('note_ph');
  const yes=btn(cnw('yes'),'primary','check'),no=btn(cnw('no'));yes.dataset.act='credit_yes';no.dataset.act='credit_no';
  yes.onclick=()=>{if(i.value.trim().length<3){err.replaceChildren(note(cnw('e_note'),'bad'));i.focus();return}send('/accept-credit',{note:i.value.trim()},cnw('done',{id:v.id}),[yes,no,i])};
  no.onclick=()=>refuse(no,'',cnw('no_go'));
  box.append(...[found.length?el('h2','ways-h',[ic('triangle-alert'),cnw('found')]):null,found.length?el('ul','ways-why',found.map((r)=>el('li','',el('span','',wyReason(r,false))))):null,
    el('h2','',cnw('h')),el('p','lead',cnw('lede',{v:who})),el('p','',cnw('then',{v:who})),...(o.may?[fld(cnw('note'),i),el('div','acts',[yes,no]),slot,err]:[el('p','fine',cnw('who'))])].filter(Boolean));
  return box}
`;

export const CREDIT_CSS = `
.crednote h2 { margin: 0 0 6px; } .crednote h2.cn-in { display: flex; align-items: center; gap: 8px; } .crednote .cn-in .ic { color: var(--ok); } .signed-in #view .crednote p { max-width: 72ch; overflow-wrap: anywhere; } .crednote .acts, .crednote > .btn { margin-top: 14px; } .crednote .btn[hidden] { display: none; }
@media (max-width: 760px) { .crednote .acts .btn, .crednote > .btn { width: 100%; min-height: 44px; height: auto; white-space: normal; } .crednote .field { width: 100%; } }
`;
