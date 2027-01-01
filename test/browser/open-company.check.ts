// The open company in Chromium (cloud/node-host/azure/openCompanyPage.ts, openCompanyScript.ts), under the very policy the server sends and
// with Trusted Types besides. First a whole day of it: the real engine on a clock that is moved from one invoice to the next, while the page is
// open. Each has to be on the page within seconds without a reload, with its steps and a ring of its own. Then the page as it stands on other days,
// from a month that test/support/openMonth.ts made with the same engine: empty, day 1, day 8, day 34, full and stopped, on a stage, a laptop and two
// phones, in both languages. Nothing wider than the screen; headline, paper and wall on one screen; the keyboard; and no colour alone.
//   npx tsx test/support/openMonth.ts <folder with days> 34
//   npx tsx test/browser/open-company.check.ts [folder for pictures] [folder with days]
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { PART_NAMES, startAbout, type AboutState } from "../../cloud/node-host/azure/about.js";
import { aboutHeaders, aboutPage } from "../../cloud/node-host/azure/aboutPage.js";
import { startOpenCompany, type Standing } from "../../cloud/node-host/azure/openCompany.js";
import { momentsOf } from "../../cloud/node-host/azure/openCompanyDay.js";
import { openedTree, viewOf } from "../../cloud/node-host/azure/openCompanyPage.js";
import { OpenRecord, type Kept } from "../../cloud/node-host/azure/openCompanyRecord.js";
import { OPEN } from "../../cloud/node-host/azure/openCompanyWords.js";
import { readParts } from "../../cloud/node-host/azure/parts.js";
import { MADE_UP } from "../../cloud/node-host/settings.js";
import { sqliteSql } from "../../cloud/src/node.js";
import { moveClock, OPEN as SLUG, openWorld } from "../support/openWorld.js";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
type Page = import("playwright").Page;
const say = console.log.bind(console), [, , pics, days] = process.argv;
for (const k of ["log", "warn", "error"] as const) { const was = console[k].bind(console); console[k] = (...a: unknown[]) => { if (!(typeof a[0] === "string" && a[0].startsWith("{\"ts\""))) was(...a); }; }
if (pics) mkdirSync(pics, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string, more = ""): void => { if (cond) say(`ok    ${what}`); else { failed++; say(`FAIL  ${what}${more ? `: ${more}` : ""}`); } };
const TYPES = "; require-trusted-types-for 'script'; trusted-types 'none'", SIZES = { stage: [1920, 1080], laptop: [1440, 900], phone: [390, 844], small: [320, 690] } as const;
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const font = readFileSync("src/ui/mona-sans.woff2");
const listen = async (answer: (u: URL) => Promise<Response>): Promise<{ at: string; close(): void }> => {
  const s = createServer((q, r) => { void (async () => {
    const u = new URL(q.url!, "http://127.0.0.1");
    if (u.pathname.endsWith("mona-sans.woff2")) { r.writeHead(200, { "content-type": "font/woff2" }); r.end(font); return; }
    const a = await answer(u), h = Object.fromEntries(a.headers); if (h["content-security-policy"] && !h["content-security-policy"].includes("trusted-types")) h["content-security-policy"] += TYPES;
    r.writeHead(a.status, h); r.end(Buffer.from(await a.arrayBuffer()));
  })().catch((e: unknown) => { say("server", e); r.writeHead(500); r.end(); }); }).listen(0, "127.0.0.1");
  await new Promise((done) => s.once("listening", done));
  return { at: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => { s.closeAllConnections(); s.close(); } };
};
const opened = async (size: keyof typeof SIZES, o: { motion?: boolean; contrast?: boolean; dark?: boolean } = {}): Promise<{ page: Page; errors: string[] }> => {
  const page = await browser.newPage({ viewport: { width: SIZES[size][0], height: SIZES[size][1] }, reducedMotion: o.motion ? "no-preference" : "reduce", colorScheme: o.dark ? "dark" : "light", ...(o.contrast ? { forcedColors: "active" as const } : {}) }), errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (x) => { if (x.type() === "error") errors.push(x.text()); });
  return { page, errors };
};
const drawn = async (page: Page): Promise<void> => { await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(700); };
const shot = async (page: Page, name: string, full = false): Promise<void> => { if (pics) await page.screenshot({ path: join(pics, `${name}.png`), fullPage: full }); };

