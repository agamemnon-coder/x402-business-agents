// The payment page in Chromium (22 Dec 2026): the one act of the page is in reach (the button above the fold on a laptop,
// a bar above the tabs on a phone), the terms stay readable before it, an invoice held as a possible copy is never offered
// for signing and both invoices stand side by side, a confirmation the server changed is never signed, and a platform
// freeze says so and turns every write off. Laptop and phone, light and dark, no page wider than its screen.
// Run: npx tsx test/browser/payment-page.check.ts [screenshot dir]
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { setFreeze } from "../../cloud/src/platformFreeze.js";
import type { DB } from "../../src/db/open.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { pdfOf } from "../fakes/pdf.js";
import { ORIGIN as TEST_ORIGIN, RP, testCloud } from "../support/cloud.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

let ledger!: DB;
const c = testCloud({ engine: true, onLedger: (_, db) => { ledger = db; } });
c.clock.now = new Date();
const t = await c.tenant("veldhoven-bikes", { pilot: true });
const key = t.session;
await c.env.sql.run("UPDATE tenants SET name='Veldhoven Bikes' WHERE id=?", [t.id]);
await c.req("POST", "/v1/company", { key, body: { language: "en" } });
const bill = (vendor: string, no: string, iban: string) => `${vendor}\nBTW-nummer: NL123456789B01\nFactuur\nFactuurnummer: ${no}\nFactuurdatum: 07-12-2026\nVervaldatum: 08-01-2027\nSubtotaal € 400,00\nBTW 21% € 84,00\nTotaal te betalen € 484,00\nIBAN: ${iban}\nBIC: ABNANL2A\nBetalingskenmerk: ${no}`;
await c.req("POST", "/v1/sandbox/generate", { key, body: { pack: "mixed", n: 14 } });
// This person's approval key, so the page's button signs instead of setting one up.
const phone = new FakeAuthenticator("platform");
const start = await c.req("POST", "/v1/engine/passkey/start", { key });
await c.req("POST", "/v1/engine/passkey/finish", { key, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: TEST_ORIGIN, rpId: RP }) } });
type Item = { id: string; status: string; vendor: string; invoice_no: string; total: string; currency: string; issue_date: string; due_date: string };
const items = async () => (await c.req("GET", "/v1/engine/invoices", { key })).json.items as Item[];
const ready = (await items()).filter((i) => i.status === "ready");
const [waits, twin, two] = ready as [Item, Item, Item];
for (const i of [waits, twin, two]) await c.req("POST", `/v1/engine/invoices/${i.id}/pay`, { key, body: {} });
// Four eyes: this person signed the third one already, and a second person still has to.
ledger.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.four_eyes_eur', '1.00', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(new Date().toISOString());
const both = ((await c.req("GET", "/v1/engine/invoices", { key })).json.items as (Item & { proposal?: { id: string; terms_sha256: string; challenge: string } })[]).find((i) => i.id === two.id)!.proposal!;
const first = await c.req("POST", `/v1/engine/proposals/${both.id}/approve`, { key, body: { terms_sha256: both.terms_sha256, credential: phone.sign({ challenge: both.challenge, origin: TEST_ORIGIN, rpId: RP, counter: 1 }) } });
if (first.json.status !== "cosigned") throw new Error(JSON.stringify(first.json));
ledger.prepare("DELETE FROM settings WHERE key = 'approval.four_eyes_eur'").run();
const nl = (n: number) => n.toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), dmy = (s: string) => s.split("-").reverse().join("-");
const total = Number(twin.total), net = Math.round((total / 1.21) * 100) / 100;
const text = bill("Kustwerk Logistiek B.V.", twin.invoice_no, "NL02 ABNA 0123 4567 89").replace("07-12-2026", dmy(twin.issue_date)).replace("08-01-2027", dmy(twin.due_date)).replace("400,00", nl(net)).replace("84,00", nl(total - net)).replace("Totaal te betalen € 484,00", `Totaal te betalen € ${nl(total)}`);
await c.req("POST", "/v1/engine/documents", { key, body: { filename: "kustwerk.pdf", base64: Buffer.from(await pdfOf(text)).toString("base64") } });
await c.env.engine!(t.id).sync();

