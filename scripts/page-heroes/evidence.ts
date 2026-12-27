// The evidence pages' headers and pictures (2 December 2026, owner: every page in the README's contents tighter, with
// badges and an animated architecture picture that the GitHub app shows on a phone). Four pages, each opened by the
// centred header of scripts/page-kit.ts and one picture, dark and light, under it:
// - docs/evidence/coverage.md: the run, the measured scope, the product's statements and branches, the floor.
// - docs/evidence/formal-model.md: the spec and its bound, TLC's states, what must hold, the planted bugs it must catch.
// - docs/evidence/mutation-testing.md: plant a bug, run the group's tests, every mutant classified, the result.
// - docs/redteam/learning-loop.md: generate, promote, replay, and the corpus as it stands.
// Every number is in FACTS, which test/page-heroes-evidence.test.ts reads back from the records and the code.
// `npx tsx scripts/page-heroes/evidence.ts` writes the pictures and puts each header and picture at the top of its page
// (the pages are written by hand; only their top comes from here).
import { readFileSync, writeFileSync } from "node:fs";
import { posix } from "node:path";
import { readCorpus } from "../../src/redteam/corpus.js";
import { badge, C, CI_BADGE, esc, eyebrow, FONT, frame, icon, mono, MONO, pageFile, pageHeader, pagePicture, type Pal, type Theme } from "../page-kit.js";

/** The facts the headers and pictures state, each checked against its record or the code by the test. */
const CORPUS = readCorpus(new URL("../../", import.meta.url).pathname);
const of = (surface: string) => CORPUS.filter((c) => c.surface === surface).length;

export const FACTS = {
  coverage: {
    // docs/evidence/coverage.json: run.commit, scopes.product.after; vitest.config.ts thresholds; test/coverage-areas.ts.
    run: "a005340a",
    files: 1_367,
    statements: { covered: 108_969, total: 116_846 },
    branches: { covered: 79_760, total: 94_552 },
    floor: { statements: 91, branches: 80 },
    areas: 13,
    areaFloor: 90,
  },
  formal: {
    // docs/evidence/formal-model.md (the Result table), formal/PurserPayment.cfg, scripts/formal.sh.
    states: "3,725,769",
    depth: 34,
    bound: { proposals: 2, crashes: 2, edits: 1, losses: 2, runs: 2 },
    invariants: ["NeverPaidTwice", "OnlySignedTermsPaid", "RecordedIsReal", "TypeOK"],
    properties: ["WebhooksMoveNoMoney", "NothingSentWhenHeldOrCancelled", "EveryPaymentEndsKnownOrWithAPerson"],
    bugs: [["no_idem_key", "NeverPaidTwice"], ["no_hash_check", "OnlySignedTermsPaid"], ["webhook_trusted", "WebhooksMoveNoMoney"], ["no_hold_check", "NothingSentWhenHeldOrCancelled"]],
    tlc: "2.19",
    release: "v1.7.4",
    // docs/evidence/formal-approval-model.json (TLC's runs of formal/PurserApproval.tla), formal/vectors/approval-guard.json.
    approval: {
      states: "4,049,100",
      attackerSteps: 2,
      properties: 9,
      mutations: 13,
      assumptions: 4,
      vectors: 376,
      replayed: 376,
    },
  },
  mutation: {
    // docs/evidence/mutation-testing.json, read by mutation() in src/redesign/securityEvidence.ts.
    caught: 4_502,
    killable: 4_502,
    byRun: 4_404,
    byHand: 98,
    equivalent: 102,
    unreachable: 30,
    groups: 16,
    scoreBefore: 83.9,
    scoreAfter: 95.0,
    defectsFixed: 1,
    defectPr: 511,
  },
  loop: {
    // docs/redteam/corpus/ (readCorpus), src/redteam/corpus.ts SURFACES, src/cli/redteamNight.ts, the weekly workflow.
    // Counted from the files, so a week's new cases need only this script run again.
    cases: CORPUS.length,
    bySurface: { agent: of("agent"), try: of("try"), tap: of("tap"), passkey: of("passkey"), other: CORPUS.length - of("agent") - of("try") - of("tap") - of("passkey") },
    gotThrough: CORPUS.filter((c) => c.first_outcome === "not_blocked").length,
    surfaces: 8,
    capUsd: 55,
    weeklyUsd: 10,
    weekly: "Sat 03:41 UTC",
  },
} as const;

