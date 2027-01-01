// What the checks said of one invoice, and why it is held, as something to look at and not only to read: which check found what, and the
// two accounts, the two sums, the two names or the two copies side by side. For the tab (./teamsPaper.ts), the message (./teamsNotices.ts)
// and the pane beside a mail (./teamsOutlook.ts), so the three show the same thing. Pure: it reads what the company's own record holds and
// decides nothing. The words of each finding are the console's own (../../src/consoleToday.ts); a check that did not run is in no list.
import { z } from "zod";
import { plain } from "../../src/alertWords.js";
import { heldReason, NEXT, TODAY_WORDS, WHY } from "../../src/consoleToday.js";
import { dayWords, money, word, type Lang, type RowWord } from "./teamsWords.js";

const text = (n: number) => z.string().max(n).catch("");
/** What Purser read of the invoice, as the cloud holds it: the account as its last four only (../../../src/ap/public.ts). */
export const Reading = z.object({ vendor: text(300), invoice_no: text(120), issue_date: text(10), due_date: text(10), currency: text(3), subtotal: text(20), tax: text(20), total: text(20), iban: text(60), account_number: text(60) });
export type Reading = z.infer<typeof Reading>;
const Signal = z.object({ code: text(40), asked: z.string().max(400).optional().catch(undefined), on_file: z.string().max(400).optional().catch(undefined) });
const Finding = z.object({ code: text(40), level: text(20), detail: text(4_000), of: z.string().max(80).optional().catch(undefined), replaced_by: z.string().max(80).optional().catch(undefined), twin_of: z.string().max(80).optional().catch(undefined), cleared: z.unknown().optional(), signals: z.array(Signal).max(20).optional().catch(undefined) });
export type Finding = z.infer<typeof Finding>;
/** One that does not read as a finding still holds: it is told as one, never left out. Null: the record holds no list, which is not an empty one. */
export const findingsOf = (raw: unknown): Finding[] | null => (Array.isArray(raw) ? raw.slice(0, 200).flatMap((f) => { const p = Finding.safeParse(f); return [p.success && p.data.code ? p.data : { code: "unknown", level: "review", detail: "" }]; }) : null);
export interface Held { id?: string; status: string; doc_kind?: string; findings: readonly Finding[]; reading: Reading }

/** An invoice's row as the reasons read it: the reading where there is one, else what the row's own columns say. */
export function heldOf(r: { vendor: string; invoice_no: string; due_date: string; currency: string; total: string; status: string }, body: Record<string, unknown>): Held {
  const own = { vendor: r.vendor, invoice_no: r.invoice_no, due_date: r.due_date, currency: r.currency, total: r.total, issue_date: body.issue_date, subtotal: body.subtotal, tax: body.tax };
  const read = body.reading && typeof body.reading === "object" ? Object.fromEntries(Object.entries(body.reading).filter(([, v]) => typeof v === "string" && v)) : {};
  return { ...(typeof body.id === "string" ? { id: body.id } : {}), status: r.status, ...(typeof body.doc_kind === "string" ? { doc_kind: body.doc_kind } : {}), findings: findingsOf(body.findings) ?? [], reading: Reading.parse({ ...own, ...read }) };
}

type Told = keyof (typeof TODAY_WORDS)["en"];
const told = (l: Lang, k: string, of = ""): string => (Object.hasOwn(TODAY_WORDS.en, k) ? TODAY_WORDS[l][k as Told] as string : TODAY_WORDS[l].w_person).replace("{id}", of);

// --- The checks -------------------------------------------------------------------------------------------------------

