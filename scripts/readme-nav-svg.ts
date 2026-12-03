// The README's contents (1 December 2026, owner: "a contents page that takes you everywhere ... chapters you can click
// that unfold into smaller points ... enterprise, high-end fintech grade"): a header strip and seven chapters. Each
// chapter is a <details> whose <summary> is a wide animated banner (its own picture: a chart, the payment pipeline, a
// passkey, a terminal, a checklist, a shield, a release line), and which unfolds into its points, each a link.
// 2 Dec 2026 (owner, on a laptop: "it is not clear that this is the table of contents"): the header titled "Contents",
// and wider than 600 pixels each chapter is one compact line of an index (chapterWideSvg); a phone keeps its banners.
// GitHub shows the banners in an <img>: no script, nothing outside loads, CSS animation that prefers-reduced-motion
// stops. `npx tsx scripts/readme-nav-svg.ts` writes them and prints the README block; test/readme-nav.test.ts holds the
// files to this script, the README to the block, every link to a target that exists, and each figure to its record.
import { readFileSync, writeFileSync } from "node:fs";
import { LAND } from "../src/ui/globe.js";

/** `short`: the point's name in the text contents (navTextMarkdown), for the few each chapter names there. */
export interface NavPoint { label: string; href: string; note: string; short?: string }
export interface NavChapter { slug: string; n: string; title: string; sub: string; fact: string; art: string; points: NavPoint[] }

const SITE = "https://kit11.max-31b.workers.dev";
/** 2 Dec (one set of headline numbers): the proof chapter's figure is the zero-trust report's, in the words Home, /proof,
 * /security and the README's proof strip use; read from the record, never typed. */
const ZT = JSON.parse(readFileSync(new URL("../docs/zero-trust/report.json", import.meta.url), "utf8")) as { attacks_run: number; attacks_stopped: number };
const ATTACKS_FACT = `${ZT.attacks_stopped === ZT.attacks_run ? ZT.attacks_stopped : `${ZT.attacks_stopped} of ${ZT.attacks_run}`} attacks on the payment path stopped`;

