// The agreement gate (22 Dec 2026; docs/pilot/agreement-gate.md): no invoice of a company's own goes into Purser Cloud
// before the platform's owner recorded the pilot agreement that company signed. Two parts:
//
//   the record   one row per company (pilot_agreement, migration 0051): the version of the text, its
//                language and the SHA-256 of each text accepted with it (migration 0085), the day, and the name and
//                role of who signed. The hashes come from docs/compliance/binding-texts.json, never from the request;
//                a version that is not in it is refused. Written by a person of the platform, signed in with their own passkey and asked
//                for it again (cloud/src/app.ts POST /v1/admin/tenants/{id}/agreement); a key alone is refused. One gap: an
//                admin who has no passkey yet registers the first one with the key, so until then whoever holds the
//                key can make one and sign in. A new record replaces the old one, and the event names the version it
//                replaced. Nothing
//                removes it while the company is open; it can be withdrawn (withdrawAgreement), which closes the gate and
//                deletes nothing.
//   the gate     requireOwnInvoicesOpen: the one function every way in for a company's own invoices and files asks,
//                before a byte is stored or shown to a model. It also asks whether the third-party register records the
//                services that would touch them (docs/compliance/third-parties.json; ../../src/compliance/transferRecord.ts).
//                Ask Purser over the company's own books asks it too (ownInvoicesRefusal): no model reads them before.
//
// Closed on any doubt: no row, no table, a row that cannot be read. Practice invoices, the made-up mailbox and the demo
// are not asked. Neither are the public trial and the pilot in 5 minutes (./try/), which can take a visitor's own files
// with no agreement and, while PURSER_LEGAL_ENTITY is not set, no terms either: the owner decides about those. Nothing is
// deleted and nothing already in is hidden: a company from before this gate keeps all it has, and takes in nothing new of
// its own until its agreement is recorded.
import { z } from "zod";
import { keeperRow, elsewhere, readerRow } from "./aiReader.js";
import BINDING from "../../docs/compliance/binding-texts.json" with { type: "json" };
import REGISTER from "../../docs/compliance/third-parties.json" with { type: "json" };
import { type GateCode, isGateCode } from "../../src/compliance/gateCodes.js";
import { kybKeepUntil } from "../../src/compliance/kyb.js";
import { transferCheckOld, transferGaps, type TransferRow } from "../../src/compliance/transferRecord.js";
import { randomToken } from "./crypto.js";
import { isDemoTenant } from "./guest/guest.js";
import { logEvent } from "./log.js";
import { companyMode, PilotRefused } from "./pilot.js";
import { companyClaudeOff } from "./pilotReads.js";
import type { Sql } from "./store.js";
import { missingAgreements, providerName } from "./subprocessorAgreements.js";
import { TenantDb } from "./tenant.js";
import { isTryTenant } from "./try/start.js";

const oneLine = (max: number) => z.string().trim().min(2).max(max).regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u, "plain text on one line");

export const LeakContact = z.object({
  name: oneLine(120),
  email: z.string().trim().max(254).email("an e-mail address that is read"),
  phone: z.string().trim().max(30).regex(/^\+?[0-9][0-9 ()./-]{6,}$/, "a phone number, with its country code"),
}).strict();
export type LeakContact = z.infer<typeof LeakContact>;

export const AgreementBody = z.object({
  /** The version printed on the signed text (docs/compliance/templates/pilot-agreement.md), e.g. 0.2. */
  version: z.string().regex(/^\d{1,3}\.\d{1,3}$/, "the version printed on the signed text, e.g. 0.2"),
  /** The language of the text they signed. The hashes are never asked for: strict() refuses a request that brings one. */
  language: z.enum(["en", "nl"]),
  signed_on: z.string().date("the day it was signed, YYYY-MM-DD"),
  signatory_name: oneLine(120),
  signatory_role: oneLine(80),
  /** Whom Purser calls at the company when its data may have leaked: the data processing agreement promises to tell it. */
  leak_contact: LeakContact,
  /** The person's checkbox: "I have the signed agreement". */
  confirmed: z.literal(true),
}).strict();
export type AgreementBody = z.infer<typeof AgreementBody>;

