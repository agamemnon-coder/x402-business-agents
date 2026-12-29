// The second door for a pilot company's own invoice (29 Dec 2026, the owner: "when pilots upload: simply a tick with
// acceptance that our software may read it"; docs/pilot/agreement-gate.md, "The second door"). The gate of ./pilotAgreement.ts
// stays as it is for every way in. This lets one thing past it although the signed agreement is not on record:
//
//   an upload in the portal (POST /v1/engine/documents) by a signed-in person, for a sandbox company, while an owner of that
//   company has said, in the words below, that Purser and Claude may read it
//
// Asked in this order (requireOwnUploadOpen), each time a file is handed in, before a byte is stored or shown to a model, and
// once more right before the engine takes it (./engine/routes.ts):
//   1. a person, signed in with their own passkey, who may bring in invoices: never a key, an agent, or a look around
//   2. a sandbox company that is open; never the demo or a trial
//   3. its signed agreement was not withdrawn: what the platform closed on purpose a tick does not open
//   4. a consent on record that is not withdrawn, of today's text (its version and its committed SHA-256), given by somebody who
//      is an owner of the company now
//   5. every service that would touch the invoice is named in those words, and the third-party register records the transfer to
//      each, as the gate asks it
// Not asked: whom to call after a leak, and whether Purser's own agreement with each service is on record. The words the owner
// ticks name those services instead (NAMED). Then come the pilot's end, its quota, the storage and the scan, as for every file.
//
// It is a permission and an instruction, never a signed agreement, and it does not say that a lawyer read it.
import { transferGaps, type TransferRow } from "../../src/compliance/transferRecord.js";
import REGISTER from "../../docs/compliance/third-parties.json" with { type: "json" };
import { readElsewhere } from "./aiReader.js";
import type { Caller } from "./auth.js";
import { randomToken } from "./crypto.js";
import { isDemoTenant } from "./guest/guest.js";
import { logEvent } from "./log.js";
import { isSandbox, PilotRefused } from "./pilot.js";
import { agreementOf, AGREEMENT_WITHDRAWN, requireOwnInvoicesOpen, isGateRefusal, servicesTouching, TRANSFER_MISSING, type TransferRows } from "./pilotAgreement.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";
import { isTryTenant } from "./try/start.js";

export type OwnReadLanguage = "en" | "nl";

/**
 * What an owner ticks, and what the page shows under "What happens to my invoice?". A change of one word is another text:
 * raise `version` and add its hashes to OWN_READ_HASHES (test/own-read-consent.test.ts prints them); never edit an older entry,
 * a company may have ticked it. Everyone is then asked again.
 */
export const OWN_READ_TEXT = {
  version: "1",
  en: {
    tick: "Purser and Claude (AI by Anthropic) may read this invoice to check it. I may share it.",
    also: "This goes for your next invoices too, until you withdraw it.",
    what: "What happens to my invoice?",
    lines: [
      "Purser gets the whole invoice.",
      "Cloudflare stores it for Purser.",
      "Claude reads it, in the United States. Anthropic makes Claude.",
      "An alert names the supplier and the amount.",
      "It goes by Cloudflare or Resend, or by Twilio for WhatsApp.",
      "Purser never pays a real account in the pilot.",
      "You can withdraw this at any time. No new invoice comes in then.",
      "What is already here stays until your company is deleted.",
      "This tick is not a signed agreement.",
    ],
    links: [["Privacy statement", "https://purseragent.com/privacy-statement"], ["Data processing agreement", "https://purseragent.com/dpa"], ["Every service Purser uses", "https://purseragent.com/subprocessors"]],
  },
  nl: {
    tick: "Purser en Claude (AI van Anthropic) mogen deze factuur lezen om hem te controleren. Ik mag hem delen.",
    also: "Dit geldt ook voor je volgende facturen, tot je het intrekt.",
    what: "Wat gebeurt er met mijn factuur?",
    lines: [
      "Purser krijgt de hele factuur.",
      "Cloudflare bewaart hem voor Purser.",
      "Claude leest hem, in de Verenigde Staten. Anthropic maakt Claude.",
      "Een melding noemt de leverancier en het bedrag.",
      "Die gaat via Cloudflare of Resend, of via Twilio voor WhatsApp.",
      "In de pilot betaalt Purser nooit naar een echte rekening.",
      "Je kunt dit altijd intrekken. Dan komt er geen nieuwe factuur binnen.",
      "Wat er al is, blijft tot je bedrijf wordt verwijderd.",
      "Deze vink is geen getekende overeenkomst.",
    ],
    links: [["Privacyverklaring", "https://purseragent.com/nl/privacy"], ["Verwerkersovereenkomst", "https://purseragent.com/nl/verwerkersovereenkomst"], ["Elke dienst die Purser gebruikt", "https://purseragent.com/subprocessors"]],
  },
} as const;

