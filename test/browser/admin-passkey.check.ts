// The admin passkey page end to end in Chromium with a virtual authenticator (cloud/src/adminPasskeyPage.ts): a named
// admin key typed in, a passkey made and proved over the cloud's register challenge, the cloud records it, and a second
// registration for the same admin is refused. Run: npx tsx test/browser/admin-passkey.check.ts
import { createServer } from "node:http";
import { chromium } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { newAdminKey } from "../../cloud/src/adminKeys.js";
import { ADMIN_PASSKEY_PATH } from "../../cloud/src/adminPasskeyPage.js";
import { testCloud } from "../support/cloud.js";

const PORT = 8791, ORIGIN = `http://localhost:${PORT}`;
const c = testCloud();
c.env.origin = ORIGIN; c.env.rpId = "localhost"; c.env.adminPasskeys = "required";
const k = await newAdminKey({ id: "max", scopes: ["tenants", "read"], days: 30, now: new Date() });
c.env.adminKeys = k.entry;
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const x of req) chunks.push(x as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch();
let failed = 0;
const ok = (v: boolean, what: string) => { console.log(`${v ? "ok  " : "FAIL"}  ${what}`); if (!v) failed++; };
try {
  const page = await browser.newPage();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true } });
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(`${ORIGIN}${ADMIN_PASSKEY_PATH}`);
  await page.fill("#key", k.key);
  await page.click("#go");
  await page.waitForFunction(() => /Registered|Not registered/.test(document.getElementById("out")!.textContent ?? ""), null, { timeout: 20000 });
  const said = (await page.textContent("#out")) ?? "";
  ok(/Registered for admin max/.test(said), `registers: ${said.slice(0, 120)}`);
  ok(await page.inputValue("#key") === "", "the key field is emptied");
  const row = await c.env.sql.first<{ admin_id: string }>("SELECT admin_id FROM platform_admin_passkeys WHERE admin_id = ?", ["max"]);
  ok(row?.admin_id === "max", "the cloud recorded the passkey for this admin");
  await page.fill("#key", k.key);
  await page.click("#go");
  await page.waitForFunction(() => /Not registered/.test(document.getElementById("out")!.textContent ?? ""), null, { timeout: 20000 });
  ok(true, `a second registration is refused: ${((await page.textContent("#out")) ?? "").slice(0, 120)}`);
  ok(errors.filter((e) => !/Failed to load resource/.test(e)).length === 0, `no console errors ${errors.join(" | ").slice(0, 200)}`);
} finally {
  await browser.close(); server.close(); c.close();
}
console.log(failed ? `admin passkey check: ${failed} failed` : "admin passkey check: all passed");
process.exit(failed ? 1 : 0);
