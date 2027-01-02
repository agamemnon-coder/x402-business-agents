// Mona Sans, the site's typeface, as outlines for the repository's pictures (22 Dec 2026, the owner: "also do the readme
// since this is in the old style"). GitHub shows a picture in an <img>, which loads no font, so its words are drawn: the
// letters come from src/ui/mona-sans.woff2, the file the site itself serves, read with fontkit (pdfkit's own reader,
// resolved from pdfkit, so no new package). Two ways:
//   line(text, …)   one line as one path, for a title of a few words;
//   outline(svg)    every <text> of a drawn picture: each letter once in <defs>, then <use>d, which keeps a page of words
//                   under svgRules' limit. The words stay in the file as the group's aria-label.
// Widths are measured here from the font, so a line that would leave its card is found when the picture is drawn, not by
// a reader: outline() sets it smaller, down to TIGHTEST, and throws below that.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

interface Glyph { id: number; path: { commands: { command: string; args: number[] }[] } }
interface Font { getVariation(o: { wght: number; wdth: number }): Font; layout(s: string): { glyphs: Glyph[]; positions: { xAdvance: number }[] }; hasGlyphForCodePoint(c: number): boolean }

const fromPdfkit = createRequire(createRequire(import.meta.url).resolve("pdfkit"));
const FILE = fileURLToPath(new URL("../src/ui/mona-sans.woff2", import.meta.url));

/** The site's three cuts: its headlines (src/ui/siteLook.ts: 720 at 112 percent), its bold words and its text. */
export const CUTS = {
  display: { wght: 720, wdth: 112, track: -34 },
  strong: { wght: 660, wdth: 100, track: -8 },
  text: { wght: 450, wdth: 100, track: 0 },
} as const;
export type Cut = keyof typeof CUTS;

let base: Font | null = null;
const cuts = new Map<Cut, Font>();
function font(cut: Cut): Font {
  let f = cuts.get(cut);
  if (!f) {
    base ??= (fromPdfkit("fontkit") as { openSync(p: string): Font }).openSync(FILE);
    cuts.set(cut, (f = base.getVariation(CUTS[cut])));
  }
  return f;
}
/** An arrow, which the typeface lacks: a shaft and a head in the text's own stroke `t`, on the height of a dash. */
const ARROW = (t: number): { advance: number; d: string } => {
  const p = Math.round(t * 0.71), n = 230;
  return { advance: 820, d: `m70 ${-250 - t / 2}h${680 - p}v${t}h-${680 - p}zm680 ${t / 2}l-${p} ${p}-${n}-${n} ${p}-${p}zl-${n} ${n}-${p}-${p} ${n}-${n}z` };
};
const ARROWS: Record<Cut, Glyph> = Object.fromEntries((Object.keys(CUTS) as Cut[]).map((c, i) => [c, { id: -1 - i, path: { commands: [] } }])) as unknown as Record<Cut, Glyph>;
/** The two characters the pictures use that the typeface lacks, in letters it has. */
const LACKS: Record<string, string> = { "‖": "||", "∥": "||" };
const clean = (s: string) => s.replace(/[‖∥]/g, (c) => LACKS[c]!);

const shapes = new Map<string, string>();
/** A letter's outline in whole font units (1000 to the em), y down, relative moves: short, and the same on every machine. */
function shape(cut: Cut, g: Glyph): string {
  const key = `${cut}${g.id}`, had = shapes.get(key);
  if (had !== undefined) return had;
  if (g.id < 0) { const d = ARROW(cut === "text" ? 64 : 96).d; shapes.set(key, d); return d; }
  let x = 0, y = 0, sx = 0, sy = 0, out = "", last = "";
  const put = (cmd: string, ns: number[]) => {
    out += (cmd === last && cmd !== "m" ? (ns[0]! < 0 ? "" : " ") : cmd) + ns.map((n, i) => (i && n >= 0 ? " " : "") + n).join("");
    last = cmd;
  };
  for (const { command, args } of g.path.commands) {
    const p = args.map((n, i) => Math.round(i % 2 ? -n : n));
    if (command === "closePath") { out += "z"; last = "z"; x = sx; y = sy; continue; }
    const rel = p.map((n, i) => n - (i % 2 ? y : x)), to = p.slice(-2) as [number, number];
    if (command === "moveTo") { put("m", rel); [sx, sy] = to; }
    else if (command === "lineTo") { if (rel[0] === 0 && rel[1] === 0) continue; if (rel[1] === 0) put("h", [rel[0]!]); else if (rel[0] === 0) put("v", [rel[1]!]); else put("l", rel); }
    else if (command === "quadraticCurveTo") put("q", rel);
    else if (command === "bezierCurveTo") put("c", rel);
    else throw new Error(`mona: ${command}`);
    [x, y] = to;
  }
  shapes.set(key, out);
  return out;
}

