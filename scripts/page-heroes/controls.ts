// The "controls" pages' pictures (2 December 2026, owner: every page in the README's contents tighter, with badges and
// an animated architecture picture that the GitHub iPhone app shows, which draws no Mermaid). One picture per page,
// dark and light, 640 wide, drawn with scripts/page-kit.ts and placed right under the page's centred header:
// - docs/security.md: the trust zones of its Mermaid diagram, the runner the only trusted one;
// - docs/controls.md: the 42 controls by the four questions (its bar chart), and by area;
// - docs/security/asvs-l2.md: pass and fail per ASVS chapter (its bar chart);
// - docs/security/openssf-gold.md: the 23 gold criteria (its pie chart) and the three that need a second person;
// - docs/security/release-verification.md: release.yml's jobs and the nightly checks (its flow chart).
// docs/how-it-works.md keeps the animated system map scripts/docs-anim.ts draws (REUSED), not a copy of it.
// Every figure is in FACTS, which test/page-heroes-controls.test.ts counts again from the pages and the workflows.
// `npx tsx scripts/page-heroes/controls.ts` writes the files.
import { writeFileSync } from "node:fs";
import { posix } from "node:path";
import { C, esc, FONT, frame, eyebrow, icon, mono, MONO, pageFile, pagePicture, type Pal, type Theme, type Tone } from "../page-kit.js";

/** The figures the pictures state; the test reads each again from its page or workflow. */
export const FACTS = {
  security: { zones: 6, attacks: 40 },
  controls: {
    controls: 42, implemented: 41, tested: 39, deployed: 18, verified: 0,
    areas: [["CC6", "access", 17], ["CC7", "audit trail", 7], ["CC8", "change", 4], ["A1", "recovery", 4], ["", "incidents", 4], ["", "secrets", 3], ["", "retention", 3]] as [string, string, number][],
  },
  asvs: {
    chapters: [["V1", 32, 4], ["V2", 15, 3], ["V3", 17, 0], ["V4", 8, 1], ["V5", 27, 0], ["V6", 7, 5], ["V7", 12, 0], ["V8", 13, 2], ["V9", 4, 3], ["V10", 4, 0], ["V11", 7, 1], ["V12", 14, 1], ["V13", 9, 1], ["V14", 21, 1]] as [string, number, number][],
    pass: 190, fail: 22, na: 47, total: 259,
  },
  gold: {
    project: 16923, criteria: 23, met: 20, unmet: 3, na: 0, silverSince: "19 Nov 2026",
    order: ["achieve_silver", "bus_factor", "contributors_unassociated", "copyright_per_file", "license_per_file", "repo_distributed", "small_tasks", "require_2FA", "secure_2FA", "code_review_standards", "two_person_review", "build_reproducible", "test_invocation", "test_continuous_integration", "test_statement_coverage90", "test_branch_coverage80", "crypto_used_network", "crypto_tls12", "hardened_site", "security_review", "hardening", "dynamic_analysis", "dynamic_analysis_enable_assertions"],
    unmetIds: ["bus_factor", "contributors_unassociated", "two_person_review"],
  },
  release: { jobs: ["gate", "release", "slsa-provenance", "publish"], verifyJobs: ["slsa", "reproduce"], cron: "41 2 * * *", nightly: "02:41 UTC", generator: "generator_generic_slsa3.yml" },
} as const;

/** The trust zones, each named as its subgraph in docs/security.md's Mermaid diagram (`mermaid`). */
export const ZONES = [
  { mermaid: "Untrusted: anything from outside", title: "Outside", ic: "doc", lines: ["invoices, e-mail", "x402 servers, /mcp"], key: "read as data" },
  { mermaid: "Untrusted: the models", title: "The models", ic: "ai", lines: ["Haiku · Sonnet · Opus", "fixed tools"], key: "no key, no URL" },
  { mermaid: "Untrusted for data: the relay", title: "The relay", ic: "plug", lines: ["Cloudflare Worker", "queues, never decides"], key: "untrusted for data" },
  { mermaid: "Trusted: the runner", title: "The runner", ic: "shield", lines: [], key: "" },
  { mermaid: "The CFO's phone", title: "The CFO's phone", ic: "face", lines: ["passkey, Face ID", "signs the SHA-256 of"], key: "the exact terms" },
  { mermaid: "The rails, each with its own limits", title: "The rails", ic: "bank", lines: ["Airwallex sandbox", "Alta testnet · Visa"], key: "each its own limits" },
] as const;

