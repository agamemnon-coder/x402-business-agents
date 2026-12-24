// The first ten minutes of a pilot in Chromium (23 Dec 2026): a pilot key opens the company at once, with no passkey asked;
// the Welcome page's six steps: ten practice invoices, the small ones paid by Purser (here the passkey is made), a held
// one looked at, a big one signed, two questions (or skipped), the statement taken. A virtual authenticator stands in for Face ID and a
// stand-in for Claude, so nothing leaves this machine.
// Run: npx tsx test/browser/pilot-welcome.check.ts [screenshot dir]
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
import { seedCommittedSanctionsList } from "../support/sanctionsCloud.js";

process.env["OAUTH_TOKEN_KEY"] ??= Buffer.from("test-field-seal-key-not-a-secret").toString("base64");
const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 8890 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), "pilot-welcome-"));
let failed = 0;
const seen: string[] = [];
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const admin = await newAdminKey({ id: "owner", scopes: ["tenants", "read"], days: 30, now: new Date() });
const env: CloudEnv = {
  sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "blobs")), sessionSecret: "k".repeat(48), adminTokenSha256: "", adminKeys: admin.entry,
  rpId: "localhost", origin: ORIGIN, mailDomain: "", rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 },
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
const browser = await chromium.launch();
const LOOKS = [["desktop-light", 1440, 900, "light"], ["desktop-dark", 1440, 900, "dark"], ["phone-light", 390, 844, "light"], ["phone-dark", 390, 844, "dark"]] as const;
/** The page as it is, in light and dark, on a desktop and a phone. */
async function look(p: Page, name: string, fullPage = false) {
  for (const [tag, width, height, colorScheme] of LOOKS) {
    await p.setViewportSize({ width, height }); await p.emulateMedia({ colorScheme }); await p.waitForTimeout(120);
    ok(await p.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${name} fits, ${tag}`);
    if (shots) { await p.waitForTimeout(250); await p.screenshot({ path: join(shots, `${name}-${tag}.png`), fullPage }); }
  }
  await p.setViewportSize({ width: 1440, height: 900 });
}
async function person() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "light", permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage(), errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) { errors.push(m.text()); seen.push(m.text()); } });
  page.on("pageerror", (e) => { errors.push(String(e)); seen.push(String(e)); });
  page.setDefaultTimeout(12_000);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  return { page, errors };
}

try {
  await seedCommittedSanctionsList(env.sql);
  const auth = { authorization: `Bearer ${admin.key}`, "content-type": "application/json" };
  const made = (await (await handle(new Request(`${ORIGIN}/v1/admin/tenants`, { method: "POST", headers: auth, body: JSON.stringify({ slug: "pilot-een", name: "Bakker Techniek", owner: { display_name: "Sam" }, sandbox: true }) }), { ...env, adminPasskeys: "registered" } as CloudEnv)).json()) as { api_key?: string; error?: string };
  if (!made.api_key) throw new Error(JSON.stringify(made));
  const { page, errors } = await person();
  await page.goto(`${ORIGIN}/login`); await page.waitForSelector("#pilot-key");
  await page.fill("#pilot-key", made.api_key); await page.press("#pilot-key", "Enter");
  await page.waitForSelector(".auth.start.opening", { timeout: 15_000 });
  if (shots) for (const ms of [250, 500, 500]) { await page.waitForTimeout(ms); await page.screenshot({ path: join(shots, `1-opening-${ms}-${Date.now() % 10000}.png`) }); }
  await page.waitForSelector(".wl-s .now", { timeout: 15_000 });
  ok(page.url().endsWith("#/welcome"), "the key alone opens the company, on the Welcome page");
  ok(await page.locator("dialog.pkdlg").count() === 0, "and no passkey is asked for");
  ok(await page.locator("#rqp").isHidden(), "somebody in a pilot is not asked to request one");
  await look(page, "2-welcome", true);
  ok(await page.locator("#wl-get").count() === 1 && await page.locator("#wl-now input").count() === 0, "nothing is asked first: the one button brings the invoices in");
  ok(/Nothing yet/.test(await page.innerText("#wl-lane-pays")) && /Every payment/.test(await page.innerText("#wl-lane-sign")), "before the switch, the page says that every payment is signed");
  const t0 = Date.now();
  // A stand-in for Claude's answer (no key here, and nothing leaves this machine): the tokens of ten calls.
  const calls = Array.from({ length: 10 }, (_x, k) => ({ at: new Date().toISOString(), what: k % 4 === 3 ? "decide" : "read", tokens: 2980 + (k * 733) % 1900, ms: 1200 + k * 90 }));
  const sum = (w: string) => ({ calls: calls.filter((c) => c.what === w).length, tokens: calls.filter((c) => c.what === w).reduce((n, c) => n + c.tokens, 0) });
  await page.route("**/v1/sandbox/claude", (r) => r.fulfill({ json: { on: true, calls: 10, tokens: sum("read").tokens + sum("decide").tokens, input: 0, output: 0, cost_usd_micros: 41000, read: sum("read"), decide: sum("decide"), last_at: calls[0]!.at, recent: calls, reads: { used: 10, limit: 40, left: 30 } } }));
  // Each invoice comes into its lane as soon as it is read, before the ten are in: here the answer of the ten is held back.
  let let10 = (): void => undefined; const held = new Promise<void>((go) => { let10 = go; });
  await page.route("**/v1/sandbox/generate", async (r) => { const a = await r.fetch(); await held; await r.fulfill({ response: a }); });
  await page.click("#wl-get"); await page.waitForSelector(".wl-rows .wl-row", { timeout: 30_000 });
  ok(await page.locator("#wl-get:disabled").count() === 1, "the invoices show while the rest is still being read");
  await look(page, "2b-reading"); let10();
  await page.waitForSelector("#wl-small", { timeout: 60_000 });
  ok(await page.locator("#wl-lane-stop .wl-row").count() > 0, `one click and ${((Date.now() - t0) / 1000).toFixed(1)} s to the first stopped invoice (the reader is a stand-in, and the pictures taken on the way count)`);
  ok(await page.locator("dialog.pkdlg").count() === 0, "ten practice invoices without a passkey");
  await look(page, "3-invoices", true);
  await page.click("#wl-small"); await page.waitForSelector("dialog.pkdlg[open]");
  await look(page, "4-passkey");
  await page.click(".pkdlg .pk-b .btn:last-child"); await page.waitForSelector("dialog.pkdlg", { state: "detached" });
  ok(await page.locator("#wl-now .note-bad").count() === 1 && await page.locator("#wl-lane-pays .ok").count() === 0, "without the passkey nothing is switched on or paid");
  // The same company open in a second tab, on a small invoice, from before the limit is on: its button says a person signs.
  const href = (await page.locator("#wl-lane-pays a[href*='#/invoices/']").first().getAttribute("href"))!, other = await page.context().newPage();
  const kept = await page.evaluate("JSON.stringify(Object.entries(sessionStorage))") as string;
  await other.goto(`${ORIGIN}/login`); await other.evaluate(`${kept}.forEach(([k, v]) => sessionStorage.setItem(k, v))`);
  await other.goto(`${ORIGIN}/${href.slice(href.indexOf("#"))}`); await other.reload(); await other.waitForSelector("#pay .btn.sign, #pay .btn", { timeout: 20_000 });
  const before = (await other.innerText("#pay")).replace(/\s+/g, " "), pays: string[] = []; other.on("request", (r) => { if (/\/pay$/.test(r.url())) pays.push(r.url()); });
  // Pressed when the status cannot be read: nothing is asked. Pressed after the limit went on elsewhere: nothing is asked, and the page is drawn again.
  await other.route(/\/v1\/engine$/, (r) => r.abort()); await other.click("#pay .btn"); await other.waitForTimeout(1200);
  ok(pays.length === 0 && /did not answer/.test(await other.innerText("main")), "without the engine's answer the button asks for no payment");
  await other.unroute(/\/v1\/engine$/); await other.route(/\/v1\/engine$/, async (r) => { const a = await r.fetch(); await r.fulfill({ response: a, json: { ...(await a.json() as object), practice_limit: { currency: "EUR", amount: "500.00" } } }); });
  await other.click("#pay .btn"); await other.waitForTimeout(2500);
  const now = (await other.innerText("#pay")).replace(/\s+/g, " ");
  ok(/needs a signature/i.test(before) && pays.length === 0 && !/needs a signature/i.test(now), `a button that said "sign" pays nothing once the limit is on (${before.slice(0, 90)} -> ${now.slice(0, 160)})`);
  await other.close();
  await page.click("#wl-small"); await page.check("#privacy-ok"); await page.click("#pk-first");
  await page.waitForSelector("#wl-small-step.done", { timeout: 60_000 });
  ok(await page.locator("#wl-lane-pays .wl-why.ok").count() >= 2, `the small ones are paid without a signature (${(await page.innerText("#wl-lane-pays")).replace(/\s+/g, " ")})`);
  ok(/up to €500/.test(await page.innerText("#wl-lane-pays")) && /Everything else/.test(await page.innerText("#wl-lane-sign")), "after the switch, the page says Purser pays up to the limit");
  await look(page, "5-small-paid", true);
  await page.click("#wl-held"); await page.waitForSelector(".dhead", { timeout: 20_000 }); await page.waitForTimeout(800);
  await look(page, "6-held", true);
  await page.click("a.wl-back"); await page.waitForSelector("#wl-sign", { timeout: 20_000 });
  await page.click("#wl-sign"); await page.waitForSelector("#pay .btn", { timeout: 20_000 });
  await look(page, "7-big", true);
  await page.click("#pay .btn"); await page.waitForSelector("#pay details.about-sign", { timeout: 30_000 });
  await look(page, "7b-terms", true);
  await page.click("#pay .btn"); await page.waitForSelector("text=Ready. You can sign on this device.", { timeout: 20_000 });
  const res = page.waitForResponse((r) => /\/proposals\/[^/]+\/approve$/.test(r.url()) && r.request().method() === "POST", { timeout: 30_000 });
  await page.click("#pay .btn");
  ok(["approved", "executed"].includes(((await (await res).json()) as { status: string }).status), "the big one is signed with the passkey");
  await page.waitForTimeout(1500);
  let drawn = false; for (let n = 0; n < 60 && !drawn; n++) { await page.waitForTimeout(250); drawn = await page.evaluate("(() => { const c = document.querySelector('.purser-note canvas'); if (!c || !c.width) return false; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 400) if (d[i]) return true; return false; })()"); }
  ok(drawn, "the signed note is drawn"); if (shots) await page.screenshot({ path: join(shots, "8a-note.png") }); await look(page, "8-signed", true);
  ok(await page.locator("#trace li").count() === 5 && await page.locator("#trace .wait").count() === 0, `the payment is followed to the books (${(await page.innerText("#trace")).replace(/\\s+/g, " ").slice(0, 400)})`);
  await page.click("a.wl-back"); await page.waitForSelector("#wl-n", { timeout: 20_000 });
  await look(page, "8b-questions", true);
  await page.click("#wl-skip"); await page.waitForSelector("#wl-ask", { timeout: 20_000 });
  ok(await page.locator(".wl-all").count() === 1, "the two questions can be skipped, and are one button away"); await look(page, "8c-skipped", true);
  await page.click("#wl-ask"); await page.waitForSelector("#wl-n");
  await page.evaluate("(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('purser.cloud.steps.')), v = JSON.parse(localStorage.getItem(k)); delete v.saved; localStorage.setItem(k, JSON.stringify(v)); })()");
  await page.fill("#wl-n", "120"); await page.fill("#wl-h", "26");
  ok(/Show what it saves me/.test(await page.innerText(".wl-q button[type=submit]")), "the button says what comes next");
  await page.click(".wl-q button[type=submit]"); await page.waitForSelector("#wl-pdf", { timeout: 20_000 });
  await look(page, "9-saved", true);
  const file = page.waitForEvent("download"); await page.click("#wl-pdf");
  ok((await file).suggestedFilename() === "purser-hours-saved.pdf", "the statement is a PDF");
  await page.waitForSelector(".wl-all", { timeout: 20_000 }); await look(page, "10-all", true);
  await page.goto(`${ORIGIN}/#/overview`); await page.waitForSelector(".td-h", { timeout: 20_000 }); await page.waitForTimeout(1200); await look(page, "11-home", true);
  await page.goto(`${ORIGIN}/#/invoices`); await page.waitForSelector("a.row", { timeout: 20_000 });
  const said = await page.$$eval("a.row", (l) => l.filter((x) => !x.classList.contains("s-paid")).map((x) => x.querySelector(".why")!.textContent));
  ok(said.length > 0 && said.every((x) => !!x), `the list says of each unpaid invoice why (${said.join(" | ").slice(0, 300)})`); await look(page, "13-list", true);
  await page.goto(`${ORIGIN}/#/sandbox`); await page.waitForSelector(".sb", { timeout: 20_000 }); await look(page, "12-sandbox", true);
  await page.goto(`${ORIGIN}/#/settings`); await page.waitForSelector("#negotiation-agent", { state: "attached", timeout: 20_000 });
  ok(await page.locator("#negotiation-agent a[href$='/try/negotiate']").count() === 1, "the negotiation agent is a beta in Settings");
  // The company's name: one field, and the page carries it at once.
  await page.locator("#set-name").scrollIntoViewIfNeeded(); ok(await page.locator("#set-name-save").isDisabled(), "the name is saved only when it is another one");
  await page.fill("#set-name", "Bakkerij De Nieuwe Korst B.V."); if (shots) await page.screenshot({ path: join(shots, "14-name.png") });
  await page.click("#set-name-save"); await page.waitForSelector("text=/The name is changed|De naam is gewijzigd/", { timeout: 20_000 });
  if (shots) await page.screenshot({ path: join(shots, "15-name-saved.png") });
  await page.reload(); await page.waitForSelector("#set-name", { state: "attached", timeout: 20_000 });
  ok(await page.inputValue("#set-name") === "Bakkerij De Nieuwe Korst B.V.", "the new name stands after the page is opened again");
  ok(errors.length === 0, `no page logs an error ${errors.join(" | ").slice(0, 400)}`);
} catch (e) { failed++; console.log("FAIL ", String(e).slice(0, 600), "|", seen.join(" | ").slice(0, 900)); if (shots) for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: join(shots, "failed.png"), fullPage: true }).catch(() => undefined);
} finally {
  await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : "all good");
process.exit(failed ? 1 : 0);
