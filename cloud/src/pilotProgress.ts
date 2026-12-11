// A pilot company's onboarding progress (docs/pilot/onboarding-checklist.md), read from its own records: the company
// mode and its security events, every query with its tenant id (invariant 4). A step is "done" when its record is
// there, "open" when not, and "outside" when no record in Purser Cloud can show it (an agreement signed, a call held,
// invoices in the engine's inbox, a payment's proof downloaded): those the company and Purser tick off themselves. Only
// kinds and counts leave here, never who did it.

import { companyMode } from "./pilot.js";
import type { Sql } from "./store.js";

type State = "done" | "open" | "outside";
export interface ProgressStep { n: number; step: string; state: State; missing: string[]; last_at: string | null }

/** The checklist's steps and the records that show each: all `kinds` (each at least once), or none (outside). */
const STEPS: readonly { n: number; step: string; kinds: readonly string[] | null; people?: number; mode?: true }[] = [
  { n: 1, step: "Pilot request and intro call", kinds: null },
  { n: 2, step: "Pilot agreement signed", kinds: null },
  { n: 3, step: "Sandbox company created", kinds: [], mode: true },
  { n: 4, step: "Owner's passkey enrolled, its post-quantum leg bound", kinds: ["approval_key.added", "approval_key.pq_bound"] },
  { n: 5, step: "A second approver with their own passkey", kinds: ["approval_key.added"], people: 2 },
  { n: 6, step: "Policy set and confirmed", kinds: ["change.confirmed"] },
  { n: 7, step: "Supplier contacts for call-backs added", kinds: ["supplier_contact.added"] },
  { n: 8, step: "First invoices in the inbox", kinds: null },
  { n: 9, step: "First approval and payment on the sandbox, proof downloaded", kinds: null },
  { n: 10, step: "Walkthrough: a payment cancelled in its window, the emergency stop, a call-back", kinds: ["payment.cancelled", "emergency_stop.on", "callback.recorded"] },
];

export async function pilotProgress(sql: Sql, tenantId: string): Promise<{ steps: ProgressStep[]; done: number; shown_here: number }> {
  const kinds = [...new Set(STEPS.flatMap((s) => s.kinds ?? []))];
  const rows = await sql.all<{ kind: string; n: number; last_at: string }>(
    `SELECT kind, COUNT(*) AS n, MAX(at) AS last_at FROM security_events WHERE tenant_id = ? AND kind IN (${kinds.map(() => "?").join(", ")}) GROUP BY kind`,
    [tenantId, ...kinds]);
  const seen = new Map(rows.map((r) => [r.kind, r]));
  // Distinct people with an approval key: counted here, never returned.
  const people = (await sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'approval_key.added'", [tenantId]))
    .map((r) => { try { return String((JSON.parse(r.detail_json) as { person?: unknown }).person ?? ""); } catch { return ""; } })
    .filter(Boolean);
  const persons = new Set(people).size;
  const mode = await companyMode(sql, tenantId);
  const steps = STEPS.map((s): ProgressStep => {
    if (s.kinds === null) return { n: s.n, step: s.step, state: "outside", missing: [], last_at: null };
    if (s.mode) return { n: s.n, step: s.step, state: mode?.sandbox ? "done" : "open", missing: mode?.sandbox ? [] : ["company_mode.sandbox"], last_at: mode?.set_at ?? null };
    const missing = s.kinds.filter((k) => !seen.has(k));
    if (s.people && persons < s.people) missing.push(`${s.people} people with an approval key`);
    const last = s.kinds.map((k) => seen.get(k)?.last_at ?? "").sort().pop() || null;
    return { n: s.n, step: s.step, state: missing.length ? "open" : "done", missing, last_at: last };
  });
  return { steps, done: steps.filter((s) => s.state === "done").length, shown_here: steps.filter((s) => s.state !== "outside").length };
}
