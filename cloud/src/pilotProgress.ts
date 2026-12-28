// A pilot company's onboarding progress (docs/pilot/onboarding-checklist.md), read from its own records: the company
// mode and its security events, every query with its tenant id (invariant 4). A step is "done" when its record is
// there, "open" when not, and "outside" when no record in Purser Cloud can show it (a request and a call): that one the
// company and Purser tick off themselves. The signed agreement is Purser's to record (./pilotAgreement.ts, 22 Dec 2026). Only
// kinds and counts leave here, never who did it.
//
// Each step carries a stable id (the console says it in the person's language, en or nl, from src/ui/i18n.ts cs.ob.*)
// and where in the console it is done (href); `next` is the first step still open, so a busy owner sees one thing to do
// and a link to it, not a list of record kinds (pilot readiness, 16 Dec 2026). The links only open a page: every step
// is still done there, by its own route, with its own checks.

import { companyMode, PILOT_KINDS } from "./pilot.js";
import { agreementOf } from "./pilotAgreement.js";
import type { Sql } from "./store.js";

type State = "done" | "open" | "outside";
export const STEP_IDS = ["request", "agreement", "sandbox", "passkey", "alerts", "second_approver", "policy", "contacts", "invoices", "payment", "walkthrough"] as const;
export type StepId = (typeof STEP_IDS)[number];
export interface ProgressStep { n: number; id: StepId; step: string; state: State; missing: string[]; last_at: string | null; href: string | null }
/** The first step still open in Purser Cloud, and where it is done; null when every step records here can show is done. */
export interface NextStep { n: number; id: StepId; href: string | null }

/** The checklist's steps and the records that show each: all `kinds` (each at least once), or none (outside). */
const STEPS: readonly { n: number; id: StepId; step: string; kinds: readonly string[] | null; people?: number; mode?: true; any?: true; rows?: "intake" | "payments"; agreement?: true; href: string | null }[] = [
  { n: 1, id: "request", step: "Pilot request and intro call", kinds: null, href: null },
  { n: 2, id: "agreement", step: "Pilot agreement signed, and recorded by Purser", kinds: [], agreement: true, href: null },
  // Purser makes the company a sandbox (POST /v1/admin/tenants); the company cannot, so no page does it.
  { n: 3, id: "sandbox", step: "Sandbox company created", kinds: [], mode: true, href: null },
  { n: 4, id: "passkey", step: "Owner's passkey enrolled, its post-quantum leg bound", kinds: ["approval_key.added", "approval_key.pq_bound"], href: "#/settings?at=continuity" },
  // Without a channel a signed payment waits until it is confirmed once more: set before the first signature.
  { n: 5, id: "alerts", step: "An alert channel, told when a payment is signed", kinds: ["alert.target_added"], href: "#/connections?at=alerts" },
  { n: 6, id: "second_approver", step: "A second approver with their own passkey", kinds: ["approval_key.added"], people: 2, href: "#/settings?at=people" },
  // The CFO's policy signed with the passkey (policy.signed, ./engine/routes.ts), or a change a key proposed and an owner
  // confirmed (change.confirmed): either one.
  { n: 7, id: "policy", step: "Policy set and signed", kinds: ["policy.signed", "policy.waits", "change.confirmed"], any: true, href: "#/settings?at=security" },
  { n: 8, id: "contacts", step: "Supplier contacts for call-backs added", kinds: ["supplier_contact.added"], href: "#/callbacks" },
  { n: 9, id: "invoices", step: "First invoices in the inbox", kinds: [], rows: "intake", href: "#/sandbox" },
  { n: 10, id: "payment", step: "First approved payment on the sandbox (the proof download is the company's own check)", kinds: [], rows: "payments", href: "#/pilot" },
  { n: 11, id: "walkthrough", step: "Walkthrough: a payment cancelled in its window, the emergency stop, a call-back", kinds: ["payment.cancelled", "emergency_stop.on", "callback.recorded"], href: "#/settings?at=estop" },
];
/** The walkthrough's three parts are done in three places: its link goes to the first part still missing. */
const WALKTHROUGH_HREF: Readonly<Record<string, string>> = { "payment.cancelled": "#/register", "emergency_stop.on": "#/settings?at=estop", "callback.recorded": "#/callbacks" };

export async function pilotProgress(sql: Sql, tenantId: string): Promise<{ steps: ProgressStep[]; done: number; shown_here: number; next: NextStep | null }> {
  const kinds = [...new Set([...STEPS.flatMap((s) => s.kinds ?? []), "payments.stopped"])];
  const events = await sql.all<{ kind: string; n: number; last_at: string }>(
    `SELECT kind, COUNT(*) AS n, MAX(at) AS last_at FROM security_events WHERE tenant_id = ? AND kind IN (${kinds.map(() => "?").join(", ")}) GROUP BY kind`,
    [tenantId, ...kinds]);
  const seen = new Map(events.map((r) => [r.kind, r]));
  // Stopping all payments as a person (src/policy/personStop.ts) tries the stop as the CFO's signed one does.
  const stopped = seen.get("payments.stopped");
  if (stopped && !seen.has("emergency_stop.on")) seen.set("emergency_stop.on", { ...stopped, kind: "emergency_stop.on" });
  // Distinct people with an approval key: counted here, never returned.
  const people = (await sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'approval_key.added'", [tenantId]))
    .map((r) => { try { return String((JSON.parse(r.detail_json) as { person?: unknown }).person ?? ""); } catch { return ""; } })
    .filter(Boolean);
  const persons = new Set(people).size;
  const mode = await companyMode(sql, tenantId);
  const agreement = await agreementOf(sql, tenantId);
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
    const base = { n: s.n, id: s.id, step: s.step, href: s.href };
    if (s.kinds === null) return { ...base, state: "outside", missing: [], last_at: null };
    if (s.agreement) return { ...base, state: agreement ? "done" : "open", missing: agreement ? [] : ["the signed agreement, recorded by Purser"], last_at: agreement?.recorded_at ?? null };
    if (s.mode) return { ...base, state: mode?.sandbox ? "done" : "open", missing: mode?.sandbox ? [] : ["company_mode.sandbox"], last_at: mode?.set_at ?? null };
    if (s.rows) { const r = rows[s.rows]; return { ...base, state: r.n > 0 ? "done" : "open", missing: r.n > 0 ? [] : [s.rows === "intake" ? "an invoice taken in" : "a payment on the sandbox"], last_at: r.last }; }
    const missing = s.any ? (s.kinds.some((k) => seen.has(k)) ? [] : [s.kinds.join(" or ")]) : s.kinds.filter((k) => !seen.has(k));
    if (s.people && persons < s.people) missing.push(`${s.people} people with an approval key`);
    const last = s.kinds.map((k) => seen.get(k)?.last_at ?? "").sort().pop() || null;
    const href = s.id === "walkthrough" ? (missing.map((k) => WALKTHROUGH_HREF[k]).find(Boolean) ?? s.href) : s.href;
    return { ...base, href, state: missing.length ? "open" : "done", missing, last_at: last };
  });
  // The agreement waits on Purser, not on a page of the company's: what the company can do now comes first.
  const open = steps.find((s) => s.state === "open" && s.id !== "agreement") ?? steps.find((s) => s.state === "open");
  return { steps, done: steps.filter((s) => s.state === "done").length, shown_here: steps.filter((s) => s.state !== "outside").length, next: open ? { n: open.n, id: open.id, href: open.href } : null };
}
