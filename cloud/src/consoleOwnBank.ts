// Paying a bill from the company's own bank, in the console (22 Dec 2026; the rail and its state: src/payouts/ownBank.ts).
// Three places: Settings (the company's own account, an owner's), the bill's payment card (choose this way to pay), and,
// once the terms are signed, what became of the file.
//
// - The signature is the payment card's own (cloud/src/console.ts payCard): the same page, key and guard. This file only
//   asks for the payment (POST /v1/engine/invoices/{id}/pay with from own_bank) and shows what the engine says after.
// - A file is never called paid. "Your bank booked it" comes from the engine's reading of the bank's own statement line, and
//   the page then also says that Purser's books do not follow the statement yet.
// - Who signs may download the file; it is labelled a test file, and the page says not to upload it to a real bank.
// - The company's own account goes in once, a test IBAN only, and comes back as its last four digits.

import { scriptJson } from "../../src/lib/scriptJson.js";
import { OWN_BANK_WORDS, UNMATCHED_WORDS } from "../../src/lib/ownBankWords.js";

export const OWN_BANK_PAGE_WORDS = {
  en: {
    pay: "Pay from your own bank", pay_s: "Purser makes a file for your own bank, for the account ending {last4}. You sign it with Face ID, like any payment.", pay_set: "Set your own account first", pay_need: "To pay from your own bank, an owner first sets the company's own account.",
    how: "This payment becomes a test file for your own bank. Purser sends it nowhere, and no Airwallex account is used.", cooling: "Signed. Its file is made when the cancel window ends.",
    yes_file: "Yes, make the file",
    waits: "Approved. Its file is made after your cancel window, at {when}. If it is not what you meant, cancel it here.",
    test: "This is a test file. Purser sends it nowhere. Do not upload it to a real bank during the pilot.", get: "Download the test file", get_who: "Only the person who signs payments can download the file.",
    stmt: "Add your bank statement", stmt_s: "A camt.053 file (XML) from your bank says if the payment was booked. Until then this is not paid.", stmt_busy: "Reading",
    booked: "Your bank says so, on the statement you added. Purser's books do not follow your bank statement yet, so this invoice still counts as open there.", pending: "The bank has the payment but has not booked it. Add the next statement to see it booked. If your bank dropped it, ask them. Purser does not hand this file out again.",
    returned: "Purser will not pay this invoice a second time. Ask your bank or the supplier why it came back.", check: "Ask your bank before you do anything else. Purser changed nothing.",
    clear_h: "What did your bank say about this payment?", clear_paid: "The bank paid it", clear_not_paid: "The bank did not pay it", clear_late: "The bank paid it after all",
    clear_paid_s: "Say what your bank told you. The bill then says your bank paid it, and its file stays closed for good.", clear_not_paid_s: "Say what your bank told you. The same file can then be downloaded again. If your bank still holds this payment, a second upload pays it twice.", clear_not_paid_shut: "Say what your bank told you. Another line on your bank statement still shows this payment, so its file stays closed.",
    given_back: "The old file is never handed out again. Check this bill, then it can be paid with a new signature.", stopped: "This file is not handed out any more: its signature or the supplier's account no longer counts. Ask your bank. When it has nothing of this file, an owner records that here, and the bill can then be paid with a new signature.", clear_nothing: "My bank has nothing of it", clear_nothing_s: "Say what your bank told you. The bill can then be paid with a new signature. If someone still uploads the old file, the bill is paid twice.", 
    unpaid: "Another line on your bank statement still shows this payment, so its file stays closed. Ask your bank what became of it.",
    confirmed: "An owner asked the bank and recorded its answer. The file is closed, so this is not paid twice. Purser's books do not follow your bank yet, so this invoice still counts as open there.",
    reopened: "An owner recorded that the bank did not pay this. Your bank may still hold the first file: upload it again only when your bank said it has nothing of it.",
    throw: "This file was never uploaded", throw_s: "Say why. The file is then thrown away for good, and the invoice can be paid again with a new signature. If the file was uploaded after all, paying again pays twice.", throw_f: "Why it was not uploaded (10 characters or more)", throw_done: "Recorded. The file is thrown away.", thrown_away: "Purser never hands this file out again.", h_thrown: "An owner recorded that the file was never uploaded", h_thrown_s: "It is thrown away and never handed out again.", f_after_thrown_away: "This file was thrown away, and your bank has it after all. The invoice is not paid again. Ask your bank now.",
    line: "{amount}: {what}", line_on: "{amount} on {day}: {what}", h_paid: "An owner recorded that the bank paid this", h_not_paid: "An owner recorded that the bank did not pay this",
    clear_f: "What your bank said (10 characters or more)", clear_done: "Recorded. The line stays on record.", clear_now: "It now reads: {state}.", clear_who: "An owner records what the bank said, with their passkey.",
    f_amount_mismatch: "The amount on the statement is not the amount that was signed.", f_currency_mismatch: "The currency on the statement is not the one that was signed.", f_iban_mismatch: "The statement names another account than the one that was signed.",
    f_duplicate_booking: "The statement shows this payment more than once.", f_return_reversed: "The bank sent the money back and then took that back.", f_conflicting_restatement: "Two statements say different things about this payment.", f_booked_before_file: "The bank dates this before the payment file was made. This payment may already have been made: ask your bank before you upload the file.",
    s_none: "This statement does not mention this payment.", s_maybe: "This statement does not name this payment, but it has a line that may be this bill. It stands above.", s_again: "This statement was added before. Nothing changed.", s_read: "The statement is read.",
    e_not_our_account: "This statement is of another account than your own account in Settings. Nothing was recorded.", e_not_camt053: "This is not a camt.053 bank statement. Nothing was recorded.", e_other: "Purser could not use this statement. Nothing was recorded.", e_big: "This file is larger than 4 MB.",
    home_h: "From your own bank, not paid yet", open: "Open", h_made: "The test file was made, not paid yet", h_made_s: "Purser sends it nowhere.", h_check: "Your bank statement shows something else than was signed",
    set_h: "Your own bank account", set_row: "Account", set_do: "Set it", no: "Cancel", set_none: "Not set", set_s: "The account a bank file is paid from. Purser shows only its last four digits.", set_test: "Test account numbers only, such as BE68 5390 0754 7034 with BIC GKCCBEBB. A real account number is refused.",
    set_name: "Account name", set_iban: "IBAN", set_bic: "BIC", set_next: "Continue", set_back: "Go back", set_sure: "Files for your own bank will be paid from this account", set_save: "Save with Face ID", set_change: "Change", set_ok: "Saved. Every owner is told.", set_owner: "An owner sets this, with their passkey.", set_full: "Fill in all three.", ends: "{name}, account ending {last4}",
    set_waiting1: "One file made from this account waits for a bank statement. If you change the account, a statement of the old one is no longer read.", set_waiting: "{n} files made from this account wait for a bank statement. If you change the account, a statement of the old one is no longer read.",
  },
  nl: {
    pay: "Betaal via je eigen bank", pay_s: "Purser maakt een bestand voor je eigen bank, voor de rekening die eindigt op {last4}. Je tekent met Face ID, net als elke betaling.", pay_set: "Stel eerst je eigen rekening in", pay_need: "Om via je eigen bank te betalen stelt een eigenaar eerst de rekening van het bedrijf in.",
    how: "Deze betaling wordt een testbestand voor je eigen bank. Purser verstuurt het nergens heen, en er is geen Airwallex-rekening nodig.", cooling: "Getekend. Het bestand wordt gemaakt als de annuleertijd voorbij is.",
    yes_file: "Ja, maak het bestand",
    waits: "Goedgekeurd. Het bestand wordt gemaakt na je annuleertijd, om {when}. Bedoelde je iets anders, annuleer het dan hier.",
    test: "Dit is een testbestand. Purser verstuurt het nergens heen. Zet het tijdens de pilot niet bij een echte bank klaar.", get: "Download het testbestand", get_who: "Alleen wie betalingen tekent kan het bestand downloaden.",
    stmt: "Voeg je bankafschrift toe", stmt_s: "Een camt.053-bestand (XML) van je bank zegt of de betaling geboekt is. Tot dan is dit niet betaald.", stmt_busy: "Lezen",
    booked: "Dat zegt je bank, op het afschrift dat je toevoegde. Pursers boeken volgen je bankafschrift nog niet, dus daar staat deze factuur nog open.", pending: "De bank heeft de betaling, maar heeft hem nog niet geboekt. Voeg het volgende afschrift toe om de boeking te zien. Heeft je bank hem laten vallen, vraag het ze. Purser geeft dit bestand niet opnieuw.",
    returned: "Purser betaalt deze factuur niet nog een keer. Vraag je bank of de leverancier waarom het terugkwam.", check: "Vraag het je bank voordat je iets anders doet. Purser heeft niets veranderd.",
    clear_h: "Wat zei je bank over deze betaling?", clear_paid: "De bank heeft hem betaald", clear_not_paid: "De bank heeft hem niet betaald", clear_late: "De bank heeft hem toch betaald",
    clear_paid_s: "Schrijf wat je bank zei. De factuur zegt dan dat je bank hem betaalde, en het bestand blijft voorgoed dicht.", clear_not_paid_s: "Schrijf wat je bank zei. Hetzelfde bestand kan dan opnieuw gedownload worden. Heeft je bank deze betaling nog liggen, dan betaalt een tweede upload hem dubbel.", clear_not_paid_shut: "Schrijf wat je bank zei. Een andere regel op je bankafschrift toont deze betaling nog, dus het bestand blijft dicht.",
    given_back: "Het oude bestand wordt nooit meer gegeven. Kijk deze factuur na, dan kan hij met een nieuwe handtekening betaald worden.", stopped: "Dit bestand wordt niet meer gegeven: de handtekening of de rekening van de leverancier telt niet meer. Vraag het je bank. Heeft die niets van dit bestand, dan legt een eigenaar dat hier vast, en dan kan de factuur met een nieuwe handtekening betaald worden.", clear_nothing: "Mijn bank heeft er niets van", clear_nothing_s: "Schrijf wat je bank zei. De factuur kan dan met een nieuwe handtekening betaald worden. Uploadt iemand het oude bestand nog, dan wordt de factuur dubbel betaald.", 
    unpaid: "Een andere regel op je bankafschrift toont deze betaling nog, dus het bestand blijft dicht. Vraag je bank wat ermee gebeurd is.",
    confirmed: "Een eigenaar vroeg het de bank en legde het antwoord vast. Het bestand is dicht, zodat dit niet twee keer betaald wordt. Pursers boeken volgen je bank nog niet, dus daar staat deze factuur nog open.",
    reopened: "Een eigenaar legde vast dat de bank dit niet betaalde. Je bank kan het eerste bestand nog hebben liggen: upload het alleen opnieuw als je bank zei dat er niets van bekend is.",
    throw: "Dit bestand is nooit geüpload", throw_s: "Schrijf waarom. Het bestand is dan voorgoed weggegooid, en de factuur kan met een nieuwe handtekening opnieuw betaald worden. Is het toch geüpload, dan betaal je dubbel.", throw_f: "Waarom het niet geüpload is (10 tekens of meer)", throw_done: "Vastgelegd. Het bestand is weggegooid.", thrown_away: "Purser geeft dit bestand nooit meer.", h_thrown: "Een eigenaar legde vast dat het bestand nooit geüpload is", h_thrown_s: "Het is weggegooid en wordt nooit meer gegeven.", f_after_thrown_away: "Dit bestand was weggegooid, en je bank heeft het toch. De factuur wordt niet opnieuw betaald. Vraag het nu je bank.",
    line: "{amount}: {what}", line_on: "{amount} op {day}: {what}", h_paid: "Een eigenaar legde vast dat de bank dit betaalde", h_not_paid: "Een eigenaar legde vast dat de bank dit niet betaalde",
    clear_f: "Wat je bank zei (10 tekens of meer)", clear_done: "Vastgelegd. De regel blijft bewaard.", clear_now: "Er staat nu: {state}.", clear_who: "Een eigenaar legt vast wat de bank zei, met zijn passkey.",
    f_amount_mismatch: "Het bedrag op het afschrift is niet het bedrag dat getekend is.", f_currency_mismatch: "De valuta op het afschrift is niet de valuta die getekend is.", f_iban_mismatch: "Het afschrift noemt een andere rekening dan de rekening die getekend is.",
    f_duplicate_booking: "Het afschrift toont deze betaling meer dan een keer.", f_return_reversed: "De bank stuurde het geld terug en draaide dat weer terug.", f_conflicting_restatement: "Twee afschriften zeggen iets anders over deze betaling.", f_booked_before_file: "De bank dateert dit van voordat het betaalbestand gemaakt was. Deze betaling is misschien al gedaan: vraag het je bank voordat je het bestand uploadt.",
    s_none: "Dit afschrift noemt deze betaling niet.", s_maybe: "Dit afschrift noemt deze betaling niet, maar heeft een regel die deze rekening kan zijn. Die staat hierboven.", s_again: "Dit afschrift is al eerder toegevoegd. Er is niets veranderd.", s_read: "Het afschrift is gelezen.",
    e_not_our_account: "Dit afschrift is van een andere rekening dan je eigen rekening in Instellingen. Er is niets vastgelegd.", e_not_camt053: "Dit is geen camt.053-bankafschrift. Er is niets vastgelegd.", e_other: "Purser kan dit afschrift niet gebruiken. Er is niets vastgelegd.", e_big: "Dit bestand is groter dan 4 MB.",
    home_h: "Via je eigen bank, nog niet betaald", open: "Open", h_made: "Het testbestand is gemaakt, nog niet betaald", h_made_s: "Purser verstuurt het nergens heen.", h_check: "Je bankafschrift toont iets anders dan er getekend is",
    set_h: "Je eigen bankrekening", set_row: "Rekening", set_do: "Stel in", no: "Annuleren", set_none: "Niet ingesteld", set_s: "De rekening waar een bankbestand van betaalt. Purser toont alleen de laatste vier cijfers.", set_test: "Alleen testrekeningen, zoals BE68 5390 0754 7034 met BIC GKCCBEBB. Een echt rekeningnummer wordt geweigerd.",
    set_name: "Naam van de rekening", set_iban: "IBAN", set_bic: "BIC", set_next: "Verder", set_back: "Terug", set_sure: "Bestanden voor je eigen bank betalen van deze rekening", set_save: "Bewaar met Face ID", set_change: "Wijzig", set_ok: "Bewaard. Elke eigenaar krijgt bericht.", set_owner: "Een eigenaar stelt dit in, met zijn passkey.", set_full: "Vul alle drie in.", ends: "{name}, rekening eindigt op {last4}",
    set_waiting1: "Een bestand van deze rekening wacht op een bankafschrift. Wijzig je de rekening, dan wordt een afschrift van de oude niet meer gelezen.", set_waiting: "{n} bestanden van deze rekening wachten op een bankafschrift. Wijzig je de rekening, dan wordt een afschrift van de oude niet meer gelezen.",
  },
} as const;


