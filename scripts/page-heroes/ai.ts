// docs/ai-engineering.md's header and picture (2 December 2026, owner: the repository itself an AI-native engineering
// ecosystem around Claude, "AI is the core and the future; it finds more than a human eye"). One page shows both places
// Claude works: in the product (the agents propose, the MCP server reads, the hostile model and the red team attack,
// the held-out evals measure) and around the code (the security review on every pull request, @claude, the weekly
// audit, beside CodeQL and Semgrep), with people deciding in the middle: the CFO signs the money, a maintainer merges
// the code. Drawn with the shared kit (scripts/page-kit.ts), dark and light, 640 wide for a phone; every name and
// figure in it is in FACTS, which test/ai-engineering.test.ts holds to the workflows and the code.
// `npx tsx scripts/page-heroes/ai.ts` writes the pictures and puts the header and picture at the top of the page.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { C, CI_BADGE, esc, FONT, MONO, badge, eyebrow, frame, icon, mono, pageFile, pageHeader, pagePicture, type Pal, type Theme, type Tone } from "../page-kit.js";

export const PAGE = "docs/ai-engineering.md";
export const SLUG = "ai-engineering";

/** What the page and its picture state; test/ai-engineering.test.ts reads each from the workflows and the code. */
export const FACTS = {
  model: "claude-opus-5-5",
  envName: "KIT11_ANTHROPIC_API_KEY",
  /** The payables agents under src/ap (read.ts, checkerAgent.ts, coderAgent.ts, payerAgent.ts). */
  payablesAgents: ["Reader", "Checker", "Coder", "Payer"],
  /** .github/workflows/claude.yml: who may start @claude (the event's author_association), its turns and minutes. */
  mention: { workflow: ".github/workflows/claude.yml", action: "anthropics/claude-code-action", associations: ["OWNER", "MEMBER", "COLLABORATOR"], turns: 40, minutes: 30, app: "https://github.com/apps/claude" },
  /** .github/workflows/claude-security-audit.yml: when it runs, its code scanning category, its turns and minutes, its tools. */
  audit: { workflow: ".github/workflows/claude-security-audit.yml", action: "anthropics/claude-code-action", cron: "23 5 * * 1", category: "claude-security-audit", turns: 50, minutes: 40, tools: ["Read", "Grep", "Glob"] },
  /** .github/workflows/claude-security-review.yml: since 4 December 2026 the same action as @claude and the audit (the
   *  third-party claude-code-security-review it replaced pinged a retired model and dropped its false-positive filter),
   *  its turns and minutes, its tools. */
  review: { workflow: ".github/workflows/claude-security-review.yml", action: "anthropics/claude-code-action", turns: 30, minutes: 30, tools: ["Read", "Grep", "Glob", "git diff", "git log"] },
  /** .github/workflows/redteam-weekly.yml: the weekly red team's day. */
  redteam: { workflow: ".github/workflows/redteam-weekly.yml", cron: "41 3 * * 6" },
} as const;

type Card = { n: string; ic: string; title: string; code: string; tone?: Tone };

export const PRODUCT: Card[] = [
  { n: "1", ic: "ai", title: "Agents propose, code checks", code: `${FACTS.payablesAgents.join(" · ")} (src/ap)` },
  { n: "2", ic: "plug", title: "The MCP server reads the books", code: "any MCP client · cannot approve or pay" },
  { n: "3", ic: "shield", title: "A hostile model, on every change", code: "a script in Claude's place · code refuses", tone: "red" },
  { n: "4", ic: "bolt", title: "Red team and held-out evals", code: "Opus attacks weekly · each kept as a test" },
];
export const AROUND: Card[] = [
  { n: "5", ic: "api", title: "Security review on every PR", code: "claude-code-action · read-only · own branches" },
  { n: "6", ic: "chat", title: "@claude in issues and PRs", code: `${FACTS.mention.associations.join(" · ")} only` },
  { n: "7", ic: "log", title: "A weekly AI security audit", code: "read-only · to code scanning, not public" },
  { n: "8", ic: "shield", title: "CodeQL, Semgrep, OSV, gitleaks", code: "the pattern scanners beside the model" },
];
export const MIDDLE = { title: "People decide", code: "the CFO signs the money · a maintainer merges" } as const;