/** The text as it is hashed: every word the page shows with it, a line each, and where its links lead. */
export function ownReadText(language: OwnReadLanguage): string {
  const t = OWN_READ_TEXT[language];
  return [t.tick, t.also, t.what, ...t.lines, ...t.links.map(([w, to]) => `${w}: ${to}`)].join("\n");
}

/** The SHA-256 of each text ever shown, by its version: what a consent keeps comes from here, never from a request. */
export const OWN_READ_HASHES: Readonly<Record<string, Readonly<Record<OwnReadLanguage, string>>>> = {
  "1": { en: "c28bfa9d6d5dd6bd4eb305d954055521911e7fc808d9b557fe0a7337ec626778", nl: "ed5bccaa75139217b2e6e65f69ad2abf9f3e3e2bbbcece45d23cafff020c1c2e" },
};

/** Also cloud/migrations/0159_own_read_consents.sql and 0001_init.sql (test/own-read-consent.test.ts holds them equal). */
export const OWN_READ_SCHEMA = "CREATE TABLE IF NOT EXISTS own_read_consents (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, text_version TEXT NOT NULL, language TEXT NOT NULL CHECK (language IN ('en', 'nl')), text_sha256 TEXT NOT NULL CHECK (length(text_sha256) = 64), given_at TEXT NOT NULL, withdrawn_at TEXT, withdrawn_by TEXT, PRIMARY KEY (tenant_id, user_id))";

export interface OwnReadConsent { user_id: string; text_version: string; language: OwnReadLanguage; text_sha256: string; given_at: string }

/**
 * The company's consent that counts now, the newest first: not withdrawn, of today's text, and given by a person who is an
 * owner of the company at this moment. A table that is missing is thrown: that is never a consent.
 */
export async function standingConsent(sql: Sql, tenantId: string): Promise<OwnReadConsent | null> {
  const rows = await sql.all<OwnReadConsent>(`SELECT c.user_id, c.text_version, c.language, c.text_sha256, c.given_at FROM own_read_consents c
    JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.user_id AND u.role = 'owner' AND u.erased_at IS NULL
    LEFT JOIN people_access a ON a.tenant_id = c.tenant_id AND a.user_id = c.user_id
    WHERE c.tenant_id = ? AND c.withdrawn_at IS NULL AND c.text_version = ? AND a.deactivated_at IS NULL ORDER BY c.given_at DESC, c.user_id`, [tenantId, OWN_READ_TEXT.version]);
  return rows.find((r) => OWN_READ_HASHES[r.text_version]?.[r.language] === r.text_sha256) ?? null;
}

/** The services the words above name. An invoice that could reach another one keeps the signed agreement: nobody ticked that name. */
const NAMED: ReadonlySet<string> = new Set(["cloudflare", "anthropic", "resend", "twilio"]);

const DEPLOYED: TransferRows = new Map((REGISTER.providers as { id: string; transfer?: TransferRow }[]).map((p) => [p.id, p.transfer]));

/** Why this company cannot have the second door at all, whoever asks and whatever was ticked; null: a tick can open it. */
async function shutFor(sql: Sql, tenantId: string, now: Date, rows: TransferRows): Promise<PilotRefused | "not_offered" | null> {
  if (readElsewhere() || isDemoTenant(tenantId) || isTryTenant(tenantId) || !(await isSandbox(sql, tenantId))) return "not_offered";
  const t = await sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [tenantId]);
  if (!t || t.closed_at) return "not_offered";
  if ((await agreementOf(sql, tenantId))?.withdrawn_at) return new PilotRefused(403, "agreement_withdrawn", AGREEMENT_WITHDRAWN);
  for (const id of await servicesTouching(sql, tenantId)) {
    if (!NAMED.has(id)) return "not_offered";
    const gaps = transferGaps(rows.get(id));
    if (!gaps.length) continue;
    logEvent("error", "transfer_record_missing", { tenant: tenantId, provider: id, missing: gaps.join(", ") }, now);
    return new PilotRefused(403, "transfer_record_missing", TRANSFER_MISSING);
  }
  return null;
}

/** Who asks, as ./auth.ts knows them. */
export type Asker = Pick<Caller, "kind" | "user" | "via" | "scopes">;
/** A person signed in with their own passkey: no key, no linked account, no look around with the pilot key. */
const isPerson = (w: Asker): w is Asker & { user: string } => w.kind === "session" && !!w.user && !w.via;

/**
 * The gate for one upload in the portal: open as ever once the agreement is on record, else by the second door. Which of the
 * two let it in, or the gate's own refusal. Only POST /v1/engine/documents calls it; every other way in asks
 * requireOwnInvoicesOpen (test/own-read-consent.test.ts holds the list).
 */
