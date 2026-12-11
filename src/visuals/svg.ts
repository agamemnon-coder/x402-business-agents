// Purser's visual system as code (12 Nov): inline SVG drawn from the site's design tokens, light and dark, no images.
// The diagrams carry no partner logos or brand marks: rails are named in text (the logos are a separate "Built with"
// row, src/visuals/logos.ts). Each partner keeps one colour (Airwallex, Alta, Airi, Claude); Purser is the accent.
// Three visuals:
//
// - architecture: agents → Purser's checks → the CFO's Face ID → the rail's own controls → ledger and books → archive,
//   the three layers that do not trust each other marked as such;
// - lifecycle: one payment's life, invoice → read → checked → terms → Face ID → rail's own control → paid → booked,
//   animated in CSS. The first frame is the whole picture (every step drawn), so a viewer that shows no animation, or
//   prefers reduced motion, sees it complete; the animation only moves a highlight along it;
// - rails: the rail itself holding a payment, one card per rail, from the run records (src/visuals/facts.ts).
//
// Each comes in two layouts: "wide" (README, desktop) and "tall" (phones). Standalone files carry their own palette
// (src/cli/visuals.ts writes a light and a dark file of each); on the site the SVG takes the page's tokens and its
// class rules go into the page's one stylesheet (VISUAL_CSS), so the pages keep their hash-based CSP.

import { esc } from "../redesign/ui.js";
import { paletteCss, type Theme } from "./tokens.js";
import type { RailRefusal } from "./facts.js";

export type Layout = "wide" | "tall";
export const FONT = "Inter, system-ui, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";
export const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

/** Wraps text into lines of at most `max` characters, at spaces. */
export function wrap(text: string, max: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > max) { out.push(line); line = word; } else line = line ? `${line} ${word}` : word;
  }
  if (line) out.push(line);
  return out;
}

/** A text block: one <text> with a <tspan> per line. */
function text(x: number, y: number, lines: string[], cls: string, lh: number, anchor: "start" | "middle" = "start"): string {
  const a = anchor === "middle" ? ' text-anchor="middle"' : "";
  return `<text class="${cls}" x="${x}" y="${y}"${a}>${lines.map((l, i) => `<tspan x="${x}" dy="${i ? lh : 0}">${esc(l)}</tspan>`).join("")}</text>`;
}
const rect = (x: number, y: number, w: number, h: number, cls: string, r = 14) => `<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/>`;
const arrow = (x1: number, y1: number, x2: number, y2: number, cls = "pv-flow") => `<path class="${cls}" d="M${x1} ${y1} L${x2} ${y2}" marker-end="url(#pv-arrow)"/>`;
const defs = `<defs><marker id="pv-arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="pv-tip" d="M0 0 L10 5 L0 10 z"/></marker></defs>`;

/**
 * The class rules every visual uses, against the site's token names. On the site they join the page's stylesheet;
 * a standalone file carries them with its palette. Motion only where the viewer allows it.
 */
/** One payment's life: seconds per step, the loop (the steps plus a pause), and the length of its line in each layout. */
export const LIFE_STEP_S = 1.75;
const LIFE_N = 8;
const LIFE_CYCLE = +(LIFE_N * LIFE_STEP_S / 0.88).toFixed(2);
const LIFE_WIDE = { w: 1200, x0: 84, gap: (1200 - 168) / (LIFE_N - 1) };
const LIFE_TALL = { w: 400, y0: 40, row: 66 };
const LIFE_LEN = { wide: Math.round(LIFE_WIDE.gap * (LIFE_N - 1)), tall: LIFE_TALL.row * (LIFE_N - 1) };

