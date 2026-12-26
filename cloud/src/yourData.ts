// "Your data" (22 Dec 2026, governance): what happens with the company's data, in one page of Records, each part from
// the one source the rest of Purser uses, never a second list:
//   who gets it        the services of the register (docs/compliance/third-parties.json) sorted for this company: always,
//                      on and theirs to switch off, or off (./whoGets.ts); and the changes announced (src/lib/announced.ts)
//   how long it stays  the constants the purge, the prunes and the pilot's end use (./privacy.ts, ./securityLog.ts,
//                      ./sessions.ts, ./recovery.ts, ./idempotency.ts, ./pilotEnd.ts)
//   a legal hold       the row the purge itself checks (./privacy.ts legalHold), for an owner
//   what erasure keeps the tables the purge keeps as bookkeeping (./privacy.ts STATUTORY_TABLES) and the hash chains
//   what outlives it   every table the purge leaves, with its own rule (./privacy.ts KEPT_PAST_PURGE; a row each,
//                      tested against that list, so a new one cannot be left out)
//   how it is sealed   the company's own keys (./tenantDek.ts tenant_deks, ./sealedFiles.ts sealed_files and
//                      engine_file_keys) and what is not sealed (the engine's bank_files); what the purge does with them
// Words only: the exports and erasures it points to are the routes that exist (GET /v1/me/data, GET /v1/export and the
// staged export, POST /v1/users/{id}/erase). Reads only; every query carries the tenant id.
import REGISTER from "../../docs/compliance/third-parties.json" with { type: "json" };
import { IDEMPOTENCY_HOURS } from "./idempotency.js";
import { CLOSE_DAYS, WAIT_DAYS } from "./pilotEnd.js";
import { companySaidClaudeOff, mayChooseClaude } from "./pilotReads.js";
import { PILOT_FIVE_DAYS } from "./try/pilotFiveCompany.js";
import { MAIL_KEEP_DAYS, mailCanEnd } from "./mailEnds.js";
import { ARCHIVE_YEARS, legalHold, OFFBOARD_GRACE_DAYS, STATUTORY_TABLES } from "./privacy.js";
import { RECOVERY_APPROVED_KEEP_DAYS, RECOVERY_REQUEST_TTL_MS } from "./recovery.js";
import { securityChoices } from "./securityChoices.js";
import { SECURITY_LOG_KEEP_DAYS } from "./securityLog.js";
import { engineStands } from "./engine/placed.js";
import { PLACE_KEEP_DAYS } from "./newPlace.js";
import { SESSION_ROW_KEEP_MS } from "./sessions.js";
import type { Sql } from "./store.js";
import { ANNOUNCED, current } from "../../src/lib/announced.js";
import { BASELINE_DAYS, MIN_SPAN_DAYS } from "../../src/guard/behaviour.js";
import { type Deployment, whoGets } from "./whoGets.js";

/** One kind of data and how long it stays; `table`: the table the purge leaves, for a row of KEPT_PAST_PURGE. */
export interface Kept { kind: string; how_long: string; then: string; rule: string; table?: string }
/** One kind of the company's data, whether Purser encrypts it, with which key, and what the purge does with it. */
export interface Sealed { what: string; where: string; how: string; purge: string; sealed: boolean }

type Provider = { id: string; name: string; service: string; criticality: string; location: string; data_shared: { level: string; what: string }[] };
/** One service that gets a company's data by Purser's own doing: what it gets and where, in the register's words. `always`: not one that has to be switched on.
 * `company`: only for the ways to Claude, the company's own say over it: "off" (turned off, Purser sends nothing), "can_turn_off"
 * (it is on and the company can turn it off), null (on, and the company has no switch for it). */
export interface Receiver { id: string; name: string; gets: string; where: string; always: boolean; company?: "off" | "can_turn_off" | null }
/** Both ways to Claude stop on the one choice (./pilotReads.ts companyClaudeOff): asked before an invoice is read, a question is answered and the guard's findings are sorted (./guard.ts). */
const CLAUDE_WAYS = new Set(["anthropic", "aws-bedrock"]);
/** What a company says of Claude, for its own list; a choice that cannot be read fails the list. */
export const claudeChoice = async (sql: Sql, tenantId: string): Promise<Receiver["company"]> =>
  (await companySaidClaudeOff(sql, tenantId)) ? "off" : (await mayChooseClaude(sql, tenantId)) ? "can_turn_off" : null;
