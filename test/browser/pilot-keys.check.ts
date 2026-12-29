// Pilot keys in Chromium, as the owner uses them (23 Dec 2026): the admin makes ten keys with one press; a person types one
// on the log-in page, makes a passkey (a virtual authenticator stands in for Face ID), makes practice invoices, signs one
// payment; the admin's window then shows how far each key got and what was done there. Sign up and the log-in page too.
// Run: npx tsx test/browser/pilot-keys.check.ts [screenshot dir]
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { chromium, type Page } from "playwright";
import { acceptTerms, makePasskey, onWelcome } from "./pilotEnter.js";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { newAdminKey } from "../../cloud/src/adminKeys.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { dirBlobs, sqliteSql } from "../../cloud/src/node.js";
import { PilotDesk } from "../../worker/src/pilotDesk.js";
import { askDesk } from "../../worker/src/pilotInbox.js";
import { seedCommittedSanctionsList } from "../support/sanctionsCloud.js";
import { sqlOver } from "../support/trySign.js";

process.env["OAUTH_TOKEN_KEY"] ??= Buffer.from("test-field-seal-key-not-a-secret").toString("base64");
const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 8800 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), "pilot-keys-"));
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const admin = await newAdminKey({ id: "owner", scopes: ["tenants", "read"], days: 30, now: new Date() });
const env: CloudEnv = {
  sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "blobs")), sessionSecret: "k".repeat(48), adminTokenSha256: "", adminKeys: admin.entry,
  rpId: "localhost", origin: ORIGIN, mailDomain: "", rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 },
  noSamples: true, adminPasskeys: "required",
  asset: async (path) => (path === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : path === "/assets/inter.woff2" ? new Response(readFileSync("src/ui/inter.woff2"), { headers: { "content-type": "font/woff2" } }) : null),
};
// The website's own desk behind the link the Workers use (worker/src/pilotInbox.ts): real requests, a stand-in for the mail service.
let mailTook: string | null = null, deskAway = false, from = 0, button = "";
/** The press on the button in the last mail, by the person who got it. */
const press = async () => { const u = new URL(button); return (await desk.fetch(new Request(`${SITE}${u.pathname}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: u.search.slice(1) }))).status; };
const SITE = "https://site.example", DESK_KEY = "d".repeat(40);
const desk = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "relay", inboxKey: DESK_KEY, log: () => {}, channels: { channels: ["email"], problems: [] }, confirm: async (_to, _ref, _days, _pass, more) => { button = more?.link ?? ""; return { channel: "email", ok: !mailTook, status: 0, error: mailTook }; } });
env.pilotInbox = { ask: async (a) => { if (deskAway) throw new Error("away"); return askDesk((r) => desk.fetch(r), DESK_KEY, a); } };
const asks = async (body: object): Promise<string> => ((await (await desk.fetch(new Request(`${SITE}/api/pilot-request`, { method: "POST", headers: { "content-type": "application/json", origin: SITE, "cf-connecting-ip": `198.51.100.${++from}` }, body: JSON.stringify(body) }))).json()) as { reference: string }).reference;
env.engine = nodeEngines({ sql: env.sql, blobs: env.blobs, rpId: "localhost", origin: ORIGIN });
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch();
const LOOKS = [["desktop-light", 1440, 900, "light"], ["desktop-dark", 1440, 900, "dark"], ["phone-light", 390, 844, "light"], ["phone-dark", 390, 844, "dark"]] as const;
/** The page as it is, in light and dark, on a desktop and a phone. */
async function look(p: Page, name: string, fullPage = false) {
  for (const [tag, width, height, colorScheme] of LOOKS) {
    await p.setViewportSize({ width, height }); await p.emulateMedia({ colorScheme }); await p.waitForTimeout(120);
    ok(await p.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${name} fits, ${tag}`);
    if (shots) { await p.waitForTimeout(250); await p.screenshot({ path: join(shots, `${name}-${tag}.png`), fullPage }); }
  }
  await p.setViewportSize({ width: 1440, height: 900 });
}
async function person() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: "light", permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage(), errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  return { page, errors };
}
/** One person in by one key: typed on the log-in page, or the link they were sent. Practice invoices, and one payment signed when asked. */
async function walk(how: { key: string } | { link: string }, pay: boolean, snaps = false) {
  const { page, errors } = await person();
  if ("key" in how) {
    await page.goto(`${ORIGIN}/login`); await page.waitForSelector("#pilot-key");
    if (snaps) {
      await look(page, "1-log-in");
      await page.click("details.lost summary"); await look(page, "1b-log-in-trouble", true);
      await page.click("#pilot-key-go"); ok(/pck_/.test(await page.innerText(".card.auth .note-bad")), "an empty key is refused in words");
    }
    await page.fill("#pilot-key", how.key); await page.press("#pilot-key", "Enter");
  } else await page.goto(how.link);
  await onWelcome(page);
  ok(!page.url().includes("pck_"), "the key is not in the address bar");
  ok(true, "one key and the person is in, before any passkey");
  if (snaps) await look(page, "3-welcome");
  await makePasskey(page);
  if (snaps) await look(page, "4-in", true);
  await page.goto(`${ORIGIN}/#/sandbox`); await page.click("button:has-text('Generate')");
  await page.waitForSelector(".note-ok", { timeout: 60_000 });
  if (pay) {
    // Purser was seen at work on them; the stage's last screen is closed.
    await page.waitForSelector("dialog.lvs.end", { timeout: 30_000 }); await page.keyboard.press("Escape"); await page.waitForSelector("dialog.lvs", { state: "detached" });
    await page.waitForSelector("#sbx-first", { timeout: 15_000 });
    if (snaps) await look(page, "4b-practice-invoices", true);
    await page.click("#sbx-first"); await page.waitForSelector("#pay .btn", { timeout: 15_000 });
    await page.click("#pay .btn"); await page.waitForSelector("#pay details.about-sign", { timeout: 30_000 });
    await page.click("#pay .btn"); await page.waitForSelector("text=Ready. You can sign on this device.", { timeout: 20_000 });
    const res = page.waitForResponse((r) => /\/proposals\/[^/]+\/approve$/.test(r.url()) && r.request().method() === "POST", { timeout: 30_000 });
    await page.click("#pay .btn");
    const said = (await (await res).json()) as { status: string };
    ok(["approved", "executed"].includes(said.status), `the payment is signed with the passkey (${said.status})`);
    await page.waitForTimeout(1500);
  }
  ok(errors.length === 0, `the person's pages log no error ${errors.join(" | ").slice(0, 300)}`);
}

