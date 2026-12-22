// A person corrects what was read, on the page (22 Dec 2026, the pilot walk, items 3 and 17): an invoice with a wrong due
// date, a photo Purser could not read, and a credit note. In Chromium against the real routes: the form opens, a value
// that is none is said with what was typed still there, only what was changed is sent, and the page then shows what was
// read beside it. Phone first, laptop too, light and dark, English and Dutch; no page wider than its screen.
// Run: npx tsx test/browser/correct-reading.check.ts [screenshot dir]
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { EN } from "../fakes/apInvoices.js";
import { pdfOf, scanPdf } from "../fakes/pdf.js";
import { testCloud } from "../support/cloud.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const c = testCloud({ engine: true });
c.clock.now = new Date();
const t = await c.tenant("veldhoven-bikes", { pilot: true }), key = t.session;
await c.env.sql.run("UPDATE tenants SET name='Veldhoven Bikes' WHERE id=?", [t.id]);
await c.req("POST", "/v1/company", { key, body: { language: "en" } });
const upload = async (bytes: Uint8Array | Buffer) => { const r = await c.req("POST", "/v1/engine/documents", { key, headers: { origin: c.env.origin }, body: { filename: "bill.pdf", base64: Buffer.from(bytes).toString("base64") } }); if (!r.json.invoice) throw new Error(JSON.stringify(r.json)); return (r.json.invoice as { id: string }).id; };
let n = 100;
const bill = () => EN.replaceAll("BTX-2026-21", `BTX-2026-${++n}`).replace("1,850.00", `${n + 1000}.00`).replace("1,554.62", `${n + 1000 - 295}.62`).replace("295.38", "294.38");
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
let copy = 0;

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
  await p.goto(`${ORIGIN}/`);
  await p.evaluate(([s, l]) => { sessionStorage.setItem("purser.cloud.session", s!); localStorage.setItem("purser.cloud.language", l!); }, [JSON.stringify({ token: key, exp: Date.now() + 9e5, slug: "veldhoven-bikes" }), lang]);

  // 1. A wrong due date.
  const inv = await upload(await pdfOf(bill()));
  await c.env.engine!(t.id).sync();
  await open(`invoices/${inv}`, "#fix");
  ok((await p.locator("#fix h2").innerText()) === (nl ? "Is er iets verkeerd gelezen?" : "Is something read wrong?"), `${at}: the card asks whether something is read wrong`);
  await shot("fix-card"); await narrow("the invoice");
  await p.locator("#fix .btn").first().click();
  await p.waitForSelector(".fx-form");
  ok(await p.locator("#fx-iban").inputValue() === "", `${at}: the account is never filled in`);
  ok(await p.locator(".fx-credits_invoice_no").isHidden(), `${at}: an invoice asks for no credited invoice`);
  await shot("fix-form"); await narrow("the form");
  if (small) ok((await small44()).length === 0, `${at}: every control can be tapped (${(await small44()).join(", ")})`);
  sent.length = 0;
  await p.locator(".fx-form button[type=submit]").click();
  await p.waitForTimeout(200);
  ok(sent.length === 0 && (await p.locator(".fx-msg").innerText()).length > 0, `${at}: nothing changed is said, and nothing is sent`);
  await p.fill("#fx-total", "1.234");
  await p.locator(".fx-form button[type=submit]").click();
  await p.waitForSelector(".fx-msg .note-bad");
  ok(await p.locator("#fx-total").inputValue() === "1.234" && await p.locator("#fx-total").isEnabled(), `${at}: a total that can be read two ways is refused, with what was typed still there`);
  await shot("fix-refused");
  await p.fill("#fx-total", nl ? "1101,00" : "1101.00");
  const total = await p.evaluate(() => document.querySelector<HTMLInputElement>("#fx-total")!.value);
  await p.fill("#fx-due_date", "2026-12-31");
  sent.length = 0;
  await p.locator(".fx-form button[type=submit]").click();
  await p.waitForSelector(".fx-was");
  ok(JSON.stringify(Object.keys(sent[0] ?? {}).sort()) === JSON.stringify(["due_date", "total"].filter((k) => k !== "total" || sent[0]!.total === total).sort()), `${at}: only what was changed is sent (${JSON.stringify(sent[0])})`);
  const card = await p.locator("#fix").innerText();
  ok(/31 (Dec|dec) 2026/.test(card) && /16 (Nov|nov) 2026/.test(card), `${at}: what was read stands beside what it is now`);
  ok((nl ? /opnieuw gecontroleerd/ : /checked again/i).test(card), `${at}: it says that it was checked again and is held`);
  ok(!/needs a person: needs a person/i.test(await p.locator("#view").innerText()), `${at}: nothing says twice that it needs a person`);
  await shot("fix-done"); await narrow("the corrected invoice");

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