/** The services of the register that get company data: the level Restricted (docs/security/data-classification.md), so not a public list Purser only reads; `claude`: the company's say over Claude. */
export const receivers = (claude: Receiver["company"]): Receiver[] => (REGISTER as { providers: Provider[] }).providers
  .filter((p) => p.criticality !== "not-in-product")
  .map((p) => ({ id: p.id, name: p.name, gets: p.data_shared.filter((d) => d.level === "Restricted").map((d) => d.what).join("; "), where: p.location, always: p.criticality !== "optional", ...(CLAUDE_WAYS.has(p.id) ? { company: claude, ...(claude === "off" ? { always: false } : {}) } : {}) }))
  .filter((p) => p.gets);
export const REGISTER_AS_OF = (REGISTER as { as_of: string }).as_of;

const days = (n: number, nl = false) => nl ? `${n} ${n === 1 ? "dag" : "dagen"}` : `${n} day${n === 1 ? "" : "s"}`;
const years = (n: number, nl = false) => nl ? `${n} jaar` : `${n} years`;
/** Cloudflare's point-in-time copies of D1 (Time Travel) and of the engines' Durable Objects (docs/ops/backup-and-restore.md). */
export const BACKUP_DAYS = 30;

/**
 * What outlives the company's purge (./privacy.ts KEPT_PAST_PURGE), each by its own rule; the platform's security log
 * has its row above. test/governance-your-data.test.ts holds this to KEPT_PAST_PURGE itself.
 */