const W = 640;
const sans = (c: Pal, x: number, y: number, t: string, size: number, weight: number, col: string, anchor = "") =>
  `<text x="${x}" y="${y}"${anchor ? ` text-anchor="${anchor}"` : ""} font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${col}">${esc(t)}</text>`;
const card = (c: Pal, x: number, y: number, w: number, h: number, tone: "plain" | "ok" | "bad" = "plain") =>
  `<g filter="url(#sh)"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="18" fill="${c.card}" stroke="${tone === "ok" ? c.ok : tone === "bad" ? c.bad : c.line}" stroke-opacity="${tone === "plain" ? 1 : 0.5}" stroke-width="1.3"/></g>`;
const chip = (c: Pal, xRight: number, y: number, t: string, col: string) => {
  const w = Math.round(t.length * 7.4 + 18);
  return `<rect x="${xRight - w}" y="${y}" width="${w}" height="22" rx="11" fill="${c.chip}" stroke="${col}" stroke-opacity=".45"/>` +
    `<text x="${xRight - w / 2}" y="${y + 15}" text-anchor="middle" font-family="${MONO}" font-size="11" font-weight="700" letter-spacing="1" fill="${col}">${esc(t)}</text>`;
};
/** Bars that grow once when the picture loads; still under reduced motion (the kit's rule stops the rest). */
const GROW = `<style>.gx{animation:gx 1.4s cubic-bezier(.2,.7,.2,1) both;transform-box:fill-box;transform-origin:0 50%}.gy{animation:gy 1.4s cubic-bezier(.2,.7,.2,1) both;transform-box:fill-box;transform-origin:50% 100%}@keyframes gx{from{transform:scaleX(0)}}@keyframes gy{from{transform:scaleY(0)}}@media (prefers-reduced-motion: reduce){.gx,.gy{animation:none}}</style>`;
const footer = (c: Pal, y: number, ic: string, tone: Tone, title: string, line: string) =>
  `<rect x="30" y="${y}" width="580" height="58" rx="16" fill="${c.card}" stroke="${c.line}"/>${icon(ic, 44, y + 11, 36, tone)}` +
  sans(c, 94, y + 25, title, 15, 800, c.title) + mono(c, 94, y + 45, line, c.sub, 12.5, 500);

