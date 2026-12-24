// The sealed export in Chromium (docs/security/sealed-export.md), a made-up company, test money: an owner seals the
// export on Records, Your data, saves the opener beside it; then the company is gone and the opener, opened from the disk
// with the network off, opens the file and every SHA-256 is the one Purser held. A wrong passphrase, a changed byte and a
// cut file show nothing. A passkey that has the PRF extension opens the file on Purser's own page. An accountant makes a
// key, the company checks it by its code, and only that key opens the books. At 1440 and 390, light and dark, axe clean.
// npx tsx test/browser/sealed-export.check.ts [screenshot dir] [axe.min.js]
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { useCloudPqSecret } from "../../cloud/src/pqSigning.js";
import { OPENER_SHA256 } from "../../cloud/src/sealedExport.gen.js";
import { unzipStore } from "../../src/lib/zip.js";
import { EN } from "../fakes/apInvoices.js";
import { pdfOf } from "../fakes/pdf.js";
import { ORIGIN as TEST_ORIGIN, RP as TEST_RP, stepUpHeaders, testCloud } from "../support/cloud.js";

const shots = process.argv[2] ?? "", AXE = process.argv[3] ? readFileSync(process.argv[3], "utf8") : "";
if (shots) mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "sealed-browser-"));
let failed = 0;
const say = console.log; console.error = () => {}; console.warn = () => {};
console.log = (...a: unknown[]) => { if (!String(a[0]).startsWith('{"ts"')) say(...a); };
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

