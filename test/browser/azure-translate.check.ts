// An invoice beside itself in the reader's language (cloud/node-host/azure/translate.ts), in Chromium: on its page in the portal and in the tab in
// Teams, by day, by night, on a phone and in high contrast. The Worker's own routes over a company in memory; Microsoft is a stand-in. This machine only.
//   npx tsx test/browser/azure-translate.check.ts [folder for pictures]
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { azureTranslator, translateRoutes, Translations } from "../../cloud/node-host/azure/translate.js";
import { CONSOLE_TRANSLATE_CSS, CONSOLE_TRANSLATE_JS } from "../../cloud/node-host/azure/translateView.js";
import { forgetDeployment, useDeployment } from "../../cloud/src/aiReader.js";
import { ROUTES } from "../../cloud/src/app.js";
import { MORE_IN_CONSOLE } from "../../cloud/src/console.js";
import { azureElsewhere } from "../../src/azure/elsewhere.js";
import { scriptJson } from "../../src/lib/scriptJson.js";
import { ORIGIN, testCloud } from "../support/cloud.js";
import "../support/fieldSealKey.js";
import { audit, FakeTeams, invoice, tie, withTeams } from "../support/fakeTeams.js";
import { FakeTranslator, FINNISH, GREEK, paperOf, POLISH, TRANSLATE, type Sample } from "../support/fakeTranslator.js";
import { portalWorld } from "./support/portalWorld.js";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
MORE_IN_CONSOLE.invoice = CONSOLE_TRANSLATE_JS; MORE_IN_CONSOLE.css = CONSOLE_TRANSLATE_CSS;
const w = await portalWorld(), { sql, blobs } = w.cloud.env, ms = new FakeTranslator();
await sql.run("INSERT OR REPLACE INTO company_modes (tenant_id, id, sandbox, set_at, set_by) VALUES (?, 'main', 1, '2026-12-01', 'x')", [w.ownerTenant]);
await sql.run("UPDATE tenants SET name = 'Northwind B.V.' WHERE id = ?", [w.ownerTenant]);
useDeployment({ ELSEWHERE: azureElsewhere(null, ["northwind"]) });
const translations = new Translations({ settings: TRANSLATE, sql, blobs, translator: azureTranslator({ settings: TRANSLATE, token: ms.token, fetch: ms.fetch }), now: () => w.cloud.clock.now });
ROUTES.push(...translateRoutes({ sql, translations }));
const PAPERS: Record<string, Sample> = { "AP-1": GREEK, "AP-2": FINNISH, "AP-3": POLISH };
for (const [id, s] of Object.entries(PAPERS)) {
  const b = new Uint8Array(await paperOf(s)), sha = createHash("sha256").update(b).digest("hex"), key = `t/${w.ownerTenant}/docs/${sha}.pdf`, total = /[\d.]+,\d\d$/.exec(s.lines.find(([x]) => /Πληρωτέο|Maksettava|Razem/.test(x))![1])![0].replace(".", "").replace(",", ".");
  await blobs.put(key, b, { mime: "application/pdf" });
  await sql.run("INSERT INTO documents (tenant_id, sha256, filename, mime, size, blob_key, received_at) VALUES (?, ?, 'x.pdf', 'application/pdf', ?, ?, '2026-12-14T08:00:00.000Z')", [w.ownerTenant, sha, b.length, key]);
  const body = { id, vendor: s.vendor, invoice_no: s.lines.find(([x]) => /numer|αριθ/i.test(x))![1], issue_date: "2026-12-14", due_date: "2026-12-28", currency: "EUR", subtotal: total, tax: "0.00", total, doc_kind: "invoice", findings: s === FINNISH ? [{ code: "hidden_text", level: "block", detail: "text is hidden on page 1" }] : [] };
  await sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, '2026-12-28', 'EUR', ?, 'needs_review', ?, '2026-12-14T08:00:00.000Z', '2026-12-14T08:00:00.000Z', 1, ?, 'x')", [w.ownerTenant, id, s.vendor, body.invoice_no, total, sha, JSON.stringify(body)]);
}
const only = process.argv[3];
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
let failed = 0;
const ok = (cond: unknown, what: string, more = "") => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}${more ? `: ${more}` : ""}`); } };
async function look(name: string, id: string, o: { width: number; dark?: boolean; lang: "en" | "nl"; whole?: boolean }): Promise<void> {
  const ctx = await browser.newContext({ viewport: { width: o.width, height: o.width < 500 ? 844 : 900 }, colorScheme: o.dark ? "dark" : "light", serviceWorkers: "block", reducedMotion: "reduce", deviceScaleFactor: o.width < 500 ? 2 : 1.5 }), page = await ctx.newPage(), errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (x) => { if (x.type() === "error" && !/status of 404/.test(x.text())) errors.push(x.text()); });
  // These invoices are rows and nothing in the engine, so its own two questions about them find nothing.
  page.on("response", (r) => { const path = new URL(r.url()).pathname; if (r.status() >= 400 && !/^\/v1\/engine\/|\/(?:journal|dossier)$/.test(path)) errors.push(`${r.status()} ${path}`); });
  await ctx.addInitScript({ content: `(()=>{const real=Date,off=${w.cloud.clock.now.getTime()}-real.now();window.Date=class extends real{constructor(...a){if(a.length)super(...a);else super(real.now()+off)}static now(){return real.now()+off}};try{sessionStorage.setItem('purser.cloud.session',${scriptJson(JSON.stringify(w.owner))});localStorage.setItem('purser.cloud.language',${scriptJson(o.lang)})}catch(e){}})()` });
  await page.goto(`${w.origin}/#/invoices/${id}`);
  const go = page.locator(".bsd-go"); await go.waitFor({ timeout: 40_000 });
  if (process.argv[2] && o.whole) await page.screenshot({ path: join(process.argv[2], `${name}-before.png`) });
  await go.click(); await page.waitForSelector("#bsd", { timeout: 20_000 }); await page.mouse.move(2, 2); await page.waitForTimeout(500);
  const wide = await page.evaluate(() => [...document.querySelectorAll("#bsd *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 0.5 || r.left < -0.5); }).map((e) => `${e.tagName}.${e.className}`));
  ok(!wide.length, `${name}: nothing is wider than the screen`, wide.slice(0, 5).join(" "));
  ok(await page.evaluate(() => !document.querySelector("#bsd a, #bsd input, #bsd form, #bsd img") && document.querySelectorAll("#bsd button").length === 1), `${name}: no link and one button, which closes it`);
  ok(await page.evaluate(() => document.activeElement?.id === "bsd"), `${name}: the keyboard is at the sheet`);
  if (process.argv[2]) { if (o.whole) await page.screenshot({ path: join(process.argv[2], `${name}-screen.png`) }); await page.locator("#bsd").screenshot({ path: join(process.argv[2], `${name}.png`) }); }
  await page.locator(".bsd-x button").click(); ok(await page.evaluate(() => !document.getElementById("bsd") && document.activeElement?.classList.contains("bsd-go")), `${name}: closed, the keyboard is back at the button`);
  ok(!errors.length, `${name}: no error`, errors.join(" | ").slice(0, 400));
  await ctx.close();
}
for (const [name, id, o] of [["greek-laptop-nl", "AP-1", { width: 1440, lang: "nl", whole: true }], ["finnish-laptop-nl", "AP-2", { width: 1440, lang: "nl" }], ["finnish-phone-nl", "AP-2", { width: 390, lang: "nl", whole: true }], ["polish-laptop-dark-en", "AP-3", { width: 1280, dark: true, lang: "en" }], ["greek-phone-en", "AP-1", { width: 360, lang: "en" }], ["greek-tablet-nl", "AP-1", { width: 820, lang: "nl" }]] as const) if (!only || name.includes(only)) await look(name, id, o);
ok(ms.asked.flatMap((q) => q.to + q.texts.join()).length === new Set(ms.asked.flatMap((q) => q.to + q.texts.join())).size, "each text was asked once, however often it was looked at");
await w.close();

// The tab in Teams, with Microsoft's own library as a few lines of a stand-in.
const c = testCloud(); c.clock.now = new Date("2026-12-14T10:00:00Z");
const teams = await new FakeTeams().init(), A = await c.tenant("made-up-bakery", { sandbox: true });
forgetDeployment(); useDeployment({ ELSEWHERE: azureElsewhere(null, ["made-up-bakery"]) });
const it = await withTeams(c, teams, { translations: new Translations({ settings: TRANSLATE, sql: c.env.sql, blobs: c.env.blobs, translator: azureTranslator({ settings: TRANSLATE, token: ms.token, fetch: ms.fetch }), now: () => c.clock.now }) }); await tie(c, teams, A);
for (const [id, s, due] of [["AP-1", FINNISH, "2026-12-16"], ["AP-2", GREEK, "2026-12-28"]] as const) {
  await invoice(c, A.id, id, { ...(s === FINNISH ? { status: "blocked" } : {}), vendor: s.vendor, total: s === FINNISH ? "429.80" : "1853.00", due, doc: id.toLowerCase(), findings: s === FINNISH ? [{ code: "instructions_in_document", level: "block", detail: "x" }] : [] } as never);
  if (s === GREEK) await audit(c, A.id, "proposal.created", `P-${id}`);
  const b = new Uint8Array(await paperOf(s)), sha = createHash("sha256").update(b).digest("hex"), key = `t/${A.id}/docs/${sha}`; await c.env.blobs.put(key, b, { mime: "application/pdf" });
  await c.env.sql.run("INSERT INTO documents (tenant_id, sha256, filename, mime, size, blob_key, received_at) VALUES (?, ?, 'x.pdf', 'application/pdf', ?, ?, '2026-12-14')", [A.id, sha, b.length, key]); await c.env.sql.run("UPDATE invoices SET doc_sha256 = ? WHERE tenant_id = ? AND id = ?", [sha, A.id, id]);
}
for (const [name, o] of [["teams-laptop-nl", { width: 1366, height: 860, theme: "default", id: "AP-1" }], ["teams-phone-nl", { width: 390, height: 760, theme: "default", id: "AP-1" }], ["teams-dark-nl", { width: 1366, height: 860, theme: "dark", id: "AP-2" }]] as const) if (!only || name.includes(only)) {
  const ctx = await browser.newContext({ viewport: { width: o.width, height: o.height }, reducedMotion: "reduce", deviceScaleFactor: 1.5 }), page = await ctx.newPage(), errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await ctx.addInitScript({ content: `window.microsoftTeams={app:{initialize:async()=>{},getContext:async()=>({app:{theme:'${o.theme}',locale:'nl-NL'}}),openLink:async()=>{},registerOnThemeChangeHandler(){}},pages:{backStack:{isSupported:()=>false}},authentication:{getAuthToken:async()=>'${await teams.tabToken()}'}};const D=Date;Date.now=()=>${c.clock.now.getTime()};` });
  await ctx.route("**/*", async (r) => {
    const q = r.request(), u = new URL(q.url()); if (u.origin !== ORIGIN) { await r.abort(); return; }
    if (u.pathname === "/assets/mona-sans.woff2") { await r.fulfill({ contentType: "font/woff2", body: readFileSync("src/ui/mona-sans.woff2") }); return; }
    const a = await c.fetch(q.url(), { method: q.method(), headers: q.headers(), ...(q.postData() ? { body: q.postData()! } : {}) }); await r.fulfill({ status: a.status, headers: Object.fromEntries(a.headers), body: Buffer.from(await a.arrayBuffer()) });
  });
  await page.goto(`${ORIGIN}/v1/teams/tab?lang=nl`); await page.locator(`.row[data-id="${o.id}"]`).click(); await page.locator(".rd button").click(); await page.waitForSelector("#bsd"); await page.mouse.move(2, 2); await page.waitForTimeout(400);
  const wide = await page.evaluate(() => [...document.querySelectorAll("#bsd *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > innerWidth + 0.5; }).length);
  ok(!wide, `${name}: nothing is wider than the frame`); ok(!errors.length, `${name}: no error`, errors.join(" | ").slice(0, 300));
  if (process.argv[2]) await page.screenshot({ path: join(process.argv[2], `${name}.png`) });
  await ctx.close();
}
it.off(); c.close(); await browser.close();
console.log(failed ? `${failed} failed` : "all well");
process.exit(failed ? 1 : 0);
