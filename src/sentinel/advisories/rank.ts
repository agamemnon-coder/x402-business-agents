// Purser's open advisories, the exploited ones first, each with the day it must be fixed by (P17-009). In: the committed
// snapshots (./snapshot.ts), the lockfiles as they are now, the OpenVEX statements, the osv-scanner.toml ignores and the
// entries of docs/security/advisories/waiting.json. The day is an argument: no clock and no network here.
//
//   exploited (in CISA's KEV)            critical, whatever its CVSS: 7 days from the day CISA listed it, or CISA's own day;
//                                        never later than its own severity gives
//   likely to be exploited (EPSS >= 10%) high at least
//   the rest                             the advisory's own severity; one nobody scored counts as high
//
// The days a severity gives are docs/security/policies/vulnerability-management.md's, counted from the advisory's
// publication, not from the day Purser noticed it. A `not_affected` statement holds an advisory until the ignore beside
// its lockfile ends, and in a product's lockfile only with such an ignore: the statement may be about another copy; `fixed` holds nothing, since the package is still there. Waiting changes no date: it says why there
// is no fix to choose and when a person looks again, and it ends.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { lockedPackages } from "./lockfiles.js";
import { addDays, Day, daysBetween, DIR, isDay, sha256, type Snapshots } from "./snapshot.js";

export type Level = "critical" | "high" | "medium" | "low";
const LEVELS: readonly Level[] = ["critical", "high", "medium", "low"];
/** Days to a fix, from docs/security/policies/vulnerability-management.md (test/open-advisories.test.ts holds them equal). */
export const FIX_WITHIN: Readonly<Record<Level, number>> = { critical: 7, high: 30, medium: 60, low: 90 };
export const EPSS_LIKELY = 0.1;
/** The longest a waiting entry may stand before a person looks again. */
export const WAIT_AT_MOST = 90;

const Wait = z.object({
  id: z.string(), package: z.string(), version: z.string(), lockfile: z.string(),
  why: z.string().min(80), until_then: z.string().min(40), looked_at: Day, look_again: Day,
}).strict();
export const Waiting = z.object({ schema: z.literal("purser.advisories-waiting/v1"), note: z.string(), entries: z.array(Wait) }).strict();
export type Wait = z.infer<typeof Wait>;

export interface Statement { name: string; status: string }
export interface OpenAdvisory {
  id: string; aliases: string[]; package: string; version: string; ecosystem: string; lockfiles: string[];
  level: Level; exploited: { cve: string; added: string; due: string; ransomware: boolean } | null;
  epss: number | null; unscored: boolean; fixed: string[]; published: string | null;
  fix_by: string; days_left: number; waiting: Wait | null;
  /** Why it counts as open although something is written about it. */
  note: string | null;
}
export interface HeldAdvisory { id: string; package: string; version: string; lockfile: string; until: string | null }
export interface Ranked {
  open: OpenAdvisory[]; held: HeldAdvisory[];
  /** Known at the snapshot, no longer in the lockfile it was in. */
  gone: { id: string; package: string; version: string; lockfile: string }[];
  /** Lockfiles changed since the snapshot: what they brought in has not been looked up. */
  changed: string[];
  problems: string[];
}

/** The ids an osv-scanner.toml ignores, each with the day the ignore ends. */
export function ignoresOf(toml: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const b of toml.split("[[IgnoredVulns]]").slice(1)) {
    const id = b.match(/^id = "([^"]+)"$/m)?.[1], until = b.match(/^ignoreUntil = (\d{4}-\d{2}-\d{2})$/m)?.[1];
    if (id) out.set(id, until && isDay(until) ? until : "0000-00-00");
  }
  return out;
}

export interface RankInput {
  snapshots: Snapshots; day: string; statements: readonly Statement[]; waiting: readonly Wait[];
  /** A lockfile's text now, null when it is gone; and its osv-scanner.toml, null when it has none. */
  lockfile: (path: string) => string | null; ignores: (path: string) => string | null;
  /** Whether a lockfile is a product's, not a tool's or a test's. */
  product?: (path: string) => boolean;
}

