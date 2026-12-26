// Sentinel Guard's words for the owner, English and Dutch side by side (24 Dec): one text per kind of finding, the same
// in the message (./guard.ts) and on the Security page (./guardView.ts). Four lines, always in this order: what happened,
// how sure Purser is, what is already stopped, and the one thing to do. What was approved or sent since then comes from
// the company's own audit rows (./guardFacts.ts paymentsSince), never from a fixed sentence.
//
// A supplier's name is the supplier's own text: it passes shownName first (one line, no link, no markup, cut), and a name
// that is more than plain words stands in quotation marks, so it cannot pass for a sentence of Purser's.

import type { Oddity } from "../../src/guard/behaviour.js";
import type { FindingKind, GuardSeverity } from "../../src/guard/types.js";

export type Lang = "en" | "nl";
/** The finding of a freeze the engine held with no row here (./guard.ts rowsForFrozen). */
export const ENGINE_FROZEN = "engine-frozen";
export type WordKind = FindingKind | typeof ENGINE_FROZEN;

interface Words {
  /** A short name, for a subject line and a heading. */
  t: string;
  /** What happened. {payee}, {agent} and {n} are filled in. */
  w: string;
  /** The same when a payment to that payee followed; {after} is "6 minutes later", or "soon after". */
  p?: string;
  /** The one thing to do. */
  d: string;
}

