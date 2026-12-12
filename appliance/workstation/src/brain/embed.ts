/**
 * The brain's own vector space (BRAIN.md, "Space"): every note an embedding, computed on this machine, nothing sent.
 *
 *   1. Features: the note's words and word pairs (stop words out, a light stem), weighted TF-IDF with sublinear term
 *      frequency, hashed into D = 512 dimensions with a sign hash (the hashing trick), then L2-normalised. Close vectors
 *      share rare words and phrasings; cosine similarity is their dot product.
 *   2. Shape: the top three principal components by power iteration with deflation (on the centred vectors, without
 *      forming the covariance), with the share of variance each explains, give each note a place in 3-D.
 *   3. Groups: spherical k-means (k-means++ seeding from a fixed seed, so the same notes give the same picture), each
 *      cluster named by the terms that weigh most in its centroid.
 *   4. Neighbours: each note's nearest notes by cosine, searched within its own and the next-nearest cluster.
 *
 * It is not a neural embedding: it captures shared vocabulary, not paraphrase. It is deterministic, local and fast
 * (10,000 notes in seconds), and it says so in the page's legend.
 */
export const DIM = 512;
const STOP = new Set("a an and are as at be been but by can did do does for from had has have he her his i if in into is it its itself just me more most my no nor not now of on once only or other our out over own same she should so some such than that the their them then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours de het een en van op te dat die is in voor met niet zijn".split(" "));

