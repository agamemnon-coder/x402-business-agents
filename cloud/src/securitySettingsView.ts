// The company's Security settings in the console (#/security-settings; X-PLAN-098 to X-PLAN-104): one page. The three
// that matter most stand open; the rest is behind six lines: getting in, fraud, proof, alarms, your data, and the limits
// of agents and cards. It shows what the API answers and adds no rule of its own:
//   - the CFO policy's keys (src/policy/securitySettings.ts; GET and POST /v1/engine/policy/security), one change a
//     request. The engine decides what tightens (written at once) and what loosens (a fresh passkey check, which api()
//     asks for, then a signature over the exact change on /approve/{id}; src/policy/loosenWait.ts);
//   - the company's own settings (/v1/security/settings and ip-allowlist, /v1/evidence-sink): stricter at once, less
//     strict waits a day or for a second person (./looseningWait.ts), and the page says until when;
//   - what a setting leaves open stands under it only while it is off (X-PLAN-105);
//   - a copy of the company's data is checked on this device alone: nothing of the file is sent.
// Nothing here approves anything. Who may not change a setting sees it and cannot turn it; the API checks again.
// Elements only through el(), text as text. The words are here, English and Dutch beside each other.

/** Each policy key's title, what it does, and what it leaves open while it is off; [English, Dutch]. */
export const SS_KEYS: Readonly<Record<string, { h: readonly [string, string]; p?: readonly [string, string]; off?: readonly [string, string] }>> = {
  "approval.four_eyes_eur": { h: ["Two people sign large payments", "Twee mensen tekenen grote betalingen"], p: ["Above this amount one signature is not enough.", "Boven dit bedrag is één handtekening niet genoeg."], off: ["Off: one person can sign any amount.", "Uit: één persoon kan elk bedrag tekenen."] },
  "payee.callback_verify": { h: ["Call the supplier first", "Eerst de leverancier bellen"], p: ["A new or changed bank account gets nothing until someone called on a number you already had.", "Een nieuw of gewijzigd rekeningnummer krijgt niets tot iemand belde op een nummer dat je al had."], off: ["Off: a changed bank account can be paid without a call. Invoice fraud aims at exactly that.", "Uit: een gewijzigd rekeningnummer kan betaald worden zonder te bellen. Precies daar mikt factuurfraude op."] },
  "approval.policy_sod_eur": { h: ["Two people make a rule less strict", "Twee mensen maken een regel minder streng"], p: ["For a rule above this amount.", "Voor een regel boven dit bedrag."], off: ["Off: one person can make a rule less strict.", "Uit: één persoon kan een regel minder streng maken."] },
  "approval.anomaly_first_eur": { h: ["First payment to a new supplier", "Eerste betaling aan een nieuwe leverancier"], p: ["Above this amount it waits for a signature.", "Boven dit bedrag wacht die op een handtekening."], off: ["Off: a first payment only follows your normal limit.", "Uit: een eerste betaling volgt alleen je gewone limiet."] },
  "approval.anomaly_new_payee_eur": { h: ["Supplier you have paid for less than 30 days", "Leverancier die je korter dan 30 dagen betaalt"], p: ["Above this amount a payment waits for a signature.", "Boven dit bedrag wacht een betaling op een handtekening."], off: ["Off: a new supplier only follows your normal limit.", "Uit: een nieuwe leverancier volgt alleen je gewone limiet."] },
  "payee.cooling_hours": { h: ["Wait after a new or changed account", "Wachten na een nieuw of gewijzigd rekeningnummer"], p: ["So you have time to notice a wrong one.", "Zo heb je tijd om een verkeerd nummer op te merken."], off: ["Off: there is no waiting time.", "Uit: er is geen wachttijd."] },
  "payee.cooling_small_eur": { h: ["What may be paid while it waits", "Wat betaald mag worden zolang het wacht"] },
  "payee.vop": { h: ["Check the name at the bank", "De naam controleren bij de bank"], p: ["Is the account really this supplier's? If the bank says no, nothing is paid.", "Is de rekening echt van deze leverancier? Zegt de bank nee, dan wordt er niets betaald."], off: ["Off: nobody asks the supplier's bank whose account it is.", "Uit: niemand vraagt de bank van de leverancier van wie de rekening is."] },
  "payee.vop_not_possible": { h: ["When the bank cannot say", "Als de bank het niet kan zeggen"] },
  "approval.anomaly_multiple": { h: ["An unusual amount", "Een ongewoon bedrag"], p: ["This many times what you normally pay a supplier waits for a signature.", "Zo vaak wat je een leverancier normaal betaalt, wacht op een handtekening."], off: ["Off: an unusual amount only follows your normal limit.", "Uit: een ongewoon bedrag volgt alleen je gewone limiet."] },
  "approval.two_people_multiple": { h: ["A very unusual amount", "Een heel ongewoon bedrag"], p: ["This many times the normal amount needs two people.", "Zo vaak het normale bedrag vraagt twee mensen."], off: ["Off: an unusual amount never needs a second person by itself.", "Uit: een ongewoon bedrag vraagt op zichzelf nooit een tweede persoon."] },
  "approval.cooldown_minutes": { h: ["Time to cancel after signing", "Tijd om te annuleren na het tekenen"], p: ["The payment waits this long, so you can still stop it.", "De betaling wacht zo lang, dus je kunt hem nog stoppen."], off: ["Off: a signed payment leaves at once.", "Uit: een getekende betaling gaat meteen weg."] },
  "approval.pq_required": { h: ["A post-quantum signature too", "Ook een post-quantumhandtekening"], p: ["Every approval is signed with a second kind of key. It counts from the first one you add.", "Elke goedkeuring wordt ook met een tweede soort sleutel getekend. Dat telt vanaf de eerste die je toevoegt."], off: ["Off: the passkey signs alone.", "Uit: de passkey tekent alleen."] },
  "approval.pq_large_eur": { h: ["Large payments need it either way", "Grote betalingen vragen die altijd"], p: ["A payment a person signs above this amount needs both signatures, also when the rule above is off.", "Een betaling die iemand tekent boven dit bedrag vraagt beide handtekeningen, ook als de regel hierboven uit staat."], off: ["Off: a large payment only follows the rule above.", "Uit: een grote betaling volgt alleen de regel hierboven."] },
  "bank_key.quorum": { h: ["The bank key opens only with the co-signers", "De banksleutel gaat alleen open met de medeondertekenaars"], off: ["Off: Purser can use the bank key without them.", "Uit: Purser kan de banksleutel zonder hen gebruiken."] },
  "ap.alone_eur": { h: ["Paid without a signature, up to", "Betaald zonder handtekening, tot"], p: ["Every change of this amount needs a signature, a lower one too.", "Elke wijziging van dit bedrag vraagt een handtekening, een lagere ook."], off: ["Empty: every payment needs a signature.", "Leeg: elke betaling vraagt een handtekening."] },
  // The row itself: ./selfPayView.ts.
  "ap.self_pay": { h: ["Invoices that come by mail", "Facturen die per mail komen"], p: ["From a supplier you paid before: paid at once, and nobody has to press Pay. At any doubt it waits for you.", "Van een leverancier die je al eerder betaalde: meteen betaald, en niemand hoeft op Betaal te drukken. Bij elke twijfel wacht hij op jou."], off: ["Off: somebody presses Pay for every invoice.", "Uit: bij elke factuur drukt iemand op Betaal."] },
  cap: { h: ["{who} agent: most per payment", "{who}-agent: hoogstens per betaling"], off: ["Empty: this agent has no limit of its own.", "Leeg: deze agent heeft geen eigen limiet."] },
  per_tx: { h: ["{who} card: most per purchase", "Kaart van {who}: hoogstens per aankoop"] },
  monthly: { h: ["{who} card: most per month", "Kaart van {who}: hoogstens per maand"] },
};

