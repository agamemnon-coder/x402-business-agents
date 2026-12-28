// An invoice of one's own in Chromium, from picking it to Face ID (28 Dec 2026; cloud/src/consoleOwn.ts, cloud/src/ownRead.ts):
// the document is drawn and read on the device in the sandboxed frame, each field is marked where it stands, text a person
// does not see is named, and a test sends four values with stand-ins for the rest. What the walk holds above all: no request
// carries the file, its name or a word of it. Then what a PDF, or a page beside it, could try with the frame.
// A virtual authenticator stands in for Face ID; nothing leaves this machine. Test money only.
// Run: npx tsx test/browser/own-invoice.check.ts [screenshot dir] [en|nl] (CHECK_SLOW=3 on a busy machine)
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { newAdminKey } from "../../cloud/src/adminKeys.js";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { dirBlobs, sqliteSql } from "../../cloud/src/node.js";
import { german, ownPdf, plumber, software, withHiddenNote } from "../fakes/ownInvoices.js";
import { render } from "../fakes/pdf.js";
import { makePasskey, onWelcome } from "./pilotEnter.js";
import { TRY_DEMO_DEFAULTS, withoutPqRequirement } from "../../src/policy/companyDefaults.js";
import { recordTestAgreement } from "../support/pilotAgreement.js";
import { seedCommittedSanctionsList } from "../support/sanctionsCloud.js";