/** "claude-opus-5-5" → "Claude Opus 5.5". */
export const modelName = (id: string) => id.replace(/^claude-([a-z]+)-(\d+)-(\d+)$/, (_, f: string, a: string, b: string) => `Claude ${f[0]!.toUpperCase()}${f.slice(1)} ${a}.${b}`);

const X = 52, CX = 88, W = 522, H = 64, GAP = 10;

function cards(c: Pal, list: Card[], top: number): string {
  const col = (t?: Tone) => (t === "green" ? c.ok : t === "red" ? c.bad : c.accent);
  return list.map((s, i) => {
    const y = top + i * (H + GAP), k = col(s.tone), lit = s.tone === "red";
    return `<g filter="url(#sh)"><rect x="${CX}" y="${y}" width="${W}" height="${H}" rx="16" fill="${c.card}" stroke="${lit ? k : c.line}" stroke-opacity="${lit ? 0.45 : 1}" stroke-width="1.3"/></g>` +
      icon(s.ic, CX + 14, y + 12, 40, s.tone ?? "blue") +
      `<text x="${CX + 68}" y="${y + 27}" font-family="${FONT}" font-size="16.5" font-weight="800" fill="${c.title}">${esc(s.title)}</text>` +
      mono(c, CX + 68, y + 48, s.code, k, 12.5, 600) +
      `<circle cx="${X}" cy="${y + H / 2}" r="14" fill="${c.card2}" stroke="${k}" stroke-width="2"/>` +
      `<text x="${X}" y="${y + H / 2 + 5}" text-anchor="middle" font-family="${MONO}" font-size="13.5" font-weight="800" fill="${k}">${esc(s.n)}</text>`;
  }).join("");
}

const group = (c: Pal, y: number, text: string) =>
  `<text x="${CX}" y="${y}" font-family="${MONO}" font-size="12" font-weight="800" letter-spacing="2" fill="${c.accent}">${esc(text)}</text>` +
  `<path d="M${CX + text.length * 9.6 + 8} ${y - 4} H610" stroke="${c.line}" stroke-width="1.2"/>`;

/** The picture: the product's AI above, the AI around the code below, people deciding in the middle. */
export function aiSvg(theme: Theme): string {
  const c = C[theme];
  const top1 = 128, end1 = top1 + PRODUCT.length * (H + GAP) - GAP;
  const midY = end1 + 22, midH = 60;
  const top2 = midY + midH + 46, end2 = top2 + AROUND.length * (H + GAP) - GAP;
  const r0 = top1 + H / 2, r1 = end2 - H / 2;
  const body = `
${eyebrow(c, `AI ENGINEERING · ${modelName(FACTS.model).toUpperCase()}`, "Claude in the product and around the code")}
<ellipse class="halo" cx="330" cy="${midY + midH / 2}" rx="320" ry="300" fill="url(#h)"/>
${group(c, top1 - 14, "IN THE PRODUCT")}
<path d="M${X} ${r0} V${midY}" stroke="${c.accent}" stroke-width="2.4" opacity=".3"/>
<path class="rail" d="M${X} ${r0} V${midY}" stroke="${c.accent}" stroke-width="2.4"/>
<path d="M${X} ${r1} V${midY + midH}" stroke="${c.accent}" stroke-width="2.4" opacity=".3"/>
<path class="rail" d="M${X} ${r1} V${midY + midH}" stroke="${c.accent}" stroke-width="2.4"/>
<circle class="pkt" r="5.5" fill="${c.ok}" style="offset-path:path('M${X} ${r0} V${midY}')"/>
<circle class="pkt" r="5.5" fill="${c.ok}" style="offset-path:path('M${X} ${r1} V${midY + midH}');animation-delay:-3s"/>
${cards(c, PRODUCT, top1)}
<g filter="url(#sh)"><rect x="30" y="${midY}" width="580" height="${midH}" rx="16" fill="${c.okSoft}" stroke="${c.ok}" stroke-opacity=".55" stroke-width="1.4"/></g>
<rect x="30" y="${midY}" width="580" height="${midH}" rx="16" fill="${c.card}" opacity=".55"/>
${icon("face", 34, midY + 11, 38, "green")}
<circle class="ping" cx="53" cy="${midY + 30}" r="18" fill="none" stroke="${c.ok}" stroke-width="1.6"/>
<text x="${CX}" y="${midY + 26}" font-family="${FONT}" font-size="16.5" font-weight="800" fill="${c.title}">${esc(MIDDLE.title)}</text>
${mono(c, CX, midY + 46, MIDDLE.code, c.ok, 12.5, 600)}
<text class="lock" x="594" y="${midY + 36}" text-anchor="end" font-family="${MONO}" font-size="12" font-weight="800" fill="${c.ok}">AI ADVISES</text>
${group(c, top2 - 14, "AROUND THE CODE")}
${cards(c, AROUND, top2)}
<text x="30" y="${end2 + 34}" font-family="${FONT}" font-size="13" fill="${c.sub}">${esc("Forks never reach a model · the key is a repository secret · test money only")}</text>`;
  return frame(c, 640, end2 + 58, ALT, body);
}

