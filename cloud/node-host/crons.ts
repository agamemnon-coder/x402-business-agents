// The Worker's two cron triggers (../wrangler.jsonc "triggers"), as one clock in this process: Sentinel Guard and what goes
// with it every five minutes, and the daily run at 03:17 UTC. Cloudflare keeps such a clock outside the Worker; here:
//   - the day of the daily run is kept in the cloud's database, before it starts and again when it is done. A host that was
//     down at 03:17 starts it when it is back, and one that was cut off in it starts it again: its jobs take that, since each
//     looks at what is left to do. Three times a day at most, so a run that ends the process does not end it for ever;
//   - a run that is still going when its next turn comes keeps it: the same job never runs beside itself;
//   - a stop is given the runs under way, to wait for.
import { GUARD_CRON } from "../src/guard.js";
import { logEvent } from "../src/log.js";

export const DAILY_CRON = "17 3 * * *";
const FIVE_MINUTES = 5 * 60_000, DAY = 86_400_000, AT_0317 = (3 * 60 + 17) * 60_000;

/** The last 03:17 UTC that is not after `now`, as its date. */
const dueDay = (now: number): string => new Date(Math.floor((now - AT_0317) / DAY) * DAY).toISOString().slice(0, 10);

/** How often the daily run of one day is started, and how long after one that failed. */
const STARTS = 3, AFTER_FAILURE_MS = 3_600_000;

export interface Daily { day: string; starts: number; done: boolean }

export interface CronsOptions {
  run: (cron: string) => Promise<void>;
  /** The last daily run; null: this deployment never had one, and its first is the next 03:17. */
  kept: () => Promise<Daily | null>;
  keep: (d: Daily) => Promise<void>;
  now?: () => number;
  /** How often the clock is looked at. */
  everyMs?: number;
}

/** `stop`: starts nothing more, and answers when what is under way has ended. */
export function startCrons(o: CronsOptions): { tick(): Promise<void>; stop(): Promise<void> } {
  const now = o.now ?? Date.now, going = new Map<string, Promise<void>>();
  let slot = Math.floor(now() / FIVE_MINUTES), stopped = false, notBefore = 0;
  const start = (cron: string, then: (ok: boolean) => Promise<void> = async () => undefined): void => {
    if (going.has(cron)) { logEvent("warn", "cron_still_going", { cron }); return; }
    going.set(cron, (async () => {
      let ok = true;
      try { await o.run(cron); } catch (e) { ok = false; logEvent("error", "cron_failed", { cron, error: e }); }
      try { await then(ok); } catch (e) { logEvent("error", "cron_not_noted", { cron, error: e }); }
      going.delete(cron);
    })());
  };
  const tick = async (): Promise<void> => {
    if (stopped) return;
    const t = now(), s = Math.floor(t / FIVE_MINUTES), day = dueDay(t);
    if (s !== slot) { slot = s; start(GUARD_CRON); }
    if (going.has(DAILY_CRON)) return;
    const last = await o.kept();
    if (stopped) return;
    // The first look ever, or a clock that was set back: from here on.
    if (last === null || last.day > day) { await o.keep({ day, starts: 0, done: true }); return; }
    const today: Daily = last.day === day ? last : { day, starts: 0, done: false };
    if (today.done || today.starts >= STARTS || (last.day === day && t < notBefore)) return;
    const mine = { ...today, starts: today.starts + 1 };
    await o.keep(mine);
    if (stopped) return;
    start(DAILY_CRON, async (ok) => { if (ok) await o.keep({ ...mine, done: true }); else notBefore = now() + AFTER_FAILURE_MS; });
  };
  let looking = false;
  const look = (): void => {
    if (looking) return;
    looking = true;
    void tick().catch((e: unknown) => { logEvent("error", "cron_clock_failed", { error: e }); }).finally(() => { looking = false; });
  };
  const timer = setInterval(look, o.everyMs ?? 5_000);
  look();
  return { tick, stop: async () => { stopped = true; clearInterval(timer); await Promise.all([...going.values()]); } };
}