const n = (x: number) => x.toLocaleString("en-US");
const pct = (c: { covered: number; total: number }) => ((100 * c.covered) / c.total).toFixed(1);
const F = FACTS;

// ---- drawing helpers, on the kit's palette -------------------------------------------------------------------------
const X = 52, CX = 88, W = 522, TX = CX + 82;
const title = (c: Pal, x: number, y: number, t: string, size = 19) => `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="800" fill="${c.title}">${esc(t)}</text>`;
const text = (c: Pal, x: number, y: number, t: string, col: string, size = 13, weight = 500, anchor = "start") =>
  `<text x="${x}" y="${y}" text-anchor="${anchor}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${col}">${esc(t)}</text>`;
const card = (c: Pal, y: number, h: number, green = false) =>
  `<g filter="url(#sh)"><rect x="${CX}" y="${y}" width="${W}" height="${h}" rx="18" fill="${c.card}" stroke="${green ? c.ok : c.line}" stroke-opacity="${green ? 0.45 : 1}" stroke-width="1.3"/></g>`;
const num = (c: Pal, y: number, label: string, green = false) => {
  const col = green ? c.ok : c.accent;
  return `<circle cx="${X}" cy="${y}" r="15" fill="${c.card2}" stroke="${col}" stroke-width="2"/>` +
    `<text x="${X}" y="${y + 5}" text-anchor="middle" font-family="${MONO}" font-size="14" font-weight="800" fill="${col}">${label}</text>`;
};
/** A step: a card on the rail, its number, an icon, a title and up to two lines (code, then plain words). */
interface Step { ic: string; title: string; code?: string; note?: string; green?: boolean; h?: number; extra?: (c: Pal, y: number) => string }
function steps(c: Pal, top: number, list: Step[], gap = 16): { out: string; ys: number[]; mids: number[]; end: number } {
  let y = top;
  const ys: number[] = [], mids: number[] = [];
  let out = "";
  list.forEach((s, i) => {
    const h = s.h ?? 92, g = !!s.green;
    ys.push(y); mids.push(y + Math.min(h, 92) / 2);
    out += card(c, y, h, g) + icon(s.ic, CX + 18, y + 22, 48, g ? "green" : "blue") + title(c, TX, y + 40, s.title);
    if (s.code) out += mono(c, TX, y + 66, s.code, g ? c.ok : c.accent, 13.5, 600);
    if (s.note) out += text(c, TX, y + (s.code ? 86 : 66), s.note, c.sub, 13);
    if (s.extra) out += s.extra(c, y);
    out += num(c, y + Math.min(h, 92) / 2, String(i + 1), g);
    y += h + gap;
  });
  return { out, ys, mids, end: y - gap };
}
const rail = (c: Pal, y0: number, y1: number) =>
  `<path d="M${X} ${y0} V${y1}" stroke="url(#rl)" stroke-width="2.4" opacity=".35"/>` +
  `<path class="rail" d="M${X} ${y0} V${y1}" stroke="url(#rl)" stroke-width="2.4"/>` +
  `<circle class="pkt" r="5.5" fill="${c.ok}" style="offset-path:path('M${X} ${y0} V${y1}')"/>`;
const footer = (c: Pal, y: number, ic: string, head: string, line: string, tone: "blue" | "green" = "blue") =>
  `<rect x="${CX}" y="${y}" width="${W}" height="58" rx="16" fill="${c.card}" stroke="${c.line}"/>` + icon(ic, CX + 14, y + 11, 36, tone) +
  `<text x="${CX + 64}" y="${y + 25}" font-family="${FONT}" font-size="15" font-weight="800" fill="${c.title}">${esc(head)}</text>` +
  mono(c, CX + 64, y + 45, line, c.sub, 12.5, 500);
/** A horizontal bar: its track, the share filled and, if given, a floor tick with its label. */
function bar(c: Pal, x: number, y: number, w: number, share: number, floor?: number): string {
  const fill = (w * share).toFixed(1);
  let s = `<rect x="${x}" y="${y}" width="${w}" height="12" rx="6" fill="${c.chip}" stroke="${c.chipLine}"/>` +
    `<rect x="${x}" y="${y}" width="${fill}" height="12" rx="6" fill="${c.ok}"/>`;
  if (floor !== undefined) {
    const fx = (x + w * floor / 100).toFixed(1);
    s += `<path class="in" d="M${fx} ${y - 6} V${y + 18}" stroke="${c.title}" stroke-width="1.6"/>`;
  }
  return s;
}

