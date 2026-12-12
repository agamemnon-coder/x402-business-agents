// Purser Brain's answers: the questions the picture asks, as numbers. Counts by space, notes per month split by space,
// the most linked notes, each space's lifeline (its first and last dated note, how many months it was alive) and its
// share of the whole (balance). Linear in the vault.

import type { BrainNote } from "./model.js";

export interface Answers {
  total: number;
  spaces: { space: string; notes: number }[];
  byMonth: { month: string; total: number; spaces: Record<string, number> }[];
  ranks: { id: string; title: string; links: number }[];
  lifelines: { space: string; first: string; last: string; months: number }[];
  balance: { space: string; share: number }[];
  status: Record<string, number>;
  authors: Record<string, number>;
}

export function answers(notes: readonly BrainNote[]): Answers {
  const spaces = new Map<string, number>();
  const months = new Map<string, { total: number; spaces: Record<string, number> }>();
  const life = new Map<string, { first: string; last: string; months: Set<string> }>();
  const status: Record<string, number> = {}, authors: Record<string, number> = {};
  for (const n of notes) {
    spaces.set(n.space, (spaces.get(n.space) ?? 0) + 1);
    status[n.status] = (status[n.status] ?? 0) + 1;
    authors[n.author] = (authors[n.author] ?? 0) + 1;
    if (!n.date) continue;
    const m = n.date.slice(0, 7);
    const row = months.get(m) ?? { total: 0, spaces: {} };
    row.total++; row.spaces[n.space] = (row.spaces[n.space] ?? 0) + 1;
    months.set(m, row);
    const l = life.get(n.space) ?? { first: n.date, last: n.date, months: new Set<string>() };
    if (n.date < l.first) l.first = n.date;
    if (n.date > l.last) l.last = n.date;
    l.months.add(m);
    life.set(n.space, l);
  }
  const total = notes.length;
  const sorted = [...spaces].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return {
    total,
    spaces: sorted.map(([space, n]) => ({ space, notes: n })),
    byMonth: [...months].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([month, r]) => ({ month, ...r })),
    ranks: [...notes].map((n) => ({ id: n.id, title: n.title, links: n.links.length + n.backlinks })).sort((a, b) => b.links - a.links || (a.id < b.id ? -1 : 1)).slice(0, 20),
    lifelines: [...life].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([space, l]) => ({ space, first: l.first, last: l.last, months: l.months.size })),
    balance: total ? sorted.map(([space, n]) => ({ space, share: n / total })) : [],
    status, authors,
  };
}

// ---- The answers the page draws as charts (stream, rhythm, calendar, chord) and what a note rests on. ----------------

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_NAMES = ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];
const bucketOf = (date: string, time: "month" | "year" | "week") => {
  if (time === "year") return date.slice(0, 4);
  if (time === "month") return date.slice(0, 7);
  const d = new Date(`${date}T00:00:00Z`);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
};
/** The first key with the highest value; ties go to the earliest (the order given). */
const top = <T>(xs: readonly T[], v: (x: T) => number): T | undefined => xs.reduce<T | undefined>((best, x) => (best === undefined || v(x) > v(best) ? x : best), undefined);

/** Notes per space per time bucket (a streamgraph's series), every bucket between the first and the last, and the
 *  sentence that reads it: which space led in the first bucket and which in the last. */
export function stream(notes: readonly BrainNote[], time: "month" | "year" | "week" = "month"): { buckets: string[]; series: { space: string; values: number[] }[]; sentence: string } {
  const dated = notes.filter((n) => n.date);
  const buckets = [...new Set(dated.map((n) => bucketOf(n.date!, time)))].sort();
  const spaces = [...new Set(dated.map((n) => n.space))].sort();
  const bi = new Map(buckets.map((b, i) => [b, i]));
  const series = spaces.map((space) => ({ space, values: new Array<number>(buckets.length).fill(0) }));
  const si = new Map(spaces.map((s, i) => [s, i]));
  for (const n of dated) series[si.get(n.space)!]!.values[bi.get(bucketOf(n.date!, time))!]!++;
  if (!buckets.length) return { buckets, series, sentence: "No dated notes yet." };
  const lead = (i: number) => top(series, (s) => s.values[i]!)!.space;
  const first = lead(0), last = lead(buckets.length - 1);
  return { buckets, series, sentence: first === last ? `${first} led from first to last.` : `${first} led at first, ${last} by the end.` };
}

