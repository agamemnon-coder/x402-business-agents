// WCAG 2.2 AA on the pages people meet first (X-591-103, 25 Dec 2026), in Chromium: Home, /try, the demo at /try/full,
// /pilot, /faq and the Dutch /faq; in Purser Cloud Home, Invoices, an invoice, Suppliers and Settings; the approval page. Each in light and dark.
//   axe       no violation at all (WCAG 2.0 to 2.2 A and AA, and axe's best practices), at 1280 and 320 px
//   keyboard  Tab reaches every control once, in the order of the page, and leaves again (2.1.1, 2.1.2, 2.4.3); each has a
//             focus that can be seen, at 3:1 against what is behind it (2.4.7, 1.4.11), and is never behind a bar (2.4.11)
//   size      targets of 24 px or apart (2.5.8); fields with an edge or a fill of 3:1 (1.4.11)
//   text      at 320 px, at 200% zoom and with the text alone at 200%: nothing cut off, no sideways scroll (1.4.4, 1.4.10)
// Automatic rules and this walk find only part of what can be wrong: docs/accessibility-statement.md says what is left.
//   npx tsx test/browser/wcag-aa.check.ts <axe.min.js, from scripts/a11y-axe-fetch.sh> [screenshot dir] [--only=<part of a name>]
import { mkdirSync, readFileSync } from "node:fs";
import type { Page } from "playwright";
import { startJudge } from "../../src/cli/judge.js";
import { startLocalRelay } from "../../src/relay/local.js";
import { launchBrowser } from "./support/browser.js";
import { everyoneCloud } from "./support/everyoneCloud.js";
import { CUT, DOUBLE_TEXT, EDGES, OVER, PRESSED, SMALL, walk } from "./support/wcag.js";

const args = process.argv.slice(2).filter((a) => !a.startsWith("--")), only = process.argv.find((a) => a.startsWith("--only="))?.slice(7) ?? "";
if (!args[0]) throw new Error("give axe.min.js: scripts/a11y-axe-fetch.sh <dir>, then pass <dir>/axe.min.js");
const AXE = readFileSync(args[0], "utf8"), shots = args[1] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const none = (bad: string[], what: string) => ok(!bad.length, `${what}${bad.length ? `: ${bad.slice(0, 8).join(" | ")}${bad.length > 8 ? ` (and ${bad.length - 8} more)` : ""}` : ""}`);

async function axe(p: Page, name: string) {
  await p.evaluate(AXE);
  const r = await p.evaluate(`axe.run(document, { runOnly: { type: "tag", values: ${JSON.stringify(TAGS)} }, resultTypes: ["violations", "incomplete"] })`) as Record<"violations" | "incomplete", { id: string; impact: string | null; nodes: { target: string[]; html: string; failureSummary?: string; any: { data?: { messageKey?: string } }[] }[] }[]>;
  none(r.violations.map((v) => `${v.id} (${v.impact ?? "?"}) at ${v.nodes.slice(0, 4).map((n) => `${n.target.join(" ")}${v.id === "color-contrast" ? ` ${/contrast of [\d.]+/.exec(n.failureSummary ?? "")?.[0] ?? ""}` : ""}`).join(", ")}`), `${name}: axe finds nothing`);
  // Words in the very colour of what is behind them: axe only asks a person to look, and nobody can see them (25 Dec 2026: "Sign").
  none(r.incomplete.filter((v) => v.id === "color-contrast").flatMap((v) => v.nodes.filter((n) => n.any.some((a) => a.data?.messageKey === "equalRatio")).map((n) => n.html.slice(0, 120))), `${name}: no words in the colour of their ground`);
}

