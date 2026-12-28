// The pilot pass, the whole sign-up in Chromium (22 Dec 2026; src/redesign/pilotPass.ts, src/redesign/business.ts):
// /business served with its own policy, the site Worker's pilot desk (worker/src/pilotDesk.ts) with its bot check on,
// and its sign-in (worker/src/pilotSignin.ts) with Google faked (its consent answered here, its token endpoint a fake).
// At 1440 and 390 px, light and dark: the empty pass, the e-mail fields behind "Continue with e-mail", the seal engraved as
// the person types (and no request made for it), sending, sent, the pass saved as a picture (its file named by the
// reference), already sent, a sign-in that sends by itself, a sign-in that failed, too many tries, no connection; a
// closed dialog that keeps what was typed; no horizontal scroll and the button above a phone's keyboard; without
// script, the form complete; axe in both themes. Test money only; nothing leaves this machine.
// npx tsx test/browser/pilot-pass.check.ts [screenshot dir] [axe.min.js] [video dir]
import Database from "better-sqlite3";
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { BUSINESS_CSP, BUSINESS_PAGE } from "../../src/servers/dashboard.js";
import { PilotDesk } from "../../worker/src/pilotDesk.js";
import type { PilotConfirmSend } from "../../worker/src/pilotMail.js";
import { pilotSigninResponse, PROVIDERS, signinTicketCheck, type SigninDeps } from "../../worker/src/pilotSignin.js";
import { PILOT_CHALLENGE_PATH, PILOT_FUNNEL_PATH, PILOT_REQUEST_PATH } from "../../src/business/pilotRequest.js";
import { CONFIRM_ASKED, PILOT_CONFIRM_PATH } from "../../src/business/pilotRequest.js";
import { KEEP_WORDS, PASS_ALREADY, PASS_BEFORE, PASS_REQUESTED, PILOT_OFFLINE, PILOT_TOO_MANY } from "../../src/redesign/pilotPass.js";
import { PILOT_SIGNIN_FAILED } from "../../src/redesign/business.js";
import { sqlOver } from "../support/trySign.js";

const shots = process.argv[2] ?? "";
const AXE = process.argv[3] ? readFileSync(process.argv[3], "utf8") : "";
const films = process.argv[4] ?? "";
for (const d of [shots, films]) if (d) mkdirSync(d, { recursive: true });
const PORT = 9300 + Math.floor(Math.random() * 100), ORIGIN = `http://localhost:${PORT}`;
const RELAY = "relay-token-for-the-pilot-pass-check";
let failed = 0, ips = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

// The desk with its bot check on (as the Worker runs it), its own database, the sign-in's ticket check.
const mails: { to: string; link: string | undefined }[] = [];
const mailer: PilotConfirmSend = async (to, _ref, _days, _pass, more) => { mails.push({ to, link: more?.link }); return { channel: "email", ok: true, status: 200, error: null }; };
let desk = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "t", botCheck: true, log: () => {}, confirm: mailer, signin: signinTicketCheck(RELAY) });
const SIGNIN_ENV: Record<string, string> = {
  OAUTH_GOOGLE_CLIENT_ID: "1234-test.apps.googleusercontent.com", OAUTH_GOOGLE_CLIENT_SECRET: "google-client-secret-for-tests",
  OAUTH_MICROSOFT_CLIENT_ID: "00000000-0000-0000-0000-000000000000", OAUTH_MICROSOFT_CLIENT_SECRET: "microsoft-secret-for-tests",
  OAUTH_GITHUB_CLIENT_ID: "Iv1.testtesttest", OAUTH_GITHUB_CLIENT_SECRET: "github-secret-for-tests",
};
const nonces = new Map<string, string>();
let signins = 0;
const b64u = (s: string) => Buffer.from(s).toString("base64url");
const fakeFetch: SigninDeps["fetch"] = async (url, init) => {
  if (url !== PROVIDERS.google.token) return new Response("", { status: 404 });
  const code = new URLSearchParams(String(init.body)).get("code") ?? "";
  const t = Math.floor(Date.now() / 1000);
  return Response.json({ id_token: `${b64u('{"alg":"RS256"}')}.${b64u(JSON.stringify({ iss: "https://accounts.google.com", aud: SIGNIN_ENV.OAUTH_GOOGLE_CLIENT_ID, sub: `sub-grace-${signins}`, email: `grace${signins++}@northwind.example`, email_verified: true, name: "Grace Hopper", iat: t, exp: t + 600, nonce: nonces.get(code) ?? "" }))}.sig` });
};
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const ch of req) chunks.push(ch as Buffer);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  // http://localhost holds no __Host- cookie: the harness carries them under a plain name, nothing else changed.
  const jar = headers.get("cookie");
  if (jar) headers.set("cookie", jar.replace(/(^|;\s*)host_(pilot_[a-z]+)=/g, "$1__Host-$2="));
  const request = new Request(`${ORIGIN}${req.url}`, { method: req.method, headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) });
  const path = new URL(request.url).pathname;
  let r: Response;
  if (path === "/business") r = new Response(BUSINESS_PAGE, { headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": BUSINESS_CSP } });
  else if (path === "/assets/inter.woff2") r = new Response(readFileSync("src/ui/inter.woff2"), { headers: { "content-type": "font/woff2" } });
  else if (path === "/assets/mona-sans.woff2") r = new Response(readFileSync("src/ui/mona-sans.woff2"), { headers: { "content-type": "font/woff2" } });
  else if (path === PILOT_REQUEST_PATH || path === PILOT_CHALLENGE_PATH || path === PILOT_FUNNEL_PATH || path === PILOT_CONFIRM_PATH) r = await desk.fetch(request);
  else r = (await pilotSigninResponse(request, SIGNIN_ENV, { secret: RELAY, fetch: fakeFetch, log: () => {} })) ?? new Response("not found", { status: 404 });
  const h: Record<string, string | string[]> = {};
  r.headers.forEach((v, k) => { if (k !== "set-cookie") h[k] = v; });
  const loc = r.headers.get("location") ?? "";
  if (loc.startsWith(PROVIDERS.google.authorize)) {
    const u = new URL(loc), code = `code-${Math.random().toString(36).slice(2)}`;
    nonces.set(code, u.searchParams.get("nonce") ?? "");
    h.location = `${u.searchParams.get("redirect_uri")}?code=${code}&state=${u.searchParams.get("state")}`;
  }
  const cookies = r.headers.getSetCookie();
  if (cookies.length) h["set-cookie"] = cookies.map((c) => c.replace(/^__Host-/, "host_").replace(/; Secure/, ""));
  res.writeHead(r.status, h);
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, r));

