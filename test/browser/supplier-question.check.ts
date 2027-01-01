// The question to a supplier in Chromium (31 Dec 2026, cloud/src/consoleQuestion.ts; docs/supplier-questions.md): a stopped
// invoice with its paper and the finished mail, the same card once it was asked, the later invoice beside the first one,
// the one press that ends the old one, and Home's closed line. Dutch and English, light and dark, 1280 and 390 x 664, no
// page wider than its screen, and the whole way with the keyboard alone. Made-up supplier and amounts. The refusals one by
// one: test/supplier-question.test.ts, test/supplier-question-cloud.test.ts. Run: npx tsx test/browser/supplier-question.check.ts [screenshot dir]
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { chromium } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { pdfOf } from "../fakes/pdf.js";
import { listedSession, testCloud, ORIGIN as TEST_ORIGIN, RP, stepUpHeaders } from "../support/cloud.js";

const shots = process.argv[2] ?? "", only = process.argv[3] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const c = testCloud({ engine: true });
c.clock.now = new Date();
const t = await c.tenant("noord-buiten", { pilot: true });
await c.env.sql.run("UPDATE tenants SET name = 'Noord Buiten B.V.' WHERE id = ?", [t.id]);
await c.env.sql.run("UPDATE users SET display_name = 'Test Eigenaar' WHERE id = ?", [t.owner]);
const day = (add: number) => { const [y, m, d] = new Date(Date.now() + add * 86_400_000).toISOString().slice(0, 10).split("-"); return `${d}-${m}-${y}`; };
const two = (n: number) => n.toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
/** A day later in each round: what an earlier one left behind is an older bill, and no corrected one of this. */
let issued = -12;
const bill = (no: string, net: number, extra = 0, foot = "") => [
  "Bergtex Textil GmbH", "Textilweg 4, 72760 Reutlingen", "Btw-nr. DE123456789", "FACTUUR", "Aan: Noord Buiten B.V.", `Factuurnummer: ${no}`, `Factuurdatum: ${day(issued)}`, `Vervaldatum: ${day(24)}`,
  `Subtotaal € ${two(net)}`, `BTW 19% € ${two(net * 0.19)}`, `Totaal € ${two(net * 1.19 + extra)}`, "IBAN DE89 3704 0044 0532 0130 00", "BIC COBADEFFXXX", `Betalingskenmerk: ${no}`, ...(foot ? [foot] : [])].join("\n");
let key = t.session;
type Seen = { id: string; status: string; findings: { code: string; level: string }[] };
const upload = async (text: string) => {
  const r = await c.req("POST", "/v1/engine/documents", { key, headers: { origin: c.env.origin }, body: { filename: "factuur.pdf", base64: Buffer.from(await pdfOf(text)).toString("base64") } });
  if (!r.json.invoice) throw new Error(`upload: ${r.status} ${JSON.stringify(r.json)}`);
  await c.env.engine!(t.id).sync();
  return r.json.invoice as Seen;
};
const inv = async (id: string) => ((await c.req("GET", "/v1/engine/invoices", { key })).json.items as Seen[]).find((i) => i.id === id)!;
const rows = (id: string) => c.env.sql.all<{ n: number; lang: string; closed_at: string | null }>("SELECT n, lang, closed_at FROM supplier_questions WHERE tenant_id = ? AND invoice_id = ? ORDER BY n", [t.id, id]);

const PORT = 8990 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
c.env.origin = ORIGIN; c.env.rpId = "localhost";
const asset = c.env.asset!;
c.env.asset = async (p) => (p === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : asset(p));
const acts: string[] = [];
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const x of req) chunks.push(x as Buffer);
  c.clock.now = new Date();
  if (req.method === "POST" && /\/(question|do-not-pay|hold-cleared|pay|approve)$/.test(req.url!)) acts.push(req.url!.split("/").pop()!);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});

