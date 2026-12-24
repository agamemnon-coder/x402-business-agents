// Home walked as the site's own browser checks walk it, at every width: npx tsx scripts/design-lab/homeWalk.ts <out>
// (the same checks as pages.check.ts and judge-try.check.ts, on a Chromium named by hand: CHROMIUM=…).
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { startJudge } from "../../src/cli/judge.js";
import { checkHome } from "../../test/browser/homePage.js";
import { driveHomeDemo } from "../../test/browser/support/homeDemo.js";

const out = process.argv[2] ?? "test-results/home-walk"; mkdirSync(out, { recursive: true });
const judge = await startJudge(0), browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium" });
let bad = 0;
for (const width of [1440, 1024, 390, 360]) for (const colorScheme of ["light", "dark"] as const) for (const reducedMotion of ["no-preference", "reduce"] as const) {
  const height = width < 700 ? 844 : 900, page = await (await browser.newContext({ viewport: { width, height }, colorScheme, reducedMotion, hasTouch: width < 700 })).newPage(), name = `${width} ${colorScheme} ${reducedMotion}`, was = bad;
  page.on("pageerror", (e) => { bad++; console.log(`FAIL  ${name}: ${e.message}`); }); page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) { bad++; console.log(`FAIL  ${name}: ${m.text()}`); } });
  try { await checkHome(page, { url: `${judge.url}/home`, name, width, height, touch: width < 700, fail: (w) => { bad++; console.log(`FAIL  ${w}`); } }); } catch (e) { bad++; console.log(`FAIL  ${name}: ${(e as Error).message.slice(0, 400)}`); }
  if (bad === was) console.log(`ok    ${name}`);
  await page.context().close();
}
await driveHomeDemo(browser, judge.url, (c, w) => { if (!c) bad++; console.log(`${c ? "ok   " : "FAIL "} ${w}`); }, out);
await browser.close(); console.log(bad ? `${bad} failed` : "all well"); process.exit(bad ? 1 : 0);
