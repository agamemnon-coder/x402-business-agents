// What waits for one person, for the tab and the messages in Teams (./teams.ts): supplier, amount, due date, what the checks said and
// the state, and not one thing more of a payment. Read from the company's own rows in the cloud, every query with the company's id
// (../../src/tenant.ts), and with the very rules the console's first screen uses for where a payment stands (../../src/portalHome.ts
// paymentStands) and why one is held (../../src/consoleToday.ts heldReason), so the two cannot say different things of the same payment.
// It only reads. What it does not know it calls so, never "paid" and never "every check passed".
import { plain } from "../../src/alertWords.js";
import { approvalsWait, companyHasCfo, raisesTo } from "../../src/auth.js";
import { heldReason, STOPPED_BY, TODAY_WORDS, type HeldInvoice } from "../../src/consoleToday.js";
import { localDay } from "../../src/localDay.js";
import { paymentStands, standsOf, type Standing } from "../../src/portalHome.js";
import type { Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";
import type { TieRole } from "./teamsTies.js";
import { dayWords, localClock, money, word, type Lang, type RowWord } from "./teamsWords.js";

/** waits: for a signature. ready: every check passed, and somebody sends it. signed: decided, not paid yet. ended: it will not be paid here. */
export type State = "waits" | "ready" | "stopped" | "signed" | "paid" | "ended";
/** A sentence, by its key: this part's own, or one of the console's first screen, with the invoice it names. */
export interface Why { own?: RowWord; today?: keyof (typeof TODAY_WORDS)["en"]; of?: string }
export interface Payment {
  id: string; supplier: string; amount: string; currency: string; due: string | null; state: State; label: RowWord; why: Why;
  /** Whether this person is the one who can do something about it, by the rules of the console's first screen. */
  mine: boolean;
}
export interface Person { tenantId: string; role: TieRole }

const OPEN = ["waiting_cfo", "blocked", "needs_review", "needs_vendor", "ready", "bank_file"], HELD: ReadonlySet<string> = new Set(["blocked", "needs_review", "needs_vendor"]);
const MOST = 2_000, PAID_DAYS = 7, DAY = 86_400_000;
interface Inv { id: string; vendor: string; due_date: string; currency: string; total: string; status: string; updated_at: string; body_json: string }
interface Body extends HeldInvoice { proposal_id?: unknown; paid_at?: unknown }

/** An id of Purser's, as it goes into an address: AP-1001. */
const ID = /^[A-Za-z0-9_.:-]{1,64}$/;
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
  return { today: (Object.hasOwn(TODAY_WORDS.en, key) ? key : "w_person") as Why["today"] & string, ...(ID.test(of) ? { of } : {}) };
};

/** Whether this person signs in this company now, by the Worker's own rule. */
async function signs(sql: Sql, p: Person, now: Date): Promise<boolean> {
  return raisesTo(p.role, await companyHasCfo(sql, p.tenantId), !!(await approvalsWait(sql, p.tenantId, now))).approves !== null;
}

function decided(s: Standing, may: boolean, owner: boolean): Pick<Payment, "state" | "label" | "why" | "mine"> {
  const stop = (why: Why, mine: boolean) => ({ state: "stopped" as const, label: "stopped" as const, why, mine });
  switch (s.stand) {
    case "signed": return { state: "signed", label: "signed", why: { own: "way" }, mine: false };
    case "alone": return { state: "signed", label: "alone", why: { own: "way_alone" }, mine: false };
    case "running": return { state: "signed", label: "alone", why: { today: "at_running" }, mine: false };
    case "no_channel": return stop({ today: "at_no_channel" }, may);
    case "guard": return stop({ today: "at_guard" }, owner);
    case "blocked": return stop({ today: (STOPPED_BY[s.check ?? ""] ?? "b_other") as Why["today"] & string }, may || owner);
    case "refused_there": return stop({ today: "at_refused_there" }, may || owner);
    default: return stop({ today: "at_unfinished" }, may || owner);
  }
}