export const VISUAL_CSS = `.pv { display: block; width: 100%; height: auto; font-family: ${FONT}; }
.pv .pv-bg { fill: var(--bg); }
.pv .pv-box { fill: var(--surface); stroke: var(--border); stroke-width: 1.5; }
.pv .pv-sunk { fill: var(--sunken); stroke: none; }
.pv .pv-layer { fill: none; stroke: var(--accent); stroke-width: 1.5; stroke-dasharray: 6 5; }
.pv .pv-trust { fill: var(--accent-soft); stroke: none; }
.pv .pv-awx { fill: var(--awx-soft); stroke: none; } .pv .pv-metal { fill: var(--metal-soft); stroke: none; } .pv .pv-airi { fill: color-mix(in srgb, var(--a-sourcing) 13%, var(--surface)); stroke: none; }
.pv .pv-claude { fill: var(--claude-soft); stroke: none; } .pv .pv-ok { fill: var(--ok-soft); stroke: none; } .pv .pv-badbg { fill: var(--bad-soft); stroke: none; }
.pv text { fill: var(--text); font-family: ${FONT}; }
.pv .t-eye { font-size: 12.5px; font-weight: 700; letter-spacing: .08em; fill: var(--faint); }
.pv .t-h { font-size: 19px; font-weight: 750; letter-spacing: -.01em; }
.pv .t-h2 { font-size: 16px; font-weight: 700; }
.pv .t-b { font-size: 14.5px; fill: var(--muted); }
.pv .t-s { font-size: 13px; fill: var(--muted); }
.pv .t-f { font-size: 12.5px; fill: var(--faint); }
.pv .t-cap { font-size: 15px; font-weight: 650; fill: var(--accent); }
.pv .t-bad { font-size: 13px; font-weight: 650; fill: var(--bad); }
.pv .t-code { font-family: ${MONO}; font-size: 15px; font-weight: 700; fill: var(--bad); }
.pv .t-awx { fill: var(--awx); } .pv .t-metal { fill: var(--metal); } .pv .t-airi { fill: var(--a-sourcing); } .pv .t-acc { fill: var(--accent); } .pv .t-rail { fill: var(--text); } .pv .t-claude { fill: var(--claude); } .pv .t-ok { fill: var(--ok); }
.pv .t-link { font-size: 13.5px; font-weight: 650; fill: var(--accent); }
.pv a:hover .t-link, .pv a:focus .t-link { text-decoration: underline; }
.pv a:focus-visible .pv-box { stroke: var(--accent); stroke-width: 3; }
.pv .pv-flow, .pv .pv-still { fill: none; stroke: var(--faint); stroke-width: 2; stroke-dasharray: 5 5; }
.pv .pv-tip { fill: var(--faint); }
.pv .pv-line { fill: none; stroke: var(--border); stroke-width: 3; stroke-linecap: round; }
.pv .pv-prog { fill: none; stroke: var(--accent); stroke-width: 3; stroke-linecap: round; }
.pv .pv-dot { fill: var(--surface); stroke: var(--border); stroke-width: 2; }
.pv .pv-num { font-size: 15px; font-weight: 750; fill: var(--text); }
.pv .pv-ring { fill: none; stroke: var(--accent); stroke-width: 3; opacity: 0; }
.pv .pv-step-hl { fill: var(--accent-soft); opacity: 0; }
.pv-life-wide { --pv-len: ${LIFE_LEN.wide}; } .pv-life-tall { --pv-len: ${LIFE_LEN.tall}; }
@media (prefers-reduced-motion: no-preference) {
  .pv .pv-flow { animation: pv-dash 1.6s linear infinite; }
  .pv .pv-prog { animation: pv-prog ${LIFE_CYCLE}s linear infinite; }
  .pv .pv-ring, .pv .pv-step-hl { animation: pv-step ${LIFE_CYCLE}s linear infinite; }
${Array.from({ length: LIFE_N }, (_, i) => `  .pv .pv-d${i} { animation-delay: ${(i * LIFE_STEP_S).toFixed(2)}s; }`).join("\n")}
}
@keyframes pv-dash { to { stroke-dashoffset: -20; } }
@keyframes pv-prog { 0% { stroke-dashoffset: var(--pv-len); } 88% { stroke-dashoffset: 0; } 100% { stroke-dashoffset: 0; } }
@keyframes pv-step { 0% { opacity: 0; } 1.5% { opacity: 1; } 11% { opacity: 1; } 13% { opacity: 0; } 100% { opacity: 0; } }
`;

/** One visual: the SVG, for a standalone file (its own palette and rules) or for a page (the page's). */
function svg(o: { w: number; h: number; title: string; desc: string; body: string; id: string; standalone?: Theme }): string {
  const style = o.standalone ? `<style>.pv{${paletteCss(o.standalone)}}\n${VISUAL_CSS}</style>` : "";
  const bg = o.standalone ? `<rect class="pv-bg" width="${o.w}" height="${o.h}"/>` : "";
  const ns = o.standalone ? ' xmlns="http://www.w3.org/2000/svg"' : "";
  return `<svg${ns} class="pv pv-${o.id}" viewBox="0 0 ${o.w} ${o.h}" width="${o.w}" height="${o.h}" role="img" aria-labelledby="pv-${o.id}-t pv-${o.id}-d">
<title id="pv-${o.id}-t">${esc(o.title)}</title><desc id="pv-${o.id}-d">${esc(o.desc)}</desc>
${style}${o.body.includes("url(#pv-arrow)") ? defs : ""}${bg}
${o.body}
</svg>
`;
}