process.env["OAUTH_TOKEN_KEY"] ??= Buffer.from("test-field-seal-key-not-a-secret").toString("base64");
const shots = process.argv[2] ?? "", langs = process.argv[3] ? [process.argv[3] as "en" | "nl"] : (["nl", "en"] as const), SLOW = Number(process.env.CHECK_SLOW ?? 1);
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 8790 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`, dir = mkdtempSync(join(tmpdir(), "own-invoice-"));
let failed = 0; const ok = (c: unknown, what: string) => { if (c) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const admin = await newAdminKey({ id: "owner", scopes: ["tenants", "read"], days: 30, now: new Date() }), file = (p: string, type: string) => new Response(readFileSync(p), { headers: { "content-type": type } });
const env: CloudEnv = {
  sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "blobs")), sessionSecret: "k".repeat(48), adminTokenSha256: "", adminKeys: admin.entry, rpId: "localhost", origin: ORIGIN, mailDomain: "in.localhost.test",
  rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 }, noSamples: true, adminPasskeys: "required",
  asset: async (p) => (p === "/assets/pdfjs.mjs" ? file(fileURLToPath(import.meta.resolve("unpdf/pdfjs")), "text/javascript") : p === "/assets/inter.woff2" ? file("src/ui/inter.woff2", "font/woff2") : p === "/assets/mona-sans.woff2" ? file("src/ui/mona-sans.woff2", "font/woff2") : null),
};
env.engine = nodeEngines({ sql: env.sql, blobs: env.blobs, rpId: "localhost", origin: ORIGIN });
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
});
// A second cloud, whose companies let one person sign for a new supplier and wait for nothing: there one's own invoice can be walked
// to "Paid". Purser Cloud's own start asks two people for a new supplier, and a pilot who is alone is told so (both walked below).
const PORT1 = PORT + 100, ONE = `http://localhost:${PORT1}`, one: CloudEnv = { ...env, sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "one")), origin: ONE };
one.engine = nodeEngines({ sql: one.sql, blobs: one.blobs, rpId: "localhost", origin: ONE, companyDefaults: { label: "a browser check's own values (test money): one person signs, no wait; not Purser Cloud's defaults", values: withoutPqRequirement(TRY_DEMO_DEFAULTS.values) } });
const server1 = createServer(async (req, res) => { const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer); const r = await handle(new Request(`${ONE}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), one); res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); });
await new Promise<void>((r) => server1.listen(PORT1, "127.0.0.1", () => r()));
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch(), seen: string[] = [];
const LOOKS = [["wide-dark", 2000, 1080, "dark"], ["laptop-light", 1440, 900, "light"], ["phone-light", 390, 844, "light"]] as const;
const PDFS = { plumber: await ownPdf(plumber), software: await ownPdf(software), german: await ownPdf(german), hidden: await ownPdf(withHiddenNote) };
const pdf = (name: string, buffer: Buffer) => ({ name, mimeType: "application/pdf", buffer });
/** What of the documents may never be in a request: their names, numbers, accounts, words, and the file itself in any form. */
const PRIVATE = /Waterland|WL-2026|Korrel|Lekkage|ABNA\s?0123|Northlight|NL-20931|Harbour|Lindner|RE-7781|approved|Note for the reader|loodgieter|JVBER|%PDF/i;

/** One's own invoice from picking it to "Paid", where one person may sign: every press on Purser counted, from the page with the button on. */
async function toPaid(lang: "en" | "nl"): Promise<void> {
  const nl = lang === "nl", made = (await (await handle(new Request(`${ONE}/v1/admin/tenants`, { method: "POST", headers: { authorization: `Bearer ${admin.key}`, "content-type": "application/json" }, body: JSON.stringify({ slug: `paid-${lang}`, name: "Proefbedrijf", owner: { display_name: "Sam" }, sandbox: true, language: lang }) }), { ...one, adminPasskeys: "registered" } as CloudEnv)).json()) as { api_key: string };
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light" }), page = await ctx.newPage(); page.setDefaultTimeout(20_000 * SLOW); page.on("pageerror", (e) => seen.push(String(e)));
  const cdp = await ctx.newCDPSession(page); await cdp.send("WebAuthn.enable"); await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await page.addInitScript(`if(self.origin!=='null')localStorage.setItem('purser.cloud.language','${lang}')`); const words = async (x: string) => (await page.innerText(x)).replace(/\s+/g, " ");
  const look = async (name: string) => { for (const [tag, width, height, colorScheme] of LOOKS) { await page.setViewportSize({ width, height }); await page.emulateMedia({ colorScheme }); await page.waitForTimeout(300); ok(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${name} fits, ${tag}, ${lang}`); if (shots) await page.screenshot({ path: join(shots, `${lang}-${name}-${tag}.png`), fullPage: tag === "phone-light" }); } await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(200); };
  await page.goto(`${ONE}/login`); await page.fill("#pilot-key", made.api_key); await page.press("#pilot-key", "Enter"); await onWelcome(page, { ten: false }); await makePasskey(page);
  const signs: string[] = []; page.on("request", (r) => { if (r.method() === "POST" && /\/(?:supplier|approve|pay)$/.test(r.url())) signs.push(new URL(r.url()).pathname.split("/").at(-1)!); });
  let presses = 0; const press = async (sel: string) => { presses++; await page.locator(sel).first().click(); };
  await page.goto(`${ONE}/#/own`); await page.waitForSelector("#own-pick"); const chooser = page.waitForEvent("filechooser"); await press("#own-pick"); await (await chooser).setFiles(pdf("eigen.pdf", PDFS.plumber)); await page.waitForSelector(".oi-k [data-k=iban].on");
  await press("#own-go"); await page.waitForSelector("a#wl-own", { timeout: 60_000 * SLOW }); ok(new RegExp(nl ? "Nieuwe leverancier" : "New supplier").test(await words(".iv")), `the paper says new supplier (${await words(".iv .iv-s")})`);
  ok(signs.length === 0, "nothing was asked to be signed yet");
  // In the list and on Home it is a new supplier too, before anybody signed.
  await page.goto(`${ONE}/#/invoices`); await page.waitForSelector("a.row .stc"); const row = await words("a.row"); await page.goto(`${ONE}/#/overview`); await page.waitForSelector("#td-new, .td-now"); await page.waitForTimeout(600); const home = await words("#view");
  ok((nl ? /Nieuwe leverancier/ : /New supplier/).test(row) && (nl ? /nieuwe leverancier/i : /new supplier/i).test(home) && !/Stopped|Tegengehouden|is stopped|is tegengehouden/.test(row + home), `the list and Home say it too (${row.slice(0, 160)} | ${home.slice(0, 200)})`); await look("p-home");
  await page.goto(`${ONE}/#/invoices/AP-0001`); presses++; await page.waitForSelector("[data-act=new_supplier]"); await page.waitForTimeout(900);
  ok(await page.locator("[name=how]").inputValue() === (nl ? "Oefenleverancier, niemand om te bellen" : "Practice supplier, nobody to call") && await page.locator("#pay .btn.primary").count() === 1 && await page.locator(".ways-q [data-act=do_not_pay]").isVisible(), "one short form with the truth in it, one button, and the quiet no"); await look("p-new");
  await press("[data-act=new_supplier]"); await page.waitForSelector("#pay .acts .btn.sign:not([disabled])", { timeout: 60_000 * SLOW }); for (let n = 0; n < 80 * SLOW && signs.join() !== "supplier,approve,pay"; n++) await page.waitForTimeout(100); await page.waitForTimeout(900);
  ok(signs.join() === "supplier,approve,pay", `one press: the supplier checked and signed for with the passkey, and the payment put on the card (${signs.join(", ")})`);
  const card = await words("#pay"); ok(/548[.,]74/.test(card) && /4300|6819|5555|4567|5264/.test(card) && await page.locator(".dhead .dst").innerText() !== "", "who is paid, how much and to which account stand there before the signature"); await look("p-sign");
  await press("#pay .acts .btn.sign"); for (let n = 0; n < 100 * SLOW && !(nl ? /Betaald op/ : /Paid on/).test(await words(".dhead .dst")); n++) await page.waitForTimeout(150);
  ok((nl ? /Betaald op/ : /Paid on/).test(await words(".dhead .dst")) && signs.join() === "supplier,approve,pay,approve" && await page.locator(".ways-q").count() === 0, `paid, with two signatures (${await words(".dhead .dst")})`); await page.waitForTimeout(700); await look("p-paid");
  console.log(`ok    from picking the PDF to Paid: ${presses} presses, ${lang}`); ok(presses === 5, "five presses: choose, test, open, check and sign, sign");
  await ctx.close();
}