let n = 110;
for (const [w, scheme, lang] of [[1280, "light", "nl"], [390, "light", "nl"], [1280, "dark", "nl"], [390, "dark", "nl"], [1280, "light", "en"], [390, "light", "en"]] as const) {
  const at = `${w} ${scheme} ${lang}`, small = w < 600, nl = lang === "nl", say = (a: string, b: string) => (nl ? a : b);
  if (only && !at.includes(only)) continue;
  c.clock.now = new Date(); key = await listedSession(c, { tenantId: t.id, userId: t.owner, role: "owner" });
  await c.env.sql.run("DELETE FROM supplier_questions WHERE tenant_id = ?", [t.id]);
  const ctx = await browser.newContext({ viewport: { width: w, height: small ? 664 : 900 }, colorScheme: scheme, isMobile: small, hasTouch: small, reducedMotion: "reduce", deviceScaleFactor: shots ? 2 : 1 });
  const p = await ctx.newPage(), errors: string[] = [];
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  p.on("pageerror", (e) => errors.push(String(e)));
  const shot = async (name: string, sel?: string, full = false) => { if (sel) await p.locator(sel).first().evaluate((e) => { e.scrollIntoView({ block: "start" }); scrollBy(0, -76); }); await p.waitForTimeout(250); if (shots) await p.screenshot({ path: join(shots, `${name}-${w}-${scheme}-${lang}.png`), fullPage: full }); };
  const narrow = async (what: string) => { const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(over <= 0, `${at}: ${what} is no wider than the screen (${over})`); };
  const words = async (sel: string) => ((await p.locator(sel).first().innerText()) ?? "").replace(/\s+/g, " ").trim();
  const open = async (hash: string, sel: string) => { await p.goto(`${ORIGIN}/#/${hash}`); await p.reload(); await p.waitForSelector(sel, { timeout: 30_000 }); await p.waitForTimeout(400); };
  /** Tabs until the element has the focus: nothing else is pressed. */
  const tabTo = async (sel: string) => { for (let i = 0; i < 120; i++) { if (await p.evaluate((s) => !!document.activeElement?.matches(s), sel)) return true; await p.keyboard.press("Tab"); } return false; };
  const fits = async (what: string) => {
    const bad = await p.evaluate(() => ({
      low: [...document.querySelectorAll<HTMLElement>("#ask button, #ask summary, #ask a.btn")].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 43.5).map((e) => e.textContent),
      tiny: [...document.querySelectorAll<HTMLElement>("#ask *")].filter((e) => e.offsetParent && [...e.childNodes].some((x) => x.nodeType === 3 && x.textContent!.trim()) && parseFloat(getComputedStyle(e).fontSize) < 14.5).map((e) => e.textContent),
      empty: /undefined|NaN|\{\w+\}|\bnull\b/.test(document.querySelector("#ask")?.textContent ?? ""),
    }));
    ok(!bad.low.length && !bad.tiny.length && !bad.empty, `${at}: ${what}: controls of 44 px, no words under 14.5 px, no empty words ${JSON.stringify(bad)}`);
  };
  await p.goto(`${ORIGIN}/`);
  await p.evaluate(([s, l]) => { sessionStorage.setItem("purser.cloud.session", s!); localStorage.setItem("purser.cloud.language", l!); }, [JSON.stringify({ token: key, exp: Date.now() + 9e5, slug: "noord-buiten" }), lang]);

  // 1. The stopped invoice, its paper, and the finished mail.
  issued++;
  const no = `BTX-2026-${++n}`, net = 1200 + n, old = await upload(bill(no, net, 35));
  ok(old.status === "blocked" && old.findings.some((f) => f.code === "sum_mismatch"), `${at}: ${old.id} is stopped for its total (${old.findings.map((f) => f.code).join(", ")})`);
  await open(`invoices/${old.id}`, "#ask:not([hidden]) .sq-t");
  ok((await words("#ask .sq-h")) === say("De bedragen kloppen niet: € 35,00 te veel.", "The amounts do not add up: €35.00 too much."), `${at}: ${await words("#ask .sq-h")}`);
  const href = decodeURIComponent((await p.getAttribute("#ask a.btn.primary", "href"))!), typed = await p.inputValue("#ask .sq-t");
  ok(href.startsWith(`mailto:?subject=${say("Factuur", "Invoice")} ${no}`) && href.includes(typed) && !/DE89|IBAN|https?:|@/.test(href), `${at}: the mail has no address, account or link: ${href.slice(0, 90)}`);
  await p.locator("#ask .sq-l", { hasText: say("English", "Nederlands") }).click();
  ok((await p.inputValue("#ask .sq-t")).startsWith(say("Hello,", "Hallo,")), `${at}: the mail in the other language, one press away`);
  await p.locator("#ask .sq-l", { hasText: say("Nederlands", "English") }).click();
  await narrow("the mail"); await fits("the mail"); await shot("1-mail", "#ask"); await p.locator("#as-received").scrollIntoViewIfNeeded(); await p.waitForSelector(".docv canvas", { timeout: 15_000 }).catch(() => undefined); await p.waitForTimeout(1800); await p.evaluate(() => { scrollTo(0, 0); }); await shot("1-whole", undefined, true);

  // 2. "I asked it", with the keyboard alone.
  acts.length = 0; await p.evaluate(() => { (document.activeElement as HTMLElement)?.blur(); scrollTo(0, 0); });
  ok(await tabTo("#ask [data-act=asked]"), `${at}: "${say("Ik heb het gevraagd", "I asked it")}" is reached with Tab`);
  await p.keyboard.press("Enter"); await p.waitForSelector("#ask [data-act=close]");
  ok(acts.join() === "question" && (await rows(old.id)).length === 1 && (await rows(old.id))[0]!.lang === lang && (await inv(old.id)).status === "blocked", `${at}: one row, and the invoice is as it was: ${await words("#ask .sq-head")}`);
  ok(await p.evaluate(() => document.activeElement?.classList.contains("sq-h")), `${at}: the focus is on what is said now`);
  ok(!(await p.$("#ask .sq-t")), `${at}: no second mail before its day`);
  await narrow("the wait"); await fits("the wait"); await shot("2-waits", "#ways");
  if (w === 1280 && scheme === "light") {
    await c.env.sql.run("UPDATE supplier_questions SET ask_again_on = '2026-01-05' WHERE tenant_id = ?", [t.id]);
    await open(`invoices/${old.id}`, "#ask .sq-t"); ok((await words("#ask .sq-head")).includes(say("Nog geen antwoord. Dit is een kortere tweede mail.", "No answer yet. This is a shorter second mail.")), `${at}: on its day: ${await words("#ask .sq-head")}`); await shot("2-second");
    // Asked twice and nothing came: there is no third mail, and the way to the supplier's own page.
    await p.click("#ask [data-act=asked]"); await p.waitForFunction(() => !document.querySelector("#ask .sq-t")); await c.env.sql.run("UPDATE supplier_questions SET ask_again_on = '2026-01-05' WHERE tenant_id = ?", [t.id]);
    // Another invoice of the same supplier, under another number: a person may point at it, and it is never called the answer.
    const next = await upload(bill(`BTX-2026-${n + 300}`, net + 30, 35)); await open(`invoices/${old.id}`, "#ask .sq-more"); await p.waitForFunction(() => /suppliers\/./.test(document.querySelector("#ask .acts a")?.getAttribute("href") ?? ""));
    ok((await words("#ask .sq-h")) === say("Twee keer gevraagd, geen antwoord. Bel de leverancier.", "Asked twice, no answer. Call the supplier.") && !(await p.$("#ask .sq-t")), `${at}: ${await words("#ask .sq-h")}`); await shot("2-call", "#ask");
    await p.click("#ask .sq-more summary"); await p.click("#ask .sq-more .sq-q"); await p.waitForSelector("#ask .sq-more .sq-two");
    ok((await words("#ask .sq-more .sq-two")).includes(next.id) && !(await p.$("#ask [data-act=replace]")), `${at}: pointed at by hand, still wrong, so nothing to replace: ${await words("#ask .sq-more .sq-two")}`); await narrow("other invoices"); await fits("other invoices"); await shot("2-others", "#ask");
    await c.req("POST", `/v1/engine/invoices/${next.id}/do-not-pay`, { key, headers: { origin: ORIGIN }, body: { reason: "not ours" } });
    await c.env.sql.run("DELETE FROM supplier_questions WHERE tenant_id = ? AND n = 2", [t.id]); await c.env.sql.run("UPDATE supplier_questions SET ask_again_on = '2099-01-05' WHERE tenant_id = ?", [t.id]);
  }

  // 3. The corrected one comes in: it says so on its own page, and the first one shows both.
  const right = await upload(bill(no, net, 0, "Verbeterde factuur"));
  await open(`invoices/${right.id}`, "#ways .lead a");
  ok((await words("#ways .lead")) === say(`Dit lijkt het antwoord op je vraag over ${old.id}. Vergelijk ze.`, `This looks like the answer to your question about ${old.id}. Compare the two.`), `${at}: ${await words("#ways .lead")}`);
  await narrow("the new invoice"); await shot("3-new", "#ways");
  ok(await tabTo("#ways .lead a"), `${at}: the way to the old one is reached with Tab`); await p.keyboard.press("Enter");
  await p.waitForSelector("#ask .sq-two"); await p.waitForTimeout(400);
  ok((await words("#ask .sq-two")).toLowerCase().includes(say("klopt nu", "fits now")) && (await words("#ask .sq-foot .sq-own")).length > 40, `${at}: side by side: ${await words("#ask .sq-two")}`);
  const cut = await p.$$eval("#ask .sq-side > *", (l) => l.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent)); ok(!cut.length, `${at}: every amount and number fits its paper ${JSON.stringify(cut)}`);
  await narrow("side by side"); await fits("side by side"); await shot("3-side", "#ask");

  // The wrong total once more, without its parts: nobody could check it, so it does not fit and there is nothing to press.
  if (w === 1280 || lang === "nl") {
    const no2 = `BTX-2026-${n + 200}`, first = await upload(bill(no2, net + 20, 35)); await c.req("POST", `/v1/invoices/${first.id}/question`, { key, headers: { origin: ORIGIN }, body: { act: "asked", lang } });
    const bare = await upload(bill(no2, net + 20, 35, "Nog een keer").split("\n").filter((l) => !/^(?:Subtotaal|BTW 19%)/.test(l)).join("\n")); await open(`invoices/${first.id}`, "#ask .sq-two");
    const side = await words("#ask .sq-two .sq-side:last-child"); ok(side.includes(bare.id) && side.includes(say("Niet nagekeken", "Not checked")) && !side.includes(say("Klopt nu", "Fits now")) && !(await p.$("#ask [data-act=replace]")), `${at}: not checked, and no button: ${side} ${await words("#ask .sq-foot")}`);
    await narrow("not checked"); await fits("not checked"); await shot("3-unsure", "#ask");
    await c.req("POST", `/v1/engine/invoices/${bare.id}/do-not-pay`, { key, headers: { origin: ORIGIN }, body: { reason: "not ours" } });
    // The day came, and meanwhile the supplier's agent corrects it: nothing to send, and the page does not say there is.
    await c.env.sql.run("UPDATE supplier_questions SET ask_again_on = '2026-01-05' WHERE tenant_id = ? AND invoice_id = ?", [t.id, first.id]);
    await c.env.sql.run("INSERT INTO a2a_corrections (tenant_id, id, counterparty, old_task_id, old_invoice_id, new_task_id, reason, created_at) VALUES (?, 'cor_b', 'ben', 'tsk_a', ?, 'tsk_b', 'x', ?)", [t.id, first.id, new Date().toISOString()]);
    await open(`invoices/${first.id}`, "#ask .sq-h"); ok((await words("#ask .sq-h")) === say("Per mail valt er niets meer te vragen.", "Nothing more to ask by mail.") && !(await p.$("#ask .sq-t")), `${at}: nothing more to ask: ${await words("#ask .sq-head")}`); await narrow("nothing to ask"); await fits("nothing to ask"); await shot("2-nothing", "#ways");
    await c.env.sql.run("DELETE FROM a2a_corrections WHERE id = 'cor_b'", []); await c.env.sql.run("DELETE FROM supplier_questions WHERE tenant_id = ? AND invoice_id = ?", [t.id, first.id]);
    await c.req("POST", `/v1/engine/invoices/${first.id}/do-not-pay`, { key, headers: { origin: ORIGIN }, body: { reason: "not ours" } });
  }

  // 4. Home: one closed line, a second supplier due beside it.
  const late = await upload(bill(`BTX-2026-${n + 500}`, net + 50, 35));
  await c.req("POST", `/v1/invoices/${late.id}/question`, { key, headers: { origin: ORIGIN }, body: { act: "asked", lang } });
  await c.env.sql.run("UPDATE supplier_questions SET ask_again_on = '2026-01-05' WHERE tenant_id = ? AND invoice_id = ?", [t.id, late.id]);
  await open("overview", "#td-question");
  const line = await words("#td-question > summary");
  ok(line === say("Er is een antwoord op je vraag. 1 leverancier heeft nog niet geantwoord", "An answer to your question came in. 1 supplier has not answered yet") && !(await p.locator("#td-question .td-list").isVisible()), `${at}: Home: ${line}`);
  await narrow("Home"); await p.locator("#td-question").evaluate((e) => e.scrollIntoView({ block: "center" })); await shot("4-home");
  await p.click("#td-question > summary"); ok((await p.locator("#td-question .td-m").count()) === 2, `${at}: opened, two invoices with a link each: ${await words("#td-question .td-list")}`); await narrow("Home, opened"); await shot("4-home-open");

  // 5. The one press: the old one ends, the new one waits for an owner; nothing is paid.
  await open(`invoices/${old.id}`, "#ask .sq-two"); acts.length = 0;
  await tabTo("#ask [data-act=replace]"); await p.keyboard.press("Enter");
  await p.waitForFunction((id) => location.hash.endsWith(id), right.id, { timeout: 20_000 }); await p.waitForSelector("#ways [data-act=clear_hold]", { timeout: 20_000 }); await p.waitForTimeout(400);
  const [a, b] = [await inv(old.id), await inv(right.id)];
  ok(acts.join() === "do-not-pay" && a.status === "rejected" && b.status === "needs_review" && b.findings.some((f) => f.code === "rejected_before"), `${at}: one request; the old one is ${a.status}, the new one ${b.status}`);
  await narrow("the new invoice after it"); await shot("5-after", "#ways");
  await open("overview", "#td-question"); ok(!(await words("#td-question > summary")).includes(say("antwoord op je vraag", "answer to your question")), `${at}: Home does not tell of it any more: ${await words("#td-question > summary")}`);

  // A field that is missing: correcting comes first, and the mail waits in a closed line.
  const lacks = await upload(bill(`BTX-2026-${n + 700}`, net + 70).replace("Subtotaal €", "Subtotaal").replace(/BTW 19% € /, "BTW 19% ").replace(/Totaal € /, "Totaal ").replace(/€/g, ""));
  if (lacks.findings.some((f) => f.code === "missing_fields")) { await open(`invoices/${lacks.id}`, "#ways"); await p.waitForTimeout(500); if (await p.$("#ask summary")) { ok(!(await p.locator("#ask .sq-t").isVisible()), `${at}: a missing field: the mail is a closed line`); await narrow("a missing field"); await shot("6-missing", "#ways"); } else console.log(`      ${at}: no mail for ${lacks.findings.map((f) => `${f.code} ${f.level}`).join(", ")}`); }
  // The better one comes under another number and is ready: no check calls it a copy, so the page says that it is there, and sends no second mail.
  const first = await upload(bill(`BTX-2026-${n + 800}`, net * 2, 35)); await c.req("POST", `/v1/invoices/${first.id}/question`, { key, headers: { origin: ORIGIN }, body: { act: "asked", lang } }); await new Promise((r) => setTimeout(r, 30));
  const went = await upload(bill(`BTX-2026-${n + 900}`, net * 2)); await c.env.sql.run("UPDATE supplier_questions SET ask_again_on = '2026-01-05' WHERE tenant_id = ? AND invoice_id = ?", [t.id, first.id]); await open(`invoices/${first.id}`, "#ask .sq-h");
  const more = await words("#ask .sq-more[open]"); ok(went.status === "ready" && (await words("#ask .sq-h")) === say("Er is nog een factuur van deze leverancier.", "There is another invoice of this supplier.") && !(await p.$("#ask .sq-t")) && more.includes(`BTX-2026-${n + 900}`) && more.includes(say("Klaar om te betalen", "Ready to pay")), `${at}: another number, ${went.status}: ${await words("#ask .sq-head")} | ${more}`);
  await p.waitForSelector(".who-b"); ok((await words(".who-b")) === say("Nu ben jij aan zet.", "It is your turn."), `${at}: ${await words(".who-b")}`); await narrow("another number"); await fits("another number"); await shot("7-another", "#ask");
  // Two that may each be it, in a company where nobody made an approval key yet: the sentence stands above the first passkey, and still when that was made and the button signs.
  if (w === 390 && lang === "en") {
    const twin = await upload(bill(`BTX-2026-${n + 950}`, net * 3));
    const both = async (when: string) => { const t = (await p.$("#two-bills")) ? await words("#two-bills") : "", above = await p.evaluate(() => { const x = document.querySelector("#two-bills"), y = [...document.querySelectorAll("#pay .btn")].find((b) => !x?.contains(b)); return !!x && (!y || !!(x.compareDocumentPosition(y) & 4)); }); ok(t.includes(twin.id) && /corrected AP-\d+/.test(t) && above, `${at}: ${when}: ${t}`); };
    await open(`invoices/${went.id}`, "#two-bills"); await both("before any passkey"); await shot("8-two", "#pay"); await p.locator("#pay .acts .btn.primary").first().click(); await p.waitForSelector("#pay .btn.sign"); await p.waitForTimeout(700); await both("asked for, the first passkey is next"); await narrow("the first passkey");
    // The key is made on this program's own address, which a browser at localhost cannot sign for: by the test, as the person's phone would.
    { const here = [c.env.origin, c.env.rpId] as const, phone = new FakeAuthenticator("platform"); c.env.origin = TEST_ORIGIN; c.env.rpId = RP; const s = await c.req("POST", "/v1/engine/passkey/start", { key, headers: await stepUpHeaders(c, key, t.ownerPasskey) }), f = await c.req("POST", "/v1/engine/passkey/finish", { key, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: TEST_ORIGIN, rpId: RP }) } }); [c.env.origin, c.env.rpId] = here; ok(f.status < 300, `${at}: the first passkey was made (${f.status})`); }
    await open(`invoices/${went.id}`, "#pay .btn.sign"); ok(!/Set up/.test(await words("#pay .btn.sign")), `${at}: the button signs: ${await words("#pay .btn.sign")}`); await both("the passkey is there, and the button signs"); await shot("8-signs", "#pay");
  }
  ok(!errors.length, `${at}: no error in the browser (${errors.join(" | ").slice(0, 300)})`);
  await ctx.close();
}
await browser.close(); server.close(); c.close();
console.log(failed ? `${failed} FAILED` : "all well");
process.exit(failed ? 1 : 0);
