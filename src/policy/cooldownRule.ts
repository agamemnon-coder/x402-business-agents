// The cancel window's setting (src/policy/cooldown.ts, 30 Nov), on its own with no imports, so the CFO policy's rules
// (src/policy/rules.ts) and what loosens them (src/policy/loosens.ts, pure) read it without the window's ledger code.

/** The one thing it asks of a ledger (better-sqlite3's handle has it): no import, so the relay Worker, which reads
 *  loosens.ts, does not type-check the ledger's own code (src/db/open.ts). */
type DB = { prepare(sql: string): { get(...params: unknown[]): unknown } };

/** The CFO policy setting: minutes an approved payment waits before it runs. "0" (the default) is off. */
export const COOLDOWN_KEY = "approval.cooldown_minutes";
/**
 * The windows the CFO may choose, in minutes; a longer one tightens, a shorter one or none loosens. At most 30: a
 * payment's signed terms must outlive its window (they expire, and the executor refuses expired terms), and an FX quote
 * they lock is good for an hour at most at Airwallex (planningFor).
 */
export const COOLDOWN_CHOICES = ["0", "5", "10", "15", "30"] as const;

/** The window the policy sets now, in whole minutes; anything unreadable is 0 (the window recorded at approval still holds). */
export function cooldownMinutes(db: DB): number {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(COOLDOWN_KEY) as { value: string } | undefined;
  const n = /^\d{1,5}$/.test(row?.value ?? "") ? Number(row!.value) : 0;
  return Number.isSafeInteger(n) ? n : 0;
}

/**
 * How a payment is planned while a window is set, so its terms outlive the wait: `ttlMs` (the payment's own time to
 * approve) plus the window, and an FX quote requested for at least that long (Airwallex's MIN_15, MIN_30 or HR_1).
 * With no window, as before: the TTL and the planner's own quote validity.
 */
export function planningFor(minutes: number, ttlMs: number): { ttlMs: number; quoteValidity: "MIN_15" | "MIN_30" | "HR_1" | null } {
  if (minutes <= 0) return { ttlMs, quoteValidity: null };
  const total = ttlMs + minutes * 60_000;
  return { ttlMs: total, quoteValidity: total <= 15 * 60_000 ? "MIN_15" : total <= 30 * 60_000 ? "MIN_30" : "HR_1" };
}

/** Whether a change of the window loosens the policy: shorter, off, or anything that is not a whole number of minutes. */
export function cooldownLoosens(from: string, to: string): boolean {
  const whole = (v: string) => (/^\d{1,5}$/.test(v) ? Number(v) : null);
  const [f, t] = [whole(from), whole(to)];
  return t === null || (f !== null && t < f);
}
