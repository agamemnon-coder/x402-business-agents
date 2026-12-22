// Dates as the owner reads them, in Dutch time and both languages.
import type { Words } from "./api.js";

const ZONE = "Europe/Amsterdam";
export const DAY_MS = 86_400_000;
const say = (o: Intl.DateTimeFormatOptions, t: number): Words => ({
  en: new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, ...o }).format(t).replace(",", ""),
  nl: new Intl.DateTimeFormat("nl-NL", { timeZone: ZONE, ...o }).format(t).replace(",", ""),
});
const ms = (at: string | number): number => (typeof at === "number" ? at : Date.parse(at));

/** "28 December 2026" / "28 december 2026" */
export const dayWords = (at: string | number): Words => say({ day: "numeric", month: "long", year: "numeric" }, ms(at));
/** "Monday 28 December, 14:43" / "maandag 28 december, 14:43": the hour matters. */
export function hourWords(at: string | number): Words {
  const d = say({ weekday: "long", day: "numeric", month: "long" }, ms(at)), h = say({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }, ms(at));
  return { en: `${d.en}, ${h.en}`, nl: `${d.nl}, ${h.nl}` };
}
/** The day in Amsterdam, YYYY-MM-DD. */
export const dayOf = (at: number): string => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
/** The next time it is `hour` o'clock in Amsterdam, after `at`. */
export function nextMorning(at: number, hour = 6): number {
  let t = Math.floor(at / 3_600_000) * 3_600_000 + 3_600_000;
  while (localHour(t) !== hour) t += 3_600_000;
  return t;
}
/** The hour in Amsterdam, 0 to 23. */
export const localHour = (t: number): number => Number(new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", hourCycle: "h23" }).format(t));
