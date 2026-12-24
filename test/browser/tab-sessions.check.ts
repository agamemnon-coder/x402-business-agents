// One browser, several sessions, in Chromium and on this machine only: two companies in two tabs, the same person in two
// tabs, a sign-out on every page while its answers are still on their way, the back button after it, a person whose
// access ends while the page is open, an approval screen left open, and addresses made to mislead the console. It checks
// that a page never shows a company to a tab that is signed out of it, that nothing of a session stays in the tab, and
// that no address runs a script, keeps a secret in the history or leaves the site.
// No server: Chromium's requests are answered by the cloud's own handler. Run: npx tsx test/browser/tab-sessions.check.ts
import { chromium, type Page } from "playwright";
import { addPerson, ORIGIN, signIn, stepUpHeaders, testCloud } from "../support/cloud.js";

process.env.OAUTH_TOKEN_KEY ??= "dml0ZXN0LWZpZWxkLXNlYWwta2V5LW5vdC1zZWNyZXQ=";
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const c = testCloud({ engine: true, rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 } });
c.clock.now = new Date();
const north = await c.tenant("northwind"), south = await c.tenant("southwind");
for (const [t, name] of [[north, "Northwind Marker"], [south, "Southwind Marker"]] as const) {
  await c.req("POST", "/v1/company", { key: t.session, body: { language: "en", name }, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) });
  for (let i = 0; i < 2; i++) await c.req("POST", "/v1/engine/samples/clean", { key: t.session });
}
const cfo = await addPerson(c, "northwind", north.session, "cfo", "Carla Marker");
const list = (await c.req("GET", "/v1/engine/invoices", { key: north.session })).json;
const inv = (list.items ?? list.invoices) as { id: string; vendor: string }[];
/** Words only a signed-in page of Northwind holds. */
const MARKS = ["Northwind Marker", "Carla Marker", ...new Set(inv.map((i) => i.vendor))];

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "en-GB", serviceWorkers: "block" });
let slow = 0, ran = 0, answers = 0;
const left: string[] = [], errors: string[] = [];
await ctx.exposeFunction("pwned", () => { ran++; });
await ctx.addInitScript(() => { try { localStorage.setItem("purser.cloud.language", "en"); } catch { /* no storage */ } });
await ctx.route("**/*", async (route) => {
  const r = route.request();
  if (!r.url().startsWith(`${ORIGIN}/`)) { left.push(r.url()); return route.abort(); }
  const res = await c.fetch(r.url(), { method: r.method(), headers: r.headers(), ...(r.postDataBuffer() ? { body: new Uint8Array(r.postDataBuffer()!) } : {}) });
  const body = Buffer.from(await res.arrayBuffer());
  // The answer is made now and arrives late: what a sign-out in between must not let through to the page.
  if (slow && r.method() === "GET" && r.url().includes("/v1/")) await new Promise((done) => setTimeout(done, slow));
  if (slow && res.status === 200 && r.url().includes("/v1/") && MARKS.some((m) => body.includes(m))) answers++;
  await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body }).catch(() => undefined);
});
const tab = async (session: string | null, slug = "northwind", path = "/#/overview"): Promise<Page> => {
  const p = await ctx.newPage();
  // "signed out" is the console's own word to a request a sign-out overtook.
  p.on("pageerror", (e) => e.message !== "signed out" && errors.push(`${p.url()}: ${e.message}`));
  await p.goto(`${ORIGIN}/offline`);
  if (session) await p.evaluate((s) => sessionStorage.setItem("purser.cloud.session", s), JSON.stringify({ token: session, exp: Date.now() + 14 * 60_000, slug }));
  await p.goto(`${ORIGIN}${path}`);
  await p.waitForLoadState("networkidle");
  return p;
};
const signOut = (p: Page) => p.evaluate(() => (document.querySelector("#out") as HTMLElement).click());
const text = (p: Page) => p.evaluate(() => document.body.innerText + [...document.querySelectorAll("input,textarea,select")].map((e) => (e as HTMLInputElement).value).join(" ") + document.title);
const holds = async (p: Page) => { const s = await text(p); return MARKS.filter((m) => s.includes(m)); };
const settled = async (p: Page, ms = 300) => { await p.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => undefined); await p.waitForTimeout(ms); };