const KEPT_ROWS: { en: Kept[]; nl: Kept[] } = {
  en: [
    { kind: "A legal hold, and with it everything of the company", how_long: "While the hold is set", then: "The purge passes the company by until the platform releases the hold; then it is purged as usual", rule: "legalHold, KEPT_PAST_PURGE (cloud/src/privacy.ts)", table: "legal_holds" },
    { kind: "The business identity check of a pilot: the company's name and registration, the signatory's name and e-mail domain, the sanctions screening", how_long: "To 31 December of the seventh year after the check", then: "Deleted by the daily job, also when the company left earlier", rule: "pruneKyb (cloud/src/pilotKyb.ts), KEPT_PAST_PURGE", table: "pilot_kyb" },
    { kind: "The record of a pilot's signed agreement: the version, the day, the signatory's name and role", how_long: "To 31 December of the seventh year after it was recorded", then: "Deleted by the daily job once the company is closed", rule: "pruneAgreements (cloud/src/pilotAgreement.ts), KEPT_PAST_PURGE", table: "pilot_agreement" },
    { kind: "The language of that agreement and a hash of each of its texts", how_long: "As long as the record of the agreement", then: "Deleted with it", rule: "pruneAgreements, KEPT_PAST_PURGE", table: "pilot_agreement_texts" },
    { kind: "That the record of that agreement was withdrawn, and when", how_long: "As long as the record of the agreement", then: "Deleted with it", rule: "pruneAgreements, KEPT_PAST_PURGE", table: "pilot_agreement_withdrawals" },
    { kind: "The record of an ended pilot: the days its owners were told, it was closed and deleted, and the deletion's receipt", how_long: "Kept as the proof of the deletion", then: "No name, address or figure of the company is in it", rule: "KEPT_PAST_PURGE (cloud/src/privacy.ts)", table: "pilot_end" },
    { kind: "A test company's record (the demo, the pilot in 5 minutes): when it was made and ends, a hash of the visitor", how_long: `Its data: 24 hours for the demo, up to ${PILOT_FIVE_DAYS} days for a pilot in 5 minutes`, then: "Its data is deleted by the sweep at its end; this record stays, marked deleted. Never a real company", rule: "sweepTry, PILOT_FIVE_DAYS, KEPT_PAST_PURGE", table: "try_companies" },
    { kind: "A test company's spend reservations: an amount and a time, no name", how_long: "While the demo runs", then: "Marked expired, then kept as counts; never a real company", rule: "cloud/src/engine/spend.ts, KEPT_PAST_PURGE", table: "try_resv" },
    { kind: "What Purser asked other services to erase after a person or your company was erased, and what came of it", how_long: "A year after the last of it is done", then: "It is deleted. It holds ids and days, no name", rule: "KEEP_DAYS, runCopiesElsewhere (cloud/src/copiesElsewhere.ts)", table: "copies_elsewhere" },
    { kind: "Purser's register of data breaches: the company's id, numbers, times, decisions and their reasons", how_long: "No end is set yet", then: "The law asks Purser to keep it (GDPR Art. 33(5)). Its forms refuse e-mail addresses, account numbers and phone numbers", rule: "KEPT_PAST_PURGE (cloud/src/privacy.ts)", table: "breach_events" },
  ],
  nl: [
    { kind: "Een legal hold, en daarmee alles van het bedrijf", how_long: "Zolang de hold geldt", then: "De verwijdering slaat het bedrijf over tot het platform de hold opheft; daarna gaat het zoals altijd", rule: "legalHold, KEPT_PAST_PURGE (cloud/src/privacy.ts)", table: "legal_holds" },
    { kind: "De identiteitscontrole van een pilotbedrijf: naam en inschrijving, naam en e-maildomein van de ondertekenaar, de sanctiecontrole", how_long: "Tot 31 december van het zevende jaar na de controle", then: "Verwijderd door de dagelijkse taak, ook als het bedrijf eerder vertrok", rule: "pruneKyb (cloud/src/pilotKyb.ts), KEPT_PAST_PURGE", table: "pilot_kyb" },
    { kind: "De vastlegging van de getekende pilotovereenkomst: de versie, de dag, naam en functie van de ondertekenaar", how_long: "Tot 31 december van het zevende jaar na de vastlegging", then: "Verwijderd door de dagelijkse taak zodra het bedrijf gesloten is", rule: "pruneAgreements (cloud/src/pilotAgreement.ts), KEPT_PAST_PURGE", table: "pilot_agreement" },
    { kind: "De taal van die overeenkomst en een hash van elke tekst ervan", how_long: "Zolang de vastlegging van de overeenkomst", then: "Daarmee verwijderd", rule: "pruneAgreements, KEPT_PAST_PURGE", table: "pilot_agreement_texts" },
    { kind: "Dat de vastlegging van die overeenkomst is ingetrokken, en wanneer", how_long: "Zolang de vastlegging van de overeenkomst", then: "Daarmee verwijderd", rule: "pruneAgreements, KEPT_PAST_PURGE", table: "pilot_agreement_withdrawals" },
    { kind: "Het verslag van een beëindigde pilot: wanneer de eigenaren het hoorden, wanneer gesloten en verwijderd, en het bewijs van de verwijdering", how_long: "Bewaard als bewijs van de verwijdering", then: "Er staat geen naam, adres of bedrag van het bedrijf in", rule: "KEPT_PAST_PURGE (cloud/src/privacy.ts)", table: "pilot_end" },
    { kind: "Het verslag van een testbedrijf (de demo, de pilot in 5 minuten): wanneer het begon en eindigt, een hash van de bezoeker", how_long: `De gegevens: 24 uur voor de demo, tot ${PILOT_FIVE_DAYS} dagen voor een pilot in 5 minuten`, then: "De gegevens worden aan het einde opgeruimd; dit verslag blijft, gemarkeerd als verwijderd. Nooit een echt bedrijf", rule: "sweepTry, PILOT_FIVE_DAYS, KEPT_PAST_PURGE", table: "try_companies" },
    { kind: "De uitgavenreserveringen van een testbedrijf: een bedrag en een tijd, geen naam", how_long: "Zolang de demo loopt", then: "Gemarkeerd als verlopen en daarna als aantallen bewaard; nooit een echt bedrijf", rule: "cloud/src/engine/spend.ts, KEPT_PAST_PURGE", table: "try_resv" },
    { kind: "Wat Purser andere diensten vroeg te wissen nadat een persoon of je bedrijf was gewist, en wat eruit kwam", how_long: "Een jaar nadat het laatste ervan klaar is", then: "Het wordt verwijderd. Er staan id's en dagen in, geen naam", rule: "KEEP_DAYS, runCopiesElsewhere (cloud/src/copiesElsewhere.ts)", table: "copies_elsewhere" },
    { kind: "Pursers register van datalekken: de id van het bedrijf, aantallen, tijden, beslissingen en hun redenen", how_long: "Er is nog geen einde bepaald", then: "De wet vraagt Purser het te bewaren (AVG art. 33 lid 5). De formulieren weigeren e-mailadressen, rekeningnummers en telefoonnummers", rule: "KEPT_PAST_PURGE (cloud/src/privacy.ts)", table: "breach_events" },
  ],
};

