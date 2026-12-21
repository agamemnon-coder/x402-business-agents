// The small Markdown reader behind the legal pages (src/redesign/legal.ts, 21 Dec 2026): the compliance records and the
// contract templates are Markdown in docs/, and the site shows them as they are written. Only what those files use:
// headings, paragraphs, lists (numbered and bulleted, with lazy continuation lines), tables, quotes, code fences, and
// inline **bold**, *italic*, `code` and [links](...). Every word is escaped before any markup is added; a relative link
// goes to the file on GitHub (or to a page of this site, by `siteLinks`), so no page links to a file it does not serve.

import { REPO_BLOB } from "./metalStory.js";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** GitHub's anchor for a heading: lower case, punctuation dropped, spaces to hyphens. */
export const slug = (heading: string) => heading.toLowerCase().replace(/[`*_]/g, "").replace(/[^a-z0-9 -]/g, "").trim().replace(/ /g, "-");

/** Where a relative link in `docPath` points: a page of this site when `siteLinks` names the file, else the file on GitHub. */
export function resolveHref(href: string, docPath: string, siteLinks: Readonly<Record<string, string>> = {}): string {
  if (/^(https?:|mailto:|#)/.test(href)) return href;
  const [file, anchor = ""] = href.split("#") as [string, string?];
  const parts = docPath.split("/").slice(0, -1);
  for (const seg of file.split("/")) { if (seg === "..") parts.pop(); else if (seg !== "." && seg) parts.push(seg); }
  const path = parts.join("/");
  const site = siteLinks[path];
  if (site) return `${site}${anchor ? `#${anchor}` : ""}`;
  return `${REPO_BLOB}${path}${anchor ? `#${anchor}` : ""}`;
}

/** One line of Markdown as HTML: escaped, then code, links, bold and italic. */
export function mdInline(text: string, docPath: string, siteLinks: Readonly<Record<string, string>> = {}): string {
  const codes: string[] = [];
  let s = text.replace(/`([^`]+)`/g, (_m, c: string) => `\uE000${codes.push(c) - 1}\uE000`);
  s = esc(s);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, href: string) => {
    const to = resolveHref(href.replace(/&amp;/g, "&"), docPath, siteLinks);
    const out = /^https?:/.test(to);
    return `<a class="pf" href="${esc(to)}"${out ? ' target="_blank" rel="noopener"' : ""}>${label}${out ? " ↗" : ""}</a>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?![*\w])/g, "$1<em>$2</em>");
  return s.replace(/\uE000(\d+)\uE000/g, (_m, i: string) => `<code>${esc(codes[Number(i)]!)}</code>`);
}

/** The cells of a Markdown table row. */
export const cells = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));

/** The body of a section: from its heading (exact text after the hashes) to the next heading of the same or a higher level. */
export function section(md: string, heading: string): string {
  const lines = md.split("\n");
  const at = lines.findIndex((l) => /^#{1,6} /.test(l) && l.replace(/^#+ /, "").trim() === heading);
  if (at < 0) throw new Error(`no section "${heading}"`);
  const level = /^#+/.exec(lines[at]!)![0].length;
  const end = lines.findIndex((l, i) => i > at && /^#{1,6} /.test(l) && /^#+/.exec(l)![0].length <= level);
  return lines.slice(at + 1, end < 0 ? undefined : end).join("\n");
}

/** The first table of a section: its header and rows, as raw Markdown cells. */
export function sectionTable(md: string, heading: string): { head: string[]; rows: string[][] } {
  const lines = section(md, heading).split("\n");
  const at = lines.findIndex((l) => l.trim().startsWith("|"));
  if (at < 0) throw new Error(`no table under "${heading}"`);
  const block: string[] = [];
  for (let i = at; i < lines.length && lines[i]!.trim().startsWith("|"); i++) block.push(lines[i]!);
  return { head: cells(block[0]!), rows: block.slice(2).map(cells) };
}

/** The text without HTML comments, removed until none is left (a comment cut out cannot leave a new one behind). */
function withoutComments(md: string): string {
  for (let s = md; ;) { const t = s.replace(/<!--[\s\S]*?-->/g, ""); if (t === s) return t; s = t; }
}

/** A Markdown block (several sections, say) as HTML. Headings get GitHub's anchors as ids, so in-page links still work. */
export function mdToHtml(md: string, docPath: string, siteLinks: Readonly<Record<string, string>> = {}): string {
  const inline = (t: string) => mdInline(t, docPath, siteLinks);
  const lines = withoutComments(md).split("\n");
  const out: string[] = [];
  let para: string[] = [];
  let list: { tag: "ol" | "ul"; items: string[] } | null = null;
  const flushPara = () => { if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`); para = []; };
  const flushList = () => { if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join("")}</${list.tag}>`); list = null; };
  const flush = () => { flushPara(); flushList(); };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const t = line.trim();
    if (!t) { flush(); continue; }
    const h = /^(#{2,4}) (.+)$/.exec(t);
    if (h) { flush(); const n = Math.min(h[1]!.length, 4); out.push(`<h${n} id="${esc(slug(h[2]!))}">${inline(h[2]!)}</h${n}>`); continue; }
    if (t.startsWith("```")) {
      flush();
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i]!.trim().startsWith("```"); i++) code.push(lines[i]!);
      out.push(`<pre class="lg-pre"><code>${esc(code.join("\n"))}</code></pre>`);
      continue;
    }
    if (t.startsWith("|")) {
      flush();
      const block: string[] = [];
      for (; i < lines.length && lines[i]!.trim().startsWith("|"); i++) block.push(lines[i]!);
      i--;
      const head = cells(block[0]!), rows = block.slice(2).map(cells);
      const th = head.some((c) => c) ? `<thead><tr>${head.map((c) => `<th scope="col">${inline(c)}</th>`).join("")}</tr></thead>` : "";
      out.push(`<div class="lg-tw"><table class="sk-table lg-t">${th}<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (t.startsWith(">")) {
      flush();
      const quote: string[] = [];
      for (; i < lines.length && lines[i]!.trim().startsWith(">"); i++) quote.push(lines[i]!.trim().replace(/^>\s?/, "").replace(/^\[!(NOTE|IMPORTANT|WARNING|TIP|CAUTION)\]$/, ""));
      i--;
      out.push(`<aside class="lg-note"><p>${inline(quote.filter(Boolean).join(" "))}</p></aside>`);
      continue;
    }
    const item = /^(\d+\.|[-*]) (.+)$/.exec(t);
    if (item) {
      flushPara();
      const tag = /\d/.test(item[1]!) ? "ol" : "ul";
      if (list && list.tag !== tag) flushList();
      if (!list) list = { tag, items: [] };
      list.items.push(item[2]!);
      continue;
    }
    if (list) { list.items[list.items.length - 1] += ` ${t}`; continue; }
    para.push(t);
  }
  flush();
  return out.join("\n");
}