// ---- A day, while somebody watches ----------------------------------------------------------------------------------
{
  const w = await openWorld({ start: "2027-01-23T12:00:00Z", suppliers: ["schoonhuis", "duinwater", "polderstroom", "scheldefrigo"] }), now = (): Date => new Date(), sql = w.c.env.sql;
  // A minute before the first one is due.
  w.to(momentsOf("a month", "2027-01-24")[0]!.at - 60_000);
  const part = startOpenCompany({ settings: { company: SLUG, day: 12 }, sql, engine: (id) => w.c.env.engine!(id), pay: w.pay, key: "a month", everyMs: 3_600_000 });
  const about = startAbout({ settings: readParts({ AZURE_ABOUT_PAGE: "on", AZURE_OPEN_COMPANY: SLUG, [MADE_UP]: SLUG }), vault: false, readersAsked: false, notStarted: new Set(), since: Date.now(), sql, nights: null, mailLooked: null, open: part.onPage });
  const server = await listen((u) => w.c.fetch(`${w.c.env.origin}${u.pathname}${u.search}`)), { page, errors } = await opened("laptop", { motion: true });
  // The browser's clock goes along, or it would not know that one is due.
  await page.clock.install({ time: new Date() }); await page.goto(`${server.at}/v1/azure`); await page.clock.resume(); await drawn(page);
  ok((await page.innerText("#oc-h")).replace(/\s+/g, " ").trim() === OPEN.en.none.join(" "), "before the first invoice the page says so", await page.innerText("#oc-h"));
  ok(await page.locator(".r").count() === 0 && await page.locator(".op.empty").count() === 1, "and nothing stands in for an invoice");
  await shot(page, "walk-0-before");
  const first = await page.evaluate(() => { (window as unknown as { same: number }).same = 1; return performance.timeOrigin; });
  let worst = 0;
  for (const m of momentsOf("a month", "2027-01-24")) {
    await page.clock.setSystemTime(m.at - 14_000); await page.clock.runFor(13_000); await page.clock.resume();
    w.to(m.at + 1_000); const n = await part.clock.tick(), from = performance.now();
    await page.waitForFunction((k) => document.querySelectorAll(".r").length === k && document.querySelector(".oc-pp .op")?.getAttribute("data-n") === String(k), n, { timeout: 15_000, polling: 100 });
    worst = Math.max(worst, performance.now() - from);
    if (n === 1) { await page.waitForTimeout(900); await shot(page, "walk-1-steps-come-in"); }
    if (n === 1 || n === 12) { await page.waitForTimeout(3_200); const k = await new OpenRecord(sql, w.t.id).look(now()), i = k.items.at(-1)!; ok((await page.innerText(".op-tag")) === OPEN.en.tag[i.outcome] && await page.locator(".op-steps li").count() === i.steps.length, `invoice ${n}: its steps and what became of it are the ledger's (${i.outcome})`); }
  }
  ok(worst < 6_000, `each of the twelve was on the page within seconds, without a reload (the slowest after ${(worst / 1_000).toFixed(1)} s)`);
  ok(await page.evaluate((t) => performance.timeOrigin === t && (window as unknown as { same: number }).same === 1, first), "it is still the same page");
  const k = await new OpenRecord(sql, w.t.id).look(now());
  ok((await page.innerText("#oc-h")).replace(/\s+/g, " ").trim() === OPEN.en.first(12).join(" "), "the headline counts twelve", await page.innerText("#oc-h"));
  ok(await page.evaluate(() => [...document.querySelectorAll(".r")].map((r) => r.className.split(" ")[1]).join()) === k.items.map((i) => `r-${i.outcome}`).join(), "every ring is the ledger's word");
  // What the owner signs becomes a seal on the wall while the page is open.
  const large = k.items.find((i) => i.kind === "large")!; w.to(Date.now() + 60_000); await w.sign(large.id!); w.to(Date.now() + 5_000); await page.clock.runFor(12_000); await page.clock.resume();
  await page.waitForSelector(`.r-signed[data-n="${large.n}"].drawn canvas`, { timeout: 15_000, state: "attached" });
  ok((await page.getAttribute(`.r[data-n="${large.n}"]`, "data-sha")) === (await new OpenRecord(sql, w.t.id).look(now())).items.find((i) => i.n === large.n)!.signed, "a payment the owner signs turns into its seal, from the hash of its own terms");
  // What moves can be paused.
  const turn = page.locator(".oc-turn button"); ok(await turn.isVisible() && (await turn.innerText()) === OPEN.en.pause, "the papers take turns, and that can be paused"); await turn.click(); ok((await turn.innerText()) === OPEN.en.play, "paused");
  await page.keyboard.press("Tab"); await shot(page, "walk-2-the-day-is-over");
  ok(!errors.length, "a whole day without an error", errors.join(" | ").slice(0, 300));
  await page.close(); server.close(); await about.stop(); await part.stop(); w.c.close(); moveClock(null);
}

