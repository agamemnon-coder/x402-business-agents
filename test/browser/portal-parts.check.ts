// The portal in parts, in Chromium (cloud/src/parts/, docs/portal-parts.md), on this machine, test data only:
//   1. every late file kept away, one screen at a time: a plain sentence and "Try again", nothing on it to sign or pay with,
//      and the screen itself once the file is there; the shell or its rules kept away: the same sentence;
//   2. with every late file kept away, the sign-in stands whole and what signs, stops and makes a passkey is there (that no
//      function of a signing is in a late file at all: test/portal-parts.test.ts);
//   3. each screen opened alone: no rule still waiting in a late file matches anything on it, no word shows as its key, and
//      no element has a class of the list of unused ones (cloud/src/parts/unusedCss.ts);
//   4. a list of 1,000 invoices: all rows come in, the first at once; the search, the Tab key and the headings reach them.
//   5. bills ticked and not drawn yet are in the count and in the payment that is prepared.
//   npx tsx test/browser/portal-parts.check.ts [en|nl] [list]   ("list": the fourth alone)
import { scriptJson } from "../../src/lib/scriptJson.js";
import { createRequire } from "node:module";
import type { Page } from "playwright";
import { consolePage } from "../../cloud/src/console.js";
import { portalOf } from "../../cloud/src/parts/page.js";
import { UNUSED_CLASSES } from "../../cloud/src/parts/unusedCss.js";
import { PART_WORDS } from "../../cloud/src/parts/loader.js";
import { portalWorld, type PortalSession } from "./support/portalWorld.js";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
const listOnly = process.argv.includes("list");
const lang = process.argv[2] === "nl" ? "nl" : "en";
let failed = 0;
const ok = (cond: unknown, what: string, more = "") => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}${more ? `: ${more}` : ""}`); } };
const SAID = { en: "This page did not load", nl: "Deze pagina is niet geladen" }[lang];
const GUEST = ["overview", "invoices", "transactions", "suppliers", "cash", "receivables", "books", "agents", "passports", "tokenisation", "airwallex", "security", "register", "pq", "records", "connections", "settings", "more", "claude", "whats-new", "shadow", "archive", "payday"];
const OWNER = ["overview", "invoices", "suppliers", "books", "agents", "security", "security-settings", "laptops", "register", "approval-log", "pq", "records", "connections", "pilot", "sandbox", "onboarding", "callbacks", "exit", "settings", "company", "welcome", "incident", "payday"];

const w = await portalWorld({ invoices: 1_000 });
const p = await portalOf((n) => consolePage(n, { origin: w.origin, rpId: "localhost", mailDomain: "", engine: true }));
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const errors: string[] = [];
async function open(s: PortalSession | null, at: string, watch = true): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: "block", reducedMotion: "reduce" }), page = await ctx.newPage();
  if (watch) { page.on("pageerror", (e) => errors.push(`${at}: ${e.message}`)); page.on("console", (m) => { if (m.type() === "error") errors.push(`${at}: ${m.text()}`); }); }
  await ctx.addInitScript({ content: `window.__name=(f)=>f;(()=>{const real=Date,off=${w.cloud.clock.now.getTime()}-real.now();window.Date=class extends real{constructor(...a){if(a.length)super(...a);else super(real.now()+off)}static now(){return real.now()+off}};
try{localStorage.setItem('purser.cloud.language','${lang}')}catch(e){}${s ? `if(window.top===window&&!sessionStorage.getItem('purser.cloud.session'))sessionStorage.setItem('purser.cloud.session',${scriptJson(JSON.stringify(s))});` : ""}})()` });
  await page.goto(`${w.origin}/#/${at}`);
  return page;
}
const stands = (page: Page) => page.waitForFunction(() => { const v = document.getElementById("view"); return !v || (!v.querySelector(".skel") && !!v.querySelector("h1,h2")); }, undefined, { timeout: 20_000 });
const inPool = async <T>(items: readonly T[], n: number, f: (x: T) => Promise<void>) => { const left = [...items]; await Promise.all(Array.from({ length: n }, async () => { for (let x = left.shift(); x !== undefined; x = left.shift()) await f(x); })); };

