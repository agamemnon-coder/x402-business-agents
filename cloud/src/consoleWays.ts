// What a person can do with an invoice the checks hold (22 Dec 2026), on the invoice's own page. Two ways out, from the
// engine's own view (src/engine/host.ts InvoiceView.hold, src/lib/holdClear.ts):
//
// - "Do not pay this": anyone who may handle invoices, with a reason, final. No passkey: it can only stop money.
// - "I checked it, carry on": an owner, with their passkey over this invoice, its content and exactly the reasons shown.
//   It ends the hold and nothing else. The two steps are holdForm's (./consoleHolds.ts): the reasons listed before the
//   passkey are the ones the server bound, and the page works out what is signed from that very list.
//
// Where looking cannot end the hold (a changed account, a copy, a cap, stopped payments), the button is the step that
// does, with one sentence why. What only the supplier can put right gets the finished mail to it, under
// that sentence (./consoleQuestion.ts, whose script and css stand in these two). What an invoice says is shown as text, never as markup.

import { ASK_CSS, ASK_JS } from "./consoleQuestion.js";

export const WAYS_WORDS = {
  en: {
    h: "Why Purser stopped this", now: "What to do now", carry: "I checked it, carry on", stop: "Do not pay this", back: "Go back",
    clear: "Look at the reasons above. If you checked them and it is right, carry on. The payment still needs its own signature.",
    own_clear: "Look at the reasons above. If you checked them and it is right, carry on. Purser never pays this one: you do, at your own bank.",
    cr_refused: "Credit note {id} named this bill and was refused on {day}. The bill still waits until an owner checks it and carries on with their passkey.", cr_corrected: "Credit note {id} named this bill and was corrected on {day}. The bill still waits until an owner checks it and carries on with their passkey.",
    clear_who: "If this is right after all, an owner can carry on with their passkey. You can say it is not paid.",
    clear_read: "An owner can carry on with this, with their passkey.",
    fixed: "Compare what was changed with the document. If it is right, carry on. The payment then always needs its own signature.",
    own_fixed: "Compare what was changed with the document. If it is right, carry on. Purser never pays this one: you do, at your own bank.",
    fixed_who: "An owner compares what was changed with the document and carries on with their passkey. You can say it is not paid.", see: "See the document",
    callback: "This bank account is not the one Purser knows. Call the supplier on a number you already had. Nobody can skip that, because this is how invoice fraud works.", callback_go: "Go to call-backs",
    compare: "Another supplier's invoice has the same number and total. Compare the two and decide there.", compare_go: "Compare the two",
    supplier: "Purser does not know this supplier yet. Its bank account is checked and signed first.",
    debit: "Your supplier collects this itself. Do not pay it. If you pay it as well, it is paid twice.",
    debit_who: "Your supplier collects this itself. Do not pay it. If you must pay it yourself after all, an owner releases it with their passkey.",
    debit_go: "Pay it ourselves after all", debit_s: "Do this only when you are sure the supplier will not take the money itself. Say why; that is kept with the invoice.", debit_f: "Why you pay it yourself (10 characters or more)",
    debit_done: "Recorded. {id} may be paid by you; its payment still needs a signature.",
    debit_done_copy: "Recorded. The other copy of this bill may be paid by you. It needs a new signature.",
    own_debit_done: "Recorded: you pay this bill yourself. Look at what Purser says of each copy of it now.",
    debit_of: "Your supplier collects this itself. Do not pay it. Invoice {of}, another copy of this bill, says so. If you must pay it after all, an owner releases it there.", debit_of_go: "Open {of}",
    correct: "Its supplier sent this in place of another invoice with the same number, so it stays stopped while that one is open. Decide above which of the two is right.",
    reject: "This invoice cannot be paid as it is, and looking at it does not change that. If you owe it, ask the supplier for a new one.",
    copy: "You already have this invoice: it is {of}. Do not pay it a second time.", copy_go: "Open {of}", remind: "This is a reminder of {of}, which you already have. See there whether it is paid. The reminder itself is never paid.",
    country: "Read and checked. Purser does not pay to this country yet, so it will not pay this one. You can pay it at your own bank.",
    fix: "Purser could not read everything on this invoice. Look at the document: if it is there, correct what was read. Only if it is really missing, ask the supplier for a new one.", fix_go: "Correct what was read",
    paid_before: "A payment for this invoice went out before. Look at that payment first.",
    over_cap: "This is more than your company can pay at once here. Nobody can carry on past that limit.", over_cap_go: "See your limits",
    stopped: "All payments are stopped. Start them again first, then you can carry on with this one.", stopped_go: "Start payments again",
    carry_s: "This ends the hold, not more. Say how you checked it; that is kept with the invoice.", carry_f: "How you checked it (10 characters or more)",
    reasons_1: "You carry on over this reason", reasons_n: "You carry on over these {n} reasons", recorded: "The exact words you confirm", noted: "What the check wrote down", p_hid: "This PDF has text you cannot see. Look at the PDF yourself before you pay.", p_line: "Purser does not understand one sentence on this invoice. Read the invoice yourself before you sign.", p_lines: "Purser does not understand {n} lines on this invoice. Read the invoice yourself before you sign.", p_mail: "Purser cannot see that this e-mail really comes from this supplier. Call them on a number you already had.",
    carry_done: "Recorded. {id} is no longer stopped; its payment still needs a signature.", own_carry_done: "Recorded: you checked {id} for these reasons.", carry_now: "{id} now reads: {status}.",
    stop_s: "This is final: the invoice is never paid here. Say why; that is kept with it. Every owner is told.", stop_f: "Why it is not paid", stop_go: "Yes, do not pay this", stop_done: "{id} is not paid. That is final.",
    e_short: "Say in a few words why.",
  },
  nl: {
    h: "Waarom Purser dit tegenhoudt", now: "Wat je nu doet", carry: "Ik heb het nagekeken, ga door", stop: "Deze niet betalen", back: "Terug",
    clear: "Bekijk de redenen hierboven. Heb je ze nagekeken en klopt het, ga dan door. De betaling vraagt nog steeds haar eigen handtekening.",
    own_clear: "Bekijk de redenen hierboven. Heb je ze nagekeken en klopt het, ga dan door. Purser betaalt deze nooit: dat doe je bij je eigen bank.",
    cr_refused: "Creditnota {id} noemde deze factuur en is geweigerd op {day}. De factuur wacht nog tot een eigenaar hem nakijkt en doorgaat met een passkey.", cr_corrected: "Creditnota {id} noemde deze factuur en is verbeterd op {day}. De factuur wacht nog tot een eigenaar hem nakijkt en doorgaat met een passkey.",
    clear_who: "Klopt het toch, dan kan een eigenaar doorgaan met een passkey. Jij kunt zeggen dat hij niet betaald wordt.",
    clear_read: "Een eigenaar kan hiermee doorgaan, met een passkey.",
    fixed: "Vergelijk wat er is aangepast met het document. Klopt het, ga dan door. De betaling vraagt daarna altijd haar eigen handtekening.",
    own_fixed: "Vergelijk wat er is aangepast met het document. Klopt het, ga dan door. Purser betaalt deze nooit: dat doe je bij je eigen bank.",
    fixed_who: "Een eigenaar vergelijkt wat er is aangepast met het document en gaat door met een passkey. Jij kunt zeggen dat hij niet betaald wordt.", see: "Bekijk het document",
    callback: "Dit is niet het rekeningnummer dat Purser kent. Bel de leverancier op een nummer dat je al had. Niemand kan dat overslaan, want zo werkt factuurfraude.", callback_go: "Naar terugbellen",
    compare: "Een factuur van een andere leverancier heeft hetzelfde nummer en totaal. Vergelijk ze en beslis daar.", compare_go: "Vergelijk de twee",
    supplier: "Purser kent deze leverancier nog niet. Eerst wordt het rekeningnummer gecontroleerd en getekend.",
    debit: "Je leverancier schrijft dit zelf af. Betaal het niet. Betaal je het ook, dan is het dubbel betaald.",
    debit_who: "Je leverancier schrijft dit zelf af. Betaal het niet. Moet je het toch zelf betalen, dan geeft een eigenaar het vrij met een passkey.",
    debit_go: "Toch zelf betalen", debit_s: "Doe dit alleen als je zeker weet dat de leverancier het niet zelf afschrijft. Zeg waarom; dat blijft bij de factuur bewaard.", debit_f: "Waarom je het zelf betaalt (10 tekens of meer)",
    debit_done: "Vastgelegd. Je kunt {id} zelf betalen; de betaling vraagt nog een handtekening.",
    debit_done_copy: "Vastgelegd. Je kunt het andere exemplaar van deze factuur zelf betalen. Dat vraagt een nieuwe handtekening.",
    own_debit_done: "Vastgelegd: je betaalt deze factuur zelf. Kijk wat Purser nu van elk exemplaar ervan zegt.",
    debit_of: "Je leverancier schrijft dit zelf af. Betaal het niet. Dat staat bij {of}, een ander exemplaar van deze factuur. Moet je het toch zelf betalen, dan geeft een eigenaar het daar vrij.", debit_of_go: "Ga naar {of}",
    correct: "De leverancier stuurde deze in plaats van een andere factuur met hetzelfde nummer, dus hij blijft tegengehouden zolang die openstaat. Beslis hierboven welke van de twee klopt.",
    reject: "Deze factuur kan zo niet betaald worden, en nakijken verandert dat niet. Moet je hem wel betalen, vraag de leverancier dan om een nieuwe.",
    copy: "Deze factuur heb je al: het is {of}. Betaal hem niet nog een keer.", copy_go: "Open {of}", remind: "Dit is een herinnering van {of}, die heb je al. Kijk daar of hij betaald is. De herinnering zelf wordt nooit betaald.",
    country: "Gelezen en gecontroleerd. Purser betaalt nog niet naar dit land, dus deze betaalt het niet. Je kunt hem bij je eigen bank betalen.",
    fix: "Purser kon niet alles op deze factuur lezen. Kijk op het document: staat het er wel, verbeter dan wat gelezen is. Alleen als het echt ontbreekt, vraag je de leverancier om een nieuwe.", fix_go: "Verbeter wat gelezen is",
    paid_before: "Er is al eerder een betaling voor deze factuur gedaan. Bekijk eerst die betaling.",
    over_cap: "Dit is meer dan je bedrijf hier in een keer kan betalen. Niemand kan over die grens heen doorgaan.", over_cap_go: "Bekijk je limieten",
    stopped: "Alle betalingen zijn gestopt. Start ze eerst weer, dan kun je met deze doorgaan.", stopped_go: "Start betalingen weer",
    carry_s: "Hiermee is hij niet meer tegengehouden, meer niet. Zeg hoe je het nakeek; dat blijft bij de factuur bewaard.", carry_f: "Hoe je het nakeek (10 tekens of meer)",
    reasons_1: "Je gaat door over deze reden", reasons_n: "Je gaat door over deze {n} redenen", recorded: "De precieze woorden die je bevestigt (in het Engels)", noted: "Wat de controle opschreef (in het Engels)", p_hid: "In deze pdf staat tekst die je niet ziet. Bekijk de pdf zelf voordat je betaalt.", p_line: "Purser begrijpt één zin op deze factuur niet. Lees de factuur zelf voordat je tekent.", p_lines: "Purser begrijpt {n} regels op deze factuur niet. Lees de factuur zelf voordat je tekent.", p_mail: "Purser kan niet zien dat deze e-mail echt van deze leverancier komt. Bel ze op een nummer dat je al had.",
    carry_done: "Vastgelegd. {id} is niet meer tegengehouden; de betaling vraagt nog een handtekening.", own_carry_done: "Vastgelegd: je keek {id} na op deze redenen.", carry_now: "{id} staat nu op: {status}.",
    stop_s: "Dit is definitief: de factuur wordt hier nooit betaald. Zeg waarom; dat blijft erbij bewaard. Elke eigenaar krijgt bericht.", stop_f: "Waarom hij niet betaald wordt", stop_go: "Ja, niet betalen", stop_done: "{id} wordt niet betaald. Dat is definitief.",
    e_short: "Zeg in een paar woorden waarom.",
  },
} as const;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const WAYS_JS = String.raw`
${/* --- A held invoice's two ways out (cloud/src/consoleWays.ts) ------------------------------------------------------------- */""}
const WY_W=` + json(WAYS_WORDS) + String.raw`;
const wyw=(k,v)=>{let s=WY_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/** Whether a person changed what was read: then the card stands beside the document, with each field in it (./consoleFix.ts). */""}
const waysFixed=(h)=>!!h&&h.reasons.some((r)=>r.code==='corrected');
${/** What the card offers: which sentence, which step ends the hold, and whether "do not pay this" is offered. Pure.
 *  What only a "no" ends says which kind it is: the bill it is a copy or a reminder of, a country not paid, a reading to correct.
 *  h: the engine's hold; o.fix: this person may correct the reading; o.reminder: the document is one; o.may: may handle invoices; o.owner; o.stopped: all payments are stopped; o.debit: the engine's debit_hold;
 *  o.own: a sandbox company's own bill, which Purser never pays (./ownInvoice.ts); o.collected: what holds that one first is that its supplier collects it. */""}
function waysOf(h,o){
  ${/* Another supplier's copy is decided where both are shown: saying no to one of them can set the other free. */""}
  const compare=h.next==='compare',d=o.debit;
  ${/* The supplier said it on another copy of this bill: the step is there. What else holds this one is shown first. */""}
  if(d&&d.of&&(h.filed||h.next==='reject'||o.collected))return {say:'debit_of',go:'debit_of',carry:false,debit:false,stop:!!o.may&&!h.filed};
  ${/* The supplier collects it: not paying is the way out; an owner may still say, with their passkey, that you pay it yourself. */""}
  if(h.next==='debit'||(d&&!d.of&&h.next==='reject')){const can=!!o.owner&&!o.stopped;return {say:o.owner||(o.own&&!d)?'debit':'debit_who',go:null,carry:false,debit:can,stop:!!o.may&&!h.filed}}
  if(!h.clear&&h.next==='reject'){const stop=!!o.may,twin=h.reasons.find((r)=>r.code==='duplicate'&&r.of);
    if(twin)return {say:o.reminder?'remind':'copy',go:'copy',of:twin.of,carry:false,stop};
    if(o.fix&&h.reasons.some((r)=>r.code==='missing_fields'))return {say:'fix',go:'fix',carry:false,stop};
    if(h.reasons.length&&h.reasons.every((r)=>r.code==='country_not_paid'))return {say:'country',go:null,carry:false,stop}}
  if(!h.clear){const k=h.because==='over_cap'?'over_cap':h.next||'paid_before';
    return {say:k,go:k==='callback'||k==='over_cap'||compare?k:null,carry:false,stop:!!o.may&&!compare}}
  if(o.stopped)return {say:'stopped',go:o.owner?'stopped':null,carry:false,stop:!!o.may};
  const fixed=waysFixed(h);
  return {say:o.owner?(o.own?'own_':'')+(fixed?'fixed':'clear'):o.may?(fixed?'fixed_who':'clear_who'):'clear_read',go:null,carry:!!o.owner,stop:!!o.may}}
${/** The card: v is the engine's view of the invoice; o.may, o.owner, o.stopped; o.moved(): the page is read again. Null when nothing holds it. */""}
function waysCard(v,o){
  ${/* One that waits for its signature when the mail came later has no hold of the checks: the page says it all the same. */""}
  if(ownPay(v))return null;const d=v&&v.debit_hold,h=v&&v.hold||(d?{clear:false,next:'debit',because:'direct_debit',filed:true,reasons:[{code:'direct_debit',detail:d.says,of:null}]}:null);if(!h||(!h.next&&!h.reasons.length))return null;
  const own=ownSays(v),fixes=correctionShown(v).length>0,w=waysOf(h,Object.assign({},o,{debit:d,fix:!!(o.may&&v.fix&&v.fix.can),reminder:(v.findings||[]).some((f)=>f&&f.code==='reminder'),own:!!own,collected:own==='hold'&&v.own.code==='direct_debit'})),box=el('section','card panel ways');box.id='ways';
  ${/* A supplier's own correction is decided on its card above, not as a copy or a plain no. */""}
  if(fixes&&(w.say==='reject'||w.say==='copy'))Object.assign(w,{say:'correct',go:null});
  const form=holdForm(),no=el('div','ho-form');no.hidden=true;
  const at='/v1/engine/invoices/'+encodeURIComponent(v.id),acts=[];
  if(w.carry){const b=btn(wyw('carry'),'primary','check');b.dataset.act='clear_hold';acts.push(b);
    ${/* The exact words one confirms are in sight from here on, also where plainer ones stand above them. */""}
    b.onclick=()=>{no.hidden=true;for(const d of box.querySelectorAll('.ways-rec'))d.open=true;form.open(b,{kind:'clear_hold',action:'clear_hold',target:v.id,path:at+'/hold-cleared',body:(note)=>({note}),title:wyw('carry'),words:wyw('carry_s'),label:wyw('carry_f'),min:10,list:(x)=>x,
      read:async()=>{const i=((await api('/v1/engine/invoices',{bg:true})).items||[]).find((x)=>x.id===v.id);if(!i)throw new Error(v.id);return statusWords(i.status,i.status_words)},
      now:(x)=>wyw('carry_now',{id:v.id,status:x}),done:()=>({text:wyw(own?'own_carry_done':'carry_done',{id:v.id}),tone:'ok'}),moved:o.moved})}}
  if(w.debit&&d){const b=btn(wyw('debit_go'));b.dataset.act='release_debit';acts.push(b);
    b.onclick=()=>{no.hidden=true;form.open(b,{kind:'release_debit',action:'release_debit',target:v.id,other:d.notice,path:at+'/release-debit',body:(note)=>({other:d.notice,note}),title:wyw('debit_go'),words:wyw('debit_s'),label:wyw('debit_f'),min:10,list:(x)=>x,
      read:async()=>{const i=((await api('/v1/engine/invoices',{bg:true})).items||[]).find((x)=>x.id===v.id);if(!i)throw new Error(v.id);return statusWords(i.status,i.status_words)},
      now:(x)=>wyw('carry_now',{id:v.id,status:x}),done:()=>({text:wyw(own?'own_debit_done':v.status==='blocked'||v.status==='rejected'?'debit_done_copy':'debit_done',{id:v.id}),tone:'ok'}),moved:o.moved})}}
  if(w.go){const c=w.go,b=c==='callback'||c==='over_cap'||c==='debit_of'||c==='copy'?el('a','btn'+(w.carry?'':' primary'),wyw(c+'_go',{of:w.of||d&&d.of||''})):btn(wyw(c+'_go'),'primary');
    if(c==='callback')b.href='#/callbacks';else if(c==='debit_of')b.href='#/invoices/'+encodeURIComponent(d.of);else if(c==='copy')b.href='#/invoices/'+encodeURIComponent(w.of);else if(c==='over_cap')b.href='#/sandbox';else if(c==='stopped')b.onclick=openStop;
    ${/* The form of the card below (./consoleFix.ts), opened and in view. */""}
    else if(c==='fix')b.onclick=()=>{const s=$('#fix'),open=s&&s.querySelector('.fx-b .acts .btn');if(open)open.click();if(s)s.scrollIntoView({block:'start'})};
    else b.onclick=()=>{const s=$('#same-invoice');if(s){s.tabIndex=-1;s.scrollIntoView({block:'start'});s.focus({preventScroll:true})}};
    b.dataset.act='go_'+c;acts.push(b)}
  ${/* The call and its form stand here, under what to do: then the sentence and the way to Call-backs, which lead to the same form, go (./consoleBillCall.ts). */""}
  const lead=el('p','lead',own==='check'||own&&(w.say==='reject'||w.say==='supplier')?ownNext(v):wyw(w.say,{of:w.of||d&&d.of||''})),call=o.call||null;if(call)call.got=()=>{lead.remove();for(const a of acts)if(a.dataset.act==='go_callback')a.remove()};
  const quiet=newSup(v),ask=askPart(v,o,lead);
  ${/* A company's own invoice with a real account (./consolePaidElsewhere.ts): what to do about it, never the sandbox's own stop as if something were wrong. */""}
  const all=own?h.reasons.filter((r)=>ownFindings(v).some((f)=>f.code===r.code)):h.reasons;
  ${/* The same words of a bill found twice, on it and in its mail: shown once. Where a person signs over the reasons, each stands. */""}
  const why=h.clear?all:all.filter((r,n)=>!waysQuote(r)||!all.slice(0,n).some((x)=>x.code===r.code&&waysQuote(x)===waysQuote(r)));
  if(own==='check'){const a=el('a','btn primary',ouw('list_b'));a.href='#/suppliers';acts.push(a)}
  ${/* A supplier's own correction: saying no to it lets the old invoice be paid, so an owner decides it on its own card (correctionCard). */""}
  if(w.stop&&!fixes){const b=quiet?sgAside(wyw('stop'),null):btn(wyw('stop'),'danger');b.dataset.act='do_not_pay';acts.push(b);b.onclick=()=>{form.shut();refuse(b)}}
  ${/* Final, so it takes two taps and a reason; no passkey, since it can only stop money. */""}
  function refuse(from){
    const i=el('textarea','field');i.id='ways-why';i.maxLength=300;i.rows=2;i.autocomplete='off';const err=el('div','ho-err');err.setAttribute('role','status');
    const go=btn(wyw('stop_go'),'danger'),back=btn(wyw('back'));back.onclick=()=>{no.hidden=true;from.focus()};
    go.onclick=async()=>{if(i.value.trim().length<3){err.replaceChildren(note(wyw('e_short'),'bad'));i.focus();return}
      go.disabled=i.disabled=true;err.replaceChildren();
      try{await api(at+'/do-not-pay',{method:'POST',body:{reason:i.value.trim()}});hoKeep(wyw('stop_done',{id:v.id}),'ok');await o.moved()}
      catch(e){if(e instanceof Expired)return;go.disabled=i.disabled=false;err.replaceChildren(note(answerLost(e)?how('lost'):e.message,'bad'))}};
    no.replaceChildren(el('h3','',wyw('stop')),el('p','fine',wyw('stop_s')),fld(wyw('stop_f'),i),el('div','acts',[back,go]),err);no.hidden=false;i.focus()}
  ${/* Only a new supplier: the way itself is the payment's card (./awxActUi.ts awxSupplier); saying no is the quiet second under it. */""}
  if(quiet){if(!acts.length)return null;box.className='ways ways-q';box.replaceChildren(...acts,no);return box}
  box.replaceChildren(...[why.length?el('h2','ways-h',[ic('octagon-x'),wyw('h')]):null,
    why.length?el('ul','ways-why',why.map((r)=>el('li','',el('span','',[...wyReason(r,h.clear),...wyCredit(v,r)])))):null,
    el('h2','ways-now',own?oww(own):wyw('now')),lead,call,w.go==='fix'?null:ask,
    waysFixed(h)?waysSee():null,
    acts.length?el('div','acts',acts):null,form.box,no,w.go==='fix'?ask:null].filter(Boolean));
  return box}
${/** Under the reason that a credit note names this bill: what a person did with that note since, and who ends the wait. Nothing for any other. Pure but for the elements. */""}
const wyCredit=(v,r)=>r.code==='credited_by_note'?(v.credited_by||[]).filter((c)=>c.id===r.of).map((c)=>el('p','fine',wyw('cr_'+c.is,{id:c.id,day:nb(day(c.at))}))):[];
${/** The words a check quotes from a bill or its mail; '' when it quotes nothing. Pure. */""}
const waysQuote=(r)=>(/"([^"]{12,})"/.exec(String(r.detail||''))||[])[1]||'';
${/** On a phone the document is under the card: one tap to it. */""}
function waysSee(){const b=btn(wyw('see'),'','file-text');b.classList.add('ways-see');b.onclick=()=>{const d=$('#as-received');if(d){d.tabIndex=-1;d.scrollIntoView({block:'start'});d.focus({preventScroll:true})}};return b}
${/**
 * One reason in words, and the engine's own recorded text under it wherever the words are not that text: it is what is
 * signed. What a person changed is a line for each field, read out of that very text and out of nothing else: then the
 * text is folded, one tap away. Where the lines are not the whole of it, it is open. Where nobody can carry on (signs is
 * false) nothing of it is signed: then it is only what the check wrote down, folded. now: this is the list that is signed (./consoleHolds.ts),
 * where recorded words are never folded under plainer ones.
 */""}
const wyReason=(r,signs,now)=>{const p=wyPlain(r);if(p)return [p,wyExact(r.detail,!!now,signs)];const x=r.code==='corrected'?fxSigned(r.detail):null,s=x?t(x.typed?'finding.corrected_typed':'finding.corrected_head'):finding(r);
  return s===r.detail?[cap(s)]:[cap(s)+(x?'.':''),x?fxList(x.fields):null,wyExact(r.detail,!!signs&&!x,signs)].filter(Boolean)};
${/** Findings nobody could follow (29 Dec 2026), in plain words that say no more than the record, with what is on record one tap under them; '' for any other. How many lines were not understood is said too. Pure. */""}
const wyPlain=(r)=>{const d=String(r&&r.detail||''),c=r&&r.code,n=/, and (\d+) more lines? Purser's checks cannot read: /.exec(d);return c==='sender_unverified'?wyw('p_mail'):c==='hidden_text'?wyw('p_hid'):c==='text_not_read'&&/none of the lines an invoice writes about itself/.test(d)?wyw(n?'p_lines':'p_line',n&&{n:+n[1]+1}):''};
const wyExact=(text,open,signs)=>{const d=el('details','ways-rec',[el('summary','',wyw(signs?'recorded':'noted')),el('p','',text)]);d.open=open;return d};
` + ASK_JS;

