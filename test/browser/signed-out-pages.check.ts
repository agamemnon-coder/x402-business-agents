// Signed out, in Chromium and on this machine only: every address of the console opens the sign-in page, never an empty one,
// and no page throws. No server: Chromium's requests are answered by the cloud's own handler.
// Run: npx tsx test/browser/signed-out-pages.check.ts
import { chromium } from "playwright";
import { ORIGIN, testCloud } from "../support/cloud.js";

let failed = 0;
const c = testCloud({ engine: true, rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 } });
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  const ctx = await browser.newContext({ locale: "en-GB", serviceWorkers: "block" });
  await ctx.route("**/*", async (route) => {
    const r = route.request();
    if (!r.url().startsWith(`${ORIGIN}/`)) return route.abort();
    const res = await c.fetch(r.url(), { method: r.method(), headers: r.headers(), ...(r.postDataBuffer() ? { body: new Uint8Array(r.postDataBuffer()!) } : {}) });
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) }).catch(() => undefined);
  });
  for (const tab of ["connections", "connections/own-bank", "overview", "invoices", "suppliers", "passports", "agents", "records", "security", "settings", "books"]) {
    const page = await ctx.newPage(), errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${ORIGIN}/#/${tab}`);
    await page.waitForLoadState("networkidle");
    const text = await page.evaluate(() => (document.querySelector("#view") as HTMLElement).innerText);
    const good = !errors.length && /Log in/.test(text);
    if (!good) failed++;
    console.log(`${good ? "ok   " : "FAIL "} #/${tab}${good ? "" : `: ${errors.join("; ") || "no sign-in"}`}`);
    await page.close();
  }
} finally { await browser.close(); c.close(); }
process.exit(failed ? 1 : 0);
