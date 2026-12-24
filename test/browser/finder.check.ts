// The Finder's card on Home and its page (#/finder, cloud/src/consoleFinder.ts) in Chromium against the real routes: a
// made-up firm's invoices go in through the real inbox, the card says the sum in one sentence, each finding shows its
// invoices one click away, "Right" and "Not this one" are kept and can be taken back, and the mail is a text without an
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
  const card = p.locator("#td-finder"), said = (await card.innerText()).replace(/\s+/g, " ");
  ok(await card.locator(".row-s").count() === 1, `${at}: Home has one card, one row: ${said}`);
  await card.scrollIntoViewIfNeeded(); await narrow("Home"); await shot("home");
  await card.locator("a.btn").click();
  await p.waitForSelector(".fi-row");
  await narrow("the page"); await shot("page"); await shot("whole", true);
  const rows = await p.locator(".fi-row").count(), h1 = await p.locator("h1").first().innerText();
  ok(rows > 0, `${at}: ${rows} findings under "${h1}"`);
  ok(/Not shown: \d|Niet getoond: \d/.test(await p.locator(".fi").innerText()) === (heldBack > 0), `${at}: says that ${heldBack} are held back`);
  ok(!/undefined|NaN|\{\w+\}|null/.test(await p.locator(".fi").innerText()), `${at}: no empty words`);
  const low = await p.evaluate(() => [...document.querySelectorAll(".fi button, .fi summary, .fi a.btn")].filter((e) => (e as HTMLElement).offsetParent && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent));
  ok(low.length === 0, `${at}: every control is at least 44 px high (${low.slice(0, 3).join(", ")})`);
  const tiny = await p.evaluate(() => [...document.querySelectorAll(".fi *")].filter((e) => e.childNodes.length && [...e.childNodes].some((x) => x.nodeType === 3 && x.textContent!.trim()) && parseFloat(getComputedStyle(e).fontSize) < 14).length);
  ok(tiny === 0, `${at}: no words under 14 px`);
  const first = p.locator(".fi-row").first();
  await first.locator("summary").first().click();
  ok(await first.locator(".fi-ev a[href^='#/invoices/']").count() > 0, `${at}: the invoices are one click away`);
  const mail = p.locator(".fi-row", { has: p.locator("textarea") }).first();
  await mail.locator("summary").nth(1).click();
  const href = await mail.locator("a[href^='mailto:']").getAttribute("href");
  ok(href?.startsWith("mailto:?subject=") && !/IBAN|undefined|\?no/.test(decodeURIComponent(href)), `${at}: the mail has no address: ${decodeURIComponent(href ?? "").slice(0, 160).replace(/\n/g, " ")}`);
  await mail.scrollIntoViewIfNeeded(); await narrow("an open mail"); await shot("open");
  if (answers) {
    const id = await first.getAttribute("data-f"), mine = p.locator(`[data-f="${id}"]`), before = await p.locator(".fi-row:not(.fi-done)").count();
    await mine.locator(".fi-do button").nth(1).click();
    await p.waitForSelector(`.fi-done[data-f="${id}"]`);
    ok(await p.locator(".fi-row:not(.fi-done)").count() === before - 1, `${at}: "not this one" takes it off the list`);
    ok(await mine.locator("button").evaluate((e) => e === document.activeElement), `${at}: focus is on the way back`);
    await mine.locator("button").click();
    await p.waitForFunction((n) => document.querySelectorAll(".fi-row:not(.fi-done)").length === n, before);
    ok(true, `${at}: taken back, it is there again`);
    const money = p.locator(".fi-row:not(.fi-done)", { has: p.locator(".fi-s", { hasText: "€" }) }).first();
    await money.locator(".fi-do button").first().click();
    await p.waitForSelector(".fi-g .fi-done");
    ok(/confirmed by you|jou bevestigd/.test(await p.locator(".fi-sum").innerText()), `${at}: ${await p.locator(".fi-sum").innerText()}`);
    await shot("answered", true);
    await p.reload(); await p.waitForSelector(".fi-more");
    ok((await p.locator(".fi > .fi-more > summary").innerText()).startsWith(nl ? "Beantwoord" : "Answered"), `${at}: after a reload it is under the answered ones`);
  }
  ok(errors.length === 0, `${at}: no page or CSP errors ${errors.slice(0, 2).join(" | ")}`);
  await ctx.close();
}
try { await Promise.all(SIZES.slice(1).map((s) => walk(s, false))); await walk(SIZES[0], true); } finally { await browser.close(); server.close(); c.close(); }
console.log(failed ? `finder check: ${failed} failed` : "finder check: all passed");
process.exit(failed ? 1 : 0);
