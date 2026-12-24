// Saying no to a payment, and taking a request back, in Chromium (24 Dec 2026, cloud/src/consoleWithdraw.ts): two quiet
// buttons under the signing button, one confirming sentence, no passkey asked; the page then says who said it, and the
// CFO or an owner opens the invoice again. The reason is shown nowhere and markup in it does nothing. English and Dutch,
// laptop and phone, light and dark, no page wider than its screen.
// Run: npx tsx test/browser/withdraw.check.ts [screenshot dir]
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { handle } from "../../cloud/src/app.js";
import type { DB } from "../../src/db/open.js";
import { reopenBill } from "../../src/policy/withdraw.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { ORIGIN as TEST_ORIGIN, RP, testCloud } from "../support/cloud.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

let ledger: DB | undefined;
const c = testCloud({ engine: true, onLedger: (_t, db) => { ledger = db; } });
c.clock.now = new Date();
const t = await c.tenant("veldhoven-bikes", { pilot: true }), key = t.session;
await c.env.sql.run("UPDATE tenants SET name='Veldhoven Bikes' WHERE id=?", [t.id]);
await c.req("POST", "/v1/sandbox/generate", { key, body: { pack: "mixed", n: 20 } });
const phone = new FakeAuthenticator("platform"), start = await c.req("POST", "/v1/engine/passkey/start", { key });
await c.req("POST", "/v1/engine/passkey/finish", { key, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: TEST_ORIGIN, rpId: RP }) } });
type Item = { id: string; status: string; payable: boolean; total: string };
const items = async () => (await c.req("GET", "/v1/engine/invoices", { key })).json.items as Item[];
const statusOf = async (id: string) => (await items()).find((i) => i.id === id)!.status;
// The largest first: Welcome shows the four largest that wait for a signature.
const ready = (await items()).filter((i) => i.status === "ready" && i.payable).sort((a, b) => Number(b.total) - Number(a.total)).map((i) => i.id);
if (ready.length < 6) throw new Error(`only ${ready.length} ready invoices`);
const batch = ready.splice(-3), unfiled = ready.pop()!; ready.splice(3);
await c.req("POST", "/v1/engine/batch", { key, body: { invoice_ids: batch } });