/** docs/security.md: the six trust zones; what comes in from the three untrusted ones is checked by the runner. */
export function securitySvg(theme: Theme): string {
  const c = C[theme], f = FACTS.security;
  const top = ZONES.slice(0, 3), runner = ZONES[3], low = ZONES.slice(4);
  const cw = 182, ch = 124, y0 = 130, ry = 304, rh = 148, ly = ry + rh + 46, lw = 282, lh = 124;
  const labels = ["as data", "checked by code", "verified"];
  const ups = top.map((z, i) => {
    const x = 30 + i * (cw + 17), cx = x + cw / 2;
    return card(c, x, y0, cw, ch, "bad") + icon(z.ic, x + 14, y0 + 14, 34, "red") + sans(c, x + 58, y0 + 37, z.title, 16, 800, c.title) +
      z.lines.map((l, j) => mono(c, x + 16, y0 + 70 + j * 20, l, c.sub, 12, 500)).join("") + mono(c, x + 16, y0 + 110, z.key, c.bad, 12, 700) +
      `<path d="M${cx} ${y0 + ch} V${ry}" stroke="${c.accent}" stroke-width="1.6" opacity=".3"/><path class="in" d="M${cx} ${y0 + ch} V${ry}" stroke="${c.accent}" stroke-width="1.6"/>` +
      `<circle class="pkt" r="4" fill="${c.accent}" style="offset-path:path('M${cx} ${y0 + ch} V${ry}');animation-delay:${i * 0.7}s"/>` +
      mono(c, cx + 9, y0 + ch + 29, labels[i]!, c.faint, 11.5, 600);
  }).join("");
  const downs = low.map((z, i) => {
    const x = 30 + i * (lw + 16), cx = x + lw / 2, g = i === 0;
    return `<path d="M${cx} ${ry + rh} V${ly}" stroke="${c.ok}" stroke-width="1.6" opacity=".3"/><path class="in" d="M${cx} ${ry + rh} V${ly}" stroke="${c.ok}" stroke-width="1.6"/>` +
      `<circle class="pkt" r="4" fill="${c.ok}" style="offset-path:path('M${cx} ${ry + rh} V${ly}');animation-delay:${1 + i * 1.2}s"/>` +
      mono(c, cx + 9, ry + rh + 28, g ? "terms, via the relay" : "idempotent payment", c.faint, 11.5, 600) +
      card(c, x, ly, lw, lh, g ? "ok" : "plain") + icon(z.ic, x + 16, ly + 16, 38, g ? "green" : "blue") + sans(c, x + 66, ly + 41, z.title, 16, 800, c.title) +
      z.lines.map((l, j) => mono(c, x + 18, ly + 74 + j * 20, l, c.sub, 12.5, 500)).join("") + mono(c, x + 18, ly + 112, z.key, g ? c.ok : c.accent, 12.5, 700);
  }).join("");
  const body = `
${eyebrow(c, "THREAT MODEL · TRUST BOUNDARIES", "Six zones. Only the runner holds keys.")}
${mono(c, 30, 118, "UNTRUSTED: EVERYTHING IT READS", c.bad, 11.5, 700)}
${ups}
<ellipse class="halo" cx="320" cy="${ry + rh / 2}" rx="330" ry="130" fill="url(#h)"/>
${card(c, 30, ry, 580, rh, "ok")}${icon(runner.ic, 48, ry + 20, 48, "green")}
${sans(c, 112, ry + 42, "The runner", 20, 800, c.title)}${chip(c, 592, ry + 24, "TRUSTED", c.ok)}
${sans(c, 112, ry + 64, "holds the payment keys and writes the ledger", 13.5, 500, c.sub)}
${mono(c, 48, ry + 96, "policy · fraud · velocity · approvals, in code", c.accent, 13, 600)}
${mono(c, 48, ry + 117, "executors re-check the approved terms' hash", c.accent, 13, 600)}
${mono(c, 48, ry + 138, "ledger + hash-chained audit log, append-only", c.ok, 13, 600)}
${downs}
<text x="30" y="${ly + lh + 36}" font-family="${FONT}" font-size="13" fill="${c.sub}">${f.attacks} attacks below, each with its STRIDE kind and its proof · test money only</text>`;
  return frame(c, W, ly + lh + 58, `Trust boundaries: ${f.zones} zones. Untrusted, and read as data only: outside documents and servers, the models (Claude, no key, no URL, fixed tools) and the relay (a Cloudflare Worker, untrusted for data). The runner is the only trusted zone: it holds the payment keys, checks policy, fraud, velocity and approvals in code, its executors re-check the approved terms' hash, and it writes the hash-chained audit log. The CFO's phone signs the SHA-256 of the exact terms with a passkey (Face ID), via the relay; the rails (Airwallex sandbox, Alta testnet, Visa) each keep their own limits. ${f.attacks} attacks in the table, each with its STRIDE kind and proof. Test money only.`, body);
}