// ---------------------------------------------------------------------------------------------------------------------
// 1. The architecture: who can stop a payment, in order, and the three layers that do not trust each other.
//
// Wording held to the records (review, 12 Nov): the CFO signs above the limits and every change to them, not every
// payment; each layer can stop a payment on its own; the rails' limits are set by Purser's runner with the CFO's
// signature, so they hold against an agent, not against a compromised runner (said in the README draft); books ran in
// sandbox runs (T:0, Moneybird) and the archive is Purser Cloud's, a public test preview.

export const ARCH_TITLE = "Purser: who can stop a payment";
export const ARCH_DESC = "AI agents propose payments. Three layers that do not trust each other can each stop one on its own: Purser's checks in code; the CFO's Face ID, a passkey over the exact terms, above the limits and on every change to them; and the rail's own controls (Airwallex, Alta, Visa Intelligent Commerce via Airi). Then the ledger and its hash-chained audit log; the books in sandbox runs; the archive in Purser Cloud, a public test preview.";
export const LAYERS_LINE = "Three layers that do not trust each other: each can stop a payment on its own.";
export const FOOT = "Sandbox and testnet runs, test money.";

const AGENT_NAMES = ["Sourcing", "Support", "Treasury"] as const;
const LAYERS = [
  { n: "LAYER 1 · CODE", h: "Purser's checks", body: ["Limits and budgets per agent", "Allowed payees and merchants", "The invoice adds up", "Hashes the exact terms"], refuses: "Refuses over a limit or an unknown payee" },
  { n: "LAYER 2 · SIGNATURE", h: "CFO's Face ID", body: ["Above a limit, a passkey signs the hash of the exact terms", "Every change to a limit is signed too"], refuses: "Refuses terms changed after signing" },
] as const;
const RAILS = [
  { cls: "awx", name: "Airwallex", line: "Approvals, card limits" },
  { cls: "metal", name: "Alta", line: "Mandate cap on chain" },
  { cls: "airi", name: "Visa via Airi", line: "Cardholder's passkey" },
] as const;
const RAIL_REFUSES = "Refuses over its own limits, even after Purser's yes";
const BOOKS = { h: "Ledger", body: ["Hash-chained audit log", "Books: T:0 and Moneybird, sandbox runs"] } as const;
const ARCHIVE = { h: "Archive", body: ["Purser Cloud (public test preview): invoices, suppliers, payments, every version kept"] } as const;

function archWide(): { w: number; h: number; body: string } {
  const W = 1200, top = 74, bh = 410, mid = top + 170, out: string[] = [];
  // Agents.
  const ax = 16, aw = 172;
  out.push(rect(ax, top, aw, bh, "pv-claude", 18), text(ax + 18, top + 32, ["AGENTS"], "t-eye", 16), text(ax + 18, top + 58, ["AI agents"], "t-h", 22),
    text(ax + 18, top + 86, wrap("Claude reads invoices and proposes payments", 17), "t-b", 20));
  AGENT_NAMES.forEach((a, i) => out.push(rect(ax + 16, top + 170 + i * 46, aw - 32, 36, "pv-box", 18), text(ax + aw / 2, top + 193 + i * 46, [a], "t-h2", 18, "middle")));
  out.push(text(ax + 18, top + bh - 26, wrap("Cannot change its own limits", 16), "t-bad", 18));
  // The three layers in one dashed group, its line above it.
  const gx = 224, cw = 216, gap = 36, cx = (i: number) => gx + 14 + i * (cw + gap), gw = 3 * cw + 2 * gap + 28;
  out.push(rect(gx, top - 14, gw, bh + 28, "pv-layer", 24), text(gx + gw / 2, top - 26, [LAYERS_LINE], "t-cap", 18, "middle"));
  const card = (x: number, eye: string, h: string) => {
    const hl = wrap(h, 15);
    out.push(rect(x, top, cw, bh, "pv-box", 18), text(x + 18, top + 32, [eye], "t-eye", 16), text(x + 18, top + 58, hl, "t-h", 22));
    return top + 58 + (hl.length - 1) * 22 + 34;
  };
  const refuse = (x: number, y: number, t: string) => { const ls = wrap(t, 20); out.push(rect(x + 12, y, cw - 24, ls.length * 18 + 22, "pv-badbg", 12), text(x + 24, y + 25, ls, "t-bad", 18)); };
  LAYERS.forEach((l, i) => {
    const x = cx(i);
    let y = card(x, l.n, l.h);
    for (const b of l.body) { const ls = wrap(b, 21); out.push(text(x + 18, y, ls, "t-b", 20)); y += ls.length * 20 + 10; }
    refuse(x, y + 4, l.refuses);
  });
  { const x = cx(2); let y = card(x, "LAYER 3 · THE RAIL", "The rail's own controls") - 18;
    for (const r of RAILS) { out.push(rect(x + 12, y, cw - 24, 58, `pv-${r.cls}`, 12), text(x + 26, y + 24, [r.name], `t-h2 t-${r.cls}`, 18), text(x + 26, y + 45, [r.line], "t-s", 18)); y += 66; }
    refuse(x, y + 2, RAIL_REFUSES); }
  // The ledger, then the archive.
  const rx = gx + gw + 30, rw = W - 16 - rx;
  out.push(rect(rx, top, rw, 214, "pv-box", 18), text(rx + 18, top + 32, ["RECORD"], "t-eye", 16), text(rx + 18, top + 58, [BOOKS.h], "t-h", 22));
  let y = top + 90;
  for (const b of BOOKS.body) { const ls = wrap(b, 17); out.push(text(rx + 18, y, ls, "t-b", 20)); y += ls.length * 20 + 8; }
  out.push(rect(rx, top + 244, rw, bh - 244, "pv-box", 18), text(rx + 18, top + 276, [ARCHIVE.h], "t-h", 22), text(rx + 18, top + 302, wrap(ARCHIVE.body[0], 19), "t-s", 17));
  out.push(arrow(rx + rw / 2, top + 216, rx + rw / 2, top + 240));
  // The flow: agents → group, card → card, group → ledger.
  out.push(arrow(ax + aw + 4, mid, gx - 4, mid), arrow(cx(0) + cw + 4, mid, cx(1) - 4, mid), arrow(cx(1) + cw + 4, mid, cx(2) - 4, mid), arrow(gx + gw + 4, top + 85, rx - 4, top + 85));
  const H = top + bh + 56;
  out.push(text(W / 2, H - 18, [FOOT], "t-f", 16, "middle"));
  return { w: W, h: H, body: out.join("\n") };
}

