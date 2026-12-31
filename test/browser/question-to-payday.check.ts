// One wrong invoice in Chromium, from the day it comes in to its payment, on the program a person starts on their own computer
// (npm run local, scripts/local.ts): its own process, engine and files, the passkey of a virtual authenticator, nothing on the
// network. It is stopped and says who said what; the mail to its supplier; "I asked it", after which the last line, Home and
// the payment day all say that the supplier has it; the right one beside the old one; the one press; an owner carries on with
// the passkey; the payment day, one batch, one signature, paid once. After every step the words of the screens are held
// against each other. The ways it goes wrong: test/question-to-payday.test.ts. Practice invoices, test money.
// With FILM_DIR it keeps the frames of a short film (scripts/film/walk.ts makes it).
// Run: npx tsx test/browser/question-to-payday.check.ts [screenshot dir] [nl|en] [390 or 1280] [light|dark] (CHECK_SLOW=2 on a busy machine)
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { sandboxPdf } from "../../src/engine/sandboxDocs.js";
import { netOf, SUPPLIERS, vatOf, type SandboxInvoice } from "../../src/sandbox/generator.js";
import { inScript } from "../support/inScript.js";
import { onWelcome } from "./pilotEnter.js";
import { film } from "./support/film.js";

const shots = process.argv[2] ?? "", lang = process.argv[3] === "en" ? "en" : "nl", nl = lang === "nl", width = Number(process.argv[4] ?? 1280), scheme = process.argv[5] === "dark" ? "dark" as const : "light" as const, small = width < 600, SLOW = Number(process.env.CHECK_SLOW ?? 1);
if (shots) mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), "purser-way-")), PORT = 11_400 + Math.floor(Math.random() * 90), at = `http://localhost:${PORT}`, say = (a: string, b: string) => (nl ? a : b);
let failed = 0; const errors: string[] = [], ok = (c: unknown, what: string): void => { if (c) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const child = spawn(process.execPath, ["--require", `${process.cwd()}/test/support/no-network.cjs`, "--import", "tsx", "scripts/local.ts", "--data", dir, "--no-open", "--port", String(PORT)], { env: { PATH: process.env.PATH, HOME: dir, LANG: nl ? "nl_NL.UTF-8" : "en_GB.UTF-8" }, stdio: ["ignore", "pipe", "pipe"] });
let said = ""; for (const s of [child.stdout, child.stderr]) s.on("data", (b: Buffer) => { said += b.toString(); });
const link = await (async () => { for (const t = Date.now(); Date.now() - t < 90_000 * SLOW && child.exitCode === null;) { const m = /this computer: (\S+)/.exec(said); if (m) return m[1]!; await new Promise((r) => setTimeout(r, 100)); } throw new Error(`it did not start:\n${said}`); })();

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const ctx = await browser.newContext({ viewport: { width, height: small ? 664 : 760 }, locale: nl ? "nl-NL" : "en-GB", timezoneId: "Europe/Amsterdam", colorScheme: scheme, isMobile: small, hasTouch: small, reducedMotion: "reduce", deviceScaleFactor: shots || process.env.FILM_DIR ? 2 : 1 }), page = await ctx.newPage(), elsewhere = new Set<string>();
page.setDefaultTimeout(25_000 * SLOW); page.on("pageerror", (e) => errors.push(String(e))); page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
page.on("request", (r) => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && u.host !== `localhost:${PORT}`) elsewhere.add(u.host); });
const cdp = await ctx.newCDPSession(page); await cdp.send("WebAuthn.enable"); await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
const reel = film(page, process.env.FILM_DIR ?? "");

