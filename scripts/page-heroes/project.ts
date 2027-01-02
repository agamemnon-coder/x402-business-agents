// The "project" group's page headers and pictures (2 December 2026, owner: the six root Markdown files that were left
// out, AGENTS.md, CLAUDE.md, CHANGELOG.md, CODE_OF_CONDUCT.md, SUPPORT.md and CONTRIBUTING.md, with the same look as
// GOVERNANCE.md and SECURITY.md: a centred header with true badges, then one animated picture, dark and light).
// - CLAUDE.md and AGENTS.md: how an AI works on Purser: where Claude runs (@claude, the weekly AI security audit, the
//   AI review of each pull request, the money-path-reviewer agent; for AGENTS.md, the tools the repository gives any
//   agent), the seven money-path invariants as each file words them, the checks before a push, and that a person
//   reviews and merges. Both files are read as instructions by agents, so only a compact header (the mark, badges, jump
//   links; no second title) and the picture go above their first heading; every line below is left as it was.
// - CHANGELOG.md: the releases from v1.2.0 to v2.2.0, their dates (ROADMAP.md's table) and the pull requests each
//   release's notes count. Its header is scripts/changelog.ts's, which puts the picture under it.
// - CONTRIBUTING.md: from a branch to main (checks, CI's required checks, the AI review where it runs, a person merges),
//   money as integer cents and the refusal test rule.
// - SUPPORT.md and CODE_OF_CONDUCT.md: where to ask and what comes back; how a report is handled, with the times the
//   files state.
// Every name and number drawn or put in a badge is in FACTS (or the root and AI groups' FACTS, already held to the
// code), which test/page-heroes-project.test.ts checks against the code and the records.
// `npx tsx scripts/page-heroes/project.ts` writes the SVGs and puts each header and picture at the top of its page
// (CHANGELOG.md's comes from `npm run changelog`).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { C, CI_BADGE, esc, FONT, MONO, badge, eyebrow, frame, icon, mono, pageFile, pageHeader, pagePicture, type Pal, type Theme, type Tone } from "../page-kit.js";
import { FACTS as ROOT, X, chipDate, foot, halo, label, note, rail } from "./root.js";
import { FACTS as AI } from "./ai.js";

/** What the pictures and badges state; test/page-heroes-project.test.ts reads each from the code or a record. */
export const FACTS = {
  /** The one code owner (.github/CODEOWNERS), who reviews and merges. */
  owner: ROOT.governance.owner,
  /** The checks the ruleset on main requires (GOVERNANCE.md, each a CI job). */
  requiredChecks: ROOT.governance.requiredChecks,
  /** .github/workflows/claude.yml: who may start @claude. */
  mention: AI.mention.associations,
  /** .github/workflows/claude-security-audit.yml's cron, "23 5 * * 1": Mondays, 05:23 UTC. */
  audit: "Mondays 05:23 UTC",
  /** The read tools of Purser's MCP server for the demo company (READ_TOOLS in cloud/src/claude/mcp.ts). */
  mcpReadTools: 15,
  /** The project slash commands under .claude/commands. */
  commands: 4,
  /** SECURITY.md, SUPPORT.md and CODE_OF_CONDUCT.md: a report is acknowledged within this many working days. */
  ackDays: 3,
  /** CODE_OF_CONDUCT.md: an appeal within this many days of the decision; the ladder's rungs. */
  appealDays: 14, rungs: 4,
  /** docs/badges/coverage.json and docs/assets/test-summary.json, read when the headers are written. */
  coverage: "docs/badges/coverage.json", tests: "docs/assets/test-summary.json",
} as const;

/** The releases CHANGELOG.md's picture shows: ROADMAP.md's rows (the versions and the date), and the pull requests each
 *  release's notes count ("**Full changelog:** N pull requests merged into main since <since>"); the patches v1.5.1 to
 *  v1.5.4 state no count of their own (v1.6.0's notes count them in). */
