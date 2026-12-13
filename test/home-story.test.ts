// Home, 13 Dec 2026 (the owner, after his reference video: "keep the globe hero; after the globe the page scrolls clean
// and rich; remove the old stuff"): the hero as it was, then the story (./src/redesign/homeStory.ts): 01 the run, 02 the
// passport, 03 one cent, each a live panel read from its record, and the three numbers large; agent to agent, small; the
// pilot's invitation. The honesty rules of the jury panel (A1 to A11) still hold: no recorded run called live, test money
// said where a reader meets it, every figure from a record, every amount with its currency, no fetch, no award wording;
// no customer, no competitor, no founder.
import { PILOT_BUTTON } from "../src/ui/siteFlow.js";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CAVEAT_LINE, CHAIN_TEST, DESIGN_PARTNER_LABEL, DESIGN_PARTNER_URL, HOME_PARTNER_HREF, FILM_URL, HERO, SECOND_APPROVER } from "../src/config/brand.js";
import { BOOKED, FLOW, TRY_SAMPLE_RECORD } from "../src/redesign/heroFlow.js";
import { WORKFLOW_NOTE, WORKFLOW_RECORD, heroStats, workflowFacts, workflowHtml } from "../src/redesign/heroWave.js";
import { MONEY_PATH_HEAD } from "../src/redesign/instrument.js";
import { NUMBERS_HEAD, PASSPORT, STORY_CHAPTERS, STORY_TRY, storyFacts, storyHtml } from "../src/redesign/homeStory.js";
import { DEMO } from "../cloud/src/try/agentsDemo.js";
import { AP_ACCOUNTS, dutchVat } from "../src/ap/books.js";
import { CLOUD_EYEBROW, HOME_SUB_PHONE, PQ_LINE, REASSURE, START, TOUR_BUTTON, homePage, BUSINESS_HREF, PILOT_CTA, WATCH_BUTTON } from "../src/redesign/home.js";
import { A2A_AGENTS_HREF, A2A_DOC, A2A_EYEBROW, A2A_FINE, A2A_HEAD, A2A_POINTS } from "../src/redesign/agentToAgent.js";
import { REPO_BLOB } from "../src/redesign/metalStory.js";
import { TOUR_PAGES, TOUR_START_HREF, TOUR_STOPS } from "../src/redesign/tour.js";
import { TRY_URL } from "../src/redesign/ui.js";
import { buildPages } from "../src/relay/assets.js";
import { scriptBlocks, scriptBody, withoutBlocks } from "./support/scriptBlocks.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const ENTITIES: Record<string, string> = { "&amp;": "&", "&quot;": '"', "&#39;": "'", "&lt;": "<", "&gt;": ">" };
const decode = (s: string) => s.replace(/&(?:amp|quot|#39|lt|gt);/g, (e) => ENTITIES[e]!);
const text = (html: string) => decode(html.replace(/<svg\b[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const mainOf = (html: string) => /<main[\s\S]*<\/main>/.exec(html)![0];
const section = (html: string, cls: string) => new RegExp(`<section class="${cls}"[\\s\\S]*?</section>`).exec(html)?.[0] ?? "";
/** The page without the "What's real?" fold, scripts and styles: what is in sight or said aloud. */
const outsideFold = (html: string) => withoutBlocks(html.replace(/<details class="real"[\s\S]*?<\/details>/, " "), ["script", "style"], " ");
function visibleWords(html: string): number {
  let main = mainOf(html);
  for (let prev = ""; prev !== main;) { prev = main; main = main.replace(/<svg\b[^>]*>(?:(?!<svg\b)[\s\S])*?<\/svg>/g, " "); }
  // 30 Nov: words only a screen reader hears (span.vh, visually hidden: which record a link opens) are not in sight.
  const t = withoutBlocks(main, ["script", "style"], " ").replace(/<span class="vh">[^<]*<\/span>/g, " ")
    .replace(/<details\b[^>]*>\s*<summary[^>]*>([\s\S]*?)<\/summary>[\s\S]*?<\/details>/g, " $1 ").replace(/<[^>]+>/g, " ");
  return decode(t).split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

const ON = homePage(undefined, { trySign: true }), OFF = homePage();
// The site's pages, built once per environment for the whole file: each build takes 1-2 s, and six of them, one per test,
// ran a test past CI's 5 s on a busy runner (28 Nov). The tests only read them.
const built = new Map<string, ReturnType<typeof buildPages>>();
const pagesFor = (env: Record<string, string | undefined>) => {
  const k = JSON.stringify(env);
  if (!built.has(k)) built.set(k, buildPages(env as NodeJS.ProcessEnv));
  return built.get(k)!;
};
const AWX = JSON.parse(read("docs/demo/airwallex-run.json")) as { note: string };
const SAMPLE = JSON.parse(read(TRY_SAMPLE_RECORD)) as { mode: { reader: string; bank: string; money: string }; invoice: { supplier: string; number: string; currency: string; total: string; due: string; account_ending: string }; signed: { terms_hash_prefix: string }; booked: { account: string; debit: string | null; credit: string | null }[] };
const WALKS = JSON.parse(read(WORKFLOW_RECORD)) as { runs: { run: number; ok: boolean; browser: string; passkey: string; started_at: string; approval?: { approval_sha256: string }; airwallex?: { amount: string; approval_sha256: string; path: { status: string }[] }[]; refusal?: { outcome: string; changed: string[]; signed_sha256: string; sent_sha256: string; transfers_before: number; transfers_after: number }; steps_ms: Record<string, number> }[] };

/** The due date as the Workflow card says it (2 Dec): "30 Nov 2026". */
const dueWords = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));

describe("Home, 13 Dec 2026: the hero, then the story", () => {
  // The owner (13 Dec 2026): keep the globe hero; after it, a short story in the reference's style; agent to agent small.
  it("is the hero, three chapters, the numbers, agent to agent and the pilot, in this order, each with one heading", () => {
    for (const html of [ON, OFF]) {
      const main = mainOf(html);
      expect(main.match(/<section\b[^>]*>/g)).toEqual(['<section class="e-hero">', '<section class="mp" id="money-path" aria-labelledby="h-mp">', '<section class="st st-run" id="run" aria-labelledby="h-run">', '<section class="st st-passport" id="passport" aria-labelledby="h-passport">', '<section class="st st-cent" id="cent" aria-labelledby="h-cent">', '<section class="st st-nums" aria-labelledby="h-nums">', '<section class="e-a2a" id="agent-to-agent" aria-labelledby="h-a2a">', '<section class="sf-invite" aria-label="Start a pilot">']);
      expect(main.match(/<h[1-6]\b/g)).toEqual(["<h1", "<h2", "<h2", "<h2", "<h2", "<h2", "<h2"]);
      expect([...main.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => text(m[1]!))).toEqual([MONEY_PATH_HEAD, ...STORY_CHAPTERS.map((c) => c.head), NUMBERS_HEAD, A2A_HEAD]);
      expect(text(/<h1[\s\S]*?<\/h1>/.exec(main)![0])).toBe(HERO);
      // Each chapter: its mono label, its heading, two lines.
      // (Its number, 01 to 04, is drawn by CSS counters: a label, not a figure.)
      for (const c of STORY_CHAPTERS) expect(text(section(html, `st st-${c.id}`))).toContain(`${c.label} ${c.head} ${c.text.join(" ")}`);
      expect(html).toContain(".st-n::before { counter-increment: st; content: counter(st, decimal-leading-zero);");
      const at = ['<p class="eyebrow cloud">', '<h1 class="h-hero">', `<p class="what">${HOME_SUB_PHONE}</p>`, '<ul class="hstats">', '<div class="ctas">', '<div class="pn pn-run"', '<div class="pn pn-pass"', '<div class="pn pn-cent"', '<ul class="bign">', '<div class="a2a-card">', '<div class="st-more">'].map((s) => ({ s, i: main.indexOf(s) }));
      expect(at.filter((x) => x.i < 0)).toEqual([]);
      expect(at.map((x) => x.i)).toEqual([...at.map((x) => x.i)].sort((a, b) => a - b));
      expect(text(/<p class="eyebrow cloud">[\s\S]*?<\/p>/.exec(main)![0])).toBe(CLOUD_EYEBROW);
      expect(CLOUD_EYEBROW).toBe("Agentic banking for companies");
      expect(text(/<p class="pqline">[\s\S]*?<\/p>/.exec(main)![0])).toBe(PQ_LINE);
      expect(main).not.toMatch(/finance teams/i);
      // The old parts are gone (13 Dec 2026): the band, the AI flow, the agents' tiles, the proof row, the tour's map.
      expect(main).not.toMatch(/class="(e-band|e-ai|e-agents|e-proof|e-tour|lband|aflow|agents|prow|tmap)"/);
    }
  });

  // The owner's concept (21 Nov): "clear Try / Demo / Pilot actions" in the hero; 13 Dec 2026: the pilot's invitation ends it.
  it("has three buttons in the hero, Try (primary), Watch the demo and Start a pilot, then only the pilot's invitation; chapters link /try in text", () => {
    const buttons = (html: string) => [...mainOf(html).matchAll(/<a class="btn[^"]*" href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => [decode(m[1]!), text(m[2]!)]);
    for (const html of [ON, OFF]) expect(buttons(html)).toEqual([[TRY_URL, START], [FILM_URL, WATCH_BUTTON], [BUSINESS_HREF, PILOT_CTA], [HOME_PARTNER_HREF, PILOT_BUTTON]]);
    expect([START, WATCH_BUTTON, PILOT_CTA, TOUR_BUTTON]).toEqual(["Try it", "Watch the demo", "Start a pilot", "Start the judge tour"]);
    for (const html of [ON, OFF]) {
      expect(mainOf(html).match(/class="btn primary/g)).toHaveLength(2);
      // 01 and 02 end in a text link to /try; 03 does not.
      expect(mainOf(html).match(new RegExp(`<a class="st-go" href="${TRY_URL}">${STORY_TRY}`, "g"))).toHaveLength(2);
      // The judge tour still starts from Home (/judge lands here): one quiet link, no map.
      expect(mainOf(html)).toContain(`<a href="${TOUR_START_HREF.replace(/&/g, "&amp;")}" data-tour-start>`);
      expect(mainOf(html)).toContain('id="tour"');
    }
    expect(mainOf(pagesFor({ TRY_SIGN_ENABLED: "on" }).home!)).toBe(mainOf(ON));
    expect(pagesFor({}).home).toBe(OFF);
    for (const html of [ON, OFF]) expect(html).not.toMatch(/href="\/?(pricing|judge)"/);
  });

  // Max, 21 Nov: "drop the line under the CTAs". 11 Dec 2026 (the owner: "take the example away"): no Workflow card in the hero.
  it("A6: no Workflow card and no line under the buttons; the hero's line no longer says test money", () => {
    expect(REASSURE).toEqual({ sign: "Sandbox demo: test money, no real settlement.", world: "Sandbox demo: test money, no real settlement." });
    for (const html of [ON, OFF]) {
      expect(mainOf(html)).not.toContain('<p class="reassure">');
      expect(mainOf(html)).not.toContain('<div class="wf"');
      expect(text(/<p class="what">[\s\S]*?<\/p>/.exec(section(html, "e-hero"))![0])).not.toMatch(/test money/i);
    }
  });

  it("A1: no heading says live, and outside the fold nothing on Home is called live", () => {
    for (const html of [ON, OFF]) {
      for (const h of html.matchAll(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/g)) expect(text(h[1]!)).not.toMatch(/live/i);
      expect(text(outsideFold(mainOf(html)))).not.toMatch(/\blive\b/i);
      expect(html).not.toMatch(/live run|Replay of/i);
    }
  });

  // 13 Dec 2026: each panel says what it is (demo, recorded, the /try demo's limits) and test money; the caveats in the fold.
  it("A3: every panel says it is the demo's and test money; the passkey of the recorded run is said to be a test passkey; the caveats are in the fold", () => {
    for (const html of [ON, OFF]) {
      const t = outsideFold(mainOf(html));
      const tags = [...t.matchAll(/<span class="pn-tag">([^<]+)<\/span>/g)].map((m) => decode(m[1]!));
      expect(tags).toEqual([`Demo · recorded ${storyFacts()!.walk.day} · test money`, "The /try demo's limits · test money", "Demo · recorded · test money"]);
      expect(text(section(html, "st st-run"))).toContain("Signed · test passkey");
      expect(text(section(html, "st st-run"))).toContain("a software test passkey");
      // The panel says what the run used; the chapter's line says what the product does (the CFO signs with Face ID).
      expect(text(/<div class="pn pn-run"[\s\S]*?<\/section>/.exec(html)![0])).not.toMatch(/Face ID/);
      expect(text(/<p class="a2a-fine">[\s\S]*?<\/p>/.exec(t)![0])).toMatch(/test money only/i);
      const fold = text(/<details class="real"[\s\S]*?<\/details>/.exec(html)![0]);
      expect(fold).toContain(CAVEAT_LINE);
      expect(fold).toContain("it proves nothing about Face ID");
      expect(fold).toContain("cloud/src/try/agentsDemo.ts");
    }
  });

  it("A4: one What's real? link in the hero; the only dates in sight are the recorded run's own day", () => {
    expect(WORKFLOW_NOTE).toBe("Two recorded /try runs of its sample invoice.");
    const DATE = /\b\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*(?: \d{4})?|\b20\d\d-\d\d-\d\d/g;
    const day = storyFacts()!.walk.day;
    expect(day).toBe("21 Nov");
    for (const html of [ON, OFF]) {
      const main = mainOf(html);
      expect(main).not.toContain('<p class="wf-note">');
      expect(html).toContain('<details class="real"');
      expect(main.match(/data-real>/g)).toHaveLength(1);
      // (A record's file name, said only to a screen reader beside its link, is not a date in sight.)
      expect(new Set(text(outsideFold(main).replace(/<span class="vh">[^<]*<\/span>/g, " ")).match(DATE))).toEqual(new Set([day]));
      for (const s of heroStats()) if (s.day) expect(main).toContain(`title="${s.source}"`);
    }
    expect(ON).toContain('document.querySelectorAll("[data-real]")');
  });

  // 21 Nov (jury check: Home said 1515 while the linked record says 1510): the card shows the record's own lines.
  it("the product card books the VAT exactly as the record it links to (1510), every amount the record's", () => {
    const [net, vat] = [SAMPLE.booked[0]!.debit!, SAMPLE.booked[1]!.debit!].map((a) => Math.round(Number(a) * 100));
    expect(dutchVat(net!, vat!)).toBeNull();
    expect(SAMPLE.booked.map((b) => b.account)).toEqual(["6200", AP_ACCOUNTS.inputVat, "2100"]);
    expect(BOOKED.map((b) => b.account)).toEqual(["6200", AP_ACCOUNTS.inputVat, "2100"]);
    expect(BOOKED.map((b) => b.debit ?? b.credit)).toEqual(SAMPLE.booked.map((b) => b.debit ?? b.credit));
  });

  // Max, 21 Nov: "merge the two demos into one"; "proposed, held, approved, paid and refused told apart".
  it("the Workflow card shows /try's sample invoice from its record, each step's state from the recorded run, and the one-cent change refused", () => {
    expect([SAMPLE.mode.reader, SAMPLE.mode.money]).toEqual(["claude", "test"]);
    const money = (a: string) => `${SAMPLE.invoice.currency} ${Number(a).toLocaleString("en-GB", { minimumFractionDigits: 2 })}`;
    expect(FLOW.supplier).toBe(SAMPLE.invoice.supplier);
    expect(FLOW.amount).toBe(money(SAMPLE.invoice.total));
    const RUN = (JSON.parse(read(WORKFLOW_RECORD)) as { runs: { ok: boolean; airwallex: { amount: string; approval_sha256: string; path: { status: string }[] }[]; approval: { approval_sha256: string; equals_transfer_metadata: boolean }; refusal: { outcome: string; changed: string[]; signed_sha256: string; sent_sha256: string; transfers_before: number; transfers_after: number } }[] }).runs[0]!;
    const signed = RUN.airwallex.find((t) => t.approval_sha256 === RUN.approval.approval_sha256)!;
    expect([RUN.ok, RUN.approval.equals_transfer_metadata, signed.amount, signed.path.map((p) => p.status)]).toEqual([true, true, "EUR 1850.00", ["SCHEDULED", "PAID"]]);
    expect([RUN.refusal.outcome, RUN.refusal.changed, RUN.refusal.transfers_after - RUN.refusal.transfers_before]).toEqual(["refused", ["amount"], 0]);
    const f = workflowFacts()!;
    expect(f.steps.map((st) => st.state)).toEqual(["proposed", "held", "approved", "paid", "booked"]);
    expect(f.refused?.state).toBe("refused");
    // 11 Dec 2026 (the owner: "take the example away"): Home no longer shows the card; workflowFacts stays true to its
    // records for any page that shows it again.
    for (const html of [ON, OFF]) expect(section(html, "e-hero")).not.toContain('<div class="wf"');
    {
      const card = /<div class="wf"[\s\S]*?<p class="wf-note">/.exec(workflowHtml())![0];
      expect(card).toContain(`data-rec="${TRY_SAMPLE_RECORD} ${WORKFLOW_RECORD}"`);
      const t = text(card);
      for (const v of [SAMPLE.invoice.supplier, SAMPLE.invoice.number, money(SAMPLE.invoice.total), dueWords(SAMPLE.invoice.due), `…${SAMPLE.invoice.account_ending}`, ...BOOKED.map((b) => `${b.account}`), ...SAMPLE.booked.map((b) => money((b.debit ?? b.credit)!)),
        "Proposed by agent", "Held → sent to the CFO", "Approved with a passkey", "Paid · Airwallex sandbox", "Booked", "Refused · nothing paid", "Claude reader",
        `sha256 ${signed.approval_sha256.slice(0, 8)}…`, "SCHEDULED → PAID", `signed ${RUN.refusal.signed_sha256.slice(0, 8)}… ≠ sent ${RUN.refusal.sent_sha256.slice(0, 8)}…`, "+EUR 0.01"]) expect({ v, found: t.includes(v) }).toEqual({ v, found: true });
    }
    // Without the payment's record, the card shows only what the sample's record holds: no payment it cannot show.
    expect(workflowFacts(null)!.steps.map((st) => st.state)).toEqual(["proposed", "booked"]);
  });

  it("A7: every animation sits under no-preference, and nothing on Home reaches the network", () => {
    for (const html of [ON, OFF]) {
      // Home's own style (the site's shared motion, before it, has its own reduced-motion rules: src/ui/motion.ts).
      const whole = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!, style = whole.slice(whole.indexOf("/* Home, 13 Dec 2026"));
      expect(style.length).toBeGreaterThan(1000);
      // Each `animation:` that runs (not "none") is inside a block for readers who did not ask for less motion.
      const outside = style.replace(/@media \(prefers-reduced-motion: no-preference\) \{(?:[^{}]|\{[^{}]*\})*\}/g, " ");
      expect(outside.match(/animation:\s*(?!none)[a-z-]+ [^;]*infinite/g) ?? []).toEqual([]);
      const script = scriptBlocks(html).map(scriptBody).join("\n");
      expect(script).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource/);
      expect(html).not.toMatch(/ style="/);
    }
    for (const env of [{ TRY_SIGN_ENABLED: "on" }, {}]) expect(pagesFor(env).csp.home).toContain("connect-src 'none'");
  });

  it("A10: the headline is two sentences on two lines, every amount has its currency, and no award wording", () => {
    for (const html of [ON, OFF]) {
      expect(html).toContain('<h1 class="h-hero"><span>AI agents spend.</span> <span>You sign off.</span></h1>');
      const t = text(outsideFold(mainOf(html)));
      const amounts = [...t.matchAll(/(\S+)\s+(\d[\d,]*\.\d{2})\b/g)];
      expect(amounts.length).toBeGreaterThanOrEqual(3);
      for (const m of amounts) expect({ amount: m[2], unit: m[1] }).toEqual({ amount: m[2], unit: m[1]!.replace(/^\+/, "") === "EUR" ? m[1] : "EUR" });
      expect(html).not.toMatch(/Kit 11|x402 Business Agents|Competing for|Metal Award|Visa Award/);
    }
  });

  // 13 Dec 2026: the tour's map (and its "Watch the demo" stop) left Home; the hero's button is the one Watch.
  it("names no TAP and no awards; Watch once, the hero's button, the film on YouTube", () => {
    for (const html of [ON, OFF]) {
      const rest = html.replace(/<header class="top">[\s\S]*?<\/header>/, " ").replace(/<script\b[^>]*>[\s\S]*?<\/script[^>]*>/gi, " ");
      expect(rest.match(/\bWatch\b/g)).toEqual(["Watch"]);
      expect(mainOf(html)).toContain(`<a class="btn big ghost film" href="${FILM_URL}" target="_blank" rel="noopener">`);
      expect(rest).not.toMatch(/href="watch"/);
      expect(rest).not.toMatch(/TAP\b|Visa TAP|single-use Visa/);
    }
  });

  it("keeps the full list in the What's real? fold: the story's run, the passport's figures, the Airwallex run's note, the Alta test, the second approver", () => {
    const fold = text(/<details class="real"[\s\S]*?<\/details>/.exec(ON)![0]);
    for (const line of [SECOND_APPROVER, CHAIN_TEST.slice(CHAIN_TEST.indexOf("refused it anyway") - 20), AWX.note, WORKFLOW_RECORD, "No customer uses it yet.", "The passport (02)"]) expect({ line, found: fold.includes(line) }).toEqual({ line, found: true });
  });

  it("claims no customer, names no competitor and no person, and asks for a design partner only in its one link", () => {
    // 30 Nov, the owner: the personal address only on /privacy; the design-partner link is the pilot's form.
    expect(DESIGN_PARTNER_URL).toBe("https://kit11.max-31b.workers.dev/business#pilot");
    for (const html of [ON, OFF]) {
      // (Purser Cloud's own address, max-31b.workers.dev, is an address, not a person.)
      // (12 Dec 2026: Stripe named only as an author of the open protocol Purser works with, never as a partner or rival.)
      const t = text(mainOf(html)).replace(/[\w.-]+\.workers\.dev[\w/.-]*/g, " ").replace("OpenAI and Stripe's Agentic Commerce Protocol", " ");
      expect(t).not.toMatch(/\b(customers? (use|trust)|trusted by|used by \d|our customers|in production at)\b/i);
      expect(t).not.toMatch(/\b(Pleo|Ramp|Brex|Spendesk|Payhawk|Expensify|Mercury|Revolut|Stripe|Mastercard|Coinbase)\b/);
      expect(t).not.toMatch(/founder|Max Geurtsen|\bMax\b/i);
      expect(t).not.toMatch(/revolution|seamless|world-class|game.?chang|cutting.edge|best-in-class|effortless/i);
      expect(html.split(DESIGN_PARTNER_LABEL)).toHaveLength(2);
      expect(mainOf(html)).toContain(`<a href="${HOME_PARTNER_HREF}">${DESIGN_PARTNER_LABEL} →</a>`);
      expect(mainOf(html)).not.toContain(`href="${DESIGN_PARTNER_URL}"`);
    }
    expect(homePage(undefined, { partnerUrl: "" })).not.toContain(DESIGN_PARTNER_LABEL);
  });

  // 13 Dec 2026 (the owner: "clean"): 650 → 560. The hero, three chapters of two lines and a panel each, the numbers,
  // agent to agent small (529 as built). Later the same day (Max: "a finance security layer ... less text, more precise
  // visuals"): the hero's instrument and the money path add readouts, not prose: hashes, step names, times and the
  // attacks each layer stopped, each from its record (671 as built); the prose stays as it was.
  it("A11: stays within 680 visible words", () => {
    expect(visibleWords(ON)).toBeLessThanOrEqual(680);
    expect(visibleWords(OFF)).toBeLessThanOrEqual(680);
  });
});

// 13 Dec 2026: every figure in the story is read from its record (the walk of 21 Nov) or the /try demo's own code.
describe("The story's panels, on Home", () => {
  const walk = WALKS.runs.find((r) => r.ok && r.approval && r.airwallex?.length)!;
  it("01 the run: the sample invoice and three bars, each the time the recorder measured in the walk ./heroWave.ts shows", () => {
    const f = storyFacts()!;
    expect([walk.run, walk.browser, walk.passkey]).toEqual([1, "webkit", "software-passkey"]);
    expect(f.walk).toEqual({ run: walk.run, day: "21 Nov", browser: "WebKit" });
    expect(f.invoice).toEqual({ supplier: FLOW.supplier, number: FLOW.number, amount: FLOW.amount });
    expect(f.bars.map((b) => [b.key, b.ms])).toEqual([["read", walk.steps_ms.read_1850_ms], ["sign", walk.steps_ms.sign_ms], ["paid", walk.steps_ms.sign_to_paid_on_screen_ms]]);
    const signed = walk.airwallex!.find((t) => t.approval_sha256 === walk.approval!.approval_sha256)!;
    expect(f.signed).toBe(signed.approval_sha256);
    expect(f.bars[2]!.detail).toBe(signed.path.map((p) => p.status).join(" → "));
    for (const html of [ON, OFF]) {
      const t = text(section(html, "st st-run"));
      for (const b of f.bars) expect(t).toContain(`${b.label} ${(b.ms / 1000).toFixed(1)} s`);
      expect(t).toContain(`sha256 ${signed.approval_sha256.slice(0, 8)}…`);
      expect(section(html, "st st-run")).toContain(`data-rec="${WORKFLOW_RECORD}"`);
    }
    // Without the walk's record: no run panel, no refusal panel; the passport (the demo's own code) stays.
    expect(storyFacts(null)).toBeNull();
    const without = storyHtml(null, heroStats());
    expect(without).not.toContain("pn-run"); expect(without).not.toContain("pn-cent"); expect(without).toContain("pn-pass");
  });

  it("02 the passport: the /try demo's own limits and its two spends, within and over", () => {
    expect(PASSPORT).toEqual({ currency: DEMO.currency, per: DEMO.perPaymentCents, day: DEMO.perDayCents, month: DEMO.perMonthCents, within: DEMO.withinCents, over: DEMO.overCents });
    const eur = (c: number) => `${DEMO.currency} ${(c / 100).toFixed(2)}`;
    for (const html of [ON, OFF]) {
      const t = text(section(html, "st st-passport"));
      expect(t).toContain(`A payment ${eur(DEMO.perPaymentCents)} A day ${eur(DEMO.perDayCents)} A month ${eur(DEMO.perMonthCents)}`);
      expect(t).toContain(`${eur(DEMO.withinCents)} Within · it pays`);
      expect(t).toContain(`${eur(DEMO.overCents)} Over · asks the CFO`);
    }
    expect(DEMO.withinCents).toBeLessThanOrEqual(DEMO.perPaymentCents);
    expect(DEMO.overCents).toBeGreaterThan(DEMO.perPaymentCents);
  });

  it("03 one cent: the walk's refusal, the signed hash beside the sent one, no transfer added", () => {
    const r = walk.refusal!, c = storyFacts()!.cent!;
    expect([r.outcome, r.changed, r.signed_sha256, r.transfers_before === r.transfers_after]).toEqual(["refused", ["amount"], walk.approval!.approval_sha256, true]);
    expect(c).toEqual({ signedAmount: FLOW.amount, sentAmount: "EUR 1,850.01", signed: r.signed_sha256, sent: r.sent_sha256, before: r.transfers_before, after: r.transfers_after, ms: walk.steps_ms.refusal_ms });
    for (const html of [ON, OFF]) {
      const t = text(section(html, "st st-cent"));
      expect(t).toContain(`Signed ${FLOW.amount} sha256 ${r.signed_sha256.slice(0, 16)}…`);
      expect(t).toContain(`Sent EUR 1,850.01 sha256 ${r.sent_sha256.slice(0, 16)}…`);
      expect(t).toContain(`Refused · nothing paid The hashes differ · transfers ${r.transfers_before} before, ${r.transfers_after} after`);
    }
    const bad = { runs: WALKS.runs.map((x) => (x === walk ? { ...x, refusal: { ...x.refusal!, transfers_after: x.refusal!.transfers_before + 1 } } : x)) };
    expect(storyFacts(bad as never)!.cent).toBeNull();
  });

  it("04 the numbers: the hero's three figures from the evidence wall, large, each to its tile on /proof", () => {
    const stats = heroStats();
    expect(stats.map((s) => s.value)).toEqual(["262", "132", "55"].slice(0, stats.length));
    for (const html of [ON, OFF]) {
      const row = /<ul class="bign">[\s\S]*?<\/ul>/.exec(mainOf(html))![0];
      expect([...row.matchAll(/<li data-rec="([^"]+)"><a href="([^"]+)" title="[^"]*"><b>([^<]+)<\/b>/g)].map((m) => [m[1], decode(m[2]!), m[3]])).toEqual(stats.map((s) => [s.rec, s.href, s.value]));
    }
  });
});

describe("The judge tour, from Home and its stops", () => {
  it("has seven stops: the film, Try, Purser Cloud as a guest, then Alta, Visa, T:0 and the proof on the site; Home starts it", () => {
    expect(TOUR_STOPS.map((s) => s.title)).toEqual(["Watch the demo", "Try it", "Purser Cloud", "Agents on Alta", "Cards via Visa", "Books on T:0", "Proof"]);
    expect(TOUR_STOPS.filter((s) => s.external).map((s) => s.href)).toEqual([FILM_URL, TRY_URL, "https://purser-try.max-31b.workers.dev/#/guest"]);
    expect(TOUR_STOPS.filter((s) => !s.external).map((s) => [s.href, s.key])).toEqual([["alta", "metal"], ["visa", "visa"], ["books", "books"], ["proof", "proof"]]);
    expect([...TOUR_PAGES]).toEqual(["home", "metal", "visa", "books", "proof"]);
    expect(TOUR_START_HREF).toBe("home?tour=1#tour");
  });

  it("puts its bar's script on Home and on each stop on the site, inside the page's one hashed script, and on no other page", () => {
    const pages = pagesFor({}) as unknown as Record<string, string> & { csp: Record<string, string> };
    const marker = 'K = "purser.tour"';
    for (const key of ["home", "metal", "visa", "books", "proof"]) {
      expect({ key, bar: pages[key]!.includes(marker) }).toEqual({ key, bar: true });
      // 30 Nov, the owner: each page's JSON-LD is a data block too (application/ld+json), never run, never hashed.
      expect((pages[key]!.match(/<script\b[^>]*>/gi) ?? []).filter((t) => !/application\/(ld\+)?json/i.test(t))).toHaveLength(1);
      expect(pages.csp[key]).toMatch(/script-src 'sha256-/);
      expect(pages[key]).toContain("aside.tbar {");
    }
    // (The replay at /replay sits under the Proof tab, so it carries the bar too: a judge who opens it from /proof keeps the tour.)
    for (const key of ["airwallex", "claude", "security", "privacy", "docs", "status", "runs", "trace"]) expect({ key, bar: String(pages[key]).includes(marker) }).toEqual({ key, bar: false });
    // The bar is built with createElement and textContent; its words are the stops' own, never markup from the URL.
    const js = scriptBlocks(pages.home!).map(scriptBody).join("\n");
    expect(js).not.toMatch(/innerHTML\s*=(?!\s*markup\b)/);
    expect(js).toContain("sessionStorage");
  });
});

// 12 Dec 2026 (the owner: "the core message stays: the CFO signs the exact terms with Face ID; one changed cent and the
// signature no longer matches. A2A is an extra block under it"): what the agent passport code does, and no more.
describe("Home, 12 Dec 2026: agent to agent", () => {
  it("comes after the story, small, leaves the hero as it was, and says the passport, the check, KYA, the protocols and post-quantum", () => {
    for (const html of [ON, OFF]) {
      const main = mainOf(html), s = section(html, "e-a2a"), t = text(s);
      expect(main.indexOf('<section class="e-a2a"')).toBeGreaterThan(main.indexOf('<section class="st st-nums"'));
      expect(section(html, "e-hero")).not.toMatch(/passport|agent to agent|A2A/i);
      expect(text(/<h1[\s\S]*?<\/h1>/.exec(main)![0])).toBe(HERO);
      expect(t.startsWith(`${A2A_EYEBROW} ${A2A_HEAD}`)).toBe(true);
      for (const p of A2A_POINTS) expect(t).toContain(`${p.title} ${p.text}`);
      expect(t).toContain(A2A_FINE);
      expect(s).toContain(`<a href="${A2A_AGENTS_HREF}">`);
      expect(s).not.toContain('class="btn');
      expect(s).toContain(`href="${REPO_BLOB}${A2A_DOC}" target="_blank" rel="noopener"`);
    }
    expect(existsSync(new URL(`../${A2A_DOC}`, import.meta.url))).toBe(true);
    expect(A2A_AGENTS_HREF).toBe("for-agents");
  });

  it("over a limit the CFO signs the exact terms with Face ID; per payment, day and month; counted once across receivers; 'works with', never a partner", () => {
    const all = A2A_POINTS.map((p) => p.text).join(" ");
    expect(all).toContain("Over a limit, the CFO signs the exact terms with Face ID.");
    expect(all).toContain("per payment, per day and per month");
    expect(all).toContain("counted once across every receiver");
    expect(all).toContain("OpenAI and Stripe's Agentic Commerce Protocol (one allowance per checked spend) and the A2A agent card");
    expect(A2A_POINTS.find((p) => p.key === "protocols")!.title).toMatch(/^Works with /);
    expect(A2A_FINE).toBe("Post-quantum signatures (Ed25519 + ML-DSA-65) on passports, receipts and KYA cards. Test money only.");
    for (const html of [ON, OFF]) expect(text(section(html, "e-a2a"))).not.toMatch(/partner|partnership|endorse|official|certified|live\b/i);
  });
});
