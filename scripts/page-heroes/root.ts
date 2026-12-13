// The root group's page pictures (2 December 2026, owner, on the GitHub iPhone app: every page in the README's contents
// "strakker, betere visuals, architectuur, animerend"; the app shows Mermaid as raw code). One animated picture per page,
// dark and light, drawn for a phone first with scripts/page-kit.ts, each showing what the page's Mermaid blocks show:
// - governance: how a change gets into main (propose, the 11 required checks, the maintainer's review, merge), and the
//   three other paths the page draws: a release, a second maintainer, continuity.
// - roadmap: the releases so far, the five intents, and real customer money only after the go-live list.
// - security: a private report's five steps, from acknowledgement to the published advisory and the credit; since
//   5 Dec 2026 a wide strip in the Purser Security deck's style (scripts/security-visuals/), not the phone-first panel.
// - judges: the 2-minute path: /judge, /try (the agent pays alone; above the limit you sign; one cent changed is refused),
//   /proof, and the offline check.
// - airwallex: the main run's P-0005 at Airwallex: the quote for the shortfall, the CFO's signature, the payout carrying
//   the signed hash, read back three days later.
// Every name and number comes from FACTS, which test/page-heroes-root.test.ts checks against the code and the records.
// `npx tsx scripts/page-heroes/root.ts` writes docs/assets/pages/<slug>-{dark,light}.svg.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { C, esc, FONT, frame, eyebrow, icon, mono, MONO, pageFile, type Pal, type Theme, type Tone } from "../page-kit.js";
import { FONT_ATTR, MONO as DMONO, PAL as DPAL, lockup, textCss } from "../security-visuals/architecture.js";
import { GRADIENT, markGradient, markGroup } from "../security-visuals/mark.js";

/** What the pictures state, each checked against the code or a record by test/page-heroes-root.test.ts. */
export const FACTS = {
  governance: {
    /** The checks the ruleset on main requires (GOVERNANCE.md), each a job in .github/workflows. */
    requiredChecks: ["test", "judge", "firefox", "webkit", "security", "secrets", "formal", "formal-dafny", "reuse", "sign-off", "threat-model", "Dependency review", "verify-windows"],
    /** The one code owner in .github/CODEOWNERS. */
    owner: "@agamemnon-coder",
    /** dco.yml's BLOCKING. */
    dcoBlocking: false,
  },
  roadmap: {
    /** The releases in ROADMAP.md's "Shipped so far" table: the versions a row names, and its date cell. */
    releases: [
      // 13 Dec 2026: the picture starts at v1.1-submission (v1.0-submission stays in the table), so it stays under 16 KB with v2.0.0.
      { versions: ["v1.1-submission"], date: "15 Nov 2026" },
      { versions: ["v1.2.0"], date: "19 Nov 2026" },
      // 12 Dec 2026: v1.3.0 to v1.4.0 share a chip (20 and 21 Nov), so the picture stays under 16 KB with v1.9.0.
      { versions: ["v1.3.0", "v1.4.0"], date: "20 and 21 Nov 2026" },
      { versions: ["v1.5.0"], date: "26 Nov 2026" },
      { versions: ["v1.5.1", "v1.5.4"], date: "26 and 27 Nov 2026" },
      { versions: ["v1.6.0"], date: "1 Dec 2026" },
      { versions: ["v1.6.1"], date: "1 and 2 Dec 2026" },
      { versions: ["v1.7.0", "v1.7.1"], date: "2 and 3 Dec 2026" },
      // v1.8.0 has no chip: tagged on 5 Dec 2026 but never published (its release gate failed); v1.8.1 ships its work.
      { versions: ["v1.8.1"], date: "5 Dec 2026" },
      { versions: ["v1.9.0"], date: "12 Dec 2026" },
      { versions: ["v2.0.0"], date: "13 Dec 2026" },
    ],
    /** The numbered intents under "What the project intends to do", in order, as their bold titles begin. */
    intents: ["Close the list before real money", "Make the record checkable offline", "Release properly", "Grow beyond one maintainer", "Keep the evidence honest"],
  },
  security: { ackDays: 3, assessDays: 10, discloseDays: 90 },
  judges: { tourStops: 7, commands: ["judge", "verify-approval"] },
  airwallex: {
    proposal: "P-0005", invoice: "SLL-2026-11", amount: "240.00", currency: "EUR", method: "SWIFT",
    buy: "110.00", sell: "124.29", approvedAt: "11:31:18", hash: "797d4483594fc4f6585466f39bb3f9e4ad4200c85b82d5b7dc078527dcababcd",
    fee: "13.42", readBackOn: "2026-11-06",
  },
} as const;

