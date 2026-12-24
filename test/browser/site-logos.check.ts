// Every logo and every payment card on the public site, the demo (/try) and an agent's card on a phone keeps its own
// shape (24 Dec 2026, the owner: an Airwallex logo squashed to a few pixels). In a real browser, on a laptop and a phone,
// it measures each picture as it is drawn against its file's own proportions, and each card against 1.586. The screens of
// Purser Cloud's console are measured by pilot-tour.check.ts, with the same function (support/measureLogos.ts).
//
//   npx tsx test/browser/site-logos.check.ts        no network beyond loopback; test money only
import { cleanDesign } from "../../cloud/src/agentCardArt.js";
import { type PhoneCardData, phoneCardPage } from "../../cloud/src/agentPhoneCard.js";
import { tryPage } from "../../cloud/src/tryPage.js";
import { startJudge } from "../../src/cli/judge.js";
import { launchBrowser } from "./support/browser.js";
import { MEASURE, type Measured } from "./support/measureLogos.js";

/** The site's pages (as scripts/a11y-axe.ts), then the relay's Home and the demo. */
const SITE = ["/", "/home", "/tasks", "/proof", "/runs", "/airwallex", "/alta", "/visa", "/connections", "/claude", "/books", "/security", "/docs", "/status", "/business", "/verify", "/month", "/lab", "/trace", "/privacy"];
const VIEWS = [{ width: 1440, height: 900, colorScheme: "light" }, { width: 390, height: 844, colorScheme: "dark" }] as const;
const began = performance.now();
let failed = 0, logos = 0, cards = 0, pages = 0;
const fail = (what: string) => { failed++; console.log(`FAIL  ${what}`); };

const judge = await startJudge(0), was = process.env.TRY_SIGN_ENABLED;
process.env.TRY_SIGN_ENABLED = "on";
const { startLocalRelay } = await import("../../src/relay/local.js");
const relay = await startLocalRelay({ port: 0, token: "logos-check" }).finally(() => { if (was === undefined) delete process.env.TRY_SIGN_ENABLED; else process.env.TRY_SIGN_ENABLED = was; });
// An agent's card on a phone, as GET /agent-card/... answers it: active and frozen, made-up data.
const card = (status: string): PhoneCardData => ({ company: "Example BV", demo: false, agent: "sourcing", name: "Sourcing agent", role: "Buys supplies", status, model: null, card: { last4: "4242", currency: "EUR", per_purchase: "30.00", per_month: "100.00", spent_month: "20.00", month: "2026-12" } });
const phone = (status: string) => phoneCardPage("n0nce", card(status), cleanDesign(null), { expires_at: "2027-01-01T00:00:00.000Z", wallet: null, walletConfigured: false });
const browser = await launchBrowser("chromium");
try {
  const jobs: { at: string; url?: string; html?: string }[] = [...SITE.map((p) => ({ at: p, url: judge.url + p })), { at: "relay /", url: relay.url + "/" }, { at: "the demo", html: tryPage("n0nce", { origin: judge.url, rpId: "localhost" }) }, { at: "phone card", html: phone("active") }, { at: "phone card, frozen", html: phone("paused") }];
  await Promise.all(VIEWS.map(async (v) => {
    const ctx = await browser.newContext({ viewport: { width: v.width, height: v.height }, colorScheme: v.colorScheme, reducedMotion: "reduce" });
    const own = [judge.url, relay.url];
    await ctx.route((u) => !own.some((o) => u.toString().startsWith(o)) && !u.protocol.startsWith("data"), (r) => r.abort());
    const queue = [...jobs];
    await Promise.all([0, 1, 2].map(async () => {
      for (let j = queue.shift(); j; j = queue.shift()) {
        const page = await ctx.newPage(), at = `${j.at} at ${v.width}`;
        try {
          if (j.html) await page.setContent(j.html); else { const r = await page.goto(j.url!, { waitUntil: "load", timeout: 30_000 }); if (r?.status() !== 200) { fail(`${at}: HTTP ${r?.status()}`); continue; } }
          // Pictures that load when they come near the screen: all of them, now.
          await page.evaluate(`(async () => { for (const i of document.images) i.loading = "eager"; await Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); })()`);
          const m = await page.evaluate(MEASURE) as Measured;
          pages++; logos += m.logos; cards += m.cards;
          for (const o of m.out) fail(`${at}: ${o}`);
        } catch (e) { fail(`${at}: ${String(e).slice(0, 200)}`); } finally { await page.close(); }
      }
    }));
    await ctx.close();
  }));
} finally { await browser.close(); relay.server.close(); judge.server.close(); }
if (!logos || !cards) fail(`nothing was measured: ${logos} logos, ${cards} cards`);
console.log(`${pages} pages, ${logos} pictures and ${cards} cards measured in ${Math.round((performance.now() - began) / 1000)} s`);
process.exit(failed ? 1 : 0);
