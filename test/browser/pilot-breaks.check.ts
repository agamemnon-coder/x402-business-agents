// What people do half way, in the pilot (22 Dec 2026): they reload, they have the page open twice, and they ask somebody
// else to sign too. Three short walks on a phone, each its own company:
//   again    back, a list that does not come, an amount with a thousand in it, and a link that was used already.
//   reload   the invite, a payment put to her and a payment signed: reloaded, each stands where it stood.
//   tabs     the same payment open twice: signed in one, the other says so and nothing is signed or paid twice.
//   quick    a tap on an invoice while Home is still loading: the invoice stays on the screen.
//   changed  a payment drawn while it would wait, that goes out at once by the time she presses: said, and pressed anew.
//   second   a second person invited to sign: their own phone, their own passkey, who confirms the new key, and the wait.
// Fakes only: no network, test money. Run: npx tsx test/browser/pilot-breaks.check.ts [again|reload|tabs|quick|changed|second ...]   (NL=1)
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from "playwright";
import { FIRST_PAGE, makePasskey, onWelcome } from "./pilotEnter.js";
import { handle } from "../../cloud/src/app.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { MESSAGES } from "../../src/ui/i18n.js";
import { testCloud } from "../support/cloud.js";

const asked = process.argv.slice(2), nl = process.env.NL === "1";
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const flat = (x: string) => x.replace(/\s+/g, " ").trim();

let ahead = 0;
const RealDate = Date;
globalThis.Date = class extends RealDate { constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(RealDate.now() + ahead); } static override now() { return RealDate.now() + ahead; } } as DateConstructor;

interface Phone { ctx: BrowserContext; page: Page; cdp: CDPSession; authenticator: string }
const browser: Browser = await chromium.launch();

