// The site kit (13 Dec 2026, the owner: "also upgrade the docs, books, privacy and partners page! on the web it's still
// simple, no visuals, architecture, thick, all of it"). One set of parts for those four pages, in the style of the new
// Home and /try: thin type (300 to 400), Purser's own blues (navy, #6ea0ff, #a8c6ff, #5996f9) and white, glass cards over
// the silk light (src/ui/silk.ts, through the page's flow: src/ui/siteFlow.ts), and drawings in inline SVG.
//
// What is here:
//   - KIT_CSS, scoped to <main class="... sk">: the hero, section heads, glass cards, figures, code blocks, tables and the
//     drawings' strokes; inside it no text is heavier than 400, and the green "ok" of the design system is Purser's blue.
//   - heroHtml, headHtml, codeHtml: the markup of a hero, a section head and a code block with its copy button (the
//     button shows only where the page's script finds a clipboard: src/redesign/runs.ts COPY_JS).
//   - diagramHtml: a node-and-link drawing, one wide layout and one narrow one for phones (CSS shows one), with a light
//     that travels each link (CSS only, played once per few seconds; under prefers-reduced-motion nothing moves).
// No inline style attribute and no script of its own: every rule is in the page's one hashed <style>, every shape an
// SVG element with attributes, every word escaped. Content is visible without script and in a full-page screenshot.

import { esc, icon } from "./ui.js";

