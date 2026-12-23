// A person corrects what was read, on the page (22 Dec 2026, the pilot walk, items 3 and 17): an invoice with a wrong due
// date, a photo Purser could not read, and a credit note. In Chromium against the real routes: the form opens, a value
// that is none is said with what was typed still there, only what was changed is sent, and the page then shows what was
// read beside it. The owner then compares the fields with the document beside them and carries on with a real passkey
// ceremony, and the payment waits for its own signature with the same fields in it. Phone first, laptop too, light and dark, English and Dutch; no page wider than its screen.
// Run: npx tsx test/browser/correct-reading.check.ts [screenshot dir]
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { handle } from "../../cloud/src/app.js";
import type { DB } from "../../src/db/open.js";
import { EN } from "../fakes/apInvoices.js";
import { pdfOf, scanPdf } from "../fakes/pdf.js";
import { testCloud } from "../support/cloud.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const ledgers = new Map<string, DB>();
const c = testCloud({ engine: true, onLedger: (id, db) => { ledgers.set(id, db); } });
c.clock.now = new Date();
const t = await c.tenant("veldhoven-bikes", { pilot: true }), key = t.session;
await c.env.sql.run("UPDATE tenants SET name='Veldhoven Bikes' WHERE id=?", [t.id]);
await c.req("POST", "/v1/company", { key, body: { language: "en" } });
const upload = async (bytes: Uint8Array | Buffer) => { const r = await c.req("POST", "/v1/engine/documents", { key, headers: { origin: c.env.origin }, body: { filename: "bill.pdf", base64: Buffer.from(bytes).toString("base64") } }); if (!r.json.invoice) throw new Error(JSON.stringify(r.json)); return (r.json.invoice as { id: string }).id; };
let n = 100;
const bill = () => EN.replaceAll("BTX-2026-21", `BTX-2026-${++n}`).replace("1,850.00", `${n * 137 - 12000}.00`).replace("1,554.62", `${n * 137 - 12000 - 295}.62`).replace("295.38", "294.38");
const PORT = 8900 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
c.env.origin = ORIGIN; c.env.rpId = "localhost";
const asset = c.env.asset!;
c.env.asset = async (p) => (p === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : asset(p));
const sent: Record<string, unknown>[] = [];
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const x of req) chunks.push(x as Buffer);
  if (req.method === "POST" && /correction$/.test(req.url!)) sent.push(JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch();
let copy = 0, signs = 1000;

for (const [w, scheme, lang] of [[390, "light", "en"], [390, "dark", "nl"], [1440, "light", "nl"], [1440, "dark", "en"]] as const) {
  const at = `${w} ${scheme} ${lang}`, small = w < 600, nl = lang === "nl";
  const ctx = await browser.newContext({ viewport: { width: w, height: small ? 844 : 900 }, colorScheme: scheme, isMobile: small, hasTouch: small, reducedMotion: "reduce", deviceScaleFactor: shots ? 2 : 1 });
  const p = await ctx.newPage(), errors: string[] = [];
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  p.on("pageerror", (e) => errors.push(String(e)));
  const shot = async (name: string) => { await p.locator("#fix").evaluate((e) => e.scrollIntoView({ block: "start" })); await p.waitForTimeout(150); if (shots) await p.screenshot({ path: join(shots, `${name}-${w}-${scheme}-${lang}.png`) }); };
  const narrow = async (what: string) => { const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(over <= 0, `${at}: ${what} is no wider than the screen (${over} px over)`); };
  const open = async (hash: string, sel: string) => { await p.goto(`${ORIGIN}/#/${hash}`); await p.reload(); await p.waitForSelector(sel); await p.waitForTimeout(300); };
  const small44 = () => p.evaluate(() => [...document.querySelectorAll("#fix button, #fix a.btn, #fix input:not([type=checkbox])")].filter((e) => (e as HTMLElement).offsetParent && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent || e.id));
  const cdp = await ctx.newCDPSession(p);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  signs += 1000; // each window's authenticator counts on from the last one's
  await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: { credentialId: Buffer.from(t.ownerPasskey.credential_id, "base64url").toString("base64"), isResidentCredential: true, rpId: "localhost", userHandle: Buffer.from(t.owner).toString("base64"), privateKey: t.ownerPasskey.pk.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"), signCount: signs } });
  await p.goto(`${ORIGIN}/`);
  await p.evaluate(([s, l]) => { sessionStorage.setItem("purser.cloud.session", s!); localStorage.setItem("purser.cloud.language", l!); }, [JSON.stringify({ token: key, exp: Date.now() + 9e5, slug: "veldhoven-bikes" }), lang]);

  // 1. A wrong due date.
  const inv = await upload(await pdfOf(bill()));
  await c.env.engine!(t.id).sync();
  await open(`invoices/${inv}`, "#fix");
  // Nothing is wrong with it: one quiet line under the invoice, and no card above the payment.
  const quiet = await p.evaluate(() => { const f = document.querySelector("#fix")!, d = document.querySelector(".card.paper")!; return { card: f.classList.contains("card"), text: f.textContent, under: f.getBoundingClientRect().top >= d.getBoundingClientRect().bottom, inStack: !!f.closest(".stack") }; });
  ok(!quiet.card && quiet.under && !quiet.inStack && quiet.text === (nl ? "Iets verkeerd gelezen?" : "Something read wrong?"), `${at}: one quiet line under the invoice while nothing is wrong (${JSON.stringify(quiet)} ${JSON.stringify(ledgers.get(t.id)!.prepare("SELECT status, findings_json FROM ap_invoices WHERE id = ?").get(inv))})`);
  await shot("fix-card"); await narrow("the invoice");
  await p.locator("#fix .fx-q").click();
  await p.waitForSelector(".fx-form");
  ok(await p.locator("#fx-iban").inputValue() === "", `${at}: the account is never filled in`);
  ok(await p.locator(".fx-credits_invoice_no").isHidden(), `${at}: an invoice asks for no credited invoice`);
  await shot("fix-form"); await narrow("the form");
  if (small) ok((await small44()).length === 0, `${at}: every control can be tapped (${(await small44()).join(", ")})`);
  sent.length = 0;
  await p.locator(".fx-form button[type=submit]").click();
  await p.waitForTimeout(200);
  ok(sent.length === 0 && (await p.locator(".fx-msg").innerText()).length > 0, `${at}: nothing changed is said, and nothing is sent`);
  const asRead = await p.locator("#fx-total").inputValue();
  await p.fill("#fx-total", "1.234");
  await p.locator(".fx-form button[type=submit]").click();
  await p.waitForSelector(".fx-msg .note-bad");
  ok(await p.locator("#fx-total").inputValue() === "1.234" && await p.locator("#fx-total").isEnabled(), `${at}: a total that can be read two ways is refused, with what was typed still there`);
  await shot("fix-refused");
  await p.fill("#fx-total", asRead);
  await p.fill("#fx-due_date", "2026-12-31");
  sent.length = 0;
  await p.locator(".fx-form button[type=submit]").click();
  await p.waitForSelector(".fx-was");
  ok(JSON.stringify(sent[0]) === '{"due_date":"2026-12-31"}', `${at}: only what was changed is sent (${JSON.stringify(sent[0])})`);
  const card = `${await p.locator("#ways").innerText()} ${await p.locator("#fix").innerText()}`;
  ok((await p.locator("#fix .fx-was").count()) === 0, `${at}: the fields are listed once`);
  ok(/31 (Dec|dec) 2026/.test(card) && /16 (Nov|nov) 2026/.test(card), `${at}: what was read stands beside what it is now`);
  ok((nl ? /opnieuw gecontroleerd/ : /checked again/i).test(card), `${at}: it says that it was checked again and is held`);
  ok(!/needs a person: needs a person/i.test(await p.locator("#view").innerText()), `${at}: nothing says twice that it needs a person`);
  await shot("fix-done"); await narrow("the corrected invoice");

  // The owner compares it with the document, and carries on with their passkey.
  const see = async (name: string, sel: string) => { await p.locator(sel).first().evaluate((e) => e.scrollIntoView({ block: "start" })); await p.waitForTimeout(250); if (shots) await p.screenshot({ path: join(shots, `${name}-${w}-${scheme}-${lang}.png`) }); };
  await p.locator("#as-received").scrollIntoViewIfNeeded(); await p.waitForFunction(() => { const f = document.querySelector<HTMLIFrameElement>("#as-received iframe"); return !!f && f.getBoundingClientRect().height > 100; });
  await p.evaluate(() => scrollTo(0, 0));
  const where = await p.evaluate(() => { const a = document.querySelector("#ways")!.getBoundingClientRect(), b = document.querySelector("#as-received")!.getBoundingClientRect(); return { beside: a.left >= b.right && Math.abs(a.top - b.top) < 40, under: b.top >= a.bottom }; });
  ok(small ? where.under : where.beside, `${at}: the document stands ${small ? "under" : "beside"} what was changed`);
  await see("clear-card", "#ways");
  const seen = p.locator("#ways .ways-see");
  if (small) { await seen.click(); await p.waitForTimeout(250); const top = await p.locator("#as-received").evaluate((e) => e.getBoundingClientRect().top); ok(top >= -2 && top < 200, `${at}: one tap to the document (${Math.round(top)} px)`); if (shots) await p.screenshot({ path: join(shots, `clear-document-${w}-${scheme}-${lang}.png`) }); }
  else ok(await seen.isHidden(), `${at}: no button to what is in sight`);
  await p.click("#ways [data-act=clear_hold]"); await p.fill("#ho-text", nl ? "vergeleken met de papieren factuur" : "compared it with the paper invoice");
  const F = "#ways .ho-form:not([hidden])";
  await p.click(`${F} .btn.primary`); await p.waitForSelector(`${F}[data-step="2"]`);
  const exact = p.locator(`${F} .ways-rec`), signedText = (await exact.locator("p").textContent()) ?? "";
  ok(!(await exact.locator("p").isVisible()) && (nl ? /De precieze woorden/ : /The exact words/).test(await exact.innerText()), `${at}: the exact words are folded where every field is read out of them`);
  await exact.locator("summary").click(); ok(await exact.locator("p").isVisible(), `${at}: one tap shows them, before the passkey`); await exact.locator("summary").click();
  ok(/due date: read .2026-11-16., now .2026-12-31./.test(signedText) && (await p.locator(`${F} .fx-was li`).count()) === (signedText.match(/: read /g) ?? []).length, `${at}: the fields and the very words that are signed (${signedText})`);
  if (small) { const low = await p.$$eval("#ways .btn", (l) => l.filter((x) => (x as HTMLElement).offsetParent && x.getBoundingClientRect().height < 43.5).map((x) => x.textContent)); ok(!low.length, `${at}: every button can be tapped (${low.join()})`); }
  await see("clear-confirm", F);
  ok(await p.evaluate(() => document.querySelector("#as-received")!.getBoundingClientRect().bottom <= document.querySelector(".card.paper")!.getBoundingClientRect().top), `${at}: the document covers nothing under it`); await narrow("the confirmation");
  await p.click(`${F} .btn.sign`); await p.waitForSelector("#ho-said:not([hidden])");
  await p.waitForTimeout(300);
  ok(!(await p.$("#ways")), `${at}: the hold ended (${await p.locator("#ho-said").innerText()})`);
  if (shots) await p.screenshot({ path: join(shots, `clear-done-${w}-${scheme}-${lang}.png`) });
  await narrow("the invoice after it");
  const filed = await c.req("POST", `/v1/engine/invoices/${inv}/pay`, { key, headers: { origin: c.env.origin }, body: {} });
  ok((filed.json.proposal as { status: string } | undefined)?.status === "PENDING_APPROVAL", `${at}: its payment waits for a signature (${filed.status} ${String(filed.json.error ?? "")})`);
  await c.env.engine!(t.id).sync();
  await open(`invoices/${inv}`, "#view h1"); await p.waitForTimeout(500);
  ok((nl ? /Door een persoon aangepast: vervaldatum/ : /Changed by a person: due date/).test(await p.locator("#view").evaluate((e) => e.textContent ?? "")), `${at}: the payment to sign names the field that was changed`);
  // It waits for its signature: no word about correcting it, above the sign card or under the invoice.
  ok(!(await p.$("#fix, .fx-first")), `${at}: nothing about correcting it while it waits for a signature`);
  if (shots) await p.screenshot({ path: join(shots, `sign-${w}-${scheme}-${lang}.png`), fullPage: true });
  const db = ledgers.get(t.id)!;
  db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run((filed.json.proposal as { id: string }).id);
  await open("invoices", "a.row"); await open(`invoices/${inv}`, ".fx-first");
  ok((await p.locator(".fx-first").innerText()).includes(nl ? "Annuleer eerst de betaling" : "Cancel the payment first") && !(await p.$("#fix")), `${at}: signed and not sent, it says what comes first`);
  await see("cancel-first", ".card.paper .totals"); await narrow("the signed invoice");
  db.prepare("UPDATE proposals SET status = 'PENDING_APPROVAL' WHERE proposal_id = ?").run((filed.json.proposal as { id: string }).id);

  // 2. A photo Purser could not read, typed as a credit note.
  const photo = await upload(Buffer.concat([await scanPdf(), Buffer.from(`\n%${++copy}\n`)]));
  await c.env.engine!(t.id).sync();
  await open(`invoices/${photo}`, "#fix");
  const words = nl ? "Purser kon dit niet lezen" : "Purser could not read this";
  ok((await p.locator("#fix").innerText()).includes(words) && (await p.locator("ul.findings").innerText()).includes(words), `${at}: an unreadable photo says so and what to do`);
  await shot("unread-card");
  await p.locator("#fix .btn.primary").click();
  await p.waitForSelector(".fx-form");
  await p.locator("#fx-credit_note").check();
  ok(await p.locator(".fx-credits_invoice_no").isVisible(), `${at}: a credit note asks which invoice it credits`);
  for (const [k, v] of Object.entries({ vendor: "Bergtex Textil GmbH", invoice_no: `CN-${copy}`, credits_invoice_no: `BTX-2026-${n}`, issue_date: "2026-12-01", currency: "EUR", total: nl ? "119,00" : "119.00" })) await p.fill(`#fx-${k}`, v);
  await shot("unread-form"); await narrow("the form of a photo");
  await p.locator(".fx-form button[type=submit]").click();
  await p.waitForSelector(".fx-was");
  await p.waitForTimeout(300);
  const paper = await p.locator(".card.paper").innerText();
  ok(paper.includes(nl ? "-€\u00a0119,00" : "-€119.00") && paper.includes(`BTX-2026-${n}`) && paper.includes(`CN-${copy}`), `${at}: the credit note shows its own number, the invoice it credits and a minus`);
  await shot("credit-done"); await narrow("the credit note");
  await open("invoices", "a.row");
  ok((await p.locator(`a.row[href$="${photo}"] .amt`).innerText()).replace(/\s/g, "").startsWith("-€"), `${at}: the list shows it as a minus`);
  await narrow("the list");
  if (shots) await p.screenshot({ path: join(shots, `list-${w}-${scheme}-${lang}.png`) });
  ok(errors.length === 0, `${at}: no error on the page (${errors.slice(0, 2).join(" | ")})`);
  await ctx.close();
}
await browser.close(); server.close(); c.close();
console.log(failed ? `${failed} failed` : "all ok");
process.exit(failed ? 1 : 0);