export const WAYS_CSS = `
.ways { margin: 0 0 20px; } .ways h2 { margin: 0 0 6px; } .ways-h { display: flex; align-items: center; gap: 9px; } .ways-h .ic, .ways-h svg { display: block; width: 20px; height: 20px; } .ways-why + .ways-now { margin-top: 22px; } .ways .bill-call { margin: 0; } .ways .bill-call > p:first-child { margin-top: 0; font-size: 17px; line-height: 1.5; } .signed-in #view .ways p.lead { margin: 0; max-width: 72ch; } .ways > .acts { margin-top: 16px; }
.ways-why { list-style: none; margin: 10px 0 0; padding: 0; } .ways-why li { display: flex; gap: 10px; padding: 9px 0; border-top: 1px solid var(--border); overflow-wrap: anywhere; } .ways-why li:first-child { border-top: 0; } .ways-why .ic { flex: none; margin-top: 2px; } .ways-why li > span:last-child { min-width: 0; }
.ways .fx-was { margin: 6px 0; } .ways .fx-was li { display: block; padding: 7px 0; } .ways .fx-was li:first-child { border-top: 0; } .ways .fx-was li:last-child { border-bottom: 0; } .ways .fx-was .sub { display: block; }
#as-received { scroll-margin-top: 76px; } .ways > .ways-see { margin-top: 14px; width: 100%; min-height: 44px; } @media (min-width: 981px) { .ways > .ways-see { display: none; } }
.findings li > div { min-width: 0; } .ways-rec { margin-top: 3px; color: var(--muted); font-size: 13px; } .ways-rec summary { cursor: pointer; padding: 6px 0; width: max-content; max-width: 100%; list-style: none; display: inline-flex; align-items: center; gap: 8px; } .ways-rec summary::-webkit-details-marker { display: none; } .ways-rec summary::before { content: ""; flex: none; width: 6px; height: 6px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(-45deg); } .ways-rec[open] summary::before { transform: rotate(45deg); } .signed-in #view .ways .ways-rec p { margin: 2px 0 6px; font-size: 13px; }
@media (max-width: 760px) { .ways .acts .btn { width: 100%; min-height: 44px; } }
` + ASK_CSS;
