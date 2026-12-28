// The pilot's whole road in Chromium, as the owner walks it (16 Dec 2026, "test the pilot ourselves"): on a cloud set
// up like the product's own (no samples, a named admin key, the admin's passkey required) the platform admin signs in
// with a key, makes the passkey in the page's own card, makes a pilot company and gets one invite link; the customer
// opens that link in a browser of their own, makes a passkey, and lands signed in with the first five minutes in view;
// then the sandbox, an invoice, a payment and its approval. Virtual authenticators stand in for Face ID.
// Run: npx tsx test/browser/pilot-journey.check.ts [screenshot dir]
import SANCTIONS_RECORD from "../../docs/evidence/sanctions/record.json" with { type: "json" };
import { testKyb } from "../support/pilotKyb.js";
import { seedCommittedSanctionsList, seedSanctionsListOfToday } from "../support/sanctionsCloud.js";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type BrowserContext, type Page } from "playwright";
import { makePasskey, onWelcome } from "./pilotEnter.js";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { newAdminKey } from "../../cloud/src/adminKeys.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { fileMail } from "../../cloud/src/edge/inbox.js";
import { generateBatch } from "../../src/sandbox/generator.js";
import { sandboxEml, sandboxPdf } from "../../src/engine/sandboxDocs.js";
import { dirBlobs, sqliteSql } from "../../cloud/src/node.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 8900 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), "pilot-journey-"));
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const admin = await newAdminKey({ id: "journey", scopes: ["tenants", "read"], days: 30, now: new Date() });
const env: CloudEnv = {
  sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "blobs")), sessionSecret: "j".repeat(48), adminTokenSha256: "", adminKeys: admin.entry,
  rpId: "localhost", origin: ORIGIN, mailDomain: "", rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 },
  // As the Worker sets them for DEPLOYMENT=production (cloud/src/worker.ts): no samples, the admin's passkey required.
  noSamples: true, adminPasskeys: "required",
  asset: async (path) => (path === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : path === "/assets/inter.woff2" ? new Response(readFileSync("src/ui/inter.woff2"), { headers: { "content-type": "font/woff2" } }) : null),
};
env.engine = nodeEngines({ sql: env.sql, blobs: env.blobs, rpId: "localhost", origin: ORIGIN });
// This deployment's sanctions list, as if it had been fetched an hour ago: a week after it was fetched the route refuses
// the committed one (test/pilot-kyb.test.ts), and this check is of the pages.
SANCTIONS_RECORD.built_at = new Date(Date.now() - 3_600_000).toISOString();
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch();

/** A person's own browser: its own storage and its own passkeys. */
async function person(): Promise<{ ctx: BrowserContext; page: Page; errors: string[] }> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "dark" });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  return { ctx, page, errors };
}
const snap = async (p: Page, name: string) => { if (shots) { await p.waitForTimeout(450); await p.screenshot({ path: join(shots, `${name}.png`) }); } };
const realErrors = (e: string[]) => e.filter((x) => !/Failed to load resource/.test(x));

