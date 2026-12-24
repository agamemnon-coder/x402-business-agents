// "Who decided this" (#/decided/{payment}; 24 Dec 2026): the record of one payment on one page that prints. Everything on it
// is the file's own (GET /v1/engine/proposals/{id}/decision, src/decision/record.ts): what was read and by what, what was
// proposed, which checks ran with which result and which release, which limit stood and who set it when, who signed or that
// nobody did, and what the bank answered. What the file does not hold is said as "not recorded", never filled in.
// The same bytes that are hashed on the page are the file that is downloaded, so its SHA-256 is the one a third party gets.
// Read only: it approves, files, pays and sends nothing. A supplier's words are text.
//
// trustCard: the two links on a payment's page (this record, and "Something went wrong", ./consoleCases.ts).

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const DECISION_WORDS = {
  en: {
    h: "Who decided this", lede: "One payment, from the records only. What is missing says so.", nr: "not recorded", back: "Back to the payment", print: "Print", dl: "Download the file",
    read: "Read", read_code: "Purser's own code read", read_model: "An AI model ({who}) read", read_e: "The electronic invoice ({who}) said", read_nr: "What read it is not recorded. The record holds", read_l: "{who} {no} of {vendor}, {amt}, on {at}.", inv: "invoice",
    prop: "Proposed", prop_l: "By {who}, on {at}. The company's rules were at version {v}.", chk: "Checked", c_invoice_checks: "Checks on the invoice", c_checker: "Checker agent", c_limit_check: "Limit check", c_other: "Held by {name}", c_failed: "Recorded: {name}",
    by_code: "by code", by_model: "by an AI model", res: "Result: {r}.", found: "Found: {list}.", clean: "Nothing found.", rel: "Version of the checks: {v}.",
    ppl: "By a person", acct: "Account {id}", ppl_l: "{who} {did} on {at}.", ppl_f: "{field}: from {from} to {to}.", ppl_n: "Their note: {note}", ppl_0: "This file holds no correction and no hold ended by a person.",
    lim: "Limit", lim_none: "No limit to pay alone was set, so every payment needed a signature.", lim_nr: "Purser used a limit, but who set it is not recorded in this file.",
    lim_signed: "Purser could pay up to {amt} by itself. {who} set that on {at}, with a passkey.", lim_practice: "Purser could pay practice invoices up to {amt} by itself. {who} switched that on, on {at}.", lim_default: "Purser could pay up to {amt} by itself. That is the default of a test company, from {at}. Nobody signed it.",
    dec: "Decided", d_code: "Nobody signed this payment. It was within the limit that {who} set on {at}.", d_code_default: "Nobody signed this payment. It was within the default limit of a test company, which nobody signed either.", d_code_nr: "Nobody signed this payment. Purser's code let it go within a limit; who set that limit is not recorded.",
    d_person: "{who} signed this exact payment on {at}, with a {how}.", d_rejected: "{who} said no to this payment on {at}.", d_open: "Nobody has decided yet.", passkey: "passkey",
    bank: "Bank", b_none: "The bank has given no answer that is recorded.", b_l: "{status} on {at}. Transfer {id}.", b_why: "Reason: {why}.", b_file: "The bank file was made on {at}. That is not an answer of the bank.", b_own: "Your bank statement, read on {at}: {status}.",
    miss: "Not recorded", m_reader: "what read the invoice", m_proposer: "who proposed the payment", m_checks: "the checks on the invoice", m_checks_release: "which version of the checks ran", m_limit: "who set the limit", m_limit_set_by: "the name of who set the limit", m_signer: "the name of who signed", m_bank: "the bank's answer", m_hold_end: "who ended a hold, and when", m_person: "the name of a person who changed something", m_later_rows: "the newest records: this payment has more than one file holds", miss_0: "Every question on this page has an answer in the records.",
    file: "The file", file_p: "Anyone can check this file without Purser: npm run dossier -- --verify <file>. Its SHA-256 is:", seal_ok: "The records in it are sealed.", seal_no: "The newest records are not sealed yet. Download the file again in a few minutes.", seal_none: "This company's records are not sealed, so the file proves less.",
    test: "Test money", card_h: "If someone asks about this payment", wrong: "Something went wrong", open_case: "Case is open", gone: "There is no record for this payment.",
  },
  nl: {
    h: "Wie besliste dit", lede: "Eén betaling, alleen uit de administratie. Wat ontbreekt, staat er als ontbrekend.", nr: "niet vastgelegd", back: "Terug naar de betaling", print: "Afdrukken", dl: "Bestand downloaden",
    read: "Gelezen", read_code: "De eigen code van Purser las", read_model: "Een AI-model ({who}) las", read_e: "De elektronische factuur ({who}) zei", read_nr: "Wat hem las, is niet vastgelegd. Er staat", read_l: "{who} {no} van {vendor}, {amt}, op {at}.", inv: "factuur",
    prop: "Voorgesteld", prop_l: "Door {who}, op {at}. De regels van het bedrijf waren toen versie {v}.", chk: "Gecontroleerd", c_invoice_checks: "Controles op de factuur", c_checker: "Controle-agent", c_limit_check: "Controle van de limiet", c_other: "Vastgehouden door {name}", c_failed: "Vastgelegd: {name}",
    by_code: "door code", by_model: "door een AI-model", res: "Uitkomst: {r}.", found: "Gevonden: {list}.", clean: "Niets gevonden.", rel: "Versie van de controles: {v}.",
    ppl: "Door een mens", acct: "Account {id}", ppl_l: "{who} {did} op {at}.", ppl_f: "{field}: van {from} naar {to}.", ppl_n: "Notitie: {note}", ppl_0: "In dit bestand staat geen verbetering en geen blokkade die een mens ophief.",
    lim: "Limiet", lim_none: "Er was geen limiet om alleen te betalen, dus elke betaling had een handtekening nodig.", lim_nr: "Purser gebruikte een limiet, maar wie die instelde staat niet in dit bestand.",
    lim_signed: "Purser mocht zelf tot {amt} betalen. {who} stelde dat in op {at}, met een passkey.", lim_practice: "Purser mocht oefenfacturen tot {amt} zelf betalen. {who} zette dat aan op {at}.", lim_default: "Purser mocht zelf tot {amt} betalen. Dat is de standaard van een testbedrijf, sinds {at}. Niemand tekende ervoor.",
    dec: "Besloten", d_code: "Niemand tekende voor deze betaling. Ze viel binnen de limiet die {who} op {at} instelde.", d_code_default: "Niemand tekende voor deze betaling. Ze viel binnen de standaardlimiet van een testbedrijf, en ook daar tekende niemand voor.", d_code_nr: "Niemand tekende voor deze betaling. De code van Purser liet haar gaan binnen een limiet; wie die instelde, is niet vastgelegd.",
    d_person: "{who} tekende op {at} voor precies deze betaling, met een {how}.", d_rejected: "{who} zei op {at} nee tegen deze betaling.", d_open: "Er is nog niets besloten.", passkey: "passkey",
    bank: "Bank", b_none: "Er is geen antwoord van de bank vastgelegd.", b_l: "{status} op {at}. Overboeking {id}.", b_why: "Reden: {why}.", b_file: "Het bankbestand is gemaakt op {at}. Dat is geen antwoord van de bank.", b_own: "Je bankafschrift, gelezen op {at}: {status}.",
    miss: "Niet vastgelegd", m_reader: "wat de factuur las", m_proposer: "wie de betaling voorstelde", m_checks: "de controles op de factuur", m_checks_release: "welke versie van de controles draaide", m_limit: "wie de limiet instelde", m_limit_set_by: "de naam van wie de limiet instelde", m_signer: "de naam van wie tekende", m_bank: "het antwoord van de bank", m_hold_end: "wie een blokkade ophief, en wanneer", m_person: "de naam van iemand die iets veranderde", m_later_rows: "de nieuwste regels: deze betaling heeft er meer dan in een bestand passen", miss_0: "Op elke vraag op deze pagina staat het antwoord in de administratie.",
    file: "Het bestand", file_p: "Iedereen kan dit bestand zonder Purser controleren: npm run dossier -- --verify <bestand>. De SHA-256 is:", seal_ok: "De regels erin zijn verzegeld.", seal_no: "De nieuwste regels zijn nog niet verzegeld. Download het bestand over een paar minuten opnieuw.", seal_none: "De administratie van dit bedrijf is niet verzegeld, dus het bestand bewijst minder.",
    test: "Testgeld", card_h: "Als iemand naar deze betaling vraagt", wrong: "Er ging iets mis", open_case: "Er loopt een zaak", gone: "Van deze betaling is geen vastlegging.",
  },
} as const;