const EN: Record<WordKind, Words> = {
  "signature-burst": { t: "Many failed passkey checks", w: "Somebody failed the passkey check {n} times in a quarter of an hour.", d: "Ask everybody who approves payments whether this was them. If not, open Settings and remove the sessions you do not know." },
  "payment-refusals": { t: "Payments keep being refused", w: "Purser refused {n} payments for the same reason.", d: "Open the refused payments and read the reason before you ask for them again." },
  "new-payee": { t: "New supplier", w: "{payee} was added as a new supplier.", p: "{payee} was added as a new supplier, and a payment to it was asked {after}.", d: "Check that you know {payee}. Call them on a number you found yourself, not one from the invoice." },
  "bank-details-change": { t: "Changed bank account", w: "The bank account of {payee} was changed.", p: "The bank account of {payee} was changed, and a payment to it was asked {after}.", d: "Call {payee} on the number you already had." },
  "velocity-spike": { t: "An agent works too fast", w: "The agent {agent} asked for payments faster than it normally may.", d: "Look at the payments it asked for. If they are right, let the agent go on." },
  "anomaly-score": { t: "Unusual payment", w: "A payment looks very different from the ones you normally make.", d: "Open that payment and compare it with the invoice." },
  "key-log-event": { t: "Approval key changed", w: "The list of keys that may approve payments changed.", d: "Open Settings and check that you know every key that may approve." },
  "notary-trouble": { t: "The second check did not answer", w: "The outside service that checks payments a second time did not answer, or answered wrongly.", d: "Wait an hour. If it goes on, write to Purser's support." },
  "witness-trouble": { t: "An outside record is behind", w: "An outside witness did not confirm the newest list of approval keys.", d: "Wait a day. If it goes on, write to Purser's support." },
  "device-attestation-failed": { t: "A laptop failed its check", w: "A Purser laptop could not prove that it is unchanged.", d: "Do not approve payments on that laptop until it has been looked at." },
  "device-boot-changed": { t: "A laptop started differently", w: "A Purser laptop started with other software than it should.", d: "Stop using that laptop and have it looked at." },
  "witness-split-view": { t: "Two versions of the key list", w: "An outside witness saw another list of approval keys than Purser shows.", d: "Approve nothing until Purser's support has answered you." },
  "code-transparency-mismatch": { t: "The page is not the published one", w: "A page of Purser is not the one Purser published.", d: "Close the page and approve nothing until Purser's support has answered you." },
  "pq-verify-disagreement": { t: "Two signature checks disagree", w: "The two programs that check signatures did not agree.", d: "Approve nothing until Purser's support has answered you." },
  "csprng-failure": { t: "Purser's random numbers failed a test", w: "The random numbers that keys are made with failed their test.", d: "Make no new keys and approve nothing until Purser's support has answered you." },
  "api-abuse": { t: "Many refused requests", w: "Purser refused a very large number of requests for your company.", d: "Open Settings and revoke every API key you do not use." },
  "webhook-signature-failure": { t: "Messages with a false signature", w: "Messages came in that say they are from your bank or bookkeeping, but their signature is wrong.", d: "Nothing to do for a single one. If it goes on, write to Purser's support." },
  "sentinel-drift": { t: "The guard missed its own test", w: "The guard did not see a test it should have seen.", d: "Look at new payments yourself until this is over, and write to Purser's support." },
  "injection-campaign": { t: "Documents that try to mislead", w: "Documents came in that try to give Purser's agents orders, or that look like invoice fraud.", d: "Open the documents on the Security page and delete what you do not know. Pay none of them." },
  "account-takeover": { t: "Somebody may have taken over an account", w: "A key that may approve was changed, and then a supplier.", p: "A key that may approve was changed. After that came a new or changed supplier ({payee}) and a request to pay.", d: "Ask the person whose key it was whether they did this. Have another owner look before anything is let go." },
  "alert-silencing": { t: "Your alerts were switched off", w: "Somebody removed a place where your company gets its alerts.", p: "Somebody removed a place where your company gets its alerts. After that came a new or changed supplier ({payee}) and a request to pay.", d: "Ask who removed it. Have another owner look before anything is let go." },
  "tamper-alarm": { t: "The record does not add up", w: "Purser's record of what happened does not add up.", d: "Approve nothing until Purser's support has answered you." },
  "signed-terms-tamper": { t: "A signed payment was changed", w: "A payment was changed after it was signed. Purser refused to pay it.", d: "Do not sign that payment again. Write to Purser's support." },
  "impossible-travel": { t: "One passkey, two countries", w: "One passkey was used in {geo} within an hour.", d: "Ask the person whose passkey it is where they were. If it was not them, remove the passkey in Settings." },
  "off-hours-control-change": { t: "Changes outside working hours", w: "Somebody changed who may do what, outside working hours.", d: "Ask who did it and whether it was meant." },
  "control-change": { t: "Who controls the money changed", w: "Somebody {what}.", p: "Somebody {what}. Within a day {then}.", d: "Ask who did it and whether it was meant. If nobody knows, stop all payments." },
  "bank-outage": { t: "Your bank does not answer", w: "Your bank gave Purser no answer {n} times.", d: "You need to do nothing. If it goes on tomorrow, call your bank." },
  "unusual-behaviour": { t: "Not how it usually goes", w: "{who} did something that is not how it usually goes: {odd}.", d: "Ask whether this was meant. If nobody knows, stop all payments." },
  "agent-drift": { t: "An agent does other work than it was given", w: "The agent {agent} tried one tool after another, paid more each time up to its limit, or paid outside its task ({n} times). Purser stopped what it may not do.", d: "Look at what it did today. If you do not know why, stop the agent." },
  "agent-overreach": { t: "An agent keeps trying what it may not", w: "The agent {agent} asked {n} times for something it may not have, or asked far too often. It got nothing it may not have.", d: "Look at what it asked for. If you do not know why, take the agent's access away." },
  "connector-trouble": { t: "A connected tool is not right", w: "A connected tool tried to give Purser's agents orders, or changed since it was looked at. Purser does not use it.", d: "Ask who connected it. Take it away if nobody needs it." },
  "reading-refused": { t: "Documents read wrongly", w: "The AI model read {n} documents otherwise than they say. Purser did not use those readings.", d: "Read those documents yourself before you approve them." },
  "strange-money": { t: "Money from unknown senders", w: "{n} payments came in from senders Purser does not know. They are kept apart.", d: "Do not use or return that money until you know who sent it." },
  "engine-frozen": { t: "A stopped supplier", w: "Payments to {payee} were stopped earlier.", d: "Look at why it was stopped before you let it go." },
};