// 13 Dec 2026 (Max, before sending Purser to judges, Visa and pilot companies): Purser's colours in these pictures, navy
// with #6ea0ff, #a8c6ff and #5996f9; never green; red only for a refusal. The page kit's palette (shared with the other
// groups' pictures) keeps its green "ok"; here a step that is done, the "green" tone, is drawn in Purser's light blue.
/** Purser's blues for what the page kit draws in green: the rail's end, the packet, a done step, its icon tile. */
export const PURSER_DONE = { dark: "#a8c6ff", light: "#5996f9" } as const;
/** The page kit's palette with its green turned to Purser's blue. */
// (Pal is the kit's palette with its literal colours; the same keys with two of them changed, hence the cast.)
export const PAL: Record<Theme, Pal> = {
  dark: { ...C.dark, ok: PURSER_DONE.dark, okSoft: "rgba(168,198,255,.12)" } as unknown as Pal,
  light: { ...C.light, ok: PURSER_DONE.light, okSoft: "rgba(89,150,249,.10)" } as unknown as Pal,
};
/** The green the security deck's mark gradient ends in (scripts/security-visuals/mark.ts, GRADIENT). */
const MARK_GREEN = GRADIENT[2];
/** The page kit's green icon tile, and the same tile in Purser's blues. */
const ICON_GREEN = '<linearGradient id="icg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5ee0a0"/><stop offset="1" stop-color="#14935a"/></linearGradient>';
const ICON_BLUE = '<linearGradient id="icg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a8c6ff"/><stop offset="1" stop-color="#5996f9"/></linearGradient>';
/** The page kit's frame, its green icon tile drawn in Purser's blues. */
const pframe = (...a: Parameters<typeof frame>) => {
  const svg = frame(...a);
  if (!svg.includes(ICON_GREEN)) throw new Error("page-kit's icon tile changed: update ICON_GREEN in scripts/page-heroes/root.ts");
  return svg.replace(ICON_GREEN, ICON_BLUE);
};

export type Step = { n: string; ic: string; title: string; code: string; tone?: Tone; sub?: string };
export const X = 52;
const CX = 88, W = 522;

/** Numbered steps on a lit rail (as in the developer pages' pictures): a card per step, a title and one line of code. */
export function rail(c: Pal, steps: readonly Step[], top: number, h = 84, gap = 12): { svg: string; end: number } {
  const y = (i: number) => top + i * (h + gap);
  const r0 = y(0) + h / 2, r1 = y(steps.length - 1) + h / 2;
  const cards = steps.map((s, i) => {
    const yy = y(i), col = s.tone === "green" ? c.ok : s.tone === "red" ? c.bad : c.accent, lit = s.tone === "green" || s.tone === "red";
    const is = Math.round(h * 0.5);
    return `<g filter="url(#sh)"><rect x="${CX}" y="${yy}" width="${W}" height="${h}" rx="18" fill="${c.card}" stroke="${lit ? col : c.line}" stroke-opacity="${lit ? 0.45 : 1}" stroke-width="1.3"/></g>` +
      icon(s.ic, CX + 18, yy + (h - is) / 2, is, s.tone ?? "blue") +
      `<text x="${CX + 34 + is}" y="${yy + h / 2 - 5}" font-family="${FONT}" font-size="18" font-weight="800" fill="${c.title}">${esc(s.title)}</text>` +
      mono(c, CX + 34 + is, yy + h / 2 + 19, s.code, col, 13, 600) +
      `<circle cx="${X}" cy="${yy + h / 2}" r="15" fill="${c.card2}" stroke="${col}" stroke-width="2"/>` +
      `<text x="${X}" y="${yy + h / 2 + 5}" text-anchor="middle" font-family="${MONO}" font-size="14" font-weight="800" fill="${col}">${esc(s.n)}</text>`;
  }).join("");
  const svg = `<path d="M${X} ${r0} V${r1}" stroke="url(#rl)" stroke-width="2.4" opacity=".35"/>
<path class="rail" d="M${X} ${r0} V${r1}" stroke="url(#rl)" stroke-width="2.4"/>
<circle class="pkt" r="5.5" fill="${c.ok}" style="offset-path:path('M${X} ${r0} V${r1}')"/>
${cards}`;
  return { svg, end: y(steps.length - 1) + h };
}

