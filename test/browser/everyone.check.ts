// Purser for everyone, in Chromium through its accessibility tree (24 Dec 2026): one payment signed with the keyboard
// alone, in the console and on the approval screen, in English and Dutch, and what a screen reader has to say for it.
// It checks: payee, account, amount, date and "test money" are said before the button and again at it; what a press led
// to is said once and nothing else is; the focus is never lost, and never wholly behind a bar (WCAG 2.2 SC 2.4.11); a page
// that opens starts at its title, with a way past the menu (2.4.1); no page scrolls sideways at 320 px (1.4.10) nor loses
// text at the spacing of 1.4.12; targets are at least 24 px or apart (2.5.8); forced colours keep the button and its
// focus; "Easy reading" is kept for each person apart; "Read it to me" uses a voice of the device and no other; an
// invoice's checks print alone.
//   npx tsx test/browser/everyone.check.ts [screenshot dir] [--words: print what is said]
import { mkdirSync } from "node:fs";
import type { Page } from "playwright";
import { launchBrowser } from "./support/browser.js";
import { everyoneCloud } from "./support/everyoneCloud.js";
import { listen, spoken } from "./support/spoken.js";

const words = process.argv.includes("--words");
const shots = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const tell = (h: string, lines: string[]) => { if (words) console.log(`\n--- ${h}\n${lines.map((l) => `    ${l}`).join("\n")}\n`); };

const w = await everyoneCloud();
const browser = await launchBrowser("chromium");
const O = w.origin;
const active = (p: Page) => p.evaluate(`(() => { const e = document.activeElement; return !e || e === document.body ? "" : e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + " " + (e.textContent || e.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim().slice(0, 60); })()`) as Promise<string>;
/** The description a control is said with (aria-describedby), from the accessibility tree: the last line of its own subtree. */
const at = async (p: Page, sel: string) => (await spoken(p, sel))[0] ?? "";
const open = async (p: Page, hash: string, ready = "#view h1") => { await p.goto(`${O}/${hash}`); await p.reload(); await p.waitForSelector(ready, { timeout: 8000 }); await p.waitForTimeout(500); };
/** Tab until `sel` has the focus; how many presses it took, or -1. */
const tabTo = async (p: Page, sel: string, max = 90) => { for (let i = 1; i <= max; i++) { await p.keyboard.press("Tab"); if (await p.evaluate(`!!document.activeElement && document.activeElement.matches(${JSON.stringify(sel)})`)) return i; } return -1; };

const WORDS = {
  en: { ends: /The account ends in( [0-9A-Z]){4}\./, test: "This is test money. No real money moves.", pay: /You pay [\d,]+ euros?( and \d+ cents?)?\./, until: /You can sign until \d\d:\d\d on \d+ \w+ \d{4}/, signed: /You signed this payment/, cancel: /^Not signed/, paid: /Paid on/ },
  nl: { ends: /De rekening eindigt op( [0-9A-Z]){4}\./, test: "Dit is testgeld. Er gaat geen echt geld weg.", pay: /Je betaalt \d+ euro( en \d+ cent)?\./, until: /Je kunt tekenen tot \d\d:\d\d op \d+ \w+ \d{4}/, signed: /Je hebt deze betaling getekend|Je tekende deze betaling/, cancel: /^Niet getekend/, paid: /Betaald op/ },
} as const;

