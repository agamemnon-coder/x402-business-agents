// The pilot from its first page to the export, on a phone, as the owner of a small Dutch firm walks it (22 Dec 2026):
// the invite, one passkey, her own invoice, practice invoices, a held one, a practice payment paid right after her
// passkey (with the time from the invite to PAID on the page), an invoice she typed in signed and its waiting time, a question to Ask Purser, the payment paid, the books, the report, and all her data in one file.
// It fails on a console error, an answer of 4xx or 5xx nobody asked for, a page wider than the phone, and on a page that
// says something was paid when the ledger does not. Fakes only: no network, test money.
// Run: npx tsx test/browser/pilot-whole.check.ts [screenshot dir]   (NL=1 for Dutch, DARK=1 for dark, WIDE=1 for a laptop)
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { makePasskey, onWelcome } from "./pilotEnter.js";
import { handle } from "../../cloud/src/app.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { pdfOf } from "../../src/e2e/documents.js";
import { MESSAGES } from "../../src/ui/i18n.js";
import { testCloud } from "../support/cloud.js";

const shots = process.argv[2] ?? "", nl = process.env.NL === "1", dark = process.env.DARK === "1", wide = process.env.WIDE === "1", began = performance.now();
if (shots) mkdirSync(shots, { recursive: true });
const W = nl
  ? { passkey: "Maak mijn passkey", generate: "Genereer", ask: "Wat wacht er op mij?", tap: /nog een keer bevestigt/i, paid: /\b(is|zijn) betaald\b/i, not: /\b(niets|niet|voordat|voor|nooit|geen|pas|dan|zodra|tot|na|als|wat)\b/i }
  : { passkey: "Make my passkey", generate: "Generate", ask: "What is waiting for me?", tap: /confirm it once more/i, paid: /\b(is|are|was|were|has been) paid\b/i, not: /\b(nothing|not|before|never|no|none|only|then|once|until|after|when|what)\b/i };
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

// This process's clock (the engine's) and the cloud's test clock move together, so the waiting time can pass.
let ahead = 0;
const RealDate = Date;
globalThis.Date = class extends RealDate { constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(RealDate.now() + ahead); } static override now() { return RealDate.now() + ahead; } } as DateConstructor;
const c = testCloud({ engine: true, secureDefaults: true });
const later = (ms: number) => { ahead += ms; c.clock.now = new Date(); };
later(0);
const PORT = 9800 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
c.env.engine = nodeEngines({ sql: c.env.sql, blobs: c.env.blobs, rpId: "localhost", origin: ORIGIN });
const t = await c.tenant("bakkerij-vos", { pilot: true, bare: true });
c.env.origin = ORIGIN; c.env.rpId = "localhost";
await c.env.sql.run("UPDATE tenants SET name = 'Bakkerij Vos BV' WHERE id = ?", [t.id]);
const asset = c.env.asset!;
c.env.asset = async (path) => path === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : path === "/assets/mona-sans.woff2" ? new Response(readFileSync("src/ui/mona-sans.woff2")) : asset(path);
const bad: string[] = [];
let at = "start";
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const x of req) chunks.push(x as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  const said = r.status >= 400 ? (await r.clone().text()).slice(0, 160) : "";
  // Asked for: letting a held payment go, and her data going out, ask the passkey again, and the page then asks once more.
  // An invoice with no payment yet has no dossier: the page asks, and shows no card (cloud/src/consoleDossier.ts).
  const noDossier = r.status === 404 && /^\/v1\/engine\/proposals\/AP-\d+\/dossier$/.test(req.url!) && said.includes('"no payment"');
  if (r.status >= 400 && !noDossier && !(r.status === 403 && /step_up_required|passkey_required/.test(said))) bad.push(`(${at}) ${r.status} ${req.method} ${req.url!.split("?")[0]} ${said}`);
  res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((done) => server.listen(PORT, "127.0.0.1", () => done()));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: wide ? { width: 1440, height: 900 } : { width: 390, height: 844 }, deviceScaleFactor: shots && !wide ? 2 : 1, isMobile: !wide, hasTouch: !wide, locale: nl ? "nl-NL" : "en-GB", colorScheme: dark ? "dark" : "light", reducedMotion: "reduce", acceptDownloads: true });
