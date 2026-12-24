// What the approval page (./approveView.ts) says after a signature, in its own words. An approval and its payment are
// two things: the engine stores the signature first and pays after it, so "approved" beside a bank that refused, or whose
// answer never came, is not "paid". The page says where the payment stands before it says that you signed, and never
// says more than was read:
//   - settled.error alone never means "not paid": it also holds a fault from after the money moved (the booking, the
//     archive: src/engine/host.ts pay). The payment's own row decides (transfer_status), then the proposal, read again.
//   - "not sent" is said only when nothing was written for the bank; anything between is "may be paid, do not pay again".
// AFTER_SIGN_JS is plain script: the page carries it and test/approve-after-sign.test.ts runs the same text.
// The words are here, not in src/ui/i18n.ts, because only this page says them.

export const AFTER_WORDS = {
  en: {
    paid: "This payment is paid.",
    sent: "This payment went to the bank. Purser Cloud shows when the bank has finished it.",
    batch_sent: "Every payment in this batch went to the bank. Purser Cloud shows when the bank has finished them.",
    executing: "Purser is paying this now. Open this page again in a moment to see how it ended.",
    refused: "The bank did not make this payment: it was refused, cancelled or sent back.",
    not_sent: "This payment was not sent to the bank. Open it in Purser Cloud and read why, before you pay it any other way.",
    unclear: "Purser cannot say yet whether this is paid. It may be paid, so do not pay it another way. Open this page again in a moment.",
    batch_unclear: "Not every payment in this batch went through. Some may be paid, so do not pay them another way. Open the batch in Purser Cloud to see each one.",
    approved: "This is approved and not paid yet.",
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
    not_sent: "Deze betaling is niet naar de bank gestuurd. Open haar in Purser Cloud en lees waarom, voordat je op een andere manier betaalt.",
    unclear: "Purser weet nog niet of dit betaald is. Het kan betaald zijn, dus betaal het niet op een andere manier. Open deze pagina zo opnieuw.",
    batch_unclear: "Niet elke betaling in deze batch is gelukt. Sommige kunnen betaald zijn, dus betaal ze niet op een andere manier. Open de batch in Purser Cloud om ze stuk voor stuk te zien.",
    approved: "Dit is goedgekeurd en nog niet betaald.",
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

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/** Needs of the page: LANG, MOVES_NOTHING (./batchCard.ts), avVisible (./approveView.ts). */
export const AFTER_SIGN_JS = String.raw`
// --- Where it stands after a signature (cloud/src/afterSign.ts) ---------------------------------------------------------
const AF_W=` + json(AFTER_WORDS) + String.raw`;
const afw=(k,v)=>AF_W[LANG==='nl'?'nl':'en'][k].replace(/\{(\w+)\}/g,(_,x)=>v&&v[x]!==undefined?String(v[x]):'');
const AF_PAYS=['invoice_payment','supplier_payment','payment_batch'],AF_LIVE=['IN_APPROVAL','SCHEDULED','OVERDUE','PROCESSING','SENT'],AF_BACK=['CANCELLED','FAILED','RETURNED','REFUNDED'];
// A reason from the engine or the bank: text only, hidden characters shown, never longer than a screen can hold.
const afterWhy=(s)=>{const x=typeof s==='string'?s.trim():'';return x?avVisible(x.length>280?x.slice(0,280)+'…':x):''};
// Where it stands: { key (the words), tone, why, later (a fault from after it) }. q: the proposal, read again (null when it
// could not be read); s: the engine's settled (null when no answer came); kind: the signed terms' kind. Pure.
function afterState(q,s,kind){
  const st=q&&typeof q.status==='string'?q.status:'',ag=q&&q.again||{},fault=afterWhy(s&&s.error),why=fault||afterWhy(ag.why);
  const good=(key)=>({key,tone:key==='paid'||key==='done'?'ok':'info',why:'',later:fault}),bad=(key,tone)=>({key,tone:why?'warn':tone||'warn',why,later:''});
  const shut={EXPIRED:'expired',REJECTED:'rejected',SUPERSEDED:'replaced',NEEDS_REAPPROVAL:'anew'}[st];
  const row=s&&typeof s.transfer_status==='string'?s.transfer_status:null,left=['not_started','stopped','dead','expired'].includes(ag.state);
  if(kind==='bank_file_payment')return row==='FILED'||st==='EXECUTED'?good('file'):shut?bad(shut,'info'):left||st==='APPROVED'?bad('not_done'):bad('other_unclear');
  if(!AF_PAYS.includes(kind))return st==='EXECUTED'?good('done'):shut?bad(shut,'info'):st==='APPROVED'||st==='FAILED'&&MOVES_NOTHING.includes(kind)?bad('not_done'):!q&&s&&!fault&&MOVES_NOTHING.includes(kind)?good('done'):bad('other_unclear');
  if(row==='PAID'||row===null&&s&&s.invoice_status==='paid')return good('paid');
  if(AF_LIVE.includes(row))return good('sent');
  if(AF_BACK.includes(row))return bad('refused');
  if(row!==null||['unknown','mismatch'].includes(ag.state))return bad('unclear');
  if(left)return bad('not_sent');
  if(st==='EXECUTED')return good(kind==='payment_batch'?'batch_sent':'sent');
  if(st==='EXECUTING')return bad('executing','info');
  if(st==='APPROVED')return bad('approved','info');
  if(shut)return bad(shut,'info');
  if(kind==='payment_batch')return bad(st==='FAILED'?'batch_unclear':'unclear');
  // Failed, and the engine's answer says that no payment was ever written for the bank.
  return bad(st==='FAILED'&&s&&s.transfer_status===null?'not_sent':'unclear')}
// The lines for it, the state first: what is wrong stands above "you signed", never under it. signed: that line, or ''.
function afterLines(x,signed,kind){const out=[];
  out.push([afw(x.key)+(x.why?' '+afw('reason',{why:x.why}):''),x.tone]);
  if(x.later)out.push([afw(AF_PAYS.includes(kind)?'later':'later_other',{why:x.later}),'warn']);
  if(signed)out.push([signed+(x.tone==='warn'?' '+afw('stays'):''),'info']);
  return out}
`;
