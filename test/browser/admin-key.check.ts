// /tools/admin-key in Chromium, on this machine (src/ops/adminKeyPage.ts): the site's own answers (worker/src/core.ts
// pageResponse over the built pages, its CSP included) from a local server, no network beyond localhost.
// 1. The page makes a key: the key and the entry it shows parse (cloud/src/adminKeys.ts parseAdminKeys) and the key signs
//    in at a platform route of its scope (platformAdmin), and not at one outside it.
// 2. Copy puts the key on the clipboard; "I saved it" clears it from the page; leaving the page and coming back shows none.
// 3. A bad id is refused with the shared function's words. No request leaves the page after it loaded, nothing is in
//    localStorage or sessionStorage, the address never changes. At 1440 and 390 px: nothing wider than the screen; no
//    console or CSP error.
// npx tsx test/browser/admin-key.check.ts [screenshot dir]
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { parseAdminKeys, platformAdmin } from "../../cloud/src/adminKeys.js";
import { ADMIN_KEY_PATH } from "../../src/ops/adminKeyPage.js";
import { buildPages } from "../../src/relay/assets.js";
import { notFoundResponse, pageResponse } from "../../worker/src/core.js";

const shots = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const pages = buildPages();
const server = createServer(async (req, res) => {
  const r = pageResponse(new Request(`http://localhost${req.url}`), pages) ?? notFoundResponse(pages);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const port = (server.address() as { port: number }).port;
// localhost is a secure context, so WebCrypto and the clipboard work as on the deployed HTTPS site.
const ORIGIN = `http://localhost:${port}`;

const browser = await chromium.launch();
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ORIGIN });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(`${ORIGIN}${ADMIN_KEY_PATH}`, { waitUntil: "networkidle" });
    const after: string[] = [];
    page.on("request", (r) => { if (!r.url().startsWith("data:")) after.push(r.url()); });
    const tag = `${width}px`;

    // The id and the scopes are under "Options", closed at first: a key can be made with what is filled in already.
    ok(await page.isHidden("#k-id") && (await page.inputValue("#k-id")) !== "", `${tag}: the options start closed, with an id filled in`);
    await page.click("details.opts:has(#k-id) > summary");
    // A bad id: refused with the shared function's words.
    await page.fill("#k-id", "Max!");
    await page.check("#k-scope-read");
    await page.click("#k-make");
    await page.waitForFunction(() => document.getElementById("k-status")!.textContent !== "");
    ok(/^Not made: an admin key's id is 3 to 40 lowercase letters/.test(await page.textContent("#k-status") ?? ""), `${tag}: a bad id is refused, in the shared function's words`);
    ok(await page.isHidden("#k-secret"), `${tag}: no key shown after a refusal`);

    // A good one: read and tenants, 30 days.
    await page.fill("#k-id", "max-2026q4");
    await page.check("#k-scope-tenants");
    await page.click("#k-make");
    await page.waitForSelector("#k-secret:not([hidden])");
    const key = (await page.textContent("#k-key"))!.trim();
    const entry = (await page.textContent("#k-entry"))!.trim();
    ok(/^pak_max-2026q4_[A-Za-z0-9_-]{43}$/.test(key), `${tag}: the key has the CLI's shape`);
    ok(/^max-2026q4:[0-9a-f]{64}:tenants\+read:\d{4}-\d{2}-\d{2}$/.test(entry), `${tag}: the entry has the CLI's shape (${entry.replace(/:[0-9a-f]{64}:/, ":…:")})`);
    const parsed = parseAdminKeys(entry);
    ok(parsed.skipped.length === 0 && parsed.keys[0]?.id === "max-2026q4", `${tag}: parseAdminKeys accepts the entry`);
    const cfg = { adminKeys: entry, adminTokenSha256: "" };
    ok((await platformAdmin(cfg, `Bearer ${key}`, "POST /v1/admin/tenants", new Date())).ok, `${tag}: the key signs in at a route of its scope`);
    ok(!(await platformAdmin(cfg, `Bearer ${key}`, "POST /v1/try/admin", new Date())).ok, `${tag}: and not at one outside it`);
    if (shots) await page.screenshot({ path: `${shots}/admin-key-${width}.png`, fullPage: true });

    await page.click("#k-copy-key");
    await page.waitForFunction(() => document.getElementById("k-key-status")!.textContent !== "");
    ok(await page.evaluate(() => navigator.clipboard.readText()) === key, `${tag}: Copy the key puts the key on the clipboard`);
    await page.click("#k-saved");
    ok((await page.textContent("#k-key")) === "" && await page.isHidden("#k-secret") && await page.isVisible("#k-done"), `${tag}: "I saved it" clears the key from the page`);
    ok((await page.content()).indexOf(key) === -1, `${tag}: the key is nowhere in the page after that`);
    ok(await page.isVisible("#k-entry-box"), `${tag}: the entry stays to paste`);

    // Make one more, leave the page, come back: no key.
    await page.click("#k-make");
    await page.waitForSelector("#k-secret:not([hidden])");
    const second = (await page.textContent("#k-key"))!.trim();
    ok(second !== key && second.startsWith("pak_max-2026q4_"), `${tag}: a second press makes a new key`);
    ok(await page.evaluate(() => localStorage.length + sessionStorage.length) === 0, `${tag}: nothing in localStorage or sessionStorage`);
    ok(page.url() === `${ORIGIN}${ADMIN_KEY_PATH}`, `${tag}: the address never changed`);
    ok(after.length === 0, `${tag}: no request after the page loaded${after.length ? ` (${after.join(", ")})` : ""}`);
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${tag}: nothing wider than the screen`);
    await page.goto(`${ORIGIN}/security`);
    await page.goBack({ waitUntil: "load" });
    ok((await page.textContent("#k-key")) === "" && await page.isHidden("#k-secret"), `${tag}: back on the page after leaving it, no key`);
    ok(errors.length === 0, `${tag}: no console or CSP error${errors.length ? ` (${errors.join(" | ")})` : ""}`);
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `\n${failed} FAILED` : "\nall ok");
process.exit(failed ? 1 : 0);
