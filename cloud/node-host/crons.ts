// The Worker's two cron triggers (../wrangler.jsonc "triggers"), as one clock in this process: Sentinel Guard and what goes
// with it every five minutes, and the daily run at 03:17 UTC. Cloudflare keeps such a clock outside the Worker; here:
//   - the day whose run has started is kept in the cloud's database, before it starts. A host that was down at 03:17 starts
//     it when it is back; one that dies in it does not start it again that day, as Cloudflare does not either;
//   - a run that is still going when its next turn comes keeps it: the same job never runs beside itself.
import { GUARD_CRON } from "../src/guard.js";
import { logEvent } from "../src/log.js";

export const DAILY_CRON = "17 3 * * *";
const FIVE_MINUTES = 5 * 60_000, DAY = 86_400_000, AT_0317 = (3 * 60 + 17) * 60_000;

/** The last 03:17 UTC that is not after `now`, as its date. */
const dueDay = (now: number): string => new Date(Math.floor((now - AT_0317) / DAY) * DAY).toISOString().slice(0, 10);

export interface CronsOptions {
  run: (cron: string) => Promise<void>;
  /** The date of the last daily run that was started; null: this deployment never had one, and its first is the next 03:17. */
  lastDay: () => Promise<string | null>;
  setLastDay: (day: string) => Promise<void>;
  now?: () => number;
  /** How often the clock is looked at. */
  everyMs?: number;
}

export function startCrons(o: CronsOptions): { tick(): Promise<void>; stop(): void } {
  const now = o.now ?? Date.now, going = new Set<string>();
  let slot = Math.floor(now() / FIVE_MINUTES), stopped = false;
  const start = (cron: string): void => {
    if (going.has(cron)) { logEvent("warn", "cron_still_going", { cron }); return; }
    going.add(cron);
    void o.run(cron).catch((e: unknown) => { logEvent("error", "cron_failed", { cron, error: e }); }).finally(() => { going.delete(cron); });
  };
  const tick = async (): Promise<void> => {
    const t = now(), s = Math.floor(t / FIVE_MINUTES), day = dueDay(t);
    if (s !== slot) { slot = s; start(GUARD_CRON); }
    const last = await o.lastDay();
    if (stopped || last === day) return;
    await o.setLastDay(day);
    // A clock set back is no new day.
    if (last !== null && last < day) start(DAILY_CRON);
  };
  let looking = false;
  const look = (): void => {
    if (looking) return;
    looking = true;
    void tick().catch((e: unknown) => { logEvent("error", "cron_clock_failed", { error: e }); }).finally(() => { looking = false; });
  };
  const timer = setInterval(look, o.everyMs ?? 5_000);
  look();
  return { tick, stop: () => { stopped = true; clearInterval(timer); } };
}
