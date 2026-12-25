// /bank-check in Chromium, on this machine (src/redesign/bankCheck.ts): the site's own answer (worker/src/core.ts
// pageResponse, its CSP included) from a local server, no network beyond localhost. Each of the five buttons ends in REFUSE
// at its own step, pressing it again brings PAY back, nothing is sent once the page is there, and nothing is wider than the
// screen at 1440 and 390 px, light and dark.
// npx tsx test/browser/bank-check.check.ts [screenshot dir]
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { BANK_BUTTONS, BANK_CHECK_PATH } from "../../src/redesign/bankCheck.js";
import { buildPages } from "../../src/relay/assets.js";
import { notFoundResponse, pageResponse } from "../../worker/src/core.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const CODE: Record<string, string> = { cent: "changed", iban: "changed", key: "key", twice: "twice", late: "expired" };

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
    const tag = `${width}-${scheme}`;
    const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(`${origin}${BANK_CHECK_PATH}`, { waitUntil: "networkidle" });
    await page.waitForSelector('#bc-says[data-says="PAY"]', { timeout: 10_000 }).catch((e: Error) => { ok(false, `${tag}: no PAY: ${errors.join(" | ")} ${e.message.slice(0, 60)}`); process.exit(1); });
    ok(true, `${tag}: PAY at first`);
    if (shots) await page.screenshot({ path: `${shots}/bank-check-pay-${tag}.png`, fullPage: true });
    const after: string[] = [];
    page.on("request", (r) => { if (!r.url().startsWith("data:")) after.push(r.url()); });
    for (const [id, label] of BANK_BUTTONS) {
      await page.click(`[data-change="${id}"]`);
      await page.waitForSelector(`#bc-says[data-says="REFUSE"][data-code="${CODE[id]}"]`, { timeout: 10_000 });
      ok(await page.locator('.bc-steps [data-step="no"]').count() === 1, `${tag}: ${label}: REFUSE, one step stops it: ${await page.textContent("#bc-why")}`);
      if (shots) await page.screenshot({ path: `${shots}/bank-check-${id}-${tag}.png` });
      await page.click(`[data-change="${id}"]`);
      await page.waitForSelector('#bc-says[data-says="PAY"]', { timeout: 10_000 });
    }
    ok(true, `${tag}: pressed again, PAY is back each time`);
    ok(after.length === 0, `${tag}: nothing was requested after the page was there${after.length ? `: ${after.join(" ")}` : ""}`);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(wide <= 0, `${tag}: nothing is wider than the screen (${wide})`);
    ok(errors.length === 0, `${tag}: no console or policy error${errors.length ? `: ${errors.join(" | ")}` : ""}`);
    await context.close();
  }
} finally { await browser.close(); server.close(); }
console.log(failed ? `${failed} failed` : "all ok");
process.exit(failed ? 1 : 0);
