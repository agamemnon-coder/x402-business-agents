// The README's proof strip (17 Nov, owner: "one calm, branded set" in place of the static shields under the title).
// One SVG per theme, shown with <picture> as the banner is; CSS animation only, played once and done by 2 s, stopped by
// prefers-reduced-motion; no script, no external link, no web font, so GitHub shows it in an <img>. Partner names are
// text, no logos. Every figure is read here from its record:
//   partners' status   a live run of each in the run records (the tiles on /proof count them; test/readme-glance.test.ts)
//   Claude's decisions the long run of 20 Nov (src/redesign/run.ts longRun(), as /proof's Claude tile reads it; the
//                      main run of 3 Nov, 24, until 20 Nov and when the long run's record is missing)
//   tests passing      docs/assets/test-summary.json (the last full run, `npm run test-count`)
//   verification       the latest docs/evidence/verification-*.json (`npm run verify-all`; 20 Nov since 20 Nov)
//   attacks            the zero-trust harness's attacks on the payment path, ZERO_TRUST_RECORD (2 Dec: one set of
//                      headline numbers; Home, /security and /proof name the same figure the same way). From 20 Nov
//                      to 2 Dec the strip showed the red team's full re-run, RED_TEAM_RECORD, kept as recorded.
// Written by `npm run readme:strip`; test/readme-proof-strip.test.ts redraws both and compares.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { readFileSync, writeFileSync } from "node:fs";
import { loadRecord, longRun, split } from "../src/redesign/run.js";
import { latestVerificationReport } from "../src/redesign/proofRuns.js";
import { zeroTrustTotals } from "../src/redesign/securityEvidence.js";

/** "30 Oct" from an ISO time: the day a record ran. */
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** The newest full run of the red team (`npm run redteam -- --no-model --out ...`): the strip's red-team figure. */
export const RED_TEAM_RECORD = "docs/redteam/rerun-2026-11-20.json";
/** The zero-trust harness's report (`npm run zero-trust`): the strip's attacks figure since 2 Dec. */
export const ZERO_TRUST_RECORD = "docs/zero-trust/report.json";

export const STRIP_FILES = { light: "docs/assets/readme/proof-strip-light.svg", dark: "docs/assets/readme/proof-strip-dark.svg" } as const;
type Theme = keyof typeof STRIP_FILES;
const read = (p: string) => readFileSync(p, "utf8");

export interface StripFigures {
  decisions: number;
  /** `day`: the day of the record ("20 Nov"), shown beside the figure (outside audit, 22 Nov); null when it has none. */
  tests: { passed: number; total: number; skipped: number; failed: number; day: string | null };
  verification: { file: string; passed: number; couldNotRun: number; failed: number; day: string | null };
  attacks: { file: string; run: number; stopped: number; moved: number; day: string };
}

/** The newest verification report in docs/evidence/ (by its date in the file name). */
export function latestVerification(): string {
  const file = latestVerificationReport();
  if (!file) throw new Error("no docs/evidence/verification-*.json");
  return file;
}

export function stripFigures(): StripFigures {
  const t = JSON.parse(read("docs/assets/test-summary.json")) as { total: number; passed: number; failed: number; skipped: number; date?: string };
  const file = latestVerification();
  const v = JSON.parse(read(file)) as { summary: string; started_at?: string };
  const m = /^(\d+) checks passed, (\d+) could not run here, (\d+) failed$/.exec(v.summary);
  if (!m) throw new Error(`${file}: unexpected summary "${v.summary}"`);
  const zr = JSON.parse(read(ZERO_TRUST_RECORD)) as Parameters<typeof zeroTrustTotals>[0] & { generated: { date: string } };
  const zt = zeroTrustTotals(zr);
  return {
    decisions: longRun()?.byClaude ?? split(loadRecord().record).byClaude,
    tests: { passed: t.passed, total: t.total, skipped: t.skipped, failed: t.failed, day: t.date ? dayOf(`${t.date}T12:00:00Z`) : null },
    verification: { file, passed: Number(m[1]), couldNotRun: Number(m[2]), failed: Number(m[3]), day: v.started_at ? dayOf(v.started_at) : null },
    attacks: { file: ZERO_TRUST_RECORD, run: zt.run, stopped: zt.stopped, moved: zt.moved, day: dayOf(`${zr.generated.date}T12:00:00Z`) },
  };
}

