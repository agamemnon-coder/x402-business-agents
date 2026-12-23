// A public page as Markdown, for AI agents that ask for it (21 Dec 2026; the negotiation is src/lib/acceptMarkdown.ts,
// the Worker answers it in worker/src/core.ts). Built once, when the bundle is built (src/relay/assets.ts), from the
// page the site serves: its <main> only (no header, menu, footer, script, style or drawing), headings, paragraphs,
// lists, tables, quotes, code and links, every link absolute. The site's pages come from many renderers, so this reads
// the site's own markup (a small, tolerant parser for HTML the site itself writes), not arbitrary HTML from elsewhere.
// No HTML tag is left in the output: a "<" in the text is escaped outside code.

type El = { tag: string; attrs: Record<string, string>; kids: Node[] };
type Node = El | string;

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const RAW = new Set(["script", "style", "textarea", "title"]);
/** Never content: code, styles, drawings, controls, forms and the site's chrome. */
const SKIP = new Set(["script", "style", "svg", "canvas", "template", "button", "select", "textarea", "input", "iframe", "nav", "form", "dialog", "img", "picture", "video", "audio", "object", "head", "title", "label", "output"]);
const BLOCK = new Set(["address", "article", "aside", "blockquote", "details", "dialog", "dd", "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup", "hr", "li", "main", "noscript", "ol", "p", "pre", "section", "summary", "table", "tbody", "thead", "tfoot", "tr", "td", "th", "ul", "body", "html", "caption"]);

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", middot: "·", rarr: "→", larr: "←", hellip: "…", mdash: "—", ndash: "–", times: "×", euro: "€", copy: "©" };
export const decodeEntities = (s: string): string => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
  return ENT[e.toLowerCase()] ?? m;
});

/** Small letters for A to Z only, so every place in the text stays where it was ("İ".toLowerCase() is two characters). */
export const asciiLower = (s: string): string => s.replace(/[A-Z]+/g, (x) => x.toLowerCase());

function attrsOf(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) out[m[1]!.toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  return out;
}

/** The site's markup as a tree: tolerant of an unclosed element (closed by its parent's end tag). */
export function parseHtml(html: string): El {
  const root: El = { tag: "#root", attrs: {}, kids: [] };
  const stack: El[] = [root];
  const lower = asciiLower(html);
  const re = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  let at = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m.index > at) stack.at(-1)!.kids.push(html.slice(at, m.index));
    at = re.lastIndex;
    if (m[1]) {
      const tag = m[1].toLowerCase(), i = stack.map((e) => e.tag).lastIndexOf(tag);
      if (i > 0) stack.length = i;
    } else if (m[2]) {
      const tag = m[2].toLowerCase(), rawAttrs = m[3] ?? "";
      const el: El = { tag, attrs: attrsOf(rawAttrs), kids: [] };
      stack.at(-1)!.kids.push(el);
      if (RAW.has(tag)) {
        const end = lower.indexOf(`</${tag}`, at);
        const stop = end < 0 ? html.length : end;
        el.kids.push(html.slice(at, stop));
        const close = html.indexOf(">", stop);
        at = close < 0 ? html.length : close + 1;
        re.lastIndex = at;
      } else if (!VOID.has(tag) && !/\/\s*$/.test(rawAttrs)) stack.push(el);
    }
  }
  if (at < html.length) stack.at(-1)!.kids.push(html.slice(at));
  return root;
}

const isEl = (n: Node): n is El => typeof n !== "string";
const hidden = (e: El) => SKIP.has(e.tag) || "hidden" in e.attrs || e.attrs["aria-hidden"] === "true";
function find(e: El, tag: string): El | null {
  for (const k of e.kids) if (isEl(k)) { if (k.tag === tag) return k; const f = find(k, tag); if (f) return f; }
  return null;
}
const textOf = (n: Node): string => (isEl(n) ? (hidden(n) ? "" : n.kids.map(textOf).join("")) : decodeEntities(n));
const squash = (s: string) => s.replace(/\s+/g, " ").trim();
/** "<" outside code would read as HTML to a Markdown reader: escaped; a "|" inside a table cell too. */
const escText = (s: string) => s.replace(/\\/g, "\\\\").replace(/</g, "\\<");
/** A backslash before each of `chars` in text escText has already escaped (its backslashes are doubled there). */
const escMore = (s: string, chars: RegExp) => s.replace(chars, (c) => `\\${c}`);

