// Purser at work (cloud/src/consoleLive.ts) in Chromium: the stage shows what was recorded and nothing else. The engine's
// events are given here one by one, so each look at the page knows exactly what has happened so far: no token before a call
// ended, no field before Claude's answer held it, no tick before the check was written, no "passed" for what was stopped.
// Nothing leaves this machine. Test money only.
// Run: npx tsx test/browser/live-work.check.ts [screenshot dir]
import { acceptTerms } from "./pilotEnter.js";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { newAdminKey } from "../../cloud/src/adminKeys.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { dirBlobs, sqliteSql } from "../../cloud/src/node.js";
import { PRACTICE_ALONE_LIMIT, PRACTICE_NOW_MAX_CENTS } from "../../src/config/practice.js";
import { pilotPack, planOf } from "../../src/sandbox/generator.js";
import { seedCommittedSanctionsList } from "../support/sanctionsCloud.js";

process.env["OAUTH_TOKEN_KEY"] ??= Buffer.from("test-field-seal-key-not-a-secret").toString("base64");
const PORT = 8400 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), "live-work-"));

const admin = await newAdminKey({ id: "owner", scopes: ["tenants", "read"], days: 30, now: new Date() });
const env: CloudEnv = {
  sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "blobs")), sessionSecret: "k".repeat(48), adminTokenSha256: "", adminKeys: admin.entry,
  rpId: "localhost", origin: ORIGIN, mailDomain: "in.localhost.test", rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 },
  noSamples: true, adminPasskeys: "required",
  asset: async (path) => (path === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : path === "/assets/inter.woff2" ? new Response(readFileSync("src/ui/inter.woff2"), { headers: { "content-type": "font/woff2" } }) : null),
};
env.engine = nodeEngines({ sql: env.sql, blobs: env.blobs, rpId: "localhost", origin: ORIGIN });
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));

