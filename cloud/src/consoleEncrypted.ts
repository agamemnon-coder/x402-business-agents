// "What is encrypted" in the console (24 Dec 2026; #/encrypted, linked from Settings, Security): one page for an owner that
// shows what ./encryptedView.ts counted just now (GET /v1/security/encrypted), and nothing it did not count.
//
// - A count that could not be made is said to be not counted, and then the page never says that all is encrypted.
// - A value that does not open is said first, with what Purser does about it: it is not used.
// - What stays readable is on the same page, always: the page is no promise about what it leaves out.
// ./securitySettingsView.ts opens it (encryptedView); it is a screen with a file of its own, loaded when it is opened. Elements only through el(), text as text. Both languages' words are here.

export const ENCRYPTED_WORDS = {
  en: {
    h: "What is encrypted", card: "How much of your company's data is encrypted, counted now, and what stays readable.", open: "Show it",
    lede: "Counted in your company's records just now. Purser encrypts these with keys, and can open them to do its work.",
    owner: "Only an owner of the company sees this page.",
    s_all: "All of this is encrypted, and the ones Purser tried just now opened.", s_empty: "There is nothing here to encrypt yet.",
    s_waits1: "1 value is still readable in the database. Below it says why.", s_waits: "{n} values are still readable in the database. Below it says why.",
    s_uncounted: "Not everything could be counted now.",
    s_broken1: "1 encrypted value did not open. Purser does not use it, and makes no payment from it.", s_broken: "{n} encrypted values did not open. Purser does not use them, and makes no payment from them.",
    s_away: "The key is not available now. What is encrypted does not open until it is back.", s_away_own: "Your company's own key refuses Purser now. What is encrypted does not open until you give Purser access again.",
    s_none: "This Purser Cloud has no key yet, so Purser encrypts nothing here.",
    key_purser: "Your company has its own data keys. They are locked with a key of Purser.", key_company: "Your company's data keys are locked with your own key, at your own provider.",
    k_files: "Invoices and documents", k_files_s: "Supplier invoices, received e-mail, the archive, and exports that are ready.",
    k_texts: "Texts in your agents' records", k_texts_s: "What was read from an invoice, full account numbers, bank files, corrections, and messages between agents.",
    k_scans: "The text of scanned invoices", k_scans_s: "What was read from a photo or a scan of an invoice.",
    k_record_keys: "Keys of the AI's own words", k_record_keys_s: "What the AI models were asked and answered is encrypted beside the audit log. These are the keys to it.",
    k_papers: "Your company form", k_papers_s: "The registration number, the address and the owners' names.",
    k_asks: "Requests through the API", k_asks_s: "What was asked exactly, such as a new supplier's account number, and its fingerprint.",
    k_secrets: "Keys to other services", k_secrets_s: "Linked accounts, webhook secrets and addresses for alerts.",
    k_check: "Purser's check of your company", k_check_s: "Names, the registration number and the sanctions check. Locked with a key of Purser itself, because Purser must keep it after you leave.",
    n_encrypted: "{n} encrypted", n_none: "Nothing yet", n_readable: "{n} still readable", n_broken: "{n} did not open", n_uncounted: "Not counted now", n_older: "Older ones: not counted yet",
    w_daily: "The daily job encrypts these.", w_switch: "These wait until Purser converts your company's records.", w_engine: "Your company's engine encrypts these as it works.", w_never: "These were written before there was a key for them. That record cannot be rewritten, so they stay readable.", w_key: "These wait until this Purser Cloud has a key.",
    tried: "Purser opens the newest of each kind to see that they open. It shows none of them.",
    a_h: "Fingerprints of account numbers", a_s: "Purser compares accounts by a fingerprint. A fingerprint is not encryption.",
    a_keyed: "{n} made with a key of your company", a_plain: "{n} without a key", a_plain_s: "Whoever has the database can check a guessed account number against a fingerprint without a key.", a_none: "None yet", a_uncounted: "Not counted now",
    r_h: "What stays readable in the database", r_s: "Purser does not encrypt these itself. The storage they are in is encrypted by Cloudflare.",
    r_books: "Supplier names, invoice numbers, amounts, dates, and what the portal shows of an invoice. Purser searches and adds them up.",
    r_signed: "What was signed, with the exact amount. It must stay exactly as it was signed, or the signature no longer fits.",
    r_signed_accounts: "The full account number in a signed request to add or change a supplier.",
    r_own_account: "The number of your own bank account.",
    r_people: "Names and e-mail addresses of the people who sign in.",
    r_contacts: "Phone numbers and e-mail addresses of suppliers, for calling them back about a new account.",
    r_agreement: "Who signed the pilot agreement, and their role.",
    r_agents: "Disputes, what your agents were told to work on, and which AI model said what.",
    r_notes: "Reasons and notes that people type, such as why a payment was let through.",
    r_file_names: "File names, and the names files are stored under. One can spell a supplier's name.",
    r_answers: "Answers kept for a day for a repeated request, changes that wait for an owner, and the report of a trial.",
    r_test_bank: "The test bank's own records, with the account numbers it pays.",
    r_history: "The audit log and the security events.",
    at: "Counted at {when}", again: "Count again",
  },
  nl: {
    h: "Wat is versleuteld", card: "Hoeveel van de gegevens van je bedrijf versleuteld is, nu geteld, en wat leesbaar blijft.", open: "Bekijk het",
    lede: "Zojuist geteld in de gegevens van je bedrijf. Purser versleutelt deze met sleutels, en kan ze openen om zijn werk te doen.",
    owner: "Alleen een eigenaar van het bedrijf ziet deze pagina.",
    s_all: "Dit is allemaal versleuteld, en wat Purser zojuist probeerde ging open.", s_empty: "Er is hier nog niets te versleutelen.",
    s_waits1: "1 waarde is nog leesbaar in de database. Hieronder staat waarom.", s_waits: "{n} waarden zijn nog leesbaar in de database. Hieronder staat waarom.",
    s_uncounted: "Niet alles kon nu geteld worden.",
    s_broken1: "1 versleutelde waarde ging niet open. Purser gebruikt die niet en doet er geen betaling mee.", s_broken: "{n} versleutelde waarden gingen niet open. Purser gebruikt ze niet en doet er geen betaling mee.",
    s_away: "De sleutel is nu niet beschikbaar. Wat versleuteld is, gaat niet open tot die terug is.", s_away_own: "De eigen sleutel van je bedrijf weigert Purser nu. Wat versleuteld is, gaat niet open tot je Purser weer toegang geeft.",
    s_none: "Deze Purser Cloud heeft nog geen sleutel, dus Purser versleutelt hier niets.",
    key_purser: "Je bedrijf heeft eigen gegevenssleutels. Die zitten op slot met een sleutel van Purser.", key_company: "De gegevenssleutels van je bedrijf zitten op slot met je eigen sleutel, bij je eigen aanbieder.",
    k_files: "Facturen en documenten", k_files_s: "Facturen van leveranciers, ontvangen e-mail, het archief, en exports die klaarstaan.",
    k_texts: "Teksten in de gegevens van je agents", k_texts_s: "Wat uit een factuur gelezen is, volledige rekeningnummers, bankbestanden, correcties, en berichten tussen agents.",
    k_scans: "De tekst van gescande facturen", k_scans_s: "Wat uit een foto of scan van een factuur gelezen is.",
    k_record_keys: "Sleutels van wat de AI zei", k_record_keys_s: "Wat de AI-modellen gevraagd is en wat ze antwoordden, staat versleuteld naast het auditlog. Dit zijn de sleutels daarvan.",
    k_papers: "Het formulier van je bedrijf", k_papers_s: "Het registratienummer, het adres en de namen van de eigenaren.",
    k_asks: "Verzoeken via de API", k_asks_s: "Wat er precies gevraagd is, zoals het rekeningnummer van een nieuwe leverancier, en de vingerafdruk daarvan.",
    k_secrets: "Sleutels van andere diensten", k_secrets_s: "Gekoppelde accounts, webhookgeheimen en adressen voor meldingen.",
    k_check: "Pursers controle van je bedrijf", k_check_s: "Namen, het registratienummer en de sanctiecontrole. Op slot met een sleutel van Purser zelf, omdat Purser dit moet bewaren nadat je weggaat.",
    n_encrypted: "{n} versleuteld", n_none: "Nog niets", n_readable: "{n} nog leesbaar", n_broken: "{n} ging niet open", n_uncounted: "Nu niet geteld", n_older: "Oudere: nog niet geteld",
    w_daily: "De dagelijkse taak versleutelt deze.", w_switch: "Deze wachten tot Purser de gegevens van je bedrijf omzet.", w_engine: "De engine van je bedrijf versleutelt deze terwijl hij werkt.", w_never: "Deze zijn geschreven toen er nog geen sleutel voor was. Die gegevens kunnen niet herschreven worden, dus ze blijven leesbaar.", w_key: "Deze wachten tot deze Purser Cloud een sleutel heeft.",
    tried: "Purser opent de nieuwste van elke soort om te zien dat ze opengaan. Het laat er geen zien.",
    a_h: "Vingerafdrukken van rekeningnummers", a_s: "Purser vergelijkt rekeningen met een vingerafdruk. Een vingerafdruk is geen versleuteling.",
    a_keyed: "{n} gemaakt met een sleutel van je bedrijf", a_plain: "{n} zonder sleutel", a_plain_s: "Wie de database heeft, kan een geraden rekeningnummer vergelijken met een vingerafdruk zonder sleutel.", a_none: "Nog geen", a_uncounted: "Nu niet geteld",
    r_h: "Wat leesbaar blijft in de database", r_s: "Deze versleutelt Purser niet zelf. De opslag waar ze in staan is versleuteld door Cloudflare.",
    r_books: "Namen van leveranciers, factuurnummers, bedragen, datums, en wat het portaal van een factuur laat zien. Purser zoekt erin en telt ze op.",
    r_signed: "Wat getekend is, met het precieze bedrag. Dat moet precies zo blijven als het getekend is, anders klopt de handtekening niet meer.",
    r_signed_accounts: "Het volledige rekeningnummer in een getekend verzoek om een leverancier toe te voegen of te wijzigen.",
    r_own_account: "Het nummer van je eigen bankrekening.",
    r_people: "Namen en e-mailadressen van de mensen die inloggen.",
    r_contacts: "Telefoonnummers en e-mailadressen van leveranciers, om ze terug te bellen over een nieuwe rekening.",
    r_agreement: "Wie de pilotovereenkomst getekend heeft, en in welke functie.",
    r_agents: "Geschillen, waar je agents aan moesten werken, en welk AI-model wat zei.",
    r_notes: "Redenen en notities die mensen typen, zoals waarom een betaling door mocht.",
    r_file_names: "Bestandsnamen, en de namen waaronder bestanden bewaard worden. Daar kan de naam van een leverancier in staan.",
    r_answers: "Antwoorden die een dag bewaard worden voor een herhaald verzoek, wijzigingen die op een eigenaar wachten, en het verslag van een proef.",
    r_test_bank: "De eigen gegevens van de testbank, met de rekeningnummers die hij betaalt.",
    r_history: "Het auditlog en de beveiligingsmeldingen.",
    at: "Geteld op {when}", again: "Tel opnieuw",
  },
} as const;

