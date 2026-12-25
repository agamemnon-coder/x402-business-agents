// The site kit: one set of parts for the documentation-like pages (/docs, /security, /proof, /trust, /privacy, /press, the
// partner pages). Since 21 Dec 2026 in the site's one calm look (src/ui/premium.ts): flat cards, one accent, no label above
// a heading.
//
//   - KIT_CSS, scoped to <main class="... sk">: the hero, section heads, cards, figures, code blocks, tables and the
//     drawings' strokes.
//   - heroHtml, headHtml, codeHtml: the markup of a hero, a section head and a code block with its copy button (the
//     button shows only where the page's script finds a clipboard: src/redesign/runs.ts COPY_JS).
//   - diagramHtml: a node-and-link drawing, one wide layout and one narrow one for phones (CSS shows one). It stands still.
// No inline style attribute and no script of its own: every rule is in the page's one hashed <style>, every shape an
// SVG element with attributes, every word escaped.

import { esc, icon } from "./ui.js";

/** The kit's style; the pages add it after their own. */
export const KIT_CSS = `
/* The site kit (src/redesign/siteKit.ts). */
main.sk .wrap { max-width: 1200px; }
.sk-hero { display: grid; gap: 20px; padding: clamp(32px, 6vw, 88px) 0 clamp(24px, 4vw, 56px); min-width: 0; }
.sk-hero.two { grid-template-columns: minmax(0, 1fr) minmax(0, 1.32fr); align-items: start; gap: 32px 56px; padding-bottom: clamp(24px, 4vw, 56px); }
.sk-hero-t { display: grid; gap: 20px; justify-items: start; min-width: 0; }
.sk-hero h1 { max-width: 15em; overflow-wrap: anywhere; }
.sk-hero .sk-lead { margin: 0; max-width: 34em; font-size: 18px; line-height: 1.5; color: var(--muted); }
.sk-hero .sk-note { margin: 0; font-size: 14px; color: var(--muted); }
.sk-acts { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 8px; }
@media (max-width: 1080px) { .sk-hero.two { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 560px) { .sk-acts { width: 100%; } .sk-acts .btn { flex: 1 1 auto; white-space: normal; height: auto; min-height: 54px; min-width: 0; max-width: 100%; } .sk-hero > *, .sk-hero-t > * { max-width: 100%; } .sk-hero, .sk-hero-t { grid-template-columns: minmax(0, 1fr); } .sk-hero-t h1 { overflow-wrap: anywhere; } }
.sk-sec { display: grid; gap: 24px; padding: clamp(32px, 4vw, 56px) 0 8px; min-width: 0; scroll-margin-top: 24px; }
.sk-head { display: grid; gap: 8px; max-width: 44em; }
.sk-head h2 { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.sk-head .sk-sub { margin: 0; color: var(--muted); }
.sk-grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr)); }
.sk-grid.g2 { grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr)); }
.sk-card { position: relative; display: grid; gap: 8px; align-content: start; padding: 22px; border: 1px solid var(--line); border-radius: var(--r); background: var(--card); min-width: 0; color: var(--text); text-decoration: none; }
.sk-card h3 { margin: 0; }
.sk-card p { margin: 0; font-size: 14px; line-height: 1.55; color: var(--muted); overflow-wrap: anywhere; }
.sk-card .sk-links { display: flex; flex-wrap: wrap; gap: 4px 16px; margin-top: auto; }
.sk-card a.pf { font-size: 14px; }
a.sk-card:hover { border-color: var(--track); }
.sk-ic { width: 24px; height: 24px; display: grid; place-items: center; color: var(--muted); flex: none; }
.sk-card .sk-top { display: flex; align-items: center; gap: 12px; }
.sk-card .sk-tag { margin-left: auto; font-size: 14px; color: var(--muted); white-space: nowrap; }
.sk-stats { list-style: none; margin: 0; padding: 0; display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); }
.sk-stats li { display: grid; gap: 4px; align-content: start; padding: 20px 22px; border-radius: var(--r); min-width: 0; }
.sk-num { font-size: 28px; line-height: 1.2; letter-spacing: -.02em; font-weight: 600; font-variant-numeric: tabular-nums; }
.sk-stats small { color: var(--muted); font-size: 14px; line-height: 1.5; }
/* A code block, its label and copy button above it. */
.sk-code { display: grid; border-radius: 12px; overflow: hidden; border: 1px solid var(--line); background: var(--bg); min-width: 0; }
.sk-code-h { display: flex; align-items: center; gap: 10px; padding: 0 4px 0 16px; min-height: 44px; border-bottom: 1px solid var(--line); color: var(--muted); font-size: 14px; }
.sk-code-h span.l { flex: 1; min-width: 0; }
.sk-code .cp { flex: none; width: 44px; height: 44px; border: 0; background: transparent; color: var(--muted); cursor: pointer; border-radius: 10px; display: inline-grid; place-items: center; }
.sk-code .cp:hover, .sk-code .cp.ok { color: var(--text); } .sk-code .cp[hidden] { display: none; }
.sk-code pre { margin: 0; padding: 14px 16px 16px; overflow-x: auto; font: 400 14px/1.65 var(--mono); color: var(--text); }
.sk-code pre code { font: inherit; white-space: pre; }
.sk-code .p { color: var(--muted); user-select: none; }
/* A table in the kit's style. */
.sk-table { width: 100%; border-collapse: collapse; font-size: 14px; line-height: 1.55; }
.sk-table th, .sk-table td { text-align: left; padding: 14px 16px 14px 0; border-top: 1px solid var(--line); vertical-align: top; overflow-wrap: anywhere; }
.sk-table thead th { border-top: 0; color: var(--muted); }
:root .sk-table thead th { font-weight: 400; }
.sk-table td.m { color: var(--muted); }
.sk-table .sk-ic { display: inline-grid; vertical-align: middle; margin-right: 10px; }
@media (max-width: 640px) { .sk-table thead { display: none; } .sk-table tr { display: grid; gap: 2px; padding: 12px 0; border-top: 1px solid var(--line); } .sk-table th, .sk-table td { border: 0; padding: 2px 0; } }
/* A drawing: one wide layout, one narrow for phones. */
.sk-dg { margin: 0; padding: clamp(16px, 2.4vw, 28px); min-width: 0; }
.sk-dg svg.sk-d { display: block; width: 100%; height: auto; overflow: visible; font-family: inherit; }
.sk-dg svg.sk-d.n { display: none; max-width: 440px; margin: 0 auto; }
@media (max-width: 720px) { .sk-dg svg.sk-d.w { display: none; } .sk-dg svg.sk-d.n { display: block; } }
.sk-dg figcaption { margin: 14px 0 0; color: var(--muted); font-size: 14px; line-height: 1.5; }
.sk-d .nb { fill: var(--bg); stroke: var(--line); stroke-width: 1; }
.sk-d .ni { fill: none; stroke: none; }
.sk-d .nd g.i { color: var(--muted); }
.sk-d .nt { fill: var(--text); font-size: 15px; font-weight: 600; }
.sk-d .ns { fill: var(--muted); font-size: 13px; }
.sk-d .t-key .nb { fill: var(--raise); stroke: var(--accent); stroke-width: 1.5; }
.sk-d .t-key .nd g.i, .sk-d .nd.t-key g.i { color: var(--accent); }
.sk-d .t-guard .nb { fill: var(--raise); stroke: var(--track); }
.sk-d .t-quiet .nb, .sk-d .t-never .nb { fill: none; stroke: var(--track); stroke-dasharray: 4 4; }
.sk-d .t-never .nt { fill: var(--muted); }
.sk-d .zone { fill: none; stroke: var(--line); stroke-dasharray: 4 4; }
.sk-d .zt { fill: var(--muted); font-size: 13px; }
.sk-d .lk { fill: none; stroke: var(--track); stroke-width: 1.5; }
.sk-d .lk.dash, .sk-d .lk.cut { stroke-dasharray: 4 5; }
.sk-d .ah { fill: var(--track); }
.sk-d .ll { fill: var(--muted); font-size: 12.5px; }
.sk-d .x { stroke: var(--warn); stroke-width: 2; stroke-linecap: round; }
`;