/** draft: its document control says so; counsel_open: the notes in it that are still open for a lawyer. */
interface AcceptedText { doc: string; version: string; sha256: string; draft?: boolean; counsel_open?: number }
const COMMITTED: Readonly<Record<string, Readonly<Record<AgreementBody["language"], readonly AcceptedText[]>>>> = BINDING.agreements;

/** Each text accepted with this version of the agreement in this language, with its committed SHA-256; refused when none is committed. */
export function acceptedTexts(version: string, language: AgreementBody["language"]): readonly AcceptedText[] {
  const texts = Object.hasOwn(COMMITTED, version) ? COMMITTED[version]![language] : undefined;
  if (!texts?.length) throw new PilotRefused(400, "agreement_version", `Purser has no committed text of version ${version} of the agreement: use the version printed on the signed text (${Object.keys(COMMITTED).join(", ")}); nothing was recorded`);
  return texts;
}

/**
 * The general terms someone accepts who opens a company with a pilot key (27 Dec 2026, Art. 6:234 BW): of the newest committed
 * texts, the terms and the acceptable use policy in both languages, each with its version and the SHA-256 of what its page
 * shows. POST /v1/auth/starter asks for exactly this version and keeps the list with the acceptance.
 */
export const PILOT_TERMS: { readonly version: string; readonly texts: readonly { doc: string; version: string; sha256: string }[] } = (() => {
  const newest = COMMITTED[Object.keys(COMMITTED).at(-1)!]!, of = (l: AgreementBody["language"]) => newest[l].filter((t) => /\/(?:terms-of-service|algemene-voorwaarden|acceptable-use|aanvaardbaar-gebruik)\.md$/.test(t.doc));
  const texts = [...of("en"), ...of("nl")].map(({ doc, version, sha256 }) => ({ doc: doc.split("/").at(-1)!, version, sha256 }));
  if (texts.length !== 4) throw new Error("docs/compliance/binding-texts.json: the newest agreement does not hold the terms and the acceptable use policy in both languages");
  return { version: texts[0]!.version, texts };
})();

/** Whether these texts are not all final: one is a draft, has an open note, or does not say; none at all is not final either. */
const notFinal = (texts: readonly AcceptedText[] | null | undefined): boolean => !texts?.length || !texts.every((t) => t.draft === false && t.counsel_open === 0);
/** Whether the committed file calls this version, in this language, a draft; one it does not hold counts as one. */
export const isDraftVersion = (version: string, language: AgreementBody["language"]): boolean => notFinal(Object.hasOwn(COMMITTED, version) ? COMMITTED[version]![language] : null);

/** language and texts are null for a record without its texts (made before migration 0085, or by a version that does not keep them). */
export interface AgreementRow { version: string; language: AgreementBody["language"] | null; texts: readonly AcceptedText[] | null; /** Whether a text of it was not final when it was recorded, or is not now; null: no text on record. */ draft: boolean | null; signed_on: string; signatory_name: string; signatory_role: string; recorded_by: string; recorded_at: string; keep_until: string; /** When this record was withdrawn, or null. */ withdrawn_at: string | null }

const missingTable = (e: unknown): boolean => /no such table/i.test(e instanceof Error ? e.message : String(e));

/** The language and texts kept with exactly this record: never those of one it replaced. */
async function textsOf(sql: Sql, tenantId: string, r: { version: string; recorded_at: string }): Promise<Pick<AgreementRow, "language" | "texts" | "draft">> {
  try {
    const t = await sql.first<{ language: AgreementBody["language"]; texts_json: string }>("SELECT language, texts_json FROM pilot_agreement_texts WHERE tenant_id = ? AND version = ? AND recorded_at = ?", [tenantId, r.version, r.recorded_at]);
    if (t) {
      const texts = JSON.parse(t.texts_json) as AcceptedText[];
      return { language: t.language, texts, draft: notFinal(texts) || (Object.hasOwn(COMMITTED, r.version) && isDraftVersion(r.version, t.language)) };
    }
  } catch (e) {
    if (!missingTable(e)) throw e;
  }
  return { language: null, texts: null, draft: null };
}