/** The words of its card in Settings, apart, so that Settings does not load the page's. */
const cardOf = (lang: "en" | "nl") => { const { h, card, open } = ENCRYPTED_WORDS[lang]; return { h, card, open }; };
const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

export const ENCRYPTED_JS = String.raw`
${/* --- What is encrypted (#/encrypted; ./consoleEncrypted.ts) ------------------------------------------------------------- */""}
const EC_W=` + json(ENCRYPTED_WORDS) + String.raw`;
const ecw=(k,v)=>{let s=EC_W[NL?'nl':'en'][k]??EC_W.en[k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s};
const ecn=(n)=>Number(n).toLocaleString(NL?'nl-NL':'en-GB');
${/* What stands above everything: the worst thing first, and "all" only when every kind was counted, nothing waits and what was tried opened. */""}
function ecSaid(r){
  const sum=(f)=>r.kinds.reduce((n,k)=>n+(k[f]||0),0),broken=sum('does_not_open'),waits=sum('readable');
  if(r.key.state==='away')return [ecw(r.key.whose==='company'?'s_away_own':'s_away'),'bad'];
  if(broken)return [ecw(broken===1?'s_broken1':'s_broken',{n:ecn(broken)}),'bad'];
  if(r.key.state==='none')return [ecw('s_none'),'warn'];
  const open=[];if(waits)open.push(ecw(waits===1?'s_waits1':'s_waits',{n:ecn(waits)}));
  if(r.kinds.some((k)=>k.encrypted===null||k.readable===null))open.push(ecw('s_uncounted'));
  if(open.length)return [open.join(' '),'warn'];
  return sum('encrypted')?[ecw('s_all'),'ok']:[ecw('s_empty'),'info']}
function ecRow(id,title,sub,counts,more){
  const row=el('li','ec-row',[el('div','ec-t',[el('h3','',title),el('p','ec-s',sub)]),el('div','ec-n',[...counts.map(([text,tone,icon])=>el('span','ec-c '+tone,[ic(icon),text])),more?el('p','ec-s',more):null])]);row.id='ec-'+id;return row}
function ecKind(k){
  const c=[];
  if(k.does_not_open)c.push([ecw('n_broken',{n:ecn(k.does_not_open)}),'bad','octagon-x']);
  if(k.readable)c.push([ecw('n_readable',{n:ecn(k.readable)}),'warn','triangle-alert']);
  if(k.encrypted)c.push([ecw('n_encrypted',{n:ecn(k.encrypted)}),'ok','circle-check']);
  if(k.encrypted===null||k.readable===null)c.push([ecw(k.encrypted?'n_older':'n_uncounted'),'warn','clock']);
  if(!c.length)c.push([ecw('n_none'),'none','circle-minus']);
  return ecRow(k.id,ecw('k_'+k.id),ecw('k_'+k.id+'_s'),c,k.waits_for?ecw('w_'+k.waits_for):null)}
function ecAccounts(a){
  const c=[];if(!a)c.push([ecw('a_uncounted'),'warn','clock']);
  else{if(a.plain)c.push([ecw('a_plain',{n:ecn(a.plain)}),'warn','triangle-alert']);if(a.keyed)c.push([ecw('a_keyed',{n:ecn(a.keyed)}),'ok','circle-check']);if(!c.length)c.push([ecw('a_none'),'none','circle-minus'])}
  return ecRow('accounts',ecw('a_h'),ecw('a_s'),c,a&&a.plain?ecw('a_plain_s'):null)}
async function encryptedPage(){const onPage=running();
  title(ecw('h'));const m=await me();
  if(!SET_SEE.ownerHere(m)){if(!onPage())return;view().replaceChildren(head(ecw('h')),note(ecw('owner'),'info'));return}
  const r=await api('/v1/security/encrypted');if(!onPage())return;
  const [said,tone]=ecSaid(r),top=note(said,tone);top.id='ec-said';top.setAttribute('role','status');
  const again=btn(ecw('again'));again.id='ec-again';again.onclick=()=>{again.disabled=true;encryptedPage().then(()=>{const b=document.getElementById('ec-again');if(b)b.focus()}).catch((e)=>{again.disabled=false;if(e instanceof Expired)throw e;top.replaceWith(note(e.message||String(e),'bad'))})};
  const kinds=el('ul','ec',[...r.kinds.map(ecKind),ecAccounts(r.accounts)]);
  const stays=el('ul','ec-stays',r.stays_readable.map((k)=>el('li','',ecw('r_'+k))));
  const list=el('section','card panel ec-card',[el('p','ec-key',[ic('key-round'),ecw(r.key.whose==='company'?'key_company':'key_purser')]),kinds,el('p','ec-s',ecw('tried'))]);
  if(r.key.state==='none')list.querySelector('.ec-key').remove();
  view().replaceChildren(head(ecw('h'),ecw('lede'),[again]),top,list,
    el('section','card panel ec-card',[el('h2','',ecw('r_h')),el('p','ec-s',ecw('r_s')),stays]),el('p','ec-s ec-at',ecw('at',{when:stamp(r.counted_at)})))}
const EC_CARD=` + json({ en: cardOf("en"), nl: cardOf("nl") }) + String.raw`;
function encryptedCard(){const w=EC_CARD[NL?'nl':'en'],a=el('a','btn',w.open);a.href='#/encrypted';a.id='ec-open';return settingsCard([settingsRow(w.h,w.card,a)],{id:'encrypted'})}
`;

