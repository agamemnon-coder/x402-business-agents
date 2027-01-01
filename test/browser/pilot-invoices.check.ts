// What a pilot does with its invoices after the start, in Chromium (until 29 Dec 2026 the second half of pilot-welcome.check.ts, when the
// first steps led there one by one): an invoice Purser stopped; one signed with the passkey, followed to the books and the proof; the
// practice limit switched on in the Sandbox, a small one paid by Purser alone, and the limit off again; then, with the agreement on
// record, bills of the company's own by file and by mail, and one paid at its own bank. The start itself is pilot-welcome.check.ts.
// A virtual authenticator stands in for Face ID; nothing leaves this machine. Test money only.
// Run: npx tsx test/browser/pilot-invoices.check.ts [screenshot dir] [only pictures with this in their name]
import { FIRST_PAGE, onWelcome } from "./pilotEnter.js";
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
const PORT = 10790 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), "pilot-invoices-"));
let failed = 0, good = 0;
const seen: string[] = [];
const ok = (cond: unknown, what: string) => { if (cond) { good++; console.log(`ok    ${what}`); } else { failed++; console.log(`FAIL  ${what}`); } };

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
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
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
async function person() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "light", permissions: ["clipboard-read", "clipboard-write"] });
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
  const one = await firm("pilot-een", "Bakker Techniek");
  const { page, errors } = await person(), words = async (sel: string) => (await page.innerText(sel)).replace(/\s+/g, " ");
  // A stand-in for Claude's answer (no key here, and nothing leaves this machine): the tokens of ten calls.
  const calls = Array.from({ length: 10 }, (_x, k) => ({ at: new Date().toISOString(), what: k % 4 === 3 ? "decide" : "read", tokens: 2980 + (k * 733) % 1900, ms: 1200 + k * 90 }));
  const sum = (w: string) => ({ calls: calls.filter((c) => c.what === w).length, tokens: calls.filter((c) => c.what === w).reduce((n, c) => n + c.tokens, 0) });
  await page.route("**/v1/sandbox/claude", (r) => r.fulfill({ json: { on: true, calls: 10, tokens: sum("read").tokens + sum("decide").tokens, input: 0, output: 0, cost_usd_micros: 41000, read: sum("read"), decide: sum("decide"), last_at: calls[0]!.at, recent: calls, reads: { used: 10, limit: 40, left: 30 } } }));
  await page.goto(`${ORIGIN}/login`); await page.fill("#pilot-key", one); await page.press("#pilot-key", "Enter"); await onWelcome(page, { ten: false });
  // Three invoices, as the Sandbox makes them: a small one, one with a trap, one above the practice limit.
  const make = async (what: object) => { await page.evaluate(`api('/v1/sandbox/generate',{method:'POST',body:${JSON.stringify({ pack: "mixed", n: 1, ...what })}})`); };
  await make({ one: "small", seed: "a" }); await make({ trap: "changed_iban", seed: "b" }); await make({ one: "big", seed: "c" });
  let inv = await record(page); const small = inv.find((i) => i.status === "ready" && Number(i.total) <= 500)!, big = inv.find((i) => i.status === "ready" && Number(i.total) > 500)!, held = inv.find((i) => ["blocked", "needs_review", "needs_vendor"].includes(i.status))!;
  ok(inv.length === 3 && small && big && held, `three invoices: ${inv.map((i) => `${i.vendor} ${i.total} ${i.status}`).join(", ")}`);
  await page.goto(`${ORIGIN}/#/invoices/${held.id}`); await page.waitForSelector("#ways", { timeout: 20_000 * SLOW }); await page.waitForTimeout(800); ok(/account/i.test(await words("#ways")) && await page.locator("#pay .btn:visible").count() === 0, `the trap is stopped, with why, and no button pays it (${(await words("#ways")).slice(0, 160)})`); await look(page, "1-held", true);
  await page.click("a.wl-back"); await page.waitForSelector(FIRST_PAGE); ok(true, "from an invoice one press leads back to the first page");
  await page.goto(`${ORIGIN}/#/sandbox`); await page.waitForSelector("#practice-limit", { timeout: 20_000 * SLOW }); await page.waitForSelector("#claude-work:not([hidden])");
  ok(/without a signature\?/.test(await words("#practice-limit")) && await page.locator("#practice-limit .btn").count() === 1 && !(await page.evaluate("api('/v1/engine').then((s)=>s.practice_limit)")), `the practice limit is off, and one button in the Sandbox switches it on (${await words("#practice-limit")})`);
  ok(/tokens/.test(await words("#claude-work")) && /30 of 40/.test(await words("#claude-work")), "beside it what Claude used so far"); await look(page, "2-sandbox", true);
  await page.goto(`${ORIGIN}/#/invoices/${big.id}`); await page.waitForSelector("#pay .btn", { timeout: 20_000 * SLOW }); await look(page, "3-big", true);
  // The passkey is made here, at the first thing that needs it. Put off, nothing is asked for.
  await page.click("#pay .btn"); await page.waitForSelector("dialog.pkdlg[open]"); await look(page, "3a-passkey");
  await page.click(".pkdlg .pk-b .btn:last-child"); await page.waitForSelector("dialog.pkdlg", { state: "detached" });
  ok((await record(page)).find((i) => i.id === big.id)!.status === "ready", "without the passkey nothing is asked or signed");
  await page.click("#pay .btn"); await page.waitForSelector("dialog.pkdlg[open]"); await page.check("#privacy-ok"); await page.click("#pk-first");
  await page.waitForSelector("#pay details.about-sign", { timeout: 30_000 });
  await look(page, "3b-terms", true);
  ok(!/Step 1 of 2|Make my passkey/.test(await words("#pay")), `the one passkey signs payments too: no second one is asked for (${(await words("#pay")).slice(0, 160)})`);
  const res = page.waitForResponse((r) => /\/proposals\/[^/]+\/approve$/.test(r.url()) && r.request().method() === "POST", { timeout: 30_000 });
  await page.click("#pay .btn");
  ok(["approved", "executed"].includes(((await (await res).json()) as { status: string }).status), "the big one is signed with the passkey");
  await page.waitForTimeout(1500);
  let drawn = false; for (let n = 0; n < 60 && !drawn; n++) { await page.waitForTimeout(250); drawn = await page.evaluate("(() => { const c = document.querySelector('.purser-note canvas'); if (!c || !c.width) return false; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 400) if (d[i]) return true; return false; })()"); }
  ok(drawn, "the signed note is drawn"); if (shots) await page.screenshot({ path: join(shots, "4a-note.png") }); await look(page, "4-signed", true);
  const steps = page.locator('#thread [role="tab"]'), way = (await page.innerText("#thread")).replace(/\s+/g, " ");
  ok(await steps.count() === 6 && (await steps.last().getAttribute("aria-selected")) === "true" && /Signed/.test(way) && /Paid/.test(way) && /Booked Entr(?:y|ies)/.test(way) && /Paid and proved/.test(way), `the payment is followed to the books and the proof (${way.slice(0, 300)})`);
  const states = await page.$$eval('#thread [role="tab"]', (l) => l.map((e) => [(e as HTMLElement).dataset.step, (e as HTMLElement).dataset.state].join(" ")));
  ok(states.join(", ") === "invoice done, checked done, signed done, paid done, booked done, proof done", `and each step is done (${states.join(", ")})`);
  // The same company open in a second tab, on a small invoice, from before the limit is on: its button says a person signs.
  const href = `#/invoices/${small.id}`, other = await page.context().newPage();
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
  // The switch, in the Sandbox: with the passkey. Then the small one is paid by Purser alone, and the one above the limit is not.
  await page.goto(`${ORIGIN}/#/sandbox`); await page.waitForSelector("#practice-limit .btn"); await page.click("#practice-limit .btn"); await page.waitForFunction(() => /Switch off/.test(document.querySelector("#practice-limit")?.textContent ?? ""), undefined, { timeout: 30_000 * SLOW });
  ok(/up to €500/.test(await words("#practice-limit")) && ((await page.evaluate("api('/v1/engine').then((s)=>s.practice_limit)")) as { amount: string } | null)?.amount === "500.00", `switched on: the row says up to which amount (${await words("#practice-limit")})`); await look(page, "5-limit-on", true);
  await page.goto(`${ORIGIN}/${href}`); await page.waitForSelector("#pay .btn", { timeout: 20_000 * SLOW }); await page.waitForTimeout(500); ok(!/needs a signature/i.test(await words("#pay")), `its page no longer asks for a signature (${(await words("#pay")).slice(0, 160)})`); await page.locator("#pay .btn:visible").first().click();
  for (let n = 0; n < 120 * SLOW && (await record(page)).find((i) => i.id === small.id)!.status !== "paid"; n++) await page.waitForTimeout(500);
  ok((await record(page)).find((i) => i.id === small.id)!.status === "paid" && await page.locator("dialog.pkdlg").count() === 0, "the small one is paid, and nobody signed"); await page.waitForTimeout(1500); await look(page, "6-small-paid", true);
  await make({ one: "big", seed: "d" }); inv = await record(page); const next = inv.find((i) => i.status === "ready" && Number(i.total) > 500)!; await page.goto(`${ORIGIN}/#/invoices/${next.id}`); await page.waitForSelector("#pay .btn", { timeout: 20_000 * SLOW }); await page.waitForTimeout(500);
  ok(/needs? (?:a|your) signature|sign/i.test(await words("#pay")), `one above the limit still waits for a person (${(await words("#pay")).slice(0, 160)})`);
  await page.goto(`${ORIGIN}/#/sandbox`); await page.waitForSelector("#practice-limit .btn"); await page.click("#practice-limit .btn"); await page.waitForFunction(() => /Switch on/.test(document.querySelector("#practice-limit")?.textContent ?? ""), undefined, { timeout: 30_000 * SLOW });
  ok(!(await page.evaluate("api('/v1/engine').then((s)=>s.practice_limit)")), "and the same row switches it off again");
  // One's own bills (cloud/src/consoleOwn.ts; its own walk is own-invoice.check.ts). No agreement on record: a test, and it says so.
  await page.goto(`${ORIGIN}/#/own`); await page.waitForSelector("#own-pick", { timeout: 20_000 * SLOW }); ok(/(?:the file|it) stays on this device/i.test(await words("#view")) && !/cannot come in yet/.test(await words("#view")), "one of one's own, without the agreement: a test, on this device");
  await recordTestAgreement(env.sql, companies.get("pilot-een")!, new Date());
  await page.goto(`${ORIGIN}/#/overview`); await page.reload(); await page.goto(`${ORIGIN}/#/own`);
  await page.waitForSelector("#own-pick", { timeout: 20_000 * SLOW });
  ok(/hand it in/.test(await words("#view")), "with the agreement on record, the page takes the file itself"); await look(page, "7-own-open", true);
  // Made-up accounts with a right check number, on no list of test accounts: read as real ones.
  const REAL = "NL02ABNA0123456789", OTHER = "NL71INGB0009876543";
  const bill = async (n: number, iban: string, who: string) => pdfOf(BILL(n, iban, who));
  const take = async (n: number, iban: string, who: string) => { await page.setInputFiles("#eng-file", { name: `${n}.pdf`, mimeType: "application/pdf", buffer: await bill(n, iban, who) }); };
  await page.setInputFiles("#own-file", { name: "91.pdf", mimeType: "application/pdf", buffer: await bill(91, OTHER, "Van Dijk Techniek B.V.") }); await page.waitForSelector("#own-go"); await page.click("#own-go"); await page.waitForSelector("a#wl-own", { timeout: 40_000 * SLOW });
  ok(/Check this account with the supplier first/.test(await words("#view")), `an account that is on no list is never "pay" (${await words("#view")})`); await look(page, "8-own-check", true);
  await page.click("a#wl-own"); await page.waitForSelector("#ways", { timeout: 20_000 * SLOW }); await page.waitForTimeout(600);
  ok(await page.locator("#own-answer").count() === 0 && !/pilot never pays|only test accounts/i.test(await words("#ways")), `its page says what to do (${await words("#ways")})`); await look(page, "9-own-check-page", true);
  // Its supplier list, then a bill with the account that is on it.
  await page.goto(`${ORIGIN}/#/suppliers`); await page.click(".su-imp > summary"); await page.setInputFiles(".su-imp input[type=file]", { name: "suppliers.csv", mimeType: "text/csv", buffer: Buffer.from(`name,iban,country\nSmit Installaties B.V.,${REAL},NL`) });
  const listed = page.waitForResponse((r) => r.url().endsWith("/v1/suppliers/import") && r.status() < 300, { timeout: 20_000 * SLOW }); await page.click(".su-imp button");
  ok(((await (await listed).json()) as { added?: number }).added === 1, "the supplier list is in, through its own page");
  await page.goto(`${ORIGIN}/#/invoices`); await page.waitForSelector("a.row", { timeout: 20_000 * SLOW });
  await take(92, REAL, "Smit Installaties B.V."); await page.waitForSelector("a.row.own:has-text('Smit')", { timeout: 40_000 * SLOW }); // the first own bill has a row already
  await page.locator("a.row.own:has-text('Smit')").first().click(); await page.waitForSelector("#own-answer", { timeout: 20_000 * SLOW }); await page.waitForTimeout(600);
  ok(/Pay this one at your own bank/.test(await words("#own-answer")) && await page.locator("#ways").count() === 0, `its page says it may be paid at the company's own bank (${await words("#own-answer")})`); await look(page, "10-own-pay-page", true);
  // A mail without a file, and one with a good and a bad file.
  const mail = async (subject: string, parts: string) => { const raw = Buffer.from(`ARC-Authentication-Results: i=1; mx.cloudflare.net; dkim=pass header.d=smit.example; spf=pass; dmarc=pass\r\nFrom: Smit Installaties <facturen@smit.example>\r\nTo: pilot-een@in.localhost.test\r\nSubject: ${subject}\r\nMessage-ID: <${subject.length}@smit.example>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="b1"\r\n\r\n${parts}--b1--\r\n`);
    const got = await receiveEmail(env.sql, env.blobs, { from: "facturen@smit.example", to: "pilot-een@in.localhost.test", raw: new Uint8Array(raw), rawSize: raw.length, setReject: (x) => { throw new Error(x); } }, { domain: "in.localhost.test", now: new Date() });
    await fileMail({ sql: env.sql, blobs: env.blobs, engine: env.engine! }, { tenant_id: companies.get("pilot-een")!, mail_id: got.id }, 1); };
  await mail("Your invoice 2026-118 is ready", '--b1\r\nContent-Type: text/html\r\n\r\n<p>Download it</p><a href="https://portal.smit.example/invoice/118">here</a>\r\n');
  await mail("Invoice as a Word file", `--b1\r\nContent-Type: application/msword; name="invoice 119.doc"\r\nContent-Disposition: attachment; filename="invoice 119.doc"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from("word").toString("base64")}\r\n`);
  await page.goto(`${ORIGIN}/#/overview`); await page.waitForSelector("#td-mail .btn", { timeout: 20_000 * SLOW });
  ok(/2 mails brought no invoice/.test(await words("#td-mail")) && /Smit/.test(await words("#td-own")) && !/Smit/.test(await page.locator("#td-held").count() ? await words("#td-held") : ""), "Home names both, and the bill that passed is not among what is held"); await look(page, "11-home", true);
  await page.click("#td-mail .btn"); await page.waitForSelector("#mail-left .ml-l li", { timeout: 20_000 * SLOW }); await page.waitForTimeout(500);
  ok(/facturen@smit\.example/.test(await words("#mail-left")) && await page.locator("#mail-left a").count() === 0, `who sent it and why, its link as text (${await words("#mail-left")})`); await look(page, "12-invoices-mails", true);
  await page.locator("[data-act=mail_not_invoice]").first().click(); await page.locator("#mail-left .ml-x > li").nth(1).waitFor({ state: "detached", timeout: 15_000 * SLOW });
  await page.locator("#mail-left input[type=file]").setInputFiles({ name: "118.pdf", mimeType: "application/pdf", buffer: await bill(93, REAL, "Smit Installaties B.V.") });
  await page.locator("#mail-left .ml-x").waitFor({ state: "detached", timeout: 40_000 * SLOW }); ok(/came in/.test(await words("#mail-left")), "the file of the other is uploaded, and the mail leaves the list");
  // Paid at the bank, and said here: closed, never "paid by Purser".
  await page.click("a.row.own >> nth=0"); await page.waitForSelector("#own-answer [data-act=paid_elsewhere]", { timeout: 20_000 * SLOW }); await page.click("[data-act=paid_elsewhere]");
  await page.waitForSelector("#outside[data-state=closed]", { timeout: 20_000 * SLOW }); await page.waitForTimeout(600);
  ok(/Purser does not pay it/.test(await words("#outside")) && await page.locator("#own-answer").count() === 0, `closed (${await words("#outside")})`); ok(!/Blocks payment|Blocked/.test(await words("#view")), "and nothing on its page says it is blocked"); await look(page, "13-own-closed", true);
  // Two bills of its own are in, and a trap was found: the first page has both ticks.
  await page.goto(`${ORIGIN}/#/welcome`); await page.waitForSelector("#wl-own.done", { timeout: 20_000 * SLOW }); ok(await page.locator("#wl-trick.done").count() === 1, "the first page ticks what was done, from the company's records");
  await page.goto(`${ORIGIN}/#/overview`); await page.waitForSelector(".td-h", { timeout: 20_000 * SLOW }); await page.waitForTimeout(1200); await look(page, "14-home", true);
  await page.goto(`${ORIGIN}/#/invoices`); await page.waitForSelector("a.row", { timeout: 20_000 * SLOW });
  const said = await page.$$eval("a.row", (l) => l.filter((x) => !x.matches(".s-paid, .s-paid_elsewhere")).map((x) => x.querySelector(".why")!.textContent));
  ok(said.length > 0 && said.every((x) => !!x), `the list says of each unpaid invoice why (${said.join(" | ").slice(0, 300)})`); await look(page, "15-list", true);
  await page.goto(`${ORIGIN}/#/sandbox`); await page.waitForSelector(".sb", { timeout: 20_000 * SLOW }); await look(page, "16-sandbox", true);
  await page.goto(`${ORIGIN}/#/settings`); await page.waitForSelector("#negotiation-agent", { state: "attached", timeout: 20_000 * SLOW });
  ok(await page.locator("#negotiation-agent a[href$='/try/negotiate']").count() === 1, "the negotiation agent is a beta in Settings");
  ok(errors.length === 0, `no page logs an error ${errors.join(" | ").slice(0, 400)}`);
} catch (e) { failed++; console.log("FAIL ", String(e).slice(0, 600), "|", seen.join(" | ").slice(0, 900)); for (const c of browser.contexts()) for (const p of c.pages()) { console.log("at", p.url()); if (shots) await p.screenshot({ path: join(shots, "failed.png"), fullPage: true }).catch(() => undefined); }
} finally {
  await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed, ${good} good` : `all good: ${good} checks`);
process.exit(failed ? 1 : 0);
