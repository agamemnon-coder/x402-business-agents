// The end of a pilot in Chromium (24 Dec 2026, cloud/src/consoleClosing.ts): Home's line in the last week, on the last day and
// after the end; the closing page with the company's own figures, its report as a PDF, the three choices, the form to go on
// or to talk, the three questions and the days its data goes; a company that did little; and what the platform's owner
// reads and sends. In both languages. A virtual authenticator stands in for Face ID; nothing leaves this machine.
// Run: npx tsx test/browser/pilot-closing.check.ts [screenshot dir]
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { onWelcome } from "./pilotEnter.js";
import { chromium, type Page } from "playwright";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { newAdminKey } from "../../cloud/src/adminKeys.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { dirBlobs, sqliteSql } from "../../cloud/src/node.js";
import { TEST_IBANS } from "../../cloud/src/pilot.js";
import { recordTestAgreement } from "../support/pilotAgreement.js";
import { seedCommittedSanctionsList } from "../support/sanctionsCloud.js";

process.env["OAUTH_TOKEN_KEY"] ??= Buffer.from("test-field-seal-key-not-a-secret").toString("base64");
const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 8790 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), "pilot-closing-"));
let failed = 0;
const seen: string[] = [];
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const admin = await newAdminKey({ id: "owner", scopes: ["tenants", "read"], days: 30, now: new Date() });
const env: CloudEnv = {
  sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "blobs")), sessionSecret: "k".repeat(48), adminTokenSha256: "", adminKeys: admin.entry,
  rpId: "localhost", origin: ORIGIN, mailDomain: "", rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 },
  noSamples: true, adminPasskeys: "registered",
  asset: async (path) => (path === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : path === "/assets/inter.woff2" ? new Response(readFileSync("src/ui/inter.woff2"), { headers: { "content-type": "font/woff2" } }) : null),
};
env.engine = nodeEngines({ sql: env.sql, blobs: env.blobs, rpId: "localhost", origin: ORIGIN });
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch();
const LOOKS = [["desktop-light", 1440, 900, "light"], ["desktop-dark", 1440, 900, "dark"], ["phone-light", 390, 844, "light"], ["phone-dark", 390, 844, "dark"]] as const;
/** The page as it is, in light and dark, on a desktop and a phone. */
async function look(p: Page, name: string, fullPage = false) {
  for (const [tag, width, height, colorScheme] of LOOKS) {
    await p.setViewportSize({ width, height }); if (fullPage) await p.evaluate("scrollTo(0, 0)"); await p.emulateMedia({ colorScheme }); await p.waitForTimeout(120);
    ok(await p.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${name} fits, ${tag}`);
    if (shots) { await p.waitForTimeout(250); await p.screenshot({ path: join(shots, `${name}-${tag}.png`), fullPage, timeout: 90_000 }); }
  }
  await p.setViewportSize({ width: 1440, height: 900 });
}
async function person() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "light", permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage(), errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) { errors.push(m.text()); seen.push(m.text()); } });
  page.on("pageerror", (e) => { errors.push(String(e)); seen.push(String(e)); });
  page.setDefaultTimeout(30_000);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  return { page, errors };
}

const DAY = 86_400_000;
const auth = { authorization: `Bearer ${admin.key}`, "content-type": "application/json" };
const call = async (method: string, path: string, key: string, body?: object) => {
  const r = await handle(new Request(`${ORIGIN}${path}`, { method, headers: { ...auth, authorization: `Bearer ${key}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), env);
  return { status: r.status, json: await r.json() as Record<string, unknown> };
};
const company = async (slug: string, name: string, language: "en" | "nl") => {
  const r = await call("POST", "/v1/admin/tenants", admin.key, { slug, name, owner: { display_name: "Sam" }, sandbox: true, language });
  if (!r.json["api_key"]) throw new Error(JSON.stringify(r.json));
  return { key: r.json["api_key"] as string, id: (r.json["tenant"] as { id: string }).id };
};
/** A pilot whose window ends in so many days: the row the platform's route writes, with its day moved. */
const endsIn = async (id: string, days: number) => {
  await env.sql.run("UPDATE company_modes SET pilot = 1 WHERE tenant_id = ?", [id]);
  await env.sql.run("INSERT OR REPLACE INTO pilot_window (tenant_id, started_at, ends_at, invoice_limit) VALUES (?, ?, ?, 100)", [id, new Date(Date.now() + (days - 30) * DAY).toISOString(), new Date(Date.now() + days * DAY).toISOString()]);
};
const signIn = async (key: string) => {
  const p = await person(); await p.page.goto(`${ORIGIN}/login`); await p.page.waitForSelector("#pilot-key"); await p.page.fill("#pilot-key", key); await p.page.press("#pilot-key", "Enter");
  await onWelcome(p.page); return p;
};
const open = async (p: Page, at: string, sel: string) => { await p.goto(`${ORIGIN}/`); await p.waitForURL(/#\/./); await p.goto(`${ORIGIN}/#${at}`); await p.waitForSelector(sel, { timeout: 25_000 }); await p.waitForTimeout(900); };
const text = async (p: Page, sel: string) => (await p.innerText(sel)).replace(/\s+/g, " ");

try {
  await seedCommittedSanctionsList(env.sql);
  const a = await company("pilot-een", "Bakker Techniek", "en"); await recordTestAgreement(env.sql, a.id, new Date());
  const { page, errors } = await signIn(a.key);
  // Ten practice invoices came in at the start. The practice limit is a row in the Sandbox: with the passkey, and then the small
  // ones that wait for nobody are paid by Purser itself. The two questions stand in the end report (./end-report.check.ts walks
  // them), so the answer is given here by the route that form sends it to.
  await page.goto(`${ORIGIN}/#/sandbox`); await page.waitForSelector("#practice-limit .btn", { timeout: 60_000 }); await page.click("#practice-limit .btn"); await page.check("#privacy-ok"); await page.click("#pk-first");
  await page.waitForFunction(() => /Switch off/.test(document.querySelector("#practice-limit")?.textContent ?? ""), undefined, { timeout: 60_000 });
  const alone = await page.evaluate("(async()=>{let n=0;for(const i of (await api('/v1/engine/invoices')).items.filter(wlSmall))if((await api('/v1/engine/invoices/'+i.id+'/pay',{method:'POST',body:{}})).alone)n++;return n})()") as number; ok(alone > 0, `with the practice limit on, Purser paid ${alone} small ones without a signature`);
  // Four invoices of its own, one of them twice, with the person's own session (the first passkey ends the key).
  const mine = await page.evaluate("Object.values(sessionStorage).map((v) => { try { return JSON.parse(v).token } catch { return null } }).find(Boolean)") as string;
  ok((await call("POST", "/v1/sandbox/time", mine, { invoices: 120, invoices_per: "month", hours: 26, hours_per: "month" })).status < 300, "the two questions are answered");
  const day = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);
  for (const [no, name, price] of [["2026-118", "Van Dijk Elektra", "640.00"], ["F-3301", "Kantoorhuis Noord", "129.50"], ["F-3301", "Kantoorhuis Noord", "129.50"], ["88-204", "Schoonmaak Plus", "415.00"]] as const) {
    const r = await call("POST", "/v1/sandbox/invoices", mine, { supplier: { name, iban: TEST_IBANS.find((x) => x.iban.startsWith("NL"))!.iban, city: "Utrecht", country: "NL", language: "nl" }, invoice_no: no, issue_date: day(-4), due_date: day(20), lines: [{ description: "Work", quantity: 1, unit_price: price }] });
    if (r.status !== 201) console.log("own invoice", r.status, JSON.stringify(r.json).slice(0, 300));
  }

  // Before the last week: nothing about the end on Home.
  await endsIn(a.id, 20); await open(page, "/overview", ".td-h"); ok(await page.locator("#td-end").count() === 0, "twenty days before the end Home says nothing about it");
  await endsIn(a.id, 5); await open(page, "/overview", "#td-end");
  ok(/5 days left in your pilot/.test(await text(page, "#td-end")), `a week before, one line (${await text(page, "#td-end")})`); await look(page, "1-home-week", true);
  await page.click("#td-closing"); await page.waitForSelector("#pc-next", { timeout: 20_000 }); await page.waitForTimeout(900);
  const said = await text(page, ".pc .wl-hero"), own = await text(page, "#pc-own");
  ok(/5 days left/.test(said) && /It checked 3 invoices of your own/.test(said), `the closing page opens with its own figures (${said.slice(0, 260)})`);
  ok(/3 finished is too few to say/.test(own) && !/\b0 h/.test(await text(page, ".pc")), `its own invoices are apart, and too few of them are said to be too few (${own})`);
  // Under five finished invoices of its own no month is reckoned from them (./pilotNext.ts): said, never guessed.
  await look(page, "2-closing-week", true);
  const file = page.waitForEvent("download"); await page.click("#pc-pdf"); const pdf = await file;
  ok(pdf.suggestedFilename() === "purser-hours-saved.pdf", "the report is a PDF"); if (shots) await pdf.saveAs(join(shots, "report-from-the-page.pdf"));
  const c3 = await page.$$eval(".pc-c", (l) => l.map((x) => { const r = x.getBoundingClientRect(); return [x.querySelector("b")!.textContent, Math.round(r.width), Math.round(r.height)].join("|"); }));
  ok(c3.length === 3 && new Set(c3.map((x) => x.split("|").slice(1).join())).size === 1, `three choices of one size (${c3.join("; ")})`);
  await page.click("#pc-go"); await page.waitForSelector("#pc-send"); await page.click("#pc-send");
  ok(await page.locator("#pc-panel .note-bad").count() === 1, "no address, nothing is sent");
  await look(page, "3-go-on", true);
  await page.check("#pc-reach-phone"); await page.fill("#pc-contact", "+31 20 555 01 23"); await page.fill("#pc-suits", "Tuesday after two"); await page.fill("#pc-question", "Can our bookkeeper join?");
  await page.click("#pc-send"); await page.waitForSelector("#pc-panel h3"); ok(/calls you himself/.test(await text(page, "#pc-panel")) && /you asked to go on/.test(await text(page, ".pc-asked")), "Max has it, and the page says so");
  await look(page, "4-sent");
  await page.click("#pc-stop"); await look(page, "5-stop", true);
  ok(/earliest/.test(await text(page, ".pc-stop")) && await page.locator(".pc-stop a[href='#/settings?at=offboarding']").count() === 1, `stopping says both ways (${await text(page, ".pc-stop")})`);
  await page.click(".pc-stop a[href='#/settings?at=offboarding']"); await page.waitForSelector("#set-offboarding", { state: "visible", timeout: 20_000 }); ok(true, "the way to stop opens on the setting that closes the company");
  await endsIn(a.id, 1); await open(page, "/overview", "#td-end"); ok(/Tomorrow is the last day/.test(await text(page, "#td-end")), "the day before"); await look(page, "6-home-day");
  await env.sql.run("UPDATE pilot_window SET ends_at = ? WHERE tenant_id = ?", [new Date(Math.min(Date.now() + 3_600_000, Date.parse(day(0) + "T23:59:59Z"))).toISOString(), a.id]);
  await open(page, "/overview", "#td-end"); ok(/Nothing is deleted today/.test(await text(page, "#td-end")), `the last day says what happens to the data (${await text(page, "#td-end")})`); await look(page, "7-home-last-day");

  await endsIn(a.id, -1); await open(page, "/overview", "#td-end"); await look(page, "8-home-over", true);
  await page.click("#td-closing"); await page.waitForSelector("#pc-questions"); await page.waitForTimeout(900);
  ok(/Your pilot is over/.test(await text(page, ".pc h1")) && await page.locator(".pc-days li").count() === 4, `after the end, with the four days (${await text(page, ".pc-days")})`);
  await look(page, "9-closing-over", true);
  await page.click("#pc-answer"); ok(await page.locator("#pc-questions .note-bad").count() === 1 && !(await page.isChecked("#pc-quote")), "a quote is no unless they say yes, and nothing empty is sent");
  await page.check("#pc-miss-very"); await page.fill("#pc-missing", "Our own bank"); await page.click("#pc-answer"); await page.waitForSelector("#pc-questions .note-ok");
  await page.click("#pc-talk"); await page.fill("#pc-contact", "sam@firm.example"); await page.click("#pc-send"); await page.waitForSelector("#pc-panel h3"); ok(/mails you himself/.test(await text(page, "#pc-panel")), "talk to Max, by mail");
  // The person's own language, as Settings sets it: one kept in the browser alone gives way to it, with a reload.
  await page.evaluate("(async()=>{const r=await api('/v1/me/language',{method:'POST',body:{language:'nl'}});localStorage.setItem('purser.cloud.language',r.language)})()"); await open(page, "/closing", "#pc-next");
  const dutch = await text(page, "#pc-next"); ok(await page.evaluate("document.documentElement.lang") === "nl" && !/What next\?/.test(dutch), `the same page in Dutch (${await text(page, ".pc h1")} | ${dutch.slice(0, 160)})`);

  // A company that did nothing: an honest page, and no passkey was made: sending makes one first.
  const b = await company("pilot-twee", "Studio Lent", "nl"), two = await signIn(b.key); await endsIn(b.id, 6);
  await two.page.evaluate("localStorage.setItem('purser.cloud.language','nl')"); await open(two.page, "/closing", "#pc-next");
  const little = await text(two.page, ".pc"); ok(/nog weinig geprobeerd/i.test(little) && !/\b0 (u|h)\b/.test(little), `little was done, and it says so in Dutch (${little.slice(0, 300)})`);
  ok(await two.page.locator("#pc-tries a").count() >= 1, "with what is still worth trying"); ok(await two.page.locator(".wl-hero .btn.primary").count() === 1 && await two.page.locator(".wl-hero .btn.primary").getAttribute("href") !== "#/exit" && await two.page.locator("#pc-pdf").count() === 0, "the main button is that, and no empty report is offered"); await look(two.page, "10-little-week", true);
  await two.page.click("#pc-talk"); await two.page.fill("#pc-contact", "lente@studio.example"); await two.page.click("#pc-send"); await two.page.waitForSelector("dialog.pkdlg[open]");
  ok((await env.sql.all("SELECT 1 FROM pilot_next WHERE tenant_id = ?", [b.id])).length === 0, "a look around without a passkey sends nothing until there is one");
  await two.page.check("#privacy-ok"); await two.page.click("#pk-first"); await two.page.waitForSelector("#pc-panel h3", { timeout: 30_000 });
  await endsIn(b.id, -2); await open(two.page, "/closing", "#pc-next"); ok(await two.page.locator("#pc-tries").count() === 0, "after the end nothing is offered that no longer works"); await look(two.page, "11-little-over", true);
  await open(two.page, "/overview", "#td-end"); ok(await two.page.locator(".td-first, .startc").count() === 0, "after the end Home asks for no first invoice"); await look(two.page, "11b-home-over-nl", true);

  // What the platform's owner reads, by hand and nothing sent.
  const o = await person(); await o.page.goto(`${ORIGIN}/#/platform`); await o.page.waitForSelector("#pf-first"); await o.page.click("#pf-first > summary"); await o.page.fill("#pf-token", admin.key); await o.page.press("#pf-token", "Enter");
  await o.page.waitForSelector("#pilot-ends, #pf-pk", { timeout: 30_000 });
  if (await o.page.locator("#pf-pk-make").count()) { await o.page.click("#pf-pk-make"); await o.page.waitForSelector("#pilot-ends", { timeout: 30_000 }); }
  const list = await text(o.page, "#pilot-ends"); ok(/they want to go on/.test(list) && /\+31 20 555 01 23/.test(list), `the owner reads who asked and how to reach them (${list.slice(0, 400)})`);
  await o.page.click("#pc-end-pilot-een summary"); ok(/^(Hi|Hoi) Sam,/.test(await o.page.inputValue("#pc-end-pilot-een textarea")), "with a text to send by hand"); await look(o.page, "12-owner", true);
  const asked = await o.page.locator("#pc-end-pilot-een .pc-reqs li:not(.done)").count(); await o.page.click("#pc-end-pilot-een .pc-reqs li:not(.done) .btn");
  // (Counted from here: the page's Trusted Types refuse a function made from text.)
  const stillOpen = () => o.page.locator("#pc-end-pilot-een .pc-reqs li:not(.done)").count(); let left = asked;
  for (let i = 0; i < 80 && left >= asked; i++) { await o.page.waitForTimeout(250); left = await stillOpen(); }
  ok(left === asked - 1, "one tick, and it leaves the list");
  ok(errors.length + two.errors.length + o.errors.length === 0, `no page logs an error ${[...errors, ...two.errors, ...o.errors].join(" | ").slice(0, 400)}`);
} catch (e) { failed++; console.log("FAIL ", String(e).slice(0, 600), "|", seen.join(" | ").slice(0, 900)); if (shots) for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: join(shots, "failed.png"), fullPage: true }).catch(() => undefined);
} finally {
  await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : "all good");
process.exit(failed ? 1 : 0);
