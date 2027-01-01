// An invoice's own page as a payment (21 Dec 2026, owner-directed design): the amount and the supplier as the title, one
// line that says where the money is now, and "What happened" from the engine's audit events.
//
// - "Paid" is said only when the invoice is paid, which the engine writes only after the bank said PAID (src/ap/pay.ts).
//   Approved and handed over but not confirmed is "Sent, waiting for the bank".
// - The lines come from the events about this invoice or about a payment request filed for it (GET /v1/engine/events),
//   never from another invoice. Without an engine (the demo company) they come from the invoice's own recorded dates.
// - The seal of a payment that waits is drawn by one call, PurserSeal.seal, and driven by a state: ask, signing, signed,
//   refused. A refusal is drawn broken only when there is another fingerprint to show; without one it stays faint, so a
//   refused payment never looks signed. The words beside it always say the state.

import { scriptJson } from "../../src/lib/scriptJson.js";
import { KEY_STEP_JS } from "./keyStep.js";

export const PAYMENT_WORDS = {
  en: {
    to: "{amount} to {payee}", credit: "Credit note of {amount} from {payee}", inv: "Invoice {no}", all: "All invoices",
    paid: "Paid on {when}{where}.", bank: ", on the stand-in bank inside Purser", awx: ", in the Airwallex sandbox", due: "The invoice asks for payment by {day}.", was_due: "The invoice asked for payment by {day}.", no_due: "No due date.",
    outside: "Paid another way. Purser does not pay it.", outside_two: "Paid another way, maybe paid twice", outside_too: "Paid another way. A payment by Purser may be out as well: look at the bank whether it was paid twice.", reopened: "Opened again", reopened_s: "Every check ran again.", ready: "Checked and ready to pay.", fresh: "New supplier. Check it once, then you sign.", fresh_h: "New supplier", waiting_cfo: "Waits for Face ID.", sent: "Sent, waiting for the bank.", cooling: "Signed. It waits before it is sent.", unsent: "Signed, but it did not leave.", unsent_code: "Approved within the limit, but it did not leave.", unsent_any: "It did not leave.", other_paid: "Not sent. Another payment for this invoice exists.", off: "Stopped. This payment's record is not right.", too_late: "Not paid. The time to pay it has passed.", no_answer: "The bank has not answered yet.", refused_there: "Rejected at Airwallex, not paid. Cancel the transfer there, or resubmit it.", at_bank: "At the bank. Purser is asking how it ended.", differs: "The bank answered, and it does not match this payment.", held: "Stopped. {why}.", twin: "Stopped until you decide which of two invoices is real.", twin_btn: "Purser will not pay this for any signature while two invoices have this number and total. Decide that first.", debit: "Your supplier collects this itself. Do not pay it. Nobody can sign this until a person releases the invoice with a reason.", blocked: "Stopped. {why}.", rejected: "Rejected. Nothing is paid.",
    approved: "Approved. It waits before it is sent.", left: "The bank paid it.", back: "The bank sent the money back. The invoice is still open: check the account with your supplier before you pay it again.", card_back: "This payment came back. Call your supplier and check the account number.", back_no: "The bank sent the money back. This invoice is closed. Ask your supplier whether it still has to be paid.", failed: "This payment did not go through. Look at why before you pay it again.",
    one_browser: "Two people signed this in the same browser. Do they share a computer? If not, ask them both.",
    h: "What happened", rest_h: "Every step, entry and id", none: "Nothing is recorded yet.", utc: "Times in UTC", inv_h: "The invoice",
    got: "The invoice came in", got_mail: "The invoice came in by e-mail", by_claude: "Claude read it: supplier, amount, due date and bank account. A model can make mistakes, so code checks what it read.", by_code: "Purser's code read it, without a model.",
    demo_day: "In this demo every date moves along with today. The document keeps the dates it was made with.",
    pass: "All checks passed", found: "Purser stopped it", own: "Purser does not pay this one", c_not_paid_before: "not paid before", c_bank_on_file: "the bank account on file", c_known_supplier: "a known supplier",
    n_h: "This one needs a signature", n_alone_h: "Purser can pay this one", n_over: "It is above your limit of {amount}, so Purser does not pay it alone.", n_prac: "Above {amount} Purser never pays alone.", n_check: "{why}. So you sign this one, whatever the limit.", n_none: "No limit is on for this one, so a person signs.", n_rule: "Your rules leave this one to a person.", n_alone: "It is within your limit of {amount}. If a check still asks for you, you sign.", n_pay: "Pay it", n_send: "Send for signing",
    ask: "Purser asked for a signature", ask_none: "No limit to pay this one alone is set, so a person decides.", ask_over: "It is above your limit of {amount}.", ask_rule: "The rules leave this one to a person.",
    alone: "Purser approved it within the limit, without a signature", sign: "{who} signed", sign_anon: "Signed", sign_s: "{with}, for exactly {amount}.", no: "Rejected", no_s: "Nothing is paid.", no_pay: "Someone said: do not pay this", cleared: "Someone checked it and carried on", cleared_s: "With their passkey, over what stopped it. The payment still needs a signature.", held_again: "Something changed, so it is stopped again", cancel: "Cancelled before it was sent", expired: "The request ran out", again: "It needs a new signature",
    booked_off: "Paid, but not booked", p: "Paid once{where}", p_sent: "Sent, waiting for the bank", fail: "The bank did not pay it", back_h: "The bank sent the money back", st: "Now: {status}",
    w_h: "Why it was paid this way", w_h_not: "Why it was not paid", w_from: "From", w_rail: "How", w_rule: "Rule", w_ok: "Approval", w_again: "Sent again", w_no: "Refused", w_no_en: "A check stopped it before anything was sent. The reason stands under every step.", w_bank: "the stand-in bank", w_bank_any: "the bank",
    w_held: "The {cur} balance, which held {bal}.", w_floor: "The {cur} balance: {bal}, above your floor of {floor}.", w_conv: "The {cur} balance, after {buy} was bought with {sell} at {rate}. Only what was short was bought.",
    w_local: "A local transfer{clr}, not SWIFT.", w_swift: "A SWIFT transfer.", w_fee: "The fee was {fee}.", w_most: "The fee is at most {fee}.",
    w_code: "It was within the limit to pay alone ({limit}).", w_none: "No limit to pay this one alone is set, so a person decides.", w_over: "Purser may pay up to {limit} alone. This one was not paid alone, so a person decided it.", w_nobody: "No approval is recorded, so nothing may be paid.",
    w_by: "{who} approved the exact terms with {how}, {when}.", w_passkey: "a passkey (Face ID)", w_purser: "Purser's code approved the exact terms under your rule, {when}.", w_reject: "{who} rejected the terms, {when}.", w_noone: "Nobody approved it.",
    w_repl: "The first transfer failed at the bank ({why}). It was sent once more, on the same signed terms.", w_rec: "The record, in full", w_h_way: "Why it goes this way", w_failed: "the bank did not pay it", w_stopped: "refused by Purser",
    pf_paid: "{money} on {date}, {where}.", pf_state: "The bank says: {status}.", pf_bank: "on the stand-in bank, test money", pf_awx: "in the Airwallex sandbox, test money", pf_test: "test money",
    seal_ask: "Not signed yet", seal_signing: "Signing", seal_signed: "Signed", seal_refused: "Not signed. Nothing was sent.",
    over_cap: "This is more than one payment may be in the pilot ({max}, test money). Purser does not ask for a signature on it. Try a smaller one, or ask for more under Your pilot.",
    two_lone: "This one needs two people, and you are the only one here who can sign. Your signature alone will not pay it.", two_add: "Invite a second person",
    seal_cosigned: "Signed by you. A second person signs next.", seal_second: "One person signed. A second person signs next.", seal_key: "Face ID is in. Your security key signs next.", seal_other_key: "Someone else's Face ID is in. Their security key signs next.", seal_unknown: "We do not know yet whether it is signed.",
    keys_both: "You sign with Face ID and your post-quantum key (ML-DSA-87) together.", keys_some: "You sign with Face ID, together with the post-quantum key on {n} of your {m} passkeys.", keys_one: "You sign with Face ID. Your post-quantum key is not on.",
    keys_need: "Your company asks for Face ID and a post-quantum key. Yours is missing, so you cannot sign yet.", keys_large: "This is a large payment. You can sign it with two keys: Face ID and a post-quantum key (ML-DSA-87).", keys_need_large: "Above {above} your company asks for Face ID and a post-quantum key. Yours is missing, so you cannot sign yet.", keys_on: "Turn it on", keys_did: "You signed with Face ID.", bar_set: "Set up", bar_read: "Read and sign",
  },
  nl: {
    to: "{amount} aan {payee}", credit: "Creditnota van {amount} van {payee}", inv: "Factuur {no}", all: "Alle facturen",
    paid: "Betaald op {when}{where}.", bank: ", bij de nagebootste bank in Purser", awx: ", in de Airwallex-sandbox", due: "Uiterlijk te betalen op {day}.", was_due: "De uiterste betaaldatum was {day}.", no_due: "Geen vervaldatum.",
    outside: "Op een andere manier betaald. Purser betaalt hem niet.", outside_two: "Anders betaald, misschien twee keer betaald", outside_too: "Op een andere manier betaald. Er kan ook een betaling van Purser weg zijn: kijk bij de bank of hij twee keer betaald is.", reopened: "Weer geopend", reopened_s: "Alle controles liepen opnieuw.", ready: "Gecontroleerd en klaar om te betalen.", fresh: "Nieuwe leverancier. Controleer hem één keer, dan teken je.", fresh_h: "Nieuwe leverancier", waiting_cfo: "Wacht op Face ID.", sent: "Verzonden, wacht op de bank.", cooling: "Getekend. Wacht nog voor verzending.", unsent: "Getekend, maar niet vertrokken.", unsent_code: "Goedgekeurd binnen de limiet, maar niet vertrokken.", unsent_any: "Ze is niet vertrokken.", other_paid: "Niet verstuurd. Er is al een andere betaling voor deze factuur.", off: "Gestopt. Wat van deze betaling is bewaard klopt niet.", too_late: "Niet betaald. De tijd om te betalen is voorbij.", no_answer: "De bank heeft nog niet geantwoord.", refused_there: "Afgewezen bij Airwallex, niet betaald. Annuleer de overboeking daar, of dien haar opnieuw in.", at_bank: "Bij de bank. Purser vraagt na hoe het afliep.", differs: "De bank antwoordde, en het klopt niet met deze betaling.", held: "Tegengehouden. {why}.", twin: "Tegengehouden tot je beslist welke van twee facturen echt is.", twin_btn: "Zolang twee facturen dit nummer en totaal hebben, betaalt Purser deze niet, ook niet met een handtekening. Beslis eerst of er een kopie bij zit.", debit: "Je leverancier schrijft dit zelf af. Betaal het niet. Niemand kan dit tekenen tot iemand de factuur met een reden vrijgeeft.", blocked: "Tegengehouden. {why}.", rejected: "Afgewezen. Er is niets betaald.",
    approved: "Goedgekeurd. Wacht nog voor verzending.", left: "De bank betaalde hem.", back: "De bank stuurde het geld terug. De factuur staat nog open: controleer de rekening bij je leverancier voordat je opnieuw betaalt.", card_back: "Deze betaling kwam terug. Bel je leverancier en controleer het rekeningnummer.", back_no: "De bank stuurde het geld terug. Deze factuur is afgesloten. Vraag je leverancier of hij nog betaald moet worden.", failed: "Deze betaling ging niet door. Kijk waarom, voordat je opnieuw betaalt.",
    one_browser: "Twee mensen tekenden dit in dezelfde browser. Delen zij een computer? Zo niet, vraag het ze allebei.",
    h: "Wat er gebeurde", rest_h: "Elke stap, boeking en id", none: "Er is nog niets vastgelegd.", utc: "Tijden in UTC", inv_h: "De factuur",
    got: "De factuur kwam binnen", got_mail: "De factuur kwam binnen per e-mail", by_claude: "Claude las hem: leverancier, bedrag, vervaldatum en rekening. Een model kan fouten maken, dus code controleert wat het las.", by_code: "Pursers code las hem, zonder model.",
    demo_day: "In deze demo schuiven alle datums mee met vandaag. Op het document staan de datums waarmee het is gemaakt.",
    pass: "Alle controles goed", found: "Purser hield hem tegen", own: "Deze betaalt Purser niet", c_not_paid_before: "niet eerder betaald", c_bank_on_file: "de bekende bankrekening", c_known_supplier: "een bekende leverancier",
    n_h: "Deze vraagt een handtekening", n_alone_h: "Deze kan Purser betalen", n_over: "Het bedrag is hoger dan je limiet van {amount}, dus Purser betaalt hem niet alleen.", n_prac: "Boven {amount} betaalt Purser nooit alleen.", n_check: "{why}. Daarom teken jij deze, wat de limiet ook is.", n_none: "Voor deze staat geen limiet aan, dus een mens tekent.", n_rule: "Volgens je regels beslist hier een mens.", n_alone: "Het bedrag valt binnen je limiet van {amount}. Vraagt een controle toch om jou, dan teken je.", n_pay: "Betaal hem", n_send: "Laat hem tekenen",
    ask: "Purser vroeg om een handtekening", ask_none: "Er is geen limiet om deze zelf te betalen, dus een mens beslist.", ask_over: "Het bedrag is hoger dan je limiet van {amount}.", ask_rule: "Volgens je regels beslist iemand zelf over deze factuur.",
    alone: "Purser keurde hem goed binnen de limiet, zonder handtekening", sign: "{who} tekende", sign_anon: "Getekend", sign_s: "{with}, voor precies {amount}.", no: "Afgewezen", no_s: "Er is niets betaald.", no_pay: "Iemand zei: deze niet betalen", cleared: "Iemand keek hem na en ging door", cleared_s: "Met een passkey, over wat hem tegenhield. De betaling vraagt nog een handtekening.", held_again: "Er veranderde iets, dus hij is weer tegengehouden", cancel: "Geannuleerd voor verzending", expired: "Het verzoek verliep", again: "Er is een nieuwe handtekening nodig",
    booked_off: "Betaald, maar niet geboekt", p: "Eén keer betaald{where}", p_sent: "Verzonden, wacht op de bank", fail: "De bank betaalde hem niet", back_h: "De bank stuurde het geld terug", st: "Nu: {status}",
    w_h: "Waarom zo betaald", w_h_not: "Waarom niet betaald", w_from: "Uit", w_rail: "Hoe", w_rule: "Regel", w_ok: "Goedkeuring", w_again: "Opnieuw verzonden", w_no: "Geweigerd", w_no_en: "Een controle hield hem tegen voordat er iets was verstuurd. De reden staat in het Engels onder alle stappen.", w_bank: "de nagebootste bank", w_bank_any: "de bank",
    w_held: "Het {cur}-saldo, met {bal} erop.", w_floor: "Het {cur}-saldo: {bal}, boven je ondergrens van {floor}.", w_conv: "Het {cur}-saldo, nadat {buy} was gekocht met {sell} tegen {rate}. Alleen het tekort is gekocht.",
    w_local: "Een lokale overboeking{clr}, geen SWIFT.", w_swift: "Een SWIFT-overboeking.", w_fee: "De kosten waren {fee}.", w_most: "De kosten zijn hoogstens {fee}.",
    w_code: "Hij viel binnen de limiet om zelf te betalen ({limit}).", w_none: "Er is geen limiet om deze zelf te betalen, dus een mens beslist.", w_over: "Purser mag tot {limit} zelf betalen. Deze is niet zelf betaald, dus een mens besliste.", w_nobody: "Er is geen goedkeuring vastgelegd, dus er mag niets betaald worden.",
    w_by: "{who} keurde de exacte voorwaarden goed met {how}, {when}.", w_passkey: "een passkey (Face ID)", w_purser: "Pursers code keurde de exacte voorwaarden goed onder jouw regel, {when}.", w_reject: "{who} wees de voorwaarden af, {when}.", w_noone: "Niemand keurde hem goed.",
    w_repl: "De eerste overboeking mislukte bij de bank ({why}). Hij is één keer opnieuw verzonden, op dezelfde getekende voorwaarden.", w_rec: "Alle gegevens", w_h_way: "Waarom op deze manier", w_failed: "de bank betaalde hem niet", w_stopped: "geweigerd door Purser",
    pf_paid: "{money} op {date}, {where}.", pf_state: "De bank zegt: {status}.", pf_bank: "bij de nagebootste bank, testgeld", pf_awx: "in de Airwallex-sandbox, testgeld", pf_test: "testgeld",
    seal_ask: "Nog niet getekend", seal_signing: "Bezig met tekenen", seal_signed: "Getekend", seal_refused: "Niet getekend. Er is niets verzonden.",
    over_cap: "Dit is meer dan één betaling in de pilot mag zijn ({max}, testgeld). Purser vraagt er geen handtekening voor. Probeer een kleinere, of vraag om meer bij Jouw pilot.",
    two_lone: "Deze vraagt twee mensen, en jij bent hier de enige die kan tekenen. Met alleen jouw handtekening wordt hij niet betaald.", two_add: "Nodig een tweede persoon uit",
    seal_cosigned: "Door jou getekend. Een tweede persoon tekent hierna.", seal_second: "Een persoon tekende. Een tweede persoon tekent hierna.", seal_key: "Je tekende met Face ID. Teken nu nog met je beveiligingssleutel.", seal_other_key: "Iemand anders tekende met Face ID. Die persoon moet nog tekenen met een beveiligingssleutel.", seal_unknown: "We weten nog niet of hij getekend is.",
    keys_both: "Je tekent met Face ID en je post-kwantumsleutel (ML-DSA-87) samen.", keys_some: "Je tekent met Face ID, samen met de post-kwantumsleutel op {n} van je {m} passkeys.", keys_one: "Je tekent met Face ID. Je post-kwantumsleutel staat niet aan.",
    keys_need: "Je bedrijf vraagt om Face ID en een post-kwantumsleutel. Die van jou ontbreekt, dus je kunt nog niet tekenen.", keys_large: "Dit is een grote betaling. Je kunt met twee sleutels tekenen: Face ID en een post-kwantumsleutel (ML-DSA-87).", keys_need_large: "Boven {above} vraagt je bedrijf Face ID en een post-kwantumsleutel. Die van jou ontbreekt, dus je kunt nog niet tekenen.", keys_on: "Zet hem aan", keys_did: "Je tekende met Face ID.", bar_set: "Instellen", bar_read: "Lees en teken",
  },
} as const;