/** The kit's style; the pages add it after their own. */
export const KIT_CSS = `
/* The site kit (src/redesign/siteKit.ts): thin type, Purser's blues, glass over the silk light. */
main.sk { --ok: #6ea0ff; --ok-soft: rgba(110, 160, 255, .14); --sk-navy: #1e3a6e; --sk-blue: #6ea0ff; --sk-pale: #a8c6ff; --sk-deep: #5996f9;
  --sk-glass: color-mix(in srgb, var(--surface) 62%, transparent); --sk-line: color-mix(in srgb, #6ea0ff 22%, transparent); }
main.sk, main.sk :is(p, li, td, th, b, strong, small, span, a, summary, h3, h4, label, code, button, .btn, figcaption) { font-weight: 400 !important; }
main.sk :is(h1, h2) { font-weight: 300 !important; }
main.sk .wrap { max-width: 1160px; }
main.sk .card, main.sk .sk-card { background: var(--sk-glass); border: 1px solid var(--sk-line); box-shadow: var(--hi), 0 24px 60px -40px rgba(30, 58, 110, .9); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); }
.sk-hero { position: relative; display: grid; gap: 18px; padding: clamp(28px, 6vw, 72px) 0 clamp(18px, 3vw, 34px); min-width: 0; }
.sk-hero.two { grid-template-columns: minmax(0, 1.1fr) minmax(0, .9fr); align-items: center; gap: 28px 40px; }
.sk-hero-t { display: grid; gap: 18px; justify-items: start; min-width: 0; }
.sk-eye { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; margin: 0; color: var(--muted); font-size: 15px; letter-spacing: .01em; }
.sk-eye .sk-dash { width: 40px; height: 1px; background: linear-gradient(90deg, transparent, var(--sk-blue)); flex: none; }
.sk-hero h1 { margin: 0; font-size: clamp(42px, 6.6vw, 86px); line-height: 1.02; letter-spacing: -.045em; color: var(--text); overflow-wrap: anywhere; }
.sk-hero .sk-lead { margin: 0; max-width: 34em; font-size: clamp(18px, 1.7vw, 22px); line-height: 1.5; color: var(--muted); font-weight: 300 !important; }
.sk-acts { display: flex; flex-wrap: wrap; gap: 10px 12px; }
.sk-acts .btn { height: 46px; }
@media (max-width: 900px) { .sk-hero.two { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 560px) { .sk-acts { width: 100%; } .sk-acts .btn { flex: 1 1 auto; justify-content: center; } }
.sk-sec { display: grid; gap: 18px; padding: clamp(26px, 4vw, 48px) 0 8px; min-width: 0; scroll-margin-top: 80px; }
.sk-head { display: grid; gap: 8px; max-width: 46em; }
.sk-kick { margin: 0; display: flex; align-items: center; gap: 10px; color: var(--sk-pale); font-size: 13px; letter-spacing: .14em; text-transform: uppercase; }
.sk-kick::before { content: ""; width: 24px; height: 1px; background: var(--sk-blue); }
.sk-head h2 { margin: 0; font-size: clamp(28px, 3.4vw, 44px); line-height: 1.1; letter-spacing: -.035em; }
.sk-head .sk-sub { margin: 0; color: var(--muted); font-size: 17px; line-height: 1.5; }
.sk-grid { display: grid; gap: 14px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr)); }
.sk-grid.g2 { grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr)); }
.sk-card { position: relative; display: grid; gap: 10px; align-content: start; padding: 20px; border-radius: 20px; min-width: 0; color: var(--text); text-decoration: none; }
.sk-card h3 { margin: 0; font-size: 19px; line-height: 1.3; letter-spacing: -.01em; }
.sk-card p { margin: 0; font-size: 15.5px; line-height: 1.5; color: var(--muted); overflow-wrap: anywhere; }
.sk-card .sk-links { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: auto; }
.sk-card a.pf { font-size: 14.5px; color: var(--sk-pale); }
.sk-ic { width: 42px; height: 42px; border-radius: 13px; display: grid; place-items: center; color: var(--sk-pale); flex: none;
  background: radial-gradient(120% 120% at 30% 20%, rgba(110, 160, 255, .28), rgba(30, 58, 110, .35)); border: 1px solid rgba(168, 198, 255, .18); }
.sk-card .sk-top { display: flex; align-items: center; gap: 12px; }
.sk-card .sk-tag { margin-left: auto; font-size: 12.5px; color: var(--sk-pale); border: 1px solid var(--sk-line); border-radius: 999px; padding: 3px 10px; white-space: nowrap; }
@media (hover: hover) and (prefers-reduced-motion: no-preference) { a.sk-card, .sk-card.lift { transition: transform .25s ease-out, border-color .25s ease-out; } a.sk-card:hover, .sk-card.lift:hover { transform: translateY(-3px); border-color: rgba(110, 160, 255, .5); } }
.sk-stats { list-style: none; margin: 0; padding: 0; display: grid; gap: 14px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); }
.sk-stats li { display: grid; gap: 4px; align-content: start; padding: 18px 20px; border-radius: 18px; min-width: 0; }
.sk-num { font-size: clamp(34px, 4vw, 52px); line-height: 1.05; letter-spacing: -.04em; font-weight: 300 !important; color: var(--text); font-variant-numeric: tabular-nums; }
.sk-stats small { color: var(--muted); font-size: 14.5px; line-height: 1.4; }
/* A code block, its label and copy button above it. */
.sk-code { display: grid; border-radius: 16px; overflow: hidden; border: 1px solid var(--sk-line); background: rgba(2, 8, 20, .72); min-width: 0; }
.sk-code-h { display: flex; align-items: center; gap: 10px; padding: 4px 4px 4px 16px; border-bottom: 1px solid var(--sk-line); color: var(--muted); font-size: 14px; }
.sk-code-h .sk-dots { display: inline-flex; gap: 5px; } .sk-code-h .sk-dots i { width: 8px; height: 8px; border-radius: 50%; background: rgba(168, 198, 255, .25); }
.sk-code-h span.l { flex: 1; min-width: 0; }
.sk-code .cp { flex: none; width: 44px; height: 44px; border: 0; background: transparent; color: var(--muted); cursor: pointer; border-radius: 10px; display: inline-grid; place-items: center; }
.sk-code .cp:hover { color: var(--text); } .sk-code .cp.ok { color: var(--sk-pale); } .sk-code .cp[hidden] { display: none; }
.sk-code pre { margin: 0; padding: 14px 16px 16px; overflow-x: auto; font: 400 14px/1.65 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #dbe7ff; }
.sk-code pre code { font: inherit; white-space: pre; }
.sk-code .p { color: var(--sk-blue); user-select: none; }
/* A table in the kit's style. */
.sk-table { width: 100%; border-collapse: collapse; font-size: 15px; }
.sk-table th, .sk-table td { text-align: left; padding: 12px 12px 12px 0; border-top: 1px solid var(--sk-line); vertical-align: top; overflow-wrap: anywhere; }
.sk-table thead th { border-top: 0; color: var(--sk-pale); font-size: 12.5px; letter-spacing: .1em; text-transform: uppercase; }
.sk-table td.m { color: var(--muted); }
.sk-table .sk-ic { width: 34px; height: 34px; border-radius: 10px; display: inline-grid; vertical-align: middle; margin-right: 10px; }
@media (max-width: 640px) { .sk-table thead { display: none; } .sk-table tr { display: grid; gap: 2px; padding: 10px 0; border-top: 1px solid var(--sk-line); } .sk-table th, .sk-table td { border: 0; padding: 2px 0; } }
/* A drawing: one wide layout, one narrow for phones. */
.sk-dg { margin: 0; padding: clamp(14px, 2.4vw, 28px); border-radius: 24px; min-width: 0; }
.sk-dg svg.sk-d { display: block; width: 100%; height: auto; overflow: visible; font-family: inherit; }
.sk-dg svg.sk-d.n { display: none; max-width: 440px; margin: 0 auto; }
@media (max-width: 720px) { .sk-dg svg.sk-d.w { display: none; } .sk-dg svg.sk-d.n { display: block; } }
.sk-dg figcaption { margin: 14px 0 0; color: var(--muted); font-size: 14.5px; line-height: 1.5; text-align: center; }
.sk-d .nb { fill: rgba(9, 22, 46, .78); stroke: rgba(110, 160, 255, .3); stroke-width: 1; }
.sk-d .ni { fill: rgba(110, 160, 255, .14); stroke: rgba(168, 198, 255, .16); }
.sk-d .nd g.i { color: var(--sk-pale); }
.sk-d .nt { fill: #fff; font-size: 15px; font-weight: 400; letter-spacing: -.005em; }
.sk-d .ns { fill: #a8b7d4; font-size: 12.5px; font-weight: 300; }
.sk-d .t-key .nb, .sk-d .t-guard .nb { fill: rgba(30, 58, 110, .62); stroke: #6ea0ff; stroke-width: 1.4; }
.sk-d .t-key .ni, .sk-d .t-guard .ni { fill: rgba(110, 160, 255, .3); }
.sk-d .t-rail .nb { fill: rgba(12, 30, 62, .8); stroke: rgba(168, 198, 255, .45); }
.sk-d .t-quiet .nb { fill: rgba(9, 22, 46, .5); stroke-dasharray: 4 5; }
.sk-d .t-never .nb { fill: rgba(2, 8, 20, .7); stroke: rgba(168, 198, 255, .4); stroke-dasharray: 3 5; }
.sk-d .t-never .nt { fill: #a8c6ff; }
.sk-d .zone { fill: rgba(30, 58, 110, .16); stroke: rgba(110, 160, 255, .22); stroke-dasharray: 2 6; }
.sk-d .zt { fill: var(--sk-pale); font-size: 11.5px; letter-spacing: .14em; text-transform: uppercase; }
.sk-d .lk { fill: none; stroke: rgba(110, 160, 255, .38); stroke-width: 1.5; }
.sk-d .lk.dash { stroke-dasharray: 4 6; }
.sk-d .lk.cut { stroke: rgba(168, 198, 255, .35); stroke-dasharray: 2 6; }
.sk-d .ah { fill: rgba(110, 160, 255, .7); }
.sk-d .ll { fill: #a8b7d4; font-size: 11.5px; }
.sk-d .lt { fill: none; stroke: #cfe0ff; stroke-width: 3; stroke-linecap: round; stroke-dasharray: 9 191; stroke-dashoffset: 9; opacity: .95; }
.sk-d .x { stroke: #a8c6ff; stroke-width: 2; stroke-linecap: round; }
@media (prefers-reduced-motion: no-preference) {
  .sk-d .lt { animation: sk-run 4.8s cubic-bezier(.45, .05, .55, .95) infinite; }
  .sk-d .lt.d1 { animation-delay: .55s; } .sk-d .lt.d2 { animation-delay: 1.1s; } .sk-d .lt.d3 { animation-delay: 1.65s; } .sk-d .lt.d4 { animation-delay: 2.2s; } .sk-d .lt.d5 { animation-delay: 2.75s; } .sk-d .lt.d6 { animation-delay: 3.3s; } .sk-d .lt.d7 { animation-delay: 3.85s; }
  .sk-d .t-key .nb, .sk-d .t-guard .nb { animation: sk-breathe 4.8s ease-in-out infinite; }
}
@media (prefers-reduced-motion: reduce) { .sk-d .lt { display: none; } }
@keyframes sk-run { 0% { stroke-dashoffset: 9; } 55% { stroke-dashoffset: -109; } 100% { stroke-dashoffset: -191; } }
@keyframes sk-breathe { 0%, 100% { stroke-opacity: .7; } 50% { stroke-opacity: 1; } }
@media print { main.sk .card, main.sk .sk-card { backdrop-filter: none; } .sk-d .lt { display: none; } }
/* 13 Dec 2026 (the owner: "very colourless; it needs to be enterprise grade"): colour and light inside Purser's palette,
   saturated electric blues on deep navy; a glow on each section's focal element; never green, no loud banners. */
.sk-kick { color: #6ea0ff; } .sk-kick::before { background: linear-gradient(90deg, #5996f9, #a8c6ff); box-shadow: 0 0 10px rgba(89, 150, 249, .8); }
.sk-sec { gap: 22px; padding-top: clamp(40px, 6vw, 80px); }
.sk-ic { color: #fff; background: linear-gradient(135deg, #5996f9 0%, #6ea0ff 55%, #a8c6ff 120%); border: 0; box-shadow: 0 10px 28px -10px rgba(89, 150, 249, .9), inset 0 1px 0 rgba(255, 255, 255, .35); }
main.sk .sk-card { overflow: hidden; }
main.sk .sk-card::before { content: ""; position: absolute; left: 18px; right: 18px; top: 0; height: 1px; background: linear-gradient(90deg, transparent, rgba(110, 160, 255, .85), transparent); pointer-events: none; }
main.sk .sk-card::after { content: ""; position: absolute; left: -20%; right: -20%; top: -120px; height: 240px; background: radial-gradient(50% 50% at 50% 50%, rgba(89, 150, 249, .2), transparent 100%); pointer-events: none; z-index: -1; }
main.sk .sk-card { isolation: isolate; }
.sk-num { background: linear-gradient(180deg, #ffffff 20%, #a8c6ff 110%); -webkit-background-clip: text; background-clip: text; color: transparent; }
main.sk .sk-dg { background: radial-gradient(70% 90% at 50% 0%, rgba(89, 150, 249, .2), transparent 62%), var(--sk-glass); border-color: rgba(110, 160, 255, .32); }
.sk-d .t-key .nb, .sk-d .t-guard .nb { filter: drop-shadow(0 0 14px rgba(89, 150, 249, .55)); }
.sk-d .t-key .ni { fill: rgba(89, 150, 249, .55); }
.sk-acts .btn.primary, main.sk a.btn.primary { box-shadow: 0 12px 40px -12px rgba(89, 150, 249, .95), inset 0 1px 0 rgba(255, 255, 255, .4); }
.sk-hero::before { content: ""; position: absolute; z-index: -1; left: -10%; top: -20%; width: min(720px, 90vw); height: 480px; background: radial-gradient(closest-side, rgba(89, 150, 249, .22), transparent); pointer-events: none; }
@media (max-width: 560px) { .sk-hero::before { left: -30%; } }

`;