export const ALT = `Claude in the product and around the code. In the product: 1, agents propose and code checks (${FACTS.payablesAgents.join(", ")}, under src/ap); 2, the MCP server reads the books for any MCP client and cannot approve or pay; 3, a hostile model, a script in Claude's place, on every change, and code refuses its calls; 4, the red team, Claude Opus attacking weekly with each attack kept as a test, and held-out evals. In the middle, people decide: the CFO signs the money and a maintainer merges the code; the AI advises. Around the code: 5, Claude's security review on every pull request from the repository's own branches, read-only, through ${FACTS.review.action}; 6, @claude in issues and pull requests, for ${FACTS.mention.associations.join(", ")} only; 7, a weekly read-only AI security audit whose findings go to code scanning (category ${FACTS.audit.category}), for people with write access only; 8, CodeQL, Semgrep, OSV-Scanner and gitleaks beside the model. Forks never reach a model, the key is a repository secret, test money only.`;

/** The pictures this script draws: the page's dark and light SVG. */
export const aiSvgs = (): Record<string, string> => ({ [pageFile(SLUG, "dark")]: aiSvg("dark"), [pageFile(SLUG, "light")]: aiSvg("light") });

/** The page's top: the centred header, then its picture. */
export const HEADER = pageHeader(PAGE, "AI engineering: Claude in the product and around the code",
  "Where Claude works in Purser and in this repository, what each part may do, and its limits: the AI advises, people sign the money and merge the code.",
  [CI_BADGE,
    "[![claude-security-review](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/claude-security-review.yml/badge.svg)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/claude-security-review.yml)",
    badge("model", FACTS.model, "d97757", `Model: ${FACTS.model}`, "#the-ai-around-the-code"),
    badge("@claude", FACTS.mention.associations.join(" · "), "5996f9", `@claude: ${FACTS.mention.associations.join(", ")} only`, "#claude-in-issues-and-pull-requests"),
    badge("weekly audit", "read-only · code scanning", "0ea5e9", "The weekly AI security audit: read-only, findings to code scanning", "#the-weekly-ai-security-audit"),
    badge("money", "test only", "f59e0b", "Test money only", "../README.md#built-with")],
  [["In the product", "#the-ai-in-the-product"], ["Around the code", "#the-ai-around-the-code"], ["@claude", "#claude-in-issues-and-pull-requests"], ["Weekly audit", "#the-weekly-ai-security-audit"], ["Limits", "#the-limits-said-plainly"], ["Set up", "#what-the-owner-sets-up-once"]]);
export const TOP = `${HEADER}\n\n${pagePicture(SLUG, dirname(PAGE), ALT)}`;

/** The page with its top put in place of what it opened with (the header and picture, or nothing yet). */
export function withTop(md: string): string {
  let rest = md;
  if (md.startsWith('<div align="center">')) {
    const end = md.indexOf("\n</div>\n");
    rest = md.slice(end + "\n</div>\n".length).replace(/^\n*<picture>[^\n]*\n/, "");
  }
  return `${TOP}\n\n${rest.replace(/^\n+/, "")}`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [f, s] of Object.entries(aiSvgs())) {
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, s);
    console.log(`${f}: ${Buffer.byteLength(s)} bytes`);
  }
  writeFileSync(PAGE, withTop(readFileSync(PAGE, "utf8")));
}
