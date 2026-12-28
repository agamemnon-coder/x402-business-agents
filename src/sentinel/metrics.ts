// Security metrics from the committed records (P20-033): how long findings stay open and how long they take to close,
// per severity, and the same for dependency advisories (patch time). The source is the history of
// security/record/purser-security.json, each committed version a dated snapshot of every finding the security agent
// computed that day (`npm run security-metrics` reads them from git). A finding is open from the first snapshot that
// lists it to the first later snapshot that does not; a finding listed again later is a new opening. Days are whole
// UTC days between snapshot dates, so the measure is as fine as the records are frequent, and said so.
//
// Since 25 December also, from two more kinds of committed record:
//   - advisoryTimes: how long a published hole took to be answered in writing and to be patched, from the OpenVEX
//     statements' own dates and the day each advisory was published (docs/security/advisories/osv.json), and how long
//     the open ones have been open. Counted from the later of the publication and Purser's first day, so it is at most:
//     a package that came in later was open for less;
//   - drillTimes: what each game day expected to fire and what fired, and the milliseconds to the first alarm and to the
//     last containment step (docs/evidence/gameday-*.json). A machine's time in a drill, never a person's.
//
// What none of it measures: a person's response to a real incident. None is on record: nothing is in production.

export type Severity = "critical" | "high" | "medium" | "low" | "info";
const SEVERITIES: readonly Severity[] = ["critical", "high", "medium", "low", "info"];

export interface Snapshot { as_of: string; findings: { id: string; severity: Severity; kind: string }[] }
export interface Stat { count: number; median_days: number | null; max_days: number | null }
export interface SecurityMetrics {
  schema: "purser.security-metrics/v1";
  as_of: string;
  snapshots: number;
  first: string | null;
  open: Record<Severity, Stat>;
  closed: Record<Severity, Stat>;
  /** Dependency advisories (kind dependency-advisory): open ages, and the days from first seen to gone (patch time). */
  advisories: { open: Stat; patched: Stat };
  oldest_open: { id: string; severity: Severity; days: number }[];
  note: string;
}

const DAY = 86_400_000;
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const stat = (xs: number[]): Stat => ({ count: xs.length, median_days: median(xs), max_days: xs.length ? Math.max(...xs) : null });
const bySeverity = (rows: { severity: Severity; days: number }[]): Record<Severity, Stat> =>
  Object.fromEntries(SEVERITIES.map((s) => [s, stat(rows.filter((r) => r.severity === s).map((r) => r.days))])) as Record<Severity, Stat>;

/** The metrics of a series of snapshots (any order; one per day kept: the last given for a day). */
export function securityMetrics(input: readonly Snapshot[], asOf: string): SecurityMetrics {
  const perDay = new Map<string, Snapshot>();
  for (const s of input) if (/^\d{4}-\d{2}-\d{2}$/.test(s.as_of) && s.as_of <= asOf) perDay.set(s.as_of, s);
  const series = [...perDay.values()].sort((a, b) => a.as_of.localeCompare(b.as_of));
  const openSince = new Map<string, { since: string; severity: Severity; kind: string }>();
  const closed: { id: string; severity: Severity; kind: string; days: number }[] = [];
  for (const snap of series) {
    const now = new Map(snap.findings.map((f) => [f.id, f]));
    for (const [id, o] of [...openSince]) if (!now.has(id)) { closed.push({ id, severity: o.severity, kind: o.kind, days: days(o.since, snap.as_of) }); openSince.delete(id); }
    for (const f of snap.findings) {
      const o = openSince.get(f.id);
      // The severity it has now (a finding can be raised or lowered while open); open since its first sighting.
      openSince.set(f.id, { since: o?.since ?? snap.as_of, severity: f.severity, kind: f.kind });
    }
  }
  const open = [...openSince].map(([id, o]) => ({ id, severity: o.severity, kind: o.kind, days: days(o.since, asOf) }));
  return {
    schema: "purser.security-metrics/v1", as_of: asOf, snapshots: series.length, first: series[0]?.as_of ?? null,
    open: bySeverity(open), closed: bySeverity(closed),
    advisories: { open: stat(open.filter((o) => o.kind === "dependency-advisory").map((o) => o.days)), patched: stat(closed.filter((c) => c.kind === "dependency-advisory").map((c) => c.days)) },
    oldest_open: open.filter((o) => o.severity !== "info").sort((a, b) => b.days - a.days || SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.id.localeCompare(b.id)).slice(0, 10).map(({ id, severity, days: d }) => ({ id, severity, days: d })),
    note: "From the committed security records' history (security/record/purser-security.json), one snapshot a day; whole days between snapshot dates. A person's response to a real incident is not measured: none is on record.",
  };
}