const NL: Record<WordKind, Words> = {
  "signature-burst": { t: "Veel mislukte passkey-controles", w: "Iemand kwam in een kwartier {n} keer niet door de passkey-controle.", d: "Vraag iedereen die betalingen goedkeurt of zij dit waren. Zo niet, open Instellingen en verwijder de sessies die je niet kent." },
  "payment-refusals": { t: "Betalingen worden steeds geweigerd", w: "Purser weigerde {n} betalingen om dezelfde reden.", d: "Open de geweigerde betalingen en lees de reden voordat je ze opnieuw vraagt." },
  "new-payee": { t: "Nieuwe leverancier", w: "{payee} is toegevoegd als nieuwe leverancier.", p: "{payee} is toegevoegd als nieuwe leverancier, en {after} is een betaling eraan gevraagd.", d: "Controleer of je {payee} kent. Bel ze op een nummer dat je zelf hebt opgezocht, niet op dat van de factuur." },
  "bank-details-change": { t: "Gewijzigde bankrekening", w: "De bankrekening van {payee} is gewijzigd.", p: "De bankrekening van {payee} is gewijzigd, en {after} is een betaling eraan gevraagd.", d: "Bel {payee} op het nummer dat je al had." },
  "velocity-spike": { t: "Een agent werkt te snel", w: "De agent {agent} vroeg sneller om betalingen dan normaal mag.", d: "Bekijk de betalingen die hij vroeg. Kloppen ze, laat de agent dan verdergaan." },
  "anomaly-score": { t: "Ongewone betaling", w: "Een betaling lijkt helemaal niet op wat je normaal betaalt.", d: "Open die betaling en leg de factuur ernaast." },
  "key-log-event": { t: "Goedkeuringssleutel gewijzigd", w: "De lijst met sleutels die betalingen mogen goedkeuren is gewijzigd.", d: "Open Instellingen en controleer of je elke sleutel kent die mag goedkeuren." },
  "notary-trouble": { t: "De tweede controle gaf geen antwoord", w: "De dienst van buiten die betalingen een tweede keer controleert gaf geen antwoord, of een verkeerd antwoord.", d: "Wacht een uur. Houdt het aan, schrijf dan de helpdesk van Purser." },
  "witness-trouble": { t: "Een lijst van buiten loopt achter", w: "Een getuige van buiten bevestigde de nieuwste lijst met goedkeuringssleutels niet.", d: "Wacht een dag. Houdt het aan, schrijf dan de helpdesk van Purser." },
  "device-attestation-failed": { t: "Een laptop kwam niet door de controle", w: "Een laptop van Purser kon niet bewijzen dat er niets aan veranderd is.", d: "Keur geen betalingen goed op die laptop voordat iemand ernaar gekeken heeft." },
  "device-boot-changed": { t: "Een laptop startte anders op", w: "Een laptop van Purser startte op met andere software dan de bedoeling is.", d: "Gebruik die laptop niet meer en laat ernaar kijken." },
  "witness-split-view": { t: "Twee versies van de sleutellijst", w: "Een getuige van buiten zag een andere lijst met goedkeuringssleutels dan Purser laat zien.", d: "Keur niets goed voordat de helpdesk van Purser heeft geantwoord." },
  "code-transparency-mismatch": { t: "De pagina is niet de echte", w: "Een pagina van Purser is niet de pagina die Purser heeft gepubliceerd.", d: "Sluit de pagina en keur niets goed voordat de helpdesk van Purser heeft geantwoord." },
  "pq-verify-disagreement": { t: "Twee controles spreken elkaar tegen", w: "De twee programma's die handtekeningen controleren waren het niet eens.", d: "Keur niets goed voordat de helpdesk van Purser heeft geantwoord." },
  "csprng-failure": { t: "De willekeurige getallen van Purser faalden", w: "De willekeurige getallen waarmee sleutels worden gemaakt kwamen niet door hun test.", d: "Maak geen nieuwe sleutels en keur niets goed voordat de helpdesk van Purser heeft geantwoord." },
  "api-abuse": { t: "Heel veel geweigerde verzoeken", w: "Purser weigerde een heel groot aantal verzoeken voor je bedrijf.", d: "Open Instellingen en trek elke API-sleutel in die je niet gebruikt." },
  "webhook-signature-failure": { t: "Berichten met een valse handtekening", w: "Er kwamen berichten binnen die zeggen van je bank of boekhouding te zijn, maar hun handtekening klopt niet.", d: "Bij een enkele hoef je niets te doen. Houdt het aan, schrijf dan de helpdesk van Purser." },
  "sentinel-drift": { t: "De bewaker miste zijn eigen test", w: "De bewaker zag een test niet die hij had moeten zien.", d: "Kijk zelf naar nieuwe betalingen tot dit voorbij is, en schrijf de helpdesk van Purser." },
  "injection-campaign": { t: "Documenten die willen misleiden", w: "Er kwamen documenten binnen die de agents van Purser opdrachten proberen te geven, of die op factuurfraude lijken.", d: "Open de documenten op de pagina Beveiliging en verwijder wat je niet kent. Betaal er geen." },
  "account-takeover": { t: "Iemand heeft misschien een account overgenomen", w: "Een sleutel die mag goedkeuren is gewijzigd, en daarna een leverancier.", p: "Een sleutel die mag goedkeuren is gewijzigd. Daarna kwam een nieuwe of gewijzigde leverancier ({payee}) en een vraag om te betalen.", d: "Vraag de persoon van die sleutel of die dit zelf deed. Laat een andere eigenaar kijken voordat er iets wordt vrijgegeven." },
  "alert-silencing": { t: "Je meldingen zijn uitgezet", w: "Iemand verwijderde een plek waar je bedrijf zijn meldingen krijgt.", p: "Iemand verwijderde een plek waar je bedrijf zijn meldingen krijgt. Daarna kwam een nieuwe of gewijzigde leverancier ({payee}) en een vraag om te betalen.", d: "Vraag wie dat deed. Laat een andere eigenaar kijken voordat er iets wordt vrijgegeven." },
  "tamper-alarm": { t: "Het logboek klopt niet", w: "Het logboek van Purser over wat er gebeurd is klopt niet.", d: "Keur niets goed voordat de helpdesk van Purser heeft geantwoord." },
  "signed-terms-tamper": { t: "Een getekende betaling is veranderd", w: "Een betaling is veranderd nadat ze getekend was. Purser weigerde haar te betalen.", d: "Teken die betaling niet opnieuw. Schrijf de helpdesk van Purser." },
  "impossible-travel": { t: "Eén passkey, twee landen", w: "Eén passkey is binnen een uur gebruikt in {geo}.", d: "Vraag de persoon van die passkey waar die was. Was die het niet, verwijder de passkey dan in Instellingen." },
  "off-hours-control-change": { t: "Wijzigingen buiten werktijd", w: "Iemand wijzigde buiten werktijd wie wat mag.", d: "Vraag wie het deed en of het de bedoeling was." },
  "control-change": { t: "Wie over het geld gaat is gewijzigd", w: "Iemand {what}.", p: "Iemand {what}. Binnen een dag {then}.", d: "Vraag wie het deed en of het de bedoeling was. Weet niemand ervan, stop dan alle betalingen." },
  "bank-outage": { t: "Je bank geeft geen antwoord", w: "Je bank gaf Purser {n} keer geen antwoord.", d: "Je hoeft niets te doen. Is het morgen nog zo, bel dan je bank." },
  "unusual-behaviour": { t: "Anders dan normaal", w: "{who} deed iets dat anders is dan normaal: {odd}.", d: "Vraag of dit de bedoeling was. Weet niemand ervan, stop dan alle betalingen." },
  "agent-drift": { t: "Een agent doet ander werk dan hij kreeg", w: "De agent {agent} probeerde het ene hulpmiddel na het andere, betaalde telkens meer tot aan zijn grens, of betaalde buiten zijn taak ({n} keer). Purser hield tegen wat niet mag.", d: "Bekijk wat hij vandaag deed. Weet je niet waarom, zet de agent dan stil." },
  "agent-overreach": { t: "Een agent blijft vragen wat niet mag", w: "De agent {agent} vroeg {n} keer om iets dat niet mag, of vroeg veel te vaak. Hij kreeg niets dat niet mag.", d: "Bekijk wat hij vroeg. Weet je niet waarom, haal de toegang van de agent dan weg." },
  "connector-trouble": { t: "Een gekoppeld hulpmiddel klopt niet", w: "Een gekoppeld hulpmiddel probeerde de agents van Purser opdrachten te geven, of is veranderd sinds iemand ernaar keek. Purser gebruikt het niet.", d: "Vraag wie het heeft gekoppeld. Haal het weg als niemand het nodig heeft." },
  "reading-refused": { t: "Documenten verkeerd gelezen", w: "Het AI-model las {n} documenten anders dan wat erin staat. Purser gebruikte dat niet.", d: "Lees die documenten zelf voordat je ze goedkeurt." },
  "strange-money": { t: "Geld van onbekende afzenders", w: "Er kwamen {n} betalingen binnen van afzenders die Purser niet kent. Ze staan apart.", d: "Gebruik dat geld niet en stuur het niet terug voordat je weet van wie het is." },
  "engine-frozen": { t: "Een stilgezette leverancier", w: "Betalingen aan {payee} zijn eerder stilgezet.", d: "Kijk waarom dat was voordat je de leverancier vrijgeeft." },
};