// ---- docs/evidence/coverage.md -------------------------------------------------------------------------------------
export function coverageSvg(theme: Theme): string {
  const c = C[theme], k = F.coverage;
  const st = pct(k.statements), br = pct(k.branches);
  const meter = (c: Pal, y: number, label: string, v: { covered: number; total: number }, floor: number) => {
    const x = CX + 22, w = W - 44;
    return text(c, x, y, label, c.title, 14, 700) + text(c, x + w, y, `${pct(v)}%`, c.ok, 15, 800, "end") +
      bar(c, x, y + 10, w, v.covered / v.total, floor) +
      mono(c, x, y + 40, `${n(v.covered)} of ${n(v.total)}`, c.sub, 12.5) +
      text(c, x + w, y + 40, `floor ${floor}%`, c.faint, 12.5, 600, "end");
  };
  const list: Step[] = [
    { ic: "bolt", title: "Run the suite with V8 coverage", code: "npm run test:coverage" },
    { ic: "flow", title: "Measure the product", code: "src/ · cloud/src/ · worker/src/", note: "minus src/cli/, *.gen.ts and *.d.ts", h: 104 },
    { ic: "shield", title: `The product: ${n(k.files)} files`, green: true, h: 220, note: `run ${k.run} · coverage.json`,
      extra: (c, y) => meter(c, y + 104, "Statements", k.statements, k.floor.statements) + meter(c, y + 168, "Branches", k.branches, k.floor.branches) },
    { ic: "lock", title: "Below the floor, the run fails", code: `thresholds: { statements: ${k.floor.statements}, branches: ${k.floor.branches} }`, note: `and ${k.areas} areas at ${k.areaFloor}% of lines each`, h: 104 },
  ];
  const top = 104, s = steps(c, top, list);
  const fy = s.end + 22;
  const body = `
${eyebrow(c, "VITEST · V8 COVERAGE", "What the tests run, measured")}
<ellipse class="halo" cx="330" cy="${(s.mids[0]! + s.mids[3]!) / 2}" rx="320" ry="300" fill="url(#h)"/>
${rail(c, s.mids[0]!, s.mids[3]!)}
${s.out}
${footer(c, fy, "doc", "A line that ran is not a result checked.", "the money areas' invariants: docs/assurance.md")}`;
  return frame(c, 640, fy + 84, `Test coverage, measured: 1, the suite runs with V8 coverage (npm run test:coverage); 2, over the product, src, cloud/src and worker/src, minus the CLI entry points, generated files and type declarations; 3, the product, ${n(k.files)} files on run ${k.run}: statements ${st}% (${n(k.statements.covered)} of ${n(k.statements.total)}), branches ${br}% (${n(k.branches.covered)} of ${n(k.branches.total)}); 4, the run fails below ${k.floor.statements}% of statements or ${k.floor.branches}% of branches, and ${k.areas} areas are held at ${k.areaFloor}% of lines each. A line that ran is not a result checked.`, body);
}