const PORT = 8700 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
c.env.origin = ORIGIN; c.env.rpId = "localhost";
const asset = c.env.asset!;
c.env.asset = async (p) => (p === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : asset(p));
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const x of req) chunks.push(x as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch();

async function open(w: number, scheme: "light" | "dark"): Promise<{ p: Page; go(id: string): Promise<void>; errors: string[]; close(): Promise<void> }> {
  const phoneWide = w < 600, ctx = await browser.newContext({ viewport: { width: w, height: phoneWide ? 844 : 900 }, colorScheme: scheme, isMobile: phoneWide, hasTouch: phoneWide, reducedMotion: "reduce", deviceScaleFactor: shots ? 2 : 1 });
  const p = await ctx.newPage(), errors: string[] = [];
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  p.on("pageerror", (e) => errors.push(String(e)));
  await p.addInitScript(() => { (window as unknown as { asked: number }).asked = 0; const real = navigator.credentials.get.bind(navigator.credentials); navigator.credentials.get = async (o) => { (window as unknown as { asked: number }).asked++; return real(o); }; });
  await p.goto(`${ORIGIN}/`);
  await p.evaluate((s) => sessionStorage.setItem("purser.cloud.session", JSON.stringify(s)), { token: key, exp: Date.now() + 9e5, slug: "veldhoven-bikes" });
  return { p, errors, close: () => ctx.close(), go: async (id) => { await p.goto(`${ORIGIN}/#/invoices/${id}`); await p.reload(); await p.waitForSelector("#pay :is(dl.read, .btn)"); await p.waitForTimeout(400); } };
}

for (const w of [1440, 390]) for (const scheme of ["light", "dark"] as const) {
  const at = `${w} ${scheme}`, { p, go, errors, close } = await open(w, scheme);
  const shot = async (n: string) => { if (shots) await p.screenshot({ path: join(shots, `${n}-${w}-${scheme}.png`) }); };
  const narrow = async (n: string) => { const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(over <= 0, `${at}: ${n} is no wider than the screen (${over} px over)`); };

  await go(waits.id);
  const sign = p.locator("#pay .acts .btn.sign");
  ok(await sign.isEnabled(), `${at}: a payment that waits can be signed`);
  ok((await p.getAttribute("#pay .ps-keys", "data-keys")) === "one" && /post-quantum key is not on/.test((await p.textContent("#pay .ps-keys")) ?? ""), `${at}: it says that Face ID signs alone, the post-quantum key being off`);
  const order = await p.evaluate(() => { const terms = document.querySelector("#pay details:has(dl.facts)")!, b = document.querySelector("#pay .acts .btn.sign")!; return !!(terms.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); });
  ok(order && (await p.isVisible("#pay details:has(dl.facts) > summary")), `${at}: the other terms come before the button, in one press`);
  if (w === 1440) {
    const seen = await p.evaluate(() => [...document.querySelectorAll("#pay > dl.facts dd, #pay .acts .btn.sign")].map((e) => e.getBoundingClientRect().bottom));
    ok(seen.length > 2 && Math.max(...seen) <= 760, `${at}: the amount, the payee and the button are in view without scrolling with room for what a join adds above the button (the lowest ends at ${Math.round(Math.max(...seen))} of 900)`);
    ok(!(await p.locator(".signbar").isVisible()), `${at}: no second button on a laptop`);
  } else {
    const bar = p.locator(".signbar"), box = (await bar.boundingBox())!, tabs = (await p.locator(".btabs").boundingBox())!;
    ok(box.y + box.height <= tabs.y + 1 && box.y > 0, `${at}: the bar to sign stands above the tabs`);
    const said = (await bar.textContent()) ?? "", facts = await p.$$eval("#pay > dl.facts dd", (d) => d.map((x) => [...x.childNodes].filter((n) => !["vh", "ev-file"].some((c) => (n as Element).classList?.contains(c))).map((n) => n.textContent).join(""))); // as seen, without the words for a screen reader and the account on file, which is not signed
    ok(said.includes(facts[0]!) && said.includes(facts[1]!), `${at}: with the same amount and payee as the terms (${facts.slice(0, 2).join(", ")})`);
    const lines = await p.$$eval(".sb-t .nb", (l) => l.map((e) => e.getClientRects().length));
    ok(lines.length === 1 && lines[0] === 1, `${at}: the account's ending stands on one line in the bar`);
    await bar.locator(".btn").click(); await p.waitForTimeout(300);
    const card = (await p.locator("#pay").boundingBox())!;
    ok(card.y < 300 && (await p.evaluate(() => (window as unknown as { asked: number }).asked)) === 0, `${at}: a tap on it brings the terms into view (${Math.round(card.y)} px) and asks for no passkey`);
    await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(200);
  }
  const red = await p.evaluate(() => { const probe = document.body.appendChild(document.createElement("i")); probe.style.color = "var(--refused)"; const warn = getComputedStyle(probe).color; probe.remove(); const dot = document.querySelector('#thread [role="tab"][aria-selected="true"], #thread-rows button[aria-expanded="true"]')!; return [dot, ...dot.querySelectorAll("*")].some((e) => getComputedStyle(e).color === warn); });
  ok(!red, `${at}: the step that waits is not red`);
  await narrow("the payment page");
  await shot("waiting");

  await go(two.id);
  ok((await p.getAttribute("#pay-seal", "data-state")) === "cosigned" && /Signed by you\. A second person signs next\./.test((await p.textContent("#pay-seal")) ?? "") && await p.locator("#pay .btn.sign, .signbar").count() === 0, `${at}: signed by this person, waiting for a second one: the seal says so and offers no second signature`);
  const inked = await p.evaluate(() => { // how many coloured pixels each half of the seal has
    const n = [0, 0];
    for (const c of document.querySelectorAll<HTMLCanvasElement>("#pay-seal canvas")) { if (!c.width) continue; const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 4) if (d[i + 3]! > 60 && Math.max(d[i]!, d[i + 1]!, d[i + 2]!) - Math.min(d[i]!, d[i + 1]!, d[i + 2]!) > 90) n[(i / 4) % c.width < c.width / 2 ? 0 : 1]!++; }
    return n; });
  ok(inked[0]! > 200 && inked[1] === 0, `${at}: the half that is signed is drawn, the other half is blank (${inked.join(" and ")} coloured pixels)`);
  ok(/You signed with Face ID\./.test((await p.textContent("#pay-seal")) ?? "") && !/You sign with/.test((await p.textContent("#pay-seal")) ?? ""), `${at}: and says "You signed with Face ID"`);
  await shot("cosigned");

  // The copy: this supplier's invoice waits for a signature, and another supplier's has the same number and total.
  await go(twin.id);
  ok(await p.locator("#pay .acts .btn.sign:enabled, .signbar .btn:enabled").count() === 0, `${at}: held as a possible copy, it is not offered for signing`);
  ok(await p.locator("#same-invoice tbody tr").count() >= 8 && /Kustwerk/.test((await p.textContent("#same-invoice")) ?? ""), `${at}: both invoices stand side by side`);
  const labels = await p.$$eval("#same-invoice .btn", (bs) => bs.map((b) => b.textContent));
  ok(["Reject this copy", "Release: not a copy"].every((x) => labels.includes(x)), `${at}: an owner can reject the copy or release both (${labels.join(", ")})`);
  ok(await p.locator("#open-approve-view").count() === 0, `${at}: a held payment links to no other page to sign it on`);
  ok(!/NL\d\d ?[A-Z]{4}/.test((await p.textContent("#view")) ?? ""), `${at}: never a whole account number`);
  await narrow("the held payment");
  await shot("held");
  if (w === 1440 && scheme === "light") {
    await p.route("**/v1/engine/hold-actions/challenge", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ challenge_id: "h".padEnd(24, "x"), statement_sha256: "0".repeat(64), nonce: Buffer.alloc(32).toString("base64url") }) }));
    await p.click("#same-invoice [data-act=reject]");
    await p.fill("#ho-text", "a copy under another name");
    await p.click("#same-invoice .ho-form .btn.primary");
    await p.waitForSelector("#same-invoice .ho-err > *");
    ok(/Nothing was signed/.test((await p.textContent("#same-invoice .ho-form")) ?? "") && (await p.evaluate(() => (window as unknown as { asked: number }).asked)) === 0, `${at}: a statement that is not the one chosen is never signed: the passkey is not asked`);
    await p.unroute("**/v1/engine/hold-actions/challenge");
  }

  // The invoices: on a phone the list starts on the first screen, with the filters behind one button.
  await p.goto(`${ORIGIN}/#/invoices`); await p.reload(); await p.waitForSelector("a.row[href^='#/invoices/']"); await p.waitForTimeout(300);
  if (w === 390) {
    const top = (await p.locator("a.row[href^='#/invoices/']").first().boundingBox())!.y;
    ok(top < 700 && await p.locator(".ilist-tools input[type=date]:visible").count() === 0, `${at}: the list starts on the first screen (${Math.round(top)} px) with no date field in view`);
    await p.click(".il-more");
    ok(await p.locator(".ilist-tools input[type=date]:visible").count() === 2 && (await p.getAttribute(".il-more", "aria-expanded")) === "true", `${at}: Filter opens them`);
    await p.click(".il-more");
  }
  const box = await p.$eval('.selcb input[type="checkbox"]', (e) => { const s = getComputedStyle(e), card = getComputedStyle(e.closest(".card")!); return { look: s.appearance, same: s.backgroundColor === card.backgroundColor || s.backgroundColor === "rgba(0, 0, 0, 0)" }; }).catch(() => null);
  ok(!box || (box.look === "none" && box.same), `${at}: the list's checkboxes are drawn in the page's own colours (${JSON.stringify(box)})`);
  await narrow("the invoices");
  await shot("invoices");

  await setFreeze(c.env.sql, { on: true, by: "ops", reason: "a drill nobody outside reads", now: new Date() });
  await go(waits.id);
  await p.waitForSelector("#frzbar:not([hidden])");
  ok(await p.locator("#view :is(.btn.sign, .btn.primary):not(.r):enabled").count() === 0 && !/drill|ops/.test((await p.textContent("#frzbar")) ?? ""), `${at}: during a freeze nothing that writes can be pressed, and the line says since when, never why`);
  await shot("frozen");
  await setFreeze(c.env.sql, { on: false, by: "ops", reason: "over", now: new Date() });
  await go(waits.id);
  ok(!(await p.isVisible("#frzbar")) && await p.locator("#pay .acts .btn.sign").isEnabled(), `${at}: once lifted, the page works again`);
  ok(errors.length === 0, `${at}: no page errors${errors.length ? ` (${errors.slice(0, 3).join(" | ")})` : ""}`);
  await close();
}
await browser.close(); server.close(); c.close();
console.log(failed ? `\npayment page check: ${failed} problem(s)` : "\npayment page check: all passed");
process.exit(failed ? 1 : 0);
