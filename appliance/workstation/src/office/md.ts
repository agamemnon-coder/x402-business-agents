/**
 * Purser Office's Markdown, for docs and slides exported as HTML: a small, closed subset (headings, paragraphs, lists,
 * quotes, code, bold, italic, inline code, horizontal rules, simple tables). Every piece of text is escaped first; no raw
 * HTML passes, no image or link is fetched (a link is written as its text and its address, not as an anchor), so an
 * exported file loads nothing and runs nothing.
 */
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function inline(s: string): string {
  let t = esc(s);
  t = t.replace(/`([^`]+)`/g, "<code>$1</code>");
  t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");
  // An image is named, never fetched; [text](address) becomes "text (address)": nothing to click, nothing to fetch.
  t = t.replace(/!\[([^\]]*)\]\([^)]*\)/g, "[image: $1]");
  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, "$1 <span class=\"addr\">($2)</span>");
  return t;
}

/** Markdown to HTML fragments, every text escaped. */
export function mdToHtml(md: string): string {
  const lines = md.replace(/\r\n?/g, "\n").split("\n"), out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i]!;
    if (/^```/.test(l)) { const buf: string[] = []; i++; while (i < lines.length && !/^```/.test(lines[i]!)) buf.push(lines[i++]!); i++; out.push(`<pre><code>${esc(buf.join("\n"))}</code></pre>`); continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(l); if (h) { out.push(`<h${h[1]!.length}>${inline(h[2]!)}</h${h[1]!.length}>`); i++; continue; }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) { out.push("<hr>"); i++; continue; }
    if (/^>\s?/.test(l)) { const buf: string[] = []; while (i < lines.length && /^>\s?/.test(lines[i]!)) buf.push(lines[i++]!.replace(/^>\s?/, "")); out.push(`<blockquote>${inline(buf.join(" "))}</blockquote>`); continue; }
    if (/^\s*[-*]\s+/.test(l)) { const buf: string[] = []; while (i < lines.length && /^\s*[-*]\s+/.test(lines[i]!)) buf.push(`<li>${inline(lines[i++]!.replace(/^\s*[-*]\s+/, ""))}</li>`); out.push(`<ul>${buf.join("")}</ul>`); continue; }
    if (/^\s*\d+[.)]\s+/.test(l)) { const buf: string[] = []; while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i]!)) buf.push(`<li>${inline(lines[i++]!.replace(/^\s*\d+[.)]\s+/, ""))}</li>`); out.push(`<ol>${buf.join("")}</ol>`); continue; }
    if (/^\|.*\|\s*$/.test(l)) { const rows: string[][] = []; while (i < lines.length && /^\|.*\|\s*$/.test(lines[i]!)) { const cells = lines[i++]!.trim().slice(1, -1).split("|").map((c) => c.trim()); if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells); } out.push(`<table>${rows.map((r, k) => `<tr>${r.map((c) => k === 0 ? `<th>${inline(c)}</th>` : `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</table>`); continue; }
    if (!l.trim()) { i++; continue; }
    const buf: string[] = []; while (i < lines.length && lines[i]!.trim() && !/^(#{1,4}\s|```|>|\s*[-*]\s|\s*\d+[.)]\s|\|)/.test(lines[i]!)) buf.push(lines[i++]!);
    out.push(`<p>${inline(buf.join(" "))}</p>`);
  }
  return out.join("\n");
}

/** A standalone page with a strict CSP of its own: no script, no fetch, no external anything. */
export function htmlPage(title: string, body: string, css: string): string {
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">\n<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'">\n<title>${esc(title)}</title><style>${css}</style></head><body>\n${body}\n</body></html>\n`;
}
