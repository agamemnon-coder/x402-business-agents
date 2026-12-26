// The committed snapshots of what the world knows about the packages Purser locks (P17-009, P20-017), in
// docs/security/advisories/: the OSV records that hit a lockfile, CISA's Known Exploited Vulnerabilities catalogue and
// FIRST's EPSS scores for the CVEs among them. Each file's SHA-256 is in pins.json beside the day it was taken and the
// SHA-256 of the source it was made from (npm run open-advisories -- --update writes all four). A file that is not the
// pinned one is refused, never read. The content is data from outside: parsed, matched on ids, never followed.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export const DIR = "docs/security/advisories";
/** A snapshot older than this is called old wherever it is used: CISA adds to its catalogue every week. */
export const OLD_AFTER_DAYS = 14;

/** A day of the calendar: "2027-02-30" is none, and a comparison with it would hold for ever. */
export const isDay = (d: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
export const Day = z.string().refine(isDay, "not a day");
const Sha = z.string().regex(/^[0-9a-f]{64}$/);
const Cve = z.string().regex(/^CVE-\d{4}-\d{4,}$/);
const Id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{3,60}$/);

export const Known = z.object({
  id: Id, aliases: z.array(Id), ecosystem: z.enum(["npm", "crates.io", "PyPI"]), package: z.string().max(214), version: z.string().max(80),
  lockfiles: z.array(z.string().max(200)).min(1), published: Day.nullable(), severity: z.enum(["critical", "high", "medium", "low"]).nullable(),
  /** A notice that is no vulnerability (RustSec's "unmaintained", "unsound"), in RustSec's word. */
  notice: z.string().regex(/^[a-z-]{1,30}$/).nullable(), fixed: z.array(z.string().max(80)),
}).strict();
export type Known = z.infer<typeof Known>;
const OsvFile = z.object({ schema: z.literal("purser.advisories-osv/v1"), as_of: Day, lockfiles: z.record(z.string(), Sha), packages: z.number().int(), known: z.array(Known),
  /** Every advisory the VEX document names, with the day it was published and one id for the several names of one hole. */
  stated: z.record(Id, z.object({ hole: Id, published: Day.nullable() }).strict()) }).strict();
const KevFile = z.object({ schema: z.literal("purser.advisories-kev/v1"), as_of: Day, catalog_version: z.string().max(40), columns: z.tuple([z.literal("cve"), z.literal("added"), z.literal("due"), z.literal("ransomware")]), rows: z.array(z.tuple([Cve, Day, Day, z.union([z.literal(0), z.literal(1)])])).min(1000) }).strict();
const EpssFile = z.object({ schema: z.literal("purser.advisories-epss/v1"), as_of: Day, model: z.string().max(40), score_date: Day, scores: z.record(Cve, z.number().min(0).max(1).nullable()) }).strict();
const Source = z.object({ url: z.string().url(), sha256: Sha, bytes: z.number().int().positive() }).strict();
const Pin = z.object({ sha256: Sha, sources: z.array(Source).min(1) }).strict();
export const Pins = z.object({ schema: z.literal("purser.advisories-pins/v1"), as_of: Day, files: z.object({ "osv.json": Pin, "kev.json": Pin, "epss.json": Pin }).strict() }).strict();
export type Pins = z.infer<typeof Pins>;

export interface Snapshots {
  asOf: string;
  known: Known[];
  lockfiles: Record<string, string>;
  packages: number;
  stated: Record<string, { hole: string; published: string | null }>;
  kev: Map<string, { added: string; due: string; ransomware: boolean }>;
  kevVersion: string;
  /** null: FIRST has no score for it. A CVE not in the map was not asked for. */
  epss: Map<string, number | null>;
  epssDate: string;
}

export const sha256 = (b: string | Buffer): string => createHash("sha256").update(b).digest("hex");

/** The three snapshots, each held to its pin; null when none is committed. Throws when one is not the pinned one. */
export function readSnapshots(root: string): Snapshots | null {
  const at = (n: string) => join(root, DIR, n);
  if (!existsSync(at("pins.json"))) return null;
  const pins = Pins.parse(JSON.parse(readFileSync(at("pins.json"), "utf8")));
  const read = (n: keyof Pins["files"]): unknown => {
    const text = readFileSync(at(n), "utf8");
    if (sha256(text) !== pins.files[n].sha256) throw new Error(`${DIR}/${n} is not the file pinned in pins.json; take it again with npm run open-advisories -- --update`);
    return JSON.parse(text);
  };
  const osv = OsvFile.parse(read("osv.json")), kev = KevFile.parse(read("kev.json")), epss = EpssFile.parse(read("epss.json"));
  if ([osv.as_of, kev.as_of, epss.as_of].some((d) => d !== pins.as_of)) throw new Error(`${DIR}: the snapshots are not all of ${pins.as_of}`);
  return {
    asOf: pins.as_of, known: osv.known, lockfiles: osv.lockfiles, packages: osv.packages, stated: osv.stated,
    kev: new Map(kev.rows.map(([cve, added, due, r]) => [cve, { added, due, ransomware: r === 1 }])), kevVersion: kev.catalog_version,
    epss: new Map(Object.entries(epss.scores)), epssDate: epss.score_date,
  };
}

const DAY = 86_400_000;
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

/** Refuses a source whose own date is missing or older than a snapshot may be: one that stands still looks like good news. */
export function freshSource(what: string, own: string | undefined, day: string): void {
  if (!own || !isDay(own)) throw new Error(`${what} does not say its day`);
  if (daysBetween(own, day) > OLD_AFTER_DAYS) throw new Error(`${what} is of ${own}, older than ${OLD_AFTER_DAYS} days`);
}

/** How old the snapshots are on a day, in words; `old` when nothing should rest on them any more. */
export function snapshotAge(asOf: string, day: string): { days: number; old: boolean; words: string } {
  if (asOf > day) return { days: daysBetween(asOf, day), old: true, words: `NOT USABLE: dated ${asOf}, a day to come` };
  const days = daysBetween(asOf, day), old = days > OLD_AFTER_DAYS;
  return { days, old, words: old ? `OLD: taken ${asOf}, ${days} days ago (${OLD_AFTER_DAYS} at most); what became known since is not in it` : `taken ${asOf}, ${days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`}` };
}
