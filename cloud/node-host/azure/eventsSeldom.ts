// What somebody outside can bring about again and again is said once in a while, with how often: a log has a day's limit, and
// what matters shares it. For the function (infra/azure/functions/events/receive.ts) and the server (./events.ts).

export const SAID_AGAIN_MS = 60_000;

/** The first one is said at once. Those after it are counted, and said with the first one that comes when the time is over. */
export function seldom(say: (event: string, count: number) => void, now: () => number): (event: string, count: number) => void {
  const waits = new Map<string, { count: number; since: number }>();
  return (event, count) => {
    const t = now(), w = waits.get(event) ?? { count: 0, since: -Infinity };
    w.count += count;
    // A clock that was set back does not keep it silent.
    if (t >= w.since && t - w.since < SAID_AGAIN_MS) { waits.set(event, w); return; }
    say(event, w.count);
    waits.set(event, { count: 0, since: t });
  };
}
