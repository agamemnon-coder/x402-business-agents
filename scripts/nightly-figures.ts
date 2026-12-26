// The figures the nightly run keeps by itself (P18-031, P20-033; .github/workflows/nightly-evidence.yml, job figures): how
// many tests are flaky (scripts/test-trend.ts over the runs of CI whose reports GitHub still holds) and how the security
// findings stand (npm run security-metrics, from the full history). Beside last night's, a rise is a finding: the job turns
// red and the night's issue is opened. A test that fails now and then teaches people to pass over red.
//   npx tsx scripts/nightly-figures.ts --trend <trend.json> --metrics <security-metrics.json> --out <figures.json> [--before <last night's figures.json>]
// Exits 1 on a rise, 2 when a file does not read: figures nobody could read are not "no rise". Without --before (the first
// night) nothing can have risen, and it says so.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";

const N = z.number().int().min(0), Count = z.object({ count: N });
const Trend = z.object({ runs: N, flaky: z.array(z.object({ test: z.string() })), flakiness_rate: z.number().nullable() });
const Metrics = z.object({ as_of: z.string(), open: z.object({ critical: Count, high: Count, medium: Count }), advisory_times: z.object({ past_their_day: N }).nullish() });
const Figures = z.object({ schema: z.literal("purser.nightly-figures/v1"), runs: N, flaky: z.array(z.string()), flakiness_rate: z.number().nullable(), as_of: z.string(), open: z.object({ critical: N, high: N, medium: N }), past_their_day: N });
export type Figures = z.infer<typeof Figures>;

export function figures(trend: unknown, metrics: unknown): Figures {
  const t = Trend.parse(trend), m = Metrics.parse(metrics);
  return { schema: "purser.nightly-figures/v1", runs: t.runs, flaky: [...new Set(t.flaky.map((f) => f.test))].sort(), flakiness_rate: t.flakiness_rate, as_of: m.as_of, open: { critical: m.open.critical.count, high: m.open.high.count, medium: m.open.medium.count }, past_their_day: m.advisory_times?.past_their_day ?? 0 };
}

/** What is worse than last night, in words; [] when nothing is. */
export function rises(before: Figures, now: Figures): string[] {
  const known = new Set(before.flaky), out = now.flaky.filter((t) => !known.has(t)).map((t) => `flaky since last night: ${t}`);
  for (const s of ["critical", "high", "medium"] as const) if (now.open[s] > before.open[s]) out.push(`more open security findings of severity ${s} than last night (npm run security-metrics)`);
  if (now.past_their_day > before.past_their_day) out.push("one more dependency advisory is past the day it had to be answered (npm run security-metrics)");
  return out;
}

export const headline = (f: Figures): string => `${f.runs} run(s) of CI read; ${f.flaky.length} flaky test(s)${f.flakiness_rate === null ? ", no rate yet (no test ran twice on one commit)" : `, ${(f.flakiness_rate * 100).toFixed(2)}% of the tests that ran more than once on one commit`}; security figures as of ${f.as_of}`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const opt = (n: string) => { const i = process.argv.indexOf(n); return i < 0 ? undefined : process.argv[i + 1]; }, json = (f: string | undefined): unknown => JSON.parse(readFileSync(f ?? "", "utf8"));
  try {
    const now = figures(json(opt("--trend")), json(opt("--metrics"))), before = opt("--before");
    writeFileSync(opt("--out") ?? "", `${JSON.stringify(now, null, 2)}\n`);
    console.log(headline(now));
    if (!before || !existsSync(before)) { console.log("no figures of an earlier night to compare with"); process.exit(0); }
    const worse = rises(Figures.parse(json(before)), now);
    for (const w of worse) console.log(`ROSE  ${w}`);
    process.exit(worse.length ? 1 : 0);
  } catch (e) { console.error(`the figures could not be made: ${(e as Error).message.slice(0, 300)}`); process.exit(2); }
}