function archTall(): { w: number; h: number; body: string } {
  const W = 400, x = 16, w = W - 32, out: string[] = [];
  let y = 16;
  const box = (h: number, cls = "pv-box") => { out.push(rect(x, y, w, h, cls, 18)); };
  const down = () => { out.push(arrow(W / 2, y + 2, W / 2, y + 26)); y += 30; };
  // Agents.
  box(170, "pv-claude");
  out.push(text(x + 18, y + 30, ["AGENTS"], "t-eye", 16), text(x + 18, y + 56, ["AI agents"], "t-h", 22), text(x + 18, y + 82, wrap("Claude reads invoices and proposes payments", 34), "t-b", 20));
  AGENT_NAMES.forEach((a, i) => out.push(rect(x + 14 + i * 114, y + 120, 106, 34, "pv-box", 17), text(x + 67 + i * 114, y + 142, [a], "t-s", 18, "middle")));
  y += 170; down();
  // The three layers inside one dashed group.
  const y0 = y;
  const cap = wrap(LAYERS_LINE, 40);
  out.push(text(W / 2, y + 16, cap, "t-cap", 19, "middle"));
  y += cap.length * 19 + 42;
  LAYERS.forEach((l) => {
    const lines = l.body.flatMap((b) => wrap(b, 38));
    const h = 92 + lines.length * 20 + 44;
    box(h);
    out.push(text(x + 18, y + 28, [l.n], "t-eye", 16), text(x + 18, y + 54, [l.h], "t-h", 22), text(x + 18, y + 82, lines, "t-b", 20),
      rect(x + 12, y + h - 46, w - 24, 34, "pv-badbg", 10), text(x + 24, y + h - 24, [l.refuses], "t-bad", 18));
    y += h; down();
  });
  { const ref = wrap(RAIL_REFUSES, 36), h = 92 + 3 * 52 + ref.length * 18 + 22; box(h);
    out.push(text(x + 18, y + 28, ["LAYER 3 · THE RAIL"], "t-eye", 16), text(x + 18, y + 54, ["The rail's own controls"], "t-h", 22));
    RAILS.forEach((r, i) => { const ry = y + 70 + i * 52; out.push(rect(x + 12, ry, w - 24, 44, `pv-${r.cls}`, 10), text(x + 26, ry + 27, [r.name], `t-h2 t-${r.cls}`, 18), text(x + w - 26, ry + 27, [r.line], "t-s", 18).replace('<text class="t-s"', '<text class="t-s" text-anchor="end"')); });
    const ry = y + 70 + 3 * 52 + 4;
    out.push(rect(x + 12, ry, w - 24, ref.length * 18 + 22, "pv-badbg", 10), text(x + 24, ry + 25, ref, "t-bad", 18));
    y += h; }
  out.push(rect(x - 6, y0 + cap.length * 19 + 30, w + 12, y - y0 - cap.length * 19 - 24, "pv-layer", 22));
  y += 8; down();
  const bl = BOOKS.body.flatMap((b) => wrap(b, 38)), bh = 64 + bl.length * 20 + 10;
  box(bh);
  out.push(text(x + 18, y + 28, ["RECORD"], "t-eye", 16), text(x + 18, y + 54, [BOOKS.h], "t-h", 22), text(x + 18, y + 80, bl, "t-b", 20));
  y += bh; down();
  const al = wrap(ARCHIVE.body[0], 38), ah = 44 + al.length * 20 + 14;
  box(ah);
  out.push(text(x + 18, y + 32, [ARCHIVE.h], "t-h", 22), text(x + 18, y + 58, al, "t-b", 20));
  y += ah + 16;
  out.push(text(W / 2, y + 8, [FOOT], "t-f", 16, "middle"));
  return { w: W, h: y + 30, body: out.join("\n") };
}