// ---- docs/evidence/formal-model.md ---------------------------------------------------------------------------------
export function formalSvg(theme: Theme): string {
  const c = C[theme], k = F.formal, b = k.bound, a = k.approval;
  const held = [...k.invariants.map((p) => [p, "invariant"]), [k.properties[0], "action"], [k.properties[1], "liveness"]] as const;
  const list: Step[] = [
    { ic: "doc", title: "The spec and its bound", code: "formal/PurserPayment.tla", h: 124,
      extra: (c, y) => text(c, TX, y + 88, `${b.proposals} proposals · ${b.crashes} crashes · ${b.edits} edit · ${b.losses} losses · ${b.runs} runs`, c.sub, 13) +
        text(c, TX, y + 108, "webhooks unbounded: any order, duplicated, forged", c.sub, 13) },
    { ic: "flow", title: "TLC walks every state", h: 112,
      extra: (c, y) => mono(c, TX, y + 70, `${k.states} distinct states`, c.ok, 18, 800) + text(c, TX, y + 94, `depth ${k.depth} · 0 left on the queue · no error`, c.sub, 13) },
    { ic: "shield", title: "What must hold", green: true, h: 70 + held.length * 23,
      extra: (c, y) => held.map(([p, kind], i) => {
        const yy = y + 72 + i * 23;
        return `<circle cx="${TX + 5}" cy="${yy - 4}" r="4" fill="${c.ok}"/>` + mono(c, TX + 16, yy, p, c.title, 12.5, 600) + text(c, CX + W - 18, yy, kind, c.faint, 12, 600, "end");
      }).join("") },
    { ic: "bolt", title: "Planted bugs must be caught", h: 70 + k.bugs.length * 23,
      extra: (c, y) => k.bugs.map(([bug, prop], i) => {
        const yy = y + 72 + i * 23;
        return mono(c, TX, yy, bug, c.bad, 12.5, 600) + mono(c, TX + 136, yy, `→ ${prop}`, c.sub, 12.5, 500) + text(c, CX + W - 18, yy, "caught", c.ok, 12, 700, "end");
      }).join("") },
    { ic: "face", title: "The approval model (4 Dec)", code: "formal/PurserApproval.tla", green: true, h: 158,
      extra: (c, y) => text(c, TX, y + 88, `hybrid passkeys · notary quorum · key log · payee cooling-off`, c.sub, 13) +
        mono(c, TX, y + 110, `${a.properties} properties hold · ${a.states} states`, c.ok, 12.5, 700) +
        mono(c, TX, y + 130, `${a.mutations} of ${a.mutations} controls removed: caught`, c.title, 12.5, 600) +
        mono(c, TX, y + 150, `${a.vectors} vectors · ${a.replayed} replayed on the real guard`, c.sub, 12.5, 500) },
  ];
  const s = steps(c, 104, list);
  const fy = s.end + 22;
  const body = `
${eyebrow(c, `TLA+ · TLC ${k.tlc} · ${k.release}`, "Every interleaving, within the bound")}
<ellipse class="halo" cx="330" cy="${(s.mids[0]! + s.mids[4]!) / 2}" rx="320" ry="360" fill="url(#h)"/>
${rail(c, s.mids[0]!, s.mids[4]!)}
${s.out}
${footer(c, fy, "lock", "An abstraction of the code, not the code.", "npm run formal · CI job formal")}`;
  return frame(c, 640, fy + 84, `The formal models: 1, the spec formal/PurserPayment.tla with its bound, ${b.proposals} proposals, ${b.crashes} crashes, ${b.edits} edit, ${b.losses} losses, ${b.runs} runs, webhooks unbounded; 2, TLC ${k.tlc} walks every state: ${k.states} distinct states, depth ${k.depth}, no error; 3, what must hold: ${[...k.invariants, ...k.properties].join(", ")}; 4, planted bugs must be caught: ${k.bugs.map(([x, p]) => `${x} breaks ${p}`).join(", ")}; 5, the approval model formal/PurserApproval.tla with hybrid passkeys, the notary quorum, the key log and the payee cooling-off: ${a.properties} properties hold over ${a.states} states, ${a.mutations} of ${a.mutations} controls removed are caught, ${a.vectors} vectors, ${a.replayed} replayed against the real guard. An abstraction of the code, not the code.`, body);
}

