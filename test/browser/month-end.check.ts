// The month-end clerk's page (#/month-end, cloud/src/consoleMonthEnd.ts), the team (#/agents) and Home's two lines in Chromium against the real
// routes and engine, on the third bank day of January with a made-up December (test/support/monthEndWorld.ts). A press books and is said; a
// supplier's bill is ticked before it; an answer is taken back; the package comes down. Laptop, phone and 320 px, light and dark, Dutch and
// English, with the keyboard alone once; nothing wider than its screen, no control under 44 px, no words under 16 px.
// Run: npx tsx test/browser/month-end.check.ts [screenshot dir]
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { noteEngineCompany, runAutopilot } from "../../cloud/src/edge/autopilot.js";
import type { DB } from "../../src/db/open.js";
import { postEntry, reverseEntry } from "../../src/ledger/core.js";
import { testCloud } from "../support/cloud.js";
import { filer, plant, teamAtWork } from "../support/monthEndWorld.js";

const shots = process.argv[2] ?? ""; if (shots) mkdirSync(shots, { recursive: true });
let failed = 0; const ok = (c: unknown, what: string) => { if (c) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
// The engine reads the machine's clock, so that one stands still too: Wednesday 6 January 2027, half past nine in Amsterdam.
const RealDate = Date, now = RealDate.parse("2027-01-06T08:30:00Z");
class Then extends RealDate { constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(now); } static override now() { return now; } }
globalThis.Date = Then as DateConstructor;
const ledgers = new Map<string, DB>(), c = testCloud({ engine: true, onLedger: (t, db) => { ledgers.set(t, db); } }); c.clock.now = new Date(now);
const A = await c.tenant("noordkade"); await c.env.sql.run("UPDATE tenants SET name = 'Noordkade Buitensport' WHERE id = ?", [A.id]); await c.env.sql.run("UPDATE users SET display_name = 'Sanne Vos' WHERE tenant_id = ?", [A.id]);
await c.env.engine!(A.id).status(); const db = ledgers.get(A.id)!, f = filer(db);
await plant(db, f); teamAtWork(db, f);
for (let i = 1; i <= 9; i++) await f.file({ no: `N-${i}`, vendor: ["Groenhof Kantoor B.V.", "Polder Hosting B.V.", "Bakkerij de Ochtend"][i % 3]!, net: 4_000 + i * 731, vat: Math.round((4_000 + i * 731) * 0.21), issued: "2027-01-05", due: "2027-02-04", received: "2027-01-06", vat_id: "NL123456782B01", ...(i > 7 ? { status: "needs_review" } : {}) });
db.prepare("UPDATE ap_invoices SET received_at = '2027-01-06T02:10:00.000Z' WHERE invoice_no LIKE 'N-%'").run();
await c.env.engine!(A.id).sync(); await noteEngineCompany(c.env.sql, A.id, new Date(now)); await runAutopilot(c.env.sql, c.env.engine!, { now: new Date("2027-01-06T03:17:00Z") });