/** What a person did: "did_" and the row's own name (src/decision/record.ts PersonLine), so no key is another page's too. */
export const PERSON_DID: { en: Record<string, string>; nl: Record<string, string> } = {
  en: { "did_ap.corrected": "corrected what was read", "did_ap.hold_cleared": "ended a hold", "did_ap.duplicate_cleared": "said it is no duplicate", "did_ap.words_released": "let the words that were flagged pass", "did_ap.clone_released": "said it is no copy of another invoice", "did_ap.clone_hold_released": "ended a hold for a possible copy", "did_ap.credit_accepted": "accepted a credit note", "did_ap.do_not_pay": "said not to pay it", "did_ap.read_again_asked": "had it read again", "did_ap.withdrawn": "withdrew the invoice", "did_ap.negotiated": "agreed other terms", "did_payment.hold_released": "let a held payment go", "did_payout.hold_released": "released money that was set aside", "did_transfer.closed_unsent": "closed a transfer that was never sent" },
  nl: { "did_ap.corrected": "verbeterde wat was gelezen", "did_ap.hold_cleared": "hief een blokkade op", "did_ap.duplicate_cleared": "zei dat het geen dubbele is", "did_ap.words_released": "liet de gemelde woorden door", "did_ap.clone_released": "zei dat het geen kopie van een andere factuur is", "did_ap.clone_hold_released": "hief een blokkade voor een mogelijke kopie op", "did_ap.credit_accepted": "accepteerde een creditnota", "did_ap.do_not_pay": "zei dat hij niet betaald moet worden", "did_ap.read_again_asked": "liet hem opnieuw lezen", "did_ap.withdrawn": "trok de factuur in", "did_ap.negotiated": "sprak andere voorwaarden af", "did_payment.hold_released": "liet een vastgehouden betaling gaan", "did_payout.hold_released": "gaf gereserveerd geld vrij", "did_transfer.closed_unsent": "sloot een overboeking die nooit is verstuurd" },
};

