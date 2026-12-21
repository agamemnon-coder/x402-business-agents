// Fuzzy name matching for the sanctions screening (src/compliance/sanctions/screen.ts). Pure, no I/O.
//
//   exact       the name's tokens, sorted, equal a listed name's (src/compliance/sanctions/normalise.ts): the same name,
//               whatever its case, accents, punctuation, legal form or word order
//   potential   every token of a listed name is matched, each by a different token of the name, with a Jaro-Winkler
//               similarity of at least TOKEN_FLOOR, and the length-weighted average reaches the threshold (the CFO
//               policy's sanctions.match_threshold, 0.88 by default). So "Rosneft Tradng" holds for "Rosneft Trading",
//               and "Rosneft Trading Europe" holds for "Rosneft Trading": the listed name inside a longer one. A listed
//               name of one token needs that token to be half of the name's letters or more, matched at least at
//               ONE_TOKEN_FLOOR. A token of the name shorter than 3 letters matches only itself.
//
// Candidates come from an index of the list's tokens (built once per list), so a name is compared with the few listed
// names that share a similar token, not with every name on the list.

import { nameTokens, sortedKey } from "./normalise.js";

/** A listed token below this similarity to every token of the name counts as not matched at all. */
export const TOKEN_FLOOR = 0.85;
/** A listed name of one token holds only a token this close to it (a near spelling, not a shared prefix). */
export const ONE_TOKEN_FLOOR = 0.95;
/** Listed names shorter than this (letters, normalised) are not screened alone: too short to tell anything apart. */
export const MIN_NAME_LETTERS = 4;

/** Jaro-Winkler similarity of two strings, 0 to 1 (prefix scale 0.1, at most 4 characters). */
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  const la = a.length, lb = b.length;
  if (!la || !lb) return 0;
  const window = Math.max(0, Math.floor(Math.max(la, lb) / 2) - 1);
  const ma = new Array<boolean>(la).fill(false), mb = new Array<boolean>(lb).fill(false);
  let matches = 0;
  for (let i = 0; i < la; i++) {
    const lo = Math.max(0, i - window), hi = Math.min(lb - 1, i + window);
    for (let j = lo; j <= hi; j++) {
      if (mb[j] || a[i] !== b[j]) continue;
      ma[i] = mb[j] = true;
      matches++;
      break;
    }
  }
  if (!matches) return 0;
  let t = 0, k = 0;
  for (let i = 0; i < la; i++) {
    if (!ma[i]) continue;
    while (!mb[k]) k++;
    if (a[i] !== b[k]) t++;
    k++;
  }
  const jaro = (matches / la + matches / lb + (matches - t / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < 4 && prefix < la && prefix < lb && a[prefix] === b[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

/** One listed name, ready to compare. */
export interface IndexedName { entry: number; name: string; tokens: string[]; key: string; letters: number }

export interface NameIndex {
  names: IndexedName[];
  /** Every distinct token of the list, with the names it appears in. */
  vocabulary: Map<string, number[]>;
  /** Sorted-token key to the names that have it: the exact lookups. */
  exact: Map<string, number[]>;
}

/** Builds the index of a list's names; `names[i]` is [entry index, name as listed]. */
export function buildIndex(names: readonly (readonly [number, string])[]): NameIndex {
  const out: IndexedName[] = [];
  const vocabulary = new Map<string, number[]>();
  const exact = new Map<string, number[]>();
  for (const [entry, name] of names) {
    const tokens = nameTokens(name);
    const letters = tokens.join("").length;
    if (!tokens.length || letters < MIN_NAME_LETTERS) continue;
    const i = out.length;
    const key = sortedKey(tokens);
    out.push({ entry, name, tokens, key, letters });
    for (const t of new Set(tokens)) (vocabulary.get(t) ?? vocabulary.set(t, []).get(t)!).push(i);
    (exact.get(key) ?? exact.set(key, []).get(key)!).push(i);
  }
  return { names: out, vocabulary, exact };
}

/**
 * How well a listed name's tokens are covered by the name's, 0 to 1: each listed token (longest first) takes the most
 * similar token of the name not yet taken; one below TOKEN_FLOOR makes the whole score 0. Weighted by token length.
 */
export function coverage(listed: readonly string[], name: readonly string[]): number {
  const free = [...name];
  let sum = 0, weight = 0;
  for (const t of [...listed].sort((x, y) => y.length - x.length)) {
    let best = 0, at = -1;
    free.forEach((q, i) => { const s = q.length < 3 || t.length < 3 ? (q === t ? 1 : 0) : jaroWinkler(t, q); if (s > best) { best = s; at = i; } });
    if (best < TOKEN_FLOOR || at < 0) return 0;
    free.splice(at, 1);
    sum += best * t.length;
    weight += t.length;
  }
  return weight ? sum / weight : 0;
}

export interface NameMatch { kind: "exact" | "potential"; score: number; name: IndexedName }

/**
 * The listed names `name` matches, best first: exact ones, then potential ones at or above `threshold`. Empty when the
 * name has no Latin token (nothing to screen) or nothing on the list comes close.
 */
export function matchName(index: NameIndex, name: string, threshold: number, max = 10): NameMatch[] {
  const q = nameTokens(name);
  if (!q.length) return [];
  const found = new Map<number, NameMatch>();
  for (const i of index.exact.get(sortedKey(q)) ?? []) found.set(i, { kind: "exact", score: 1, name: index.names[i]! });
  // The candidates: names with a token similar enough to one of the name's.
  const candidates = new Set<number>();
  for (const [token, at] of index.vocabulary) {
    if (q.some((t) => t === token || (Math.abs(t.length - token.length) <= 3 && jaroWinkler(t, token) >= TOKEN_FLOOR))) for (const i of at) candidates.add(i);
  }
  const letters = q.join("").length;
  for (const i of candidates) {
    if (found.has(i)) continue;
    const n = index.names[i]!;
    if (n.tokens.length > q.length) continue;
    if (n.tokens.length === 1 && n.letters * 2 < letters) continue;
    const score = coverage(n.tokens, q);
    if (n.tokens.length === 1 && score < ONE_TOKEN_FLOOR) continue;
    if (score >= threshold) found.set(i, { kind: "potential", score, name: n });
  }
  return [...found.values()].sort((a, b) => (a.kind === b.kind ? b.score - a.score : a.kind === "exact" ? -1 : 1)).slice(0, max);
}