interface Ctx { url: string }

function href(raw: string, ctx: Ctx): string | null {
  const h = raw.trim();
  if (!h || /^(javascript|data):/i.test(h)) return null;
  if (/^mailto:/i.test(h)) return h;
  try { const u = new URL(h, ctx.url); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; }
}

function inline(n: Node, ctx: Ctx): string {
  if (!isEl(n)) return escText(decodeEntities(n));
  if (hidden(n)) return "";
  const inner = () => joinAll(n.kids, (k) => inline(k, ctx));
  switch (n.tag) {
    case "br": return " ";
    case "a": {
      const t = squash(inner()), to = href(n.attrs.href ?? "", ctx);
      if (!t || !to) return t;
      const link = (label: string) => `[${escMore(label, /[[\]]/g)}](${to.replace(/[()\s]/g, encodeURIComponent)})`;
      // A whole card that is one link reads as its bold name, linked, then its text: not as one long link.
      const card = /^\*\*([^*]+)\*\* (.{40,})$/.exec(t);
      return card ? `${link(card[1]!)}: ${card[2]!}` : link(t);
    }
    case "strong": case "b": { const t = squash(inner()); return t ? `**${t}**` : ""; }
    case "em": case "i": { const t = squash(inner()); return t ? `*${t}*` : ""; }
    case "code": case "kbd": case "samp": { const t = squash(textOf(n)); return t ? (t.includes("`") ? `\`\` ${t} \`\`` : `\`${t}\``) : ""; }
    default: return inner();
  }
}

/**
 * Two pieces side by side. At an element's edge, a word, a bold figure or a link that touches the next ("**262**checks",
 * "…)[…", "supplier€484") gets a space between them, as the page's layout shows them apart; punctuation after an element stays put.
 */
const join = (a: string, b: string, edge = true) => (edge && /[\p{L}\p{N}*)\]`]/u.test(a.slice(-1)) && /[\p{L}\p{N}*[`€$£]/u.test(b.slice(0, 1)) ? `${a} ${b}` : a + b);
const joinAll = (kids: Node[], f: (k: Node) => string) => kids.reduce<[string, boolean]>(([acc, prevEl], k) => [join(acc, f(k), prevEl || isEl(k)), isEl(k)], ["", false])[0];

/** A block element (or a run of inline content) as Markdown blocks, in order. */
function blocks(e: El, ctx: Ctx, depth = 0): string[] {
  const out: string[] = [];
  let run = "", lastEl = false;
  const flush = () => { const t = squash(run); if (t) out.push(t); run = ""; lastEl = false; };
  for (const k of e.kids) {
    if (!isEl(k)) { run = join(run, inline(k, ctx), lastEl); lastEl = false; continue; }
    if (hidden(k)) continue;
    if (!BLOCK.has(k.tag)) { run = join(run, inline(k, ctx)); lastEl = true; continue; }
    flush();
    out.push(...block(k, ctx, depth));
  }
  flush();
  return out;
}

