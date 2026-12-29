// How a paper writes its fields, one rule for both readers: the engine's parser (src/ap/reading.ts) and a person's own device
// (cloud/src/ownRead.ts, by its source). Pure.

/**
 * In which order a paper writes the days with a stroke ("12/03/2026"): the day first, as nearly everywhere, or the month first, as
 * in the United States. Another day on the paper settles it: no month is above 12. With none, a bill in American dollars is
 * "open": nobody can tell, so such a day is not read (29 Dec 2026: 3 December was read as 12 March).
 */
export function strokeOrder(text: string): "day" | "month" | "open" {
  let day = false, month = false;
  for (const m of text.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})\/(?:\d{4}|\d{2})(?![\d/])/g)) { if (Number(m[1]) > 12 && Number(m[2]) <= 12) day = true; if (Number(m[2]) > 12 && Number(m[1]) <= 12) month = true; }
  if (day !== month) return month ? "month" : "day";
  return /(?<![A-Z])(?:US|USD\s*)?\$\s*\d|\bUSD\b/.test(text) && !/(?:CA|AU|NZ|HK|SG|C|A)\$|\b(?:CAD|AUD|NZD|HKD|SGD)\b/.test(text) ? "open" : "day";
}