/** The row about mail that was no invoice, by its rule: true only where a person can say that a mail was none. */
export const NO_INVOICE_RULE = "MAIL_KEEP_DAYS, runMailEnds (cloud/src/mailEnds.ts)";
/** How long each kind stays here: retention() with the days this company chose, without what this deployment cannot do yet. */
export const retentionHere = async (sql: Sql, tenantId: string, nl = false): Promise<Kept[]> => (await mailCanEnd(sql)) ? retention(nl, (await securityChoices(sql, tenantId)).mail_days) : retention(nl).filter((k) => k.rule !== NO_INVOICE_RULE);

/** How long each kind stays, from the constants the code that deletes it uses; English or Dutch. */
export const retention = (nl = false, mailDays: number = MAIL_KEEP_DAYS): Kept[] => nl ? [
  { kind: "Boekhouding: facturen, documenten, betalingen, het grootboek, het auditlog", how_long: "Zolang het bedrijf Purser gebruikt", then: `Na vertrek ${days(OFFBOARD_GRACE_DAYS, true)} later verwijderd; of ${years(ARCHIVE_YEARS, true)} bewaard als het bedrijf om een archief vraagt`, rule: "OFFBOARD_GRACE_DAYS, ARCHIVE_YEARS (cloud/src/privacy.ts)" },
  { kind: "E-mail naar je factuuradres die geen factuur was", how_long: `${days(mailDays, true)} nadat iemand dat zei`, then: "Het bericht wordt verwijderd, ook als Purser het weigerde en er niets uit in je boeken staat; dat het kwam, wanneer, en hoe groot het was blijft staan. Een e-mail waar niemand naar keek wordt nooit verwijderd: na dezelfde tijd krijgen de eigenaren een vraag. Zat er een factuur in, dan blijft hij bij de boekhouding; dat geldt ook voor e-mail van voordat Purser dit telde. De back-ups bewaren een verwijderd bericht nog tot " + `${days(BACKUP_DAYS, true)}; de kopie buiten Cloudflare, als die aan staat, langer`, rule: NO_INVOICE_RULE },
  { kind: "Een pilot die eindigde en niet werd verlengd", how_long: `${days(CLOSE_DAYS, true)} na het einde; hoogstens ${days(WAIT_DAYS, true)} langer zolang een vraag van het bedrijf nog geen antwoord heeft`, then: `Gesloten; de gegevens ${days(OFFBOARD_GRACE_DAYS, true)} later verwijderd (geen archief)`, rule: "CLOSE_DAYS, WAIT_DAYS (cloud/src/pilotEnd.ts)" },
  { kind: "Mensen: namen, e-mailadressen, gekoppelde accounts, passkeys", how_long: "Zolang de persoon toegang heeft", then: "Verwijderd of vervangen door een pseudoniem als de persoon gewist wordt of het bedrijf vertrekt", rule: "eraseUser (cloud/src/privacy.ts)" },
  { kind: "Vanuit welke browser (de naam) en welk land iemand inlogt", how_long: `${PLACE_KEEP_DAYS} dagen na de laatste keer`, then: "Verwijderd door de dagelijkse taak", rule: "PLACE_KEEP_DAYS (cloud/src/newPlace.ts)" },
  { kind: "Sessies", how_long: "Tot ze eindigen", then: `De rijen ${days(SESSION_ROW_KEEP_MS / 86_400_000, true)} later verwijderd`, rule: "SESSION_ROW_KEEP_MS (cloud/src/sessions.ts)" },
  { kind: "Het beveiligingslog van de cloud (netwerk, nooit een volledig adres)", how_long: days(SECURITY_LOG_KEEP_DAYS, true), then: "Verwijderd door de dagelijkse taak; een databasetrigger weigert eerder", rule: "SECURITY_LOG_KEEP_DAYS (cloud/src/securityLog.ts)", table: "security_log" },
  { kind: `Hoe iemand, een API-sleutel of een agent normaal werkt: op hoeveel dagen op welk uur, uit welk land, met wat voor handelingen, en hoe hoog het hoogste bedrag ongeveer was. Zo kan de bewaker merken dat iemand anders zich voor je uitgeeft, maar niet altijd, en pas na ongeveer ${MIN_SPAN_DAYS / 7} weken gebruik. Geen enkele handeling zelf, geen beoordeling van je werk, en nooit naar een AI-model`, how_long: `Geteld over ${days(BASELINE_DAYS, true)}, elke dag opnieuw`, then: "De telling van gisteren wordt overschreven; weg als de persoon gewist wordt of het bedrijf vertrekt", rule: "BASELINE_DAYS (src/guard/behaviour.ts), guard_baselines (cloud/src/guardBaselines.ts)" },
  { kind: "Herstelverzoeken voor een eigenaar", how_long: `Niet goedgekeurd: ${days(RECOVERY_REQUEST_TTL_MS / 86_400_000, true)}; goedgekeurd: ${days(RECOVERY_APPROVED_KEEP_DAYS, true)}`, then: "Verwijderd door de dagelijkse taak", rule: "RECOVERY_REQUEST_TTL_MS, RECOVERY_APPROVED_KEEP_DAYS (cloud/src/recovery.ts)" },
  { kind: "Herhaalde verzoeken (idempotentiesleutels)", how_long: `${IDEMPOTENCY_HOURS} uur`, then: "Verwijderd door de dagelijkse taak", rule: "IDEMPOTENCY_HOURS (cloud/src/idempotency.ts)" },
  { kind: "Back-ups: kopieën van de database (D1) en van elke bedrijfsengine op elk moment", how_long: `Tot ${BACKUP_DAYS} dagen`, then: `Wat gewist of verwijderd is, staat nog tot ${BACKUP_DAYS} dagen in die kopieën; daarna is het weg. Zodra de nachtelijke versleutelde kopie op een tweede plek aan staat, blijft die staan: daarvoor is nog geen einddatum vastgelegd. Ze worden alleen gebruikt om na een storing terug te zetten`, rule: "D1 Time Travel, Durable Objects point-in-time recovery (docs/ops/backup-and-restore.md)" },
  ...KEPT_ROWS.nl,
] : [
  { kind: "Bookkeeping: invoices, documents, payments, the ledger, the audit log", how_long: "While the company uses Purser", then: `After it leaves, deleted ${days(OFFBOARD_GRACE_DAYS)} later; or kept ${years(ARCHIVE_YEARS)} when the company asks for an archive`, rule: "OFFBOARD_GRACE_DAYS, ARCHIVE_YEARS (cloud/src/privacy.ts)" },
  { kind: "E-mail to your invoice address that was no invoice", how_long: `${days(mailDays)} after someone said so`, then: "The message is deleted, also when Purser refused it and nothing from it is in your books; that it came, when, and its size stay. An e-mail nobody looked at is never deleted: the owners are asked after the same time. One with an invoice in it stays with the bookkeeping, and so does one from before Purser counted this. The backups keep a deleted message up to " + `${days(BACKUP_DAYS)}; the copy outside Cloudflare, once it is on, keeps it longer`, rule: NO_INVOICE_RULE },
  { kind: "A pilot that ended and was not extended", how_long: `${days(CLOSE_DAYS)} after its end; at most ${days(WAIT_DAYS)} longer while a request of the company has no answer`, then: `Closed; its data deleted ${days(OFFBOARD_GRACE_DAYS)} later (no archive)`, rule: "CLOSE_DAYS, WAIT_DAYS (cloud/src/pilotEnd.ts)" },
  { kind: "People: names, e-mail addresses, linked accounts, passkeys", how_long: "While the person has access", then: "Removed or replaced by a pseudonym when the person is erased or the company leaves", rule: "eraseUser (cloud/src/privacy.ts)" },
  { kind: "From which browser (its name) and which country a person signs in", how_long: `${PLACE_KEEP_DAYS} days after the last time`, then: "Deleted by the daily job", rule: "PLACE_KEEP_DAYS (cloud/src/newPlace.ts)" },
  { kind: "Sessions", how_long: "Until they end", then: `Their rows deleted ${days(SESSION_ROW_KEEP_MS / 86_400_000)} after`, rule: "SESSION_ROW_KEEP_MS (cloud/src/sessions.ts)" },
  { kind: "The cloud's security log (network, never a full address)", how_long: days(SECURITY_LOG_KEEP_DAYS), then: "Deleted by the daily job; a database trigger refuses earlier", rule: "SECURITY_LOG_KEEP_DAYS (cloud/src/securityLog.ts)", table: "security_log" },
  { kind: `How a person, an API key or an agent normally works: on how many days at which hour, from which country, with which kinds of act, and roughly how high the highest amount was. So the guard can notice when somebody else acts in your name, but not always, and only after about ${MIN_SPAN_DAYS / 7} weeks of use. No single act, no judgement of anybody's work, and never to an AI model`, how_long: `Counted over ${days(BASELINE_DAYS)}, anew every day`, then: "Yesterday's count is written over; gone when the person is erased or the company leaves", rule: "BASELINE_DAYS (src/guard/behaviour.ts), guard_baselines (cloud/src/guardBaselines.ts)" },
  { kind: "Owner recovery requests", how_long: `Unapproved: ${days(RECOVERY_REQUEST_TTL_MS / 86_400_000)}; approved: ${days(RECOVERY_APPROVED_KEEP_DAYS)}`, then: "Deleted by the daily job", rule: "RECOVERY_REQUEST_TTL_MS, RECOVERY_APPROVED_KEEP_DAYS (cloud/src/recovery.ts)" },
  { kind: "Repeated requests (idempotency keys)", how_long: `${IDEMPOTENCY_HOURS} hours`, then: "Deleted by the daily job", rule: "IDEMPOTENCY_HOURS (cloud/src/idempotency.ts)" },
  { kind: "Backups: copies of the database (D1) and of each company's engine at any moment", how_long: `Up to ${BACKUP_DAYS} days`, then: `What was erased or deleted is still in those copies for up to ${BACKUP_DAYS} days, then gone. Once the nightly sealed copy at a second place is switched on, that copy stays: no end is fixed for it yet. They are used only to restore after an outage`, rule: "D1 Time Travel, Durable Objects point-in-time recovery (docs/ops/backup-and-restore.md)" },
  ...KEPT_ROWS.en,
];

