// The full demo's own path at /try/full (cloud/src/try/oneSlip.ts, 24 Dec 2026), in Chromium with a virtual passkey against
// Purser Cloud in this process (src/cli/judgeTry.ts): one invoice is read, signed, one cent more is refused, the signed
// amount is paid, and the paper ends as the receipt. On a phone and a desktop, light and dark, with a photo of every state.
//
// It fails when: the main button is out of view on opening a screen; more than one solid button shows; a screen says more
// than 45 words outside the paper (the receipt's facts are part of it: they are printed with the note; the engine's own reason for a hold is shown whole); text has less contrast than 4.5 to 1; something is wider than the screen; a passkey
// prompt opens beyond the two; the cent is not refused; more than one transfer exists; or a page error is thrown.
//   npx tsx test/browser/one-slip.check.ts [shots dir] [--part main|keys|bad|ways|more|dutch] [--view phone-light|phone-dark|desk-light|desk-dark] [--scale 2]
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { BrowserContext, CDPSession, Page, Route } from "playwright";
import { startJudge } from "../../src/cli/judge.js";
import { OFFLINE_TRY_NOTE, OFFLINE_TRY_NOTE_NL } from "../../src/cli/judgeTry.js";
import { AGENTS, BOOKS } from "../../cloud/src/tryCopy.js";
import { SLIP_COPY } from "../../cloud/src/try/oneSlipCopy.js";
import { useCloudPqSecret } from "../../cloud/src/pqSigning.js";
import { launchBrowser } from "./support/browser.js";

const args = process.argv.slice(2), opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const shots = args[0] && !args[0].startsWith("--") ? args[0] : "test-results/one-slip", part = opt("--part"), only = opt("--view"), scale = Number(opt("--scale") ?? 0);
mkdirSync(shots, { recursive: true });
const K = SLIP_COPY.en, VIEWS = { "phone-light": [390, 844, "light"], "phone-dark": [390, 844, "dark"], "desk-light": [1440, 900, "light"], "desk-dark": [1440, 900, "dark"] } as const;
type View = keyof typeof VIEWS;
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

// Agent to agent signs passports with the company's own keys: a secret made here, for this process only.
useCloudPqSecret(randomBytes(32).toString("hex"));
const judge = await startJudge(0), base = judge.url.replace("127.0.0.1", "localhost");
const browser = await launchBrowser();

interface Visit { ctx: BrowserContext; page: Page; cdp: CDPSession; auth: string; view: View; prompts: () => Promise<{ create: number; get: number }>; pays: { amount: string; outcome: string; before: number; after: number }[]; errors: string[] }
async function visit(view: View, path = "/try/full", o: { prf?: boolean; mldsa?: boolean; passkeys?: boolean } = {}): Promise<Visit> {
  const [width, height, colorScheme] = VIEWS[view];
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme, deviceScaleFactor: scale || (width < 500 ? 2 : 1), hasTouch: width < 500, acceptDownloads: true });
  const page = await ctx.newPage(), errors: string[] = [], pays: Visit["pays"] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on("response", async (r) => { if (/\/proposals\/[^/]+\/pay$/.test(r.url())) { try { const j = await r.json() as { outcome: string; transfers_before: number; transfers_after: number }, b = r.request().postDataJSON() as { terms: { amount: string } }; pays.push({ amount: b.terms.amount, outcome: j.outcome, before: j.transfers_before, after: j.transfers_after }); } catch { /* the page went on */ } } });
  await page.addInitScript(() => { const w = window as unknown as { prompts: { create: number; get: number } }; w.prompts = { create: 0, get: 0 }; if (!navigator.credentials) return; for (const k of ["create", "get"] as const) { const f = navigator.credentials[k].bind(navigator.credentials) as (o: unknown) => Promise<Credential | null>; (navigator.credentials as unknown as Record<string, unknown>)[k] = (x: unknown) => { w.prompts[k]++; sessionStorage.setItem("prompts", JSON.stringify({ ...JSON.parse(sessionStorage.getItem("prompts") ?? '{"create":0,"get":0}'), [k]: JSON.parse(sessionStorage.getItem("prompts") ?? '{"create":0,"get":0}')[k] + 1 })); return f(x); }; } });
  if (o.passkeys === false) await page.addInitScript(() => { Object.defineProperty(window, "PublicKeyCredential", { value: undefined }); });
  // Today's devices make ES256 passkeys; Chromium's newest virtual one would take the page's first choice, ML-DSA (as in try-clone-reject.check.ts).
  if (o.prf && !o.mldsa) await page.addInitScript(() => { const f = navigator.credentials.create.bind(navigator.credentials); navigator.credentials.create = (x) => f(x?.publicKey ? { ...x, publicKey: { ...x.publicKey, pubKeyCredParams: x.publicKey.pubKeyCredParams.filter((p) => p.alg === -7) } } : x); });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", ...(o.prf ? { ctap2Version: "ctap2_1" as const, hasPrf: true } : {}), transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await page.goto(`${base}${path}`, { waitUntil: "load" });
  return { ctx, page, cdp, auth: authenticatorId, view, pays, errors, prompts: () => page.evaluate(() => JSON.parse(sessionStorage.getItem("prompts") ?? '{"create":0,"get":0}')) };
}
const at = (v: Visit, stage: string, timeout = 90_000) => v.page.locator(`.slip[data-at="${stage}"]`).waitFor({ timeout });
const button = (v: Visit, name: string | RegExp) => v.page.locator(".slip .sl-go", { hasText: name });
const press = async (v: Visit, name: string | RegExp) => { await button(v, name).first().waitFor({ timeout: 90_000 }); await button(v, name).first().click(); };
const linkTo = (v: Visit, name: string | RegExp) => v.page.locator(".slip .sl-a", { hasText: name }).first();
const h1 = (v: Visit) => v.page.locator(".slip h1").innerText();

