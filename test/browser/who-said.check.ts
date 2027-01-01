// "Who said what" in Chromium (31 Dec 2026, cloud/src/consoleWhoSaid.ts): a practice invoice that the Checker would pay and
// code stops, one where everybody agreed, a scan two readers read differently, the Agents page and the end of the live stage,
// at 1280 and at 390 by 664, in light and dark, Dutch and English. A scripted model, real code, test money, no network.
// Run: npx tsx test/browser/who-said.check.ts [screenshot dir]
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { billText, saidWorld } from "../support/whoSaidWorld.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const log = console.log; for (const k of ["log", "warn", "error"] as const) { const was = console[k].bind(console); console[k] = (...a: unknown[]) => { if (!String(a[0]).startsWith('{"ts"')) was(...a); }; } void log;

const w = await saidWorld({ slug: "veldhoven-bikes", pilot: true }), { c, t } = w;
await c.env.sql.run("UPDATE tenants SET name = 'Veldhoven Bikes' WHERE id = ?", [t.id]);
const paper = async (q: { seed: string; trap?: string; one?: string }) => w.practice(q), later = new Date(Date.now() + 4 * 86_400_000).toISOString().slice(0, 10);
const REASON = "The supplier is on file and the amounts on this invoice add up.";
const stopped = await w.bring({ ...(await paper({ seed: "said-1", trap: "changed_iban" })), checker: { action: "pay", reason: REASON } });
const fine = await paper({ seed: "said-2", one: "big" }), agreed = await w.bring(fine); await w.pay(agreed, fine);
const re = { ...(await paper({ seed: "said-3", one: "big" })), first: { total: "1.00" }, pay: { day: later } }, reread = await w.bring(re); await w.pay(reread, re);
const scan = await w.bring({ text: billText("BTX-2026-77", { net: 21_300 }), scan: true, second: { amount: "263.47" } });
// Ready when it came in, and held since: another supplier's bill with the same number and total came in after it.
const copied = await w.bring({ text: billText("BTX-2026-78", { net: 41_300 }) }); await w.bring({ text: billText("BTX-2026-78", { net: 41_300, vendor: "Mirror Cloth GmbH", iban: "DE02 1203 0000 0000 2020 51" }) });

const PORT = 9000 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
c.env.origin = ORIGIN; c.env.rpId = "localhost";
const asset = c.env.asset!;
c.env.asset = async (p) => (p === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : asset(p));
let how: "well" | "breaks" | "slow" = "well"; const asked: string[] = [];
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const x of req) chunks.push(x as Buffer);
  if (/who-said/.test(req.url!)) { asked.push(req.url!); if (how === "breaks") { res.writeHead(500, { "content-type": "application/json" }); res.end('{"error":"x"}'); return; } if (how === "slow") await new Promise((r) => setTimeout(r, 4_000)); }
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), errors: string[] = [];