export const NAV_CHAPTERS: NavChapter[] = [
  { slug: "proof", n: "01", title: "The proof", sub: "Every figure, with the record it is read from", fact: ATTACKS_FACT, art: "chart", points: [
    { label: "The proof, in this README", href: "#the-proof", note: "the proof strip, the judges' four things, what ran live" },
    { label: "/proof on the site", short: "/proof", href: `${SITE}/proof`, note: "every figure, each opening its record" },
    { label: "Zero trust, layer by layer", short: "zero trust", href: "docs/zero-trust.md", note: "each attack, the layer that stopped it, its test" },
    { label: "Mutation testing", short: "mutation testing", href: "docs/evidence/mutation-testing.md", note: "the tests caught every behaviour-changing mutant" },
    { label: "Formal model and proofs", short: "formal proofs", href: "docs/evidence/formal-model.md", note: "TLA+ states explored, Dafny proofs" },
    { label: "Every run record", short: "run records", href: "docs/runs/", note: "dated, live or simulated, said in each" },
    { label: "Every claim and its evidence", href: "docs/claims.md", note: "what is claimed, where it is shown" },
  ] },
  { slug: "how", n: "02", title: "How it works", sub: "An agent asks, code checks, a person signs, a rail pays", fact: "1 cent changed: refused", art: "pipeline", points: [
    { label: "The architecture map, in this README", href: "#how-it-works", note: "the live map, then one payment, step by step" },
    { label: "How it works in 5 files", short: "5 files", href: "docs/how-it-works.md", note: "the code path of one payment" },
    { label: "Diagrams", short: "diagrams", href: "docs/diagrams.md", note: "the system, the flows, the deployment" },
    { label: "Who does what", short: "who does what", href: "docs/who-does-what.md", note: "the model, the code, the CFO, the rails" },
    { label: "Controls", short: "controls", href: "docs/controls.md", note: "each control, where it is enforced, its test" },
    { label: "Payables", href: "docs/payables.md", note: "invoices in, payments out, the books" },
  ] },
  { slug: "try", n: "03", title: "Try it", sub: "Your own test company: the agent pays, you sign, one cent breaks it", fact: "2 minutes · test money", art: "phone", points: [
    { label: "/try, live", short: "/try", href: `${SITE}/try`, note: "a sandbox company, deleted after 24 hours" },
    { label: "Try it in 2 minutes, in this README", href: "#try-it-in-2-minutes", note: "the clone, the quick start, the SDK" },
    { label: "Run it yourself", short: "run it", href: "docs/run-it.md", note: "locally, against stand-ins or the sandbox" },
    { label: "Connect any AI", short: "connect any AI", href: "docs/connect-any-ai.md", note: "Claude, ChatGPT, Cursor and others" },
    { label: "The MCP server", short: "MCP server", href: "docs/mcp.md", note: "read and propose; never approves or pays" },
    { label: "The TypeScript client", short: "TypeScript client", href: "sdk/typescript/README.md", note: "npm install purser-client" },
  ] },
  { slug: "verify", n: "04", title: "Verify it yourself", sub: "Offline: no keys, no account, no trust in us", fact: "3 commands", art: "terminal", points: [
    { label: "Verify it yourself in 3 commands", href: "#verify-it-yourself-in-3-commands", note: "the receipt, then one cent changed" },
    { label: "How to verify, for judges", short: "for judges", href: "JUDGES.md#how-to-verify-it-yourself", note: "each check, what it proves" },
    { label: "Verify a release", short: "releases", href: "docs/security/release-verification.md", note: "the signed tag, Sigstore, SLSA 3, the reproducible build" },
    { label: "Test coverage", short: "coverage", href: "docs/evidence/coverage.md", note: "statements and branches, per area" },
  ] },
  { slug: "judges", n: "05", title: "For judges", sub: "The 2-minute path, real versus sandbox, the honest limits", fact: "1 page", art: "checklist", points: [
    { label: "JUDGES.md", href: "JUDGES.md", note: "the whole entry on one page" },
    { label: "What is real, and what is sandbox", short: "real or sandbox", href: "JUDGES.md#what-is-real-and-what-is-sandbox", note: "every partner, live or simulated" },
    { label: "What you judged, and what came after", href: "JUDGES.md#what-you-judged-and-what-came-after", note: "the 15 November tag against main" },
    { label: "The honest limits", short: "honest limits", href: "JUDGES.md#the-honest-limits", note: "what is not finished" },
    { label: "Airwallex", short: "Airwallex", href: "docs/airwallex.md", note: "the APIs called, the sandbox runs" },
    { label: "Visa via Airi", short: "Visa", href: "docs/visa-award.md", note: "the agent credential bound to one purchase" },
    { label: "Alta (formerly Metal)", short: "Alta", href: "docs/metal-award.md", note: "the on-chain mandates" },
    { label: "Airwallex's governance principles, in code", href: "docs/governance.md", note: "each principle, its code, its test" },
  ] },
  { slug: "security", n: "06", title: "Security", sub: "Limits in code, passkeys on the exact terms, tested by attack weekly", fact: "Post-quantum · SLSA 3", art: "shield", points: [
    { label: "Security policy", href: "SECURITY.md", note: "how to report, what is in scope" },
    { label: "The threat model", short: "threat model", href: "docs/security.md", note: "who can do what, and what stops them" },
    { label: "Post-quantum", short: "post-quantum", href: "docs/security/post-quantum.md", note: "hybrid signatures and TLS, measured" },
    { label: "The red team's learning loop", short: "red team", href: "docs/redteam/learning-loop.md", note: "every week, new attacks become tests" },
    { label: "OWASP ASVS Level 2", short: "ASVS L2", href: "docs/security/asvs-l2.md", note: "a self-assessment, verdict by verdict" },
    { label: "OpenSSF Best Practices", href: "docs/security/openssf-gold.md", note: "silver held; gold, item by item" },
    { label: "Before real money", short: "go-live", href: "docs/go-live.md", note: "every go-live requirement and where it stands" },
  ] },
  { slug: "project", n: "07", title: "The project", sub: "The business, what it is built with, where it goes, how to join", fact: "v1.7.1 · signed release", art: "releases", points: [
    { label: "The business hypothesis", href: "#the-business-hypothesis", note: "who pays and why" },
    { label: "Built with", short: "built with", href: "#built-with", note: "Airwallex, Visa via Airi, Alta, T:0, Claude" },
    { label: "Enterprise", short: "enterprise", href: "docs/enterprise.md", note: "roles, audit, data, deployment" },
    { label: "Roadmap", short: "roadmap", href: "ROADMAP.md", note: "what comes next" },
    { label: "Releases and changelog", short: "changelog", href: "CHANGELOG.md", note: "every merged change" },
    { label: "Governance and contributing", href: "GOVERNANCE.md", note: "who decides, how a change gets in" },
    { label: "Everything else", short: "more", href: "#more", note: "the full map of the repository" },
  ] },
];

type Theme = "dark" | "light";
// The site's own tokens (src/ui/premium.ts): the near-black ground, glass, the soft blue accent and its glow.
const C = {
  dark: { bg: "#080a12", bg2: "#111522", border: "rgba(168,201,255,.16)", title: "#f5f4ff", sub: "#b6bed0", n: "#98bfff", accent: "#98bfff", accent2: "#b3d0ff", ok: "#3ccf82", chip: "rgba(17,21,34,.75)", chipText: "#d6e5ff", iconBg: "#111a2e", grid: "#2b2e44", term: "#05070d", glow: "#68a1fd", glowOp: ".42", dots: "#9fc2ff", t1: "#edf4ff", t2: "#98bfff" },
  light: { bg: "#f7f6fb", bg2: "#ffffff", border: "rgba(14,11,26,.10)", title: "#0e0b1a", sub: "#57536b", n: "#246bdd", accent: "#2469db", accent2: "#367ef1", ok: "#0b7d43", chip: "rgba(255,255,255,.85)", chipText: "#1e4fa8", iconBg: "#ebf3ff", grid: "#e1e6ef", term: "#0e1424", glow: "#246bdd", glowOp: ".22", dots: "#5292fa", t1: "#367ef1", t2: "#1e59b9" },
} as const;
type Pal = (typeof C)[Theme];

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
const MONO = "ui-monospace,SFMono-Regular,Menlo,monospace";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const st = (stroke: string, width = 2.2, fill = "none") => `fill="${fill}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"`;