/** What every screen is held to, and its photo. */
async function look(v: Visit, name: string, o: { solid?: number; settle?: number } = {}): Promise<void> {
  await v.page.waitForTimeout(o.settle ?? 700);
  const m = await v.page.evaluate((notes) => {
    const px = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    // Helpers as methods, not as named functions: tsx would wrap those in __name, which the page does not have (test/page-functions.test.ts).
    const h = { vis(e: Element): boolean { const b = e.getBoundingClientRect(), c = getComputedStyle(e); return b.width > 0 && b.height > 0 && c.visibility !== "hidden" && c.display !== "none"; },
      skip(e: Element): boolean { return !!e.closest(".sl-paper, .sl-note, .sl-facts, .sl-why, .scene, .sl-morelist, .sl-lang") || !h.vis(e); },
      lum(c: number[]): number { const f = c.slice(0, 3).map((x) => { const s = x / 255; return s <= .03928 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; }); return .2126 * f[0]! + .7152 * f[1]! + .0722 * f[2]!; },
      rgb(c: string): number[] { px.clearRect(0, 0, 1, 1); px.fillStyle = "#000"; px.fillStyle = c; px.fillRect(0, 0, 1, 1); return [...px.getImageData(0, 0, 1, 1).data]; },
      ground(e: Element | null): number[] { for (let x = e; x; x = x.parentElement) { const c = h.rgb(getComputedStyle(x).backgroundColor); if (c[3]! > 250) return c; } return h.rgb(getComputedStyle(document.body).backgroundColor); } };
    const root = document.querySelector(".slip")!, solid = [...root.querySelectorAll(".sl-go")].filter((e) => h.vis(e)), b = solid[0]?.getBoundingClientRect();
    let words = 0; const seen: string[] = [], low: string[] = [];
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) { const t = notes.reduce((x, y) => x.replace(y, ""), n.textContent!).trim(), e = n.parentElement!; if (!t || !h.vis(e)) continue; if (e.closest("details:not([open]) > :not(summary)")) continue; if (!h.skip(e)) { const w = t.split(/\s+/).filter((x) => /[\p{L}\p{N}]/u.test(x)); words += w.length; seen.push(t); }
      if (e.closest(".o")) continue; const f = h.rgb(getComputedStyle(e).color), g = h.ground(e), a = h.lum(f), z = h.lum(g), r = (Math.max(a, z) + .05) / (Math.min(a, z) + .05); if (r < 4.5) low.push(`${t.slice(0, 30)} ${r.toFixed(2)}`); }
    const wide = [...document.querySelectorAll("body *")].filter((e) => h.vis(e) && !e.closest(".purser-print") && (e.getBoundingClientRect().right > innerWidth + 1 || e.getBoundingClientRect().left < -1) && !e.closest(".scene") && getComputedStyle(e).position !== "absolute").map((e) => e.tagName + "." + (e as HTMLElement).className).slice(0, 4);
    const cut = [...root.querySelectorAll("h1,p,dd,dt,button,a,summary,li")].filter((e) => h.vis(e) && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== "inline").map((e) => (e.textContent ?? "").slice(0, 40));
    const small = [...root.querySelectorAll("*")].filter((e) => h.vis(e) && [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent!.trim()) && parseFloat(getComputedStyle(e).fontSize) < 14 && !e.closest(".scene")).map((e) => e.textContent!.slice(0, 30));
    return { solid: solid.length, words, seen, low, wide, cut, small, scroll: document.documentElement.scrollWidth > innerWidth, inView: !b || (b.top >= 0 && b.bottom <= innerHeight), at: b ? Math.round(b.bottom) : 0, y: scrollY, styled: document.querySelectorAll(".slip [onclick]").length };
  }, [OFFLINE_TRY_NOTE, OFFLINE_TRY_NOTE_NL]); // the offline copy's own sentence is not on the hosted page
  const w = `${v.view} ${name}`;
  ok(m.solid <= (o.solid ?? 1), `${w}: one solid button (${m.solid})`);
  ok(m.inView, `${w}: the main button is in view (its foot at ${m.at}, page at ${m.y})`);
  ok(m.words <= 45, `${w}: ${m.words} words${m.words > 45 ? `: ${m.seen.join(" | ")}` : ""}`);
  ok(!m.low.length, `${w}: every text reads (4.5 to 1)${m.low.length ? `: ${m.low.join("; ")}` : ""}`);
  ok(!m.scroll && !m.wide.length, `${w}: nothing is wider than the screen ${m.wide.join(" ")}`);
  ok(!m.cut.length && !m.small.length, `${w}: no text cut off or under 14px ${[...m.cut, ...m.small].join(" | ")}`);
  await v.page.screenshot({ path: join(shots, `${v.view}-${name}.png`) });
  if (await v.page.evaluate(() => document.documentElement.scrollHeight > innerHeight + 40)) await v.page.screenshot({ path: join(shots, `${v.view}-${name}-full.png`), fullPage: true });
}
const seal = (v: Visit) => v.page.locator(".sl-seal").evaluate((e) => ({ ...(e as HTMLElement).dataset }) as Record<string, string>);
const done = async (v: Visit) => { ok(!v.errors.length, `${v.view}: no page error ${v.errors.join(" | ")}`); await v.ctx.close(); };
const toSign = async (v: Visit) => { await press(v, K.startGo); await at(v, "sign"); };
const toCent = async (v: Visit) => { await toSign(v); await press(v, K.make); await press(v, /^Sign €1,850\.00 with /); await at(v, "cent"); };
/** One answer lost on its way back: the server did its work, the page hears nothing. */
const lose = (route: Route) => route.fetch().then(() => route.abort());

