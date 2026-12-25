// The site and the hands-on demo for everyone, in Chromium (24 Dec 2026): the pilot form with the keyboard alone (the focus
// stays in the dialog, what is wrong is named at its field and not by colour), the language of each part of the Dutch page,
// 320 px and the text spacing of 1.4.12 on the main pages, and the payment signed on /try: what a screen reader says at
// its button. Beside test/browser/everyone.check.ts (Purser Cloud and the approval screen).
//   npx tsx test/browser/everyone-site.check.ts
import type { Page } from "playwright";
import { startJudge } from "../../src/cli/judge.js";
import { startLocalRelay } from "../../src/relay/local.js";
import { launchBrowser } from "./support/browser.js";
import { englishIn } from "./dutchWords.js";
import { spoken } from "./support/spoken.js";

let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const relay = await startLocalRelay({ port: 0, token: "walk" }), browser = await launchBrowser("chromium");
const fresh = async (width = 1280, height = 800) => (await browser.newContext({ bypassCSP: true, reducedMotion: "reduce", viewport: { width, height } })).newPage();
const SPACING = `(() => { const s = new CSSStyleSheet(); s.replaceSync("*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}"); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; })()`;
const over = (p: Page) => p.evaluate("document.documentElement.scrollWidth - innerWidth") as Promise<number>;

async function pilot() {
  const p = await fresh(); await p.goto(`${relay.url}/pilot`); await p.waitForSelector("#pilot:popover-open");
  const out = new Set<string>(); for (let i = 0; i < 40; i++) { await p.keyboard.press("Tab"); const x = await p.evaluate(`(() => { const e = document.activeElement; return !e || e === document.body || e.closest("#pilot") ? "" : e.textContent.trim().slice(0, 40); })()`) as string; if (x) out.add(x); }
  ok(!out.size, `pilot form: the focus stays in the open dialog${out.size ? ` (${[...out].slice(0, 4).join(", ")})` : ""}`);
  await p.locator("#pilot-form button[type=submit]").click(); await p.waitForTimeout(400);
  const said = (await p.textContent("#pilot-status")) ?? "";
  ok(/Name/.test(said) && /Work e-mail/.test(said) && !/red/.test(said), `pilot form: what is missing is named, not only coloured ("${said}")`);
  const tied = () => p.evaluate(`["name", "email"].map((n) => { const f = document.querySelector("#pilot-form [name=" + n + "]"); return (f.getAttribute("aria-invalid") || "") + ":" + (f.getAttribute("aria-describedby") || ""); })`) as Promise<string[]>;
  ok((await tied()).every((x) => x === "true:pilot-status"), `pilot form: and tied to its fields (${(await tied()).join(", ")})`);
  await p.fill("#pilot-form [name=name]", "Ada Jansen"); ok((await tied())[0] === ":", "pilot form: the mark goes once the field is right");
  const tiny = await p.evaluate(`[...document.querySelectorAll("#pilot *")].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) && e.checkVisibility() && parseFloat(getComputedStyle(e).fontSize) < 13).map((e) => e.textContent.trim().slice(0, 20) + " " + getComputedStyle(e).fontSize)`) as string[];
  ok(!tiny.length, `pilot form: no text under 13 px${tiny.length ? ` (${tiny.join(", ")})` : ""}`);
  await p.keyboard.press("Escape"); await p.waitForTimeout(200); ok(await p.evaluate(`!document.querySelector("#pilot").matches(":popover-open") && !document.querySelector("[inert]")`), "pilot form: Escape closes it and the page is back");
  const s = await fresh(320, 640); await s.goto(`${relay.url}/pilot`); await s.waitForSelector("#pilot:popover-open"); ok(await over(s) <= 0 && await s.evaluate(`document.querySelector("#pilot").scrollWidth <= innerWidth`), "pilot form at 320 px: no sideways scroll");
}

async function pages() {
  const p = await fresh();
  for (const path of ["/", "/business", "/answers", "/nl"]) {
    await p.setViewportSize({ width: 320, height: 640 }); await p.goto(relay.url + path); await p.waitForSelector("h1");
    ok(await over(p) <= 0, `${path} at 320 px: no sideways scroll (${await over(p)} px)`);
    await p.evaluate(SPACING); await p.waitForTimeout(150); ok(await over(p) <= 0, `${path} at 320 px with the spacing of 1.4.12: no sideways scroll (${await over(p)} px)`);
  }
  const TEXT = `(() => { const o = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const e = n.parentElement; if (e && !e.closest("script,style,template,code,pre,kbd,[lang=en]") && n.data.trim()) o.push(n.data.replace(/\\s+/g, " ").trim()); } return o; })()`;
  // "Founder's Award" and the others are the prizes' own names; "Agent card" and "MCP card" those of two standards' files.
  const left = englishIn(await p.evaluate(TEXT) as string[]).filter((x) => !/^(Founder's Award|(Agent|MCP) card$)/.test(x));
  ok(!left.length, `/nl: every English part is marked as English${left.length ? ` (${left.slice(0, 6).join(" | ")})` : ""}`);
}

async function tryIt() {
  const judge = await startJudge(0), p = await fresh();
  const cdp = await p.context().newCDPSession(p); await cdp.send("WebAuthn.enable"); await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  const press = async (name: RegExp) => { const b = p.getByRole("button", { name }).first(); await b.waitFor({ timeout: 40_000 }); await b.focus(); await p.keyboard.press("Enter"); };
  await p.goto(`${judge.url}/try/full`); await press(/^Pay this invoice/); await press(/^Make a test passkey/);
  const b = p.getByRole("button", { name: /^Sign €1,850\.00/ }).first(); await b.waitFor({ timeout: 40_000 }); await b.evaluate((e) => { e.id ||= "the-button"; }); await p.waitForFunction(`/On file/.test(document.querySelector("#sl-says")?.textContent ?? "")`, null, { timeout: 10_000 });
  const said = (await spoken(p, `#${await b.getAttribute("id")}`))[0] ?? "";
  ok(/1,850 euros/.test(said) && /Bergtex Textil GmbH/.test(said) && /D E 8 9, 3 7 0 4/.test(said) && /test money/.test(said), `/try: payee, whole account, amount and test money are said at the button (${said})`);
  await b.focus(); await p.keyboard.press("Enter"); await p.waitForTimeout(3000);
  ok(await p.evaluate(`!!document.activeElement && document.activeElement !== document.body`), "/try: the focus is not lost after signing");
}
const part = (name: string, run: () => Promise<void>) => run().catch((e: unknown) => ok(false, `${name} stopped: ${String(e).split("\n")[0]}`));
await Promise.all([part("pilot", pilot), part("pages", pages), part("try", tryIt)]);
await browser.close();
console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
