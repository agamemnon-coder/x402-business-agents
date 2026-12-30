// What a pilot meets on a real phone (29 Dec 2026, a fresh pair of eyes the night before ten people got their link): the browser's own
// bars are in view, so an iPhone shows 390x664 and a small Android 360x560. The link opened again the next day after Face ID was made;
// the link inside another app's own browser; a page that opens at its top; the button in view where it matters; a Face ID that was
// turned down; and Home, the report and the Sandbox's list that say the same. English on the iPhone, Dutch on the Android phone.
// A virtual authenticator stands in for Face ID; nothing leaves this machine. Test money only.
// Run: npx tsx test/browser/pilot-phone.check.ts [screenshot dir] [en|nl] (CHECK_SLOW=3 on a busy machine)
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type BrowserContextOptions, type Page } from "playwright";
import { newAdminKey } from "../../cloud/src/adminKeys.js";
import { handle, type CloudEnv } from "../../cloud/src/app.js";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import { dirBlobs, sqliteSql } from "../../cloud/src/node.js";
import { ownPdf, plumber } from "../fakes/ownInvoices.js";
import { seedCommittedSanctionsList } from "../support/sanctionsCloud.js";
import { onWelcome } from "./pilotEnter.js";
import { inScript } from "../support/inScript.js";