await ctx.route((u) => !u.toString().startsWith(ORIGIN), (r) => r.abort());
const page = await ctx.newPage(), errors: string[] = [];
page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(String(e)));
const cdp = await ctx.newCDPSession(page);
await cdp.send("WebAuthn.enable");
await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });

const flat = (x: string) => x.replace(/\s+/g, " ").trim();
const paidInLedger = async () => Number((await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM invoices WHERE tenant_id = ? AND status = 'paid'", [t.id]))!.n);
/** Every page of the walk: it fits the phone, and it says "paid" only when the ledger does. */
const seen = async (name: string) => {
  await page.waitForTimeout(500);
  if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  at = name;
  const now = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, text: (document.querySelector("main") ?? document.body).innerText }));
  if (now.over > 0) ok(false, `${name}: the page is ${now.over} px wider than the screen`);
  const tight = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("main .btn")].filter((b) => b.checkVisibility() && b.scrollWidth > b.clientWidth + 1).map((b) => b.innerText.trim()));
  if (tight.length) ok(false, `${name}: a button is too narrow for its words: ${tight.join(" | ")}`);
  // A sentence that says it is not, or not yet, paid is right.
  const said = now.text.split(/(?<=[.!?])\s|\n/).find((x) => W.paid.test(x) && !W.not.test(x));
  if (said && !(await paidInLedger())) ok(false, `${name}: says "${said.slice(0, 160)}" while nothing is paid`);
  return now.text;
};
/** The line on top, and the head of the invoice as received: read whole, never cut to a letter and three dots. */
const cut = (sel: string) => page.evaluate((q) => { const e = document.querySelector(q) as HTMLElement | null; return !e || !e.innerText.trim() ? `${q} is empty` : e.scrollWidth > e.clientWidth + 1 ? `${e.innerText} is cut` : null; }, sel);
/** The number beside Invoices in the menu. */
const beside = () => page.evaluate(() => (document.querySelector("#tabs a[data-tab=invoices]") as HTMLElement | null)?.dataset.n ?? "0");
const go = async (hash: string, wait: string) => { await page.goto(`${ORIGIN}/#/${hash}`); await page.locator(wait).first().waitFor({ timeout: 20_000 }); await page.waitForTimeout(700); };
const token = () => page.evaluate(() => (JSON.parse(sessionStorage.getItem("purser.cloud.session")!) as { token: string }).token);
const answer = (path: RegExp) => page.waitForResponse((r) => path.test(new URL(r.url()).pathname) && r.request().method() === "POST", { timeout: 60_000 });

