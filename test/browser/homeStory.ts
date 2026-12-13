// Home as one story, in a browser: used by pages.check.ts (360, 390, 768 and 1440 px, light and dark, with and without
// /try/sign) and redesign.check.ts. Rewritten for the Home of 13 Dec 2026 (the owner: "keep the globe; after it the page
// scrolls clean and rich; remove the old stuff"): the hero, the story's three chapters each with its panel, the three
// numbers large, agent to agent small, the pilot's invitation.
//
// Checked: three buttons in the hero (Try the one primary, the film, the pilot), the first in the first screen; no Watch
// link and no replay stage in Home's main part. The story: three chapters, each its panel, every part visible before any
// scroll (a full-page screenshot shows it); the run's three bars, the passport's three limits, the refusal; the numbers as
// the evidence wall holds them. "What's real?" opens the footer's fold. The judge tour: its quiet link starts it, the bar
// shows "1 of 7", Next walks it, and the close button ends it. Home makes no request after it has loaded. Every link and
// button in <main> is at least 44 px high. With reduced motion nothing moves. Every expected value is read from the
// records, not typed here.
import type { Page } from "playwright";
import { FLOW } from "../../src/redesign/heroFlow.js";
import { heroStats, RUN_DAY } from "../../src/redesign/heroWave.js";
import { BUSINESS_HREF, PILOT_CTA, START, TOUR_BUTTON, WATCH_BUTTON, WHATS_REAL } from "../../src/redesign/home.js";
import { STORY_CHAPTERS, storyFacts } from "../../src/redesign/homeStory.js";
import { FILM_URL } from "../../src/config/brand.js";
import { TOUR_STOPS } from "../../src/redesign/tour.js";

/** The text in sight above a line of the page (document px): no hidden step, no closed fold, no script. */
const SEEN_ABOVE = (limit: number) => `(() => {
  const out = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const e = n.parentElement;
    if (!e || !n.textContent.trim() || e.closest("script, style, details:not([open]) > :not(summary), aside.tbar")) continue;
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height || r.top + scrollY >= ${limit} || getComputedStyle(e).visibility === "hidden") continue;
    out.push(n.textContent);
  }
  return out.join(" ");
})()`;
const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** The card's due date as it says it (2 Dec): "30 Nov 2026". */
const dueWords = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));