process.env["OAUTH_TOKEN_KEY"] ??= Buffer.from("test-field-seal-key-not-a-secret").toString("base64");
const shots = process.argv[2] ?? "", langs = process.argv[3] ? [process.argv[3] as "en" | "nl"] : (["en", "nl"] as const), SLOW = Number(process.env.CHECK_SLOW ?? 1);
if (shots) mkdirSync(shots, { recursive: true });
const PORT = 11090 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`, dir = mkdtempSync(join(tmpdir(), "pilot-phone-"));
let failed = 0; const seen: string[] = [], ok = (c: unknown, what: string) => { if (c) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const admin = await newAdminKey({ id: "owner", scopes: ["tenants", "read"], days: 30, now: new Date() }), file = (p: string, type: string) => new Response(readFileSync(p), { headers: { "content-type": type } });
const env: CloudEnv = {
  sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "blobs")), sessionSecret: "k".repeat(48), adminTokenSha256: "", adminKeys: admin.entry, rpId: "localhost", origin: ORIGIN, mailDomain: "in.localhost.test",
  rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 }, noSamples: true, adminPasskeys: "required",
  asset: async (p) => (p === "/assets/pdfjs.mjs" ? file(fileURLToPath(import.meta.resolve("unpdf/pdfjs")), "text/javascript") : p === "/assets/inter.woff2" ? file("src/ui/inter.woff2", "font/woff2") : p === "/assets/mona-sans.woff2" ? file("src/ui/mona-sans.woff2", "font/woff2") : null),
};
env.engine = nodeEngines({ sql: env.sql, blobs: env.blobs, rpId: "localhost", origin: ORIGIN });
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
  const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", () => r()));
const browser = await chromium.launch({ args: ["--disable-features=IsolateSandboxedIframes"] });
const IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)", DROID = "Mozilla/5.0 (Linux; Android 14; SM-A145F";
const PHONE = {
  en: { tag: "iphone", width: 390, height: 664, own: `${IOS} Version/18.5 Mobile/15E148 Safari/604.1`, app: `${IOS} Mobile/15E148 [LinkedInApp]/9.30`, face: "Face ID" },
  nl: { tag: "android", width: 360, height: 560, own: `${DROID}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36`, app: `${DROID} Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36 Instagram 350.0`, face: "vingerafdruk of pincode" },
} as const;

async function walk(lang: "en" | "nl"): Promise<void> {
  const nl = lang === "nl", P = PHONE[lang], W = (en: string, dutch: string) => (nl ? dutch : en), tag = `${lang}-${P.tag}`;
  const firm = async (slug: string) => { const made = await (await handle(new Request(`${ORIGIN}/v1/admin/tenants`, { method: "POST", headers: { authorization: `Bearer ${admin.key}`, "content-type": "application/json" }, body: JSON.stringify({ slug, name: "Pilot 01", owner: { display_name: "Pilot 01" }, sandbox: true, language: lang }) }), { ...env, adminPasskeys: "registered" } as CloudEnv)).json() as { api_key: string }; return `${ORIGIN}/#/start?c=${slug}&k=${made.api_key}&l=${lang}`; };
  const phone = async (o: BrowserContextOptions = {}) => {
    const ctx = await browser.newContext({ viewport: { width: P.width, height: P.height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, colorScheme: "light", locale: nl ? "nl-NL" : "en-GB", userAgent: P.own, permissions: ["clipboard-read", "clipboard-write"], ...o }), page = await ctx.newPage(); page.setDefaultTimeout(20_000 * SLOW); page.on("pageerror", (e) => seen.push(String(e)));
    const cdp = await ctx.newCDPSession(page); await cdp.send("WebAuthn.enable"); await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    return { ctx, page };
  };
  const { ctx, page } = await phone(), words = async (s: string, p: Page = page) => (await p.innerText(s)).replace(/\s+/g, " ");
  const shot = async (name: string, p: Page = page) => { ok(await p.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${name} fits, ${tag}`); if (shots) await p.screenshot({ path: join(shots, `${tag}-${name}.png`) }); };
  /** All of it in view: above the tab bar, and nothing over it. */
  const inView = (s: string, p: Page = page) => p.evaluate(`(()=>{const e=document.querySelector(${inScript(s)});if(!e)return false;const r=e.getBoundingClientRect(),n=document.querySelector('#btabs'),f=n&&n.getBoundingClientRect(),floor=f&&f.height?f.top:innerHeight,at=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return r.height>0&&r.top>=0&&r.bottom<=floor+1&&!!at&&(e.contains(at)||at.contains(e))})()`) as Promise<boolean>;
  const to = async (h: string, s: string) => { await page.evaluate(`(()=>{if(location.hash===${inScript(h)})route();else location.hash=${inScript(h)}})()`); await page.waitForTimeout(250); await page.waitForSelector(s); await page.waitForTimeout(700); };

  // --- Inside another app: where to open it, on the first page; the link on the button is whole, and nothing used it up. ---
  const link = await firm(`phone-${lang}`), app = await phone({ userAgent: P.app });
  await app.page.goto(link); await app.page.waitForSelector("#other-browser"); await app.page.waitForTimeout(400);
  ok((await words("#other-browser", app.page)).startsWith(W("Open this link in Safari or Chrome.", "Open deze link in Safari of Chrome.")) && await inView("#other-browser", app.page), `inside another app it says where to open the link (${await words("#other-browser", app.page)})`); await shot("0-in-an-app", app.page);
  await app.page.click("#other-browser button"); await app.page.waitForTimeout(300); ok(await app.page.evaluate("navigator.clipboard.readText()") === link, "the button copies the whole link"); await app.page.check("#terms-ok"); await app.page.click("#start-go"); await app.page.waitForSelector("#opening #po-next"); await app.ctx.close();

  // --- The start in the phone's own browser, with that same link. ---
  await page.goto(link); await page.waitForSelector("#terms-ok"); await page.waitForTimeout(400); ok(await page.locator("#other-browser").count() === 0 && await page.evaluate("scrollY") === 0 && !/phone-/.test(await words(".auth.start")), `in ${P.tag === "iphone" ? "Safari" : "Chrome"} there is only the welcome (${await words(".auth.start h1")})`);
  await onWelcome(page, { ten: false }); ok(await inView("#wl-face"), `the button for ${P.face} is in view (${await words(".wg")})`); await shot("1-face");
  // Turned down: said in a line, with the button still in view. Nobody on a phone is told to use a phone.
  await page.evaluate("(()=>{const c=navigator.credentials;window.__make=c.create.bind(c);c.create=()=>Promise.reject(new DOMException('no','NotAllowedError'))})()"); await page.click("#wl-face"); await page.waitForSelector("dialog.pkdlg[open]"); await page.check("#privacy-ok"); await page.click("#pk-first"); await page.waitForSelector(".pkdlg .note-bad"); await page.waitForTimeout(300);
  ok(await inView("#pk-first") && !/Windows|telefoon|phone|passkey/i.test(await words(".pkdlg [role=status]")), `turned down: ${await words(".pkdlg [role=status]")}`); await shot("2-face-no");
  await page.evaluate("navigator.credentials.create=window.__make"); await page.click("#pk-first"); await page.waitForSelector("dialog.pkdlg", { state: "detached" });

  // --- A trap: the stamp never lies on what was changed, and the next button is in view. ---
  for (const k of ["changed_iban", "changed_iban", "lookalike"]) {
    await to("#/fool", `#fo-${k}`); await page.click(`#fo-${k}`); await page.waitForSelector("#fo-again", { timeout: 60_000 * SLOW }); await page.waitForSelector(".fo-s"); await page.waitForTimeout(900);
    const over = await page.evaluate("(()=>{const a=document.querySelector('.fo-s').getBoundingClientRect(),m=document.querySelector('.fo-m');if(!m)return false;const b=m.getBoundingClientRect();return !(a.right<b.left||a.left>b.right||a.bottom<b.top||a.top>b.bottom)})()");
    ok(!over && await inView("#fo-again"), `${k}: what was changed is not under the stamp, and the button is in view (${await words(".sg-in")})`); await shot(`3-${k}`);
  }
  // --- One's own invoice, to a signature that is turned down and then given. ---
  await to("#/own", "#own-plain"); await page.click("#own-plain"); await page.waitForSelector(".oi-k [data-k=vendor].on"); await page.waitForTimeout(700); await page.click("#own-go"); await page.waitForSelector("a#wl-own", { timeout: 60_000 * SLOW }); await page.waitForTimeout(900);
  ok(await inView("#wl-own"), `the end of the test: its button is in view (${await words(".sg-in")})`); await shot("4-result"); await page.click("#wl-own"); await page.waitForSelector("#pay .btn.primary"); await page.waitForTimeout(1200); ok(await inView("#pay .btn.primary") && !/at=/.test(page.url()), `and so is the one to sign with (${await words("#pay .btn.primary")})`); await shot("5-sign");
  await page.evaluate("(()=>{const c=navigator.credentials;window.__get=c.get.bind(c);c.get=()=>Promise.reject(new DOMException('no','NotAllowedError'))})()"); await page.click("#pay .btn.primary"); await page.waitForSelector("#pay .note-bad", { timeout: 60_000 * SLOW }); await page.waitForTimeout(700);
  ok(await words("#pay .note-bad") === W("Not signed. Nothing was paid. Try again.", "Niet getekend. Er is niets betaald. Probeer het opnieuw.") && await inView("#pay .note-bad") && await inView("#pay .btn.sign") && (await words("#pay .btn.sign")).includes(P.face) && !/post-(quantum|kwantum)/.test(await words("#pay .ps-keys")), `turned down: one line, and the button beside it (${await words("#pay .btn.sign")})`); await shot("6-sign-no");
  await page.evaluate("navigator.credentials.get=window.__get"); await page.click("#pay .btn.sign"); for (let n = 0; n < 100 * SLOW && !/Paid on|Betaald op/.test(await words(".dhead .dst")); n++) await page.waitForTimeout(200); ok(/Paid on|Betaald op/.test(await words(".dhead .dst")), `signed and paid (${await words(".dhead .dst")})`);

  // --- The Sandbox's list ticks what was done, wherever it was done, and nothing else. ---
  const done = async () => { await to("#/sandbox", ".sm-board"); return page.evaluate("[...document.querySelectorAll('.sm-x.done')].map((x)=>x.id.slice(5))") as Promise<string[]>; };
  const first = await done(); ok(first.join() === "pdf,trap,sign", `the Sandbox's list: an invoice of one's own, a trap and a signature, and no week of invoices (${first.join(", ")})`);
  await page.click("#sb-gen"); for (let n = 0; n < 200 * SLOW && !await page.locator(".sb-out .note-ok").count(); n++) await page.waitForTimeout(300); ok((await done()).includes("ten"), "after a pack was made that is ticked too");

  // --- A ready invoice, and the practice copy of one's own PDF: after the signature the page says at its top that it was paid. ---
  const signed = async (what: string) => {
    await page.click("#pay .btn.primary, #pay .btn.sign"); await page.waitForSelector("#pay .btn.sign:not([disabled])"); await page.waitForTimeout(900); const low = await page.evaluate("(()=>{document.querySelector('#pay .btn.sign').scrollIntoView({block:'center'});return scrollY})()"); if (await page.locator(".dhead .dst").innerText().then((x) => !/Paid on|Betaald op/.test(x))) await page.click("#pay .btn.sign");
    for (let n = 0; n < 100 * SLOW && !/Paid on|Betaald op/.test(await words(".dhead .dst")); n++) await page.waitForTimeout(200); await page.waitForTimeout(1800);
    ok(/Paid on|Betaald op/.test(await words(".dhead .dst")) && await page.evaluate("(()=>{const r=document.querySelector('.dhead .dst').getBoundingClientRect(),h=document.querySelector('header.top,.ctop').getBoundingClientRect().bottom;return r.top>=h-1&&r.bottom<=document.querySelector('#btabs').getBoundingClientRect().top})()"), `${what}: signed from ${String(low)} px down, and in view it says ${await words(".dhead .dst")}`);
  };
  const ready = await page.evaluate("(async()=>(await api('/v1/engine/invoices')).items.filter((x)=>x.status==='ready'&&x.payable).map((x)=>x.id))()") as string[];
  await to(`#/invoices/${ready[0]}`, "#pay .btn.primary, #pay .btn.sign"); await signed("a ready invoice"); await shot("6b-ready-paid");
  await to("#/own", "#own-plain"); const [pick] = await Promise.all([page.waitForEvent("filechooser"), page.getByText(W("Choose your invoice", "Kies je factuur")).first().click()]);
  await pick.setFiles({ name: "own.pdf", mimeType: "application/pdf", buffer: await ownPdf(plumber) }); await page.waitForSelector(".oi-k [data-k=vendor].on"); await page.waitForTimeout(700); await page.check(".oi-ok input"); await page.click("#own-go"); await page.waitForSelector("a#wl-own", { timeout: 60_000 * SLOW }); await page.waitForTimeout(700); await page.click("#wl-own"); await page.waitForSelector(".would"); await page.waitForTimeout(1200);
  const checks = await words(".findings"); ok(checks.includes(W("Purser does not understand one sentence on this invoice.", "Purser begrijpt één zin op deze factuur niet.")) && !/due date|vervaldatum/.test(await words(".would")), `one's own invoice says no more than the record (${checks})`); await shot("6c-own");
  await page.click(".would .btn"); await page.waitForSelector("#pay .btn.primary, #pay .btn.sign"); await page.waitForTimeout(1200); ok(!/passkey/i.test(await words("#pay .lead")), `before the signature: ${await words("#pay .lead")}`); await signed("a practice copy"); await shot("6d-copy-paid");

  // --- Every page opens at its top, also one that is ready at once while the thumb still moves the page before it. ---
  await to("#/invoices", "a.row"); await to("#/sandbox", ".sm-board"); await page.evaluate("scrollTo(0,1400)"); await page.waitForTimeout(300); const low = await page.evaluate("scrollY") as number;
  await page.evaluate("(()=>{location.hash='#/invoices';const t=Date.now(),f=()=>{if(!document.querySelector('#view > [inert]'))return Date.now()-t<400&&setTimeout(f,4);scrollBy(0,40)};f()})()"); await page.waitForSelector("a.row"); await page.waitForTimeout(900);
  ok(low > 700 && await page.evaluate("scrollY") === 0, `Invoices opens at its top, from ${low} px down`); await shot("7-invoices");

  // --- Home, the report and the list say the same number. ---
  await to("#/overview", ".td-now h1"); const home = await page.evaluate("(async()=>{const Q=homeCount(await me(),(await api('/v1/invoices?limit=200')).items);return {stopped:Q.held.length,ready:Q.ready.length}})()") as { stopped: number; ready: number }, says = await words(".td-now h1"); await shot("8-home");
  await to("#/report", ".rp-p"); const R = await page.evaluate("(async()=>{const r=await api('/v1/sandbox/end');return {...r.ended,total:r.invoices.total}})()") as { stopped: number; ready: number; other: number; total: number };
  ok(R.stopped === home.stopped && R.ready === home.ready && R.other === 0 && R.stopped > 2, `Home and the report agree (${says} | ${JSON.stringify(R)} | ${await words("#view h1")})`); ok(!/First, turn on|Zet eerst/.test(await words(".wl-q")), `the two questions are sentences (${await words(".wl-q")})`); await shot("9-report");
  // An empty note says so; and one that was sent says who reads it.
  await to("#/welcome", ".wg h1"); await page.click("#wl-say"); await page.click("#fbx-send"); ok(await words(".fbpanel .note-bad") === W("Write something first.", "Schrijf eerst iets op.") && await inView(".fbpanel .note-bad"), "an empty note is asked for, in view"); await page.fill("#fbx-text", "Hallo"); await page.click("#fbx-send"); await page.waitForSelector(".fbpanel .note-ok"); ok(!/team/i.test(await words(".fbpanel")) && await inView(".fbpanel .note-ok"), `a note was sent (${await words(".fbpanel .note-ok")})`);

  // --- The next day, the same link: in the tab it was opened in, and in a new one. ---
  await page.goto(link); await page.waitForSelector(".td-now h1, .wg h1"); ok(await page.locator("#terms-ok").count() === 0, "tapped again while logged in: on they go");
  const next = await ctx.newPage(); next.setDefaultTimeout(20_000 * SLOW); await next.goto(link); await next.waitForSelector("#start-login"); await next.waitForTimeout(500);
  ok((await words(".auth.start", next)).includes(W("It was already used, or a newer one was sent.", "Hij is al gebruikt, of er is een nieuwere gestuurd.")) && await next.locator("#start-key, #terms-ok").count() === 0 && await inView("#start-login", next) && await next.evaluate("document.activeElement.id") === "start-login", `the next day the link says it was used, and how to log in (${await words(".auth.start", next)})`); await shot("a-next-day", next);
  const cdp = await ctx.newCDPSession(next); await cdp.send("WebAuthn.enable"); await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: false } });
  await next.evaluate("navigator.credentials.get=()=>Promise.reject(new DOMException('no','NotAllowedError'))"); await next.click("#start-login"); await next.waitForSelector(".auth.start .note-bad"); ok(await inView("#start-login", next) && await inView(".auth.start .note-bad", next) && !/First time|Eerste keer/.test(await words(".auth.start", next)), `turned down there: ${await words(".auth.start .note-bad", next)}`);
  // The other language: the same answer in it. A reload, which a phone may do by itself: the log-in page, never the field for a pilot key alone.
  await next.click(".si-lang"); await next.waitForSelector(`html[lang=${nl ? "en" : "nl"}] #start-login`); ok((await words(".auth.start", next)).includes(nl ? "It was already used, or a newer one was sent." : "Hij is al gebruikt, of er is een nieuwere gestuurd."), "the other language gives the same answer");
  await next.click(".si-lang"); await next.waitForSelector(`html[lang=${lang}] #start-login`); await next.reload(); await next.waitForSelector("#passkey"); ok(/#\/sign-in$/.test(next.url()), "a reload gives the log-in page");
  await next.goto(`${ORIGIN}/#/sign-in`); await next.waitForSelector("#passkey"); ok((await words("#passkey", next)).includes(P.face) && !/passkey/i.test(await words("#passkey", next)), `the log-in page says it in the same words (${await words("#passkey", next)})`); await shot("b-log-in", next);
  await ctx.close();
}

