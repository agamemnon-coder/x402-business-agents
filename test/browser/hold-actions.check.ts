// The three acts of an owner that end a hold, in Chromium with a real passkey ceremony (a virtual authenticator that holds
// the owner's sign-in passkey): the words and the exact list of invoices set free come first, the passkey opens on its
// own tap, a cancelled prompt and a change of mind send nothing, a freeze is said and changes nothing, and then the act
// goes through: "Reject this copy", "Release: not a copy" and, on the payee's page, "Ask the bank again". Laptop and
// phone, light and dark, no page wider than its screen. The refusals one by one: test/cloud-hold-actions-page.test.ts.
// Run: npx tsx test/browser/hold-actions.check.ts [screenshot dir]
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { setFreeze } from "../../cloud/src/platformFreeze.js";
import { pdfOf } from "../fakes/pdf.js";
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
await c.req("POST", "/v1/sandbox/generate", { key, body: { pack: "mixed", n: 14 } });
const bill = (vendor: string, no: string, iban: string) => `${vendor}\nBTW-nummer: NL123456789B01\nFactuur\nFactuurnummer: ${no}\nFactuurdatum: 07-12-2026\nVervaldatum: 08-01-2027\nSubtotaal € 400,00\nBTW 21% € 84,00\nTotaal te betalen € 484,00\nIBAN: ${iban}\nBIC: ABNANL2A\nBetalingskenmerk: ${no}`;
const upload = async (text: string) => { const r = await c.req("POST", "/v1/engine/documents", { key, headers: { origin: c.env.origin }, body: { filename: "bill.pdf", base64: Buffer.from(await pdfOf(text)).toString("base64") } }); if (!r.json.invoice) throw new Error(`upload: ${r.status} ${JSON.stringify(r.json)}`); return (r.json.invoice as { id: string }).id; };
const status = async (id: string) => ((await c.req("GET", "/v1/engine/invoices", { key })).json.items as { id: string; status: string; same_invoice?: object }[]).find((i) => i.id === id)!;
let n = 7100;
const pair = async () => { const no = `ZV-${++n}`; const x = await upload(bill("Zeeland Verpakkingen B.V.", no, "NL91 ABNA 0417 1643 00")), y = await upload(bill("Kustwerk Logistiek B.V.", no, "NL02 ABNA 0123 4567 89")); await c.env.engine!(t.id).sync(); return [x, y] as const; };

const PORT = 8800 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
c.env.origin = ORIGIN; c.env.rpId = "localhost";
const asset = c.env.asset!;
c.env.asset = async (p) => (p === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : asset(p));
const acts: string[] = [];
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const x of req) chunks.push(x as Buffer);
  if (req.method === "POST" && /rejection|release-copy|ask-bank/.test(req.url!)) acts.push(req.url!);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch();
let signs = 1000;