// Two companies, two tabs.
{
  const n = await tab(north.session), s = await tab(south.session, "southwind");
  ok((await text(n)).includes("Northwind Marker") && (await text(s)).includes("Southwind Marker") && !(await holds(s)).length, "two companies in two tabs: each tab shows its own");
  await signOut(s); await settled(s);
  await n.goto(`${ORIGIN}/#/invoices`); await settled(n);
  ok((await holds(n)).length > 0 && (await s.evaluate(() => sessionStorage.getItem("purser.cloud.session"))) === null, "signing out of one leaves the other signed in");
  await n.close(); await s.close();
}
// The same person in two tabs; the approval screen open in a third.
{
  const session = await signIn(c, "northwind", north.ownerPasskey);
  const a = await tab(session), b = await tab(session, "northwind", "/#/invoices"), v = await tab(session, "northwind", "/approve/P-0001");
  await signOut(a); await settled(a);
  await b.evaluate(() => { location.hash = "#/suppliers"; }); await settled(b);
  ok(!(await holds(b)).length && /sign-in/.test(b.url()), `signed out in one tab: the other goes to the sign-in with nothing left on it (${(await holds(b)).join(", ")})`);
  ok((await b.evaluate(() => sessionStorage.getItem("purser.cloud.session"))) === null, "and its tab holds no session");
  await v.reload(); await settled(v);
  ok(!(await holds(v)).length && !(await v.$("#av-approve")), "the approval screen left open: loaded again it shows no payment and no button");
  // Back, and back again, after the sign-out.
  for (let i = 0; i < 3; i++) { await a.goBack().catch(() => null); await settled(a, 150); ok(!(await holds(a)).length, `back button ${i + 1} after the sign-out: nothing of the company`); }
  for (const p of [a, b, v]) await p.close();
}
// On every page: signed out while the page's answers are on their way.
const HASHES = ["overview", "invoices", `invoices/${inv[0]!.id}`, "transactions", "suppliers", "cash", "receivables", "books", "agents", "passports", "tokenisation", "security", "register", "pq", "records", "connections", "connections/connect", "connections/claude", "connections/chat", "connections/alerts", "settings", "security-settings", "company", "shadow", "sandbox", "callbacks", "archive", "exit", "onboarding", "airwallex", "whats-new", "welcome", "pilot"];
for (const wait of [40, 450]) {
  const over: string[] = [];
  let read = 0;
  for (const h of HASHES) {
    const session = await signIn(c, "northwind", north.ownerPasskey);
    slow = 0;
    const p = await tab(session, "northwind", "/#/whats-new");
    slow = 400;
    await p.evaluate((x) => { location.hash = `#/${x}`; }, h);
    await p.waitForTimeout(wait);
    const asked = answers;
    await signOut(p);
    await p.waitForTimeout(1500); await settled(p, 200);
    read += Number(answers > asked);
    const got = await holds(p);
    if (got.length || !/#\/sign-in/.test(p.url())) over.push(`${h}: ${got.join(", ")} at ${p.url()}`);
    await p.close();
  }
  ok(read > (wait < 100 ? HASHES.length / 2 : 0), `${read} pages had an answer of the company still on its way at the sign-out`);
  ok(!over.length, `signed out ${wait} ms into each of ${HASHES.length} pages, the answers still on their way: only the sign-in shows${over.length ? `: ${over.join(" | ")}` : ""}`);
}
slow = 0;
// Access that ends while the page is open.
{
  const p = await tab(cfo.session, "northwind", "/#/invoices");
  ok((await holds(p)).length > 0, "the CFO reads the invoices");
  const owner = await signIn(c, "northwind", north.ownerPasskey);
  const off = await c.req("POST", `/v1/users/${cfo.id}/deactivate`, { key: owner, headers: await stepUpHeaders(c, owner, north.ownerPasskey), body: {} });
  await p.evaluate(() => { location.hash = "#/suppliers"; }); await settled(p);
  ok(off.status === 200 && !(await holds(p)).length && /sign-in/.test(p.url()), `deactivated meanwhile (${off.status}): the next page is the sign-in, with nothing left`);
  await p.close();
}
// Addresses made to mislead: signed out and signed in.
{
  const X = encodeURIComponent(`"><img src=x onerror=pwned()>`), J = encodeURIComponent("javascript:pwned()"), E = encodeURIComponent("//evil.example/x");
  const all = [`/#/oidc?provider=google&error=${X}`, `/#/oidc?provider=${X}&code=${X}&state=${X}`, `/#/connect?provider=xero&code=${X}&state=${X}`, `/#/start?c=${X}&k=${X}`, "/#/start?c=northwind&k=marker-starter-key", `/#/enrol?c=${X}&id=${X}&t=${X}`, `/#/invoices/${X}`, "/#/invoices/%E0%A4%A", `/#/suppliers/..%2F..%2Fadmin%2F${X}`, `/#/transactions?tab=${J}`, `/#/deleted?x=${X}`, `/#/passports?ask=${X}`, `/#/sign-in?next=${E}&return=${J}`, `/#//evil.example`, `/#javascript:pwned()`, `/approve/${X}`, `/?next=${E}#/sign-in`, `/ask?embed=1&q=${X}`, `/pdfview?file=${E}`, `/sign-in?next=${E}`, `/login//evil.example`, `//evil.example/`, `/%5Cevil.example`, `/offline?u=${J}`, `/card/${X}`];
  for (const session of [null, await signIn(c, "northwind", north.ownerPasskey)]) {
    // A provider's answer (#/connect) is for a signed-in tab only.
    const p = await tab(session, "northwind", "/#/sign-in"), bad = all.filter((u) => session || !u.startsWith("/#/connect"));
    let away = "", planted = 0, kept = "";
    for (const u of bad) {
      const at = `${ORIGIN}${u}`;
      await p.goto(at).catch(() => null); if (u.startsWith("/#")) await p.reload(); await settled(p, 80);
      if (!p.url().startsWith(`${ORIGIN}/`) && !p.url().startsWith("chrome-error:")) away = `${u} to ${p.url()}`;
      planted += await p.evaluate(() => document.querySelectorAll("img[src='x'],[onerror],a[href^='javascript:' i],a[href^='//']").length).catch(() => 0);
      if (u.includes("marker-starter-key") && p.url().includes("marker-starter-key")) kept = p.url();
    }
    ok(!away && !planted && !ran, `${bad.length} misleading addresses, ${session ? "signed in" : "signed out"}: nothing ran, nothing left the site (${away}${planted ? ` ${planted} planted` : ""})`);
    ok(!kept, "the starter key of an invite leaves the address at once");
    await p.close();
  }
}
ok(!left.length, `no page asked another host for anything${left.length ? `: ${[...new Set(left)].join(" ")}` : ""}`);
ok(!errors.length, `no page error${errors.length ? `: ${[...new Set(errors)].slice(0, 5).join(" | ")}` : ""}`);
await browser.close();
c.close();
console.log(failed ? `\ntab sessions check: ${failed} problem(s)` : "\ntab sessions check: all passed");
process.exit(failed ? 1 : 0);
