// The day a moment falls on for the people who read it: Amsterdam's. What a pilot leaves behind and the monthly mail
// print these; the portal and the exports count in UTC.
const AMSTERDAM = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" });
/** A moment's day in Amsterdam, as "2026-11-30"; a day without a time stays that day. */
export function localDay(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T/.test(iso)) return iso;
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? iso : AMSTERDAM.format(t);
}
/** The month a moment falls in there: "2026-11". */
export const localMonth = (iso: string): string => localDay(iso).slice(0, 7);
/** The moment a day begins there, as an ISO time: 00:00 in Amsterdam is one or two hours before it is in UTC. */
export function dayStart(day: string): string {
  const utc = Date.parse(`${day}T00:00:00.000Z`), two = new Date(utc - 7_200_000).toISOString();
  return localDay(two) === day ? two : new Date(utc - 3_600_000).toISOString();
}