/** well: it ran and found nothing. stop: it holds the invoice. look: it stopped nothing, and a person should know. */
export interface CheckRow { is: "well" | "stop" | "look"; text: string }
/** Which of the few things a person knows a check is about; two checks of the same thing are one line. */
const ABOUT: Record<string, "account" | "supplier" | "sum" | "copy" | "words" | "sender"> = {
  bank_details_changed: "account", possible_fraud: "account", bank_change_language: "account", bic_unclear: "account", account_denied: "account", account_denied_before: "account", iban_invalid: "account", bank_details_invalid: "account", no_bank_details: "account", account_currency: "account", earlier_account_unread: "account", sandbox_second_account: "account",
  new_supplier: "supplier", lookalike_vendor: "supplier", mixed_scripts: "supplier", payee_blocked: "supplier",
  sum_mismatch: "sum", totals_mismatch: "sum", ambiguous_total: "sum", vat_unclear: "sum", vat_not_expected: "sum", far_above_usual: "sum",
  duplicate: "copy", possible_duplicate: "copy", rejected_before: "copy", rejected_renumbered: "copy", negotiated_before: "copy", credited_by_note: "copy",
  instructions_in_document: "words", hidden_text: "words", text_not_checked: "words", text_under_picture: "words", sender_unverified: "sender",
};
/** The checks that passed (docs/engine-events.md), in the order a person asks them. */
const PASSED: [code: string, about: string, word: RowWord][] = [["bank_on_file", "account", "c_account"], ["known_supplier", "supplier", "c_supplier"], ["amounts_add_up", "sum", "c_sum"], ["not_paid_before", "copy", "c_copy"], ["no_hidden_text", "words", "c_words"], ["sender_verified", "sender", "c_sender"]];
const MOST_ROWS = 7;

/** What the checks said, what holds first. `passed`: the codes of those that ran and found nothing; null: the record does not say which. */
export function checkRows(passed: readonly string[] | null, findings: readonly (Pick<Finding, "code" | "level"> & Partial<Finding>)[], l: Lang): CheckRow[] {
  const rows: CheckRow[] = [], hit = new Set<string>(), say = (is: CheckRow["is"], t: string) => { if (!rows.some((r) => r.text === t)) rows.push({ is, text: t }); };
  const live = findings.filter((f) => f.level !== "info");
  for (const is of ["stop", "look"] as const) for (const f of live) {
    if (((f.level === "warn" || !!f.cleared) ? "look" : "stop") !== is) continue;
    const look = f.signals?.some((s) => s.code === "lookalike_vendor") || f.code === "lookalike_vendor", about = look ? "supplier" : ABOUT[f.code];
    if (about) hit.add(about);
    say(is, told(l, look ? "w_look" : WHY[f.code] ?? "w_person", ""));
  }
  if (!passed) return rows.length ? rows.slice(0, MOST_ROWS) : [{ is: "well", text: word(l, "passed") }];
  for (const [code, about, w] of PASSED) if (passed.includes(code) && !hit.has(about)) say("well", word(l, w));
  if (passed.includes("account_number_valid") && !passed.includes("bank_on_file") && !hit.has("account")) say("well", word(l, "c_valid"));
  return rows.slice(0, MOST_ROWS);
}

// --- Why it is held ---------------------------------------------------------------------------------------------------

/** One of two things that should be the same. `small`: one line under it. */
export interface Side { label: string; big: string; small: string }
/**
 * Why an invoice is held, to look at. pair: what Purser knows beside what this invoice says; `mark`: the place on the paper that is
 * wrong. of: the other invoice, which whoever asks looks up (./teamsPaper.ts). quote: a sentence of the document's own, looked up the same way.
 */
export interface Reason { why: string; next: string; mark: "to" | "total" | "from" | "number" | ""; kind: "account" | "names" | "sum" | "copy" | "words" | "plain"; known?: Side; here?: Side; of?: string }

const ACCOUNT = /^IBAN \.\.\.([A-Z0-9]{4})(?: \(([A-Z]{2})\))?/i, EARLIER = /another account \(ending ([A-Z0-9]{4})\) than this one \(ending ([A-Z0-9]{4})\)/i, MONEY = /^\d{1,13}\.\d{2}$/;
const LINES = /the lines add up to [A-Z]{3} ([\d,]+\.\d{2})\b.*?, the total says [A-Z]{3} ([\d,]+\.\d{2})/;
export const ending = (last4: string): string => `•••• ${last4}`;
const land = (code: string | undefined, l: Lang): string => { try { return code ? new Intl.DisplayNames([l], { type: "region" }).of(code.toUpperCase()) ?? "" : ""; } catch { return ""; } };
const cents = (s: string): bigint => BigInt(s.replace(".", ""));
const decimal = (c: bigint): string => `${c / 100n}.${String(c % 100n).padStart(2, "0")}`;

