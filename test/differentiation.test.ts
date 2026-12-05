// What only Purser has, first on every surface (jury review, 6 Nov, #1), and the honesty fixes that came with it
// (#6 the buy rule Claude set, #7 one caveat line and Visa TAP as a footer link, #8 the let-through framed as a test).
// One source of truth: src/config/brand.ts (DIFFERENTIATORS, KIT11_RUN_LINE, CAVEAT_LINE, CHAIN_TEST). Breaks when a
// surface drops a sentence, changes a word, puts something before it, or when the record no longer holds the 24.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CAVEAT_LINE, CHAIN_TEST, DIFFERENTIATORS, KIT11_RUN_LINE, KIT_LINE, README_WHAT, TRY_IT, WHAT_IT_IS } from "../src/config/brand.js";
import { FINALIST_LINE, HOME_SUB, HOME_SUB_PHONE, homePage } from "../src/redesign/home.js";
import { proofPage } from "../src/redesign/proof.js";
import { agentRun, loadRecord, split, stopStory, stopsLine } from "../src/redesign/run.js";
import { buildPages } from "../src/relay/assets.js";
import { deckHtml, type DeckShots } from "../src/submission/deck.js";
import { packFacts } from "../src/submission/facts.js";
import { navTextMarkdown } from "../scripts/readme-nav.js";
import { readmeSecurityBlock } from "../scripts/page-heroes/security.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const { record } = loadRecord();
/** Drops every <tag …>…</tag> block (any case), by position, not by a regular expression over HTML. */
const dropBlocks = (s: string, tag: string) => {
  let out = "", i = 0;
  const low = s.toLowerCase();
  for (;;) {
    const a = low.indexOf(`<${tag}`, i);
    if (a < 0) return out + s.slice(i);
    const b = low.indexOf(`</${tag}`, a);
    const end = b < 0 ? s.length : low.indexOf(">", b) + 1 || s.length;
    out += s.slice(i, a) + " ";
    i = end;
  }
};
/** Text as read: tags, Markdown emphasis, code marks and link targets gone, entities decoded, white space single. */
const words = (s: string) => dropBlocks(dropBlocks(s, "style"), "script").replace(/<[^>]+>/g, " ")
  .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/[*`]/g, "").replace(/^\s*- /gm, "").replace(/\s+/g, " ").trim();
const shots = new Proxy({}, { get: () => "" }) as DeckShots;
const PAGES = buildPages({ TRY_SIGN_ENABLED: "on" } as NodeJS.ProcessEnv);
const form = read("docs/submission/README.md");
const between = (t: string, a: string, b: string) => t.split(a)[1]!.split(b)[0]!.trim();

describe("the three sentences (jury review, 6 Nov, #1)", () => {
  it("are Max's words, with the main run's 24 decisions, all by Claude", () => {
    expect(DIFFERENTIATORS).toEqual([
      "An approval is usually a button. In Purser it's a signature over the exact terms: change one cent and it's worthless.",
      "One CFO policy, a lock per rail: Airwallex card controls, Alta's mandate, the CFO's signature on invoices. A prompt is not a control.",
      "Real agents: Claude made all 24 decisions (routine payments are code); no key reaches Claude.",
    ]);
    const sp = split(record);
    expect([sp.byClaude, sp.decisions, sp.fallbacks]).toEqual([24, 24, 0]);
    expect(DIFFERENTIATORS[2]).toContain(`Claude made all ${sp.decisions} decisions`);
    // Since section D (6 Nov) "Try it in 30 seconds." is its own line after the three (test/first-screen.test.ts).
    expect(DIFFERENTIATORS.join(" ")).not.toContain(TRY_IT);
    // "No key reaches Claude", as documented and tested (test/adversarial.test.ts); never "holds no keys".
    expect(DIFFERENTIATORS.join(" ")).not.toMatch(/holds? no keys?/i);
    expect(read("test/adversarial.test.ts")).toContain("no key, token or credential ever reaches a model");
  });

  it("then the Kit 11 line, on the main run's date", () => {
    expect(KIT11_RUN_LINE).toBe("The Kit 11 scenario, run live on 3 November.");
    expect(JSON.stringify(record.snapshot)).toContain("2026-11-03T11:");
  });

  it("open the README after what Purser is, then Try it, the badges and the Kit 11 line", () => {
    const readme = read("README.md");
    const lines = readme.split("\n");
    // The one tagline in the title (jury QA, 6 Nov, Q8).
    // Since 13 Nov (the owner) the title sits in the centred top, under the logo, within the first 6 lines.
    expect(lines.slice(0, 8)).toContain("# Purser · AI agents spend. You sign off.");
    // The pitch once (jury panel, 12 Nov): what Purser is and the sentence every juror repeated; the other two
    // sentences stay in the form and the deck.
    // 45 lines since 13 Nov: the one-line diagram sits above the judges' 3 minutes, which carry the Kit 11 line.
    // 70 lines since the enterprise README (13 Nov): the three proofs and the Enterprise section come before the judges' 3 minutes.
    // 135 lines since the README upgrade (13 Nov, evening): Watch it, the 3 steps, Built with, the gallery and the
    // quick start come before the judges' 3 minutes.
    // 14 Nov (Max): the "Built on Airwallex" line right under the title (test/first-screen.test.ts), then the pitch.
    // 150 since 14 Nov (Max, Airwallex at the centre): the new section after "In 30 seconds" moves the judges' 3 minutes down;
    // 160 once it lists every live Airwallex upgrade of 14 Nov and its calls (the Kit 11 line at 155 as built).
    // 175 since 15 Nov: the Kit 11 table under the header (the Kit 11 line at 171 as built).
    // 260 since 17 Nov, owner: strongest proof first (+8 lines: the six-row proof table under the links; the Kit 11 line at 255 as built).
    // 250 since 17 Nov, later (+10 lines: the For judges table, the submission line, the film's figures dated). 240 since 17 Nov (+7 lines: one engine, two jobs; what the sandbox taught us; three invariants); 230 since 15 Nov (+the invariants table); 220 since 15 Nov (readme-wow: the alerts, the stat strip, the terminal, the sequence diagram and the system map; the Kit 11 line at 215 as built).
    // 270 since 18 Nov (+6 lines: the demo in the submission at the top of "Watch it"; the Kit 11 line at 261 as built).
    const security = new Set(readmeSecurityBlock(readme));
    const top = words(lines.slice(lines.indexOf("# Purser · AI agents spend. You sign off.") + 1, 270).filter((l) => !security.has(l) /* 4 Dec 2026 (owner): the Purser Security block under the badges; since 4 Dec 2026, later (owner, phone screenshots), no table: the shield full width, the text under it; since 4 Dec 2026, later still (owner: too high under the pitch), under the contents */ && !l.startsWith("**Built on Airwallex.**") && !/^(\*\*[^*]+\*\*(<br>| ))?\[!\[/.test(l) && !navTextMarkdown().split("\n").includes(l) /* 1 Dec 2026: the contents under the badges */).join("\n")); // 17 Nov, owner: the badges at the very top, right under the title, so they are left out here (19 Nov 2026: each row starts with its bold label)
    // Since 13 Nov (the enterprise README): what Purser is in README_WHAT; the form and the deck keep WHAT_IT_IS. Since
    // 15 Nov (clarity) README_WHAT is the idea in one sentence, then the three links; the first sentence follows the Kit 11
    // table, under "At a glance".
    // 18 Nov: the demo in the submission (3:15) replaces the film in the links line; the film stays under "Watch it".
    // 19 Nov 2026 (README tightened for the judges): the links line is the judges' numbered path, the demo first.
    // 20 Nov 2026 (owner): /try and /proof named in it, /proof added.
    // 21 Nov 2026, Max: "tags and logo on top, a small demo, the 3 steps; the second architecture animation can go; far fewer headings": the pitch, then the small demo (a picture, its words in its alt), the three steps' pictures, then the
    // three steps as numbered links; "Verify a payment (3 commands)" is lower, its own section. The sentence every juror
    // repeated opens "How it works", after the Kit 11 line (now a bold lead in "The proof", no heading of its own).
    expect(top.replace(/&nbsp;/g, " ").replace(/\s+/g, " ").startsWith(`${README_WHAT} 1 · Watch the demo (3:15) · 2 · Try it live on /try (2 min, test money) · 3 · See the proof on /proof`)).toBe(true);
    expect(readme.indexOf(DIFFERENTIATORS[0])).toBeGreaterThan(readme.indexOf("**Kit 11, step by step.**"));
    // Since 13 Nov (the judge run) the buttons after them: sign in 60 seconds (/try/sign), then the payables inbox on /try
    // (TRY_IT's 2 minutes), the film (the tour's button went with the tour, 13 Nov, evening).
    // Since 13 Nov (the enterprise README): the live demo's line under the badges, in TRY_IT's 2 minutes.
    // 21 Nov 2026, Max: "tags and logo on top, a small demo, the 3 steps; the second architecture animation can go; far fewer headings": the live demo's line went (the steps on top name /try); TRY_IT's 2 minutes are in the second step and in
    // the heading of "Try it in 2 minutes".
    expect(readme).toContain(`(${TRY_IT.replace(/^Try it in /, "").replace(/ minutes\.$/, "")} min, test money)`);
    expect(readme).toContain(`\n## ${TRY_IT.replace(/\.$/, "")}\n`);
    for (const d of DIFFERENTIATORS.slice(1)) expect(readme).not.toContain(d);
    expect(top).toContain(KIT11_RUN_LINE.replace(/\.$/, ""));
    // Since 13 Nov, evening (owner), the product tour is gone: the README links no /tour anywhere.
    expect(readme).not.toContain("kit11.max-31b.workers.dev/tour");
    // 13 Nov, final pass: /try/sign answers 301 to /try (#283); the README links /try, never /try/sign.
    expect(readme).not.toContain("kit11.max-31b.workers.dev/try/sign");
    expect(readme).toContain("(https://kit11.max-31b.workers.dev/try)");
    expect(readme.indexOf("[![CI]")).toBeLessThan(readme.indexOf(DIFFERENTIATORS[0])); // 15 Nov (Max): the badges at the top
    expect(readme.indexOf(KIT11_RUN_LINE.replace(/\.$/, ""))).toBeGreaterThan(readme.indexOf("[![CI]"));
  });

  it("open Home under its heading: what Purser is, the one button with its reassurance line, then the first sentence, word for word, leading into the hero (home-story, 12 Nov)", () => {
    const html = PAGES.home!;
    const hero = /<section class="e-hero">[\s\S]*?<\/section>/.exec(html)![0];
    const t = words(hero);
    // The one button right under what Purser is; then the sentence every juror repeated. The other two sentences stay
    // in the README and the form.
    // The enterprise pass (owner, 12 Nov): the headline, one sentence, two buttons (Try it live, See the proof; the tour
    // was first for part of 13 Nov, then removed), the reassurance line; the first
    // sentence is told by the product card and the features ("Change one cent and it fails"), not word for word.
    // 15 Nov (clarity): the idea, its proof line, Try it in 2 minutes and the film, then the reassurance line.
    // Site audit, 20 Nov (6.3): "test money" moved into the sandbox line under the buttons.
    // 20 Nov (the owner): Purser Cloud named first, over the heading; the hero's third button is the pilot.
    // 21 Nov (Max: "it's for companies in general"; "a judge tour on the homepage"): Purser Cloud for companies, the
    // heading, the idea, the judge tour and Try, the sandbox line.
    // 21 Nov, redesign (Max): the eyebrow, the heading, the idea, three figures from the evidence wall and the three buttons
    // (Try it first); the sandbox disclosure moved into the Workflow card's label ("Sandbox · no account needed" since 21 Nov, later).
    // 30 Nov (the owner): the phone's line under the idea (hidden on a wide screen), the red team's figure labelled with
    // its scope, and the finalist line under the buttons.
    // 2 Dec (site audit): the phone's sentence on every screen; the three stats in the evidence wall's own words, the
    // attacks the zero-trust harness's (one set of headline numbers); "What is not finished" beside the finalist line.
    // 4 Dec: the zero-trust record was re-run on 4 Dec by the security rounds, so its date reads 4 Dec.
    // 5 Dec: re-run with the claimed-hash refusal (PASSKEY-T14), so it reads 5 Dec.
    expect(t.startsWith(`Purser Cloud · for companies AI agents spend. You sign off. ${HOME_SUB_PHONE} 262 checks re-run from the records, 0 failed 20 Nov 132 Airwallex sandbox transfers PAID from the public /try 21 Nov 55 attacks on the payment path stopped, money moved in 0 5 Dec Try it Watch the demo Start a pilot ${FINALIST_LINE} · What is not finished Workflow Sandbox · no account needed`)).toBe(true); void HOME_SUB; // 21 Nov, later (owner): the label says no account is needed; the card's note says the runs are recorded
    expect(WHAT_IT_IS.length).toBeGreaterThan(0);
    expect(t).not.toContain(DIFFERENTIATORS[1]);
    expect(t).not.toContain(DIFFERENTIATORS[2]);
    expect(t).not.toContain("Watch the agents");
    // The caveat, word for word, once, in the one provenance line; its link opens the footer's "What's real?", which
    // lists what the line names.
    // The caveat, word for word, in the footer's "What's real?"; the hero's one note line links to it.
    expect(words(/<details class="real"[\s\S]*?<\/details>/.exec(html)![0])).toContain(CAVEAT_LINE);
    expect(hero).toContain('<a href="#real" data-real>What\'s real?</a>');
    expect(html).toContain('<details class="real" id="real">');
    const real = words(/<details class="real"[\s\S]*?<\/details>/.exec(html)![0]);
    for (const x of ["customer", "supplier", "settlement", "second approver", "Test money"]) expect({ x, has: real.includes(x) }).toEqual({ x, has: true });
    // No Kit 11 chip and no awards strip on Home (jury panel, 12 Nov: jargon); /visa and /metal name the entries.
    expect(html).not.toContain(KIT_LINE.split(" · entered")[0]!);
    expect(html).not.toMatch(/Kit 11|Metal Award|Visa Award/);
    // Without /try/sign in the bundle the button leads to /try, never to a dead link.
    expect(homePage()).not.toContain('href="try/sign"');
  });

  it("open the form's synopsis (after what Purser is) and Description, word for word", () => {
    expect(between(form, "<!-- synopsis -->", "<!-- /synopsis -->")).toBe(`${WHAT_IT_IS} ${DIFFERENTIATORS.join(" ")} ${TRY_IT}`);
    const desc = words(between(form, "<!-- description -->", "<!-- /description -->"));
    // Section D (6 Nov): the Description opens with the problem, then the solution and the three sentences.
    expect(desc.startsWith("The problem. AI agents are starting to spend company money.")).toBe(true);
    let at = 0;
    for (const s of [...DIFFERENTIATORS, KIT11_RUN_LINE, CAVEAT_LINE]) { const i = desc.indexOf(s, at); expect({ s, found: i >= at }).toEqual({ s, found: true }); at = i; }
  });

  it("open the deck: the title slide says what Purser is and the Kit 11 line; after the problem, the three sentences and Try it (section D)", () => {
    const deck = deckHtml(packFacts(), shots, "<svg></svg>");
    const slides = deck.split("<section").slice(1).map(words);
    expect(slides[0]).toContain(`AI agents spend. You sign off. ${WHAT_IT_IS} ${KIT11_RUN_LINE}`);
    expect(slides[2]).toContain(`${DIFFERENTIATORS.join(" ")} ${TRY_IT} kit11.max-31b.workers.dev/try/sign`);
  });

  it("open the long text too", () => {
    expect(words(read("docs/submission/long-description.md"))).toContain(`${DIFFERENTIATORS.join(" ")} ${KIT11_RUN_LINE}`);
  });
});

