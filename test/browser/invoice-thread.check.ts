// An invoice's thread in Chromium: one thread on the page, each step at its own address, the keyboard, a phone where the
// button to sign stays in sight, and no passkey asked by looking. Run: npx tsx test/browser/invoice-thread.check.ts [dir]
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { ORIGIN as TEST_ORIGIN, RP, testCloud } from "../support/cloud.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const c = testCloud({ engine: true });
c.clock.now = new Date();
const t = await c.tenant("veldhoven-bikes", { pilot: true });
const key = t.session;
await c.env.sql.run("UPDATE tenants SET name='Veldhoven Bikes' WHERE id=?", [t.id]);
await c.req("POST", "/v1/company", { key, body: { language: "en" } });
await c.req("POST", "/v1/sandbox/generate", { key, body: { pack: "mixed", n: 14 } });
// This person's approval key, so the page's button signs instead of setting one up.
const phone = new FakeAuthenticator("platform");
const start = await c.req("POST", "/v1/engine/passkey/start", { key });
await c.req("POST", "/v1/engine/passkey/finish", { key, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: TEST_ORIGIN, rpId: RP }) } });
type Item = { id: string; status: string; vendor: string; invoice_no: string; total: string; currency: string; issue_date: string; due_date: string };
const items = async () => (await c.req("GET", "/v1/engine/invoices", { key })).json.items as Item[];
const ready = (await items()).filter((i) => i.status === "ready");
const waits = ready[0]!;
await c.req("POST", `/v1/engine/invoices/${waits.id}/pay`, { key, body: {} });
await c.env.engine!(t.id).sync();