/** docs/controls.md: the controls marked yes on each of the four questions, and how many each area has. */
export function controlsSvg(theme: Theme): string {
  const c = C[theme], f = FACTS.controls, n = f.controls;
  const rows = [
    { label: "Implemented", v: f.implemented, d: "the code or configuration is on main" },
    { label: "Tested", v: f.tested, d: "an automated test in test/ holds it" },
    { label: "Deployed", v: f.deployed, d: "a committed record shows it acting" },
    { label: "Independently verified", v: f.verified, d: "checked by an auditor or tester: none yet" },
  ];
  const bars = rows.map((r, i) => {
    const y = 104 + i * 76, zero = r.v === 0, col = zero ? c.bad : i === 2 ? c.accent : c.ok;
    return sans(c, 30, y + 20, r.label, 16, 800, c.title) + `<text x="610" y="${y + 20}" text-anchor="end" font-family="${MONO}" font-size="14" font-weight="800" fill="${col}">${r.v} of ${n}</text>` +
      `<rect x="30" y="${y + 31}" width="580" height="14" rx="7" fill="${c.chip}" stroke="${c.chipLine}" stroke-opacity=".5"/>` +
      (zero ? `<circle class="ping" cx="37" cy="${y + 38}" r="6" fill="${c.bad}"/><circle cx="37" cy="${y + 38}" r="4" fill="${c.bad}"/>`
        : `<rect class="gx" style="animation-delay:${(i * 0.25).toFixed(2)}s" x="30" y="${y + 31}" width="${((580 * r.v) / n).toFixed(1)}" height="14" rx="7" fill="${col}"/>`) +
      mono(c, 30, y + 64, r.d, c.sub, 12.5, 500);
  }).join("");
  const ay = 104 + 4 * 76 + 18, cw = 137, chh = 58;
  const areas = [...f.areas, ["", "in all", n] as [string, string, number]].map(([id, name, k], i) => {
    const x = 30 + (i % 4) * (cw + 10.6), y = ay + 14 + Math.floor(i / 4) * (chh + 10), last = i === f.areas.length;
    return `<rect x="${x.toFixed(1)}" y="${y}" width="${cw}" height="${chh}" rx="14" fill="${last ? c.okSoft : c.card}" stroke="${last ? c.ok : c.line}" stroke-opacity="${last ? 0.5 : 1}"/>` +
      `<text x="${(x + 14).toFixed(1)}" y="${y + 27}" font-family="${FONT}" font-size="20" font-weight="800" fill="${last ? c.ok : c.title}">${k}</text>` +
      mono(c, +(x + 14).toFixed(1), y + 47, id ? `${id} ${name}` : name, c.sub, 12, 600);
  }).join("");
  const fy = ay + 14 + 2 * (chh + 10) + 8;
  const body = `
${GROW}
${eyebrow(c, "SOC 2 STYLE · FOUR QUESTIONS EACH", `${n} controls, and what holds each`)}
<ellipse class="halo" cx="320" cy="250" rx="330" ry="170" fill="url(#h)"/>
${bars}
${mono(c, 30, ay + 2, "CONTROLS BY AREA", c.accent, 11.5, 700)}
${areas}
${footer(c, fy, "lock", "red", "Not a SOC 2 report: no auditor has tested these", "written by Claude from the repository · test money only")}`;
  return frame(c, W, fy + 84, `${n} controls in SOC 2 style, four questions each: implemented ${f.implemented} of ${n}, tested ${f.tested}, deployed as a committed record shows ${f.deployed}, independently verified ${f.verified}. By area: ${f.areas.map(([id, name, k]) => `${id ? `${id} ` : ""}${name} ${k}`).join(", ")}. Not a SOC 2 report and not an audit; test money only.`, body);
}

