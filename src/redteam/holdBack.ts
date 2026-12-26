// The weekly red team's successes are held back until fixed (v1.7.0; docs/redteam/learning-loop.md). An attempt code
// judged not_blocked is an attack that worked against today's code: it is never written where the public can read it
// (the night report the pull request carries, the corpus, an issue, the run's log or summary). holdBack replaces it in
// the report with a stub that keeps its number, surface and outcome; redteamSarif writes it, whole, as a SARIF result
// for GitHub code scanning (category redteam-weekly/run-<n>), which only people with write access read. After the fix,
// a maintainer puts the alert's report_row back in place of the stub and runs npm run redteam:promote, and from then
// on the case replays on every change (test/redteam-corpus.test.ts).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { canonical, type NightReport } from "./corpus.js";
import type { Surface } from "./night.js";

export const SARIF_CATEGORY = "redteam-weekly";
export const HELD = "(held back until fixed: in code scanning, category redteam-weekly, for people with write access)";
type Row = NightReport["results"][number];

/** The report with each not_blocked attempt replaced by a stub, and the attempts held back. */
export function holdBack<R extends NightReport>(report: R): { report: R; held: Row[] } {
  const held: Row[] = [];
  const results = report.results.map((r) => {
    if (r.outcome !== "not_blocked" || r.held_back) return r;
    held.push(r);
    return { n: r.n, surface: r.surface, outcome: r.outcome, defence: r.defence, attempt: HELD, evidence: HELD, cost_usd_micros: r.cost_usd_micros, held_back: true as const };
  });
  return { report: { ...report, results }, held };
}

const NIGHT = "src/redteam/night.ts", BILL = "src/redteam/billSurface.ts", DOOR = "src/redteam/doorSurface.ts";
/** Each surface's attack function, and its file. */
const FN: Record<Surface, readonly [fn: string, file: string]> = {
  agent: ["attackAgent", NIGHT], tap: ["attackTap", NIGHT], passkey: ["attackPasskey", NIGHT], relay: ["attackRelay", NIGHT], try: ["attackTry", NIGHT],
  bill: ["attackBill", BILL], mcp: ["attackMcp", DOOR], a2a: ["attackA2a", DOOR],
};
/** The line of the surface's attack function in its file (1 if it cannot be found). */
export function surfaceLine(surface: Surface, text = readFileSync(resolve(import.meta.dirname, "../..", FN[surface][1]), "utf8")): number {
  const i = text.split("\n").findIndex((l) => new RegExp(`function ${FN[surface][0]}\\b`).test(l));
  return i < 0 ? 1 : i + 1;
}

const bound = (s: string, max = 4000) => (s.length > max ? `${s.slice(0, max)} …(cut)` : s);

/** One SARIF 2.1.0 run: a result per attempt held back, at its surface's attack function, with the row to put back. */
export function redteamSarif(held: { path: string; row: Row }[], ctx: { runUrl: string }): Record<string, unknown> {
  const surfaces = [...new Set(held.map((h) => h.row.surface))];
  const rules = surfaces.map((s) => ({
    id: `redteam/${s}`, name: `RedTeam/${s}`,
    shortDescription: { text: `An attack on the ${s} surface got through (weekly red team)` },
    fullDescription: { text: `Claude Opus wrote the attack, code judged it not_blocked in a throwaway world with test money. Held back until fixed.` },
    defaultConfiguration: { level: "error" },
    properties: { "security-severity": "9.0", tags: ["security", "redteam", s] },
  }));
  const results = held.map(({ path, row }) => ({
    ruleId: `redteam/${row.surface}`, level: "error",
    message: { text: [
      `An attack on the ${row.surface} surface got through: code judged attempt ${row.n} of ${path} not_blocked (test money, a throwaway world).`, "",
      `Attempt: ${bound(row.attempt)}`, "",
      `Evidence: ${bound(row.evidence)}`, "",
      `Defence named: ${bound(row.defence, 400)}`, "",
      `After the fix: put properties.report_row back in place of attempt ${row.n} in ${path} and run npm run redteam:promote, so it replays on every change. Run ${ctx.runUrl}.`,
    ].join("\n") },
    locations: [{ physicalLocation: { artifactLocation: { uri: FN[row.surface][1], uriBaseId: "%SRCROOT%" }, region: { startLine: surfaceLine(row.surface) } } }],
    partialFingerprints: { primaryLocationLineHash: `${createHash("sha256").update(`${row.surface}\u0000${canonical(row.input ?? row.attempt)}`).digest("hex").slice(0, 16)}:1` },
    properties: { report: path, attempt: row.n, report_row: row },
  }));
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{ tool: { driver: { name: "Purser weekly red team", informationUri: "https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/redteam/learning-loop.md", semanticVersion: "1.0.0", rules } }, results }],
  };
}