/** One company's payments as this person sees them: those that are open, those paid in the last days, and those of `also` whatever they are. */
export async function paymentsOf(sql: Sql, p: Person, now: Date, also: readonly string[] = []): Promise<{ items: Payment[]; cut: boolean }> {
  const db = new TenantDb(sql, p.tenantId), since = new Date(now.getTime() - PAID_DAYS * DAY).toISOString();
  const [open, paid, may] = [await db.upTo<Inv>("invoices", { status: { in: OPEN } }, { order: ["due_date", "id"], max: MOST }), await db.upTo<Inv>("invoices", { status: "paid", updated_at: { op: ">=", v: since } }, { order: ["updated_at", "id"], desc: true, max: 200 }), await signs(sql, p, now)];
  const rows = new Map([...open.rows, ...paid.rows].map((r) => [r.id, r]));
  const rest = also.filter((id) => !rows.has(id));
  for (let i = 0; i < rest.length; i += 60) for (const r of await db.select<Inv>("invoices", { id: { in: rest.slice(i, i + 60) } })) rows.set(r.id, r);
  const all = [...rows.values()].filter((r) => ID.test(r.id)).map((i) => ({ i, b: bodyOf(i.body_json) })), owner = p.role === "owner";
  // `half`: those one of two people signed. Nobody decided on them yet, and they wait for the other.
  const half = new Set<string>(), waiting = all.filter(({ i }) => i.status === "waiting_cfo"), others = all.filter(({ i }) => i.status !== "waiting_cfo");
  const stands = new Map([...await paymentStands(db, waiting.map(({ i }) => i), half), ...await standsOf(db, others.map(({ i, b }) => ({ id: i.id, status: i.status, proposal_id: typeof b.proposal_id === "string" ? b.proposal_id : null })))]);
  // Which of the paid ones the bank itself says are paid.
  const bank = new Map<string, string[]>(), done = all.filter(({ i }) => i.status === "paid").map(({ i }) => i.id);
  for (let i = 0; i < done.length; i += 60) for (const r of await db.select<{ invoice_id: string; status: string }>("payments", { invoice_id: { in: done.slice(i, i + 60) } })) bank.set(r.invoice_id, [...(bank.get(r.invoice_id) ?? []), r.status.toLowerCase()]);

  const items = all.map(({ i, b }): Payment => {
    const s = stands.get(i.id), at = ((): Pick<Payment, "state" | "label" | "why" | "mine"> => {
      if (i.status === "paid") {
        const said = bank.get(i.id) ?? [];
        // A payout that is out and not at its end is not paid yet, whatever the invoice says (../../src/portalHome.ts `settled`).
        if (said.includes("paid")) return { state: "paid", label: "paid", why: { own: "was_paid" }, mine: false };
        if (!said.length) return { state: "paid", label: "paid", why: { own: "was_paid_purser" }, mine: false };
        if (said.some((x) => UNDER_WAY.has(x))) return { state: "signed", label: "signed", why: { own: "way_bank" }, mine: false };
        // It came back, and the invoice does not say so yet; or a word this file does not know. Neither is on its way.
        return { state: "stopped", label: "stopped", why: { own: said.every((x) => OVER.has(x)) ? "came_back" : "unknown" }, mine: owner };
      }
      if (s) return decided(s, may, owner);
      if (i.status === "waiting_cfo") return half.has(i.id) ? { state: "waits", label: "waits_second", why: { own: "second" }, mine: may } : { state: "waits", label: may ? "waits" : "waits_other", why: checks(i, b), mine: may };
      if (i.status === "ready") return { state: "ready", label: "ready", why: checks(i, b), mine: owner };
      if (i.status === "bank_file") return { state: "signed", label: "signed", why: { own: "way_file" }, mine: false };
      if (HELD.has(i.status)) return { state: "stopped", label: "stopped", why: checks(i, b), mine: owner };
      if (i.status === "rejected") return { state: "ended", label: "ended", why: { own: "no" }, mine: false };
      if (i.status === "paid_elsewhere") return { state: "ended", label: "ended", why: { own: "elsewhere" }, mine: false };
      return { state: "stopped", label: "stopped", why: { own: "unknown" }, mine: owner };
    })();
    return { id: i.id, supplier: plain(i.vendor), amount: i.total, currency: i.currency, due: /^\d{4}-\d{2}-\d{2}$/.test(i.due_date) ? i.due_date : null, ...at };
  });
  return { items, cut: open.cut || paid.cut };
}

