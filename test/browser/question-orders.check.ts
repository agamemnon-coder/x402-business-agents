// A corrected invoice that nobody recognises, in Chromium on the program a person starts on their own computer (npm run local): it
// comes under another number while the old one waits for its supplier, and an owner lets the old one go all the same. Then both can be
// paid, and every page says so before a signature: the old one's question with "Not the same, keep waiting", the invoice's own page, the
// payment day without a tick, and the page with nothing but the signature. Every order of these events:
// test/question-orders.test.ts. Made-up invoices, test money, nothing on the network.
// Run: npx tsx test/browser/question-orders.check.ts [screenshot dir] [nl|en] [390 or 1280] [light|dark] (CHECK_SLOW=2 on a busy machine)
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { pdfOf } from "../fakes/pdf.js";
import { inScript } from "../support/inScript.js";
import { onWelcome } from "./pilotEnter.js";

const shots = process.argv[2] ?? "", lang = process.argv[3] === "en" ? "en" : "nl", nl = lang === "nl", width = Number(process.argv[4] ?? 1280), scheme = process.argv[5] === "dark" ? "dark" as const : "light" as const, small = width < 600, SLOW = Number(process.env.CHECK_SLOW ?? 1);
if (shots) mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), "purser-way-")), PORT = 11_400 + Math.floor(Math.random() * 90), say = (a: string, b: string) => (nl ? a : b);
let failed = 0; const errors: string[] = [], ok = (c: unknown, what: string): void => { if (c) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const child = spawn(process.execPath, ["--require", `${process.cwd()}/test/support/no-network.cjs`, "--import", "tsx", "scripts/local.ts", "--data", dir, "--no-open", "--port", String(PORT)], { env: { PATH: process.env.PATH, HOME: dir, LANG: nl ? "nl_NL.UTF-8" : "en_GB.UTF-8" }, stdio: ["ignore", "pipe", "pipe"] });
let said = ""; for (const s of [child.stdout, child.stderr]) s.on("data", (b: Buffer) => { said += b.toString(); });
const link = await (async () => { for (const t = Date.now(); Date.now() - t < 90_000 * SLOW && child.exitCode === null;) { const m = /this computer: (\S+)/.exec(said); if (m) return m[1]!; await new Promise((r) => setTimeout(r, 100)); } throw new Error(`it did not start:\n${said}`); })();

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const ctx = await browser.newContext({ viewport: { width, height: small ? 664 : 760 }, locale: nl ? "nl-NL" : "en-GB", timezoneId: "Europe/Amsterdam", colorScheme: scheme, isMobile: small, hasTouch: small, reducedMotion: "reduce", deviceScaleFactor: shots ? 2 : 1 }), page = await ctx.newPage(), elsewhere = new Set<string>();
page.setDefaultTimeout(25_000 * SLOW); page.on("pageerror", (e) => errors.push(String(e))); page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
page.on("request", (r) => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && u.host !== `localhost:${PORT}`) elsewhere.add(u.host); });
const cdp = await ctx.newCDPSession(page); await cdp.send("WebAuthn.enable"); await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });

const words = async (s: string): Promise<string> => (await page.locator(s).first().innerText()).replace(/\s+/g, " ").trim(), all = async (s: string): Promise<string[]> => (await page.locator(s).allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim());
const js = async <T>(code: string): Promise<T> => page.evaluate(`(async()=>{${code}})()`);
const shot = async (name: string, of?: string): Promise<void> => { if (!shots) return; if (of) { await page.locator(of).first().evaluate((e) => { e.scrollIntoView({ block: "start" }); scrollBy(0, -84); }); } await page.waitForTimeout(350); await page.screenshot({ path: join(shots, `${name}-${width}-${scheme}-${lang}.png`) }); };
/** Opens a page and waits until it is quiet: what is asked for after the page stands is part of what it says. */
const to = async (hash: string, s: string): Promise<void> => { await js(`if(location.hash===${inScript(hash)})route();else location.hash=${inScript(hash)}`); await page.waitForTimeout(200); await page.waitForSelector(s); await quiet(); await page.waitForTimeout(500); };
/** Nothing asked for any more, or five seconds: the page looks for news by itself now and then. */
async function quiet(): Promise<void> { await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined); }
const fits = async (what: string): Promise<void> => { const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(over <= 0, `${what}: no wider than the screen (${over})`); ok(!/undefined|\bNaN\b|\{\w+\}|\[object/.test(await page.innerText("#view")), `${what}: no empty words`); };
type Inv = { id: string; status: string; findings: { code: string }[] };
const day = (add: number): Date => new Date(Date.now() + add * 86_400_000), long = (d: Date): string => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
/** A bill whose one line is this, and its total that. */
const upload = async (no: string, line: string, total: string, vendor = "Bergtex Textil GmbH"): Promise<Inv> => {
  const pdf = (await pdfOf([vendor, "Textilweg 4, 72760 Reutlingen, Germany", "", `INVOICE ${no}`, `Date: ${long(day(-3))}`, `Due date: ${long(day(3))}`, "", `${"Description".padEnd(46)}Amount`, `${"Down jackets, production lot".padEnd(46)}EUR ${line}`, "", `${"Total due".padEnd(46)}EUR ${total}`, "",
    "Pay by SWIFT to:", `Account name: ${vendor}`, "IBAN: DE89 3704 0044 0532 0130 00", "BIC: COBADEFFXXX", `Payment reference: ${no}`].join("\n"))).toString("base64");
  return (await js<{ invoice: Inv }>(`const r=await api('/v1/engine/documents',{method:'POST',body:{filename:${inScript(`${no}.pdf`)},base64:${inScript(pdf)}}});await engineCall('/v1/engine/sync',{method:'POST'});engineStale();return r`)).invoice;
};
const invoice = async (id: string): Promise<Inv> => js(`return (await api('/v1/engine/invoices')).items.find((x)=>x.id===${inScript(id)})`);
const row = (id: string) => page.locator(".pday-paper li", { has: page.locator(`a[href$="${id}"]`) });

try {
  await page.goto(link); await page.waitForSelector("#terms-ok, .wg h1"); await onWelcome(page, { ten: false });
  await js("localStorage.setItem('purser.cloud.language','" + lang + "')"); await page.reload(); await page.waitForSelector(".wg h1");
  await page.click("#wl-face"); await page.waitForSelector("dialog.pkdlg[open]"); await page.check("#privacy-ok"); await page.click("#pk-first"); await page.waitForSelector("dialog.pkdlg", { state: "detached" }); await page.waitForTimeout(900);
  const old = await upload("NK-401", "595.00", "630.00"); ok(old.findings.some((f) => f.code === "totals_mismatch"), `the old one is stopped for its total: ${old.status}`);
  await to(`#/invoices/${old.id}`, "#ask [data-act=asked]"); await page.click("#ask [data-act=asked]"); await page.waitForSelector("#ask [data-act=close]");

  // 1. The right one under another number and in another spelling: the question says so, with the button that gives the turn back.
  const right = await upload("NK-77-B", "595.00", "595.00", "BERGTEX TEXTIL G.m.b.H."); ok(right.status === "ready", `the corrected one goes its own way: ${right.status}`);
  await to(`#/invoices/${old.id}`, "#ask [data-act=not_same]"); ok((await words("#ask .sq-h")) === say("Er is nog een factuur van deze leverancier.", "There is another invoice of this supplier."), await words("#ask .sq-h"));
  ok((await words("#ask [data-act=not_same]")) === say("Niet dezelfde, blijf wachten", "Not the same, keep waiting"), await words("#ask [data-act=not_same]")); { const b = await page.locator("#ask [data-act=not_same]").boundingBox(); ok(!!b && b.height >= 44, `the button is 44 px high (${b?.height})`); }
  await fits("the question"); await shot("1-question", "#ask");

  // 2. An owner lets the old one go: what they sign names the other one. Then both can be paid.
  await to(`#/invoices/${old.id}`, "#ways [data-act=clear_hold]"); await page.click("#ways [data-act=clear_hold]"); await page.waitForSelector("#ways .ho-form textarea"); await page.fill("#ways .ho-form textarea", say("Aan de telefoon afgesproken: dit bedrag klopt.", "Agreed by phone: this amount is right."));
  await page.click("#ways .ho-form .btn.primary"); await page.waitForSelector('#ways .ho-form[data-step="2"]'); await page.waitForTimeout(300); ok((await words("#ways .ho-form")).includes(right.id), `before the passkey: ${(await words("#ways .ho-form")).slice(0, 260)}`); await shot("2-passkey", "#ways .ho-form");
  await page.locator("#ways .ho-form .btn.sign").last().click(); for (let n = 0; n < 60 * SLOW && (await invoice(old.id)).status !== "ready"; n++) await page.waitForTimeout(300); ok((await invoice(old.id)).status === "ready", "the old one is let go");

  // 3. The payment day: no tick, and why.
  const third = await upload("NK-91", "238.00", "238.00"), fine = await upload("ST-7", "120.00", "120.00", "Bergtex Textil GmbH");
  await to("#/payday", ".pday-paper"); for (const i of [old, right, third]) { const t = (await row(i.id).innerText()).replace(/\s+/g, " "); ok(!(await row(i.id).locator("input").isChecked()) && /verbeterde|corrected/.test(t), `${i.id} without a tick: ${t}`); }
  await fits("the payment day"); await page.evaluate(() => { scrollTo(0, 0); }); await shot("3-payday");

  // 4. Its own page, before any button; and "Not the same" for one that is another bill.
  await to(`#/invoices/${right.id}`, "#two-bills"); ok((await words("#two-bills")).includes(old.id), await words("#two-bills")); ok(await page.evaluate(() => { const a = document.querySelector("#two-bills")!, b = [...document.querySelectorAll("#pay .btn")].find((x) => !a.contains(x)); return !b || !!(a.compareDocumentPosition(b) & 4); }), "it stands above the button that pays"); await fits("the invoice"); await shot("4-invoice", "#pay");
  await to(`#/invoices/${third.id}`, "#two-bills [data-act=not_same]"); await page.click("#two-bills [data-act=not_same]"); await page.waitForSelector("#two-bills [data-act=not_same]", { state: "detached" }); await quiet(); await page.waitForTimeout(500); ok(/andere factuur|another bill/.test(await words("#two-bills")), await words("#two-bills")); await shot("4-other-bill", "#pay");
  await to(`#/invoices/${fine.id}`, "#two-bills [data-act=not_same]"); await page.click("#two-bills [data-act=not_same]"); await page.waitForSelector("#two-bills [data-act=not_same]", { state: "detached" }); await quiet();

  // 5. What a person took off stays off when they look at an invoice and come back.
  await to("#/payday", ".pday-paper"); ok(await row(third.id).locator("input").isChecked(), "another bill has its tick back"); await row(third.id).locator("input").uncheck({ force: true }); await row(third.id).locator("a").first().click(); await page.waitForSelector("#view .dhead"); await quiet(); await page.goBack(); await page.waitForSelector(".pday-paper"); await quiet();
  ok(!(await row(third.id).locator("input").isChecked()) && await row(fine.id).locator("input").isChecked(), "taken off, looked at and back: still off, and the other one still on");

  // 6. "No other one is coming", and then one comes after all: a calm sentence with both and who said so, no question, no button, and its tick.
  await to(`#/invoices/${right.id}`, "#two-bills [data-act=no_other]"); await page.click("#two-bills [data-act=no_other]"); await page.waitForSelector("#two-bills [data-act=no_other]", { state: "detached", timeout: 15_000 }); await quiet();
  const late = await upload("NK-99", "77.00", "77.00"); await to(`#/invoices/${late.id}`, "#two-bills"); const told = await words("#two-bills"); ok(told.includes(late.id) && told.includes(old.id) && /Betaal er dan maar één|betaal er dan maar één|pay only one/.test(told) && !/\?|iemand|somebody/.test(told) && await page.locator("#two-bills button").count() === 0, told); await fits("one that came after all"); await shot("5-after-all", "#pay");
  await to("#/payday", ".pday-paper"); ok(await row(late.id).locator("input").isChecked(), "one that came after all keeps its tick");
  await row(late.id).locator("input").uncheck({ force: true });

  // 7. All four on one press; how much and how many are the request's own, and each line where the CFO signs says what it is.
  for (const i of [old, right, third]) await row(i.id).locator("input").check({ force: true }); await page.click(".pday-go"); await page.waitForSelector(".pday-ink"); ok(/1[.,]583[.,]00/.test(await words(".pday-ring")) && (await words(".pday-ring")).includes("4"), `filed: ${await words(".pday-ring")}`); await shot("6-filed");
  await page.click(".pday-sign"); await page.waitForSelector(".bt-line"); await quiet(); await page.waitForTimeout(900); const lines = await all(".bt-line"); ok(lines.length === 4 && lines.filter((l) => /zit ook in deze batch|is in this batch too/.test(l)).length === 4, `where the CFO signs: ${lines.join(" || ")}`);
  ok(lines.filter((l) => /Haal er dan één uit|take one of the two out/.test(l)).length === 2, "two of them ask to take one out"); ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the page to sign: no wider than the screen"); await shot("6-approve"); await shot("6-lines", ".bt-lines");
  ok(!elsewhere.size, `no other address was asked (${[...elsewhere].join(", ")})`); ok(!errors.length, `no error in the page (${errors.join(" | ").slice(0, 300)})`);
} catch (e) { failed++; console.log(`FAIL  ${(e as Error).message.slice(0, 600)}`); if (shots) await page.screenshot({ path: join(shots, "x-failed.png"), fullPage: true }).catch(() => undefined); console.log(errors.join("\n"), said.slice(-800), readFileSync(join(dir, "purser.log"), "utf8").slice(-1500)); }
finally { await browser.close(); child.kill("SIGKILL"); rmSync(dir, { recursive: true, force: true }); }
console.log(failed ? `${failed} FAILED` : "all well"); process.exit(failed ? 1 : 0);
