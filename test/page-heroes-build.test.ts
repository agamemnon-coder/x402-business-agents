// The "build" group's page headers and pictures (2 December 2026, owner: every page in the README's contents with
// badges and an animated architecture picture the GitHub app shows, where it shows Mermaid as code): docs/payables.md,
// docs/run-it.md, docs/who-does-what.md, sdk/typescript/README.md and sdk/python/README.md. scripts/page-heroes/build.ts
// draws them; this holds that the files are what it draws, that each page opens with its header and picture, that the
// pictures keep the kit's rules, that every figure and name drawn is the code's or a record's, and that every badge and
// jump link lands.
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { AFTER, FACTS, PAGES, SHOWN, pageTop, svgs, withTop } from "../scripts/page-heroes/build.js";
import { pagePicture, stripTags, svgRules } from "../scripts/page-kit.js";
import { DOC_KINDS } from "../src/ap/classify.js";
import { SWIFT_CURRENCIES, payableCurrency } from "../src/payouts/routes.js";
import { BATCH_KIND, BATCH_MAX_LINES } from "../src/policy/batchLines.js";
import { MODELS } from "../src/claude/reader.js";
import { AGENT_MODELS } from "../src/partners/data.js";
import { OPERATIONS, PROPOSAL_STATUSES, Purser } from "../sdk/typescript/src/index.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const exists = (p: string) => existsSync(new URL(`../${p}`, import.meta.url));

/** GitHub's heading anchors in a Markdown file (as test/docs-look.test.ts computes them). */
function anchors(md: string): Set<string> {
  const out = new Set<string>(), seen = new Map<string, number>();
  for (const line of md.replace(/^(```|~~~)[\s\S]*?^\1/gm, "").split("\n")) {
    const h = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (!h) continue;
    const plain = stripTags(h[1]!.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")).replace(/[<>*`]/g, "");
    const base = plain.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
    const k = seen.get(base) ?? 0;
    seen.set(base, k + 1);
    out.add(k ? `${base}-${k}` : base);
  }
  return out;
}