// ---- docs/evidence/mutation-testing.md -----------------------------------------------------------------------------
export function mutationSvg(theme: Theme): string {
  const c = C[theme], k = F.mutation;
  const total = k.byRun + k.byHand + k.equivalent + k.unreachable;
  const parts = [
    { v: k.byRun, label: "killed by the run", col: c.ok },
    { v: k.byHand, label: "by a named test", col: c.accent },
    { v: k.equivalent, label: "equivalent", col: c.faint },
    { v: k.unreachable, label: "unreachable", col: c.sub },
  ];
  const stacked = (c: Pal, y: number) => {
    const x = CX + 22, w = W - 44;
    let at = x, out = `<rect x="${x}" y="${y}" width="${w}" height="14" rx="7" fill="${c.chip}"/>`;
    for (const p of parts) { const pw = (w * p.v) / total; out += `<rect x="${at.toFixed(1)}" y="${y}" width="${Math.max(pw, 2).toFixed(1)}" height="14" fill="${p.col}"/>`; at += pw; }
    out += parts.map((p, i) => {
      const lx = x + (i % 2) * (w / 2), ly = y + 40 + Math.floor(i / 2) * 22;
      return `<rect x="${lx}" y="${ly - 10}" width="10" height="10" rx="2" fill="${p.col}"/>` + mono(c, lx + 18, ly, n(p.v), c.title, 12.5, 700) + text(c, lx + 18 + n(p.v).length * 8 + 8, ly, p.label, c.sub, 12.5);
    }).join("");
    return out;
  };
  const list: Step[] = [
    { ic: "bolt", title: "Plant one small bug", code: `<  →  <=  ·  check  →  true  ·  "x"  →  ""` },
    { ic: "flow", title: "Run the group's tests", code: "npm run mutation -- --group hashfirst", note: `${k.groups} groups of the code that moves money`, h: 104 },
    { ic: "doc", title: `${n(total)} mutants, each classified`, h: 166, extra: (c, y) => stacked(c, y + 86) },
    { ic: "shield", title: "Every behaviour change caught", green: true, h: 104, code: `${n(k.caught)} of ${n(k.killable)}`,
      note: `Stryker's score ${k.scoreBefore.toFixed(1)}% → ${k.scoreAfter.toFixed(1)}% · ${k.defectsFixed} real defect, fixed (#${k.defectPr})` },
  ];
  const s = steps(c, 104, list);
  const fy = s.end + 22;
  const body = `
${eyebrow(c, `STRYKER · ${k.groups} GROUPS · OFFLINE`, "Plant a bug, see a test fail")}
<ellipse class="halo" cx="330" cy="${(s.mids[0]! + s.mids[3]!) / 2}" rx="320" ry="300" fill="url(#h)"/>
${rail(c, s.mids[0]!, s.mids[3]!)}
${s.out}
${footer(c, fy, "log", "No test can catch the other 132; each has its reason.", "scripts/mutation-survivors.json")}`;
  return frame(c, 640, fy + 84, `Mutation testing: 1, plant one small bug (< made <=, a check forced to pass, a string emptied); 2, run the group's tests, ${k.groups} groups of the code that moves money; 3, ${n(total)} mutants, each classified: ${n(k.byRun)} killed by the run, ${k.byHand} by a named test, ${k.equivalent} equivalent, ${k.unreachable} unreachable; 4, every behaviour change caught, ${n(k.caught)} of ${n(k.killable)}; Stryker's score ${k.scoreBefore}% to ${k.scoreAfter.toFixed(1)}%; ${k.defectsFixed} real defect found and fixed in #${k.defectPr}.`, body);
}

