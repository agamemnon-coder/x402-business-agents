// The platform owner's door in Chromium (27 Dec 2026): one card in the middle, a pilot key pasted in the wrong place shown the
// way, the first time with the admin key, then Face ID alone or a code by e-mail; what the code opens, and what it does not.
// Run: npx tsx test/browser/admin-door.check.ts [screenshot dir]
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { newAdminKey } from "../../cloud/src/adminKeys.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { dirBlobs, sqliteSql } from "../../cloud/src/node.js";
import { seedCommittedSanctionsList } from "../support/sanctionsCloud.js";

process.env["OAUTH_TOKEN_KEY"] ??= Buffer.from("test-field-seal-key-not-a-secret").toString("base64");
const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 8900 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), "admin-door-"));
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const admin = await newAdminKey({ id: "owner", scopes: ["tenants", "read"], days: 30, now: new Date() });
const mails: { to: string; text: string }[] = [];
const env: CloudEnv = {
  sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "blobs")), sessionSecret: "k".repeat(48), adminTokenSha256: "", adminKeys: admin.entry,
  rpId: "localhost", origin: ORIGIN, mailDomain: "", rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 },
  noSamples: true, adminPasskeys: "required", adminMail: "owner@purser.test",
  alerts: { email: { name: "test", send: async (m) => { mails.push(m); return { ok: true, status: 200, retryable: false }; } } },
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
    await p.setViewportSize({ width, height }); await p.emulateMedia({ colorScheme }); await p.waitForTimeout(120);
    ok(await p.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${name} fits, ${tag}`);
    if (shots) { await p.waitForTimeout(250); await p.screenshot({ path: join(shots, `${name}-${tag}.png`), fullPage }); }
  }
  await p.setViewportSize({ width: 1440, height: 900 });
}
async function person() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "light", permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage(), errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  return { page, errors };
}
const A = await person(), p = A.page, loggedOut = async () => { await p.click("button.linkish:has-text('Sign out')"); await p.waitForSelector("#pf-face"); };
try {
  await seedCommittedSanctionsList(env.sql);
  await p.goto(`${ORIGIN}/#/platform`); await p.waitForSelector("#pf-face"); await look(p, "1-door");
  ok(!(await p.isVisible("#pf-token")), "the admin key's field is out of the way");
  await p.click("#pf-first > summary"); await p.fill("#pf-token", "pck_acme_notreal"); await p.press("#pf-token", "Enter");
  await p.waitForSelector("text=This is a pilot key"); ok(await p.locator("a:has-text('Use it here')").getAttribute("href") === "#/sign-in", "a pilot key is shown where it does work"); await look(p, "2-pilot-key");
  // The first time: the admin key, then its passkey.
  await p.fill("#pf-token", admin.key); await p.press("#pf-token", "Enter"); await p.click("#pf-pk-make"); await p.waitForSelector("#pk-make", { timeout: 20_000 });
  await loggedOut(); await p.click("#pf-face"); await p.waitForSelector("#pk-make", { timeout: 20_000 }); ok(true, "Face ID alone opens it"); await loggedOut();
  // The code by e-mail.
  await p.click("#pf-mail"); await p.waitForSelector("#pf-code", { state: "visible" }); await look(p, "3-code");
  ok(mails.length === 1 && mails[0]!.to === "owner@purser.test", "one mail, to the owner's own address");
  await p.fill("#pf-code", "0000 0001"); await p.click("#pf-code-go"); await p.waitForSelector("text=That code is wrong, used or too old"); ok(true, "a wrong code is refused in words");
  await p.fill("#pf-code", /(\d{4} \d{4})/.exec(mails[0]!.text)![1]!); await p.press("#pf-code", "Enter"); await p.waitForSelector("#pk-make", { timeout: 20_000 }); ok(true, "the code opens the page");
  await p.waitForTimeout(600); await look(p, "4-in", true);
  await p.click("#pk-make"); await p.waitForSelector("text=/pck_/", { timeout: 60_000 }); ok(true, "and makes pilot keys, with nothing more asked");
  // Ten keys, one of them in use is asked about in the question; the clean-up asks for Face ID once, because the code is not enough.
  const two = await env.sql.all<{ id: string }>("SELECT id FROM tenants ORDER BY slug LIMIT 2");
  for (const [i, t] of two.entries()) {
    await env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, 'starter_key.opened', 'test', '{}')", [t.id, `se_door${i}`, new Date().toISOString()]);
    await env.sql.run("INSERT INTO try_spend (scope, micros) VALUES (?, ?)", [`co:${t.id}`, 184_000 + i * 90_000]);
  }
  await p.click("#pk-again"); await p.waitForSelector(".pk-row .pill.ok"); ok(/Active/.test(await p.innerText(".pk-row")) && /Claude \$0\.\d\d/.test(await p.innerText(".pk-row")), "who is active says so, with what Claude cost");
  await p.waitForTimeout(400); await look(p, "5-keys", true);
  await p.click("#pk-all"); await p.waitForSelector("#pk-all-yes"); await look(p, "6-clean-question", true); await p.click("#pk-all-yes");
  await p.waitForSelector(".pk-none", { timeout: 60_000 });
  const left = await env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM tenants WHERE closed_at IS NULL"), keys = await env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM api_keys WHERE revoked_at IS NULL");
  ok(left?.n === 0 && keys?.n === 0, `everything is gone in one go (${left?.n} open, ${keys?.n} keys)`); await look(p, "7-clean", true);
  await p.click("#pk-tab-companies"); ok(!(await p.isVisible("tr.gone")), "closed companies are out of sight"); await p.click(".pf-gone"); ok(await p.isVisible("tr.gone"), "and one press away"); await look(p, "8-companies", true); await p.click("#pf-make > summary"); ok(await p.isVisible("#pf-new-slug"), "the form for a new company opens on a press");
  const no = await p.evaluate(`fetch('/v1/admin/freeze').then((r)=>r.status)`); ok(no === 401, "without the session nothing opens");
  ok(A.errors.length === 0, `the page logs no error ${A.errors.join(" | ").slice(0, 300)}`);
} catch (e) { failed++; console.log(`FAIL  the walk stopped: ${String(e).slice(0, 600)}`); if (shots) await p.screenshot({ path: join(shots, "stopped.png") }); }
finally { await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true }); }
console.log(failed ? `admin door: ${failed} failed` : "admin door: all passed");
process.exit(failed ? 1 : 0);