export const FINDING_WORDS: Readonly<Record<Lang, Record<WordKind, Words>>> = { en: EN, nl: NL };

/** What control-change is about, by the last part of its finding's id (src/guard/detectors.ts CONTROL), and what followed. */
const CONTROL: Readonly<Record<Lang, { people: string; safeguards: string; policy: string; other: string; payee: string; over: string }>> = {
  en: { people: "changed who may do what in your company", safeguards: "switched off a safeguard of your company", policy: "changed the rules for payments", other: "changed who controls the money", payee: "a new supplier was added", over: "a payment was asked that the old limit would have kept for a signature" },
  nl: { people: "wijzigde wie wat mag in je bedrijf", safeguards: "zette een beveiliging van je bedrijf uit", policy: "wijzigde de regels voor betalingen", other: "wijzigde wie over het geld gaat", payee: "kwam er een nieuwe leverancier bij", over: "is een betaling gevraagd waar onder de oude limiet een handtekening voor nodig was" },
};

/** What unusual-behaviour is about: whose act, and in what it was unlike them (src/guard/detectors.ts ODD_WORDS). */
const ODD: Readonly<Record<Lang, Record<Oddity | "someone" | "key" | "agent", string>>> = {
  en: { hour: "at an unusual hour", place: "from a new country ({geo})", act: "something never done before", amount: "for a much larger amount than ever before", someone: "Somebody in your company", key: "An API key of your company", agent: "The agent {agent}" },
  nl: { hour: "op een ongewoon uur", place: "vanuit een nieuw land ({geo})", act: "iets dat nog nooit gedaan is", amount: "voor een veel hoger bedrag dan ooit", someone: "Iemand in je bedrijf", key: "Een API-sleutel van je bedrijf", agent: "De agent {agent}" },
};