/** A hero: the page's one <h1>, a lead, the actions, and one quiet note (what is test, what is live). */
export function heroHtml(o: { h1: string; lead: string; pill?: string; actions?: { href: string; label: string; primary?: boolean; icon?: string }[]; side?: string }): string {
  const acts = o.actions?.length ? `<div class="sk-acts">${o.actions.map((a) => `<a class="btn${a.primary ? " primary" : ""}" href="${esc(a.href)}">${a.icon ? icon(a.icon, 18) : ""}${esc(a.label)}</a>`).join("")}</div>` : "";
  return `<header class="sk-hero${o.side ? " two" : ""}"><div class="sk-hero-t"><h1>${esc(o.h1)}</h1><p class="sk-lead">${esc(o.lead)}</p>${acts}${o.pill ? `<p class="sk-note">${o.pill}</p>` : ""}</div>${o.side ?? ""}</header>`;
}

/** A section's head: its <h2> and an optional line. */
export const headHtml = (title: string, sub = "", id = "") => `<div class="sk-head"><h2${id ? ` id="${esc(id)}"` : ""}>${esc(title)}</h2>${sub ? `<p class="sk-sub">${esc(sub)}</p>` : ""}</div>`;

/** A code block with its label and a copy button (hidden until the page's script finds a clipboard). Lines starting "$ " get a prompt mark that is not copied. */
export function codeHtml(label: string, code: string): string {
  const lines = code.split("\n");
  const copy = lines.map((l) => l.replace(/^\$ /, "")).join("\n");
  const shown = lines.map((l) => (l.startsWith("$ ") ? `<span class="p" aria-hidden="true">$ </span>${esc(l.slice(2))}` : esc(l))).join("\n");
  return `<div class="sk-code"><div class="sk-code-h"><span class="l">${esc(label)}</span><button type="button" class="cp" data-copy="${esc(copy)}" aria-label="${esc(`Copy: ${label}`)}" hidden>${icon("copy", 16)}</button></div><pre tabindex="0" aria-label="${esc(label)}"><code>${shown}</code></pre></div>`;
}

// Drawings.

export type Tone = "plain" | "key" | "guard" | "rail" | "quiet" | "never";
export interface DNode { id: string; x: number; y: number; w: number; h: number; icon: string; title: string; sub?: string | string[]; tone?: Tone }
type Side = "l" | "r" | "t" | "b";
export interface DLink { a: string; b: string; from?: Side; to?: Side; dash?: boolean; cut?: boolean; label?: string; /** Where the label sits, as a share of the way (default .5). */ at?: number }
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
  const links = L.links.map((l) => {
    const a = byId.get(l.a), b = byId.get(l.b);
    if (!a || !b) throw new Error(`siteKit: a link names a node that is not in the drawing: ${l.a} → ${l.b}`);
    const p = linkPath(a, b, l);
    const lab = l.label ? `<text class="ll" x="${r1(p.mid[0])}" y="${r1(p.mid[1] - 7)}" text-anchor="middle">${esc(l.label)}</text>` : "";
    return `<path class="lk${l.dash ? " dash" : ""}${l.cut ? " cut" : ""}" d="${p.d}"/>${l.cut ? "" : arrowHead(p.end, p.into)}${lab}`;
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