/** The company's recorded agreement, or null (none, or a database without the table). Any other failure is thrown. */
export async function agreementOf(sql: Sql, tenantId: string): Promise<AgreementRow | null> {
  let row: Omit<AgreementRow, "texts" | "language" | "draft" | "withdrawn_at">;
  try {
    const r = await sql.first<Omit<AgreementRow, "texts" | "language" | "draft" | "withdrawn_at">>("SELECT version, signed_on, signatory_name, signatory_role, recorded_by, recorded_at, keep_until FROM pilot_agreement WHERE tenant_id = ?", [tenantId]);
    if (!r) return null;
    row = r;
  } catch (e) {
    if (missingTable(e)) return null;
    throw e;
  }
  // Outside the catch: a table of withdrawals that is missing is thrown, never read as "not withdrawn".
  const gone = await sql.first<{ withdrawn_at: string }>("SELECT withdrawn_at FROM pilot_agreement_withdrawals WHERE tenant_id = ? AND recorded_at = ?", [tenantId, row.recorded_at]);
  return { ...row, ...(await textsOf(sql, tenantId, row)), withdrawn_at: gone?.withdrawn_at ?? null };
}

export interface CompanyAgreement { version: string; signed_on: string; withdrawn_on?: string; /** Its text is no final one: it opens nothing. */ draft?: true }

/** Whether a record's text is final. One that cannot be read is not: one bad row never hides the other companies. */
const isFinal = (sql: Sql, r: { tenant_id: string; version: string; recorded_at: string }): Promise<boolean> => textsOf(sql, r.tenant_id, r).then((t) => t.draft === false, () => false);

/** Each company's recorded version and day, and the day it was withdrawn, for the platform's own page (./platformView.ts): never who signed. */
export async function agreementsByCompany(sql: Sql): Promise<Map<string, CompanyAgreement>> {
  try {
    const rows = await sql.all<{ tenant_id: string; version: string; signed_on: string; recorded_at: string; withdrawn_at: string | null }>("SELECT a.tenant_id, a.version, a.signed_on, a.recorded_at, w.withdrawn_at FROM pilot_agreement a LEFT JOIN pilot_agreement_withdrawals w ON w.tenant_id = a.tenant_id AND w.recorded_at = a.recorded_at");
    const out = new Map<string, CompanyAgreement>();
    for (const r of rows) out.set(r.tenant_id, { version: r.version, signed_on: r.signed_on, ...(r.withdrawn_at ? { withdrawn_on: r.withdrawn_at.slice(0, 10) } : {}), ...((await isFinal(sql, r)) ? {} : { draft: true as const }) });
    return out;
  } catch (e) {
    if (missingTable(e)) return new Map();
    throw e;
  }
}

/**
 * Records (or replaces) the company's agreement, and the event its owners read, both or neither: a gate opened without a
 * word in the company's own log would be one nobody can explain later. A day still to come is refused: an agreement is
 * recorded once signed. The event says the version, the language and the day, never who signed.
 */
export async function recordAgreement(sql: Sql, tenantId: string, b: AgreementBody, by: string, now: Date): Promise<{ agreement: AgreementRow; leak_contact: LeakContact; replaced: string | null }> {
  // Two hours ahead of UTC: just after midnight in the Netherlands the day signed is not tomorrow.
  if (b.signed_on > new Date(now.getTime() + 2 * 3_600_000).toISOString().slice(0, 10)) throw new PilotRefused(400, "agreement_day", "the day signed is still to come: record the agreement once it is signed; nothing was recorded");
  const texts = acceptedTexts(b.version, b.language);
  const was = await agreementOf(sql, tenantId);
  // Later than the record it replaces, also within one millisecond: a withdrawal names its record by this moment.
  const at = was && was.recorded_at >= now.toISOString() ? new Date(Date.parse(was.recorded_at) + 1).toISOString() : now.toISOString();
  const r: AgreementRow = { version: b.version, language: b.language, texts, draft: notFinal(texts), signed_on: b.signed_on, signatory_name: b.signatory_name, signatory_role: b.signatory_role, recorded_by: by, recorded_at: at, keep_until: kybKeepUntil(now), withdrawn_at: null };
  await sql.batch([{ sql: `INSERT INTO pilot_agreement (tenant_id, version, signed_on, signatory_name, signatory_role, recorded_by, recorded_at, keep_until) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(tenant_id) DO UPDATE SET version = excluded.version, signed_on = excluded.signed_on, signatory_name = excluded.signatory_name, signatory_role = excluded.signatory_role,
      recorded_by = excluded.recorded_by, recorded_at = excluded.recorded_at, keep_until = excluded.keep_until`,
  params: [tenantId, r.version, r.signed_on, r.signatory_name, r.signatory_role, r.recorded_by, r.recorded_at, r.keep_until] },
  { sql: "INSERT INTO pilot_agreement_texts (tenant_id, version, recorded_at, language, texts_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT(tenant_id) DO UPDATE SET version = excluded.version, recorded_at = excluded.recorded_at, language = excluded.language, texts_json = excluded.texts_json",
    params: [tenantId, r.version, r.recorded_at, r.language, JSON.stringify(texts)] },
  // The contact goes in the same write, and in no event, notice or log: an event says that one is on record at most.
  { sql: "INSERT INTO pilot_leak_contacts (tenant_id, name, email, phone, recorded_by, recorded_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(tenant_id) DO UPDATE SET name = excluded.name, email = excluded.email, phone = excluded.phone, recorded_by = excluded.recorded_by, recorded_at = excluded.recorded_at",
    params: [tenantId, b.leak_contact.name, b.leak_contact.email, b.leak_contact.phone, by, r.recorded_at] },
  event(sql, tenantId, r.recorded_at, "pilot.agreement_recorded", by, { version: r.version, language: r.language, signed_on: r.signed_on, replaced: was?.version ?? "none" })]);
  return { agreement: r, leak_contact: b.leak_contact, replaced: was?.version ?? null };
}

