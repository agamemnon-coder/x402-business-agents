// The day a bank and the books mean: the calendar day where the company works, not the UTC one. Between midnight and
// 01:00 in the Netherlands (02:00 in summer) UTC still says yesterday, and on 1 January last year (24 Dec 2026).

export const BUSINESS_ZONE = "Europe/Amsterdam";
const day = new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

/** The business day of a moment, YYYY-MM-DD. */
export const businessDay = (at: Date | string): string => day.format(typeof at === "string" ? new Date(at) : at);
