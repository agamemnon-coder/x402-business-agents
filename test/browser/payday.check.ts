// The payment day's page (#/payday, cloud/src/consolePayday.ts) in Chromium against the real routes and engine: Home's line
// leads there and is gone once it was opened; the ticks change the sentence and the button; one press files the batch the engine
// makes and leaves out what it refuses, with its reason; the link is the batch's own page; and after one signature all are paid.
// The day is set and read again, and without a target the page says that nobody hears it. Laptop and phone, light and dark,
// Dutch and English, with the keyboard alone once; nothing wider than its screen and no control under 44 px. Made-up suppliers,
// the stand-in bank, test money; nothing reaches the network. The messages in the last picture are the ones that were sent.
// Run: npx tsx test/browser/payday.check.ts [screenshot dir]
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { paydayClock } from "../../cloud/src/payday.js";
import { paydayWorld, type PaydayWorld } from "../support/paydayWorld.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

// The day of these pictures: a Friday, at five past nine. The engine reads the machine's clock, so that one moves too.
const RealDate = Date; let now = RealDate.parse("2026-11-13T07:30:00Z");
class Then extends RealDate { constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(now); } static override now() { return now; } }
globalThis.Date = Then as DateConstructor;
const digits = (rest: string) => String(98n - (BigInt([...`${rest}NL00`].map((c) => parseInt(c, 36)).join("")) % 97n)).padStart(2, "0"), test = (n: number) => { const r = `TEST${String(1000000000 + n * 7331).slice(-10)}`; return `NL${digits(r)}${r}`; };
const FIRMS = ["Noordzee Kabels B.V.", "Bakkerij De Halm", "Zeeland Verpakkingen B.V.", "Atelier Morel", "Koffiebranderij Oost", "Stadsdrukkerij Delft", "Van Rijn Koeltechniek", "Groenhof Schoonmaak"] as const;
const NTFY = "https://ntfy.sh/purser-payday-check-topic";

async function world(o: { heard: boolean }): Promise<PaydayWorld> {
  const w = await paydayWorld("noordkade", { now: "2026-11-13T07:30:00Z", clock: (d) => { now = d.getTime(); } });
  await w.c.env.sql.run("UPDATE tenants SET name = 'Noordkade Buitensport' WHERE id = ?", [w.A.id]);
  if (o.heard) await w.target("ntfy", NTFY);
  const known = new Set<number>();
  const bill = async (i: number, no: string, amount: string, due: string) => { let b = await w.bill({ no, amount, due, vendor: FIRMS[i]!, iban: test(i + 1), bic: "ABNANL2A" }); if (!known.has(i)) { known.add(i); await w.supplier(b.id); b = (await w.c.env.engine!(w.A.id).invoice(b.id)) as unknown as typeof b; } if (b.status !== "ready") console.log(`      ${b.id} ${FIRMS[i]} is ${b.status}: ${b.findings.map((f) => f.code).join(", ")}`); return b; };
  await bill(0, "NK-20418", "286.20", "2026-11-15"); await bill(1, "2026-0933", "128.45", "2026-11-13"); await bill(2, "ZV-4471", "312.40", "2026-11-16"); await bill(3, "AM-317", "195.00", "2026-11-17");
  await bill(4, "KO-8812", "96.80", "2026-11-18"); await bill(5, "SD-1190", "154.75", "2026-11-19"); await bill(6, "VRK-552", "119.35", "2026-11-19"); await bill(7, "GH-2026-77", "2480.00", "2026-11-19");
  w.later(2); await bill(3, "AM-298", "84.70", "2026-11-09"); await bill(1, "2026-0951", "141.20", "");
  await bill(2, "ZV-4519", "530.00", "2026-12-02"); await bill(0, "NK-20533", "1210.00", "2026-12-13"); await bill(5, "SD-1204", "77.60", "2026-11-24");
  await w.bill({ no: "KO-8901", amount: "402.10", due: "2026-11-17", vendor: FIRMS[4], iban: test(99), bic: "ABNANL2A" }); await w.bill({ no: "TB-14", amount: "310.00", due: "2026-11-20", vendor: "Timmerbedrijf Bos", iban: test(77), bic: "ABNANL2A" });
  return w;
}