// 1. One screen at a time, one of its own files away.
const own = (at: string) => { const pages: Record<string, string> = Object.fromEntries([...p.split.by.get("route")!.text.matchAll(/'\/([a-z-]+)':([A-Za-z]+View)\b/g)].map((m) => [m[1]!, m[2]!])); return p.views.get(at === "records" ? "recordsView" : pages[at] ?? "") ?? []; };
const late = GUEST.filter((at) => own(at).length);
ok(late.length > 15, `${late.length} of the guest's screens come late`);
const away = new Set<string>();
// Away, or there with other bytes: the browser holds each file to the page's SHA-384.
let changed = false;
w.instead.answer = (path) => (away.has(path) ? (changed ? { status: 200, body: "document.title='changed'" } : { status: 503, body: "away" }) : null);
for (const at of listOnly ? [] : late) {
  const ids = own(at), id = ids[ids.length - 1]!, file = p.late.get(id)![lang].path;
  const page = await open(w.guest, "register", false);
  await stands(page);
  away.add(file);
  await page.evaluate((at) => { location.hash = `#/${at}`; }, at === "register" ? "pq" : at);
  if (at === "register") { away.clear(); await stands(page); await page.context().close(); continue; }
  await page.waitForSelector("#part-again", { timeout: 10_000 }).catch(() => undefined);
  const seen = await page.evaluate(() => { const v = document.getElementById("view")!; return { text: v.innerText, buttons: [...v.querySelectorAll("button")].map((b) => b.innerText.trim()), links: v.querySelectorAll("a").length }; });
  ok(seen.text.includes(SAID) && seen.buttons.length === 1 && seen.links === 0, `${at}: without ${id}, the sentence and one button`, JSON.stringify(seen).slice(0, 200));
  away.clear();
  await page.click("#part-again");
  await stands(page).then(() => ok(true, `${at}: "Try again" opens it`), () => ok(false, `${at}: "Try again" opens it`));
  if (await page.locator("#part-again").count()) ok(false, `${at}: still not loaded`);
  await page.context().close();
}
for (const [what, file] of [["the shell", p.shell[lang].path], ["the stylesheet", p.look.path]] as const) {
  away.add(file);
  const page = await open(w.guest, "overview", false);
  await page.waitForSelector("#part-again", { timeout: 10_000 }).catch(() => undefined);
  const seen = await page.evaluate(() => ({ text: document.body.innerText, buttons: document.querySelectorAll("button").length }));
  ok(seen.text.includes(SAID) && seen.buttons === 1, `without ${what}: the sentence and one button`, JSON.stringify(seen).slice(0, 200));
  away.clear();
  await page.click("#part-again"); await stands(page);
  ok(await page.locator("#view h1").count() > 0, `without ${what}: "Try again" opens the portal`);
  await page.context().close();
}