/** A full-width card with an icon, a bold line and a line of code: the closing rule, or a path beside the main one. */
export function note(c: Pal, y: number, ic: string, title: string, line: string, tone: Tone = "blue", x = 30, w = 580): string {
  const col = tone === "green" ? c.ok : tone === "red" ? c.bad : c.line;
  return `<rect x="${x}" y="${y}" width="${w}" height="62" rx="16" fill="${c.card}" stroke="${col}" stroke-opacity="${tone === "blue" ? 1 : 0.5}"/>` +
    icon(ic, x + 14, y + 13, 36, tone) +
    `<text x="${x + 64}" y="${y + 27}" font-family="${FONT}" font-size="15" font-weight="800" fill="${c.title}">${esc(title)}</text>` +
    mono(c, x + 64, y + 48, line, c.sub, 12.5, 500);
}

export const label = (c: Pal, y: number, t: string) => `<text x="30" y="${y}" font-family="${MONO}" font-size="12" font-weight="700" letter-spacing="2" fill="${c.faint}">${esc(t)}</text>`;
export const foot = (c: Pal, y: number, t: string) => `<text x="30" y="${y}" font-family="${FONT}" font-size="13" fill="${c.sub}">${esc(t)}</text>`;
export const halo = (cy: number, ry: number) => `<ellipse class="halo" cx="330" cy="${cy}" rx="320" ry="${ry}" fill="url(#h)"/>`;

// ---------------------------------------------------------------- GOVERNANCE.md

export function governanceSvg(theme: Theme): string {
  const c = PAL[theme], g = FACTS.governance, chk = g.requiredChecks;
  const r = rail(c, [
    { n: "1", ic: "doc", title: "Propose", code: "an issue, or a pull request + template" },
    { n: "2", ic: "shield", title: `${chk.length} required checks in CI`, code: `${chk.slice(0, 5).join(" · ")} …` },
    { n: "3", ic: "face", title: "The maintainer reviews", code: `against CONTRIBUTING.md · ${g.owner}` },
    { n: "4", ic: "flow", title: "Merge", code: "squash or merge commit · npm run changelog", tone: "green" },
  ], 104);
  const p = r.end + 46;
  const body = `
${eyebrow(c, "GOVERNANCE · ONE MAINTAINER", "How a change gets into main")}
${halo((104 + r.end) / 2, 240)}
${r.svg}
${label(c, r.end + 32, "AND THE THREE OTHER PATHS")}
${note(c, p, "bolt", "A release", "version → notes → signed tag → release.yml → Sigstore")}
${note(c, p + 74, "plug", "A second maintainer (vacant)", "a month of work → public issue → access → review rule")}
${note(c, p + 148, "lock", "If the maintainer is gone", "sealed note → GitHub, Cloudflare, statement → a week", "green")}
${foot(c, p + 238, `Anyone proposes; only the maintainer merges. AI drafts, never merges.`)}`;
  return pframe(c, 640, p + 262, `How a change gets into main: 1, propose an issue or a pull request with the template; 2, CI runs the ${chk.length} checks the ruleset requires (${chk.join(", ")}); 3, the maintainer, ${g.owner}, reviews against CONTRIBUTING.md; 4, merge, the changelog generated. The three other paths: a release (version, notes, a signed tag, release.yml, attested through Sigstore); a second maintainer, vacant (a month of work, a public issue, access, then a code owner's review required); if the maintainer is gone, the sealed note reaches GitHub, Cloudflare and the written statement, so the project goes on within a week. Anyone proposes; only the maintainer merges; AI assistants draft and never merge.`, body);
}

