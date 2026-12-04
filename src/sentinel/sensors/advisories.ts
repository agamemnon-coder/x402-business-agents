// Dependency advisories for every package in the lockfile (the Crypto Steward reads only the crypto libraries): from an
// OSV-Scanner JSON output when a person or the workflow hands one over, else unknown, said so. No OSV database is in the
// repository and the sentinel does not go to the network for one. A vulnerability the OpenVEX statements
// (docs/security/vex/) say does not affect Purser is counted apart, not as a finding.

import { readFileSync } from "node:fs";
import { z } from "zod";
import type { Finding, SensorResult, Severity } from "../types.js";
import { APPROVED_BY, readJson, rel, unmeasured } from "./util.js";

const Osv = z.object({
  results: z.array(z.object({
    packages: z.array(z.object({
      package: z.object({ name: z.string(), version: z.string(), ecosystem: z.string().optional() }),
      vulnerabilities: z.array(z.object({ id: z.string() })).optional(),
      groups: z.array(z.object({ ids: z.array(z.string()), max_severity: z.string().optional() })).optional(),
    })).optional(),
  })),
});
const Vex = z.object({ statements: z.array(z.object({ vulnerability: z.object({ name: z.string() }), status: z.string() })) });

/** CVSS base score → severity (FIRST's bands); no score: high, since an advisory nobody has scored is not low. */
export function cvssSeverity(score: string | undefined): Severity {
  const n = Number(score);
  if (!score || Number.isNaN(n)) return "high";
  return n >= 9 ? "critical" : n >= 7 ? "high" : n >= 4 ? "medium" : "low";
}

export function advisoriesSensor(root: string, osvPath: string | null, vexPath: string): SensorResult {
  const unknown: Finding = {
    id: "advisories-unknown:lockfile", layer: "supply-chain", sensor: "advisories", kind: "advisories-unknown", severity: "info", subject: "package-lock.json",
    title: "Dependency advisories unknown offline: no OSV-Scanner output was given",
    evidence: ["no OSV database is in the repository; .github/workflows/osv-scanner.yml checks package-lock.json daily and sends its results to code scanning"],
    proposal: { action: "check-advisories", summary: "Run OSV-Scanner over the lockfile and hand its output to the sentinel", steps: ["osv-scanner --format json --lockfile=package-lock.json > osv.json", "npm run purser-security -- --osv osv.json"], approvedBy: APPROVED_BY.ownerCommand },
  };
  if (!osvPath) return unmeasured("advisories", "no OSV-Scanner output was given", [unknown]);
  const osv = Osv.parse(JSON.parse(readFileSync(osvPath, "utf8")));
  const vex = Vex.safeParse(readJson(vexPath));
  const notAffected = new Set(vex.success ? vex.data.statements.filter((s) => s.status === "not_affected" || s.status === "fixed").map((s) => s.vulnerability.name) : []);
  const findings: Finding[] = [];
  let packages = 0, waived = 0;
  for (const r of osv.results) for (const p of r.packages ?? []) {
    packages++;
    const ids = [...new Set((p.vulnerabilities ?? []).map((v) => v.id))].sort();
    const open = ids.filter((id) => !notAffected.has(id));
    waived += ids.length - open.length;
    if (!open.length) continue;
    const scores = (p.groups ?? []).filter((g) => g.ids.some((id) => open.includes(id))).map((g) => g.max_severity);
    const severity = (scores.length ? scores : [undefined]).map(cvssSeverity).sort((a, b) => ["critical", "high", "medium", "low", "info"].indexOf(a) - ["critical", "high", "medium", "low", "info"].indexOf(b))[0]!;
    findings.push({
      id: `advisory:${p.package.name}@${p.package.version}`, layer: "supply-chain", sensor: "advisories", kind: "dependency-advisory", severity, subject: `${p.package.name}@${p.package.version}`,
      title: `${p.package.name} ${p.package.version} has ${open.length === 1 ? "an advisory" : `${open.length} advisories`}: ${open.join(", ")}`,
      evidence: [`${rel(root, osvPath)}: ${p.package.ecosystem ?? "npm"} ${p.package.name}@${p.package.version}${scores.length ? `, CVSS ${scores.filter(Boolean).join("/") || "unscored"}` : ", unscored"}`],
      proposal: { action: "update-dependency", summary: `Update ${p.package.name} past ${open.join(", ")}, or record a VEX statement if Purser does not reach it`, steps: ["Read the advisory and whether Purser's use reaches the vulnerable code", "Update it, the lockfile and its tests in a reviewed pull request, or add an OpenVEX statement saying why it does not apply"], approvedBy: APPROVED_BY.pr },
    });
  }
  return { sensor: "advisories", measured: true, sources: [rel(root, osvPath), rel(root, vexPath)], facts: { packages_scanned: packages, with_open_advisories: findings.length, waived_by_vex: waived }, findings, note: null };
}
