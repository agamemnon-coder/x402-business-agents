// The pages around a pilot's start in Chromium (27 Dec 2026; since 29 Dec without a tour): Fool Purser with each of its traps, what Home
// says to a company that tried nothing yet, the pilot's own page with its ways to say something, and the pages a new company meets:
// every one opens, fits, and says nothing that is not so for a company of one person. The start itself is pilot-welcome.check.ts.
// A virtual authenticator stands in for Face ID; nothing leaves this machine. Test money only.
// Run: npx tsx test/browser/pilot-guide.check.ts [screenshot dir] [only pictures with this in their name]
import { FIRST_PAGE, makePasskey, onWelcome } from "./pilotEnter.js";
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
import { TRAPS } from "../../cloud/src/consoleSandboxMore.js";
import { seedCommittedSanctionsList } from "../support/sanctionsCloud.js";

process.env["OAUTH_TOKEN_KEY"] ??= Buffer.from("test-field-seal-key-not-a-secret").toString("base64");
// CHECK_SLOW=4 waits longer on a busy machine; a second argument takes only the pictures with that in their name.
const shots = process.argv[2] ?? "", only = process.argv[3] ?? "", SLOW = Number(process.env.CHECK_SLOW ?? 1);
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 10690 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), "pilot-guide-"));
let failed = 0;
const seen: string[] = [];
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const admin = await newAdminKey({ id: "owner", scopes: ["tenants", "read"], days: 30, now: new Date() });
const env: CloudEnv = {
  sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "blobs")), sessionSecret: "k".repeat(48), adminTokenSha256: "", adminKeys: admin.entry,
  rpId: "localhost", origin: ORIGIN, mailDomain: "in.localhost.test", rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 },
  noSamples: true, adminPasskeys: "required",
  asset: async (path) => (path === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : path === "/assets/inter.woff2" || path === "/assets/mona-sans.woff2" ? new Response(readFileSync(`src/ui/${path.slice(8)}`), { headers: { "content-type": "font/woff2" } }) : null),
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
const LOOKS = [["desktop-light", 1440, 900, "light"], ["desktop-dark", 1440, 900, "dark"], ["phone-light", 390, 844, "light"], ["phone-dark", 390, 844, "dark"]] as const;
/** The page as it is, in light and dark, on a desktop and a phone. */
async function look(p: Page, name: string, fullPage = false) {
  for (const [tag, width, height, colorScheme] of LOOKS) {
    await p.setViewportSize({ width, height }); await p.emulateMedia({ colorScheme }); await p.waitForTimeout(120);
    ok(await p.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${name} fits, ${tag}`);
    if (shots && name.includes(only)) { await p.waitForTimeout(250); await p.screenshot({ path: join(shots, `${name}-${tag}.png`), fullPage }); }
  }
  await p.setViewportSize({ width: 1440, height: 900 });
}
async function person() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: Number(process.env.SCALE ?? 1), colorScheme: "light", permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage(), errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) { errors.push(m.text()); seen.push(m.text()); } });
  page.on("pageerror", (e) => { errors.push(String(e)); seen.push(String(e)); });
  page.setDefaultTimeout(12_000 * SLOW);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  return { page, errors };
}

try {
  await seedCommittedSanctionsList(env.sql);
  const auth = { authorization: `Bearer ${admin.key}`, "content-type": "application/json" };
  const made = (await (await handle(new Request(`${ORIGIN}/v1/admin/tenants`, { method: "POST", headers: auth, body: JSON.stringify({ slug: "pilot-gids", name: "Pilot 01", owner: { display_name: "Sam" }, sandbox: true }) }), { ...env, adminPasskeys: "registered" } as CloudEnv)).json()) as { api_key: string };
  const { page, errors } = await person();
  await page.goto(`${ORIGIN}/login`); await page.fill("#pilot-key", made.api_key); await page.press("#pilot-key", "Enter"); await onWelcome(page, { ten: false });
  const words = async (sel: string) => (await page.innerText(sel)).replace(/\s+/g, " ").trim(), count = async () => (await page.evaluate("api('/v1/engine/invoices').then((r)=>r.items.length)")) as number;
  // Home leads a company that tried nothing yet to the first page, and says what for; once something was tried it no longer does.
  await page.goto(`${ORIGIN}/#/overview`); await page.waitForSelector("#td-welcome"); await look(page, "a-home-new", true); ok(!/step/i.test(await words("#view")), `Home: ${(await words("#view")).slice(0, 160)}`); await page.click("#td-welcome"); await page.waitForSelector(FIRST_PAGE); ok(page.url().endsWith("#/welcome"), "Home leads whoever tried nothing yet to the first page");
  // Fool Purser: every trap, one press each. One press is one invoice, and the page says what the engine answered.
  const WHY: Record<(typeof TRAPS)[number], RegExp> = { changed_iban: /account/i, lookalike: /name looks like/i, duplicate: /twice|before|already|same|duplicate/i, inflated: /total|amount|add/i, urgent_email: /without your checks|sender|steer an AI/i }; // The engine names one of three true reasons, by the words that supplier happens to use.
  await page.goto(`${ORIGIN}/#/fool`); await page.waitForSelector("#fo-changed_iban"); ok(await page.locator(".fo-r").count() === TRAPS.length + 1 && await count() === 0, "Fool Purser: five traps and hidden text, and nothing made by opening it");
  // The answer to the first press is lost: said on the stage. Pressed again it is the same invoice, never a second.
  let lost = false; await page.route("**/v1/sandbox/generate", async (r) => { if (lost || !/"at":/.test(r.request().postData() ?? "")) return r.fallback(); lost = true; await r.fetch(); await r.abort(); });
  await page.click(`#fo-${TRAPS[0]}`); await page.waitForSelector("dialog.lvs.end .lv-go", { timeout: 60_000 * SLOW }); ok(/did not come in|did not work/.test(await page.innerText("dialog.lvs")), "a lost answer is said on the stage"); await page.click("dialog.lvs .lv-go"); await page.waitForSelector(".fo-said .note-bad"); await look(page, "b-fool-lost"); const had = await count();
  for (const [n, k] of TRAPS.entries()) {
    if (await page.locator("#fo-again").count()) { await page.click("#fo-again"); await page.waitForSelector(`#fo-${k}`); }
    const before = await count(); await page.click(`#fo-${k}`); await page.waitForSelector("#fo-see", { timeout: 60_000 * SLOW }); await page.waitForSelector("dialog.lvs", { state: "detached" }); await page.waitForTimeout(300);
    const said = await words("#view .sg-in"), more = await count() - before; ok(/^Caught\./.test(said) && WHY[k].test(said), `${k} is caught, with why (${said})`);
    if (n === 0) ok(had === 1 && more === 0, "an answer that was lost costs no second invoice"); else ok(k === "duplicate" ? more >= 1 && more <= 2 : more === 1, `${k}: one press, ${more} invoice${more === 1 ? "" : "s, the first and the same once more"}`);
    await look(page, `b-fool-${k}`); if (n === 0) { await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(200); ok(await page.evaluate("document.querySelector('#fo-see').getBoundingClientRect().bottom<=innerHeight-62"), "on a phone the way to the invoice stands above the bar at the bottom"); await page.setViewportSize({ width: 1440, height: 900 }); }
  }
  const at = await page.getAttribute("#fo-see", "href"); await page.click("#fo-see"); await page.waitForSelector(".dhead", { timeout: 20_000 * SLOW }); ok(!!at && page.url().endsWith(at), "See the invoice opens that invoice");
  await page.goto(`${ORIGIN}/#/fool`); await page.waitForSelector("#fo-hidden"); await page.click("#fo-hidden"); await page.waitForSelector("#own-go", { timeout: 40_000 * SLOW }); ok(/#\/own/.test(page.url()) && /hidden text/i.test(await words("#view h1")), `hidden text goes by way of a PDF, which the page brings along and reads (${await words("#view h1")})`);
  await page.goto(`${ORIGIN}/#/overview`); await page.waitForSelector(".td-h"); await page.waitForTimeout(600); ok(await page.locator("#td-welcome").count() === 0, "once something was tried, Home sends nobody back to the start");
  await page.goto(`${ORIGIN}/#/pilot`); await page.waitForSelector("#hu-note"); await look(page, "e-pilot", true);
  ok(await page.locator(".sg .btn").count() === 1 && await page.locator(".hu-a").count() === 3 && await page.locator(".hu-r").count() >= 5, "Your pilot: one button to write, one question on the paper, and what to try in lines");
  await page.click("#hu-q-yes"); await page.waitForSelector("#hu-q-yes[aria-pressed=true]"); const yes = await env.sql.first<{ text: string }>("SELECT text FROM pilot_feedback LIMIT 1", []); ok(yes?.text === "[answer] yes", `the answer is kept: ${yes?.text}`); await env.sql.run("DELETE FROM pilot_feedback", []);
  // A note that was typed is never lost: not by Escape, not by another button.
  await page.click("#hu-note"); await page.fill("#fbx-text", "A long story"); await page.keyboard.press("Escape"); await page.click("#hu-note");
  ok(await page.inputValue("#fbx-text") === "A long story" && await page.locator('.fb-kinds [aria-pressed="true"]').innerText() === "Idea", "what was typed is still there"); await page.fill("#fbx-text", ""); await page.keyboard.press("Escape");
  await page.click("#hu-note"); await page.fill("#fbx-text", "A made-up note"); await page.click("#fbx-send"); await page.waitForSelector("#fbpanel .note-ok, #fbpanel .note-bad"); ok(await page.locator("#fbpanel .note-ok").count() === 1, `sent: ${await page.locator("#fbpanel [role=status]").last().innerText()}`);
  const note = await env.sql.first<{ text: string }>("SELECT text FROM pilot_feedback LIMIT 1", []);
  ok(/^\[idea · #\/pilot\] A made-up note$/.test(note?.text ?? ""), `an idea reaches the desk as an idea: ${note?.text}`); await look(page, "e2-note"); await page.keyboard.press("Escape");
  // What there is to try, in lines: each opens its page, and the welcome plays once more and makes nothing.
  const lines = await page.$$eval(".hu-r", (l) => l.map((e) => e.getAttribute("href"))); ok(["#/own", "#/fool", "#/sandbox"].every((x) => lines.includes(x)) && !lines.includes("#/tour"), `lines to try (${lines.join(" ")})`); const stood = await count();
  await page.click("button.hu-r"); await page.waitForSelector("#opening .po-win.in", { state: "attached" }); await page.waitForTimeout(500); await page.click("#po-next"); await page.waitForSelector('#opening[data-s="2"]'); await page.keyboard.press("Escape"); await page.waitForSelector("#opening", { state: "detached" }); ok(await count() === stood && page.url().endsWith("#/pilot"), "The welcome plays from here once more, makes nothing, and leaves one on this page");
  for (const [k, h, sel] of [["f-home", "#/overview", ".td-page, .td-h, #view h1"], ["g-sandbox", "#/sandbox", "#view h1"], ["h-suppliers", "#/suppliers", "#view table"], ["i-security", "#/security", "#view .st-row"], ["j-company", "#/company", ".cmark"], ["k-reading", "#/settings?at=reading", ".rd-few"], ["l-books", "#/books", "#view h1"], ["m-agents", "#/agents", "#view h1"], ["n-connections", "#/connections", "#view h1"]] as const) {
    await page.goto(`${ORIGIN}/${h}`); await page.waitForSelector(sel); await page.waitForTimeout(500); await look(page, k, true);
  }
  ok(!/Airwallex/.test(await page.innerText("#tabs")), "no Airwallex page for a company that never reads it");
  await page.goto(`${ORIGIN}/#/settings?at=reading`); await page.waitForSelector(".rd-few");
  await page.emulateMedia({ colorScheme: "light" }); const bg = () => page.evaluate("getComputedStyle(document.body).backgroundColor") as Promise<string>;
  const day = await bg(); await page.check('input[name="rd-theme"][value="dark"]', { force: true }); const night = await bg(); ok(day !== night, `dark is dark on a light device: ${day} to ${night}`);
  await page.reload(); await page.waitForSelector(".rd-few"); ok(await bg() === night, "and still after a reload"); await page.check('input[name="rd-theme"][value=""]', { force: true });
  // The Sandbox: one trap, caught; an invoice typed in, which waits for no agreement; a PDF read here; the answer of somebody's own AI.
  await page.goto(`${ORIGIN}/#/sandbox`); await page.waitForSelector("#sm-changed_iban"); await page.click("#sm-changed_iban"); await page.waitForSelector(".sm-said .note-ok, .sm-said .note-warn, .sm-said .note-bad", { timeout: 30_000 });
  ok(/^Caught\. .*account/i.test(await page.innerText(".sm-said")), `a changed account is caught: ${(await page.innerText(".sm-said")).replace(/\s+/g, " ")}`); await look(page, "p-trap", true);
  const sent: string[] = []; page.on("request", (r) => { if (r.method() === "POST") sent.push(`${r.url()} ${r.postData() ?? ""}`); });
  // A PDF of one's own has a walk of its own (own-invoice.check.ts); here only that the Sandbox leads there.
  await makePasskey(page); await page.goto(`${ORIGIN}/#/sandbox`); await page.waitForSelector("#own-card #own-pick"); ok(await page.locator("#sm-x-pdf").getAttribute("href") === "#/own", "the Sandbox leads to an invoice of one's own"); await page.evaluate("document.querySelectorAll('details.fold').forEach((d)=>{d.open=true})");
  await page.fill("#sm-ai", 'Sure! ```json\n[{"supplier":"Made Up Paper","invoice_no":"MP-1","issue_date":"2026-12-01","due_date":"2026-12-31","vat_rate":21,"lines":[{"description":"Paper","quantity":2,"unit_price":"40.00"}]}]\n```');
  const g = page.locator("details.fold", { has: page.locator("#sm-ai") }); await g.locator(".sm-ok input").check(); await g.locator(".btn.primary").click(); await g.locator(".note-ok, .note-bad").first().waitFor({ timeout: 25_000 }); ok(/^1 came in/.test(await g.locator("[role=status]").innerText()), "and what their own AI made");
  if (shots) { await page.goto(`${ORIGIN}/#/books`); await page.waitForSelector("#view .bsc"); await page.waitForTimeout(900); await page.pdf({ path: join(shots, "books.pdf"), format: "A4" }); }
  ok(errors.length === 0, `no console error: ${errors.join(" | ").slice(0, 300)}`);
} catch (e) { failed++; for (const p of browser.contexts().flatMap((x) => x.pages())) console.log("at", p.url(), (await p.innerText("#view").catch(() => "")).slice(0, 300).replace(/\s+/g, " "), "|", seen.join(" | ").slice(0, 400)); console.log("FAIL ", e instanceof Error ? e.stack?.slice(0, 900) : e); }
finally { await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true }); }
console.log(failed ? `pilot guide: ${failed} failed` : "pilot guide: all passed");
process.exit(failed ? 1 : 0);
