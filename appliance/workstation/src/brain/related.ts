// Purser Brain's link suggestions (X-591-029), on the laptop, with no model: the notes that share this note's rarer
// words (TF-IDF over title and text, cosine), not the note itself and not one it already links to or from. The owner
// accepts one with a click (brain.link); nothing links by itself. A private note is never suggested to a model.

import { buildIndex, type Note } from "../kb.js";
import { isPrivate } from "../kbGuard.js";

const STOP = new Set("the and for with that this from are was were has have had not but per its our your you they them their there here what when where which who will would can could should into onto over under than then also about after before more most some such only very just been being each other any all one two see".split(" "));
const words = (s: string) => (s.toLowerCase().normalize("NFKD").match(/[a-z][a-z0-9]{2,}/g) ?? []).filter((w) => !STOP.has(w));

export function related(notes: readonly Note[], path: string, o: { limit?: number; forModel?: boolean } = {}): { path: string; title: string; score: number; shared: string[] }[] {
  const pool = o.forModel ? notes.filter((n) => !isPrivate(n.path, n.frontmatter)) : [...notes];
  const me = pool.find((n) => n.path === path);
  if (!me) return [];
  const ix = buildIndex(pool);
  const linked = new Set([...me.links.map((l) => ix.resolve(l)).filter((x): x is string => !!x), ...ix.backlinks(path)]);
  const docs = pool.map((n) => ({ n, tf: counts(words(`${n.title} ${n.title} ${n.body.replace(/\[\[[^\]]*\]\]/g, " ")}`)) }));
  const df = new Map<string, number>();
  for (const d of docs) for (const w of d.tf.keys()) df.set(w, (df.get(w) ?? 0) + 1);
  const N = docs.length;
  const vec = (tf: Map<string, number>) => { const v = new Map<string, number>(); let norm = 0; for (const [w, c] of tf) { const x = (1 + Math.log(c)) * Math.log(1 + N / (df.get(w) ?? 1)); v.set(w, x); norm += x * x; } return { v, norm: Math.sqrt(norm) || 1 }; };
  const mine = vec(docs.find((d) => d.n.path === path)!.tf);
  return docs
    .filter((d) => d.n.path !== path && !linked.has(d.n.path))
    .map((d) => {
      const other = vec(d.tf);
      let dot = 0; const shared: string[] = [];
      for (const [w, x] of mine.v) { const y = other.v.get(w); if (y) { dot += x * y; shared.push(w); } }
      return { path: d.n.path, title: d.n.title, score: dot / (mine.norm * other.norm), shared: shared.sort() };
    })
    .filter((r) => r.score > 0.05 && r.shared.length >= 2)
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, o.limit ?? 5);
}

function counts(ws: string[]): Map<string, number> { const m = new Map<string, number>(); for (const w of ws) m.set(w, (m.get(w) ?? 0) + 1); return m; }

/**
 * Near-duplicates (X-591-029): pairs of current notes whose words are nearly the same (TF-IDF cosine at least
 * `threshold`, 0.85 by default) though their text is not byte for byte the same (exact copies are already deduplicated by
 * content hash, ./memory.ts). Suggested only: the owner merges one into the other with a click (brain.merge), nothing
 * merges by itself. A private note is never paired for a model; a superseded one is never paired.
 */
export function nearDuplicates(notes: readonly Note[], o: { threshold?: number; forModel?: boolean; limit?: number } = {}): { keep: string; drop: string; score: number }[] {
  const pool = notes.filter((n) => n.frontmatter.status !== "superseded" && !(o.forModel && isPrivate(n.path, n.frontmatter)));
  const docs = pool.map((n) => ({ n, tf: counts(words(`${n.title} ${n.body.replace(/\[\[[^\]]*\]\]/g, " ")}`)) })).filter((d) => d.tf.size >= 3);
  const df = new Map<string, number>();
  for (const d of docs) for (const w of d.tf.keys()) df.set(w, (df.get(w) ?? 0) + 1);
  const N = docs.length;
  const vecs = docs.map((d) => { const v = new Map<string, number>(); let norm = 0; for (const [w, c] of d.tf) { const x = (1 + Math.log(c)) * Math.log(1 + N / (df.get(w) ?? 1)); v.set(w, x); norm += x * x; } return { d, v, norm: Math.sqrt(norm) || 1 }; });
  const out: { keep: string; drop: string; score: number }[] = [];
  for (let i = 0; i < vecs.length; i++) for (let j = i + 1; j < vecs.length; j++) {
    const a = vecs[i]!, b = vecs[j]!;
    let dot = 0;
    for (const [w, x] of a.v) { const y = b.v.get(w); if (y) dot += x * y; }
    const score = dot / (a.norm * b.norm);
    if (score < (o.threshold ?? 0.85)) continue;
    // The older (or, on the same day, the shorter path) is kept: links to it stay valid; the newer is merged into it.
    const [keep, drop] = String(a.d.n.frontmatter.date ?? "") <= String(b.d.n.frontmatter.date ?? "") ? [a.d.n, b.d.n] : [b.d.n, a.d.n];
    out.push({ keep: keep.path, drop: drop.path, score: Math.round(score * 1000) / 1000 });
  }
  return out.sort((x, y) => y.score - x.score || x.drop.localeCompare(y.drop)).slice(0, o.limit ?? 20);
}