/** The receipt's note: wide, and level with the heading; on a phone right under it. */
async function noteAt(v: Visit): Promise<void> {
  const b = await v.page.evaluate(() => { const n = document.querySelector(".sl-note")!.getBoundingClientRect(), h = document.querySelector(".slip h1")!.getBoundingClientRect(), f = document.querySelector(".sl-facts")!.getBoundingClientRect(); return { w: Math.round(n.width), top: Math.round(n.top - h.top), under: Math.round(n.top - h.bottom), facts: Math.round(f.top - n.bottom) }; });
  ok(v.view.startsWith("desk") ? b.w >= 620 && Math.abs(b.top) <= 12 : b.w >= 350 && b.under >= 0 && b.under < 40 && b.facts >= 0, `${v.view}: the payment note is large and level with the heading (${JSON.stringify(b)})`);
}
/** Pressed: the post-quantum key is added with one touch, and the next payment that is signed carries both signatures. */
async function bothKeys(v: Visit): Promise<void> {
  await look(v, "5-paid-key");
  const line = v.page.locator(".sl-second"), q = await v.prompts();
  ok((await line.innerText()).includes(K.secondLine) && await line.locator(".sl-key").evaluate((e) => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; }), `${v.view}: the post-quantum key is offered in plain sight, in view without scrolling`);
  await linkTo(v, K.second).click(); await v.page.locator(".sl-second", { hasText: K.secondDone }).waitFor({ timeout: 90_000 }); let p = await v.prompts(); ok(p.create === q.create && p.get === q.get + 1, "the second key costs one touch, on a press"); await look(v, "5-second-key");
  // The next payment in this company: one touch, both signatures, and the note names both.
  const both = v.page.waitForRequest((r) => /\/proposals\/[^/]+\/approve$/.test(r.url()), { timeout: 180_000 }); await linkTo(v, K.signNext).click(); await at(v, "own"); await v.page.locator(".sl-form option").first().waitFor({ state: "attached" }); ok(await v.page.locator("#o-amt").inputValue() !== "1,850.00", "the second invoice does not start on the paid amount (it would be held as a duplicate)"); await press(v, K.startGo); await at(v, "sign"); await press(v, /^Sign €[\d,]+\.00 with /);
  ok(!!((await both).postDataJSON() as { pq?: unknown }).pq, "after the second key the approval carries both signatures"); await at(v, "cent"); await v.page.locator(".sl-links .sl-a").first().click(); await at(v, "paid"); await v.page.locator(".sl-note canvas").first().waitFor(); await v.page.locator(".sl-facts li", { hasText: K.factBooked }).waitFor({ timeout: 60_000 }); await look(v, "5-both-keys", { settle: 1900 }); await noteAt(v); ok((await v.page.locator(".sl-facts").innerText()).includes(K.factBoth), "the list says that both keys signed, where it can be read on a phone");
  p = await v.prompts(); ok(p.create === q.create && p.get === q.get + 2, `and it cost one touch (${p.create}, ${p.get})`); ok(await line.locator(".sl-key").count() === 0, "with both keys there is nothing more to add");
}
/** 27 Dec 2026 (the owner: "it is not working"): Safari wants a fresh tap for its prompt, and a passkey may turn out to give no key material. Both are said, and neither is a dead end. */
async function secondKeySays(): Promise<void> {
  const paid = async (v: Visit) => { await toCent(v); await press(v, K.centGo); await at(v, "refused"); await press(v, K.pay); await at(v, "paid"); };
  let v = await visit("phone-light", "/try/full", { prf: true }); await paid(v);
  await v.page.evaluate(() => { Object.defineProperty(navigator, "userActivation", { configurable: true, value: { isActive: false, hasBeenActive: true } }); });
  const q = await v.prompts(), line = v.page.locator(".sl-second"); await linkTo(v, K.second).click(); await line.filter({ hasText: K.secondTap }).waitFor({ timeout: 60_000 });
  ok((await v.prompts()).get === q.get, "with the tap spent, no prompt opens that the browser would refuse: one more tap is asked for"); await look(v, "5-second-tap");
  await line.locator(".sl-key").click(); await line.filter({ hasText: K.secondDone }).waitFor({ timeout: 60_000 }); ok((await v.prompts()).get === q.get + 1, "that tap opens the one prompt, and the key is added"); await done(v);
  v = await visit("phone-light", "/try/full", { prf: true }); await paid(v);
  await v.page.evaluate(() => { const f = navigator.credentials.get.bind(navigator.credentials); let n = 0; navigator.credentials.get = async (x) => { if (n++ === 0) throw new DOMException("no", "NotAllowedError"); const c = await f(x) as PublicKeyCredential; c.getClientExtensionResults = () => ({}); return c; }; });
  const l2 = v.page.locator(".sl-second"); await linkTo(v, K.second).click(); await l2.filter({ hasText: K.secondStopped.split("{method}")[1]!.trim() }).waitFor({ timeout: 60_000 }); ok(await linkTo(v, K.second).isEnabled(), "a prompt that was stopped is said, and can be tried again"); await look(v, "5-second-stopped");
  await linkTo(v, K.second).click(); await l2.filter({ hasText: K.secondCannot }).waitFor({ timeout: 60_000 }); ok(await l2.locator(".sl-key").count() === 0, "a passkey that cannot hold one is said, with no button that would fail again"); await look(v, "5-second-cannot"); await done(v);
}
/** The whole way with a passkey that can hold a second key, the owner's heart of the product. On the phone the answer that says the key was added is lost. */
async function keys(view: View): Promise<void> {
  console.log(`\n== ${view}: passkey plus post-quantum key`);
  const v = await visit(view, "/try/full", { prf: true }); await toCent(v); const p = await v.prompts(); ok(p.create === 1 && p.get === 1, `still two prompts before the refusal (${p.create}, ${p.get})`);
  await press(v, K.centGo); await at(v, "refused"); await press(v, K.pay); await at(v, "paid"); await v.page.locator(".sl-note canvas").first().waitFor(); await v.page.locator(".sl-facts li", { hasText: K.factBooked }).waitFor({ timeout: 60_000 }); await noteAt(v);
  let lost = 0; if (view === "phone-light") await v.page.route("**/passkey/pq/finish", (r) => { lost++; return lose(r); });
  await bothKeys(v); if (view === "phone-light") ok(lost === 1, "the answer that said it was added never came, and the page still said what is true"); await done(v);
}

