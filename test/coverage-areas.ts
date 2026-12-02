// Prints line coverage per area from coverage/coverage-summary.json (npm run test:coverage), and fails when an area
// is below its floor: 90% for each (hardening plan item 1, reached on 30 October), so a drop fails CI.
// Since 2 December the areas are paths from the repository's root, so the money path's core outside src/ is held too
// (test/coverage-areas-scope.test.ts).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const AREAS: Record<string, { prefixes: string[]; floor: number }> = {
  money: { prefixes: ["src/lib/money", "src/finance/", "src/agents/euroBill", "src/agents/sweep", "src/metal/pay", "src/executors/refunds", "src/executors/invoicePayment"], floor: 90 },
  policy: { prefixes: ["src/policy/"], floor: 90 },
  passkey: { prefixes: ["src/passkey/"], floor: 90 },
  executors: { prefixes: ["src/executors/"], floor: 90 },
  relay: { prefixes: ["src/relay/"], floor: 90 },
  clearing: { prefixes: ["src/metal/clearing"], floor: 90 },
  // 12 November: the payables agents' cores and their runner wiring, which the agent evals (test/ap-agent-evals.test.ts) exercise.
  "ap agents": { prefixes: ["src/ap/checkerCore", "src/ap/payerCore", "src/ap/checkerAgent", "src/ap/payerAgent"], floor: 90 },
  // Invoice tokens on Alta (docs/tokenize.md), added 12 November with test/property-tokenize.test.ts: 92.5% from the
  // tokenize tests alone that day.
  tokenize: { prefixes: ["src/tokenize/"], floor: 90 },
  // The zero-trust model, its coverage view and its report (test/zero-trust.test.ts; added 12 November).
  zerotrust: { prefixes: ["src/zerotrust/"], floor: 90 },
  // 2 December, the money path's core outside the areas above, each measured that day from the 330 test files that reach
  // them: Purser Cloud's engine 97.9%, the payouts 98.4%, the Worker's payout and gateway 100%, the terms 97.8%.
  "cloud engine": { prefixes: ["cloud/src/engine/"], floor: 90 },
  payouts: { prefixes: ["src/payouts/"], floor: 90 },
  "worker payouts": { prefixes: ["worker/src/awxPayout.ts", "worker/src/awxGateway.ts"], floor: 90 },
  terms: { prefixes: ["src/lib/terms.ts", "src/lib/challengeDomain.ts"], floor: 90 },
};

export interface AreaResult { name: string; covered: number; total: number; pct: number; floor: number; ok: boolean }

/** Each area's line coverage from a coverage-summary.json (absolute paths, Windows ones included), from `root`. */
export function areaCoverage(summary: Record<string, { lines: { covered: number; total: number } }>, root: string): AreaResult[] {
  const base = `${root.replace(/\\/g, "/").replace(/\/$/, "")}/`;
  return Object.entries(AREAS).map(([name, a]) => {
    let covered = 0, total = 0;
    for (const [file, v] of Object.entries(summary)) {
      const path = file.replace(/\\/g, "/"); // Windows paths, with forward slashes
      if (!path.startsWith(base)) continue; // "total", and anything outside the repository
      const rel = path.slice(base.length);
      if (a.prefixes.some((p) => rel.startsWith(p))) { covered += v.lines.covered; total += v.lines.total; }
    }
    const pct = total ? (100 * covered) / total : 100;
    return { name, covered, total, pct, floor: a.floor, ok: pct >= a.floor };
  });
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("test/coverage-areas.ts")) {
  const root = resolve(import.meta.dirname, "..");
  const summary = JSON.parse(readFileSync(resolve(root, "coverage/coverage-summary.json"), "utf8")) as Record<string, { lines: { covered: number; total: number } }>;
  const results = areaCoverage(summary, root);
  for (const r of results) console.log(`${r.ok ? "ok  " : "FAIL"}  ${r.name.padEnd(14)} ${r.pct.toFixed(1).padStart(5)}% of ${r.total} lines (floor ${r.floor}%, goal 90%)`);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}
