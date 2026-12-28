// How the pilots do, in seven figures that count themselves (27 December 2026, asked by the first outside reader: "I take it
// you have your metrics and KPIs ready, and that you measure them automatically"). For the platform operator only, in the
// answer of GET /v1/admin/progress. Counted when the page is opened, from rows the companies' own records already hold, so
// nothing is tracked in a browser and nothing new is kept.
//
// Each has a goal set before the first pilot started, so a figure is good or not good by a line drawn beforehand, and says
// of how many it is counted: 1 of 1 is not 100 of 100. Null: nothing to count yet, which is never shown as zero.
// Counts and times only: no supplier, no amount of theirs, no person, no text somebody wrote.
import { HELD_STATUSES } from "./pilotFigures.js";
import type { Sql } from "./store.js";

/** The goals, set on 27 December 2026 before the first pilot link went out. `less`: lower is better. */
export const KPI_GOALS = {
  /** Of the links given out, how many were opened. */
  opened: { goal: 80, unit: "pct" },
  /** Of who opened it, how many saw a first payment go out. */
  first_payment: { goal: 60, unit: "pct" },
  /** From opening the link to that first payment, the middle one. */
  minutes: { goal: 10, unit: "min", less: true },
  /** Of the invoices with a trap in them, how many were not let through. */
  traps: { goal: 100, unit: "pct" },
  /** Of who opened it, how many did something there on a second day (from records that stay: a sign-in's row goes after a day). */
  back: { goal: 40, unit: "pct" },
  /** Of who answered, how many would use it for their own invoices. */
  would_use: { goal: 50, unit: "pct" },
  /** What Claude cost for one company that opened it, on average, in cents of a dollar. */
  cost: { goal: 100, unit: "usd", less: true },
} as const satisfies Record<string, { goal: number; unit: "pct" | "min" | "usd"; less?: true }>;
export type KpiKey = keyof typeof KPI_GOALS;
export interface Kpi { k: KpiKey; value: number | null; goal: number; unit: "pct" | "min" | "usd"; met: boolean | null; /** Counted of how many, and how many of them. */ n: number; of: number }
/** One company's own line under the figures. */
export interface KpiRow { id: string; minutes: number | null; days: number; traps: number; let_through: number; answer: Answer | null }
export const ANSWERS = ["yes", "maybe", "no"] as const;
export type Answer = (typeof ANSWERS)[number];
/** How an answer is filed among the notes (POST /v1/feedback, kind answer). */
const ANSWER = /^\[answer(?: · [^\]]*)?\] (yes|maybe|no)$/;

/** "Do not count us" (GDPR Art. 21), filed the same way (kind count). */
const COUNT = /^\[count(?: · [^\]]*)?\] (on|off)$/;

const middle = (xs: number[]): number | null => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };

/** Since these terms (clause 9.5) a company is told that it is counted: one that accepted earlier ones only is left out (clause 22). */
const COUNTED_SINCE = [1, 1] as const;
const mayCount = (r: Counted): boolean => {
  if (!r.started_at) return true; // Nothing of it to count but that its link was made.
  const v = /^(\d{1,3})\.(\d{1,3})$/.exec(r.terms ?? "");
  return !!v && (Number(v[1]) > COUNTED_SINCE[0] || (Number(v[1]) === COUNTED_SINCE[0] && Number(v[2]) >= COUNTED_SINCE[1]));
};

interface Counted { id: string; /** The version of the terms it accepted last. */ terms: string | null; started_at: string | null; paid_at: string | null; days: number; traps: number; let_through: number; claude_micros: number }

/** The figures of these companies. Pure. */
export function kpisOf(all: readonly Counted[], answers: ReadonlyMap<string, Answer>, off: ReadonlySet<string> = new Set()): { kpis: Kpi[]; rows: KpiRow[] } {
  const rows = all.filter((r) => mayCount(r) && !off.has(r.id));
  const open = rows.filter((r) => r.started_at), paid = open.filter((r) => r.paid_at);
  const minutes = (r: Counted) => (r.started_at && r.paid_at ? Math.max(0, (Date.parse(r.paid_at) - Date.parse(r.started_at)) / 60_000) : null);
  const sum = (f: (r: Counted) => number) => open.reduce((a, r) => a + f(r), 0);
  const traps = sum((r) => r.traps), missed = sum((r) => r.let_through), said = open.flatMap((r) => { const a = answers.get(r.id); return a ? [a] : []; });
  const pct = (n: number, of: number) => (of ? (n / of) * 100 : null);
  const one = (k: KpiKey, value: number | null, n: number, of: number): Kpi => {
    const g: { goal: number; unit: Kpi["unit"]; less?: true } = KPI_GOALS[k];
    // Rounded down for "at least" and up for "at most": 99.6% of the traps is not shown, or counted, as all of them.
    const v = value === null ? null : g.less ? Math.ceil(value) : Math.floor(value + 1e-9);
    return { k, value: v, goal: g.goal, unit: g.unit, met: v === null ? null : g.less ? v <= g.goal : v >= g.goal, n, of };
  };
  const back = open.filter((r) => r.days >= 2).length, yes = said.filter((a) => a === "yes").length;
  return {
    kpis: [
      one("opened", pct(open.length, rows.length), open.length, rows.length), one("first_payment", pct(paid.length, open.length), paid.length, open.length),
      one("minutes", middle(paid.map((r) => minutes(r)!)), paid.length, paid.length), one("traps", pct(traps - missed, traps), traps - missed, traps),
      one("back", pct(back, open.length), back, open.length), one("would_use", pct(yes, said.length), yes, said.length),
      one("cost", open.length ? sum((r) => r.claude_micros) / open.length / 10_000 : null, open.length, open.length),
    ],
    rows: open.map((r) => ({ id: r.id, minutes: ((m) => (m === null ? null : Math.ceil(m)))(minutes(r)), days: r.days, traps: r.traps, let_through: r.let_through, answer: answers.get(r.id) ?? null })),
  };
}