const SLOW = Number(process.env.CHECK_SLOW ?? 1), shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const browser = await chromium.launch(), errors: string[] = [];
const names = ["Bergtex Textil GmbH", "Duinwater Levering N.V.", "Stockline Data GmbH", "Kvistlund Papir ApS", "Moorgate Freight Ltd"];
/** A value as a script may hold it: what could end the script or a line of it is written as a code. */
const inScript = (v: unknown): string => JSON.stringify(v).replace(/[<>\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
/** What the server would plan: papers, the first three of one supplier's country, the third with another account. */
const planned = (n: number) => names.slice(0, n).map((name, i) => ({ k: i + 1, key: `p-${i + 1}`, supplier: { name, city: "Haarlem", country: "NL", vat_id: `NL81234567${i}B01` }, invoice_no: `2026-51${i}`, issue_date: "2026-12-17", due_date: "2027-01-16", currency: "EUR",
  lines: [{ description: "Cotton fabric, 12 metres", net: "200.00" }, { description: "Transport", net: "52.00" }], subtotal: "252.00", tax: "52.92", total: i === 3 ? "655.34" : "304.92", account_ending: i === 2 ? "4931" : "3000", reference: "", after: null }));
const doc = (k: number) => String(k).repeat(16);

/** A signed-in pilot on the first steps, with the engine's events and answers in the test's hand. */
async function pilot(o: { n: number; calm?: boolean; width?: number; height?: number; papers?: string }) {
  const made = (await (await handle(new Request(`${ORIGIN}/v1/admin/tenants`, { method: "POST", headers: { authorization: `Bearer ${admin.key}`, "content-type": "application/json" }, body: JSON.stringify({ slug: `live-${Math.random().toString(36).slice(2, 9)}`, name: "Example Trading", owner: { display_name: "Sam" }, sandbox: true }) }), { ...env, adminPasskeys: "registered" } as CloudEnv)).json()) as { api_key: string };
  const ctx = await browser.newContext({ viewport: { width: o.width ?? 1440, height: o.height ?? 900 }, reducedMotion: o.calm ? "reduce" : "no-preference" }), page: Page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e))); page.setDefaultTimeout(12_000 * SLOW);
  await page.goto(`${ORIGIN}/login`); await page.fill("#pilot-key", made.api_key); await page.press("#pilot-key", "Enter"); await page.waitForSelector("#terms-ok"); await acceptTerms(page);
  await page.waitForSelector("#opening[open]"); await page.keyboard.press("Escape"); await page.waitForSelector("#wl-face"); await page.evaluate("location.hash = '#/sandbox'"); for (let n = 0; n < 100 && !(await page.evaluate("typeof liveRun === 'function'")); n++) await page.waitForTimeout(100);
  const events: { seq: number; kind: string; subject: string | null; fields: unknown }[] = [], asks: number[] = [], filed: number[] = [], waiting = new Map<number, (v: unknown) => void>();
  await page.route("**/v1/engine/events?*", async (r) => { asks.push(Date.now()); const after = Number(new URL(r.request().url()).searchParams.get("after")), items = events.filter((e) => e.seq > after); await r.fulfill({ json: { items, next: items.at(-1)?.seq ?? after } }); });
  let seq = 1000;
  const say = (kind: string, subject: string, fields: unknown = {}) => { events.push({ seq: ++seq, kind, subject, fields }); };
  await page.exposeFunction("__file", (k: number) => { filed.push(k); return new Promise((res) => waiting.set(k, res)); });
  const answer = (k: number, payable: boolean, status = payable ? "ready" : "blocked") => { waiting.get(k)!({ doc: doc(k), invoice: { id: `AP-000${k}`, status, payable } }); waiting.delete(k); };
  // With papers: the ones the server itself plans for this seed, so what is drawn is what the plan says (GET /v1/sandbox/document).
  const items = o.papers ? planOf(pilotPack({ seed: o.papers, pack: "mixed", n: o.n, today: new Date().toISOString().slice(0, 10), billTo: "Example Trading" }, { small: PRACTICE_ALONE_LIMIT.cents, big: PRACTICE_NOW_MAX_CENTS })) : planned(o.n);
  const start = (stay: boolean) => page.evaluate(`window.__out = null; void liveRun({ stay: ${stay},${o.papers ? ` paper: (i) => "/v1/sandbox/document?pack=mixed&n=${o.n}&seed=${o.papers}&at=" + i.k,` : ""} plan: async () => ({ next: 1000, items: ${inScript(items.map((p) => ({ ...p, you: p.total === "655.34" })))} }), file: (i) => window.__file(i.k), done: async (r) => { window.__done = r.length } }).then((r) => { window.__out = r.length }, (e) => { window.__out = String(e) })`);
  const text = async () => (await page.locator("dialog.lvs .lv-t").innerText()).replace(/\s+/g, " "), got = () => page.locator(".lv-pp.at-on .got").count(), meter = async (n: number) => (await page.locator(".lv-m b").nth(n).textContent());
  const shot = async (name: string) => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: join(shots, `${name}.png`) }); } };
  // The page's own policy allows no eval in it, so what is waited for is asked from outside.
  const until = async (f: string, ms = 6_000) => { for (const end = Date.now() + ms * SLOW; Date.now() < end; await page.waitForTimeout(25)) if (await page.evaluate(`!!(${f})`)) return true; return false; };
  return { page, ctx, say, answer, start, text, got, meter, shot, until, asks, filed, items };
}
/** Everything the engine writes for one invoice, but its last line. */
const READ = (k: number, name: string) => ({ in: 2214, out: 187, ms: 1852, fields: { vendor: name, invoice_no: `2026-51${k - 1}`, total: "304.92", iban: "3000" } });

