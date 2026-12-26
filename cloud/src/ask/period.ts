// The period a question asks for, read by code in English and Dutch: a day, a week, a month, a quarter, a year, the last
// so many days, or everything since one of these. Days are the books' days (UTC, as cloud/src/dashboard.ts counts them).
// A period it cannot read is said to be one ("unknown"), so that no answer passes a total of all time off as last month's.

/** From `since` up to, not including, `until` (days), and how an answer names it. `quarter` when it is exactly one. */
export interface Period { since: string; until: string; en: string; nl: string; quarter?: string }

const EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const NL = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
const SHORT = [["jan"], ["feb"], ["mar", "mrt"], ["apr"], [], ["jun"], ["jul"], ["aug"], ["sep", "sept"], ["oct", "okt"], ["nov"], ["dec"]];
const MONTH = new Map<string, number>([...EN, ...NL].map((m, i) => [m.toLowerCase(), i % 12]));
const ABBR = new Map<string, number>(SHORT.flatMap((l, i) => l.map((m) => [m, i] as [string, number])));
const LAST = "last|previous|past|vorige?|afgelopen|laatste", THIS = "this|current|deze|dit|huidige?";
const NAMES = [...MONTH.keys(), ...ABBR.keys()].join("|");
const YEAR = `(?:\\s+(?:of\\s+|van\\s+)?((?:20\\d\\d)(?![\\d-])|(?:${LAST}|this|dit)\\s+(?:year|jaar)))?`;
/** A month or a weekday is never a supplier's name on its own (./own.ts). */
export const DATE_WORD = new RegExp(`^(?:${[...MONTH.keys(), "(?:mon|tues|wednes|thurs|fri|satur|sun)day", "(?:maan|dins|woens|donder|vrij|zater|zon)dag", "Q[1-4]"].join("|")})$`, "i");
/** Words about time that no rule below reads: with one of them left, the period asked for is not known. */
const LEFT = /(?<!\b(?:which|what|due|welke)\s)\b(?:days?|weeks?|months?|quarters?|years?|weekend|dag(?:en)?|weken|maand(?:en)?|kwarta(?:al|len)|ja(?:ar|ren)|halfjaar|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|(?:maan|dins|woens|donder|vrij|zater|zon)dag(?:en)?|spring|summer|autumn|winter|lente|zomer|herfst|recently|lately|onlangs|ago|geleden|between|tussen|until|monthly|weekly|yearly|daily|maandelijks|wekelijks|jaarlijks|dagelijks)\b|(?<![\w-]|(?:[€$£]|EUR)\s?)(?:20\d\d(?:-\d\d-\d\d)?|\d{1,2}[-/]\d{1,2}(?:[-/]\d{2,4})?)(?![\w-])/gi;

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const said = (day: string, year = true): [string, string] => { const [y, m, d] = day.split("-").map(Number) as [number, number, number]; return [`${d} ${EN[m - 1]}${year ? ` ${y}` : ""}`, `${d} ${NL[m - 1]}${year ? ` ${y}` : ""}`]; };

/**
 * The period of a question; null when it asks for none. `named` says whether a word is part of one of the company's
 * suppliers' names ("April Design"). `rest`: the question without the words of its period.
 */
export function periodOf(question: string, now: Date, named: (word: string) => boolean = () => false): { period: Period | "unknown" | null; rest: string } {
  // A follow-up is read behind the question before it: the last sentence that names a period is the one asked for.
  const parts = question.split(/(?<=[?!.])\s+|\n+/);
  let period: Period | "unknown" | null = null;
  for (let i = parts.length - 1; i >= 0; i--) { const r = one(parts[i]!, now, named); parts[i] = r.rest; period ??= r.period; }
  return { period, rest: parts.join("\n") };
}

