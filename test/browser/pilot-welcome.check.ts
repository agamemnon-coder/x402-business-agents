// The start of a pilot in Chromium, end to end (since 29 Dec 2026 a thank-you, Face ID and three things to do; cloud/src/consoleOpening.ts,
// consoleWelcome.ts, consoleFool.ts): a pilot key opens the company; two screens of welcome that make nothing; then the first page. One
// person turns on Face ID, tests an invoice of their own, fools Purser, looks around and says "seen enough", in English; another says
// "later", in Dutch, on a phone, and is asked for the passkey at the first payment; a third uses only the keyboard, with less motion;
// for a fourth the film never comes. Every page of it is measured on four screens, in light and dark: nothing is wider than the screen,
// no letter is under 16 px, and on a phone the first page is one screen. Nothing is made before a press.
// What a pilot does with its invoices after this is pilot-invoices.check.ts; Your pilot and the traps are pilot-guide.check.ts.
// A virtual authenticator stands in for Face ID; nothing leaves this machine. Test money only.
// Run: npx tsx test/browser/pilot-welcome.check.ts [screenshot dir] [only pictures with this in their name]
import { acceptTerms, FIRST_PAGE } from "./pilotEnter.js";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { newAdminKey } from "../../cloud/src/adminKeys.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { dirBlobs, sqliteSql } from "../../cloud/src/node.js";
import { german, ownPdf } from "../fakes/ownInvoices.js";
import { seedCommittedSanctionsList } from "../support/sanctionsCloud.js";

process.env["OAUTH_TOKEN_KEY"] ??= Buffer.from("test-field-seal-key-not-a-secret").toString("base64");
// CHECK_SLOW=4 waits longer on a busy machine; a second argument takes only the pictures with that in their name.
const shots = process.argv[2] ?? "", only = process.argv[3] ?? "", SLOW = Number(process.env.CHECK_SLOW ?? 1);
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 10890 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), "pilot-welcome-"));
let failed = 0, good = 0;
const seen: string[] = [];
const ok = (cond: unknown, what: string) => { if (cond) { good++; console.log(`ok    ${what}`); } else { failed++; console.log(`FAIL  ${what}`); } };

const admin = await newAdminKey({ id: "owner", scopes: ["tenants", "read"], days: 30, now: new Date() });
const file = (p: string, type: string) => new Response(readFileSync(p), { headers: { "content-type": type } });
const env: CloudEnv = {
  sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "blobs")), sessionSecret: "k".repeat(48), adminTokenSha256: "", adminKeys: admin.entry,
  rpId: "localhost", origin: ORIGIN, mailDomain: "in.localhost.test", rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 },
  noSamples: true, adminPasskeys: "required",
  asset: async (p) => (p === "/assets/pdfjs.mjs" ? file(fileURLToPath(import.meta.resolve("unpdf/pdfjs")), "text/javascript") : p === "/assets/inter.woff2" ? file("src/ui/inter.woff2", "font/woff2") : p === "/assets/mona-sans.woff2" ? file("src/ui/mona-sans.woff2", "font/woff2") : null),
};
env.engine = nodeEngines({ sql: env.sql, blobs: env.blobs, rpId: "localhost", origin: ORIGIN });
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch();
const SIZES = [["phone", 390, 844], ["small", 360, 640], ["laptop", 1440, 900], ["wide", 2000, 1080]] as const;

/** What is wrong with the page as it stands: wider than the screen, words that run out of it, letters under 16 px (an invoice drawn on paper is a picture, and left out). */
const WRONG = String.raw`(()=>{const out=[],top=document.querySelector('dialog[open]')||document.querySelector('#view'),W=innerWidth;
  if(document.documentElement.scrollWidth>W)out.push('the page is '+document.documentElement.scrollWidth+' wide on '+W);
  const r=document.createRange();for(const e of top.querySelectorAll('*')){if(e.closest('.po-win, .po-sr, .vh, .iv, iframe'))continue;const c=getComputedStyle(e);if(c.visibility==='hidden'||!e.getClientRects().length)continue;
    const own=[...e.childNodes].filter((n)=>n.nodeType===3&&n.textContent.trim());if(!own.length)continue;const t=own[0].textContent.trim().slice(0,30);if(parseFloat(c.fontSize)<16)out.push('"'+t+'" is '+c.fontSize);
    r.selectNodeContents(e);const b=r.getBoundingClientRect();if(b.right>W+1||b.left<-1)out.push('"'+t+'" runs out of the side ('+Math.round(b.left)+' to '+Math.round(b.right)+' of '+W+')')}
  return out})()`;