async function main(view: View): Promise<void> {
  console.log(`\n== ${view}: read, sign, one cent, paid`);
  const v = await visit(view);
  await v.page.waitForTimeout(4200); ok(await h1(v) === K.startHead, "the start's heading");
  await look(v, "1-start");
  await press(v, K.startGo); await at(v, "read"); await v.page.waitForTimeout(150); await v.page.screenshot({ path: join(shots, `${view}-2-read.png`) });
  await at(v, "sign"); ok(await h1(v) === K.signHead, "it goes on to signing by itself");
  let s = await seal(v); ok(s.state === "waiting", "the seal is open before anybody signed");
  await look(v, "3-sign");
  const all = v.page.locator(".sl-more > details > summary"); await all.click(); await v.page.waitForTimeout(250); await v.page.screenshot({ path: join(shots, `${view}-3-sign-details.png`), fullPage: true });
  await v.page.locator(".sl-exact > summary").click(); const exact = JSON.parse(await v.page.locator(".sl-exact pre").innerText()) as Record<string, unknown>; ok(exact.amount === "1850.00" && Object.keys(exact).length > 8 && await v.page.evaluate(() => { const pre = document.querySelector(".sl-exact pre")!.getBoundingClientRect(), rows = document.querySelector(".sl-rows")!.getBoundingClientRect(); return document.documentElement.scrollWidth <= innerWidth && pre.width >= rows.width - 2; }), `every signed field can be read before the press (${Object.keys(exact).length})`);
  await v.page.waitForTimeout(250); await v.page.screenshot({ path: join(shots, `${view}-3-sign-exact.png`), fullPage: true }); await v.page.locator(".sl-exact > summary").click(); await all.click();
  const p0 = await v.prompts(); ok(p0.create === 0 && p0.get === 0, "no passkey prompt before a press");
  await press(v, K.make); await button(v, /^Sign €1,850\.00 with /).waitFor({ timeout: 60_000 });
  ok((await seal(v)).state === "waiting", "making a passkey signs nothing: the seal is still open"); await look(v, "3-sign-key");
  await press(v, /^Sign €1,850\.00 with /); await at(v, "cent"); s = await seal(v);
  ok(s.state === "signed" && /^[0-9a-f]{64}$/.test(s.sha ?? ""), "the seal is drawn from this payment's own hash"); const signed = s.sha;
  await look(v, "4-cent", { settle: 1900 });
  await press(v, K.centGo); await at(v, "refused"); s = await seal(v);
  ok(s.state === "refused" && s.sha === signed && /^[0-9a-f]{64}$/.test(s.asked ?? "") && s.asked !== signed, "refused: the seal splits on the two real hashes");
  ok(/You signed €1,850\.00\. Someone asked for €1,850\.01\./.test(await v.page.locator(".sl-line").innerText()), "what was signed and what was asked");
  await look(v, "4-refused", { settle: 1200 });
  await button(v, K.pay).dblclick(); await at(v, "paid");
  await v.page.locator(".sl-facts li", { hasText: K.factBooked }).waitFor({ timeout: 60_000 }); await v.page.locator(".sl-note canvas").first().waitFor({ timeout: 30_000 });
  await look(v, "5-paid", { settle: 1600 });
  await noteAt(v);
  const facts = await v.page.locator(".sl-facts").innerText(); ok(facts.includes(K.factCent) && facts.includes("€1,850.00 was paid once, with test money"), `the facts: ${facts.replace(/\n/g, " / ")}`);
  const p1 = await v.prompts(); ok(p1.create === 1 && p1.get === 1, `two passkey prompts in all (${p1.create} made, ${p1.get} signed)`);
  ok(v.pays.length === 2 && v.pays[0]!.amount === "1850.01" && v.pays[0]!.outcome === "refused" && v.pays[0]!.after === v.pays[0]!.before && v.pays[1]!.outcome === "paid" && v.pays[1]!.after - v.pays[1]!.before === 1, `one cent refused, nothing moved, then one transfer: ${JSON.stringify(v.pays)}`);
  await v.page.locator(".sl-moref > summary").click(); await v.page.screenshot({ path: join(shots, `${view}-5-paid-more.png`), fullPage: true });
  ok(await linkTo(v, K.second).count() === 0, "no second key is offered where this passkey cannot hold one");
  await done(v);
}