function one(sentence: string, now: Date, named: (word: string) => boolean): { period: Period | "unknown" | null; rest: string } {
  const Y = now.getUTCFullYear(), M = now.getUTCMonth(), today = iso(Y, M, now.getUTCDate()), found: Period[] = [];
  let rest = sentence, bad = false;
  const read = (re: string, to: (m: RegExpExecArray) => Period | null) => {
    const r = new RegExp(`(?:\\b(since|sinds|vanaf|until|till|tot(?:\\s+en\\s+met)?|t/m|before)\\s+)?(?<![\\w-])(?:${re})(?![\\w-])`, "giu");
    for (let m = r.exec(rest); m; m = r.exec(rest)) {
      const p = to(m);
      if (!p) continue;
      const from = m[1]?.toLowerCase();
      if (from && !/^(since|sinds|vanaf)$/.test(from)) bad = true;
      const [en, nl] = said(p.since);
      found.push(from ? { since: p.since, until: plus(today, 1), en: `since ${en}`, nl: `sinds ${nl}` } : p);
      rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`; r.lastIndex = m.index;
    }
  };
  const yearOf = (s: string | undefined): number | null => (!s ? null : /^\d/.test(s) ? Number(s) : /^(this|dit)/i.test(s) ? Y : Y - 1);
  const day = (since: string, en: string, nl: string): Period => ({ since, until: plus(since, 1), en, nl });
  const span = (since: string, until: string, en: string, nl: string, was: string | null = null): Period => ({ since, until, en: was === null ? `in ${en}` : `${/^t/i.test(was) ? "this" : "last"} ${was.slice(1)} (${en})`, nl: was === null ? `in ${nl}` : `${NLW[was]} (${nl})` });
  const month = (y: number, m: number, was: string | null = null) => span(iso(y, m, 1), iso(y, m + 1, 1), `${EN[((m % 12) + 12) % 12]} ${iso(y, m, 1).slice(0, 4)}`, `${NL[((m % 12) + 12) % 12]} ${iso(y, m, 1).slice(0, 4)}`, was);
  const quarter = (y: number, q: number, was: string | null = null): Period => ({ ...span(iso(y, q * 3, 1), iso(y, q * 3 + 3, 1), `Q${q + 1} ${y}`, `kwartaal ${q + 1} van ${y}`, was), quarter: `${y}Q${q + 1}` });
  const year = (y: number, was: string | null = null) => span(iso(y, 0, 1), iso(y + 1, 0, 1), String(y), String(y), was);
  const Q = Math.floor(M / 3), nth: Record<string, number> = { first: 0, eerste: 0, second: 1, tweede: 1, third: 2, derde: 2, fourth: 3, vierde: 3 };
  /** The latest one that has begun, unless the question names its year. */
  const latest = (y: number | null, past: boolean) => y ?? (past ? Y : Y - 1);

  // All the time there was is no period of its own.
  rest = rest.replace(/\b(so far|to date|tot nu(?: toe)?|tot dusver)\b/gi, " ");
  read("today|vandaag", () => day(today, "today", "vandaag"));
  read("day before yesterday|eergisteren", () => { const d = plus(today, -2), [en, nl] = said(d); return day(d, `on ${en}`, `op ${nl}`); });
  read("yesterday|gisteren", () => day(plus(today, -1), "yesterday", "gisteren"));
  read(`(?:the\\s+|de\\s+)?(?:${LAST})\\s+(\\d{1,3})\\s+(days?|dagen|weeks?|weken)`, (m) => {
    const n = Number(m[2]), days = /^d/i.test(m[3]!) ? n : n * 7;
    return n ? { since: plus(today, 1 - days), until: plus(today, 1), en: `in the last ${days} days`, nl: `in de laatste ${days} dagen` } : null;
  });
  // One day of a month, before the month itself.
  read(`(?:on\\s+|op\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th|e)?\\s+(?:of\\s+)?(${NAMES})${YEAR}|(?:on\\s+)?(${NAMES})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d\\d))?`, (m) => {
    const w = (m[3] ?? m[5])!.toLowerCase(), mo = (MONTH.get(w) ?? ABBR.get(w))!, d = Number(m[2] ?? m[6]);
    if (d < 1 || d > 31) return null;
    const y = latest(yearOf(m[4] ?? m[7]), iso(Y, mo, d) <= today), at = iso(y, mo, d), [en, nl] = said(at);
    return day(at, `on ${en}`, `op ${nl}`);
  });
  read(`(?:(in|during|for|of|from|over|van|voor)\\s+)?(?:(${LAST}|${THIS})\\s+)?(${NAMES})${YEAR}`, (m) => {
    const w = m[4]!.toLowerCase(), full = MONTH.get(w), mo = (full ?? ABBR.get(w))!, at = m[1] || /^(in|during|over)$/i.test(m[2] ?? "");
    // "Jan" is a name too: a short month needs its "in" or its year.
    if (full === undefined && !at && !m[5]) return null;
    // "may" is also a verb, and "April Design" a supplier.
    if (w === "may" && !m[1] && !m[2] && !m[3] && !m[5]) return null;
    if (named(w) && !at && !m[5]) return null;
    return month(latest(yearOf(m[5]), mo < M || (mo === M && !new RegExp(`^(?:${LAST})$`, "i").test(m[3] ?? ""))), mo);
  });
  read("(20\\d\\d)[- ]?Q([1-4])", (m) => quarter(Number(m[2]), Number(m[3]) - 1));
  read(`(?:in\\s+|over\\s+)?(?:the\\s+|het\\s+)?(?:Q([1-4])|(first|second|third|fourth|eerste|tweede|derde|vierde|[1-4](?:e|st|nd|rd|th))\\s+(?:quarter|kwartaal)|kwartaal\\s+([1-4]))${YEAR}`, (m) => {
    const q = m[2] ? Number(m[2]) - 1 : m[4] ? Number(m[4]) - 1 : nth[m[3]!.toLowerCase()] ?? Number(m[3]![0]) - 1;
    return quarter(latest(yearOf(m[5]), q <= Q), q);
  });
  read(`(?:in\\s+|over\\s+)?(?:the\\s+|de\\s+|het\\s+)?(?:(${LAST})|(${THIS}))\\s+(?:calendar\\s+)?(week|month|maand|quarter|kwartaal|year|jaar)`, (m) => {
    const back = m[2] ? 1 : 0, w = m[4]!.toLowerCase(), t = back ? "l" : "t";
    if (w === "week") {
      const mon = plus(today, -((now.getUTCDay() + 6) % 7) - 7 * back), a = said(mon, false), b = said(plus(mon, 6));
      return span(mon, plus(mon, 7), `${a[0]} to ${b[0]}`, `${a[1]} t/m ${b[1]}`, `${t}week`);
    }
    if (w === "month" || w === "maand") return back ? month(Y, M - 1, "lmonth") : { ...month(Y, M), en: "this month", nl: "deze maand" };
    if (w === "quarter" || w === "kwartaal") return back ? quarter(Q ? Y : Y - 1, Q ? Q - 1 : 3, "lquarter") : quarter(Y, Q, "tquarter");
    return year(Y - back, `${t}year`);
  });
  read("(?:(?:in|of|for|during|over|van|voor)\\s+)?(?:year\\s+|jaar\\s+)?(20\\d\\d)", (m) => (Number(m[2]) <= Y && !/(?:[€$£]|EUR)\s?$/i.test(rest.slice(0, m.index)) ? year(Number(m[2])) : null));
  const open = [...rest.matchAll(LEFT)].some((m) => !named(m[0].toLowerCase()));
  return { period: bad || open || found.length > 1 ? "unknown" : found[0] ?? null, rest };
}
const NLW: Record<string, string> = { tweek: "deze week", lweek: "vorige week", lmonth: "vorige maand", tquarter: "dit kwartaal", lquarter: "vorig kwartaal", tyear: "dit jaar", lyear: "vorig jaar" };
