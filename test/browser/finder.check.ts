// The Finder's line on Home and its page (#/finder, cloud/src/consoleFinder.ts) in Chromium against the real routes: a
// made-up firm's invoices go in through the real inbox, the line says the sum in one sentence and is gone once the page was seen, one finding at a
// time shows its invoices one click away, "Right" and "Not this one" are kept and can be taken back, and the mail is a text without an
// address. Phone and laptop, light and dark, English and Dutch; no page wider than its screen, no control under 44 px.
// Run: npx tsx test/browser/finder.check.ts <firm.json> [screenshot dir]   (a firm of fixtures/finder-lab/)
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { TenantDb } from "../../cloud/src/tenant.js";
import type { DB } from "../../src/db/open.js";
import { pdfOf } from "../fakes/pdf.js";
import { testCloud } from "../support/cloud.js";
import type { Firm } from "../support/finderLab.js";

// The made-up accounts are written with 00; the checks before payment block such a one, so here each gets its own digits.
const digits = (rest: string) => String(98n - (BigInt([...`${rest}NL00`].map((c) => parseInt(c, 36)).join("")) % 97n)).padStart(2, "0");
const file = readFileSync(process.argv[2] ?? "fixtures/finder-lab/firm-i.json", "utf8").replace(/NL00(TEST\d{10})/g, (_, rest: string) => `NL${digits(rest)}${rest}`);
const firm = JSON.parse(file) as Firm, shots = process.argv[3] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

