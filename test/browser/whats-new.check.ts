// Ctrl K finds settings, and "What's new", in Chromium (22 Dec 2026; cloud/src/settingsList.ts, cloud/src/consoleNews.ts):
// typed, opened with Enter, the focus on the card, nothing sent but reads; every setting the search offers is on the page;
// the line on Home shows once under what waits and closes from the keyboard. Laptop and phone, light and dark, no page
// wider than its screen. The rules one by one: test/settings-search.test.ts, test/whats-new.test.ts.
// Run: npx tsx test/browser/whats-new.check.ts [screenshot dir]; AXE=<path to axe.min.js> also runs axe.
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { SETTINGS } from "../../cloud/src/settingsList.js";
import { NEWS } from "../../cloud/src/whatsNew.js";
import { testCloud } from "../support/cloud.js";

const shots = process.argv[2] ?? "", axe = process.env["AXE"] ? readFileSync(process.env["AXE"], "utf8") : "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const c = testCloud({ engine: true });
c.clock.now = new Date();
const t = await c.tenant("veldhoven-bikes", { pilot: true }), key = t.session;
await c.env.sql.run("UPDATE tenants SET name='Veldhoven Bikes' WHERE id=?", [t.id]);
await c.req("POST", "/v1/sandbox/generate", { key, body: { pack: "mixed", n: 14 } });
const PORT = 8800 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
c.env.origin = ORIGIN; c.env.rpId = "localhost";
const writes: string[] = [];
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const x of req) chunks.push(x as Buffer);
  if (req.method !== "GET") writes.push(`${req.method} ${req.url}`);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch();

