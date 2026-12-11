// Purser Brain's living file: a note read line by line with where each line comes from. Obsidian-compatible: a line's
// Markdown footnotes ([^1], defined as `[^1]: the source`) name its sources, a [[link]] on the line names the note it
// rests on, and a line with neither falls back to the note's own `source` (or its author). Footnote definitions and
// the frontmatter are not lines of the text. A source is shown as written, as data: it is never followed or run.

import type { Note } from "../kb.js";

export interface LivingLine { n: number; text: string; sources: string[]; from: "footnote" | "link" | "note" | "none" }

export function livingFile(note: Note): LivingLine[] {
  const body = note.body;
  const defs = new Map<string, string>();
  for (const m of body.matchAll(/^\[\^([^\]\s]{1,20})\]:\s*(.{1,300})$/gm)) defs.set(m[1]!, m[2]!.trim());
  const fallback = typeof note.frontmatter.source === "string" && note.frontmatter.source ? note.frontmatter.source
    : typeof note.frontmatter.author === "string" && note.frontmatter.author ? `written by ${note.frontmatter.author}` : null;
  const out: LivingLine[] = [];
  let inCode = false;
  body.split("\n").forEach((raw, i) => {
    if (/^```/.test(raw)) inCode = !inCode;
    const text = raw.trimEnd();
    if (!text.trim() || /^\[\^[^\]\s]{1,20}\]:/.test(text)) return;
    const refs = inCode ? [] : [...text.matchAll(/\[\^([^\]\s]{1,20})\](?!:)/g)].map((m) => defs.get(m[1]!)).filter((s): s is string => !!s);
    const links = inCode ? [] : [...text.matchAll(/\[\[([^\]|#\n]{1,200})(?:#[^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g)].map((m) => `[[${m[1]!.trim()}]]`);
    const from: LivingLine["from"] = refs.length ? "footnote" : links.length ? "link" : fallback ? "note" : "none";
    out.push({ n: i + 1, text: text.replace(/\[\^[^\]\s]{1,20}\](?!:)/g, "").trimEnd(), sources: refs.length ? [...new Set(refs)] : links.length ? [...new Set(links)] : fallback ? [fallback] : [], from });
  });
  return out;
}

/** How much of the note rests on a named source (footnote or link): the share the owner can check. */
export function sourced(lines: readonly LivingLine[]): number {
  return lines.length ? lines.filter((l) => l.from === "footnote" || l.from === "link").length / lines.length : 0;
}