const PORT = 8700 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
c.env.origin = ORIGIN; c.env.rpId = "localhost";
const asset = c.env.asset!;
c.env.asset = async (p) => (p === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : asset(p));
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const x of req) chunks.push(x as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch();

async function open(w: number, scheme: "light" | "dark"): Promise<{ p: Page; go(id: string): Promise<void>; errors: string[]; close(): Promise<void> }> {
  const phoneWide = w < 600, ctx = await browser.newContext({ viewport: { width: w, height: phoneWide ? 844 : 900 }, colorScheme: scheme, isMobile: phoneWide, hasTouch: phoneWide, reducedMotion: "reduce", deviceScaleFactor: shots ? 2 : 1 });
  const p = await ctx.newPage(), errors: string[] = [];
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  p.on("pageerror", (e) => errors.push(String(e)));
  await p.addInitScript(() => { (window as unknown as { asked: number }).asked = 0; const real = navigator.credentials.get.bind(navigator.credentials); navigator.credentials.get = async (o) => { (window as unknown as { asked: number }).asked++; return real(o); }; });
  await p.goto(`${ORIGIN}/`);
  await p.evaluate((s) => sessionStorage.setItem("purser.cloud.session", JSON.stringify(s)), { token: key, exp: Date.now() + 9e5, slug: "veldhoven-bikes" });
  return { p, errors, close: () => ctx.close(), go: async (id) => { await p.goto(`${ORIGIN}/#/invoices/${id}`); await p.reload(); await p.waitForSelector("#pay :is(dl.read, .btn)"); await p.waitForTimeout(400); } };
}

// A step has its own address, the keyboard walks the six steps, and none of it asks for a passkey.
const STEPS = ["invoice", "checked", "signed", "paid", "booked", "proof"];
await Promise.all([1440, 390, 360].map(async (w) => {
  const { p, errors, close } = await open(w, "light"), at = `${w}`;
  const go = async (hash: string) => { await p.goto(`${ORIGIN}/${hash}`); await p.reload(); await p.waitForSelector("#thread"); await p.waitForTimeout(300); };
  const chosen = () => p.evaluate((wide) => { const e = document.querySelector<HTMLElement>(wide ? '#thread [role="tab"][aria-selected="true"]' : '#thread-rows button[aria-expanded="true"]'); return e?.dataset.step ?? e?.textContent ?? ""; }, w > 700);
  const base = `#/invoices/${waits.id}`;
  await go(base);
  ok(await p.locator("#thread").count() === 1 && await p.locator("ol.trail").count() === 0, `${at}: one thread on the page, and no second row of steps`);
  ok(/50px/.test(await p.$eval("#pay", (e) => getComputedStyle(e).boxShadow)) && await p.locator(".lift").count() === 1, `${at}: the payment that waits is the one lifted sheet`);
  if (w > 700) {
    ok((await chosen()) === "signed", `${at}: it opens at the step that needs this person`);
    await p.focus('#thread [role="tab"][aria-selected="true"]');
    await p.keyboard.press("ArrowRight");
    ok((await chosen()) === "paid" && (await p.evaluate(() => (document.activeElement as HTMLElement).dataset.step)) === "paid" && p.url().endsWith(`${base}/paid`), `${at}: the arrow key moves to the next step, with the focus and the address`);
    await p.keyboard.press("Home"); ok((await chosen()) === "invoice", `${at}: Home goes to the first`);
    await p.keyboard.press("End"); ok((await chosen()) === "proof", `${at}: End goes to the last`);
    await p.keyboard.press("Tab"); ok((await p.evaluate(() => document.activeElement?.id)) === "step-panel", `${at}: Tab goes on to the panel, not through all six`);
    for (const s of STEPS) { await go(`${base}/${s}`); ok((await chosen()) === s && await p.locator("#pay .acts .btn.sign").isEnabled(), `${at}: ${s} has its own address, and the payment can still be signed there`); }
  } else {
    ok(!(await p.locator("#thread-rows").isVisible()) && await p.locator(".signbar .btn").isVisible(), `${at}: the steps wait behind one line, and the button to sign is in sight`);
    await p.focus(".tc-all"); await p.keyboard.press("Enter");
    ok(await p.locator("#thread-rows button").count() === 6 && await p.locator("#thread-rows").isVisible(), `${at}: Enter opens the six steps`);
    await go(`${base}/invoice`);
    ok(await p.locator("#thread-rows").isVisible() && /Invoice/.test(await chosen()), `${at}: a step's address opens it`);
  }
  const fold = p.locator("details.inv-rest"); ok(!(await fold.evaluate((d) => (d as HTMLDetailsElement).open)), `${at}: everything on record is one closed line`);
  await p.focus("details.inv-rest > summary"); await p.keyboard.press("Enter");
  ok(await p.locator("#happened li").first().isVisible(), `${at}: Enter opens it, with what happened first`);
  await go(`${base}/nonsense`);
  ok(await p.locator("#pay .acts .btn.sign").isEnabled(), `${at}: an address with no such step opens the invoice`);
  ok((await p.evaluate(() => (window as unknown as { asked: number }).asked)) === 0, `${at}: no passkey was asked`);
  const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(over <= 0, `${at}: no wider than the screen`);
  ok(errors.length === 0, `${at}: no console errors ${errors.join(" | ").slice(0, 300)}`);
  if (shots) await p.screenshot({ path: join(shots, `thread-${w}.png`) });
  await close();
}));
// Suppliers with the keyboard alone: the tabs, the search, a seal that opens its payment; and in Dutch on 360 px a count
// line that breaks only between two counts.
await Promise.all([1440, 390].map(async (w) => {
  const { p, errors, close } = await open(w, "light"), at = `suppliers, ${w}`, rows = () => p.locator(".fr-table tbody tr").count();
  await p.goto(`${ORIGIN}/#/suppliers`); await p.reload(); await p.waitForSelector(".fr-table .fr-seal");
  const all = await rows(), tab = async () => p.evaluate(() => document.querySelector('.fr-tabs [aria-pressed="true"]')?.textContent ?? "");
  // On a phone the table is a list without heads: nothing the keyboard can reach may be out of sight.
  const hidden = await p.evaluate(() => [...document.querySelectorAll<HTMLElement>("#view :is(a[href], button, input, summary)")].filter((e) => { if (!e.getClientRects().length || getComputedStyle(e).visibility === "hidden") return false; const r = e.getBoundingClientRect(); for (let n = e.parentElement; n && n.id !== "view"; n = n.parentElement) { const b = n.getBoundingClientRect(), s = getComputedStyle(n); if (s.clipPath !== "none" || (s.overflow === "hidden" && (r.right <= b.left || r.left >= b.right || r.bottom <= b.top || r.top >= b.bottom))) return true; } return r.width < 2 || r.height < 2; }).map((e) => e.textContent));
  ok(hidden.length === 0, `${at}: nothing out of sight takes the focus (${hidden.join(", ")})`);
  await p.focus(".fr-find input"); await p.keyboard.press("Tab"); await p.keyboard.press("Tab"); await p.keyboard.press("Tab"); await p.keyboard.press("Enter");
  ok(/^Stopped/.test(await tab()) && (await tab()).endsWith(String(await rows())) && (await rows()) > 0, `${at}: Tab and Enter choose Stopped (${await rows()} of ${all})`);
  ok(await p.evaluate(() => { const e = document.activeElement as HTMLElement, o = getComputedStyle(e); return e.matches(".fr-tabs button") && (o.outlineStyle !== "none" || o.boxShadow !== "none"); }), `${at}: the focus stays there, and is seen`);
  for (let n = 0; n < 10 && !(await p.evaluate(() => document.activeElement?.matches(".fr-seal"))); n++) await p.keyboard.press("Tab");
  const seal = await p.evaluate(() => { const e = document.activeElement as HTMLAnchorElement; return [e.className, e.getAttribute("aria-label") ?? "", e.hash]; });
  ok(seal[0] === "fr-seal" && /^\S+, .*\d: .*(Invoice|Checked)/.test(seal[1]!), `${at}: a seal says its payment and its state in words (${seal[1]})`);
  await p.keyboard.press("Enter"); await p.waitForSelector("#thread");
  ok(new URL(p.url()).hash === seal[2], `${at}: Enter on it opens that payment`);
  ok(errors.length === 0, `${at}: no console errors ${errors.join(" | ").slice(0, 300)}`);
  await close();
}));
{
  await c.req("POST", "/v1/company", { key, body: { language: "nl" } });
  const { p, close } = await open(360, "light"); await p.evaluate(() => localStorage.setItem("purser.cloud.language", "nl"));
  await p.goto(`${ORIGIN}/#/suppliers`); await p.reload(); await p.waitForSelector(".fr-table .fr-seal");
  // The longest line a supplier can have here, in the page's own words.
  const cut = await p.evaluate(() => { const e = document.querySelector<HTMLElement>(".fr-who div > span")!; e.textContent = e.textContent!.replace(/\d+/g, "128"); const r = document.createRange(), t = e.firstChild!; let bad = "", from = 0; for (const part of t.textContent!.split(", ")) { r.setStart(t, from); r.setEnd(t, from + part.length); if (r.getClientRects().length > 1) bad = part; from += part.length + 2; } return [bad, t.textContent!, document.documentElement.scrollWidth - innerWidth] as const; });
  ok(/tegengehouden/.test(cut[1]) && cut[0] === "" && cut[2] <= 0, `suppliers, 360 in Dutch: no count is cut in two (${cut[1]})`);
  await close();
}
// A signed payment whose proposal is read late, after the reader went on to another invoice: its note and its seal stay off
// that page (cloud/src/consoleUi.ts drawNote).
{
  const there = (await c.req("GET", "/v1/engine/invoices", { key })).json.items as (Item & { proposal: { id: string; terms_sha256: string; challenge: string } | null })[], ask = there.find((i) => i.id === waits.id)!.proposal!;
  // This script's own requests carry the test address, the browser's this server's.
  c.env.origin = TEST_ORIGIN; c.env.rpId = RP;
  let other: Item | undefined;
  for (const i of ready.slice(1)) { const r = await c.req("POST", `/v1/engine/invoices/${i.id}/pay`, { key, body: {} }), st = (r.json.proposal as { status?: string } | undefined)?.status; if (st === "PENDING_APPROVAL") { other = i; break; } }
  if (!other) throw new Error("no second invoice that waits for a signature");
  const signed = await c.req("POST", `/v1/engine/proposals/${ask.id}/approve`, { key, body: { terms_sha256: ask.terms_sha256, credential: phone.sign({ challenge: ask.challenge, origin: TEST_ORIGIN, rpId: RP, counter: 1 }) } });
  c.env.origin = ORIGIN; c.env.rpId = "localhost"; await c.env.engine!(t.id).sync();
  ok(signed.status === 200 && (await items()).find((i) => i.id === waits.id)!.status === "paid", `left behind: the first one is signed and paid (${signed.status})`);
  const { p, close } = await open(1440, "light"); let hold = true; const late: (() => void)[] = [];
  await p.route(`**/v1/engine/proposals/${ask.id}`, async (r) => { if (hold) await new Promise<void>((go) => late.push(go)); await r.continue(); });
  await p.goto(`${ORIGIN}/#/invoices/${waits.id}`); await p.reload(); await p.waitForSelector("details.inv-rest"); await p.waitForTimeout(300);
  hold = false; await p.evaluate((h) => { location.hash = h; }, `#/invoices/${other.id}`); await p.waitForSelector("#pay-seal"); await p.waitForSelector("#thread"); await p.waitForTimeout(500);
  const seen = () => p.evaluate(() => JSON.stringify([document.querySelector("#view")!.textContent, document.querySelectorAll(".note-at").length, document.querySelectorAll("#pay-seal").length, document.title])), before = await seen();
  ok(late.length > 0 && before.includes(other.invoice_no), `left behind: ${late.length} answers wait, and the other invoice is open`);
  for (const go of late) go(); await p.waitForTimeout(700);
  ok(await seen() === before, "left behind: an answer that comes late changes nothing of the invoice that is open");
  await close();
}
await browser.close(); server.close(); c.close();
console.log(failed ? `\ninvoice thread check: ${failed} problem(s)` : "\ninvoice thread check passes");
process.exit(failed ? 1 : 0);