export function architectureSvg(layout: Layout = "wide", standalone?: Theme): string {
  const b = layout === "wide" ? archWide() : archTall();
  return svg({ ...b, id: `arch-${layout}`, title: ARCH_TITLE, desc: ARCH_DESC, standalone });
}

// ---------------------------------------------------------------------------------------------------------------------
// 2. One payment's life, animated. A payment within the limits skips step 5 (the CFO signed those limits); the step is
// drawn as "above a limit".

export const LIFE_TITLE = "One payment's life";
export const LIFE_DESC = "Eight steps: an invoice arrives; Claude reads it; Purser's code checks it; the exact terms are hashed; above a limit, the CFO signs that hash with Face ID; the rail checks with its own controls; the payment is made; it is written to the ledger. Each layer can stop it on its own.";
export const LIFE_FOOT = "Each layer can stop it on its own.";
export const LIFE_STEPS = [
  { h: "Invoice", who: "Supplier", s: "Arrives by e-mail or upload", cls: "" },
  { h: "Read", who: "Claude", s: "Payee, amount, account", cls: "t-claude" },
  { h: "Checked", who: "Purser's code", s: "Limits, payee, totals", cls: "t-acc" },
  { h: "Terms", who: "Purser's code", s: "The exact terms, hashed", cls: "t-acc" },
  { h: "Face ID", who: "The CFO", s: "Above a limit: a passkey signs", cls: "t-ok" },
  { h: "Rail's control", who: "The rail", s: "Its own limits and approvals", cls: "t-rail" },
  { h: "Paid", who: "The rail", s: "When no layer said no", cls: "t-rail" },
  { h: "Booked", who: "Ledger", s: "Ledger and audit log", cls: "t-rail" },
] as const;

function lifeWide(standalone: boolean): { w: number; h: number; body: string } {
  const { w: W, x0, gap } = LIFE_WIDE, H = 250, cy = 104, len = LIFE_LEN.wide, x1 = x0 + len, out: string[] = [];
  out.push(`<path class="pv-line" d="M${x0} ${cy} H${x1}"/>`, `<path class="pv-prog" d="M${x0} ${cy} H${x1}" stroke-dasharray="${len}" stroke-dashoffset="0"/>`);
  LIFE_STEPS.forEach((s, i) => {
    const x = Math.round(x0 + gap * i), d = `pv-d${i}`;
    out.push(`<rect class="pv-step-hl ${d}" x="${x - 68}" y="${cy - 74}" width="136" height="196" rx="16"/>`,
      text(x, cy - 44, [s.who.toUpperCase()], `t-eye ${s.cls}`, 16, "middle"),
      `<circle class="pv-dot" cx="${x}" cy="${cy}" r="20"/>`, `<circle class="pv-ring ${d}" cx="${x}" cy="${cy}" r="27"/>`,
      text(x, cy + 5, [String(i + 1)], "pv-num", 16, "middle"),
      text(x, cy + 50, [s.h], "t-h2", 18, "middle"), text(x, cy + 72, wrap(s.s, 16), "t-s", 17, "middle"));
  });
  out.push(text(W / 2, H - 14, [standalone ? `${LIFE_FOOT} ${FOOT}` : LIFE_FOOT], "t-f", 16, "middle"));
  return { w: W, h: H, body: out.join("\n") };
}

