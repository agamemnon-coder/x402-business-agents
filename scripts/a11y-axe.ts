// Accessibility (30 November): axe-core, Deque's rules engine, on the site's main pages as they are served locally,
// in Chromium (Playwright), at phone (390 px) and laptop (1440 px) width, light and dark. The pages are served the way
// the guest-pages check serves them (test/browser/pages.check.ts): the judge's server (src/cli/judge.ts) for the site,
// and a local relay with /try/sign on (src/relay/local.ts) for Home as the hosted bundle builds it and for /try.
// Fails on any violation axe rates serious or critical, under the WCAG 2.0, 2.1 and 2.2 A and AA rules and axe's best
// practices; moderate and minor ones are reported, not failed. No network beyond loopback; test money only.
//
//   scripts/a11y-axe-fetch.sh <dir>                                      axe-core, pinned by version and SHA-512
//   npx tsx scripts/a11y-axe.ts --axe <dir>/axe.min.js [--out <dir>]     writes <out>/axe.json and <out>/axe.md
//
// Run nightly and on pull requests that change the pages (.github/workflows/accessibility.yml); the method and the
// latest local run: docs/evidence/accessibility-axe.md.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { launchBrowser } from "../test/browser/support/browser.js";
import { startJudge } from "../src/cli/judge.js";

const arg = (name: string) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const axePath = arg("--axe");
if (!axePath) throw new Error("--axe <path to axe.min.js> is required (scripts/a11y-axe-fetch.sh)");
const outDir = resolve(arg("--out") ?? "test-results/axe");
const AXE = readFileSync(axePath, "utf8");
const AXE_VERSION = /axe v(\d+\.\d+\.\d+)/.exec(AXE.slice(0, 200))?.[1] ?? "unknown";

/** The judge's pages: the site's main pages under the menu and "More" (src/ui/more.ts), and the money pages. */
export const SITE_PAGES = ["/", "/home", "/tasks", "/proof", "/runs", "/airwallex", "/alta", "/visa", "/connections", "/faq", "/nl/faq", "/claude", "/books", "/security", "/docs", "/status", "/business", "/verify", "/month", "/lab", "/trace", "/privacy"];
/** The relay's pages: Home as the bundle with /try/sign builds it, and /try. */
export const RELAY_PAGES = ["/", "/try"];
const VIEWS = [{ w: 390, h: 844, scheme: "light" }, { w: 1440, h: 900, scheme: "dark" }] as const;
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const FAILING = new Set(["serious", "critical"]);

interface AxeNode { target: string[]; html: string; failureSummary?: string }
interface AxeViolation { id: string; impact: string | null; help: string; helpUrl: string; tags: string[]; nodes: AxeNode[] }
interface PageResult { server: string; path: string; view: string; status: number; violations: { id: string; impact: string; help: string; helpUrl: string; nodes: { target: string; html: string; summary: string }[] }[] }

