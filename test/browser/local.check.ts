// Purser on one's own computer, as a person meets it (docs/local.md): npm run local's own program in a process of its own,
// its start link in Chromium, the welcome, a passkey, practice invoices, one signed and seen paid and in the books, an
// invoice of one's own, an AI over MCP with a token made on the page, and a model on this computer (played) that reads an
// invoice and answers a question; then a stop, a second start and a log-in, with everything still there. A virtual authenticator stands in for Windows Hello or Touch ID; nothing leaves this machine.
// Run: npx tsx test/browser/local.check.ts [screenshot dir] [en|nl] (CHECK_SLOW=3 on a busy machine; CHECK_PRELOAD=<file>: loaded in the program too)
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { sandboxPdf } from "../../src/engine/sandboxDocs.js";
import { generateBatch } from "../../src/sandbox/generator.js";
import { truth } from "../../scripts/local/ai/tryIt.js";
import { localAi, PLUMBER } from "../fakes/localAi.js";
import { ownPdf, plumber } from "../fakes/ownInvoices.js";
import { inScript } from "../support/inScript.js";
import { onWelcome } from "./pilotEnter.js";

const shots = process.argv[2] ?? "", lang = process.argv[3] === "nl" ? "nl" : "en", nl = lang === "nl", SLOW = Number(process.env.CHECK_SLOW ?? 1);
if (shots) mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), "purser-local-")), PORT = 11_300 + Math.floor(Math.random() * 90), PAID = /Paid on|Betaald op/;
let failed = 0; const seen: string[] = [], ok = (c: unknown, what: string): void => { if (c) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

/** Starts it as npm does, in an environment with nothing in it, and answers the address it says. */
async function up(...more: string[]): Promise<{ child: ChildProcess; open: string; said: () => string }> {
  const preload = [process.cwd() + "/test/support/no-network.cjs", ...(process.env.CHECK_PRELOAD ? [process.env.CHECK_PRELOAD] : [])].flatMap((p) => ["--require", p]);
  const child = spawn(process.execPath, [...preload, "--import", "tsx", "scripts/local.ts", "--data", dir, "--no-open", ...more], { env: { PATH: process.env.PATH, HOME: dir, LANG: nl ? "nl_NL.UTF-8" : "en_GB.UTF-8" }, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (b: Buffer) => { said += b.toString(); });
  for (const t = Date.now(); Date.now() - t < 60_000 * SLOW && child.exitCode === null;) { const m = /this computer: (\S+)/.exec(said); if (m) return { child, open: m[1]!, said: () => said }; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error(`it did not start:\n${said}`);
}
const down = async (c: ChildProcess): Promise<number | null> => { const gone = new Promise<number | null>((r) => c.once("exit", (code) => r(code))); c.kill("SIGINT"); return gone; };

// The program with a model: it waits with the invoice until it is let go, reads it right, and in its answer makes up one amount.
let letGo = (): void => undefined; const waits = new Promise<void>((r) => { letGo = r; }), paper = generateBatch({ seed: "local-check", pack: "month_end", n: 40, today: new Date().toISOString().slice(0, 10), billTo: "My company" }).find((i) => i.supplier.name.startsWith("Bergtex") && i.scenario === "clean")!;
const own = await localAi({ say: async (q) => { if (q.format) { await waits; return JSON.stringify({ ...PLUMBER, ...truth(paper) }); } return q.messages.at(-1)!.role === "tool" ? (nl ? "Er wachten facturen op je. Je bent ook nog EUR 9,999.00 schuldig." : "Some invoices wait for you. You also owe EUR 9,999.00.") : { calls: [{ name: "what_needs_attention", args: {} }] }; } });
let run = await up("--port", String(PORT));
const browser = await chromium.launch(), ctx = await browser.newContext({ viewport: { width: 1360, height: 860 }, locale: nl ? "nl-NL" : "en-GB", colorScheme: "light" }), page = await ctx.newPage();
page.setDefaultTimeout(20_000 * SLOW); page.on("pageerror", (e) => seen.push(String(e)));
const elsewhere = new Set<string>(); page.on("request", (r) => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && u.host !== `localhost:${PORT}`) elsewhere.add(u.host); });
const cdp = await ctx.newCDPSession(page); await cdp.send("WebAuthn.enable"); await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
const words = async (s: string): Promise<string> => (await page.innerText(s)).replace(/\s+/g, " "), shot = async (name: string): Promise<void> => { if (shots) await page.screenshot({ path: join(shots, `${lang}-${name}.png`) }); };
const to = async (h: string, s: string): Promise<void> => { await page.evaluate(`(()=>{if(location.hash===${inScript(h)})route();else location.hash=${inScript(h)}})()`); await page.waitForTimeout(250); await page.waitForSelector(s); await page.waitForTimeout(900); };
const status = (id: string): Promise<string> => page.evaluate(`(async()=>(await api('/v1/engine/invoices')).items.find((x)=>x.id===${inScript(id)})?.status)()`);

try {
  ok(run.open.startsWith(`http://localhost:${PORT}/#/start?c=my-company&k=pck_`), "it says the company's own start link");
  // --- The welcome, and the passkey. ---
  await page.goto(run.open); await page.waitForSelector("#terms-ok"); await page.waitForTimeout(500); await shot("1-start");
  await onWelcome(page, { ten: false }); await shot("2-welcome");
  await page.click("#wl-face"); await page.waitForSelector("dialog.pkdlg[open]"); await page.check("#privacy-ok"); await shot("3-passkey"); await page.click("#pk-first"); await page.waitForSelector("dialog.pkdlg", { state: "detached", timeout: 30_000 * SLOW }); await page.waitForTimeout(1200); await shot("4-in");
  // --- Practice invoices; one of them signed. ---
  await to("#/sandbox", ".sm-board"); await shot("5-sandbox"); await page.click("#sb-gen"); await page.waitForSelector(".sb-out .note-ok", { timeout: 90_000 * SLOW }); await to("#/invoices", "a.row"); await shot("6-invoices");
  const ready = await page.evaluate("(async()=>(await api('/v1/engine/invoices')).items.filter((x)=>x.status==='ready'&&x.payable).map((x)=>x.id))()") as string[];
  ok(ready.length > 0, `practice invoices were filed and ${ready.length} are ready`);
  await to(`#/invoices/${ready[0]}`, "#pay .btn.primary, #pay .btn.sign"); await shot("7-ready"); await page.click("#pay .btn.primary, #pay .btn.sign"); await page.waitForSelector("#pay .btn.sign:not([disabled])"); await page.waitForTimeout(900); await shot("8-sign");
  if (!PAID.test(await words(".dhead .dst"))) await page.click("#pay .btn.sign");
  for (let n = 0; n < 100 * SLOW && !PAID.test(await words(".dhead .dst")); n++) await page.waitForTimeout(200);
  ok(PAID.test(await words(".dhead .dst")), `signed and paid (${await words(".dhead .dst")})`); await page.waitForTimeout(1500); await shot("9-paid");
  ok(/Off|Uit/.test(await (async () => { await to("#/sandbox", ".sm-board"); await page.waitForTimeout(600); return words("#view"); })()), "with no key of a model it says that Purser's own reader reads"); await shot("9b-reader");
  await to("#/transactions", "#view h1"); ok(await page.locator("#view details, #view tr, #view a.row, #view .row").count() > 0, "the payment is in the list"); await shot("10-payments"); await to("#/books", "#view h1"); ok(/Balanced|In balans|klopt/i.test(await words("#view")), "the books balance"); await shot("11-books");
  // --- An invoice of one's own: it stays on this computer, so the document itself is taken in. ---
  await to("#/own", "#view h1"); const [pick] = await Promise.all([page.waitForEvent("filechooser"), page.getByText(nl ? "Kies je factuur" : "Choose your invoice").first().click()]);
  await pick.setFiles({ name: "own.pdf", mimeType: "application/pdf", buffer: await ownPdf(plumber) }); await page.waitForSelector("#own-go:not([disabled])"); await page.waitForTimeout(1500); await shot("12-own"); await page.click("#own-go"); await page.waitForSelector("a#wl-own, .dhead .dst", { timeout: 60_000 * SLOW }); await page.waitForTimeout(1500); await shot("12b-own-in");
  // --- Who has the data: nobody else. ---
  await to("#/records/data", "#view h1"); await page.waitForTimeout(600); const data = await words("#view"); ok(data.includes(nl ? "op deze computer" : "on this computer") && !/Cloudflare|Azure|Anthropic|Claude/.test(data), "the page about one's data names nobody else who gets it"); await shot("13-data");
  // --- A local AI over MCP, with a token made on the page. ---
  await to("#/connections?at=claude", "#claude-make"); await page.locator("#claude-make").scrollIntoViewIfNeeded(); await shot("14-connect"); await page.check("#claude-propose"); await page.click("#claude-make"); await page.waitForSelector("#lm-add"); await page.waitForTimeout(400); await page.locator("#lm-studio").scrollIntoViewIfNeeded(); await shot("14b-token");
  const link = new URL((await page.getAttribute("#lm-add", "href"))!), lm = JSON.parse(Buffer.from(link.searchParams.get("config")!, "base64").toString()) as { url: string; headers: { Authorization: string } }; await page.click("#lm-hand > summary"); const hand = JSON.parse(await page.locator("#lm-hand code.cmd").first().innerText()) as unknown; await shot("14c-by-hand");
  ok(link.href.startsWith("lmstudio://add_mcp?name=purser&config=") && lm.url === `http://localhost:${PORT}/mcp` && JSON.stringify(hand) === JSON.stringify({ mcpServers: { purser: lm } }), "Add to LM Studio, and the text to paste, hold this computer's address and the same token");
  const token = lm.headers.Authorization.replace("Bearer ", ""), mcp = async (method: string, params: object = {}): Promise<{ result?: { tools?: { name: string }[]; content?: { text: string }[]; isError?: boolean } }> => { const r = await fetch(`http://localhost:${PORT}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }), t = await r.text(); return JSON.parse(t.startsWith("{") ? t : /^data: (.*)$/m.exec(t)![1]!) as never; };
  await mcp("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "local-check", version: "1" } }); const tools = (await mcp("tools/list")).result?.tools?.map((t) => t.name) ?? [];
  const seenBy = await mcp("tools/call", { name: "company_overview", arguments: {} }), list = await mcp("tools/call", { name: "list_invoices", arguments: {} });
  ok(tools.includes("company_overview") && /My company|Mijn bedrijf/.test(JSON.stringify(seenBy)) && JSON.stringify(list).includes(ready[0]!), `an AI reads this very company over MCP (${tools.join(", ")})`); const asked = JSON.stringify(await mcp("tools/call", { name: "propose_invoice_payment", arguments: { invoice_id: ready[1] } })); await page.waitForTimeout(500);
  const next = await status(ready[1]!); ok(/P-\d+/.test(asked) && next !== "paid" && !tools.some((t) => /^(?:approve|sign|pay_)/.test(t)), `it proposes a payment, which then waits for a signature (${next}: ${asked.slice(0, 200)})`);
  // --- A model on this computer (a program that is played, ../fakes/localAi.ts): found at its address, chosen, an invoice of one's own read by it, signed and in the books, and a question answered. ---
  await to("#/connections/claude", "#own-ai details"); await shot("18-ai"); await page.locator("#own-ai details summary").last().click(); await page.fill("#ai-other", "http://192.168.1.20:11434"); await page.click("#ai-other >> xpath=../../div[2]/button"); await page.waitForSelector("#own-ai .note-bad"); ok(/this computer|deze computer/i.test(await words("#own-ai .note-bad")), "an address that is not this computer's is refused");
  await page.fill("#ai-other", own.base); await page.click("#ai-other >> xpath=../../div[2]/button"); await page.click('button[data-model="reader:4b"]'); await page.waitForSelector("#ai-off"); await page.waitForTimeout(500); await shot("19-ai-on"); ok(/reader:4b/.test(await words("#own-ai")), "the model that was chosen is on");
  await to("#/own", "#view h1"); const [pick2] = await Promise.all([page.waitForEvent("filechooser"), page.getByText(nl ? "Kies je factuur" : "Choose your invoice").first().click()]);
  await pick2.setFiles({ name: "mine.pdf", mimeType: "application/pdf", buffer: await sandboxPdf(paper, "My company") }); await page.waitForSelector("#own-go:not([disabled])"); await page.waitForTimeout(1200); await page.click("#own-go"); await page.waitForSelector("#ai-busy:not([hidden])"); await page.waitForTimeout(2_500); await shot("20-ai-busy");
  const aside = Date.now(); await page.evaluate("api('/v1/engine/invoices')"); ok(Date.now() - aside < 2_500 * SLOW, "while the model reads, the rest answers"); letGo();
  const mine = async (): Promise<{ id: string; read_by: string; status: string } | undefined> => page.evaluate(`(async()=>(await api('/v1/engine/invoices')).items.find((x)=>x.invoice_no===${inScript(paper.invoiceNo)}))()`);
  for (let n = 0; n < 60 * SLOW && !(await mine()); n++) await page.waitForTimeout(500); await page.waitForSelector("#wl-own"); await page.waitForTimeout(1500); await shot("20b-ai-in"); const got = (await mine())!; ok(got.read_by === "own:reader:4b", `the invoice says which model read it (${got.read_by}, ${got.status})`);
  await page.click("#wl-own"); await page.waitForSelector(".dhead .dst"); await page.waitForTimeout(1200); await shot("21-ai-read"); ok(/AI (?:read|las)[\s\S]*reader:4b/.test(await words("#view")), "and its page says that an AI did, and which model");
  if (got.status === "ready") { await page.click("#pay .btn.primary, #pay .btn.sign"); await page.waitForSelector("#pay .btn.sign:not([disabled])"); await page.waitForTimeout(900); await shot("22-ai-sign"); if (!PAID.test(await words(".dhead .dst"))) await page.click("#pay .btn.sign"); for (let n = 0; n < 100 * SLOW && !PAID.test(await words(".dhead .dst")); n++) await page.waitForTimeout(200); ok(PAID.test(await words(".dhead .dst")), "signed by the person and paid"); }
  await to("#/connections/claude", "#ai-ask"); await page.click("#ai-ask"); const panel = page.frameLocator("iframe").last(); await panel.locator("textarea").first().fill(nl ? "Welke facturen hebben mij nodig?" : "Which invoices need me?"); await panel.locator("textarea").first().press("Enter"); await panel.locator(".how").last().waitFor({ timeout: 30_000 * SLOW }); await page.waitForTimeout(800); await shot("23-ai-answer");
  const answered = (await panel.locator("body").innerText()).replace(/\s+/g, " "); ok(/reader:4b/.test(answered) && /Some invoices wait|Er wachten facturen/.test(answered) && !/9[.,]999/.test(answered), "it answers from the books, names the model, and an amount that no tool gave is left out"); ok(!/Anthropic|Claude|United States|Verenigde Staten/.test(answered), "and no word of it going to another company");
  await page.keyboard.press("Escape");
  // --- Stop, start again, log in. ---
  ok(await down(run.child) === 0, "Ctrl+C stops it"); run = await up(); ok(run.open === `http://localhost:${PORT}/#/sign-in`, `the second start opens the log-in page, on the same port (${run.open})`);
  await page.evaluate("sessionStorage.clear()"); await page.goto("about:blank"); await page.goto(run.open); await page.waitForSelector("#passkey"); await shot("15-login"); await page.click("#passkey"); await page.waitForSelector("nav a, #btabs a"); await page.waitForTimeout(1500); await shot("16-back");
  ok(await status(ready[0]!) === "paid" && await status(ready[1]!) === next, "the payment and the proposal are still there");
  await to(`#/invoices/${ready[0]}`, ".dhead .dst"); ok(PAID.test(await words(".dhead .dst")), "and its page says so"); await shot("17-still-paid");
  ok(!elsewhere.size, `the page asked no other address (${[...elsewhere].join(", ")})`); ok(!seen.length, `no error in the page (${seen.join(" | ")})`);
} catch (e) { failed++; console.log(`FAIL  ${(e as Error).message}`); await shot("x-failed").catch(() => undefined); console.log(run.said().slice(-1500), readFileSync(join(dir, "purser.log"), "utf8").slice(-3000)); } finally { await own.close(); await browser.close(); run.child.kill("SIGKILL"); rmSync(dir, { recursive: true, force: true }); }
console.log(failed ? `${failed} failed` : "all of it works"); process.exit(failed ? 1 : 0);