async function serve(w: PaydayWorld) {
  const port = 8800 + Math.floor(Math.random() * 180), origin = `http://localhost:${port}`; const env = { ...w.c.env, origin, rpId: "localhost" };
  const server = createServer((req, res) => void (async () => {
    const chunks: Buffer[] = []; for await (const x of req) chunks.push(x as Buffer);
    const r = await handle(new Request(`${origin}${req.url}`, { method: req.method!, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), env);
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
  })());
  await new Promise<void>((r) => { server.listen(port, "127.0.0.1", () => { r(); }); });
  return { origin, close: () => { server.close(); w.c.close(); } };
}

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
interface Look { w: number; h: number; scheme: "light" | "dark"; lang: "nl" | "en" }
const at = (l: Look) => `${l.w}-${l.scheme}-${l.lang}`;
async function open(origin: string, session: string, l: Look) {
  const small = l.w < 600, ctx = await browser.newContext({ viewport: { width: l.w, height: l.h }, colorScheme: l.scheme, isMobile: small, hasTouch: small, reducedMotion: "reduce", deviceScaleFactor: shots ? 2 : 1, timezoneId: "Europe/Amsterdam" });
  await ctx.clock.setFixedTime(new RealDate(now));
  const p = await ctx.newPage(), errors: string[] = [];
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); }); p.on("pageerror", (e) => errors.push(String(e)));
  await p.goto(`${origin}/`);
  await p.evaluate(([s, lang]) => { sessionStorage.setItem("purser.cloud.session", s!); localStorage.setItem("purser.cloud.language", lang!); localStorage.setItem("purser.cloud.ai", "1"); }, [JSON.stringify({ token: session, exp: now + 9e6, slug: "noordkade" }), l.lang]);
  return { p, ctx, errors };
}
const shot = async (p: Page, name: string, o: { full?: boolean; of?: string } = {}) => { if (!shots) return; await p.waitForTimeout(150); const path = join(shots, `${name}.png`); if (o.of) await p.locator(o.of).first().screenshot({ path }); else await p.screenshot({ path, fullPage: !!o.full }); };
const good = async (p: Page, what: string) => {
  const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(over <= 0, `${what}: no wider than the screen (${over})`);
  const low = await p.evaluate(() => [...document.querySelectorAll<HTMLElement>(".pday button, .pday select, .pday .btn, .pday-c, .pday-days label, .pday-b, .pday-q")].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 43.5).map((e) => e.className || e.textContent)); ok(!low.length, `${what}: every control is at least 44 px (${low.slice(0, 3).join(", ")})`);
  const tiny = await p.evaluate(() => [...document.querySelectorAll(".pday *")].filter((e) => [...e.childNodes].some((x) => x.nodeType === 3 && x.textContent!.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.5).length); ok(!tiny, `${what}: no words under 16 px (${tiny})`);
  const words = await p.locator(".pday").evaluate((e) => e.textContent ?? ""); ok(!/undefined|NaN|\{\w+\}|null|—/.test(words), `${what}: no empty words`);
};
const page = async (p: Page, origin: string) => { await p.goto(`${origin}/#/payday`); await p.reload(); await p.waitForSelector(".pday h1"); await p.evaluate(() => document.fonts.ready); };
const h1 = (p: Page) => p.locator(".pday h1").innerText().then((s) => s.replace(/\s+/g, " "));