/** A line's letters with where each stands, in font units, and the line's width. `track` in thousandths of an em. */
function set(s: string, cut: Cut, track: number = CUTS[cut].track): { at: { g: Glyph; x: number }[]; w: number } {
  const f = font(cut), at: { g: Glyph; x: number }[] = [];
  let x = 0;
  for (const part of clean(s).split(/(→)/)) {
    if (part === "→") { at.push({ g: ARROWS[cut], x: Math.round(x) }); x += ARROW(0).advance + track; continue; }
    for (const ch of part) if (!f.hasGlyphForCodePoint(ch.codePointAt(0)!)) throw new Error(`Mona Sans has no "${ch}" (U+${ch.codePointAt(0)!.toString(16)}) in "${s}"`);
    const run = f.layout(part);
    run.glyphs.forEach((g, i) => { at.push({ g, x: Math.round(x) }); x += run.positions[i]!.xAdvance + track; });
  }
  return { at, w: x - track };
}

/** A line's width at a size. */
export const width = (s: string, size: number, cut: Cut = "text", track?: number): number => (set(s, cut, track).w * size) / 1000;

export interface LineStyle { size: number; cut?: Cut; fill: string; anchor?: "start" | "middle" | "end"; track?: number; attrs?: string }
/** One line of words as one path, its baseline at (x, y). */
export function line(s: string, x: number, y: number, o: LineStyle): string {
  const cut = o.cut ?? "text", { at, w } = set(s, cut, o.track), k = o.size / 1000;
  const x0 = x - (o.anchor === "middle" ? w * k / 2 : o.anchor === "end" ? w * k : 0);
  let d = "";
  // Each letter starts with an absolute move, so the letters do not depend on one another's rounding.
  for (const { g, x: gx } of at) { const p = shape(cut, g); if (p) d += p.replace(/^m(-?\d+) ?(-?\d+)/, (_, a: string, b: string) => `M${gx + Number(a)} ${b}`); }
  return `<path${o.attrs ? ` ${o.attrs}` : ""} transform="translate(${n2(x0)} ${n2(y)}) scale(${n4(k)})" fill="${o.fill}" d="${d}"/>`;
}
const n2 = (v: number) => String(Math.round(v * 100) / 100), n4 = (v: number) => String(Math.round(v * 1e5) / 1e5).replace(/^0\./, ".");

// ---------------------------------------------------------------- a drawn picture's <text>, as outlines