// ---------------------------------------------------------------- ROADMAP.md

/** A release's chip text: "v1.3.0 – v1.3.2", and its date without the year: "26–27 Nov". */
export const chipVersion = (v: readonly string[]) => v.join(" – ");
export const chipDate = (d: string) => d.replace(/ 2026$/, "").replace(/^(\d+) (?:and|to) (\d+)/, "$1–$2");

/** Under each intent: what it is, then its status as ROADMAP.md marks it (next, ongoing with every release, or needs a second person). */
export const INTENT_LINES = ["docs/go-live.md, then accepted risks · next", "a Merkle log with offline proofs · next", "SemVer · attested artefacts · every release", "a second maintainer · needs a second person", "every figure from a run record · every release"];

export function roadmapSvg(theme: Theme): string {
  const c = PAL[theme], rm = FACTS.roadmap;
  const cw = 185, ch = 58, top = 120;
  const chips = [...rm.releases.map((r) => ({ d: chipDate(r.date), v: chipVersion(r.versions), now: false })), { d: "today", v: "test money only", now: true }].map((k, i) => {
    const x = 30 + (i % 3) * (cw + 12), y = top + Math.floor(i / 3) * (ch + 10);
    const col = k.now ? c.accent : c.ok;
    return `<rect x="${x}" y="${y}" width="${cw}" height="${ch}" rx="14" fill="${c.card}" stroke="${k.now ? col : c.line}" stroke-opacity="${k.now ? 0.5 : 1}"/>` +
      (k.now ? `<circle class="ping" cx="${x + 18}" cy="${y + 20}" r="5" fill="${col}"/>` : "") +
      `<circle cx="${x + 18}" cy="${y + 20}" r="4" fill="${col}"/>` +
      mono(c, x + 30, y + 24, k.d, c.faint, 12, 600) +
      `<text x="${x + 14}" y="${y + 45}" font-family="${FONT}" font-size="14.5" font-weight="800" fill="${k.now ? col : c.title}">${esc(k.v)}</text>`;
  }).join("");
  const rows = Math.ceil((rm.releases.length + 1) / 3); // every chip's row (four: eleven chips, v1.7.0 and v1.7.1 sharing one since v1.8.0, and today)
  const gridEnd = top + rows * ch + (rows - 1) * 10;
  const r = rail(c, rm.intents.map((t, i) => ({ n: String(i + 1), ic: ["shield", "log", "bolt", "plug", "book"][i]!, title: t.replace("Make the record checkable offline", "A record checkable offline"), code: INTENT_LINES[i]! })), gridEnd + 52, 72, 10);
  const nb = r.end + 16;
  const body = `
${eyebrow(c, "ROADMAP · INTENT, NOT DATES", "Shipped so far, and what comes next")}
${label(c, top - 10, "SHIPPED · NOVEMBER 2026")}
${chips}
${label(c, gridEnd + 34, "NEXT · FROM NOW TO THE END OF 2027")}
${halo((gridEnd + r.end) / 2, 260)}
${r.svg}
${note(c, nb, "bank", "Only then: real customer money", "after the go-live list and an outside security audit", "red")}`;
  return pframe(c, 640, nb + 92, `Shipped so far, and what comes next. In 2026: ${rm.releases.map((x) => `${chipVersion(x.versions)} (${chipDate(x.date)})`).join(", ")}; today, test money only. Next, intent and not dates: ${rm.intents.map((t, i) => `${i + 1}, ${t.toLowerCase()} (${INTENT_LINES[i]!.replace(/ · /g, ", ")})`).join("; ")}. Only then real customer money: after the go-live list and an outside security audit.`, body);
}