const browser: Browser = await chromium.launch();
type Scheme = "light" | "dark";
async function open(width: number, scheme: Scheme, o: { js?: boolean; height?: number; video?: boolean; bypassCSP?: boolean } = {}) {
  const phone = width < 600;
  const ctx: BrowserContext = await browser.newContext({ viewport: { width, height: o.height ?? (phone ? 844 : 900) }, deviceScaleFactor: 2, colorScheme: scheme, javaScriptEnabled: o.js ?? true, acceptDownloads: true, extraHTTPHeaders: { "cf-connecting-ip": `198.51.100.${++ips}` },
    ...(phone ? { isMobile: true, hasTouch: true } : {}), ...(o.bypassCSP ? { bypassCSP: true } : {}), ...(o.video && films ? { recordVideo: { dir: films, size: { width, height: o.height ?? 900 } } } : {}) });
  await ctx.route((u) => !u.toString().startsWith(ORIGIN), (route) => route.abort());
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const asked: string[] = [];
  page.on("request", (r) => asked.push(`${r.method()} ${new URL(r.url()).pathname}`));
  return { ctx, page, errors, asked };
}
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
const dialogOpen = async (page: Page) => { await page.click("#pilot-open"); await page.waitForSelector("#pilot:popover-open"); };
const settle = (page: Page, ms = 1700) => page.waitForTimeout(ms);