async function bad(): Promise<void> {
  console.log("\n== every bad moment");
  // No passkey support, and the three ways a start is turned down.
  let v = await visit("phone-light", "/try/full", { passkeys: false }); await look(v, "x-no-passkey"); ok(await button(v, K.startGo).count() === 0, "no passkey: said before the press, no dead button"); await done(v);
  for (const [k, status, message, words] of [["limit", 429, "Enough test companies were started from this network in the last hour. Please try again in an hour.", K.limitNetwork], ["day", 429, "Today's test companies are all taken. Please try again tomorrow.", K.limitDay], ["paused", 503, "The hands-on demo is paused right now. Please try again later.", K.paused]] as const) {
    v = await visit("phone-light"); await v.page.route("**/v1/try/start", (r) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify({ code: k, message }) }));
    await press(v, K.startGo); await v.page.locator(".sl-said", { hasText: words }).waitFor(); if (k === "limit") await look(v, "x-limit"); ok(await button(v, K.runs).count() === 1, `${k}: the way on is a recorded run`); await done(v);
  }
  v = await visit("phone-dark"); await v.page.route("**/v1/try/start", (r) => r.abort()); await press(v, K.startGo); await v.page.locator(".sl-said", { hasText: K.noStart }).waitFor(); await look(v, "x-offline"); ok(await button(v, K.startGo).count() === 1, "no connection: the button stays"); await done(v);

  // Cancelled, then an answer lost on the cent, a reload while signed, an answer lost on the payment.
  v = await visit("desk-light"); await toSign(v);
  await v.cdp.send("WebAuthn.setUserVerified", { authenticatorId: v.auth, isUserVerified: false });
  await press(v, K.make); await v.page.locator(".sl-said", { hasText: /\w/ }).waitFor({ timeout: 60_000 }); await look(v, "x-cancelled"); ok(await button(v, K.make).count() === 1 && (await seal(v)).state === "waiting", "cancelled: nothing signed, the same button");
  await v.cdp.send("WebAuthn.setUserVerified", { authenticatorId: v.auth, isUserVerified: true });
  await v.page.reload(); await at(v, "sign"); ok(await h1(v) === K.signHead && (await seal(v)).state === "waiting", "reloaded before signing: the same payment to sign");
  await press(v, K.make); await press(v, /^Sign €1,850\.00/); await at(v, "cent"); const before = await v.prompts();
  await v.page.route("**/pay", lose); await press(v, K.centGo); await v.page.locator(".sl-said", { hasText: K.centAgain }).waitFor({ timeout: 60_000 });
  ok(await v.page.locator('.slip[data-at="cent"]').count() === 1 && (await seal(v)).state === "signed", "no answer to the cent: not called refused, offered again"); await look(v, "x-cent-unknown");
  await v.page.reload(); await at(v, "cent"); const after = await v.prompts(); ok(after.get === before.get && after.create === before.create, "a reload keeps the signature: no new prompt");
  await v.page.unroute("**/pay"); await press(v, K.centGo); await at(v, "refused"); await v.page.reload(); await at(v, "refused"); ok((await seal(v)).state === "refused", "reloaded on the refusal: still refused, from the same two hashes");
  await v.page.route("**/pay", lose); const sent = v.pays.length; await press(v, K.pay); await at(v, "paid", 60_000); ok(v.pays.length <= sent + 1, "no answer to the payment: the state is read and it was paid; nothing sent twice");
  ok(!(await v.page.locator(".sl-facts").innerText()).includes("paid once"), "without the answer's own count the receipt does not say once"); await v.page.unroute("**/pay");
  await v.page.reload(); await at(v, "paid"); ok(true, "a reload shows the receipt again"); await done(v);
  // Sent and never answered, and the state cannot be read: a reload says it is not known, sends nothing, and later shows what is true.
  v = await visit("desk-light"); await toCent(v); await press(v, K.centGo); await at(v, "refused"); await v.page.route("**/pay", (r) => r.abort()); await v.page.route("**/v1/engine/invoices", (r) => r.abort()); await press(v, K.pay); await at(v, "paying"); await button(v, K.checkAgain).waitFor({ timeout: 60_000 });
  await look(v, "x-pay-unknown"); ok(await h1(v) === K.unsureHead && !/refused|nothing was paid/i.test(await v.page.locator(".slip").innerText()), "no answer to the payment: not known yet, never refused or not paid"); await v.page.unroute("**/v1/engine/invoices");
  await v.page.unroute("**/pay"); let resent = 0; v.page.on("request", (r) => { if (r.method() === "POST" && /\/(pay|retry)$/.test(r.url())) resent++; }); await v.page.reload(); await at(v, "paying"); await v.page.locator(".sl-said", { hasText: K.notPaidYet }).waitFor({ timeout: 60_000 }); ok(resent === 0 && await h1(v) === K.notYetHead, "a reload reads that it was not paid, and sends nothing"); await look(v, "x-pay-not-yet");
  await press(v, K.pay); await at(v, "paid"); ok(resent === 1 && v.pays.at(-1)!.amount === "1850.00", "one press, one payment of what was signed"); await done(v);

  // Terms that cannot be read, a changed cent that is accepted, an expired payment.
  v = await visit("desk-dark"); await v.page.route("**/terms", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ terms: { amount: "1850.00" }, terms_sha256: "0".repeat(64) }) }));
  await press(v, K.startGo); await v.page.locator(".sl-line", { hasText: K.noTerms }).waitFor({ timeout: 90_000 }); await look(v, "x-unread"); ok(await button(v, /^(Sign|Make)/).count() === 0, "terms that are not this payment's: nothing to sign"); await v.page.unroute("**/terms");
  await press(v, K.again); await press(v, K.make); await press(v, /^Sign €1,850\.00/); await at(v, "cent");
  await v.page.route("**/pay", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ outcome: "expired" }) })); await press(v, K.centGo); await at(v, "expired"); await look(v, "x-expired"); ok(await h1(v) === K.expired, "expired is called expired, never refused");
  await v.page.unroute("**/pay"); await done(v);
  v = await visit("phone-light"); await toCent(v); await v.page.route("**/pay", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ outcome: "paid", transfers_before: 1, transfers_after: 2 }) }));
  await press(v, K.centGo); await at(v, "stop"); await look(v, "x-stop"); ok(await v.page.locator(".slip .sl-go").count() === 0, "a changed cent that is accepted stops the page"); await done(v);
}

