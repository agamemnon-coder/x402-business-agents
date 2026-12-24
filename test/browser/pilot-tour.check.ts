// Every screen of Purser Cloud as a made-up firm, looked at with a ruler (24 Dec 2026, the owner: "card design looked
// ugly"). Four companies on this machine: the demo company (busy), a pilot that has worked for a while (practice
// invoices, live sandbox cards: one active, one frozen), a pilot of one minute old (empty), and the same pilot while the cloud
// answers with an error (wrong). On every screen, by day and by night, on a laptop and on a phone, it measures
//   - every picture of a partner: drawn in its own proportions (within 3 %), never squashed;
//   - every payment card: 1.586 wide for 1 high, never wider than 420 px, never more than its last four digits;
//   - the page: no wider than the screen, no console error.
// Pictures of every screen go to the folder given, for a contact sheet (test/browser/support/contactSheet.ts).
// npx tsx test/browser/pilot-tour.check.ts [screenshot dir]    ONLY=demo,pilot ROUTES=agents,cash WIDTHS=1440 SCHEMES=light
// Nothing leaves this machine; test money only.
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { TenantDb } from "../../cloud/src/tenant.js";
import { AwxCardsDesk } from "../../worker/src/awxCards.js";
import { CVV, fakeSandbox, PAN } from "../support/awxCardsFake.js";
import { testCloud, type TestTenant } from "../support/cloud.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
const pick = (name: string, all: string[]) => (process.env[name] ? process.env[name]!.split(",") : all);
const COMPANIES = pick("ONLY", ["demo", "pilot", "empty", "wrong"]), WIDTHS = pick("WIDTHS", ["1440", "390"]).map(Number), SCHEMES = pick("SCHEMES", ["light", "dark"]) as ("light" | "dark")[];
/** The menu's pages, and those a link opens. "invoice" is one invoice; "agent" one agent's panel; "ask" Ask Purser. */
const ROUTES = pick("ROUTES", ["overview", "invoices", "invoice", "transactions", "suppliers", "cash", "receivables", "books", "agents", "agent", "passports", "tokenisation", "security", "callbacks", "register", "pq", "records", "connections", "airwallex", "sandbox", "pilot", "settings", "company", "ask", "exit", "card-frozen", "card-declined", "card-back", "card-none", "card-phone"]);
/** The card's states: whose panel is opened, and whether the card is turned over (with the keyboard). */
const CARD: Record<string, string> = { agent: "support", "card-frozen": "treasury", "card-back": "support", "card-declined": "sourcing", "card-none": "checker" };

// The cloud's own request log is not this check's output.
for (const k of ["log", "warn", "error"] as const) { const say = console[k].bind(console); console[k] = (...a: unknown[]) => { if (!(typeof a[0] === "string" && a[0].startsWith('{"ts"'))) say(...a); }; }
let failed = 0;
const said = new Set<string>();
const fail = (what: string) => { if (said.has(what)) return; said.add(what); failed++; console.log(`FAIL  ${what}`); };

const c = testCloud({ engine: true, secureDefaults: true });
c.clock.now = new Date();
const PORT = 9600 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
c.env.engine = nodeEngines({ sql: c.env.sql, blobs: c.env.blobs, rpId: "localhost", origin: ORIGIN });
const sandbox = fakeSandbox();
sandbox.seed({ nick_name: "support agent: helpdesk software (3efefc)", card_status: "ACTIVE", per: 60, month: 150, created_at: "2026-11-03T06:06:29.394+0000", last4: "6203" });
const refused = sandbox.seed({ nick_name: "sourcing agent: software (55bc12)", card_status: "ACTIVE", per: 30, month: 100, created_at: "2026-11-03T06:06:29.394+0000", last4: "1902" });
const frozen = sandbox.seed({ nick_name: "treasury agent: software (77aa01)", card_status: "INACTIVE", per: 25, month: 50, created_at: "2026-11-03T06:06:29.394+0000", last4: "4417" });
const desk = new AwxCardsDesk({ AIRWALLEX_CLIENT_ID: "stand-in", AIRWALLEX_API_KEY: "stand-in", AWX_CARDS_WRITE: "on" }, { fetchImpl: sandbox.fetchImpl });
c.env.awxCards = { ask: (a) => desk.ask(a) };
const asset = c.env.asset!;
c.env.asset = async (path) => path === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : path === "/assets/mona-sans.woff2" ? new Response(readFileSync("src/ui/mona-sans.woff2"), { headers: { "content-type": "font/woff2" } }) : asset(path);

