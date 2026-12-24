// The first ten minutes of a pilot in Chromium (23 Dec 2026): a pilot key opens the company at once, with no passkey asked;
// the first minute plays (cloud/src/consoleOpening.ts), and what it shows is what the record holds; its one button leads to
// the invoice, where the passkey is made and the payment signed; then the other steps of the Welcome page: the small ones paid
// by Purser, a held one looked at, the two questions, the statement taken. A second person skips it while it still loads.
// A virtual authenticator stands in for Face ID and a stand-in for Claude, so nothing leaves this machine.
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
// Software drawing is allowed here (the page itself refuses it and shows the still picture), so the moving one is walked too.
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const SOFT_GL = "{const g=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,o){return g.call(this,t,t==='webgl'?{...o,failIfMajorPerformanceCaveat:false}:o)}}";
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
async function person(calm = false) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "light", reducedMotion: calm ? "reduce" : "no-preference", permissions: ["clipboard-read", "clipboard-write"] });
  if (!calm) await ctx.addInitScript(SOFT_GL);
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
  const firm = async (slug: string, name: string): Promise<string> => {
    const made = (await (await handle(new Request(`${ORIGIN}/v1/admin/tenants`, { method: "POST", headers: auth, body: JSON.stringify({ slug, name, owner: { display_name: "Sam" }, sandbox: true }) }), { ...env, adminPasskeys: "registered" } as CloudEnv)).json()) as { api_key?: string; error?: string };
    if (!made.api_key) throw new Error(JSON.stringify(made));
    return made.api_key;
  };
  /** The company's invoices as the engine holds them, read with the page's own session. */
  type Inv = { id: string; status: string; vendor: string; total: string; findings: { code: string }[] };
  const record = async (p: Page): Promise<Inv[]> => (await p.evaluate("fetch('/v1/engine/invoices',{headers:{authorization:'Bearer '+JSON.parse(sessionStorage.getItem('purser.cloud.session')).token}}).then((r)=>r.json()).then((x)=>x.items)")) as Inv[];
  const N = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"].map((x) => x.toLowerCase());
  const one = await firm("pilot-een", "Bakker Techniek"), two = await firm("pilot-twee", "Pilot 07");
  const { page, errors } = await person();
  // A stand-in for Claude's answer (no key here, and nothing leaves this machine): the tokens of ten calls.
  const calls = Array.from({ length: 10 }, (_x, k) => ({ at: new Date().toISOString(), what: k % 4 === 3 ? "decide" : "read", tokens: 2980 + (k * 733) % 1900, ms: 1200 + k * 90 }));
  const sum = (w: string) => ({ calls: calls.filter((c) => c.what === w).length, tokens: calls.filter((c) => c.what === w).reduce((n, c) => n + c.tokens, 0) });
  await page.route("**/v1/sandbox/claude", (r) => r.fulfill({ json: { on: true, calls: 10, tokens: sum("read").tokens + sum("decide").tokens, input: 0, output: 0, cost_usd_micros: 41000, read: sum("read"), decide: sum("decide"), last_at: calls[0]!.at, recent: calls, reads: { used: 10, limit: 40, left: 30 } } }));
  await page.goto(`${ORIGIN}/login`); await page.waitForSelector("#pilot-key");
  await page.fill("#pilot-key", one); await page.press("#pilot-key", "Enter");
  await page.waitForSelector("#opening[open]", { timeout: 15_000 });
  ok(await page.locator("#opening .po-skip").isVisible(), "the key alone opens the company: the first minute, with Skip in sight");
  if (shots) for (let n = 0; n < 9; n++) { await page.waitForTimeout(1500); await page.screenshot({ path: join(shots, `1-minute-${n}.png`) }); }
  await page.waitForSelector("#opening .po-sign.on", { timeout: 90_000 });
  ok(await page.locator("dialog.pkdlg").count() === 0, "and no passkey is asked for");
  const inv = await record(page), held = inv.filter((i) => ["blocked", "needs_review", "needs_vendor"].includes(i.status)), ends = (await page.innerText("#opening .po-end")).replace(/\s+/g, " ");
  ok(inv.length === 10 && ends.includes(`Purser stopped ${N[held.length]}`), `the picture counts what the record holds: ${ends.slice(0, 200)}`);
  ok(await page.locator("#opening .po-stop li a").count() === held.length && !/\bpaid\b|\bsigned\b/i.test(ends) && inv.every((i) => i.status !== "paid"), "each stopped one with its reason; nothing is said to be paid, because nothing is");
  await look(page, "1-end");
  const toSign = (await page.locator("#opening .po-sign a.po-go").getAttribute("href"))!, big = inv.find((i) => toSign.endsWith(i.id))!;
  ok(big.status === "ready" && (await page.innerText("#opening .po-sign a.po-go")).includes(`€${Number(big.total).toLocaleString("en-GB", { minimumFractionDigits: 2 })}`), `one button, with the amount that is signed (${big.total})`);
  await page.click("#opening .po-sign a.po-go"); await page.waitForSelector("#opening", { state: "detached" }); await page.waitForSelector("#pay .btn", { timeout: 20_000 });
  ok(page.url().endsWith(toSign), "it opens that invoice"); await look(page, "2-big", true);
  // The passkey is made here, at the first thing that needs it. Put off, nothing is asked for.
  await page.click("#pay .btn"); await page.waitForSelector("dialog.pkdlg[open]"); await look(page, "3-passkey");
  await page.click(".pkdlg .pk-b .btn:last-child"); await page.waitForSelector("dialog.pkdlg", { state: "detached" });
  ok((await record(page)).find((i) => i.id === big.id)!.status === "ready", "without the passkey nothing is asked or signed");
  await page.reload(); await page.goto(`${ORIGIN}/#/welcome`); await page.waitForSelector("#wl-small", { timeout: 20_000 });
  ok(await page.locator("#opening").count() === 0, "the first minute plays once: a reload shows the Welcome page");
  ok(await page.locator("#rqp").isHidden(), "somebody in a pilot is not asked to request one");
  await look(page, "4-welcome", true);
  ok(/Nothing yet/.test(await page.innerText("#wl-lane-pays")) && /Every payment/.test(await page.innerText("#wl-lane-sign")), "before the switch, the page says that every payment is signed");
  await page.goto(`${ORIGIN}/${toSign}`); await page.waitForSelector("#pay .btn", { timeout: 20_000 });
  await page.click("#pay .btn"); await page.waitForSelector("dialog.pkdlg[open]"); await page.check("#privacy-ok"); await page.click("#pk-first");
  await page.waitForSelector("#pay details.about-sign", { timeout: 30_000 });
  await look(page, "7b-terms", true);
  await page.click("#pay .btn"); await page.waitForSelector("text=Ready. You can sign on this device.", { timeout: 20_000 });
  const res = page.waitForResponse((r) => /\/proposals\/[^/]+\/approve$/.test(r.url()) && r.request().method() === "POST", { timeout: 30_000 });
  await page.click("#pay .btn");
  ok(["approved", "executed"].includes(((await (await res).json()) as { status: string }).status), "the big one is signed with the passkey");
  await page.waitForTimeout(1500);
  let drawn = false; for (let n = 0; n < 60 && !drawn; n++) { await page.waitForTimeout(250); drawn = await page.evaluate("(() => { const c = document.querySelector('.purser-note canvas'); if (!c || !c.width) return false; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 400) if (d[i]) return true; return false; })()"); }
  ok(drawn, "the signed note is drawn"); if (shots) await page.screenshot({ path: join(shots, "8a-note.png") }); await look(page, "8-signed", true);
  const steps = page.locator('#thread [role="tab"]'), way = (await page.innerText("#thread")).replace(/\s+/g, " ");
  ok(await steps.count() === 6 && (await steps.last().getAttribute("aria-selected")) === "true" && /Signed/.test(way) && /Paid/.test(way) && /Booked Entries/.test(way) && /Paid and proved/.test(way), `the payment is followed to the books and the proof (${way.slice(0, 300)})`);
  const states = await page.$$eval('#thread [role="tab"]', (l) => l.map((e) => [(e as HTMLElement).dataset.step, (e as HTMLElement).dataset.state].join(" ")));
  ok(states.join(", ") === "invoice done, checked done, signed done, paid done, booked done, proof done", `and each step is done (${states.join(", ")})`);
  await page.click("a.wl-back"); await page.waitForSelector("#wl-small", { timeout: 20_000 }); await look(page, "9-small", true);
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
  await page.click("#wl-small");
  await page.waitForSelector("#wl-small-step.done", { timeout: 60_000 });
  ok(await page.locator("#wl-lane-pays .wl-why.ok").count() >= 2, `the small ones are paid without a signature (${(await page.innerText("#wl-lane-pays")).replace(/\s+/g, " ")})`);
  ok(/up to €500/.test(await page.innerText("#wl-lane-pays")) && /Everything else/.test(await page.innerText("#wl-lane-sign")), "after the switch, the page says Purser pays up to the limit");
  await look(page, "10-small-paid", true);
  await page.click("#wl-held"); await page.waitForSelector(".dhead", { timeout: 20_000 }); await page.waitForTimeout(800);
  await look(page, "11-held", true);
  await page.click("a.wl-back"); await page.waitForSelector("#wl-n", { timeout: 20_000 }); await look(page, "12-questions", true);
  ok(await page.locator("#wl-skip").isVisible(), "the two questions come when the answer pays off, and can be skipped");
  await page.click("#wl-skip"); await page.waitForSelector("#wl-ask", { timeout: 20_000 });
  ok(await page.locator(".wl-all").count() === 1, "the two questions can be skipped, and are one button away"); await look(page, "12b-skipped", true);
  await page.click("#wl-ask"); await page.waitForSelector("#wl-n");
  await page.evaluate("(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('purser.cloud.steps.')), v = JSON.parse(localStorage.getItem(k)); delete v.saved; localStorage.setItem(k, JSON.stringify(v)); })()");
  await page.fill("#wl-n", "120"); await page.fill("#wl-h", "26");
  ok(/Show what it saves me/.test(await page.innerText(".wl-q button[type=submit]")), "the button says what comes next");
  await page.click(".wl-q button[type=submit]"); await page.waitForSelector("#wl-pdf", { timeout: 20_000 });
  await look(page, "13-saved", true);
  const file = page.waitForEvent("download"); await page.click("#wl-pdf");
  ok((await file).suggestedFilename() === "purser-hours-saved.pdf", "the statement is a PDF");
  await page.waitForSelector(".wl-all", { timeout: 20_000 }); await look(page, "14-all", true);
  await page.goto(`${ORIGIN}/#/overview`); await page.waitForSelector(".td-h", { timeout: 20_000 }); await page.waitForTimeout(1200); await look(page, "15-home", true);
  await page.goto(`${ORIGIN}/#/invoices`); await page.waitForSelector("a.row", { timeout: 20_000 });
  const said = await page.$$eval("a.row", (l) => l.filter((x) => !x.classList.contains("s-paid")).map((x) => x.querySelector(".why")!.textContent));
  ok(said.length > 0 && said.every((x) => !!x), `the list says of each unpaid invoice why (${said.join(" | ").slice(0, 300)})`); await look(page, "16-list", true);
  await page.goto(`${ORIGIN}/#/sandbox`); await page.waitForSelector(".sb", { timeout: 20_000 }); await look(page, "17-sandbox", true);
  await page.goto(`${ORIGIN}/#/settings`); await page.waitForSelector("#negotiation-agent", { state: "attached", timeout: 20_000 });
  ok(await page.locator("#negotiation-agent a[href$='/try/negotiate']").count() === 1, "the negotiation agent is a beta in Settings");
  // Played again from Help: the same company, its first ten as they stand now. The one that was signed is not offered again.
  await page.click("#helpbtn"); await page.click("#again"); await page.waitForSelector("#opening .po-end .on", { timeout: 90_000 }); await page.waitForSelector("#opening .po-sign.on", { timeout: 30_000 });
  const again = (await page.innerText("#opening .po-end")).replace(/\s+/g, " "), now2 = await record(page);
  ok(now2.length === 10 && /Purser paid /.test(again) === now2.filter((i) => i.status === "paid" && i.id !== big.id).length > 0 && await page.locator(`#opening a.po-go[href$="${big.id}"]`).count() === 0, `again from Help, by the record of now: ${again.slice(0, 260)}`);
  await look(page, "18-again"); await page.keyboard.press("Escape"); await page.waitForSelector("#opening", { state: "detached" });
  // Skip is pressed in the same turn it appears, before the card is painted: the first minute goes, stays gone, and can be played again.
  const gone = async () => { await page.click("#helpbtn"); return page.evaluate(() => { document.querySelector<HTMLElement>("#again")!.click(); const early = !!document.querySelector("#opening .po-skip"); document.querySelector<HTMLElement>("#opening .po-skip")?.click(); return early; }); };
  for (const n of [1, 2]) { const early = await gone(); await page.waitForSelector("#opening", { state: "detached", timeout: 2_000 }); await page.waitForTimeout(600); ok(early && await page.locator("#opening").count() === 0, `Skip before anything is ready closes the first minute, and it stays closed (${n})`); }

  // Somebody who asked for less motion, and skips it while the ten are still coming in: the page goes on with the same ten.
  const B = await person(true); let asked = 0;
  let let10 = (): void => undefined; const wait10 = new Promise<void>((go) => { let10 = go; });
  await B.page.route("**/v1/sandbox/generate", async (r) => { asked++; await wait10; await r.continue(); });
  await B.page.goto(`${ORIGIN}/login`); await B.page.waitForSelector("#pilot-key"); await B.page.fill("#pilot-key", two); await B.page.press("#pilot-key", "Enter");
  await B.page.waitForSelector("#opening .po-card", { timeout: 15_000 }); await look(B.page, "20-still-card");
  ok(await B.page.locator("#opening canvas.po-cv").count() === 0, "with less motion nothing moves: the card stands still");
  await B.page.keyboard.press("Tab"); ok(await B.page.evaluate("document.activeElement.className") === "po-skip", "Skip is the first stop of the Tab key"); await B.page.keyboard.press("Enter");
  await B.page.waitForSelector("#opening", { state: "detached" }); await B.page.waitForSelector("#wl-now .wl-w", { timeout: 30_000 });
  ok(await B.page.locator("#wl-now .wl-w").count() === 1 && await B.page.locator("#wl-get").count() === 0, "skipped: the page says they are being read, and offers no second ten"); await look(B.page, "21-skipped", true); let10();
  await B.page.waitForSelector("#wl-small", { timeout: 30_000 }); ok(asked === 1 && (await record(B.page)).length === 10, "ten came in, once");
  // Her key came from a batch: "Pilot 07" is nobody's name. The card says so, and takes the real one.
  const card = async () => (await B.page.locator(".wl-cn").textContent())!;
  ok(await card() === "Your company", "no made-up name is engraved"); await look(B.page, "21b-no-name", true);
  await B.page.click("#wl-co"); await B.page.fill("#wl-name", "Van den Bergh & Zonen Installatietechniek B.V."); await look(B.page, "21c-name"); await B.page.click(".wl-askf button");
  await B.page.waitForSelector(".wl-askf", { state: "detached", timeout: 20_000 });
  ok(await card() === "Van den Bergh & Zonen Installatietechniek B.V." && await B.page.locator("#wl-co, dialog.pkdlg").count() === 0, "the name is kept, without a passkey, and not asked again");
  await B.page.click("#helpbtn"); await B.page.click("#again"); await B.page.waitForSelector("#opening .po-sign.on", { timeout: 30_000 }); await look(B.page, "22-still-end");
  ok(await B.page.locator("#opening .po-paper").count() === 10, "the still picture has all ten"); ok(B.errors.length === 0, `and logs no error ${B.errors.join(" | ").slice(0, 300)}`);

  // The film is a file of its own where the portal comes in parts. Here that file is slow, and then never comes: the first
  // picture stands meanwhile with Skip, and the page goes on without the film, with the same ten invoices. (Where the page
  // is still one, partsOf is this check's own; where it comes in parts, the file's request is.)
  const three = await firm("pilot-drie", "Bakker Techniek"), C = await person(); let made10 = 0, fail = (): void => undefined; const failed10 = new Promise<void>((go) => { fail = go; });
  await C.page.exposeFunction("filmWaits", () => failed10);
  await C.page.addInitScript("window.partsOf=async(name)=>{if(name==='openingView'){await window.filmWaits();throw new Error('did not come')}}");
  await C.page.route("**/assets/portal/opening.*", async (r) => { await failed10; await r.abort(); });
  await C.page.route("**/v1/sandbox/generate", async (r) => { made10++; await r.continue(); });
  await C.page.goto(`${ORIGIN}/login`); await C.page.fill("#pilot-key", three); await C.page.press("#pilot-key", "Enter");
  await C.page.waitForSelector("#opening[open] .po-skip"); await C.page.waitForTimeout(700); await look(C.page, "23-first-picture");
  const at = async () => JSON.stringify(await C.page.locator("#opening .po-say").boundingBox()), was = await at(); await C.page.waitForTimeout(400);
  ok(await C.page.locator("#opening .po-say").innerText() === "Purser checks your invoices and pays what you approve." && await C.page.locator("#opening .po-skip").isVisible() && was === await at() && await C.page.locator("#opening :is(canvas, .po-asks, .po-end)").count() === 0, "while the film is on its way: one sentence and Skip, and nothing empty");
  fail(); await C.page.waitForSelector("#opening", { state: "detached" }); await C.page.waitForSelector("#wl-small", { timeout: 30_000 });
  ok(made10 === 1 && (await record(C.page)).length === 10 && await C.page.locator("#wl-now .note-bad").count() === 0, "the film never came: the page goes on without it, with the ten invoices, asked for once"); await look(C.page, "24-no-film", true);
  await C.page.click("#helpbtn"); await C.page.click("#again"); await C.page.waitForTimeout(500);
  ok(await C.page.locator("#opening").count() === 0 && await C.page.locator("#wl-small").count() === 1, "asked for again from Help: the first steps, and no empty film");
  ok(C.errors.length === 0, `and logs no error ${C.errors.join(" | ").slice(0, 300)}`);
  ok(errors.length === 0, `no page logs an error ${errors.join(" | ").slice(0, 400)}`);
} catch (e) { failed++; console.log("FAIL ", String(e).slice(0, 600), "|", seen.join(" | ").slice(0, 900)); if (shots) for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: join(shots, "failed.png"), fullPage: true }).catch(() => undefined);
} finally {
  await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : "all good");
process.exit(failed ? 1 : 0);
