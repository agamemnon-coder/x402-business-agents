// Home's live demo (src/redesign/homeDemo.ts) driven as a visitor, on any address that serves Home and the engine:
// the page alone asks nothing; Sign, the passkey (Chromium's virtual authenticator: no person, no phone), the payment,
// one changed cent refused. Twice: a device whose passkey can also unlock the ML-DSA-87 key (WebAuthn's PRF extension,
// `hasPrf`), and one that cannot, where the page says that the passkey signs alone. The CFO's viewer key after "#" is
// off the address before any request, and in none. Then the answers that get lost (22 Dec 2026). Used by test/browser/judge-try.check.ts.
import { join } from "node:path";
import type { Browser, Page, Route } from "playwright";
import { VIEWER_KEY_SHAPE } from "./viewerKey.js";

type Ok = (cond: unknown, what: string) => void;

interface Seen { url: string; method: string; body: string; headers: string }

async function visitor(browser: Browser, o: { prf: boolean; width: number; scheme: "light" | "dark" }) {
  const ctx = await browser.newContext({ viewport: { width: o.width, height: o.width < 700 ? 844 : 900 }, colorScheme: o.scheme });
  const page = await ctx.newPage();
  const seen: Seen[] = [], errors: string[] = [];
  page.on("request", (r) => seen.push({ url: r.url(), method: r.method(), body: r.postData() ?? "", headers: JSON.stringify(r.headers()) }));
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, ...(o.prf ? { hasPrf: true } : {}) } });
  // A platform authenticator of today: ES256 only. Chromium's virtual one also makes ML-DSA passkeys, which would skip the
  // second leg this drives (test/browser/pq-virtual.check.ts drives those).
  await page.addInitScript(() => { const make = navigator.credentials.create.bind(navigator.credentials); navigator.credentials.create = (a) => { const k = a!.publicKey!; k.pubKeyCredParams = k.pubKeyCredParams.filter((x) => x.alg === -7); return make(a); }; });
  return { ctx, page, seen, errors };
}
const engine = (seen: Seen[]) => seen.filter((r) => new URL(r.url).pathname.startsWith("/v1/"));
const until = (page: Page, ...states: string[]) => page.waitForFunction((s) => [...s, "error"].includes((document.querySelector("#demo") as HTMLElement).dataset.state ?? ""), states, { timeout: 60_000 });
const words = async (page: Page, sel: string) => (await page.locator(sel).innerText()).replace(/\s+/g, " ").trim();