export const SS_WORDS = {
  en: {
    title: "Security settings", lede: "Stricter starts at once. Less strict needs a signature first, or waits a day.", no_session: "Sign in to your own company with your passkey to see its security settings.", read_only: "Only an owner can change these.",
    three: "Start with these three", all3: "All three are on.", off1: "One of these three is not on.", off2: "Two of these three are not on.", off3: "None of these three is on.", more: "Everything else",
    tell: "Someone hears when a payment waits", tell_p: "On Slack or Teams, by e-mail or on a phone, outside Purser.", tell_0: "Nobody outside Purser hears it now.", tell_1: "One channel outside Purser hears it.", tell_n: "{n} channels outside Purser hear it.", tell_soon: "A new channel starts within a day.", tell_x: "Purser could not read who hears about payments. Reload the page.", add: "Add one", change: "Change", open: "Open", save: "Save", cancel: "Cancel",
    on: "On", off: "Off", unset: "Not set", hours: "{n} hours", days: "{n} days", minutes: "{n} minutes", times: "{n} times", hold: "Wait for a signature", allow: "Follow the normal limit", auto: "Once both are set up",
    amount: "Type an amount like 10000.00.", done: "Done. It holds now.", sign: "Less strict, so it is not on yet. It starts once it is signed.", sign_alone: "This needs a signature. Until then nothing changes.", sign_b: "Sign it", sign_cfo: "Your CFO can sign it.",
    access: "Getting in", access_s: "Passkeys, sign-outs, networks", fraud: "Fraud", fraud_s: "New suppliers, changed accounts, odd amounts", proof: "Proof", proof_s: "Co-signers and your own copy", alarms: "Alarms", alarms_s: "What is watched, and how it went", data: "Your data", data_s: "How long it stays, and copies", limits: "Limits for agents and cards", limits_s: "What they may spend",
    step: "Ask for the passkey again", step_p: "Before a sensitive change.", step_off: "Off: whoever has a stolen sign-in can change more without a passkey.",
    idle: "Sign out who does not use Purser", idle_p: "Everyone signs in again after 8 hours at most.", idle_0: "After 15 or 30 minutes, by role", idle_n: "After {n} minutes",
    net: "Where API keys work from", net_any: "From any network. People sign in from anywhere either way.", net_some: "Only from: {list}", net_f: "One network per line, like 203.0.113.0/24. Empty: any network.", net_b: "Networks for API keys",
    people: "People, roles and keys", sessions: "Where you are signed in",
    co: "Co-signers outside Purser", co_0: "None yet. With them, a large payment also needs a signature from a computer that is not Purser's. Purser sets them up with you.", co_n: "{n} co-signers. Above {amount}, {k} of them sign too.", co_bad: "Purser cannot check them now, so payments wait.",
    sink: "Your own copy of the proof", sink_0: "Off: nobody outside Purser has a copy. In storage of your own, Purser only adds to the record.", sink_n: "{n} records in {place}.", sink_from: "It starts on {at}, so another owner has time to notice.", sink_bad: "The last record did not arrive. Check the storage and its key.", sink_b: "Set it up", sink_rm: "Remove",
    s_endpoint: "Address, like https://s3.eu-central-1.amazonaws.com", s_bucket: "Bucket", s_region: "Region", s_prefix: "Folder (may be empty)", s_access_key_id: "Key id", s_secret_access_key: "Secret key", s_help: "Any storage that speaks S3. Give Purser a key that may only add files, and switch on Object Lock if you can.", s_done: "Set. Keep this code: with it you can check that a record is from Purser. It is shown once.", s_same: "The new key works and is in use.",
    wit: "Outside witness", wit_p: "Not there yet: somebody else who keeps an eye on the list of keys.",
    watch: "What Purser watches", watch_p: "Failed sign-ins, false messages and planted test accounts.", slo: "Your payments in the last 30 days", slo_0: "Nothing was paid yet.", slo_ok: "{n} went out, each exactly as approved.", slo_bad: "{n} of {all} did not match what was approved: {list}.", slo_twice0: "No bill was paid twice.", slo_twice: "Paid twice: {list}.", slo_rec0: "The books were not compared with the bank yet.", slo_rec: "The books were compared with the bank {n} times, without a difference.", slo_recbad: "The books and the bank differed in {n} of {all} comparisons.", slo_x: "Purser could not read this now.", up: "Is Purser up?", up_p: "Measured from outside Purser.",
    mail: "E-mail that brought no invoice", mail_p: "Deleted this long after someone said it was no invoice. If nobody looks at one, Purser asks the owners. Your books always stay.", dl: "Download everything", dl_p: "All records Purser keeps for you, in one file.", chk: "Check a copy", chk_p: "Choose a file you downloaded here. It stays on this device.", chk_b: "Choose the file", chk_ok: "This copy is whole: {n} records, and every link in the payment record and the ledger is right. The invoices themselves are not in this file.", chk_links: "Every link in the payment record ({log} lines) and the ledger ({led} lines) is right. This kind of file has no list of its pieces, so it cannot show whether the last lines or other records are missing or changed. The invoices themselves are not in it.", chk_bad: "This copy is not whole ({why}). Download a new one.", chk_no: "This is not a copy from Purser.", chk_run: "Checking…", chk_part: "a piece is missing or changed: {part}", chk_log: "the payment record breaks at line {n}", chk_led: "the ledger breaks at line {n}",
    where: "Where it is, and who gets it", where_p: "Every service, what it gets and how long each kind of data stays.",
  },
  nl: {
    title: "Beveiligingsinstellingen", lede: "Strenger gaat meteen in. Minder streng vraagt eerst een handtekening, of wacht een dag.", no_session: "Log met je passkey in bij je eigen bedrijf om de beveiligingsinstellingen te zien.", read_only: "Alleen een eigenaar kan dit wijzigen.",
    three: "Begin met deze drie", all3: "Alle drie staan aan.", off1: "Eén van deze drie staat niet aan.", off2: "Twee van deze drie staan niet aan.", off3: "Geen van deze drie staat aan.", more: "De rest",
    tell: "Iemand hoort het als een betaling wacht", tell_p: "Via Slack of Teams, per e-mail of op een telefoon, buiten Purser.", tell_0: "Buiten Purser hoort nu niemand het.", tell_1: "Eén kanaal buiten Purser hoort het.", tell_n: "{n} kanalen buiten Purser horen het.", tell_soon: "Een nieuw kanaal begint binnen een dag.", tell_x: "Purser kon niet lezen wie van betalingen hoort. Laad de pagina opnieuw.", add: "Toevoegen", change: "Wijzig", open: "Openen", save: "Opslaan", cancel: "Annuleer",
    on: "Aan", off: "Uit", unset: "Niet ingesteld", hours: "{n} uur", days: "{n} dagen", minutes: "{n} minuten", times: "{n} keer", hold: "Op een handtekening wachten", allow: "De gewone limiet volgen", auto: "Zodra beide er zijn",
    amount: "Typ een bedrag zoals 10000.00.", done: "Klaar. Het geldt nu.", sign: "Minder streng, dus het geldt nog niet. Het gaat in zodra het getekend is.", sign_alone: "Dit vraagt een handtekening. Tot dan verandert er niets.", sign_b: "Tekenen", sign_cfo: "Je CFO kan het tekenen.",
    access: "Toegang", access_s: "Passkeys, uitloggen, netwerken", fraud: "Fraude", fraud_s: "Nieuwe leveranciers, andere rekeningen, vreemde bedragen", proof: "Bewijs", proof_s: "Medeondertekenaars en je eigen kopie", alarms: "Alarmen", alarms_s: "Wat er bewaakt wordt, en hoe het ging", data: "Je gegevens", data_s: "Hoe lang ze blijven, en kopieën", limits: "Limieten voor agents en kaarten", limits_s: "Wat ze mogen uitgeven",
    step: "Opnieuw om de passkey vragen", step_p: "Vóór een gevoelige wijziging.", step_off: "Uit: met een gestolen inlog kan iemand meer wijzigen zonder passkey.",
    idle: "Uitloggen wie Purser niet gebruikt", idle_p: "Na uiterlijk 8 uur logt iedereen opnieuw in.", idle_0: "Na 15 of 30 minuten, per rol", idle_n: "Na {n} minuten",
    net: "Vanwaar API-sleutels werken", net_any: "Vanaf elk netwerk. Mensen loggen hoe dan ook overal in.", net_some: "Alleen vanaf: {list}", net_f: "Eén netwerk per regel, zoals 203.0.113.0/24. Leeg: elk netwerk.", net_b: "Netwerken voor API-sleutels",
    people: "Mensen, rollen en sleutels", sessions: "Waar je bent ingelogd",
    co: "Medeondertekenaars buiten Purser", co_0: "Nog geen. Met hen vraagt een grote betaling ook een handtekening van een computer die niet van Purser is. Purser stelt ze samen met je in.", co_n: "{n} medeondertekenaars. Boven {amount} tekenen er {k} mee.", co_bad: "Purser kan ze nu niet controleren, dus betalingen wachten.",
    sink: "Je eigen kopie van het bewijs", sink_0: "Uit: buiten Purser heeft niemand een kopie. In je eigen opslag voegt Purser alleen iets toe.", sink_n: "{n} regels in {place}.", sink_from: "Het begint op {at}, zodat een andere eigenaar het kan opmerken.", sink_bad: "De laatste regel kwam niet aan. Controleer de opslag en de sleutel.", sink_b: "Instellen", sink_rm: "Verwijder",
    s_endpoint: "Adres, zoals https://s3.eu-central-1.amazonaws.com", s_bucket: "Bucket", s_region: "Regio", s_prefix: "Map (mag leeg)", s_access_key_id: "Sleutel-id", s_secret_access_key: "Geheime sleutel", s_help: "Elke opslag die S3 spreekt. Geef Purser een sleutel die alleen bestanden mag toevoegen, en zet Object Lock aan als dat kan.", s_done: "Ingesteld. Bewaar deze code: daarmee controleer je dat een regel van Purser komt. Je ziet hem één keer.", s_same: "De nieuwe sleutel werkt en is in gebruik.",
    wit: "Getuige van buiten", wit_p: "Die is er nog niet: iemand anders die de lijst met sleutels in de gaten houdt.",
    watch: "Wat Purser bewaakt", watch_p: "Mislukte inlogpogingen, valse berichten en geplante testrekeningen.", slo: "Je betalingen van de laatste 30 dagen", slo_0: "Er is nog niets betaald.", slo_ok: "{n} gingen weg, elk precies zoals goedgekeurd.", slo_bad: "{n} van {all} klopten niet met wat is goedgekeurd: {list}.", slo_twice0: "Geen factuur is twee keer betaald.", slo_twice: "Twee keer betaald: {list}.", slo_rec0: "De boeken zijn nog niet met de bank vergeleken.", slo_rec: "De boeken zijn {n} keer met de bank vergeleken, zonder verschil.", slo_recbad: "De boeken en de bank verschilden bij {n} van de {all} vergelijkingen.", slo_x: "Purser kon dit nu niet lezen.", up: "Werkt Purser?", up_p: "Gemeten van buiten Purser.",
    mail: "E-mail zonder factuur", mail_p: "Wordt zo lang nadat iemand zei dat het geen factuur was, verwijderd. Kijkt niemand ernaar, dan vraagt Purser het de eigenaren. Je boeken blijven altijd.", dl: "Alles downloaden", dl_p: "Alles wat Purser voor je bewaart, in één bestand.", chk: "Een kopie controleren", chk_p: "Kies een bestand dat je hier downloadde. Het blijft op dit apparaat.", chk_b: "Kies het bestand", chk_ok: "Deze kopie is heel: {n} regels, en elke schakel in het betaalverslag en het grootboek klopt. De facturen zelf staan niet in dit bestand.", chk_links: "Elke schakel in het betaalverslag ({log} regels) en het grootboek ({led} regels) klopt. Dit soort bestand heeft geen lijst van zijn stukken. Of de laatste regels of andere gegevens ontbreken of veranderd zijn, zie je er dus niet aan. De facturen zelf staan er niet in.", chk_bad: "Deze kopie is niet heel ({why}). Download een nieuwe.", chk_no: "Dit is geen kopie van Purser.", chk_run: "Controleren…", chk_part: "een stuk ontbreekt of is veranderd: {part}", chk_log: "het betaalverslag breekt bij regel {n}", chk_led: "het grootboek breekt bij regel {n}",
    where: "Waar ze staan, en wie ze krijgt", where_p: "Elke dienst, wat die krijgt en hoe lang elk soort gegevens blijft.",
  },
} as const;

