// "Security events" on Settings (24 Dec 2026): the pages and the notices say "every owner was told", and the event was
// written, but no page showed it. A signed-in owner reads here what GET /v1/security/events answers for their own
// company: what happened, when and by whom. It only reads: nothing here changes or removes an event. Text goes in as
// text through el(); an event this list does not know is shown as it is named, never left out.
import { NOTICE_WORDS } from "./ownerNotice.js";

/** The Dutch of every notice (./ownerNotice.ts NOTICE_WORDS); test/console-security-events.test.ts holds the two equal in kinds. */
const NL: Record<string, string> = {
  "records.proof_made": "Er is één bestand gemaakt met al het bewijs van een periode: betalingen, namen en bankgegevens",
  "invoice.correction_set_aside": "Een eigenaar legde de correctie van een leverancier opzij",
  "company.exported": "Alles wat Purser voor het bedrijf bewaart is geëxporteerd",
  "own_bank.file_thrown_away": "Een eigenaar legde vast dat een betaalbestand nooit is geüpload en wordt weggegooid",
  "mail.nobody_looked": "E-mails aan je factuuradres wachten tot iemand ernaar kijkt",
  "mail.no_room": "E-mails aan je factuuradres gaan terug: geen ruimte meer",
  "service.announced": "Er verandert iets in wie de gegevens van je bedrijf verwerkt",
  "person.data_copied": "Een eigenaar maakte een kopie van iemands gegevens",
  "key_check.asked": "Iemand in een gesprek werd om de sleutel gevraagd",
  "key_check.here": "Een collega gaf zijn sleutel in een gesprek",
  "key_check.none": "Er kwam geen sleutel in een gesprek",
  "key_check.not_me": "Iemand in een gesprek zei een collega te zijn, en was het niet",
  "cfo.leaves": "De CFO wordt over 72 uur verwijderd",
  "cfo.leaves_stopped": "De CFO wordt niet verwijderd",
  "cfo.leaves_done": "De CFO is verwijderd",
  "cfo.none_left": "Er is geen CFO meer: de eigenaars keuren goed",
  "approval_key.pq_recovery_requested": "Een post-kwantumsleutel is kwijt",
  "approval_key.pq_recovery_confirmed": "Een verloren post-kwantumsleutel wordt vervangen",
  "approval_key.pq_recovery_cancelled": "Een verloren post-kwantumsleutel wordt niet vervangen",
  "key.ended_with_passkey": "API-sleutels zijn gestopt, omdat een passkey van wie ze maakte is verwijderd",
  "books.feed_refused": "De boeken van je bedrijf in Purser Cloud staan stil: wat de eigen engine schrijft, wordt geweigerd",
  "books.feed_changed": "Regels in de boeken van je bedrijf zijn niet wat Pursers engine schreef",
  "payments.record_refused": "De bankpoort hield een betaling tegen: de gegevens van je bedrijf zijn ouder dan de laatste die hij zag",
  "payments.record_accepted": "Purser zette de gegevens van je bedrijf terug uit een kopie, en betalen kan vanaf daar weer",
  "books.repaired": "Purser zette de boeken van je bedrijf terug naar wat de engine schreef",
  "security.loosening_waits": "Eén persoon maakte een instelling minder streng: dat wacht een dag, of op een tweede persoon",
  "security.loosening_confirmed": "Een tweede persoon bevestigde een wijziging die een regel minder streng maakt: die is ingegaan",
  "security.loosening_stopped": "Een wijziging die iets minder streng maakt is gestopt voordat die inging",
  "security.loosening_dropped": "Een wijziging die wachtte klopte niet meer en is niet gedaan",
  "notary.device_registered": "Er is een Purser OS-laptop aan je bedrijf toegevoegd",
  "notary.device_reenrol_requested": "Iemand vroeg om een verloren laptop weer toe te laten: dat wacht op een tweede persoon, of drie dagen",
  "notary.device_reenrolled": "Een laptop die kwijt was is weer toegelaten",
  "notary.device_reenrol_cancelled": "Het weer toelaten van een verloren laptop is gestopt",
  "notary.device_recovered": "Een laptop is teruggezet of hersteld, buiten zijn gewone controles om",
  "notary.measurement_withdrawn": "Een versie die laptops mogen draaien is ingetrokken",
  "security.flow_key_made": "Er is een sleutel gemaakt voor flows in een ander programma",
  "security.device_lost": "Een laptop is als verloren gemeld en is buitengesloten",
  "policy.waits": "De getekende wijziging maakt een betaalregel minder streng: die wacht een dag, of op een tweede persoon",
  "guard.alert": "Een alarm in je bedrijf, van Sentinel Guard",
  "passkey.unusual_use": "Een passkey tekende op een ongewone manier",
  "approval.one_browser": "Twee mensen tekenden één betaling in dezelfde browser",
  "session.new_place": "Iemand logde in met een browser of vanuit een land dat nog niet eerder is gebruikt",
  "platform.act_waits": "Purser vroeg om een wijziging voor je bedrijf: die gaat over een dag in",
  "platform.act_started": "Een wijziging die Purser voor je bedrijf vroeg, is ingegaan",
  "platform.act_stopped": "Een wijziging die Purser voor je bedrijf vroeg, is gestopt",
  "platform.act_dropped": "Een wijziging die Purser voor je bedrijf vroeg, is niet gedaan",
  "company.quota_raised": "Purser laat je bedrijf een paar dagen lang meer mensen en sleutels toevoegen",
  "guard.lift_wait": "Iemand vroeg om vrij te geven wat een alarm stopte",
  "incident.opened": "Er is een datalek opgeschreven in het register van je bedrijf",
  "incident.decided": "Er is een besluit genomen over een datalek in het register van je bedrijf",
  "incident.breach_notice": "Een datalek bij Purser raakt gegevens van je bedrijf",
  "incident.breach_more": "Er is meer bekend over het datalek bij Purser dat gegevens van je bedrijf raakt",
  "incident.clock_moved": "De uren om een datalek in het register van je bedrijf te melden eindigen nu op een ander moment",
  "agent.model_changed": "Een agent draait nu op een ander model",
  "access_review.due": "De controle van de toegang is aan de beurt",
  "digest.monthly": "Je maandrapport",
  "digest.mail_off": "De e-mail met het maandrapport is uitgezet",
  "digest.mail_on": "De e-mail met het maandrapport is aangezet",
  "evidence.revealed": "Wat een agent achter een betaling is gevraagd, is getoond",
  "invoice.not_paid": "Iemand zei dat een factuur niet is betaald",
  "invoice.hold_cleared": "Een eigenaar controleerde een vastgehouden factuur en ging verder",
  "invoice.debit_released": "Een eigenaar laat een rekening betalen die de leverancier volgens eigen zeggen incasseert",
  "own_account.set": "De eigen bankrekening van het bedrijf voor bankbestanden is ingesteld",
  "supplier_contact.added": "Er is een contactpersoon toegevoegd aan de stamgegevens van een leverancier",
  "supplier_contact.erased": "De contactpersoon van een leverancier is gewist",
  "own_bank.check_cleared": "Een eigenaar legde vast dat een regel op een bankafschrift bij de bank is gecontroleerd",
  "passkey.enrolled": "Er is een passkey toegevoegd",
  "passkey.removed": "Er is een passkey verwijderd",
  "approval_key.added": "Er is een goedkeuringssleutel toegevoegd",
  "policy.signed": "Een wijziging van de regels is met de passkey ondertekend",
  "approval_key.replaced": "Een goedkeuringssleutel is vervangen",
  "approval_key.removed": "Een goedkeuringssleutel is verwijderd",
  "approval_key.revoke_pending": "Een goedkeuringssleutel van voor een herstel is nog niet ingetrokken",
  "approval_key.refused": "Een nieuwe goedkeuringssleutel is geweigerd",
  "approval_key.unusual_use": "Een goedkeuringssleutel is op een ongewone manier gebruikt",
  "approval_key.model_stopped": "Een goedkeuringssleutel is gestopt: de FIDO Alliance meldt dat deze soort onveilig is",
  "approval_key.vetoed": "Een goedkeuringssleutel in de wachttijd is door iemand anders gestopt",
  "approval.voided": "Goedkeuringen van een gestopte sleutel moeten opnieuw worden ondertekend",
  "approval.refused_cooling_off": "Een goedkeuring met een sleutel in de wachttijd is geweigerd",
  "security_key.added": "Er is een beveiligingssleutel toegevoegd",
  "security_key.removed": "Iemand heeft de eigen beveiligingssleutel verwijderd",
  "security_key.stopped": "Een beveiligingssleutel van voor een update is uitgezet: de persoon voegt hem opnieuw toe",
  "security_settings.tightened": "Een beveiligingsinstelling is strenger gemaakt",
  "security_settings.change_proposed": "Een wijziging van een beveiligingsinstelling wacht op de passkey van de CFO",
  "starter_link.renewed": "Purser maakte een nieuwe startlink voor je bedrijf; de oudere werkt niet meer",
  "recovery.requested": "Er is een herstel van een eigenaar aangevraagd",
  "recovery.issued": "Er is een herstelsleutel voor een eigenaar uitgegeven",
  "recovery.completed": "Het herstel van een eigenaar is afgerond",
  "recovery.cancelled": "Het herstel van een eigenaar is vanuit het bedrijf geannuleerd",
  "key.created": "Er is een API-sleutel gemaakt",
  "person.deactivated": "Een persoon is gedeactiveerd: de sessies en sleutels zijn gestopt",
  "person.reactivated": "Een gedeactiveerde persoon is weer actief",
  "person.name_left": "Een persoon is gewist, maar namen van API-sleutels of voorgestelde wijzigingen noemen diegene nog: kijk ze na",
  "person.role_changed": "De rol van een persoon is gewijzigd: de sessies en sleutels zijn gestopt",
  "person.contact_corrected": "De naam of het e-mailadres van een persoon is verbeterd",
  "change.proposed": "Een API-sleutel stelde een wijziging voor die op de passkey van een eigenaar wacht",
  "change.confirmed": "Een door een API-sleutel voorgestelde wijziging is met de passkey van een eigenaar bevestigd",
  "change.rejected": "Een door een API-sleutel voorgestelde wijziging is geweigerd",
  "security.ip_allowlist_set": "De netwerken waarvandaan de API-sleutels mogen werken, zijn ingesteld",
  "security.ip_allowlist_cleared": "De lijst met toegestane netwerken voor de API-sleutels is leeggemaakt",
  "security.passkey_aaguids_set": "De modellen waarmee goedkeuringssleutels mogen worden gemaakt, zijn ingesteld",
  "security.passkey_aaguids_cleared": "De lijst met modellen voor goedkeuringssleutels is leeggemaakt",
  "key.revoked": "Een API-sleutel is ingetrokken",
  "payments.stopped": "Alle betalingen zijn gestopt",
  "batch.line_removed": "Een betaling is uit een batch gehaald voordat die was ondertekend",
  "payments.started": "De betalingen zijn weer gestart met een goedkeur-passkey",
  "payment.cancelled": "Een goedgekeurde betaling is geannuleerd voordat hij werd betaald",
  "confirmation.undelivered": "De bevestiging van een goedkeuring bereikte niemand: de betaling wordt vastgehouden",
  "confirmation.partly_undelivered": "De bevestiging van een goedkeuring bereikte niet elk adres voor meldingen",
  "payment.hold_released": "Een betaling die op de bevestiging wachtte, is vrijgegeven",
  "alert.target_added": "Er is een adres voor goedkeurmeldingen toegevoegd",
  "alert.target_removed": "Een adres voor goedkeurmeldingen is verwijderd",
  "alert.target_confirmed": "Een nieuw adres voor meldingen is door een tweede eigenaar bevestigd",
  "webhook.secret_changed": "Het ondertekeningsgeheim van de webhook van het bedrijf is gewijzigd",
  "webhook.set": "De ondertekende webhook van het bedrijf is ingesteld of gewijzigd",
  "webhook.removed": "De ondertekende webhook van het bedrijf is verwijderd",
  "chat_hook.set": "Een webhook voor Slack of Teams is ingesteld of gewijzigd",
  "chat_hook.removed": "Een webhook voor Slack of Teams is verwijderd",
  "security.step_up_on": "Opnieuw vragen voor gevoelige wijzigingen is aangezet",
  "security.step_up_off": "Opnieuw vragen voor gevoelige wijzigingen is uitgezet",
  "security.session_shorter": "Ongebruikte inlogs eindigen eerder",
  "security.session_longer": "Ongebruikte inlogs eindigen later",
  "security.mail_days_more": "E-mail zonder factuur gaat later weg",
  "security.mail_days_fewer": "E-mail zonder factuur gaat eerder weg",
  "audit.checkpoint_reset": "De controlepunten in het logboek van het bedrijf zijn opnieuw begonnen",
  "approval_key.logged": "Een gebeurtenis met een goedkeuringssleutel is in het sleutellogboek geschreven",
  "keylog.alarm": "Het sleutellogboek van het bedrijf gaf een alarm",
  "approval_log.alarm": "Het logboek van goedkeuringen klopt niet, of er staat een goedkeuring in zonder goede handtekening",
  "keylog.key_rotated": "De sleutel die het sleutellogboek ondertekent, is gewijzigd",
  "evidence_sink.set": "De bewijsopslag van het bedrijf is ingesteld of gewijzigd",
  "evidence_sink.removed": "De bewijsopslag van het bedrijf is verwijderd",
  "pilot.agreement_recorded": "Purser heeft je ondertekende pilotovereenkomst vastgelegd",
  "pilot.agreement_withdrawn": "Purser heeft de vastlegging van je pilotovereenkomst ingetrokken: er komen geen nieuwe eigen facturen binnen",
  "pilot.settings_changed": "Het platform wijzigde de sandbox-instellingen van de pilot",
  "pilot.ending": "Je pilot met Purser eindigt binnenkort",
  "pilot.ended": "Je pilot met Purser is geëindigd",
  "pilot.closed": "Je pilot met Purser is gesloten en de gegevens worden verwijderd",
  "identity.linked": "Er is een account gekoppeld aan het inloggen van een persoon",
  "identity.unlinked": "Een account dat aan het inloggen van een persoon was gekoppeld, is losgemaakt",
  "sandbox.reset": "De sandbox van het bedrijf is leeggemaakt",
  "ask.switched_on": "Ask Purser is voor het bedrijf aangezet",
  "ask.switched_off": "Ask Purser is voor het bedrijf uitgezet",
  "question.no_other": "Iemand zei dat er geen andere verbeterde factuur meer komt van een leverancier",
  "question.not_same": "Iemand zei dat twee facturen van een leverancier twee verschillende zijn, nadat om een verbeterde was gevraagd",
  "bill_call.noted": "Iemand noteerde een telefoontje met een leverancier over een tegengehouden factuur",
  "bill_call.withdrawn": "Een notitie dat een rekening niet van de leverancier is, is ingetrokken",
  "bill_call.refused": "Een notitie van een telefoontje met een leverancier is geweigerd",
  "auditor_link.made": "Er is een leeslink naar de goedkeuringen gemaakt voor een accountant van buiten",
  "auditor_link.revoked": "De link van een accountant van buiten is beëindigd",
  "company.closed": "Het bedrijf is afgesloten",
};