/** Whom to call at this company when its data may have leaked, or null. A table that is missing is thrown: the gate stays closed. */
export const leakContactOf = (sql: Sql, tenantId: string): Promise<(LeakContact & { recorded_at: string }) | null> =>
  sql.first<LeakContact & { recorded_at: string }>("SELECT name, email, phone, recorded_at FROM pilot_leak_contacts WHERE tenant_id = ?", [tenantId]);

/**
 * For the platform admin during an incident (docs/compliance/incident-response.md): every company that has data here,
 * closed ones too until they are purged, with whom to call, or null where nobody is on record. Never the demo or a trial.
 */
export async function leakContacts(sql: Sql): Promise<{ id: string; slug: string; name: string; closed: boolean; contact: (LeakContact & { recorded_at: string }) | null }[]> {
  const rows = await sql.all<{ id: string; slug: string; company: string; closed_at: string | null; name: string | null; email: string; phone: string; recorded_at: string }>(
    "SELECT t.id, t.slug, t.name AS company, t.closed_at, l.name, l.email, l.phone, l.recorded_at FROM tenants t LEFT JOIN pilot_leak_contacts l ON l.tenant_id = t.id WHERE t.name <> '[purged]' ORDER BY t.slug");
  return rows.filter((r) => !isDemoTenant(r.id) && !isTryTenant(r.id))
    .map((r) => ({ id: r.id, slug: r.slug, name: r.company, closed: !!r.closed_at, contact: r.name === null ? null : { name: r.name, email: r.email, phone: r.phone, recorded_at: r.recorded_at } }));
}

/** The company's own security event, written in the same batch as what it is about: both or neither. */
const event = (sql: Sql, tenantId: string, at: string, kind: string, actor: string, detail: Record<string, string | null>) =>
  new TenantDb(sql, tenantId).insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at, kind, actor, detail_json: JSON.stringify(detail) });

/**
 * Withdraws the record as it stands: from then on no new invoice of the company's own is taken in. It deletes nothing,
 * pays nothing back and stops no payment: the record, its texts and all that is already in stay. Only a new record opens
 * the way in again. Null: there is none; already: it was withdrawn before, and nothing is written.
 */
