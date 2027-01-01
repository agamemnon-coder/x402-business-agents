// Purser Cloud's console in Chromium, end to end, on this machine: a test company (fake data, labelled) set up from its
// starter key with a virtual passkey (Chromium's WebAuthn test authenticator), the runner's test world pushed to it,
// then every page at laptop and phone width. It checks: the passkey first run and sign-in, a supplier name that is
// HTML shows as text, no console or CSP errors, nothing wider than the phone, and an ended session goes back to sign-in.
// That cloud runs no engine, and its page never asks for one. Then the engine pass: a second cloud that runs an engine
// (test money, on its stand-in bank), a company of its own, and an invoice uploaded in the console and watched at work.
// npx tsx test/browser/console.check.ts [screenshot dir]
import { TRY_DEMO_DEFAULTS, withoutPqRequirement } from "../../src/policy/companyDefaults.js";
import { t as tr } from "../../src/ui/i18n.js";
import { createHash, randomBytes } from "node:crypto";
import { approvalChallengeOf } from "../../src/lib/challengeDomain.js";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrowserContext, CDPSession, Page } from "playwright";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { dirBlobs, sqliteSql } from "../../cloud/src/node.js";
import { recordTestAgreement } from "../support/pilotAgreement.js";
import { batchesFor, pushToCloud } from "../../src/cloudsync/client.js";
import { REQUEST_HEADER, signerFromSeed, signRequest } from "../../src/crypto/pqChannelAuth.js";
import { payApInvoice } from "../../src/ap/pay.js";
import { DE, EN, NL } from "../fakes/apInvoices.js";
import { pdfOf } from "../fakes/pdf.js";
import { world } from "../support/rt4World.js";
import { TODAY_WORDS } from "../../cloud/src/consoleToday.js";
import { PAYMENT_WORDS } from "../../cloud/src/consolePayment.js";
import { SIGNIN_WORDS } from "../../cloud/src/consoleSignIn.js";
import { englishIn, visibleTexts } from "./dutchWords.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 8790 + Math.floor(Math.random() * 100);
const ORIGIN = `http://localhost:${PORT}`;
const ADMIN = "console-check-admin-token-not-a-secret";
let failed = 0;
/** An amount as the page writes it in English: "€1,309.00". */
const enMoney = (currency: string, amount: string) => new Intl.NumberFormat("en-IE", { style: "currency", currency }).format(Number(amount));
/** The page's amounts written as the API writes them ("€1,309.00" is EUR 1,309.00), spaces plain, so one check reads both. */
const plain = (s: string) => s.replace(/\u00a0/g, " ").replace(/([€£$])(?=\d)/g, (_m, c: string) => `${{ "€": "EUR", "£": "GBP", $: "USD" }[c]} `);
/** The menu of a company outside a pilot (cloud/src/consolePages.ts NAV_GROUPS), in its order. */
const MENU = ["overview", "invoices", "transactions", "suppliers", "cash", "receivables", "books", "agents", "passports", "tokenisation", "security", "register", "pq", "records", "connections", "settings"];
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

// The runner's test world: one invoice paid, one waiting for the CFO, two waiting for a new supplier.
const now = new Date();
const w = await world(now);
const paidId = await w.add(EN, "bergtex-21.pdf");
await w.pay(paidId);
const second = EN.replaceAll("BTX-2026-21", "BTX-2026-24").replace("Subtotal EUR 1,554.62", "Subtotal EUR 1,100.00").replace("VAT 19% EUR 295.38", "VAT 19% EUR 209.00").replace("Total due EUR 1,850.00", "Total due EUR 1,309.00");
const waitingId = await w.add(second, "bergtex-24.pdf");
const filed = await payApInvoice(w.db, w.awx, waitingId, now);
ok(filed.kind === "proposed", "the second Bergtex invoice is filed for the CFO's Face ID");
await w.add(DE, "lagerhaus.pdf");
await w.add(NL, "zeeland.pdf");

// The cloud, served by its own request handler over SQLite and a folder.
// Since 30 Nov the cloud seals webhook secrets, alert targets and chat hooks with OAUTH_TOKEN_KEY and refuses to store
// them without it (cloud/src/sealedFields.ts), as a deployed Worker without that secret does: a test value, not a secret,
// the same one the vitest setup uses (test/support/fieldSealKey.ts).
process.env.OAUTH_TOKEN_KEY ??= "dml0ZXN0LWZpZWxkLXNlYWwta2V5LW5vdC1zZWNyZXQ=";
const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "console-check-"));
/** A cloud on this machine (SQLite in memory, a folder for blobs), served on a port by its own request handler. */
function cloudEnv(origin: string, blobs: string): CloudEnv {
  return { sql: sqliteSql(":memory:"), blobs: dirBlobs(blobs), sessionSecret: "c".repeat(48), adminTokenSha256: createHash("sha256").update(ADMIN).digest("hex"),
    rpId: "localhost", origin, mailDomain: "in.purser.test", rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 },
    // The Worker's static assets: pdf.js, as npm run cloud:pdfjs copies it.
    asset: async (path) => (path === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : path === "/assets/inter.woff2" ? new Response(readFileSync("src/ui/inter.woff2"), { headers: { "content-type": "font/woff2" } }) : null) };
}
async function serve(env: CloudEnv, port: number) {
  const s = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const r = await handle(new Request(`${env.origin}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), env);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise<void>((r) => s.listen(port, "127.0.0.1", () => r()));
  return s;
}
// The owner's session comes from Chromium, so this names Chromium too: from elsewhere a sensitive route asks for the passkey again (cloud/src/newPlace.ts).
const caller = (origin: string) => async (method: string, path: string, key: string, body?: unknown) => {
  const r = await fetch(`${origin}${path}`, { method, headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "user-agent": "Mozilla/5.0 Chrome/140.0.0.0 Safari/537.36" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, json: await r.json() as Record<string, unknown> };
};
// The cloud of the walk below runs no engine. Its clock can be moved forward (the step-up walk below).
let skewMs = 0;
const env = { ...cloudEnv(ORIGIN, join(dir, "blobs")), now: () => new Date(Date.now() + skewMs) };
const server = await serve(env, PORT);
const call = caller(ORIGIN);
/** A sync request as the runner's client sends it: the body as sent, and the runner's proof over it (x-purser-pq-channel). */
const signedSync = async (method: string, path: string, key: string, body: string) => {
  const r = await fetch(`${ORIGIN}${path}`, { method, body, headers: { authorization: `Bearer ${key}`, "content-type": "application/json", [REQUEST_HEADER]: signRequest({ channel: "cloud-sync", role: "runner", signer: runnerKey, request: { method, path, body } }) } });
  return { status: r.status, json: await r.json() as Record<string, unknown> };
};
const made = await call("POST", "/v1/admin/tenants", ADMIN, { slug: "northwind", name: "Northwind Outdoor (test company)", owner: { display_name: "The CFO" } });
// Its signed agreement is on record, so its own invoices may come in (docs/pilot/agreement-gate.md).
await recordTestAgreement(env.sql, (made.json.tenant as { id: string }).id, new Date());
const starter = made.json.api_key as string;
// The console is English unless a person chose Dutch (12 Nov); the company is set to English all the same, and the
// check turns Dutch near the end through the person's own language, as a person would.
ok((await call("POST", "/v1/company", starter, { language: "en" })).status === 200, "the company's pages can be set to English");


// Chromium with a virtual passkey authenticator (the platform kind: user verification, discoverable credentials).
const require = createRequire(import.meta.url);
const { chromium } = require("playwright") as typeof import("playwright");
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
/**
 * A browser context of its own, in English, with a page, its console errors, every URL it asked for, and its own virtual
 * passkey authenticator (the platform kind: user verification, discoverable credentials). Both clouds use the relying
 * party "localhost", so each company's passkey lives in its own context's authenticator.
 */
async function passkeyContext(): Promise<{ ctx: BrowserContext; page: Page; errors: string[]; urls: string[]; cdp: CDPSession; internal: string }> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: shots ? 2 : 1 });
  const urls: string[] = [];
  ctx.on("request", (r) => urls.push(r.url()));
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(/^Failed to load/.test(m.text()) ? `${m.text()} ${m.location().url}` : m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId: internal } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  return { ctx, page, errors, urls, cdp, internal };
}
/** The invoice as received, drawn: its frame gets the file once it is on screen (console.ts drawPdf), so a person scrolls to it. */
async function pdfDrawn(p: Page) {
  await p.waitForSelector("iframe.pdfframe", { state: "attached", timeout: 20_000 });
  await p.locator("iframe.pdfframe").first().scrollIntoViewIfNeeded();
  await p.frameLocator("iframe.pdfframe").first().locator("canvas").first().waitFor({ timeout: 20_000 });
}
/** A company's first run in the console, from its starter key to the owner's passkey made and signed in (the first run's last step on screen). */
async function firstRun(p: Page, origin: string, slug: string, key: string, snap: (name: string) => Promise<void> = async () => {}) {
  await p.goto(`${origin}/#/start`);
  await p.fill("#start-key", key);
  ok((await p.evaluate(() => document.documentElement.lang)) === "en" && (await p.textContent("h1")) === "Set up your company", "the first run paints in English, with nothing chosen");
  ok(await p.evaluate(() => document.querySelector("ol.stepper li.now")?.getAttribute("aria-current") === "step" && document.querySelectorAll("ol.stepper li").length === 3), "the first run marks the current of its three steps");
  await snap("01-eerste-keer-1-bedrijf");
  await p.check("#terms-ok"); await p.click("#start-go");
  await p.waitForSelector("#start-name");
  // Each stage fades in (a quarter of a second); the screenshot waits for it.
  await p.waitForTimeout(400);
  ok(await p.evaluate(() => { const li = document.querySelectorAll("ol.stepper li"); return li[0]?.className === "done" && !!li[0]?.querySelector("svg") && li[1]?.className === "now"; }), "the first run ticks the step that is done");
  await snap("02-eerste-keer-2-passkey");
  // 5 Dec 2026 (ASVS V8.3.3): no passkey before the privacy notice is accepted; the button waits for the box.
  ok(await p.isDisabled("text=Make my passkey"), "the first run offers no passkey before the privacy notice is accepted");
  await p.check("#privacy-ok");
  await p.click("text=Make my passkey");
  await p.waitForSelector("text=Make the key for my computer", { timeout: 20_000 });
}
// The sign-in (21 Dec 2026, the owner's design): one card in the middle, the mark above it, one quiet line under it. At a
// phone, a laptop and a very wide screen, light and dark: in view without scrolling, one primary action (the passkey),
// nothing wider than the screen, no console or CSP error. No provider is set on this cloud, so none is offered.
// Screenshots (the viewport) when a directory is given: console-signin-<width>-<scheme>.png.
for (const [width, height, scheme] of [[390, 844, "light"], [390, 844, "dark"], [1440, 900, "light"], [1440, 900, "dark"], [2560, 1440, "dark"], [3840, 2160, "light"]] as const) {
  const c = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, deviceScaleFactor: shots && width < 2000 ? 2 : 1 });
  const p = await c.newPage();
  const errs: string[] = [];
  p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  p.on("pageerror", (e) => errs.push(String(e)));
  const tag = `sign-in ${width}x${height} ${scheme}`;
  await p.goto(`${ORIGIN}/#/sign-in`);
  await p.waitForSelector("#passkey");
  await p.waitForTimeout(300);
  const card = await p.locator(".card.auth").boundingBox();
  ok(!!card && card.y >= 0 && card.y + card.height <= height, `${tag}: the card is in view without scrolling`);
  ok(!!card && Math.abs(card.x + card.width / 2 - width / 2) < 2 && card.x >= 16 && card.width <= 520, `${tag}: one card, in the middle (${Math.round(card?.width ?? 0)} px)`);
  ok(await p.evaluate(() => document.documentElement.scrollWidth) <= width, `${tag}: nothing wider than ${width} px`);
  ok(await p.locator(".card.auth .btn.primary").count() === 1 && (await p.textContent("#passkey"))?.trim() === SIGNIN_WORDS.en.passkey, `${tag}: one primary action, the passkey`);
  ok(await p.locator("[id^='oidc-']").count() === 0 && await p.locator(".card.auth .or").count() === 1 && await p.isVisible(".card.auth .or ~ * #pilot-key, .card.auth .or ~ #pilot-key"), `${tag}: a provider that is not set up is not offered; the one other way is the pilot key`);
  ok(!(await p.isVisible("#guest")) && !(await p.isVisible("#slug")), `${tag}: the other ways in are folded`);
  ok(await p.locator(".si-brand .mk svg").count() === 1 && !(await p.isVisible(".apptabs")), `${tag}: the brand's mark, and no menu before the sign-in`);
  if (shots) await p.screenshot({ path: join(shots, `console-signin-${width}-${scheme}.png`) });
  ok(errs.length === 0, `${tag}: no console or CSP errors${errs.length ? `: ${errs.join(" | ")}` : ""}`);
  await c.close();
}

const { ctx, page, errors, urls } = await passkeyContext();
const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true }); };
// The PDF frame's worker keeps a request open in Playwright's count, so "network idle" is waited for briefly, not forever.
const settleOn = async (p: Page) => { await p.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {}); await p.waitForTimeout(250); };
const settle = () => settleOn(page);
const text = async () => (await page.textContent("body")) ?? "";

// First run.
await firstRun(page, ORIGIN, "northwind", starter, shot);
ok((await text()).includes("northwind@in.purser.test"), "the first run shows the inbox address");
await page.click("text=Make the key for my computer");
await page.waitForSelector(".once code");
const cmd = (await page.textContent(".once code")) ?? "";
ok(/^PURSER_CLOUD_URL=http:\/\/localhost:\d+ PURSER_CLOUD_KEY=pck_k\w+_[\w-]+ npm run cloud -- push$/.test(cmd), "the first run gives the one command, with a sync key, once");
const syncKey = /PURSER_CLOUD_KEY=(\S+)/.exec(cmd)![1]!;
// A new company requires the runner's post-quantum proof on every sync request (cloud/src/syncChannel.ts). The runner
// gets its hybrid key as an operator would set it up: a fresh PURSER_CLOUD_CHANNEL_SEED for this run only (32 random
// bytes, never written or printed), whose public half (what `npm run cloud -- channel-key` prints) the owner pins to the
// sync key with POST /v1/keys/{id}/pq-channel, signed in with the passkey.
// The pin is a step-up route (cloud/src/stepUp.ts): with "Ask again before sensitive changes" on, a session needs a
// passkey check under five minutes old. Here the owner signed in with the passkey moments ago and the setting is off (the
// walk checks that below), so no step-up token is due; the step-up walk below sends one when the setting asks for it.
const runnerKey = signerFromSeed(new Uint8Array(randomBytes(32)));
const ownerSession = await page.evaluate(() => (JSON.parse(sessionStorage.getItem("purser.cloud.session") ?? "{}") as { token?: string }).token ?? "");
const syncKeyId = /^pck_(k[A-Za-z0-9]{12})_/.exec(syncKey)![1]!;
const pin = await call("POST", `/v1/keys/${syncKeyId}/pq-channel`, ownerSession, { ed25519: runnerKey.ed25519, ml_dsa_65: runnerKey.ml_dsa_65 });
ok(pin.status === 201, `the owner pins the runner's hybrid key to the sync key (${pin.status})`);
// Without the proof, a sync request with the key is refused; the runner's own requests carry it.
ok((await call("GET", "/v1/sync/state", syncKey)).status === 401, "a sync request without the runner's post-quantum proof is refused");
// The runner pushes with the sync key the first run made (the starter key only makes the first passkey).
await pushToCloud(w.db, { url: ORIGIN, key: syncKey, channel: runnerKey }, now);
// A supplier whose name is HTML, as any runner could push it: the console must show it as text.
const one = (batchesFor(w.db, { audit: { seq: 0, hash: null }, ledger: { entry_id: 0, hash: null }, documents: [] }, { now }).find((b) => Array.isArray(b.invoices) && (b.invoices as unknown[]).length)!.invoices as { id: string; vendor: string; body: Record<string, unknown> }[])[0]!;
const evil = '<img src=x onerror="document.title=\'pwned\'">Evil Supplies';
const evilBody = JSON.stringify({ invoices: [{ ...one, id: "AP-9001", vendor: evil, status: "needs_review", body: { ...one.body, id: "AP-9001", vendor: evil, status: "needs_review", status_words: "Needs a person", invoice_no: "<b>X-1</b>", findings: [{ code: "duplicate", level: "review", detail: "<script>alert(1)</script> looks like an invoice on file" }] } }] });
const push = await signedSync("POST", "/v1/sync", syncKey, evilBody);
ok(push.status === 200, "a supplier name with HTML in it is pushed like any other");
// The screenshot shows the command with its key cut short (it is a throwaway key, but a key all the same).
await page.evaluate(() => { const c = document.querySelector(".once code"); if (c) c.textContent = (c.textContent ?? "").replace(/(pck_k\w{4})\w*_[\w-]+/, "$1…"); });
await settle();
await shot("03-eerste-keer-3-inbox-en-computer");
ok((await text()).includes(tr("en", "cs.starter_gone")), "the first run says the starter key is gone");
ok((await call("GET", "/v1/me", starter)).status === 401, "the starter key stopped working once the owner's passkey existed (red team round 5)");

