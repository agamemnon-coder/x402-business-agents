// The knowledge base: an Obsidian-compatible Markdown vault (plain .md files, [[wikilinks]], YAML frontmatter), so the
// owner can open the same folder in Obsidian. It lives in ~/Purser/Knowledge on the encrypted state (the home is on
// the LUKS2 root, TPM2 + PIN); the repository's docs/ are mounted read-only beside it as "repo-docs/". purser-desk
// reads it for search, backlinks and the graph, and Ask Purser answers from it with citations to the notes.
//
// Link resolution follows Obsidian's "shortest path when possible": [[name]] is the note whose file name (without .md)
// is `name`, case-insensitively; [[folder/name]] is that path; [[name|alias]] and [[name#heading]] link to `name`.
// When two notes share a name, the one at the shallowest path wins, then the alphabetically first.
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { markUntrusted, noteRefusal, type UntrustedSource } from "./kbGuard.js";
import { signNote } from "./noteSig.js";

export const DOCS_PREFIX = "repo-docs/";
const SKIP = new Set([".obsidian", ".git", ".trash", "node_modules"]);

export interface Note { path: string; title: string; frontmatter: Record<string, string | string[]>; tags: string[]; links: string[]; body: string; readOnly: boolean }

/** A small, safe frontmatter reader: `key: value`, `key: [a, b]` and `key:` followed by `- item` lines. Nothing executes. */
export function parseFrontmatter(text: string): { data: Record<string, string | string[]>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { data: {}, body: text };
  const data: Record<string, string | string[]> = {};
  let listKey: string | null = null;
  for (const line of m[1]!.split(/\r?\n/)) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && listKey) { const cur = data[listKey]; data[listKey] = [...(Array.isArray(cur) ? cur : []), unquote(item[1]!)]; continue; }
    const kv = /^([A-Za-z0-9_-]{1,40}):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const [, k, v] = kv as unknown as [string, string, string];
    if (v === "") { listKey = k; data[k] = []; continue; }
    listKey = null;
    const arr = /^\[(.*)\]$/.exec(v);
    data[k] = arr ? arr[1]!.split(",").map((x) => unquote(x.trim())).filter(Boolean) : unquote(v);
  }
  return { data, body: text.slice(m[0].length) };
}
const unquote = (s: string) => s.replace(/^["'](.*)["']$/, "$1").slice(0, 300);

/** [[target]], [[target|alias]], [[target#heading]], ![[embed]]: the target part, trimmed. Not inside code. */
export function wikilinks(body: string): string[] {
  const noCode = body.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
  return [...noCode.matchAll(/!?\[\[([^\]|#\n]{1,200})(?:#[^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g)].map((m) => m[1]!.trim()).filter(Boolean);
}

export function parseNote(path: string, text: string, readOnly = false): Note {
  const { data, body } = parseFrontmatter(text);
  const h1 = /^#\s+(.+)$/m.exec(body)?.[1]?.trim();
  const base = path.split("/").pop()!.replace(/\.md$/, "");
  const fmTags = data.tags === undefined ? [] : Array.isArray(data.tags) ? data.tags : [data.tags];
  const inline = [...body.matchAll(/(?:^|\s)#([A-Za-z][A-Za-z0-9_/-]{0,40})/g)].map((m) => m[1]!);
  const title = typeof data.title === "string" && data.title ? data.title : h1 ?? base;
  return { path, title: title.slice(0, 200), frontmatter: data, tags: [...new Set([...fmTags, ...inline].map((t) => t.replace(/^#/, "")))], links: wikilinks(body), body, readOnly };
}

export interface Index {
  notes: Map<string, Note>;
  resolve: (target: string) => string | null;
  backlinks: (path: string) => string[];
  graph: () => { nodes: { id: string; title: string; readOnly: boolean; degree: number }[]; edges: { from: string; to: string }[]; unresolved: { from: string; target: string }[] };
}

export function buildIndex(notes: readonly Note[]): Index {
  const byPath = new Map(notes.map((n) => [n.path, n]));
  const byName = new Map<string, string[]>();
  for (const n of notes) {
    const name = n.path.split("/").pop()!.replace(/\.md$/, "").toLowerCase();
    byName.set(name, [...(byName.get(name) ?? []), n.path]);
  }
  const depth = (p: string) => p.split("/").length;
  // Case-insensitive paths, first in the vault's order: a lookup instead of a scan (10,000 notes, Purser Brain).
  const byLower = new Map<string, string>();
  for (const p of byPath.keys()) if (!byLower.has(p.toLowerCase())) byLower.set(p.toLowerCase(), p);
  const resolve = (target: string): string | null => {
    const t = target.replace(/\.md$/i, "").replace(/^\/+/, "");
    if (byPath.has(`${t}.md`)) return `${t}.md`;
    const lower = t.toLowerCase();
    const exact = byLower.get(`${lower}.md`);
    if (exact) return exact;
    if (t.includes("/")) {
      const tail = [...byPath.keys()].filter((p) => p.toLowerCase().endsWith(`/${lower}.md`));
      return tail.sort((a, b) => depth(a) - depth(b) || a.localeCompare(b))[0] ?? null;
    }
    const c = byName.get(lower);
    return c ? [...c].sort((a, b) => depth(a) - depth(b) || a.localeCompare(b))[0]! : null;
  };
  const edges: { from: string; to: string }[] = [];
  const unresolved: { from: string; target: string }[] = [];
  const back = new Map<string, Set<string>>();
  for (const n of notes) {
    for (const l of new Set(n.links)) {
      const to = resolve(l);
      if (!to) { unresolved.push({ from: n.path, target: l }); continue; }
      if (to === n.path) continue;
      edges.push({ from: n.path, to });
      back.set(to, (back.get(to) ?? new Set()).add(n.path));
    }
  }
  const deg = new Map<string, number>();
  for (const e of edges) { deg.set(e.from, (deg.get(e.from) ?? 0) + 1); deg.set(e.to, (deg.get(e.to) ?? 0) + 1); }
  const degree = (p: string) => deg.get(p) ?? 0;
  return {
    notes: byPath,
    resolve,
    backlinks: (p) => [...(back.get(p) ?? [])].sort(),
    graph: () => ({ nodes: notes.map((n) => ({ id: n.path, title: n.title, readOnly: n.readOnly, degree: degree(n.path) })), edges, unresolved }),
  };
}

/** Search titles, tags and text; a title hit counts most. Returns snippets around the first hit. */
export function search(ix: Index, q: string, limit = 20): { path: string; title: string; score: number; snippet: string }[] {
  const words = q.toLowerCase().split(/\s+/).filter((w) => w.length >= 2).slice(0, 8);
  if (!words.length) return [];
  const out: { path: string; title: string; score: number; snippet: string }[] = [];
  for (const n of ix.notes.values()) {
    const title = n.title.toLowerCase(), body = n.body.toLowerCase();
    let score = 0;
    for (const w of words) {
      if (title.includes(w)) score += 10;
      if (n.tags.some((t) => t.toLowerCase() === w)) score += 6;
      const hits = body.split(w).length - 1;
      score += Math.min(hits, 5);
      if (!title.includes(w) && hits === 0) { score = 0; break; }
    }
    if (score > 0) {
      const at = Math.max(0, body.indexOf(words[0]!) - 60);
      out.push({ path: n.path, title: n.title, score, snippet: n.body.slice(at, at + 180).replace(/\s+/g, " ").trim() });
    }
  }
  return out.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path)).slice(0, limit);
}

/** Read the vault and the read-only docs from disk (.md only; hidden folders skipped; at most 5000 notes, 1 MB each). */
export function loadVault(vaultDir: string, docsDir: string | null): Note[] {
  const notes: Note[] = [];
  const walk = (root: string, dir: string, prefix: string, readOnly: boolean) => {
    let names: string[];
    try { names = readdirSync(dir); } catch { return; }
    for (const name of names.sort()) {
      if (SKIP.has(name) || name.startsWith(".") || notes.length >= 5000) continue;
      const full = join(dir, name);
      let st; try { st = statSync(full); } catch { continue; }
      if (st.isDirectory()) walk(root, full, prefix, readOnly);
      else if (name.endsWith(".md") && st.size <= 1 << 20) notes.push(parseNote(prefix + relative(root, full).split(sep).join("/"), readFileSync(full, "utf8"), readOnly));
    }
  };
  walk(vaultDir, vaultDir, "", false);
  if (docsDir) walk(docsDir, docsDir, DOCS_PREFIX, true);
  return notes;
}

/**
 * Write one note (atomically). Refuses the read-only docs, absolute paths, "..", hidden folders and non-.md names, and
 * (X-591-014, ./kbGuard.ts) a note that holds a credential, a full account or card number, or personal data its
 * frontmatter does not declare.
 */
/**
 * The fields every note may carry, each with the one form it takes (X-591-027): where it came from, when, who wrote
 * it, how sure, and whether it still holds. A field is optional; one that is there must have its form, so a search or
 * an answer can trust `status: superseded` or `confidence: low` as written.
 */
export const NOTE_FIELDS: Readonly<Record<string, RegExp>> = {
  source: /^.{1,300}$/,
  date: /^\d{4}-\d{2}-\d{2}$/,
  author: /^.{1,120}$/,
  confidence: /^(low|medium|high)$/,
  status: /^(current|superseded|disputed)$/,
};

/** Why a note's frontmatter does not fit NOTE_FIELDS, or null when it does. */
export function frontmatterRefusal(data: Record<string, string | string[]>): string | null {
  for (const [key, form] of Object.entries(NOTE_FIELDS)) {
    if (!(key in data)) continue;
    const v = data[key];
    if (typeof v !== "string" || !form.test(v)) return `the note's ${key} is not in its form (${key === "confidence" ? "low, medium or high" : key === "status" ? "current, superseded or disputed" : key === "date" ? "YYYY-MM-DD" : "one line"})`;
  }
  return null;
}

export function writeNote(vaultDir: string, path: string, text: string, sign?: { keyFile: string }): { ok: true } | { ok: false; reason: string } {
  if (path.startsWith(DOCS_PREFIX)) return { ok: false, reason: "the repository's docs are read-only here" };
  if (!/^[A-Za-z0-9 _./-]{1,200}\.md$/.test(path) || path.startsWith("/") || path.split("/").some((p) => p === ".." || p.startsWith("."))) return { ok: false, reason: "not a note path inside the vault" };
  if (Buffer.byteLength(text) > 1 << 20) return { ok: false, reason: "a note is at most 1 MB" };
  const fm = parseFrontmatter(text).data;
  const refused = frontmatterRefusal(fm) ?? noteRefusal(text, fm);
  if (refused) return { ok: false, reason: refused };
  const full = join(vaultDir, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(`${full}.part`, text, { mode: 0o600 });
  renameSync(`${full}.part`, full);
  // Signed as written (./noteSig.ts, X-591-033): a later change outside Purser no longer verifies.
  if (sign) signNote(sign.keyFile, vaultDir, path, text);
  return { ok: true };
}

/** A note a model wrote, or one brought in from outside, written marked untrusted (./kbGuard.ts), under the same checks. */
export function writeUntrustedNote(vaultDir: string, path: string, text: string, source: UntrustedSource, sign?: { keyFile: string }): { ok: true } | { ok: false; reason: string } {
  return writeNote(vaultDir, path, markUntrusted(text, source), sign);
}
