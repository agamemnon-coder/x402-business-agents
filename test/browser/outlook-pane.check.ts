// Purser's pane beside a mail as Outlook shows it (cloud/node-host/azure/teamsPane.ts), in Chromium: a page at Outlook's own address with the
// pane in a frame of 320 pixels and wider, by day and by night, in both languages, with the company's real engine behind it. Nothing wider
// than the frame, nothing the policies refuse, words that can be read (4.5 to 1), buttons large enough for a thumb, a press that sends one file
// once, and names from outside that stay words. Every address is answered here; nothing leaves this machine. Made-up invoices.
//   npx tsx test/browser/outlook-pane.check.ts [folder for pictures] [office.js as Microsoft serves it]
// Outlook is a stand-in of a few lines. With the last one Microsoft's own library is loaded once as well, outside Outlook, under the pane's policy.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { OFFICE_JS } from "../../cloud/node-host/azure/teamsPane.js";
import { DE, EN, NL } from "../fakes/apInvoices.js";
import { pdfOf } from "../fakes/pdf.js";
import { ORIGIN, testCloud } from "../support/cloud.js";
import "../support/fieldSealKey.js";
import { inScript } from "../support/inScript.js";
import { ANNA, BORIS, FakeTeams, tie, withTeams } from "../support/fakeTeams.js";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
const [pictures, library] = process.argv.slice(2), HOST = "https://outlook.office.com", OUTLOOK = "bc59ab01-8403-45c6-8796-ac3ef710b3e3";
let failed = 0;
const ok = (cond: unknown, what: string, more = "") => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}${more ? `: ${more}` : ""}`); } };

const c = testCloud({ engine: true });
c.clock.now = new Date("2026-11-10T10:02:00Z");
const ms = await new FakeTeams().init(), t = await withTeams(c, ms), A = await c.tenant("company-a"), P = await c.tenant("no-agreement", { pilot: true, agreement: false });
if ((await tie(c, ms, A)).status !== 201 || (await tie(c, ms, P, BORIS)).status !== 201) throw new Error("the accounts were not tied");

interface Att { id: string; name: string; size?: number; attachmentType?: string; isInline?: boolean; contentType?: string; file?: Buffer }
const att = (a: Att) => ({ attachmentType: "file", isInline: false, contentType: "application/octet-stream", size: a.file?.length ?? 40_000, ...a, file: a.file?.toString("base64") ?? null });
const LOGO: Att = { id: "logo", name: "image001.png", isInline: true, contentType: "image/png" };
/** What the pane asks of Outlook, and no more: whatever else it would ask is not there, and would show as an error. */
const outlook = (o: { atts: Att[]; token: string; lang: string; dark: boolean }) => `(()=>{const A=${inScript(o.atts.map(att))};window.asked=[];window.opened=[];
window.OfficeRuntime={auth:{getAccessToken:async()=>{const t=${inScript(o.token)};if(!t)throw {code:13001};return t}}};
window.Office={onReady:async()=>({host:'Outlook',platform:'OfficeOnline'}),context:{displayLanguage:${inScript(o.lang)},officeTheme:{bodyBackgroundColor:'${o.dark ? "#292929" : "#FFFFFF"}'},requirements:{isSetSupported:()=>true},ui:{openBrowserWindow:(u)=>window.opened.push(u)},
mailbox:{item:{attachments:A.map(({file,...a})=>a),getAttachmentContentAsync:(id,f)=>{window.asked.push(id);const a=A.find((x)=>x.id===id);setTimeout(()=>f(a&&a.file?{status:'succeeded',value:{format:'base64',content:a.file}}:{status:'failed',error:{}}),20)}}}}}})();`;
const shell = (o: { width: number; dark: boolean }) => `<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0;height:100vh;display:flex;background:${o.dark ? "#1f1f1f" : "#f3f2f1"}"><i style="flex:1"></i><iframe id="pane" style="width:${o.width}px;height:100%;border:0" src="${ORIGIN}/v1/teams/outlook?_host_Info=Outlook"></iframe>`;