/** One screen: nothing to scroll, and the last thing on the page stands above the bar at the bottom of a phone. */
const ONE = String.raw`(()=>{const h=innerHeight,s=document.documentElement.scrollHeight,bars=[...document.querySelectorAll('body *')].filter((e)=>getComputedStyle(e).position==='fixed'&&e.getClientRects().length&&!e.closest('dialog')).map((e)=>e.getBoundingClientRect()).filter((b)=>b.top>h/2&&b.width>innerWidth*.6),top=Math.min(h,...bars.map((b)=>b.top)),low=Math.max(...[...document.querySelectorAll('#view .wg :is(a, button, p, h1)')].filter((e)=>e.getClientRects().length).map((e)=>e.getBoundingClientRect().bottom));
  return [...(s>h?['it is '+s+' high on '+h]:[]),...(low>top?['its last line ends at '+Math.round(low)+', the bar at the bottom begins at '+Math.round(top)]:[])]})()`;
/** The page on every screen, in light and dark. one: on a phone of 390 by 844 it is one screen. full: the picture is of the whole page. */
async function look(p: Page, name: string, o: { one?: boolean; full?: boolean } = {}) {
  const was = p.viewportSize()!;
  for (const [tag, width, height] of SIZES) for (const colorScheme of ["light", "dark"] as const) {
    await p.setViewportSize({ width, height }); await p.emulateMedia({ colorScheme }); await p.waitForTimeout(140);
    const bad = await p.evaluate(WRONG) as string[]; ok(!bad.length, `${name}, ${tag} ${colorScheme}: fits, and every letter can be read${bad.length ? ` (${bad.slice(0, 4).join("; ")})` : ""}`);
    if (o.one && tag === "phone" && colorScheme === "light") { const no = await p.evaluate(ONE) as string[]; ok(!no.length, `${name}: one screen on a phone, nothing to scroll${no.length ? ` (${no.join("; ")})` : ""}`); }
    if (shots && name.includes(only)) { await p.waitForTimeout(200); await p.screenshot({ path: join(shots, `${name}-${tag}-${colorScheme}.png`), fullPage: !!o.full }); }
  }
  await p.setViewportSize(was); await p.emulateMedia({ colorScheme: "light" }); await p.waitForTimeout(140);
}
/** Nothing of the welcome runs under its button or out of its side, on the smallest phones too, with their address bar in the way. */
async function clear(p: Page): Promise<string[]> {
  const bad: string[] = [], was = p.viewportSize()!;
  for (const [w, h] of [[390, 664], [360, 640], [375, 553], [844, 390], [was.width, was.height]] as const) {
    await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(80);
    const g = await p.evaluate(() => { const b = document.querySelector(".po-bar")!.getBoundingClientRect(), k = [...document.querySelectorAll(".po-said > *, .po-said .ln, .po-said li")].map((e) => e.getBoundingClientRect()); return [Math.round(b.top - Math.max(...k.map((x) => x.bottom))), Math.round(innerWidth - Math.max(...[...document.querySelectorAll(".po-said .ln, .po-list span:last-child")].map((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().right; })))]; });
    if (g[0]! < 0 || g[1]! < 8) bad.push(`${w}x${h}: ${g.join(" and ")}`);
  }
  await p.setViewportSize(was); return bad;
}
async function person(o: { calm?: boolean; lang?: "en" | "nl"; phone?: boolean } = {}) {
  const ctx = await browser.newContext({ viewport: o.phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: "light", reducedMotion: o.calm ? "reduce" : "no-preference" });
  if (o.lang === "nl") await ctx.addInitScript("if(self.origin!=='null'&&!localStorage.getItem('purser.cloud.language'))localStorage.setItem('purser.cloud.language','nl')");
  const page = await ctx.newPage(), errors: string[] = [], made: string[] = [];
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) { errors.push(m.text()); seen.push(m.text()); } });
  page.on("pageerror", (e) => { errors.push(String(e)); seen.push(String(e)); });
  // Everything that could make, read or pay an invoice, or ask Claude for anything.
  page.on("request", (r) => { const u = new URL(r.url()).pathname; if (r.method() === "POST" && /^\/v1\/(?:sandbox|engine|ask)\b/.test(u)) made.push(u); });
  page.setDefaultTimeout(15_000 * SLOW);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  const words = async (sel: string) => (await page.innerText(sel)).replace(/\s+/g, " ").trim();
  const enter = async (key: string) => { await page.goto(`${ORIGIN}/login`); await page.waitForSelector("#pilot-key"); await page.fill("#pilot-key", key); await page.press("#pilot-key", "Enter"); await page.waitForSelector("#terms-ok"); };
  const invoices = async () => (await page.evaluate("api('/v1/engine/invoices').then((r)=>r.items)")) as { id: string; status: string; payable: boolean }[];
  /** A page is asked for by its address, as a link does it. */
  const to = async (hash: string, sel: string) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForSelector(sel, { timeout: 20_000 * SLOW }); await page.waitForTimeout(500); };
  /** The choices that have their tick. */
  const done = async () => await page.$$eval(".wg-c", (l) => l.filter((e) => e.classList.contains("done")).map((e) => e.id).join(" "));
  const endless = async () => await page.evaluate("document.getAnimations().filter((a)=>a.playState==='running'&&a.effect.getComputedTiming().iterations===Infinity).length") as number;
  /** Purser at work on the trap; it closes by itself, and the page says what came of it. */
  const caught = async (shot = "") => { await page.waitForSelector("dialog.lvs", { timeout: 20_000 * SLOW }); await page.waitForTimeout(900); if (shot && shots) await page.screenshot({ path: join(shots, `${shot}.png`) }); await page.waitForSelector("#fo-see", { timeout: 60_000 * SLOW }); await page.waitForSelector("dialog.lvs", { state: "detached" }); await page.waitForTimeout(600); };
  return { page, errors, made, words, enter, invoices, to, done, endless, caught };
}
/** The passkey, in the page's own window. */
async function turnOn(p: Page) { await p.waitForSelector("dialog.pkdlg[open]"); await p.check("#privacy-ok"); await p.click("#pk-first"); await p.waitForSelector("dialog.pkdlg", { state: "detached", timeout: 30_000 * SLOW }); }

