// What the Caseworker worked out (cloud/src/consoleCase.ts) in Chromium, against the real routes and engine on a made-up company: an order
// with part of its goods in, one whose number is written otherwise, the same bill twice, one the supplier has to be asked about, and Home.
// Laptop, phone and 320 px, light and dark, Dutch and English; the presses with the keyboard too. Nothing wider than its screen, no control
// under 44 px, no words under 16 px. Run: npx tsx test/browser/casework.check.ts [screenshot dir]
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { ibanSha } from "../../src/agents/invoice.js";
import type { InvoiceView } from "../../cloud/src/engine/api.js";
import type { DB } from "../../src/db/open.js";
import { pdfOf } from "../fakes/pdf.js";
import { caseText, SUPPLIERS, type CaseBill, type Who } from "../support/caseWorld.js";
import { testCloud } from "../support/cloud.js";

const shots = process.argv[2] ?? ""; if (shots) mkdirSync(shots, { recursive: true });
let failed = 0; const ok = (c: unknown, what: string) => { if (c) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
// Wednesday 30 December 2026, half past nine in Amsterdam.
const RealDate = Date, now = RealDate.parse("2026-12-30T08:30:00Z");
class Then extends RealDate { constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(now); } static override now() { return now; } }
globalThis.Date = Then as DateConstructor;
const ledgers = new Map<string, DB>(), c = testCloud({ engine: true, onLedger: (t, db) => { ledgers.set(t, db); } }); c.clock.now = new Date(now);
const A = await c.tenant("kade"); await c.env.sql.run("UPDATE tenants SET name = 'Kade Buitensport' WHERE id = ?", [A.id]); await c.env.sql.run("UPDATE users SET display_name = 'Sanne Vos' WHERE tenant_id = ?", [A.id]);
await c.env.engine!(A.id).status(); const db = ledgers.get(A.id)!;
for (const k of Object.keys(SUPPLIERS) as Who[]) { const s = SUPPLIERS[k]; if (!db.prepare("SELECT 1 FROM beneficiaries WHERE name = ?").get(s.name)) db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES (?, ?, ?, ?, ?, 'EUR', 'SWIFT')").run(`ben_${k}`, s.name, s.iban.slice(-4), ibanSha(s.iban), s.bic); }
const E = c.env.engine!(A.id), person = "Sanne Vos", order = async (po_no: string, who: Who, amount: string, received?: string) => { await E.recordOrder({ person, do: "add", po_no, vendor: SUPPLIERS[who].name, currency: "EUR", amount }); if (received) await E.recordOrder({ person, do: "receive", po_no, amount: received }); };
const put = async (b: CaseBill): Promise<string> => (await E.upload({ bytes: new Uint8Array(await pdfOf(caseText(b))), filename: `${b.no}.pdf` })).invoice!.id;
await order("PO-118", "hout", "500.00", "400.00"); await order("PO-204", "staal", "1250.00", "1250.00"); await order("PO-31", "lager", "320.00", "320.00");
const id = { part: await put({ who: "hout", no: "HL-2026-41", total: "500.00", more: ["Your order: PO-118"] }), link: await put({ who: "staal", no: "SM-880", total: "1250.00", more: ["Order no. 204"] }), first: await put({ who: "druk", no: "DV-2026-77", total: "242.00" }), twice: await put({ who: "druk", no: "DV/2026/77", total: "242.00", issued: "2026-12-22" }), ask: await put({ who: "lager", no: "LN-2026-9", total: "410.00", more: ["Order: PO-31"] }) };
const view = async (x: string): Promise<InvoiceView> => (await E.invoice(x))!;
for (let n = 0; n < 200 && !(await Promise.all([id.part, id.link, id.twice, id.ask].map(view))).every((v) => v.case); n++) await new Promise((r) => setTimeout(r, 25));
await E.sync();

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
  const small = l.w < 600, ctx = await browser.newContext({ viewport: { width: l.w, height: l.h }, colorScheme: l.scheme, isMobile: small, hasTouch: small, reducedMotion: "reduce", deviceScaleFactor: shots && small ? 2 : 1, timezoneId: "Europe/Amsterdam" });
  await ctx.clock.setFixedTime(new RealDate(now));
  const p = await ctx.newPage(), errors: string[] = [];
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|pdfjs\.mjs/.test(m.text())) errors.push(m.text()); }); p.on("pageerror", (e) => errors.push(String(e)));
  await p.goto(`${origin}/`);
  await p.evaluate(([s, lang]) => { sessionStorage.setItem("purser.cloud.session", s!); localStorage.setItem("purser.cloud.language", lang!); localStorage.setItem("purser.cloud.ai", "1"); }, [JSON.stringify({ token: A.session, exp: now + 9e6, slug: "kade" }), l.lang] as const);
  return { p, ctx, errors };
}
const shot = async (p: Page, name: string, full = false) => { if (!shots) return; await p.waitForTimeout(250); await p.screenshot({ path: join(shots, `${name}.png`), fullPage: full }); };
const go = async (p: Page, path: string, wait: string) => { await p.goto(`${origin}/#${path}`); await p.reload(); await p.waitForSelector(wait, { timeout: 30_000 }); await p.evaluate(() => document.fonts.ready); };
const good = async (p: Page, what: string) => {
  const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(over <= 0, `${what}: no wider than the screen (${over})`);
  const low = await p.evaluate(() => [...document.querySelectorAll<HTMLElement>("#case button, #case summary, #case a")].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 43.5).map((e) => `${e.className}:${e.textContent?.slice(0, 20)}`)); ok(!low.length, `${what}: every control is 44 px or more ${low.join(" | ")}`);
  const tiny = await p.evaluate(() => [...document.querySelectorAll("#case *")].filter((e) => [...e.childNodes].some((x) => x.nodeType === 3 && x.textContent!.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.9).map((e) => `${e.className || e.tagName}:${e.textContent?.slice(0, 20)}`)); ok(!tiny.length, `${what}: no words under 16 px ${tiny.join(" | ")}`);
  const words = await p.locator("#case").evaluate((e) => e.textContent ?? ""); ok(!/undefined|NaN|\{\w+\}|null|[—–]/.test(words), `${what}: no empty words`);
  ok(await p.evaluate(() => document.querySelectorAll("#case .cw-b").length) <= 1, `${what}: one button`);
};
const inv = (x: string) => `/invoices/${x}`, B: Look = { w: 1440, h: 900, scheme: "light", lang: "nl" };
try {
  for (const l of [B, { ...B, scheme: "dark" }, { ...B, lang: "en" }, { w: 390, h: 844, scheme: "light", lang: "nl" }, { w: 390, h: 844, scheme: "dark", lang: "en" }, { w: 320, h: 640, scheme: "light", lang: "nl" }, { w: 320, h: 640, scheme: "dark", lang: "nl" }] as Look[]) {
    const { p, ctx, errors } = await open(l), nl = l.lang === "nl";
    await go(p, "/overview", "#td-held"); const home = await p.locator("#view").innerText(); ok(new RegExp(nl ? "Vier zijn voor je uitgezocht" : "Four are worked out for you").test(home), `${at(l)} Home says four are worked out`); await shot(p, `home-${at(l)}`);
    for (const [k, h] of [["part", nl ? "Dit is order PO-118." : "This is order PO-118."], ["link", nl ? "Dit lijkt order PO-204." : "This looks like order PO-204."], ["twice", nl ? `Dit is dezelfde factuur als ${id.first}.` : `This is the same invoice as ${id.first}.`], ["ask", nl ? "Dit is meer dan je bestelde." : "This is more than you ordered."]] as const) {
      await go(p, inv(id[k]), "#case:not([hidden])"); ok(await p.locator("#case h2").innerText() === h, `${at(l)} ${k}: ${await p.locator("#case h2").innerText()}`);
      ok(await p.locator(".cw-rest > #ways").count() === 1 && !(await p.locator("#ways").isVisible()), `${at(l)} ${k}: the other ways out wait behind one line`);
      await good(p, `${at(l)} ${k}`); await shot(p, `${k}-${at(l)}`); if (l === B || l.w === 390) await shot(p, `${k}-whole-${at(l)}`, true);
    }
    ok(!errors.length, `${at(l)}: no page or CSP errors ${errors.slice(0, 2).join(" | ")}`); await ctx.close();
  }
  const { p, ctx, errors } = await open(B);
  // Ask first: the mail is the person's own, and the page remembers who asked.
  await go(p, inv(id.part), "#case:not([hidden])"); await p.locator('#case [data-act="ask"]').evaluate((a: HTMLAnchorElement) => { a.addEventListener("click", (e) => { e.preventDefault(); }); });
  ok(/^mailto:\?subject=Order%20PO-118/.test((await p.locator('#case [data-act="ask"]').getAttribute("href"))!), "the button opens the mail"); await p.locator('#case [data-act="ask"]').click(); await p.waitForSelector('#case [data-act="came"]');
  await p.locator("#case .cw-mail > summary").click(); await good(p, "asked, the mail open"); await shot(p, "asked"); await p.reload(); await p.waitForSelector('#case [data-act="came"]'); ok(/Gevraagd op 30\sdec.*\sdoor Sanne Vos/.test(await p.locator("#case").innerText()), "asked: also after the page is opened again");
  // It came in: said before it is written, and with the keyboard alone.
  await p.locator('#case [data-act="came"]').focus(); await p.keyboard.press("Enter"); ok(/voor €\s100,00 van order PO-118/.test(await p.locator("#case").innerText()), "what is written down is said first"); await shot(p, "came-sure"); ok((await view(id.part)).status === "needs_review", "and nothing is written yet");
  await p.locator("#case .cw-row .cw-b").focus(); await p.keyboard.press("Enter"); await p.waitForFunction(() => !document.querySelector("#case")); ok((await view(id.part)).status === "ready" && !(await view(id.part)).proposal, "the goods are in: checked again, free, and nothing is paid"); await shot(p, "came-after");
  await go(p, inv(id.link), "#case:not([hidden])"); await p.locator('#case [data-act="link"]').click(); await p.waitForFunction(() => /PO-204 hoort nu bij deze factuur/.test(document.querySelector("#ho-said")?.textContent ?? "")); ok((await view(id.link)).status === "ready", "linked: it may ask what came in"); await shot(p, "linked");
  await go(p, inv(id.twice), "#case:not([hidden])"); await p.locator('#case [data-act="do_not_pay"]').click(); ok(/definitief/.test(await p.locator("#case").innerText()), "not paying says that it is final"); await shot(p, "stop-sure"); ok((await view(id.twice)).status === "needs_review", "and nothing is refused yet");
  await p.locator("#case .cw-row .cw-q").click(); ok(await p.locator('#case [data-act="do_not_pay"]').isVisible(), "and one can go back"); await p.locator('#case [data-act="do_not_pay"]').click(); await p.locator("#case .cw-row .cw-b").click(); await p.waitForFunction(() => !document.querySelector("#case")); ok((await view(id.twice)).status === "rejected" && (await view(id.first)).status === "ready", "the copy is not paid, the first one stands");
  ok(!errors.length, `the presses: no page or CSP errors ${errors.slice(0, 2).join(" | ")}`); await ctx.close();
} finally { await browser.close(); server.close(); c.close(); }
console.log(failed ? `${failed} failed` : "all good"); process.exit(failed ? 1 : 0);
