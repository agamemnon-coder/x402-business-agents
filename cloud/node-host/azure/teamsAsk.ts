// What somebody can ask Purser in Teams, and the answer (./teams.ts POST /v1/teams/bot): /due, /stopped and /why with an invoice's number.
// Code picks the question from a few words and code answers it, from the tab's own list (./teamsView.ts) for the person who asks: a figure, a line,
// the time and where it comes from, with one link to it in Purser. No model reads what was typed.
//
// Nothing that is typed does anything. "Pay", "approve", "ok" get one fixed sentence; there is no route behind it (test/teams-ask.test.ts walks
// them). What the asker typed is not said back, and what a supplier wrote comes only as words in a run of text.
import { plain } from "../../src/alertWords.js";
import { localDay } from "../../src/localDay.js";
import type { Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";
import { card, message, paymentMessage, run } from "./teamsNotices.js";
import type { Tied } from "./teamsTies.js";
import { INVOICE_ID, pageOf, paymentsOf, stillToPay, together, whyWords, type Payment } from "./teamsView.js";
import { capital, dayWords, localClock, money, word, type Lang, type RowWord } from "./teamsWords.js";

export type Ask = { kind: "due" | "stopped" | "act" | "help" } | { kind: "why"; of: string[] };
const DUE = /^(?:due|open|openstaand|vervalt)$/, STOPPED = /^(?:stopped|tegengehouden|gestopt)$/, WHY = /^(?:why|waarom)$/;
/** Words that ask for something to be done. They change only which fixed sentence comes back. */
const ACT = /(?:^|[^\p{L}])(?:pay|paid|approve[ds]?|approval|sign|ok|okay|yes|yep|go|confirm|agree[ds]?|accept|release|send|transfer|proceed|unblock|cancel|reject|change|delete|betaal|betalen|goedkeuren|goedgekeurd|keur|akkoord|teken|tekenen|ja|prima|doe|vrijgeven|overmaken|stuur|annuleer|wijzig|verwijder)(?![\p{L}])/iu;
/** What a message asks. An invoice's number is taken as it was typed: whole, and each word of it with a figure in it. */
export function askOf(text: string): Ask {
  const said = text.slice(0, 2_000).replace(/<at[^>]*>[^<]{0,200}<\/at>/gi, " ").replace(/<[^>]{0,200}>|&nbsp;/gi, " ").replace(/&amp;/gi, "&").normalize("NFKC").replace(/\s+/g, " ").trim().replace(/^\//, "");
  const [first = "", ...rest] = said.split(" "), verb = first.toLowerCase().replace(/[?!.:]+$/, "");
  if (WHY.test(verb)) { const all = rest.join(" ").replace(/[?!.\s]+$/, ""); return { kind: "why", of: [...new Set([all, ...all.split(" ").filter((x) => /\d/.test(x))].map((x) => x.replace(/^[#"'(]+|[,"')]+$/g, "")).filter((x) => x && x.length <= 60))].slice(0, 6) }; }
  if (ACT.test(said)) return { kind: "act" };
  return { kind: DUE.test(verb) ? "due" : STOPPED.test(verb) ? "stopped" : "help" };
}

const large = (text: string) => run(text, { size: "Large", weight: "Bolder" }), line = (text: string, o: object = {}) => run(text, o, { spacing: "Small" });
const count = (l: Lang, one: RowWord, many: RowWord, n: number): string => (n ? word(l, n === 1 ? one : many, { n }) : "");
/** When, and where the figure comes from: under every answer about a company. */
const source = (l: Lang, now: Date, more = "") => ({ type: "TextBlock", text: `${word(l, "test")}. ${word(l, "a_from", { t: localClock(now) })}${more ? ` ${more}` : ""}`, isSubtle: true, wrap: true, spacing: "Large" });
const byDue = (a: Payment, b: Payment) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.id.localeCompare(b.id);
const SHOWN = 4;
const nameOf = (p: Payment, l: Lang): string => p.supplier || word(l, "supplier");

/** For whoever Purser does not know: how to be known, and nothing of any company. */
export const strangerAnswer = (l: Lang, origin: string): object => message(`${word(l, "a_tie")}.`, card(l, [large(`${word(l, "a_tie")}.`), line(word(l, "a_tie_say"))], word(l, "a_tie_go"), `${origin}/#/connections`));
/** The same for everybody, whatever was typed. */
export const actAnswer = (l: Lang, origin: string): object => message(`${word(l, "a_act")}.`, card(l, [large(`${word(l, "a_act")}.`), line(word(l, "a_act_say"))], word(l, "sum_open"), `${origin}/`));
export const helpAnswer = (l: Lang, origin: string): object => message(`${word(l, "a_help")}.`, card(l, [large(`${word(l, "a_help")}.`), ...(["due", "stopped", "why NK-88120"] as const).map((c, i) => ({ type: "RichTextBlock", spacing: i ? "Small" : "Medium", inlines: [{ type: "TextRun", text: `/${c}  `, weight: "Bolder" }, { type: "TextRun", text: word(l, (["a_h_due", "a_h_stopped", "a_h_why"] as const)[i]!) }] }))], word(l, "sum_open"), `${origin}/`, false));

export async function answerOf(sql: Sql, tie: Tied, ask: Ask, o: { now: Date; origin: string }): Promise<object> {
  const l = tie.lang, who = { tenantId: tie.tenant_id, role: tie.role }, { now, origin } = o, today = localDay(now.toISOString());
  if (ask.kind === "act") return actAnswer(l, origin);
  if (ask.kind === "help") return helpAnswer(l, origin);
  if (ask.kind === "why") {
    const ids = await found(sql, tie.tenant_id, ask.of), { items } = ids.length ? await paymentsOf(sql, who, now, ids, true) : { items: [] };
    if (!items.length) return message(`${word(l, "a_none")}.`, card(l, [large(`${word(l, "a_none")}.`), line(word(l, "a_none_say"))], word(l, "sum_open"), `${origin}/`));
    // The very message this payment has of its own (./teamsNotices.ts), so the two say the same.
    if (items.length === 1) return paymentMessage(items[0]!, { now, lang: l, origin, asked: true }).activity;
    return message(`${word(l, "a_which", { n: items.length })}.`, card(l, [large(`${word(l, "a_which", { n: items.length })}.`), ...items.slice(0, SHOWN).flatMap((p) => [line(`${nameOf(p, l)}, ${money(p.amount, p.currency, l)}`, { weight: "Bolder" }), line(`${p.id}. ${word(l, p.label)}. ${whyWords(p.why, l)}.`)]), source(l, now)], word(l, "sum_open"), `${origin}/#/invoices`));
  }
  const { items, cut } = await paymentsOf(sql, who, now), of = (s: Payment["state"]) => items.filter((p) => p.state === s), stopped = of("stopped"), unsure = of("unsure"), back = of("sent_back"), rows = (ask.kind === "due" ? items.filter(stillToPay) : stopped).sort(byDue), n = rows.length;
  // More than are read at once: a sum of them would be too low, so there is none.
  const sum = n && !cut ? together(rows, l) : null, top = [...(sum ? [run(sum, { size: "ExtraLarge", weight: "Bolder" })] : []), ...(cut ? [line(word(l, "cut"))] : [])];
  if (ask.kind === "stopped") {
    const head = n ? count(l, "a_stop1", "a_stop", n) : word(l, "a_stop0");
    return message(`${head}.`, card(l, [...top, large(`${head}.`), ...rows.slice(0, SHOWN).flatMap((p) => [run(`${nameOf(p, l)}, ${money(p.amount, p.currency, l)}`, { weight: "Bolder" }, { spacing: "Medium" }), line(`${whyWords(p.why, l)}.`)]), ...(n > SHOWN ? [line(word(l, "more", { n: n - SHOWN }))] : []), source(l, now)], word(l, "sum_open"), n === 1 ? pageOf(origin, rows[0]!.id) : `${origin}/#/invoices`));
  }
  const head = n ? count(l, "a_due1", "a_due", n) : word(l, "a_due0"), due = rows.flatMap((p) => (p.due ? [p.due] : [])), late = due.filter((d) => d < today).length;
  const parts = [count(l, "a_w1", "a_w", of("waits").filter(stillToPay).length), count(l, "a_r1", "a_r", of("ready").filter(stillToPay).length), count(l, "a_g1", "a_g", of("signed").filter(stillToPay).length)].filter(Boolean);
  const when = late ? word(l, "sum_late", { n: late }) : due[0] ? word(l, "sum_first", { day: dayWords(due[0], today, l) }) : "", not = [count(l, "sum_stop1", "sum_stop", stopped.length), count(l, "a_maybe1", "a_maybe", unsure.length), count(l, "a_back1", "a_back", back.length)].filter(Boolean);
  return message(`${head}.`, card(l, [...top, large(`${head}.`), ...(n ? [line(`${n === 1 ? word(l, rows[0]!.label) : capital(parts.join(", "))}.`)] : []), ...(when ? [line(`${capital(when)}.`, late ? { color: "Warning", weight: "Bolder" } : {})] : []), ...(not.length ? [line(`${word(l, "a_not")}: ${not.join(", ")}.`)] : []), source(l, now)], word(l, "sum_open"), `${origin}/`));
}

/** The invoices of this company that have this number, or this name in Purser. Case is the asker's own. */
async function found(sql: Sql, tenantId: string, of: readonly string[]): Promise<string[]> {
  const all = [...new Set(of.flatMap((x) => [x, x.toUpperCase(), x.toLowerCase()]))], db = new TenantDb(sql, tenantId);
  if (!all.length) return [];
  const ids = all.filter((x) => INVOICE_ID.test(x)), rows = [...(ids.length ? await db.select<{ id: string }>("invoices", { id: { in: ids } }) : []), ...await db.select<{ id: string }>("invoices", { invoice_no: { in: all } }, { order: ["id"], limit: 20 })];
  return [...new Set(rows.map((r) => plain(r.id, 64)))].filter((x) => INVOICE_ID.test(x));
}