const pilot = await c.tenant("bakkerij-vos", { pilot: true }), empty = await c.tenant("molen-de-hoop", { pilot: true });
await c.env.sql.run("UPDATE tenants SET name = 'Bakkerij Vos BV' WHERE id = ?", [pilot.id]);
await c.env.sql.run("UPDATE tenants SET name = 'Molen De Hoop BV' WHERE id = ?", [empty.id]);
const made = await c.req("POST", "/v1/sandbox/generate", { key: pilot.session, body: { pack: "mixed", n: 12, seed: "tour" } });
if (made.status >= 300) throw new Error(`practice invoices: ${made.status} ${JSON.stringify(made.json).slice(0, 300)}`);
const guestIn = await c.req("POST", "/v1/auth/guest", {}), guest = guestIn.json as { session?: string };
if (!guest.session) fail(`the demo company does not open: ${guestIn.status} ${JSON.stringify(guestIn.json).slice(0, 200)}`);
c.env.origin = ORIGIN; c.env.rpId = "localhost";
// The pilot's three agents hold a card each, issued under the CFO's policy, and the page may read the sandbox.
{
  const db = new TenantDb(c.env.sql, pilot.id), top = (await c.env.sql.first<{ n: number }>("SELECT COALESCE(MAX(seq), 0) AS n FROM audit_rows WHERE tenant_id = ?", [pilot.id]))!.n;
  await db.apply([["sourcing", "30.00 / 100.00", "1902"], ["support", "60.00 / 150.00", "6203"], ["treasury", "25.00 / 50.00", "4417"]].map(([agent, limits, last4], i) =>
    db.insert("audit_rows", { seq: Number(top) + 1000 + i, ts: new Date(Date.now() - 86_400_000 * 3).toISOString(), actor: agent!, event: "card.issued", subject: agent!, payload_json: JSON.stringify({ agent, last4, limits, currency: "EUR", nickname: `${agent} agent: software` }), prev_hash: "0", row_hash: String(i) })));
  // Treasury's card is the company's own and was frozen; Sourcing's last purchase was one cent over its limit.
  await sandbox.fetchImpl("https://api.sandbox.airwallex.com/api/v1/simulation/issuing/create", { method: "POST", body: JSON.stringify({ card_id: refused, transaction_amount: 30.01, merchant_info: "Taplist" }) });
  await c.req("GET", "/v1/cards", { key: pilot.session });
  const iso = new Date().toISOString();
  await c.env.sql.run("INSERT INTO agent_cards (tenant_id, agent, card_id, last4, status, per_tx_cents, monthly_cents, created_at, updated_at, action_sha256) VALUES (?, 'treasury', ?, '4417', 'INACTIVE', 2500, 5000, ?, ?, 'tour') ON CONFLICT(tenant_id, agent) DO UPDATE SET card_id = excluded.card_id, status = 'INACTIVE', last4 = '4417'", [pilot.id, frozen, iso, iso]);
  await c.env.sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES ('awx_cards', 'on', ?) ON CONFLICT(key) DO UPDATE SET value = 'on'", [new Date().toISOString()]);
}
/** "wrong": the cloud answers every read of a page with an error, after the session is open. */
const KEEPS = /^\/v1\/(me|auth|company|config|changes)/;
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const x of req) chunks.push(x as Buffer);
  const path = req.url!.split("?")[0]!;
  const r = req.headers["x-tour-wrong"] && path.startsWith("/v1/") && !KEEPS.test(path)
    ? Response.json({ error: "The records could not be read just now." }, { status: 503 })
    : await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((done) => server.listen(PORT, "127.0.0.1", () => done()));

