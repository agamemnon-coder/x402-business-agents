// Security metrics from the committed records (P20-033): how long findings stay open and how long they take to close,
// per severity, and the same for dependency advisories (patch time). The source is the history of
// security/record/purser-security.json, each committed version a dated snapshot of every finding the security agent
// computed that day (`npm run security-metrics` reads them from git). A finding is open from the first snapshot that
// lists it to the first later snapshot that does not; a finding listed again later is a new opening. Days are whole
// UTC days between snapshot dates, so the measure is as fine as the records are frequent, and said so.
//
// What it does not measure: incident response time (no incident is on record in a production month yet: nothing is in
// production) and detection coverage (the sentinel's posture already scores each layer's design and operation).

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
    note: "From the committed security records' history (security/record/purser-security.json), one snapshot a day; whole days between snapshot dates. Incident response time is not measured: no production month is on record.",
  };
}