/** What an erasure never touches, and why; English or Dutch. */
export const erasureKeeps = (nl = false): { what: string; why: string; how_long: string }[] => nl ? [
  { what: "De voorwaarden die iemand tekende en de handtekening", why: "Het bewijs van een betaling: één byte anders en het klopt niet meer", how_long: "Met de boekhouding" },
  { what: "Het auditlog en het grootboek met hun hashketens", why: "De hash van elke rij dekt de vorige; ze worden heel bewaard of heel verwijderd, nooit bewerkt", how_long: "Met de boekhouding" },
  { what: "Een naam waar die tekende: de goedkeuringen in de engine, de reden van een betaling (payment.rationale), 'getekend door' in de maandrapporten", why: "De naam hoort bij het verslag van wie goedkeurde (de passkey tekent de hash van de voorwaarden; de naam staat ernaast), en de auditrijen zijn met hashes aan elkaar geketend; alleen het account van de persoon wordt een pseudoniem", how_long: "Met de boekhouding" },
  { what: `De boekhouding (${STATUTORY_TABLES.length} soorten records)`, why: `Het bedrijf moet zijn boeken ${years(ARCHIVE_YEARS, true)} bewaren (artikel 2:10 BW, artikel 52 AWR); de naam van de persoon erin wordt een pseudoniem`, how_long: `Zolang het bedrijf Purser gebruikt, daarna ${days(OFFBOARD_GRACE_DAYS, true)}, of ${years(ARCHIVE_YEARS, true)} in een archief` },
] : [
  { what: "The terms a person signed and their signature", why: "A payment's proof: one changed byte and it no longer verifies", how_long: "With the bookkeeping" },
  { what: "The hash-chained audit log and ledger", why: "Each row's hash covers the one before; they are kept whole or deleted whole, never edited", how_long: "With the bookkeeping" },
  { what: "A name where it signed: the engine's approvals, a payment's reasons (payment.rationale), signed_by in the monthly reports", why: "The name is part of the record of who approved (the passkey signs the terms' hash; the name is kept beside it), and the audit rows are hash-chained; only the person's account becomes a pseudonym", how_long: "With the bookkeeping" },
  { what: `The bookkeeping (${STATUTORY_TABLES.length} kinds of record)`, why: `The company must keep its books ${years(ARCHIVE_YEARS)} (Article 2:10 BW, Article 52 AWR); the person's name in them is replaced by a pseudonym`, how_long: `While the company uses Purser, then ${days(OFFBOARD_GRACE_DAYS)}, or ${years(ARCHIVE_YEARS)} archived` },
];

