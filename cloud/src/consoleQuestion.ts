// "Ask the supplier" on a stopped invoice's own page (31 Dec 2026; its line on Home is ./consoleToday.ts, from the list's own `asked`; docs/supplier-questions.md,
// GET and POST /v1/invoices/{id}/question in ./questions.ts). It stands in the card "Why Purser stopped this" of
// ./consoleWays.ts, which holds this script and its css: what does not add up, the finished mail for a person to send, "I
// asked it", since when it waits, and the later invoice beside the first one. Which mail and which invoice: the server's
// answer. Purser sends nothing.
//
// The only thing here that changes an invoice is "This one replaces the old one": the route "Do not pay this" has already,
// for the old one, pressed by the person. It pays nothing and frees nothing. What an invoice says is set as text.
import { PALETTE } from "./consoleLook.js";

export const ASK_WORDS = {
  en: {
    h: "Ask the supplier", lead_wait: "You asked the supplier for a new one. Wait for that. This one is not paid.", lead_came: "A new invoice came in. Compare the two.", much: "The amounts do not add up: {amt} too much.", little: "The amounts do not add up: {amt} too little.", sums: "The amounts do not add up.", look: "Look at the invoice first: did Purser read it right?",
    lang: "Language of the mail", open: "Open in my mail", copy: "Copy", body: "The mail", did: "I asked it", own: "Purser sends nothing. You send this mail, from your own address.",
    on: "Asked on {day} by {name}.", on2: "Asked for the second time on {day} by {name}.", someone: "someone who is no longer here", from: "Ask again from {day}.", wait2: "No answer by {day}? Then call.",
    again: "No answer yet. This is a shorter second mail.", call: "Asked twice, no answer. Call the supplier.", call_go: "To the supplier", shut: "Close this question", closed: "This question is closed.",
    came: "This came in on {day}. Is it the corrected invoice?", came_n: "This came in on {day}.", old: "The old one", now: "The new one", amounts: "Amounts", missing: "What was missing", fits: "Fits now", wrong: "Still wrong", unsure: "Not checked",
    look2: "Purser could not check this. Look at the new invoice yourself. Is it right? Then end the old one with \"Do not pay this\".", none: "Nothing more to ask by mail.", went: "There is another invoice of this supplier.", went_p: "Is it for the same thing? Then end this one with \"Do not pay this\". If not, say so below and keep waiting.", not_same: "Not the same, keep waiting", other_bill: "another bill", e_not_other: "That invoice can not be the corrected one any more.", maybe: "May have been paid already: look at your bank first", above: "Above it says why this invoice is stopped.",
    take: "This one replaces the old one", then: "The old one is then never paid. An owner checks the new one with a passkey, and its payment is signed after that.", others: "Other invoices of this supplier", beside: "Compare {no}",
    e_not_askable: "There is nothing to ask about this invoice any more.", e_already_asked: "This was asked already.", e_after_second: "This was asked twice already. Call the supplier.", e_not_open: "This question is closed already.", e_other_invoice: "There is another invoice of this supplier. Look at that one first.",
  },
  nl: {
    h: "Vraag het de leverancier", lead_wait: "Je vroeg de leverancier om een nieuwe. Wacht daarop. Deze wordt niet betaald.", lead_came: "Er kwam een nieuwe factuur binnen. Vergelijk de twee.", much: "De bedragen kloppen niet: {amt} te veel.", little: "De bedragen kloppen niet: {amt} te weinig.", sums: "De bedragen kloppen niet.", look: "Kijk eerst op de factuur: heeft Purser het goed gelezen?",
    lang: "Taal van de mail", open: "Openen in mijn mail", copy: "Kopieer", body: "De mail", did: "Ik heb het gevraagd", own: "Purser stuurt niets. Jij stuurt de mail, vanuit je eigen adres.",
    on: "Gevraagd op {day} door {name}.", on2: "Voor de tweede keer gevraagd op {day} door {name}.", someone: "iemand die hier niet meer is", from: "Vraag het opnieuw vanaf {day}.", wait2: "Op {day} nog geen antwoord? Bel dan.",
    again: "Nog geen antwoord. Dit is een kortere tweede mail.", call: "Twee keer gevraagd, geen antwoord. Bel de leverancier.", call_go: "Naar de leverancier", shut: "Sluit deze vraag", closed: "Deze vraag is gesloten.",
    came: "Dit kwam binnen op {day}. Is dit de verbeterde factuur?", came_n: "Dit kwam binnen op {day}.", old: "De oude", now: "De nieuwe", amounts: "Bedragen", missing: "Wat ontbrak", fits: "Klopt nu", wrong: "Nog fout", unsure: "Niet nagekeken",
    look2: "Purser kon dit niet nakijken. Kijk zelf op de nieuwe factuur. Klopt hij? Sluit de oude dan af met \"Deze niet betalen\".", none: "Per mail valt er niets meer te vragen.", went: "Er is nog een factuur van deze leverancier.", went_p: "Is die voor hetzelfde? Sluit deze dan af met \"Deze niet betalen\". Zo niet, zeg dat hieronder en blijf wachten.", not_same: "Niet dezelfde, blijf wachten", other_bill: "een andere factuur", e_not_other: "Die factuur kan de verbeterde niet meer zijn.", maybe: "Kan al betaald zijn: kijk eerst bij je bank", above: "Hierboven staat waarom deze factuur stilstaat.",
    take: "Deze komt in plaats van de oude", then: "De oude wordt dan nooit betaald. Een eigenaar kijkt de nieuwe na met een passkey, en daarna wordt de betaling nog getekend.", others: "Andere facturen van deze leverancier", beside: "Vergelijk {no}",
    e_not_askable: "Over deze factuur valt niets meer te vragen.", e_already_asked: "Dit was al gevraagd.", e_after_second: "Dit was al twee keer gevraagd. Bel de leverancier.", e_not_open: "Deze vraag was al gesloten.", e_other_invoice: "Er is nog een factuur van deze leverancier. Kijk daar eerst naar.",
  },
} as const;
/** What the later invoice says of the first one: apart, as its page does not load the rest. */
export const ASK_LEAD_WORDS = { en: ["This looks like the answer to your question about {id}.", "Compare the two."], nl: ["Dit lijkt het antwoord op je vraag over {id}.", "Vergelijk ze."] } as const;