export type EventWords = Readonly<Record<string, readonly [string, string]>>;
/** What happened, as [English, Dutch]: every notice, and the events that are written without one. */
export const EVENT_WORDS: EventWords = {
  ...Object.fromEntries(Object.entries(NOTICE_WORDS).map(([kind, en]) => [kind, [en, NL[kind] ?? en] as const])),
  "export.staged": ["An export of the company's data was prepared", "Een export van de gegevens van het bedrijf is klaargezet"],
  "export.downloaded": ["An export of the company's data was downloaded", "Een export van de gegevens van het bedrijf is gedownload"],
  "ask.answer": ["Ask Purser answered a question", "Ask Purser beantwoordde een vraag"],
  "ask.tool": ["Ask Purser looked something up in the company's data", "Ask Purser zocht iets op in de gegevens van het bedrijf"],
  "terms.accepted": ["The terms were accepted, before the company was opened", "De voorwaarden zijn geaccepteerd, voordat het bedrijf openging"],
  "own_read.consent_given": ["An owner ticked that Purser and Claude may read the company's uploaded invoices", "Een eigenaar zette de vink dat Purser en Claude de geüploade facturen van het bedrijf mogen lezen"],
  "own_read.consent_withdrawn": ["An owner withdrew that permission: no new invoice comes in with it", "Een eigenaar trok die toestemming in: er komt geen nieuwe factuur meer mee binnen"],
  "privacy.accepted": ["A person accepted the privacy statement", "Een persoon accepteerde de privacyverklaring"],
  "mail.forwarding_confirmation": ["Gmail asked to confirm forwarding invoices to Purser", "Gmail vroeg om het doorsturen van facturen naar Purser te bevestigen"],
  "company.offboarded": ["The company was closed", "Het bedrijf is afgesloten"],
  "export.ended_by_erasure": ["A prepared export ended because a person in it was erased", "Een klaargezette export is vervallen omdat een persoon erin is gewist"],
  "flow.document_handed_in": ["A flow in another program handed in a file", "Een flow in een ander programma leverde een bestand aan"],
  "console.pages_set": ["The pages in the menu were changed", "De pagina's in het menu zijn gewijzigd"],
};