export async function withdrawAgreement(sql: Sql, tenantId: string, by: string, now: Date): Promise<{ agreement: AgreementRow; already: boolean } | null> {
  const a = await agreementOf(sql, tenantId);
  if (!a) return null;
  if (a.withdrawn_at) return { agreement: a, already: true };
  const at = now.toISOString(), id = `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`;
  // Only the record that was read, and only while it stands: another one made meanwhile, or a withdrawal that was first,
  // leaves both writes empty. What is answered is then read from the database, never assumed.
  await sql.batch([
    { sql: "INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) SELECT a.tenant_id, ?, ?, 'pilot.agreement_withdrawn', ?, ? FROM pilot_agreement a WHERE a.tenant_id = ? AND a.recorded_at = ? AND NOT EXISTS (SELECT 1 FROM pilot_agreement_withdrawals w WHERE w.tenant_id = a.tenant_id AND w.recorded_at = a.recorded_at)",
      params: [id, at, by, JSON.stringify({ version: a.version, signed_on: a.signed_on }), tenantId, a.recorded_at] },
    { sql: "INSERT INTO pilot_agreement_withdrawals (tenant_id, recorded_at, version, withdrawn_at, withdrawn_by) SELECT a.tenant_id, a.recorded_at, a.version, ?, ? FROM pilot_agreement a WHERE a.tenant_id = ? AND a.recorded_at = ? AND NOT EXISTS (SELECT 1 FROM pilot_agreement_withdrawals w WHERE w.tenant_id = a.tenant_id AND w.recorded_at = a.recorded_at)",
      params: [at, by, tenantId, a.recorded_at] }]);
  const is = await agreementOf(sql, tenantId), written = !!(await sql.first("SELECT id FROM security_events WHERE tenant_id = ? AND id = ?", [tenantId, id]));
  if (!is?.withdrawn_at || is.recorded_at !== a.recorded_at) throw new PilotRefused(409, "agreement_replaced", `${written ? "the older record was withdrawn, and a new one was made right after it, which stands" : "a new record of this agreement was made at the same moment: nothing was withdrawn"}. Look at the new record and withdraw that one if it should not stand`);
  return { agreement: is, already: !written };
}

/**
 * The daily job: records past keep_until (31 December of the seventh year) of a company that is closed or gone. An open
 * company's record stays, so this job never closes the gate on a company in use.
 */
export async function pruneAgreements(sql: Sql, now: Date): Promise<number> {
  try {
    const gone = (await sql.run("DELETE FROM pilot_agreement WHERE keep_until < ? AND NOT EXISTS (SELECT 1 FROM tenants t WHERE t.id = pilot_agreement.tenant_id AND t.closed_at IS NULL)", [now.toISOString().slice(0, 10)])).changes;
    // The texts and the withdrawals go with their record.
    try { await sql.run("DELETE FROM pilot_agreement_withdrawals WHERE NOT EXISTS (SELECT 1 FROM pilot_agreement a WHERE a.tenant_id = pilot_agreement_withdrawals.tenant_id)", []); } catch (e) { if (!missingTable(e)) throw e; }
    try { await sql.run("DELETE FROM pilot_agreement_texts WHERE NOT EXISTS (SELECT 1 FROM pilot_agreement a WHERE a.tenant_id = pilot_agreement_texts.tenant_id)", []); } catch (e) { if (!missingTable(e)) throw e; }
    return gone;
  } catch (e) {
    if (missingTable(e)) return 0;
    throw e;
  }
}

// ---- The gate ---------------------------------------------------------------------------------------------------------

export const AGREEMENT_MISSING = "Your own invoices cannot come in yet: Purser has not recorded your signed pilot agreement. Nothing was taken in. Send the signed agreement to your contact at Purser, who records it; until then you can work with practice invoices.";
export const AGREEMENT_WITHDRAWN = "Your own invoices cannot come in any more: the record of your pilot agreement was withdrawn. Nothing was taken in. What is already here stays. Ask your contact at Purser; until then you can work with practice invoices.";
export const AGREEMENT_DRAFT = "Your own invoices cannot come in yet: Purser has no final text on record for the pilot agreement you signed; it is a draft, or has open points. Nothing was taken in. Purser finishes the text and asks you to sign it; until then you can work with practice invoices.";
export const LEAK_CONTACT_MISSING = "Your own invoices cannot come in yet: Purser has not recorded whom to call at your company when data may have leaked. Nothing was taken in. Give your contact at Purser a name, an e-mail address and a phone number; until then you can work with practice invoices.";
export const SUBPROCESSOR_MISSING = (name: string): string => `Your own invoices cannot come in yet: Purser has not recorded its agreement with ${name}, a service the data processing agreement names. Nothing was taken in. This is for Purser to finish, not for you; until then you can work with practice invoices.`;
export const TRANSFER_MISSING = "Your own invoices cannot come in yet: Purser's record of a service that would handle them is not complete. Nothing was taken in. This is for Purser to finish, not for you; until then you can work with practice invoices.";

