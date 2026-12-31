// The days on which a euro payment between two companies is settled (31 Dec 2026): not a Saturday or a Sunday, and not one of
// the six days on which TARGET, the euro's settlement system, is closed: 1 January, Good Friday, Easter Monday, 1 May, 25 and
// 26 December. Holidays of one country only (27 April, Ascension Day) are bank days: a transfer runs then.
//
// A day is a calendar day as YYYY-MM-DD, without a time or a zone; src/lib/businessDay.ts gives the one of a moment. A text
// that is no such day throws: what is worked out from a wrong date must not look right.

const DAY_MS = 86_400_000;
const at = (day: string): Date => {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T00:00:00Z`) : new Date(NaN);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== day) throw new RangeError("not a calendar day like 2026-12-31");
  return d;
};
const plus = (day: string, n: number): string => new Date(at(day).getTime() + n * DAY_MS).toISOString().slice(0, 10);

/** Easter Sunday of a year in the Gregorian calendar (the anonymous rule of 1876). */
function easter(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return `${String(y).padStart(4, "0")}-${String(Math.floor(n / 31)).padStart(2, "0")}-${String((n % 31) + 1).padStart(2, "0")}`;
}

/** Whether a euro transfer is settled on this day. */
export function isBankDay(day: string): boolean {
  const d = at(day), week = d.getUTCDay();
  if (week === 0 || week === 6 || ["01-01", "05-01", "12-25", "12-26"].includes(day.slice(5))) return false;
  const sunday = easter(d.getUTCFullYear());
  return day !== plus(sunday, -2) && day !== plus(sunday, 1);
}

/** This day when it is a bank day, else the last bank day before it: the last day to pay a bill that is due on a closed day. */
export function bankDayOnOrBefore(day: string): string {
  while (!isBankDay(day)) day = plus(day, -1);
  return day;
}

/**
 * The bank day `n` bank days after this day, or before it when `n` is negative; the day itself is never counted, a bank day or
 * not: one bank day after a Friday, a Saturday and a Sunday is the Monday. 0 gives the day itself, also when it is closed.
 */
export function addBankDays(day: string, n: number): string {
  if (!Number.isSafeInteger(n) || Math.abs(n) > 10_000) throw new RangeError("a whole number of bank days");
  at(day);
  for (let left = Math.abs(n); left > 0; ) { day = plus(day, n < 0 ? -1 : 1); if (isBankDay(day)) left--; }
  return day;
}
