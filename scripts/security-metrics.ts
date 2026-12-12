// npm run security-metrics [-- --check]
// Writes docs/evidence/security-metrics.json: how long the security agent's findings stay open and take to close, per
// severity, and the patch time of dependency advisories (P20-033; src/sentinel/metrics.ts), from every committed
// version of security/record/purser-security.json in this repository's history (git log, git show). Run it after the
// record changes. --check: exits 1 when the committed file is not what the history gives now (needs the full history).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { securityMetrics, type Snapshot } from "../src/sentinel/metrics.js";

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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const current = Rec.parse(JSON.parse(readFileSync(RECORD, "utf8")));
  const snaps = [...snapshotsFromGit(), { as_of: current.as_of, findings: current.findings }];
  const text = `${JSON.stringify(securityMetrics(snaps, current.as_of), null, 2)}\n`;
  if (process.argv.includes("--check")) {
    if (readFileSync(OUT, "utf8") !== text) { console.error(`security-metrics: ${OUT} is not what the history gives now; run npm run security-metrics`); process.exit(1); }
    console.log(`security-metrics: ${OUT} is the history's`);
  } else {
    writeFileSync(OUT, text);
    console.log(`security-metrics: wrote ${OUT} from ${snaps.length} version(s) of ${RECORD}`);
  }
}