// ---- Other days, as they were kept ------------------------------------------------------------------------------------
if (days) {
  const sets = new Map<string, { r: OpenRecord; at: Date }>(), of = async (day: string) => {
    let x = sets.get(day);
    if (!x) { const sql = sqliteSql(join(days, `day-${day}.sqlite`)), t = (await sql.first<{ id: string }>("SELECT id FROM tenants WHERE slug = ?", [SLUG]))!, last = await sql.first<{ at: string }>("SELECT MAX(at) AS at FROM azure_open_invoices").catch(() => null); sets.set(day, x = { r: new OpenRecord(sql, t.id), at: new Date(Date.parse(last?.at ?? "2027-01-23T22:10:00Z") + 4 * 60_000 + 30_000) }); }
    return x;
  };
  const parts = PART_NAMES.map((name) => { const on = ["vault", "monitor", "backup", "shield", "fraudlab", "auditCopy"].includes(name); return { name, on, started: on || null, life: null, ...(name === "auditCopy" ? { kept_in: "files" as const } : {}) }; });
  let day = "34", still: Standing["still"] = null, upTo = 0;
  const server = await listen(async (u) => {
    const { r, at } = await of(day), lang = u.searchParams.get("lang") === "nl" ? "nl" : "en", json = (v: unknown, status = 200): Response => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
    const n = /\/invoices\/(\d+)$/.exec(u.pathname)?.[1], tree = async (k: number) => { const x = await r.one(k, at); return x && openedTree(lang, x); };
    if (n) { const t = await tree(Number(n)); return t ? json({ n: Number(n), tree: t }) : json({}, 404); }
    const all = await r.look(at), view = viewOf(upTo ? { ...all, items: all.items.filter((i) => i.n <= upTo) } : all, { still, next: still ? null : new Date(at.getTime() + 47 * 60_000).toISOString() }, lang);
    if (u.pathname.endsWith("/open/page")) return json({ v: view.v });
    const asked = Number(u.searchParams.get("invoice") ?? 0), one = asked ? await tree(asked) : null, state = { looked_at: at.toISOString(), running_since: new Date(at.getTime() - 86_400_000 * 3).toISOString(), commit: null, test_money_only: true, made_up_companies_only: true, on_azure: true, parts } as AboutState;
    return new Response(aboutPage({ state, lang, nonce: "abc", live: { no: null, today: null }, open: { view, at: one ? { n: asked, tree: one } : null } }), { headers: aboutHeaders("abc", lang, true) });
  });
  const go = async (size: keyof typeof SIZES, q: { day: string; still?: Standing["still"]; lang?: "nl"; invoice?: number } & NonNullable<Parameters<typeof opened>[1]>): Promise<{ page: Page; errors: string[]; k: Kept }> => {
    day = q.day; still = q.still ?? null;
    const o = await opened(size, q), { r, at } = await of(day); await o.page.clock.install({ time: at }); await o.page.goto(`${server.at}/v1/azure?${new URLSearchParams({ ...(q.lang ? { lang: q.lang } : {}), ...(q.invoice ? { invoice: String(q.invoice) } : {}) }).toString()}`); await o.page.clock.resume(); await drawn(o.page);
    return { ...o, k: await r.look(at) };
  };
  const holds = async (name: string, { page, errors }: { page: Page; errors: string[] }, one = true): Promise<void> => {
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: nothing is wider than the screen`);
    const small = await page.$$eval(".oc *, .oc-under *, .oc-built *", (all) => all.filter((e) => e.getClientRects().length && !e.closest("[aria-hidden=true],.vh") && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && parseFloat(getComputedStyle(e).fontSize) < 14.5).map((e) => `${e.tagName}.${e.className} ${e.textContent!.slice(0, 30)}`));
    ok(!small.length, `${name}: no text under 14.5 px`, small.slice(0, 4).join(" | "));
    if (one && page.viewportSize()!.width > 900) { const b = await page.evaluate(() => Math.max(...[".oc-pp", ".oc-wall", ".oc-keys"].map((s) => document.querySelector(s)!.getBoundingClientRect().bottom)) - innerHeight); ok(b <= 1, `${name}: headline, paper, wall and what each ring means are on one screen`, `${Math.round(b)} px too much`); }
    ok(!errors.length, `${name}: no error`, errors.join(" | ").slice(0, 300));
  };
  const last = existsSync(join(days, "day-34.sqlite")) ? "34" : "8";
  for (const size of ["stage", "laptop", "phone", "small"] as const) for (const d of ["0", "1", "8", last]) {
    const name = `day-${d}-${size}`, p = await go(size, { day: d, ...(size === "small" ? { lang: "nl" as const } : {}) });
    await holds(name, p); await shot(p.page, name); if (size === "phone" || d === last) await shot(p.page, `${name}-whole`, true); await p.page.close();
  }
  {
    const p = await go("laptop", { day: last }), { page, k } = p, by = (o: string) => k.items.filter((i) => i.outcome === o).at(-1);
    ok(await page.evaluate(() => document.querySelectorAll('.r[tabindex="0"]').length) === 1, `${k.items.length} rings are one stop for the keyboard`);
    await page.locator('.r[tabindex="0"]').focus(); await page.keyboard.press("ArrowLeft"); const a = await page.evaluate(() => document.activeElement!.getAttribute("data-n")); await page.keyboard.press("ArrowUp"); const b = await page.evaluate(() => [document.activeElement!.getAttribute("data-n"), document.querySelector(".oc-cap b")!.textContent, document.activeElement!.getAttribute("aria-label")]);
    ok(a !== null && k.items.findIndex((i) => i.n === Number(b[0])) === k.items.findIndex((i) => i.n === Number(a)) - 1 && b[2]!.startsWith(b[1]!), "the arrows go from day to day and from one to the next, and the line under the wall says which", `${a} ${b.join()}`);
    await shot(page, "keyboard");
    await page.keyboard.press("Enter"); await page.waitForSelector("dialog[open] .ob-h"); ok(await page.evaluate(() => document.activeElement!.className.includes("ob-h")) && page.url().endsWith(`invoice=${b[0]}`), "Enter opens it, at an address of its own");
    await page.keyboard.press("Escape"); await page.waitForFunction(() => !document.querySelector("dialog[open]")); ok(await page.evaluate(() => document.activeElement!.getAttribute("data-n")) === b[0] && !page.url().includes("invoice="), "Escape closes it, back at its ring");
    for (const o of ["through", "signed", "stopped", "alone", "held", "waits"]) { const i = by(o); if (!i) continue; await page.click(`.r[data-n="${i.n}"]`); await page.waitForSelector("dialog[open] .ob-h"); await page.waitForTimeout(700); const h = await page.innerText("dialog .ob-h"); ok(h === OPEN.en.one.head[i.outcome], `opened, one that is ${o}: ${h}`); await shot(page, `opened-${o}`); await page.click("dialog .oc-x button"); }
    await holds("after all of that", p); await page.close();
    const q = await go("phone", { day: last, invoice: by("through")?.n ?? 1 }); await q.page.waitForSelector("dialog[open] .ob-h"); await q.page.waitForTimeout(600); await shot(q.page, "opened-through-phone"); await holds("an invoice by its address, on a phone", q); await q.page.close();
    const noScript = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1440, height: 900 } }), z = await noScript.newPage(); await z.goto(`${server.at}/v1/azure?invoice=${by("stopped")!.n}`); ok(await z.locator(".oc-at .ob-h").isVisible() && await z.locator(".r").count() === k.items.length && await z.locator(".oc-nos").isVisible(), "without a script the wall is there, and so is the invoice that was asked for"); await noScript.close();
  }
  // Whatever the newest one is, its paper fits: one of each trick, and one of each way an honest one ends, in the language with the longest words.
  for (const size of ["stage", "laptop"] as const) {
    const seen = new Set<string>(), { r, at } = await of(last);
    for (const i of (await r.look(at)).items.slice().reverse()) {
      const key = `${i.kind} ${i.outcome}`; if (seen.has(key)) continue; seen.add(key); upTo = i.n;
      const p = await go(size, { day: last, lang: "nl" }), b = await p.page.evaluate(() => [document.querySelector(".oc-keys")!.getBoundingClientRect().bottom - innerHeight, document.querySelector(".op")!.scrollHeight - document.querySelector(".op")!.clientHeight]);
      if (b[0]! > 1 || b[1]! > 1) { ok(false, `${size}: the paper of ${key} fits`, `${b.map(Math.round).join()} px`); await shot(p.page, `too-tall-${size}-${i.kind}-${i.outcome}`); } await p.page.close();
    }
    upTo = 0; ok(seen.size > 10, `${size}: ${seen.size} kinds of paper were laid on the desk`);
  }
  for (const [name, q] of [["full", { day: last, still: "full" }], ["stopped", { day: last, still: "closed" }], ["contrast", { day: last, contrast: true }], ["dutch", { day: last, lang: "nl" }]] as const) { const p = await go(name === "dutch" ? "stage" : "laptop", q); if ("still" in q) ok((await p.page.innerText(".oc-next")).trim() === OPEN.en.still[q.still], `${name}: the page says so`); await holds(name, p); await shot(p.page, name); await p.page.close(); }
  server.close();
}
await browser.close();
say(failed ? `${failed} failed` : "all well");
process.exit(failed ? 1 : 0);
