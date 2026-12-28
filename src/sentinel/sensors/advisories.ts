// Dependency advisories for every package in the lockfile (the Crypto Steward reads only the crypto libraries): from an
// OSV-Scanner JSON output when a person or the workflow hands one over, else unknown, said so. No OSV database is in the
// repository and the sentinel does not go to the network for one. A vulnerability the OpenVEX statements
// (docs/security/vex/) say does not affect Purser is counted apart, not as a finding.
//
// Exploitation first (P17-009, P20-017): with CISA's Known Exploited Vulnerabilities catalogue (its JSON feed) and
// FIRST's EPSS scores (the API's JSON answer) handed over as files (`npm run threat-intel` fetches both for the CVEs in
// an OSV output), an advisory whose CVE is in KEV is critical whatever its CVSS, one whose EPSS is at least
// EPSS_HIGH is at least high, and the findings are ranked by exploitation: KEV first, then EPSS, then severity. The
// feeds are data: parsed with zod, matched on CVE ids only, never followed.
//
// Without a file handed over, the committed snapshots of docs/security/advisories/ are read (25 December): every
// lockfile, ranked the same way, each open advisory with the day it must be fixed by (../advisories/rank.ts). A day
// before the snapshots were taken knows nothing of them, so an older record still comes out as it was; snapshots past
// their two weeks are themselves a finding.

import { readFileSync } from "node:fs";
import { z } from "zod";
import { advisoryLine, rankRepository } from "../advisories/rank.js";
import { DIR, readSnapshots, snapshotAge } from "../advisories/snapshot.js";
import type { Finding, SensorResult, Severity } from "../types.js";
import { APPROVED_BY, readJson, rel, unmeasured } from "./util.js";

const Osv = z.object({
  results: z.array(z.object({
    packages: z.array(z.object({
      package: z.object({ name: z.string(), version: z.string(), ecosystem: z.string().optional() }),
      vulnerabilities: z.array(z.object({ id: z.string(), aliases: z.array(z.string()).optional() })).optional(),
      groups: z.array(z.object({ ids: z.array(z.string()), max_severity: z.string().optional() })).optional(),
    })).optional(),
  })),
});
/** CISA KEV's JSON feed (known_exploited_vulnerabilities.json): the fields read. */
const Kev = z.object({ catalogVersion: z.string().optional(), vulnerabilities: z.array(z.object({ cveID: z.string().regex(/^CVE-\d{4}-\d{4,}$/), dateAdded: z.string().max(40).optional(), knownRansomwareCampaignUse: z.string().max(40).optional() })) });
/** FIRST's EPSS API answer (api.first.org/data/v1/epss?cve=...): the probability of exploitation in the next 30 days. */
const Epss = z.object({ data: z.array(z.object({ cve: z.string().regex(/^CVE-\d{4}-\d{4,}$/), epss: z.union([z.string(), z.number()]), percentile: z.union([z.string(), z.number()]).optional(), date: z.string().max(40).optional() })) });
/** An EPSS score from which an advisory is at least high (10%: FIRST's guidance puts most effort above it). */
export const EPSS_HIGH = 0.1;
const SEV = ["critical", "high", "medium", "low", "info"] as const;

/** The threat intelligence handed over: the KEV catalogue and EPSS scores, by CVE id. */
export function readIntel(kevPath: string | null, epssPath: string | null): { kev: Map<string, { added: string | null; ransomware: boolean }>; epss: Map<string, number>; sources: string[] } {
  const kev = new Map<string, { added: string | null; ransomware: boolean }>(), epss = new Map<string, number>(), sources: string[] = [];
  if (kevPath) {
    for (const v of Kev.parse(JSON.parse(readFileSync(kevPath, "utf8"))).vulnerabilities) kev.set(v.cveID, { added: v.dateAdded ?? null, ransomware: /^known$/i.test(v.knownRansomwareCampaignUse ?? "") });
    sources.push(kevPath);
  }
  if (epssPath) {
    for (const e of Epss.parse(JSON.parse(readFileSync(epssPath, "utf8"))).data) {
      const n = Number(e.epss);
      if (Number.isFinite(n) && n >= 0 && n <= 1) epss.set(e.cve, n);
    }
    sources.push(epssPath);
  }
  return { kev, epss, sources };
}

const Vex = z.object({ statements: z.array(z.object({ vulnerability: z.object({ name: z.string() }), status: z.string() })) });

/** CVSS base score → severity (FIRST's bands); no score: high, since an advisory nobody has scored is not low. */
export function cvssSeverity(score: string | undefined): Severity {
  const n = Number(score);
  if (!score || Number.isNaN(n)) return "high";
  return n >= 9 ? "critical" : n >= 7 ? "high" : n >= 4 ? "medium" : "low";
}

