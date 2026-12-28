// npm run security-metrics [-- --check]
// Writes docs/evidence/security-metrics.json: how long the security agent's findings stay open and take to close, per
// severity, and the patch time of dependency advisories (P20-033; src/sentinel/metrics.ts), from every committed
// version of security/record/purser-security.json in this repository's history (git log, git show). Run it after the
// record changes. --check: exits 1 when the committed file is not what the history gives now (needs the full history).
// With it, from the files as they are: patch and answer times of the advisories (docs/security/vex/ and the committed
// snapshots of docs/security/advisories/) and what the newest game day of each scenario detected and how fast.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { rankRepository } from "../src/sentinel/advisories/rank.js";
import { readSnapshots } from "../src/sentinel/advisories/snapshot.js";
import { advisoryTimes, drillTimes, securityMetrics, type AdvisoryTimes, type DrillTimes, type Snapshot } from "../src/sentinel/metrics.js";

const RECORD = "security/record/purser-security.json";
export const OUT = "docs/evidence/security-metrics.json";
const Rec = z.object({ as_of: z.string(), findings: z.array(z.object({ id: z.string(), severity: z.enum(["critical", "high", "medium", "low", "info"]), kind: z.string() })) });

/** Each committed version of the record, oldest first, as a snapshot (versions that do not parse are left out). */
export function snapshotsFromGit(): Snapshot[] {
  const commits = execFileSync("git", ["log", "--format=%H", "--reverse", "--", RECORD], { encoding: "utf8" }).split("\n").filter(Boolean);
  const out: Snapshot[] = [];
  for (const c of commits) {
    try {
      const r = Rec.safeParse(JSON.parse(execFileSync("git", ["show", `${c}:${RECORD}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })));
      if (r.success) out.push({ as_of: r.data.as_of, findings: r.data.findings.map((f) => ({ id: f.id, severity: f.severity, kind: f.kind })) });
    } catch { /* a version missing or unreadable: left out */ }
  }
  return out;
}

const Vex = z.object({ statements: z.array(z.object({ vulnerability: z.object({ name: z.string() }), status: z.string(), timestamp: z.string().optional() })) });
const DrillRecord = z.object({ schema: z.literal("purser.gameday/v1"), scenario: z.string(), date: z.string(), observations: z.array(z.object({ ok: z.boolean() })), time_to_detect_ms: z.number().nullable(), time_to_contain_ms: z.number().nullable(), target_contain_ms: z.number() });

/** The measures that need no history: the advisories on the snapshots' own day, and the game days. */
export function timesFromRecords(root = "."): { advisory_times: AdvisoryTimes | null; drill_times: DrillTimes } {
  const s = readSnapshots(root), vex = Vex.parse(JSON.parse(readFileSync(`${root}/docs/security/vex/purser.openvex.json`, "utf8")));
  const drills = readdirSync(`${root}/docs/evidence`).filter((f) => /^gameday-.*\.json$/.test(f)).sort().map((f) => DrillRecord.parse(JSON.parse(readFileSync(`${root}/docs/evidence/${f}`, "utf8"))));
  return {
    advisory_times: s ? advisoryTimes(vex.statements.map((x) => ({ name: x.vulnerability.name, status: x.status, timestamp: x.timestamp })), s.stated, rankRepository(root, s, s.asOf).open, s.asOf) : null,
    drill_times: drillTimes(drills),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const current = Rec.parse(JSON.parse(readFileSync(RECORD, "utf8")));
  const snaps = [...snapshotsFromGit(), { as_of: current.as_of, findings: current.findings }];
  const text = `${JSON.stringify({ ...securityMetrics(snaps, current.as_of), ...timesFromRecords() }, null, 2)}\n`;
  if (process.argv.includes("--check")) {
    if (readFileSync(OUT, "utf8") !== text) { console.error(`security-metrics: ${OUT} is not what the history gives now; run npm run security-metrics`); process.exit(1); }
    console.log(`security-metrics: ${OUT} is the history's`);
  } else {
    writeFileSync(OUT, text);
    console.log(`security-metrics: wrote ${OUT} from ${snaps.length} version(s) of ${RECORD}`);
  }
}