/** The register's row ids the gate asks for, and when. */
export type TouchingService = "cloudflare" | "anthropic" | "aws-bedrock" | "microsoft-azure" | "resend" | "twilio";

/** Whether this deployment has Claude's second route (Amazon Bedrock) switched on: set by the Worker from its own settings. */
let bedrockOn = false;
export const useBedrockSetting = (on: boolean): void => { bedrockOn = on; };
/** Whether this deployment's e-mail goes through Cloudflare, not Resend (./mailOut.ts); set by the Worker, as above. */
let mailByCloudflare = false;
export const useMailSetting = (cloudflare: boolean): void => { mailByCloudflare = cloudflare; };
/** The services outside the annex that this deployment uses for an invoice. */
export const switchedOnServices = (): TouchingService[] => (bedrockOn ? ["aws-bedrock"] : []);
/** The same, read: who gets a company's data says it too (./whoGets.ts). */
export const bedrockInUse = (): boolean => bedrockOn;

/**
 * The services that would touch an invoice of this company's: Cloudflare holds it, Anthropic reads it unless the company
 * turned Claude off (and Amazon with it, where this deployment uses that route), and Resend or Twilio carry its payee and
 * amount when the company has alerts by e-mail or WhatsApp. Slack, Teams and ntfy get those only at an address of the
 * company's own choosing, so they are the company's services, not Purser's.
 */
export async function servicesTouching(sql: Sql, tenantId: string): Promise<TouchingService[]> {
  const out: TouchingService[] = [keeperRow()];
  if (!(await companyClaudeOff(sql, tenantId))) out.push(...(readerRow() === out[0] ? [] : [readerRow()]), ...switchedOnServices());
  const channels = new Set((await sql.all<{ channel: string }>("SELECT DISTINCT channel FROM alert_targets WHERE tenant_id = ?", [tenantId])).map((r) => r.channel));
  // Cloudflare's own mail (./mailOut.ts) is Cloudflare, named above.
  if (channels.has("email") && !mailByCloudflare) out.push("resend");
  if (channels.has("whatsapp")) out.push("twilio");
  return out;
}

export type TransferRows = ReadonlyMap<string, TransferRow | undefined>;
const DEPLOYED: TransferRows = new Map((REGISTER.providers as { id: string; transfer?: TransferRow }[]).map((p) => [p.id, p.transfer]));

/** What stands in the way of a company's own invoices, or "open": for its own pages (GET /v1/me, the pilot's steps). */
type OwnInvoices = "open" | GateCode;

interface GateState { state: OwnInvoices; provider?: string; gaps?: string[]; old: { provider: TouchingService; checked: string }[] }

/** Whether this is one of the made-up companies of a host outside Cloudflare: on its owner's list, and a sandbox company. Never on the live product, which has no such list. */
export async function madeUpThere(sql: Sql, tenantId: string): Promise<boolean> {
  const names = elsewhere()?.madeUp ?? [];
  if (!names.length) return false;
  const slug = (await sql.first<{ slug: string }>("SELECT slug FROM tenants WHERE id = ?", [tenantId]))?.slug;
  return !!slug && names.includes(slug) && !!(await companyMode(sql, tenantId))?.sandbox;
}