export const RELEASES: readonly { versions: readonly string[]; date: string; prs?: number; since?: string }[] = [
  { versions: ["v1.2.0"], date: "19 Nov 2026", prs: 78, since: "v1.1-submission" },
  { versions: ["v1.3.0"], date: "20 Nov 2026", prs: 11, since: "v1.2.0" },
  { versions: ["v1.3.2"], date: "20 Nov 2026", prs: 1, since: "v1.3.1" },
  { versions: ["v1.4.0"], date: "21 Nov 2026", prs: 11, since: "v1.3.2" },
  { versions: ["v1.5.0"], date: "26 Nov 2026", prs: 13, since: "v1.4.0" },
  { versions: ["v1.5.1", "v1.5.4"], date: "26 and 27 Nov 2026" },
  { versions: ["v1.6.0"], date: "1 Dec 2026", prs: 24, since: "v1.5.0" },
  { versions: ["v1.6.1"], date: "1 and 2 Dec 2026", prs: 16, since: "v1.6.0" },
  { versions: ["v1.7.0"], date: "2 Dec 2026", prs: 17, since: "v1.6.0" },
  { versions: ["v1.7.1"], date: "3 Dec 2026", prs: 4, since: "v1.7.0" },
  { versions: ["v1.8.0"], date: "4 Dec 2026", prs: 8, since: "v1.7.0" },
  { versions: ["v1.8.1"], date: "5 Dec 2026", prs: 17, since: "v1.7.0" },
  { versions: ["v1.9.0"], date: "12 Dec 2026", prs: 35, since: "v1.8.1" },
  { versions: ["v2.0.0"], date: "13 Dec 2026", prs: 11, since: "v1.9.0" },
  { versions: ["v2.1.1"], date: "27 Dec 2026", prs: 53, since: "v2.0.0" },
  { versions: ["v2.2.0"], date: "2 Jan 2027", prs: 26, since: "v2.1.1" },
];

/** The seven money-path invariants as each page words them: what the picture says, and words of that item in the page. */
export const INVARIANTS: Record<"CLAUDE.md" | "AGENTS.md", readonly { short: string; key: string }[]> = {
  "CLAUDE.md": [
    { short: "Above the limit, only the CFO's passkey over terms_sha256", key: "terms_sha256" },
    { short: "One cent changed after the signature: refused", key: "One cent changed after the signature is refused" },
    { short: "Never pay twice: SUBMITTING before the bank is called", key: "SUBMITTING before the bank is called" },
    { short: "Every Purser Cloud query carries the tenant id", key: "every Purser Cloud query carries the tenant id" },
    { short: "A webhook only asks: HMAC, then the bank's object", key: "verify its HMAC, then read the bank's object" },
    { short: "Invoice text and model output: data, not orders", key: "model output are data, never instructions" },
    { short: "No key, token or secret in code, tests, docs or logs", key: "No key, token or secret in code, tests, docs, logs" },
  ],
  "AGENTS.md": [
    { short: "Above the limit, only the CFO's passkey over terms_sha256", key: "terms_sha256" },
    { short: "The guard re-checks hash, signature, window first", key: "re-checks the hash, the signature and the window" },
    { short: "Never pay twice: SUBMITTING before the rail is called", key: "SUBMITTING before the rail is called" },
    { short: "Every Purser Cloud query carries the tenant id", key: "every Purser Cloud query carries the tenant id" },
    { short: "A webhook only asks: verify, then the rail's object", key: "verify its signature, then read the rail's object" },
    { short: "Invoice text and model output: data, not orders", key: "model output are data, never instructions" },
    { short: "No key, token or secret in code, tests, docs or logs", key: "No key, token or secret in code, tests, docs or logs" },
  ],
};

type Chip = { ic: string; title: string; line: string };

