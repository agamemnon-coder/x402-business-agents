// Governance in the portal (22 Dec 2026), in Chromium: a made-up company (Northwind Outdoor, test money) signed in as its
// owner, at 1440 and 390 px, light and dark. Each page: drawn, no sideways scroll, axe finds no serious or critical
// violation, no console error; a picture of each.
// npx tsx test/browser/governance.check.ts [screenshot dir] [axe.min.js]
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { EN } from "../fakes/apInvoices.js";
import { pdfOf } from "../fakes/pdf.js";
import { addPerson, stepUpHeaders, testCloud } from "../support/cloud.js";

const shots = process.argv[2] ?? "";
const AXE = process.argv[3] ? readFileSync(process.argv[3], "utf8") : "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const quiet = console.log; console.error = () => {}; console.warn = () => {};
console.log = (...a: unknown[]) => { if (!String(a[0]).startsWith('{"ts"')) quiet(...a); };

const c = testCloud({ engine: true });
c.clock.now = new Date();
const t = await c.tenant("northwind-gov");
await c.env.sql.run("UPDATE tenants SET name = 'Northwind Outdoor', language = 'en' WHERE id = ?", [t.id]);
const up = await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "bergtex.pdf", mime: "application/pdf", base64: (await pdfOf(EN)).toString("base64") } });
ok(up.status === 200, "an invoice is read");
ok((await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: t.session })).status === 200, "its payment is filed");
ok((await c.req("POST", "/v1/engine/sync", { key: t.session })).status === 200, "the read model is fed");
await addPerson(c, "northwind-gov", t.session, "viewer", "Vera de Vries");
const h = await stepUpHeaders(c, t.session, t.ownerPasskey);
await addPerson(c, "northwind-gov", t.session, "cfo", "Clara Jansen");
await c.req("POST", "/v1/keys", { key: t.session, headers: h, body: { name: "Accounting export", scopes: ["read"] } });
await c.req("POST", "/v1/claude/connectors", { key: t.session, headers: h, body: { name: "Claude (finance team)", propose: false } });
const fp = (await c.req("GET", "/v1/access-review", { key: t.session })).json.fingerprint as string;
ok((await c.req("POST", "/v1/access-review/sign-off", { key: t.session, headers: h, body: { fingerprint: fp } })).status === 200, "the owner signed the access review off");
const PORT = 9500 + Math.floor(Math.random() * 300), ORIGIN = `http://localhost:${PORT}`;
c.env.origin = ORIGIN; c.env.rpId = "localhost";
const server = createServer(async (req, res) => {
  const ch: Buffer[] = [];
  for await (const x of req) ch.push(x as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(ch.length ? { body: Buffer.concat(ch) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));

/** The pages: where, what to wait for, what must be there, and the part to picture at 1440. */
const PAGES: { name: string; hash: string; wait: string; check: (p: Page) => Promise<[boolean, string][]> }[] = [
  { name: "why", hash: "#/invoices/AP-0001", wait: ".why-dossier:not([hidden]) dl", check: async (p) => {
    const keys = await p.$$eval(".why-dossier dt", (xs) => xs.map((x) => x.textContent));
    return [[keys.join("|") === "What the AI read|What the checks found|Which rule applied|Who signed|What happened", `five lines (${keys.join(", ")})`],
      [(await p.locator(".why-dossier button").allTextContents()).join("|").includes("The full file (PDF)"), "the full file behind one button"]];
  } },
  { name: "access", hash: "#/records", wait: ".rec-rows li.rec-row", check: async (p) => {
    const heads = await p.$$eval(".rec-h", (xs) => xs.map((x) => x.textContent));
    return [[heads.join("|") === "People|API keys|Outside agents", `people, keys, outside agents (${heads.join(", ")})`],
      [/^Signed off on /.test((await p.locator(".rec-state").textContent()) ?? ""), "the last sign-off said"],
      [(await p.locator("#rec-sign").count()) === 1, "an owner may sign it off"],
      [(await p.locator("#view .pill").count()) === 0, "no pills"]];
  } },
];
const only = (process.env.GOV_PAGES ?? "").split(",").filter(Boolean);

const browser = await chromium.launch();
for (const pg of PAGES.filter((x) => !only.length || only.includes(x.name))) for (const scheme of ["light", "dark"] as const) for (const width of [1440, 390]) {
  const tag = `${pg.name}-${width}-${scheme}`;
  const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: scheme, isMobile: width < 600, hasTouch: width < 600, ...(AXE ? { bypassCSP: true } : {}) });
  await ctx.route((u) => !u.toString().startsWith(ORIGIN), (route) => route.abort());
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|pdfjs\.mjs/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${ORIGIN}/`);
  await page.evaluate((s) => sessionStorage.setItem("purser.cloud.session", JSON.stringify(s)), { token: t.session, exp: Date.now() + 9e5, slug: "northwind-gov" });
  await page.goto(`${ORIGIN}/${pg.hash}`);
  await page.reload();
  const drawn = await page.waitForSelector(pg.wait, { timeout: 25_000 }).then(() => true, () => false);
  ok(drawn, `${tag}: drawn (${pg.wait})`);
  await page.waitForTimeout(500);
  if (drawn) for (const [cond, what] of await pg.check(page)) ok(cond, `${tag}: ${what}`);
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ok(scroll <= 0, `${tag}: no sideways scroll (${scroll})`);
  if (AXE) {
    await page.evaluate(AXE);
    const r = await page.evaluate(`axe.run(document.getElementById("view"), { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] }, resultTypes: ["violations"] })`) as { violations: { id: string; impact: string | null; nodes: { target: string[] }[] }[] };
    const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    ok(!bad.length, `${tag}: axe finds no serious or critical violation${bad.length ? `: ${bad.map((v) => `${v.id} (${v.impact}) at ${v.nodes.slice(0, 3).map((x) => x.target.join(" ")).join(", ")}`).join("; ")}` : ""}`);
  }
  ok(!errors.length, `${tag}: no console errors${errors.length ? `: ${errors.slice(0, 3).join(" | ")}` : ""}`);
  if (shots) {
    const part = pg.name === "why" ? page.locator(".why-dossier") : null;
    if (part && width === 1440 && await part.count()) { await part.scrollIntoViewIfNeeded(); await page.waitForTimeout(200); }
    await page.screenshot({ path: join(shots, `${tag}.png`) });
    if (part && await part.count()) await part.screenshot({ path: join(shots, `${tag}-card.png`) });
  }
  await ctx.close();
}
await browser.close();
server.close(); c.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