try {
  // 1. The invite and one passkey.
  await page.goto(`${ORIGIN}/#/start?c=bakkerij-vos&k=${t.starter}${nl ? "&l=nl" : ""}`);
  await onWelcome(page);
  const invited = performance.now();
  ok(!page.url().includes("pck_"), "the invite's key leaves the address bar");
  // English comes first (the owner, 27 Nov); a Dutch owner takes the link under the card.
  if (nl) { ok(/Welkom/.test(await page.locator("main").innerText()), "a Dutch invite opens in Dutch"); }
  await seen("01-invite");
  await makePasskey(page);
  await seen("02-welcome");

  // 2. Her own invoice: read, and never payable by itself.
  await go("invoices", "input[type=file]");
  const own = ["Bouwmaat Verhuur BV", "Havenstraat 12, 5611 Eindhoven", "FACTUUR", "Factuurnummer: 2026-0412", "Factuurdatum: 17 december 2026", "Vervaldatum: 16 januari 2027", "Subtotaal EUR 1.000,00", "BTW 21% EUR 210,00", "Totaal te betalen EUR 1.210,00", "IBAN: NL91 ABNA 0417 1643 00"].join("\n");
  await page.locator("input[type=file]").first().setInputFiles({ name: "bouwmaat.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdfOf(own)) });
  const mine = async () => c.env.sql.first<{ id: string; status: string; total: string }>("SELECT id, status, total FROM invoices WHERE tenant_id = ? AND invoice_no = '2026-0412'", [t.id]);
  for (let i = 0; i < 60 && !(await mine()); i++) await page.waitForTimeout(250);
  ok((await mine())?.total === "1210.00", `her own invoice is read: ${JSON.stringify(await mine())}`);
  await go(`invoices/${(await mine())!.id}`, "main .card:visible");
  ok(/1[.,]210[.,]00/.test(await seen("03-own-invoice")), "its page shows the amount on the paper");
  ok(!(await cut("#crumbs b")), `the line on top can be read: ${await cut("#crumbs b") ?? (await page.locator("#crumbs b").innerText())}`);
  await page.waitForSelector("#as-received .fn"); ok(!(await cut("#as-received .fn")), "so can the heading of the invoice as received");
  // A supplier she never paid before: who she called and the address, then the bank's answer and the supplier to sign for.
  // She is alone, and it is a published test account: one passkey is enough for it (src/policy/testSupplier.ts), and nothing asks for a second person.
  ok(await page.locator("#sup-two").count() === 0 && !/twee mensen|two people/i.test(flat(await page.innerText("#pay"))), "alone, with a test account: nobody else is asked for"); await page.click(".sup-a > summary");
  const form = page.locator(".awx-form"), asks = flat(await form.innerText());
  ok(!/\b[Uu]w?\b|CFO/.test(asks), `the card for a new supplier speaks to her, and names no CFO in a firm of one: ${asks.slice(0, 80)}`);
  for (const [name, v] of [["how", "Kees, 040 555 01 42"], ["street", "Havenstraat 12"], ["city", "Eindhoven"], ["postcode", "5611 AB"]] as const) await form.locator(`input[name=${name}]`).fill(v);
  // Too short an answer is said in her language with an example, before anything is asked; her words stay.
  await form.locator("[data-act=new_supplier]").click(); const hint = flat(await form.locator(".note-bad").innerText());
  ok((nl ? /Schrijf wie je belde.*zoals: Kim/ : /Write who you called.*such as: Kim/).test(hint) && await form.locator("input[name=how]").inputValue() !== "", `a short answer is met with what to write: ${hint}`);
  await form.locator("input[name=how]").fill("Kees, 040 555 01 42, uit ons contract");
  const checked = answer(/\/supplier$/); await form.locator("[data-act=new_supplier]").click();
  ok((await checked).ok(), "the supplier is checked, and put to her");
  // The same press goes on to her passkey for the supplier; then the payment itself stands on the card, for her to read and sign.
  const known = nl ? /De leverancier is nu bekend/ : /The supplier is on file now/; for (let n = 0; n < 240 && !known.test(flat(await page.innerText("#pay"))); n++) await page.waitForTimeout(250);
  const bank = flat(await seen("03b-supplier-to-sign")); ok(known.test(bank) && /1[.,]210[.,]00/.test(bank), `one press later the supplier is on file, and the payment waits for her signature: ${bank.slice(0, 120)}`);
  ok(!/nog een keer bevestigt|confirm it once more/.test(bank), "a new supplier is on file once it is signed: no second confirmation is promised");

  // 3. Practice invoices, and one that is held.
  await go("sandbox", `button:has-text('${W.generate}')`);
  const made = answer(/\/v1\/sandbox\/generate$/); await page.click(`button:has-text('${W.generate}')`);
  ok((await made).ok(), "practice invoices are made");
  await page.waitForSelector(".note-ok", { timeout: 60_000 });
  // The page, and Home, send her to the one invoice her first signature pays at once.
  const start = await page.locator("#sbx-first").getAttribute("href");
  await go("overview", "#td-welcome"); await seen("04a-home-start");
  ok(!!start && await page.locator("#td-welcome").getAttribute("href") === "#/welcome", `after generating there is one to sign (${start}), and Home leads back to the first steps`);
  await go("invoices", "a[href^='#/invoices/AP-']"); await seen("04-invoices");
  const one = async (status: string) => (await c.env.sql.first<{ id: string }>("SELECT id FROM invoices WHERE tenant_id = ? AND status = ? AND invoice_no <> '2026-0412' ORDER BY id LIMIT 1", [t.id, status]))?.id;
  const held = await one("needs_review");
  if (held) { await go(`invoices/${held}`, "main .card:visible"); await seen("05-held"); }

  // 4. A practice payment: the page says it goes out at once, and why, before she signs. After her passkey it is paid.
  await page.goto(`${ORIGIN}/${start}`); await page.waitForSelector("#pay .btn", { timeout: 20_000 }); await page.waitForTimeout(700);
  const put = answer(/\/pay$/); await page.click("#pay .btn"); ok((await put).ok(), "a practice payment is put to her");
  await page.waitForSelector("#pay details.about-sign", { timeout: 30_000 });
  const first = answer(/\/v1\/engine\/passkey\/finish$/); await page.locator("#pay .btn:visible").first().click(); ok((await first).ok(), "this phone can sign");
  await page.waitForTimeout(1200);
  const promise = MESSAGES[nl ? "nl" : "en"]["cs.eng.practice_now"]!.replace(/\s+/g, " "), before = (await seen("05a-practice-to-sign")).replace(/\s+/g, " ");
  ok(before.includes(promise) && !W.tap.test(await page.locator("#pay").innerText()), `before she signs, the page says it goes out at once: ${promise}`);
  ok(await paidInLedger() === 0, "nothing is paid before she signs");
  // What only explains is in one closed fold; amount, payee, terms, the sentence, the button and the bank stand in that order.
  const inSight = await page.evaluate(`(() => { const card = document.querySelector("#pay"), said = [...card.querySelectorAll("p")].find((x) => x.checkVisibility() && x.innerText.includes(${JSON.stringify(promise.slice(0, 30)).replace(/[<>\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)}));
    return { order: [card.querySelector("dl.facts"), said, card.querySelector(".acts .btn"), card.querySelector("#pay-bank"), card.querySelector("#about-sign")].map((e) => (e ? e.getBoundingClientRect().top + scrollY : -1)), text: card.innerText }; })()`) as { order: number[]; text: string };
  ok(inSight.order.every((y, k, all) => y >= 0 && (k === 0 || y > all[k - 1]!)) && !/PRF|SHA|Secure Payment|classical|klassiek/i.test(inSight.text), `the card on the phone, in order, with nothing technical in sight: ${inSight.order.map(Math.round).join(" ")}`);
  await page.click("#about-sign > summary"); await seen("05a2-about-open"); await page.click("#about-sign > summary");
  const now_ = answer(/\/approve$/); await page.locator("#pay .btn:visible").first().click();
  const at_once = await (await now_).json() as { status: string; settled: { invoice_status: string } | null; cooldown_until?: string };
  ok(at_once.status === "approved" && at_once.settled?.invoice_status === "paid" && !at_once.cooldown_until, "signed, and paid at once");
  await page.waitForFunction((w) => new RegExp(w, "i").test((document.querySelector("main") as HTMLElement | null)?.innerText ?? ""), nl ? "Betaald op \\d" : "Paid on \\d", { timeout: 20_000 });
  const toPaid = Math.round((performance.now() - invited) / 1000);
  ok(await paidInLedger() === 1, `the page says it is paid, ${toPaid} seconds after the invite opened`);
  console.log(`      ${flat(await page.locator("main").innerText()).slice(0, 200)}`);
  await seen("05b-practice-paid");

  // 4b. An invoice she typed in herself. No alert channel is set, so it is held: said before and after the signature.
  const typed = await c.req("POST", "/v1/sandbox/invoices", { key: await token(), headers: { origin: ORIGIN }, body: { supplier: { name: "Bergtex Textil GmbH", iban: "DE89370400440532013000", bic: "COBADEFFXXX", language: "nl" }, invoice_no: "TYP-2026-7", issue_date: new Date().toISOString().slice(0, 10), due_date: new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10), currency: "EUR", lines: [{ description: "Linnen, 10 m", quantity: 1, unit_price: "120.00" }] } });
  ok(typed.status === 201, `she types an invoice in: ${typed.status}`);
  const ready = (typed.json.invoice as { id: string }).id;
  await go(`invoices/${ready}`, "#pay .btn");
  const filed = answer(/\/pay$/); await page.click("#pay .btn"); ok((await filed).ok(), "the payment is put to her");
  await page.waitForSelector("#pay details.about-sign", { timeout: 30_000 }); await seen("06-to-sign");
  ok(!flat(await page.locator("#pay").innerText()).includes(promise), "of this one the page does not say that it goes out at once");
  await page.waitForTimeout(1200); ok(W.tap.test(await page.locator("#pay").innerText()), "before she signs, the card says it will wait for one more confirmation");
  const signed = answer(/\/approve$/); await page.locator("#pay .btn:visible").first().click();
  const answered = await signed, id = /proposals\/([^/]+)\/approve/.exec(answered.url())![1]!;
  const a = await answered.json() as { status: string; settled: unknown; cooldown_until?: string };
  ok(a.status === "approved" && !a.settled && !!a.cooldown_until, "signed, and it waits so she can still cancel");
  await page.waitForSelector("#held-look", { timeout: 20_000 }); ok(W.tap.test(await seen("07-signed")), "after she signed, it says so again");
  // The number in the menu follows what she did, without Home being opened: the same as read afresh.
  await page.waitForTimeout(2500); const stood = await beside(); await page.reload(); await page.waitForSelector("#held-look", { timeout: 20_000 }); await page.waitForTimeout(2500);
  ok(stood === await beside() && stood !== "0", `the number beside Invoices is right at once: ${stood}, and ${await beside()} read afresh`);
  ok(await paidInLedger() === 1, "it is not paid in the waiting time");
  await go("overview", "main .card, main h1"); await seen("08-home");
  const row = page.locator("#td-need :is(.td-r, .sg)", { has: page.locator(`a[href='#/invoices/${ready}']`) });
  ok(await row.count() === 1 && W.tap.test(await row.innerText()), "home asks for it, and says it is signed");

  // 5. A question, answered from her own books.
  await page.click("#pask-fab");
  const f = page.frameLocator("#pask-panel iframe");
  await f.locator("#q").fill(W.ask); await f.locator("#q").press("Enter");
  await f.locator(".msg.bot:not([aria-busy]) .meta").first().waitFor({ timeout: 20_000 });
  const said = await f.locator(".msg.bot").first().innerText();
  ok(!/Northwind/i.test(said) && said.length > 20, `Ask Purser answers from her own books: ${said.replace(/\s+/g, " ").slice(0, 120)}`);
  ok(W.tap.test(said) && !/meldkanaal|alert channel/i.test(said), "and says that a signed one waits for her, not about a channel nobody set up");
  await seen("09-ask"); await f.locator(".cx, #x, button[aria-label]").last().press("Escape").catch(() => {});

  // 6. She lets it go: what she signed is shown again, a double tap does nothing, and after the waiting time it is paid, once.
  await go(`invoices/${ready}`, "#held-look");
  // Read the moment the button is there: it sleeps 900 ms, and a busy machine may ask later than that.
  const asleep = page.evaluate(() => new Promise<boolean>((done) => { const every = setInterval(() => { const b = document.querySelector<HTMLButtonElement>("#held-yes"); if (b) { clearInterval(every); done(b.disabled); } }, 5); }));
  await page.click("#held-look");
  ok(await asleep, "the second button is not awake yet: a double tap pays nothing");
  const again = await seen("10-look-again"), terms = (await c.env.sql.first<{ vendor: string; total: string }>("SELECT vendor, total FROM invoices WHERE tenant_id = ? AND id = ?", [t.id, ready]))!;
  const card = await page.locator("#pay").innerText();
  ok(card.includes(terms.vendor) && card.replace(/\D/g, "").includes(terms.total.replace(/\D/g, "")) && /\d{4}\b/.test(card) && again.length > 0, "it shows again who is paid and how much");
  await page.waitForTimeout(900);
  const asked = answer(/\/release$/), let_ = page.waitForResponse((r) => /\/release$/.test(new URL(r.url()).pathname) && r.request().method() === "POST" && r.status() !== 403, { timeout: 60_000 }); await page.click("#held-yes");
  ok((await asked).status() === 403, "a tap alone lets nothing go: her passkey is asked again");
  ok(((await (await let_).json()) as { status: string }).status === "waits_in_window" && await paidInLedger() === 1, "let go, and it still waits its time out");
  await page.waitForTimeout(900); await seen("11-let-go");
  later(Date.parse(a.cooldown_until!) - Date.now() + 5_000);
  for (const want of [200, 409]) {
    const r = await c.req("POST", `/v1/engine/proposals/${id}/retry`, { key: await token(), headers: { origin: ORIGIN } });
    if (want === 200) ok(r.status === 200, `the payment goes out: ${r.status} ${JSON.stringify(r.json).slice(0, 160)}`); else ok(r.status !== 200 || await paidInLedger() === 2, "asked again, it is not paid again");
  }
  ok(await paidInLedger() === 2, `after the waiting time it is paid too (${await paidInLedger()})`);
  await page.goto(`${ORIGIN}/#/overview`); await page.reload();
  await go(`invoices/${ready}`, "a.back");
  const now = (await seen("12-paid")).slice(0, 400).replace(/\s+/g, " ");
  ok(nl ? /betaald/i.test(now) : /\bpaid\b/i.test(now.replace(/Nothing real is paid\./, "")), `its page says so: ${now.slice(0, 200)}`);
  await go("transactions", "main .rows.tx"); await seen("13-payments");
  await go("books", "main .balance .bsc"); await seen("14-books");
  await go("exit", ".xr-meta"); const report = flat(await seen("15-report"));
  ok(!(await cut("#crumbs b")) && (nl ? /Dag 1 van 30/ : /Day 1 of 30/).test(report) && !/niet gestart|not started|parser|zonder Claude|without Claude/i.test(report), `the report names her pilot's days, and no word of the builders: ${report.slice(0, 300)}`);

  // 7. All her data in one file.
  await go("settings?at=offboarding", "#off-export");
  const box = await page.evaluate(() => { const i = document.querySelector("#off-archive")!, s = i.nextElementSibling!; return s.getBoundingClientRect().left - i.getBoundingClientRect().right; });
  ok(box >= 4, `the box to keep the books stands clear of its words (${Math.round(box)} px)`);
  const file = page.waitForEvent("download", { timeout: 60_000 }); await page.click("#off-export");
  const d = await file, bytes = readFileSync((await d.path())!);
  ok(bytes.length > 1000 && bytes.includes("2026-0412") || /\.(zip|tar|jsonl?)/.test(d.suggestedFilename()), `the export is one file: ${d.suggestedFilename()}, ${bytes.length} bytes`);
  await seen("16-export");
} catch (e) {
  failed++; console.log(`FAIL  the walk stopped at ${page.url().replace(/k=pck_\S+/, "k=…")}: ${String(e).slice(0, 500)}`);
  if (shots) await page.screenshot({ path: join(shots, "zz-stopped.png"), fullPage: true }).catch(() => {});
}
ok(errors.length === 0, `no console error ${errors.slice(0, 4).join(" | ").slice(0, 600)}`);
ok(bad.length === 0, `no answer of 4xx or 5xx ${bad.slice(0, 5).join(" | ")}`);
const took = Math.round((performance.now() - began) / 1000);
console.log(`      ${took} seconds`);
await browser.close(); server.close(); c.close();
console.log(failed ? `pilot-whole: ${failed} failed` : "pilot-whole: all passed");
process.exit(failed ? 1 : 0);