export const OWN_BANK_JS = String.raw`
${/* --- Paying from the company's own bank (cloud/src/consoleOwnBank.ts) ---------------------------------------------------- */""}
const OB_W=` + scriptJson(OWN_BANK_PAGE_WORDS) + String.raw`,OB_S=` + scriptJson(OWN_BANK_WORDS) + String.raw`,OB_U=` + scriptJson(UNMATCHED_WORDS) + String.raw`;
const obw=(k,v)=>{let s=OB_W[NL?'nl':'en'][k]??OB_W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const OB_KIND='bank_file_payment';
${/** Where a file stands, in the engine's one sentence for it (src/lib/ownBankWords.ts). Never "paid". Pure. */ ""}
const obState=(o)=>{const W=OB_S[NL?'nl':'en'];return o.on&&(o.state==='booked'||o.state==='returned')?W[o.state+'_on'].split('{day}').join(nb(day(o.on))):W[o.state]||W.filed};
const OB_IC={filed:'file-text',pending:'clock',booked:'landmark',confirmed:'landmark',returned:'triangle-alert',check:'triangle-alert',unpaid:'triangle-alert',thrown_away:'triangle-alert',given_back:'file-text'};
const obFlag=(f)=>obw(OB_W.en['f_'+f]?'f_'+f:'h_check');
${/** One flagged line, as an owner signs for it: its amount, its day and what is wrong with it. */ ""}
const obLine=(l)=>obw(l.on?'line_on':'line',{amount:ma(l.currency,l.amount),day:l.on?nb(day(l.on)):'',what:obFlag(l.flag)});
${/** The bank has it, by its own line or by an owner's record of what it said: nothing about it is still open to pay. */ ""}
const obDone=(o)=>!!o&&(o.state==='booked'||o.state==='confirmed');
${/** What stands under that sentence: what it means for the person. [[text, warn]]. Pure. */ ""}
function obSays(o){
  if(o.state==='check')return [...(o.lines&&o.lines.length>1?o.lines.map((l)=>[obLine(l),true]):[[obFlag(o.flag),true]]),[obw('check')]];
  if(o.state==='filed'&&o.stopped)return [[obw('stopped'),true]];
  if(o.state==='filed')return [...(o.reopened?[[obw('reopened'),true]]:[]),[obw('test')],[obw('stmt_s')]];
  return [[obw(o.state),o.state==='returned'||o.state==='unpaid']]}
${/** The bank's lines without Purser's reference that this bill may be of (src/payouts/unmatchedLines.ts): they tell, and
 *  change nothing. The box is there while empty, so a statement added on this page fills it. Pure but for its nodes. */ ""}
function obStrays(){const box=el('div','ob-strays');box.id='unmatched-lines';const W=OB_U[NL?'nl':'en'];
  box.fill=(ls)=>{ls=ls||[];box.replaceChildren(...ls.map((l)=>el('p','ob-state',[ic('triangle-alert'),el('b','',(l.on?W.line_on.split('{day}').join(nb(day(l.on))):W.line).split('{amount}').join(nb(cur(l.currency)+gap(l.currency)+amount(l.amount))))])),...(ls.length?[el('p','m',ls[0].file?W.why_file:W.why)]:[]));return box};
  return box}
${/** The line under the terms of such a payment, where the others name their bank. */ ""}
const obHow=()=>{const p=el('p','fine',obw('how'));p.id='pay-bank';return p};
${/** The other way to pay a bill that is ready: only where the engine could (euro), and asked for by who files payments. */ ""}
function obOffer(i,act,go){
  const box=el('div','ob-offer');box.id='own-bank-pay';${/* A practice invoice, or the practice copy of one's own, is paid with test money: no bank account is asked for beside it. */""}if(String(i.currency)!=='EUR'||i.practice||i.practice_copy)return null;
  engineCall('/v1/engine/own-account',{bg:true}).then((r)=>{const a=r.account||{};
    if(!a.set){const l=el('a','',obw('pay_set'));l.href='#/settings?at=own-bank';box.replaceChildren(el('p','fine',obw('pay_need')),l);return}
    const b=btn(obw('pay'),'','landmark');b.dataset.act='own_bank';act(b,go);box.replaceChildren(b,el('p','fine',obw('pay_s',{last4:a.iban_last4||''})))},()=>undefined);
  return box}
${/** What became of the file: its state, the file itself for who signs, and the statement that says it was booked.
 *  o: the payment card's (inv, approve, write, moved()); p: the proposal; read(): the engine's own_bank for this bill. */ ""}
function obFile(o,p){
  const id=o.inv.id,box=el('div','ob-file');box.id='own-bank-file';const said=el('div','');said.setAttribute('role','status');
  const fresh=async()=>((await engineCall('/v1/engine/invoices')).items||[]).find((y)=>y.id===id)||null,read=async()=>((await fresh())||{}).own_bank||null;
  function draw(s){
    box.dataset.state=s.state;const kids=[el('p','ob-state',[ic(OB_IC[s.state]||'file-text'),el('b','',obState(s))]),...obSays(s).map(([w,bad])=>el('p',bad?'ob-warn':'m',w))];
    ${/* Once any line of a statement is there, pending too, the bank has it: nothing invites a second upload. */""}
    const ready=s.state==='filed'&&!s.stopped;
    if(ready&&o.approve){const g=btn(obw('get'),'','download');g.dataset.act='file';g.onclick=async()=>{g.disabled=true;said.replaceChildren();
        try{const f=(await engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id)+'/bank-file')).bank_file;saveFile(new Blob([f.xml],{type:'application/xml'}),'TEST-'+String(f.msg_id).replace(/[^\w-]+/g,'_')+'.xml')}
        catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{g.disabled=false}};
      kids.push(el('div','acts',[g]))}
    else if(ready)kids.push(el('p','fine',obw('get_who')));
    ${/* A wrong "did not pay" can still be put right, never the other way round. */""}
    const late=!!s.reopened||s.state==='unpaid',asks=s.state==='check'?s.lines&&!s.lines.length?[]:['paid','not_paid']:s.stopped?[...(late&&o.owner?['paid']:[]),'not_paid']:late&&o.owner?['paid']:[];
    if(asks.length){if(o.owner){const form=holdForm(),answers=asks.map((said_)=>{const gone=!!s.stopped&&said_==='not_paid',name=obw(gone?'clear_nothing':late?'clear_late':'clear_'+said_),b=btn(name);b.dataset.act='clear_check';b.dataset.answer=said_;
        b.onclick=()=>form.open(b,{kind:'clear_check',action:'clear_check',target:p.id,other:said_,path:'/v1/engine/proposals/'+encodeURIComponent(p.id)+'/own-bank-check',body:(reason)=>({answer:said_,reason}),read:async()=>obState(await read()||{state:'filed'}),
          title:name,words:obw(gone?'clear_nothing_s':'clear_'+said_+(said_==='not_paid'&&!s.reopens?'_shut':'_s')),label:obw('clear_f'),min:10,list:obLine,now:(x)=>obw('clear_now',{state:x}),done:()=>({text:obw('clear_done'),tone:'ok'}),moved:async()=>{const now=await read();if(now){draw(now);said.replaceChildren(note(obw('clear_done'),'ok'))}await engineCall('/v1/engine/sync',{method:'POST'}).catch((e)=>{if(e instanceof Expired)throw e});await o.moved()}});return b});
        kids.push(...(late?[]:[el('p','ob-ask',obw('clear_h'))]),el('div','acts',answers),form.box)}
      else kids.push(el('p','fine',obw('clear_who')))}
    ${/* Never uploaded: an owner's, over exactly this file. The bill then leaves this file, so the page is read again. */""}
    if(s.throw_sha256&&o.owner){const form=holdForm(),b=btn(obw('throw'));b.dataset.act='throw_file';
      b.onclick=()=>form.open(b,{kind:'throw_file',action:'throw_file',target:p.id,other:s.throw_sha256,path:'/v1/engine/proposals/'+encodeURIComponent(p.id)+'/file-thrown-away',body:(reason)=>({xml_sha256:s.throw_sha256,reason}),read:async()=>obState(await read()||{state:'thrown_away'}),
        title:obw('throw'),words:obw('throw_s'),label:obw('throw_f'),min:10,now:(x)=>obw('clear_now',{state:x}),done:()=>({text:obw('throw_done'),tone:'ok'}),moved:async()=>{await engineCall('/v1/engine/sync',{method:'POST'}).catch((e)=>{if(e instanceof Expired)throw e});await o.moved()}});
      kids.push(el('div','acts',[b]),form.box)}
    if(o.approve||o.write){
      const f=el('input','');f.type='file';f.accept='.xml,application/xml,text/xml';f.hidden=true;f.tabIndex=-1;f.setAttribute('aria-hidden','true');
      const b=btn(obw('stmt'),'','file-check');b.dataset.act='statement';b.onclick=()=>f.click();
      f.onchange=async()=>{const x=(f.files||[])[0];f.value='';if(!x)return;said.replaceChildren();if(x.size>4*1024*1024){said.replaceChildren(note(obw('e_big'),'bad'));return}
        const kept=[...b.childNodes];b.disabled=true;b.textContent=obw('stmt_busy');
        try{const r=(await engineCall('/v1/engine/bank-statements',{method:'POST',xml:await x.text()})).statement;
          const x1=await fresh(),now=x1&&x1.own_bank,maybe=!!x1&&(x1.unmatched_lines||[]).length>0;if(now)draw(now);if(o.strays)o.strays.fill(x1&&x1.unmatched_lines);
          said.replaceChildren(note(obw(r.again?'s_again':(r.lines||[]).some((l)=>l.proposal_id===p.id)?'s_read':maybe?'s_maybe':'s_none'),r.again?'info':'ok'));
          ${/* The console's list reads the cloud's copy: an owner's page has the engine feed it, a CFO's import did; then the page's head follows. */""}
          if((ME&&ME.scopes||[]).includes('admin'))await engineCall('/v1/engine/sync',{method:'POST'}).catch((e)=>{if(e instanceof Expired)throw e});await o.moved()}
        catch(e){if(!(e instanceof Expired)){const c=/^([a-z0-9_]+): /.exec(e.message||'');said.replaceChildren(note(obw(c&&OB_W.en['e_'+c[1]]?'e_'+c[1]:'e_other'),'bad'),...(c&&!OB_W.en['e_'+c[1]]?[el('p','fine',e.message.slice(c[0].length))]:[]))}}
        finally{if(b.isConnected){b.disabled=false;b.replaceChildren(...kept)}}};
      kids.push(el('div','acts',[b,f]))}
    box.replaceChildren(...kids,said)}
  if(o.inv.own_bank)draw(o.inv.own_bank);else read().then((s)=>{if(s)draw(s)},(e)=>{if(!(e instanceof Expired))box.replaceChildren(note(e.message,'bad'))});
  return box}
${/** Settings: the company's own account. An owner sets it in two steps: the three values, then the passkey over exactly
 *  those (holdAct, ./consoleHolds.ts), so nobody can swap one in between. Everyone else reads its last four digits. */ ""}
async function ownAccountCard(m){
  if(!CFG.engine||m.demo)return null;
  let a;try{a=(await api('/v1/engine/own-account')).account}catch(e){if(e instanceof Expired)throw e;return null}
  const card=el('div','card panel set-card');card.id='own-bank';const said=el('div','');said.setAttribute('role','status');let act=null;
  const mine=m.kind==='session'&&m.scopes.includes('admin');
  function draw(open){
    const now=el('span','set-val',a.set?obw('ends',{name:a.name,last4:a.iban_last4}):obw('set_none'));
    const ch=mine&&!open?btn(obw(a.set?'set_change':'set_do'),'sm'):null;if(ch){ch.id='own-bank-change';ch.onclick=()=>{said.replaceChildren();draw(true);card.querySelector('input').focus()}}
    const kids=[settingsRow(obw('set_row'),obw('set_s'),[now,ch])];
    if(!mine&&!a.set)kids.push(el('p','fine',obw('set_owner')));
    if(open){
      const inp=(max,v)=>{const i=el('input','field');i.maxLength=max;i.autocomplete='off';i.spellcheck=false;i.value=v||'';return i};
      const name=inp(70,a.name||m.tenant.name),iban=inp(42),bic=inp(11,a.bic);iban.id='own-iban';bic.id='own-bic';name.id='own-name';iban.classList.add('mono');bic.classList.add('mono');
      const save=btn(obw('set_next'),'primary'),no=btn(obw('no'),'');save.id='own-next';no.onclick=()=>{said.replaceChildren();draw(false)};if(typeof open==='object'){name.value=open.name;iban.value=open.iban;bic.value=open.bic}
      save.onclick=async()=>{const body={name:name.value.trim(),iban:iban.value.trim(),bic:bic.value.trim()};if(!body.name||!body.iban||!body.bic){said.replaceChildren(note(obw('set_full'),'bad'));return}
        save.disabled=true;said.replaceChildren();
        const flat=(v)=>v.replace(/\s+/g,'').toUpperCase(),mineNow=act=holdAct({action:'own_account',target:'own-account',path:'/v1/engine/own-account',body:()=>body,live:()=>card.isConnected&&act===mineNow,read:async()=>JSON.stringify((await api('/v1/engine/own-account',{bg:true})).account)});
        try{if(await mineNow.ask([body.name,flat(body.iban),flat(body.bic)].join('\n')))sure(body,mineNow)}
        catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}finally{save.disabled=false}};
      kids.push(...[a.waiting?note(obw(a.waiting===1?'set_waiting1':'set_waiting',{n:a.waiting}),'warn'):null,el('p','m',obw('set_test')),el('div','form2',[fld(obw('set_name'),name),fld(obw('set_iban'),iban),fld(obw('set_bic'),bic)]),el('div','acts',[save,no])].filter(Boolean))}
    card.replaceChildren(...kids,said)}
  ${/** The second step: the account in full, once, as typed here, and the passkey over it. */ ""}
  function sure(body,mineNow){
    const go=btn(obw('set_save'),'sign','scan-face'),no=btn(obw('set_back'),''),hd=el('h3','',obw('set_sure'));go.id='own-save';hd.tabIndex=-1;
    no.onclick=()=>{if(mineNow.sent())return;mineNow.drop();said.replaceChildren();draw(body)};
    go.onclick=async()=>{go.disabled=true;said.replaceChildren();let r;
      try{r=await mineNow.confirm()}catch(e){if(!(e instanceof Expired)&&act===mineNow){draw(body);said.replaceChildren(note(e.message,'bad'))}return}
      if(act!==mineNow||r.stopped==='replaced')return;
      if(r.stopped){go.disabled=false;said.replaceChildren(note(how('cancelled')));return}
      if(r.refused){draw(body);said.replaceChildren(note(r.error.message,'bad'));return}
      if(r.lost){if(r.now)a=JSON.parse(r.now);draw(false);said.replaceChildren(note(how('lost')+(r.now?'':' '+how('lost_unread')),'warn'));return}
      a=r.done.account;draw(false);said.replaceChildren(note(obw('set_ok'),'ok'))};
    const dl=el('dl','ob-sure',[['set_name',body.name],['set_iban',body.iban],['set_bic',body.bic]].flatMap(([k,v])=>[el('dt','',obw(k)),el('dd',k==='set_name'?'':'mono',v)]));
    card.replaceChildren(hd,dl,el('div','acts',[go,no]),said);hd.focus()}
  draw(false);return card}
`;

