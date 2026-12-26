// The company's own accounts and codes and "Change booking", in Chromium: the page with a bill that needs a code, a list
// brought as a CSV, a code linked and saved, a lunch booked with VAT that may not be claimed back, the old booking still
// readable, and a viewer who sees no button. Laptop and phone, light and dark, English and Dutch, no page wider than its
// screen, no error. The refusals one by one: test/cloud-book-codes.test.ts, test/change-booking.test.ts.
// Run: npx tsx test/browser/book-codes.check.ts [screenshot dir] [one window, as 390-dark-nl]
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { pdfOf } from "../fakes/pdf.js";
import { addPerson, testCloud } from "../support/cloud.js";

const shots = process.argv[2] ?? "", only = process.argv[3] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const c = testCloud({ engine: true });
c.clock.now = new Date();
const PORT = 8900 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
const day = (d: number) => { const x = new Date(c.clock.now.getTime() + d * 86_400_000).toISOString().slice(0, 10).split("-"); return `${x[2]}-${x[1]}-${x[0]}`; };
const bill = (no: string, net: string, rate: string, vat: string, total: string) => `Zeeland Verpakkingen B.V.\nBTW-nummer: NL123456789B01\nFactuur\nFactuurnummer: ${no}\nFactuurdatum: ${day(-2)}\nVervaldatum: ${day(28)}\nSubtotaal € ${net}\nBTW ${rate} € ${vat}\nTotaal te betalen € ${total}\nIBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX`;
const FIRST = bill("BT-1", "100,00", "21%", "21,00", "121,00").replace("Zeeland Verpakkingen B.V.", "Bergtex Textil GmbH");
const MIXED = bill("BT-2", "100,00", "", "13,80", "113,80").replace("Zeeland Verpakkingen B.V.", "Bergtex Textil GmbH");
/** A supplier with a French VAT id at 20%, and a hotel bill: 9% and a tourist tax without VAT. */
const FRENCH = bill("FR-1", "200,00", "20%", "40,00", "240,00").replace("Zeeland Verpakkingen B.V.", "Bergtex Textil GmbH").replace("NL123456789B01", "FR40303265045");
const HOTEL = bill("HO-1", "110,00", "", "9,00", "119,00").replace("Zeeland Verpakkingen B.V.", "Bergtex Textil GmbH").replace(/BTW-nummer.*\n/, "");
const asset = c.env.asset!;
c.env.asset = async (p) => (p === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : asset(p));

/** A company of its own for each window: four bills in the books, three of them with VAT that needs a person. */
let n = 0;
async function company(lang: "en" | "nl") {
  const slug = `books-${++n}`, t = await c.tenant(slug), key = t.session;
  await c.req("POST", "/v1/company", { key, body: { language: lang } });
  const ids: string[] = [];
  for (const text of [FIRST, MIXED, FRENCH, HOTEL]) {
    const r = await c.req("POST", "/v1/engine/documents", { key, body: { filename: "bill.pdf", mime: "application/pdf", base64: Buffer.from(await pdfOf(text)).toString("base64") } });
    if (!r.json.invoice) throw new Error(JSON.stringify(r.json));
    ids.push((r.json.invoice as { id: string }).id);
  }
  await c.env.engine!(t.id).sync();
  const viewer = await addPerson(c, slug, key, "viewer", "Vera Viewer");
  return { id: t.id, slug, key, ids, viewer: viewer.session };
}
const all = [];
for (const w of [1440, 390]) for (const scheme of ["light", "dark"] as const) for (const lang of ["en", "nl"] as const) if (!only || only === `${w}-${scheme}-${lang}`) all.push({ w, scheme, lang, co: await company(lang) });

