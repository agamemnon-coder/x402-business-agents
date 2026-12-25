// /fraud-test, /press and /nl/pers in Chromium, on this machine: the site's own answers with their CSP, no network beyond
// localhost. At 1440 and 390 px, light and dark: no console or policy error, nothing wider than the screen, every picture
// loads, the press text is copied, and a bar of the fraud test's chart says its figures on hover and on focus.
// npx tsx test/browser/fraud-test.check.ts [screenshot dir]
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { buildPages } from "../../src/relay/assets.js";
import { notFoundResponse, pageResponse } from "../../worker/src/core.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const pages = buildPages();
const server = createServer(async (req, res) => {
  const r = pageResponse(new Request(`http://localhost${req.url}`), pages) ?? notFoundResponse(pages);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://localhost:${(server.address() as { port: number }).port}`;
const browser = await chromium.launch();
try {
  for (const width of [1440, 390]) for (const scheme of ["light", "dark"] as const) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, reducedMotion: "reduce" });
    for (const path of ["/fraud-test", "/press", "/nl/pers"]) {
      const page = await context.newPage(), tag = `${path} ${width}-${scheme}`, errors: string[] = [];
      page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      page.on("pageerror", (e) => errors.push(String(e)));
      const r = await page.goto(`${origin}${path}`, { waitUntil: "networkidle" });
      ok(r?.status() === 200, `${tag}: answers`);
      if (r?.status() !== 200) continue;
      if (path === "/fraud-test") {
        const svg = width > 720 ? "svg.b" : "svg.s", bar = page.locator(`.ft-fig ${svg} g.r`).nth(9);
        await bar.scrollIntoViewIfNeeded();
        await bar.hover();
        ok(/Round 10.*149 invoices.*21 wrong/s.test(await page.textContent("#ft-tip") ?? ""), `${tag}: a bar says its figures: ${(await page.textContent("#ft-tip"))?.slice(0, 90)}`);
        if (shots) await page.screenshot({ path: `${shots}/fraud-test-bar-${width}-${scheme}.png` });
        await page.mouse.move(0, 0);
        await bar.focus();
        ok(await page.isVisible("#ft-tip"), `${tag}: and on focus`);
        await page.keyboard.press("Escape");
        ok(!(await page.isVisible("#ft-tip")), `${tag}: Escape closes it`);
        await page.click(".ft-more summary");
      }
      if (path !== "/fraud-test") {
        await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
        const b = page.locator('[data-copy-of="pp-50"]');
        await b.click();
        const got = await page.evaluate(() => navigator.clipboard.readText());
        ok(got.startsWith("Purser ") && got === await page.textContent("#pp-50 p"), `${tag}: the 50 words are copied`);
        await page.waitForFunction((el) => /^(Copy|Kopieer)$/.test(el?.textContent ?? ""), await b.elementHandle());
      }
      const broken = await page.evaluate(async () => { const all = [...document.querySelectorAll("main img")] as HTMLImageElement[]; all.forEach((i) => { i.loading = "eager"; }); await Promise.all(all.map((i) => i.decode().catch(() => undefined))); return all.filter((i) => !i.naturalWidth).map((i) => i.src); });
      ok(broken.length === 0, `${tag}: every picture loads ${broken.join(" ")}`);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      ok(wide <= 0, `${tag}: nothing is wider than the screen (${wide})`);
      ok(errors.length === 0, `${tag}: no console or policy error ${errors.join(" | ").slice(0, 300)}`);
      if (shots) await page.screenshot({ path: `${shots}/${path.slice(1).replace("/", "-")}-${width}-${scheme}.png`, fullPage: true });
      await page.close();
    }
    await context.close();
  }
} finally { await browser.close(); server.close(); }
console.log(failed ? `${failed} failed` : "all ok");
process.exit(failed ? 1 : 0);
