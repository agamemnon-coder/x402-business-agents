// The names on a company's invoices that a name asked for may mean (24 Dec 2026), for route_money_out to ask about: a
// few letters apart, or one word more or less. A question to a person, never a match: nothing here says two names are one
// supplier. The payment's own name check is the engine's (src/policy/fraudCore.ts), which the Worker's start does not load
// (test/cloud-engine-bundle.test.ts), so this reads names plainly: lower case, no accents, no legal form at the end.
const FORMS = new Set(["gmbh", "mbh", "ag", "kg", "ohg", "gbr", "ug", "se", "bv", "nv", "vof", "cv", "bvba", "srl", "ltd", "limited", "plc", "llp", "llc", "inc", "corp", "co", "company", "sa", "sas", "sarl", "sl", "spa", "ab", "as", "aps", "oy", "sro", "kft", "uab", "sia"]);

/** A name's words, without its legal form at the end while something is left. */
function wordsOf(name: string): string[] {
  const w = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\./g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  while (w.length > 1 && FORMS.has(w[w.length - 1]!)) w.pop();
  return w;
}

/** How many letters apart two words are; two neighbours changed over count as one. */
function lettersApart(a: string, b: string): number {
  let before: number[] = [], last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const now = [i];
    for (let j = 1; j <= b.length; j++) {
      now[j] = Math.min(last[j]! + 1, now[j - 1]! + 1, last[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) now[j] = Math.min(now[j]!, before[j - 2]! + 1);
    }
    [before, last] = [last, now];
  }
  return last[b.length]!;
}

/** At most three, nearest first. */
export function nearNames(asked: string, vendors: Iterable<string>): string[] {
  const words = wordsOf(asked), mine = words.join(" ").slice(0, 200);
  const wordLess = (a: string[], b: string[]) => a.join("").length >= 4 && b.length === a.length + 1 && a.every((x) => b.includes(x));
  const near = (v: string): number => {
    const other = wordsOf(v), theirs = other.join(" ").slice(0, 200);
    if (mine && mine === theirs) return 0;
    // Two letters apart for a name of eight letters or more, one below; or one word more or less, the rest the same.
    const least = Math.min(mine.length, theirs.length), most = least >= 8 ? 2 : 1;
    const d = Math.abs(mine.length - theirs.length) > most ? Infinity : lettersApart(mine, theirs);
    if (least >= 4 && d <= most) return d;
    return wordLess(words, other) || wordLess(other, words) ? 3 : Infinity;
  };
  return [...new Set(vendors)].map((v) => ({ v, d: near(v) })).filter((x) => x.d < Infinity).sort((a, b) => a.d - b.d || a.v.localeCompare(b.v)).slice(0, 3).map((x) => x.v);
}