/** Whether a link from a page lands: a file that exists, and, for a #anchor into Markdown, a heading there. */
function lands(page: string, href: string): boolean {
  if (/^https:\/\//.test(href)) return true;
  const [raw, anchor] = href.split("#", 2) as [string, string | undefined];
  const dest = raw ? posix.join(posix.dirname(page), raw) : page;
  if (!exists(dest)) return false;
  return !anchor || !dest.endsWith(".md") || anchors(read(dest)).has(anchor);
}

describe("the build group's page pictures and headers", () => {
  it("the pictures are what the script draws", () => {
    const all = svgs();
    expect(Object.keys(all)).toHaveLength(PAGES.length * 2);
    for (const [f, svg] of Object.entries(all)) expect({ f, same: exists(f) && read(f) === svg }).toEqual({ f, same: true });
  });

  it("each page opens with its header and, right under it, its picture, whose paths resolve", () => {
    for (const p of PAGES) {
      const md = read(p.page), lines = md.split("\n");
      expect({ page: p.page, top: md.startsWith(`${pageTop(p)}\n`) }).toEqual({ page: p.page, top: true });
      expect({ page: p.page, same: withTop(md, p) === md }).toEqual({ page: p.page, same: true });
      const pic = pagePicture(p.slug, posix.dirname(p.page), p.alt);
      expect(lines[lines.indexOf(AFTER) + 2]).toBe(pic);
      expect(md.replace(/^```[\s\S]*?^```/gm, "").match(/^# /gm)).toEqual(["# "]);
      for (const src of [...pic.matchAll(/(?:src|srcset)="([^"]+)"/g)].map((m) => m[1]!)) expect({ src, there: exists(posix.join(posix.dirname(p.page), src)) }).toEqual({ src, there: true });
    }
  });

  it("a page's Mermaid comes after its picture, so the GitHub app shows the picture first", () => {
    const ts = read("sdk/typescript/README.md");
    expect(ts.indexOf("```mermaid")).toBeGreaterThan(ts.indexOf("sdk-typescript-light.svg"));
    // The picture is the same flow as the sequence diagram: the same calls, statuses and the CFO's signature.
    const svg = svgs()["docs/assets/pages/sdk-typescript-light.svg"]!;
    for (const s of ["listInvoices", "listPayableInvoices", "proposePayment(id)", "PENDING_APPROVAL", "terms_sha256", "SHA-256 of the exact terms", "Purser Cloud", "getProposal(id)", "APPROVED → EXECUTED", "REJECTED, EXPIRED", "No method approves", "refuses every key there"])
      expect({ s, drawn: svg.includes(s) }).toEqual({ s, drawn: true });
    for (const p of PAGES) expect({ page: p.page, mermaid: (read(p.page).match(/^```mermaid$/gm) ?? []).length }).toEqual({ page: p.page, mermaid: p.page === "sdk/typescript/README.md" ? 1 : 0 });
  });

  it("every picture keeps the kit's rules: no script, nothing outside, reduced motion, one of each attribute, under 16 KB", () => {
    for (const [f, svg] of Object.entries(svgs())) {
      expect({ f, broken: svgRules(svg) }).toEqual({ f, broken: [] });
      expect(svg).toMatch(/@keyframes/);
    }
  });

  it("states the code's and the records' figures", () => {
    const pkg = JSON.parse(read("package.json")) as { engines: { node: string }; scripts: Record<string, string> };
    const sdk = JSON.parse(read("sdk/typescript/package.json")) as { version: string; engines: { node: string }; dependencies?: object };
    const py = read("sdk/python/purser_client/__init__.py"), pyproject = read("sdk/python/pyproject.toml");
    const matrix = /python: \[([^\]]+)\]/.exec(read(".github/workflows/python-sdk.yml"))![1]!.split(",").map((s) => s.trim().replace(/"/g, ""));
    expect(FACTS).toEqual({
      docKinds: DOC_KINDS.length,
      payableCurrencies: SWIFT_CURRENCIES.filter(payableCurrency).length,
      batchMax: BATCH_MAX_LINES,
      healthChecks: (read("src/cli/health.ts").match(/^ {4}name: "/gm) ?? []).length,
      localRelayPort: Number(/KIT11_RELAY_PORT \?\? (\d+)/.exec(read("src/cli/relay.ts"))![1]),
      node: pkg.engines.node,
      t0Entries: Number(/\| Posted \| (\d+) of \1\./.exec(read("docs/runs/2026-11-10-t0-journal-sandbox.md"))![1]),
      clientOperations: Object.keys(OPERATIONS).length,
      npmPublished: FACTS.npmPublished,
      python: [matrix[0], matrix[matrix.length - 1]],
    });
    expect(sdk.engines.node).toBe(FACTS.node);
    // The two clients call the same operations; the Python one under the same operationIds.
    for (const id of Object.keys(OPERATIONS)) expect({ id, py: py.includes(`"${id}": (`) }).toEqual({ id, py: true });
    expect((/OPERATIONS[^=]*= \{([\s\S]*?)\n\}/.exec(py)![1]!.match(/^ {4}"/gm) ?? []).length).toBe(FACTS.clientOperations);
    // What the badges say: on npm at this version, PyPI not yet, no dependencies, Python from 3.10.
    expect(read("docs/releasing.md")).toContain(`\`purser-client\` ${FACTS.npmPublished} and`);
    // The badge reads npm live, so it never names a version the package file has and npm does not.
    expect(read("sdk/typescript/README.md")).toContain("https://img.shields.io/npm/v/purser-client");
    expect(read("docs/releasing.md")).toContain("PyPI's `purser-client` is not published yet");
    expect(sdk.dependencies).toBeUndefined();
    expect(pyproject).toMatch(/^dependencies = \[\]$/m);
    expect(pyproject).toContain(`requires-python = ">=${FACTS.python[0]}"`);
    expect(pyproject).toContain(`"Programming Language :: Python :: ${FACTS.python[1]}"`);
  });

  it("names only what the code has: models, agents, kinds, scripts and each client's methods", () => {
    expect(SHOWN.models).toEqual({ classify: MODELS.classify, act: MODELS.act, review: MODELS.review });
    const word = (id: string) => id.split("-")[1]!.replace(/^./, (c) => c.toUpperCase());
    expect(SHOWN.kit11).toEqual({ sourcing: word(AGENT_MODELS.sourcing), support: word(AGENT_MODELS.support), treasury: word(AGENT_MODELS.treasury) });
    for (const f of Object.values(SHOWN.payablesAgents)) expect({ f, there: exists(f) }).toEqual({ f, there: true });
    expect(SHOWN.kinds[2]).toBe(BATCH_KIND);
    const grep = (needle: string) => execFileSync("git", ["grep", "-l", "-F", needle, "--", "src"], { encoding: "utf8" }).trim().length > 0;
    for (const k of SHOWN.kinds) expect({ k, inSrc: grep(`"${k}"`) }).toEqual({ k, inSrc: true });
    expect(read("src/ap/inbox.ts")).toContain(`export async function ${SHOWN.ingest}(`);
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    for (const s of SHOWN.scripts) expect({ s, script: s in pkg.scripts }).toEqual({ s, script: true });
    const proto = Purser.prototype as unknown as Record<string, unknown>;
    for (const m of [...SHOWN.ts.list, SHOWN.ts.propose, SHOWN.ts.read]) expect({ m, method: typeof proto[m] }).toEqual({ m, method: "function" });
    const py = read("sdk/python/purser_client/__init__.py");
    for (const m of [...SHOWN.py.list, SHOWN.py.propose, SHOWN.py.read]) expect({ m, def: py.includes(`    def ${m}(`) }).toEqual({ m, def: true });
    for (const s of SHOWN.statuses) expect(PROPOSAL_STATUSES).toContain(s);
    // No method approves, in either client: the one with the word in its name reads the log of approvals.
    expect(Object.getOwnPropertyNames(Purser.prototype).filter((n) => /approv/i.test(n))).toEqual(["getApprovalLog"]);
    expect(OPERATIONS.getApprovalLog).toEqual(["GET", "/v1/engine/approval-log"]);
    expect(py.match(/def \w*approv\w*\(/gi)).toEqual(["def get_approval_log("]);
  });

  it("every badge's link and every jump link lands on a file or a heading", () => {
    for (const p of PAGES) {
      const head = read(p.page).split(`\n${AFTER}\n`)[0]!;
      const links = [...head.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]!);
      expect(links.length).toBeGreaterThanOrEqual(p.badges.length + p.jumps.length);
      expect(p.badges.length).toBeGreaterThanOrEqual(3);
      expect(p.badges.length).toBeLessThanOrEqual(6);
      expect(p.jumps.length).toBeGreaterThanOrEqual(3);
      for (const href of links) expect({ page: p.page, href, lands: lands(p.page, href) }).toEqual({ page: p.page, href, lands: true });
      for (const [, href] of p.jumps) expect({ page: p.page, href, heading: href.startsWith("#") && anchors(read(p.page)).has(href.slice(1)) }).toEqual({ page: p.page, href, heading: true });
    }
  });
});
