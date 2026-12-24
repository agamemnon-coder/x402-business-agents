// The "?" of the portal in Chromium (cloud/src/consoleFaq.ts): on each page it shows that page's two or three questions,
// an answer opens in its place with the keyboard, the page behind it stays where it was, Escape closes it and gives the
// focus back; laptop and phone, light and dark, English and Dutch. Run: npx tsx test/browser/faq-help.check.ts [shots dir]
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { FAQ, FAQ_SCREEN_DEFAULT, FAQ_SCREENS } from "../../src/lib/faq.js";
import { testCloud } from "../support/cloud.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const c = testCloud({ engine: true });
c.clock.now = new Date();
const t = await c.tenant("veldhoven-bikes", { pilot: true }), key = t.session;
await c.req("POST", "/v1/sandbox/generate", { key, body: { pack: "mixed", n: 6 } });
const PORT = 8900 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
c.env.origin = ORIGIN; c.env.rpId = "localhost";
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const x of req) chunks.push(x as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch({ executablePath: process.env["CHROMIUM"] });

for (const [w, scheme, lang] of [[1280, "light", "en"], [1280, "dark", "nl"], [390, "light", "nl"], [390, "dark", "en"]] as const) {
  const at = `${w} ${scheme} ${lang}`, small = w < 600;
  await c.req("POST", "/v1/company", { key, body: { language: lang } });
  const ctx = await browser.newContext({ viewport: { width: w, height: small ? 844 : 860 }, colorScheme: scheme, isMobile: small, hasTouch: small, reducedMotion: "reduce" });
  const p = await ctx.newPage(), errors: string[] = [];
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
  p.on("pageerror", (e) => errors.push(String(e)));
  const asked: string[] = []; p.on("request", (r) => { if (r.url().includes("/assets/help-")) asked.push(r.url()); });
  await p.goto(`${ORIGIN}/`);
  await p.evaluate((l) => localStorage.setItem("purser.cloud.language", l), lang);
  await p.evaluate((s) => sessionStorage.setItem("purser.cloud.session", JSON.stringify(s)), { token: key, exp: Date.now() + 9e5, slug: "veldhoven-bikes" });
  await p.goto(`${ORIGIN}/#/overview`); await p.reload(); await p.waitForSelector("#view h1"); await p.waitForTimeout(400);
  const HELP = "**/assets/help-*.json*", b = p.locator("#helpbtn"), say = p.locator("#helpmenu .hq-say"), again = p.locator("#helpmenu .hq button"), firstQ = p.locator("#helpmenu summary").first();
  const at1 = () => p.evaluate(() => { const a = document.activeElement!; return a.tagName + (a.closest("#helpmenu .hq") ? " in hq" : ""); });
  ok(!asked.length, `${at}: no answers asked for before the ? is used`);
  // The answers kept away: one line and "Try again", by keyboard; then they come, and the focus is on the first question.
  let away = true;
  await p.route(HELP, (r) => (away ? r.abort() : r.continue()));
  await b.focus(); await p.keyboard.press("Enter"); await again.waitFor();
  ok((await say.innerText()).startsWith(lang === "nl" ? "De antwoorden zijn niet geladen" : "The answers did not load") && (await at1()) === "BUTTON in hq", `${at}: they did not come: it says so, the focus is on Try again`);
  ok(await p.locator("#helpmenu > a[href$='/status']").isVisible(), `${at}: the guides and the status are still there`);
  if (shots) await p.screenshot({ path: join(shots, `help-away-${w}-${scheme}-${lang}.png`) });
  await p.keyboard.press("Enter"); await p.waitForTimeout(200);
  ok(await again.isVisible() && (await at1()) === "BUTTON in hq", `${at}: still away: the same line, the menu still open`);
  away = false; await p.keyboard.press("Enter"); await firstQ.waitFor();
  ok((await at1()) === "SUMMARY in hq" && !(await say.count()), `${at}: Try again brings them, the focus on the first question`);
  await p.keyboard.press("Escape"); await p.unroute(HELP);
  const n = asked.length; await b.click(); await p.waitForTimeout(100); await p.keyboard.press("Escape");
  ok(asked.length === n, `${at}: once in, not asked for again`);
  for (const page of [...Object.keys(FAQ_SCREENS), "whats-new"]) {
    await p.evaluate((h) => { location.hash = `#/${h}`; }, page); await p.waitForTimeout(60);
    if (!p.url().endsWith(`#/${page}`)) continue; // a page this cloud does not have sends you on (Claude, without its connection)
    const want = (FAQ_SCREENS[page] ?? FAQ_SCREEN_DEFAULT).map((id) => FAQ.find((f) => f.id === id)!.q[lang]);
    const got = await p.locator("#helpmenu .hq summary").allTextContents();
    ok(JSON.stringify(got) === JSON.stringify(want), `${at}: ${page} has its own ${want.length} questions`);
  }
  await p.evaluate(() => { location.hash = "#/invoices"; }); await p.waitForTimeout(500);
  ok(await b.isVisible(), `${at}: the ? is there`);
  await b.focus(); await p.keyboard.press("Enter"); await p.waitForTimeout(200);
  const first = p.locator("#helpmenu summary").first();
  await first.focus(); await p.keyboard.press("Enter"); await p.waitForTimeout(100);
  ok(await p.locator("#helpmenu details").first().locator("p").first().isVisible(), `${at}: Enter opens the answer in its place`);
  ok(p.url().endsWith("#/invoices"), `${at}: still on the same page`);
  const box = (await p.locator("#helpmenu").boundingBox())!;
  ok(box.x >= 0 && box.x + box.width <= w + 1 && (await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)), `${at}: inside the screen`);
  if (shots) await p.screenshot({ path: join(shots, `help-${w}-${scheme}-${lang}.png`) });
  await p.keyboard.press("ArrowDown"); await p.keyboard.press("Escape"); await p.waitForTimeout(100);
  ok(!(await p.locator("#helpmenu").isVisible()) && (await p.evaluate(() => document.activeElement?.id)) === "helpbtn", `${at}: Escape closes it and gives the focus back`);
  ok(!errors.length, `${at}: no error (${errors.join(" | ")})`);
  await ctx.close();
}
await browser.close(); server.close();
console.log(failed ? `${failed} FAILED` : "all ok"); process.exit(failed ? 1 : 0);