const SURE: Readonly<Record<Lang, Record<GuardSeverity, string>>> = {
  en: { critical: "This is almost certainly not normal.", high: "We are fairly sure this is not normal.", medium: "This can be normal. We are not sure.", low: "This is probably normal." },
  nl: { critical: "Dit is vrijwel zeker niet normaal.", high: "We zijn er vrij zeker van dat dit niet normaal is.", medium: "Dit kan normaal zijn. We weten het niet zeker.", low: "Dit is waarschijnlijk normaal." },
};

const T = {
  en: {
    unnamed: "a supplier", soon: "soon after", after1: "1 minute later", after: "{n} minutes later", geo: "two countries", several: "several", and: "and", some: "one of your agents",
    freeze: "Payments to {payee} are stopped.", unfrozen: "Purser could not stop this supplier's payments, because its name has no Latin letter. Stop them yourself.",
    hold1: "This payment is held.", hold: "These {n} payments are held.", pause: "The agent {agent} is paused.", step: "The next approval needs a new Face ID check.",
    all: "Every payment is stopped until {until} at the latest.", nothing: "Nothing is stopped for this.",
    none: "Purser's record shows no payment approved or sent since this began.", unread: "Purser could not read how many payments were approved or sent since this began. Look at Payments.",
    a0: "No payment was approved", a1: "1 payment was approved", a: "{n} payments were approved", s0: "none was sent", s1: "1 was sent", s: "{n} were sent", since: "since this began",
    subject: "Purser: {t}", more: "Purser: {n} things to look at", also: "Also found: {list}.",
    capped: "Purser stops at most ten things an hour by itself. {n} more were not stopped: look at them yourself.",
    limited: "Payments were already stopped by themselves three times today, the most allowed. This time they were not stopped. You can stop all payments yourself.",
    foot: "Look in Purser Cloud, under Security. Only a person can let something go again, with a passkey. This message has no link.",
  },
  nl: {
    unnamed: "een leverancier", soon: "kort daarna", after1: "1 minuut later", after: "{n} minuten later", geo: "twee landen", several: "meerdere", and: "en", some: "een van je agents",
    freeze: "Betalingen aan {payee} staan stil.", unfrozen: "Purser kon de betalingen aan deze leverancier niet stilzetten, omdat de naam geen Latijnse letter heeft. Zet ze zelf stil.",
    hold1: "Deze betaling wordt vastgehouden.", hold: "Deze {n} betalingen worden vastgehouden.", pause: "De agent {agent} staat op pauze.", step: "De volgende goedkeuring vraagt een nieuwe Face ID-controle.",
    all: "Alle betalingen staan stil, uiterlijk tot {until}.", nothing: "Hiervoor is niets stilgezet.",
    none: "In het logboek van Purser staat geen betaling die sindsdien is goedgekeurd of verstuurd.", unread: "Purser kon niet lezen hoeveel betalingen sindsdien zijn goedgekeurd of verstuurd. Kijk bij Betalingen.",
    a0: "Er is geen betaling goedgekeurd", a1: "Er is 1 betaling goedgekeurd", a: "Er zijn {n} betalingen goedgekeurd", s0: "geen verstuurd", s1: "1 verstuurd", s: "{n} verstuurd", since: "sinds dit begon",
    subject: "Purser: {t}", more: "Purser: {n} dingen om naar te kijken", also: "Ook gevonden: {list}.",
    capped: "Purser zet per uur hoogstens tien dingen zelf stil. {n} andere zijn niet stilgezet: kijk er zelf naar.",
    limited: "Betalingen zijn vandaag al drie keer vanzelf stilgezet, het hoogste aantal. Deze keer niet. Je kunt zelf alle betalingen stoppen.",
    foot: "Kijk in Purser Cloud, onder Beveiliging. Alleen een persoon kan iets weer vrijgeven, met een passkey. In dit bericht staat geen link.",
  },
} as const;

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (Object.hasOwn(v, k) ? String(v[k]) : m));

