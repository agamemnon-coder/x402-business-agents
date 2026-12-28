// Trusted Types in a real browser (P11-007, X-PLAN-042), on this machine, test data only: the site, Purser Cloud and the
// local payables page, each as it is served.
//   1. on every page, what an injected script would do is refused by the browser itself: markup into innerHTML, outerHTML,
//      insertAdjacentHTML, document.write and srcdoc, an event handler as an attribute, a script's address, a worker, eval,
//      a string to a timer, and a policy of its own that lets everything through;
//   2. the pages themselves break no rule of theirs: no violation while they load, and the portal's late files come;
//   3. a supplier's PDF is drawn in the portal's sandboxed frame and on the payables page, under their own policies;
//   4. a browser that does not know Trusted Types (the directives taken out, window.trustedTypes gone) shows the same.
//   npx tsx test/browser/trusted-types.check.ts
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrowserContext, Page } from "playwright";
import { startLocalRelay } from "../../src/relay/local.js";
import { ingestDocument } from "../../src/ap/inbox.js";
import { parserOnly } from "../../src/e2e/setup.js";
import { openDb } from "../../src/db/open.js";
import { payablesApp } from "../../src/servers/payables.js";
import { pdfOf } from "../fakes/pdf.js";
import { portalWorld, type PortalSession } from "./support/portalWorld.js";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
let failed = 0;
const ok = (cond: unknown, what: string, more = "") => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}${more ? `: ${more}` : ""}`); } };

const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "tt-"));
const site = await startLocalRelay({ port: 0, token: "trusted-types-check" });
const w = await portalWorld();
const db = openDb(":memory:");
const inbox = { dir, reader: parserOnly, now: () => new Date("2026-12-02T09:00:00Z") };
const PDF = await pdfOf("INVOICE\nBergtex AG\nInvoice number: BTX-7\nInvoice date: 1 December 2026\nDue date: 20 December 2026\nTotal: EUR 120.00");
const inv = await ingestDocument(db, inbox, { filename: "bergtex.pdf", mime: "application/pdf", bytes: PDF, source: "upload" });
if (inv.kind !== "invoice") throw new Error(`the test invoice was not read: ${inv.kind}`);
// A browser that does not know the two directives passes over them: for it, the servers here leave them out.
let known = true;
const asKnown = (csp: string) => (known ? csp : csp.split(";").filter((d) => !/trusted-types/.test(d)).join(";"));
w.instead.csp = asKnown;
const app = payablesApp(db, { inbox, rail: null, payeeNames: null, notify: () => undefined });
const payables = createServer((req, res) => {
  const set = res.setHeader.bind(res);
  res.setHeader = (k, v) => set(k, k.toLowerCase() === "content-security-policy" ? asKnown(String(v)) : v);
  app(req, res);
}).listen(0, "127.0.0.1");
await new Promise<void>((r) => payables.once("listening", () => r()));
const pay = `http://127.0.0.1:${(payables.address() as AddressInfo).port}`;
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});

type Seen = { violations: string[]; errors: string[] };
async function context(o: { session?: PortalSession; without?: boolean } = {}): Promise<{ ctx: BrowserContext; seen: Seen }> {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: "block", reducedMotion: "reduce" }), seen: Seen = { violations: [], errors: [] };
  await ctx.exposeFunction("__violation", (v: string) => { seen.violations.push(v); });
  await ctx.addInitScript({ content: `window.__name=(f)=>f;document.addEventListener('securitypolicyviolation',(e)=>{window.__violation(e.violatedDirective+' '+e.blockedURI+' '+(e.sample||'')+' '+location.pathname)});
${o.session ? `if(window.top===window)try{sessionStorage.setItem('purser.cloud.session',${JSON.stringify(JSON.stringify(o.session))});(()=>{const real=Date,off=${w.cloud.clock.now.getTime()}-real.now();window.Date=class extends real{constructor(...a){if(a.length)super(...a);else super(real.now()+off)}static now(){return real.now()+off}}})()}catch(e){}` : ""}
${o.without ? "delete window.trustedTypes;delete Window.prototype.trustedTypes;" : ""}` });
  ctx.on("page", (p) => { p.on("pageerror", (e) => seen.errors.push(`${new URL(p.url()).pathname}: ${e.message}`)); });
  return { ctx, seen };
}