try {
  // --- 1. The platform admin: the key, the passkey in the page's own card, the list ---------------------------------
  const A = await person();
  let dialogs = 0;
  A.page.on("dialog", (d) => { dialogs++; void d.dismiss(); });
  await A.page.goto(`${ORIGIN}/#/platform`);
  await A.page.click("#pf-first > summary"); await A.page.fill("#pf-token", admin.key);
  await A.page.click("text=Log in with this key");
  await A.page.waitForSelector("#pf-pk-make", { timeout: 15_000 });
  ok(dialogs === 0, "the admin's first passkey is asked for in the page, not in a browser pop-up");
  await snap(A.page, "01-admin-passkey-card");
  await A.page.click("#pf-pk-make");
  await A.page.waitForSelector(".pfchip", { timeout: 20_000 });
  ok(await A.page.locator("#pf-pk").count() === 0, "the card is gone once the passkey is made");
  ok(!!(await env.sql.first("SELECT admin_id FROM platform_admin_passkeys WHERE admin_id = ?", ["journey"])), "the cloud recorded the admin's passkey");
  await snap(A.page, "02-admin-companies");
  // 18 Dec 2026: after that one time with the key, Face ID alone signs the admin in.
  await A.page.click(".pfchip button.linkish");
  await A.page.waitForSelector("#pf-face", { timeout: 10_000 });
  await A.page.click("#pf-face");
  await A.page.waitForSelector(".pfchip", { timeout: 20_000 });
  await A.page.waitForSelector("table.pft", { state: "attached", timeout: 15_000 });
  ok(await A.page.locator("table.pft").count() === 1, "the admin signs in again with Face ID alone, no key pasted");

  // --- 2. A pilot company and its invite link ----------------------------------------------------------------------
  // 23 Dec 2026: ten pilot keys with one press, and how far each got (cloud/src/consolePilotKeys.ts), before the companies.
  await A.page.waitForSelector("#pk-make");
  await A.page.selectOption("#pk-n", "3"); await A.page.selectOption("#pk-lang", "en");
  await A.page.click("#pk-make");
  await A.page.waitForSelector(".pk-list li:nth-child(3)", { timeout: 60_000 });
  const pilotKeys = await A.page.locator(".pk-list code").allTextContents();
  ok(pilotKeys.length === 3 && new Set(pilotKeys).size === 3 && pilotKeys.every((k) => /^pck_/.test(k)), "one press makes three pilot keys, each its own, shown once");
  await A.page.waitForSelector(".pk-row.off >> nth=2", { timeout: 20_000 }).catch(() => undefined);
  ok(await A.page.locator(".pk-row.off").count() === 3, "and the window shows three keys nobody used yet");
  await snap(A.page, "02k-admin-keys");
  await A.page.click("#pk-tab-companies");
  await A.page.click("#pf-make > summary");
  const fields = A.page.locator(".card .pfin input");
  await fields.nth(0).fill("purser-test");
  await fields.nth(1).fill("Purser Test BV");
  await fields.nth(2).fill("Max");
  ok(await A.page.isChecked("#pf-new-pilot"), "a new company is a pilot company unless the admin unticks it");
  // A pilot is made only with its completed business identity check (cloud/src/pilotKyb.ts), which the form asks for
  // (cloud/src/consoleKyb.ts). The screening is what npm run sanctions:screen prints, here a test company's.
  await seedCommittedSanctionsList(env.sql);
  const kyb = testKyb("Purser Test BV", new Date(), {}, SANCTIONS_RECORD.built_at);
  let asked = 0;
  A.page.on("request", (r) => { if (r.method() === "POST" && r.url().endsWith("/v1/admin/tenants")) asked++; });
  await A.page.click("text=Make the company");
  ok(asked === 0 && /Fill in/.test((await A.page.textContent(".pfnew .note-bad")) ?? ""), "without the business identity check nothing is asked of the cloud, and the form says what is missing");
  await A.page.fill("#pf-kyb-registration-number", kyb.registration_number);
  await A.page.fill("#pf-kyb-country", kyb.country);
  await A.page.fill("#pf-kyb-company-domain", kyb.company_domain);
  await A.page.fill("#pf-kyb-signatory-name", kyb.signatory_name);
  await A.page.fill("#pf-kyb-signatory-email", kyb.signatory_email);
  ok((await A.page.textContent("#pf-kyb .ky-cmd .cmd")) === "npm run sanctions:screen -- --company 'Purser Test BV' --signatory 'Test Signatory'", "the form gives the command that screens exactly these two names");
  await A.page.fill("#pf-kyb-screening", `> purser sanctions:screen\n\n${JSON.stringify(kyb.screening, null, 2)}\n`);
  await A.page.click("text=Make the company");
  ok(asked === 0, "the form is not sent until the owner ticks that they checked it");
  await A.page.check("#pf-kyb-confirmed");
  await snap(A.page, "03-admin-kyb");
  await A.page.click("text=Make the company");
  await A.page.waitForSelector("#pf-invite-link", { timeout: 20_000 });
  await seedSanctionsListOfToday(env.sql, new Date());
  const link = (await A.page.inputValue("#pf-invite-link").catch(async () => (await A.page.textContent("#pf-invite-link")) ?? "")).trim();
  ok(/#\/start\?c=purser-test&k=pck_/.test(link), `the admin gets one invite link: ${link.replace(/k=pck_\S+/, "k=pck_…")}`);
  ok(await A.page.locator("table.pft tbody code.idc", { hasText: "purser-test" }).count() === 1, "the company just made is in the admin's list");
  await snap(A.page, "03-admin-invite-link");
  ok(realErrors(A.errors).length === 0, `the admin's pages log no error ${realErrors(A.errors).join(" | ").slice(0, 300)}`);

  // --- 3. The customer: the link, a passkey, signed in ---------------------------------------------------------------
  const C = await person();
  await C.page.goto(link.replace(/^https?:\/\/[^/]+/, ORIGIN));
  await onWelcome(C.page);
  ok(!/k=pck_/.test(C.page.url()), "the key is out of the address bar before the customer does anything");
  await snap(C.page, "04-customer-start");
  await makePasskey(C.page);
  ok(true, "the customer's passkey is made, and the first steps show");
  await snap(C.page, "05-customer-first-five");
  ok(realErrors(C.errors).length === 0, `the customer's first run logs no error ${realErrors(C.errors).join(" | ").slice(0, 300)}`);

  // --- 4. The sandbox: a scenario pack, then the invoices ------------------------------------------------------------
  const full = async (name: string) => { if (shots) { await C.page.waitForTimeout(600); await C.page.screenshot({ path: join(shots, `${name}.png`), fullPage: true }); } };
  await full("05b-customer-first-five-full");
  await C.page.goto(`${ORIGIN}/#/sandbox`);
  await C.page.waitForSelector("text=Generate", { timeout: 15_000 });
  await full("06-sandbox");
  await C.page.click("button:has-text('Generate')");
  await C.page.waitForSelector(".note-ok", { timeout: 120_000 });
  await full("07-sandbox-generated");
  await C.page.goto(`${ORIGIN}/#/invoices`);
  await C.page.waitForTimeout(2500);
  await full("08-invoices");
  await C.page.goto(`${ORIGIN}/#/overview`);
  await C.page.waitForTimeout(2500);
  await full("09-overview");
  await C.page.goto(`${ORIGIN}/#/pilot`);
  await C.page.waitForTimeout(2500);
  await full("10-pilot");
  // 18 Dec 2026: the pilot's window (30 days, 100 own invoices) on top; the company block never says "null".
  ok(/Day 1 of 30|Dag 1 van 30/.test((await C.page.textContent(".pp-window")) ?? ""), "the pilot page shows the window: day 1 of 30");
  ok(!/\bnull\b/.test((await C.page.textContent("#co")) ?? ""), "the company block holds no 'null'");
  // 18 Dec 2026 (the owner: "send something to the e-mail and it pops up"): an invoice mailed to the company is filed
  // and pops up on the open page, a card that opens it.
  {
    const tid = (await env.sql.first<{ tenant_id: string }>("SELECT tenant_id FROM company_modes WHERE pilot = 1 LIMIT 1"))!.tenant_id;
    const [inv] = generateBatch({ seed: "journey-mail", pack: "mixed", n: 1, today: new Date().toISOString().slice(0, 10) });
    const bytes = sandboxEml(inv!, await sandboxPdf(inv!, "Pilot Co"), "pilot@in.example", "mailed.pdf");
    await env.blobs.put(`t/${tid}/mail/m_journey.eml`, bytes);
    await env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status) VALUES (?, 'm_journey', ?, 'm_journey', ?, ?, 'queued')", [tid, `t/${tid}/mail/m_journey.eml`, bytes.length, new Date().toISOString()]);
    const filed = await fileMail({ sql: env.sql, blobs: env.blobs, engine: env.engine! }, { tenant_id: tid, mail_id: "m_journey" }, 1);
    // Since 22 Dec 2026 (the agreement gate): a company's own invoice waits until its signed agreement is recorded.
    ok(filed.outcome === "waiting", `a mailed invoice waits: no signed agreement is recorded yet (${filed.outcome})`);
  }
  // --- The pilot desk (18 Dec 2026): the button on every pilot page; report, ask Purser, my reports --------------------
  await C.page.click("#helpbtn"); await C.page.click("#fbfab");
  await C.page.waitForSelector("#fbpanel", { timeout: 10_000 });
  await snap(C.page, "10a-desk-report");
  // Nobody at Purser can answer a question without knowing where: the box says so before it is sent (25 Dec 2026).
  ok(/e-mail or phone number/.test((await C.page.getAttribute("#fbx-text", "placeholder")) ?? ""), "the desk says how an answer reaches her");
  await C.page.fill("#fbx-text", "The pilot page is clear, but I missed a back button.");
  const sentNote = C.page.waitForResponse((r) => r.url().endsWith("/v1/feedback") && r.request().method() === "POST", { timeout: 15_000 });
  await C.page.click("#fbx-send");
  const noteRes = await sentNote;
  ok(noteRes.status() === 201 && JSON.parse(noteRes.request().postData() ?? "{}").page === "#/pilot", `the desk files a note with its kind and page (${noteRes.status()} ${noteRes.request().postData()})`);
  await C.page.waitForSelector("#fbpanel .note-ok", { timeout: 10_000 });
  await snap(C.page, "10b-desk-sent");
  await C.page.click("#fbpanel [role=tab][data-k=ask]");
  await snap(C.page, "10c-desk-ask");
  await C.page.click("#fbpanel [role=tab][data-k=mine]");
  await C.page.waitForSelector("#fbpanel .pffb-t", { timeout: 10_000 });
  ok(((await C.page.textContent("#fbpanel .pffb-t")) ?? "").includes("missed a back button"), "My reports shows the note just sent");
  await snap(C.page, "10d-desk-mine");
  await C.page.keyboard.press("Escape");
  ok(!(await C.page.$("#fbpanel")), "Escape closes the desk");
  // --- 5. The first payment: the ready invoice, Pay, why Face ID, the approval passkey, approved and paid ---------------
  await C.page.click("text=Open the invoice");
  await C.page.waitForSelector("#pay .btn", { timeout: 15_000 });
  await full("12-invoice-ready");
  const paying = C.page.waitForResponse((r) => /\/v1\/engine\/invoices\/[^/]+\/pay$/.test(r.url()) && r.request().method() === "POST", { timeout: 30_000 });
  await C.page.click("#pay .btn");
  const paid = await paying;
  ok(paid.status() === 200, `the invoice the pilot page offers for the first payment is filed for approval (${paid.status()}${paid.status() === 200 ? "" : ` ${(await paid.text()).slice(0, 200)}`})`);
  await C.page.waitForSelector("#pay details.about-sign", { timeout: 30_000 });
  ok(((await C.page.textContent("#pay dl.facts dt")) ?? "").trim() === "Amount", `the payment's terms read in the page's language (${((await C.page.textContent("#pay dl.facts dt")) ?? "").trim()})`);
  await C.page.click("#pay details.about-sign > summary");
  await full("13-proposal-why-faceid");
  ok(((await C.page.textContent("#pay .btn")) ?? "").trim() === "Make my passkey for signing", "the first approval starts by setting up approval on this device");
  await C.page.click("#pay .btn");
  await C.page.waitForSelector("text=Ready. You can sign on this device.", { timeout: 20_000 });
  await full("14-approval-set-up");
  const atOnce = /goes out at once after Face ID/.test(await C.page.innerText("#pay"));
  const approving = C.page.waitForResponse((r) => /\/v1\/engine\/proposals\/[^/]+\/approve$/.test(r.url()) && r.request().method() === "POST", { timeout: 30_000 });
  await C.page.click("#pay .btn");
  const approved = (await (await approving).json()) as { status: string; message: string; cooldown_until?: string };
  // Since 22 Dec 2026 a small practice payment goes out at once and every other one waits (src/policy/practiceNow.ts): as the page said before the signature.
  ok(approved.status === "approved" && !approved.cooldown_until === atOnce, `the passkey over the exact terms approved it; it ${atOnce ? "goes out at once" : "waits in the cancel window"}, as the page said (${approved.message.slice(0, 90)})`);
  await C.page.waitForTimeout(1500);
  await full("15-approved");
  await C.page.goto(`${ORIGIN}/#/exit`);
  await C.page.waitForTimeout(2500); await full("16a-exit-raw"); console.log("      exit errors:", realErrors(C.errors).join(" | ").slice(0, 600));
  await C.page.waitForSelector(".xr-meta", { timeout: 15_000 });
  ok(true, "the exit report shows what was measured, though the 30-day programme was never started");
  await full("16-exit");
  ok(realErrors(C.errors).length === 0, `the sandbox pages log no error ${realErrors(C.errors).join(" | ").slice(0, 400)}`);
  // --- No dead zones, in English and Dutch (18 Dec 2026): every step tile opens its page, every desk tab answers -------
  for (const lang of ["en", "nl"] as const) {
    await C.page.evaluate((l) => { try { localStorage.setItem("purser.cloud.language", l); } catch { /* private window */ } }, lang);
    await C.page.goto(`${ORIGIN}/#/pilot`); await C.page.reload(); await C.page.waitForSelector(".pp-trail .pp-tile", { timeout: 20_000 });
    await snap(C.page, `17-${lang}-pilot`);
    const hrefs = await C.page.$$eval(".pp-trail .pp-tile", (as) => as.map((a) => (a as HTMLAnchorElement).getAttribute("href") ?? ""));
    ok(hrefs.length === 5 && hrefs.every((h) => h.startsWith("#/")), `${lang}: five step tiles, each a link (${hrefs.join(" ")})`);
    for (const h of hrefs) {
      await C.page.goto(`${ORIGIN}/${h}`); await C.page.waitForTimeout(1800);
      const dead = await C.page.$("text=/This page did not load|Deze pagina laadde niet|did not load/");
      ok(!dead, `${lang}: ${h} opens`);
    }
    // Discover more: closed at first; opened, four tiles, each opens its page.
    await C.page.goto(`${ORIGIN}/#/pilot`); await C.page.waitForSelector("details.pp-more", { timeout: 15_000 });
    ok(!(await C.page.$eval("details.pp-more", (d) => (d as HTMLDetailsElement).open)), `${lang}: Discover more starts closed`);
    await C.page.click("details.pp-more summary"); await C.page.locator("details.pp-more").scrollIntoViewIfNeeded(); await snap(C.page, `19-${lang}-more`);
    const more = await C.page.$$eval(".pp-more-t", (as) => as.map((a) => (a as HTMLAnchorElement).getAttribute("href") ?? ""));
    ok(more.length === 4, `${lang}: four tiles (${more.join(" ")})`);
    const arch = await C.page.$$eval(".pp-arch a.ar-n", (as) => as.map((a) => a.getAttribute("href") ?? ""));
    ok(arch.length === 7 && arch.every((h) => /^#\/[a-z]+$/.test(h)), `${lang}: the architecture has 7 blocks, each a link (${arch.join(" ")})`);
    // 18 Dec 2026 (the owner: "no letters, clear visuals"): each block is a drawing with a title, no text on the page.
    const blocks = await C.page.$$eval(".pp-arch a.ar-n", (as) => as.map((a) => ({ icon: !!a.querySelector(".ar-i path, .ar-i rect"), title: a.querySelector("title")?.textContent ?? "", text: a.querySelectorAll("text").length })));
    ok(blocks.every((b) => b.icon && b.title.length > 1 && b.text === 0), `${lang}: every block is a drawing with a title and no words (${blocks.map((b) => b.title).join(", ")})`);
    ok(await C.page.$$eval(".pp-arch animateMotion", (m) => m.length) === 6, `${lang}: six dots move along the lines`);
    for (const h of more) { await C.page.goto(`${ORIGIN}/${h}`); await C.page.waitForTimeout(1800); ok(!(await C.page.$("text=/This page did not load|Deze pagina laadde niet/")), `${lang}: ${h} opens`); }
    await C.page.goto(`${ORIGIN}/#/pilot`); await C.page.waitForSelector("#fbfab", { state: "attached", timeout: 15_000 });
    await C.page.click("#helpbtn"); await C.page.click("#fbfab"); await C.page.waitForSelector("#fbpanel");
    for (const k of ["report", "ask", "mine"]) { await C.page.click(`#fbpanel [role=tab][data-k=${k}]`); await C.page.waitForTimeout(500); ok(!!(await C.page.$("#fbpanel .fb-pane")), `${lang}: desk tab ${k} shows`); }
    await snap(C.page, `18-${lang}-desk`);
    await C.page.keyboard.press("Escape");
  }
  ok(realErrors(C.errors).length === 0, `English and Dutch log no error ${realErrors(C.errors).join(" | ").slice(0, 400)}`);
} catch (e) {
  failed++;
  console.log(`FAIL  the journey stopped: ${String(e).slice(0, 400)}`);
} finally {
  await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `pilot journey: ${failed} failed` : "pilot journey: all passed");
process.exit(failed ? 1 : 0);