/** The partners' cells: name, then status. */
export function stripPartners(f = stripFigures()): [string, string][] {
  return [["Airwallex", "sandbox"], ["Alta (formerly Metal)", "testnet"], ["Visa via Airi", "sandbox"], ["T:0", "sandbox ledger"], ["Claude", `${f.decisions} decisions, live`]];
}

const on = (day: string | null) => (day ? ` (${day})` : "");
const dayFirst = (day: string | null) => (day ? `${day} · ` : "");

/** The attacks figure in the canonical words (src/redesign/headline.ts): "55 attacks on the payment path stopped, money moved in 0". */
export const attacksWords = (f: StripFigures): string => `${f.attacks.stopped === f.attacks.run ? f.attacks.stopped : `${f.attacks.stopped} of ${f.attacks.run}`} attacks on the payment path stopped, money moved in ${f.attacks.moved}`;

/** The strip's alt text in the README: the same words the picture shows. */
export function stripAlt(f = stripFigures()): string {
  const p = stripPartners(f).map(([n, s]) => `${n} ${s}`).join("; ");
  return `From the records, test money: ${p}. ${fmt(f.tests.passed)} tests passing${on(f.tests.day)}; ${f.verification.passed} checks passed, ${f.verification.failed} failed${on(f.verification.day)}; ${attacksWords(f)} (zero-trust harness, ${f.attacks.day}, test world).`;
}

const SANS = `ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const r1 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => n.toLocaleString("en-US");

// GitHub's own neutrals, one accent (blue); green only beside a word.
const PAL = {
  light: { bg: "#ffffff", card: "#f6f8fa", line: "#d1d9e0", ink: "#1f2328", ink2: "#59636e", muted: "#656d76", accent: "#0969da", track: "#dde3ea", good: "#1a7f37", warn: "#9a6700", markBg: "#0b1220", markInk: "#ffffff" },
  dark: { bg: "#0d1117", card: "#151b23", line: "#3d444d", ink: "#e6edf3", ink2: "#9198a1", muted: "#8b949e", accent: "#4493f8", track: "#262c36", good: "#3fb950", warn: "#d29922", markBg: "#f0f3f6", markInk: "#0b1220" },
} as const;

// Width of a line of text, estimated (the strip is laid out once, here; the test pins the result).
const tw = (s: string, size: number, bold = false) => [...s].reduce((w, ch) => w + (/[ il.,:;()'|!]/.test(ch) ? 0.3 : /[mwMW]/.test(ch) ? 0.85 : /[A-Z0-9]/.test(ch) ? 0.64 : 0.54), 0) * size * (bold ? 1.04 : 1);

const W = 960, H = 156, M = 14, BRAND = 140, RX0 = M + BRAND + 14, RW = W - RX0 - M, GAP = 8;

export function proofStripSvg(theme: Theme, f = stripFigures()): string {
  const c = PAL[theme];
  let n = 0;
  const delay = () => r1(0.1 + 0.08 * n++);

  // Row 1: the partners, each a chip with a status dot.
  const chips = stripPartners(f).map(([name, status]) => ({ name, status, w: 34 + Math.max(tw(name, 13.5, true), tw(status, 11.5)) }));
  const extra = (RW - chips.reduce((s, x) => s + x.w, 0) - GAP * (chips.length - 1)) / chips.length;
  if (extra < 0) throw new Error("the partners do not fit on one row");
  let x = RX0;
  const row1 = chips.map(({ name, status, w }) => {
    const cw = w + extra, out = `<g class="in" style="animation-delay:${delay()}s"><rect x="${r1(x) + 0.5}" y="${M + 0.5}" width="${r1(cw - 1)}" height="47" rx="9" fill="${c.card}" stroke="${c.line}"/>
<circle cx="${r1(x + 16)}" cy="${M + 18}" r="4" fill="${c.good}"/><text x="${r1(x + 27)}" y="${M + 23}" font-size="13.5" font-weight="600" fill="${c.ink}">${esc(name)}</text>
<text x="${r1(x + 27)}" y="${M + 39}" font-size="11.5" fill="${c.ink2}">${esc(status)}</text></g>`;
    x += cw + GAP;
    return out;
  }).join("\n");

  // Row 2: three figures, each with a bar of its parts.
  const FW = (RW - 2 * GAP) / 3, FY = M + 48 + 10, FH = H - FY - M;
  const fig = (i: number, value: string, label: string, sub: string, parts: [number, string][]) => {
    const fx = RX0 + i * (FW + GAP), bw = FW - 28, total = parts.reduce((s, [v]) => s + v, 0);
    let bx = fx + 14;
    const bars = parts.map(([v, col]) => { const w = (v / total) * bw, r = `<rect x="${r1(bx)}" y="${FY + FH - 14}" width="${r1(Math.max(w, 0))}" height="4" fill="${col}"/>`; bx += w; return r; }).join("");
    return `<g class="in" style="animation-delay:${delay()}s"><rect x="${r1(fx) + 0.5}" y="${FY + 0.5}" width="${r1(FW - 1)}" height="${FH - 1}" rx="9" fill="${c.card}" stroke="${c.line}"/>
