// The minimal business identity check of a pilot customer (KYB-lite; regulatory perimeter rows 4 and 5, 21 Dec 2026;
// docs/pilot/kyb.md). Pure and shared: the owner's command screens the names against the official list
// (scripts/sanctions-screen.ts, the committed dataset), Purser Cloud checks the record and keeps it
// (cloud/src/pilotKyb.ts) before a company can be made a pilot (cloud/src/pilot.ts setCompanyMode).
//
// What is checked and kept (GDPR minimisation): the company's name, its registration number as given (KvK or the
// register of its country), its country, the signatory's name, the e-mail DOMAIN only (never the address) and whether it
// matches the company's own domain, and the sanctions screening of the company and the signatory (result, the list's
// version and SHA-256, the listed names of any hit). Not a customer due diligence in the Wwft's sense: Purser is no
// obliged entity; this is what a partner bank asks and what the perimeter's owner actions say.

import { createHash } from "node:crypto";
import { z } from "zod";
import { normaliseName } from "./sanctions/normalise.js";

export const KYB_SCREENING_SCHEMA = "purser.kyb-screening/v1";

/** Countries Purser serves no customer established in: the services bans of Regulation (EU) No 833/2014 Art. 5n and 765/2006. */
export const REFUSED_COUNTRIES: ReadonlySet<string> = new Set(["RU", "BY"]);

/** The most a screening may be older than the check it is recorded with. */
export const KYB_SCREENING_MAX_AGE_MS = 24 * 3_600_000;
/** The list behind the screening may be at most this many days old when it was screened. */
export const KYB_LIST_MAX_AGE_DAYS = 7;

/** E-mail domains that belong to no company: a signatory on one never matches the company's domain. */
export const FREE_MAIL: ReadonlySet<string> = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "icloud.com", "me.com", "proton.me", "protonmail.com", "gmx.com", "gmx.net", "gmx.de", "web.de", "aol.com", "ziggo.nl", "kpnmail.nl", "hetnet.nl", "planet.nl", "xs4all.nl", "mail.ru", "yandex.ru", "yandex.com"]);

/** SHA-256 of the two names as screening reads them: binds a screening to exactly this company and signatory. */
export function kybNamesSha256(company: string, signatory: string): string {
  // A name screening cannot read has no normal form: its own letters bind it, or one such name would stand for another.
  const bound = (n: string) => normaliseName(n) || n.normalize("NFKC").trim().toLowerCase();
  return createHash("sha256").update(`${bound(company)}\n${bound(signatory)}`).digest("hex");
}

export const KybScreening = z.object({
  schema: z.literal(KYB_SCREENING_SCHEMA),
  names_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  list_version: z.string().min(1).max(300),
  list_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** When the list behind it was updated (its dataset's built_at). */
  list_updated_at: z.string().datetime(),
  screened_at: z.string().datetime(),
  threshold: z.number().min(0.5).max(1),
  result: z.enum(["clear", "potential", "exact"]),
  hits: z.array(z.object({ of: z.enum(["company", "signatory"]), kind: z.enum(["exact", "potential"]), score: z.number().min(0).max(1), listed_name: z.string().max(300), list: z.string().max(8), id: z.string().max(64) }).strict()).max(20),
}).strict();
export type KybScreening = z.infer<typeof KybScreening>;

/** The e-mail address's domain, lower case; null for anything that is not an address. */
export function emailDomain(email: string): string | null {
  const m = /^[^@\s]+@([a-z0-9.-]+\.[a-z]{2,})$/i.exec(email.trim());
  return m ? m[1]!.toLowerCase() : null;
}

/** Whether the signatory's e-mail domain is the company's own (or one of its subdomains); a free-mail domain never is. */
export function domainMatches(signatoryDomain: string, companyDomain: string): boolean {
  const c = companyDomain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");
  const s = signatoryDomain.toLowerCase();
  if (!c || FREE_MAIL.has(s) || FREE_MAIL.has(c)) return false;
  return s === c || s.endsWith(`.${c}`);
}

/** Kept until 31 December of the seventh year after the check (with the pilot agreement; docs/privacy/retention.md). */
export const kybKeepUntil = (at: Date): string => `${at.getUTCFullYear() + 7}-12-31`;