import { SELF_PAY_CSS, SELF_PAY_JS } from "./selfPayView.js";
const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
const keyWords = (l: 0 | 1) => Object.fromEntries(Object.entries(SS_KEYS).map(([k, w]) => [k, [w.h[l], w.p?.[l] ?? "", w.off?.[l] ?? ""]]));

/**
 * Whether a copy of the company's data (GET /v1/export, or the file "close the company" saves) is whole: every part is
 * the one its list names, and each line of the audit log and the ledger is hashed over the line before it, as
 * ./chains.ts does it before a restore. A file without that list (GET /v1/export) shows its links only: that its end or
 * another table was cut off cannot be seen in it, so the page does not call it whole. Runs in the page; test/cloud-restore.test.ts holds the two together.
 */
export const COPY_CHECK_JS = String.raw`
async function ssCopy(x){
  const sha=async(s)=>hexOf(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
  const jcs=(v)=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(jcs).join(',')+']':'{'+Object.keys(v).sort().map((k)=>JSON.stringify(k)+':'+jcs(v[k])).join(',')+'}';
  const parts=x&&x.manifest&&Array.isArray(x.manifest.parts)&&x.parts?x.manifest.parts:null,d=parts?{}:x;
  if(!parts&&!(d&&d.format==='purser-cloud-export/v2'&&Array.isArray(d.audit_rows)&&Array.isArray(d.ledger_entries)))return {no:true};
  let n=0;
  for(const p of parts||[]){const rows=x.parts[p.table+'-'+p.n];if(!Array.isArray(rows)||await sha(JSON.stringify(rows))!==p.sha256)return {why:'part',part:p.table};(d[p.table]=d[p.table]||[]).push(...rows)}
  if(parts&&!(d.audit_rows&&d.ledger_entries))return {why:'part',part:d.audit_rows?'ledger_entries':'audit_rows'};
  for(const v of Object.values(d))if(Array.isArray(v))n+=v.length;
  const chain=async(rows,why)=>{let i=0,was='0'.repeat(64);for(const [no,prev,own,body] of rows){i++;if(no!==i||prev!==was||await sha(prev+jcs(body))!==own)return {why,n:i};was=own}return null};
  try{
    return await chain([...d.audit_rows].sort((a,b)=>a.seq-b.seq).map((r)=>[r.seq,r.prev_hash,r.row_hash,{seq:r.seq,ts:r.ts,actor:r.actor,event:r.event,subject:r.subject,payload:JSON.parse(r.payload_json)}]),'log')
      ||await chain([...d.ledger_entries].sort((a,b)=>a.entry_id-b.entry_id).map((r)=>{const {prev_hash,entry_hash,...e}=JSON.parse(r.entry_json);return [e.entry_id===r.entry_id&&prev_hash===r.prev_hash&&entry_hash===r.entry_hash?e.entry_id:-1,r.prev_hash,r.entry_hash,e]}),'led')||{ok:true,n,list:!!parts,log:d.audit_rows.length,led:d.ledger_entries.length}
  }catch(e){return {no:true}}}
`;

