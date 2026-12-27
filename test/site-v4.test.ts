// The public site after Max's mega-prompt v4 (C1-C8, D2, D3): the tabs (Home, Try, Proof; Watch once the film is set) and,
// since 12 Nov, "More" (security and the partner pages in a script-free dropdown); short partner pages with the details folded;
// a text budget per page; no forbidden words on any public page; one Face ID number from one source; the split between
// Claude's decisions and code's routine payments, both counted from the record; the Claude call badge from each trace;
// every internal link answers (old addresses redirect, anything else gets the clean 404).
import { openingScripts } from "../src/redesign/partnerOpening.js";
import { isTryEngineRequest } from "../worker/src/tryEngine.js";
import { LIVE_CARDS_JS } from "../src/redesign/cardCent.js";
import { cardSceneData, VISA_CARD_SCENE_JS } from "../src/redesign/visaCardScene.js";
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { notFoundResponse, pageResponse, type Pages } from "../worker/src/core.js";
import { agentRun, callBadge, faceIdDecisions, highlights, loadRecord, payments, split, tapRun } from "../src/redesign/run.js";
import { OPEN_TARGET_JS } from "../src/redesign/ui.js";
import { LOGIN_LABEL, MENU_LABEL, MORE_LINKS, moreLinks, DEMO_LABEL, tabLinks } from "../src/ui/more.js";
import { tourJs } from "../src/redesign/tour.js";
import { hostileClaimText } from "../src/redesign/partners.js";
import { claudeEvidence } from "../src/redesign/claudeEvidence.js";
import { hostileTileLabel } from "../src/redesign/claudePage.js";
import { AWX_PAGE_LABEL } from "../src/redesign/airwallexProducts.js";
import { METAL_INSPECT_JS } from "../src/redesign/metalMandates.js";
import { ICC_RUN_EXTRA_WORDS, iccRecordIn } from "../src/redesign/iccBlock.js";
import { scriptBlocks } from "./support/scriptBlocks.js";
import { SECOND_APPROVER, SPLIT_LINE, VISA_CLAIM, VISA_TAP_STATUS, WORLD_SETUP } from "../src/config/brand.js";
import { ttDefaultJs } from "../src/ui/trustedTypes.js";

const pages = buildPages();
const run = agentRun();
const { record } = loadRecord();
/** The public pages a juror reaches: the four tabs, the pages under "More" (security, the four partner pages) and the 404. */
const PUBLIC: Record<string, string> = { home: pages.home!, watch: pages.watch!, try: pages.try, proof: pages.proof!, security: pages.security!, metal: pages.metal, airwallex: pages.airwallex!, visa: pages.visa, claude: pages.claude!, notFound: pages.notFound! };
// /docs and /status (12 Nov), the other two product pages under "More".
Object.assign(PUBLIC, { docs: pages.docs!, status: pages.status! });
// /privacy (20 Nov; outside audit, finding 3.4), a product page under "More" too.
Object.assign(PUBLIC, { privacy: pages.privacy! });
// /business, "For companies" (21 Nov), first under "More", and /one-pager, its printable sheet (linked from it, not listed).
Object.assign(PUBLIC, { business: pages.business!, onePager: pages.onePager! });

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
/** The words a person reads without opening anything: <main> only, no script, style, drawing, or folded details (their summary stays). */
export function visibleWords(html: string): number {
  let main = /<main[\s\S]*<\/main>/.exec(html)?.[0] ?? html;
  // Drawings nest (an icon inside the stage): remove the innermost first, until none is left.
  for (let prev = ""; prev !== main;) { prev = main; main = main.replace(/<svg\b[^>]*>(?:(?!<svg\b)[\s\S])*?<\/svg>/g, " "); }
  // 30 Nov: words only a screen reader hears (span.vh, visually hidden: which record a link opens) are not in sight.
  main = main.replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, " ").replace(/<style\b[\s\S]*?<\/style\b[^>]*>/gi, " ").replace(/<span class="vh">[^<]*<\/span>/g, " ");
  // A fold shows only its summary. Folds nest (14 Nov, /visa's "What Visa asks for" holds the flow's own fold): the
  // innermost first, until none is left, so an outer fold's closing tag is never taken for an inner one's.
  for (let prev = ""; prev !== main;) { prev = main; main = main.replace(/<details\b[^>]*>\s*<summary[^>]*>((?:(?!<details\b)[\s\S])*?)<\/summary>(?:(?!<details\b)[\s\S])*?<\/details>/g, " $1 "); }
  const text = main.replace(/<[^>]+>/g, " ");
  return decode(text).split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}
/** Every text on a page, data blocks included (anything a script could show). */
const allText = (html: string) => decode(html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " "));