// The firm's own day: its invoices are of the past year, and a discount is only there while its last day is ahead.
const RealDate = Date, shift = RealDate.parse(`${firm.today}T09:00:00Z`) - RealDate.now();
class FirmDate extends RealDate { constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(RealDate.now() + shift); } static override now() { return RealDate.now() + shift; } }
globalThis.Date = FirmDate as DateConstructor;
const ledgers = new Map<string, DB>(), c = testCloud({ engine: true, onLedger: (id, db) => { ledgers.set(id, db); } });
c.clock.now = new Date();
const t = await c.tenant("lab-firm"), key = t.session;
await c.env.sql.run("UPDATE tenants SET name = ? WHERE id = ?", [firm.firm, t.id]);
const PORT = 8700 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
const paid: string[] = [];
for (const i of firm.invoices) {
  const r = await c.req("POST", "/v1/engine/documents", { key, headers: { origin: c.env.origin }, body: { filename: `${i.id}.pdf`, base64: (await pdfOf(i.text)).toString("base64") } }), id = (r.json.invoice as { id: string } | undefined)?.id;
  if (!id) throw new Error(`${i.id}: ${JSON.stringify(r.json).slice(0, 200)}`);
  ledgers.get(t.id)!.prepare("UPDATE ap_invoices SET received_at = ? WHERE id = ?").run(`${i.received}T09:00:00.000Z`, id);
  if (i.status === "rejected") ledgers.get(t.id)!.prepare("UPDATE ap_invoices SET status = 'rejected' WHERE id = ?").run(id);
  if (i.status === "paid") paid.push(id);
}
await c.env.engine!(t.id)!.sync();
const db = new TenantDb(c.env.sql, t.id);
for (const id of paid) await db.apply([db.insert("shadow_marks", { id: `m_${id}`, source: "mark", invoice_id: id, invoice_no: null, did: "paid", amount_cents: null, paid_on: null, by_user: t.owner, at: new Date().toISOString() })]);
console.log(`${firm.invoices.length} documents in`);
c.env.origin = ORIGIN; c.env.rpId = "localhost";
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const x of req) chunks.push(x as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const SIZES = [[1440, "light", "en"], [390, "light", "nl"], [1440, "dark", "nl"], [390, "dark", "en"]] as const;
async function walk([w, scheme, lang]: (typeof SIZES)[number], answers: boolean) {
  const at = `${w} ${scheme} ${lang}`, small = w < 600, nl = lang === "nl";
  const ctx = await browser.newContext({ viewport: { width: w, height: small ? 844 : 900 }, colorScheme: scheme, isMobile: small, hasTouch: small, reducedMotion: "reduce", deviceScaleFactor: shots ? 2 : 1 });
  await ctx.clock.setFixedTime(new Date());
  const p: Page = await ctx.newPage(), errors: string[] = [];
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  p.on("pageerror", (e) => errors.push(String(e)));
  let heldBack = 0;
  p.on("response", (r) => { if (r.url().endsWith("/v1/finder") && r.ok()) void r.json().then((j: { reading?: { unread?: number } }) => { heldBack = j.reading?.unread ?? 0; }, () => undefined); });
  const shot = async (name: string, fullPage = false) => { await p.waitForTimeout(150); if (shots) await p.screenshot({ path: join(shots, `${name}-${w}-${scheme}-${lang}.png`), fullPage }); };
  const narrow = async (what: string) => { const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(over <= 0, `${at}: ${what} is no wider than the screen (${over})`); };
  await p.goto(`${ORIGIN}/`);
  await p.evaluate(([s, l]) => { sessionStorage.setItem("purser.cloud.session", s!); localStorage.setItem("purser.cloud.language", l!); }, [JSON.stringify({ token: key, exp: Date.now() + 9e6, slug: "lab-firm" }), lang]);
  await p.goto(`${ORIGIN}/#/overview`); await p.reload();
  await p.waitForSelector("#td-finder:not([hidden])", { timeout: 30_000 });
  const line = p.locator("#td-finder"), said = (await line.innerText()).replace(/\s+/g, " ");
  ok(/€/.test(said) && await line.locator(".card, .btn").count() === 0, `${at}: Home has one line: ${said}`);
  await line.scrollIntoViewIfNeeded(); await narrow("Home"); await shot("home");
  await line.click();
  await p.waitForSelector(".fi-now");
  const text = () => p.locator(".fi").evaluate((e) => e.textContent ?? "");
  await narrow("the page"); await shot("page");
  const more = await p.locator("#fi-rest li").count(), h1 = await p.locator("h1").first().innerText();
  ok(await p.locator(".fi-now").count() === 1 && more > 0 && !(await p.locator("#fi-rest li").first().isVisible()), `${at}: one finding open, ${more} behind a closed line, under "${h1}"`);
  ok(/Not shown: \d|Niet getoond: \d/.test(await text()) === (heldBack > 0), `${at}: says that ${heldBack} are held back`);
  ok(!/undefined|NaN|\{\w+\}|null/.test(await text()), `${at}: no empty words`);
  for (const d of await p.locator(".fi > .td-folds > details > summary").all()) await d.click();
  await narrow("every line open"); await shot("whole", true);
  const low = await p.evaluate(() => [...document.querySelectorAll(".fi button, .fi summary, .fi a.btn")].filter((e) => (e as HTMLElement).offsetParent && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent));
  ok(low.length === 0, `${at}: every control is at least 44 px high (${low.slice(0, 3).join(", ")})`);
  const tiny = await p.evaluate(() => [...document.querySelectorAll(".fi *")].filter((e) => e.childNodes.length && [...e.childNodes].some((x) => x.nodeType === 3 && x.textContent!.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.5).length);
  ok(tiny === 0, `${at}: no words under 16 px`);
  // Another one from the list, one a mail can be written about.
  const euro = p.locator("#fi-rest .fi-pick", { hasText: "€" }).first(), its = (await euro.innerText()).trim();
  await euro.click();
  const now = p.locator(".fi-now");
  ok((await now.locator(".fi-s").innerText()).trim() === its && await now.locator(".fi-s").evaluate((e) => e === document.activeElement), `${at}: the one chosen is on the sheet, with the focus`);
  await now.locator(".fi-links summary").first().click();
  ok(await now.locator(".fi-ev a[href^='#/invoices/']").count() > 0, `${at}: the invoices are one click away`);
  await now.locator(".fi-links summary").nth(1).click();
  const href = await now.locator("a[href^='mailto:']").getAttribute("href");
  ok(href?.startsWith("mailto:?subject=") && !/IBAN|undefined|\?no/.test(decodeURIComponent(href)), `${at}: the mail has no address: ${decodeURIComponent(href ?? "").slice(0, 160).replace(/\n/g, " ")}`);
  await narrow("an open mail"); await shot("open", true);
  if (answers) {
    const id = await now.getAttribute("data-f"), left = () => p.locator("#fi-rest li").count(), is = (x: string | null) => p.waitForFunction((y) => document.querySelector<HTMLElement>(".fi-now")?.dataset.f === y, x), not = (x: string | null) => p.waitForFunction((y) => document.querySelector<HTMLElement>(".fi-now")?.dataset.f !== y, x);
    await now.locator(".fi-do button").nth(1).click(); await not(id);
    ok(await left() === more - 1, `${at}: "not this one" brings the next one`);
    await p.locator(".fi-said button").click(); await is(id);
    ok(await left() === more, `${at}: taken back, it is there again`);
    await now.locator(".fi-do button").first().click(); await not(id);
    ok(/Confirmed by you: |Door jou bevestigd: /.test(await p.locator(".lede").innerText()), `${at}: ${await p.locator(".lede").innerText()}`);
    await shot("answered");
    await p.reload(); await p.waitForSelector("#fi-answered");
    ok(/^(Beantwoord|Answered) \(1\)/.test(await p.locator("#fi-answered > summary").innerText()), `${at}: after a reload it is under the answered ones`);
    while (await now.count()) { const x = await now.getAttribute("data-f"); await now.locator(".fi-do button").first().click(); await not(x); }
    ok(/everything/.test(await p.locator("h1").first().innerText()), `${at}: ${await p.locator("h1").first().innerText()}`); await shot("empty");
  }
  await p.goto(`${ORIGIN}/#/overview`); await p.waitForSelector(".td-page .td-h, .td-h"); await p.waitForTimeout(1500);
  ok(await p.locator("#td-finder").count() === 0, `${at}: seen, so Home says nothing of it`);
  await p.evaluate(() => (document.querySelector("#kbtn") as HTMLElement | null)?.click()); await p.locator("#kdlg input").fill(nl ? "vinder" : "finder");
  await p.locator("#kdlg [role=option]").first().click(); await p.waitForURL(/#\/finder/);
  ok(true, `${at}: the search still opens it`);
  ok(errors.length === 0, `${at}: no page or CSP errors ${errors.slice(0, 2).join(" | ")}`);
  await ctx.close();
}
try { await Promise.all(SIZES.slice(1).map((s) => walk(s, false))); await walk(SIZES[0], true); } finally { await browser.close(); server.close(); c.close(); }
console.log(failed ? `finder check: ${failed} failed` : "finder check: all passed");
process.exit(failed ? 1 : 0);
