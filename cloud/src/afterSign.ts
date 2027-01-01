// What the approval page (./approveView.ts) says after a signature, in its own words. An approval and its payment are
// two things: the engine stores the signature first and pays after it, so "approved" beside a bank that refused, or whose
// answer never came, is not "paid". The page says where the payment stands before it says that you signed, and never
// says more than was read:
//   - settled.error alone never means "not paid": it also holds a fault from after the money moved (the booking, the
//     archive: src/engine/host.ts pay). The payment's own row decides (transfer_status), then the proposal, read again.
//   - "not sent" is said only of what is over: nothing was written for the bank, and the engine will not run it by itself.
//     An approved payment that nothing holds is not that. Its run may be under way now (it waits for a notary or a
//     balance, before it is marked as begun), or a restart begins it minutes later (cloud/src/engine/object.ts resumeIfDue).
//   - no sentence here sends the reader to another way to pay. Where another payment may exist, it says not to.
// AFTER_SIGN_JS is plain script: the page carries it and test/approve-after-sign.test.ts runs the same text.
// The words are here, not in src/ui/i18n.ts, because only this page says them.

export const AFTER_WORDS = {
  en: {
    paid: "This payment is paid.",
    sent: "This payment went to the bank. Purser Cloud shows when the bank has finished it.",
    batch_sent: "Every payment in this batch went to the bank. Purser Cloud shows when the bank has finished them.",
    executing: "Purser is paying this now. Open this page again in a moment to see how it ended.",
    refused: "The bank did not make this payment: it was refused, cancelled or sent back.",
    held_here: "Purser stopped this payment before it asked the bank, and closed it. The bank never got it. Open it in Purser Cloud to see what you can do.",
    not_sent: "This payment was not sent to the bank. Open it in Purser Cloud to see why and what you can do.",
    stopped: "Purser did not send this payment, and does not try again by itself. Your approval still stands, so do not pay it another way. Open it in Purser Cloud to try again or to cancel it.",
    starting: "This is approved. Purser has not begun to pay it yet, and may still do so by itself, so do not pay it another way. Open this page again in a moment.",
    unchecked: "Purser could not check whether this is paid already, so it sent nothing. It may be paid, so do not pay it another way. Open it in Purser Cloud to try again in a few minutes.",
    other_paid: "Purser did not send this one: another payment of the same bill was made, is on its way, or could not be ruled out. Do not pay it another way. Open it in Purser Cloud.",
    tamper: "Purser stopped this payment. What it kept is not what was approved, or the approval behind it is missing. Pay and sign nothing for this bill, and contact Purser first.",
    unclear: "Purser cannot say yet whether this is paid. It may be paid, so do not pay it another way. Open this page again in a moment.",
    batch_unclear: "Not every payment in this batch went through. Some may be paid, so do not pay them another way. Open the batch in Purser Cloud to see each one.",
    approved: "This is approved and not paid yet. Purser may still pay it, so do not pay it another way.",
    file: "The bank file is ready in Purser Cloud. Nothing is paid until you send the file at your own bank.",
    done: "Purser has carried this out.",
    not_done: "This is approved, but not carried out yet. Open it in Purser Cloud to see why.",
    other_unclear: "Purser cannot say yet whether this was carried out. Open this page again in a moment.",
    expired: "This request has expired. It can no longer be signed.",
    rejected: "This request was rejected. It can no longer be signed.",
    replaced: "Another request took the place of this one. It can no longer be signed.",
    anew: "This request is closed. Paying it takes a new request and a new signature.",
    reason: "Purser's reason: {why}",
    later: "The step after it did not finish, such as the booking. That changes nothing about the payment itself. What went wrong: {why}",
    later_other: "The step after it did not finish. What went wrong: {why}",
    signed: "You signed this, {when}.",
    stays: "Your approval stays. It counts once.",
    step: "Purser asks for one more Face ID, to check that it is you. This one signs no payment.",
    step_stopped: "The extra check was stopped, so your approval was not sent. Press the button again: Purser then asks only for that check.",
    login: "Log in to Purser Cloud. This approval then opens again by itself.",
    ended: "Your session has ended. Log in again: this approval then opens by itself and shows where it stands.",
    login_go: "Log in",
  },
  nl: {
    paid: "Deze betaling is betaald.",
    sent: "Deze betaling is naar de bank gestuurd. In Purser Cloud zie je wanneer de bank klaar is.",
    batch_sent: "Elke betaling in deze batch is naar de bank gestuurd. In Purser Cloud zie je wanneer de bank klaar is.",
    executing: "Purser betaalt dit nu. Open deze pagina zo opnieuw om te zien hoe het afliep.",
    refused: "De bank heeft deze betaling niet uitgevoerd: ze is geweigerd, geannuleerd of teruggestuurd.",
    held_here: "Purser heeft deze betaling gestopt voordat de bank iets kreeg, en heeft haar gesloten. Open haar in Purser Cloud om te zien wat je kunt doen.",
    not_sent: "Deze betaling is niet naar de bank gestuurd. Open haar in Purser Cloud om te zien waarom en wat je kunt doen.",
    stopped: "Purser heeft deze betaling niet verstuurd en probeert het niet vanzelf opnieuw. Je goedkeuring geldt nog, dus betaal niet op een andere manier. Open haar in Purser Cloud om het opnieuw te proberen of om te annuleren.",
    starting: "Dit is goedgekeurd. Purser is nog niet begonnen met betalen en kan dat nog vanzelf doen, dus betaal het niet op een andere manier. Open deze pagina zo opnieuw.",
    unchecked: "Purser kon niet nagaan of dit al betaald is en heeft daarom niets verstuurd. Het kan betaald zijn, dus betaal het niet op een andere manier. Open het in Purser Cloud om het over een paar minuten opnieuw te proberen.",
    other_paid: "Purser heeft deze niet verstuurd: dezelfde rekening is al betaald, een betaling ervan is onderweg, of dat was niet uit te sluiten. Betaal haar niet op een andere manier. Open haar in Purser Cloud.",
    tamper: "Purser heeft deze betaling gestopt. Wat bewaard is, is niet wat is goedgekeurd, of de goedkeuring erachter ontbreekt. Betaal en teken niets voor deze rekening en neem eerst contact op met Purser.",
    unclear: "Purser weet nog niet of dit betaald is. Het kan betaald zijn, dus betaal het niet op een andere manier. Open deze pagina zo opnieuw.",
    batch_unclear: "Niet elke betaling in deze batch is gelukt. Sommige kunnen betaald zijn, dus betaal ze niet op een andere manier. Open de batch in Purser Cloud om ze stuk voor stuk te zien.",
    approved: "Dit is goedgekeurd en nog niet betaald. Purser kan het nog betalen, dus betaal het niet op een andere manier.",
    file: "Het bankbestand staat klaar in Purser Cloud. Er is pas betaald als je het bij je eigen bank verstuurt.",
    done: "Purser heeft dit uitgevoerd.",
    not_done: "Dit is goedgekeurd, maar nog niet uitgevoerd. Open het in Purser Cloud om te zien waarom.",
    other_unclear: "Purser weet nog niet of dit is uitgevoerd. Open deze pagina zo opnieuw.",
    expired: "Dit verzoek is verlopen. Je kunt het niet meer tekenen.",
    rejected: "Dit verzoek is afgewezen. Je kunt het niet meer tekenen.",
    replaced: "Een ander verzoek kwam in de plaats van dit verzoek. Je kunt dit niet meer tekenen.",
    anew: "Dit verzoek is gesloten. Betalen kan alleen met een nieuw verzoek en een nieuwe handtekening.",
    reason: "De reden van Purser: {why}",
    later: "De stap erna is niet afgerond, zoals het boeken. Aan de betaling zelf verandert dat niets. Wat er misging: {why}",
    later_other: "De stap erna is niet afgerond. Wat er misging: {why}",
    signed: "Je hebt dit getekend, {when}.",
    stays: "Je goedkeuring blijft staan. Ze telt één keer.",
    step: "Purser vraagt nog één keer om Face ID, om te controleren dat jij het bent. Daarmee teken je geen betaling.",
    step_stopped: "De extra controle is gestopt, dus je goedkeuring is niet verstuurd. Druk nog eens op de knop: Purser vraagt dan alleen die controle.",
    login: "Log in bij Purser Cloud. Daarna opent deze goedkeuring vanzelf weer.",
    ended: "Je sessie is afgelopen. Log opnieuw in: deze goedkeuring opent dan vanzelf en laat zien hoe het ervoor staat.",
    login_go: "Log in",
  },
} as const;