async function walk(width: number, scheme: Scheme) {
  const tag = `${width}-${scheme}`, phone = width < 600, mail = `ada-${tag}@northwind.example`;
  const v = await open(width, scheme, { video: width === 1440 && scheme === "light" });
  const { page, errors, asked } = v;
  await page.goto(`${ORIGIN}/business`);
  await dialogOpen(page);
  await page.waitForSelector("#pilot-google:not([hidden])");
  await settle(page, 600);
  ok(await page.locator("#pilot-pass").isVisible(), `${tag}: the pass beside the sign-up`);
  ok((await page.textContent("#pp-state"))?.trim() === PASS_BEFORE, `${tag}: before anything is typed, "${PASS_BEFORE}"`);
  ok(!(await page.locator("#pilot-form").isVisible()), `${tag}: with sign-in buttons, the e-mail fields wait behind "Continue with e-mail"`);
  const order = await page.$$eval("#pilot-sso a:not([hidden])", (as) => as.map((a) => a.id));
  ok(order.join() === "pilot-google,pilot-microsoft,pilot-github", `${tag}: Google, Microsoft, GitHub (${order.join()})`);
  const radius = await page.$eval("#pilot-google", (a) => getComputedStyle(a).borderRadius);
  ok(radius === "12px", `${tag}: the sign-in buttons have 12 px corners, no pill (${radius})`);
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ok(scroll <= 0, `${tag}: no horizontal scroll (${scroll})`);
  await shot(page, `pass-${tag}-1-empty`);

  await page.click("#pilot-mail");
  await page.waitForSelector("#pilot-form", { state: "visible" });
  const before = asked.length;
  await page.fill('input[name="name"]', "Ada Jansen");
  await page.fill('input[name="email"]', mail);
  await settle(page, 2000);
  const sawSeal = await page.$$eval("#pp-seal canvas", (cs) => cs.filter((c) => (c as HTMLCanvasElement).width > 0).length);
  ok(sawSeal >= 2, `${tag}: the seal is engraved as the person types (${sawSeal} printings)`);
  const made = asked.slice(before).filter((r) => !r.endsWith(PILOT_CHALLENGE_PATH) && !r.endsWith(PILOT_FUNNEL_PATH));
  ok(made.length === 0, `${tag}: typing makes no request for the pass (only the bot check and the counter, as before)${made.length ? `: ${made.join(", ")}` : ""}`);
  if (phone) {
    const box = await page.$eval("#pilot-form .act button", (b) => { const r = b.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; });
    const vh = await page.evaluate(() => (visualViewport ? visualViewport.height : innerHeight));
    ok(box.bottom > 0 && box.top < vh, `${tag}: the send button is on screen while typing (${Math.round(box.top)}..${Math.round(box.bottom)} of ${Math.round(vh)})`);
  }
  ok(await page.locator("#pilot-mail").isVisible(), `${tag}: "Continue with e-mail" stays in sight once opened`);
  await shot(page, `pass-${tag}-2-typing`);
  // The line under the button follows what is added: details, then a sample invoice.
  ok((await page.textContent("#pilot-keep"))?.trim() === KEEP_WORDS.plain, `${tag}: "${KEEP_WORDS.plain}"`);
  await page.click("details.pr-more > summary");
  await page.fill('input[name="phone"]', "+31 6 1234 5678");
  ok((await page.textContent("#pilot-keep"))?.trim() === KEEP_WORDS.details, `${tag}: with a detail added: "${KEEP_WORDS.details}"`);
  await page.setInputFiles('input[name="invoice"]', { name: "sample.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%test money sample\n") });
  ok((await page.textContent("#pilot-keep"))?.trim() === KEEP_WORDS.invoice, `${tag}: with a sample invoice: "${KEEP_WORDS.invoice}"`);
  if (!phone) await shot(page, `pass-${tag}-2b-details`);
  await page.click("#pilot-fx");
  await page.fill('input[name="phone"]', "");
  await page.click("details.pr-more > summary");

  // Closed and opened again: what was typed is kept.
  await page.click("button.bzx");
  await page.waitForSelector("#pilot:not(:popover-open)", { state: "attached" });
  await dialogOpen(page);
  ok((await page.inputValue('input[name="email"]')) === mail, `${tag}: a closed dialog opened again keeps what was typed`);

  // Sending: held a moment, so it shows.
  await page.route(`${ORIGIN}${PILOT_REQUEST_PATH}`, async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
  const terms = page.locator(`#pilot-form input[name="terms_accepted"]`);
  if (await terms.count()) await terms.check();
  await page.click("#pilot-form .act button");
  await page.waitForTimeout(400);
  await shot(page, `pass-${tag}-3-sending`);
  await page.waitForSelector("#pilot-done:not([hidden])", { timeout: 30_000 });
  await page.unroute(`${ORIGIN}${PILOT_REQUEST_PATH}`);
  await settle(page, 1600);
  const ref = (await page.textContent("#pp-ref"))?.trim() ?? "";
  ok(/^PR-[A-Z0-9]{10}$/.test(ref), `${tag}: the pass is stamped with the request's reference (${ref})`);
  ok((await page.textContent("#pp-state"))?.trim() === PASS_REQUESTED, `${tag}: "${PASS_REQUESTED}"`);
  ok(/^\d{1,2} [A-Z][a-z]+ 20\d\d$/.test((await page.textContent("#pp-date"))?.trim() ?? ""), `${tag}: and the day`);
  await shot(page, `pass-${tag}-4-sent`);
  if (!phone) {
    const dl = page.waitForEvent("download");
    await page.click("#pp-save");
    const file = await dl;
    ok(file.suggestedFilename() === `purser-pilot-${ref}.png`, `${tag}: saved as a picture named by the reference alone (${file.suggestedFilename()})`);
    if (shots) await file.saveAs(join(shots, `pass-${tag}-saved.png`));
  }
  ok(!errors.length, `${tag}: no console or CSP error${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  await v.ctx.close();

  // Already sent: the same name and e-mail again, from a new page (the desk's first answer, 200).
  const a = await open(width, scheme);
  await a.page.goto(`${ORIGIN}/business`);
  await dialogOpen(a.page);
  await a.page.waitForSelector("#pilot-google:not([hidden])");
  await a.page.click("#pilot-mail");
  await a.page.fill('input[name="name"]', "Ada Jansen");
  await a.page.fill('input[name="email"]', mail);
  await a.page.click("#pilot-form .act button");
  await a.page.waitForSelector("#pilot-done:not([hidden])", { timeout: 30_000 });
  await settle(a.page, 1600);
  ok((await a.page.textContent("#pp-state"))?.trim() === PASS_ALREADY, `${tag}: sent again: "${PASS_ALREADY}"`);
  await shot(a.page, `pass-${tag}-5-already`);
  await a.ctx.close();

  // A browser that fills in forms by itself (28 Dec 2026): the hidden field too. The mail comes, its link shows a button, and
  // the press confirms the address.
  const e = await open(width, scheme), auto = `auto-${width}-${scheme}@northwind.example`;
  await e.page.goto(`${ORIGIN}/business`); await dialogOpen(e.page); await e.page.waitForSelector("#pilot-google:not([hidden])"); await e.page.click("#pilot-mail");
  await e.page.fill('input[name="name"]', "Edge User"); await e.page.fill('input[name="email"]', auto);
  await e.page.evaluate(`document.querySelector('[name="leave_this_blank"]').value = "https://northwind.example"`);
  await e.page.click("#pilot-form .act button"); await e.page.waitForSelector("#pilot-done:not([hidden])", { timeout: 30_000 }); await settle(e.page, 900);
  ok(await e.page.innerText("#pilot-done-mail") === CONFIRM_ASKED, `${tag}: a filled hidden field: sent all the same, and the page asks for the press in the mail`);
  await shot(e.page, `pass-${tag}-5b-confirm-asked`);
  const link = mails.find((m) => m.to === auto)?.link; ok(!!link, `${tag}: and the mail went out`);
  await e.page.goto(link!.replace("https://purseragent.com", ORIGIN)); await shot(e.page, `pass-${tag}-5c-is-this-yours`);
  ok(await e.page.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${tag}: the page behind the link fits`);
  await e.page.click("button"); await e.page.waitForSelector("h1:has-text('Confirmed')", { timeout: 10_000 }); ok(true, `${tag}: one press confirms it`); await shot(e.page, `pass-${tag}-5d-confirmed`);
  await e.ctx.close();

  // Signed in with Google (the stand-in): the request sends itself, this tab started the sign-in.
  const s = await open(width, scheme);
  await s.page.goto(`${ORIGIN}/business`);
  await dialogOpen(s.page);
  await s.page.waitForSelector("#pilot-google:not([hidden])");
  await s.page.click("#pilot-google");
  await s.page.waitForSelector("#pilot-done:not([hidden])", { timeout: 30_000 });
  await settle(s.page, 1800);
  ok((await s.page.textContent("#pp-state"))?.trim() === PASS_REQUESTED, `${tag}: a sign-in this tab started sends the request, and the pass is stamped`);
  ok(!(await s.page.url()).includes("grace") && !(await s.page.url()).includes("Grace"), `${tag}: no name or e-mail in the address`);
  await shot(s.page, `pass-${tag}-6-signed-in`);
  await s.ctx.close();

  // A sign-in that failed; too many tries; no connection.
  const f = await open(width, scheme);
  await f.page.goto(`${ORIGIN}/business?signin=failed#pilot`);
  await f.page.waitForSelector("#pilot:popover-open");
  await f.page.waitForSelector("#pilot-status:not([hidden])");
  await settle(f.page, 500);
  ok((await f.page.textContent("#pilot-status"))?.trim() === PILOT_SIGNIN_FAILED && await f.page.locator("#pilot-form").isVisible(), `${tag}: a failed sign-in is said, and the e-mail fields are open`);
  await shot(f.page, `pass-${tag}-7-signin-failed`);
  await f.page.fill('input[name="name"]', "Ada");
  await f.page.fill('input[name="email"]', `2${mail}`);
  await f.page.route(`${ORIGIN}${PILOT_REQUEST_PATH}`, (route) => route.fulfill({ status: 429, contentType: "application/json", body: JSON.stringify({ error: "too many requests from this address; wait ten minutes" }) }));
  await f.page.click("#pilot-form .act button");
  await f.page.waitForFunction((t) => document.getElementById("pilot-status")?.textContent === t, PILOT_TOO_MANY);
  ok((await f.page.textContent("#pp-state"))?.trim() === PASS_BEFORE, `${tag}: too many tries: said, the pass not stamped`);
  await shot(f.page, `pass-${tag}-8-too-many`);
  await f.page.unroute(`${ORIGIN}${PILOT_REQUEST_PATH}`);
  await f.page.route(`${ORIGIN}${PILOT_REQUEST_PATH}`, (route) => route.abort("internetdisconnected"));
  await f.page.click("#pilot-form .act button");
  await f.page.waitForFunction((t) => document.getElementById("pilot-status")?.textContent === t, PILOT_OFFLINE);
  ok((await f.page.inputValue('input[name="email"]')) === `2${mail}`, `${tag}: no connection: said, and what was typed is kept`);
  await shot(f.page, `pass-${tag}-9-offline`);
  await f.ctx.close();
}