/** On an invoice that can be paid, or waits for its signature, and may be the same bill as another one (./sameBill.ts, whose sentence it is). */
export const TWO_WORDS = { en: ["See {id}", "Not the same", "No other one is coming"], nl: ["Bekijk {id}", "Niet dezelfde", "Er komt geen andere meer"] } as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const ASK_JS = String.raw`
${/* --- A question to the supplier (cloud/src/consoleQuestion.ts) ------------------------------------------------------------ */""}
const ASK_W=` + json(ASK_WORDS) + String.raw`;
const askPut=(s,v)=>{for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const askw=(k,v)=>askPut(ASK_W[NL?'nl':'en'][k]??k,v);
const ASK_L=` + json(ASK_LEAD_WORDS) + String.raw`;
const askAt=(id)=>'/v1/invoices/'+encodeURIComponent(id)+'/question';
const askDay=(iso)=>nb(day(iso));
const ASK_2=` + json(TWO_WORDS) + String.raw`;
${/** That this one (id) may be the same bill as another one of its supplier: the sentence, the way to that one, and the answer. d: the list's own `double`; done: the page is read again. */""}
function askTwo(id,d,may,done){if(!d)return null;const [see,...no]=ASK_2[NL?'nl':'en'],a=el('a','',see.replace('{id}',d.id)),bad=el('div','');a.href='#/invoices/'+encodeURIComponent(d.id);bad.setAttribute('role','status');
  const bs=may&&!d.answered?no.slice(0,d.none_coming?1:2).map((w,k)=>{const b=btn(w,''),act=k?'no_other':'not_same';b.dataset.act=act;b.onclick=async()=>{for(const x of bs)x.disabled=true;bad.replaceChildren();
    try{await api(askAt(d.asked),{method:'POST',body:k?{act}:{act,other:d.asked===id?d.id:id}});await done()}catch(e){if(e instanceof Expired)return;for(const x of bs)x.disabled=false;bad.replaceChildren(note(e.message,'bad'))}};return b}):[];
  const box=el('div','two-bills',[note(d.says[NL?'nl':'en'],d.answered?'info':'warn'),a,bs.length?el('div','acts',bs):null,bad]);box.id='two-bills';return box}
${/** What was asked, a line for each, and whether it is right on this invoice: the worst that was found, and "not checked" where nobody could (fits: null). */""}
const askPoints=(P)=>['amounts','missing'].flatMap((k)=>{const F=P.filter((p)=>(p.code==='missing_fields')===(k==='missing')).map((p)=>p.fits);if(!F.length)return [];const no=F.includes(false),ok=!no&&!F.includes(null);
  return [el('p',ok?'sq-ok':'sq-no',[ic(ok?'circle-check':no?'octagon-x':'info'),el('span','',[el('b','',askw(ok?'fits':no?'wrong':'unsure')),askw(k)])])]});
${/** The part of the card: v is the engine's view, o as waysCard has it, lead the card's sentence. Null where there is nothing to ask; it stays hidden until the server answered.
   What it says and does is askView, a file of its own that only such an invoice loads (docs/portal-parts.md). */""}
function askPart(v,o,lead){
  const R=v.hold?v.hold.reasons:[],twin=R.find((r)=>(r.code==='duplicate'||r.code==='possible_duplicate')&&r.of);
  ${/* This may be the answer to a question about another one: then the sentence says that, and nothing else here changes. */""}
  if(twin)api(askAt(twin.of),{bg:true}).then((Q)=>{if(!(Q.candidates||[]).some((x)=>x.id===v.id))return;const [w,go]=ASK_L[NL?'nl':'en'],a=el('a','',go);a.href='#/invoices/'+encodeURIComponent(twin.of);lead.replaceChildren(w.replace('{id}',twin.of)+' ',a)}).catch(()=>{});
  if(!R.some((r)=>['sum_mismatch','totals_mismatch','missing_fields','corrected'].includes(r.code)))return null;
  const box=el('section','');box.hidden=true;box.id='ask';
  Promise.all([pwFilm('askView'),api(askAt(v.id))]).then(([f,Q])=>f&&f(v,o,box,Q,lead),()=>{});
  return box}
async function askView(v,o,box,Q0,lead){const R=v.hold?v.hold.reasons:[],first=lead.textContent;box.className='sq';
  const err=el('div','sq-err');err.setAttribute('role','status');
  const failed=(e)=>note(answerLost(e)?how('lost'):e.message,'bad');
  const send=async(body,b)=>{b.disabled=true;err.replaceChildren();
    try{draw(await api(askAt(v.id),{method:'POST',body}));o.asked();const h=box.querySelector('.sq-h,.sq-end');if(h){h.tabIndex=-1;h.focus({preventScroll:true})}}
    catch(e){if(e instanceof Expired)return;b.disabled=false;const own=e.status===409&&'e_'+e.code in ASK_W.en;
      ${/* Somebody else pressed it meanwhile: said in the page's words, over the state as it is now. */""}
      if(own)await api(askAt(v.id)).then((x)=>{draw(x);o.asked()},()=>{});err.replaceChildren(own?note(askw('e_'+e.code),'info'):failed(e))}};
  function mail(Q){
    let l=NL?'nl':'en';const s=el('p','sq-s'),ta=el('textarea','sq-t');ta.rows=11;ta.setAttribute('aria-label',askw('body'));
    const op=el('a','btn big primary',[ic('mail'),askw('open')]),cp=btn(askw('copy'),'big','copy'),did=btn(askw('did'),'big','check'),to=()=>{op.href='mailto:?subject='+encodeURIComponent(Q.draft[l].subject)+'&body='+encodeURIComponent(ta.value)};
    const pick=['nl','en'].map((x)=>{const b=el('button','sq-l',x==='nl'?'Nederlands':'English');b.type='button';b.lang=x;b.onclick=()=>put(x);return b});
    const put=(x)=>{l=x;s.textContent=Q.draft[l].subject;ta.value=Q.draft[l].body;ta.lang=s.lang=l;pick.forEach((b)=>b.setAttribute('aria-pressed',String(b.lang===l)));cp.replaceChildren(ic('copy'),askw('copy'));to()};
    ta.oninput=to;put(l);
    ${/* Once the mail is on its way, what is left to press is that it was asked. */""}
    const gone=()=>{if(o.may){op.classList.remove('primary');did.classList.add('primary')}};
    op.onclick=gone;cp.onclick=async()=>{try{await navigator.clipboard.writeText(Q.draft[l].subject+'\n\n'+ta.value);cp.replaceChildren(ic('circle-check'),t('cs.copied'));gone()}catch(x){ta.focus();ta.select()}};
    did.onclick=()=>send({act:'asked',lang:l},did);did.dataset.act='asked';
    const sw=el('div','sq-ls',pick);sw.setAttribute('role','group');sw.setAttribute('aria-label',askw('lang'));
    return [el('div','sq-paper',[sw,s,ta]),el('div','sq-foot',[el('div','acts',[op,cp,o.may?did:null]),el('p','sq-own',askw('own'))])]}
  ${/* What is said, the paper beside it, and what to press under what is said. On a phone one under the other. */""}
  const lay=(head,rest)=>el('div','sq-g',[el('div','sq-head',head),...rest]);
  ${/* The first invoice and a later one side by side; the button only where all that was asked fits. */""}
  function two(x,Q,sure){
    ${/* As large as the paper takes: a long amount is written smaller, never cut. */""}
    const amt=(x)=>{const p=el('p','sq-amt',nb(x));p.style.setProperty('--n',String(x.length));return p};
    const side=(k,i,more)=>el('div','sq-side',[el('p','sq-k',askw(k)),amt(ma(i.currency,i.total)),el('p','sq-n',[i.id===v.id?i.id:vxLink(i.id),el('span','',i.invoice_no)]),...more]);
    const all=x.points.length&&x.points.every((p)=>p.fits),foot=el('div','sq-foot');
    if(o.may&&all){const b=btn(askw('take'),'primary big','check'),bad=el('div','sq-err');bad.setAttribute('role','status');b.dataset.act='replace';
      b.onclick=async()=>{b.disabled=true;bad.replaceChildren();
        try{await api('/v1/engine/invoices/'+encodeURIComponent(v.id)+'/do-not-pay',{method:'POST',body:{reason:'replaced by '+x.id}});history.replaceState(null,'','#/invoices/'+encodeURIComponent(x.id));hoKeep(wyw('stop_done',{id:v.id}),'ok');await o.moved()}
        catch(e){if(e instanceof Expired)return;b.disabled=false;bad.replaceChildren(failed(e))}};
      foot.append(el('div','acts',b),el('p','sq-own',askw('then')),bad)}
    else if(o.may&&x.points.some((p)=>p.fits===null)&&!x.points.some((p)=>p.fits===false))foot.append(el('p','sq-own',askw('look2')));
    return lay([el('h3','sq-h',askw(sure?'came':'came_n',{day:x.received_at?askDay(x.received_at):''}))],
      [el('div','sq-two',[side('old',v,askPoints(x.points.map((p)=>({code:p.code,fits:false})))),side('now',x,askPoints(x.points))]),foot])}
  function draw(Q){
    const last=Q.asked[Q.asked.length-1],live=last&&!last.closed_at,k=[];
    ${/* "What you do now" above it: not to ask for a new one, once that was done. */""}
    lead.textContent=!live?first:Q.candidates.length?askw('lead_came'):Q.turn==='supplier'?askw('lead_wait'):first;
    if(last&&!live)k.push(el('p','sq-own sq-end',askw('closed')));
    else if(live){const n=last.n===2,told=askw(n?'on2':'on',{day:askDay(last.asked_at),name:last.asked_by_name||askw('someone')}),call=n&&last.due&&Q.why_not!=='other_invoice',came=Q.candidates.length,went=!came&&Q.why_not==='other_invoice',over=!went&&!n&&!Q.draft&&Q.turn==='person';
      const head=came?[el('p','sq-own',told)]:went?[el('h3','sq-h',askw('went')),el('p','sq-own',askw('went_p')+' '+told)]:[el('h3','sq-h',last.due?askw(n?'call':over?'none':'again'):askw(n?'wait2':'from',{day:askDay(last.ask_again_on)})),el('p','sq-own',over?askw('above')+' '+told:told)];
      if(came)k.push(...Q.candidates.map((x)=>two(x,Q,true)));
      const go=call&&!came?el('a','btn big primary',askw('call_go')):null;
      if(go){go.href='#/suppliers';
        ${/* Its own page where the company has one supplier of this name; else the list. */""}
        api('/v1/engine/payees',{bg:true}).then((P)=>{const x=(P.items||[]).filter((y)=>y.name.trim().toLowerCase()===v.vendor.trim().toLowerCase());if(x.length===1)go.href='#/suppliers/'+encodeURIComponent(x[0].beneficiary_id)}).catch(()=>{})}
      k.push(Q.draft&&!came?lay(head,mail(Q)):el('div','sq-head',[...head,go?el('div','acts',go):null]));
      if(Q.others.length){const at=el('div','');const d=el('details','sq-more',[el('summary','',askw('others')),el('ul','',Q.others.map((x)=>{const b=el('button','sq-q',askw('beside',{no:x.invoice_no||x.id}));b.type='button';b.onclick=()=>at.replaceChildren(two(x,Q,false));${/* One that goes on may be the corrected one: while nobody says that it is not, nobody waits for the supplier. */""}
        const no=o.may&&!x.other_bill&&['ready','waiting_cfo','bank_file','paid','paid_elsewhere'].includes(x.status)?el('button','sq-q',askw('not_same')):null;if(no){no.type='button';no.dataset.act='not_same';no.setAttribute('aria-label',askw('not_same')+': '+(x.invoice_no||x.id));no.onclick=()=>send({act:'not_same',other:x.id},no)}
        return el('li','',[b,el('span','',ma(x.currency,x.total)+', '+(x.unsure?x.status==='paid_elsewhere'?pmw('outside_two'):askw('maybe'):statusWords(x.status))+(x.other_bill?', '+askw('other_bill'):'')),no])})),at]);d.open=went;k.push(d)}
      if(o.may){const b=el('button','sq-q',askw('shut'));b.type='button';b.dataset.act='close';b.onclick=()=>send({act:'close'},b);k.push(b)}}
    else if(Q.draft){
      ${/* A field that is missing: correcting what was read comes first, and the mail waits in a closed line under it. */""}
      const sums=R.some((r)=>r.code!=='missing_fields');
      k.push(sums?lay([el('h3','sq-h',Q.gap?askw(/^-/.test(Q.gap)?'little':'much',{amt:nb(ma(v.currency,Q.gap.replace('-','')))}):askw('sums')),el('p','sq-own',askw('look'))],mail(Q))
        :el('details','sq-more',[el('summary','',askw('h')),lay([],mail(Q))]))}
    box.replaceChildren(...k,err);box.hidden=!k.length}
  draw(Q0)}
`;