/** When notes are written: by weekday (Monday first) and by month of the year, and the busiest of each in words. */
export function rhythm(notes: readonly BrainNote[]): { weekday: number[]; month: number[]; sentence: string } {
  const weekday = new Array<number>(7).fill(0), month = new Array<number>(12).fill(0);
  for (const n of notes) {
    if (!n.date) continue;
    const d = new Date(`${n.date}T00:00:00Z`);
    weekday[(d.getUTCDay() + 6) % 7]!++;
    month[d.getUTCMonth()]!++;
  }
  if (!weekday.some(Boolean)) return { weekday, month, sentence: "No dated notes yet." };
  const wd = weekday.indexOf(Math.max(...weekday)), mo = month.indexOf(Math.max(...month));
  return { weekday, month, sentence: `Most notes on ${DAY_NAMES[wd]}, and in ${MONTH_NAMES[mo]}.` };
}

/** Notes per day, for a calendar of the year, and the busiest day. */
export function calendar(notes: readonly BrainNote[]): { days: Record<string, number>; busiest: { day: string; notes: number } | null; sentence: string } {
  const days: Record<string, number> = {};
  for (const n of notes) if (n.date) days[n.date] = (days[n.date] ?? 0) + 1;
  const best = top(Object.keys(days).sort(), (d) => days[d]!);
  const count = Object.keys(days).length;
  const sentence = best ? `Written on ${count} day${count === 1 ? "" : "s"}; the busiest, ${best}, has ${days[best]} note${days[best] === 1 ? "" : "s"}.` : "No dated notes yet.";
  return { days, busiest: best ? { day: best, notes: days[best]! } : null, sentence };
}

/** Links between spaces: matrix[from][to] counts the links from a note of one space to a note of another (or its own). */
export function chord(notes: readonly BrainNote[]): { spaces: string[]; matrix: number[][]; sentence: string } {
  const spaceOf = new Map(notes.map((n) => [n.id, n.space]));
  const spaces = [...new Set(notes.map((n) => n.space))].sort();
  const si = new Map(spaces.map((s, i) => [s, i]));
  const matrix = spaces.map(() => new Array<number>(spaces.length).fill(0));
  for (const n of notes) for (const t of n.links) { const to = spaceOf.get(t); if (to !== undefined) matrix[si.get(n.space)!]![si.get(to)!]!++; }
  // The strongest pair of two different spaces, both directions together; ties go to the first in order.
  let best: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < spaces.length; i++) for (let j = i + 1; j < spaces.length; j++) {
    const v = matrix[i]![j]! + matrix[j]![i]!; if (v > best[2]) best = [i, j, v];
  }
  const sentence = best[2] ? `${spaces[best[0]]} and ${spaces[best[1]]} lean on each other most, ${best[2]} link${best[2] === 1 ? "" : "s"}.` : "No links between spaces yet.";
  return { spaces, matrix, sentence };
}

/** What a note rests on: the notes it links to, then theirs, breadth first, up to `depth` steps, never itself. */
export function restsOn(notes: readonly BrainNote[], id: string, depth = 3, limit = 200): { id: string; depth: number }[] {
  const links = new Map(notes.map((n) => [n.id, n.links]));
  const seen = new Set([id]);
  const out: { id: string; depth: number }[] = [];
  let frontier = [id];
  for (let d = 1; d <= depth && frontier.length && out.length < limit; d++) {
    const next: string[] = [];
    for (const f of frontier) for (const t of links.get(f) ?? []) if (!seen.has(t)) { seen.add(t); next.push(t); out.push({ id: t, depth: d }); }
    frontier = next;
  }
  return out.slice(0, limit);
}