try {
  // Without anybody who hears it, and without a day: what it looks like the first time.
  const w = await world({ heard: false }), s = await serve(w), B: Look = { w: 1280, h: 860, scheme: "light", lang: "nl" };
  {
    const { p, ctx, errors } = await open(s.origin, w.A.session, B); await page(p, s.origin);
    ok(/^Wat er nu betaald kan worden/.test(await p.locator(".pday-k").innerText()), "without a day it is headed as what can be paid now");
    ok(await p.locator(".pday-deaf").count() === 1 && /connections\?at=alerts/.test(await p.locator(".pday-deaf a").getAttribute("href") ?? ""), "nobody hears it: said, with the way to add a channel");
    // With the keyboard alone: from the page's first control to Friday, the hour, and Save.
    await p.locator(".pday .pday-q").first().focus(); await p.keyboard.press("Enter"); await p.waitForTimeout(100);
    await p.keyboard.press("ArrowLeft"); await p.keyboard.press("ArrowLeft"); await p.keyboard.press("ArrowRight");
    ok(await p.evaluate(() => (document.activeElement as HTMLInputElement).value) === "5", "the arrows choose the Friday");
    await shot(p, `setting-nobody-${at(B)}`, { of: ".pday-set" });
    for (let i = 0; i < 6 && !(await p.evaluate(() => document.activeElement?.classList.contains("pday-save"))); i++) await p.keyboard.press("Tab");
    await p.keyboard.press("Enter"); await p.waitForFunction(() => document.querySelector(".pday-ok")?.textContent === "Bewaard.");
    ok(/vrijdag om 09:00/.test(await p.locator(".pday-how .pday-l").first().innerText()), "saved with the keyboard alone, and said back in a sentence");
    ok(!errors.length, `no page or CSP errors ${errors.slice(0, 2).join(" | ")}`); await ctx.close();
  }
  await w.target("ntfy", NTFY); w.later(35); await w.signIn(); w.out.length = 0;
  const clock = () => paydayClock({ sql: w.c.env.sql, origin: "https://purser.example", outbound: w.c.env.outbound, alerts: undefined, engine: w.c.env.engine }, w.c.clock.now);
  await w.c.env.sql.run("UPDATE payday_settings SET set_at = '2026-11-09T08:00:00.000Z'", []); await clock();
  const said: { h: string; text: string }[] = [], take = (h: string) => { const m = w.out.filter((x) => x.url === NTFY).map((x) => ({ ...x })); if (m.length !== 1) { failed++; console.log(`FAIL  ${h}: ${m.length} messages`); } said.push({ h: m[0]?.title ?? h, text: m[0]?.body ?? "" }); ok(/^\[TESTGELD\] Purser: /.test(m[0]?.title ?? ""), `${h}: ${m[0]?.title}`); w.out.length = 0; };
  take("Betaaldag");
  for (const l of [B, { w: 390, h: 664, scheme: "light", lang: "nl" }, { w: 1280, h: 860, scheme: "dark", lang: "nl" }, { w: 390, h: 664, scheme: "dark", lang: "nl" }, { w: 1280, h: 860, scheme: "light", lang: "en" }, { w: 320, h: 640, scheme: "light", lang: "en" }, { w: 1920, h: 1000, scheme: "light", lang: "nl" }] as Look[]) {
    const { p, ctx, errors } = await open(s.origin, w.A.session, l), nl = l.lang === "nl";
    if (l === B) {
      await p.goto(`${s.origin}/#/overview`); await p.reload(); await p.waitForSelector("#td-payday", { timeout: 20_000 });
      ok(/^10 facturen voor betaaldag/.test(await p.locator("#td-payday").innerText()), `Home: ${await p.locator("#td-payday").innerText()}`);
      await shot(p, "home-1280"); await p.locator("#td-payday").click(); await p.waitForSelector(".pday h1"); await p.goto(`${s.origin}/#/overview`); await p.waitForSelector(".td-h"); await p.waitForTimeout(900); ok(await p.locator("#td-payday").count() === 0, "opened once, so Home says nothing more of it");
    }
    await page(p, s.origin); await good(p, at(l));
    ok(new RegExp(nl ? "^8 facturen, € 3\\.772,95\\. Je tekent één keer\\.$" : "^8 invoices, €3,772\\.95\\. You sign once\\.$").test(await h1(p)), `${at(l)}: ${await h1(p)}`);
    await shot(p, `page-${at(l)}`); await shot(p, `whole-${at(l)}`, { full: true });
    if (l.w < 600) { const b = await p.locator(".pday-go").boundingBox(); ok(b && b.y + b.height < l.h - 62, `${at(l)}: the button is in sight without scrolling (${Math.round((b?.y ?? 0) + (b?.height ?? 0))})`); }
    if (l === B) { await shot(p, `setting-${at(l)}`, { of: ".pday-set" });
      const first = p.locator(".pday-paper input").nth(1); await first.uncheck(); ok(/^7 facturen/.test(await h1(p)) && /deze 7 klaar/.test(await p.locator(".pday-go").innerText()), "one tick less: the sentence and the button follow");
      // What a person took off stays off: when the payment day is saved, and when a request that ran out makes the page read its list again.
      const name = (await p.locator(".pday-paper li").nth(1).innerText()).split("\n")[0], still = async (what: string) => ok(!(await p.locator(".pday-paper input").nth(1).isChecked()) && /^7 facturen/.test(await h1(p)), `${what}: ${name} stays unticked (${await h1(p)})`);
      await p.locator(".pday-b input").click(); await p.locator(".pday-save").click(); await p.waitForFunction(() => document.querySelector(".pday-ok")?.textContent === "Bewaard."); await still("the day is saved");
      await p.locator(".pday-b input").click(); await p.locator(".pday-save").click(); await p.waitForFunction(() => document.querySelector(".pday-ok")?.textContent === "Bewaard."); await still("and again");
      let go = (): void => undefined; const unticked = new Promise<void>((r) => { go = r; }), P = "P-9901";
      await p.route("**/v1/payday", async (r) => { const a = await r.fetch(); await r.fulfill({ response: a, json: { ...await a.json() as object, requests: [{ id: P, status: "PENDING_APPROVAL", expires_at: new RealDate(now - 60_000).toISOString() }] } }); }, { times: 1 });
      await p.route("**/v1/engine/sync", async (r) => { await unticked; await r.continue(); }); await p.route(`**/v1/engine/proposals/${P}`, (r) => r.fulfill({ json: { proposal: { id: P, status: "EXPIRED" } } }));
      const asked = p.waitForRequest("**/v1/engine/sync"); await page(p, s.origin); await asked; await p.locator(".pday-paper input").nth(1).uncheck(); const read = p.waitForResponse("**/v1/payday"); go(); await read; await p.waitForTimeout(500); await still("a request ran out");
      await p.unroute("**/v1/engine/sync"); await p.unroute(`**/v1/engine/proposals/${P}`);
      // One of which a payment may be out: a group of its own, no box, and in no number on the page or on Home.
      const id = (await p.locator(".pday-paper a.pday-n").nth(1).getAttribute("href"))!.split("/").pop()!; await w.c.env.sql.run("INSERT INTO payments (tenant_id, id, invoice_id, status, updated_at, version, body_json, body_sha256) VALUES (?, 'pay-out', ?, 'SUBMITTED', '2026-11-12T00:00:00.000Z', 1, '{}', '')", [w.A.id, id]);
      await page(p, s.origin); ok(await p.locator("#pday-maybe a.pday-n").count() === 1 && await p.locator("#pday-maybe input").count() === 0 && await p.locator(`#pday-${id}`).count() === 0 && /^7 facturen/.test(await h1(p)), `may be out: ${(await p.locator("#pday-maybe").innerText().catch(() => "")).replace(/\s+/g, " ")}; ${await h1(p)}`); await good(p, "may be out"); await shot(p, `maybe-${at(l)}`, { full: true });
      await p.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("purser.payday.")) localStorage.removeItem(k); }); await p.goto(`${s.origin}/#/overview`); await p.reload(); await p.waitForSelector("#td-payday"); ok(/^9 facturen voor betaaldag/.test(await p.locator("#td-payday").innerText()), `Home does not count it: ${await p.locator("#td-payday").innerText()}`);
      await w.c.env.sql.run("DELETE FROM payments WHERE id = 'pay-out'", []); await page(p, s.origin); }
    ok(!errors.length, `${at(l)}: no page or CSP errors ${errors.slice(0, 2).join(" | ")}`); await ctx.close();
  }
  // The press: what is filed, what stays out, until when, and the way to the batch's own page.
  const { p, ctx, errors } = await open(s.origin, w.A.session, B); await page(p, s.origin);
  await p.locator(".pday-go").focus(); await p.keyboard.press("Enter"); await p.waitForSelector(".pday-ink");
  ok(/^Klaar om te tekenen tot \d\d:\d\d\.$/.test(await h1(p)), `after the press: ${await h1(p)}`); ok(await p.evaluate(() => document.activeElement?.tagName) === "H1", "the focus is on what it says now");
  const href = await p.locator(".pday-sign").getAttribute("href") ?? ""; ok(/^\/approve\/P-\d+$/.test(href), `the button leads to the batch's own page: ${href}`);
  ok(await p.locator(".pday-left li").count() === 1, `left out, with the reason: ${(await p.locator(".pday-left").innerText()).replace(/\s+/g, " ")}`);
  await good(p, "filed"); await shot(p, `filed-${at(B)}`, { full: true }); await shot(p, `filed-top-${at(B)}`);
  await p.setViewportSize({ width: 390, height: 664 }); await good(p, "filed on a phone"); await shot(p, "filed-390-light-nl"); await shot(p, "filed-whole-390-light-nl", { full: true });
  await p.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" }); await shot(p, "filed-390-dark-nl"); await p.setViewportSize({ width: 1280, height: 860 }); await shot(p, "filed-1280-dark-nl");
  await p.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  // Back on the page, as a reload does: what was filed is not gone, it waits; and Home's list of those is one press away.
  await page(p, s.origin); ok(/^7 facturen wachten op een handtekening\.$/.test(await p.locator(".pday a.pday-q").first().innerText()) && await h1(p) === "Vink aan wat je wilt betalen.", `loaded again: ${await h1(p)} ${await p.locator(".pday a.pday-q").first().innerText()}`);
  await good(p, "loaded again"); await shot(p, "again-1280-light-nl");
  // The same with nothing left to tick: what waits is the sentence, and the button leads there.
  const quiet = async (what: string, o: object, h: string) => { await p.route("**/v1/payday", async (r) => { const a = await r.fetch(); await r.fulfill({ response: a, json: { ...await a.json() as object, now: [], later: [], first: [], first_all: 0, waiting: 0, next_payday: null, ...o } }); });
    for (const [w0, h0, scheme] of [[1280, 860, "light"], [390, 664, "dark"]] as const) { await p.setViewportSize({ width: w0, height: h0 }); await p.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" }); await page(p, s.origin); ok(await h1(p) === h, `${what}: ${await h1(p)}`); await good(p, what); await shot(p, `${what}-${w0}-${scheme}-nl`); } await p.unroute("**/v1/payday"); };
  await quiet("waits", { waiting: 7, quiet: false }, "7 facturen wachten op een handtekening."); await quiet("nothing-ready", { first_all: 1, quiet: false }, "Er staat nu niets klaar om te betalen."); await quiet("nothing-due", { quiet: true }, "Er hoeft nu niets betaald.");
  await p.setViewportSize({ width: 1280, height: 860 }); await p.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" }); await page(p, s.origin);
  await p.locator(".pday a.pday-q").first().click(); await p.waitForFunction(() => location.hash === "#/invoices?f=waiting_cfo"); await p.waitForTimeout(900); ok(/SD-1190|Stadsdrukkerij Delft/.test(await p.locator("main").innerText()), "the way to what waits leads to those invoices"); await shot(p, "waiting-list-1280");
  const id = href.split("/").pop()!; await p.goto(`${s.origin}${href}`); await p.waitForURL(/\/approve\//); await p.waitForTimeout(1200);
  ok((await p.locator("body").innerText()).includes("1.292,95"), "the batch's own page shows the same total"); await shot(p, "approve-1280");
  ok(!errors.length, `the press: no page or CSP errors ${errors.slice(0, 2).join(" | ")}`); await ctx.close();
  ok((await w.sign(id)).json.status === "approved", "one signature with the passkey"); w.later(2); await w.c.env.engine!(w.A.id).sync(); await w.settled();
  const states = await w.c.env.engine!(w.A.id).invoices(), paid = states.filter((i) => i.status === "paid").length, pays = await w.c.env.sql.all("SELECT id, status FROM payments WHERE tenant_id = ?", [w.A.id]);
  ok(paid === 7 && pays.length === 7, `seven invoices paid, each once (${paid}, ${pays.length}, ${[...new Set(states.map((i) => i.status))].join(" ")}, ${JSON.stringify(pays[0])})`);
  // What ran out, and the short message of the next working day.
  await w.signIn(); await w.batch([states.find((i) => i.invoice_no === "SD-1204")!.id]); await w.settled(); w.out.length = 0; w.later(21); await clock(); take("Niet op tijd getekend");
  await w.signIn(); await w.bill({ no: "ZV-4600", amount: "61.00", due: "2026-11-27", vendor: FIRMS[2], iban: test(98), bic: "ABNANL2A" }); await w.settled(); w.out.length = 0; w.later(60 * 24 * 3); await clock(); take("Kort bericht, maandag");
  if (shots) {
    const q = await browser.newPage({ viewport: { width: 860, height: 700 }, deviceScaleFactor: 2 }), esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    await q.setContent(`<style>body{margin:0;padding:36px 40px;background:#fff;color:#0b1c2c;font:17px/1.5 monospace}h2{font:600 17px/1.4 sans-serif;margin:0 0 6px}pre{margin:0 0 30px;font:inherit;white-space:pre-wrap;overflow-wrap:anywhere}</style>${[said[0]!, said[2]!, said[1]!].map((m) => `<h2>${esc(m.h)}</h2><pre>${esc(m.text)}</pre>`).join("")}`);
    await q.screenshot({ path: join(shots, "messages.png"), fullPage: true });
  }
  for (const m of said) console.log(`--- ${m.h}\n${m.text}`);
  s.close();
} finally { await browser.close(); }
console.log(failed ? `payday check: ${failed} failed` : "payday check: all passed");
process.exit(failed ? 1 : 0);