/** What an injected script tries on the page it is in; the names of the tries that went through. */
const inject = (p: Page) => p.evaluate(async () => {
  // In a turn of the page's own: while Playwright's own call runs, the browser allows eval whatever the page's policy says.
  await new Promise((go) => setTimeout(go, 0));
  const through: string[] = [], bad = "<img src=x onerror=\"window.__ran=1\">", svg = "<svg onload=\"window.__ran=1\"></svg>", d = document.createElement("div");
  document.body.append(d);
  // Pairs, not an object: a named function would need the bundler's helper in the page (test/page-functions.test.ts).
  const tries: [string, () => unknown][] = [
    ["innerHTML", () => { d.innerHTML = bad; }], ["innerHTML, an svg with a handler", () => { d.innerHTML = svg; }], ["innerHTML, plain words in bold", () => { d.innerHTML = "<b>Paid</b>"; }],
    ["outerHTML", () => { d.outerHTML = bad; }], ["insertAdjacentHTML", () => { d.insertAdjacentHTML("beforeend", bad); }], ["document.write", () => { document.write(bad); }], ["srcdoc", () => { document.createElement("iframe").srcdoc = bad; }],
    ["setAttribute onclick", () => { d.setAttribute("onclick", "window.__ran=1"); d.click(); if ((window as { __ran?: number }).__ran !== 1) throw new Error("not run"); }],
    ["script.src", () => { document.createElement("script").src = "https://evil.example/x.js"; }], ["script.src, this origin", () => { document.createElement("script").src = "/evil.js"; }], ["script.text", () => { document.createElement("script").text = "window.__ran=1"; }],
    ["worker", () => { new Worker("data:text/javascript,1"); }], ["eval", () => { (0, eval)("window.__ran=1"); }], ["new Function", () => { new Function("window.__ran=1")(); }], ["a string to a timer", () => { (setTimeout as (s: string, n: number) => void)("window.__ran=1", 0); }],
    ["a policy that lets everything through", () => { (window as unknown as { trustedTypes: { createPolicy(n: string, r: object): unknown } }).trustedTypes.createPolicy("all", Object.fromEntries([["createHTML", (s: string) => s]])); }],
    ["a second default policy", () => { (window as unknown as { trustedTypes: { createPolicy(n: string, r: object): unknown } }).trustedTypes.createPolicy("default", Object.fromEntries([["createHTML", (s: string) => s]])); }],
  ];
  for (const [name, go] of tries) { try { go(); through.push(name); } catch { /* refused */ } }
  return new Promise<string[]>((done) => setTimeout(() => { if ((window as { __ran?: number }).__ran) through.push("it ran"); done(through); }, 50));
});

const PAGES: [string, string, string[]][] = [
  ["the site", site.url, ["/", "/?dashboard", "/proof", "/watch", "/verify", "/business", "/nl", "/faq", "/security", "/status", "/connections", "/metal/report", "/approve/P-0001", "/enrol", "/policy", "/app", "/offline", "/inbox", "/month", "/film", "/lab", "/tools/admin-key", "/no/such/page"]],
  ["Purser Cloud", w.origin, ["/", "/ask", "/tools/breach-desk", "/tools/admin-passkey", "/v1/agents/verify", "/connect-ai", "/approve/AP-1", "/pdfview", "/offline"]],
  ["the payables page", pay, ["/", "/transactions", "/?lang=nl"]],
];
for (const [name, base, paths] of PAGES) {
  const { ctx, seen } = await context();
  for (const path of paths) {
    const p = await ctx.newPage();
    seen.violations.length = 0; seen.errors.length = 0;
    await p.goto(`${base}${path}`, { waitUntil: "load" });
    await p.waitForTimeout(300);
    const own = seen.violations.filter((v) => /trusted-types/.test(v)), broke = seen.errors.filter((e) => /Trusted|policy/i.test(e));
    ok(!own.length && !broke.length, `${name} ${path}: its own script breaks no rule`, [...own, ...broke].join(" | ").slice(0, 400));
    // The page with a default policy already has it; one that made none could still be given a first one by an injected
    // script, but only where its list names "default": there the policy must be in place before anything else runs.
    const through = await inject(p);
    ok(!through.length, `${name} ${path}: an injected sink is refused, each one`, through.join(", "));
    await p.close();
  }
  await ctx.close();
}