/** What Purser encrypts of the company's data, with which of its keys, and what the purge does with each; English or Dutch. */
export const SEALED_SAID = {
  en: "Encrypted with your company's own key; Purser can open them to do its work; not end to end.",
  nl: "Versleuteld met de eigen sleutel van je bedrijf; Purser kan ze openen om zijn werk te doen; niet end to end.",
} as const;
export const sealedData = (nl = false): Sealed[] => nl ? [
  { what: "Facturen en documenten van leveranciers, ontvangen e-mail, het archief, klaargezette exports", where: "De bestandsopslag van Purser Cloud", how: "Elk bestand met een eigen sleutel (sealed_files), versleuteld onder de documentensleutel van je bedrijf (tenant_deks) of je eigen KMS-sleutel", purge: "Eerst de sleutels (sealed_files, de documentensleutel), dan de bestanden: een kopie die ergens achterblijft, gaat niet meer open zodra de 30 dagen van de back-ups voorbij zijn; de nachtelijke versleutelde kopie op een tweede plek, zodra die aan staat, bevat die sleutels ook en heeft nog geen einddatum", sealed: true },
  { what: "De documenten en de gelezen scantekst die de engine bewaart", where: "De engine van je bedrijf", how: "De bestandssleutel van de engine (engine_file_keys), op dezelfde manier versleuteld", purge: "De engine wordt eerst gewist; de bestandssleutel gaat met de documentensleutels", sealed: true },
  { what: "Gekoppelde accounts, webhookgeheimen, meldadressen, chatkoppelingen, wat je over een datalek opschreef", where: "De database (D1)", how: "De oauth- en veldensleutels van je bedrijf (tenant_deks) of je eigen KMS-sleutel", purge: "Verwijderd met de sleutels van het bedrijf", sealed: true },
  { what: "Het bedrijfsformulier met de namen van de eigenaren, de precieze voorwaarden van verzoeken via de API, en Pursers identiteitscontrole van een pilotbedrijf", where: "De database (D1: headless_kyb, headless_asks, pilot_kyb)", how: "De veldensleutel van je bedrijf (tenant_deks) of je eigen KMS-sleutel (sinds wanneer: paper_seal_state); Pursers identiteitscontrole onder een sleutel van Purser zelf", purge: "Verwijderd met de sleutels van het bedrijf; Pursers identiteitscontrole blijft de zeven jaar staan", sealed: true },
  { what: "Bankbestanden voor je eigen bank (SEPA pain.001): naam en IBAN van de ontvanger, het bedrag, de hash van de getekende voorwaarden", where: "De engine van je bedrijf (bank_files); in de cloud alleen ids, die hash en tijden (filed_payouts)", how: "Niet door Purser versleuteld; Cloudflare versleutelt het in opslag. Een tweede vraag geeft dezelfde bytes terug; niets wordt twee keer klaargezet", purge: "Met de boekhouding bewaard; gewist met de engine", sealed: false },
  { what: "Wat uit een factuur gelezen is: de hele lezing, met de volledige IBAN, de leverancier, het nummer, de bedragen", where: "De database en de engine (onder meer reading_json)", how: "In de database niet door Purser versleuteld. In de engine alleen als de rekeningen van je bedrijf zijn omgezet (de regel hieronder): erop wordt gezocht en vergeleken. Het document zelf is versleuteld, de tekst die eruit gelezen is niet. Cloudflare versleutelt het in opslag", purge: "Met de boekhouding", sealed: false },
  { what: "De vingerafdruk van een rekening, om de rekening van een leverancier te vergelijken", where: "De engine van je bedrijf en de database (supplier_list, invoices)", how: "Een SHA-256 van de IBAN: een vingerafdruk, geen versleuteling. Is je bedrijf omgezet (account_mark_state), dan een HMAC-SHA-256 onder een sleutel van je bedrijf, en bewaart de engine de volledige IBAN's en de gelezen tekst versleuteld; in de getekende voorwaarden en in auditrijen van daarvoor blijven ze leesbaar", purge: "Met de boekhouding; de sleutel gaat met de bestandssleutel van de engine", sealed: false },
] : [
  { what: "Supplier invoices and documents, received e-mail, the archive, staged exports", where: "Purser Cloud's file store", how: "Each file with its own key (sealed_files), encrypted under your company's documents key (tenant_deks) or your own KMS key", purge: "Their keys first (sealed_files, the documents key), then the files: a copy left anywhere no longer opens once the backups' 30 days are over; the nightly sealed copy at a second place, once switched on, holds those keys too and has no end date yet", sealed: true },
  { what: "The documents and the read scan text the engine keeps", where: "Your company's engine", how: "The engine's file key (engine_file_keys), encrypted the same way", purge: "The engine is wiped first; its file key goes with the documents keys", sealed: true },
  { what: "Linked accounts, webhook secrets, alert targets, chat hooks, what you wrote about a data breach", where: "The database (D1)", how: "Your company's oauth and fields keys (tenant_deks) or your own KMS key", purge: "Deleted with the company's keys", sealed: true },
  { what: "The company form with the owners' names, the exact terms of requests through the API, and Purser's identity check of a pilot company", where: "The database (D1: headless_kyb, headless_asks, pilot_kyb)", how: "Your company's fields key (tenant_deks) or your own KMS key (since when: paper_seal_state); Purser's identity check under a key of Purser itself", purge: "Deleted with the company's keys; Purser's identity check stays its seven years", sealed: true },
  { what: "Bank files for your own bank (SEPA pain.001): the payee's name and IBAN, the amount, the hash of the signed terms", where: "Your company's engine (bank_files); in the cloud only ids, that hash and times (filed_payouts)", how: "Not encrypted by Purser; Cloudflare encrypts it at rest. A second request gives back the same bytes; nothing is filed twice", purge: "Kept with the bookkeeping; wiped with the engine", sealed: false },
  { what: "What was read from an invoice: the whole reading, with the full IBAN, the supplier, its number, the amounts", where: "The database and the engine (reading_json among others)", how: "Not encrypted by Purser in the database. In the engine only once your company's accounts were converted (the line below): it is searched and compared on. The document itself is encrypted, the text read from it is not. Cloudflare encrypts it at rest", purge: "With the bookkeeping", sealed: false },
  { what: "The fingerprint of an account, to compare a supplier's account with", where: "Your company's engine and the database (supplier_list, invoices)", how: "A SHA-256 of the IBAN: a fingerprint, not encryption. Once your company was converted (account_mark_state), an HMAC-SHA-256 under a key of your company, and the engine keeps full IBANs and the read text encrypted; in the signed terms and in audit rows from before they stay readable", purge: "With the bookkeeping; its key goes with the engine's file key", sealed: false },
];

