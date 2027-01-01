// "Ask for the key" (cloud/src/askKeyPage.ts) as it is filmed: whoever asks on a laptop or a phone, whoever is asked on a phone with a real passkey
// ceremony (a virtual authenticator), and the page for the meeting, all open at once. Every state and its end in English and Dutch, by day and by
// night: what each of the three then says, that no page is wider than its screen, that its own policy blocks nothing, and that words can be read.
//   npx tsx test/browser/ask-key.check.ts [folder for pictures]
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Page } from "playwright";
import { handle } from "../../cloud/src/app.js";
import { addPerson, testCloud, type TestPerson } from "../support/cloud.js";
import { invoice } from "../support/fakeTeams.js";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
const shots = process.argv[2] ?? ""; if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string, more = "") => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}${more ? `: ${more}` : ""}`); } };
const c = testCloud(); let ahead = 0; c.clock.now = new Date();
const t = await c.tenant("made-up-firm"), tom = await addPerson(c, "made-up-firm", t.session, "clerk", "Tom de Wit"), anna = await addPerson(c, "made-up-firm", t.session, "cfo", "Anna Visser"); await addPerson(c, "made-up-firm", t.session, "owner", "Otto van Dam");
await invoice(c, t.id, "AP-1", { total: "1309.00" });
const PORT = 8900 + Math.floor(Math.random() * 90), ORIGIN = `http://localhost:${PORT}`; c.env.origin = ORIGIN; c.env.rpId = "localhost"; c.env.now = () => new Date(Date.now() + ahead);
c.env.alerts = { email: { name: "stand-in", send: async () => ({ ok: true }) } } as never; await c.env.sql.run("UPDATE users SET email = id || '@made-up.example'", []);
const server = createServer(async (req, res) => { const chunks: Buffer[] = []; for await (const x of req) chunks.push(x as Buffer); const r = await handle(new Request(`${ORIGIN}${req.url}`, { method: req.method!, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), c.env); res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); });
await new Promise<void>((r) => { server.listen(PORT, "127.0.0.1", () => { r(); }); });
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}); let signs = 1_000;
interface Screen { p: Page; errors: string[]; end(): Promise<void>; hold(x: TestPerson): Promise<void>; refuse(): Promise<void> }
async function screen(o: { w: number; hgt: number; nl: boolean; dark?: boolean; contrast?: boolean }): Promise<Screen> {
  const ctx = await browser.newContext({ viewport: { width: o.w, height: o.hgt }, deviceScaleFactor: o.w < 600 ? 2 : 1, locale: o.nl ? "nl-NL" : "en-GB", colorScheme: o.dark ? "dark" : "light", ...(o.contrast ? { forcedColors: "active" as const } : {}), timezoneId: "Europe/Amsterdam" }), p = await ctx.newPage(), errors: string[] = [];
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); }); p.on("pageerror", (e) => errors.push(String(e)));
  await ctx.addInitScript((s) => { if (s) sessionStorage.setItem("purser.cloud.session", s); }, JSON.stringify({ token: tom.session, exp: Date.now() + 8 * 3_600_000, slug: "made-up-firm" }));
  await ctx.addInitScript({ content: "globalThis.__name=(f)=>f" });
  const cdp = await ctx.newCDPSession(p); await cdp.send("WebAuthn.enable"); const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  return { p, errors, end: () => ctx.close(), refuse: async () => { await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false }); }, hold: async (x) => { await cdp.send("WebAuthn.clearCredentials", { authenticatorId }); await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: { credentialId: Buffer.from(x.passkey.credential_id, "base64url").toString("base64"), isResidentCredential: true, rpId: "localhost", privateKey: x.passkey.pk.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"), userHandle: Buffer.from(x.id).toString("base64"), signCount: signs += 100 } }); } };
}
async function look(s: Screen, name: string, says: RegExp): Promise<void> {
  await s.p.waitForFunction((r) => new RegExp(r.source, r.flags).test(document.querySelector("h1")?.textContent ?? ""), { source: says.source, flags: says.flags }, { timeout: 12_000 }).catch(() => undefined);
  const h = await s.p.locator("h1").innerText().catch(() => ""); ok(says.test(h), `${name}: ${h.replace(/\n/g, " ")}`);
  const m = await s.p.evaluate(() => { const lum = (v: string) => { const [r, g, b] = v.match(/[\d.]+/g)!.map(Number).slice(0, 3).map((x) => { const y = x / 255; return y <= 0.04045 ? y / 12.92 : ((y + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ground = (e: Element | null): string => { for (let x = e; x; x = x.parentElement) { const b = getComputedStyle(x).backgroundColor; if (!/rgba\(.*, 0\)|transparent/.test(b)) return b; } return "rgb(255,255,255)"; };
    const words = [...document.querySelectorAll<HTMLElement>("#ik *")].filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()));
    return { wide: document.documentElement.scrollWidth - innerWidth, broken: (() => { const h = document.querySelector('h1')!, t = document.createTreeWalker(h, 4), out: string[] = []; for (let n = t.nextNode(); n; n = t.nextNode()) for (const m of n.textContent!.matchAll(/\S+/g)) { const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); if (new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size > 1) out.push(m[0]); } return out; })(), small: words.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 14.5).map((e) => e.textContent), pale: words.map((e) => { const a = lum(getComputedStyle(e).color), b = lum(ground(e)); return [(Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), e.textContent] as const; }).filter(([r]) => r < 4.5).map(([r, x]) => `${r.toFixed(2)} ${x}`), low: [...document.querySelectorAll<HTMLElement>("#ik button, #ik a, #ik input")].filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 44).map((e) => e.textContent) }; });
  ok(m.wide <= 0, `${name}: no wider than its screen`); ok(!m.broken.length, `${name}: no word of the headline is broken`, m.broken.join(' | ')); ok(!m.small.length, `${name}: nothing is small`, m.small.join(" | ")); ok(!m.pale.length, `${name}: every word can be read`, m.pale.join(" | ")); ok(!m.low.length, `${name}: every button is large enough`, m.low.join(" | ")); ok(!s.errors.length, `${name}: no error`, s.errors.join(" | ").slice(0, 300));
  if (shots) await s.p.screenshot({ path: join(shots, `key-${name}.png`), fullPage: true });
}
const fresh = () => c.env.sql.run("DELETE FROM rate_hits", []).catch(() => undefined), last = async () => (await c.env.sql.first<{ answer_id: string; code: string; stage_id: string }>("SELECT * FROM key_checks ORDER BY asked_at DESC LIMIT 1"))!;
const VIEWS = [{ id: "phone-nl", ask: { w: 390, hgt: 844, nl: true }, of: { w: 390, hgt: 844, nl: true }, all: { w: 1280, hgt: 720, nl: true } }, { id: "laptop-en", ask: { w: 1440, hgt: 860, nl: false }, of: { w: 390, hgt: 844, nl: false, dark: true }, all: { w: 1280, hgt: 720, nl: false, dark: true } }, { id: "small-dark-nl", ask: { w: 320, hgt: 568, nl: true, dark: true }, of: { w: 320, hgt: 568, nl: true }, all: { w: 390, hgt: 844, nl: true } }] as const;
for (const v of VIEWS) {
  const nl = v.ask.nl, asks = await screen(v.ask), of = await screen(v.of), all = await screen(v.all); await of.hold(anna);
  const put = async (amount?: string) => { await fresh(); await asks.p.goto(`${ORIGIN}/key`); await asks.p.waitForSelector(".ik-row"); if (amount) await asks.p.fill("#ik-sum", amount); await asks.p.locator(".ik-row", { hasText: "Anna" }).click(); await asks.p.waitForSelector(".ik-code"); const r = await last(); await of.p.goto(`${ORIGIN}/key/a/${r.answer_id}`); await all.p.goto(`${ORIGIN}/key/s/${r.stage_id}`); return r; };
  const digits = async (x: string) => { await of.p.waitForSelector("#ik-two"); await of.p.fill("#ik-two", x); await of.p.locator("button", { hasText: nl ? "Dit ben ik" : "This is me" }).click(); };
  await asks.p.goto(`${ORIGIN}/key`); await look(asks, `${v.id}-1-ask`, nl ? /^Is het echt je collega\?$/ : /^Is it really them\?$/);
  const r = await put("48.000"); await look(asks, `${v.id}-2-say`, nl ? /cijfers tegen Anna/ : /digits to Anna/); ok((await asks.p.locator(".ik-code").innerText()) === r.code, `${v.id}: the digits stand there`); ok(/48[.,]000/.test(await asks.p.innerText("main")) && /Niemand tekende|Nobody signed/.test(await asks.p.innerText("main")), `${v.id}: what the records say of that amount`);
  await look(of, `${v.id}-3-asked`, nl ? /^Tom de Wit vraagt: ben jij dit/ : /^Tom de Wit asks: is this you/); ok(!(await of.p.content()).includes(`"${r.code}"`) && !(await of.p.innerText("main")).includes(r.code), `${v.id}: the digits are not on the page of who is asked`); await look(all, `${v.id}-4-stage`, nl ? /^Anna typt/ : /^Anna types/);
  await digits("1"); ok(/beide|both/.test(await of.p.innerText(".ik-said")), `${v.id}: one digit is not two`); await digits(r.code === "55" ? "56" : "55"); await of.p.waitForFunction(() => /Nog 2|2 more/.test(document.querySelector(".ik-said")?.textContent ?? "")); ok(true, `${v.id}: other digits are refused, and counted`);
  await digits(r.code); await look(of, `${v.id}-5-me`, nl ? /^Tom weet dat jij het bent\.$/ : /^Tom knows it is you\.$/); await look(asks, `${v.id}-6-here`, nl ? /^Anna gaf de sleutel\.$/ : /^Anna gave the key\.$/); await look(all, `${v.id}-7-stage-here`, nl ? /^Anna gaf/ : /^Anna gave/);
  await put("1309"); ok(/Niemand heeft hem nog getekend|Nobody signed it yet/.test(await asks.p.innerText("main")), `${v.id}: one of that amount does wait, and it says so`); await of.p.waitForSelector(".ik-go.not"); await of.p.locator(".ik-go.not").click(); await look(of, `${v.id}-8-not-me`, nl ? /^Tom is gewaarschuwd\.$/ : /^Tom is warned\.$/); await look(asks, `${v.id}-9-not`, nl ? /^Dit is niet Anna\.$/ : /^This is not Anna\.$/); await look(all, `${v.id}-10-stage-not`, nl ? /^Dit is niet/ : /^This is not/);
  await put(); ahead += 181_000; await look(asks, `${v.id}-11-none`, nl ? /^Er kwam geen sleutel\.$/ : /^No key came\.$/); ok(!/nep|fake|fraud/i.test(await asks.p.innerText("main")), `${v.id}: silence is not called a fake`); await look(of, `${v.id}-12-late`, nl ? /^Te laat\.$/ : /^Too late\.$/);
  await put(); await of.hold(tom); await of.p.waitForSelector(".ik-go.not"); await of.p.locator(".ik-go.not").click(); await of.p.waitForFunction(() => /eigen passkey|own passkey/.test(document.querySelector(".ik-said")?.textContent ?? "")); ok(true, `${v.id}: somebody else's passkey is refused`); await of.refuse(); await of.p.locator(".ik-go.not").click(); await of.p.waitForFunction(() => /gestopt|stopped/.test(document.querySelector(".ik-said")?.textContent ?? "")); ok(true, `${v.id}: a passkey check that was stopped sends nothing`); ahead += 181_000;
  for (const s of [asks, of, all]) await s.end();
}
const bare = await screen({ w: 390, hgt: 844, nl: true, contrast: true }); await bare.p.goto(`${ORIGIN}/key/a/${"A".repeat(32)}`); await bare.p.waitForFunction(() => /er niet/.test(document.querySelector("h1")?.textContent ?? "")); ok(true, "an address that is none says so"); await bare.p.evaluate(() => { sessionStorage.clear(); }); await bare.end();
await browser.close(); server.close(); c.close();
console.log(failed ? `${failed} failed` : "all well"); process.exit(failed ? 1 : 0);
