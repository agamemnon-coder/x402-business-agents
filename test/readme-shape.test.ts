// The README's shape after the jury panel of 12 November ("README under 150 lines with one first screen"): at most 150
// lines; the pitch once, then one line of links, one badge row and "For reviewers in 30 seconds"; "Why this is a
// company" within the first 60 lines; no run codes (a juror reads runs by their plain names; the codes stay in
// docs/in-depth.md and the run logs); a five-row table of what ran live, one id per rail, each id read here from its
// run record; the offline check of the real approval of 7 November is one npm script on the receipt Home's hero reads.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HERO_RECEIPT_FILE } from "../src/redesign/heroReceipt.js";
import { navTextMarkdown } from "../scripts/readme-nav.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const README = read("README.md");
const lines = README.split("\n");
const json = <T>(p: string) => JSON.parse(read(p)) as T;

describe("the README's shape (jury panel, 12 Nov)", () => {
  it("is at most 405 lines, with a badge row and a partners row, and 'The business hypothesis' in the first 280 lines", () => {
    // 150 lines until 13 Nov; the owner then asked for the diagrams and the charts inline, so the cap was 300; the
    // restored header (the mark and the three buttons, 13 Nov, evening) added four lines; the README upgrade (13 Nov,
    // evening: Watch it, the 3 steps, Built with, the gallery, the collapsibles) makes it 360.
    // +15, jury scan 14 Nov: the quick start's sample output folded in a details block, and "Where things are" (5 rows).
    // +2, #335: the "Built on Airwallex" line under the title. 14 Nov (Max: Airwallex at the centre): today's merged and
    // live Airwallex upgrades and the table of the endpoints called live; the Architecture stub went (389 as built); +1, #332 (not run live).
    // +15 on 15 Nov (the Kit 11 table under the header: the brief's steps, what Purser does, one proof each; 405 as built).
    expect(README.endsWith("\n") ? lines.length - 1 : lines.length).toBeLessThanOrEqual(416 + navTextMarkdown().split("\n").length); // 416 since 4 Dec 2026, later (owner: post-quantum clearly in the README: "## Post-quantum" under Security, a line and five points with their records, 10 lines). 406 before; + the contents since 1 Dec 2026 (owner: clickable chapters that unfold into points)
    // 14 Nov (Max, the README and repo upgrade): two rows, the project's badges and one row of the partners.
    // 17 Nov (owner: "one calm, branded set"): one row, the live CI and CodeQL badges; the rest is the proof strip.
    // 17 Nov, later (owner: keep all the badges, grouped): three rows (build, partners, proof), then the strip.
    // 21 Nov 2026, Max: "tags and logo on top, a small demo, the 3 steps; the second architecture animation can go; far fewer headings": two rows: one compact row of the key badges under the title, and "Quality & security" under the quick start.
    // 30 Nov, the owner asked for the awesome-github-badges and shieldcn badges: a third row, "Project health", under
    // More, below the first screen (test/readme-badges.test.ts); the full set is docs/badges.md.
    expect(lines.filter((l) => /\[!\[[^\]]*\]\(https:\/\/(img\.shields\.io|github\.com\/[^)]*badge)/.test(l))).toHaveLength(3);
    // Far fewer headings: seven sections (fifteen, with two subsections, until 21 Nov), no subsection.
    // + "## Contents" since 2 Dec 2026 (review: Ctrl+F and GitHub's Outline do not read the contents' pictures), the text
    // contents at the head of the contents block (scripts/readme-nav.ts).
    // + "## Security" since 4 Dec 2026 (owner: the security page "also on our repo and README"): the animated security
    // picture (scripts/page-heroes/security.ts) and two lines, above the proof.
    // + "## Post-quantum" since 4 Dec 2026, later (owner: post-quantum clearly in the README), under Security.
    // 4 Dec 2026, latest (owner: "the README still looks the same"; a Purser Security block under the badges, the README
    // cleaned up): the two are one section, "## Security and post-quantum"; what both said twice is said once.
    // 4 Dec 2026, later still (owner: the block too high under the pitch): the Purser Security block under "## Contents";
    // the headings and their order unchanged.
    expect(lines.filter((l) => /^## /.test(l))).toEqual(["## Contents", "## Security and post-quantum", "## The proof", "## How it works", "## Built with", "## Verify it yourself in 3 commands", "## Try it in 2 minutes", "## The business hypothesis", "## More"]);
    expect(lines.filter((l) => /^#{3,} /.test(l))).toEqual([]);
    expect(lines.indexOf("## The business hypothesis")).toBeGreaterThan(0);
    // Within the first 60 lines until 13 Nov; the README upgrade put the one-line diagram, the judges' 3 minutes and the
    // table of what is live above it, so within the first 90.
    expect(lines.indexOf("## The business hypothesis")).toBeLessThan(350 + navTextMarkdown().split("\n").length); // 350 since 4 Dec 2026, later still (owner, screenshots of GitHub on a phone: the Purser Security block without its table, the shield full width and the text under it, +5 lines). 345 since 4 Dec 2026, latest (owner: post-quantum clearly in the README: "## Post-quantum" under Security, a line and five points with their records, 10 lines). 335 since 4 Dec 2026, later (owner, Max: the trust globe and the architecture in the Security section, and a line of links: +4). 331 since 4 Dec 2026 (owner: a Security section near the top, its picture and two lines: +6; at line 351 as built, the contents included); + the contents since 1 Dec 2026 (owner: clickable chapters that unfold); 325 since 26 Nov 2026 (Max: "add [colour] to the readme": the diagrams' palette classes, 7 lines, and the sequence's two coloured blocks, 4 lines; 322 as built); 320 since 21 Nov 2026, later (owner: an architecture that flows, in view under How it works: +6 lines, 311 as built); 310 since 21 Nov 2026 (owner: show what competitors advertise): the SDK quickstart under "Try it in 2 minutes" (+26 lines: one line and the three code blocks; 305 as built); 280 since 17 Nov, owner: strongest proof first (+8 lines: the six-row proof table under the links; the "Built on Airwallex" paragraph moved down, not added; 273 as built); 270 since 17 Nov, later (+10 lines: the For judges table, the submission line, the film's figures dated); 260 since 17 Nov (+7 lines: one engine, two jobs; what the sandbox taught us; three invariants); 250 since 15 Nov (+the invariants table); 240 since 15 Nov (readme-wow: two alerts and the stat strip at the top, the terminal, the sequence diagram and the system map above it; 233 as built); 195 since 15 Nov (the Kit 11 table under the header, 194 as built); 180 since 14 Nov (Max: Airwallex at the centre, the live Airwallex section and its table, 177 as built); 110 since the Visa and Metal Award sections came in; 170 since the README upgrade
  });

  it("names no run by its code", () => {
    // In the words a reader reads: a file path (a link's target, a command's output) may carry its code.
    const prose = README.replace(/```[\s\S]*?```/g, "").replace(/\]\([^)]*\)/g, "]").replace(/(src|href)="[^"]*"/g, "");
    for (const code of ["awx-1", "vic-2", "rel-1", "main-1"]) expect({ code, found: prose.includes(code) }).toEqual({ code, found: false });
  });

  // The final review (13 Nov): "For reviewers in 30 seconds" under 120 words, its table of one id per rail moved to
  // docs/in-depth.md, "What ran live, one id per rail", which the block links.
  // 19 Nov 2026 (README tightened for the judges): the section "For judges: 3 minutes" only repeated the judges' path
  // and the table above it; its one new line (one id per rail, every run) is the judges' table's Proof row. The table,
  // five rows, stays under 170 words (156 as built), and still links the table of one id per rail.
  it("keeps the judges' table under 170 words, linking the table of one id per rail", () => {
    expect(README).not.toContain("## For judges: 3 minutes");
    const start = lines.findIndex((l) => l.startsWith("| **For judges:**"));
    const block = lines.slice(start, lines.indexOf("", start)).join("\n");
    const words = block.replace(/\]\([^)]*\)/g, "]").replace(/<[^>]+>/g, " ").replace(/\\/g, " ").split(/\s+/).filter(Boolean);
    expect(words.length).toBeLessThan(170);
    expect(block).toContain("](docs/in-depth.md#what-ran-live-one-id-per-rail)");
  });

  it("gives one id per rail in docs/in-depth.md, 'What ran live, one id per rail', each read from its run record", () => {
    const DEPTH = read("docs/in-depth.md");
    const block = DEPTH.slice(DEPTH.indexOf("## What ran live, one id per rail"), DEPTH.indexOf("\n## ", DEPTH.indexOf("## What ran live, one id per rail") + 5));
    const rows = block.split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| Rail") && !l.startsWith("|---"));
    expect(rows.map((r) => r.split("|")[1]!.trim())).toEqual(["Airwallex", "Alta", "Visa", "Claude", "x402"]); // Alta since 14 Nov (Metal renamed itself)
    const row = (rail: string) => rows.find((r) => r.split("|")[1]!.trim() === rail)!;
    // Airwallex: its own decline of an agent's card in the Airwallex-only run of 7 November.
    const awx = json<{ card_transactions: { id: string; approved: boolean; decline_code: string | null; amount: string }[] }>("docs/demo/airwallex-run.json");
    const decline = awx.card_transactions.find((t) => !t.approved && t.decline_code === "LIMIT_EXCEEDED")!;
    expect(row("Airwallex")).toContain(decline.id);
    expect(row("Airwallex")).toContain(`EUR ${decline.amount}`);
    // Metal: the refusal on chain in the main run (the same tx the record holds).
    const main = read("docs/demo/main-run.json");
    const tx = /testnet\.metalntwx\.com\/tx\/(0x[0-9a-f]{64})/.exec(row("Alta"))![1]!;
    expect(main).toContain(tx);
    // Visa: the Airi run's purchase above the limit, paid only after the CFO's Face ID; a scripted purchase, no model call.
    const airi = json<{ purchases: { proposal_id?: string; payment_intent_id?: string }[] }>("docs/demo/airi-run.json");
    expect(row("Visa")).toContain(airi.purchases.find((p) => p.proposal_id && p.payment_intent_id)!.payment_intent_id!);
    expect(row("Visa")).toContain("scripted purchase with no model call");
    expect(read("docs/runs/2026-11-07-vic-1.md")).toContain("**Claude:** 0 calls (this run has no Claude step)");
    // Claude: a request id of a decision by Claude in the main run's record.
    const req = /`(req_[A-Za-z0-9]+)`/.exec(row("Claude"))![1]!;
    const byClaude: string[] = [];
    JSON.parse(main, (_k, v: unknown) => {
      const o = v as { model?: unknown; request_id?: unknown };
      if (o && typeof o === "object" && typeof o.model === "string" && o.model.startsWith("claude-") && typeof o.request_id === "string") byClaude.push(o.request_id);
      return v;
    });
    expect(byClaude).toContain(req);
    // x402: the main run's first sale, paid on Metal, and its counts.
    const trace = json<{ payments: { kind: string; rail: string; rail_id: string }[] }>("docs/demo/main-run-trace.json");
    const sales = trace.payments.filter((p) => p.kind === "sale");
    expect(row("x402")).toContain(sales[0]!.rail_id);
    expect(row("x402")).toContain(`${sales.length} sales among the main run's ${trace.payments.filter((p) => p.rail === "metal").length} test-USD payments`);
  });

  it("checks the real approval of 7 November offline with one script, on the receipt Home's hero reads", () => {
    const pkg = json<{ scripts: Record<string, string> }>("package.json");
    expect(pkg.scripts["verify-approval"]).toBe(`tsx src/cli/verifyReceipt.ts ${HERO_RECEIPT_FILE}`);
    expect(README).toContain("`npm run verify-approval`");
  });
});