/** The page's facts; the legal hold only for a signed-in owner (it may name an order), never a key. */
export async function yourData(sql: Sql, tenantId: string, owner: boolean, nl = false, deployment: Deployment = {}, now = new Date()): Promise<Record<string, unknown>> {
  const hold = owner ? await legalHold(sql, tenantId) : null;
  return { engine: tenantId === "t_demo_company" ? null : await engineStands(sql, tenantId, nl), processors: await whoGets(sql, tenantId, deployment), coming: comingWords(now, nl), register_as_of: REGISTER_AS_OF, retention: await retentionHere(sql, tenantId, nl), erasure_keeps: erasureKeeps(nl), sealed: sealedData(nl), sealed_said: SEALED_SAID[nl ? "nl" : "en"], legal_hold: owner ? (hold ? { since: hold.set_at, reason: hold.reason } : null) : undefined };
}

/** The changes still to come, and an emergency that began a short while ago (`began`), in the reader's language (also on the Agents page: a new model). */
export const comingWords = (now: Date, nl: boolean, list = ANNOUNCED) => current(now.toISOString().slice(0, 10), list).map((a) => ({ id: a.id, what: a.what, from: a.from, to: a.to, says: a.says[nl ? "nl" : "en"], starts_on: a.starts_on, sooner_because: a.emergency?.[nl ? "nl" : "en"] ?? null, ...(a.began ? { began: true as const } : {}) }));