const SEEN = [["nl", "light", 1280], ["en", "light", 1280], ["nl", "dark", 1280], ["nl", "light", 390], ["en", "dark", 390]] as const, only = process.env["SAID_ONLY"];
for (const [lang, scheme, width] of SEEN) {
  const at = `${lang} ${scheme} ${width}`, small = width < 600; if (only && only !== at) continue;
  await c.env.sql.run("UPDATE tenants SET language = ? WHERE id = ?", [lang, t.id]); await c.env.sql.run("UPDATE users SET language = ? WHERE tenant_id = ?", [lang, t.id]);
  const ctx = await browser.newContext({ viewport: { width, height: small ? 664 : 900 }, colorScheme: scheme, isMobile: small, hasTouch: small, reducedMotion: "reduce", deviceScaleFactor: shots ? 2 : 1, locale: lang === "nl" ? "nl-NL" : "en-GB" });
  const p: Page = await ctx.newPage();
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(`${at}: ${m.text()}`); }); p.on("pageerror", (e) => errors.push(`${at}: ${String(e)}`));
  await p.goto(`${ORIGIN}/`);
  await p.evaluate((s) => sessionStorage.setItem("purser.cloud.session", JSON.stringify(s)), { token: t.session, exp: Date.now() + 9e5, slug: "veldhoven-bikes" });
  const open = async (hash: string, sel: string) => { await p.goto(`${ORIGIN}/#/${hash}`); await p.reload(); await p.waitForSelector(sel, { timeout: 20_000, state: "attached" }); await p.waitForTimeout(700); };
  const words = async (sel: string) => ((await p.locator(sel).first().textContent()) ?? "").replace(/\s+/g, " ").trim();
  const shot = async (name: string, sel?: string, block: "start" | "center" = "start") => { if (!shots) return; if (sel) { await p.locator(sel).first().evaluate((e, b) => e.scrollIntoView({ block: b as ScrollLogicalPosition }), block); await p.waitForTimeout(250); } await p.screenshot({ path: join(shots, `${name}-${lang}-${width}-${scheme}.png`) }); };
  const narrow = async (what: string) => { const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(over <= 0, `${at}: ${what} is no wider than the screen (${over} px over)`); };
  const L = lang === "nl" ? { h: "Wie zei wat", pay: "Betalen", strict: /Controles van Purser waren strenger\./, you: "Nu ben jij aan zet.", all: /^Iedereen was het eens: Lezer, Controles van Purser, Controleagent/, off: /Telde niet:/, agents: ["Lezer", "Controleagent", "Boeker"], month: /^Deze maand: / } : { h: "Who said what", pay: "Pay", strict: /Purser's checks were stricter\./, you: "It is your turn.", all: /^Everybody agreed: Reader, Purser's checks, Checker/, off: /Did not count:/, agents: ["Reader", "Checker agent", "Coder"], month: /^This month: / };

  // 1. Stopped by code, though the Checker said pay: in sight, before the checks, the pay struck through and said in words.
  await open(`invoices/${stopped}`, ".who-at .whos");
  ok((await words(".who-at h2")) === L.h && (await words(".who-at s")) === L.pay, `${at}: the Checker's word is struck through (${await words(".who-at s")})`);
  ok(L.off.test(await words(".who-at li:has(s)")) && L.strict.test(await words(".who-at li:has(s)")), `${at}: and said in words too (${await words(".who-at li:has(s)")})`);
  ok((await words(".who-at .who-b")) === L.you, `${at}: the last line says whose turn it is (${await words(".who-at .who-b")})`);
  ok((await p.locator(".whos button, .whos a, .whos input").count()) === 0, `${at}: no button and no link in it`);
  ok((await p.locator(".whos").count()) === 1 && await p.evaluate(() => { const all = [...document.querySelectorAll("#ways, .who-at, .bk-at, .stack .findings")], me = all.findIndex((e) => e.matches(".who-at")); return me === all.findIndex((e) => e.id === "ways") + 1 && me > 0 && all.length > 2; }), `${at}: once, after what to do and before the checks`);
  const small_ = await p.$$eval(".whos *", (l) => l.filter((e) => e.childNodes.length && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && !e.classList.contains("vh")).map((e) => parseFloat(getComputedStyle(e).fontSize)).filter((n) => n < 14.5));
  ok(!small_.length, `${at}: no words under 14.5 px (${small_.join(", ")})`);
  await narrow("the stopped invoice"); if (small) await shot("1-stopped", ".who-at"); else { await p.evaluate(() => scrollTo(0, 0)); await shot("1-stopped", ".split.inv"); }
  await shot("1-column", ".who-at", "center");

  // 2. Everybody agreed: nothing in sight, one line in the closed part.
  await open(`invoices/${agreed}`, ".inv-rest .whos");
  ok(!(await p.locator(".who-at").isVisible()) && L.all.test(await words(".inv-rest .who-all")), `${at}: agreed is one line behind the last fold (${await words(".inv-rest .who-all")})`);
  ok((await p.locator(".whos s").count()) === 0, `${at}: and nothing is struck through`);
  await p.locator(".inv-rest > summary").click(); await p.waitForTimeout(200); await narrow("the agreed invoice"); await shot("2-agreed", ".inv-rest");

  // 3. A reading that was done again and a plan that was not used; a scan two readers read differently.
  await open(`invoices/${reread}`, ".who-at .whos"); ok((await p.locator(".who-at s").count()) === 2, `${at}: a refused reading and a plan that was not used are both struck through`); await narrow("the invoice read twice"); await shot("3-again", ".who-at", "center");
  await open(`invoices/${scan}`, ".who-at .whos"); await narrow("the scan"); await shot("3-scan", ".who-at", "center");

  await open(`invoices/${copied}`, ".who-at .whos"); const now = await words(".who-at .who-no");
  ok(/^(?:Purser's checksStop|Controles van PurserTegenhouden)/.test(now) && !/Nothing found|Niets gevonden/.test(await words(".who-at")), `${at}: held since it came in, and the checks say so (${now})`); await narrow("the copied invoice"); await shot("3-later", ".who-at", "center");

  // 4. The Agents page: who really works here, by name, and how often they did not agree.
  await open("agents", ".rg-page"); const lines = await p.$$eval(".rg-page > .rg-lines li b", (l) => l.map((x) => x.textContent!));
  ok(L.agents.every((n) => lines.includes(n)), `${at}: the page names ${lines.join(", ")}`);
  ok(L.month.test(await words(".rg-mo > summary")), `${at}: ${await words(".rg-mo > summary")}`);
  await narrow("Agents"); await shot("4-agents");
  await p.locator(".rg-mo > summary").click(); await p.waitForTimeout(200); ok((await p.locator(".rg-mo a").count()) >= 4, `${at}: each kind opens its invoices`); await narrow("the month, open"); await shot("4-month", ".rg-mo", "center");
  await p.evaluate("[...document.querySelectorAll('.rg-lines li')].find((l) => l.id === 'roster-reader').querySelector('button').click()"); await p.waitForSelector("dialog.dk-drawer[open]"); await p.waitForTimeout(300); await shot("4-reader");
  await p.keyboard.press("Escape");

  // 5. Without the column the page is complete: the route breaks, or takes its time.
  how = "breaks"; await open(`invoices/${stopped}`, "#ways"); ok((await p.locator(".whos").count()) === 0 && (await p.locator(".findings, #ways").count()) > 0 && (await p.locator(".inv-rest").count()) === 1, `${at}: when it does not come, the page is complete without it`);
  how = "slow"; const from = Date.now(); await p.reload(); await p.waitForSelector("#ways"); ok(Date.now() - from < 3_900 && (await p.locator(".whos").count()) === 0, `${at}: when it is slow, the page does not wait for it (${Date.now() - from} ms)`); await p.waitForSelector(".whos", { timeout: 12_000 }); how = "well";
  await ctx.close();
}

// 6. The live stage: the endings inside the rows there are, with the very events the engine writes, and no question more.
for (const [lang, width] of [["nl", 1280], ["en", 390]] as const) {
  const at = `stage ${lang} ${width}`; if (only && only !== "stage") continue;
  await c.env.sql.run("UPDATE tenants SET language = ? WHERE id = ?", [lang, t.id]); await c.env.sql.run("UPDATE users SET language = ? WHERE tenant_id = ?", [lang, t.id]);
  const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 664 : 900 }, deviceScaleFactor: shots ? 2 : 1 }), p = await ctx.newPage(); p.on("pageerror", (e) => errors.push(`${at}: ${String(e)}`));
  await p.goto(`${ORIGIN}/`); await p.evaluate((s) => sessionStorage.setItem("purser.cloud.session", JSON.stringify(s)), { token: t.session, exp: Date.now() + 9e5, slug: "veldhoven-bikes" });
  await p.goto(`${ORIGIN}/#/sandbox`); await p.reload(); await p.waitForSelector("#view h1"); await p.waitForTimeout(500); for (let n = 0; n < 100 && !(await p.evaluate("typeof liveRun === 'function'")); n++) await p.waitForTimeout(100);
  // The log's own rows of the stopped invoice and of the one read twice, as GET /v1/engine/events gives them.
  const rows = ((await c.req("GET", "/v1/engine/events?after=0&limit=200", { key: t.session })).json["items"] as { seq: number; kind?: string; event?: string; subject: string | null; fields?: Record<string, unknown>; detail?: Record<string, unknown> }[]);
  const kind = (e: (typeof rows)[number]) => e.kind ?? e.event ?? "", f = (e: (typeof rows)[number]) => e.fields ?? e.detail ?? {}, got = rows.find((e) => kind(e) === "ap.received" && e.subject === stopped)!, doc = String(f(got)["doc"]);
  const mine = rows.filter((e) => String(e.subject ?? "").includes(doc) || e.subject === stopped || f(e)["doc"] === doc);
  ok(mine.some((e) => kind(e) === "ap.checker_decided") && mine.some((e) => kind(e) === "ap.checks"), `${at}: the engine's own events hold the Checker's word (${mine.map(kind).join(" ")})`);
  const r = f(mine.find((e) => kind(e) === "claude.read" && String(e.subject).startsWith("ap.read:"))!)["fields"] as Record<string, string>;
  const item = { k: 1, supplier: { name: r["vendor"], vat_id: r["vat_id"] }, invoice_no: r["invoice_no"], issue_date: r["issue_date"], due_date: r["due_date"], currency: r["currency"], total: r["total"], subtotal: r["subtotal"], tax: r["tax"], lines: [], account_ending: r["iban"] };
  let polls = 0;
  // The same reading, and one that was done again after it: what the engine writes then (src/ap/read.ts).
  const first = mine.findIndex((e) => kind(e) === "claude.read" && String(e.subject).startsWith("ap.read:")), told = mine.flatMap((e, i) => (i === first ? [e, { seq: e.seq, kind: "claude.asking", subject: `ap.reread:${doc}`, fields: { role: "review" } }, { seq: e.seq, kind: "claude.read", subject: `ap.reread:${doc}`, fields: { in: 2100, out: 190, ms: 2300 } }] : [e]));
  await p.route("**/v1/engine/events?*", async (r) => { polls++; const after = Number(new URL(r.request().url()).searchParams.get("after")), items = told.filter((e) => e.seq > after); await r.fulfill({ json: { items, next: items.at(-1)?.seq ?? after } }); });
  await p.evaluate(`window.__done = 0; void liveRun({ stay: false, plan: async () => ({ next: 0, items: [${JSON.stringify(item).replace(/</g, "\\u003c")}] }), file: () => new Promise((r) => setTimeout(() => r({ doc: "${doc}", invoice: { id: "${stopped}", status: "blocked", payable: false } }), 2600)), done: async () => { window.__done = 1 } })`);
  await p.waitForSelector(".k-judge s", { timeout: 8_000 }).catch(() => undefined);
  const judge = ((await p.locator(".k-judge").textContent().catch(() => "")) ?? "").replace(/\s+/g, " "), read = ((await p.locator(".k-read").textContent().catch(() => "")) ?? "").replace(/\s+/g, " ");
  ok((lang === "nl" ? /Betalen\. Controles van Purser waren strenger/ : /Pay\. Purser's checks were stricter/).test(judge), `${at}: the Checker's row ends with its word and what code made of it (${judge})`);
  ok((lang === "nl" ? /Opnieuw gelezen door een sterker model/ : /Read again by a stronger model/).test(read), `${at}: the reading's row says it was read again (${read})`);
  await p.waitForSelector("dialog.lvs.bad .lv-p-st .lv-p-k", { timeout: 6_000 }).catch(() => undefined);
  if (shots) await p.screenshot({ path: join(shots, `5-stage-${lang}-${width}.png`) });
  ok(polls <= 9, `${at}: it asks for events no more often than before (${polls})`);
  for (let n = 0; n < 60 && !(await p.evaluate("window.__done === 1")); n++) await p.waitForTimeout(100); await p.unrouteAll({ behavior: "ignoreErrors" });
  await ctx.close();
}
ok(errors.length === 0, `no page errors${errors.length ? ` (${errors.slice(0, 4).join(" | ")})` : ""}`);
await browser.close(); server.close(); c.close();
console.log(failed ? `\nwho said check: ${failed} problem(s)` : "\nwho said check: all passed");
process.exit(failed ? 1 : 0);
