// The README's "How it works in 5 files" (Max's last round, item 3): each of the five places that enforce the limits and
// the approval is named and linked to the file that defines it. This test reads every such link and checks that the
// file exists and still defines the symbol the link names. Since 2 December the links name the file, not a line
// (#L<n>): a line anchor broke the README whenever code above it moved (26 Nov: twice in a day, with nothing wrong),
// and the symbol, checked here, is what a reader looks for. It also checks the diagram (hand-written SVG: no script, no
// external font or link, readable in light and dark) and the commands the section asks a judge to run.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readmeFull } from "./readmeFull.js";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const README = readmeFull(); // 15 Nov: the section moved to docs/how-it-works.md (test/readmeFull.ts)

const HEADING = "## How it works in 5 files";
const start = README.indexOf(HEADING);
const end = README.indexOf("\n## ", start + HEADING.length);
const SECTION = start < 0 ? "" : README.slice(start, end < 0 ? undefined : end);

/** Each [`symbol`](path.ts) link in a piece of markdown: a source file named by the symbol it defines. */
function symbolLinks(md: string): { symbol: string; path: string }[] {
  return [...md.matchAll(/\[`([A-Za-z_$][\w$]*)`\]\(([^)#\s]+\.ts)\)/g)].map((m) => ({ symbol: m[1]!, path: m[2]! }));
}

/** Whether a source line defines `symbol` (a function, const, class or type of that exact name). */
function defines(sourceLine: string, symbol: string): boolean {
  const forms = [`function ${symbol}(`, `function ${symbol}<`, `const ${symbol} =`, `const ${symbol}:`, `class ${symbol} `, `type ${symbol} =`, `interface ${symbol} `];
  return forms.some((f) => sourceLine.indexOf(f) >= 0);
}

/** Why a link does not hold, or null when the file exists and one of its lines defines the symbol. */
function brokenLink(l: { symbol: string; path: string }, exists: (p: string) => boolean, lines: (p: string) => string[]): string | null {
  if (!exists(l.path)) return `${l.path} does not exist`;
  if (!lines(l.path).some((src) => defines(src, l.symbol))) return `${l.path} does not define ${l.symbol}`;
  return null;
}

const exists = (p: string) => existsSync(join(ROOT, p));
const sourceLines = (p: string) => read(p).split("\n");

describe("README: How it works in 5 files", () => {
  it("sits after the first screen and why this is a company, and before the deep docs links", () => {
    expect(start).toBeGreaterThan(README.indexOf("## The business hypothesis"));
    expect(README.indexOf("## The business hypothesis")).toBeGreaterThan(0);
    // 21 Nov 2026, Max: "tags and logo on top, a small demo, the 3 steps; the second architecture animation can go; far fewer headings": "Links" lost its heading; its lines are the foot of "More".
    expect(start).toBeLessThan(README.indexOf("\n- **Read:** [docs/in-depth.md]"));
    expect(README).not.toContain("\n## Links\n");
  });

  it("names five numbered places, linked to the symbols that enforce the limits and the approval", () => {
    expect(SECTION.match(/^\d\. \*\*/gm)?.length).toBe(5);
    expect(symbolLinks(SECTION).map((l) => `${l.path} ${l.symbol}`)).toEqual([
      // The CFO's worst case, named in the section's opening (checked like the five).
      "src/policy/exposure.ts exposureOf",
      "src/policy/holds.ts reserveSpend",
      "src/lib/terms.ts termsHash",
      "src/passkey/webauthn.ts verifyApprovalSignature",
      "src/policy/approvals.ts beginExecution",
      "src/metal/pay.ts payUnderMandate",
      "src/audit/log.ts audit",
    ]);
  });

  it("every symbol link points at a file that exists and still defines the named symbol, with no line anchor", () => {
    const links = symbolLinks(SECTION);
    expect(links.length).toBeGreaterThanOrEqual(5);
    expect(links.map((l) => brokenLink(l, exists, sourceLines)).filter(Boolean)).toEqual([]);
    // No line anchors into source files: they break whenever code above them moves.
    expect(SECTION.match(/\.ts#L\d+/g) ?? []).toEqual([]);
  });

  it("the check itself catches a renamed symbol and a missing file, wherever the definition moved in the file", () => {
    const files: Record<string, string[]> = { "a.ts": ["// x", "export function reserveSpend(db) {", "export const audit = 1;"] };
    const has = (p: string) => p in files;
    const get = (p: string) => files[p]!;
    expect(brokenLink({ symbol: "reserveSpend", path: "a.ts" }, has, get)).toBeNull();
    expect(brokenLink({ symbol: "audit", path: "a.ts" }, has, get)).toBeNull();
    expect(brokenLink({ symbol: "reserve", path: "a.ts" }, has, get)).toMatch(/does not define reserve$/);
    expect(brokenLink({ symbol: "x", path: "b.ts" }, has, get)).toMatch(/does not exist/);
    expect(symbolLinks("[`a`](x.ts) [`b c`](y.ts) [a](z.ts) [`d`](w.ts#L2)")).toEqual([{ symbol: "a", path: "x.ts" }]);
  });

  it("every other relative link in the section exists", () => {
    const targets = [...SECTION.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!).filter((t) => !/^[a-z]+:/i.test(t)).map((t) => t.split("#")[0]!);
    expect(targets.length).toBeGreaterThanOrEqual(8);
    expect(targets.filter((t) => !exists(t))).toEqual([]);
  });
});

describe("the architecture diagram", () => {
  const SVG_PATH = "docs/assets/how-it-works.svg";
  const svg = read(SVG_PATH);

  it("is shown in the section", () => {
    expect(SECTION).toContain(`](${SVG_PATH})`);
  });

  it("is hand-written SVG with no script, no external font, image or link", () => {
    expect(svg.startsWith("<svg ")).toBe(true);
    for (const banned of ["<script", "<image", "<foreignObject", "@import", "@font-face", "href=", "url(http", "javascript:"]) {
      expect({ banned, found: svg.indexOf(banned) >= 0 }).toEqual({ banned, found: false });
    }
  });

  it("carries its own background and a dark scheme, so it reads in GitHub's light and dark themes", () => {
    expect(svg).toContain('<rect class="bg"');
    expect(svg).toContain("@media (prefers-color-scheme: dark)");
  });

  it("draws the chain as the code runs it: policy, the passkey over the terms hash, the executor's re-hash, the rails, the audit chain", () => {
    // 14 Nov (the final pass): the diagram's rail says Alta, the chain partner's name since 14 Nov.
    for (const label of ["Agent", "Policy", "reserveSpend", "Approval", "SHA-256 of the", "Executor", "beginExecution", "Airwallex / Alta", "within the limits", "Audit log, hash-chained"]) {
      expect({ label, found: svg.indexOf(label) >= 0 }).toEqual({ label, found: true });
    }
  });
});

describe("Verify it yourself in 3 commands", () => {
  // Its own section since the README upgrade of 13 Nov, evening (it was a subsection of "How it works in 5 files").
  const at = README.indexOf("## Verify it yourself in 3 commands");
  const VERIFY = at < 0 ? "" : README.slice(at, README.indexOf("\n## ", at + 5));
  // 13 Dec 2026: the README's front page keeps the three commands and what needs the network; the full suite, its
  // expected noise and verify-receipt for any receipt are the same section in docs/readme-in-full.md (README holds both).
  const at2 = README.indexOf("## Verify it yourself in 3 commands", at + 5);
  const VERIFY_FULL = at2 < 0 ? "" : README.slice(at2, README.indexOf("\n## ", at2 + 5));
  const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };

  // Since 13 Nov (the README upgrade) the three commands are the quick start, under 2 minutes: npm ci, the offline
  // judge check and the real approval's receipt; the full suite (npm test, 4 to 7 min) is its own line below.
  it("lists npm ci, npm run judge -- --check and npm run verify-approval in that order, then npm test and verify-receipt", () => {
    const block = VERIFY.slice(VERIFY.indexOf("```sh"), VERIFY.indexOf("```", VERIFY.indexOf("```sh") + 5));
    expect(block.split("\n").slice(1).filter(Boolean).map((l) => l.replace(/\s+#.*$/, ""))).toEqual(["npm ci", "npm run judge -- --check", "npm run verify-approval"]);
    expect(VERIFY_FULL).toContain("The full suite, `npm test` (about 8 to 9 min on a laptop)");
    expect(VERIFY_FULL).toContain("ExperimentalWarning: SQLite is an experimental feature");
    expect(VERIFY_FULL).toContain("`npm run verify-receipt -- receipt.json`");
    expect(VERIFY).toContain("](docs/readme-in-full.md#verify-it-yourself-in-3-commands)");
  });

  it("runs scripts that exist, and judge knows --check", () => {
    expect(pkg.scripts.test).toBe("vitest run");
    expect(pkg.scripts.judge).toBeDefined();
    expect(pkg.scripts["verify-receipt"]).toBeDefined();
    expect(read("src/cli/judge.ts")).toContain('"--check"');
  });

  it("says honestly what needs the network", () => {
    expect(VERIFY).toContain("`npm ci` downloads packages from npm; after that, no network and no keys.");
    expect(VERIFY_FULL).toContain("`npm ci` downloads packages from npm; after that, no network and no keys.");
    expect(VERIFY_FULL).toContain("`npm run verify-receipt -- receipt.json`\nchecks any receipt of the same format."); // /try/sign's receipt went with it (13 Nov)
  });

  it("the tests badge links to this section", () => {
    expect(README).toContain("](#verify-it-yourself-in-3-commands)");
    expect(VERIFY).toContain("## Verify it yourself in 3 commands");
  });
});

// Docs hygiene (the jury of 12 November): one name, one traction sentence, one way into the docs. Each is read from
// the README, so a later edit there breaks this test instead of leaving two versions.
describe("the README's own words elsewhere: the package, the business pages, the docs index", () => {
  const flat = (s: string) => s.replace(/\s+/g, " ");

  it("package.json's description is the README's first sentence", () => {
    // The first sentence under the title, as written in the owner's centred top (13 Nov): bold, so the marks go.
    // 14 Nov (Max): the "Built on Airwallex" line comes first, then this sentence (test/first-screen.test.ts).
    const lines = README.split("\n");
    const first = lines.slice(lines.findIndex((l) => l.startsWith("# Purser")) + 1).find((l) => l.trim() !== "" && !l.startsWith("**Built on Airwallex.**") && !/^(\*\*[^*]+\*\*(<br>| ))?\[!\[/.test(l)) /* 17 Nov, owner: the badges at the very top; 19 Nov 2026: each row after its bold label */!.trim().replace(/^\*\*|\*\*$/g, "");
    expect(first.length).toBeGreaterThan(40);
    expect(first).toMatch(/^[A-Z][^\n]*\.$/);
    expect((JSON.parse(read("package.json")) as { description?: string }).description).toBe(first);
  });

  it("the business pages carry the README's traction sentence word for word", () => {
    const heading = "## The business hypothesis";
    const traction = /^[^\n]*?no pilots, no revenue\./m.exec(README.slice(README.indexOf(heading) + heading.length).trimStart())![0];
    expect(traction.startsWith("Not validated with customers yet")).toBe(true);
    for (const p of ["docs/business/README.md", "docs/business/model.md", "docs/business/problem.md", "docs/business/roadmap.md"]) {
      const t = flat(read(p));
      expect({ p, carries: t.includes(traction) }).toEqual({ p, carries: true });
      // No second, older version beside it.
      expect({ p, old: /no customer interviews|no discovery|have not validated demand/i.exec(t)?.[0] ?? null }).toEqual({ p, old: null });
    }
  });

  it("docs/README.md opens with five files in reading order, and each exists", () => {
    const index = read("docs/README.md");
    const firstList = /^(?:\d+\. [^\n]*\n)+/m.exec(index)![0];
    // Nothing but the title and one line of introduction comes before the list; since 17 Nov (owner) also the header
    // every judge-facing README shares (the mark, one sentence, At a glance, one picture) and the list's own heading
    // (test/readme-headers.test.ts); since 26 Nov (owner: every Markdown file like the README) a row of badges under At a
    // glance (test/docs-look.test.ts).
    const before = index.slice(0, index.indexOf(firstList)).trim().split("\n").filter(Boolean)
      .filter((l) => !l.startsWith("<a href=\"../README.md\"><picture>") && !l.startsWith("|") && !l.startsWith("<picture>") && !l.startsWith("[![") && l !== "## Start here")
      // Since 26 Nov (owner: "lets do also more with the MD's") the header is centred, with a row of jump links.
      .filter((l) => l !== "<div align=\"center\">" && l !== "</div>" && !/^\[[^\]]+\]\(#[^)]+\)(?: · |$)/.test(l));
    expect(before).toHaveLength(3);
    expect(before[2]).toBe("Read these five first, in this order:");
    const links = [...firstList.matchAll(/^\d+\. \[[^\]]+\]\(([^)]+)\): \S/gm)].map((m) => m[1]!);
    expect(links).toEqual(["runs/README.md", "runs/2026-11-03-main-run.md", "claims.md", "controls-matrix.md", "business/README.md"]);
    for (const l of links) expect({ l, exists: exists(`docs/${l}`) }).toEqual({ l, exists: true });
    // The superseded documents have one line; the working notes are not what a reader is sent to.
    expect(index).toContain("[archive/](archive/)");
    expect(index).not.toMatch(/\]\(internal\//);
  });
});

describe("the archive is history, not evidence (review of 12 Nov)", () => {
  it("cites no archived document as the open status of a row of the requirements matrix (a dated finding may cite it)", () => {
    const rows = read("docs/requirements-matrix.md").split("\n").filter((l) => /^\| [A-Z]\d/.test(l));
    expect(rows.length).toBeGreaterThan(80);
    for (const row of rows) expect({ row: row.slice(0, 12), open: /docs\/archive\/[^|]*\(open\)/.test(row) }).toEqual({ row: row.slice(0, 12), open: false });
  });

  it("the archived quality plan names no other product for agent payments (this repository names no competitors)", () => {
    expect(read("docs/archive/quality-plan.md")).not.toMatch(/\b(Ramp|Brex|Payman|Skyfire|Crossmint|AgentKit|Agent Pay)\b/);
  });

  it("the pitch's spoken lines take their sources from current documents, or say that an archived one is kept for history", () => {
    for (const l of read("docs/submission/pitch.md").split("\n").filter((x) => x.includes("docs/archive/"))) expect(l).toMatch(/kept for history/);
  });
});