function lifeTall(standalone: boolean): { w: number; h: number; body: string } {
  const { w: W, y0, row } = LIFE_TALL, cx = 42, len = LIFE_LEN.tall, y1 = y0 + len, out: string[] = [];
  out.push(`<path class="pv-line" d="M${cx} ${y0} V${y1}"/>`, `<path class="pv-prog" d="M${cx} ${y0} V${y1}" stroke-dasharray="${len}" stroke-dashoffset="0"/>`);
  LIFE_STEPS.forEach((s, i) => {
    const y = y0 + row * i, d = `pv-d${i}`;
    out.push(`<rect class="pv-step-hl ${d}" x="12" y="${y - 30}" width="${W - 24}" height="60" rx="14"/>`,
      `<circle class="pv-dot" cx="${cx}" cy="${y}" r="18"/>`, `<circle class="pv-ring ${d}" cx="${cx}" cy="${y}" r="24"/>`,
      text(cx, y + 5, [String(i + 1)], "pv-num", 16, "middle"),
      text(78, y - 4, [s.h], "t-h2", 18), text(78, y + 17, [s.s], "t-s", 17),
      text(W - 22, y - 4, [s.who.toUpperCase()], `t-eye ${s.cls}`, 16).replace('<text class', '<text text-anchor="end" class'));
  });
  const h = y1 + 46;
  out.push(text(W / 2, h - 2, standalone ? [LIFE_FOOT, FOOT] : [LIFE_FOOT], "t-f", 17, "middle"));
  return { w: W, h: h + 32, body: out.join("\n") };
}

export function lifecycleSvg(layout: Layout = "wide", standalone?: Theme): string {
  const b = layout === "wide" ? lifeWide(!!standalone) : lifeTall(!!standalone);
  return svg({ ...b, id: `life-${layout}`, title: LIFE_TITLE, desc: LIFE_DESC, standalone });
}

// ---------------------------------------------------------------------------------------------------------------------
// 3. Held by the rail itself: one card per rail, each linking to its run record. The red monospace line is the rail's
// own answer (a status or code); a card without one names the step that held, in plain type.

export const REFUSALS_TITLE = "Held by the rail itself";
const dayLabel = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));

const cardLines = (r: RailRefusal, chars: number) => ({ what: wrap(r.short, chars), note: r.note ? wrap(r.note, chars + 2) : [] });
const cardHeight = (r: RailRefusal, chars: number) => { const c = cardLines(r, chars); return 150 + c.what.length * 20 + (c.note.length ? c.note.length * 18 + 12 : 0) + 64; };

function refusalCard(r: RailRefusal, x: number, y: number, w: number, h: number, href: (path: string) => string, chars: number): string {
  const { what, note } = cardLines(r, chars);
  const cls = r.rail === "airwallex" ? "awx" : r.rail;
  const body = [
    rect(x, y, w, h, "pv-box", 18), rect(x, y, w, 70, `pv-${cls}`, 18), `<rect class="pv-${cls}" x="${x}" y="${y + 40}" width="${w}" height="30"/>`,
    text(x + 20, y + 30, [r.name], `t-h2 t-${cls}`, 18), text(x + 20, y + 54, [r.control], "t-s", 18),
    ...(r.code ? [rect(x + 20, y + 86, w - 40, 36, "pv-badbg", 10), text(x + 34, y + 110, [r.code], "t-code", 18)]
      : [rect(x + 20, y + 86, w - 40, 36, "pv-sunk", 10), text(x + 34, y + 109, [r.held ?? ""], "t-h2", 18)]),
    text(x + 20, y + 150, what, "t-b", 20),
    ...(note.length ? [text(x + 20, y + 150 + what.length * 20 + 10, note, "t-f", 18)] : []),
    text(x + 20, y + h - 44, [`${dayLabel(r.date)} · ${r.label}`], "t-f", 16),
    text(x + 20, y + h - 20, ["Open the run record ↗"], "t-link", 16),
  ];
  return `<a href="${esc(href(r.record))}" target="_blank" rel="noopener"><title>${esc(`${r.name}: the run record`)}</title>${body.join("")}</a>`;
}

export function refusalsSvg(items: RailRefusal[], href: (path: string) => string, layout: Layout = "wide", standalone?: Theme): string {
  const desc = items.map((r) => `${r.name}: ${r.code ?? r.held}. ${r.what}${r.note ? ` ${r.note}` : ""}`).join(" ");
  if (layout === "wide") {
    const W = 1200, gap = 20, w = (W - 32 - gap * (items.length - 1)) / items.length, chars = Math.floor(w / 8.7);
    const h = Math.max(...items.map((r) => cardHeight(r, chars)));
    const cards = items.map((r, i) => refusalCard(r, 16 + i * (w + gap), 16, w, h, href, chars));
    return svg({ w: W, h: h + 32, id: "rails-wide", title: REFUSALS_TITLE, desc, body: cards.join("\n"), standalone });
  }
  let y = 16;
  const cards = items.map((r) => { const h = cardHeight(r, 42), c = refusalCard(r, 16, y, 368, h, href, 42); y += h + 16; return c; });
  return svg({ w: 400, h: y, id: "rails-tall", title: REFUSALS_TITLE, desc, body: cards.join("\n"), standalone });
}

// ---------------------------------------------------------------------------------------------------------------------
// 4. The social preview (GitHub's repository settings, 1280×640), dark: the sentence and the three layers in one strip.

