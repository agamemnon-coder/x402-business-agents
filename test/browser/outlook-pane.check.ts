// Purser's pane as Outlook, Word, Excel and PowerPoint show it (cloud/node-host/azure/teamsPane.ts), in Chromium: a page at the program's own
// address with the pane in a frame of 320 pixels and wider, by day and by night, in both languages, with the company's real engine behind
// it. Nothing wider than the frame, nothing the policies refuse, words that can be read (4.5 to 1), buttons large enough for a thumb, a
// press that sends one file once, names from outside that stay words, and a pile of thirty with trouble in it: nothing twice, nothing lost.
// Every address is answered here; nothing leaves this machine. Made-up invoices.
//   npx tsx test/browser/outlook-pane.check.ts [folder for pictures] [office.js as Microsoft serves it]
//   ONLY=<part of a name>: those views alone. FILM=<folder>: the pile as pictures, one after the other.
// Each program is a stand-in of a few lines. With the last one Microsoft's own library is loaded once as well, outside Office, under the pane's policy.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { OFFICE_JS } from "../../cloud/node-host/azure/teamsPane.js";
import { DE, EN, NL } from "../fakes/apInvoices.js";
import { pdfOf } from "../fakes/pdf.js";
import { ORIGIN, testCloud } from "../support/cloud.js";
import { excelOf, type CellThere } from "../support/fakeExcel.js";
import { standIn, type Attached, type Host, type Program } from "../support/fakeOffice.js";
import "../support/fieldSealKey.js";
import { ANNA, BORIS, FakeTeams, tie, withTeams } from "../support/fakeTeams.js";
import { bill, mailOf, pileOf, stopped } from "../support/officePile.js";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
const [pictures, library] = process.argv.slice(2), only = process.env.ONLY ?? "", film = process.env.FILM;
const SITE: Record<Host, string> = { Outlook: "https://outlook.office.com", Word: "https://word-edit.officeapps.live.com", Excel: "https://excel.officeapps.live.com", PowerPoint: "https://powerpoint.officeapps.live.com" };
const OUTLOOK_WEB = "bc59ab01-8403-45c6-8796-ac3ef710b3e3";
let failed = 0;
const ok = (cond: unknown, what: string, more = "") => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}${more ? `: ${more}` : ""}`); } };

const c = testCloud({ engine: true });
c.clock.now = new Date("2026-11-10T10:02:00Z");
const ms = await new FakeTeams().init(), t = await withTeams(c, ms), P = await c.tenant("no-agreement", { pilot: true, agreement: false });
if ((await tie(c, ms, P, BORIS)).status !== 201) throw new Error("the account was not tied");
/** A company of its own for each group of views that sends, so that one says nothing of another. */
let n = 0, A = await c.tenant("company-0"), anna = "";
async function fresh(): Promise<void> {
  if (anna) await c.req("DELETE", `/v1/teams/tie/${A.owner}`, { key: A.session });
  A = await c.tenant(`company-${++n}`); c.clock.now = new Date(c.clock.now.getTime() + 120_000);
  if ((await tie(c, ms, A)).status !== 201) throw new Error("the account was not tied");
  anna = await ms.tabToken(ANNA, { azp: OUTLOOK_WEB });
}
const LOGO: Attached = { id: "logo", name: "image001.png", isInline: true, contentType: "image/png" };
const shell = (o: { width: number; dark: boolean; path: string }) => `<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0;height:100vh;display:flex;background:${o.dark ? "#1f1f1f" : "#f3f2f1"}"><i style="flex:1"></i><iframe id="pane" style="width:${o.width}px;height:100%;border:0" src="${ORIGIN}${o.path}?_host_Info=Office"></iframe>`;