export async function requireOwnUploadOpen(sql: Sql, tenantId: string, who: Asker, now: Date, rows: TransferRows = DEPLOYED): Promise<"agreement" | "consent"> {
  let refused: PilotRefused;
  try { await requireOwnInvoicesOpen(sql, tenantId, now, rows); return "agreement"; } catch (e) { if (!isGateRefusal(e)) throw e; refused = e; }
  if (!isPerson(who) || !(who.scopes.has("ap") || who.scopes.has("admin"))) throw refused;
  const shut = await shutFor(sql, tenantId, now, rows);
  if (shut) throw shut === "not_offered" ? refused : shut;
  // Last, so that nothing lies between this answer and the file but the count of the company's quota.
  if (!(await standingConsent(sql, tenantId))) throw refused;
  return "consent";
}

/** What the page needs to know (GET /v1/me own_read); null where the second door does not exist or is not needed. */
export interface OwnReadState {
  /** closed: a tick cannot open it now; ask: nobody's consent stands; given: one does. */
  state: "closed" | "ask" | "given";
  /** Whether this person, once signed in with their passkey, may give it and take it back: an owner. */
  may: boolean;
  version: string;
  given_at: string | null;
  /** Whether this person gave it. */
  mine: boolean;
}

export async function ownReadState(sql: Sql, tenantId: string, who: Pick<Caller, "kind" | "user" | "role">, now: Date, rows: TransferRows = DEPLOYED): Promise<OwnReadState | null> {
  if (who.kind !== "session" || !who.user) return null;
  const shut = await shutFor(sql, tenantId, now, rows);
  if (shut === "not_offered") return null;
  const c = await standingConsent(sql, tenantId);
  return { state: shut ? "closed" : c ? "given" : "ask", may: who.role === "owner", version: OWN_READ_TEXT.version, given_at: c?.given_at ?? null, mine: c?.user_id === who.user };
}

/** Only an owner in person speaks for the company here. */
function ownerInPerson(who: Asker): string {
  if (!isPerson(who) || !who.scopes.has("admin")) throw new PilotRefused(403, "own_read_person", "only an owner of the company, signed in with their own passkey, says whether Purser may read its invoices; a key or an agent never does. Nothing was changed");
  return who.user;
}

const eventStmt = (sql: Sql, tenantId: string, at: string, kind: string, actor: string, detail: Record<string, string>) =>
  new TenantDb(sql, tenantId).insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at, kind, actor, detail_json: JSON.stringify(detail) });

/**
 * Keeps that this owner ticked the text, with its event, both or neither. `version`: which text the page showed; another one
 * than today's is refused, so nobody accepts words they did not see. The hash is the committed one. Ticked before and still
 * standing: nothing is written.
 */
export async function giveConsent(sql: Sql, tenantId: string, who: Asker, b: { version: string; language: OwnReadLanguage }, now: Date, rows: TransferRows = DEPLOYED): Promise<void> {
  const user = ownerInPerson(who);
  if (b.version !== OWN_READ_TEXT.version) throw new PilotRefused(409, "own_read_text", "this text has changed since: open the page again, read it and tick it again; nothing was recorded");
  const shut = await shutFor(sql, tenantId, now, rows);
  if (shut === "not_offered") throw new PilotRefused(403, "not_sandbox", "only a test company hands in an invoice with this tick; nothing was recorded");
  if (shut) throw shut;
  const sha = OWN_READ_HASHES[b.version]![b.language], at = now.toISOString();
  const had = await standingConsent(sql, tenantId);
  if (had?.user_id === user && had.language === b.language) return;
  await sql.batch([
    { sql: `INSERT INTO own_read_consents (tenant_id, user_id, text_version, language, text_sha256, given_at, withdrawn_at, withdrawn_by) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)
      ON CONFLICT(tenant_id, user_id) DO UPDATE SET text_version = excluded.text_version, language = excluded.language, text_sha256 = excluded.text_sha256, given_at = excluded.given_at, withdrawn_at = NULL, withdrawn_by = NULL`,
    params: [tenantId, user, b.version, b.language, sha, at] },
    eventStmt(sql, tenantId, at, "own_read.consent_given", user, { text_version: b.version, language: b.language, text_sha256: sha }),
  ]);
}

/**
 * Takes it back for the company: every consent that stands, whoever gave it, so that no colleague's older tick keeps the door
 * open. From then on no new invoice comes in this way; what is here stays. Twice is once.
 */
export async function withdrawConsent(sql: Sql, tenantId: string, who: Asker, now: Date): Promise<void> {
  const user = ownerInPerson(who), at = now.toISOString();
  if (!(await sql.first("SELECT 1 AS x FROM own_read_consents WHERE tenant_id = ? AND withdrawn_at IS NULL", [tenantId]))) return;
  await sql.batch([
    { sql: "UPDATE own_read_consents SET withdrawn_at = ?, withdrawn_by = ? WHERE tenant_id = ? AND withdrawn_at IS NULL", params: [at, user, tenantId] },
    eventStmt(sql, tenantId, at, "own_read.consent_withdrawn", user, { text_version: OWN_READ_TEXT.version }),
  ]);
}
