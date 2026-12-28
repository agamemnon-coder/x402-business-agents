// The owner answers a pilot's note, in Chromium (28 Dec 2026; cloud/src/noteAnswers.ts): two pilots, one English and one Dutch,
// write from Your pilot; the owner reads the notes, logged in with a code by e-mail, and answers under them, which asks for Face
// ID. The pilot who has an address gets one mail without a word of it, Home and Your pilot say that there is an answer until it
// is opened, and the other pilot sees nothing of it. A virtual authenticator stands in for Face ID; no mail leaves this machine.
// Run: npx tsx test/browser/note-answers.check.ts [screenshot dir]
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { makePasskey, onWelcome } from "./pilotEnter.js";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { newAdminKey } from "../../cloud/src/adminKeys.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { dirBlobs, sqliteSql } from "../../cloud/src/node.js";
import { seedCommittedSanctionsList } from "../support/sanctionsCloud.js";

process.env["OAUTH_TOKEN_KEY"] ??= Buffer.from("test-field-seal-key-not-a-secret").toString("base64");
const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 8300 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), "note-answers-"));
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const admin = await newAdminKey({ id: "max-2026q4", scopes: ["tenants", "read"], days: 30, now: new Date() });
const mails: { to: string; subject: string; text: string }[] = [];
const env: CloudEnv = {
  sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "blobs")), sessionSecret: "k".repeat(48), adminTokenSha256: "", adminKeys: admin.entry,
  rpId: "localhost", origin: ORIGIN, mailDomain: "", rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 },
  noSamples: true, adminPasskeys: "required", adminMail: "owner@purser.test",
  alerts: { email: { name: "fake", send: async (m) => { mails.push(m); return { ok: true, status: 200, retryable: false }; } } },
  asset: async (path) => (path === "/assets/inter.woff2" ? new Response(readFileSync("src/ui/inter.woff2"), { headers: { "content-type": "font/woff2" } }) : null),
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
const browser = await chromium.launch();
const LOOKS = [["desktop-light", 1440, 900, "light"], ["desktop-dark", 1440, 900, "dark"], ["phone-light", 390, 844, "light"], ["phone-dark", 390, 844, "dark"]] as const;
/** The page as it is, in light and dark, on a desktop and a phone. */
async function look(p: Page, name: string, fullPage = false) {
  for (const [tag, width, height, colorScheme] of LOOKS) {
    await p.setViewportSize({ width, height }); await p.emulateMedia({ colorScheme }); await p.waitForTimeout(150);
    ok(await p.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${name} fits, ${tag}`);
    if (shots) { await p.waitForTimeout(250); await p.screenshot({ path: join(shots, `${name}-${tag}.png`), fullPage }); }
  }
  await p.setViewportSize({ width: 1440, height: 900 });
}
async function person() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light", permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage(), errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  return { page, errors };
}
/** A pilot in by their link, with a passkey; their one question sent from Your pilot. */
async function pilot(link: string, question: string) {
  const x = await person();
  await x.page.goto(link); await onWelcome(x.page); await makePasskey(x.page);
  await x.page.goto(`${ORIGIN}/#/pilot`); await x.page.waitForSelector("#hu-mine");
  ok(await x.page.locator(".na-new").count() === 0, "nothing answered yet: no mark");
  await x.page.click("#hu-note"); await x.page.click(".fb-kinds [data-kind=question]"); await x.page.fill("#fbx-text", question); await x.page.click("#fbx-send"); await x.page.waitForSelector("#fbpanel .note-ok"); await x.page.keyboard.press("Escape");
  return x;
}
const home = async (p: Page) => { await p.goto(`${ORIGIN}/#/overview`); await p.waitForSelector("#view .td-h h1", { timeout: 30_000 }); await p.waitForTimeout(400); };

try {
  await seedCommittedSanctionsList(env.sql);
  const A = await person(), links: string[] = [];
  await A.page.goto(`${ORIGIN}/#/platform`); await A.page.click("#pf-first > summary"); await A.page.fill("#pf-token", admin.key); await A.page.click("text=Log in with this key");
  await A.page.click("#pf-pk-make"); await A.page.waitForSelector("#pk-make", { timeout: 20_000 });
  for (const lang of ["en", "nl"]) {
    await A.page.selectOption("#pk-n", "1"); await A.page.selectOption("#pk-lang", lang); await A.page.click("#pk-make"); await A.page.waitForSelector(`.pk-list li:nth-child(${links.length + 1})`, { timeout: 30_000 }); await A.page.waitForSelector("#pk-make:not([disabled])");
    links.push(await A.page.locator(".pk-list li").first().getByRole("button", { name: "Copy link" }).click().then(() => A.page.evaluate("navigator.clipboard.readText()")) as string);
  }
  const E = await pilot(links[0]!, "Where do I see last month?\nI looked under Books."), D = await pilot(links[1]!, "Kan mijn boekhouder ook meekijken?");
  // Only the first has an address.
  const [one] = await env.sql.all<{ tenant_id: string }>("SELECT tenant_id FROM pilot_feedback WHERE text LIKE '%last month%'", []);
  await env.sql.run("UPDATE users SET email = 'sam@firm.example' WHERE tenant_id = ?", [one!.tenant_id]); mails.length = 0;

  // The owner, in with a code by e-mail: it reads the notes, and an answer asks for Face ID.
  await A.page.click("button.linkish:has-text('Sign out')"); await A.page.waitForSelector("#pf-face");
  await A.page.evaluate(`(async()=>{const a=await (await fetch('/v1/admin/signin/mail',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).json();window.__id=a.challenge_id})()`);
  await A.page.waitForFunction("window.__id"); const code = /(\d{4} \d{4})/.exec(mails.at(-1)!.text)![1]!, id = await A.page.evaluate("window.__id") as string;
  const byMail = async (path: string, body?: object) => { const s = (await (await handle(new Request(`${ORIGIN}/v1/admin/signin/code`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ challenge_id: id, code }) }), env)).json() as { session: string }).session; return handle(new Request(`${ORIGIN}${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${s}`, "content-type": "application/json", origin: ORIGIN }, ...(body ? { body: JSON.stringify(body) } : {}) }), env); };
  ok((await byMail(`/v1/admin/tenants/${one!.tenant_id}/feedback/fb_x/answer`, { text: "x" })).status === 403, "a code by e-mail does not answer a note");
  await A.page.click("#pf-face"); await A.page.waitForSelector("#pk-tab-notes", { timeout: 20_000 }); await A.page.click("#pk-tab-notes"); mails.length = 0;
  const note = (words: string) => A.page.locator(".nt-i", { hasText: words });
  ok(await A.page.locator(".nt-i textarea").count() === 2 && await A.page.locator(".nt-i .nt-f .btn").count() === 2, "under each note one field and one button"); await look(A.page, "1-owner-notes", true);
  await note("last month").locator(".btn").click(); ok(await A.page.locator(".nt-a").count() === 0, "an empty answer goes nowhere");
  await note("boekhouder").locator("textarea").fill("half an answer"); await A.page.locator(".nt-k button", { hasText: "Questions" }).click(); await A.page.locator(".nt-k button", { hasText: "Everything" }).click();
  ok(await note("boekhouder").locator("textarea").inputValue() === "half an answer", "what is typed stays when another kind is chosen");
  await note("last month").locator("textarea").fill("Open Books and choose November at the top.\n<b>It is there</b> from the first day."); await note("last month").locator(".btn").click();
  await note("last month").locator(".nt-a").waitFor({ timeout: 20_000 });
  await A.page.click("#pk-tab-notes"); ok(/An e-mail went to them/.test(await note("last month").innerText()) && /^max$/i.test(await note("last month").locator(".nt-a b").innerText()) && await A.page.locator(".nt-i b b").count() === 0, "the answer stands under it as text, by whom, and that a mail went");
  await note("boekhouder").locator("textarea").fill("Ja. Nodig je boekhouder uit onder Instellingen, Mensen."); await note("boekhouder").locator(".btn").click(); await note("boekhouder").locator(".nt-a").waitFor({ timeout: 20_000 });
  ok(/No e-mail went out: Purser has no address/.test(await note("boekhouder").innerText()), "without an address the owner reads that no mail went"); await look(A.page, "2-owner-answered", true);
  await note("boekhouder").getByRole("button", { name: "Answer again" }).click(); await note("boekhouder").locator("textarea").fill("Ja. Nodig je boekhouder uit onder Instellingen, Mensen."); await note("boekhouder").locator(".btn").click(); await note("boekhouder").locator(".note-bad").waitFor();
  ok(/there already/.test(await note("boekhouder").innerText()), "the same twice is refused in words");
  ok(mails.length === 1 && mails[0]!.to === "sam@firm.example" && !/Books|November|month/.test(JSON.stringify(mails[0])), `one mail, without a word of it: ${JSON.stringify(mails[0]?.text)}`);

  // The pilots.
  for (const [x, tag, line, words, was] of [[E, "en", "Max answered your note", "choose November", "See what I sent"], [D, "nl", "Max heeft geantwoord", "Nodig je boekhouder uit", "Bekijk wat ik stuurde"]] as const) {
    const p = x.page;
    await home(p); ok((await p.locator("#td-answered").innerText()).trim() === line, `Home says so (${tag})`); await look(p, `3-home-${tag}`);
    await p.goto(/https?:\S+/.exec(mails[0]!.text)![0]); await p.waitForSelector("#hu-mine.na-new"); ok((await p.innerText("#hu-mine")).trim() === line, `Your pilot, where the mail leads, says so (${tag})`); await look(p, `4-your-pilot-${tag}`);
    await p.click("#hu-mine"); await p.waitForSelector(".fb-an");
    ok((await p.innerText(".fb-an")).includes(words) && (await p.innerText(".fb-an")).includes("Max") && await p.locator(".fb-an .pffb-t *").count() === 0, `the answer stands under the note, as text (${tag})`);
    ok(await p.locator(".fb-an").count() === 1, "and no other company's"); ok(await p.locator(".fbpanel .pffb-t").evaluateAll((es) => es.every((e) => parseFloat(getComputedStyle(e).fontSize) >= 16)), "in words of 16 pixels or more"); await look(p, `5-what-i-sent-${tag}`);
    ok((await p.innerText("#hu-mine")).trim() === was && await p.locator(".na-new").count() === 0, "opened: the mark is gone"); await p.keyboard.press("Escape");
    await home(p); ok(await p.locator("#td-answered").count() === 0, "and Home says it no more");
    await p.reload(); await p.waitForSelector("#view .td-h h1"); await p.waitForTimeout(400); ok(await p.locator("#td-answered").count() === 0, "nor after a reload");
  }
  // A second answer marks it again; from Home it opens in place.
  await env.sql.run("INSERT INTO note_answers (tenant_id, note_id, n, text, by_admin, at) SELECT tenant_id, note_id, 2, 'And you can print it.', by_admin, ? FROM note_answers WHERE tenant_id = ?", [new Date().toISOString(), one!.tenant_id]);
  await E.page.reload(); await E.page.click("#td-answered"); await E.page.locator(".fb-an").nth(1).waitFor(); ok(await E.page.locator(".fb-an").count() === 2 && await E.page.locator("#td-answered").count() === 0, "a second answer: said again, opened from Home, and gone");
  for (const [n, x] of [["owner", A], ["first pilot", E], ["second pilot", D]] as const) ok(x.errors.length === 0, `the ${n}'s pages log no error ${x.errors.join(" | ").slice(0, 300)}`);
} catch (e) { failed++; console.log(`FAIL  ${e instanceof Error ? e.stack : String(e)}`); }
await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : "all good");
process.exit(failed ? 1 : 0);