/** Left at the worst moment, the keyboard alone, and the narrowest phone. */
async function ways(): Promise<void> {
  console.log("\n== a way on, the keyboard, 320 px");
  // Back in the browser after the passkey answered and before Purser did: the signature is kept, nothing is asked again.
  let v = await visit("phone-light"); await toSign(v); await press(v, K.make); await button(v, /^Sign €1,850\.00 with /).waitFor({ timeout: 60_000 });
  let free = (): void => undefined; const held = new Promise<void>((r) => { free = r; });
  await v.page.route("**/approve", async (r) => { const a = await r.fetch(); await held; await r.fulfill({ response: a }).catch(() => undefined); });
  const asked = v.page.waitForResponse(/\/approve$/, { timeout: 60_000 }).catch(() => null), sent = v.page.waitForRequest(/\/approve$/, { timeout: 60_000 }); await press(v, /^Sign €1,850\.00 with /); await sent; await v.page.waitForTimeout(2500);
  await v.page.goBack(); await at(v, "start"); free(); await asked; await v.page.waitForTimeout(500);
  const p = await v.prompts(); await press(v, K.startGo); await at(v, "cent"); ok((await v.prompts()).get === p.get && (await seal(v)).state === "signed", "left right after the passkey: it goes on signed, with no new prompt");
  // The cent skipped, the payment lost before it reached Purser: the button that is left sends what was signed.
  let cut = 0; await v.page.route("**/pay", (r) => (cut++ === 0 ? r.abort() : r.continue())); await v.page.locator(".sl-links .sl-a").first().click(); await v.page.locator(".sl-said", { hasText: K.notPaidYet }).waitFor({ timeout: 60_000 });
  await look(v, "w-not-paid-yet"); ok(await linkTo(v, K.restart).count() === 1, "and there is a way out"); await press(v, K.pay); await at(v, "paid"); ok(v.pays.length === 1 && v.pays[0]!.amount === "1850.00" && v.pays[0]!.after - v.pays[0]!.before === 1, `it sent the signed amount, once: ${JSON.stringify(v.pays)}`); await done(v);
  // The first payment's answer comes after the visitor went on to an own invoice: the passkey signs what the slip shows.
  v = await visit("desk-light"); let late = (): void => undefined; const slow = new Promise<void>((r) => { late = r; }); let first = true;
  await v.page.route(/\/invoices\/[^/]+\/pay$/, async (r) => { if (!first) return r.continue(); first = false; const a = await r.fetch(); await slow; await r.fulfill({ response: a }).catch(() => undefined); });
  const begun = v.page.waitForRequest(/\/invoices\/[^/]+\/pay$/, { timeout: 90_000 }); await press(v, K.startGo); await begun; await v.page.goBack(); await at(v, "start"); await linkTo(v, K.startOwn).click(); await at(v, "own"); await v.page.locator(".sl-form option").first().waitFor({ state: "attached", timeout: 60_000 });
  await v.page.fill("#o-amt", "950"); await press(v, K.startGo); await at(v, "sign"); await press(v, K.make); await button(v, /^Sign €950\.00 with /).waitFor({ timeout: 60_000 }); late(); await v.page.waitForTimeout(1500);
  const shown = (await seal(v)).sha, sentUp = v.page.waitForRequest(/\/approve$/, { timeout: 60_000 }); await press(v, /^Sign €950\.00 with /); const up = (await sentUp).postDataJSON() as { terms_sha256: string }; await at(v, "cent");
  ok(up.terms_sha256 === shown && (await v.prompts()).get === 1 && /€950\.00/.test(await v.page.locator(".sl-amt").innerText()), "a late answer about the first invoice: the passkey signs the €950.00 on the slip"); await done(v);
  // The keyboard alone, from the start to the receipt: Tab to the one button, Enter.
  v = await visit("desk-dark"); await v.page.locator(".slip h1").waitFor();
  const tab = async (name: string | RegExp) => { await button(v, name).first().waitFor({ timeout: 90_000 }); for (let i = 0; i < 25; i++) { const t = await v.page.evaluate(() => document.activeElement?.textContent ?? ""); if (typeof name === "string" ? t === name : name.test(t)) { await v.page.keyboard.press("Enter"); return i; } await v.page.keyboard.press("Tab"); } throw new Error(`the keyboard does not reach ${String(name)}`); };
  await tab(K.startGo); await at(v, "sign");
  await v.cdp.send("WebAuthn.setUserVerified", { authenticatorId: v.auth, isUserVerified: false }); await tab(K.make); await v.page.locator(".sl-said", { hasText: /\w/ }).waitFor({ timeout: 60_000 });
  ok(await v.page.evaluate(() => document.activeElement?.textContent) === K.make && (await v.page.locator("#say").innerText()).length > 0, "a cancelled prompt: the focus is back on the button, and it was said aloud");
  await v.cdp.send("WebAuthn.setUserVerified", { authenticatorId: v.auth, isUserVerified: true }); const steps = [await tab(K.make), await tab(/^Sign €1,850\.00 with /)]; await at(v, "cent"); steps.push(await tab(K.centGo)); await at(v, "refused"); steps.push(await tab(K.pay)); await at(v, "paid"); ok(true, `the keyboard alone reaches the receipt (Tabs: ${steps.join(", ")})`); await done(v);
  // 320 px: nothing wider than the screen, on every step.
  v = await visit("phone-light"); await v.page.setViewportSize({ width: 320, height: 640 });
  const fits = async (n: string) => { await v.page.waitForTimeout(900); ok(await v.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".slip :is(h1,p,dd,dt,button,a,li)")].every((e) => e.getBoundingClientRect().right <= innerWidth + 1)), `320 px ${n}: nothing is wider than the screen`); await v.page.screenshot({ path: join(shots, `w-320-${n}.png`), fullPage: true }); };
  await fits("start"); await toSign(v); await fits("sign"); await press(v, K.make); await press(v, /^Sign /); await at(v, "cent"); await fits("cent"); await press(v, K.centGo); await at(v, "refused"); await fits("refused"); await press(v, K.pay); await at(v, "paid"); await fits("paid"); await done(v);
}

