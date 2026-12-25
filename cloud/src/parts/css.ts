// The portal's one stylesheet, cut where a screen's file can carry its own rules (docs/portal-parts.md). A rule goes with
// a late file only when every selector in it needs a class or id that no code outside late files names; anything else, and
// anything unsure, stays in the shell's stylesheet. The cascade does not change: where rules were taken out the stylesheet
// keeps an empty "@media all{}", and the loader puts the rules back into exactly that place, in their own order.

/** A rule taken out of the shell's stylesheet: which gap it goes back into, its order there, and its text. */
export interface LateRule { gap: number; order: number; text: string }

/** The end of the block or string that starts at `at` in a stylesheet. */
function skip(s: string, at: number): number {
  const c = s[at]!;
  if (c === '"' || c === "'") { let i = at + 1; while (i < s.length && s[i] !== c) i += s[i] === "\\" ? 2 : 1; return i + 1; }
  if (c === "/" && s[at + 1] === "*") { const e = s.indexOf("*/", at + 2); return e < 0 ? s.length : e + 2; }
  if (c === "(") { let i = at + 1; while (i < s.length && s[i] !== ")") { const x = s[i]!; i = x === '"' || x === "'" || x === "(" ? skip(s, i) : i + 1; } return i + 1; }
  let i = at + 1;
  while (i < s.length && s[i] !== "}") { const x = s[i]!; i = x === '"' || x === "'" || x === "(" || x === "{" || (x === "/" && s[i + 1] === "*") ? skip(s, i) : i + 1; }
  return i + 1;
}

/** The items of a stylesheet, or of a group's body: a rule or an at-rule each, comments left out. */
export function itemsOf(css: string): { head: string; body: string | null }[] {
  const out: { head: string; body: string | null }[] = [];
  let i = 0, head = "";
  while (i < css.length) {
    const c = css[i]!;
    if (c === "/" && css[i + 1] === "*") { i = skip(css, i); continue; }
    if (c === "{") { const e = skip(css, i); out.push({ head: head.trim(), body: css.slice(i + 1, e - 1) }); head = ""; i = e; continue; }
    if (c === ";" ) { if (head.trim()) out.push({ head: head.trim(), body: null }); head = ""; i++; continue; }
    if (c === '"' || c === "'" || c === "(") { const e = skip(css, i); head += css.slice(i, e); i = e; continue; }
    head += c; i++;
  }
  return out;
}

/** The selectors of a rule, split at the commas outside brackets. */
function selectorsOf(head: string): string[] {
  const out: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i < head.length; i++) {
    const c = head[i]!;
    if (c === "(" || c === "[") depth++; else if (c === ")" || c === "]") depth--;
    else if (c === "," && !depth) { out.push(head.slice(from, i)); from = i + 1; }
  }
  return [...out, head.slice(from)];
}
/** The classes and ids a selector cannot match without: those outside :is(), :not(), :has() and [attributes]. */
function needed(selector: string): string[] {
  let s = selector;
  for (let was = ""; was !== s;) { was = s; s = s.replace(/\([^()]*\)/g, "").replace(/\[[^\][]*\]/g, ""); }
  return (s.match(/[.#]-?[A-Za-z_][\w-]*/g) ?? []).map((x) => x.slice(1));
}
/** A rule's text with its white space at the least; strings keep theirs. */
const tight = (s: string): string => s.replace(/("[^"]*"|'[^']*')|\/\*[\s\S]*?\*\/|\s+/g, (_m, q: string | undefined) => q ?? " ").trim();

/** A rule's declarations without the white space nobody reads, strings and addresses untouched. */
const tightBody = (s: string): string => tight(s).replace(/("[^"]*"|'[^']*'|url\([^)]*\))|\s*([;,{}])\s*|(?<=^|[;{])([\w-]+)\s*:\s*/g, (_m, q: string | undefined, c: string | undefined, name: string | undefined) => q ?? c ?? `${name!}:`).replace(/(?<=^|[;{])([\w-]+)\s*:\s+/g, "$1:").replace(/;$/, "");

export interface CssSplit { shell: string; late: Map<string, LateRule[]>; rules: number }

/**
 * `home`: for a class or id, the late files whose code names it, or null when the shell may need it (it names it, or
 * nobody does by its whole name). `unused`: whether nothing has this class any more (./unusedCss.ts); its selectors go.
 */
export function splitCss(css: string, home: (name: string) => readonly string[] | null, unused: (name: string) => boolean = () => false): CssSplit {
  const late = new Map<string, LateRule[]>();
  let gap = -1, order = 0, open = false, rules = 0;
  const homesOf = (head: string): string[] | null => {
    const files = new Set<string>();
    for (const sel of selectorsOf(head)) {
      let best: readonly string[] | null = null;
      for (const n of needed(sel)) { const h = home(n); if (h && (!best || h.length < best.length)) best = h; }
      if (!best) return null;
      for (const f of best) files.add(f);
    }
    return [...files];
  };
  const walk = (list: { head: string; body: string | null }[], wrap: (s: string) => string, group: boolean): string => {
    const kept: string[] = [];
    let run: string[] = [];
    // A group (@media …) is closed before a rule taken out of it and opened again after it, so the order stays exact.
    const close = () => { if (run.length) kept.push(group ? wrap(run.join("")) : run.join("")); run = []; };
    for (const it of list) {
      if (it.body !== null && /^@(?:media|supports|container)\b/.test(it.head)) {
        close();
        const inner = walk(itemsOf(it.body), (s) => wrap(`${tight(it.head)}{${s}}`), true);
        if (inner) { kept.push(inner); }
        continue;
      }
      rules++;
      if (it.body !== null && !it.head.startsWith("@")) {
        const all = selectorsOf(it.head), left = all.filter((x) => !needed(x).some(unused));
        if (!left.length) continue;
        if (left.length < all.length) it.head = left.join(",").trim();
      }
      const homes = it.body !== null && !it.head.startsWith("@") ? homesOf(it.head) : null;
      const text = it.body === null ? `${tight(it.head)};` : `${tight(it.head)}{${tightBody(it.body)}}`;
      if (!homes) { open = false; run.push(text); continue; }
      close();
      if (!open) { kept.push("@media all{}"); gap++; open = true; order = 0; }
      const r = { gap, order: order++, text: wrap(text) };
      for (const f of homes) { const own = late.get(f); if (own) own.push(r); else late.set(f, [r]); }
    }
    close();
    return kept.join("");
  };
  const shell = walk(itemsOf(css), (s) => s, false);
  return { shell, late, rules };
}