export const PAYMENT_JS = KEY_STEP_JS + String.raw`
${/* --- A payment's page (cloud/src/consolePayment.ts) ------------------------------------------------------------------- */""}
const PP_W=` + scriptJson(PAYMENT_WORDS) + String.raw`;
const pmw=(k,v)=>{let s=PP_W[NL?'nl':'en'][k]??PP_W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
${/** Where a payment ran, from its own record (awxView's bank for this invoice): 'airwallex', 'simulated', or null when the
 *  record names none; then no bank is named. Never from whether Airwallex is on now. */""}
const ppWhere=(bank)=>bank==='airwallex'?pmw('awx'):bank==='simulated'?pmw('bank'):'';
const bankOf=(v,id)=>{const r=v&&(v.invoices||[]).find((x)=>x.invoice_id===id);return (r&&r.bank)||null};
${/* An approved payment that did not go through says so (ProposalView.again): not that it waits for a signature. "Signed" is
   said only when a person signed it; the block below it (opsAgain, ./consolePilotOps.ts) says the same in full. */""}
const ppAgain=(a)=>{const s=a&&a.state;if(s==='expired')return 'too_late';if(s==='unknown')return 'no_answer';if(s==='mismatch')return 'differs';if(s==='at_bank'||s==='refused_there')return s;
  if(s==='dead'&&!OP_ANEW.includes(a.check))return OP_OTHER.includes(a.check)?'other_paid':'off';
  return ['not_started','stopped','dead'].includes(s)?a.by==='person'?'unsent':a.by==='code'?'unsent_code':'unsent_any':''};
${/** Why a signed payment stands still, by the engine (./consoleHeld.ts): 'stopped' (all payments, Purser, or the pilot ends), 'held', 'blocked'; null: it waits its time, or nobody signed. Pure. */""}
function wayOf(p,eng){if(!p||p.status!=='APPROVED')return null;const h=holdFor(eng,p.batch||p.id),w=windowFor(eng,p.batch||p.id); // a batch's line waits with its batch
  return h&&h.state==='held'?'held':!h&&p.blocked?'blocked':goesNever(eng,w&&w.not_before)?'stopped':null}
${/** Payable, and a check always sends it to a person whatever the limit (codeRequires in src/ap/checkerCore.ts; test/console-welcome.test.ts holds the two together). Pure. */""}
const ASK_CODES=['corrected','possible_split','text_not_read','unusual_amount','vat_not_expected','order_closed','text_under_picture','unusual_for_supplier','text_not_checked','cleared_by_person','payees_unreadable','instructions_in_document','checker_word_ended','opened_again'];
const checkAsks=(x)=>(x.findings||[]).some((f)=>f&&ASK_CODES.includes(f.code));
${/** Why a ready invoice is not paid yet: who has to act, and by which rule. x: the engine's view of it; pl: the practice limit in force, which that view never holds (src/ap/pay.ts payAlone); double: that it may be the same bill as another one (./sameBill.ts), from the list. Pure. */ ""}
function askWhy(x,pl){const r=askRule(x,pl);return r.alone&&x.double&&!x.double.answered?{alone:false,why:pmw('n_check',{why:td('w_two',{id:x.double.id})})}:r}
function askRule(x,pl){if(checkAsks(x))return {alone:false,why:pmw('n_check',{why:heldWhy(x)})};
  const L=x.alone_limit,bare=(s)=>s.replace(/[.,]00(?=\D*$)/,''),cents=(v)=>Math.round(Number(v)*100);if(L&&L.within)return {alone:true,why:pmw('n_alone',{amount:bare(ma(L.currency,L.amount))})};
  if(pl&&x.practice&&x.currency===pl.currency&&cents(x.total)<=cents(pl.amount))return {alone:true,why:pmw('n_alone',{amount:bare(ma(pl.currency,pl.amount))})};
  if(L&&L.currency===x.currency&&cents(x.total)>cents(L.amount))return {alone:false,why:pmw('n_over',{amount:bare(ma(L.currency,L.amount))})};
  if(!L&&x.practice&&x.currency==='EUR'&&cents(x.total)>WL_MAX)return {alone:false,why:pmw('n_prac',{amount:bare(mc('EUR',WL_MAX))})};
  return {alone:false,why:pmw(L?'n_rule':'n_none')}}
${/** Whether something holds this invoice now: the checks, two invoices that look like one, or a request the engine refuses to
 *  have signed. x: the engine's view of it; p: its request. Then no sentence says that every check passed. Pure. */""}
const openHold=(i,x,p)=>!cnIn(i)&&['needs_review','needs_vendor','blocked'].includes(i.status)||!['paid','rejected'].includes(i.status)&&!!(x&&x.same_invoice&&x.same_invoice.held||p&&(p.copy_held||p.supplier_collects||p.payee_frozen));
${/** Where the money is now, in one sentence. p: the engine's payment request, when there is one; eng: its status. What was
 *  signed, sent and paid is the thread's answer (th, ./consoleTrace.ts threadOf), never decided a second time here. */ ""}
function payState(i,p,twin,bank,eng,th){th=th||threadOf(i,null,{pr:p,held:twin});const s=i.status,n=threadStop(th),[,,sign,paid]=th.steps,open=s==='waiting_cfo'&&!twin,ag=open&&p?ppAgain(p.again):'',way=open?wayOf(p,eng):null;
  if(th.open&&paid==='unknown')return s==='paid_elsewhere'?pmw('outside_too'):tcw('p_unknown');
  ${/* What no second try gets past, or nobody knows yet, goes before why it stands still. */""}
  if(ag&&!ag.startsWith('unsent'))return pmw(ag);
  if(way)return way==='stopped'?goesNever(eng,(windowFor(eng,p.batch||p.id)||{}).not_before):td(way==='held'?'at_no_channel':'at_blocked',{why:way==='blocked'?stoppedWhy(p.blocked.check,p.blocked.in_batch):''}).replace(/\.?$/,'.');
  if(s==='paid'&&paid!=='back')return pmw('paid',{when:i.paid_at&&String(i.paid_at).length>10?stamp(i.paid_at):day(i.paid_at),where:ppWhere(bank)});
  if(i.own_bank)return obState(i.own_bank)+'.';if(th.stand)return td('ls_'+th.stand)+'.';
  if(paid==='done')return pmw('left');if(paid==='back')return pmw(s==='rejected'?'back_no':'back');if(n===3)return paid==='bank'?pmw('sent'):paid==='failed'?pmw('failed'):tcw('p_unknown');
  if(ownSays(i))return ownSays(i)==='hold'?pmw('held',{why:heldWhy(i)}):oww(ownSays(i)).replace(/\.?$/,'.');
  if(cnIn(i))return td('f_credit')+'.';if(s==='paid_elsewhere')return pmw('outside');if(s==='rejected'||n===2&&sign==='refused')return paid==='unknown'?tcw('p_unknown'):pmw('rejected');
  if(n===1&&th.twin&&['ready','waiting_cfo'].includes(s))return th.twin==='c_frozen'?pmw('held',{why:tcw('c_frozen')}):pmw(th.twin==='c_debit'?'debit':'twin');
  if(s==='waiting_cfo')return sign==='wait'?pmw(th.part?'seal_second':'waiting_cfo'):ag?pmw(ag):th.over?tcw('s_over'):sign!=='done'?pmw('seal_unknown'):th.by==='alone'?td('at_alone')+'.':th.by!=='you'?pmw('approved'):p&&p.kind===OB_KIND?obw('cooling'):pmw('cooling');
  if(s==='ready')return pmw('ready');if(newSup(i))return pmw('fresh');if(['needs_review','needs_vendor','blocked'].includes(s))return pmw(s==='blocked'?'blocked':'held',{why:heldWhy(i)});return statusWords(s,i.status_words)}
${/** That sentence with what the thread read (its row, who may sign). Until the thread has read it, nothing is said of what
 *  only it can know. */""}
function headSays(i,p,twin,bank,eng){const th=threadOfHead(i,p,twin);return th?payState(i,p,twin,bank,eng,th):''}
function detailTop(i,p,twin,bank,eng,copy){if(isStat(i))return statHead(i);
  const late=i.due_date&&i.due_date<today,open=!['paid','paid_elsewhere','rejected'].includes(i.status)&&!obDone(i.own_bank);
  const h=el('h1','',(copy?t('cs.copy.h')+': ':'')+pmw(i.doc_kind==='credit_note'?'credit':'to',{amount:(isCn(i)?ma(i.currency,i.total):maI(i))||'–',payee:i.vendor||t('unknown_supplier')}));
  return el('div','dhead',[h,el('p','lede',[el('span','dst',headSays(i,p,twin,bank,eng)),' ',el('span','m',[pmw('inv',{no:i.invoice_no||t('no_number')})+', ',el('span','nb',i.id+'.'),(open?' '+(i.due_date?pmw(late?'was_due':'due',{day:nb(day(i.due_date))}):pmw('no_due')):'')])]),maySt(i)?statLink(i,'go'):''])}
${/** What happened to this invoice, oldest first: [{at,b,s,bad}]. evs: the engine's events; x: its own view of the invoice. Pure. */""}
function happenedOf(i,evs,x){
  const p=x&&x.proposal,why=i.rationale,out=[],add=(at,b,s,bad)=>out.push({at,b,s:s||'',bad:!!bad,no:bad==='no'});
  const read=pmw(readIsAi(i.read_by)?'by_claude':'by_code'),fs=(i.findings||[]).filter((f)=>f.level!=='info'&&f.level!=='warn');
  ${/* A company's own bill (its real account): when nothing else was found, that is the whole reason, and "Blocked" is not said again. One that is the company's to pay (./consolePaidElsewhere.ts ownPay) was not held: Purser does not pay it. */""}
  const real=fs.some((f)=>f.code==='sandbox_real_iban'),held=(v)=>real&&fs.every((f)=>f.code==='sandbox_real_iban'||f.code==='new_supplier')?td('w_real')+'.':heldWhy(v)+'.';
  const pass=((x&&x.checks_passed)||[]).map((k)=>PP_W.en['c_'+k]?pmw('c_'+k):'').filter(Boolean);
  const passed=(at)=>openHold(i,x,p)||add(at,pmw('pass'),pass.length?cap(pass.join(', '))+'.':'');
  const note=p&&p.signed_note,ap=why&&why.approval;
  const signed=(at)=>{const who=ap&&ap.by?whoSaid(ap.by):'';add(at,who&&!/^Purser/.test(who)?pmw('sign',{who}):pmw('sign_anon'),note?pmw('sign_s',{with:snWords(note).signed,amount:ma(note.currency,note.amount)}):'')};
  const asked=(at)=>{const r=why&&why.rule,lim=r?r.key==='ap.alone_eur'?r.value:null:x&&x.alone_limit===null?'':null;const L=x&&x.alone_limit;add(at,pmw('ask'),!r&&L&&!L.within?pmw('ask_over',{amount:ma(L.currency,L.amount)}):lim===''&&x.practice&&x.total&&x.currency==='EUR'&&Number(x.total)*100>WL_MAX?pmw('n_prac',{amount:mc('EUR',WL_MAX)}):pmw(lim===''&&!x.practice?'ask_none':'ask_rule'))};
  if(!evs){ // No engine: the invoice's own dates, in order.
    if(i.received_at)add(i.received_at,pmw('got'),read);
    if(!fs.length&&i.received_at)passed(i.received_at);else if(fs.length)add(i.received_at,pmw(ownPay(i)?'own':'found'),held(i),!ownPay(i));
    if(ap&&ap.at){asked(ap.at);if(ap.method==='passkey')signed(ap.at)}
    if(i.paid_at)add(i.paid_at,pmw('p',{where:''}));return out}
  const pid=new Set([i.proposal_id,p&&p.id].filter(Boolean));for(const e of evs)if(e.subject===i.id&&e.fields&&e.fields.proposal_id)pid.add(e.fields.proposal_id);
  ${/* The move to or from "paid another way" is said once, by its own event. */""}
  let paid=false,ever=false;const outsideAt=new Set(evs.filter((e)=>e.subject===i.id&&/^ap\.paid_elsewhere/.test(e.event)).map((e)=>e.ts));
  for(const e of evs){const f=e.fields||{},at=e.ts;
    if(e.subject===i.id){
      if(e.event==='ap.do_not_pay')add(at,pmw('no_pay'),'','no');else if(e.event==='ap.hold_cleared')add(at,pmw('cleared'),pmw('cleared_s'));else if(e.event==='ap.hold_clearance_ended')add(at,pmw('held_again'),'',true);else if(e.event==='ap.corrected')add(at,...fixSaid(f));
      if(e.event==='ap.received'){add(at,pmw(f.source==='email'?'got_mail':'got'),read);if(['ready','waiting_cfo','paid'].includes(f.status))passed(at);else if(f.status==='needs_vendor'&&fs.every((y)=>y.code==='new_supplier'))add(at,pmw('fresh_h'));else add(at,pmw(ownPay(i)?'own':'found'),held({...i,status:f.status}),ownPay(i)?false:f.status==='blocked'&&!real?'no':true)}
      else if(e.event==='ap.status'&&f.status!=='waiting_cfo'&&!outsideAt.has(at)){
        if(f.status==='paid'){if(!paid)add(at,pmw('p',{where:ppWhere(x&&x.bank)}));paid=ever=true}
        else if(f.status==='needs_review'&&(f.from==='waiting_cfo'||f.from==='paid')){paid=false;add(at,pmw(f.from==='paid'?'back_h':'fail'),'',true)}
        ${/* Rejected on the invoice itself (./consoleHolds.ts); a rejected payment has its own event, below. */""}
        else if(f.status==='rejected'){if(!evs.some((y)=>(y.subject===i.id&&y.event==='ap.do_not_pay')||pid.has(y.subject)&&y.event==='proposal.rejected'))add(at,pmw('no'),ever?'':pmw('no_s'),'no')}
        else if(f.status!=='blocked'||!real)add(at,pmw('st',{status:stWord(f.status,'')}))}
      else if(e.event==='ap.paid_elsewhere')add(at,cap(statusWords('paid_elsewhere','')),OU_W.en['done_'+f.how]?ouw('done_'+f.how)+'.':'');
      else if(e.event==='ap.paid_elsewhere_reopened')add(at,pmw('reopened'),pmw('reopened_s'));
      else if(e.event==='ap.booking_refused')add(at,pmw('booked_off'),'',true)}
    ${/* The company's own bank (src/payouts/ownBank.ts): the file, and what the bank's statement said of it. */""}
    else if(pid.has(f.proposal_id)&&/^bank_(?:file|statement)\./.test(e.event)){const k=String(e.event).split('.')[1];
      if(k==='filed')add(at,obw('h_made'),obw('h_made_s'));else if(k==='thrown_away')add(at,obw('h_thrown'),obw('h_thrown_s'));else if(k==='check_cleared')add(at,obw('h_'+(f.answer==='paid'?'paid':'not_paid')),'');else if(e.event.startsWith('bank_statement.'))add(at,['booked','pending','returned'].includes(k)?obState({state:k,on:f.booking_date}):obw('h_check'),OB_W.en['f_'+k]?obw('f_'+k):'',!['booked','pending'].includes(k))}
    else if(pid.has(e.subject)){const k=String(e.event).replace('proposal.','');
      if(k==='created')asked(at);else if(k==='within_limit')add(at,pmw('alone'));else if(k==='approved'&&f.method==='passkey')signed(at);
      else if(k==='rejected')add(at,pmw('no'),ever?'':pmw('no_s'),'no');else if(k==='cancelled')add(at,pmw('cancel'));else if(k==='expired')add(at,pmw('expired'));else if(k==='needs_reapproval')add(at,pmw('again'));
      else if(k==='executed'&&f.status!=='FILED'){if(f.status==='PAID'){paid=ever=true;add(at,pmw('p',{where:ppWhere(x&&x.bank)}))}else if(['FAILED','CANCELLED'].includes(f.status))add(at,pmw('fail'),'',true);else add(at,pmw('p_sent'))}}}
  return out}
function happenedCard(rows){
  const D=(r)=>day(String(r.at||'').slice(0,10)),days=new Set(rows.map(D)),timed=rows.some((r)=>String(r.at).length>10);let was='';
  const ol=el('ol','ev-list',rows.map((r)=>{const d=new Date(r.at),hm=String(r.at).length>10&&!isNaN(d)?String(d.getUTCHours()).padStart(2,'0')+':'+String(d.getUTCMinutes()).padStart(2,'0'):'';
    const show=days.size>1&&D(r)!==was?dday(String(r.at).slice(0,10)):'';was=D(r);const tm=el('time','',[show?el('span','',show):null,hm&&show?' ':null,hm||null]);tm.dateTime=String(r.at||'');tm.title=stamp(r.at);
    return el('li',r.no?'bad no':r.bad?'bad':'',[tm,el('div','',[el('b','',r.b),r.s?el('span','m',r.s):null])])}));
  const lab=el('div','lab',[el('h2','',pmw('h')),el('span','m',[days.size===1&&rows.length?D(rows[0]):'',timed?pmw('utc'):''].filter(Boolean).join('. '))]);
  const c=el('section','happened',[lab,el('div','card rows',rows.length?ol:el('p','m ev-none',pmw('none')))]);c.id='happened';return c}
${/** The amounts in a stored sentence as the page writes them: "EUR 35000.00" becomes €35,000.00. */""}
const moneyIn=(s)=>String(s||'').replace(/\b(EUR|USD|GBP) (-?\d+(?:\.\d{2})?)\b/g,(_,c,v)=>ma(c,/\./.test(v)?v:v+'.00'));
${/** The rationale record (src/payouts/rationale.ts) in short sentences: [[label, sentence]]. Its keys, the hash and the
 *  account stay in the record itself, in full under "Every step, entry and id". Every value is the record's. Pure. */""}
function whyOf(r){const f=r.funding,cv=f.conversion,rl=r.rail,ru=r.rule,a=r.approval,lim=ru.value?moneyIn('EUR '+ru.value):'',out=[];
  const plain=(s)=>cap(moneyIn(s).replace(/ \((?:ap|approval)\.[a-z_]+[^)]*\)/g,'').replace(/\.?$/,'.'));
  out.push([pmw('w_from'),cv?pmw('w_conv',{cur:r.currency,buy:moneyIn(cv.buy),sell:moneyIn(cv.sell),rate:cv.rate}):pmw(Number(f.floor)>0?'w_floor':'w_held',{cur:r.currency,bal:ma(r.currency,f.balance),floor:ma(r.currency,f.floor)})]);
  out.push([pmw('w_rail'),pmw(rl.method==='LOCAL'?'w_local':'w_swift',{clr:rl.clearing?' ('+rl.clearing+')':''})+' '+(rl.fee_charged?pmw('w_fee',{fee:moneyIn(rl.fee_charged)}):rl.fee_held?pmw('w_most',{fee:moneyIn(rl.fee_held)}):'')]);
  out.push([pmw('w_rule'),ru.by_code?(ru.note?plain(ru.note):pmw('w_code',{limit:lim})):!a?pmw('w_nobody'):lim?pmw('w_over',{limit:lim}):pmw('w_none')]);
  out.push([pmw('w_ok'),!a?pmw('w_noone'):a.decision!=='APPROVED'?pmw('w_reject',{who:a.by,when:stamp(a.at)}):ru.by_code?pmw('w_purser',{when:stamp(a.at)}):pmw('w_by',{who:whoSaid(a.by),how:a.method==='passkey'?pmw('w_passkey'):a.method,when:stamp(a.at)})]);
  if(r.replacement&&r.transfer)out.push([pmw('w_again'),pmw('w_repl',{why:r.transfer.failure_type||r.transfer.status})]);
  ${/* The executor's own words, in the page's language; a reason nobody translated yet says so, and stands in full in the record. */""}
  if(r.refused){const x=nx(r.refused);out.push([pmw('w_no'),L.lang==='nl'&&x===r.refused?pmw('w_no_en'):plain(x)])}
  return out}
${/** Every event of the engine, a page at a time; null without an engine, and on an answer that failed. */""}
async function allEvents(){const out=[];let after=0;try{for(let n=0;n<50;n++){const r=await api('/v1/engine/events?after='+after+'&limit=200',{bg:true});out.push(...(r.items||[]));const next=Number(r.next)||0;if((r.items||[]).length<200||next<=after)break;after=next}return out}catch(e){if(e instanceof Expired)throw e;return null}}
${/** Where the signatures of a waiting payment stand, from the engine's own record of it. ids: this person's approval keys. Pure. */""}
function sealStateOf(p,ids){const by=p&&p.cosigned_by||[],k=keyStep(p,ids);
  if(by.some((id)=>(ids||[]).includes(id)))return 'cosigned';if(k==='mine')return 'key';return by.length?'second':k==='other'?'other_key':'ask'}
${/** What the seal says after an approval was sent (sendApproval's result, ./approvalAnswer.ts). 'refused' only when Purser
 *  refused it or it came too late; a signature that is stored, or may be, is never called missing. Pure. */""}
function sealAfter(x,p,ids){const r=x.answer;
  if(r){if(r.status==='approved')return 'signed';if(r.status==='cosigned')return 'cosigned';if(r.status==='second_key')return 'key';return sealStateOf(p,ids)==='cosigned'?'cosigned':['refused','too_late'].includes(r.status)?'refused':'unknown'}
  if(['approved','executing','paid','failed'].includes(x.state))return 'signed';
  const now=sealStateOf(x.proposal,ids);return ['cosigned','key'].includes(now)?now:'unknown'}
${/** The seal of a payment that waits for a signature. to(state, asked): ask, signing, signed, refused, or one of the
 *  states between (cosigned, second, key, other_key, unknown: drawn as not complete); the words follow. so(part, mine):
 *  one of the two people signed, by the engine's own record of it (cosigned_by), so half of it is drawn and the rest stays
 *  blank; mine: that signature is the reader's, and the line about their keys says so. It is never told on a guess. */""}
function paySeal(sha,keys){const art=el('div','ps-art'),say=el('b','ps-say','');art.setAttribute('aria-hidden','true');let h=null,sigs='passkey',part=false,last=['ask'];
  const box=el('div','ps',[art,el('div','ps-w',[say,keys].filter(Boolean))]);box.id='pay-seal';
  box.so=(some,mine)=>{if(mine&&keys){keys.dataset.keys='did';keys.replaceChildren(pmw('keys_did'))}if(some!==part){part=some;box.dataset.part=String(some);box.to(...last)}};
  box.to=(state,asked,signatures)=>{last=[state,asked];if(signatures)sigs=signatures;box.dataset.state=state;say.textContent=pmw('seal_'+state);
    const o={sha,signatures:sigs,state:state==='signed'?'signed':state==='refused'&&asked&&asked!==sha?'refused':'waiting',part,asked};
    try{if(!h)h=PurserSeal.seal(art,o);else if(state==='signed')h.print(o);else h.set(o)}catch(e){art.hidden=true}};
  box.to('ask');return box}
${/** Which keys sign this person's approval, from the engine's own list of their passkeys (GET /v1/engine my_passkeys: a
 *  kind of 'hybrid' is one with a post-quantum key bound to it). Null when they have no approval key yet. Pure but for its nodes. */""}
function payKeysOf(eng,big){const ks=(eng&&eng.my_passkeys)||[],ok=ks.filter((k)=>!k.cooling_until&&!k.model_stopped),use=ok.length?ok:ks,on=use.filter((k)=>k.kind==='hybrid').length;
  if(!use.length)return null;if(on===use.length)return {k:'both'};if(on)return {k:'some',n:on,m:use.length};return {k:eng.require_hybrid&&eng.require_hybrid.enforced?'need':big?(big.required?'need_large':'large'):'one',off:true,...(big?{above:big.above}:{})}}
${/* plain: a practice payment, which needs no more than Face ID: nothing about a second key. */""}
function payKeys(eng,big,plain){const s=payKeysOf(eng,big);if(!s)return null;if(plain&&s.k==='one')return el('p','m ps-keys',pmw('keys_one').replace(/\. .*/,'.'));const p=el('p','m ps-keys',pmw('keys_'+s.k,{n:s.n,m:s.m,above:s.above&&ma('EUR',s.above)}));p.dataset.keys=s.k;
  if(s.off){const a=el('a','',pmw('keys_on'));a.href='#/settings?at=passkeys';p.append(' ',a)}return p}
${/** On a phone the button to sign is a scroll away: this bar holds the way to it in reach, with the amount and the payee. It
 *  signs nothing and opens no prompt: a tap brings the reader to the terms, and once those are in view to the card's own
 *  button below them. Face ID opens on that button only. Hidden while the card's button is on screen. */""}
${/** A payee's line with the account's ending kept whole: "IBAN …3000" never breaks between the dots and the digits. Pure but for its nodes. */""}
const whole=(s)=>{const m=/^(.*?)((?:IBAN )?(?:…|\.{2,}|•+ ?)[0-9A-Za-z]{2,}\S*|(?:ending|eindigt op) [0-9A-Za-z]{4}\b)(.*)$/.exec(s);return m?[m[1],el('span','nb',m[2]),m[3]].filter(Boolean):s};
function signBar(p,b,mine){const f=factsIn(p).facts||[],go=el('button','btn sign',pmw(mine?'bar_read':'bar_set'));go.type='button';
  const say=(k)=>f[k]?String(f[k][1]):'',bar=el('div','signbar',[el('div','sb-t',[el('b','num',say(0)),el('span','m',whole(say(1)))]),go]);
  b.bar=bar;go.setAttribute('aria-label',[go.textContent,say(0),say(1)].filter(Boolean).join(', '));let read=false;
  go.onclick=()=>{const card=b.closest('.pay');if(!read&&card){read=true;card.scrollIntoView({block:'start'});return}b.scrollIntoView({block:'center'});b.focus({preventScroll:true})};
  if(typeof IntersectionObserver==='function'){bar.hidden=true;const io=new IntersectionObserver((es)=>{if(!bar.isConnected){io.disconnect();return}bar.hidden=es[es.length-1].isIntersecting});io.observe(b)}
  return bar}
`;