try {
  await seedCommittedSanctionsList(env.sql);
  { // One invoice, step by step.
    const p = await pilot({ n: 1 });
    await p.start(false); await p.until("!!document.querySelector('.lv-pp.at-on [data-f=total]')");
    ok(/304\.92/.test(await p.page.locator(".lv-pp.at-on [data-f=total]").innerText()) && /3000/.test(await p.page.locator(".lv-pp.at-on [data-f=iban]").innerText()), "the paper says what will be filed");
    await p.page.waitForTimeout(700);
    ok(await p.meter(0) === "0" && await p.meter(1) === "0" && !/tokens/.test(await p.text()) && await p.got() === 0 && await p.page.locator(".lv-l li").count() === 0, "nothing happened yet: no token, no call, no field, no step");
    p.say("ap.filed", `ap.${doc(1)}`, { doc: doc(1), key: "p-1", pages: 1, words: 96, ms: 164 }); p.say("claude.asking", `ap.read:${doc(1)}`, { role: "reader" });
    await p.until("document.querySelectorAll('.lv-l li').length === 2"); const a = await p.text();
    ok(/1 page, 96 words/.test(a) && /Claude reads the invoice/.test(a) && /Claude reads it/.test(a) && await p.meter(0) === "0" && await p.meter(1) === "1" && await p.got() === 0, `asked: one call, and no token before it ended (${a})`); await p.shot("one-read");
    p.say("claude.read", `ap.read:${doc(1)}`, READ(1, names[0]!));
    await p.until("document.querySelectorAll('.lv-pp.at-on .got').length === 4 && document.querySelector('.lv-m b').textContent === '2,401'");
    ok(await p.meter(0) === "2,401" && await p.got() === 4 && /"total": "304\.92"/.test(await p.page.locator(".lv-c").innerText()) && !(await p.page.locator(".lv-pp.at-on [data-f=tax]").getAttribute("class"))?.includes("got"), "read: its tokens, and only the fields that the answer held light up");
    ok(/1\.9 s/.test(await p.text()) && !/passed|checks out|Account known/i.test(await p.text()), "the time is the call's own; no check is claimed yet");
    p.say("ap.checks", `ap.${doc(1)}`, { doc: doc(1), passed: ["amounts_add_up", "bank_on_file"], failed: [], ms: 41 }); await p.until("document.querySelectorAll('.lv-k').length === 2");
    ok(/41 ms/.test(await p.text()) && /Amounts add up/.test(await p.text()) && !/checks out/i.test(await p.text()), "the code's checks by name with their own time; the verdict waits for the answer"); await p.shot("one-checks");
    // Another action of the same company: its events are not this invoice's.
    p.say("claude.read", `ap.read:${doc(7)}`, READ(1, "Somebody Else BV")); p.say("claude.asking", "ap.pay.AP-0099", { agent: "payer" }); p.say("ap.checks", `ap.${doc(7)}`, { doc: doc(7), passed: [], failed: ["possible_fraud"], ms: 5 }); await p.page.waitForTimeout(1_300);
    ok(await p.meter(0) === "2,401" && await p.meter(1) === "1" && !/fraud|Somebody/i.test(await p.text()) && await p.page.locator(".lv-pp .wrong").count() === 0, "another invoice's events change nothing here");
    // The Coder starts before its document is named: kept, and counted once it is.
    p.say("claude.asking", "ap.code.AP-0001", { agent: "treasury", role: "coder" }); p.say("agent.run", "ap.code.AP-0001", { agent: "treasury", in: 3000, out: 100, ms: 3450, status: "done" }); await p.page.waitForTimeout(900); const before = await p.meter(0);
    p.say("ap.received", "AP-0001", { doc: doc(1), status: "ready", ms: 6000 }); ok(before === "2,401" && await p.until("document.querySelector('.lv-m b').textContent === '5,501'") && /ledger account/.test(await p.text()) && /3\.5 s/.test(await p.text()), "the Coder's call is counted when its invoice is known, with its own time");
    p.answer(1, true); await p.until("!!document.querySelector('.lv-pp.is-ok .lv-p-st')"); ok(/It checks out/.test(await p.text()), "the answer is in: it checks out");
    ok(await p.until("!document.querySelector('dialog.lvs') && window.__out === 1 && window.__done === 1"), "the stage goes by itself, and the page behind it was drawn first");
    // Counted over the whole run: on a busy machine one question can arrive late and the next in time.
    const run = p.asks.at(-1)! - p.asks[0]!, most = Math.ceil(run / 500) + 2; ok(p.asks.length > 3 && p.asks.length <= most, `the events are asked for twice a second at most (${p.asks.length} in ${run} ms)`); await p.ctx.close();
  }
  { // Five: three beside each other, one takes the eye along, a stopped one never reads as passed.
    const p = await pilot({ n: 5 }); await p.start(true); await p.until("document.querySelectorAll('.lv-d i').length === 5"); await p.page.waitForTimeout(400);
    ok(p.filed.join() === "1,2,3,4", `four at once and no more (${p.filed.join()})`);
    p.say("ap.filed", `ap.${doc(3)}`, { doc: doc(3), key: "p-3", pages: 1, words: 90, ms: 160 }); p.say("ap.checks", `ap.${doc(3)}`, { doc: doc(3), passed: ["amounts_add_up"], failed: ["possible_fraud"], ms: 40 }); p.answer(1, true); await p.until("/Invoice 2 of 5/.test(document.querySelector('.lv-at').textContent)"); ok(true, "judged: on to the next");
    await p.page.waitForTimeout(200); ok(p.filed.join() === "1,2,3,4,5", "and the fifth goes in");
    p.answer(3, false); p.answer(2, true); await p.until("/Invoice 3 of 5/.test(document.querySelector('.lv-at').textContent) && !!document.querySelector('.lv-pp.at-on.is-stop')");
    const t = await p.text(), s = await p.page.locator(".lv-pp.at-on").innerText(); ok(/Stopped\./.test(t) && /Stopped/.test(s) && !/Fine|checks out/.test(s) && await p.page.locator('.lv-k.no').count() === 1 && await p.page.locator('.lv-pp.at-on [data-f=iban].wrong').count() === 1, `the stopped one says stopped, why, and where (${t})`); await p.shot("five-stopped");
    p.answer(4, true); await p.page.waitForTimeout(300); p.answer(5, true); ok(await p.until("!!document.querySelector('dialog.lvs.end')", 9_000), "the last screen comes when all five are judged");
    const e = await p.text(), rows = await p.page.locator(".lv-p-r").allInnerTexts(); ok(/3 fine, 1 waits for you, 1 stopped/.test(e) && rows.length === 5 && /Waits for you/.test(rows[0]!) && /Stopped/.test(rows[1]!), `what came of all five (${e})`); await p.shot("five-end");
    ok(await p.page.evaluate("document.activeElement.className") === "lv-go", "the one button has the focus"); await p.page.keyboard.press("Enter"); ok(await p.until("!document.querySelector('dialog.lvs')"), "and closes it"); await p.ctx.close();
  }
  for (const [width, height, name] of [[1440, 900, "ten"], [390, 844, "phone"]] as const) { // 29 Dec 2026: the document itself, not a drawing of it.
    const p = await pilot({ n: 10, papers: "paper-1", width, height }), at = ".lv-pp.at-on.real", first = p.items[0]!, frames: number[] = [];
    const asked: string[] = []; p.page.on("request", (r) => { if (r.url().includes("/v1/sandbox/document")) asked.push(r.url()); });
    await p.start(true); const t0 = Date.now(); ok(await p.until("document.querySelector('.lv-pp.at-on:is(.wait, .real)')", 3_000), `${name}: the sheet is empty until the paper is there, or it is there at once; no drawn one in its place`); await p.shot(`${name}-0-empty`);
    ok(await p.until(`!!document.querySelector('${at} canvas')`, 12_000), `${name}: the invoice's own PDF lies there (${Date.now() - t0} ms)`);
    const c = await p.page.evaluate(`(() => { const s = document.querySelector('${at}'), c = s.querySelector('canvas'), r = { width: s.offsetWidth, height: s.offsetHeight, left: s.getBoundingClientRect().left, right: s.getBoundingClientRect().right, bottom: s.getBoundingClientRect().bottom }, m = [...s.querySelectorAll('.pd-m')].map((x) => x.dataset.f); return { w: r.width, h: r.height, px: c.width, in: r.left >= -20 && r.right <= innerWidth + 20 && r.bottom <= innerHeight + 4, m, plain: getComputedStyle(s.querySelector('header')).visibility }; })()`) as { w: number; h: number; px: number; in: boolean; m: string[]; plain: string };
    ok(Math.abs(c.h / c.w - 297 / 210) < 0.03 && c.w > (width > 1000 ? 480 : 300) && c.px >= c.w && c.in, `${name}: a whole A4 sheet, on the screen (${Math.round(c.w)} x ${Math.round(c.h)}, ${c.px} dots)`);
    ok(["vendor", "invoice_no", "total", "iban", "issue_date", "due_date"].every((k) => c.m.includes(k)) && c.plain === "hidden", `${name}: it is known where each value stands on it (${c.m.join()})`);
    ok(await p.page.locator(".pd-m.got, .pd-m.wrong").count() === 0, `${name}: and nothing is marked before somebody said so`);
    p.say("ap.filed", `ap.${doc(1)}`, { doc: doc(1), key: first.key, pages: 1, words: 118, ms: 164 }); p.say("claude.asking", `ap.read:${doc(1)}`, { role: "reader" }); await p.until("!!document.querySelector('.lv-l .k-read')"); await p.shot(`${name}-1-reading`);
    p.say("claude.read", `ap.read:${doc(1)}`, { in: 2214, out: 187, ms: 1852, fields: { vendor: first.supplier.name, invoice_no: first.invoice_no, issue_date: first.issue_date, due_date: first.due_date, total: first.total, iban: first.account_ending } });
    ok(await p.until(`document.querySelectorAll('${at} .pd-m.got').length === 6`), `${name}: what Claude's answer held lights up on the paper`);
    p.say("ap.checks", `ap.${doc(1)}`, { doc: doc(1), passed: ["amounts_add_up", "bank_on_file", "known_supplier"], failed: [], ms: 41 }); await p.until("document.querySelectorAll('.lv-k').length > 0"); await p.shot(`${name}-2-checked`);
    if (width < 500) { const seen = await p.page.evaluate(`[...document.querySelectorAll('dialog.lvs .lv-t *')].filter((e) => !e.children.length && e.textContent.trim() && e.offsetParent && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.vh')).map((e) => e.textContent.trim())`) as string[]; ok(seen.length <= 8, `phone: one heading, one line, the tokens and the seconds, and no more (${seen.join(" / ")})`); ok(await p.page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "phone: nothing is wider than the screen"); }
    p.answer(1, true); ok(await p.until("!!document.querySelector('.lv-pp.is-ok.real .lv-p-st .lv-p-k')", 4_000), `${name}: the stamp is on it once the answer is in`); await p.shot(`${name}-3-fine`);
    const trap = p.items.findIndex((x) => x.account_ending === "4931") + 1; ok(trap > 0, `${name}: number ${trap} asks for another account`);
    for (let k = 2; k <= trap; k++) { await p.until(`[...document.querySelectorAll('.lv-d i')][${k - 1}].classList.contains('run')`, 8_000); if (k === trap) { p.say("ap.filed", `ap.${doc(k)}`, { doc: doc(k), key: p.items[k - 1]!.key, pages: 1, words: 90, ms: 160 }); p.say("ap.checks", `ap.${doc(k)}`, { doc: doc(k), passed: ["amounts_add_up"], failed: ["possible_fraud"], ms: 40 }); await p.page.waitForTimeout(700); } p.answer(k, k !== trap); frames.push(await p.page.locator("iframe").count()); }
    ok(await p.until(`!!document.querySelector('.lv-pp.at-on.is-stop.real .pd-m.wrong')`, 12_000), `${name}: the stopped one is shown as it came, its account marked`); await p.shot(`${name}-4-stopped`);
    for (let k = trap + 1; k <= 10; k++) { await p.until(`[...document.querySelectorAll('.lv-d i')][${k - 1}].classList.contains('run')`, 8_000); p.answer(k, true); frames.push(await p.page.locator("iframe").count()); }
    ok(await p.until("!!document.querySelector('dialog.lvs.end')", 25_000), `${name}: the last screen`); await p.shot(`${name}-5-end`);
    ok(Math.max(...frames) <= 1, `${name}: one frame draws them all (${Math.max(...frames)})`); ok(new Set(asked).size === asked.length && asked.length <= 10, `${name}: each paper is asked for once (${asked.length})`);
    await p.ctx.close();
  }
  { // The trap card, with the engine's own answers: the paper that is shown is the one that was filed.
    const p = await pilot({ n: 1 }), papers: string[] = [], filed: string[] = [];
    p.page.on("response", (r) => { if (r.url().includes("/v1/sandbox/document")) void r.body().then((b) => papers.push(createHash("sha256").update(b).digest("hex").slice(0, 16)), () => {}); else if (r.url().endsWith("/v1/sandbox/generate") && r.status() === 201) void r.json().then((j: { filed: { doc: string }[] }) => filed.push(...j.filed.map((f) => f.doc)), () => {}); });
    await p.page.evaluate("location.hash = '#/sandbox'"); await p.page.waitForSelector("#sm-changed_iban"); await p.page.click("#sm-changed_iban");
    ok(await p.until("!!document.querySelector('.lv-pp.at-on.real canvas')", 15_000), "a trap: its own paper is drawn"); await p.shot("trap");
    ok(await p.until("!document.querySelector('dialog.lvs') && /Caught/.test(document.querySelector('.sm-said')?.textContent ?? '')", 15_000), "and it is caught, as the engine answered"); ok(papers.length === 1 && papers.join() === filed.join(), `the paper shown is the document filed (${papers.join()} ${filed.join()})`); await p.ctx.close();
  }
  { // A paper that cannot be had: the plain sheet says what was sent, and the work goes on.
    const p = await pilot({ n: 1, papers: "paper-2" }); await p.page.route("**/v1/sandbox/document?*", (r) => r.fulfill({ status: 429, json: { error: "slower" } })); await p.start(false);
    ok(await p.until("!!document.querySelector('.lv-pp.at-on:not(.wait):not(.real) [data-f=total]')", 8_000) && (await p.page.locator(".lv-pp.at-on [data-f=total]").innerText()).length > 4, "no paper: the plain sheet stands there, never an empty one"); await p.shot("no-paper"); p.answer(1, true); ok(await p.until("window.__out === 1"), "and it is filed all the same"); await p.ctx.close();
  }
  { // Closed halfway: the work goes on, and the page is told of it.
    const p = await pilot({ n: 2, width: 390, height: 844 }); await p.start(true); await p.until("document.querySelectorAll('.lv-d i').length === 2"); await p.shot("phone-start"); ok(await p.page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "it fits a phone");
    await p.page.keyboard.press("Escape"); ok(await p.until("!document.querySelector('dialog.lvs')", 1_500) && /still reading 2\. Keep this page open/.test(await p.page.innerText(".lv-pill")), "Escape closes it, and the page says what is still being read"); p.answer(1, true); await p.until("/still reading 1/.test(document.querySelector('.lv-pill')?.textContent ?? '')"); p.answer(2, false);
    ok(await p.until("window.__done === 2 && window.__out === 2 && !document.querySelector('.lv-pill')"), "closed halfway, both are still filed and the page is drawn again"); await p.ctx.close();
  }
  { // An answer without an invoice is never a pass; a failure says the server's own words.
    const p = await pilot({ n: 1, calm: true }); await p.start(true); await p.until("!!document.querySelector('.lv-pp.at-on [data-f=total]')"); ok(await p.page.evaluate("document.querySelector('dialog.lvs').getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length") === 0, "with less motion nothing moves");
    p.answer(1, false, "quarantined"); await p.until("!!document.querySelector('dialog.lvs.end')"); ok(/1 stopped/.test(await p.text()) && !/fine/i.test(await p.text()), "what was not payable is never fine"); await p.ctx.close();
    const q = await pilot({ n: 1 }); await q.page.evaluate("window.__out = null; void liveRun({ plan: async () => { throw new Error('at most 6 packs an hour') }, file: async () => ({}), done: async () => {} }).catch((e) => { window.__out = e.message })");
    await q.until("!!document.querySelector('.lv-go')"); ok(/This did not work/.test(await q.text()) && /at most 6 packs an hour/.test(await q.text()), "refused: said in the server's own words"); await q.page.click(".lv-go"); ok(await q.until("window.__out === 'at most 6 packs an hour' && !document.querySelector('dialog.lvs')"), "and the page hears of it"); await q.ctx.close();
  }
  { // Back: the way out on a phone.
    const p = await pilot({ n: 1 }); await p.page.evaluate("location.hash = '#/sandbox'"); await p.page.waitForSelector("#sb-gen"); await p.start(true); await p.until("!!document.querySelector('dialog.lvs')"); await p.page.goBack(); ok(await p.until("!document.querySelector('dialog.lvs')", 2_000), "Back closes the stage"); await p.until("!!document.querySelector('.lv-pill')"); p.answer(1, true); await p.until("window.__out === 1"); await p.ctx.close();
  }
  ok(errors.length === 0, `no page logs an error ${errors.join(" | ").slice(0, 400)}`);
} catch (e) { failed++; console.log("FAIL ", e instanceof Error ? e.message.slice(0, 500) : e, errors.join(" | ").slice(0, 400)); }
finally { await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true }); }
console.log(failed ? `${failed} failed` : "all good");
process.exit(failed ? 1 : 0);