export const SOCIAL_SIZE = { width: 1200, height: 630 } as const;
export const SOCIAL_SENTENCE = "AI agents spend company money only within limits the CFO signs with Face ID.";
/** The one line on the link preview (21 Nov, Max: "the banner looks dated"; the new direction's line). */
export const SOCIAL_LINE = ["Payment operations", "for AI agents."] as const;
/** Purser's mark (a feather, the favicon's), as 24-unit paths. */
const MARK_PATHS = ["M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z", "M16 8 2 22", "M17.5 15H9M20.2 10.5h-6.7"];

/** The small line under it: what Purser does, as docs/security.md says it ("nothing above the limits is paid"). */
export const SOCIAL_SUB = ["Agents pay suppliers within your rules.", "The CFO signs with Face ID."] as const;
/** The quiet tag, top right: everything Purser runs is test money. */
export const SOCIAL_TEST = "Test money only";
/**
 * "Built on" and the official Airwallex logo (the owner, 14 Nov: the product is built on Airwallex, and the link preview
 * should say so). Since 21 Nov the badge is the site header's: a white pill with "Built on" and the file
 * src/ui/logos/airwallex-306x42.png, unaltered (never recoloured), drawn `height` px high in its own proportions
 * (306 × 42), lower than Purser's 64 px mark. The other partners are on the site's "Works with" line, not on the card.
 */
export const SOCIAL_BUILT_ON = { x: 72, y: 526, label: "Built on", logo: "src/ui/logos/airwallex-306x42.png", w: 306, h: 42, height: 28 } as const;

/** A small deterministic random (the wave's particles are the same on every build, so the file is reproducible). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * The site's purple particle wave (src/ui/wave.ts draws it live on a canvas), as dots: two twisting ribbons of particles
 * rising to the right, brightest where a ribbon turns edge-on, faint behind the words on the left.
 */
function socialWave(W: number): string {
  const r = rng(1121), dots: string[] = [];
  const ribbon = (lines: number, base: (x: number) => number, spread: number, twist: number, phase: number, gain: number) => {
    for (let k = 0; k < lines; k++) {
      const u = k / (lines - 1) - 0.5;
      for (let x = -4 + ((k * 3.7) % 9); x <= W + 4; x += 9) {
        const tw = Math.cos(x * twist + phase);
        const y = base(x) + u * spread * tw;
        const edge = 1 - Math.abs(tw); // edge-on: the lines crowd, the ribbon glows
        const fade = 0.1 + 0.9 * smooth(500, 960, x);
        const a = Math.min(1, gain * fade * (0.28 + 0.72 * edge) * (0.75 + 0.5 * r()));
        if (a < 0.05) continue;
        const rad = (0.7 + 1.3 * edge * r() + 0.35 * fade).toFixed(2);
        const col = edge > 0.82 && r() > 0.55 ? "#eff5ff" : k % 3 === 0 ? "#b4d0fe" : k % 3 === 1 ? "#89b5fc" : "#5996f9";
        dots.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${rad}" fill="${col}" opacity="${a.toFixed(2)}"/>`);
      }
    }
  };
  ribbon(20, (x) => 600 - 0.22 * x + 40 * Math.sin(x * 0.0062 + 0.4), 170, 0.0056, 0.9, 1.25);
  ribbon(11, (x) => 680 - 0.27 * x + 30 * Math.sin(x * 0.008 + 2.1), 90, 0.0074, 2.6, 0.8);
  // A few loose particles above the ribbons, as on the site.
  for (let i = 0; i < 70; i++) {
    const x = 640 + r() * 560, y = 40 + r() * 420, a = 0.12 + 0.45 * r() * smooth(640, 1100, x);
    dots.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(0.6 + r() * 1.1).toFixed(2)}" fill="#d5e5ff" opacity="${a.toFixed(2)}"/>`);
  }
  return `<g class="s-wave">${dots.join("")}</g>`;
}

/**
 * The link preview and the repository's social preview (21 Nov, Max: "the preview banner looks dated"; readable at
 * thumbnail size). 1200×630 in the new design: near-black navy with the site's purple particle wave, the mark and the
 * name, the line large in two lines, one small line, the "Built on Airwallex" badge on a white pill and a quiet
 * "Test money only" tag.
 */
