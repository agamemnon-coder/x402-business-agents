// "Your data" (22 Dec 2026, governance): what happens with the company's data, in one page of Records, each part from
// the one source the rest of Purser uses, never a second list:
//   who processes it   the register the compliance documents are made from (docs/compliance/third-parties.json)
//   how long it stays  the constants the purge, the prunes and the pilot's end use (./privacy.ts, ./securityLog.ts,
//                      ./sessions.ts, ./recovery.ts, ./idempotency.ts, ./pilotEnd.ts)
//   a legal hold       the row the purge itself checks (./privacy.ts legalHold), for an owner
//   what erasure keeps the tables the purge keeps as bookkeeping (./privacy.ts STATUTORY_TABLES) and the hash chains
// Words only: the exports and erasures it points to are the routes that exist (GET /v1/me/data, GET /v1/export and the
// staged export, POST /v1/users/{id}/erase). Reads only; every query carries the tenant id.
import REGISTER from "../../docs/compliance/third-parties.json" with { type: "json" };
import { IDEMPOTENCY_HOURS } from "./idempotency.js";
import { CLOSE_DAYS } from "./pilotEnd.js";
import { ARCHIVE_YEARS, legalHold, OFFBOARD_GRACE_DAYS, STATUTORY_TABLES } from "./privacy.js";
import { RECOVERY_APPROVED_KEEP_DAYS, RECOVERY_REQUEST_TTL_MS } from "./recovery.js";
import { SECURITY_LOG_KEEP_DAYS } from "./securityLog.js";
import { SESSION_ROW_KEEP_MS } from "./sessions.js";
import type { Sql } from "./store.js";

export interface Processor { name: string; does: string; data: string[]; where: string; criticality: string }
export interface Kept { kind: string; how_long: string; then: string; rule: string }

type Provider = { name: string; service: string; criticality: string; location: string; data_shared: { level: string; what: string }[] };
/** Who processes the company's data: every provider the product uses (not the ones outside it), as the register says. */
export const processors = (): Processor[] => (REGISTER as { providers: Provider[] }).providers
  .filter((p) => p.criticality !== "not-in-product")
  .map((p) => ({ name: p.name, does: p.service, data: (p.data_shared ?? []).map((d) => d.what), where: p.location, criticality: p.criticality }));
export const REGISTER_AS_OF = (REGISTER as { as_of: string }).as_of;