async function gateState(sql: Sql, tenantId: string, now: Date, rows: TransferRows): Promise<GateState> {
  // Not asked: the demo company, and the public trial's and the pilot in 5 minutes' companies (t_try_). Those can bring a
  // visitor's own files with no agreement recorded (docs/pilot/agreement-gate.md, "Not asked here"): the owner's decision.
  if (isDemoTenant(tenantId)) return { state: "open", old: [] };
  // Where another company keeps the data (./aiReader.ts), neither the agreement nor an owner's consent names who gets the invoice: closed, whatever is on record.
  // Open only for a made-up company: one its host's owner named as that, and a sandbox company, which takes test accounts alone (./pilot.ts).
  const there = elsewhere();
  if (await madeUpThere(sql, tenantId)) return { state: "open", old: [] };
  if (there) return { state: "transfer_record_missing", provider: keeperRow(), gaps: ["its name in the agreement and the consent"], old: [] };
  if (isTryTenant(tenantId)) return { state: "open", old: [] };
  const agreement = await agreementOf(sql, tenantId);
  if (!agreement) return { state: "agreement_missing", old: [] };
  if (agreement.withdrawn_at) return { state: "agreement_withdrawn", old: [] };
  // Final only when the record says so: a record without its texts is not known to be, so it is closed.
  if (agreement.draft !== false) return { state: "agreement_draft", old: [] };
  if (!(await leakContactOf(sql, tenantId))) return { state: "leak_contact_missing", old: [] };
  const touching = await servicesTouching(sql, tenantId);
  // Every provider of the data processing agreement that an invoice can reach (src/compliance/dpaSubprocessors.ts), whether
  // or not this very invoice would.
  const [without] = await missingAgreements(sql, touching);
  if (without) return { state: "subprocessor_agreement_missing", provider: without, old: [] };
  const old: GateState["old"] = [];
  for (const id of touching) {
    const row = rows.get(id), gaps = transferGaps(row);
    if (gaps.length) return { state: "transfer_record_missing", provider: id, gaps, old };
    if (transferCheckOld(row, now)) old.push({ provider: id, checked: row!.checked ?? "" });
  }
  return { state: "open", old };
}

/** Whether the company's own invoices are taken in now, and if not, why: the same check as the gate, for a page to say. */
export const ownInvoicesState = async (sql: Sql, tenantId: string, now: Date, rows: TransferRows = DEPLOYED): Promise<OwnInvoices> => (await gateState(sql, tenantId, now, rows)).state;

/** A way in for a company's own invoices or files. Anything else (a practice invoice) is not asked. */
export async function requireOwnInvoicesOpen(sql: Sql, tenantId: string, now: Date, rows: TransferRows = DEPLOYED): Promise<void> {
  const g = await gateState(sql, tenantId, now, rows);
  for (const o of g.old) logEvent("warn", "transfer_check_old", o, now);
  if (g.state === "agreement_missing") throw new PilotRefused(403, "agreement_missing", AGREEMENT_MISSING);
  if (g.state === "agreement_withdrawn") throw new PilotRefused(403, "agreement_withdrawn", AGREEMENT_WITHDRAWN);
  if (g.state === "agreement_draft") throw new PilotRefused(403, "agreement_draft", AGREEMENT_DRAFT);
  if (g.state === "leak_contact_missing") throw new PilotRefused(403, "leak_contact_missing", LEAK_CONTACT_MISSING);
  if (g.state === "subprocessor_agreement_missing") {
    logEvent("error", "subprocessor_agreement_missing", { tenant: tenantId, provider: g.provider! }, now);
    throw new PilotRefused(403, "subprocessor_agreement_missing", SUBPROCESSOR_MISSING(providerName(g.provider!)));
  }
  if (g.state === "transfer_record_missing") {
    logEvent("error", "transfer_record_missing", { tenant: tenantId, provider: g.provider!, missing: g.gaps!.join(", ") }, now);
    throw new PilotRefused(403, "transfer_record_missing", TRANSFER_MISSING);
  }
}

type GateRefusal = PilotRefused & { code: GateCode };
/**
 * The gate's refusal as a company's runner hears it (POST /v1/sync). A runner goes on paying what is signed after a
 * refusal it knows (src/cloudsync/client.ts); one from before 24 December 2026 knows "agreement_missing" and not the
 * codes added since. So every one of them is told with that code, the real one beside it in gate_code.
 */
export const RUNNER_GATE_CODE = "agreement_missing";
/** Whether a refusal is this gate's: it stands until a person records something, so a queued e-mail waits and is not retried. */
export const isGateRefusal = (e: unknown): e is GateRefusal => e instanceof PilotRefused && isGateCode(e.code);

/**
 * The gate's refusal, or null while it is open: for a place that then does less instead of nothing (./ask/routes.ts
 * answers without a model, ./engine/routes.ts still takes the statement of a bank file already made). A check that fails
 * is thrown, never read as open.
 */
export async function ownInvoicesRefusal(sql: Sql, tenantId: string, now: Date): Promise<GateRefusal | null> {
  try { await requireOwnInvoicesOpen(sql, tenantId, now); return null; } catch (e) { if (isGateRefusal(e)) return e; throw e; }
}
