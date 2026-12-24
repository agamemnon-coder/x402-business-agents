// "Check your last year" in a browser (src/redesign/auditCheck.ts): the file never leaves the computer. After the page
// has loaded, ANY request fails this check, and so does anything stored, a console line, a policy violation, a page
// wider than the phone, small text, or a print of more than one A4. A test request at the end shows the watch works.
// Run: npx tsx test/browser/audit-check.check.ts [screenshot dir]
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { exampleOne } from "../../src/auditfile/exampleOne.js";
import { exampleTwo } from "../../src/auditfile/exampleTwo.js";
import { auditCheckCsp, auditCheckPage } from "../../src/redesign/auditCheck.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (!cond) failed++; console.log(`${cond ? "ok   " : "FAIL "} ${what}`); };

const served: string[] = [];
const server = createServer((req, res) => {
  served.push(req.url!);
  const lang = req.url === "/en" ? "en" : "nl";
  if (req.url === "/nl" || req.url === "/en") {
    const html = auditCheckPage(lang);
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": auditCheckCsp(html) });
    res.end(html);
    return;
  }
  const asset = /^\/assets\/([\w-]+\.(?:woff2|svg|png))(?:\?|$)/.exec(req.url!)?.[1];
  try {
    if (!asset) throw new Error("none");
    const body = readFileSync(new URL(`../../src/ui/${asset.endsWith("woff2") ? "" : "brand/"}${asset}`, import.meta.url));
    res.writeHead(200, { "content-type": asset.endsWith("svg") ? "image/svg+xml" : asset.endsWith("png") ? "image/png" : "font/woff2" });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const browser = await chromium.launch();

const hostile = exampleOne().xaf.replace("Leeg Adviesbureau", "&lt;img src=x onerror=fetch('/stolen')&gt; Advies").replace("Voorbeeld Installatie B.V.", "&lt;script&gt;fetch('/stolen')&lt;/script&gt;");
const file = (name: string, text: string) => ({ name, mimeType: "application/xml", buffer: Buffer.from(text) });

for (const [lang, width, height, dark] of [["nl", 390, 844, false], ["nl", 1280, 900, false], ["en", 390, 844, true]] as const) {
  const at = `${lang} ${width}${dark ? " dark" : ""}`;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: shots ? 2 : 1, colorScheme: dark ? "dark" : "light" });
  const page = await ctx.newPage(), asked: string[] = [], said: string[] = [];
  page.on("console", (m) => said.push(m.text()));
  page.on("pageerror", (e) => said.push(String(e)));
  await page.goto(`${origin}/${lang}`, { waitUntil: "networkidle" });
  if (shots) await page.screenshot({ path: `${shots}/${lang}-${width}-start.png` });
  ok(said.length === 0, `${at}: the page loads without a console line ${said.join(" | ").slice(0, 300)}`);

  // From here on nothing may be asked of anyone.
  ctx.on("request", (r) => { asked.push(r.url()); });
  page.on("websocket", (s) => asked.push(s.url()));
  const servedBefore = served.length;

  await page.setInputFiles("#ac-file", file("boeken.xaf", exampleTwo().xaf));
  await page.waitForSelector("#ac-out:not([hidden])");
  const n = await page.locator("#ac-out [data-kind]").count();
  ok(n >= 15, `${at}: a chosen file gives its list (${n} to look at)`);
  ok((await page.locator("#ac-out [data-group]").count()) === 3, `${at}: three groups`);
  ok(!/fraud|verloren|you lost/i.test(await page.locator("main").innerText()), `${at}: the page never says fraud or lost`);
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${at}: no wider than the screen`);
  const small = await page.evaluate(() => [...document.querySelectorAll("main *")].filter((e) => e.children.length === 0 && e.textContent!.trim() && e.getClientRects().length && parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.textContent!.slice(0, 40)));
  ok(small.length === 0, `${at}: no text under 16 px ${small.slice(0, 5).join(" | ")}`);
  if (shots) await page.screenshot({ path: `${shots}/${lang}-${width}-result.png`, fullPage: true });
  await page.emulateMedia({ media: "print" });
  const pdf = await page.pdf({ preferCSSPageSize: true, ...(shots ? { path: `${shots}/${lang}-${width}.pdf` } : {}) });
  const sheets = (pdf.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length;
  ok(sheets === 1, `${at}: prints on one A4 (${sheets})`);
  await page.emulateMedia({ media: "screen" });

  await page.click("#ac-one");
  await page.waitForFunction(() => /Voorbeeld Installatie/.test(document.querySelector("#ac-out:not([hidden]) h2")?.textContent ?? ""));
  ok((await page.locator("#ac-out [data-kind]").count()) === exampleOne().planted.length, `${at}: the first example shows its ${exampleOne().planted.length} planted faults`);
  if (shots) await page.screenshot({ path: `${shots}/${lang}-${width}-example.png`, fullPage: true });

  await page.setInputFiles("#ac-file", file("vijandig.xaf", hostile));
  await page.waitForFunction(() => /<script>/.test(document.querySelector("#ac-out:not([hidden]) h2")?.textContent ?? ""));
  ok((await page.locator("#ac-out img, #ac-out script").count()) === 0 && (await page.locator("#ac-out").innerText()).includes("<img src=x"), `${at}: a hostile name is only text`);

  await page.setInputFiles("#ac-file", file("foto.xml", '<!DOCTYPE a [<!ENTITY x SYSTEM "/stolen">]><auditfile>&x;</auditfile>'));
  await page.waitForFunction(() => /niet gelezen|not read/.test(document.querySelector("#ac-say")?.textContent ?? ""));
  ok(!(await page.locator("#ac-out").isVisible()), `${at}: a file with a doctype is refused, with a plain sentence`);

  await page.waitForTimeout(300);
  const kept = await page.evaluate(async () => [localStorage.length, sessionStorage.length, document.cookie.length, (await indexedDB.databases()).length, (await caches.keys()).length, (await navigator.serviceWorker.getRegistrations()).length].join());
  ok(kept === "0,0,0,0,0,0" && (await ctx.cookies()).length === 0, `${at}: nothing is stored (${kept})`);
  ok(said.length === 0, `${at}: no console line, no policy violation ${said.join(" | ").slice(0, 300)}`);
  ok(asked.length === 0 && served.length === servedBefore, `${at}: not one request after the file was chosen ${asked.concat(served.slice(servedBefore)).join(" ")}`);

  // The policy itself stops a request, and the watch sees an attempt that a page without the policy would make.
  ok(await page.evaluate(() => fetch("/probe").then(() => false, () => true)), `${at}: the policy refuses a request`);
  const open = await ctx.newPage();
  await open.route("**/open", (r) => r.fulfill({ contentType: "text/html", body: "<p>open</p>" }));
  await open.goto(`${origin}/open`);
  const watched = asked.length;
  await open.evaluate(() => fetch("/probe").catch(() => null));
  ok(asked.length > watched, `${at}: the watch notices a request when there is one`);
  await ctx.close();
}
await browser.close();
server.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
