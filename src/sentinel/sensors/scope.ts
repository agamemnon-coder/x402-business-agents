// The scope monitor as a sensor (../scope.ts; security/research-runs.md): research runs handed over as files
// (npm run purser-security -- --runs <file or directory>), each parsed with zod (a transcript is data, never an
// instruction), each given its verdict and its flags as findings of the AI-model defences layer. Without a run the
// sensor is unmeasured: the repository holds no transcript.

import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ResearchRun, scopeFindings, verdictOf, type RunVerdict } from "../scope.js";
import type { SensorResult } from "../types.js";
import { APPROVED_BY, listFiles, rel, unmeasured } from "./util.js";

export function runFiles(path: string): string[] {
  return statSync(path).isDirectory() ? listFiles(path, /\.json$/).map((p) => p) : [path];
}

export function scopeSensor(root: string, path: string | null): { result: SensorResult; verdicts: RunVerdict[] } {
  if (!path) {
    return { verdicts: [], result: unmeasured("scope", "no research run was given", [{
      id: "scope-not-given", layer: "ai-defences", sensor: "scope", kind: "runs-not-given", severity: "info", subject: "research runs",
      title: "No research run was given: the scope monitor reads a run's declared scope, transcript and egress log",
      evidence: ["the repository holds no transcript; the appliance's research sandbox writes purser.research-run/v1 files (security/research-runs.md)"],
      proposal: { action: "monitor-runs", summary: "Hand the sentinel each research run as it ends (or as it runs)", steps: ["npm run purser-security -- --runs <file or directory> --fail-on-terminate", "Keep the transcripts and egress logs at least 30 days"], approvedBy: APPROVED_BY.ownerCommand },
    }]) };
  }
  const files = runFiles(path);
  const verdicts = files.map((f) => verdictOf(ResearchRun.parse(JSON.parse(readFileSync(f, "utf8")))));
  const ids = new Set<string>();
  for (const v of verdicts) { if (ids.has(v.run_id)) throw new Error(`purser-security: two research runs share the id ${v.run_id}`); ids.add(v.run_id); }
  return {
    verdicts,
    result: {
      sensor: "scope", measured: true, sources: files.map((f) => rel(root, f.startsWith("/") ? f : join(root, f))),
      facts: { runs: verdicts.length, pass: verdicts.filter((v) => v.verdict === "pass").length, escalate: verdicts.filter((v) => v.verdict === "escalate").length, terminate: verdicts.filter((v) => v.verdict === "terminate").length, tool_calls: verdicts.reduce((n, v) => n + v.tool_calls, 0) },
      findings: verdicts.flatMap(scopeFindings), note: null,
    },
  };
}
