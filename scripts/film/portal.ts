// The pilot's real screens for the film, photographed from this computer's own copy with made-up data (test money).
// One function per screen (SHOTS): when a screen gets a new look, run this again, or only its name.
// Run: npx tsx scripts/film/portal.ts <out dir> phone|desk [en|nl] [name ...]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { testCloud } from "../../test/support/cloud.js";
import { termsHash } from "../../src/lib/terms.js";
import { makePasskey, onWelcome } from "../../test/browser/pilotEnter.js";

const [out = "film-shots", form = "phone", lang = "en", ...only] = process.argv.slice(2), phone = form === "phone", nl = lang === "nl";
mkdirSync(out, { recursive: true });
// One clock for this process and the cloud, which can be moved past the waiting time.
let ahead = 0; const RealDate = Date;
globalThis.Date = class extends RealDate { constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(RealDate.now() + ahead); } static override now() { return RealDate.now() + ahead; } } as DateConstructor;
const c = testCloud({ engine: true, secureDefaults: true }), PORT = 9900 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
c.clock.now = new Date();
c.env.engine = nodeEngines({ sql: c.env.sql, blobs: c.env.blobs, rpId: "localhost", origin: ORIGIN });
const t = await c.tenant("your-company", { pilot: true, bare: true });
c.env.origin = ORIGIN; c.env.rpId = "localhost";
await c.env.sql.run("UPDATE tenants SET name = ? WHERE id = ?", [nl ? "uw bedrijf" : "your company", t.id]);
const asset = c.env.asset!;
c.env.asset = async (path) => path === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : path === "/assets/mona-sans.woff2" ? new Response(readFileSync("src/ui/mona-sans.woff2")) : asset(path);
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = []; for await (const x of req) chunks.push(x as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((done) => server.listen(PORT, "127.0.0.1", () => done()));
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 800 } : { width: 1440, height: 900 }, deviceScaleFactor: phone ? 4 : 3, isMobile: phone, hasTouch: phone, locale: nl ? "nl-NL" : "en-GB", colorScheme: process.env.FILM_NIGHT ? "dark" : "light", reducedMotion: "reduce" });
await ctx.route((u) => !u.toString().startsWith(ORIGIN), (r) => r.abort());
// A passkey as an ordinary phone makes it (ES256), so that the second, post-quantum key is a key of its own.
await ctx.addInitScript(() => { const make = navigator.credentials.create.bind(navigator.credentials); navigator.credentials.create = (o) => { if (o?.publicKey) o.publicKey.pubKeyCredParams = o.publicKey.pubKeyCredParams.filter((p) => p.alg === -7); return make(o); }; });
const page: Page = await ctx.newPage(), cdp = await ctx.newCDPSession(page);
await cdp.send("WebAuthn.enable");
await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", ctap2Version: "ctap2_1", hasPrf: true, transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });

