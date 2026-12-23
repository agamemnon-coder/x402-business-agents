// The README's shape after the jury panel of 12 November ("README under 150 lines with one first screen"): at most 150
// lines; the pitch once, then one line of links, one badge row and "For reviewers in 30 seconds"; "Why this is a
// company" within the first 60 lines; no run codes (a juror reads runs by their plain names; the codes stay in
// docs/in-depth.md and the run logs); a five-row table of what ran live, one id per rail, each id read here from its
// run record; the offline check of the real approval of 7 November is one npm script on its published receipt.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readmeInFull } from "../scripts/readme-in-full.js";
import { readmeLine, type Summary } from "../scripts/test-count.js";
import { liveRunCount } from "../src/redesign/runs.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const README = read("README.md");
const lines = README.split("\n");
const json = <T>(p: string) => JSON.parse(read(p)) as T;

describe("the README's shape (jury panel, 12 Nov)", () => {
  // 13 Dec 2026 (Max, before sending Purser to judges, Visa, pilot companies, LinkedIn and email: "the README is a
  // mess", 430 lines): back under 150 lines, as the jury panel asked on 12 Nov. One row of badges; the sections a judge,
  // a bank partner or a CTO reads in two minutes, in this order, no subsection; the rest is docs/readme-in-full.md.
  it("is at most 150 lines, with one badge row, the front page's sections in order, and no subsection", () => {
    // 22 Dec 2026: the marks around the generated blocks (<!-- readme:… -->) are not read, so they are not counted.
    const shown = lines.filter((l) => !/^<!-- \/?readme(?::[a-z]+)? -->$/.test(l));
    expect(README.endsWith("\n") ? shown.length - 1 : shown.length).toBeLessThanOrEqual(150);
    expect(lines.filter((l) => /\[!\[[^\]]*\]\(https:\/\/(img\.shields\.io|github\.com\/[^)]*badge)/.test(l))).toHaveLength(1);
    // 22 Dec 2026 (the owner: the README in the site's look): six cards under "What sets it apart", the limits before the links.
    expect(lines.filter((l) => /^## /.test(l))).toEqual(["## Why", "## What sets it apart", "## How it works", "## In the product", "## Proof", "## Built with", "## Security", "## Verify it yourself in 3 commands", "## What is not finished", "## Learn more"]);
    expect(lines.filter((l) => /^#{3,} /.test(l))).toEqual([]);
    // "The business hypothesis" is in the README in full, which "Learn more" links with the business case.
    expect(readmeInFull()).toContain("\n## The business hypothesis\n");
    expect(README).toContain("](docs/business/README.md)");
  });

  // 13 Dec 2026: the front page's Proof says "every figure here is read from a committed record, and a test checks it
  // against that record". This is that test: four rows, each figure its record's, each record linked and there.
  // Since 13 Dec 2026, later: four tiles (scripts/readme-visuals.ts, its figures read from the records there and held to
  // the committed pictures by test/readme-visuals.test.ts), each linking its record, the figure in its alt text; and the
  // test count's line, which npm run test-count writes.
  it("says in Proof four figures, each its record's, each linking that record", () => {
    const at = lines.indexOf("## Proof"), body = lines.slice(at, lines.indexOf("## Built with")).join("\n");
    const tiles = [...body.matchAll(/<a href="([^"]+)"><picture><source media="\(prefers-color-scheme: dark\)" srcset="docs\/assets\/readme\/v2\/proof-[a-z]+-dark\.svg"><img src="[^"]+" alt="([^"]+)"/g)].map((m) => ({ href: m[1]!, alt: m[2]! }));
    expect(tiles.map((t) => t.href)).toEqual(["docs/assets/test-summary.json", "docs/runs/README.md", "docs/redteam/rerun-2026-12-21.md", "docs/evidence/tamper-matrix.md"]);
    for (const t of tiles) expect({ h: t.href, there: existsSync(new URL(`../${t.href}`, import.meta.url)) }).toEqual({ h: t.href, there: true });
    const sum = json<Summary>("docs/assets/test-summary.json");
    expect(body).toContain(readmeLine(sum));
    expect(tiles[0]!.alt.startsWith(`${sum.passed.toLocaleString("en-US")} tests passing`)).toBe(true);
    expect(tiles[1]!.alt.startsWith(`${liveRunCount()} live runs`)).toBe(true);
    expect(read("docs/runs/README.md")).toContain(`**${liveRunCount()} live runs**`);
    // 21 Dec 2026: one figure for attacks on every surface, the red team's own rerun (the zero-trust harness keeps its page).
    const z = json<{ attempts: number; blocked: number; not_blocked: number; caught_after: number }>("docs/redteam/rerun-2026-12-21.json");
    expect(tiles[2]!.alt).toContain(`${z.blocked} of ${z.attempts} attacks stopped before money moved (our own red team, 21 December 2026, a test world; not an independent penetration test)`);
    expect(z.not_blocked + z.caught_after).toBe(0);
    const t = json<{ totals: { tried: number; refused: number; accepted: number } }>("docs/evidence/tamper-matrix.json").totals;
    expect(t.accepted).toBe(0);
    expect(tiles[3]!.alt).toContain(`${t.refused} of ${t.tried} forged copies of signed approvals refused`);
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
    // 13 Dec 2026: the table is in docs/readme-in-full.md (read with its links from the root).
    expect(README).not.toContain("## For judges: 3 minutes");
    const full = readmeInFull().split("\n");
    const start = full.findIndex((l) => l.startsWith("| **For judges:**"));
    expect(start).toBeGreaterThan(0);
    const block = full.slice(start, full.indexOf("", start)).join("\n");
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

  it("checks the real approval of 7 November offline with one script, on its published receipt", () => {
    const pkg = json<{ scripts: Record<string, string> }>("package.json");
    expect(pkg.scripts["verify-approval"]).toBe(`tsx src/cli/verifyReceipt.ts docs/runs/2026-11-07-awx-1/receipt-P-0002.json`);
    expect(README).toMatch(/\nnpm run verify-approval +# /); // the third command of the quick start
    expect(readmeInFull()).toContain("`npm run verify-approval`");
  });
});