c.env.origin = ORIGIN; c.env.rpId = "localhost";
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const x of req) chunks.push(x as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch();

for (const { w, scheme, lang, co } of all) {
  const at = `${w} ${scheme} ${lang}`, small = w < 600, nl = lang === "nl";
  const ctx = await browser.newContext({ viewport: { width: w, height: small ? 844 : 900 }, colorScheme: scheme, isMobile: small, hasTouch: small, reducedMotion: "reduce", locale: nl ? "nl-NL" : "en-GB" });
  // The page is English until a person chooses Dutch in it: the choice is kept in this browser.
  await ctx.addInitScript((l) => { try { localStorage.setItem("purser.cloud.language", l); } catch { /* the page still renders */ } }, lang);
  const p = await ctx.newPage(), errors: string[] = [];
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  p.on("pageerror", (e) => errors.push(String(e)));
  const shot = async (name: string, sel?: string) => { if (sel) await p.locator(sel).first().evaluate((e) => e.scrollIntoView({ block: "center" })); else await p.evaluate(() => scrollTo(0, 0)); if (shots) await p.screenshot({ path: join(shots, `${name}-${w}-${scheme}-${lang}.png`), fullPage: !sel }); };
  const narrow = async (what: string) => { const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(over <= 0, `${at}: ${what} is no wider than the screen (${over} px over)`); };
  const open = async (hash: string, sel: string) => { await p.goto(`${ORIGIN}/#/${hash}`); await p.reload(); await p.waitForSelector(sel); await p.waitForTimeout(250); };
  const as = (token: string) => p.evaluate((s) => sessionStorage.setItem("purser.cloud.session", JSON.stringify(s)), { token, exp: Date.now() + 9e5, slug: co.slug });
  await p.goto(`${ORIGIN}/`);
  await as(co.key);
  const [first, mixed, french, hotel] = co.ids as [string, string, string, string];

  await open("books/codes", ".bk-needs");
  ok((await p.textContent(".bk-needs"))!.includes(nl ? "een regel heeft geen btw-code" : "a line has no VAT code") && (await p.locator(`.bk-row[href="#/invoices/${mixed}"]`).count()) === 1, `${at}: the bill with two rates needs a code, and links to the bill`);
  await narrow("the page");
  await shot("codes-empty");
  await p.setInputFiles(".bk input[type=file]", { name: "accounts.csv", mimeType: "text/csv", buffer: Buffer.from("Nummer;Omschrijving\n4500;Kantoor en software\n4600;Eten en drinken\n4999;<b>Overig</b>\n") });
  await p.locator(".bk > section").last().locator("button").click();
  await p.waitForSelector(".bk [role=status] > *");
  ok((await p.textContent(".bk"))!.includes(nl ? "3 toegevoegd" : "3 added"), `${at}: the list came in`);
  await p.fill('.bk-pair input[aria-label*="(6200)"]', "4500");
  ok((await p.locator('.bk-pair:has(input[aria-label*="(6200)"]) .bk-their .vx-sub').textContent()) === "Kantoor en software", `${at}: a code says its name beside it`);
  await p.click(".bk-kind .btn.primary");
  await p.waitForFunction((s) => document.querySelector(".bk [role=status]")?.textContent?.includes(s), nl ? "1 gekoppeld" : "1 linked");
  await narrow("the page with a list");
  await shot("codes-list");

  await open(`invoices/${first}`, ".bk-card");
  ok((await p.textContent(".bk-card"))!.includes("4500 Kantoor en software"), `${at}: the bill shows the company's own account`);
  await p.locator(".bk-card .btn").first().click();
  await p.waitForSelector(".bk-edit");
  const vat = await p.$$eval(".bk-edit select:nth-of-type(1)", (x) => x.map((s) => [...(s as HTMLSelectElement).options].map((o) => o.value)));
  ok(vat[1]!.includes("P21N") && !vat[1]!.some((v) => v.startsWith("P9")), `${at}: only VAT the bill charges is offered (${vat[1]!.join(" ")})`);
  await p.waitForTimeout(600);
  await shot("change-form", ".bk-card");
  await narrow("the form");
  await p.locator(".bk-edit select").nth(0).selectOption("o:4600");
  await p.locator(".bk-edit select").nth(1).selectOption("P21N");
  await p.locator(".bk-card .btn.primary").click();
  ok(await p.getAttribute('.bk-card input.field', "aria-invalid") === "true", `${at}: no reason, no change`);
  await p.fill(".bk-card input.field", "<i>Lunch</i> with a customer");
  await p.locator(".bk-card .btn.primary").click();
  await p.waitForSelector(".bk-was");
  await p.click(".bk-was summary");
  const card = (await p.textContent(".bk-card"))!;
  ok(card.includes("4600 Eten en drinken") && card.includes(nl ? "niet aftrekbaar" : "may not be claimed back") && card.includes("<i>Lunch</i> with a customer") && card.includes("4500 Kantoor en software"), `${at}: booked anew, and the old booking is still there, its reason as text`);
  await narrow("the changed bill");
  await shot("changed", ".bk-card");

  await open(`invoices/${mixed}`, ".bk-card");
  await p.locator(".bk-card .btn").first().click();
  await p.locator(".bk-edit select").nth(1).selectOption("P9+P21");
  await p.fill(".bk-card input.field", "Both rates");
  await p.locator(".bk-card .btn.primary").click();
  await p.waitForSelector(".bk-was");
  ok((await p.locator(".bk-card > .bk-line").count()) === 2, `${at}: 9% and 21% are two lines`);

  const form = async (id: string) => { await open(`invoices/${id}`, ".bk-card"); await p.locator(".bk-card .btn").first().click(); await p.waitForSelector(".bk-edit"); };
  const choices = () => p.locator(".bk-edit select").nth(1).evaluate((x) => [...(x as HTMLSelectElement).options].map((o) => o.value));
  await form(mixed);
  await p.locator(".bk-card .btn", { hasText: nl ? "Opnieuw beginnen" : "Start again" }).click();
  ok((await p.locator(".bk-edit").count()) === 1 && (await choices()).includes("P21+P0"), `${at}: a split is undone from the bill's own line`);

  await form(french);
  ok(JSON.stringify(await choices()) === JSON.stringify(["", "PF"]), `${at}: French VAT is offered as VAT of another country and never as Dutch (${(await choices()).join(" ")})`);
  ok((await p.textContent(".bk-edit"))!.includes(nl ? "boek de factuur dan met de hand" : "book it by hand"), `${at}: and the form says where the bill goes when it does charge Dutch VAT`);
  await shot("foreign-vat", ".bk-card");

  await form(hotel);
  await p.locator(".bk-edit select").nth(1).selectOption("P9+P0");
  ok((await p.textContent(".bk-edit"))!.includes(nl ? "geen btw-nummer gelezen" : "No VAT id was read") && /100[.,]00.*10[.,]00/.test((await p.textContent(".bk-edit"))!), `${at}: both amounts are said, and which country's VAT it is is asked`);
  await p.fill(".bk-card input.field", "Tourist tax");
  await p.locator(".bk-card .btn.primary").click();
  ok(await p.getAttribute(".bk-ask input", "aria-invalid") === "true" && (await p.locator(".bk-was").count()) === 0, `${at}: not saved before the person says it is Dutch VAT`);
  await shot("dutch-vat", ".bk-card");
  await narrow("the question");
  await p.check(".bk-ask input");
  await p.locator(".bk-card .btn.primary").click();
  await p.waitForSelector(".bk-was");
  ok((await p.locator(".bk-card > .bk-line").count()) === 2, `${at}: 9% and the part without VAT are two lines`);

  await c.env.engine!(co.id).sync();
  await open("books", ".bk-left a");
  await shot("books", ".bk-left");
  await narrow("Books");
  await as(co.viewer);
  await open(`invoices/${first}`, ".bk-card");
  ok((await p.locator(".bk-card .btn").count()) === 0, `${at}: a viewer sees the booking and no button`);
  await open("books/codes", ".bk-needs");
  ok((await p.locator(".bk input, .bk .btn.primary").count()) === 0, `${at}: and changes no code`);
  ok(errors.length === 0, `${at}: no error in the page (${errors.slice(0, 2).join(" | ")})`);
  await ctx.close();
}
await browser.close();
server.close();
c.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
