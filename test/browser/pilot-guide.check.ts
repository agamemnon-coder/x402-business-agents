// The guide of a pilot in Chromium (27 Dec 2026): the first minute while Purser reads slowly (each line once, a count that
// only rises), the tour after it, the first steps by name, the pilot's own page with its ways to say something, and the pages
// a new company meets: every one opens, fits, and says nothing that is not so for a company of one person.
// A virtual authenticator stands in for Face ID; nothing leaves this machine. Test money only.
// PART=film takes the first half (the minute, the tour), PART=pages the second (the pages, the Sandbox, paper); none: both.
// Run: npx tsx test/browser/pilot-guide.check.ts [screenshot dir] [only pictures with this in their name]
import { acceptTerms, makePasskey, onWelcome } from "./pilotEnter.js";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { newAdminKey } from "../../cloud/src/adminKeys.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { dirBlobs, sqliteSql } from "../../cloud/src/node.js";
import { pdfOf } from "../fakes/pdf.js";
import { seedCommittedSanctionsList } from "../support/sanctionsCloud.js";

process.env["OAUTH_TOKEN_KEY"] ??= Buffer.from("test-field-seal-key-not-a-secret").toString("base64");
// CHECK_SLOW=4 waits longer on a busy machine; a second argument takes only the pictures with that in their name.
const shots = process.argv[2] ?? "", only = process.argv[3] ?? "", SLOW = Number(process.env.CHECK_SLOW ?? 1);
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 8600 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), "pilot-guide-"));
let failed = 0;
const seen: string[] = [];
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const admin = await newAdminKey({ id: "owner", scopes: ["tenants", "read"], days: 30, now: new Date() });
const env: CloudEnv = {
  sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "blobs")), sessionSecret: "k".repeat(48), adminTokenSha256: "", adminKeys: admin.entry,
  rpId: "localhost", origin: ORIGIN, mailDomain: "in.localhost.test", rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 },
  noSamples: true, adminPasskeys: "required",
  asset: async (path) => (path === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : path === "/assets/inter.woff2" ? new Response(readFileSync("src/ui/inter.woff2"), { headers: { "content-type": "font/woff2" } }) : null),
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
// Software drawing is allowed here (the page itself refuses it and shows the still picture), so the moving one is walked too.
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const SOFT_GL = "{const g=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,o){return g.call(this,t,t==='webgl'?{...o,failIfMajorPerformanceCaveat:false}:o)}}";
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
async function person(calm = false) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: Number(process.env.SCALE ?? 1), colorScheme: "light", reducedMotion: calm ? "reduce" : "no-preference", permissions: ["clipboard-read", "clipboard-write"] });
  if (!calm) await ctx.addInitScript(SOFT_GL);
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
  const PART = process.env.PART ?? "";
  if (PART !== "pages") {
    // The film, by its own clock: each line once, and nothing asked of the server for it.
    const made1: string[] = []; page.on("request", (r) => { if (r.method() === "POST" && !/auth|usage|company$/.test(r.url())) made1.push(r.url()); });
    await page.goto(`${ORIGIN}/login`); await page.fill("#pilot-key", made.api_key); await page.press("#pilot-key", "Enter"); await page.waitForSelector("#terms-ok"); await acceptTerms(page);
    await page.waitForSelector("#opening[open]", { timeout: 15_000 });
    const lines: string[] = [];
    for (let n = 0; n < 400 && !(await page.locator("#opening .po-sign.on").count()); n++) {
      const say = await page.evaluate(() => document.querySelector("#opening .po-say.on")?.textContent ?? "");
      if (say && lines.at(-1) !== say) lines.push(say);
      if (shots && n % 30 === 10) await page.screenshot({ path: join(shots, `a-film-${n}.png`), timeout: 40_000 }).catch(() => undefined);
      await page.waitForTimeout(200);
    }
    ok(new Set(lines).size === lines.length && lines.length >= 7, `each line is said once: ${lines.join(" | ")}`); await look(page, "b-piles");
    await page.waitForSelector("#po-start", { timeout: 90_000 }); await page.waitForTimeout(800); await look(page, "b-end");
    ok(await page.locator("#po-start").isVisible() && await page.locator("#po-on").isVisible() && made1.length === 0, `two ways on, both in words: start, or be shown around first; nothing was sent for the film ${made1.join(" ")}`);
    await page.click("#po-on"); await page.waitForSelector("#opening", { state: "detached" }); await page.waitForSelector(".tr h1");
    for (let k = 0; k < 3; k++) { await page.waitForTimeout(500); await look(page, `c-tour-${k}`);
      if (k === 0) {
        // The game: a right answer, a wrong one, and what Purser does each time; the invoices in it are examples.
        const before = await page.evaluate(() => document.querySelectorAll("#tg-pays").length);
        await page.click("#tg-pays"); await page.waitForSelector(".tg-v.yes"); await page.click("#tg-next"); await page.waitForSelector(".tg-t:has-text('2')");
        await page.click("#tg-sign"); await page.waitForSelector(".tg-v.no"); const why = await page.innerText(".tg-v"); await look(page, "c-tour-0b"); await page.click("#tg-next");
        await page.click("#tg-sign"); await page.waitForSelector(".tg-v.yes"); await page.click("#tg-next"); await page.waitForSelector(".tg-e");
        ok(before === 1 && /Purser stops it\./.test(why) && /agree on 2 of 3/.test(await page.innerText(".tg-e")) && await page.locator(".tr-way").count() === 3, `the tour's game: choose, then see what Purser does (${why.replace(/\s+/g, " ")})`); await look(page, "c-tour-0c");
      }
      if (k < 2) await page.click("#tr-next"); }
    ok(/Max Geurtsen/.test(await page.innerText(".tr")), "the last page says who reads what you write");
    await page.click("#tr-next"); await page.waitForSelector("#wl-get"); await look(page, "d-start", true); ok(made1.length === 0, "and still nothing was made");
    await page.click("#wl-get"); await page.waitForSelector("#wl-next", { timeout: 30_000 }); await page.click("#wl-next"); await page.click("#wl-more > summary"); await look(page, "d-steps", true);
    ok((await page.locator(".hu-steps li").count()) === 5 && (await page.locator(".hu-steps li.done").count()) === 1, "five steps by name, the done one ticked");
    // Pressed again after an answer that was lost, or while it is still on its way elsewhere: the same invoice, never a second.
    const count = async () => (await page.evaluate("api('/v1/engine/invoices').then((r)=>r.items.length)")) as number;
    await page.route("**/v1/sandbox/generate", async (r) => { await r.fetch(); await r.abort(); }, { times: 1 }); await page.click("#wl-held-in"); await page.waitForSelector("#wl-now .note-bad"); await page.click("#wl-held-in"); await page.waitForSelector("a#wl-held", { timeout: 30_000 });
    ok(await count() === 2, "an answer that was lost costs no second invoice");
    // Skipped is not done: no tick, still in the list, and the end does not say it was seen.
    for (const k of ["held", "sign", "small", "own"]) { await page.waitForSelector(`#wl-${k}-step.now`, { state: "attached" }); await page.click("#wl-skip1"); }
    await page.waitForSelector(".wl-all"); const end = await page.innerText("#wl-now"); await look(page, "d-skipped", true);
    ok(/You skipped a step/.test(end) && !/You saw it read/.test(end) && await page.locator(".hu-steps li.done").count() === 1 && await page.locator(".hu-steps li button").count() === 4 && /1 of 5/.test(await page.innerText(".hu-sh")), `skipped steps stay open: ${end.replace(/\s+/g, " ").slice(0, 160)}`);
    await page.click("#wl-held-step button"); await page.waitForSelector("a#wl-held"); ok(true, "and one is picked again from the list");
    // A note that was typed is never lost: not by Escape, not by another button.
    await page.goto(`${ORIGIN}/#/pilot`); await page.click("#hu-bug"); await page.fill("#fbx-text", "A long story"); await page.keyboard.press("Escape"); await page.click("#hu-idea");
    ok(await page.inputValue("#fbx-text") === "A long story" && await page.locator('.fb-kinds [aria-pressed="true"]').innerText() === "Idea", "what was typed is still there, as an idea now"); await page.fill("#fbx-text", ""); await page.keyboard.press("Escape");
  } else { await page.goto(`${ORIGIN}/login`); await page.fill("#pilot-key", made.api_key); await page.press("#pilot-key", "Enter"); await onWelcome(page); await page.waitForSelector("#wl-held-step.now", { state: "attached", timeout: 60_000 }); }
  if (PART !== "film") {
  await page.goto(`${ORIGIN}/#/pilot`); await page.waitForSelector("#hu-bug"); await look(page, "e-pilot", true);
  await page.click("#hu-idea"); await page.fill("#fbx-text", "A made-up note"); await page.click("#fbx-send"); await page.waitForSelector("#fbpanel .note-ok, #fbpanel .note-bad"); ok(await page.locator("#fbpanel .note-ok").count() === 1, `sent: ${await page.locator("#fbpanel [role=status]").last().innerText()}`);
  const note = await env.sql.first<{ text: string }>("SELECT text FROM pilot_feedback LIMIT 1", []);
  ok(/^\[idea · #\/pilot\] A made-up note$/.test(note?.text ?? ""), `an idea reaches the desk as an idea: ${note?.text}`); await look(page, "e2-note"); await page.keyboard.press("Escape");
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
  await makePasskey(page); await page.goto(`${ORIGIN}/#/sandbox`); await page.waitForSelector("#sm-pdf", { state: "attached" });
  const pdf = join(dir, "own.pdf"); writeFileSync(pdf, await pdfOf("Jansen Loodgieters\nFactuur nummer: JL-2026-77\nFactuurdatum: 03-12-2026\nVervaldatum: 02-01-2027\nNL91 ABNA 0417 1643 00\nBTW 21%\nTotaal te betalen EUR 1.210,00"));
  await page.evaluate("document.querySelectorAll('details.fold').forEach((d)=>{d.open=true})"); await page.setInputFiles("#sm-pdf", pdf); await page.waitForSelector("#smp-price >> visible=true", { timeout: 25_000 });
  const f = page.locator("details.fold", { has: page.locator("#sm-pdf") });
  ok(await f.locator("#smp-price").inputValue() === "1000.00" && !(await f.locator("#smp-no").inputValue()).includes("JL-") && /JL-2026-77/.test(await f.innerText()) && await f.locator("#smp-name").inputValue() === "Example Supplier B.V.", `the amount is filled in from the PDF; its number is shown and stays here, its supplier is not even read (${await f.locator("#smp-price").inputValue()}, ${await f.locator("#smp-no").inputValue()}, ${await f.locator("#smp-name").inputValue()})`); await look(page, "q-own-pdf", true);
  await f.locator(".btn.primary").click(); ok(/Tick the box/.test(await f.innerText()), "nothing is sent before the person ticks that they choose it");
  await f.locator(".sm-ok input").check(); await f.locator(".btn.primary").click(); await f.locator(".note-ok").nth(1).waitFor({ timeout: 25_000 });
  ok(!sent.some((x) => /Jansen|ABNA|%PDF|JL-2026/.test(x)) && sent.some((x) => /sandbox\/invoices .*"made_up":true/.test(x)), "what went out: the fields, said to be made up; no name, no account, no number, no file");
  await page.fill("#sm-ai", 'Sure! ```json\n[{"supplier":"Made Up Paper","invoice_no":"MP-1","issue_date":"2026-12-01","due_date":"2026-12-31","vat_rate":21,"lines":[{"description":"Paper","quantity":2,"unit_price":"40.00"}]}]\n```');
  const g = page.locator("details.fold", { has: page.locator("#sm-ai") }); await g.locator(".sm-ok input").check(); await g.locator(".btn.primary").click(); await g.locator(".note-ok, .note-bad").first().waitFor({ timeout: 25_000 }); ok(/^1 came in/.test(await g.locator("[role=status]").innerText()), "and what their own AI made");
  if (shots) { await page.goto(`${ORIGIN}/#/books`); await page.waitForSelector("#view .bsc"); await page.waitForTimeout(900); await page.pdf({ path: join(shots, "books.pdf"), format: "A4" }); }
  }
  ok(errors.length === 0, `no console error: ${errors.join(" | ").slice(0, 300)}`);
} catch (e) { failed++; for (const p of browser.contexts().flatMap((x) => x.pages())) console.log("at", p.url(), (await p.innerText("#view").catch(() => "")).slice(0, 300).replace(/\s+/g, " "), "|", seen.join(" | ").slice(0, 400)); console.log("FAIL ", e instanceof Error ? e.stack?.slice(0, 900) : e); }
finally { await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true }); }
console.log(failed ? `pilot guide: ${failed} failed` : "pilot guide: all passed");
process.exit(failed ? 1 : 0);