export function socialSvg(_site?: string, logo?: string): string {
  const { width: W, height: H } = SOCIAL_SIZE;
  // The badge: a white pill, "Built on" in words, then the logo file as an <image> (a data: URI of the file's own bytes).
  const builtOn = (href: string) => {
    const b = SOCIAL_BUILT_ON, lw = Math.round((b.height * b.w) / b.h), ph = 58, tx = b.x + 26, lx = tx + 96, pw = lx + lw + 26 - b.x;
    return `<rect class="s-pill" x="${b.x}" y="${b.y}" width="${pw}" height="${ph}" rx="${ph / 2}"/><text class="s-bw" x="${tx}" y="${b.y + ph / 2 + 7}">${esc(b.label)}</text><image href="${href}" x="${lx}" y="${b.y + (ph - b.height) / 2}" width="${lw}" height="${b.height}" preserveAspectRatio="xMidYMid meet"><title>Airwallex</title></image>`;
  };
  const tagW = 196, tagX = W - 72 - tagW;
  const out = [
    `<rect class="s-bg" x="0" y="0" width="${W}" height="${H}"/>`,
    `<rect class="s-glow" x="0" y="0" width="${W}" height="${H}"/>`,
    `<rect class="s-glow2" x="0" y="0" width="${W}" height="${H}"/>`,
    socialWave(W),
    `<rect class="s-veil" x="0" y="0" width="${W}" height="${H}"/>`,
    `<rect class="s-mark" x="72" y="64" width="64" height="64" rx="17"/>`,
    `<g class="s-feather" transform="translate(83 75) scale(1.75)">${MARK_PATHS.map((d) => `<path d="${d}"/>`).join("")}</g>`,
    text(156, 111, ["Purser"], "s-name", 0),
    `<rect class="s-tag" x="${tagX}" y="76" width="${tagW}" height="40" rx="20"/>`,
    `<circle class="s-tagdot" cx="${tagX + 24}" cy="96" r="5"/>`,
    text(tagX + 40, 102, [SOCIAL_TEST], "s-tagt", 0),
    text(72, 282, [SOCIAL_LINE[0]], "s-line", 0),
    text(72, 370, [SOCIAL_LINE[1]], "s-line s-line2", 0),
    text(72, 434, [...SOCIAL_SUB], "s-sub", 42),
    ...(logo ? [builtOn(logo)] : []),
  ];
  const css = `.pv .s-bg { fill: url(#s-bgg); } .pv .s-glow { fill: url(#s-grad); } .pv .s-glow2 { fill: url(#s-grad2); } .pv .s-veil { fill: url(#s-veil); }
.pv .s-mark { fill: #ffffff; }
.pv .s-feather path { fill: none; stroke: #0b0a14; stroke-width: 2.1; stroke-linecap: round; stroke-linejoin: round; }
.pv .s-name { font-size: 40px; font-weight: 760; letter-spacing: -.025em; fill: #ffffff; }
.pv .s-line { font-size: 84px; font-weight: 800; letter-spacing: -.042em; fill: #ffffff; } .pv .s-line2 { fill: #a9caff; }
.pv .s-sub { font-size: 31px; font-weight: 500; letter-spacing: -.012em; fill: #c3c6d8; }
.pv .s-pill { fill: #ffffff; }
.pv .s-bw { font-size: 21px; font-weight: 650; letter-spacing: -.01em; fill: #12171f; }
.pv .s-tag { fill: rgba(255, 255, 255, .05); stroke: rgba(255, 255, 255, .2); stroke-width: 1.5; }
.pv .s-tagdot { fill: #fbbf24; }
.pv .s-tagt { font-size: 18px; font-weight: 600; letter-spacing: -.005em; fill: #b4b8cc; }`;
  const grad = `<defs><linearGradient id="s-bgg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0b0a1a"/><stop offset=".55" stop-color="#08070f"/><stop offset="1" stop-color="#0a1322"/></linearGradient>`
    + `<radialGradient id="s-grad" cx="82%" cy="78%" r="62%"><stop offset="0" stop-color="#4a8fff" stop-opacity=".42"/><stop offset=".55" stop-color="#1b4a97" stop-opacity=".16"/><stop offset="1" stop-color="#08070f" stop-opacity="0"/></radialGradient>`
    + `<radialGradient id="s-grad2" cx="8%" cy="0%" r="55%"><stop offset="0" stop-color="#2d5391" stop-opacity=".35"/><stop offset="1" stop-color="#08070f" stop-opacity="0"/></radialGradient>`
    + `<linearGradient id="s-veil" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#08070f" stop-opacity=".55"/><stop offset=".5" stop-color="#08070f" stop-opacity=".12"/><stop offset=".72" stop-color="#08070f" stop-opacity="0"/></linearGradient></defs>`;
  return svg({ w: W, h: H, id: "social", title: "Purser", desc: `Purser. ${SOCIAL_LINE.join(" ")} ${SOCIAL_SUB.join(" ")}${logo ? " Built on Airwallex." : ""} ${SOCIAL_TEST}.`, body: `${grad}
${out.join("\n")}`, standalone: "dark" }).replace("</style>", `\n${css}</style>`);
}
