// The breach desk, its page to print and the customer's own page in a real browser (npx tsx test/browser/breach.check.ts [screenshot dir]): one case
// walked from the four questions to the drafts, with made-up companies, in light, dark and on a phone, in both languages.
// The admin's passkey is a software one: what it signs is what a real one signs. Looks for script errors, a refusal by
// the page's own CSP, text wider than the screen and text under 14px.
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { breachAdmin, madeUpBooks } from "../support/breach.js";
import { signIn, signInAssertion, testCloud } from "../support/cloud.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let bad = 0;
const ok = (v: boolean, what: string) => { console.log(`${v ? "ok  " : "FAIL"} ${what}`); if (!v) bad++; };

const c = testCloud();
const font = (n: string) => new Response(readFileSync(`src/ui/${n}.woff2`), { headers: { "content-type": "font/woff2" } });
c.env.asset = async (p: string) => (/mona/.test(p) ? font("mona-sans") : /inter/.test(p) ? font("inter") : new Response("not found", { status: 404 }));
c.env.now = () => new Date();
c.clock.now = new Date();
const alder = await c.tenant("alder"); await c.tenant("birch");
await madeUpBooks(c, alder.id, { suppliers: 14, invoices: 60, people: 5, from: new Date(Date.now() - 80 * 86_400_000).toISOString() });
const admin = await breachAdmin(c);
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const x of req) chunks.push(x as Buffer);
  const r = await handle(new Request(`${c.env.origin}${req.url}`, { method: req.method, headers: { ...(req.headers as Record<string, string>), ...(req.headers.origin ? { origin: c.env.origin } : {}) }, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
const at = `http://localhost:${(server.address() as { port: number }).port}`;
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});

// In the page: the passkey answers with the software key's signature over the challenge just handed out.
const passkey = `(()=>{const un=(s)=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),(x)=>x.charCodeAt(0)).buffer;let last='';const f=window.fetch;
window.fetch=async(...x)=>{const r=await f(...x);if(/challenge$/.test(String(x[0])))last=(await r.clone().json()).challenge;return r};
Object.defineProperty(navigator,'credentials',{value:{get:async()=>{const s=await window.softSign(last);return{rawId:un(s.id),response:{authenticatorData:un(s.authenticatorData),clientDataJSON:un(s.clientDataJSON),signature:un(s.signature)}}}}})})()`;

for (const [mode, width, scheme, lang] of [["light", 1100, "light", "en"], ["dark", 1100, "dark", "nl"], ["phone", 390, "light", "nl"], ["phone-dark", 390, "dark", "en"]] as const) {
  const en = lang === "en", errors: string[] = [];
  const ctx = await browser.newContext({ viewport: { width, height: 860 }, colorScheme: scheme, isMobile: width < 600, hasTouch: width < 600, locale: en ? "en-GB" : "nl-NL", timezoneId: "Europe/Amsterdam", reducedMotion: "reduce" });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(String(e)));
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const look = async (q: Page, name: string) => {
    if (shots) await q.screenshot({ path: join(shots, `${name}-${mode}.png`), fullPage: true });
    const r = await q.evaluate((sel) => ({ over: document.documentElement.scrollWidth - innerWidth, small: [...document.querySelectorAll(sel)].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && (e as HTMLElement).offsetParent && parseFloat(getComputedStyle(e).fontSize) < 14).map((e) => e.textContent!.slice(0, 40)) }), q.url().includes("#") ? ".inc *, #incbar *" : "main *, header *");
    ok(r.over <= 0 && !r.small.length, `${mode}: ${name} fits the screen, no text under 14px${r.over > 0 ? ` (${r.over}px over)` : ""}${r.small.length ? ` (${r.small.slice(0, 3).join(" | ")})` : ""}`);
  };
  const press = async (e: string, n: string) => { await p.getByRole("button", { name: en ? e : n, exact: true }).first().click(); await p.waitForLoadState("networkidle"); await p.waitForTimeout(120); };
  await ctx.exposeFunction("softSign", (ch: string) => ({ ...signInAssertion(admin.passkey, ch), id: admin.passkey.credential_id }));
  await p.addInitScript(passkey);
  await p.goto(`${at}/tools/breach-desk`); await look(p, "1-sign-in");
  await press("Sign in with your passkey", "Inloggen met je passkey"); await look(p, "2-start");
  await press("Something may have leaked", "Er is misschien iets gelekt");
  for (const v of ["device", "some", alder.id, "own"]) await p.locator(`input[value="${v}"]`).check();
  await p.waitForLoadState("networkidle"); await p.waitForTimeout(150); await look(p, "3-questions");
  await press("Start and freeze now", "Nu starten en bevriezen"); await look(p, "4-case");
  await press("Done", "Gedaan"); await press("Count now", "Nu tellen"); await look(p, "4b-passkey");
  // The company is new, so its own passkey was added in the period: the desk says to call them about it first.
  await press("Done", "Gedaan"); await look(p, "5-certain");
  await p.locator("section.next input[value=yes]").check();
  await p.locator("section.next textarea").fill(en ? "The laptop was open and unlocked" : "De laptop stond open en was niet vergrendeld");
  await press("Write down", "Vastleggen"); await press("Show this in their portal", "Toon dit in hun portaal"); await look(p, "6-tell");
  await press("Open the draft", "Open het concept"); await look(p, "7-drafts");
  await p.goto(`${at}/tools/breach-card?lang=${lang}`); await look(p, "8-card");
  if (width > 600) { const pdf = await p.pdf({ preferCSSPageSize: true, ...(shots ? { path: join(shots, `card-${lang}.pdf`) } : {}) }); ok((pdf.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length === 1, `the ${lang} card prints on one page`); }

  c.clock.now = new Date();
  const token = await signIn(c, "alder", alder.ownerPasskey);
  await p.goto(`${at}/`);
  await p.evaluate(([t, l]) => { localStorage.setItem("purser.cloud.language", l!); sessionStorage.setItem("purser.cloud.session", JSON.stringify({ token: t, exp: Date.now() + 9e5, slug: "alder" })); }, [token, lang]);
  await p.goto(`${at}/#/settings`); await p.reload(); await p.waitForSelector("#incbar:not([hidden])");
  if (shots) await p.screenshot({ path: join(shots, `9-line-${mode}.png`) });
  await p.locator("#incbar a").click(); await p.waitForSelector(".inc"); await look(p, "10-customer");
  ok(!errors.length, `${mode}: no script error${errors.length ? ` (${errors.slice(0, 3).join(" | ")})` : ""}`);
  await ctx.close();
}
await browser.close(); server.close(); c.close();
if (bad) { console.error(`${bad} failed`); process.exitCode = 1; }
