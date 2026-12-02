// Helpers for the tests of the documentation (2 Dec 2026, the owner: "a small wording change in a doc breaks CI"). A doc
// test checks what a sentence is there to guarantee, not the sentence: a figure equals its record, a link resolves, an
// honesty label sits in its section, a block comes before or after another, a heading exists by its anchor. These
// helpers find the block by what it is (a prefix, a link, an anchor), never by its line number. How to use them:
// test/README-docs-tests.md.
import { existsSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** Whether a repository path exists (a file or a directory), "/" on every platform. */
export const repoHas = (p: string): boolean => existsSync(`${ROOT}${p}`);

/** The index of the first non-blank line after line `i`, or -1. */
export function nextNonBlank(lines: readonly string[], i: number): number {
  for (let j = i + 1; j < lines.length; j++) if (lines[j]!.trim() !== "") return j;
  return -1;
}

/** The index of the line that is exactly `line`, failing loudly (with the line) when it is not there or not unique. */
export function lineOf(lines: readonly string[], line: string): number {
  const at = lines.indexOf(line);
  if (at < 0) throw new Error(`no line is exactly: ${line.slice(0, 120)}`);
  if (lines.indexOf(line, at + 1) >= 0) throw new Error(`more than one line is exactly: ${line.slice(0, 120)}`);
  return at;
}

/** The index of the one line that starts with `prefix`, failing loudly when there is none or more than one. */
export function lineStarting(lines: readonly string[], prefix: string): number {
  const all = lines.flatMap((l, i) => (l.startsWith(prefix) ? [i] : []));
  if (all.length !== 1) throw new Error(`${all.length} lines start with: ${prefix.slice(0, 120)}`);
  return all[0]!;
}

/** Whether the indices are strictly increasing, each found (>= 0): the blocks come in this order, whatever lies between. */
export const inOrder = (idx: readonly number[]): boolean => idx.every((x, i) => x >= 0 && (i === 0 || x > idx[i - 1]!));

/** A page's centred top: the lines from its first `<div align="center">` to the `</div>` that closes it (a `<div>`
 * nested inside it, such as the README's left-aligned text contents, closes before it does). */
export function centredTop(lines: readonly string[]): { start: number; end: number } {
  const start = lines.indexOf('<div align="center">');
  let end = -1;
  for (let j = start + 1, depth = 1; start >= 0 && j < lines.length; j++) {
    depth += (lines[j]!.match(/<div[\s>]/g) ?? []).length - (lines[j]!.match(/<\/div>/g) ?? []).length;
    if (depth === 0) { end = j; break; }
  }
  if (start < 0 || end < 0) throw new Error("no centred top");
  return { start, end };
}

/** A Markdown table's lines from its header row: the header, the rule and every body row after them. */
export function tableFrom(lines: readonly string[], headerAt: number): string[] {
  const out: string[] = [];
  for (let j = headerAt; j < lines.length && lines[j]!.startsWith("|"); j++) out.push(lines[j]!);
  return out;
}

/** The text of a section: from its heading line (exact) to the next heading of the same or a higher level. */
export function sectionOf(md: string, heading: string): string {
  const lines = md.split("\n");
  const at = lineOf(lines, heading);
  const level = /^#+/.exec(heading)![0].length;
  let end = lines.length;
  for (let j = at + 1; j < lines.length; j++) {
    const h = /^(#+) /.exec(lines[j]!);
    if (h && h[1]!.length <= level) { end = j; break; }
  }
  return lines.slice(at, end).join("\n");
}

/** One badge on a line: its alt text (its name), its image and its link. */
export interface Badge { name: string; img: string; href: string }

/** Every linked badge on a line, `[![name](img)](href)`, in the order written. */
export const badgesOn = (line: string): Badge[] =>
  [...line.matchAll(/\[!\[([^\]]+)\]\(([^)]+)\)\]\(([^)]+)\)/g)].map((m) => ({ name: m[1]!, img: m[2]!, href: m[3]! }));

/** The one badge on a line with this name, failing loudly when it is missing. */
export function badgeNamed(line: string, name: string): Badge {
  const b = badgesOn(line).find((x) => x.name === name);
  if (!b) throw new Error(`no badge named ${name}`);
  return b;
}

/** A shields.io static badge's label, message and colour, decoded as shields reads its path ("label-message-colour"). */
export function shieldsText(img: string): { label: string; message: string; colour: string } {
  const path = /img\.shields\.io\/badge\/([^?)]+)/.exec(img)?.[1];
  if (!path) throw new Error(`not a static shields.io badge: ${img}`);
  // Shields reads "--" as "-", "__" as "_" and "_" as a space: split on the single hyphens, then undo each.
  const parts = path.split(/(?<!-)-(?!-)/).map((p) => decodeURIComponent(p.replace(/--/g, "-").split("__").map((w) => w.replace(/_/g, " ")).join("_")));
  return parts.length >= 3 ? { label: parts[0]!, message: parts[1]!, colour: parts[2]! } : { label: "", message: parts[0]!, colour: parts[1] ?? "" };
}

/** GitHub's heading anchors in a Markdown file, plus explicit `<a id>`/`<a name>` targets (as test/docs-look.test.ts computes them). */
export function anchorsOf(md: string): Set<string> {
  const out = new Set<string>(), seen = new Map<string, number>();
  for (const line of md.replace(/^(```|~~~)[\s\S]*?^\1/gm, "").split("\n")) {
    const h = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      let plain = h[1]!.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1"), before: string;
      do { before = plain; plain = plain.replace(/<[^>]*>/g, ""); } while (plain !== before);
      plain = plain.replace(/[<>*`]/g, "");
      const base = plain.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
      const k = seen.get(base) ?? 0;
      seen.set(base, k + 1);
      out.add(k ? `${base}-${k}` : base);
    }
    for (const m of line.matchAll(/<a\s+(?:id|name)="([^"]+)"/g)) out.add(m[1]!);
  }
  return out;
}

/**
 * Whether a link written in `fromFile` resolves: an external URL counts as resolving (no network here); a relative path
 * must exist, and its #anchor must be a heading of the Markdown file it names (or of `fromFile`, for "#anchor" alone).
 * `read` reads a repository path.
 */
export function linkResolves(fromFile: string, target: string, read: (p: string) => string): boolean {
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//")) return true;
  const [raw, anchor] = target.split("#", 2) as [string, string | undefined];
  const dest = raw ? posix.join(posix.dirname(fromFile), decodeURIComponent(raw)) : fromFile;
  if (!repoHas(dest)) return false;
  if (!anchor || !dest.endsWith(".md")) return true;
  return anchorsOf(read(dest)).has(decodeURIComponent(anchor).toLowerCase());
}