export const ENCRYPTED_CSS = `
.ec-card{margin-top:16px}
.ec-s{color:var(--muted);font-size:14px;line-height:1.5}
.ec-key{display:flex;gap:8px;align-items:flex-start;margin:0 0 4px}.ec-key .ic{flex:none;margin-top:3px;color:var(--muted)}
.ec{list-style:none;margin:0 0 12px;padding:0}
.ec-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,300px);gap:8px 24px;padding:14px 0;border-top:1px solid var(--border)}
.ec-row h3{margin:0;font-size:15px;line-height:1.4}.ec-row p{margin:2px 0 0}
.ec-n{display:flex;flex-direction:column;gap:4px;align-items:flex-start}
.ec-c{display:inline-flex;gap:8px;align-items:flex-start;font-size:14px;line-height:1.45;font-variant-numeric:tabular-nums}.ec-c .ic{flex:none;margin-top:2px}
.ec-c.ok .ic{color:var(--ok)}.ec-c.warn .ic{color:var(--warn)}.ec-c.bad{color:var(--bad)}.ec-c.none{color:var(--muted)}
.ec-stays{margin:10px 0 0;padding-left:20px}.ec-stays li{margin:6px 0}
.ec-at{margin-top:12px}
@media (max-width:700px){.ec-row{grid-template-columns:minmax(0,1fr)}}
`;