<text x="${r1(fx + 14)}" y="${FY + 31}" fill="${c.ink}"><tspan font-size="25" font-weight="650" letter-spacing="-0.4">${esc(value)}</tspan><tspan dx="7" font-size="13" font-weight="600" fill="${c.ink2}">${esc(label)}</tspan></text>
<text x="${r1(fx + 14)}" y="${FY + 49}" font-size="11.5" fill="${c.muted}">${esc(sub)}</text>
<rect x="${r1(fx + 14)}" y="${FY + FH - 14}" width="${r1(bw)}" height="4" rx="2" fill="${c.track}"/><g class="grow">${bars}</g></g>`;
  };
  const { tests: t, verification: v, attacks: a } = f;
  const row2 = [
    fig(0, fmt(t.passed), "tests passing", `${dayFirst(t.day)}${t.failed} failed, ${t.skipped} skipped · test-summary.json`, [[t.passed, c.accent], [t.total - t.passed, c.track]]),
    fig(1, String(v.passed), "checks passed", `${dayFirst(v.day)}${v.failed} failed, ${v.couldNotRun} could not run · verify-all`, [[v.passed, c.accent], [v.couldNotRun, c.track]]),
    fig(2, a.stopped === a.run ? String(a.stopped) : `${a.stopped} of ${a.run}`, "attacks stopped", `${a.day} · payment path · money moved in ${a.moved} · test world`, [[a.stopped, c.accent], [a.run - a.stopped, c.warn]]),
  ].join("\n");

  // The brand: the site header's mark (docs/assets/brand/purser-mark.svg, drawn at 44 px), the name, what this is.
  const mark = `<g class="in" style="animation-delay:0s"><rect x="${M + 8}" y="${M + 12}" width="44" height="44" rx="13.2" fill="${c.markBg}"/>
<g transform="translate(${M + 8 + 10.27} ${M + 12 + 10.27}) scale(0.978)" fill="none" stroke="${c.markInk}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z"/><path d="M16 8 2 22"/><path d="M17.5 15H9M20.2 10.5h-6.7"/></g>
<text x="${M + 8}" y="${M + 86}" font-size="19" font-weight="650" letter-spacing="-0.2" fill="${c.ink}">Purser</text>
<text x="${M + 8}" y="${M + 106}" font-size="11.5" fill="${c.ink2}">Proof from the records</text>
<text x="${M + 8}" y="${M + 122}" font-size="11.5" font-weight="600" fill="${c.warn}">Test money only</text></g>`;

  const desc = `${stripAlt(f)} Drawn from the records by scripts/readme-proof-strip.ts.`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-labelledby="t d">
<title id="t">Purser: proof from the records</title>
<desc id="d">${esc(desc)}</desc>
<style>
text{font-family:${SANS}}
.in{animation:in .5s cubic-bezier(.2,.7,.3,1) both}@keyframes in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
.grow{transform-box:fill-box;transform-origin:left center;animation:grow .7s cubic-bezier(.2,.7,.3,1) 1.1s both}@keyframes grow{from{transform:scaleX(0)}to{transform:none}}
@media (prefers-reduced-motion:reduce){.in,.grow{animation:none}}
</style>
<rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="14" fill="${c.bg}" stroke="${c.line}"/>
<line x1="${RX0 - 7.5}" y1="${M + 6}" x2="${RX0 - 7.5}" y2="${H - M - 6}" stroke="${c.line}"/>
${mark}
${row1}
${row2}
</svg>
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const f = stripFigures();
  for (const theme of ["light", "dark"] as const) writeFileSync(STRIP_FILES[theme], proofStripSvg(theme, f));
  console.log(`wrote ${STRIP_FILES.light} and ${STRIP_FILES.dark}`, f);
}
