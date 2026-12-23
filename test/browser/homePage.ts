// Home in a browser: used by pages.check.ts (360, 390, 768 and 1440 px, light and dark, with and without /try/sign) and
// redesign.check.ts. Rewritten for the Home of 21 Dec 2026 (the owner's banknote design, src/redesign/home.ts): the
// headline beside the live demo, then the page's sections in their order.
//
// Checked: the heading is HERO, one button to the trial and "See how it works", the example playing, with a
// button that names the full demo; nothing is asked of the engine by the page alone, scrolled to its end and back; every
// section in its order; the red team's record as the page says it; the limit's slider moves the decision by the keyboard;
// every link and button in <main> is at least 44 px high (links inside a sentence apart, WCAG 2.5.8); the judge tour
// starts by its address, walks and ends. With reduced motion nothing runs by itself. The example watched step by step:
// test/browser/support/homeDemo.ts (judge-try.check.ts).
import type { Page } from "playwright";
import { HERO } from "../../src/config/brand.js";
import { AWARD_WORDS, HOME_CTA } from "../../src/redesign/home.js";
import { redTeamRun } from "../../src/redesign/redTeamRecord.js";
import { TOUR_START_HREF, TOUR_STOPS } from "../../src/redesign/tour.js";
import { PILOT_PATH } from "../../src/ui/more.js";

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
/** The page's sections under the hero, in their order (src/redesign/home.ts homePage). */
export const HOME_SECTIONS = ["how", "signatures", "note", "security", "countries", "agents", "built", "connects", "data", "faq", "who"];