async function company(slug: string) {
  const c = testCloud({ engine: true, secureDefaults: true });
  const later = (ms: number) => { ahead += ms; c.clock.now = new Date(); };
  later(0);
  const PORT = 9890 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
  c.env.engine = nodeEngines({ sql: c.env.sql, blobs: c.env.blobs, rpId: "localhost", origin: ORIGIN });
  const t = await c.tenant(slug, { pilot: true, bare: true });
  c.env.origin = ORIGIN; c.env.rpId = "localhost";
  const asset = c.env.asset!;
  c.env.asset = async (path) => path === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : path === "/assets/mona-sans.woff2" ? new Response(readFileSync("src/ui/mona-sans.woff2")) : asset(path);
  const calls: string[] = [], errors: string[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const x of req) chunks.push(x as Buffer);
    const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
    calls.push(`${r.status} ${req.method} ${req.url!.split("?")[0]}`);
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise<void>((done) => server.listen(PORT, "127.0.0.1", () => done()));
  const watch = (page: Page) => {
    page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) errors.push(m.text()); });
    page.on("pageerror", (e) => errors.push(String(e)));
  };
  const phone = async (): Promise<Phone> => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: nl ? "nl-NL" : "en-GB", reducedMotion: "reduce" });
    await ctx.route((u) => !u.toString().startsWith(ORIGIN), (r) => r.abort());
    const page = await ctx.newPage(); watch(page);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    return { ctx, page, cdp, authenticator: authenticatorId };
  };
  /** Another tab of the same browser: its authenticator is a copy of the phone's keys, as a phone has one key store. */
  const tab = async (p: Phone): Promise<Phone> => {
    const page = await p.ctx.newPage(); watch(page);
    const cdp = await p.ctx.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    const q = { ctx: p.ctx, page, cdp, authenticator: authenticatorId };
    await copyKeys(p, q);
    return q;
  };
  const text = (page: Page) => page.evaluate(() => (document.querySelector("main") ?? document.body).innerText).then(flat);
  const go = async (page: Page, hash: string, wait: string) => { await page.goto(`${ORIGIN}/#/${hash}`); await page.locator(wait).first().waitFor({ timeout: 20_000 }); await page.waitForTimeout(700); };
  const answer = (page: Page, path: RegExp) => {
    const said = page.waitForResponse((r) => path.test(new URL(r.url()).pathname) && r.request().method() === "POST", { timeout: 60_000 });
    said.catch(() => undefined); // a walk that stops before the answer has said so itself
    return said;
  };
  const count = async (sql: string) => Number((await c.env.sql.first<{ n: number }>(sql, [t.id]))!.n);
  const paid = () => count("SELECT COUNT(*) AS n FROM invoices WHERE tenant_id = ? AND status = 'paid'");
  const start = async (p: Phone) => {
    await p.page.goto(`${ORIGIN}/#/start?c=${slug}&k=${t.starter}${nl ? "&l=nl" : ""}`);
    await onWelcome(p.page);
  };
  const enter = async (p: Phone) => { await makePasskey(p.page); };
  /** An invoice typed in: signed it waits, as every payment does but a practice one (which is paid at once). */
  const typed = async (p: Phone) => {
    const key = await p.page.evaluate(() => (JSON.parse(sessionStorage.getItem("purser.cloud.session")!) as { token: string }).token);
    const r = await c.req("POST", "/v1/sandbox/invoices", { key, headers: { origin: ORIGIN }, body: { supplier: { name: "Bergtex Textil GmbH", iban: "DE89370400440532013000", bic: "COBADEFFXXX", language: "nl" }, invoice_no: "TYP-2026-7", issue_date: new Date().toISOString().slice(0, 10), due_date: new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10), currency: "EUR", lines: [{ description: "Linnen, 10 m", quantity: 1, unit_price: "120.00" }] } });
    if (r.status !== 201) throw new Error(`the typed invoice was refused: ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
    return (r.json.invoice as { id: string }).id;
  };
  const put = async (p: Phone, invoice: string) => {
    await go(p.page, `invoices/${invoice}`, "#pay .btn");
    const filed = answer(p.page, /\/pay$/); await p.page.click("#pay .btn"); await filed;
    await p.page.waitForSelector("#pay details.about-sign", { timeout: 30_000 });
  };
  const setUp = async (p: Phone) => { const key = answer(p.page, /\/v1\/engine\/passkey\/finish$/); await p.page.locator("#pay .btn:visible").first().click(); await key; await p.page.waitForTimeout(1200); };
  const sign = async (p: Phone) => { const said = answer(p.page, /\/approve$/); await p.page.locator("#pay .btn:visible").first().click(); const r = await said; await p.page.waitForTimeout(1500); return await r.json() as { status: string; settled: unknown; cooldown_until?: string; message: string }; };
  const close = () => { ok(errors.length === 0, `no console error ${errors.slice(0, 3).join(" | ").slice(0, 400)}`); ok(!calls.some((x) => x.startsWith("5")), `no answer of 5xx ${calls.filter((x) => x.startsWith("5")).slice(0, 3).join(" | ")}`); server.close(); c.close(); };
  return { c, t, ORIGIN, later, phone, tab, text, go, answer, count, paid, start, enter, typed, put, setUp, sign, calls, close };
}

async function copyKeys(from: Phone, to: Phone) {
  const have = new Set((await to.cdp.send("WebAuthn.getCredentials", { authenticatorId: to.authenticator })).credentials.map((k) => k.credentialId));
  for (const credential of (await from.cdp.send("WebAuthn.getCredentials", { authenticatorId: from.authenticator })).credentials)
    if (!have.has(credential.credentialId)) await to.cdp.send("WebAuthn.addCredential", { authenticatorId: to.authenticator, credential });
}

const walks: Record<string, () => Promise<void>> = {
  async again() {
    const w = await company("bakkerij-opnieuw"), p = await w.phone();
    await w.start(p);
    // Back from the first page: she is in, so no log-in card and no field for a key.
    await p.page.goBack().catch(() => undefined); await p.page.waitForSelector(FIRST_PAGE, { timeout: 20_000 });
    ok(await p.page.locator("#start-key, #pilot-key").count() === 0, "back from the first page: still in, and not asked for the key again");
    // The engine's list of invoices does not come. The first page never waits for it and stands as it is, with no tick; the page about
    // invoices still has them. Once it comes, the tick is there.
    await p.page.route("**/v1/engine/invoices", (r) => r.fulfill({ status: 503, json: { error: "away" } }));
    await p.page.reload(); await p.page.waitForSelector("#wl-later", { timeout: 20_000 }); await p.page.click("#wl-later"); await p.page.waitForSelector('.wg[data-at="do"]'); await p.page.waitForTimeout(700);
    ok(await p.page.locator(".wg-c").count() === 3 && await p.page.locator(".wg-c.done, .wg .note-bad").count() === 0, "invoices that could not be read hold the first page up in nothing, and tick nothing off");
    await p.page.goto(`${w.ORIGIN}/#/invoices`); await p.page.waitForSelector("a[href*='#/invoices/AP-']", { timeout: 20_000 });
    ok(await p.page.locator("#view a[href*='#/invoices/AP-']").count() >= 10, "and the page about invoices lists them from the company's own records, and does not call them none");
    await p.page.unroute("**/v1/engine/invoices"); await p.page.goto(`${w.ORIGIN}/#/welcome`); await p.page.waitForSelector("#wl-trick.done", { timeout: 20_000 }); ok(true, "once they come, the trap Purser found has its tick");
    // An amount as people here write it.
    await w.go(p.page, "sandbox", "#sm-price, details:has(#sm-price)");
    await p.page.evaluate(() => { for (const d of document.querySelectorAll("details")) if (d.querySelector("#sm-price")) d.open = true; });
    const form = p.page.locator("div.in, section, .card").filter({ has: p.page.locator("#sm-price") }).last();
    await p.page.fill("#sm-price", "1.250,50"); await form.locator(".sm-ok input").first().check();
    const filed = p.page.waitForRequest((r) => /\/v1\/sandbox\/invoices$/.test(r.url()) && r.method() === "POST", { timeout: 20_000 }); await form.locator(".btn.primary").first().click();
    ok((JSON.parse((await filed).postData() ?? "{}") as { lines: { unit_price: string }[] }).lines[0]!.unit_price === "1250.50", "1.250,50 is one thousand two hundred and fifty, not one and a quarter");
    await p.page.waitForTimeout(1500);
    // The passkey made, and the same link opened again on another device: it says why, and the way in is one press.
    if (await p.page.locator("dialog.pkdlg").count()) { await p.page.check("#privacy-ok"); await p.page.click("#pk-first"); await p.page.waitForSelector("dialog.pkdlg", { state: "detached", timeout: 30_000 }); } else await w.enter(p);
    ok((await w.c.env.sql.first<{ language: string | null }>("SELECT language FROM users WHERE tenant_id = ? ORDER BY created_at LIMIT 1", [w.t.id]))?.language === (nl ? "nl" : "en"), "the language is the person's own from now on");
    const q = await w.phone(); await q.page.goto(`${w.ORIGIN}/#/start?c=bakkerij-opnieuw&k=${w.t.starter}${nl ? "&l=nl" : ""}`); await q.page.waitForSelector("#start-login", { timeout: 20_000 });
    ok(!/undefined/.test(await w.text(q.page)) && await q.page.locator("#terms-ok, #start-key").count() === 0, "a link that was used says so at once"); await q.page.click(".auth.start .hint a"); await q.page.waitForFunction(() => location.hash === "#/sign-in"); ok(true, "and under its one button is the way to the log-in page");
    await q.page.goto(`${w.ORIGIN}/#/start`); await q.page.reload(); await q.page.waitForSelector("#start-key"); ok(/link/i.test(await q.page.locator(".note-info").first().innerText()), "the page without its key says where the key is");
    w.close(); await p.ctx.close(); await q.ctx.close();
  },
  async reload() {
    const w = await company("bakkerij-herlaad"), p = await w.phone();
    await w.start(p);
    await p.page.reload(); await p.page.waitForTimeout(800);
    const after = await w.text(p.page);
    ok(!p.page.url().includes("pck_") && after.length > 40, `the invite reloaded half way: ${after.slice(0, 160)}`);
    await w.start(p); await w.enter(p); ok(true, "the invite link opens again, and her passkey is made");
    const invoice = await w.typed(p);
    await w.put(p, invoice);
    const before = w.calls.filter((x) => x.endsWith("/pay")).length;
    await p.page.reload(); await p.page.waitForSelector("#pay details.about-sign", { timeout: 20_000 });
    ok(w.calls.filter((x) => x.endsWith("/pay")).length === before, "a payment waiting for her, reloaded: still the same one, not filed again");
    await w.setUp(p); const a = await w.sign(p);
    ok(a.status === "approved" && !!a.cooldown_until && await w.paid() === 0, "signed, and it waits");
    await p.page.reload(); await p.page.waitForSelector("#held-look", { timeout: 20_000 });
    const card = flat(await p.page.locator("#pay").innerText());
    ok(await p.page.locator("#pay details.about-sign").count() === 0, `signed and reloaded: not asked to sign again: ${card.slice(0, 160)}`);
    // Half way letting it go: the second button is open, and a reload closes it again. Nothing went out.
    await p.page.click("#held-look"); await p.page.reload(); await p.page.waitForSelector("#held-look", { timeout: 20_000 });
    ok(await p.page.locator("#held-yes:visible").count() === 0 && await w.paid() === 0, "reloaded before the last tap: nothing went out, and it asks again");
    w.close(); await p.ctx.close();
  },

  async tabs() {
    const w = await company("bakkerij-tweemaal"), p = await w.phone();
    await w.start(p); await w.enter(p);
    const invoice = await w.typed(p);
    await w.put(p, invoice); await w.setUp(p);
    const q = await w.tab(p);
    await q.page.goto(`${w.ORIGIN}/#/invoices/${invoice}`); await q.page.waitForTimeout(1500);
    if (!(await q.page.locator("#pay").count())) {
      // A session is one tab's: the other one signs in with the same passkey.
      await q.page.locator("main .btn.primary, main button.primary").first().click(); await q.page.waitForTimeout(1500);
      await w.go(q.page, `invoices/${invoice}`, "#pay");
      ok(true, "the second tab signs in with the same passkey");
    }
    await q.page.waitForSelector("#pay details.about-sign", { timeout: 20_000 });
    ok(true, "the same payment waits for her in both tabs");
    const a = await w.sign(p); ok(a.status === "approved", "signed in the first tab");
    // The second tab still shows the button. Its press reads the payment again first, so no signature is even asked for (23 Dec 2026).
    const sent: string[] = []; q.page.on("request", (r) => { if (r.method() === "POST" && /\/approve$/.test(new URL(r.url()).pathname)) sent.push(r.url()); });
    await q.page.locator("#pay .btn:visible").first().click();
    await q.page.waitForSelector("#held-look", { timeout: 20_000 }); await q.page.waitForTimeout(700);
    const said = flat(await q.page.locator("#pay").innerText());
    ok(sent.length === 0 && await w.paid() === 0 && said.includes(MESSAGES[nl ? "nl" : "en"]["cs.eng.changed_open"]!), "the second tab, still showing the button, signs nothing and sends nothing");
    ok(!/undefined|\bP-\d+ is APPROVED\b|TypeError/.test(said), `and says so in words: ${said.slice(0, 240)}`);
    ok(await w.count("SELECT COUNT(*) AS n FROM invoices WHERE tenant_id = ? AND status IN ('approved','paid','waiting_cfo')") === 1, "one payment, not two");
    // Cancelled in one tab, the other still shows "let it go".
    for (const x of [p, q]) { await x.page.reload(); await x.page.waitForSelector("#held-look", { timeout: 20_000 }); }
    await q.page.click("#held-look"); await q.page.waitForTimeout(900);
    p.page.on("dialog", (d) => void d.accept());
    const gone = w.answer(p.page, /\/cancel$/); await p.page.locator("#pay .btn", { hasText: MESSAGES[nl ? "nl" : "en"]["cs.eng.cancel_pay"]! }).click(); ok((await gone).ok(), "cancelled in the first tab");
    q.page.on("dialog", (d) => void d.accept());
    await q.page.click("#held-yes"); await q.page.waitForTimeout(2500);
    const late = flat(await q.page.locator("#pay").innerText());
    ok(await w.paid() === 0 && !/undefined|TypeError|NEEDS_REAPPROVAL/.test(late), `let go in the second tab after that: nothing goes out: ${late.slice(0, 240)}`);
    w.close(); await p.ctx.close();
  },

  async quick() {
    const w = await company("bakkerij-snel"), p = await w.phone(); await w.start(p); await w.enter(p);
    const key = await p.page.evaluate(() => (JSON.parse(sessionStorage.getItem("purser.cloud.session")!) as { token: string }).token);
    await w.c.req("POST", "/v1/sandbox/generate", { key, headers: { origin: w.ORIGIN }, body: { pack: "mixed", n: 5, seed: "quick-1" } });
    const invoice = (await w.c.req("GET", "/v1/engine", { key, headers: { origin: w.ORIGIN } })).json.practice_first as string;
    await p.ctx.route((u) => u.pathname === "/v1/home", async (r) => { await new Promise((ok) => setTimeout(ok, 4_000)); await r.continue(); });
    const late = p.page.waitForResponse((r) => new URL(r.url()).pathname === "/v1/home", { timeout: 30_000 });
    await p.page.goto(`${w.ORIGIN}/#/overview`); await p.page.reload(); await p.page.waitForTimeout(1_500);
    await p.page.evaluate((h) => { location.hash = h; }, `#/invoices/${invoice}`);
    await p.page.locator("#pay").waitFor({ timeout: 20_000 }); await late; await p.page.waitForTimeout(1_500);
    ok(await p.page.locator("#pay").count() === 1 && await p.page.locator("#td-held, #td-try").count() === 0, "Home's late answer does not draw over the invoice she opened meanwhile");
    w.close(); await p.ctx.close();
  },

  async changed() {
    const w = await company("bakkerij-anders"), p = await w.phone(), words = MESSAGES[nl ? "nl" : "en"];
    await w.start(p); await w.enter(p);
    const key = await p.page.evaluate(() => (JSON.parse(sessionStorage.getItem("purser.cloud.session")!) as { token: string }).token);
    await w.c.req("POST", "/v1/sandbox/generate", { key, headers: { origin: w.ORIGIN }, body: { pack: "mixed", n: 5, seed: "changed-1" } });
    const invoice = (await w.c.req("GET", "/v1/engine", { key, headers: { origin: w.ORIGIN } })).json.practice_first as string;
    // Drawn as while a stop was on: every answer but the reading right before the prompt leaves "at once" out.
    await p.ctx.route((u) => /\/v1\/engine\/invoices/.test(u.pathname), async (r) => { const a = await r.fetch(); await r.fulfill({ response: a, body: (await a.text()).replaceAll(',"practice_now":true', "") }); });
    await w.put(p, invoice); await w.setUp(p);
    const pay = p.page.locator("#pay"), promise = words["cs.eng.practice_now"]!;
    ok(!(await pay.innerText()).includes(promise), "drawn while it would wait: the page does not say at once");
    ok((await pay.innerText()).includes(words["cs.spc.check"]!), "in sight by the button: check the payee and amount");
    // The reading right before the prompt fails, and then says it was cancelled: no prompt, nothing signed, and the page says so.
    const one = (u: URL) => /^\/v1\/engine\/proposals\/P-\d+$/.test(u.pathname);
    await p.ctx.route(one, (r) => r.abort()); await pay.locator(".btn:visible").first().click(); await p.page.waitForTimeout(1500);
    const failed_ = flat(await pay.innerText()); ok(failed_.includes(flat(words["cs.eng.not_checked"]!)) && !failed_.includes(flat(words["cs.eng.no_answer"]!)), "it could not be read again: the page says this press signed nothing");
    await p.ctx.unroute(one); await p.ctx.route(one, async (r) => { const a = await r.fetch(); await r.fulfill({ response: a, body: (await a.text()).replaceAll("PENDING_APPROVAL", "REJECTED") }); });
    await pay.locator(".btn:visible").first().click(); await p.page.waitForTimeout(2000);
    ok(flat(await pay.innerText()).includes(flat(words["cs.eng.changed_open"]!)) && !w.calls.some((x) => x.endsWith("/approve")), "it was cancelled meanwhile: said, and no passkey asked");
    await p.ctx.unroute(one); await p.page.reload(); await pay.locator(".btn:visible").first().waitFor(); await p.page.waitForTimeout(800);
    await pay.locator(".btn:visible").first().click(); await p.page.waitForTimeout(2500);
    const now = flat(await pay.innerText());
    ok(!w.calls.some((x) => x.endsWith("/approve")) && await w.paid() === 0, "it changed since: nothing was signed or sent on that press");
    ok(now.includes(flat(promise)) && now.includes(flat(words["cs.eng.timing_changed"]!)), `and the page says so, and how it is now: ${now.slice(0, 200)}`);
    const a = await w.sign(p); ok(a.status === "approved" && !a.cooldown_until && await w.paid() === 1, "a new press signs it, and it is paid");
    w.close(); await p.ctx.close();
  },

  async second() {
    const w = await company("bakkerij-samen"), p = await w.phone();
    await w.start(p); await w.enter(p);
    const invoice = await w.typed(p);
    await w.put(p, invoice); await w.setUp(p);
    p.page.on("dialog", (d) => void d.accept());
    await w.go(p.page, "settings?at=people", "table.ppl");
    const people = p.page.locator("section, .card", { has: p.page.locator("table.ppl") }).last();
    await people.locator("input.field").first().fill("Sam de Wit");
    await people.locator(".form-row .btn.primary").click();
    await p.page.waitForSelector("#invite-link", { timeout: 30_000 });
    const link = await p.page.locator("#invite-link").innerText();
    ok(link.startsWith(w.ORIGIN), "the owner has a link and a QR code for Sam");
    const s = await w.phone();
    s.page.on("dialog", (d) => void d.accept());
    await s.page.goto(link); await s.page.waitForSelector("#privacy-ok", { timeout: 20_000 });
    ok(!/undefined|\{[a-z]+\}/.test(await w.text(s.page)), `Sam's page: ${(await w.text(s.page)).slice(0, 200)}`);
    await s.page.check("#privacy-ok");
    const enrolled = w.answer(s.page, /\/v1\/auth\/enrol$/); await s.page.locator("main .btn.primary").first().click(); ok((await enrolled).ok(), "Sam's own passkey");
    await s.page.waitForTimeout(2000);
    await w.go(s.page, `invoices/${invoice}`, "#pay");
    const cardS = flat(await s.page.locator("#pay").innerText()); console.log(`      Sam's card: ${cardS.slice(0, 260)}`);
    await s.page.locator("#pay .btn:visible").first().click(); await s.page.waitForTimeout(3500);
    const stuck = flat(await s.page.locator("#pay").innerText());
    ok(!w.calls.some((x) => /^200 .*\/approve$/.test(x)), `on Sam's phone alone the new key is not added: ${stuck.slice(-260)}`);
    // The owner's phone is near and confirms it: their approval key answers only once Sam's own key is made, as a scanned
    // code would let it (one device holding both would refuse to make the new key).
    await s.page.exposeFunction("ownerNear", () => copyKeys(p, s));
    await s.page.addInitScript(() => { const get = navigator.credentials.get.bind(navigator.credentials); navigator.credentials.get = async (o) => { await (window as unknown as { ownerNear(): Promise<void> }).ownerNear(); return get(o); }; });
    await s.page.reload(); await s.page.waitForSelector("#pay .btn", { timeout: 20_000 });
    await s.page.locator("#pay .btn:visible").first().click(); await s.page.waitForTimeout(4500);
    const cooling = flat(await s.page.locator("#pay").innerText());
    ok(await w.count("SELECT COUNT(*) AS n FROM invoices WHERE tenant_id = ? AND status IN ('approved','paid')") === 0 && cooling.includes(MESSAGES[nl ? "nl" : "en"]["cs.eng.cooling"]!.split("{")[0]!), "confirmed by the owner: Sam's new key is in, waits, and signs nothing yet");
    console.log(`      Sam's card after it: ${cooling.slice(0, 700)}`);
    await w.go(p.page, `invoices/${invoice}`, "#pay");
    console.log(`      the owner's card now: ${flat(await p.page.locator("#pay").innerText()).slice(0, 260)}`);
    w.close(); await p.ctx.close(); await s.ctx.close();
  },
};

for (const name of asked.length ? asked : Object.keys(walks)) {
  console.log(`--- ${name}`);
  try { await walks[name]!(); } catch (e) { failed++; console.log(`FAIL  ${name} stopped: ${String(e).slice(0, 500)}`); }
}
await browser.close();
console.log(failed ? `pilot-breaks: ${failed} failed` : "pilot-breaks: all passed");
process.exit(failed ? 1 : 0);