async function moreParts(): Promise<void> {
  console.log("\n== own details, held, the small one, the second key, the books, the old screens' names");
  let v = await visit("phone-light"); await linkTo(v, K.startOwn).click(); await at(v, "own"); await v.page.locator(".sl-form option").first().waitFor({ state: "attached", timeout: 60_000 }); await look(v, "6-own");
  await v.page.fill("#o-amt", "99"); await press(v, K.startGo); await v.page.locator(".sl-said", { hasText: K.ownRange }).waitFor(); await v.page.fill("#o-amt", "2.345,50"); await press(v, K.startGo); await at(v, "sign"); ok(/€2,345\.50/.test(await v.page.locator(".sl-amt").innerText()), "your own amount is on the slip"); await look(v, "6-own-sign"); await done(v);
  for (const view of ["phone-light", "desk-dark"] as const) { v = await visit(view); await linkTo(v, K.startOwn).click(); await at(v, "own"); await v.page.locator(".sl-moref > summary").click(); await linkTo(v, K.stops.bank!).click(); await at(v, "held"); await look(v, "7-held"); ok(await h1(v) === K.heldHead && await v.page.locator(".sl-seal").evaluate((e) => (e as HTMLElement).dataset.state) === "waiting", "held: the engine's reason, an open seal"); await done(v); }
  v = await visit("desk-light"); await toCent(v); await v.page.locator(".sl-links .sl-a").first().click(); await at(v, "paid"); ok(!(await v.page.locator(".sl-facts").innerText()).includes(K.factCent), "skipped: the receipt does not say a cent was refused"); await linkTo(v, K.small).click(); await at(v, "paid"); await v.page.locator("h1", { hasText: K.aloneHead }).waitFor({ timeout: 60_000 }); await v.page.locator(".sl-facts li", { hasText: K.factBooked }).waitFor({ timeout: 60_000 }); await look(v, "8-alone");
  ok(!/sign/i.test((await v.page.locator(".sl-line, .sl-on").allInnerTexts()).join(" ")) && await v.page.locator(".sl-note").count() === 0, "paid by itself: no signature is claimed, no note drawn"); await done(v);
  // A passkey that can hold a second key: never asked for it unpressed; after a press both sign.
  v = await visit("desk-light", "/try/full", { prf: true }); await toCent(v); const p = await v.prompts(); ok(p.create === 1 && p.get === 1, `still two prompts with a passkey that can hold a second key (${p.create}, ${p.get})`);
  await press(v, K.centGo); await at(v, "refused"); await press(v, K.pay); await at(v, "paid"); await bothKeys(v); await v.page.locator(".sl-moref > summary").click();
  // The books: the one other screen, with no way on from it. Every older screen's name in the history lands on the receipt.
  await linkTo(v, K.books).click(); await v.page.locator(".screen.books .tail:not([hidden])").waitFor({ timeout: 60_000 }); await v.page.waitForTimeout(800); await v.page.screenshot({ path: join(shots, "desk-light-10-books.png"), fullPage: true });
  ok(await v.page.locator(".paidstamp:not(.partly)").count() === 1 && await v.page.locator(".vflow li.done").count() === 6, "the books: paid and booked, on the engine's own word");
  const ways = await v.page.locator("main button:visible").allInnerTexts(); ok(ways.length > 0 && ![BOOKS.cheat, BOOKS.another, BOOKS.what].some((w) => ways.includes(w)), `the books lead to no older screen (${ways.join(" | ")})`);
  await v.page.locator(".cb-back").click(); await at(v, "paid"); ok(true, "from the books back to the receipt");
  await v.page.goBack(); await v.page.locator(".screen.books").waitFor(); await v.page.goForward(); await at(v, "paid"); ok(true, "Back to the books, Forward to the receipt");
  for (const name of ["pay", "company", "agents"]) {
    await v.page.evaluate((n) => { history.pushState({ screen: n, arg: null }, ""); history.pushState({ screen: "slip", arg: null }, ""); }, name); await v.page.goBack(); await v.page.waitForFunction(() => (history.state as { screen: string }).screen === "slip"); await at(v, "paid"); ok(await h1(v) === K.paidHead && await v.page.locator(".screen").count() === 0, `Back to an old "${name}" screen: the receipt`);
    await v.page.evaluate((n) => { const s = JSON.parse(sessionStorage.getItem("purser.try")!) as object; sessionStorage.setItem("purser.try", JSON.stringify({ ...s, screen: n })); }, name); await v.page.reload(); await at(v, "paid"); ok(await h1(v) === K.paidHead, `a reload on an old "${name}" screen: the receipt`);
  }
  await done(v);
  v = await visit("phone-light", "/try/full", { prf: true, mldsa: true }); await toCent(v); const alg = await v.page.evaluate(() => (JSON.parse(sessionStorage.getItem("purser.try") ?? "{}") as { akey?: { own?: boolean } }).akey?.own); await v.page.locator(".sl-links .sl-a").first().click(); await at(v, "paid"); await v.page.locator(".sl-moref > summary").click();
  ok(alg !== true || await linkTo(v, K.second).count() === 0, `a passkey that is post-quantum by itself (${alg}) is offered no second key`); await done(v);
  // Agent to agent has its own address (linked from /for-agents): the release's page, where it starts first and signs with a test passkey.
  v = await visit("desk-light", "/try/full?v=1#agents"); await v.page.locator(".start .rows .btn").first().click(); await v.page.locator(".agact:not([disabled])", { hasText: AGENTS.buttons.create }).click(); await v.page.locator(".agact:not([disabled])", { hasText: AGENTS.buttons.sign }).click();
  await v.page.locator(".agcap", { hasText: /0[2-4] \/ 07/ }).waitFor({ timeout: 60_000 }); const pa = await v.prompts(); ok(pa.create === 1 && pa.get === 1, `agent to agent at ?v=1#agents: one test passkey made, one signature (${pa.create}, ${pa.get})`); await done(v);
  // The same button where a demo already runs in this tab; and the slip is still there afterwards.
  v = await visit("desk-light"); await toCent(v); await press(v, K.centGo); await at(v, "refused"); await v.page.goto(`${base}/try/full?v=1#agents`, { waitUntil: "load" }); await v.page.locator(".screen.agents").waitFor({ timeout: 60_000 }); ok(await v.page.locator(".agact").count() > 0, "agent to agent opens at once where a demo already runs");
  await v.page.goto(`${base}/try/full`, { waitUntil: "load" }); await at(v, "refused"); ok((await seal(v)).state === "refused", "and back on the slip the refused cent still stands"); await done(v);
}

