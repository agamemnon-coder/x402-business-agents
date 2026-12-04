// The quantum-margin and randomness guards (test/quantum-margin.test.ts, test/randomness.test.ts): tests that grep every
// code file for a short key, tag or random, a broken hash, or Math.random where a secret is made, and fail the build.
// The sentinel does not run them: it checks they are in place (the file is there, vitest picks it up, CI's test job
// runs the whole suite) and, when a vitest JSON report is handed over (vitest run <files> --reporter=json), reads
// whether they passed. A guard that failed, or is gone, is a high finding of the post-quantum layer.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Finding, SensorResult } from "../types.js";
import { APPROVED_BY, readJson, rel } from "./util.js";

export const GUARDS = [
  { id: "quantum-margin", file: "test/quantum-margin.test.ts", guards: "no broken hash, no cipher key or tag under the margin, no random under 16 bytes in shipped code" },
  { id: "randomness", file: "test/randomness.test.ts", guards: "every secret, key, nonce and challenge from the OS generator; the language's own random only where a listed reason says it is not a secret" },
] as const;

const VitestReport = z.object({ testResults: z.array(z.object({ name: z.string(), status: z.string() })) });

export function guardsSensor(root: string, reportPath: string | null): SensorResult {
  const findings: Finding[] = [];
  const vitest = existsSync(join(root, "vitest.config.ts")) ? readFileSync(join(root, "vitest.config.ts"), "utf8") : "";
  const ci = existsSync(join(root, ".github/workflows/ci.yml")) ? readFileSync(join(root, ".github/workflows/ci.yml"), "utf8") : "";
  const runsSuite = /npm run test:coverage|npx vitest run|npm test\b/.test(ci);
  const report = reportPath ? VitestReport.safeParse(readJson(reportPath)) : null;
  const facts: SensorResult["facts"] = { ci_runs_suite: runsSuite, last_run: reportPath ? (report?.success ? rel(root, reportPath) : "unreadable") : "not read (no vitest report given)" };
  for (const g of GUARDS) {
    const present = existsSync(join(root, g.file));
    // vitest takes every *.test.ts by default (vitest.config.ts sets no test include); a guard named in it is excluded.
    const picked = present && g.file.endsWith(".test.ts") && !vitest.includes(g.file);
    const result = report?.success ? report.data.testResults.find((t) => t.name.split("\\").join("/").endsWith(g.file))?.status ?? "not in report" : null;
    facts[`${g.id}_guard`] = present ? (picked && runsSuite ? "present, run by CI's test job" : "present, not run by CI") : "missing";
    if (result) facts[`${g.id}_last_result`] = result;
    const bad = !present ? "is missing" : !picked || !runsSuite ? "is not run by CI's test job" : result === "failed" ? "failed" : null;
    if (!bad) continue;
    findings.push({
      id: `guard:${g.id}`, layer: "post-quantum", sensor: "guards", kind: "guard-down", severity: "high", subject: g.file,
      title: `The ${g.id} guard ${bad}: ${g.guards}`,
      evidence: [`${g.file}: ${present ? "present" : "absent"}; vitest.config.ts includes it: ${picked}; ci.yml runs the suite: ${runsSuite}${result ? `; last run ${result} (${rel(root, reportPath!)})` : ""}`],
      proposal: { action: "restore-guard", summary: `Restore the ${g.id} guard and fix what it caught`, steps: [`Run npx vitest run ${g.file} and read what it names`, "Fix the code (or, for a legitimate use, add it to the guard's allowlist with its reason) in a reviewed pull request"], approvedBy: APPROVED_BY.pr },
    });
  }
  return { sensor: "guards", measured: true, sources: [...GUARDS.map((g) => g.file), "vitest.config.ts", ".github/workflows/ci.yml", ...(reportPath ? [rel(root, reportPath)] : [])], facts, findings, note: null };
}