/** The picture on the right of a banner, in the box x 600..880, y 14..86; each with its own animation (a-* classes). */
function art(kind: string, c: Pal): string {
  switch (kind) {
    case "chart": {
      const hs = [18, 26, 22, 34, 30, 44, 52];
      const bars = hs.map((h, i) => `<rect class="a-bar" style="animation-delay:${(i * 0.12).toFixed(2)}s" x="${640 + i * 30}" y="${80 - h}" width="18" height="${h}" rx="3" fill="${i === hs.length - 1 ? c.ok : c.accent}" opacity="${i === hs.length - 1 ? 1 : 0.55 + i * 0.05}"/>`).join("");
      return `<path d="M630 80h220" ${st(c.grid, 1.2)}/>${bars}<path class="a-line" d="M649 56L679 48L709 52L739 40L769 44L799 30L829 22" ${st(c.ok, 2)} stroke-dasharray="230" stroke-dashoffset="230"/>`;
    }
    case "pipeline": {
      const nodes = [["Agent", 612], ["Limits", 676], ["Face ID", 740], ["Rail", 812]] as const;
      const boxes = nodes.map(([l, x], i) => `<rect x="${x}" y="34" width="${l === "Face ID" ? 60 : 52}" height="30" rx="8" ${st(i === 3 ? c.ok : c.accent, 1.6, c.iconBg)}/><text x="${x + (l === "Face ID" ? 30 : 26)}" y="53" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="600" fill="${c.title}">${l}</text>`).join("");
      return `<path d="M664 49h12M728 49h12M800 49h12" ${st(c.accent, 1.6)}/>${boxes}<circle class="a-pay" cx="612" cy="73" r="4" fill="${c.ok}"/><text x="612" y="93" font-family="${MONO}" font-size="10" fill="${c.sub}">exact terms hashed → passkey signs → rail pays</text>`;
    }
    case "phone":
      return `<rect x="664" y="16" width="44" height="70" rx="9" ${st(c.accent, 2, c.iconBg)}/><path d="M680 22h12" ${st(c.border, 2)}/><g class="a-face"><path d="M676 44v-3a3 3 0 0 1 3-3h3M690 38h3a3 3 0 0 1 3 3v3M696 58v3a3 3 0 0 1-3 3h-3M682 64h-3a3 3 0 0 1-3-3v-3" ${st(c.accent, 1.8)}/><path d="M682 47v2M690 47v2M686 48v4h-1M683 56c1.8 1.4 4.2 1.4 6 0" ${st(c.accent, 1.6)}/></g><circle class="a-ok" cx="722" cy="26" r="8" fill="${c.ok}"/><path class="a-ok" d="M718.5 26l2.4 2.4 4.6-4.8" ${st("#ffffff", 1.8)}/><text x="740" y="50" font-family="${FONT}" font-size="11.5" fill="${c.sub}">Approve the exact terms</text><text x="740" y="67" font-family="${FONT}" font-size="11.5" font-weight="600" fill="${c.ok}">signed with Face ID</text>`;
    case "terminal":
      return `<rect x="612" y="18" width="262" height="66" rx="8" fill="${c.term}" stroke="${c.border}" stroke-width="1.2"/><circle cx="624" cy="28" r="3" fill="#f87171"/><circle cx="634" cy="28" r="3" fill="#fbbf24"/><circle cx="644" cy="28" r="3" fill="#34d399"/><text x="622" y="50" font-family="${MONO}" font-size="11" fill="#94a3b8">$ npm run -s verify-receipt</text><g class="a-type"><text x="622" y="70" font-family="${MONO}" font-size="11" font-weight="700" fill="#34d399">VALID</text><text x="666" y="70" font-family="${MONO}" font-size="11" fill="#e2e8f0">signature, terms, origin</text></g><rect class="a-caret" x="842" y="62" width="7" height="10" fill="#34d399"/>`;
    case "checklist":
      return ["Real or sandbox", "Verify it", "The limits"].map((t, i) => `<g class="a-row" style="animation-delay:${(i * 0.5).toFixed(1)}s"><rect x="660" y="${20 + i * 22}" width="16" height="16" rx="4" fill="${c.ok}"/><path d="M664 ${28 + i * 22}l2.6 2.6 5-5" ${st("#ffffff", 1.8)}/><text x="686" y="${33 + i * 22}" font-family="${FONT}" font-size="12" fill="${c.title}">${t}</text></g>`).join("");
    case "shield":
      return `<circle class="a-ring" cx="694" cy="50" r="30" ${st(c.accent, 1.4)}/><path d="M694 26l18 7v14c0 12-8 20-18 24-10-4-18-12-18-24V33z" ${st(c.accent, 2, c.iconBg)}/><path d="M686 50l5.5 5.5 10-11" ${st(c.ok, 2.4)}/><text x="740" y="44" font-family="${MONO}" font-size="10.5" fill="${c.sub}">Ed25519 + ML-DSA-65</text><text x="740" y="62" font-family="${MONO}" font-size="10.5" fill="${c.sub}">X25519MLKEM768</text>`;
    default: {
      const tags = ["v1.0", "v1.2", "v1.4", "v1.5", "v1.6"];
      return `<path d="M624 52h236" ${st(c.grid, 2)}/><path class="a-grow" d="M624 52h236" ${st(c.accent, 2)} stroke-dasharray="236" stroke-dashoffset="236"/>${tags.map((t, i) => `<circle cx="${636 + i * 54}" cy="52" r="${i === 4 ? 7 : 5}" fill="${i === 4 ? c.ok : c.accent}"/><text x="${636 + i * 54}" y="${i % 2 ? 76 : 36}" text-anchor="middle" font-family="${MONO}" font-size="10.5" fill="${i === 4 ? c.ok : c.sub}">${t}</text>`).join("")}`;
    }
  }
}

