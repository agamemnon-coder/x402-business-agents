// Today: what the owner sees first. The order is this code and nothing else: a legal clock, then money or security, then
// a person who waits, then the rest; within a group the nearest moment first. Three at most; what waits behind them is
// named below, never dropped. "Not now" puts an item off, never away: it comes back by itself, sooner when it matters more.
import { AGENTS, GROUPS, type Group, type Item } from "./api.js";
import { DAY_MS, nextMorning } from "./when.js";

export const TODAY_MAX = 3;
const HOUR_MS = 3_600_000;

const due = (i: Item): number => (i.due === null ? Infinity : Date.parse(i.due));
export function inOrder(items: readonly Item[]): Item[] {
  return [...items].sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group)
    || (due(a) === due(b) ? 0 : due(a) - due(b))
    || AGENTS.indexOf(a.from) - AGENTS.indexOf(b.from) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Until when "not now" hides an item: two hours for a legal clock, the next morning for the rest, a week for what is not urgent; never past its own moment. */
export function laterUntil(i: Pick<Item, "group" | "due">, now: number): number {
  const until: Record<Group, number> = { legal: now + 2 * HOUR_MS, security: nextMorning(now), person: nextMorning(now), other: nextMorning(now + 6 * DAY_MS) };
  const moment = i.due === null ? Infinity : Date.parse(i.due);
  // Past its moment already, or close to it: an hour of rest, no more.
  return Math.max(now + HOUR_MS, Math.min(until[i.group], moment));
}

export interface Ordered { today: Item[]; waiting: Item[]; later: { item: Item; until: string }[] }
/** Splits the items; `put` is what the owner put off, id to the moment it comes back. */
export function today(items: readonly Item[], put: ReadonlyMap<string, number>, now: number): Ordered {
  const seen = new Set<string>(), all = inOrder(items).filter((i) => !seen.has(i.id) && seen.add(i.id));
  const off = (i: Item) => (put.get(i.id) ?? 0) > now;
  const open = all.filter((i) => !off(i));
  return { today: open.slice(0, TODAY_MAX), waiting: open.slice(TODAY_MAX), later: all.filter(off).map((item) => ({ item, until: new Date(put.get(item.id)!).toISOString() })) };
}