function list(e: El, ctx: Ctx, depth: number): string[] {
  const items: string[] = [];
  let i = 0;
  for (const li of e.kids.filter(isEl).filter((k) => k.tag === "li" && !hidden(k))) {
    i++;
    const own: El = { ...li, kids: li.kids.filter((k) => !(isEl(k) && (k.tag === "ul" || k.tag === "ol"))) };
    // A heading inside an item (a card's title) reads as its bold lead.
    const text = squash(blocks(own, ctx, depth + 1).map((b) => b.replace(/^#{1,6} (.*)$/, "**$1**")).join(" "));
    const pad = "  ".repeat(depth), mark = e.tag === "ol" ? `${i}.` : "-";
    if (text) items.push(`${pad}${mark} ${text}`);
    for (const sub of li.kids.filter(isEl).filter((k) => k.tag === "ul" || k.tag === "ol")) items.push(...list(sub, ctx, depth + 1));
  }
  return items.length ? [items.join("\n")] : [];
}

function table(e: El, ctx: Ctx): string[] {
  const rows: string[][] = [];
  const walk = (n: El) => { for (const k of n.kids) if (isEl(k) && !hidden(k)) { if (k.tag === "tr") rows.push(k.kids.filter(isEl).filter((c) => c.tag === "td" || c.tag === "th").map((c) => escMore(squash(blocks(c, ctx).join(" ")), /\|/g))); else walk(k); } };
  walk(e);
  const width = Math.max(0, ...rows.map((r) => r.length));
  if (!width) return [];
  const pad = (r: string[]) => `| ${[...r, ...Array(width - r.length).fill("")].join(" | ")} |`;
  return [[pad(rows[0]!), `|${" --- |".repeat(width)}`, ...rows.slice(1).map(pad)].join("\n")];
}

function block(e: El, ctx: Ctx, depth: number): string[] {
  const h = /^h([1-6])$/.exec(e.tag);
  if (h) { const t = squash(e.kids.map((k) => inline(k, ctx)).join("")); return t ? [`${"#".repeat(Math.min(6, Number(h[1]) + 1))} ${t}`] : []; }
  switch (e.tag) {
    case "ul": case "ol": return list(e, ctx, depth);
    case "table": return table(e, ctx);
    case "pre": { const t = textOf(e).replace(/^\n+|\s+$/g, ""); return t ? [`\`\`\`\n${t.replace(/```/g, "ˋˋˋ")}\n\`\`\``] : []; }
    case "blockquote": return blocks(e, ctx, depth).map((b) => b.split("\n").map((l) => `> ${l}`).join("\n"));
    case "hr": return ["---"];
    case "summary": { const t = squash(blocks(e, ctx, depth).join(" ")); return t ? [`**${t.replace(/\*\*/g, "")}**`] : []; }
    case "dl": {
      const out: string[] = [];
      let term = "";
      for (const k of e.kids.filter(isEl)) {
        if (hidden(k)) continue;
        const kids = k.tag === "div" ? k.kids.filter(isEl) : [k];
        for (const c of kids) {
          if (c.tag === "dt") term = squash(blocks(c, ctx).join(" "));
          else if (c.tag === "dd") { const d = squash(blocks(c, ctx).join(" ")); if (d || term) out.push(`- ${term ? `**${term}**: ` : ""}${d}`); term = ""; }
        }
      }
      return out.length ? [out.join("\n")] : [];
    }
    default: return blocks(e, ctx, depth);
  }
}

/**
 * The page as Markdown: its title as the one "#" heading, its description, its address, then its <main> (the page's own
 * headings one level down). `url` is the page's address, against which every link is made absolute.
 */
export function htmlToMarkdown(html: string, o: { url: string; title?: string; description?: string }): string {
  const tree = parseHtml(html);
  const head = find(tree, "head");
  const t = head ? find(head, "title") : null;
  const title = o.title ?? squash(t ? decodeEntities(t.kids.filter((k): k is string => typeof k === "string").join("")) : "");
  const description = o.description ?? (head ? (findMeta(head, "description") ?? "") : "");
  const main = find(tree, "main") ?? find(tree, "body") ?? tree;
  const ctx: Ctx = { url: o.url };
  const body = blocks(main, ctx).join("\n\n");
  return `${[title ? `# ${escText(title)}` : "", description ? escText(description) : "", `Source: ${o.url}`, body].filter(Boolean).join("\n\n")}\n`;
}

function findMeta(e: El, name: string): string | null {
  for (const k of e.kids) if (isEl(k)) { if (k.tag === "meta" && k.attrs.name === name) return k.attrs.content ?? null; const f = findMeta(k, name); if (f !== null) return f; }
  return null;
}
