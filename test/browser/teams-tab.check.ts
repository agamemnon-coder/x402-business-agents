// Purser's tab as Teams, Outlook and Microsoft 365 show it (cloud/node-host/azure/teamsTab.ts), in Chromium: a page at their own address with the tab in a frame, at the
// sizes Teams uses, by day, by night and in its high contrast, in both languages. Nothing wider than the frame, nothing the policies
// refuse, words that can be read (4.5 to 1), rows large enough for a thumb, each link to the invoice in Purser handed to Teams,
// and words from outside that stay words. Every address is answered here; nothing leaves this machine. Made-up data.
//   npx tsx test/browser/teams-tab.check.ts [folder for pictures] [MicrosoftTeams.min.js of @microsoft/teams-js 2.60.0]
// With the last one Microsoft's own library runs, held to the hash in the page; without it a stand-in of a few lines does.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { TEAMS_JS } from "../../cloud/node-host/azure/teamsTab.js";
import { ORIGIN, testCloud } from "../support/cloud.js";
import "../support/fieldSealKey.js";
import { ANNA, audit, FakeTeams, invoice, tie, withTeams } from "../support/fakeTeams.js";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
const [pictures, library] = process.argv.slice(2), HOST = "https://teams.microsoft.com";
let failed = 0;
const ok = (cond: unknown, what: string, more = "") => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}${more ? `: ${more}` : ""}`); } };

const c = testCloud();
c.clock.now = new Date("2026-11-10T10:02:00Z");
const ms = await new FakeTeams().init(), t = await withTeams(c, ms), A = await c.tenant("company-a");
async function rows(): Promise<void> {
  await invoice(c, A.id, "AP-1001", { due: "2026-11-09" });
  await invoice(c, A.id, "AP-1002", { vendor: "Zeeuwse Vereniging voor Verpakkingen, Kartonnage en Aanverwante Artikelen B.V.", total: "128450.75", due: "2026-11-21", findings: [{ code: "new_supplier", level: "hold" }] });
  await invoice(c, A.id, "AP-1003", { status: "blocked", vendor: "Noordzee Kabels", total: "8425.50", due: "2026-11-12", findings: [{ code: "bank_details_changed", level: "block" }] });
  await invoice(c, A.id, "AP-1004", { status: "blocked", vendor: "<img src=x onerror=alert(1)>Atelier Morel https://evil.example \u202eexe", total: "60.00", findings: [{ code: "instructions_in_document", level: "block" }] });
  await invoice(c, A.id, "AP-1005", { status: "ready", vendor: "Lagerhaus Nord", total: "412.00", due: "2026-12-03" });
  await invoice(c, A.id, "AP-1006", { vendor: "Aspen Freight Ltd", currency: "USD", total: "2100.00", due: "2026-11-18" });
  for (const [e, id] of [["proposal.created", "AP-1001"], ["proposal.created", "AP-1002"], ["proposal.created", "AP-1006"], ["proposal.approved", "AP-1006"]] as const) await audit(c, A.id, e, `P-${id}`);
  await invoice(c, A.id, "AP-1007", { status: "paid", vendor: "Drukkerij De Kroon", total: "245.90", due: "2026-11-05", paid: "PAID" });
  await invoice(c, A.id, "AP-1008", { status: "paid", vendor: "Kantoor en Meer", total: "88.00", due: "2026-11-06", paid: "FAILED" });
}

/** What stands round the tab: Teams' two bars in rough, and the few answers its frame asks of it. */
const shell = (o: { theme: string; locale: string; phone: boolean; token: string }) => `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;height:100vh;display:grid;grid-template:${o.phone ? "48px 1fr 56px/1fr" : "48px 40px 1fr/68px 1fr"};background:${o.theme === "default" ? "#ebebeb" : o.theme === "dark" ? "#1f1f1f" : "#000"}">${o.phone ? "<i></i>" : '<i style="grid-column:1/-1"></i><i style="grid-row:2/4"></i><i></i>'}<iframe id="tab" style="border:0;width:100%;height:100%" src="${ORIGIN}/v1/teams/tab?theme=${o.theme}&lang=${o.locale}"></iframe><script>
window.opened=[];window.themeTo=(x)=>document.getElementById('tab').contentWindow.postMessage({func:'themeChange',args:[x]},'${ORIGIN}');
addEventListener('message',(e)=>{const m=e.data||{};if(e.origin!=='${ORIGIN}'||!m.func)return;const a=(...args)=>e.source.postMessage({id:m.id,uuidAsString:m.uuidAsString,uuid:m.uuid,args},e.origin);
if(m.func==='initialize')a('content','${o.phone ? "ios" : "desktop"}','{"apiVersion":4,"hostVersionsInfo":{},"isLegacyTeams":false,"supports":{"pages":{}}}','2.60.0');
else if(m.func==='getContext')a({locale:'${o.locale}',theme:'${o.theme}',entityId:'waits',hostClientType:'${o.phone ? "ios" : "desktop"}'});
else if(m.func==='authentication.getAuthToken')a(${o.token ? `true,'${o.token}'` : "false,'resourceDisabled'"});else if(m.func==='executeDeepLink'){window.opened.push(m.args[0]);a(true)}});</script>`;
/** The same few calls as Microsoft's library, for a machine without it. */
const STAND_IN = `(()=>{let n=0;const w=new Map(),on={};addEventListener('message',(e)=>{if(e.source!==parent)return;const m=e.data;if(m.func){(on[m.func]||(()=>{}))(...m.args);return}const f=w.get(m.id);w.delete(m.id);if(f)f(m.args)});
const ask=(func,...args)=>new Promise((ok)=>{w.set(++n,ok);parent.postMessage({id:n,func,args},'*')});window.microsoftTeams={app:{initialize:()=>ask('initialize'),getContext:async()=>{const [x]=await ask('getContext');return {app:{theme:x.theme,locale:x.locale}}},openLink:async(u)=>{await ask('executeDeepLink',u)},registerOnThemeChangeHandler:(f)=>{on.themeChange=f}},authentication:{getAuthToken:async()=>{const [ok,x]=await ask('authentication.getAuthToken');if(!ok)throw new Error(x);return x}}}})();`;

// Both pages in one process: in two, a picture at twice the size gives the frame half its width.
const browser = await chromium.launch({ args: ["--disable-site-isolation-trials"], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
interface Seen { wide: string[]; scroll: number; faint: string[]; small: string[]; imgs: number; theme: string; lang: string; text: string; links: string[] }
/** What stands on the page: what is wider than it, what is fainter than 4.5 to 1 on what is behind it, what is too low for a thumb. As text: a bundler's helpers are not on the page. */
const SEEN = String.raw`(() => {
  const all = [...document.querySelectorAll("main *")].filter((e) => e.checkVisibility()), px = (s) => (s.match(/[\d.]+/g) || []).map(Number);
  const lum = (r) => { const [a, b, d] = r.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * a + 0.7152 * b + 0.0722 * d; };
  const ground = (e) => { for (let x = e; x; x = x.parentElement) { const v = px(getComputedStyle(x).backgroundColor); if (v.length === 3 || v[3] > 0.9) return v; } return [255, 255, 255]; };
  const own = all.filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())), ratio = (e) => { const a = lum(px(getComputedStyle(e).color)), b = lum(ground(e)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
  const root = document.documentElement;
  return { wide: all.filter((e) => e.getBoundingClientRect().right > root.clientWidth + 0.5).map((e) => e.tagName + "." + e.className), scroll: root.scrollWidth - root.clientWidth, faint: own.filter((e) => ratio(e) < 4.5).map((e) => e.textContent.slice(0, 40) + " " + ratio(e).toFixed(2)),
    small: [...document.querySelectorAll("main a, main button")].filter((e) => e.getBoundingClientRect().height < 44).map((e) => e.innerText.slice(0, 30)), imgs: document.querySelectorAll("img").length, theme: root.dataset.theme, lang: root.lang, text: document.body.innerText, links: [...document.querySelectorAll("main a")].map((a) => a.href) };
})()`;
interface View { width: number; height: number; theme?: "default" | "dark" | "contrast"; lang?: "nl" | "en"; phone?: boolean; token?: string; bare?: boolean; /** Another program than Teams that shows it. */ host?: string; then?: (page: import("playwright").Page, tab: import("playwright").Frame) => Promise<void> }
async function look(name: string, o: View): Promise<void> {
  const theme = o.theme ?? "default", at = o.host ?? HOST, errors: string[] = [], asked: string[] = [];
  const ctx = await browser.newContext({ viewport: { width: o.width, height: o.height }, deviceScaleFactor: 2, isMobile: !!o.phone, hasTouch: !!o.phone, reducedMotion: "reduce", serviceWorkers: "block" }), page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (x) => { if (x.type() === "error" && !/status of 40[13]/.test(x.text())) errors.push(x.text()); });
  await ctx.route("**/*", async (route) => {
    const u = new URL(route.request().url());
    asked.push(u.origin + u.pathname);
    if (u.origin === at) return route.fulfill({ contentType: "text/html", body: shell({ theme, locale: o.lang === "en" ? "en-gb" : "nl-nl", phone: !!o.phone, token: o.token ?? "" }) });
    if (u.href === TEAMS_JS.src) return route.fulfill({ contentType: "application/javascript", headers: { "access-control-allow-origin": "*" }, body: library ? readFileSync(library) : STAND_IN });
    if (u.href.startsWith("https://res.cdn.office.net/")) return route.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: '{"validOrigins":["teams.microsoft.com","outlook.office.com","*.cloud.microsoft","*.microsoft365.com"]}' });
    if (u.origin !== ORIGIN) return route.abort();
    if (u.pathname === "/assets/mona-sans.woff2") return route.fulfill({ contentType: "font/woff2", body: readFileSync("src/ui/mona-sans.woff2") });
    const r = await c.fetch(u.href, { method: route.request().method(), headers: await route.request().allHeaders() });
    let body = Buffer.from(await r.arrayBuffer());
    if (!library && u.pathname === "/v1/teams/tab") body = Buffer.from(body.toString().replace(/ integrity="[^"]+"/, ""));
    return route.fulfill({ status: r.status, headers: Object.fromEntries(r.headers), body });
  });
  await page.goto(o.bare ? `${ORIGIN}/v1/teams/tab` : at);
  const tab = o.bare ? page.mainFrame() : await (await page.waitForSelector("#tab")).contentFrame().then((f) => f!);
  await tab.waitForSelector("h1", { timeout: 15_000 });
  await tab.waitForFunction(() => !!document.querySelector("ul, .box, .foot"), undefined, { timeout: 15_000 });
  await tab.evaluate(() => document.fonts.ready);
  const seen = await tab.evaluate(SEEN) as Seen;
  ok(!seen.wide.length && seen.scroll <= 0, `${name}: nothing is wider than the frame`, seen.wide.slice(0, 4).join(" "));
  ok(!seen.faint.length, `${name}: every word can be read on what is behind it`, seen.faint.slice(0, 4).join(" | "));
  ok(!seen.small.length, `${name}: whatever can be pressed is 44 high`, seen.small.join(" | "));
  ok(!errors.length, `${name}: no error, and nothing a policy refused`, errors.join(" | ").slice(0, 400));
  if (!o.bare) ok(seen.theme === theme && seen.lang === (o.lang ?? "nl"), `${name}: Teams' own colours and language`, `${seen.theme} ${seen.lang}`);
  ok(!seen.imgs && !/evil\.example|\u202e/.test(seen.text) && seen.links.every((l) => l.startsWith(`${ORIGIN}/`)), `${name}: words from outside are words, and every link is Purser's`);
  ok(asked.every((a) => [at, ORIGIN, "https://res.cdn.office.net"].includes(new URL(a).origin)), `${name}: nobody else is asked`, asked.join(" "));
  if (pictures) await page.screenshot({ path: join(pictures, `${name}.png`) });
  if (pictures && !o.bare && o.phone) { const h = await tab.evaluate(() => document.documentElement.scrollHeight); await page.setViewportSize({ width: o.width, height: h + 104 }); await page.screenshot({ path: join(pictures, `${name}-whole.png`) }); }
  await o.then?.(page, tab);
  await ctx.close();
}