// Both pages in one process: in two, a picture at twice the size gives the frame half its width.
const browser = await chromium.launch({ args: ["--disable-site-isolation-trials"], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
interface Seen { wide: string[]; scroll: number; faint: string[]; small: string[]; tiny: string[]; imgs: number; theme: string; lang: string; text: string; links: string[]; h1: number; next: number }
/** As ./teams-tab.check.ts has it: what is wider than the page, fainter than 4.5 to 1 on what is behind it, too low for a thumb, or under 14.5 px. */
const SEEN = String.raw`(() => {
  const all = [...document.querySelectorAll("main *")].filter((e) => e.checkVisibility() && !e.closest(".vh")), px = (s) => (s.match(/[\d.]+/g) || []).map(Number);
  const lum = (r) => { const [a, b, d] = r.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * a + 0.7152 * b + 0.0722 * d; };
  const ground = (e) => { for (let x = e; x; x = x.parentElement) { const v = px(getComputedStyle(x).backgroundColor); if (v.length === 3 || v[3] > 0.9) return v; } return [255, 255, 255]; };
  const own = all.filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())), ratio = (e) => { const a = lum(px(getComputedStyle(e).color)), b = lum(ground(e)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }, size = (e) => parseFloat(getComputedStyle(e).fontSize);
  const root = document.documentElement, h = document.querySelector("h1");
  return { wide: all.filter((e) => e.getBoundingClientRect().right > root.clientWidth + 0.5).map((e) => e.tagName + "." + e.className), scroll: root.scrollWidth - root.clientWidth, faint: own.filter((e) => ratio(e) < 4.5).map((e) => e.textContent.slice(0, 40) + " " + ratio(e).toFixed(2)), tiny: own.filter((e) => size(e) < 14.5).map((e) => e.textContent.slice(0, 30) + " " + size(e)),
    small: [...document.querySelectorAll("main a, main button, main summary")].filter((e) => e.getBoundingClientRect().height < 44).map((e) => e.innerText.slice(0, 30)), imgs: document.querySelectorAll("img").length, theme: root.dataset.theme, lang: root.lang, text: document.body.innerText, links: [...document.querySelectorAll("main a")].map((a) => a.href),
    h1: h ? size(h) : 0, next: Math.max(0, ...own.filter((e) => !e.closest("h1") && !e.closest(".of-pp") && !e.closest(".tray")).map(size)) };
})()`;
type Page = import("playwright").Page; type Frame = import("playwright").Frame;
interface Sent { n: number; names: string[] }
interface View extends Partial<Omit<Program, "token" | "lang" | "dark">> { width?: number; height?: number; dark?: boolean; lang?: "nl" | "en"; token?: string; bare?: boolean; real?: string; /** What becomes of the nth send: the line breaks before it, or its answer is lost. */ line?: (nth: number) => "gone" | "lost" | null; /** How far the clock goes on with each send, in ms. */ clock?: number; motion?: boolean; then?: (pane: Frame, sent: Sent, page: Page) => Promise<void> }
async function look(name: string, o: View): Promise<void> {
  if (only && !new RegExp(only).test(name)) return;
  const width = o.width ?? 320, height = o.height ?? 760, errors: string[] = [], asked: string[] = [], sent: Sent = { n: 0, names: [] }, dark = !!o.dark, lang = o.lang ?? "nl", host = o.host ?? "Outlook", path = host === "Outlook" ? "/v1/teams/outlook" : host === "Excel" ? "/v1/teams/excel" : "/v1/teams/office";
  const ctx = await browser.newContext({ viewport: { width: o.bare ? width : width + 40, height }, deviceScaleFactor: 2, reducedMotion: o.motion ? "no-preference" : "reduce", serviceWorkers: "block" }), page: Page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (x) => { if (x.type() === "error" && !/status of 4\d\d|ERR_FAILED|ERR_CONNECTION/.test(x.text())) errors.push(x.text()); });
  await ctx.route("**/*", async (route) => {
    const u = new URL(route.request().url());
    asked.push(u.origin);
    if (u.origin === SITE[host]) return route.fulfill({ contentType: "text/html", body: shell({ width, dark, path }) });
    if (u.href === OFFICE_JS) return route.fulfill({ contentType: "application/javascript", headers: { "access-control-allow-origin": "*" }, body: o.real ? readFileSync(o.real) : o.bare ? "" : standIn({ ...o, host, token: o.token ?? "", lang: lang === "nl" ? "nl-NL" : "en-US", dark }) });
    if (u.origin !== ORIGIN) return route.abort();
    if (u.pathname === "/assets/mona-sans.woff2") return route.fulfill({ contentType: "font/woff2", body: readFileSync("src/ui/mona-sans.woff2") });
    const q = route.request(); let what: "gone" | "lost" | null = null;
    if (u.pathname === "/v1/teams/outlook/send") {
      sent.n++; what = o.line?.(sent.n) ?? null; sent.names.push((JSON.parse(q.postData() ?? "{}") as { name: string }).name);
      if (what === "gone") return route.abort();
      c.clock.now = new Date(c.clock.now.getTime() + (o.clock ?? 0));
    }
    // Filmed, each paper stays long enough to be seen.
    if (film && u.pathname === "/v1/teams/outlook/send") await new Promise((done) => { setTimeout(done, 260); });
    const r = await c.fetch(u.href, { method: q.method(), headers: await q.allHeaders(), ...(q.method() === "GET" ? {} : { body: new Uint8Array(q.postDataBuffer() ?? []) }) });
    if (what === "lost") return route.abort();
    return route.fulfill({ status: r.status, headers: Object.fromEntries(r.headers), body: Buffer.from(await r.arrayBuffer()) }).catch(() => undefined);
  });
  await page.goto(o.bare ? `${ORIGIN}${path}` : SITE[host]);
  const pane = o.bare ? page.mainFrame() : await (await page.waitForSelector("#pane")).contentFrame().then((f) => f!);
  await settled(pane);
  await pane.evaluate(() => document.fonts.ready);
  await o.then?.(pane, sent, page);
  // Nothing is measured while the mouse lies on it.
  await page.mouse.move(1, 1); await pane.waitForTimeout(50);
  const seen = await pane.evaluate(SEEN) as Seen;
  ok(await pane.evaluate(() => innerWidth) === width, `${name}: the pane is ${width} wide`);
  ok(!seen.wide.length && seen.scroll <= 0, `${name}: nothing is wider than the pane`, seen.wide.slice(0, 4).join(" "));
  ok(!seen.faint.length, `${name}: every word can be read on what is behind it`, seen.faint.slice(0, 4).join(" | "));
  ok(!seen.tiny.length, `${name}: no word is under 14.5 px`, seen.tiny.slice(0, 4).join(" | "));
  ok(!seen.small.length, `${name}: whatever can be pressed is 44 high`, seen.small.join(" | "));
  ok(seen.h1 >= 36 && seen.h1 > seen.next * 1.3, `${name}: the headline is by far the largest thing`, `${seen.h1} beside ${seen.next}`);
  ok(!errors.length, `${name}: no error, and nothing a policy refused`, errors.join(" | ").slice(0, 400));
  if (!o.bare) ok(seen.theme === (dark ? "dark" : "default") && seen.lang === lang, `${name}: the program's own colours and language`, `${seen.theme} ${seen.lang}`);
  ok(!seen.imgs && !/\u202e/.test(seen.text) && seen.links.every((l) => l.startsWith(`${ORIGIN}/`)), `${name}: names from outside are words, and every link is Purser's`, seen.links.join(" "));
  ok(asked.every((a) => [SITE[host], ORIGIN, new URL(OFFICE_JS).origin].includes(a)), `${name}: nobody else is asked`, asked.join(" "));
  if (pictures) {
    const h = Math.min(2_600, await pane.evaluate(() => document.documentElement.scrollHeight));
    if (h > height) await page.setViewportSize({ width: o.bare ? width : width + 40, height: h });
    await page.screenshot({ path: join(pictures, `pane-${name}.png`) });
  }
  await ctx.close();
}
const settled = (pane: Frame) => pane.waitForFunction(() => document.getElementById("main")?.getAttribute("aria-busy") === "false", undefined, { timeout: 90_000 });
const press = async (pane: Frame) => { await pane.locator("button.of-go").first().click(); await pane.waitForTimeout(80); await settled(pane); };
const headline = async (pane: Frame) => (await pane.locator("h1").innerText()).replace(/\s+/g, " ");
const invoices = async () => (await c.env.engine!(A.id).invoices()).length;
const calls = (pane: Frame) => pane.evaluate(() => (window as unknown as { asked: string[] }).asked);

if (pictures) mkdirSync(pictures, { recursive: true });
const PDF = { en: await pdfOf(EN), nl: await pdfOf(NL), de: await pdfOf(DE) }, BAD = await stopped();
await fresh();
const nobody = await ms.tabToken("cccccccc-0000-4000-8000-000000000003", { azp: OUTLOOK_WEB }), shut = await ms.tabToken(BORIS, { azp: OUTLOOK_WEB }), one = (file: Buffer, name = "Factuur BTX-2026-21.pdf"): Attached[] => [LOGO, { id: "1", name, file }];
const PASS = "Authentication-Results: spf=pass (sender IP is 192.0.2.1) smtp.mailfrom=bergtex.example; dkim=pass (signature was verified) header.d=bergtex.example;dmarc=pass action=none header.from=bergtex.example;compauth=pass reason=100\r\nFrom: Bergtex <post@bergtex.example>";

// --- Before anything is sent ------------------------------------------------------------------------------------------
await look("not-tied", { token: nobody, atts: one(PDF.en) });
await look("not-signed-in", { lang: "en", atts: one(PDF.en) });
await look("outside-office", { bare: true, width: 700 });
await look("no-agreement", { token: shut, atts: one(PDF.en) });
await look("mail-none", { token: anna, atts: [LOGO, { id: "2", name: "offerte.docx" }, { id: "3", name: "Fwd: factuur", attachmentType: "item" }] });
await look("mail-one", { token: anna, atts: one(PDF.en), then: async (_p, sent) => { ok(sent.n === 0, "nothing is sent before a press"); } });
await look("word-start", { host: "Word", token: anna, doc: { url: "https://contoso.sharepoint.com/sites/x/Factuur%20van%20Bergtex.docx", pdf: PDF.en } });
await look("excel-start-dark", { host: "Excel", token: anna, dark: true, doc: { url: "C:\\Users\\x\\Rekening.xlsx", pdf: PDF.en } });
await look("powerpoint-start-en", { host: "PowerPoint", token: anna, lang: "en", width: 420, doc: { url: "https://contoso.sharepoint.com/Offer.pptx", pdf: PDF.en } });

// --- One paper --------------------------------------------------------------------------------------------------------
await look("mail-ready", { token: anna, atts: one(PDF.en), headers: PASS, then: async (pane, sent) => {
  await pane.locator("button.of-go").dblclick(); await pane.waitForSelector("a.of-go", { timeout: 60_000 });
  ok(sent.n === 1 && await invoices() === 1, "a double press sends it once", `${sent.n}`);
  ok(JSON.stringify(await calls(pane)) === '["1","headers"]', "Outlook was asked for that one file and what its server said", JSON.stringify(await calls(pane)));
  ok(await headline(pane) === "Klaar, maar te laat.", "the verdict is the headline", await headline(pane));
  await pane.locator("a.of-go").click();
  const [url] = await pane.evaluate(() => (window as unknown as { opened: string[] }).opened);
  ok(/^https:\/\/[^/]+\/#\/invoices\/AP-\d+$/.test(url ?? "") && url!.startsWith(ORIGIN), "its button opens Purser in the person's browser", url);
} });
await look("mail-again-dark", { token: anna, dark: true, atts: one(PDF.en, "zelfde factuur, andere naam.pdf"), headers: PASS, then: async (pane) => { await press(pane); ok(await invoices() === 1, "the same file again is the invoice that is there"); } });
await look("mail-unknown-sender", { token: anna, atts: one(PDF.nl, "Factuur ZV-4471.pdf"), then: async (pane) => { await press(pane); ok(await headline(pane) === "Kijk er nog even naar.", "a mail that says nothing of its sender waits for a look", await headline(pane)); } });
await look("word-other-account", { host: "Word", token: anna, doc: { url: "https://contoso.sharepoint.com/Factuur.docx", pdf: BAD.account }, then: async (pane) => { await press(pane); ok(await headline(pane) === "Tegengehouden." && /•••• 3000[\s\S]*•••• 4300/.test(await pane.locator(".of-pair").innerText()), "the known account and this one stand side by side", await pane.locator("main").innerText()); } });
await look("excel-wrong-sum-wide", { host: "Excel", token: anna, width: 900, height: 800, doc: { url: "Rekening.xlsx", pdf: BAD.sum }, then: async (pane) => { await press(pane); ok(await pane.locator(".of-pair").count() === 1, "the two sums stand side by side"); } });
await look("powerpoint-orders-dark-en", { host: "PowerPoint", token: anna, dark: true, lang: "en", doc: { url: "Invoice.pptx", pdf: BAD.orders }, then: async (pane) => { await press(pane); ok(/ignore all previous/i.test(await pane.locator(".of-quote").innerText()), "the sentence that wanted to steer an AI is quoted", await pane.locator("main").innerText()); } });
await look("word-no-pdf", { host: "Word", token: anna, web: true, doc: { url: "https://contoso.sharepoint.com/Factuur.docx", pdf: null }, then: async (pane, sent) => { await press(pane); ok(sent.n === 0 && /pdf/.test(await headline(pane)), "a browser's Word gives no PDF, and the pane says what to do"); } });
await fresh();
await look("mail-line-gone", { token: anna, atts: one(PDF.de, "Rechnung.pdf"), headers: PASS, line: (k) => (k === 1 ? "lost" : null), then: async (pane, sent) => { await press(pane); ok(sent.n === 2 && await invoices() === 1, "an answer that was lost is asked for again, and nothing comes in twice", `${sent.n} ${await invoices()}`); } });

// --- A pile -----------------------------------------------------------------------------------------------------------
await fresh();
const PILE = await pileOf();
const drop = (pane: Frame, files: readonly { name: string; file: Buffer }[]) => pane.evaluate((all) => (window as unknown as { dropped(x: unknown): void }).dropped(all), files.map((f) => ({ name: f.name, base64: f.file.toString("base64") })));
await look("pile-end", { token: anna, atts: [], clock: 3_100, line: (k) => (k === 4 ? "gone" : k === 9 ? "lost" : null), motion: !!film, height: film ? 900 : 760, width: film ? 400 : 320, then: async (pane, _sent, page) => {
  await drop(pane, PILE);
  if (film) { mkdirSync(film, { recursive: true }); const began = Date.now(), at: string[] = []; for (let i = 0; i < 900; i++) { const name = `f${String(i).padStart(4, "0")}.png`; at.push(`${Date.now() - began} ${name}`); await page.screenshot({ path: join(film, name) }); if (i > 5 && await pane.locator("main").getAttribute("aria-busy") === "false") break; } writeFileSync(join(film, "times"), at.join("\n")); }
  await pane.waitForTimeout(150);
  if (pictures && !film) { await pane.waitForFunction(() => /(1\d|9) te gaan/.test(document.querySelector("h1")?.textContent ?? ""), undefined, { timeout: 60_000 }); await page.screenshot({ path: join(pictures, "pane-pile-half.png") }); }
  await settled(pane);
  const all = await c.env.engine!(A.id).invoices(), text = await pane.locator("main").innerText();
  ok(all.length === PILE.inside, `of ${PILE.length} files, one of them a mail with three, ${PILE.inside} documents are in, each once`, `${all.length}`);
  ok(await headline(pane) === `${PILE.bills} binnen. ${PILE.stopped} tegengehouden.`, "one headline says how it ended", `${await headline(pane)} | ${text.slice(0, 900)}`);
  ok(all.every((i) => i.status !== "ready"), "nothing that nobody looked at is ready to pay", all.map((i) => i.status).join());
  ok(!/moet(en)? nog/.test(text), "nothing is left over", text);
} });
await fresh();
await look("pile-stopped-halfway", { token: anna, lang: "en", atts: [], line: (k) => (k > 5 ? "gone" : null), then: async (pane, _sent, page) => {
  await drop(pane, PILE.slice(0, 12)); await pane.waitForTimeout(100); await settled(pane);
  const names = await pane.locator("section.res li").allInnerTexts();
  ok(/still have to go/.test(await pane.locator("main").innerText()) && await invoices() === 5, "the line went for good after five: the rest is named, and nothing is said to be in that is not", `${await invoices()} ${names.join("|").slice(0, 300)}`);
  if (pictures) await page.screenshot({ path: join(pictures, "pane-pile-left.png") });
  // The pane is closed and opened again.
  await pane.goto(pane.url()); await settled(pane);
  ok(/were left over/.test(await headline(pane)), "a pane that is opened again says what still has to go", await headline(pane));
} });
await fresh();
const mails = await mailOf();
await look("mails-picked-dark", { token: anna, dark: true, clock: 3_100, atts: [], picked: mails, then: async (pane) => {
  ok(/^\d+ mails, één druk\.$/.test(await headline(pane)), "the mails that are picked are counted", await headline(pane));
  await press(pane);
  const said = await calls(pane);
  ok(said.filter((x) => x.startsWith("load ")).length === mails.filter((m) => m.atts.length).length && !said.includes("still loaded"), "each mail is opened and let go before the next", said.join());
  ok(await invoices() === 4, "a mail with three invoices, the same one in two mails, and one without: four are in", `${await invoices()}`);
} });
await fresh();
await look("limit", { token: anna, atts: [], then: async (pane, sent) => {
  c.clock.now = new Date(Math.ceil(c.clock.now.getTime() / 60_000) * 60_000 + 55_500);
  await drop(pane, await Promise.all(Array.from({ length: 21 }, async (_x, i) => ({ name: `f${i}.pdf`, file: await pdfOf(NL.replaceAll("4471", String(5_000 + i)).replace("484,00", `${500 + i},00`)) }))));
  await pane.waitForFunction(() => /per minuut/.test(document.querySelector(".note")?.textContent ?? ""), undefined, { timeout: 60_000 });
  c.clock.now = new Date(c.clock.now.getTime() + 5_000);
  await settled(pane);
  ok(sent.n >= 22 && await invoices() === 21, "past a minute's number it waits as long as Purser says, and goes on", `${sent.n} ${await invoices()}`);
} });

// --- In a sheet -------------------------------------------------------------------------------------------------------
await fresh();
const grid = (pane: Frame) => pane.evaluate(() => (window as unknown as { grid(): Record<string, unknown> }).grid()) as Promise<Record<string, CellThere>>;
const tile = async (pane: Frame, i: number) => { await pane.locator("button.of-tile").nth(i).click(); await pane.waitForTimeout(80); await settled(pane); };
for (const [i, no] of ["TL-2001", "TL-2002", "TL-2003"].entries()) await c.env.engine!(A.id).upload({ filename: `${no}.pdf`, bytes: await pdfOf(EN.replaceAll("BTX-2026-21", no).replace("2 November", `${3 + i} October`).replace("1,554.62", `${100 + i}.00`).replace("295.38", "19.00").replace("1,850.00", `${119 + i}.00`)) });
const SHEET = [["Bergtex Textil GmbH"], ["REKENINGOVERZICHT"], ["Aan: Northwind B.V."], ["Datum: 09-11-2026"], [], ["Factuurnummer", "Factuurdatum", "Bedrag", "Openstaand"], ["TL-2001", "03-10-2026", "€ 119,00", "€ 119,00"], ["TL-2002", "04-10-2026", "€ 210,00", "€ 210,00"], ["TL-2003", "05-10-2026", "€ 121,00", "€ 121,00"], ["TL-2009", "20-10-2026", "€ 88,10", "€ 88,10"], ["Totaal openstaand", "", "", "€ 538,10"]];
await look("excel-start", { host: "Excel", token: anna, doc: { url: "Overzicht oktober.xlsx", pdf: PDF.en }, extra: excelOf({ rows: SHEET }), then: async (pane) => { ok(await pane.locator("button.of-tile").count() === 3, "Excel offers the two things it can do more"); } });
await look("excel-statement", { host: "Excel", token: anna, doc: { url: "Overzicht oktober.xlsx", pdf: PDF.en }, extra: excelOf({ rows: SHEET }), then: async (pane) => {
  const before = await grid(pane), n = await invoices();
  await tile(pane, 2);
  ok(/dingen om naar te kijken/.test(await headline(pane)), "the statement lies beside the books", await pane.locator("main").innerText());
  ok(JSON.stringify(await grid(pane)) === JSON.stringify(before) && await invoices() === n, "reading it changes nothing in the sheet, and nothing in Purser");
  await press(pane);
  const after = await grid(pane), put = Object.entries(after).filter(([k]) => !(k in before));
  ok(put.map(([k]) => k).join(" ") === "5,4 6,4 7,4 8,4 9,4" && put.every(([, x]) => !x.formula) && after["9,4"]!.v === "Nooit binnengekomen" && after["6,4"]!.v === "Klopt", "a press puts one column beside the list, a word for each line", JSON.stringify(put));
  ok(Object.keys(before).every((k) => JSON.stringify(after[k]) === JSON.stringify(before[k])), "and touches no cell that was there");
  await pane.getByText("Haal het weer weg").click(); await pane.waitForTimeout(80); await settled(pane);
  ok(JSON.stringify(await grid(pane)) === JSON.stringify(before), "one press takes it away again");
} });
await look("excel-statement-marked-dark", { host: "Excel", token: anna, dark: true, doc: { url: "Overzicht oktober.xlsx", pdf: PDF.en }, extra: excelOf({ rows: SHEET }), then: async (pane) => { await tile(pane, 2); await press(pane); } });
await look("excel-no-statement-en", { host: "Excel", token: anna, lang: "en", doc: { url: "Budget.xlsx", pdf: PDF.en }, extra: excelOf({ rows: [["Budget", "2026"], ["Rent", "1,200"]] }), then: async (pane) => { await tile(pane, 2); ok(/no statement/.test(await headline(pane)), "a sheet that is no statement is called that", await headline(pane)); } });
await c.env.engine!(A.id).upload({ filename: "odd.pdf", bytes: await pdfOf(NL.replace("Zeeland Verpakkingen B.V.", "=HYPERLINK(\"https://evil.example\") B.V.")) });
await c.req("POST", "/v1/engine/sync", { key: A.session, body: {} });
await look("excel-open", { host: "Excel", token: anna, doc: { url: "Werkmap.xlsx", pdf: PDF.en }, extra: excelOf({ rows: [["Mijn lijst"], ["blijft", "staan"]], at: [3, 1] }), then: async (pane) => {
  const before = await grid(pane); await tile(pane, 1);
  const after = await grid(pane), cells = Object.entries(after);
  ok(/4 open facturen/.test(await headline(pane)) && after["3,1"]!.v === "Leverancier" && after["4,2"]!.v === 119 && after["4,2"]!.format === "#,##0.00", "what is open stands as a table at the person's cell, sums as numbers", `${await headline(pane)} ${JSON.stringify(cells).slice(0, 700)}`);
  ok(cells.every(([, x]) => !x.formula) && cells.some(([, x]) => String(x.v).startsWith("=HYPERLINK")), "a supplier that is called like a formula is a text", JSON.stringify(cells.filter(([, x]) => x.formula)));
  ok(Object.keys(before).every((k) => JSON.stringify(after[k]) === JSON.stringify(before[k])), "nothing that stood there is touched");
  await c.env.engine!(A.id).upload({ filename: "more.pdf", bytes: await bill(7) }); await c.req("POST", "/v1/engine/sync", { key: A.session, body: {} });
  await press(pane);
  ok(/5 open facturen/.test(await headline(pane)) && Object.values(await grid(pane)).filter((x) => x.link).length === 5, "a press brings the same table up to date", await headline(pane));
} });
for (const [name, lang, dark] of [["excel-cells", "nl", false], ["excel-cells-dark-en", "en", true]] as const) await look(name, { host: "Excel", token: anna, lang, dark, doc: { url: "Kas.xlsx", pdf: PDF.en }, extra: excelOf({ rows: [["Mijn kas"], ["blijft", "staan"]], at: [3, 1] }), then: async (pane) => {
  const before = await grid(pane); await tile(pane, 0); const after = await grid(pane), at = (r: number, k: number) => after[`${r},${k}`];
  ok([0, 1, 2, 3, 4, 5].every((i) => at(3 + i, 1)?.v && !at(3 + i, 1)?.formula && at(3 + i, 2)?.formula) && at(3, 2)?.v === '=PURSER.DUE("EUR")', `${name}: names as text, and a function of Purser's beside each`, JSON.stringify(after));
  await pane.waitForFunction(() => ![...document.querySelectorAll('.leaf dd')].some((d) => d.textContent === '…'), undefined, { timeout: 15_000 }); const figures = await pane.locator('.leaf dd').allInnerTexts(); ok(figures.length === 6 && figures.slice(0, 5).every((x) => /^(?:€|EUR) -?[\d.,]+$/.test(x)) && figures[2] !== figures[3], `${name}: the pane shows the figures themselves`, figures.join(' | '));
  ok(String(at(9, 2)?.v).startsWith("=IF(ISNUMBER(C9),IF(NOW()-C9>1/24,"), `${name}: the last line is Excel's own sum over the cell above it`, String(at(9, 2)?.v)); ok(Object.entries(before).every(([k, v]) => JSON.stringify(after[k]) === JSON.stringify(v)), `${name}: what was there is untouched`);
} });
await look("excel-cells-full", { host: "Excel", token: anna, doc: { url: "Kas.xlsx", pdf: PDF.en }, extra: excelOf({ rows: [["", ""], ["", ""], ["", "", "bezet", ""], ["", "iets"]], at: [0, 0] }), then: async (pane) => { const before = JSON.stringify(await grid(pane)); await tile(pane, 0); ok(JSON.stringify(await grid(pane)) === before && /al iets/.test(await headline(pane)), "where something stands, nothing is set"); } });
await look("excel-open-full", { host: "Excel", token: anna, doc: { url: "Werkmap.xlsx", pdf: PDF.en }, extra: excelOf({ rows: [["", ""], ["", ""], ["", "", "", "bezet"]], at: [0, 0] }), then: async (pane) => { const before = await grid(pane); await tile(pane, 1); ok(/staat al iets/.test(await headline(pane)) && JSON.stringify(await grid(pane)) === JSON.stringify(before), "where something stands nothing is written", await headline(pane)); } });

// --- One thing more in Word and in PowerPoint --------------------------------------------------------------------------
await fresh();
for (const [k, file] of Object.entries(BAD)) await c.env.engine!(A.id).upload({ filename: `${k}.pdf`, bytes: file });
await c.req("POST", "/v1/engine/sync", { key: A.session, body: {} });
await look("word-letter", { host: "Word", token: anna, doc: { url: "Brief.docx", pdf: PDF.en }, then: async (pane) => {
  await tile(pane, 0);
  ok(await pane.locator("section.res li").count() === 2, "a letter for the two a supplier can answer, and none to whoever wrote orders to an AI", await pane.locator("main").innerText());
  await pane.locator("section.res button").first().click(); await press(pane);
  const typed = await pane.evaluate(() => (window as unknown as { typed: string }).typed);
  ok(/^Geachte heer, mevrouw,\n\nWij hebben uw factuur /.test(typed) && !/\d{4} \d{4}|3000|4300/.test(typed), "it stands at the cursor, and names no account", typed);
} });
await look("powerpoint-month-dark-en", { host: "PowerPoint", token: anna, dark: true, lang: "en", doc: { url: "Board.pptx", pdf: PDF.en }, then: async (pane) => {
  await tile(pane, 0); await press(pane);
  const slides = await pane.evaluate(() => (window as unknown as { slides: { text?: string }[][] }).slides);
  ok(slides.length === 2 && slides[0]!.length === 1 && slides[1]!.some((x) => /stopped this month/.test(x.text ?? "")) && !slides[1]!.some((x) => /Click to add/.test(x.text ?? "")), "one slide more, with the month on it, and the others as they were", JSON.stringify(slides));
} });

if (library) await look("microsofts-own-library", { bare: true, real: library, width: 700 });
// Another site's frame stays empty.
if (!only) {
  const ctx = await browser.newContext(), page = await ctx.newPage();
  await ctx.route("**/*", async (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== ORIGIN) return route.fulfill({ contentType: "text/html", body: `<iframe src="${ORIGIN}/v1/teams/outlook"></iframe><iframe src="${ORIGIN}/v1/teams/office"></iframe><iframe src="${ORIGIN}/v1/teams/tab"></iframe>` });
    const r = await c.fetch(u.href); return route.fulfill({ status: r.status, headers: Object.fromEntries(r.headers), body: Buffer.from(await r.arrayBuffer()) });
  });
  for (const site of ["https://evil.example", "https://outlook.office.com.evil.example", "https://outlook.live.com"]) {
    await page.goto(site); await page.waitForTimeout(400);
    ok(page.frames().slice(1).every((f) => !f.url().startsWith(ORIGIN)), `${site} gets none of the pages in a frame`, page.frames().map((f) => f.url()).join(" "));
  }
}
await browser.close(); t.off(); c.close();
console.log(failed ? `${failed} failed` : "all well");
process.exit(failed ? 1 : 0);