/** The open advisories of the committed snapshots on a day; null when there are none yet on that day. */
export function snapshotSensor(root: string, day: string): SensorResult | null {
  const s = readSnapshots(root);
  if (!s || s.asOf > day) return null;
  const r = rankRepository(root, s, day), age = snapshotAge(s.asOf, day);
  const findings: Finding[] = r.open.map((o) => ({
    id: `advisory:${o.package}@${o.version}:${o.id}`, layer: "supply-chain", sensor: "advisories", kind: "dependency-advisory", severity: o.level, subject: `${o.package}@${o.version}`,
    title: `${o.exploited ? "Known exploited: " : ""}${o.package} ${o.version} has an open advisory, ${o.id}: ${o.days_left < 0 ? `its day to be fixed by, ${o.fix_by}, has passed` : `to be fixed by ${o.fix_by}`}`,
    evidence: [advisoryLine(o), `in ${o.lockfiles.join(", ")}; snapshots ${age.words}`, ...(o.waiting ? [`waiting: ${o.waiting.why}`] : [])],
    proposal: {
      action: "update-dependency", summary: o.fixed.length ? `Update ${o.package} to ${o.fixed.join(" or ")} or later${o.waiting ? ", once its parent allows it" : ""}` : `Replace ${o.package}, or record why it does not reach Purser`,
      steps: ["Read the advisory and whether Purser's use reaches the vulnerable code", "Update it, the lockfile and its tests in a reviewed pull request, or add an OpenVEX statement saying why it does not apply", "npm run open-advisories -- --update"], approvedBy: APPROVED_BY.pr,
    },
  }));
  if (age.old) findings.push({
    id: "advisories-snapshot-old", layer: "supply-chain", sensor: "advisories", kind: "advisories-old", severity: "medium", subject: DIR, title: `The advisory snapshots are ${age.days} days old: what became known since ${s.asOf} is not in them`,
    evidence: [`${DIR}/pins.json: ${age.words}`], proposal: { action: "check-advisories", summary: "Take the snapshots again", steps: ["npm run open-advisories -- --update"], approvedBy: APPROVED_BY.ownerCommand },
  });
  if (r.changed.length) findings.push({
    id: "advisories-lockfiles-changed", layer: "supply-chain", sensor: "advisories", kind: "advisories-unknown", severity: "info", subject: r.changed.join(", "), title: `${r.changed.length} lockfile${r.changed.length === 1 ? " has" : "s have"} changed since the advisory snapshots: what came in was not looked up`,
    evidence: r.changed.slice(0, 30), proposal: { action: "check-advisories", summary: "Take the snapshots again", steps: ["npm run open-advisories -- --update"], approvedBy: APPROVED_BY.ownerCommand },
  });
  const epss = r.open.map((o) => o.epss ?? 0);
  return {
    sensor: "advisories", measured: true, sources: ["osv.json", "kev.json", "epss.json", "pins.json"].map((f) => `${DIR}/${f}`),
    facts: { snapshots_of: s.asOf, days_old: age.days, packages_scanned: s.packages, open_advisories: r.open.length, past_their_day: r.open.filter((o) => o.days_left < 0).length, held_by_vex: r.held.length, known_exploited: r.open.filter((o) => o.exploited).length, epss_max: epss.length ? Number(Math.max(...epss).toFixed(4)) : 0 },
    findings, note: null,
  };
}