export async function checkHome(page: Page, o: { url: string; name: string; width: number; height: number; touch: boolean; tryHref: string; fail: (what: string) => void; shot?: (name: string) => Promise<void>; quick?: boolean }): Promise<void> {
  const fail = (what: string) => o.fail(`${o.name}: ${what}`);
  await page.goto(o.url, { waitUntil: "load" });
  await page.evaluate(() => { try { sessionStorage.removeItem("purser.tour"); } catch { /* no storage */ } });

  // The hero's three buttons (the owner's concept, 21 Nov): Try (the one primary), Watch the demo, Start a pilot; the
  // sandbox line in the first screen. The judge tour's button is under its map.
  const ctas = await page.locator("main .e-hero .ctas a.btn").evaluateAll((as) => as.map((a) => ({ href: a.getAttribute("href"), text: (a.textContent ?? "").trim() })));
  if (JSON.stringify(ctas.map((c) => c.href)) !== JSON.stringify([o.tryHref, FILM_URL, BUSINESS_HREF])) fail(`the hero's buttons lead to ${JSON.stringify(ctas.map((c) => c.href))}, not to ${o.tryHref}, ${FILM_URL} and ${BUSINESS_HREF}`);
  if (JSON.stringify(ctas.map((c) => c.text)) !== JSON.stringify([START, WATCH_BUTTON, PILOT_CTA])) fail(`the hero's buttons say ${JSON.stringify(ctas.map((c) => c.text))}, not "${START}", "${WATCH_BUTTON}" and "${PILOT_CTA}"`);
  if ((await page.locator("main .e-hero .ctas a.btn.primary").getAttribute("href")) !== o.tryHref) fail("the hero's primary button is not Try");
  if ((await page.locator("main a[data-tour-start]").count()) !== 1 || (await page.locator("main a[data-tour-start]").innerText()).trim() !== TOUR_BUTTON) fail(`Home has no one "${TOUR_BUTTON}" link`);
  if ((await page.locator("main .e-hero .ctas a.btn.primary").count()) !== 1) fail("the hero has not exactly one primary button");
  const first = await page.locator("main .e-hero .ctas a.btn.primary").boundingBox();
  if (!first || first.y + first.height > o.height) fail("the first button is not in the first screen");
  if (await page.locator('main a[href="watch"], [data-stage]').count()) fail("a Watch link or a replay stage is in Home's main part");

  // 11 Dec 2026 (the owner: "take the example away; the demo and /try show what happens"): no Workflow card in the hero;
  // the three figures in their strip, and the post-quantum line under the buttons.
  if (await page.locator("main .e-hero .wf, main figure.hf, main .e-start").count()) fail("the Workflow card, the old product card or How to start is still on Home");
  if ((await page.locator("main .e-hero ul.hstats > li").count()) !== 3) fail("the hero does not show its three figures");
  if (!(await page.locator("main .e-hero p.pqline").isVisible())) fail("the hero's post-quantum line is not shown");
  await o.shot?.("card");

  // "What's real?" opens the footer's fold of the same name.
  const real = page.locator("main a[data-real]").first();
  if ((await real.innerText()).trim() !== WHATS_REAL) fail(`the finalist line does not link "${WHATS_REAL}"`);
  await (o.touch ? real.tap() : real.click());
  await page.waitForTimeout(300);
  if (!(await page.locator("details#real").evaluate((d) => (d as HTMLDetailsElement).open))) fail(`"${WHATS_REAL}" does not open the footer's fold`);

  // From here on Home asks nothing of any server.
  const asked: string[] = [];
  const onRequest = (r: { url(): string }) => { asked.push(r.url()); };
  page.on("request", onRequest);
  // The story: three chapters, each with its panel, and every part fully visible before any scroll (13 Dec 2026: a
  // full-page screenshot shows the content; a part fades and rises only once the reader scrolls to it).
  const chapters = await page.locator("main section.st[id]").evaluateAll((ss) => ss.map((s) => s.id));
  if (JSON.stringify(chapters) !== JSON.stringify(STORY_CHAPTERS.map((c) => c.id))) fail(`the story's chapters are ${JSON.stringify(chapters)}`);
  const dim = await page.evaluate(() => [...document.querySelectorAll("main section.st, main section.e-a2a, main .sf-invite")].filter((s) => Number(getComputedStyle(s).opacity) < 1).map((s) => s.className));
  if (dim.length) fail(`before any scroll these parts are not fully shown: ${dim.join(", ")}`);
  const f = storyFacts();
  if (f) {
    const bars = (await page.locator("main .pn-run .rb-h").allInnerTexts()).map(squash);
    const want = f.bars.map((b) => `${b.label} ${(b.ms / 1000).toFixed(1)} s`);
    if (JSON.stringify(bars) !== JSON.stringify(want)) fail(`the run's bars say ${JSON.stringify(bars)}, not ${JSON.stringify(want)}`);
    if (!(await page.locator("main .pn-cent .ct-no").isVisible())) fail("the refusal is not shown in its panel");
  }
  if ((await page.locator("main .pn-pass dl.pp-lim > div").count()) !== 3) fail("the passport does not show its three limits");
  const nums = (await page.locator("main ul.bign b").allInnerTexts()).map(squash);
  if (JSON.stringify(nums) !== JSON.stringify(heroStats().map((s) => s.value))) fail(`the numbers are ${JSON.stringify(nums)}, not the wall's ${JSON.stringify(heroStats().map((s) => s.value))}`);
  // The page scrolled to its end and back: still no request (the silk and the reveals are drawn here).
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(900);
  await page.evaluate(() => window.scrollTo(0, 0));
  page.off("request", onRequest);
  if (asked.length) fail(`Home made ${asked.length} request(s) after it loaded: ${asked.slice(0, 3).join(", ")}`);

  // Every link and button of Home's main part is a thumb's size.
  const small = await page.evaluate(`[...document.querySelectorAll("main a, main button, main summary, main input")].filter((e) => e.getClientRects().length).map((e) => ({ what: (e.textContent || e.getAttribute("aria-label") || "").trim().slice(0, 30), h: Math.round(e.getBoundingClientRect().height * 10) / 10 })).filter((x) => x.h < 44)`) as { what: string; h: number }[];
  for (const s of small) fail(`"${s.what}" is ${s.h}px high, under 44`);

  if (o.width < 500) {
    // The first two phone screens show the card's due date and (21 Nov, jury check) the day of the run it is from, and say that this is test money.
    await page.evaluate(() => window.scrollTo(0, 0));
    const seen = await page.evaluate(SEEN_ABOVE(2 * o.height)) as string;
    const dates = seen.match(/\b\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*(?: \d{4})?|\b20\d\d-\d\d-\d\d/g) ?? [];
    // 22 Nov (outside audit): each hero figure now says its record's day ("262 checks passed · 20 Nov"), so those days are allowed too.
    const allowed = new Set<string>([dueWords(FLOW.due), RUN_DAY, ...heroStats().flatMap((h) => (h.day ? [h.day] : []))]);
    if (dates.some((d) => !allowed.has(d))) fail(`the first two screens show the dates ${JSON.stringify(dates)}, not only ${JSON.stringify([...allowed])}`);
    // 11 Dec 2026 (the owner: "take Test money only out of the description"): the hero no longer says it; the footer's
    // "What's real?" and the cent's tile do.
  }
  // The heading's two sentences are two lines, each unbroken, where the layout is two columns.
  if (o.width >= 1100) {
    const lines = await page.locator("h1.h-hero span").evaluateAll((ss) => ss.map((s) => ({ rects: s.getClientRects().length, top: Math.round(s.getBoundingClientRect().top), text: s.textContent })));
    if (lines.length !== 2 || lines.some((l) => l.rects !== 1) || lines[0]!.top >= lines[1]!.top || lines[0]!.text !== "AI agents spend.") fail(`the heading does not break after "spend." (${JSON.stringify(lines)})`);
  }
  // Release gate: the actual Home CTAs, not just their markup, at jury desktop and phone sizes.
  // A relative /try link must resolve on the same public origin, and the page must be real (not a 404).
  // The film intentionally opens YouTube in a new tab; check its destination/target without leaving Home.
  if (o.width === 390 || o.width === 1440) {
    const tryLink = page.locator("main .e-hero .ctas a.btn.primary");
    const filmLink = page.locator("main .e-hero .ctas a.btn.film");
    const filmHref = await filmLink.getAttribute("href");
    const filmTarget = await filmLink.getAttribute("target");
    if (filmHref !== FILM_URL || !/^https:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\//.test(filmHref || "") || filmTarget !== "_blank")
      fail("Watch the demo must link to the recorded YouTube film in a new tab");
    if (!(await tryLink.isVisible())) fail("Try it in 2 minutes CTA is not visible");
    await tryLink.click();
    await page.waitForURL((u) => u.pathname === "/try", { timeout: 12_000 });
    const response = await page.request.get(page.url());
    // The site's /try says "test money"; the /try/sign bundle's /try is the hands-on agent demo, which says "no money
    // exists" (src/relay). Either way the page must say plainly that no real money moves.
    if (response.status() !== 200 || !/test money|no money exists/i.test(await response.text()))
      fail(`the Try CTA landed on an invalid demo response: ${response.status()}`);
    await page.goto(o.url, { waitUntil: "load" });
  }


  // The judge tour: its quiet link starts it at stop 1, with the bar.
  await page.evaluate(() => window.scrollTo(0, 0));
  const start = page.locator("main a[data-tour-start]");
  await (o.touch ? start.tap() : start.click());
  await page.waitForLoadState("load");
  await page.waitForTimeout(500);
  const bar = async () => page.evaluate(() => { const b = document.querySelector("aside.tbar") as HTMLElement | null; return b && !b.hidden ? { key: (b.querySelector(".tb-k span")?.textContent ?? "").trim(), title: (b.querySelector(".tb-t")?.textContent ?? "").trim(), offscreen: b.getBoundingClientRect().right > innerWidth + 1 || b.getBoundingClientRect().left < -1 || b.getBoundingClientRect().bottom > innerHeight + 1 } : null; });
  const b1 = await bar();
  if (!b1 || b1.key !== `1 of ${TOUR_STOPS.length}` || b1.title !== TOUR_STOPS[0]!.title) fail(`the tour's link does not start the tour at stop 1 (${JSON.stringify(b1)})`);
  if (b1?.offscreen) fail("the tour's bar runs off the screen");
  await o.shot?.("tour");
  // Next to the first stop on the site, whose page carries the bar; Back from there.
  const onSite = TOUR_STOPS.findIndex((s) => !s.external) + 1;
  await page.goto(`${new URL(o.url).origin}/${TOUR_STOPS[onSite - 2]!.external ? "home" : TOUR_STOPS[onSite - 2]!.href}?tour=${onSite - 1}`, { waitUntil: "load" });
  await page.locator("aside.tbar a.tb-next, aside.tbar a:has-text('Next')").first().click();
  await page.waitForLoadState("load");
  await page.waitForTimeout(400);
  const b2 = await bar();
  if (!b2 || b2.key !== `${onSite} of ${TOUR_STOPS.length}` || b2.title !== TOUR_STOPS[onSite - 1]!.title || !page.url().includes(`/${TOUR_STOPS[onSite - 1]!.href}?tour=${onSite}`)) fail(`Next does not reach stop ${onSite} on its page (${page.url()}, ${JSON.stringify(b2)})`);
  // The close button ends the tour: the bar goes, and a page opened after it shows none.
  await page.locator("aside.tbar button.tb-x").click();
  if (await bar()) fail("the tour's close button does not end it");
  await page.goto(o.url, { waitUntil: "load" });
  if (await bar()) fail("the tour is still running after it was ended");
  if (o.quick) return;

  // Reduced motion: the hero stands still, and the story's panels too.
  const still = await page.context().browser()!.newPage({ viewport: { width: o.width, height: o.height }, reducedMotion: "reduce" });
  try {
    await still.goto(o.url, { waitUntil: "load" });
    await still.waitForTimeout(800);
    // 11 Dec 2026: no Workflow card; the hero's figures and words stand still (the network draws one frame).
    const a = await still.locator("main .e-hero ul.hstats").boundingBox();
    await still.waitForTimeout(1500);
    const b = await still.locator("main .e-hero ul.hstats").boundingBox();
    if (JSON.stringify(a) !== JSON.stringify(b)) fail("with reduced motion the hero's figures still move");
    await still.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2));
    await still.waitForTimeout(600);
    const moving = await still.evaluate(() => [...document.querySelectorAll("main section.st *, main section.st, main .e-hero .copy *")].filter((e) => getComputedStyle(e).animationName !== "none").length);
    if (moving) fail(`with reduced motion ${moving} part(s) of the hero or the story still animate`);
  } finally { await still.close(); }
}