/** A supplier's name as it may stand in a sentence of Purser's: one line, no link, no markup, at most 40 characters. */
export function shownName(raw: string, noLinks: (s: string) => string): string {
  // The control characters go first: a name on two lines must not start a line of its own.
  const one = noLinks(raw.normalize("NFKC").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")).replace(/[<>*_~`|[\]{}"\u201c\u201d]/g, "").replace(/\s+/g, " ").trim();
  const cut = one.length > 40 ? `${one.slice(0, 37).trimEnd()}...` : one;
  // More than plain words (a full stop, a colon, an exclamation mark, or cut): in quotation marks. "B.V." and "N.V." are plain.
  return /^[\p{L}\p{N}][\p{L}\p{N} &'/+-]*( [BN]\.V\.)?$/u.test(cut) || !cut ? cut : `"${cut}"`;
}

/** What is stopped now, as the rows say, and what the ledger says went on. */
export interface Stopped { freeze: string[]; hold: number; pause: string[]; step: boolean; allUntil?: string | null; unfrozen?: boolean; limited?: boolean }
export interface Paid { approved: number; sent: number }
export interface WordFacts {
  kind: WordKind;
  severity: GuardSeverity;
  /** Shown names (shownName), never raw ones. */
  payee?: string | null;
  agent?: string | null;
  n?: number | null;
  /** A payment to the payee followed, and how many minutes after. */
  paidAfter?: boolean;
  minutes?: number | null;
  countries?: readonly string[];
  /** For control-change: which group of its finding, and what followed. */
  control?: { about: string; payee: boolean; over: boolean } | null;
  /** For unusual-behaviour: whose act (a person's shown name, when it is known), and in what it was unlike them. */
  unusual?: { is: "person" | "key" | "agent"; name: string | null; odd: readonly Oddity[] } | null;
  stopped: Stopped;
  /** Null: the company's rows could not be read. */
  paid: Paid | null;
}

const country = (code: string, lang: Lang) => { try { return new Intl.DisplayNames([lang], { type: "region" }).of(code) ?? code; } catch { return code; } };