export const DECISION_JS = String.raw`
// --- Who decided this (24 Dec 2026; ./consoleDecision.ts) --------------------------------------------------------------
const DCW=` + json(DECISION_WORDS) + String.raw`;
const DCD=` + json(PERSON_DID) + String.raw`;
const dcw=(k,v)=>k==='did'?(DCD[NL?'nl':'en']['did_'+v]||String(v).replace(/[._]/g,' ')):vxw(DCW,k,v);
/** The record in lines: [label, [paragraphs]]. Pure (test/decision-page.test.ts): every value is the file's, a missing one "not recorded". */
function decisionLines(d,w,money,when){
  const nr=w('nr'),or=(x)=>x===null||x===undefined||x===''?nr:String(x),amt=(c,v)=>c&&v?money(c,v):nr,at=(x)=>x?when(x):nr,plain=(x)=>String(x).replace(/_/g,' '),out=[];
  out.push([w('read'),d.read.length?d.read.map((r)=>w('read_l',{who:(r.by==='code'?w('read_code'):r.by==='model'?w('read_model',{who:or(r.reader)}):r.by==='e_invoice'?w('read_e',{who:or(r.reader)}):w('read_nr'))+' '+w('inv'),no:or(r.invoice_no),vendor:or(r.vendor),amt:amt(r.currency,r.total),at:at(r.at)})):[nr]]);
  out.push([w('prop'),[d.proposed?w('prop_l',{who:or(d.proposed.by),at:at(d.proposed.at),v:or(d.proposed.policy_version)}):nr]]);
  out.push([w('chk'),d.checked.length?d.checked.map((c)=>{const found=c.findings.filter((f)=>f.level!=='info'&&f.level!=='ok'&&f.level!=='pass');
    return [(DCW.en['c_'+c.name]?w('c_'+c.name):w(c.result==='failed'?'c_failed':'c_other',{name:String(c.name).replace(/[._]/g,' ')}))+' ('+w(c.who==='model'?'by_model':'by_code')+'), '+at(c.at)+'.',w('res',{r:c.result?plain(c.result):nr}),c.name==='invoice_checks'?(found.length?w('found',{list:found.map((f)=>plain(f.code)).join(', ')}):w('clean')):c.reason?c.reason+(/[.!?]$/.test(c.reason)?'':'.'):'',c.who==='code'?w('rel',{v:c.release?c.release.slice(0,12):nr}):''].filter(Boolean).join(' ')}):[nr]]);
  // A correction names what was read before it, so the line above is never the last word on its own.
  out.push([w('ppl'),d.people.length?d.people.map((p)=>[w('ppl_l',{who:/^u_[\w-]+$/.test(p.by||'')?w('acct',{id:p.by}):or(p.by),did:w('did',p.what),at:at(p.at)}),...p.fields.map((f)=>w('ppl_f',{field:plain(f.field),from:or(f.from),to:or(f.to)})),p.note?w('ppl_n',{note:p.note}):''].filter(Boolean).join(' ')):[w('ppl_0')]]);
  const L=d.limit,lv={amt:amt(L.currency,L.amount),who:or(L.set_by),at:at(L.set_at)};
  out.push([w('lim'),[L.state==='none'?w('lim_none'):L.state==='not_recorded'?w('lim_nr'):w(L.how==='signed'?'lim_signed':L.how==='practice'?'lim_practice':'lim_default',lv)]]);
  const D=d.decided;
  out.push([w('dec'),[D.by==='code'?(L.state!=='set'?w('d_code_nr'):L.how==='test_default'?w('d_code_default'):w('d_code',lv)):D.by==='open'?w('d_open'):w(D.by==='rejected'?'d_rejected':'d_person',{who:or(D.who),at:at(D.at),how:D.method==='passkey'?w('passkey'):or(D.method)})]]);
  out.push([w('bank'),d.bank.length?d.bank.map((b)=>(b.from==='own_bank'?w(b.status==='file_made'?'b_file':'b_own',{at:at(b.at),status:plain(or(b.status))}):w('b_l',{status:or(b.status),at:at(b.at),id:or(b.transfer)}))+(b.why?' '+w('b_why',{why:b.why}):'')):[w('b_none')]]);
  out.push([w('miss'),d.not_recorded.length?d.not_recorded.map((k)=>w('m_'+k)):[w('miss_0')]]);
  return out}
/** Whether a signed checkpoint covers the file's newest row: 'ok', 'later' (not sealed yet) or 'none'. */
function sealState(f){const c=f.audit&&f.audit.checkpoint;if(!c)return 'none';const top=Math.max(0,...f.audit.rows.map((r)=>r.seq));return c.signature_valid&&c.matches_ledger&&c.entries>=top?'ok':'later'}
const hex256=async(text)=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map((b)=>b.toString(16).padStart(2,'0')).join('');
const printOnly=(cls)=>{document.body.classList.add(cls);const done=()=>{document.body.classList.remove(cls);removeEventListener('afterprint',done)};addEventListener('afterprint',done);window.print()};
async function decidedView(id){const onPage=running();
  title(dcw('h'));let f=null;
  // Raw, so that not one word of the file is translated on its way to the hash.
  try{f=JSON.parse(await (await api('/v1/engine/proposals/'+encodeURIComponent(id)+'/decision',{raw:true})).text()).file}catch(e){if(e instanceof Expired)throw e;if(!onPage())return;view().replaceChildren(head(dcw('h')),note(e.message||dcw('gone'),'bad'));return}
  const d=f.decision,text=JSON.stringify(f,null,1)+'\n',sha=await hex256(text),seal=sealState(f),p=d.payment;if(!onPage())return;
  const back=el('a','back',[ic('arrow-left'),' '+dcw('back')]);back.href='#/invoices/'+encodeURIComponent(d.read[0]&&d.read[0].invoice_id||id);
  const pr=btn(dcw('print')),save=btn(dcw('dl'),'primary','download');save.id='dc-save';pr.id='dc-print';
  pr.onclick=()=>printOnly('print-dec');save.onclick=()=>saveFile(new Blob([text],{type:'application/json;charset=utf-8'}),'purser-decision-'+String(p.proposal_id).replace(/[^\w-]+/g,'_')+'.json');
  const row=([k,ps])=>el('div','dc-row',[el('h2','',k),el('div','',ps.map((x)=>el('p','',x)))]);
  const hash=el('code','dc-hash',sha);hash.id='dc-sha';
  const page=el('div','dc',[head(dcw('h'),dcw('lede'),[pr,save]),
    el('p','dc-pay',[el('b','',p.currency&&p.amount?ma(p.currency,p.amount):dcw('nr')),' '+(p.payee||dcw('nr')),el('span','dc-test',dcw('test'))]),
    el('div','dc-rows',decisionLines(d,dcw,ma,stamp).map(row)),
    el('div','dc-row dc-file',[el('h2','',dcw('file')),el('div','',[el('p','',dcw('file_p')),hash,el('p','',dcw(seal==='ok'?'seal_ok':seal==='later'?'seal_no':'seal_none')),el('p','dc-id',p.proposal_id+(p.reference?', '+p.reference:''))])])]);
  view().replaceChildren(back,page)}
/** On a payment's page: its record, and the way to go when it was wrong. Nothing before there is a payment. */
function trustCard(id,who){if(!id)return null;
  const a=el('a','btn',dcw('h'));a.href='#/decided/'+encodeURIComponent(id);
  const may=who&&who.kind==='session'&&!who.demo&&(who.role==='owner'||(who.scopes||[]).includes('approve')||(who.scopes||[]).includes('ap'));let w=null;
  if(may){w=el('a','btn',dcw('wrong'));w.href='#/wrong/'+encodeURIComponent(id);w.id='pay-wrong'}
  const c=el('div','card panel dc-card',[el('h2','',dcw('card_h')),el('div','row2',[a,w].filter(Boolean))]);c.id='pay-trust';return c}
`;