for (const without of [false, true]) {
  known = !without;
  const as = without ? "without Trusted Types" : "with Trusted Types", { ctx, seen } = await context({ session: w.guest, without });
  const p = await ctx.newPage();
  await p.goto(`${w.origin}/#/overview`);
  const is = await p.evaluate(() => { const d = document.createElement("div"); let set = true; try { d.innerHTML = "<b>x</b>"; } catch { set = false; } return { knows: "trustedTypes" in window, set }; });
  ok(is.knows === !without && is.set === without, `${as}: the browser is what it is meant to be`, JSON.stringify(is));
  let icons = 0;
  for (const at of ["overview", "invoices", "books", "agents", "settings"]) {
    await p.evaluate((h) => { location.hash = `#/${h}`; }, at);
    await p.waitForFunction(() => { const v = document.getElementById("view"); return !!v && !v.querySelector(".skel") && !!v.querySelector("h1,h2"); }, undefined, { timeout: 30_000 }).catch(() => undefined);
    ok(await p.locator("#view h1, #view h2").count() > 0 && !(await p.locator("#part-again").count()), `${as}: the portal's ${at} opens, its late files too`);
    icons += await p.locator(".ic svg").count();
  }
  ok(icons > 10, `${as}: the icons are drawn (${icons})`);
  // The PDF frame as the invoice's page uses it: made sandboxed, handed the bytes by postMessage.
  const drawn = await p.evaluate(async (bytes) => {
    // Far below the edge of the screen, where a browser gives a frame no animation frames: it is drawn all the same.
    const far = document.createElement("div"); far.style.height = "4000px"; document.body.append(far); scrollTo(0, 0);
    const f = document.createElement("iframe"); f.setAttribute("sandbox", "allow-scripts"); f.src = "/pdfview";
    return new Promise<string>((done) => {
      setTimeout(() => done("no answer"), 25_000);
      addEventListener("message", (e) => { if (e.source !== f.contentWindow) return; const d = e.data as { type: string; h?: number }; if (d.type === "ready") { const b = new Uint8Array(bytes).buffer; f.contentWindow!.postMessage({ type: "pdf", data: b }, "*", [b]); } else done(d.type === "size" ? `size ${d.h}` : d.type); });
      document.body.append(f);
    });
  }, [...PDF]);
  ok(/^size [1-9]\d{2,}/.test(drawn), `${as}: the PDF frame draws a supplier's PDF`, drawn);
  await p.goto(`${pay}/invoices/${inv.invoice.id}`);
  await p.waitForFunction(() => [...document.querySelectorAll("canvas")].some((c) => c.width > 200 && c.height > 200), undefined, { timeout: 25_000 }).then(() => ok(true, `${as}: the payables page draws it too`), () => ok(false, `${as}: the payables page draws it too`));
  ok(await p.locator(".ic svg").count() > 2, `${as}: and its icons`);
  // The one refusal the look above asked for itself is left out.
  const own = seen.violations.filter((v) => /trusted-types/.test(v)).slice(without ? 0 : 1);
  ok(!own.length && !seen.errors.length, `${as}: no rule broken, no error`, [...own, ...seen.errors].join(" | ").slice(0, 600));
  await ctx.close();
}

await browser.close();
site.server.closeAllConnections(); site.server.close(); payables.closeAllConnections(); payables.close();
await w.close();
rmSync(dir, { recursive: true, force: true });
console.log(failed ? `\n${failed} fail` : "\nAll of it holds");
process.exit(failed ? 1 : 0);