const CSS = (d: string) => `<style>
.sweep{animation:sweep 6s ease-in-out ${d}s infinite}.chev{animation:nudge 2.4s ease-in-out ${d}s infinite}
.a-bar{transform-box:fill-box;transform-origin:bottom;animation:rise 4s ease-out infinite}
.a-line{animation:draw 4s ease-out infinite}.a-pay{animation:pay 4s ease-in-out infinite}
.a-face{animation:pulse 2.6s ease-in-out infinite;transform-box:fill-box;transform-origin:center}.a-ok{animation:pop 2.6s ease-out infinite}
.a-type{animation:type 4s steps(1) infinite}.a-caret{animation:blink 1s steps(1) infinite}
.a-row{animation:row 4.5s ease-out infinite}.a-ring{animation:ring 3s ease-out infinite;transform-box:fill-box;transform-origin:center}
.a-grow{animation:draw2 5s ease-out infinite}
.wave{animation:flow 9s linear infinite}.wave2{animation:flow 13s linear infinite reverse}.halo{animation:breathe 5s ease-in-out infinite}
@keyframes sweep{0%{transform:translateX(-200px);opacity:0}10%{opacity:1}45%{transform:translateX(920px);opacity:1}46%,100%{transform:translateX(920px);opacity:0}}
@keyframes flow{to{stroke-dashoffset:-180}}
@keyframes breathe{0%,100%{opacity:.75}50%{opacity:1}}
@keyframes nudge{0%,100%{transform:translateY(0)}50%{transform:translateY(3px)}}
@keyframes rise{0%{transform:scaleY(.15)}35%,100%{transform:scaleY(1)}}
@keyframes draw{0%,20%{stroke-dashoffset:230}60%,100%{stroke-dashoffset:0}}
@keyframes draw2{0%{stroke-dashoffset:236}60%,100%{stroke-dashoffset:0}}
@keyframes pay{0%{transform:translateX(0);opacity:0}8%{opacity:1}30%{transform:translateX(64px)}55%{transform:translateX(128px)}85%{transform:translateX(212px);opacity:1}100%{transform:translateX(212px);opacity:0}}
@keyframes pulse{0%,100%{transform:scale(1)}50%{transform:scale(.9)}}
@keyframes pop{0%,40%{opacity:0}55%,100%{opacity:1}}
@keyframes type{0%{opacity:0}35%,100%{opacity:1}}
@keyframes blink{0%{opacity:1}50%{opacity:0}}
@keyframes row{0%{opacity:.25}30%,100%{opacity:1}}
@keyframes ring{0%{transform:scale(.8);opacity:.9}100%{transform:scale(1.25);opacity:0}}
@media (prefers-reduced-motion: reduce){.wave,.wave2,.halo,.sweep,.chev,.a-bar,.a-line,.a-pay,.a-face,.a-ok,.a-type,.a-caret,.a-row,.a-ring,.a-grow{animation:none}.sweep,.a-ring{opacity:0}.a-line,.a-grow{stroke-dashoffset:0}}
</style>`;

export const navFile = (slug: string, theme: Theme) => `docs/assets/readme/nav-${slug}-${theme}.svg`;
export const NAV_HEAD = (theme: Theme) => `docs/assets/readme/nav-head-${theme}.svg`;
/** The laptop's pictures (2 Dec 2026): a wider header and one line of an index per chapter, wider than 600 pixels. */
export const navWideFile = (slug: string, theme: Theme) => `docs/assets/readme/nav-${slug}-wide-${theme}.svg`;
export const NAV_HEAD_WIDE = (theme: Theme) => `docs/assets/readme/nav-head-wide-${theme}.svg`;

/** A chapter's banner, 640 x 132: drawn for a phone first (about 0.6 of its size there), so the number, the title and
 * the key fact are large and plain; the chapter's picture sits on the right, the line under the title in the list. */
