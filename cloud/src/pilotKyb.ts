// The business identity check of a pilot customer (KYB-lite, 21 Dec 2026; docs/pilot/kyb.md, src/compliance/kyb.ts):
// recorded by the platform owner, with a checkbox that says they checked it, before the company can be made a pilot
// (./pilot.ts setCompanyMode refuses a pilot without one). The platform's own record, one row per company, kept until
// 31 December of the seventh year after the check and then deleted by the daily job (pruneKyb; docs/privacy/retention.md).
//
//   refused   a country Purser serves no customer in (RU, BY); a screening of other names, of another list than this
//             deployment's (docs/evidence/sanctions/record.json), of a list older than seven days when screened, or older
//             than 24 hours; an exact hit on the official list; a potential hit without the owner's review in words; a
//             signatory whose e-mail domain is not the company's without the owner's reason; no checkbox
//   kept      the company's name, registration number as given, country, the signatory's name, the e-mail DOMAIN (not
//             the address) and whether it matched, the screening (result, list version and SHA-256, listed names of any
//             hit), the owner's words for a potential hit or a domain mismatch, who confirmed it and when
//
// Every query names the company (tenant_id). The body is parsed with zod, strict; nothing in it is followed.
import { z } from "zod";
import SANCTIONS_RECORD from "../../docs/evidence/sanctions/record.json" with { type: "json" };
import { domainMatches, emailDomain, KYB_LIST_MAX_AGE_DAYS, KYB_SCREENING_MAX_AGE_MS, kybKeepUntil, kybNamesSha256, KybScreening, REFUSED_COUNTRIES } from "../../src/compliance/kyb.js";
import { logEvent } from "./log.js";
import { SealError } from "./sealed.js";
import { openOwn, sealOwn } from "./sealedContent.js";
import { OWN_CONTENT } from "./sealedContentColumns.js";
import type { Sql } from "./store.js";
import type { CloudScreen } from "./sanctionsList.js";
import { SANCTIONS_THRESHOLD_DEFAULT } from "../../src/compliance/sanctions/rule.js";

export const KYB_TABLE = `CREATE TABLE IF NOT EXISTS pilot_kyb (
  tenant_id TEXT NOT NULL PRIMARY KEY, company_name TEXT NOT NULL, registration_number TEXT NOT NULL, country TEXT NOT NULL,
  signatory_name TEXT NOT NULL, signatory_email_domain TEXT NOT NULL, company_domain TEXT NOT NULL, domain_match INTEGER NOT NULL,
  domain_mismatch_reason TEXT, screening_json TEXT NOT NULL, potential_hit_review TEXT, confirmed_by TEXT NOT NULL,
  confirmed_at TEXT NOT NULL, keep_until TEXT NOT NULL
)`;

export const KybBody = z.object({
  company_name: z.string().trim().min(2).max(200),
  registration_number: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9 .\-/]+$/, "letters, digits, spaces, dots, dashes and slashes"),
  country: z.string().regex(/^[A-Z]{2}$/, "ISO 3166 alpha-2, e.g. NL"),
  signatory_name: z.string().trim().min(2).max(120),
  signatory_email: z.string().email().max(200),
  company_domain: z.string().trim().min(3).max(253).regex(/^(https?:\/\/)?[A-Za-z0-9.-]+\.[A-Za-z]{2,}\/?$/, "the company's domain, e.g. acme.nl"),
  screening: KybScreening,
  domain_mismatch_reason: z.string().trim().min(10).max(500).optional(),
  potential_hit_review: z.string().trim().min(20).max(1000).optional(),
  /** The owner's checkbox: "I checked the register extract, the signatory and the screening". */
  confirmed: z.literal(true),
}).strict();
export type KybBody = z.infer<typeof KybBody>;

/** The list this deployment knows (committed with the code); a test passes its own. */
export interface ListRecord { dataset_sha256: string; version: string; built_at: string }
const DEPLOYED: ListRecord = SANCTIONS_RECORD as ListRecord;

export class KybRefused extends Error {
  constructor(readonly code: "kyb_country" | "kyb_screening" | "kyb_sanctions_hit" | "kyb_review_missing" | "kyb_domain_mismatch" | "kyb_missing" | "kyb_does_not_open", message: string) { super(message); this.name = "KybRefused"; }
}

export interface KybRow {
  company_name: string; registration_number: string; country: string; signatory_name: string; signatory_email_domain: string; company_domain: string;
  domain_match: boolean; domain_mismatch_reason: string | null; screening: KybScreening; potential_hit_review: string | null; confirmed_by: string; confirmed_at: string; keep_until: string;
}

const RANK = { clear: 0, potential: 1, exact: 2 } as const;