/** A sheet of paper keeps the day's inks at night too (as Home's own sheet). */
const DAY = (["surface", "text", "muted", "border", "accent"] as const).map((k) => `--${k}: ${PALETTE.light[k]};`).join(" ");
export const ASK_CSS = `
${/* The question lies on the card's own ground, edge to edge, so that the paper on it is seen as paper. */""}
.sq { margin: 26px -22px -20px; padding: 26px 22px 24px; background: var(--sunken); border-radius: 0 0 14px 14px; } .sq[hidden] { display: none; } .sq:has(> .sq-more:first-child:not([open])) { padding-block: 8px !important; } .ways > .sq + .acts { margin-top: 36px; } .signed-in #view .sq p { margin: 0; overflow-wrap: anywhere; }
.signed-in #view .sq-h { --w: 730; --z: clamp(27px, 3.3vw, 42px); margin: 0; max-width: 15em; font-size: var(--z); line-height: 1.06; font-weight: var(--w); font-stretch: 112%; text-wrap: balance; } .sq :is(.sq-h, .sq-end):focus { outline: 0 !important; } .signed-in #view .sq .sq-own { margin-top: 12px; font-size: 17px; line-height: 1.45; max-width: 34em; } .signed-in #view .sq .sq-end { margin: 0; }
.sq-paper, .sq-side { ${DAY} background: var(--surface); color: var(--text); color-scheme: light; } .sq-paper, .sq-two { filter: drop-shadow(0 14px 22px rgba(10, 24, 38, .13)); } .sq-paper { margin-top: 22px; padding: 14px 18px 18px; } .signed-in #view .sq .sq-s { margin: 4px 0 12px; padding-bottom: 14px; border-bottom: 1px solid var(--border); font-size: 18px; font-weight: 600; }
.signed-in #view .sq-t { display: block; width: 100%; min-height: 150px; padding: 0; border: 0; border-radius: 0; background: none; color: inherit; font-size: 16px; line-height: 1.55; resize: none; field-sizing: content; }
.sq-ls { display: flex; gap: 18px; } .sq-l { min-height: 44px; padding: 0; border: 0; background: none; color: var(--muted); font: 600 16px/1 var(--face); cursor: pointer; } .sq-l[aria-pressed="true"] { color: var(--text); text-decoration: underline 2px; text-underline-offset: 7px; }
.sq .acts { margin-top: 22px; } .sq-two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-top: 22px; } .sq-side { container-type: inline-size; padding: 14px 12px 16px; } .sq-n span { display: block; } .signed-in #view .sq-side .sq-amt { --w: 740; --z: min(34px, calc(100cqw / var(--n) / .58)); margin: 10px 0 6px; font-size: var(--z); line-height: 1.1; font-weight: var(--w); white-space: nowrap; } .sq-side:first-child .sq-amt { color: var(--muted); text-decoration: line-through 2px; }
.signed-in #view .sq-side :is(.sq-ok, .sq-no) { display: flex; align-items: flex-start; gap: 7px; margin-top: 16px; font-size: 16px; line-height: 1.35; } .sq-ok .ic { color: var(--accent); } .sq-side .ic { flex: none; } .sq-side svg { display: block; width: 20px; height: 20px; } .sq-side b { display: block; font-size: 18px; line-height: 1.15; }
.sq-g + .sq-g, .sq-g + .sq-head { margin-top: 26px; padding-top: 14px; border-top: 1px solid var(--border); } .sq-more { margin-top: 8px; } .sq-more > summary, .sq-q { display: inline-flex; align-items: center; min-height: 44px; padding: 0; border: 0; background: none; color: var(--accent); font: 600 16px/1.3 var(--face); cursor: pointer; list-style: none; text-align: left; } .signed-in #view .sq .sq-more > summary { min-height: 44px; height: auto; } .sq-more > summary::-webkit-details-marker { display: none; } .sq-more > summary:hover, .sq-q:hover { text-decoration: underline; text-underline-offset: 4px; } .sq > .sq-q { margin-top: 8px; }
.sq-more ul { list-style: none; margin: 0 0 14px; padding: 0; max-width: 34em; } .sq-more li { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0 16px; border-top: 1px solid var(--border); } .sq-more li > [data-act] { flex-basis: 100%; text-align: start; } #two-bills { margin-bottom: 18px; } #two-bills > a { display: inline-flex; align-items: center; min-height: 44px; } #two-bills .acts { gap: 8px; margin: 2px 0 0; } :root #two-bills .btn { padding: 0 12px; font-size: 15px; font-weight: 500; }
@media (min-width: 981px) { .ways:not(.stack .ways) > .sq { grid-column: 1 / -1; order: 1; margin: 28px -30px -28px; padding: 34px 30px 32px; } .ways:not(.stack .ways) .sq-g { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: auto 1fr; gap: 0 48px; } .ways:not(.stack .ways) :is(.sq-paper, .sq-two) { grid-area: 1 / 2 / 3 / 3; align-self: start; margin-top: 0; } .sq-paper { padding: 16px 28px 28px; } .sq-side { padding: 22px 22px 26px; } .sq-foot { grid-area: 2 / 1; } }
@media (max-width: 760px) { .sq-foot .btn { width: 100%; } }
`;