const days = (n: number, nl = false) => nl ? `${n} ${n === 1 ? "dag" : "dagen"}` : `${n} day${n === 1 ? "" : "s"}`;
const years = (n: number, nl = false) => nl ? `${n} jaar` : `${n} years`;
/** How long each kind stays, from the constants the code that deletes it uses; English or Dutch. */
export const retention = (nl = false): Kept[] => nl ? [
  { kind: "Boekhouding: facturen, documenten, betalingen, het grootboek, het auditlog", how_long: "Zolang het bedrijf Purser gebruikt", then: `Na vertrek ${days(OFFBOARD_GRACE_DAYS, true)} later verwijderd; of ${years(ARCHIVE_YEARS, true)} bewaard als het bedrijf om een archief vraagt`, rule: "OFFBOARD_GRACE_DAYS, ARCHIVE_YEARS (cloud/src/privacy.ts)" },
  { kind: "Een pilot die eindigde en niet werd verlengd", how_long: `${days(CLOSE_DAYS, true)} na het einde`, then: `Gesloten; de gegevens ${days(OFFBOARD_GRACE_DAYS, true)} later verwijderd (geen archief)`, rule: "CLOSE_DAYS (cloud/src/pilotEnd.ts)" },
  { kind: "Mensen: namen, e-mailadressen, gekoppelde accounts, passkeys", how_long: "Zolang de persoon toegang heeft", then: "Verwijderd of vervangen door een pseudoniem als de persoon gewist wordt of het bedrijf vertrekt", rule: "eraseUser (cloud/src/privacy.ts)" },
  { kind: "Sessies", how_long: "Tot ze eindigen", then: `De rijen ${days(SESSION_ROW_KEEP_MS / 86_400_000, true)} later verwijderd`, rule: "SESSION_ROW_KEEP_MS (cloud/src/sessions.ts)" },
  { kind: "Het beveiligingslog van de cloud (netwerk, nooit een volledig adres)", how_long: days(SECURITY_LOG_KEEP_DAYS, true), then: "Verwijderd door de dagelijkse taak; een databasetrigger weigert eerder", rule: "SECURITY_LOG_KEEP_DAYS (cloud/src/securityLog.ts)" },
  { kind: "Herstelverzoeken voor een eigenaar", how_long: `Niet goedgekeurd: ${days(RECOVERY_REQUEST_TTL_MS / 86_400_000, true)}; goedgekeurd: ${days(RECOVERY_APPROVED_KEEP_DAYS, true)}`, then: "Verwijderd door de dagelijkse taak", rule: "RECOVERY_REQUEST_TTL_MS, RECOVERY_APPROVED_KEEP_DAYS (cloud/src/recovery.ts)" },
  { kind: "Herhaalde verzoeken (idempotentiesleutels)", how_long: `${IDEMPOTENCY_HOURS} uur`, then: "Verwijderd door de dagelijkse taak", rule: "IDEMPOTENCY_HOURS (cloud/src/idempotency.ts)" },
] : [
  { kind: "Bookkeeping: invoices, documents, payments, the ledger, the audit log", how_long: "While the company uses Purser", then: `After it leaves, deleted ${days(OFFBOARD_GRACE_DAYS)} later; or kept ${years(ARCHIVE_YEARS)} when the company asks for an archive`, rule: "OFFBOARD_GRACE_DAYS, ARCHIVE_YEARS (cloud/src/privacy.ts)" },
  { kind: "A pilot that ended and was not extended", how_long: `${days(CLOSE_DAYS)} after its end`, then: `Closed; its data deleted ${days(OFFBOARD_GRACE_DAYS)} later (no archive)`, rule: "CLOSE_DAYS (cloud/src/pilotEnd.ts)" },
  { kind: "People: names, e-mail addresses, linked accounts, passkeys", how_long: "While the person has access", then: "Removed or replaced by a pseudonym when the person is erased or the company leaves", rule: "eraseUser (cloud/src/privacy.ts)" },
  { kind: "Sessions", how_long: "Until they end", then: `Their rows deleted ${days(SESSION_ROW_KEEP_MS / 86_400_000)} after`, rule: "SESSION_ROW_KEEP_MS (cloud/src/sessions.ts)" },
  { kind: "The cloud's security log (network, never a full address)", how_long: days(SECURITY_LOG_KEEP_DAYS), then: "Deleted by the daily job; a database trigger refuses earlier", rule: "SECURITY_LOG_KEEP_DAYS (cloud/src/securityLog.ts)" },
  { kind: "Owner recovery requests", how_long: `Unapproved: ${days(RECOVERY_REQUEST_TTL_MS / 86_400_000)}; approved: ${days(RECOVERY_APPROVED_KEEP_DAYS)}`, then: "Deleted by the daily job", rule: "RECOVERY_REQUEST_TTL_MS, RECOVERY_APPROVED_KEEP_DAYS (cloud/src/recovery.ts)" },
  { kind: "Repeated requests (idempotency keys)", how_long: `${IDEMPOTENCY_HOURS} hours`, then: "Deleted by the daily job", rule: "IDEMPOTENCY_HOURS (cloud/src/idempotency.ts)" },
];

/** What an erasure never touches, and why; English or Dutch. */
export const erasureKeeps = (nl = false): { what: string; why: string; how_long: string }[] => nl ? [
  { what: "De voorwaarden die iemand tekende en de handtekening", why: "Het bewijs van een betaling: één byte anders en het klopt niet meer", how_long: "Met de boekhouding" },
  { what: "Het auditlog en het grootboek met hun hashketens", why: "De hash van elke rij dekt de vorige; ze worden heel bewaard of heel verwijderd, nooit bewerkt", how_long: "Met de boekhouding" },
  { what: `De boekhouding (${STATUTORY_TABLES.length} soorten records)`, why: `Het bedrijf moet zijn boeken ${years(ARCHIVE_YEARS, true)} bewaren (artikel 2:10 BW, artikel 52 AWR); de naam van de persoon erin wordt een pseudoniem`, how_long: `Zolang het bedrijf Purser gebruikt, daarna ${days(OFFBOARD_GRACE_DAYS, true)}, of ${years(ARCHIVE_YEARS, true)} in een archief` },
] : [
  { what: "The terms a person signed and their signature", why: "A payment's proof: one changed byte and it no longer verifies", how_long: "With the bookkeeping" },
  { what: "The hash-chained audit log and ledger", why: "Each row's hash covers the one before; they are kept whole or deleted whole, never edited", how_long: "With the bookkeeping" },
  { what: `The bookkeeping (${STATUTORY_TABLES.length} kinds of record)`, why: `The company must keep its books ${years(ARCHIVE_YEARS)} (Article 2:10 BW, Article 52 AWR); the person's name in them is replaced by a pseudonym`, how_long: `While the company uses Purser, then ${days(OFFBOARD_GRACE_DAYS)}, or ${years(ARCHIVE_YEARS)} archived` },
];

/** The page's facts; the legal hold only for an owner (it may name an order). */
export async function yourData(sql: Sql, tenantId: string, owner: boolean, nl = false): Promise<Record<string, unknown>> {
  const hold = owner ? await legalHold(sql, tenantId) : null;
  return { processors: processors(), register_as_of: REGISTER_AS_OF, retention: retention(nl), erasure_keeps: erasureKeeps(nl), legal_hold: owner ? (hold ? { since: hold.set_at, reason: hold.reason } : null) : undefined };
}