/** A light stem: the common endings off, then a final e, so dispute and disputes, invoice and invoices meet. */
function stem(w: string): string { if (w.length <= 5) return w; const s = w.replace(/(ingly|edly|ations|ation|ments|ment|ness|ings|ing|ies|ers|ed|es|s)$/, ""); return s.length > 4 ? s.replace(/e$/, "") : s; }
/** The words of a text as stems, with the word each stem came from (for naming clusters in whole words). */
export function words(text: string): { stem: string; word: string }[] {
  const ws = text.toLowerCase().replace(/```[\s\S]*?```/g, " ").replace(/\[\[([^\]|]+)(\|[^\]]*)?\]\]/g, " $1 ").match(/[a-z0-9À-ɏ][a-z0-9À-ɏ'-]{1,30}/g) ?? [];
  return ws.map((w) => w.replace(/'s$/, "")).filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w)).map((w) => ({ stem: stem(w), word: w }));
}
export function terms(text: string): string[] { return termsOf(words(text)); }
function termsOf(w: readonly { stem: string }[]): string[] {
  const ws = w.map((x) => x.stem);
  const out = ws.slice();
  for (let i = 0; i + 1 < ws.length; i++) out.push(`${ws[i]} ${ws[i + 1]}`);
  return out;
}
function fnv(s: string, seed: number): number { let h = 2166136261 ^ seed; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

export interface Space {
  dim: number; method: string;
  points: { id: string; x: number; y: number; z: number; cluster: number }[];
  clusters: { id: number; size: number; terms: string[]; x: number; y: number; z: number; spread: number }[];
  neighbours: [string, string, number][];
  variance: [number, number, number];
}

/** Embeddings of the given texts: id -> unit vector in DIM dimensions; and, per bucket, the term that fills it most. */
export function embed(docs: readonly { id: string; text: string }[]): { vecs: Float32Array[]; bucketTerm: string[]; vectorOf: (text: string) => Float32Array } {
  const surface = new Map<string, Map<string, number>>();
  const tfs = docs.map((d) => {
    // One pass of the words per note, and at most the first 24,000 characters: a long document is placed by its start.
    const ws = words(d.text.length > 24_000 ? d.text.slice(0, 24_000) : d.text);
    for (const x of ws) { const m = surface.get(x.stem) ?? surface.set(x.stem, new Map()).get(x.stem)!; m.set(x.word, (m.get(x.word) ?? 0) + 1); }
    const m = new Map<string, number>(); for (const t of termsOf(ws)) m.set(t, (m.get(t) ?? 0) + 1); return m;
  });
  const wholeOf = new Map<string, string>();
  const whole = (st: string) => { let w = wholeOf.get(st); if (w === undefined) { const m = surface.get(st); let best = st, bc = -1; if (m) for (const [x, c] of m) if (c > bc) { bc = c; best = x; } w = best; wholeOf.set(st, w); } return w; };
  const df = new Map<string, number>();
  for (const m of tfs) for (const t of m.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const n = Math.max(1, docs.length), bucketBest = new Array<number>(DIM).fill(0), bucketTerm = new Array<string>(DIM).fill("");
  const hashed = new Map<string, number>();
  const vecs = tfs.map((m) => {
    const v = new Float32Array(DIM);
    for (const [t, c] of m) {
      const idf = Math.log((1 + n) / (1 + df.get(t)!)) + 1, w = (1 + Math.log(c)) * idf * (t.includes(" ") ? 0.7 : 1);
      let hb = hashed.get(t); if (hb === undefined) { hb = (fnv(t, 7) % DIM) * 2 + (fnv(t, 13) & 1); hashed.set(t, hb); }
      const b = hb >> 1; v[b]! += (hb & 1 ? 1 : -1) * w;
      if (!t.includes(" ") && df.get(t)! > 1 && w > bucketBest[b]!) { bucketBest[b] = w; bucketTerm[b] = whole(t); }
    }
    let s = 0; for (let i = 0; i < DIM; i++) s += v[i]! * v[i]!;
    const k = s > 0 ? 1 / Math.sqrt(s) : 0; for (let i = 0; i < DIM; i++) v[i]! *= k;
    return v;
  });
  /** A new text (a question) in the same space: the documents' own IDF, so it lands where they are. */
  const vectorOf = (text: string): Float32Array => {
    const v = new Float32Array(DIM), m = new Map<string, number>();
    for (const t of termsOf(words(text.slice(0, 4000)))) m.set(t, (m.get(t) ?? 0) + 1);
    for (const [t, c] of m) {
      const d = df.get(t) ?? 0; if (!d) continue; // a word no document has says nothing about where the question lies
      const idf = Math.log((1 + n) / (1 + d)) + 1, w = (1 + Math.log(c)) * idf * (t.includes(" ") ? 0.7 : 1);
      const hb = (fnv(t, 7) % DIM) * 2 + (fnv(t, 13) & 1); v[hb >> 1]! += (hb & 1 ? 1 : -1) * w;
    }
    let q = 0; for (let i = 0; i < DIM; i++) q += v[i]! * v[i]!;
    const k = q > 0 ? 1 / Math.sqrt(q) : 0; for (let i = 0; i < DIM; i++) v[i]! *= k;
    return v;
  };
  return { vecs, bucketTerm, vectorOf };
}

/** Search by meaning: the documents ranked by cosine to the question, in the same hashed TF-IDF space. */
export function meaningIndex(docs: readonly { id: string; text: string }[]) {
  const { vecs, vectorOf } = embed(docs);
  return {
    size: docs.length,
    query(text: string, k = 10, min = 0.06): { id: string; score: number }[] {
      const q = vectorOf(text); if (!q.some((x) => x !== 0)) return [];
      return vecs.map((v, i) => ({ id: docs[i]!.id, score: cosine(q, v) })).filter((x) => x.score >= min).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, k);
    },
  };
}
export const cosine = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!; return s; };

/** A seeded random number generator, so the picture is the same for the same notes. */
function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

/** The top `k` principal components of the rows (centred), by power iteration with deflation. */
export function pca(rows: readonly Float32Array[], k = 3, iters = 40): { comps: Float64Array[]; variance: number[]; mean: Float64Array } {
  const d = rows[0]?.length ?? DIM, n = rows.length, mean = new Float64Array(d);
  for (const r of rows) for (let i = 0; i < d; i++) mean[i]! += r[i]! / Math.max(1, n);
  let total = 0; for (const r of rows) for (let i = 0; i < d; i++) { const x = r[i]! - mean[i]!; total += x * x; }
  const comps: Float64Array[] = [], variance: number[] = [], rand = rng(42);
  for (let c = 0; c < k; c++) {
    let v = new Float64Array(d); for (let i = 0; i < d; i++) v[i] = rand() - 0.5;
    let lambda = 0;
    for (let it = 0; it < iters; it++) {
      const w = new Float64Array(d);
      for (const r of rows) { let p = 0; for (let i = 0; i < d; i++) p += (r[i]! - mean[i]!) * v[i]!; for (let i = 0; i < d; i++) w[i]! += p * (r[i]! - mean[i]!); }
      for (const u of comps) { let p = 0; for (let i = 0; i < d; i++) p += w[i]! * u[i]!; for (let i = 0; i < d; i++) w[i]! -= p * u[i]!; }
      let s = 0; for (let i = 0; i < d; i++) s += w[i]! * w[i]!; s = Math.sqrt(s) || 1;
      lambda = s; for (let i = 0; i < d; i++) w[i]! /= s; v = w;
    }
    comps.push(v); variance.push(total > 0 ? lambda / total : 0);
  }
  return { comps, variance, mean };
}

/** Spherical k-means on unit vectors: k-means++ seeding from a fixed seed, then Lloyd's steps on cosine. */
export function kmeans(vecs: readonly Float32Array[], k: number, iters = 12, restarts = 5): { assign: Int32Array; centroids: Float32Array[] } {
  // Several starts from fixed seeds; the one whose notes sit closest to their centroids wins (still deterministic).
  let best: { assign: Int32Array; centroids: Float32Array[] } | null = null, bestScore = -Infinity;
  for (let r = 0; r < Math.max(1, restarts); r++) {
    const run = kmeansOnce(vecs, k, iters, 7 + r * 101);
    let score = 0; for (let i = 0; i < vecs.length; i++) score += cosine(vecs[i]!, run.centroids[run.assign[i]!]!);
    if (score > bestScore + 1e-9) { bestScore = score; best = run; }
  }
  return best ?? { assign: new Int32Array(vecs.length), centroids: [] };
}
function kmeansOnce(vecs: readonly Float32Array[], k: number, iters: number, seed: number): { assign: Int32Array; centroids: Float32Array[] } {
  const n = vecs.length, assign = new Int32Array(n), rand = rng(seed), centroids: Float32Array[] = [];
  if (!n) return { assign, centroids };
  centroids.push(Float32Array.from(vecs[Math.floor(rand() * n)]!));
  const dist = new Float64Array(n).fill(Infinity);
  while (centroids.length < Math.min(k, n)) {
    const last = centroids[centroids.length - 1]!; let sum = 0;
    for (let i = 0; i < n; i++) { const d = 1 - cosine(vecs[i]!, last); if (d < dist[i]!) dist[i] = d; sum += dist[i]! * dist[i]!; }
    let r = rand() * sum, pick = n - 1;
    for (let i = 0; i < n; i++) { r -= dist[i]! * dist[i]!; if (r <= 0) { pick = i; break; } }
    centroids.push(Float32Array.from(vecs[pick]!));
  }
  for (let it = 0; it < iters; it++) {
    let moved = 0;
    for (let i = 0; i < n; i++) { let best = 0, bs = -2; for (let c = 0; c < centroids.length; c++) { const s = cosine(vecs[i]!, centroids[c]!); if (s > bs) { bs = s; best = c; } } if (assign[i] !== best) { assign[i] = best; moved++; } }
    for (let c = 0; c < centroids.length; c++) {
      const m = new Float32Array(vecs[0]!.length); let cnt = 0;
      for (let i = 0; i < n; i++) if (assign[i] === c) { const v = vecs[i]!; for (let j = 0; j < m.length; j++) m[j]! += v[j]!; cnt++; }
      let s = 0; for (let j = 0; j < m.length; j++) s += m[j]! * m[j]!;
      if (cnt && s > 0) { const q = 1 / Math.sqrt(s); for (let j = 0; j < m.length; j++) m[j]! *= q; centroids[c] = m; }
    }
    if (!moved && it) break;
  }
  return { assign, centroids };
}

/** The whole space: places in 3-D, clusters with their terms, each note's nearest neighbours. */
export function space(docs: readonly { id: string; text: string }[], o: { k?: number; neighbours?: number } = {}): Space {
  const { vecs, bucketTerm } = embed(docs);
  const n = docs.length, k = o.k ?? Math.max(2, Math.min(14, Math.round(Math.sqrt(n / 3)))), nn = o.neighbours ?? 3;
  const empty: Space = { dim: DIM, method: "", points: [], clusters: [], neighbours: [], variance: [0, 0, 0] };
  if (!n) return empty;
  const { comps, variance, mean } = pca(vecs, 3, n > 3000 ? 24 : 40);
  const raw = vecs.map((v) => comps.map((c) => { let p = 0; for (let i = 0; i < v.length; i++) p += (v[i]! - mean[i]!) * c[i]!; return p; }));
  const scale = Math.max(1e-9, ...raw.flat().map(Math.abs));
  // Large vaults: fewer restarts and steps, so 10,000 notes stay within seconds.
  const { assign, centroids } = n > 3000 ? kmeans(vecs, k, 8, 2) : kmeans(vecs, k);
  const points = docs.map((d, i) => ({ id: d.id, x: raw[i]![0]! / scale, y: raw[i]![1]! / scale, z: raw[i]![2]! / scale, cluster: assign[i]! }));
  const clusters = centroids.map((c, id) => {
    const members = points.filter((p) => p.cluster === id), size = members.length;
    const cx = members.reduce((s, p) => s + p.x, 0) / Math.max(1, size), cy = members.reduce((s, p) => s + p.y, 0) / Math.max(1, size), cz = members.reduce((s, p) => s + p.z, 0) / Math.max(1, size);
    const spread = Math.sqrt(members.reduce((s, p) => s + (p.x - cx) ** 2 + (p.y - cy) ** 2 + (p.z - cz) ** 2, 0) / Math.max(1, size));
    const top = [...c].map((w, b) => [w * (bucketTerm[b] ? 1 : 0), b] as const).sort((a, b) => Math.abs(b[0]) - Math.abs(a[0])).slice(0, 12).map(([, b]) => bucketTerm[b]!).filter(Boolean);
    return { id, size, terms: [...new Set(top)].slice(0, 4), x: cx, y: cy, z: cz, spread };
  }).filter((c) => c.size > 0);
  // Neighbours, searched within the note's own cluster and the one whose centroid is next nearest.
  const neighbours: Space["neighbours"] = [], byCluster = new Map<number, number[]>();
  for (let i = 0; i < n; i++) (byCluster.get(assign[i]!) ?? byCluster.set(assign[i]!, []).get(assign[i]!)!).push(i);
  const second = centroids.map((c, a) => { let best = a, bs = -2; centroids.forEach((d, b) => { if (b !== a) { const s = cosine(c, d); if (s > bs) { bs = s; best = b; } } }); return best; });
  for (let i = 0; i < n; i++) {
    const pool = [...(byCluster.get(assign[i]!) ?? []), ...(byCluster.get(second[assign[i]!]!) ?? [])];
    const best: [number, number][] = [];
    for (const j of pool) { if (j === i) continue; const s = cosine(vecs[i]!, vecs[j]!); if (best.length < nn || s > best[best.length - 1]![1]) { best.push([j, s]); best.sort((a, b) => b[1] - a[1]); if (best.length > nn) best.pop(); } }
    for (const [j, s] of best) if (s > 0.05) neighbours.push([docs[i]!.id, docs[j]!.id, Math.round(s * 1000) / 1000]);
  }
  const seen = new Set<string>(), uniq = neighbours.filter(([a, b]) => { const key = a < b ? `${a}|${b}` : `${b}|${a}`; if (seen.has(key)) return false; seen.add(key); return true; });
  return { dim: DIM, method: `${DIM}-d hashed TF-IDF · PCA to 3-D (${variance.map((v) => (v * 100).toFixed(1) + "%").join(", ")} of variance) · spherical k-means, k=${clusters.length} · ${nn} nearest by cosine`, points, clusters, neighbours: uniq.slice(0, 8000), variance: [variance[0] ?? 0, variance[1] ?? 0, variance[2] ?? 0] };
}

/** The notes closest in meaning to one note, by cosine over the same embeddings. */
export function closest(docs: readonly { id: string; text: string }[], id: string, limit = 8): { id: string; similarity: number }[] {
  const i = docs.findIndex((d) => d.id === id); if (i < 0) return [];
  const { vecs } = embed(docs);
  return docs.map((d, j) => ({ id: d.id, similarity: j === i ? -1 : Math.round(cosine(vecs[i]!, vecs[j]!) * 1000) / 1000 })).filter((x) => x.similarity > 0.05).sort((a, b) => b.similarity - a.similarity).slice(0, limit);
}