// Sign out, sign in with the passkey.
await page.click("#acctbtn");
await page.click("#out");
await page.waitForSelector("#passkey");
await settle();
await shot("04-inloggen");
await page.click("#passkey");
await page.waitForSelector(".td-h", { timeout: 20_000 });
await settle();
ok((await text()).includes("Bergtex Textil GmbH") && (await text()).includes(enMoney("EUR", "1309.00")), "Home lists the payment that waits for the CFO: who and how much");
ok(!(await page.isVisible(".card.auth")), "signed in: no sign-in card");
await shot("05-overzicht");
await page.goto(`${ORIGIN}/#/invoices`);
await page.waitForSelector(".row:not(.th)");
await settle();
await shot("06-facturen");
// The "Built on Airwallex" badge's logo (src/ui/builtOn.ts) is the page's own image; no other img, none from a supplier.
ok((await page.$$("img:not(.awx-badge img)")).length === 0 && (await text()).includes('<img src=x onerror="document.title=\'pwned\'">Evil Supplies'), "a supplier name with HTML shows as text, never as markup");
ok(!(await page.title()).includes("pwned"), "no script from a supplier's text ran");

await page.goto(`${ORIGIN}/#/invoices/${encodeURIComponent(paidId)}`);
await page.waitForSelector(".card.paper") /* 14 Nov: the invoice reads as a document; was "What Purser read" */;
await settle();
await shot("07-factuur-detail");
const detail = await text();
ok(detail.includes("IBAN …3000") && !detail.includes("DE89370400440532013000"), "the invoice shows the account masked, never whole");
await page.waitForSelector("iframe.pdfframe");
const pdfFrame = page.frameLocator("iframe.pdfframe");
await pdfDrawn(page);
await settle();
ok(await pdfFrame.locator("canvas").count() >= 1, "the invoice's PDF is drawn on a canvas, in its sandboxed frame");
ok((await page.$$(".pages canvas")).length === 0, "the console page itself parses no supplier PDF (red team round 5)");
const frame = page.frames().find((f) => f.url().endsWith("/pdfview"))!;
const reach = await frame.evaluate(() => {
  const out: string[] = [];
  try { void window.parent.sessionStorage; out.push("parent-storage"); } catch { /* blocked */ }
  try { void window.sessionStorage; out.push("own-storage"); } catch { /* blocked */ }
  try { void window.parent.document; out.push("parent-document"); } catch { /* blocked */ }
  return out;
});
ok(reach.length === 0, `the PDF frame reaches neither the console's session nor its page (${reach.join(", ") || "nothing"})`);
ok(await page.evaluate(() => { try { return (document.querySelector("iframe.pdfframe") as HTMLIFrameElement).contentDocument === null; } catch { return true; } }), "the console cannot reach into the PDF frame either (an opaque origin)");
await shot("16-factuur-met-pdf");
await page.goto(`${ORIGIN}/#/invoices/AP-9001`);
await page.waitForSelector(".card.paper") /* 14 Nov: the invoice reads as a document; was "What Purser read" */;
ok(await page.evaluate(() => { const all = [...document.scripts], own = all.filter((s) => !s.src); return own.length === 2 && all.every((s) => !s.text.includes("alert(1)")) && all.filter((s) => s.src).every((s) => s.src.startsWith(`${location.origin}/assets/portal/`) && s.integrity.startsWith("sha384-")); }) && (await text()).includes("<script>alert(1)</script> looks like"), "a finding's text with a script tag shows as text");

await page.goto(`${ORIGIN}/#/transactions`);
await page.waitForSelector(".rows.tx details");
await settle();
await shot("08-transacties");
await page.goto(`${ORIGIN}/#/books`);
await page.waitForSelector("text=VAT overview");
await settle();
await shot("09-boekhouding");
await page.goto(`${ORIGIN}/#/settings`);
await page.waitForSelector(".set-over .set-or");
await settle();
await shot("10-instellingen");
// 24 Dec 2026: Settings opens on an overview, one row per part; a part opens alone; a search finds in all of them.
const setSeen = () => page.evaluate(() => ({ rows: [...document.querySelectorAll<HTMLElement>(".set-over .set-or")].filter((n) => n.offsetParent).length, open: [...document.querySelectorAll<HTMLElement>(".set-sec")].filter((n) => n.offsetParent).map((n) => n.id), at: document.activeElement?.id, hash: location.hash, y: scrollY }));
const setAll = await setSeen(), setParts = await page.locator(".set-sec").count();
ok(setAll.rows === setParts && setParts >= 12 && setAll.open.length === 0, `Settings opens on its overview: ${setAll.rows} rows for ${setParts} parts, none of them open`);
ok(await page.evaluate(() => document.documentElement.scrollHeight) <= 1400, "the overview of Settings is about one screen");
let setAsks = 0; const setCount = (r: { url(): string }) => { if (r.url().includes("/v1/")) setAsks++; };
page.on("request", setCount);
await page.focus(".set-or[href='#/settings?at=people']"); await page.keyboard.press("Enter");
const setOne = await setSeen();
page.off("request", setCount);
ok(setOne.open.join() === "set-people" && setOne.rows === 0 && setOne.at === "set-people" && setOne.hash === "#/settings?at=people" && setAsks === 0, `a part opens alone, from the keyboard, with the focus on it and no request (${JSON.stringify(setOne)}, ${setAsks} requests)`);
await page.goBack(); await page.waitForFunction(() => (document.querySelector(".set-over") as HTMLElement | null)?.offsetParent);
ok((await setSeen()).open.length === 0 && new URL(page.url()).hash === "#/settings", "Back returns to the overview");
await page.waitForSelector("main .skel", { state: "detached" }); await page.waitForSelector("table.ppl", { state: "attached" });
await page.fill("#set-q", "language"); const setFind = await setSeen();
ok(setFind.open.includes("set-profile") && setFind.open.includes("set-company") && setFind.rows === 0, `a search shows what it finds in every part (${setFind.open.join(", ")})`);
await page.keyboard.press("Escape");
ok((await setSeen()).rows === setParts, "clearing the search brings the overview back");
ok(await page.locator("a.cx-pointer").count() === 0 && await page.locator(".set-danger").count() === 1, "Settings no longer repeats Connections (its own tab) and ends on the danger zone");
// Connections (21 Nov, its own tab): one card per connection with its honest label; where each stands for this company;
// a button only where the console really connects it; the cards that connect below.
// 22 Dec 2026: Connections is a list (one row per product, its status in words); each form opens from its row in its own view.
await page.goto(`${ORIGIN}/#/connections`);
await page.waitForSelector("#connections li.cx-row");
await settle();
ok(await page.$eval("#tabs a[data-tab='connections']", (a) => a.getAttribute("aria-current") === "page"), "Connections is a tab of its own, and the current page");
const cxRows = await page.locator("#connections li.cx-row").count();
ok(cxRows >= 30, `Connections shows a row per product (${cxRows})`);
ok(await page.locator("#connections li.cx-row .cx-st").count() >= cxRows, "every connection row carries its status in words");
ok(await page.locator("#connections .cx-add li.cx-row", { hasText: "Peppol invoices" }).locator(".cx-sts .cx-st", { hasText: "Planned" }).count() === 1, "a planned way in (the Peppol network) says Planned on its product's row");
for (const id of ["claude", "webhook", "chat", "alerts", "integrations"]) ok(await page.locator(`#${id}`).count() === 0, `the overview holds no ${id} form`);
ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Connections: nothing is wider than the screen");
await shot("10c-koppelingen-pagina");
await page.goto(`${ORIGIN}/#/connections/claude`);
await page.waitForSelector("#claude-make");
ok(/\/mcp\/airwallex/.test(await page.innerText("#claude")), "Connect your AI names the read-only Airwallex Code Mode server");
// The signed webhook: an https address, its secret shown once, then on.
await page.goto(`${ORIGIN}/#/connections/webhook`);
await page.waitForSelector("#hook-url");
await page.fill("#hook-url", "https://hooks.example.com/purser");
await page.click("#hook-save");
await page.waitForSelector("#webhook .once code");
ok(/^whsec_/.test((await page.textContent("#webhook .once code")) ?? "") && /hooks\.example\.com/.test(await page.innerText("#webhook")), "Connections, Signed webhook: the secret is shown once, the host is shown");
// A row's Set up opens the form that connects it, in its own view.
await page.goto(`${ORIGIN}/#/connections`);
await page.waitForSelector("#connections li.cx-row");
await page.fill("#connections input.cx-q", "Slack and Microsoft Teams");
await page.locator("#connections li.cx-row", { hasText: "Slack and Microsoft Teams messages" }).locator(".cx-act .btn").click();
await page.waitForSelector("#chat");
ok(new URL(page.url()).hash === "#/connections/chat", "a row's Set up opens its form at #/connections/chat");
// What a card warns about stands above the rows, in the card's own words, and opens that card's part.
const setWarn = page.locator(".set-warn").first(), setTold = await page.evaluate(() => document.querySelector("#set-passkeys .note-warn")?.textContent ?? null);
ok((await setWarn.count()) > 0 === (setTold !== null), `the overview warns when, and only when, the passkeys card does (${setTold})`);
if (setTold) { await setWarn.click(); ok((await setSeen()).open.join() === "set-passkeys" && (await page.locator("#set-passkeys").innerText()).includes(setTold), "the warning opens Passkeys and keys, where it is explained"); }
await page.goto(`${ORIGIN}/#/settings?at=offboarding`);
// Close and offboard (cloud/src/offboardingView.ts): on the owner's Settings, its four steps, the export first and the
// rest closed until their turn. Nothing is pressed: offboarding would close this test company.
await page.waitForSelector("#offboarding");
const offHeads = await page.locator("#offboarding h2").allTextContents();
ok(offHeads.length === 5 && offHeads[0] === tr("en", "cs.off.title") && offHeads[4] === tr("en", "cs.off.step4_h"), `Settings shows the owner "Close and offboard the company" with its four steps (${offHeads.join(" | ")})`);
const offState = await page.evaluate(() => ["off-export", "off-confirm", "off-passkey", "off-go"].map((id) => (document.getElementById(id) as HTMLButtonElement | HTMLInputElement | null)?.disabled));
ok(JSON.stringify(offState) === JSON.stringify([false, true, true, true]), `offboarding opens with the export only; the address, the passkey and the request wait (${JSON.stringify(offState)})`);
ok((await page.getAttribute("#offboarding a", "href"))?.endsWith("/privacy") ?? false, "offboarding links /privacy");
if (shots) await page.locator("#offboarding").screenshot({ path: join(shots, "10b-offboarding.png") });
// An invite: one-time link and its QR code, which a phone's camera reads as exactly that link.
await page.goto(`${ORIGIN}/#/settings?at=people`);
await page.waitForSelector("table.ppl");
await page.fill('input[placeholder="Name"]', "Fleur (test person)");
await page.click("text=Add and invite");
await page.waitForSelector("img.qr");
await settle();
const link = (await page.textContent("#invite-link")) ?? "";
const inviteLink = new URL(link);
const q = new URLSearchParams(inviteLink.hash.slice("#/enrol?".length));
ok(inviteLink.origin === ORIGIN && inviteLink.hash.startsWith("#/enrol?") && [...q.keys()].sort().join(",") === "e,k,l", "an invite is a one-time link to this console, its secret after the #, naming no company (red team round 5)");
const { PNG } = require("pngjs") as typeof import("pngjs");
const jsQR = require("jsqr") as typeof import("jsqr").default;
const png = PNG.sync.read(await (await page.$("img.qr"))!.screenshot());
const read = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
ok(read?.data === link, "the invite's QR code reads as exactly the link");
// The screenshot shows the link with its secret cut short (a throwaway test enrolment, but a secret all the same).
await page.evaluate(() => { const c = document.querySelector("#invite-link"); if (c) c.textContent = (c.textContent ?? "").replace(/(&k=)[^&]+/, "$1…"); });
await page.evaluate(() => window.scrollTo(0, 0));
await shot("17-uitnodigen");
// The invited person opens the link: the secret leaves the address bar at once, and the server names the company.
const guest = await ctx.newPage();
await guest.goto(link);
await guest.waitForSelector("text=You're invited to");
ok(new URL(guest.url()).hash === "#/enrol", "the invite's secret is cleared from the address bar on opening (red team round 5)");
const guestText = (await guest.textContent("body")) ?? "";
ok(guestText.includes("Northwind Outdoor (test company)") && guestText.includes("Fleur (test person)"), "the invite page shows the company and person the server says the secret is for");
await guest.close();
// A person's passkeys, and the company's last owner passkey cannot be removed.
page.on("dialog", (d) => { void d.accept(); });
await page.click("tr:has-text(\"The CFO\") >> text=Passkeys");
await page.waitForSelector("#passkeys li");
ok((await page.$$("#passkeys li")).length === 1, "Settings lists the owner's one passkey");
await page.click("#passkeys >> text=Remove");
await page.waitForSelector("text=last owner passkey");
ok(true, "the company's last owner passkey cannot be removed");
await page.goto(`${ORIGIN}/#/connections/alerts`);
// Alerts (Connections, Alerts): an e-mail address added is shown masked, never whole (WhatsApp is not offered, 14 Nov). Then, with "Ask again" switched on
// and six minutes on by the cloud's clock, the sign-in no longer counts as a fresh passkey check: adding an address asks the passkey again (the virtual
// authenticator answers), and the console sends the request once more with the step-up token.
await page.waitForSelector("#alerts");
ok(!(await page.locator("#alert-channel option").allTextContents()).some((o) => /whatsapp/i.test(o)), "Settings, Alerts offers e-mail, Slack and Teams, not WhatsApp");
await page.selectOption("#alert-channel", "email");
await page.fill("#alert-target", "alerts@example.com");
await page.click("#alert-add");
await page.waitForSelector("#alerts >> text=a***@example.com");
ok(!((await page.textContent("#alerts")) ?? "").includes("alerts@example.com"), "Settings, Alerts shows an e-mail address masked, never whole");
// 5 Dec 2026 (ASVS A4f): "Ask again before sensitive changes" is on by default; no switch to flip.
await page.goto(`${ORIGIN}/#/settings?at=security`);
await page.waitForSelector("#step-up");
ok(await page.isChecked("#step-up"), "Settings, Security: \"Ask again before sensitive changes\" is on by default");
await page.goto(`${ORIGIN}/#/connections/alerts`);
await page.waitForSelector("#alert-channel");
skewMs = 6 * 60_000;
const stepUps: string[] = [];
page.on("request", (r) => { if (r.url().includes("/v1/auth/step-up")) stepUps.push(r.url()); });
await page.selectOption("#alert-channel", "email");
await page.fill("#alert-target", "cfo@example.com");
await page.click("#alert-add");
await page.waitForSelector("#alerts >> text=c***@example.com");
ok(stepUps.length === 2, `a sensitive setting after five minutes asks for the passkey again, and then goes through (${stepUps.length} step-up calls)`);
skewMs = 0;
await page.evaluate(() => window.scrollTo(0, 0));