/** The first thing that holds it, by the console's own order (heldReason); null: nothing does. */
export function reasonOf(h: Held, l: Lang): Reason | null {
  const holding = h.findings.filter((f) => !["info", "warn"].includes(f.level) && !f.cleared);
  if (!holding.length) return null;
  const { key, of } = heldReason({ ...(h.id ? { id: h.id } : {}), status: h.status, ...(h.doc_kind ? { doc_kind: h.doc_kind } : {}), findings: holding.map(({ of: o, ...f }) => ({ ...f, ...(o ? { of: o } : {}) }) as never) });
  const r = h.reading, out: Reason = { why: `${told(l, key, of)}.`, next: Object.hasOwn(NEXT, key) ? `${told(l, NEXT[key]!)}.` : "", mark: "", kind: "plain" };
  const signal = (code: string) => holding.flatMap((f) => f.signals ?? []).find((s) => s.code === code && s.asked && s.on_file);
  if (key === "w_look") {
    const s = signal("lookalike_vendor");
    return s ? { ...out, kind: "names", mark: "from", known: { label: word(l, "r_known_name"), big: plain(s.on_file!, 60), small: "" }, here: { label: word(l, "r_here"), big: plain(s.asked!, 60), small: "" } } : { ...out, mark: "from" };
  }
  if (key === "w_bank" || key === "w_bic") {
    const s = signal("bank_details_changed"), had = ACCOUNT.exec(s?.on_file ?? ""), asks = ACCOUNT.exec(s?.asked ?? "");
    if (had && asks) {
      const same = had[1] === asks[1];
      return { ...out, kind: "account", mark: "to", known: { label: word(l, "r_known"), big: ending(had[1]!), small: land(had[2], l) }, here: { label: word(l, "r_here"), big: ending(asks[1]!), small: same ? word(l, "r_same_end") : land(asks[2], l) } };
    }
    const e = EARLIER.exec(holding.find((f) => f.code === "bank_details_changed")?.detail ?? "");
    return e ? { ...out, kind: "account", mark: "to", known: { label: word(l, "r_earlier"), big: ending(e[1]!), small: "" }, here: { label: word(l, "r_here"), big: ending(e[2]!), small: "" } } : { ...out, mark: "to" };
  }
  if (key === "w_sum") {
    const made = MONEY.test(r.subtotal) && MONEY.test(r.tax) && MONEY.test(r.total) ? decimal(cents(r.subtotal) + cents(r.tax)) : null;
    if (made && made !== r.total) return { ...out, kind: "sum", mark: "total", known: { label: word(l, "r_adds"), big: money(made, r.currency, l), small: `${money(r.subtotal, r.currency, l)} + ${money(r.tax, r.currency, l)}` }, here: { label: word(l, "r_says"), big: money(r.total, r.currency, l), small: word(l, cents(r.total) > cents(made) ? "r_more" : "r_less", { a: money(decimal(cents(r.total) > cents(made) ? cents(r.total) - cents(made) : cents(made) - cents(r.total)), r.currency, l) }) } };
    const lines = LINES.exec(holding.find((f) => f.code === "totals_mismatch")?.detail ?? "");
    return lines ? { ...out, kind: "sum", mark: "total", known: { label: word(l, "r_lines"), big: money(lines[1]!.replaceAll(",", ""), r.currency, l), small: "" }, here: { label: word(l, "r_says"), big: money(lines[2]!.replaceAll(",", ""), r.currency, l), small: "" } } : { ...out, mark: "total" };
  }
  if (key === "w_dup" || key === "w_remind" || key === "w_no" || key === "w_instead" || key === "w_note") {
    const other = holding.map((f) => f.of ?? f.twin_of).find(Boolean) ?? of;
    return { ...out, kind: other ? "copy" : "plain", mark: "number", ...(other ? { of: other } : {}) };
  }
  if (key === "w_text") return { ...out, kind: "words" };
  if (key === "w_iban") return { ...out, mark: "to" };
  return out;
}

/** Another invoice of the company's beside this one. */
export function copySides(other: { invoice_no: string; total: string; currency: string; issue_date: string; state: string }, h: Held, today: string, l: Lang): { known: Side; here: Side } {
  const line = (total: string, currency: string, on: string) => [money(total, currency, l), /^\d{4}-\d{2}-\d{2}$/.test(on) ? dayWords(on, today, l).replaceAll(" ", "\u00a0") : ""].filter(Boolean).join(", ");
  return { known: { label: other.state, big: plain(other.invoice_no, 40) || "-", small: line(other.total, other.currency, other.issue_date) }, here: { label: word(l, "r_here"), big: plain(h.reading.invoice_no, 40) || "-", small: line(h.reading.total, h.reading.currency, h.reading.issue_date) } };
}
