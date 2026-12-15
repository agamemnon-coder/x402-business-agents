// Section D (6 Nov): the first screen is the same in two places, the README and the form's synopsis: what Purser is in
// one sentence, the three sentences, "Try it in a minute." to /try/sign, and only then the badges and the details. Home
// (home-story, 12 Nov) opens with what Purser is, one button with one reassurance line, and the first of the three
// sentences, word for word, leading into its hero. And "Why this is a company", five lines from docs/business/, on the README and on Home. One source of
// truth: src/config/brand.ts (FIRST_SCREEN, WHY_COMPANY). Breaks when a place drops, adds or reorders a word.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUSINESS_CASE_LINK, BUSINESS_DOCS, DIFFERENTIATORS, KIT11_RUN_LINE, README_WHAT, FILM_URL, FIRST_SCREEN, FIRST_SCREEN_TEXT, HERO, PROMO_LINK, PROMO_URL, TRY_IT, TRY_SIGN_URL, UNDER_THE_HOOD_URL, WHAT_IT_IS, WHY_COMPANY, WHY_COMPANY_NOTE } from "../src/config/brand.js";
import { CLOUD_EYEBROW, FINALIST_LINE, HOME_SUB, HOME_SUB_PHONE, PILOT_CTA, REASSURE, START, WATCH_BUTTON, homePage } from "../src/redesign/home.js";
import { heroStats } from "../src/redesign/heroWave.js";
import { TOUR_START_HREF } from "../src/redesign/tour.js";
import { buildPages } from "../src/relay/assets.js";
import { metalStory } from "../src/redesign/metalStory.js";
import { loadRecord } from "../src/redesign/run.js";
import { readmeFull } from "./readmeFull.js";
import { readmeDemoLine, readmeStepLines } from "../scripts/readme-demo-svg.js";
import { readmeInFull } from "../scripts/readme-in-full.js";
import { DESIGN_PARTNER_URL } from "../src/config/brand.js";
import { TRY_URL } from "../src/redesign/ui.js";
import { SITE_URL } from "../src/ui/siteUrl.js";
import { readmeSecurityBlock } from "../scripts/page-heroes/security.js";
import { centredTop, inOrder, lineOf, lineStarting, nextNonBlank, sectionOf, tableFrom } from "./support/docFacts.js";
import { HERO_ALT, heroLine } from "../scripts/readme-visuals.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
/** Text as read: tags, Markdown emphasis and link targets gone, entities decoded, white space single. */
const words = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
  .replace(/[*`]/g, "").replace(/^\s*- /gm, "").replace(/\s+/g, " ").trim();
const README = read("README.md");
const HOME = buildPages({ TRY_SIGN_ENABLED: "on" } as NodeJS.ProcessEnv).home!;
const PROOF = buildPages({ TRY_SIGN_ENABLED: "on" } as NodeJS.ProcessEnv).proof!;
const FORM = read("docs/submission/README.md");
const hero = (html: string) => /<section class="e-hero">[\s\S]*?<\/section>/.exec(html)![0];
/** Every Markdown heading's GitHub anchor in a file. */
const anchors = (md: string) => [...md.matchAll(/^#+ (.+)$/gm)].map((m) => m[1]!.toLowerCase().replace(/[^\w\- ]/g, "").replace(/ /g, "-"));
/** Names of other spend and payment companies that must never appear in these lines (the partners are not competitors). */
const OTHERS = /\b(Pleo|Ramp|Brex|Spendesk|Payhawk|Expensify|Mercury|Revolut|Wise|Stripe|Mastercard|Coinbase|Google|Visa)\b/;

// The README's banner (13 Nov, evening, owner): drawn from scripts/readme-banner.html, dark and light; Home's own
// picture (hero-*.webp) moved to the gallery. 21 Nov 2026 (Max: the logo on top): the banner went to the gallery too.
const BANNER = `<a href="https://purseragent.com/"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/banner-dark.png"><img src="docs/assets/readme/banner-light.png" alt="Purser: AI agents spend. You sign off. Passkey on the exact terms · Limits enforced in 3 layers · Books matched to the cent" width="100%"></picture></a>`;

const README_BUILT_ON = "**Built on Airwallex.** Purser calls Airwallex's API for a card per agent with the CFO's limits (Issuing), FX quotes inside the signed terms, transfers that carry the hash the CFO signed, the payee's bank check, Airwallex's own approval as a second lock, and signed webhooks (the sandbox, test money: [docs/airwallex.md](docs/airwallex.md)).";

/** 19 Nov 2026: what Purser is and why the repository has its name, in one sentence, before any proof (the words of
 * "For judges: 3 minutes" and "One engine, two jobs"). 2 Dec 2026: the facts that sentence must carry, not its words: the
 * rails, Alta's former name, both jobs of the one engine, and the repository's name with the brief it comes from. */
const README_IS_FACTS = [/^\*\*What it is:\*\* /, /\bAirwallex\b/, /Alta \(formerly Metal\)/, /\bone engine\b/, /supplier invoices/, /buy and sell data over x402/, /\bx402-business-agents\b/, /Starter Kit 11 \("x402 Business Agents"\)/, /hackathon brief/];

describe("the first screen (section D, 6 Nov)", () => {
  it("is what Purser is, the three sentences, then Try it in a minute", () => {
    expect(FIRST_SCREEN).toEqual([WHAT_IT_IS, ...DIFFERENTIATORS, TRY_IT]);
    expect(WHAT_IT_IS).toBe("For CFOs whose AI agents pay suppliers: above its limit, an agent asks; you sign the exact terms with a passkey (Face ID on iPhone).");
    expect(TRY_IT).toBe("Try it in 2 minutes."); // one duration wording since 13 Nov: "Try it in 2 minutes"
    expect(TRY_SIGN_URL).toBe("https://kit11.max-31b.workers.dev/try/sign"); // the film's QR code: the address it was filmed on
    // No absolute claim in what Purser is (the stale lines of the jury review).
    expect(WHAT_IT_IS).not.toMatch(/cannot break|can't break|every limit|holds? no keys?/i);
  });

  // 13 Dec 2026 (Max, before sending Purser to judges, Visa, pilot companies, LinkedIn and email: "the README is a mess",
  // 430 lines): a front page read in two minutes. In the centred top, in this order and nothing else: the Purser mark,
  // the title, what Purser is (README_WHAT) in bold, one row of badges, and one line of three links (Try it live, Watch
  // the demo, Start a pilot); right under it the small demo (scripts/readme-demo-svg.ts, one recorded /try walk), then
  // "Why". What the first screen held until then (the second badge row, the three steps, the contents, the Purser
  // Security block, the sponsor tracks) is docs/readme-in-full.md, checked against its records in the test below.
  // 13 Dec 2026, later (Max on that front page: "it still feels so simple and ugly ... really upgrade it"): the centred
  // top is the hero banner (the mark, the title and README_WHAT, scripts/readme-visuals.ts), one row of badges and the
  // three buttons (Try it live, Watch the demo, Start a pilot); then "Why". The small demo is under "How it works".
  it("opens the README with the hero banner, one row of badges and three buttons: Try it live, the demo and a pilot (13 Dec 2026)", () => {
    const lines = README.split("\n");
    expect(README.startsWith('<div align="center">\n')).toBe(true);
    const top = centredTop(lines);
    const hero = lineOf(lines, heroLine());
    expect(HERO_ALT).toBe(`Purser · ${HERO} ${README_WHAT}`);
    const ciRow = lineStarting(lines, "[![CI](");
    const buttons = lineStarting(lines, '<a href="https://purseragent.com/try"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/v2/btn-try-dark.svg">');
    expect([...lines[buttons]!.matchAll(/<a href="([^"]+)">/g)].map((m) => m[1])).toEqual([`${SITE_URL}${TRY_URL}`, FILM_URL, DESIGN_PARTNER_URL]);
    expect(inOrder([top.start, hero, ciRow, buttons, top.end])).toBe(true);
    const known = new Set([hero, ciRow, buttons].map((i) => lines[i]!));
    expect(lines.slice(top.start + 1, top.end).filter((l) => l.trim() && !known.has(l))).toEqual([]);
    expect(lines[nextNonBlank(lines, top.end)]).toBe("## Why");
    expect(lineOf(lines, readmeDemoLine())).toBeGreaterThan(lines.indexOf("## How it works"));
    // "Alta (formerly Metal)" at the first mention of Alta (here, the badge row's).
    expect(README.indexOf("Alta (formerly Metal)")).toBe(README.indexOf("Alta"));
    // The sentence every juror repeated opens "How it works".
    const howItWorks = lines.indexOf("## How it works");
    expect(lines.slice(howItWorks + 1, howItWorks + 4)).toEqual(["", DIFFERENTIATORS[0], ""]);
    // The sections, in this order; the three commands shown once, in their own section.
    expect(lines.filter((l) => /^## /.test(l))).toEqual(["## Why", "## What's inside", "## How it works", "## Proof", "## In the product", "## Built with", "## Security", "## For AI agents", "## Verify it yourself in 3 commands", "## Learn more", "## What is not finished"]);
    expect(README.split("npm run judge -- --check").length - 1).toBe(1);
    expect(README).toContain("\n\nNo endorsement implied.\n\n"); // under the partners table
    expect(README).not.toContain("Text names only");
    expect(README_WHAT).toBe(HOME_SUB);
    expect(TRY_IT).toBe("Try it in 2 minutes.");
    expect(FILM_URL).toBe("https://youtu.be/gEUm8RlhZac");
    // The README links the file that holds the rest.
    expect(README).toContain("[docs/readme-in-full.md](docs/readme-in-full.md)");
  });

  // What the README's first screen and sections said until 13 Dec 2026, in docs/readme-in-full.md (read with its links
  // from the root): the sponsor tracks with their records, the test-money note and the fold of what it is, the judges'
  // table, the submission line, Built on Airwallex, the films. The figures are still their records'.
  it("keeps what the README said in docs/readme-in-full.md: the sponsor tracks, what it is, the judges' table, each figure its record's", () => {
    const FULL = readmeInFull(), lines = FULL.split("\n");
    const [pictures, links] = readmeStepLines();
    expect(inOrder([lineOf(lines, `**${README_WHAT}**`), lineOf(lines, pictures), lineOf(lines, links)])).toBe(true);
    expect(lines.some((l) => l.startsWith("[![Tests: from docs/assets/test-summary.json]"))).toBe(true);
    const security = readmeSecurityBlock(FULL), securityAt = lineOf(lines, security[0]!);
    expect(lines.slice(securityAt, securityAt + security.length)).toEqual(security);
    const tracksAt = lineStarting(lines, "| Sponsor track |");
    expect(nextNonBlank(lines, securityAt + security.length - 1)).toBe(tracksAt);
    const tracks = tableFrom(lines, tracksAt);
    // The table of what ran live: three columns, the live one labelled test money, one row per track.
    expect(tracks[0]!.split("|").filter((c) => c.trim())).toHaveLength(3);
    expect(tracks[0]).toContain("(test money)");
    expect(tracks[1]).toBe("|---|---|---|");
    expect(tracks).toHaveLength(6);
    expect(tracks.slice(2).map((l) => /^\| \*\*([^*]+)\*\*/.exec(l)?.[1])).toEqual(["Airwallex", "Visa", "Alta (formerly Metal)", "T:0"]);
    const trackLinks = tracks.slice(2).map((l) => [...l.split(" | ").at(-1)!.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]!));
    expect(trackLinks).toEqual([["docs/runs/airwallex-transfer-approval-2026-11-06.json"], ["docs/runs/2026-11-14-vic-5.md"], ["docs/runs/2026-11-03-main-run.md"], ["docs/runs/2026-11-14-t0-readback.md"]]);
    for (const f of trackLinks.flat()) expect(existsSync(new URL(`../${f}`, import.meta.url))).toBe(true);
    // Each row's figures are its record's.
    const awx = JSON.parse(read("docs/runs/airwallex-transfer-approval-2026-11-06.json")) as { read_at: string; run: string; transfer: { transfer_amount: number; transfer_currency: string; transfer_method: string; created_at: string; metadata: { approval_sha256: string } } };
    expect(tracks[2]).toContain(`Main run, ${Number(awx.transfer.created_at.slice(8, 10))} Nov: an agent's ${awx.transfer.transfer_currency} ${awx.transfer.transfer_amount.toFixed(2)} ${awx.transfer.transfer_method} payment`);
    expect(tracks[2]).toContain(`(\`metadata.approval_sha256\`, read back ${Number(awx.read_at.slice(8, 10))} Nov)`);
    expect(awx.run).toBe("docs/demo/main-run.json");
    const vic = JSON.parse(read("docs/runs/2026-11-14-vic-5.json")) as { started_at: string; purchases: { step: string; request: { amount: string; currency: string }; outcome?: unknown }[] };
    const paid = vic.purchases.find((p) => p.step === "B")!;
    expect(tracks[3]).toContain(`${Number(vic.started_at.slice(8, 10))} Nov: ${paid.request.currency} ${paid.request.amount} above the CFO's limit`);
    expect(read("docs/runs/2026-11-14-vic-5.md")).toMatch(/PURSER_CREDENTIAL_ALREADY_USED[\s\S]*PURSER_CREDENTIAL_AMOUNT_MISMATCH|PURSER_CREDENTIAL_AMOUNT_MISMATCH[\s\S]*PURSER_CREDENTIAL_ALREADY_USED/);
    const m = metalStory(loadRecord().record);
    expect(tracks[4]).toContain(`Main run, 3 Nov: x402 agents buy and sell data under on-chain mandates, ${m.payments.total} Alta payments; purchase #${m.refusal!.seq}, over its mandate, refused on chain by Alta itself`);
    const t0 = JSON.parse(read("docs/runs/2026-11-14-t0-readback.json")) as { read_at: string; close_check: { agrees: boolean; expected: number; matched: number; how: string } };
    expect(t0.close_check).toMatchObject({ agrees: true, how: "accounts" });
    expect(t0.close_check.matched).toBe(t0.close_check.expected);
    expect(tracks[5]).toContain(`${Number(t0.read_at.slice(8, 10))} Nov: all ${t0.close_check.matched} of the main run's journal entries read back from T:0, every account matching Purser's books to the cent`);
    expect(tracks.join("\n").replaceAll("Alta (formerly Metal)", "")).not.toMatch(/\bMetal\b/); // "Alta (formerly Metal)", never Metal alone
    // Under the centred top, each right under the one before: the test-money alert, what Purser is, the glossary folded,
    // then "The proof".
    const alert = lines.indexOf("> [!IMPORTANT]");
    expect(alert).toBeGreaterThan(tracksAt);
    expect(lines[alert]).toBe("> [!IMPORTANT]");
    const money = nextNonBlank(lines, alert);
    expect(lines[money]).toMatch(/^> \*\*Test money only\.\*\* Live: .* Simulated: /);
    // 11 Dec 2026 (the owner: "the README is far too busy"): what it is, the words, the judges' line and what is not
    // finished in one fold under the test-money note.
    const isFold = nextNonBlank(lines, money);
    expect(lines[isFold]).toBe("<details><summary><b>What it is, the words used, for judges, and what is not finished</b></summary>");
    const is = nextNonBlank(lines, isFold);
    for (const f of README_IS_FACTS) expect({ fact: String(f), says: f.test(lines[is]!) }).toEqual({ fact: String(f), says: true });
    const fold = nextNonBlank(lines, is);
    expect(lines[fold]).toBe("<details><summary><b>Words used here</b></summary>");
    const foldEnd = lines.indexOf("</details>", fold);
    const glossary = lines.slice(fold + 1, foldEnd);
    expect(glossary.filter((l) => l).map((l) => /^- \*\*([^*]+):\*\* /.exec(l)?.[1])).toEqual(["VIC, Airi", "T:0", "/try/sign", "Purser Cloud"]);
    expect(FULL).not.toContain("> [!TIP]");
    expect(FULL).not.toContain("The strongest proof, one click each");
    // "The proof": the proof strip, the wall's line, the judges' table, the six lines of At a glance
    // (test/readme-glance.test.ts), the Kit 11 line, one engine two jobs, what stood at the submission.
    const proof = lines.indexOf("## The proof");

    expect(proof).toBeGreaterThan(foldEnd);
    const judges = lines.slice(lines.findIndex((l) => l.startsWith("| **For judges:**")));
    expect(judges[0]!.startsWith("| **For judges:** the four things every entry shows, and where every id is |")).toBe(true);
    expect(judges.slice(2, 7).map((l) => /^\| \*\*([^:]+):/.exec(l)?.[1])).toEqual(["User", "Airwallex action", "Financial context", "Controls", "Proof"]);
    expect(judges[2]).toContain("[for the CFO](docs/finance-value.md)");
    expect(judges[6]).toContain("](docs/in-depth.md#what-ran-live-one-id-per-rail)");
    const howItWorks = lines.indexOf("## How it works");
    const submission = lines.findIndex((l) => l.startsWith("**What stood at the submission:** the tag `v1.0-submission` (8 Nov)"));
    expect(submission).toBeGreaterThan(proof);
    expect(submission).toBeLessThan(howItWorks);
    expect(lines[submission]).toContain("(entered for the Founder's Choice Award, the Judges' Choice Award, the Metal Award and the Visa Award)");
    const kit = lines.findIndex((l) => l.startsWith(`**Kit 11, step by step.** ${KIT11_RUN_LINE}`));
    expect(kit).toBeGreaterThan(proof);
    expect(lines.slice(proof + 1, kit).filter((l) => l.startsWith("- **"))).toHaveLength(6);
    // The banner (13 Nov, evening, owner) and the animated flow (15 Nov, Max), one line, now in the gallery.
    for (const md of [README, FULL]) expect(md).not.toContain("banner-light.png");
    expect(readmeFull()).toContain(`${BANNER}<br><picture>`);
    for (const f of ["docs/assets/readme/banner-dark.png", "docs/assets/readme/banner-light.png", "docs/assets/readme/hero-dark.webp", "docs/assets/readme/hero-light.webp"]) expect(existsSync(new URL(`../${f}`, import.meta.url))).toBe(true);
    // "Built on Airwallex" (14 Nov, factual, no partnership implied) follows the partners' table in "Built with", word for word.
    const built = lines.indexOf("## Built with");
    expect(lines.indexOf(README_BUILT_ON)).toBeGreaterThan(built);
    expect(lines.indexOf(README_BUILT_ON)).toBeLessThan(lines.indexOf("## Verify it yourself in 3 commands"));
    expect(read("docs/submission/long-description.md").split("\n").slice(0, 3)).toEqual(["# Purser: the long description", "", README_BUILT_ON.replace("(docs/airwallex.md)", "(../airwallex.md)")]);
    expect(README_BUILT_ON).not.toMatch(/partner|endors|certif|official|approved/i);
    // The sentence every juror repeated opens "How it works".
    expect(lines.slice(howItWorks + 1, howItWorks + 4)).toEqual(["", DIFFERENTIATORS[0], ""]);
    // Seven sections, in this order.
    const order = ["## The proof", "## How it works", "**Above your limit: not signed, never paid.**", "## Built with", "## Verify it yourself in 3 commands", "## Try it in 2 minutes", "## The business hypothesis", "## More"].map((h) => lines.indexOf(h));
    expect(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1]!))).toBe(true);
    // The rails that ran live, said once under the three proofs; the three commands shown once, in their own section.
    expect(lines.some((l) => l.startsWith("**Run live on test money** (Alta testnet, Airwallex sandbox, Visa via Airwallex Airi (sandbox), Claude): the main run of 3 November"))).toBe(true);
    expect(FULL.split("npm run judge -- --check").length - 1).toBe(1);
    // 20 Nov (owner): the demo is the video; the film and the trailer only as one quiet line, in "More".
    // 29 Nov (owner): the Purser Cloud 1.5 film replaces the trailer.
    // 2 Dec 2026: what that line guarantees, not its words: in "More", one line links exactly the two films (the 1.5 film,
    // then under the hood; the trailer no more), each with its length, and says test money only.
    const videos = sectionOf(FULL, "## More").split("\n").filter((l) => l.includes(PROMO_URL));
    expect(videos).toHaveLength(1);
    expect([...videos[0]!.matchAll(/\]\((https:\/\/youtu\.be\/[^)]+)\)/g)].map((m) => m[1])).toEqual([PROMO_URL, UNDER_THE_HOOD_URL]);
    expect(videos[0]).toContain(`${/\(\d+:\d\d\)/.exec(PROMO_LINK)![0]}](${PROMO_URL})`); // its length as src/config/brand.ts gives it
    expect(videos[0]).toContain(`(3:29)](${UNDER_THE_HOOD_URL})`);
    expect(videos[0]).toMatch(/\btest money only\b/);
    expect(FULL.split("youtu.be/PNLuqhRzVfE").length - 1).toBe(1);
    expect(FULL).toContain("**[The demo (3:15)](https://youtu.be/gEUm8RlhZac)**");
    for (const md of [README, FULL]) expect(md).not.toMatch(/5-minute walkthrough/);
    // 14 Nov (owner): the partners' logo row, the official files each on its own white tile, unaltered; in "Who does
    // what", moved to docs/who-does-what.md on 15 Nov (test/readmeFull.ts).
    expect(readmeFull()).toContain('<img src="docs/assets/logos/built-with.png" alt="Built with Airwallex, Alta and Claude" height="40"> official files, unmodified, each on its own white tile; Visa and Cloudflare named in text. No endorsement implied');
    expect(FULL).not.toContain("Text names only"); // gone since the logos came back (14 Nov)
  });

  it("opens Home under its heading with the idea, three figures, Try as the one primary button, Watch and Pilot, one sandbox line", () => {
    const t = words(hero(HOME));
    expect([START, WATCH_BUTTON, PILOT_CTA]).toEqual(["Try it", "Watch the demo", "Start a pilot"]);
    // The owner's concept (21 Nov): three figures from the records under the idea, then Try (primary), Watch the demo and
    // Start a pilot; the judge tour's button is under its map (test/home-story.test.ts).
    // 30 Nov (the owner): the phone's one line under the idea (shown on phones only) and the finalist line under the buttons.
    // 2 Dec (site audit): one sentence on every screen (the phone's), then the stats, the buttons, the finalist line and
    // the link to what is not finished.
    expect(t.startsWith(`${CLOUD_EYEBROW} ${HERO} ${HOME_SUB_PHONE} ${heroStats().map((s) => `${s.value} ${s.words}`).join(" ")} ${START} ${WATCH_BUTTON} ${PILOT_CTA} ${FINALIST_LINE} · What is not finished`)).toBe(true);
    // Max, 21 Nov: no line under the buttons; the Workflow card beside them says sandbox and test money. The Purser
    // Cloud 1.5 film (29 Nov) is linked from /proof and the README, not under these buttons.
    expect(hero(HOME)).not.toContain(REASSURE.sign);
    expect(heroStats()).toHaveLength(3);
    expect(hero(HOME).match(/class="btn[^"]*"/g)).toEqual(['class="btn primary big start"', 'class="btn big ghost film"', 'class="btn big ghost pilot"']);
    // 13 Dec 2026 (the owner: "remove the old stuff"): the judge tour's map left Home; one quiet link still starts it.
    expect(HOME).toContain(`<a href="${TOUR_START_HREF}" data-tour-start>`);
    // Every Try call to action opens the hands-on demo (TRY_URL), with /try/sign in the bundle or not.
    expect(hero(HOME)).toContain('<a class="btn primary big start" href="/try">');
    expect(HOME).not.toContain("Watch the agents");
    // The three sentences stay in the README, the form and the deck; Home tells the first with its product card.
    for (const d of DIFFERENTIATORS.slice(1)) expect(words(HOME)).not.toContain(d);
    // Without /try/sign in the bundle the button leads to /try, never to a dead link, and the line under it says what /try is.
    expect(homePage()).not.toContain('href="try/sign"');
    expect(hero(homePage())).toContain('<a class="btn primary big start" href="/try">');
    expect(words(hero(homePage()))).toContain(`${START} ${WATCH_BUTTON} ${PILOT_CTA} ${FINALIST_LINE} · What is not finished`); // the finalist line since 30 Nov (the owner); the Workflow card left the hero 11 Dec 2026
    // No link to Pricing or /judge, both gone (13 Nov, evening).
    expect(homePage()).not.toMatch(/href="\/?(tour|pricing)"/);
    expect(homePage()).not.toMatch(/href="\/?judge"/);
    expect(homePage()).not.toContain('>Judge</a>');
  });

  it("is the form's synopsis, word for word, within 500 characters", () => {
    const synopsis = FORM.split("<!-- synopsis -->")[1]!.split("<!-- /synopsis -->")[0]!.trim();
    expect(synopsis).toBe(FIRST_SCREEN_TEXT);
    expect(synopsis.length).toBeLessThanOrEqual(500);
  });
});

describe("why this is a company (section D, 6 Nov)", () => {
  // 13 Dec 2026: the section is in docs/readme-in-full.md (read with its links from the root), which the README links.
  const FULL = readmeInFull();
  const section = FULL.slice(FULL.indexOf("## The business hypothesis"), FULL.indexOf("\n## ", FULL.indexOf("## The business hypothesis") + 5));
  // On /proof since Max's round of 7 Nov (Home shows the way through), behind its own closed line.
  const band = /<section class="band" aria-labelledby="h-company">[\s\S]*?<\/section>/.exec(PROOF)?.[0] ?? "";

  it("has five lines: the problem, who buys, the pilot pricing, why now, why Purser", () => {
    // The price is the pilot pricing since 12 Nov (one model, src/config/pricing.ts), labelled as that and as a hypothesis.
    expect(WHY_COMPANY.map((l) => l.label)).toEqual(["The problem", "Who buys", "Pilot pricing", "Why now", "Why Purser"]);
    expect(WHY_COMPANY[2]!.text).toBe("Starter €49 a month (100 invoices, then €0.25 each); Business from €249 a month; a small fee per payout. A hypothesis.");
  });

  it("is on the README and on /proof, word for word; the README links each line to its page, /proof once to the case (Max, 7 Nov)", () => {
    expect(section).not.toBe("");
    expect(band).not.toBe("");
    for (const l of WHY_COMPANY) {
      const [file, anchor] = l.page.split("#") as [string, string];
      expect(section).toContain(`- **${l.label}:** ${l.text} ([${file}](docs/business/${l.page}))`);
      expect(words(band)).toContain(`${l.label}: ${l.text}`);
      expect({ page: l.page, found: anchors(read(`docs/business/${file}`)).includes(anchor) }).toEqual({ page: l.page, found: true });
    }
    // On /proof: the content first, one link "Read the business case ↗", the disclaimer as one small line at the bottom.
    expect(band.match(/<a /g)).toHaveLength(1);
    expect(band).toContain(`<p class="clink"><a href="${BUSINESS_DOCS}" target="_blank" rel="noopener">${BUSINESS_CASE_LINK}</a></p>`);
    expect(BUSINESS_CASE_LINK).toBe("Read the business case ↗");
    expect(band.indexOf('class="company"')).toBeLessThan(band.indexOf('class="cnote"'));
    expect(band.indexOf('class="clink"')).toBeLessThan(band.indexOf('class="cnote"'));
  });

  it("says each line as docs/business/ does: the price from model.md, the cited source from problem.md", () => {
    const model = read("docs/business/model.md").replace(/\s+/g, " "), problem = read("docs/business/problem.md").replace(/\s+/g, " ");
    expect(model).toContain("**Pilot pricing: Starter €49 a month (100 invoices, then €0.25 each); Business from €249 a month; a small fee per payout.**");
    // Why now: Airwallex's own post, quoted as problem.md quotes it, with its title, date and source number.
    expect(problem).toContain("through underlying infrastructure rather than prompts");
    expect(problem).toContain('[S1] Airwallex, Dan Kim, "Agentic banking starts with governance", published 5 October 2026');
    expect(WHY_COMPANY[3]!.text).toContain('"through underlying infrastructure rather than prompts" ("Agentic banking starts with governance", source S1)');
    expect(problem).toContain("a place the agent can talk its way past (a prompt) or in a place nobody looks until after the money has gone");
    expect(model).toContain("one CFO policy for card and chain, approvals signed over the exact terms, a hash-chained audit log");
  });

  it("says \"not validated\" once on each surface, and names no other company", () => {
    expect(WHY_COMPANY_NOTE.startsWith("Not validated with customers yet")).toBe(true);
    for (const [name, t] of [["README", words(section)], ["proof", words(band)]] as const) {
      expect({ name, n: t.match(/not validated/gi)?.length ?? 0 }).toEqual({ name, n: 1 });
      expect({ name, other: OTHERS.exec(t)?.[0] ?? null }).toEqual({ name, other: null });
    }
  });
});
