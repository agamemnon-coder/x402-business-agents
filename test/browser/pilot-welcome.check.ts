// The first ten minutes of a pilot in Chromium (23 Dec 2026; one thing at a time since 28 Dec): a pilot key opens the company at
// once, with no passkey asked; the first minute plays (cloud/src/consoleOpening.ts), an example that makes nothing, and ends in
// the thank-you and one button; then the Welcome page, a step at a time: one invoice, one with a trap, one that is signed (there
// the passkey is made), a small one Purser pays, one of the company's own. Until a button is pressed nothing comes in.
// A virtual authenticator stands in for Face ID; nothing leaves this machine. Test money only.
// Run: npx tsx test/browser/pilot-welcome.check.ts [screenshot dir]
import { acceptTerms } from "./pilotEnter.js";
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
import { receiveEmail } from "../../cloud/src/mail.js";
import { fileMail } from "../../cloud/src/edge/inbox.js";
import { EN } from "../fakes/apInvoices.js";
import { pdfOf } from "../fakes/pdf.js";
import { recordTestAgreement } from "../support/pilotAgreement.js";
import { seedCommittedSanctionsList } from "../support/sanctionsCloud.js";

process.env["OAUTH_TOKEN_KEY"] ??= Buffer.from("test-field-seal-key-not-a-secret").toString("base64");
// CHECK_SLOW=4 waits longer on a busy machine; a second argument takes only the pictures with that in their name.
const shots = process.argv[2] ?? "", only = process.argv[3] ?? "", SLOW = Number(process.env.CHECK_SLOW ?? 1);
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 8890 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), "pilot-welcome-"));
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
const BILL = (n: number, iban: string, who: string) => EN.replaceAll("BTX-2026-21", `BTX-2026-${n}`).replace("1,554.62", `${n * 10}.00`).replace("295.38", (n * 1.9).toFixed(2)).replace("1,850.00", (n * 11.9).toFixed(2)).replace("DE89 3704 0044 0532 0130 00", iban).replaceAll("Bergtex Textil GmbH", who).replace("16 November 2026", new Date(Date.now() + 20 * 86_400_000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }));
async function person(calm = false) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "light", reducedMotion: calm ? "reduce" : "no-preference", permissions: ["clipboard-read", "clipboard-write"] });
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
  const companies = new Map<string, string>();
  const firm = async (slug: string, name: string): Promise<string> => {
    const made = (await (await handle(new Request(`${ORIGIN}/v1/admin/tenants`, { method: "POST", headers: auth, body: JSON.stringify({ slug, name, owner: { display_name: "Sam" }, sandbox: true }) }), { ...env, adminPasskeys: "registered" } as CloudEnv)).json()) as { api_key?: string; error?: string; tenant?: { id: string } };
    if (!made.api_key) throw new Error(JSON.stringify(made));
    companies.set(slug, made.tenant!.id);
    return made.api_key;
  };
  /** The company's invoices as the engine holds them, read with the page's own session. */
  type Inv = { id: string; status: string; vendor: string; total: string; findings: { code: string }[] };
  const record = async (p: Page): Promise<Inv[]> => (await p.evaluate("fetch('/v1/engine/invoices',{headers:{authorization:'Bearer '+JSON.parse(sessionStorage.getItem('purser.cloud.session')).token}}).then((r)=>r.json()).then((x)=>x.items)")) as Inv[];
  const one = await firm("pilot-een", "Bakker Techniek"), two = await firm("pilot-twee", "Pilot 07");
  const { page, errors } = await person();
  // A stand-in for Claude's answer (no key here, and nothing leaves this machine): the tokens of ten calls.
  const calls = Array.from({ length: 10 }, (_x, k) => ({ at: new Date().toISOString(), what: k % 4 === 3 ? "decide" : "read", tokens: 2980 + (k * 733) % 1900, ms: 1200 + k * 90 }));
  const sum = (w: string) => ({ calls: calls.filter((c) => c.what === w).length, tokens: calls.filter((c) => c.what === w).reduce((n, c) => n + c.tokens, 0) });
  await page.route("**/v1/sandbox/claude", (r) => r.fulfill({ json: { on: true, calls: 10, tokens: sum("read").tokens + sum("decide").tokens, input: 0, output: 0, cost_usd_micros: 41000, read: sum("read"), decide: sum("decide"), last_at: calls[0]!.at, recent: calls, reads: { used: 10, limit: 40, left: 30 } } }));
  let asked1 = 0; page.on("request", (r) => { if (/\/v1\/sandbox\/generate$/.test(r.url()) && !/"plan":true/.test(r.postData() ?? "")) asked1++; });
  await page.goto(`${ORIGIN}/login`); await page.waitForSelector("#pilot-key");
  await page.fill("#pilot-key", one); await page.press("#pilot-key", "Enter");
  // 27 Dec 2026: the terms first: the key is filled in, the box is not, and nothing opened yet.
  await page.waitForSelector("#terms-ok"); ok(await page.isDisabled("#start-go") && !(await page.isChecked("#terms-ok")) && await page.locator("#opening").count() === 0, "the terms come before anything opens, and nobody ticked them for the person");
  await look(page, "0-terms"); await acceptTerms(page);
  await page.waitForSelector("#opening[open]", { timeout: 15_000 });
  const text = () => page.innerText("#opening .po-txt").then((t) => t.replace(/\s+/g, " ").trim()), at = () => page.locator("#po-next").boundingBox(), size = page.viewportSize()!;
  // Nothing runs under the button or out of the side, on the smallest phones too, with their address bar in the way.
  const fits = async () => { const bad: string[] = []; for (const [w, h] of [[390, 664], [360, 640], [375, 553], [844, 390], [size.width, size.height]] as const) { await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(80); const g = await page.evaluate(() => { const b = document.querySelector(".po-bar")!.getBoundingClientRect(), k = [...document.querySelectorAll(".po-said > *, .po-said .ln")].map((e) => e.getBoundingClientRect()); return [Math.round(b.top - Math.max(...k.map((x) => x.bottom))), Math.round(innerWidth - Math.max(...[...document.querySelectorAll(".po-said .ln")].map((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().right; })))]; }); if (g[0]! < 0 || g[1]! < 8) bad.push(`${w}x${h}: ${g.join(" and ")}`); } return bad; };
  await page.waitForSelector("#opening .po-win.in"); await page.waitForTimeout(1200); await look(page, "1-thanks");  const f1 = await fits(); ok(f1.length === 0, `screen 1: every word above the button and inside the page, on five sizes (${f1.join("; ")})`); const t1 = await text(), at1 = await at();
  ok(/^(?:Purser )?Max Geurtsen Founder of Purser Thank you for testing Purser\./.test(t1) && await page.locator("#opening :is(button, a, input)").count() === 1, `the key alone opens the company: a thank-you first, from who made it, and one button (${t1})`);
  await page.click("#po-next"); await page.waitForSelector("#opening .po-doc.k1"); await page.waitForTimeout(400); await look(page, "1-near");
  const paper = await page.locator(".po-doc.d0").evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e).color]); ok(paper[0] === "rgb(255, 255, 255)" && paper[1] === "rgb(11, 28, 44)", `paper is white with dark ink, in the dark too (${paper.join(", ")})`);
  await page.waitForSelector("#opening.bad .po-late.on", { timeout: 20_000 }); await page.waitForTimeout(500); await look(page, "1-wrong"); const t2 = await text(), at2 = await at();
  ok(/^(?:Purser )?But one number is wrong\. The supplier is known The amount adds up The account number is different This .*240\.00 was about to go to the wrong account/.test(t2) && /4931/.test(await page.innerText(".po-doc.d0 .po-acc u")) && /2051/.test(await page.innerText(".po-doc.d0 .po-own")), `one number is wrong, and it is shown which (${t2})`);
  await page.waitForSelector(".po-doc.k4", { timeout: 20_000 }); await page.waitForTimeout(1500); await look(page, "1-stopped"); const f2 = await fits(); ok(f2.length === 0, `screen 2: every word above the button and inside the page, on five sizes (${f2.join("; ")})`); 
  await page.click("#po-next"); await page.waitForSelector(".po-doc.d1.k5", { timeout: 20_000 }); await page.waitForTimeout(900); await look(page, "1-decide");  const f3 = await fits(); ok(f3.length === 0, `screen 3: every word above the button and inside the page, on five sizes (${f3.join("; ")})`); const t3 = await text(), at3 = await at();
  ok(/^(?:Purser )?Purser does the work\. You decide\./.test(t3) && /all test money/.test(t3) && !/Bakker/.test(await page.innerText("#opening")) && [at2, at3].every((x) => Math.abs(x!.x - at1!.x) < 3 && Math.abs(x!.y - at1!.y) < 3), `the last screen: you decide, and it is all test money; the button never moved (${t3})`);
  ok(asked1 === 0 && (await record(page)).length === 0 && await page.locator("dialog.pkdlg").count() === 0, "the welcome made nothing, read nothing and asked for no passkey");
  await page.click("#po-next"); await page.waitForSelector("#opening", { state: "detached" }); await page.waitForSelector("#wl-get"); await look(page, "2-get", true);
  ok(await page.locator("#wl-now .btn").count() === 1 && await page.locator("#wl-more").isHidden() && /Step 1 of 5/.test(await page.innerText(".sg-d")), "the first step: one sentence, one button, nothing under it");
  // Pressed: one invoice comes in, and only one.
  await page.click("#wl-get"); await page.waitForSelector("#wl-next", { timeout: 30_000 }); let inv = await record(page);
  ok(asked1 === 1 && inv.length === 1 && inv[0]!.status === "ready" && /Purser found nothing wrong/.test(await page.innerText("#wl-now")), `one invoice, read and checked (${inv[0]!.vendor} ${inv[0]!.total})`); await look(page, "3-first", true);
  await page.reload(); await page.waitForSelector("#wl-held-in", { timeout: 20_000 }); ok(await page.locator("#opening").count() === 0 && asked1 === 1, "the film plays once, and a reload asks for nothing"); ok(await page.locator("#rqp").isHidden(), "somebody in a pilot is not asked to request one");
  await page.click("#wl-held-in"); await page.waitForSelector("a#wl-held", { timeout: 30_000 }); inv = await record(page);
  const held = inv.filter((i) => ["blocked", "needs_review", "needs_vendor"].includes(i.status)); ok(inv.length === 2 && held.length === 1 && /Bank account differs/.test(await page.innerText("#wl-now")), "the trap is stopped, with why"); await look(page, "4-trap", true);
  await page.click("a#wl-held"); await page.waitForSelector(".dhead", { timeout: 20_000 }); await page.waitForTimeout(800); await look(page, "5-held", true);
  await page.click("a.wl-back"); await page.waitForSelector("#wl-sign-in", { timeout: 20_000 }); await page.click("#wl-sign-in"); await page.waitForSelector("a#wl-sign", { timeout: 30_000 }); await look(page, "6-sign", true);
  await page.click("#wl-more > summary"); await look(page, "6b-everything", true);
  ok(/Nothing yet/.test(await page.innerText("#wl-lane-pays")) && /Every payment/.test(await page.innerText("#wl-lane-sign")), "before the switch, the page says that every payment is signed"); await page.click("#wl-more > summary");
  const toSign = (await page.locator("a#wl-sign").getAttribute("href"))!; inv = await record(page); const big = inv.find((i) => toSign.endsWith(i.id))!;
  ok(inv.length === 3 && asked1 === 3 && Number(big.total) > 500 && big.status === "ready", `three invoices for three presses; the one to sign is ${big.total}`);
  await page.click("a#wl-sign"); await page.waitForSelector("#pay .btn", { timeout: 20_000 }); ok(page.url().endsWith(toSign), "it opens that invoice"); await look(page, "7-big", true);
  // The passkey is made here, at the first thing that needs it. Put off, nothing is asked for.
  await page.click("#pay .btn"); await page.waitForSelector("dialog.pkdlg[open]"); await look(page, "7a-passkey");
  await page.click(".pkdlg .pk-b .btn:last-child"); await page.waitForSelector("dialog.pkdlg", { state: "detached" });
  ok((await record(page)).find((i) => i.id === big.id)!.status === "ready", "without the passkey nothing is asked or signed");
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
  ok(await steps.count() === 6 && (await steps.last().getAttribute("aria-selected")) === "true" && /Signed/.test(way) && /Paid/.test(way) && /Booked Entr(?:y|ies)/.test(way) && /Paid and proved/.test(way), `the payment is followed to the books and the proof (${way.slice(0, 300)})`);
  const states = await page.$$eval('#thread [role="tab"]', (l) => l.map((e) => [(e as HTMLElement).dataset.step, (e as HTMLElement).dataset.state].join(" ")));
  ok(states.join(", ") === "invoice done, checked done, signed done, paid done, booked done, proof done", `and each step is done (${states.join(", ")})`);
  await page.click("a.wl-back"); await page.waitForSelector("#wl-small", { timeout: 20_000 }); await look(page, "9-small", true);
  // The same company open in a second tab, on a small invoice, from before the limit is on: its button says a person signs.
  const href = (await page.locator("#wl-lane-pays a[href*='#/invoices/']").first().getAttribute("href"))!, other = await page.context().newPage();
  const kept = await page.evaluate("JSON.stringify(Object.entries(sessionStorage))") as string;
  await other.goto(`${ORIGIN}/login`); await other.evaluate(`${kept}.forEach(([k, v]) => sessionStorage.setItem(k, v))`);
  await other.goto(`${ORIGIN}/${href.slice(href.indexOf("#"))}`); await other.reload(); await other.waitForSelector("#pay .btn.sign, #pay .btn", { timeout: 20_000 * SLOW });
  const before = (await other.innerText("#pay")).replace(/\s+/g, " "), pays: string[] = []; other.on("request", (r) => { if (/\/pay$/.test(r.url())) pays.push(r.url()); });
  // Pressed when the status cannot be read: nothing is asked. Pressed after the limit went on elsewhere: nothing is asked, and the page is drawn again.
  await other.route(/\/v1\/engine$/, (r) => r.abort()); await other.click("#pay .btn"); await other.waitForTimeout(1200);
  ok(pays.length === 0 && /did not answer/.test(await other.innerText("main")), "without the engine's answer the button asks for no payment");
  await other.unroute(/\/v1\/engine$/); await other.route(/\/v1\/engine$/, async (r) => { const a = await r.fetch(); await r.fulfill({ response: a, json: { ...(await a.json() as object), practice_limit: { currency: "EUR", amount: "500.00" } } }); });
  await other.click("#pay .btn"); await other.waitForTimeout(2500);
  const now = (await other.innerText("#pay")).replace(/\s+/g, " ");
  ok(/needs a signature/i.test(before) && pays.length === 0 && !/needs a signature/i.test(now), `a button that said "sign" pays nothing once the limit is on (${before.slice(0, 90)} -> ${now.slice(0, 160)})`);
  await other.close();
  await page.evaluate("document.querySelector('#wl-more').open=true"); await page.click("#wl-small");
  await page.waitForSelector("#wl-small-step.done", { state: "attached", timeout: 60_000 * SLOW });
  ok(await page.locator("#wl-lane-pays .wl-why.ok").count() === 1, `the small one is paid without a signature (${(await page.innerText("#wl-lane-pays")).replace(/\s+/g, " ")})`);
  ok(/up to €500/.test(await page.innerText("#wl-lane-pays")) && /Everything else/.test(await page.innerText("#wl-lane-sign")), "after the switch, the page says Purser pays up to the limit");
  await look(page, "10-small-paid", true);
  // The last step (cloud/src/consoleOwn.ts; its own walk is own-invoice.check.ts). No agreement on record: a test, and it says so.
  const words = async (sel: string) => (await page.innerText(sel)).replace(/\s+/g, " ");
  await page.waitForSelector("#own-pick", { timeout: 20_000 * SLOW });
  ok(!/cannot come in yet/.test(await words("#wl-now")) && /the file stays on this device/.test(await words("#wl-now")) && await page.locator("#wl-now .btn").count() === 1, `one of one's own: one button, and nothing against it (${await words("#wl-now")})`);
  await look(page, "10-own-closed", true);
  await recordTestAgreement(env.sql, companies.get("pilot-een")!, new Date());
  await page.goto(`${ORIGIN}/#/overview`); await page.reload(); await page.goto(`${ORIGIN}/#/welcome`);
  await page.waitForSelector("#own-pick", { timeout: 20_000 * SLOW });
  ok(/pilot-een@in\.localhost\.test/.test(await words("#wl-now")) && /hand it in/.test(await words("#wl-now")), "with it, the page takes the file itself and names the address"); await look(page, "11-own-open", true);
  // Made-up accounts with a right check number, on no list of test accounts: read as real ones.
  const REAL = "NL02ABNA0123456789", OTHER = "NL71INGB0009876543";
  const bill = async (n: number, iban: string, who: string) => pdfOf(BILL(n, iban, who));
  const take = async (n: number, iban: string, who: string) => { await page.setInputFiles("#eng-file", { name: `${n}.pdf`, mimeType: "application/pdf", buffer: await bill(n, iban, who) }); };
  await page.setInputFiles("#own-file", { name: "91.pdf", mimeType: "application/pdf", buffer: await bill(91, OTHER, "Van Dijk Techniek B.V.") }); await page.waitForSelector("#own-go"); await page.click("#own-go"); await page.waitForSelector("a#wl-own", { timeout: 40_000 * SLOW });
  ok(/Check this account with the supplier first/.test(await words("#wl-now")), `an account that is on no list is never "pay" (${await words("#wl-now")})`); await look(page, "12-own-check", true);
  await page.click("a#wl-own"); await page.waitForSelector("#ways", { timeout: 20_000 * SLOW }); await page.waitForTimeout(600);
  ok(await page.locator("#own-answer").count() === 0 && !/pilot never pays|only test accounts/i.test(await words("#ways")), `its page says what to do (${await words("#ways")})`); await look(page, "13-own-check-page", true);
  // Its supplier list, then a bill with the account that is on it.
  await page.goto(`${ORIGIN}/#/suppliers`); await page.click(".su-imp > summary"); await page.setInputFiles(".su-imp input[type=file]", { name: "suppliers.csv", mimeType: "text/csv", buffer: Buffer.from(`name,iban,country\nSmit Installaties B.V.,${REAL},NL`) });
  const listed = page.waitForResponse((r) => r.url().endsWith("/v1/suppliers/import") && r.status() < 300, { timeout: 20_000 * SLOW }); await page.click(".su-imp button");
  ok(((await (await listed).json()) as { added?: number }).added === 1, "the supplier list is in, through its own page");
  await page.goto(`${ORIGIN}/#/invoices`); await page.waitForSelector("a.row", { timeout: 20_000 * SLOW });
  await take(92, REAL, "Smit Installaties B.V."); await page.waitForSelector("a.row.own:has-text('Smit')", { timeout: 40_000 * SLOW }); // the first own bill has a row already
  await page.goto(`${ORIGIN}/#/welcome`); await page.waitForSelector(".wl-mine .wl-row", { state: "attached", timeout: 20_000 * SLOW }); ok(await page.locator("#wl-more[open]").count() === 1, "all five done: everything stands open, once");
  ok(!/Smit/.test(await words("#wl-lane-stop")) && /Smit/.test(await words(".wl-mine")), "the one that passed is not under Purser stops"); await look(page, "14-own-pay-welcome", true);
  await page.click(".wl-mine .wl-row"); await page.waitForSelector("#own-answer", { timeout: 20_000 * SLOW }); await page.waitForTimeout(600);
  ok(/Pay this one at your own bank/.test(await words("#own-answer")) && await page.locator("#ways").count() === 0, `its page says it may be paid at the company's own bank (${await words("#own-answer")})`); await look(page, "15-own-pay-page", true);
  // A mail without a file, and one with a good and a bad file.
  const mail = async (subject: string, parts: string) => { const raw = Buffer.from(`ARC-Authentication-Results: i=1; mx.cloudflare.net; dkim=pass header.d=smit.example; spf=pass; dmarc=pass\r\nFrom: Smit Installaties <facturen@smit.example>\r\nTo: pilot-een@in.localhost.test\r\nSubject: ${subject}\r\nMessage-ID: <${subject.length}@smit.example>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="b1"\r\n\r\n${parts}--b1--\r\n`);
    const got = await receiveEmail(env.sql, env.blobs, { from: "facturen@smit.example", to: "pilot-een@in.localhost.test", raw: new Uint8Array(raw), rawSize: raw.length, setReject: (x) => { throw new Error(x); } }, { domain: "in.localhost.test", now: new Date() });
    await fileMail({ sql: env.sql, blobs: env.blobs, engine: env.engine! }, { tenant_id: companies.get("pilot-een")!, mail_id: got.id }, 1); };
  await mail("Your invoice 2026-118 is ready", '--b1\r\nContent-Type: text/html\r\n\r\n<p>Download it</p><a href="https://portal.smit.example/invoice/118">here</a>\r\n');
  await mail("Invoice as a Word file", `--b1\r\nContent-Type: application/msword; name="invoice 119.doc"\r\nContent-Disposition: attachment; filename="invoice 119.doc"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from("word").toString("base64")}\r\n`);
  await page.goto(`${ORIGIN}/#/overview`); await page.waitForSelector("#td-mail .btn", { timeout: 20_000 * SLOW });
  ok(/2 mails brought no invoice/.test(await words("#td-mail")) && /Smit/.test(await words("#td-own")) && !/Smit/.test(await page.locator("#td-held").count() ? await words("#td-held") : ""), "Home names both, and the bill that passed is not among what is held"); await look(page, "16-home", true);
  await page.click("#td-mail .btn"); await page.waitForSelector("#mail-left .ml-l li", { timeout: 20_000 * SLOW }); await page.waitForTimeout(500);
  ok(/facturen@smit\.example/.test(await words("#mail-left")) && await page.locator("#mail-left a").count() === 0, `who sent it and why, its link as text (${await words("#mail-left")})`); await look(page, "17-invoices-mails", true);
  await page.locator("[data-act=mail_not_invoice]").first().click(); await page.locator("#mail-left .ml-x > li").nth(1).waitFor({ state: "detached", timeout: 15_000 * SLOW });
  await page.locator("#mail-left input[type=file]").setInputFiles({ name: "118.pdf", mimeType: "application/pdf", buffer: await bill(93, REAL, "Smit Installaties B.V.") });
  await page.locator("#mail-left .ml-x").waitFor({ state: "detached", timeout: 40_000 * SLOW }); ok(/came in/.test(await words("#mail-left")), "the file of the other is uploaded, and the mail leaves the list");
  // Paid at the bank, and said here: closed, never "paid by Purser".
  await page.click("a.row.own >> nth=0"); await page.waitForSelector("#own-answer [data-act=paid_elsewhere]", { timeout: 20_000 * SLOW }); await page.click("[data-act=paid_elsewhere]");
  await page.waitForSelector("#outside[data-state=closed]", { timeout: 20_000 * SLOW }); await page.waitForTimeout(600);
  ok(/Purser did not pay it/.test(await words("#outside")) && await page.locator("#own-answer").count() === 0, `closed (${await words("#outside")})`); ok(!/Blocks payment|Blocked/.test(await words("#view")), "and nothing on its page says it is blocked"); await look(page, "18-own-closed", true);
  await page.goto(`${ORIGIN}/#/welcome`); await page.waitForSelector("#wl-all", { timeout: 20_000 * SLOW }); await look(page, "19-all", true);
  // What it saves is asked at the end, for who wants to know: two questions, and the statement.
  await page.click("#wl-ask"); await page.waitForSelector("#wl-n"); await look(page, "19b-questions", true); await page.fill("#wl-n", "120"); await page.fill("#wl-h", "26");
  await page.click("#wl-times"); await page.waitForSelector("#wl-pdf", { timeout: 20_000 }); await look(page, "19c-saved", true);
  const file = page.waitForEvent("download"); await page.click("#wl-pdf"); ok((await file).suggestedFilename() === "purser-hours-saved.pdf", "the statement is a PDF");
  await page.goto(`${ORIGIN}/#/overview`); await page.waitForSelector(".td-h", { timeout: 20_000 * SLOW }); await page.waitForTimeout(1200); await look(page, "20-home", true);
  await page.goto(`${ORIGIN}/#/invoices`); await page.waitForSelector("a.row", { timeout: 20_000 * SLOW });
  const said = await page.$$eval("a.row", (l) => l.filter((x) => !x.matches(".s-paid, .s-paid_elsewhere")).map((x) => x.querySelector(".why")!.textContent));
  ok(said.length > 0 && said.every((x) => !!x), `the list says of each unpaid invoice why (${said.join(" | ").slice(0, 300)})`); await look(page, "21-list", true);
  await page.goto(`${ORIGIN}/#/sandbox`); await page.waitForSelector(".sb", { timeout: 20_000 * SLOW }); await look(page, "22-sandbox", true);
  await page.goto(`${ORIGIN}/#/settings`); await page.waitForSelector("#negotiation-agent", { state: "attached", timeout: 20_000 * SLOW });
  ok(await page.locator("#negotiation-agent a[href$='/try/negotiate']").count() === 1, "the negotiation agent is a beta in Settings");
  // Played again from Help: the same example, whatever the company has by now; Escape closes it. Pressed three times at once, it is over at once.
  const sofar = asked1, again = async () => { await page.click("#helpbtn"); await page.click("#again"); await page.waitForSelector("#opening #po-next", { timeout: 30_000 }); };
  await again(); await page.keyboard.press("Escape"); await page.waitForSelector("#opening", { state: "detached" }); await again(); await page.waitForSelector("#opening .po-win.in");
  // Two presses in one go are one, and a press before the wrong number is there goes to it, not past it.
  await page.evaluate(() => { for (let n = 0; n < 3; n++) document.querySelector<HTMLElement>("#po-next")?.click(); }); await page.waitForTimeout(500); ok(await page.locator("#opening").getAttribute("data-s") === "2" && await page.locator("#opening.bad").count() === 0, "three presses in one go are one");
  await page.click("#po-next"); await page.waitForSelector("#opening.bad .po-late.on", { timeout: 1_500 }); ok(await page.locator("#opening").getAttribute("data-s") === "2" && /4931.*2051/s.test(await page.innerText(".po-sr")), "a press too early shows the wrong number at once, and it is read out");
  await page.waitForTimeout(400); await page.click("#po-next"); await page.waitForTimeout(400); await page.click("#po-next"); await page.waitForSelector("#opening", { state: "detached", timeout: 4_000 }); await page.waitForTimeout(900);
  ok(asked1 === sofar && await page.locator("#opening").count() === 0, "played again from Help, it makes nothing either; nobody waits for it, and it stays closed");

  // Somebody who asked for less motion, with the keyboard: the button has the focus, and Enter goes through all three.
  const B = await person(true); let asked = 0; B.page.on("request", (r) => { if (/\/v1\/sandbox\/generate$/.test(r.url()) && !/"plan":true/.test(r.postData() ?? "")) asked++; });
  await B.page.goto(`${ORIGIN}/login`); await B.page.waitForSelector("#pilot-key"); await B.page.fill("#pilot-key", two); await B.page.press("#pilot-key", "Enter"); await B.page.waitForSelector("#terms-ok"); await acceptTerms(B.page);
  await B.page.waitForSelector("#opening .po-win.in", { timeout: 15_000 }); await look(B.page, "20-still-thanks");
  ok(await B.page.evaluate("document.activeElement.id") === "po-next" && await B.page.locator("#opening [role=status]").count() === 1, "the one button has the focus, and what changes is read out");
  await B.page.keyboard.press("Enter"); await B.page.waitForSelector("#opening.bad .po-late.on", { timeout: 1_500 }); await look(B.page, "21-still-wrong"); ok(await B.page.evaluate("document.getAnimations().filter((a)=>a.playState==='running').length") === 0, "with less motion everything stands at once, and nothing moves");
  await B.page.keyboard.press("Enter"); await B.page.waitForSelector(".po-doc.d1.k5", { timeout: 1_500 }); await look(B.page, "22-still-decide"); await B.page.waitForTimeout(400); await B.page.keyboard.press("Enter");
  await B.page.waitForSelector("#opening", { state: "detached" }); await B.page.waitForSelector("#wl-get", { timeout: 30_000 }); ok(asked === 0, "and nothing came in");
  await B.page.click("#wl-get"); await B.page.waitForSelector("#wl-next", { timeout: 30_000 }); ok(asked === 1 && (await record(B.page)).length === 1, `one press, one invoice (${asked}, ${(await record(B.page)).length})`);
  // Her key came from a batch: "Pilot 07" is nobody's name. The card says so, and takes the real one.
  const card = async () => (await B.page.locator(".wl-cn").textContent())!;
  ok(await card() === "Pilot 07", "it is called what it is, and no name is made up"); await look(B.page, "21b-no-name", true);
  await B.page.click("#wl-co"); await B.page.fill("#wl-name", "Van den Bergh & Zonen Installatietechniek B.V."); await look(B.page, "21c-name"); await B.page.click(".wl-askf button");
  await B.page.waitForSelector(".wl-askf", { state: "detached", timeout: 20_000 });
  ok(await card() === "Van den Bergh & Zonen Installatietechniek B.V." && (await record(B.page)).length === 1 && ((await B.page.evaluate("me().then((m)=>m.tenant.name)")) as string) === "Van den Bergh & Zonen Installatietechniek B.V." && await B.page.locator("#wl-co, dialog.pkdlg").count() === 0, "the name is kept, without a passkey, and not asked again");
  ok(B.errors.length === 0, `and logs no error ${B.errors.join(" | ").slice(0, 300)}`);

  // The film is a file of its own where the portal comes in parts. Here that file is slow, and then never comes: the
  // thank-you stands meanwhile with its button, and the page goes on without the rest. (Where the page
  // is still one, partsOf is this check's own; where it comes in parts, the file's request is.)
  const three = await firm("pilot-drie", "Bakker Techniek"), C = await person(); let made10 = 0, fail = (): void => undefined; const failed10 = new Promise<void>((go) => { fail = go; });
  await C.page.exposeFunction("filmWaits", () => failed10);
  await C.page.addInitScript("window.partsOf=async(name)=>{if(name==='openingView'){await window.filmWaits();throw new Error('did not come')}}");
  await C.page.route("**/assets/portal/opening.*", async (r) => { await failed10; await r.abort(); });
  await C.page.route("**/v1/sandbox/generate", async (r) => { made10++; await r.continue(); });
  await C.page.goto(`${ORIGIN}/login`); await C.page.fill("#pilot-key", three); await C.page.press("#pilot-key", "Enter"); await C.page.waitForSelector("#terms-ok"); await acceptTerms(C.page);
  await C.page.waitForSelector("#opening[open] #po-next"); await C.page.waitForTimeout(700); await look(C.page, "23-first-picture"); await C.page.click("#po-next");
  ok(/^Thank you for testing Purser\./.test((await C.page.innerText("#opening h1")).replace(/\s+/g, " ")) && await C.page.locator("#po-next.wait").count() === 1 && await C.page.locator("#opening :is(canvas, .po-doc)").count() === 0, "while the rest is on its way: the thank-you and its button, which waits once it is pressed");
  fail(); await C.page.waitForSelector("#opening", { state: "detached" }); await C.page.waitForSelector("#wl-get", { timeout: 30_000 });
  ok(made10 === 0 && await C.page.locator("#wl-now .note-bad").count() === 0, "the film never came: the page goes on without it"); await look(C.page, "24-no-film", true);
  await C.page.click("#helpbtn"); await C.page.click("#again"); await C.page.waitForTimeout(500);
  ok(await C.page.locator("#opening").count() === 0 && await C.page.locator("#wl-get").count() === 1, "asked for again from Help: the first steps, and no empty film");
  ok(C.errors.length === 0, `and logs no error ${C.errors.join(" | ").slice(0, 300)}`);
  ok(errors.length === 0, `no page logs an error ${errors.join(" | ").slice(0, 400)}`);
} catch (e) { failed++; console.log("FAIL ", String(e).slice(0, 600), "|", seen.join(" | ").slice(0, 900)); if (shots) for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: join(shots, "failed.png"), fullPage: true }).catch(() => undefined);
} finally {
  await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : "all good");
process.exit(failed ? 1 : 0);