// The phone.
await page.setViewportSize({ width: 390, height: 844 });
for (const [hash, name, wait] of [["#/overview", "11-telefoon-overzicht", ".td-r"], ["#/invoices", "12-telefoon-facturen", ".row:not(.th)"], [`#/invoices/${encodeURIComponent(paidId)}`, "18-telefoon-factuur-met-pdf", "iframe.pdfframe"], ["#/transactions", "14-telefoon-transacties", ".rows.tx details"], ["#/books", "13-telefoon-boekhouding", ".balance .bsc"], ["#/settings", "15-telefoon-instellingen", "text=API keys"]] as const) {
  await page.goto(`${ORIGIN}/${hash}`);
  await page.waitForSelector(wait);
  if (wait === "iframe.pdfframe") await pdfDrawn(page);
  await settle();
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(wide <= 0, `${hash} at 390 px: nothing wider than the phone (${wide} px over)`);
  // 22 Dec 2026: the ledger check of Purser's own recorded run is the demo company's; a company's own books never show it as theirs.
  if (hash === "#/books") ok(await page.locator(".t0close").count() === 0 && await page.locator(".balance .bsc .ast.active").count() >= 1, "a company's own books: its own balance sheet, balanced, and not the check of Purser's recorded run");
  await shot(name);
}
// The invite on the phone.
await page.goto(`${ORIGIN}/#/settings?at=people`);
await page.waitForSelector("#people table.ppl");
await page.fill('input[placeholder="Name"]', "Sam (test person)");
await page.click("text=Add and invite");
await page.waitForSelector("img.qr");
await settle();
ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, "the invite at 390 px: nothing wider than the phone");
await page.evaluate(() => { const c = document.querySelector("#invite-link"); if (c) c.textContent = (c.textContent ?? "").replace(/(&k=)[^&]+/, "$1…"); document.querySelector("img.qr")?.scrollIntoView({ block: "center" }); });
if (shots) await page.screenshot({ path: join(shots, "19-telefoon-uitnodigen.png") });

// A person's own language: Dutch for them while the company stays English, with Dutch amounts; then back to the company's.
await page.setViewportSize({ width: 1440, height: 1000 });
await page.goto(`${ORIGIN}/#/settings?at=my-language`);
await page.locator('label:has-text("My language") + select').selectOption("nl");
await page.waitForSelector(`label:has-text("${tr("nl", "cs.language_mine")}")`, { timeout: 20_000 });
ok((await page.evaluate(() => document.documentElement.lang)) === "nl", "a person who chooses Dutch gets the console in Dutch");
await page.goto(`${ORIGIN}/#/overview`);
await page.waitForSelector(`.td-sheet .td-l:text-is("${TODAY_WORDS.nl.sh_sign}")`, { timeout: 20_000 });
await settle();
const nlText = await page.innerText("main");
ok(nlText.includes(TODAY_WORDS.nl.sh_sign) && !/\b(Overview|To sign|Waits for your signature|Held|Ready to send|Invoices|Waits for|Supplier|Overdue|Blocked|Sign out)\b/.test(nlText), "the Dutch overview has no English words");
ok(/€\s?\d{1,3}(\.\d{3})*,\d{2}/.test(nlText), "amounts are written the Dutch way (€ 1.309,00)");
// No raw message keys on a Dutch page (the console once showed nav.invoices, ov.tile.open and test.label as words).
// What a person reads: the page's text without its scripts and styles (20 Nov: Ask Purser's button script, inlined at the
// end of the console's script, reads "st.nonce = nonce", which is code, not a message key).
const rawKeys = await page.evaluate(() => { const b = document.body.cloneNode(true) as HTMLElement; b.querySelectorAll("script,style,template").forEach((n) => n.remove()); return b.textContent ?? ""; }).then((t) => t.split(/\s+/).filter((w) => /^[a-z]+(\.[a-z0-9_]+)+$/.test(w) && !/\.(js|pdf|csv|json|eml|com|nl|io|ai|test)$/.test(w)));
ok(rawKeys.length === 0, `no raw message keys on the Dutch console${rawKeys.length ? ` (found ${rawKeys.slice(0, 5).join(", ")})` : ""}`);
await shot("19-overzicht-nederlands");
// The Dutch books and settings (screenshot pass, 9 November): no English left in the journal, the VAT overview or the
// key names, a role or status pill on one line, no "nothing this quarter" above input VAT, the nav on a phone in view.
await page.goto(`${ORIGIN}/#/books`);
await page.waitForSelector(`text=${tr("nl", "cs.vat_overview")}`, { timeout: 20_000 });
await page.waitForSelector("text=#1", { timeout: 20_000, state: "attached" });
await page.evaluate(() => { for (const d of document.querySelectorAll<HTMLDetailsElement>("#view details.door, #view details.cx-door")) d.open = true; });
await settle();
const booksText = await page.innerText("main");
ok(!/\(received\)|Transfer fee|balance before the run|sandbox test money|\binvoice\b/.test(booksText), "the Dutch journal has no English entries");
ok(!(booksText.includes(tr("nl", "cs.nothing_quarter")) && !/5b[^\n]*€\s?0,00/.test(booksText)), "the VAT overview never says 'nothing this quarter' above input VAT");
await page.goto(`${ORIGIN}/#/settings?at=keys`);
await page.waitForSelector(`#keys h2:has-text("${tr("nl", "cs.api_keys")}")`, { timeout: 20_000 });
await page.waitForSelector("text=runner", { timeout: 20_000 });
await settle();
const setText = await page.innerText("main");
ok(!/first owner's passkey only|runner \(sync\)/.test(setText), "the Dutch settings name Purser's own keys in Dutch");
// Moneybird on the runner (docs/moneybird.md), on the Connections page: this test world never synced to an ERP, so
// Moneybird reads "niet gekoppeld".
await page.goto(`${ORIGIN}/#/connections/integrations`);
await page.waitForSelector("#integrations dl", { timeout: 20_000 });
await settle();
const ints = await page.innerText("#integrations");
ok(ints.includes(tr("nl", "cs.int.title")) && ints.includes("Moneybird") && ints.includes(tr("nl", "cs.int.status.not_connected")) && ints.includes(tr("nl", "cs.int.how")), "the Dutch settings show the Koppelingen card: Moneybird, niet gekoppeld, and how to connect it");
if (shots) await page.locator("#integrations").screenshot({ path: join(shots, "16-koppelingen.png") });
const tallPills = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".pill")].filter((p) => p.getBoundingClientRect().height > 32).map((p) => p.textContent));
ok(tallPills.length === 0, `every role and status pill stays on one line${tallPills.length ? ` (${tallPills.join(", ")})` : ""}`);
{
  const was = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await settle();
  const off = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("nav.tabs a")].filter((a) => a.getBoundingClientRect().right > window.innerWidth + 0.5).map((a) => a.textContent));
  ok(off.length === 0, `at 390 px every page in the nav is in view${off.length ? ` (cut: ${off.join(", ")})` : ""}`);
  if (was) await page.setViewportSize(was);
}
if (shots) {
  const was = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await settle();
  await shot("19b-overzicht-nederlands-telefoon");
  if (was) await page.setViewportSize(was);
}
await page.goto(`${ORIGIN}/#/settings?at=my-language`);
await page.locator(`label:has-text("${tr("nl", "cs.language_mine")}") + select`).selectOption("");
await page.waitForSelector('label:has-text("My language")', { timeout: 20_000 });
ok((await page.evaluate(() => document.documentElement.lang)) === "en", "following the company again brings its English back");

// An ended session goes back to sign-in, with a word about why.
await page.evaluate(() => { const k = "purser.cloud.session"; const s = JSON.parse(sessionStorage.getItem(k) ?? "{}"); s.exp = Date.now() + 60_000; s.token = "pcs.expired.token"; sessionStorage.setItem(k, JSON.stringify(s)); });
await page.goto(`${ORIGIN}/#/invoices`);
await page.waitForSelector("text=Your sign-in ended");
ok(true, "a session the cloud no longer takes goes back to sign-in, saying why");
await page.setViewportSize({ width: 1440, height: 1000 });

// 401 (an ended session) and 409 (the last owner passkey refused) are answers the check asks for, not errors.
// A 403 is the step-up walk's own first answer (step_up_required), which the console turns into a passkey check.
ok(errors.filter((e) => !/(401 \(Unauthorized\)|409 \(Conflict\))/.test(e) && !(stepUps.length && /403 \(Forbidden\)/.test(e))).length === 0, `no console or CSP errors${errors.length ? ` (${errors.join(" | ")})` : ""}`);
ok(urls.length > 0 && !urls.some((u) => new URL(u).pathname.startsWith("/v1/engine")), "a cloud with no engine: its console never asked for one (no /v1/engine request)");
await ctx.close();
server.close();

// --- The engine pass ------------------------------------------------------------------------------------------------
// A second cloud that runs an engine (cloud/src/engine/node.ts: test money on a stand-in bank inside Purser), with its
// own database, blobs and port, and a company of its own (an engine starts its ledger at AP-0001, which would collide
// with the test world's invoices above). Its own browser context holds its own passkey. The steps are functions over
// one EnginePass, so the next ones (pay, the approval passkey, approve) follow the upload in the same form.
interface EnginePass { origin: string; page: Page; errors: string[]; settle(): Promise<void>; invoiceId: string; pdf: Buffer }
async function enginePass() {
  const port = PORT + 100;
  const origin = `http://localhost:${port}`;
  const envE = cloudEnv(origin, join(dir, "engine-blobs"));
  envE.engine = nodeEngines({ sql: envE.sql, blobs: envE.blobs, rpId: "localhost", companyDefaults: { label: "a browser check's own values (test money), not Purser Cloud's defaults", values: withoutPqRequirement(TRY_DEMO_DEFAULTS.values) }, origin });
  const serverE = await serve(envE, port);
  const callE = caller(origin);
  const madeE = await callE("POST", "/v1/admin/tenants", ADMIN, { slug: "harbour", name: "Harbour Tools (test company)", owner: { display_name: "The CFO" } });
  await recordTestAgreement(envE.sql, (madeE.json.tenant as { id: string }).id, new Date());
  ok(madeE.status === 201 && (await callE("POST", "/v1/company", madeE.json.api_key as string, { language: "en" })).status === 200, "engine pass: a company of its own on a cloud that runs an engine, in English");
  const { ctx: ctxE, page: p, errors: errs, cdp: cdpE, internal: internalE } = await passkeyContext();
  await firstRun(p, origin, "harbour", madeE.json.api_key as string);
  const E: EnginePass = { origin, page: p, errors: errs, settle: () => settleOn(p), invoiceId: "", pdf: await pdfOf(EN) };
  await engineEmpty(E);
  await engineUpload(E);
  const proposal = await enginePay(E);
  await engineSetUp(E);
  await engineApprove(E, proposal);
  await engineProof(E);
  await engineWhy(E);
  await engineArchive(E);
  await engineClaude(E);
  await engineSecondKey(E, cdpE, internalE);
  await engineStop(E);
  ok(errs.length === 0, `engine pass: no console or CSP errors${errs.length ? ` (${errs.join(" | ")})` : ""}`);
  await ctxE.close();
  await engineGuestArchive(origin);
  serverE.close();
}

/**
 * Review, 13 Nov (the live purser-try runs an engine): a guest, who has none, opened #/archive and read "Could not load
 * this page: no such route", GET /v1/engine/vault having answered 404 with an error in the console. The page now asks
 * the engine first: the guest reads why there is no archive, with a way back, and the vault is never asked.
 */
