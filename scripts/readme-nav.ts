// The README's contents (1 December 2026, owner: "a contents page that takes you everywhere"): seven chapters, each
// linked to its place, with a few of its points by short name. 2 Dec 2026 (review: on a laptop Ctrl+F and GitHub's
// Outline do not read pictures): a "Contents" heading and one numbered line per chapter, as text.
// 4 Dec 2026 (owner, looking at the README on GitHub: "remove the visual Contents navigation, put the Purser Security
// visual there instead"): the chapter banners and their header (docs/assets/readme/nav-*.svg) are gone, with the code
// that drew them; the text contents stays. `npx tsx scripts/readme-nav.ts` prints the README block;
// test/readme-nav.test.ts holds the README to the block and every link to a target that exists.

/** `short`: the point's name in the text contents, for the few each chapter names there. */
export interface NavPoint { label: string; href: string; short?: string }
export interface NavChapter { slug: string; title: string; points: NavPoint[] }

const SITE = "https://kit11.max-31b.workers.dev";

export const NAV_CHAPTERS: NavChapter[] = [
  // 10 Dec 2026 (owner: a "Start a pilot" line first converts better for CFOs and the press than "For judges").
  { slug: "pilot", title: "Start a pilot", points: [
    { label: "Request a pilot key", short: "request a pilot key", href: `${SITE}/business` },
    { label: "The pilot guide", short: "pilot guide", href: "docs/pilot/guide.md" },
    { label: "The sandbox: test money, real checks", short: "sandbox", href: "docs/pilot/sandbox.md" },
    { label: "Onboarding checklist", short: "onboarding", href: "docs/pilot/onboarding-checklist.md" },
    { label: "Acceptance and rollback", short: "acceptance", href: "docs/pilot/acceptance-and-rollback.md" },
  ] },
  { slug: "proof", title: "The proof", points: [
    { label: "The proof, in this README", href: "#the-proof" },
    { label: "/proof on the site", short: "/proof", href: `${SITE}/proof` },
    { label: "Zero trust, layer by layer", short: "zero trust", href: "docs/zero-trust.md" },
    { label: "Mutation testing", short: "mutation testing", href: "docs/evidence/mutation-testing.md" },
    { label: "Formal model and proofs", short: "formal proofs", href: "docs/evidence/formal-model.md" },
    { label: "Every run record", short: "run records", href: "docs/runs/" },
    { label: "Every claim and its evidence", href: "docs/claims.md" },
  ] },
  { slug: "how", title: "How it works", points: [
    { label: "The architecture map, in this README", href: "#how-it-works" },
    { label: "How it works in 5 files", short: "5 files", href: "docs/how-it-works.md" },
    { label: "Diagrams", short: "diagrams", href: "docs/diagrams.md" },
    { label: "Who does what", short: "who does what", href: "docs/who-does-what.md" },
    { label: "Controls", short: "controls", href: "docs/controls.md" },
    { label: "Payables", href: "docs/payables.md" },
  ] },
  { slug: "try", title: "Try it", points: [
    { label: "/try, live", short: "/try", href: `${SITE}/try` },
    { label: "Try it in 2 minutes, in this README", href: "#try-it-in-2-minutes" },
    { label: "Run it yourself", short: "run it", href: "docs/run-it.md" },
    { label: "Connect any AI", short: "connect any AI", href: "docs/connect-any-ai.md" },
    { label: "The MCP server", short: "MCP server", href: "docs/mcp.md" },
    { label: "The TypeScript client", short: "TypeScript client", href: "sdk/typescript/README.md" },
  ] },
  { slug: "verify", title: "Verify it yourself", points: [
    { label: "Verify it yourself in 3 commands", href: "#verify-it-yourself-in-3-commands" },
    { label: "How to verify, for judges", short: "for judges", href: "JUDGES.md#how-to-verify-it-yourself" },
    { label: "Verify a release", short: "releases", href: "docs/security/release-verification.md" },
    { label: "Test coverage", short: "coverage", href: "docs/evidence/coverage.md" },
  ] },
  { slug: "judges", title: "For judges", points: [
    { label: "JUDGES.md", href: "JUDGES.md" },
    { label: "What is real, and what is sandbox", short: "real or sandbox", href: "JUDGES.md#what-is-real-and-what-is-sandbox" },
    { label: "What you judged, and what came after", href: "JUDGES.md#what-you-judged-and-what-came-after" },
    { label: "The honest limits", short: "honest limits", href: "JUDGES.md#the-honest-limits" },
    { label: "Airwallex", short: "Airwallex", href: "docs/airwallex.md" },
    { label: "Visa via Airi", short: "Visa", href: "docs/visa-award.md" },
    { label: "Alta (formerly Metal)", short: "Alta", href: "docs/metal-award.md" },
    { label: "Airwallex's governance principles, in code", href: "docs/governance.md" },
  ] },
  { slug: "security", title: "Security", points: [
    { label: "Security policy", href: "SECURITY.md" },
    { label: "The threat model", short: "threat model", href: "docs/security.md" },
    { label: "Post-quantum", short: "post-quantum", href: "docs/security/post-quantum.md" },
    { label: "The red team's learning loop", short: "red team", href: "docs/redteam/learning-loop.md" },
    { label: "OWASP ASVS Level 2", short: "ASVS L2", href: "docs/security/asvs-l2.md" },
    { label: "OpenSSF Best Practices", href: "docs/security/openssf-gold.md" },
    { label: "Before real money", short: "go-live", href: "docs/go-live.md" },
  ] },
  { slug: "project", title: "The project", points: [
    { label: "The business hypothesis", href: "#the-business-hypothesis" },
    { label: "Built with", short: "built with", href: "#built-with" },
    { label: "Enterprise", short: "enterprise", href: "docs/enterprise.md" },
    { label: "Roadmap", short: "roadmap", href: "ROADMAP.md" },
    { label: "Releases and changelog", short: "changelog", href: "CHANGELOG.md" },
    { label: "Governance and contributing", href: "GOVERNANCE.md" },
    { label: "Everything else", short: "more", href: "#more" },
  ] },
];

/** Where a chapter's own link goes: its section in this README when it has one, else its first point. */
export const navHome = (ch: NavChapter): string => (ch.points.find((p) => p.href.startsWith("#")) ?? ch.points[0]!).href;

/** The contents as text: a "Contents" heading and one numbered line per chapter, its title linked to its section, then
 * its few points by their short names. Left-aligned inside the centred top, so the list reads as a list. */
export function navTextMarkdown(): string {
  const lines = NAV_CHAPTERS.map((ch, i) => {
    const home = navHome(ch), pts = ch.points.filter((p) => p.short && p.href !== home);
    return `${i + 1}. **[${ch.title}](${home})**: ${pts.map((p) => `[${p.short}](${p.href})`).join(", ")}`;
  });
  // 11 Dec 2026 (the owner: "the README is far too busy"): the contents folded, one line until it is opened.
  return ['<details><summary><b>Contents</b></summary><div align="left">', "", "## Contents", "", ...lines, "", "</div></details>"].join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) process.stdout.write(`${navTextMarkdown()}\n`);