function ledger(p: Paid | null, lang: Lang): string {
  const t = T[lang];
  if (!p) return t.unread;
  if (!p.approved && !p.sent) return t.none;
  const a = p.approved === 0 ? t.a0 : p.approved === 1 ? t.a1 : fill(t.a, { n: p.approved }), s = p.sent === 0 ? t.s0 : p.sent === 1 ? t.s1 : fill(t.s, { n: p.sent });
  return `${a} ${t.and} ${s} ${t.since}.`;
}

/**
 * Why this person may not let go what a possible takeover stopped: another owner has to ("another"), they themselves after
 * the wait ("wait"), the owner who should lost their access ("gone"), there is too much to read ("unknown"), or it is not
 * theirs but an owner's ("owner"). `until`: from when an owner may all the same; null: not said, for "gone" and "unknown"
 * because the others could not be told yet.
 */
export function liftWords(lang: Lang, why: "another" | "wait" | "gone" | "unknown" | "owner", until: string | null = null): string {
  const long = until === null
    ? { en: "Purser could not tell the others yet, so the wait for doing it yourself has not begun. Try again later.", nl: "Purser kon de anderen nog geen bericht sturen, dus de wachttijd om het zelf te doen is nog niet begonnen. Probeer het later opnieuw." }
    : { en: `If that does not happen, an owner can let it go from ${until}. The others were told.`, nl: `Lukt dat niet, dan kan een eigenaar het vrijgeven vanaf ${until}. De anderen hebben hier bericht van gekregen.` };
  return {
    another: { en: "Your own access is part of this alarm. Another owner has to look and let it go.", nl: "Je eigen toegang hoort bij dit alarm. Een andere eigenaar moet kijken en het vrijgeven." },
    wait: { en: `Your own access is part of this alarm, and no other owner can look. You can let it go yourself from ${until}.`, nl: `Je eigen toegang hoort bij dit alarm, en er is geen andere eigenaar die kan kijken. Je kunt het zelf vrijgeven vanaf ${until}.` },
    gone: { en: `Another owner lost their access after this alarm began. Give it back to them, or ask the CFO: one of them has to look and let it go. ${long.en}`, nl: `Een andere eigenaar is de toegang kwijt sinds dit alarm begon. Geef die de toegang terug, of vraag de CFO: een van hen moet kijken en het vrijgeven. ${long.nl}` },
    unknown: { en: `So much changed since this was stopped that Purser cannot check who may let it go. Look at the changes to suppliers and access first. ${long.en}`, nl: `Er is zoveel veranderd sinds dit is stilgezet dat Purser niet kan nagaan wie het mag vrijgeven. Kijk eerst naar de wijzigingen in leveranciers en toegang. ${long.nl}` },
    owner: { en: "An owner of your company has to look and let this go.", nl: "Een eigenaar van je bedrijf moet kijken en dit vrijgeven." },
  }[why][lang];
}

/** The message that starts the long wait (./guard.ts afterLongWait), to the owners, the CFO and the owner who lost their access. No names: it also goes to somebody who left. */
export const liftWaitMail = (lang: Lang, until: string): string => (lang === "en"
  ? `An owner asked to let go something that Purser stopped after a possible takeover of an account in your company. Nobody can check that right now. An owner who lost their access after the alarm can do it once they have it back, and so can the CFO. If nobody does, an owner can let it go from ${until}.\n\nIs this not right, or was your access taken away without you knowing why? Call your company on a number you already know.\n\nThis message approves nothing and carries no link.`
  : `Een eigenaar vroeg om iets vrij te geven dat Purser heeft stilgezet na een mogelijke overname van een account in je bedrijf. Niemand kan dat nu nakijken. Een eigenaar die na het alarm de toegang kwijtraakte kan het doen zodra die de toegang terug heeft, en de CFO ook. Doet niemand dat, dan kan een eigenaar het vrijgeven vanaf ${until}.\n\nKlopt dit niet, of is je toegang weggehaald zonder dat je weet waarom? Bel je bedrijf op een nummer dat je al kent.\n\nDit bericht keurt niets goed en bevat geen link.`);

/** The finding's short name. */
export const titleOf = (kind: string, lang: Lang): string => (Object.hasOwn(EN, kind) ? FINDING_WORDS[lang][kind as WordKind].t : kind);