/** One page, in one theme. `ready` opens it again at the size the page then has. */
async function look(p: Page, name: string, ready: () => Promise<void>) {
  const shot = async (what: string) => { if (shots) await p.screenshot({ path: `${shots}/${name}-${what}.png`.replace(/ /g, "-"), fullPage: true }); };
  await p.setViewportSize({ width: 1280, height: 800 }); await ready(); await shot("1280"); await axe(p, `${name} at 1280 px`);
  const wide = await walk(p); none(wide.bad, `${name}, by keyboard: ${wide.stops} stops, each seen, in order, and out again`);
  none(await p.evaluate(EDGES) as string[], `${name}: every field has an edge that can be seen`);
  none(await p.evaluate(PRESSED) as string[], `${name}: a document stands there whole`);
  // 200% zoom of a window of 1280 px is a page of 640; 400% is one of 320.
  for (const width of [640, 320]) {
    await p.setViewportSize({ width, height: width === 640 ? 400 : 568 }); await ready(); await shot(String(width));
    none(await p.evaluate(OVER) as string[], `${name} at ${width} px: no sideways scroll`);
    none(await p.evaluate(CUT) as string[], `${name} at ${width} px: no text is cut off`);
    none(await p.evaluate(SMALL) as string[], `${name} at ${width} px: targets of 24 px, or apart`);
  }
  await axe(p, `${name} at 320 px`);
  const small = await walk(p); none(small.bad, `${name} at 320 px, by keyboard: ${small.stops} stops, each seen, in order, and out again`);
  await p.setViewportSize({ width: 1280, height: 800 }); await ready(); const was = await p.evaluate(CUT) as string[]; await p.evaluate(DOUBLE_TEXT); await p.waitForTimeout(200); await shot("text200");
  none(await p.evaluate(OVER) as string[], `${name} with the text at 200%: no sideways scroll`);
  // The crumbs in the bar say what the title under them says again.
  const crumb = (await p.evaluate(`[...document.querySelectorAll("#crumbs b")].map((b) => "b '" + b.textContent.trim().slice(0, 30) + "'")`)) as string[];
  none((await p.evaluate(CUT) as string[]).filter((x) => !was.includes(x) && !crumb.includes(x)), `${name} with the text at 200%: no text is cut off`);
}
const part = (name: string, run: () => Promise<void>) => (name.includes(only) || !only ? run().catch((e: unknown) => ok(false, `${name} stopped: ${String(e).split("\n")[0]}`)) : Promise.resolve());

const browser = await launchBrowser("chromium");
const was = process.env.TRY_SIGN_ENABLED; process.env.TRY_SIGN_ENABLED = "on";
const relay = await startLocalRelay({ port: 0, token: "walk" }).finally(() => { if (was === undefined) delete process.env.TRY_SIGN_ENABLED; else process.env.TRY_SIGN_ENABLED = was; });
const judge = await startJudge(0);
const SITE = [["Home", "/", "h1"], ["Demo", "/try/full", ".sl-go"], ["Try", "/try", "h1"], ["Pilot", "/pilot", "#pilot:popover-open"], ["Questions", "/faq", "h1"], ["Vragen", "/nl/faq", "h1"]] as const;
for (const scheme of ["light", "dark"] as const) for (const [name, path, sel] of SITE) await part(`${name} ${scheme}`, async () => {
  const x = await browser.newContext({ bypassCSP: true, reducedMotion: "reduce", colorScheme: scheme }), p = await x.newPage();
  await look(p, `${name} ${scheme}`, async () => { await p.goto((path === "/try/full" ? judge : relay).url + path); await p.waitForSelector(sel); await p.waitForTimeout(400); });
  await x.close();
});

// The practice pack is drawn at random; one without the invoice to sign is drawn again.
const w = await everyoneCloud().catch(everyoneCloud), inv = w.waiting[3]!;
const PORTAL = [["Portal Home", "#/overview", "#view h1"], ["Portal Invoices", "#/invoices", "#view h1"], ["Portal Invoice", `#/invoices/${inv.id}`, "#pay .acts .btn.sign"], ["Portal Suppliers", "#/suppliers", "#view h1"], ["Portal Settings", "#/settings", "#view h1"], ["Approval", `approve/${inv.proposal!.id}`, "#av-approve"]] as const;
for (const [scheme, lang] of [["light", "en"], ["dark", "nl"]] as const) for (const [name, path, sel] of PORTAL) await part(`${name} ${scheme}`, async () => {
  const { p, close } = await w.open(browser, { lang, colorScheme: scheme, bypassCSP: true });
  await look(p, `${name} ${scheme}`, async () => { await p.goto(`${w.origin}/${path}`); if (path.startsWith("#")) await p.reload(); await p.waitForSelector(sel, { timeout: 15_000 }); await p.waitForTimeout(700); });
  await close();
});
await browser.close(); w.close(); relay.server.close(); judge.server.close();
console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