/** A grid of two-by-two chips: where Claude runs, or what the repository gives an agent. */
function chips(c: Pal, list: readonly Chip[], top: number): { svg: string; end: number } {
  const w = 284, h = 62;
  const svg = list.map((k, i) => {
    const x = 30 + (i % 2) * (w + 12), y = top + Math.floor(i / 2) * (h + 10);
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="${c.card}" stroke="${c.line}"/>` +
      icon(k.ic, x + 12, y + 14, 34) +
      `<text x="${x + 56}" y="${y + 27}" font-family="${FONT}" font-size="14.5" font-weight="800" fill="${c.title}">${esc(k.title)}</text>` +
      mono(c, x + 56, y + 46, k.line, c.accent, 11.5, 600);
  }).join("");
  return { svg, end: top + Math.ceil(list.length / 2) * (h + 10) - 10 };
}

/** The seven invariants in one card, numbered, with a lock that breathes. */
function invariants(c: Pal, list: readonly { short: string }[], top: number): { svg: string; end: number } {
  const row = 26, h = list.length * row + 22;
  const lines = list.map((v, i) => {
    const y = top + 24 + i * row;
    return `<circle cx="56" cy="${y - 4}" r="9" fill="${c.badSoft}" stroke="${c.bad}" stroke-width="1.2"/>` +
      `<text x="56" y="${y}" text-anchor="middle" font-family="${MONO}" font-size="10.5" font-weight="800" fill="${c.bad}">${i + 1}</text>` +
      `<text x="76" y="${y + 1}" font-family="${FONT}" font-size="13.5" font-weight="600" fill="${c.title}">${esc(v.short)}</text>`;
  }).join("");
  return {
    svg: `<g filter="url(#sh)"><rect x="30" y="${top}" width="580" height="${h}" rx="16" fill="${c.card}" stroke="${c.bad}" stroke-opacity=".45" stroke-width="1.3"/></g>` +
      `<g class="lock">${icon("lock", 566, top + 12, 30, "red")}</g>${lines}`,
    end: top + h,
  };
}

// ---------------------------------------------------------------- CLAUDE.md and AGENTS.md

/** The picture CLAUDE.md and AGENTS.md show: where the AI runs, the invariants, then the way to main. */
function aiWorkSvg(theme: Theme, page: "CLAUDE.md" | "AGENTS.md"): string {
  const c = C[theme], claude = page === "CLAUDE.md";
  const where: Chip[] = claude
    ? [
      { ic: "chat", title: "@claude in issues and PRs", line: FACTS.mention.join(" · ") },
      { ic: "log", title: "Weekly AI security audit", line: `${FACTS.audit} · read-only` },
      { ic: "api", title: "AI review on each PR", line: "own branches · not Dependabot" },
      { ic: "shield", title: "money-path-reviewer", line: "refuses to pass a weakening" },
    ]
    : [
      { ic: "plug", title: ".mcp.json: purser-demo", line: `${FACTS.mcpReadTools} read tools · no key` },
      { ic: "bolt", title: `${FACTS.commands} slash commands`, line: "/verify-money-path and 3 more" },
      { ic: "shield", title: "money-path-reviewer", line: "refuses to pass a weakening" },
      { ic: "ai", title: "Claude also runs here", line: "@claude · audit · PR review" },
    ];
  const g = chips(c, where, 124);
  const inv = invariants(c, INVARIANTS[page], g.end + 46);
  const steps = claude
    ? [
      { n: "1", ic: "flow", title: "Its own branch, a pull request", code: "never push to main" },
      { n: "2", ic: "shield", title: "The checks before a push", code: "npm ci · tsc --noEmit · lint · touched tests" },
      { n: "3", ic: "face", title: "A person reviews and merges", code: `${FACTS.owner} · AI drafts, never merges`, tone: "green" as Tone },
    ]
    : [
      { n: "1", ic: "shield", title: "Set up and check", code: "npm ci · tsc --noEmit · lint · touched tests" },
      { n: "2", ic: "log", title: "Regenerate what a page reads", code: "proof:index · cloud:ask-pack · page-heroes" },
      { n: "3", ic: "face", title: "A person reviews and merges", code: `${FACTS.owner} · no agent approves or merges`, tone: "green" as Tone },
    ];
  const r = rail(c, steps, inv.end + 46, 72, 10);
  const body = `
${eyebrow(c, claude ? "CLAUDE ON PURSER · TEST MONEY ONLY" : "FOR CODING AGENTS · TEST MONEY ONLY", claude ? "How Claude works on this repository" : "How an agent works on Purser")}
${halo((124 + r.end) / 2, 360)}
${label(c, 112, claude ? "WHERE CLAUDE RUNS" : "WHAT THE REPOSITORY GIVES YOU")}
${g.svg}
${label(c, g.end + 34, `THE ${INVARIANTS[page].length} INVARIANTS IT NEVER WEAKENS`)}
${inv.svg}
${label(c, inv.end + 34, "THEN, TO MAIN")}
${r.svg}
${foot(c, r.end + 34, "A change to the money path comes with a test of the refusal.")}`;
  return frame(c, 640, r.end + 58, aiWorkAlt(page, true), body);
}

export function aiWorkAlt(page: "CLAUDE.md" | "AGENTS.md", long = false): string {
  const inv = INVARIANTS[page].map((v, i) => `${i + 1}, ${v.short}`).join("; ");
  if (page === "CLAUDE.md") {
    const short = `How Claude works on Purser: @claude, the weekly AI security audit, the AI review of each pull request and the money-path-reviewer agent; the ${INVARIANTS[page].length} money-path invariants it never weakens; the checks before a push; a person reviews and merges (animated)`;
    return long ? `How Claude works on this repository. Where Claude runs: @claude in issues and pull requests, for ${FACTS.mention.join(", ")} only; the weekly AI security audit, ${FACTS.audit}, read-only; the AI security review of each pull request from the repository's own branches, not Dependabot's; the money-path-reviewer agent, which refuses to pass a change that weakens an invariant. The ${INVARIANTS[page].length} invariants it never weakens: ${inv}. Then, to main: 1, its own branch and a pull request, never a push to main; 2, the checks before a push, npm ci, tsc --noEmit, lint and the touched tests; 3, a person, ${FACTS.owner}, reviews and merges; the AI drafts and never merges. A change to the money path comes with a test of the refusal. Test money only.` : short;
  }
  const short = `How a coding agent works on Purser: the MCP server for the demo company, the slash commands and the money-path-reviewer; the ${INVARIANTS[page].length} money-path invariants it never weakens; set up and check, regenerate the pages, a person reviews and merges (animated)`;
  return long ? `How a coding agent works on Purser. What the repository gives you: .mcp.json with purser-demo, ${FACTS.mcpReadTools} read tools and no key; ${FACTS.commands} slash commands, /verify-money-path and 3 more; the money-path-reviewer agent, which refuses to pass a weakening; Claude also runs here, as @claude, the weekly audit and the pull request review. The ${INVARIANTS[page].length} invariants it never weakens: ${inv}. Then, to main: 1, set up and check, npm ci, tsc --noEmit, lint and the touched tests; 2, regenerate what a page reads, proof:index, cloud:ask-pack and the page pictures; 3, a person, ${FACTS.owner}, reviews and merges; no agent approves or merges. A change to the money path comes with a test of the refusal. Test money only.` : short;
}

// ---------------------------------------------------------------- CHANGELOG.md

export const releaseName = (v: readonly string[]) => v.join(" – ");

export function changelogSvg(theme: Theme): string {
  const c = C[theme], top = 104, h = 48, gap = 8;
  const max = Math.max(...RELEASES.map((r) => r.prs ?? 0));
  const y = (i: number) => top + i * (h + gap);
  const r0 = y(0) + h / 2, r1 = y(RELEASES.length - 1) + h / 2;
  const rows = RELEASES.map((r, i) => {
    const yy = y(i), last = i === RELEASES.length - 1, col = last ? c.ok : c.accent;
    const bar = r.prs === undefined
      ? mono(c, 262, yy + 29, "patches · counted in v1.6.0's notes", c.faint, 12, 500)
      : `<rect x="262" y="${yy + 12}" width="${Math.max(6, Math.round((r.prs / max) * 250))}" height="10" rx="5" fill="${col}"${last ? "" : ' opacity=".8"'}/>` +
        // 13 Dec 2026: no "since" line under each bar, so the picture stays under 16 KB with v2.0.0 (the notes say it).
        `<text x="596" y="${yy + 22}" text-anchor="end" font-family="${MONO}" font-size="14" font-weight="800" fill="${col}">${r.prs}</text>`;
    return `<rect x="${X + 24}" y="${yy}" width="${610 - X - 24}" height="${h}" rx="12" fill="${c.card}" stroke="${last ? col : c.line}"${last ? ' stroke-opacity=".5"' : ""}/>` +
      (last ? `<circle class="ping" cx="${X}" cy="${yy + h / 2}" r="9" fill="${col}"/>` : "") +
      `<circle cx="${X}" cy="${yy + h / 2}" r="6" fill="${c.card2}" stroke="${col}" stroke-width="2"/>` +
      `<text x="${X + 38}" y="${yy + 21}" font-family="${FONT}" font-size="15" font-weight="800" fill="${last ? col : c.title}">${esc(releaseName(r.versions))}</text>` +
      mono(c, X + 38, yy + 39, chipDate(r.date), c.faint, 11.5, 600) + bar;
  }).join("");
  const end = y(RELEASES.length - 1) + h, nb = end + 18;
  const body = `
${eyebrow(c, "RELEASES · NOVEMBER 2026 TO JANUARY 2027", "The pull requests in each release")}
${halo((top + end) / 2, 300)}
<text x="596" y="${top - 7}" text-anchor="end" font-family="${MONO}" font-size="11" font-weight="700" letter-spacing="1.5" fill="${c.faint}">PULL REQUESTS</text>
<path d="M${X} ${r0} V${r1}" stroke="url(#rl)" stroke-width="2.4" opacity=".35"/>
<path class="rail" d="M${X} ${r0} V${r1}" stroke="url(#rl)" stroke-width="2.4"/>
<circle class="pkt" r="5" fill="${c.ok}" style="offset-path:path('M${X} ${r0} V${r1}')"/>
${rows}
${note(c, nb, "log", `Below: every pull request since ${RELEASES.at(-1)!.since}`, "npm run changelog · from git, by merge title", "green")}
${foot(c, nb + 90, "Counts: each release's notes · dates: ROADMAP.md · test money only")}`;
  return frame(c, 640, nb + 112, `${CHANGELOG_ALT_LONG}`, body);
}

const CHANGELOG_ALT_LONG = `Each release, its date, its notes' pull requests since the tag named: ${RELEASES.map((r) => `${releaseName(r.versions)}, ${r.date}: ${r.prs === undefined ? "patches counted in v1.6.0's notes" : `${r.prs} since ${r.since}`}`).join("; ")}. Below: every pull request since ${RELEASES.at(-1)!.since} (npm run changelog). Test money only.`;
export const CHANGELOG_ALT = `The releases from ${RELEASES[0]!.versions[0]} to ${RELEASES.at(-1)!.versions[0]} (${RELEASES.at(-1)!.date}), each with its date and the pull requests its notes count; below, every pull request since ${RELEASES.at(-1)!.since} (animated)`;

// ---------------------------------------------------------------- CONTRIBUTING.md

export function contributingSvg(theme: Theme): string {
  const c = C[theme], chk = FACTS.requiredChecks;
  const r = rail(c, [
    { n: "1", ic: "flow", title: "Fork or branch", code: "one topic per pull request · never push to main" },
    { n: "2", ic: "shield", title: "Run the checks", code: "npm ci · typecheck · lint · npm test" },
    { n: "3", ic: "doc", title: "Open a pull request", code: "the template filled in · commits signed off" },
    { n: "4", ic: "bolt", title: `CI: ${chk.length} required checks`, code: `${chk.slice(0, 5).join(" · ")} …` },
    { n: "5", ic: "ai", title: "AI security review", code: "own branches, not Dependabot · no key: skipped" },
    { n: "6", ic: "face", title: "A person reviews and merges", code: `${FACTS.owner} · squash or merge commit`, tone: "green" },
  ], 104, 72, 10);
  const nb = r.end + 18;
  const body = `
${eyebrow(c, "CONTRIBUTING · TEST MONEY ONLY", "From your branch to main")}
${halo((104 + r.end) / 2, 300)}
${r.svg}
${note(c, nb, "bank", "Money as integer cents", "a two-decimal string in terms and logs, never a float")}
${note(c, nb + 74, "shield", "A money path also tests the refusal", "the wrong amount, the wrong payee, the changed cent", "red")}
${foot(c, nb + 164, "A bug fix comes with a regression test · tests never use the network")}`;
  return frame(c, 640, nb + 186, `From your branch to main: 1, fork or branch, one topic per pull request, never a push to main; 2, run the checks, npm ci, typecheck, lint and npm test; 3, open a pull request with the template filled in and every commit signed off; 4, CI runs the ${chk.length} checks the ruleset on main requires (${chk.join(", ")}); 5, the AI security review, on pull requests from the repository's own branches except Dependabot's, skipped while the key is not set; 6, a person, ${FACTS.owner}, reviews and merges, by squash or merge commit. Money as integer cents, a two-decimal string in terms and logs, never a float. A money path also tests the refusal: the wrong amount, the wrong payee, the changed cent. A bug fix comes with a regression test; tests never use the network.`, body);
}

// ---------------------------------------------------------------- SUPPORT.md

export function supportSvg(theme: Theme): string {
  const c = C[theme], d = FACTS.ackDays;
  const r = rail(c, [
    { n: "1", ic: "doc", title: "A bug", code: "a GitHub issue, bug template · best effort" },
    { n: "2", ic: "flow", title: "A feature or a change", code: "an issue first, before any code · best effort" },
    { n: "3", ic: "chat", title: "A question", code: "GitHub Discussions · best effort" },
    { n: "4", ic: "lock", title: "A vulnerability", code: `privately, SECURITY.md · within ${d} working days`, tone: "red" },
    { n: "5", ic: "shield", title: "A conduct problem", code: `privately · acknowledged within ${d} working days`, tone: "red" },
  ], 104, 72, 10);
  const nb = r.end + 18;
  const body = `
${eyebrow(c, "SUPPORT · ONE MAINTAINER · BEST EFFORT", "Where to ask, and what comes back")}
${halo((104 + r.end) / 2, 280)}
${r.svg}
${note(c, nb, "bank", "Real money: out of scope", "only test money has moved · docs/go-live.md lists the rest", "red")}
${foot(c, nb + 90, "No paid support and no service-level agreement · test money only")}`;
  return frame(c, 640, nb + 112, `Where to ask about Purser, and what comes back: 1, a bug, a GitHub issue with the bug template, answered on a best-effort basis; 2, a feature or a change, an issue first, before any code, best effort; 3, a question, GitHub Discussions, best effort; 4, a vulnerability, privately as SECURITY.md says, acknowledged within ${d} working days; 5, a conduct problem, privately, acknowledged within ${d} working days. Real money is out of scope: only test money has moved, and docs/go-live.md lists what would be needed first. No paid support and no service-level agreement.`, body);
}

// ---------------------------------------------------------------- CODE_OF_CONDUCT.md

export function conductSvg(theme: Theme): string {
  const c = C[theme], top = 104;
  const head = note(c, top, "lock", "Report privately, never in public", "Report content, or a private message via /privacy", "red");
  const r = rail(c, [
    { n: "1", ic: "doc", title: "Received", code: "Report content or a private message · any time" },
    { n: "2", ic: "chat", title: "Acknowledged", code: `within ${FACTS.ackDays} working days` },
    { n: "3", ic: "lock", title: "Looked into, in private", code: "your name not shared without your consent" },
    { n: "4", ic: "shield", title: "Decision, in writing", code: `no violation, or one of ${FACTS.rungs} rungs: warning … ban` },
    { n: "5", ic: "flow", title: "Appeal", code: `in writing, within ${FACTS.appealDays} days of the decision`, tone: "green" },
  ], top + 90, 72, 10);
  const nb = r.end + 18;
  const body = `
${eyebrow(c, "CODE OF CONDUCT · CONTRIBUTOR COVENANT 3.0", "How a report is handled")}
${halo((top + r.end) / 2, 280)}
<path class="in" d="M${X} ${top + 62} V${top + 90 + 36}" stroke="${c.bad}" stroke-width="2" opacity=".7"/>
${head}
${r.svg}
${note(c, nb, "face", "One moderator today: the maintainer", "a report about the maintainer: GitHub Support")}
${foot(c, nb + 90, "A vulnerability goes to SECURITY.md; a bug or a question to SUPPORT.md")}`;
  return frame(c, 640, nb + 112, `How a code of conduct report is handled: report privately, never in public, through GitHub's Report content or a private message through the contact route on /privacy; 1, received, any time; 2, acknowledged within ${FACTS.ackDays} working days; 3, looked into in private, the reporter's name not shared with the person reported without consent; 4, a decision in writing, no violation or one of the ladder's ${FACTS.rungs} rungs, from a warning to a permanent ban; 5, an appeal in writing within ${FACTS.appealDays} days of the decision. One moderator today, the maintainer; a report about the maintainer can go to GitHub Support. A vulnerability goes to SECURITY.md, a bug or a question to SUPPORT.md.`, body);
}

// ---------------------------------------------------------------- headers and pages

const money = (to: string) => badge("money", "test only", "d97706", "Money: test only, sandbox and testnet", to);
const json = <T>(p: string) => JSON.parse(readFileSync(p, "utf8")) as T;

/** The compact header CLAUDE.md and AGENTS.md open with: the mark, badges and jump links, no second title (the page's
 *  own first heading follows the picture, unchanged). */
export function compactHeader(page: string, badges: readonly string[], jumps: readonly (readonly [string, string])[]): string {
  return pageHeader(page, "", "", badges, jumps as [string, string][]).replace("\n# \n\n****\n", "");
}

/** CLAUDE.md's badges keep the look they had (22 Dec 2026): its text, badges included, changes only by a person's hand. */
const claudeBadge = (label: string, message: string, color: string, alt: string, href: string) =>
  badge(label, message, color, alt, href).replace(/-[0-9a-f]{6}\?style=flat-square&labelColor=[0-9a-f]{6}/, `-${color}?style=flat-square&labelColor=1f2937`);
const CLAUDE_CI = CI_BADGE.replace(/https:\/\/img\.shields\.io\/[^)]*/, "https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main");

interface Page { page: string; slug: string; draw: (t: Theme) => string; alt: string; top?: () => string }

/** The pages, each with its header (built when called: the record badges read their record then), picture and alt. */
export const PAGES: readonly Page[] = [
  {
    page: "CLAUDE.md", slug: "claude", draw: (t) => aiWorkSvg(t, "CLAUDE.md"), alt: aiWorkAlt("CLAUDE.md"),
    top: () => compactHeader("CLAUDE.md", [
      CLAUDE_CI,
      claudeBadge("money path", `${INVARIANTS["CLAUDE.md"].length} invariants`, "be123c", `The money path: ${INVARIANTS["CLAUDE.md"].length} invariants Claude never weakens`, "#never-weaken-these-the-money-path"),
      claudeBadge("@claude", FACTS.mention.join(" · "), "5996f9", `@claude: ${FACTS.mention.join(", ")} only`, "docs/ai-engineering.md#claude-in-issues-and-pull-requests"),
      claudeBadge("merges", "a person, never an AI", "15803d", "Merges: a person, never an AI", "GOVERNANCE.md#the-model-a-single-maintainer"),
      claudeBadge("money", "test only", "d97706", "Money: test only, sandbox and testnet", "#what-purser-is"),
    ], [["What Purser is", "#what-purser-is"], ["The money path", "#never-weaken-these-the-money-path"], ["Checks", "#checks-to-run-before-you-push"], ["How changes land", "#how-changes-land"]]),
  },
  {
    page: "AGENTS.md", slug: "agents", draw: (t) => aiWorkSvg(t, "AGENTS.md"), alt: aiWorkAlt("AGENTS.md"),
    top: () => compactHeader("AGENTS.md", [
      CI_BADGE,
      badge("money path", `${INVARIANTS["AGENTS.md"].length} invariants`, "be123c", `The money path: ${INVARIANTS["AGENTS.md"].length} invariants no agent weakens`, "#never-weaken-the-money-path"),
      badge("MCP", `purser-demo · ${FACTS.mcpReadTools} read tools`, "5996f9", `MCP: purser-demo, ${FACTS.mcpReadTools} read tools, cannot approve or pay`, "#tools-in-this-repository"),
      badge("approve", "no agent", "f43f5e", "Approve: no agent; only the CFO's passkey", "#never-weaken-the-money-path"),
      money("#agentsmd"),
    ], [["Set up and check", "#set-up-and-check"], ["The money path", "#never-weaken-the-money-path"], ["Tools", "#tools-in-this-repository"]]),
  },
  { page: "CHANGELOG.md", slug: "changelog", draw: changelogSvg, alt: CHANGELOG_ALT },
  {
    page: "CONTRIBUTING.md", slug: "contributing", draw: contributingSvg,
    alt: `From your branch to main: the checks, a pull request, CI's ${FACTS.requiredChecks.length} required checks, the AI security review where it runs, a person reviews and merges; money as integer cents, and a money path tests the refusal (animated)`,
    top: () => {
      const t = json<{ passed: number }>(FACTS.tests), cov = json<{ label: string; message: string }>(FACTS.coverage);
      return pageHeader("CONTRIBUTING.md", "Contributing", "How to make a change to Purser that gets merged: run it, find your way, keep the rules, bring the tests, sign off.", [
        CI_BADGE,
        badge("tests, last full run", `${t.passed} passing`, "15803d", `Tests: ${t.passed} passing in the last full run (docs/assets/test-summary.json)`, FACTS.tests),
        badge(cov.label, cov.message, "15803d", `Coverage: ${cov.message} (docs/badges/coverage.json)`, "docs/evidence/coverage.md"),
        badge("required checks", `${FACTS.requiredChecks.length} on main`, "2563eb", `Required checks on main: ${FACTS.requiredChecks.length}`, "GOVERNANCE.md#how-a-change-is-proposed-reviewed-and-merged"),
        badge("sign-off", "DCO 1.1, advisory", "475569", "Sign-off: DCO 1.1, advisory", "#sign-off-developer-certificate-of-origin"),
        money("#the-rules-this-repository-keeps"),
      ], [["First 5 minutes", "#your-first-five-minutes"], ["Before you open a PR", "#before-you-open-a-pull-request"], ["The rules", "#the-rules-this-repository-keeps"], ["Style", "#coding-style"], ["Tests", "#tests-come-with-the-change"], ["Review", "#code-review"]]);
    },
  },
  {
    page: "SUPPORT.md", slug: "support", draw: supportSvg,
    alt: `Where to ask: a bug or a feature in a GitHub issue, a question in Discussions, best effort; a vulnerability or a conduct problem privately, acknowledged within ${FACTS.ackDays} working days; real money out of scope (animated)`,
    top: () => pageHeader("SUPPORT.md", "Getting help", "Where to ask about Purser, what to expect back, and what is out of scope.", [
      badge("bugs and ideas", "GitHub issues", "2563eb", "Bugs and ideas: GitHub issues", "https://github.com/agamemnon-coder/x402-business-agents/issues/new/choose"),
      badge("questions", "GitHub Discussions", "2563eb", "Questions: GitHub Discussions", "https://github.com/agamemnon-coder/x402-business-agents/discussions"),
      badge("vulnerabilities", "privately", "be123c", "Vulnerabilities: privately", "SECURITY.md"),
      badge("acknowledged", `within ${FACTS.ackDays} working days`, "15803d", `Security and conduct reports: acknowledged within ${FACTS.ackDays} working days`, "#what-to-expect"),
      badge("support", "best effort, one maintainer", "475569", "Support: best effort, one maintainer", "#what-to-expect"),
      money("README.md#built-with"),
    ], [["Read first", "#read-first"], ["Where to ask", "#where-to-ask"], ["What to expect", "#what-to-expect"], ["Contributing", "CONTRIBUTING.md"], ["Security", "SECURITY.md"]]),
  },
  {
    page: "CODE_OF_CONDUCT.md", slug: "code-of-conduct", draw: conductSvg,
    alt: `How a report is handled: privately, never in public; received, acknowledged within ${FACTS.ackDays} working days, looked into in private, a decision in writing, an appeal within ${FACTS.appealDays} days (animated)`,
    top: () => pageHeader("CODE_OF_CONDUCT.md", "Contributor Covenant 3.0 Code of Conduct", "How everyone who takes part in Purser behaves, and how to report a problem in private.", [
      badge("Contributor Covenant", "3.0", "2563eb", "Contributor Covenant: 3.0", "https://www.contributor-covenant.org/version/3/0/"),
      badge("report", "privately", "be123c", "Report: privately", "#reporting-an-issue"),
      badge("acknowledged", `within ${FACTS.ackDays} working days`, "15803d", `Acknowledged: within ${FACTS.ackDays} working days`, "#how-a-report-is-handled"),
      badge("appeal", `within ${FACTS.appealDays} days`, "2563eb", `Appeal: within ${FACTS.appealDays} days of the decision`, "#how-a-report-is-handled"),
      badge("moderators", "1, a second wanted", "475569", "Moderators: 1, a second wanted", "GOVERNANCE.md#how-a-second-maintainer-joins"),
      badge("licence", "CC BY-SA 4.0", "2563eb", "Licence: CC BY-SA 4.0", "LICENSES/CC-BY-SA-4.0.txt"),
    ], [["Pledge", "#our-pledge"], ["Behaviors", "#encouraged-behaviors"], ["Report", "#reporting-an-issue"], ["How a report is handled", "#how-a-report-is-handled"], ["Repairing harm", "#addressing-and-repairing-harm"], ["Scope", "#scope"]]),
  },
];

/** Where each page shows its picture: on the line two below this one (the header's last line, then a blank line). */
export const AFTER = "</div>";

export function projectSvgs(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of PAGES) for (const t of ["dark", "light"] as const) out[pageFile(p.slug, t)] = p.draw(t);
  return out;
}

/** A page's top: its header, then its picture (CHANGELOG.md's is scripts/changelog.ts's). */
export function pageTop(p: Page): string {
  if (!p.top) throw new Error(`${p.page}: its header is written by its own generator`);
  return `${p.top()}\n\n${pagePicture(p.slug, ".", p.alt)}`;
}

/** A page with its top put in place of what it opened with: a centred header (and the picture under it), or nothing
 *  (CLAUDE.md and AGENTS.md: the top goes above the first heading, and every line after stays as it was). */
export function withTop(md: string, p: Page): string {
  const rest = md.startsWith('<div align="center">') ? md.slice(md.indexOf(`\n${AFTER}\n`) + AFTER.length + 2).replace(/^\n*<picture>[^\n]*\n/, "") : md;
  return `${pageTop(p)}\n\n${rest.replace(/^\n+/, "")}`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  mkdirSync("docs/assets/pages", { recursive: true });
  for (const [f, s] of Object.entries(projectSvgs())) { writeFileSync(f, s); console.log(`${f}: ${Buffer.byteLength(s)} bytes`); }
  for (const p of PAGES) if (p.top) writeFileSync(p.page, withTop(readFileSync(p.page, "utf8"), p));
}
