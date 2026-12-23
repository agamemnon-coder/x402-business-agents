// Home, the task demo, Proof and the replay at /replay, at 390 and 1440 px, light and dark, against the judge server on a
// port the system picks, with the header on them. Fails on a console or page error (a CSP violation is one), "null", "undefined" or
// "NaN" on screen, a page wider than the screen, not exactly one h1, a nameless control, an image with no alt text,
// text under 14 px in the stage, the timeline or a card, or an internal link that does not end in a 200 (old addresses
// redirect). External links (the testnet explorer, the partners' docs) are not fetched.
//   npx tsx test/browser/redesign.check.ts [screenshot dir]
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { startJudge } from "../../src/cli/judge.js";
import { agentRun } from "../../src/redesign/run.js";
import { checkHome } from "./homePage.js";
import { CHROME, checkTaps } from "./tapTargets.js";
import { LOGIN_LABEL, moreLinks, PILOT_LABEL, tabLinks } from "../../src/ui/more.js";

const shots = process.argv[2] ?? "test-results/redesign";
mkdirSync(shots, { recursive: true });
const { server, url: base } = await startJudge(0);
/** The main run's tool names as its record writes them (set_buy_policy, plan_invoice…; "market" and "position" are also plain words). */
const TOOLS = [...new Set(agentRun().events.flatMap((e) => (e.k === "say" ? e.tools ?? [] : [])))].filter((t) => t.includes("_"));
const failures: string[] = [];
const fail = (what: string) => { failures.push(what); console.log(`FAIL  ${what}`); };

/** The header: the row's four, the one button, and the phone's menu (closed) with every page, in order (src/ui/more.ts). */
const MENU = JSON.stringify({ items: [...tabLinks().map((l) => l.label), LOGIN_LABEL], pilot: PILOT_LABEL, more: ["Home", ...tabLinks().map((l) => l.label), ...moreLinks().map((l) => l.label), LOGIN_LABEL, PILOT_LABEL], open: false });
async function menu(page: Page, name: string): Promise<void> {
  const seen = await page.evaluate(`(() => {
    const n = document.querySelector('nav[aria-label="Main"]'), h = n && n.closest("header"), d = h && h.querySelector("details.pmore"), t = (e) => e.textContent.trim();
    return n ? { items: [...n.querySelectorAll(":scope > a")].map(t), pilot: t(h.querySelector("a.hdr-pilot, a.pnav-pilot")), more: d ? [...d.querySelectorAll(".pmenu a")].map(t) : null, open: d ? d.open : null } : null;
  })()`);
  if (JSON.stringify(seen) !== MENU) fail(`${name}: the header is not the row, the button and the menu with its pages (${JSON.stringify(seen)})`);
}

async function look(page: Page, name: string, width: number): Promise<void> {
  const text = await page.evaluate(() => document.body.innerText);
  const bad = /\b(null|undefined|NaN)\b/.exec(text);
  if (bad) fail(`${name}: shows "${bad[0]}"`);
  const a11y = await page.evaluate(`(() => {
    const visible = (e) => !!e.offsetParent || getComputedStyle(e).position === "fixed";
    const named = (e) => !!(e.getAttribute("aria-label") || e.getAttribute("title") || (e.textContent || "").trim());
    const small = [...document.querySelectorAll(".stage *, ol.log *, .card *, .tile *")].filter((e) => visible(e) && e.childNodes.length && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 14).map((e) => e.className + ": " + (e.textContent || "").trim().slice(0, 30));
    return { lang: document.documentElement.lang, h1: [...document.querySelectorAll("h1")].filter(visible).length,
      unnamed: [...document.querySelectorAll("a, button")].filter((e) => visible(e) && !named(e)).map((e) => e.outerHTML.slice(0, 80)),
      noAlt: [...document.querySelectorAll("img")].filter((e) => !e.hasAttribute("alt")).length, small, body: parseFloat(getComputedStyle(document.body).fontSize) };
  })()`) as { lang: string; h1: number; unnamed: string[]; noAlt: number; small: string[]; body: number };
  if (!a11y.lang) fail(`${name}: no page language`);
  if (a11y.h1 !== 1) fail(`${name}: ${a11y.h1} visible h1`);
  for (const u of a11y.unnamed) fail(`${name}: a control with no name: ${u}`);
  if (a11y.noAlt) fail(`${name}: ${a11y.noAlt} images with no alt text`);
  if (a11y.body < 17) fail(`${name}: body text ${a11y.body}px, under 17`);
  for (const s of a11y.small.slice(0, 5)) fail(`${name}: text under 14 px: ${s}`);
  const over = await page.evaluate(() => document.documentElement.scrollWidth) - width;
  if (over > 1) fail(`${name}: ${over}px wider than the screen`);
}