/** Purser's first day (docs/security/code-scanning-triage.md): no hole was open in it before that. */
export const FIRST_DAY = "2026-10-29";

export interface StatedAdvisory { name: string; status: string; timestamp?: string | undefined }
export interface AdvisoryTimes {
  as_of: string;
  /** Holes a statement says are fixed: days from publication to the fix. */
  patched: Stat;
  /** Holes with any dated statement: days from publication to the newest one, so at most. */
  answered: Stat;
  /** Holes whose statement or publication has no day: in neither figure. */
  undated: number;
  open: Stat;
  past_their_day: number;
}

/** Patch and answer times, one a hole however many names it goes by. A statement dated before the publication counts as 0. */
export function advisoryTimes(statements: readonly StatedAdvisory[], stated: Readonly<Record<string, { hole: string; published: string | null }>>, open: readonly { published: string | null; days_left: number }[], asOf: string): AdvisoryTimes {
  const from = (published: string) => (published > FIRST_DAY ? published : FIRST_DAY);
  const holes = new Map<string, { published: string | null; last: string | null; fixed: string | null; status: Set<string> }>();
  for (const s of statements) {
    const x = stated[s.name] ?? { hole: s.name, published: null }, h = holes.get(x.hole) ?? { published: x.published, last: null, fixed: null, status: new Set<string>() };
    const day = s.timestamp?.slice(0, 10) ?? null;
    h.status.add(s.status);
    if (day && (!h.last || day > h.last)) h.last = day;
    if (s.status === "fixed" && day && (!h.fixed || day > h.fixed)) h.fixed = day;
    holes.set(x.hole, h);
  }
  const all = [...holes.values()], took = (published: string, day: string) => Math.max(0, days(from(published), day));
  return {
    as_of: asOf,
    patched: stat(all.filter((h) => h.published && h.fixed && h.status.size === 1).map((h) => took(h.published!, h.fixed!))),
    answered: stat(all.filter((h) => h.published && h.last).map((h) => took(h.published!, h.last!))),
    undated: all.filter((h) => !h.published || !h.last).length,
    open: stat(open.filter((o) => o.published).map((o) => took(o.published!, asOf))),
    past_their_day: open.filter((o) => o.days_left < 0).length,
  };
}

export interface Drill { scenario: string; date: string; observations: readonly { ok: boolean }[]; time_to_detect_ms: number | null; time_to_contain_ms: number | null; target_contain_ms: number }
export interface DrillTimes { drills: number; first: string | null; last: string | null; expected: number; fired: number; detect_ms: { median: number | null; max: number | null }; contain_ms: { median: number | null; max: number | null }; not_contained_in_time: string[] }

/** Detection and containment over the newest record of each game day; a drill that did not contain is named, not left out. */
export function drillTimes(records: readonly Drill[]): DrillTimes {
  const newest = new Map<string, Drill>();
  for (const r of records) if (!newest.has(r.scenario) || r.date > newest.get(r.scenario)!.date) newest.set(r.scenario, r);
  const all = [...newest.values()].sort((a, b) => a.scenario.localeCompare(b.scenario)), dates = all.map((r) => r.date).sort();
  const of = (xs: (number | null)[]) => { const n = xs.filter((x): x is number => x !== null); return { median: median(n), max: n.length ? Math.max(...n) : null }; };
  return {
    drills: all.length, first: dates[0] ?? null, last: dates.at(-1) ?? null, expected: all.reduce((n, r) => n + r.observations.length, 0), fired: all.reduce((n, r) => n + r.observations.filter((o) => o.ok).length, 0),
    detect_ms: of(all.map((r) => r.time_to_detect_ms)), contain_ms: of(all.map((r) => r.time_to_contain_ms)),
    not_contained_in_time: all.filter((r) => r.time_to_contain_ms === null || r.time_to_contain_ms > r.target_contain_ms || r.observations.some((o) => !o.ok)).map((r) => r.scenario),
  };
}