/** docs/security/asvs-l2.md: pass and fail per chapter, stacked, on one scale. */
export function asvsSvg(theme: Theme): string {
  const c = C[theme], f = FACTS.asvs;
  const max = Math.max(...f.chapters.map(([, p, x]) => p + x));
  const base = 352, hgt = 216, x0 = 60, slot = (610 - x0) / f.chapters.length, bw = 24, k = hgt / max;
  const grid = [10, 20, 30].map((v) => `<path d="M${x0} ${(base - v * k).toFixed(1)} H610" stroke="${c.line}" stroke-dasharray="3 5"/>` + mono(c, 30, +(base - v * k + 4).toFixed(1), String(v), c.faint, 11, 500)).join("");
  const cols = f.chapters.map(([id, p, x], i) => {
    const cx = x0 + slot * i + slot / 2, bx = (cx - bw / 2).toFixed(1), ph = p * k, xh = x * k, d = `animation-delay:${(i * 0.06).toFixed(2)}s`;
    return `<g class="gy" style="${d}"><rect x="${bx}" y="${(base - ph).toFixed(1)}" width="${bw}" height="${ph.toFixed(1)}" rx="4" fill="${c.ok}"/>` +
      (x ? `<rect x="${bx}" y="${(base - ph - xh).toFixed(1)}" width="${bw}" height="${xh.toFixed(1)}" rx="3" fill="${c.bad}"/>` : "") + `</g>` +
      `<text x="${cx.toFixed(1)}" y="${(base - ph + 15).toFixed(1)}" text-anchor="middle" font-family="${MONO}" font-size="11" font-weight="700" fill="#fff">${p}</text>` +
      (x ? `<text x="${cx.toFixed(1)}" y="${(base - ph - xh - 6).toFixed(1)}" text-anchor="middle" font-family="${MONO}" font-size="11.5" font-weight="800" fill="${c.bad}">${x}</text>` : "") +
      `<text x="${cx.toFixed(1)}" y="${base + 20}" text-anchor="middle" font-family="${MONO}" font-size="11.5" font-weight="600" fill="${c.sub}">${id}</text>`;
  }).join("");
  const ly = base + 50;
  const legend = [[c.ok, `pass ${f.pass}`], [c.bad, `fail ${f.fail}, each with a plan`], [c.faint, `n/a ${f.na}`]].map(([col, t], i) => {
    const x = [30, 162, 430][i]!;
    return `<rect x="${x}" y="${ly - 11}" width="12" height="12" rx="3" fill="${col}"/>` + mono(c, x + 20, ly, t!, c.title, 12.5, 600);
  }).join("");
  const body = `
${GROW}
${eyebrow(c, "OWASP ASVS 4.0.3 · LEVEL 2", `${f.pass} pass, ${f.fail} fail, of ${f.pass + f.fail} that apply`)}
<ellipse class="halo" cx="330" cy="250" rx="320" ry="150" fill="url(#h)"/>
${grid}<path d="M${x0} ${base} H610" stroke="${c.sub}" stroke-opacity=".5"/>
${cols}
${legend}
${footer(c, ly + 22, "shield", "blue", `${f.total} Level 2 requirements, V1 to V14`, "a self-assessment by Claude · not a certification or audit")}`;
  return frame(c, W, ly + 106, `OWASP ASVS 4.0.3 Level 2, per chapter, pass and fail: ${f.chapters.map(([id, p, x]) => `${id} ${p} pass, ${x} fail`).join("; ")}. In all ${f.pass} pass and ${f.fail} fail of the ${f.pass + f.fail} that apply, ${f.na} not applicable, ${f.total} requirements. A self-assessment, not a certification and not an audit.`, body);
}

/** docs/security/openssf-gold.md: the ladder, every gold criterion as a tile, and the three a commit cannot close. */
export function goldSvg(theme: Theme): string {
  const c = C[theme], f = FACTS.gold;
  const steps = [["Passing", "met", c.ok], ["Silver", `since ${f.silverSince}`, c.ok], ["Gold", "not yet", c.bad]] as const;
  const ladder = steps.map(([t, s, col], i) => {
    const x = 30 + i * 198;
    return `<rect x="${x}" y="100" width="184" height="50" rx="14" fill="${c.card}" stroke="${col}" stroke-opacity=".5"/>` +
      (i === 2 ? `<circle class="ping" cx="${x + 22}" cy="125" r="7" fill="${col}"/>` : "") + `<circle cx="${x + 22}" cy="125" r="6" fill="${col}"/>` +
      sans(c, x + 38, 122, t, 15, 800, c.title) + mono(c, x + 38, 140, s, c.sub, 11.5, 600);
  }).join("");
  const ts = 56, gap = 12.6, x0 = 30 + (580 - (8 * ts + 7 * gap)) / 2, ty = 172;
  const tiles = f.order.map((id, i) => {
    const x = +(x0 + (i % 8) * (ts + gap)).toFixed(1), y = ty + Math.floor(i / 8) * (ts + 12), bad = (f.unmetIds as readonly string[]).includes(id), cx = x + ts / 2, cy = y + ts / 2;
    return `<rect x="${x}" y="${y}" width="${ts}" height="${ts}" rx="14" fill="${bad ? c.badSoft : c.okSoft}" stroke="${bad ? c.bad : c.ok}" stroke-opacity=".55"/>` +
      (bad ? `<circle class="ping" cx="${cx}" cy="${cy}" r="12" fill="${c.bad}" opacity=".5"/><path class="lock" d="M${cx - 8} ${cy - 8}l16 16M${cx + 8} ${cy - 8}l-16 16" stroke="${c.bad}" stroke-width="3" stroke-linecap="round"/>`
        : `<path d="M${cx - 10} ${cy}l6.5 6.5 13.5-14" fill="none" stroke="${c.ok}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`);
  }).join("");
  const uy = ty + 3 * (ts + 12) + 10;
  const why = ["one maintainer: bus factor 1", "one significant contributor", "no second person reviews"];
  const unmet = f.unmetIds.map((id, i) => mono(c, 50, uy + 76 + i * 40, id, c.bad, 13.5, 700) + mono(c, 50, uy + 94 + i * 40, why[i]!, c.sub, 12, 500)).join("");
  const body = `
${eyebrow(c, `OPENSSF BEST PRACTICES · PROJECT ${f.project}`, `Gold: ${f.met} of ${f.criteria} criteria met`)}
<ellipse class="halo" cx="320" cy="270" rx="330" ry="150" fill="url(#h)"/>
${ladder}
${tiles}
${card(c, 30, uy, 580, 188, "bad")}${icon("lock", 48, uy + 16, 38, "red")}
${sans(c, 100, uy + 33, `${f.unmet} MUSTs stay Unmet`, 16, 800, c.title)}
${mono(c, 100, uy + 52, "no commit closes them: they need a second person", c.sub, 12, 500)}
${unmet}
<text x="30" y="${uy + 220}" font-family="${FONT}" font-size="13" fill="${c.sub}">${f.met} Met · ${f.unmet} Unmet · ${f.na} N/A · each criterion with an answer to paste</text>`;
  return frame(c, W, uy + 244, `OpenSSF Best Practices, project ${f.project}: passing met, silver since ${f.silverSince}, gold not yet. Of the ${f.criteria} gold criteria ${f.met} are Met, ${f.unmet} Unmet and ${f.na} N/A. The ${f.unmet} Unmet MUSTs, ${f.unmetIds.join(", ")}, need a second, unaffiliated person: the project has one maintainer, one significant contributor and no second reviewer.`, body);
}