// ---------------------------------------------------------------- SECURITY.md

// 5 December 2026, owner, on GitHub: the report-flow picture was far too large (a tall dark panel, oversized cards, a
// big letter-spaced caption); draw it in the Purser Security deck's style instead (docs/assets/security/cards/, the
// trust architecture): its palette, Inter and JetBrains Mono, the lockup, hairline cards, small status pills, one rail
// in the mark's blue (blue-to-green until 13 Dec 2026). A wide strip, 1000 wide, about a third of the old height, the same facts.

/** A step of the report flow: its title, the pill under it (when it happens), one or two short lines, its tone. */
export type ReportStep = { n: string; title: string; when: string; lines: readonly [string, string]; tone: "blue" | "green" };
export const REPORT_STEPS = (s: typeof FACTS.security): readonly ReportStep[] => [
  { n: "", title: "Report privately", when: "GitHub advisory", lines: ["only you and the", "maintainer see it"], tone: "blue" },
  { n: "1", title: "Acknowledge", when: `≤ ${s.ackDays} working days`, lines: ["and who is", "looking at it"], tone: "blue" },
  { n: "2", title: "Assess", when: `≤ ${s.assessDays} working days`, lines: ["in scope?", "how severe?"], tone: "blue" },
  { n: "3", title: "Fix in private", when: "private fork", lines: ["a regression test,", "red before the fix"], tone: "blue" },
  { n: "4", title: "Release a PATCH", when: "as soon as ready", lines: ["test preview", "redeployed if affected"], tone: "green" },
  { n: "5", title: "Disclose", when: `≤ ${s.discloseDays} days`, lines: ["advisory published;", "credit by name"], tone: "green" },
];

/** A text in the deck's faces: Inter from the <svg> (FONT_ATTR), JetBrains Mono when `font` is DMONO. */
const dtxt = (x: number, y: number, t: string, o: { size: number; weight?: number; fill: string; font?: typeof DMONO; ls?: number; anchor?: string }) =>
  `<text${o.font === DMONO ? ' class="m"' : ""} x="${x}" y="${y}"${o.anchor ? ` text-anchor="${o.anchor}"` : ""} font-size="${o.size}" font-weight="${o.weight ?? 500}"${o.ls ? ` letter-spacing="${o.ls}"` : ""} fill="${o.fill}">${esc(t)}</text>`;

