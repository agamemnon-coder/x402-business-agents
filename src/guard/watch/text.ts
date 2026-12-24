// Comparing two names or two invoice numbers, for ./watch.ts. Pure.

const LOOKS: Readonly<Record<string, string>> = { "0": "o", "1": "l", i: "l", "5": "s", "8": "b", "2": "z" };
/** Letters that look alike made one: "rn" as "m", "vv" as "w", 0 as o, 1 and i as l; dashes dropped. */
export const lookKey = (s: string): string => s.replace(/rn/g, "m").replace(/vv/g, "w").replace(/-/g, "").replace(/[0125i8]/g, (c) => LOOKS[c] ?? c);

/** Edits between two strings (insert, delete, replace, swap of neighbours), or `max + 1` when more than `max`. */
export function edits(a: string, b: string, max: number): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [], prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, before[j - 2]! + 1);
      row.push(v);
      if (v < least) least = v;
    }
    if (least > max) return max + 1;
    before = prev; prev = row;
  }
  return prev[b.length]!;
}

const LEGAL = new Set(["bv", "nv", "vof", "gmbh", "ltd", "srl", "sarl", "sa", "ag", "kg", "co", "inc", "bvba", "holding", "group", "groep", "nederland", "europe", "international"]);
/** A name's own words, without its legal form and the words any company may add. */
const ownWords = (k: string) => k.split("-").filter((w) => w && !LEGAL.has(w));

/** How a new supplier's name resembles one on file: "same" (it reads the same), "word" (only a legal form or a word any company may add differs), "near" (one name inside the other), or null. */
export function nameLike(fresh: string, known: string): "same" | "word" | "near" | null {
  const a = ownWords(fresh), b = ownWords(known);
  const x = a.join(""), y = b.join("");
  if (x.length < 6 || y.length < 6) return null;
  // The name without its legal form is the same name: a different company may honestly carry it ("... Holding").
  if (x === y) return fresh === known ? null : "word";
  if (lookKey(x) === lookKey(y)) return "same";
  if (y.length >= 8 && edits(x, y, 1) <= 1) return "same";
  if (y.length >= 14 && edits(x, y, 2) <= 2) return "same";
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return short.length >= 2 && short.length < long.length && short.every((w) => long.includes(w)) ? "near" : null;
}

/** The last run of digits of an invoice number, and what stands around it. */
export function refNumber(ref: string): { stem: string; n: number; width: number } | null {
  const m = /^(.*?)(\d{1,12})([^\d]*)$/.exec(ref);
  return m ? { stem: `${m[1]}#${m[3]}`, n: Number(m[2]), width: m[2]!.length } : null;
}

/**
 * Whether two invoice numbers are one bill's: "copy" when they differ in how they are written only (O for 0, a dash, a
 * leading zero, a letter behind it), "slip" when one character differs in a way a counter does not (not the next numbers).
 */
export function refLike(a: string, b: string): "copy" | "slip" | null {
  const plain = (s: string) => lookKey(s.replace(/(^|[^0-9])0+(?=\d)/g, "$1"));
  if (a === b || lookKey(a) === lookKey(b) || plain(a) === plain(b)) return "copy";
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  if (l.startsWith(s) && /^-?[a-z]$/.test(l.slice(s.length)) && /\d$/.test(s)) return "copy";
  const x = refNumber(a), y = refNumber(b);
  if (x && y && x.stem === y.stem && Math.abs(x.n - y.n) <= 60) return null;
  return a.length >= 5 && edits(a, b, 1) === 1 ? "slip" : null;
}
