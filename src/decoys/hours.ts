// What a host's log says of the decoys (./door.ts): a line for each network in each hour that is over, with the path it asked
// first and how many pages it was given. Both hosts keep their counters as "<network> <path>" by the hour and hand them here.

/** Lines an hour, the busiest networks first; the others share one more. A line stays long, and anybody can cause one. */
export const LINES_AN_HOUR = 24;

/** Rows a day for login phrases of the decoys that were tried, all networks together. */
export const TRIED_A_DAY = 100;

export interface HourCount { counter: string; startSec: number; pages: number }
export interface HourLine { network: string; pages: number; detail: Record<string, string | number> }

export function linesOf(over: readonly HourCount[]): HourLine[] {
  const hours = new Map<number, Map<string, { path: string; most: number; pages: number }>>();
  for (const c of over) {
    const [network = "", path = ""] = c.counter.split(" ");
    const hour = hours.get(c.startSec) ?? new Map<string, { path: string; most: number; pages: number }>(), v = hour.get(network) ?? { path, most: 0, pages: 0 };
    v.pages += c.pages;
    if (c.pages > v.most) { v.most = c.pages; v.path = path; }
    hour.set(network, v);
    hours.set(c.startSec, hour);
  }
  return [...hours].flatMap(([startSec, of]) => {
    const hour = new Date(startSec * 1000).toISOString(), list = [...of].sort((a, b) => b[1].pages - a[1].pages), rest = list.slice(LINES_AN_HOUR), n = rest.reduce((s, [, v]) => s + v.pages, 0);
    return [...list.slice(0, LINES_AN_HOUR).map(([network, v]) => ({ network, pages: v.pages, detail: { hour, path: v.path, pages: v.pages } })),
      ...(rest.length ? [{ network: "unknown", pages: n, detail: { hour, networks: rest.length, pages: n } }] : [])];
  });
}