export function securitySvg(theme: Theme): string {
  const c = DPAL[theme], s = FACTS.security, steps = REPORT_STEPS(s);
  const W = 1000, X0 = 28, GAP = 10, N = steps.length, CW = (W - 2 * X0 - (N - 1) * GAP) / N, RY = 156, CY = RY + 22, CH = 106, DUR = 7;
  const grad = theme === "dark" ? ["#a8c6ff", "#6ea0ff", "#5996f9"] : ["#2b5bd7", "#2459c7", "#5996f9"];
  const done = PURSER_DONE[theme]; // the last two steps, done: Purser's light blue, never the deck's green "live"
  const cx = (i: number) => X0 + i * (CW + GAP), nx = (i: number) => cx(i) + 26;
  const x0 = nx(0), x1 = nx(N - 1);
  const cards = steps.map((st, i) => {
    const x = cx(i), col = st.tone === "green" ? done : c.status.integrated, label = st.when.toUpperCase();
    const pw = Math.round(label.length * 5.6 + 26);
    const node = st.n
      ? `<circle cx="${nx(i)}" cy="${RY}" r="12" fill="${c.bg1}" stroke="url(#sp)" stroke-width="1.8"/>` + dtxt(nx(i), RY + 4, st.n, { size: 11.5, weight: 700, fill: c.title, font: DMONO, anchor: "middle" })
      : markGroup(nx(i) - 13, RY - 13, 26, "mk", { ring: "rgba(168,198,255,.25)" });
    return `<rect x="${x}" y="${CY}" width="${CW.toFixed(1)}" height="${CH}" rx="14" fill="url(#cd)" stroke="${c.cardLine}"/>` +
      `<rect class="hl" style="animation-delay:${((0.88 * i / (N - 1) - 0.04) * DUR).toFixed(2)}s" x="${x}" y="${CY}" width="${CW.toFixed(1)}" height="${CH}" rx="14" fill="url(#hg)" stroke="url(#sp)" stroke-width="1.2"/>` +
      node +
      dtxt(x + 14, CY + 30, st.title, { size: 15, weight: 700, fill: c.title, ls: -0.2 }) +
      `<rect x="${x + 14}" y="${CY + 42}" width="${pw}" height="18" rx="9" fill="${col}" fill-opacity=".11" stroke="${col}" stroke-opacity=".5"/>` +
      `<circle cx="${x + 24}" cy="${CY + 51}" r="3" fill="${col}"/>` +
      dtxt(x + 31, CY + 54.6, label, { size: 9, weight: 700, fill: col, font: DMONO, ls: 0.2 }) +
      st.lines.map((l, k) => dtxt(x + 14, CY + 80 + k * 16, l, { size: 11.5, weight: 500, fill: c.sub })).join("");
  }).join("\n");
  const end = CY + CH, H = end + 50;
  const label = `From your private report to the advisory: you report privately through GitHub's private vulnerability reporting (Security, Advisories, Report a vulnerability), which only you and the maintainer see; 1, acknowledged within ${s.ackDays} working days, with who is looking at it; 2, assessed within ${s.assessDays} working days, in scope and how severe; 3, fixed in private in the advisory's private fork, with a regression test that fails before the fix; 4, a PATCH release as soon as the fix is ready, the test preview redeployed if affected; 5, the advisory published, normally within ${s.discloseDays} days, the reporter credited by name. Never a public issue; test money only.`;
  // The deck's mark and lockup (scripts/security-visuals/mark.ts, shared with the security visuals) end in green: here
  // they end in Purser's #5996f9 too.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" ${FONT_ATTR} role="img" aria-label="${esc(label)}">
<style>
${textCss(c)}
.rail{stroke-dasharray:2 10;animation:dash 1.3s linear infinite}.pkt{animation:pkt ${DUR}s linear infinite}.hl{opacity:0;animation:hl ${DUR}s ease-out infinite}
@keyframes dash{to{stroke-dashoffset:-24}}
@keyframes pkt{0%{offset-distance:0%;opacity:0}4%{opacity:1}88%{offset-distance:100%;opacity:1}94%,100%{offset-distance:100%;opacity:0}}
@keyframes hl{0%{opacity:0}4%{opacity:1}20%,100%{opacity:0}}
@media (prefers-reduced-motion: reduce){.rail,.pkt,.hl{animation:none}.pkt,.hl{opacity:0}}
</style>
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.bg0}"/><stop offset="1" stop-color="${c.bg1}"/></linearGradient>
<linearGradient id="cd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.card0}"/><stop offset="1" stop-color="${c.card1}"/></linearGradient>
${markGradient("mk")}
<linearGradient id="rl" gradientUnits="userSpaceOnUse" x1="${x0}" y1="0" x2="${x1}" y2="0"><stop offset="0" stop-color="#a8c6ff"/><stop offset=".55" stop-color="#6ea0ff"/><stop offset="1" stop-color="#5996f9"/></linearGradient>
<linearGradient id="sp" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#a8c6ff"/><stop offset=".55" stop-color="#6ea0ff"/><stop offset="1" stop-color="#5996f9"/></linearGradient>
<linearGradient id="tg" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${grad[0]}"/><stop offset=".5" stop-color="${grad[1]}"/><stop offset="1" stop-color="${grad[2]}"/></linearGradient>
<linearGradient id="hg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6ea0ff" stop-opacity=".14"/><stop offset="1" stop-color="#5996f9" stop-opacity=".03"/></linearGradient>
<radialGradient id="pg" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#ffffff" stop-opacity=".95"/><stop offset=".35" stop-color="#8fb4ff" stop-opacity=".55"/><stop offset="1" stop-color="#5996f9" stop-opacity="0"/></radialGradient>
<pattern id="dots" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="1.2" cy="1.2" r="1.1" fill="${c.grid}"/></pattern>
</defs>
<rect width="${W}" height="${H}" rx="20" fill="url(#bg)"/>
<rect width="${W}" height="${H}" rx="20" fill="url(#dots)"/>
${lockup(c, X0, 26, 28)}
${dtxt(W - X0, 45, "COORDINATED DISCLOSURE", { size: 10.5, weight: 700, fill: c.accent, font: DMONO, ls: 1.6, anchor: "end" })}
<text x="${X0}" y="96" font-size="25" font-weight="700" letter-spacing="-.6" fill="${c.title}">From your private report <tspan fill="url(#tg)">to the advisory</tspan></text>
${dtxt(X0, 121, "Security → Advisories → Report a vulnerability, on GitHub: never a public issue, pull request or discussion.", { size: 13.5, weight: 450, fill: c.sub })}
<path d="M${x0} ${RY} H${x1}" stroke="url(#rl)" stroke-width="1.8" opacity=".3"/>
<path class="rail" d="M${x0} ${RY} H${x1}" stroke="url(#rl)" stroke-width="1.8"/>
${cards}
<circle class="pkt" r="10" fill="url(#pg)" style="offset-path:path('M${x0} ${RY} H${x1}')"/><circle class="pkt" r="3.4" fill="#ffffff" style="offset-path:path('M${x0} ${RY} H${x1}')"/>
${dtxt(X0, end + 30, "Test money only: do not test with real credentials, or against partners' systems. The full policy: docs/security/disclosure-policy.md", { size: 12, weight: 500, fill: c.faint })}
<rect x=".7" y=".7" width="${W - 1.4}" height="${H - 1.4}" rx="19.3" fill="none" stroke="${c.cardLine}" stroke-width="1.4"/>
</svg>
`.replaceAll(MARK_GREEN, "#5996f9");
}

// ---------------------------------------------------------------- JUDGES.md

export function judgesSvg(theme: Theme): string {
  const c = PAL[theme], j = FACTS.judges;
  const r = rail(c, [
    { n: "1", ic: "flow", title: "/judge: the tour", code: `${j.tourStops} stops, one sentence each` },
    { n: "2", ic: "ai", title: "/try: your test company", code: "a small invoice: the agent pays alone" },
    { n: "3", ic: "face", title: "Above the limit, you sign", code: "your passkey over the exact terms", tone: "green" },
    { n: "4", ic: "shield", title: "Change one cent", code: "refused · nothing paid", tone: "red" },
    { n: "5", ic: "log", title: "/proof: every figure", code: "each tile opens its run record", tone: "green" },
  ], 104);
  const nb = r.end + 16;
  const body = `