export async function checkHome(page: Page, o: { url: string; name: string; width: number; height: number; touch: boolean; fail: (what: string) => void; shot?: (name: string) => Promise<void>; quick?: boolean }): Promise<void> {
  const fail = (what: string) => o.fail(`${o.name}: ${what}`);
  // Whatever the page asks beyond its own document and assets: the first-party page view apart (src/business/pilotRequest.ts
  // pageViewJs: the page's name and the day), nothing goes out: the example asks nobody.
  const asked: string[] = [];
  const onRequest = (r: { url(): string; method(): string }) => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && !/^\/(assets\/|favicon|icon|manifest)/.test(u.pathname) && u.pathname !== new URL(o.url).pathname) asked.push(`${r.method()} ${u.host === new URL(o.url).host ? "" : u.host}${u.pathname}`); };
  page.on("request", onRequest);
  await page.goto(o.url, { waitUntil: "load" });

  if (squash(await page.locator("main h1").innerText()) !== HERO) fail(`the heading is not "${HERO}"`);
  const acts = await page.locator("main .hero .acts a.btn").evaluateAll((as) => as.map((a) => ({ href: a.getAttribute("href"), text: (a.textContent ?? "").trim(), primary: a.classList.contains("primary") })));
  if (JSON.stringify(acts) !== JSON.stringify([{ href: PILOT_PATH, text: HOME_CTA, primary: false }, { href: "#how", text: "See how it works", primary: false }])) fail(`the hero's buttons are ${JSON.stringify(acts)}`);
  // The one dark button of the first screen is the demo's own (22 Dec 2026, checked below). Beside it on a wide window, not on a phone, where they come after the demo.
  const first = await page.locator("main .hero .acts a.btn").first().boundingBox();
  if (!first || (o.width > 1180 && first.y + first.height > o.height)) fail("the first button is not in the first screen");
  if (!squash(await page.locator("main .award").innerText()).startsWith(AWARD_WORDS)) fail(`the award's line does not say "${AWARD_WORDS}"`);
  // The demo: an example that plays by itself, and one link that names the full demo, where a visitor signs (23 Dec 2026).
  if (!/^(waiting|signing|refused)$/.test(await page.locator("#demo").getAttribute("data-seal") ?? "") || await page.locator("#d-pause").isHidden()) fail("the example has not started, or can't be stopped");
  const go = page.locator("a#d-go"), open = `${squash(await go.innerText())} ${await go.getAttribute("href")}`;
  if (open !== "Open the full demo /try/full") fail(`the demo's button is "${open}"`);
  { const b = await page.locator("#d-go").boundingBox(); if (!b || b.y + b.height > o.height) fail("the demo's button is not in the first screen"); }
  await o.shot?.("card");

  const order = await page.locator("main section[id]").evaluateAll((ss) => ss.map((s) => s.id));
  if (JSON.stringify(order) !== JSON.stringify(HOME_SECTIONS)) fail(`the sections are ${JSON.stringify(order)}`);
  const r = redTeamRun(), att = squash(await page.locator("#security h2").innerText());
  if (!att.startsWith(`${r.all ? r.run : r.stopped}`) || (await page.locator("#h-att-list li").count()) !== r.run) fail(`the attacks are not the newest record's (${att})`);
  // Walked from the first attack to the last, the wall moves nothing on the page, and its button covers none of the words.
  await page.locator("#h-att-cv").scrollIntoViewIfNeeded();
  await page.waitForFunction(() => !(document.getElementById("h-att-go") as HTMLElement).hidden, null, { timeout: 60_000 });
  for (const width of o.width >= 1100 ? [o.width, 1024] : [o.width]) {
    if (width !== o.width) await page.setViewportSize({ width, height: o.height });
    const wall = await page.evaluate(`(() => {
      const q = (s) => document.querySelector(s), high = new Set(), sec = q("#security");
      for (let i = q("#h-att-list").children.length; i > 0; i--) { q("#h-att-next").click(); high.add(sec.offsetHeight + "/" + Math.round(q("#h-att").getBoundingClientRect().top - sec.getBoundingClientRect().top)); }
      return { high: [...high], room: Math.round(q(".att-all summary").getBoundingClientRect().top - q(".att-by").getBoundingClientRect().bottom) };
    })()`) as { high: string[]; room: number };
    if (wall.high.length !== 1) fail(`at ${width} px the wall of attacks moves the page from one attack to the next (height/heading ${wall.high.join(", ")})`);
    if (wall.room < 12) fail(`at ${width} px the button under the attacks stands ${wall.room}px from the words above it`);
    if (width !== o.width) await page.setViewportSize({ width: o.width, height: o.height });
  }
  // The limit, by the keyboard alone: at either end the page says another decision.
  const slider = page.locator("#how input[type=range]").first();
  await slider.scrollIntoViewIfNeeded();
  await slider.focus();
  await page.keyboard.press("Home");
  const low = squash(await page.locator("#how").innerText());
  await page.keyboard.press("End");
  if (squash(await page.locator("#how").innerText()) === low) fail("moving the limit changes nothing");
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(900);
  await page.evaluate(() => window.scrollTo(0, 0));
  page.off("request", onRequest);
  const more = asked.filter((a) => !/\/api\/funnel|\/api\/pilot-(view|funnel)/.test(a));
  if (more.length) fail(`Home asked for ${more.slice(0, 3).join(", ")} though its example asks nobody`);

  // Every link and button of Home's main part is a thumb's size; a link inside a running sentence is as high as its line.
  const small = await page.evaluate(`[...document.querySelectorAll("main a, main button, main summary, main input")].filter((e) => e.checkVisibility() && e.getClientRects().length && !(e.tagName === "A" && getComputedStyle(e).display === "inline" && e.closest("p, dd, li")))
    .map((e) => ({ what: (e.textContent || e.getAttribute("aria-label") || e.id || "").trim().slice(0, 30), h: Math.round(e.getBoundingClientRect().height * 10) / 10 })).filter((x) => x.h < 43.9)`) as { what: string; h: number }[];
  for (const s of small) fail(`"${s.what}" is ${s.h}px high, under 44`);

  // The judge tour (/judge lands on it): its address starts it at stop 1, with the bar.
  const origin = new URL(o.url).origin;
  await page.goto(`${origin}/${TOUR_START_HREF}`, { waitUntil: "load" });
  await page.waitForTimeout(500);
  const bar = async () => page.evaluate(() => { const b = document.querySelector("aside.tbar") as HTMLElement | null; return b && !b.hidden ? { key: (b.querySelector(".tb-k span")?.textContent ?? "").trim(), title: (b.querySelector(".tb-t")?.textContent ?? "").trim(), offscreen: b.getBoundingClientRect().left < -1 || b.getBoundingClientRect().right > innerWidth + 1 } : null; });
  const b1 = await bar();
  if (!b1 || b1.key !== `1 of ${TOUR_STOPS.length}` || b1.title !== TOUR_STOPS[0]!.title) fail(`the tour's address does not start the tour at stop 1 (${JSON.stringify(b1)})`);
  if (b1?.offscreen) fail("the tour's bar runs off the screen");
  await o.shot?.("tour");
  // Next to the first stop on the site, whose page carries the bar.
  const onSite = TOUR_STOPS.findIndex((s) => !s.external) + 1;
  await page.goto(`${origin}/${TOUR_STOPS[onSite - 2]!.external ? "home" : TOUR_STOPS[onSite - 2]!.href}?tour=${onSite - 1}`, { waitUntil: "load" });
  await page.locator("aside.tbar a.tb-next, aside.tbar a:has-text('Next')").first().click();
  await page.waitForLoadState("load");
  await page.waitForTimeout(400);
  const b2 = await bar();
  if (!b2 || b2.key !== `${onSite} of ${TOUR_STOPS.length}` || b2.title !== TOUR_STOPS[onSite - 1]!.title || !page.url().includes(`/${TOUR_STOPS[onSite - 1]!.href}?tour=${onSite}`)) fail(`Next does not reach stop ${onSite} on its page (${page.url()}, ${JSON.stringify(b2)})`);
  await page.locator("aside.tbar button.tb-x").click();
  if (await bar()) fail("the tour's close button does not end it");
  await page.goto(o.url, { waitUntil: "load" });
  if (await bar()) fail("the tour is still running after it was ended");
  if (o.quick) return;

  // Reduced motion: no CSS animation runs, and the hero's seal and the note are the same picture a second and a half apart.
  const still = await page.context().browser()!.newPage({ viewport: { width: o.width, height: o.height }, reducedMotion: "reduce" });
  try {
    await still.goto(o.url, { waitUntil: "load" });
    await still.waitForTimeout(1200);
    const running = await still.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);
    if (running) fail(`with reduced motion ${running} animation(s) still run`);
    const hero = still.locator("main .hero"), a = await hero.screenshot();
    await still.waitForTimeout(1500);
    if (!a.equals(await hero.screenshot())) fail("with reduced motion the hero still moves");
  } finally { await still.close(); }
}