export const whyWords = (w: Why, l: Lang): string => (w.today ? TODAY_WORDS[l][w.today] as string : word(l, w.own ?? "unknown")).replace("{id}", w.of ?? "").replace("{why}", "").replace(/[.\s]+$/, "");
export const dueWords = (p: Pick<Payment, "due" | "state">, now: Date, l: Lang): { text: string; late: boolean } | null => {
  // Of what is paid, or will not be, the day says nothing any more.
  if (!p.due || p.state === "paid" || p.state === "ended") return null;
  const today = localDay(now.toISOString()), late = p.due < today;
  return { text: word(l, late ? "late" : "due", { day: dayWords(p.due, today, l) }), late };
};
/** The invoice's page in Purser: an address with no token, code or word that does anything. */
export const pageOf = (origin: string, id: string): string => `${origin}/#/invoices/${encodeURIComponent(id)}`;

export interface TabRow { supplier: string; amount: string; due: string; late: boolean; state: State; label: string; says: string; act: string; url: string }
export interface TabAnswer { lang: Lang; heading: string; test: string; as_of: string; note: string; groups: { title: string; rows: TabRow[]; more: string }[]; foot: string }

/** One payment in words, for the tab and for the pane beside a mail (./teamsOutlook.ts). */
export function rowOf(p: Payment, o: { now: Date; lang: Lang; origin: string }): TabRow {
  const { lang: l } = o, d = dueWords(p, o.now, l);
  return { supplier: p.supplier || word(l, "supplier"), amount: money(p.amount, p.currency, l), due: d?.text ?? "", late: d?.late ?? false, state: p.state, label: word(l, p.label), says: whyWords(p.why, l), act: word(l, p.state === "waits" && p.mine ? "sign" : "open"), url: pageOf(o.origin, p.id) };
}

const ROWS_EACH = 25;
/** The tab's whole answer, in words: the page only sets them as text. */
export function tabAnswer(items: readonly Payment[], o: { now: Date; lang: Lang; origin: string; cut?: boolean }): TabAnswer {
  const { lang: l } = o, day = localDay(o.now.toISOString());
  const by = (a: Payment, b: Payment) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.id.localeCompare(b.id);
  const waits = items.filter((p) => p.state === "waits" && p.mine).sort(by), stopped = items.filter((p) => p.state === "stopped").sort(by);
  const groups: [RowWord, Payment[]][] = [["g_waits", waits], ["g_stopped", stopped], ["g_ready", items.filter((p) => p.state === "ready").sort(by)], ["g_other", items.filter((p) => p.state === "waits" && !p.mine).sort(by)], ["g_way", items.filter((p) => p.state === "signed").sort(by)], ["g_paid", items.filter((p) => p.state === "paid")]];
  const n = waits.length, s = stopped.length, head = n ? word(l, n === 1 ? "h1" : "hn", { n }) + (s ? `, ${word(l, s === 1 ? "s1" : "sn", { n: s })}` : "") : s ? word(l, s === 1 ? "sh1" : "shn", { n: s }) : word(l, "h0");
  return {
    lang: l, heading: `${head}.`, test: word(l, "test"), as_of: word(l, "as_of", { t: `${dayWords(day, day, l)}, ${localClock(o.now)}` }), foot: word(l, "foot_tab"), note: o.cut ? word(l, "cut") : "",
    groups: groups.filter(([, x]) => x.length).map(([title, x]) => ({
      title: word(l, title), more: x.length > ROWS_EACH ? word(l, "more", { n: x.length - ROWS_EACH }) : "",
      rows: x.slice(0, ROWS_EACH).map((p) => rowOf(p, o)),
    })),
  };
}