/** Who hears now that a payment waits (GET /v1/alerts, /v1/chat-hooks): not a channel still in its first day, nor one Purser cannot send on. Null: not read. */
export const SS_HEARS_JS = String.raw`
function ssHears(a,h){if(!a||!h)return null;const wait=(a.pending||[]).map((x)=>x.id),c=a.channels||{};
  return {n:(a.targets||[]).filter((x)=>!x.pending&&c[x.channel]).length+(c.webhook&&!wait.includes('webhook.main')?1:0)+['slack','teams'].filter((k)=>h.hooks[k]&&h.hooks[k].status==='on'&&!wait.includes('chat.'+k)).length,soon:wait.some((x)=>x!=='evidence.main')}}
`;

export const SECURITY_SETTINGS_JS = String.raw`
${/* --- Security settings (#/security-settings; ./securitySettingsView.ts) ------------------------------------------------- */""}
const SS_W=` + json(SS_WORDS) + String.raw`;
const SS_K=` + json({ en: keyWords(0), nl: keyWords(1) }) + String.raw`;
function ssw(k,v){let s=SS_W[NL?'nl':'en'][k]??k;for(const [a,b] of Object.entries(v||{}))s=s.split('{'+a+'}').join(String(b));return s}
const ssOff=(v)=>v===''||v==='off'||v==='0'||v===false;
${/* A setting's title, what it does and what "off" leaves open: a card's or an agent's own name in the shared words. */""}
function ssText(key){const m=/^(?:cap|card)\.([^.]+)(?:\.(\w+))?$/.exec(key),w=SS_K[NL?'nl':'en'][m?m[2]||'cap':key];if(!w)return null;const who=m?m[1].charAt(0).toUpperCase()+m[1].slice(1):'';return w.map((x)=>x.split('{who}').join(who))}
const ssChoice=(key,c)=>c==='off'||c==='on'||c==='hold'||c==='allow'||c==='auto'?ssw(c):c==='0'?ssw('off'):key==='payee.cooling_hours'?ssw('hours',{n:c}):key==='approval.cooldown_minutes'?ssw('minutes',{n:c}):ssw('times',{n:c});
`+COPY_CHECK_JS+SS_HEARS_JS+SELF_PAY_JS+String.raw`
${/* A row with its message under it, and what it leaves open while it is off (say() again after a change). */""}
function ssRow(title,desc,control,o){o=o||{};const msg=el('div','');msg.setAttribute('role','status');const open=o.off?el('p','ss-off',o.off):null;
  const one=control instanceof Element&&control.classList.contains('btn'),row=el('div','ss-row',[settingsRow(title,desc||null,control,{for:o.for,cls:one?'set-sw-row':''}),open,msg]);if(o.id)row.id=o.id;row.say=(off)=>{if(open)open.hidden=!off};row.said=(...n)=>msg.replaceChildren(...n.filter(Boolean));return row}
const ssLink=(href,words)=>{const a=el('a','btn',words);a.href=href;if(/^https:/.test(href)){a.target='_blank';a.rel='noopener noreferrer'}return a};
${/* One policy setting: a switch or a list is sent as it is turned; an amount when Save is pressed. */""}
function ssPolicy(s,V,may,m,after){
  const w=ssText(s.key)||[s.label,'',''],id='ss-'+s.key.replace(/[^a-z0-9]/gi,'-'),onOff=s.kind==='choice'&&(s.choices||[]).join()==='off,on';let input,row,save=null;
  const show=(v)=>{if(onOff)input.checked=v==='on';else input.value=v;if(save)save.hidden=true;row.say(ssOff(v))};
  const send=async(to)=>{input.disabled=true;if(save)save.disabled=true;row.said();
    try{const r=await api('/v1/engine/policy/security',{method:'POST',body:{changes:[{key:s.key,to}]}});
      if(r.proposal){const a=el('a','btn primary',ssw('sign_b'));a.href='/approve/'+encodeURIComponent(r.proposal.id);
        row.said(note(ssw(s.key==='ap.alone_eur'?'sign_alone':'sign'),'warn'),m.scopes.includes('approve')||m.approves?el('div','row2',[a]):note(ssw('sign_cfo'),'info'))}
      else{V[s.key]=to;row.said(note(ssw('done'),'ok'))}}
    catch(e){if(e instanceof Expired)throw e;row.said(note(e.message||String(e),'bad'))}
    finally{input.disabled=!may;if(save)save.disabled=false;show(V[s.key]);after()}};
  if(onOff){input=settingsToggle(id,s.value==='on');input.onchange=()=>send(input.checked?'on':'off')}
  else if(s.kind==='choice'){input=el('select','field');for(const c of s.choices||[]){const o=el('option','',ssChoice(s.key,c));o.value=c;input.append(o)}input.onchange=()=>send(input.value)}
  else{input=el('input','field ss-amt');input.type='text';input.inputMode='decimal';input.autocomplete='off';input.maxLength=14;input.placeholder=ssw('unset');
    save=btn(ssw('save'),'primary');save.hidden=true;input.oninput=()=>{save.hidden=input.value.trim()===V[s.key]};
    save.onclick=()=>{const v=input.value.trim();if(v?!/^\d{1,12}\.\d{2}$/.test(v):s.kind!=='optional_money'){row.said(note(ssw('amount'),'bad'));input.focus();return}send(v)};input.onkeydown=(e)=>{if(e.key==='Enter'&&!save.hidden)save.click()}}
  input.id=id;input.dataset.key=s.key;input.disabled=!may;
  row=ssRow(w[0],w[1],save?[s.unit?el('span','ss-u',s.unit):null,input,save]:input,{for:id,off:w[2]});show(s.value);return row}
${/* One of the company's own settings: less strict may wait (202), and then the old value stands. */""}
function ssOwn(id,title,desc,input,o){
  const row=ssRow(title,desc,input,{for:id,off:o.off});input.id=id;
  input.onchange=async()=>{input.disabled=true;row.said();
    try{const r=await api(o.path||'/v1/security/settings',{method:'POST',body:o.body()});row.said(r.waiting?note(wtw('set',{at:wtAt(r.waiting.starts_at)}),'info'):note(ssw('done'),'ok'));o.got(r);if(r.waiting)o.waits()}
    catch(e){if(e instanceof Expired)throw e;o.got(null);row.said(note(e.message,'bad'))}finally{input.disabled=false}};
  return row}
const ssSelect=(list,value)=>{const s=el('select','field');for(const [v,l] of list){const o=el('option','',l);o.value=String(v);if(v===value)o.selected=true;s.append(o)}return s};
${/* The networks the company's API keys may call from: a list behind a button. */""}
function ssNetworks(cidrs,waits){let now=cidrs;
  const b=btn(ssw('change'),''),row=ssRow(ssw('net'),'\u00a0',b),desc=row.querySelector('.set-rd'),box=el('div','ss-form');box.hidden=true;row.append(box);
  const say=()=>{desc.textContent=now.length?ssw('net_some',{list:now.join(', ')}):ssw('net_any')};say();
  b.onclick=()=>{const ta=el('textarea','field');ta.rows=4;ta.value=now.join('\n');ta.spellcheck=false;const go=btn(ssw('save'),'primary'),no=btn(ssw('cancel'),''),close=()=>{box.hidden=true;b.hidden=false;b.focus()};
    no.onclick=close;go.onclick=async()=>{go.disabled=true;row.said();try{const r=await api('/v1/security/ip-allowlist',{method:'POST',body:{cidrs:ta.value.split(/[\s,]+/).filter(Boolean)}});
      if(r.waiting){row.said(note(wtw('set',{at:wtAt(r.waiting.starts_at)}),'info'));waits()}else{now=r.cidrs;say();row.said(note(ssw('done'),'ok'))}close()}catch(e){if(e instanceof Expired)throw e;row.said(note(e.message,'bad'))}finally{go.disabled=false}};
    box.replaceChildren(fld(ssw('net_f'),ta),el('div','row2',[go,no]));box.hidden=false;b.hidden=true;ta.focus()};
  return row}
${/* The copy outside Purser (/v1/evidence-sink): where it goes and whether the last record arrived; set and removed here. */""}
function ssSink(sink,waits,after){let now=sink;
  const set=btn('',''),rm=btn(ssw('sink_rm'),'danger'),row=ssRow(ssw('sink'),'\u00a0',[set,rm]),desc=row.querySelector('.set-rd'),box=el('form','ss-form');box.hidden=true;row.append(box);
  const place=(s)=>s.bucket+(s.prefix?'/'+s.prefix:''),bad=()=>now&&now.last_status!==null&&!(now.last_status>=200&&now.last_status<300)&&now.last_status!==412;
  const say=()=>{set.textContent=ssw(now?'change':'sink_b');rm.hidden=!now;desc.textContent=!now?ssw('sink_0'):[ssw('sink_n',{n:now.objects_written,place:place(now)}),now.active_from?ssw('sink_from',{at:stamp(now.active_from)}):''].filter(Boolean).join(' ');desc.classList.toggle('ss-open',!now);if(bad())row.said(note(ssw('sink_bad'),'bad'));after(!!now)};say();
  const read=async()=>{now=(await api('/v1/evidence-sink')).sink;say()};
  rm.onclick=async()=>{rm.disabled=true;row.said();try{const r=await api('/v1/evidence-sink',{method:'DELETE'});if(r.waiting){row.said(note(wtw('set',{at:wtAt(r.waiting.starts_at)}),'info'));waits()}else{await read();row.said(note(ssw('done'),'ok'))}}catch(e){if(e instanceof Expired)throw e;row.said(note(e.message,'bad'))}finally{rm.disabled=false}};
  set.onclick=()=>{const f={};for(const k of ['endpoint','bucket','region','prefix','access_key_id','secret_access_key']){const i=el('input','field');i.autocomplete='off';i.spellcheck=false;i.maxLength=300;if(k==='secret_access_key')i.type='password';i.required=k!=='prefix';if(now&&typeof now[k]==='string'&&k!=='access_key_id')i.value=now[k];f[k]=i}
    const go=btn(ssw('save'),'primary'),no=btn(ssw('cancel'),''),close=()=>{box.hidden=true;box.replaceChildren();set.hidden=false};go.type='submit';no.onclick=()=>{close();set.focus()};
    box.onsubmit=async(ev)=>{ev.preventDefault();go.disabled=true;row.said();try{const r=await api('/v1/evidence-sink',{method:'POST',body:Object.fromEntries(Object.entries(f).map(([k,i])=>[k,i.value.trim()]))});close();await read();
      row.said(note(ssw(r.signing_secret?'s_done':'s_same'),'ok'),r.signing_secret?el('code','cmd',r.signing_secret):null)}catch(e){if(e instanceof Expired)throw e;row.said(note(e.message,'bad'))}finally{go.disabled=false}};
    box.replaceChildren(el('p','',ssw('s_help')),...Object.entries(f).map(([k,i])=>fld(ssw('s_'+k),i)),el('div','row2',[go,no]));box.hidden=false;set.hidden=true;f.endpoint.focus()};
  return row}
${/* What the company's own ledger says of its last 30 days (GET /v1/engine/slo). Pure. */""}
function ssSlo(r){if(!r)return [[ssw('slo_x'),true]];const a=r.approval_correctness,b=r.reconciliation,p=r.pay_once,d=b.with_differences.length;
  return [a.executed?a.misses.length?[ssw('slo_bad',{n:a.misses.length,all:a.executed,list:a.misses.join(', ')}),true]:[ssw('slo_ok',{n:a.executed})]:[ssw('slo_0')],
    p.paid_twice.length?[ssw('slo_twice',{list:p.paid_twice.join(', ')}),true]:a.executed?[ssw('slo_twice0')]:null,
    d?[ssw('slo_recbad',{n:d,all:b.runs}),true]:b.runs?[ssw('slo_rec',{n:b.runs})]:a.executed?[ssw('slo_rec0')]:null].filter(Boolean)}
function ssCheck(){const f=el('input','');f.type='file';f.accept='.json,application/json';f.hidden=true;f.id='ss-copy';const b=btn(ssw('chk_b'),''),row=ssRow(ssw('chk'),ssw('chk_p'),b);row.append(f);b.onclick=()=>f.click();
  f.onchange=async()=>{const file=f.files[0];f.value='';if(!file)return;b.disabled=true;row.said(note(ssw('chk_run'),'info'));
    try{let x=null;try{x=JSON.parse(await file.text())}catch(e){}const r=x?await ssCopy(x):{no:true};
      row.said(r.ok?note(ssw(r.list?'chk_ok':'chk_links',r),r.list?'ok':'info'):note(r.no?ssw('chk_no'):ssw('chk_bad',{why:ssw('chk_'+r.why,{n:r.n,part:r.part})}),'bad'))}finally{b.disabled=false}};
  return row}
${/* What is encrypted (./consoleEncrypted.ts): a screen of its own, so the security settings do not carry its words. */""}
async function encryptedView(){return encryptedPage()}
async function securitySettingsView(){const onPage=running();
  title(ssw('title'));const m=await me();
  if(!CFG.engine||m.kind!=='session'||m.demo){if(!onPage())return;view().replaceChildren(head(ssw('title')),note(ssw('no_session'),'bad'));return}
  const owner=m.scopes.includes('admin'),mine=owner,get=(p,on)=>on?api(p).catch((e)=>{if(e instanceof Expired)throw e;return null}):Promise.resolve(null);
  const [eng,area,own,net,sink,alerts,hooks,slo,first]=await Promise.all([engineStatus().catch(()=>null),api('/v1/engine/policy/security'),get('/v1/security/settings',mine),get('/v1/security/ip-allowlist',mine),get('/v1/evidence-sink',mine),get('/v1/alerts',mine),get('/v1/chat-hooks',mine),get('/v1/engine/slo',true),waitCard(m)]);
  if(!onPage())return;
  const V={},S1={};for(const g of area.groups)for(const s of g.settings){V[s.key]=s.value;S1[s.key]=s}
  const wait=el('div','');const waits=async(c)=>{c=c||await waitCard(m);wait.replaceChildren(...(c&&c.querySelector('.wt-l')?[c]:[]))};await waits(first);
  const lead=el('p','ss-lead');let hears=null,out=!!(sink&&sink.sink);
  const seen=()=>{const alone=!!(eng&&eng.continuity&&eng.continuity.checks&&eng.continuity.checks.two_approvers===false),off=[alone||ssOff(V['approval.four_eyes_eur']),ssOff(V['payee.callback_verify']),hears===0].filter(Boolean).length;lead.textContent=hears===null?'':ssw(off?'off'+off:'all3');
    for(const [k,on] of [['payee.cooling_small_eur','payee.cooling_hours'],['payee.vop_not_possible','payee.vop']])if(R[k])R[k].hidden=ssOff(V[on])};
  const R={},pol=(...keys)=>keys.filter((k)=>S1[k]).map((k)=>R[k]=ssPolicy(S1[k],V,mine,m,seen));
  const settings=(id)=>(area.groups.find((g)=>g.id===id)||{settings:[]}).settings.map((s)=>s.key);
  ${/* Who hears of a payment: counted from what the API says, never guessed when it did not answer (then, and for who may not see it, nothing is said of the three together). */""}
  let tell=null;if(mine){const who=ssHears(alerts,hooks);hears=who&&who.n;
    tell=ssRow(ssw('tell'),(hears?ssw(hears===1?'tell_1':'tell_n',{n:hears}):ssw('tell_p'))+(who&&who.soon?' '+ssw('tell_soon'):''),ssLink('#/connections?at=alerts',ssw(hears?'change':'add')),{id:'ss-tell',off:ssw(hears===null?'tell_x':'tell_0')});tell.say(!hears)}
  const top=settingsCard([...pol('approval.four_eyes_eur','payee.callback_verify'),tell],{id:'ss-three',cls:'ss-card'});
  const got=(k,i,set)=>(r)=>{if(r)own[k]=r[k];set(own[k]);i.blur&&0};
  const access=[];
  if(own){const st=settingsToggle('ss-step',own.step_up),sr=ssOwn('ss-step',ssw('step'),ssw('step_p'),st,{off:ssw('step_off'),body:()=>({step_up:st.checked}),got:got('step_up',st,(v)=>{st.checked=!!v;sr.say(!v)}),waits});sr.say(!own.step_up);
    const idle=ssSelect([0,15,10,5].map((n)=>[n,n?ssw('idle_n',{n}):ssw('idle_0')]),own.idle_minutes);
    access.push(sr,ssOwn('ss-idle',ssw('idle'),ssw('idle_p'),idle,{body:()=>({idle_minutes:Number(idle.value)}),got:got('idle_minutes',idle,(v)=>{idle.value=String(v)}),waits}))}
  if(net)access.push(ssNetworks(net.cidrs,waits));access.push(...pol('approval.policy_sod_eur'));
  if(mine)access.push(ssRow(ssw('people'),'',ssLink('#/settings?at=people',ssw('open'))));access.push(ssRow(ssw('sessions'),'',ssLink('#/settings?at=sessions',ssw('open'))));
  const co=area.cosigners,tier=co&&co.tiers[co.tiers.length-1],wit=ssRow(ssw('wit'),ssw('wit_p'));
  const proof=[...pol('approval.pq_required','approval.pq_large_eur'),sink?ssSink(sink.sink,waits,(on)=>{out=on}):null,ssRow(ssw('co'),!co?ssw('co_0'):!co.stands||!tier?ssw('co_bad'):ssw('co_n',{n:co.count,amount:ma(co.currency,co.tiers[0].above),k:co.tiers[0].sign})),...pol('bank_key.quorum'),wit].filter(Boolean);
  const sl=ssRow(ssw('slo'),'');sl.id='ss-slo';sl.append(el('ul','plain ss-slo',ssSlo(slo).map(([x,bad])=>el('li',bad?'bad':'',x))));
  const alarms=[sl,ssRow(ssw('watch'),ssw('watch_p'),ssLink('#/security',ssw('open'))),ssRow(ssw('up'),ssw('up_p'),ssLink('https://purseragent.com/status',ssw('open')))];
  const data=[];if(own){const md=ssSelect([30,14,7].map((n)=>[n,ssw('days',{n})]),own.mail_days);data.push(ssOwn('ss-mail',ssw('mail'),ssw('mail_p'),md,{body:()=>({mail_days:Number(md.value)}),got:got('mail_days',md,(v)=>{md.value=String(v)}),waits}))}
  if(mine)data.push(ssRow(ssw('dl'),ssw('dl_p'),ssLink('#/settings?at=data',ssw('open'))),ssCheck());data.push(ssRow(ssw('where'),ssw('where_p'),ssLink('#/records/data',ssw('open'))));
  const fraud=pol('approval.anomaly_first_eur','approval.anomaly_new_payee_eur','payee.cooling_hours','payee.cooling_small_eur','payee.vop','payee.vop_not_possible','approval.anomaly_multiple','approval.two_people_multiple','approval.cooldown_minutes');
  const limits=pol(...settings('agent_limits'),...settings('card_limits'));
  const fold=(id,rows)=>{if(!rows.length)return null;const d=settingsFold(el('div','ss-h',[el('b','',ssw(id)),el('span','',ssw(id+'_s'))]),null,[el('div','ss-in',rows)]);d.id='ss-'+id;return d};
  seen();
  const top1=head(ssw('title'),ssw('lede'));top1.classList.add('ss-head');
  view().replaceChildren(top1,wait,mine?'':note(ssw('read_only'),'info'),el('div','lab',[el('h2','',ssw('three'))]),lead,top,ssSelf(area,eng,V,mine,m),el('div','lab',[el('h2','',ssw('more'))]),el('div','ss-folds',[fold('access',access),fold('fraud',fraud),fold('proof',proof),fold('alarms',alarms),fold('data',data),fold('limits',limits)]));
}
function securitySettingsCard(m){
  if(!CFG.engine||!m||m.kind!=='session')return null;
  const a=el('a','btn primary',[ic('shield-check'),t('cs.ss.card_open')]);a.href='#/security-settings';a.id='ss-open';
  return settingsCard([settingsRow(t('cs.ss.card_h'),t('cs.ss.card_lede'),a)],{id:'security-settings'})}
`;