// Every internal link on the tabs and the replay answers 200 (after a redirect, for an old address).
{
  const seen = new Set<string>();
  for (const path of ["/home", "/watch", "/replay", "/try", "/tasks", "/proof"]) {
    const html = await (await fetch(`${base}${path}`)).text();
    for (const m of html.matchAll(/href="([^"#]*)(#[^"]*)?"/g)) {
      const href = m[1]!;
      if (!href || /^(https?:|mailto:)/.test(href) || href.startsWith("assets/") && !href.includes(".")) continue;
      const url = new URL(href, `${base}${path}`).toString();
      if (seen.has(url)) continue;
      seen.add(url);
      const res = await fetch(url);
      if (res.status !== 200) fail(`link ${href} on ${path}: ${res.status}`);
    }
  }
  for (const [from, to] of [["/live", "/replay"], ["/demo", "/replay"]] as const) {
    const res = await fetch(`${base}${from}`, { redirect: "manual" });
    if (res.status !== 302 || res.headers.get("location") !== to) fail(`${from} does not redirect to ${to}`);
  }
  console.log(`link check: ${seen.size} internal links`);
}

const browser = await chromium.launch();
for (const [w, h] of [[390, 844], [1440, 900]] as const) {
  for (const scheme of ["light", "dark"] as const) {
    const context = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, isMobile: w < 500, hasTouch: w < 500 });
    const page = await context.newPage();
    const tag = `${w}-${scheme}`;
    page.on("console", (m) => { if (m.type() === "error") fail(`${tag} ${page.url()}: console error: ${m.text()}`); });
    page.on("pageerror", (e) => fail(`${tag} ${page.url()}: page error: ${e.message}`));
    page.on("requestfailed", (r) => { if (!/testnet\.metalntwx\.com/.test(r.url())) fail(`${tag} ${page.url()}: request failed: ${r.url()}`); });

    // "/" is Home itself for a guest (no redirect); what stands on it: test/browser/homePage.ts (pages.check.ts runs it in full).
    await page.goto(`${base}/`, { waitUntil: "load" });
    if (new URL(page.url()).pathname !== "/") fail(`/ ${tag}: a guest is sent away from / (${page.url()})`);
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(shots, `home-first-${tag}.png`) });
    await look(page, `/home ${tag}`, w);
    await menu(page, `/home ${tag}`);
    if (w < 500) await checkTaps(page, { name: `/home ${tag}, header and footer`, scopes: CHROME, fail });
    await checkHome(page, { url: `${base}/`, name: `/home ${tag}`, width: w, height: h, touch: w < 500, fail, quick: true });
    await look(page, `/home ${tag}, after its check`, w);
    await page.goto(`${base}/home`, { waitUntil: "load" });
    await page.screenshot({ path: join(shots, `home-${tag}.png`) });
    await page.screenshot({ path: join(shots, `home-full-${tag}.png`), fullPage: true });

    // The replay at /replay (/watch until 12 Nov, now the film's page): the start, then each moment by its jump. Its heading says what it is, under the Proof tab.
    await page.goto(`${base}/replay`, { waitUntil: "load" });
    await page.waitForTimeout(5000);
    await look(page, `/replay ${tag}`, w);
    if ((await page.locator("h1").innerText()).trim() !== "Replay of the main run, 3 November") fail(`/replay ${tag}: the heading does not say it is a replay of the main run of 3 November`);
    if (!/^\d\d:\d\d–\d\d:\d\d UTC · test money · real Claude decisions$/.test((await page.locator(".pill.run").innerText()).trim())) fail(`/replay ${tag}: no run label beside the heading`);
    if ((await page.locator('header .pmenu a[aria-current="page"]').allTextContents()).join() !== "Proof") fail(`/replay ${tag}: the menu does not mark Proof as where the reader is`);
    if (w < 500) await checkTaps(page, { name: `/replay ${tag}, header and footer`, scopes: CHROME, fail });
    if (!/^Highlights$/.test(await page.locator('#mode button[aria-pressed="true"]').innerText())) fail(`/replay ${tag}: not on the highlights by default`);
    if (!/^Full run \(\d+ steps\)$/.test(await page.locator('#mode button[data-mode="full"]').innerText())) fail(`/replay ${tag}: no full-run button with its steps`);
    await menu(page, `/replay ${tag}`);
    await page.screenshot({ path: join(shots, `replay-${tag}.png`) });
    for (const n of [1, 2, 3]) {
      await page.goto(`${base}/replay?scene=${n}&autoplay=0`, { waitUntil: "load" });
      await page.waitForTimeout(500);
      await look(page, `/replay scene ${n} ${tag}`, w);
      if ((await page.locator("ol.log li").count()) < (n === 1 ? 1 : 2)) fail(`/replay scene ${n} ${tag}: nothing before the jump`);
      await page.screenshot({ path: join(shots, `replay-scene${n}-${tag}.png`) });
    }
    await page.screenshot({ path: join(shots, `replay-full-${tag}.png`), fullPage: true });
    await page.goto(`${base}/replay?full=1&autoplay=0&scene=1`, { waitUntil: "load" });
    await page.waitForTimeout(500);
    await look(page, `/replay full run ${tag}`, w);
    await page.screenshot({ path: join(shots, `watch-fullrun-${tag}.png`) });
    // In sight, no proposal number and no tool name: every step of the highlights and of the full run, stepped through
    // with the fold closed. Then the fold opens: there the tools and ids are, and a long line gets its "more".
    for (const mode of ["", "full=1&"]) {
      await page.goto(`${base}/replay?${mode}autoplay=0`, { waitUntil: "load" });
      await page.waitForTimeout(300);
      if (await page.locator("#steps").evaluate((d) => (d as HTMLDetailsElement).open)) fail(`/replay ${tag}: the fold of every step is open before anyone asks`);
      const total = Number(/of (\d+)/.exec(await page.locator("#count").innerText())?.[1] ?? 0);
      if (total < 10) fail(`/replay ${tag}: the replay has ${total} steps`);
      for (let step = 1; step <= total; step++) {
        const seen = await page.evaluate(`(() => { const main = document.querySelector("main"); return { text: main.innerText, chips: [...main.querySelectorAll(".tool")].filter((e) => e.offsetParent && !e.closest("details")).length, tips: [...main.querySelectorAll("[title]")].filter((e) => !e.closest("details")).map((e) => e.title).join(" ") }; })()`) as { text: string; chips: number; tips: string };
        const id = /\bP-\d{3,}/.exec(`${seen.text} ${seen.tips}`)?.[0];
        const tool = TOOLS.find((t) => seen.text.includes(t));
        if (id || seen.chips || tool) fail(`/replay ${mode ? "full run" : "highlights"} ${tag}, step ${step}: ${id ? `proposal number ${id}` : tool ? `the tool name ${tool}` : "a tool chip"} in sight`);
        if (step < total) await page.locator("#fwd").click();
      }
    }
    await page.locator("#steps > summary").click();
    await page.waitForTimeout(200);
    const fold = await page.evaluate(`(() => { const d = document.getElementById("steps"); return { open: d.open, rows: d.querySelectorAll("ol.log li").length, chips: [...d.querySelectorAll(".tool")].filter((e) => e.offsetParent).length, more: [...d.querySelectorAll("button.more")].filter((e) => !e.hidden).length, head: d.querySelector("summary").getBoundingClientRect().height }; })()`) as { open: boolean; rows: number; chips: number; more: number; head: number };
    if (!fold.open || fold.rows < 10 || !fold.chips || !fold.more || fold.head < 44) fail(`/replay ${tag}: the fold does not open to every step with its tools (${JSON.stringify(fold)})`);
    await look(page, `/replay, fold open ${tag}`, w);

    // The earlier task demo, at /tasks on the judge since 16 Nov (/try is the hands-on demo there, src/cli/judgeTry.ts).
    await page.goto(`${base}/tasks`, { waitUntil: "load" });
    await page.waitForTimeout(600);
    if (w < 500) await checkTaps(page, { name: `/try ${tag}, header and footer`, scopes: CHROME, fail });
    await menu(page, `/try ${tag}`);
    if (!(await page.isVisible("#q-price")) || (await page.locator("text=Open a dispute").count())) fail(`/try ${tag}: "Raise the supplier price" missing, or a live dispute offered`);
    if ((await page.locator("#examples i").count()) > 0) fail(`/try ${tag}: dots without a legend`);
    await page.screenshot({ path: join(shots, `try-${tag}.png`) });
    await page.screenshot({ path: join(shots, `try-full-${tag}.png`), fullPage: true });

    await page.goto(`${base}/proof`, { waitUntil: "load" });
    await look(page, `/proof ${tag}`, w);
    if (w < 500) await checkTaps(page, { name: `/proof ${tag}, header and footer`, scopes: CHROME, fail });
    await menu(page, `/proof ${tag}`);
    // Airwallex, Alta, Claude (Visa TAP is on /visa; its footer link left Proof on 12 Nov).
    // 12 Nov (wire-in, owner): five partner cards, Airwallex, Visa, Alta, T:0, Claude.
    if ((await page.locator(".pcard").count()) !== 5) fail(`/proof ${tag}: not five partner cards`);
    // The questions in order, the first with the seven guarantees in sight; the architecture drawn above them (13 Dec 2026:
    // after the flow, the latest runs and the risks); every closed line closed on load; the utility links last.
    const sum = (await page.evaluate(`(() => {
      const arch = document.getElementById("architecture");
      const svg = arch ? [...arch.querySelectorAll("svg")].find((s) => s.getBoundingClientRect().height > 0) : null;
      const parts = svg ? [...svg.querySelectorAll("a")].map((a) => a.getAttribute("href") || "") : [];
      const qs = [...document.querySelectorAll("main section.pq")].map((s) => s.id);
      const g = document.getElementById("guarantees"), q1 = document.getElementById("q-limits");
      return { q1: q1 ? Math.round(q1.getBoundingClientRect().top + scrollY) : -1, top: arch ? Math.round(arch.getBoundingClientRect().top + scrollY) : -1,
        parts: parts.length, land: parts.every((h) => h.startsWith("#") && !!document.getElementById(h.slice(1))), qs: qs.join(","),
        promises: g ? g.querySelectorAll("li .by").length : 0, inQ1: !!g && !!q1 && q1.contains(g) && !g.closest("details"),
        rows: (document.getElementById("live-runs") || document).querySelectorAll("li[id^=run-]").length,
        closed: [...document.querySelectorAll("main details")].every((d) => !d.open) };
    })()`)) as { q1: number; top: number; parts: number; land: boolean; qs: string; promises: number; inQ1: boolean; rows: number; closed: boolean };
    if (sum.top < 0 || sum.top >= sum.q1 || !sum.land) fail(`/proof ${tag}: the architecture does not stand above the questions, or a part's link does not land (${JSON.stringify(sum)})`);
    if (sum.qs !== "q-live,q-approvals,q-limits,q-books,q-ai,q-security,q-built,q-verify" || sum.rows < 10 || !sum.closed) fail(`/proof ${tag}: not the five questions in order, the live runs listed and every fold closed on load (${JSON.stringify(sum)})`);
    if (!sum.inQ1 || sum.promises !== 7) fail(`/proof ${tag}: the seven guarantees are not in sight in the first question's section (${sum.promises} promises)`);
    await page.locator("main details#details > summary").click();
    const order = (await page.evaluate(`(() => {
      const u = document.querySelector("main .util");
      const shown = (e) => e.getBoundingClientRect().height > 0 && e.checkVisibility();
      return {
        claims: [...document.querySelectorAll(".pcard > ul.lead a.c")].filter(shown).length, tiles: document.querySelectorAll(".nums a.num").length,
        closed: [...document.querySelectorAll("main details.deep")].filter((d) => !d.open).length, last: !!u && !u.nextElementSibling && u.querySelectorAll("a").length,
      };
    })()`)) as { claims: number; tiles: number; closed: number; last: number | false };
    if (order.claims !== 5 || order.tiles !== 4 || order.closed !== 7 || order.last !== 4) fail(`/proof ${tag}: with the partners open, not five claims in sight (one per partner card), the main run's four tiles, seven closed lines and four utility links last (${JSON.stringify(order)})`);
    await page.screenshot({ path: join(shots, `proof-${tag}.png`) });
    // Every fold of the page; "More" in the menu stays closed, as a reader leaves it.
    await page.evaluate(() => document.querySelectorAll("main details, footer details").forEach((d) => { (d as HTMLDetailsElement).open = true; }));
    await look(page, `/proof open ${tag}`, w);
    await page.screenshot({ path: join(shots, `proof-full-${tag}.png`), fullPage: true });
    await context.close();
  }
}
await browser.close();
server.close();
if (failures.length) { console.log(`\nredesign check: ${failures.length} problem(s)`); process.exit(1); }
  console.log(`redesign check passes: /home, /try, /proof and the replay at /replay at 390 and 1440 px, light and dark, the menu (the tabs and More), the tap targets of header and footer at 390 px, links and redirects (screenshots in ${shots})`);