const words = async (s: string): Promise<string> => (await page.locator(s).first().innerText()).replace(/\s+/g, " ").trim(), all = async (s: string): Promise<string[]> => (await page.locator(s).allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim());
const js = async <T>(code: string): Promise<T> => page.evaluate(`(async()=>{${code}})()`);
const shot = async (name: string, of?: string): Promise<void> => { if (!shots) return; if (of) { await page.locator(of).first().evaluate((e) => { e.scrollIntoView({ block: "start" }); scrollBy(0, -84); }); } await page.waitForTimeout(350); await page.screenshot({ path: join(shots, `${name}-${width}-${scheme}-${lang}.png`) }); };
/** Opens a page and waits until it is quiet: what is asked for after the page stands is part of what it says. */
const to = async (hash: string, s: string): Promise<void> => { await js(`if(location.hash===${inScript(hash)})route();else location.hash=${inScript(hash)}`); await page.waitForTimeout(200); await page.waitForSelector(s); await quiet(); await page.waitForTimeout(500); };
/** Nothing asked for any more, or five seconds: the page looks for news by itself now and then. */
async function quiet(): Promise<void> { await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined); }
const fits = async (what: string): Promise<void> => { const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(over <= 0, `${what}: no wider than the screen (${over})`); ok(!/undefined|\bNaN\b|\{\w+\}|\[object/.test(await page.innerText("#view")), `${what}: no empty words`); };
const day = (add: number): string => new Date(Date.now() + add * 86_400_000).toISOString().slice(0, 10);
type Inv = { id: string; status: string; findings: { code: string }[] };
/** A practice invoice as its own PDF, handed in as an upload is. `total`: what it prints as its total when that is wrong. */
const upload = async (supplier: string, no: string, lines: SandboxInvoice["lines"], due: number, over = 0, pct = 19, issued = -4): Promise<Inv> => {
  const s = SUPPLIERS.find((x) => x.name.startsWith(supplier))!, net = netOf(lines);
  const i = { key: no, scenario: "clean", fraud: false, supplier: s, doc: "invoice", invoiceNo: no, issueDate: day(issued), dueDate: day(due), currency: "EUR", lines, vat: { case: pct ? "standard" : "reverse_charge", pct }, printedTotalCents: over ? net + vatOf(net, pct) + over : null, note: null, email: { fromName: s.name, from: "x@y.example", subject: no, body: "", auth: "pass" }, expect: { held: false, why: "" } } as unknown as SandboxInvoice;
  const pdf = (await sandboxPdf(i, say("Mijn bedrijf", "My company"))).toString("base64");
  const r = await js<{ invoice: Inv }>(`const r=await api('/v1/engine/documents',{method:'POST',body:{filename:${inScript(`${no}.pdf`)},base64:${inScript(pdf)}}});await engineCall('/v1/engine/sync',{method:'POST'});engineStale();return r`);
  return r.invoice;
};
const invoice = async (id: string): Promise<Inv & { proposal: { id: string } | null }> => js(`return (await api('/v1/engine/invoices')).items.find((x)=>x.id===${inScript(id)})`);
/** Home, the payment day and the invoice's own last line, of one invoice: which group it stands in, and whose turn it is. */
const stands = async (id: string): Promise<{ turn: string; home: string; payday: string }> => {
  await to(`#/invoices/${id}`, "#view .dhead"); await page.waitForSelector(".whos", { state: "attached" }); const turn = await js<string>("return (document.querySelector('.who-b')||{}).textContent||''");
  await to("#/payday", ".pday"); const payday = await js<string>(`const a=document.querySelector('.pday a.pday-n[href$=${inScript(id)}]');if(!a)return '';const g=a.closest('section');return g.className==='pday-paper'?'now':g.id.replace('pday-','')`);
  await to("#/overview", "#view h1"); await page.waitForTimeout(400);
  // What the agents did (claude-work) is a log of the past, not a list of what waits.
  const home = await js<string>(`for(const x of document.querySelectorAll('#view details'))x.open=true;const l=[...document.querySelectorAll('#view a[href*=${inScript(id)}]')];return [...new Set(l.map((a)=>{const d=a.closest('details'),s=a.closest('.sg-page,.td-sheet');return d?d.id||(d.querySelector('[id]')||{}).id||d.querySelector('summary').textContent:s?'stage':'?'}))].filter((x)=>x!=='claude-work').sort().join()`);
  return { turn, home, payday };
};

try {
  await page.goto(link); await page.waitForSelector("#terms-ok, .wg h1"); await onWelcome(page, { ten: false });
  await js("localStorage.setItem('purser.cloud.language','" + lang + "')"); await page.reload(); await page.waitForSelector(".wg h1");
  await page.click("#wl-face"); await page.waitForSelector("dialog.pkdlg[open]"); await page.check("#privacy-ok"); await page.click("#pk-first"); await page.waitForSelector("dialog.pkdlg", { state: "detached" }); await page.waitForTimeout(900);
  // Two other bills that are right, so that the payment day has a run; then the wrong one: 35 euros more than its lines and VAT make.
  const good = [await upload("Bergtex", "BER-2026-4955", [{ description: SUPPLIERS[0]!.items[0]!.description, qty: 40, unitCents: 520 }], 2), await upload("Stockline", "STO-2026-5194", [{ description: "Data licence, one month", qty: 1, unitCents: 24_000 }], 1, 0, 0)];
  const LINES = [{ description: SUPPLIERS[0]!.items[0]!.description, qty: 72, unitCents: 850 }];
  const old = await upload("Bergtex", "BER-2026-5120", LINES, 3, 3_500, 19, -3);
  console.log(`      ${[...good, old].map((i) => `${i.id} ${i.status} ${i.findings.map((f) => f.code).join("+")}`).join(", ")}`);
  ok(old.status === "blocked" && old.findings.some((f) => f.code === "sum_mismatch"), "the wrong one is stopped for its total"); ok(good.every((g) => g.status === "ready"), "the two right ones are ready");

  // 1. Stopped: who said what, and a person's turn.
  let s = await stands(old.id); ok(s.turn === say("Nu ben jij aan zet.", "It is your turn.") && s.payday === "first" && /stage|td-held/.test(s.home), `stopped: ${JSON.stringify(s)}`);
  await to(`#/invoices/${old.id}`, "#ask:not([hidden]) .sq-t"); await page.waitForSelector(".docv canvas, .docv iframe").catch(() => undefined); await page.waitForTimeout(1_500); await fits("stopped"); await page.evaluate(() => { scrollTo(0, 0); }); await shot("1-stopped"); await reel.still("stopped", 0.6);
  await reel.scroll(".whos"); await shot("1-said", ".whos"); ok((await all(".whos li")).some((l) => l.includes(say("De bedragen kloppen niet.", "The amounts don't add up."))), `who said what: ${(await all(".whos li")).join(" | ")}`);

  // 2. The question: the mail to send, then "I asked it".
  await reel.still("mail", 0.2); await reel.scroll("#ask"); await shot("2-mail", "#ask"); ok((await words("#ask .sq-h")).includes("35,00") || (await words("#ask .sq-h")).includes("35.00"), await words("#ask .sq-h"));
  await reel.press("#ask [data-act=asked]"); await page.click("#ask [data-act=asked]"); await page.waitForSelector("#ask [data-act=close]"); await quiet(); await page.waitForTimeout(400); ok((await words(".who-b")).startsWith(say("De leverancier is aan zet", "It is the supplier's turn")), `at once, on the same page: ${await words(".who-b")}`); ok(!/om een nieuwe\.$|for a new one\.$/.test(await words("#ways > .lead")), await words("#ways > .lead")); await reel.still("asked"); await shot("2-asked", "#ask");
  s = await stands(old.id); ok(s.turn.startsWith(say("De leverancier is aan zet, sinds", "It is the supplier's turn, since")) && s.payday === "asked" && s.home === "td-question", `asked: ${JSON.stringify(s)}`);
  await fits("Home"); await shot("2-home"); await to("#/payday", ".pday"); await fits("the payment day, asked"); await shot("2-payday"); await to(`#/invoices/${old.id}`, ".who-b"); await page.waitForTimeout(400); await page.evaluate(() => { scrollTo(0, 0); }); await reel.still("turn", 0.5); await reel.scroll(".who-b", "center"); await shot("2-turn", ".whos");

  // 3. The right one comes in; the turn is back, and the two stand side by side.
  const right = await upload("Bergtex", "BER-2026-5120", LINES, 3, 0, 19, -3);
  console.log(`      ${right.id} ${right.status} ${right.findings.map((f) => f.code).join("+")}`);
  s = await stands(old.id); ok(s.turn === say("Nu ben jij aan zet.", "It is your turn.") && s.payday === "first" && /td-question/.test(s.home), `answered, the old one: ${JSON.stringify(s)}`);
  ok((await words("#td-question > summary")) === say("Er is een antwoord op je vraag", "An answer to your question came in"), `Home: ${await words("#td-question > summary")}`); await shot("3-home");
  await to(`#/invoices/${right.id}`, "#ways .lead a"); ok((await words("#ways .lead")).includes(old.id), `the new one says what it is: ${await words("#ways .lead")}`); await fits("the new one"); await shot("3-new");
  await page.click("#ways .lead a"); await page.waitForSelector("#ask .sq-two"); await quiet(); await page.waitForTimeout(600); await page.evaluate(() => { scrollTo(0, 0); }); await reel.still("side", 0.5); await reel.scroll("#ask"); await shot("3-side", "#ask"); await fits("side by side");
  ok((await words("#ask .sq-two")).includes(say("Klopt nu", "Fits now")) && !(await words(".who-b")).includes(say("leverancier", "supplier")), `side by side: ${await words("#ask .sq-two")}`);

  // 4. It takes the old one's place, and an owner carries on with the passkey.
  await reel.press("#ask [data-act=replace]"); await page.click("#ask [data-act=replace]"); await page.waitForFunction((id) => location.hash.endsWith(id), right.id); await page.waitForSelector("#ways [data-act=clear_hold]"); await quiet(); await page.waitForTimeout(500);
  ok((await invoice(old.id)).status === "rejected" && (await invoice(right.id)).status === "needs_review", "the old one is ended, the new one waits for an owner"); await fits("replaced"); await reel.still("replaced"); await shot("4-replaced");
  s = await stands(right.id); ok(s.turn === say("Nu ben jij aan zet.", "It is your turn.") && s.payday === "first", `replaced: ${JSON.stringify(s)}`); ok((await page.innerText("#view")).includes(say(`Komt in plaats van ${old.id}: een eigenaar kijkt hem na`, `Takes the place of ${old.id}: an owner checks it`)), "Home says what it is and who has to look"); await shot("4-home");
  await to(`#/invoices/${right.id}`, "#ways [data-act=clear_hold]"); await page.click("#ways [data-act=clear_hold]"); await page.waitForSelector("#ways .ho-form textarea"); await page.fill("#ways .ho-form textarea", say("Dit is de verbeterde factuur waar we om vroegen.", "This is the corrected invoice we asked for.")); await page.waitForTimeout(300); await reel.scroll("#ways .ho-form"); await shot("4-carry", "#ways .ho-form");
  await page.click("#ways .ho-form .btn.primary"); await page.waitForSelector('#ways .ho-form[data-step="2"]'); await page.waitForTimeout(300); await shot("4-passkey", "#ways .ho-form");
  const go = page.locator("#ways .ho-form .btn.sign").last(); await reel.press(go); await go.click(); for (let n = 0; n < 60 * SLOW && (await invoice(right.id)).status !== "ready"; n++) await page.waitForTimeout(300);
  { const i = await invoice(right.id); ok(i.status === "ready", `carried on with the passkey: ${i.status} (${JSON.stringify(i.findings)})`); }

  // 5. The payment day: chosen on its page, for today; the run, ticked; one press.
  await to("#/payday", ".pday-set"); const today = new Date().getDay(); if (today >= 1 && today <= 5) { await page.locator(`.pday-days input[value="${today}"]`).check({ force: true }); await page.click(".pday-save"); await page.waitForSelector(".pday-ok:not(:empty)"); await to("#/payday", ".pday-paper"); }
  s = await stands(right.id); ok(s.payday === "now", `the payment day: ${JSON.stringify(s)}`); await to("#/payday", ".pday-paper");
  const rows = await all(".pday-paper li"), ticked = await page.locator(".pday-paper input:checked").count(); ok(rows.length === 3 && ticked === 3, `three on the paper, ${ticked} ticked: ${rows.join(" | ")}`); ok(!/nee tegen|said no/.test(rows.join()), "nobody is told that it was refused");
  await fits("the payment day"); await page.evaluate(() => { scrollTo(0, 0); }); await reel.still("payday", 1.4); await shot("5-payday"); await reel.press(".pday-go"); await page.click(".pday-go"); await page.waitForSelector(".pday-ink"); await page.waitForTimeout(400); await fits("ready to sign"); await reel.still("filed", 1.2); await shot("5-filed");

  // 6. One signature on the batch's own page, and all three are paid, each once.
  await reel.press(".pday-sign"); await page.click(".pday-sign"); const sign = page.getByRole("button", { name: say("goedkeuren met", "with Face ID") }).first(); await sign.waitFor(); await quiet(); await page.waitForTimeout(900); await reel.still("batch", 0.8); await shot("6-batch");
  ok((await page.innerText("body")).includes(say("3 betalingen in één handtekening", "3 payments in one signature")), "the batch's own page: three payments in one signature"); await reel.press(sign); await sign.click(); await sign.waitFor({ state: "detached" }).catch(() => undefined); await quiet(); await page.waitForTimeout(1_500); await reel.still("signed", 1.2); await shot("6-signed");
  await page.goto(`${at}/#/overview`); await page.waitForSelector("#view h1"); for (let n = 0; n < 100 * SLOW && (await invoice(right.id)).status !== "paid"; n++) await page.waitForTimeout(300);
  ok((await Promise.all([...good, right].map((i) => invoice(i.id)))).every((i) => i.status === "paid") && (await invoice(old.id)).status === "rejected", "three paid, the old one never");
  const out = await js<{ invoice: { ap_id?: string } | null; direction: string }[]>("return (await api('/v1/transactions?limit=100')).items||[]"), left = out.filter((x) => x.direction === "out").map((x) => x.invoice?.ap_id).sort(); ok(left.length === 3 && new Set(left).size === 3 && !left.includes(old.id), `three payments left, one for each (${left.join(", ")})`);
  s = await stands(right.id); ok(s.payday === "" && !/held|asked|ready/.test(s.home), `paid: ${JSON.stringify(s)}`); await shot("6-home");
  await to(`#/invoices/${right.id}`, "#view .dhead"); await fits("paid"); await page.evaluate(() => { scrollTo(0, 0); }); await reel.still("paid", 1.6); await shot("6-paid");
  ok(!elsewhere.size, `no other address was asked (${[...elsewhere].join(", ")})`); ok(!errors.length, `no error in the page (${errors.join(" | ").slice(0, 300)})`);
} catch (e) { failed++; console.log(`FAIL  ${(e as Error).message.slice(0, 600)}`); if (shots) await page.screenshot({ path: join(shots, "x-failed.png"), fullPage: true }).catch(() => undefined); console.log(errors.join("\n"), said.slice(-800), readFileSync(join(dir, "purser.log"), "utf8").slice(-1500)); }
finally { await reel.close(); await browser.close(); child.kill("SIGKILL"); rmSync(dir, { recursive: true, force: true }); }
console.log(failed ? `${failed} FAILED` : "all well"); process.exit(failed ? 1 : 0);