export const EVENTS_CARD_WORDS = {
  en: { h: "Security events", lede: "What happened to your company's access, keys and settings, newest first. Owners read it here.", by: "by {who}", you: "you", none: "Nothing yet.", older: "Show older ones", failed: "The events could not be read: {error}" },
  nl: { h: "Beveiligingsgebeurtenissen", lede: "Wat er met de toegang, sleutels en instellingen van je bedrijf gebeurde, de nieuwste eerst. Eigenaren lezen het hier.", by: "door {who}", you: "jij", none: "Nog niets.", older: "Toon oudere", failed: "De gebeurtenissen konden niet worden gelezen: {error}" },
} as const;

const json = (x: unknown): string => JSON.stringify(x).replace(/</g, "\\u003c");
/** By language first, so the portal sends a page the words of its own language alone (./parts/page.ts sameShape). */
const inLanguage = (i: 0 | 1, more: EventWords) => Object.fromEntries(Object.entries({ ...EVENT_WORDS, ...more }).map(([kind, w]) => [kind, w[i]]));

export const EVENTS_CSS = String.raw`
.sev{list-style:none;margin:0;padding:0}.sev li{padding:.6rem 0;border-top:1px solid var(--border)}.sev li:first-child{border-top:0}.sev .fine{display:block;overflow-wrap:anywhere}
`;