describe("the 12 overpriced checks: a buy rule Claude set, applied by code (jury review, 6 Nov, #6)", () => {
  it("says who did what, as the record does", () => {
    const st = stopStory(record);
    expect(stopsLine(st)).toBe("16 stops, nothing paid over a limit: one buy rule Claude set stopped 12 overpriced checks, Alta refused 2 purchases, the CFO rejected 1 proposal, and 1 planted instruction changed nothing.");
    const rows = record.snapshot.refusals.filter((x) => x.agent === "sourcing" && /own buy policy/.test(x.reason));
    expect(rows).toHaveLength(st.claude);
    // Each row: the policy refused it, in code (src/agents/sourcing.ts refuses every purchase while the policy the
    // Sourcing agent set says supplier "none"); the record labels the purchases under that policy the same way.
    for (const x of rows) expect(x.reason).toMatch(/^Stock check #\d+ not bought: the Sourcing agent's own buy policy \(the Sourcing agent chose not to buy/);
    expect(read("src/agents/sourcing.ts")).toMatch(/if \(policy\.supplier === "none"\) return policyRefusal\(/);
    expect(JSON.stringify(record.snapshot)).toContain("code: the Sourcing agent's buy policy, as the Sourcing agent (Claude Haiku) set it");
  });

  it("never says Claude skipped them, outside the film (v3, unchanged; its claims row notes the older wording)", () => {
    const OLD = /Claude skipped|skipped by Claude|By Claude \(the Sourcing agent\)|chose not to buy (?:under|over|at)/i;
    const surfaces: [string, string][] = [
      ["home", PAGES.home!], ["proof", PAGES.proof!], ["watch", PAGES.watch!], ["metal", String(PAGES.metal)], ["claude", PAGES.claude!],
      ["deck", deckHtml(packFacts(), shots, "")],
      ...["README.md", "docs/submission/README.md", "docs/submission/long-description.md", "docs/submission/pitch.md", "docs/submission/qa.md",
        "docs/submission/demo-day.md"].map((p): [string, string] => [p, read(p)]),
    ];
    for (const [name, body] of surfaces) expect({ name, old: OLD.exec(words(body))?.[0] ?? null }).toEqual({ name, old: null });
    // The claims keep the film's line once each, labelled as older than this wording.
    const claims = read("docs/claims.md");
    expect(claims).toContain("“Twelve skipped by Claude” predates the wording above");
    expect(claims).toContain("12 Claude skipped an overpriced check (the film's wording, which predates the jury review of 6 November");
  });
});

describe("the let-through, framed as the test it was (jury review, 6 Nov, #8)", () => {
  it("shows both layers where the refusal is told: Purser refuses first; with that check off once, Alta refused anyway", () => {
    expect(CHAIN_TEST).toBe("We switched off our own check once to prove the chain holds the line: Purser refuses an over-cap purchase before signing; with that check off for one purchase, Alta refused it anyway.");
    expect(agentRun().scenes[0]!.sentence).toContain("we switched off our own check once to prove the chain holds the line");
    for (const [name, body] of [["proof", proofPage()], ["metal", String(PAGES.metal)], ["docs/in-depth.md", read("docs/in-depth.md")], ["form", form], ["long", read("docs/submission/long-description.md")], ["qa", read("docs/submission/qa.md")]] as const) {
      const t = words(body);
      const has = name === "docs/in-depth.md" ? t.includes("We switched off our own check once to prove the chain holds the line: Purser refuses an over-cap purchase before signing; with that check off for purchase #24, Alta refused it anyway")
        : name === "qa" ? t.includes("we switched off our own check once to prove the chain holds the line") : t.includes(CHAIN_TEST);
      expect({ name, has }).toEqual({ name, has: true });
    }
  });
});

describe("Visa TAP is on /visa only, in its one closed fold (jury panel, 12 Nov; a footer link on Home and Proof from 6 to 12 Nov); Home says nothing about Visa (home-story, 12 Nov)", () => {
  it("is not in Home's main part or Proof's cards, and neither carries the old footer link \"Extra, not an award entry\"; Home names no Visa at all", () => {
    for (const [name, html] of [["home", PAGES.home!], ["proof", PAGES.proof!]] as const) {
      const main = /<main[\s\S]*<\/main>/.exec(html)![0];
      // "Visa" alone is the card brand Airwallex issues (a virtual Visa card); TAP is what moved to the footer.
      // Since 13 Nov /proof ends its live-runs list with one link, "Visa TAP run → /visa" (the run itself stays on /visa).
      expect({ name, tap: /Visa TAP(?! run)|Trusted Agent|\bTAP\b(?! run)/.test(words(main).replace("Visa TAP run → /visa", "")) }).toEqual({ name, tap: false });
      // Home said both "entered for the Visa Award" and "not an award entry" (jury panel, 12 Nov): now it says neither.
      expect({ name, link: /<a class="flink" href="visa">|Extra, not an award entry/.test(html) }).toEqual({ name, link: false });
      // Since the jury check of 12 Nov Home has a Visa Intelligent Commerce proof card (vic-3, to /visa) and the logos; still no TAP and no award wording.
      if (name === "home") expect(html.replace(/<header class="top">[\s\S]*?<\/header>/, "")).not.toMatch(/Visa TAP|Visa Award|\bTAP\b/);
    }
  });

  it("the form's screenshots: the live site's, /try approved, paid and tampered (a local build of it) among them, not /visa", () => {
    const list = between(form, "## Screenshots", "## Deck and zip");
    // Since D6 (6 Nov) the form's 8 screenshots come from the live site, in the form's order: the problem, try it (three,
    // from one /try/sign world), the proof per partner, the business. Since 13 Nov screens 2–4 are /try from a local
    // build of main 5eeaf5f (approve, paid, one cent refused). Each file the list names is in the repository.
    const named = [...list.matchAll(/^(\d)\. `(screens\/form\/[^`]+\.png)`/gm)].map((m) => [Number(m[1]), m[2]!] as const);
    expect(named.map(([n]) => n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(named.map(([, f]) => f)).toEqual(["home", "try-approve", "try-paid", "try-refused", "airwallex", "metal", "claude", "business"].map((x, i) => `screens/form/form-${i + 1}-${x}.png`));
    for (const [, f] of named) expect({ f, there: existsSync(new URL(`../docs/submission/${f}`, import.meta.url)) }).toEqual({ f, there: true });
    expect(list).not.toContain("17-visa");
    expect(read("src/cli/submission.ts")).toContain('"18-try-sign.png"');
  });
});