/** How much smaller a line may be set to stay in its card. */
export const TIGHTEST = 0.8;
const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const encode = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const attrsOf = (tag: string) => Object.fromEntries([...tag.matchAll(/\s([a-zA-Z:-]+)="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));

/**
 * A label the old pictures set in spaced capitals ("AGENTIC BANKING · BUILT"), in the site's quiet way: a capital at the
 * start and in the names it holds, no spacing. Names and abbreviations keep their own spelling.
 */
const KEEP = ["AI", "MCP", "CFO", "CI", "API", "OWASP", "ASVS", "SOC", "TLA+", "TLC", "V8", "FIPS", "SLSA", "L3", "PR", "MD", "OAuth", "WebAuthn", "UTC", "SDKs", "TypeScript", "Python", "Node", "Purser", "Claude", "Opus", "Airwallex", "Airwallex's", "Alta", "Visa", "Airi", "Cloudflare", "Vitest", "Stryker", "OpenSSF", "Nov", "Dec", "January", "November", "December", "Workers", "Covenant", "STRIDE", "KYA", "A2A", "GitHub", "T:0"];
const KEPT = new Map(KEEP.map((w) => [w.toUpperCase(), w]));
export function calm(s: string): string {
  if (/[a-z]/.test(s.replace(/\b[a-z]\w*\.[a-z]+\b/g, ""))) return s; // not spaced capitals
  if (s.includes(" · ")) return s.split(" · ").map((p, i) => { const t = calm(p); return i && t !== p && !KEPT.has(p.split(" ")[0]!) ? t[0]!.toLowerCase() + t.slice(1) : t; }).join(" · ");
  const words = s.split(/( |\/)/).map((w) => { const [, a, core, b] = /^([("]*)(.*?)([),.:;"]*)$/.exec(w)!; return `${a}${KEPT.get(core!) ?? core!.toLowerCase()}${b}`; }).join("");
  return (/^[a-z]+\.[a-z]+$/.test(words.split(" ")[0]!) ? words : words.replace(/purser cloud/i, "Purser Cloud").replace(/\blevel (\d)/i, "Level $1").replace(/contributor covenant/i, "Contributor Covenant").replace(/intelligent commerce/i, "Intelligent Commerce").replace(/best practices/i, "Best Practices")).replace(/^(?!release\.yml)(["(]*)([a-z])/, (_, p: string, c: string) => p + c.toUpperCase());
}

interface Box { x: number; y: number; w: number; h: number }
/** Every <text> of an SVG as outlines. `mono` text is set in the same face: the site has one typeface. */
export function outline(svg: string): string {
  const head = /<svg [^>]*width="(\d+(?:\.\d+)?)" height="(\d+(?:\.\d+)?)"/.exec(svg), W = head ? Number(head[1]) : 1e9;
  const boxes: Box[] = [...svg.matchAll(/<rect\b[^>]*>/g)].map((m) => attrsOf(m[0])).filter((a) => a.width && a.height && !/^url\(#(?:bg|gr)\)$/.test(a.fill ?? "")).map((a) => ({ x: Number(a.x ?? 0), y: Number(a.y ?? 0), w: Number(a.width), h: Number(a.height) }));
  const defs = new Map<string, { id: string; d: string }>();
  const letter = (cut: Cut, g: Glyph) => {
    const d = shape(cut, g), key = `${cut}${g.id}`;
    if (!d) return null;
    let e = defs.get(key);
    if (!e) defs.set(key, (e = { id: `${cut[0]}${defs.size.toString(36)}`, d }));
    return e.id;
  };
  const body = svg.replace(/<text\b([^>]*)>([\s\S]*?)<\/text>/g, (_, raw: string, inner: string) => {
    const a = attrsOf(` ${raw}`), size = Number(a["font-size"] ?? 14), spaced = Number(a["letter-spacing"] ?? 0) > 0;
    const parts = inner.split(/(<tspan\b[^>]*>[\s\S]*?<\/tspan>)/).filter(Boolean).map((p) => {
      const t = /^<tspan\b([^>]*)>([\s\S]*)<\/tspan>$/.exec(p), b: Record<string, string | undefined> = { ...a, dx: "0", ...(t ? attrsOf(` ${t[1]}`) : {}) }, said = decode(t ? t[2]! : p);
      const sz = Number(b["font-size"] ?? size), wt = Number(b["font-weight"] ?? 400), code = /monospace/.test(b["font-family"] ?? "") || /\bm\b/.test(b.class ?? "");
      const cut: Cut = sz >= 21 && wt >= 700 ? "display" : code ? (wt >= 800 ? "strong" : "text") : wt >= 560 ? "strong" : "text";
      return { text: spaced ? calm(said) : said, size: sz, cut, fill: b.fill ?? "#000", dx: Number(b.dx ?? 0) };
    });
    const x = Number(a.x ?? 0), y = Number(a.y ?? 0), anchor = a["text-anchor"] ?? "start";
    const lines = parts.map((p) => ({ ...p, ...set(p.text, p.cut) }));
    const full = lines.reduce((s, l) => s + l.dx + (l.w * l.size) / 1000, 0);
    // The room there is: to the right edge (or the left, or both) of the smallest box the baseline stands in.
    const box = boxes.filter((b) => x >= b.x - 0.5 && x <= b.x + b.w + 0.5 && y >= b.y && y <= b.y + b.h + 1 && b.w > 24 && b.h > 14).sort((p, q) => p.w * p.h - q.w * q.h)[0] ?? { x: 0, y: 0, w: W, h: 0 };
    const pad = Math.min(12, box.w * 0.06), right = box.x + box.w - pad - x, left = x - box.x - pad;
    const room = anchor === "end" ? left : anchor === "middle" ? 2 * Math.min(left, right) : right;
    const fit = Math.min(1, room / full);
    if (fit < TIGHTEST) throw new Error(`"${parts.map((p) => p.text).join("")}" is ${Math.round(full)} wide and has room for ${Math.round(room)}: shorten it`);
    let at = x - (anchor === "middle" ? (full * fit) / 2 : anchor === "end" ? full * fit : 0);
    const kept = Object.entries(a).filter(([k]) => ["class", "opacity", "style", "transform"].includes(k) && !(k === "class" && a[k] === "m")).map(([k, v]) => ` ${k}="${v}"`).join("");
    const said = encode(parts.map((p) => p.text).join(""));
    const drawn = lines.map((l) => {
      at += l.dx * fit;
      const k = (l.size * fit) / 1000, uses = l.at.map(({ g, x: gx }) => { const id = letter(l.cut, g); return id ? `<use href="#${id}"${gx ? ` x="${gx}"` : ""}/>` : ""; }).join("");
      const g = `<g fill="${l.fill}" transform="translate(${n2(at)} ${n2(y)})scale(${n4(k)})">${uses}</g>`;
      at += l.w * k;
      return g;
    });
    // Moving words keep their class on a group of their own: a CSS transform would replace the one that places them.
    return kept || drawn.length > 1 ? `<g${kept} aria-label="${said}">${drawn.join("")}</g>` : drawn[0]!.replace("<g ", `<g aria-label="${said}" `);
  });
  if (!defs.size) return body;
  const glyphs = [...defs.values()].map((e) => `<path id="${e.id}" d="${e.d}"/>`).join("");
  return body.includes("</defs>") ? body.replace("</defs>", () => `${glyphs}</defs>`) : body.replace(/^<svg [^>]*>/, (open) => `${open}\n<defs>${glyphs}</defs>`);
}
/** What a picture says: its aria-labels and, where words are still text, the text (for the tests that read a picture). */
export const words = (svg: string): string => [...svg.matchAll(/<g[^>]* aria-label="([^"]*)"|<text\b[^>]*>([\s\S]*?)<\/text>/g)].map((m) => m[1] ?? (m[2]!.match(/[^<>]+(?=<|$)/g) ?? []).join("")).join("\n");
