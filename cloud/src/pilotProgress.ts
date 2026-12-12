// A pilot company's onboarding progress (docs/pilot/onboarding-checklist.md), read from its own records: the company
// mode and its security events, every query with its tenant id (invariant 4). A step is "done" when its record is
// there, "open" when not, and "outside" when no record in Purser Cloud can show it (a request and a call, an agreement
// signed): those the company and Purser tick off themselves. Only
// kinds and counts leave here, never who did it.

import { companyMode, PILOT_KINDS } from "./pilot.js";
import type { Sql } from "./store.js";

type State = "done" | "open" | "outside";
export interface ProgressStep { n: number; step: string; state: State; missing: string[]; last_at: string | null }

/** The checklist's steps and the records that show each: all `kinds` (each at least once), or none (outside). */
const STEPS: readonly { n: number; step: string; kinds: readonly string[] | null; people?: number; mode?: true; any?: true; rows?: "intake" | "payments" }[] = [
  { n: 1, step: "Pilot request and intro call", kinds: null },
  { n: 2, step: "Pilot agreement signed", kinds: null },
  { n: 3, step: "Sandbox company created", kinds: [], mode: true },
  { n: 4, step: "Owner's passkey enrolled, its post-quantum leg bound", kinds: ["approval_key.added", "approval_key.pq_bound"] },
  { n: 5, step: "A second approver with their own passkey", kinds: ["approval_key.added"], people: 2 },
  // The CFO's policy signed with the passkey (policy.signed, ./engine/routes.ts), or a change a key proposed and an owner
  // confirmed (change.confirmed): either one.
  { n: 6, step: "Policy set and signed", kinds: ["policy.signed", "change.confirmed"], any: true },
  { n: 7, step: "Supplier contacts for call-backs added", kinds: ["supplier_contact.added"] },
  { n: 8, step: "First invoices in the inbox", kinds: [], rows: "intake" },
  { n: 9, step: "First approved payment on the sandbox (the proof download is the company's own check)", kinds: [], rows: "payments" },
  { n: 10, step: "Walkthrough: a payment cancelled in its window, the emergency stop, a call-back", kinds: ["payment.cancelled", "emergency_stop.on", "callback.recorded"] },
];

export async function pilotProgress(sql: Sql, tenantId: string): Promise<{ steps: ProgressStep[]; done: number; shown_here: number }> {
  const kinds = [...new Set(STEPS.flatMap((s) => s.kinds ?? []))];
  const events = await sql.all<{ kind: string; n: number; last_at: string }>(
    `SELECT kind, COUNT(*) AS n, MAX(at) AS last_at FROM security_events WHERE tenant_id = ? AND kind IN (${kinds.map(() => "?").join(", ")}) GROUP BY kind`,
    [tenantId, ...kinds]);
  const seen = new Map(events.map((r) => [r.kind, r]));
  // Distinct people with an approval key: counted here, never returned.
  const people = (await sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'approval_key.added'", [tenantId]))
    .map((r) => { try { return String((JSON.parse(r.detail_json) as { person?: unknown }).person ?? ""); } catch { return ""; } })
    .filter(Boolean);
  const persons = new Set(people).size;
  const mode = await companyMode(sql, tenantId);
  // Invoices taken in (./pilot.ts intake_counts) and payments made on the Airwallex sandbox (./engine/awxGuard.ts).
  const count = async (q: string): Promise<{ n: number; last: string | null }> => {
    try { const r = await sql.first<{ n: number; last: string | null }>(q, [tenantId]); return { n: r?.n ?? 0, last: r?.last ?? null }; } catch { return { n: 0, last: null }; }
  };
  const rows = {
    intake: await count("SELECT COALESCE(SUM(n), 0) AS n, MAX(updated_at) AS last FROM intake_counts WHERE tenant_id = ?"),
    // Payments only (transfers and batch lines, ./pilot.ts PILOT_KINDS), not conversions.
    payments: await count(`SELECT COUNT(*) AS n, MAX(at) AS last FROM awx_act_spend WHERE tenant = ? AND kind IN (${PILOT_KINDS.map((k) => `'${k}'`).join(", ")})`),
  };
  const steps = STEPS.map((s): ProgressStep => {
    if (s.kinds === null) return { n: s.n, step: s.step, state: "outside", missing: [], last_at: null };
    if (s.mode) return { n: s.n, step: s.step, state: mode?.sandbox ? "done" : "open", missing: mode?.sandbox ? [] : ["company_mode.sandbox"], last_at: mode?.set_at ?? null };
    if (s.rows) { const r = rows[s.rows]; return { n: s.n, step: s.step, state: r.n > 0 ? "done" : "open", missing: r.n > 0 ? [] : [s.rows === "intake" ? "an invoice taken in" : "a payment on the sandbox"], last_at: r.last }; }
    const missing = s.any ? (s.kinds.some((k) => seen.has(k)) ? [] : [s.kinds.join(" or ")]) : s.kinds.filter((k) => !seen.has(k));
    if (s.people && persons < s.people) missing.push(`${s.people} people with an approval key`);
    const last = s.kinds.map((k) => seen.get(k)?.last_at ?? "").sort().pop() || null;
    return { n: s.n, step: s.step, state: missing.length ? "open" : "done", missing, last_at: last };
  });
  return { steps, done: steps.filter((s) => s.state === "done").length, shown_here: steps.filter((s) => s.state !== "outside").length };
}