// Renewed since this tab was opened: the file is gone. It says so, and shows what was typed on the page before.
{
  w.instead.answer = (path) => (away.has(path) ? { status: 404, body: "not found" } : null);
  const page = await open(w.guest, "invoices", false);
  await page.waitForSelector("#view input[type=search]");
  // Beside it a password, a chat channel's address (a secret) in two kinds of field, and a key: none may be shown again.
  await page.evaluate(() => { for (const [id, type] of [["x-pass", "password"], ["x-url", "url"], ["x-text", "text"], ["x-key", "text"]] as const) { const i = document.createElement("input"); i.id = id; i.type = type; document.getElementById("view")!.append(i); } });
  await page.locator("#x-pass").pressSequentially("hunter2"); await page.locator("#x-url").pressSequentially("https://chat.example/T0/B0");
  await page.locator("#x-text").pressSequentially("https://chat.example/T0/B0"); await page.locator("#x-key").pressSequentially("k".repeat(30));
  await page.locator("#view input[type=search]").pressSequentially("Bergtex <b>");
  for (const id of p.views.get("booksView")!) away.add(p.late.get(id)![lang].path);
  await page.evaluate(() => { location.hash = "#/books"; });
  await page.waitForSelector("#part-again", { timeout: 10_000 }).catch(() => undefined);
  const seen = await page.evaluate(() => ({ text: document.getElementById("view")!.innerText, typed: [...document.querySelectorAll<HTMLTextAreaElement>("#view textarea")].map((x) => [x.value, x.readOnly]), buttons: document.querySelectorAll("#view button").length }));
  ok(seen.text.includes(PART_WORDS[lang].renewed) && seen.buttons === 1, "a file gone after an update: says Purser was renewed, and one button", JSON.stringify(seen).slice(0, 300));
  ok(JSON.stringify(seen.typed) === JSON.stringify([["Bergtex <b>", true]]), "and shows what was typed on the page before, but no password, web address or key", JSON.stringify(seen.typed));
  away.clear(); await page.context().close();
  w.instead.answer = (path) => (away.has(path) ? (changed ? { status: 200, body: "document.title='changed'" } : { status: 503, body: "away" }) : null);
}
// A new company's first page, by an invite, its file away once: the sentence, then the same invite again; then its rules and words.
{
  const file = p.late.get("start")![lang].path;
  away.add(file);
  const page = await open(null, "start?c=northwind&k=pck_test_only", false);
  await page.waitForSelector("#part-again", { timeout: 10_000 }).catch(() => undefined);
  const seen = await page.evaluate(() => ({ text: document.getElementById("view")!.innerText, fields: document.querySelectorAll("#view input").length, at: location.hash }));
  ok(seen.text.includes(SAID) && seen.fields === 0 && seen.at.includes("c=northwind"), "start: without its file, the sentence, no field, the invite still in the address", JSON.stringify(seen).slice(0, 250));
  away.clear();
  await page.click("#part-again");
  await page.waitForSelector("#view .stepper", { timeout: 10_000 }).catch(() => undefined);
  ok(await page.locator("#view .stepper").count() === 1 && !(await page.evaluate(() => location.hash)).includes("pck_"), "start: \"Try again\" opens the invite, and its key leaves the address");
  await page.context().close();
}
changed = true;
for (const [what, file, at] of [["the shell", p.shell[lang].path, "overview"], ["the invoice screen", p.late.get("invoice")![lang].path, "invoices/x"]] as const) {
  away.add(file);
  const page = await open(w.guest, at, false);
  await page.waitForSelector("#part-again", { timeout: 10_000 }).catch(() => undefined);
  const seen = await page.evaluate(() => ({ text: document.body.innerText, title: document.title }));
  ok(seen.text.includes(SAID) && seen.title !== "changed", `${what} with other bytes is refused by the browser, and says so`, JSON.stringify(seen).slice(0, 200));
  away.clear(); await page.context().close();
}
changed = false;

// 2. Every late file away: what must never be missing.
for (const f of p.late.values()) { away.add(f.en.path); away.add(f.nl.path); }
{
  const out = await open(null, "sign-in"); await out.waitForSelector("#view button", { timeout: 10_000 });
  ok(await out.locator("#view button.primary, #view .btn.primary").count() > 0, "with every late file away: the sign-in stands");
  await out.context().close();
  // No screen that signs is late and none is whole without its files (test/portal-parts.test.ts): what signs, stops and
  // makes a passkey is in the shell itself, on a page that needs no file.
  const needsNone = "whats-new"; ok(own(needsNone).length === 0, `${needsNone} needs no late file`);
  const page = await open(w.owner, needsNone); await stands(page);
  const there = await page.evaluate("[typeof payCard,typeof approvalPasskey,typeof stopCard,typeof stepUp,typeof enrolPasskey]") as string[];
  ok(there.every((x) => x === "function"), "with every late file away: signing, the stop and the passkey steps are there", there.join());
  await page.context().close();
}
away.clear();