export async function driveHomeDemo(browser: Browser, base: string, ok: Ok, shots: string): Promise<void> {
  for (const [prf, width, scheme] of [[true, 1440, "light"], [false, 390, "dark"]] as const) {
    const tag = `Home, ${prf ? "with PRF" : "no PRF"}, ${width} ${scheme}`, v = await visitor(browser, { prf, width, scheme });
    const { page, seen } = v, state = () => page.locator("#demo").getAttribute("data-state"), go = () => page.click("#d-go");
    await page.goto(`${base}/home`, { waitUntil: "load" });
    await page.waitForTimeout(800);
    ok(engine(seen).length === 0 && !seen.some((r) => r.method === "POST" && /start/.test(r.url)), `${tag}: nothing is asked of the engine before the press`);
    ok(seen.every((r) => new URL(r.url).origin === new URL(base).origin), `${tag}: every request stays on the site's own host`);
    ok(/^Sign with /.test(await words(page, "#d-go")) && /asks to create a test passkey|Nothing starts until you press/.test(await words(page, "#d-note")), `${tag}: the button names the passkey (${await words(page, "#d-go")})`);
    await go(); await until(page, "make");
    ok(await state() === "make", `${tag}: the invoice is read, the passkey is asked for`);
    await go(); await until(page, "sign");
    ok(prf ? /Both signatures are given at once/.test(await words(page, "#d-note")) : /can't add the post-quantum signature yet, so your passkey signs alone/.test(await words(page, "#d-note")), `${tag}: ${prf ? "both signatures are announced" : "says plainly that the passkey signs alone"}`);
    await go(); await until(page, "paid");
    const paid = `${await words(page, "#d-say")} ${await words(page, "#d-note")}`;
    ok(prf ? /and a post-quantum key/.test(paid) : /passkey alone/.test(paid) && !/and a post-quantum key/.test(paid), `${tag}: paid, and it says what signed (${paid.slice(0, 90)})`);
    const approve = engine(seen).find((r) => /\/approve$/.test(new URL(r.url).pathname));
    ok(!!approve && /"pq":\{/.test(approve.body) === prf, `${tag}: the approval ${prf ? "carries the ML-DSA leg" : "carries the passkey alone"}`);
    // The key that opens the ML-DSA seed (the PRF output) and the seed stay in the page's worker.
    // (WebAuthn's own answer says only that PRF is there: "prf":{"enabled":true}.)
    ok(!engine(seen).some((r) => /"seed"|"results"|"prf"(?!:\{"enabled":(?:true|false)\})/.test(r.body)), `${tag}: no request carries the PRF output or the seed`);
    await page.waitForTimeout(1_200);
    await page.screenshot({ path: join(shots, `home-paid-${width}-${scheme}.png`) });
    await go(); await until(page, "refused");
    const last = engine(seen).filter((r) => r.method === "POST" && /\/pay$/.test(new URL(r.url).pathname)).at(-1);
    ok(await state() === "refused" && /1,850\.01|1850\.01/.test(`${await words(page, "#d-am")} ${last?.body ?? ""}`), `${tag}: one changed cent, with the same signature, is refused by the engine`);
    await page.waitForTimeout(1_200);
    await page.screenshot({ path: join(shots, `home-refused-${width}-${scheme}.png`) });
    ok(v.errors.length === 0, `${tag}: no console or page error${v.errors.length ? `: ${v.errors.join(" | ")}` : ""}`);
    await v.ctx.close();
  }

  if (/^(localhost|127\.0\.0\.1)$/.test(new URL(base).hostname)) await driveLostAnswers(browser, base, ok, shots);

  // The CFO's own link: "/#view=<key>" opens the dashboard. Its key is off Home's address before any request, and in no
  // address, body or referrer; the dashboard alone sends it, in its own header, to its own API on this host
  // (x-kit11-view, src/dashboard/page.html). On /home nothing takes it, and no request carries it.
  for (const path of ["/", "/home"]) {
    const v = await visitor(browser, { prf: true, width: 1440, scheme: "light" });
    await v.page.goto(`${base}${path}#view=${VIEWER_KEY_SHAPE}`, { waitUntil: "load" });
    await v.page.waitForTimeout(1_000);
    const own = (r: Seen) => path === "/" && new URL(r.url).origin === new URL(base).origin && /^\/api\//.test(new URL(r.url).pathname);
    const without = (r: Seen) => (own(r) ? r.headers.replace(`"x-kit11-view":"${VIEWER_KEY_SHAPE}"`, "") : r.headers);
    ok(!v.seen.some((r) => `${r.url} ${r.body} ${without(r)}`.includes(VIEWER_KEY_SHAPE)), `${path}#view=…: the viewer key is in none of the page's ${v.seen.length} requests${path === "/" ? ", the dashboard's own API header apart" : ""}`);
    if (path === "/home") {
      await v.page.click("#d-go"); await until(v.page, "make");
      ok(engine(v.seen).length > 0 && !v.seen.some((r) => `${r.url} ${r.body} ${r.headers}`.includes(VIEWER_KEY_SHAPE)), "/home#view=…: nor in any the demo makes");
    }
    await v.ctx.close();
  }
}

/**
 * Answers that get lost (the money-path review of 22 Dec 2026): the ask reaches the real engine, which does what it does,
 * and only its answer is dropped. What Home then says must be what the engine holds. On a copy here only, since each
 * case is a test company of its own.
 */
async function driveLostAnswers(browser: Browser, base: string, ok: Ok, shots: string): Promise<void> {
  const NOTHING = /Nothing was signed|nothing was paid/i;
  const lose = async (r: Route) => { await r.fetch(); await r.abort("connectionreset"); };
  const cent = (r: Route) => /"amount":"1850\.01"/.test(r.request().postData() ?? "");
  const run = async (tag: string, scheme: "light" | "dark", rig: (page: Page) => Promise<void>, act: (v: { page: Page; seen: Seen[]; go: () => Promise<void>; state: () => Promise<string | null>; shown: () => Promise<string> }) => Promise<void>) => {
    const v = await visitor(browser, { prf: false, width: 390, scheme }), { page, seen } = v;
    await page.goto(`${base}/home`, { waitUntil: "load" }); await rig(page);
    await act({ page, seen, go: () => page.click("#d-go"), state: () => page.locator("#demo").getAttribute("data-state"), shown: async () => `${await words(page, "#d-say")} ${await words(page, "#d-note")}` });
    ok(v.errors.length === 0, `${tag}: no page error${v.errors.length ? `: ${v.errors.join(" | ")}` : ""}`); await v.ctx.close();
  };
  const toSign = async (page: Page) => { await page.click("#d-go"); await until(page, "make"); await page.click("#d-go"); await until(page, "sign"); await page.click("#d-go"); };
  const pays = (seen: Seen[]) => seen.filter((r) => r.method === "POST" && /\/proposals\/[^/]+\/pay$/.test(new URL(r.url).pathname));

  let tag = "Home, the answers to /approve, /pay and the changed cent lost once each";
  await run(tag, "light", async (page) => {
    let approve = 0, pay = 0, changed = 0;
    await page.route(/\/proposals\/[^/]+\/approve$/, (r) => (approve++ ? r.continue() : lose(r)));
    await page.route(/\/proposals\/[^/]+\/pay$/, (r) => ((cent(r) ? changed++ : pay++) ? r.continue() : lose(r)));
  }, async ({ page, seen, go, state, shown }) => {
    const once = page.waitForResponse(async (r) => /\/proposals\/[^/]+\/pay$/.test(r.url()) && ((await r.json()) as { outcome?: string }).outcome === "paid_once", { timeout: 60_000 }).then(() => true, () => false);
    await toSign(page); await until(page, "paid");
    ok(await state() === "paid" && await once && pays(seen).length === 2 && pays(seen)[0]!.body === pays(seen)[1]!.body, `${tag}: the same payment asked again is answered paid_once, and Home says paid`);
    await go(); await page.waitForFunction(() => /got no answer/.test(document.querySelector("#d-note")!.textContent ?? ""), undefined, { timeout: 60_000 });
    ok(await state() === "paid" && !NOTHING.test(await shown()), `${tag}: the check without an answer leaves the payment as paid (${(await words(page, "#d-note")).slice(0, 120)})`);
    await page.waitForTimeout(600); await page.screenshot({ path: join(shots, "home-lost-cent-390-light.png") });
    await go(); await until(page, "refused"); ok(await state() === "refused", `${tag}: asked again, the cent is refused`);
  });

  tag = "Home, no answer to /pay";
  await run(tag, "dark", async (page) => { let n = 0; await page.route(/\/proposals\/[^/]+\/pay$/, (r) => (n++ < 2 ? lose(r) : r.continue())); }, async ({ page, go, state, shown }) => {
    await toSign(page); await until(page, "paid");
    ok(await words(page, "#d-say") === "It was signed. Purser can't see yet whether it was paid." && !NOTHING.test(await shown()), `${tag}: it says signed, and that it can't see the payment (${await words(page, "#d-say")})`);
    const box = await page.locator(".pay").boundingBox(), lines = await page.locator("#d-say span").evaluateAll((e) => e.map((x) => { const r = x.getBoundingClientRect(), g = document.createRange(); g.selectNodeContents(x); const w = g.getBoundingClientRect(); return { left: Math.min(r.left, w.left), right: Math.max(r.right, w.right) }; }));
    ok(!!box && lines.every((l) => l.left >= 0 && l.right <= 390), `${tag}: its lines stay on the page`);
    await page.waitForTimeout(600); await page.screenshot({ path: join(shots, "home-lost-pay-390-dark.png") });
    await go(); await until(page, "paid"); ok(await state() === "paid", `${tag}: checked again, it is paid`);
  });

  tag = "Home, no answer to /approve and none to the proposal";
  await run(tag, "light", async (page) => {
    let off = false, terms = 0;
    await page.route(/\/proposals\/[^/]+\/approve$/, (r) => { off = true; return lose(r); });
    await page.route(/\/proposals\/[^/]+\/terms$/, (r) => (off && !terms++ ? r.abort("connectionreset") : r.continue()));
  }, async ({ page, go, state, shown }) => {
    await toSign(page); await until(page, "paid");
    ok(await state() === "error" && /The result is not known/.test(await shown()) && !NOTHING.test(await shown()), `${tag}: the result is said not to be known (${(await shown()).slice(0, 110)})`);
    await page.waitForTimeout(600); await page.screenshot({ path: join(shots, "home-lost-approve-390-light.png") });
    await go(); await until(page, "paid"); ok(await state() === "paid", `${tag}: checked again, the engine has the signature and pays`);
  });

  const said = "This invoice waits for a person: its account changed.";
  tag = "Home, a 409 on the invoice";
  await run(tag, "dark", async (page) => { await page.route(/\/invoices\/[^/]+\/pay$/, (r) => r.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: said, code: "conflict" }) })); }, async ({ page, go, state, shown }) => {
    await go(); await until(page, "make");
    ok(await state() === "error" && (await shown()).includes(said) && !/already paid/i.test(await shown()), `${tag}: the engine's own reason, not "already paid" (${(await shown()).slice(0, 110)})`);
  });

  for (const [status, says] of [["SCHEDULED", "Paid on a simulated bank and sent to the Airwallex sandbox"], ["FAILED", "Paid on a simulated bank, with test money. The Airwallex sandbox answered: the transfer failed."], ["PAID", "Paid in the Airwallex sandbox"]] as const) {
    tag = `Home, a sandbox transfer that is ${status}`;
    await run(tag, "light", async (page) => { await page.route(/\/proposals\/[^/]+\/pay$/, async (r) => { const a = await r.fetch(); await r.fulfill({ response: a, json: { ...(await a.json() as object), airwallex_payout: { source: "airwallex-sandbox", status } } }); }); }, async ({ page, state }) => {
      await toSign(page); await until(page, "paid");
      ok(await state() === "paid" && (await words(page, "#d-note")).startsWith(says), `${tag}: "${(await words(page, "#d-note")).slice(0, 110)}"`);
    });
  }
}
