// Purser Cloud's Connections page in Chromium (22 Dec 2026, the owner: "clean, like Cloudflare's dashboard";
// cloud/src/connectionsView.ts): a test cloud in this process, a company signed in as its owner, at 1440 and 390 px,
// light and dark. 24 Dec 2026 (the owner: one question per screen, at most one list, no small grey text): the first
// screen asks what to connect, with one list of what works and one line to the untried; the second lists those, with a
// search field. Every row's status in words; no counter boxes, no pills, no sideways scroll; no text under 16 px and none
// in grey; axe finds no serious or critical violation.
// npx tsx test/browser/connections.check.ts [screenshot dir] [axe.min.js]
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
  ok(h1 === "What do you want to connect?", `${tag}: one question (${h1})`);
  const plain = async (what: string) => {
    const lists = await page.locator("#view ul.cx-rows").count();
    ok(lists === 1 && await page.locator("#view h1").count() === 1 && await page.locator("#view :is(h2, h3, h4)").count() === 0, `${tag}: ${what}: one question and one list, no other headings (${lists})`);
    const small = await page.$$eval("#view *", (xs) => {
      const ink = getComputedStyle(document.querySelector("#view h1")!).color;
      return xs.filter((x) => (x as HTMLElement).offsetParent !== null && !x.closest(".cx-mark") && [...x.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()))
        .filter((x) => { const s = getComputedStyle(x); return parseFloat(s.fontSize) < 16 || (s.color !== ink && !x.closest("a, .btn")); }).map((x) => `${x.tagName}.${x.className} ${getComputedStyle(x).fontSize} ${getComputedStyle(x).color}`);
    });
    ok(small.length === 0, `${tag}: ${what}: no small and no grey text${small.length ? `: ${[...new Set(small)].slice(0, 4).join("; ")}` : ""}`);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    ok(wide <= 0, `${tag}: ${what}: no sideways scroll (${wide})`);
  };
  await plain("the first screen");
  const boxes = await page.$$eval(".connections :is(.cx-stat, .cx-sum, .cx-jump, .pill)", (xs) => xs.length);
  ok(boxes === 0, `${tag}: no counter boxes, no pills`);
  const noStatus = await page.$$eval(".connections li.cx-row", (ls) => ls.filter((li) => !li.querySelector(".cx-st")).length);
  ok(noStatus === 0, `${tag}: every row says its status on the row itself`);
  const connected = await page.$$eval(".connections li.cx-on b", (bs) => bs.map((b) => b.textContent));
  ok(connected.join("|") === "API keys", `${tag}: connected and on top is what the company made: its API key, nothing from the catalogue (${connected.join(", ")})`);
  const tall = await page.evaluate(() => document.documentElement.scrollHeight);
  ok(tall < (width < 600 ? 3600 : 1900), `${tag}: the first screen is short (${tall} px)`);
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
  // One line to the untried, on a screen of its own, with a search field.
  await page.click(".connections a.cx-later");
  await page.waitForSelector(".connections input.cx-q", { timeout: 20_000 });
  await page.waitForTimeout(400);
  ok(page.url().endsWith("#/connections/not-tried") && (await page.locator("#view h1").textContent())?.trim() === "Which one do you want to try?" && await page.locator("#view > a.cx-back").isVisible(), `${tag}: "Not tried yet" opens its own screen, with the way back on top`);
  await plain("the second screen");
  const untried = [...cat.connections, ...cat.money].filter((x) => x.kind === "built, not tested live").length + cat.planned.length;
  const n = await page.locator(".connections li.cx-row:not(.cx-product)").count() + await page.locator(".connections li.cx-way").count();
  ok(n === untried, `${tag}: every untried connection is there, as a row or a product's way in (${n} of ${untried})`);
  if (shots) {
    await page.screenshot({ path: join(shots, `connections-${tag}-not-tried.png`) });
    await page.screenshot({ path: join(shots, `connections-${tag}-not-tried-full.png`), fullPage: true });
  }
  await page.fill(".connections input.cx-q", "slack");
  await page.waitForTimeout(200);
  const shown = await page.$$eval(".connections li.cx-row", (ls) => ls.filter((li) => !(li as HTMLElement).hidden).map((li) => li.querySelector("b")?.textContent));
  ok(shown.length >= 1 && shown.every((x) => /Slack|alerts/i.test(x ?? "")), `${tag}: searching "slack" leaves its rows (${shown.join(", ")})`);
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