export const DECISION_CSS = `
.dc-pay { font-size: 18px; margin: 0 0 20px; } .dc-pay b { font-size: 24px; margin-right: 8px; } .dc-test { color: var(--text); font-size: 14px; margin-left: 12px; border: 1px solid var(--border); border-radius: 6px; padding: 2px 8px; white-space: nowrap; }
.dc-row { display: grid; grid-template-columns: 150px minmax(0, 1fr); gap: 4px 24px; padding: 16px 0; border-top: 1px solid var(--border); } .dc-row h2 { font-size: 16px; margin: 0; } .dc-row p { font-size: 16px; line-height: 1.5; margin: 0 0 8px; overflow-wrap: anywhere; } .dc-row p:last-child { margin: 0; }
.dc { max-width: 820px; } .dc-hash { display: block; font-size: 14px; overflow-wrap: anywhere; margin: 0 0 8px; color: var(--text); }
@media (max-width: 760px) { .dc-row { grid-template-columns: minmax(0, 1fr); } }
@media print { body.print-dec * { visibility: hidden; } body.print-dec .dc, body.print-dec .dc * { visibility: visible; } body.print-dec .dc { --text: #000; --muted: #333; --border: #999; position: absolute; inset: 0 0 auto 0; z-index: 99; max-width: none; background: #fff; color: #000; } body.print-dec .dc .tools { display: none; } .dc-row { break-inside: avoid; } }
`;