export const OWN_BANK_CSS = `
.ob-offer { margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--border); } .ob-offer:empty { display: none; } .ob-offer p { margin: 8px 0 0; } .ob-offer p:first-child { margin: 0 0 6px; }
.ob-file { margin: 4px 0 18px; padding: 0 0 18px; border-bottom: 1px solid var(--border); } .ob-file:empty { display: none; } .ob-file p { margin: 0 0 8px; max-width: 64ch; } .ob-file .acts { margin: 12px 0 0; }
.ob-state { display: flex; gap: 10px; align-items: flex-start; } .ob-state .ic { flex: none; margin-top: 3px; } .ob-state b { font-weight: 650; font-size: 17px; }
.ob-warn, .ob-ask { font-weight: 600; } .ob-file .ob-ask { margin-top: 14px; }
.ob-strays { margin: 0 0 16px; padding: 14px 16px 6px; border: 1px solid var(--border); border-radius: 11px; } .ob-strays:is(:empty, [hidden]) { display: none; } .ob-strays p { margin: 0 0 8px; max-width: 64ch; }
.ob-sure { display: grid; grid-template-columns: max-content 1fr; gap: 8px 20px; margin: 12px 0 0; } .ob-sure dt { color: var(--muted); } .ob-sure dd { margin: 0; overflow-wrap: anywhere; }
:is(.ob-file, #own-bank) > [role=status]:not(:empty) { margin-top: 12px; } .signed-in #view #own-bank > h3:first-child { border-top: 0; padding-top: 0; margin-top: 16px; } #own-bank .form2 { margin-top: 14px; } #own-bank .acts { margin-top: 14px; }
@media (max-width: 760px) { .ob-offer .btn, .ob-file .acts .btn { width: 100%; min-height: 44px; } }
`;