export const SECURITY_SETTINGS_CSS = `
.signed-in #view .ss-card, .signed-in #view .ss-folds { max-width: 760px; }
.signed-in #view .ss-head h1 { overflow-wrap: anywhere; hyphens: auto; }
.signed-in #view .ss-lead { margin: 0 0 12px; }
:root:root body.signed-in #view #ss-three { padding: 4px 0; } :root:root body.signed-in #view #ss-three > .ss-row { margin: 0; }
.signed-in #view .ss-folds { border-bottom: 1px solid var(--border); }
.ss-h { display: grid; gap: 2px; padding: 10px 0; } .signed-in #view .ss-h > span { font-weight: 400; }
.ss-row[hidden], .ss-row [hidden] { display: none !important; }
.ss-row + .ss-row { border-top: 1px solid var(--border); }
.signed-in #view .ss-row > .set-row { border-top: 0; } .signed-in #view .ss-in .set-row { padding-left: 0; padding-right: 0; }
.signed-in #view .ss-row :is(.set-rd, .ss-h span) { font-size: 15px; } .signed-in #view .ss-row .set-rt { font-size: 16px; }
.signed-in #view .ss-row > :is(p, form, ul, div:not(.set-row)) { margin: -6px 22px 16px; } .signed-in #view .ss-in .ss-row > * { margin-left: 0; margin-right: 0; } .signed-in #view .ss-row > :empty { display: none; }
:root:root body #view .ss-off, :root:root body #view .ss-slo .bad { color: var(--warn); font-weight: 560; }
.signed-in #view .ss-row :is(.field, .btn) { min-height: 44px; font-size: 16px; } .signed-in #view input.ss-amt { width: 140px; text-align: right; }
.ss-form { display: grid; gap: 12px; max-width: 520px; } .ss-form .field { width: 100%; }
` + SELF_PAY_CSS;