export function advisoriesSensor(root: string, osvPath: string | null, vexPath: string, intel: { kev?: string | null; epss?: string | null } = {}, day: string | null = null): SensorResult {
  const unknown: Finding = {
    id: "advisories-unknown:lockfile", layer: "supply-chain", sensor: "advisories", kind: "advisories-unknown", severity: "info", subject: "package-lock.json",
    title: "Dependency advisories unknown offline: no OSV-Scanner output was given",
    evidence: ["no OSV database is in the repository; .github/workflows/osv-scanner.yml checks package-lock.json daily and sends its results to code scanning"],
    proposal: { action: "check-advisories", summary: "Run OSV-Scanner over the lockfile and hand its output to the sentinel", steps: ["osv-scanner --format json --lockfile=package-lock.json > osv.json", "npm run purser-security -- --osv osv.json"], approvedBy: APPROVED_BY.ownerCommand },
  };
  const committed = !osvPath && day ? snapshotSensor(root, day) : null;
  if (committed) return committed;
  if (!osvPath) return unmeasured("advisories", "no OSV-Scanner output was given", [unknown]);
  const osv = Osv.parse(JSON.parse(readFileSync(osvPath, "utf8")));
  const vex = Vex.safeParse(readJson(vexPath));
  const notAffected = new Set(vex.success ? vex.data.statements.filter((s) => s.status === "not_affected" || s.status === "fixed").map((s) => s.vulnerability.name) : []);
  const ti = readIntel(intel.kev ?? null, intel.epss ?? null);
  const ranked: { f: Finding; kev: boolean; epss: number }[] = [];
  let packages = 0, waived = 0;
  for (const r of osv.results) for (const p of r.packages ?? []) {
    packages++;
    const ids = [...new Set((p.vulnerabilities ?? []).map((v) => v.id))].sort();
    const open = ids.filter((id) => !notAffected.has(id));
    waived += ids.length - open.length;
    if (!open.length) continue;
    const scores = (p.groups ?? []).filter((g) => g.ids.some((id) => open.includes(id))).map((g) => g.max_severity);
    let severity = (scores.length ? scores : [undefined]).map(cvssSeverity).sort((a, b) => SEV.indexOf(a) - SEV.indexOf(b))[0]!;
    // The CVE ids behind the open advisories (OSV's own id, or its aliases), for KEV and EPSS.
    const cves = [...new Set((p.vulnerabilities ?? []).filter((v) => open.includes(v.id)).flatMap((v) => [v.id, ...(v.aliases ?? [])]).filter((x) => /^CVE-\d{4}-\d{4,}$/.test(x)))].sort();
    const exploited = cves.filter((c) => ti.kev.has(c));
    const epss = Math.max(0, ...cves.map((c) => ti.epss.get(c) ?? 0));
    if (exploited.length) severity = "critical";
    else if (epss >= EPSS_HIGH && SEV.indexOf(severity) > SEV.indexOf("high")) severity = "high";
    const intelWords = [
      ...exploited.map((c) => `${c} is in CISA's Known Exploited Vulnerabilities catalogue${ti.kev.get(c)!.added ? ` (added ${ti.kev.get(c)!.added})` : ""}${ti.kev.get(c)!.ransomware ? ", used in ransomware campaigns" : ""}`),
      ...(ti.epss.size && cves.length ? [`EPSS ${cves.map((c) => `${c} ${ti.epss.has(c) ? ti.epss.get(c)!.toFixed(4) : "unscored"}`).join(", ")}`] : []),
    ];
    ranked.push({
      kev: exploited.length > 0, epss,
      f: {
        id: `advisory:${p.package.name}@${p.package.version}`, layer: "supply-chain", sensor: "advisories", kind: "dependency-advisory", severity, subject: `${p.package.name}@${p.package.version}`,
        title: `${exploited.length ? "Known exploited: " : ""}${p.package.name} ${p.package.version} has ${open.length === 1 ? "an advisory" : `${open.length} advisories`}: ${open.join(", ")}`,
        evidence: [`${rel(root, osvPath)}: ${p.package.ecosystem ?? "npm"} ${p.package.name}@${p.package.version}${scores.length ? `, CVSS ${scores.filter(Boolean).join("/") || "unscored"}` : ", unscored"}`, ...intelWords],
        proposal: { action: "update-dependency", summary: `${exploited.length ? "First: it is exploited in the wild. " : ""}Update ${p.package.name} past ${open.join(", ")}, or record a VEX statement if Purser does not reach it`, steps: ["Read the advisory and whether Purser's use reaches the vulnerable code", "Update it, the lockfile and its tests in a reviewed pull request, or add an OpenVEX statement saying why it does not apply"], approvedBy: APPROVED_BY.pr },
      },
    });
  }
  // Exploitation first: KEV, then EPSS, then severity; the order the file gave otherwise.
  const findings = ranked.map((x, i) => ({ ...x, i })).sort((a, b) => Number(b.kev) - Number(a.kev) || b.epss - a.epss || SEV.indexOf(a.f.severity) - SEV.indexOf(b.f.severity) || a.i - b.i).map((x) => x.f);
  const intelFacts: Record<string, number> = ti.sources.length ? { known_exploited: ranked.filter((x) => x.kev).length, epss_max: ranked.length ? Number(Math.max(...ranked.map((x) => x.epss)).toFixed(4)) : 0 } : {};
  return { sensor: "advisories", measured: true, sources: [rel(root, osvPath), rel(root, vexPath), ...ti.sources.map((x) => rel(root, x))], facts: { packages_scanned: packages, with_open_advisories: findings.length, waived_by_vex: waived, ...intelFacts }, findings, note: null };
}