/**
 * The check of a KYB record, before anything is written: the row to keep, or a KybRefused saying why not. Pure.
 * `cloud`: the list Purser Cloud holds (./sanctionsList.ts cloudScreen), which the routes always pass: the company and the
 * signatory are screened again here, and a screening that says less than this one finds (clear for a potential hit,
 * anything for an exact one) is refused; null (no list uploaded) refuses, fail closed. The list here is the screening's
 * own, or a newer one: since 24 Dec 2026 it renews itself every day (./sanctionsRenewal.ts). A listed name that only the
 * newer list finds is refused too: nobody reviewed that one. Left out only by a test of the rest of the check.
 */
export function checkKyb(b: KybBody, by: string, now: Date, list: ListRecord = DEPLOYED, cloud?: CloudScreen | null): KybRow {
  if (REFUSED_COUNTRIES.has(b.country)) throw new KybRefused("kyb_country", `a company established in ${b.country} cannot be a Purser customer (the services bans of Regulation (EU) No 833/2014 Art. 5n and 765/2006); nothing was recorded`);
  const s = b.screening;
  if (s.names_sha256 !== kybNamesSha256(b.company_name, b.signatory_name)) throw new KybRefused("kyb_screening", "the screening is of other names than this company and signatory: screen exactly these (npm run sanctions:screen)");
  if (s.list_sha256 !== list.dataset_sha256 || s.list_updated_at !== list.built_at) throw new KybRefused("kyb_screening", `the screening used another sanctions list (${s.list_version}) than this deployment's (${list.version}): update the list, deploy, and screen again`);
  const screened = Date.parse(s.screened_at);
  if (screened > now.getTime() + 5 * 60_000 || now.getTime() - screened > KYB_SCREENING_MAX_AGE_MS) throw new KybRefused("kyb_screening", "the screening is older than 24 hours (or dated in the future): screen again");
  if (screened - Date.parse(s.list_updated_at) > KYB_LIST_MAX_AGE_DAYS * 86_400_000) throw new KybRefused("kyb_screening", `the sanctions list was more than ${KYB_LIST_MAX_AGE_DAYS} days old when screened: run npm run sanctions:update, deploy, and screen again`);
  if (s.result === "exact") throw new KybRefused("kyb_sanctions_hit", `the company or the signatory is on the official sanctions list (${s.hits.filter((h) => h.kind === "exact").map((h) => `${h.listed_name}, ${h.list} ${h.id}`).join("; ")}): no pilot; nothing was recorded`);
  if (cloud !== undefined) {
    // Money-path review (21 Dec 2026, finding 5): the result in the body is not taken on its word.
    if (!cloud) throw new KybRefused("kyb_screening", "Purser Cloud holds no sanctions list to check this screening against: upload this deployment's list (POST /v1/admin/sanctions) and try again; nothing was recorded");
    const same = cloud.sha256 === s.list_sha256;
    if (!same && !(Date.parse(cloud.built_at) > Date.parse(s.list_updated_at))) throw new KybRefused("kyb_screening", `the screening used another sanctions list (${s.list_version}) than the one Purser Cloud holds (${cloud.version}), which is not newer: upload this deployment's list (POST /v1/admin/sanctions) and try again; nothing was recorded`);
    const threshold = Math.min(s.threshold, Number(SANCTIONS_THRESHOLD_DEFAULT));
    const here = [cloud.screen(b.company_name, threshold), cloud.screen(b.signatory_name, threshold)];
    const found = here.some((x) => x.result === "exact") ? "exact" : here.some((x) => x.result === "potential") ? "potential" : "clear";
    const names = here.flatMap((x) => x.hits).slice(0, 3).map((h) => `${h.listed_name}, ${h.list} ${h.id}`).join("; ") || here.map((x) => x.unreadable).filter(Boolean).join("; ");
    if (found === "exact") throw new KybRefused("kyb_sanctions_hit", `screened again here, the company or the signatory is on the official sanctions list (${names}): no pilot; nothing was recorded`);
    if (RANK[found] > RANK[s.result]) throw new KybRefused("kyb_screening", `the screening says "${s.result}", but screened again here against Purser Cloud's list (${cloud.version}) it is "${found}" (${names}): screen again (npm run sanctions:screen) and have a person review the hit; nothing was recorded`);
    const unseen = same ? [] : here.flatMap((x) => x.hits).filter((h) => !s.hits.some((k) => k.list === h.list && k.id === h.id));
    if (unseen.length) throw new KybRefused("kyb_screening", `Purser Cloud's list is newer than the one you screened with, and also finds ${unseen.slice(0, 3).map((h) => `${h.listed_name}, ${h.list} ${h.id}`).join("; ")}: run npm run sanctions:update, deploy, and screen again; nothing was recorded`);
  }
  if (s.result === "potential" && !b.potential_hit_review) throw new KybRefused("kyb_review_missing", `the screening found a potential hit (${s.hits.slice(0, 3).map((h) => `${h.listed_name}, ${h.list} ${h.id}`).join("; ") || "a name it cannot read"}): a person decides; say in potential_hit_review why this is not the listed party`);
  const domain = emailDomain(b.signatory_email);
  if (!domain) throw new KybRefused("kyb_domain_mismatch", "the signatory's e-mail address has no domain");
  const match = domainMatches(domain, b.company_domain);
  if (!match && !b.domain_mismatch_reason) throw new KybRefused("kyb_domain_mismatch", `the signatory's e-mail domain (${domain}) is not the company's (${b.company_domain}): say why in domain_mismatch_reason, or ask for an address at the company's domain`);
  return {
    company_name: b.company_name, registration_number: b.registration_number, country: b.country, signatory_name: b.signatory_name,
    signatory_email_domain: domain, company_domain: b.company_domain.toLowerCase(), domain_match: match, domain_mismatch_reason: match ? null : b.domain_mismatch_reason ?? null,
    screening: s, potential_hit_review: s.result === "potential" ? b.potential_hit_review ?? null : null, confirmed_by: by, confirmed_at: now.toISOString(), keep_until: kybKeepUntil(now),
  };
}

