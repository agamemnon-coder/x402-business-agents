// Purser Security's command centre (#/security; cloud/src/securityCentreView.ts) in Chromium, on this machine: a test
// company (labelled, test data) set up from its starter key with a virtual passkey, a few runtime signals of its own
// written to the security log, then the page at 1440 and 390 pixels, light and dark. It checks: the page opens for the
// signed-in owner from Settings, every layer is shown, nothing is wider than the screen, and no console or CSP error.
// npx tsx test/browser/security-centre.check.ts [screenshot dir]
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { SECURITY_RECORD } from "../../cloud/src/securityCentre.js";
import { recordSecurityEvent } from "../../cloud/src/securityLog.js";
import { dirBlobs, sqliteSql } from "../../cloud/src/node.js";
import { ResearchRun, verdictOf } from "../../src/sentinel/scope.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 8990 + Math.floor(Math.random() * 100);
const ORIGIN = `http://localhost:${PORT}`;
const ADMIN = "security-centre-check-admin-token-not-a-secret";
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
process.env.OAUTH_TOKEN_KEY ??= "dml0ZXN0LWZpZWxkLXNlYWwta2V5LW5vdC1zZWNyZXQ=";

const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "security-centre-"));
const env: CloudEnv = {
  sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "blobs")), sessionSecret: "c".repeat(48), adminTokenSha256: createHash("sha256").update(ADMIN).digest("hex"),
  rpId: "localhost", origin: ORIGIN, mailDomain: "in.purser.test", rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 },
  asset: async (path) => (path === "/assets/inter.woff2" ? new Response(readFileSync("src/ui/inter.woff2"), { headers: { "content-type": "font/woff2" } }) : null),
};
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const call = async (method: string, path: string, key: string, body?: unknown) => {
  const r = await fetch(`${ORIGIN}${path}`, { method, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, json: await r.json() as Record<string, unknown> };
};
const made = await call("POST", "/v1/admin/tenants", ADMIN, { slug: "northwind", name: "Northwind Outdoor (test company)", owner: { display_name: "The CFO" } });
const starter = made.json.api_key as string;
const tenant = String((made.json.tenant as { id?: string } | undefined)?.id ?? made.json.tenant_id ?? made.json.id);
await call("POST", "/v1/company", starter, { language: "en" });

// A few signals of the test company's own, in the last day: failed passkeys, a refused webhook signature, rate limits.
const ago = (m: number) => new Date(Date.now() - m * 60_000);
for (let i = 0; i < 7; i++) await recordSecurityEvent(env.sql, { kind: "passkey.failure", tenant, ip: `198.51.100.${i + 1}`, route: "/v1/auth/login", status: 401 }, ago(40 + i * 9));
await recordSecurityEvent(env.sql, { kind: "webhook.signature_failure", tenant, ip: "203.0.113.7", route: "/v1/webhooks/airwallex", status: 401 }, ago(130));
for (let i = 0; i < 12; i++) await recordSecurityEvent(env.sql, { kind: "rate.limited", tenant, ip: "203.0.113.9", route: "/v1/invoices", status: 429 }, ago(300));

const require = createRequire(import.meta.url);
const { chromium } = require("playwright") as typeof import("playwright");
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors: string[] = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(String(e)));
const cdp = await ctx.newCDPSession(page);
await cdp.send("WebAuthn.enable");
await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });

// The first run: the owner's passkey, signed in.
await page.goto(`${ORIGIN}/#/start`);
await page.fill("#start-key", starter);
await page.check("#terms-ok"); await page.click("#start-go");
await page.waitForSelector("#start-name");
await page.check("#privacy-ok"); // 5 Dec 2026: the privacy notice first (ASVS V8.3.3)
await page.click("text=Make my passkey");
await page.waitForSelector("text=Make the key for my computer", { timeout: 20_000 });

// Settings carries the owner's way in.
await page.goto(`${ORIGIN}/#/settings?at=security-centre`);
await page.waitForSelector("#sc-open", { timeout: 20_000 });
ok(true, "an owner's Settings shows the command centre's card");
await page.click("#sc-open");
// What needs the person comes first; every layer, finding and signal is folded under its own line (21 Dec 2026).
await page.click("details.st-rest > summary", { timeout: 20_000 });
await page.waitForSelector("#sc-signals", { timeout: 20_000 });
ok(new URL(page.url()).hash === "#/security", "the card opens #/security");
const body = (await page.textContent("body")) ?? "";
for (const l of SECURITY_RECORD.layers) ok(body.includes(l.name), `the layer ${l.name} is shown`);
ok(body.includes("Failed passkey attempts") && body.includes("7 in 24 h"), "the company's own failed passkey attempts are counted");

for (const [width, height, scheme] of [[1440, 900, "light"], [1440, 900, "dark"], [390, 844, "light"], [390, 844, "dark"]] as const) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme: scheme });
  await page.waitForTimeout(350);
  ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width, `${width} ${scheme}: nothing wider than ${width} px`);
  if (shots) await page.screenshot({ path: join(shots, `command-centre-${width}-${scheme}.png`), fullPage: true });
}
// One finding opened, at the laptop width, light.
await page.setViewportSize({ width: 1440, height: 900 });
await page.emulateMedia({ colorScheme: "light" });
await page.click("#sc-findings details summary");
if (shots) await page.locator("#sc-findings").screenshot({ path: join(shots, "command-centre-finding-open-1440-light.png") });

// The research runs panel with the scope monitor's fixture runs (test/fixtures/sentinel/runs/), the answer rewritten in
// the browser for this picture only: the committed record holds no run.
const runs = ["in-scope", "out-of-scope-host", "credential-read"].map((f) => verdictOf(ResearchRun.parse(JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/sentinel/runs/${f}.json`, import.meta.url)), "utf8")))));
await page.route("**/v1/security/posture", async (route) => {
  const r = await route.fetch();
  const j = await r.json() as Record<string, unknown>;
  await route.fulfill({ response: r, json: { ...j, research_runs: { as_of: "2026-12-04", runs } } });
});
await page.goto(`${ORIGIN}/#/overview`);
await page.goto(`${ORIGIN}/#/security`);
await page.click("details.st-rest > summary", { timeout: 20_000 });
await page.waitForSelector("#sc-runs li", { timeout: 20_000 });
ok(((await page.textContent("#sc-runs")) ?? "").includes("Terminate"), "the research runs panel shows a terminate verdict for the credential read");
for (const [width, scheme] of [[1440, "light"], [390, "dark"]] as const) {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: scheme });
  await page.waitForTimeout(300);
  if (shots) await page.locator("#sc-runs").screenshot({ path: join(shots, `command-centre-research-runs-fixture-${width}-${scheme}.png`) });
}
ok(errors.length === 0, `no console or CSP error (${errors.join(" | ") || "none"})`);

await browser.close();
server.close();
rmSync(dir, { recursive: true, force: true });
console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