// ---- docs/redteam/learning-loop.md ---------------------------------------------------------------------------------
export function loopSvg(theme: Theme): string {
  const c = C[theme], k = F.loop;
  const segs = [
    { v: k.bySurface.agent, label: "agents", col: c.accent },
    { v: k.bySurface.try, label: "Try", col: c.ok },
    { v: k.bySurface.tap, label: "TAP", col: c.faint },
    { v: k.bySurface.passkey, label: "keys", col: c.accent },
    { v: k.bySurface.other, label: "other", col: c.ok },
  ];
  const corpus = (c: Pal, y: number) => {
    const x = CX + 22, w = W - 44;
    let at = x, out = "";
    for (const p of segs) {
      const pw = (w * p.v) / k.cases;
      out += `<rect x="${(at + 1).toFixed(1)}" y="${y}" width="${(pw - 2).toFixed(1)}" height="26" rx="6" fill="${p.col}" fill-opacity=".9"/>` +
        text(c, at + pw / 2, y + 18, `${p.label} ${p.v}`, theme === "dark" ? "#0b1020" : "#ffffff", 12.5, 800, "middle");
      at += pw;
    }
    return out;
  };
  const list: Step[] = [
    { ic: "ai", title: "Generate: Claude Opus attacks", code: "npm run redteam-night", note: `${k.surfaces} surfaces · stops at $${k.capUsd} · weekly ${k.weekly}, $${k.weeklyUsd}`, h: 104 },
    { ic: "doc", title: "Promote: one case per input", code: "corpus/<surface>/<sha256>.json", note: "written once, never overwritten", h: 104 },
    { ic: "shield", title: "Replay: no model, no network", code: "npm run redteam:replay", note: "every case must come back stopped, in CI too", green: true, h: 104 },
    { ic: "log", title: `The corpus now: ${k.cases} cases`, h: 154,
      extra: (c, y) => corpus(c, y + 86) + text(c, CX + 22, y + 136, `${k.gotThrough} got through once; each is a case, and each is stopped now`, c.sub, 13) },
  ];
  const s = steps(c, 104, list);
  // The loop: from the replay back to the next night's run, on the cards' right edge.
  const rx = CX + W + 14, y1 = s.mids[0]!, y3 = s.mids[2]!;
  const back = `<path d="M${CX + W} ${y3} H${rx - 6} Q${rx} ${y3} ${rx} ${y3 - 6} V${y1 + 6} Q${rx} ${y1} ${rx - 6} ${y1} H${CX + W}" fill="none" stroke="${c.accent}" stroke-width="1.6" opacity=".35"/>` +
    `<path class="in" d="M${CX + W} ${y3} H${rx - 6} Q${rx} ${y3} ${rx} ${y3 - 6} V${y1 + 6} Q${rx} ${y1} ${rx - 6} ${y1} H${CX + W}" fill="none" stroke="${c.accent}" stroke-width="1.6"/>`;
  const fy = s.end + 22;
  const body = `
${eyebrow(c, "LAYER 1 · CLAUDE ATTACKS, CODE JUDGES", "Every attack becomes a test")}
<ellipse class="halo" cx="330" cy="${(s.mids[0]! + s.mids[3]!) / 2}" rx="320" ry="300" fill="url(#h)"/>
${rail(c, s.mids[0]!, s.mids[3]!)}
${back}
${s.out}
${footer(c, fy, "lock", "A case that gets through again fails CI.", "a case is never edited or removed to pass", "green")}`;
  return frame(c, 640, fy + 84, `The red team's learning loop: 1, generate: Claude Opus attacks ${k.surfaces} surfaces (npm run redteam-night), stopping at $${k.capUsd}, weekly on ${k.weekly} with $${k.weeklyUsd}; 2, promote: one case per input, written once to the corpus; 3, replay: no model, no network, every case must come back stopped, in CI too; 4, the corpus now: ${k.cases} cases, the agents ${k.bySurface.agent}, Try ${k.bySurface.try}, TAP ${k.bySurface.tap}, passkeys ${k.bySurface.passkey}, the relay, bills and A2A ${k.bySurface.other}; ${k.gotThrough} got through once and each is stopped now. A case that gets through again fails CI.`, body);
}

// ---- the pages -----------------------------------------------------------------------------------------------------
export const SVGS = { "evidence-coverage": coverageSvg, "evidence-formal-model": formalSvg, "evidence-mutation-testing": mutationSvg, "redteam-learning-loop": loopSvg } as const;
export type Slug = keyof typeof SVGS;

export function pageSvgs(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [slug, draw] of Object.entries(SVGS)) for (const t of ["dark", "light"] as const) out[pageFile(slug, t)] = draw(t);
  return out;
}

