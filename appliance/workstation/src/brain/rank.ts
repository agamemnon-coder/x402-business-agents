// Search by question (BRAIN.md, "Ask"): BM25 over a note's title, its path and its body, each weighted, with the words a
// question is made of (how, what, does…) left out; then blended with the cosine of the hashed TF-IDF embeddings
// (./embed.ts), so a question in plain words finds the note that answers it even without its exact words. Local: no
// model, nothing sent. Deterministic: the same notes and question give the same order.
import { meaningIndex, words } from "./embed.js";

const QSTOP = new Set("how does do did what which who whom whose why when where is are was can could should would will get gets got say says said keep keeps use used work works mean means about tell show me purser please there any".split(" "));
const RECORDS = /(^|\/)(runs|evidence|archive|releases|evals|holdouts)\//;
const K1 = 1.2, B = 0.75, FIELD = { title: 3, path: 2, body: 1 } as const;

export function queryTerms(q: string): string[] { return [...new Set(words(q).filter((w) => !QSTOP.has(w.word) && !QSTOP.has(w.stem)).map((w) => w.stem))]; }

export function rankIndex(docs: readonly { id: string; title: string; body: string }[]) {
  const n = docs.length, tf: Map<string, number>[] = [], len: number[] = [], df = new Map<string, number>(), named: Set<string>[] = [], pathed: Set<string>[] = [];
  for (const d of docs) {
    const m = new Map<string, number>(), add = (text: string, w: number) => { for (const x of words(text)) m.set(x.stem, (m.get(x.stem) ?? 0) + w); };
    add(d.title, FIELD.title); add(d.id.replace(/[/_.-]+/g, " "), FIELD.path);
    named.push(new Set(words(d.title).map((x) => x.stem))); pathed.push(new Set(words(d.id.replace(/[/_.-]+/g, " ")).map((x) => x.stem))); add(d.body.length > 24_000 ? d.body.slice(0, 24_000) : d.body, FIELD.body);
    tf.push(m); let l = 0; for (const v of m.values()) l += v; len.push(l);
    for (const t of m.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  }
  const avg = len.reduce((a, b) => a + b, 0) / Math.max(1, n);
  const meaning = meaningIndex(docs.map((d) => ({ id: d.id, text: `${d.title}\n${d.title}\n${d.body}` })));
  return {
    /** The best `k` notes for a question: BM25 first, the embeddings' cosine as a second voice (0.35 of its weight). */
    query(q: string, k = 10): { id: string; score: number; bm25: number; cosine: number }[] {
      const terms = queryTerms(q); if (!terms.length) return [];
      const bm = new Map<string, number>();
      docs.forEach((d, i) => {
        let s = 0; const m = tf[i]!;
        for (const t of terms) {
          const f = m.get(t); if (!f) continue;
          const idf = Math.log(1 + (n - df.get(t)! + 0.5) / (df.get(t)! + 0.5));
          s += idf * (f * (K1 + 1)) / (f + K1 * (1 - B + B * len[i]! / avg));
          // A note named for the word answers for it: its title, then its path, count beyond how often the body says it.
          if (named[i]!.has(t)) s += idf * 1.5; else if (pathed[i]!.has(t)) s += idf;
        }
        // Records of a run, a release or an eval mention much and explain little: they come after the explanations.
        if (RECORDS.test(d.id)) s *= 0.6;
        if (s > 0) bm.set(d.id, s);
      });
      const cos = new Map(meaning.query(q, 60, 0.05).map((x) => [x.id, x.score]));
      const maxB = Math.max(1e-9, ...bm.values()), maxC = Math.max(1e-9, ...cos.values());
      const ids = new Set([...bm.keys(), ...cos.keys()]);
      return [...ids].map((id) => { const b = bm.get(id) ?? 0, c = cos.get(id) ?? 0; return { id, score: b / maxB + 0.35 * c / maxC, bm25: b, cosine: c }; })
        .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, k);
    },
  };
}
