// The days nobody looks at the bank: weekends and the Dutch public holidays (the days most of the EU shares are among
// them). Pure, by calendar rule; no table to keep up.

const DAY = 86_400_000;
/** Easter Sunday (the Gregorian rule), as a UTC day. */
export function easter(y: number): number {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = b >> 2, e = b % 4, g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30, i = c >> 2, k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1);
}
const cache = new Map<number, Set<number>>();
function holidays(y: number): Set<number> {
  let s = cache.get(y);
  if (!s) {
    const e = easter(y);
    // New Year, Good Friday, Easter Monday, King's Day, Labour Day (the banks'), Ascension, Whit Monday, Christmas (two days).
    s = new Set([Date.UTC(y, 0, 1), e - 2 * DAY, e + DAY, Date.UTC(y, 3, 27), Date.UTC(y, 4, 1), e + 39 * DAY, e + 50 * DAY, Date.UTC(y, 11, 25), Date.UTC(y, 11, 26)]);
    cache.set(y, s);
  }
  return s;
}
export function closed(ms: number): boolean {
  const day = Math.floor(ms / DAY) * DAY, wd = new Date(day).getUTCDay();
  return wd === 0 || wd === 6 || holidays(new Date(day).getUTCFullYear()).has(day);
}
/** How many closed days follow the day of `ms`: 2 before a weekend, 3 or more before a long one. */
export function closedAfter(ms: number): number {
  let n = 0;
  while (n < 10 && closed(ms + (n + 1) * DAY)) n++;
  return n;
}
/** The next working day's morning after `ms`, at 07:00 UTC: eight or nine o'clock in the Netherlands. */
export function nextMorning(ms: number): number {
  let day = Math.floor(ms / DAY) * DAY;
  while (closed(day) || day + 7 * 3_600_000 <= ms) day += DAY;
  return day + 7 * 3_600_000;
}