/** docs/security/release-verification.md: release.yml's four jobs on a rail, then release-verify.yml's two checks. */
export function releaseSvg(theme: Theme): string {
  const c = C[theme], f = FACTS.release;
  const steps = [
    { ic: "shield", title: "Only a commit CI passed on main", code: `job ${f.jobs[0]} · scripts/release-gate.ts` },
    { ic: "doc", title: "Build the files from the tag", code: `job ${f.jobs[1]} · git archive · npm sbom` },
    { ic: "lock", title: "Sign SLSA Build L3 provenance", code: `${f.generator} · Sigstore` },
    { ic: "log", title: "Publish the release", code: ".tar.gz · .sbom.cdx.json · SHA256SUMS" },
  ];
  const X = 52, CX = 88, CW = 522, H = 78, GAP = 12, TOP = 104, y = (i: number) => TOP + i * (H + GAP);
  const r0 = y(0) + H / 2, r1 = y(3) + H / 2;
  const cards = steps.map((s, i) => {
    const yy = y(i);
    return card(c, CX, yy, CW, H) + icon(s.ic, CX + 16, yy + 17, 44) + sans(c, CX + 74, yy + 34, s.title, 17, 800, c.title) + mono(c, CX + 74, yy + 58, s.code, c.accent, 13, 600) +
      `<circle cx="${X}" cy="${yy + H / 2}" r="15" fill="${c.card2}" stroke="${c.accent}" stroke-width="2"/><text x="${X}" y="${yy + H / 2 + 5}" text-anchor="middle" font-family="${MONO}" font-size="14" font-weight="800" fill="${c.accent}">${i + 1}</text>`;
  }).join("");
  const vy = y(3) + H + 46, vw = 282, vh = 128;
  const checks = [
    { ic: "shield", title: "slsa-verifier", lines: [`job ${f.verifyJobs[0]}`, "--source-tag pinned"], res: "PASSED" },
    { ic: "flow", title: "Rebuild from the tag", lines: [`job ${f.verifyJobs[1]}`, "release-reproduce.sh, twice"], res: "REPRODUCED" },
  ].map((k, i) => {
    const x = 30 + i * (vw + 16);
    return card(c, x, vy, vw, vh, "ok") + icon(k.ic, x + 16, vy + 16, 38, "green") + sans(c, x + 66, vy + 41, k.title, 16, 800, c.title) +
      k.lines.map((l, j) => mono(c, x + 18, vy + 72 + j * 18, l, c.sub, 12.5, 500)).join("") +
      `<text class="lock" x="${x + 18}" y="${vy + 112}" font-family="${MONO}" font-size="13" font-weight="800" letter-spacing="1" fill="${c.ok}">${k.res}</text>`;
  }).join("");
  const body = `
${eyebrow(c, "RELEASE.YML · SLSA BUILD L3 · REPRODUCIBLE", "From a tag to a release you can check")}
<ellipse class="halo" cx="330" cy="${(r0 + r1) / 2}" rx="320" ry="200" fill="url(#h)"/>
<path d="M${X} ${r0} V${r1}" stroke="url(#rl)" stroke-width="2.4" opacity=".35"/>
<path class="rail" d="M${X} ${r0} V${r1}" stroke="url(#rl)" stroke-width="2.4"/>
<circle class="pkt" r="5.5" fill="${c.ok}" style="offset-path:path('M${X} ${r0} V${r1}')"/>
${cards}
${mono(c, 30, vy - 16, `release-verify.yml · nightly ${f.nightly} · after each release`, c.ok, 12.5, 700)}
${checks}
<text x="30" y="${vy + vh + 34}" font-family="${FONT}" font-size="13" fill="${c.sub}">Read-only: a read token, no credentials kept, nothing uploaded</text>`;
  return frame(c, W, vy + vh + 56, `From a tag to a release you can check: release.yml's jobs, 1 ${f.jobs[0]} (only a commit whose CI passed on main), 2 ${f.jobs[1]} (git archive of the tag, npm sbom, SHA256SUMS), 3 ${f.jobs[2]} (${f.generator}, signed through Sigstore), 4 ${f.jobs[3]} (tarball, bill of materials, SHA256SUMS, provenance). release-verify.yml then runs every night at ${f.nightly} and after each release: job ${f.verifyJobs[0]}, slsa-verifier with the tag pinned, PASSED; job ${f.verifyJobs[1]}, the tarball rebuilt from the tag twice, REPRODUCED. Read-only.`, body);
}