const judge = await startJudge(0);
const was = process.env.TRY_SIGN_ENABLED;
process.env.TRY_SIGN_ENABLED = "on";
const { startLocalRelay } = await import("../src/relay/local.js");
const relay = await startLocalRelay({ port: 0, token: "axe-check" }).finally(() => { if (was === undefined) delete process.env.TRY_SIGN_ENABLED; else process.env.TRY_SIGN_ENABLED = was; });
const browser = await launchBrowser("chromium");
const results: PageResult[] = [];
try {
  for (const [server, base, paths] of [["judge", judge.url, SITE_PAGES], ["relay", relay.url, RELAY_PAGES]] as const) {
    for (const view of VIEWS) {
      const context = await browser.newContext({ viewport: { width: view.w, height: view.h }, colorScheme: view.scheme, reducedMotion: "reduce" });
      for (const path of paths) {
        const page = await context.newPage();
        const res = await page.goto(`${base}${path}`, { waitUntil: "load", timeout: 30_000 }).catch(() => null);
        const status = res?.status() ?? 0;
        const tag = `${view.w}px ${view.scheme}`;
        if (status !== 200) {
          results.push({ server, path, view: tag, status, violations: [] });
          console.log(`skip  ${server} ${path} ${tag}: HTTP ${status}`);
          await page.close();
          continue;
        }
        await page.waitForTimeout(300);
        // Injected through CDP, not as a <script> in the page: the pages' CSP (script-src with a nonce) would refuse it.
        await page.evaluate(AXE);
        const raw = await page.evaluate(async (tags) => {
          const axe = (globalThis as unknown as { axe: { run(ctx: unknown, o: unknown): Promise<{ violations: unknown[] }> } }).axe;
          return (await axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] })).violations;
        }, TAGS) as AxeViolation[];
        const violations = raw.map((v) => ({ id: v.id, impact: v.impact ?? "unknown", help: v.help, helpUrl: v.helpUrl, nodes: v.nodes.slice(0, 5).map((n) => ({ target: n.target.join(" "), html: n.html.slice(0, 200), summary: (n.failureSummary ?? "").replace(/\s+/g, " ").slice(0, 240) })) }));
        results.push({ server, path, view: tag, status, violations });
        const bad = violations.filter((v) => FAILING.has(v.impact));
        console.log(`${bad.length ? "FAIL" : "ok  "}  ${server} ${path} ${tag}: ${violations.map((v) => `${v.id} (${v.impact}, ${v.nodes.length})`).join(", ") || "no violations"}`);
        await page.close();
      }
      await context.close();
    }
  }
} finally {
  await browser.close();
  judge.server.close();
  relay.server.close();
}

const checked = results.filter((r) => r.status === 200);
const serious = checked.flatMap((r) => r.violations.filter((v) => FAILING.has(v.impact)).map((v) => ({ ...v, where: `${r.server} ${r.path} ${r.view}` })));
const others = checked.flatMap((r) => r.violations.filter((v) => !FAILING.has(v.impact)).map((v) => ({ ...v, where: `${r.server} ${r.path} ${r.view}` })));
const byRule = (list: typeof serious) => {
  const m = new Map<string, { impact: string; help: string; helpUrl: string; where: string[] }>();
  for (const v of list) { const e = m.get(v.id) ?? { impact: v.impact, help: v.help, helpUrl: v.helpUrl, where: [] }; e.where.push(`${v.where}: ${v.nodes.map((n) => `${n.target}${n.summary ? ` [${n.summary}]` : ""}`).join("; ")}`); m.set(v.id, e); }
  return [...m.entries()];
};
const report = {
  run_at: new Date().toISOString(), axe: AXE_VERSION, tags: TAGS, fails_on: [...FAILING], browser: "chromium",
  views: VIEWS.map((v) => `${v.w}px ${v.scheme}`), pages_checked: checked.length, pages_skipped: results.filter((r) => r.status !== 200).map((r) => `${r.server} ${r.path} ${r.view} (HTTP ${r.status})`),
  serious_or_critical: serious.length, moderate_or_minor: others.length, results,
};
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "axe.json"), `${JSON.stringify(report, null, 2)}\n`);
const md = [
  `# axe-core ${AXE_VERSION}: ${checked.length} page views, ${serious.length} serious or critical, ${others.length} moderate or minor`,
  "",
  `Run on ${report.run_at} in Chromium; rules: ${TAGS.join(", ")}; views: ${report.views.join(", ")}.`,
  "",
  "## Serious or critical (fail)",
  "",
  ...(serious.length ? byRule(serious).map(([id, e]) => `- **${id}** (${e.impact}): ${e.help} (${e.helpUrl})\n${e.where.map((w) => `  - ${w}`).join("\n")}`) : ["None."]),
  "",
  "## Moderate or minor (reported)",
  "",
  ...(others.length ? byRule(others).map(([id, e]) => `- **${id}** (${e.impact}): ${e.help}\n${e.where.map((w) => `  - ${w}`).join("\n")}`) : ["None."]),
  "",
  ...(report.pages_skipped.length ? ["## Not checked", "", ...report.pages_skipped.map((s) => `- ${s}`), ""] : []),
].join("\n");
writeFileSync(join(outDir, "axe.md"), md);
console.log(`\naxe-core ${AXE_VERSION}: ${checked.length} page views checked, ${serious.length} serious or critical, ${others.length} moderate or minor; written ${join(outDir, "axe.md")}`);
process.exit(serious.length ? 1 : 0);
