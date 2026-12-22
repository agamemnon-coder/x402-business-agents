// Chief (22 Dec 2026): what opens Today and what goes to the phone in the morning. The items and their order are ./today.ts's;
// Chief only says how many there are and of what kind. No model writes, chooses or hides anything here: a sentence made of
// counts needs none, and it cannot be talked into another one by the words of a mail.
import { GROUPS, type Group, type Item, type Words } from "./api.js";
import { dayOf, localHour } from "./when.js";

const NUM: Record<"en" | "nl", readonly string[]> = { en: ["No", "One", "Two", "Three"], nl: ["Geen", "Eén", "Twee", "Drie"] };
const FIRST: Record<Group, Words> = {
  legal: { en: "The first has a term the law sets.", nl: "Voor de eerste geldt een wettelijke termijn." },
  security: { en: "The first is about money or security.", nl: "De eerste gaat over geld of veiligheid." },
  person: { en: "Someone waits for the first.", nl: "Bij de eerste wacht iemand op je." },
  other: { en: "Nothing is urgent.", nl: "Niets heeft haast." },
};
/** The line above Today's items; null when there is nothing to do, which the page says itself. */
export function opening(today: readonly Item[]): Words | null {
  const n = today.length, first = today[0];
  if (!first) return null;
  const one = n === 1, say = one ? { legal: { en: "The law sets its term.", nl: "Er geldt een wettelijke termijn." }, security: { en: "It is about money or security.", nl: "Het gaat over geld of veiligheid." }, person: { en: "Someone waits for you.", nl: "Er wacht iemand op je." }, other: { en: "It is not urgent.", nl: "Het heeft geen haast." } }[first.group] : FIRST[first.group];
  return { en: `${NUM.en[n] ?? n} thing${one ? "" : "s"} today. ${say.en}`, nl: `${NUM.nl[n] ?? n} ding${one ? "" : "en"} vandaag. ${say.nl}` };
}

const KIND: Record<Group, readonly [Words, Words]> = {
  legal: [{ en: "term set by law", nl: "wettelijke termijn" }, { en: "terms set by law", nl: "wettelijke termijnen" }],
  security: [{ en: "about money or security", nl: "over geld of veiligheid" }, { en: "about money or security", nl: "over geld of veiligheid" }],
  person: [{ en: "person waiting", nl: "iemand die wacht" }, { en: "people waiting", nl: "mensen die wachten" }],
  other: [{ en: "other", nl: "overig" }, { en: "other", nl: "overig" }],
};
export const MORNING = { from: 7, until: 11 } as const;
/** Whether the morning message is due: between 7 and 11 in Amsterdam, once a day, and only when there is something to do. */
export const morningDue = (now: number, sentDay: string | null, n: number): boolean => n > 0 && sentDay !== dayOf(now) && localHour(now) >= MORNING.from && localHour(now) < MORNING.until;
/** Counts and nothing else: no title, no company, no name. A phone's lock screen is read by whoever stands near it. */
export function morningWords(open: readonly Item[], inbox: string): { subject: string; text: string } {
  const line = (l: "en" | "nl") => GROUPS.flatMap((g) => { const n = open.filter((i) => i.group === g).length; return n ? [`${n} ${KIND[g][n === 1 ? 0 : 1][l]}`] : []; }).join(", ");
  return { subject: `Purser vandaag: ${open.length} te doen`, text: `${line("nl")}.\n${open.length} to do: ${line("en")}.\n${inbox}` };
}