/** A hero: an eyebrow line, the page's one <h1> (plain text, so the flow sets its last word in the accent), a lead and actions. */
export function heroHtml(o: { eyebrow: string; h1: string; lead: string; pill?: string; actions?: { href: string; label: string; primary?: boolean; icon?: string }[]; side?: string }): string {
  const acts = o.actions?.length ? `<div class="sk-acts">${o.actions.map((a) => `<a class="btn${a.primary ? " primary" : ""}" href="${esc(a.href)}">${a.icon ? icon(a.icon, 18) : ""}${esc(a.label)}</a>`).join("")}</div>` : "";
  return `<header class="sk-hero${o.side ? " two" : ""}"><div class="sk-hero-t"><p class="sk-eye"><span class="sk-dash" aria-hidden="true"></span>${esc(o.eyebrow)}${o.pill ?? ""}</p><h1>${esc(o.h1)}</h1><p class="sk-lead">${esc(o.lead)}</p>${acts}</div>${o.side ?? ""}</header>`;
}

/** A section's head: a small kicker, its <h2> (plain text) and an optional line. */
export const headHtml = (kicker: string, title: string, sub = "", id = "") => `<div class="sk-head"><p class="sk-kick">${esc(kicker)}</p><h2${id ? ` id="${esc(id)}"` : ""}>${esc(title)}</h2>${sub ? `<p class="sk-sub">${esc(sub)}</p>` : ""}</div>`;