for (const width of [1440, 390]) for (const scheme of ["light", "dark"] as const) await walk(width, scheme);

// Without script: the popover still opens; the form is there and posts as a form; the plain rings in the seal's place.
for (const width of [1440, 390]) {
  const n = await open(width, "light", { js: false });
  await n.page.goto(`${ORIGIN}/business`);
  await n.page.click("#pilot-open");
  await n.page.waitForTimeout(300);
  ok(await n.page.locator("#pilot-form").isVisible() && await n.page.locator(".pp-rings").isVisible(), `${width}: without script, the form and the plain rings`);
  ok((await n.page.$eval("#pilot-form", (f) => (f as HTMLFormElement).method + " " + new URL((f as HTMLFormElement).action).pathname)) === `post ${PILOT_REQUEST_PATH}`, `${width}: without script, the form posts as a form`);
  await shot(n.page, `pass-${width}-noscript`);
  await n.ctx.close();
}

// Reduced motion: the pass is stamped, and nothing turns.
{
  const r = await open(1440, "light");
  await r.ctx.close();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.goto(`${ORIGIN}/business`);
  await dialogOpen(page);
  await page.waitForSelector("#pilot-google:not([hidden])");
  await page.click("#pilot-mail");
  await page.fill('input[name="name"]', "Lin");
  await page.fill('input[name="email"]', "lin@northwind.example");
  await page.click("#pilot-form .act button");
  await page.waitForSelector("#pilot-done:not([hidden])", { timeout: 30_000 });
  const anim = await page.$eval("#pp-card", (c) => getComputedStyle(c).animationName);
  ok(anim === "none", `reduced motion: the pass does not turn (${anim})`);
  await ctx.close();
}

