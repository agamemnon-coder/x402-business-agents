// A supplier's statement of account, part 3: the question a person can send (docs/statement.md). A text and nothing else: no
// address, no account, and no word of the statement but its numbers, days and amounts. Purser sends nothing.
import { fromCents } from "../lib/money.js";
import type { Compared, StatementItem } from "./compare.js";

export interface StatementDraft { lang: "nl" | "en"; subject: string; body: string }

const MONTHS = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  nl: ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"],
};
const W = {
  en: {
    subject: "Your statement of account", dated: "Your statement of account of {day}", hello: "Hello,", bye: "Kind regards,", of: " of {day}",
    intro: "We compared your statement with our books. Can you help us with the following?", total: "The lines on the statement do not add up to its total of {total}. Can you check it?",
    missing: "We did not receive these. Please send them:", paid: "We paid these, and they are still open on your statement. Can you check your side?", paid_on: ", paid on {day}",
    other: "These have another amount on your statement than in our books. Which one is right?", other_l: "{no}{of}: {amount} on the statement, {booked} with us", gone: "These are in our books and not on your statement. Is that right?",
    credits: "These credit notes are still open. Can you pay them back, or tell us which invoice you take them off?", credit_send: "This credit note is on your statement and we did not receive it. Please send it:", credit_gone: "We have these credit notes and they are not on your statement. Were they used?",
    like: "Are these the same invoice?", like_l: "{no}{of} on the statement, {other} with us",
  },
  nl: {
    subject: "Jullie rekeningoverzicht", dated: "Jullie rekeningoverzicht van {day}", hello: "Hallo,", bye: "Met vriendelijke groet,", of: " van {day}",
    intro: "Wij legden jullie overzicht naast onze boeken. Willen jullie ons helpen met het volgende?", total: "De regels op het overzicht tellen niet op tot het totaal van {total}. Willen jullie dat nakijken?",
    missing: "Deze hebben wij niet ontvangen. Willen jullie ze sturen?", paid: "Deze hebben wij betaald, en ze staan op jullie overzicht nog open. Willen jullie dat nakijken?", paid_on: ", betaald op {day}",
    other: "Deze hebben op jullie overzicht een ander bedrag dan in onze boeken. Welk bedrag klopt?", other_l: "{no}{of}: {amount} op het overzicht, {booked} bij ons", gone: "Deze staan in onze boeken en niet op jullie overzicht. Klopt dat?",
    credits: "Deze creditnota's staan nog open. Willen jullie ze terugbetalen, of zeggen van welke factuur jullie ze aftrekken?", credit_send: "Deze creditnota staat op jullie overzicht en hebben wij niet ontvangen. Willen jullie hem sturen?", credit_gone: "Deze creditnota's hebben wij, en ze staan niet op jullie overzicht. Zijn ze verrekend?",
    like: "Is dit dezelfde factuur?", like_l: "{no}{of} op het overzicht, {other} bij ons",
  },
} as const;

/** The question, in the supplier's language; null when there is nothing to ask. */
export function statementDraft(c: Compared, s: { lang: "nl" | "en"; asOf: string; total: number | null; differs: boolean; currency: string; company: string }): StatementDraft | null {
  const w = W[s.lang], put = (t: string, v: Record<string, string>) => t.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? "");
  const day = (d: string) => `${Number(d.slice(8))} ${MONTHS[s.lang][Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
  const money = (cents: number, cur: string) => { const [i, f] = fromCents(cents).split(".") as [string, string]; return `${cur} ${i.replace(/\B(?=(\d{3})+(?!\d))/g, s.lang === "nl" ? "." : ",")}${s.lang === "nl" ? "," : "."}${f}`; };
  const of = (d: string) => (d ? put(w.of, { day: day(d) }) : ""), amount = (i: { cents: number | null; currency: string }) => (i.cents === null ? "?" : money(i.cents, i.currency));
  const line = (i: StatementItem) => `- ${i.no}${of(i.date)}${i.cents === null ? "" : `, ${amount(i)}`}`;
  const parts: string[] = [], part = (head: string, rows: string[]) => { if (rows.length) parts.push([head, ...rows].join("\n")); };
  if (s.differs && s.total !== null) parts.push(put(w.total, { total: `${s.total < 0 ? "-" : ""}${money(Math.abs(s.total), s.currency)}` }));
  part(w.missing, c.missing.map(line));
  // Paid after the statement was made: it could not know, so there is nothing to ask.
  part(w.paid, c.paid_here.filter((i) => i.why !== "after").map((i) => line(i) + (i.paid_on ? put(w.paid_on, { day: day(i.paid_on) }) : "")));
  part(w.other, c.not_there.filter((i) => i.why === "other_amount" && i.booked?.cents != null).map((i) => `- ${put(w.other_l, { no: i.no, of: of(i.date), amount: amount(i), booked: amount(i.booked!) })}`));
  part(w.gone, c.not_there.filter((i) => i.why === "not_there").map(line));
  part(w.credits, c.credits.filter((i) => !i.why).map(line));
  part(w.credit_send, c.credits.filter((i) => i.why === "not_here").map(line));
  part(w.credit_gone, c.credits.filter((i) => i.why === "not_there").map(line));
  part(w.like, c.questions.filter((q) => q.why === "looks_like" || q.why === "other_year").map((q) => `- ${put(w.like_l, { no: q.no, of: of(q.date), other: `${q.other.no}${q.why === "other_year" ? of(q.other.date) : ""}` })}`));
  if (!parts.length) return null;
  return { lang: s.lang, subject: s.asOf ? put(w.dated, { day: day(s.asOf) }) : w.subject, body: [w.hello, "", w.intro, "", parts.join("\n\n"), "", w.bye, s.company].join("\n") };
}