/** A code block with its label and a copy button (hidden until the page's script finds a clipboard). Lines starting "$ " get a prompt mark that is not copied. */
export function codeHtml(label: string, code: string): string {
  const lines = code.split("\n");
  const copy = lines.map((l) => l.replace(/^\$ /, "")).join("\n");
  const shown = lines.map((l) => (l.startsWith("$ ") ? `<span class="p" aria-hidden="true">$ </span>${esc(l.slice(2))}` : esc(l))).join("\n");
  return `<div class="sk-code"><div class="sk-code-h"><span class="sk-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="l">${esc(label)}</span><button type="button" class="cp" data-copy="${esc(copy)}" aria-label="${esc(`Copy: ${label}`)}" hidden>${icon("copy", 16)}</button></div><pre tabindex="0" aria-label="${esc(label)}"><code>${shown}</code></pre></div>`;
}

// Drawings.

export type Tone = "plain" | "key" | "guard" | "rail" | "quiet" | "never";
export interface DNode { id: string; x: number; y: number; w: number; h: number; icon: string; title: string; sub?: string | string[]; tone?: Tone }
type Side = "l" | "r" | "t" | "b";
export interface DLink { a: string; b: string; from?: Side; to?: Side; dash?: boolean; cut?: boolean; light?: boolean; label?: string; /** Where the label sits, as a share of the way (default .5). */ at?: number }
export interface DZone { x: number; y: number; w: number; h: number; label: string }
export interface Layout { w: number; h: number; nodes: DNode[]; links: DLink[]; zones?: DZone[] }

