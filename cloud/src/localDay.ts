// The day a moment falls on for the people who read it: Amsterdam's. What a pilot leaves behind and the monthly mail
// print these; the portal and the exports count in UTC.
const AMSTERDAM = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" });
/** A moment's day in Amsterdam, as "2026-11-30"; a day without a time stays that day. */
export function localDay(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T/.test(iso)) return iso;
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? iso : AMSTERDAM.format(t);
}