const PORT = 8800 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
c.env.origin = ORIGIN; c.env.rpId = "localhost";
const asset = c.env.asset!;
c.env.asset = async (p) => (p === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : asset(p));
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const x of req) chunks.push(x as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const REASON = "Wrong supplier <img src=x onerror=alert(1)>";
const SAY = { en: { reopenable: /not final/, final: /is final/, short: /Taken back/, counted: /Rejected\s*[1-9]|[1-9]\d*\s*Rejected/, no: "Do not pay this", back: "Take back", said: /said not to pay this/, taken: /took the payment request back/, happened: /do not pay this/, unknown: /does not know who asked for this/, unchecked: /could not check it yet/ },
  nl: { reopenable: /niet definitief/, final: /is definitief/, short: /Teruggenomen/, counted: /Afgewezen\s*[1-9]|[1-9]\d*\s*Afgewezen/, no: "Betaal dit niet", back: "Terugnemen", said: /niet betaald wordt/, taken: /nam het betaalverzoek terug/, happened: /betaal dit niet/, unknown: /weet niet wie dit heeft aangevraagd/, unchecked: /nog niet controleren/ } } as const;

/** The owner's own request, as their session files it (the page's origin is not the test client's). */
const file = async (id: string) => { const e = c.env.engine!(t.id), r = await e.propose(id, undefined, undefined, t.owner); if (!r.ok) throw new Error(`${id}: ${r.reason}`); await e.sync(); };
let turn = 0, rowsSeen = 0;
for (const lang of ["en", "nl"] as const) {
  c.env.origin = TEST_ORIGIN; await c.req("POST", "/v1/company", { key, body: { language: lang } }); c.env.origin = ORIGIN;
  for (const w of [1440, 390]) for (const scheme of ["light", "dark"] as const) {
    const at = `${lang} ${w} ${scheme}`, S = SAY[lang], narrowScreen = w < 600, id = ready[turn++ % ready.length]!;
    c.clock.now = new Date();
    await file(id);
    const ctx = await browser.newContext({ viewport: { width: w, height: narrowScreen ? 844 : 900 }, colorScheme: scheme, isMobile: narrowScreen, hasTouch: narrowScreen, reducedMotion: "reduce", deviceScaleFactor: shots ? 2 : 1, locale: lang === "nl" ? "nl-NL" : "en-GB" });
    const p = await ctx.newPage(), errors: string[] = [];
    p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    p.on("pageerror", (e) => errors.push(String(e)));
    p.on("dialog", (d) => { errors.push(`a dialog: ${d.message()}`); void d.dismiss(); });
    await p.addInitScript(() => { (window as unknown as { asked: number }).asked = 0; navigator.credentials.get = async () => { (window as unknown as { asked: number }).asked++; return null; }; });
    await p.goto(`${ORIGIN}/`);
    await p.evaluate(([s, l]) => { sessionStorage.setItem("purser.cloud.session", s!); localStorage.setItem("purser.cloud.language", l!); }, [JSON.stringify({ token: key, exp: Date.now() + 9e5, slug: "veldhoven-bikes" }), lang]);
    const go = async (inv: string) => { await p.goto(`${ORIGIN}/#/invoices/${inv}`); await p.reload(); await p.waitForSelector("#pay"); await p.waitForTimeout(500); };
    const shot = async (n: string, where = "#pay") => { if (!shots) return; await p.locator(where).first().scrollIntoViewIfNeeded(); await p.screenshot({ path: join(shots, `${n}-${lang}-${w}-${scheme}.png`) }); };
    const narrow = async (n: string) => { const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(over <= 0, `${at}: ${n} is no wider than the screen (${over} px over)`); };
    const text = async (sel: string) => (await p.textContent(sel)) ?? "";

    await go(id);
    await p.waitForSelector("#pay .wd [data-act=say_no]");
    ok((await text("#pay [data-act=say_no]")).trim() === S.no && (await text("#pay [data-act=take_back]")).trim() === S.back, `${at}: both ways are offered, in the page's language`);
    const under = await p.evaluate(() => document.querySelector("#pay .btn.sign")!.getBoundingClientRect().bottom <= document.querySelector("#pay .wd")!.getBoundingClientRect().top);
    ok(under, `${at}: under the signing button`);
    ok(await p.locator("#pay .acts .btn.sign").isEnabled(), `${at}: signing is still offered`);
    ok(S.reopenable.test(await text("#pay .wd-final")), `${at}: before any press it says the no is not final`);
    await shot("1-waiting", "#pay .wd"); await narrow("the waiting payment");

    await p.click("#pay [data-act=say_no]");
    ok(await p.locator("#pay .wd-say").count() === 1 && await statusOf(id) === "waiting_cfo", `${at}: one sentence asks to confirm, and nothing happened yet`);
    ok(!(await p.isVisible("#pay [data-act=take_back]")) && (await p.evaluate(() => document.activeElement?.getAttribute("data-act"))) !== "confirm", `${at}: the two buttons make way for it, and a second Enter confirms nothing`);
    await p.fill("#pay .wd-form textarea", REASON);
    await shot("2-confirm", "#pay .wd"); await narrow("the confirmation");
    await p.click("#pay .wd-form [data-act=confirm]");
    await p.waitForSelector("#pay [data-act=reopen]");
    await p.waitForTimeout(500);
    ok(await statusOf(id) === "rejected" && S.said.test(await text("#pay")), `${at}: closed, and the card says who said it`);
    ok(S.said.test(await text(".dhead")) && S.happened.test(await text("#happened")), `${at}: so do the head and what happened`);
    ok(!/Wrong supplier/.test(await text("#view")) && (await p.evaluate(() => (window as unknown as { asked: number }).asked)) === 0, `${at}: the reason is on no page, and no passkey was asked for`);
    ok(await p.locator("#pay .btn.sign, .signbar").count() === 0, `${at}: nothing is left to sign`);
    await p.evaluate(() => scrollTo(0, 0)); if (shots) await p.screenshot({ path: join(shots, `3-closed-${lang}-${w}-${scheme}.png`) });
    await shot("4-closed-card"); await narrow("the closed payment");

    await p.click("#pay [data-act=reopen]");
    await p.waitForFunction(() => !document.querySelector("#pay [data-act=reopen]") && document.querySelector("#pay .btn.primary"));
    ok(await statusOf(id) === "ready", `${at}: opened again, it is ready to be sent for signing`);

    await file(id);
    await go(id); await p.waitForSelector("#pay [data-act=take_back]");
    await p.click("#pay [data-act=take_back]"); await p.click("#pay .wd-form [data-act=confirm]");
    await p.waitForFunction(() => !document.querySelector("#pay .wd-form") && document.querySelector("#pay .btn.primary"));
    await p.waitForTimeout(400);
    ok(await statusOf(id) === "ready" && S.taken.test(await text("#pay")), `${at}: taken back, it is ready again and the card says who took it back`);
    ok(S.taken.test(await text(".dhead")), `${at}: so does the head of its page`);
    await shot("5-taken-back"); await narrow("the request taken back");
    await p.goto(`${ORIGIN}/#/welcome`); await p.waitForSelector("#wl-lane-sign .wl-row"); await p.waitForTimeout(500);
    const row = await p.evaluate((href) => [...document.querySelectorAll(".wl-row")].find((a) => a.getAttribute("href") === href)?.textContent ?? "", `#/invoices/${id}`);
    ok(!row || S.short.test(row), `${at}: Welcome says it was taken back (${row || "not among the first rows"})`);
    if (row) rowsSeen++;
    await shot("9-welcome", "#wl-lane-sign"); await narrow("Welcome");
    await p.goto(`${ORIGIN}/#/register`); await p.waitForSelector(".vx-figs"); await p.waitForTimeout(300);
    const counted = await p.evaluate(() => document.querySelector(".vx-figs")!.textContent ?? "");
    ok(S.counted.test(counted), `${at}: Approvals counts the no as rejected (${counted})`);
    await shot("10-approvals", ".vx-figs"); await narrow("Approvals");
    const held = (await items()).find((i) => i.status === "needs_review" || i.status === "blocked")!.id;
    await p.goto(`${ORIGIN}/#/invoices/${held}`); await p.waitForSelector("#ways .ways-final");
    ok(S.final.test(await text("#ways .ways-final")), `${at}: on a held invoice it says, before any press, that the no is final`);
    await shot("11-held", "#ways"); await narrow("the held invoice");

    // The batch was filed by the owner's session, so its filer is known; this one Purser filed by itself.
    const other = unfiled, e = c.env.engine!(t.id), anon = await e.propose(other); if (!anon.ok) throw new Error(anon.reason); await e.sync();
    await go(other); await p.waitForSelector("#pay .wd-who");
    ok(S.unknown.test(await text("#pay .wd-who")) && await p.locator("#pay [data-act=take_back]").count() === 0, `${at}: a request nobody is on record for says so, and is not taken back`);
    await shot("7-unknown", "#pay .wd"); await narrow("the unknown filer");
await e.withdrawRequest(anon.proposal.id, { as: "no", by: "Owner", by_id: t.owner, may_refuse: true });
    // Opened again and never checked (the process stopped): the page does not say it was.
    reopenBill(ledger!, other, { by: "Owner", by_id: t.owner }); await e.sync();
    await go(other); await p.waitForSelector("#pay [data-act=reopen]");
    ok(S.unchecked.test(await text("#pay")) && await p.locator("#ways").count() === 0, `${at}: opened again and not checked, it says so and nothing else`);
    await shot("8-unchecked"); await narrow("the unchecked invoice");
    await p.click("#pay [data-act=reopen]"); await p.waitForFunction(() => !document.querySelector("#pay [data-act=reopen]"));
    ok(await statusOf(other) === "ready", `${at}: checked now, it is ready`);

    await go(batch[0]!); await p.waitForSelector("#pay [data-act=say_no]"); await p.click("#pay [data-act=say_no]");
    ok(/\b3\b/.test(await text("#pay .wd-say")), `${at}: for a line of a batch it says how many payments go with it`);
    await shot("6-batch", "#pay .wd");
    ok(errors.length === 0, `${at}: no page errors${errors.length ? ` (${errors.slice(0, 3).join(" | ")})` : ""}`);
    await ctx.close();
  }
}
ok(rowsSeen > 0, `Welcome showed the invoice taken back in ${rowsSeen} walks`);
await browser.close(); server.close(); c.close();
console.log(failed ? `\nwithdraw check: ${failed} problem(s)` : "\nwithdraw check: all passed");
process.exit(failed ? 1 : 0);