${eyebrow(c, "FOR JUDGES · 2 MINUTES · TEST MONEY", "The 2-minute path")}
${halo((104 + r.end) / 2, 280)}
${r.svg}
${note(c, nb, "lock", "Verify it yourself: offline, no keys", `npm run ${j.commands[0]} -- --check · npm run ${j.commands[1]}`)}
${foot(c, nb + 90, "Live calls on sandboxes and testnets · test money only")}`;
  return pframe(c, 640, nb + 112, `The 2-minute path for judges: 1, /judge, the tour on Home, ${j.tourStops} stops with one sentence each; 2, /try, your own test company, where the agent pays a small invoice alone within its limit; 3, above the limit you sign the exact terms with your passkey; 4, change one cent and it is refused, nothing paid; 5, /proof, every figure with the run record it is read from. Verify it yourself offline with no keys: npm run ${j.commands[0]} -- --check and npm run ${j.commands[1]}. Test money only.`, body);
}

// ---------------------------------------------------------------- docs/airwallex.md

export function airwallexSvg(theme: Theme): string {
  const c = PAL[theme], a = FACTS.airwallex;
  const r = rail(c, [
    { n: "1", ic: "ai", title: `Treasury agent plans ${a.proposal}`, code: `${a.invoice} · ${a.currency} ${a.amount} by ${a.method}` },
    { n: "2", ic: "flow", title: "A quote for the shortfall only", code: `fx/quotes/create · EUR ${a.buy} for USD ${a.sell}` },
    { n: "3", ic: "face", title: "The CFO signs with Face ID", code: `SHA-256 of the exact terms · ${a.approvedAt} UTC`, tone: "green" },
    { n: "4", ic: "bank", title: "Convert, then pay once", code: "transfers/create { metadata.approval_sha256 }" },
    { n: "5", ic: "doc", title: "PAID, and read back 6 Nov", code: `GET /transfers/{id} → ${a.hash.slice(0, 8)}… · fee ${a.fee}`, tone: "green" },
  ], 104);
  const nb = r.end + 16;
  const body = `