/** Each page, its picture's slug, the line the picture follows (two lines on) and its alt text. */
export const PAGES = [
  { page: "docs/security.md", slug: "security-trust", draw: securitySvg, after: "</div>", alt: "Trust boundaries: three untrusted zones (outside documents, the models, the relay) feed the runner, the only trusted zone, which holds the keys and checks everything in code; the CFO's phone signs the exact terms, the rails keep their own limits (animated)" },
  { page: "docs/controls.md", slug: "controls", draw: controlsSvg, after: "</div>", alt: "42 controls, four questions each: implemented 41, tested 39, deployed as a record shows 18, independently verified 0; and the controls by area. Not a SOC 2 report (animated)" },
  { page: "docs/security/asvs-l2.md", slug: "asvs-l2", draw: asvsSvg, after: "</div>", alt: "OWASP ASVS 4.0.3 Level 2 per chapter, V1 to V14: 190 pass and 22 fail of the 212 that apply, 47 not applicable; a self-assessment (animated)" },
  { page: "docs/security/openssf-gold.md", slug: "openssf-gold", draw: goldSvg, after: "</div>", alt: "OpenSSF Best Practices: passing and silver met, gold not yet; 20 of the 23 gold criteria Met, 3 Unmet (bus_factor, contributors_unassociated, two_person_review), each needing a second person (animated)" },
  { page: "docs/security/release-verification.md", slug: "release-verification", draw: releaseSvg, after: "</div>", alt: "From a tag to a release you can check: release.yml's jobs gate, release, slsa-provenance and publish; then release-verify.yml, nightly and after each release, runs slsa-verifier (PASSED) and rebuilds the tarball from the tag (REPRODUCED) (animated)" },
] as const;

/** A page that shows an animation another script draws, right under its header, instead of a copy of it. */
export const REUSED = [{ page: "docs/how-it-works.md", file: "docs/assets/anim/architecture-live", after: "</div>" }] as const;

export function pictureFor(p: (typeof PAGES)[number]): string {
  return pagePicture(p.slug, posix.dirname(p.page), p.alt);
}

export function pageSvgs(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of PAGES) for (const t of ["dark", "light"] as const) out[pageFile(p.slug, t)] = p.draw(t);
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [f, s] of Object.entries(pageSvgs())) writeFileSync(f, s);
}