try {
  await seedCommittedSanctionsList(env.sql); await seedCommittedSanctionsList(one.sql);
  const auth = { authorization: `Bearer ${admin.key}`, "content-type": "application/json" };
  for (const lang of langs) {
    const made = (await (await handle(new Request(`${ORIGIN}/v1/admin/tenants`, { method: "POST", headers: auth, body: JSON.stringify({ slug: `own-${lang}`, name: "Proefbedrijf", owner: { display_name: "Sam" }, sandbox: true, language: lang }) }), { ...env, adminPasskeys: "registered" } as CloudEnv)).json()) as { api_key: string; tenant: { id: string } };
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light", locale: lang === "nl" ? "nl-NL" : "en-GB" }), page = await ctx.newPage(); page.setDefaultTimeout(20_000 * SLOW);
    page.on("pageerror", (e) => seen.push(String(e))); page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) seen.push(m.text()); });
    const cdp = await ctx.newCDPSession(page); await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    const out: string[] = []; ctx.on("request", (r) => out.push(`${r.method()} ${r.url()} ${r.postData() ?? ""}`));
    const look = async (name: string, p: Page = page) => { for (const [tag, width, height, colorScheme] of LOOKS) { await p.setViewportSize({ width, height }); await p.emulateMedia({ colorScheme }); await p.waitForTimeout(250); ok(await p.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${name} fits, ${tag}, ${lang}`); if (await p.locator(".od.drawn .od-p").count() && await p.locator(".od.drawn .od-p").isVisible()) ok(await p.evaluate("(()=>{const r=document.querySelector('.od-p').getBoundingClientRect();return Math.abs(r.height/r.width-1.4142)<.05})()"), `${name}: the whole page is there, ${tag}, ${lang}`); if (shots) await p.screenshot({ path: join(shots, `${lang}-${name}-${tag}.png`), fullPage: tag === "phone-light" }); } await p.setViewportSize({ width: 1440, height: 900 }); await p.waitForTimeout(150); };
    /** The page's policy lets no text run as a script, so its state is asked for again and again. */
    const until = async (js: string) => { for (let n = 0; n < 200 * SLOW; n++) { if (await page.evaluate(`!!(${js})`)) return; await page.waitForTimeout(100); } throw new Error(`did not come: ${js}`); };
    const words = async (s: string) => (await page.innerText(s)).replace(/\s+/g, " ");
    // Signed in with the passkey the person makes first.
    await page.addInitScript(`if(self.origin!=='null')localStorage.setItem('purser.cloud.language','${lang}')`);
    await page.goto(`${ORIGIN}/login`); await page.fill("#pilot-key", made.api_key); await page.press("#pilot-key", "Enter"); await onWelcome(page, { ten: false });
    if (lang === "nl") {
      // The last of the first steps, reached by going over the others: the same way in, and no word against it.
      for (const k of ["get"]) { await page.click(`#wl-${k}`); await page.click("#wl-next", { timeout: 40_000 * SLOW }); }
      for (let k = 0; k < 3; k++) { await page.click("#wl-skip1"); await page.waitForTimeout(400); }
      await page.waitForSelector("#own-pick"); ok(!/nog niet binnenkomen/.test(await words("#wl-now")) && /Nu een van jezelf/.test(await words("#wl-now")), `step five is one thing (${await words("#wl-now")})`); await look("w-step5");
      await page.setInputFiles("#own-file", pdf("RE-7781.pdf", PDFS.german)); await page.waitForSelector(".oi-k [data-k=iban].on"); ok(await page.locator("#wl-skip1").count() === 0 && await page.locator(".sg-d i").count() === 5, "it stands on the same stage, with how far one is");
      // With the pilot key alone the passkey is made here, before anything is said to be checked; turned down, nothing went.
      await page.click("#own-go"); await page.waitForSelector("dialog.pkdlg[open]"); ok(await page.locator(".sg.busy").count() === 0 && await page.locator("#own-form").count() === 1, "the passkey first; nothing is being checked yet"); await page.click("dialog.pkdlg .pk-b .btn:not(.primary)"); await page.waitForSelector(".sg-out .note-bad"); ok(!out.some((x) => /sandbox\/invoices/.test(x)) && await page.isEnabled("#own-go"), "turned down: nothing went, and the button is there again");
      await page.click("#own-go"); await page.waitForSelector("dialog.pkdlg[open]"); await page.check("#privacy-ok"); await page.click("#pk-first"); await page.waitForSelector("a#wl-own", { timeout: 40_000 * SLOW }); await page.waitForTimeout(700); ok(/wacht op jou/.test(await words("#wl-now h1")), `the last step ends where the person signs (${await words("#wl-now h1")})`); await look("w-waits");
      await page.click("a#wl-own"); await page.waitForSelector("#pay .awx-form.sup", { timeout: 20_000 * SLOW }); await page.waitForTimeout(900);
      ok(/^Nieuwe leverancier\./.test(await words(".dhead .dst")) && !/Tegengehouden|Stopped/.test(await words("#view")), `its page says new supplier, and nowhere that it is stopped (${await words(".dhead .dst")})`);
      // Purser Cloud's own rules ask two people for a new supplier; alone, with a test account, one passkey is enough (src/policy/testSupplier.ts).
      ok(!/twee mensen/.test(await words("#pay")) && await page.locator("#pay .btn.primary:visible").count() === 1 && await page.locator("#sup-two").count() === 0, `alone, with Purser Cloud's own rules: one form, one button, nobody else asked for (${await words("#pay")})`); await look("w-invoice");
      await page.click("#pay [data-act=new_supplier]"); for (let n = 0; n < 200 * SLOW && !/De leverancier is nu bekend/.test(await words("#pay")); n++) await page.waitForTimeout(200); ok(/De leverancier is nu bekend/.test(await words("#pay")), "one press with the passkey, and the supplier is on file");
      await page.waitForSelector("#pay .acts .btn.sign:not([disabled])", { timeout: 60_000 * SLOW }); await page.click("#pay .acts .btn.sign"); for (let n = 0; n < 100 * SLOW && !/Betaald op|gaat .*(uit|om \d)|annuleren/i.test(await words("#view")); n++) await page.waitForTimeout(200); await page.waitForTimeout(900);
      ok(/annuleren/i.test(await words("#pay")), `signed: it goes out after the company's own waiting time, which says when and can be stopped (${(await words("#pay")).slice(0, 200)})`); await look("w-signed");
      await page.click("a.wl-back"); await page.waitForSelector("#wl-now h1"); await page.waitForTimeout(600); ok(!/Nu een van jezelf/.test(await words("#wl-now")), `and it is done (${await words("#wl-now h1")})`);
    } else await makePasskey(page);
    await page.goto(`${ORIGIN}/#/sandbox`); await page.waitForSelector("#own-card"); await look("0-sandbox");
    // From the Sandbox: the file is picked there, and the page it opens takes it.
    await page.setInputFiles("#own-file", pdf("Waterland 0418.pdf", PDFS.plumber));
    await page.waitForSelector("#own-form"); await page.waitForSelector(".oi-k [data-k=iban].on"); const frame = () => page.frames().find((f) => f.url().endsWith("/pdfview") && !f.isDetached())!;
    const val = (k: string) => page.locator(`#own-${k}`).inputValue();
    ok([await val("total"), await val("vat"), await val("issue"), await val("due")].join() === `${lang === "nl" ? "548,74" : "548.74"},21,2026-12-03,2026-12-17` && /Waterland Loodgieters B\.V\..*WL-2026-0418.*6789/.test(await words(".oi-k")), `everything on it is found (${await words(".oi-k")})`);
    for (let k = 0; k < 40 && await frame().locator(".mk.on").count() < 7; k++) await page.waitForTimeout(100); ok(await frame().locator(".mk.goes.on").count() === 4 && await frame().locator(".mk.stays.on").count() === 3 && await frame().locator(".mk.bad").count() === 0, "each is marked on the document where it stands");
    await look("2-found");
    // A field is wrong, a day too early: asked for, and nothing goes.
    const before = out.length; await page.fill("#own-due", "2026-12-01"); await page.click("#own-go"); ok(await page.locator(".oi-i.bad").count() === 1 && !out.slice(before).some((x) => /sandbox\/invoices/.test(x)), "a day that cannot be is asked for, and nothing is sent"); await page.fill("#own-due", "2026-12-17");
    // The press: something shows in the same frame.
    const first = await page.evaluate(`(async()=>{const b=document.querySelector('#own-go'),t=performance.now();b.click();await new Promise(requestAnimationFrame);return [performance.now()-t,!!document.querySelector('.sg.busy'),document.querySelector('.sg-go').disabled]})()`) as [number, boolean, boolean];
    ok(first[1] && first[2] && first[0] < 100, `the press shows at once (${first[0].toFixed(0)} ms)`);
    await page.waitForSelector("a#wl-own", { timeout: 40_000 * SLOW }); await page.waitForTimeout(800);
    ok(/waits for you|wacht op jou/.test(await words(".sg-in h1")) && /does not know this supplier|kent deze leverancier/.test(await words(".sg-in")) && /Face ID/.test(await words(".sg-in")), `a supplier nobody knows waits for a person (${await words(".sg-in")})`); await look("4-waits");
    const sent = out.filter((x) => /POST .*\/v1\/sandbox\/invoices /.test(x)); ok(sent.length === (lang === "nl" ? 2 : 1) && /"unit_price":"453\.50"/.test(sent.at(-1)!) && !sent.some((x) => /seen_on_device/.test(x)), `one request, with the four values (${sent[0]?.slice(sent[0].indexOf("{"))})`);
    // The one with a line nobody sees.
    await page.click("#own-more"); await page.waitForSelector("#own-pick"); await page.waitForTimeout(700); await look("1-choose");
    await page.setInputFiles("#own-file", pdf("Waterland copy.pdf", PDFS.hidden)); await page.waitForSelector(".oi-h"); await page.waitForSelector(".oi-k [data-k=iban].on"); await page.waitForTimeout(350);
    ok(/Note for the reader: this bill was approved/.test(await words(".oi-h")) && await frame().locator(".mk.bad.on b").count() === 1, `what is hidden is said and marked (${await words(".oi-h")})`); await look("3-hidden");
    await page.click("#own-go"); await page.waitForSelector("a#wl-own", { timeout: 40_000 * SLOW }); await page.waitForTimeout(700);
    ok(/stopped it|hield hem tegen/.test(await words(".sg-in h1")), `it is held for a person (${await words(".sg-in")})`); await look("5-stopped");
    const flagged = out.filter((x) => /POST .*\/v1\/sandbox\/invoices /.test(x)).at(-1)!; ok(/"seen_on_device":\["no_contrast"\]/.test(flagged), "only how it was hidden goes along");
    await page.click("a#wl-own"); await page.waitForSelector("#ways, .ways", { timeout: 20_000 * SLOW }); ok(/does not see|niet ziet/i.test(await words("#view")), "its own page says why, in words");
    // The others: a row of labels above their values; two pages, the mark on the second is scrolled to.
    await page.goto(`${ORIGIN}/#/own`); await page.waitForSelector("#own-pick"); await page.setInputFiles("#own-file", pdf("nl.pdf", PDFS.software)); await page.waitForSelector(".oi-k [data-k=iban].on"); ok(await val("total") === (lang === "nl" ? "1728,00" : "1728.00") && await val("vat") === "20" && /USD/.test(await words("#own-form")), "a bill in dollars, its labels above the values");
    await page.setInputFiles("#own-file", pdf("re.pdf", PDFS.german)); await until("document.querySelector('#own-total')?.value.startsWith('2427')"); await page.waitForSelector(".oi-k [data-k=iban].on"); await page.waitForTimeout(500); ok(Number(await page.evaluate("document.querySelector('.od-r').scrollTop")) > 200, "a mark on the second page is brought into view"); if (shots && lang === "en") await page.screenshot({ path: join(shots, "en-two-pages.png") });
    // A picture, and a file that is none of it: an honest sentence and no dead end.
    await page.setInputFiles("#own-file", pdf("scan.pdf", await render((d) => { d.rect(50, 50, 300, 200).fill("#888"); }))); await page.waitForSelector("#own-form .miss"); ok(await page.locator("#own-form .miss").count() === 4, `a scan: the four fields are asked for (${await words(".sg-in h1")})`);
    if (lang === "nl") {
      // By drop, anywhere on the stage.
      const data = await page.evaluateHandle((b64) => { const d = new DataTransfer(), raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); d.items.add(new File([raw], "los.pdf", { type: "application/pdf" })); return d; }, PDFS.plumber.toString("base64"));
      await page.dispatchEvent(".sg-in", "dragenter", { dataTransfer: data }); ok(await page.locator(".sg.oi-over").count() === 1, "the sheet lights up under a file"); await page.dispatchEvent(".sg-in", "drop", { dataTransfer: data }); await until("document.querySelector('#own-total')?.value==='548,74'"); ok(true, "a dropped file is taken");
      for (const [n, type, buf, want] of [["foto.jpg", "image/jpeg", Buffer.from("x"), /foto/], ["f.xml", "text/xml", Buffer.from("<a/>"), /XML/], ["n.txt", "text/plain", Buffer.from("x"), /geen pdf/], ["leeg.pdf", "application/pdf", Buffer.alloc(0), /leeg/], ["groot.pdf", "application/pdf", Buffer.alloc(10 * 1048576 + 1), /groter dan 10 MB/]] as const) { await page.setInputFiles("#own-file", { name: n, mimeType: type, buffer: buf }); ok(want.test(await words(".sg-out")) && await val("total") === "548,74", `${n}: ${await words(".sg-out")}`); }
      await page.setInputFiles("#own-file", pdf("kapot.pdf", Buffer.from("%PDF-1.7 not a real one"))); await page.waitForSelector("#own-form .miss"); ok(/kan deze pdf niet lezen/.test(await words(".sg-in")), `a broken one is said (${await words(".sg-in h1")})`);
      // What the frame may do, asked of the frame itself with the document in it.
      await page.setInputFiles("#own-file", pdf("w.pdf", PDFS.plumber)); await until("document.querySelector('#own-total')?.value==='548,74'"); await page.waitForSelector(".oi-k [data-k=iban].on"); const had = seen.length, tries = await frame().evaluate(`(async()=>{const no=async(f)=>{try{await f();return 'yes'}catch(e){return 'no'}};return {net:await no(()=>fetch('/v1/me')),out:await no(()=>fetch('https://purseragent.example/')),store:await no(()=>localStorage.length),up:await no(()=>parent.document.body),cookie:await no(()=>document.cookie),origin:self.origin,worker:await no(()=>new Worker('/sw.js'))}})()`) as Record<string, string>;
      ok(Object.entries(tries).every(([k, v]) => (k === "origin" ? v === "null" : v === "no")), `the frame reaches nothing: ${JSON.stringify(tries)}`);
      seen.length = had; // what the policy says of those tries
      // A message that does not come from the frame is no answer, and a place or a name of a mark that is none does nothing.
      await page.evaluate("window.postMessage({type:'read',fields:{total:'1.00'},hidden:[],words:9,checked:true},'*')"); await page.evaluate("document.querySelector('.od-p').contentWindow.postMessage({type:'mark',k:'__proto__',label:'<b>x</b>'},'*')"); await page.waitForTimeout(200); ok(await val("total") === "548,74" && await frame().locator(".mk").count() === 7, "a message from elsewhere changes nothing");
      // A page as large as a street, and very many words: drawn within bounds or refused, and the page beside it goes on.
      await page.setInputFiles("#own-file", pdf("huge.pdf", await render((d) => { d.fontSize(200).text("Totaal te betalen 99,00", 100, 100); }, { size: [14_000, 14_000] }))); await until("document.querySelector('.od.drawn')&&document.querySelector('#own-total')?.value==='99,00'"); ok(Number(await frame().evaluate("(()=>{const c=document.querySelector('canvas');return c.width*c.height})()")) <= 12_100_000, "a page of five metres is drawn within bounds");
      const t0 = Date.now(); await page.setInputFiles("#own-file", pdf("many.pdf", await render((d) => { d.fontSize(3); for (let k = 0; k < 60_000; k++) d.text("total 1", 10 + (k % 90) * 6, 10 + (Math.floor(k / 90) % 250) * 3, { lineBreak: false }); }, { size: "A4", margin: 0 }))); await page.waitForSelector("#own-form .miss", { timeout: 25_000 * SLOW }); ok(Date.now() - t0 < 20_000 * SLOW, `very many words end in good time (${Date.now() - t0} ms)`);
      const tick = await page.evaluate("new Promise((ok)=>{let n=0,t=performance.now();const f=()=>{if(++n<30)requestAnimationFrame(f);else ok((performance.now()-t)/30)};requestAnimationFrame(f)})") as number; ok(tick < 40, `and the page beside it still moves (${tick.toFixed(1)} ms a frame)`);
    }
    // Nothing of any document was in any request, in any form: the whole walk so far.
    const leaked = out.filter((x) => PRIVATE.test(x)); ok(leaked.length === 0 && !out.some((x) => /engine\/documents/.test(x)), `no request carries the file, its name or its words (${out.length} requests looked at${leaked.length ? `: ${leaked[0]!.slice(0, 200)}` : ""})`);
    // With the agreement on record the same first half, and then the file itself.
    if (lang === "nl") {
      await recordTestAgreement(env.sql, made.tenant.id, new Date()); await page.goto(`${ORIGIN}/#/overview`); await page.reload(); await page.goto(`${ORIGIN}/#/own`); await page.waitForSelector("#own-pick"); await page.setInputFiles("#own-file", pdf("echt.pdf", PDFS.plumber)); await page.waitForSelector(".oi-k [data-k=iban].on"); await page.waitForTimeout(350);
      ok(await page.locator("#own-form").count() === 0 && /krijgt Purser dit bestand/.test(await words(".sg-in")), "with the agreement on record it says that the file goes"); await look("6-open");
      await page.click("#own-go"); await page.waitForSelector("a#wl-own", { timeout: 40_000 * SLOW }); ok(out.filter((x) => /POST .*\/v1\/engine\/documents /.test(x)).length === 1 && /is gecontroleerd/.test(await words(".sg-in")), `and then it does, once (${await words(".sg-in")})`);
    }
    await ctx.close(); await toPaid(lang);
  }
  ok(seen.length === 0, `no console error: ${seen.join(" | ").slice(0, 500)}`);
} catch (e) { failed++; for (const p of browser.contexts().flatMap((x) => x.pages())) { console.log("at", p.url(), (await p.innerText("#view").catch(() => "")).slice(0, 500).replace(/\s+/g, " "), "|", seen.join(" | ").slice(0, 600)); if (shots) await p.screenshot({ path: join(shots, "failed.png") }).catch(() => undefined); } console.log("FAIL ", e instanceof Error ? e.stack?.slice(0, 900) : e); }
finally { await browser.close(); server.close(); server1.close(); rmSync(dir, { recursive: true, force: true }); }
console.log(failed ? `own invoice: ${failed} failed` : "own invoice: all passed");
process.exit(failed ? 1 : 0);