/** What is measured on a screen, in the page (its own frames too). */
const MEASURE = `(() => {
  const out = [], seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && e.checkVisibility(); };
  let logos = 0, cards = 0;
  for (const i of document.images) {
    if (!seen(i) || !i.naturalWidth || i.matches(".dk-qri, .qr")) continue;
    logos++;
    const s = getComputedStyle(i), r = i.getBoundingClientRect(), n = i.naturalWidth / i.naturalHeight;
    const w = i.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight), h = i.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom);
    const fits = s.objectFit === "contain" || s.objectFit === "scale-down" || s.objectFit === "none";
    if (!fits && Math.abs(w / h / n - 1) > .03) out.push("squashed: " + (i.alt || i.className || i.src.slice(0, 60)) + " " + Math.round(w) + "x" + Math.round(h) + ", its own shape is " + n.toFixed(2));
    const drawn = fits ? Math.min(h, w / n) : h;
    if (drawn < 8) out.push("too small to read: " + (i.alt || i.className) + " is " + drawn.toFixed(1) + " px high");
  }
  for (const k of document.querySelectorAll(".acard, .pcbk, .nocard")) {
    if (!seen(k)) continue;
    cards++;
    const w = k.offsetWidth, h = k.offsetHeight;
    if (Math.abs(w / h - 1.586) > .02) out.push("a card of " + w + "x" + h + " is not 1.586");
    if (w > 421) out.push("a card " + w + " px wide");
    if (/\\d{5,}|(\\d{4}[ \\u00a0]){2,}/.test(k.textContent)) out.push("a card shows more than four digits");
  }
  return { out, logos, cards, over: document.documentElement.scrollWidth - innerWidth };
})()`;