export function rankAdvisories(i: RankInput): Ranked {
  const { snapshots: s, day } = i;
  const status = new Map<string, Set<string>>();
  for (const x of i.statements) status.set(x.name, (status.get(x.name) ?? new Set()).add(x.status));
  const now = new Map<string, Set<string>>(), changed: string[] = [], problems: string[] = [];
  for (const [path, sum] of Object.entries(s.lockfiles)) {
    const text = i.lockfile(path);
    now.set(path, new Set(text === null ? [] : lockedPackages(path, text).map((p) => `${p.name}@${p.version}`)));
    if (text !== null && sha256(text) !== sum) changed.push(path);
  }
  const open: OpenAdvisory[] = [], held: HeldAdvisory[] = [], gone: Ranked["gone"] = [], used = new Set<Wait>();
  for (const k of s.known) {
    const ids = [k.id, ...k.aliases], words = new Set(ids.flatMap((x) => [...(status.get(x) ?? [])]));
    const where: string[] = [];
    let note: string | null = null;
    for (const lock of k.lockfiles) {
      const at = { id: k.id, package: k.package, version: k.version, lockfile: lock };
      if (!now.get(lock)?.has(`${k.package}@${k.version}`)) { gone.push(at); continue; }
      const toml = i.ignores(lock), ig = toml ? ignoresOf(toml) : new Map<string, string>();
      const until = ids.map((x) => ig.get(x)).filter((x): x is string => x !== undefined).sort().at(-1) ?? null;
      const bare = until === null && (i.product?.(lock) ?? false);
      if (words.has("not_affected") && !words.has("affected") && !bare && (until === null || until >= day)) { held.push({ ...at, until }); continue; }
      if (until !== null && until < day) note = `its ignore in ${dirname(lock)}/osv-scanner.toml ended on ${until}`;
      else if (words.has("fixed") && !words.has("affected")) note = "stated fixed, still in the lockfile";
      else if (bare && words.has("not_affected") && !words.has("affected")) note = `stated not_affected, but no ignore beside ${lock} says it is about this copy`;
      else if (!words.size) note = "nothing written about it yet";
      where.push(lock);
    }
    if (!where.length) continue;
    const cves = ids.filter((x) => x.startsWith("CVE-"));
    const listed = cves.filter((c) => s.kev.has(c)).map((c) => ({ cve: c, ...s.kev.get(c)! })).sort((a, b) => a.due.localeCompare(b.due))[0] ?? null;
    const scores = cves.map((c) => s.epss.get(c)).filter((x): x is number => typeof x === "number");
    const epss = scores.length ? Math.max(...scores) : null;
    let own: Level = k.severity ?? (k.notice ? "low" : "high");
    if (epss !== null && epss >= EPSS_LIKELY && LEVELS.indexOf(own) > 1) own = "high";
    const level: Level = listed ? "critical" : own, from = k.published ?? s.asOf;
    // CISA's list brings the day forward, never back: what was late before it was listed stays late.
    const fix_by = [addDays(from, FIX_WITHIN[own]), ...(listed ? [addDays(from > listed.added ? from : listed.added, FIX_WITHIN.critical), listed.due] : [])].sort()[0]!;
    const waits = where.map((l) => i.waiting.find((w) => ids.includes(w.id) && w.package === k.package && w.version === k.version && w.lockfile === l) ?? null);
    for (const w of waits) if (w) used.add(w);
    const waiting = waits.every((w) => w !== null && w.look_again >= day) ? waits[0]! : null;
    open.push({ id: k.id, aliases: k.aliases, package: k.package, version: k.version, ecosystem: k.ecosystem, lockfiles: where, level, exploited: listed, epss, unscored: k.severity === null && !k.notice, fixed: k.fixed, published: k.published, fix_by, days_left: daysBetween(day, fix_by), waiting, note });
  }
  for (const w of i.waiting) {
    const label = `${w.id} (${w.package} ${w.version}, ${w.lockfile})`;
    if (!used.has(w)) problems.push(`waiting.json: ${label} is not open any more; take the entry out`);
    if (w.looked_at > day) problems.push(`waiting.json: ${label} was looked at on ${w.looked_at}, a day to come`);
    if (daysBetween(w.looked_at, w.look_again) > WAIT_AT_MOST) problems.push(`waiting.json: ${label} waits more than ${WAIT_AT_MOST} days`);
    if (w.look_again < day) problems.push(`waiting.json: ${label} was to be looked at again by ${w.look_again}`);
  }
  for (const o of open) if (o.days_left < 0 && !o.waiting) problems.push(`${o.id} (${o.package} ${o.version}) was to be fixed by ${o.fix_by}, and nothing says why it is not`);
  open.sort((a, b) => Number(b.exploited !== null) - Number(a.exploited !== null) || LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || (b.epss ?? -1) - (a.epss ?? -1) || a.fix_by.localeCompare(b.fix_by) || `${a.id} ${a.package}@${a.version}`.localeCompare(`${b.id} ${b.package}@${b.version}`));
  return { open, held, gone, changed: changed.sort(), problems };
}

/** The ranking of the repository at `root`, from its committed files. */
export function rankRepository(root: string, snapshots: Snapshots, day: string): Ranked {
  const text = (p: string) => (existsSync(join(root, p)) ? readFileSync(join(root, p), "utf8") : null);
  const vex = z.object({ statements: z.array(z.object({ vulnerability: z.object({ name: z.string() }), status: z.string() })) }).parse(JSON.parse(text("docs/security/vex/purser.openvex.json")!));
  const waiting = text(`${DIR}/waiting.json`), scan = text(".github/workflows/osv-scanner.yml") ?? "";
  // The second list of the workflow is the tools' and the tests'; whatever is not in it counts as a product's.
  const tools = new Set([...scan.slice(scan.indexOf("--output=osv-tooling.sarif")).matchAll(/--lockfile=(?:[a-z-]+\.(?:json|txt):)?(\S+)/g)].map((m) => m[1]!));
  return rankAdvisories({
    snapshots, day, statements: vex.statements.map((x) => ({ name: x.vulnerability.name, status: x.status })), waiting: waiting ? Waiting.parse(JSON.parse(waiting)).entries : [],
    lockfile: text, ignores: (p) => text(join(dirname(p), "osv-scanner.toml")), product: (p) => !tools.has(p),
  });
}

/** One advisory in one line of plain words. */
export function advisoryLine(o: OpenAdvisory): string {
  const when = o.days_left < 0 ? `was to be fixed by ${o.fix_by} (${-o.days_left} days ago)` : `fix by ${o.fix_by} (${o.days_left === 0 ? "today" : `${o.days_left} days left`})`;
  const why = o.exploited ? `exploited in the wild, on CISA's list since ${o.exploited.added}${o.exploited.ransomware ? ", in ransomware too" : ""}` : o.epss === null ? (o.unscored ? "nobody has scored it, so counted as high" : "no EPSS score") : `EPSS ${(o.epss * 100).toFixed(2)}%`;
  return `${o.level.toUpperCase()} ${o.id} ${o.package} ${o.version}: ${when}; ${why}; ${o.fixed.length ? `fixed in ${o.fixed.join(", ")}` : "no fixed version"}${o.note ? `; ${o.note}` : ""}${o.waiting ? `; waiting, looked at again by ${o.waiting.look_again}` : ""}`;
}