export function chapterSvg(ch: NavChapter, theme: Theme, i: number): string {
  const c = C[theme];
  const pillW = Math.round(ch.fact.length * 9.1 + 40);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="132" viewBox="0 0 640 132" role="img" aria-label="${esc(`${ch.n} ${ch.title}: ${ch.fact}`)}">
${CSS((i * 0.5).toFixed(1))}
<defs><clipPath id="c"><rect x="1" y="1" width="638" height="130" rx="18"/></clipPath><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="${c.accent2}" stop-opacity="0"/><stop offset=".5" stop-color="${c.accent2}"/><stop offset="1" stop-color="${c.accent2}" stop-opacity="0"/></linearGradient><linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.bg}"/><stop offset="1" stop-color="${c.bg2}"/></linearGradient><radialGradient id="h" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${c.glow}" stop-opacity="${c.glowOp}"/><stop offset="1" stop-color="${c.glow}" stop-opacity="0"/></radialGradient></defs>
<rect x="1" y="1" width="638" height="130" rx="18" fill="url(#b)"/>
<g clip-path="url(#c)"><ellipse class="halo" cx="500" cy="70" rx="190" ry="90" fill="url(#h)"/><path class="wave" d="M340 140C420 100 500 128 560 104S620 70 660 80" ${st(c.dots, 2.4)} stroke-dasharray="0 10" opacity=".45"/><rect class="sweep" x="0" y="1" width="200" height="2.5" fill="url(#g)"/><rect x="1" y="1" width="5" height="130" fill="${c.accent}"/></g>
<rect x="1" y="1" width="638" height="130" rx="18" fill="none" stroke="${c.border}" stroke-width="1.4"/>
<text x="28" y="44" font-family="${MONO}" font-size="16" font-weight="700" letter-spacing="2" fill="${c.n}">${ch.n}</text>
<text x="28" y="80" font-family="${FONT}" font-size="31" font-weight="800" letter-spacing="-.5" fill="${c.title}">${esc(ch.title)}</text>
<rect x="28" y="94" width="${pillW}" height="26" rx="13" fill="${c.chip}" stroke="${c.border}"/><circle cx="43" cy="107" r="4" fill="${c.ok}"/><text x="54" y="112.5" font-family="${FONT}" font-size="15" font-weight="700" fill="${c.chipText}">${esc(ch.fact)}</text>
<g transform="translate(-120 22) scale(.82)">${art(ch.art, c)}</g>
<g class="chev"><circle cx="612" cy="28" r="13" fill="${c.chip}" stroke="${c.border}"/><path d="M606.5 26l5.5 5.5 5.5-5.5" ${st(c.accent, 2.4)}/></g>
</svg>
`;
}

const RAD = Math.PI / 180;
function inPoly(x: number, y: number, p: number[][]): boolean {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i] as [number, number], [xj, yj] = p[j] as [number, number];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** Where the header's parts sit: for a phone (640 wide, shown at about 0.55) and for a laptop (960 wide, about 0.85).
 * The title on the left, the globe on the right, one line under the title, the chapters' numbers, a rule. */
interface HeadLayout { w: number; h: number; R: number; cx: number; cy: number; title: number; ty: number; sub: number; sy: number; chip: number; cy0: number; rule: number }
const HEAD_AT: Record<"phone" | "wide", HeadLayout> = {
  phone: { w: 640, h: 204, R: 58, cx: 532, cy: 84, title: 64, ty: 84, sub: 25, sy: 126, chip: 0, cy0: 0, rule: 196 },
  wide: { w: 960, h: 168, R: 62, cx: 790, cy: 80, title: 56, ty: 70, sub: 21, sy: 104, chip: 14, cy0: 122, rule: 162 },
};

/** The header, as the GitHub social preview draws it (docs/media/social-preview-github.html, the land of
 * src/ui/globe.ts): "Contents" as the page's title, with what to do under it and the seven chapters' numbers, beside a
 * dotted Earth turned to the Atlantic with its graticule and lit rim, the flight line from Purser in the Netherlands to
 * Airwallex, Claude and Visa in San Francisco (dashes flowing, a light travelling along it), the green pulse at Purser,
 * a layered glow and the dotted wave. 2 Dec 2026 (owner: "it is not clear that this is the table of contents"): the
 * title large, where the small "CONTENTS · TAP A CHAPTER" under the globe was. */
export function navHeadSvg(theme: Theme, at: "phone" | "wide" = "phone"): string {
  const c = C[theme], L = HEAD_AT[at];
  const { R, cx, cy, w: W, h: H } = L, k = R / 64, lon0 = -48, lat0 = 24, sl0 = Math.sin(lat0 * RAD), cl0 = Math.cos(lat0 * RAD);
  const proj = (lon: number, lat: number, alt = 0): [number, number, number] => {
    const l = (lon - lon0) * RAD, ph = lat * RAD, r = R * (1 + alt);
    return [cx + r * Math.cos(ph) * Math.sin(l), cy - r * (cl0 * Math.sin(ph) - sl0 * Math.cos(ph) * Math.cos(l)), sl0 * Math.sin(ph) + cl0 * Math.cos(ph) * Math.cos(l)];
  };
  const f1 = (n: number) => n.toFixed(1);
  // Land: one dot per 3.5 degrees, in three bands of brightness by how squarely each faces us (one path per band).
  const bands: string[][] = [[], [], []];
  for (let lat = -80; lat <= 84; lat += 3.5) {
    const step = 3.5 / Math.max(0.2, Math.cos(lat * RAD));
    for (let lon = -180; lon < 180; lon += step) {
      if (!LAND.some((poly) => inPoly(lon, lat, poly))) continue;
      const [x, y, kk] = proj(lon, lat);
      if (kk <= 0.02) continue;
      bands[kk > 0.66 ? 2 : kk > 0.33 ? 1 : 0]!.push(`M${f1(x)} ${f1(y)}h0`);
    }
  }
  const land = bands.map((d, i) => `<path d="${d.join("")}" fill="none" stroke="${i === 2 ? c.t1 : c.dots}" stroke-width="${f1([1.5, 1.9, 2.2][i]! * k)}" stroke-linecap="round" opacity="${[0.4, 0.7, 0.95][i]}"/>`).join("");
  // The graticule, front side only.
  const line = (pts: [number, number, number][]) => { let d = "", on = false; for (const [x, y, kk] of pts) { if (kk > 0) { d += `${on ? "L" : "M"}${f1(x)} ${f1(y)}`; on = true; } else on = false; } return d; };
  let grat = "";
  for (let lat = -60; lat <= 80; lat += 20) grat += line(Array.from({ length: 121 }, (_, i) => proj(-180 + i * 3, lat)));
  for (let lon = -180; lon < 180; lon += 20) grat += line(Array.from({ length: 54 }, (_, i) => proj(lon, -80 + i * 3)));
  // The flight: Purser (Amsterdam) to San Francisco, lifted off the surface.
  const A: [number, number] = [4.9, 52.37], S: [number, number] = [-122.42, 37.77];
  const arc = Array.from({ length: 61 }, (_, i) => { const t = i / 60; const [x, y] = proj(A[0] + (S[0] - A[0]) * t, A[1] + (S[1] - A[1]) * t + Math.sin(t * Math.PI) * 16, Math.sin(t * Math.PI) * 0.55); return `${i ? "L" : "M"}${f1(x)} ${f1(y)}`; }).join("");
  const [ax, ay] = proj(...A), [sx, sy] = proj(...S);
  // A label in a pill, kept inside the picture. On a phone the title takes the left, so San Francisco's label sits under the globe.
  const pill = (x: number, y: number, label: string, dot: string, anchorEnd: boolean) => {
    const w = Math.round(label.length * 7.2 + 26), x0 = Math.min(W - w - 2, Math.max(2, anchorEnd ? x - w : x));
    return `<rect x="${f1(x0)}" y="${f1(y - 11)}" width="${w}" height="22" rx="11" fill="${c.chip}" stroke="${c.border}"/><circle cx="${f1(x0 + 11)}" cy="${f1(y)}" r="3.2" fill="${dot}"/><text x="${f1(x0 + 19)}" y="${f1(y + 4.4)}" font-family="${FONT}" font-size="12.5" font-weight="700" fill="${c.chipText}">${esc(label)}</text>`;
  };
  const tx = at === "phone" ? 26 : 30;
  // The chapters' numbers under the line, on a laptop: the index at a glance (the chapters themselves are the banners below).
  const cw = Math.round(L.chip * 2.9), gap = Math.round(L.chip * 0.6);
  const chips = !L.chip ? "" : NAV_CHAPTERS.map((ch, i) => { const x = tx + i * (cw + gap); return `<rect x="${x}" y="${L.cy0}" width="${cw}" height="${Math.round(L.chip * 1.7)}" rx="${Math.round(L.chip * 0.85)}" fill="${c.chip}" stroke="${c.border}"/><text x="${x + cw / 2}" y="${f1(L.cy0 + L.chip * 1.2)}" text-anchor="middle" font-family="${MONO}" font-size="${L.chip}" font-weight="700" fill="${c.n}">${ch.n}</text>`; }).join("");
  const waveY = (y: number) => Math.round((y * H) / 176);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Chapters: ${NAV_CHAPTERS.length} of them; open one to see its points. A dotted Earth with the line from Purser in the Netherlands to Airwallex, Claude and Visa in San Francisco">
<style>.halo{animation:breathe 5s ease-in-out infinite}.fly{animation:dash 2.6s linear infinite}.mover{animation:travel 4.5s ease-in-out infinite}
.ping{animation:ping 2.4s ease-out infinite;transform-box:fill-box;transform-origin:center}.ping2{animation:ping 2.4s ease-out 1.2s infinite;transform-box:fill-box;transform-origin:center}
.wave{animation:flow 10s linear infinite}.wave2{animation:flow 14s linear infinite reverse}.run{animation:run 7s linear infinite}.tw{animation:tw 2.8s ease-in-out infinite}
@keyframes breathe{0%,100%{opacity:.75}50%{opacity:1}}@keyframes dash{to{stroke-dashoffset:-22}}@keyframes travel{0%{stroke-dashoffset:0;opacity:0}10%{opacity:1}85%{opacity:1}100%{stroke-dashoffset:-330;opacity:0}}
@keyframes ping{0%{transform:scale(.4);opacity:.9}100%{transform:scale(2.6);opacity:0}}@keyframes flow{to{stroke-dashoffset:-180}}@keyframes run{0%{transform:translateX(-220px)}100%{transform:translateX(${W + 500}px)}}@keyframes tw{0%,100%{opacity:.15}50%{opacity:.9}}
@media (prefers-reduced-motion: reduce){.halo,.fly,.mover,.ping,.ping2,.wave,.wave2,.run,.tw{animation:none}.run,.ping,.ping2{opacity:0}}</style>
<defs><radialGradient id="h" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${c.glow}" stop-opacity="${c.glowOp}"/><stop offset=".55" stop-color="${c.glow}" stop-opacity="${(Number(c.glowOp) * 0.35).toFixed(2)}"/><stop offset="1" stop-color="${c.glow}" stop-opacity="0"/></radialGradient>
<radialGradient id="sea" cx=".32" cy=".28" r=".8">${theme === "dark" ? '<stop offset="0" stop-color="#173f86"/><stop offset=".6" stop-color="#0a1d47"/><stop offset="1" stop-color="#050f28"/>' : '<stop offset="0" stop-color="#eef4ff"/><stop offset=".6" stop-color="#dbe7ff"/><stop offset="1" stop-color="#c7d8fb"/>'}</radialGradient>
<linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="${c.accent2}" stop-opacity="0"/><stop offset=".5" stop-color="${c.accent2}"/><stop offset="1" stop-color="${c.accent2}" stop-opacity="0"/></linearGradient>
<linearGradient id="t" x1="0" x2="1"><stop offset="0" stop-color="${c.t1}"/><stop offset="1" stop-color="${c.t2}"/></linearGradient>
<clipPath id="k"><rect x="0" y="${L.rule}" width="${W}" height="1.5"/></clipPath></defs>
<path class="wave" d="M0 ${waveY(146)}C${W * 0.17} ${waveY(108)} ${W * 0.33} ${waveY(152)} ${W * 0.5} ${waveY(126)}S${W * 0.83} ${waveY(76)} ${W} ${waveY(108)}" ${st(c.dots, 2)} stroke-dasharray="0 10" opacity=".3"/><path class="wave2" d="M0 ${waveY(160)}C${W * 0.19} ${waveY(130)} ${W * 0.34} ${waveY(164)} ${W * 0.52} ${waveY(144)}S${W * 0.84} ${waveY(98)} ${W} ${waveY(128)}" ${st(c.dots, 1.5)} stroke-dasharray="0 7" opacity=".18"/>
<ellipse class="halo" cx="${cx}" cy="${cy}" rx="${Math.round(R * 3.4)}" ry="${Math.round(R * 1.4)}" fill="url(#h)"/>
<circle cx="${cx}" cy="${cy}" r="${f1(R * 1.3)}" fill="url(#h)"/>
<circle cx="${cx}" cy="${cy}" r="${R}" fill="url(#sea)"/>
<path d="${grat}" fill="none" stroke="${c.accent}" stroke-width=".7" opacity=".18"/>
${land}
<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="${c.accent2}" stroke-width="1.6" opacity=".85"/>
<path d="${arc}" fill="none" stroke="${c.glow}" stroke-width="5" stroke-linecap="round" opacity=".18"/>
<path class="fly" d="${arc}" fill="none" stroke="${c.accent2}" stroke-width="1.6" stroke-dasharray="5 6" stroke-linecap="round"/>
<path class="mover" d="${arc}" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" stroke-dasharray="1 600" stroke-dashoffset="0"/>
<circle class="ping" cx="${f1(ax)}" cy="${f1(ay)}" r="6" fill="none" stroke="${c.ok}" stroke-width="1.4"/><circle class="ping2" cx="${f1(ax)}" cy="${f1(ay)}" r="6" fill="none" stroke="${c.ok}" stroke-width="1.4"/>
<circle cx="${f1(ax)}" cy="${f1(ay)}" r="3.6" fill="${c.ok}"/><circle cx="${f1(sx)}" cy="${f1(sy)}" r="3.4" fill="${c.accent2}"/>
${pill(ax + 12, ay - 14, "Purser · NL", c.ok, false)}${at === "phone" ? pill(cx + R, cy + R + 18, "Airwallex · Claude · Visa", c.accent2, true) : pill(sx - 12, sy - 14, "Airwallex · Claude · Visa", c.accent2, true)}
${[[0.2, 0.62], [0.33, 0.8], [0.62, 0.16], [0.57, 0.7], [0.45, 0.3], [0.96, 0.85]].map(([x, y], i) => `<circle class="tw" style="animation-delay:${(i * 0.45).toFixed(2)}s" cx="${Math.round(x! * W)}" cy="${Math.round(y! * H)}" r="${i % 2 ? 1.3 : 1.8}" fill="${c.accent2}"/>`).join("")}
<text x="${tx}" y="${L.ty}" font-family="${FONT}" font-size="${L.title}" font-weight="800" letter-spacing="-1" fill="url(#t)">Chapters</text>
<text x="${tx + 2}" y="${L.sy}" font-family="${FONT}" font-size="${L.sub}" fill="${c.sub}"><tspan font-weight="700" fill="${c.title}">${NAV_CHAPTERS.length} chapters</tspan> · open one to see its points</text>
${chips}
<rect x="0" y="${L.rule}" width="${W}" height="1.5" fill="${c.grid}"/>
<g clip-path="url(#k)"><rect class="run" x="0" y="${L.rule}" width="160" height="1.5" fill="url(#g)"/></g>
</svg>
`;
}