useCloudPqSecret("test-only-checkpoint-secret-not-a-real-key-0003");
const c = testCloud({ engine: true });
c.clock.now = new Date();
const t = await c.tenant("northwind-sealed");
await c.env.sql.run("UPDATE tenants SET name = 'Northwind Outdoor', language = 'en' WHERE id = ?", [t.id]);
await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "bergtex.pdf", mime: "application/pdf", base64: (await pdfOf(EN)).toString("base64") } });
await c.req("POST", "/v1/engine/sync", { key: t.session });
const PORT = 9800 + Math.floor(Math.random() * 150), ORIGIN = `http://localhost:${PORT}`;
c.env.origin = ORIGIN; c.env.rpId = "localhost";
let up = true;
const server = createServer(async (req, res) => {
  if (!up) { res.destroy(); return; }
  const ch: Buffer[] = [];
  for await (const x of req) ch.push(x as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method!, headers: req.headers as Record<string, string>, ...(ch.length ? { body: Buffer.concat(ch) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const errors: string[] = [];
const watch = (p: Page) => { p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 200)); }); p.on("pageerror", (e) => errors.push(String(e).slice(0, 200))); };
const download = async (p: Page, click: () => Promise<unknown>) => { const [d] = await Promise.all([p.waitForEvent("download", { timeout: 60_000 }), click()]); const at = join(dir, `${Date.now()}-${d.suggestedFilename()}`); await d.saveAs(at); return { at, name: d.suggestedFilename(), bytes: new Uint8Array(readFileSync(at)) }; };
const axe = async (p: Page, what: string) => { if (!AXE) return; await p.evaluate(AXE); const v = await p.evaluate(async () => (await (window as unknown as { axe: { run: (o: object) => Promise<{ violations: { id: string; impact: string }[] }> } }).axe.run({ runOnly: ["wcag2a", "wcag2aa"] })).violations.filter((x) => x.impact === "serious" || x.impact === "critical").map((x) => x.id)); ok(v.length === 0, `${what}: axe finds nothing serious (${v.join(", ")})`); };
const wide = (p: Page) => p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

for (const [width, scheme] of [[1440, "light"], [390, "dark"], [390, "light"], [1440, "dark"]] as const) {
  const full = width === 1440 && scheme === "light", tag = `${width}-${scheme}`;
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, deviceScaleFactor: 2, acceptDownloads: true, locale: "en-GB", ...(AXE ? { bypassCSP: true } : {}) });
  const page = await ctx.newPage();
  watch(page);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true } });
  await page.goto(`${ORIGIN}/`);
  // A passkey of this browser, with the PRF extension; and a session that just passed its passkey check.
  await page.evaluate(async () => { await navigator.credentials.create({ publicKey: { challenge: new Uint8Array(32), rp: { id: "localhost", name: "Purser" }, user: { id: new Uint8Array(8), name: "owner", displayName: "Owner" }, pubKeyCredParams: [{ type: "public-key", alg: -7 }], authenticatorSelection: { residentKey: "required", userVerification: "required" }, extensions: { prf: {} } } as PublicKeyCredentialCreationOptions }); });
  const served = c.env.origin, rp = c.env.rpId; c.env.origin = TEST_ORIGIN; c.env.rpId = TEST_RP;
  const stepUp = (await stepUpHeaders(c, t.session, t.ownerPasskey))["x-purser-step-up"];
  c.env.origin = served; c.env.rpId = rp;
  await page.evaluate((s) => sessionStorage.setItem("purser.cloud.session", JSON.stringify(s)), { token: t.session, exp: Date.now() + 9e5, slug: "northwind-sealed", up: { token: stepUp, exp: Date.now() + 240_000 } });
  await page.goto(`${ORIGIN}/#/records/data`);
  await page.reload();
  ok(await page.waitForSelector("#se-seal", { timeout: 25_000 }).then(() => true, () => false), `${tag}: the sealed export is on Records, Your data`);
  ok(await wide(page), `${tag}: no sideways scroll`);
  await axe(page, `${tag}: the page`);
  if (shots) await page.locator("section.rec-sec", { has: page.locator("#se-seal") }).screenshot({ path: join(shots, `console-${tag}.png`) });
  const opener = await ctx.newPage();
  watch(opener);
  await opener.goto(`${ORIGIN}/open-export`);
  ok(await opener.waitForSelector("#file") && await wide(opener), `${tag}: the opener's page is drawn, no sideways scroll`);
  await axe(opener, `${tag}: the opener`);
  if (shots) await opener.screenshot({ path: join(shots, `opener-${tag}.png`), fullPage: true });
  if (!full) { await ctx.close(); continue; }

  // The company's own file.
  await page.click("#se-propose");
  await page.waitForFunction(() => (document.querySelector("#se-proposed")?.textContent ?? "").length > 20);
  const pass = (await page.textContent("#se-proposed"))!;
  await page.fill("#se-pass", pass); await page.fill("#se-pass-2", `${pass}x`);
  await page.click("#se-seal");
  ok(await page.getByText("The two passphrases are not the same.").waitFor({ timeout: 5000 }).then(() => true, () => false), "two different passphrases: refused");
  await page.fill("#se-pass-2", pass); await page.check("#se-passkey");
  const own = await download(page, () => page.click("#se-seal"));
  ok(/^purser-export-\d{4}-\d\d-\d\d\.purser-sealed$/.test(own.name), `the sealed file is saved (${own.name}, ${own.bytes.length} bytes)`);
  ok((await page.textContent("#view"))!.includes(sha(own.bytes)), "the page shows its SHA-256");
  ok(!Buffer.from(own.bytes).includes("Northwind"), "the company's name cannot be read in the file");
  ok((await page.inputValue("#se-pass")) === "" && !(await page.textContent("#view"))!.includes(pass), "the passphrase is gone from the page");
  if (shots) await page.locator("section.rec-sec", { has: page.locator("#se-seal") }).screenshot({ path: join(shots, `sealed-${tag}.png`) });
  const op = await download(page, () => page.getByRole("button", { name: "Save the opener" }).click());
  ok(sha(op.bytes) === OPENER_SHA256, "the opener is saved, byte for byte the one its SHA-256 names");

  // The passkey, on Purser's own page.
  await opener.close();
  const hosted = page;
  // The accountant's key first, while this page still shows the company's data.
  const acc = await browser.newContext({ acceptDownloads: true, locale: "en-GB" }), ap = await acc.newPage();
  watch(ap);
  await ap.goto(`${ORIGIN}/open-export`);
  await ap.click("summary"); await ap.fill("#new-pass", "the accountant's own long phrase 5"); await ap.fill("#new-pass-2", "the accountant's own long phrase 5"); await ap.click("#make-key");
  await ap.waitForSelector("#my-code", { timeout: 30_000 });
  const code = (await ap.textContent("#my-code"))!, pub = await download(ap, () => ap.click("#save-public")), key = await download(ap, () => ap.click("#save-key"));
  const sec = page.locator("section.rec-sec", { hasText: "For your accountant" });
  await sec.getByLabel("Your accountant", { exact: true }).fill("Test accountant"); await sec.locator("input[type=file]").setInputFiles(pub.at); await sec.getByRole("button", { name: "Add this key" }).click();
  await sec.getByLabel("The code they read out").waitFor({ timeout: 10_000 });
  ok(!(await page.textContent("#view"))!.includes(code), "the page does not show the code it asks for");
  await sec.getByLabel("The code they read out").fill(code.replace(/^./, (x) => (x === "0" ? "1" : "0"))); await sec.getByRole("button", { name: "Check it" }).click();
  ok(await sec.getByText(/not this key's code/).waitFor({ timeout: 10_000 }).then(() => true, () => false), "another code: refused");
  await sec.getByLabel("The code they read out").fill(code); await sec.getByRole("button", { name: "Check it" }).click();
  await sec.getByRole("button", { name: "Seal the books for them" }).waitFor({ timeout: 10_000 });
  const sender = (await sec.locator("code.cmd").textContent())!, books = await download(page, () => sec.getByRole("button", { name: "Seal the books for them" }).click());
  if (shots) await sec.screenshot({ path: join(shots, `accountant-${tag}.png`) });
  await hosted.goto(`${ORIGIN}/open-export`);
  await hosted.setInputFiles("#file", own.at); await hosted.click("#open-passkey");
  ok(await hosted.waitForSelector("#opened", { timeout: 30_000 }).then(() => true, () => false), "the passkey opens the file on Purser's own page");

  // What Purser held, then the company is gone: no server, no network, only the two files on a disk.
  const manifest = await (async () => { const ex = await c.env.sql.all<{ id: string }>("SELECT id FROM exports WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1", [t.id]).catch(() => []); const keys = await c.env.blobs.list(`exports/${t.id}/${ex[0]?.id ?? ""}`); const m = keys.find((k) => k.endsWith("/manifest.json")); return m ? JSON.parse(new TextDecoder().decode((await c.env.blobs.get(m))!)) as { parts: { table: string; n: number; sha256: string }[]; documents_to_fetch: { sha256: string }[] } : null; })();
  up = false; await ctx.close();
  const clean = await browser.newContext({ acceptDownloads: true, offline: true, locale: "en-GB" }), cp = await clean.newPage();
  watch(cp);
  const asked: string[] = []; cp.on("request", (r) => { if (!/^(file|blob):/.test(r.url())) asked.push(r.url()); });
  await cp.goto(`file://${op.at}`);
  const tryFile = async (bytes: Uint8Array, phrase: string, what: string) => { const at = join(dir, `${Date.now()}.bin`); writeFileSync(at, bytes); await cp.setInputFiles("#file", at); if (await cp.waitForSelector("#open", { timeout: 1500 }).then(() => true, () => false)) { await cp.fill("#passphrase", phrase); await cp.click("#open"); } const said = await cp.waitForSelector(".say.bad", { timeout: 30_000 }).then((x) => x.textContent(), () => null); ok(said && !(await cp.$("#opened")), `${what}: refused, nothing shown (${said})`); };
  await tryFile(own.bytes, "not the passphrase at all 1", "a wrong passphrase");
  const flip = own.bytes.slice(); flip[flip.length - 100]! ^= 1;
  await tryFile(flip, pass, "one changed byte");
  await tryFile(own.bytes.slice(0, -1), pass, "a cut file");
  await cp.setInputFiles("#file", own.at); await cp.fill("#passphrase", pass); await cp.click("#open");
  ok(await cp.waitForSelector("#opened", { timeout: 30_000 }).then(() => true, () => false), "offline, from the disk: the passphrase opens the file");
  ok(/needs":"passphrase/.test(Buffer.from(own.bytes.subarray(0, 200)).toString("latin1")), "the file says in plain words what opens it");
  ok(/does not prove who made it/.test((await cp.textContent("#who"))!), "and it says that such a file does not prove who made it");
  if (shots) await cp.screenshot({ path: join(shots, `offline-opened-${tag}.png`) });
  const zip = await download(cp, () => cp.click("#save-all")), files = unzipStore(Buffer.from(zip.bytes)), got = new Map(files.map((f) => [f.path, sha(f.content)]));
  ok(manifest !== null && manifest.parts.length > 50 && manifest.parts.every((p) => got.get(`books/${p.table}-${p.n}.json`) === p.sha256), `all ${manifest?.parts.length ?? 0} parts have the SHA-256 Purser held`);
  ok(manifest !== null && manifest.documents_to_fetch.length > 0 && manifest.documents_to_fetch.every((d) => files.some((f) => f.path.startsWith(`documents/${d.sha256}`) && sha(f.content) === d.sha256)), `all ${manifest?.documents_to_fetch.length ?? 0} documents too`);
  await cp.setInputFiles("#file", books.at); await cp.setInputFiles("#key-file", key.at); await cp.fill("#key-passphrase", "the accountant's own long phrase 5"); await cp.fill("#sender", sender.replace(/^./, (x) => (x === "0" ? "1" : "0"))); await cp.click("#open");
  ok(await cp.waitForSelector(".say.bad", { timeout: 30_000 }).then(() => true, () => false) && !(await cp.$("#opened")), "the accountant's file with another company's code: refused");
  await cp.fill("#sender", sender); await cp.click("#open");
  ok(await cp.waitForSelector("#opened", { timeout: 30_000 }).then(() => true, () => false), "the accountant opens the books offline with their key and the company's code");
  ok(/^Signed for the company whose code you typed/.test((await cp.textContent("#who"))!), "it says who signed");
  ok(!/books\/(users|security_events|audit_rows)-/.test((await cp.textContent("#opened"))!), "no people or security events in the accountant's file");
  ok(asked.length === 0, `the offline page asked for nothing (${asked.join(", ")})`);
  await acc.close(); await clean.close(); up = true;
}
ok(errors.length === 0, `no console error (${errors.slice(0, 4).join(" | ")})`);
await browser.close(); server.close(); c.close();
console.log(failed ? `\n${failed} failed` : "\nall ok");
process.exit(failed ? 1 : 0);
