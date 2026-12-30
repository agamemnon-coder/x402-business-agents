// Whether a provider's transfer row in the third-party register (docs/compliance/third-parties.json) is recorded in full
// (22 Dec 2026): the company Purser contracts with, its country, where the data goes, the legal basis of the transfer,
// a link to the provider's own page, the day it was checked and who read it. Purser Cloud takes in no invoice of a company's own
// while a service that would touch it has an incomplete row (cloud/src/pilotAgreement.ts). "Recorded" says that it
// was read and written down, never that it is lawful or approved. Pure: no file, no clock, so the Worker can use it.

/** One provider's transfer row, as the register holds it (./thirdParties.ts describes each field). */
export interface TransferRow {
  contracting_entity: string; entity_country: string; data_country: string; dpf_checked: string; mechanism: string;
  /** The provider's own pages (and the official Data Privacy Framework list) the row was read from. */
  links?: string[];
  /** The day they were last read (YYYY-MM-DD). */
  checked?: string;
  /** Who read them that day: a person, or software (READ_BY). A row that has the day and not this is not recorded. */
  read_by?: string;
  /** What those pages could not show, in words: never left out in silence. */
  not_verified?: string[];
}

/** A check older than this is reported, never refused on: the row says when it was made. */
export const TRANSFER_CHECK_MAX_AGE_DAYS = 365;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The two answers to who read it. Software alone is none: it says who told it to, and the day that person took the open points for their account. */
const READ_BY = /^(?:a person|software, on the owner's instruction, who accepted the open points on \d{4}-\d{2}-\d{2})$/;
/** Whether software read it and no person did. */
export const readBySoftware = (t: TransferRow | undefined): boolean => READ_BY.test(t?.read_by ?? "") && t!.read_by !== "a person";
const country = (s: string): boolean => /^[A-Z]{2}$/.test(s);

/** The EU-US Data Privacy Framework, and the legal bases that hold without it, as the register words them. */
const FRAMEWORK = /data privacy framework|\bDPF\b/i;
const OTHER_BASIS = /standard contractual clauses|\bSCCs?\b|binding corporate rules|\bBCRs?\b/i;

/**
 * What is missing from the row, in words; empty when every field is recorded. A row that contradicts itself is missing its
 * legal basis: a company that is not on the Data Privacy Framework's list cannot rely on that framework alone.
 */
export function transferGaps(t: TransferRow | undefined): string[] {
  if (!t) return ["the whole row"];
  const gaps: string[] = [];
  if (!t.contracting_entity.trim() || t.contracting_entity === "not recorded") gaps.push("the company");
  if (!country(t.entity_country)) gaps.push("its country");
  if (!country(t.data_country)) gaps.push("where the data goes");
  const unlisted = /: not listed$/.test(t.dpf_checked) && FRAMEWORK.test(t.mechanism) && !OTHER_BASIS.test(t.mechanism);
  if (!t.mechanism.trim() || t.mechanism === "none recorded" || unlisted) gaps.push("the legal basis of the transfer");
  if (!/^\d{4}-\d{2}-\d{2}: (?:not )?listed$/.test(t.dpf_checked)) gaps.push("the Data Privacy Framework check");
  if (!t.links?.length || !t.links.every((l) => l.startsWith("https://"))) gaps.push("a link to its terms");
  if (!DAY.test(t.checked ?? "")) gaps.push("the day it was checked");
  else if (!READ_BY.test(t.read_by ?? "")) gaps.push("who read it");
  return gaps;
}

/** Whether the row's check is older than TRANSFER_CHECK_MAX_AGE_DAYS on `now` (a row with no date has a gap instead). */
export const transferCheckOld = (t: TransferRow | undefined, now: Date): boolean =>
  DAY.test(t?.checked ?? "") && now.getTime() - Date.parse(`${t!.checked}T00:00:00.000Z`) > TRANSFER_CHECK_MAX_AGE_DAYS * 86_400_000;