async function engineGuestArchive(origin: string) {
  const c = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await c.newPage();
  const errors: string[] = [], vault: string[] = [];
  p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  p.on("request", (r) => { if (r.url().includes("/v1/engine/vault")) vault.push(r.url()); });
  await p.goto(`${origin}/#/sign-in`);
  await p.click("details.lost summary");
  await p.click("#guest");
  // 21 Nov (Max): a guest lands on the Overview (was: Invoices, Waits for Face ID, 15 Nov).
  await p.waitForURL(/#\/overview$/, { timeout: 20_000 });
  // Drawn before moving on (its heading): a late page would land on the next one.
  await p.waitForSelector(".td-h", { timeout: 20_000 });
  await p.goto(`${origin}/#/archive`);
  await p.waitForSelector("text=kept by Purser's engine", { timeout: 10_000 }).catch(() => {});
  const text = (await p.textContent("main")) ?? "";
  ok(/kept by Purser's engine/.test(text) && !/Could not load/.test(text) && vault.length === 0 && errors.length === 0, `engine cloud, guest: #/archive says the archive needs the engine, asks the vault nothing, no console error${errors.length ? ` (${errors.join(" | ")})` : ""} (vault reads ${vault.length}: ${text.replace(/\s+/g, " ").slice(0, 160)})`);
  await c.close();
}

/**
 * A second key for high-risk payments (src/policy/secondKey.ts), with two of Chromium's virtual authenticators on one
 * page: the internal one (the platform passkey, Face ID) and a USB one (a cross-platform security key). The owner adds the
 * security key in Settings, Security; sets the rule (at or above EUR 1000.00) with Face ID; then a EUR 1,309.00 invoice
 * waits on Face ID alone, the page says why and asks for the key, and it is approved once the key signs the same terms.
 */
async function engineSecondKey(E: EnginePass, cdp: CDPSession, internal: string) {
  const p = E.page;
  const { authenticatorId: usb } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "usb", hasResidentKey: false, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  // A person touches one authenticator at a time: Face ID on the phone, or the key in the USB port. Only the one in use
  // answers (with two answering at once, Chromium's virtual environment ends the request).
  const touch = async (which: "face" | "key") => {
    await cdp.send("WebAuthn.setAutomaticPresenceSimulation", { authenticatorId: internal, enabled: which === "face" });
    await cdp.send("WebAuthn.setAutomaticPresenceSimulation", { authenticatorId: usb, enabled: which === "key" });
  };
  await touch("key");
  await p.goto(`${E.origin}/#/settings?at=security`);
  // Each seldom-needed setting stands behind its own line: opened by its name, as a person does.
  await p.click(".set-fold:has(#add-key) > summary");
  await p.click(".set-fold:has(#second-key-eur) > summary");
  await p.waitForSelector("#add-key");
  ok(await p.isChecked("#step-up"), "second key: Settings, Security shows \"Ask again before sensitive changes\" on by default");
  await p.click("#add-key");
  await p.waitForSelector("#security .note-ok", { timeout: 20_000 });
  const onUsb = (await cdp.send("WebAuthn.getCredentials", { authenticatorId: usb })).credentials;
  ok(onUsb.length === 1 && /Security key added/.test((await p.textContent("#security")) ?? ""), `second key: "Add a security key" registers a credential on the USB authenticator (${onUsb.length})`);
  await touch("face");
  await p.fill("#second-key-eur", "1000.00");
  await p.click("#second-key-save");
  // The change itself first, from and to; Face ID only on the next press.
  await p.waitForSelector("#change-sign", { timeout: 20_000 });
  ok(/1,?000\.00/.test((await p.textContent("#security")) ?? ""), "second key: the change is on the screen before Face ID is asked for");
  await p.click("#change-sign");
  await p.waitForSelector("#security :is(.note-ok, .note-bad):has-text('Saved'), #security .note-bad", { timeout: 20_000 }).catch(() => {});
  const saved = (await p.textContent("#security")) ?? "";
  ok(saved.includes("Saved: approved with your Face ID."), `second key: the rule (at or above EUR 1000.00) is saved with the CFO's Face ID (${saved.slice(saved.indexOf("Show the change"), saved.indexOf("Show the change") + 200)})`);
  await p.goto(`${E.origin}/#/invoices`);
  await p.waitForSelector("#eng-file", { state: "attached" });
  const big = EN.replaceAll("BTX-2026-21", "BTX-2026-24").replace("Subtotal EUR 1,554.62", "Subtotal EUR 1,100.00").replace("VAT 19% EUR 295.38", "VAT 19% EUR 209.00").replace("Total due EUR 1,850.00", "Total due EUR 1,309.00");
  await p.setInputFiles("#eng-file", { name: "bergtex-BTX-2026-24.pdf", mimeType: "application/pdf", buffer: await pdfOf(big) });
  await p.waitForSelector("#view .note-ok", { timeout: 30_000 });
  const id = /as (AP-\d+)\./.exec((await p.textContent("#view .note-ok")) ?? "")?.[1] ?? "";
  await p.goto(`${E.origin}/#/invoices/${id}`);
  await p.waitForSelector("#pay .btn");
  await p.click("#pay .btn");
  await p.waitForSelector("#pay >> text=High-risk: amount at or above EUR 1000.00", { timeout: 20_000 });
  ok((await p.textContent("#pay .btn"))?.trim() === "Sign with Face ID", "second key: a high-risk payment says why before anything is signed, and asks for Face ID first");
  const signs = async (authenticatorId: string) => (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials.reduce((n, c) => n + c.signCount, 0);
  const usbBefore = await signs(usb);
  await p.click("#pay .btn");
  await p.waitForSelector("#pay >> text=Touch your security key", { timeout: 20_000 });
  ok(/Touch your security key\./.test((await p.textContent("#pay")) ?? "") && !/\bPaid on\b/.test((await p.textContent(".dhead .dst")) ?? ""), "second key: on Face ID alone the payment keeps waiting, and the page asks for the security key");
  ok(await signs(usb) === usbBefore, "second key: the security key has not signed yet");
  await touch("key");
  await p.click("#pay .btn");
  await p.waitForSelector("#pay .note-ok", { timeout: 30_000 });
  ok(/^You signed this payment/.test((await p.textContent("#pay .note-ok")) ?? "") && await signs(usb) > usbBefore, "second key: approved once the security key on the USB authenticator signed the same terms");
  await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId: usb });
  await cdp.send("WebAuthn.setAutomaticPresenceSimulation", { authenticatorId: internal, enabled: true });
}

/**
 * "Stop all payments" (src/policy/personStop.ts), from the top bar's button on any page: it works at once, with the
 * session; the dialog closes when the page changes; a banner on every page; starting again is signed with the passkey,
 * and nothing starts while that signature is still out.
 */
async function engineStop(E: EnginePass) {
  const p = E.page;
  const stopOn = async () => !!(await apiAs(E, "/v1/engine")).person_stop;
  // The engine does not answer (review of 22 Dec 2026, finding 8): the stop button stays and says so; once it answers, the
  // same button brings the real card. A fresh load, so the page has nothing in memory.
  const engine = `${E.origin}/v1/engine`, errorsBefore = E.errors.length;
  await p.route(engine, (r) => r.abort());
  await p.goto(`${E.origin}/#/invoices`);
  await p.reload();
  await p.waitForSelector("#stopbtn:not([hidden])", { timeout: 20_000 });
  await p.click("#stopbtn");
  await p.waitForSelector("#stopdlg #estop-again", { timeout: 20_000 });
  ok(/did not answer/.test((await p.textContent("#stopdlg")) ?? "") && await p.isHidden("#stopbar"), "stop all payments: without an answer the button stays, and it says so, neither running nor stopped");
  await engineShot(E, "03-emergency-stop-no-answer", 390, "light");
  await p.unroute(engine);
  // The browser's own line for each aborted request is what this step asked for, not an error of the page.
  E.errors.splice(errorsBefore, E.errors.length, ...E.errors.slice(errorsBefore).filter((e) => !/ERR_FAILED/.test(e)));
  await p.click("#stopdlg #estop-again");
  await p.waitForSelector("#stopdlg #estop-ask", { timeout: 20_000 });
  ok(/Payments are running/.test((await p.textContent("#stopdlg")) ?? ""), "stop all payments: once the engine answers, Try again brings the real card");
  // The dialog that is open now closes when the page changes.
  await p.evaluate(() => { location.hash = "#/overview"; });
  await p.waitForSelector("#stopdlg", { state: "detached", timeout: 5_000 });
  ok(!(await stopOn()), "stop all payments: the dialog closes when the page changes, and nothing has stopped");
  await p.goto(`${E.origin}/#/settings?at=estop`);
  await p.waitForSelector("#estop #estop-ask", { timeout: 20_000 });
  const card = (await p.textContent("#estop")) ?? "";
  ok(/Payments are running/.test(card) && /Stopping works at once/.test(card) && (await p.textContent("#estop-ask"))?.trim() === "Stop all payments", `stop all payments: Settings shows the state, says stopping works at once, and offers the button (${card.slice(0, 200)})`);
  ok(await p.evaluate(() => getComputedStyle(document.querySelector("#estop-ask")!).backgroundColor !== getComputedStyle(document.querySelector("#estop")!).backgroundColor), "stop all payments: the button is filled, not a plain link");
  ok(await p.isHidden("#stopbar"), "stop all payments: no banner while payments run");
  await p.click("#estop-ask");
  ok(await p.isVisible("#estop-yes") && /Starting again needs Face ID/.test((await p.textContent("#estop .estop-confirm")) ?? ""), "stop all payments: a confirm step first, which says starting again needs Face ID");
  await p.click("#estop-no");
  ok(await p.isVisible("#estop-ask") && await p.isHidden("#estop-yes") && !(await stopOn()), "stop all payments: Cancel leaves everything as it was");
  await p.click("#estop-ask");
  await p.click("#estop-yes");
  await p.waitForSelector("#stopbar:not([hidden])", { timeout: 20_000 });
  await p.waitForFunction(() => /Start payments again/.test(document.querySelector("#estop-ask")?.textContent ?? ""));
  const stopped = (await p.textContent("#estop")) ?? "";
  ok(await stopOn() && /Payments are stopped/.test(stopped) && /Stopped by /.test(stopped) && /Was this not you\?/.test(stopped), `stop all payments: stopped at once, with who and when, and "Was this not you?" (${stopped.slice(0, 260)})`);
  await engineShot(E, "03a-stopped-settings", 1440, "light");
  await p.goto(`${E.origin}/#/invoices`);
  await p.waitForTimeout(800);
  ok(await p.isVisible("#stopbar"), "stop all payments: the banner stays on the other pages");
  await engineShot(E, "03-emergency-stop", 390, "light");
  await p.goto(`${E.origin}/#/settings?at=estop`);
  await p.waitForSelector("#estop #estop-ask", { timeout: 20_000 });
  // The signature held back for a moment: filed and signed, payments have not started yet.
  let release: () => void = () => {};
  const held = new Promise<void>((r) => { release = r; });
  await p.route("**/v1/engine/proposals/*/approve", async (r) => { await held; await r.continue(); });
  await p.click("#estop-ask");
  const signed = p.waitForRequest((r) => /\/v1\/engine\/proposals\/[^/]+\/approve$/.test(r.url()));
  await p.click("#estop-yes");
  await signed;
  ok(await stopOn() && await p.isVisible("#stopbar"), "stop all payments: signed but not yet approved, payments have not started");
  release();
  await p.waitForSelector("#stopbar", { state: "hidden", timeout: 20_000 });
  await p.unroute("**/v1/engine/proposals/*/approve");
  ok(!(await stopOn()), "stop all payments: started again with the passkey, the banner gone");
  // Stopped once more, to see the next step without an answer.
  await p.waitForFunction(() => /Stop all payments/.test(document.querySelector("#estop-ask")?.textContent ?? ""));
  await p.click("#estop-ask");
  await p.click("#estop-yes");
  await p.waitForFunction(() => /Start payments again/.test(document.querySelector("#estop-ask")?.textContent ?? ""));
  // The engine falls silent right after the signature: the card says what was signed, never that nothing changed.
  const errorsNow = E.errors.length;
  await p.route("**/v1/engine/proposals/*/approve", async (r) => { const done = await r.fetch(); await p.route(engine, (x) => x.abort()); await r.fulfill({ response: done }); });
  await p.click("#estop-ask");
  await p.click("#estop-yes");
  await p.waitForSelector("#estop #estop-again", { timeout: 20_000 });
  const dark = (await p.textContent("#estop")) ?? "";
  ok(/Payments run again/.test(dark) && !/nothing was changed/i.test(dark) && await p.isHidden("#stopbar"), `stop all payments: started again, then no answer: the card says they run again and that the state now is not read (${dark.slice(0, 200)})`);
  await engineShot(E, "03-emergency-stop-signed-no-answer", 390, "light");
  await p.unroute("**/v1/engine/proposals/*/approve");
  await p.unroute(engine);
  E.errors.splice(errorsNow, E.errors.length, ...E.errors.slice(errorsNow).filter((e) => !/ERR_FAILED/.test(e)));
  await p.click("#estop #estop-again");
  await p.waitForSelector("#estop #estop-ask", { timeout: 20_000 });
  ok(/Payments are running/.test((await p.textContent("#estop")) ?? ""), "stop all payments: once the engine answers, the real card is back, running");
}

/**
 * A company with nothing in it yet (21 Nov, the walk as a new company): the overview offers four first steps, and no page
 * shows "null", "undefined", "NaN" or "Invalid Date" (the overview read "nullnull" and "since Invalid Date", the books
 * "null" twice, the Airwallex tab "null" once).
 */
async function engineEmpty(E: EnginePass) {
  const p = E.page;
  const leaks = () => p.evaluate(() => { const w = document.createTreeWalker(document.querySelector("main")!, NodeFilter.SHOW_TEXT); const o: string[] = []; let x: Node | null;
    while ((x = w.nextNode())) { const d = (x.textContent ?? "").trim(); if (/^(null|undefined|NaN)$|Invalid Date|nullnull/.test(d)) o.push(d); } return o; });
  await p.goto(`${E.origin}/#/overview`);
  await p.waitForSelector(".startc a.st-step");
  ok(await p.locator(".startc a.st-step").count() === 4 && await p.locator(".startc a[href='#/connections']").count() === 1, "a new company's overview offers four first steps, one of them Connections");
  for (const page of ["overview", "books", "airwallex", "transactions", "connections", "settings"]) {
    await p.goto(`${E.origin}/#/${page}`);
    await p.waitForTimeout(1200);
    await E.settle();
    const bad = await leaks();
    ok(bad.length === 0, `a new company's ${page} shows no "null", "undefined" or "Invalid Date"${bad.length ? ` (${bad.join(" | ")})` : ""}`);
  }
}

/** Connections, Connect your AI: the owner makes a token that may propose; it is shown once, with the Claude Code command. */
async function engineClaude(E: EnginePass) {
  const p = E.page;
  await p.goto(`${E.origin}/#/connections/claude`);
  await p.waitForSelector("#claude-make");
  ok((await p.textContent("#claude .once code")) === `${E.origin}/mcp`, "Connect Claude: the page shows Purser's /mcp address");
  await p.fill("#claude-name", "Claude (finance)");
  await p.check("#claude-propose");
  await p.click("#claude-make");
  await p.waitForSelector("#claude ul.tokens li");
  const shown = (await p.locator("#claude .once code.cmd").allTextContents()).join(" ");
  ok(/pck_k[A-Za-z0-9]{12}_/.test(shown) && /claude mcp add --transport http purser .*\/mcp --header "Authorization: Bearer pck_/.test(shown), "Connect Claude: the new token is shown once, with the Claude Code command");
  ok(/Reads and proposes/.test((await p.textContent("#claude ul.tokens")) ?? ""), "Connect Claude: the token is listed as one that reads and proposes");
  ok((await p.locator("#view table td", { hasText: "Claude (finance)" }).count()) === 0, "Connect Claude: the token is not listed again among the API keys");
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Connect Claude: nothing is wider than the screen");
  if (shots) await p.locator("#claude").screenshot({ path: join(shots, "connect-claude-1440.png") });
}

/** Upload an invoice on the Invoices page and watch the engine read it; a refused file and the same file again. */
async function engineUpload(E: EnginePass) {
  const p = E.page;
  await p.goto(`${E.origin}/#/invoices`);
  await p.waitForSelector("#work");
  await p.waitForSelector("#eng-file", { state: "attached" });
  // 18 Dec 2026 (Max: "remove that Engine: test money line"): no pill in the header and no line under the company's
  // name; the name's hover title says it (cloud/src/consoleCompany.ts companyBlock), and the footer says it on every page.
  await p.waitForFunction(() => /Engine: test money/.test(document.querySelector("#co")?.getAttribute("title") ?? ""));
  ok(await p.locator("header.top #testchip").count() === 0 && !(await p.isVisible("#testchip")), "engine pass: no test-money pill in the header or the bar");
  ok(!/Engine/.test((await p.textContent("#co")) ?? ""), "engine pass: no \"Engine: test money\" line under the company's name");
  ok(/stand-in bank.*no real money.*nothing is sent to Airwallex/.test((await p.getAttribute("#co", "title")) ?? ""), "engine pass: the company name's title says the stand-in bank, no real money, nothing sent to Airwallex");
  ok(/own test bank.*Nothing is sent to Airwallex/.test((await p.textContent("#foot")) ?? ""), "engine pass: the footer says the engine pays on a stand-in bank and nothing goes to Airwallex");

  await p.setInputFiles("#eng-file", { name: "bergtex-BTX-2026-21.pdf", mimeType: "application/pdf", buffer: E.pdf });
  ok(await p.isDisabled("#view .drop.eng button"), "engine pass: while the upload runs its button is disabled");
  await p.waitForSelector("#view .note-ok", { timeout: 30_000 });
  const done = (await p.textContent("#view .note-ok")) ?? "";
  const id = /as (AP-\d+)\./.exec(done)?.[1] ?? "";
  E.invoiceId = id;
  ok(id === "AP-0001", `engine pass: the upload says where the invoice is in the list (${done})`);
  const row = p.locator(`a.row[href="#/invoices/${id}"]`);
  ok(await row.count() === 1 && await row.locator(".st.ready").count() === 1 && (await row.textContent())!.includes("BTX-2026-21"), "engine pass: after the sync the list shows the uploaded invoice once, ready to pay");
  await p.waitForSelector("#work li", { timeout: 10_000 });
  const lines = await p.$$eval("#work li", (ls) => ls.map((l) => ({ time: l.querySelector("time")?.textContent ?? "", who: l.querySelector("b")?.textContent ?? "", text: l.querySelector("span")?.textContent ?? "" })));
  const received = lines.find((l) => /came in and was checked/.test(l.text));
  ok(!!received && received.who === "Purser's own reader" && /^\d{2}:\d{2}:\d{2}$/.test(received.time), `engine pass: the panel "At work" shows the received line, who and when (${JSON.stringify(received ?? lines[0] ?? null)})`);
  ok(await p.locator("#work > ol li").count() <= 6 && await p.locator("#work [aria-live]").count() === 0, "engine pass: the panel shows at most six lines in view, and does not read its log out by itself (24 Dec 2026)");
  await E.settle();

  // The screenshots: the Invoices page with the panel, after the upload, laptop and phone, light and dark.
  const wide = async () => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  for (const [w, h] of [[1440, 1000], [390, 844]] as const) {
    await p.setViewportSize({ width: w, height: h });
    for (const scheme of ["light", "dark"] as const) {
      await p.emulateMedia({ colorScheme: scheme });
      await p.waitForTimeout(150);
      if (shots) await p.screenshot({ path: join(shots, `engine-01-upload-${w}-${scheme}.png`), fullPage: true });
    }
  }
  await p.emulateMedia({ colorScheme: "light" });
  const over = await wide();
  ok(over <= 0, `engine pass: the Invoices page at 390 px is no wider than the phone (${over} px over)`);
  // 26 Nov: no pill on a phone either; the footer says the engine's test money on every page.
  ok(!(await p.isVisible("#testchip")) && /own test bank/.test((await p.textContent("#foot")) ?? ""), "engine pass: at 390 px no test-money pill; the footer says it");
  await p.setViewportSize({ width: 1440, height: 1000 });

  // A file that says it is a PDF but is not one: the engine refuses it, and the page says so in the engine's words.
  const before = E.errors.length;
  await p.setInputFiles("#eng-file", { name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("just some words") });
  await p.waitForSelector("#view .note-bad", { timeout: 20_000 });
  const refused = (await p.textContent("#view .note-bad")) ?? "";
  ok(/^notes\.pdf .*nothing was filed$/.test(refused), `engine pass: a refused upload shows the engine's own sentence (${refused})`);
  // The refused upload's 400 is the answer this step asks for; it is the only error tolerated, and only here.
  const during = E.errors.splice(before);
  ok(during.every((e) => /400 \(Bad Request\)/.test(e)), `engine pass: the refused upload logs nothing but its 400 (${during.join(" | ")})`);
  // Refused in the page before anything is sent: a file of another kind.
  await p.setInputFiles("#eng-file", { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("just some words") });
  await p.waitForSelector("text=Only a PDF, JPEG, PNG or UBL/XML invoice can be uploaded");
  ok(true, "engine pass: a file of another kind is refused in the page, in words, before sending");

  // The same file again: already filed, with a link to its invoice.
  await p.setInputFiles("#eng-file", { name: "bergtex-again.pdf", mimeType: "application/pdf", buffer: E.pdf });
  await p.waitForSelector("text=This file was already filed", { timeout: 20_000 });
  ok(await p.locator(`#view .note-info a[href="#/invoices/${id}"]`).count() === 1, "engine pass: the same file again says it was already filed, with a link to its invoice");
  ok(await p.locator("a.row").count() === 1, "engine pass: the list still holds the invoice once");

  // The invoice's own page opens, with the document drawn.
  await p.click(`a.row[href="#/invoices/${id}"]`);
  await p.waitForSelector(".card.paper") /* 14 Nov: the invoice reads as a document; was "What Purser read" */;
  await pdfDrawn(p);
  ok((await p.textContent("main"))!.includes("Bergtex Textil GmbH"), "engine pass: the uploaded invoice's page opens, its PDF drawn");
  await E.settle();

  // 18 Dec: a company's own invoices come in many at once, a UBL/XML export among them; one summary says what happened.
  await p.goto(`${E.origin}/#/invoices`);
  await p.waitForSelector("#eng-file", { state: "attached" });
  const ubl = readFileSync("fixtures/peppol/handcrafted-bergtex-invoice.xml");
  await p.setInputFiles("#eng-file", [
    { name: "bergtex-PE-001.xml", mimeType: "application/xml", buffer: ubl },
    { name: "bergtex-again-2.pdf", mimeType: "application/pdf", buffer: E.pdf },
  ]);
  await p.waitForSelector("text=1 filed · 1 already there · 0 not filed", { timeout: 30_000 });
  ok(true, "engine pass: two files at once, a UBL/XML among them, end in one summary (1 filed, 1 already there)");
  await E.settle();
  await p.goto(`${E.origin}/#/invoices/${id}`);
  await p.waitForSelector(".card.paper");
  await E.settle();
}

/** A GET of the cloud's API as the page's own signed-in session, from inside the page. */
async function apiAs(E: EnginePass, path: string): Promise<Record<string, unknown>> {
  return E.page.evaluate(async (path) => {
    const s = JSON.parse(sessionStorage.getItem("purser.cloud.session") ?? "{}") as { token?: string };
    return (await fetch(path, { headers: { authorization: `Bearer ${s.token ?? ""}` } })).json() as Promise<Record<string, unknown>>;
  }, path);
}
/** Screenshots of the page at a width and in a colour scheme, then back to laptop width in light. */
async function engineShot(E: EnginePass, name: string, width: 1440 | 390, scheme: "light" | "dark") {
  const p = E.page;
  await p.setViewportSize(width === 1440 ? { width: 1440, height: 1000 } : { width: 390, height: 844 });
  await p.emulateMedia({ colorScheme: scheme });
  await p.waitForTimeout(150);
  if (shots) await p.screenshot({ path: join(shots, `engine-${name}-${width}-${scheme}.png`), fullPage: true });
  const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (width === 390) ok(over <= 0, `engine pass: ${name} at 390 px is no wider than the phone (${over} px over)`);
  await p.emulateMedia({ colorScheme: "light" });
  await p.setViewportSize({ width: 1440, height: 1000 });
}
type Proposal = { id: string; status: string; terms_sha256: string; challenge: string; facts: [string, string][]; warnings: string[] };

/** On the invoice's page, "Read and sign" files the payment: the proposal shows the engine's facts, the stand-in bank, the fingerprint folded. */
async function enginePay(E: EnginePass): Promise<Proposal> {
  const p = E.page;
  await p.waitForSelector("#pay");
  ok((await p.textContent("#pay"))!.includes("Nothing is paid until exactly this amount to exactly this account is signed."), "engine pass: the payment card says a signature is next, and that nothing is paid before a passkey approves");
  ok(await p.locator("#pay .btn").count() === 1 && (await p.textContent("#pay .btn"))?.trim() === "Read and sign", "engine pass: the card's one button reads \"Read and sign\"");
  ok(await p.locator("#view #work").count() === 1, "engine pass: the panel \"At work\" is on the invoice's page too");
  // The answer is held back a moment, so the button can be seen working meanwhile.
  await p.route("**/v1/engine/invoices/*/pay", async (r) => { await new Promise((done) => setTimeout(done, 600)); await r.continue(); });
  const answer = p.waitForResponse((r) => /\/v1\/engine\/invoices\/[^/]+\/pay$/.test(r.url()) && r.request().method() === "POST");
  await p.click("#pay .btn");
  ok(await p.isDisabled("#pay .btn") && (await p.textContent("#pay .btn"))?.trim() === "Working …", "engine pass: while the payment is filed its button is off and says it is working");
  const res = await answer;
  // The route stays until the page's own follow-up (the sync) is answered: removing the last route while that request is
  // paused for interception can leave it hanging, so the page never heard back (seen once in four runs).
  const proposal = ((await res.json()) as { proposal: Proposal }).proposal;
  ok(res.status() === 200 && /^[0-9a-f]{64}$/.test(proposal.terms_sha256) && proposal.status === "PENDING_APPROVAL", `engine pass: "Read and sign" filed the payment (${proposal.id})`);
  await p.waitForSelector("#pay dl.read");
  const shown = await p.$$eval("#pay dl.facts dt", (ds) => ds.map((dt) => [dt.textContent ?? "", [...(dt.nextElementSibling?.childNodes ?? [])].filter((n) => !(n as Element).classList?.contains("vh")).map((n) => n.textContent).join("")])); // as seen: an account's ending is also said in words (.vh)
  ok(await p.locator("#pay > dl.facts dt").count() === Math.min(4, proposal.facts.length), "engine pass: the first four facts are in view, the rest in a fold, as on the phone page");
  ok(JSON.stringify(shown) === JSON.stringify(proposal.facts) && shown.length > 0, `engine pass: the proposal shows the engine's facts as it gives them (${shown.length} facts, the first ${JSON.stringify(shown[0])})`);
  ok((await p.textContent("#pay-bank"))?.trim() === tr("en", "cs.eng.stand_in"), "engine pass: under the button, the line that it runs on the stand-in bank with test money and nothing is sent to Airwallex");
  // 22 Dec 2026: what only explains is in one fold under the button (cloud/src/consoleSignCard.ts), this sentence first.
  ok((await p.textContent("#pay #about-sign > summary"))?.trim() === tr("en", "cs.eng.about_h") && (await p.textContent("#pay #about-sign > summary + p"))?.trim() === "The passkey signs exactly these terms. If one of them changes, the approval fails.", "engine pass: the fold under the button says first that the passkey signs exactly these terms");
  ok(!(await p.isVisible("#pay details dd.mono")), "engine pass: the terms' fingerprint is folded away at first");
  await p.click("#pay details:has(dl.facts) summary");
  await p.click("#pay details:has(dd.mono) summary");
  const hash = (await p.textContent("#pay details dd.mono"))?.trim() ?? "";
  ok(hash === proposal.terms_sha256 && hash.length === 64, `engine pass: the fold holds the whole terms hash, as the API gives it (${hash})`);
  ok((await p.$$eval("#pay details dd.mono", (ds) => ds.map((d) => d.textContent)))[1] === proposal.id, "engine pass: and the request's id, last");
  // The head follows the engine once it fed the read model: the invoice waits for its approval.
  await p.waitForSelector(`.dhead .dst:has-text("${PAYMENT_WORDS.en.waiting_cfo}")`, { timeout: 10_000 });
  ok(true, "engine pass: after filing, the page says the payment waits for a signature");
  await p.unroute("**/v1/engine/invoices/*/pay");
  await E.settle();
  await engineShot(E, "02-proposal", 1440, "light");
  await engineShot(E, "02-proposal", 390, "dark");
  return proposal;
}

/** The first time: set up approval on this device, with the engine's enrolment window and this context's virtual authenticator. */
async function engineSetUp(E: EnginePass) {
  const p = E.page;
  ok((await apiAs(E, "/v1/engine")).passkey === null, "engine pass: the engine has no approval passkey yet");
  ok((await p.textContent("#pay .btn"))?.trim() === "Make my passkey for signing", "engine pass: so the card's button reads \"Make my passkey for signing\"");
  await p.click("#pay .btn");
  await p.waitForSelector("text=Ready. You can sign on this device.", { timeout: 20_000 });
  const pk = (await apiAs(E, "/v1/engine")).passkey as { credential_id: string; label: string } | null;
  ok(!!pk && /^[A-Za-z0-9_-]{16,}$/.test(pk.credential_id) && pk.label === "The CFO", `engine pass: the passkey made in the page is the engine's approval passkey now (${JSON.stringify(pk)})`);
  ok((await p.textContent("#pay .btn"))?.trim() === "Sign with Face ID", "engine pass: the button now reads \"Sign with Face ID\"");
}

/**
 * The approval: a page that shows other terms than the engine holds opens no prompt; a signature over other terms is
 * refused in the engine's words; then the real one, which pays.
 * Changing only terms_sha256 in the approve request's body is not refused: the engine checks the signature against the
 * terms it holds and does not compare the body's hash (src/passkey/process.ts processAssertion), so that request is
 * approved. The other terms are therefore put where the page reads the proposal (its GET /v1/engine/invoices): the page
 * then shows them, the passkey signs them and the request carries their terms_sha256, as a page showing other terms would.
 * Since 22 Dec 2026 the page reads the proposal again right before the prompt (cloud/src/consoleSignCard.ts), so the
 * other terms are put in the list only first (nothing may be asked or sent), and then in both reads (the engine refuses).
 * Order: the spec's "second pass" runs first here; it proves the same and leaves the proposal to approve for real.
 */
async function engineApprove(E: EnginePass, proposal: Proposal) {
  const p = E.page;
  const id = E.invoiceId;
  const approveUrl = /\/v1\/engine\/proposals\/[^/]+\/approve$/;
  // Scheme v1 (30 Nov): what the passkey signs is SHA-256("purser/approve/v1" followed by the terms hash's 32 bytes).
  ok(await approvalChallengeOf(proposal.terms_sha256) === proposal.challenge, "engine pass: what the passkey signs is the terms hash's 32 bytes, under the approval tag");
  const other = createHash("sha256").update("other terms").digest("hex");
  const otherChallenge = await approvalChallengeOf(other);
  ok(other !== proposal.terms_sha256, "engine pass: the other terms' hash is another 64-hex value");
  await p.route("**/v1/engine/invoices", async (r) => {
    const real = await r.fetch();
    const j = (await real.json()) as { items: { id: string; proposal: Proposal | null }[] };
    for (const i of j.items) if (i.id === id && i.proposal) i.proposal = { ...i.proposal, terms_sha256: other, challenge: otherChallenge };
    await r.fulfill({ response: real, json: j });
  });
  await p.reload();
  await p.waitForSelector("#pay .btn");
  ok((await p.textContent("#pay details dd.mono"))?.trim() === other, "engine pass: a page given other terms shows their fingerprint");
  const sent: string[] = [];
  const count = (r: { url(): string }) => { if (approveUrl.test(r.url())) sent.push(r.url()); };
  p.on("request", count);
  await p.evaluate(() => { const w = window as unknown as { asked: number }, real = navigator.credentials.get.bind(navigator.credentials); w.asked = 0; navigator.credentials.get = (o) => { w.asked++; return real(o); }; });
  await p.click("#pay .btn");
  await p.waitForSelector(`#pay .note-warn:has-text("${tr("en", "cs.eng.changed_open")}")`, { timeout: 20_000 });
  ok(sent.length === 0 && await p.evaluate(() => (window as unknown as { asked: number }).asked) === 0 && (await p.textContent("#pay details dd.mono"))?.trim() === proposal.terms_sha256, "engine pass: read again before the prompt, the terms differ: no passkey is asked, nothing is sent, and the page shows the engine's own terms");
  p.off("request", count);
  const oneProposal = `**/v1/engine/proposals/${proposal.id}`;
  await p.route(oneProposal, async (r) => {
    const real = await r.fetch();
    const j = (await real.json()) as { proposal: Proposal };
    await r.fulfill({ response: real, json: { ...j, proposal: { ...j.proposal, terms_sha256: other, challenge: otherChallenge } } });
  });
  await p.reload();
  await p.waitForSelector("#pay .btn");
  await p.click("#pay details:has(dd.mono) summary");
  ok((await p.textContent("#pay details dd.mono"))?.trim() === other, "engine pass: the page shows the other terms' fingerprint, the one its passkey will sign");
  let answer = p.waitForResponse((r) => approveUrl.test(r.url()) && r.request().method() === "POST");
  await p.click("#pay .btn");
  let res = await answer;
  ok((JSON.parse(res.request().postData() ?? "{}") as { terms_sha256?: string }).terms_sha256 === other, "engine pass: the approval request carries the other terms_sha256");
  const refused = (await res.json()) as { status: string; message: string; settled: unknown };
  ok(refused.status === "refused" && refused.settled === null, `engine pass: a signature over other terms is refused by the engine (${refused.message})`);
  await p.waitForSelector("#pay .note-bad");
  ok((await p.textContent("#pay .note-bad"))?.trim() === refused.message, "engine pass: the page shows the refusal as the engine words it");
  ok(!/\bPaid on\b/.test((await p.textContent(".dhead .dst")) ?? "") && await p.locator("#pay .note-ok").count() === 0, "engine pass: nothing on the page says paid or approved");
  ok(!(await p.isDisabled("#pay .btn")) && (await p.textContent("#pay .btn"))?.trim() === "Sign with Face ID", "engine pass: the button is back");
  await p.click("#pay details:has(dd.mono) summary");
  await engineShot(E, "02-refused", 390, "light");
  await p.unroute("**/v1/engine/invoices");
  await p.unroute(oneProposal);
  ok((((await apiAs(E, "/v1/engine/invoices")).items as { id: string; status: string }[]).find((i) => i.id === id)?.status) === "waiting_cfo", "engine pass: after the refusal the invoice is still not paid (the engine)");
  ok(((await apiAs(E, `/v1/invoices/${id}`)).status) === "waiting_cfo", "engine pass: nor in the read model");

  // The page again, with the engine's own proposal: approve properly.
  await p.reload();
  await p.waitForSelector("#pay .btn");
  await p.click("#pay details:has(dd.mono) summary");
  ok((await p.textContent("#pay details dd.mono"))?.trim() === proposal.terms_sha256, "engine pass: on the page again, the engine's own terms and fingerprint");
  await p.click("#pay details:has(dd.mono) summary");
  answer = p.waitForResponse((r) => approveUrl.test(r.url()) && r.request().method() === "POST");
  await p.click("#pay .btn");
  res = await answer;
  ok((JSON.parse(res.request().postData() ?? "{}") as { terms_sha256?: string }).terms_sha256 === proposal.terms_sha256, "engine pass: this time the request carries the proposal's own terms_sha256");
  const approved = (await res.json()) as { status: string; message: string; settled: { invoice_status: string; error: string | null } | null };
  ok(approved.status === "approved" && approved.settled?.invoice_status === "paid", `engine pass: the real signature is approved and paid on the stand-in bank (${approved.message})`);
  await p.waitForSelector("#pay .note-ok");
  ok(/^You signed this payment, /.test((await p.textContent("#pay .note-ok"))?.trim() ?? "") && ((await p.textContent("#pay details .fine:last-child")) ?? "").trim() === approved.message, "engine pass: the page says this person signed it; the engine's own words, with the key's id, are in the fold");
  ok(approved.settled?.error === null ? await p.locator("#pay .note-warn").count() === 0 : (await p.textContent("#pay .note-warn"))!.includes(approved.settled!.error!), "engine pass: what failed after the approval, if anything, is said; here nothing did");
  await p.waitForSelector('.dhead .dst:has-text("Paid on")', { timeout: 10_000 });
  const read = await apiAs(E, `/v1/invoices/${id}`);
  const dst = (await p.textContent(".dhead .dst"))?.trim() ?? "";
  ok(/^Paid on .*, on the stand-in bank inside Purser\.$/.test(dst) && read.status === "paid", `engine pass: the page says when it was paid, and on which bank (${dst})`);
  ok((((await apiAs(E, "/v1/invoices?limit=200")).items as { id: string; status: string }[]).find((i) => i.id === id)?.status) === "paid", "engine pass: GET /v1/invoices shows the invoice paid");
  await p.waitForFunction(() => /payment of .* was sent at the stand-in bank/.test(document.querySelector("#work")?.textContent ?? "") && /New files in the archive/.test(document.querySelector("#work")?.textContent ?? ""), undefined, { timeout: 15_000 });
  ok(true, "engine pass: the panel \"At work\" carries on: sent at the stand-in bank, filed in the archive");
  await E.settle();
  await engineShot(E, "02-approved", 1440, "dark");
  await engineShot(E, "02-approved", 390, "light");
}

type Payment = { id: string; invoice_no: string; status: string; amount: string; currency: string; fee_actual: string | null; transfer_id: string | null; method: string; updated_at: string };
type Entry = { entry_id: number; source_key: string | null; reverses: number | null; entry_hash: string; lines: { account: string; debit_cents: number; credit_cents: number }[] };
type VaultFile = { path: string; kind: string; bytes: number; sha256: string; added_at: string };
/** Every page of a list route, as the page's session. */
async function allAs<T>(E: EnginePass, path: string): Promise<T[]> {
  const out: T[] = [];
  for (let cursor: string | null = null, n = 0; n < 50; n++) {
    const r = await apiAs(E, `${path}${path.includes("?") ? "&" : "?"}limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    out.push(...(r.items as T[]));
    cursor = (r.next_cursor as string | null) ?? null;
    if (!cursor) break;
  }
  return out;
}
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/**
 * The paid invoice's proof, right after the approval and on the page again: paid (the payment as GET /v1/payments has
 * it, labelled stand-in bank and test money), booked (this invoice's journal lines, debits equal to credits, and the
 * ledger chain's head) and archived (the original and the receipt, one opened in the sandboxed frame). Every value is
 * compared to what the API answers; none is typed here.
 */
/** The paid invoice's page shows why it was paid this way: the payment.rationale record, in the runner's own words. */
async function engineWhy(E: EnginePass) {
  const p = E.page;
  await p.goto(`${E.origin}/#/invoices/${E.invoiceId}`);
  await p.waitForSelector(".inv-rest .card.why", { state: "attached", timeout: 20_000 });
  const why = (await p.textContent(".card.why")) ?? "";
  ok(/^Why it was paid this way/.test(why) && /The EUR balance/.test(why) && /approved the exact terms with a passkey \(Face ID\)/.test(why) && !/[0-9a-f]{16}/.test(why), `why it was paid: the paid invoice's page shows the payment's rationale record in sentences, with no hash in them (${why.slice(0, 160)})`);
}

async function engineProof(E: EnginePass) {
  const p = E.page;
  const id = E.invoiceId;
  await p.waitForSelector("#proof .pb.paid:not(.wait)", { timeout: 15_000 });
  await p.waitForSelector("#proof .pb.archived:not(.wait)", { timeout: 15_000 });
  ok(await p.locator("#pay + #proof").count() === 1, "proof: right after the approval the proof follows the payment card, which keeps the engine's message");

  const inv = await apiAs(E, `/v1/invoices/${id}`) as { invoice_no: string; vendor: string; doc_sha256: string; status: string };
  const pay = (await allAs<Payment>(E, "/v1/payments")).filter((x) => x.invoice_no === `${inv.invoice_no} · ${inv.vendor}`);
  ok(pay.length === 1 && pay[0]!.status === "PAID", `proof: GET /v1/payments holds this invoice's one payment, by the read model's link (${JSON.stringify(pay.map((x) => x.status))})`);
  const pm = pay[0]!;
  const tx = (await allAs<{ id: string; fee: { amount: string; currency: string } | null; proof: string | null; booking: { entry_ids: number[] }; invoice: { ap_id: string | null } | null }>(E, "/v1/transactions")).find((x) => x.id === `transfer:${pm.id}`);
  ok(!!tx && tx.invoice?.ap_id === id, "proof: the transactions register's row of that payment names this invoice");

  // Paid.
  const paidLine = (await p.textContent("#proof .pb.paid p.pr")) ?? "";
  ok(/^Paid/.test(paidLine) && !/The bank says/.test(paidLine) && paidLine.includes(enMoney(pm.currency, pm.amount)), `proof: the paid line shows the payment's status and amount as the API gives them (${paidLine})`);
  ok(paidLine.includes(PAYMENT_WORDS.en.pf_bank), "proof: the paid block itself says \"Stand-in bank, test money\"");
  ok(!(await p.isVisible("#proof .pb.paid details dl")), "proof: the transfer's details are folded at first");
  await p.click("#proof .pb.paid summary");
  const paidDl = Object.fromEntries(await p.$$eval("#proof .pb.paid dl dt", (ds) => ds.map((dt) => [dt.textContent ?? "", dt.nextElementSibling?.textContent ?? ""])));
  const fee = /^([A-Z]{3}) (\d+\.\d{2})$/.exec(pm.fee_actual ?? "");
  ok(!!fee && paidDl["Made-up bank fee"] === enMoney(fee[1]!, fee[2]!) && tx?.fee?.amount === fee[2], `proof: the fee is the payment's own, and the register agrees (${paidDl["Made-up bank fee"]})`);
  ok(paidDl["Transfer reference"] === pm.transfer_id && pm.transfer_id === tx?.proof && paidDl["Payment id"] === pm.id, `proof: the transfer's reference and the payment's id, last (${paidDl["Transfer reference"]}, ${paidDl["Payment id"]})`);

  // Booked.
  const entries = await allAs<Entry>(E, "/v1/ledger/entries");
  const ids = new Set(tx?.booking.entry_ids ?? []);
  const mine = entries.filter((e) => (e.source_key ?? "").split("@")[0] === `ap-accrual|${id}` || ids.has(e.entry_id));
  ok(mine.length >= 2 && mine.some((e) => (e.source_key ?? "").startsWith("ap-accrual|")) && ids.size > 0, `proof: the API holds this invoice's accrual and the payment's entries (${mine.map((e) => e.entry_id).join(", ")})`);
  await p.click("#proof .pb.booked summary");
  const shownIds = await p.$$eval("#proof .pb.booked tr.en td", (ts) => ts.map((td) => Number(/^#(\d+)/.exec(td.textContent ?? "")?.[1] ?? 0)));
  ok(JSON.stringify(shownIds) === JSON.stringify(mine.map((e) => e.entry_id)), `proof: the journal shows exactly those entries (${shownIds.join(", ")})`);
  const rows = await p.$$eval("#proof .pb.booked tr.ln", (trs) => trs.map((row) => [...row.querySelectorAll("td")].map((td) => td.textContent ?? "")));
  const toC = (s: string) => (s ? Math.round(Number(s.replace(/[^\d.]/g, "")) * 100) : 0);
  const lines = mine.flatMap((e) => e.lines);
  const dr = rows.reduce((n, r) => n + toC(r[1]!), 0), cr = rows.reduce((n, r) => n + toC(r[2]!), 0);
  ok(rows.length === lines.length && rows.every((r, k) => r[0]!.startsWith(lines[k]!.account) && toC(r[1]!) === lines[k]!.debit_cents && toC(r[2]!) === lines[k]!.credit_cents), `proof: each line's account, debit and credit as the API gives them (${rows.length} lines)`);
  ok(dr > 0 && dr === cr && dr === lines.reduce((n, l) => n + l.debit_cents, 0), `proof: the lines' debits equal their credits (${dr} = ${cr} cents)`);
  ok((await p.textContent("#proof .pb.booked p.pr"))!.includes(tr("en", "cs.eng.booked_line", { n: mine.length })), "proof: the booked line says how many entries, and that debit equals credit");
  const head = entries[entries.length - 1]!;
  ok((await p.textContent("#proof .pb.booked dd.mono"))?.trim() === head.entry_hash && (await p.textContent("#proof .pb.booked dt"))!.includes(`#${head.entry_id}`), `proof: the ledger chain's head is the newest entry's own hash, as the API gives it (#${head.entry_id})`);

  // Archived.
  const files = (await apiAs(E, "/v1/engine/vault")).files as VaultFile[];
  const original = files.find((f) => f.kind === "invoice" && f.sha256 === inv.doc_sha256);
  const receipt = files.find((f) => f.kind === "receipt" && /\/Payments\//.test(f.path) && nameOf(f.path).includes(inv.invoice_no));
  const listed = await p.$$eval("#proof .pb.archived ul.files li", (ls) => ls.map((l) => [l.querySelector("button")?.textContent ?? "", l.querySelector(".fd")?.textContent ?? ""]));
  ok(!!original && !!receipt && JSON.stringify(listed) === JSON.stringify([original, receipt].map((f) => [nameOf(f!.path), f!.path.split("/").slice(1, -1).join(" / ")])), `proof: the archive block lists the original and the receipt, name and folder (${listed.map((l) => l[0]).join(" | ")})`);
  await p.click("#proof .pb.archived summary");
  ok(JSON.stringify(await p.$$eval("#proof .pb.archived dd.mono", (ds) => ds.map((d) => d.textContent))) === JSON.stringify([original!.sha256, receipt!.sha256]), "proof: their fingerprints, last, as the archive's index gives them");
  await p.click("#proof .pb.archived ul.files li:nth-child(2) button");
  await p.frameLocator("#proof iframe.pdfframe").locator("canvas").first().waitFor({ timeout: 20_000 });
  ok(await p.getAttribute("#proof iframe.pdfframe", "sandbox") === "allow-scripts" && await p.getAttribute("#proof iframe.pdfframe", "title") === nameOf(receipt!.path), "proof: the receipt opens in the sandboxed frame and is drawn");

  // On the page again: nothing to pay, so the proof is first in the column; on a phone the column comes before the document.
  await p.reload();
  await p.waitForSelector("#proof .pb.archived:not(.wait)", { timeout: 15_000 });
  ok(await p.locator("#pay").count() === 0 && await p.locator(".stack > #proof:first-child").count() === 1, "proof: a paid invoice has no payment card; the proof is first in the column");
  // 14 Nov: the document column opens with the invoice as a document, the PDF under it; the column is what is measured.
  const at = async () => p.evaluate(() => { const a = document.querySelector("#proof")!.getBoundingClientRect(), d = document.querySelector(".split.inv > .docs")!.getBoundingClientRect(); return { proofTop: a.top, docTop: d.top, proofLeft: a.left, docLeft: d.left }; });
  const wide = await at();
  ok(wide.docLeft < wide.proofLeft && Math.abs(wide.docTop - wide.proofTop) < 40, `proof: at 1440 px the document stays on the left and the proof on the right, as before (${JSON.stringify(wide)})`);
  await p.setViewportSize({ width: 390, height: 844 });
  const narrow = await at();
  ok(narrow.proofTop < narrow.docTop, `proof: at 390 px the proof comes before the document (${JSON.stringify(narrow)})`);
  await p.setViewportSize({ width: 1440, height: 1000 });
  await E.settle();
  await engineShot(E, "03-proof", 1440, "light");
  await engineShot(E, "03-proof", 390, "dark");

  // Before the read model has the payment, the paid block says so in one sentence and shows nothing as done.
  await p.route(/\/v1\/payments(\?|$)/, (r) => r.fulfill({ json: { items: [], next_cursor: null } }));
  await p.reload();
  await p.waitForSelector("#proof .pb.paid.wait", { timeout: 15_000 });
  ok((await p.textContent("#proof .pb.paid p.wt"))?.trim() === tr("en", "cs.eng.paid_wait") && await p.locator("#proof .pb.paid .pill").count() === 0, "proof: with no payment in the read model the paid block says it is not here yet, and shows no status");
  await p.unroute(/\/v1\/payments(\?|$)/);
  await p.reload();
  await p.waitForSelector("#proof .pb.paid:not(.wait)", { timeout: 15_000 });
}

/** The archive page, from the proof's link: the vault's folders with their Dutch names, collapsed below the year, a file drawn. */
async function engineArchive(E: EnginePass) {
  const p = E.page;
  await p.click("#proof a.arch");
  await p.waitForSelector(".archive details");
  ok((await p.textContent("main h1"))?.trim() === "Archive", "archive: the page opens from the proof's link, with its title");
  // Eight since 14 Nov (Agents and Tokenisation joined on 13 Nov; Invoices and Books are two tabs again; Airwallex, live
  // from the sandbox, joined); the archive is not one.
  // 21 Nov: Claude's tab is in the menu, hidden until the company has connected it (cloud/src/consoleCompany.ts).
// v1.5.1: Receivables and Cash & FX joined Money: eleven.
// 12 Dec 2026 (fewer groups): Passports & asks and the Security centre joined the menu: seventeen (Claude not connected).
// 13 Dec 2026 (Max: "Shadow mode nobody will use"): Shadow mode left the menu (one way in from Settings): sixteen.
const menu = await p.locator("#tabs a:not([hidden])").evaluateAll((as) => as.filter((a) => (a as HTMLElement).offsetParent !== null).map((a) => (a as HTMLElement).dataset.tab ?? ""));
  ok(JSON.stringify(menu) === JSON.stringify(MENU) && await p.locator("#tabs a[aria-current]").count() === 1 && await p.getAttribute("#tabs a[aria-current]", "data-tab") === "invoices", `archive: a page behind a menu item adds none and marks the one it belongs to (${menu.join(", ")})`);
  const files = (await apiAs(E, "/v1/engine/vault")).files as VaultFile[];
  ok(files.length >= 2 && await p.locator(".archive ul.files li").count() === files.length, `archive: every file of GET /v1/engine/vault is in the tree (${files.length})`);
  const tree = await p.$$eval(".archive details", (ds) => ds.map((d) => { let depth = 0; for (let x = d.parentElement; x; x = x.parentElement) if (x.tagName === "DETAILS") depth++; return { name: d.querySelector("summary")?.textContent ?? "", depth, open: (d as HTMLDetailsElement).open }; }));
  ok(tree.some((d) => d.name.startsWith("Purchase invoices")) && tree.some((d) => d.name.startsWith("Payments")), `archive: an English company's folders are in English (${tree.map((d) => d.name).join(" | ")})`);
  ok(tree.every((d) => d.open === d.depth < 2), "archive: the company and its years are open, everything below the year folded");
  // The quarter of the payment: early in January the invoice stands in the quarter before it.
  const receipt = files.find((f) => /\/Payments\//.test(f.path))!, quarter = /\d{4}-Q\d/.exec(receipt.path)![0];
  await p.locator(".archive summary", { hasText: new RegExp(`^${quarter}`) }).first().click();
  await p.locator(".archive summary", { hasText: /^Payments/ }).first().click();
  const b = p.locator(".archive ul.files button", { hasText: nameOf(receipt.path) });
  ok(await b.isVisible(), "archive: opening the quarter and Payments shows the receipt");
  await b.click();
  await p.frameLocator(".docv iframe.pdfframe").locator("canvas").first().waitFor({ timeout: 20_000 });
  ok((await p.textContent(".docv .bar2 .fn"))?.trim() === nameOf(receipt.path) && await p.getAttribute(".docv iframe.pdfframe", "sandbox") === "allow-scripts", "archive: the file opens in the same sandboxed frame, its name above it");
  await E.settle();
  await engineShot(E, "03-archive", 1440, "dark");
  await engineShot(E, "03-archive", 390, "light");
  // The Books page links to the archive too.
  await p.goto(`${E.origin}/#/books`);
  await p.waitForSelector(".head a[href=\"#/archive\"]");
  ok(true, "archive: the Books page links to it");
}

await enginePass();

/**
 * Try as guest (13 Nov): from the sign-in, one click opens the demo company read only, its ribbon on top and the
 * dashboard first; at laptop and phone width, with motion and without: no console or CSP error, nothing wider than the
 * screen, the charts drawn, and no way to write (no upload, no keys, no people).
 */
async function guestPass() {
  // A cloud of its own, fresh: the demo company is made on the first guest's click.
  const port = PORT + 200;
  const ORIGIN = `http://localhost:${port}`;
  const serverG = await serve(cloudEnv(ORIGIN, join(dir, "guest-blobs")), port);
  for (const [width, height, motion] of [[1440, 1000, "no-preference"], [390, 844, "no-preference"], [390, 844, "reduce"]] as const) {
    const tag = `guest ${width}x${height} ${motion}`;
    const c = await browser.newContext({ viewport: { width, height }, reducedMotion: motion, deviceScaleFactor: shots ? 2 : 1 });
    const p = await c.newPage();
    const errors: string[] = [];
    p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    p.on("pageerror", (e) => errors.push(String(e)));
    await p.goto(`${ORIGIN}/#/sign-in`);
    await p.click("details.lost summary");
    await p.click("#guest");
    // 21 Nov (Max): opening Purser Cloud lands on the Overview, a guest's too (was: the invoices that wait for Face ID).
    await p.waitForURL(/#\/overview$/, { timeout: 20_000 });
    await p.waitForSelector(".td-h", { timeout: 20_000 });
    ok(/#\/overview$/.test(p.url()), `${tag}: a guest lands on the Overview`);
    // A deep link still opens where it points.
    await p.goto(`${ORIGIN}/#/invoices?f=waiting_cfo`);
    // On a phone the filters are folded behind one button, which says how many are on.
    const filters = p.locator(await p.evaluate(() => innerWidth <= 760) ? "main .il-more" : "main .chip[aria-pressed=true]");
    await filters.waitFor({ timeout: 20_000 });
    await filters.filter({ hasText: /Waits for Face ID|\b1\b/ }).waitFor({ timeout: 5_000 }).catch(() => undefined); // the button is drawn a moment before its count
    ok(/#\/invoices\?f=waiting_cfo$/.test(p.url()) && /Waits for Face ID|\b1\b/.test((await filters.textContent()) ?? ""), `${tag}: a deep link (#/invoices?f=waiting_cfo) still opens the invoices that wait for Face ID`);
    await p.goto(`${ORIGIN}/#/overview`);
    await p.waitForSelector(".td-h", { timeout: 20_000 });
    // Review, 13 Nov: no empty band below the first screen. Without any scroll (a page read whole, or a full-page
    // screenshot), every card has risen in, the ones below the first screen too.
    await p.waitForTimeout(600);
    const hidden = await p.evaluate(() => [...document.querySelectorAll(".dash .rise")].filter((n) => getComputedStyle(n).opacity !== "1").length);
    ok(hidden === 0, `${tag}: no empty band: every card is shown without scrolling (${hidden} hidden)`);
    // Review, 13 Nov, at 390 px: no page wraps onto a line of its own ("Settings" did), and below 420 px the company chip shows the company's own name whole ("Northwind Outdoor (d…" was cut).
    // 22 Nov (the owner: on his iPhone the nine pages were a 3x4 grid of words): a laptop has them in a sidebar, one under
    // the other, in their groups; a phone has a bottom tab bar of the five groups and, in a group, its pages side by side.
    // 21 Nov: the demo company has Claude connected (its read-only demo token), so its Connected group shows a tenth page.
    // 12 Dec: the Pilot group is hidden for every company but a pilot one, on the phone bar as in the sidebar.
    const nav = width < 1024 ? "#btabs a:visible" : "#tabs a:visible";
    const boxes = await p.locator(nav).evaluateAll((as) => as.map((a) => { const b = a.getBoundingClientRect(); return { top: Math.round(b.top), left: Math.round(b.left), whole: a.scrollWidth <= a.clientWidth + 1 && b.right <= innerWidth + 1 && b.left >= -1 && b.bottom <= innerHeight + 1 }; }));
    const rows = new Set(boxes.map((b) => b.top)).size, cols = new Set(boxes.map((b) => b.left)).size;
    // v1.5.1: Receivables and Cash & FX joined Money, so a laptop's sidebar has twelve.
    // 12 Dec 2026 (fewer groups): Passports & asks under Agents and the Security centre under Security join the menu.
    ok(width < 1024 ? boxes.length === 5 && rows === 1 && boxes.every((b) => b.whole) && !(await p.isVisible("#tabs")) : boxes.length === MENU.length && cols === 1 && rows === MENU.length && boxes.every((b) => b.whole),
      `${tag}: the pages are ${width < 1024 ? "five groups in one bottom row, every one whole" : "one menu on the left, one under the other"} (${JSON.stringify(boxes)})`);
    if (width < 1024) {
      // The Ask button sits in the top bar, so it covers nothing; the bottom bar covers nothing at the page's end either.
      ok(await p.locator(".ctop #top-slot #pask-fab").isVisible(), `${tag}: Ask Purser is in the top bar, not over the page`);
      await p.goto(p.url().replace(/#.*$/, "#/books"));
      await p.waitForSelector("#subnav a[aria-current]", { timeout: 20_000 });
      const sub = await p.locator("#subnav a").evaluateAll((as) => as.map((a) => (a as HTMLElement).innerText.trim()));
      ok(sub.join("|") === "Invoices|Payments|Suppliers|Cash and currency|Receivables|Books" && await p.getAttribute("#btabs a[data-group=money]", "aria-current") === "page", `${tag}: Money's pages side by side, Books current (${sub.join(", ")})`);
      await p.goto(p.url().replace(/#.*$/, "#/overview"));
      await p.waitForSelector(".td-h", { timeout: 20_000 });
    }
    if (width < 420) {
      const chip = await p.evaluate(() => { const cn = document.querySelector("#co .cn") as HTMLElement | null; return cn ? { text: cn.innerText.trim(), cut: cn.scrollWidth > cn.clientWidth + 1 } : null; });
      ok(chip?.text === "Northwind Outdoor" && !chip.cut, `${tag}: the company chip reads "Northwind Outdoor", whole (${JSON.stringify(chip)})`);
    }
    for (let y = 0; y < 6000; y += 500) { await p.mouse.wheel(0, 500); await p.waitForTimeout(120); }
    await p.evaluate(() => scrollTo(0, 0));
    await p.waitForTimeout(1600);
    // 21 Nov (Max's Overview): on the Overview the demo is said by the header's one quiet pill; the ribbon stays on the other pages.
    // 26 Nov (the console redesign): the demo's one quiet line on every page, the Overview too (in the top bar on a laptop).
    ok(await p.isVisible("#demo") && /Demo company/.test((await p.textContent("#demo")) ?? ""), `${tag}: the demo ribbon says what it is`);
    // 21 Dec 2026 (the owner's design): Home asks what needs a person first; every figure it had is folded under "All figures".
    await p.click(".td-rest > summary");
    await p.waitForSelector(".ov-k a.ovk:visible", { timeout: 10_000 });
    await p.waitForTimeout(700);
    // 26 Nov (Max: "enterprise grade"): the Overview's own header (no landing-page headline, no globe), six figures (cash
    // position, waiting for the CFO, paid this month, agent spend against limits, passports, post-quantum), the approvals queue, the cash line,
    // the agents' status, the activity feed, the connected rails and the flow.
    ok(await p.locator(".ov-k a.ovk").count() === 6 && await p.locator(".ov-cash svg.chart path.line").count() === 1 && await p.locator(".td-r").count() >= 1 && await p.locator(".ov-inv").count() === 0 && await p.locator(".ov-feed li").count() >= 1 && await p.locator(".ov-ag a.as-row").count() >= 1 && await p.locator(".pflow-c").count() === 0 && await p.locator(".ov-arch").count() === 0,
      `${tag}: the dashboard's six figures (passports and post-quantum among them), the queue on top, cash line, agents and feed; no system map (13 Dec 2026), the invoices' flow starts hidden`);
    // 27 Nov: one cash figure. The Overview's cash position is the ledger's EUR bank, as Books and Cash & FX show it.
    { const k = plain((await p.textContent(".ov-k a.ovk:first-child")) ?? "");
      ok(k.includes("EUR 49,881.33") && k.includes("EUR 35,072.99"), `${tag}: the Overview's cash position is the ledger's EUR bank, its opening balance said (${k.slice(0, 120)})`); }
    ok(await p.locator(".ov-hero, .ovg, canvas.pw-wave, canvas.ovg-c").count() === 0 && await p.locator("#view h1").count() === 1 && await p.locator(".td-h h1").count() === 1, `${tag}: the page's own header, no headline or wave`);
    // 26 Nov, later (Max: "the globe small like a small connected thing"): a small card in the header, the demo company
    // in Amsterdam on a small Earth, a curve to four connections, each with its run as the catalogue records it.
    const net = await p.evaluate(`(() => { const c = document.querySelector("a.ovn canvas.ovn-c"); let n = 0; if (c && c.width) { const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4 * 53) if (d[i] > 0) n++; }
      return { rows: [...document.querySelectorAll("a.ovn li.ovn-r")].map((r) => r.textContent).join("|"), h: Math.round(document.querySelector("a.ovn")?.getBoundingClientRect().height ?? 0), n }; })()`) as { rows: string; h: number; n: number };
    ok(net.rows === "AirwallexSandbox|ClaudeLive|Visa · AiriSandbox|AltaTestnet" && net.h > 0 && net.h < 200 && net.n > 50, `${tag}: the small connected Earth: four connections with their runs, drawn (${JSON.stringify(net)})`);
    // The connected rails: only what is connected with a recorded run, seven rows, each named to a screen reader.
    const rails = await p.evaluate(`(() => { const cs = [...document.querySelectorAll(".ov-par li.ovs-m")]; const hs = cs.map((c) => Math.round(c.querySelector(".ovs-k").getBoundingClientRect().height));
      return { n: cs.length, dots: document.querySelectorAll(".ov-par .ovs-dot").length, head: (document.querySelector(".ov-par .dh p")?.textContent ?? "").trim(),
        named: cs.every((c) => /: connected \\((sandbox |testnet )?run recorded\\)$/.test(c.querySelector(".vh")?.textContent ?? "")), oneHeight: new Set(hs).size === 1 }; })()`) as { n: number; dots: number; head: string; named: boolean; oneHeight: boolean };
    ok(rails.n === 7 && rails.dots === 7 && /^7 connected · recorded runs$/.test(rails.head) && rails.named && rails.oneHeight, `${tag}: the connected rails: seven, each named, marks at one height (${JSON.stringify(rails)})`);
    ok(await p.evaluate(() => [...document.querySelectorAll(".rise")].every((n) => getComputedStyle(n).opacity === "1")), `${tag}: every part has risen in`);
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${tag}: nothing is wider than the screen`);
    for (const tab of ["invoices", "transactions", "books", "settings", "connections"]) { await p.goto(`${ORIGIN}/#/${tab}`); await p.waitForTimeout(900); }
    // Connections, Connect Claude: the demo company's public read-only token and the steps; no way to make a token.
    await p.goto(`${ORIGIN}/#/connections/claude`);
    await p.waitForSelector("#claude");
    ok(/purser-demo-read-only/.test((await p.textContent("#claude")) ?? "") && await p.locator("#claude-make").count() === 0, `${tag}: Connect Claude shows the demo's read-only token and makes none`);
    ok(await p.locator("button", { hasText: /upload|new key|invite/i }).count() === 0, `${tag}: a guest has no button that writes`);
    await p.goto(`${ORIGIN}/#/connections`); await p.waitForSelector(".cx-logos img");
    // 21 Nov (the owner): the products' own logos on Connections, the agents as passes, the charts on Books.
    const logos = await p.locator(".cx-logos img").count();
    ok(logos >= 20 && await p.locator(".cx-logos img:not([alt])").count() === 0 && await p.locator('.cx-logos img:is([src^="data:"], [src^="/assets/portal/"])').count() === logos, `${tag}: Connections shows the products' own logos (${logos}), each named, none fetched from elsewhere`);
    await p.goto(`${ORIGIN}/#/agents`);
    // 24 Dec 2026 (the owner: "so sophisticated and not simple"): the page is its cards, a sentence each, and two closed
    // lines; the register of every agent Purser has (cloud/src/agentRoster.ts) waits behind the second.
    await p.waitForSelector(".rg-cards li .pcard");
    const regRows = p.locator("table.rg-table tbody tr");
    ok(await p.locator(".rg-cards > li").count() === 3 && await p.locator(".rg-page > details.rg-fold").count() === 2 && !(await regRows.first().isVisible()) && await p.locator("article.dk-item, button.dk-face, .dk-tick").count() === 0,
      `${tag}: Agents is its three cards and two closed lines; no table, wall of cards or ticker in sight`);
    ok((await p.locator(".rg-cards .rg-sp").count()) === 3 && await p.locator(".rg-cards .rg-open").count() === 0 && !(await p.isVisible("#foot")) && /above its limit/.test(await p.locator(".rg-head p").innerText()), `${tag}: under each card what it spent and no second way in, above them that no agent spends above its limit, no line at the foot`);
    if (shots) await p.screenshot({ path: join(shots, `agents-${tag.replace(/[^a-z0-9]+/gi, "-")}.png`), fullPage: true });
    await p.locator(".rg-page > details.rg-fold > summary").last().click();
    ok(await regRows.count() === 12 && (await p.locator(".rg-page [id^=roster-]").count()) === 12, `${tag}: behind the line, the register of every agent (12 rows, the three that read and book among them); each agent has one way in`);
    // A phone shows the registry as a list without column headers; the headers sort from a tablet up.
    if (await p.locator("table.rg-table thead").isVisible()) {
      await p.locator("table.rg-table th button.gt-s").nth(3).click();
      ok(await p.locator("table.rg-table th[aria-sort=ascending]").count() === 1, `${tag}: a column header sorts the registry and says so`);
    }
    await p.locator(".rg-cards li .rg-say").first().click();
    await p.waitForSelector("dialog.dk-drawer[open] .dk-lines");
    ok(await p.locator("dialog.dk-drawer[open] .dk-do .btn").count() === 1 && /Only Face ID can raise it/.test(await p.locator("dialog.dk-drawer[open] .dk-lines").innerText()) && !(await p.locator("dialog.dk-drawer[open] .adec").isVisible()), `${tag}: the panel: its limit, who raises it, one button; the record is closed`);
    if (shots) await p.screenshot({ path: join(shots, `agent-panel-${tag.replace(/[^a-z0-9]+/gi, "-")}.png`) });
    await p.locator("dialog.dk-drawer[open] details.dk-more > summary").click();
    ok(await p.locator("dialog.dk-drawer[open] .dk-hon").count() === 1 && /test money/.test(await p.locator("dialog.dk-drawer[open] .dk-hon").innerText()), `${tag}: the agent's card in its drawer is labelled under it (test money), not with a badge on it`);
    ok(await p.locator("dialog.dk-drawer[open] .acard img").count() === 0 && await p.locator("dialog.dk-drawer[open] .acard .ac-tag, dialog.dk-drawer[open] .acard .ac-chip").count() === 0 && await p.locator("dialog.dk-drawer[open] .acard .ac-net.txt").count() === 1, `${tag}: on the card only its name, its mark, the last four and the network, Visa, in text`);
    ok(await p.locator("dialog.dk-drawer[open] .dk-facts img[alt=Claude]").count() >= 1 && await p.locator('dialog.dk-drawer[open] img:not([src^="data:"], [src^="/assets/portal/"])').count() === 0, `${tag}: the card's details carry the real marks (Claude), none fetched from elsewhere`);
    ok(await p.locator("dialog.dk-drawer[open] .adec").isVisible() && await p.locator("dialog.dk-drawer[open] section.rg-pass").count() === 1, `${tag}: behind the panel's line, the agent's decisions and its passport`);
    ok(await p.evaluate(() => { const d = document.querySelector("dialog.dk-drawer[open] .dk-db"); return !!d && d.scrollWidth <= d.clientWidth + 1; }), `${tag}: the drawer: nothing wider than it`);
    if (shots) await p.screenshot({ path: join(shots, `agent-detail-${tag.replace(/[^a-z0-9]+/gi, "-")}.png`) });
    // Add to phone, in the drawer: Apple Wallet said to wait for its certificate (none here), and the QR to the card's read-only view.
    await p.locator("dialog.dk-drawer[open] .btn", { hasText: "Add to phone" }).click();
    await p.waitForSelector("dialog.dk-phone[open] img.dk-qri", { timeout: 20_000 });
    ok(/waiting for the pass certificate/.test(await p.locator("dialog.dk-phone[open]").innerText()) && await p.locator("dialog.dk-phone[open] button.dk-wal").isDisabled(), `${tag}: Add to phone: Apple Wallet waits for its certificate, the QR is there`);
    const cardUrl = await p.locator("dialog.dk-phone[open] .dk-qa a").getAttribute("href");
    await p.keyboard.press("Escape");
    await p.keyboard.press("Escape");
    const phone = await c.newPage();
    await phone.goto(cardUrl!);
    ok(/Read only/.test(await phone.innerText("body")) && await phone.locator(".acard").count() === 1 && !/<script/i.test(await phone.content()), `${tag}: the QR's link opens the card, read only, without a script`);
    await phone.close();
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${tag}: Agents: nothing is wider than the screen`);
    await p.goto(`${ORIGIN}/#/books`);
    // The charts and the ledger check stand behind their own lines; opened here as a reader opens them.
    await p.waitForSelector(".bcharts svg.chart", { timeout: 20_000, state: "attached" });
    await p.evaluate(() => { for (const d of document.querySelectorAll<HTMLDetailsElement>("#view details.door")) d.open = true; });
    ok(await p.locator(".bcharts svg[role=img] > title").count() >= 3 && await p.locator(".bcharts details.ctable").count() >= 4 && await p.locator(".bcharts svg.ring.donut").count() === 1, `${tag}: Books: the charts, each titled, each with its table`);
    // The independent ledger check, in the demo company's books: closed only when T:0 agrees, and whose books it is of said first.
    ok(await p.locator(".t0close:not(.bad) .says").count() === 1 && /T:0/.test((await p.textContent(".t0close")) ?? "") && (await p.textContent(".t0close .t0lead"))?.trim() === tr("en", "cs.books.t0_lead"), `${tag}: Books: the independent ledger check agrees, and says whose books it is of`);
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${tag}: Books: nothing is wider than the screen`);
    ok(errors.length === 0, `${tag}: no console or CSP errors${errors.length ? ` (${errors.slice(0, 2).join(" | ")})` : ""}`);
    if (shots && motion === "no-preference") { await p.goto(`${ORIGIN}/#/overview`); await p.waitForSelector(".td-h"); for (let y = 0; y < 8000; y += 400) { await p.mouse.wheel(0, 400); await p.waitForTimeout(150); } await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(2200); await p.screenshot({ path: join(shots, `guest-dashboard-${width}.png`), fullPage: true }); }
    await c.close();
  }
  serverG.close();
}
await guestPass();
await moneyLoopPass();

/**
 * v1.5.1 (Max): Cash & FX and Receivables, the demo company's seeded money loop (cloud/src/guest/moneyLoop.gen.ts), at
 * a phone and a laptop, light and dark: the key figures, the conversion that waits for the CFO's passkey said and never
 * a button that converts, approves or pays, the receivables by number and amount, no console or CSP error, nothing
 * wider than the screen; a screenshot of each.
 */
async function moneyLoopPass() {
  const port = PORT + 300;
  const ORIGIN = `http://localhost:${port}`;
  const serverM = await serve(cloudEnv(ORIGIN, join(dir, "money-blobs")), port);
  for (const [width, height] of [[390, 844], [1440, 1000]] as const) {
    for (const scheme of ["light", "dark"] as const) {
      const tag = `money loop ${width} ${scheme}`;
      const c = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, deviceScaleFactor: shots ? 2 : 1 });
      const p = await c.newPage();
      const errors: string[] = [];
      p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      p.on("pageerror", (e) => errors.push(String(e)));
      await p.goto(`${ORIGIN}/#/sign-in`);
      await p.click("details.lost summary");
      await p.click("#guest");
      await p.waitForURL(/#\/overview$/, { timeout: 20_000 });
      await p.waitForSelector(".td-h", { timeout: 20_000 });
      // Cash & FX, from the menu: the sidebar on a laptop, Money's pages on a phone.
      if (width < 1024) { await p.click("#btabs a[data-group=money]"); await p.waitForSelector("#subnav a[href='#/cash']"); await p.click("#subnav a[href='#/cash']"); }
      else await p.click("#tabs a[data-tab=cash]");
      await p.waitForSelector(".ml-prop.wait", { timeout: 20_000 });
      await settleOn(p);
      const cash = plain(await p.innerText("main"));
      ok(/Cash and currency/.test(cash) && cash.includes("EUR 49,881.33") && cash.includes("GBP 640.00") && cash.includes("USD 25,000.00") && /Demo company · test money/.test(cash), `${tag}: Cash & FX shows cash per currency, labelled demo and test money`);
      ok(cash.includes("Buy GBP 360.00, selling at most EUR 421.42") && cash.includes("P-0001") && /Waits for the CFO's passkey/.test(cash) && /Above the CFO's threshold of EUR 400\.00: it converts only after the CFO approves it with the passkey/.test(cash),
        `${tag}: the FX advisor's conversion above the threshold waits for the CFO's passkey, said in words`);
      ok(/about EUR 417\.24/.test(cash) && !/Below the threshold/.test(cash), `${tag}: the GBP shortfall is shown in EUR, and no currency is short below the threshold`);
      ok(await p.locator("#view button", { hasText: /approve|pay|convert|goedkeur|betaal/i }).count() === 0 && await p.locator("#view .ml-seg button").count() === 3, `${tag}: no button that approves, pays or converts; only the chart's three currencies`);
      ok(await p.locator(".ml-fc svg.chart.mlfc[role=img] > title").count() === 1 && await p.locator(".ml-fc svg.chart.mlfc .b.low").count() >= 1 && await p.locator(".ml-fc details.ctable").count() === 1, `${tag}: the 13-week forecast as a chart, titled, the weeks below the floor marked, its table one click away`);
      ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${tag}: Cash & FX: nothing is wider than the screen`);
      if (shots) await p.screenshot({ path: join(shots, `v151-cash-${width}-${scheme}.png`), fullPage: true });
      if (width < 1024) await p.click("#subnav a[href='#/receivables']");
      else await p.click("#tabs a[data-tab=receivables]");
      await p.waitForSelector(".ml-ar details", { timeout: 20_000 });
      await p.evaluate(() => { for (const d of document.querySelectorAll<HTMLDetailsElement>("#view details.door")) d.open = true; });
      await settleOn(p);
      const ar = plain(await p.innerText("main"));
      ok(/Receivables/.test(ar) && ar.includes("EUR 7,702.41") && ar.includes("EUR 2,940.01") && ar.includes("NW-2026-137") && /Partly paid/.test(ar), `${tag}: Receivables shows what is open and overdue, by invoice number`);
      ok(/Matched · EUR 1\.20 written off/.test(ar) && /Overpaid · EUR 50\.00 to review/.test(ar) && /Waits for a person/.test(ar) && /Draft, not sent/.test(ar), `${tag}: matched payments, the review queue and the reminder drafts`);
      ok(!/Summit|Alpine|Fjord|Highland|Kustlijn|Rocky/.test(ar), `${tag}: no customer name reaches the page`);
      ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${tag}: Receivables: nothing is wider than the screen`);
      if (shots) await p.screenshot({ path: join(shots, `v151-receivables-${width}-${scheme}.png`), fullPage: true });
      ok(errors.length === 0, `${tag}: no console or CSP errors${errors.length ? ` (${errors.slice(0, 2).join(" | ")})` : ""}`);
      await c.close();
    }
  }
  serverM.close();
}

await dutchPass();

/**
 * 27 Nov (the owner: English first, Dutch second): a guest who chose Nederlands in this browser walks every page of the
 * demo company, each invoice, each agent's drawer, the company page and Ask Purser's dialog (its words only; no question
 * is sent). No text a person sees or hears holds an English word, once names, codes, ids and amounts are out
 * (test/browser/dutchWords.ts).
 */
async function dutchPass() {
  const port = PORT + 400;
  const ORIGIN = `http://localhost:${port}`;
  const serverN = await serve(cloudEnv(ORIGIN, join(dir, "dutch-blobs")), port);
  const c = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await c.addInitScript(() => { try { localStorage.setItem("purser.cloud.language", "nl"); } catch { /* the page still renders */ } });
  const p = await c.newPage();
  const errors: string[] = [];
  p.on("pageerror", (e) => errors.push(String(e)));
  await p.goto(`${ORIGIN}/#/sign-in`);
  await p.click("details.lost summary");
  await p.click("#guest");
  await p.waitForURL(/#\/overview$/, { timeout: 20_000 });
  await p.waitForSelector(".td-h", { timeout: 20_000 });
  ok((await p.evaluate(() => document.documentElement.lang)) === "nl", "Dutch: the guest's console is in Dutch");
  const english: string[] = [];
  const look = async (where: string) => { await settleOn(p); await p.waitForTimeout(600); await p.evaluate(() => { for (const d of document.querySelectorAll("details")) d.open = true; });
    for (const s of englishIn(await visibleTexts(p))) english.push(`${where}: ${s}`); };
  const open = async (hash: string) => { await p.goto(`${ORIGIN}/${hash}`); await look(hash); };
  for (const tab of ["overview", "invoices", "receivables", "cash", "transactions", "books", "agents", "tokenisation", "airwallex", "connections", "claude", "settings", "company"]) await open(`#/${tab}`);
  await p.goto(`${ORIGIN}/#/invoices`);
  await settleOn(p);
  for (const h of await p.locator("main a[href^='#/invoices/']").evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href") ?? ""))])) await open(h);
  await p.goto(`${ORIGIN}/#/agents`);
  await p.waitForSelector(".rg-page [id^=roster-] .wmore");
  await p.locator(".rg-page > details.rg-fold > summary").first().click();
  for (let i = 0; i < await p.locator(".rg-page [id^=roster-] .wmore").count(); i++) {
    await p.locator(".rg-page [id^=roster-] .wmore").nth(i).click();
    await p.waitForSelector("dialog.dk-drawer[open]");
    await look(`#/agents, agent ${i + 1}`);
    await p.keyboard.press("Escape");
  }
  // Ask Purser's dialog: the panel the console's button opens, its words only.
  await p.goto(`${ORIGIN}/#/overview`);
  await p.waitForSelector(".td-h");
  await p.click("#pask-fab");
  const ask = p.frameLocator("#pask-panel iframe");
  await ask.locator("#q").waitFor({ timeout: 20_000 });
  const frame = p.frames().find((f) => /\/ask\?embed=1/.test(f.url()));
  for (const s of frame ? englishIn(await visibleTexts(frame)) : ["(the dialog did not open)"]) english.push(`Ask Purser: ${s}`);
  ok(english.length === 0, `Dutch: no English on any page, invoice, agent card or Ask Purser's dialog${english.length ? ` (${english.length}:\n      ${english.slice(0, 80).join("\n      ")})` : ""}`);
  ok(errors.length === 0, `Dutch: no page errors${errors.length ? ` (${errors.slice(0, 2).join(" | ")})` : ""}`);
  await c.close();
  serverN.close();
}

await browser.close();
rmSync(dir, { recursive: true, force: true });
rmSync(w.dir, { recursive: true, force: true });
console.log(failed ? `\nconsole check: ${failed} problem(s)` : "\nconsole check: all passed");
process.exit(failed ? 1 : 0);