${eyebrow(c, "AIRWALLEX SANDBOX · MAIN RUN · 3 NOV", "The signed hash, in Airwallex's record")}
${halo((104 + r.end) / 2, 280)}
${r.svg}
${note(c, nb, "lock", "Same hash at Airwallex as the CFO signed", "npm run verify: also fails on amount, quote or fee", "green")}
${foot(c, nb + 90, "Sandbox only: PAID is the sandbox's simulation · test money")}`;
  return pframe(c, 640, nb + 112, `The signed hash in Airwallex's own record, main run of 3 November: 1, the Treasury agent plans ${a.proposal}, invoice ${a.invoice}, ${a.currency} ${a.amount} by ${a.method}; 2, an FX quote for the shortfall only, EUR ${a.buy} for USD ${a.sell}; 3, the CFO signs the SHA-256 of the exact terms with Face ID at ${a.approvedAt} UTC; 4, Purser converts, then creates the transfer once with metadata.approval_sha256; 5, PAID (simulated by the sandbox), fee EUR ${a.fee}, and read back with GET /transfers/{id} on 6 November: the same hash, ${a.hash.slice(0, 8)}. npm run verify also fails on a different amount, quote or fee. Test money only.`, body);
}

// ---------------------------------------------------------------- registry

export const ROOT_PICTURES = {
  governance: governanceSvg, roadmap: roadmapSvg, security: securitySvg, judges: judgesSvg, airwallex: airwallexSvg,
} as const;
export type Slug = keyof typeof ROOT_PICTURES;

/** Where each page shows its picture: right under the line `after` (the header's closing tag, or a heading), with its alt text. */
export const ROOT_PAGES: readonly { page: string; slug: Slug; after: string; alt: string }[] = [
  { page: "GOVERNANCE.md", slug: "governance", after: "</div>", alt: "How a change gets into main: propose, the required checks in CI, the maintainer's review, merge; and a release, a second maintainer and continuity if the maintainer is gone (animated)" },
  { page: "ROADMAP.md", slug: "roadmap", after: "</div>", alt: "Shipped so far, release by release, then the five intents; real customer money only after the go-live list and an outside security audit (animated)" },
  // Since 5 Dec 2026 SECURITY.md opens with a compact Purser Security section; the report flow sits under its own heading.
  { page: "SECURITY.md", slug: "security", after: "## Reporting a vulnerability", alt: `From your private report to the advisory: reported through GitHub's private form, acknowledged within ${FACTS.security.ackDays} working days, assessed within ${FACTS.security.assessDays}, fixed in private, a PATCH release, disclosed within ${FACTS.security.discloseDays} days, with credit by name (animated)` },
  { page: "JUDGES.md", slug: "judges", after: "</div>", alt: "The 2-minute path: the /judge tour, your own test company on /try, sign above the limit, one cent changed is refused, every figure on /proof; verify offline (animated)" },
  { page: "docs/airwallex.md", slug: "airwallex", after: "</div>", alt: "The main run at Airwallex: P-0005, a quote for the shortfall, the CFO's Face ID, the payout carrying the signed hash, read back (animated)" },
];

export function rootSvgs(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [slug, draw] of Object.entries(ROOT_PICTURES)) for (const t of ["dark", "light"] as const) out[pageFile(slug, t)] = draw(t);
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [f, s] of Object.entries(rootSvgs())) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, s); }
}