try {
  await seedCommittedSanctionsList(env.sql);
  const A = await person();
  await A.page.goto(`${ORIGIN}/#/platform`);
  await A.page.click("#pf-first > summary"); await A.page.fill("#pf-token", admin.key); await A.page.click("text=Log in with this key");
  await A.page.click("#pf-pk-make"); await A.page.waitForSelector("#pk-make", { timeout: 20_000 });
  ok((await A.page.innerText("#pk-make")).trim() === "Make 10 pilot keys", "the page opens on one button: Make 10 pilot keys");
  await A.page.selectOption("#pk-lang", "en"); await A.page.click("#pk-make");
  await A.page.waitForSelector(".pk-list li:nth-child(10)", { timeout: 60_000 });
  const keys = await A.page.locator(".pk-list code").allTextContents();
  ok(keys.length === 10 && new Set(keys).size === 10 && keys.every((k) => /^pck_/.test(k)), "one press makes ten keys, each its own");
  await A.page.locator(".pk-row.off").nth(9).waitFor({ timeout: 20_000 }).catch(() => undefined);
  ok(await A.page.locator(".pk-row.off").count() === 10, "the window shows ten keys nobody used");
  await A.page.click("#pk-copy-all");
  const copied = (await A.page.evaluate("navigator.clipboard.readText()")) as string;
  ok(keys.every((k) => copied.includes(k)) && copied.split("/#/start?c=pilot-").length === 11, "Copy all holds the ten names, links and keys");
  await look(A.page, "2-ten-keys");
  const link = (n: number) => copied.split("\n").filter((l) => l.startsWith("Link: "))[n]!.slice(6);

  const S = await person();
  await S.page.goto(`${ORIGIN}/login`); await S.page.click("a[href='#/sign-up']"); await S.page.waitForSelector("#signup-google");
  ok(JSON.stringify(await S.page.locator(".card.auth a.btn").evaluateAll((as) => as.map((a) => new URL((a as HTMLAnchorElement).href).pathname))) === JSON.stringify(["/auth/pilot/google/start", "/auth/pilot/microsoft/start", "/auth/pilot/github/start", "/business"]), "Sign up offers Google, Microsoft, GitHub and e-mail");
  await look(S.page, "5-sign-up");
  await S.page.goto(`${ORIGIN}/#/sign-in`); await S.page.waitForSelector("#pilot-key"); await S.page.fill("#pilot-key", `pck_${"x".repeat(40)}`); await S.page.click("#pilot-key-go");
  await S.page.waitForSelector("#start-key"); await acceptTerms(S.page); await S.page.waitForSelector(".note-bad", { timeout: 10_000 });
  ok(await S.page.locator(".wg, #opening, #start-name").count() === 0, "a made-up key opens nothing");

  // A key typed, a link opened, a link opened and left after the invoices.
  await walk({ key: keys[0]! }, true, true);
  await Promise.all([walk({ link: link(1) }, true), walk({ link: link(2) }, false)]);
  const again = await person();
  await again.page.goto(link(0)); await again.page.waitForSelector("#terms-ok"); await look(again.page, "2b-terms"); await acceptTerms(again.page); await again.page.waitForSelector(".note-bad", { timeout: 15_000 });
  ok(await again.page.locator(".wg, #opening, #start-name").count() === 0, "a key that was used opens nothing for a second person");

  // Signing out, and leaving the page, forget them too: the next admin at this tab sees none.
  const backIn = async () => { await A.page.click("#pf-face"); await A.page.waitForSelector("#pk-make", { timeout: 20_000 }); return A.page.content(); };
  await A.page.click("button.linkish:has-text('Sign out')"); await A.page.waitForSelector("#pf-face");
  ok(!(await A.page.content()).includes(keys[3]!) && !(await backIn()).includes(keys[3]!), "signed out and in again in the same tab: no key is left");
  await A.page.selectOption("#pk-n", "1"); await A.page.click("#pk-make"); await A.page.waitForSelector(".pk-list code", { timeout: 20_000 });
  const extra = await A.page.innerText(".pk-list code");
  await A.page.evaluate("location.hash='#/log-in'"); await A.page.waitForSelector("#pk-make", { state: "detached" });
  await A.page.evaluate("location.hash='#/platform'"); await A.page.waitForSelector("#pf-face");
  ok(extra.startsWith("pck_") && !(await backIn()).includes(extra), "another page and back: no key is left");
  await A.page.goto(`${ORIGIN}/#/platform`); await A.page.reload();
  await A.page.waitForSelector("#pf-face, #pk-make", { timeout: 20_000 });
  ok(!(await A.page.content()).includes(keys[3]!), "after a reload the keys are gone: shown once"); await A.page.waitForSelector(".pk-row", { timeout: 20_000 }).catch(async () => { await A.page.click("#pf-face"); await A.page.waitForSelector(".pk-row", { timeout: 20_000 }); });
  await A.page.click("#pk-again"); await A.page.waitForTimeout(1500);
  ok(await A.page.locator(".pk-row:not(.off)").count() === 3 && await A.page.locator(".pk-row.off").count() === 8, "three keys used, eight not");
  const rows = await A.page.locator(".pk-row:not(.off)").evaluateAll((ls) => ls.map((l) => l.querySelectorAll(".pk-steps .done").length).sort());
  ok(rows[0] === 2 && rows[1]! >= 3 && rows[2]! >= 3, `each row stands where its person is (${rows.join(", ")} steps done)`);
  const first = A.page.locator(".pk-row", { hasText: "Pilot 01" });
  await first.getByRole("button", { name: "What they did" }).click(); await first.locator(".pk-tl li").first().waitFor({ timeout: 10_000 });
  const did = await first.locator(".pk-tl").innerText();
  ok(/Used the key/.test(did) && /Made a passkey/.test(did) && /Made practice invoices/.test(did) && /Signed a payment with Face ID/.test(did), "What they did tells the steps");
  ok(!/€|IBAN|GmbH|B\.V\.|pck_/.test(await A.page.locator("#pk-part-keys .pk", { has: A.page.locator(".pk-rows") }).innerText()), "and never an amount, a supplier or a key");
  // What pilots say, on their own page.
  { const ids = (await env.sql.all<{ id: string; slug: string }>("SELECT id, slug FROM tenants WHERE slug LIKE 'pilot-%' ORDER BY slug", [])).slice(1, 3), at = new Date().toISOString();
    for (const [k, t, text] of [[0, "b", "[bug · #/invoices] The amount jumps when I scroll."], [0, "i", "[idea · #/sandbox] Let me add a second page."], [0, "a", "[answer] yes"], [1, "q", "[question · #/books] <b>Where</b> is last month?"]] as const) await env.sql.run("INSERT INTO pilot_feedback (tenant_id, id, by_actor, text, at) VALUES (?, ?, 'x', ?, ?)", [ids[k]!.id, `fb_${t}`, text, at]); }
  await A.page.click("#pk-again"); await A.page.waitForTimeout(1200);
  await A.page.evaluate("scrollTo(0,0)"); await look(A.page, "6-progress", true);
  // 27 Dec 2026: a key is taken back here: asked twice, a no leaves it, a yes stops it, one in use too.
  const unusedRow = A.page.locator(".pk-row.off").first(), name = (await unusedRow.locator(".pk-who b").innerText()).trim(), go = async (row: typeof first) => row.getByRole("button", { name: /^Remove / }).click();
  await go(unusedRow); ok(/nobody gets in again/.test(await unusedRow.locator(".pk-ask").innerText()), "Remove asks first, and says what it does"); await look(A.page, "6b-remove", true);
  await unusedRow.getByRole("button", { name: "Keep it" }).click(); ok(await unusedRow.locator(".pk-ask p").count() === 0 && await A.page.locator(".pk-row").count() === 11, "Keep it changes nothing");
  await go(unusedRow); await unusedRow.getByRole("button", { name: "Yes, remove it" }).click(); await A.page.locator(".pk-row", { hasText: name }).waitFor({ state: "detached", timeout: 20_000 });
  ok(await A.page.locator(".pk-row").count() === 10, `${name} is gone from the list, the ten others stay`);
  const used = A.page.locator(".pk-row", { hasText: "Pilot 01" }); await go(used); await used.getByRole("button", { name: "Yes, remove it" }).click(); await used.waitFor({ state: "detached", timeout: 20_000 });
  ok(await A.page.locator(".pk-row:not(.off)").count() === 2, "a key in use goes too, with the passkeys made through it");
  await A.page.click("#pk-tab-companies"); await look(A.page, "7-companies");
  // The figures that count themselves, what the pilots wrote, and where the requests are (27 Dec 2026).
  await A.page.click("#pk-tab-keys"); const tiles = A.page.locator("#pk-kpis .kp-t");
  ok(await tiles.count() === 7 && /Opened their link/.test(await tiles.first().innerText()) && /\d+%/.test(await tiles.first().innerText()), `seven figures beside their goals: ${(await A.page.innerText("#pk-kpis")).replace(/\s+/g, " ").slice(0, 500)}`);
  const csv = A.page.waitForEvent("download"); await A.page.click("#kp-csv"); const text = readFileSync((await (await csv).path())!, "utf8");
  ok(/^"figure"/.test(text) && /pilot-0/.test(text) && !/Pilot 0|B\.V\./.test(text), "the file names no company");
  await A.page.click("#pk-tab-notes"); await A.page.waitForSelector(".nt-i"); await look(A.page, "8-notes", true);
  ok(await A.page.locator(".nt-i").count() === 4 && await A.page.locator(".nt-kind").allInnerTexts().then((x) => new Set(x).size === 4), "each note with its pilot, its kind and its page");
  await A.page.selectOption("#nt-pilot", { index: 2 }); ok(await A.page.locator(".nt-i").count() === 1, "one pilot's notes, chosen by name");
  // Who asked for a pilot, in the page itself (28 Dec 2026): nobody yet, three requests, one let in, one deleted.
  await A.page.click("#pk-tab-asks"); ok(/Nobody asked yet/.test(await A.page.innerText("#pk-part-asks")), "no request yet: said so");
  const ada = await asks({ name: "Ada Jansen", email: "ada@northwind.example", residence: "Utrecht", comments: "We get about 80 invoices a month.\n<img src=x onerror=alert(1)>", invoice: { name: "sample.pdf", data: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF").toString("base64") } }); await press(); const bo = await asks({ name: "Bo de Wit", email: "bo@bakery.example" }); await press();
  mailTook = "E_RECIPIENT_PLAN_RESTRICTED"; await asks({ name: "Win Prizes", email: "win@prizes.example" }); mailTook = null;
  await A.page.click("#pa-again"); await A.page.waitForSelector(".pa-i:nth-child(2)", { timeout: 20_000 });
  const card = (ref: string) => A.page.locator(`.pa-i[data-ref="${ref}"]`);
  ok((await A.page.innerText("#pk-tab-asks")).replace(/\s+/g, " ").trim() === "Requests 2" && await A.page.locator(".pa-i").count() === 2, "the tab counts the new ones: an address nobody confirmed is not among them");
  await A.page.locator(".nt-k button", { hasText: "Not confirmed yet" }).click(); ok(await A.page.locator(".pa-i").count() === 1 && /did not press the button/.test(await A.page.locator(".pa-i").innerText()), "that one stands apart, and says why"); await look(A.page, "9a-not-confirmed");
  await A.page.locator("#pk-part-asks .nt-k button", { hasText: "All" }).click();
  ok(/handed to the mail service/.test(await card(ada).innerText()) && await A.page.locator(".pa-m.no", { hasText: "only mails addresses you verified yourself" }).count() === 1, "each says whether its confirmation left, and why not");
  ok(await A.page.locator(".pa-i img[onerror]").count() === 0 && /<img src=x/.test(await card(ada).innerText()), "what they typed is text");
  await look(A.page, "9-asks", true);
  const got = A.page.waitForEvent("download"); await card(ada).locator("summary").click(); await card(ada).getByRole("button", { name: "Download their invoice" }).click();
  ok(readFileSync((await (await got).path())!, "utf8").startsWith("%PDF-1.4"), "their invoice comes as a download");
  await card(ada).locator("[data-act=in]").click(); await card(ada).locator(".pa-in pre").waitFor({ timeout: 20_000 });
  const mail = await card(ada).locator(".pa-in pre").innerText(), href = (await card(ada).locator(".pa-in a").getAttribute("href"))!, theirs = /https?:\S+#\/start\S+/.exec(mail)?.[0] ?? "";
  ok(/^Hi Ada,/.test(mail) && theirs.startsWith(`${ORIGIN}/#/start?c=pilot-`) && href.startsWith("mailto:ada%40northwind.example?subject=") && decodeURIComponent(href).includes(theirs), "one press: a key, and the mail with its link to the right person");
  await look(A.page, "9b-let-in", true);
  await card(ada).locator(".pa-in select").selectOption("nl"); ok(/^Hoi Ada,/.test(await card(ada).locator(".pa-in pre").innerText()) && /&l=nl/.test(await card(ada).locator(".pa-in pre").innerText()), "in Dutch too, and the link opens in Dutch");
  await card(ada).getByRole("button", { name: "Copy the mail" }).click(); await card(ada).locator(".pill", { hasText: "Answered" }).waitFor({ timeout: 10_000 }); ok(true, "copied: the request is answered");
  const newcomer = await person(); await newcomer.page.goto(theirs); await onWelcome(newcomer.page); ok(true, "the link from the mail lets that person in");
  await card(bo).locator("summary").click(); await card(bo).getByRole("button", { name: "Delete" }).click(); ok(/cannot be undone/.test(await card(bo).locator(".pk-ask").innerText()), "Delete asks first");
  await card(bo).getByRole("button", { name: "Yes, delete it" }).click(); await card(bo).waitFor({ state: "detached", timeout: 15_000 });
  await A.page.click("#pa-again"); await A.page.waitForTimeout(1500); ok(await card(bo).count() === 0 && await card(ada).locator(".pa-in pre").count() === 1, "deleted at the desk too; a mail that stands ready is still there after a refresh");
  deskAway = true; await A.page.click("#pa-again"); await A.page.locator("#pk-part-asks .note-bad").waitFor({ timeout: 15_000 }); ok(/safe on the website/.test(await A.page.innerText("#pk-part-asks")), "the desk away: said so, not that nobody asked"); deskAway = false;
  ok(A.errors.length === 0, `the admin's page logs no error ${A.errors.join(" | ").slice(0, 300)}`);
} catch (e) {
  failed++;
  console.log(`FAIL  the walk stopped: ${String(e).slice(0, 500)}`);
} finally {
  await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `pilot keys: ${failed} failed` : "pilot keys: all passed");
process.exit(failed ? 1 : 0);