/** The first point names of a chapter, as many as fit in about `room` characters, for the laptop banner's second line. */
export function glance(ch: NavChapter, room = 88): string[] {
  const names = ch.points.map((p) => p.label.replace(/, in this README$/, "").replace(/, live$/, "")).filter((l) => l !== ch.title);
  const out: string[] = [];
  for (const n of names) { if ([...out, n].join(" · ").length > room) break; out.push(n); }
  return out;
}

/** A chapter's banner for a laptop, 880 x 96 (shown at about 0.85): a line of an index, not a card. The number in its
 * tile, the title with the chapter's first points under it, and on the right the key fact and how many points it opens
 * to; the same ground, glow, sweep and wave as the phone's banner. 2 Dec 2026 (owner: "it is not clear that this is the
 * table of contents"; on a laptop the phone's banners were very large cards). No drawn chevron (review, 2 Dec 2026):
 * on a laptop GitHub's own ▶ marker sits beside the banner, and two arrows read as two controls; the phone's banner
 * keeps its chevron, where the marker is small and far from it. */
export function chapterWideSvg(ch: NavChapter, theme: Theme, i: number): string {
  const c = C[theme];
  const names = glance(ch), pillW = Math.round(ch.fact.length * 7.3 + 42), px = 856 - pillW;
  const line = names.map((n, j) => `${j ? `<tspan fill="${c.accent}"> · </tspan>` : ""}${esc(n)}`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="880" height="96" viewBox="0 0 880 96" role="img" aria-label="${esc(`${ch.n} ${ch.title}: ${ch.fact}. ${ch.points.length} points: ${ch.points.map((p) => p.label).join(", ")}`)}">
${CSS((i * 0.5).toFixed(1))}
<defs><clipPath id="c"><rect x="1" y="1" width="878" height="94" rx="14"/></clipPath><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="${c.accent2}" stop-opacity="0"/><stop offset=".5" stop-color="${c.accent2}"/><stop offset="1" stop-color="${c.accent2}" stop-opacity="0"/></linearGradient><linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.bg}"/><stop offset="1" stop-color="${c.bg2}"/></linearGradient><radialGradient id="h" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${c.glow}" stop-opacity="${c.glowOp}"/><stop offset="1" stop-color="${c.glow}" stop-opacity="0"/></radialGradient></defs>
<rect x="1" y="1" width="878" height="94" rx="14" fill="url(#b)"/>
<g clip-path="url(#c)"><ellipse class="halo" cx="740" cy="48" rx="250" ry="70" fill="url(#h)"/><path class="wave" d="M470 104C570 86 650 100 730 92S830 82 890 88" ${st(c.dots, 2.2)} stroke-dasharray="0 10" opacity=".4"/><rect class="sweep" x="0" y="1" width="200" height="2.5" fill="url(#g)"/><rect x="1" y="1" width="4" height="94" fill="${c.accent}"/></g>
<rect x="1" y="1" width="878" height="94" rx="14" fill="none" stroke="${c.border}" stroke-width="1.2"/>
<rect x="22" y="20" width="56" height="56" rx="12" fill="${c.iconBg}" stroke="${c.accent}" stroke-opacity=".45"/><text x="50" y="55.5" text-anchor="middle" font-family="${MONO}" font-size="21" font-weight="700" fill="${c.n}">${ch.n}</text>
<text x="98" y="44" font-family="${FONT}" font-size="23" font-weight="800" letter-spacing="-.3" fill="${c.title}">${esc(ch.title)}</text>
<text x="99" y="71" font-family="${FONT}" font-size="14" fill="${c.sub}">${line}</text>
<rect x="${px}" y="22" width="${pillW}" height="24" rx="12" fill="${c.chip}" stroke="${c.border}"/><circle cx="${px + 13}" cy="34" r="3.6" fill="${c.ok}"/><text x="${px + 23}" y="38.6" font-family="${FONT}" font-size="13" font-weight="700" fill="${c.chipText}">${esc(ch.fact)}</text>
<text x="856" y="71" text-anchor="end" font-family="${MONO}" font-size="12" letter-spacing=".5" fill="${c.sub}">${ch.points.length} points</text>
</svg>
`;
}

export function navSvgs(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const th of ["dark", "light"] as const) {
    out[NAV_HEAD(th)] = navHeadSvg(th);
    out[NAV_HEAD_WIDE(th)] = navHeadSvg(th, "wide");
    NAV_CHAPTERS.forEach((ch, i) => { out[navFile(ch.slug, th)] = chapterSvg(ch, th, i); out[navWideFile(ch.slug, th)] = chapterWideSvg(ch, th, i); });
  }
  return out;
}

// Wider than 600 pixels (a laptop) the wide picture, else the phone's; dark or light as the reader's GitHub is.
const pic = (wide: (t: Theme) => string, phone: (t: Theme) => string, alt: string, width: string) =>
  `<picture><source media="(min-width:601px) and (prefers-color-scheme:dark)" srcset="${wide("dark")}"><source media="(min-width:601px)" srcset="${wide("light")}"><source media="(prefers-color-scheme:dark)" srcset="${phone("dark")}"><img src="${phone("light")}" alt="${alt}" width="${width}"></picture>`;
const escHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** Where a chapter's own link goes: its section in this README when it has one, else its first point. */
export const navHome = (ch: NavChapter): string => (ch.points.find((p) => p.href.startsWith("#")) ?? ch.points[0]!).href;

/** The contents as text (review, 2 Dec 2026: on a laptop Ctrl+F and GitHub's Outline do not read pictures): a "Contents"
 * heading and one numbered line per chapter, its title linked to its section, then its few points by their short names.
 * Left-aligned inside the centred top, so the list reads as a list. */
export function navTextMarkdown(): string {
  const lines = NAV_CHAPTERS.map((ch, i) => {
    const home = navHome(ch), pts = ch.points.filter((p) => p.short && p.href !== home);
    return `${i + 1}. **[${ch.title}](${home})**: ${pts.map((p) => `[${p.short}](${p.href})`).join(", ")}`;
  });
  return ['<div align="left">', "", "## Contents", "", ...lines, "", "</div>"].join("\n");
}

/** The README's contents block: the text contents, then the pictures: the header, then one line per chapter (a <details>
 * whose summary is its banner, at 94% so the disclosure triangle sits beside it), its points a left-aligned list of links. */
export function navMarkdown(): string {
  const out = [navTextMarkdown(), "", pic(NAV_HEAD_WIDE, NAV_HEAD, "Chapters", "100%")];
  for (const ch of NAV_CHAPTERS) {
    const items = ch.points.map((p) => `<li><b><a href="${p.href}">${escHtml(p.label)}</a></b>: ${escHtml(p.note)}</li>`).join("");
    out.push(`<details><summary>${pic((t) => navWideFile(ch.slug, t), (t) => navFile(ch.slug, t), `${ch.n} · ${ch.title}: ${ch.fact}`, "94%")}</summary><div align="left"><p><i>${escHtml(ch.sub)}</i></p><ul>${items}</ul></div></details>`);
  }
  return out.join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [f, s] of Object.entries(navSvgs())) writeFileSync(f, s);
  process.stdout.write(`${navMarkdown()}\n`);
}