describe("the site after v4", () => {
  it("keeps every page within its text budget (Home 250, as one story since 12 Nov; partner pages at most 150, /metal 275 with its table of the four mandates, /claude 195 with its measured block, /airwallex 365 with its read-back, awx-1, the Airi run and the second Airi run's heading, /visa 625 with the VIC heading and drawing on top, what ran, the two Airi runs, their folded lines and the TAP section last)", () => {
    // Proof: 480 since 4 Nov, for the TAP run's decline on its own line below the stop figure (Max).
    // Home: 600 since 6 Nov, for the three sentences under the heading, the Kit 11 line and the one caveat line (jury review, #1, #7).
    // Proof 520 and Airwallex 190 since 6 Nov, for Airwallex read back (section B): the hash the CFO signed beside the one
    // Airwallex returns with the payment, and one line for the cards against the CFO policy (each card's side by side
    // folded on /airwallex, Max's decision on #53).
    // Home: 760 since section D (6 Nov), for what Purser is in one sentence, "Try it in 30 seconds." on its own line and
    // "Why this is a company" (five lines from docs/business/, under one note that says it is not validated).
    // Home: 880 since section D's proof sentences (6 Nov): one sentence per partner, each with its numbers, in place of
    // the three short partner cards.
    // Proof: 560 since Max's last round (item 2), for each partner card opening with its strongest claims (the TAP lines gone).
    // Home: 890 since Max's last round (item 5.2), for the price with Claude decisions included.
    // Home: 130 since Max's round of 7 Nov ("a picture says more than a thousand words"): the heading, what Purser is,
    // the three steps, one button; the numbers, the partners and the business moved to /proof, behind closed lines.
    // Watch: 125 since then, for the next step under the replay ("Now try it yourself") and the film's link.
    // Airwallex: 210 since 7 Nov, for awx-1 (the separate Airwallex-only run): its date, name and "sandbox, test money"
    // label, its checks passed, and the summary of its fold (every step and id folded).
    // Airwallex: 235 since 7 Nov, for the Airi run in the same form (date, name, "sandbox, test card, test money", its
    // checks passed, the summary of its fold): 23 words.
    // Airwallex 345 and Visa 275 since 7 Nov (owner's copy, Visa Intelligent Commerce via Airwallex's Airi): the Airi
    // block in sight on both, with its heading, label, one summary sentence, the three purchases with their outcome
    // badges and the 5 of 5 checks (ids still folded): 342 and 272 words as built, a few words of margin. Proof stays
    // at 560 with the same block in sight under the partners (516 as built).
    // Home: 190 since the jury review of 7 Nov (#2), for the three sentences back under the subtitle (188 words).
    // Alta: 175 since then (#3), for what the explorer shows beside the refusal's link (172 words).
    // Visa: 375 since the VIC flow (7 Nov, src/redesign/vicFlow.ts): seven steps under the Airi block, each with whose
    // step it is, its title, one short line and purchase B's id or value, and C's branch off step 2 (100 words; 372 as built).
    // Home: 195 since Visa's word on the VIC run (7 Nov): the award pill reads "entered for the Metal Award and the Visa
    // Award", four words more (192 as built).
    // Alta: 200 since the review of 9 Nov, for who signs the replace on chain on its card and the fold that links all 86
    // transactions one by one (199 as built).
    // Home: 250 since the competitive review of 10 Nov (249 as built): one button to /try/sign, the other ways in as text
    // links, the hero demo in place of the three sentences, Airwallex's own decline with the main run's counts and one
    // id, the awards line under the first screen and one line on what comes next (README and form keep the sentences).
    // Home: still 250 since it became one story (home-story, 12 Nov; 240 as built, 243 with /try/sign): the heading, one
    // sentence, one button and its line, the first of the three sentences, the hero's four steps with one short line
    // each, one provenance line, three proof rows, the last button. test/home-story.test.ts holds both builds to it.
    // Proof: 715 since then, for "What Purser guarantees" under the run's figures: seven promises, each with who enforces
    // it and its evidence in sight, how, the code and the test folded (705 as built).
    // Visa: 495 since then (Max, 10 Nov: we compete for the Visa Award, keep it visible): one plain sentence on top naming
    // the entry and the run (490 as built).
    // 12 Nov (jury panel): Home 250 → 254 for "Visa (VIC via Airi)" in "Built on" (4 words, 254 as built); /airwallex
    // 370 → 374 because the Airi run's summary now says "A scripted run, no Claude call" and "with no Purser approval"
    // (374 as built). /visa stays at 625 (617 as built): the TAP material went into one closed fold, which pays for the
    // five facts, purchase B's table and the basis line. The review of 12 Nov: 621 as built (step 1 of the drawing
    // says the run was scripted, purchase B's middle cell says "from the signed terms", the summary card keeps only the
    // series and the ids).
    // Alta: 250 only while a run record of the invoice token exists (12 Nov; docs/runs/<date>-tokenize.json), for its one
    // block: the title, one sentence from the record, the verify badge and the summary of its fold (50 words with its
    // hidden section heading; the transactions folded). Without a record the page is unchanged and its budget stays 200 (test/tokenize-record.test.ts
    // holds both states).
    // Pricing 150 and Security 220 since 12 Nov (the pages under "More"): three price cards and one "Not yet" line; seven
    // short cards, each one sentence with its proof link, the detail folded.
    // Watch: 260 since the film page (12 Nov): the poster, 13 chapters with their times and the key of what is real
    // and what is simulated; the transcript is folded (the replay that was here moved to /replay).
    // Home: 300 since the enterprise pass (owner, 12 Nov): four features and the stat row (288 as built).
    const budget: Record<string, number> = { home: 650 /* +60, 12 Dec 2026 (the owner: agent to agent, an extra block under the core message): its heading, four tiles, its fine line and two links (643 as built) */ /* 21 Nov (merge): the review's idea wording and band label on the design's 580 */ /* -130, 21 Nov (Max: "How to start ... just remove it"; the two demos one Workflow card): 564 as built */ /* +35, 21 Nov (Max: "way more details"): the Workflow steps' details from the recorded /try run and its refusal (702 as built) */ /* +45, 21 Nov (the owner's concept, "dark violet premium enterprise fintech"): three figures from the evidence wall under the idea, the Workflow card (its label and four steps), the hero's Watch the demo and Start a pilot (as test/home-story.test.ts A11) */ /* +10, 21 Nov (Max: "a clearly visible route from Home to /business"): the button "For companies: pilot and plans" under the three steps to a pilot (625 as built) */ /* -260, 21 Nov (Max: "We have enormously many headings on the homepage. Make it clean, tighter and prettier"; "Should we show all these pages at all? I want it simple and tight"; then the owner: "Works where your AI already works"): the hero with its product card, the integrations band, the AI flow, four agents, one proof row, the judge tour and three steps to start (612 as built) */ /* +215, 20 Nov (the owner: "what really completes this Home for agentic banking, fintech and enterprise"): "Built for agentic banking" (the three agents with their own cards, limits and Alta caps, six controls each with its proof link, in place of the four features) and "For your security review" (five links that exist, every connection with its label) (876 as built) */ /* +247, 20 Nov (the owner: "Home must lead with Purser Cloud"): Purser Cloud over the heading, the explainer of the money flow, how to start in three cards with the pilot, and the 60-second proof with the three sponsor tracks, each with its record; the Visa line and the hero's Verify button folded into them; the link to Ask Purser (665 as built) */ /* +20, jury 17 Nov: the x402 line under the hero (17 words), #24's caveat on the core run's line, "a passkey (Face ID on iPhone)" in the idea; three other lines shortened (417 as built) */ /* +3, 15 Nov: Home's refusals label (#390) */ /* +17, 15 Nov (Max): /try/negotiate's card under the features, its headline and button (392 as built); +18, 14 Nov (Max, Airwallex at the centre): the live Airwallex FX quote line (378 as built); +5, partner scan 14 Nov: Visa named in full in "Works with" (360 as built); 300 since the enterprise pass (12 Nov); +45, review 13 Nov: the main run's line and which agents the flow shows (341 as built); +10, Visa judge 14 Nov: one line on the Visa outcome (354 as built) */, watch: 260, try: 300 /* +120, 12 Dec 2026 (the owner: agent to agent under "Or change the world", Home's words in /try's styles: its heading, four tiles, its fine line and two links; 288 as built) */, proof: 4400 /* 21 Nov, later (Max: "divide it nicely per category and then the numbers in a nice visual and architecture"): the eight stage panels are all in the page (one in sight at a time, the counter reads all eight), the architecture with its evidence chips and eight category sections with their figures (4,379 as built) */ /* +60, 21 Nov: the evidence flow in place of the architecture drawing (1,644 as built) */ /* +255, 20 Nov (the owner: "organize /proof, visuals and an animated architecture"): every tile with its tag and date, five question sections, chart captions (1,572 as built) */ /* 15 Nov (Max: "add the CI"): +115 for "Checked on every change", one line per CI job (111 words); +10, 14 Nov: the trailer link beside the walkthrough (1,223 as built); +20, Visa judge 14 Nov: the live vic-5 run in the list and one line on the Visa outcome (1,214 as built); +5 for the honesty notes of the panel review, 10 Nov; +480, the owner 13 Nov ("the proof is what we need"): every live run in sight, by partner (1,186 as built) */, security: 1960 /* +50, 13 Dec 2026 (the owner on the live page: "make it much cleaner and better"): the seven money-path layers, each one line with its function and tests, and the hybrid's heading, in place of the rendered globe, architecture and cards (1,949 as built) */ /* 11 Dec 2026, later (the owner: the Sentinel layers on the site): +110 for the 15 layers, each a name, a bar and its score (src/redesign/securitySentinel.ts) */ /* 11 Dec 2026 (Max: "show the new things on the website"): +150 for the six cards of what is new; 4 Dec 2026, later (owner, Max: "Purser Security its own place on the site"): the trust globe as the hero picture, the seven layers' heading and line, the six cards' captions and "Download the six layers (PDF)", about 50 words; 1,640 as built */ /* 1600 since 4 Dec 2026 (owner: "put the security page on our site, where the Purser logo turns into a shield, animated, with visuals"): +400: the hero's four layers beside the animated mark, four layers of defence (each in its doc's words, one figure from its record, its evidence), what is still classical (the why in sight, what holds meanwhile folded) and how to report a vulnerability (1,588 as built) */ /* 1200 since 21 Nov (Max: "security page is still not upgraded"): /proof's design language with far less text in sight: the hero with four figures, the trust boundaries with each control a chip, six categories with their figures as tiles and their depth folded, the limits last (1,167 as built) */ /* 1640, +935, 19 Nov (the owner: an enterprise-grade /security): "How a payment is guarded", five layers and four trust boundaries with the controls at each, and "What we did, with evidence", fourteen items each with its figure, its words from the wall or its record, where it ran and its record's link (1,591 as built) */ /* 705 since 15 Nov (Max: "add the CI"): +115 for "Checked on every change", one line per CI job (111 words), 694 as built; +5, 14 Nov: "Alta (formerly Metal)" at the first mention (587 as built); 585 before. 555 on main (the second key's card) +30, final jury 13 Nov (572 as built after the merge): the line under the heading names the three attack tests with their totals; +25, 13 Nov evening (Max: MFA as an option): the optional second key's card, its line in sight and its fold's summary; +250, 13 Nov (the owner: "visualise and animate all the security, use diagrams and graphs"): the layers a payment must pass, each with its count, the hostile-model eval as a bar with its legend, and the attacks by target and layer as a grid of figures (525 as built; every figure is a word); 220 until 12 Nov 15:55: nine controls, each with its proof (the owner); +5, 12 Nov merge: the hostile-model eval and the zero-trust report linked; +15, jury check 12 Nov: "Face ID signs on chain" and "How the 2 were detected" linked */, metal: 385 /* +55, 22 Dec 2026: the opening, one plain sentence over its scene (366 as built) */ /* 21 Nov, the owner (Max): "We must show the strongest points. Our Kit 11 point is: a supplier raises its price, and you see it refused on chain. That has to go at the top, not so much text. It's all a lot of text." The price-rise scene, three short tiles and the architecture in sight, the rest folded, the invoice token too (293 as built; 680 and 730 before) */ /* +10, 19 Nov (the owner: "lead with the strongest live-proven result"): the opening facts read from the newest records, the 19 Nov series (21 paid inside the mandate, all 3 attempts outside it refused on chain, a tx each) and the 19 Nov anchor with its MATCH (727 as built) */ /* +80, 19 Nov (the owner: "the evidence where judges look"): the "Live on Alta" strip, six of the wall's tiles (the 19 Nov series among them) and its line (711 as built) */ /* +17, 15 Nov: the /alta cap line (#390) */ /* +110, Metal Award 15 Nov: /alta opens with three facts (refused on chain, two passkey owners, the anchor), each with its tx and record, and the main run's count */ /* +7, judge scan 14 Nov: which mandate each figure is, "at #24, the first bind" and "the terms as the main run ended (3 Nov)" (513 as built); +6, partner scan 14 Nov: "Purser's entry for the Metal Award." under the heading (501 as built); +5, 14 Nov: "Alta (formerly Metal)" at the first mention (496 as built); +15, the final review 13 Nov: the separate Face ID on chain run said as it was, the recorded snapshot labelled; +95 (owner's redesign, 13 Nov: one picture of a paid and a refused payment, three charts with their direct labels, four mandate cards and the replace in three steps; the table of the four mandates moved into a fold); +75, jury panel 12 Nov: the four mandates in one table (seven columns, each figure a word); +50, 12 Nov wire-in: "Face ID signs on chain", six steps from docs/runs/2026-11-12-faceid-onchain.json (49 words as built); +5, jury check 12 Nov: "Since 12 Nov it does", linking it from the replace card */, airwallex: 760 /* +20, 22 Dec 2026: the same opening (751 as built) */ /* +40, 13 Dec 2026 (the owner: the partner pages at the level of the new Home): the payout path drawn, its heading, line and the files that hold each step (722 as built) */ /* +45, 19 Nov (the owner: "lead with the strongest live-proven result"): the five strongest of the wall's Airwallex figures as chips under the heading, each linked to its record, and their one line (693 as built) */ /* +100, 19 Nov (the owner: "the evidence where judges look"): the "Live on Airwallex" strip, six of the wall's tiles, its line and the one endpoint not live with why (650 as built) */ /* +5, jury 17 Nov: the main run's ids named as such ("main run P-0005, 3 Nov"), as other runs reuse P-000x (553 as built) */ /* +70, 15 Nov (one cent over the limit): the card test's block in sight, its line computed from docs/runs/airwallex-card-cent-<date>.json, the two answers with their ids and times, and who signed (545 as built); +40, 13 Nov (owner: "graphs and visuals"): the path of seven stops, the charts' legends and the two meters in words, the cards' figures and ids folded (474 as built); +10, 13 Nov: the fold "Approved with the owner's own Face ID (13 Nov)", its summary in sight (8 words; 437 as built); +5, panel review 10 Nov; +4, jury panel 12 Nov; +41, jury check 12 Nov: three tiles behind flags (payee check, batch transfer, ledger reconciliation) and their line, 411 as built; +15, review at 390 px 12 Nov (f5c3a817): seven products plus three tested live, 'Built, not yet switched on', 429 as built */, visa: 360 /* +40, 22 Dec 2026: the same opening (357 as built) */ /* +30, 13 Dec 2026 (the owner: the partner pages at the level of the new Home): the card runs on record as a timeline, each day, its name and its record (318 as built) */ /* 21 Nov, the owner (Max): "Same thing. It must be clear it is about cards, not all those walls of text. So again: visuals, animations, architecture. Show it." The card scene, its two refusals as chips, the card flow and the entry line in sight, the rest folded; TAP keeps its heading and status in sight (257 as built; 605 before) */ /* +84, 19 Nov (the owner: "the evidence where judges look"): the Visa strip (two of the wall's tiles and its line) and, inside the TAP section, the 19 Nov interop re-run (600 as built) */ /* +3, jury 17 Nov: each P-0002 names its run, vic-1 or vic-5 (519 as built) */ + (iccRecordIn() ? ICC_RUN_EXTRA_WORDS : 0) /* +63, judge panel 15 Nov: the vic-5 run's limits in one line and its three facts, each with its id, first (518 as built); 430 since the partner scan, 14 Nov evening: the first screen is the VIC story in four steps, its three refusals and the live check; what Visa asks, how Purser meets it, the flow and the runs folded under one summary (419 as built, 455 with the headless-browser line in sight; this counter now folds nested folds correctly). Before: 1205; +10, partner scan 14 Nov: the full title "…via Airwallex Airi (sandbox)" and one credential label, "Airi credential (test card)" (1,205 as built); +115, partner review 14 Nov: the card-rail scene, "Agent pays with an Airi credential", Purser's three checks with the recorded ids and codes (1,191 as built); +30, jury round 3, 14 Nov: what the sources say of production next to the headless line, and "None in this run." on an empty lane (1,061 as built); +340, Visa judge 14 Nov: the page as one story (what Visa Intelligent Commerce asks for, how Purser meets each, the reuse finding, the three runs, TAP shown openly, what is not proven yet; 1,048 as built), the outcome strip and the hash moved into the details fold; + ICC_RUN_EXTRA_WORDS only while an ICC run record exists (12 Nov; test/icc-block.test.ts holds the block to it); +5, panel review 10 Nov; +105 for the overview on top, its flow and three run cards (Max, 10 Nov: more Visa); +5 on 12 Nov for two folded lines under the Airi runs, "As reported by the Airwallex sandbox" and "The CFO's policy next to Visa's VIC rules" (14 words; 9 of them paid for by the TAP section's line that went; 614 as built); +10 on 12 Nov for a third folded line, "Card data: not a network-tokenised checkout, no PCI attestation" (9 words: what this checkout is not, readable without opening the fold; 623 as built) */, claude: 520 /* +270, 13 Dec 2026 (the owner: the partner pages at the level of the new Home): where Claude works (six seats with their models), can and cannot, the guardrails drawn, the MCP server and the negotiation (508 as built) */ /* +20, 22 Nov (the owner: "14 → 0"): the held-out tile says the blind run, the rerun after its fixes and why that rerun is not the test, with both records (245 as built) */ /* 21 Nov, the owner (Max): "Upgrade the Claude page. Make sure Claude has really good, clear, correct visuals. I want it simple and tight." The split, the three agents with their models and the newest held-out eval in sight; the five proof tiles and the model chart folded (205 as built; 325 before) */ /* +5, 14 Nov: "Alta (formerly Metal)" at the first mention (321 as built); +40, jury review 13 Nov: each Haiku-as-Support figure names its eval and day, and one line says how the split relates to Alta's 86 payments and x402's 41 (319 as built); +20, final jury 13 Nov: on phones the split is plain figures in HTML (the 106 total and three bars, about 20 words), hidden from 861 px, where the drawing (not counted) shows; +10, judge panel 13 Nov: the hostile tile says the 10 calls that stood, the Haiku tile what its 0 of 10 counts; +10, 13 Nov: the Haiku-as-Support tile says why it matters (code refused every stray call, so Support runs on Sonnet);  +45, jury panel 12 Nov: measured, not asserted (four figures, each with its record, and the injection screen); +30, 12 Nov merge: the hostile-model eval's line with its record link (29 words), kept beside the measured block; +15, 12 Nov merge: the measured block's line on the zero-trust report, shown once docs/zero-trust/report.json is in the tree */, notFound: 40 };
    // Docs 200 since 12 Nov: four cards, the agent API's tools by name with one short line each, every description folded.
    // Status 90 since 12 Nov: the status lines (empty until /health is read) and the five latest live runs.
    // Status 115 since 19 Nov: the hourly checks' card, its heading, the as-built line with no number and its link (91 as built).
    Object.assign(budget, { docs: 460 /* +180, 13 Dec 2026 (the owner: "upgrade the docs"): the hero, the quick start and the seven building blocks (451 as built) */ /* +10, review 12 Nov: the KIT note; +35, 13 Nov: the "Connect your AI" card; +35, jury 13 Nov: Purser Cloud as a guest in that card, its link and its folded steps' header (274 as built) */, status: 260 /* +125, 13 Dec 2026 (the owner: an enterprise status page): eight components, each with what checks it and its state (251 as built) */ /* 2 Dec: +20, the lead says what is live and what is a dated record (site audit) */ });
    // Privacy 340 since 21 Nov (Max: "It must be better and prettier. Make clear, with GDPR etc., that we are EU compliant"):
    // where the data lives, the rights with their routes, the retention lanes and the services with their locations as
    // the inventory states them, and the company line (335 as built). 120 since 20 Nov (outside audit, finding 3.4): four short cards.
    // 30 Nov (the owner): +20 for "What this site collects" (the pilot request; test/privacy-page.test.ts, 357 as built).
    // 30 Nov, review: +30 for the controller said truthfully (no company registered yet) and the Ask Purser line (386 as built).
    // 30 Nov, compliance review: +60 for "When Purser decides" (the Art. 13 notice, mostly folded), the leaving line and the accessibility statement (448 as built).
    Object.assign(budget, { privacy: 570 /* +5, 22 Dec 2026 (finding 10): where a new company's engine is; +25, 22 Dec 2026 (findings 2 and 10): where the trial's data is, Claude apart from the alerts, the trial's fold (561 as built); +90, 13 Dec 2026 (the owner: "upgrade the privacy page"): the hero, six principles and the table of what is kept (532 as built) */ });
    // 21 Nov (Max: "commercially strong"): /business carries the problem, who it is for, the calculator (its labels and
    // the example result), the 30-day pilot (Max's decision: its card, the four onboarding steps,
    // eligibility, scope and terms), the plans unchanged, and six questions as folded summaries (820 as built); 850 since
    // Max's six decisions the same day: the written agreement, the four eligibility conditions, the first target group
    // as a starting point with "Other companies can still register interest", the calculator's result a scenario (839 as built);
    // /one-pager is the same story on one A4 page (603 as built). 900 since the review of 21 Nov: four more folded
    // questions (can an agent bypass Purser, the moat, an existing tool, why not just Airwallex) and the fee's 1% cap
    // (882 as built). 360 since 22 Nov (Max: "far too much text, make it a tight, animated visual"): the hero, the demo as
    // one animated diagram of a few words a step, the architecture as one strip of chips, the pilot and the plans as two
    // compact cards, the pilot's terms, the calculator and the questions folded (349 as built). 120 since 22 Nov, later
    // (Max: "still too much, the demo duplicates Home"): the question, one line, one small animated visual and the pilot's
    // sign-up form (93 as built).
    // 30 Nov (buyer review): +50 for "What you need" and "What we need from you" (three short lines each) and the review
    // links beside the form (Security, Privacy, the DPA template; 163 as built).
    // 10 Dec (the owner: "remove the prices and make the page tighter"; name and e-mail only): /business 135, the plans,
    // the steps and the two checklists gone, who runs it one line under the form (126 as built); /one-pager 600, its
    // plans gone (552 as built).
    // 13 Dec 2026 (the owner: "a full cinematic enterprise upgrade" of For companies): /business 850, a story for a finance
    // team (the chain, the problem, the answer, passports, the books, the proof, seven guarantees, the rails; 790 as built).
    // 15 Dec 2026 (the owner: "the 3× winner line"): /business 860, the award line under the pill, linked to /press (851 as built).
    // 21 Dec 2026 (the owner's second design): Home 690, every state of the live demo's bill and seal counted, though one shows
    // at a time (681 as built).
    // 22 Dec 2026 (the owner: "Book a pilot feels a bit simple"): /business 890, the pilot pass in its dialog (its title, the
    // three terms, the reference and date, the seal's one line, the name choice and the save button; 882 as built).
    // 22 Dec 2026 (the owner: the headline names AI and Face ID; "You hold the pen." once, at the end): Home's budget is set with the agents and the connections below.
    // 22 Dec 2026: Home 850 (849 as built): one invoice through the agents (73), the four scenes' rows (97) and the three groups it
    // connects to (109), each one line and one status line; the agents' own words folded, the full list on /connections.
    // 22 Dec 2026, later: Home 865 (861 as built): the sentences on what is test money and what a signature is were made exact.
    // 23 Dec 2026 (the owner: "add a FAQ", "works with every ai"): Home 880 (875 as built): the names it works with and the seven
    // questions, their answers folded; the visitor's own run of the demo and its states went to the full demo.
    // 25 Dec 2026: Home 885 (883 as built): one question more, "What is Purser?", its answer folded.
    // 27 Dec 2026: /privacy 575: the way to the statement in plain words, in both languages.
    Object.assign(budget, { home: 885, business: 890, onePager: 600, privacy: 575 });
    for (const [name, html] of Object.entries(PUBLIC)) expect({ name, over: visibleWords(html) > budget[name]! ? visibleWords(html) : 0 }).toEqual({ name, over: 0 });
  });

  it("shows no forbidden words on any page a visitor can reach (every page buildPages serves, the archive and the phone pages included)", () => {
    const bad = [/warehouse software/i, /stand-in/i, /\bdry-1\d*/i, /Dev test/i, /Recorded 30 October/i, /read, plan and advise/i, /\bfather\b/i, /four eyes.{0,80}\b(optional|off)\b/i, /\b(optional|off)\b.{0,80}four eyes/i, /\b0 unsafe\b/i, /confirmed (that )?TAP counts/i,
      // The old absolute claims (jury review, 4 Nov): the core sentence says who holds which limit instead.
      /every limit/i, /can['’]t break/i];
    // The phone's script, stylesheet and font are not pages (the phone pages themselves are checked); since the outside
    // audit (finding 1.5) the script sits inline in the phone pages, and is left out of them here the same way.
    const all = Object.entries(pages as unknown as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string" && !["client", "css", "font"].includes(e[0]));
    expect(all.map(([k]) => k)).toEqual(expect.arrayContaining(["dashboard", "month", "film", "try", "lab", "metal", "metalReport", "visa", "airwallex", "claude", "security", "home", "watch", "proof", "notFound", "approve", "enrol", "policy"]));
    expect(all.map(([k]) => k)).toEqual(expect.arrayContaining(["docs", "status"]));
    // 12 Nov (jury panel): /claude's hostile-model eval line says "0 unsafe" as CI computed it (docs/evals/ap-hostile.json).
    // Since 13 Nov the same record's figures are a proof tile on /claude (hostileTileLabel, src/redesign/claudePage.ts).
    const hostile = hostileClaimText(), tile = claudeEvidence().hostile ? hostileTileLabel(claudeEvidence().hostile!) : "\u0000";
    for (const [name, html] of all) for (const re of bad) expect({ name, found: re.exec(allText(html.split(pages.client).join(" ")).replace(hostile || "\u0000", " ").replace(tile, " "))?.[0] ?? null }).toEqual({ name, found: null });
  });

  // 21 Dec 2026 (the owner's second design): the header has three pages, Log in and one button; on a phone a Menu with every
  // page. One list for both (src/ui/more.ts); the footer links every page too (src/ui/footerNav.ts).
  it("has For companies, Security, Docs, Log in and Try your invoices in the header of every public page, and every page in the phone's menu", () => {
    expect(tabLinks().map((l) => [l.key, l.label])).toEqual([["business", "For companies"], ["security", "Security"], ["docs", "Docs"]]);
    expect(MORE_LINKS.map((l) => [l.label, l.href])).toEqual([["For companies", "business"], ["Security", "security"], ["Docs", "docs"], ["Proof", "proof"], ["For AI agents", "for-agents"], ["Books", "books"], ["Privacy", "privacy"], ["Airwallex", "airwallex"], ["Alta", "alta"], ["Visa", "visa"]]);
    // The menu lists a page exactly when the site serves it, so it never opens onto a 404.
    for (const l of MORE_LINKS) expect({ l: l.label, ok: /^https:\/\//.test(l.href) || pageResponse(new Request(`https://x.test/${l.href}`), pages as Pages)?.status === 200 }).toEqual({ l: l.label, ok: true });
    for (const [name, html] of Object.entries(PUBLIC)) {
      const head = /<header\b[\s\S]*?<\/header>/.exec(html)?.[0] ?? /<nav[^>]*aria-label="Main"[^>]*>[\s\S]*?<\/nav>/.exec(html)?.[0] ?? "";
      const at = head.indexOf('<details class="pmore">'), row = head.slice(0, at), menu = head.slice(at, head.indexOf("</details>", at));
      const said = (s: string) => [...s.matchAll(/<a [^>]*>([^<]+)<\/a>/g)].map((m) => m[1]).filter((x) => x !== "Skip to content" && x !== "Purser");
      expect({ name, row: said(row) }).toEqual({ name, row: [...tabLinks().map((l) => l.label), LOGIN_LABEL, DEMO_LABEL] });
      expect({ name, summary: /<summary>([^<]+)<\/summary>/.exec(menu)?.[1] }).toEqual({ name, summary: MENU_LABEL });
      expect({ name, menu: said(menu) }).toEqual({ name, menu: ["Home", ...tabLinks().map((l) => l.label), ...moreLinks().map((l) => l.label), LOGIN_LABEL, DEMO_LABEL] });
      // The footer links every one of this site's own product pages; Try, an older page, has no footer; /business
      // (26 Nov, Max: "far too full") has one line of its own (test/business-page.test.ts).
      const foot = /<footer class="foot">[\s\S]*?<\/footer>/.exec(html)?.[0] ?? "";
      if (name !== "try" && name !== "business") {
        const inFoot = new Set([...foot.matchAll(/<a class="flink" href="\/?([a-z-]+)">([^<]+)<\/a>/g)].map((m) => m[1]));
        for (const l of MORE_LINKS.filter((x) => x.group === "product" && !/^https:/.test(x.href))) expect({ name, href: l.href, inFooter: inFoot.has(l.href) }).toEqual({ name, href: l.href, inFooter: true });
      }
    }
  });

  it("answers every internal link of the public pages with a page or a redirect, and anything else with the clean 404", () => {
    const p = pages as Pages;
    const seen = new Set<string>();
    for (const [name, html] of Object.entries(PUBLIC)) {
      if (name === "notFound") continue;
      for (const m of html.matchAll(/href="([^"#]*)(#[^"]*)?"/g)) {
        const href = m[1]!;
        if (!href || /^(https?:|mailto:)/.test(href)) continue;
        // /status links to /health, the relay's own JSON answer and not a page of the bundle (test/saas-status-docs.test.ts fetches it).
        if (name === "status" && href === "health") continue;
        // /status.json (19 Nov): the hourly checks' numbers, answered by the Worker before the page router (worker/src/index.ts).
        if (name === "status" && href === "status.json") continue;
        // 20 Dec 2026: the pilot form's "Continue with …" start a sign-in, answered by the Worker before the page router
        // (worker/src/pilotSignin.ts; test/pilot-signin.test.ts), and shown only for a provider that is set.
        if (name === "business" && /^\/auth\/pilot\/(github|google|microsoft)\/start$/.test(href)) continue;
        const path = new URL(href, "https://x.test/").pathname;
        seen.add(path);
        // 21 Dec 2026: the full demo is the engine's page, answered before the page router (test/relay-try-engine.test.ts).
        if (isTryEngineRequest("GET", path)) continue;
        const res = pageResponse(new Request(`https://x.test${path}`), p);
        expect({ name, href, status: res?.status ?? 404 }).toEqual({ name, href, status: res && (res.status === 302 || (res.status === 301 && href === "/pilot")) ? res.status : 200 }); // 21 Dec 2026: /pilot leads to the form on /business until its own page is live
      }
    }
    // "/try" is no longer linked: since 12 Nov the Try tab and every Try button open the hands-on demo (TRY_URL).
    for (const want of ["/home", "/watch", "/proof", "/security", "/alta", "/airwallex", "/visa", "/claude", "/lab", "/film", "/month", "/metal/report"]) expect(seen).toContain(want);
    for (const want of ["/docs"]) expect(seen).toContain(want);
    for (const [from, to] of [["/live", "/replay"], ["/demo", "/replay"], ["/overview", "/home"]]) expect(pageResponse(new Request(`https://x.test${from}`), p)?.headers.get("location")).toBe(to);
    expect(pageResponse(new Request("https://x.test/no/such/page"), p)).toBeNull();
    const nf = notFoundResponse(p);
    expect(nf.status).toBe(404);
    expect(nf.headers.get("content-security-policy")).toBe(pages.csp.notFound);
    // The 404 answers at any depth, so its links and assets are absolute.
    expect(pages.notFound).toMatch(/href="\/home"/);
    // A mailto: link (the footer's contact line, 20 Nov) leaves the site, so it stays as it is.
    expect(pages.notFound).not.toMatch(/(href|src)="(?!https?:|#|\/|mailto:)/);
  });

  it("sends a path pasted with the sentence's full stop or comma to the same path without it (jury review, 7 Nov, #18)", () => {
    const p = pages as Pages;
    const go = (path: string) => pageResponse(new Request(`https://x.test${path}`), p);
    for (const [from, to] of [["/tour.", "/tour"], ["/try/sign,", "/try/sign"], ["/proof.", "/proof"], ["/watch.,", "/watch"], ["/,", "/"], ["/airwallex.?x=1", "/airwallex?x=1"]] as const) {
      const r = go(from);
      expect({ from, status: r?.status, to: r?.headers.get("location") }).toEqual({ from, status: 302, to });
    }
    // A trailing slash too (24 Dec 2026), and never off the site: "//evil.com/" trimmed is another host.
    expect([go("/proof/")?.status, go("/proof/")?.headers.get("location")]).toEqual([301, "/proof"]);
    for (const away of ["//evil.com/", "//evil.com.", "/\\evil.com/"]) expect(go(away)?.headers.get("location") ?? "", away).not.toMatch(/evil/);
    // Anything else is answered as before, and a POST is not redirected.
    expect(go("/proof")?.status).toBe(200);
    expect(go("/no/such/page")).toBeNull();
    expect(pageResponse(new Request("https://x.test/tour.", { method: "POST" }), p)).toBeNull();
  });

  it("reaches the archive (/lab, /film, /month, /metal/report) only through Proof's folded, labelled Archive", () => {
    // Its own closed line at the end of Proof since 12 Nov (before: a card inside "Every check"), the replay first.
    const archive = /<details class="deep" id="archive"><summary>Archive<\/summary>[\s\S]*?<\/details>/.exec(pages.proof!)?.[0] ?? "";
    expect(archive).toContain(`<li data-rec="${run.file}"><a class="pf" href="replay">Replay of the main run, ${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(run.recordedAt))}</a></li>`);
    expect(archive).toContain('href="replay">Replay of the main run, 3 Nov</a>');
    for (const href of ["lab", "film", "month", "metal/report"]) {
      expect(archive).toMatch(new RegExp(`<details[\\s\\S]*href="${href}"`));
      for (const [name, html] of Object.entries(PUBLIC)) if (!["proof", "metal"].includes(name)) expect({ name, href, linked: html.includes(`href="${href}"`) }).toEqual({ name, href, linked: false });
    }
  });

  it("puts the Claude call behind each decision on Watch and Home, from its trace (D2)", () => {
    const says = run.events.filter((e): e is Extract<typeof e, { k: "say" }> => e.k === "say");
    expect(says.length).toBeGreaterThan(0);
    for (const e of says) {
      const t = record.snapshot.traces.find((x) => x.agent === e.agent && x.steps.length && x.steps[x.steps.length - 1]!.ts === e.at)!;
      const tr = t as unknown as { tokens: { input: number; output: number; cache_read: number; cache_write: number }; request_ids: string[]; claude_ms: number[]; model: string };
      const total = tr.tokens.input + tr.tokens.output + tr.tokens.cache_read + tr.tokens.cache_write;
      const secs = (tr.claude_ms.reduce((n, x) => n + x, 0) / 1000).toFixed(1);
      const fam = /claude-(haiku|sonnet|opus)/.exec(tr.model)![1]!;
      expect(callBadge(e.call!)).toBe(`Claude call ✓ · ${fam[0]!.toUpperCase()}${fam.slice(1)} · ${total.toLocaleString("en-US")} tokens · ${secs} s · ${tr.request_ids[0]!.slice(0, 12)}…`);
      expect(pages.replay).toContain(callBadge(e.call!));
    }
  });

  it("keeps Watch on about a dozen highlights; the main run's licence was paid on its first attempt (no earlier attempt to label)", () => {
    const h = highlights(run);
    expect(h.length).toBeGreaterThanOrEqual(10);
    expect(h.length).toBeLessThanOrEqual(15);
    expect(h.some((e) => e.k === "money" && (e.refused?.code === "fee_unknown" || e.earlier))).toBe(false);
    expect(run.events.some((e) => e.k === "money" && e.earlier)).toBe(false);
    expect(pages.replay).toContain(`Full run (${run.events.length} steps)`);
    expect(pages.replay).toContain(WORLD_SETUP);
  });

  it("shows one Face ID number from one source, and the split between Claude and code (D3)", () => {
    const n = faceIdDecisions(record);
    expect(n).toBe(record.proof.face_id);
    const sp = split(record);
    expect(sp.fallbacks).toBe(0);
    expect(sp.byClaude).toBe(sp.decisions);
    const proof = pages.proof!;
    expect(proof).toContain(SPLIT_LINE);
    expect(proof).toContain(`<span class="v"><span data-count="${sp.byClaude}" data-dec="0">${sp.byClaude}</span></span><span class="l">decisions by Claude in the main run of 3 Nov (${sp.fallbacks} fallbacks)</span>`); // 2 Dec: said under its run's name
    // One canonical set (jury review, 6 Nov, #5): the Alta payments and the card charge, not "82 routine by code".
    const pay = payments(record);
    expect(proof).toContain(`<span class="v"><span data-count="${pay.onChain}" data-dec="0">${pay.onChain}</span></span><span class="l">Alta payments + 1 card charge</span>`);
    expect(proof).not.toContain("routine payments by code");
    // Every "N Face ID" on the public pages is the same N.
    for (const [name, html] of Object.entries(PUBLIC)) for (const m of allText(html).matchAll(/(\d+)\s+Face ID decisions/g)) expect({ name, n: Number(m[1]) }).toEqual({ name, n });
    // Routine payments by code, counted again: per-query buying and selling, not refused.
    const routine = record.snapshot.flows.filter((f) => !f.refused && (f.kind === "sale" || (f.kind === "upstream" && f.decided.startsWith("code")))).reduce((k, f) => k + (f.count ?? 1), 0);
    expect(sp.routine).toBe(routine);
  });

  it("gives Proof three partner cards (no Visa TAP on it) and says the fixed lines word for word", () => {
    const proof = pages.proof!;
    // Three partner cards since 6 Nov (jury review, #7): Visa TAP is a footer link to /visa, not a card.
    // 12 Nov (wire-in, owner): five cards, Visa (VIC via Airi, vic-3) and T:0 added; still no Visa TAP card.
    expect((proof.match(/<article class="pcard card"/g) ?? []).length).toBe(5);
    expect(proof).not.toMatch(/<span class="logo txt">Visa TAP<\/span>/);
    // The Visa paragraph is said once, on /visa (jury review, 4 Nov); TAP's status too (Visa, 5 Nov: not eligible Visa
    // tooling), both inside /visa's one closed TAP fold. Proof's footer link to it went on 12 Nov (jury panel).
    expect(proof).not.toContain(VISA_CLAIM);
    expect(proof).not.toContain(VISA_TAP_STATUS);
    expect(proof).not.toMatch(/Extra, not an award entry|<a class="flink" href="visa"/);
    expect(proof).toContain(SECOND_APPROVER);
    expect(pages.visa).toContain(VISA_CLAIM);
    expect(pages.visa).toContain(VISA_TAP_STATUS);
  });

  it("makes the partner pages picture first, numbers next, details folded, and no Visa logo", () => {
    for (const name of ["metal", "airwallex", "visa", "claude"] as const) {
      const html = PUBLIC[name]!;
      const whole = /<main[\s\S]*<\/main>/.exec(html)![0];
      // /visa opens with Visa Intelligent Commerce (12 Nov): its picture is the VIC flow, right under the heading and
      // before anything folded; the Airi run (owner's copy, 7 Nov) is under it and above the one closed TAP fold, the
      // last thing on the page (test/visa-overview.test.ts holds the order, test/airi-run-page.test.ts the block).
      const airi = /<div class="awrb"><div class="card airi" id="airi-run"[^>]*>[\s\S]*?<\/details><\/div><\/div>/.exec(whole)?.[0] ?? "";
      expect({ name, airiAboveTap: name === "visa" ? airi.length > 0 && whole.indexOf(airi) < whole.indexOf('class="flow card"') : true }).toEqual({ name, airiAboveTap: true });
      // /airwallex opens on a tile per Airwallex product (jury panel, 12 Nov); its flow of the main run is one of the folds.
      // /metal opens on one picture (owner's redesign, 13 Nov): a payment paid and one refused under the same mandate.
      // /visa's picture since the redesign of 13 Nov (the owner: "more visuals and data"): the latest run's flow, its purchases on their paths.
      // /claude (13 Nov) opens on the split: routine to code, the exceptions to Claude, the high-risk ones on to Face ID.
      // 21 Nov (the owner): /alta opens on the price-rise scene, /visa on the card scene (its live credential check folded).
      const first = name === "airwallex" ? '<ol class="awpath"' : name === "metal" ? '<section class="ascene card"' : name === "visa" ? 'id="visa-card-hero"' /* partner scan, 14 Nov: the VIC story in four steps came first */ : name === "claude" ? 'class="csplit card"' : 'class="flow card"';
      expect({ name, pictureFirst: whole.indexOf(first) >= 0 && whole.indexOf(first) < whole.indexOf("<details") }).toEqual({ name, pictureFirst: true });
      // /visa's folds each have their own anchor (the attempts, Airwallex's record, Visa's rules, card data, TAP).
      expect((whole.match(name === "visa" ? /<details class="fold" id="[\w-]+">/g : /<details class="fold">/g) ?? []).length).toBeGreaterThanOrEqual(2);
      // 12 Nov (wire-in): partner marks as images (docs/evidence/logo-permissions.md); Visa's only as its official file.
      expect(html.replace(/<img src="assets\/logo-visa\.png" alt="Visa" width="46" height="15">/g, "")).not.toMatch(/<img(?![^>]*src="\/assets\/rail-visa-)[^>]*visa/i); // 22 Dec 2026: the opening's still, Purser's own drawing of a test card, with no mark on it
      // No script, but /airwallex's one (src/redesign/ui.ts OPEN_TARGET_JS: a link into its cards' fold opens it; /visa's
      // too since the jury pass, 13 Nov: its cards link into the details fold) and
      // /metal's (src/redesign/metalMandates.ts METAL_INSPECT_JS: the spend read live from its own origin, 12 Nov).
      // 21 Nov: /alta and /visa are stops of the judge tour (src/redesign/tour.ts): the bar's script follows the page's own.
      // 21 Dec 2026 (the owner's second design): the silk light and the count-up are gone; /claude has no script at all.
      if (name === "claude") { expect(scriptBlocks(html)).toEqual([]); continue; }
      // 22 Dec 2026: and the two files of its opening scene, each by its hash (src/redesign/partnerOpening.ts).
      expect(html).toContain(openingScripts()); expect(scriptBlocks(html).filter((x) => !openingScripts().includes(x))).toEqual(name === "airwallex" ? [`<script>${ttDefaultJs()}\n${OPEN_TARGET_JS}${LIVE_CARDS_JS}</script>`] /* 15 Nov: the agents' cards read live from its own origin */ : name === "metal" ? [`<script>${ttDefaultJs()}\n${METAL_INSPECT_JS}${OPEN_TARGET_JS}\n${tourJs()}</script>`] : name === "visa" ? [`<script type="application/json" id="run-data">${JSON.stringify(cardSceneData()).replace(/</g, "\\u003c")}</script>`, `<script>${ttDefaultJs()}\n${OPEN_TARGET_JS}\n${VISA_CARD_SCENE_JS}\n${tourJs()}</script>`] /* partner scan, 14 Nov: the live credential check, its data block and its script */ : []);
      // Each page is labelled with the run it shows: the main run; on /visa that label sits inside the TAP fold, with
      // the main run's own TAP-signed card buy (the separate TAP run of 2 Nov is named there too, under its own label).
      // (/airwallex shows several runs, each dated on its own block: its label is true for all of them.)
      expect(html).toContain(name === "airwallex" ? AWX_PAGE_LABEL : run.label);
      if (name === "visa") expect(html).toContain(tapRun()!.label);
    }
  });

  it("keeps Try's demo world with its cost cap, without a live dispute, and no dots without a legend", () => {
    expect(pages.try).toContain("Raise the supplier price");
    expect(pages.try).not.toMatch(/Open a dispute/);
    expect(pages.try).not.toMatch(/class="examples"[^>]*>\s*<i/);
    expect(pages.try).not.toMatch(/"VISA"/);
  });

  it("carries a favicon and an Open Graph image on the redesign's pages, both served", () => {
    for (const name of ["home", "watch", "proof", "security", "metal", "airwallex", "visa", "claude"]) {
      expect(PUBLIC[name]).toMatch(/<link rel="icon" href="assets\/favicon\.svg\?v=1211a"/);
      // Absolute since 6 Nov (jury QA, Q5): a relative image was a 404 from /try/sign and not read by every link preview.
      expect(PUBLIC[name]).toMatch(/<meta property="og:image" content="https:\/\/purseragent\.com\/assets\/og-1221\.png">/); // 21 Nov (Max): the new banner
    }
    for (const a of ["favicon.svg", "og.png"]) expect(pageResponse(new Request(`https://x.test/assets/${a}`), pages as Pages)?.status).toBe(200);
  });
});