/** Of these companies: the progress list's own (./pilotKeyProgress.ts keyProgress), so both always speak of the same ones. Every statement binds that list. */
export async function pilotKpis(sql: Sql, companies: readonly string[]): Promise<{ kpis: Kpi[]; rows: KpiRow[] }> {
  const held = [...HELD_STATUSES, "rejected"], ids = JSON.stringify(companies);
  const [rows, notes] = await Promise.all([
    // One statement; every count inside it names the one company it is for.
    sql.all<Counted>(
      `SELECT t.id,
        (SELECT MIN(s.at) FROM security_events s WHERE s.tenant_id = t.id AND s.kind IN ('starter_key.opened', 'passkey.enrolled')) AS started_at,
        (SELECT MIN(a.ts) FROM audit_rows a WHERE a.tenant_id = t.id AND a.event = 'proposal.executed') AS paid_at,
        (SELECT s.detail_json FROM security_events s WHERE s.tenant_id = t.id AND s.kind = 'terms.accepted' ORDER BY s.at DESC LIMIT 1) AS terms,
        (SELECT COUNT(DISTINCT substr(d, 1, 10)) FROM (SELECT s.at AS d FROM security_events s WHERE s.tenant_id = t.id AND s.kind IN ('starter_key.opened', 'passkey.enrolled') UNION ALL SELECT g.at FROM sandbox_generated g WHERE g.tenant_id = t.id
          UNION ALL SELECT f.at FROM pilot_feedback f WHERE f.tenant_id = t.id UNION ALL SELECT a.ts FROM audit_rows a WHERE a.tenant_id = t.id AND a.event IN ('proposal.approved', 'proposal.rejected'))) AS days,
        (SELECT COUNT(*) FROM sandbox_generated g JOIN invoices i ON i.tenant_id = g.tenant_id AND i.id = g.invoice_id WHERE g.tenant_id = t.id AND g.fraud = 1) AS traps,
        (SELECT COUNT(*) FROM sandbox_generated g JOIN invoices i ON i.tenant_id = g.tenant_id AND i.id = g.invoice_id WHERE g.tenant_id = t.id AND g.fraud = 1 AND i.status NOT IN (${held.map(() => "?").join(", ")})) AS let_through,
        COALESCE((SELECT p.micros FROM try_spend p WHERE p.scope = 'co:' || t.id), 0) AS claude_micros
       FROM tenants t WHERE EXISTS (SELECT 1 FROM company_modes m WHERE m.tenant_id IN (SELECT value FROM json_each(?)) AND m.tenant_id = t.id AND m.sandbox = 1)`, [...held, ids]),
    sql.all<{ tenant_id: string; text: string }>("SELECT tenant_id, text FROM pilot_feedback WHERE tenant_id IN (SELECT value FROM json_each(?)) AND (text LIKE '[answer%' OR text LIKE '[count%') ORDER BY at DESC LIMIT 2000", [ids]),
  ]);
  // The newest answer of a company is its answer.
  const answers = new Map<string, Answer>();
  for (const n of notes) { const a = ANSWER.exec(n.text)?.[1] as Answer | undefined; if (a && !answers.has(n.tenant_id)) answers.set(n.tenant_id, a); }
  // And its newest word on being counted at all.
  const said = new Map<string, boolean>();
  for (const n of notes) { const c = COUNT.exec(n.text)?.[1]; if (c && !said.has(n.tenant_id)) said.set(n.tenant_id, c === "off"); }
  const version = (json: string | null): string | null => { try { const v = (JSON.parse(json ?? "") as { version?: unknown }).version; return typeof v === "string" ? v : null; } catch { return null; } };
  return kpisOf(rows.map((r) => ({ ...r, terms: version(r.terms) })), answers, new Set([...said].filter(([, off]) => off).map(([id]) => id)));
}