/** A laptop with Windows, in Dutch: the longest words this page has. No item of the menu leaves it, whatever it says. */
async function laptop(): Promise<void> {
  const made = await (await handle(new Request(`${ORIGIN}/v1/admin/tenants`, { method: "POST", headers: { authorization: `Bearer ${admin.key}`, "content-type": "application/json" }, body: JSON.stringify({ slug: "phone-laptop", name: "Pilot 02", owner: { display_name: "Pilot 02" }, sandbox: true, language: "nl" }) }), { ...env, adminPasskeys: "registered" } as CloudEnv)).json() as { api_key: string };
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 800 }, locale: "nl-NL", colorScheme: "light", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36" }), page = await ctx.newPage(); page.setDefaultTimeout(20_000 * SLOW); page.on("pageerror", (e) => seen.push(String(e)));
  await page.goto(`${ORIGIN}/#/start?c=phone-laptop&k=${made.api_key}&l=nl`); await onWelcome(page, { ten: false }); await page.waitForTimeout(900);
  const out = () => page.evaluate("(()=>{const m=document.querySelector('.appbar').getBoundingClientRect(),all=[...document.querySelectorAll('#tabs > *')].filter((e)=>e.getClientRects().length);return {n:all.length,out:all.filter((e)=>{const r=e.getBoundingClientRect(),i=e.querySelector('.ic');return r.left<m.left+8||r.right>m.right-8||i&&i.getBoundingClientRect().left<m.left+8}).map((e)=>e.textContent),cut:all.filter((e)=>e.scrollWidth>e.clientWidth+2).map((e)=>e.textContent)}})()") as Promise<{ n: number; out: string[]; cut: string[] }>;
  const a = await out(); ok(a.n > 15 && !a.out.length && !a.cut.length, `a Dutch laptop with Windows: all ${a.n} lines of the menu stand in it, whole (${[...a.out, ...a.cut].join(", ")})`); if (shots) await page.screenshot({ path: join(shots, "nl-windows-menu.png") });
  await page.evaluate("document.querySelector('#tabs a[data-tab=pq]').append(' en nog een heel lang woord erbij')"); const b = await out(); ok(!b.out.length && !b.cut.length, "one label that is too long goes on a second line, and moves none of the others");
  await ctx.close();
}

try {
  await seedCommittedSanctionsList(env.sql);
  if (langs.some((x) => x === "nl")) await laptop();
  for (const lang of langs) await walk(lang);
  ok(seen.length === 0, `nothing broke on any page${seen.length ? `: ${seen.slice(0, 3).join(" | ")}` : ""}`);
} finally { await browser.close(); server.close(); rmSync(dir, { recursive: true, force: true }); }
console.log(failed ? `${failed} FAILED` : "all ok"); process.exit(failed ? 1 : 0);
