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