/** Refuses, before a company is made, when its check could not be stored sealed (./sealedContent.ts): nothing half made. */
export async function kybStorable(sql: Sql, tenantId: string): Promise<void> { await sealOwn(sql, "pilot_kyb", "company_name", tenantId, "check"); }

/**
 * Records (or replaces) the company's check. Who and where stands sealed under Purser's own data key (24 Dec 2026,
 * ./sealedContent.ts), not the company's: it is Purser's record and must open for its seven years, also when the company
 * and its keys are gone. Readable: whether the domain matched, who confirmed it, when, and until when it is kept.
 */
export async function recordKyb(sql: Sql, tenantId: string, r: KybRow): Promise<void> {
  await sql.exec(KYB_TABLE);
  const s = (column: string, v: string) => sealOwn(sql, "pilot_kyb", column, tenantId, v);
  const orNull = (column: string, v: string | null) => (v === null ? null : s(column, v));
  await sql.run(`INSERT INTO pilot_kyb (tenant_id, company_name, registration_number, country, signatory_name, signatory_email_domain, company_domain, domain_match, domain_mismatch_reason, screening_json, potential_hit_review, confirmed_by, confirmed_at, keep_until)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(tenant_id) DO UPDATE SET company_name = excluded.company_name, registration_number = excluded.registration_number, country = excluded.country, signatory_name = excluded.signatory_name,
      signatory_email_domain = excluded.signatory_email_domain, company_domain = excluded.company_domain, domain_match = excluded.domain_match, domain_mismatch_reason = excluded.domain_mismatch_reason,
      screening_json = excluded.screening_json, potential_hit_review = excluded.potential_hit_review, confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at, keep_until = excluded.keep_until`,
  [tenantId, await s("company_name", r.company_name), await s("registration_number", r.registration_number), await s("country", r.country), await s("signatory_name", r.signatory_name), await s("signatory_email_domain", r.signatory_email_domain),
    await s("company_domain", r.company_domain), r.domain_match ? 1 : 0, await orNull("domain_mismatch_reason", r.domain_mismatch_reason), await s("screening_json", JSON.stringify(r.screening)), await orNull("potential_hit_review", r.potential_hit_review), r.confirmed_by, r.confirmed_at, r.keep_until]);
}

type Row = Omit<KybRow, "domain_match" | "screening"> & { domain_match: number; screening_json: string };

/** The company's completed check, or null (none, or a database that has no such table yet). One that does not open is KybRefused, never null: it is there. */
export async function kybOf(sql: Sql, tenantId: string): Promise<KybRow | null> {
  let r: Row | null;
  try {
    r = await sql.first<Row>("SELECT company_name, registration_number, country, signatory_name, signatory_email_domain, company_domain, domain_match, domain_mismatch_reason, screening_json, potential_hit_review, confirmed_by, confirmed_at, keep_until FROM pilot_kyb WHERE tenant_id = ?", [tenantId]);
  } catch (e) {
    if (/no such table/i.test(e instanceof Error ? e.message : String(e))) return null;
    throw e;
  }
  if (!r) return null;
  for (const column of OWN_CONTENT.pilot_kyb) {
    const v = r[column];
    if (typeof v !== "string") continue;
    try { r[column] = await openOwn(sql, "pilot_kyb", column, tenantId, v); } catch (e) {
      if (!(e instanceof SealError)) throw e;
      logEvent("error", "sealed_value_unopenable", { tenant: tenantId, table: "pilot_kyb", column });
      throw new KybRefused("kyb_does_not_open", "this company's identity check does not open with this cloud's keys: it is not shown and counts for nothing; restore the sealing key, or record the check again");
    }
  }
  const { screening_json, domain_match, ...rest } = r;
  return { ...rest, domain_match: domain_match === 1, screening: KybScreening.parse(JSON.parse(screening_json)) };
}

/** The daily job: checks past their keep_until (31 December of the seventh year) go. Returns how many. */
export async function pruneKyb(sql: Sql, now: Date): Promise<number> {
  await sql.exec(KYB_TABLE);
  return (await sql.run("DELETE FROM pilot_kyb WHERE keep_until < ?", [now.toISOString().slice(0, 10)])).changes;
}