const port = 8800 + Math.floor(Math.random() * 180), origin = `http://localhost:${port}`, env = { ...c.env, origin, rpId: "localhost" };
const server = createServer((req, res) => void (async () => {
  const chunks: Buffer[] = []; for await (const x of req) chunks.push(x as Buffer);
  const r = await handle(new Request(`${origin}${req.url}`, { method: req.method!, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
})());
await new Promise<void>((r) => { server.listen(port, "127.0.0.1", () => { r(); }); });
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
interface Look { w: number; h: number; scheme: "light" | "dark"; lang: "nl" | "en" }
const at = (l: Look) => `${l.w}-${l.scheme}-${l.lang}`;
async function open(l: Look) {
  const small = l.w < 600, ctx = await browser.newContext({ viewport: { width: l.w, height: l.h }, colorScheme: l.scheme, isMobile: small, hasTouch: small, reducedMotion: "reduce", deviceScaleFactor: shots && small ? 2 : 1, timezoneId: "Europe/Amsterdam", acceptDownloads: true });
  await ctx.clock.setFixedTime(new RealDate(now));
  const p = await ctx.newPage(), errors: string[] = [];
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); }); p.on("pageerror", (e) => errors.push(String(e)));
  await p.goto(`${origin}/`);
  await p.evaluate(([s, lang]) => { sessionStorage.setItem("purser.cloud.session", s!); localStorage.setItem("purser.cloud.language", lang!); localStorage.setItem("purser.cloud.ai", "1"); }, [JSON.stringify({ token: A.session, exp: now + 9e6, slug: "noordkade" }), l.lang] as const);
  return { p, ctx, errors };
}
const shot = async (p: Page, name: string, full = false) => { if (!shots) return; await p.waitForTimeout(200); await p.screenshot({ path: join(shots, `${name}.png`), fullPage: full }); };
const good = async (p: Page, root: string, what: string) => {
  const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(over <= 0, `${what}: no wider than the screen (${over})`);
  const low = await p.evaluate((r) => [...document.querySelectorAll<HTMLElement>(`${r} button, ${r} summary, ${r} .me-way, ${r} .me-step, ${r} .me-c, ${r} .rg-mo2 a`)].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 43.5).map((e) => `${e.className}:${e.textContent?.slice(0, 20)}`), root); ok(!low.length, `${what}: every control is 44 px (${low.slice(0, 3).join(" | ")})`);
  const tiny = await p.evaluate((r) => [...document.querySelectorAll(`${r} *`)].filter((e) => [...e.childNodes].some((x) => x.nodeType === 3 && x.textContent!.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.9).map((e) => `${e.className || e.tagName}:${e.textContent?.slice(0, 20)}`), root); ok(!tiny.length, `${what}: no words under 16 px (${tiny.slice(0, 3).join(" | ")})`);
  const words = await p.locator(root).evaluate((e) => e.textContent ?? ""); ok(!/undefined|NaN|\{\w+\}|null|[—–]/.test(words), `${what}: no empty words (${/.{12}(undefined|NaN|\{\w+\}|null|[—–]).{12}/.exec(words)?.[0] ?? ""})`);
};
const go = async (p: Page, path: string, wait: string) => { await p.goto(`${origin}/#${path}`); await p.reload(); await p.waitForSelector(wait, { timeout: 30_000 }); await p.evaluate(() => document.fonts.ready); };
const B: Look = { w: 1440, h: 900, scheme: "light", lang: "nl" };
try {
  for (const l of [B, { ...B, scheme: "dark" }, { ...B, lang: "en" }, { w: 390, h: 844, scheme: "light", lang: "nl" }, { w: 390, h: 844, scheme: "dark", lang: "en" }, { w: 320, h: 640, scheme: "light", lang: "nl" }] as Look[]) {
    const { p, ctx, errors } = await open(l), nl = l.lang === "nl";
    await go(p, "/overview", "#td-month"); ok((await p.locator("#td-night").innerText()).trim() === (nl ? "Vannacht: 9 gelezen, 7 klaar, 2 voor je uitgezocht." : "Last night: 9 read, 7 ready, 2 worked out for you."), `${at(l)} Home: ${await p.locator("#td-night").innerText()} / ${await p.locator("#td-month").innerText()}`);
    if (l.w !== 320) { await p.locator("#td-night").scrollIntoViewIfNeeded(); await shot(p, `home-${at(l)}`); }
    await go(p, "/month-end", ".me-line"); await good(p, ".me", `month end ${at(l)}`);
    ok(await p.locator(".me h1").innerText() === (nl ? "Voor je december afsluit" : "Before you close December"), `${at(l)}: ${await p.locator(".me h1").innerText()}`);
    ok(await p.locator(".me-main > .me-list > .me-line").count() === 5, `${at(l)}: five lines, the rest behind one`);
    await shot(p, `month-${at(l)}`); await shot(p, `month-whole-${at(l)}`, true);
    await p.locator(".me-rest > summary").click(); await p.locator(".me-fold:not(.me-rest) > summary").first().click(); await good(p, ".me", `all of it ${at(l)}`); if (l.w !== 320) await shot(p, `month-all-${at(l)}`, true);
    await go(p, "/agents", ".rg-team"); await good(p, ".rg-page", `team ${at(l)}`); ok(await p.locator(".rg-mate").count() === 4, `${at(l)}: four work here, in ${await p.locator(".rg-mate h2").first().evaluate((e) => getComputedStyle(e).fontSize)}`); await shot(p, `team-${at(l)}`, true);
    ok(!errors.length, `${at(l)}: no page or CSP errors ${errors.slice(0, 2).join(" | ")}`); await ctx.close();
  }
  const { p, ctx, errors } = await open(B); await go(p, "/month-end", ".me-line");
  // The first line with the keyboard alone: what it books, and the press.
  const first = p.locator(".me-line").first(); await first.locator(".me-go").focus(); await p.keyboard.press("Enter"); await p.waitForFunction(() => document.querySelector(".me-said")?.textContent?.startsWith("Geboekt."));
  ok(await p.evaluate(() => document.activeElement?.tagName) === "H2", "after the press the focus is on the next line"); await shot(p, "pressed");
  const s = p.locator('[data-line="supplier"]'); ok(await s.locator(".me-go").isDisabled(), "a supplier's bill is ticked before it can be booked");
  await s.locator("input").first().check(); ok(/Boek er 1 als schuld/.test(await s.locator(".me-go").innerText()), "one tick: the button says one"); await shot(p, "ticked"); await s.locator(".me-go").click(); await p.waitForFunction(() => /Beantwoord \(2\)/.test(document.querySelector(".me-main")?.textContent ?? ""));
  await p.locator(".me-main > .me-fold > summary", { hasText: "Beantwoord" }).click(); ok(await p.locator(".me-was").count() === 2 && /Sanne Vos/.test(await p.locator(".me-was").first().innerText()), "answered: both, with who"); await good(p, ".me", "answered"); await shot(p, "answered", true);
  // After the press: another bill comes in, so the line is open again with the booked one still ticked; the tick away, all of it is taken back.
  await f.file({ no: "NB-9", vendor: "Nog een Buur", net: 20_000, vat: 4_200, issued: "2026-12-20", due: "2027-01-19", vat_id: "NL123456782B01", status: "needs_vendor" }); await c.env.engine!(A.id).sync();
  await go(p, "/month-end", ".me-line"); ok(/Als schuld geboekt: 1/.test(await s.locator(".me-l").first().innerText()) && await s.locator("input:checked").count() === 1 && /Boek er 1 als schuld/.test(await s.locator(".me-go").innerText()), `a new bill: ${await s.locator("h2").innerText()} / ${await s.locator(".me-l").first().innerText()}`);
  ok(await p.locator(".me-goes").count() === 1 && /facturenbestand/.test(await p.locator(".me-paper .me-goes").innerText()) && /januari/.test(await p.locator(".me-year").innerText()), "on the paper, once: where it goes, and what the ticks do not cover"); await good(p, ".me", "a new bill"); await shot(p, "after-new-bill"); await shot(p, "after-new-bill-whole", true);
  await s.locator("input:checked").uncheck(); ok(/Draai alles terug/.test(await s.locator(".me-go").innerText()) && await s.locator(".me-go").isEnabled(), "no tick left: the button takes all of it back"); await s.locator(".me-go").click(); await p.waitForFunction(() => document.querySelector(".me-said")?.textContent?.startsWith("Zo gelaten."));
  await p.locator(".me-main > .me-fold > summary", { hasText: "Beantwoord" }).click();
  // The bill whose VAT was paid back is paid in January: the line says what came back, and stays.
  const kw = f.id("KW-311"); db.prepare("UPDATE ap_invoices SET status = 'paid', paid_at = '2027-01-05T10:00:00Z' WHERE id = ?").run(kw); await c.env.engine!(A.id).sync(); await go(p, "/month-end", ".me-line"); await p.locator(".me-main > .me-fold > summary", { hasText: "Beantwoord" }).click();
  ok(/Betaald op 5\sjanuari\s2027: vanaf dan mag je .*210,00 weer aftrekken/.test(await p.locator(".me-past").innerText()), `paid since: ${(await p.locator(".me-past").innerText()).split("\n").slice(0, 3).join(" / ")}`); await good(p, ".me", "paid since"); await shot(p, "after-paid", true);
  db.prepare("UPDATE ap_invoices SET status = 'ready', paid_at = NULL WHERE id = ?").run(kw); await c.env.engine!(A.id).sync(); await go(p, "/month-end", ".me-line"); await p.locator(".me-main > .me-fold > summary", { hasText: "Beantwoord" }).click();
  await p.locator(".me-was .me-take").first().click(); await p.waitForFunction(() => document.querySelector(".me-said")?.textContent?.startsWith("Teruggedraaid.")); ok(/Beantwoord \(1\)/.test(await p.locator(".me-main").innerText()), "taken back: open again");
  const [down] = await Promise.all([p.waitForEvent("download"), p.locator(".me-get").click()]); ok(/2026-12\.zip$/.test(down.suggestedFilename()), `the package: ${down.suggestedFilename()}`);
  // What an earlier Purser counted twice, a date that was corrected, a credit note that could be for two bills, and a row that cannot be read.
  const nl = "NL123456782B01", dbl = await f.file({ no: "DB-1", vendor: "Dubbel Hout B.V.", net: 50_000, vat: 10_500, issued: "2026-12-11", vat_id: nl }), dt = await f.file({ no: "DT-1", vendor: "Datumfabriek B.V.", net: 30_000, vat: 6_300, issued: "2026-12-12", vat_id: nl }); await f.file({ no: "KW-31-1", vendor: "Kwartier Bouw B.V.", net: 10_000, vat: 2_100, issued: "2026-12-02", due: "2027-01-31", vat_id: nl });
  const cn = await f.file({ no: "CN-31", vendor: "Kwartier Bouw B.V.", net: 1_000, vat: 210, issued: "2026-12-20", kind: "credit_note", credits: "KW311", vat_id: nl, status: "needs_review" }); db.prepare("UPDATE ap_invoices SET credit_accepted_at = '2026-12-21T00:00:00Z' WHERE id = ?").run(cn); await c.env.engine!(A.id).sync();
  const e = db.prepare("SELECT entry_id AS id, doc_ref FROM ledger_entries WHERE source_key = ?").get(`ap-accrual|${dbl}`) as { id: number; doc_ref: string }, line = { currency: "EUR", party: "Dubbel Hout B.V." }; db.prepare("UPDATE ap_invoices SET subtotal = '400.00', tax = '84.00', total = '484.00' WHERE id = ?").run(dbl); reverseEntry(db, e.id, "its source changed", "purser-feed", new Date(now));
  postEntry(db, { date: "2026-12-11", description: "Dubbel Hout B.V. invoice DB-1 (received)", created_by: "purser-feed", source_key: `ap-accrual|${dbl}@v2`, doc_ref: e.doc_ref, lines: [{ ...line, account: "6900", debit: 40_000, vat_code: "P21", vat_cents: 8_400 }, { ...line, account: "1510", debit: 8_400 }, { ...line, account: "2100", credit: 48_400, doc_ref: e.doc_ref }] }, new Date(now));
  db.prepare("UPDATE ap_invoices SET issue_date = '2026-09-12' WHERE id = ?").run(dt); db.prepare("INSERT INTO month_end_answers (id, month, kind, invoice_id, answer, about, booking_json, by_person, at) VALUES ('no_bill|2026-12|lost', '2026-12', 'no_bill', NULL, 'book', 'x', '{', 'u', '2027-01-05T00:00:00Z')").run(); await c.env.engine!(A.id).sync();
  await go(p, "/month-end", ".me-line"); await p.locator(".me-rest > summary").click().catch(() => undefined); const all = await p.locator(".me-main").innerText();
  for (const [want, what] of [[/DB-1 telt dubbel in december\s2026: €\s500,00/, "counted twice"], [/DT-1 ging van december\s2026 naar september\s2026/, "another date"], [/Creditnota CN-31 van Kwartier Bouw B.V. kan bij 2 facturen horen/, "a credit note for two bills"], [/niet meer te lezen/, "a row that cannot be read"]] as const) ok(want.test(all), `said: ${what}`);
  ok(!/Kwartier Bouw B.V. stuurde twee keer |stuurde twee keer €\s121,00/.test(all), "KW-31-1 and KW-311 are not said to be alike"); ok(/Is de aangifte verstuurd/.test(await p.locator(".me-sent").innerText()), "on the paper: close the months once the return is sent"); await good(p, ".me", "what was wrong before"); await shot(p, "moved-whole", true);
  await p.locator('[data-line="moved"]', { hasText: "DB-1" }).locator(".me-go").click(); await p.waitForFunction(() => document.querySelector(".me-said")?.textContent?.startsWith("Geboekt.")); const dec = () => (db.prepare("SELECT SUM(debit_cents - credit_cents) AS n FROM ledger_lines l JOIN ledger_entries e USING (entry_id) WHERE l.account = '6900' AND l.party = 'Dubbel Hout B.V.' AND e.posting_date LIKE '2026-12-%'").get() as { n: number }).n; ok(dec() === 40_000, `one press: December has it once (${dec()})`);
  await p.locator('[data-line="unread"] .me-no').click(); await p.waitForFunction(() => document.querySelector(".me-said")?.textContent?.startsWith("Teruggedraaid.")); ok(await p.locator('[data-line="unread"]').count() === 0, "the row that cannot be read is taken back"); await shot(p, "moved-after", true);
  { const q = await open({ w: 320, h: 640, scheme: "dark", lang: "en" }); await go(q.p, "/month-end", ".me-line"); await q.p.locator(".me-rest > summary").click().catch(() => undefined); await good(q.p, ".me", "moved 320 dark en"); await shot(q.p, "moved-320-dark-en", true); await q.ctx.close(); }
  await go(p, "/month-end?m=2026-10", ".me h1"); await shot(p, "october"); await good(p, ".me", "another month");
  await go(p, "/books", ".bs-wait"); ok(/4 facturen wachten op hun leverancier/.test(await p.locator(".bs-wait").innerText()), `the books: ${await p.locator(".bs-wait").innerText()}`); await shot(p, "books");
  ok(!errors.length, `no page or CSP errors ${errors.slice(0, 2).join(" | ")}`); await ctx.close();
} finally { await browser.close(); server.close(); c.close(); }
console.log(failed ? `${failed} failed` : "all well"); process.exitCode = failed ? 1 : 0;