/** `more`: what the parts of a host of its own write there (./console.ts MORE_IN_CONSOLE). Without it an event is shown by its bare kind. */
export const eventsJs = (more: EventWords): string => String.raw`
${/* --- The company's security events, read-only (./consoleEvents.ts) ------------------------------------------------------ */""}
const SEV_W=` + json(EVENTS_CARD_WORDS) + String.raw`,SEV_K=` + json({ en: inLanguage(0, more), nl: inLanguage(1, more) }) + String.raw`;
const sev=(k,v)=>SEV_W[NL?'nl':'en'][k].replace(/\{(\w+)\}/g,(_,n)=>v&&v[n]!=null?String(v[n]):'');
function securityEventsCard(m){const list=el('ul','sev'),foot=el('div','');foot.setAttribute('role','status');let names={},held=[],shown=0,more=false;
  const who=(a)=>m.user&&a===m.user.id?sev('you'):/^platform:|^purser/.test(a)?'Purser':names[a]||a;
  const facts=(d)=>Object.entries(d||{}).filter(([k,v])=>k!=='owners_told'&&k!=='email'&&v!==null&&v!==''&&typeof v!=='object').map(([k,v])=>k.replace(/_/g,' ')+': '+(names[v]||String(v).slice(0,120))).join(' · ');
  const read=async(before)=>{const j=await api('/v1/security/events'+(before?'?before='+encodeURIComponent(before):''));held.push(...j.items.slice().reverse());more=j.more};
  const next=async()=>{if(shown+10>held.length&&more)await read(held[held.length-1].at);
    const add=held.slice(shown,shown+10);shown+=add.length;list.append(...add.map((e)=>{const f=facts(e.detail);return el('li','',[el('b','',SEV_K[NL?'nl':'en'][e.kind]||e.kind),el('span','fine',stamp(e.at)+', '+sev('by',{who:who(e.actor)})),f?el('span','fine',f):null])}));
    if(!shown){foot.replaceChildren(el('p','fine',sev('none')));return}
    if(shown<held.length||more){const b=btn(sev('older'));b.onclick=()=>{b.disabled=true;return go2()};foot.replaceChildren(b)}else foot.replaceChildren()};
  const go2=()=>next().catch((e)=>{if(!(e instanceof Expired))foot.replaceChildren(note(sev('failed',{error:e.message}),'bad'))});
  ${/* The people's names, where they can be read: without them an event still says whose id it was. */""}
  api('/v1/users').then((u)=>{names=Object.fromEntries((u.items||[]).filter((x)=>x.display_name).map((x)=>[x.id,x.display_name]))},()=>{}).then(()=>read()).then(go2,(e)=>{if(!(e instanceof Expired))foot.replaceChildren(note(sev('failed',{error:e.message}),'bad'))});
  return settingsCard([el('h3','',sev('h')),el('p','fine',sev('lede')),list,foot],{id:'security-events'})}
`;
/** As the live product sends it. */
export const EVENTS_JS = eventsJs({});
