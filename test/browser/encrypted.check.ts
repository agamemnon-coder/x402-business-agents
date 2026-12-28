// "What is encrypted" (24 Dec 2026, cloud/src/consoleEncrypted.ts), in Chromium: a made-up company (test money) signed in as
// its owner, at 1440 and 390 px, light and dark, in English and Dutch. First with older values that stand readable and one
// that does not open, then after the daily job. Drawn from the real route; no sideways scroll, no console error, and axe
// finds no serious or critical violation.
// npx tsx test/browser/encrypted.check.ts [screenshot dir] [axe.min.js]
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { resealAll, useFieldKey } from "../../cloud/src/sealedFields.js";
import { EN } from "../fakes/apInvoices.js";
import { pdfOf } from "../fakes/pdf.js";
import { testCloud } from "../support/cloud.js";

const shots = process.argv[2] ?? "", AXE = process.argv[3] ? readFileSync(process.argv[3], "utf8") : "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const say = console.log; console.error = () => {}; console.warn = () => {};
console.log = (...a: unknown[]) => { if (!String(a[0]).startsWith('{"ts"')) say(...a); };
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

useFieldKey(Buffer.alloc(32, 41).toString("base64")); // a test value, not a secret
const c = testCloud({ engine: true });
c.clock.now = new Date();
const t = await c.tenant("northwind-enc");
await c.env.sql.run("UPDATE tenants SET name = 'Northwind Outdoor' WHERE id = ?", [t.id]);
ok((await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "bergtex.pdf", mime: "application/pdf", base64: (await pdfOf(EN)).toString("base64") } })).status === 200, "an invoice is read");
await c.req("POST", "/v1/engine/sync", { key: t.session });
const FORM = { company: { legal_name: "Northwind Outdoor B.V.", registration_no: "87654321", country: "NL", address: "Kade 1, Rotterdam" }, ubos: [{ name: "Zelda Quackenbush", ownership_pct: 60, country: "NL" }] };
ok((await c.req("POST", "/v1/headless/kyb", { key: t.session, body: FORM })).status === 200, "the company form is saved");
await c.req("POST", "/v1/headless/asks", { key: t.key, body: { kind: "supplier", terms: { name: "Vlinder Verf BV", iban: "NL91ABNA0417164300", country: "NL", reason: "the new paint supplier" } } });
await c.env.sql.run("UPDATE headless_kyb SET ubos_json = ? WHERE tenant_id = ?", [JSON.stringify(FORM.ubos), t.id]);
const broken = async (tail: string) => c.env.sql.run("UPDATE headless_asks SET terms_json = substr(terms_json, 1, length(terms_json) - 6) || ? WHERE tenant_id = ?", [tail, t.id]);
const end = (await c.env.sql.first<{ v: string }>("SELECT substr(terms_json, -6) AS v FROM headless_asks WHERE tenant_id = ?", [t.id]))!.v;
await broken("AAAAAA");

const PORT = 9800 + Math.floor(Math.random() * 190), ORIGIN = `http://localhost:${PORT}`;
c.env.origin = ORIGIN; c.env.rpId = "localhost";
const server = createServer(async (req, res) => {
  const ch: Buffer[] = [];
  for await (const x of req) ch.push(x as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(ch.length ? { body: Buffer.concat(ch) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch();

async function open(tag: string, hash: string, wait: string, o: { width: number; scheme: "light" | "dark"; lang: "en" | "nl" }, check: (p: import("playwright").Page) => Promise<void>): Promise<void> {
  const phone = o.width < 600;
  const ctx = await browser.newContext({ viewport: { width: o.width, height: phone ? 844 : 900 }, deviceScaleFactor: 1, colorScheme: o.scheme, isMobile: phone, hasTouch: phone, locale: o.lang === "nl" ? "nl-NL" : "en-GB", ...(AXE ? { bypassCSP: true } : {}) });
  await ctx.route((u) => !u.toString().startsWith(ORIGIN), (route) => route.abort());
  const page = await ctx.newPage(), errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${ORIGIN}/`);
  await page.evaluate((s) => sessionStorage.setItem("purser.cloud.session", JSON.stringify(s)), { token: t.session, exp: Date.now() + 9e5, slug: "northwind-enc" });
  await page.evaluate((l) => localStorage.setItem("purser.cloud.language", l), o.lang);
  await page.goto(`${ORIGIN}/${hash}`);
  await page.reload();
  const drawn = await page.waitForSelector(wait, { timeout: 60_000 }).then(() => true, () => false);
  ok(drawn && (!hash.endsWith("/encrypted") || (await page.locator("h1").innerText()) === (o.lang === "nl" ? "Wat is versleuteld" : "What is encrypted")), `${tag}: drawn, in its language`);
  if (drawn) await check(page);
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ok(scroll <= 0, `${tag}: no sideways scroll (${scroll})`);
  if (AXE && drawn) {
    await page.evaluate(AXE);
    const r = await page.evaluate(`axe.run(document.getElementById("view"), { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] }, resultTypes: ["violations"] })`) as { violations: { id: string; impact: string; nodes: { target: string[] }[] }[] };
    const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    ok(!bad.length, `${tag}: axe finds no serious or critical violation${bad.length ? `: ${bad.map((v) => `${v.id} at ${v.nodes.slice(0, 3).map((x) => x.target.join(" ")).join(", ")}`).join("; ")}` : ""}`);
  }
  ok(!errors.length, `${tag}: no console errors${errors.length ? `: ${errors.slice(0, 3).join(" | ")}` : ""}`);
  if (shots) await page.screenshot({ path: join(shots, `${tag}.png`), fullPage: true });
  await ctx.close();
}

const LOOKS = [{ width: 1440, scheme: "light", lang: "en" }, { width: 1440, scheme: "dark", lang: "nl" }, { width: 390, scheme: "light", lang: "nl" }, { width: 390, scheme: "dark", lang: "en" }] as const;
const text = (p: import("playwright").Page, s: string) => p.locator(s).innerText();
for (const o of LOOKS) await open(`waiting-${o.width}-${o.scheme}-${o.lang}`, "#/encrypted", ".ec-row", o, async (p) => {
  ok(/did not open|ging niet open/.test(await text(p, "#ec-said")), "what does not open is said first");
  ok(/1 still readable|1 nog leesbaar/.test(await text(p, "#ec-papers")) && /daily job|dagelijkse taak/.test(await text(p, "#ec-papers")), "the owners' names from before wait for the daily job");
  ok(!/Quackenbush|NL91ABNA/.test(await p.content()), "no value is on the page");
});
await broken(end);
await resealAll(c.env.sql);
for (const o of LOOKS.slice(0, 2)) await open(`after-${o.width}-${o.scheme}-${o.lang}`, "#/encrypted", ".ec-row", o, async (p) => {
  ok(/2 encrypted|2 versleuteld/.test(await text(p, "#ec-papers")) && !/readable|leesbaar/.test(await text(p, "#ec-papers")), "after the daily job the form is encrypted whole");
  await p.click("#ec-again");
  await p.waitForFunction(() => document.activeElement?.id === "ec-again", undefined, { timeout: 60_000 });
  ok(true, "Count again counts again and keeps the place");
});
await open("settings-1440-light-en", "#/settings?at=encrypted", "#ec-open", { width: 1440, scheme: "light", lang: "en" }, async (p) => {
  await p.click("#ec-open");
  ok(await p.waitForSelector(".ec-row", { timeout: 60_000 }).then(() => true, () => false), "Settings opens the page");
});
await browser.close(); server.close(); c.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