try {
  await seedCommittedSanctionsList(env.sql);
  const auth = { authorization: `Bearer ${admin.key}`, "content-type": "application/json" };
  const firm = async (slug: string, name: string): Promise<string> => {
    const r = (await (await handle(new Request(`${ORIGIN}/v1/admin/tenants`, { method: "POST", headers: auth, body: JSON.stringify({ slug, name, owner: { display_name: "Sam" }, sandbox: true }) }), { ...env, adminPasskeys: "registered" } as CloudEnv)).json()) as { api_key?: string };
    if (!r.api_key) throw new Error(JSON.stringify(r));
    return r.api_key;
  };

  // --- 1. In English, on a laptop: Face ID, the three things, seen enough ----------------------------------------------------------
  {
    const A = await person(), { page, words, made } = A;
    await A.enter(await firm("pilot-een", "Bakker Techniek"));
    // 27 Dec 2026: the terms first: the key is filled in, the box is not, and nothing opened yet.
    ok(await page.isDisabled("#start-go") && !(await page.isChecked("#terms-ok")) && await page.locator("#opening").count() === 0, "the terms come before anything opens, and nobody ticked them for the person");
    await acceptTerms(page);
    await page.waitForSelector("#opening[open] .po-win.in", { state: "attached" }); await page.waitForTimeout(1000); await look(page, "en-1-thanks");
    const at = () => page.locator("#po-next").boundingBox(), t1 = await words("#opening .po-txt"), at1 = await at(), f1 = await clear(page);
    ok(/^(?:Purser )?Max Geurtsen Founder of Purser Thank you for testing Purser\./.test(t1) && await page.locator("#opening :is(button, a, input)").count() === 1 && await page.locator("#opening").getAttribute("data-s") === "1", `a thank-you first, from who made it, and one button (${t1})`);
    ok(!f1.length, `screen 1: every word above the button and inside the page, on five sizes${f1.length ? ` (${f1.join("; ")})` : ""}`);
    await page.evaluate(() => { for (let n = 0; n < 3; n++) document.querySelector<HTMLElement>("#po-next")?.click(); });
    await page.waitForSelector('#opening[data-s="2"][data-b="1"]'); ok(await page.locator("#opening .po-doc.in").count() === 0 && /Get started/.test(await words("#po-next")), "three presses in one go are one: the film begins, with Face ID");
    if (shots) { await page.waitForTimeout(700); await page.screenshot({ path: join(shots, "en-2-film-face.png") }); }
    await page.waitForSelector('#opening[data-b="2"]'); await page.waitForSelector("#opening .po-doc.scan"); await page.waitForTimeout(1500); if (shots) await page.screenshot({ path: join(shots, "en-2-film-invoice.png") });
    const img = await page.locator(".po-doc img").evaluate((e: HTMLImageElement) => [e.complete, e.naturalWidth, e.src.startsWith("data:") || new URL(e.src).origin === location.origin].join(" ")); ok(/^true (?:[89]|1\d)\d{2} true$/.test(img), `the invoice is a picture that came with the page, sharp enough to read (${img})`);
    await page.waitForSelector('#opening[data-b="3"]'); await page.waitForSelector("#opening .po-doc.k3"); await page.waitForTimeout(900); if (shots) await page.screenshot({ path: join(shots, "en-2-film-trap.png") });
    ok(await page.locator(".po-list li.on").count() === 1 && await page.locator(".po-list li.l3.on").count() === 1 && await page.locator(".po-ro").evaluate((e) => { const r = e.getBoundingClientRect(), w = document.querySelector(".po-win")!.getBoundingClientRect(); return r.width > 80 && r.left > w.left && r.right < w.right && r.top > w.top && r.bottom < w.bottom; }), "each beat lights its own line; the last draws a ring round one number, in full sight");
    await page.waitForSelector("#opening .po-doc.k4"); const t2 = await words("#opening .po-txt"), at2 = await at();
    ok(/This is your pilot\. .*You decide\. Turn on Face ID Test an invoice Try to fool Purser Get started$/.test(t2) && /Stopped/.test(await words(".po-stop")) && /An example: a made-up supplier, and test money/.test(await page.textContent(".po-sr") ?? "") && Math.abs(at2!.x - at1!.x) < 3 && Math.abs(at2!.y - at1!.y) < 3, `the second screen says the three things there are to do, it is stopped, it is read out that this is an example, and the button did not move (${t2})`);
    await page.waitForSelector('#opening[data-b="1"]', { timeout: 20_000 * SLOW }); ok(true, "it plays round again while nobody presses");
    const f2 = await clear(page); ok(!f2.length, `screen 2: every word above the button and inside the page, on five sizes${f2.length ? ` (${f2.join("; ")})` : ""}`); await look(page, "en-2-pilot");
    ok(!made.length && !(await A.invoices()).length && await page.locator("dialog.pkdlg").count() === 0, `the welcome made nothing, read nothing and asked for no passkey ${made.join(" ")}`);
    await page.click("#po-next"); await page.waitForSelector("#opening", { state: "detached" }); await page.waitForSelector('.wg[data-at="face"]');

    // Face ID, one button. Turned down, nothing changed; then made.
    ok(/^First, turn on Face ID\./.test(await words(".wg h1")) && await page.locator(".wg :is(button, a)").count() === 2, `the first page: Face ID, one button, and "later" (${await words(".wg")})`); await look(page, "en-3-face", { one: true });
    await page.click("#wl-face"); await page.waitForSelector("dialog.pkdlg[open]"); await look(page, "en-4-passkey"); await page.keyboard.press("Escape"); await page.waitForSelector("dialog.pkdlg", { state: "detached" }); await page.waitForTimeout(200);
    ok(await page.locator('.wg[data-at="face"]').count() === 1 && await page.locator(".wg .note-bad").count() === 0 && await page.isEnabled("#wl-face"), "turned down: nothing is said against it, and the button is there again");
    await page.click("#wl-face"); await turnOn(page); await page.waitForSelector('.wg[data-at="do"]'); await page.waitForTimeout(400);
    ok(/Face ID is on\. Now it is your turn\. Try it yourself\./.test(await words(".wg")) && await page.evaluate("document.activeElement.tagName") === "H1" && await page.locator("#wl-face, #wl-enough").count() === 0, "Face ID is on, said once, and the three things to do are there");
    ok(await A.done() === "" && await page.locator(".wg-c").count() === 3 && await page.locator(".wg-c.now").getAttribute("id") === "wl-own", "three choices, none ticked, the first one marked"); await look(page, "en-5-do", { one: true });
    ok(!made.length && !(await A.invoices()).length, `and still nothing was made ${made.join(" ")}`);

    // Test an invoice: a PDF of one's own, which stays on this device.
    await page.click("#wl-own"); await page.waitForSelector("#own-pick"); ok(page.url().endsWith("#/own"), "Test an invoice opens the page for one of one's own");
    await page.setInputFiles("#own-file", { name: "RE-7781.pdf", mimeType: "application/pdf", buffer: await ownPdf(german) }); await page.waitForSelector("#own-go", { timeout: 30_000 * SLOW }); await page.waitForTimeout(800); ok(!(await A.invoices()).length, "read on the device, and nothing sent yet"); await page.click("#own-go");
    for (let n = 0; n < 150 * SLOW && !(await A.invoices()).length; n++) await page.waitForTimeout(400);
    ok((await A.invoices()).length === 1, "one press, one invoice");
    await page.waitForSelector("#view a#wl-own", { timeout: 60_000 * SLOW });
    await A.to("#/welcome", '.wg[data-at="do"]'); await page.waitForSelector("#wl-own.done", { timeout: 5_000 * SLOW }).catch(() => undefined);
    ok(await A.done() === "wl-own" && await page.locator(".wg-c.now").getAttribute("id") === "wl-trick" && /^What next\?/.test(await words(".wg h1")), `it has its tick, and the next one is marked (${await A.done()})`);
    ok(await page.locator("#wl-enough").count() === 1 && await page.locator("#wl-face").count() === 0, "something was tried: I have seen enough is there, quietly"); await look(page, "en-6-own-done", { one: true });

    // Fool Purser.
    await page.click("#wl-trick"); await page.waitForSelector("#fo-changed_iban"); await page.waitForTimeout(400); ok(page.url().endsWith("#/fool") && await page.locator(".fo-r").count() === 6 && (await A.invoices()).length === 1, "Fool Purser asks one question, and makes nothing before a press"); await look(page, "en-7-fool", { full: true });
    await page.click("#fo-changed_iban"); await A.caught("en-7-fool-live");
    ok(/^Caught\./.test(await words("#view h1")) && /account/i.test(await words("#view .sg-in")) && await page.locator("#fo-again").count() === 1, `caught, with why (${await words("#view .sg-in")})`); await look(page, "en-8-caught", { full: true });
    await A.to("#/welcome", "#wl-trick.done"); ok(await A.done() === "wl-own wl-trick" && await page.locator(".wg-c.now").getAttribute("id") === "wl-look", `both have their tick; what is left is a look around (${await A.done()})`); await look(page, "en-9-both-done", { one: true });

    // Look around; a second visit; enough.
    await page.click("#wl-look"); await page.waitForSelector(".td-h, .td-page", { timeout: 20_000 * SLOW }); ok(page.url().endsWith("#/overview"), "Look around opens Home");
    await page.reload(); await page.waitForSelector(".td-h, .td-page", { timeout: 20_000 * SLOW }); await A.to("#/welcome", FIRST_PAGE); await page.waitForTimeout(700); ok(await page.locator("#opening").count() === 0 && await page.locator('.wg[data-at="do"]').count() === 1, "a second visit plays nothing again, and nobody is asked for Face ID twice"); ok(await page.locator("#rqp").isHidden(), "somebody in a pilot is not asked to request one");
    await page.click("#wl-say"); await page.waitForSelector("#fbpanel"); ok(await page.locator("#fbx-text").count() === 1, "Tell Max what you think opens the note"); await page.keyboard.press("Escape"); await page.waitForSelector("#fbpanel", { state: "detached" });
    await page.waitForSelector("#wl-enough"); await page.click("#wl-enough"); await page.waitForSelector("#view .rp", { timeout: 20_000 * SLOW }); ok(page.url().endsWith("#/report"), "seen enough: the report opens at once");
    const sofar = made.length; await page.click("#helpbtn"); await page.click("#again"); await page.waitForSelector("#opening .po-win.in", { state: "attached" }); await page.waitForTimeout(400); await page.keyboard.press("Escape"); await page.waitForSelector("#opening", { state: "detached" });
    ok(made.length === sofar && page.url().endsWith("#/report"), "played again from Help it makes nothing, and Escape leads back to the page one was on");
    ok(!A.errors.length, `no page logs an error ${A.errors.join(" | ").slice(0, 400)}`);
    await page.context().close();
  }

  // --- 2. In Dutch, on a phone: later, and the passkey at the first payment ---------------------------------------------------------
  {
    const B = await person({ lang: "nl", phone: true }), { page, words, made } = B;
    await B.enter(await firm("pilot-twee", "Pilot 07")); await acceptTerms(page); await page.waitForSelector("#opening[open] .po-win.in", { state: "attached" }); await page.waitForTimeout(1000); await look(page, "nl-1-thanks");
    ok(/Dank je wel voor het testen van Purser\./.test(await words("#opening h1")) && !(await clear(page)).length, "the thank-you in Dutch, clear of its button on five sizes"); await page.click("#po-next");
    await page.waitForSelector("#opening .po-doc.k4", { timeout: 20_000 * SLOW }); await page.waitForTimeout(600); if (shots) await page.screenshot({ path: join(shots, "nl-2-film-stopped.png") }); const said = await words("#opening .po-txt"); await look(page, "nl-2-pilot");
    const cut = await clear(page); ok(/Dit is jouw pilot\. .*Zet Face ID aan Test een factuur Probeer Purser te foppen Aan de slag$/.test(said) && !cut.length, `the second in Dutch, clear of its button too (${said}) ${cut.join("; ")}`);
    await page.keyboard.press("Escape"); await page.waitForSelector("#opening", { state: "detached" }); await page.waitForSelector('.wg[data-at="face"]'); ok(true, "Escape closes the welcome, and the first page is there"); await look(page, "nl-3-face", { one: true });
    await page.click("#wl-later"); await page.waitForSelector('.wg[data-at="do"]'); await page.waitForTimeout(300); ok(/Face ID staat nog uit\. Zet aan/.test(await words(".wg-off")) && await page.locator(".wg-c").count() === 3 && await page.locator("dialog.pkdlg").count() === 0 && !made.length, "later: the three things to do, one line that Face ID is still off, and nothing was asked"); await look(page, "nl-4-later", { one: true });
    await page.reload(); await page.waitForSelector(FIRST_PAGE); await page.waitForTimeout(600); ok(await page.locator('.wg[data-at="do"] #wl-face').count() === 1 && await page.locator("#opening").count() === 0, "after a reload later is still later, and the film does not come back");
    // A trap needs no passkey.
    await page.click("#wl-trick"); await page.waitForSelector("#fo-inflated"); await page.waitForTimeout(400); await look(page, "nl-5-fool", { full: true });
    ok(await page.evaluate("document.querySelector('#fo-hidden').getBoundingClientRect().bottom<innerHeight"), "all six traps are in sight on a phone");
    await page.click("#fo-inflated"); await B.caught("nl-5-fool-live");
    ok(/^Gevonden\./.test(await words("#view h1")) && await page.locator("dialog.pkdlg").count() === 0, `a trap works without the passkey (${await words("#view .sg-in")})`); await look(page, "nl-6-caught", { full: true });
    await B.to("#/welcome", "#wl-trick.done"); ok(await B.done() === "wl-trick" && await page.locator("#wl-face, #wl-enough").count() === 2, "ticked, with Face ID still one press away"); await look(page, "nl-7-trick-done", { one: true });
    // The first payment asks for the passkey: put off, nothing is filed; made, the same press goes on.
    await page.evaluate("api('/v1/sandbox/generate',{method:'POST',body:{pack:'mixed',n:10}})"); const pay = (await B.invoices()).find((i) => i.payable && i.status === "ready"); if (!pay) throw new Error("no invoice to pay");
    const its = async () => (await B.invoices()).find((i) => i.id === pay.id)!.status, press = () => page.locator("#pay .btn:visible").first().click();
    await B.to(`#/invoices/${pay.id}`, "#pay .btn"); await press(); await page.waitForSelector("dialog.pkdlg[open]"); await look(page, "nl-8-passkey-at-payment"); await page.click(".pkdlg .pk-b .btn:last-child"); await page.waitForSelector("dialog.pkdlg", { state: "detached" }); await page.waitForTimeout(500);
    ok(await its() === "ready", "later, then a payment: it asks for the passkey first, and without it nothing is filed");
    await press(); await turnOn(page); await page.waitForSelector("#pay details.about-sign", { state: "attached", timeout: 30_000 * SLOW }); ok(await its() === "waiting_cfo", "made there: the payment waits for the signature, and nothing is paid yet");
    await B.to("#/welcome", FIRST_PAGE); ok(await page.locator("#wl-face").count() === 0, "and the first page no longer asks for Face ID");
    ok(!B.errors.length, `no page logs an error ${B.errors.join(" | ").slice(0, 400)}`);
    await page.context().close();
  }

  // --- 3. The keyboard alone, with less motion ----------------------------------------------------------------------------------------
  {
    const C = await person({ calm: true }), { page, words } = C, focus = async () => await page.evaluate("document.activeElement.id||document.activeElement.tagName") as string;
    /** Tab until this has the focus: every step is one a person makes, and it may not take more than n. */
    const tab = async (id: string, n: number) => { for (let k = 0; k < n && await focus() !== id; k++) await page.keyboard.press("Tab"); return await focus() === id; };
    await C.enter(await firm("pilot-drie", "Studio Lent")); await page.focus("#terms-ok"); await page.keyboard.press("Space"); ok(await tab("start-go", 6), "the terms, with the keyboard"); await page.keyboard.press("Enter");
    await page.waitForSelector("#opening[open] .po-win.in", { state: "attached" }); ok(await focus() === "po-next" && await page.locator("#opening [role=status]").count() === 1 && await C.endless() === 0, "less motion: the thank-you stands still, its one button has the focus, and what changes is read out");
    await page.waitForTimeout(400); await page.keyboard.press("Enter"); await page.waitForSelector('#opening[data-s="2"][data-b="3"] .po-doc.k4', { timeout: 2_000 * SLOW });
    ok(await page.locator(".po-list li.on").count() === 3 && await page.evaluate("document.getAnimations().filter((a)=>a.playState==='running').length") === 0 && /Three things to do here/.test(await page.textContent(".po-sr") ?? ""), "the last picture stands at once, with all three lines on, and nothing moves"); await look(page, "still-2-pilot");
    await page.waitForTimeout(400); await page.keyboard.press("Enter"); await page.waitForSelector("#opening", { state: "detached" }); await page.waitForSelector('.wg[data-at="face"]'); ok(await C.endless() === 0, "the first page does not move without end either"); await look(page, "still-3-face");
    ok(await tab("wl-face", 40), "Tab comes to Turn on Face ID"); ok(await page.evaluate("getComputedStyle(document.activeElement).outlineStyle") !== "none", "and one sees where the focus is"); await page.keyboard.press("Enter");
    await page.waitForSelector("dialog.pkdlg[open]"); ok(await tab("privacy-ok", 6), "the window has the focus, and its box is a few steps away"); await page.keyboard.press("Space"); ok(await tab("pk-first", 6), "then its button"); await page.keyboard.press("Enter");
    await page.waitForSelector('.wg[data-at="do"]', { timeout: 30_000 * SLOW }); await page.waitForTimeout(300); ok(await focus() === "H1" && await C.endless() === 0, `the heading of what comes next has the focus, and nothing moves without end (${await focus()})`);
    ok(await tab("wl-own", 3) && await tab("wl-trick", 3), "the choices are the next steps"); await page.keyboard.press("Enter"); await page.waitForSelector("#fo-changed_iban"); ok(await tab("fo-changed_iban", 45), "Tab comes to the traps"); ok(await tab("fo-duplicate", 4), "one after the other"); await page.keyboard.press("Enter");
    await C.caught();
    ok(/^Caught\./.test(await words("#view h1")) && await focus() === "H1", `the answer has the focus (${await words("#view .sg-in")})`); ok(await tab("fo-again", 3), "and Another trap is the next step"); await page.keyboard.press("Enter"); await page.waitForSelector("#fo-changed_iban"); ok(await focus() === "H1", "back at the question");
    ok(!C.errors.length, `no page logs an error ${C.errors.join(" | ").slice(0, 300)}`);
    await page.context().close();
  }

  // --- 4. The film never comes ---------------------------------------------------------------------------------------------------------
  // It is a file of its own where the portal comes in parts. Here that file is slow, and then never comes: the thank-you stands
  // meanwhile with its button, and the page goes on without the rest. (Where the page is still one, partsOf is this check's own.)
  {
    const D = await person(), { page, words, made } = D; let fail = (): void => undefined; const lost = new Promise<void>((go) => { fail = go; });
    await page.exposeFunction("filmWaits", () => lost);
    await page.addInitScript("window.partsOf=async(name)=>{if(name==='openingView'){await window.filmWaits();throw new Error('did not come')}}");
    await page.route("**/assets/portal/opening.*", async (r) => { await lost; await r.abort(); });
    await D.enter(await firm("pilot-vier", "Van Dijk")); await acceptTerms(page); await page.waitForSelector("#opening[open] #po-next"); await page.waitForTimeout(700); await page.click("#po-next");
    ok(/^Thank you for testing Purser\./.test(await words("#opening h1")) && await page.locator("#po-next.wait").count() === 1 && await page.locator("#opening .po-doc").count() === 0, "while the rest is on its way: the thank-you and its button, which waits once it is pressed");
    fail(); await page.waitForSelector("#opening", { state: "detached" }); await page.waitForSelector('.wg[data-at="face"]'); ok(!made.length && await page.locator(".wg .note-bad").count() === 0, "the film never came: the first page is there without it");
    await page.click("#helpbtn"); await page.click("#again"); await page.waitForTimeout(500); ok(await page.locator("#opening").count() === 0 && await page.locator('.wg[data-at="face"]').count() === 1, "asked for again from Help: the first page, and no empty film");
    ok(!D.errors.length, `and logs no error ${D.errors.join(" | ").slice(0, 300)}`);
  }
} catch (e) { failed++; console.log("FAIL ", String(e).slice(0, 700), "|", seen.join(" | ").slice(0, 900)); for (const c of browser.contexts()) for (const p of c.pages()) { console.log("at", p.url()); if (shots) await p.screenshot({ path: join(shots, "failed.png"), fullPage: true }).catch(() => undefined); }
} finally {
  await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed, ${good} good` : `all good: ${good} checks`);
process.exit(failed ? 1 : 0);