const invoiceOf = async (id: string) => (await c.env.sql.first<{ id: string }>("SELECT id FROM invoices WHERE tenant_id = ? ORDER BY CASE status WHEN 'needs_review' THEN 1 ELSE 0 END, id LIMIT 1", [id]))?.id;
let logos = 0, cards = 0, screens = 0;
async function walk(browser: Browser, company: string, width: number, scheme: "light" | "dark") {
  const t: TestTenant = company === "empty" ? empty : pilot, phone = width < 600, demo = company === "demo";
  const token = demo ? guest.session : t.session;
  if (!token) { fail(`${company}: no session`); return; }
  const height = phone ? 844 : 900, exp = Date.now() + 14 * 60_000;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, colorScheme: scheme, reducedMotion: "reduce", locale: "en-GB", ...(phone ? { isMobile: true, hasTouch: true } : {}), ...(company === "wrong" ? { extraHTTPHeaders: { "x-tour-wrong": "1" } } : {}) });
  await ctx.route((u) => !u.toString().startsWith(ORIGIN), (r) => r.abort());
  const page: Page = await ctx.newPage();
  let at = "";
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(`${at} ${String(e.stack ?? e).slice(0, 300)}`));
  const tenantId = demo ? "t_demo_company" : t.id, inv = await invoiceOf(tenantId);
  await page.addInitScript(([k, s]) => { try { sessionStorage.setItem(k!, s!); } catch { /* the invoice's own sandboxed frame has no storage */ } }, ["purser.cloud.session", JSON.stringify(demo ? { token, exp, slug: "purser-demo", guest: true } : { token, exp, slug: company === "empty" ? "molen-de-hoop" : "bakkerij-vos" })]);
  for (const route of ROUTES) {
    if (route === "invoice" && !inv || demo && ["sandbox", "pilot"].includes(route)) continue;
    if (route.startsWith("card-") && company !== "pilot") continue;
    if (company === "wrong" && (CARD[route] || ["ask", "invoice", "card-phone"].includes(route))) continue;
    at = `${company} ${route} ${width} ${scheme}`;
    try {
      await page.setViewportSize({ width, height });
      if (route === "card-phone") {
        // The read-only view a phone opens from the QR: no script, the same card, turned by a checkbox.
        const made = await fetch(`${ORIGIN}/v1/agents/support/phone-card/link`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", origin: ORIGIN }, body: "{}" });
        const { url } = await made.json() as { url: string };
        await page.goto(url); await page.focus(".pcard-c"); await page.keyboard.press("Space"); await page.waitForTimeout(100);
        if (!(await page.locator(".pcard-c").isChecked())) fail(`${at}: the space bar does not turn the card`);
        const m = await page.evaluate(MEASURE) as { out: string[]; cards: number; over: number }; cards += m.cards; screens++;
        for (const o of m.out) fail(`${at}: ${o}`);
        if (m.over > 0) fail(`${at}: ${m.over} px wider than the screen`);
        if (shots) { await page.screenshot({ path: join(shots, `${company}-${route}-back-${width}-${scheme}.png`) }); await page.keyboard.press("Space"); await page.screenshot({ path: join(shots, `${company}-${route}-${width}-${scheme}.png`) }); }
        await page.goto("about:blank"); continue;
      }
      await page.goto(`${ORIGIN}/#/${route === "invoice" ? `invoices/${inv}` : CARD[route] ? "agents" : route === "ask" ? "overview" : route}`);
      await page.waitForSelector("main .skel", { state: "detached", timeout: 15_000 });
      await page.locator("main :is(h1, h2, h3, b)").first().waitFor({ timeout: 8_000 });
      await page.waitForTimeout(300);
      if (await page.locator("body.signin, #passkey").count()) throw new Error("the sign-in page, not the company's");
      if (CARD[route]) {
        const row = page.locator(`tr#roster-${CARD[route]}`).first();
        if (!(await row.count())) continue;
        await row.locator("button").first().click(); await page.waitForSelector("dialog[open]"); await page.waitForTimeout(400);
        const card = page.locator("dialog[open] .pcard-b");
        if ((await card.count()) !== (route === "card-none" ? 0 : 1)) fail(`${at}: ${await card.count()} cards in the panel`);
        if (route === "card-none" && !(await page.locator("dialog[open] .nocard").isVisible())) fail(`${at}: no empty place where a card would be`);
        if (route === "card-frozen" && !(await page.locator("dialog[open] .acard.frozen .ac-frost").count())) fail(`${at}: a frozen card without frost`);
        if (route === "card-declined" && !/30\.01/.test(await page.locator("dialog[open] .dk-no").innerText())) fail(`${at}: the refused purchase is not said under the card`);
        if (route === "card-back") {
          await card.focus(); await page.keyboard.press("Enter"); await page.waitForTimeout(100);
          const heard = await card.evaluate((b) => [b.getAttribute("aria-pressed"), b.getAttribute("aria-label"), document.getElementById(b.getAttribute("aria-describedby")!)?.textContent]);
          if (heard[0] !== "true" || !/6203/.test(heard[1]!) || !/60\.00.*150\.00.*software/.test(heard[2]!)) fail(`${at}: turned by the keyboard it says ${JSON.stringify(heard)}`);
        }
      }
      if (route === "ask") { await page.click("#pask-fab, .pask-open", { timeout: 4000 }); await page.waitForTimeout(900); }
      const whole = CARD[route] ? await page.evaluate("(() => { const d = document.querySelector('dialog[open] .dk-db'); return d ? d.scrollHeight + 120 : 0; })()") as number : route === "ask" ? 0 : await page.evaluate("document.documentElement.scrollHeight") as number;
      if (whole > height) { await page.setViewportSize({ width, height: Math.min(whole, 7000) }); await page.waitForTimeout(route === "invoice" ? 1200 : 200); }
      screens++;
      for (const f of page.frames()) {
        const m = await f.evaluate(MEASURE).catch(() => null) as { out: string[]; logos: number; cards: number; over: number } | null;
        if (!m) continue;
        logos += m.logos; cards += m.cards;
        for (const o of m.out) fail(`${at}: ${o}`);
        if (f === page.mainFrame() && m.over > 0) fail(`${at}: ${m.over} px wider than the screen`);
      }
      const html = await page.content();
      if (html.includes(PAN) || new RegExp(`\\b${CVV}\\b`).test(await page.evaluate("document.body.innerText") as string)) fail(`${at}: shows a card's number or its CVV`);
      if (shots) await page.screenshot({ path: join(shots, `${company}-${route}-${width}-${scheme}.png`) });
      if (CARD[route] || route === "ask") { await page.keyboard.press("Escape"); await page.goto("about:blank"); }
    } catch (e) { fail(`${at}: ${String(e).slice(0, 220)}`); if (shots) await page.screenshot({ path: join(shots, `zz-${company}-${route}-${width}-${scheme}.png`) }).catch(() => {}); }
  }
  for (const e of new Set(errors)) fail(`${company} ${width} ${scheme}: console error ${e.slice(0, 240)}`);
  await ctx.close();
}
const began = performance.now(), browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const jobs = COMPANIES.flatMap((co) => WIDTHS.flatMap((w) => SCHEMES.map((s) => () => walk(browser, co, w, s))));
await Promise.all(Array.from({ length: 4 }, async () => { for (let j = jobs.shift(); j; j = jobs.shift()) await j(); }));
await browser.close(); server.close(); c.close();
if (!process.env.ROUTES && !process.env.ONLY && (!logos || !cards)) fail(`nothing was measured: ${logos} logos, ${cards} cards`);
console.log(`${screens} screens, ${logos} pictures and ${cards} cards measured in ${Math.round((performance.now() - began) / 1000)} s`);
console.log(failed ? `pilot-tour: ${failed} failed` : "pilot-tour: all passed");
process.exit(failed ? 1 : 0);