/** The four lines of one finding: what happened, how sure, what is stopped (and what the ledger says went on), what to do. */
export function fourLines(f: WordFacts, lang: Lang): [string, string, string, string] {
  const w = FINDING_WORDS[lang][f.kind], t = T[lang], s = f.stopped;
  const m = f.minutes, after = m === null || m === undefined || m < 1 || m > 180 ? t.soon : m === 1 ? t.after1 : fill(t.after, { n: m });
  const places = (f.countries ?? []).map((g) => country(g, lang));
  const v = { payee: f.payee || t.unnamed, agent: f.agent || t.some, n: f.n ?? t.several, after, geo: places.length > 1 ? `${places.slice(0, -1).join(", ")} ${t.and} ${places.at(-1)}` : t.geo };
  const u = f.unusual, ow = ODD[lang], list = (xs: readonly string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} ${t.and} ${xs.at(-1)}` : xs[0] ?? "");
  const oddWords = u ? list(u.odd.map((o) => fill(ow[o], { geo: list(places) }))) : "", whose = u ? (u.is === "agent" ? fill(ow.agent, { agent: v.agent }) : u.is === "key" ? ow.key : u.name || ow.someone) : ow.someone;
  const c = f.control, cw = CONTROL[lang], followed = c ? [...(c.payee ? [cw.payee] : []), ...(c.over ? [cw.over] : [])] : [];
  const what = fill((c ? followed.length : f.paidAfter) && w.p ? w.p : w.w, { ...v, who: whose, odd: oddWords || (lang === "en" ? "look at the acts of that hour" : "kijk wat er in dat uur gebeurde"), what: c && Object.hasOwn(cw, c.about) ? cw[c.about as "people"] : cw.other, then: followed.join(` ${t.and} `) });
  const stops = [
    ...(s.allUntil ? [fill(t.all, { until: s.allUntil })] : []), ...(s.limited ? [t.limited] : []), ...(s.unfrozen ? [t.unfrozen] : []),
    ...(s.freeze.length ? [fill(t.freeze, { payee: s.freeze.length === 1 ? s.freeze[0]! : `${s.freeze.slice(0, -1).join(", ")} ${t.and} ${s.freeze.at(-1)}` })] : []),
    ...(s.hold ? [s.hold === 1 ? t.hold1 : fill(t.hold, { n: s.hold })] : []), ...s.pause.map((agent) => fill(t.pause, { agent })), ...(s.step ? [t.step] : []),
  ];
  // A sentence that starts with "a supplier" starts with a capital.
  const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
  return [cap(what), SURE[lang][f.severity], `${stops.length ? stops.join(" ") : t.nothing} ${ledger(f.paid, lang)}`, cap(fill(w.d, v))];
}

/** Characters a message may hold before the rest is named by title only (./alerts.ts dispatchGuardAlert cuts at 3000). */
const ROOM = 2200;

/** One message for the owners: every finding in it, the first ones in full, the rest by name. */
export function ownerMessage(fs: readonly WordFacts[], lang: Lang, o: { capped?: number; allStopped?: boolean; notStopped?: boolean } = {}): { subject: string; text: string } {
  const t = T[lang], full: string[] = [], rest: string[] = [];
  let used = 0;
  for (const f of fs) {
    const block = [fs.length > 1 ? `${titleOf(f.kind, lang)}` : null, ...fourLines(f, lang)].filter(Boolean).join("\n");
    if (used + block.length > ROOM && full.length) { rest.push(titleOf(f.kind, lang)); continue; }
    used += block.length; full.push(block);
  }
  const names = [...new Set(rest)].map((r) => { const n = rest.filter((x) => x === r).length; return n > 1 ? `${r} (${n})` : r; });
  const subject = o.allStopped ? (lang === "en" ? "Purser security: every payment paused by a critical alarm" : "Purser: alle betalingen stilgezet door een kritiek alarm")
    : o.notStopped ? (lang === "en" ? "Purser security: critical alarm, payments NOT paused (daily limit)" : "Purser: kritiek alarm, betalingen NIET stilgezet (daglimiet)")
      : fs.length > 1 ? fill(t.more, { n: fs.length }) : fill(t.subject, { t: titleOf(fs[0]?.kind ?? "", lang) });
  return { subject, text: [...full, ...(names.length ? [fill(t.also, { list: names.join(", ") })] : []), ...(o.capped ? [fill(t.capped, { n: o.capped })] : []), t.foot].join("\n\n") };
}