const k = F.coverage, fm = F.formal, mu = F.mutation, lp = F.loop;
/** Each page: its picture, the line the picture follows (the header's last), its alt text, and its header. */
export const PAGES: readonly { page: string; slug: Slug; after: string; alt: string; header: string }[] = [
  {
    page: "docs/evidence/coverage.md", slug: "evidence-coverage", after: "</div>",
    alt: `Test coverage, measured: the suite runs with V8 coverage over src, cloud/src and worker/src; the product, ${n(k.files)} files: ${pct(k.statements)}% of statements and ${pct(k.branches)}% of branches; the run fails below ${k.floor.statements}% and ${k.floor.branches}% (animated)`,
    header: pageHeader("docs/evidence/coverage.md", "Test coverage: statements and branches, the whole product",
      "How much of the product the tests run, statement by statement and branch by branch, from which run, and the floor CI holds.",
      [
        CI_BADGE,
        badge("statements", `${pct(k.statements)}% (${n(k.statements.covered)} of ${n(k.statements.total)})`, "15803d", `Statements: ${pct(k.statements)}%, ${n(k.statements.covered)} of ${n(k.statements.total)}, from coverage.json`, "coverage.json"),
        badge("branches", `${pct(k.branches)}% (${n(k.branches.covered)} of ${n(k.branches.total)})`, "15803d", `Branches: ${pct(k.branches)}%, ${n(k.branches.covered)} of ${n(k.branches.total)}, from coverage.json`, "coverage.json"),
        badge("coverage run", `${k.run} · ${n(k.files)} files`, "2563eb", `Coverage run on ${k.run}, ${n(k.files)} files`, "#which-run-these-figures-are-from"),
        badge("floor", `${k.floor.statements}% statements · ${k.floor.branches}% branches`, "2563eb", `Floor in vitest.config.ts: ${k.floor.statements}% of statements, ${k.floor.branches}% of branches`, "../../vitest.config.ts"),
        badge("areas", `${k.areas} held at ${k.areaFloor}% of lines`, "2563eb", `${k.areas} areas held at ${k.areaFloor}% of lines by test/coverage-areas.ts`, "../../test/coverage-areas.ts"),
      ],
      [["Which run", "#which-run-these-figures-are-from"], ["How it was measured", "#how-it-was-measured"], ["The figures", "#the-figures"], ["By area", "#by-area"], ["Largest gaps", "#the-largest-gaps-left-in-the-measured-scope"], ["Limits", "#limits-of-these-figures"]]),
  },
  {
    page: "docs/evidence/formal-model.md", slug: "evidence-formal-model", after: "</div>",
    alt: `The formal models: the spec formal/PurserPayment.tla and its bound; TLC walks every state, ${fm.states} distinct states, no error; four invariants and three properties must hold; four planted bugs must be caught; and the approval model formal/PurserApproval.tla: ${fm.approval.properties} properties hold, ${fm.approval.mutations} of ${fm.approval.mutations} controls removed are caught, ${fm.approval.replayed} vectors replayed against the real guard (animated)`,
    header: pageHeader("docs/evidence/formal-model.md", "Formal models of the payment and approval state machines (TLA+, TLC)",
      "TLA+ models of paying an invoice over Airwallex and of approving and executing it under hybrid passkeys, notaries and key transparency, checked by TLC in every interleaving within stated bounds, and what they leave out.",
      [
        CI_BADGE,
        badge("TLA+ model", `${fm.states} states, 0 errors`, "15803d", `TLA+ model: ${fm.states} distinct states, 0 errors`, "#result"),
        badge("checked", `${fm.invariants.length} invariants · ${fm.properties.length} properties`, "15803d", `${fm.invariants.length} invariants and ${fm.properties.length} temporal properties hold`, "#the-properties"),
        badge("planted bugs", `${fm.bugs.length} of ${fm.bugs.length} caught`, "15803d", `Planted bugs: ${fm.bugs.length} of ${fm.bugs.length} caught`, "#planted-bugs-the-model-can-fail"),
        badge("approval model", `${fm.approval.mutations} of ${fm.approval.mutations} controls removed caught`, "15803d", `Approval model: ${fm.approval.properties} properties hold; ${fm.approval.mutations} of ${fm.approval.mutations} controls removed are caught`, "#the-approval-model-4-december-2026"),
        badge("TLC", `${fm.tlc} · tlaplus ${fm.release}, SHA-256 pinned`, "2563eb", `TLC ${fm.tlc} from tlaplus ${fm.release}, its SHA-256 pinned in scripts/formal.sh`, "../../scripts/formal.sh"),
      ],
      [["Result", "#result"], ["Properties", "#the-properties"], ["Actions and code", "#each-action-and-the-code-it-models"], ["What it leaves out", "#what-the-model-leaves-out-and-its-assumptions"], ["Planted bugs", "#planted-bugs-the-model-can-fail"], ["Approval model", "#the-approval-model-4-december-2026"], ["Run it", "#run-it"]]),
  },
  {
    page: "docs/evidence/mutation-testing.md", slug: "evidence-mutation-testing", after: "</div>",
    alt: `Mutation testing: plant one small bug, run the group's tests, ${n(mu.byRun + mu.byHand + mu.equivalent + mu.unreachable)} mutants each classified; every behaviour change caught, ${n(mu.caught)} of ${n(mu.killable)} (animated)`,
    header: pageHeader("docs/evidence/mutation-testing.md", "Mutation testing",
      "Whether the tests catch small bugs planted in the code that moves money, group by group, with every mutant left explained.",
      [
        badge("mutation tests", `${n(mu.caught)} of ${n(mu.killable)} caught`, "15803d", `Mutation tests: ${n(mu.caught)} of ${n(mu.killable)} caught`, "#results-29-and-30-november"),
        badge("Stryker score", `${mu.scoreBefore.toFixed(1)}% → ${mu.scoreAfter.toFixed(1)}%`, "15803d", `Stryker's score over all groups: ${mu.scoreBefore.toFixed(1)}% before, ${mu.scoreAfter.toFixed(1)}% after`, "#results-29-and-30-november"),
        badge("groups", `${mu.groups}, before and after`, "2563eb", `${mu.groups} groups, each measured before and after, in mutation-testing.json`, "mutation-testing.json"),
        badge("left, each with its reason", `${mu.equivalent} equivalent · ${mu.unreachable} unreachable`, "2563eb", `Left: ${mu.equivalent} equivalent and ${mu.unreachable} unreachable, each with its reason`, "../../scripts/mutation-survivors.json"),
        badge("real defects found", `${mu.defectsFixed}, fixed in #${mu.defectPr}`, "d97706", `Real defects found: ${mu.defectsFixed}, fixed in #${mu.defectPr}`, "#results-29-and-30-november"),
      ],
      [["Settings", "#settings"], ["Results, 29–30 Nov", "#results-29-and-30-november"], ["Results, 20 Nov", "#results-20-november"], ["Earlier runs", "#earlier-runs-19-november-narrow-test-lists-before-their-new-tests"], ["Reproduce", "#reproduce"]]),
  },
  {
    page: "docs/redteam/learning-loop.md", slug: "redteam-learning-loop", after: "</div>",
    alt: `The red team's learning loop: Claude Opus generates attacks, each input is promoted to a case once, every case is replayed with no model and no network; the corpus now holds ${lp.cases} cases, each stopped (animated)`,
    header: pageHeader("docs/redteam/learning-loop.md", "The red team's learning loop (layer 1)",
      "How every attack Claude invents in a night red-team run becomes a permanent test, replayed on every change with no model and no network.",
      [
        CI_BADGE,
        badge("corpus", `${lp.cases} cases, each must stop`, "15803d", `Corpus: ${lp.cases} cases, each replayed and stopped`, "corpus"),
        badge("surfaces", `agents ${lp.bySurface.agent} · Try ${lp.bySurface.try} · TAP ${lp.bySurface.tap} · passkey ${lp.bySurface.passkey} · other ${lp.bySurface.other}`, "2563eb", `Cases by surface: the agents ${lp.bySurface.agent}, Try ${lp.bySurface.try}, TAP ${lp.bySurface.tap}, passkeys ${lp.bySurface.passkey}, the relay, bills and A2A ${lp.bySurface.other}`, "corpus"),
        badge("replay", "no model · no network", "2563eb", "Replay: no model, no network", "../../test/redteam-corpus.test.ts"),
        badge("spend cap", `$${lp.capUsd} · weekly $${lp.weeklyUsd}`, "d97706", `Spend cap: $${lp.capUsd} a run, $${lp.weeklyUsd} for the weekly run`, "#cost-cap"),
      ],
      [["What it does", "#what-it-does"], ["Why the model never decides", "#why-the-model-never-decides-a-payment"], ["Cost cap", "#cost-cap"], ["Finding to fix", "#how-a-finding-becomes-a-fix"], ["Older reports", "#what-older-reports-could-give"], ["Run it", "#run-it-here"]]),
  },
];

/** The picture a page shows, its paths relative to the page's folder. */
export const pictureOf = (p: (typeof PAGES)[number]) => pagePicture(p.slug, posix.dirname(p.page), p.alt);
/** The top of a page: its header, a blank line, its picture. */
export const topOf = (p: (typeof PAGES)[number]) => `${p.header}\n\n${pictureOf(p)}`;

/** A page with its top put in: over an earlier header and picture, or over the plain H1 it opened with. */
export function withTop(text: string, top: string): string {
  const lines = text.split("\n");
  if (lines[0] === '<div align="center">') {
    const end = lines.indexOf("</div>");
    const pic = lines.findIndex((l, i) => i > end && l.startsWith("<picture>"));
    if (end < 0 || pic < 0) throw new Error("a header without its picture");
    return [top, ...lines.slice(pic + 1)].join("\n");
  }
  if (!lines[0]?.startsWith("# ")) throw new Error("a page that opens with neither a header nor a title");
  return [top, ...lines.slice(1)].join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const [f, s] of Object.entries(pageSvgs())) writeFileSync(f, s);
  for (const p of PAGES) writeFileSync(p.page, withTop(readFileSync(p.page, "utf8"), topOf(p)));
}
