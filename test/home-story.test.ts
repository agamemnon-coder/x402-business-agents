// Home, 21 Dec 2026 (the live demo in the first screen; replaces the story of 13 Dec and the tests of its panels): what
// Home may say. The honesty rules of the jury panel still hold, on the new page: every amount with its currency, no
// customer, no competitor, no person, no praise for itself, test money where a reader meets it, no claim to live money;
// the tour's bar on its own pages only. The demo itself: test/home-demo.test.ts and test/browser/support/homeDemo.ts.
import { HOME_QUESTIONS } from "../src/redesign/home.js";
import { BAND, WORKS_WITH, WORKS_WITH_CSS } from "../src/redesign/integrations.js";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FILM_URL, HERO } from "../src/config/brand.js";
import { A2A_FINE, A2A_POINTS } from "../src/redesign/agentToAgent.js";
import { AWARD_WORDS, homePage } from "../src/redesign/home.js";
import { MONEY_FLOW_RECORDS, moneyFlowFacts } from "../src/redesign/moneyFlow.js";
import { TOUR_PAGES, TOUR_START_HREF, TOUR_STOPS } from "../src/redesign/tour.js";
import { TRY_URL } from "../src/redesign/ui.js";
import { buildPages } from "../src/relay/assets.js";
import { scriptBlocks, scriptBody, withoutBlocks } from "./support/scriptBlocks.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const decode = (s: string) => s.replace(/&nbsp;/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const html = homePage(), main = /<main[\s\S]*<\/main>/.exec(html)![0];
const text = decode(withoutBlocks(main, ["script", "style", "svg"], " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

describe("Home says only what holds", () => {
  it("has one h1, the owner's line, and every amount has its currency", () => {
    expect(main.match(/<h1/g)).toHaveLength(1);
    expect(text).toContain(HERO);
    // (The list of attacks is the record's own titles; one names a price per request without its currency.)
    const amounts = [...decode(main.replace(/<details[\s\S]*?<\/details>/g, " ").replace(/<[^>]+>/g, " ")).matchAll(/((?:€|EUR |USD )?)(?<![\d,.])(\d[\d,]*\.\d{2})\b(?! USDZ\b)/g)];
    expect(amounts.length).toBeGreaterThanOrEqual(3);
    for (const m of amounts) expect({ amount: m[2], unit: m[1] }).toEqual({ amount: m[2], unit: expect.stringMatching(/^(€|EUR |USD )$/) as string });
  });

  it("claims no customer, names no competitor and no person, and praises itself in no empty words", () => {
    expect(text).not.toMatch(/\b(customers? (use|trust)|trusted by|used by \d|our customers|in production at)\b/i);
    expect(text).not.toMatch(/\b(Pleo|Ramp|Brex|Spendesk|Payhawk|Expensify|Mercury|Revolut|Stripe|Mastercard|Coinbase)\b/);
    expect(text).not.toMatch(/founder\b(?!'s Award)|\bMax\b/i);
    expect(text).not.toMatch(/revolution|seamless|world-class|game.?chang|cutting.edge|best-in-class|effortless|certified|quantum-proof/i);
  });

  it("says test money in the first screen, beside the awards, which link to their record", () => {
    const hero = /<section class="hero">[\s\S]*?<\/section>/.exec(main)![0];
    expect(hero).toContain("Test money only");
    expect(hero).toContain(`<a href="/press">${AWARD_WORDS}</a>`);
    expect(AWARD_WORDS).toContain((JSON.parse(read("docs/evidence/airwallex-hackathon-2026.json")) as { event: string }).event);
  });

  it("moves nothing for a reader who asked for less motion, and has no inline style", () => {
    const style = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!;
    expect(style).toContain("@media (prefers-reduced-motion: reduce)");
    expect(html).not.toMatch(/ style="/);
  });

  it("the demo opens on a record's own files: no refusal without a one-cent refusal, nothing without a paid, verified signature", () => {
    type Bundle = NonNullable<Parameters<typeof moneyFlowFacts>[0]>;
    const [paid, refused] = MONEY_FLOW_RECORDS.map((f) => JSON.parse(read(f)) as Bundle);
    const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
    expect(moneyFlowFacts(paid, refused)?.cent).not.toBeNull();
    const twoCents = clone(refused) as unknown as { asked: { terms: { amount: string } } };
    twoCents.asked.terms.amount = (Number((paid as unknown as { terms: { amount: string } }).terms.amount) + 0.02).toFixed(2);
    expect(moneyFlowFacts(paid, twoCents as unknown as Bundle)?.cent).toBeNull();
    const unsigned = clone(paid) as unknown as { decision: { signature: { verified: boolean } } };
    unsigned.decision.signature.verified = false;
    expect(moneyFlowFacts(unsigned as unknown as Bundle)).toBeNull();
  });
});

describe("The judge tour", () => {
  it("has seven stops: the film, the demo on Home, Purser Cloud as a guest, then Alta, Visa, T:0 and the proof on the site", () => {
    expect(TOUR_STOPS.map((s) => s.title)).toEqual(["Watch the demo", "Try it", "Purser Cloud", "Agents on Alta", "Cards via Visa", "Books on T:0", "Proof"]);
    expect(TOUR_STOPS.filter((s) => s.external).map((s) => s.href)).toEqual([FILM_URL, TRY_URL, "https://purser-try.max-31b.workers.dev/#/guest"]);
    expect([...TOUR_PAGES]).toEqual(["home", "metal", "visa", "books", "proof"]);
    expect(TOUR_START_HREF).toBe("home?tour=1#tour");
    expect(main).toContain('id="tour"');
  });

  it("puts its bar on Home and on each stop on the site, inside the page's one hashed script, and on no other page", () => {
    const pages = buildPages({}) as unknown as Record<string, string> & { csp: Record<string, string> };
    const marker = 'K = "purser.tour"';
    for (const key of ["home", "metal", "visa", "books", "proof"]) {
      expect({ key, bar: pages[key]!.includes(marker) }).toEqual({ key, bar: true });
      expect(pages.csp[key]).toMatch(/script-src 'sha256-/);
    }
    for (const key of ["airwallex", "claude", "security", "privacy", "docs", "status", "runs", "trace"]) expect({ key, bar: String(pages[key]).includes(marker) }).toEqual({ key, bar: false });
    // The bar is built with createElement and textContent; its words are the stops' own, never markup from the URL.
    const js = scriptBlocks(pages.home!).map(scriptBody).join("\n");
    expect(js).not.toMatch(/innerHTML\s*=(?!\s*markup\b)/);
  }, 20_000);
});

describe("Agent to agent (on /for-agents and /try/full)", () => {
  it("over a limit the CFO signs the exact terms with Face ID; per payment, day and month; counted once across receivers; 'works with', never a partner", () => {
    const all = A2A_POINTS.map((p) => p.text).join(" ");
    for (const s of ["Over a limit, the CFO signs the exact terms with Face ID.", "per payment, per day and per month", "counted once across every receiver"]) expect(all).toContain(s);
    expect(A2A_POINTS.find((p) => p.key === "protocols")!.title).toMatch(/^Works with /);
    expect(A2A_FINE).toBe("Post-quantum signatures (Ed25519 + ML-DSA-65) on passports, receipts and KYA cards. Test money only.");
    expect(all).not.toMatch(/partner|endorse|official|certified/i);
  });
});

// 23 Dec 2026 (the owner: "something that says works with and then the logos and names ... it changes by itself", "add a FAQ").
describe("Works with, and the FAQ", () => {
  const html = homePage();
  it("names the services with a recorded run and the AI apps with a setup of their own, draws Visa as text, and links to how far each one is", () => {
    const names = WORKS_WITH.map((b) => b.name), band = BAND.map((b) => b.name).join(" ");
    for (const n of ["Claude", "Airwallex", "Alta", "Moneybird", "Visa"]) { expect(band).toContain(n); expect(names.join(" ")).toContain(n); }
    // Every other name is an AI app docs/connect-claude.md says how to connect, and the last word is the protocol they share.
    const setup = readFileSync("docs/connect-claude.md", "utf8"), apps = names.filter((n) => !["Airwallex", "Moneybird", "Alta (formerly Metal)", "Visa cards", "Every AI that speaks MCP"].includes(n));
    expect(apps).toEqual(["Claude", "ChatGPT", "Gemini", "Cursor", "VS Code"]); for (const n of apps) expect(setup).toMatch(new RegExp(`^## ${n}`, "m"));
    expect(names).toContain("Every AI that speaks MCP"); expect(HOME_QUESTIONS.find((x) => /Which AI/.test(x.q))!.link![0]).toBe("connections");
    expect(WORKS_WITH.find((b) => /Visa/.test(b.name))!.file).toBeUndefined();
    const ww = /<p class="ww">[\s\S]*?<\/p>/.exec(html)![0];
    expect(ww).toContain('href="connections"'); expect(ww).not.toMatch(/partner|certified|endorsed/i); expect(ww).not.toContain("style="); // the page's policy takes no inline style
    expect(WORKS_WITH_CSS).toMatch(/prefers-reduced-motion: no-preference/); expect(WORKS_WITH_CSS).toContain("[data-still]");
  });
  it("answers what a visitor still asks, and claims no more than the page does", () => {
    const faq = /<section class="part" id="faq"[\s\S]*?<\/section>/.exec(html)![0];
    expect(faq.match(/<details /g)).toHaveLength(HOME_QUESTIONS.length); expect(HOME_QUESTIONS.length).toBeGreaterThanOrEqual(5);
    const a = HOME_QUESTIONS.map((x) => x.a).join(" ");
    expect(a).toContain("Everything runs on test money for now"); expect(a).toContain("nothing is paid until you sign the exact amount"); expect(a).not.toMatch(/quantum|guarantee|never fails|partner/i);
  });
});