const r1 = (n: number) => Math.round(n * 10) / 10;
function anchor(n: DNode, s: Side): [number, number] {
  if (s === "l") return [n.x, n.y + n.h / 2];
  if (s === "r") return [n.x + n.w, n.y + n.h / 2];
  if (s === "t") return [n.x + n.w / 2, n.y];
  return [n.x + n.w / 2, n.y + n.h];
}
const dir: Record<Side, [number, number]> = { l: [-1, 0], r: [1, 0], t: [0, -1], b: [0, 1] };
/** The sides a link leaves and enters by, unless it names them: across when the nodes sit side by side, else down or up. */
function sides(a: DNode, b: DNode, l: DLink): [Side, Side] {
  if (l.from && l.to) return [l.from, l.to];
  const dx = b.x + b.w / 2 - (a.x + a.w / 2), dy = b.y + b.h / 2 - (a.y + a.h / 2);
  const across: [Side, Side] = dx >= 0 ? ["r", "l"] : ["l", "r"], down: [Side, Side] = dy >= 0 ? ["b", "t"] : ["t", "b"];
  const auto = Math.abs(dx) - Math.max(a.w, b.w) / 2 > Math.abs(dy) - Math.max(a.h, b.h) / 2 ? across : down;
  return [l.from ?? auto[0], l.to ?? auto[1]];
}
/** A link's path: a soft S from one side to the other. */
function linkPath(a: DNode, b: DNode, l: DLink): { d: string; mid: [number, number]; end: [number, number]; into: Side } {
  const [sa, sb] = sides(a, b, l);
  const p = anchor(a, sa), q0 = anchor(b, sb);
  // Stop short of the node, so the arrowhead sits on its edge.
  const q: [number, number] = [q0[0] - dir[sb][0] * 6, q0[1] - dir[sb][1] * 6];
  // A link that leaves and enters by the same side bows out a little only, so it stays inside the drawing.
  const k = sa === sb ? 46 : Math.max(24, Math.hypot(q[0] - p[0], q[1] - p[1]) * 0.42);
  const c1: [number, number] = [p[0] + dir[sa][0] * k, p[1] + dir[sa][1] * k], c2: [number, number] = [q[0] + dir[sb][0] * k, q[1] + dir[sb][1] * k];
  const t = l.at ?? 0.5, u = 1 - t;
  const mid: [number, number] = [u ** 3 * p[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t ** 3 * q[0], u ** 3 * p[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t ** 3 * q[1]];
  return { d: `M${r1(p[0])} ${r1(p[1])} C${r1(c1[0])} ${r1(c1[1])} ${r1(c2[0])} ${r1(c2[1])} ${r1(q[0])} ${r1(q[1])}`, mid, end: q, into: sb };
}
/** A small arrowhead at a link's end, pointing into the node (drawn, not a marker: no ids to keep apart). */
function arrowHead(end: [number, number], into: Side): string {
  const [dx, dy] = [-dir[into][0], -dir[into][1]];
  const [x, y] = end, s = 6;
  const pts = [[x + dx * 6, y + dy * 6], [x - dy * s * 0.6, y + dx * s * 0.6], [x + dy * s * 0.6, y - dx * s * 0.6]];
  return `<path class="ah" d="M${pts.map((p) => `${r1(p[0]!)} ${r1(p[1]!)}`).join(" L")} Z"/>`;
}
/** An icon placed at x, y inside a drawing. */
// A group, not a nested <svg>: the drawing stays one element (a reader of the page's text that cuts out each <svg> cuts
// out all of it).
const placedIcon = (name: string, x: number, y: number, size = 20) => icon(name, size)
  .replace(/^<svg class="i" viewBox="0 0 24 24" width="\d+" height="\d+"/, `<g class="i" transform="translate(${r1(x)} ${r1(y)}) scale(${r1(size / 24 * 100) / 100})"`)
  .replace(/ aria-hidden="true">/, ">").replace(/<\/svg>$/, "</g>");

function nodeSvg(n: DNode): string {
  const sub = n.sub === undefined ? [] : Array.isArray(n.sub) ? n.sub : [n.sub];
  const ic = 36, ix = n.x + 14, iy = n.y + (n.h - ic) / 2;
  const lines = 1 + sub.length, lh = 17, top = n.y + n.h / 2 - ((lines - 1) * lh) / 2 + 5;
  const tx = ix + ic + 12;
  const never = n.tone === "never" ? `<line class="x" x1="${r1(ix + 7)}" y1="${r1(iy + 7)}" x2="${r1(ix + ic - 7)}" y2="${r1(iy + ic - 7)}"/>` : "";
  return `<g class="nd t-${n.tone ?? "plain"}"><rect class="nb" x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="16"/><rect class="ni" x="${r1(ix)}" y="${r1(iy)}" width="${ic}" height="${ic}" rx="11"/>${placedIcon(n.icon, ix + 8, iy + 8)}${never}<text class="nt" x="${r1(tx)}" y="${r1(top)}">${esc(n.title)}</text>${sub.map((s, i) => `<text class="ns" x="${r1(tx)}" y="${r1(top + lh * (i + 1))}">${esc(s)}</text>`).join("")}</g>`;
}

function layoutSvg(L: Layout, cls: "w" | "n", label: string): string {
  const byId = new Map(L.nodes.map((n) => [n.id, n]));
  const zones = (L.zones ?? []).map((z) => `<rect class="zone" x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" rx="20"/><text class="zt" x="${z.x + 16}" y="${z.y + 22}">${esc(z.label)}</text>`).join("");
  let k = 0;
  const links = L.links.map((l) => {
    const a = byId.get(l.a), b = byId.get(l.b);
    if (!a || !b) throw new Error(`siteKit: a link names a node that is not in the drawing: ${l.a} → ${l.b}`);
    const p = linkPath(a, b, l);
    const lit = l.light === false || l.cut ? "" : `<path class="lt d${k++ % 8}" d="${p.d}" pathLength="100"/>`;
    const lab = l.label ? `<text class="ll" x="${r1(p.mid[0])}" y="${r1(p.mid[1] - 7)}" text-anchor="middle">${esc(l.label)}</text>` : "";
    return `<path class="lk${l.dash ? " dash" : ""}${l.cut ? " cut" : ""}" d="${p.d}"/>${l.cut ? "" : arrowHead(p.end, p.into)}${lit}${lab}`;
  }).join("");
  return `<svg class="sk-d ${cls}" viewBox="0 0 ${L.w} ${L.h}" role="img" aria-label="${esc(label)}">${zones}${links}${L.nodes.map(nodeSvg).join("")}</svg>`;
}

/** A drawing: its wide layout and its narrow one (phones), one label read by both, and an optional caption. */
export function diagramHtml(o: { id: string; label: string; wide: Layout; narrow: Layout; caption?: string; cls?: string }): string {
  return `<figure class="sk-dg card${o.cls ? ` ${o.cls}` : ""}" id="${esc(o.id)}">${layoutSvg(o.wide, "w", o.label)}${layoutSvg(o.narrow, "n", o.label)}${o.caption ? `<figcaption>${esc(o.caption)}</figcaption>` : ""}</figure>`;
}

/** A stack of nodes for a phone: one column, top to bottom, each linked to the next unless `links` says otherwise. */
export function column(nodes: Omit<DNode, "x" | "y" | "w" | "h">[], o: { w?: number; h?: number; gap?: number; x?: number; y?: number } = {}): DNode[] {
  const w = o.w ?? 300, h = o.h ?? 64, gap = o.gap ?? 30, x = o.x ?? 10, y = o.y ?? 6;
  return nodes.map((n, i) => ({ ...n, x, y: y + i * (h + gap), w, h }));
}
