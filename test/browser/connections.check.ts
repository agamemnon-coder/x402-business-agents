// Purser Cloud's Connections page in Chromium (22 Dec 2026, the owner: "clean, like Cloudflare's dashboard";
// cloud/src/connectionsView.ts): a test cloud in this process, a company signed in as its owner, at 1440 and 390 px,
// light and dark. The title and its one sentence; a search field; "Connected" with this company's own rows; "Add a
// connection" with Your books, Your bank, Your AI and More folded; every row with its status in words; no counter boxes,
// no pills, no sideways scroll; the search narrows the rows; axe finds no serious or critical violation.
// npx tsx test/browser/connections.check.ts [screenshot dir] [axe.min.js]
import { CONNECTION_PRODUCTS } from "../../cloud/src/connectionProducts.js";
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { connectionsCatalogue } from "../../cloud/src/connections.js";
import { testCloud } from "../support/cloud.js";

const shots = process.argv[2] ?? "";
const AXE = process.argv[3] ? readFileSync(process.argv[3], "utf8") : "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const quiet = console.log; console.error = () => {}; console.warn = () => {};
console.log = (...a: unknown[]) => { if (!String(a[0]).startsWith('{"ts"')) quiet(...a); };

const c = testCloud({ engine: true });
c.clock.now = new Date();
const t = await c.tenant("northwind-check");
await c.env.sql.run("UPDATE tenants SET name = 'Northwind Outdoor', language = 'en' WHERE id = ?", [t.id]);
const PORT = 9500 + Math.floor(Math.random() * 300), ORIGIN = `http://localhost:${PORT}`;
c.env.origin = ORIGIN; c.env.rpId = "localhost";
const server = createServer(async (req, res) => {
  const ch: Buffer[] = [];
  for await (const x of req) ch.push(x as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(ch.length ? { body: Buffer.concat(ch) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const cat = connectionsCatalogue(ORIGIN);
const total = cat.money.length + cat.connections.length + cat.planned.length;

const browser = await chromium.launch();
for (const scheme of ["light", "dark"] as const) for (const width of [1440, 390]) {
  const tag = `${width}-${scheme}`;
  const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: scheme, isMobile: width < 600, hasTouch: width < 600, ...(AXE ? { bypassCSP: true } : {}) });
  await ctx.route((u) => !u.toString().startsWith(ORIGIN), (route) => route.abort());
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${ORIGIN}/`);
  await page.evaluate((s) => sessionStorage.setItem("purser.cloud.session", JSON.stringify(s)), { token: t.session, exp: Date.now() + 9e5, slug: "northwind-check" });
  await page.goto(`${ORIGIN}/#/connections`);
  await page.reload();
  await page.waitForSelector(".connections li.cx-row", { timeout: 20_000 });
  await page.waitForTimeout(600);
  const h1 = (await page.locator("#view h1").first().textContent())?.trim();
  ok(h1 === "Connections", `${tag}: titled "Connections" (${h1})`);
  ok(await page.locator(".connections input.cx-q").isVisible(), `${tag}: a search field`);
  const boxes = await page.$$eval(".connections :is(.cx-stat, .cx-sum, .cx-jump, .pill)", (xs) => xs.map((x) => `${x.tagName}.${x.className}`));
  ok(boxes.length === 0, `${tag}: no counter boxes, no pills${boxes.length ? `: ${boxes.join(", ")}` : ""}`);
  // One row per product (Xero, Exact Online, QuickBooks Online hold their ways in); the company's own connected rows on top.
  const n = await page.locator(".connections .cx-add li.cx-row:not(.cx-own)").count() + await page.locator(".connections li.cx-way").count() - CONNECTION_PRODUCTS.length;
  ok(n === total, `${tag}: every connection in the catalogue is on the page, as a row or a product's way in (${n} of ${total})`);
  const noStatus = await page.$$eval(".connections li.cx-row", (ls) => ls.filter((li) => !li.querySelector(".cx-st")).length);
  ok(noStatus === 0, `${tag}: every row says its status on the row itself`);
  const heads = await page.$$eval(".connections h2.cx-h, .connections h3.cx-gh", (hs) => hs.map((h) => h.textContent));
  ok(heads.join("|") === "Connected|Add a connection|Your books|Your bank|Your AI", `${tag}: Connected, then Your books, Your bank, Your AI (${heads.join(", ")})`);
  const connected = await page.$$eval(".connections .cx-on li.cx-row b", (bs) => bs.map((b) => b.textContent));
  ok(connected.join("|") === "API keys", `${tag}: Connected holds what the company made: its API key, nothing from the catalogue (${connected.join(", ")})`);
  const tall = await page.evaluate(() => document.documentElement.scrollHeight);
  if (tag === "1440-light") {
    // 24 Dec 2026: SnelStart's file asks for the daybook's number; a wrong one is refused in words, closing it does nothing.
    const row = page.locator(".connections li.cx-row", { hasText: "SnelStart" }), button = row.locator("button");
    page.once("dialog", (d) => void d.accept("MEMO")); await button.click(); await row.locator(".note-bad").waitFor({ timeout: 5000 });
    ok(/number of your general journal/.test((await row.locator(".note-bad").textContent()) ?? ""), `${tag}: SnelStart refuses a daybook that is no number, in words`);
    page.once("dialog", (d) => void d.accept("2011")); const [file] = await Promise.all([page.waitForEvent("download", { timeout: 5000 }), button.click()]);
    ok(file.suggestedFilename() === "purser-journals-snelstart.csv", `${tag}: SnelStart's file downloads (${file.suggestedFilename()})`);
    page.once("dialog", (d) => void d.dismiss()); await button.click(); await page.waitForTimeout(200);
    ok((await row.locator(".note-bad").count()) === 0 && (await button.isEnabled()), `${tag}: closing the question does nothing`);
  }
  ok(tall < (width < 600 ? 4200 : 2600), `${tag}: the overview is short (${tall} px)`);
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ok(scroll <= 0, `${tag}: no sideways scroll (${scroll})`);
  const radius = await page.$eval(".connections ul.cx-rows", (u) => getComputedStyle(u).borderTopLeftRadius);
  ok(radius === "12px", `${tag}: lists with 12 px corners (${radius})`);
  const red = await page.$$eval(".connections .cx-st", (ss) => ss.filter((s) => { const c = getComputedStyle(s).color; const m = /rgb\((\d+), (\d+), (\d+)/.exec(c); return m && Number(m[1]) > 180 && Number(m[2]) < 140; }).length);
  ok(red === 0, `${tag}: no status in red (red is for refused or broken)`);
  if (shots) {
    await page.screenshot({ path: join(shots, `connections-${tag}.png`) });
    await page.screenshot({ path: join(shots, `connections-${tag}-full.png`), fullPage: true });
  }
  // The search narrows the rows; the fold opens for it.
  await page.fill(".connections input.cx-q", "slack");
  await page.waitForTimeout(200);
  const shown = await page.$$eval(".connections li.cx-row", (ls) => ls.filter((li) => !(li as HTMLElement).hidden).map((li) => li.querySelector("b")?.textContent));
  ok(shown.length >= 1 && shown.every((x) => /Slack|alerts/i.test(x ?? "")), `${tag}: searching "slack" leaves its rows (${shown.join(", ")})`);
  if (shots && width === 1440) await page.screenshot({ path: join(shots, `connections-${tag}-search.png`) });
  await page.fill(".connections input.cx-q", "");
  // A form opens from its row, in its own view, with the way back on top; an old link to a form lands on it.
  await page.fill(".connections input.cx-q", "slack");
  await page.locator(".connections li.cx-row:not([hidden]) .cx-act .btn").first().click();
  await page.waitForSelector("#chat", { timeout: 20_000 });
  ok(page.url().endsWith("#/connections/chat") && await page.locator("#view > a.cx-back").isVisible() && !(await page.locator(".connections").count()), `${tag}: Set up opens the Slack and Teams form alone, at #/connections/chat`);
  if (shots) await page.screenshot({ path: join(shots, `connections-${tag}-form.png`) });
  await page.goto(`${ORIGIN}/#/connections?at=alerts`);
  await page.waitForSelector("#alerts", { timeout: 20_000 });
  ok(page.url().endsWith("#/connections/alerts"), `${tag}: an old link (?at=alerts) lands on the alerts form`);
  await page.goto(`${ORIGIN}/#/connections/claude`);
  await page.waitForSelector("#claude", { timeout: 20_000 });
  const addr = await page.$eval("#claude .once", (d) => getComputedStyle(d).borderTopStyle);
  ok(addr === "solid", `${tag}: Purser's address for Claude sits on the plain card (${addr})`);
  if (shots && width === 1440) await page.screenshot({ path: join(shots, `connections-${tag}-claude.png`) });
  await page.goto(`${ORIGIN}/#/connections`);
  await page.waitForSelector(".connections li.cx-row", { timeout: 20_000 });
  if (AXE) {
    await page.evaluate(AXE);
    const r = await page.evaluate(`axe.run(document.getElementById("view"), { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] }, resultTypes: ["violations"] })`) as { violations: { id: string; impact: string | null; nodes: { target: string[] }[] }[] };
    const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    ok(!bad.length, `${tag}: axe finds no serious or critical violation${bad.length ? `: ${bad.map((v) => `${v.id} (${v.impact}) at ${v.nodes.slice(0, 3).map((x) => x.target.join(" ")).join(", ")}`).join("; ")}` : ""}`);
  }
  ok(!errors.length, `${tag}: no console error${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  await ctx.close();
}
await browser.close();
server.close();
quiet(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