// 3. Each screen alone.
const rules = Object.fromEntries([...p.rules].map(([id, r]) => [id, r.map((x) => x.text)]));
const keys = Object.keys((JSON.parse(/^const LS=(\{[\s\S]*\});?$/.exec(p.split.by.get("LS")!.text)![1]!) as { en: { m: Record<string, string> } }).en.m).filter((k) => k.includes("."));
const first = await (await fetch(`${w.origin}/v1/invoices?limit=1`, { headers: { authorization: `Bearer ${w.guest.token}` } })).json() as { items: { id: string }[] };
await inPool(listOnly ? [] : [...[...GUEST, `invoices/${first.items[0]!.id}`].map((at) => ["guest", at] as const), ...OWNER.map((at) => ["owner", at] as const), ...["start", "sign-in", "sign-up"].map((at) => ["nobody", at] as const)], 3, async ([who, at]) => {
  const page = await open(who === "guest" ? w.guest : who === "owner" ? w.owner : null, at);
  await stands(page).catch(() => ok(false, `${who} ${at} opens`));
  for (let i = 0, n = -1; i < 8 && n !== w.asked.length; i++) { n = w.asked.length; await page.waitForTimeout(250); }
  const r = await page.evaluate(({ rules, keys, unused }) => {
    const files = new Set([...performance.getEntriesByType("resource")].map((e) => /\/assets\/portal\/([a-z0-9]+)\./.exec(e.name)?.[1]).filter(Boolean));
    const hit: string[] = [];
    for (const [id, list] of Object.entries(rules)) {
      if (files.has(id)) continue;
      for (const text of list) { if (Object.entries(rules).some(([other, l]) => files.has(other) && l.includes(text))) continue; const sheet = text.replace(/^(?:@[^{]+\{)+/, ""), sel = sheet.slice(0, sheet.indexOf("{")).replace(/::?(?:before|after|hover|focus(?:-visible|-within)?|active|placeholder|marker|backdrop|selection|-webkit-[\w-]+)\b/g, ""); try { if (document.querySelector(sel.replace(/(^|[\s>+~,])(?=[,)]|$)/g, "$1*"))) hit.push(`${id}: ${sel}`); } catch { /* a selector only a stylesheet may hold */ } }
    }
    for (const c of unused) if (document.getElementsByClassName(c).length) hit.push(`the class ${c}, on the list of unused ones`);
    const words = new Set(document.body.innerText.split(/\s+/)), raw = keys.filter((k) => words.has(k));
    return { hit: hit.slice(0, 5), raw: raw.slice(0, 5) };
  }, { rules, keys, unused: [...UNUSED_CLASSES] }).catch((e: Error) => ({ hit: [e.message], raw: [] as string[] }));
  ok(r.hit.length === 0 && r.raw.length === 0, `${who} ${at}: every rule it needs is in, and every word`, JSON.stringify(r));
  await page.context().close();
});

// 4. The long list.
{
  const page = await open(w.guest, "invoices"); await page.waitForSelector("#view .list a.row"); await page.waitForTimeout(500);
  const at = async () => page.evaluate(() => ({ rows: document.querySelectorAll("#view .list a.row").length, busy: document.querySelector("#view .list")!.getAttribute("aria-busy"), more: [...document.querySelectorAll<HTMLButtonElement>("#view .ilist > button.btn")].some((b) => !b.hidden) }));
  for (let i = 0; i < 8 && (await at()).more; i++) { const n = (await at()).rows; await page.evaluate(() => { [...document.querySelectorAll<HTMLButtonElement>("#view .ilist > button.btn")].find((b) => !b.hidden)?.click(); }); await page.waitForFunction((n) => { const l = document.querySelector("#view .list")!; return !l.getAttribute("aria-busy") && l.querySelectorAll("a.row").length > n; }, n, { timeout: 20_000 }); }
  const all = await at();
  ok(all.rows === 1_000 && all.busy === null, `all 1,000 rows are in the page (${all.rows})`);
  const box = page.locator("#view input[type=search]");
  await box.fill("T-977");
  await page.waitForFunction(() => document.querySelectorAll("#view .list a.row").length < 20);
  ok(await page.locator("#view .list a.row").first().innerText().then((t) => t.includes("T-977")), "the list's search finds an invoice far down");
  await box.fill("");
  const atOnce = (await at()).rows;
  await page.waitForFunction(() => !document.querySelector("#view .list")!.getAttribute("aria-busy"), undefined, { timeout: 20_000 });
  ok(atOnce >= 60 && (await at()).rows === 1_000, "clearing the search draws the first rows at once and all of them soon after");
  // Printing and Ctrl F while rows are still to come: every one is there at once.
  for (const how of ["print", "find"] as const) {
    const n = await page.evaluate((how) => {
      const q = document.querySelector<HTMLInputElement>("#view input[type=search]")!, rows = document.querySelector("#view .list")!.getElementsByTagName("a");
      q.value = "zzz"; q.dispatchEvent(new Event("input", { bubbles: true })); q.value = ""; q.dispatchEvent(new Event("input", { bubbles: true }));
      const before = rows.length;
      if (how === "print") window.dispatchEvent(new Event("beforeprint")); else document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }));
      return [before, rows.length, [...document.querySelectorAll<HTMLElement>("#view .list > *")].filter((r) => r.style.contentVisibility === "auto").length];
    }, how);
    ok(n[0]! < 1_000 && n[1] === 1_000 && (how === "find" || n[2] === 0), `${how}: all rows are in the page at once`, JSON.stringify(n));
  }
  await page.evaluate(() => { document.querySelectorAll<HTMLElement>("#view .list a.row")[700]!.focus(); });
  await page.keyboard.press("Tab");
  const focus = await page.evaluate(() => { const rows = [...document.querySelectorAll("#view .list a.row")], a = document.activeElement!, r = a.getBoundingClientRect(); return { n: rows.indexOf(a), seen: r.top >= 0 && r.bottom <= innerHeight, h: Math.round(r.height) }; });
  ok(focus.n === 701 && focus.seen && focus.h > 30, "the Tab key goes from row to row, and the row comes into sight", JSON.stringify(focus));
  const found = await page.evaluate(() => (window as unknown as { find(s: string): boolean }).find("T-977"));
  ok(found, "the browser's own search finds a row out of sight");
  await page.context().close();
}
// 5. Paying several at once: a bill that is ticked and not drawn yet is in the count, and in what is asked to be prepared.
{
  const one = await (await fetch(`${w.origin}/v1/invoices?limit=1`, { headers: { authorization: `Bearer ${w.guest.token}` } })).json() as { items: Record<string, unknown>[] };
  const items = Array.from({ length: 200 }, (_x, i) => ({ ...one.items[0], id: `inv_${String(i).padStart(3, "0")}`, invoice_no: `R-${i}`, status: i >= 90 && i < 110 ? "ready" : "paid" }));
  const page = await open(w.owner, "register", false); await stands(page);
  let asked: string[] = [];
  await page.route(/\/v1\/invoices(\?|$)/, (r) => r.fulfill({ json: { items, next_cursor: null } }));
  await page.route(/\/v1\/engine\/batch$/, (r) => { asked = (r.request().postDataJSON() as { invoice_ids: string[] }).invoice_ids; return r.fulfill({ status: 409, json: { error: "stopped here by the check" } }); });
  await page.evaluate(() => { location.hash = "#/invoices"; });
  await page.waitForSelector("#view .list .selrow.th input[type=checkbox]");
  const at = await page.evaluate(() => {
    document.querySelector<HTMLInputElement>("#view .list .selrow.th input[type=checkbox]")!.click();
    const ticked = document.querySelectorAll("#view .list .selrow:not(.th) input:checked").length;
    return { ticked, count: document.querySelector("#view .selbar")?.textContent ?? "" };
  });
  ok(at.ticked < 20 && /\b20\b/.test(at.count), "select all: the count says 20 before every ticked row is drawn", JSON.stringify(at));
  await page.waitForFunction(() => !document.querySelector("#view .list")!.getAttribute("aria-busy"));
  ok(await page.locator("#view .list .selrow:not(.th) input:checked").count() === 20, "and the 20 rows stand ticked once they are drawn");
  await page.locator("#view .selbar button.primary").click();
  for (let i = 0; i < 40 && !asked.length; i++) await page.waitForTimeout(100);
  ok(asked.slice().sort().join() === items.slice(90, 110).map((x) => x.id).join(), "the payment asked for is of exactly those 20", asked.join());
  await page.context().close();
}
ok(errors.length === 0, "no error on any page", errors.slice(0, 5).join(" ; "));
await browser.close(); await w.close();
console.log(failed ? `${failed} failed` : "all ok");
process.exit(failed ? 1 : 0);