/** The reasons of the engine that ask a person to do something at the bank (src/payouts/openBatches.ts listedWords, notedWords, goneWords, batchUnreadWords), in Dutch here and in the portal (./consoleNl.ts). test/approve-after-sign.test.ts holds them together. */
const THEN = "Look up that batch there\\. Did it pay this bill\\? Close the bill as paid another way\\. Was it cancelled\\? Pay the bill again\\. Both once this payment is cancelled or over\\.", THEN_NL = "Zoek die batch daar op. Is deze factuur daar betaald? Sluit hem als anders betaald. Is de batch geannuleerd? Betaal de factuur opnieuw. Beide pas als deze betaling geannuleerd of voorbij is.";
export const IN_BATCH_NL: readonly (readonly [string, string])[] = [
  [`this bill is in batch (\\S+) at Airwallex, which is not in these records, and may be paid there\\. ${THEN}`, `deze factuur zit in batch $1 bij Airwallex, die hier niet bekend is, en kan daar betaald worden. ${THEN_NL}`],
  [`this bill may have been paid in batch (\\S+) at Airwallex, which is not in these records\\. ${THEN}`, `deze factuur is misschien betaald in batch $1 bij Airwallex, die hier niet bekend is. ${THEN_NL}`],
  ["this bill may have been paid in batch (\\S+), which Airwallex does not find any more\\. Nothing is sent of what was signed with it\\. Look in your bank first\\. Was it paid\\? Close the bill as paid another way\\. Was it not\\? Cancel this payment, pay the bill from your own bank, and close it in the same way\\.",
    "deze factuur is misschien betaald in batch $1, die Airwallex niet meer vindt. Niets van wat ermee getekend is, wordt verstuurd. Kijk eerst bij je bank. Is hij betaald? Sluit de factuur als anders betaald. Is hij niet betaald? Annuleer deze betaling, betaal de factuur vanaf je eigen bank en sluit hem op dezelfde manier."],
  // No whole answer about the batches (batchUnreadWords, LIST_UNREAD): one line for each reason.
  ["Airwallex's batches could not be read in full, so Purser cannot tell whether this bill is already in one\\. Nothing is sent\\. Try again in a few minutes\\. Does it stay like this\\? Ask whoever manages your Airwallex account to look\\.",
    "de batches bij Airwallex konden niet volledig gelezen worden, dus Purser weet niet of deze factuur al in een batch zit. Er wordt niets verstuurd. Probeer het over een paar minuten opnieuw. Blijft het zo? Vraag wie je Airwallex-rekening beheert om te kijken."],
  ...([["it does not say how many lines it has", "hij zegt niet hoeveel regels hij heeft"], ["it shows (\\d+) of its (\\d+) lines", "hij toont $2 van de $3 regels"], ["it shows no lines", "hij toont geen regels"], ["one of its lines does not say which payment it is", "een van de regels zegt niet bij welke betaling hij hoort"], ["Airwallex does not let Purser see it, (\\d+)", "Purser mag hem bij Airwallex niet zien, $2"],
    ["Airwallex answered with error (\\d+)", "Airwallex gaf fout $2"], ["Airwallex did not answer", "Airwallex gaf geen antwoord"], ["Airwallex answered with another batch", "Airwallex gaf een andere batch"]] as const).map(([why, waarom]): [string, string] => [
    `batch (\\S+) at Airwallex could not be read in full \\(${why}\\), so Purser cannot tell whether this bill is in it\\. Nothing is sent\\. Try again in a few minutes\\. Does it stay like this\\? Open that batch there\\. Is this bill in it\\? Do not pay it again\\. Is it not\\? Cancel this payment, and pay the bill from your own bank\\.`,
    `batch $1 bij Airwallex kon niet volledig gelezen worden (${waarom}), dus Purser weet niet of deze factuur erin zit. Er wordt niets verstuurd. Probeer het over een paar minuten opnieuw. Blijft het zo? Open die batch daar. Zit deze factuur erin? Betaal hem niet nog een keer. Zit hij er niet in? Annuleer deze betaling en betaal de factuur vanaf je eigen bank.`]),
];

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/** Needs of the page: LANG, MOVES_NOTHING (./batchCard.ts), avVisible (./approveView.ts). */
export const AFTER_SIGN_JS = String.raw`
${/* --- Where it stands after a signature (cloud/src/afterSign.ts) --------------------------------------------------------- */""}
const AF_W=` + json(AFTER_WORDS) + String.raw`;
const afw=(k,v)=>AF_W[LANG==='nl'?'nl':'en'][k].replace(/\{(\w+)\}/g,(_,x)=>v&&v[x]!==undefined?String(v[x]):'');
const AF_PAYS=['invoice_payment','supplier_payment','payment_batch'],AF_LIVE=['IN_APPROVAL','SCHEDULED','OVERDUE','PROCESSING','SENT'],AF_BACK=['CANCELLED','FAILED','RETURNED','REFUNDED'];
${/* What the refusing check found (src/policy/blocked.ts; the portal's own two lists: ./consolePilotOps.ts OP_OTHER, OP_ANEW). */""}
const AF_OTHER=['already_paid','payout_underway','filed_at_own_bank','paid_before_restore'],AF_ANEW=['payee_changed','payee_no_match','quote'];
${/* A reason from the engine or the bank: text only, hidden characters shown, never longer than a screen can hold. */""}
const AF_BATCH=` + json(IN_BATCH_NL) + String.raw`.map(([re,nl])=>[new RegExp(re,'g'),nl]);
const afterWhy=(s)=>{const y=typeof s==='string'?s.trim():'',x=LANG==='nl'?AF_BATCH.reduce((v,[re,nl])=>v.replace(re,nl),y):y;${/* One that asks a person to do something is said whole. */""}
  const most=AF_BATCH.some(([re])=>y.search(re)>=0)?520:280;return x?avVisible(x.length>most?x.slice(0,most)+'…':x):''};
${/* Where it stands: { key (the words), tone, why, later (a fault from after it) }. q: the proposal, read again (null when it */""}
${/* could not be read); s: the engine's settled (null when no answer came); kind: the signed terms' kind. Pure. */""}
function afterState(q,s,kind){
  const st=q&&typeof q.status==='string'?q.status:'',ag=q&&q.again||{},fault=afterWhy(s&&s.error),why=fault||afterWhy(ag.why);
  const good=(key)=>({key,tone:key==='paid'||key==='done'?'ok':'info',why:'',later:fault}),bad=(key,tone)=>({key,tone:why?'warn':tone||'warn',why,later:''});
  const shut={EXPIRED:'expired',REJECTED:'rejected',SUPERSEDED:'replaced',NEEDS_REAPPROVAL:'anew'}[st];
  const row=s&&typeof s.transfer_status==='string'?s.transfer_status:null,pays=AF_PAYS.includes(kind);
  ${/* Refused before it began. The check decides the words: only for these three may the bill be paid anew, and in Purser. */""}
  const check=ag.check||(q&&q.blocked||{}).check||'',held=ag.state==='stopped'||ag.state==='dead'||!!check;
  if(row===null&&['APPROVED','EXPIRED'].includes(st)&&held&&(pays||kind==='bank_file_payment')){
    if(AF_OTHER.includes(check))return bad('other_paid');
    if(check==='payment_unchecked')return bad('unchecked');
    if(ag.state==='dead'&&!AF_ANEW.includes(check))return bad('tamper');
    if(pays)return bad(AF_ANEW.includes(check)?'not_sent':'stopped')}
  if(kind==='bank_file_payment')return row==='FILED'||st==='EXECUTED'?good('file'):shut?bad(shut,'info'):st==='APPROVED'?bad('not_done'):bad('other_unclear');
  if(!pays)return st==='EXECUTED'?good('done'):shut?bad(shut,'info'):st==='APPROVED'||st==='FAILED'&&MOVES_NOTHING.includes(kind)?bad('not_done'):!q&&s&&!fault&&MOVES_NOTHING.includes(kind)?good('done'):bad('other_unclear');
  if(row==='PAID'||row===null&&s&&s.invoice_status==='paid')return good('paid');
  if(AF_LIVE.includes(row))return good('sent');
  ${/* Closed by Purser before the bank was called (src/engine/host.ts Settled.never_asked): no bank refused anything. */""}
  if(AF_BACK.includes(row))return bad(s.never_asked===true?'held_here':'refused');
  if(row!==null||['unknown','mismatch'].includes(ag.state))return bad('unclear');
  ${/* Approved, and nothing holds it: the engine pays it by itself. Never "not sent", and never another way to pay. */""}
  if(ag.state==='not_started')return bad('starting','info');
  if(ag.state==='expired')return bad('not_sent');
  if(st==='EXECUTED')return good(kind==='payment_batch'?'batch_sent':'sent');
  if(st==='EXECUTING')return bad('executing','info');
  if(st==='APPROVED')return bad('approved','info');
  ${/* A batch is closed like this too when it is at the bank and not as it was signed (src/executors/airwallexBatch.ts). */""}
  if(kind==='payment_batch'&&['NEEDS_REAPPROVAL','FAILED'].includes(st))return bad('batch_unclear');
  if(shut)return bad(shut,'info');
  ${/* Failed, and the engine's answer says that no payment was ever written for the bank. */""}
  return bad(st==='FAILED'&&kind!=='payment_batch'&&s&&s.transfer_status===null?'not_sent':'unclear')}
${/* The lines for it, the state first: what is wrong stands above "you signed", never under it. signed: that line, or ''. */""}
function afterLines(x,signed,kind){const out=[];
  out.push([afw(x.key)+(x.why?' '+afw('reason',{why:x.why}):''),x.tone]);
  if(x.later)out.push([afw(AF_PAYS.includes(kind)?'later':'later_other',{why:x.later}),'warn']);
  if(signed)out.push([signed+(x.tone==='warn'?' '+afw('stays'):''),'info']);
  return out}
`;