if (AXE) {
  for (const [width, scheme] of [[1440, "light"], [1440, "dark"], [390, "light"], [390, "dark"]] as const) {
    for (const stage of ["open", "sent"] as const) {
      const x = await open(width, scheme, { bypassCSP: true });
      await x.page.goto(`${ORIGIN}/business`);
      await dialogOpen(x.page);
      await x.page.waitForSelector("#pilot-google:not([hidden])");
      await x.page.click("#pilot-mail");
      if (stage === "sent") {
        desk = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "t", botCheck: true, log: () => {}, confirm: mailer, signin: signinTicketCheck(RELAY) });
        await x.page.fill('input[name="name"]', "Ada Jansen");
        await x.page.fill('input[name="email"]', `axe-${width}-${scheme}@northwind.example`);
        await x.page.click("#pilot-form .act button");
        await x.page.waitForSelector("#pilot-done:not([hidden])", { timeout: 30_000 });
        await settle(x.page, 1600);
      }
      await x.page.evaluate(AXE);
      const res = await x.page.evaluate(`axe.run(document.getElementById("pilot"), { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] }, resultTypes: ["violations"] })`) as { violations: { id: string; impact: string | null; nodes: { target: string[] }[] }[] };
      const bad = res.violations.filter((q) => q.impact === "serious" || q.impact === "critical");
      ok(!bad.length, `axe ${width} ${scheme} ${stage}: no serious or critical violation${bad.length ? `: ${bad.map((q) => `${q.id} (${q.impact}) at ${q.nodes.map((nn) => nn.target.join(" ")).join(", ")}`).join("; ")}` : ""}${res.violations.length - bad.length ? ` (moderate or minor: ${res.violations.filter((q) => !bad.includes(q)).map((q) => q.id).join(", ")})` : ""}`);
      await x.ctx.close();
    }
  }
} else console.log("(no axe-core given)");

await browser.close();
server.close();
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
