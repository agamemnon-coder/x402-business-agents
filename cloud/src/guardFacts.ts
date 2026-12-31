// What Sentinel Guard's words are filled in with (./guardWords.ts), read from one company's own rows and nothing else: what
// stands stopped now (guard_actions), what the ledger says was approved or sent since it began (audit_rows), and the
// company's own names for the suppliers. Every read carries the company's id (invariant 4). It reads; it changes nothing.

import { ODDITIES, whoIs } from "../../src/guard/behaviour.js";
import { ODD_WORDS, SIGNALS } from "../../src/guard/detectors.js";
import { payeeKey, type GuardFinding, type GuardSeverity } from "../../src/guard/types.js";
import { nameWords } from "./alertWords.js";
import { ENGINE_FROZEN, FINDING_WORDS, fourLines, shownName, titleOf, type Paid, type Stopped, type WordFacts, type WordKind } from "./guardWords.js";
import { logEvent } from "./log.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

export const timeOf = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

/** The rows paymentsSince counts at most. */
export const PAID_ROWS_MAX = 5000;
/** What went on in the company since `since`, from its own audit rows: payments approved (by a person, or by code within the limit) and sent. Null when they cannot be read. */
export async function paymentsSince(sql: Sql, tenantId: string, sinces: readonly string[]): Promise<(Paid | null)[]> {
  if (!sinces.length) return [];
  const db = new TenantDb(sql, tenantId);
  try {
    const { rows, cut } = await db.upTo<{ ts: string; event: string; subject: string | null }>("audit_rows", { event: { in: [...LEDGER_EVENTS] }, ts: { op: ">=", v: sinces.reduce((a, b) => (b < a ? b : a)) } }, { order: ["seq"], max: PAID_ROWS_MAX });
    // Part of the log is no count: it is said to be unknown, never a smaller number.
    if (cut) throw new Error(`more than ${PAID_ROWS_MAX} rows of payments since it began`);
    // A signed policy or supplier change is an approval too, and no payment.
    const other = new Set<string>(), ids = [...new Set(rows.map((r) => r.subject).filter((x): x is string => !!x))];
    for (let i = 0; i < ids.length; i += 60) {
      for (const r of await db.select<{ subject: string; payload_json: string }>("audit_rows", { event: "proposal.created", subject: { in: ids.slice(i, i + 60) } })) if (/"kind":"(policy_change|payee_change|payee_add|notary_enrolment|partner_notary_enrolment)"/.test(r.payload_json)) other.add(r.subject);
    }
    return sinces.map((since) => {
      const approved = new Set<string>(), sent = new Set<string>();
      for (const r of rows) {
        if (r.ts < since || !r.subject || other.has(r.subject)) continue;
        if (r.event === "proposal.approved" || r.event === "proposal.within_limit") approved.add(r.subject);
        else if (r.event === "proposal.executing" || r.event === "proposal.executed") sent.add(r.subject);
        // Stopped before it left, or it came back: not sent.
        else sent.delete(r.subject);
      }
      return { approved: approved.size, sent: sent.size };
    });
  } catch (e) { logEvent("warn", "guard_ledger_read_failed", { tenant: tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); return sinces.map(() => null); }
}
const LEDGER_EVENTS = ["proposal.approved", "proposal.within_limit", "proposal.executing", "proposal.executed", "proposal.failed", "proposal.needs_reapproval", "execution.blocked"] as const;

/** The company's own names for these payee keys, from its newest audit rows, as they may be shown; a key without one shows as itself. */
async function payeeNames(sql: Sql, tenantId: string, keys: readonly string[]): Promise<(key: string) => string> {
  const names = new Map<string, string>();
  if (keys.length) try {
    const rows = await new TenantDb(sql, tenantId).select<{ payload_json: string }>("audit_rows", { event: { in: ["proposal.created", ...SIGNALS.newPayee, ...SIGNALS.bankChange] } }, { order: ["seq"], desc: true, limit: 500 });
    for (const r of rows) {
      let p: Record<string, unknown> = {};
      try { p = (JSON.parse(r.payload_json) ?? {}) as Record<string, unknown>; } catch { continue; }
      for (const n of [p.vendor, p.payee, ...(Array.isArray(p.payees) ? p.payees : [])]) {
        const k = typeof n === "string" ? payeeKey(n) : null;
        if (k && keys.includes(k) && !names.has(k)) names.set(k, shownName(n as string, nameWords));
      }
    }
  } catch { /* the key itself is shown */ }
  return (k) => names.get(k) || k;
}

/** More than one supplier in a sentence: three names, and how many more. */
const named = (names: readonly string[]): string => names.slice(0, 3).join(", ") + (names.length > 3 ? ` (+${names.length - 3})` : "");

type Standing = { id: string; action: string; target: string; finding: string; why: string };
const standing = (sql: Sql, tenantId: string) => sql.all<Standing>("SELECT id, action, target, finding, why FROM guard_actions WHERE tenant_id = ? AND status = 'active'", [tenantId]);
/** The rows as the third line says them. */
function stoppedBy(rows: readonly Standing[], name: (key: string) => string): Stopped {
  const of = (a: string) => [...new Set(rows.filter((r) => r.action === a).map((r) => r.target))];
  const pause = rows.find((r) => r.action === "alarm_pause"), until = pause && /until (\d{4}-\d\d-\d\dT\d\d:\d\d)/.exec(pause.why)?.[1];
  return { freeze: of("freeze_payee").map(name), hold: of("hold_payment").length, pause: of("pause_agent"), step: of("require_step_up").length > 0, allUntil: until ? timeOf(until) : null };
}
/** What a control-change finding is about and what followed, from its id and code's summary. */
const controlIn = (kind: string, id: string, summary: string) => (kind === "control-change" ? { control: { about: id.split(":").at(-1)!, payee: /new payee\(s\)/.test(summary), over: /above the old limit/.test(summary) } } : {});
/** What a summary of code's says (src/guard/detectors.ts): a payment that followed, the number it begins with, the countries it names. */
const paidIn = (summary: string) => { const m = /, the first after (\d+) min$/.exec(summary); return { paidAfter: /payment\(s\) to it/.test(summary), minutes: m ? Number(m[1]) : null }; };
const numberIn = (summary: string) => { const m = /^(\d+) /.exec(summary); return m ? Number(m[1]) : null; };
const countriesIn = (summary: string) => /\(([A-Z]{2}(?:, [A-Z]{2})+)\)/.exec(summary)?.[1]?.split(", ") ?? /\[([A-Z]{2}(?: [A-Z]{2})*)\]/.exec(summary)?.[1]?.split(" ") ?? [];
/** Whose act an unusual-behaviour finding is about: the last part of its id. */
const whoIn = (id: string): string | null => /^unusual-behaviour:t_[A-Za-z0-9_-]+:who:(.+)$/.exec(id)?.[1] ?? null;
/** Whose it is as the owners read it, and in what it was unlike them, from the id and code's summary. */
const unusualIn = (id: string, summary: string, name: (who: string) => string | null) => {
  const who = whoIn(id);
  return who ? { agent: who, unusual: { is: whoIs(who), name: name(who), odd: ODDITIES.filter((o) => summary.includes(ODD_WORDS[o])) } } : {};
};
/** The names of these people of the company, as they may stand in a sentence. */
async function peopleNames(sql: Sql, tenantId: string, ids: readonly (string | null)[]): Promise<(who: string) => string | null> {
  const people = [...new Set(ids.filter((x): x is string => !!x?.startsWith("u_")))].slice(0, 60), names = new Map<string, string>();
  if (people.length) try { for (const r of await new TenantDb(sql, tenantId).select<{ id: string; display_name: string }>("users", { id: { in: people }, erased_at: null })) names.set(r.id, shownName(r.display_name, nameWords)); } catch { /* "somebody in your company" */ }
  return (who) => names.get(who) || null;
}

/** What the owners' words are filled in with: the finding, what stands stopped for it, and what the ledger says went on. */
export async function factsOf(sql: Sql, tenantId: string, fs: readonly GuardFinding[], now: Date): Promise<WordFacts[]> {
  const rows = await standing(sql, tenantId), name = await payeeNames(sql, tenantId, fs.flatMap((f) => f.subject.payees ?? f.subject.payee ?? []));
  const paid = await paymentsSince(sql, tenantId, fs.map((f) => f.since ?? now.toISOString()));
  // A message also goes to channels a whole team reads: it never names the person, the Security page does (casesOf).
  const person = () => null;
  return fs.map((f, i): WordFacts => {
    const mine = rows.filter((r) => r.action === "alarm_pause" || r.finding === f.id.slice(0, 200) || (r.action === "freeze_payee" && (f.subject.payees ?? [f.subject.payee]).includes(r.target)) || (r.action === "hold_payment" && (f.subject.proposals ?? []).includes(r.target)));
    return { kind: f.kind, severity: f.severity, payee: f.subject.payee ? named((f.subject.payees ?? [f.subject.payee]).map(name)) : null, agent: f.subject.agent ?? null, n: numberIn(f.summary), countries: countriesIn(f.summary),
      ...paidIn(f.summary), ...controlIn(f.kind, f.id, f.summary), ...unusualIn(f.id, f.summary, person), stopped: { ...stoppedBy(mine, name), ...(f.unfrozen ? { unfrozen: true } : {}) }, paid: paid[i] ?? null };
  });
}

/** One finding on the Security page: its four lines in both languages, and what an owner can let go again. */
export interface GuardCase {
  finding: string;
  kind: string;
  severity: GuardSeverity;
  at: string;
  title: { en: string; nl: string };
  lines: { en: string[]; nl: string[] };
  /** What stands because of it; undoing one is POST /v1/security/guard/{id}/undo. */
  stops: { id: string; action: string; target: string }[];
  /** How many people or channels the last message about it reached; 0: nobody yet; null: not known. */
  told: number | null;
  /** The triage's own words, when a model wrote some. */
  triage: string | null;
}

type Row = Standing & { at: string; status: string; severity: GuardSeverity | null; since: string | null; told: number | null };
type Incident = { at: string; finding: string; severity: GuardSeverity; explanation: string; source: string };

const RANK: readonly GuardSeverity[] = ["low", "medium", "high", "critical"];
/** The findings an owner should see: those with something that stands, then those with an incident since `since`; the gravest first, then the newest. */
export async function casesOf(sql: Sql, tenantId: string, since: string): Promise<GuardCase[]> {
  const rows = await sql.all<Row>("SELECT id, action, target, finding, why, at, status, severity, since, told FROM guard_actions WHERE tenant_id = ? AND (status = 'active' OR (at >= ? AND action = 'alert_owners')) ORDER BY at DESC LIMIT 300", [tenantId, since]);
  const incidents = await sql.all<Incident>("SELECT at, finding, severity, explanation, source FROM guard_incidents WHERE tenant_id = ? AND at >= ? ORDER BY at DESC LIMIT 50", [tenantId, since]);
  // A freeze the engine held without a row here is a case for each supplier.
  const keyOf = (finding: string, target: string) => (finding === ENGINE_FROZEN ? `${finding}|${target}` : finding);
  const active = rows.filter((r) => r.status === "active");
  const keys = [...new Set([...active.map((r) => keyOf(r.finding, r.target)), ...incidents.map((i) => i.finding)])];
  const parts = keys.map((key) => {
    const finding = key.split("|")[0]!, kind = finding.split(":")[0]!;
    const stops = active.filter((r) => keyOf(r.finding, r.target) === key), incident = incidents.find((i) => i.finding === finding), alert = rows.find((r) => r.action === "alert_owners" && r.finding === finding);
    const payee = /^[a-z-]+:t_[A-Za-z0-9_-]+:payee:([a-z0-9-]+)$/.exec(finding)?.[1] ?? stops.find((r) => r.action === "freeze_payee")?.target ?? null;
    const all = [...stops, ...(alert ? [alert] : [])], began = [...all.map((r) => r.since ?? r.at), ...(incident && !all.some((r) => r.since) ? [incident.at] : [])];
    const summary = alert?.why ?? stops[0]?.why ?? (incident?.source === "detector" ? incident.explanation : "");
    const severity = stops.find((r) => r.severity)?.severity ?? incident?.severity ?? alert?.severity ?? "high";
    return { finding, kind, stops, incident, alert, payee, summary, severity, since: began.reduce((a, b) => (b < a ? b : a)), at: [...stops.map((r) => r.at), ...(incident ? [incident.at] : [])].reduce((a, b) => (b > a ? b : a)) };
  }).filter((p) => Object.hasOwn(FINDING_WORDS.en, p.kind));
  const name = await payeeNames(sql, tenantId, [...new Set(parts.flatMap((p) => [p.payee, ...p.stops.filter((r) => r.action === "freeze_payee").map((r) => r.target)]).filter((x): x is string => !!x))]);
  const paid = await paymentsSince(sql, tenantId, parts.map((p) => p.since)), person = await peopleNames(sql, tenantId, parts.map((p) => whoIn(p.finding)));
  return parts.map((p, i): GuardCase => {
    const agent = p.stops.find((r) => r.action === "pause_agent")?.target ?? /^[a-z-]+:t_[A-Za-z0-9_-]+:(?:agent|rate|asks):(?!unknown$)(.+)$/.exec(p.finding)?.[1] ?? null;
    const frozen = p.stops.filter((r) => r.action === "freeze_payee").map((r) => name(r.target));
    const f: WordFacts = { kind: p.kind as WordKind, severity: p.severity, payee: frozen.length > 1 ? named(frozen) : p.payee ? name(p.payee) : null, agent, n: numberIn(p.summary), countries: countriesIn(p.summary),
      ...paidIn(p.summary), ...controlIn(p.kind, p.finding, p.summary), ...unusualIn(p.finding, p.summary, person), // What stands for this supplier, also when another finding stopped it: the buttons stay with that one.
      stopped: stoppedBy(active.filter((r) => p.stops.includes(r) || r.action === "alarm_pause" || (r.action === "freeze_payee" && r.target === p.payee)), name), paid: paid[i] ?? null };
    return {
      finding: p.finding, kind: p.kind, severity: p.severity, at: p.at, title: { en: titleOf(p.kind, "en"), nl: titleOf(p.kind, "nl") }, lines: { en: fourLines(f, "en"), nl: fourLines(f, "nl") },
      stops: p.stops.map((r) => ({ id: r.id, action: r.action, target: r.action === "freeze_payee" ? name(r.target) : r.target })), told: p.alert?.told ?? null,
      triage: p.incident?.source === "triage" ? p.incident.explanation : null,
    };
  }).sort((a, b) => Number(b.stops.length > 0) - Number(a.stops.length > 0) || RANK.indexOf(b.severity) - RANK.indexOf(a.severity) || (a.at < b.at ? 1 : -1));
}