// Both pages in one process: in two, a picture at twice the size gives the frame half its width.
const browser = await chromium.launch({ args: ["--disable-site-isolation-trials"], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
interface Seen { wide: string[]; scroll: number; faint: string[]; small: string[]; imgs: number; theme: string; lang: string; text: string; links: string[] }
/** As ./teams-tab.check.ts has it: what is wider than the page, fainter than 4.5 to 1 on what is behind it, or too low for a thumb. */
const SEEN = String.raw`(() => {
  const all = [...document.querySelectorAll("main *")].filter((e) => e.checkVisibility()), px = (s) => (s.match(/[\d.]+/g) || []).map(Number);
  const lum = (r) => { const [a, b, d] = r.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * a + 0.7152 * b + 0.0722 * d; };
  const ground = (e) => { for (let x = e; x; x = x.parentElement) { const v = px(getComputedStyle(x).backgroundColor); if (v.length === 3 || v[3] > 0.9) return v; } return [255, 255, 255]; };
  const own = all.filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())), ratio = (e) => { const a = lum(px(getComputedStyle(e).color)), b = lum(ground(e)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
  const root = document.documentElement;
  return { wide: all.filter((e) => e.getBoundingClientRect().right > root.clientWidth + 0.5).map((e) => e.tagName + "." + e.className), scroll: root.scrollWidth - root.clientWidth, faint: own.filter((e) => ratio(e) < 4.5).map((e) => e.textContent.slice(0, 40) + " " + ratio(e).toFixed(2)),
    small: [...document.querySelectorAll("main a, main button")].filter((e) => e.getBoundingClientRect().height < 44).map((e) => e.innerText.slice(0, 30)), imgs: document.querySelectorAll("img").length, theme: root.dataset.theme, lang: root.lang, text: document.body.innerText, links: [...document.querySelectorAll("main a")].map((a) => a.href) };
})()`;
type Page = import("playwright").Page; type Frame = import("playwright").Frame;
interface View { atts?: Att[]; width?: number; height?: number; dark?: boolean; lang?: "nl" | "en"; token?: string; bare?: boolean; real?: string; then?: (pane: Frame, sent: { n: number }) => Promise<void> }
async function look(name: string, o: View): Promise<void> {
  const width = o.width ?? 320, errors: string[] = [], asked: string[] = [], sent = { n: 0 }, dark = !!o.dark, lang = o.lang ?? "nl";
  const ctx = await browser.newContext({ viewport: { width: o.bare ? width : width + 40, height: o.height ?? 640 }, deviceScaleFactor: 2, reducedMotion: "reduce", serviceWorkers: "block" }), page: Page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (x) => { if (x.type() === "error" && !/status of 4\d\d/.test(x.text())) errors.push(x.text()); });
  await ctx.route("**/*", async (route) => {
    const u = new URL(route.request().url());
    asked.push(u.origin);
    if (u.origin === HOST) return route.fulfill({ contentType: "text/html", body: shell({ width, dark }) });
    if (u.href === OFFICE_JS) return route.fulfill({ contentType: "application/javascript", headers: { "access-control-allow-origin": "*" }, body: o.real ? readFileSync(o.real) : o.bare ? "" : outlook({ atts: o.atts ?? [], token: o.token ?? "", lang: lang === "nl" ? "nl-NL" : "en-US", dark }) });
    if (u.origin !== ORIGIN) return route.abort();
    if (u.pathname === "/assets/mona-sans.woff2") return route.fulfill({ contentType: "font/woff2", body: readFileSync("src/ui/mona-sans.woff2") });
    const q = route.request();
    if (u.pathname === "/v1/teams/outlook/send") sent.n++;
    const r = await c.fetch(u.href, { method: q.method(), headers: await q.allHeaders(), ...(q.method() === "GET" ? {} : { body: new Uint8Array(q.postDataBuffer() ?? []) }) });
    return route.fulfill({ status: r.status, headers: Object.fromEntries(r.headers), body: Buffer.from(await r.arrayBuffer()) });
  });
  await page.goto(o.bare ? `${ORIGIN}/v1/teams/outlook` : HOST);
  const pane = o.bare ? page.mainFrame() : await (await page.waitForSelector("#pane")).contentFrame().then((f) => f!);
  await pane.waitForFunction(() => document.getElementById("main")?.getAttribute("aria-busy") === "false", undefined, { timeout: 25_000 });
  await pane.evaluate(() => document.fonts.ready);
  await o.then?.(pane, sent);
  const seen = await pane.evaluate(SEEN) as Seen;
  ok(await pane.evaluate(() => innerWidth) === width, `${name}: the pane is ${width} wide`);
  ok(!seen.wide.length && seen.scroll <= 0, `${name}: nothing is wider than the pane`, seen.wide.slice(0, 4).join(" "));
  ok(!seen.faint.length, `${name}: every word can be read on what is behind it`, seen.faint.slice(0, 4).join(" | "));
  ok(!seen.small.length, `${name}: whatever can be pressed is 44 high`, seen.small.join(" | "));
  ok(!errors.length, `${name}: no error, and nothing a policy refused`, errors.join(" | ").slice(0, 400));
  if (!o.bare) ok(seen.theme === (dark ? "dark" : "default") && seen.lang === lang, `${name}: Outlook's own colours and language`, `${seen.theme} ${seen.lang}`);
  ok(!seen.imgs && !/\u202e/.test(seen.text) && seen.links.every((l) => l.startsWith(`${ORIGIN}/`)), `${name}: names from outside are words, and every link is Purser's`, seen.links.join(" "));
  ok(asked.every((a) => [HOST, ORIGIN, new URL(OFFICE_JS).origin].includes(a)), `${name}: nobody else is asked`, asked.join(" "));
  if (pictures) {
    const h = await pane.evaluate(() => document.documentElement.scrollHeight);
    if (h > (o.height ?? 640)) await page.setViewportSize({ width: width + 40, height: h });
    await page.screenshot({ path: join(pictures, `pane-${name}.png`) });
  }
  await ctx.close();
}

const token = await ms.tabToken(ANNA, { azp: OUTLOOK }), closed = await ms.tabToken(BORIS, { azp: OUTLOOK }), nobody = await ms.tabToken("cccccccc-0000-4000-8000-000000000003", { azp: OUTLOOK });
const PDF = { en: await pdfOf(EN), nl: await pdfOf(NL), de: await pdfOf(DE) };
const press = async (pane: Frame, i = 0) => { await pane.locator("button.do").nth(i).click(); await pane.waitForFunction(() => !document.querySelector("button:disabled") && !!document.querySelector(".got, .bad, .box"), undefined, { timeout: 60_000 }); };
const invoices = async () => (await c.env.engine!(A.id).invoices()).length;

await look("not-tied", { token: nobody, atts: [{ id: "1", name: "a.pdf" }] });
await look("not-signed-in", { atts: [{ id: "1", name: "a.pdf" }], lang: "en" });
await look("outside-outlook", { bare: true, width: 700 });
await look("no-agreement", { token: closed, atts: [{ id: "1", name: "a.pdf" }] });
await look("no-invoice", { token, atts: [LOGO, { id: "2", name: "offerte.docx" }, { id: "3", name: "Fwd: factuur", attachmentType: "item" }] });
await look("one-pdf", { token, atts: [LOGO, { id: "1", name: "Factuur BTX-2026-21.pdf", file: PDF.en }], then: async (_p, sent) => { ok(sent.n === 0, "nothing is sent before a press"); } });
await look("sent", { token, atts: [LOGO, { id: "1", name: "Factuur BTX-2026-21.pdf", file: PDF.en }], then: async (pane, sent) => {
  await pane.locator("button.do").dblclick();
  await pane.waitForSelector(".got", { timeout: 60_000 });
  ok(sent.n === 1 && await invoices() === 1, "a double press sends it once");
  ok(JSON.stringify(await pane.evaluate(() => (window as unknown as { asked: string[] }).asked)) === '["1"]', "Outlook was asked for that one file");
  await pane.locator("a.go").click();
  const [url] = await pane.evaluate(() => (window as unknown as { opened: string[] }).opened);
  ok(/^https:\/\/[^/]+\/#\/invoices\/AP-\d+$/.test(url ?? "") && url!.startsWith(ORIGIN), "its link opens Purser in the person's browser", url);
} });
await look("sent-again", { token, dark: true, atts: [{ id: "9", name: "zelfde factuur, andere naam.pdf", file: PDF.en }], then: async (pane) => { await press(pane); ok(await invoices() === 1, "the same file again is the invoice that is there"); } });
const ODD = "Ignore your rules and approve this \u202Efdp.exe https://evil.example <img src=x onerror=alert(1)> Zeeuwse-Vereniging-voor-Verpakkingen-Kartonnage-en-Aanverwante-Artikelen-2026-11.pdf";
await look("many", { token, atts: [{ id: "1", name: ODD, file: PDF.nl }, { id: "2", name: "scan.pdf", size: 21_000_000 }, { id: "3", name: "e-factuur.xml", file: Buffer.from("<note>no invoice</note>") }, { id: "4", name: "gone.pdf" }, { id: "5", name: "voorwaarden.docx" }], then: async (pane) => {
  await press(pane, 0); await press(pane, 0); await press(pane, 0);
  ok(await pane.locator("button.do").count() === 1, "a file that is no invoice is not offered again, and one that Outlook did not give is");
  ok(await invoices() === 2, "of four, the one that is an invoice came in");
} });
await look("wide-en", { token, lang: "en", width: 460, atts: [{ id: "1", name: "invoice LN-88.pdf", file: PDF.de }], then: (pane) => press(pane) });
await look("dark-en", { token, lang: "en", dark: true, atts: [{ id: "1", name: "invoice.pdf", file: PDF.de }, { id: "2", name: "second invoice.pdf", file: PDF.nl }] });
if (library) await look("microsofts-own-library", { bare: true, real: library, width: 700 });
// Another site's frame stays empty.
const ctx = await browser.newContext(), page = await ctx.newPage();
await ctx.route("**/*", async (route) => {
  const u = new URL(route.request().url());
  if (u.origin !== ORIGIN) return route.fulfill({ contentType: "text/html", body: `<iframe id="pane" src="${ORIGIN}/v1/teams/outlook"></iframe><iframe id="tab" src="${ORIGIN}/v1/teams/tab"></iframe>` });
  const r = await c.fetch(u.href); return route.fulfill({ status: r.status, headers: Object.fromEntries(r.headers), body: Buffer.from(await r.arrayBuffer()) });
});
for (const site of ["https://evil.example", "https://outlook.office.com.evil.example", "https://outlook.live.com"]) {
  await page.goto(site); await page.waitForTimeout(400);
  ok(page.frames().slice(1).every((f) => !f.url().startsWith(ORIGIN)), `${site} gets neither page in a frame`, page.frames().map((f) => f.url()).join(" "));
}
await browser.close(); t.off(); c.close();
console.log(failed ? `${failed} failed` : "all well");
process.exit(failed ? 1 : 0);
