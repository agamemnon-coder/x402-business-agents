// The whole of Home in one picture per width, scrolled first so that everything has come in:
// npx tsx scripts/design-lab/homePage.ts <out> [theme-width…]
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { startJudge } from "../../src/cli/judge.js";

const [out = "test-results/home", ...want] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const judge = await startJudge(0), browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium" });
for (const what of want.length ? want : ["light-1440", "dark-1440", "light-1024", "light-390"]) {
  const [theme, w] = what.split("-") as ["light" | "dark", string], width = Number(w), page = await browser.newPage({ viewport: { width, height: width < 700 ? 844 : 900 }, colorScheme: theme });
  await page.goto(`${judge.url}/home`, { waitUntil: "load" }); const high = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < high; y += 500) { await page.evaluate((v) => scrollTo(0, v), y); await page.waitForTimeout(250); }
  await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(400); await page.screenshot({ path: `${out}/${what}.png`, fullPage: true }); console.log(what, high); await page.close();
}
await browser.close(); process.exit(0);
