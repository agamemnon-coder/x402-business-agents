// Home in a real browser, on any address that serves it: the example plays by itself (src/redesign/homeDemo.ts), asks nobody,
// makes no passkey, can be stopped, and its button opens the full demo. And the CFO's viewer key after "#" is off the
// address before any request, and in none. Signing itself is driven in the full demo (test/browser/try*.check.ts). Used by
// test/browser/judge-try.check.ts.
import { join } from "node:path";
import type { Browser } from "playwright";
import { VIEWER_KEY_SHAPE } from "./viewerKey.js";

type Ok = (cond: unknown, what: string) => void;

interface Seen { url: string; method: string; body: string; headers: string }

async function visitor(browser: Browser, o: { width: number; scheme: "light" | "dark" }) {
  const ctx = await browser.newContext({ viewport: { width: o.width, height: o.width < 700 ? 844 : 900 }, colorScheme: o.scheme });
  const page = await ctx.newPage();
  const seen: Seen[] = [], errors: string[] = [];
  page.on("request", (r) => seen.push({ url: r.url(), method: r.method(), body: r.postData() ?? "", headers: JSON.stringify(r.headers()) }));
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  return { ctx, page, seen, errors };
}
const engine = (seen: Seen[]) => seen.filter((r) => new URL(r.url).pathname.startsWith("/v1/"));

export async function driveHomeDemo(browser: Browser, base: string, ok: Ok, shots: string): Promise<void> {
  await Promise.all(([[1440, "light"], [390, "dark"]] as const).map(async ([width, scheme]) => {
    const tag = `Home, ${width} ${scheme}`, v = await visitor(browser, { width, scheme }), { page, seen } = v;
    const show = (s: string) => page.waitForFunction((x) => document.getElementById("demo")!.dataset.show === x, s, { timeout: 30_000 }), say = () => page.locator("#d-say").innerText();
    await page.goto(`${base}/home`, { waitUntil: "load" });
    for (const [step, words] of [["sign", "Face ID signs"], ["pay", "Signed"], ["cent", "One cent changed"], ["refuse", "Refused"]] as const) { await show(step); ok(await say() === words, `${tag}: the example says ${words}`); }
    ok(/1,850\.01$/.test(await page.locator("#d-am").innerText()), `${tag}: with one cent more when it is refused`);
    await page.waitForTimeout(3_800); await page.screenshot({ path: join(shots, `home-refused-${width}-${scheme}.png`) });
    await page.click("#d-pause"); const held = await say(); await page.waitForTimeout(3_000);
    ok(await say() === held && await page.locator(".ww-i").first().evaluate((e) => getComputedStyle(e).opacity) === "1", `${tag}: stopped, it stands still, and one name stands under the buttons`);
    ok(engine(seen).length === 0, `${tag}: nothing is asked of the engine`);
    ok(seen.every((r) => new URL(r.url).origin === new URL(base).origin), `${tag}: every request stays on the site's own host`);
    ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${tag}: nothing runs off the side`);
    const [seal, band, lead] = await page.evaluate(() => ["#d-seal", "#how", ".hero-t > .l"].map((q) => Number(getComputedStyle(document.querySelector(q)!).zIndex) || 0)); // on a computer the words stand in .hero-t's own layer
    ok(band! > seal! && (width > 1180 || lead! > seal!), `${tag}: the drawing never lies over the words or the band under it`);
    ok(v.errors.length === 0, `${tag}: no console or page error${v.errors.length ? `: ${v.errors.join(" | ")}` : ""}`);
    await page.click("#d-go"); await page.waitForURL("**/try/full"); ok(await page.getByRole("button", { name: "Pay this invoice" }).first().isVisible(), `${tag}: the button opens the full demo`);
    await v.ctx.close();
  }));

  // The CFO's own link: "/#view=<key>" opens the dashboard. Its key is off Home's address before any request, and in no
  // address, body or referrer; the dashboard alone sends it, in its own header, to its own API on this host
  // (x-kit11-view, src/dashboard/page.html). On /home nothing takes it, and no request carries it.
  for (const path of ["/", "/home"]) {
    const v = await visitor(browser, { width: 1440, scheme: "light" });
    await v.page.goto(`${base}${path}#view=${VIEWER_KEY_SHAPE}`, { waitUntil: "load" });
    await v.page.waitForTimeout(1_000);
    const own = (r: Seen) => path === "/" && new URL(r.url).origin === new URL(base).origin && /^\/api\//.test(new URL(r.url).pathname);
    const without = (r: Seen) => (own(r) ? r.headers.replace(`"x-kit11-view":"${VIEWER_KEY_SHAPE}"`, "") : r.headers);
    ok(!v.seen.some((r) => `${r.url} ${r.body} ${without(r)}`.includes(VIEWER_KEY_SHAPE)), `${path}#view=…: the viewer key is in none of the page's ${v.seen.length} requests${path === "/" ? ", the dashboard's own API header apart" : ""}`);
    await v.ctx.close();
  }
}