async function sign(lang: "en" | "nl", console_: boolean, n: number) {
  const it = w.waiting[n]!, name = `${lang} ${console_ ? "console" : "approval screen"}`, W = WORDS[lang];
  const { p, close, errors } = await w.open(browser, { lang });
  const ears = await listen(p);
  // The first prompt is refused, as when a face is not recognised or a hand slips; the second goes through.
  await p.addInitScript(() => { const real = navigator.credentials.get.bind(navigator.credentials); let first = true; navigator.credentials.get = async (o) => { if (first) { first = false; await new Promise((r) => setTimeout(r, 300)); throw new DOMException("cancelled", "NotAllowedError"); } return real(o); }; });
  const button = console_ ? "#pay .acts .btn.sign" : "#av-approve";
  if (console_) await open(p, `#/invoices/${it.id}`, button); else { await p.goto(`${O}/approve/${it.proposal!.id}`); await p.waitForSelector(button); await p.waitForTimeout(400); }
  const onLoad = await ears.heard();
  tell(`${name}: said by itself while the page opens`, onLoad);
  ok(onLoad.join(" ").length < 200, `${name}: opening the page does not read the whole page out by itself (${onLoad.join(" ").length} characters)`);
  const all = await spoken(p); const plain = console_ ? all : await spoken(p, "#av .head"); tell(`${name}: the page, in order`, all);
  const upTo = all.slice(0, all.findIndex((l) => l === all.find((x) => /, button/.test(x) && x.includes(W.test)))).join(" ");
  const b = await at(p, button); tell(`${name}: at the button`, [b]);
  for (const [what, re] of [["the amount", W.pay], ["the payee", /Bergtex Textil GmbH|Stockline Data GmbH/], ["the account", W.ends], ["until when", W.until], ["test money", W.test]] as const) {
    const has = (s: string) => (typeof re === "string" ? s.includes(re) : re.test(s));
    ok(has(upTo), `${name}: ${what} is said before the button`);
    ok(has(b), `${name}: ${what} is said at the button`);
  }
  ok(!/•|…\d/.test(plain.join(" ")), `${name}: no account is read as dots${console_ ? "" : " (the exact signed fields under it stay as signed)"}`);
  const tabs = await tabTo(p, button);
  ok(tabs > 0, `${name}: the button is reached with Tab (${tabs} presses)`);
  await ears.heard();
  await p.keyboard.press("Enter"); await p.waitForTimeout(1200);
  const cancelled = await ears.heard(); tell(`${name}: said after a prompt that was cancelled`, cancelled);
  ok(cancelled.filter((x) => W.cancel.test(x)).length === 1 && cancelled.length === 1, `${name}: a cancelled prompt is said once, and nothing else (${cancelled.length} announcements)`);
  ok(await p.evaluate(`document.activeElement === document.querySelector(${JSON.stringify(button)})`), `${name}: after it the focus is on the button again (${(await active(p)) || "nowhere"})`);
  await p.keyboard.press("Enter");
  // Until the end is said (at most 15 s: the machine may be busy), then a second more for what should not follow.
  const done: string[] = []; for (let i = 0; i < 15; i++) { await p.waitForTimeout(1000); done.push(...await ears.heard()); if (i > 1 && done.some((x) => (console_ ? W.paid : W.signed).test(x))) break; }
  await p.waitForTimeout(1000); done.push(...await ears.heard()); tell(`${name}: said after signing`, done);
  ok(done.filter((x) => W.signed.test(x)).length === 1, `${name}: "signed" is said once (${done.length} announcements)`);
  if (console_) ok(done.filter((x) => W.paid.test(x)).length === 1, `${name}: "paid" is said once${done.some((x) => W.paid.test(x)) ? "" : ` (${done.join(" / ")})`}`);
  ok(done.length <= 2 && done.join(" ").length < 300, `${name}: and nothing else is (${done.join(" ").length} characters)`);
  ok(await active(p), `${name}: the focus is not lost after signing (${(await active(p)) || "nowhere"})`);
  ok(!errors.length, `${name}: no console or CSP error${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  await close();
}

/** Tab through a page; the names of what got the focus while nothing of it could be seen. */
async function hiddenFocus(p: Page): Promise<string[]> {
  await p.evaluate("scrollTo(0,0);document.activeElement&&document.activeElement.blur()");
  const bad: string[] = [], seen = new Set<string>();
  for (let i = 0; i < 120; i++) {
    await p.keyboard.press("Tab");
    const f = await p.evaluate(`(() => { const e = document.activeElement; if (!e || e === document.body) return null; const r = e.getBoundingClientRect(); const k = e.__n = e.__n || String(Math.random());
      const on = [[.5,.5],[.05,.1],[.95,.1],[.05,.9],[.95,.9],[.5,.1],[.5,.9]].map(([x,y]) => [r.x + r.width * x, r.y + r.height * y]).filter(([x,y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight).some(([x,y]) => { const t = document.elementFromPoint(x, y); return t && (e === t || e.contains(t) || t.contains(e) || (e.labels && [...e.labels].some((l) => l.contains(t)))); });
      return { k, on, name: e.tagName.toLowerCase() + " '" + (e.getAttribute("aria-label") || e.textContent || e.id || "").replace(/\\s+/g, " ").trim().slice(0, 40) + "'" }; })()`) as { k: string; on: boolean; name: string } | null;
    if (!f || seen.has(f.k)) break;
    seen.add(f.k); if (!f.on) bad.push(f.name);
  }
  return bad;
}
const SPACING = `(() => { const s = new CSSStyleSheet(); s.replaceSync("*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}"); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; })()`;
/** Text that is cut off: wider or taller than a box that hides the rest. */
const CUT = `[...document.querySelectorAll("body *")].filter((e) => { if (e.closest(".vh,.sr,svg,[aria-hidden=true],[hidden]") || !e.getClientRects().length || ![...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) return false; const s = getComputedStyle(e); return ["hidden","clip"].includes(s.overflowX) && e.scrollWidth - e.clientWidth > 2 && e.clientWidth > 4; }).map((e) => (e.className || e.tagName) + " '" + e.textContent.trim().slice(0, 30) + "'")`;
const SMALL = `(() => { const T = [...document.querySelectorAll("a[href],button,input,select,textarea,summary")].filter((e) => e.checkVisibility({ visibilityProperty: true }) && !e.closest(".vh,.sr,.skip,[aria-hidden=true]")), R = T.map((e) => e.getBoundingClientRect()), lab = (e) => e.labels && [...e.labels].some((l) => l.getBoundingClientRect().height >= 24);
  return T.filter((e, i) => { const r = R[i]; if (!r.width || r.width >= 24 && r.height >= 24 || lab(e)) return false; if (e.tagName === "A" && getComputedStyle(e).display === "inline" && [...e.parentElement.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) return false; const x = r.x + r.width / 2, y = r.y + r.height / 2;
    return T.some((o, j) => { if (o === e || o.contains(e) || e.contains(o) || !R[j].width) return false; const q = R[j]; return Math.hypot(Math.max(q.x - x, 0, x - q.right), Math.max(q.y - y, 0, y - q.bottom)) < 12; }); }).map((e) => (e.textContent || e.id).trim().slice(0, 40)); })()`;

async function pages() {
  const { p, close } = await w.open(browser);
  const list = [["Welcome", "#/welcome"], ["Home", "#/overview"], ["Invoices", "#/invoices"], ["an invoice", `#/invoices/${w.waiting[3]!.id}`], ["Suppliers", "#/suppliers"], ["Security", "#/security"], ["Settings", "#/settings"]] as const;
  for (const [name, hash] of list) {
    await p.setViewportSize({ width: 320, height: 568 }); await open(p, hash);
    const over = await p.evaluate("document.documentElement.scrollWidth - innerWidth") as number;
    ok(over <= 0, `${name} at 320 px (1280 at 400%): no sideways scroll (${over} px)`);
    const hid = await hiddenFocus(p); ok(!hid.length, `${name} at 320 px: the focus is never behind a bar${hid.length ? `: ${hid.join(", ")}` : ""}`);
    const bare = await p.evaluate(`[...document.querySelectorAll("th")].filter((h) => h.checkVisibility() && !h.textContent.trim()).length`) as number; ok(!bare, `${name}: every table column has a name (${bare} without)`);
    const small = await p.evaluate(SMALL) as string[]; ok(!small.length, `${name} at 320 px: targets of 24 px, or apart${small.length ? `: ${small.join(", ")}` : ""}`);
    await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForTimeout(150);
    const was = await p.evaluate(CUT) as string[]; await p.evaluate(SPACING); await p.waitForTimeout(150);
    const cut = (await p.evaluate(CUT) as string[]).filter((x) => !was.includes(x)); ok(!cut.length, `${name}: no text is cut at the spacing of 1.4.12${cut.length ? `: ${cut.slice(0, 5).join(", ")}` : ""}`);
  }
  // From the keyboard: the first stop goes past the menu, and a page that opens starts at its title.
  await p.setViewportSize({ width: 1440, height: 900 }); await open(p, "#/overview");
  await p.keyboard.press("Tab"); const first = await active(p);
  await p.keyboard.press("Enter"); await p.waitForTimeout(100);
  ok(/Skip/.test(first) && await p.evaluate(`!!document.activeElement.closest("#view")`) && (await p.evaluate("location.hash")) === "#/overview", `the first Tab stop goes past the menu to the page (${first} > ${await active(p)})`);
  const ears = await listen(p);
  await p.focus('#tabs a[data-tab="suppliers"]'); await ears.heard(); await p.keyboard.press("Enter"); await p.waitForTimeout(1200);
  ok(await p.evaluate(`document.activeElement === document.querySelector("#view h1")`), `a page that opens starts at its title (${(await active(p)) || "nowhere"})`);
  const said = await ears.heard(); ok(said.join(" ").length < 120, `and is not read out whole by itself (${said.join(" ").length} characters)`);
  await close();
}

async function settings() {
  const { p, close } = await w.open(browser, { viewport: { width: 390, height: 844 } });
  const hash = `#/invoices/${w.waiting[3]!.id}`; await open(p, hash, "#pay .ev-read");
  const easy = p.locator(".ev-easy");
  ok((await easy.getAttribute("aria-pressed")) === "false" && !(await p.isVisible("#sign-say ol")), "Easy reading is off until it is chosen");
  const size = () => p.evaluate(`document.querySelector("#pay dl.facts dd").getBoundingClientRect().height`) as Promise<number>;
  const was = await size(); await easy.click(); await p.waitForTimeout(200);
  ok((await easy.getAttribute("aria-pressed")) === "true" && await size() > was * 1.1 && await p.isVisible("#sign-say ol"), `Easy reading: larger text (${was} to ${await size()} px) and the short sentences in sight`);
  ok(await p.evaluate(`matchMedia("(prefers-reduced-motion: reduce)").matches && getComputedStyle(document.querySelector("#pay .btn")).transitionDuration.split(",").every((x) => parseFloat(x) === 0)`), "Easy reading: nothing moves");
  for (const width of [1440, 390, 320]) { await p.setViewportSize({ width, height: 844 }); await p.waitForTimeout(150); const over = await p.evaluate("document.documentElement.scrollWidth - innerWidth") as number; ok(over <= 0, `Easy reading at ${width} px: no sideways scroll (${over} px)`); if (shots) { await p.locator("#pay").scrollIntoViewIfNeeded(); await p.screenshot({ path: `${shots}/easy-${width}.png` }); } }
  await open(p, "#/settings"); ok(await p.evaluate(`document.documentElement.dataset.easy === "on" && document.querySelector("#set-easy").checked`), "Easy reading is kept, and Settings has its switch");
  await p.goto(`${O}/approve/${w.waiting[3]!.proposal!.id}`); await p.waitForSelector("#av-approve");
  ok(await p.evaluate(`document.documentElement.dataset.easy === "on"`), "Easy reading holds on the approval screen too");
  await p.evaluate(`(() => { const o = JSON.parse(localStorage.getItem("purser.easy")); localStorage.setItem("purser.easy", JSON.stringify({ last: true, someone_else: true })); return o; })()`);
  await open(p, hash, "#pay .ev-read"); ok(await p.evaluate(`document.documentElement.dataset.easy !== "on"`), "another person's choice in this browser is not this person's");
  await close();
}

async function voice() {
  const { p, close } = await w.open(browser);
  // As a string: the runner's transform would put helpers in a class the page does not have.
  await p.addInitScript(`{ const said = window.__said = []; window.__voices = [];
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: function (t) { this.text = t; } });
    Object.defineProperty(window, "speechSynthesis", { value: { getVoices: () => window.__voices, addEventListener() {}, cancel() { said.push({ text: "(stopped)" }); }, speak(u) { said.push({ text: u.text, voice: u.voice && u.voice.name, lang: u.lang }); setTimeout(() => u.onend && u.onend(), 30); } } }); }`);
  for (const [where, url] of [["console", `#/invoices/${w.waiting[3]!.id}`], ["approval screen", `approve/${w.waiting[3]!.proposal!.id}`]] as const) {
    await p.goto(`${O}/${url}`); if (url.startsWith("#")) await p.reload(); await p.waitForSelector(".ev-read"); await p.waitForTimeout(300);
    await p.evaluate(`window.__voices = [{ name: "far", lang: "en-GB", localService: false, default: true }]`);
    await p.click(".ev-read"); await p.waitForTimeout(200);
    ok((await p.evaluate(`window.__said.filter((x) => x.text !== "(stopped)").length`)) === 0 && /no English voice of its own/.test((await p.textContent(".ev-why"))!), `${where}: with only a voice on the internet nothing is spoken, and it says why`);
    await p.evaluate(`window.__voices.push({ name: "near", lang: "en-US", localService: true }); window.__said.length = 0`);
    await p.click(".ev-read"); await p.waitForTimeout(900);
    const got = await p.evaluate(`window.__said.filter((x) => x.text !== "(stopped)")`) as { text: string; voice: string }[];
    ok(got.length >= 5 && got.every((x) => x.voice === "near") && WORDS.en.pay.test(got[0]!.text) && got.some((x) => WORDS.en.ends.test(x.text)) && got.at(-1)!.text === WORDS.en.test, `${where}: "Read it to me" speaks the payment with the device's own voice (${got.map((x) => x.text).join(" ")})`);
  }
  await close();
}

/** The whole account number on file: beside the signed last four, and only when it is the same account. */
async function onFile() {
  const it = w.waiting[3]!, places = [["console", `#/invoices/${it.id}`, "#pay .acts .btn.sign", "#pay dl.facts dd:nth-of-type(2)"], ["approval screen", `approve/${it.proposal!.id}`, "#av-approve", "#av .pay"]] as const;
  const cases = [["the account on file", "", /^On file: (DE[\dA-Z ]{20,})$/], ["another account on file", `[{ state: "match", account: "NL91ABNA0417164300" }]`, /./], ["an account that differs", `[{ state: "differs" }]`, /./], ["no whole number", `[{ state: "none" }]`, /^The full number is not on file\.$/], ["no supplier in it", "[]", /^$/], ["no answer", "undefined", /^The number on file could not be read\.$/]] as const;
  for (const [what, answer, want] of cases) {
    const { p, close, errors } = await w.open(browser);
    if (answer) await p.addInitScript(`{ const real = window.fetch; window.fetch = async (u, o) => { const r = await real(u, o); if (!/\\/terms$/.test(String(u && u.url || u))) return r; const j = await r.json(); j.payee_on_file = ${answer}; return new Response(JSON.stringify(j), { status: r.status, headers: r.headers }); }; }`);
    for (const [where, url, button, beside] of places) {
      await p.goto(`${O}/${url}`); if (url.startsWith("#")) await p.reload(); const off = /another account|differs/.test(what); await p.waitForSelector(off ? `${beside} .ev-file a` : button); await p.waitForTimeout(500);
      if (off) {
        const says = (await p.locator(`${beside} .ev-file`).innerText()).trim(), href = await p.getAttribute(`${beside} .ev-file a`, "href");
        ok(await p.locator(button).count() === 0 && await p.locator(".signbar").count() === 0 && says.startsWith(`Another account is on file for `) && says.includes("call the supplier on a number you already have") && /#\/suppliers\/.+/.test(href!), `${where}, ${what}: no button to sign it, and beside the payee what to do (${says})`);
        ok(await p.evaluate("document.documentElement.scrollWidth - innerWidth") as number <= 0, `${where}, ${what}: no sideways scroll`);
        continue;
      }
      const line = ((await p.locator(`${beside} .ev-file > [aria-hidden]`).allTextContents())[0] ?? "").trim(), b = await at(p, button), ends = /ends in (([0-9A-Z] ){3}[0-9A-Z])\./.exec(b)?.[1]?.replace(/ /g, "") ?? "?";
      ok(want.test(line), `${where}, ${what}: said beside the payee (${line || "nothing"})`);
      const signs = /On file for this supplier: ([^.]+)\./.exec(b)?.[1]?.replace(/[ ,]/g, "");
      if (!answer) ok(signs === want.exec(line)?.[1]?.replace(/ /g, "") && signs!.endsWith(ends), `${where}: the whole number is said at the button, after the signed last four (${ends})`);
      else ok(!signs && !/4 3 0 0|4300/.test(b + line) && ends !== "?", `${where}, ${what}: only the signed last four are said (${ends})`);
      ok(await p.isEnabled(button), `${where}, ${what}: what may be signed is the server's to decide, as before`);
    }
    ok(!errors.length, `${what}: no console or CSP error${errors.length ? `: ${errors.join(" | ")}` : ""}`);
    await close();
  }
}

/** The account on file and the button: held while it is read, and read again at the press; another answer asks for a new press. */
async function onFilePress() {
  const it = w.waiting[3]!, places = [["console", `#/invoices/${it.id}`, "#pay .acts .btn.sign", "#pay"], ["approval screen", `approve/${it.proposal!.id}`, "#av-approve", "#av"]] as const;
  const SAME = `[{ state: "match", account: "DE89370400440532013000" }]`;
  // window.__file: what each read of the terms answers, in turn (the last one stays); "fail" and "hang" for a read that does.
  const hook = (answers: string[]) => `{ window.__file = [${answers.join(",")}]; window.__asked = 0; const real = window.fetch; window.fetch = async (u, o) => {
    if (!/\\/terms$/.test(String(u && u.url || u))) return real(u, o); const a = window.__file.length > 1 ? window.__file.shift() : window.__file[0];
    if (a === "hang") return new Promise(() => {}); if (a === "slow") await new Promise((r) => { window.__go = r; }); const r = await real(u, o), j = await r.json(); if (a === "fail") delete j.payee_on_file; else if (a !== "slow") j.payee_on_file = a;
    return new Response(JSON.stringify(j), { status: r.status, headers: r.headers }); }; navigator.credentials.get = async () => { window.__asked++; throw new DOMException("no", "NotAllowedError"); }; }`;
  for (const width of [1440, 390]) for (const [where, url, button, card] of places) {
    const tag = `${where} at ${width} px`;
    const go = async (answers: string[]) => { const o = await w.open(browser, { viewport: { width, height: 900 } }); await o.p.addInitScript(hook(answers)); await o.p.goto(`${O}/${url}`); return o; };
    const asked = (p: Page) => p.evaluate("window.__asked") as Promise<number>, text = async (p: Page) => (await p.locator(card).innerText()).replace(/\s+/g, " ");
    const press = async (p: Page) => { await p.click(button); await p.waitForTimeout(700); };
    for (const [what, first, then, word] of [["no number any more", SAME, `[{ state: "none" }]`, "The full number is not on file."], ["a read that fails", SAME, `"fail"`, "The number on file could not be read."]] as const) {
      const { p, close } = await go([first, then]); await p.waitForSelector(`${button}:enabled`); await press(p);
      ok(await asked(p) === 0 && /This press signed nothing/.test(await text(p)) && (await text(p)).includes(word), `${tag}, ${what} at the press: no passkey is asked, and the page shows it as it is now`);
      await p.waitForSelector(`${button}:enabled`); await press(p); ok(await asked(p) === 1, `${tag}, ${what}: a new press asks for the passkey`);
      await close();
    }
    const d = await go([SAME, `[{ state: "differs" }]`, SAME]); await d.p.waitForSelector(`${button}:enabled`); await press(d.p);
    ok(await asked(d.p) === 0 && /This press signed nothing\. Another account is on file for /.test(await text(d.p)) && await d.p.locator(button).count() === 0 && await d.p.locator(".signbar").count() === 0, `${tag}, another account at the press: no passkey is asked and the button is gone`);
    ok(await d.p.evaluate(`document.activeElement === document.querySelector("${card} .ev-file a")`) as boolean && await d.p.evaluate("document.documentElement.scrollWidth - innerWidth") as number <= 0, `${tag}, another account at the press: the focus goes to that supplier's link, and no sideways scroll`);
    if (shots) await d.p.locator(card).screenshot({ path: `${shots}/one-off-${where.split(" ")[0]}-${width}.png` });
    await d.close();
    const { p, close } = await go([SAME]); await p.waitForSelector(`${button}:enabled`); await press(p); ok(await asked(p) === 1, `${tag}: the same answer at the press asks for the passkey at once`); await close();
    if (where !== "console") continue;
    const s = await go([`"slow"`]); await s.p.waitForSelector(button); await s.p.waitForTimeout(300);
    ok(await s.p.isDisabled(button) && /Checking the account on file/.test(await text(s.p)), `${tag}: while the account on file is read the button waits, and it says so`);
    await s.p.evaluate("window.__go()"); await s.p.waitForSelector(`${button}:enabled`, { timeout: 3000 }); ok(/On file: DE89/.test(await text(s.p)), `${tag}: with the answer in, it can be pressed`); await s.close();
    const h = await go([`"hang"`]); await h.p.waitForSelector(button); await h.p.waitForSelector(`${button}:enabled`, { timeout: 12_000 }).catch(() => {});
    ok(await h.p.isEnabled(button) && /The number on file could not be read/.test(await text(h.p)), `${tag}: no answer for long: it says so, and the person decides`); await h.close();
  }
}

/** A batch of the invoices a person ticked: each payment with the account on file, and the press reads it again. */
async function batch() {
  for (const width of [1440, 390]) {
    const { p, close, errors } = await w.open(browser, { viewport: { width, height: 900 } });
    await p.addInitScript(`{ window.__n = 0; window.__asked = 0; const real = window.fetch; window.fetch = async (u, o) => { const r = await real(u, o); if (!/\\/terms$/.test(String(u && u.url || u)) || (!location.pathname.startsWith("/approve") && ++window.__n < 2)) return r; const j = await r.json(); window.__pid = j.proposal_id; j.payee_on_file = j.terms.lines.map(() => ({ state: "differs" })); return new Response(JSON.stringify(j), { status: r.status, headers: r.headers }); }; navigator.credentials.get = async () => { window.__asked++; throw new DOMException("no", "NotAllowedError"); }; }`);
    await open(p, "#/invoices", ".selrow:not(.th) .selcb input"); await p.locator(".selrow:not(.th) .selcb input")[width === 1440 ? "first" : "last"]().check(); await p.click(".selbar .btn.primary");
    const sign = p.locator(".selpanel .acts .btn.primary"); await sign.waitFor(); await p.waitForSelector(".selpanel .acts .btn.primary:enabled");
    const text = async () => (await p.locator(".selpanel").innerText()).replace(/\s+/g, " "), said = await p.locator(".selpanel .ev-say > .vh").last().textContent() ?? "";
    ok(/On file: [A-Z0-9 ]{9,}/.test(await text()) && /On file for this supplier: \w \w \w \w,/.test(said), `a batch at ${width} px: the whole account on file is shown and said at its payment`);
    ok(await p.evaluate("document.documentElement.scrollWidth - innerWidth") as number <= 0, `a batch at ${width} px: no sideways scroll`);
    if (shots) await p.locator(".selpanel").screenshot({ path: `${shots}/batch-${width}.png` });
    // The device's prompt is refused twice: one message, not two.
    if (width === 1440) { await p.evaluate("window.__n = -9"); for (let i = 0; i < 2; i++) { await sign.click(); await p.waitForTimeout(700); } const left = await p.locator(".selpanel > [data-press]").allInnerTexts(), asks = await p.evaluate("window.__asked"); ok(left.length === 1 && asks === 2, `a batch: the message of an earlier press goes at the next one (${asks} presses, left: ${left.join(" | ")})`); await p.evaluate("window.__asked = 0; window.__n = 9"); }
    await sign.click(); await p.waitForTimeout(900);
    const line = p.locator(".selpanel .bt-line .ev-file"), link = line.locator("a"), pid = await p.evaluate("window.__pid") as string;
    ok(await p.evaluate("window.__asked") === 0 && /This press signed nothing\. Another account is on file for /.test(await text()) && await sign.count() === 0, `a batch at ${width} px: another account at the press, no passkey is asked and there is no button to sign it with`);
    ok(/^Another account is on file for .+\. Do not sign this batch\. It stops at \d\d:\d\d(, [^.]+)?\. After that you can file the others again\./.test((await line.innerText()).trim()) && /#\/suppliers\/.+/.test((await link.getAttribute("href"))!), `a batch at ${width} px: said under the payee's name, with a link to that supplier (${(await line.innerText()).trim()})`);
    ok(await p.evaluate(`document.activeElement === document.querySelector(".selpanel .ev-file a")`) as boolean, `a batch at ${width} px: the focus goes to that link`);
    if (shots) await p.locator(".selpanel").screenshot({ path: `${shots}/batch-off-${width}.png` });
    await p.goto(`${O}/approve/${pid}`); await p.waitForSelector("#av .ev-file a");
    ok(await p.locator("#av-approve").count() === 0 && /Do not sign this batch/.test(await p.locator("#av").innerText()), `a batch at ${width} px: the approval page has no button for it either`);
    ok(!errors.length, `a batch at ${width} px: no console or CSP error${errors.length ? `: ${errors.join(" | ")}` : ""}`);
    await close();
  }
}

/** The time of a waiting request has passed on this page's clock: the list and the invoice's page each ask the engine once to look again; before it, never. */
async function ranOut() {
  for (const [what, ahead, want] of [["before its time", 0, 0], ["past its time", 20, 1]] as const) for (const [where, url, there] of [["the list", "#/invoices", ".selrow:not(.th)"], ["an invoice", `#/invoices/${w.waiting[3]!.id}`, "#pay"]] as const) {
    const { p, close, errors } = await w.open(browser); let asked = 0; p.on("request", (r) => { if (r.method() === "POST" && r.url().endsWith("/v1/engine/sync")) asked++; });
    // Only what the engine says of the time is moved: the session keeps its own.
    if (ahead) await p.addInitScript(`{ const real = window.fetch; window.fetch = async (u, o) => { const r = await real(u, o); if (!/\\/v1\\/engine\\/invoices$/.test(String(u && u.url || u))) return r; const t = (await r.text()).replace(/"expires_at":"[^"]+"/g, '"expires_at":"2026-01-01T00:00:00Z"'); return new Response(t, { status: r.status, headers: r.headers }); }; }`);
    await open(p, url, there); await p.waitForTimeout(2500);
    ok(asked === want && await p.locator(there).count() > 0, `${where}, ${what}: the engine is asked to look again ${want} time(s) (${asked})`);
    ok(!errors.length, `${where}, ${what}: no console or CSP error${errors.length ? `: ${errors.join(" | ")}` : ""}`);
    await close();
  }
}

/** On a laptop of 1440 by 900 the button that signs is in sight, and its card stays short whatever stands above it (513 px down to the button before 24 Dec 2026). */
async function laptop() {
  for (const lang of ["en", "nl"] as const) {
    const { p, close } = await w.open(browser, { lang }); await open(p, `#/invoices/${w.waiting[3]!.id}`, "#pay .acts .btn.sign");
    const y = await p.evaluate(`(() => { const r = document.querySelector("#pay .acts .btn.sign").getBoundingClientRect(), h = document.querySelector("#pay h2").getBoundingClientRect(), t = document.querySelector("#pay .ev-read").getBoundingClientRect(); return { end: Math.round(r.bottom), card: Math.round(r.bottom - document.querySelector("#pay").getBoundingClientRect().top), line: Math.abs(h.y + h.height / 2 - t.y - t.height / 2) }; })()`) as { end: number; card: number; line: number };
    ok(y.end <= 900 && y.card <= 513 - 60, `${lang}: the sign button ends at ${y.end} px of 900, ${y.card} px into its card (513 before; at least 60 less)`);
    ok(y.line < 4, `${lang}: "Read it to me" and "Easy reading" stand on the card's title line`);
    await close();
  }
}

async function printing() {
  const { p, close } = await w.open(browser);
  await open(p, `#/invoices/${w.waiting[3]!.id}`);
  // The checks may stand in a closed fold: a person opens it.
  await p.waitForSelector("#print-checks", { state: "attached", timeout: 8000 }); await p.evaluate(`(() => { for (let d = document.querySelector("#print-checks").closest("details"); d; d = d.parentElement.closest("details")) d.open = true; })()`);
  await p.evaluate("window.print = () => { window.__printed = document.body.className }");
  await p.click("#print-checks"); await p.emulateMedia({ media: "print" });
  const seen = await p.evaluate(`[...document.querySelectorAll("body *")].filter((e) => e.checkVisibility({ visibilityProperty: true }) && [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())).map((e) => e.textContent.replace(/\\s+/g, " ").trim())`) as string[];
  const text = seen.join(" ");
  ok(/print-checks/.test(String(await p.evaluate("window.__printed"))) && /Checks of invoice/.test(text) && /not paid before/i.test(text) && /3000/.test(text) && /test money/i.test(text) && !/Stop all payments|Approve with passkey|Settings/.test(text), `an invoice's checks print alone (${text.slice(0, 160)})`);
  if (shots) await p.pdf({ path: `${shots}/checks.pdf` });
  await close();
}

async function forced() {
  const { p, close } = await w.open(browser, { forcedColors: "active" });
  await p.goto(`${O}/approve/${w.waiting[3]!.proposal!.id}`); await p.waitForSelector("#av-approve"); await p.focus("#av-approve");
  const look = async (sel: string) => p.evaluate(`(() => { const s = getComputedStyle(document.querySelector(${JSON.stringify(sel)})); return { border: parseFloat(s.borderTopWidth), style: s.borderTopStyle, outline: s.outlineStyle }; })()`) as Promise<{ border: number; style: string; outline: string }>;
  const a = await look("#av-approve"); ok(a.border >= 1 && a.style !== "none" && a.outline !== "none", `approval screen in forced colours: the button has an edge and its focus a ring (${JSON.stringify(a)})`);
  await open(p, `#/invoices/${w.waiting[3]!.id}`, "#pay .acts .btn.sign"); await p.focus("#pay .acts .btn.sign");
  const b = await look("#pay .acts .btn.sign"); ok(b.border >= 1 && b.style !== "none" && b.outline !== "none", `console in forced colours: the button has an edge and its focus a ring (${JSON.stringify(b)})`);
  await close();
}

/** Ask Purser on a phone covers the page: the focus stays in it; Escape gives it back. And what the sign-in refuses is tied to its field. */
async function panelAndSignIn() {
  const { p, close } = await w.open(browser, { viewport: { width: 320, height: 640 } });
  await open(p, "#/overview", "#pask-fab"); await p.focus("#pask-fab"); await p.keyboard.press("Enter"); await p.waitForTimeout(1500);
  // Each control of the page behind is asked to take the focus: what the panel covers must refuse it.
  const behind = await p.evaluate(`[...document.querySelectorAll("a[href],button,summary,input")].filter((e) => { if (e.closest("#pask-panel")) return false; e.focus(); return document.activeElement === e; }).map((e) => (e.textContent || e.getAttribute("aria-label") || "").trim().slice(0, 30))`) as string[];
  ok(!behind.length, `Ask Purser at 320 px: the focus can't go to the page it covers (${behind.length}: ${behind.slice(0, 4).join(", ")})`);
  await p.evaluate(`document.querySelector("#pask-panel iframe").contentWindow.focus()`); await p.keyboard.press("Escape"); await p.waitForTimeout(300);
  ok(await p.evaluate(`document.querySelector("#pask-panel").hidden && document.activeElement.id === "pask-fab" && !document.querySelector("[inert]")`), "Ask Purser: Escape closes it, and the page and the focus are back");
  await close();
  const out = await w.open(browser, { out: true }), q = out.p; await q.goto(`${O}/#/sign-in`); await q.waitForSelector("#pilot-key");
  await q.fill("#pilot-key", "wrong"); await q.click("#pilot-key-go"); await q.waitForTimeout(500);
  ok(await q.evaluate(`(() => { const f = document.activeElement, d = document.getElementById(f.getAttribute("aria-describedby") || "-"); return f.id === "pilot-key" && f.getAttribute("aria-invalid") === "true" && !!d && d.textContent.length > 10; })()`), "sign-in: a wrong key is said at its field (aria-invalid, and the reason as its description)");
  await q.locator("#pilot-key").pressSequentially("x"); ok(await q.evaluate(`!document.querySelector("#pilot-key").hasAttribute("aria-invalid")`), "sign-in: and the mark goes once it is changed");
  ok(await q.evaluate(`(() => { const e = document.querySelector("#pilot-key"); e.value = ""; const t = new DataTransfer(); t.setData("text/plain", "pck_x"); return e.dispatchEvent(new ClipboardEvent("paste", { clipboardData: t, cancelable: true, bubbles: true })); })()`), "sign-in: a key can be pasted (3.3.8), and nothing asks for a puzzle");
  await out.close();
  const nl = await w.open(browser, { lang: "nl" }); await open(nl.p, "#/overview"); ok((await nl.p.textContent("#skip")) === "Naar de pagina", "the way past the menu is in the page's language");
  // What the server says is English, also on a Dutch page: marked, so a Dutch voice does not read it.
  await nl.p.route(/\/v1\/invoices\?/, (r) => r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "The ledger is busy; try again" }) }));
  await nl.p.goto(`${O}/#/invoices`); await nl.p.reload(); await nl.p.waitForSelector("text=The ledger is busy", { timeout: 8000 }).catch(() => undefined);
  ok(await nl.p.evaluate(`[...document.querySelectorAll("[lang=en]")].some((e) => e.textContent.includes("The ledger is busy"))`), `the server's English words on a Dutch page are marked as English`); await nl.close();
}

/** One part that breaks off (a control that is not there) is one failure, and the others still run. */
const part = (name: string, run: () => Promise<void>) => run().catch((e: unknown) => ok(false, `${name} stopped: ${String(e).split("\n")[0]}`));
await part("sign", async () => { await sign("en", true, 0); });
await part("sign", async () => { await sign("en", false, 1); });
await part("sign", async () => { await sign("nl", true, 2); });
await Promise.all([part("pages", pages), part("settings", settings), part("voice", voice), part("printing", printing), part("on file", onFile), part("on file, at the press", onFilePress), part("ran out", ranOut), part("batch", batch), part("laptop", laptop), part("forced", forced), part("panel and sign-in", panelAndSignIn)]);
await part("sign", async () => { await sign("nl", false, 3); });

await browser.close();
w.close();
console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