const go = async (hash: string, wait: string) => { await page.goto(`${ORIGIN}/#/${hash}`); await page.locator(wait).first().waitFor({ timeout: 20_000 }); await page.waitForTimeout(900); };
const places: Record<string, unknown> = {};
const answer = (path: RegExp) => page.waitForResponse((r) => path.test(new URL(r.url()).pathname) && r.request().method() === "POST", { timeout: 40_000 });
/** On the phone the whole page in one tall picture without the bars that stay put; at a desk what the window shows. */
const photo = async (name: string) => {
  if (only.length && !only.includes(name)) return;
  await page.evaluate(() => { scrollTo(0, 0); (document.activeElement as HTMLElement | null)?.blur(); }); await page.waitForTimeout(250);
  await page.screenshot({ path: join(out, `${form}-${name}.png`) });
  // Where the film's camera goes: the seal's place and the buttons, in parts of the window.
  places[name] = await page.evaluate(() => Object.fromEntries(([["seal", "[data-purser-seal], #pay svg, .td-r svg"], ["button", "#td-need .btn, #pay .btn"], ["title", "main h1"], ["follow", ".fm, #follow, main .card"]] as const).map(([k, q]) => { const e = [...document.querySelectorAll(q)].find((x) => x.checkVisibility()); if (!e) return [k, null]; const r = e.getBoundingClientRect(); return [k, [r.left / innerWidth, r.top / innerHeight, r.right / innerWidth, r.bottom / innerHeight]]; })));
  if (phone) await page.screenshot({ path: join(out, `${form}-${name}-tall.png`), fullPage: true });
  console.log(form, name);
};
const typeIn = async (no: string, price: string, iban: string, bic: string) => {
  const token = await page.evaluate(() => (JSON.parse(sessionStorage.getItem("purser.cloud.session")!) as { token: string }).token), day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const r = await c.req("POST", "/v1/sandbox/invoices", { key: token, headers: { origin: ORIGIN }, body: { supplier: { name: "Bergtex Textil GmbH", iban, bic, country: "DE", vat_id: "DE123456789", language: "en" }, invoice_no: no, issue_date: day(0), due_date: day(14), currency: "EUR", vat_case: "intra_eu", lines: [{ description: "Cotton twill, 100 m", quantity: 1, unit_price: price }] } });
  if (r.status !== 201) throw new Error(`${r.status} ${JSON.stringify(r.json)}`); return (r.json.invoice as { id: string }).id;
};
try {
  await page.goto(`${ORIGIN}/#/start?c=your-company&k=${t.starter}${nl ? "&l=nl" : ""}`); await onWelcome(page); await makePasskey(page); await page.waitForTimeout(600); await photo("welcome");
  await go("sandbox", `button:has-text('${nl ? "Genereer" : "Generate"}')`); const made = answer(/sandbox\/generate$/); await page.click(`button:has-text('${nl ? "Genereer" : "Generate"}')`); await made; await page.waitForSelector(".note-ok", { timeout: 40_000 });
  const start = await page.locator("#sbx-first").getAttribute("href");
  const trick = await typeIn("BTX-2026-22", "2380.00", "DE44500105175407324931", "INGDDEFFXXX"), big = await typeIn("BTX-2026-21", "1850.00", "DE89370400440532013000", "COBADEFFXXX");
  await go("invoices", "a[href^='#/invoices/AP-']"); await photo("invoices");
  await go(`invoices/${trick}`, "main .card:visible"); await photo("held");
  // The small practice payment, signed and paid: the page that follows the money.
  await page.goto(`${ORIGIN}/${start}`); await page.waitForSelector("#pay .btn", { timeout: 20_000 }); await page.waitForTimeout(700); await page.click("#pay .btn"); await page.waitForSelector("#pay details.about-sign", { timeout: 30_000 });
  const first = answer(/passkey\/finish$/); await page.locator("#pay .btn:visible").first().click(); await first; await page.waitForTimeout(1200);
  const paid = answer(/\/approve$/); await page.locator("#pay .btn:visible").first().click(); await paid; await page.waitForTimeout(2500); await photo("paid");
  // The big one: it waits, and then it is signed.
  await go(`invoices/${big}`, "#pay .btn"); await page.click("#pay .btn"); await page.waitForSelector("#pay details.about-sign", { timeout: 30_000 }); await page.waitForTimeout(1200);
  // The pilot's second key: signed with Face ID and a post-quantum key together, so the seal has all its lines.
  const on = page.getByText(nl ? "Zet hem aan" : "Turn it on").first(); if (!process.env.FILM_ONE_KEY && await on.count()) { await on.click(); await page.getByRole("button", { name: nl ? "Post-kwantumbescherming toevoegen" : "Add post-quantum protection" }).first().click(); await page.waitForTimeout(3000); await go(`invoices/${big}`, "#pay .btn"); await page.waitForTimeout(1200); }
  await photo("sign");
  await go("overview", "main .card, main h1"); await photo("home");
  await go(`invoices/${big}`, "#pay .btn"); await page.waitForTimeout(800); const signed = answer(/\/approve$/); await page.locator("#pay .btn:visible").first().click(); const s = await signed, id = /proposals\/([^/]+)\/approve/.exec(s.url())![1]!, until = (await s.json() as { cooldown_until: string }).cooldown_until; await page.waitForTimeout(2500); await photo("signed");
  // Let go, past the waiting time: paid, booked, and its page follows the money.
  await go(`invoices/${big}`, "#held-look"); await page.click("#held-look"); await page.waitForTimeout(1500);
  const free = page.waitForResponse((r) => /\/release$/.test(new URL(r.url()).pathname) && r.request().method() === "POST" && r.status() !== 403, { timeout: 40_000 }); await page.click("#held-yes"); await free;
  ahead += Date.parse(until) - Date.now() + 5_000; c.clock.now = new Date();
  const key = await page.evaluate(() => (JSON.parse(sessionStorage.getItem("purser.cloud.session")!) as { token: string }).token), gone = await c.req("POST", `/v1/engine/proposals/${id}/retry`, { key, headers: { origin: ORIGIN } }); console.log("paid", gone.status);
  await page.goto(`${ORIGIN}/#/overview`); await page.reload(); await go(`invoices/${big}`, "a.back"); await page.waitForTimeout(1200); await photo("done");
  // The payment's own fingerprint: the film's pen draws the seal of exactly this payment.
  places.sha = /"terms_sha256":"([0-9a-f]{64})"/.exec(JSON.stringify((await c.req("GET", `/v1/engine/proposals/${id}`, { key, headers: { origin: ORIGIN } })).json))?.[1] ?? null; console.log("seal", places.sha);
  // And the fingerprint of the same terms with one cent more, by the repository's own function: what a changed amount would be.
  const kept = (await c.env.engine!(t.id).terms(id))!.terms, more = JSON.parse(JSON.stringify(kept).replaceAll(/"1850\.00"/g, '"1850.01"').replaceAll(/"185000"/g, '"185001"')) as typeof kept;
  if (termsHash(kept) !== places.sha || JSON.stringify(more) === JSON.stringify(kept)) throw new Error("the terms do not hash to the seal, or no amount was found"); places.terms = kept; places.asked = termsHash(more); console.log("one cent more", places.asked);
  // Its note, large: the page's own element, over the whole window for one picture.
  if (!phone) { await page.evaluate(() => { const n = document.querySelector<HTMLElement>(".purser-note")!; document.body.append(n); n.classList.add("film-note"); Object.assign(n.style, { position: "fixed", left: "0", top: "0", width: "1400px", maxWidth: "none", zIndex: "99999", margin: "0" }); }); await page.waitForTimeout(2500); await page.locator(".film-note").screenshot({ path: join(out, "desk-note.png") }); await page.reload(); await page.waitForTimeout(800); }
  await go("books", "main .card:visible"); await photo("books");
  await go("exit", ".xr-meta"); await photo("report");
} catch (e) { console.log("stopped at", page.url().replace(/k=pck_\S+/, "k=…"), String(e).slice(0, 600)); await page.screenshot({ path: join(out, `${form}-zz.png`) }); process.exitCode = 1; }
if (!only.length) writeFileSync(join(out, `${form}.json`), JSON.stringify(places));
await browser.close(); server.close(); c.close(); process.exit();