const token = await ms.tabToken(ANNA);
await look("not-tied-desktop", { width: 1366, height: 800, token });
await look("not-tied-phone", { width: 390, height: 844, phone: true, token });
await look("no-token-phone", { width: 390, height: 844, phone: true });
await look("outside-teams", { width: 900, height: 600, bare: true });
const tied = await tie(c, ms, A);
if (tied.status !== 201) throw new Error(`the account was not tied: ${JSON.stringify(tied)}`);
await look("nothing-waits-desktop", { width: 1366, height: 800, token });
await rows();
await look("desktop-light", { width: 1366, height: 900, token, then: async (page, tab) => {
  await tab.locator("a.row").first().click();
  await page.waitForFunction(() => (window as unknown as { opened: string[] }).opened.length === 1);
  ok((await page.evaluate(() => (window as unknown as { opened: string[] }).opened))[0] === `${ORIGIN}/#/invoices/AP-1001`, "a row is handed to Teams, which opens the browser");
  await tab.locator("a.row").nth(1).focus();
  await page.evaluate(() => { (window as unknown as { themeTo(x: string): void }).themeTo("contrast"); });
  await tab.waitForFunction(() => document.documentElement.dataset.theme === "contrast");
  c.clock.now = new Date(c.clock.now.getTime() + 60_000);
  await tab.locator("button.plain").click();
  await tab.waitForFunction(() => document.querySelector(".asof")!.textContent!.includes("11:03"));
  ok(true, "Teams' colours change with it, and looking again moves the time");
} });
await look("in-outlook", { width: 1280, height: 800, host: "https://outlook.office.com", token });
await look("in-outlook-new-address", { width: 1280, height: 800, host: "https://outlook.cloud.microsoft", theme: "dark", lang: "en", token });
await look("in-microsoft-365", { width: 1280, height: 800, host: "https://www.microsoft365.com", token });
await look("desktop-dark-en", { width: 1366, height: 900, theme: "dark", lang: "en", token });
await look("desktop-contrast", { width: 1366, height: 900, theme: "contrast", token });
await look("narrow-side", { width: 420, height: 700, token });
await look("narrowest-window", { width: 720, height: 540, theme: "dark", token });
await look("phone-light", { width: 390, height: 844, phone: true, token });
await look("phone-dark-en", { width: 390, height: 844, phone: true, theme: "dark", lang: "en", token });
await look("phone-contrast-small", { width: 320, height: 640, phone: true, theme: "contrast", token });
await look("tablet", { width: 820, height: 1180, phone: true, token });
await look("large-text-phone", { width: 280, height: 640, phone: true, token });
await browser.close(); t.off(); c.close();
console.log(failed ? `${failed} failed` : "all well");
process.exit(failed ? 1 : 0);