for (const w of [1440, 390]) for (const scheme of ["light", "dark"] as const) {
  const at = `${w} ${scheme}`, small = w < 600;
  const ctx = await browser.newContext({ viewport: { width: w, height: small ? 844 : 900 }, colorScheme: scheme, isMobile: small, hasTouch: small, reducedMotion: "reduce", deviceScaleFactor: shots ? 2 : 1 });
  const p = await ctx.newPage(), errors: string[] = [], F = "#same-invoice .ho-form";
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  p.on("pageerror", (e) => errors.push(String(e)));
  await p.addInitScript(() => { const x = window as unknown as { asked: number }; x.asked = 0; const real = navigator.credentials.get.bind(navigator.credentials); navigator.credentials.get = async (o) => { x.asked++; return real(o); }; });
  const cdp = await ctx.newCDPSession(p);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  c.clock.now = new Date(c.clock.now.getTime() + 6 * 60_000); // the last window's unanswered confirmations have run out
  signs += 1000; // each window's authenticator counts on from the last one's
  await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: { credentialId: Buffer.from(t.ownerPasskey.credential_id, "base64url").toString("base64"), isResidentCredential: true, rpId: "localhost", userHandle: Buffer.from(t.owner).toString("base64"), privateKey: t.ownerPasskey.pk.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"), signCount: signs } });
  const verified = (on: boolean) => cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: on });
  const asked = () => p.evaluate(() => (window as unknown as { asked: number }).asked);
  const shot = async (name: string, sel?: string) => { if (sel) await p.locator(sel).evaluate((e) => e.scrollIntoView({ block: "center" })); if (shots) await p.screenshot({ path: join(shots, `${name}-${w}-${scheme}.png`) }); };
  const narrow = async (what: string) => { const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(over <= 0, `${at}: ${what} is no wider than the screen (${over} px over)`); };
  const open = async (hash: string, sel: string) => { await p.goto(`${ORIGIN}/#/${hash}`); await p.reload(); await p.waitForSelector(sel); await p.waitForTimeout(300); };
  await p.goto(`${ORIGIN}/`);
  await p.evaluate((s) => sessionStorage.setItem("purser.cloud.session", JSON.stringify(s)), { token: key, exp: Date.now() + 9e5, slug: "veldhoven-bikes" });

  const [real, copy] = await pair();
  acts.length = 0;
  await open(`invoices/${copy}`, "#same-invoice");
  await shot("hold");
  const reject = p.locator(`#same-invoice [data-act=reject][data-id="${copy}"]`);
  await reject.click();
  await p.fill("#ho-text", "a copy under another name");
  await p.click(`${F} .btn.primary`);
  await p.waitForSelector(`${F}[data-step="2"]`);
  const says = (await p.textContent(`${F} .ho-says`)) ?? "", list = await p.$$eval(`${F} .ho-frees li`, (l) => l.map((x) => (x as HTMLElement).dataset.id));
  ok(says.includes(`Rejecting ${copy} lets ${real} be paid`) && list.join() === real && (await asked()) === 0 && !acts.length, `${at}: the engine's words and the invoice it sets free come first, with no prompt (${says})`);
  await narrow("the confirmation");
  await shot("reject-confirm", F);

  await verified(false);
  await p.click(`${F} .btn.sign`);
  await p.waitForSelector(`${F} .ho-err > *`);
  ok((await asked()) === 1 && !acts.length && (await status(copy)).status !== "rejected", `${at}: a prompt that was not confirmed sends nothing (${await p.textContent(`${F} .ho-err`)})`);
  await verified(true);
  await p.click(`${F} .acts .btn:not(.sign)`);
  ok((await p.getAttribute(F, "data-step")) === "1" && (await p.inputValue("#ho-text")) === "a copy under another name" && !acts.length, `${at}: back to the reason, with nothing sent`);

  await p.click(`${F} .btn.primary`); await p.waitForSelector(`${F}[data-step="2"]`);
  await setFreeze(c.env.sql, { on: true, by: "ops", reason: "a drill nobody outside reads", now: new Date() });
  await p.click(`${F} .btn.sign`);
  await p.waitForSelector(`${F}[data-step="1"] .ho-err > *`);
  const froze = (await p.textContent(`${F} .ho-err`)) ?? "";
  ok(/frozen|stopped|paused/i.test(froze) && !/drill|did not arrive|not known/.test(froze) && (await status(copy)).status !== "rejected", `${at}: a freeze is said as itself and nothing changed (${froze})`);
  await shot("reject-frozen", F);
  await setFreeze(c.env.sql, { on: false, by: "ops", reason: "over", now: new Date() });

  await open(`invoices/${copy}`, "#same-invoice");
  acts.length = 0;
  await reject.click(); await p.fill("#ho-text", "a copy under another name"); await p.click(`${F} .btn.primary`); await p.waitForSelector(`${F}[data-step="2"]`);
  await p.click(`${F} .btn.sign`);
  await p.waitForSelector("#ho-said:not([hidden])");
  ok(acts.length === 1 && (await status(copy)).status === "rejected" && !(await status(real)).same_invoice, `${at}: rejected with one passkey and one request, and the other one is free (${await p.textContent("#ho-said")})`);
  await p.waitForTimeout(300);
  const seen = (await p.locator("#ho-said").boundingBox())!;
  ok(seen.y > 0 && seen.y + seen.height < (small ? 780 : 900), `${at}: what was done is in view (${Math.round(seen.y)} px)`);
  await narrow("the rejected invoice");
  await shot("rejected");

  const [one, two] = await pair();
  await open(`invoices/${one}`, "#same-invoice"); acts.length = 0;
  await p.click("#same-invoice [data-act=release]"); await p.fill("#ho-text", "called both suppliers on our own numbers"); await p.click(`${F} .btn.primary`); await p.waitForSelector(`${F}[data-step="2"]`);
  ok(((await p.textContent(`${F} .ho-says`)) ?? "").includes(two), `${at}: a release names both invoices before the passkey`);
  ok((await p.$$eval(`${F} .ho-frees li`, (l) => l.map((x) => (x as HTMLElement).dataset.id))).sort().join() === [one, two].sort().join(), `${at}: and lists the two the page signs for, with supplier and total`);
  await shot("release-confirm", F);
  await p.click(`${F} .btn.sign`); await p.waitForSelector("#ho-said:not([hidden])");
  ok(acts.length === 1 && !(await status(one)).same_invoice && !(await status(two)).same_invoice, `${at}: released with one passkey (${await p.textContent("#ho-said")})`);

  // Three with one number, two of them recorded as real: from the page of one of those, rejecting the copy would set the
  // other free unseen. The page says so and leads to the copy's own page, where both stand.
  const [first, dup] = await pair(), third = await upload(bill("Duinzicht Handel B.V.", `ZV-${n}`, "NL75 RABO 0123 4567 89"));
  await c.env.engine!(t.id).sync();
  await open(`invoices/${third}`, "#same-invoice");
  await p.click(`#same-invoice [data-act=release][data-id="${first}"]`); await p.fill("#ho-text", "called both suppliers on our own numbers"); await p.click(`${F} .btn.primary`); await p.click(`${F}[data-step="2"] .btn.sign`);
  await p.waitForSelector("#ho-said:not([hidden])");
  await open(`invoices/${first}`, "#same-invoice"); acts.length = 0;
  const before = await asked();
  await p.click(`#same-invoice [data-act=reject][data-id="${dup}"]`); await p.fill("#ho-text", "a copy under another name"); await p.click(`${F} .btn.primary`); await p.waitForSelector(`${F} .ho-err a`);
  const why = (await p.textContent(`${F} .ho-err`)) ?? "";
  ok(why.includes(third) && !/reload/i.test(why) && (await asked()) === before && !acts.length, `${at}: an invoice this page does not show stops the rejection (${why})`);
  await narrow("the way to the other invoice"); await shot("reject-elsewhere", F);
  await p.click(`${F} .ho-err a`);
  await p.waitForFunction((id) => location.hash === `#/invoices/${id}` && document.querySelectorAll("#same-invoice .ho-t").length === 2, dup, { timeout: 15_000 }).catch(() => undefined);
  ok((await p.$$eval("#same-invoice .ho-t a[href^='#/invoices/']", (l) => l.map((x) => (x as HTMLAnchorElement).hash.split("/").pop()))).sort().join() === [first, third].sort().join(), `${at}: its link leads to the copy's own page, which shows both`);

  await open("suppliers", "a[href^='#/suppliers/']");
  await narrow("the suppliers");
  const link = p.locator("a[href^='#/suppliers/']").first(), id = decodeURIComponent((await link.getAttribute("href"))!.split("/").pop()!);
  await link.click(); await p.waitForSelector("#payee-bank");
  const iban = (await c.env.engine!(t.id).payees()).items.find((x) => x.beneficiary_id === id)!;
  ok(((await p.textContent("#view")) ?? "").includes(iban.iban_last4) && !/[A-Z]{2}\d\d ?[A-Z0-9]{4} ?\d{4}/.test((await p.textContent("#view")) ?? ""), `${at}: the payee's page shows the account's last four digits only`);
  ok((await p.textContent("#crumbs b")) !== id, `${at}: the path at the top names the payee, not its id (${await p.textContent("#crumbs b")})`);
  await shot("payee");
  acts.length = 0;
  await p.click("#payee-bank [data-act=ask_bank]"); await p.fill("#ho-text", "NL02 ABNA 0123 4567 89"); await p.click("#payee-bank .ho-form .btn.primary"); await p.waitForSelector('#payee-bank .ho-form[data-step="2"]');
  await shot("ask-bank-confirm", "#payee-bank .ho-form");
  await p.click("#payee-bank .ho-form .btn.sign");
  await p.waitForSelector("#payee-bank .ho-form[data-step='1'] .ho-err > *");
  ok(acts.length === 1, `${at}: the bank question is refused in the engine's own words, never answered by the page (${await p.textContent("#payee-bank .ho-err")})`);
  await narrow("the payee's page");
  ok(errors.length === 0, `${at}: no page errors${errors.length ? ` (${errors.slice(0, 3).join(" | ")})` : ""}`);
  await ctx.close();
}
await browser.close(); server.close(); c.close();
console.log(failed ? `\nhold actions check: ${failed} problem(s)` : "\nhold actions check: all passed");
process.exit(failed ? 1 : 0);
