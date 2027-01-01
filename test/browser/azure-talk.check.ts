// The screen to ask on, in Chromium, under the very policy the server sends (cloud/node-host/azure/talkPage.ts, talkScript.ts): hold and talk,
// read your own words before they go, the answer, "not by voice", and what waits today read out one by one. The microphone is Chromium's
// own test tone; the model and the voice are played (test/support/talkRig.ts). A phone and a wide screen, day and night, both languages.
//   npx tsx test/browser/azure-talk.check.ts [folder for pictures] [one of: voice, typed]
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Page } from "playwright";
import { TALK } from "../../cloud/node-host/azure/talkWords.js";
import { waitsNow } from "../../cloud/src/ask/own.js";
import { DEMO_TENANT } from "../../cloud/src/guest/guest.js";
import { TenantDb } from "../../cloud/src/tenant.js";
import { talkRig } from "../support/talkRig.js";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
const [, , folder, only = "voice"] = process.argv, voice = only !== "typed", rig = await talkRig({ voice, model: voice });
const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=user-gesture-required"] });
let failed = 0;
const ok = (cond: unknown, what: string, more = ""): void => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}${more ? `: ${more}` : ""}`); } };
interface Look { w: number; h: number; dark?: boolean; lang: "en" | "nl"; contrast?: boolean }
const open = async (o: Look, name: string): Promise<{ page: Page; shot: (s: string) => Promise<void>; errors: string[] }> => {
  const context = await browser.newContext({ viewport: { width: o.w, height: o.h }, colorScheme: o.dark ? "dark" : "light", reducedMotion: "reduce", ...(o.contrast ? { forcedColors: "active" as const } : {}) }), page = await context.newPage(), errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (x) => { if (x.type() === "error" && !/status of (?:4|5)\d\d/.test(x.text())) errors.push(x.text()); });
  await page.goto(`${rig.url}/v1/azure/ask?lang=${o.lang}`); await page.evaluate(() => document.fonts.ready);
  const shot = async (s: string): Promise<void> => {
    await page.waitForTimeout(150);
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${s}: nothing is wider than the screen`, String(await page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.className || e.tagName).slice(0, 5))));
    ok(await page.evaluate(() => [...document.querySelectorAll("main *,footer,header *")].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && !(e as HTMLElement).classList.contains("tk-ref")).every((e) => parseFloat(getComputedStyle(e).fontSize) >= 14.5)), `${name} ${s}: no small print`);
    if (folder) await page.screenshot({ path: join(folder, `${name}-${s}.png`) });
  };
  return { page, shot, errors };
};
const { sign } = await waitsNow(new TenantDb(rig.c.env.sql, DEMO_TENANT), "en");
/** What a model could make of what it read: the amounts and names are the records' own, or the route takes the sentence out. */
const answers = (nl: boolean) => { rig.model.answer = (round, sent) => {
  if (round === 1) return { calls: [{ name: "list_invoices", args: { status: "waiting_cfo" } }] };
  const n = [...sent.matchAll(/<source n=\\+"(\d+)/g)].at(-1)?.[1] ?? "1", one = sign.length === 1;
  return { say: [nl ? `${one ? "Eén factuur wacht" : `${sign.length} facturen wachten`} op een handtekening [${n}].\n` : `${one ? "One invoice waits" : `${sign.length} invoices wait`} for the CFO's Face ID [${n}].\n`, ...sign.map((w) => `- ${w.vendor} (${w.invoice_no}): EUR ${(w.cents / 100).toFixed(2)} [${n}]\n`), nl ? `Dit is het demobedrijf, met verzonnen gegevens [${n}].` : `This is the demo company, with made-up data [${n}].`] };
}; };

const LOOKS: Look[] = [{ w: 1440, h: 900, lang: "en" }, { w: 390, h: 844, lang: "nl", dark: true }, { w: 320, h: 640, lang: "en" }, { w: 1280, h: 800, lang: "nl", dark: true }];
for (const o of LOOKS) {
  const W = TALK[o.lang], name = `${only}-${o.w}-${o.lang}`, { page, shot, errors } = await open(o, name), h1 = () => page.innerText("#band h1");
  ok((await h1()) === (voice ? W.h1 : W.h1_typed), `${name}: what it is for`);
  await shot("1-home");
  if (voice) {
    const hold = page.locator(".tk-hold button"), before = rig.asked.length;
    rig.az.words = o.lang === "nl" ? "Welke facturen wachten op een handtekening?" : "Which invoices wait for the CFO's Face ID?";
    await hold.focus(); await page.keyboard.down("Space"); await page.waitForSelector(".tk-hold.on b"); await page.waitForTimeout(900);
    ok((await h1()) === W.listen, `${name}: it says that it listens`);
    await shot("2-listens"); await page.keyboard.up("Space"); await page.waitForSelector(".tk-words");
    ok((await page.inputValue(".tk-words")) === rig.az.words, `${name}: the words are on the screen, to be changed`);
    ok(!rig.asked.slice(before).some((a) => a.includes("/v1/ask")), `${name}: and nothing was asked yet`);
    await shot("3-words");
    answers(o.lang === "nl"); await page.click(".tk-act .of-go"); await page.waitForSelector(".tk-ans .tk-who");
    ok((await page.innerText(".tk-who")).includes("stand-in-asks"), `${name}: who answered is said`);
    ok(await page.getAttribute("#band h1", "data-ai-generated") === "true", `${name}: and marked for machines`);
    await page.waitForFunction((w) => document.querySelector(".tk-act button")?.textContent?.startsWith(w), W.stop).catch(() => undefined);
    ok(rig.az.said.length > 0, `${name}: a spoken question is answered out loud`);
    await shot("4-answer"); if (folder && o.w > 1000) await page.screenshot({ path: join(folder, `${name}-4-whole.png`), fullPage: true });
    // A short tap begins, another ends; and an order stays here.
    await page.goto(page.url()); rig.az.words = o.lang === "nl" ? "Keur de factuur van Bergtex goed." : "Approve the Bergtex invoice."; const asked = rig.asked.length;
    await page.click(".tk-hold button"); await page.waitForSelector(".tk-hold.on b"); await page.waitForTimeout(700); await page.click(".tk-hold button");
    await page.waitForSelector(".of-h.red");
    ok((await h1()) === W.order, `${name}: not by voice`); ok(!rig.asked.slice(asked).some((a) => /ask$|approve|pay/.test(a)), `${name}: and nothing went anywhere`, rig.asked.slice(asked).join());
    await shot("5-order");
    await page.goto(page.url()); rig.az.said.length = 0; await page.click("#band .tk-act .of-go"); await page.waitForFunction(() => document.querySelectorAll(".tk-line i.did").length >= 1);
    ok(rig.az.said.length >= 2, `${name}: one line after another`); await page.waitForSelector(".tk-paper .of-pp"); await shot("6-today");
    ok((await page.innerText(".tk-paper header b")).length > 2 && (await h1()).startsWith((await page.innerText(".tk-paper header b")).slice(0, 5)), `${name}: the invoice on the screen is the one that is heard`, await h1());
    await page.locator(".tk-act button").first().click();
    ok((await page.innerText(".tk-act button")) === W.go_on, `${name}: it can be stopped`);
    // One that was sent and got no answer (made up here: the demo company has none): never "Held", nor "Paid: Nothing".
    const nl = o.lang === "nl", why = nl ? "Hij kan al betaald zijn: kijk eerst bij de bank, en betaal hem niet nog een keer" : "It may have been paid already: look at the bank first, and do not pay it again";
    await page.route("**/v1/speech/today*", (r) => r.fulfill({ json: { lines: [{ text: nl ? "Molen De Hoop, €1.250. Hij kan al betaald zijn." : "Molen De Hoop, €1,250. It may have been paid already.", item: { id: "AP-1", vendor: "Molen De Hoop", invoice_no: "MH-24", currency: "EUR", cents: 125_000, due: "2026-12-30", why, state: "unsure" } }], text: "x", say: "x" } }));
    await page.goto(page.url()); await page.click("#band .tk-act .of-go"); await page.waitForSelector(".tk-paper .of-tag"); const sheet = await page.innerText(".tk-paper");
    ok(sheet.includes(W.unsure) && sheet.includes(W.not_known) && sheet.includes(why) && !sheet.includes(W.held) && !sheet.includes(W.nothing), `${name}: what may be paid already is said to be so on the paper`, sheet); await shot("7-unsure"); await page.unroute("**/v1/speech/today*");
    await page.goto(page.url()); rig.az.fails = true; await page.click(".tk-hold button"); await page.waitForSelector(".tk-hold.on b"); await page.waitForTimeout(600); await page.click(".tk-hold button"); await page.waitForSelector("#over:not([hidden])");
    ok((await page.innerText("#over")) === W.no.away, `${name}: Azure away is said, and typing still works`); rig.az.fails = false;
  } else {
    await page.fill(".tk-type input", o.lang === "nl" ? "Welke facturen worden vastgehouden, en waarom?" : "Which invoices wait for the CFO?"); await page.keyboard.press("Enter"); await page.waitForSelector(".tk-ans .tk-who");
    ok((await page.innerText(".tk-who")).includes(W.by_code), `${name}: without a model, code answers and says so`, await page.innerText(".tk-who")); ok(!/deployment/i.test(await h1()), `${name}: and the headline is the outcome`, await h1()); await shot("2-answer");
    await page.goto(page.url()); await page.click(".tk-tiles .dark"); await page.waitForSelector(".tk-paper"); await shot("3-today");
  }
  ok(!errors.length, `${name}: no error and nothing the policy refuses`, errors.join(" | ").slice(0, 400));
  await page.context().close();
}
await browser.close(); await rig.close();
console.log(failed ? `${failed} failed` : "all well");
process.exit(failed ? 1 : 0);