for (const [w, scheme, lang] of [[1280, "light", "en"], [1280, "dark", "nl"], [390, "light", "nl"], [390, "dark", "en"]] as const) {
  const nl = lang === "nl", at = `${w} ${scheme} ${lang}`, small = w < 600;
  await c.req("POST", "/v1/company", { key, body: { language: lang } });
  const ctx = await browser.newContext({ viewport: { width: w, height: small ? 844 : 860 }, colorScheme: scheme, isMobile: small, hasTouch: small, reducedMotion: "reduce", bypassCSP: !!axe });
  const p = await ctx.newPage(), errors: string[] = [];
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  p.on("pageerror", (e) => errors.push(String(e)));
  const shot = async (name: string) => { if (shots) await p.screenshot({ path: join(shots, `${name}-${w}-${scheme}-${lang}.png`) }); };
  const sound = async (what: string) => {
    const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    ok(over <= 0, `${at}: ${what} is no wider than the screen (${over} px over)`);
    if (!axe) return;
    await p.evaluate(axe); // not the button columns' empty heading in People and API keys, which was there before
    const bad = await p.evaluate(async () => { const r = await (window as unknown as { axe: { run: () => Promise<{ violations: { id: string; nodes: { target: string[] }[] }[] }> } }).axe.run(); return r.violations.filter((v) => v.id !== "empty-table-header").map((v) => `${v.id} ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(", ")}`); });
    ok(!bad.length, `${at}: axe finds nothing on ${what}${bad.length ? ` (${bad.join(" | ")})` : ""}`);
  };
  await p.goto(`${ORIGIN}/`);
  await p.evaluate((l) => localStorage.setItem("purser.cloud.language", l), lang);
  await p.evaluate((s) => sessionStorage.setItem("purser.cloud.session", JSON.stringify(s)), { token: key, exp: Date.now() + 9e5, slug: "veldhoven-bikes" });
  await p.goto(`${ORIGIN}/#/overview`); await p.reload(); await p.waitForSelector("#news"); await p.waitForTimeout(500);

  // The line on Home: once, under what waits, closable from the keyboard.
  const order = await p.evaluate(() => { const v = [...document.querySelectorAll(".td-page > *")], n = v.findIndex((x) => x.id === "news"); return { n, waits: v.map((x, i) => (/^td-(try|need|open|signed|held|ready|file)$/.test(x.id) || x.querySelector("[id^=td-need],[id^=td-held],[id^=td-open]") ? i : -1)).filter((i) => i >= 0), role: v[n]!.getAttribute("role"), focused: v[n]!.contains(document.activeElement) }; });
  ok(order.waits.length && order.waits.every((i) => i < order.n) && !order.role && !order.focused, `${at}: the line is under what waits (${order.waits.join()} < ${order.n}) and asks for nothing`);
  await p.locator("#news").evaluate((e) => e.scrollIntoView({ block: "center" })); await sound("Home with the line"); await shot("home-line");
  await p.locator("#news button").focus(); await p.keyboard.press("Enter");
  ok(!(await p.$("#news")) && (await p.evaluate(() => document.activeElement?.tagName)) === "H1", `${at}: closed with Enter, and the focus is on the page's name`);
  await p.reload(); await p.waitForSelector("#view h1"); await p.waitForTimeout(700);
  ok(!(await p.$("#news")), `${at}: not again after a reload`);

  // The page, from Help on a laptop and from More on a phone.
  if (small) { await p.goto(`${ORIGIN}/#/more`); await p.waitForSelector(".mo-help"); await p.locator(".mo-help").scrollIntoViewIfNeeded(); await sound("More"); await shot("more"); await p.click(".mo-help a[href='#/whats-new']"); }
  else { const open = p.locator("[aria-controls=helpmenu],#help").first(); await open.click(); await p.waitForTimeout(200); await shot("help"); await p.locator("#helpmenu a[href='#/whats-new']").click(); }
  await p.waitForSelector("ul.wn");
  ok((await p.locator("ul.wn > li").count()) === NEWS.flatMap((r) => r.items).length, `${at}: every item is there`);
  await sound("What's new"); await shot("whats-new");

  // Every setting the search offers this owner is on the Settings page, and nothing on the page is missing from the search.
  await p.goto(`${ORIGIN}/#/settings`); await p.waitForSelector("#set-danger", { state: "attached" }); await p.waitForTimeout(500);
  const drawn = await p.evaluate(() => [...document.querySelectorAll("#view .set-sec")].map((x) => x.id.slice(4)));
  const onPage = new Set(await p.evaluate(() => [...document.querySelectorAll("#view [id]")].map((x) => x.id)));
  const find = async (q: string) => { await p.keyboard.press("Control+k"); await p.waitForSelector("dialog.kdlg[open]"); await p.fill("dialog.kdlg input", q); await p.waitForTimeout(350); return p.$$eval("dialog.kdlg ul.kr li[role=option]", (l) => l.map((x) => x.textContent!.trim())); };
  const missing: string[] = [], extra: string[] = [];
  for (const s of SETTINGS) for (const card of s.cards) if (card.h) {
    const title = card.h[nl ? 1 : 0], there = (await find(title)).some((x) => x.startsWith(title) && x !== title);
    const twin = SETTINGS.some((o) => o.cards.some((x) => x !== card && x.h?.[0] === card.h![0] && onPage.has(x.id)));
    if (there && !twin && !onPage.has(card.id)) extra.push(card.id);
    if (!there && onPage.has(card.id)) missing.push(card.id);
    await p.keyboard.press("Escape");
  }
  ok(!missing.length && !extra.length && drawn.length > 10, `${at}: the search and the page have the same settings (${drawn.length} sections; not found: ${missing.join() || "none"}; not there: ${extra.join() || "none"})`);

  // Typed, opened with Enter: at the card, the focus on it, nothing changed.
  writes.length = 0;
  for (const [q, id] of [[nl ? "limiet" : "limit", "policy"], [nl ? "mijn taal" : "my language", "my-language"], [nl ? "noodstop" : "emergency", "estop"], ["iban", "own-bank"]] as const) {
    await p.goto(`${ORIGIN}/#/overview`); await p.waitForTimeout(300);
    const options = await find(q);
    if (q.startsWith("lim")) { ok(options.length >= 2, `${at}: "${q}" finds ${options.join(" / ")}`); await sound("the search"); await shot("search"); }
    const sel = p.locator("dialog.kdlg ul.kr li[role=option]"), want = SETTINGS.flatMap((s) => s.cards).find((x) => x.id === id)!.h![nl ? 1 : 0];
    for (let i = 0; i < options.length && !(await sel.nth(i).getAttribute("aria-selected") === "true" && options[i]!.startsWith(want)); i++) await p.keyboard.press("ArrowDown");
    await p.keyboard.press("Enter"); await p.waitForSelector(`[id="${id}"]`); await p.waitForFunction((x) => document.activeElement?.id === x, id, { timeout: 5000 }).catch(() => {});
    const is = await p.evaluate(() => { const a = document.activeElement!, r = a.getBoundingClientRect(); return { id: a.id, tag: a.tagName, seen: r.top < innerHeight && r.bottom > 0, hash: location.hash }; });
    ok(is.id === id && is.seen && !/INPUT|SELECT|BUTTON/.test(is.tag) && is.hash.endsWith(`at=${id}`), `${at}: Enter on "${q}" opens ${id} with the focus on it (${JSON.stringify(is)})`);
    if (id === "my-language") { await sound("Settings at a setting"); await shot("landed"); }
  }
  ok(!writes.length, `${at}: nothing was sent but reads${writes.length ? ` (${writes.join()})` : ""}`);
  ok(!errors.length, `${at}: no page errors${errors.length ? ` (${errors.slice(0, 3).join(" | ")})` : ""}`);
  await ctx.close();
}
await browser.close(); server.close(); c.close();
console.log(failed ? `\nwhat's new check: ${failed} problem(s)` : "\nwhat's new check: all passed");
process.exit(failed ? 1 : 0);