async function dutch(): Promise<void> {
  console.log("\n== Dutch");
  const N = SLIP_COPY.nl;
  for (const view of ["phone-dark", "desk-light"] as const) {
    const v = await visit(view, "/try/full?lang=nl", { prf: true }); await v.page.waitForTimeout(4200); ok(await h1(v) === N.startHead && await v.page.evaluate(() => document.documentElement.lang) === "nl", "the page opens in Dutch"); await look(v, "nl-1-start");
    await press(v, N.startGo); await at(v, "sign"); await look(v, "nl-3-sign"); await press(v, N.make); await press(v, /^Teken €\s1\.850,00 met /); await at(v, "cent"); await look(v, "nl-4-cent", { settle: 1900 }); await press(v, N.centGo); await at(v, "refused"); await look(v, "nl-4-refused", { settle: 1200 }); await press(v, N.pay); await at(v, "paid"); await v.page.locator(".sl-facts li", { hasText: N.factBooked }).waitFor({ timeout: 60_000 }); await look(v, "nl-5-paid", { settle: 1600 }); await noteAt(v); ok((await v.page.locator(".sl-second").innerText()).includes(N.second), `${view}: the post-quantum key is offered in Dutch too`); await done(v);
  }
}

try {
  if (!part || part === "main") for (const view of Object.keys(VIEWS) as View[]) if (!only || only === view) await main(view);
  if (!part || part === "keys") for (const view of ["desk-light", "desk-dark", "phone-light"] as const) if (!only || only === view) await keys(view);
  if (!part || part === "keys-say") await secondKeySays();
  if (!part || part === "bad") await bad();
  if (!part || part === "ways") await ways();
  if (!part || part === "more") await moreParts();
  if (!part || part === "dutch") await dutch();
} catch (e) { failed++; console.log(`FAIL  the walk stopped: ${e instanceof Error ? e.message.split("\n").slice(0, 6).join(" / ") : String(e)}`); }
await browser.close(); judge.server.close();
console.log(failed ? `\n${failed} FAIL` : "\nall ok"); process.exit(failed ? 1 : 0);
