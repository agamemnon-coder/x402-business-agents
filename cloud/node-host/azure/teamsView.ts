// What waits for one person, for the tab and the messages in Teams (./teams.ts): supplier, amount, due date, what the checks said and
// the state, and not one thing more of a payment. Read from the company's own rows in the cloud, every query with the company's id
// (../../src/tenant.ts), and with the very rules the console's first screen uses for where a payment stands (../../src/portalHome.ts
// paymentStands) and why one is held (../../src/consoleToday.ts heldReason), so the two cannot say different things of the same payment.
// It only reads. What it does not know it calls so, never "paid" and never "every check passed".
import { plain } from "../../src/alertWords.js";
import { approvalsWait, companyHasCfo, raisesTo } from "../../src/auth.js";
import { heldReason, STOPPED_BY, TODAY_WORDS, type HeldInvoice } from "../../src/consoleToday.js";
import { bankSaid } from "../../src/billState.js";
import { localDay } from "../../src/localDay.js";
import { paidByBankToo, paidTwice, paymentStands, standsOf, type Standing } from "../../src/portalHome.js";
import { sentBackOn } from "../../src/stands.js";
import { sentBackWords } from "../../../src/lib/ownBankWords.js";
import type { Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";
import { heldOf, reasonOf, type Reason } from "./teamsReason.js";
import type { TieRole } from "./teamsTies.js";
import { dayWords, localClock, money, word, type Lang, type RowWord } from "./teamsWords.js";

/** waits: for a signature. ready: every check passed, and somebody sends it. unsure: a payment of it may be out, and nobody knows: never called stopped or not paid. sent_back: the own bank sent the money back; not called that either, and never still to pay. signed: decided, not paid yet. ended: it will not be paid here. */
export type State = "waits" | "ready" | "stopped" | "unsure" | "sent_back" | "signed" | "paid" | "ended";
/** A sentence, by its key: this part's own, or one of the console's first screen, with the invoice it names. `back`: the day the own bank gave for the money it sent back, null where it gave none. */
export interface Why { own?: RowWord; back?: string | null; today?: keyof (typeof TODAY_WORDS)["en"]; of?: string }
export interface Payment {
  id: string; supplier: string; amount: string; currency: string; due: string | null; state: State; label: RowWord; why: Why;
  /** Whether this person is the one who can do something about it, by the rules of the console's first screen. */
  mine: boolean;
  /** A credit note: money that comes back, and nothing to pay. */
  credit?: true;
  /** What stands on the invoice as its number; an outside word. */
  number?: string;
  /** Of one the checks hold: why, to look at (./teamsReason.ts), in either language. */
  reason?: (l: Lang) => Reason | null;
}
export interface Person { tenantId: string; role: TieRole }

/** What a company still has to pay: it waits for a signature, is ready, or is signed and not paid yet. What is stopped, came back, or may be out already, is not in it. */
export const stillToPay = (p: Payment): boolean => (p.state === "waits" || p.state === "ready" || p.state === "signed") && !p.credit;

const OPEN = ["waiting_cfo", "blocked", "needs_review", "needs_vendor", "ready", "bank_file"], HELD: ReadonlySet<string> = new Set(["blocked", "needs_review", "needs_vendor"]);
const MOST = 2_000, PAID_DAYS = 7, DAY = 86_400_000;
interface Inv { id: string; vendor: string; invoice_no: string; due_date: string; currency: string; total: string; status: string; updated_at: string; body_json: string }
interface Body extends HeldInvoice { own_bank?: { state?: unknown; on?: unknown } | null; unmatched_lines?: unknown; credit_note?: unknown; proposal_id?: unknown; paid_at?: unknown }

/** An id of Purser's, as it goes into an address: AP-1001. */
export const INVOICE_ID = /^[A-Za-z0-9_.:-]{1,64}$/;
/** What becomes of a payout (../../../src/airwallex/port.ts, and Purser's own `submitting` and `refused`), in the small letters of the
 *  cloud's copy: it is out or under way; or it is over and nothing of it is out (as ../../src/billState.ts has it). */
const UNDER_WAY: ReadonlySet<string> = new Set(["submitting", "in_approval", "scheduled", "overdue", "processing", "sent"]), OVER: ReadonlySet<string> = new Set(["failed", "cancelled", "refused"]);
const bodyOf = (raw: string): Body => { try { const v = JSON.parse(raw) as unknown; return v && typeof v === "object" ? v as Body : {}; } catch { return {}; } };
const checks = (i: Inv, b: Body): Why => {
  const findings = Array.isArray(b.findings) ? b.findings : null;
  // No list of findings is not an empty one.
  if (!findings) return { own: "unknown" };
  if (!HELD.has(i.status) && !findings.some((f) => f && f.level !== "info")) return { own: "passed" };
  const { key, of } = heldReason({ ...b, status: i.status, findings });
  return { today: (Object.hasOwn(TODAY_WORDS.en, key) ? key : "w_person") as Why["today"] & string, ...(INVOICE_ID.test(of) ? { of } : {}) };
};

/** Whether this person signs in this company now, by the Worker's own rule. */
async function signs(sql: Sql, p: Person, now: Date): Promise<boolean> {
  return raisesTo(p.role, await companyHasCfo(sql, p.tenantId), !!(await approvalsWait(sql, p.tenantId, now))).approves !== null;
}

const unsure = (mine: boolean) => ({ state: "unsure" as const, label: "unsure" as const, why: { own: "unsure_why" as const }, mine });
function decided(s: Standing, may: boolean, owner: boolean): Pick<Payment, "state" | "label" | "why" | "mine"> {
  const stop = (why: Why, mine: boolean) => ({ state: "stopped" as const, label: "stopped" as const, why, mine });
  switch (s.stand) {
    case "signed": return { state: "signed", label: "signed", why: { own: "way" }, mine: false };
    case "alone": return { state: "signed", label: "alone", why: { own: "way_alone" }, mine: false };
    case "running": return { state: "signed", label: "alone", why: { today: "at_running" }, mine: false };
    case "no_channel": return stop({ today: "at_no_channel" }, may);
    case "guard": return stop({ today: "at_guard" }, owner);
    case "blocked": return stop({ today: (STOPPED_BY[s.check ?? ""] ?? "b_other") as Why["today"] & string }, may || owner);
    case "nothing_out": return stop({ today: "at_nothing_out" }, may || owner);
    case "refused_there": return stop({ today: "at_refused_there" }, may || owner);
    default: return unsure(may || owner);
  }
}

/** Where a payment stands by what the company's own bank said (../../src/billState.ts bankSaid); null: nothing that changes it. */
function byBank(i: Inv, b: Body, may: boolean, owner: boolean): Pick<Payment, "state" | "label" | "why" | "mine"> | null {
  const said = bankSaid({ ...b, status: i.status });
  if (said === "paid") return { state: "paid", label: "paid", why: { own: "was_paid_own" }, mine: false };
  if (said === "unsure") return unsure(may || owner);
  return said === "came_back" ? { state: "sent_back", label: "back", why: { back: sentBackOn(b) }, mine: may || owner } : null;
}

/** One company's payments as this person sees them: those that are open, those paid in the last days, and those of `also` whatever they are; `only`: those of `also` alone. */
export async function paymentsOf(sql: Sql, p: Person, now: Date, also: readonly string[] = [], only = false): Promise<{ items: Payment[]; /** Not everything that is open: no sum may be made of it. */ cut: boolean; /** Not everything that was paid lately. */ cut_paid: boolean }> {
  const db = new TenantDb(sql, p.tenantId), since = new Date(now.getTime() - PAID_DAYS * DAY).toISOString();
  const none = { rows: [] as Inv[], cut: false }, [open, paid, may] = [only ? none : await db.upTo<Inv>("invoices", { status: { in: OPEN } }, { order: ["due_date", "id"], max: MOST }), only ? none : await db.upTo<Inv>("invoices", { status: "paid", updated_at: { op: ">=", v: since } }, { order: ["updated_at", "id"], desc: true, max: 200 }), await signs(sql, p, now)];
  const rows = new Map([...open.rows, ...paid.rows].map((r) => [r.id, r]));
  const rest = also.filter((id) => !rows.has(id));
  for (let i = 0; i < rest.length; i += 60) for (const r of await db.select<Inv>("invoices", { id: { in: rest.slice(i, i + 60) } })) rows.set(r.id, r);
  // What the own bank paid keeps the status of its file: after the same days it goes from the list as any other that was paid.
  const old = (i: Inv, b: Body): boolean => byBank(i, b, false, false)?.state === "paid" && !also.includes(i.id) && (typeof b.own_bank?.on === "string" && /^\d{4}-\d{2}-\d{2}/.test(b.own_bank.on) ? b.own_bank.on.slice(0, 10) < since.slice(0, 10) : i.updated_at < since);
  const all = [...rows.values()].filter((r) => INVOICE_ID.test(r.id)).map((i) => ({ i, b: bodyOf(i.body_json) })).filter(({ i, b }) => !old(i, b)), owner = p.role === "owner";
  // `half`: those one of two people signed. Nobody decided on them yet, and they wait for the other.
  const half = new Set<string>(), waiting = all.filter(({ i }) => i.status === "waiting_cfo"), others = all.filter(({ i }) => i.status !== "waiting_cfo");
  const stands = new Map([...await paymentStands(db, waiting.map(({ i }) => i), half), ...await standsOf(db, others.map(({ i, b }) => ({ id: i.id, status: i.status, proposal_id: typeof b.proposal_id === "string" ? b.proposal_id : null })))]);
  // Closed as paid another way, while a payment by Purser may be out as well.
  const twice = await paidTwice(db, others.map(({ i, b }) => ({ id: i.id, status: i.status, proposal_id: typeof b.proposal_id === "string" ? b.proposal_id : null })));
  // Paid by the own bank, while one by Purser may be out as well: paid, and somebody looks whether twice.
  const both = await paidByBankToo(db, all.map(({ i, b }) => ({ id: i.id, status: i.status, proposal_id: typeof b.proposal_id === "string" ? b.proposal_id : null, own_bank: b.own_bank, unmatched_lines: b.unmatched_lines })));
  // Which of the paid ones the bank itself says are paid.
  const bank = new Map<string, string[]>(), done = all.filter(({ i }) => i.status === "paid").map(({ i }) => i.id);
  for (let i = 0; i < done.length; i += 60) for (const r of await db.select<{ invoice_id: string; status: string }>("payments", { invoice_id: { in: done.slice(i, i + 60) } })) bank.set(r.invoice_id, [...(bank.get(r.invoice_id) ?? []), r.status.toLowerCase()]);

  const items = all.map(({ i, b }): Payment => {
    // That money came back is said of one payment: another one of this bill that may be out stays so (../../src/stands.ts withBank).
    const s = stands.get(i.id), word = byBank(i, b, may, owner), own = word?.state === "sent_back" && s?.stand === "unfinished" ? unsure(may || owner) : word && both.has(i.id) ? { ...word, why: { own: "was_paid_own_too" as const } } : word, at = own ?? ((): Pick<Payment, "state" | "label" | "why" | "mine"> => {
      if (i.status === "paid") {
        const said = bank.get(i.id) ?? [];
        // A payout that is out and not at its end is not paid yet, whatever the invoice says (../../src/portalHome.ts `settled`).
        if (said.includes("paid")) return { state: "paid", label: "paid", why: { own: "was_paid" }, mine: false };
        if (!said.length) return { state: "paid", label: "paid", why: { own: "was_paid_purser" }, mine: false };
        if (said.some((x) => UNDER_WAY.has(x))) return { state: "signed", label: "signed", why: { own: "way_bank" }, mine: false };
        // It came back, and the invoice does not say so yet. With a word this file does not know it may be out.
        return said.every((x) => OVER.has(x)) ? { state: "stopped", label: "stopped", why: { own: "came_back" }, mine: owner } : unsure(may || owner);
      }
      if (s) return decided(s, may, owner);
      if (i.status === "waiting_cfo") return half.has(i.id) ? { state: "waits", label: "waits_second", why: { own: "second" }, mine: may } : { state: "waits", label: may ? "waits" : "waits_other", why: checks(i, b), mine: may };
      if (i.status === "ready") return { state: "ready", label: "ready", why: checks(i, b), mine: owner };
      if (i.status === "bank_file") return { state: "signed", label: "signed", why: { own: "way_file" }, mine: false };
      if (HELD.has(i.status)) return { state: "stopped", label: "stopped", why: checks(i, b), mine: owner };
      if (i.status === "rejected") return { state: "ended", label: "ended", why: { own: "no" }, mine: false };
      if (i.status === "paid_elsewhere") return { state: "ended", label: "ended", why: { own: twice.has(i.id) ? "elsewhere_too" : "elsewhere" }, mine: false };
      return { state: "stopped", label: "stopped", why: { own: "unknown" }, mine: owner };
    })();
    return { id: i.id, supplier: plain(i.vendor), number: plain(i.invoice_no, 40), ...(b.doc_kind === "credit_note" || b.credit_note ? { credit: true as const } : {}), amount: i.total, currency: i.currency, due: /^\d{4}-\d{2}-\d{2}$/.test(i.due_date) ? i.due_date : null, ...at, ...(at.state === "stopped" && at.why.today?.startsWith("w_") ? { reason: (l: Lang) => reasonOf(heldOf(i, b as Record<string, unknown>), l) } : {}) };
  });
  return { items, cut: open.cut, cut_paid: paid.cut };
}

export const whyWords = (w: Why, l: Lang): string => w.back !== undefined ? sentBackWords(w.back, l) : (w.today ? TODAY_WORDS[l][w.today] as string : word(l, w.own ?? "unknown")).replace("{id}", w.of ?? "").replace("{why}", "").replace(/[.\s]+$/, "");
export const dueWords = (p: Pick<Payment, "due" | "state">, now: Date, l: Lang): { text: string; late: boolean } | null => {
  // Of what is paid, or will not be, the day says nothing any more; and of what may be paid, or came back, it would only make somebody pay it again.
  if (!p.due || p.state === "paid" || p.state === "ended" || p.state === "unsure" || p.state === "sent_back") return null;
  const today = localDay(now.toISOString()), late = p.due < today;
  return { text: word(l, late ? "late" : "due", { day: dayWords(p.due, today, l) }), late };
};
/** The invoice's page in Purser: an address with no token, code or word that does anything. */
export const pageOf = (origin: string, id: string): string => `${origin}/#/invoices/${encodeURIComponent(id)}`;

/** `brief`: the one line a list has room for: why, or when. */
export interface TabRow { id: string; supplier: string; brief: string; amount: string; due: string; late: boolean; state: State; label: string; says: string; act: string; mine: boolean; url: string }
export interface TabAnswer { lang: Lang; heading: string; /** The same, a sentence for each count, for a large headline. */ lines: string[]; /** The one of them about what is stopped, which alone is red; "": none. */ red: string; /** One figure for the day: what is to sign, together; "" where nothing is. */ sum: { figure: string; label: string; late: string }; test: string; as_of: string; note: string; groups: { title: string; count: number; /** What is this person's, stopped, sent back, or may be paid already: always open. The rest stands folded under it. */ first: boolean; rows: TabRow[]; more: string }[]; more_h: string; foot: string }

/** One payment in words, for the tab and for the pane beside a mail (./teamsOutlook.ts). */
export function rowOf(p: Payment, o: { now: Date; lang: Lang; origin: string }): TabRow {
  const { lang: l } = o, d = dueWords(p, o.now, l);
  const says = whyWords(p.why, l), due = d ? `${d.text[0]!.toUpperCase()}${d.text.slice(1)}` : "";
  return { id: p.id, brief: (p.state === "waits" || p.state === "ready") && p.why.own === "passed" && due ? due : says, supplier: p.supplier || word(l, "supplier"), amount: money(p.amount, p.currency, l), due: d?.text ?? "", late: d?.late ?? false, state: p.state, label: word(l, p.label), says, act: word(l, p.state === "waits" && p.mine ? "sign" : "open"), mine: p.mine, url: pageOf(o.origin, p.id) };
}

/** Together per currency, in whole cents; null when one of them does not read as an amount. */
export function together(items: readonly Payment[], l: Lang): string | null {
  const sums = new Map<string, bigint>();
  for (const p of items) {
    const m = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(p.amount);
    if (!m) return null;
    sums.set(p.currency, (sums.get(p.currency) ?? 0n) + BigInt(m[1]!) * 100n + BigInt((m[2] ?? "").padEnd(2, "0")));
  }
  return [...sums].sort(([a], [b]) => a.localeCompare(b)).map(([c, n]) => money(`${n / 100n}.${String(n % 100n).padStart(2, "0")}`, c, l)).join(" + ");
}

const ROWS_EACH = 25;
/** The tab's whole answer, in words: the page only sets them as text. */
export function tabAnswer(items: readonly Payment[], o: { now: Date; lang: Lang; origin: string; cut?: boolean }): TabAnswer {
  const { lang: l } = o, day = localDay(o.now.toISOString());
  const by = (a: Payment, b: Payment) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.id.localeCompare(b.id);
  const waits = items.filter((p) => p.state === "waits" && p.mine).sort(by), stopped = items.filter((p) => p.state === "stopped").sort(by), maybe = items.filter((p) => p.state === "unsure").sort(by), back = items.filter((p) => p.state === "sent_back").sort(by);
  const groups: [RowWord, Payment[]][] = [["g_waits", waits], ["g_unsure", maybe], ["g_back", back], ["g_stopped", stopped], ["g_ready", items.filter((p) => p.state === "ready").sort(by)], ["g_other", items.filter((p) => p.state === "waits" && !p.mine).sort(by)], ["g_way", items.filter((p) => p.state === "signed").sort(by)], ["g_paid", items.filter((p) => p.state === "paid")]];
  const n = waits.length, s = stopped.length, u = maybe.length, b = back.length;
  // Each count as the first words of a line, and as they go on in one.
  const said = [...(n ? [[word(l, n === 1 ? "h1" : "hn", { n }), ""]] : []), ...(u ? [[word(l, u === 1 ? "uh1" : "un", { n: u }), word(l, u === 1 ? "u1" : "un", { n: u })]] : []), ...(b ? [[word(l, b === 1 ? "bh1" : "bn", { n: b }), word(l, b === 1 ? "b1" : "bn", { n: b })]] : []), ...(s ? [[word(l, s === 1 ? "sh1" : "shn", { n: s }), word(l, s === 1 ? "s1" : "sn", { n: s })]] : [])] as [string, string][];
  const head = said.length ? said.map(([a, b], i) => (i ? b : a)).join(", ") : word(l, "h0");
  const late = waits.filter((p) => p.due && p.due < day).length;
  return {
    lang: l, heading: `${head}.`, lines: said.length ? said.map(([a]) => `${a}.`) : [`${head}.`], red: s ? `${said.at(-1)![0]}.` : "", sum: { figure: n ? together(waits, l) ?? "" : "", label: word(l, "to_sign"), late: late ? word(l, late === 1 ? "late1" : "laten", { n: late }) : "" }, more_h: word(l, "more_h"), test: word(l, "test"), as_of: word(l, "as_of", { t: `${dayWords(day, day, l)}, ${localClock(o.now)}` }), foot: word(l, "foot_tab"), note: o.cut ? word(l, "cut") : "",
    groups: groups.filter(([, x]) => x.length).map(([title, x]) => ({
      title: word(l, title), count: x.length, first: title === "g_waits" || title === "g_unsure" || title === "g_back" || title === "g_stopped", more: x.length > ROWS_EACH ? word(l, "more", { n: x.length - ROWS_EACH }) : "",
      rows: x.slice(0, ROWS_EACH).map((p) => rowOf(p, o)),
    })),
  };
}
